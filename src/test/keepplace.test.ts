// Coming back puts people where they were: after a long absence, after the layout changed under the
// saved spot, and when that place is closed to them (then their own desk, never the corridor by default).
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccounts, type Accounts } from '@/lib/accounts'
import { createOffice } from '@/lib/office'
import type { Account, OfficeMap, PublicPlayer, ServerMessage } from '@/types'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap
const HOUR = 3600e3
const DAY = 24 * HOUR
const STAFF_CHAIR = { x: 287, y: 770 } // desk s2's chair, in the Team room (seat tile 8,24)
const HALL_SPOT = { x: 680, y: 557 }
// the middle of a solid piece of furniture in the Café (the car used to be one)
const cafe = map.rooms.find(r => r.id === 'pingpong')?.px?.[0] as number[]
const solid = (map.plan?.solids ?? []).find(
  ([x, y, w, h]) =>
    x > cafe[0] + 40 && x + w < cafe[2] - 40 && y > cafe[1] + 40 && y + h < cafe[3] - 40
) as number[]
const BLOCKED_BY_CAR = { x: solid[0] + solid[2] / 2, y: solid[1] + solid[3] / 2 }

let accounts: Accounts
beforeAll(() => {
  accounts = createAccounts(mkdtempSync(join(tmpdir(), 'keep-acc-')))
})
afterAll(() => accounts.close())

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
const newAccount = () => accounts.seed(`k${++n}_${Date.now()}`, `Keeper${n}`, 'member')
const office = (dir: string) =>
  createOffice(map, { port: 0, dataDir: dir, basePath: '', testMode: false }, accounts)
const connect = (o: ReturnType<typeof office>, acct: Account, phone = false) => {
  const ws = new FakeSocket()
  o.onConnection(ws as unknown as WebSocket, acct)
  ws.emit('message', JSON.stringify({ t: 'join', token: 'x', ...(phone ? { phone: true } : {}) }))
  const w = ws.got.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>
  return { ws, self: w.players.find(p => p.id === w.id) as PublicPlayer }
}
/** A data folder as a server left it: positions saved `ageMs` ago, optionally with a desk assigned. */
const saved = (
  acct: Account,
  spot: { x: number; y: number; sit?: string } | null,
  ageMs: number,
  deskOf?: { id: string; oid: string }
) => {
  const dir = mkdtempSync(join(tmpdir(), 'keep-'))
  if (spot)
    writeFileSync(
      join(dir, 'positions.json'),
      JSON.stringify({
        [`acct:${acct.username}`]: {
          ...spot,
          sit: spot.sit ?? '',
          at: Date.now() - ageMs,
          presence: 'busy',
          status: 'Deep work',
        },
      })
    )
  if (deskOf)
    writeFileSync(
      join(dir, 'claims.json'),
      JSON.stringify({ [deskOf.id]: { name: 'Keeper', owner: deskOf.oid } })
    )
  return dir
}
const oidOf = (acct: Account) =>
  connect(office(mkdtempSync(join(tmpdir(), 'keep-oid-'))), acct).self.oid

test('a night away: back on the same spot, and status is not kept that long', () => {
  const a = newAccount()
  const me = connect(office(saved(a, HALL_SPOT, 14 * HOUR)), a).self
  expect(me).toMatchObject(HALL_SPOT)
  expect(me.status).toBe('')
})

test('three days away, seated at a chair: still on that chair', () => {
  const a = newAccount()
  const me = connect(office(saved(a, { ...STAFF_CHAIR, sit: 'd' }, 3 * DAY)), a).self
  expect(me).toMatchObject({ ...STAFF_CHAIR, sit: 'd' })
})

test('ten minutes ago (a restart): presence and status come back too', () => {
  const a = newAccount()
  const me = connect(office(saved(a, HALL_SPOT, 2 * 60e3)), a).self
  expect(me).toMatchObject({ ...HALL_SPOT, presence: 'busy', status: 'Deep work' })
})

test('furniture added where you stood: the nearest free spot in the same room, not the hall', () => {
  const a = newAccount()
  const me = connect(office(saved(a, BLOCKED_BY_CAR, 20 * 60e3)), a).self
  expect(Math.hypot(me.x - BLOCKED_BY_CAR.x, me.y - BLOCKED_BY_CAR.y)).toBeLessThan(80)
  expect(me.y).toBeGreaterThan(666) // the Café, not the corridor
  expect(me.x).toBeGreaterThan(cafe[0])
  expect(me.x).toBeLessThan(cafe[2])
  expect(me.x === BLOCKED_BY_CAR.x && me.y === BLOCKED_BY_CAR.y).toBe(false)
  expect(me.sit).toBeFalsy()
})

test("a saved place that is closed to you (another person's office) is your own desk, else the hall", () => {
  const a = newAccount()
  const brainstorm = { x: 800, y: 300, sit: '' } // the Brainstorm room
  const none = connect(office(saved(a, brainstorm, HOUR)), a).self
  expect(none.y).toBeGreaterThan(442) // hall (or lower), not inside the office
  expect(none.y).toBeLessThan(654)
  const desk = connect(office(saved(a, brainstorm, HOUR, { id: 's2', oid: oidOf(a) })), a).self
  expect(desk).toMatchObject({ ...STAFF_CHAIR, sit: 'd' })
})

test('nothing saved at all: your desk if you have one, otherwise the hall', () => {
  const a = newAccount()
  const home = connect(office(saved(a, null, 0, { id: 's2', oid: oidOf(a) })), a).self
  expect(home).toMatchObject({ ...STAFF_CHAIR, sit: 'd' })
  const b = newAccount()
  const hall = connect(office(saved(b, null, 0)), b).self
  expect(hall.y).toBeGreaterThan(442)
  expect(hall.y).toBeLessThan(654)
})

test('a place older than a month is forgotten', () => {
  const a = newAccount()
  const me = connect(office(saved(a, { ...STAFF_CHAIR, sit: 'd' }, 40 * DAY)), a).self
  expect(me.y).toBeGreaterThan(442)
  expect(me.y).toBeLessThan(654)
})

test('a reload while the old tab is still open comes back to where you are standing now', () => {
  const a = newAccount()
  const o = office(saved(a, HALL_SPOT, 0))
  const first = connect(o, a)
  first.ws.emit('message', JSON.stringify({ t: 'move', x: HALL_SPOT.x + 40, y: HALL_SPOT.y }))
  const second = connect(o, a) // the first socket never closed
  expect(second.self.x).toBeGreaterThan(HALL_SPOT.x + 30)
})

test('a phone and a desktop of one account, after a restart, share one place', () => {
  const a = newAccount()
  const dir = saved(a, { ...STAFF_CHAIR, sit: 'd' }, 2 * 60e3, { id: 's2', oid: oidOf(a) })
  const o = office(dir)
  const phone = connect(o, a, true)
  expect(phone.self).toMatchObject({ ...STAFF_CHAIR, sit: 'd', phone: true })
  const desktop = connect(o, a)
  expect(desktop.self).toMatchObject({ ...STAFF_CHAIR, sit: 'd' })
  expect(desktop.self.phone).toBeFalsy()
})
