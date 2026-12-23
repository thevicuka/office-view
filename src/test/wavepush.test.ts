// Every wave also reaches the person's phones as a push alert ("I may have the Office open on my
// MacBook but I'm going out"): not in the Office, or on a laptop that is hidden, idle or in focus. A desktop in
// focus is skipped (it shows the toast); a phone never is. One alert per kind per 8 s.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createECDH, randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { ACTIVE_MS } from '@/lib/activity'
import { createAccounts, type Accounts } from '@/lib/accounts'
import { createOffice } from '@/lib/office'
import { createPush, type Push } from '@/lib/push'
import type { OfficeMap, ServerMessage } from '@/types'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap
let accounts: Accounts
beforeAll(() => {
  accounts = createAccounts(mkdtempSync(join(tmpdir(), 'wp-acct-')))
})
afterAll(() => accounts.close())
let n = 0

const setup = (subscribed: (oid: string) => boolean = () => true) => {
  const sent: {
    oid: string
    title: string
    body: string
    tag: string
    skipDesktop: boolean
  }[] = []
  const fake = {
    publicKey: 'k',
    subscribe: () => {},
    unsubscribe: () => {},
    has: subscribed,
    notify: async (
      oid: string,
      m: { title: string; body: string; tag: string },
      o?: { skipDesktop?: boolean }
    ) => (sent.push({ oid, ...m, skipDesktop: !!o?.skipDesktop }), 1),
    flush: () => {},
  } as unknown as Push
  const clock = { t: Date.UTC(2026, 11, 22, 12, 0) }
  const office = createOffice(
    map,
    { port: 0, dataDir: mkdtempSync(join(tmpdir(), 'wp-')), basePath: '', testMode: false },
    accounts,
    new Map(),
    undefined,
    { now: () => clock.t, push: fake }
  )
  return { office, clock, sent }
}

type Got = ServerMessage
const open = (
  office: ReturnType<typeof createOffice>,
  acct: ReturnType<Accounts['seed']>,
  phone = false
) => {
  class Fake extends EventEmitter {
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
  const ws = new Fake()
  office.onConnection(ws as unknown as WebSocket, acct)
  const say = (m: object) => ws.emit('message', JSON.stringify(m))
  say({ t: 'join', token: 'x', phone })
  const w = ws.got.find(m => m.t === 'welcome') as Extract<Got, { t: 'welcome' }>
  return { ws, say, id: w.id, oid: w.players.find(p => p.id === w.id)!.oid, welcome: w }
}
const person = (office: ReturnType<typeof createOffice>, phone = false) =>
  open(office, accounts.seed(`wp${++n}_${Date.now()}`, `Wp Person${n}`, 'member'), phone)

test('away entirely: a desk-card wave sends a push alert, and the ring waits for the phone', () => {
  const { office, sent, clock } = setup()
  const walter = person(office)
  const bobAcct = accounts.seed(`wpaway${Date.now()}`, 'Bob Away', 'member')
  const first = open(office, bobAcct) // learn his public id, then he leaves
  const bobOid = first.oid
  first.ws.close()
  walter.say({ t: 'wave', oid: bobOid })
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({
    oid: bobOid,
    title: expect.stringContaining('waved at you'),
    body: 'Open the Office to answer',
    tag: 'wave',
  })
  // he opens the Office on his phone within 90 s: the ring is there
  clock.t += 20e3
  const phone = open(office, bobAcct, true)
  expect(phone.ws.got.find(m => m.t === 'ring')).toMatchObject({ kind: 'wave' })
})

test('on the laptop, Office open and in focus: the phone still gets the alert, the desktop is skipped', () => {
  const { office, sent } = setup()
  const walter = person(office)
  const ana = person(office)
  walter.say({ t: 'wave', to: ana.id })
  expect(ana.ws.got.some(m => m.t === 'wave')).toBe(true) // the toast, as before
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({ tag: 'wave', skipDesktop: true })
  expect(sent[0].title).toContain('waved at you')
})

test('on the laptop, tab hidden or idle: the alert goes to every device', () => {
  const { office, sent, clock } = setup()
  const ana = person(office)
  ana.say({ t: 'vis', hidden: true })
  person(office).say({ t: 'wave', to: ana.id })
  expect(sent.map(x => x.skipDesktop)).toEqual([false])
  clock.t += 10e3
  ana.say({ t: 'vis', hidden: false })
  clock.t += ACTIVE_MS + 1000 // visible but idle
  person(office).say({ t: 'wave', to: ana.id })
  expect(sent.map(x => x.skipDesktop)).toEqual([false, false])
})

test('on a phone with the Office open in front of them: the ring in the app and the alert', () => {
  const { office, sent } = setup()
  const ph = person(office, true)
  person(office).say({ t: 'wave', to: ph.id })
  expect(sent).toHaveLength(1)
  expect(ph.ws.got.filter(m => m.t === 'ring')).toHaveLength(1)
})

test('real push: with the laptop in focus only the phone subscription is sent to', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wp-push-'))
  const urls: string[] = []
  const push = createPush(dir, { fetch: async url => (urls.push(url), { status: 201 }) })
  const clock = { t: Date.UTC(2026, 11, 22, 12, 0) }
  const office = createOffice(
    map,
    { port: 0, dataDir: dir, basePath: '', testMode: false },
    accounts,
    new Map(),
    undefined,
    { now: () => clock.t, push }
  )
  const ana = person(office)
  const keys = () => ({
    p256dh: (() => {
      const e = createECDH('prime256v1')
      return e.generateKeys().toString('base64url')
    })(),
    auth: randomBytes(16).toString('base64url'),
  })
  const PHONE = 'https://fcm.googleapis.com/fcm/send/PHONE'
  const LAPTOP = 'https://fcm.googleapis.com/fcm/send/LAPTOP'
  push.subscribe(ana.oid, { endpoint: PHONE, keys: keys(), phone: true })
  push.subscribe(ana.oid, { endpoint: LAPTOP, keys: keys(), phone: false })
  const settle = () => new Promise(r => setTimeout(r, 20))
  person(office).say({ t: 'wave', to: ana.id })
  expect(urls).toEqual([PHONE]) // the push request starts in the same tick as the wave: no wait, no queue
  await settle()
  expect(urls).toEqual([PHONE])
  clock.t += 10e3 // laptop tab in the background: both devices
  ana.say({ t: 'vis', hidden: true })
  person(office).say({ t: 'wave', to: ana.id })
  await settle()
  expect(urls.slice(1).sort()).toEqual([LAPTOP, PHONE])
})

test('one alert per kind per 8 s, and nothing without a subscription', () => {
  const { office, sent, clock } = setup()
  const walter = person(office)
  const ana = person(office)
  clock.t += ACTIVE_MS + 1000
  walter.say({ t: 'wave', to: ana.id })
  person(office).say({ t: 'wave', to: ana.id }) // another waver in the same 8 s: limited
  expect(sent).toHaveLength(1)
  clock.t += 9e3
  person(office).say({ t: 'wave', to: ana.id }) // after 8 s it goes out again
  expect(sent).toHaveLength(2)
  const quiet = setup(() => false)
  const v2 = person(quiet.office)
  const a2 = person(quiet.office)
  quiet.clock.t += ACTIVE_MS + 1000
  v2.say({ t: 'wave', to: a2.id })
  expect(quiet.sent).toHaveLength(0)
})

test('welcome says whether any device has alerts on (the Settings prompt)', () => {
  expect(person(setup(() => true).office).welcome.pushOn).toBe(true)
  expect(person(setup(() => false).office).welcome.pushOn).toBe(false)
})

test('an unanswered wave keeps ringing the phone every 12 s for a minute; opening the Office stops it', () => {
  const { office, sent, clock } = setup()
  const walter = person(office)
  const bobAcct = accounts.seed(`wprep${Date.now()}`, 'Bob Repeat', 'member')
  const first = open(office, bobAcct)
  const bobOid = first.oid
  first.ws.close()
  walter.say({ t: 'wave', oid: bobOid })
  expect(sent).toHaveLength(1)
  office.tickRings()
  expect(sent).toHaveLength(1) // not before 12 s
  for (let i = 0; i < 4; i++) {
    clock.t += 13e3
    office.tickRings()
  }
  expect(sent.filter(s => s.tag === 'wave')).toHaveLength(5)
  clock.t += 13e3 // past a minute: it stops by itself
  office.tickRings()
  expect(sent).toHaveLength(5)

  // a second wave: Bob opens his phone after one repeat, and the pushes stop
  clock.t += 20e3
  const before = sent.length
  const carol = person(office)
  carol.say({ t: 'wave', oid: bobOid })
  expect(sent).toHaveLength(before + 1)
  clock.t += 13e3
  office.tickRings()
  expect(sent).toHaveLength(before + 2)
  open(office, bobAcct, true)
  clock.t += 13e3
  office.tickRings()
  expect(sent).toHaveLength(before + 2)
})
