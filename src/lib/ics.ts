// Calendar invites for scheduled meetings (RFC 5545 iCalendar with RFC 5546 methods).
// One stable UID per meeting, so a later REQUEST with a higher SEQUENCE moves the event in
// everyone's calendar and a CANCEL removes it. Times are written in UTC ("Z"), which every
// calendar shows in the reader's own time zone. Also the "Add to Google Calendar" and Outlook
// links, and the signed token that lets an email link download the .ics without signing in.
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Meeting, Rsvp } from '@/types'

export type IcsMethod = 'REQUEST' | 'CANCEL' | 'PUBLISH'
export type IcsPerson = { name: string; email: string; rsvp?: Rsvp | 'organizer' }
export type IcsEvent = {
  method: IcsMethod
  uid: string
  sequence: number
  stamp: number
  startAt: number
  endAt: number
  title: string
  description: string
  location: string
  url: string
  organizer: { name: string; email: string }
  attendees: IcsPerson[]
  prodId?: string
}

/** 20261222T130000Z */
export const icsTime = (ms: number): string =>
  new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(/[-:]/g, '').replace('.000', '')

/** Text value escaping (RFC 5545 3.3.11). */
export const icsText = (s: string): string =>
  s
    .replace(/\r\n?/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n')

/** A parameter value (CN): quoted, with the characters a quoted value cannot hold removed. */
const param = (s: string): string => `"${s.replace(/["\r\n\\]/g, '').slice(0, 100)}"`

/** Lines longer than 75 octets are folded with CRLF + space, never inside a UTF-8 character. */
export const fold = (line: string): string => {
  const enc = new TextEncoder()
  if (enc.encode(line).length <= 75) return line
  const out: string[] = []
  let cur = ''
  let size = 0
  for (const ch of line) {
    const n = enc.encode(ch).length
    const limit = out.length ? 74 : 75 // continuation lines start with a space
    if (size + n > limit) {
      out.push(cur)
      cur = ''
      size = 0
    }
    cur += ch
    size += n
  }
  out.push(cur)
  return out.join('\r\n ')
}

const PARTSTAT: Record<string, string> = {
  organizer: 'ACCEPTED',
  accepted: 'ACCEPTED',
  declined: 'DECLINED',
  invited: 'NEEDS-ACTION',
}
const cleanEmail = (e: string) => e.trim().replace(/[\s<>"]/g, '')

export const buildIcs = (e: IcsEvent): string => {
  const cancel = e.method === 'CANCEL'
  const lines = [
    'BEGIN:VCALENDAR',
    `PRODID:${e.prodId ?? '-//Office//Meetings//EN'}`,
    'VERSION:2.0',
    'CALSCALE:GREGORIAN',
    `METHOD:${e.method}`,
    'BEGIN:VEVENT',
    `UID:${e.uid}`,
    `SEQUENCE:${Math.max(0, Math.floor(e.sequence))}`,
    `DTSTAMP:${icsTime(e.stamp)}`,
    `DTSTART:${icsTime(e.startAt)}`,
    `DTEND:${icsTime(e.endAt)}`,
    `SUMMARY:${icsText(e.title)}`,
    ...(e.description ? [`DESCRIPTION:${icsText(e.description)}`] : []),
    `LOCATION:${icsText(e.location)}`,
    `URL:${e.url}`,
    `ORGANIZER;CN=${param(e.organizer.name)}:mailto:${cleanEmail(e.organizer.email)}`,
    ...e.attendees.map(
      a =>
        `ATTENDEE;CN=${param(a.name)};CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=${
          PARTSTAT[a.rsvp ?? 'invited'] ?? 'NEEDS-ACTION'
        }${a.rsvp === 'organizer' ? '' : ';RSVP=TRUE'}:mailto:${cleanEmail(a.email)}`
    ),
    `STATUS:${cancel ? 'CANCELLED' : 'CONFIRMED'}`,
    'TRANSP:OPAQUE',
    ...(cancel
      ? []
      : [
          'BEGIN:VALARM',
          'ACTION:DISPLAY',
          `DESCRIPTION:${icsText(e.title)}`,
          'TRIGGER:-PT10M',
          'END:VALARM',
        ]),
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return lines.map(fold).join('\r\n') + '\r\n'
}

/** Strict enough to catch our own mistakes: structure, CRLF, folding, required properties. */
export const checkIcs = (ics: string): string[] => {
  const errs: string[] = []
  if (!ics.endsWith('\r\n')) errs.push('must end with CRLF')
  if (/[^\r]\n/.test(ics)) errs.push('bare LF line break')
  const raw = ics.split('\r\n').slice(0, -1)
  const enc = new TextEncoder()
  raw.forEach((l, i) => enc.encode(l).length > 75 && errs.push(`line ${i + 1} over 75 octets`))
  const lines = raw.reduce<string[]>((acc, l) => {
    if (l.startsWith(' ') && acc.length) acc[acc.length - 1] += l.slice(1)
    else acc.push(l)
    return acc
  }, [])
  const stack: string[] = []
  const props = new Map<string, string[]>()
  for (const l of lines) {
    const m = /^([A-Z-]+)([;:])/.exec(l)
    if (!m) {
      errs.push(`bad content line: ${l.slice(0, 30)}`)
      continue
    }
    const key = m[1]
    const value = l.slice(l.indexOf(':', key.length) + 1)
    if (key === 'BEGIN') stack.push(value)
    else if (key === 'END') {
      if (stack.pop() !== value) errs.push(`END:${value} does not close its BEGIN`)
    } else
      props.set(`${stack.join('/')}:${key}`, [
        ...(props.get(`${stack.join('/')}:${key}`) ?? []),
        value,
      ])
  }
  if (stack.length) errs.push('unclosed component')
  for (const k of ['VCALENDAR:PRODID', 'VCALENDAR:VERSION', 'VCALENDAR:METHOD'])
    if (props.get(k)?.length !== 1) errs.push(`${k} must appear once`)
  for (const k of ['UID', 'DTSTAMP', 'DTSTART', 'DTEND', 'SEQUENCE', 'ORGANIZER', 'SUMMARY'])
    if (props.get(`VCALENDAR/VEVENT:${k}`)?.length !== 1) errs.push(`VEVENT ${k} must appear once`)
  for (const k of ['DTSTAMP', 'DTSTART', 'DTEND'])
    for (const v of props.get(`VCALENDAR/VEVENT:${k}`) ?? [])
      if (!/^\d{8}T\d{6}Z$/.test(v)) errs.push(`${k} is not a UTC date-time`)
  const start = props.get('VCALENDAR/VEVENT:DTSTART')?.[0] ?? ''
  const end = props.get('VCALENDAR/VEVENT:DTEND')?.[0] ?? ''
  if (start && end && end <= start) errs.push('DTEND must be after DTSTART')
  const method = props.get('VCALENDAR:METHOD')?.[0]
  if (method === 'REQUEST' && !props.get('VCALENDAR/VEVENT:ATTENDEE')?.length)
    errs.push('a REQUEST needs at least one ATTENDEE')
  return errs
}

const enc = encodeURIComponent

/** "Add to Google Calendar" (opens a filled-in event that the reader saves). */
export const googleCalendarLink = (e: {
  title: string
  startAt: number
  endAt: number
  description: string
  location: string
}): string =>
  'https://calendar.google.com/calendar/render?action=TEMPLATE' +
  `&text=${enc(e.title)}&dates=${icsTime(e.startAt)}/${icsTime(e.endAt)}` +
  `&details=${enc(e.description)}&location=${enc(e.location)}`

/** The same for Outlook on the web (work or school accounts; outlook.com redirects). */
export const outlookCalendarLink = (e: {
  title: string
  startAt: number
  endAt: number
  description: string
  location: string
}): string => {
  const iso = (ms: number) => new Date(ms).toISOString().replace('.000', '')
  return (
    'https://outlook.office.com/calendar/0/deeplink/compose?path=%2Fcalendar%2Faction%2Fcompose&rru=addevent' +
    `&subject=${enc(e.title)}&startdt=${enc(iso(e.startAt))}&enddt=${enc(iso(e.endAt))}` +
    `&body=${enc(e.description)}&location=${enc(e.location)}`
  )
}

/** A per-meeting, per-person token for the .ics link in an email (works without signing in). */
export const icsToken = (key: string, meetingId: string, oid: string): string =>
  createHmac('sha256', key).update(`ics:${meetingId}:${oid}`).digest('base64url').slice(0, 22)

export const checkIcsToken = (key: string, meetingId: string, oid: string, token: string) => {
  const want = Buffer.from(icsToken(key, meetingId, oid))
  const got = Buffer.from(String(token))
  return got.length === want.length && timingSafeEqual(got, want)
}

/** Office rsvp of one person, as the calendar sees it. */
export const rsvpOf = (m: Meeting, oid: string): IcsPerson['rsvp'] =>
  oid === m.organizer ? 'organizer' : (m.attendees[oid] ?? 'invited')
