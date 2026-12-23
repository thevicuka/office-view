// Who was in the Office, when, and which scheduled meetings they joined: the admin Activity page.
// Once a minute the server notes each signed-in person's state for that minute, one letter each:
//   m  in a scheduled meeting (in its room while it runs)
//   c  in a call (in a room with someone else, close to someone in the hall, or a phone in a call)
//   a  active (used the Office in the last 5 minutes with the tab in front)
//   i  signed in but idle or away
//   .  not in the Office
// One file per day in DATA_DIR/activity (a day is a calendar day in ACTIVITY_TZ, default UTC),
// kept 120 days. Who may read it: the OWNERS list only (lib/owners.ts).
import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { jsonFile, readJson } from '@/lib/store'
import type { Meeting } from '@/types'

export const ACTIVE_MS = 5 * 60e3
const KEEP_DAYS = 120
const DAY_MIN = 1440
const RANK: Record<string, number> = { '.': 0, i: 1, a: 2, c: 3, m: 4 }

export type Mark = 'm' | 'c' | 'a' | 'i'

export interface Seen {
  oid: string
  name: string
  mark: Mark
  /** Room of this person right now, to tell which running meeting they are in. */
  room: string | null
}

export interface DayMeeting {
  title: string
  room: string
  startAt: number
  endAt: number
  organizer: string
  invitees: string[]
  names: Record<string, string>
  /** oid -> first minute seen in the room (epoch ms) and minutes there. */
  joined: Record<string, { first: number; mins: number }>
}

export interface DayFile {
  people: Record<string, { n: string; m: string }>
  meetings: Record<string, DayMeeting>
}

/** Calendar day (YYYY-MM-DD) and minute of that day for `t` in the time zone. */
export const dayMinute = (t: number, tz: string): { day: string; min: number } => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(t)
      .map(p => [p.type, p.value])
  )
  return { day: `${parts.year}-${parts.month}-${parts.day}`, min: +parts.hour * 60 + +parts.minute }
}

export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

export type Activity = ReturnType<typeof createActivity>

export const createActivity = (dataDir: string | null, tz = 'UTC') => {
  const dir = dataDir ? join(dataDir, 'activity') : null
  if (dir) mkdirSync(dir, { recursive: true })
  const fileOf = (day: string) => (dir ? join(dir, `${day}.json`) : null)
  const empty = (): DayFile => ({ people: {}, meetings: {} })

  let today = ''
  let cur: DayFile = empty()
  let saver: ReturnType<typeof jsonFile> | null = null
  const open = (day: string) => {
    if (day === today) return
    saver?.flush()
    today = day
    const f = fileOf(day)
    cur = f ? readJson<DayFile>(f, empty()) : empty()
    cur.people ??= {}
    cur.meetings ??= {}
    saver = f ? jsonFile(f, () => cur, 2000) : null
    prune()
  }
  const prune = () => {
    if (!dir) return
    const cut = dayMinute(Date.now() - KEEP_DAYS * 864e5, tz).day
    try {
      for (const f of readdirSync(dir))
        if (/^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) < cut) rmSync(join(dir, f))
    } catch {
      // nothing to prune
    }
  }

  return {
    tz,
    /** Notes one minute: everyone signed in now, and the scheduled meetings running now. */
    sample: (t: number, seen: readonly Seen[], live: readonly Meeting[]) => {
      const { day, min } = dayMinute(t, tz)
      open(day)
      for (const s of seen) {
        const row = (cur.people[s.oid] ??= { n: s.name, m: '.'.repeat(DAY_MIN) })
        row.n = s.name || row.n
        if (row.m.length !== DAY_MIN) row.m = row.m.padEnd(DAY_MIN, '.').slice(0, DAY_MIN)
        const was = row.m[min]
        if (RANK[s.mark] > RANK[was]) row.m = row.m.slice(0, min) + s.mark + row.m.slice(min + 1)
      }
      for (const mt of live) {
        const d = (cur.meetings[mt.id] ??= {
          title: mt.title,
          room: mt.room,
          startAt: mt.startAt,
          endAt: mt.endAt,
          organizer: mt.organizer,
          invitees: [],
          names: {},
          joined: {},
        })
        Object.assign(d, { title: mt.title, room: mt.room, startAt: mt.startAt, endAt: mt.endAt })
        d.invitees = [
          mt.organizer,
          ...Object.keys(mt.attendees).filter(o => mt.attendees[o] !== 'declined'),
        ]
        d.names = { ...d.names, ...mt.names }
        for (const s of seen) {
          if (s.room !== mt.room) continue
          d.names[s.oid] = s.name
          ;(d.joined[s.oid] ??= { first: t, mins: 0 }).mins++ // sample() runs once a minute
        }
      }
      saver?.save()
    },
    /** A saved day, or the one being written now. */
    day: (day: string): DayFile => {
      if (day === today) return cur
      const f = fileOf(day)
      return f ? readJson<DayFile>(f, empty()) : empty()
    },
    flush: () => saver?.flush(),
  }
}

export interface Summary {
  online: number
  active: number
  call: number
  meeting: number
  first: number | null
  last: number | null
  /** Signed-in stretches as [startMinute, endMinute) with gaps under 10 minutes joined up. */
  spans: [number, number][]
}

/** Minutes of each kind in one person's day string. */
export const summarize = (m: string): Summary => {
  let online = 0
  let active = 0
  let call = 0
  let meeting = 0
  let first: number | null = null
  let last: number | null = null
  const spans: [number, number][] = []
  for (let i = 0; i < m.length; i++) {
    const c = m[i]
    if (c === '.') continue
    online++
    if (c === 'a' || c === 'c' || c === 'm') active++
    if (c === 'c') call++
    if (c === 'm') meeting++
    if (first === null) first = i
    last = i
    const sp = spans[spans.length - 1]
    if (sp && i - sp[1] < 10) sp[1] = i + 1
    else spans.push([i, i + 1])
  }
  return { online, active, call, meeting, first, last, spans }
}
