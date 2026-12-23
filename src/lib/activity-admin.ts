// /admin/activity: the Activity tab of the admin area (the Requests tab is /admin/access). Only the
// people on OWNERS can open it (lib/owners.ts). Plain HTML, no scripts: the timelines are SVG
// (fills are attributes, so the strict Content-Security-Policy holds) and each person opens with a
// native <details>. One row per active Office account; one person with two accounts is one row.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { DEFAULT_APP_NAME } from '@/config/env'
import type { Accounts } from '@/lib/accounts'
import { DAY_RE, dayMinute, summarize, type Activity, type DayFile } from '@/lib/activity'
import { sendHtml } from '@/lib/http'
import { isOwner } from '@/lib/owners'
import { activityPage } from '@/lib/pages'
import type { Account } from '@/types'

export interface ActivityMeeting {
  title: string
  room: string
  start: number
  end: number
  joined: { first: number; mins: number } | null
}

export interface ActivityPerson {
  key: string
  name: string
  emails: string[]
  /** One letter per minute of the selected day (see lib/activity.ts), both accounts merged. */
  marks: string
  /** In the Office at this moment: the busiest of the last two sampled minutes. Only for today. */
  now: 'm' | 'c' | 'a' | 'i' | null
  /** Signed-in and active minutes over this Monday to Sunday week. */
  week: { online: number; active: number }
  meetings: ActivityMeeting[]
}

export interface ActivityView {
  day: string
  prev: string
  next: string | null
  today: string
  isToday: boolean
  tz: string
  /** Minute of the day now, when the selected day is today. */
  nowMin: number | null
  /** Monday to Sunday of the selected day's week: everyone's signed-in minutes that day. */
  weekDays: { date: string; online: number; future: boolean }[]
  people: ActivityPerson[]
  meetings: {
    title: string
    room: string
    start: number
    end: number
    joined: { name: string; first: number; mins: number }[]
    missed: string[]
  }[]
  /** Hours shown on the timelines: first and last hour of the day anyone used. */
  range: [number, number]
}

const shiftDay = (day: string, n: number): string => {
  const d = new Date(day + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

const RANK: Record<string, number> = { '.': 0, i: 1, a: 2, c: 3, m: 4 }
/** Two accounts of one person at the same minute count once, as the busier of the two. */
const mergeMarks = (all: string[]): string => {
  const rows = all.filter(Boolean)
  if (!rows.length) return ''
  if (rows.length === 1) return rows[0]
  const n = Math.max(...rows.map(r => r.length))
  let out = ''
  for (let i = 0; i < n; i++) {
    let best = '.'
    for (const r of rows) if (RANK[r[i] ?? '.'] > RANK[best]) best = r[i]
    out += best
  }
  return out
}

export const activityRoutes = (
  activity: Activity,
  accounts: Accounts,
  oidOf: (a: Account) => string,
  owners: ReadonlySet<string> | undefined,
  base = '',
  appName = DEFAULT_APP_NAME
) => {
  const view = (day: string): ActivityView => {
    const t = dayMinute(Date.now(), activity.tz)
    const today = t.day
    const isToday = day === today
    // Staff = active Office accounts. People in the files without an account (old test identities) are not shown.
    const groups = new Map<string, { name: string; emails: string[]; oids: Set<string> }>()
    for (const a of accounts.list().filter(x => x.status === 'active')) {
      const name = (a.name || a.email || a.username || 'Someone').trim()
      const g = groups.get(name.toLowerCase()) ?? { name, emails: [], oids: new Set<string>() }
      const email = a.email ?? a.username ?? ''
      if (email && !g.emails.includes(email)) g.emails.push(email)
      g.oids.add(oidOf(a))
      groups.set(name.toLowerCase(), g)
    }
    const keyOfOid = new Map<string, string>()
    groups.forEach((g, k) => g.oids.forEach(o => keyOfOid.set(o, k)))
    const nameOf = (oid: string, fallback = ''): string =>
      groups.get(keyOfOid.get(oid) ?? '')?.name || fallback || 'Someone'

    const f: DayFile = activity.day(day)
    const dow = (new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7 // Monday = 0
    const monday = shiftDay(day, -dow)
    const weekDates = Array.from({ length: 7 }, (_, i) => shiftDay(monday, i))
    const files = weekDates.map(d => (d === day ? f : d > today ? null : activity.day(d)))
    const marksOn = (file: DayFile | null, oids: Set<string>): string =>
      file ? mergeMarks([...oids].map(o => file.people[o]?.m ?? '')) : ''

    const ms = Object.values(f.meetings).sort((a, b) => a.startAt - b.startAt)
    const minOf = (ts: number) => dayMinute(ts, activity.tz).min
    let lo = 24
    let hi = 0
    const people: ActivityPerson[] = [...groups].map(([key, g]) => {
      const marks = marksOn(f, g.oids)
      const s = summarize(marks)
      if (s.first !== null && s.last !== null) {
        lo = Math.min(lo, Math.floor(s.first / 60))
        hi = Math.max(hi, Math.ceil((s.last + 1) / 60))
      }
      let now: ActivityPerson['now'] = null
      if (isToday && marks) {
        const a = marks[t.min] ?? '.'
        const b = marks[t.min - 1] ?? '.'
        const best = RANK[a] >= RANK[b] ? a : b
        if (best !== '.') now = best as ActivityPerson['now']
      }
      const week = files.reduce(
        (sum, file) => {
          const w = summarize(marksOn(file, g.oids))
          return { online: sum.online + w.online, active: sum.active + w.active }
        },
        { online: 0, active: 0 }
      )
      return {
        key,
        name: g.name,
        emails: g.emails,
        marks,
        now,
        week,
        meetings: ms
          .filter(m => [...g.oids].some(o => m.invitees.includes(o) || o in m.joined))
          .map(m => {
            const js = [...g.oids].map(o => m.joined[o]).filter(Boolean)
            return {
              title: m.title,
              room: m.room,
              start: m.startAt,
              end: m.endAt,
              joined: js.length
                ? {
                    first: Math.min(...js.map(j => j.first)),
                    mins: js.reduce((n, j) => n + j.mins, 0),
                  }
                : null,
            }
          }),
      }
    })
    for (const m of ms) {
      lo = Math.min(lo, Math.floor(minOf(m.startAt) / 60))
      hi = Math.max(hi, Math.ceil(minOf(m.endAt) / 60))
    }
    if (hi <= lo) [lo, hi] = [8, 18]
    if (hi - lo < 6) {
      const pad = 6 - (hi - lo)
      lo = Math.max(0, lo - Math.floor(pad / 2))
      hi = Math.min(24, lo + 6)
    }
    const hrs = (p: ActivityPerson) => summarize(p.marks).online
    people.sort(
      (a, b) =>
        Number(!!b.now) - Number(!!a.now) ||
        hrs(b) - hrs(a) ||
        b.week.online - a.week.online ||
        a.name.localeCompare(b.name)
    )

    const joinedKeys = (m: DayFile['meetings'][string]) => {
      const by = new Map<string, { name: string; first: number; mins: number }>()
      for (const [o, j] of Object.entries(m.joined)) {
        const k = keyOfOid.get(o)
        if (!k) continue
        const cur = by.get(k)
        if (cur) {
          cur.first = Math.min(cur.first, j.first)
          cur.mins += j.mins
        } else by.set(k, { name: nameOf(o, m.names[o]), ...j })
      }
      return by
    }
    return {
      day,
      prev: shiftDay(day, -1),
      next: isToday ? null : shiftDay(day, 1),
      today,
      isToday,
      tz: activity.tz,
      nowMin: isToday ? t.min : null,
      weekDays: weekDates.map((date, i) => ({
        date,
        future: date > today,
        online: sumDay(files[i], groups, marksOn),
      })),
      people,
      range: [lo, hi],
      meetings: ms.map(m => {
        const by = joinedKeys(m)
        const invited = new Set(
          m.invitees.map(o => keyOfOid.get(o)).filter((k): k is string => !!k)
        )
        return {
          title: m.title,
          room: m.room,
          start: m.startAt,
          end: m.endAt,
          joined: [...by.values()].sort((a, b) => a.first - b.first),
          missed: [...invited].filter(k => !by.has(k)).map(k => groups.get(k)!.name),
        }
      }),
    }
  }

  const csv = (v: ActivityView): string => {
    const q = (s: string | number) => `"${String(s).replace(/"/g, '""')}"`
    const rows = [
      [
        'Person',
        'Email',
        'Signed in (min)',
        'Active (min)',
        'In calls (min)',
        'In meetings (min)',
        'First in',
        'Last seen',
        'Times signed in',
        'This week signed in (min)',
      ],
    ]
    const hm = (m: number | null) =>
      m === null
        ? ''
        : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
    for (const p of v.people) {
      const s = summarize(p.marks)
      rows.push([
        p.name,
        p.emails.join('; '),
        String(s.online),
        String(s.active),
        String(s.call),
        String(s.meeting),
        hm(s.first),
        hm(s.last === null ? null : s.last + 1),
        s.spans.map(([a, b]) => `${hm(a)}-${hm(b)}`).join(' '),
        String(p.week.online),
      ])
    }
    return rows.map(r => r.map(q).join(',')).join('\r\n') + '\r\n'
  }

  return (req: IncomingMessage, res: ServerResponse, p: string, me: Account | null): boolean => {
    if (p !== '/admin/activity' && p !== '/admin/activity.csv') {
      if (!p.startsWith('/admin/activity/')) return false
      // The old "who else can see this page" form is gone: nobody can add viewers.
      res
        .writeHead(isOwner(me, owners) ? 404 : 403, { 'Content-Type': 'text/plain' })
        .end(isOwner(me, owners) ? 'Not found' : 'Forbidden')
      return true
    }
    if (!isOwner(me, owners)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden')
      return true
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain' }).end('Method not allowed')
      return true
    }
    const url = new URL(req.url ?? '/', 'http://x')
    const today = dayMinute(Date.now(), activity.tz).day
    const asked = url.searchParams.get('day') ?? ''
    const day = DAY_RE.test(asked) && asked <= today ? asked : today
    const v = view(day)
    if (p.endsWith('.csv'))
      res
        .writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="office-activity-${day}.csv"`,
          'Cache-Control': 'no-store',
        })
        .end(csv(v))
    else sendHtml(res, 200, activityPage(base, appName, v, pendingCount()))
    return true
  }
  function pendingCount(): number {
    return accounts.listByStatus().filter(r => r.status === 'pending').length
  }
}

/** Signed-in minutes of everyone on one day (the week strip). */
function sumDay(
  file: DayFile | null,
  groups: Map<string, { oids: Set<string> }>,
  marksOn: (f: DayFile | null, o: Set<string>) => string
): number {
  let n = 0
  for (const g of groups.values()) n += summarize(marksOn(file, g.oids)).online
  return n
}
