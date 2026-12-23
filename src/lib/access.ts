// Access requests: approve, deny, revoke and reactivate, the same for a Slack reply and for the
// /admin/access screen. Each change is one conditional UPDATE in accounts.ts, so the first decision
// wins and repeats, restarts and repeated polls change nothing.
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Accounts } from '@/lib/accounts'
import { isCrossSite, sendHtml } from '@/lib/http'
import { isOwner } from '@/lib/owners'
import { accessAdminPage } from '@/lib/pages'
import { decisionOf, type Slack } from '@/lib/slack'
import type { AccessRow, Account } from '@/types'

/** How often the request threads are read, and only while someone is waiting. */
export const POLL_EVERY = 20_000

export interface AccessOptions {
  /** Null without SLACK_BOT_TOKEN and OFFICE_APPROVAL_CHANNEL: the admin screen still works. */
  slack?: Slack | null
  /** Slack member ids (upper-cased) whose reply decides. */
  approvers?: ReadonlySet<string>
  /** Walks a revoked member out of the office (empties their chair). */
  onEnded?: (accountId: number) => void
  log?: (msg: string) => void
}

type Action = 'approve' | 'deny' | 'revoke' | 'reactivate'

export type Access = ReturnType<typeof createAccess>

export const createAccess = (accounts: Accounts, o: AccessOptions = {}) => {
  const { slack = null, approvers = new Set<string>(), onEnded } = o
  const log = o.log ?? ((m: string) => console.error(m))
  const say = (r: AccessRow, text: string): void => {
    if (!slack || !r.slackChannel || !r.slackTs) return
    slack
      .replyInThread(r.slackChannel, r.slackTs, text)
      .catch(e => log(`access requests: slack reply failed: ${e instanceof Error ? e.message : e}`))
  }

  const act = (id: number, action: Action, by: string): AccessRow | null => {
    if (action === 'approve' || action === 'deny') {
      const r = accounts.decide(id, action, by)
      if (r && action === 'approve') say(r, `Approved. ${r.name} can now sign in.`)
      if (r && action === 'deny') say(r, `Denied. ${r.name} was not let in.`)
      return r
    }
    if (action === 'revoke') {
      const r = accounts.revoke(id, by)
      if (r) {
        onEnded?.(r.id)
        say(r, `Access revoked. ${r.name} can no longer sign in.`)
      }
      return r
    }
    const r = accounts.reactivate(id, by)
    if (r) say(r, `Access restored. ${r.name} can sign in again.`)
    return r
  }

  // ---- Slack: post requests, read the replies ---------------------------------------------
  const posting = new Set<number>()
  /** Posts the request to Slack. A failure is logged and retried on the next poll. */
  const post = async (r: AccessRow): Promise<void> => {
    if (!slack || posting.has(r.id) || r.slackTs) return
    posting.add(r.id)
    try {
      const where = await slack.postRequest({ ...r, duplicates: accounts.lookalikes(r.id) })
      accounts.setSlackThread(r.id, where.channel, where.ts)
    } catch (e) {
      log(`access requests: slack post failed: ${e instanceof Error ? e.message : e}`)
    } finally {
      posting.delete(r.id)
    }
  }

  /** One round: post what was not posted yet, and act on the first deciding reply per request. */
  const pollOnce = async (): Promise<void> => {
    if (!slack) return
    for (const r of accounts.listByStatus('pending')) {
      try {
        if (!r.slackChannel || !r.slackTs) {
          await post(r)
          continue
        }
        const replies = await slack.replies(r.slackChannel, r.slackTs, r.slackSeenTs ?? r.slackTs)
        for (const m of replies) {
          const decision = decisionOf(m, approvers)
          if (decision) {
            act(r.id, decision, `slack:${m.user}`)
            break
          }
        }
        if (replies.length) accounts.setSlackSeen(r.id, replies[replies.length - 1].ts)
      } catch (e) {
        log(`access requests: slack poll failed: ${e instanceof Error ? e.message : e}`)
      }
    }
  }

  let timer: ReturnType<typeof setInterval> | null = null
  let polling = false
  const stopPolling = () => {
    if (timer) clearInterval(timer)
    timer = null
  }
  /** Polls every POLL_EVERY while a request waits; stops by itself when none does. */
  const ensurePolling = (): void => {
    if (!slack || timer || accounts.pendingCount() === 0) return
    timer = setInterval(() => {
      if (polling) return // a slow Slack must not stack up rounds
      polling = true
      void pollOnce().finally(() => {
        polling = false
        if (accounts.pendingCount() === 0) stopPolling()
      })
    }, POLL_EVERY)
    timer.unref?.()
  }

  return {
    approve: (id: number, by: string) => act(id, 'approve', by),
    deny: (id: number, by: string) => act(id, 'deny', by),
    revoke: (id: number, by: string) => act(id, 'revoke', by),
    reactivate: (id: number, by: string) => act(id, 'reactivate', by),
    act,
    /** A request was just saved: tell Slack (never blocks or fails the sign-up) and start polling. */
    requested: (r: AccessRow): Promise<void> => {
      const done = post(r)
      ensurePolling()
      return done
    },
    pollOnce,
    /** At startup: resume polling for requests that were waiting before a restart. */
    start: ensurePolling,
    stop: stopPolling,
    isPolling: () => !!timer,
  }
}

const ROUTE = /^\/admin\/access\/(\d+)\/(approve|deny|revoke|reactivate)$/

/**
 * GET /admin/access and POST /admin/access/:id/(approve|deny|revoke|reactivate), OWNERS only.
 * True when the request was one of these routes and has been answered.
 */
export const accessRoutes = (
  access: Access,
  accounts: Accounts,
  owners: ReadonlySet<string> | undefined,
  base = '',
  appName?: string
) => {
  return (req: IncomingMessage, res: ServerResponse, p: string, me: Account | null): boolean => {
    if (p !== '/admin/access' && !p.startsWith('/admin/access/')) return false
    if (!isOwner(me, owners)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden')
      return true
    }
    const get = req.method === 'GET' || req.method === 'HEAD'
    if (p === '/admin/access' && get) {
      const rows = accounts.listByStatus().map(r => ({
        id: r.id,
        name: r.name,
        email: r.email,
        status: r.status,
        requestedAt: r.requestedAt,
        decidedAt: r.decidedAt,
        decidedBy: r.decidedBy,
      }))
      sendHtml(res, 200, accessAdminPage(base, appName, rows))
      return true
    }
    const m = ROUTE.exec(p)
    if (!m || req.method !== 'POST') {
      res
        .writeHead(m ? 405 : 404, { 'Content-Type': 'text/plain' })
        .end(m ? 'Method not allowed' : 'Not found')
      return true
    }
    // Stricter than isCrossSite: another site on the same domain (same-site) cannot approve anyone either.
    const site = req.headers['sec-fetch-site']
    if (isCrossSite(req) || (site && site !== 'same-origin')) {
      res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden')
      return true
    }
    // The body is not needed; drain it so the connection can be reused.
    req.resume()
    access.act(Number(m[1]), m[2] as Action, `admin:${me.email ?? me.username ?? me.id}`)
    res.writeHead(303, { Location: `${base}/admin/access`, 'Cache-Control': 'no-store' }).end()
    return true
  }
}
