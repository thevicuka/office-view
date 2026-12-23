// Meeting emails and the 10-minute reminder: who is written to, what the words say, in whose time
// zone, and that nothing is sent twice. A fake sender and fake push stand in for the network.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccounts, type Accounts } from '@/lib/accounts'
import { createMailer, loadMailConfig, type MailMessage, type Mailer } from '@/lib/mail'
import { formatWhen, inviteMail, JOIN_LINE, reminderMail } from '@/lib/meeting-mail'
import { checkIcs } from '@/lib/ics'
import { createOffice } from '@/lib/office'
import type { Push, PushMessage } from '@/lib/push'
import type { OfficeMap, ServerMessage } from '@/types'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap
let accounts: Accounts
beforeAll(() => {
  accounts = createAccounts(mkdtempSync(join(tmpdir(), 'mm-acct-')))
})
afterAll(() => accounts.close())

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
let n = 0
const setup = (mailer?: Mailer) => {
  const sent: MailMessage[] = []
  const pushed: { oid: string; msg: PushMessage }[] = []
  const zones: Record<string, string> = {}
  const push = {
    has: () => true,
    notify: (oid: string, msg: PushMessage) => {
      pushed.push({ oid, msg })
      return Promise.resolve(1)
    },
    timeZoneOf: (oid: string) => zones[oid],
  } as unknown as Push
  const mail: Mailer = mailer ?? {
    enabled: true,
    sendBatch: async messages => messages.map(m => (sent.push(m), 'resend' as const)),
  }
  const clock = { t: Date.UTC(2026, 11, 22, 12, 0) } // 1:00 PM UTC
  const office = createOffice(
    map,
    { port: 0, dataDir: mkdtempSync(join(tmpdir(), 'mm-')), basePath: '', testMode: false },
    accounts,
    new Map(),
    undefined,
    { now: () => clock.t, push, mail }
  )
  const connect = (name: string, email: string) => {
    const seeded = accounts.seed(`k${++n}-${Date.now()}`, name, 'member')
    if (email.includes('@')) accounts.setEmail(seeded.id, email)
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
    return { say, ws, oid: w.players.find(p => p.id === w.id)!.oid }
  }
  return { office, clock, sent, pushed, zones, connect }
}

test('adding someone to a meeting emails them with title, time in their zone, organizer and the join line', async () => {
  const { clock, sent, zones, connect } = setup()
  const org = connect('Alex Test', `org${n}@example.com`)
  const bob = connect('Bob Reed', `bob${n}@example.com`)
  const eve = connect('Eve Stone', `eve${n}@example.com`)
  zones[eve.oid] = 'America/New_York'
  clock.t += 2000
  org.say({
    t: 'mcreate',
    title: 'Marketing Sync',
    agenda: '',
    room: 'meet1',
    startAt: Date.UTC(2026, 11, 22, 13, 0), // 1:00 PM UTC
    duration: 30,
    invitees: [bob.oid, eve.oid],
  })
  await sleep(10)
  expect(sent).toHaveLength(3) // both guests, plus the organizer's own calendar copy
  expect(sent.find(m => m.to.startsWith('org'))!.subject).toBe(
    'Meeting scheduled: Marketing Sync, Tue, Dec 22, 1:00 PM UTC'
  )
  const toBob = sent.find(m => m.to.startsWith('bob'))!
  const toEve = sent.find(m => m.to.startsWith('eve'))!
  expect(toBob.subject).toBe('Meeting invite: Marketing Sync, Tue, Dec 22, 1:00 PM UTC')
  expect(toBob.text).toContain('Hi Bob,')
  expect(toBob.text).toContain('Alex Test scheduled a meeting with you in the Office.')
  expect(toBob.text).toContain('Meeting: Marketing Sync')
  expect(toBob.text).toContain('Scheduled by: Alex Test')
  expect(toBob.text).toContain(JOIN_LINE)
  expect(toEve.text).toContain('When: Tue, Dec 22, 8:00 AM EST')
  for (const m of sent) expect(m.subject + m.text).not.toMatch(/[\u2013\u2014]/) // no dashes as punctuation

  // editing keeps the old invitees quiet and writes only to the newly added one
  const mid = (org.ws.got.filter(m => m.t === 'meetings').at(-1) as { meetings: { id: string }[] })
    .meetings[0].id
  const cat = connect('Cat Dune', `cat${n}@example.com`)
  clock.t += 2000
  org.say({
    t: 'mupdate',
    id: mid,
    title: 'Marketing Sync',
    agenda: '',
    room: 'meet1',
    startAt: Date.UTC(2026, 11, 22, 13, 0),
    duration: 30,
    invitees: [bob.oid, eve.oid, cat.oid],
  })
  await sleep(10)
  expect(sent).toHaveLength(4)
  expect(sent[3].to.startsWith('cat')).toBe(true)
})

test('10 minutes before start: banner message, push and email to everyone going, once; declined get none', async () => {
  const { office, clock, sent, pushed, connect } = setup()
  const org = connect('Alex Test', `org${n}@example.com`)
  const bob = connect('Bob Reed', `bob${n}@example.com`)
  const eve = connect('Eve Stone', `eve${n}@example.com`)
  clock.t += 2000
  org.say({
    t: 'mcreate',
    title: 'Handoff',
    agenda: '',
    room: 'meet2',
    startAt: clock.t + 30 * 60e3,
    duration: 30,
    invitees: [bob.oid, eve.oid],
  })
  const mid = (org.ws.got.filter(m => m.t === 'meetings').at(-1) as { meetings: { id: string }[] })
    .meetings[0].id
  clock.t += 1500
  eve.say({ t: 'mrsvp', id: mid, rsvp: 'declined' })
  await sleep(10)
  sent.length = 0
  pushed.length = 0

  clock.t += 19 * 60e3 // 11 minutes before: nothing yet
  office.tickMeetings()
  expect(sent).toHaveLength(0)
  clock.t += 60e3 + 2000 // just under 10 minutes before
  office.tickMeetings()
  office.tickMeetings()
  await sleep(10)
  expect(org.ws.got.filter(m => m.t === 'meeting' && m.phase === 'reminder')).toHaveLength(1)
  expect(bob.ws.got.filter(m => m.t === 'meeting' && m.phase === 'reminder')).toHaveLength(1)
  expect(eve.ws.got.filter(m => m.t === 'meeting')).toHaveLength(0)
  expect(sent.map(m => m.to.split('@')[0].replace(/\d+/g, '')).sort()).toEqual(['bob', 'org'])
  expect(sent[0].subject).toBe('Starting in 10 minutes: Handoff')
  expect(sent[0].text).toContain(JOIN_LINE)
  expect(pushed.map(p => p.msg.tag)).toEqual(['meeting-reminder', 'meeting-reminder'])
  expect(pushed[0].msg.title).toBe('Handoff starts in 10 min')
  expect(pushed.map(p => p.oid).sort()).toEqual([org.oid, bob.oid].sort())
})

test('wording: invite and reminder texts, time zones', () => {
  const meeting = {
    id: 'a',
    title: 'Handoff',
    agenda: 'Slides',
    room: 'meet1',
    startAt: Date.UTC(2026, 11, 22, 15, 0),
    endAt: 0,
    organizer: 'x',
    attendees: {},
    names: {},
    createdAt: 0,
    cancelled: false,
    reminded: false,
    started: false,
    ended: false,
  }
  expect(formatWhen(meeting.startAt)).toBe('Tue, Dec 22, 3:00 PM UTC')
  expect(formatWhen(meeting.startAt, 'Not/AZone')).toBe('Tue, Dec 22, 3:00 PM UTC') // bad zone falls back
  expect(
    inviteMail({ meeting, roomName: 'Genesis', organizer: 'Alex', name: 'Ann Lee' }).text
  ).toBe(
    [
      'Hi Ann,',
      '',
      'Alex scheduled a meeting with you in the Office.',
      '',
      'Meeting: Handoff',
      'When: Tue, Dec 22, 3:00 PM UTC',
      'Room: Genesis',
      'Scheduled by: Alex',
      'Agenda: Slides',
      '',
      'Join in the Office from your browser.',
    ].join('\n')
  )
  expect(
    reminderMail({ meeting, roomName: 'Genesis', organizer: 'Alex', name: 'Ann Lee', minutes: 1 })
      .subject
  ).toBe('Starting in 1 minute: Handoff')
})

const mailEnv = {
  RESEND_API_KEY: 'test-key',
  MAIL_FROM: 'Office View <team@example.com>',
  SMTP_USER: 'backup@example.test',
  SMTP_PASS: 'abcd efgh ijkl mnop',
}
const mailMessage = { to: 'guest@example.test', subject: 'Invite', text: 'Join the meeting' }
const accepted = (init: RequestInit) =>
  Response.json({
    data: JSON.parse(String(init.body)).map((_: unknown, i: number) => ({ id: 'email-' + i })),
  })

test('a member invites 12 guests: one Resend request per invite, each carrying its calendar file', async () => {
  const batches: { url: string; init: RequestInit }[] = []
  const smtp: Record<string, unknown>[] = []
  let t = 0
  const mail = createMailer(loadMailConfig(mailEnv), {
    fetch: async (url, init) => {
      batches.push({ url, init })
      return Response.json({ id: 'email-' + batches.length })
    },
    now: () => t,
    wait: async ms => {
      t += ms
    },
    transport: { sendMail: async message => smtp.push(message) },
  })
  const { clock, connect } = setup(mail)
  const organizer = connect('Organizer Member', 'batch-organizer@example.test')
  const addresses = Array.from({ length: 12 }, (_, i) => 'batch-guest-' + i + '@example.test')
  const guests = addresses.map((email, i) => connect('Guest' + i + ' Test', email))
  clock.t += 2000
  organizer.say({
    t: 'mcreate',
    title: 'Team Town Hall',
    agenda: '',
    room: 'meet1',
    startAt: clock.t + 30 * 60e3,
    duration: 30,
    invitees: guests.map(guest => guest.oid),
  })
  await sleep(30)
  expect(batches).toHaveLength(13) // organizer + 12 guests
  expect(new Set(batches.map(b => b.url))).toEqual(new Set(['https://api.resend.com/emails']))
  const requests = batches.map(b => JSON.parse(String(b.init.body)))
  const keys = batches.map(b => new Headers(b.init.headers).get('Idempotency-Key'))
  expect(new Set(keys).size).toBe(13)
  const uids = new Set<string>()
  for (const [i, to] of addresses.entries()) {
    const r = requests.find(x => x.to[0] === to)
    expect(r).toMatchObject({ to: [to], from: mailEnv.MAIL_FROM })
    expect(r.text).toContain('Hi Guest' + i + ',')
    expect(r.html).toContain('Add to Google Calendar')
    expect(r.attachments).toHaveLength(1)
    expect(r.attachments[0]).toMatchObject({
      filename: 'invite.ics',
      content_type: 'text/calendar; charset=utf-8; method=REQUEST',
    })
    const ics = Buffer.from(r.attachments[0].content, 'base64').toString('utf8')
    expect(checkIcs(ics)).toEqual([])
    expect(ics).toContain('ORGANIZER;CN="Organizer Member":mailto:team@example.com')
    uids.add(/UID:(.*)/.exec(ics)![1])
  }
  expect(uids.size).toBe(1) // one event, the same for everyone
  expect(smtp).toHaveLength(0)
})

test('mail disabled and SMTP-only modes still return one outcome per message', async () => {
  expect(loadMailConfig({})).toBeNull()
  expect(createMailer(null).enabled).toBe(false)
  expect(await createMailer(null).sendBatch([mailMessage])).toEqual(['failed'])
  const cfg = loadMailConfig({ SMTP_USER: 'office@example.com', SMTP_PASS: 'abcd efgh ijkl mnop' })
  expect(cfg).toMatchObject({
    kind: 'smtp',
    host: 'smtp.gmail.com',
    port: 465,
    pass: 'abcdefghijklmnop',
    from: 'Office View <office@example.com>',
  })
  const deliveries: Record<string, unknown>[] = []
  const smtp = createMailer(cfg, {
    transport: {
      sendMail: async m => {
        if (m.to === 'offline@example.test') throw new Error('offline')
        deliveries.push(m)
      },
    },
  })
  expect(
    await smtp.sendBatch([mailMessage, { ...mailMessage, to: 'offline@example.test' }])
  ).toEqual(['smtp', 'failed'])
  expect(deliveries).toMatchObject([{ ...mailMessage, from: 'Office View <office@example.com>' }])
})

test('temporary request throttling honors Retry-After and retries the same batch before the next', async () => {
  const calls: { key?: string | null; body: string }[] = []
  const waits: number[] = []
  let now = 0
  const mail = createMailer(loadMailConfig(mailEnv), {
    fetch: async (_, init) => {
      calls.push({
        key: new Headers(init.headers).get('Idempotency-Key'),
        body: String(init.body),
      })
      if (calls.length === 1) {
        return Response.json(
          { name: 'rate_limit_exceeded' },
          { status: 429, headers: { 'Retry-After': '2' } }
        )
      }
      return accepted(init)
    },
    now: () => now,
    wait: async ms => {
      waits.push(ms)
      now += ms
    },
    transport: {
      sendMail: async () => {
        throw new Error('Unexpected SMTP fallback')
      },
    },
  })
  const results = await Promise.all([
    mail.sendBatch([mailMessage]),
    mail.sendBatch([{ ...mailMessage, to: 'next@example.test' }]),
  ])
  expect(results).toEqual([['resend'], ['resend']])
  expect(waits).toEqual([2000, 250])
  expect(calls).toHaveLength(3)
  expect(calls[0].key).toBeTruthy()
  expect(calls[0]).toEqual(calls[1])
  expect(calls[2].key).not.toBe(calls[0].key)
  expect(calls[2].body).toContain('next@example.test')
})

test('Gmail handles a confirmed Resend outage or sending quota, with bounded retries', async () => {
  const smtp: Record<string, unknown>[] = []
  const transport = { sendMail: async (message: Record<string, unknown>) => smtp.push(message) }
  for (const [status, name, attempts] of [
    [503, 'service_unavailable', 3],
    [429, 'daily_quota_exceeded', 1],
    [403, 'invalid_permission', 1],
  ] as const) {
    let calls = 0
    const mail = createMailer(loadMailConfig(mailEnv), {
      fetch: async () => {
        calls++
        return Response.json({ name }, { status })
      },
      wait: async () => {},
      transport,
    })
    expect(await mail.sendBatch([mailMessage])).toEqual(['smtp'])
    expect(calls).toBe(attempts)
  }
  expect(smtp).toHaveLength(3)
  expect(smtp[0]).toMatchObject({ ...mailMessage, from: 'Office View <backup@example.test>' })
})

test('persistent throttling or an ambiguous batch result never sends through Gmail', async () => {
  let smtp = 0
  for (const [scenario, expectedCalls, outcome] of [
    ['rate limited', 3, 'failed'],
    ['long Retry-After', 1, 'failed'],
    ['lost response then forbidden', 2, 'unconfirmed'],
    ['partial confirmation', 3, 'unconfirmed'],
    ['same key rejected', 1, 'unconfirmed'],
  ] as const) {
    let calls = 0
    const mail = createMailer(loadMailConfig(mailEnv), {
      fetch: async () => {
        calls++
        if (scenario === 'lost response then forbidden') {
          if (calls === 1) throw new Error('lost response')
          return Response.json({ name: 'invalid_permission' }, { status: 403 })
        }
        if (scenario === 'partial confirmation') return Response.json({ data: [] })
        if (scenario === 'same key rejected') {
          return Response.json({ name: 'invalid_idempotent_request' }, { status: 409 })
        }
        return Response.json(
          { name: 'rate_limit_exceeded' },
          {
            status: 429,
            headers: { 'Retry-After': scenario === 'long Retry-After' ? '60' : '1' },
          }
        )
      },
      wait: async () => {},
      transport: {
        sendMail: async () => {
          smtp++
        },
      },
    })
    expect(await mail.sendBatch([mailMessage])).toEqual([outcome])
    expect(calls).toBe(expectedCalls)
  }
  expect(smtp).toBe(0)
})

test('a long 429 cooldown holds further batches even on the last attempt', async () => {
  for (const longCooldownOnCall of [1, 3]) {
    let now = 0
    let calls = 0
    let smtp = 0
    const mail = createMailer(loadMailConfig(mailEnv), {
      now: () => now,
      wait: async ms => {
        now += ms
      },
      fetch: async () =>
        Response.json(
          { name: 'rate_limit_exceeded' },
          {
            status: 429,
            headers: { 'Retry-After': ++calls === longCooldownOnCall ? '60' : '1' },
          }
        ),
      transport: {
        sendMail: async () => {
          smtp++
        },
      },
    })
    expect(
      await Promise.all([mail.sendBatch([mailMessage]), mail.sendBatch([mailMessage])])
    ).toEqual([['failed'], ['failed']])
    expect(calls).toBe(longCooldownOnCall)
    expect(smtp).toBe(0)
  }
})

test('shutdown drains pending mail and a retry recovers the same reminder confirmation', async () => {
  const keys: (string | null)[] = []
  let now = 0
  const mail = createMailer(loadMailConfig(mailEnv), {
    now: () => now,
    wait: async ms => {
      now += ms
    },
    fetch: async (_, init) => {
      keys.push(new Headers(init.headers).get('Idempotency-Key'))
      return keys.length === 1 ? new Response('{"data":') : accepted(init)
    },
  })
  const delivery = mail.sendBatch([mailMessage], 'reminder/meeting-id/1797954000000')
  await mail.drain?.()
  expect(await delivery).toEqual(['resend'])
  expect(keys).toEqual(Array(2).fill('office-meeting/reminder/meeting-id/1797954000000'))
  expect(await mail.sendBatch([mailMessage])).toEqual(['failed'])
})
