// /admin/slack: who each Office person is on Slack, for the wave messages. Office admins only.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { DEFAULT_APP_NAME } from '@/config/env'
import type { Accounts } from '@/lib/accounts'
import { isCrossSite, readBody, run, sendHtml } from '@/lib/http'
import { slackAdminPage, type SlackRow } from '@/lib/pages'
import { matchSlack, type Waves } from '@/lib/waves'
import type { Account } from '@/types'

export const slackRoutes = (
  waves: Waves,
  accounts: Accounts,
  oidOf: (a: Account) => string,
  base = '',
  appName = DEFAULT_APP_NAME
) => {
  const rows = (): SlackRow[] => {
    const map = waves.mapping()
    return accounts
      .list()
      .filter(a => a.status === 'active' && !(a.email ?? a.username ?? '').startsWith('qa-'))
      .map(a => {
        const oid = oidOf(a)
        return {
          oid,
          name: a.name,
          email: a.email ?? a.username ?? '',
          slackId: map[oid]?.id ?? null,
          by: map[oid]?.by ?? null,
          on: waves.slackWaves(oid),
        }
      })
  }
  const page = (res: ServerResponse, msg = '') =>
    sendHtml(res, 200, slackAdminPage(base, appName, rows(), msg, waves.slackOn))
  const back = (res: ServerResponse) =>
    res.writeHead(303, { Location: `${base}/admin/slack`, 'Cache-Control': 'no-store' }).end()

  return (req: IncomingMessage, res: ServerResponse, p: string, me: Account | null): boolean => {
    if (p !== '/admin/slack' && !p.startsWith('/admin/slack/')) return false
    if (!me || me.status !== 'active' || me.role !== 'admin') {
      res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden')
      return true
    }
    if (p === '/admin/slack' && (req.method === 'GET' || req.method === 'HEAD')) {
      page(res)
      return true
    }
    const site = req.headers['sec-fetch-site']
    if (req.method !== 'POST' || (p !== '/admin/slack/set' && p !== '/admin/slack/match')) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found')
      return true
    }
    if (isCrossSite(req) || (site && site !== 'same-origin')) {
      res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden')
      return true
    }
    run(
      res,
      (async () => {
        if (p === '/admin/slack/match') {
          req.resume()
          try {
            const people = rows().map(r => ({ oid: r.oid, name: r.name, email: r.email }))
            const n = waves.applyMatches(matchSlack(people, await waves.roster()))
            page(res, `Matched again: ${n} changed.`)
          } catch (err) {
            const why = (err as Error).message
            page(
              res,
              /missing_scope/.test(why)
                ? 'The Slack bot cannot read the Slack member list yet (it needs the users:read and users:read.email permissions). Type the Slack member ids in by hand instead.'
                : `Slack said no: ${why}`
            )
          }
          return
        }
        const body = new URLSearchParams((await readBody(req)) ?? '')
        const oid = body.get('oid') ?? ''
        const slack = (body.get('slack') ?? '').trim().toUpperCase()
        if (!rows().some(r => r.oid === oid) || (slack && !/^[UW][A-Z0-9]{6,19}$/.test(slack))) {
          page(res, 'That Slack member id does not look right.')
          return
        }
        waves.setMapping(oid, slack || null)
        back(res)
      })()
    )
    return true
  }
}
