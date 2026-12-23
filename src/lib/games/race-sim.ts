// Avenue Rush, headless: a scripted good player races the computer cars, so difficulty can be measured
// and tested without a browser. The player's car uses the same physics as drive() in public/race/race.js
// (throttle, brake, boost meter, steering, the push to the outside in corners, the barrier, the car
// ahead), and drives the way a strong player does: flat out, braking only as much as a corner needs,
// boost on every straight, round slower cars. scripts/race-sim.ts prints the results per level.
import { bendAt, cornerSpeed, raceGame, TRACKS, type Level, type Race } from '@/lib/games/race'

// the browser's constants (public/race/race.js)
const TOP = 64
const BOOST_TOP = 82
const ACC = 17
const BOOST_ACC = 13
const BRAKE = 34
const EDGE_PAD = 1.1
const BOOST_USE = 2.6
const BOOST_FILL = 7.5
const CAR_L = 4.5
const CAR_W = 1.98

export interface Driver {
  /** Share of the steering a corner allows that this player dares use (1: on the limit every time). */
  commit: number
  /** Metres of road they look ahead to plan braking. */
  look: number
  /** Uses boost on straights. */
  boost: boolean
}
/** A clean, quick player who uses boost well: the bar each level is tuned against. */
export const GOOD: Driver = { commit: 0.9, look: 140, boost: true }
/** On the limit in every corner, boost every time: what it takes to win on Hard. */
export const BEST: Driver = { commit: 0.98, look: 140, boost: true }
/** An average player: lifts early in corners, still uses the boost. */
export const AVERAGE: Driver = { commit: 0.8, look: 140, boost: true }

interface Me {
  s: number
  d: number
  v: number
  lat: number
  steer: number
  boost: number
  boosting: boolean
  lock: boolean
  fin: boolean
}

/** Sideways grip (m/s of steering) at speed v, as in drive(). */
const steerRate = (v: number) => 6 + Math.min(v, 70) * 0.14
export interface SimResult {
  place: number
  time: number | null
  order: string[]
}

/** One race: the good player against four computer cars on `city` at `level`. Deterministic per seed. */
export const simulate = (
  level: Level,
  city: string,
  seed: number,
  driver: Driver = GOOD,
  record?: (r: Race, me: Me) => void
): SimResult => {
  const r = raceGame.create()
  r.seed = seed
  raceGame.setLevel!(r, 1, city)
  raceGame.setLevel!(r, 1, level)
  raceGame.seat(r, 1, 'Good Player')
  raceGame.ready(r, 1)
  const T = TRACKS[city]
  const tr = (() => {
    // the player's own view of curvature, interpolated like trk.curvAt in the browser
    const at = (s: number) => {
      const u = ((((s % T.length) + T.length) % T.length) / T.step) | 0
      return T.curv[u % T.count]
    }
    return at
  })()
  const RL = T.raceLength
  const edge = 9 - EDGE_PAD
  const mine = r.cars.find(c => c.id === 1)!
  const me: Me = {
    s: mine.s,
    d: mine.d,
    v: 0,
    lat: 0,
    steer: 0,
    boost: 1,
    boosting: false,
    lock: false,
    fin: false,
  }
  const dt = 1 / 60
  let frame = 0
  for (let guard = 0; guard < 60 * 400 && r.phase !== 'over'; guard++) {
    frame++
    const racing = r.phase === 'racing' && r.t > 0
    if (racing && !me.fin) {
      // plan: the slowest corner within reach, with braking distance
      let vmax = BOOST_TOP
      for (let a = 0; a <= driver.look; a += 4) {
        const vc = cornerSpeed(bendAt(T, me.s + a), driver.commit)
        vmax = Math.min(vmax, Math.sqrt(vc * vc + 2 * BRAKE * 0.7 * a))
      }
      // traffic: pass a slower car on the side with more room
      let target = me.d // hold the line through a corner: every bit of steering goes to the corner
      if (Math.abs(tr(me.s + 10)) < 0.004) target = 0 // back to the middle on a straight
      const block = r.cars.find(
        c => c.id !== 1 && c.s > me.s && c.s - me.s < 26 && Math.abs(c.d - me.d) < CAR_W * 1.2
      )
      if (block) target = block.d > 0 ? Math.max(-edge, block.d - 4) : Math.min(edge, block.d + 4)
      const throttle = me.v < vmax - 0.5
      const brake = me.v > vmax + 2
      // boost whenever the road ahead allows a good deal more speed: straights and corner exits
      const room = vmax - me.v > 6
      const boostKey = driver.boost && room && throttle && (me.boosting || me.boost > 0.3)
      // steer: hold the push to the outside, then head for the target line
      const push = -tr(me.s) * me.v * me.v * 0.3
      const rate = steerRate(me.v)
      const steerIn = Math.max(
        -1,
        Math.min(1, (-push + (target - me.d) * 1.6 - me.lat * 0.2) / rate)
      )
      me.steer += (steerIn - me.steer) * Math.min(1, dt * (steerIn ? 7 : 9))
      const canBoost = boostKey && !me.lock && me.boost > 0.02
      me.boosting = canBoost
      if (me.boosting) {
        me.boost = Math.max(0, me.boost - dt / BOOST_USE)
        if (me.boost <= 0.02) me.lock = true
      } else {
        me.boost = Math.min(1, me.boost + dt / BOOST_FILL)
        if (!boostKey) me.lock = false
      }
      const top = me.boosting ? BOOST_TOP : TOP
      if (throttle || me.boosting)
        me.v +=
          (ACC * Math.max(0, 1 - me.v / top) ** 1.3 +
            (me.boosting ? BOOST_ACC * (1 - me.v / BOOST_TOP) : 0)) *
          dt
      if (brake) me.v = Math.max(0, me.v - BRAKE * dt)
      if (!throttle && !brake && !me.boosting) me.v = Math.max(0, me.v - (1.2 + me.v * 0.018) * dt)
      if (me.v > top) me.v = Math.max(top, me.v - 10 * dt)
      const want = me.steer * (6 + Math.min(me.v, 70) * 0.14)
      me.lat += (want - me.lat) * Math.min(1, dt * 8)
      me.d += (me.lat + push) * dt
      me.s += me.v * dt
      if (Math.abs(me.d) > edge) {
        const hit = Math.abs(me.lat + push)
        me.d = Math.sign(me.d) * edge
        me.lat = -Math.sign(me.d) * Math.min(4, hit * 0.3)
        me.v = Math.max(8, me.v - (6 + hit * 0.9) * dt * 3)
      }
      // the car ahead: as collide() in the browser
      for (const c of r.cars) {
        if (c.id === 1) continue
        const ds = c.s - me.s
        const dd = c.d - me.d
        if (Math.abs(ds) > CAR_L * 0.95 || Math.abs(dd) > CAR_W * 0.95) continue
        const side = Math.sign(dd) || 1
        if (Math.abs(ds) > Math.abs(dd) * 1.6 && ds > 0) {
          me.s = c.s - CAR_L * 0.95
          if (me.v > c.v) me.v = Math.max(0, c.v - 2.5)
        } else if (Math.abs(ds) > Math.abs(dd) * 1.6) me.v += 1.2
        else {
          me.d -= side * (CAR_W * 0.95 - Math.abs(dd)) * 0.7
          me.lat = -side * 5
          me.v *= 0.985
        }
      }
      if (me.s >= RL) me.fin = true
    } else if (me.fin) {
      me.v = Math.max(18, me.v - 9 * dt)
      me.s += me.v * dt
    }
    // the browser reports 20 times a second; the server ticks 30 times a second
    if (frame % 3 === 0 && (r.phase === 'racing' || r.phase === 'countdown'))
      raceGame.input(r, 1, { pose: [me.s, me.d, me.v, me.boosting ? 1 : 0] })
    if (frame % 2 === 0) {
      raceGame.step(r, 1 / 30)
      if (record) record(r, me)
    }
  }
  const order = [...r.cars].sort((a, b) =>
    a.fin !== null && b.fin !== null
      ? a.fin - b.fin
      : a.fin !== null
        ? -1
        : b.fin !== null
          ? 1
          : b.s - a.s
  )
  const place = order.findIndex(c => c.id === 1) + 1
  return { place, time: order[place - 1].fin, order: order.map(c => c.name) }
}
