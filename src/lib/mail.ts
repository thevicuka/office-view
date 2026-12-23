// Outgoing email for meeting invites and reminders, at $0. Two ways to send, picked by what is set:
//  - RESEND_API_KEY (+ MAIL_FROM): a sender on a domain verified in Resend, over HTTPS (free tier).
//  - SMTP_USER + SMTP_PASS (+ SMTP_FROM): any SMTP account, Gmail with an app password by default (smtp.gmail.com:465).
// Resend handles batches. Gmail is the backup when Resend rejects a batch.
// Keep one idempotency key across retries so a lost response cannot lead to a duplicate.
// Neither set: mail is switched off, the Office works as before and nothing is sent.
// Calendar invites (a message with `calendar`) go one per request to Resend's single-send endpoint,
// because its batch endpoint takes no attachments. Over SMTP they become a text/calendar part plus
// an invite.ics attachment (nodemailer icalEvent), which Gmail and Outlook show as an invite card.
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import nodemailer from 'nodemailer'

export type MailCalendar = { method: 'REQUEST' | 'CANCEL'; content: string }
export type MailMessage = {
  to: string
  subject: string
  text: string
  html?: string
  calendar?: MailCalendar
}
export type MailConfig =
  { kind: 'resend'; apiKey: string; from: string; fallback?: SmtpConfig } | SmtpConfig
type SmtpConfig = {
  kind: 'smtp'
  host: string
  port: number
  user: string
  pass: string
  from: string
}

type Env = Record<string, string | undefined>
type Fetch = (
  url: string,
  init: RequestInit
) => Promise<{ status: number; headers: Pick<Headers, 'get'>; text: () => Promise<string> }>
type Transport = { sendMail: (m: Record<string, unknown>) => Promise<unknown> }
type MailDelivery = 'resend' | 'smtp' | 'failed' | 'unconfirmed'
type ResendConfig = Extract<MailConfig, { kind: 'resend' }>
type ResendResult =
  { kind: 'accepted' } | { kind: 'rejected' | 'throttled' | 'unconfirmed'; reason: string }
const RESEND_BATCH_LIMIT = 100
const RESEND_ATTEMPTS = 3
const MAX_RETRY_DELAY_MS = 5000
const RESEND_REQUEST_SPACING_MS = 250

export const loadMailConfig = (env: Env = process.env): MailConfig | null => {
  const apiKey = env.RESEND_API_KEY?.trim()
  const user = env.SMTP_USER?.trim()
  const pass = env.SMTP_PASS?.replace(/\s+/g, '') // Google shows app passwords in groups of four
  const smtp = (from: string | undefined): SmtpConfig | undefined =>
    user && pass
      ? {
          kind: 'smtp',
          host: env.SMTP_HOST?.trim() || 'smtp.gmail.com',
          port: Number(env.SMTP_PORT) || 465,
          user,
          pass,
          from: from || `Office View <${user}>`,
        }
      : undefined
  if (apiKey)
    return {
      kind: 'resend',
      apiKey,
      from: env.MAIL_FROM?.trim() || 'Office View <onboarding@resend.dev>',
      // Gmail sends only as its own address, so the backup uses SMTP_FROM, never MAIL_FROM.
      fallback: smtp(env.SMTP_FROM?.trim()),
    }
  return smtp(env.SMTP_FROM?.trim() || env.MAIL_FROM?.trim()) ?? null
}

export type Mailer = {
  enabled: boolean
  /** The sender's bare address (team@example.com): calendar invites name it as ORGANIZER. */
  address?: string
  sendBatch: (messages: readonly MailMessage[], eventKey?: string) => Promise<MailDelivery[]>
  drain?: () => Promise<void>
}

export const createMailer = (
  cfg: MailConfig | null,
  deps: {
    fetch?: Fetch
    transport?: Transport
    wait?: (ms: number) => Promise<unknown>
    now?: () => number
  } = {}
): Mailer => {
  const failed = (messages: readonly MailMessage[]): MailDelivery[] => messages.map(() => 'failed')
  if (!cfg) return { enabled: false, sendBatch: async messages => failed(messages) }
  const post: Fetch = deps.fetch ?? ((url, init) => fetch(url, init))
  const wait = deps.wait ?? sleep
  const now = deps.now ?? (() => performance.now())
  const smtpCfg = cfg.kind === 'smtp' ? cfg : cfg.fallback
  let transport: Transport | null = null
  const smtp = (c: SmtpConfig): Transport =>
    (transport ??=
      deps.transport ??
      nodemailer.createTransport({
        host: c.host,
        port: c.port,
        secure: c.port === 465,
        auth: { user: c.user, pass: c.pass },
        pool: true,
        maxConnections: 2,
        maxRequeues: 0,
        connectionTimeout: 15000,
        socketTimeout: 20000,
      }))
  const viaSmtp = async (
    c: SmtpConfig,
    messages: readonly MailMessage[]
  ): Promise<MailDelivery[]> => {
    // RETRY-LOOP-SAFETY: at most two SMTP connections with no requeue; one 30s deadline
    // covers the entire batch, including pool wait. An aborted send may already have been accepted.
    const signal = AbortSignal.timeout(30000)
    const results = await Promise.allSettled(
      messages.map(async ({ calendar, ...m }) =>
        smtp(c).sendMail({
          ...m,
          from: c.from,
          signal,
          ...(calendar
            ? {
                icalEvent: {
                  method: calendar.method,
                  filename: calendar.method === 'CANCEL' ? 'cancel.ics' : 'invite.ics',
                  content: calendar.content,
                },
              }
            : {}),
        })
      )
    )
    return results.map(result =>
      result.status === 'fulfilled' ? 'smtp' : signal.aborted ? 'unconfirmed' : 'failed'
    )
  }
  let resendNotBefore = 0
  // RETRY-LOOP-SAFETY: one batch at a time, up to 100 emails and four request starts per second.
  // At most three eight-second requests, each with at most five seconds of waiting.
  // Publish every 429 cooldown to the queue, even when the batch must stop retrying.
  // Keep retries here with the same key. A generic retry would multiply requests and risk duplicate mail.
  const viaResend = async (
    c: ResendConfig,
    messages: readonly MailMessage[],
    eventKey: string
  ): Promise<ResendResult> => {
    const headers = {
      Authorization: `Bearer ${c.apiKey}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': `office-meeting/${eventKey}`,
    }
    // A calendar invite is always a batch of one, sent to the single-send endpoint.
    const single = messages.length === 1 && !!messages[0].calendar
    const shape = ({ calendar, ...m }: MailMessage) => ({
      ...m,
      to: [m.to],
      from: c.from,
      ...(calendar
        ? {
            attachments: [
              {
                filename: calendar.method === 'CANCEL' ? 'cancel.ics' : 'invite.ics',
                content: Buffer.from(calendar.content, 'utf8').toString('base64'),
                content_type: `text/calendar; charset=utf-8; method=${calendar.method}`,
              },
            ],
          }
        : {}),
    })
    const url = single ? 'https://api.resend.com/emails' : 'https://api.resend.com/emails/batch'
    const body = JSON.stringify(single ? shape(messages[0]) : messages.map(shape))
    let couldHaveSent = false
    let result: ResendResult = { kind: 'unconfirmed', reason: 'no response from Resend' }
    for (let attempt = 1; attempt <= RESEND_ATTEMPTS; attempt++) {
      const cooldown = resendNotBefore - now()
      if (cooldown > MAX_RETRY_DELAY_MS) {
        return attempt === 1
          ? { kind: 'throttled', reason: 'Resend cooldown exceeds the wait budget' }
          : result
      }
      if (cooldown > 0) await wait(cooldown)
      resendNotBefore = now() + RESEND_REQUEST_SPACING_MS
      const request = { method: 'POST', headers, body, signal: AbortSignal.timeout(8000) }
      const response = await post(url, request).catch(() => null)
      const status = response?.status
      const payload = await response
        ?.text()
        .then(
          text =>
            JSON.parse(text) as {
              data?: { id?: string }[]
              id?: string
              name?: string
            }
        )
        .catch(() => undefined)
      const ids = single ? (payload?.id ? [{ id: payload.id }] : undefined) : payload?.data
      const success = !!status && status >= 200 && status < 300
      if (success) {
        if (
          Array.isArray(ids) &&
          ids.length === messages.length &&
          ids.every(item => typeof item?.id === 'string' && item.id) &&
          new Set(ids.map(item => item.id)).size === messages.length
        ) {
          return { kind: 'accepted' }
        }
      }
      const quotaExceeded =
        payload?.name === 'daily_quota_exceeded' || payload?.name === 'monthly_quota_exceeded'
      const rateLimited = status === 429 && !quotaExceeded
      const unavailable = status === 503 && payload?.name === 'service_unavailable'
      const ambiguous =
        success || !status || status === 408 || status === 409 || (status >= 500 && !unavailable)
      const retryable = status !== 409 || payload?.name === 'concurrent_idempotent_requests'
      couldHaveSent ||= ambiguous
      const reason = success
        ? 'Resend did not confirm the full batch'
        : status
          ? `Resend answered ${status}`
          : 'no response from Resend'
      result = {
        kind: couldHaveSent ? 'unconfirmed' : rateLimited ? 'throttled' : 'rejected',
        reason,
      }
      if (!retryable || !(rateLimited || unavailable || ambiguous)) break
      const retryAfter =
        response?.headers.get('Retry-After') ?? response?.headers.get('RateLimit-Reset')
      const retryAfterMs = Number(retryAfter) * 1000
      const delay = Math.max(
        attempt * 1000 + Math.floor(Math.random() * 250),
        Number.isFinite(retryAfterMs) ? retryAfterMs : 0
      )
      if (rateLimited || delay <= MAX_RETRY_DELAY_MS) {
        resendNotBefore = Math.max(resendNotBefore, now() + delay)
      }
      if (delay > MAX_RETRY_DELAY_MS) break
    }
    return result
  }
  let resendTail = Promise.resolve()
  const deliver = async (
    messages: readonly MailMessage[],
    eventKey: string
  ): Promise<MailDelivery[]> => {
    if (cfg.kind === 'smtp') return viaSmtp(cfg, messages)
    if (messages.length > 1 && messages.some(m => m.calendar)) {
      // one request per message; the plain ones still share one batch
      const plain = messages.filter(m => !m.calendar)
      const out = new Map<MailMessage, MailDelivery>()
      const parts: [MailMessage[], string][] = [
        ...(plain.length ? [[plain, `${eventKey}/plain`] as [MailMessage[], string]] : []),
        ...messages.flatMap((m, i): [MailMessage[], string][] =>
          m.calendar ? [[[m], `${eventKey}/${i}`]] : []
        ),
      ]
      for (const [part, key] of parts) {
        const res = await deliver(part, key)
        part.forEach((m, i) => out.set(m, res[i]))
      }
      return messages.map(m => out.get(m) ?? 'failed')
    }
    const resend = resendTail.then(() => viaResend(cfg, messages, eventKey))
    resendTail = resend.then(
      () => undefined,
      () => undefined
    )
    const result = await resend
    if (result.kind === 'accepted') return messages.map(() => 'resend')
    if (result.kind === 'rejected' && smtpCfg) {
      console.warn(
        `mail: FALLBACK to ${smtpCfg.user} for ${messages.length} messages: ${result.reason}`
      )
      return viaSmtp(smtpCfg, messages)
    }
    console.warn(`mail: ${result.kind} batch of ${messages.length} messages: ${result.reason}`)
    const outcome = result.kind === 'unconfirmed' ? 'unconfirmed' : 'failed'
    return messages.map(() => outcome)
  }
  const pending = new Set<Promise<MailDelivery[]>>()
  let draining = false
  const sendBatch: Mailer['sendBatch'] = (messages, eventKey = randomUUID()) => {
    if (!messages.length) return Promise.resolve([])
    if (draining) return Promise.resolve(failed(messages))
    if (messages.length > RESEND_BATCH_LIMIT) {
      console.warn(`mail: batch exceeds ${RESEND_BATCH_LIMIT} messages`)
      return Promise.resolve(failed(messages))
    }
    const result = deliver(messages, eventKey).catch((): MailDelivery[] => {
      console.warn(`mail: internal error while sending a batch of ${messages.length} messages`)
      return messages.map(() => 'unconfirmed')
    })
    pending.add(result)
    void result.then(() => pending.delete(result))
    return result
  }
  const drain = async () => {
    draining = true
    if (!pending.size) return
    const deadline = AbortSignal.timeout(5000)
    await Promise.race([
      Promise.allSettled(pending),
      new Promise<void>(resolve =>
        deadline.addEventListener('abort', () => resolve(), { once: true })
      ),
    ])
    if (pending.size) console.warn(`mail: shutdown left ${pending.size} batches unconfirmed`)
  }
  const address = /<([^>]+)>/.exec(cfg.from)?.[1] ?? cfg.from
  return { enabled: true, address: address.trim(), sendBatch, drain }
}
