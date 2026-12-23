// "Still in the office?": an idle phone is asked once and leaves the Office if nobody answers.
// Laptops are never asked, and a phone in a call is never interrupted. Fake sockets and a fake clock.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccounts, type Accounts } from '@/lib/accounts'
import { createOffice } from '@/lib/office'
import type { OfficeMap, ServerMessage } from '@/types'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap
let accounts: Accounts
beforeAll(() => {
  accounts = createAccounts(mkdtempSync(join(tmpdir(), 'idle-acct-')))
})
afterAll(() => accounts.close())

const MIN = 60 * 1000
let n = 0
const makeOffice = (pushed: { oid: string; tag: string }[] = []) => {
  const clock = { t: Date.UTC(2026, 11, 23, 22, 0) }
  const push = {
    has: () => true,
    notify: async (oid: string, msg: { tag: string }) => {
      pushed.push({ oid, tag: msg.tag })
      return { sent: 1, gone: 0 }
    },
  } as unknown as import('@/lib/push').Push
  const office = createOffice(
    map,
    { port: 0, dataDir: mkdtempSync(join(tmpdir(), 'idle-')), basePath: '', testMode: false },
    accounts,
    new Map(),
    undefined,
    { now: () => clock.t, push, phoneIdleMs: 15 * MIN, phoneAskMs: 2 * MIN }
  )
  return { office, clock, pushed }
}

type Got = ServerMessage
const connect = (
  office: ReturnType<typeof createOffice>,
  phone: boolean,
  acct?: ReturnType<Accounts['seed']>
) => {
  const a = acct ?? accounts.seed(`i${++n}_${Date.now()}`, `Idle${n}`, 'member')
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
  const ws = new FakeSocket()
  office.onConnection(ws as unknown as WebSocket, a)
  const say = (m: object) => ws.emit('message', JSON.stringify(m))
  say({ t: 'join', token: 'x', phone })
  const welcome = ws.got.find(m => m.t === 'welcome') as Extract<Got, { t: 'welcome' }>
  const me = welcome.players.find(p => p.id === welcome.id)!
  const has = (t: Got['t']) => ws.got.some(m => m.t === t)
  return { ws, say, id: welcome.id, oid: me.oid, has, acct: a }
}
const leftIds = (c: ReturnType<typeof connect>) =>
  c.ws.got.filter(m => m.t === 'left').map(m => (m as Extract<Got, { t: 'left' }>).id)

test('an idle phone is asked after 15 minutes and leaves after 2 more without an answer', () => {
  const { office, clock } = makeOffice()
  const laptop = connect(office, false)
  const phone = connect(office, true)
  clock.t += 14 * MIN
  office.tickIdle()
  expect(phone.has('stillhere')).toBe(false)
  clock.t += 1 * MIN + 1000
  office.tickIdle()
  expect(phone.has('stillhere')).toBe(true)
  expect(laptop.has('stillhere')).toBe(false)
  clock.t += 2 * MIN
  office.tickIdle()
  expect(phone.has('idleout')).toBe(true)
  expect(phone.ws.readyState).toBe(3)
  expect(leftIds(laptop)).toContain(phone.id)
  expect(laptop.has('idleout')).toBe(false) // laptops unaffected
})

test('"Yes, I\'m here" (any tap) keeps the phone in and starts the 15 minutes again', () => {
  const { office, clock } = makeOffice()
  const laptop = connect(office, false)
  const phone = connect(office, true)
  clock.t += 15 * MIN + 1000
  office.tickIdle()
  expect(phone.has('stillhere')).toBe(true)
  clock.t += 1 * MIN
  phone.say({ t: 'act' })
  expect(phone.has('stillok')).toBe(true)
  clock.t += 5 * MIN
  office.tickIdle()
  expect(phone.has('idleout')).toBe(false)
  expect(leftIds(laptop)).not.toContain(phone.id)
})

test('a phone in a call is never asked', () => {
  const { office, clock } = makeOffice()
  const host = connect(office, false)
  const phone = connect(office, true)
  host.say({
    t: 'mcreate',
    title: 'Standup',
    agenda: '',
    room: 'meet1',
    startAt: clock.t + 10 * MIN,
    duration: 60,
    invitees: [phone.oid],
  })
  clock.t += 10 * MIN + 1000
  office.tickMeetings()
  phone.say({ t: 'phonego', room: 'meet1' })
  expect(phone.has('seated')).toBe(true)
  for (let i = 0; i < 10; i++) {
    clock.t += 5 * MIN
    office.tickIdle()
  }
  expect(phone.has('stillhere')).toBe(false)
  expect(phone.has('idleout')).toBe(false)
})

test('laptops are never asked, however long they sit', () => {
  const { office, clock } = makeOffice()
  const laptop = connect(office, false)
  clock.t += 3 * 60 * MIN
  office.tickIdle()
  clock.t += 3 * MIN
  office.tickIdle()
  expect(laptop.has('stillhere')).toBe(false)
  expect(laptop.has('idleout')).toBe(false)
})

test('a phone in the background gets a push alert, and leaves if it does not answer', () => {
  const pushed: { oid: string; tag: string }[] = []
  const { office, clock } = makeOffice(pushed)
  const laptop = connect(office, false)
  const phone = connect(office, true)
  phone.say({ t: 'vis', hidden: true })
  clock.t += 15 * MIN + 1000
  office.tickIdle()
  expect(pushed.some(p => p.oid === phone.oid && p.tag === 'stillhere')).toBe(true)
  clock.t += 2 * MIN
  office.tickIdle()
  expect(leftIds(laptop)).toContain(phone.id)
})

test('opening the Office again after leaving puts the phone straight back', () => {
  const { office, clock } = makeOffice()
  const laptop = connect(office, false)
  const phone = connect(office, true)
  clock.t += 15 * MIN + 1000
  office.tickIdle()
  clock.t += 2 * MIN
  office.tickIdle()
  expect(phone.has('idleout')).toBe(true)
  const again = connect(office, true, phone.acct)
  expect(again.has('welcome')).toBe(true)
  expect(laptop.ws.got.some(m => m.t === 'joined' && m.player.id === again.id)).toBe(true)
})
