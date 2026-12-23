// Calendar invites on meeting emails: the .ics is valid, one UID per meeting, SEQUENCE goes up with
// every change, an edit updates calendars, a cancel or a removal takes the event out again, and the
// .ics download link works only with its signed key or for people on the meeting.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccounts, type Accounts } from '@/lib/accounts'
import {
  buildIcs,
  checkIcs,
  fold,
  googleCalendarLink,
  icsText,
  icsTime,
  outlookCalendarLink,
} from '@/lib/ics'
import { createMailer, loadMailConfig, type MailMessage, type Mailer } from '@/lib/mail'
import { createOffice } from '@/lib/office'
import type { Meeting, OfficeMap, ServerMessage } from '@/types'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap
let accounts: Accounts
beforeAll(() => {
  accounts = createAccounts(mkdtempSync(join(tmpdir(), 'cal-acct-')))
})
afterAll(() => accounts.close())

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
let n = 0
const KEY = 'test-cal-key'
const setup = () => {
  const sent: MailMessage[] = []
  const mail: Mailer = {
    enabled: true,
    address: 'team@example.test',
    sendBatch: async messages => messages.map(m => (sent.push(m), 'resend' as const)),
  }
  const clock = { t: Date.UTC(2026, 11, 22, 12, 0) }
  const office = createOffice(
    map,
    {
      port: 0,
      dataDir: mkdtempSync(join(tmpdir(), 'cal-')),
      basePath: '',
      testMode: false,
      owners: new Set(['boss@example.test']),
    },
    accounts,
    new Map(),
    undefined,
    { now: () => clock.t, mail, publicUrl: 'https://office.example.test/', calKey: KEY }
  )
  const connect = (name: string, email: string) => {
    const seeded = accounts.seed(`c${++n}-${Date.now()}`, name, 'member')
    accounts.setEmail(seeded.id, email)
    const acct = accounts.findById(seeded.id)!
    class Fake extends EventEmitter {
      readyState = 1
      got: ServerMessage[] = []
      send(s: string) {
        this.got.push(JSON.parse(s))
      }
      close() {
        this.readyState = 3
        this.emit('close')
      }
    }
    const ws = new Fake()
    office.onConnection(ws as unknown as WebSocket, acct)
    const say = (m: object) => ws.emit('message', JSON.stringify(m))
    say({ t: 'join', token: 'x' })
    const w = ws.got.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>
    return { say, ws, acct, oid: w.players.find(p => p.id === w.id)!.oid }
  }
  const lastMeeting = (ws: { got: ServerMessage[] }) =>
    (ws.got.filter(m => m.t === 'meetings').at(-1) as { meetings: Meeting[] }).meetings[0]
  return { office, clock, sent, connect, lastMeeting }
}

const prop = (ics: string, key: string) =>
  ics
    .replace(/\r\n /g, '')
    .split('\r\n')
    .filter(l => l.startsWith(key + ':') || l.startsWith(key + ';'))
const one = (ics: string, key: string) => prop(ics, key)[0]?.split(':').slice(1).join(':')

test('create, edit time, add and remove a guest, cancel: calendars follow each step', async () => {
  const { clock, sent, connect, lastMeeting } = setup()
  const org = connect('Ada Test', `vorg${n}@example.test`)
  const bob = connect('Bob Reed', `vbob${n}@example.test`)
  const eve = connect('Eve Stone', `veve${n}@example.test`)
  const cat = connect('Cat Dune', `vcat${n}@example.test`)
  const base = {
    title: 'Planning, Q1; budget',
    agenda: 'Numbers\nand people',
    room: 'meet1',
    startAt: Date.UTC(2026, 11, 22, 14, 0),
    duration: 30,
  }
  clock.t += 2000
  org.say({ t: 'mcreate', ...base, invitees: [bob.oid, eve.oid] })
  await sleep(30)
  const mid = lastMeeting(org.ws).id
  expect(sent).toHaveLength(3)
  for (const m of sent) {
    expect(m.calendar?.method).toBe('REQUEST')
    const ics = m.calendar!.content
    expect(checkIcs(ics)).toEqual([])
    expect(one(ics, 'UID')).toBe(`${mid}@office.example.test`)
    expect(one(ics, 'SEQUENCE')).toBe('0')
    expect(one(ics, 'DTSTART')).toBe('20261222T140000Z')
    expect(one(ics, 'DTEND')).toBe('20261222T143000Z')
    expect(one(ics, 'SUMMARY')).toBe('Planning\\, Q1\\; budget')
    expect(one(ics, 'DESCRIPTION')).toContain('Numbers\\nand people\\nRoom: ')
    expect(one(ics, 'LOCATION')).toContain('https://office.example.test/')
    expect(one(ics, 'URL')).toBe('https://office.example.test/')
    expect(prop(ics, 'ORGANIZER')[0]).toBe('ORGANIZER;CN="Ada Test":mailto:team@example.test')
    expect(prop(ics, 'ATTENDEE')).toHaveLength(3)
    expect(prop(ics, 'ATTENDEE').find(a => a.includes('vorg'))).toContain('PARTSTAT=ACCEPTED')
    expect(prop(ics, 'ATTENDEE').find(a => a.includes('vbob'))).toContain(
      'PARTSTAT=NEEDS-ACTION;RSVP=TRUE'
    )
    expect(ics).toContain('BEGIN:VALARM\r\nACTION:DISPLAY')
    expect(ics).toContain('TRIGGER:-PT10M')
    expect(m.html).toContain('Add to Google Calendar')
    expect(m.html).toContain('Download .ics')
    expect(m.text).toContain('Google Calendar: https://calendar.google.com/calendar/render?')
    expect(m.text).toContain(`Calendar file (.ics): https://office.example.test/cal/${mid}.ics?o=`)
    expect(m.subject + m.text + m.html).not.toMatch(/[\u2013\u2014]/)
  }

  // the time moves, Cat joins, Eve is taken off
  sent.length = 0
  clock.t += 2000
  org.say({
    t: 'mupdate',
    id: mid,
    ...base,
    startAt: Date.UTC(2026, 11, 22, 15, 0),
    invitees: [bob.oid, cat.oid],
  })
  await sleep(30)
  const by = (who: string) => sent.filter(m => m.to.startsWith(who))
  expect(sent).toHaveLength(4)
  expect(by('vorg')[0].subject).toStartWith('Meeting updated: ')
  expect(by('vbob')[0].subject).toStartWith('Meeting updated: ')
  expect(by('vcat')[0].subject).toStartWith('Meeting invite: ')
  expect(by('veve')[0].subject).toStartWith('Meeting cancelled: ')
  expect(by('veve')[0].text).toContain('took you off this meeting')
  for (const m of sent) {
    const ics = m.calendar!.content
    expect(checkIcs(ics)).toEqual([])
    expect(one(ics, 'UID')).toBe(`${mid}@office.example.test`)
    expect(one(ics, 'SEQUENCE')).toBe('1')
  }
  expect(one(by('vbob')[0].calendar!.content, 'DTSTART')).toBe('20261222T150000Z')
  const eveIcs = by('veve')[0].calendar!.content
  expect(by('veve')[0].calendar!.method).toBe('CANCEL')
  expect(one(eveIcs, 'METHOD')).toBe('CANCEL')
  expect(one(eveIcs, 'STATUS')).toBe('CANCELLED')
  expect(prop(eveIcs, 'ATTENDEE')).toHaveLength(1)
  expect(prop(eveIcs, 'ATTENDEE')[0]).toContain('veve')

  // a guest-list-only edit writes to the new person only, but still moves SEQUENCE on
  sent.length = 0
  clock.t += 2000
  org.say({
    t: 'mupdate',
    id: mid,
    ...base,
    startAt: Date.UTC(2026, 11, 22, 15, 0),
    invitees: [bob.oid, cat.oid, eve.oid],
  })
  await sleep(30)
  expect(sent.map(m => m.to.replace(/\d+@.*/, ''))).toEqual(['veve'])
  expect(one(sent[0].calendar!.content, 'SEQUENCE')).toBe('2')

  // saving with nothing changed sends nothing
  sent.length = 0
  clock.t += 2000
  org.say({
    t: 'mupdate',
    id: mid,
    ...base,
    startAt: Date.UTC(2026, 11, 22, 15, 0),
    invitees: [bob.oid, cat.oid, eve.oid],
  })
  await sleep(30)
  expect(sent).toHaveLength(0)
  expect(lastMeeting(org.ws).seq).toBe(2)

  // cancel: everyone, organizer included, gets a CANCEL with a higher SEQUENCE
  clock.t += 2000
  org.say({ t: 'mcancel', id: mid })
  await sleep(30)
  expect(sent.map(m => m.to.replace(/\d+@.*/, '')).sort()).toEqual(['vbob', 'vcat', 'veve', 'vorg'])
  for (const m of sent) {
    expect(m.subject).toStartWith('Meeting cancelled: ')
    expect(m.calendar!.method).toBe('CANCEL')
    expect(checkIcs(m.calendar!.content)).toEqual([])
    expect(one(m.calendar!.content, 'SEQUENCE')).toBe('3')
    expect(one(m.calendar!.content, 'UID')).toBe(`${mid}@office.example.test`)
  }
})

test('an RSVP in the Office sends no email; a reminder carries no calendar file', async () => {
  const { office, clock, sent, connect, lastMeeting } = setup()
  const org = connect('Ann Org', `rorg${n}@example.test`)
  const bob = connect('Bob Guest', `rbob${n}@example.test`)
  clock.t += 2000
  org.say({
    t: 'mcreate',
    title: 'Sync',
    agenda: '',
    room: 'meet2',
    startAt: clock.t + 20 * 60e3,
    duration: 15,
    invitees: [bob.oid],
  })
  await sleep(30)
  sent.length = 0
  clock.t += 2000
  bob.say({ t: 'mrsvp', id: lastMeeting(org.ws).id, rsvp: 'accepted' })
  await sleep(30)
  expect(sent).toHaveLength(0)
  clock.t += 11 * 60e3
  office.tickMeetings()
  await sleep(30)
  expect(sent.length).toBe(2)
  expect(sent.every(m => !m.calendar)).toBe(true)
})

test('the .ics download: signed link, or signed in and on the meeting; cancelled is gone', async () => {
  const { office, clock, sent, connect, lastMeeting } = setup()
  const org = connect('Dan Org', `dorg${n}@example.test`)
  const bob = connect('Bob Guest', `dbob${n}@example.test`)
  const stranger = connect('Sam Other', `dsam${n}@example.test`)
  clock.t += 2000
  org.say({
    t: 'mcreate',
    title: 'Review',
    agenda: '',
    room: 'meet3',
    startAt: clock.t + 60 * 60e3,
    duration: 45,
    invitees: [bob.oid],
  })
  await sleep(30)
  const mid = lastMeeting(org.ws).id
  const link = new URL(
    /Calendar file \(\.ics\): (\S+)/.exec(sent.find(m => m.to.startsWith('dbob'))!.text)![1]
  )
  expect(link.pathname).toBe(`/cal/${mid}.ics`)
  const o = link.searchParams.get('o')!
  const k = link.searchParams.get('k')!
  const ok = office.calendarFile(mid, { oid: o, key: k })
  expect(ok.status).toBe(200)
  const body = (ok as { body: string }).body
  expect(checkIcs(body)).toEqual([])
  expect(one(body, 'METHOD')).toBe('PUBLISH')
  expect(one(body, 'UID')).toBe(`${mid}@office.example.test`)
  expect(office.calendarFile(mid, { oid: o, key: k.slice(0, -1) + 'x' }).status).toBe(404)
  expect(office.calendarFile(mid, { oid: stranger.oid, key: k }).status).toBe(404)
  expect(office.calendarFile(mid, { account: bob.acct }).status).toBe(200)
  expect(office.calendarFile(mid, { account: org.acct }).status).toBe(200)
  expect(office.calendarFile(mid, { account: stranger.acct }).status).toBe(404)
  expect(office.calendarFile('000000000000', { account: org.acct }).status).toBe(404)
  clock.t += 2000
  org.say({ t: 'mcancel', id: mid })
  await sleep(30)
  expect(office.calendarFile(mid, { oid: o, key: k }).status).toBe(410)
})

test('ics building: escaping, folding at 75 octets without splitting characters, UTC times', () => {
  expect(icsTime(Date.UTC(2026, 0, 2, 3, 4, 5, 678))).toBe('20260102T030405Z')
  expect(icsText('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne')
  const long = 'SUMMARY:' + 'Réunion équipe 🚀 '.repeat(10)
  const folded = fold(long)
  const enc = new TextEncoder()
  for (const l of folded.split('\r\n')) expect(enc.encode(l).length).toBeLessThanOrEqual(75)
  expect(folded.replace(/\r\n /g, '')).toBe(long)
  const ics = buildIcs({
    method: 'REQUEST',
    uid: 'x@y',
    sequence: 0,
    stamp: 0,
    startAt: Date.UTC(2026, 0, 1, 9),
    endAt: Date.UTC(2026, 0, 1, 10),
    title: 'Réunion équipe 🚀 '.repeat(8),
    description: '',
    location: 'Room',
    url: 'https://x/',
    organizer: { name: 'A "B"', email: 'a@x' },
    attendees: [{ name: 'C', email: 'c@x' }],
  })
  expect(checkIcs(ics)).toEqual([])
  expect(ics).toContain('ORGANIZER;CN="A B":mailto:a@x')
  expect(checkIcs(ics.replace('DTEND:20260101T100000Z', 'DTEND:20260101T080000Z'))).toContain(
    'DTEND must be after DTSTART'
  )
  expect(checkIcs(ics.replace(/\r\n/g, '\n')).length).toBeGreaterThan(0)
})

test('Google and Outlook links carry title, UTC times, details and place', () => {
  const ev = {
    title: 'Plan & go',
    startAt: Date.UTC(2026, 11, 22, 14),
    endAt: Date.UTC(2026, 11, 22, 14, 30),
    description: 'Line 1\nLine 2',
    location: 'Office, Room (https://x/)',
  }
  const g = new URL(googleCalendarLink(ev))
  expect(g.host).toBe('calendar.google.com')
  expect(g.searchParams.get('action')).toBe('TEMPLATE')
  expect(g.searchParams.get('text')).toBe('Plan & go')
  expect(g.searchParams.get('dates')).toBe('20261222T140000Z/20261222T143000Z')
  expect(g.searchParams.get('details')).toBe('Line 1\nLine 2')
  const o = new URL(outlookCalendarLink(ev))
  expect(o.host).toBe('outlook.office.com')
  expect(o.searchParams.get('rru')).toBe('addevent')
  expect(o.searchParams.get('startdt')).toBe('2026-12-22T14:00:00Z')
  expect(o.searchParams.get('enddt')).toBe('2026-12-22T14:30:00Z')
  expect(o.searchParams.get('location')).toBe('Office, Room (https://x/)')
})

test('over SMTP an invite becomes a calendar part plus invite.ics; a mixed batch splits', async () => {
  const smtp: Record<string, unknown>[] = []
  const cfg = loadMailConfig({ SMTP_USER: 'office@example.test', SMTP_PASS: 'abcd efgh ijkl mnop' })
  const mailer = createMailer(cfg, { transport: { sendMail: async m => smtp.push(m) } })
  expect(mailer.address).toBe('office@example.test')
  const ics = 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n'
  await mailer.sendBatch([
    { to: 'a@x', subject: 's', text: 't', calendar: { method: 'REQUEST', content: ics } },
  ])
  expect(smtp[0]).toMatchObject({
    to: 'a@x',
    icalEvent: { method: 'REQUEST', filename: 'invite.ics', content: ics },
  })
  expect('calendar' in smtp[0]).toBe(false)

  const calls: { url: string; body: unknown }[] = []
  let t = 0
  const resend = createMailer(
    loadMailConfig({ RESEND_API_KEY: 'k', MAIL_FROM: 'Office <team@example.test>' }),
    {
      fetch: async (url, init) => {
        const body = JSON.parse(String(init.body))
        calls.push({ url, body })
        return Array.isArray(body)
          ? Response.json({ data: body.map((_: unknown, i: number) => ({ id: 'b' + i })) })
          : Response.json({ id: 'one' })
      },
      now: () => t,
      wait: async ms => {
        t += ms
      },
    }
  )
  expect(resend.address).toBe('team@example.test')
  const out = await resend.sendBatch([
    { to: 'p1@x', subject: 's', text: 't' },
    { to: 'c1@x', subject: 's', text: 't', calendar: { method: 'CANCEL', content: ics } },
    { to: 'p2@x', subject: 's', text: 't' },
  ])
  expect(out).toEqual(['resend', 'resend', 'resend'])
  expect(calls.map(c => c.url)).toEqual([
    'https://api.resend.com/emails/batch',
    'https://api.resend.com/emails',
  ])
  expect((calls[0].body as { to: string[] }[]).map(b => b.to[0])).toEqual(['p1@x', 'p2@x'])
  expect(calls[1].body).toMatchObject({
    to: ['c1@x'],
    attachments: [
      { filename: 'cancel.ics', content_type: 'text/calendar; charset=utf-8; method=CANCEL' },
    ],
  })
})

test('delete: the creator and an Office owner may, anyone else is refused; no reminder fires after', async () => {
  const { office, clock, sent, connect, lastMeeting } = setup()
  const org = connect('Olu Org', `xorg${n}@example.test`)
  const bob = connect('Bob Guest', `xbob${n}@example.test`)
  const other = connect('Ola Other', `xoth${n}@example.test`)
  const boss = connect('Boss Owner', 'boss@example.test')
  const make = async (title: string, startAt = clock.t + 30 * 60e3) => {
    clock.t += 2000
    org.say({
      t: 'mcreate',
      title,
      agenda: '',
      room: 'meet1',
      startAt,
      duration: 15,
      invitees: [bob.oid, other.oid],
    })
    await sleep(30)
    return lastMeeting(org.ws).id
  }
  const notices = (p: { ws: { got: ServerMessage[] } }) =>
    p.ws.got.filter(m => m.t === 'notice').map(m => (m as { text: string }).text)

  // a guest who is not the creator, and not an owner: refused, nothing sent, meeting stays
  const a = await make('Alpha')
  sent.length = 0
  clock.t += 2000
  other.say({ t: 'mcancel', id: a })
  bob.say({ t: 'mcancel', id: a })
  await sleep(30)
  expect(notices(other).at(-1)).toBe(
    'Only the organizer or an Office owner can delete this meeting'
  )
  expect(notices(bob).at(-1)).toBe('Only the organizer or an Office owner can delete this meeting')
  expect(office.calendarFile(a, { account: org.acct }).status).toBe(200)
  expect(sent).toHaveLength(0)

  // the creator deletes it: off every list, guests get the cancel
  clock.t += 2000
  org.say({ t: 'mcancel', id: a })
  await sleep(30)
  expect(lastMeeting(bob.ws)?.id).not.toBe(a)
  expect(sent.map(m => m.calendar?.method)).toEqual(['CANCEL', 'CANCEL', 'CANCEL'])
  expect(sent.find(m => m.to.startsWith('xbob'))!.text).toContain('Olu Org cancelled this meeting')

  // an owner deletes someone else's meeting: the cancel says who did it, and the reminder never fires
  const b = await make('Beta', clock.t + 12 * 60e3)
  sent.length = 0
  clock.t += 2000
  boss.say({ t: 'mcancel', id: b })
  await sleep(30)
  expect(sent).toHaveLength(3)
  expect(sent.find(m => m.to.startsWith('xbob'))!.text).toContain(
    'Boss Owner cancelled this meeting'
  )
  sent.length = 0
  clock.t += 5 * 60e3
  office.tickMeetings()
  clock.t += 10 * 60e3
  office.tickMeetings()
  await sleep(30)
  expect(sent).toHaveLength(0)
  expect(
    bob.ws.got.filter(
      m => m.t === 'meeting' && (m as { meeting?: { id: string } }).meeting?.id === b
    )
  ).toHaveLength(0)

  // a live meeting: deleting it ends it for everyone, and its room is free again
  const c = await make('Gamma', clock.t + 60e3)
  clock.t += 61e3
  office.tickMeetings()
  expect(office.liveMeetings().map(m => m.id)).toContain(c)
  clock.t += 2000
  boss.say({ t: 'mcancel', id: c })
  await sleep(30)
  expect(office.liveMeetings().map(m => m.id)).not.toContain(c)
  clock.t += 2000
  org.say({
    t: 'mcreate',
    title: 'Same room',
    agenda: '',
    room: 'meet1',
    startAt: clock.t + 60e3,
    duration: 15,
    invitees: [bob.oid],
  })
  await sleep(30)
  expect(lastMeeting(org.ws).title).toBe('Same room')
})
