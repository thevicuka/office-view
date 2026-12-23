// Presence state and the WebSocket protocol: joining, moving, room locks, chat, goals, desk claims,
// waves and the WebRTC signal relay. Message shapes live in src/types (ClientMessage / ServerMessage).
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import type { RawData, WebSocket } from 'ws'
import type { ServerConfig } from '@/config/env'
import type { Accounts } from '@/lib/accounts'
import { createChatFiles, MAX_FILES_PER_MESSAGE, type FileMeta } from '@/lib/chatfiles'
import type { Drive } from '@/lib/drive'
import { GAMES, type GameModule } from '@/lib/games/registry'
import { createRecordings, type Recordings } from '@/lib/recording'
import type { DmKind, Waves } from '@/lib/waves'
import { createMeetings, MEETING_ROOMS, parseMeetingInput, type MeetingEvent } from '@/lib/meetings'
import type { Push, PushMessage } from '@/lib/push'
import type { Mailer, MailMessage } from '@/lib/mail'
import {
  cancelMail,
  inviteMail,
  JOIN_LINE,
  reminderMail,
  scheduledMail,
  updateMail,
  type CalendarLinks,
} from '@/lib/meeting-mail'
import {
  buildIcs,
  checkIcsToken,
  googleCalendarLink,
  icsToken,
  outlookCalendarLink,
  rsvpOf,
  type IcsMethod,
  type IcsPerson,
} from '@/lib/ics'
import { isOwner as isOfficeOwner } from '@/lib/owners'
import { jsonFile, readJson, writeJsonAtomic } from '@/lib/store'
import { ACTIVE_MS, type Mark, type Seen } from '@/lib/activity'
import {
  cleanGuestName,
  createGuestLinks,
  createLimiter,
  GUEST_EMPTY_MS,
  GUESTS_PER_LINK,
  LINKS_PER_ROOM,
  type GuestEndReason,
  type GuestLink,
} from '@/lib/guests'
import type {
  Account,
  Avatar,
  ChatLog,
  ChatMessage,
  GuestLinkInfo,
  GuestPeer,
  IceServer,
  Claims,
  ClientMessage,
  DeskClaim,
  DeskStyles,
  GameState,
  Goal,
  LastSeen,
  LockState,
  Meeting,
  MeetingSeat,
  OfficeMap,
  Player,
  RingKind,
  RoomLock,
  ServerMessage,
  SitDirection,
  TeamMember,
} from '@/types'

import {
  clip,
  cleanAvatar,
  cleanDeskStyle,
  firstName,
  isRecord,
  oneOf,
  parseClientMessage,
  PRESENCES,
  SIT_DIRECTIONS,
} from '@/lib/office-input'
import {
  CALL_GAP_MS,
  CHAT_GRACE_MS,
  CHAT_KEEP,
  CHAT_MAX,
  chatGraceFromEnv,
  GAME_OPEN_TILES,
  GAME_STAY_TILES,
  GAME_TICK_MS,
  GO_WINDOW_MS,
  GRACE_MS,
  graceFromEnv,
  LIVE_MAX_AGE_MS,
  MEET_IN,
  MEET_OUT,
  PARK_MS,
  RECONNECT_WINDOW,
  RING_DWELL_MS,
  PUSH_REPEAT_MS,
  RING_TIMEOUT_MS,
  ROOM_DESK,
  SPOT_KEEP_MS,
  WALKUP_RING_MS,
} from '@/lib/office-limits'
import { accountOid, oidOf, tokenOf, toPublic } from '@/lib/office-ids'

// Kept importable from here, where the rest of the server and the tests have always found them.
export { accountOid, CHAT_GRACE_MS, cleanDeskStyle, GRACE_MS, parseClientMessage }

export type Office = ReturnType<typeof createOffice>

type MapObjectAt = { t: string; x: number; y: number; dir?: unknown }

/** `claimNames`: fixed display names of the .env logins, for desk claims saved before accounts. */
export const createOffice = (
  map: OfficeMap,
  config: ServerConfig,
  accounts: Accounts,
  claimNames: ReadonlyMap<string, string> = new Map(),
  drive?: Drive,
  opts: {
    now?: () => number
    push?: Push
    mail?: Mailer
    waves?: Waves
    /** Overrides GRACE_MS (tests). */
    graceMs?: number
    /** Overrides CHAT_GRACE_MS (tests). */
    chatGraceMs?: number
    /** Where people open the Office (https://host/base), for calendar invites and their links. */
    publicUrl?: string
    /** Signs the .ics links in emails. Unset: a random key, so links in emails end at a restart. */
    calKey?: string
    /** The address a guest link opens (https://meet.example.com/g#token). Unset: guest links are off. */
    guestUrl?: (token: string) => string
    /** Relay (TURN) servers for a guest: credentials for this guest only, ending when its link ends. */
    guestIce?: (tag: string, until: number) => Promise<IceServer[]>
    /** Encrypts the guest links handed to the next process on a restart. Unset: links end at a restart. */
    guestKey?: Buffer | null
  } = {}
) => {
  const publicUrl = (opts.publicUrl ?? 'http://localhost').replace(/\/+$/, '')
  const calKey = opts.calKey || randomBytes(32).toString('hex')
  const now = opts.now ?? Date.now
  const waves = opts.waves
  const push = opts.push
  const mail = opts.mail
  const { tile } = map
  const hallSpot = (map.rooms.find(r => r.id === 'hall') || map.rooms[0]).spot
  const privateRooms = new Set(map.rooms.filter(r => r.private).map(r => r.id))
  const deskIds = new Set(map.objects.filter(o => o.t === 'desk').map(o => o.id))
  // Can someone stand here on today's plan? The same rule as the page (public/world.js): an 18 x 17 feet box on
  // walkable floor, clear of furniture. Saved spots and new arrivals are checked with it, so nobody lands in a wall
  // or a table after the layout changes.
  const plan = map.plan
  const onFloor = (x: number, y: number) =>
    !!plan && plan.walk.some(([a, b, c, d]) => x >= a && x <= c && y >= b && y <= d)
  const freeAt = (x: number, y: number): boolean =>
    !plan ||
    ([-9, 0, 9].every(dx => [-2, 6.5, 15].every(dy => onFloor(x + dx, y + dy))) &&
      !plan.solids.some(
        ([a, b, w, h]) => x + 9 > a && x - 9 < a + w && y + 15 > b && y - 2 < b + h
      ))
  type Seat = { t: string; px?: number; py?: number }
  const seatAt = new Set(
    (map.objects as unknown as Seat[])
      .filter(o => o.t === 'chair' && o.px !== undefined && o.py !== undefined)
      .map(o => Math.floor((o.px as number) / tile) + ',' + Math.floor((o.py as number) / tile))
  )

  const GOALS_FILE = join(config.dataDir, 'goals.json')
  const CLAIMS_FILE = join(config.dataDir, 'claims.json')
  // How moderators have dressed desks (table, monitor, decor). Everyone sees it.
  const DESKS_FILE = join(config.dataDir, 'desk-styles.json')
  // Room chat of every private room (offices, conference, meeting rooms): its last 200 messages last for
  // the meeting only. Once nobody is left in the room for CHAT_GRACE_MS, the chat and its files are cleared.
  // Saved to disk so a restart (every deploy is one) does not wipe a meeting that is still going.
  const CHAT_FILE = join(config.dataDir, 'chat.json')
  // Where everyone was (room spot, seat, presence) and which rooms were locked, so a restart (every
  // deploy is one) puts people back where they were instead of in the hall.
  const POSITIONS_FILE = join(config.dataDir, 'positions.json')
  const LOCKS_FILE = join(config.dataDir, 'locks.json')
  /** Who was online at the last stop, so a restart (every deploy) resumes them instead of a leave and a join. */
  const LIVE_FILE = join(config.dataDir, 'live.json')

  let goals = readJson<Goal[]>(GOALS_FILE, [])
  const claims = readJson<Claims>(CLAIMS_FILE, {})
  const chatLog = readJson<ChatLog>(CHAT_FILE, {})
  const goalsFile = jsonFile(GOALS_FILE, () => goals, 0)
  const claimsFile = jsonFile(CLAIMS_FILE, () => claims, 0)
  const deskStyles: DeskStyles = {}
  Object.entries(readJson<Record<string, unknown>>(DESKS_FILE, {})).forEach(([id, v]) => {
    const st = cleanDeskStyle(v)
    if (st && deskIds.has(id)) deskStyles[id] = st
  })
  const deskStylesFile = jsonFile(DESKS_FILE, () => deskStyles, 0)
  const chatFile = jsonFile(CHAT_FILE, () => chatLog, 500)
  // Files shared in chats (lib/chatfiles.ts). Swept hourly: nothing is kept once its message is gone.
  const chatFiles = createChatFiles(config.dataDir, { now })
  const chatFileIds = (): Set<string> =>
    new Set(Object.values(chatLog).flatMap(log => log.flatMap(m => (m.files ?? []).map(f => f.id))))
  chatFiles.sweep(chatFileIds())
  const sweepFiles = setInterval(() => chatFiles.sweep(chatFileIds()), 60 * 60 * 1000)
  sweepFiles.unref?.()
  /** How long an empty room keeps its chat, so a dropped connection or a quick step out does not lose it. */
  const chatGraceMs = opts.chatGraceMs ?? chatGraceFromEnv()
  /** Private room -> when it was first seen empty while it still had chat. */
  const chatEmptySince = new Map<string, number>()

  const meetings = createMeetings(join(config.dataDir, 'meetings.json'), now)
  // token -> where they were, so a reload or a restart puts them back
  const lastSeen = new Map<string, LastSeen>(
    Object.entries(readJson<Record<string, LastSeen>>(POSITIONS_FILE, {})).filter(
      ([, v]) =>
        isRecord(v) && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.at)
    )
  )
  const identityNames = new WeakMap<Player, string>()
  const accountIds = new WeakMap<Player, number>()
  /** ?as= identities in TEST_MODE share one account, so they must not overwrite its profile. */
  const testPlayers = new WeakSet<Player>()
  /** Last time each person used the Office (moved, typed, clicked, chatted...), for the Activity page. */
  const lastAct = new Map<number, number>()
  const PASSIVE = new Set<string>(['signal', 'vis', 'micinfo', 'mpeople', 'chathist', 'bye'])
  const players = new Map<number, Player>()
  const sockets = new Map<number, WebSocket>()
  /**
   * One account open on a desktop and on its phone at once is one person: the desktop has the avatar
   * (no phone badge) and the phone stays connected for rings, waves, chat and alerts. Player id -> that phone's socket.
   */
  const companions = new Map<number, WebSocket>()
  /** Companion phones in the background: their rings also go out as push alerts. */
  const companionHidden = new Set<number>()
  /** Which person each socket speaks for (a companion phone speaks for its desktop's person). */
  const wsPlayer = new WeakMap<WebSocket, Player>()
  const locks = new Map<string, RoomLock>()
  let nextId = 1
  /** Disconnected people still on the map: player id -> when their grace ends (see GRACE_MS). */
  const inGrace = new Map<number, number>()
  const graceMs = opts.graceMs ?? graceFromEnv()
  /** When each socket opened, for the "ws close ... after" log line. */
  const openedAt = new WeakMap<WebSocket, number>()

  const remember = (p: Player) =>
    !p.guest &&
    lastSeen.set(p.token, {
      x: p.x,
      y: p.y,
      at: Date.now(),
      sit: p.sit || '',
      presence: p.presence,
      status: p.status,
    })
  /** Everyone online is saved as they are right now; entries too old to restore are dropped. */
  const positionsFile = jsonFile(
    POSITIONS_FILE,
    () => {
      players.forEach(remember)
      const cutoff = Date.now() - SPOT_KEEP_MS
      lastSeen.forEach((v, k) => {
        if (v.at < cutoff) lastSeen.delete(k)
      })
      return Object.fromEntries(lastSeen)
    },
    2000
  )

  type SavedLock = { owner: string | null; allowed: string[] }
  const locksFile = jsonFile(
    LOCKS_FILE,
    () =>
      Object.fromEntries(
        [...locks].map(([room, l]): [string, SavedLock] => [
          room,
          { owner: players.get(l.owner)?.token ?? l.ownerToken ?? null, allowed: [...l.tokens] },
        ])
      ),
    0
  )
  // Locks from before a restart wait RECONNECT_WINDOW for the people inside to come back.
  Object.entries(readJson<Record<string, SavedLock>>(LOCKS_FILE, {})).forEach(([room, v]) => {
    if (!privateRooms.has(room) || !isRecord(v) || !Array.isArray(v.allowed)) return
    locks.set(room, {
      owner: 0,
      ownerToken: typeof v.owner === 'string' ? v.owner : undefined,
      allowed: new Set(),
      tokens: new Set(v.allowed.filter((t): t is string => typeof t === 'string')),
      keepUntil: Date.now() + RECONNECT_WINDOW,
    })
  })

  // Click-a-table games (registry in lib/games). One table per object type. People who opened the
  // panel are watchers; Join takes a seat, Ready opts in to the match. Updates go to watchers only,
  // and a table's tick runs only while its game is active.
  type Table = {
    mod: GameModule<unknown>
    state: unknown
    watchers: Set<number>
    timer?: ReturnType<typeof setInterval>
    last: number
  }
  const tables = new Map<string, Table>()
  const tableOf = (game: unknown): Table | undefined => {
    if (typeof game !== 'string' || !Object.hasOwn(GAMES, game)) return undefined // not __proto__, toString...
    const mod = GAMES[game] as GameModule<unknown> | undefined
    if (!mod) return undefined
    let t = tables.get(game)
    if (!t) tables.set(game, (t = { mod, state: mod.create(), watchers: new Set(), last: 0 }))
    return t
  }
  const pushGame = (game: string, t: Table) => {
    const state = t.mod.snapshot(t.state)
    const msg: ServerMessage = { t: 'game', game, state }
    t.watchers.forEach(id => send(sockets.get(id), msg))
    holdPlayers(game, state)
    publishStatus(game, state)
  }
  const resetTable = (game: string, t: Table) => {
    clearInterval(t.timer)
    t.timer = undefined
    t.state = t.mod.create()
    t.watchers.forEach(id => send(sockets.get(id), { t: 'gameclosed', game }))
    t.watchers.clear()
    const st = t.mod.snapshot(t.state)
    holdPlayers(game, st)
    publishStatus(game, st)
  }
  const ensureTick = (game: string, t: Table) => {
    if (t.timer || !t.mod.active(t.state)) return
    t.last = Date.now()
    t.timer = setInterval(() => {
      try {
        const now = Date.now()
        t.mod.step(t.state, Math.min(0.1, (now - t.last) / 1000))
        t.last = now
        pushGame(game, t)
        if (!t.mod.active(t.state)) {
          clearInterval(t.timer)
          t.timer = undefined
        }
      } catch (err) {
        // A bug in a game must never take the office down: reset the table and stop its tick.
        console.error(`game ${game} tick failed`, err)
        resetTable(game, t)
      }
    }, GAME_TICK_MS)
    t.timer.unref?.()
  }
  type Box = { x: number; y: number; w: number; h: number }
  const tableBox = (game: string): Box | undefined =>
    map.objects.find((q): q is typeof q & Box => q.t === game)
  /** Tiles from a player to the edge of the table. */
  const tilesFrom = (p: Player, o: Box): number => {
    const px = p.x / tile
    const py = p.y / tile
    const dx = Math.max(o.x - px, 0, px - (o.x + o.w))
    const dy = Math.max(o.y - py, 0, py - (o.y + o.h))
    return Math.hypot(dx, dy)
  }
  /** Standing right by the table: needed to open it, take a seat or play the computer. */
  const atTable = (p: Player, game: string): boolean => {
    const o = tableBox(game)
    return !!o && tilesFrom(p, o) <= GAME_OPEN_TILES
  }
  /** A watcher keeps the panel while in the table's room, or a few tiles from it. */
  const nearTable = (p: Player, game: string): boolean => {
    const o = tableBox(game)
    if (!o) return false
    const r = map.rooms.find(
      r =>
        o.x + o.w / 2 >= r.x &&
        o.x + o.w / 2 < r.x + r.w &&
        o.y + o.h / 2 >= r.y &&
        o.y + o.h / 2 < r.y + r.h
    )
    if (r && roomAt(p.x, p.y) === r.id) return true
    return tilesFrom(p, o) <= GAME_STAY_TILES
  }
  /**
   * During a match the two players stand at the table's short ends (left for the near seat, right
   * for the far one) and cannot walk off; when it ends, or they leave, they walk freely again.
   */
  const held = new Map<number, { x: number; y: number }>()
  const endSpot = (game: string, s: number): { x: number; y: number } | null => {
    const o = tableBox(game)
    if (!o) return null
    return { x: (s === 0 ? o.x - 0.55 : o.x + o.w + 0.55) * tile, y: (o.y + o.h / 2) * tile }
  }
  const holdPlayers = (game: string, st: GameState) => {
    if (GAMES[game]?.hold === false) return
    const playing = st.phase !== 'waiting'
    const want = new Map<number, { x: number; y: number }>()
    if (playing)
      st.seats.forEach((id, s) => {
        const spot = id !== null && id > 0 ? endSpot(game, s) : null
        if (spot && id !== null) want.set(id, spot)
      })
    for (const id of [...held.keys()]) if (!want.has(id)) held.delete(id) // released
    want.forEach((spot, id) => {
      const p = players.get(id)
      if (!p) return
      held.set(id, spot)
      if (Math.hypot(p.x - spot.x, p.y - spot.y) < 1) return
      p.x = spot.x
      p.y = spot.y
      send(sockets.get(id), { t: 'snap', x: p.x, y: p.y })
      relayMove(p)
    })
  }
  /** Everyone in the office sees when a table is in use, and by whom. */
  const tableStatus = new Map<string, string>()
  const statusOf = (game: string, st: GameState): ServerMessage => {
    const t = tables.get(game)
    if (t?.mod.status) return { t: 'tablestatus', game, ...t.mod.status(t.state) }
    const playing = st.phase !== 'waiting' && st.seats[0] !== null && st.seats[1] !== null
    return { t: 'tablestatus', game, playing, names: playing ? [st.names[0], st.names[1]] : null }
  }
  const publishStatus = (game: string, st: GameState) => {
    const msg = statusOf(game, st)
    const key = JSON.stringify(msg)
    if (tableStatus.get(game) === key) return
    tableStatus.set(game, key)
    broadcast(msg)
  }
  /** Stops watching and frees the seat (panel closed, walked away, tab closed, dropped, replaced). */
  const closeGame = (id: number, game: string) => {
    const t = tables.get(game)
    if (!t || !t.watchers.delete(id)) return
    t.mod.unseat(t.state, id)
    pushGame(game, t)
    if (!t.mod.active(t.state) && t.timer) {
      clearInterval(t.timer)
      t.timer = undefined
    }
  }
  const leaveAllGames = (id: number) => [...tables.keys()].forEach(g => closeGame(id, g))
  const watching = (id: number): string | undefined =>
    [...tables].find(([, t]) => t.watchers.has(id))?.[0]

  const isAdmin = (p: Player): boolean => {
    const account = accounts.findById(accountIds.get(p) ?? 0)
    return account?.role === 'admin'
  }
  /** On the OWNERS list: may open the admin area (requests and activity). The menu item follows this. */
  const isOwnerPlayer = (p: Player): boolean =>
    isOfficeOwner(accounts.findById(accountIds.get(p) ?? 0), config.owners)
  /** A free spot near the corridor spawn, spread out so newcomers don't all land in one meeting bubble. */
  const arrival = (): { x: number; y: number } => {
    for (let i = 0; i < 40; i++) {
      const x = (hallSpot[0] + (Math.random() * 2 - 1) * 8) * tile + tile / 2
      const y = (hallSpot[1] + (Math.random() - 0.5)) * tile + tile / 2
      if (freeAt(x, y)) return { x, y }
    }
    return { x: hallSpot[0] * tile + tile / 2, y: hallSpot[1] * tile + tile / 2 }
  }
  const roomAt = (x: number, y: number): string | null => {
    const tx = Math.floor(x / tile)
    const ty = Math.floor(y / tile)
    const r = map.rooms.find(r =>
      r.px
        ? r.px.some(([a, b, c, d]) => x >= a && x <= c && y >= b && y <= d)
        : tx >= r.x && tx < r.x + r.w && ty >= r.y && ty < r.y + r.h
    )
    return r ? r.id : null
  }
  const isPrivate = (room: string | null): room is string => room !== null && privateRooms.has(room)
  /** Rooms only moderators may enter: everyone else is stopped at the door. */
  const moderatorRooms = new Set(map.rooms.filter(r => r.moderators).map(r => r.id))
  const keptOut = (room: string | null, p: Player): boolean =>
    room !== null && moderatorRooms.has(room) && !canRecord(p)
  const lockAt = (room: string | null) => (room === null ? undefined : locks.get(room))
  const deskOf = (room: string | null) => (room === null ? undefined : ROOM_DESK[room])
  const claimOwner = (c: DeskClaim | undefined, p: Player): boolean =>
    !!c &&
    (c.owner
      ? c.owner === p.oid
      : identityNames.has(p) && String(c.name).toLowerCase() === identityNames.get(p))
  const isOwner = (room: string | null, p: Player): boolean => {
    const desk = deskOf(room)
    return !!desk && claimOwner(claims[desk], p)
  }
  /** A locked room never blocks the people invited to the meeting that is live in it. */
  const isAllowed = (room: string | null, p: Player, l: RoomLock | undefined): boolean =>
    !!l &&
    (l.allowed.has(p.id) ||
      l.tokens.has(p.token) ||
      isOwner(room, p) ||
      (room !== null && meetings.liveIn(room, p.oid)))
  /** Lets someone into a locked room, for this visit and after a reload or restart. */
  const allow = (l: RoomLock, p: Player) => {
    l.allowed.add(p.id)
    l.tokens.add(p.token)
  }
  const lockState = (): LockState =>
    Object.fromEntries(
      [...locks].map(([room, l]) => [
        room,
        {
          owner: l.owner,
          allowed: [
            ...new Set([
              ...l.allowed,
              ...[...players.values()]
                .filter(
                  p => isOwner(room, p) || l.tokens.has(p.token) || meetings.liveIn(room, p.oid)
                )
                .map(p => p.id),
            ]),
          ],
        },
      ])
    )

  const send = (ws: WebSocket | undefined, msg: ServerMessage): void => {
    if (!ws || ws.readyState !== 1) return
    const gid = guestSock.get(ws)
    // a guest's page gets only its own call: everything else on the office line is dropped (toGuest)
    if (gid !== undefined) return toGuest(ws, gid, msg)
    ws.send(JSON.stringify(msg))
  }
  const broadcast = (msg: ServerMessage, except?: number): void => {
    sockets.forEach((ws, id) => {
      if (id !== except) send(ws, msg)
    })
    companions.forEach((ws, id) => {
      if (id !== except) send(ws, msg)
    })
  }
  /**
   * A person's new position to everyone else, and to their own companion phone: the phone shows the same person as
   * the desktop, so it must follow where the desktop walks (the mover's own desktop already knows).
   */
  const relayMove = (p: Player): void => {
    const msg: ServerMessage = { t: 'move', id: p.id, x: p.x, y: p.y }
    broadcast(msg, p.id)
    send(companions.get(p.id), msg)
  }
  /** To a person on every device they have open (desktop and companion phone). */
  const sendBoth = (id: number, msg: ServerMessage): void => {
    send(sockets.get(id), msg)
    send(companions.get(id), msg)
  }
  const pruneLocks = () => {
    let changed = false
    locks.forEach((l, room) => {
      if ([...players.values()].some(p => roomAt(p.x, p.y) === room)) {
        l.keepUntil = undefined // someone is back inside: from now on it ends when the room empties
      } else if (!l.keepUntil || Date.now() > l.keepUntil) {
        locks.delete(room)
        changed = true
      }
    })
    if (changed) {
      locksFile.save()
      broadcast({ t: 'locks', locks: lockState() })
    }
  }
  const toRoom = (room: string | null, msg: ServerMessage) => {
    sockets.forEach((s, id) => {
      const p = players.get(id)
      if (p && roomAt(p.x, p.y) === room) send(s, msg)
    })
    companions.forEach((s, id) => {
      const p = players.get(id)
      if (p && roomAt(p.x, p.y) === room) send(s, msg)
    })
  }

  // Meeting recording (lib/recording.ts): every room with a call can be recorded when Drive is set up.
  const roomName = (room: string) => map.rooms.find(r => r.id === room)?.name || room
  /** The Slack bot writes to `to` on Slack that `from` waved, knocked or rang (in the Office or not; waves.ts holds the limits). */
  const slackNote = (to: string, from: Player, what: DmKind) => {
    if (!waves || !to || to === from.oid) return
    void waves.dm(to, { oid: from.oid, name: from.name }, what)
  }
  const peopleIn = (room: string) =>
    [...players.values()]
      .filter(p => roomAt(p.x, p.y) === room && sockets.has(p.id))
      .map(p => ({ id: p.id, name: p.name }))
  const officeChat = (room: string, text: string, link?: string) => {
    const msg: ChatMessage = {
      id: 0,
      by: 'office',
      name: 'Office',
      av: { style: 'short' },
      room,
      text: clip(text, CHAT_MAX),
      at: Date.now(),
      ...(link ? { link } : {}),
    }
    if (isPrivate(room)) {
      const log = (chatLog[room] = chatLog[room] || [])
      log.push(msg)
      if (log.length > CHAT_KEEP) log.splice(0, log.length - CHAT_KEEP)
      chatFile.save()
    }
    toRoom(room, { t: 'chat', ...msg })
  }
  const recordings: Recordings | null = drive
    ? createRecordings(config.dataDir, drive, {
        sendTo: (id, msg) => send(sockets.get(id), msg as ServerMessage),
        announce: rooms => broadcast({ t: 'rec', rooms }),
        postChat: officeChat,
        peopleIn,
      })
    : null
  /**
   * Recording works in every room that holds its own call (the offices, the Brainstorm room, the
   * Conference room, the meeting rooms and the Town hall), and only a moderator can start or stop it.
   */
  const RECORD_ROOMS: ReadonlySet<string> = new Set(map.rooms.filter(r => r.private).map(r => r.id))
  /**
   * On the MODERATORS list. A signed-up email (Request access) is unverified, so such an account
   * never matches. The one place this is decided.
   */
  const isRecorder = (accountId: number): boolean => {
    const a = accounts.findById(accountId)
    if (!a || a.local) return false
    const ids = [a.email, a.username].filter((v): v is string => !!v).map(v => v.toLowerCase())
    return ids.some(v => config.recorders?.has(v))
  }
  const canRecord = (p: Player): boolean => isRecorder(accountIds.get(p) ?? 0)
  /** Dressing desks and giving them out: moderators only (the MODERATORS list). The page hides it for everyone else. */
  const canDecorate = (p: Player): boolean => canRecord(p)

  /**
   * Muting someone in a call: moderators (the MODERATORS list) only, never anyone
   * else. Nobody else can mute a moderator; they can mute each other.
   */
  const muteRefusal = (me: Player, target: Player | undefined): string | null => {
    if (!canRecord(me)) return 'Only moderators can mute people'
    if (!target || !sockets.has(target.id) || target.id === me.id) return 'That person is not here'
    if (canRecord(target) && !canRecord(me)) return 'Moderators cannot be muted'
    if (roomAt(target.x, target.y) !== roomAt(me.x, me.y))
      return `${target.name} is not in your call`
    return null
  }
  /** Someone walked into a room (or came back into one): tell them if it is being recorded. */
  const recEntered = (room: string | null, p: Player) => {
    const s = recordings?.recording(room)
    if (!s || !recordings?.entered(room, p)) return
    send(sockets.get(p.id), {
      t: 'notice',
      text: `● This call is being recorded (started by ${s.startedBy}). It is saved to Google Drive.`,
    })
  }

  /** The closest free spot to (x, y) in the same room, so furniture added since the save does not send anyone to the hall. */
  const nearestFree = (x: number, y: number): { x: number; y: number } | null => {
    if (freeAt(x, y)) return { x, y }
    const room = roomAt(x, y)
    for (let r = 6; r <= 160; r += 6) {
      let best: { x: number; y: number } | null = null
      for (let a = 0; a < 24; a++) {
        const nx = x + Math.cos((a / 24) * Math.PI * 2) * r
        const ny = y + Math.sin((a / 24) * Math.PI * 2) * r
        if (roomAt(nx, ny) === room && freeAt(nx, ny)) {
          best = best ?? { x: nx, y: ny }
        }
      }
      if (best) return best
    }
    return null
  }
  /**
   * Where a saved place puts this person now: the same spot (and seat), or the nearest free one when the
   * layout changed under it. Null when the room is closed to them (locked, or someone else's office): then their desk.
   */
  const restoredSpot = (
    me: Player,
    seen: LastSeen
  ): { x: number; y: number; sit: SitDirection | '' } | null => {
    const room = roomAt(seen.x, seen.y)
    const l = lockAt(room)
    if (room === null || keptOut(room, me) || (l && !isAllowed(room, me, l))) return null
    const key = Math.floor(seen.x / tile) + ',' + Math.floor(seen.y / tile)
    const onSeat = !!seen.sit && seatAt.has(key) // a saved seat may sit close to its table
    const free =
      onSeat || freeAt(seen.x, seen.y) ? { x: seen.x, y: seen.y } : nearestFree(seen.x, seen.y)
    if (!free) return null
    let sit: SitDirection | '' = ''
    if (onSeat && oneOf(SIT_DIRECTIONS, seen.sit)) {
      const tx = Math.floor(free.x / tile)
      const ty = Math.floor(free.y / tile)
      const seatTaken = [...players.values()].some(
        p =>
          p.token !== me.token &&
          p.sit &&
          Math.floor(p.x / tile) === tx &&
          Math.floor(p.y / tile) === ty
      )
      if (!seatTaken) sit = seen.sit as SitDirection // still seated
    }
    return { ...free, sit }
  }
  /** Their own assigned desk and chair, if they have one and it is free. */
  const deskSpot = (me: Player) => {
    const seat = mySeat(me)
    if (!seat) return null
    const room = roomAt(seat.x, seat.y)
    const l = lockAt(room)
    if (keptOut(room, me) || (l && !isAllowed(room, me, l))) return null
    const taken = [...players.values()].some(
      q => q.token !== me.token && Math.hypot(q.x - seat.x, q.y - seat.y) < 4
    )
    return taken ? null : seat
  }

  const joinPlayer = (
    ws: WebSocket,
    m: Extract<ClientMessage, { t: 'join' }>,
    account: Account
  ): Player => {
    const testIdentity =
      config.testMode && String(m.token || '').startsWith('test-') ? `:${clip(m.token, 30)}` : ''
    const token = tokenOf(account) + testIdentity
    const old = [...players.values()].find(p => p.token === token)
    if (old) remember(old) // a reload while the old tab is still open: its spot, not a stale save
    const seen = lastSeen.get(token)
    const me: Player = {
      id: nextId++,
      token,
      oid: oidOf(token),
      name: testIdentity ? clip(m.name || 'Guest', 24) : clip(account.name, 24),
      avatar: (!testIdentity && account.avatar) || cleanAvatar(m.avatar),
      // spread newcomers along the hall so they don't all land in one meeting bubble
      ...arrival(),
      presence: 'available',
      status: '',
      mic: false,
      cam: false,
      ...(m.phone === true ? { phone: true } : {}),
    }
    accountIds.set(me, account.id)
    if (testIdentity) testPlayers.add(me)
    const claimName = claimNames.get(account.username)
    if (claimName) identityNames.set(me, firstName(claimName).toLowerCase())
    accounts.touch(account.id)
    // Desktop + phone of one account are one person (only that pair: two desktops, or two phones, still replace).
    const live = old && !parked.has(old.id) ? sockets.get(old.id) : undefined
    if (old && live && live !== ws) {
      if (m.phone === true && !old.phone) return attachPhone(ws, old)
      if (m.phone !== true && old.phone) return desktopTakesOver(ws, old, live)
    }
    // Same browser, same kind of device, back inside the grace (or its old socket is not closed yet): it is the
    // same person picking up where they were. Nobody is told they left or joined.
    if (
      old &&
      !!old.phone === (m.phone === true) &&
      (inGrace.has(old.id) || parked.has(old.id) || (live && live !== ws))
    )
      return resumePlayer(ws, old, account, live, me)
    let placed = false
    if (seen && Date.now() - seen.at < SPOT_KEEP_MS) {
      const spot = restoredSpot(me, seen)
      if (spot) {
        placed = true
        me.x = spot.x // back where you were
        me.y = spot.y
        if (spot.sit) me.sit = spot.sit
      }
      // An "away" set by the idle timer is not kept: the page only clears an away it set itself.
      if (Date.now() - seen.at < RECONNECT_WINDOW) {
        if (oneOf(PRESENCES, seen.presence) && seen.presence !== 'away') me.presence = seen.presence
        if (typeof seen.status === 'string') me.status = clip(seen.status, 40)
      }
    }
    if (!placed && !(old && parked.has(old.id))) {
      // Nothing usable was saved (new here, or that place is closed to them now): their own desk, else the hall.
      const home = deskSpot(me)
      if (home) {
        me.x = home.x
        me.y = home.y
        me.sit = home.sit
      }
    }
    if (me.phone && !(old && parked.has(old.id))) {
      // A phone opens seated at its desk (or a free team chair). Only someone back within minutes in a meeting
      // room stays there: their meeting carries on.
      const recent = !!seen && Date.now() - seen.at < RECONNECT_WINDOW
      const inMeeting = recent && placed && isPrivate(roomAt(me.x, me.y))
      const s = inMeeting ? null : phoneSeat(me)
      if (s) {
        me.x = s.x
        me.y = s.y
        me.sit = s.sit
      }
    }
    if (me.phone) me.desk = atMySeat(me) // a phone seated at its own desk counts as in, whatever brought it there
    locks.forEach(l => {
      if (l.ownerToken === token && !players.has(l.owner)) l.owner = me.id
    })
    if (old && parked.has(old.id)) {
      // back from a phone parked at its desk: same seat (a phone keeps its desk as home)
      me.x = old.x
      me.y = old.y
      me.sit = old.sit
      if (me.phone) me.desk = true
      parked.delete(old.id)
    }
    let comp: WebSocket | undefined
    let compHidden = false
    if (old) {
      // a desktop replacing a desktop keeps the phone that was open alongside it
      comp = companions.get(old.id)
      compHidden = companionHidden.delete(old.id)
      companions.delete(old.id)
      locks.forEach(l => {
        if (l.allowed.has(old.id)) l.allowed.add(me.id)
        if (l.owner === old.id) l.owner = me.id
      })
      try {
        const ow = sockets.get(old.id)
        if (ow) {
          send(ow, { t: 'replaced' })
          ow.close()
        }
      } catch {
        // the old tab's socket may already be gone; replacing it is best effort
      }
      players.delete(old.id)
      sockets.delete(old.id)
      leaveAllGames(old.id)
      broadcast({ t: 'left', id: old.id })
    }
    players.set(me.id, me)
    sockets.set(me.id, ws)
    wsPlayer.set(ws, me)
    ws.on('error', () => {})
    greet(ws, me, false)
    console.log(`ws open ${me.oid} new${old ? ' (replaced)' : ''}`)
    broadcast({ t: 'joined', player: toPublic(me) }, me.id)
    if (recordings) recEntered(roomAt(me.x, me.y), me)
    if (comp && !me.phone) {
      companions.set(me.id, comp)
      if (compHidden) companionHidden.add(me.id)
      wsPlayer.set(comp, me)
      greet(comp, me, true)
    } else if (comp) signOutSocket(comp)
    return me
  }

  /** The same person reconnecting: the new socket takes over their player as it is (id, place, call). */
  const resumePlayer = (
    ws: WebSocket,
    p: Player,
    account: Account,
    live: WebSocket | undefined,
    fresh: Player
  ): Player => {
    const wasHeld = inGrace.delete(p.id)
    const wasParked = parked.delete(p.id)
    // the new socket is the person before the old one closes, so its close handler finds nothing to do
    sockets.set(p.id, ws)
    wsPlayer.set(ws, p)
    if (live && live !== ws) {
      // a second tab or another laptop of the same account, or a socket that died without the server noticing yet
      send(live, { t: 'replaced' })
      try {
        live.close()
      } catch {
        // already gone
      }
    }
    // an "away" set by the idle timer is not kept: the page only clears an away it set itself
    const wasAway = p.presence === 'away'
    if (wasAway) p.presence = 'available'
    // someone sat on their chair while they were away: back on the spot, standing
    const chairTaken =
      !!p.sit &&
      [...players.values()].some(
        q => q.id !== p.id && !!q.sit && Math.hypot(q.x - p.x, q.y - p.y) < 4
      )
    if (chairTaken) p.sit = ''
    accountIds.set(p, account.id)
    const claimName = account.username && claimNames.get(account.username)
    if (claimName) identityNames.set(p, firstName(claimName).toLowerCase())
    if (testPlayers.has(fresh)) testPlayers.add(p)
    locks.forEach(l => {
      if (l.ownerToken === p.token && !players.has(l.owner)) l.owner = p.id
    })
    ws.on('error', () => {})
    greet(ws, p, false, true)
    console.log(
      `ws open ${p.oid} resume${wasHeld ? '' : wasParked ? ' (parked)' : ' (replaced socket)'}`
    )
    if (wasParked || wasAway || chairTaken) broadcastProfile(p)
    return p
  }

  /** Everything a newly opened page needs: who is here, goals, locks, meetings, tables, and a ring it missed. */
  const greet = (ws: WebSocket, me: Player, companion: boolean, resumed = false) => {
    send(ws, {
      t: 'welcome',
      id: me.id,
      ...(resumed ? { resumed: true } : {}),
      oid: me.oid,
      players: [...players.values()].map(toPublic),
      goals,
      locks: lockState(),
      claims,
      admin: isAdmin(me),
      owner: isOwnerPlayer(me),
      deskStyles,
      decor: canDecorate(me),
      mute: canRecord(me),
      pushOn: !!push?.has(me.oid),
      ...(companion ? { companion: true } : {}),
    })
    send(ws, { t: 'meetings', meetings: meetings.visible() })
    if (waves) {
      send(ws, { t: 'slackwaves', on: waves.slackWaves(me.oid), available: waves.slackOn })
      const missed = waves.take(me.oid)
      if (missed.length)
        send(ws, { t: 'missedwaves', waves: missed.map(w => ({ name: w.name, at: w.at, n: w.n })) })
    }
    tables.forEach((t, game) => send(ws, statusOf(game, t.mod.snapshot(t.state))))
    const waiting = pending.get(me.oid)
    if (waiting && (me.phone || companion || now() - waiting.at >= 90e3)) {
      pending.delete(me.oid) // a desktop opening does not use up the ring that is waiting for the phone
      // opened from the alert: the ring it was about (a meeting only while it is still on)
      const m = waiting.msg
      const live =
        m.t !== 'ring' ||
        (m.kind === 'walkup'
          ? [...walkupPings.values()].some(w => w.oid === me.oid && w.walker === m.from)
          : m.kind !== 'meeting' || meetings.isLive(meetings.get(m.meeting ?? '') as Meeting))
      if ((me.phone || companion) && now() - waiting.at < 90e3 && live) {
        // this phone may Go to the walker who rang it (a parked phone comes back as a new person with a new id)
        if (m.t === 'ring' && m.from !== undefined) rangAt.set(me.id + '>' + m.from, now())
        send(ws, m)
      }
    }
    if (recordings) send(ws, { t: 'rec', rooms: recordings.state(), on: true, can: canRecord(me) })
  }

  /** The phone opens while the desktop of the same account is open: it joins that person, it is not a second one. */
  const attachPhone = (ws: WebSocket, p: Player): Player => {
    const prev = companions.get(p.id)
    if (prev) {
      companions.delete(p.id)
      companionHidden.delete(p.id)
      send(prev, { t: 'replaced' })
      prev.close()
    }
    companions.set(p.id, ws)
    wsPlayer.set(ws, p)
    ws.on('error', () => {})
    greet(ws, p, true)
    return p
  }

  /** The desktop opens while the account is on its phone: the desktop takes the avatar, the phone stays for alerts. */
  const desktopTakesOver = (ws: WebSocket, p: Player, phoneWs: WebSocket): Player => {
    sockets.set(p.id, ws)
    wsPlayer.set(ws, p)
    companions.set(p.id, phoneWs)
    if (hiddenIds.delete(p.id)) companionHidden.add(p.id)
    ws.on('error', () => {})
    p.phone = false
    p.pcall = false
    p.desk = false
    p.mic = false
    p.cam = false
    p.scr = false
    p.lm = now()
    send(phoneWs, { t: 'companion' }) // the phone hangs up its call: the desktop, now in that room, has it
    greet(ws, p, false)
    broadcastProfile(p)
    resyncCalls(p)
    return p
  }

  const walkUp = (game: string): string =>
    game === 'race' ? 'Walk up to the racer to play' : 'Walk up to the table to play'
  const handleGame = (ws: WebSocket, me: Player, m: ClientMessage): void => {
    switch (m.t) {
      case 'gopen': {
        // Opening the panel only watches. It never takes a seat.
        const game = String(m.game)
        const t = tableOf(game)
        if (!t || !atTable(me, game)) {
          send(ws, { t: 'notice', text: walkUp(game) })
          send(ws, { t: 'gameclosed', game, reason: 'far' })
          return
        }
        const prev = watching(me.id)
        if (prev && prev !== game) closeGame(me.id, prev)
        t.watchers.add(me.id)
        send(ws, { t: 'game', game, state: t.mod.snapshot(t.state) })
        return
      }
      case 'gclose': {
        const g = watching(me.id)
        if (g) closeGame(me.id, g)
        return
      }
      case 'gjoin': {
        const g = watching(me.id)
        const t = g ? tables.get(g) : undefined
        if (!g || !t) return
        if (!atTable(me, g)) {
          send(ws, { t: 'notice', text: walkUp(g) })
          return
        }
        // the race shows first names and adds what tells two people apart itself (see race.ts labels), so it gets the whole name
        const who = g === 'race' ? clip(String(me.name || '').trim(), 40) : firstName(me.name)
        if (t.mod.seat(t.state, me.id, who || 'Player') === null) {
          send(ws, {
            t: 'notice',
            text:
              g === 'race'
                ? 'This race is on. Watch it, then join the next one'
                : 'Both paddles are taken. Watch this one, then jump in',
          })
        }
        pushGame(g, t)
        ensureTick(g, t) // a race lobby counts down on its own (table tennis stays idle until Ready)
        return
      }
      case 'gleave': {
        const g = watching(me.id)
        const t = g ? tables.get(g) : undefined
        if (!g || !t) return
        t.mod.unseat(t.state, me.id) // stays a watcher
        pushGame(g, t)
        if (!t.mod.active(t.state) && t.timer) {
          clearInterval(t.timer)
          t.timer = undefined
        }
        return
      }
      case 'gready': {
        const g = watching(me.id)
        const t = g ? tables.get(g) : undefined
        if (!g || !t || !nearTable(me, g)) return
        if (t.mod.ready(t.state, me.id)) {
          pushGame(g, t)
          ensureTick(g, t)
        }
        return
      }
      case 'gcpu': {
        const g = watching(me.id)
        const t = g ? tables.get(g) : undefined
        if (!g || !t || !t.mod.vsComputer) return
        if (!atTable(me, g)) {
          send(ws, { t: 'notice', text: walkUp(g) })
          return
        }
        if (t.mod.vsComputer(t.state, me.id, firstName(me.name) || 'Player', m.level, m.to)) {
          pushGame(g, t)
          ensureTick(g, t)
        } else send(ws, { t: 'notice', text: 'The computer can only take a free seat' })
        return
      }
      case 'glevel': {
        const g = watching(me.id)
        const t = g ? tables.get(g) : undefined
        if (!g || !t || !t.mod.setLevel || !nearTable(me, g)) return
        if (t.mod.setLevel(t.state, me.id, m.level)) pushGame(g, t)
        return
      }
      case 'glen': {
        const g = watching(me.id)
        const t = g ? tables.get(g) : undefined
        if (!g || !t || !t.mod.setLength || !nearTable(me, g)) return
        if (t.mod.setLength(t.state, me.id, m.to)) pushGame(g, t)
        return
      }
      case 'ginput': {
        const g = watching(me.id)
        const t = g ? tables.get(g) : undefined
        if (!t) return
        const msg = m as Record<string, unknown>
        const swing = msg.swing === true || msg.swing === 1
        if (
          !swing &&
          (m.y !== undefined || m.pose !== undefined || (m.dir !== undefined && m.dir !== 0))
        ) {
          const now = Date.now()
          if (now - (me.lg || 0) < 15) return // pointer targets and key presses: at most ~60 per second
          me.lg = now
        } // releases (dir 0) always go through, so a paddle can never stick; swings have their own cooldown in the game
        t.mod.input(t.state, me.id, {
          y: msg.y,
          dir: msg.dir,
          swing: msg.swing,
          at: msg.at,
          py: msg.py,
          pose: msg.pose,
        })
        return
      }
    }
  }

  // ---- scheduled meetings ----------------------------------------------------------------------
  // Chairs in each meeting room, nearest the middle first, so a small meeting sits around the table.
  const roomSeats = new Map<string, NonNullable<MeetingSeat>[]>(
    MEETING_ROOMS.map(id => {
      const r = map.rooms.find(q => q.id === id)
      if (!r) return [id, []]
      const cx = r.x + r.w / 2
      const cy = r.y + r.h / 2
      const chairs = map.objects
        .map(o => o as MapObjectAt)
        .filter(
          o => o.t === 'chair' && o.x >= r.x && o.x < r.x + r.w && o.y >= r.y && o.y < r.y + r.h
        )
        .map(o => ({ tx: o.x, ty: o.y, face: oneOf(SIT_DIRECTIONS, o.dir) ? o.dir : 'd' }))
        .sort((a, b) => Math.hypot(a.tx - cx, a.ty - cy) - Math.hypot(b.tx - cx, b.ty - cy))
      return [id, chairs]
    })
  )
  /** Walk order: organizer first, then invitees in invite order; declined people are skipped. */
  const walkers = (mt: Meeting): string[] =>
    [mt.organizer, ...Object.keys(mt.attendees)].filter(o => meetings.going(mt, o))
  const seatFor = (mt: Meeting, oid: string): MeetingSeat =>
    roomSeats.get(mt.room)?.[walkers(mt).indexOf(oid)] ?? null
  const onlineByOid = (oid: string) => [...players.values()].filter(p => p.oid === oid)
  /** Everyone who can be invited, by oid: the whole team plus anyone online (test identities too). */
  const people = () => {
    const out = new Map<string, { oid: string; name: string; avatar: Avatar | null }>()
    accounts.list().forEach(a => {
      const oid = oidOf(tokenOf(a))
      out.set(oid, { oid, name: a.name, avatar: a.avatar })
    })
    players.forEach(p => {
      if (!p.guest) out.set(p.oid, { oid: p.oid, name: p.name, avatar: p.avatar })
    })
    return out
  }
  const nameMap = () => new Map([...people().values()].map(p => [p.oid, p.name]))
  const pushMeetings = () => broadcast({ t: 'meetings', meetings: meetings.visible() })

  /** Who to write to for this person (their account email), if they have a real one. */
  const mailFor = (oid: string): { to: string; name: string } | null => {
    const a = accounts.list().find(x => oidOf(tokenOf(x)) === oid)
    return a?.email?.includes('@') ? { to: a.email, name: a.name } : null
  }
  // ---- calendar invites ------------------------------------------------------------------
  const calHost = (() => {
    try {
      return new URL(publicUrl).host
    } catch {
      return 'office'
    }
  })()
  const calWhere = (mt: Meeting) => `Office, ${roomName(mt.room)} (${publicUrl}/)`
  const calAbout = (mt: Meeting) =>
    [
      mt.agenda,
      `Room: ${roomName(mt.room)}`,
      `Scheduled by: ${mt.names[mt.organizer] ?? 'Someone'}`,
      JOIN_LINE,
    ]
      .filter(Boolean)
      .join('\n')
  /** One calendar file. `only` limits the guest list (someone taken off gets a cancel for just them). */
  const meetingIcs = (mt: Meeting, method: IcsMethod, only?: string[]): string => {
    const people = (only ?? [mt.organizer, ...Object.keys(mt.attendees)]).flatMap(
      (oid): IcsPerson[] => {
        const who = mailFor(oid)
        return who ? [{ name: who.name, email: who.to, rsvp: rsvpOf(mt, oid) }] : []
      }
    )
    return buildIcs({
      method,
      uid: `${mt.id}@${calHost}`,
      sequence: mt.seq ?? 0,
      stamp: now(),
      startAt: mt.startAt,
      endAt: mt.endAt,
      title: mt.title,
      description: calAbout(mt),
      location: calWhere(mt),
      url: `${publicUrl}/`,
      organizer: {
        name: mt.names[mt.organizer] ?? 'Office',
        email: mail?.address || 'office@localhost',
      },
      attendees: method === 'PUBLISH' ? [] : people,
      prodId: '-//Office//Meetings//EN',
    })
  }
  const calLinks = (mt: Meeting, oid: string): CalendarLinks => {
    const ev = {
      title: mt.title,
      startAt: mt.startAt,
      endAt: mt.endAt,
      description: calAbout(mt),
      location: calWhere(mt),
    }
    return {
      google: googleCalendarLink(ev),
      outlook: outlookCalendarLink(ev),
      ics: `${publicUrl}/cal/${mt.id}.ics?o=${oid}&k=${icsToken(calKey, mt.id, oid)}`,
    }
  }
  /** The .ics download: by the signed link from an email, or for a signed-in person on the meeting. */
  const calendarFile = (
    id: string,
    q: { oid?: string; key?: string; account?: Account | null }
  ): { status: 200; body: string } | { status: 404 | 410 } => {
    const mt = meetings.get(id)
    const viaLink = !!(mt && q.oid && q.key && checkIcsToken(calKey, mt.id, q.oid, q.key))
    const viaAccount = !!(
      mt &&
      q.account &&
      [mt.organizer, ...Object.keys(mt.attendees)].includes(accountOid(q.account))
    )
    if (!mt || !(viaLink || viaAccount)) return { status: 404 }
    if (mt.cancelled) return { status: 410 }
    return { status: 200, body: meetingIcs(mt, 'PUBLISH') }
  }

  type MailKind = 'invite' | 'update' | 'cancel' | 'removed' | 'reminder'
  /** Meeting emails in each person's own time zone, with a calendar invite where one belongs.
   * Never blocks the Office. */
  const mailMeeting = (mt: Meeting, oids: string[], kind: MailKind, deletedBy?: string) => {
    if (!mail?.enabled) return
    const organizer = mt.names[mt.organizer] ?? 'Someone'
    const minutes = Math.max(1, Math.round((mt.startAt - now()) / 60000))
    const messages = oids.flatMap((oid): MailMessage[] => {
      const who = mailFor(oid)
      if (!who) return []
      const facts = {
        meeting: mt,
        roomName: roomName(mt.room),
        organizer,
        name: who.name,
        tz: push?.timeZoneOf(oid),
      }
      if (kind === 'reminder') return [{ to: who.to, ...reminderMail({ ...facts, minutes }) }]
      if (kind === 'cancel' || kind === 'removed')
        return [
          {
            to: who.to,
            ...cancelMail({ ...facts, removed: kind === 'removed', by: deletedBy }),
            calendar: {
              method: 'CANCEL',
              content: meetingIcs(mt, 'CANCEL', kind === 'removed' ? [oid] : undefined),
            },
          },
        ]
      const withCal = { ...facts, cal: calLinks(mt, oid) }
      const words =
        kind === 'update'
          ? updateMail(withCal)
          : oid === mt.organizer
            ? scheduledMail(withCal)
            : inviteMail(withCal)
      return [
        {
          to: who.to,
          ...words,
          calendar: { method: 'REQUEST', content: meetingIcs(mt, 'REQUEST') },
        },
      ]
    })
    if (!messages.length) return
    const eventKey =
      kind === 'reminder' ? `reminder/${mt.id}/${mt.startAt}` : `${kind}/${mt.id}/${mt.seq ?? 0}`
    void mail.sendBatch(messages, eventKey).then(deliveries => {
      const resend = deliveries.filter(delivery => delivery === 'resend').length
      const smtp = deliveries.filter(delivery => delivery === 'smtp').length
      const unconfirmed = deliveries.filter(delivery => delivery === 'unconfirmed').length
      const failed = messages.length - resend - smtp - unconfirmed
      const log = failed || unconfirmed ? console.warn : console.log
      log(
        `meeting mail (${kind}) for ${mt.id}: sent ${resend + smtp}/${messages.length}, Resend ${resend}, SMTP ${smtp}, failed ${failed}, unconfirmed ${unconfirmed}`
      )
    })
  }

  const onMeetingEvent = ({ phase, meeting: mt }: MeetingEvent) => {
    const order = walkers(mt)
    if (phase === 'reminder') {
      // everyone going also gets a push alert (the Office page shows the banner and the chime) and an email
      const minutes = Math.max(1, Math.round((mt.startAt - now()) / 60000))
      order.forEach(oid =>
        pushTo(oid, {
          title: `${mt.title} starts in ${minutes} min`,
          body: `In ${roomName(mt.room)}`,
          tag: 'meeting-reminder',
        })
      )
      mailMeeting(mt, order, 'reminder')
    }
    if (phase === 'start' && locks.has(mt.room)) broadcast({ t: 'locks', locks: lockState() })
    if (phase === 'start')
      order.forEach(oid => {
        const on = onlineByOid(oid)
        on.forEach(p => {
          if ((p.phone || companions.has(p.id)) && !p.pcall)
            ringPhone(p, { kind: 'meeting', meeting: mt, room: mt.room })
        })
        if (!on.length) {
          // not in the office at all: an alert on their phone, and the ring when they open it
          pending.set(oid, {
            msg: {
              t: 'ring',
              kind: 'meeting',
              name: mt.title,
              room: mt.room,
              meeting: mt.id,
              title: mt.title,
            },
            at: now(),
          })
          pushTo(oid, {
            title: `${mt.title} is starting`,
            body: `In ${roomName(mt.room)}`,
            tag: 'meeting',
          })
        }
      })
    order.forEach((oid, i) =>
      onlineByOid(oid).forEach(p =>
        send(
          sockets.get(p.id),
          phase === 'start'
            ? {
                t: 'meeting',
                phase,
                meeting: mt,
                seat: seatFor(mt, oid),
                order: i,
                playing: held.has(p.id),
              }
            : { t: 'meeting', phase, meeting: mt }
        )
      )
    )
    if (phase === 'end' && locks.has(mt.room)) broadcast({ t: 'locks', locks: lockState() })
  }
  const tickMeetings = () => {
    const events = meetings.tick()
    if (!events.length) return
    events.forEach(onMeetingEvent)
    pushMeetings()
  }
  const meetingTimer = setInterval(tickMeetings, 1000)
  meetingTimer.unref?.()

  /**
   * Room chat lasts for the meeting: a private room with chat and nobody connected in it starts a grace
   * timer (also on boot, so people put back after a deploy keep theirs); anyone coming back cancels it;
   * when it runs out the messages and the files posted in that room are deleted.
   */
  const tickChat = () => {
    const t = now()
    const occupied = new Set<string>()
    for (const p of players.values()) {
      if (!sockets.has(p.id)) continue // a phone parked at its desk is not in the meeting
      const r = roomAt(p.x, p.y)
      if (r) occupied.add(r)
    }
    for (const room of [...new Set([...Object.keys(chatLog), ...chatEmptySince.keys()])]) {
      if (occupied.has(room) || !chatLog[room]?.length) {
        chatEmptySince.delete(room)
        if (chatLog[room] && !chatLog[room].length) delete chatLog[room]
        continue
      }
      const since = chatEmptySince.get(room)
      if (since === undefined) chatEmptySince.set(room, t)
      else if (t - since >= chatGraceMs) clearRoomChat(room)
    }
  }
  const clearRoomChat = (room: string) => {
    const ids = new Set((chatLog[room] ?? []).flatMap(m => (m.files ?? []).map(f => f.id)))
    chatFiles.idsInRoom(room).forEach(id => ids.add(id))
    delete chatLog[room]
    chatEmptySince.delete(room)
    chatFile.save()
    ids.forEach(id => chatFiles.remove(id))
    toRoom(room, { t: 'history', room, saved: true, msgs: [] })
    console.log(`[chat] cleared ${room} (${ids.size} file${ids.size === 1 ? '' : 's'})`)
  }
  const chatTimer = setInterval(tickChat, 5000)
  chatTimer.unref?.()

  const tileOf = (p: Player) => [Math.floor(p.x / tile), Math.floor(p.y / tile)]
  const seatFree = (s: NonNullable<MeetingSeat>, me: Player) =>
    ![...players.values()].some(
      q => q.id !== me.id && tileOf(q)[0] === s.tx && tileOf(q)[1] === s.ty
    )

  /**
   * A background tab cannot walk (browsers pause its animation frames), so its owner asks to be
   * seated. Only an invitee of a live meeting, only into that meeting's room.
   */
  const seatDirectly = (ws: WebSocket, me: Player, mt: Meeting) => {
    const mine = seatFor(mt, me.oid)
    const seat =
      mine && seatFree(mine, me)
        ? mine
        : ((roomSeats.get(mt.room) ?? []).find(s => seatFree(s, me)) ?? null)
    const room = map.rooms.find(r => r.id === mt.room)
    if (!room) return
    const spot = seat
      ? chairSpot(seat.tx, seat.ty)
      : { x: room.spot[0] * tile + tile / 2, y: (room.spot[1] - 1) * tile + tile / 2 }
    leaveAllGames(me.id)
    locks.get(mt.room)?.allowed.add(me.id)
    const was = roomAt(me.x, me.y)
    if (recordings && was !== mt.room) {
      recordings.left(was, me, false) // the same bookkeeping and "this call is recorded" notice as walking in
      recEntered(mt.room, me)
    }
    me.x = spot.x
    me.y = spot.y
    me.sit = seat ? seat.face : ''
    me.lm = now()
    if (me.phone) me.pcall = true
    send(ws, { t: 'seated', x: me.x, y: me.y, sit: me.sit, meeting: mt.id })
    relayMove(me)
    const { token: _t, kn: _k, ...pub } = me
    broadcast({ t: 'profile', player: pub })
    pruneLocks()
  }

  /**
   * The phone meeting view cannot walk the map, so it asks to be put straight into a room with a call
   * in it, or back in the corridor ("hall") when it leaves. The same rules as walking in: never a
   * private office of someone else, never a locked room you are not allowed in, and only a private
   * room where someone already is or where your meeting is live.
   */
  const phoneGo = (ws: WebSocket, me: Player, room: string) => {
    if (held.has(me.id) || !me.phone) return
    if (room === 'desk') return phoneDesk(ws, me)
    const r = map.rooms.find(q => q.id === room)
    if (!r) return
    const was = roomAt(me.x, me.y)
    let spot: { x: number; y: number } | null = null
    let sit: SitDirection | '' = ''
    if (room !== 'hall' && was === room && !me.pcall) {
      // already in that room (seated at a desk there, say): answering joins its call
      me.pcall = true
      broadcastProfile(me)
      return
    }
    if (room === 'hall') {
      const [sx, sy] = r.spot
      for (let i = 0; i < 40 && !spot; i++) {
        const x = (sx + ((i * 7) % 5) - 2) * tile + tile / 2
        const y = (sy + ((i * 3) % 3) - 1) * tile + tile / 2
        if (freeAt(x, y) && roomAt(x, y) === 'hall') spot = { x, y }
      }
      spot = spot ?? { x: sx * tile + tile / 2, y: sy * tile + tile / 2 }
    } else {
      if (!isPrivate(room) || keptOut(room, me)) return
      const l = lockAt(room)
      if (l && !isAllowed(room, me, l)) return
      if (!roomOpenTo(me, room)) return
      if (was === room) return
      const seat = (roomSeats.get(room) ?? []).find(s => seatFree(s, me))
      spot = seat
        ? chairSpot(seat.tx, seat.ty)
        : { x: r.spot[0] * tile + tile / 2, y: (r.spot[1] - 1) * tile + tile / 2 }
      sit = seat ? seat.face : ''
      if (l) allow(l, me)
    }
    leaveAllGames(me.id)
    me.x = spot.x
    me.y = spot.y
    me.sit = sit
    me.lm = now()
    me.pcall = room !== 'hall'
    if (room === 'hall') me.desk = false
    positionsFile.save()
    const now2 = roomAt(me.x, me.y)
    if (recordings && was !== now2) {
      recordings.left(was, me, false)
      recEntered(now2, me)
    }
    send(ws, { t: 'seated', x: me.x, y: me.y, sit, meeting: '' })
    relayMove(me)
    const { token: _t, kn: _k, ...pub } = me
    broadcast({ t: 'profile', player: pub })
    pruneLocks()
  }

  /** My assigned desk's chair (moderators assign desks): where "Back to my seat" puts a phone. */
  /** Chairs by tile, with the exact spot the plan seats someone at (px/py: what laptops use, public/app.js seatCenter). */
  const chairs = new Map(
    (
      map.objects as unknown as {
        t: string
        x: number
        y: number
        px?: number
        py?: number
        dir?: unknown
      }[]
    )
      .filter(o => o.t === 'chair')
      .map(o => [o.x + ',' + o.y, o])
  )
  /** Where a chair seats someone: its own spot on the plan, else the middle of its tile. */
  const chairSpot = (tx: number, ty: number) => {
    const c = chairs.get(tx + ',' + ty)
    return { x: c?.px ?? tx * tile + tile / 2, y: c?.py ?? ty * tile + tile / 2 }
  }
  /** Desk chairs belonging to a desk someone else has claimed: nobody is seated there by default. */
  const othersDeskChair = (tx: number, ty: number, p: Player) =>
    (map.objects as unknown as { t: string; id?: string; seat?: number[] }[]).some(
      o =>
        o.t === 'desk' &&
        !!o.id &&
        !!o.seat &&
        o.seat[0] === tx &&
        o.seat[1] === ty &&
        !!claims[o.id] &&
        !claimOwner(claims[o.id], p)
    )
  /**
   * Phones sit by default: their own desk chair, else the nearest free chair in the team room. Seated
   * exactly on the chair's spot, facing its way, like a laptop that sat down there.
   */
  const phoneSeat = (p: Player): { x: number; y: number; sit: SitDirection } | null => {
    const desk = deskSpot(p)
    if (desk) return desk
    const r = map.rooms.find(q => q.id === 'staff')
    if (!r) return null
    let best: { x: number; y: number; sit: SitDirection } | null = null
    let bd = Infinity
    chairs.forEach(c => {
      if (c.x < r.x || c.x >= r.x + r.w || c.y < r.y || c.y >= r.y + r.h) return
      if (othersDeskChair(c.x, c.y, p)) return
      if (!seatFree({ tx: c.x, ty: c.y, face: 'd' }, p)) return
      const at = chairSpot(c.x, c.y)
      const d = Math.hypot(at.x - p.x, at.y - p.y)
      if (d < bd) {
        bd = d
        best = { ...at, sit: (oneOf(SIT_DIRECTIONS, c.dir) ? c.dir : 'd') as SitDirection }
      }
    })
    return best
  }
  const mySeat = (p: Player) => {
    const id = Object.keys(claims).find(k => claimOwner(claims[k], p))
    const desk =
      id &&
      (map.objects as unknown as { t: string; id?: string; seat?: number[] }[]).find(
        o => o.t === 'desk' && o.id === id
      )
    if (!desk || !desk.seat) return null
    const [tx, ty] = desk.seat
    const chair = (
      map.objects as unknown as {
        t: string
        x: number
        y: number
        px?: number
        py?: number
        dir?: unknown
      }[]
    ).find(o => o.t === 'chair' && o.x === tx && o.y === ty)
    return {
      x: chair?.px ?? tx * tile + tile / 2,
      y: chair?.py ?? ty * tile + tile / 2,
      sit: (chair && oneOf(SIT_DIRECTIONS, chair.dir) ? chair.dir : 'd') as SitDirection,
    }
  }
  const atMySeat = (p: Player) => {
    const s = mySeat(p)
    return !!s && Math.hypot(p.x - s.x, p.y - s.y) < 4
  }
  /** "Back to my seat": a phone sits at its own desk, so laptops see it as in and can walk over. */
  const phoneDesk = (ws: WebSocket, me: Player) => {
    const own = mySeat(me)
    const ownRoom = own && roomAt(own.x, own.y)
    const ownLock = lockAt(ownRoom)
    const ownOk =
      !!own &&
      !keptOut(ownRoom, me) &&
      !(ownLock && !isAllowed(ownRoom, me, ownLock)) &&
      ![...players.values()].some(q => q.id !== me.id && Math.hypot(q.x - own.x, q.y - own.y) < 4)
    // no desk, or it is taken or closed: a free team chair instead (a phone is seated, never left standing)
    const seat = ownOk ? own : phoneSeat(me)
    if (!seat) return
    const room = roomAt(seat.x, seat.y)
    const was = roomAt(me.x, me.y)
    leaveAllGames(me.id)
    me.x = seat.x
    me.y = seat.y
    me.sit = seat.sit
    me.lm = now()
    me.pcall = false
    me.desk = atMySeat(me)
    if (recordings && was !== room) {
      recordings.left(was, me, false)
      recEntered(room, me)
    }
    positionsFile.save()
    send(ws, { t: 'seated', x: me.x, y: me.y, sit: me.sit, meeting: '' })
    relayMove(me)
    broadcastProfile(me)
    pruneLocks()
  }
  /** Phones at their desk whose app closed: id -> when they stop counting as in. */
  const parked = new Map<number, number>()
  const unpark = (id: number) => {
    if (!parked.delete(id)) return
    players.delete(id)
    movedAt.delete(id)
    broadcast({ t: 'left', id })
    pruneLocks()
  }
  const parkTimer = setInterval(
    () => parked.forEach((until, id) => now() > until && unpark(id)),
    60e3
  )
  parkTimer.unref?.()

  /** The desktop closed while the same account's phone is open: the phone is the person again (phone badge). */
  const toPhone = (p: Player) => {
    const ph = companions.get(p.id)
    if (!ph) return
    companions.delete(p.id)
    sockets.set(p.id, ph)
    if (companionHidden.delete(p.id)) hiddenIds.add(p.id)
    else hiddenIds.delete(p.id)
    leaveAllGames(p.id)
    recordings?.left(roomAt(p.x, p.y), p, true)
    p.phone = true
    p.pcall = false
    p.mic = false
    p.cam = false
    p.scr = false
    const s = phoneSeat(p) // the laptop closed: the phone carries on seated at the desk
    if (s) {
      leaveAllGames(p.id)
      p.x = s.x
      p.y = s.y
      p.sit = s.sit
    }
    p.desk = atMySeat(p)
    remember(p)
    positionsFile.save()
    send(ph, { t: 'solo' })
    if (s) {
      send(ph, { t: 'seated', x: s.x, y: s.y, sit: s.sit, meeting: '' })
      relayMove(p)
    }
    broadcastProfile(p)
    resyncCalls(p)
    pruneLocks()
  }
  /**
   * The companion phone answers or joins a call while the desktop is open: the call moves to the phone
   * (it becomes the person, phone badge) and the desktop lets go, like moving a call to another device.
   */
  const handoff = (p: Player, ph: WebSocket) => {
    const d = sockets.get(p.id)
    companions.delete(p.id)
    sockets.set(p.id, ph)
    if (companionHidden.delete(p.id)) hiddenIds.add(p.id)
    else hiddenIds.delete(p.id)
    leaveAllGames(p.id)
    p.phone = true
    p.pcall = false
    p.mic = false
    p.cam = false
    p.scr = false
    p.desk = false
    if (d) {
      send(d, { t: 'replaced', by: 'phone' })
      try {
        d.close()
      } catch {
        // already gone
      }
    }
    send(ph, { t: 'solo' })
    broadcastProfile(p)
    resyncCalls(p)
  }

  // ---- who a phone may Go to ------------------------------------------------------------------
  // A phone cannot walk over to someone. It waves; once they answer (wave back, or "come over"), or when
  // they rang it themselves, Go joins them. Joining a call that is already on (a room or a walk-up call) is open.
  /** `${from}>${to}` -> when `from` waved at `to`. */
  const wavedAt = new Map<string, number>()
  /** `${phone}>${to}` -> when `to` answered that phone's wave. */
  const answeredAt = new Map<string, number>()
  /** `${phone}>${from}` -> when `from` rang that phone (walked up, waved, knocked, Call). */
  const rangAt = new Map<string, number>()
  const recent = (t: number | undefined) => t !== undefined && now() - t < GO_WINDOW_MS
  const offCall = (q: Player) => !!q.phone && !q.pcall
  const askedFor = (me: Player, to: Player) =>
    recent(answeredAt.get(me.id + '>' + to.id)) || recent(rangAt.get(me.id + '>' + to.id))
  /** Already in a call others can join: with someone in a private room, or beside someone out in the open. */
  const inOpenCall = (to: Player, me: Player) => {
    if (offCall(to)) return false
    const room = roomAt(to.x, to.y)
    if (room === null) return false
    return [...players.values()].some(
      q =>
        q.id !== to.id &&
        q.id !== me.id &&
        sockets.has(q.id) &&
        !offCall(q) &&
        roomAt(q.x, q.y) === room &&
        (isPrivate(room) || Math.hypot(q.x - to.x, q.y - to.y) < MEET_IN)
    )
  }
  const mayGoTo = (me: Player, to: Player) => askedFor(me, to) || inOpenCall(to, me)
  /** A phone may go into a private room with a live meeting, a call already on, or someone who asked for it. */
  const roomOpenTo = (me: Player, room: string) => {
    if (meetings.liveIn(room, me.oid)) return true
    if (meetings.visible().some(mt => mt.room === room && meetings.isLive(mt))) return true
    const here = [...players.values()].filter(q => q.id !== me.id && roomAt(q.x, q.y) === room)
    if (here.filter(q => !offCall(q)).length >= 2) return true
    return here.some(q => askedFor(me, q))
  }
  /** `me` answered someone's wave (waved back, or is coming over): their phone may now Go to `me`. */
  const answerWave = (me: Player, to: Player | undefined): boolean => {
    if (!to) return false
    const k = to.id + '>' + me.id
    if (!recent(wavedAt.get(k))) return false
    wavedAt.delete(k)
    answeredAt.set(k, now())
    sendBoth(to.id, { t: 'cango', id: me.id, name: me.name })
    // their phones always get it; a desktop with the Office in focus shows the toast instead
    pushTo(
      to.oid,
      { title: `${me.name} waved back`, body: 'Open the Office and tap Go', tag: 'wave' },
      { skipDesktop: desktopFocused(to.oid) }
    )
    return true
  }

  // ---- what the walker sees while a phone rings ------------------------------------------------
  /** Walk-up rings in progress: `${phone}>${walker}` -> when it started. */
  const ringingNow = new Map<string, number>()
  /** `${phone}>${walker}` -> the last walk-up ring or Call, for the 30 s limit. */
  const callAt = new Map<string, number>()
  const startWalkerRing = (p: Player, w: Player) => {
    const k = p.id + '>' + w.id
    ringingNow.set(k, now())
    callAt.set(k, now())
    send(sockets.get(w.id), {
      t: 'ringing',
      id: p.id,
      name: p.name,
      alerts: !!push?.has(p.oid),
      open: sockets.has(p.id) && !hiddenIds.has(p.id),
    })
  }
  const endWalkerRing = (phoneId: number, walkerId: number, result: 'answered' | 'none') => {
    if (!ringingNow.delete(phoneId + '>' + walkerId)) return
    const p = players.get(phoneId)
    send(sockets.get(walkerId), { t: 'ringres', id: phoneId, name: p?.name ?? 'They', result })
  }

  const broadcastProfile = (p: Player) => {
    const { token: _t, kn: _k, ...pub } = p
    broadcast({ t: 'profile', player: pub })
  }
  /**
   * A person's call moved to another device but kept the same id: everyone else still holds a connection to the old device,
   * which only dies on its own after several seconds. Tell them to drop it and set up a new one with the new device now.
   */
  const resyncCalls = (p: Player) => broadcast({ t: 'resync', id: p.id }, p.id)

  /**
   * A phone answers a call from someone (they walked up or waved): it joins that person's call.
   * In a room with its own call that is the room (phoneGo's rules); out in the open the phone's
   * avatar is put beside them, so the walk-up call that laptops use includes it.
   */
  const phoneTo = (ws: WebSocket, me: Player, to: Player | undefined) => {
    if (!me.phone || held.has(me.id) || !to || to.id === me.id || !sockets.has(to.id)) return
    if (!mayGoTo(me, to))
      return send(ws, {
        t: 'notice',
        text: `Wave at ${to.name} first. Go appears once they wave back.`,
      })
    phoneBeside(ws, me, to)
    if (me.pcall && roomAt(me.x, me.y) === roomAt(to.x, to.y))
      endWalkerRing(me.id, to.id, 'answered')
  }
  const phoneBeside = (ws: WebSocket, me: Player, to: Player) => {
    const room = roomAt(to.x, to.y)
    if (room === null) return
    if (isPrivate(room)) return phoneGo(ws, me, room)
    const was = roomAt(me.x, me.y)
    if (was !== room || Math.hypot(me.x - to.x, me.y - to.y) >= MEET_IN) {
      let best: { x: number; y: number } | null = null
      let bd = Infinity
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const x = (Math.floor(to.x / tile) + dx) * tile + tile / 2
          const y = (Math.floor(to.y / tile) + dy) * tile + tile / 2
          const d = Math.hypot(x - to.x, y - to.y)
          const taken = [...players.values()].some(
            q => q.id !== me.id && Math.hypot(q.x - x, q.y - y) < tile * 0.7
          )
          if (d < 20 || d >= MEET_IN - 8 || taken || !freeAt(x, y) || roomAt(x, y) !== room)
            continue
          if (d < bd) {
            bd = d
            best = { x, y }
          }
        }
      if (!best) return send(ws, { t: 'notice', text: `There is no room beside ${to.name}` })
      leaveAllGames(me.id)
      me.x = best.x
      me.y = best.y
      me.sit = ''
      me.lm = now()
      if (recordings && was !== room) {
        recordings.left(was, me, false)
        recEntered(room, me)
      }
      send(ws, { t: 'seated', x: me.x, y: me.y, sit: '', meeting: '' })
      relayMove(me)
    }
    me.pcall = true
    positionsFile.save()
    broadcastProfile(me)
    pruneLocks()
  }

  // ---- phones ring ---------------------------------------------------------------------------
  // A phone is never pulled into a call: it rings, and Answer joins (phoneTo, phoneGo, mseatme).
  const ringPhone = (p: Player, ring: Ring) => {
    // a phone on its own, or the phone open alongside this person's desktop
    const ph = p.phone ? sockets.get(p.id) : companions.get(p.id)
    if (!p.phone && !ph) return
    const msg: ServerMessage = {
      t: 'ring',
      kind: ring.kind,
      name: ring.meeting ? ring.meeting.title : (ring.from?.name ?? 'Someone'),
      ...(ring.from ? { from: ring.from.id } : {}),
      ...(ring.room !== undefined ? { room: ring.room } : {}),
      ...(ring.meeting ? { meeting: ring.meeting.id, title: ring.meeting.title } : {}),
    }
    if (ring.from) rangAt.set(p.id + '>' + ring.from.id, now())
    if (ring.kind === 'walkup' && ring.from)
      slackNote(p.oid, ring.from, { kind: 'ring', desk: !!p.desk })
    send(ph, msg)
    if (ring.kind === 'walkup' && ring.from && !ring.from.phone) startWalkerRing(p, ring.from)
    // the Office is not open on that phone (app closed, or in the background): a push alert too
    if (phoneAway(p)) {
      pending.set(p.oid, { msg, at: now() })
      pushTo(p.oid, ringPush(p, ring))
    }
    // a walk-up keeps ringing (and pushing) until they join or the walker leaves
    if (ring.kind === 'walkup' && ring.from)
      walkupPings.set(p.id + '>' + ring.from.id, {
        phone: p.id,
        oid: p.oid,
        walker: ring.from.id,
        start: now(),
        last: now(),
        ring,
      })
  }
  type Ring = { kind: RingKind; from?: Player; room?: string | null; meeting?: Meeting }
  /** The alert text for a ring. */
  const ringPush = (p: Player, ring: Ring): PushMessage => {
    const r = ring.room ? roomName(ring.room) : ''
    const who = ring.from?.name ?? 'Someone'
    const text: Record<RingKind, PushMessage> = {
      walkup: {
        title: `${who} ${p.desk ? 'is at your desk' : 'wants to talk'}`,
        body: 'Tap to join the call',
        tag: 'walkup',
      },
      wave: { title: `${who} waved at you`, body: 'Open the Office to answer', tag: 'wave' },
      knock: {
        title: `${who} is knocking`,
        body: r || 'Open the Office to let them in',
        tag: 'knock',
      },
      meeting: {
        title: `${ring.meeting?.title ?? 'A meeting'} is starting`,
        body: r ? `In ${r}` : 'Open the Office to join',
        tag: 'meeting',
      },
    }
    return text[ring.kind]
  }
  /** The Office is not open and in front of this person's phone (closed, in the background, or the phone beside a hidden desktop). */
  const phoneAway = (p: Player) =>
    p.phone ? !sockets.has(p.id) || hiddenIds.has(p.id) : companionHidden.has(p.id)
  /** Walk-ups still ringing: `${phone}>${walker}` -> when it began, the last push, and what to say. */
  const walkupPings = new Map<
    string,
    { phone: number; oid: string; walker: number; start: number; last: number; ring: Ring }
  >()
  /** Phones in the background (the page says so): rings go out as push alerts too. */
  const hiddenIds = new Set<number>()
  /** Desktop tabs in the background (the page says so). */
  const deskHidden = new Set<number>()
  /** This person has the Office open and in front of them (a phone that is visible, or a desktop that is visible and not idle). */
  const lookingAt = (p: Player) =>
    sockets.has(p.id) &&
    (p.phone
      ? !hiddenIds.has(p.id)
      : !deskHidden.has(p.id) && now() - (lastAct.get(p.id) ?? -Infinity) < ACTIVE_MS)
  /** The last ring for each person while their Office was not open: shown when they open it (90 s). */
  const pending = new Map<string, { msg: ServerMessage; at: number }>()
  const lastPush = new Map<string, number>()
  const pushTo = (oid: string, msg: PushMessage, opts?: { skipDesktop?: boolean }) => {
    if (!push || !push.has(oid)) return
    const key = oid + ':' + msg.tag
    if (now() - (lastPush.get(key) ?? -Infinity) < 8000) return // one alert per kind per 8 s
    lastPush.set(key, now())
    void push.notify(oid, msg, opts)
  }
  /** The person has the Office open and in front of them on a desktop (visible, not idle). */
  const desktopFocused = (oid: string) => onlineByOid(oid).some(p => !p.phone && lookingAt(p))
  /** The Office is open and visible on one of their phones (on its own, or beside the desktop). */
  const phoneVisible = (oid: string) =>
    onlineByOid(oid).some(
      p => (p.phone && lookingAt(p)) || (companions.has(p.id) && !companionHidden.has(p.id))
    )
  /**
   * Every wave at someone reaches their phones as a push alert, whether the laptop is open, hidden, idle or
   * the person is not in the Office at all ("I may have the Office open on my laptop but I'm going out").
   * A desktop that has the Office in focus is skipped: it shows the toast. The ring waits for the phone to
   * open (90 s) unless a phone is already showing it. Their Slack opt-out stays on the Slack message only;
   * turning on alerts is their own opt-in to this.
   */
  const waveAlert = (oid: string, from: Player) => {
    if (!push?.has(oid)) return
    if (!phoneVisible(oid))
      pending.set(oid, {
        msg: {
          t: 'ring',
          kind: 'wave',
          name: from.name,
          from: from.id,
          room: roomAt(from.x, from.y),
        },
        at: now(),
      })
    const msg = {
      title: `${from.name} waved at you`,
      body: 'Open the Office to answer',
      tag: 'wave',
    }
    pushTo(oid, msg, { skipDesktop: desktopFocused(oid) })
    waveRings.set(oid, { msg, start: now(), last: now() })
  }
  /** Waves nobody has answered yet: the phone is pushed again until they open the Office or a minute passes. */
  const waveRings = new Map<string, { msg: PushMessage; start: number; last: number }>()
  /** Walk-ups: phone id + walker id -> since when they have been beside it, and the pairs already rung. */
  const nearSince = new Map<string, number>()
  const rung = new Set<string>()
  /** When each person last walked (server clock): only someone who walked over can ring a phone. */
  const movedAt = new Map<number, number>()
  const ringClock = now
  const tickRings = () => {
    const t = now()
    waveRings.forEach((w, oid) => {
      if (t - w.start > 60e3 || phoneVisible(oid) || desktopFocused(oid)) {
        waveRings.delete(oid)
        return
      }
      if (t - w.last < 12e3) return
      w.last = t
      pushTo(oid, w.msg, { skipDesktop: false })
    })
    ringingNow.forEach((at, k) => {
      if (t - at < RING_TIMEOUT_MS) return
      const [a, b] = k.split('>').map(Number)
      endWalkerRing(a, b, 'none')
    })
    walkupPings.forEach((w, k) => {
      const p = players.get(w.phone)
      const q = players.get(w.walker)
      const room = p ? roomAt(p.x, p.y) : null
      const near =
        !!p &&
        !!q &&
        room !== null &&
        roomAt(q.x, q.y) === room &&
        (isPrivate(room) || Math.hypot(p.x - q.x, p.y - q.y) < MEET_OUT)
      if (!p || !q || !near || p.pcall || !sockets.has(q.id) || t - w.start > WALKUP_RING_MS) {
        walkupPings.delete(k)
        if (p && pending.get(p.oid)?.msg.t === 'ring') pending.delete(p.oid)
        return
      }
      rangAt.set(w.phone + '>' + w.walker, t) // Go stays open for as long as it rings
      if (phoneAway(p) && t - w.last >= PUSH_REPEAT_MS) {
        w.last = t
        const msg = pending.get(p.oid)?.msg
        pending.set(p.oid, {
          msg: msg ?? { t: 'ring', kind: 'walkup', name: q.name, from: q.id, room },
          at: t,
        })
        pushTo(p.oid, ringPush(p, w.ring))
      }
    })
    const phones = [...players.values()].filter(
      p => p.phone && (sockets.has(p.id) || parked.has(p.id))
    )
    const seen = new Set<string>()
    phones.forEach(p => {
      const room = roomAt(p.x, p.y)
      players.forEach(q => {
        if (q.phone || q.guest || q.id === p.id || !sockets.has(q.id)) return
        const key = p.id + '-' + q.id
        const same = room !== null && roomAt(q.x, q.y) === room
        const d = Math.hypot(p.x - q.x, p.y - q.y)
        if (!same || (!isPrivate(room) && d >= (rung.has(key) ? MEET_OUT : MEET_IN))) return // gone: next visit rings again
        seen.add(key)
        if (p.pcall) {
          rung.add(key) // already talking: when the call ends, they do not ring it again
          return
        }
        if (rung.has(key)) return
        if (!nearSince.has(key)) {
          // already there (arrived in the office beside it, or sitting at the next desk): no ring this visit
          if (q.sit || !(t - (movedAt.get(q.id) ?? -Infinity) < 5000)) return void rung.add(key)
          nearSince.set(key, t)
        }
        if (t - (nearSince.get(key) ?? t) < RING_DWELL_MS) return
        rung.add(key)
        if (!q.sit) ringPhone(p, { kind: 'walkup', from: q, room }) // sat down at their own desk: not a call
      })
    })
    nearSince.forEach((_, k) => !seen.has(k) && nearSince.delete(k))
    rung.forEach(k => !seen.has(k) && rung.delete(k))
  }
  const ringTimer = setInterval(tickRings, 500)
  ringTimer.unref?.()

  const handleMeeting = (ws: WebSocket, me: Player, m: ClientMessage): void => {
    const fail = (text: string) => send(ws, { t: 'notice', text })
    if (m.t === 'mpeople') {
      send(ws, { t: 'mpeople', people: [...people().values()] })
      return
    }
    if (m.t === 'mseatme') {
      const mt = meetings.get(m.id)
      if (!mt || !meetings.isLive(mt) || !meetings.going(mt, me.oid) || held.has(me.id)) return
      seatDirectly(ws, me, mt)
      return
    }
    const t = now()
    if (t - (me.lmt || 0) < 1000) return fail('One moment, then try again')
    me.lmt = t
    const msg = m as Record<string, unknown>
    let res: Meeting | { error: string }
    const was = m.t === 'mupdate' ? meetings.get(m.id) : undefined
    const prev = was ? { ...was, attendees: { ...was.attendees }, names: { ...was.names } } : null
    if (m.t === 'mcreate' || m.t === 'mupdate') {
      const names = nameMap()
      const input = parseMeetingInput(msg, t, names)
      if ('error' in input) return fail(input.error)
      res =
        m.t === 'mcreate'
          ? meetings.create(input, me.oid, names)
          : meetings.update(m.id, input, me.oid, names)
    } else if (m.t === 'mcancel') res = meetings.cancel(m.id, me.oid, isOwnerPlayer(me))
    else if (m.t === 'mrsvp') res = meetings.rsvp(m.id, me.oid, m.rsvp)
    else return
    if ('error' in res) return fail(res.error)
    const action = (
      { mcreate: 'create', mupdate: 'update', mcancel: 'cancel', mrsvp: 'rsvp' } as const
    )[m.t]
    send(ws, { t: 'mok', id: res.id, action })
    const guests = Object.keys(res.attendees)
    if (m.t === 'mcreate') mailMeeting(res, [res.organizer, ...guests], 'invite')
    if (m.t === 'mcancel') {
      // deleted for everyone: off every list, its room free, no reminder or start; calendars get a cancel
      mailMeeting(
        res,
        [res.organizer, ...guests],
        'cancel',
        res.organizer === me.oid ? undefined : me.name
      )
      if (res.started && locks.has(res.room)) broadcast({ t: 'locks', locks: lockState() })
      const cancelled = res.id
      guestLinks.links.forEach(l => {
        if (l.meetingId === cancelled) endLink(l, 'deleted')
      })
    }
    if (m.t === 'mupdate' && prev) {
      // calendars follow the edit: changed details to everyone still on it, invites to new
      // people, a cancel to anyone taken off; a guest-list-only edit leaves the rest alone
      const before = new Set(Object.keys(prev.attendees))
      const changed = (['title', 'agenda', 'room', 'startAt', 'endAt'] as const).some(
        k => prev[k] !== res[k]
      )
      if (changed) mailMeeting(res, [res.organizer, ...guests.filter(o => before.has(o))], 'update')
      mailMeeting(
        res,
        guests.filter(o => !before.has(o)),
        'invite'
      )
      const gone = [...before].filter(o => !(o in res.attendees))
      if (gone.length)
        mailMeeting({ ...res, names: { ...prev.names, ...res.names } }, gone, 'removed')
    }
    pushMeetings()
    tickMeetings() // a meeting created for right now starts at once
  }

  const handle = (ws: WebSocket, me: Player, m: ClientMessage): void => {
    if (!PASSIVE.has(m.t)) lastAct.set(me.id, now())
    if (companions.get(me.id) === ws) {
      // the phone open alongside this person's desktop: alerts, chat, status and waves; a call moves to it
      if (m.t === 'vis') {
        if (m.hidden) companionHidden.add(me.id)
        else companionHidden.delete(me.id)
        return
      }
      if (m.t === 'profile') m = { t: 'profile', presence: m.presence, status: m.status }
      else if (m.t === 'phonego') {
        const to = m.to !== undefined ? players.get(Number(m.to)) : undefined
        const room = String(m.room ?? '')
        const ok = to
          ? to.id !== me.id && sockets.has(to.id) && mayGoTo(me, to)
          : isPrivate(room) && roomOpenTo(me, room)
        if (!ok) {
          if (to)
            send(ws, {
              t: 'notice',
              text: `Wave at ${to.name} first. Go appears once they wave back.`,
            })
          return
        }
        handoff(me, ws)
      } else if (m.t === 'mseatme') {
        const mt = meetings.get(m.id)
        if (!mt || !meetings.isLive(mt) || !meetings.going(mt, me.oid)) return
        handoff(me, ws)
      } else if (m.t === 'phonetake') {
        // "Use this phone": the desktop lets go and the phone stays where the person is, in the call that is on there
        const room = roomAt(me.x, me.y)
        const inCall =
          room !== null &&
          [...players.values()].some(
            q =>
              q.id !== me.id &&
              sockets.has(q.id) &&
              roomAt(q.x, q.y) === room &&
              (isPrivate(room) || Math.hypot(me.x - q.x, me.y - q.y) < MEET_OUT)
          )
        handoff(me, ws)
        if (inCall) {
          me.pcall = true
          broadcastProfile(me)
        }
        return
      } else if (!COMPANION_OK.has(m.t)) return
    }
    switch (m.t) {
      case 'act':
        return // the page saw a click, key or mouse move: noted above
      case 'slackwaves':
        waves?.setSlackWaves(me.oid, m.on !== false)
        send(ws, {
          t: 'slackwaves',
          on: waves?.slackWaves(me.oid) ?? true,
          available: !!waves?.slackOn,
        })
        return
      case 'join':
        return // already joined
      case 'move': {
        if (me.phone) {
          send(ws, { t: 'snap', x: me.x, y: me.y }) // a phone has no map: it is placed by the server only
          return
        }
        const spot = held.get(me.id)
        if (spot) {
          send(ws, { t: 'snap', x: spot.x, y: spot.y }) // at the table until the match ends
          return
        }
        const nx = Number(m.x)
        const ny = Number(m.y)
        const now = Date.now()
        const dt = Math.min(1, (now - (me.lm || now)) / 1000)
        me.lm = now
        if (
          !Number.isFinite(nx) ||
          !Number.isFinite(ny) ||
          nx < 0 ||
          ny < 0 ||
          nx > map.cols * tile ||
          ny > map.rows * tile ||
          Math.hypot(nx - me.x, ny - me.y) > 520 * dt + 80
        ) {
          send(ws, { t: 'snap', x: me.x, y: me.y })
          return
        }
        if (keptOut(roomAt(nx, ny), me)) {
          send(ws, { t: 'snap', x: me.x, y: me.y })
          send(ws, {
            t: 'notice',
            text: `The ${map.rooms.find(r => r.id === roomAt(nx, ny))?.name ?? 'room'} is for moderators only`,
          })
          return
        }
        const l = lockAt(roomAt(nx, ny))
        if (l && !isAllowed(roomAt(nx, ny), me, l)) {
          send(ws, { t: 'snap', x: me.x, y: me.y })
          return
        }
        const was = roomAt(me.x, me.y)
        if (l) allow(l, me) // in by meeting invite: stays allowed after the meeting ends
        if (Math.hypot(nx - me.x, ny - me.y) > 0.5) movedAt.set(me.id, ringClock())
        me.x = nx
        me.y = ny
        positionsFile.save()
        const now2 = roomAt(me.x, me.y)
        if (recordings && was !== now2) {
          recordings.left(was, me, false)
          recEntered(now2, me)
        }
        const g = watching(me.id)
        if (g && !nearTable(me, g)) {
          closeGame(me.id, g) // walked away from the table
          send(ws, { t: 'gameclosed', game: g })
        }
        relayMove(me)
        pruneLocks()
        return
      }
      case 'lock': {
        const room = roomAt(me.x, me.y)
        const desk = deskOf(room)
        if (desk && claims[desk] && !isOwner(room, me)) {
          send(ws, { t: 'notice', text: 'Only the owner of this office can lock it' })
          return
        }
        if (isPrivate(room) && !locks.has(room)) {
          const inside = [...players.values()].filter(p => roomAt(p.x, p.y) === room)
          locks.set(room, {
            owner: me.id,
            ownerToken: me.token,
            allowed: new Set(inside.map(p => p.id)),
            tokens: new Set(inside.map(p => p.token)),
          })
          locksFile.save()
          broadcast({ t: 'locks', locks: lockState() })
        }
        return
      }
      case 'unlock': {
        const room = roomAt(me.x, me.y)
        const l = lockAt(room)
        const desk = deskOf(room)
        if (l && desk && claims[desk] && !isOwner(room, me)) {
          send(ws, { t: 'notice', text: 'Only the owner of this office can unlock it' })
          return
        }
        if (l && room !== null && isAllowed(room, me, l)) {
          locks.delete(room)
          locksFile.save()
          broadcast({ t: 'locks', locks: lockState() })
        }
        return
      }
      case 'knock': {
        const room = String(m.room)
        if (!locks.has(room)) return
        me.kn = me.kn || {}
        if (Date.now() - (me.kn[room] || 0) < 5000) return // 1 knock / 5s / room
        me.kn[room] = Date.now()
        toRoom(room, { t: 'knock', id: me.id, name: me.name, room })
        new Set(
          [...players.values()].filter(p => roomAt(p.x, p.y) === room).map(p => p.oid)
        ).forEach(oid => slackNote(oid, me, { kind: 'knock', room: roomName(room) }))
        players.forEach(p => {
          if ((p.phone || companions.has(p.id)) && !p.pcall && roomAt(p.x, p.y) === room)
            ringPhone(p, { kind: 'knock', from: me, room })
        })
        return
      }
      case 'admit': {
        const room = roomAt(me.x, me.y)
        const l = lockAt(room)
        if (l && isAllowed(room, me, l)) {
          const id = Number(m.id)
          const guest = players.get(id)
          if (guest) allow(l, guest)
          else l.allowed.add(id)
          locksFile.save()
          broadcast({ t: 'locks', locks: lockState() })
          send(sockets.get(id), { t: 'admitted', room })
        }
        return
      }
      case 'profile': {
        if (m.name !== undefined) {
          me.name = clip(m.name, 24) || me.name
          send(ws, { t: 'admin', admin: isAdmin(me), owner: isOwnerPlayer(me) })
        }
        if (m.avatar) me.avatar = cleanAvatar(m.avatar)
        if (oneOf(PRESENCES, m.presence)) me.presence = m.presence
        if (m.sit !== undefined) {
          let s: SitDirection | '' = oneOf(SIT_DIRECTIONS, m.sit) ? m.sit : ''
          if (s) {
            const room = roomAt(me.x, me.y)
            const l = lockAt(room)
            const tx = Math.floor(me.x / tile)
            const ty = Math.floor(me.y / tile)
            const taken = [...players.values()].some(
              p =>
                p.id !== me.id &&
                p.sit &&
                Math.floor(p.x / tile) === tx &&
                Math.floor(p.y / tile) === ty
            )
            if ((l && !isAllowed(room, me, l)) || taken) {
              s = ''
              send(ws, { t: 'seatdenied' })
            }
          }
          me.sit = s
        }
        if (m.status !== undefined) me.status = clip(m.status, 40)
        if (m.mic !== undefined) me.mic = !!m.mic
        if (m.cam !== undefined) me.cam = !!m.cam
        if (m.scr !== undefined) me.scr = !!m.scr
        if (m.pcall === false && me.phone)
          me.pcall = false // the phone's call ended (or it hung up)
        // back after a restart, still in the call it had (the server forgot): only in a meeting room that is open to it
        else if (m.pcall === true && me.phone && !me.pcall) {
          const room = roomAt(me.x, me.y)
          if (room && isPrivate(room) && roomOpenTo(me, room)) me.pcall = true
        }
        if (me.phone && m.sit !== undefined) me.sit = '' // placed by the server only
        if (m.sit !== undefined || m.presence !== undefined || m.status !== undefined)
          positionsFile.save()
        const accountId = accountIds.get(me)
        if (accountId && !testPlayers.has(me) && (m.name !== undefined || m.avatar)) {
          accounts.saveProfile(accountId, { name: me.name, avatar: me.avatar })
        }
        const { token: _t, kn: _k, ...pub } = me
        broadcast({ t: 'profile', player: pub })
        return
      }
      case 'micinfo': {
        // which microphone and processing a call really uses, for "my voice is quiet" reports (no audio, just settings)
        const flag = (v: unknown): string => (typeof v === 'boolean' ? (v ? 'on' : 'off') : '?')
        const num = (v: unknown): string =>
          typeof v === 'number' && Number.isFinite(v) ? String(v) : '?'
        console.log(
          `[mic] ${clip(me.name, 24)}: "${clip(m.label, 80).replace(/[\r\n"]/g, ' ')}" agc=${flag(m.autoGainControl)} ns=${flag(m.noiseSuppression)} ec=${flag(m.echoCancellation)} rate=${num(m.sampleRate)} ch=${num(m.channelCount)} boost=${flag(m.boost)} denoise=${typeof m.denoise === 'string' ? clip(m.denoise, 12).replace(/[^a-z]/g, '') || '?' : '?'}`
        )
        return
      }
      case 'chat': {
        const text = clip(m.text, CHAT_MAX)
        const room = roomAt(me.x, me.y)
        // Attachments: files this person uploaded from this room and has not posted yet.
        const files: FileMeta[] = []
        if (Array.isArray(m.files)) {
          for (const id of m.files.slice(0, MAX_FILES_PER_MESSAGE)) {
            const f = chatFiles.get(id)
            if (f && !f.posted && f.by === me.oid && f.room === (room ?? '') && !files.includes(f))
              files.push(f)
          }
        }
        if (!text && !files.length) return
        const msg: ChatMessage = {
          id: me.id,
          by: me.oid,
          name: me.name,
          av: me.avatar,
          room,
          text,
          at: Date.now(),
          ...(files.length ? { files: files.map(chatFiles.toChatFile) } : {}),
        }
        if (files.length) {
          const here = [...players.values()].filter(p => roomAt(p.x, p.y) === room)
          chatFiles.post(
            files.map(f => f.id),
            [...new Set([me.oid, ...here.map(p => p.oid)])]
          )
        }
        if (isPrivate(room)) {
          const log = (chatLog[room] = chatLog[room] || [])
          log.push(msg)
          if (log.length > CHAT_KEEP) log.splice(0, log.length - CHAT_KEEP)
          chatFile.save()
        }
        toRoom(room, { t: 'chat', ...msg })
        return
      }
      case 'chathist': {
        // history is only sent to someone standing in that room right now (so locked rooms stay private)
        const room = roomAt(me.x, me.y)
        const saved = isPrivate(room)
        send(ws, { t: 'history', room, saved, msgs: saved ? roomHistory(room) : [] })
        return
      }
      case 'glink':
        handleGuestLink(ws, me, m)
        return
      case 'goals': {
        if (!Array.isArray(m.goals) || !isAdmin(me)) return
        goals = m.goals
          .slice(0, 20)
          .map((g: unknown) => {
            const r = isRecord(g) ? g : {}
            return { text: clip(r.text, 80), done: !!r.done }
          })
          .filter(g => g.text)
        goalsFile.save()
        broadcast({ t: 'goals', goals })
        return
      }
      case 'claim':
      case 'unclaim': {
        const id = String(m.desk)
        const name = firstName(me.name)
        const same = (c: DeskClaim | undefined) => claimOwner(c, me)
        if (!deskIds.has(id) || !name) return
        // Desks are given out by moderators: nobody else claims or gives one up.
        if (!canDecorate(me)) {
          send(ws, { t: 'claimdenied', desk: id })
          return
        }
        if (m.t === 'claim') {
          if (claims[id] && !same(claims[id])) {
            send(ws, { t: 'claimdenied', desk: id })
            return
          }
          Object.keys(claims).forEach(k => {
            if (same(claims[k])) delete claims[k]
          })
          claims[id] = { name, owner: me.oid }
        } else if (same(claims[id])) {
          delete claims[id]
        } else {
          return
        }
        claimsFile.save()
        broadcast({ t: 'claims', claims })
        return
      }
      case 'assign': {
        // A moderator gives a desk to anyone on the team (oid), or frees it (oid null).
        const id = String(m.desk)
        if (!deskIds.has(id)) return
        if (!canDecorate(me)) {
          send(ws, { t: 'claimdenied', desk: id })
          return
        }
        if (m.oid === null || m.oid === '') delete claims[id]
        else {
          const who = people().get(String(m.oid))
          const name = who && firstName(who.name)
          if (!who || !name) return
          Object.keys(claims).forEach(k => {
            if (claims[k].owner === who.oid) delete claims[k] // one desk per person
          })
          claims[id] = { name, owner: who.oid }
        }
        claimsFile.save()
        broadcast({ t: 'claims', claims })
        return
      }
      case 'deskstyle': {
        const id = String(m.desk)
        if (!deskIds.has(id)) return
        if (!canDecorate(me)) {
          send(ws, { t: 'deskstyledenied', desk: id, text: 'Only moderators can customize desks' })
          return
        }
        if (m.style === null) delete deskStyles[id]
        else {
          const st = cleanDeskStyle(m.style)
          if (!st) return
          deskStyles[id] = st
        }
        deskStylesFile.save()
        broadcast({ t: 'deskstyles', styles: deskStyles })
        return
      }
      case 'wave': {
        const now = Date.now()
        if (now - (me.lw || 0) < 1500) return
        me.lw = now
        let to = m.to !== undefined ? players.get(Number(m.to)) : undefined
        if (to?.guest) to = undefined // a guest gets no waves, alerts or Slack notes
        // A desk card waves at its owner by public id: online, it is a normal wave; away, it waits for them.
        const wanted = typeof m.oid === 'string' ? m.oid : ''
        if (!to && wanted && wanted !== me.oid) {
          to = onlineByOid(wanted)[0]
          if (!to) {
            if (people().has(wanted)) {
              waves?.keep(wanted, { oid: me.oid, name: me.name })
              slackNote(wanted, me, { kind: 'wave' })
              waveAlert(wanted, me)
            }
            send(ws, { t: 'react', id: me.id, emoji: '👋' })
            return
          }
        }
        const myRoom = roomAt(me.x, me.y)
        const reply = answerWave(me, to) // waving back: their phone may Go to me now
        if (to && to.id !== me.id) waveAlert(to.oid, me) // every wave also reaches their phones
        if (to && to.id !== me.id) wavedAt.set(me.id + '>' + to.id, ringClock()) // the office clock (`now` here is the rate limit's)
        sockets.forEach((s, id) => {
          const p = players.get(id)
          if (!p || id === me.id) return
          const near = roomAt(p.x, p.y) === myRoom
          if (near || (to && id === to.id)) send(s, { t: 'react', id: me.id, emoji: '👋' })
          if (to ? id === to.id : near) send(s, { t: 'wave', from: me.id, name: me.name })
        })
        if (to && !reply && (to.phone || companions.has(to.id)) && !to.pcall)
          ringPhone(to, { kind: 'wave', from: me, room: myRoom })
        if (to) slackNote(to.oid, me, { kind: 'wave' }) // in the Office or not, the toast stays as it is
        send(ws, { t: 'react', id: me.id, emoji: '👋' })
        return
      }
      case 'comeover': {
        const now = Date.now()
        if (now - (me.lc || 0) < 1000) return
        me.lc = now
        const to = players.get(Number(m.to))
        answerWave(me, to) // coming over answers their wave too
        if (to) sendBoth(to.id, { t: 'comeover', from: me.id, name: me.name })
        return
      }
      case 'react':
        broadcast({ t: 'react', id: me.id, emoji: clip(m.emoji, 8) })
        return
      case 'gopen':
      case 'gclose':
      case 'gjoin':
      case 'gleave':
      case 'gready':
      case 'gcpu':
      case 'glevel':
      case 'glen':
      case 'ginput':
        try {
          handleGame(ws, me, m)
        } catch (err) {
          console.error('game message failed', err)
        }
        return
      case 'recstart': {
        const room = roomAt(me.x, me.y)
        if (!recordings) return
        if (!canRecord(me)) {
          send(ws, { t: 'notice', text: 'Only moderators can start a recording' })
          return
        }
        if (room === null || !RECORD_ROOMS.has(room)) {
          send(ws, {
            t: 'notice',
            text: 'Recording works in the offices and meeting rooms, not out here',
          })
          return
        }
        if (guestsIn(room).length) {
          send(ws, { t: 'notice', text: 'Recording is off while a guest is in the call' })
          return
        }
        const r = recordings.start(room, roomName(room), { id: me.id, name: me.name })
        if (!r.ok) send(ws, { t: 'notice', text: r.reason })
        return
      }
      case 'recstop': {
        // only a moderator, from the call or from anywhere in the office
        if (!recordings || !canRecord(me)) return
        const here = roomAt(me.x, me.y)
        const room = typeof m.room === 'string' && RECORD_ROOMS.has(m.room) ? m.room : here
        if (room === null) return
        recordings.stop(room, { id: me.id, name: me.name })
        return
      }
      case 'mute': {
        const target = players.get(Number(m.id))
        const refused = muteRefusal(me, target)
        if (refused || !target) {
          send(ws, { t: 'notice', text: refused ?? 'That person is not here' })
          return
        }
        target.mic = false
        const { token: _t, kn: _k, ...pub } = target
        broadcast({ t: 'profile', player: pub })
        send(sockets.get(target.id), { t: 'muted', by: me.name })
        send(ws, { t: 'notice', text: `You muted ${target.name}` })
        return
      }
      case 'recfail': {
        recordings?.failed(roomAt(me.x, me.y), me)
        return
      }
      case 'mcreate':
      case 'mupdate':
      case 'mcancel':
      case 'mrsvp':
      case 'mseatme':
      case 'mpeople':
        handleMeeting(ws, me, m)
        return
      case 'bye':
        leaving.add(me)
        return
      case 'vis':
        if (!me.phone) {
          // a desktop tab in the background: a wave at them also goes out as a push alert (waveAlert)
          if (m.hidden) deskHidden.add(me.id)
          else deskHidden.delete(me.id)
          return
        }
        if (m.hidden) lastAct.delete(me.id)
        if (m.hidden) hiddenIds.add(me.id)
        else hiddenIds.delete(me.id)
        return
      case 'phonego':
        if (m.to !== undefined) phoneTo(ws, me, players.get(Number(m.to)))
        else phoneGo(ws, me, String(m.room ?? ''))
        return
      case 'ringend':
        // the phone declined, or let the ring run out: the walker sees "No answer"
        if (me.phone) {
          walkupPings.delete(me.id + '>' + Number(m.from)) // declined: no more alerts for this visit
          endWalkerRing(me.id, Number(m.from), 'none')
        }
        return
      case 'call': {
        // a desktop beside someone on a phone rings it on purpose (the walk-up ring did not fire, or went unanswered)
        const to = players.get(Number(m.to))
        if (me.phone || !to || !to.phone || to.id === me.id) return
        if (!sockets.has(to.id) && !parked.has(to.id)) return
        const room = roomAt(me.x, me.y)
        const beside =
          room !== null &&
          roomAt(to.x, to.y) === room &&
          (isPrivate(room) || Math.hypot(me.x - to.x, me.y - to.y) < MEET_OUT)
        if (!beside) return send(ws, { t: 'notice', text: `Walk up to ${to.name} to call them` })
        if (to.pcall) return send(ws, { t: 'notice', text: `${to.name} is already in a call` })
        const k = to.id + '>' + me.id
        const last = callAt.get(k)
        if (last !== undefined && now() - last < CALL_GAP_MS)
          return send(ws, {
            t: 'notice',
            text: `You just rang ${to.name}. Try again in ${Math.ceil((CALL_GAP_MS - (now() - last)) / 1000)} s`,
          })
        rung.add(to.id + '-' + me.id) // this visit has rung: the walk-up check does not ring it again
        ringPhone(to, { kind: 'walkup', from: me, room })
        return
      }
      case 'signal': {
        const to = Number(m.to)
        const tp = players.get(to)
        const bye = isRecord(m.data) && !!m.data.bye
        if (tp && (roomAt(tp.x, tp.y) === roomAt(me.x, me.y) || bye)) {
          send(sockets.get(to), { t: 'signal', from: me.id, data: m.data })
        }
        return
      }
    }
  }

  // ---- Guest links ------------------------------------------------------------------------------
  // A member in a meeting room makes a link; someone outside the team opens it on the public guest
  // address, types a name and is placed in that room's call. The guest is a player like anyone in the
  // room (so every member page calls them the usual way) but their socket only ever receives their own
  // call: the people in it, signalling, the room chat from when they arrived, and the end. Nothing about
  // a guest is saved: no positions, no activity, no meeting invites, no recordings, no Slack or alerts.
  // The link dies when the room has had no member for a minute, when it is ended, when a live meeting
  // it was made in is deleted, or after 4 hours; then its guests are cut off and their chat is deleted.
  interface GuestConn {
    ws: WebSocket
    link: string
    room: string
    joinedAt: number
    roster: string
  }
  const guestLinks = createGuestLinks(now)
  const guestEmptyMs = (config.testMode && Number(process.env.GUEST_EMPTY_MS)) || GUEST_EMPTY_MS
  const GUEST_FILE = join(config.dataDir, 'guests.live')
  const guestOf = new Map<number, GuestConn>()
  const guestSock = new WeakMap<WebSocket, number>()
  const guestsOn = (link: string) => [...guestOf.values()].filter(g => g.link === link).length
  const guestsIn = (room: string | null) =>
    [...guestOf.entries()].filter(([, g]) => g.room === room).map(([id]) => id)
  /** Rooms a guest may be brought into: the private (meeting) rooms. */
  const guestRoom = (room: string | null): room is string => isPrivate(room)
  const canEndAnyLink = (p: Player) => isAdmin(p) || isOwnerPlayer(p) || canRecord(p)
  const raw = (ws: WebSocket, msg: ServerMessage) => {
    if (ws.readyState === 1) ws.send(JSON.stringify(msg))
  }
  const chatView = (m: ChatMessage & { guest?: boolean }, gid: number) => ({
    t: 'chat' as const,
    id: m.id,
    name: m.name,
    text: m.text || (m.files?.length ? '(shared a file)' : ''),
    at: m.at,
    mine: m.id === gid,
    guest: !!m.guest,
  })
  /** A room's chat for members: what is saved, plus what guests said (memory only), in time order. */
  const roomHistory = (room: string): ChatMessage[] =>
    [...(chatLog[room] || []), ...(guestLinks.chatIn(room) as unknown as ChatMessage[])].sort(
      (a, b) => a.at - b.at
    )
  const rosterOf = (gid: number): GuestPeer[] => {
    const me = players.get(gid)
    if (!me) return []
    const room = roomAt(me.x, me.y)
    return [...players.values()]
      .filter(q => q.id !== gid && roomAt(q.x, q.y) === room && !(q.phone && !q.pcall))
      .map(q => ({
        id: q.id,
        name: q.name,
        mic: !!q.mic,
        cam: !!q.cam,
        scr: !!q.scr,
        guest: !!q.guest,
        avatar: q.avatar,
      }))
  }
  const rosterDue = new Set<number>()
  const sendRoster = (gid: number) => {
    const g = guestOf.get(gid)
    if (!g) return
    const people = rosterOf(gid)
    const key = JSON.stringify(people)
    if (key === g.roster) return
    g.roster = key
    raw(g.ws, { t: 'groster', people })
  }
  const rosterSoon = (gid: number) => {
    if (rosterDue.has(gid)) return
    rosterDue.add(gid)
    setTimeout(() => {
      rosterDue.delete(gid)
      sendRoster(gid)
    }, 50)
  }
  /** The filter on everything the office sends to a guest's socket. */
  const toGuest = (ws: WebSocket, gid: number, msg: ServerMessage): void => {
    const g = guestOf.get(gid)
    if (!g) return
    switch (msg.t) {
      case 'signal':
        if (rosterOf(gid).some(q => q.id === msg.from)) raw(ws, msg)
        return
      case 'resync':
      case 'muted':
      case 'gwelcome':
      case 'groster':
      case 'gend':
      case 'gerror':
        raw(ws, msg)
        return
      case 'chat':
        if (msg.room === g.room) raw(ws, chatView(msg as unknown as ChatMessage, gid) as never)
        return
      case 'history':
        if (msg.room === g.room)
          raw(ws, {
            t: 'history',
            room: g.room,
            saved: true,
            msgs: roomHistory(g.room)
              .filter(m => m.at >= g.joinedAt)
              .map(m => chatView(m, gid)) as never,
          })
        return
      case 'joined':
      case 'left':
      case 'move':
      case 'profile':
        rosterSoon(gid)
        return
      default:
        return // the map, other rooms, meetings, people, locks, games, recordings: never for a guest
    }
  }
  const linkInfo = (l: GuestLink, me: Player): GuestLinkInfo => ({
    id: l.id,
    byName: l.byName,
    until: l.expiresAt,
    guests: guestsOn(l.id),
    mine: l.by === me.oid,
    can: l.by === me.oid || canEndAnyLink(me),
    ...(l.by === me.oid && opts.guestUrl ? { url: opts.guestUrl(l.token) } : {}),
  })
  const sendLinks = (ws: WebSocket, me: Player, made?: GuestLink) => {
    const room = roomAt(me.x, me.y)
    send(ws, {
      t: 'glinks',
      room: room ?? '',
      links: guestRoom(room) ? guestLinks.inRoom(room).map(l => linkInfo(l, me)) : [],
      ...(made && opts.guestUrl ? { made: made.id, url: opts.guestUrl(made.token) } : {}),
    })
  }
  /** Tells every member in the room what guest links it has now. */
  const pushLinks = (room: string) =>
    [...players.values()].forEach(p => {
      if (!p.guest && roomAt(p.x, p.y) === room) {
        const ws = sockets.get(p.id)
        if (ws) sendLinks(ws, p)
      }
    })
  const handleGuestLink = (ws: WebSocket, me: Player, m: ClientMessage) => {
    if (m.t !== 'glink' || me.guest) return
    const room = roomAt(me.x, me.y)
    if (m.op === 'list') return sendLinks(ws, me)
    if (m.op === 'end') {
      const l = guestLinks.links.get(String(m.id ?? ''))
      if (!l || !(l.by === me.oid || canEndAnyLink(me))) {
        send(ws, {
          t: 'notice',
          text: 'Only the person who made that link, or an admin, can end it',
        })
        return
      }
      endLink(l, 'revoked')
      return sendLinks(ws, me)
    }
    if (m.op !== 'create') return
    if (!opts.guestUrl) return send(ws, { t: 'notice', text: 'Guest links are not set up here' })
    if (!guestRoom(room))
      return send(ws, {
        t: 'notice',
        text: 'Guest links work in meeting rooms. Walk into one first',
      })
    if (me.phone && !me.pcall) return send(ws, { t: 'notice', text: 'Join the call first' })
    const t = now()
    if (t - (me.lgl || 0) < 2000) return
    me.lgl = t
    if (guestLinks.inRoom(room).length >= LINKS_PER_ROOM)
      return send(ws, {
        t: 'notice',
        text: `This room already has ${LINKS_PER_ROOM} guest links. End one first`,
      })
    const live = meetings.visible().find(mt => mt.room === room && meetings.isLive(mt, t))
    const l = guestLinks.create(room, me.oid, me.name, live?.id)
    console.log(`guest link ${l.id} made in ${room}`)
    sendLinks(ws, me, l)
    pushLinks(room)
  }
  /** A guest leaves the map and the call for good (nothing about them is remembered). */
  const dropGuest = (gid: number, code?: number, why?: string) => {
    const g = guestOf.get(gid)
    guestOf.delete(gid)
    rosterDue.delete(gid)
    if (g) {
      guestSock.delete(g.ws)
      if (why) raw(g.ws, { t: 'gend', why })
      try {
        g.ws.close(code ?? 1000)
      } catch {
        // already closed
      }
    }
    if (!players.has(gid)) return
    players.delete(gid)
    sockets.delete(gid)
    lastAct.delete(gid)
    broadcast({ t: 'left', id: gid })
    if (g) pushLinks(g.room)
  }
  const endLink = (l: GuestLink, why: GuestEndReason) => {
    for (const [gid, g] of [...guestOf.entries()]) if (g.link === l.id) dropGuest(gid, 4000, why)
    const hadChat = guestLinks.chat.some(c => c.link === l.id)
    guestLinks.remove(l.id)
    if (hadChat)
      toRoom(l.room, { t: 'history', room: l.room, saved: true, msgs: roomHistory(l.room) })
    console.log(`guest link ${l.id} ended (${why})`)
    pushLinks(l.room)
  }
  /** Ends links whose time is up, whose room has had no member for a minute, or whose meeting was deleted. */
  const tickGuests = () => {
    const t = now()
    for (const l of [...guestLinks.links.values()]) {
      if (t >= l.expiresAt) {
        endLink(l, 'expired')
        continue
      }
      const mt = l.meetingId ? meetings.get(l.meetingId) : undefined
      if (l.meetingId && (!mt || mt.cancelled)) {
        endLink(l, 'deleted')
        continue
      }
      const member = [...players.values()].some(
        p =>
          !p.guest &&
          roomAt(p.x, p.y) === l.room &&
          (sockets.has(p.id) || inGrace.has(p.id)) &&
          !(p.phone && !p.pcall)
      )
      if (member) l.emptySince = undefined
      else if (l.emptySince === undefined) l.emptySince = t
      else if (t - l.emptySince >= guestEmptyMs) endLink(l, 'ended')
    }
  }
  const guestTimer = setInterval(tickGuests, 1000)
  guestTimer.unref?.()
  {
    const n = guestLinks.restore(GUEST_FILE, opts.guestKey ?? null)
    if (n) console.log(`restart: ${n} guest link${n === 1 ? '' : 's'} carried over`)
  }

  /** Limits per guest socket: one join try per 2 s, 120 messages a second, one chat line per 0.5 s. */
  const guestMsgs = createLimiter(120, 1000)
  /**
   * A socket on the guest address. It can do nothing until it joins with a live link token and a name;
   * after that only signalling, chat, its mic/camera state and leaving.
   */
  const onGuestConnection = (ws: WebSocket, tries: { ok: () => boolean; bad: () => void }) => {
    ws.on('error', () => {})
    let gid: number | undefined
    let lastJoin = 0
    let lastChat = 0
    const sockKey = randomBytes(8).toString('hex')
    ws.on('message', async (data: RawData) => {
      if (!guestMsgs.hit(sockKey)) return ws.close(1008)
      let m: Record<string, unknown>
      try {
        const v: unknown = JSON.parse(String(data))
        if (!isRecord(v) || typeof v.t !== 'string') return
        m = v
      } catch {
        return
      }
      if (gid === undefined) {
        if (m.t !== 'gjoin' || now() - lastJoin < 2000) return
        lastJoin = now()
        if (!tries.ok()) {
          raw(ws, {
            t: 'gerror',
            text: 'Too many tries. Wait a few minutes and open the link again.',
          })
          return ws.close(1008)
        }
        const l = guestLinks.byToken(m.token)
        if (!l) {
          tries.bad()
          raw(ws, { t: 'gend', why: 'expired' })
          return ws.close(4000)
        }
        const name = cleanGuestName(m.name)
        if (!name) return raw(ws, { t: 'gerror', text: 'Type your name to join' })
        if (guestsOn(l.id) >= GUESTS_PER_LINK)
          return raw(ws, {
            t: 'gerror',
            text: 'This call already has as many guests as one link allows.',
          })
        const room = map.rooms.find(r => r.id === l.room)
        if (!room) return
        const token = `guest:${randomBytes(16).toString('hex')}`
        const spot =
          nearestFree(room.spot[0] * tile + tile / 2, room.spot[1] * tile + tile / 2) ??
          ({ x: room.spot[0] * tile + tile / 2, y: room.spot[1] * tile + tile / 2 } as const)
        const p: Player = {
          id: nextId++,
          token,
          oid: oidOf(token),
          name: `Guest · ${name}`,
          avatar: cleanAvatar({}),
          x: spot.x,
          y: spot.y,
          presence: 'available',
          status: '',
          mic: false,
          cam: false,
          guest: true,
        }
        // credentials for the relay first: if the link died meanwhile, nobody is added
        const iceServers = opts.guestIce
          ? await opts.guestIce(`guest-${l.id}-${p.id}`, l.expiresAt)
          : []
        if (!guestLinks.links.has(l.id) || ws.readyState !== 1) return ws.close(4000)
        gid = p.id
        guestOf.set(p.id, { ws, link: l.id, room: l.room, joinedAt: now(), roster: '' })
        guestSock.set(ws, p.id)
        players.set(p.id, p)
        sockets.set(p.id, ws)
        recordings?.stop(l.room, null, 'A guest joined the call')
        raw(ws, {
          t: 'gwelcome',
          id: p.id,
          name,
          room: roomName(l.room),
          until: l.expiresAt,
          iceServers,
        })
        broadcast({ t: 'joined', player: toPublic(p) }, p.id)
        sendRoster(p.id)
        pushLinks(l.room)
        console.log(`guest joined on link ${l.id}`)
        return
      }
      const me = players.get(gid)
      const g = guestOf.get(gid)
      if (!me || !g) return
      switch (m.t) {
        case 'signal': {
          const to = Number(m.to)
          if (!rosterOf(gid).some(q => q.id === to)) return
          send(sockets.get(to), { t: 'signal', from: gid, data: m.data })
          return
        }
        case 'chat': {
          const text = clip(m.text, 1000).trim()
          if (!text || now() - lastChat < 500) return
          lastChat = now()
          const msg = {
            id: gid,
            by: me.oid,
            name: me.name,
            av: me.avatar,
            room: g.room,
            text,
            at: Date.now(),
            guest: true,
          }
          guestLinks.addChat({ link: g.link, room: g.room, msg })
          toRoom(g.room, { t: 'chat', ...msg })
          return
        }
        case 'chathist':
          toGuest(ws, gid, { t: 'history', room: g.room, saved: true, msgs: [] })
          return
        case 'profile': {
          if (m.mic !== undefined) me.mic = !!m.mic
          if (m.cam !== undefined) me.cam = !!m.cam
          broadcast({ t: 'profile', player: toPublic(me) })
          return
        }
        case 'bye':
          dropGuest(gid, 1000)
          return
      }
    })
    ws.on('close', () => {
      if (gid !== undefined && guestOf.get(gid)?.ws === ws) dropGuest(gid)
    })
  }

  /** What the phone open alongside a desktop may send (the rest belongs to the desktop, which has the avatar). */
  const COMPANION_OK: ReadonlySet<string> = new Set([
    'profile',
    'wave',
    'comeover',
    'react',
    'chat',
    'chathist',
    'admit',
    'mcreate',
    'mupdate',
    'mcancel',
    'mrsvp',
    'mpeople',
    'phonego',
    'mseatme',
  ])
  /** Phones signing out: they leave for real instead of staying at the desk. */
  const leaving = new WeakSet<Player>()
  const onConnection = (ws: WebSocket, opened: Account): void => {
    ws.on('message', (raw: RawData) => {
      const m = parseClientMessage(raw)
      if (!m) return
      const me = wsPlayer.get(ws)
      if (!me) {
        // Looked up again here: access may have been switched off since the socket opened.
        const account = accounts.findById(opened.id)
        if (!account || account.sessionEpoch !== opened.sessionEpoch) signOutSocket(ws)
        else if (m.t === 'join') {
          const p = joinPlayer(ws, m, account)
          wsPlayer.set(ws, p)
          lastAct.set(p.id, now())
        }
        return
      }
      handle(ws, me, m)
    })
    openedAt.set(ws, Date.now())
    ws.on('close', (code: number) => {
      const me = wsPlayer.get(ws)
      const after = ((Date.now() - (openedAt.get(ws) ?? Date.now())) / 1000).toFixed(0)
      console.log(`ws close ${me?.oid ?? '-'} code=${code} after=${after}s`)
      if (!me || players.get(me.id) !== me) return
      if (companions.get(me.id) === ws) {
        // the phone open alongside the desktop closed: the desktop is still the person
        companions.delete(me.id)
        companionHidden.delete(me.id)
        return
      }
      if (sockets.get(me.id) !== ws) return // replaced, or the call moved to the phone: that socket is the person now
      if (!me.phone && companions.has(me.id)) {
        accounts.touch(opened.id)
        return toPhone(me) // the desktop closed: the phone that is still open carries on (phone badge)
      }
      lastAct.delete(me.id)
      deskHidden.delete(me.id)
      if (me.phone && me.desk && atMySeat(me) && !leaving.has(me)) {
        // the phone app closed (screen locked, app switched): it stays at its desk for laptops to walk over to
        sockets.delete(me.id)
        hiddenIds.delete(me.id)
        recordings?.left(roomAt(me.x, me.y), me, true)
        me.pcall = false
        me.mic = false
        me.cam = false
        me.scr = false
        parked.set(me.id, now() + PARK_MS)
        remember(me)
        positionsFile.save()
        accounts.touch(opened.id)
        broadcastProfile(me)
        return
      }
      accounts.touch(opened.id)
      if (graceMs > 0 && !leaving.has(me)) {
        // held on the map for the grace: a reconnect resumes them and nobody sees a leave or a join
        sockets.delete(me.id)
        inGrace.set(me.id, now() + graceMs)
        remember(me)
        positionsFile.save()
        return
      }
      dropPlayer(me)
    })
  }
  /** Someone is gone for real: off the map, out of games and recordings, and everyone is told. */
  const dropPlayer = (me: Player) => {
    inGrace.delete(me.id)
    remember(me)
    positionsFile.save()
    players.delete(me.id)
    sockets.delete(me.id)
    movedAt.delete(me.id)
    hiddenIds.delete(me.id)
    deskHidden.delete(me.id)
    lastAct.delete(me.id)
    leaveAllGames(me.id)
    recordings?.left(roomAt(me.x, me.y), me, true)
    broadcast({ t: 'left', id: me.id })
    pruneLocks()
  }
  /** Ends the grace of people who did not come back. */
  const tickHeld = () =>
    inGrace.forEach((until, id) => {
      if (now() < until) return
      const p = players.get(id)
      inGrace.delete(id)
      if (!p || sockets.has(id)) return
      console.log(`grace expired ${p.oid}`)
      dropPlayer(p)
    })
  const heldTimer = setInterval(tickHeld, 1000)
  heldTimer.unref?.()

  // A restart within LIVE_MAX_AGE_MS of the last stop: everyone who was online is held again with their own id,
  // so their pages resume (same id, calls kept) instead of leaving and joining.
  {
    type LivePlayer = Player & { accountId?: number; parkedUntil?: number }
    const saved = readJson<{ at?: number; nextId?: number; players?: LivePlayer[] } | null>(
      LIVE_FILE,
      null
    )
    const fresh =
      !!saved && Number.isFinite(saved.at) && Date.now() - (saved.at as number) < LIVE_MAX_AGE_MS
    if (saved && fresh && graceMs > 0) {
      let n = 0
      for (const raw of Array.isArray(saved.players) ? saved.players : []) {
        if (
          !isRecord(raw) ||
          !Number.isInteger(raw.id) ||
          typeof raw.token !== 'string' ||
          !Number.isFinite(raw.x) ||
          !Number.isFinite(raw.y)
        )
          continue
        const { accountId, parkedUntil, ...p } = raw
        players.set(p.id, p)
        if (typeof accountId === 'number') accountIds.set(p, accountId)
        if (typeof parkedUntil === 'number') parked.set(p.id, parkedUntil)
        else inGrace.set(p.id, now() + graceMs)
        nextId = Math.max(nextId, p.id + 1)
        n++
      }
      if (Number.isInteger(saved.nextId)) nextId = Math.max(nextId, saved.nextId as number)
      console.log(`restart: holding ${n} people from before the stop for ${graceMs / 1000} s`)
    }
  }
  const saveLive = () =>
    writeJsonAtomic(LIVE_FILE, {
      at: Date.now(),
      nextId,
      players: [...players.values()]
        .filter(p => !testPlayers.has(p) && !p.guest)
        .map(p => ({ ...p, accountId: accountIds.get(p), parkedUntil: parked.get(p.id) })),
    })

  const signOutSocket = (ws: WebSocket | undefined) => {
    send(ws, { t: 'signedout' })
    ws?.close()
  }
  const playersOf = (accountId: number) =>
    [...players.values()].filter(p => accountIds.get(p) === accountId)

  /** Public ids of an account: one per open tab, and its own account id as a fallback while it is offline. */
  const oidsOfAccount = (accountId: number): string[] => {
    const a = accounts.findById(accountId)
    return [...playersOf(accountId).map(p => p.oid), ...(a ? [oidOf(tokenOf(a))] : [])]
  }

  /** Everyone signed in right now with what they are doing, one entry per person (desktop and phone together). */
  const activityNow = (): Seen[] => {
    const t = now()
    const live = meetings.visible().filter(mt => meetings.isLive(mt, t))
    const on = [...players.values()].filter(p => sockets.has(p.id) && !p.guest)
    const rank: Record<Mark, number> = { i: 1, a: 2, c: 3, m: 4 }
    const best = new Map<string, Seen>()
    for (const p of on) {
      const room = roomAt(p.x, p.y)
      const talking = p.phone
        ? !!p.pcall
        : on.some(
            q =>
              q.oid !== p.oid &&
              (!q.phone || q.pcall) &&
              room !== null &&
              roomAt(q.x, q.y) === room &&
              (isPrivate(room) || Math.hypot(p.x - q.x, p.y - q.y) < MEET_IN)
          )
      const mark: Mark = live.some(mt => mt.room === room)
        ? 'm'
        : talking
          ? 'c'
          : t - (lastAct.get(p.id) ?? 0) < ACTIVE_MS && p.presence !== 'away'
            ? 'a'
            : 'i'
      const was = best.get(p.oid)
      if (!was || rank[mark] > rank[was.mark])
        best.set(p.oid, { oid: p.oid, name: p.name, mark, room })
    }
    return [...best.values()]
  }

  return {
    activityNow,
    calendarFile,
    liveMeetings: () => meetings.visible().filter(mt => meetings.isLive(mt)),
    onConnection,
    onGuestConnection,
    /** Ends guest links that are due now (tests; the server also checks every second). */
    tickGuests,
    /** Guest links alive right now (tests and the shutdown check). */
    guestLinkCount: () => guestLinks.links.size,
    recordings,
    chatFiles,
    /** The public id of this account's person standing in `room` ('' = outside every room); null when nobody is.
     * `oid` picks the right one when the same account has several people in that room (test identities). */
    uploaderIn: (accountId: number, room: string, oid?: string): string | null => {
      const here = playersOf(accountId).filter(p => (roomAt(p.x, p.y) ?? '') === room)
      return (here.find(p => p.oid === oid) ?? here[0])?.oid ?? null
    },
    /** May this account read the file? The uploader before it is posted; afterwards the people who were in the room,
     * and, for rooms that keep their chat, whoever is standing in that room now. */
    canReadFile: (accountId: number, f: FileMeta): boolean => {
      const mine = oidsOfAccount(accountId)
      if (mine.includes(f.by)) return true
      if (!f.posted) return false
      if (f.members.some(o => mine.includes(o))) return true
      return (
        isPrivate(f.room || null) &&
        playersOf(accountId).some(p => roomAt(p.x, p.y) === f.room && !keptOut(f.room, p))
      )
    },
    /** True for an account with the admin role (Drive setup is admin only). */
    isAdminAccount: (accountId: number) => accounts.findById(accountId)?.role === 'admin',
    /** On the MODERATORS list: they record and connect Google Drive. */
    isRecorderAccount: isRecorder,
    /** Everyone who has ever signed in, so colleagues can see who is in and who was last. */
    team: (): TeamMember[] =>
      accounts.list().map(a => ({
        oid: oidOf(tokenOf(a)),
        name: a.name,
        avatar: a.avatar,
        lastSeenAt: a.lastSeenAt,
      })),
    /** Walks someone out: their page returns to the sign-in screen. */
    signOut: (accountId: number) =>
      playersOf(accountId).forEach(p => {
        unpark(p.id)
        const c = companions.get(p.id)
        companions.delete(p.id)
        signOutSocket(c)
        signOutSocket(sockets.get(p.id))
      }),
    /** Runs the meeting clock now (tests; the server also runs it every second). */
    tickMeetings,
    /** Clears the chat of rooms that have been empty past the grace time (tests; the server runs it every 5 s). */
    tickChat,
    /** Ends graces that ran out now (tests; the server runs it every second). */
    tickHeld,
    /** True when this account may register phone alerts for that public id (its own, or its ?as= test identity online). */
    ownsOid: (account: Account, oid: string) =>
      accountOid(account) === oid ||
      (!!config.testMode && playersOf(account.id).some(p => p.oid === oid)),
    /** Checks who is beside a phone now (tests; the server also runs it twice a second). */
    tickRings,
    refreshRole: (accountId: number) =>
      playersOf(accountId).forEach(p =>
        send(sockets.get(p.id), { t: 'admin', admin: isAdmin(p), owner: isOwnerPlayer(p) })
      ),
    /** Writes everything that is saved to disk now. The shutdown hook calls it before exiting. */
    flush: () => {
      guestLinks.save(GUEST_FILE, opts.guestKey ?? null)
      try {
        saveLive()
      } catch (err) {
        console.error('could not save who is online', err)
      }
      positionsFile.save() // so the people online right now are recorded even if nothing moved
      recordings?.flush()
      chatFiles.flush()
      for (const f of [positionsFile, locksFile, chatFile, goalsFile, claimsFile, deskStylesFile])
        f.flush()
      meetings.flush()
    },
  }
}
