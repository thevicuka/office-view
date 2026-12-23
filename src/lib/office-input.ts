// Checks what a browser sends before the office acts on it: the frame itself, avatars and desk styles.
// Anything unknown is dropped, never stored.
import type { RawData } from 'ws'
import type {
  Avatar,
  BodyType,
  ClientMessage,
  ClientMessageType,
  DeskDecor,
  DeskMonitor,
  DeskMonitorColor,
  DeskStyle,
  DeskTable,
  HairStyle,
  Headwear,
  Presence,
  SitDirection,
  TopStyle,
} from '@/types'

const HEX = /^#[0-9a-f]{6}$/i
const HAIR_STYLES: readonly HairStyle[] = [
  'short',
  'long',
  'curly',
  'bald',
  'bun',
  'afro',
  'spiky',
  'buzz',
  'ponytail',
  'braids',
  'locs',
  'mohawk',
  'bob',
]
const BODY_TYPES: readonly BodyType[] = ['male', 'female']
const HEADWEAR: readonly Headwear[] = ['none', 'cap', 'backcap', 'beanie', 'bucket', 'headband']
const TOPS: readonly TopStyle[] = ['tee', 'hoodie', 'shirt', 'blazer', 'sweater', 'polo']
export const PRESENCES: readonly Presence[] = ['available', 'busy', 'focus', 'away']
export const SIT_DIRECTIONS: readonly SitDirection[] = ['u', 'd', 'l', 'r']
const MESSAGE_TYPES: ReadonlySet<string> = new Set<ClientMessageType>([
  'join',
  'move',
  'lock',
  'unlock',
  'knock',
  'admit',
  'profile',
  'chat',
  'chathist',
  'goals',
  'claim',
  'unclaim',
  'deskstyle',
  'assign',
  'wave',
  'comeover',
  'react',
  'signal',
  'gopen',
  'gclose',
  'gjoin',
  'gleave',
  'gready',
  'gcpu',
  'glevel',
  'glen',
  'ginput',
  'recstart',
  'recstop',
  'recfail',
  'mute',
  'mcreate',
  'mupdate',
  'mcancel',
  'mrsvp',
  'mseatme',
  'mpeople',
  'phonego',
  'phonetake',
  'ringend',
  'call',
  'micinfo',
  'slackwaves',
  'act',
  'bye',
  'vis',
  'glink',
])
const DESK_TABLES: readonly DeskTable[] = ['white', 'oak', 'walnut', 'black', 'glass']
const DESK_MONITORS: readonly DeskMonitor[] = ['single', 'dual', 'ultrawide', 'laptop', 'none']
const DESK_MONITOR_COLORS: readonly DeskMonitorColor[] = ['black', 'white', 'silver', 'grey']
/** Things that stand on the desk top (at most DESK_TOP_MAX, they share four spots) and on the floor beside it. */
const DESK_TOP_DECOR: readonly DeskDecor[] = [
  'plant',
  'lamp',
  'mug',
  'books',
  'cactus',
  'photo',
  'headphones',
]
const DESK_FLOOR_DECOR: readonly DeskDecor[] = ['beanbag', 'floorplant']
const DESK_TOP_MAX = 4
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null
export const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  (list as readonly unknown[]).includes(v)
export const clip = (s: unknown, n: number): string => String(s ?? '').slice(0, n)
export const firstName = (n: unknown): string =>
  String(n || '')
    .trim()
    .split(/\s+/)[0]
    .slice(0, 16)
/** A desk style from a browser, or null when it is not one. Unknown decor is dropped, repeats too. */
export const cleanDeskStyle = (input: unknown): DeskStyle | null => {
  if (!isRecord(input)) return null
  if (!oneOf(DESK_TABLES, input.table) || !oneOf(DESK_MONITORS, input.monitor)) return null
  const asked = Array.isArray(input.decor) ? input.decor : []
  const top = DESK_TOP_DECOR.filter(d => asked.includes(d)).slice(0, DESK_TOP_MAX)
  const floor = DESK_FLOOR_DECOR.filter(d => asked.includes(d))
  const st: DeskStyle = { table: input.table, monitor: input.monitor, decor: [...top, ...floor] }
  if (oneOf(DESK_MONITOR_COLORS, input.monitorColor) && input.monitorColor !== 'black')
    st.monitorColor = input.monitorColor
  return st
}

export const cleanAvatar = (input: unknown): Avatar => {
  const a = isRecord(input) ? input : {}
  const color = (v: unknown) => (typeof v === 'string' && HEX.test(v) ? v : undefined)
  return {
    skin: color(a.skin),
    hair: color(a.hair),
    shirt: color(a.shirt),
    style: oneOf(HAIR_STYLES, a.style) ? a.style : 'short',
    body: oneOf(BODY_TYPES, a.body) ? a.body : undefined,
    hat: oneOf(HEADWEAR, a.hat) && a.hat !== 'none' ? a.hat : undefined,
    hatColor: color(a.hatColor),
    top: oneOf(TOPS, a.top) ? a.top : undefined,
    pants: color(a.pants),
  }
}

/** Parses one frame. Anything that is not an object with a known `t` is ignored, as before. */
export const parseClientMessage = (raw: RawData): ClientMessage | null => {
  let m: unknown
  try {
    m = JSON.parse(String(raw))
  } catch {
    return null
  }
  if (!isRecord(m) || typeof m.t !== 'string' || !MESSAGE_TYPES.has(m.t)) return null
  return m as ClientMessage
}
