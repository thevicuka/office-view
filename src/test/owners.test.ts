// The admin area (Requests + Activity) is for the OWNERS list only: an Office admin who is not
// on it gets 403, the menu flag follows the list, and the Activity page shows one row per person.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccess, accessRoutes } from '@/lib/access'
import { createAccounts, type Accounts } from '@/lib/accounts'
import { createActivity } from '@/lib/activity'
import { activityRoutes } from '@/lib/activity-admin'
import { createOffice, accountOid } from '@/lib/office'
import { isOwner } from '@/lib/owners'
import type { Account, OfficeMap, ServerMessage } from '@/types'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap
const OWNERS = new Set(['boss@example.com', 'ceo2'])

let accounts: Accounts
beforeAll(() => {
  accounts = createAccounts(mkdtempSync(join(tmpdir(), 'owners-acct-')))
})
afterAll(() => accounts.close())

describe('isOwner', () => {
  const acct = (over: Partial<Account>): Account =>
    ({
      id: 1,
      username: null,
      email: null,
      name: 'X',
      avatar: null,
      role: 'member',
      status: 'active',
      local: false,
      sessionEpoch: 1,
      lastSeenAt: null,
      ...over,
    }) as Account

  test('matches email or login name, any case, role does not matter', () => {
    expect(isOwner(acct({ email: 'Boss@Example.com' }), OWNERS)).toBe(true)
    expect(isOwner(acct({ username: 'ceo2' }), OWNERS)).toBe(true)
    expect(isOwner(acct({ email: 'other@example.com', role: 'admin' }), OWNERS)).toBe(false)
  })
  test('nobody is an owner when the list is empty or the account is not active', () => {
    expect(isOwner(acct({ email: 'boss@example.com' }), new Set())).toBe(false)
    expect(isOwner(acct({ email: 'boss@example.com' }), undefined)).toBe(false)
    expect(isOwner(acct({ email: 'boss@example.com', status: 'revoked' }), OWNERS)).toBe(false)
    expect(isOwner(null, OWNERS)).toBe(false)
  })
})

class FakeSocket extends EventEmitter {
  readyState = 1
  got: ServerMessage[] = []
  send(s: string) {
    this.got.push(JSON.parse(s))
  }
  close() {}
}

test('the menu flag (owner) follows the list, not the admin role', () => {
  const boss = accounts.seed('ceo2', 'Boss', 'member')
  const admin = accounts.seed('plain-admin', 'Plain Admin', 'admin')
  const office = createOffice(
    map,
    {
      port: 0,
      dataDir: mkdtempSync(join(tmpdir(), 'owners-')),
      basePath: '',
      testMode: false,
      owners: OWNERS,
    },
    accounts,
    new Map()
  )
  const flag = (a: Account) => {
    const ws = new FakeSocket()
    office.onConnection(ws as unknown as WebSocket, a)
    ws.emit('message', JSON.stringify({ t: 'join', token: 'x' }))
    return ws.got.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>
  }
  expect(flag(boss)).toMatchObject({ owner: true, admin: false })
  expect(flag(admin)).toMatchObject({ owner: false, admin: true })
})

describe('admin routes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'owners-act-'))
  const accounts = createAccounts(mkdtempSync(join(tmpdir(), 'owners-acct2-')))
  const activity = createActivity(dir)
  const boss = accounts.seed('boss-login', 'Ada Boss', 'member')
  const bossAlt = accounts.seed('ceo2', 'ada boss', 'member') // second account of the same person
  const bob = accounts.seed('bob', 'Bob', 'member')
  const admin = accounts.seed('adm', 'Some Admin', 'admin')
  const owners = new Set(['boss-login', 'ceo2'])
  const act = activityRoutes(activity, accounts, accountOid, owners)
  const access = accessRoutes(
    createAccess(accounts, { slack: null, approvers: new Set() }),
    accounts,
    owners
  )

  const call = (
    h: (req: IncomingMessage, res: ServerResponse, p: string, me: Account | null) => boolean,
    path: string,
    me: Account | null,
    method = 'GET'
  ) => {
    const out = { code: 0, body: '' }
    const res = {
      writeHead: (c: number) => ((out.code = c), res),
      end: (b?: string) => ((out.body = b ?? ''), res),
    } as unknown as ServerResponse
    const handled = h(
      { url: path, method, headers: {} } as IncomingMessage,
      res,
      path.split('?')[0],
      me
    )
    return { handled, ...out }
  }

  test('owners get 200; an admin who is not an owner, a member and a signed-out visitor get 403', () => {
    for (const [h, p] of [
      [act, '/admin/activity'],
      [act, '/admin/activity.csv'],
      [access, '/admin/access'],
    ] as const) {
      expect(call(h, p, boss).code).toBe(200)
      expect(call(h, p, bossAlt).code).toBe(200)
      expect(call(h, p, admin).code).toBe(403)
      expect(call(h, p, bob).code).toBe(403)
      expect(call(h, p, null).code).toBe(403)
    }
  })

  test('the add-viewers form is gone for everyone', () => {
    expect(call(act, '/admin/activity/viewers', boss, 'POST').code).toBe(404)
    expect(call(act, '/admin/activity/viewers', admin, 'POST').code).toBe(403)
    expect(call(act, '/admin/activity', boss).body).not.toContain('Who else')
  })

  test('both tabs show on both pages', () => {
    for (const body of [
      call(act, '/admin/activity', boss).body,
      call(access, '/admin/access', boss).body,
    ]) {
      expect(body).toContain('>Requests')
      expect(body).toContain('>Activity</a>')
      expect(body).toContain('<h1>Office admin</h1>')
    }
    expect(call(act, '/admin/activity', boss).body).toContain('aria-current="page">Activity')
  })

  test('one row per person: two accounts merge; people without an account are hidden', () => {
    const now = Date.now()
    const day = '2026-12-20'
    const t0 = Date.parse(`${day}T08:00:00+01:00`)
    for (let i = 0; i < 60; i++)
      activity.sample(
        t0 + i * 60e3,
        [
          { oid: accountOid(boss), name: 'Ada Boss', mark: 'a', room: 'hall' },
          // the same minutes on the second account must not double the hours
          { oid: accountOid(bossAlt), name: 'Ada Boss', mark: i < 30 ? 'c' : 'i', room: 'hall' },
          { oid: 'deadbeef00', name: 'QA Lia', mark: 'a', room: 'hall' },
        ],
        []
      )
    expect(now).toBeGreaterThan(0)
    const html = call(act, `/admin/activity?day=${day}`, boss).body
    expect(html.match(/<strong>Ada Boss<\/strong>/g)).toHaveLength(1)
    expect(html).toContain('<b>1h 00m</b>')
    expect(html).not.toContain('QA Lia')
    expect(html).toContain('Bob')
    expect(html).toContain('two accounts, counted once')
    const csv = call(act, `/admin/activity.csv?day=${day}`, boss).body
    expect(csv).toContain('"Ada Boss"')
    expect(csv.match(/Ada Boss/g)).toHaveLength(1)
  })

  test('opens on today with the week strip, summary cards and closed extras', () => {
    const html = call(act, '/admin/activity', boss).body
    expect(html).toContain('<div class="cards">')
    expect(html).toContain('in the office now')
    expect(html).toContain('class="weekstrip"')
    expect(html.match(/class="wd/g)).toHaveLength(8)
    expect(html).toContain('aria-current="date"')
    expect(html).not.toMatch(/<details[^>]* open/)
    expect(html).toContain('No scheduled meetings today.')
    expect(html).not.toMatch(/\sstyle=|<script|\u2014/)
  })
})
