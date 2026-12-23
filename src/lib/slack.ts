// Optional: access requests in Slack, through a bot token. Slack never calls in, so the server needs
// no public endpoint: requests are posted with chat.postMessage and the replies in that one thread
// are read with conversations.replies. The reply's author comes from Slack's own API over our token,
// so it cannot be forged. Plain fetch, no Slack SDK.
import type { Lookalike } from '@/lib/accounts'
import type { AccessRow } from '@/types'

/** A request as posted: who asked, and existing accounts that may be the same person. */
export type RequestPost = Pick<AccessRow, 'name' | 'email'> & { duplicates?: Lookalike[] }

const API = 'https://slack.com/api/'

export interface SlackMessage {
  ts: string
  user?: string
  text?: string
  bot_id?: string
  subtype?: string
}

export interface SlackOptions {
  token: string
  /** Channel id, or a member id (U..., W...) for a DM from the bot. */
  channel: string
  /** Public address of the server, for the link to the access screen. */
  publicUrl?: string
  /** Swapped in tests. */
  fetch?: typeof fetch
}

/** Slack's three control characters; everything else is shown as typed. */
const escape = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// The whole reply must be the word (punctuation and Slack formatting aside), so "yes, but wait"
// or "Approve? not sure" decide nothing.
const APPROVE = /^(approve|approved|yes)$/
const DENY = /^(deny|denied|reject|rejected|no)$/

/**
 * What a thread reply decides. Counts only for a person on the approver list, never a bot.
 * "Approved", "approve", "yes" let them in; "Denied", "deny", "reject", "no" turn them away.
 */
export const decisionOf = (
  m: SlackMessage,
  approvers: ReadonlySet<string>
): 'approve' | 'deny' | null => {
  if (m.bot_id || m.subtype || !m.user || !approvers.has(m.user.toUpperCase())) return null
  // Slack formatting around the word (*Approved*, _no_) does not change the answer.
  const text = (m.text || '')
    .trim()
    .toLowerCase()
    .replace(/[*_`.!\s]+/g, ' ')
    .trim()
  if (APPROVE.test(text)) return 'approve'
  if (DENY.test(text)) return 'deny'
  return null
}

/** Slack timestamps ("1700000000.000100") in order. */
export const tsAfter = (a: string, b: string): boolean => {
  const [as, au = '0'] = a.split('.')
  const [bs, bu = '0'] = b.split('.')
  return Number(as) !== Number(bs) ? Number(as) > Number(bs) : Number(au) > Number(bu)
}

export type Slack = ReturnType<typeof createSlack>

export const createSlack = (o: SlackOptions) => {
  const doFetch = o.fetch ?? fetch
  let dm: string | null = null

  /**
   * Calls one Web API method, form encoded (the read methods such as conversations.replies do not
   * take JSON bodies). Throws with Slack's error code when it says no.
   */
  const call = async <T>(method: string, args: Record<string, string>): Promise<T> => {
    const res = await doFetch(API + method, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${o.token}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(args).toString(),
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) throw new Error(`slack ${method}: HTTP ${res.status}`)
    const data = (await res.json()) as { ok?: boolean; error?: string } & T
    if (!data.ok) throw new Error(`slack ${method}: ${data.error || 'not ok'}`)
    return data
  }

  /** The channel to post in: a member id is turned into the bot's DM with them once. */
  const target = async (): Promise<string> => {
    if (!/^[UW][A-Z0-9]+$/.test(o.channel)) return o.channel
    if (!dm) {
      const r = await call<{ channel: { id: string } }>('conversations.open', { users: o.channel })
      dm = r.channel.id
    }
    return dm
  }

  const requestText = (r: RequestPost): string =>
    [
      `*Access request* from ${escape(r.name)} (${escape(r.email)}).`,
      // the same human may already be in (signed in another way): a second account is a second avatar
      ...(r.duplicates ?? []).map(
        d => `:warning: Possible duplicate of ${escape(d.name)} (${escape(d.method)}).`
      ),
      'Reply *Approved* in this thread to let them in. Reply *Denied* to turn them away.',
      ...(o.publicUrl ? [`All requests: <${o.publicUrl}/admin/access|Access requests>`] : []),
    ].join('\n')

  return {
    /** Posts a new request. Returns where it went, so the replies can be read later. */
    postRequest: async (r: RequestPost) => {
      const channel = await target()
      const m = await call<{ channel: string; ts: string }>('chat.postMessage', {
        channel,
        text: requestText(r),
        unfurl_links: 'false',
      })
      return { channel: m.channel || channel, ts: m.ts }
    },
    /** Replies in the thread newer than `oldest`, oldest first (the parent message is left out). */
    replies: async (channel: string, ts: string, oldest: string): Promise<SlackMessage[]> => {
      const r = await call<{ messages?: SlackMessage[] }>('conversations.replies', {
        channel,
        ts,
        oldest,
        inclusive: 'false',
        limit: '200',
      })
      return (r.messages ?? [])
        .filter(m => m.ts !== ts && tsAfter(m.ts, oldest))
        .sort((a, b) => (tsAfter(a.ts, b.ts) ? 1 : -1))
    },
    replyInThread: async (channel: string, ts: string, text: string): Promise<void> => {
      await call('chat.postMessage', { channel, thread_ts: ts, text: escape(text) })
    },
  }
}
