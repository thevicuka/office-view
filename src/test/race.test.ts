// Avenue Rush on the server: the lobby, the countdown, computer cars that finish the race, the checks
// on what a browser reports, and the office side (walk up, join, start).
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccounts, type Accounts } from '@/lib/accounts'
import {
  COUNTDOWN_S,
  LOBBY_S,
  MAX_SPEED,
  RACE_LENGTH,
  RACE_SEATS,
  CITIES,
  TRACK,
  TRACKS,
  labels,
  raceGame,
} from '@/lib/games/race'
import { BEST, simulate } from '@/lib/games/race-sim'
import { createOffice } from '@/lib/office'
import type { OfficeMap, RaceState, ServerMessage } from '@/types'

const run = (r: ReturnType<typeof raceGame.create>, seconds: number, dt = 1 / 30) => {
  for (let t = 0; t < seconds; t += dt) raceGame.step(r, dt)
}

test('the track is a closed loop of about two kilometres, sampled every two metres', () => {
  expect(TRACK.length).toBeGreaterThan(1800)
  expect(TRACK.length).toBeLessThan(2300)
  expect(Math.abs(TRACK.length / TRACK.count - TRACK.step)).toBeLessThan(0.01)
  // the corners all bend the same way overall: one full turn round the loop
  const turn = TRACK.curv.reduce((a, k) => a + k * TRACK.step, 0)
  expect(Math.abs(Math.abs(turn) - 2 * Math.PI)).toBeLessThan(0.05)
})

test('every city track is a closed loop of about the same length, with the same laps and width', () => {
  expect(CITIES).toEqual(['new-york', 'las-vegas', 'london', 'silicon-valley', 'california'])
  for (const id of CITIES) {
    const t = TRACKS[id]
    expect(Math.abs(t.length - TRACK.length)).toBeLessThan(40)
    const turn = t.curv.reduce((a, k) => a + k * t.step, 0)
    expect(Math.abs(Math.abs(turn) - 2 * Math.PI)).toBeLessThan(0.05)
  }
  expect(TRACKS.london.keepLeft).toBe(true)
})

test('the host picks the city; nobody changes it mid-race; it stays for the next race', () => {
  const r = raceGame.create()
  expect(r.city).toBe('new-york')
  expect(raceGame.setLevel!(r, 9, 'london')).toBe(true) // anyone at the booth before a race
  expect(raceGame.setLevel!(r, 9, 'atlantis')).toBe(false)
  raceGame.seat(r, 1, 'Ann Lee')
  raceGame.seat(r, 2, 'Bo Ray')
  expect(raceGame.setLevel!(r, 2, 'california')).toBe(false) // not the host
  expect(raceGame.setLevel!(r, 1, 'california')).toBe(true)
  expect(raceGame.snapshot(r)).toMatchObject({ city: 'california', host: 1, picked: true })
  raceGame.ready(r, 1)
  expect(raceGame.setLevel!(r, 1, 'london')).toBe(false) // countdown
  expect(r.city).toBe('california')
})

test('standings tell people with the same first name apart', () => {
  const r = raceGame.create()
  raceGame.seat(r, 1, 'QA One')
  raceGame.seat(r, 2, 'QA Two')
  raceGame.seat(r, 3, 'Robin Ajayi')
  raceGame.seat(r, 4, 'Sam Lee')
  raceGame.seat(r, 5, 'Sam Lane')
  expect(labels(r)).toEqual(
    new Map([
      [1, 'QA O.'],
      [2, 'QA T.'],
      [3, 'Robin'],
      [4, 'Sam Lee'],
      [5, 'Sam Lane'],
    ])
  )
  const twins = raceGame.create()
  raceGame.seat(twins, 1, 'QA')
  raceGame.seat(twins, 2, 'QA')
  expect([...labels(twins).values()]).toEqual(['QA 1', 'QA 2'])
})

test('the browser loads each city track and uses the same sampler', () => {
  const js = readFileSync(join(import.meta.dir, '../../public/race/race.js'), 'utf8')
  expect(js).toContain('race/tracks/${id}.json')
  expect(js).toContain('for (let k = 0; k < 40; k++)')
  expect(js).toContain('Math.round(length / 2)')
})

test('join opens a lobby; it starts on its own, or at once with Start now', () => {
  const r = raceGame.create()
  expect(raceGame.seat(r, 1, 'Ann')).toBe(0)
  expect(r.phase).toBe('lobby')
  expect(raceGame.seat(r, 2, 'Bo')).toBe(1)
  run(r, LOBBY_S + 0.1)
  expect(r.phase).toBe('countdown')
  expect(r.cars.length).toBe(RACE_SEATS)
  // people start at the back of the grid, the computer fills the front
  const order = [...r.cars].sort((a, b) => b.s - a.s)
  expect(order.slice(-2).every(c => c.id)).toBe(true)
  expect(order.slice(0, 3).every(c => !c.id)).toBe(true)

  const solo = raceGame.create()
  raceGame.seat(solo, 1, 'Ann')
  expect(raceGame.ready(solo, 99)).toBe(false) // not seated
  expect(raceGame.ready(solo, 1)).toBe(true)
  expect(solo.phase).toBe('countdown')
  expect(raceGame.seat(solo, 2, 'Late')).toBeNull() // the next race
})

test('the grid holds still in the countdown, then GO', () => {
  const r = raceGame.create()
  raceGame.seat(r, 1, 'Ann')
  raceGame.ready(r, 1)
  const me = r.cars.find(c => c.id === 1)!
  const s0 = me.s
  raceGame.input(r, 1, { pose: [s0 + 50, 0, 40, 0] })
  expect(me.s).toBe(s0)
  run(r, COUNTDOWN_S + 0.05)
  expect(r.phase).toBe('racing')
  expect(r.cars.filter(c => !c.id).every(c => c.s > c.s - 1 && c.v > 0)).toBe(true)
})

test('a browser cannot teleport or go faster than any car can', () => {
  const r = raceGame.create()
  raceGame.seat(r, 1, 'Ann')
  raceGame.ready(r, 1)
  run(r, COUNTDOWN_S + 0.1)
  const me = r.cars.find(c => c.id === 1)!
  const s0 = me.s
  raceGame.input(r, 1, { pose: [s0 + 900, 40, 999, 1] })
  expect(me.s - s0).toBeLessThanOrEqual(MAX_SPEED * 0.6 + 1e-9)
  expect(Math.abs(me.d)).toBeLessThan(9)
  expect(me.v).toBe(MAX_SPEED)
  raceGame.input(r, 1, { pose: ['x', null, {}, 0] })
  raceGame.input(r, 1, { pose: 'nope' })
  expect(Number.isFinite(me.s)).toBe(true)
})

test('a full race: computer cars lap the city and everyone is placed', () => {
  const r = raceGame.create()
  raceGame.seat(r, 1, 'Ann')
  raceGame.ready(r, 1)
  run(r, COUNTDOWN_S + 0.1)
  // Ann drives at a steady 55 m/s, reporting 20 times a second
  let s = r.cars.find(c => c.id === 1)!.s
  for (let t = 0; t < 200 && r.phase === 'racing'; t += 0.05) {
    s += 55 * 0.05
    raceGame.input(r, 1, { pose: [s, -2, 55, 0] })
    run(r, 0.05, 0.05)
  }
  expect(r.phase).toBe('over')
  const snap = raceGame.snapshot(r) as RaceState
  expect(snap.cars.every(c => c.fin !== null)).toBe(true)
  const ann = snap.cars.find(c => c.id === 1)!
  expect(ann.fin!).toBeGreaterThan(RACE_LENGTH / 56)
  expect(ann.fin!).toBeLessThan(RACE_LENGTH / 54)
  // the computer cars stay close enough to make it a race
  const ai = snap.cars.filter(c => !c.id).map(c => c.fin!)
  expect(Math.min(...ai)).toBeLessThan(ann.fin! + 15)
  // Race again goes straight to a new countdown for one person
  expect(raceGame.ready(r, 1)).toBe(true)
  expect(r.phase).toBe('countdown')
})

test('leaving mid-race, or going quiet, empties the race', () => {
  const r = raceGame.create()
  raceGame.seat(r, 1, 'Ann')
  raceGame.ready(r, 1)
  run(r, COUNTDOWN_S + 0.1)
  expect(raceGame.unseat(r, 1)).toBe(true)
  expect(r.phase).toBe('waiting')

  const q = raceGame.create()
  raceGame.seat(q, 1, 'Ann')
  raceGame.ready(q, 1)
  run(q, COUNTDOWN_S + 7) // no reports at all
  expect(q.phase).toBe('waiting')
  expect(q.seats.every(x => x === null)).toBe(true)
})

// ---- in the office ----
const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap
const cab = map.objects.find(o => o.t === 'race') as unknown as {
  x: number
  y: number
  w: number
  h: number
}
let dir: string
let accounts: Accounts
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'race-'))
  accounts = createAccounts(dir)
})
afterAll(() => accounts.close())

test('the café racer: walk up, open, join, start on its own; far away is refused', async () => {
  expect(cab).toBeTruthy()
  const office = createOffice(
    map,
    { port: 0, dataDir: dir, basePath: '', testMode: false },
    accounts
  )
  const acct = accounts.seed(`racer_${Date.now()}`, 'Racer', 'member')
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
  const ws = new FakeSocket()
  office.onConnection(ws as unknown as WebSocket, acct)
  const say = (m: object) => ws.emit('message', JSON.stringify(m))
  say({ t: 'join', token: 'x' })
  const last = () =>
    (
      ws.got.filter(m => m.t === 'game' && m.game === 'race').at(-1) as
        { state: RaceState } | undefined
    )?.state
  say({ t: 'gopen', game: 'race' }) // still at the door: refused
  expect(ws.got.some(m => m.t === 'gameclosed' && m.game === 'race')).toBe(true)
  const T = map.tile
  const goal = { x: (cab.x + 3) * T, y: (cab.y + cab.h + 0.5) * T }
  let { x, y } = (
    ws.got.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>
  ).players.find(q => q.name === 'Racer')!
  for (let i = 0; i < 400 && Math.hypot(goal.x - x, goal.y - y) > 1; i++) {
    const k = Math.min(1, 40 / Math.hypot(goal.x - x, goal.y - y))
    x += (goal.x - x) * k
    y += (goal.y - y) * k
    say({ t: 'move', x, y })
    await new Promise(r => setTimeout(r, 0))
  }
  say({ t: 'gopen', game: 'race' })
  expect(last()?.phase).toBe('waiting')
  say({ t: 'gjoin' })
  expect(last()!.phase).toBe('lobby')
  // nobody presses Start now: the lobby counts down on its own and the race begins
  await new Promise(r => setTimeout(r, (LOBBY_S + 0.8) * 1000))
  expect(['countdown', 'racing']).toContain(last()!.phase)
  say({ t: 'gready' })
  await new Promise(r => setTimeout(r, 120))
  expect(['countdown', 'racing']).toContain(last()!.phase)
  expect(last()!.cars.length).toBe(RACE_SEATS)
  expect(ws.got.some(m => m.t === 'tablestatus' && m.game === 'race' && m.playing)).toBe(true)
  say({ t: 'gclose' })
  await new Promise(r => setTimeout(r, 80))
  const status = ws.got.filter(m => m.t === 'tablestatus' && m.game === 'race').at(-1) as
    { playing: boolean } | undefined
  expect(status?.playing).toBe(false) // closing the panel took the only driver out: the race is over for everyone
}, 20000)

test('difficulty: Normal by default; the host picks Easy, Normal or Hard with the city; it stays for the next race', () => {
  const r = raceGame.create()
  expect(r.level).toBe('normal')
  expect(raceGame.snapshot(r)).toMatchObject({ level: 'normal', levelPicked: false })
  expect(raceGame.setLevel!(r, 9, 'hard')).toBe(true) // anyone at the booth before a race
  expect(raceGame.setLevel!(r, 9, 'insane')).toBe(false)
  expect(r.city).toBe('new-york') // a level is not a city
  raceGame.seat(r, 1, 'Ann Lee')
  raceGame.seat(r, 2, 'Bo Ray')
  expect(raceGame.setLevel!(r, 2, 'easy')).toBe(false) // not the host
  expect(raceGame.setLevel!(r, 1, 'easy')).toBe(true)
  expect(raceGame.setLevel!(r, 1, 'london')).toBe(true) // the city still works alongside
  expect(raceGame.snapshot(r)).toMatchObject({ level: 'easy', levelPicked: true, city: 'london' })
  raceGame.ready(r, 1)
  expect(raceGame.setLevel!(r, 1, 'hard')).toBe(false) // countdown: locked
  run(r, COUNTDOWN_S + 1)
  expect(raceGame.setLevel!(r, 1, 'hard')).toBe(false) // racing: locked
  expect(r.level).toBe('easy')
})

test('difficulty: the same seed replays the same race; computer cars differ by level', () => {
  const race = (level: 'easy' | 'normal' | 'hard', seed: number) => {
    const r = raceGame.create()
    r.seed = seed
    raceGame.setLevel!(r, 1, level)
    raceGame.seat(r, 1, 'Ann')
    raceGame.ready(r, 1)
    for (let t = 0; t < COUNTDOWN_S + 30; t += 1 / 30) {
      raceGame.input(r, 1, { pose: [-36, 3, 0, 0] }) // the person sits on the grid, still reporting
      raceGame.step(r, 1 / 30)
    }
    return r.cars.filter(c => !c.id).map(c => Math.round(c.s))
  }
  expect(race('hard', 42)).toEqual(race('hard', 42))
  const far = (xs: number[]) => Math.max(...xs)
  expect(far(race('hard', 42))).toBeGreaterThan(far(race('normal', 42)))
  expect(far(race('normal', 42))).toBeGreaterThan(far(race('easy', 42)))
})

test('difficulty: a scripted good player wins on Easy, fights for the podium on Normal, is pushed back on Hard', () => {
  const avg = (level: 'easy' | 'normal' | 'hard') => {
    let sum = 0
    for (let i = 0; i < 10; i++) sum += simulate(level, CITIES[i % CITIES.length], 1000 + i).place
    return sum / 10
  }
  const easy = avg('easy')
  const normal = avg('normal')
  const hard = avg('hard')
  expect(easy).toBeLessThanOrEqual(1.3)
  expect(normal).toBeGreaterThanOrEqual(1.8)
  expect(normal).toBeLessThanOrEqual(3.3)
  expect(hard).toBeGreaterThanOrEqual(3)
  expect(hard).toBeGreaterThan(normal)
  // still winnable: a driver on the limit with perfect boost wins some Hard races
  let wins = 0
  for (let i = 0; i < 20; i++)
    if (simulate('hard', CITIES[i % CITIES.length], 1000 + i, BEST).place === 1) wins++
  expect(wins).toBeGreaterThan(0)
})
