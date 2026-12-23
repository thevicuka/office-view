// Guest links: a member gives someone outside the team a temporary link to one meeting room's call.
// Everything here lives in memory. A deploy restart is the one exception: the live links are written
// encrypted (AES-256-GCM, key from SESSION_SECRET, never stored next to the file) for the new process,
// which reads the file once and deletes it at once (stale after 2 minutes: then it is only deleted).
// No guest name, IP address or token is ever logged; log lines name a link only by its short id.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'
import { readFileSync, rmSync, writeFileSync, renameSync } from 'node:fs'

/** Hard cap on a link's life, whatever happens in the meeting. */
export const GUEST_LINK_MAX_MS = 4 * 3600e3
/** The room has had no member in it for this long: the meeting is over and the link dies. */
export const GUEST_EMPTY_MS = 60e3
export const GUESTS_PER_LINK = 4
export const LINKS_PER_ROOM = 5
const LIVE_MAX_AGE_MS = 2 * 60e3

export type GuestEndReason = 'revoked' | 'expired' | 'ended' | 'deleted'

export interface GuestLink {
  /** Short public id: the only thing about a link that is ever logged or shown in member lists. */
  id: string
  /** The secret in the link (256 random bits, base64url). Only the creator and the guest ever see it. */
  token: string
  room: string
  /** The scheduled meeting that was live in the room when the link was made, if any. */
  meetingId?: string
  /** Public office id and name of the member who made it. */
  by: string
  byName: string
  createdAt: number
  expiresAt: number
  /** When the room last became empty of members (undefined while a member is in it). */
  emptySince?: number
}

/** A chat message sent by a guest: kept only in memory, deleted with the link. */
export interface GuestChat {
  link: string
  room: string
  msg: Record<string, unknown> & { at: number; by: string }
}

const b64url = (b: Buffer) => b.toString('base64url')
export const newToken = (): string => b64url(randomBytes(32))
export const newLinkId = (): string => randomBytes(6).toString('hex')
const TOKEN = /^[A-Za-z0-9_-]{43}$/

/** Constant-time compare of two tokens (both are short strings). */
const sameToken = (a: string, b: string): boolean => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export const createGuestLinks = (now: () => number = Date.now) => {
  const links = new Map<string, GuestLink>()
  const chat: GuestChat[] = []

  const live = (l: GuestLink | undefined, t = now()): l is GuestLink => !!l && t < l.expiresAt

  return {
    links,
    chat,
    create: (room: string, by: string, byName: string, meetingId?: string): GuestLink => {
      const t = now()
      const link: GuestLink = {
        id: newLinkId(),
        token: newToken(),
        room,
        ...(meetingId ? { meetingId } : {}),
        by,
        byName,
        createdAt: t,
        expiresAt: t + GUEST_LINK_MAX_MS,
      }
      links.set(link.id, link)
      return link
    },
    /** The live link this token opens, or undefined (unknown, malformed or past its 4 hours). */
    byToken: (token: unknown): GuestLink | undefined => {
      if (typeof token !== 'string' || !TOKEN.test(token)) return undefined
      for (const l of links.values()) if (sameToken(l.token, token) && live(l)) return l
      return undefined
    },
    inRoom: (room: string) => [...links.values()].filter(l => l.room === room),
    /** Removes the link and every chat message its guests sent. Returns the rooms whose chat changed. */
    remove: (id: string): boolean => {
      const had = links.delete(id)
      for (let i = chat.length - 1; i >= 0; i--) if (chat[i].link === id) chat.splice(i, 1)
      return had
    },
    chatIn: (room: string) => chat.filter(c => c.room === room).map(c => c.msg),
    addChat: (c: GuestChat) => {
      chat.push(c)
      if (chat.length > 400) chat.splice(0, chat.length - 400)
    },
    /** Encrypted hand-over to the next process on a deploy restart. Nothing is written without a key. */
    save: (file: string, key: Buffer | null) => {
      try {
        rmSync(file, { force: true })
        if (!key || !links.size) return
        const iv = randomBytes(12)
        const c = createCipheriv('aes-256-gcm', key, iv)
        const body = Buffer.concat([
          c.update(JSON.stringify({ at: Date.now(), links: [...links.values()], chat })),
          c.final(),
        ])
        const tmp = `${file}.${process.pid}.tmp`
        writeFileSync(tmp, Buffer.concat([iv, c.getAuthTag(), body]), { mode: 0o600 })
        renameSync(tmp, file)
      } catch (err) {
        console.error('guest links: could not hand over', err instanceof Error ? err.message : err)
      }
    },
    /** Reads the hand-over once and deletes the file, whatever is in it. */
    restore: (file: string, key: Buffer | null): number => {
      let raw: Buffer
      try {
        raw = readFileSync(file)
      } catch {
        return 0
      }
      rmSync(file, { force: true })
      if (!key || raw.length < 29) return 0
      try {
        const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12))
        d.setAuthTag(raw.subarray(12, 28))
        const j = JSON.parse(
          Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8')
        ) as { at?: number; links?: GuestLink[]; chat?: GuestChat[] }
        if (!Number.isFinite(j.at) || Date.now() - (j.at as number) > LIVE_MAX_AGE_MS) return 0
        const t = now()
        for (const l of j.links ?? []) {
          if (typeof l?.id !== 'string' || typeof l.token !== 'string' || !(t < l.expiresAt))
            continue
          links.set(l.id, { ...l, emptySince: undefined })
        }
        for (const c of j.chat ?? []) if (links.has(c?.link)) chat.push(c)
        return links.size
      } catch {
        return 0
      }
    },
  }
}
export type GuestLinks = ReturnType<typeof createGuestLinks>

/** Key for the restart hand-over, derived from the session secret (which lives only in the server's .env). */
export const guestKey = (secret: string | undefined): Buffer | null =>
  secret ? createHash('sha256').update(`guest-links:${secret}`).digest() : null

/**
 * Fixed-window limiter keyed by an opaque string (the caller hashes IPs). Memory only; entries expire with
 * their window, so no address outlives ten minutes here.
 */
export const createLimiter = (max: number, windowMs: number, now: () => number = Date.now) => {
  const hits = new Map<string, { n: number; until: number }>()
  const sweep = setInterval(() => {
    const t = now()
    hits.forEach((v, k) => {
      if (v.until <= t) hits.delete(k)
    })
  }, windowMs)
  sweep.unref?.()
  return {
    /** Counts one hit; false when the key is over its limit for this window. */
    hit: (key: string): boolean => {
      const t = now()
      const h = hits.get(key)
      if (!h || h.until <= t) {
        hits.set(key, { n: 1, until: t + windowMs })
        return true
      }
      h.n++
      return h.n <= max
    },
    blocked: (key: string): boolean => {
      const h = hits.get(key)
      return !!h && h.until > now() && h.n > max
    },
    clear: () => hits.clear(),
  }
}

/** An IP address turned into a short opaque key for the limiter (salted per process, never stored). */
const SALT = randomBytes(16)
export const ipKey = (ip: string): string =>
  createHash('sha256').update(SALT).update(ip).digest('base64url').slice(0, 16)

/** A display name a guest typed: trimmed, plain characters, at most 32. */
export const cleanGuestName = (v: unknown): string =>
  String(v ?? '')
    .normalize('NFKC')
    .replace(/[\p{C}<>]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 32)
