// Timings and limits of the office: calls, phones, reconnects and room chat.

export const GAME_TICK_MS = 33 // ~30 Hz, only while a match is running
export const GAME_OPEN_TILES = 2 // to open a table or take a seat you have to be standing right by it
export const GAME_STAY_TILES = 4 // a watcher keeps the panel while in the room or this close
/** Around a game, people other than the players may talk this many at a time; the rest listen. */
export const GAME_TALKERS = 4
/** Tiles from a table's edge that still count as its crowd (the client's zone OUT distance, 6 for table tennis). */
export const GAME_ZONE_TILES = 6
/** A private office (Office 1, Office 2) belongs to whoever claims its desk. */
export const ROOM_DESK: Readonly<Record<string, string>> = {
  office1: 'f1',
  office2: 'f2',
}
export const RECONNECT_WINDOW = 10 * 60 * 1000
/**
 * How long the last place of someone who left is kept (room, spot, seat). A laptop that slept, a phone
 * that was locked or a night away is no reason to send anyone back to the hall: they return to where they were.
 * Presence and status text only come back within RECONNECT_WINDOW.
 */
export const SPOT_KEEP_MS = 30 * 24 * 60 * 60 * 1000
/** Walk-up call distances, the same as the page's (public/app.js MEET_IN / MEET_OUT). */
export const MEET_IN = 80
export const MEET_OUT = 112
/** How long someone stays beside a phone before it rings (walking past does not ring). */
export const RING_DWELL_MS = 1500
/** A phone at its desk stays in the office this long after the app closes (laptops can still walk over). */
export const PARK_MS = 4 * 60 * 60 * 1000
/**
 * How long someone whose connection dropped stays on the map before they count as gone (45 s; OFFICE_GRACE_MS
 * overrides it). A wifi blip, a laptop waking or a deploy reconnects inside it: same person, same id, no "left" or
 * "joined" for anyone. Only the end of the grace (or signing out) removes them.
 */
export const GRACE_MS = 45 * 1000
export const graceFromEnv = (): number => {
  const raw = process.env.OFFICE_GRACE_MS?.trim()
  const v = Number(raw)
  return raw && Number.isFinite(v) && v >= 0 ? v : GRACE_MS
}
/**
 * A phone with no activity this long (no tap or typing, not in a call, no audio playing) is asked "Still in the
 * office?" (15 minutes; OFFICE_PHONE_IDLE_MS overrides it, 0 turns the check off). Laptops are never asked.
 */
export const PHONE_IDLE_MS = 15 * 60 * 1000
/** How long a phone has to answer "Still in the office?" before it leaves the Office (2 minutes; OFFICE_PHONE_ASK_MS). */
export const PHONE_ASK_MS = 2 * 60 * 1000
export const msFromEnv = (name: string, fallback: number): number => {
  const raw = process.env[name]?.trim()
  const v = Number(raw)
  return raw && Number.isFinite(v) && v >= 0 ? v : fallback
}
/** People online when the server stopped are held again on start if it stopped less than this long ago. */
export const LIVE_MAX_AGE_MS = 2 * 60 * 1000
/** A wave answered (they waved back or are coming over), or a ring from them, lets a phone Go to them for this long. */
export const GO_WINDOW_MS = 2 * 60 * 1000
/** A walk-up ring nobody answers counts as "No answer" for the walker after this long (just past WALKUP_RING_MS). */
export const RING_TIMEOUT_MS = 5 * 60 * 1000 + 2000
/** A walk-up rings a phone until they join or the walker leaves, for at most this long. */
export const WALKUP_RING_MS = 5 * 60 * 1000
/** While a walk-up is unanswered and the phone's Office is closed or in the background, the push alert repeats this often. */
export const PUSH_REPEAT_MS = 12 * 1000
/** "Call" (and a walk-up ring) rings the same phone for the same person at most once in this long. */
export const CALL_GAP_MS = 30 * 1000
export const CHAT_KEEP = 200
/** Longest chat message, in characters (long links must not be cut). */
export const CHAT_MAX = 2000
/** How long a private room keeps its chat after the last person leaves (2 minutes; CHAT_GRACE_MS overrides it). */
export const CHAT_GRACE_MS = 2 * 60 * 1000
export const chatGraceFromEnv = (): number => {
  const raw = process.env.CHAT_GRACE_MS?.trim()
  const v = Number(raw)
  return raw && Number.isFinite(v) && v >= 0 ? v : CHAT_GRACE_MS
}
