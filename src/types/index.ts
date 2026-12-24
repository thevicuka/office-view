// Shared shapes for the presence server: map, players, auth sessions and the WebSocket protocol.
import type { ChatFile } from '@/lib/chatfiles'

// ---- Map (map.json) --------------------------------------------------------------

export interface Room {
  id: string
  x: number
  y: number
  w: number
  h: number
  name?: string
  private?: boolean
  /** Only moderators (the MODERATORS list) may enter: the Brainstorm room. */
  moderators?: boolean
  spot: [number, number]
  /** Exact floor of the room in plan pixels (one or more rectangles); used instead of the tile box when present. */
  px?: [number, number, number, number][]
}

export interface MapObject {
  id?: string
  t: string
}

/** Floor plan v3 (plan/README.md): walkable floor and solid furniture, in plan pixels. */
export interface PlanShape {
  walk: [number, number, number, number][]
  solids: [number, number, number, number][]
}

export interface OfficeMap {
  tile: number
  cols: number
  rows: number
  rooms: Room[]
  objects: MapObject[]
  plan?: PlanShape
}

// ---- Players ---------------------------------------------------------------------

export type Presence = 'available' | 'busy' | 'focus' | 'away'
export type HairStyle =
  | 'short'
  | 'long'
  | 'curly'
  | 'bald'
  | 'bun'
  | 'afro'
  | 'spiky'
  | 'buzz'
  | 'ponytail'
  | 'braids'
  | 'locs'
  | 'mohawk'
  | 'bob'
export type BodyType = 'male' | 'female'
export type Headwear = 'none' | 'cap' | 'backcap' | 'beanie' | 'bucket' | 'headband'
export type TopStyle = 'tee' | 'hoodie' | 'shirt' | 'blazer' | 'sweater' | 'polo'
export type SitDirection = 'u' | 'd' | 'l' | 'r'

export interface Avatar {
  skin?: string
  hair?: string
  shirt?: string
  style: HairStyle
  /** Picked once on the first visit; changed only in Profile. Missing on older saved looks. */
  body?: BodyType
  hat?: Headwear
  hatColor?: string
  top?: TopStyle
  pants?: string
}

/** Why a phone rings: someone stayed beside it, waved at it, knocked on its room, or its meeting started. */
export type RingKind = 'walkup' | 'wave' | 'knock' | 'meeting'

export interface Player {
  id: number
  /** Private per-browser token. Never broadcast; `oid` is the public id derived from it. */
  token: string
  oid: string
  name: string
  avatar: Avatar
  x: number
  y: number
  presence: Presence
  status: string
  mic: boolean
  cam: boolean
  /** Sharing their screen in the current meeting. */
  scr?: boolean
  /** Joined from the phone meeting view: never in a walk-up call, only in rooms. */
  phone?: boolean
  /** A phone that is in a call right now (answered, or joined a room or meeting). Without it a phone is never in a call. */
  pcall?: boolean
  /** A phone whose home is its own desk ("Back to my seat"): it sits there, and stays there for a while when the phone app closes. */
  desk?: boolean
  sit?: SitDirection | ''
  /** Last move time (ms), for the speed check. */
  lm?: number
  /** Last knock time (ms) per room, for the 1 knock / 5 s limit. */
  kn?: Record<string, number>
  /** Last wave time (ms). */
  lw?: number
  /** Last "come over" time (ms). */
  lc?: number
  /** Last game paddle-aim input time (ms), for the rate limit. */
  lg?: number
  /** Last meeting create/edit/cancel/RSVP time (ms), for the rate limit. */
  lmt?: number
}

export type PublicPlayer = Omit<Player, 'token'>
export type ProfilePlayer = Omit<Player, 'token' | 'kn'>

/** Where a player was when they disconnected, so a reload puts them back. */
/** Where someone was and how they appeared, saved so a reload or a server restart puts them back. */
export interface LastSeen {
  x: number
  y: number
  at: number
  /** Facing of the seat they were sitting on; empty or missing when standing. */
  sit?: SitDirection | ''
  presence?: Presence
  status?: string
}

// ---- Shared office state -----------------------------------------------------------

export interface Goal {
  text: string
  done: boolean
}

export interface DeskClaim {
  name: string
  owner?: string
}

export type Claims = Record<string, DeskClaim>

/** How a moderator has dressed a desk (the MODERATORS list only). A desk with no entry keeps the plan's look. */
export type DeskTable = 'white' | 'oak' | 'walnut' | 'black' | 'glass'
export type DeskMonitor = 'single' | 'dual' | 'ultrawide' | 'laptop' | 'none'
/** The monitor's (or laptop's) body colour; no entry means black. */
export type DeskMonitorColor = 'black' | 'white' | 'silver' | 'grey'
export type DeskDecor =
  'plant' | 'lamp' | 'mug' | 'books' | 'cactus' | 'photo' | 'headphones' | 'beanbag' | 'floorplant'

export interface DeskStyle {
  table: DeskTable
  monitor: DeskMonitor
  monitorColor?: DeskMonitorColor
  decor: DeskDecor[]
}

export type DeskStyles = Record<string, DeskStyle>

export interface ChatMessage {
  id: number
  by: string
  name: string
  av: Avatar
  room: string | null
  text: string
  at: number
  /** Office notes only: a Google Drive link to a saved recording. */
  link?: string
  /** Documents and pictures shared with this message (bytes stay on the server, see lib/chatfiles.ts). */
  files?: ChatFile[]
}

export type ChatLog = Record<string, ChatMessage[]>

/** Only players inside at lock time (or admitted later) may enter a locked room. */
export interface RoomLock {
  owner: number
  allowed: Set<number>
  /** Who may be inside, by token, so it survives reloads and restarts (player ids do not). */
  tokens: Set<string>
  ownerToken?: string
  /** Set on a lock restored after a restart: it is kept, even with nobody inside, until then. */
  keepUntil?: number
}

export type LockState = Record<string, { owner: number; allowed: number[] }>

// ---- Scheduled meetings ------------------------------------------------------------

export type Rsvp = 'invited' | 'accepted' | 'declined'

/** A one-off meeting in a meeting room. People are keyed by their public office id (oid). */
export interface Meeting {
  id: string
  title: string
  agenda: string
  room: string
  /** Epoch ms, UTC. Shown in each viewer's local time. */
  startAt: number
  endAt: number
  organizer: string
  /** Invitees other than the organizer. */
  attendees: Record<string, Rsvp>
  /** Display names at the time of the invite, for people who are not online. */
  names: Record<string, string>
  createdAt: number
  cancelled: boolean
  /** Calendar invite SEQUENCE: goes up with every change, so calendars take the newest version. */
  seq?: number
  /** Each phase fires once, also across a server restart. */
  reminded: boolean
  started: boolean
  ended: boolean
}

export interface MeetingInput {
  title: string
  agenda: string
  room: string
  startAt: number
  endAt: number
  invitees: string[]
}

/** Seat for one person at the start of a meeting: tile and facing, or null to stand by the door. */
export type MeetingSeat = { tx: number; ty: number; face: SitDirection } | null

// ---- Auth ------------------------------------------------------------------------

/** Signed into the `vo_session` cookie as base64url JSON. */
export interface Session {
  /** Account id. */
  u: number
  /** Must equal the account's sessionEpoch; bumping that ends every session of the account. */
  e: number
  exp: number
  n: string
}

export interface IceServer {
  urls: string | string[]
  username?: string
  credential?: string
}

// ---- Staff accounts ------------------------------------------------------------------

export type AccountRole = 'member' | 'admin'

/** Only 'active' accounts can sign in. Accounts made by an admin or from .env are always 'active'. */
export type AccountStatus = 'pending' | 'active' | 'denied' | 'revoked'

export interface Account {
  id: number
  /** What the person signs in with (they may also use their email, when one is set). */
  username: string
  email: string | null
  name: string
  /** Null until the person has picked their look once. */
  avatar: Avatar | null
  role: AccountRole
  status: AccountStatus
  /** Signed up through Request access; the email was never verified. */
  local: boolean
  sessionEpoch: number
  lastSeenAt: number | null
}

/** One signed-up account (Request access), as the access screen lists it. */
export interface AccessRow {
  id: number
  name: string
  email: string
  status: AccountStatus
  requestedAt: number | null
  decidedAt: number | null
  /** "slack:U123" or "office:<login>" of whoever decided last. */
  decidedBy: string | null
  slackChannel: string | null
  slackTs: string | null
  slackSeenTs: string | null
}

/** One row of the team list in the People panel. */
export interface TeamMember {
  oid: string
  name: string
  avatar: Avatar | null
  lastSeenAt: number | null
}

// ---- Table tennis (Game Room) -----------------------------------------------------------

/** One frame of a click-a-table game, sent only to people who opened its panel. */
export type GameState = TableTennisState | RaceState

/** One car in an Avenue Rush race. */
export interface RaceCar {
  /** The driver's player id, or 0 for a computer car. */
  id: number
  name: string
  /** Paint and grid order. */
  slot: number
  /** Metres along the racing line from the start line (keeps growing lap after lap). */
  s: number
  /** Metres right of the centre line. */
  d: number
  /** Speed, m/s. */
  v: number
  /** 1 while boosting. */
  b: number
  /** Race clock at the finish line, seconds, or null while still racing (or did not finish). */
  fin: number | null
}

/** Avenue Rush (src/lib/games/race.ts): up to five cars, people first, computer cars fill the rest. */
export interface RaceState {
  phase: 'waiting' | 'lobby' | 'countdown' | 'racing' | 'over'
  /** Player ids holding the five seats, or null. */
  seats: (number | null)[]
  names: string[]
  cars: RaceCar[]
  /** Race clock, seconds: negative during the countdown. */
  t: number
  /** Seconds left in the lobby or on the results screen. */
  timer: number
  laps: number
  /** One lap, metres. */
  length: number
  /** Race number: changes when a new race starts. */
  n: number
  /** City id (public/race/tracks/<city>.json): the track and the look of this race. */
  city: string
  /** False until someone has picked a city since the server started. */
  picked: boolean
  /** Difficulty of the computer cars: easy, normal or hard. The host picks it with the city. */
  level: 'easy' | 'normal' | 'hard'
  /** False until someone has picked a level since the server started. */
  levelPicked: boolean
  /** Player id of the person who picks the city (the first on the grid), or null. */
  host: number | null
}

/** Something that happened in a rally, so every screen plays the same sound and effect once. */
export interface TableTennisEvent {
  /** Increasing id: a client handles each event once. */
  n: number
  /** Match clock, seconds. */
  t: number
  k: 'swing' | 'serve' | 'hit' | 'bounce' | 'net' | 'floor' | 'point' | 'win'
  /** Seat that swung, hit, served, scored or won. */
  s?: 0 | 1
  /** Contact quality of a hit, 0 to 1. */
  q?: number
  why?: 'miss' | 'out' | 'net' | 'side' | 'serve' | 'double'
  /** Ball position (metres) and velocity after and before the event. */
  p?: [number, number, number]
  v?: [number, number, number]
  vi?: [number, number, number]
}

/**
 * The 3D table tennis match. Metres on a regulation 2.74 x 1.525 table: x along it (seat 0 at -x),
 * y across, z up from the playing surface.
 */
export interface TableTennisState {
  phase: 'waiting' | 'countdown' | 'playing' | 'over'
  /** Player ids in the near (-x) and far (+x) seats, or null when free. */
  seats: [number | null, number | null]
  /** Opt-in flags: the countdown starts only when both seated players are ready. */
  ready: [boolean, boolean]
  names: [string, string]
  score: [number, number]
  winner: 0 | 1 | null
  /** Seconds left in the countdown, serve clock, point pause or win screen. */
  timer: number
  notice: string
  server: 0 | 1
  mode: 'idle' | 'serve' | 'live' | 'dead'
  /** Match clock, seconds. */
  t: number
  /** x, y, z, vx, vy, vz */
  ball: [number, number, number, number, number, number]
  /** Per seat: paddle y, paddle z, seconds into the current swing or -1. */
  pad: [[number, number, number], [number, number, number]]
  hits: number
  /** The last few rally events. */
  ev: TableTennisEvent[]
  /** The computer opponent's seat and level, when someone is playing the computer. */
  cpu: { seat: 0 | 1; level: 'easy' | 'normal' | 'hard' | 'extra' } | null
  /** The level this table plays at: the pick for two players, the computer's when playing it. */
  level: 'easy' | 'normal' | 'hard' | 'extra'
  /** First to this many points, two clear: 7 (default) or 11. */
  to: 7 | 11
}

// ---- WebSocket protocol ---------------------------------------------------------------

/**
 * Messages from browsers. Every field is `unknown` because it arrives straight from the client;
 * the handler validates or coerces each one before use.
 */
type Incoming<T extends string, K extends string = never> = { t: T } & { [P in K]?: unknown }

export type ClientMessage =
  | Incoming<'join', 'token' | 'name' | 'avatar' | 'phone'>
  | Incoming<'move', 'x' | 'y'>
  | Incoming<'lock'>
  | Incoming<'unlock'>
  | Incoming<'knock', 'room'>
  | Incoming<'admit', 'id'>
  | Incoming<
      'profile',
      'name' | 'avatar' | 'presence' | 'sit' | 'status' | 'mic' | 'cam' | 'scr' | 'pcall'
    >
  | Incoming<'chat', 'text' | 'files'>
  | Incoming<'chathist'>
  /** A ticket into the server-relayed call (src/lib/sfu.ts) named `room`. */
  | Incoming<'sfu', 'room'>
  | Incoming<'goals', 'goals'>
  | Incoming<'claim', 'desk'>
  | Incoming<'unclaim', 'desk'>
  /** A moderator dresses a desk; `style: null` puts it back to the plan's look. */
  | Incoming<'deskstyle', 'desk' | 'style'>
  /** A moderator gives a desk to someone on the team (oid), or frees it (null). */
  | Incoming<'assign', 'desk' | 'oid'>
  | Incoming<'wave', 'to' | 'oid'>
  | Incoming<'comeover', 'to'>
  | Incoming<'react', 'emoji'>
  | Incoming<'signal', 'to' | 'data'>
  | Incoming<'gopen', 'game'>
  | Incoming<'gclose'>
  | Incoming<'gjoin'>
  | Incoming<'gleave'>
  | Incoming<'gready'>
  | Incoming<'gcpu', 'level' | 'to'>
  | Incoming<'glevel', 'level'>
  | Incoming<'glen', 'to'>
  | Incoming<'ginput', 'y' | 'dir' | 'swing' | 'at' | 'py' | 'pose'>
  | Incoming<'recstart'>
  | Incoming<'recstop', 'room'>
  | Incoming<'recfail'>
  /** A moderator turns another person's mic off. */
  | Incoming<'mute', 'id'>
  /** Which microphone and voice processing a call is using; only logged, for quiet-voice reports. */
  | Incoming<
      'micinfo',
      | 'label'
      | 'echoCancellation'
      | 'noiseSuppression'
      | 'autoGainControl'
      | 'sampleRate'
      | 'channelCount'
      | 'boost'
      | 'denoise'
    >
  | Incoming<'mcreate', 'title' | 'agenda' | 'room' | 'startAt' | 'duration' | 'invitees'>
  | Incoming<'mupdate', 'id' | 'title' | 'agenda' | 'room' | 'startAt' | 'duration' | 'invitees'>
  | Incoming<'mcancel', 'id'>
  | Incoming<'mrsvp', 'id' | 'rsvp'>
  | Incoming<'mseatme', 'id'>
  | Incoming<'mpeople'>
  /** The phone meeting view: straight into a room with a call in it, beside a person (`to`), or back to the hall. */
  | Incoming<'phonego', 'room' | 'to'>
  /** The phone open beside this person's desktop takes over: the desktop lets go and the phone joins the call the desktop was in. */
  | Incoming<'phonetake'>
  /** The page is signing out: do not keep a phone at its desk. */
  | Incoming<'bye'>
  /** The phone page went to the background (or came back): rings also go out as push alerts while hidden. */
  | Incoming<'vis', 'hidden'>
  /** Turns "Slack me when I'm waved at" on or off. */
  | Incoming<'slackwaves', 'on'>
  | Incoming<'act'>
  /** A phone let a walk-up ring end without answering (Decline, or it rang out): the walker is told. */
  | Incoming<'ringend', 'from'>
  /** A desktop standing beside someone on a phone rings that phone on purpose ("Call"). */
  | Incoming<'call', 'to'>

export type ClientMessageType = ClientMessage['t']

/** Messages the server sends. */
export type ServerMessage =
  | {
      t: 'welcome'
      id: number
      /** The same person coming back inside the grace (a blip or a deploy): same id, keep calls and the map. */
      resumed?: boolean
      oid: string
      players: PublicPlayer[]
      goals: Goal[]
      locks: LockState
      claims: Claims
      admin: boolean
      /** On the OWNERS list: the page shows the admin area link. */
      owner: boolean
      deskStyles: DeskStyles
      /** A moderator: the page offers Customize desk. */
      decor: boolean
      /** A moderator: the page shows a Mute action on other people in the call. */
      mute: boolean
      /** This person has at least one device with push alerts on (the page prompts to turn them on when not). */
      pushOn: boolean
      /** This phone is open alongside a desktop of the same account: alerts and chat here, the avatar is the desktop's. */
      companion?: boolean
      /** Server-relayed calls: on, and from how many people in a call. */
      sfu: { on: boolean; min: number }
    }
  | { t: 'joined'; player: PublicPlayer }
  /** The ticket for one server-relayed call; `off` when the SFU is off or the call is not in this person's room. */
  | { t: 'sfu'; room: string; url?: string; token?: string; off?: boolean }
  | { t: 'left'; id: number }
  /** `by: 'phone'`: the same account picked up a call on its phone, so this desktop let go. */
  | { t: 'replaced'; by?: 'phone' }
  /** To a phone idle for OFFICE_PHONE_IDLE_MS: "Still in the office?" It leaves the Office unless it answers within `ms`. */
  | { t: 'stillhere'; ms: number }
  /** To a phone: it answered "Still in the office?" (or did anything), so the prompt closes. */
  | { t: 'stillok' }
  /** To a phone that did not answer "Still in the office?": it left the Office; opening it again rejoins. */
  | { t: 'idleout' }
  /** To a phone: a desktop of the same account opened, so the avatar is the desktop's and this phone only gets alerts. */
  | { t: 'companion' }
  /** To a phone: the desktop of the same account closed (or handed over), so this phone is the person again. */
  | { t: 'solo' }
  /** this person's device changed (laptop to phone and back): drop the old call connection to them and start a fresh one */
  | { t: 'resync'; id: number }
  /** To a phone: the person it waved at answered (waved back or is coming over), so Go may join them. */
  | { t: 'cango'; id: number; name: string }
  /** To a walker: the phone of the person beside them is ringing. `alerts`: they turned on phone alerts. */
  | { t: 'ringing'; id: number; name: string; alerts: boolean; open: boolean }
  /** To a walker: how that ring ended. */
  | { t: 'ringres'; id: number; name: string; result: 'answered' | 'none' }
  /** This person's sessions were ended; the page goes back to sign-in. */
  | { t: 'signedout' }
  | { t: 'snap'; x: number; y: number }
  | { t: 'move'; id: number; x: number; y: number }
  | { t: 'locks'; locks: LockState }
  | { t: 'notice'; text: string }
  /** Someone turned your mic off. You can turn it back on yourself. */
  | { t: 'muted'; by: string }
  | { t: 'knock'; id: number; name: string; room: string }
  | { t: 'admitted'; room: string | null }
  | { t: 'admin'; admin: boolean; owner: boolean }
  | { t: 'seatdenied' }
  | { t: 'profile'; player: ProfilePlayer }
  | ({ t: 'chat' } & ChatMessage)
  | { t: 'history'; room: string | null; saved: boolean; msgs: ChatMessage[] }
  | { t: 'goals'; goals: Goal[] }
  | { t: 'claims'; claims: Claims }
  | { t: 'claimdenied'; desk: string }
  | { t: 'deskstyles'; styles: DeskStyles }
  | { t: 'deskstyledenied'; desk: string; text: string }
  | { t: 'react'; id: number; emoji: string }
  | { t: 'wave'; from: number; name: string }
  /** Waves from while you were away, shown once when you open the Office. */
  | { t: 'missedwaves'; waves: { name: string; at: number; n: number }[] }
  /** Your "Slack me when I'm waved at" setting. */
  | { t: 'slackwaves'; on: boolean; available: boolean }
  /** To a phone: someone is calling (walked up, waved, knocked, or a meeting of theirs started). */
  | {
      t: 'ring'
      kind: RingKind
      from?: number
      name: string
      room?: string | null
      meeting?: string
      title?: string
    }
  | { t: 'comeover'; from: number; name: string }
  | { t: 'signal'; from: number; data: unknown }
  | { t: 'game'; game: string; state: GameState }
  | { t: 'gameclosed'; game: string; reason?: 'far' }
  /** To everyone: whether a table is in use, and by whom (shown over the table on the map). */
  | { t: 'rec'; rooms: Record<string, { by: string; at: number }>; on?: boolean; can?: boolean }
  | { t: 'recgo'; room: string; part: string; key: string; at: number }
  | { t: 'recend'; part: string }
  | {
      t: 'tablestatus'
      game: string
      playing: boolean
      names: string[] | null
      /** The table's voice call is open (someone is seated, or a race lobby is gathering). */
      voice?: boolean
      /** Seated people (not the computer): they talk freely, everyone else around the table joins as a listener. */
      ids?: number[] | null
    }
  /** Your mic stayed off: this many people around the game are already talking. */
  | { t: 'talkfull'; game: string; n: number }
  /** Every scheduled meeting from a day back onwards (sent on join and on any change). */
  | { t: 'meetings'; meetings: Meeting[] }
  /** Reminder, start (with this person's seat and walk order) or end of a meeting they are in. */
  | {
      t: 'meeting'
      phase: 'reminder' | 'start' | 'end'
      meeting: Meeting
      seat?: MeetingSeat
      order?: number
      /** Held at a game table in a match: prompt instead of walking. */
      playing?: boolean
    }
  /** The server placed you in your meeting seat (your tab was in the background). */
  | { t: 'seated'; x: number; y: number; sit: SitDirection | ''; meeting: string }
  | { t: 'mok'; id: string; action: 'create' | 'update' | 'cancel' | 'rsvp' }
  /** Everyone who can be invited: the team plus anyone online. */
  | { t: 'mpeople'; people: { oid: string; name: string; avatar: Avatar | null }[] }
