// One account on a desktop and a phone at once is one person; a phone reaches someone by waving, then Go
// once they answer; and a walker beside someone on a phone sees the ring and its result. Fake sockets, fake clock.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccounts, type Accounts } from '@/lib/accounts'
import { accountOid, createOffice } from '@/lib/office'
import { createWaves } from '@/lib/waves'
import type { Account, OfficeMap, ServerMessage } from '@/types'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap

let accounts: Accounts
beforeAll(() => {
  accounts = createAccounts(mkdtempSync(join(tmpdir(), 'multi-acct-')))
})
afterAll(() => accounts.close())

type Got = ServerMessage
let n = 0
const sentPush: { oid: string; title: string }[] = []
const subscribed = new Set<string>()
const fakePush = {
  publicKey: 'k',
  subscribe: () => {},
  unsubscribe: () => {},
  has: (oid: string) => subscribed.has(oid),
  notify: async (oid: string, m: { title: string }) => (sentPush.push({ oid, title: m.title }), 1),
  flush: () => {},
} as unknown as import('@/lib/push').Push

const makeOffice = (
  dataDir = mkdtempSync(join(tmpdir(), 'multi-')),
  waves?: ReturnType<typeof createWaves>
) => {
  const clock = { t: Date.UTC(2026, 11, 21, 14, 0) }
  const office = createOffice(
    map,
    { port: 0, dataDir, basePath: '', testMode: false },
    accounts,
    new Map(),
    undefined,
    { now: () => clock.t, push: fakePush, waves, graceMs: 0 } // grace: grace.test.ts
  )
  return { office, clock }
}
const account = () => accounts.seed(`m${++n}_${Date.now()}`, `Person${n}`, 'member')

class FakeSocket extends EventEmitter {
  readyState = 1
  got: Got[] = []
  send(s: string) {
    this.got.push(JSON.parse(s))
  }
  close() {
    if (this.readyState === 3) return
    this.readyState = 3
    this.emit('close')
  }
}
const open = (office: ReturnType<typeof createOffice>, acct: Account, phone = false) => {
  const ws = new FakeSocket()
  office.onConnection(ws as unknown as WebSocket, acct)
  const say = (m: object) => ws.emit('message', JSON.stringify(m))
  say({ t: 'join', token: 'x', phone })
  const welcome = ws.got.find(m => m.t === 'welcome') as Extract<Got, { t: 'welcome' }>
  const of = <K extends Got['t']>(t: K) => ws.got.filter(m => m.t === t) as Extract<Got, { t: K }>[]
  const me = welcome.players.find(p => p.id === welcome.id)!
  return {
    ws,
    say,
    of,
    welcome,
    id: welcome.id,
    oid: me.oid,
    name: me.name,
    close: () => ws.close(),
  }
}
type Conn = ReturnType<typeof open>
const lastProfile = (c: Conn, id: number) =>
  c
    .of('profile')
    .filter(m => m.player.id === id)
    .at(-1)?.player
const posOf = (c: Conn, id: number) => {
  const mv = c
    .of('move')
    .filter(m => m.id === id)
    .at(-1)
  if (mv) return { x: mv.x, y: mv.y }
  const w =
    c.welcome.players.find(p => p.id === id) ?? c.of('joined').find(m => m.player.id === id)?.player
  return { x: w!.x, y: w!.y }
}
/** Where a walker really is: its own moves are not echoed back to it, so they are tracked here. */
const walked = new WeakMap<Conn, { x: number; y: number }>()
/** Walks a desktop up to 40 px beside someone, in small steps the speed check accepts. */
const walkBeside = (clock: { t: number }, walker: Conn, target: number) => {
  const at = posOf(walker, target)
  const from = walked.get(walker) ?? posOf(walker, walker.id)
  const toX = at.x + (from.x < at.x ? -40 : 40)
  const steps = Math.max(10, Math.ceil(Math.hypot(toX - from.x, at.y - from.y) / 8))
  for (let i = 1; i <= steps; i++) {
    clock.t += 200
    walker.say({
      t: 'move',
      x: from.x + ((toX - from.x) * i) / steps,
      y: from.y + ((at.y - from.y) * i) / steps,
    })
  }
  const me = { x: toX, y: at.y }
  walked.set(walker, me)
  expect(walker.of('snap')).toHaveLength(0) // no step was refused
  return Math.hypot(me.x - at.x, me.y - at.y)
}

// ---- part 1: desktop + phone of one account ------------------------------------------------------

test('desktop + phone of one account: one person, the desktop avatar, no badge, nobody kicked', () => {
  const { office } = makeOffice()
  const other = open(office, account())
  const acct = account()
  const desk = open(office, acct)
  const joinedBefore = other.of('joined').length
  const phone = open(office, acct, true)
  expect(desk.of('replaced')).toHaveLength(0)
  expect(desk.ws.readyState).toBe(1)
  expect(phone.id).toBe(desk.id)
  expect(phone.welcome.companion).toBe(true)
  // nobody saw a second person arrive or the first leave
  expect(other.of('joined')).toHaveLength(joinedBefore)
  expect(other.of('left').filter(m => m.id === desk.id)).toHaveLength(0)
  const late = open(office, account())
  const mine = late.welcome.players.filter(p => p.oid === desk.oid)
  expect(mine).toHaveLength(1)
  expect(mine[0].phone).toBeFalsy()
})

test('a companion phone follows where its own desktop walks; the desktop is not echoed its own steps', () => {
  const { office, clock } = makeOffice()
  const other = open(office, account())
  const acct = account()
  const desk = open(office, acct)
  const phone = open(office, acct, true)
  const start = posOf(phone, phone.id)
  walkBeside(clock, desk, other.id)
  const end = walked.get(desk)!
  const last = phone
    .of('move')
    .filter(m => m.id === desk.id)
    .at(-1)
  expect(last).toBeDefined()
  expect(Math.hypot(last!.x - end.x, last!.y - end.y)).toBeLessThan(1)
  expect(Math.hypot(end.x - start.x, end.y - start.y)).toBeGreaterThan(5) // it really went somewhere
  expect(desk.of('move').filter(m => m.id === desk.id)).toHaveLength(0)
  // a person elsewhere still gets it once, as before
  expect(other.of('move').filter(m => m.id === desk.id).length).toBeGreaterThan(0)
})

test('desktop open: a wave rings the phone too, and room chat and profile changes reach it', () => {
  const { office } = makeOffice()
  const acct = account()
  const desk = open(office, acct)
  const phone = open(office, acct, true)
  const other = open(office, account())
  other.say({ t: 'wave', to: desk.id })
  expect(desk.of('wave').at(-1)).toMatchObject({ from: other.id })
  expect(phone.of('ring').at(-1)).toMatchObject({ kind: 'wave', from: other.id })
  other.say({ t: 'profile', status: 'lunch' })
  expect(lastProfile(phone, other.id)?.status).toBe('lunch')
  // the phone sets my status for the shared person; it cannot move the avatar
  const before = posOf(other, desk.id)
  phone.say({ t: 'profile', presence: 'busy', mic: true })
  expect(lastProfile(other, desk.id)).toMatchObject({ presence: 'busy', mic: false })
  phone.say({ t: 'move', x: before.x + 8, y: before.y })
  expect(posOf(other, desk.id)).toEqual(before)
})

test('desktop open: the phone in the background gets the wave as a push alert (its subscription is targeted)', () => {
  const { office, clock } = makeOffice()
  const acct = account()
  const desk = open(office, acct)
  const phone = open(office, acct, true)
  const other = open(office, account())
  subscribed.add(desk.oid)
  phone.say({ t: 'vis', hidden: true })
  sentPush.length = 0
  clock.t += 10e3
  other.say({ t: 'wave', to: desk.id })
  expect(sentPush).toEqual([{ oid: desk.oid, title: `${other.name} waved at you` }])
  // the phone in front of them: the ring shows in the app, and every wave still sends the alert
  phone.say({ t: 'vis', hidden: false })
  sentPush.length = 0
  clock.t += 10e3
  open(office, account()).say({ t: 'wave', to: desk.id }) // someone else: one wave per 1.5 s each
  expect(sentPush).toHaveLength(1)
  expect(phone.of('ring')).toHaveLength(2)
})

test('the desktop closes while the phone is open: the person stays, now with the phone badge', () => {
  const { office } = makeOffice()
  const acct = account()
  const other = open(office, account())
  const desk = open(office, acct)
  const phone = open(office, acct, true)
  desk.close()
  expect(other.of('left').filter(m => m.id === desk.id)).toHaveLength(0)
  expect(lastProfile(other, desk.id)?.phone).toBe(true)
  expect(phone.of('solo')).toHaveLength(1)
  // and closing the phone too: gone, no ghost
  phone.close()
  expect(other.of('left').filter(m => m.id === desk.id)).toHaveLength(1)
  const late = open(office, account())
  expect(late.welcome.players.filter(p => p.oid === desk.oid)).toHaveLength(0)
})

test('phone first, then the desktop opens: the desktop takes the avatar and the phone stays attached', () => {
  const { office } = makeOffice()
  const acct = account()
  const other = open(office, account())
  const phone = open(office, acct, true)
  expect(other.of('joined').at(-1)!.player.phone).toBe(true)
  const joined = other.of('joined').length
  const desk = open(office, acct)
  expect(desk.id).toBe(phone.id)
  expect(phone.of('companion')).toHaveLength(1)
  expect(phone.of('replaced')).toHaveLength(0)
  expect(phone.ws.readyState).toBe(1)
  expect(other.of('joined')).toHaveLength(joined)
  expect(lastProfile(other, desk.id)?.phone).toBe(false)
  // the phone still gets waves
  other.say({ t: 'wave', to: desk.id })
  expect(phone.of('ring').at(-1)).toMatchObject({ kind: 'wave' })
  // closing the phone leaves the desktop as it is
  phone.close()
  expect(other.of('left').filter(m => m.id === desk.id)).toHaveLength(0)
  expect(desk.ws.readyState).toBe(1)
})

test('two desktops of one account still replace each other, and the phone moves to the new one', () => {
  const { office } = makeOffice()
  const acct = account()
  const d1 = open(office, acct)
  const phone = open(office, acct, true)
  const d2 = open(office, acct)
  expect(d1.of('replaced')).toHaveLength(1)
  expect(phone.of('welcome').at(-1)).toMatchObject({ id: d2.id, companion: true })
  const other = open(office, account())
  other.say({ t: 'wave', to: d2.id })
  expect(phone.of('ring').at(-1)).toMatchObject({ kind: 'wave', from: other.id })
})

test('Answer on the phone while the desktop is open: the call moves to the phone, the desktop lets go', () => {
  const { office } = makeOffice()
  const acct = account()
  const desk = open(office, acct)
  const phone = open(office, acct, true)
  const other = open(office, account())
  other.say({ t: 'wave', to: desk.id })
  phone.say({ t: 'phonego', to: other.id })
  expect(desk.of('replaced').at(-1)).toEqual({ t: 'replaced', by: 'phone' })
  expect(desk.ws.readyState).toBe(3)
  expect(phone.of('solo')).toHaveLength(1)
  expect(lastProfile(other, desk.id)).toMatchObject({ phone: true, pcall: true })
  expect(other.of('left').filter(m => m.id === desk.id)).toHaveLength(0)
})

test('"Use this phone" beside a desktop in a call: the desktop lets go, the phone stays in that call', () => {
  const { office, clock } = makeOffice()
  const acct = account()
  const desk = open(office, acct)
  const other = open(office, account())
  walkBeside(clock, desk, other.id)
  const phone = open(office, acct, true)
  expect(phone.welcome.companion).toBe(true)
  phone.say({ t: 'phonetake' })
  expect(desk.of('replaced').at(-1)).toEqual({ t: 'replaced', by: 'phone' })
  expect(desk.ws.readyState).toBe(3)
  expect(phone.of('solo')).toHaveLength(1)
  expect(lastProfile(other, desk.id)).toMatchObject({ phone: true, pcall: true })
  expect(other.of('left').filter(m => m.id === desk.id)).toHaveLength(0)
})

test('a phone Go without being asked does not kick the desktop', () => {
  const { office } = makeOffice()
  const acct = account()
  const desk = open(office, acct)
  const phone = open(office, acct, true)
  const other = open(office, account())
  phone.say({ t: 'phonego', to: other.id })
  expect(desk.of('replaced')).toHaveLength(0)
  expect(phone.of('notice').at(-1)!.text).toContain('Wave at')
})

// ---- part 2: wave, then Go -----------------------------------------------------------------------

test('a phone waves; Go is refused until they wave back; then Go puts it beside them', () => {
  const { office } = makeOffice()
  const phone = open(office, account(), true)
  const desk = open(office, account())
  phone.say({ t: 'wave', to: desk.id })
  expect(desk.of('wave').at(-1)).toMatchObject({ from: phone.id })
  phone.say({ t: 'phonego', to: desk.id })
  expect(phone.of('seated')).toHaveLength(0)
  expect(lastProfile(desk, phone.id)?.pcall).toBeFalsy()
  expect(phone.of('notice').at(-1)!.text).toContain('Wave at')
  expect(phone.of('cango')).toHaveLength(0)
  desk.say({ t: 'wave', to: phone.id })
  expect(phone.of('cango').at(-1)).toMatchObject({ id: desk.id })
  phone.say({ t: 'phonego', to: desk.id })
  expect(lastProfile(desk, phone.id)?.pcall).toBe(true)
  const s = phone.of('seated').at(-1)
  const d = posOf(phone, desk.id)
  if (s) expect(Math.hypot(s.x - d.x, s.y - d.y)).toBeLessThan(80)
})

test('"Walk over" (come over) answers a wave too; an answer expires after 2 minutes', () => {
  const { office, clock } = makeOffice()
  const phone = open(office, account(), true)
  const desk = open(office, account())
  phone.say({ t: 'wave', to: desk.id })
  desk.say({ t: 'comeover', to: phone.id })
  expect(phone.of('cango').at(-1)).toMatchObject({ id: desk.id })
  clock.t += 2 * 60e3 + 1000
  phone.say({ t: 'phonego', to: desk.id })
  expect(lastProfile(desk, phone.id)?.pcall).toBeFalsy()
})

test('a wave back that answers nothing (no wave of mine) does not unlock Go', () => {
  const { office, clock } = makeOffice()
  const phone = open(office, account(), true)
  const desk = open(office, account())
  phone.say({ t: 'wave', to: desk.id })
  clock.t += 2 * 60e3 + 1000 // my wave is stale
  desk.say({ t: 'wave', to: phone.id }) // rings the phone instead (their own wave)
  expect(phone.of('cango')).toHaveLength(0)
  expect(phone.of('ring').at(-1)).toMatchObject({ kind: 'wave', from: desk.id })
  // their own wave rang me, so Answer (phonego to them) is allowed
  phone.say({ t: 'phonego', to: desk.id })
  expect(lastProfile(desk, phone.id)?.pcall).toBe(true)
})

test('a ring on a phone also reaches them on Slack, once per 10 minutes per sender', async () => {
  const sent: URLSearchParams[] = []
  const fakeFetch = ((url: string, init: RequestInit) => {
    const method = url.split('/').pop() as string
    if (method === 'chat.postMessage') sent.push(new URLSearchParams(String(init.body)))
    const body =
      method === 'conversations.open' ? { ok: true, channel: { id: 'D1' } } : { ok: true }
    return Promise.resolve(new Response(JSON.stringify(body)))
  }) as unknown as typeof fetch
  const wclock = { t: Date.UTC(2026, 11, 22, 12, 0) }
  const waves = createWaves(mkdtempSync(join(tmpdir(), 'multi-waves-')), {
    token: 'xoxb-test',
    host: 'localhost',
    now: () => wclock.t,
    fetch: fakeFetch,
    log: () => {},
  })
  const { office, clock } = makeOffice(undefined, waves)
  const phone = open(office, account(), true)
  const walker = open(office, account())
  waves.setMapping(phone.oid, 'U0PHONE0001')
  walkBeside(clock, walker, phone.id)
  clock.t += 6000 // stood there a while: the walk-up ring does not fire on its own
  office.tickRings()
  walker.say({ t: 'call', to: phone.id }) // so the walker rings on purpose
  await new Promise(r => setTimeout(r, 10))
  expect(phone.of('ring').at(-1)).toMatchObject({ kind: 'walkup', from: walker.id })
  expect(sent).toHaveLength(1)
  expect(sent[0].get('text')).toBe(
    `\u{1F4DE} ${walker.name.split(' ')[0]} is trying to reach you in the Office\n<https://localhost|Open the Office>`
  )
  // ringing again 5 minutes later: the ring goes out, the Slack message does not
  clock.t += 60e3
  wclock.t += 5 * 60e3
  walker.say({ t: 'call', to: phone.id })
  await new Promise(r => setTimeout(r, 10))
  expect(phone.of('ring')).toHaveLength(2)
  expect(sent).toHaveLength(1)
})

// ---- part 3: the walker sees the ring --------------------------------------------------------------

test('Call: rings a phone beside me, shows Ringing then No answer; limited to one per 30 s', () => {
  const { office, clock } = makeOffice()
  const phone = open(office, account(), true)
  const walker = open(office, account())
  expect(walkBeside(clock, walker, phone.id)).toBeLessThan(80)
  clock.t += 6000 // stood there a while: the walk-up ring no longer fires on its own
  office.tickRings()
  expect(phone.of('ring')).toHaveLength(0)
  walker.say({ t: 'call', to: phone.id })
  expect(phone.of('ring').at(-1)).toMatchObject({ kind: 'walkup', from: walker.id })
  expect(walker.of('ringing').at(-1)).toMatchObject({ id: phone.id, alerts: false, open: true })
  walker.say({ t: 'call', to: phone.id })
  expect(phone.of('ring')).toHaveLength(1)
  expect(walker.of('notice').at(-1)!.text).toContain('You just rang')
  // Decline
  phone.say({ t: 'ringend', from: walker.id })
  expect(walker.of('ringres').at(-1)).toMatchObject({ id: phone.id, result: 'none' })
  // 30 s later Call works again; this one rings out (a walk-up rings for up to 5 minutes)
  clock.t += 30e3
  walker.say({ t: 'call', to: phone.id })
  expect(phone.of('ring')).toHaveLength(2)
  clock.t += 33e3
  office.tickRings()
  expect(walker.of('ringres')).toHaveLength(1) // still ringing after 33 s
  clock.t += 5 * 60e3
  office.tickRings()
  expect(walker.of('ringres')).toHaveLength(2)
  expect(walker.of('ringres').at(-1)!.result).toBe('none')
  expect(phone.of('ring')).toHaveLength(2) // the walk-up check did not ring it again
})

test('Call answered: the walker sees "answered"; alerts=true when the phone has a push subscription', () => {
  const { office, clock } = makeOffice()
  const phone = open(office, account(), true)
  subscribed.add(phone.oid)
  const walker = open(office, account())
  walkBeside(clock, walker, phone.id)
  clock.t += 6000
  walker.say({ t: 'call', to: phone.id })
  expect(walker.of('ringing').at(-1)!.alerts).toBe(true)
  phone.say({ t: 'phonego', to: walker.id })
  expect(walker.of('ringres').at(-1)).toMatchObject({ id: phone.id, result: 'answered' })
})

test('Call from far away is refused; someone on desktop + phone is not a phone user and is never rung this way', () => {
  const { office, clock } = makeOffice()
  const phone = open(office, account(), true)
  const walker = open(office, account())
  walker.say({ t: 'call', to: phone.id })
  const near = Math.hypot(
    posOf(walker, phone.id).x - posOf(walker, walker.id).x, // not moved yet: its welcome spot
    posOf(walker, phone.id).y - posOf(walker, walker.id).y
  )
  if (near >= 112) {
    expect(phone.of('ring')).toHaveLength(0)
    expect(walker.of('notice').at(-1)!.text).toContain('Walk up to')
  }
  const acct = account()
  const desk = open(office, acct)
  const companion = open(office, acct, true)
  walkBeside(clock, walker, desk.id)
  clock.t += 2000
  office.tickRings()
  walker.say({ t: 'call', to: desk.id })
  expect(companion.of('ring')).toHaveLength(0)
  expect(walker.of('ringing').filter(m => m.id === desk.id)).toHaveLength(0)
})

// ---- one person is never in the office twice --------------------------------------------------

test('no device order puts the same person in the office twice (parked phone, desktop, reloads)', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'multi-once-'))
  const acct = account()
  const oid = accountOid(acct)
  // their own desk, so a closed phone stays parked at it
  writeFileSync(
    join(dataDir, 'claims.json'),
    JSON.stringify({ s1: { name: acct.name, owner: oid } })
  )
  const { office } = makeOffice(dataDir)
  const count = () => {
    const look = open(office, account())
    const n = look.welcome.players.filter(p => p.oid === oid).length
    look.close()
    return n
  }
  // phone at the desk, then the app closes: parked, still one person
  const phone = open(office, acct, true)
  phone.say({ t: 'phonego', room: 'desk' })
  expect(phone.of('seated').at(-1)).toBeDefined()
  phone.close()
  expect(count()).toBe(1)
  // the laptop opens while the phone is parked
  const desk = open(office, acct)
  expect(count()).toBe(1)
  // the phone opens again alongside the laptop
  const phone2 = open(office, acct, true)
  expect(phone2.id).toBe(desk.id)
  expect(count()).toBe(1)
  // the laptop reloads (a second desktop tab replaces the first)
  const desk2 = open(office, acct)
  expect(desk.of('replaced')).toHaveLength(1)
  expect(count()).toBe(1)
  // the laptop closes: the phone carries on as that person
  desk2.close()
  expect(count()).toBe(1)
  // and the laptop comes back while the phone is the person
  const desk3 = open(office, acct)
  expect(desk3.id).toBe(desk2.id) // took the avatar back from the phone, same person
  expect(count()).toBe(1)
  // a second phone replaces the first companion, still one person
  open(office, acct, true)
  expect(count()).toBe(1)
})

test('two accounts of one human are two people: the approver is warned instead', () => {
  // laptop on a login the host set up, phone on a signed-up account with another email.
  // They are different accounts, so the Office cannot know they are one human.
  const { office } = makeOffice()
  const first = accounts.seed(`twin-${Date.now()}`, 'Sam Twin', 'admin')
  const pending = accounts.createPending({
    email: `sam.twin${Date.now()}@example.com`,
    name: 'sam  twin',
    passwordHash: 'x',
  })
  if (!pending.ok) throw new Error(pending.reason)
  accounts.decide(pending.row.id, 'approve', 'test')
  const phoneAcct = accounts.findById(pending.row.id)!
  open(office, first)
  open(office, phoneAcct, true)
  const look = open(office, account())
  expect(
    look.welcome.players.filter(p => p.name === 'Sam Twin' || p.name === 'sam  twin')
  ).toHaveLength(2)
  // what the approver would have been told when the phone account was requested
  expect(accounts.lookalikes(pending.row.id)).toContainEqual({
    name: 'Sam Twin',
    method: 'login set up by the host',
  })
})

// ---- part 4: a call that moves between devices must get fresh connections at once -------------------

test('call moves laptop to phone: everyone else is told to drop the old connection and reconnect', () => {
  const { office, clock } = makeOffice()
  const acct = account()
  const desk = open(office, acct)
  const other = open(office, account())
  walkBeside(clock, desk, other.id)
  const phone = open(office, acct, true)
  expect(other.of('resync')).toHaveLength(0)
  phone.say({ t: 'phonetake' })
  expect(other.of('resync')).toEqual([{ t: 'resync', id: desk.id }])
  expect(phone.of('resync')).toHaveLength(0) // not told about itself
})

test('call moves phone to laptop: everyone else is told to reconnect', () => {
  const { office } = makeOffice()
  const acct = account()
  const other = open(office, account())
  const phone = open(office, acct, true)
  expect(other.of('resync')).toHaveLength(0)
  const desk = open(office, acct)
  expect(desk.id).toBe(phone.id)
  expect(other.of('resync')).toEqual([{ t: 'resync', id: desk.id }])
})

test('a phone Go from a desktop session also resyncs the call', () => {
  const { office } = makeOffice()
  const acct = account()
  const desk = open(office, acct)
  const phone = open(office, acct, true)
  const other = open(office, account())
  other.say({ t: 'wave', to: desk.id })
  phone.say({ t: 'phonego', to: other.id })
  expect(other.of('resync').map(m => m.id)).toContain(desk.id)
})

// ---- part 5: walking up to a phone rings it until they join, like a laptop joining at once --------------

/** Walks up to a phone and stands there until it rings on its own. */
const walkUpAndRing = (
  clock: { t: number },
  walker: Conn,
  phone: Conn,
  office: ReturnType<typeof makeOffice>['office']
) => {
  walkBeside(clock, walker, phone.id)
  office.tickRings()
  clock.t += 1600
  office.tickRings()
}

test('walk-up: a phone with the Office closed gets a push alert every 12 s until they join', () => {
  const { office, clock } = makeOffice()
  const phone = open(office, account(), true)
  subscribed.add(phone.oid)
  const walker = open(office, account())
  phone.say({ t: 'vis', hidden: true })
  sentPush.length = 0
  walkUpAndRing(clock, walker, phone, office)
  expect(phone.of('ring').at(-1)).toMatchObject({ kind: 'walkup', from: walker.id })
  expect(sentPush.map(p => p.title)).toEqual([`${walker.name} wants to talk`])
  for (let i = 0; i < 4; i++) {
    clock.t += 6e3
    office.tickRings()
  }
  expect(sentPush).toHaveLength(3) // at 0, 12 s, 24 s
  // they answer: no more alerts
  phone.say({ t: 'phonego', to: walker.id })
  clock.t += 30e3
  office.tickRings()
  expect(sentPush).toHaveLength(3)
})

/** A phone whose app is closed but parked at its own desk (so laptops can still walk over to it). */
const parkedPhone = () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'multi-park-'))
  const acct = account()
  writeFileSync(
    join(dataDir, 'claims.json'),
    JSON.stringify({ s1: { name: acct.name, owner: accountOid(acct) } })
  )
  const { office, clock } = makeOffice(dataDir)
  const phone = open(office, acct, true)
  subscribed.add(phone.oid)
  phone.close()
  return { office, clock, acct, phone }
}

test('walk-up: the alerts stop when the walker leaves, and the ring is not replayed when the phone opens', () => {
  const { office, clock, acct, phone } = parkedPhone()
  const walker = open(office, account())
  sentPush.length = 0
  walkUpAndRing(clock, walker, phone, office)
  expect(sentPush).toHaveLength(1)
  const from = walked.get(walker)!
  const at = posOf(walker, phone.id)
  const dir = from.x < at.x ? -1 : 1
  for (let i = 1; i <= 40; i++) {
    clock.t += 200
    walker.say({ t: 'move', x: from.x + dir * i * 8, y: from.y })
  }
  expect(walker.of('snap')).toHaveLength(0)
  office.tickRings()
  clock.t += 13e3
  office.tickRings()
  expect(sentPush).toHaveLength(1)
  const back = open(office, acct, true)
  expect(back.of('ring').filter(m => m.kind === 'walkup')).toHaveLength(0)
})

test('walk-up: tapping the alert later still shows the ring while the walker is there (past 90 s)', () => {
  const { office, clock, acct, phone } = parkedPhone()
  const walker = open(office, account())
  walkUpAndRing(clock, walker, phone, office)
  for (let i = 0; i < 24; i++) {
    clock.t += 6e3
    office.tickRings() // 144 s of ringing
  }
  const back = open(office, acct, true)
  expect(back.of('ring').at(-1)).toMatchObject({ kind: 'walkup', from: walker.id })
  back.say({ t: 'phonego', to: walker.id }) // Answer works from the new device
  expect(lastProfile(walker, back.id)).toMatchObject({ pcall: true })
})

test('walk-up: a declined ring stops the alerts', () => {
  const { office, clock } = makeOffice()
  const phone = open(office, account(), true)
  subscribed.add(phone.oid)
  const walker = open(office, account())
  phone.say({ t: 'vis', hidden: true })
  sentPush.length = 0
  walkUpAndRing(clock, walker, phone, office)
  phone.say({ t: 'ringend', from: walker.id })
  clock.t += 30e3
  office.tickRings()
  expect(sentPush).toHaveLength(1)
})
