// Scheduled meetings: booking check, the clock (reminder, start, end fire once), who gets told,
// background-tab seating, locks and restart. Fake sockets and a fake clock, no network.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccounts, type Accounts } from '@/lib/accounts'
import { createMeetings, parseMeetingInput } from '@/lib/meetings'
import { createOffice } from '@/lib/office'
import type { Meeting, OfficeMap, ServerMessage } from '@/types'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap
const T = map.tile
const meet1 = map.rooms.find(r => r.id === 'meet1')!
const IN_MEET1 = { x: (meet1.spot[0] + 0.5) * T, y: (meet1.spot[1] - 2 + 0.5) * T }

let accounts: Accounts
beforeAll(() => {
  accounts = createAccounts(mkdtempSync(join(tmpdir(), 'meet-acct-')))
})
afterAll(() => accounts.close())

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
type Got = ServerMessage
let n = 0

const makeOffice = (dataDir = mkdtempSync(join(tmpdir(), 'meet-'))) => {
  const clock = { t: Date.UTC(2026, 11, 18, 14, 0) }
  const office = createOffice(
    map,
    { port: 0, dataDir, basePath: '', testMode: false },
    accounts,
    new Map(),
    undefined,
    { now: () => clock.t }
  )
  return { office, clock, dataDir }
}

const connect = (office: ReturnType<typeof createOffice>) => {
  const acct = accounts.seed(`m${++n}_${Date.now()}`, `Person${n}`, 'member')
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
  say({ t: 'join', token: 'x' })
  const welcome = ws.got.find(m => m.t === 'welcome') as Extract<Got, { t: 'welcome' }>
  const me = welcome.players.find(p => p.id === welcome.id)!
  const of = <K extends Got['t']>(t: K) => ws.got.filter(m => m.t === t) as Extract<Got, { t: K }>[]
  return { ws, say, id: welcome.id, oid: me.oid, of, close: () => ws.close() }
}

const create = (
  c: ReturnType<typeof connect>,
  clock: { t: number },
  over: Record<string, unknown> = {}
) =>
  c.say({
    t: 'mcreate',
    title: 'Design Crit',
    agenda: '',
    room: 'meet1',
    startAt: clock.t + 10 * 60e3,
    duration: 30,
    invitees: [],
    ...over,
  })

const lastMeetings = (c: ReturnType<typeof connect>): Meeting[] =>
  c.of('meetings').at(-1)?.meetings ?? []

test('create: invitees see it at once; same room at an overlapping time is rejected', () => {
  const { office, clock } = makeOffice()
  const a = connect(office)
  const b = connect(office)
  create(a, clock, { invitees: [b.oid] })
  expect(a.of('mok').at(-1)?.action).toBe('create')
  const [m] = lastMeetings(b)
  expect(m.title).toBe('Design Crit')
  expect(m.organizer).toBe(a.oid)
  expect(m.attendees).toEqual({ [b.oid]: 'invited' })

  clock.t += 2000 // past the 1 s rate limit
  create(a, clock, { invitees: [b.oid], startAt: clock.t + 20 * 60e3, title: 'Overlap' })
  expect(a.of('notice').at(-1)?.text).toContain('already booked for "Design Crit"')
  expect(lastMeetings(a)).toHaveLength(1)

  clock.t += 2000
  create(a, clock, { invitees: [b.oid], room: 'meet2', startAt: clock.t + 20 * 60e3 })
  expect(lastMeetings(a)).toHaveLength(2) // another room is fine
})

test('validation: title, room, length, invitees, past time', () => {
  const known = new Map([['0123456789', 'Ann']])
  const now = 1_000_000_000
  const ok = {
    title: 'x',
    room: 'meet1',
    startAt: now + 60e3,
    duration: 30,
    invitees: ['0123456789'],
  }
  expect('error' in parseMeetingInput(ok, now, known)).toBe(false)
  expect(parseMeetingInput({ ...ok, title: ' ' }, now, known)).toEqual({
    error: 'Give the meeting a title',
  })
  expect(parseMeetingInput({ ...ok, room: 'hall' }, now, known)).toEqual({
    error: 'Pick a meeting room',
  })
  expect(parseMeetingInput({ ...ok, duration: 20 }, now, known)).toHaveProperty('error')
  expect(parseMeetingInput({ ...ok, invitees: ['ffffffffff'] }, now, known)).toHaveProperty('error')
  expect(parseMeetingInput({ ...ok, startAt: now - 3600e3 }, now, known)).toHaveProperty('error')
})

test('reminder, start and end each fire once, only to people going; declined get nothing', () => {
  const { office, clock } = makeOffice()
  const a = connect(office)
  const b = connect(office)
  const c = connect(office)
  const outsider = connect(office)
  create(a, clock, { invitees: [b.oid, c.oid], startAt: clock.t + 20 * 60e3 })
  const id = lastMeetings(a)[0].id
  clock.t += 1500
  c.say({ t: 'mrsvp', id, rsvp: 'declined' })

  clock.t += 10 * 60e3 - 1500 // 10 minutes before start
  office.tickMeetings()
  office.tickMeetings()
  for (const p of [a, b]) expect(p.of('meeting').map(m => m.phase)).toEqual(['reminder'])
  expect(c.of('meeting')).toHaveLength(0)
  expect(outsider.of('meeting')).toHaveLength(0)

  clock.t += 10 * 60e3 // start
  office.tickMeetings()
  office.tickMeetings()
  const sa = a.of('meeting').filter(m => m.phase === 'start')
  const sb = b.of('meeting').filter(m => m.phase === 'start')
  expect(sa).toHaveLength(1)
  expect(sb).toHaveLength(1)
  expect(sa[0].order).toBe(0) // organizer walks first
  expect(sb[0].order).toBe(1) // then 250 ms later
  expect(sa[0].seat).not.toBeNull()
  expect(sb[0].seat).not.toBeNull()
  expect(sa[0].seat).not.toEqual(sb[0].seat) // never the same chair
  expect(c.of('meeting')).toHaveLength(0)

  clock.t += 30 * 60e3
  office.tickMeetings()
  expect(b.of('meeting').map(m => m.phase)).toEqual(['reminder', 'start', 'end'])
})

test('offline invitee gets the live meeting on connect (client shows Join now)', () => {
  const { office, clock } = makeOffice()
  const a = connect(office)
  const b = connect(office)
  create(a, clock, { invitees: [b.oid] })
  b.close()
  clock.t += 10 * 60e3
  office.tickMeetings()
  const late = connect(office) // another account, just to prove the list goes to everyone on join
  const m = lastMeetings(late)[0]
  expect(m.started).toBe(true)
  expect(m.ended).toBe(false)
})

test('background tab: invitee is seated by the server, outsiders cannot ask', () => {
  const { office, clock } = makeOffice()
  const a = connect(office)
  const b = connect(office)
  const outsider = connect(office)
  create(a, clock, { invitees: [b.oid] })
  const id = lastMeetings(a)[0].id
  outsider.say({ t: 'mseatme', id })
  expect(outsider.of('seated')).toHaveLength(0) // not invited
  b.say({ t: 'mseatme', id })
  expect(b.of('seated')).toHaveLength(0) // not live yet

  clock.t += 10 * 60e3
  office.tickMeetings()
  const seat = b.of('meeting').find(m => m.phase === 'start')!.seat!
  b.say({ t: 'mseatme', id })
  const s = b.of('seated').at(-1)!
  // exactly on the chair's own spot (what laptops use), not the middle of its tile
  const chair = (
    map.objects as unknown as { t: string; x: number; y: number; px?: number; py?: number }[]
  ).find(o => o.t === 'chair' && o.x === seat.tx && o.y === seat.ty)!
  expect(s.x).toBe(chair.px ?? seat.tx * T + T / 2)
  expect(s.y).toBe(chair.py ?? seat.ty * T + T / 2)
  expect(s.sit).toBe(seat.face)
  // everyone else sees them there and seated
  expect(a.of('move').some(m => m.id === b.id && m.x === s.x && m.y === s.y)).toBe(true)
  expect(a.of('profile').some(m => m.player.id === b.id && m.player.sit === seat.face)).toBe(true)
})

test('a locked meeting room does not block invitees, and they stay allowed after it ends', async () => {
  const { office, clock } = makeOffice()
  const a = connect(office)
  const b = connect(office)
  const locker = connect(office)
  create(a, clock, { invitees: [b.oid] })
  const id = lastMeetings(a)[0].id
  // someone walks into Meeting 1 and locks it
  locker.say({ t: 'mseatme', id: 'nope' })
  const lockerWalk = async () => {
    const w = locker.ws.got.find(m => m.t === 'welcome') as Extract<Got, { t: 'welcome' }>
    let { x, y } = w.players.find(p => p.id === locker.id)!
    for (let i = 0; i < 600; i++) {
      const d = Math.hypot(IN_MEET1.x - x, IN_MEET1.y - y)
      if (d < 1) break
      const k = Math.min(1, 40 / d)
      x += (IN_MEET1.x - x) * k
      y += (IN_MEET1.y - y) * k
      locker.say({ t: 'move', x, y })
      await sleep(0)
    }
  }
  await lockerWalk()
  locker.say({ t: 'lock' })
  expect(Object.keys(locker.of('locks').at(-1)?.locks ?? {})).toContain('meet1')

  clock.t += 10 * 60e3
  office.tickMeetings()
  const locks = b.of('locks').at(-1)!.locks
  expect(locks.meet1.allowed).toContain(a.id)
  expect(locks.meet1.allowed).toContain(b.id)
  b.say({ t: 'mseatme', id })
  expect(b.of('seated')).toHaveLength(1)

  clock.t += 31 * 60e3
  office.tickMeetings()
  expect(b.of('locks').at(-1)!.locks.meet1.allowed).toContain(b.id)
})

test('only the organizer edits; a guest cannot delete; cancelled meetings never fire', () => {
  const { office, clock } = makeOffice()
  const a = connect(office)
  const b = connect(office)
  create(a, clock, { invitees: [b.oid] })
  const id = lastMeetings(a)[0].id
  clock.t += 1500
  b.say({ t: 'mcancel', id })
  expect(b.of('notice').at(-1)?.text).toBe(
    'Only the organizer or an Office owner can delete this meeting'
  )
  a.say({
    t: 'mupdate',
    id,
    title: 'Renamed',
    room: 'meet2',
    startAt: clock.t + 20 * 60e3,
    duration: 15,
    invitees: [b.oid],
  })
  expect(lastMeetings(b)[0].title).toBe('Renamed')
  expect(lastMeetings(b)[0].room).toBe('meet2')
  clock.t += 1500
  a.say({ t: 'mcancel', id })
  expect(lastMeetings(b)).toHaveLength(0)
  clock.t += 30 * 60e3
  office.tickMeetings()
  expect(b.of('meeting')).toHaveLength(0)
})

test('meetings survive a restart; a start missed by under 5 minutes still fires', async () => {
  const first = makeOffice()
  const a = connect(first.office)
  const b = connect(first.office)
  create(a, first.clock, { invitees: [b.oid] })
  await sleep(300) // the file is written shortly after a change
  const store = createMeetings(
    join(first.dataDir, 'meetings.json'),
    () => first.clock.t + 12 * 60e3
  )
  expect(store.visible()).toHaveLength(1)
  expect(store.tick().map(e => e.phase)).toEqual(['start']) // 2 minutes late: still fires
  const tooLate = createMeetings(
    join(first.dataDir, 'meetings.json'),
    () => first.clock.t + 20 * 60e3
  )
  expect(tooLate.tick()).toEqual([]) // 10 minutes late: counted as started, nobody is walked
  expect(tooLate.visible()[0].started).toBe(true)
})

test('rate limit: a second create within a second is refused', () => {
  const { office, clock } = makeOffice()
  const a = connect(office)
  const b = connect(office)
  create(a, clock, { invitees: [b.oid] })
  create(a, clock, { invitees: [b.oid], room: 'meet2' })
  expect(a.of('notice').at(-1)?.text).toBe('One moment, then try again')
  expect(lastMeetings(a)).toHaveLength(1)
})

// BUG-1 (QA): a change made less than 200 ms before the server stopped was lost.
const OIDS = ['aaaaaaaaaa', 'bbbbbbbbbb']
const NAMES = new Map(OIDS.map(o => [o, o]))
const T0 = Date.UTC(2026, 11, 18, 14, 0)
const inputAt = (startAt: number) => ({
  title: 'Standup',
  agenda: '',
  room: 'meet1',
  startAt,
  endAt: startAt + 15 * 60e3,
  invitees: [OIDS[1]],
})

test('flush writes a pending change at once, through a temp file that is renamed away', () => {
  const dir = mkdtempSync(join(tmpdir(), 'meet-flush-'))
  const file = join(dir, 'meetings.json')
  const store = createMeetings(file, () => T0)
  store.create(inputAt(T0 + 3600e3), OIDS[0], NAMES)
  expect(existsSync(file)).toBe(false) // still batched
  store.flush()
  expect(createMeetings(file, () => T0).visible()).toHaveLength(1)
  expect(readdirSync(dir)).toEqual(['meetings.json']) // no temp file left behind
  store.flush() // nothing pending: a second flush is harmless
  expect(JSON.parse(readFileSync(file, 'utf8'))).toHaveLength(1)
})

test('flags set by the clock are flushed too', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'meet-flush-')), 'meetings.json')
  const clock = { t: T0 }
  const store = createMeetings(file, () => clock.t)
  store.create(inputAt(T0 + 60e3), OIDS[0], NAMES)
  clock.t = T0 + 61e3
  expect(store.tick().map(e => e.phase)).toEqual(['start'])
  store.flush()
  const back = createMeetings(file, () => clock.t)
  expect(back.visible()[0].started).toBe(true)
  expect(back.tick()).toEqual([]) // does not start twice after a restart
})

test('a broken file from an older crash loads as empty without throwing', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'meet-flush-')), 'meetings.json')
  writeFileSync(file, '[{"id":"abc"')
  expect(createMeetings(file).visible()).toEqual([])
})

test('SIGTERM 20 ms after a change: the meeting is on disk after the process exits', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meet-sig-'))
  const file = join(dir, 'meetings.json')
  const lib = join(import.meta.dir, '../lib')
  const script = join(dir, 'child.ts')
  writeFileSync(
    script,
    `import { createMeetings } from ${JSON.stringify(join(lib, 'meetings.ts'))}
import { flushOnShutdown } from ${JSON.stringify(join(lib, 'shutdown.ts'))}
const now = Date.now()
const store = createMeetings(${JSON.stringify(file)})
flushOnShutdown(store.flush)
store.create({ title: 'Standup', agenda: '', room: 'meet1', startAt: now + 3600e3, endAt: now + 4500e3, invitees: ['bbbbbbbbbb'] }, 'aaaaaaaaaa', new Map())
console.log('ready')
setInterval(() => {}, 1000)
`
  )
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    const child = Bun.spawn(['bun', script], { stdout: 'pipe', stderr: 'inherit' })
    const reader = child.stdout.getReader()
    const { value } = await reader.read()
    expect(new TextDecoder().decode(value)).toContain('ready')
    await sleep(20) // well inside the 200 ms batch window
    child.kill(signal)
    expect(await child.exited).toBe(0)
    const saved = JSON.parse(readFileSync(file, 'utf8')) as Meeting[]
    expect(saved.at(-1)?.title).toBe('Standup')
  }
  expect(readdirSync(dir).sort()).toEqual(['child.ts', 'meetings.json'])
})
