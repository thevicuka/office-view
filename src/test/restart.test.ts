// A real restart: start the server, sign in, walk to a desk and sit, stop the server with SIGTERM
// (what docker stop and every deploy send) before the 2 s save batch fires, start it again on the
// same data folder, and check the person comes back on the same chair, still seated.
import { afterAll, expect, test } from 'bun:test'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket from 'ws'
import { hashPassword } from '@/lib/password'
import type { OfficeMap, PublicPlayer, ServerMessage } from '@/types'

const ROOT = join(import.meta.dir, '../..')
const map = JSON.parse(readFileSync(join(ROOT, 'map.json'), 'utf8')) as OfficeMap
const T = map.tile
const CHAIR = { x: 7 * T + T / 2, y: 6 * T + T / 2 } // desk f1's chair, in Office 1
const dataDir = mkdtempSync(join(tmpdir(), 'restart-'))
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
const stop = (p: ChildProcess) =>
  new Promise<{ code: number | null; ms: number }>(resolve => {
    const t0 = Date.now()
    p.removeAllListeners('exit')
    p.on('exit', code => resolve({ code, ms: Date.now() - t0 }))
    p.kill('SIGTERM')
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
  new Promise<{ ws: WebSocket; me: PublicPlayer; resumed: boolean }>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Cookie: cookie } })
    ws.on('open', () => ws.send(JSON.stringify({ t: 'join', token: 'x' })))
    ws.on('error', reject)
    ws.on('message', raw => {
      const m = JSON.parse(String(raw)) as ServerMessage
      if (m.t === 'welcome')
        resolve({
          ws,
          me: m.players.find(p => p.id === m.id) as PublicPlayer,
          resumed: m.resumed === true,
        })
    })
  })

test('seated at a desk, the server restarts, and you are still on that chair', async () => {
  server = await start()
  const cookie = await signIn()
  const { ws, me } = await enter(cookie)
  const snaps: unknown[] = []
  ws.on('message', raw => {
    const m = JSON.parse(String(raw)) as ServerMessage
    if (m.t === 'snap') snaps.push(m)
  })

  // Walk at about 800 px/s: inside the server's speed check.
  let { x, y } = me
  let step = 60 // the first move earns no walking time yet
  while (Math.hypot(CHAIR.x - x, CHAIR.y - y) > 1) {
    const d = Math.hypot(CHAIR.x - x, CHAIR.y - y)
    const k = Math.min(1, step / d)
    x += (CHAIR.x - x) * k
    y += (CHAIR.y - y) * k
    ws.send(JSON.stringify({ t: 'move', x, y }))
    await Bun.sleep(250)
    step = 180
  }
  ws.send(JSON.stringify({ t: 'profile', sit: 'u', status: 'Writing the plan' }))
  await Bun.sleep(50) // well inside the 2 s batch: only the shutdown flush can save this
  expect(snaps).toEqual([])

  // the page is told "restarting" (1012), so it reconnects at once instead of waiting for a timeout
  const closed = new Promise<number>(resolve => ws.on('close', code => resolve(code)))
  const stopped = await stop(server)
  expect(await closed).toBe(1012)
  expect(stopped.code).toBe(0) // exited on its own after saving, not killed
  expect(stopped.ms).toBeLessThan(2000) // docker waits 10 s before it kills
  const saved = JSON.parse(readFileSync(join(dataDir, 'positions.json'), 'utf8'))
  expect(saved['acct:ana']).toMatchObject({ ...CHAIR, sit: 'u' })

  server = await start()
  const back = await enter(cookie) // the same session cookie still works after the restart
  expect(back.me).toMatchObject({ ...CHAIR, sit: 'u', status: 'Writing the plan' })
  // a deploy is a resume: the same person (same id, so calls with them carry on), no leave and join
  expect(back.me.id).toBe(me.id)
  expect(back.resumed).toBe(true)
  const health = await fetch(`${base}/healthz`)
  expect(health.status).toBe(200)
  expect(await health.text()).toStartWith('ok ')
  back.ws.close()
}, 20000)
