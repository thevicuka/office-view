// Avenue Rush: a street race for up to five cars through one of five cities, each with its own track in
// public/race/tracks/<city>.json. The host picks the city in the lobby; everyone in that race gets it.
// Pure game logic: no sockets, no timers, so tests can drive it frame by frame.
//
// Who owns what: each person's browser drives its own car (instant steering, no lag) and sends its
// place on the track several times a second; the server checks those numbers, drives the computer
// cars that fill the empty seats, runs the lobby and countdown, and decides the finishing order.
// A car's place is (s, d): s metres along the racing line from the start line (it keeps growing
// lap after lap, negative on the grid), d metres to the right of the centre line.
import type { GameModule } from '@/lib/games/registry'
import type { RaceCar, RaceState } from '@/types'
import california from '../../../public/race/tracks/california.json'
import lasVegas from '../../../public/race/tracks/las-vegas.json'
import london from '../../../public/race/tracks/london.json'
import newYork from '../../../public/race/tracks/new-york.json'
import siliconValley from '../../../public/race/tracks/silicon-valley.json'

interface TrackDef {
  laps: number
  halfWidth: number
  keepLeft?: boolean
  points: number[][]
}
/** The cities, in the order the lobby shows them. New York is the default. */
const DEFS: Record<string, TrackDef> = {
  'new-york': newYork,
  'las-vegas': lasVegas,
  london,
  'silicon-valley': siliconValley,
  california,
}
export const CITIES = Object.keys(DEFS)
export const DEFAULT_CITY = 'new-york'

export const RACE_SEATS = 5
export const LAPS: number = newYork.laps
export const HALF_W: number = newYork.halfWidth
/** A car's centre stays this far inside the barrier. */
export const EDGE = HALF_W - 1.1
export const LOBBY_S = 15 // the grid waits this long for others to join (Start now skips it)
export const COUNTDOWN_S = 3 // 3, 2, 1, GO
export const TOP_SPEED = 64 // m/s on the throttle (230 km/h); boost goes past it
export const MAX_SPEED = 84 // boost ceiling: a car reporting more than this is clamped
/** After the first person finishes, the rest have this long; a car still out is placed by distance. */
export const FINISH_WAIT_S = 25
/** Once every person is home, the computer cars still out get this long before they are placed. */
export const AI_WAIT_S = 4
export const OVER_S = 45 // results stay this long, then the grid empties
const STALE_S = 6 // a person whose browser stopped reporting for this long is dropped from the race

const AI_NAMES = ['Vega', 'Kestrel', 'Juno', 'Sable', 'Orion']

// ---- the track: a closed Catmull-Rom loop, resampled every STEP metres ------------------------
export const STEP = 2
type P3 = [number, number, number]
const cr = (a: P3, b: P3, c: P3, d: P3, t: number): P3 => {
  const t2 = t * t
  const t3 = t2 * t
  return [0, 1, 2].map(
    i =>
      0.5 *
      (2 * b[i] +
        (-a[i] + c[i]) * t +
        (2 * a[i] - 5 * b[i] + 4 * c[i] - d[i]) * t2 +
        (-a[i] + 3 * b[i] - 3 * c[i] + d[i]) * t3)
  ) as P3
}
/** Same sampler as public/race/race.js, so server and browser agree on every metre. */
export const sampleTrack = (pts: P3[]) => {
  const n = pts.length
  const dense: P3[] = []
  for (let i = 0; i < n; i++)
    for (let k = 0; k < 40; k++)
      dense.push(cr(pts[(i - 1 + n) % n], pts[i], pts[(i + 1) % n], pts[(i + 2) % n], k / 40))
  dense.push(dense[0])
  const cum = [0]
  for (let i = 1; i < dense.length; i++) {
    const a = dense[i - 1]
    const b = dense[i]
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]))
  }
  const length = cum[cum.length - 1]
  const count = Math.round(length / STEP)
  const step = length / count
  const x: number[] = []
  const z: number[] = []
  let j = 0
  for (let i = 0; i < count; i++) {
    const want = i * step
    while (cum[j + 1] < want) j++
    const k = (want - cum[j]) / (cum[j + 1] - cum[j] || 1)
    x.push(dense[j][0] + (dense[j + 1][0] - dense[j][0]) * k)
    z.push(dense[j][2] + (dense[j + 1][2] - dense[j][2]) * k)
  }
  // signed curvature (1/m, + bends right) from the heading change around each sample
  const head = x.map((_, i) => Math.atan2(z[(i + 1) % count] - z[i], x[(i + 1) % count] - x[i]))
  const curv = head.map((h, i) => {
    let dh = h - head[(i - 1 + count) % count]
    while (dh > Math.PI) dh -= 2 * Math.PI
    while (dh < -Math.PI) dh += 2 * Math.PI
    return dh / step
  })
  return { length, step, count, curv }
}
export type Track = ReturnType<typeof sampleTrack> & { keepLeft: boolean; raceLength: number }
/** Every city's track, sampled once at start-up. All share LAPS and HALF_W (a test checks). */
export const TRACKS: Record<string, Track> = Object.fromEntries(
  CITIES.map(id => {
    const t = sampleTrack(DEFS[id].points as P3[])
    return [id, { ...t, keepLeft: !!DEFS[id].keepLeft, raceLength: t.length * LAPS }]
  })
)
/** New York, the default city. */
export const TRACK = TRACKS[DEFAULT_CITY]
export const RACE_LENGTH = TRACK.raceLength
const curvAt = (T: Track, s: number): number => {
  const i = Math.floor((((s % T.length) + T.length) % T.length) / T.step)
  return T.curv[i % T.count]
}
/** How sharp the corner at s is, for braking: |curvature| averaged over 10 metres, so a driver brakes
 * for the corner and not for a kink between two track points. */
export const bendAt = (T: Track, s: number): number => {
  const i = Math.floor((((s % T.length) + T.length) % T.length) / T.step)
  let sum = 0
  for (let j = -2; j <= 2; j++) sum += Math.abs(T.curv[(i + j + T.count) % T.count])
  return sum / 5
}

// ---- computer drivers ------------------------------------------------------------------------
/** Difficulty: how well the computer cars drive. The host picks it in the lobby, next to the city. */
export const LEVELS = ['easy', 'normal', 'hard'] as const
export type Level = (typeof LEVELS)[number]
export const DEFAULT_LEVEL: Level = 'normal'
interface Profile {
  /** Share of TOP_SPEED on the throttle. */
  top: number
  /** Share of a person's cornering grip they use: 1 is on the limit of the car in every corner. */
  grip: number
  /** Share of a person's acceleration. */
  accel: number
  brake: number
  /** Boost meter left before they will use it on a straight (above 1: never). */
  boostAt: number
  /** Chance per corner of a mistake: a lift and a wide line for a second or so. */
  slip: number
  /** Rubber band: the most a leader eases off (top x ease) and a trailer pushes (top x push). */
  ease: number
  push: number
  /** Metres of gap over which the rubber band reaches full strength (it starts 30 m out). */
  ramp: number
  /** Skill gap between the quickest and the slowest computer car. */
  spread: number
}
/** Tuned with the headless good-player race (scripts/race-sim.ts): a clean driver who uses boost on
 * every straight finishes about 1st on Easy, 2nd to 3rd on Normal and 3rd to 5th on Hard. */
export const PROFILES: Record<Level, Profile> = {
  easy: {
    top: 0.95,
    grip: 0.62,
    accel: 0.75,
    brake: 16,
    boostAt: 2,
    slip: 0.12,
    ease: 0.84,
    push: 1.12,
    ramp: 200,
    spread: 0.07,
  },
  normal: {
    top: 1.02,
    grip: 0.9,
    accel: 0.9,
    brake: 22,
    boostAt: 0.9,
    slip: 0.06,
    ease: 0.92,
    push: 1.08,
    ramp: 150,
    spread: 0.05,
  },
  hard: {
    top: 1.03,
    grip: 0.94,
    accel: 0.95,
    brake: 26,
    boostAt: 0.35,
    slip: 0.02,
    ease: 0.97,
    push: 1.04,
    ramp: 600,
    spread: 0.05,
  },
}
export const isLevel = (v: unknown): v is Level => LEVELS.includes(v as Level)
const BOOST_TOP = 82 // same car as a person's (public/race/race.js)
const ACC = 17
const BOOST_ACC = 13
const BOOST_USE = 2.6
const BOOST_FILL = 7.5
const LANES = [-6, -2, 2, 6]
/** Repeatable randomness: the same seed drives the same race, so tests and the simulation are stable. */
export const rng = (seed: number) => {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
/** The fastest any car holds a corner of curvature k (1/m) using `grip` of the steering: in the browser a
 * corner pushes a car outwards at 0.3 k v² m/s and steering holds 6 + 0.14 v m/s, so grip grows with speed. */
export const cornerSpeed = (k: number, grip: number): number => {
  if (k < 1e-4) return Infinity
  const a = 0.3 * k
  const b = 0.14 * grip
  return (b + Math.sqrt(b * b + 4 * a * 6 * grip)) / (2 * a)
}
/** The fastest a computer car may be going at s: corners ahead, braking distance included. */
const cornerLimit = (T: Track, s: number, top: number, grip: number, brake: number): number => {
  let v = top
  for (let ahead = 0; ahead <= 120; ahead += 4) {
    const k = bendAt(T, s + ahead)
    if (k < 1e-4) continue
    const vc = cornerSpeed(k, grip)
    v = Math.min(v, Math.sqrt(vc * vc + 2 * brake * ahead))
  }
  return v
}

// ---- state -----------------------------------------------------------------------------------
type Car = RaceCar & {
  last: number
  skill: number
  lane: number
  fin2: number | null
  /** Computer cars: boost meter (0..1), seconds left in a mistake, and whether they are in a corner. */
  boost: number
  slipT: number
  turning: boolean
}
export interface Race {
  phase: RaceState['phase']
  seats: (number | null)[]
  names: string[]
  cars: Car[]
  /** Race clock, seconds: negative during the countdown, 0 at GO. */
  t: number
  /** Seconds the lobby or results screen has left. */
  timer: number
  /** Race clock when the first person crossed the line, or null. */
  firstHome: number | null
  /** Race clock when the last person crossed the line, or null. */
  allHome: number | null
  /** Bumped on every new race, so a browser knows to reset its car. */
  n: number
  /** The city (and so the track) of this race and the next; it stays after a race, so the last pick is remembered. */
  city: string
  /** True once someone has picked a city since the server started (else browsers may offer their own last pick). */
  picked: boolean
  /** How well the computer cars drive; the host picks it, and it stays for the next race like the city. */
  level: Level
  /** True once someone has picked a level since the server started (else browsers may offer their own last pick). */
  levelPicked: boolean
  /** Each race's randomness comes from seed + race number, so a race can be replayed exactly. */
  seed: number
  rand: () => number
}
const trackOf = (r: Race): Track => TRACKS[r.city] || TRACK
/** The person who picks the city: the first one on the grid. */
export const hostOf = (r: Race): number | null => r.seats.find(id => id !== null) ?? null

const blankCar = (slot: number): Car => ({
  id: 0,
  name: '',
  slot,
  s: 0,
  d: 0,
  v: 0,
  b: 0,
  fin: null,
  last: 0,
  skill: 1,
  lane: 0,
  fin2: null,
  boost: 1,
  slipT: 0,
  turning: false,
})

/** Grid slot k (0 is pole) along the start straight, two abreast. */
export const gridSpot = (k: number): { s: number; d: number } => ({
  s: -8 - 7 * k,
  d: k % 2 ? 3 : -3,
})

/** What the standings call each person: their first name, plus their last initial when two share a
 * first name, or the whole name when even that is the same (two people called "QA" stay apart). */
export const labels = (r: Race): Map<number, string> => {
  const people = r.seats
    .map((id, i) => ({ id, full: r.names[i] }))
    .filter((q): q is { id: number; full: string } => q.id !== null)
  const words = (n: string) => n.trim().split(/\s+/).filter(Boolean)
  const first = (n: string) => (words(n)[0] || 'Player').slice(0, 16)
  const withInitial = (n: string) => {
    const w = words(n)
    return w.length > 1 ? `${first(n)} ${w[w.length - 1][0].toUpperCase()}.` : first(n)
  }
  const out = new Map<number, string>()
  people.forEach(q => {
    const same = people.filter(o => first(o.full) === first(q.full))
    if (same.length < 2) return out.set(q.id, first(q.full))
    const short = withInitial(q.full)
    if (same.filter(o => withInitial(o.full) === short).length < 2) return out.set(q.id, short)
    const twins = same.filter(o => o.full.trim() === q.full.trim())
    out.set(
      q.id,
      twins.length < 2 ? q.full.trim().slice(0, 24) : `${first(q.full)} ${1 + twins.indexOf(q)}`
    )
  })
  return out
}

const humans = (r: Race): number[] => r.seats.filter((id): id is number => id !== null)

const buildGrid = (r: Race): void => {
  // People start at the back, so the race is about overtaking; the computer fills the front.
  const people = r.seats
    .map((id, seat) => ({ id, seat }))
    .filter((x): x is { id: number; seat: number } => x.id !== null)
  const ai = RACE_SEATS - people.length
  const P = PROFILES[r.level]
  r.rand = rng(r.seed + r.n * 0x9e3779b9)
  const cars: Car[] = []
  for (let k = 0; k < ai; k++) {
    const c = blankCar(cars.length)
    c.name = AI_NAMES[k]
    // spread across the field: pole is the quickest on paper, plus a little luck each race
    const rank = ai > 1 ? k / (ai - 1) : 0
    c.skill = 1 - P.spread * rank + (r.rand() - 0.5) * P.spread * 0.6
    cars.push(c)
  }
  people.forEach(p => {
    const c = blankCar(cars.length)
    c.id = p.id
    c.name = r.names[p.seat]
    cars.push(c)
  })
  cars.forEach((c, k) => {
    const g = gridSpot(k)
    c.s = g.s
    c.d = g.d
    c.lane = g.d < 0 ? 1 : 2
  })
  if (trackOf(r).keepLeft) cars.forEach(c => (c.lane = c.lane === 2 ? 1 : 0)) // London keeps left
  r.cars = cars
}

const startCountdown = (r: Race): void => {
  r.n++
  buildGrid(r)
  r.phase = 'countdown'
  r.t = -COUNTDOWN_S
  r.timer = 0
  r.firstHome = null
  r.allHome = null
}

/** Places: finished cars by time, then everyone still out by distance. */
export const order = (cars: RaceCar[]): RaceCar[] =>
  [...cars].sort((a, b) =>
    a.fin !== null && b.fin !== null
      ? a.fin - b.fin
      : a.fin !== null
        ? -1
        : b.fin !== null
          ? 1
          : b.s - a.s
  )

const finishAll = (r: Race): void => {
  // Cars still out are placed by projecting their remaining distance at their current pace.
  r.cars.forEach(c => {
    if (c.fin !== null) return
    const left = Math.max(0, trackOf(r).raceLength - c.s)
    c.fin = c.id ? null : r.t + left / Math.max(20, c.v)
  })
  r.phase = 'over'
  r.timer = OVER_S
}

const reset = (r: Race): void => {
  r.phase = 'waiting'
  r.cars = []
  r.timer = 0
  r.t = 0
  r.firstHome = null
  r.allHome = null
}

const driveAI = (r: Race, c: Car, dt: number): void => {
  const P = PROFILES[r.level] || PROFILES[DEFAULT_LEVEL]
  const T = trackOf(r)
  const people = r.cars.filter(o => o.id)
  const lead = people.length ? Math.max(...people.map(o => o.s)) : c.s
  const top = TOP_SPEED * P.top * c.skill
  // Keep it a race: ease off when far ahead of the best person, push when far behind. Subtle on Hard.
  const gap = c.s - lead
  const band =
    gap > 30
      ? 1 - (1 - P.ease) * Math.min(1, (gap - 30) / P.ramp)
      : gap < -30
        ? 1 + (P.push - 1) * Math.min(1, (-gap - 30) / P.ramp)
        : 1
  const grip = P.grip * c.skill * (c.slipT > 0 ? 0.75 : 1)
  // A mistake now and then: on the way into a corner, a lift and a wide line for a second or so.
  const k = Math.abs(curvAt(T, c.s + 20))
  if (k > 0.006 && !c.turning) {
    c.turning = true
    if (r.rand() < P.slip) c.slipT = 0.7 + r.rand() * 0.8
  } else if (k < 0.003) c.turning = false
  c.slipT = Math.max(0, c.slipT - dt)
  // Boost with enough meter whenever the road ahead allows a good deal more speed: straights, corner exits.
  const wantBoost =
    (c.b === 1 || c.boost >= P.boostAt) &&
    c.slipT === 0 &&
    cornerLimit(T, c.s, BOOST_TOP, grip, P.brake) - c.v > 6
  c.b = wantBoost && c.boost > 0.02 ? 1 : 0
  if (c.b) c.boost = Math.max(0, c.boost - dt / BOOST_USE)
  else c.boost = Math.min(1, c.boost + dt / BOOST_FILL)
  const ceiling = c.b ? Math.max(top, BOOST_TOP * Math.min(1, top / TOP_SPEED)) : top
  let want = Math.min(ceiling, cornerLimit(T, c.s, ceiling, grip, P.brake)) * band
  // Traffic: a slower car in my lane just ahead means pick the freer lane, or slow down.
  const ahead = r.cars.filter(
    o => o !== c && o.s > c.s && o.s - c.s < 22 && Math.abs(o.d - c.d) < 2.6
  )
  if (ahead.length) {
    const free = LANES.map((d, i) => ({
      i,
      busy: r.cars.some(o => o !== c && Math.abs(o.s - c.s) < 16 && Math.abs(o.d - d) < 2.4),
      dist: Math.abs(i - c.lane),
    }))
      .filter(l => !l.busy)
      .sort((a, b) => a.dist - b.dist)
    if (free.length) c.lane = free[0].i
    else want = Math.min(want, Math.min(...ahead.map(o => o.v)))
  } else if (T.keepLeft && c.lane > 1) {
    // London: with a clear road ahead, drift back to the left-hand lanes
    const left = c.lane - 1
    if (!r.cars.some(o => o !== c && Math.abs(o.s - c.s) < 16 && Math.abs(o.d - LANES[left]) < 2.4))
      c.lane = left
  }
  const dv = want - c.v
  // the same pull as a person's car (drive() in public/race/race.js), scaled by the level
  const acc =
    P.accel * (ACC * Math.max(0, 1 - c.v / Math.max(1, ceiling)) ** 1.3) +
    (c.b ? BOOST_ACC * Math.max(0, 1 - c.v / BOOST_TOP) : 0)
  c.v += Math.max(-P.brake * dt, Math.min(acc * dt, dv))
  c.s += c.v * dt
  // a mistake runs wide, towards the outside of the corner
  const wide = c.slipT > 0 ? Math.sign(curvAt(T, c.s)) * -3 : 0
  const td = Math.max(-EDGE, Math.min(EDGE, LANES[c.lane] + wide))
  c.d += Math.max(-4.5 * dt, Math.min(4.5 * dt, td - c.d))
}

export const raceGame: GameModule<Race> & {
  status(r: Race): { playing: boolean; names: string[] | null }
  hold: false
} = {
  hold: false,
  create: () => ({
    phase: 'waiting',
    seats: Array<number | null>(RACE_SEATS).fill(null),
    names: Array<string>(RACE_SEATS).fill(''),
    cars: [],
    t: 0,
    timer: 0,
    firstHome: null,
    allHome: null,
    n: 0,
    city: DEFAULT_CITY,
    picked: false,
    level: DEFAULT_LEVEL,
    levelPicked: false,
    seed: (Math.random() * 2 ** 32) >>> 0,
    rand: Math.random,
  }),

  /** The host picks the city and the difficulty: anyone at the booth before a race, the first person on
   * the grid in the lobby or on the results card, nobody while a race is on. */
  setLevel(r, id, level) {
    const pick = String(level)
    if (!CITIES.includes(pick) && !isLevel(pick)) return false
    if (r.phase === 'countdown' || r.phase === 'racing') return false
    if (r.phase !== 'waiting' && hostOf(r) !== id) return false
    if (isLevel(pick)) {
      r.level = pick
      r.levelPicked = true
    } else {
      r.city = pick
      r.picked = true
    }
    if (r.phase === 'lobby') r.timer = Math.max(r.timer, 4) // a moment to see the new city before the grid goes
    return true
  },

  seat(r, id, name) {
    const have = r.seats.indexOf(id)
    if (have >= 0) return have
    if (r.phase === 'countdown' || r.phase === 'racing') return null // the next race
    const free = r.seats.indexOf(null)
    if (free < 0) return null
    r.seats[free] = id
    r.names[free] = name
    if (r.phase === 'waiting') {
      r.phase = 'lobby'
      r.timer = LOBBY_S
    } else if (r.phase === 'lobby') r.timer = Math.max(r.timer, 3) // a late joiner gets a moment
    return free
  },

  unseat(r, id) {
    const seat = r.seats.indexOf(id)
    if (seat < 0) return false
    r.seats[seat] = null
    r.names[seat] = ''
    const car = r.cars.find(c => c.id === id)
    if (car && (r.phase === 'countdown' || r.phase === 'racing'))
      r.cars.splice(r.cars.indexOf(car), 1)
    if (!humans(r).length) reset(r)
    return true
  },

  /** Start now (lobby) or Race again (results). */
  ready(r, id) {
    if (!r.seats.includes(id)) return false
    if (r.phase === 'lobby') {
      startCountdown(r)
      return true
    }
    if (r.phase === 'over') {
      if (humans(r).length > 1) {
        r.phase = 'lobby'
        r.timer = LOBBY_S
        r.cars = []
      } else startCountdown(r)
      return true
    }
    return false
  },

  input(r, id, msg) {
    if (r.phase !== 'racing' && r.phase !== 'countdown') return
    const c = r.cars.find(q => q.id === id)
    const p = msg.pose
    if (!c || c.fin !== null || !Array.isArray(p) || p.length < 4) return
    const [s, d, v, b] = p.map(Number)
    if (![s, d, v, b].every(Number.isFinite)) return
    c.last = r.t
    if (r.phase === 'countdown') return // the grid holds everyone still
    // A browser cannot move its car further than the fastest car could have gone since the last report.
    const most = c.s + MAX_SPEED * 0.6
    const RL = trackOf(r).raceLength
    c.s = Math.max(c.s - 6, Math.min(most, s))
    c.d = Math.max(-EDGE, Math.min(EDGE, d))
    c.v = Math.max(0, Math.min(MAX_SPEED, v))
    c.b = b ? 1 : 0
    if (c.s >= RL) {
      c.fin = Math.round(r.t * 1000) / 1000
      c.v = Math.min(c.v, 30)
      if (r.firstHome === null) r.firstHome = r.t
    }
  },

  step(r, dt) {
    if (r.phase === 'lobby' || r.phase === 'over') {
      r.timer -= dt
      if (r.timer > 0) return
      if (r.phase === 'lobby') startCountdown(r)
      else {
        // results timed out: everyone back to the empty grid
        r.seats.fill(null)
        r.names.fill('')
        reset(r)
      }
      return
    }
    if (r.phase !== 'countdown' && r.phase !== 'racing') return
    r.t += dt
    if (r.phase === 'countdown') {
      if (r.t >= 0) {
        r.phase = 'racing'
        r.cars.forEach(c => (c.last = 0))
      } else return
    }
    for (const c of r.cars) {
      if (c.id) {
        // a person on the track whose browser went quiet is taken out of the race
        if (c.fin === null && r.t - c.last > STALE_S) {
          const seat = r.seats.indexOf(c.id)
          if (seat >= 0) {
            r.seats[seat] = null
            r.names[seat] = ''
          }
          r.cars.splice(r.cars.indexOf(c), 1)
          if (!humans(r).length) return reset(r)
        }
        continue
      }
      if (c.fin !== null) {
        c.v = Math.max(18, c.v - 8 * dt) // a slow cool-down lap after the flag
        c.s += c.v * dt
        continue
      }
      driveAI(r, c, dt)
      const RL = trackOf(r).raceLength
      if (c.s >= RL) c.fin = Math.round((r.t - (c.s - RL) / c.v) * 1000) / 1000
    }
    const people = r.cars.filter(c => c.id)
    if (people.every(c => c.fin !== null)) {
      if (r.allHome === null) r.allHome = r.t
      if (r.cars.every(c => c.fin !== null) || r.t - r.allHome > AI_WAIT_S) finishAll(r)
    } else if (r.firstHome !== null && r.t - r.firstHome > FINISH_WAIT_S) finishAll(r)
  },

  active: r => r.phase !== 'waiting',

  snapshot(r): RaceState {
    const r3 = (x: number) => Math.round(x * 1000) / 1000
    const label = labels(r)
    return {
      phase: r.phase,
      seats: [...r.seats],
      names: r.seats.map((id, i) => (id === null ? '' : label.get(id) || r.names[i])),
      cars: r.cars.map(c => ({
        id: c.id,
        name: c.id ? label.get(c.id) || c.name.split(/\s+/)[0] : c.name,
        slot: c.slot,
        s: r3(c.s),
        d: r3(c.d),
        v: r3(c.v),
        b: c.b,
        fin: c.fin,
      })),
      t: r3(r.t),
      timer: Math.max(0, Math.round(r.timer * 10) / 10),
      laps: LAPS,
      length: r3(trackOf(r).length),
      n: r.n,
      city: r.city,
      picked: r.picked,
      level: r.level,
      levelPicked: r.levelPicked,
      host: hostOf(r),
    }
  },

  status(r) {
    // the lobby counts too, so the booth's voice zone opens while people gather
    const playing = r.phase === 'lobby' || r.phase === 'countdown' || r.phase === 'racing'
    const label = labels(r)
    const names =
      r.phase === 'lobby'
        ? [...label.values()]
        : r.cars.filter(c => c.id).map(c => label.get(c.id) || c.name)
    const ids = r.seats.filter((id): id is number => id !== null && id > 0)
    // the call stays open on the results card while racers are still seated (Race again), like table tennis
    return { playing, names: playing ? names : null, voice: ids.length > 0, ids }
  },
}
