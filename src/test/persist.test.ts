// What survives a server restart: where people were, their seat, presence and status, and locked
// rooms. A "restart" here is a second office built on the same DATA_DIR after flush(), which is
// what the SIGTERM hook runs. restart.test.ts does the same with a real server process.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccounts, type Accounts } from '@/lib/accounts'
import { createOffice } from '@/lib/office'
import { jsonFile, readJson } from '@/lib/store'
import type { Account, OfficeMap, PublicPlayer, ServerMessage } from '@/types'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap
const T = map.tile
const at = (tx: number, ty: number) => ({ x: tx * T + T / 2, y: ty * T + T / 2 })
const DESK_CHAIR = at(7, 6) // the chair at desk f1, in Office 1 (a private room)
const HALL = at(44, 17) // the corridor

let dir: string
let accounts: Accounts
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'persist-'))
  accounts = createAccounts(dir)
})
afterAll(() => accounts.close())

const makeOffice = (dataDir = dir) =>
  createOffice(
    map,
    { port: 0, dataDir, basePath: '', testMode: false },
    accounts,
    new Map(),
    undefined,
    { graceMs: 0 } // what happens once someone is really gone (grace: grace.test.ts)
  )
type Office = ReturnType<typeof makeOffice>

class FakeSocket extends EventEmitter {
  readyState = 1
  got: ServerMessage[] = []
  send(s: string) {
    this.got.push(JSON.parse(s))
  }
  close() {
    this.readyState = 3
    this.emit('close')
  }
}
let n = 0
const newAccount = () => accounts.seed(`p${++n}_${Date.now()}`, `Person${n}`, 'member')

const connect = (office: Office, acct: Account) => {
  const ws = new FakeSocket()
  office.onConnection(ws as unknown as WebSocket, acct)
  const say = (m: object) => ws.emit('message', JSON.stringify(m))
  say({ t: 'join', token: 'x' })
  const welcome = ws.got.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>
  const self = welcome.players.find(p => p.id === welcome.id) as PublicPlayer
  return { ws, say, welcome, self, where: undefined as { x: number; y: number } | undefined }
}
let clock = 0
/** Teleports by small steps, so the server's walking-speed check accepts every move. */
/** Along the corridor first, then straight in, so the walk never cuts through the moderators-only Brainstorm room. */
const walkTo = (c: ReturnType<typeof connect>, to: { x: number; y: number }) => {
  const from = c.where ?? c.self
  if (Math.abs(from.y - to.y) > 64 && Math.abs(from.x - to.x) > 1) step(c, { x: to.x, y: from.y })
  step(c, to)
}
const step = (c: ReturnType<typeof connect>, to: { x: number; y: number }) => {
  let { x, y } = c.where ?? c.self
  const realNow = Date.now
  let fake = Math.max(realNow(), clock)
  let first = true
  Date.now = () => fake
  try {
    while (Math.hypot(to.x - x, to.y - y) > 0) {
      // the last hop lands exactly (k = 1): stopping 1 px short made restore checks flaky
      fake += 1000
      const d = Math.hypot(to.x - x, to.y - y)
      const k = Math.min(1, (first ? 60 : 500) / d) // the first move earns no walking time yet
      first = false
      x += (to.x - x) * k
      y += (to.y - y) * k
      c.say({ t: 'move', x, y })
    }
  } finally {
    Date.now = realNow
    clock = fake // the server remembers each person's last move time; never go back before it
  }
  expect(c.ws.got.some(m => m.t === 'snap')).toBe(false)
  c.where = { x, y }
}

test('seated at a desk, busy with a status: all back after a restart', () => {
  const acct = newAccount()
  const before = makeOffice()
  const a = connect(before, acct)
  walkTo(a, DESK_CHAIR)
  a.say({ t: 'profile', sit: 'u', presence: 'busy', status: 'Deep work' })
  before.flush() // what SIGTERM does; the 2 s batch has not fired yet

  const saved = readJson<Record<string, { sit: string }>>(join(dir, 'positions.json'), {})
  expect(Object.values(saved).some(v => v.sit === 'u')).toBe(true)

  const after = makeOffice() // new process, same /data
  const b = connect(after, acct)
  expect(b.self).toMatchObject({ ...DESK_CHAIR, sit: 'u', presence: 'busy', status: 'Deep work' })
})

test('without a restart a reload already worked, and still does (seat kept too)', () => {
  const acct = newAccount()
  const office = makeOffice()
  const a = connect(office, acct)
  walkTo(a, at(16, 6))
  a.say({ t: 'profile', sit: 'u' })
  a.ws.close()
  expect(connect(office, acct).self).toMatchObject({ ...at(16, 6), sit: 'u' })
})

test('an idle "away" is not restored, so nobody comes back stuck as away', () => {
  const acct = newAccount()
  const before = makeOffice()
  connect(before, acct).say({ t: 'profile', presence: 'away' })
  before.flush()
  expect(connect(makeOffice(), acct).self.presence).toBe('available')
})

test('someone else on your chair: you come back to the spot but standing', () => {
  const [mine, theirs] = [newAccount(), newAccount()]
  const before = makeOffice()
  const a = connect(before, mine)
  walkTo(a, at(36, 6))
  a.say({ t: 'profile', sit: 'u' })
  before.flush()
  const after = makeOffice()
  const b = connect(after, theirs)
  walkTo(b, at(36, 6))
  b.say({ t: 'profile', sit: 'u' })
  expect(connect(after, mine).self.sit).toBeFalsy()
})

test('a locked room stays locked across a restart, and its people get back in', () => {
  const [owner, guest, stranger] = [newAccount(), newAccount(), newAccount()]
  const room = at(32, 6) // the Conference room, on free floor beside the table
  const before = makeOffice()
  const o = connect(before, owner)
  const g = connect(before, guest)
  walkTo(o, room)
  walkTo(g, at(33, 7))
  o.say({ t: 'lock' })
  before.flush()
  expect(Object.keys(readJson(join(dir, 'locks.json'), {}))).toContain('conference')

  const after = makeOffice()
  const s = connect(after, stranger)
  expect(s.welcome.locks.conference).toBeDefined() // locked even though nobody is back yet
  walkTo(s, at(46, 15)) // the corridor right outside the door
  s.say({ t: 'move', x: at(46, 12).x, y: at(46, 12).y })
  expect(s.ws.got.at(-1)).toMatchObject({ t: 'snap' }) // kept out

  const o2 = connect(after, owner)
  const g2 = connect(after, guest)
  expect(o2.self).toMatchObject(room)
  expect(g2.self).toMatchObject(at(33, 7))
  const locks = (
    g2.ws.got.filter(m => m.t === 'welcome').at(-1) as {
      locks: Record<string, { allowed: number[]; owner: number }>
    }
  ).locks
  expect(locks.conference.allowed).toEqual(expect.arrayContaining([o2.self.id, g2.self.id]))
  expect(locks.conference.owner).toBe(o2.self.id)
})

test('reload inside a locked room while others stay in it: back inside, not the hall', () => {
  const [a1, b1] = [newAccount(), newAccount()]
  const office = makeOffice()
  const a = connect(office, a1)
  const b = connect(office, b1)
  walkTo(a, at(65, 17)) // along the corridor to Meeting 2, not through the room locked in the test above
  walkTo(a, at(65, 12))
  walkTo(b, at(64, 17))
  walkTo(b, at(64, 11))
  a.say({ t: 'lock' })
  b.ws.close() // b reloads the page; a keeps the room (and its lock) alive
  expect(connect(office, b1).self).toMatchObject(at(64, 11))
})

test('jsonFile batches writes, flush writes at once, and leaves no temp file', async () => {
  const d = mkdtempSync(join(tmpdir(), 'store-'))
  const file = join(d, 'x.json')
  let value = 1
  const f = jsonFile(file, () => ({ value }), 50)
  f.save()
  value = 2
  f.save()
  expect(existsSync(file)).toBe(false)
  f.flush()
  expect(readJson(file, {})).toEqual({ value: 2 })
  expect(f.pending()).toBe(false)
  value = 3
  f.save()
  await Bun.sleep(80)
  expect(readJson(file, {})).toEqual({ value: 3 })
  expect(readdirSync(d)).toEqual(['x.json'])
})

test('a broken positions file does not stop the office', () => {
  const d = mkdtempSync(join(tmpdir(), 'broken-'))
  Bun.write(join(d, 'positions.json'), '{"acct:x": {"x": "nope"')
  const c = connect(makeOffice(d), newAccount())
  expect(c.self.y).toBeGreaterThan(HALL.y - T * 2)
})
