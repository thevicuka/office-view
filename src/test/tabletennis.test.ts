// 3D table tennis rules and physics: opt-in seats, Ready, legal serves, returns that clear the net,
// misses, net and out, serve rotation, 11 with two clear, the win screen, rematch and clean endings.
import { expect, test } from 'bun:test'
import {
  BALL_R,
  CLAIM_TOLERANCE,
  LEVELS,
  COMPUTER_ID,
  COUNTDOWN_S,
  DEFAULT_LEVEL,
  FEEL,
  HALF_L,
  MATCH_LEVELS,
  HALF_W,
  OVER_S,
  POINT_PAUSE_S,
  REACH,
  SERVE_AUTO_S,
  SERVE_CONTACT_S,
  createMatch,
  levelOf,
  ready,
  seat,
  seatOf,
  serverFor,
  setInput,
  setLength,
  setLevel,
  snapshot,
  step,
  unseat,
  vsComputer,
  winnerOf,
  type Match,
  type MatchLevel,
  type Seat,
} from '@/lib/games/tabletennis'
import type { TableTennisEvent } from '@/types'
import { autoplay } from '@/test/tt-autoplay'

const seeded = (seed = 7) => {
  let s = seed
  return () => {
    s = (s * 16807) % 2147483647
    return s / 2147483647
  }
}
const FRAME = 1 / 30

/** Runs whole frames until `until` is true (or the frame budget runs out). Returns events seen. */
const run = (
  m: Match,
  seconds: number,
  opts: {
    rand?: () => number
    until?: (m: Match) => boolean
    each?: (m: Match) => void
  } = {}
): TableTennisEvent[] => {
  const rand = opts.rand ?? seeded()
  const seen: TableTennisEvent[] = []
  let last = m.seq
  for (let i = 0; i < seconds / FRAME; i++) {
    opts.each?.(m)
    step(m, FRAME, rand)
    for (const e of m.events) if (e.n > last) seen.push(e)
    last = m.seq
    if (opts.until?.(m)) break
  }
  return seen
}

/**
 * Two seated, both ready, countdown run out: seat 0 is about to serve. Hard by default, so the
 * timing tests below keep the full-speed feel they were written for; two players start on Easy.
 */
const atServe = (level: MatchLevel = 'hard', to: 7 | 11 = 11): Match => {
  const m = createMatch()
  seat(m, 1, 'Ann')
  seat(m, 2, 'Bo')
  setLevel(m, 1, level)
  setLength(m, 1, to)
  ready(m, 1)
  ready(m, 2)
  run(m, COUNTDOWN_S + 1, { until: x => x.phase === 'playing' })
  return m
}

test('seating is explicit: first two take near then far, a third is refused', () => {
  const m = createMatch()
  expect(m.phase as string).toBe('waiting')
  expect(seat(m, 1, 'Ann')).toBe(0)
  expect(seat(m, 2, 'Bo')).toBe(1)
  expect(seat(m, 3, 'Cy')).toBeNull()
  expect(seat(m, 1, 'Ann')).toBe(0) // pressing Join twice keeps your seat
  expect(seatOf(m, 3)).toBeNull()
})

test('nothing starts until both seated players press Ready', () => {
  const m = createMatch()
  seat(m, 1, 'Ann')
  expect(ready(m, 1)).toBe(true)
  run(m, 2)
  expect(m.phase as string).toBe('waiting') // alone and ready: still the lobby
  seat(m, 2, 'Bo')
  expect(m.ready).toEqual([true, false])
  expect(ready(m, 3)).toBe(false) // a watcher cannot ready
  ready(m, 2)
  expect(m.phase as string).toBe('countdown')
  run(m, COUNTDOWN_S + 0.5)
  expect(m.phase as string).toBe('playing')
  expect(m.mode as string).toBe('serve')
})

test('a serve bounces on the server side first, then on the receiver side', () => {
  const m = atServe()
  expect(m.server).toBe(0)
  setInput(m, 1, { swing: true })
  const ev = run(m, 2, { until: x => x.bounces >= 1 })
  const serve = ev.find(e => e.k === 'serve')!
  expect(serve.s).toBe(0)
  const bounces = ev.filter(e => e.k === 'bounce')
  expect(bounces.length).toBeGreaterThanOrEqual(2)
  expect(bounces[0].p![0]).toBeLessThan(0) // server's half
  expect(bounces[1].p![0]).toBeGreaterThan(0) // receiver's half
  expect(Math.abs(bounces[1].p![1])).toBeLessThanOrEqual(HALF_W)
  expect(ev.some(e => e.k === 'point')).toBe(false)
})

test('the serve leaves the paddle only after the swing has started', () => {
  const m = atServe()
  setInput(m, 1, { swing: true })
  step(m, SERVE_CONTACT_S / 2)
  expect(m.mode as string).toBe('serve')
  step(m, SERVE_CONTACT_S)
  expect(m.mode as string).toBe('live')
})

test('an idle server serves automatically, so nobody can stall a match', () => {
  const m = atServe()
  run(m, SERVE_AUTO_S + 0.5, { until: x => x.mode === 'live' })
  expect(m.mode as string).toBe('live')
  expect(m.hitter).toBe(0)
})

test('no swing from the receiver: the server wins the point as a miss', () => {
  const m = atServe()
  setInput(m, 1, { swing: true })
  const ev = run(m, 5, { until: x => x.mode === 'dead' })
  const p = ev.find(e => e.k === 'point')!
  expect(p.s).toBe(0)
  expect(['miss', 'double']).toContain(p.why!)
  expect(m.score).toEqual([1, 0])
})

test('a timed swing returns the ball over the net onto the other half', () => {
  const m = atServe()
  setInput(m, 1, { swing: true })
  const ev = run(m, 6, {
    each: x => autoplay(x, 1),
    until: x => x.hitter === 1 && x.bounces >= 1,
  })
  const hit = ev.find(e => e.k === 'hit')!
  expect(hit.s).toBe(1)
  // Fly the returned ball forward and check its height at the net and where it lands.
  const land = ev.filter(e => e.k === 'bounce' && e.t > hit.t)[0]
  expect(land.p![0]).toBeLessThan(0) // seat 0's half
  expect(land.p![0]).toBeGreaterThan(-HALF_L)
  expect(Math.abs(land.p![1])).toBeLessThanOrEqual(HALF_W)
  expect(ev.some(e => e.k === 'net' || e.k === 'point')).toBe(false)
})

test('returns clear the net across many contact points and timings', () => {
  const rand = seeded(42)
  let checked = 0
  let cleared = 0
  let netHits = 0
  for (let k = 0; k < 40; k++) {
    const m = atServe()
    setInput(m, 1, { swing: true })
    const depth = HALF_L - 0.3 + rand() * 1.2
    const aim = (rand() - 0.5) * 0.6
    const ev = run(m, 6, {
      rand,
      each: x => autoplay(x, 1, { swingDepth: depth, aimOffset: aim }),
      until: x => x.mode === 'dead' || (x.hitter === 1 && x.ball.x < -0.3),
    })
    if (m.hitter !== 1) continue
    checked++
    const hit = ev.find(e => e.k === 'hit' && e.s === 1)!
    // The server reports the net itself: a ball that clips it bounces back instead of crossing.
    if (ev.some(e => e.k === 'net' && e.t >= hit.t)) netHits++
    if (m.mode !== 'dead' || m.score[1] > 0) cleared++
  }
  expect(checked).toBeGreaterThan(20)
  expect(netHits).toBe(0)
  expect(cleared / checked).toBeGreaterThan(0.85)
})

test('a swing that is too early misses, and swinging again needs the cooldown', () => {
  const m = atServe()
  setInput(m, 1, { swing: true })
  run(m, 1, { until: x => x.mode === 'live' }) // the serve just left, far from seat 1
  setInput(m, 2, { swing: true })
  const at = m.pad[1].swingAt
  expect(at).not.toBeNull()
  setInput(m, 2, { swing: true }) // spam is ignored
  expect(m.pad[1].swingAt).toBe(at)
  const ev = run(m, 5, { until: x => x.mode === 'dead' })
  expect(ev.some(e => e.k === 'hit')).toBe(false)
  expect(ev.find(e => e.k === 'point')!.s).toBe(0)
})

test('a ball into the net falls back and loses the point', () => {
  const m = atServe()
  setInput(m, 1, { swing: true })
  run(m, 1, { until: x => x.mode === 'live' })
  // Replace the serve with a low drive straight into the tape.
  Object.assign(m.ball, { x: -0.5, y: 0, z: 0.08, vx: 6, vy: 0, vz: 0.3, spin: 0 })
  m.isServe = false
  const ev = run(m, 3, { until: x => x.mode === 'dead' })
  expect(ev.some(e => e.k === 'net')).toBe(true)
  const p = ev.find(e => e.k === 'point')!
  expect(p.s).toBe(1)
  expect(p.why).toBe('net')
})

test('a ball that misses the table is out for the hitter', () => {
  const m = atServe()
  setInput(m, 1, { swing: true })
  run(m, 1, { until: x => x.mode === 'live' })
  Object.assign(m.ball, { x: -1.2, y: 0, z: 0.4, vx: 12, vy: 0, vz: 2, spin: 0 })
  m.isServe = false
  const ev = run(m, 3, { until: x => x.mode === 'dead' })
  const p = ev.find(e => e.k === 'point')!
  expect(p.s).toBe(1)
  expect(p.why).toBe('out')
})

test('serves rotate every two points, then every point from 10-10', () => {
  expect(serverFor(0, [0, 0])).toBe(0)
  expect(serverFor(0, [1, 0])).toBe(0)
  expect(serverFor(0, [1, 1])).toBe(1)
  expect(serverFor(0, [2, 1])).toBe(1)
  expect(serverFor(0, [2, 2])).toBe(0)
  expect(serverFor(1, [0, 0])).toBe(1)
  expect(serverFor(0, [10, 10])).toBe(0)
  expect(serverFor(0, [11, 10])).toBe(1)
  expect(serverFor(0, [11, 11])).toBe(0)
})

test('11 wins only with two clear', () => {
  expect(winnerOf([11, 9])).toBe(0)
  expect(winnerOf([10, 11])).toBeNull()
  expect(winnerOf([11, 10])).toBeNull()
  expect(winnerOf([12, 10])).toBe(0)
  expect(winnerOf([13, 15])).toBe(1)
})

test('a full match plays to 11, shows the win screen, and rematch needs both again', () => {
  const rand = seeded(3)
  const m = atServe()
  const plan: { o: number; d: number }[] = [
    { o: 0, d: 0 },
    { o: 0, d: 0 },
  ]
  let seen = m.seq
  run(m, 900, {
    rand,
    each: x => {
      for (const s of [0, 1] as const)
        autoplay(x, s, { aimOffset: plan[s].o, swingDepth: plan[s].d })
      for (const e of x.events) {
        if (e.n <= seen) continue
        seen = e.n
        if (e.k === 'hit' || e.k === 'serve')
          for (const s of [0, 1])
            plan[s] = { o: (rand() - 0.5) * 0.9, d: HALF_L - 0.45 + rand() * 1.6 }
      }
    },
    until: x => x.phase === 'over',
  })
  expect(m.phase as string).toBe('over')
  const w = m.winner as Seat
  expect(m.score[w]).toBeGreaterThanOrEqual(11)
  expect(m.score[w] - m.score[w === 0 ? 1 : 0]).toBeGreaterThanOrEqual(2)
  expect(m.events.some(e => e.k === 'win')).toBe(true)
  ready(m, 1)
  run(m, 1)
  expect(m.phase as string).toBe('over') // one Rematch is not enough
  ready(m, 2)
  expect(m.phase as string).toBe('countdown')
  expect(m.score).toEqual([0, 0])
  run(m, COUNTDOWN_S + 1, { until: x => x.phase === 'playing' })
  expect(m.server).toBe(1) // the other player serves first in the rematch
})

test('the win screen goes back to the lobby when nobody asks for a rematch', () => {
  const m = atServe()
  m.score = [10, 3]
  setInput(m, 1, { swing: true })
  run(m, 8, { until: x => x.phase === 'over' })
  expect(m.phase as string).toBe('over')
  expect(m.winner).toBe(0)
  run(m, OVER_S + 1)
  expect(m.phase as string).toBe('waiting')
  expect(m.seats).toEqual([1, 2]) // seats kept, Ready cleared
  expect(m.ready).toEqual([false, false])
})

test('the point pause shows the dead ball, then the next serve', () => {
  const m = atServe()
  setInput(m, 1, { swing: true })
  run(m, 6, { until: x => x.mode === 'dead' })
  expect(m.mode as string).toBe('dead')
  run(m, POINT_PAUSE_S + 0.2)
  expect(m.mode as string).toBe('serve')
  expect(m.server).toBe(0) // two serves each
})

test('leaving mid-rally ends the match cleanly and tells the opponent', () => {
  const m = atServe()
  setInput(m, 1, { swing: true })
  run(m, 0.5)
  expect(unseat(m, 1)).toBe(true)
  expect(m.phase as string).toBe('waiting')
  expect(m.seats).toEqual([null, 2])
  expect(m.notice).toBe('Opponent left')
  expect(m.score).toEqual([0, 0])
  expect(unseat(m, 9)).toBe(false)
})

test('input is validated: watchers, junk and out-of-range values change nothing', () => {
  const m = atServe()
  const before = JSON.stringify(m.pad)
  setInput(m, 99, { y: 0.5, swing: true }) // not seated
  setInput(m, 1, { y: Number.NaN })
  setInput(m, 1, { y: 'left' })
  setInput(m, 1, { dir: 7 })
  setInput(m, 1, { swing: 'yes' })
  expect(JSON.stringify(m.pad)).toBe(before)
  setInput(m, 1, { y: 1e9 })
  run(m, 2)
  expect(m.pad[0].y).toBeLessThanOrEqual(HALF_W + 0.55)
  setInput(m, 1, { dir: -1 })
  run(m, 2)
  expect(m.pad[0].y).toBeGreaterThanOrEqual(-(HALF_W + 0.55))
})

test('the snapshot is small and carries no tokens', () => {
  const m = atServe()
  setInput(m, 1, { swing: true })
  run(m, 1)
  const s = snapshot(m)
  const json = JSON.stringify(s)
  expect(json.length).toBeLessThan(1500)
  expect(json).not.toContain('token')
  expect(s.ball).toHaveLength(6)
  expect(s.ev.length).toBeLessThanOrEqual(8)
  expect(s.ball[2]).toBeGreaterThan(-1)
  expect(BALL_R).toBeGreaterThan(0)
})

test('a long match stays cheap: ten minutes of play in well under a second', () => {
  const m = atServe()
  const t0 = performance.now()
  run(m, 600, { each: x => [0, 1].forEach(s => autoplay(x, s as Seat)) })
  expect(performance.now() - t0).toBeLessThan(1500)
})

test('lag compensation: a swing timed to what the player saw still meets the ball', () => {
  const m = atServe()
  setInput(m, 1, { swing: true })
  // Let the ball reach seat 1, then fly on past the sweet spot before the (late) swing arrives.
  run(m, 3, { until: x => x.bounces >= 1 && x.ball.x > HALF_L - 0.1 })
  const sawAt = m.clock
  run(m, 0.2)
  expect(m.mode as string).toBe('live')
  setInput(m, 2, { y: m.ball.y })
  setInput(m, 2, { swing: true, at: sawAt })
  const ev = run(m, 0.2, { until: x => x.hitter === 1 })
  const hit = ev.find(e => e.k === 'hit')
  expect(hit?.s).toBe(1)
  // Judged where the player saw it (a clean contact), not where it was when the swing arrived.
  expect(hit!.q!).toBeGreaterThan(0.4)
  // And the ball left the bat at that moment and place, so screens can show the bat meeting it.
  expect(hit!.t).toBeLessThan(m.clock - 0.1)
  expect(Math.abs(hit!.p![0])).toBeLessThan(HALF_L + 0.4)
  expect(m.ball.vx).toBeLessThan(0) // already flying back towards seat 0

  // The same late swing without a time is judged late: a weak, scrambled contact.
  const n = atServe()
  setInput(n, 1, { swing: true })
  run(n, 3, { until: x => x.bounces >= 1 && x.ball.x > HALF_L - 0.1 })
  run(n, 0.2)
  setInput(n, 2, { y: n.ball.y })
  setInput(n, 2, { swing: true })
  const late = run(n, 0.2, { until: x => x.hitter === 1 }).find(e => e.k === 'hit')
  expect(late?.q ?? 0).toBeLessThan(hit!.q! - 0.25)
})

test('lag compensation is capped and ignores bogus times', () => {
  const m = atServe()
  setInput(m, 1, { swing: true })
  run(m, 1)
  const t = m.clock
  setInput(m, 2, { swing: true, at: t - 60 }) // claims a minute ago
  expect(t - (m.pad[1].swingAt as number)).toBeLessThanOrEqual(0.25 + 1e-9)
  const m2 = atServe()
  setInput(m2, 1, { swing: true })
  run(m2, 1)
  setInput(m2, 2, { swing: true, at: m2.clock + 5 }) // in the future
  expect(m2.pad[1].swingAt).toBe(m2.clock)
  const m3 = atServe()
  setInput(m3, 1, { swing: true })
  run(m3, 1)
  setInput(m3, 2, { swing: true, at: 'soon' })
  expect(m3.pad[1].swingAt).toBe(m3.clock)
})

// ---- play vs computer ------------------------------------------------------------------------

const vsCpu = (level = 'normal'): Match => {
  const m = createMatch()
  expect(vsComputer(m, 1, 'Ann', level)).toBe(true)
  return m
}

/**
 * Ann (seat 0) against the computer for a while. She plays like a person: she looks up about every
 * quarter of a second, misjudges a little, and her timing varies.
 */
const playCpu = (level: string, seconds: number, seed: number) => {
  const rand = seeded(seed)
  const m = vsCpu(level)
  const plan = { o: 0, d: HALF_L }
  let seen = 0
  let frame = 0
  const ev = run(m, seconds, {
    rand,
    each: x => {
      const track = frame++ % 8 === 0
      autoplay(x, 0, { aimOffset: plan.o + (rand() - 0.5) * 0.25, swingDepth: plan.d, track })
      for (const e of x.events) {
        if (e.n <= seen) continue
        seen = e.n
        if (e.k === 'hit' || e.k === 'serve') {
          plan.o = (rand() - 0.5) * 0.7
          plan.d = HALF_L - 0.3 + rand() * 1.1
        }
      }
      if (x.phase === 'over') ready(x, 1) // play on
    },
  })
  const cpuHits = ev.filter(e => e.k === 'hit' && e.s === 1).length
  const cpuPoints = ev.filter(e => e.k === 'point' && e.s === 1).length
  const annPoints = ev.filter(e => e.k === 'point' && e.s === 0).length
  return { m, cpuHits, cpuPoints, annPoints }
}

test('Play vs computer seats you and the computer and starts at once', () => {
  const m = vsCpu()
  expect(m.seats).toEqual([1, COMPUTER_ID])
  expect(m.names[1]).toBe('Computer')
  expect(m.phase as string).toBe('countdown')
  expect(snapshot(m).cpu).toEqual({ seat: 1, level: 'normal' })
  run(m, COUNTDOWN_S + 1, { until: x => x.phase === 'playing' })
  expect(m.phase as string).toBe('playing')
})

test('the computer serves, returns balls believably and can be beaten', () => {
  for (const level of ['easy', 'normal', 'hard', 'extra']) {
    const r = playCpu(level, 150, 11)
    expect(r.cpuHits).toBeGreaterThan(5) // it really rallies
    expect(r.annPoints).toBeGreaterThan(0) // and it misses sometimes
    if (level === 'hard' || level === 'extra') expect(r.cpuPoints).toBeGreaterThan(0) // the harder ones win points too
  }
})

test('harder levels win more of the points', () => {
  const share = (level: string) => {
    let cpu = 0
    let all = 0
    for (const seed of [3, 5, 9]) {
      const r = playCpu(level, 150, seed)
      cpu += r.cpuPoints
      all += r.cpuPoints + r.annPoints
    }
    return cpu / all
  }
  expect(share('extra')).toBeGreaterThan(share('normal'))
})

test('a person joining takes the computer paddle and ends its match cleanly', () => {
  const m = vsCpu()
  run(m, COUNTDOWN_S + 2)
  expect(seat(m, 2, 'Bo')).toBe(1)
  expect(m.bot).toBeNull()
  expect(m.seats).toEqual([1, 2])
  expect(m.phase as string).toBe('waiting')
  expect(m.ready).toEqual([false, false]) // both opt in again
  expect(m.notice).toContain('Bo joined')
  expect(snapshot(m).cpu).toBeNull()
  ready(m, 1)
  ready(m, 2)
  expect(m.phase as string).toBe('countdown')
})

test('the computer never takes a seat from a person, and junk is refused', () => {
  const m = createMatch()
  seat(m, 2, 'Bo')
  expect(vsComputer(m, 1, 'Ann', 'normal')).toBe(false) // Bo is there: Ann joins instead
  expect(m.seats).toEqual([2, null])
  expect(vsComputer(m, 2, 'Bo', 'impossible')).toBe(false)
  expect(vsComputer(m, 2, 'Bo', '__proto__')).toBe(false)
  expect(vsComputer(m, COMPUTER_ID, 'x', 'easy')).toBe(false)
  expect(seat(m, COMPUTER_ID, 'x')).toBeNull()
  expect(vsComputer(m, 2, 'Bo', 'hard')).toBe(true) // Bo alone: fine
  expect(m.seats).toEqual([2, COMPUTER_ID])
  expect(vsComputer(m, 2, 'Bo', 'easy')).toBe(false) // not mid-match
  expect(vsComputer(m, 3, 'Cy', 'easy')).toBe(false) // a watcher cannot hijack it
})

test('leaving a computer match clears the table', () => {
  const m = vsCpu()
  run(m, COUNTDOWN_S + 2)
  unseat(m, 1)
  expect(m.seats).toEqual([null, null])
  expect(m.bot).toBeNull()
  expect(m.phase as string).toBe('waiting')
})

test('rematch against the computer needs only your press', () => {
  const m = vsCpu('easy')
  m.score = [10, 0]
  run(m, 60, {
    each: x => autoplay(x, 0),
    until: x => x.phase === 'over',
  })
  expect(m.phase as string).toBe('over')
  ready(m, 1)
  expect(m.phase as string).toBe('countdown')
  expect(m.seats).toEqual([1, COMPUTER_ID])
})

test("a swing counts where the player's own screen had the bat, within a tolerance", () => {
  const m = atServe()
  setInput(m, 1, { swing: true })
  run(m, 3, { until: x => x.bounces >= 1 && x.ball.x > HALF_L - 0.1 })
  const by = m.ball.y
  m.pad[1].y = by + 0.2 // the server's copy is still catching up
  setInput(m, 2, { swing: true, py: by })
  expect(m.pad[1].y).toBe(by)
  const far = atServe()
  far.pad[1].y = 0
  setInput(far, 2, { swing: true, py: 1 }) // too far from the server's copy: ignored
  expect(far.pad[1].y).toBe(0)
  expect(CLAIM_TOLERANCE).toBeLessThan(REACH)
})

test('the computer reads every serve afresh, even two in a row from the same server', () => {
  const m = vsCpu('hard')
  run(m, COUNTDOWN_S + 1, { until: x => x.phase === 'playing' })
  expect(m.server).toBe(0) // Ann serves twice
  const planned: number[] = []
  for (let serve = 0; serve < 2; serve++) {
    run(m, 5, { until: x => x.mode === 'serve' })
    expect(m.bot?.plan).toBeNull() // nothing left over from the last ball
    setInput(m, 1, { swing: true })
    run(m, 4, {
      until: x => x.bot?.plan !== null && x.bot?.planFor === 1,
    })
    expect(m.bot?.planFor).toBe(1)
    expect(m.bot?.plan?.swung).toBe(false) // a fresh read of this serve, not the old one
    planned.push(m.hits)
    run(m, 6, { until: x => x.mode === 'dead' })
    run(m, POINT_PAUSE_S + 0.3)
  }
  expect(planned).toEqual([1, 1])
})

test('Easy slows every ball down without lobbing it, and its serves are still legal', () => {
  const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1]
  const speeds = (level: string) => {
    const rand = seeded(5)
    const m = vsCpu(level)
    const sp: number[] = []
    const peaks: number[] = [] // highest point of each rally shot above the table
    const gaps: number[] = [] // real seconds between touches
    let peak = -1
    let lastHit = -1
    let faults = 0
    let serves = 0
    let seen = 0
    run(m, 120, {
      rand,
      each: x => {
        autoplay(x, 0)
        if (x.mode === 'live' && peak >= 0) peak = Math.max(peak, x.ball.z)
        for (const e of x.events) {
          if (e.n <= seen) continue
          seen = e.n
          if (e.k === 'hit' || e.k === 'serve') {
            if (peak >= 0 && e.k === 'hit') peaks.push(peak)
            if (e.k === 'hit' && lastHit >= 0) gaps.push(x.clock - lastHit)
            peak = e.k === 'hit' ? x.ball.z : -1
            lastHit = x.clock
          }
          if (e.k === 'hit' && e.v) sp.push(Math.hypot(e.v[0], e.v[1]))
          if (e.k === 'serve') serves++
          if (e.k === 'point') {
            if (e.why === 'serve') faults++
            peak = -1
            lastHit = -1
          }
        }
        if (x.phase === 'over') ready(x, 1)
      },
    })
    return { median: median(sp), peak: median(peaks), gap: median(gaps), serves, faults }
  }
  const easy = speeds('easy')
  const normal = speeds('normal')
  expect(easy.median).toBeLessThan(normal.median * 0.7) // slower on screen
  expect(easy.gap).toBeGreaterThan(normal.gap * 1.4) // more time to get there
  expect(easy.peak).toBeLessThan(normal.peak + 0.05) // and no higher: low balls, not loops
  expect(easy.serves).toBeGreaterThan(3)
  expect(easy.faults).toBe(0)
  expect(LEVELS.extra.miss).toBeLessThan(LEVELS.hard.miss) // Extra hard is the toughest
})

// ---- two-player levels ---------------------------------------------------------------------------

const seated = (): Match => {
  const m = createMatch()
  seat(m, 1, 'Ann')
  seat(m, 2, 'Bo')
  return m
}

test('two players start on Easy, and the snapshot says so', () => {
  const m = seated()
  expect(DEFAULT_LEVEL).toBe('easy')
  expect(m.level).toBe('easy')
  expect(levelOf(m)).toBe('easy')
  expect(snapshot(m).level).toBe('easy')
  expect(snapshot(createMatch()).level).toBe('easy')
})

test('the level is validated like the computer level: only the three, only for a seated player', () => {
  const m = seated()
  for (const bad of [
    'extra',
    'EASY',
    '',
    '__proto__',
    'toString',
    'constructor',
    7,
    null,
    undefined,
    {},
    ['hard'],
  ]) {
    expect(setLevel(m, 1, bad)).toBe(false)
  }
  expect(m.level).toBe('easy')
  expect(setLevel(m, 99, 'hard')).toBe(false) // a watcher cannot pick
  expect(m.level).toBe('easy')
  for (const l of MATCH_LEVELS) {
    expect(setLevel(m, 2, l)).toBe(true)
    expect(m.level).toBe(l)
    expect(snapshot(m).level).toBe(l)
  }
})

test('the last pick before both press Ready is the one played, and the other player confirms again', () => {
  const m = seated()
  ready(m, 1)
  expect(m.ready).toEqual([true, false])
  expect(setLevel(m, 2, 'hard')).toBe(true) // Bo picks after Ann was ready: Ann must look again
  expect(m.ready).toEqual([false, false])
  expect(m.notice).toBe('Bo chose Hard')
  setLevel(m, 1, 'normal') // and Ann picks last
  ready(m, 1)
  ready(m, 2)
  expect(m.phase).toBe('countdown')
  expect(snapshot(m).level).toBe('normal')
  expect(setLevel(m, 1, 'hard')).toBe(false) // never mid-match
  expect(m.level).toBe('normal')
  const same = seated()
  ready(same, 1)
  expect(setLevel(same, 2, 'easy')).toBe(true) // picking what is already chosen changes nothing
  expect(same.ready).toEqual([true, false])
})

test('the level survives a rematch, and an empty table goes back to Easy', () => {
  const m = seated()
  setLevel(m, 1, 'hard')
  ready(m, 1)
  ready(m, 2)
  run(m, COUNTDOWN_S + 1, { until: x => x.phase === 'playing' })
  m.phase = 'over'
  m.winner = 0
  expect(setLevel(m, 2, 'normal')).toBe(true) // can be changed on the win screen
  ready(m, 1)
  ready(m, 2)
  expect(m.phase as string).toBe('countdown')
  expect(m.level).toBe('normal')
  unseat(m, 1)
  expect(m.level).toBe('normal') // someone is still there
  unseat(m, 2)
  expect(m.level).toBe('easy')
})

test('a computer match uses its own level, and a person taking its paddle keeps that level', () => {
  const m = createMatch()
  seat(m, 1, 'Ann')
  expect(vsComputer(m, 1, 'Ann', 'extra')).toBe(true)
  expect(levelOf(m)).toBe('extra')
  expect(snapshot(m).level).toBe('extra')
  expect(setLevel(m, 1, 'easy')).toBe(false) // the computer's level is picked with Play vs computer
  expect(seat(m, 2, 'Bo')).toBe(1)
  expect(m.level).toBe('hard') // Extra hard has no two-player twin: Hard is the nearest
  const n = createMatch()
  vsComputer(n, 1, 'Ann', 'normal')
  seat(n, 2, 'Bo')
  expect(n.level).toBe('normal')
})

test("per-level feel: slower, wider and gentler on Easy, today's two-player feel on Hard", () => {
  const [e, n, h] = [FEEL.easy, FEEL.normal, FEEL.hard]
  expect([e.pace, n.pace, h.pace]).toEqual([0.7, 0.85, 1])
  expect(e.rallyStep * e.rallyCap).toBeLessThan(n.rallyStep * n.rallyCap)
  expect(n.rallyStep * n.rallyCap).toBeLessThan(h.rallyStep * h.rallyCap)
  expect(e.reach).toBeGreaterThan(n.reach)
  expect(n.reach).toBeGreaterThan(h.reach)
  expect(e.zone).toBeGreaterThan(n.zone)
  expect(e.window).toBeGreaterThan(n.window)
  expect(e.padSpeed).toBeGreaterThan(n.padSpeed)
  // Hard is exactly what the table played like before levels
  expect(h).toEqual({
    pace: 1,
    rallyStep: 0.12,
    rallyCap: 12,
    reach: REACH,
    zone: 0,
    window: 0.34,
    padSpeed: 14,
  })
})

test('ball pace per level: the same serve flies slower on screen, and the match clock does not change', () => {
  const speedAfterServe = (level: MatchLevel) => {
    const m = atServe(level)
    setInput(m, 1, { swing: true })
    const ev = run(m, 2, { rand: seeded(3), until: x => x.mode === 'live' }).find(
      e => e.k === 'serve'
    )!
    return { v: Math.hypot(ev.v![0], ev.v![1]), clockStep: m.clock }
  }
  const easy = speedAfterServe('easy')
  const normal = speedAfterServe('normal')
  const hard = speedAfterServe('hard')
  expect(easy.v / hard.v).toBeCloseTo(0.7, 1)
  expect(normal.v / hard.v).toBeCloseTo(0.85, 1)
  expect(easy.clockStep).toBeCloseTo(hard.clockStep, 1) // players and bats keep real time
})

test('rallies speed up less on Easy: the same clean returns leave the bat slower late in a rally', () => {
  const late = (level: MatchLevel) => {
    const rand = seeded(9)
    const m = atServe(level)
    const sp: number[] = []
    let seen = 0
    run(m, 90, {
      rand,
      each: x => {
        for (const s of [0, 1] as const) autoplay(x, s)
        for (const e of x.events) {
          if (e.n <= seen) continue
          seen = e.n
          // real-time speed divided by pace = the ball's own speed, which is what the rally builds
          if (e.k === 'hit' && e.v) sp.push(Math.hypot(e.v[0], e.v[1]) / FEEL[level].pace)
        }
      },
    })
    expect(sp.length).toBeGreaterThan(10)
    return sp.reduce((a, b) => a + b, 0) / sp.length
  }
  expect(late('easy')).toBeLessThan(late('hard') - 0.2)
})

test('a wider reach and zone catch balls Hard would miss; Hard still misses them', () => {
  // A ball hanging past Bo's end line, `dy` metres to the side of Bo's bat, `dx` further back than the sweet spot.
  const tryHit = (level: MatchLevel, dy: number, dx = 0) => {
    const m = atServe(level)
    Object.assign(m, { mode: 'live', hitter: 0, isServe: false, bounces: 1, hits: 2 })
    m.pad[1].y = 0
    m.pad[1].target = 0
    Object.assign(m.ball, { x: HALF_L + 0.2 + dx, y: dy, z: 0.3, vx: 0, vy: 0, vz: 0, spin: 0 })
    setInput(m, 2, { swing: true })
    const ev = run(m, 0.05, { until: x => x.hitter === 1 })
    return ev.some(e => e.k === 'hit' && e.s === 1)
  }
  const wide = (REACH + FEEL.easy.reach) / 2 // beyond Hard's reach, inside Easy's
  expect(tryHit('hard', REACH - 0.02)).toBe(true) // inside every level's reach
  expect(tryHit('hard', wide)).toBe(false)
  expect(tryHit('normal', wide)).toBe(wide <= FEEL.normal.reach)
  expect(tryHit('easy', wide)).toBe(true)
  // depth: far behind the end line is out of Hard's zone, inside Easy's
  expect(tryHit('hard', 0, 1.4 - 0.2 + 0.1)).toBe(false)
  expect(tryHit('easy', 0, 1.4 - 0.2 + 0.1)).toBe(true)
})

// ---- match length: first to 7 (default) or 11, two clear ----------------------------------------

/** Plays a whole match with both sides on autoplay; returns when the win screen shows. */
const playOut = (m: Match, seed = 3) => {
  const rand = seeded(seed)
  const plan = [
    { o: 0, d: 0 },
    { o: 0, d: 0 },
  ]
  let seen = m.seq
  run(m, 900, {
    rand,
    each: x => {
      for (const s of [0, 1] as const)
        autoplay(x, s, { aimOffset: plan[s].o, swingDepth: plan[s].d })
      for (const e of x.events) {
        if (e.n <= seen) continue
        seen = e.n
        if (e.k === 'hit' || e.k === 'serve')
          for (const s of [0, 1])
            plan[s] = { o: (rand() - 0.5) * 0.9, d: HALF_L - 0.45 + rand() * 1.6 }
      }
    },
    until: x => x.phase === 'over',
  })
}

test('a new table plays first to 7, and the snapshot says so', () => {
  const m = createMatch()
  expect(m.to).toBe(7)
  expect(snapshot(m).to).toBe(7)
})

test('7 wins only with two clear, and serves go one each from 6-6', () => {
  expect(winnerOf([7, 5], 7)).toBe(0)
  expect(winnerOf([7, 6], 7)).toBeNull()
  expect(winnerOf([6, 7], 7)).toBeNull()
  expect(winnerOf([9, 7], 7)).toBe(0)
  expect(winnerOf([7, 9], 7)).toBe(1)
  expect(winnerOf([7, 5])).toBeNull() // 11 is still the default for the rule itself
  expect(serverFor(0, [4, 4], 7)).toBe(0)
  expect(serverFor(0, [6, 6], 7)).toBe(0)
  expect(serverFor(0, [7, 6], 7)).toBe(1)
  expect(serverFor(0, [7, 7], 7)).toBe(0)
})

test('a match to 7 ends at 7 with two clear', () => {
  const m = atServe('hard', 7)
  playOut(m)
  expect(m.phase as string).toBe('over')
  const w = m.winner as Seat
  const l = w === 0 ? 1 : 0
  expect(m.score[w]).toBeGreaterThanOrEqual(7)
  expect(m.score[w] - m.score[l]).toBeGreaterThanOrEqual(2)
  if (m.score[l] < 6) expect(m.score[w]).toBe(7)
})

test('the length is picked like the level: seated players, lobby or win screen only, and the other confirms again', () => {
  const m = createMatch()
  expect(setLength(m, 1, 11)).toBe(false) // not seated
  seat(m, 1, 'Ann')
  seat(m, 2, 'Bo')
  for (const junk of [5, 21, '11', null, {}]) expect(setLength(m, 1, junk)).toBe(false)
  ready(m, 2)
  expect(setLength(m, 1, 11)).toBe(true)
  expect(m.to).toBe(11)
  expect(m.ready[1]).toBe(false) // Bo has to press Ready again for the longer match
  expect(m.notice).toContain('11')
  ready(m, 1)
  ready(m, 2)
  expect(m.phase as string).toBe('countdown')
  expect(setLength(m, 1, 7)).toBe(false) // never mid-match
  expect(m.to).toBe(11)
})

test('Play to 11 after a 7-point match: one press from each starts a longer rematch', () => {
  const m = atServe('hard', 7)
  playOut(m)
  expect(m.phase as string).toBe('over')
  expect(setLength(m, 1, 11)).toBe(true)
  ready(m, 1)
  expect(m.phase as string).toBe('over')
  ready(m, 2)
  expect(m.phase as string).toBe('countdown')
  expect(m.to).toBe(11)
  expect(m.score).toEqual([0, 0])
})

test('the computer plays the length you picked, and an empty table goes back to 7', () => {
  const m = createMatch()
  expect(vsComputer(m, 1, 'Ann', 'easy', 11)).toBe(true)
  expect(m.to).toBe(11)
  unseat(m, 1)
  expect(m.to).toBe(7)
  expect(vsComputer(m, 1, 'Ann', 'easy', 'junk')).toBe(true)
  expect(m.to).toBe(7)
  playOut(m, 5)
  expect(m.phase as string).toBe('over')
  expect(setLength(m, 1, 11)).toBe(true) // Play to 11 against the computer
  ready(m, 1)
  expect(m.phase as string).toBe('countdown')
  expect(m.to).toBe(11)
})
