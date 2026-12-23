// Click-a-table games. A map object type (`pingpong` now, `foosball` later) maps to a game module
// here on the server and to a panel on the client (public/games.js). The seat, spectator, Ready
// and cleanup rules are shared and live in office.ts, so a new game only supplies its own rules.
import { raceGame } from '@/lib/games/race'
import { tableTennisGame } from '@/lib/games/tabletennis'
import type { GameState } from '@/types'

export interface GameModule<S> {
  create(): S
  /** Explicit Join only: returns the seat index, or null when the table is full. */
  seat(s: S, id: number, name: string): number | null
  /** Frees the seat and clears that player's Ready; ends a running match for the opponent. */
  unseat(s: S, id: number): boolean
  /** Ready / Rematch. False when the press is not allowed right now. */
  ready(s: S, id: number): boolean
  /** Seated player's controls (aim, swing). Unknown fields are ignored. */
  /** Optional: play the computer in the free seat. Never takes a seat from a person. */
  vsComputer?(s: S, id: number, name: string, level: unknown, to?: unknown): boolean
  /** Optional: pick the two-player difficulty before the match. False when refused. */
  setLevel?(s: S, id: number, level: unknown): boolean
  /** Optional: pick how long the match is (first to N) before it starts. False when refused. */
  setLength?(s: S, id: number, to: unknown): boolean
  input(s: S, id: number, msg: Record<string, unknown>): void
  step(s: S, dt: number): void
  /** True while the tick has to run (countdown, rally, win screen). */
  active(s: S): boolean
  snapshot(s: S): GameState
  /** Optional: who shows as playing over the table on the map. Default: both table tennis seats. */
  status?(s: S): {
    playing: boolean
    names: string[] | null
    voice?: boolean
    ids?: number[] | null
  }
  /** False: players are not held at the table during a match (table tennis holds them at its ends). */
  hold?: boolean
}

export const GAMES: Readonly<Record<string, GameModule<never> | undefined>> = {
  pingpong: tableTennisGame as unknown as GameModule<never>,
  race: raceGame as unknown as GameModule<never>,
}
