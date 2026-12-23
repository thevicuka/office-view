// The words of the meeting emails. Plain text, no dashes used as punctuation, times in the
// reader's own time zone (UTC, or MAIL_TZ, until their browser has told us otherwise).
import type { Meeting } from '@/types'

export const DEFAULT_TZ = process.env.MAIL_TZ?.trim() || 'UTC'
const OFFICE_URL = process.env.OFFICE_PUBLIC_URL?.trim().replace(/\/+$/, '')
export const JOIN_LINE = OFFICE_URL
  ? `Join in the Office: ${OFFICE_URL}`
  : 'Join in the Office from your browser.'

export const validTimeZone = (tz: unknown): tz is string => {
  if (typeof tz !== 'string' || !tz || tz.length > 60) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** "Tue, Dec 22, 2:00 PM EST" in the given zone. */
export const formatWhen = (ms: number, tz: string = DEFAULT_TZ): string => {
  const zone = validTimeZone(tz) ? tz : DEFAULT_TZ
  const text = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(ms))
  const abbr =
    zone === 'UTC'
      ? 'UTC'
      : (new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'short' })
          .formatToParts(new Date(ms))
          .find(p => p.type === 'timeZoneName')?.value ?? zone)
  return `${text.replace(/,? at /, ', ')} ${abbr}`.replace(/\u202f/g, ' ')
}

const first = (name: string) => name.trim().split(/\s+/)[0] || 'there'

/** Links for putting the meeting in a calendar: Google, Outlook and the .ics file. */
export type CalendarLinks = { google: string; outlook: string; ics: string }

export type MailFacts = {
  meeting: Meeting
  roomName: string
  organizer: string
  name: string
  tz?: string
  cal?: CalendarLinks
}

const calText = (cal?: CalendarLinks) =>
  cal
    ? [
        '',
        'Add it to your calendar:',
        `Google Calendar: ${cal.google}`,
        `Outlook: ${cal.outlook}`,
        `Calendar file (.ics): ${cal.ics}`,
      ]
    : []

const escHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!
  )

const button = (href: string, label: string, primary = false) =>
  `<a href="${escHtml(href)}" style="display:inline-block;margin:0 8px 8px 0;padding:10px 16px;border-radius:8px;font:600 14px/1.2 Arial,sans-serif;text-decoration:none;${
    primary
      ? 'background:#3157e0;color:#ffffff;border:1px solid #3157e0'
      : 'background:#ffffff;color:#1f2a44;border:1px solid #c9d1e3'
  }">${escHtml(label)}</a>`

/** The same words as the text part, plus the calendar buttons. */
const toHtml = (text: string, cal?: CalendarLinks) => {
  const body = text.split('\n\nAdd it to your calendar:')[0]
  const paras = body
    .split('\n\n')
    .map(p => `<p style="margin:0 0 14px">${p.split('\n').map(escHtml).join('<br>')}</p>`)
    .join('')
  const buttons = cal
    ? `<p style="margin:18px 0 6px;font-weight:600">Add it to your calendar</p><div>${button(cal.google, 'Add to Google Calendar', true)}${button(cal.outlook, 'Outlook')}${button(cal.ics, 'Download .ics')}</div>`
    : ''
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f5f7fb"><div style="max-width:560px;margin:0 auto;padding:24px;background:#ffffff;border-radius:12px;font:15px/1.5 Arial,sans-serif;color:#1f2a44">${paras}${buttons}</div></body></html>`
}

const withHtml = (subject: string, lines: string[], cal?: CalendarLinks) => {
  const text = [...lines, ...calText(cal)].join('\n')
  return cal ? { subject, text, html: toHtml(text, cal) } : { subject, text }
}

const details = ({ meeting: m, roomName, organizer, tz }: MailFacts) => [
  `Meeting: ${m.title}`,
  `When: ${formatWhen(m.startAt, tz)}`,
  `Room: ${roomName}`,
  `Scheduled by: ${organizer}`,
  ...(m.agenda ? [`Agenda: ${m.agenda}`] : []),
]

export const inviteMail = (f: MailFacts) =>
  withHtml(
    `Meeting invite: ${f.meeting.title}, ${formatWhen(f.meeting.startAt, f.tz)}`,
    [
      `Hi ${first(f.name)},`,
      '',
      `${f.organizer} scheduled a meeting with you in the Office.`,
      '',
      ...details(f),
      '',
      JOIN_LINE,
    ],
    f.cal
  )

/** The organizer's own copy, so the meeting lands in their calendar too. */
export const scheduledMail = (f: MailFacts) =>
  withHtml(
    `Meeting scheduled: ${f.meeting.title}, ${formatWhen(f.meeting.startAt, f.tz)}`,
    [
      `Hi ${first(f.name)},`,
      '',
      'You scheduled this meeting in the Office. This email puts it in your calendar.',
      '',
      ...details(f),
      '',
      JOIN_LINE,
    ],
    f.cal
  )

export const updateMail = (f: MailFacts) =>
  withHtml(
    `Meeting updated: ${f.meeting.title}, ${formatWhen(f.meeting.startAt, f.tz)}`,
    [
      `Hi ${first(f.name)},`,
      '',
      `${f.organizer} changed this meeting in the Office. Your calendar updates with this email.`,
      '',
      ...details(f),
      '',
      JOIN_LINE,
    ],
    f.cal
  )

/** Sent when the meeting is cancelled, or when this person is taken off it. */
export const cancelMail = (f: MailFacts & { removed?: boolean; by?: string }) =>
  withHtml(`Meeting cancelled: ${f.meeting.title}, ${formatWhen(f.meeting.startAt, f.tz)}`, [
    `Hi ${first(f.name)},`,
    '',
    f.removed
      ? `${f.organizer} took you off this meeting in the Office. It is removed from your calendar.`
      : `${f.by ?? f.organizer} cancelled this meeting in the Office. It is removed from your calendar.`,
    '',
    `Meeting: ${f.meeting.title}`,
    `When: ${formatWhen(f.meeting.startAt, f.tz)}`,
    `Room: ${f.roomName}`,
  ])

export const reminderMail = (f: MailFacts & { minutes: number }) => {
  const { meeting: m, roomName, organizer, name, tz, minutes } = f
  const left = minutes <= 1 ? 'in 1 minute' : `in ${minutes} minutes`
  return {
    subject: `Starting ${left}: ${m.title}`,
    text: [
      `Hi ${first(name)},`,
      '',
      `Your meeting "${m.title}" starts ${left}, at ${formatWhen(m.startAt, tz)}.`,
      '',
      `Room: ${roomName}`,
      `Scheduled by: ${organizer}`,
      '',
      JOIN_LINE,
    ].join('\n'),
  }
}
