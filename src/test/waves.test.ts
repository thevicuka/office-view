// Waves, knocks and rings: one Slack message from the Slack bot per sender and person in 10 minutes, in the Office or
// not, never when they opted out; waves at people who are away are also kept for their next visit.
// A fake Slack stands in.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccounts, type Accounts } from '@/lib/accounts'
import { createOffice } from '@/lib/office'
import { createWaves, dmText, matchSlack } from '@/lib/waves'
import type { OfficeMap, ServerMessage } from '@/types'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap
let accounts: Accounts
beforeAll(() => {
  accounts = createAccounts(mkdtempSync(join(tmpdir(), 'wv-acct-')))
})
afterAll(() => accounts.close())
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
/** One wave per 1.5 s per person (real clock), so tests that wave twice wait that out. */
const gap = () => sleep(1600)
let n = 0

const setup = (token: string | null = 'xoxb-test') => {
  const calls: { method: string; args: URLSearchParams }[] = []
  const fakeFetch = ((url: string, init: RequestInit) => {
    const method = url.split('/').pop() as string
    const args = new URLSearchParams(String(init.body))
    calls.push({ method, args })
    const body =
      method === 'conversations.open' ? { ok: true, channel: { id: 'D1' } } : { ok: true }
    return Promise.resolve(new Response(JSON.stringify(body)))
  }) as unknown as typeof fetch
  const clock = { t: Date.UTC(2026, 11, 22, 12, 0) }
  const dataDir = mkdtempSync(join(tmpdir(), 'wv-'))
  const waves = createWaves(dataDir, {
    token: token ?? undefined,
    host: 'office.example.com',
    now: () => clock.t,
    fetch: fakeFetch,
    log: () => {},
  })
  const office = createOffice(
    map,
    { port: 0, dataDir, basePath: '', testMode: false },
    accounts,
    new Map(),
    undefined,
    { now: () => clock.t, waves, graceMs: 0 } // grace: grace.test.ts
  )
  const connect = (name: string) => {
    const seeded = accounts.seed(`w${++n}-${Date.now()}`, name, 'member')
    accounts.setEmail(seeded.id, `w${n}@example.com`)
    const acct = accounts.findById(seeded.id)!
    class Fake extends EventEmitter {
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
    const ws = new Fake()
    office.onConnection(ws as unknown as WebSocket, acct)
    const say = (m: object) => ws.emit('message', JSON.stringify(m))
    say({ t: 'join', token: 'x' })
    const w = ws.got.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>
    return { say, ws, oid: w.players.find(p => p.id === w.id)!.oid, acct }
  }
  return { office, waves, clock, calls, connect }
}
const connect2 = (
  office: ReturnType<typeof createOffice>,
  acct: Parameters<ReturnType<typeof createOffice>['onConnection']>[1]
) => {
  class Fake extends EventEmitter {
    readyState = 1
    got: ServerMessage[] = []
    send(s: string) {
      this.got.push(JSON.parse(s))
    }
    close() {}
  }
  const ws = new Fake()
  office.onConnection(ws as unknown as WebSocket, acct)
  ws.emit('message', JSON.stringify({ t: 'join', token: 'x' }))
  return ws
}
const posts = (calls: { method: string; args: URLSearchParams }[]) =>
  calls.filter(c => c.method === 'chat.postMessage')

const LINK = '\n<https://office.example.com|Open the Office>'

test('the message wording', () => {
  const host = 'office.example.com'
  expect(dmText('Alex', { kind: 'wave' }, host)).toBe(
    `\u{1F44B} Alex waved at you in the Office${LINK}`
  )
  expect(dmText('Alex', { kind: 'knock', room: 'Meeting 1' }, host)).toBe(
    `\u{1F6AA} Alex knocked on Meeting 1 in the Office${LINK}`
  )
  expect(dmText('Alex', { kind: 'ring' }, host)).toBe(
    `\u{1F4DE} Alex is trying to reach you in the Office${LINK}`
  )
  expect(dmText('Alex', { kind: 'ring', desk: true }, host)).toBe(
    `\u{1F4DE} Alex is at your desk in the Office${LINK}`
  )
})

test('a wave at someone in the Office writes to them on Slack too; the toast stays', async () => {
  const { waves, calls, connect } = setup()
  const alex = connect('Alex Morgan')
  const bob = connect('Bob Reed')
  waves.setMapping(bob.oid, 'U0BOB000001')
  alex.say({ t: 'wave', oid: bob.oid }) // Bob is online: a normal wave
  await sleep(10)
  expect(bob.ws.got.some(m => m.t === 'wave')).toBe(true) // the in-Office toast is unchanged
  expect(waves.take(bob.oid)).toHaveLength(0) // nothing kept for a later visit
  expect(posts(calls)).toHaveLength(1)
  expect(calls.find(c => c.method === 'conversations.open')!.args.get('users')).toBe('U0BOB000001')
  expect(posts(calls)[0].args.get('text')).toBe(`\u{1F44B} Alex waved at you in the Office${LINK}`)
})

test('a wave by player id (the toast path) also writes, once; a wave at nobody does not', async () => {
  const { waves, calls, connect } = setup()
  const alex = connect('Alex Morgan')
  const bob = connect('Bob Reed')
  waves.setMapping(bob.oid, 'U0BOB000001')
  alex.say({ t: 'wave' }) // a wave at the room, no one in particular
  await sleep(10)
  expect(calls).toHaveLength(0)
  const bobId = (
    bob.ws.got.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>
  ).id
  await gap()
  alex.say({ t: 'wave', to: bobId })
  await sleep(10)
  expect(posts(calls)).toHaveLength(1)
})

test('one message per sender and person in 10 minutes, then another', async () => {
  const { waves, clock, calls, connect } = setup()
  const alex = connect('Alex Morgan')
  const bob = connect('Bob Reed')
  const cat = connect('Cat Dune')
  waves.setMapping(bob.oid, 'U0BOB000001')
  waves.setMapping(cat.oid, 'U0CAT000001')
  alex.say({ t: 'wave', oid: bob.oid })
  await sleep(10)
  expect(posts(calls)).toHaveLength(1)
  // 9 minutes later: nothing more for Bob
  await gap()
  clock.t += 9 * 60e3
  alex.say({ t: 'wave', oid: bob.oid })
  await sleep(10)
  expect(posts(calls)).toHaveLength(1)
  // but the limit is per sender and person: Cat gets hers
  await gap()
  alex.say({ t: 'wave', oid: cat.oid })
  await sleep(10)
  expect(posts(calls)).toHaveLength(2)
  // another sender can still write to Bob
  cat.say({ t: 'wave', oid: bob.oid })
  await sleep(10)
  expect(posts(calls)).toHaveLength(3)
  // 10 minutes after the first message: Alex's wave at Bob goes again
  await gap()
  clock.t += 61e3
  alex.say({ t: 'wave', oid: bob.oid })
  await sleep(10)
  expect(posts(calls)).toHaveLength(4)
  expect(posts(calls)[3].args.get('channel')).toBe('D1')
})

test('an away person sees the wave when they open the Office, and the Slack bot writes to them', async () => {
  const { waves, clock, calls, connect } = setup()
  const alex = connect('Alex Morgan')
  const bob = connect('Bob Reed')
  const bobOid = bob.oid
  waves.setMapping(bobOid, 'U0BOB000001')
  bob.ws.close() // Bob leaves the Office
  clock.t += 5000
  alex.say({ t: 'wave', oid: bobOid })
  await sleep(10)
  expect(posts(calls)).toHaveLength(1)
  expect(calls.find(c => c.method === 'conversations.open')!.args.get('users')).toBe('U0BOB000001')
  expect(posts(calls)[0].args.get('channel')).toBe('D1')
  expect(posts(calls)[0].args.get('text')).toBe(`\u{1F44B} Alex waved at you in the Office${LINK}`)
  // a second wave 5 minutes later: remembered for Bob, but no second message
  await gap()
  clock.t += 5 * 60e3
  alex.say({ t: 'wave', oid: bobOid })
  await sleep(10)
  expect(posts(calls)).toHaveLength(1)
  // 11 minutes after the first message: allowed again
  await gap()
  clock.t += 6 * 60e3
  alex.say({ t: 'wave', oid: bobOid })
  await sleep(10)
  expect(posts(calls)).toHaveLength(2)
  // what waits for Bob: one note from Alex with the count, and then nothing more
  const list = waves.take(bobOid)
  expect(list).toHaveLength(1)
  expect(list[0]).toMatchObject({ name: 'Alex Morgan', n: 3 })
  expect(waves.take(bobOid)).toHaveLength(0)
})

test('a knock on a locked room writes to the people inside', async () => {
  const { waves, calls, connect } = setup()
  const alex = connect('Alex Morgan')
  const bob = connect('Bob Reed')
  const cat = connect('Cat Dune') // outside, not in the room
  waves.setMapping(bob.oid, 'U0BOB000001')
  waves.setMapping(cat.oid, 'U0CAT000001')
  const meet1 = map.rooms.find(r => r.id === 'meet1')!
  const T = map.tile
  const spot = { x: (meet1.spot[0] + 0.5) * T, y: (meet1.spot[1] - 2 + 0.5) * T }
  const w = bob.ws.got.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>
  let { x, y } = w.players.find(p => p.id === w.id)!
  for (let i = 0; i < 600; i++) {
    const d = Math.hypot(spot.x - x, spot.y - y)
    if (d < 1) break
    const k = Math.min(1, 40 / d)
    x += (spot.x - x) * k
    y += (spot.y - y) * k
    bob.say({ t: 'move', x, y })
    await sleep(0)
  }
  bob.say({ t: 'lock' })
  expect(calls).toHaveLength(0)
  alex.say({ t: 'knock', room: 'meet1' })
  await sleep(10)
  expect(posts(calls)).toHaveLength(1)
  expect(calls.find(c => c.method === 'conversations.open')!.args.get('users')).toBe('U0BOB000001')
  expect(posts(calls)[0].args.get('text')).toBe(
    `\u{1F6AA} Alex knocked on ${meet1.name} in the Office${LINK}`
  )
})

test('no message when they opted out, or without a match (one log line); the note still waits', async () => {
  const logs: string[] = []
  const { waves, calls, clock, connect } = setup()
  const alex = connect('Alex Morgan')
  const bob = connect('Bob Reed')
  const cat = connect('Cat Dune')
  waves.setMapping(bob.oid, 'U0BOB000001')
  bob.say({ t: 'slackwaves', on: false })
  expect(bob.ws.got.filter(m => m.t === 'slackwaves').at(-1)).toMatchObject({ on: false })
  alex.say({ t: 'wave', oid: bob.oid }) // Bob is online, but opted out
  await sleep(10)
  expect(calls).toHaveLength(0)
  bob.ws.close()
  await gap()
  clock.t += 5000
  alex.say({ t: 'wave', oid: bob.oid })
  await sleep(10)
  expect(calls).toHaveLength(0) // opted out
  expect(waves.take(bob.oid)).toHaveLength(1) // but the note waits for the next visit

  cat.ws.close()
  await gap()
  clock.t += 5000
  alex.say({ t: 'wave', oid: cat.oid }) // no Slack match for Cat
  await sleep(10)
  expect(calls).toHaveLength(0)
  expect(waves.take(cat.oid)).toHaveLength(1)

  // the unmatched skip leaves one log line
  const dir = mkdtempSync(join(tmpdir(), 'wv-log-'))
  const w2 = createWaves(dir, {
    token: 'x',
    host: 'h',
    fetch: (() => {}) as never,
    log: m => logs.push(m),
  })
  expect(await w2.dm('nobody', { oid: 'v', name: 'Alex' })).toBe('not-matched')
  expect(logs).toEqual(['wave dm to nobody: skipped, no Slack match'])
})

test('with no Slack token the wave still waits for the next visit', async () => {
  const { waves, calls, connect } = setup(null)
  const alex = connect('Alex Morgan')
  const bob = connect('Bob Reed')
  waves.setMapping(bob.oid, 'U0BOB000001')
  bob.ws.close()
  alex.say({ t: 'wave', oid: bob.oid })
  await sleep(10)
  expect(calls).toHaveLength(0)
  expect(waves.take(bob.oid)).toHaveLength(1)
})

test('matching: email first, then a single name match', () => {
  const slack = [
    { id: 'U1', name: 'Iris Park', email: 'iris.p@example.org' },
    { id: 'U2', name: 'Theo Grant', email: 'theo.chat@example.org' },
    { id: 'U3', name: 'Lena Cho', email: 'lena@example.org' },
    { id: 'U4', name: 'Omar Haddad', email: 'omar@example.org' },
    { id: 'U5', name: 'Jordan', email: 'jordan.lee@example.net' },
    { id: 'U6', name: 'Alex Morgan', email: 'alex.morgan@example.net' },
    { id: 'U7', name: 'Robin', email: 'a@x.com' },
    { id: 'U8', name: 'Robin', email: 'b@x.com' },
  ]
  const got = matchSlack(
    [
      { oid: 'a', name: 'Iris Park', email: 'Iris.P@example.org' },
      { oid: 'b', name: 'Theo Grant', email: 'theo.grant@example.org' },
      { oid: 'c', name: 'Cho Lena', email: 'person.c@example.org' },
      { oid: 'd', name: 'Omar Haddad Bey', email: 'person.d@example.org' },
      { oid: 'e', name: 'Jordan Lee', email: 'jordan@example.com' },
      { oid: 'f', name: 'Alex Morgan', email: 'alex@example.com' },
      { oid: 'g', name: 'Robin Stone', email: 'person.g@example.org' },
      { oid: 'h', name: 'Test Ann', email: 'test-login-1' },
    ],
    slack
  )
  expect(got.get('a')).toEqual({ id: 'U1', by: 'email' })
  expect(got.get('b')).toEqual({ id: 'U2', by: 'name' })
  expect(got.get('c')).toEqual({ id: 'U3', by: 'name' })
  expect(got.get('d')).toEqual({ id: 'U4', by: 'name' })
  expect(got.get('e')).toEqual({ id: 'U5', by: 'name' })
  expect(got.get('f')).toEqual({ id: 'U6', by: 'name' })
  expect(got.has('g')).toBe(false) // two Robins on Slack: ambiguous, left for an admin
  expect(got.has('h')).toBe(false)
})

test('a Slack member matched by email is never given to another account by name', () => {
  const slack = [{ id: 'U6', name: 'Alex Morgan', email: 'alex.morgan@example.net' }]
  const people = [
    { oid: 'v1', name: 'Alex Morgan', email: 'alex.morgan@example.net' },
    { oid: 'v20', name: 'Alex Morgan', email: 'alex@example.com' },
  ]
  const got = matchSlack(people, slack)
  expect(got.get('v1')).toEqual({ id: 'U6', by: 'email' })
  expect(got.has('v20')).toBe(false)
  // order does not matter: the email match wins even when the other account comes first
  const rev = matchSlack([...people].reverse(), slack)
  expect(rev.get('v1')).toEqual({ id: 'U6', by: 'email' })
  expect(rev.has('v20')).toBe(false)

  // "Match again" also drops an earlier name match to that member; a hand-set one stays
  const dir = mkdtempSync(join(tmpdir(), 'wv-claim-'))
  const w = createWaves(dir, { host: 'h' })
  w.applyMatches(new Map([['v20', { id: 'U6', by: 'name' as const }]]))
  expect(w.mapping().v20).toEqual({ id: 'U6', by: 'name' })
  expect(w.applyMatches(got)).toBe(2)
  expect(w.mapping()).toEqual({ v1: { id: 'U6', by: 'email' } })
  w.setMapping('v20', 'U6')
  w.applyMatches(got)
  expect(w.mapping().v20).toEqual({ id: 'U6', by: 'admin' })
})

test('a person who comes back is told once, with the time', async () => {
  const { office, clock, waves, connect } = setup(null)
  const alex = connect('Alex Morgan')
  const bob = connect('Bob Reed')
  bob.ws.close()
  alex.say({ t: 'wave', oid: bob.oid })
  await sleep(10)
  const back = connect2(office, bob.acct)
  const got = back.got.find(m => m.t === 'missedwaves') as Extract<
    ServerMessage,
    { t: 'missedwaves' }
  >
  expect(got.waves).toEqual([{ name: 'Alex Morgan', at: clock.t, n: 1 }])
  expect(waves.take(bob.oid)).toHaveLength(0)
})
