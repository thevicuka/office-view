// Chat attachments over real HTTP (the chat routes behind a tiny server) with fake sockets for the people:
// upload and download, who can read a file, what is refused, and the message that carries it.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccounts, type Accounts } from '@/lib/accounts'
import { chatRoutes } from '@/lib/chat-http'
import { createLinkPreview } from '@/lib/linkpreview'
import { createOffice } from '@/lib/office'
import type { OfficeMap, ServerMessage } from '@/types'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap

let accounts: Accounts
let dataDir: string
let http: Server
let url: string
let office: ReturnType<typeof createOffice>
const clock = { t: Date.UTC(2026, 11, 21, 14, 0) }
let n = 0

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
const connect = () => {
  const acct = accounts.seed(`c${++n}_${Date.now()}`, `Chatter${n}`, 'member')
  const ws = new FakeSocket()
  office.onConnection(ws as unknown as WebSocket, acct)
  const say = (m: object) => ws.emit('message', JSON.stringify(m))
  say({ t: 'join', token: 'x' })
  const welcome = ws.got.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>
  const self = welcome.players.find(p => p.id === welcome.id)!
  return {
    acct,
    ws,
    say,
    oid: self.oid,
    where: { x: self.x, y: self.y },
    chats: () => ws.got.filter(m => m.t === 'chat') as Extract<ServerMessage, { t: 'chat' }>[],
  }
}
type Person = ReturnType<typeof connect>

beforeAll(async () => {
  accounts = createAccounts(mkdtempSync(join(tmpdir(), 'chatf-acct-')))
  dataDir = mkdtempSync(join(tmpdir(), 'chatf-'))
  office = createOffice(
    map,
    { port: 0, dataDir, basePath: '', testMode: false },
    accounts,
    new Map(),
    undefined,
    { now: () => clock.t }
  )
  const preview = createLinkPreview({ fetchHtml: async () => '<title>Q4 budget</title>' })
  const routes = chatRoutes({ office, preview })
  http = createServer((req, res) => {
    const me = accounts.findById(Number(req.headers['x-acct']))
    if (!me) return void res.writeHead(401).end()
    routes(req, res, (req.url ?? '').split('?')[0], me)
  })
  await new Promise<void>(r => http.listen(0, '127.0.0.1', r))
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`
})
afterAll(() => {
  http.close()
  accounts.close()
})

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n')

const up = (p: Person, name: string, body: Buffer | string, room = 'hall') =>
  fetch(`${url}/api/chat/upload`, {
    method: 'POST',
    headers: {
      'x-acct': String(p.acct.id),
      'x-file-name': encodeURIComponent(name),
      'x-chat-room': room,
    },
    body,
  })
const get = (p: Person, id: string, q = '') =>
  fetch(`${url}/api/chat/file/${id}${q}`, { headers: { 'x-acct': String(p.acct.id) } })

/** Walks in hops of 60 px with a fake clock (moves are speed checked): along the corridor, then up through the door. */
let walkClock = Date.now()
const goTo = (c: Person, room: string) => {
  const r = map.rooms.find(q => q.id === room)!
  const tx = r.spot[0] * map.tile + map.tile / 2
  const ty = r.spot[1] * map.tile + map.tile / 2
  const hallY = map.rooms.find(q => q.id === 'hall')!.spot[1] * map.tile + map.tile / 2
  const real = Date.now
  Date.now = () => walkClock
  try {
    for (const [px, py] of [
      [c.where.x, hallY],
      [tx, hallY],
      [tx, ty],
    ]) {
      while (Math.hypot(px - c.where.x, py - c.where.y) > 1) {
        walkClock += 500
        const d = Math.hypot(px - c.where.x, py - c.where.y)
        const k = Math.min(1, 60 / d)
        c.where = { x: c.where.x + (px - c.where.x) * k, y: c.where.y + (py - c.where.y) * k }
        c.say({ t: 'move', x: c.where.x, y: c.where.y })
      }
    }
  } finally {
    Date.now = real
  }
}

/** a and b in meet1, c outside in the corridor. */
const meetingRoom = () => {
  const a = connect()
  const b = connect()
  const c = connect()
  goTo(a, 'meet1')
  goTo(b, 'meet1')
  return { a, b, c }
}

test('a PDF shared in a meeting: members download it, an outsider gets nothing', async () => {
  const { a, b, c } = meetingRoom()
  const r = await up(a, 'Budget Q4.pdf', PDF, 'meet1')
  expect(r.status).toBe(200)
  const { file } = (await r.json()) as { file: { id: string; name: string; size: number } }
  expect(file.name).toBe('Budget Q4.pdf')
  expect(file.size).toBe(PDF.length)

  // before it is posted only the uploader can read it
  expect((await get(a, file.id)).status).toBe(200)
  expect((await get(b, file.id)).status).toBe(404)

  a.say({ t: 'chat', text: 'numbers inside', files: [file.id] })
  const msg = b.chats().at(-1)!
  expect(msg.files).toEqual([
    { id: file.id, name: 'Budget Q4.pdf', mime: 'application/pdf', size: PDF.length },
  ])

  const dl = await get(b, file.id)
  expect(dl.status).toBe(200)
  expect(Buffer.from(await dl.arrayBuffer()).equals(PDF)).toBe(true)
  expect(dl.headers.get('content-disposition')).toContain('attachment')
  expect(dl.headers.get('x-content-type-options')).toBe('nosniff')
  expect(dl.headers.get('content-security-policy')).toContain('sandbox')

  // an outsider: the same answer as for a file that does not exist
  expect((await get(c, file.id)).status).toBe(404)
  expect((await get(c, 'f'.repeat(32))).status).toBe(404)
  // and cannot attach somebody else's file to their own message
  c.say({ t: 'chat', text: 'mine now', files: [file.id] })
  expect(c.chats().at(-1)?.files).toBeUndefined() // the text goes out, the file does not
  expect((await get(c, file.id)).status).toBe(404)
})

test('a picture is shown inline, and can be downloaded', async () => {
  const { a } = meetingRoom()
  const { file } = (await (await up(a, 'shot.png', PNG, 'meet1')).json()) as {
    file: { id: string }
  }
  a.say({ t: 'chat', text: '', files: [file.id] })
  const inline = await get(a, file.id)
  expect(inline.headers.get('content-type')).toBe('image/png')
  expect(inline.headers.get('content-disposition')).toContain('inline')
  expect((await get(a, file.id, '?dl=1')).headers.get('content-disposition')).toContain(
    'attachment'
  )
})

test('someone who joins a private room later can read what was shared there', async () => {
  const { a } = meetingRoom()
  const { file } = (await (await up(a, 'agenda.txt', 'one\ntwo', 'meet1')).json()) as {
    file: { id: string }
  }
  a.say({ t: 'chat', text: 'agenda', files: [file.id] })
  const late = connect()
  expect((await get(late, file.id)).status).toBe(404)
  goTo(late, 'meet1')
  expect((await get(late, file.id)).status).toBe(200)
})

test('refused: wrong type, fake content, too big, wrong room, empty', async () => {
  const a = connect()
  expect((await up(a, 'run.exe', 'MZ....')).status).toBe(415)
  expect((await up(a, 'page.html', '<script>1</script>')).status).toBe(415)
  expect((await up(a, 'pic.svg', '<svg onload=1/>')).status).toBe(415)
  expect((await up(a, 'fake.pdf', 'MZ not a pdf')).status).toBe(415)
  expect((await up(a, 'fake.png', PDF)).status).toBe(415)
  expect((await up(a, 'bin.txt', Buffer.from([65, 0, 66]))).status).toBe(415)
  expect(
    (await up(a, 'big.pdf', Buffer.concat([PDF, Buffer.alloc(25 * 1024 * 1024)]))).status
  ).toBe(413)
  expect((await up(a, 'room.pdf', PDF, 'meet2')).status).toBe(403)
  expect((await up(a, 'empty.txt', '')).status).toBe(411)
  // nothing half-written is left behind
  const files = readdirSync(join(dataDir, 'chat-files')).filter(f => f !== 'index.json')
  for (const f of files) expect(f).toMatch(/^[0-9a-f]{32}$/)
})

test('a name cannot climb out of the folder or carry control characters', async () => {
  const a = connect()
  const r = await up(a, '../../etc/pass"wd\r\n.txt', 'hi')
  expect(r.status).toBe(200)
  const { file } = (await r.json()) as { file: { id: string; name: string } }
  expect(file.name).toBe('passwd.txt')
  expect(existsSync(join(dataDir, 'chat-files', file.id))).toBe(true)
})

test('a file in the corridor reaches only the people who were there; an unposted file can be taken back', async () => {
  const a = connect()
  const b = connect()
  const { file } = (await (await up(a, 'note.txt', 'hello')).json()) as { file: { id: string } }
  a.say({ t: 'chat', text: 'hi', files: [file.id] })
  expect((await get(b, file.id)).status).toBe(200) // b was in the corridor too
  const { file: f2 } = (await (await up(a, 'tmp.txt', 'x')).json()) as { file: { id: string } }
  expect(
    (
      await fetch(`${url}/api/chat/file/${f2.id}`, {
        method: 'DELETE',
        headers: { 'x-acct': String(b.acct.id) },
      })
    ).status
  ).toBe(404)
  expect(
    (
      await fetch(`${url}/api/chat/file/${f2.id}`, {
        method: 'DELETE',
        headers: { 'x-acct': String(a.acct.id) },
      })
    ).status
  ).toBe(200)
  expect((await get(a, f2.id)).status).toBe(404)
})

test('link titles come only for card sites', async () => {
  const a = connect()
  const title = async (u: string) =>
    (
      (await (
        await fetch(`${url}/api/chat/link?url=${encodeURIComponent(u)}`, {
          headers: { 'x-acct': String(a.acct.id) },
        })
      ).json()) as { title: string | null }
    ).title
  expect(await title('https://docs.google.com/spreadsheets/d/abc/edit')).toBe('Q4 budget')
  expect(await title('https://example.com/')).toBeNull()
  expect(await title('http://docs.google.com/document/d/abc')).toBeNull()
})

test('a chat message keeps up to 2000 characters, so a long link is not cut', () => {
  const a = connect()
  const link = 'https://docs.google.com/spreadsheets/d/' + 'x'.repeat(1500) + '/edit'
  a.say({ t: 'chat', text: link })
  expect(a.chats().at(-1)?.text).toBe(link)
  a.say({ t: 'chat', text: 'y'.repeat(3000) })
  expect(a.chats().at(-1)?.text.length).toBe(2000)
})
