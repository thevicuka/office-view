// Table tennis for the Game Room, in 3D. Pure game logic: no sockets, no timers, so tests can drive
// it frame by frame. The server owns the ball, the paddles, the rules and the score; clients only send
// where they want their paddle (sideways) and when they swing.
//
// World units are metres on a regulation table. x runs along the table (seat 0 stands at -x, seat 1
// at +x), y across it, z up from the playing surface. The ball has gravity, air drag and top or back
// spin, bounces off the table, can clip the net, and must bounce on the right side to count.
import type { GameModule } from '@/lib/games/registry'
import type { TableTennisEvent, TableTennisState } from '@/types'

export const TABLE_L = 2.74
export const TABLE_W = 1.525
export const HALF_L = TABLE_L / 2
export const HALF_W = TABLE_W / 2
export const NET_H = 0.1525
export const NET_OVERHANG = 0.1525 // net posts stand this far outside the table sides
export const BALL_R = 0.02
export const FLOOR_Z = -0.76
export const GRAVITY = 9.81
const DRAG = 0.11 // 0.5 * air density * Cd * area / mass for a 40 mm, 2.7 g ball
const SPIN_ACC = 4.5 // extra dip (topspin) or float (backspin) at full spin, m/s²
const TABLE_E = 0.86 // how much of the vertical speed survives a bounce on the table
const FLOOR_E = 0.5
export const SUB_S = 1 / 240 // physics substep

/** Where a player's paddle meets the ball: this far from the centre, along x. */
export const PADDLE_X = HALF_L + 0.3
export const PADDLE_RANGE = HALF_W + 0.55 // how far sideways a player can step
const PADDLE_SPEED = 14 // m/s towards the pointer: a quick flick of the hand keeps up (Hard)
const KEY_SPEED = 3.4 // m/s with A / D or the arrow keys
const PADDLE_REST_Z = 0.22
/** Sideways reach from the paddle centre: blade plus a lean. This is the Hard value; see FEEL. */
export const REACH = 0.42
/** A swing can meet the ball for this long after it starts (Hard); see FEEL. */
export const SWING_S = 0.34
/** A serve leaves the paddle this far into the swing, so everyone sees the swing first. */
export const SERVE_CONTACT_S = 0.11
const SWING_COOLDOWN_S = 0.42
/**
 * Lag compensation: a client says when (on the match clock it was showing) the player swung, and the
 * server looks back up to this far for the ball being in reach, so a slower connection is not
 * always late.
 */
export const MAX_REWIND_S = 0.25
/** Best contact depth: just past the end line. Earlier (closer to the net) or later changes the shot. */
const SWEET_DEPTH = HALF_L + 0.2
const ZONE_NEAR = HALF_L - 0.45 // the ball can be met this close to the net...
const ZONE_FAR = HALF_L + 1.4 // ...and this far behind the end line
const ZONE_LOW = -0.32
const ZONE_HIGH = 1.25

export const WIN_SCORE = 11
/** Match lengths players can pick before a match: first to 7 (the default) or 11, always two clear. */
export const MATCH_LENGTHS = [7, 11] as const
export type MatchLength = (typeof MATCH_LENGTHS)[number]
export const DEFAULT_LENGTH: MatchLength = 7
export const COUNTDOWN_S = 3
export const POINT_PAUSE_S = 1.5
export const SERVE_AUTO_S = 8 // an idle server serves automatically, so nobody can stall a match
export const OVER_S = 30 // win screen waits this long for a rematch, then back to the lobby
const EVENTS_KEPT = 8

export type Phase = 'waiting' | 'countdown' | 'playing' | 'over'
export type Seat = 0 | 1
export type Mode = 'idle' | 'serve' | 'live' | 'dead'
export type PointReason = 'miss' | 'out' | 'net' | 'side' | 'serve' | 'double'

interface Ball {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  spin: number // +1 full topspin, -1 full backspin
}

interface Paddle {
  y: number
  z: number
  target: number | null // pointer / touch target, metres
  dir: -1 | 0 | 1 // keyboard
  swingAt: number | null // match clock when the current swing started
  nextSwing: number // clock time before which a new swing is ignored
  lookBack: boolean // the swing started in the past: check the recent ball path once
  /** Where the player's own screen had the bat when they swung (accepted only near the server's). */
  claimY: number | null
}

/** Recent ball path, for lag compensation. */
interface Past {
  t: number
  x: number
  y: number
  z: number
  bounces: number
  hitter: Seat
  live: boolean
  pad: [number, number]
}

export interface Match {
  phase: Phase
  seats: [number | null, number | null]
  /** Opt-in: a match (or rematch) starts only when both seated players are ready. */
  ready: [boolean, boolean]
  names: [string, string]
  /** Who served first this match; it alternates on each rematch. */
  firstServer: Seat
  clock: number
  acc: number // unspent physics time
  pad: [Paddle, Paddle]
  ball: Ball
  score: [number, number]
  server: Seat
  mode: Mode
  hitter: Seat // last player to touch the ball
  isServe: boolean // the ball in flight is a serve
  ownBounce: boolean // a serve has bounced on the server's side
  bounces: number // bounces on the receiving side since the last hit
  netTouched: boolean
  hits: number // touches in this rally, serve included
  pendingWin: Seat | null
  timer: number // countdown / serve clock / point pause / win screen, seconds
  winner: Seat | null
  notice: string
  seq: number
  events: TableTennisEvent[]
  past: Past[]
  /** The computer opponent, when someone chose Play vs computer. It never keeps a person out. */
  bot: Bot | null
  /** Two-player difficulty. Easy until somebody picks another; a computer match uses its own level. */
  level: MatchLevel
  /** First to this many points, two clear. 7 until somebody picks 11. */
  to: MatchLength
}

// ---- computer opponent -------------------------------------------------------------------------

export type Level = 'easy' | 'normal' | 'hard' | 'extra'
/** Seat id the computer uses. Real players have positive ids. */
export const COMPUTER_ID = -1
export const COMPUTER_NAME = 'Computer'
/**
 * How each level plays: chance to whiff a ball, sideways misjudgement (metres), reaction time,
 * how far its contact point wanders from the sweet spot, how hard it tries to angle the ball, and
 * the pace of the match (1 is full speed). Easy plays the ball in slow motion: the same low, flat
 * shots as Normal, just slower, so it is comfortable with the arrow keys.
 */
export const LEVELS: Readonly<
  Record<
    Level,
    { miss: number; err: number; react: number; spread: number; aim: number; pace: number }
  >
> = {
  easy: { miss: 0.2, err: 0.22, react: 0.32, spread: 0.55, aim: 0.2, pace: 0.6 },
  normal: { miss: 0.2, err: 0.22, react: 0.32, spread: 0.55, aim: 0.25, pace: 1 },
  hard: { miss: 0.08, err: 0.12, react: 0.2, spread: 0.32, aim: 0.75, pace: 1 },
  extra: { miss: 0.03, err: 0.05, react: 0.1, spread: 0.18, aim: 0.95, pace: 1 },
}

/** The levels two people can pick. The computer match adds Extra hard on top. */
export const MATCH_LEVELS = ['easy', 'normal', 'hard'] as const
export type MatchLevel = (typeof MATCH_LEVELS)[number]
/** What the table starts on for two players: gentle, so a first game is fun for both. */
export const DEFAULT_LEVEL: MatchLevel = 'easy'

/**
 * How a match feels, per level. `pace` is ball time per real second: the ball flies the same paths,
 * just slower, while players, bats and swings keep real time, so there is more time to get there
 * (hitting softer instead would make every shot a high loop). `rallyStep` is how much faster each
 * touch of a rally drives the ball (m/s), up to `rallyCap` touches. `reach` is how far from the
 * bat's centre a ball can still be met, `zone` widens the depth and height where it can be met,
 * `window` is how long a swing can meet the ball, `padSpeed` is how fast the server's bat follows
 * its player. Hard is the feel the table had before levels existed.
 */
export interface Feel {
  pace: number
  rallyStep: number
  rallyCap: number
  reach: number
  zone: number
  window: number
  padSpeed: number
}
export const FEEL: Readonly<Record<MatchLevel, Feel>> = {
  easy: {
    pace: 0.7,
    rallyStep: 0.04,
    rallyCap: 6,
    reach: 0.55,
    zone: 0.2,
    window: 0.38,
    padSpeed: 18,
  },
  normal: {
    pace: 0.85,
    rallyStep: 0.08,
    rallyCap: 9,
    reach: 0.48,
    zone: 0.1,
    window: 0.36,
    padSpeed: 16,
  },
  hard: {
    pace: 1,
    rallyStep: 0.12,
    rallyCap: 12,
    reach: REACH,
    zone: 0,
    window: SWING_S,
    padSpeed: PADDLE_SPEED,
  },
}
/** A match against the computer keeps the feel it always had: Hard's, at the pace of its level. */
const BOT_FEEL: Readonly<Record<Level, Feel>> = Object.fromEntries(
  (Object.keys(LEVELS) as Level[]).map(l => [l, { ...FEEL.hard, pace: LEVELS[l].pace }])
) as Record<Level, Feel>

const feelOf = (m: Match): Feel => (m.bot ? BOT_FEEL[m.bot.level] : FEEL[m.level])
const paceOf = (m: Match): number => feelOf(m).pace

/** The level the table is on, as players see it: the computer's when playing it, else the pick. */
export const levelOf = (m: Match): Level => (m.bot ? m.bot.level : m.level)

interface Bot {
  seat: Seat
  level: Level
  planFor: number // the rally touch count the current plan is for
  planAt: number // when it has "read" the incoming ball
  plan: { y: number; depth: number; skip: boolean; swung: boolean } | null
  serveAt: number
}

const sideSign = (s: Seat): -1 | 1 => (s === 0 ? -1 : 1)
const other = (s: Seat): Seat => (s === 0 ? 1 : 0)
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))

const newPaddle = (): Paddle => ({
  y: 0,
  z: PADDLE_REST_Z,
  target: null,
  dir: 0,
  swingAt: null,
  nextSwing: 0,
  lookBack: false,
  claimY: null,
})

const restBall = (): Ball => ({ x: 0, y: 0, z: 0.35, vx: 0, vy: 0, vz: 0, spin: 0 })

const fresh = (): Pick<
  Match,
  | 'pad'
  | 'ball'
  | 'score'
  | 'server'
  | 'mode'
  | 'hitter'
  | 'isServe'
  | 'ownBounce'
  | 'bounces'
  | 'netTouched'
  | 'hits'
  | 'pendingWin'
  | 'timer'
  | 'winner'
  | 'acc'
  | 'past'
> => ({
  pad: [newPaddle(), newPaddle()],
  ball: restBall(),
  score: [0, 0],
  server: 0,
  mode: 'idle',
  hitter: 0,
  isServe: false,
  ownBounce: false,
  bounces: 0,
  netTouched: false,
  hits: 0,
  pendingWin: null,
  timer: 0,
  winner: null,
  acc: 0,
  past: [],
})

export const createMatch = (): Match => ({
  bot: null,
  level: DEFAULT_LEVEL,
  to: DEFAULT_LENGTH,
  phase: 'waiting',
  seats: [null, null],
  ready: [false, false],
  names: ['', ''],
  firstServer: 1, // flipped to 0 when the first match starts
  clock: 0,
  notice: '',
  seq: 0,
  events: [],
  ...fresh(),
})

/** The clock needs to run (countdown, rally or win screen). The lobby only changes on messages. */
export const isActive = (m: Match): boolean => m.phase !== 'waiting'

export const seatOf = (m: Match, id: number): Seat | null =>
  m.seats[0] === id ? 0 : m.seats[1] === id ? 1 : null

const emit = (m: Match, e: Omit<TableTennisEvent, 'n' | 't'>): void => {
  m.events.push({ ...e, n: ++m.seq, t: r3(m.clock) })
  if (m.events.length > EVENTS_KEPT) m.events.shift()
}

/** Back to the lobby: seats stay as they are, scores and every Ready are cleared. */
const resetToWaiting = (m: Match, notice: string): void => {
  Object.assign(m, fresh(), { phase: 'waiting' as Phase, notice, ready: [false, false] })
  if (m.bot) m.ready[m.bot.seat] = true // the computer is always ready
}

/** Takes the computer off the table. */
const dropBot = (m: Match): void => {
  if (!m.bot) return
  m.seats[m.bot.seat] = null
  m.names[m.bot.seat] = ''
  m.bot = null
}

/** Who serves at this score: two serves each, then one each from deuce (10-10, or 6-6 in a game to 7). */
export const serverFor = (
  first: Seat,
  score: readonly [number, number],
  to: number = WIN_SCORE
): Seat => {
  const total = score[0] + score[1]
  const deuce = score[0] >= to - 1 && score[1] >= to - 1
  const turn = deuce ? total : Math.floor(total / 2)
  return (turn % 2 === 0 ? first : other(first)) as Seat
}

/** `to` points (11 unless the match is shorter), and two clear. */
export const winnerOf = (score: readonly [number, number], to: number = WIN_SCORE): Seat | null => {
  for (const s of [0, 1] as const) {
    if (score[s] >= to && score[s] - score[other(s)] >= 2) return s
  }
  return null
}

const startCountdown = (m: Match): void => {
  const first = other(m.firstServer)
  Object.assign(m, fresh(), {
    phase: 'countdown' as Phase,
    notice: '',
    timer: COUNTDOWN_S,
    ready: [false, false],
    firstServer: first,
    server: first,
  })
}

/** Takes the near seat first, then the far one. Returns the seat, or null when the table is full. */
export const seat = (m: Match, id: number, name: string): Seat | null => {
  if (id === COMPUTER_ID) return null
  const already = seatOf(m, id)
  if (already !== null) return already
  const free = m.seats[0] === null ? 0 : m.seats[1] === null ? 1 : null
  if (free === null && m.bot) {
    // A person always beats the computer to a seat: its match ends and they take its paddle.
    const b = m.bot.seat
    m.level = m.bot.level === 'extra' ? 'hard' : (m.bot.level as MatchLevel)
    dropBot(m)
    m.seats[b] = id
    m.names[b] = name
    resetToWaiting(m, `${name} joined, so the computer match ended`)
    return b
  }
  if (free === null) return null
  m.seats[free] = id
  m.names[free] = name
  m.ready[free] = false
  m.notice = ''
  return free
}

/** Frees the seat and clears that player's Ready. A match in progress ends; the other player is told. */
export const unseat = (m: Match, id: number): boolean => {
  const s = seatOf(m, id)
  if (s === null) return false
  dropBot(m) // the computer only plays someone who is there
  const hadOpponent = m.seats[other(s)] !== null
  m.seats[s] = null
  m.names[s] = ''
  const phase = m.phase
  resetToWaiting(m, hadOpponent && phase !== 'waiting' ? 'Opponent left' : '')
  if (!hadOpponent) {
    m.level = DEFAULT_LEVEL // an empty table starts gentle again
    m.to = DEFAULT_LENGTH // and short
  }
  return true
}

/**
 * Picks the two-player level. Only a seated player, only in the lobby or on the win screen (never
 * mid-match), and not while playing the computer (its level is the computer's). The last pick before
 * both press Ready is the one played, and a change asks the other player to press Ready again so
 * nobody is surprised by a level they did not see.
 */
export const setLevel = (m: Match, id: number, level: unknown): boolean => {
  if (typeof level !== 'string' || !Object.hasOwn(FEEL, level)) return false
  const s = seatOf(m, id)
  if (s === null || m.bot || (m.phase !== 'waiting' && m.phase !== 'over')) return false
  if (m.level === level) return true
  m.level = level as MatchLevel
  m.ready[other(s)] = false
  m.notice = `${m.names[s]} chose ${level[0].toUpperCase()}${level.slice(1)}`
  return true
}

/**
 * Picks the match length (7 or 11), like the level: a seated player, in the lobby or on the win
 * screen only. Against the computer it applies at once; against a person the other player has to
 * press Ready again, so nobody starts a longer match than they agreed to.
 */
export const setLength = (m: Match, id: number, to: unknown): boolean => {
  if (!MATCH_LENGTHS.includes(to as MatchLength)) return false
  const s = seatOf(m, id)
  if (s === null || (m.phase !== 'waiting' && m.phase !== 'over')) return false
  if (m.to === to) return true
  m.to = to as MatchLength
  if (!m.bot) m.ready[other(s)] = false
  m.notice = `${m.names[s]} chose first to ${m.to}`
  return true
}

/**
 * Play vs computer: seats the player (if they are not yet) and the computer in the other seat, and
 * starts at once. Only when that other seat is free or already the computer's, so it never takes a
 * seat from a person, and only in the lobby or on the win screen.
 */
export const vsComputer = (
  m: Match,
  id: number,
  name: string,
  level: unknown,
  to?: unknown
): boolean => {
  if (id === COMPUTER_ID || typeof level !== 'string' || !Object.hasOwn(LEVELS, level)) return false
  if (m.phase !== 'waiting' && m.phase !== 'over') return false
  let s = seatOf(m, id)
  if (s === null) {
    if (m.bot) return false // someone else is playing the computer: Join replaces it instead
    s = m.seats[0] === null ? 0 : m.seats[1] === null ? 1 : null
    if (s === null) return false
  }
  const b = other(s)
  if (m.seats[b] !== null && m.seats[b] !== COMPUTER_ID) return false
  m.seats[s] = id
  m.names[s] = name
  m.seats[b] = COMPUTER_ID
  m.names[b] = COMPUTER_NAME
  m.bot = { seat: b, level: level as Level, planFor: -1, planAt: 0, plan: null, serveAt: 0 }
  if (MATCH_LENGTHS.includes(to as MatchLength)) m.to = to as MatchLength
  startCountdown(m)
  return true
}

/**
 * Ready (or Rematch after a win). Only a seated player can press it, only in the lobby or on the
 * win screen, and the countdown starts only once both seats are taken and both pressed it.
 */
export const ready = (m: Match, id: number): boolean => {
  const s = seatOf(m, id)
  if (s === null || (m.phase !== 'waiting' && m.phase !== 'over')) return false
  m.ready[s] = true
  if (m.bot) m.ready[m.bot.seat] = true
  m.notice = ''
  if (m.seats[0] !== null && m.seats[1] !== null && m.ready[0] && m.ready[1]) startCountdown(m)
  return true
}

/**
 * Paddle input from a seated player: `y` is where the pointer wants the paddle (metres across the
 * table), `dir` is keyboard movement, `swing` starts a swing and `at` is the match time the player
 * was looking at when they swung. Anything else is ignored.
 */
export const setInput = (m: Match, id: number, msg: Record<string, unknown>): void => {
  const s = seatOf(m, id)
  if (s === null) return
  const p = m.pad[s]
  const { y, dir, swing, at, py } = msg
  if (typeof y === 'number' && Number.isFinite(y)) {
    p.target = clamp(y, -PADDLE_RANGE, PADDLE_RANGE)
    p.dir = 0
  }
  if (dir === -1 || dir === 0 || dir === 1) {
    p.dir = dir
    if (dir !== 0) p.target = null
  }
  if (swing === true || swing === 1) startSwing(m, s, at, py)
}

/** How far the bat on a player's own screen may be from the server's copy and still count. */
export const CLAIM_TOLERANCE = 0.35

const startSwing = (m: Match, s: Seat, at?: unknown, py?: unknown): void => {
  if (m.phase !== 'playing' && m.phase !== 'countdown') return
  const p = m.pad[s]
  if (m.clock < p.nextSwing) return // no spamming: a swing has to finish first
  const rewind =
    typeof at === 'number' && Number.isFinite(at) ? clamp(m.clock - at, 0, MAX_REWIND_S) : 0
  // A serve always starts now: the ball is in the hand, there is nothing to catch up on.
  const back = m.mode === 'serve' && m.server === s ? 0 : rewind
  p.swingAt = m.clock - back
  p.lookBack = back > 0
  // The bat follows the mouse 1:1 on the player's screen; the server's copy trails by the network
  // delay. Take the player's word for where it was, within a small tolerance.
  p.claimY =
    typeof py === 'number' && Number.isFinite(py) && Math.abs(py - p.y) <= CLAIM_TOLERANCE
      ? clamp(py, -PADDLE_RANGE, PADDLE_RANGE)
      : null
  if (p.claimY !== null) p.y = p.claimY
  p.nextSwing = m.clock + SWING_COOLDOWN_S
  m.events.push({ k: 'swing', s, n: ++m.seq, t: r3(p.swingAt) })
  if (m.events.length > EVENTS_KEPT) m.events.shift()
}

// ---- flight ------------------------------------------------------------------------------------

const integrate = (b: Ball, h: number): void => {
  const sp = Math.hypot(b.vx, b.vy, b.vz)
  b.vx -= DRAG * sp * b.vx * h
  b.vy -= DRAG * sp * b.vy * h
  b.vz -= (DRAG * sp * b.vz + GRAVITY + SPIN_ACC * b.spin) * h
  b.x += b.vx * h
  b.y += b.vy * h
  b.z += b.vz * h
}

const tableBounce = (b: Ball): void => {
  b.z = BALL_R
  b.vz = -b.vz * TABLE_E
  const k = 0.93 + 0.08 * b.spin // topspin kicks on, backspin checks up
  b.vx *= k
  b.vy *= k
  b.spin *= 0.55
}

const onTable = (b: Ball): boolean => Math.abs(b.x) <= HALF_L && Math.abs(b.y) <= HALF_W

interface Landing {
  dist: number // horizontal distance from the start to where it lands on the table plane
  netZ: number | null // height as it crosses the net line, null if it never does
  ball: Ball
}

/** Flies a copy of the ball until it comes down to the table surface plane. */
const land = (b0: Ball, maxS = 2.5): Landing | null => {
  const b = { ...b0 }
  let netZ: number | null = null
  let rose = b.z > BALL_R
  for (let t = 0; t < maxS; t += SUB_S) {
    const px = b.x
    integrate(b, SUB_S)
    if (netZ === null && Math.sign(px) !== Math.sign(b.x) && px !== 0) netZ = b.z
    if (b.z > BALL_R) rose = true
    if (rose && b.z <= BALL_R && b.vz < 0) {
      return { dist: Math.hypot(b.x - b0.x, b.y - b0.y), netZ, ball: b }
    }
  }
  return null
}

/** Finds the upward speed that makes a ball hit at `vh` along `dir` come down `dist` away. */
const solveVz = (
  p: Ball,
  dir: [number, number],
  vh: number,
  spin: number,
  dist: number
): { vz: number; landing: Landing | null } => {
  let lo = -7
  let hi = 7
  let best: { vz: number; landing: Landing | null } = { vz: 0, landing: null }
  for (let i = 0; i < 22; i++) {
    const vz = (lo + hi) / 2
    const l = land({ ...p, vx: dir[0] * vh, vy: dir[1] * vh, vz, spin })
    best = { vz, landing: l }
    if (!l || l.dist < dist) lo = vz
    else hi = vz
  }
  return best
}

const NET_CLEAR = NET_H + BALL_R + 0.015

/**
 * Sends the ball from `p` towards (tx, ty) on the table at about `vh` m/s, looping it slower if
 * the straight shot would not clear the net. Returns the velocity actually used.
 */
export const aimShot = (
  p: Ball,
  tx: number,
  ty: number,
  vh: number,
  spin: number
): { vx: number; vy: number; vz: number } => {
  const dx = tx - p.x
  const dy = ty - p.y
  const dist = Math.hypot(dx, dy) || 1
  const dir: [number, number] = [dx / dist, dy / dist]
  let speed = vh
  let shot = solveVz(p, dir, speed, spin, dist)
  for (let i = 0; i < 8; i++) {
    const nz = shot.landing?.netZ
    if (nz === null || nz === undefined || nz >= NET_CLEAR) break
    speed *= 0.86 // slower and higher until it clears
    shot = solveVz(p, dir, speed, spin, dist)
  }
  return { vx: dir[0] * speed, vy: dir[1] * speed, vz: shot.vz }
}

// ---- serve ---------------------------------------------------------------------------------------

const heldBall = (m: Match): Ball => {
  const s = m.server
  const p = m.pad[s]
  return {
    x: sideSign(s) * (HALF_L + 0.14),
    y: clamp(p.y, -HALF_W + 0.06, HALF_W - 0.06),
    z: 0.2,
    vx: 0,
    vy: 0,
    vz: 0,
    spin: 0,
  }
}

/**
 * A legal serve: first bounce on the server's own half, then over the net onto the receiver's.
 * Tries a few speeds and keeps the one that lands nearest the aimed spot and clears the net.
 */
const serveShot = (m: Match, rand: () => number): void => {
  const s = m.server
  const sg = sideSign(s)
  const start = heldBall(m)
  // Aim across from where the server stands, a little randomised so serves vary.
  const ty = clamp(-start.y * 0.5 + (rand() - 0.5) * 0.5, -HALF_W + 0.18, HALF_W - 0.18)
  const tx = -sg * (HALF_L - 0.3 - rand() * 0.35)
  const dx = tx - start.x
  const dy = ty - start.y
  const total = Math.hypot(dx, dy)
  const dir: [number, number] = [dx / total, dy / total]
  const firstDist = Math.abs(start.x - sg * (HALF_L - 0.42)) / Math.abs(dir[0])
  const spin = 0.25
  let best: { score: number; v: [number, number, number] } | null = null
  for (let vh = 3; vh <= 7.4 + 1e-9; vh += 0.4) {
    const { vz, landing } = solveVz(start, dir, vh, spin, firstDist)
    if (!landing) continue
    const after = { ...landing.ball }
    tableBounce(after)
    const second = land(after)
    if (!second || second.netZ === null || second.netZ < NET_CLEAR) continue
    const endX = after.x + dir[0] * second.dist
    if (endX * sg > 0 || Math.abs(endX) > HALF_L - 0.05) continue // must land on the receiver's half
    const score = Math.abs(endX - tx)
    if (!best || score < best.score) best = { score, v: [dir[0] * vh, dir[1] * vh, vz] }
  }
  const v = best?.v ?? [dir[0] * 4.5, dir[1] * 4.5, -1.2]
  m.ball = { ...start, vx: v[0], vy: v[1], vz: v[2], spin }
  m.mode = 'live'
  m.hitter = s
  m.isServe = true
  m.ownBounce = false
  m.bounces = 0
  m.netTouched = false
  m.hits = 1
  m.timer = 0
  emit(m, { k: 'serve', s, p: pos(m.ball), v: vel(m.ball, paceOf(m)) })
}

const toServe = (m: Match): void => {
  m.mode = 'serve'
  m.server = serverFor(m.firstServer, m.score, m.to)
  m.timer = SERVE_AUTO_S
  m.hits = 0
  m.netTouched = false
  m.ball = heldBall(m)
  m.pad[m.server].swingAt = null
  // Every serve is a new ball for the computer: the touch count restarts at each serve, so an old
  // plan (already swung, or a planned whiff) must never be reused on the next one.
  if (m.bot) Object.assign(m.bot, { plan: null, planFor: -1, serveAt: 0 })
}

// ---- rally ---------------------------------------------------------------------------------------

const point = (m: Match, scorer: Seat, why: PointReason): void => {
  m.score[scorer]++
  emit(m, { k: 'point', s: scorer, why, p: pos(m.ball) })
  m.mode = 'dead'
  m.timer = POINT_PAUSE_S
  m.pendingWin = winnerOf(m.score, m.to)
}

/** The return: contact depth sets pace and spin, where the ball meets the blade sets the angle. */
const hitBall = (m: Match, s: Seat, rand: () => number, seen?: Past): void => {
  const b = m.ball
  const sg = sideSign(s)
  // With lag compensation the contact is judged where the player saw it; the ball leaves from here.
  const c = seen ?? { x: b.x, y: b.y, pad: [m.pad[0].y, m.pad[1].y] }
  const depth = c.x * sg // distance behind the net on this player's side
  const early = clamp((SWEET_DEPTH - depth) / 0.7, -1, 1) // + met early, - met late
  const late = Math.max(0, -early)
  const q = 1 - Math.abs(early) // contact quality
  const off = clamp((c.y - c.pad[s]) / REACH, -1, 1)
  const wild = 0.04 + 0.3 * (1 - q) ** 2 + 0.12 * Math.max(0, Math.abs(off) - 0.8)
  const ty = clamp(off * (HALF_W - 0.1), -HALF_W + 0.06, HALF_W - 0.06) + (rand() - 0.5) * 2 * wild
  // Depth on the far half: clean contact goes deep, rushing it (met early) can go long, late is short.
  const reach = 0.45 + 0.75 * q - 0.2 * late + 0.35 * Math.max(0, early)
  const tx = -sg * Math.max(0.15, reach + (rand() - 0.5) * 2 * wild)
  const f = feelOf(m)
  const vh =
    (4.7 + 2.4 * q + f.rallyStep * Math.min(m.hits, f.rallyCap)) *
    (1 + 0.12 * Math.max(0, early)) *
    (1 - 0.3 * late)
  const spin = clamp(0.3 + 0.6 * q - 0.9 * late, -0.6, 1)
  const start: Ball = { ...b, z: Math.max(b.z, BALL_R + 0.01) }
  const v = aimShot({ ...start, spin }, tx, ty, vh, spin)
  m.ball = { ...start, ...v, spin }
  m.hitter = s
  m.isServe = false
  m.bounces = 0
  m.netTouched = false
  m.hits++
  emit(m, { k: 'hit', s, q: r3(q), p: pos(m.ball), v: vel(m.ball, paceOf(m)) })
}

/** Could seat `s` meet this ball? On their side, coming at them, bounced once, in reach. */
const reachable = (s: Seat, b: Past, f: Feel): boolean => {
  if (!b.live || b.hitter === s || b.bounces < 1) return false
  const depth = b.x * sideSign(s)
  return (
    depth >= ZONE_NEAR - f.zone &&
    depth <= ZONE_FAR + f.zone &&
    b.z >= ZONE_LOW - f.zone &&
    b.z <= ZONE_HIGH + f.zone &&
    Math.abs(b.y - b.pad[s]) <= f.reach
  )
}

const now = (m: Match): Past => ({
  t: m.clock,
  x: m.ball.x,
  y: m.ball.y,
  z: m.ball.z,
  bounces: m.bounces,
  hitter: m.hitter,
  live: m.mode === 'live',
  pad: [m.pad[0].y, m.pad[1].y],
})

const swinging = (m: Match, s: Seat): boolean => {
  const at = m.pad[s].swingAt
  return at !== null && m.clock - at <= feelOf(m).window
}

/** Where a ball now in flight will be sideways when it reaches `depth` behind the net on seat `s`'s side. */
const predictY = (m: Match, s: Seat, depth: number): number | null => {
  const b = { ...m.ball }
  const sg = sideSign(s)
  let bounced = m.bounces >= 1
  for (let t = 0; t < 2.5; t += SUB_S) {
    integrate(b, SUB_S)
    if (b.z <= BALL_R && b.vz < 0 && onTable(b)) {
      tableBounce(b)
      if (b.x * sg > 0) bounced = true
    }
    if (bounced && b.x * sg >= depth) return b.y
    if (b.z < FLOOR_Z) return null
  }
  return null
}

/**
 * The computer's turn to think, every substep. It serves after a short pause, reads each incoming
 * ball after its reaction time, moves to meet it (with some misjudgement), picks a contact point and
 * an angle, and now and then whiffs, all scaled by level.
 */
const botThink = (m: Match, rand: () => number): void => {
  const bot = m.bot
  if (!bot || m.phase !== 'playing') return
  const s = bot.seat
  const L = LEVELS[bot.level]
  const p = m.pad[s]
  if (m.mode === 'serve') {
    if (m.server !== s) {
      p.target = 0
      return
    }
    if (!bot.serveAt) bot.serveAt = m.clock + 0.7 + rand() * 0.9
    if (m.clock >= bot.serveAt) {
      bot.serveAt = 0
      p.target = (rand() - 0.5) * 0.6
      startSwing(m, s)
    }
    return
  }
  bot.serveAt = 0
  if (m.mode !== 'live') return
  if (m.hitter === s) {
    p.target = clamp(p.y * 0.4, -0.3, 0.3) // back towards the middle after a shot
    return
  }
  if (bot.planFor !== m.hits) {
    bot.planFor = m.hits
    bot.planAt = m.clock + L.react
    bot.plan = null
  }
  if (!bot.plan && m.clock >= bot.planAt) {
    const depth = clamp(
      SWEET_DEPTH + (rand() - 0.5) * 2 * L.spread,
      ZONE_NEAR + 0.1,
      ZONE_FAR - 0.3
    )
    const y = predictY(m, s, depth)
    if (y === null) bot.plan = { y: 0, depth, skip: true, swung: false }
    else {
      const angle = (rand() - 0.5) * 2 * L.aim // where on the blade it means to meet the ball
      bot.plan = {
        y: y - angle * REACH * 0.8 + (rand() - 0.5) * 2 * L.err,
        depth,
        skip: rand() < L.miss,
        swung: false,
      }
    }
  }
  const plan = bot.plan
  if (!plan) return
  p.target = clamp(plan.y, -PADDLE_RANGE, PADDLE_RANGE)
  p.dir = 0
  if (!plan.skip && !plan.swung && m.bounces >= 1 && m.ball.x * sideSign(s) >= plan.depth - 0.05) {
    plan.swung = true
    startSwing(m, s)
  }
}

const movePaddles = (m: Match, h: number): void => {
  for (const s of [0, 1] as const) {
    const p = m.pad[s]
    if (p.dir !== 0) p.y += p.dir * KEY_SPEED * h
    else if (p.target !== null) {
      const step = feelOf(m).padSpeed * h
      p.y += clamp(p.target - p.y, -step, step)
    }
    p.y = clamp(p.y, -PADDLE_RANGE, PADDLE_RANGE)
    // The blade rises and drops to meet the ball when it is coming; otherwise back to rest.
    const b = m.ball
    const coming = m.mode === 'live' && m.hitter !== s && b.x * sideSign(s) > -0.4
    const want = coming
      ? clamp(b.z, ZONE_LOW + 0.05, 0.9)
      : m.mode === 'serve'
        ? 0.12
        : PADDLE_REST_Z
    p.z += clamp(want - p.z, -3 * h, 3 * h)
  }
}

/** One physics substep of a live or dead ball. */
const flight = (m: Match): void => {
  const b = m.ball
  const px = b.x
  const pz = b.z
  const k = paceOf(m)
  integrate(b, SUB_S * k)
  const live = m.mode === 'live'
  // Net: crossing the centre line below the tape, between the posts.
  if (
    Math.sign(px) !== Math.sign(b.x) &&
    px !== 0 &&
    Math.min(pz, b.z) < NET_H + BALL_R &&
    Math.abs(b.y) <= HALF_W + NET_OVERHANG &&
    !m.netTouched
  ) {
    const vi = vel(b, k)
    b.x = Math.sign(px) * 0.012
    b.vx = -b.vx * 0.12
    b.vy *= 0.4
    b.vz = Math.min(b.vz, 0) * 0.3
    b.spin = 0
    m.netTouched = true
    emit(m, { k: 'net', p: pos(b), v: vel(b, k), vi })
    return
  }
  // Table
  if (b.z <= BALL_R && b.vz < 0 && onTable(b) && pz >= BALL_R - 0.05) {
    const vi = vel(b, k)
    tableBounce(b)
    emit(m, { k: 'bounce', p: pos(b), v: vel(b, k), vi })
    if (!live) return
    const side: Seat = b.x < 0 ? 0 : 1
    const h = m.hitter
    if (m.isServe && !m.ownBounce) {
      if (side === h) m.ownBounce = true
      else point(m, other(h), 'serve')
    } else if (side === h) point(m, other(h), m.netTouched ? 'net' : 'side')
    else if (++m.bounces >= 2) point(m, h, 'double')
    return
  }
  // Floor, or gone far away
  const gone = Math.abs(b.x) > HALF_L + 4 || Math.abs(b.y) > 4
  if (b.z <= FLOOR_Z + BALL_R && b.vz < 0) {
    const vi = vel(b, k)
    b.z = FLOOR_Z + BALL_R
    b.vz = -b.vz * FLOOR_E
    b.vx *= 0.8
    b.vy *= 0.8
    if (live || Math.abs(vi[2]) > 0.8) emit(m, { k: 'floor', p: pos(b), v: vel(b, k), vi })
  }
  if (live && (b.z <= FLOOR_Z + BALL_R + 0.001 || gone)) {
    const h = m.hitter
    if (m.bounces >= 1) point(m, h, 'miss')
    else point(m, other(h), m.netTouched ? 'net' : m.isServe && !m.ownBounce ? 'serve' : 'out')
  }
  if (gone) Object.assign(b, { vx: 0, vy: 0, vz: 0 })
}

const substep = (m: Match, rand: () => number): void => {
  m.clock += SUB_S
  movePaddles(m, SUB_S)
  if (m.phase === 'countdown') {
    m.timer -= SUB_S
    if (m.timer <= 0) {
      m.phase = 'playing'
      toServe(m)
    }
    return
  }
  if (m.phase !== 'playing') return
  botThink(m, rand)
  for (const s of [0, 1] as const) {
    const at = m.pad[s].swingAt
    if (at !== null && m.clock - at > feelOf(m).window) m.pad[s].swingAt = null
  }
  if (m.mode === 'serve') {
    m.ball = heldBall(m)
    m.ball.z += Math.sin(m.clock * 4) * 0.015 // a little bounce in the hand
    const at = m.pad[m.server].swingAt
    if (at !== null && m.clock - at >= SERVE_CONTACT_S) serveShot(m, rand)
    else if ((m.timer -= SUB_S) <= 0) {
      // Nobody stalls a match: the serve goes on its own.
      const p = m.pad[m.server]
      p.swingAt = m.clock - SERVE_CONTACT_S
      p.nextSwing = m.clock + SWING_COOLDOWN_S
      emit(m, { k: 'swing', s: m.server })
      serveShot(m, rand)
    }
    return
  }
  if (m.mode === 'live') {
    const cur = now(m)
    const f = feelOf(m)
    for (const s of [0, 1] as const) {
      if (!swinging(m, s)) continue
      const p = m.pad[s]
      // A swing that started in the past: was the ball in reach at any moment since then?
      const claim = (q: Past): Past =>
        p.claimY === null ? q : { ...q, pad: s === 0 ? [p.claimY, q.pad[1]] : [q.pad[0], p.claimY] }
      const seen = p.lookBack
        ? m.past.find(q => q.t >= (p.swingAt as number) && reachable(s, claim(q), f))
        : undefined
      p.lookBack = false
      if (seen) {
        seen.pad = claim(seen).pad
        // Lag-compensated hit: the ball leaves the bat where and when the player met it, then flies
        // on to now. Every screen then sees the bat meet the ball instead of the ball passing it.
        const nowClock = m.clock
        const steps = Math.max(0, Math.round((nowClock - seen.t) / SUB_S) - 1)
        m.clock = seen.t
        Object.assign(m.ball, { x: seen.x, y: seen.y, z: seen.z })
        hitBall(m, s, rand, seen)
        for (let i = 0; i < steps && m.mode === 'live'; i++) {
          m.clock += SUB_S
          flight(m)
        }
        m.clock = nowClock
        m.past = []
        break
      }
      if (reachable(s, cur, f)) {
        hitBall(m, s, rand)
        break
      }
    }
  }
  flight(m)
  m.past.push(now(m))
  while (m.past.length && m.past[0].t < m.clock - MAX_REWIND_S - SUB_S) m.past.shift()
  if (m.mode === 'dead' && (m.timer -= SUB_S) <= 0) {
    if (m.pendingWin !== null) {
      m.phase = 'over'
      m.winner = m.pendingWin
      m.pendingWin = null
      m.mode = 'idle'
      m.timer = OVER_S
      emit(m, { k: 'win', s: m.winner })
    } else toServe(m)
  }
}

/** Advances the match by dt seconds. `rand` is injectable so tests are deterministic. */
export const step = (m: Match, dt: number, rand: () => number = Math.random): void => {
  if (m.phase === 'waiting') return
  if (m.phase === 'over') {
    m.clock += dt
    m.timer -= dt
    if (m.timer <= 0) resetToWaiting(m, '') // nobody opted in to a rematch: back to the lobby
    return
  }
  m.acc += Math.max(0, Math.min(dt, 0.25))
  while (m.acc >= SUB_S && (m.phase === 'playing' || m.phase === 'countdown')) {
    m.acc -= SUB_S
    substep(m, rand)
  }
}

// ---- snapshot ------------------------------------------------------------------------------------

const r3 = (n: number): number => Math.round(n * 1000) / 1000
const pos = (b: Ball): [number, number, number] => [r3(b.x), r3(b.y), r3(b.z)]
/** Velocity as seen in real time (a slow-motion ball moves slower on screen than in its own time). */
const vel = (b: Ball, k = 1): [number, number, number] => [r3(b.vx * k), r3(b.vy * k), r3(b.vz * k)]

/** What goes to the people watching the table. Ids and display names only; no tokens. */
export const snapshot = (m: Match): TableTennisState => ({
  phase: m.phase,
  seats: [m.seats[0], m.seats[1]],
  ready: [m.ready[0], m.ready[1]],
  names: [m.names[0], m.names[1]],
  score: [m.score[0], m.score[1]],
  winner: m.winner,
  timer: Math.max(0, Math.ceil(m.timer * 10) / 10),
  notice: m.notice,
  server: m.server,
  mode: m.mode,
  t: r3(m.clock),
  ball: [...pos(m.ball), ...vel(m.ball, paceOf(m))] as TableTennisState['ball'],
  pad: [0, 1].map(s => {
    const p = m.pad[s as Seat]
    return [r3(p.y), r3(p.z), p.swingAt === null ? -1 : r3(m.clock - p.swingAt)]
  }) as TableTennisState['pad'],
  hits: m.hits,
  ev: m.events.slice(),
  cpu: m.bot ? { seat: m.bot.seat, level: m.bot.level } : null,
  level: levelOf(m),
  to: m.to,
})

export const tableTennisGame: GameModule<Match> = {
  create: createMatch,
  seat,
  unseat,
  ready,
  vsComputer,
  setLevel,
  setLength,
  input: setInput,
  step: (m, dt) => step(m, dt),
  active: isActive,
  snapshot,
}
