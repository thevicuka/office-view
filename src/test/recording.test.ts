// Meeting recording end to end on the server side: who may start and stop, the consent notes in
// chat and the mid-call notice, the recorder leaving (hand-off to part 2), pieces arriving in order,
// a restart mid-recording, Drive not connected yet, and the resumable upload into
// "Office View Recordings/<room>/<date>" with the link posted in the room chat.
// Google is a fake on localhost (fake-google.ts); the real one is checked by hand, see the PR.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccounts, type Accounts } from '@/lib/accounts'
import { CHUNK, createDrive, loadDriveConfig } from '@/lib/drive'
import { createOffice } from '@/lib/office'
import { createRecordings, fileName, GRACE_MS } from '@/lib/recording'
import type { Account, OfficeMap, PublicPlayer, ServerMessage } from '@/types'
import { startFakeGoogle } from './fake-google'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap
const T = map.tile
const at = (tx: number, ty: number) => ({ x: tx * T + T / 2, y: ty * T + T / 2 })
const CONF = at(45, 12) // the Conference room
const CONF_B = at(43, 12)
const HALL = at(44, 17)

let google: ReturnType<typeof startFakeGoogle>
let accounts: Accounts
beforeAll(() => {
  google = startFakeGoogle()
  accounts = createAccounts(mkdtempSync(join(tmpdir(), 'rec-acc-')))
})
afterAll(() => {
  google.stop()
  accounts.close()
})

const newDir = () => mkdtempSync(join(tmpdir(), 'rec-'))
const driveFor = (dir: string) => createDrive(loadDriveConfig(google.env), dir)
const connected = async (dir: string) => {
  const d = driveFor(dir)
  expect(await d.finishConnect('good-code', 'http://localhost/cb')).toBe('team@example.com')
  return d
}
const until = async (ok: () => boolean, ms = 5000) => {
  const t0 = Date.now()
  while (!ok()) {
    if (Date.now() - t0 > ms) throw new Error('timed out')
    await Bun.sleep(20)
  }
}

class FakeSocket extends EventEmitter {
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
let n = 0
const newAccount = (name: string, role: 'admin' | 'member' = 'member') =>
  accounts.seed(`r${++n}_${Date.now()}`, name, role)
/** MODERATORS: moderators. */
const RECORDERS = new Set<string>()
const exec = (name: string) => {
  const a = newAccount(name, 'member')
  RECORDERS.add(String(a.username).toLowerCase())
  return a
}

type Office = ReturnType<typeof createOffice>
const connect = (office: Office, acct: Account) => {
  const ws = new FakeSocket()
  office.onConnection(ws as unknown as WebSocket, acct)
  const say = (m: object) => ws.emit('message', JSON.stringify(m))
  say({ t: 'join', token: 'x' })
  const welcome = ws.got.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>
  const self = welcome.players.find(p => p.id === welcome.id) as PublicPlayer
  const of = <K extends ServerMessage['t']>(t: K) =>
    ws.got.filter(m => m.t === t) as Extract<ServerMessage, { t: K }>[]
  return {
    ws,
    say,
    self,
    id: welcome.id,
    of,
    where: undefined as { x: number; y: number } | undefined,
  }
}
let clock = 0
const walkTo = (c: ReturnType<typeof connect>, to: { x: number; y: number }) => {
  let { x, y } = c.where ?? c.self
  const realNow = Date.now
  let fake = Math.max(realNow(), clock)
  let first = true
  Date.now = () => fake
  try {
    while (Math.hypot(to.x - x, to.y - y) > 1) {
      fake += 1000
      const d = Math.hypot(to.x - x, to.y - y)
      const k = Math.min(1, (first ? 60 : 500) / d)
      first = false
      x += (to.x - x) * k
      y += (to.y - y) * k
      c.say({ t: 'move', x, y })
    }
  } finally {
    Date.now = realNow
    clock = fake
  }
  c.where = { x, y }
}
const office = (dir: string, drive = driveFor(dir)) =>
  createOffice(
    map,
    { port: 0, dataDir: dir, basePath: '', testMode: false, recorders: RECORDERS },
    accounts,
    new Map(),
    drive,
    { graceMs: 0 } // these tests check what happens once someone is really gone (grace: grace.test.ts)
  )
/** What the recorder's browser does: posts pieces with the key it was given. */
const post = (
  o: Office,
  go: Extract<ServerMessage, { t: 'recgo' }>,
  seq: number,
  body: Buffer,
  final = false
) =>
  o.recordings!.chunk({
    part: go.part,
    key: go.key,
    seq,
    final,
    mime: 'video/webm;codecs=vp8,opus',
    body,
  })
const officeLines = (c: ReturnType<typeof connect>) =>
  c
    .of('chat')
    .filter(m => m.by === 'office')
    .map(m => m.text)

test('record a call: badge state for all, notes in chat, upload to the room and date folder, link posted', async () => {
  const dir = newDir()
  const o = office(dir, await connected(dir))
  const anna = connect(o, exec('Anna')) // a moderator
  const ben = connect(o, newAccount('Ben'))
  walkTo(anna, CONF)
  walkTo(ben, CONF_B)
  expect(anna.of('rec')[0]?.can).toBe(true) // her page shows the Record button
  expect(ben.of('rec')[0]?.can).toBe(false) // his does not

  anna.say({ t: 'recstart' })
  // everyone in the office learns the room is being recorded (the page shows the red badge)
  for (const c of [anna, ben]) expect(c.of('rec').at(-1)?.rooms.conference?.by).toBe('Anna')
  expect(officeLines(ben)[0]).toContain('● Recording started by Anna')
  const go = anna.of('recgo')[0]
  expect(go.room).toBe('conference')
  expect(ben.of('recgo')).toHaveLength(0) // only one browser records

  const piece = Buffer.alloc(300_000, 7)
  expect(post(o, go, 0, piece).code).toBe(200)
  expect(post(o, go, 0, piece).code).toBe(200) // a retry of the same piece is not written twice
  expect(post(o, go, 2, piece).code).toBe(409) // a gap is refused
  expect(post(o, go, 1, piece).code).toBe(200)
  expect(
    o.recordings!.chunk({ ...go, seq: 2, final: false, mime: '', body: piece, key: 'wrong' }).code
  ).toBe(403)

  ben.say({ t: 'recstop' }) // not a moderator: ignored
  expect(ben.of('rec').at(-1)?.rooms.conference).toBeDefined()
  anna.say({ t: 'recstop' })
  expect(anna.of('recend')[0]?.part).toBe(go.part) // Anna's browser sends what it still holds
  expect(officeLines(anna).at(-1)).toMatch(/■ Recording stopped by Anna after \d+ seconds/)
  expect(anna.of('rec').at(-1)?.rooms.conference).toBeUndefined()
  expect(post(o, go, 2, Buffer.alloc(1000, 1), true).code).toBe(200)

  await until(() => officeLines(anna).some(t => t.startsWith('Recording saved to Google Drive')))
  const saved = anna.of('chat').find(m => m.text.startsWith('Recording saved'))!
  expect(saved.link).toMatch(/^https:\/\/drive\.google\.com\/file\/d\//)
  const file = [...google.files.values()].find(f => saved.link!.includes(f.id))!
  expect(file.data?.length).toBe(601_000)
  expect(file.mimeType).toBe('video/webm')
  expect(file.name).toMatch(/^Conference room \d{4}-\d\d-\d\d \d\d\.\d\d UTC - Anna, Ben\.webm$/)
  expect(google.pathOf(file)).toMatch(/^Office View Recordings\/Conference room\/\d{4}-\d\d-\d\d$/)
  // the local copy is gone once Drive has it; the note stays in the room's saved chat
  expect(readdirSync(join(dir, 'recordings')).filter(f => f.endsWith('.media'))).toEqual([])
  o.flush()
  const chat = JSON.parse(readFileSync(join(dir, 'chat.json'), 'utf8'))
  expect(chat.conference.some((m: { link?: string }) => m.link === saved.link)).toBe(true)
})

test('wrong person: nobody but moderators can start or stop, admins included', async () => {
  const dir = newDir()
  const o = office(dir, await connected(dir))
  const admin = connect(o, newAccount('Ada', 'admin'))
  const member = connect(o, newAccount('Mo'))
  const cleo = connect(o, exec('Cleo'))
  walkTo(admin, CONF)
  walkTo(member, CONF_B)
  expect(admin.of('rec')[0]?.can).toBe(false)
  for (const c of [admin, member]) {
    c.say({ t: 'recstart' })
    expect(c.of('notice').at(-1)?.text).toBe('Only moderators can start a recording')
  }
  expect(o.recordings!.state()).toEqual({})
  expect([admin, member, cleo].every(c => c.of('recgo').length === 0)).toBe(true)

  walkTo(cleo, at(46, 11))
  cleo.say({ t: 'recstart' })
  expect(cleo.of('recgo')).toHaveLength(1)
  admin.say({ t: 'recstop' }) // in the call, an admin, but not a moderator
  member.say({ t: 'recstop', room: 'conference' })
  expect(o.recordings!.state().conference?.by).toBe('Cleo')
})

test('a Brainstorm room recording goes to its own Drive folder', async () => {
  const dir = newDir()
  const o = office(dir, await connected(dir))
  const vic = connect(o, exec('Vic'))
  const r = map.rooms.find(q => q.id === 'brainstorm')!
  walkTo(vic, HALL)
  walkTo(vic, { x: (r.spot[0] + 0.5) * T, y: HALL.y })
  walkTo(vic, at(r.spot[0], r.spot[1]))
  vic.say({ t: 'recstart' })
  const go = vic.of('recgo')[0]
  expect(go.room).toBe('brainstorm')
  expect(post(o, go, 0, Buffer.alloc(2_500, 3)).code).toBe(200)
  vic.say({ t: 'recstop' })
  expect(post(o, go, 1, Buffer.alloc(500, 4), true).code).toBe(200)
  await until(() =>
    [...google.files.values()].some(f => f.name.startsWith('Brainstorm room ') && f.data)
  )
  const file = [...google.files.values()].find(
    f => f.name.startsWith('Brainstorm room ') && f.data
  )!
  expect(file.data?.length).toBe(3_000)
  expect(google.pathOf(file)).toMatch(/^Office View Recordings\/Brainstorm room\/\d{4}-\d\d-\d\d$/)
})

test('every room with its own call can be recorded, the corridor cannot', async () => {
  const dir = newDir()
  const o = office(dir, await connected(dir))
  const vic = connect(o, exec('Vic'))
  walkTo(vic, HALL)
  vic.say({ t: 'recstart' })
  expect(vic.of('notice').at(-1)?.text).toBe(
    'Recording works in the offices and meeting rooms, not out here'
  )
  expect(vic.of('recgo')).toHaveLength(0)
  expect(o.recordings!.state()).toEqual({})
  // the offices, the Brainstorm room, the Conference room, the meeting rooms and the Town hall all work
  const rooms = ['office1', 'office2', 'brainstorm', 'conference', 'meet1', 'meet2', 'meet3']
  for (const id of rooms) {
    const r = map.rooms.find(q => q.id === id)!
    walkTo(vic, HALL)
    walkTo(vic, { x: (r.spot[0] + 0.5) * T, y: HALL.y })
    walkTo(vic, at(r.spot[0], r.spot[1]))
    vic.say({ t: 'recstart' })
    expect(vic.of('recgo').at(-1)?.room).toBe(id)
    vic.say({ t: 'recstop', room: id })
    expect(o.recordings!.state()).toEqual({})
  }
  walkTo(vic, HALL)
  const hall = map.rooms.find(r => r.id === 'townhall')!
  walkTo(vic, at(hall.spot[0], hall.spot[1]))
  vic.say({ t: 'recstart' })
  expect(vic.of('recgo').at(-1)?.room).toBe('townhall')
  // and another moderator can stop it from anywhere in the office
  const cleo = connect(o, exec('Cleo'))
  walkTo(cleo, HALL)
  cleo.say({ t: 'recstop', room: 'townhall' })
  expect(o.recordings!.state()).toEqual({})
  expect(officeLines(vic).at(-1)).toContain('stopped by Cleo')
})

test('someone who walks in mid-recording gets a one-line notice and is named in the file', async () => {
  const dir = newDir()
  const o = office(dir, await connected(dir))
  const anna = connect(o, exec('Anna'))
  const cara = connect(o, newAccount('Cara'))
  walkTo(anna, CONF)
  anna.say({ t: 'recstart' })
  expect(cara.of('notice')).toHaveLength(0)
  walkTo(cara, CONF_B)
  const notices = cara.of('notice').map(m => m.text)
  expect(notices).toHaveLength(1)
  expect(notices[0]).toContain('This call is being recorded (started by Anna)')
  const go = anna.of('recgo')[0]
  post(o, go, 0, Buffer.alloc(10, 1))
  anna.say({ t: 'recstop' })
  post(o, go, 1, Buffer.alloc(0), true)
  await until(() => [...google.files.values()].some(f => f.name.includes('Anna, Cara')))
})

test('seated straight into a recorded meeting (Join from a phone, or a desktop tab): same notice, named in the file', async () => {
  const dir = newDir()
  let shift = 0
  const o = createOffice(
    map,
    { port: 0, dataDir: dir, basePath: '', testMode: false, recorders: RECORDERS },
    accounts,
    new Map(),
    await connected(dir),
    { now: () => Date.now() + shift }
  )
  const anna = connect(o, exec('Anna'))
  const dev = connect(o, newAccount('Dev')) // a desktop session
  const phoneWs = new FakeSocket() // a phone meeting view session
  o.onConnection(phoneWs as unknown as WebSocket, newAccount('Ema'))
  phoneWs.emit('message', JSON.stringify({ t: 'join', token: 'x', phone: true }))
  const pw = phoneWs.got.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>
  const invitees = [dev.self.oid, pw.players.find(p => p.id === pw.id)!.oid]
  walkTo(anna, CONF)
  anna.say({
    t: 'mcreate',
    title: 'Review',
    agenda: '',
    room: 'conference',
    startAt: Date.now() + 60e3,
    duration: 30,
    invitees,
  })
  const mt = anna.of('meetings').at(-1)!.meetings.at(-1)!
  shift += 61e3
  o.tickMeetings()
  anna.say({ t: 'recstart' })
  expect(dev.of('notice')).toHaveLength(0)
  dev.say({ t: 'mseatme', id: mt.id })
  phoneWs.emit('message', JSON.stringify({ t: 'mseatme', id: mt.id }))
  expect(dev.of('seated')).toHaveLength(1)
  expect(
    dev
      .of('notice')
      .map(m => m.text)
      .join()
  ).toContain('This call is being recorded (started by Anna)')
  const phoneNotices = phoneWs.got
    .filter(m => m.t === 'notice')
    .map(m => (m as { text: string }).text)
  expect(phoneNotices.join()).toContain('This call is being recorded (started by Anna)')
  const go = anna.of('recgo')[0]!
  post(o, go, 0, Buffer.alloc(10, 1))
  anna.say({ t: 'recstop' })
  post(o, go, 1, Buffer.alloc(0), true)
  await until(() =>
    [...google.files.values()].some(f => ['Anna', 'Dev', 'Ema'].every(n => f.name.includes(n)))
  )
})

test('the recorder walks out: the recording stops and their file is uploaded, no hand-off', async () => {
  const dir = newDir()
  const o = office(dir, await connected(dir))
  const anna = connect(o, exec('Anna'))
  const ben = connect(o, newAccount('Ben'))
  walkTo(anna, CONF)
  walkTo(ben, CONF_B)
  anna.say({ t: 'recstart' })
  const go = anna.of('recgo')[0]
  post(o, go, 0, Buffer.alloc(5000, 1))

  walkTo(anna, HALL)
  expect(anna.of('recend')[0]?.part).toBe(go.part) // her browser sends its last piece
  expect(ben.of('recgo')).toHaveLength(0) // nobody else's browser starts recording
  expect(ben.of('rec').at(-1)?.rooms.conference).toBeUndefined() // the badge goes off
  expect(officeLines(ben).at(-1)).toContain('■ Recording stopped because Anna left the call')
  post(o, go, 1, Buffer.alloc(100, 2), true) // her last piece still lands after she left
  await until(() => [...google.files.values()].some(f => f.data?.length === 5100))
})

test(
  'the recorder closes the tab: the recording stops and what arrived is uploaded',
  async () => {
    const dir = newDir()
    const o = office(dir, await connected(dir))
    const anna = connect(o, exec('Anna'))
    const ben = connect(o, newAccount('Ben'))
    walkTo(anna, CONF)
    walkTo(ben, CONF_B)
    anna.say({ t: 'recstart' })
    post(o, anna.of('recgo')[0], 0, Buffer.alloc(3333, 1))
    anna.ws.close()
    expect(ben.of('rec').at(-1)?.rooms.conference).toBeUndefined()
    expect(ben.of('recgo')).toHaveLength(0)
    // no final piece will come: the file is closed after the grace period and uploaded
    await until(
      () => [...google.files.values()].some(f => f.data?.length === 3333),
      GRACE_MS + 10000
    )
  },
  GRACE_MS + 15000
)

test('the server restarts mid-recording: what was recorded is uploaded after the restart', async () => {
  const dir = newDir()
  const drive = await connected(dir)
  const before = office(dir, drive)
  const anna = connect(before, exec('Anna'))
  walkTo(anna, CONF)
  anna.say({ t: 'recstart' })
  const go = anna.of('recgo')[0]
  post(before, go, 0, Buffer.alloc(4321, 9))
  before.flush() // SIGTERM

  const after = office(dir, driveFor(dir)) // new process, same /data, Drive still connected
  const back = connect(after, newAccount('Ben'))
  walkTo(back, CONF)
  await until(() => [...google.files.values()].some(f => f.data?.length === 4321))
  after.flush()
  const chat = JSON.parse(readFileSync(join(dir, 'chat.json'), 'utf8'))
  const texts = chat.conference.map((m: { text: string }) => m.text)
  expect(texts.some((t: string) => t.includes('stopped because the office restarted'))).toBe(true)
  expect(texts.some((t: string) => t.startsWith('Recording saved to Google Drive'))).toBe(true)
  // no badge after a restart: nobody is recording any more
  expect(back.of('rec')[0]?.rooms).toEqual({})
})

test('Drive not connected yet: the file waits on the server and goes up once an admin connects', async () => {
  const dir = newDir()
  const drive = driveFor(dir)
  const o = office(dir, drive)
  const anna = connect(o, exec('Anna'))
  walkTo(anna, CONF)
  anna.say({ t: 'recstart' })
  expect(officeLines(anna)[0]).toContain(
    'kept on the office server until an admin connects Google Drive'
  )
  const go = anna.of('recgo')[0]
  post(o, go, 0, Buffer.alloc(2222, 4))
  anna.say({ t: 'recstop' })
  post(o, go, 1, Buffer.alloc(0), true)
  await Bun.sleep(100)
  expect(o.recordings!.waiting()).toBe(1)
  await drive.finishConnect('good-code', 'http://localhost/cb')
  o.recordings!.pump()
  await until(() => o.recordings!.waiting() === 0)
  expect([...google.files.values()].some(f => f.data?.length === 2222)).toBe(true)
})

test('with MODERATORS unset nobody can record', async () => {
  const dir = newDir()
  const o = createOffice(
    map,
    { port: 0, dataDir: dir, basePath: '', testMode: false },
    accounts,
    new Map(),
    driveFor(dir)
  )
  const vic = connect(o, newAccount('Vic', 'admin'))
  walkTo(vic, CONF)
  vic.say({ t: 'recstart' })
  expect(vic.of('rec')[0]?.can).toBe(false)
  expect(vic.of('recgo')).toHaveLength(0)
})

test('a recording stopped before any piece arrived leaves no empty file anywhere', async () => {
  const dir = newDir()
  const o = office(dir, await connected(dir))
  const anna = connect(o, exec('Anna'))
  walkTo(anna, CONF)
  const before = google.files.size
  anna.say({ t: 'recstart' })
  const go = anna.of('recgo')[0]
  anna.say({ t: 'recstop' })
  post(o, go, 0, Buffer.alloc(0), true)
  await Bun.sleep(100)
  expect(google.files.size).toBe(before)
  expect(readdirSync(join(dir, 'recordings'))).toEqual([])
})

test('a big file goes up in 8 MiB resumable pieces and carries on after Google hiccups', async () => {
  const dir = newDir()
  const drive = await connected(dir)
  const file = join(dir, 'big.media')
  const data = Buffer.alloc(CHUNK * 2 + 12345)
  for (let i = 0; i < data.length; i += 4096) data[i] = i % 251
  writeFileSync(file, data)
  let session: string | undefined
  google.failPuts(1)
  const first = drive
    .upload(file, {
      name: 'Big.webm',
      mimeType: 'video/webm',
      parts: ['Meeting 2', '2026-12-19'],
      onSession: s => (session = s),
    })
    .catch((e: Error) => e)
  expect(await first).toBeInstanceOf(Error) // Google answered 503
  expect(session).toBeDefined()
  const done = await drive.upload(file, {
    name: 'Big.webm',
    mimeType: 'video/webm',
    parts: ['Meeting 2', '2026-12-19'],
    session,
    onSession: () => {
      throw new Error('should resume the same session')
    },
  })
  const got = google.files.get(done.id)!
  expect(got.data!.equals(data)).toBe(true)
  expect(google.pathOf(got)).toBe('Office View Recordings/Meeting 2/2026-12-19')
  // the token file holds the refresh token and is private to the server user
  expect(statSync(drive.file).mode & 0o777).toBe(0o600)
  expect(existsSync(drive.file)).toBe(true)
})

test('file names: room, date, time in UTC, people, part; unsafe characters removed', () => {
  const at0 = Date.UTC(2026, 11, 19, 9, 5)
  expect(
    fileName({
      roomName: 'Conference room',
      startedAt: at0,
      names: ['Anna', 'Ben'],
      partNo: 1,
      mime: 'video/webm',
    })
  ).toBe('Conference room 2026-12-19 09.05 UTC - Anna, Ben.webm')
  expect(
    fileName({
      roomName: 'Town hall',
      startedAt: at0,
      names: ['A/B', 'C:D'],
      partNo: 3,
      mime: 'video/mp4',
    })
  ).toBe('Town hall 2026-12-19 09.05 UTC - A B, C D (part 3).mp4')
  const many = Array.from({ length: 40 }, (_, i) => `Person${i}`)
  expect(
    fileName({ roomName: 'Town hall', startedAt: at0, names: many, partNo: 1, mime: 'video/webm' })
      .length
  ).toBeLessThan(180)
})

test('a low disk refuses new recordings instead of filling the server', () => {
  const dir = newDir()
  const sent: unknown[] = []
  const r = createRecordings(
    dir,
    driveFor(dir),
    {
      sendTo: (_id, m) => sent.push(m),
      announce: () => {},
      postChat: () => {},
      peopleIn: () => [],
    },
    { freeBytes: () => 100 * 1024 * 1024 }
  )
  expect(r.start('meet1', 'Meeting 1', { id: 1, name: 'Anna' })).toEqual({
    ok: false,
    reason: 'The office server is low on space, so recording is off for now',
  })
  expect(sent).toEqual([])
  expect(GRACE_MS).toBeGreaterThan(5000) // a last 5 s piece always has time to arrive
})

test('Drive connect is for moderators only; the callback keeps the token server-side and checks state', async () => {
  const { createServer } = await import('node:http')
  const { recordingRoutes } = await import('@/lib/rec-http')
  const dir = newDir()
  const drive = driveFor(dir)
  const o = office(dir, drive)
  const admin = exec('Vic') // a moderator
  const member = newAccount('Mo')
  const plainAdmin = newAccount('Ada', 'admin') // an admin who is not a moderator
  const routes = recordingRoutes({
    office: o,
    drive,
    basePath: '',
    redirectUri: 'http://office.test/api/rec/drive/callback',
  })
  const srv = createServer((req, res) => {
    const who =
      req.headers['x-who'] === 'admin'
        ? admin
        : req.headers['x-who'] === 'plain'
          ? plainAdmin
          : member
    routes(req, res, (req.url || '').split('?')[0], who)
  }).listen(0)
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
  try {
    expect((await fetch(`${base}/api/rec/drive`)).status).toBe(403)
    expect((await fetch(`${base}/api/rec/drive`, { headers: { 'x-who': 'plain' } })).status).toBe(
      403
    )
    expect((await fetch(`${base}/api/rec/drive/connect`, { redirect: 'manual' })).status).toBe(403)
    const st = await (
      await fetch(`${base}/api/rec/drive`, { headers: { 'x-who': 'admin' } })
    ).json()
    expect(st).toMatchObject({ configured: true, connected: false })
    const go = await fetch(`${base}/api/rec/drive/connect`, {
      headers: { 'x-who': 'admin' },
      redirect: 'manual',
    })
    expect(go.status).toBe(302)
    const to = new URL(go.headers.get('location')!)
    expect(to.searchParams.get('scope')).toContain('https://www.googleapis.com/auth/drive.file')
    expect(to.searchParams.get('access_type')).toBe('offline')
    const state = to.searchParams.get('state')!
    const forged = await fetch(`${base}/api/rec/drive/callback?code=good-code&state=forged`, {
      headers: { 'x-who': 'admin' },
    })
    expect(forged.status).toBe(400)
    const back = await fetch(`${base}/api/rec/drive/callback?code=good-code&state=${state}`, {
      headers: { 'x-who': 'admin' },
    })
    expect(back.status).toBe(200)
    expect(await back.text()).toContain('team@example.com')
    const after = await (
      await fetch(`${base}/api/rec/drive`, { headers: { 'x-who': 'admin' } })
    ).json()
    expect(after).toMatchObject({ connected: true, email: 'team@example.com' })
    expect(JSON.stringify(after)).not.toContain('refresh-1') // the token never leaves the server
    // a state is single use
    expect(
      (
        await fetch(`${base}/api/rec/drive/callback?code=good-code&state=${state}`, {
          headers: { 'x-who': 'admin' },
        })
      ).status
    ).toBe(400)
  } finally {
    srv.close()
  }
})
