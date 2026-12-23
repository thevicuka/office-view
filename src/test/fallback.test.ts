// A saved spot that today's map no longer allows (under furniture, or in a room that was rearranged,
// like the old Lounge that is now the Conference Room) must not trap the person inside a table: they
// come back to the nearest free spot in the same room (keepplace.test.ts covers the rest).
import { afterAll, expect, test } from 'bun:test'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket from 'ws'
import { hashPassword } from '@/lib/password'
import type { OfficeMap, PublicPlayer, ServerMessage } from '@/types'

const ROOT = join(import.meta.dir, '../..')
const map = JSON.parse(readFileSync(join(ROOT, 'map.json'), 'utf8')) as OfficeMap
const dataDir = mkdtempSync(join(tmpdir(), 'fallback-'))
const port = 41000 + Math.floor(Math.random() * 8000)
const base = `http://127.0.0.1:${port}`
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  PORT: String(port),
  DATA_DIR: dataDir,
  AUTH_USER: 'ana',
  AUTH_PASSWORD_HASH: hashPassword('restart-test'),
  AUTH_NAME: 'Ana',
  SESSION_SECRET: 'restart-test-secret-restart-test-secret',
}

let server: ChildProcess | undefined
afterAll(() => server?.kill('SIGKILL'))

const start = () =>
  new Promise<ChildProcess>((resolve, reject) => {
    const p = spawn('bun', ['src/server.ts'], { cwd: ROOT, env })
    let out = ''
    const onData = (b: Buffer) => {
      out += b
      if (out.includes('Office View on')) resolve(p)
    }
    p.stdout.on('data', onData)
    p.stderr.on('data', onData)
    p.on('exit', code => reject(new Error(`server exited ${code}: ${out}`)))
  })
const signIn = async () => {
  const res = await fetch(`${base}/login`, {
    method: 'POST',
    body: new URLSearchParams({ username: 'ana', password: 'restart-test' }),
    redirect: 'manual',
  })
  expect(res.status).toBe(303)
  return (res.headers.get('set-cookie') || '').split(';')[0]
}

const enter = (cookie: string) =>
  new Promise<{ ws: WebSocket; me: PublicPlayer }>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Cookie: cookie } })
    ws.on('open', () => ws.send(JSON.stringify({ t: 'join', token: 'x' })))
    ws.on('error', reject)
    ws.on('message', raw => {
      const m = JSON.parse(String(raw)) as ServerMessage
      if (m.t === 'welcome') resolve({ ws, me: m.players.find(p => p.id === m.id) as PublicPlayer })
    })
  })

// the conference table on the floor plan (plan pixels): a solid piece of furniture inside the Conference room
const table = map.plan?.solids.find(
  ([x, y, w, h]) => x <= 1250 && x + w >= 1250 && y <= 262 && y + h >= 262
)

test('a saved spot under the conference table moves you beside it, in the same room', async () => {
  expect(table).toBeDefined()
  const under = { x: 1250, y: 262 } // the middle of the table
  writeFileSync(
    join(dataDir, 'positions.json'),
    JSON.stringify({ 'acct:ana': { ...under, at: Date.now(), sit: '', presence: 'available' } })
  )
  server = await start()
  const { ws, me } = await enter(await signIn())
  ws.close()
  expect(me.x === under.x && me.y === under.y).toBe(false)
  const inSolid = map.plan?.solids.some(
    ([a, b, w, h]) => me.x + 9 > a && me.x - 9 < a + w && me.y + 15 > b && me.y - 2 < b + h
  )
  expect(inSolid).toBe(false)
  const conf = map.rooms.find(r => r.id === 'conference')?.px?.[0] as number[]
  expect(me.x >= conf[0] && me.x <= conf[2] && me.y >= conf[1] && me.y <= conf[3]).toBe(true)
}, 20000)
