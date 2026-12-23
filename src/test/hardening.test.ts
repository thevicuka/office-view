// The real server, started as people run it: response headers, the cross-site WebSocket check, the static
// file sandbox, the session key kept in DATA_DIR (no SESSION_SECRET), and HOST.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket from 'ws'
import { isCrossSite } from '@/lib/http'
import { hashPassword } from '@/lib/password'

const ROOT = join(import.meta.dir, '../..')
const dataDir = mkdtempSync(join(tmpdir(), 'hardening-'))
const port = 41000 + Math.floor(Math.random() * 8000)
const base = `http://127.0.0.1:${port}`
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  PORT: String(port),
  HOST: '127.0.0.1',
  DATA_DIR: dataDir,
  AUTH_USER: 'ana',
  AUTH_PASSWORD_HASH: hashPassword('hardening-test'),
}

let server: ChildProcess | undefined
let log = ''
const start = () =>
  new Promise<ChildProcess>((resolve, reject) => {
    const p = spawn('bun', ['src/server.ts'], { cwd: ROOT, env })
    const onData = (b: Buffer) => {
      log += b
      if (log.includes('Office View on')) resolve(p)
    }
    p.stdout.on('data', onData)
    p.stderr.on('data', onData)
    p.on('exit', code => reject(new Error(`server exited ${code}: ${log}`)))
  })
const stop = (p: ChildProcess) =>
  new Promise<void>(resolve => {
    p.removeAllListeners('exit')
    p.on('exit', () => resolve())
    p.kill('SIGTERM')
  })

let cookie = ''
const signIn = async () => {
  const res = await fetch(`${base}/login`, {
    method: 'POST',
    body: new URLSearchParams({ username: 'ana', password: 'hardening-test' }),
    redirect: 'manual',
  })
  expect(res.status).toBe(303)
  return (res.headers.get('set-cookie') || '').split(';')[0]
}

beforeAll(async () => {
  server = await start()
  cookie = await signIn()
})
afterAll(() => server?.kill('SIGKILL'))

const opens = (headers: Record<string, string>) =>
  new Promise<boolean>(resolve => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Cookie: cookie, ...headers } })
    ws.on('open', () => {
      ws.close()
      resolve(true)
    })
    ws.on('error', () => resolve(false))
  })

test('listens on HOST and says where', () => {
  expect(log).toContain(`Office View on http://127.0.0.1:${port}`)
})

test('every answer carries the base security headers', async () => {
  for (const path of ['/login', '/', '/app.js', '/nope']) {
    const res = await fetch(base + path, { headers: { Cookie: cookie }, redirect: 'manual' })
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('x-frame-options')).toMatch(/DENY|SAMEORIGIN/)
    expect(res.headers.get('referrer-policy')).toBeTruthy()
  }
})

test('the WebSocket refuses a page on another site, even with the cookie', async () => {
  expect(await opens({})).toBe(true)
  expect(await opens({ Origin: base })).toBe(true)
  expect(await opens({ Origin: 'https://evil.example' })).toBe(false)
  expect(await opens({ Origin: base, 'Sec-Fetch-Site': 'cross-site' })).toBe(false)
})

test('static files never leave public/', async () => {
  for (const path of [
    '/../package.json',
    '/..%2f.env',
    '/%2e%2e/src/server.ts',
    '/../../etc/passwd',
  ]) {
    const res = await fetch(base + path, { headers: { Cookie: cookie } })
    expect(res.status).not.toBe(200)
  }
  expect((await fetch(`${base}/map.json`, { headers: { Cookie: cookie } })).status).toBe(200)
})

test('no SESSION_SECRET: the key is made once, kept private, and sessions survive a restart', async () => {
  const file = join(dataDir, 'session-secret')
  expect(statSync(file).mode & 0o777).toBe(0o600)
  const key = readFileSync(file, 'utf8')
  await stop(server!)
  log = ''
  server = await start()
  expect(readFileSync(file, 'utf8')).toBe(key)
  const res = await fetch(`${base}/api/me`, { headers: { Cookie: cookie } })
  expect(res.status).toBe(200)
})

test('isCrossSite: Sec-Fetch-Site first, then Origin against Host', () => {
  const req = (headers: Record<string, string>) => ({ headers }) as unknown as IncomingMessage
  expect(isCrossSite(req({ 'sec-fetch-site': 'cross-site' }))).toBe(true)
  expect(isCrossSite(req({ 'sec-fetch-site': 'same-origin', origin: 'https://x.test' }))).toBe(
    false
  )
  expect(isCrossSite(req({ origin: 'https://office.test', host: 'office.test' }))).toBe(false)
  expect(isCrossSite(req({ origin: 'https://evil.example', host: 'office.test' }))).toBe(true)
  expect(isCrossSite(req({ origin: 'null', host: 'office.test' }))).toBe(true)
  expect(isCrossSite(req({ host: 'office.test' }))).toBe(false)
})
