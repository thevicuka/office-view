// Test helper: a simple player that follows the ball sideways and swings when it is in reach.
import { HALF_L, setInput, type Match, type Seat } from '@/lib/games/tabletennis'

export const autoplay = (
  m: Match,
  s: Seat,
  opts: { aimOffset?: number; swingDepth?: number; track?: boolean } = {}
): void => {
  const id = m.seats[s]
  if (id === null) return
  const sg = s === 0 ? -1 : 1
  const b = m.ball
  if (m.phase !== 'playing') return
  if (m.mode === 'serve') {
    if (m.server === s) setInput(m, id, { swing: true })
    return
  }
  if (m.mode !== 'live') return
  if (opts.track !== false) setInput(m, id, { y: b.y - (opts.aimOffset ?? 0) })
  const depth = b.x * sg
  if (m.hitter !== s && m.bounces >= 1 && depth > (opts.swingDepth ?? HALF_L - 0.1))
    setInput(m, id, { swing: true })
}
