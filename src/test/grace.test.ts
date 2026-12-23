// Reconnects nobody notices. A dropped socket keeps its person on the map for the grace (GRACE_MS); coming back
// inside it is a resume: same id, same place, no "left" and no "joined" for anyone. A restart (every deploy)
// saves who is online and holds them again, so pages that reconnect to the new process resume too.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccounts, type Accounts } from '@/lib/accounts'
import { createOffice } from '@/lib/office'
import type { Account, OfficeMap, PublicPlayer, ServerMessage } from '@/types'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap
const GRACE = 45e3

let accounts: Accounts
beforeAll(() => {
  accounts = createAccounts(mkdtempSync(join(tmpdir(), 'grace-acc-')))
})
afterAll(() => accounts.close())

class FakeSocket extends EventEmitter {
  readyState = 1
  got: ServerMessage[] = []
  send(s: string) {
    this.got.push(JSON.parse(s))
  }
  close() {
    if (this.readyState === 3) return
    this.readyState = 3
    this.emit('close', 1006)
  }
}
let n = 0
const account = () => accounts.seed(`g${++n}_${Date.now()}`, `Grace${n}`, 'member')

const makeOffice = (dataDir: string, clock: { t: number }) =>
  createOffice(
    map,
    { port: 0, dataDir, basePath: '', testMode: false },
    accounts,
    new Map(),
    undefined,
    { now: () => clock.t, graceMs: GRACE }
  )
type Office = ReturnType<typeof makeOffice>

const open = (office: Office, acct: Account) => {
  const ws = new FakeSocket()
  office.onConnection(ws as unknown as WebSocket, acct)
  const say = (m: object) => ws.emit('message', JSON.stringify(m))
  say({ t: 'join', token: 'x' })
  const welcome = ws.got.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>
  const of = <K extends ServerMessage['t']>(t: K) =>
    ws.got.filter((m): m is Extract<ServerMessage, { t: K }> => m.t === t)
  const self = welcome.players.find(p => p.id === welcome.id) as PublicPlayer
  return { ws, say, welcome, of, self, id: welcome.id }
}

test('a blip: the person stays, comes back with the same id, nobody sees a leave or a join', () => {
  const clock = { t: Date.UTC(2026, 11, 23, 10) }
  const office = makeOffice(mkdtempSync(join(tmpdir(), 'grace-')), clock)
  const [a, b] = [account(), account()]
  const other = open(office, b)
  const first = open(office, a)
  expect(first.welcome.resumed).toBeUndefined()
  expect(other.of('joined')).toHaveLength(1)
  first.ws.close()
  clock.t += 20e3
  office.tickHeld()
  expect(other.of('left')).toHaveLength(0)
  // a page opening now still sees them
  expect(open(office, account()).welcome.players.some(p => p.id === first.id)).toBe(true)
  const back = open(office, a)
  expect(back.id).toBe(first.id)
  expect(back.welcome.resumed).toBe(true)
  expect(back.self).toMatchObject({ x: first.self.x, y: first.self.y })
  expect(other.of('left')).toHaveLength(0)
  expect(other.of('joined')).toHaveLength(2) // only the third person who opened the Office above
})

test('no comeback: after the grace they leave, once', () => {
  const clock = { t: Date.UTC(2026, 11, 23, 10) }
  const office = makeOffice(mkdtempSync(join(tmpdir(), 'grace-')), clock)
  const other = open(office, account())
  const gone = open(office, account())
  gone.ws.close()
  clock.t += GRACE - 1
  office.tickHeld()
  expect(other.of('left')).toHaveLength(0)
  clock.t += 2
  office.tickHeld()
  office.tickHeld()
  expect(other.of('left')).toEqual([{ t: 'left', id: gone.id }])
  expect(open(office, account()).welcome.players.some(p => p.id === gone.id)).toBe(false)
})

test('a second tab takes over the same person: the first tab is told, the map is not', () => {
  const clock = { t: Date.UTC(2026, 11, 23, 10) }
  const office = makeOffice(mkdtempSync(join(tmpdir(), 'grace-')), clock)
  const acct = account()
  const other = open(office, account())
  const tab1 = open(office, acct)
  const tab2 = open(office, acct)
  expect(tab2.id).toBe(tab1.id)
  expect(tab1.of('replaced')).toHaveLength(1)
  expect(other.of('left')).toHaveLength(0)
  expect(other.of('joined')).toHaveLength(1)
  // the first tab's late close does not take the person away
  clock.t += GRACE * 2
  office.tickHeld()
  expect(other.of('left')).toHaveLength(0)
})

test('a deploy: everyone is held across the restart and resumes with the same id and seat', () => {
  const clock = { t: Date.UTC(2026, 11, 23, 10) }
  const dir = mkdtempSync(join(tmpdir(), 'grace-'))
  const [a, b] = [account(), account()]
  const before = makeOffice(dir, clock)
  const pa = open(before, a)
  const pb = open(before, b)
  pa.say({ t: 'profile', sit: 'u', mic: true })
  before.flush() // what SIGTERM runs; then the process exits and every socket drops
  pa.ws.close()
  pb.ws.close()

  const after = makeOffice(dir, clock) // the new container, same /data
  // whoever reconnects first already sees the other person, with the old id
  const rb = open(after, b)
  expect(rb.id).toBe(pb.id)
  expect(rb.welcome.resumed).toBe(true)
  expect(rb.welcome.players.find(p => p.id === pa.id)).toMatchObject({ sit: 'u', mic: true })
  // nobody can take the chair of someone who is reconnecting
  const ra = open(after, a)
  expect(ra.id).toBe(pa.id)
  expect(ra.welcome.resumed).toBe(true)
  expect(ra.self).toMatchObject({ x: pa.self.x, y: pa.self.y, sit: 'u' })
  expect(rb.of('joined')).toHaveLength(0)
  expect(rb.of('left')).toHaveLength(0)
  // a newcomer after the deploy gets a fresh id, never one already in use
  const c = open(after, account())
  expect([pa.id, pb.id]).not.toContain(c.id)
})

test('a deploy with someone who does not come back: they leave when the grace ends', () => {
  const clock = { t: Date.UTC(2026, 11, 23, 10) }
  const dir = mkdtempSync(join(tmpdir(), 'grace-'))
  const before = makeOffice(dir, clock)
  const stays = account()
  open(before, stays)
  const goes = open(before, account())
  before.flush()
  const after = makeOffice(dir, clock)
  const back = open(after, stays)
  clock.t += GRACE + 1
  after.tickHeld()
  expect(back.of('left')).toEqual([{ t: 'left', id: goes.id }])
})

test('signing out on the phone is a real leave, no grace', () => {
  const clock = { t: Date.UTC(2026, 11, 23, 10) }
  const office = makeOffice(mkdtempSync(join(tmpdir(), 'grace-')), clock)
  const other = open(office, account())
  const ws = new FakeSocket()
  office.onConnection(ws as unknown as WebSocket, account())
  ws.emit('message', JSON.stringify({ t: 'join', token: 'x', phone: true }))
  const id = (ws.got.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>).id
  ws.emit('message', JSON.stringify({ t: 'bye' }))
  ws.close()
  expect(other.of('left')).toEqual([{ t: 'left', id }])
})
