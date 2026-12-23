// Waves at people who are not in the Office are kept until they open it ("Alex waved at you").
// Every wave, knock or ring aimed at someone, in the Office or not, also goes to them as a direct message
// from the Slack bot when they have a Slack account here (the Slack app that is already installed; the token is the
// one Office access requests use). One file in DATA_DIR, $0.
import { join } from 'node:path'
import { jsonFile, readJson } from '@/lib/store'

const API = 'https://slack.com/api/'
/** At most one Slack message per sender and person in this time. */
export const DM_EVERY_MS = 10 * 60 * 1000
const KEEP_MS = 7 * 24 * 3600e3
const KEEP_MAX = 10

export interface MissedWave {
  /** Who waved (display name) and their public id. */
  name: string
  from: string
  /** When, and how many times since the person was last in. */
  at: number
  n: number
}

export type SlackMatch = { id: string; by: 'email' | 'name' | 'admin' }

export interface SlackUser {
  id: string
  name: string
  email?: string
}

export interface Candidate {
  /** Public id of the Office person. */
  oid: string
  name: string
  email?: string | null
}

const words = (s: string): string[] =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .split(/[^a-z]+/)
    .filter(w => w.length > 1)

/**
 * Office accounts to Slack members. The email decides first (same address on both sides). Where the
 * emails differ, the name decides, but only when exactly one Slack member fits: every word of the
 * shorter name appears in the longer one ("Lee Jordan" and "Jordan Lee", "Sam" and
 * "Rivera Sam Taylor"). Two possible members, or none, leave the person unmatched. A Slack member
 * whose email belongs to one Office account is never given to another account by name (a person's Slack
 * goes only to the account with their Slack email, not to a second account with the same name).
 */
export const matchSlack = (
  people: readonly Candidate[],
  slack: readonly SlackUser[]
): Map<string, SlackMatch> => {
  const out = new Map<string, SlackMatch>()
  const byEmail = new Map(slack.filter(s => s.email).map(s => [s.email!.toLowerCase(), s]))
  const names = slack.map(s => ({ s, w: words(s.name) }))
  const rest: Candidate[] = []
  for (const p of people) {
    const hit = p.email ? byEmail.get(p.email.toLowerCase()) : undefined
    if (hit) out.set(p.oid, { id: hit.id, by: 'email' })
    else rest.push(p)
  }
  const claimed = new Set([...out.values()].map(m => m.id))
  for (const p of rest) {
    const mine = words(p.name)
    if (!mine.length) continue
    const fits = names.filter(({ w }) => {
      if (!w.length) return false
      const [short, long] = w.length <= mine.length ? [w, mine] : [mine, w]
      return short.every(x => long.includes(x))
    })
    if (fits.length === 1 && !claimed.has(fits[0].s.id))
      out.set(p.oid, { id: fits[0].s.id, by: 'name' })
  }
  return out
}

/** What the message is about: a wave, a knock on a room's door, or a ring (someone at their desk, a call). */
export type DmKind =
  { kind: 'wave' } | { kind: 'knock'; room: string } | { kind: 'ring'; desk?: boolean }

/** The message the Slack bot sends. Names and room names must already be escaped (see `escape`). */
export const dmText = (who: string, what: DmKind, host: string): string => {
  const line =
    what.kind === 'wave'
      ? `\u{1F44B} ${who} waved at you in the Office`
      : what.kind === 'knock'
        ? `\u{1F6AA} ${who} knocked on ${what.room} in the Office`
        : what.desk
          ? `\u{1F4DE} ${who} is at your desk in the Office`
          : `\u{1F4DE} ${who} is trying to reach you in the Office`
  return `${line}\n<https://${host}|Open the Office>`
}

/** Slack's three control characters; names go through this so they cannot make a mention or link. */
const escape = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

interface State {
  missed: Record<string, MissedWave[]>
  /** Public ids that turned "Slack me when I'm waved at" off. */
  off: string[]
  /** Public id to Slack member. */
  map: Record<string, SlackMatch>
  /** "senderOid>personOid" to when the last Slack message went. */
  sentAt: Record<string, number>
}

export interface WavesOptions {
  /** The Slack bot token (SLACK_BOT_TOKEN). Unset: waves are still kept for the next visit, but nothing goes to Slack. */
  token?: string
  /** The address in the message, without the scheme ("office.example.com"). */
  host: string
  now?: () => number
  fetch?: typeof fetch
  log?: (m: string) => void
}

export type DmResult =
  'sent' | 'off' | 'no-slack' | 'not-matched' | 'opted-out' | 'limited' | 'failed'

export type Waves = ReturnType<typeof createWaves>

export const createWaves = (dataDir: string, o: WavesOptions) => {
  const now = o.now ?? Date.now
  const doFetch = o.fetch ?? fetch
  const log = o.log ?? ((m: string) => console.log(m))
  const file = join(dataDir, 'waves.json')
  const raw = readJson<Partial<State>>(file, {})
  const s: State = {
    missed: raw.missed ?? {},
    off: raw.off ?? [],
    map: raw.map ?? {},
    sentAt: raw.sentAt ?? {},
  }
  const saved = jsonFile(file, () => s, 300)

  const call = async <T>(method: string, args: Record<string, string>): Promise<T> => {
    const res = await doFetch(API + method, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${o.token}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(args).toString(),
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) throw new Error(`slack ${method}: HTTP ${res.status}`)
    const data = (await res.json()) as { ok?: boolean; error?: string } & T
    if (!data.ok) throw new Error(`slack ${method}: ${data.error || 'not ok'}`)
    return data
  }

  return {
    /** Slack DMs can be sent at all (a bot token is set). */
    get slackOn() {
      return !!o.token
    },

    /** A wave that nobody saw: shown when `to` next opens the Office. Repeats from one person collapse. */
    keep: (to: string, from: { oid: string; name: string }) => {
      const t = now()
      const list = (s.missed[to] ?? []).filter(w => t - w.at < KEEP_MS)
      const same = list.find(w => w.from === from.oid)
      if (same) {
        same.at = t
        same.n += 1
        same.name = from.name
      } else list.push({ name: from.name, from: from.oid, at: t, n: 1 })
      s.missed[to] = list.sort((a, b) => a.at - b.at).slice(-KEEP_MAX)
      saved.save()
    },
    /** The waves waiting for this person, which are then cleared. */
    take: (to: string): MissedWave[] => {
      const list = (s.missed[to] ?? []).filter(w => now() - w.at < KEEP_MS)
      if (s.missed[to]) {
        delete s.missed[to]
        saved.save()
      }
      return list
    },

    slackWaves: (oid: string) => !s.off.includes(oid),
    setSlackWaves: (oid: string, on: boolean) => {
      s.off = s.off.filter(x => x !== oid)
      if (!on) s.off.push(oid)
      saved.save()
    },

    mapping: () => ({ ...s.map }),
    setMapping: (oid: string, slackId: string | null) => {
      if (slackId === null) delete s.map[oid]
      else s.map[oid] = { id: slackId, by: 'admin' }
      saved.save()
    },
    /** Fills in people who have no mapping yet (never overrides an admin's choice). */
    applyMatches: (found: ReadonlyMap<string, SlackMatch>): number => {
      let n = 0
      found.forEach((m, oid) => {
        if (s.map[oid]?.by === 'admin') return
        if (s.map[oid]?.id !== m.id) n += 1
        s.map[oid] = m
      })
      // An earlier name match to a Slack member who now belongs to another account by email goes.
      const byEmail = new Map<string, string>()
      found.forEach((m, oid) => m.by === 'email' && byEmail.set(m.id, oid))
      for (const [oid, m] of Object.entries(s.map)) {
        const owner = byEmail.get(m.id)
        if (m.by === 'name' && owner && owner !== oid) {
          delete s.map[oid]
          n += 1
        }
      }
      if (n) saved.save()
      return n
    },
    /** Every human in the Slack workspace. Needs the users:read and users:read.email permissions on the Slack bot. */
    roster: async (): Promise<SlackUser[]> => {
      if (!o.token) throw new Error('Slack is not set up')
      const out: SlackUser[] = []
      let cursor = ''
      for (let i = 0; i < 20; i++) {
        const r = await call<{
          members: {
            id: string
            deleted?: boolean
            is_bot?: boolean
            real_name?: string
            name?: string
            profile?: { email?: string; real_name?: string; display_name?: string }
          }[]
          response_metadata?: { next_cursor?: string }
        }>('users.list', { limit: '200', ...(cursor ? { cursor } : {}) })
        for (const m of r.members) {
          if (m.deleted || m.is_bot || m.id === 'USLACKBOT') continue
          out.push({
            id: m.id,
            name: m.real_name || m.profile?.real_name || m.profile?.display_name || m.name || '',
            email: m.profile?.email,
          })
        }
        cursor = (r.response_metadata?.next_cursor || '').trim()
        if (!cursor) break
      }
      return out
    },

    /**
     * The Slack bot writes to the person who was waved at, knocked for or rung, whether or not they are in the Office.
     * Never when they turned it off, and at most once per sender and person in 10 minutes (any kind).
     */
    dm: async (
      to: string,
      from: { oid: string; name: string },
      what: DmKind = { kind: 'wave' }
    ): Promise<DmResult> => {
      if (!o.token) return 'off'
      if (s.off.includes(to)) return 'opted-out'
      const slackId = s.map[to]?.id
      if (!slackId) {
        log(`wave dm to ${to}: skipped, no Slack match`)
        return 'not-matched'
      }
      const key = `${from.oid}>${to}`
      const t = now()
      if (t - (s.sentAt[key] ?? -Infinity) < DM_EVERY_MS) return 'limited'
      s.sentAt[key] = t // claimed before the call, so two quick waves cannot both send
      Object.keys(s.sentAt).forEach(k => {
        if (t - s.sentAt[k] > DM_EVERY_MS) delete s.sentAt[k]
      })
      saved.save()
      try {
        const im = await call<{ channel: { id: string } }>('conversations.open', { users: slackId })
        await call('chat.postMessage', {
          channel: im.channel.id,
          text: dmText(
            escape(from.name.split(/\s+/)[0] || 'Someone'),
            what.kind === 'knock' ? { ...what, room: escape(what.room) } : what,
            o.host
          ),
          unfurl_links: 'false',
        })
        log(`${what.kind} dm to ${to}: sent`)
        return 'sent'
      } catch (err) {
        delete s.sentAt[key] // a failed try does not use up the 10 minutes
        saved.save()
        log(`${what.kind} dm to ${to}: FAILED ${(err as Error).message}`)
        return 'failed'
      }
    },
    flush: () => saved.flush(),
  }
}
