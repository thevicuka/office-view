// Scheduled meetings: the store, validation, booking check and the clock that fires reminder,
// start and end. Pure logic plus a JSON file; office.ts wires it to sockets and movement.
// People are keyed by their public office id (oid), which is stable per account (and per ?as=
// identity in TEST_MODE), so invites work for people who are not online.
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import type { Meeting, MeetingInput, Rsvp } from '@/types'

export const MEETING_ROOMS: readonly string[] = [
  'conference',
  'meet1',
  'meet2',
  'meet3',
  'townhall',
]
export const DURATIONS: readonly number[] = [15, 30, 45, 60]
export const REMINDER_MS = 10 * 60e3
/** A start missed by less than this (server restart) still fires. */
export const LATE_START_MS = 5 * 60e3
const KEEP_BACK_MS = 30 * 864e5
const MAX_AHEAD_MS = 60 * 864e5
const MAX_INVITEES = 12
const OID = /^[0-9a-f]{10}$/

export type MeetingEvent = { phase: 'reminder' | 'start' | 'end'; meeting: Meeting }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

/** Validated fields of a create or update, or an error to show the person. */
export const parseMeetingInput = (
  m: Record<string, unknown>,
  now: number,
  known: ReadonlyMap<string, string>
): MeetingInput | { error: string } => {
  const title = String(m.title ?? '').trim()
  if (!title) return { error: 'Give the meeting a title' }
  if (title.length > 80) return { error: 'Keep the title under 80 characters' }
  const agenda = String(m.agenda ?? '').trim()
  if (agenda.length > 200) return { error: 'Keep the agenda under 200 characters' }
  const room = String(m.room ?? '')
  if (!MEETING_ROOMS.includes(room)) return { error: 'Pick a meeting room' }
  const startAt = Number(m.startAt)
  if (!Number.isFinite(startAt)) return { error: 'Pick a start time' }
  if (startAt < now - 60e3) return { error: 'That time has already passed' }
  if (startAt > now + MAX_AHEAD_MS) return { error: 'Meetings can be up to 60 days ahead' }
  const duration = Number(m.duration)
  if (!DURATIONS.includes(duration)) return { error: 'Pick a length of 15, 30, 45 or 60 minutes' }
  const raw = Array.isArray(m.invitees) ? m.invitees : []
  const invitees = [...new Set(raw.map(String))].filter(o => OID.test(o) && known.has(o))
  if (!invitees.length) return { error: 'Invite at least one person' }
  if (invitees.length > MAX_INVITEES) return { error: `Invite at most ${MAX_INVITEES} people` }
  return { title, agenda, room, startAt, endAt: startAt + duration * 60e3, invitees }
}

export type Meetings = ReturnType<typeof createMeetings>

export const createMeetings = (file: string | null, now: () => number = Date.now) => {
  let list: Meeting[] = []
  if (file) {
    try {
      const saved: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (Array.isArray(saved)) list = saved.filter(isRecord) as unknown as Meeting[]
    } catch {
      // no file yet, or unreadable: start empty
    }
  }
  // Changes are batched for 200 ms, then written to a temp file and renamed over the old one, so
  // a crash mid-write never leaves half a file. flush() writes a pending batch now (shutdown).
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  let dirty = false
  const writeNow = () => {
    clearTimeout(saveTimer)
    saveTimer = undefined
    if (!file || !dirty) return
    dirty = false
    const tmp = `${file}.${process.pid}.tmp`
    try {
      writeFileSync(tmp, JSON.stringify(list))
      renameSync(tmp, file)
    } catch (err) {
      dirty = true // try again with the next change or flush
      console.error('meetings: could not save', err)
    }
  }
  const save = () => {
    if (!file) return
    dirty = true
    clearTimeout(saveTimer)
    saveTimer = setTimeout(writeNow, 200)
  }
  const prune = () => {
    const cut = now() - KEEP_BACK_MS
    list = list.filter(m => m.endAt >= cut)
  }

  const get = (id: unknown): Meeting | undefined => list.find(m => m.id === id)
  const clash = (room: string, startAt: number, endAt: number, except?: string) =>
    list.find(
      m =>
        !m.cancelled && m.id !== except && m.room === room && m.startAt < endAt && startAt < m.endAt
    )
  const isLive = (m: Meeting, t = now()) => !m.cancelled && m.started && !m.ended && t < m.endAt
  const going = (m: Meeting, oid: string) =>
    (m.organizer === oid || oid in m.attendees) && m.attendees[oid] !== 'declined'

  return {
    /** Writes any batched change to disk right away. Safe to call more than once. */
    flush: writeNow,
    /** Everything from a day back onwards: the panel and every profile card timeline read this. */
    visible: (): Meeting[] => {
      const from = now() - 864e5
      return list.filter(m => !m.cancelled && m.endAt >= from).sort((a, b) => a.startAt - b.startAt)
    },
    get,
    isLive,
    going,
    /** Live meetings in a room that this person is going to. */
    liveIn: (room: string, oid: string) =>
      list.some(m => m.room === room && isLive(m) && going(m, oid)),
    create: (
      input: MeetingInput,
      organizer: string,
      names: ReadonlyMap<string, string>
    ): Meeting | { error: string } => {
      const c = clash(input.room, input.startAt, input.endAt)
      if (c) return { error: `That room is already booked for "${c.title}" at that time` }
      const invitees = input.invitees.filter(o => o !== organizer)
      if (!invitees.length) return { error: 'Invite at least one other person' }
      const m: Meeting = {
        id: randomBytes(6).toString('hex'),
        title: input.title,
        agenda: input.agenda,
        room: input.room,
        startAt: input.startAt,
        endAt: input.endAt,
        organizer,
        attendees: Object.fromEntries(invitees.map(o => [o, 'invited' as Rsvp])),
        names: Object.fromEntries(
          [organizer, ...invitees].map(o => [o, names.get(o) ?? 'Someone'])
        ),
        createdAt: now(),
        cancelled: false,
        seq: 0,
        reminded: input.startAt - now() <= REMINDER_MS, // too close for a separate reminder
        started: false,
        ended: false,
      }
      prune()
      list.push(m)
      save()
      return m
    },
    update: (
      id: unknown,
      input: MeetingInput,
      by: string,
      names: ReadonlyMap<string, string>
    ): Meeting | { error: string } => {
      const m = get(id)
      if (!m || m.cancelled) return { error: 'That meeting no longer exists' }
      if (m.organizer !== by) return { error: 'Only the organizer can edit this meeting' }
      if (m.started) return { error: 'A meeting that has started cannot be edited' }
      const c = clash(input.room, input.startAt, input.endAt, m.id)
      if (c) return { error: `That room is already booked for "${c.title}" at that time` }
      const invitees = input.invitees.filter(o => o !== by)
      if (!invitees.length) return { error: 'Invite at least one other person' }
      const moved = m.startAt !== input.startAt
      const sameRoster =
        Object.keys(m.attendees).sort().join() === [...new Set(invitees)].sort().join()
      const changed =
        !sameRoster ||
        (['title', 'agenda', 'room', 'startAt', 'endAt'] as const).some(k => m[k] !== input[k])
      if (changed) m.seq = (m.seq ?? 0) + 1
      Object.assign(m, {
        title: input.title,
        agenda: input.agenda,
        room: input.room,
        startAt: input.startAt,
        endAt: input.endAt,
        // keep earlier answers unless the time moved
        attendees: Object.fromEntries(
          invitees.map(o => [o, (!moved && m.attendees[o]) || ('invited' as Rsvp)])
        ),
        names: Object.fromEntries(
          [by, ...invitees].map(o => [o, names.get(o) ?? m.names[o] ?? 'Someone'])
        ),
        reminded: input.startAt - now() <= REMINDER_MS,
      })
      save()
      return m
    },
    /** Deletes a meeting for everyone: its organizer, or an Office owner (`asOwner`). A live
     * meeting may be deleted too; it ends for everyone at once. */
    cancel: (id: unknown, by: string, asOwner = false): Meeting | { error: string } => {
      const m = get(id)
      if (!m || m.cancelled) return { error: 'That meeting no longer exists' }
      if (m.organizer !== by && !asOwner)
        return { error: 'Only the organizer or an Office owner can delete this meeting' }
      if (m.ended) return { error: 'That meeting has already ended' }
      m.cancelled = true
      m.seq = (m.seq ?? 0) + 1
      save()
      return m
    },
    rsvp: (id: unknown, by: string, answer: unknown): Meeting | { error: string } => {
      const m = get(id)
      if (!m || m.cancelled) return { error: 'That meeting no longer exists' }
      if (!(by in m.attendees)) return { error: 'You are not invited to this meeting' }
      if (answer !== 'accepted' && answer !== 'declined') return { error: 'Accept or decline' }
      m.attendees[by] = answer
      save()
      return m
    },
    /** Moves every meeting's clock forward; returns what fired. Each phase fires once, ever. */
    tick: (): MeetingEvent[] => {
      const t = now()
      const out: MeetingEvent[] = []
      for (const m of list) {
        if (m.cancelled || m.ended) continue
        if (!m.reminded && t >= m.startAt - REMINDER_MS && t < m.startAt) {
          m.reminded = true
          out.push({ phase: 'reminder', meeting: m })
        }
        if (!m.started && t >= m.startAt) {
          m.reminded = true
          m.started = true
          // missed by a long way (server was down): count it as started, but nobody is walked
          if (t - m.startAt < LATE_START_MS && t < m.endAt) out.push({ phase: 'start', meeting: m })
        }
        if (m.started && t >= m.endAt) {
          m.ended = true
          out.push({ phase: 'end', meeting: m })
        }
      }
      if (out.length) save()
      return out
    },
  }
}
