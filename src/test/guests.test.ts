// Guest links end to end on a real server: a member in a meeting room makes a link, a guest joins on the
// guest address with only a name, the call is signalled, chat flows, the guest sees nothing else, member
// endpoints are closed to the guest address, and when the link dies everything about the guest is gone.
import { afterAll, expect, test } from 'bun:test'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket from 'ws'
import { hashPassword } from '@/lib/password'
import type { ServerMessage } from '@/types'

const ROOT = join(import.meta.dir, '../..')
const dataDir = mkdtempSync(join(tmpdir(), 'guests-'))
const port = 41000 + Math.floor(Math.random() * 8000)
const base = `http://127.0.0.1:${port}`
const GUEST_HOST = `guest.localtest:${port}`
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  PORT: String(port),
  DATA_DIR: dataDir,
  TEST_MODE: '1',
  OFFICE_GRACE_MS: '0',
  GUEST_EMPTY_MS: '1500',
  GUEST_URL: `http://${GUEST_HOST}`,
  AUTH_USER: 'ana',
  AUTH_PASSWORD_HASH: hashPassword('guest-test'),
  AUTH_NAME: 'Ana',
  SESSION_SECRET: 'guest-test-secret-guest-test-secret-0123',
  TURN_URLS: 'turn:127.0.0.1:3478',
  TURN_SECRET: 'turn-test-secret',
}
const NAME = 'Zelda Quixote'
let server: ChildProcess | undefined
let logs = ''
afterAll(() => server?.kill('SIGKILL'))

const start = () =>
  new Promise<ChildProcess>((resolve, reject) => {
    const p = spawn('bun', ['src/server.ts'], { cwd: ROOT, env })
    const onData = (b: Buffer) => {
      logs += b
      if (logs.includes('Office View on')) resolve(p)
    }
    p.stdout.on('data', onData)
    p.stderr.on('data', onData)
    p.on('exit', code => reject(new Error(`server exited ${code}: ${logs}`)))
  })
const stop = (p: ChildProcess) =>
  new Promise<void>(resolve => {
    p.removeAllListeners('exit')
    p.on('exit', () => resolve())
    p.kill('SIGTERM')
  })

const signIn = async () => {
  const res = await fetch(`${base}/login`, {
    method: 'POST',
    body: new URLSearchParams({ username: 'ana', password: 'guest-test' }),
    redirect: 'manual',
  })
  return (res.headers.get('set-cookie') || '').split(';')[0]
}

type Sock = { ws: WebSocket; got: ServerMessage[]; id: number; oid: string }
const wait = async (s: Sock, pred: (m: ServerMessage) => boolean, ms = 4000) => {
  const t0 = Date.now()
  for (;;) {
    const m = s.got.find(pred)
    if (m) return m
    if (Date.now() - t0 > ms) throw new Error('timed out; got ' + s.got.map(x => x.t).join(','))
    await Bun.sleep(25)
  }
}
const member = (cookie: string, token: string) =>
  new Promise<Sock>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Cookie: cookie } })
    const s: Sock = { ws, got: [], id: 0, oid: '' }
    ws.on('open', () => ws.send(JSON.stringify({ t: 'join', token, name: token })))
    ws.on('error', reject)
    ws.on('message', raw => {
      const m = JSON.parse(String(raw)) as ServerMessage
      s.got.push(m)
      if (m.t === 'welcome') {
        s.id = m.id
        s.oid = m.oid as string
        resolve(s)
      }
    })
  })
const guestSock = (host = GUEST_HOST) =>
  new Promise<Sock>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/guest/ws`, {
      headers: { Host: host, Origin: `http://${host}` },
    })
    const s: Sock = { ws, got: [], id: 0, oid: '' }
    ws.on('open', () => resolve(s))
    ws.on('error', reject)
    ws.on('message', raw => s.got.push(JSON.parse(String(raw)) as ServerMessage))
  })
const tx = (s: Sock, m: unknown) => s.ws.send(JSON.stringify(m))

test('a guest joins one meeting call by name, sees only it, and leaves nothing behind', async () => {
  server = await start()
  const cookie = await signIn()
  const a = await member(cookie, 'test-a')
  const b = await member(cookie, 'test-b')

  // a meeting in Genesis now, both members seated in it
  tx(a, {
    t: 'mcreate',
    title: 'Interview',
    room: 'meet1',
    startAt: Date.now(),
    duration: 30,
    invitees: [b.oid],
  })
  const ok = (await wait(a, m => m.t === 'mok')) as Extract<ServerMessage, { t: 'mok' }>
  await Bun.sleep(1200)
  tx(a, { t: 'mseatme', id: ok.id })
  tx(b, { t: 'mseatme', id: ok.id })
  await Bun.sleep(300)

  // a guest link outside a meeting room is refused; inside it works and only its maker gets the address
  tx(a, { t: 'glink', op: 'create' })
  const made = (await wait(a, m => m.t === 'glinks' && !!m.url)) as Extract<
    ServerMessage,
    { t: 'glinks' }
  >
  expect(made.url).toMatch(new RegExp(`^http://${GUEST_HOST}/g#[A-Za-z0-9_-]{43}$`))
  const token = (made.url as string).split('#')[1]
  const seenByB = (await wait(b, m => m.t === 'glinks' && m.links.length === 1)) as Extract<
    ServerMessage,
    { t: 'glinks' }
  >
  expect(seenByB.links[0].url).toBeUndefined()
  expect(seenByB.links[0].mine).toBe(false) // B may end it only as an admin (this test account is one)

  // the guest address serves the guest page and nothing else
  const H = { headers: { Host: GUEST_HOST } }
  expect((await fetch(`${base}/g`, H)).status).toBe(200)
  for (const path of [
    '/',
    '/index.html',
    '/api/me',
    '/api/team',
    '/ice',
    '/map.json',
    '/login',
    '/app.js',
    '/admin/access',
    '/healthz',
    '/api/chat/x',
  ])
    expect([path, (await fetch(`${base}${path}`, H)).status]).toEqual([path, 404])
  // the member socket is closed to the guest address, even with a session cookie
  const sneak = new WebSocket(`ws://127.0.0.1:${port}/`, {
    headers: { Host: GUEST_HOST, Cookie: cookie },
  })
  expect(await new Promise(r => sneak.on('error', e => r(String(e))))).toContain('403')
  // a page from another site may not open a guest socket
  const cross = new WebSocket(`ws://127.0.0.1:${port}/guest/ws`, {
    headers: { Host: GUEST_HOST, Origin: 'https://evil.example' },
  })
  expect(await new Promise(r => cross.on('error', e => r(String(e))))).toContain('403')

  // a wrong token: "expired", and the socket is closed
  const bad = await guestSock()
  tx(bad, { t: 'gjoin', token: 'A'.repeat(43), name: 'Mallory' })
  expect((await wait(bad, m => m.t === 'gend')).t).toBe('gend')

  // the guest joins with a name only
  const g = await guestSock()
  tx(g, { t: 'gjoin', token, name: `  ${NAME}  ` })
  const hi = (await wait(g, m => m.t === 'gwelcome')) as Extract<ServerMessage, { t: 'gwelcome' }>
  expect(hi.name).toBe(NAME)
  expect(hi.room).toBe('Genesis')
  const turn = hi.iceServers.find(s => String(s.urls).includes('turn'))
  expect(turn?.username).toMatch(/^\d+:guest-[0-9a-f]{12}-\d+$/) // a credential of its own, no name in it
  const roster = (await wait(g, m => m.t === 'groster' && m.people.length === 2)) as Extract<
    ServerMessage,
    { t: 'groster' }
  >
  expect(roster.people.map(p => p.id).sort()).toEqual([a.id, b.id].sort())
  // members see the guest, marked as a guest
  const joined = (await wait(a, m => m.t === 'joined' && !!m.player.guest)) as Extract<
    ServerMessage,
    { t: 'joined' }
  >
  expect(joined.player.name).toBe(`Guest · ${NAME}`)
  hi.id = joined.player.id

  // signalling both ways, chat both ways
  tx(a, { t: 'signal', to: hi.id, data: { sdp: { type: 'offer', sdp: 'x' } } })
  expect(((await wait(g, m => m.t === 'signal')) as { from: number }).from).toBe(a.id)
  tx(g, { t: 'signal', to: b.id, data: { cand: { candidate: 'y' } } })
  await wait(b, m => m.t === 'signal' && (m as { from: number }).from === hi.id)
  tx(g, { t: 'chat', text: 'hello from the guest' })
  await wait(a, m => m.t === 'chat' && (m as { text: string }).text === 'hello from the guest')
  tx(b, { t: 'chat', text: 'welcome' })
  await wait(g, m => m.t === 'chat' && (m as { text: string }).text === 'welcome')
  // a guest cannot do member things: these are ignored
  for (const m of [
    { t: 'join', token: 'test-z' },
    { t: 'move', x: 100, y: 100 },
    {
      t: 'mcreate',
      title: 'x',
      room: 'meet2',
      startAt: Date.now(),
      duration: 15,
      invitees: [a.oid],
    },
    { t: 'glink', op: 'create' },
    { t: 'wave', to: a.id },
    { t: 'goals', goals: [{ text: 'x' }] },
    { t: 'signal', to: 999999, data: {} },
  ])
    tx(g, m)
  await Bun.sleep(400)
  const types = new Set(g.got.map(m => m.t))
  for (const t of types) expect(['gwelcome', 'groster', 'signal', 'chat', 'history']).toContain(t)
  expect(JSON.stringify(g.got)).not.toContain('Interview') // no meetings

  // the meeting ends: both members leave, the link dies within the empty-room wait, the guest is cut off
  a.ws.close()
  b.ws.close()
  const end = (await wait(g, m => m.t === 'gend', 6000)) as Extract<ServerMessage, { t: 'gend' }>
  expect(end.why).toBe('ended')
  // the same link no longer works
  const again = await guestSock()
  tx(again, { t: 'gjoin', token, name: NAME })
  await wait(again, m => m.t === 'gend')

  // nothing about the guest is on disk or in the server's log
  await stop(server)
  const files: string[] = []
  const walk = (d: string) =>
    readdirSync(d).forEach(f => {
      const p = join(d, f)
      if (statSync(p).isDirectory()) walk(p)
      else files.push(p)
    })
  walk(dataDir)
  for (const f of files) {
    const body = readFileSync(f)
    expect([f, body.includes(NAME)]).toEqual([f, false])
    expect([f, body.includes('hello from the guest')]).toEqual([f, false])
    expect([f, body.includes(token)]).toEqual([f, false])
  }
  expect(logs).not.toContain(NAME)
  expect(logs).not.toContain(token)
  expect(logs).toContain('ended (ended)')
  expect(existsSync(join(dataDir, 'guests.live'))).toBe(false)
}, 30000)

test('a live link survives a restart encrypted, and the hand-over file is gone after boot', async () => {
  logs = ''
  server = await start()
  const cookie = await signIn()
  const a = await member(cookie, 'test-c')
  const b = await member(cookie, 'test-d')
  tx(a, {
    t: 'mcreate',
    title: 'Call',
    room: 'meet2',
    startAt: Date.now(),
    duration: 15,
    invitees: [b.oid],
  })
  const ok = (await wait(a, m => m.t === 'mok')) as Extract<ServerMessage, { t: 'mok' }>
  await Bun.sleep(1200)
  tx(a, { t: 'mseatme', id: ok.id })
  await Bun.sleep(200)
  tx(a, { t: 'glink', op: 'create' })
  const made = (await wait(a, m => m.t === 'glinks' && !!m.url)) as { url: string }
  const token = made.url.split('#')[1]
  const g = await guestSock()
  tx(g, { t: 'gjoin', token, name: NAME })
  await wait(g, m => m.t === 'gwelcome')
  tx(g, { t: 'chat', text: 'secret guest words' })
  await Bun.sleep(200)

  // stop: the hand-over is encrypted (no name, words or token readable in it)
  await stop(server)
  const file = join(dataDir, 'guests.live')
  const enc = readFileSync(file)
  for (const s of [NAME, 'secret guest words', token]) expect(enc.includes(s)).toBe(false)

  // start again: the link is back, the file is deleted, and the guest can rejoin
  logs = ''
  server = await start()
  expect(existsSync(file)).toBe(false)
  expect(logs).toContain('1 guest link carried over')
  const g2 = await guestSock()
  tx(g2, { t: 'gjoin', token, name: NAME })
  await wait(g2, m => m.t === 'gwelcome')

  // the maker ends it: the guest is cut off with "revoked"
  const a2 = await member(await signIn(), 'test-c')
  tx(a2, { t: 'mseatme', id: ok.id })
  await Bun.sleep(300)
  tx(a2, { t: 'glink', op: 'list' })
  const list = (await wait(a2, m => m.t === 'glinks' && m.links.length === 1)) as Extract<
    ServerMessage,
    { t: 'glinks' }
  >
  tx(a2, { t: 'glink', op: 'end', id: list.links[0].id })
  expect(((await wait(g2, m => m.t === 'gend')) as { why: string }).why).toBe('revoked')
}, 30000)
