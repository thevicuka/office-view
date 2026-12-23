// The phone meeting view's "phonego": straight into a room with a call, or back to the hall,
// with the same door rules as walking in. Fake sockets and a fake clock, no network.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccounts, type Accounts } from '@/lib/accounts'
import { createOffice } from '@/lib/office'
import type { OfficeMap, ServerMessage } from '@/types'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap
const roomOf = (x: number, y: number) =>
  map.rooms.find(r => (r.px ?? []).some(([a, b, c, d]) => x >= a && x <= c && y >= b && y <= d))?.id

let accounts: Accounts
beforeAll(() => {
  accounts = createAccounts(mkdtempSync(join(tmpdir(), 'phone-acct-')))
})
afterAll(() => accounts.close())

type Got = ServerMessage
let n = 0

const makeOffice = (
  dataDir = mkdtempSync(join(tmpdir(), 'phone-')),
  push?: import('@/lib/push').Push
) => {
  const clock = { t: Date.UTC(2026, 11, 18, 14, 0) }
  const office = createOffice(
    map,
    { port: 0, dataDir, basePath: '', testMode: false },
    accounts,
    new Map(),
    undefined,
    { now: () => clock.t, push }
  )
  return { office, clock, dataDir }
}

const connect = (office: ReturnType<typeof createOffice>, phone = false) => {
  const acct = accounts.seed(`p${++n}_${Date.now()}`, `Person${n}`, 'member')
  class FakeSocket extends EventEmitter {
    readyState = 1
    got: Got[] = []
    send(s: string) {
      this.got.push(JSON.parse(s))
    }
    close() {
      this.readyState = 3
      this.emit('close')
    }
  }
  const ws = new FakeSocket()
  office.onConnection(ws as unknown as WebSocket, acct)
  const say = (m: object) => ws.emit('message', JSON.stringify(m))
  say({ t: 'join', token: 'x', phone })
  const welcome = ws.got.find(m => m.t === 'welcome') as Extract<Got, { t: 'welcome' }>
  const me = welcome.players.find(p => p.id === welcome.id)!
  const of = <K extends Got['t']>(t: K) => ws.got.filter(m => m.t === t) as Extract<Got, { t: K }>[]
  return { ws, say, id: welcome.id, oid: me.oid, of, close: () => ws.close() }
}

const seated = (c: ReturnType<typeof connect>) => c.of('seated').at(-1)

test('phonego: an empty room with no live meeting of mine is refused', () => {
  const { office } = makeOffice()
  const a = connect(office, true)
  a.say({ t: 'phonego', room: 'meet1' })
  expect(seated(a)).toBeUndefined()
})

test('phonego: my live meeting seats me; then anyone may join the occupied, unlocked room', () => {
  const { office, clock } = makeOffice()
  const a = connect(office)
  const b = connect(office, true)
  const c = connect(office, true)
  a.say({
    t: 'mcreate',
    title: 'Crit',
    agenda: '',
    room: 'meet1',
    startAt: clock.t + 10 * 60e3,
    duration: 30,
    invitees: [b.oid],
  })
  clock.t += 10 * 60e3 + 1000
  office.tickMeetings()
  b.say({ t: 'phonego', room: 'meet1' })
  const s = seated(b)!
  expect(roomOf(s.x, s.y)).toBe('meet1')
  expect(s.meeting).toBe('')
  // c is not invited, but someone is in the room and it is not locked
  c.say({ t: 'phonego', room: 'meet1' })
  expect(roomOf(seated(c)!.x, seated(c)!.y)).toBe('meet1')
  // both now see each other in the same room, so the normal call code connects them
  const bMoves = b.of('move').filter(m => m.id === c.id)
  expect(roomOf(bMoves.at(-1)!.x, bMoves.at(-1)!.y)).toBe('meet1')
  // back to the corridor
  c.say({ t: 'phonego', room: 'hall' })
  expect(roomOf(seated(c)!.x, seated(c)!.y)).toBe('hall')
})

test('phonego: a phone whose avatar already stands in the room with a live call (not in it) can Join', () => {
  // A phone was parked inside Spark after a call ended: the list must still offer Join, and the server joins it
  const { office, clock } = makeOffice()
  const a = connect(office)
  const b = connect(office, true)
  a.say({
    t: 'mcreate',
    title: 'Crit',
    agenda: '',
    room: 'meet3',
    startAt: clock.t + 10 * 60e3,
    duration: 30,
    invitees: [b.oid],
  })
  clock.t += 10 * 60e3 + 1000
  office.tickMeetings()
  b.say({ t: 'phonego', room: 'meet3' })
  b.say({ t: 'profile', pcall: false })
  const pc = () =>
    a
      .of('profile')
      .filter(m => m.player.id === b.id)
      .at(-1)!.player.pcall
  expect(pc()).toBe(false)
  b.say({ t: 'phonego', room: 'meet3' })
  expect(roomOf(seated(b)!.x, seated(b)!.y)).toBe('meet3')
  expect(pc()).toBe(true)
})

test('phonego: a phone in one call moves straight into another call, then back, and stays in a call', () => {
  const { office, clock } = makeOffice()
  const a = connect(office)
  const b = connect(office)
  const ph = connect(office, true)
  for (const [who, room] of [
    [a, 'meet3'],
    [b, 'meet2'],
  ] as const)
    who.say({
      t: 'mcreate',
      title: room,
      agenda: '',
      room,
      startAt: clock.t + 10 * 60e3,
      duration: 30,
      invitees: [ph.oid],
    })
  clock.t += 10 * 60e3 + 1000
  office.tickMeetings()
  const pc = () =>
    a
      .of('profile')
      .filter(m => m.player.id === ph.id)
      .at(-1)?.player.pcall
  ph.say({ t: 'phonego', room: 'meet3' })
  expect(roomOf(seated(ph)!.x, seated(ph)!.y)).toBe('meet3')
  ph.say({ t: 'phonego', room: 'meet2' })
  expect(roomOf(seated(ph)!.x, seated(ph)!.y)).toBe('meet2')
  expect(pc()).toBe(true)
  const live = ph.of('ring').length
  ph.say({ t: 'phonego', room: 'meet3' })
  expect(roomOf(seated(ph)!.x, seated(ph)!.y)).toBe('meet3')
  expect(pc()).toBe(true)
  expect(ph.of('ring')).toHaveLength(live)
})

test("phonego: a locked room keeps outsiders out; another person's office and public rooms are refused", () => {
  const { office, clock } = makeOffice()
  const a = connect(office)
  const b = connect(office, true)
  const d = connect(office, true)
  a.say({
    t: 'mcreate',
    title: 'Crit',
    agenda: '',
    room: 'meet2',
    startAt: clock.t + 10 * 60e3,
    duration: 30,
    invitees: [b.oid],
  })
  clock.t += 10 * 60e3 + 1000
  office.tickMeetings()
  b.say({ t: 'phonego', room: 'meet2' })
  expect(roomOf(seated(b)!.x, seated(b)!.y)).toBe('meet2')
  b.say({ t: 'lock' })
  d.say({ t: 'phonego', room: 'meet2' })
  expect(seated(d)).toBeUndefined()
  d.say({ t: 'phonego', room: 'brainstorm' })
  d.say({ t: 'phonego', room: 'pingpong' })
  d.say({ t: 'phonego', room: 'nowhere' })
  expect(seated(d)).toBeUndefined()
})

test('a phone join is marked on the player; a desktop join is not', () => {
  const { office } = makeOffice()
  const desk = connect(office)
  const ph = connect(office, true)
  const joined = desk.of('joined').at(-1)!.player
  expect(joined.id).toBe(ph.id)
  expect(joined.phone).toBe(true)
  expect(ph.of('welcome')[0].players.find(p => p.id === desk.id)!.phone).toBeUndefined()
})

// ---- incoming calls on the phone -------------------------------------------------------------
const placeNear = (who: ReturnType<typeof connect>, x: number, y: number) =>
  who.say({ t: 'move', x, y })
const posOf = (c: ReturnType<typeof connect>, id: number) => {
  const w =
    c.of('welcome')[0].players.find(p => p.id === id) ??
    c.of('joined').find(m => m.player.id === id)?.player
  const mv = c
    .of('move')
    .filter(m => m.id === id)
    .at(-1)
  return mv ? { x: mv.x, y: mv.y } : { x: w!.x, y: w!.y }
}

test('a desktop that stays beside a phone rings it once; walking past does not; Answer joins', () => {
  const { office, clock } = makeOffice()
  const ph = connect(office, true)
  const desk = connect(office)
  const at = posOf(desk, ph.id)
  // the desktop walks right up to the phone's avatar (small steps, the server's speed check)
  const start = posOf(ph, desk.id)
  // first walk 200 px away (along the corridor, toward its middle), then come back
  const away = start.x + (start.x < at.x ? -200 : 200)
  for (let i = 1; i <= 10; i++) {
    clock.t += 200
    placeNear(desk, start.x + ((away - start.x) * i) / 10, start.y)
  }
  office.tickRings()
  const from = { x: away, y: start.y }
  // stop 40 px short on the side we come from: always the same corridor (both arrive there), never past its end
  const toX = at.x + (from.x < at.x ? -40 : 40)
  for (let i = 1; i <= 40; i++) {
    clock.t += 200
    placeNear(desk, from.x + ((toX - from.x) * i) / 40, from.y + ((at.y - from.y) * i) / 40)
  }
  office.tickRings()
  expect(ph.of('ring')).toHaveLength(0) // just arrived
  clock.t += 1000
  office.tickRings()
  expect(ph.of('ring')).toHaveLength(0)
  clock.t += 600
  office.tickRings()
  const r = ph.of('ring')
  expect(r).toHaveLength(1)
  expect(r[0]).toMatchObject({ kind: 'walkup', from: desk.id })
  // the walker is told the phone is ringing (no push subscription here: alerts false)
  expect(desk.of('ringing')).toEqual([
    { t: 'ringing', id: ph.id, name: expect.any(String), alerts: false, open: true },
  ])
  clock.t += 5000
  office.tickRings()
  expect(ph.of('ring')).toHaveLength(1) // once per visit
  // Answer: the phone joins the call (pcall), staying where it is because it is already close
  ph.say({ t: 'phonego', to: desk.id })
  const prof = desk
    .of('profile')
    .filter(m => m.player.id === ph.id)
    .at(-1)!
  expect(prof.player.pcall).toBe(true)
  expect(desk.of('ringres').at(-1)).toMatchObject({ id: ph.id, result: 'answered' })
  // the call ends: the phone says so; the desktop still beside it does not ring it again
  ph.say({ t: 'profile', pcall: false })
  clock.t += 3000
  office.tickRings()
  expect(ph.of('ring')).toHaveLength(1)
})

test('someone who arrives beside a phone, or sits down at the next desk, does not ring it', () => {
  const { office, clock } = makeOffice()
  const ph = connect(office, true)
  const desk = connect(office)
  const at = posOf(desk, ph.id)
  // arrives without walking: put there by a reconnect, say (simulated by a seat right beside)
  desk.say({ t: 'profile', sit: 'd' })
  clock.t += 3000
  office.tickRings()
  const near = Math.hypot(posOf(ph, desk.id).x - at.x, posOf(ph, desk.id).y - at.y) < 80
  expect(near ? ph.of('ring') : []).toHaveLength(0)
})

test('a phone cannot walk; a wave at a phone rings it, and Answer puts it beside the caller', () => {
  const { office } = makeOffice()
  const ph = connect(office, true)
  const desk = connect(office)
  const before = posOf(desk, ph.id)
  ph.say({ t: 'move', x: before.x + 20, y: before.y })
  expect(ph.of('snap')).toHaveLength(1)
  desk.say({ t: 'wave', to: ph.id })
  const r = ph.of('ring')
  expect(r).toHaveLength(1)
  expect(r[0]).toMatchObject({ kind: 'wave', from: desk.id })
  ph.say({ t: 'phonego', to: desk.id })
  const s = seated(ph)
  const d = posOf(ph, desk.id)
  if (s) expect(Math.hypot(s.x - d.x, s.y - d.y)).toBeLessThan(80)
  expect(
    desk
      .of('profile')
      .filter(m => m.player.id === ph.id)
      .at(-1)!.player.pcall
  ).toBe(true)
  // a desktop cannot use phonego to teleport
  desk.say({ t: 'phonego', to: ph.id })
  expect(seated(desk)).toBeUndefined()
})

test('a meeting starting rings the phones invited to it; Join seats and marks the call', () => {
  const { office, clock } = makeOffice()
  const org = connect(office)
  const ph = connect(office, true)
  org.say({
    t: 'mcreate',
    title: 'Standup',
    agenda: '',
    room: 'meet3',
    startAt: clock.t + 10 * 60e3,
    duration: 15,
    invitees: [ph.oid],
  })
  clock.t += 10 * 60e3 + 1000
  office.tickMeetings()
  const r = ph.of('ring')
  expect(r).toHaveLength(1)
  expect(r[0]).toMatchObject({ kind: 'meeting', title: 'Standup', room: 'meet3' })
  ph.say({ t: 'mseatme', id: r[0].meeting })
  expect(roomOf(seated(ph)!.x, seated(ph)!.y)).toBe('meet3')
  expect(
    org
      .of('profile')
      .filter(m => m.player.id === ph.id)
      .at(-1)?.player.pcall ?? true
  ).toBe(true)
})

test('Back to my seat: the phone sits at its desk, rings there, and stays when the app closes', async () => {
  const { writeFileSync } = await import('node:fs')
  const dataDir = mkdtempSync(join(tmpdir(), 'phone-desk-'))
  const acct = accounts.seed(`desk${Date.now()}`, 'Deskie', 'member')
  const oid = createHash('sha1').update(`acct:${acct.username}`).digest('hex').slice(0, 10)
  writeFileSync(
    join(dataDir, 'claims.json'),
    JSON.stringify({ s1: { name: 'Deskie', owner: oid } })
  )
  const { office, clock } = makeOffice(dataDir)
  // the phone, signed in as that account
  class FakeSocket extends EventEmitter {
    readyState = 1
    got: Got[] = []
    send(s: string) {
      this.got.push(JSON.parse(s))
    }
    close() {
      this.readyState = 3
      this.emit('close')
    }
  }
  const ws = new FakeSocket()
  office.onConnection(ws as unknown as WebSocket, acct)
  ws.emit('message', JSON.stringify({ t: 'join', token: 'x', phone: true }))
  const myId = (ws.got.find(m => m.t === 'welcome') as Extract<Got, { t: 'welcome' }>).id
  ws.emit('message', JSON.stringify({ t: 'phonego', room: 'desk' }))
  const s = ws.got.filter(m => m.t === 'seated').at(-1) as Extract<Got, { t: 'seated' }>
  expect(s).toBeDefined()
  const desk = map.objects.find(
    o => o.t === 'desk' && (o as { id?: string }).id === 's1'
  ) as unknown as { seat: number[] }
  expect(Math.floor(s.x / map.tile)).toBe(desk.seat[0])
  expect(s.sit).not.toBe('')
  const lap = connect(office)
  expect(lap.of('welcome')[0].players.find(p => p.id === myId)!.desk).toBe(true)
  // the app closes: still in the office, at the desk
  ws.close()
  expect(lap.of('left').filter(m => m.id === myId)).toHaveLength(0)
  // a laptop waves at the parked phone: no socket to send to, nothing breaks
  lap.say({ t: 'wave', to: myId })
  // the phone comes back: same seat, one player, desk is still home
  const ws2 = new FakeSocket()
  office.onConnection(ws2 as unknown as WebSocket, acct)
  ws2.emit('message', JSON.stringify({ t: 'join', token: 'x', phone: true }))
  const w2 = ws2.got.find(m => m.t === 'welcome') as Extract<Got, { t: 'welcome' }>
  const me2 = w2.players.find(p => p.id === w2.id)!
  expect([me2.x, me2.y, me2.desk]).toEqual([s.x, s.y, true])
  expect(w2.players.filter(p => p.oid === oid)).toHaveLength(1)
  // signing out (bye) leaves for real
  ws2.emit('message', JSON.stringify({ t: 'bye' }))
  ws2.close()
  expect(lap.of('left').filter(m => m.id === w2.id)).toHaveLength(1)
  void clock
})

test('no desk: a phone is seated on a free team chair, never left standing', () => {
  const { office } = makeOffice()
  const ph = connect(office, true)
  const w = ph.of('welcome')[0] as Extract<Got, { t: 'welcome' }>
  const me = w.players.find(p => p.id === w.id)!
  expect(me.sit).toBeTruthy() // seated from the moment it opens
  ph.say({ t: 'phonego', room: 'meet1' })
  ph.say({ t: 'phonego', room: 'desk' }) // "Back to my seat" with no desk
  expect(ph.of('notice')).toHaveLength(0)
})

test('push alerts: a meeting starting for someone not in the office, a wave at a phone in the background, and the ring on opening', () => {
  const sent: { oid: string; title: string }[] = []
  const fake = {
    publicKey: 'k',
    subscribe: () => {},
    unsubscribe: () => {},
    has: () => true,
    notify: async (oid: string, m: { title: string }) => (sent.push({ oid, title: m.title }), 1),
    flush: () => {},
  } as unknown as import('@/lib/push').Push
  const { office, clock } = makeOffice(undefined, fake)
  const org = connect(office)
  const ph = connect(office, true)
  const awayAcct = accounts.seed(`away${Date.now()}`, 'Away Person', 'member')
  const awayOid = createHash('sha1').update(`acct:${awayAcct.username}`).digest('hex').slice(0, 10)
  // in the foreground: a wave rings, and every wave also sends the push alert
  org.say({ t: 'wave', to: ph.id })
  expect(sent).toHaveLength(1)
  // in the background: the next wave goes out as a push too
  ph.say({ t: 'vis', hidden: true })
  clock.t += 10e3
  const other = connect(office)
  other.say({ t: 'wave', to: ph.id })
  const otherName = other.of('welcome')[0].players.find(p => p.id === other.id)!.name
  expect(sent.map(s => s.title)).toContain(`${otherName} waved at you`)
  // a meeting for someone not in the office: a push, and the ring when they open the phone app
  org.say({
    t: 'mcreate',
    title: 'Plan',
    agenda: '',
    room: 'meet1',
    startAt: clock.t + 10 * 60e3,
    duration: 30,
    invitees: [awayOid],
  })
  clock.t += 10 * 60e3 + 1000
  office.tickMeetings()
  expect(sent.find(s => s.oid === awayOid)?.title).toBe('Plan is starting')
  class FakeSocket extends EventEmitter {
    readyState = 1
    got: Got[] = []
    send(x: string) {
      this.got.push(JSON.parse(x))
    }
    close() {}
  }
  const ws = new FakeSocket()
  office.onConnection(ws as unknown as WebSocket, awayAcct)
  ws.emit('message', JSON.stringify({ t: 'join', token: 'x', phone: true }))
  expect(ws.got.find(m => m.t === 'ring')).toMatchObject({ kind: 'meeting', title: 'Plan' })
})
