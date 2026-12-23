// Integration tests for the login wall and the WebSocket protocol: bun test
// SERVER_ENTRY=server.js runs the same suite against another entry point (used to check parity).
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket from 'ws'
import { loadAuthConfig, ROOT } from '@/config/env'
import { createAccounts } from '@/lib/accounts'
import { createAuth } from '@/lib/auth'
import { hashPassword, verifyPassword } from '@/lib/password'

// Random high ports, so a busy 3099/3100 on a developer machine cannot break the suite.
const PORT = 42000 + Math.floor(Math.random() * 4000)
const OFF_PORT = PORT + 4000
const BASE = `http://127.0.0.1:${PORT}`
const OFF_BASE = `http://127.0.0.1:${OFF_PORT}`
const ENTRY = process.env.SERVER_ENTRY || 'src/server.ts'
let srv: ChildProcess | undefined
let offSrv: ChildProcess | undefined
/** Signed in before the rate-limit test locks this IP out of /login. */
let earlyCookie = ''

beforeAll(async () => {
  srv = spawn('bun', [ENTRY], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      AUTH_USER: 'admin',
      ADMINS: 'vera',
      ADMIN_USERS: 'admin',
      AUTH_PASSWORD_HASH: hashPassword('test-only-password'),
      AUTH_USER_2: 'cofounder',
      AUTH_PASSWORD_HASH_2: hashPassword('test-only-password-2'),
      AUTH_NAME_2: 'Cofounder',
      TEST_MODE: '1',
      SESSION_SECRET: 'test-secret',
      OFFICE_GRACE_MS: '0', // the protocol test expects "left" at once (grace: grace.test.ts)
      TRUST_PROXY_HOPS: '2',
      TRUST_FLY_CLIENT_IP: '1',
      DATA_DIR: mkdtempSync(join(tmpdir(), 'vo-test-')),
    },
    stdio: 'ignore',
  })
  let ready = false
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(BASE + '/login')
      ready = true
      break
    } catch {
      await Bun.sleep(100)
    }
  }
  if (!ready) throw new Error('Primary auth test server did not start')
  offSrv = spawn('bun', [ENTRY], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(OFF_PORT),
      AUTH_USER: 'admin',
      AUTH_PASSWORD_HASH: hashPassword('test-only-password'),
      TEST_MODE: '1',
      SESSION_SECRET: 'test-secret-off',
      TRUST_PROXY_HOPS: '0',
      TRUST_FLY_CLIENT_IP: '0',
      DATA_DIR: mkdtempSync(join(tmpdir(), 'vo-test-off-')),
    },
    stdio: 'ignore',
  })
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(OFF_BASE + '/login')
      return
    } catch {
      await Bun.sleep(100)
    }
  }
  throw new Error('Fly-header-off auth test server did not start')
})
afterAll(() => {
  srv?.kill()
  offSrv?.kill()
})

const login = (username: string, password: string) =>
  fetch(BASE + '/login', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username, password }),
  })
const sessionCookie = async () =>
  ((await login('admin', 'test-only-password')).headers.get('set-cookie') ?? '').split(';')[0]
const wsOpen = (headers: Record<string, string>) =>
  new Promise<string>(resolve => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`, { headers })
    ws.on('open', () => {
      ws.close()
      resolve('open')
    })
    ws.on('error', e => resolve(String(e.message)))
  })

type Frame = { t: string; [k: string]: unknown }
/** Opens a signed-in socket and collects every frame it receives. */
const client = (cookie: string) =>
  new Promise<{ ws: WebSocket; next: (t: string) => Promise<Frame> }>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`, { headers: { cookie } })
    const frames: Frame[] = []
    const waiters: { t: string; done: (f: Frame) => void }[] = []
    ws.on('message', raw => {
      const f = JSON.parse(String(raw)) as Frame
      const w = waiters.findIndex(x => x.t === f.t)
      if (w >= 0) waiters.splice(w, 1)[0].done(f)
      else frames.push(f)
    })
    const next = (t: string) =>
      new Promise<Frame>((done, fail) => {
        const i = frames.findIndex(f => f.t === t)
        if (i >= 0) return done(frames.splice(i, 1)[0])
        waiters.push({ t, done })
        setTimeout(() => fail(new Error(`no "${t}" frame`)), 2000)
      })
    ws.on('open', () => resolve({ ws, next }))
    ws.on('error', reject)
  })

test('password hashing round-trips and rejects wrong input', () => {
  const h = hashPassword('test-only-password')
  expect(h).not.toContain('test-only-password')
  expect(verifyPassword('test-only-password', h)).toBe(true)
  expect(verifyPassword('test-only-password-typo', h)).toBe(false)
  expect(verifyPassword('x', 'garbage')).toBe(false)
})

test('unauthenticated page load redirects to /login', async () => {
  const r = await fetch(BASE + '/', { redirect: 'manual' })
  expect(r.status).toBe(302)
  expect(r.headers.get('location')).toBe('/login')
})

test('unauthenticated assets, map, ice and lan are 401', async () => {
  for (const p of ['/app.js', '/map.json', '/ice', '/lan', '/style.css']) {
    expect((await fetch(BASE + p)).status).toBe(401)
  }
})

test('unauthenticated websocket is rejected', async () => {
  expect(await wsOpen({})).toContain('401')
})

test('wrong password or user fails', async () => {
  expect((await login('admin', 'nope')).status).toBe(401)
  expect((await login('root', 'test-only-password')).status).toBe(401)
})

test('second account login is isolated from the primary password', async () => {
  expect((await login('cofounder', 'test-only-password-2')).status).toBe(303)
  expect((await login('cofounder', 'test-only-password')).status).toBe(401)
  expect((await login('admin', 'test-only-password-2')).status).toBe(401)
})

test('second account configuration must be complete and contain a scrypt hash', () => {
  const accounts = createAccounts(mkdtempSync(join(tmpdir(), 'vo-config-')))
  const base = {
    user: 'admin',
    admins: new Set(['admin']),
    passwordHash: hashPassword('test-only-password'),
    sessionTtlMs: 168 * 3600e3,
    cookieSecure: false,
    trustFlyClientIp: false,
    trustProxyHops: 0,
  }
  expect(() => createAuth(base, accounts)).not.toThrow()
  expect(() => createAuth({ ...base, user2: 'cofounder' }, accounts)).toThrow(/together/)
  expect(() =>
    createAuth({ ...base, user2: 'admin', passwordHash2: hashPassword('other') }, accounts)
  ).toThrow(/differ/)
  expect(() =>
    createAuth({ ...base, user2: 'cofounder', passwordHash2: 'plaintext' }, accounts)
  ).toThrow(/scrypt/)
})

test('a first run with no login creates an admin with a printed one-time password', () => {
  const accounts = createAccounts(mkdtempSync(join(tmpdir(), 'vo-boot-')))
  const config = loadAuthConfig({ SESSION_SECRET: 'x' })
  let given: [string, string] | null = null
  createAuth(config, accounts, { onBootstrap: (u, pw) => (given = [u, pw]) })
  expect(given).not.toBeNull()
  const [user, pw] = given as unknown as [string, string]
  const admin = accounts.findByLogin(user)
  expect(admin?.role).toBe('admin')
  expect(verifyPassword(pw, accounts.passwordHashOf(admin?.id ?? 0))).toBe(true)
  // A second start does not make another admin or change the password.
  let again = false
  createAuth(config, accounts, { onBootstrap: () => (again = true) })
  expect(again).toBe(false)
  expect(accounts.list()).toHaveLength(1)
})

test('database accounts sign in by username or email, case-insensitively', () => {
  const accounts = createAccounts(mkdtempSync(join(tmpdir(), 'vo-db-')))
  const a = accounts.seed('Alice', 'Alice A', 'member', hashPassword('pw-alice'))
  accounts.setEmail(a.id, 'Alice@Example.com')
  expect(accounts.findByLogin('alice')?.id).toBe(a.id)
  expect(accounts.findByLogin('ALICE@example.com')?.id).toBe(a.id)
  expect(accounts.findByLogin('bob')).toBeNull()
  const epoch = a.sessionEpoch
  accounts.setPassword(a.id, hashPassword('new'))
  expect(accounts.findById(a.id)?.sessionEpoch).toBe(epoch + 1)
  expect(verifyPassword('new', accounts.passwordHashOf(a.id))).toBe(true)
})

test('ADMIN_USERS controls username roles and legacy ADMINS is ignored', () => {
  expect(loadAuthConfig({ AUTH_USER: 'admin', ADMINS: 'vera' }).admins).toEqual(new Set(['admin']))
  expect(
    loadAuthConfig({ AUTH_USER: 'admin', ADMINS: 'vera', ADMIN_USERS: 'cofounder' }).admins
  ).toEqual(new Set(['cofounder']))
})

test('correct login sets HttpOnly cookie that unlocks pages and websocket', async () => {
  const r = await login('admin', 'test-only-password')
  expect(r.status).toBe(303)
  const sc = r.headers.get('set-cookie') ?? ''
  expect(sc).toContain('HttpOnly')
  expect(sc).toContain('SameSite=Lax')
  const cookie = sc.split(';')[0]
  const page = await fetch(BASE + '/', { headers: { cookie } })
  expect(page.status).toBe(200)
  expect(await page.text()).toContain('<')
  expect((await fetch(BASE + '/app.js', { headers: { cookie } })).status).toBe(200)
  expect(await wsOpen({ cookie })).toBe('open')
  const js = await (await fetch(BASE + '/app.js', { headers: { cookie } })).text()
  expect(js).not.toContain('test-only-password')
})

test('noise reduction files are served to signed-in people only (no CDN)', async () => {
  const cookie = await sessionCookie()
  for (const f of ['rnnoise.wasm', 'rnnoise_simd.wasm']) {
    expect((await fetch(BASE + '/denoise/' + f)).status).toBe(401)
    const r = await fetch(BASE + '/denoise/' + f, { headers: { cookie } })
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('application/wasm')
    expect([...new Uint8Array(await r.arrayBuffer()).slice(0, 4)]).toEqual([0, 0x61, 0x73, 0x6d])
  }
  const w = await fetch(BASE + '/denoise/rnnoise-worklet.js', { headers: { cookie } })
  expect(w.status).toBe(200)
  expect(await w.text()).toContain('registerProcessor(`@sapphi-red/web-noise-suppressor/rnnoise`')
})

test('signed-in routes: map, ice, lan, 404 and no path traversal', async () => {
  const cookie = await sessionCookie()
  const get = (p: string) => fetch(BASE + p, { headers: { cookie } })
  expect(((await (await get('/map.json')).json()) as { tile: number }).tile).toBeNumber()
  const ice = (await (await get('/ice')).json()) as { iceServers: { urls: string }[] }
  expect(ice.iceServers[0].urls).toBe('stun:stun.l.google.com:19302')
  expect(await (await get('/lan')).json()).toHaveProperty('url')
  expect((await get('/nope.js')).status).toBe(404)
  expect((await get('/..%2f.env.example')).status).toBe(404)
  expect((await get('/..%2fpackage.json')).status).toBe(404)
})

test('malformed encoded paths return 400 and do not stop the server', async () => {
  const cookie = await sessionCookie()
  const malformed = await fetch(`${BASE}/%E0%A4%A`, { headers: { cookie } })
  expect(malformed.status).toBe(400)
  expect((await fetch(BASE + '/login')).status).toBe(200)
})

test('websocket protocol: join, welcome, joined, chat, profile, left', async () => {
  const cookie = await sessionCookie()
  const a = await client(cookie)
  a.ws.send(
    JSON.stringify({
      t: 'join',
      token: 'test-tok-a',
      name: 'Ada Lovelace',
      avatar: { skin: '#aabbcc', style: 'curly' },
    })
  )
  const welcome = await a.next('welcome')
  expect(welcome.id).toBeNumber()
  expect(welcome.oid).toHaveLength(10)
  expect(welcome.admin).toBe(true) // admin rights follow the primary account, not its display name
  const me = (welcome.players as Record<string, unknown>[]).find(p => p.id === welcome.id)
  expect(me).toBeDefined()
  expect(me).not.toHaveProperty('token')
  expect(me?.avatar).toEqual({ skin: '#aabbcc', style: 'curly' })

  const b = await client(cookie)
  b.ws.send(JSON.stringify({ t: 'join', token: 'test-tok-b', name: 'Vera' }))
  const wb = await b.next('welcome')
  expect(wb.admin).toBe(true)
  const joined = await a.next('joined')
  expect((joined.player as { name: string }).name).toBe('Vera')
  expect(joined.player).not.toHaveProperty('token')

  a.ws.send(JSON.stringify({ t: 'profile', status: 'deep work', presence: 'focus' }))
  const prof = await b.next('profile')
  expect(prof.player).toMatchObject({ id: welcome.id, status: 'deep work', presence: 'focus' })
  expect(prof.player).not.toHaveProperty('token')

  a.ws.send(JSON.stringify({ t: 'move', x: -5, y: 0 }))
  expect((await a.next('snap')).x).toBeNumber()

  a.ws.send('not json')
  a.ws.send(JSON.stringify({ t: 'nonsense' }))
  a.ws.send(JSON.stringify({ t: 'react', emoji: '🎉🎉🎉🎉🎉' }))
  expect((await b.next('react')).emoji).toBe('🎉🎉🎉🎉'.slice(0, 8))

  a.ws.close()
  expect((await b.next('left')).id).toBe(welcome.id)
  b.ws.close()
})

test('accounts have stable distinct identities and profile names cannot grant admin', async () => {
  const primaryCookie = await sessionCookie()
  const secondCookie = (
    (await login('cofounder', 'test-only-password-2')).headers.get('set-cookie') ?? ''
  ).split(';')[0]
  const a = await client(primaryCookie)
  a.ws.send(JSON.stringify({ t: 'join', token: 'shared-browser', name: 'Vera', avatar: {} }))
  const wa = await a.next('welcome')
  const b = await client(secondCookie)
  b.ws.send(JSON.stringify({ t: 'join', token: 'shared-browser', name: 'Vera', avatar: {} }))
  const wb = await b.next('welcome')
  expect(wb.oid).not.toBe(wa.oid)
  expect((wb.players as Record<string, unknown>[]).find(p => p.id === wb.id)?.name).toBe(
    'Cofounder'
  )
  expect(wa.admin).toBe(true)
  expect(wb.admin).toBe(false)
  b.ws.send(JSON.stringify({ t: 'profile', name: 'Vera' }))
  expect((await b.next('admin')).admin).toBe(false)
  b.ws.send(JSON.stringify({ t: 'profile', name: 'Co F' }))
  await b.next('profile')
  a.ws.close()
  await b.next('left')
  b.ws.close()

  const b2 = await client(secondCookie)
  b2.ws.send(JSON.stringify({ t: 'join', name: '', avatar: {} }))
  const wb2 = await b2.next('welcome')
  expect(wb2.oid).toBe(wb.oid)
  expect((wb2.players as Record<string, unknown>[]).find(p => p.id === wb2.id)?.name).toBe('Co F')
  b2.ws.close()
})

test('test identity tokens are account-specific only in TEST_MODE', async () => {
  const cookie = await sessionCookie()
  const a = await client(cookie)
  a.ws.send(JSON.stringify({ t: 'join', token: 'test-alice', name: 'Alice' }))
  const wa = await a.next('welcome')
  expect(wa.admin).toBe(true)
  a.ws.close()
  await new Promise(resolve => setTimeout(resolve, 20))
  const b = await client(cookie)
  b.ws.send(JSON.stringify({ t: 'join', token: 'test-bob', name: 'Bob' }))
  const wb = await b.next('welcome')
  expect(wb.oid).not.toBe(wa.oid)
  b.ws.close()
})

test('tampered cookie is rejected', async () => {
  const cookie = await sessionCookie()
  const bad = cookie.slice(0, -2) + (cookie.endsWith('A') ? 'BB' : 'AA')
  expect((await fetch(BASE + '/app.js', { headers: { cookie: bad } })).status).toBe(401)
  expect(await wsOpen({ cookie: bad })).toContain('401')
})

test('logout clears the cookie', async () => {
  const r = await fetch(BASE + '/logout', { redirect: 'manual' })
  expect(r.headers.get('set-cookie')).toContain('Max-Age=0')
})

test('rate limit: blocked after 5 failures even with the right password', async () => {
  earlyCookie = await sessionCookie()
  // earlier successful logins reset the counter, so fail 5 times fresh
  for (let i = 0; i < 5; i++) await login('admin', 'wrong' + i)
  const r = await login('admin', 'test-only-password')
  expect(r.status).toBe(429)
})

test('Fly client IP opt-in ignores rotating spoofed XFF and gives each valid client a bucket', async () => {
  for (let i = 0; i < 5; i++) {
    await fetch(BASE + '/login', {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Fly-Client-IP': '198.51.100.77',
        'X-Forwarded-For': `spoof-${i}, 198.51.100.77`,
      },
      body: new URLSearchParams({ username: 'admin', password: `bad-${i}` }),
    })
  }
  const blocked = await fetch(BASE + '/login', {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Fly-Client-IP': '198.51.100.77',
      'X-Forwarded-For': 'different-spoof, 198.51.100.77',
    },
    body: new URLSearchParams({ username: 'admin', password: 'test-only-password' }),
  })
  expect(blocked.status).toBe(429)

  // A different Fly-observed address has its own counter and can still sign in.
  const separate = await fetch(BASE + '/login', {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Fly-Client-IP': '198.51.100.78',
      'X-Forwarded-For': '198.51.100.77',
    },
    body: new URLSearchParams({ username: 'admin', password: 'test-only-password' }),
  })
  expect(separate.status).toBe(303)
})

test('Fly client IP is ignored by default, so rotating spoofed headers cannot evade the socket bucket', async () => {
  for (let i = 0; i < 5; i++) {
    await fetch(OFF_BASE + '/login', {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Fly-Client-IP': `198.51.100.${80 + i}`,
      },
      body: new URLSearchParams({ username: 'admin', password: `bad-${i}` }),
    })
  }
  const blocked = await fetch(OFF_BASE + '/login', {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Fly-Client-IP': '198.51.100.99',
    },
    body: new URLSearchParams({ username: 'admin', password: 'test-only-password' }),
  })
  expect(blocked.status).toBe(429)
})

test('malformed and comma-list Fly headers fall back to configured XFF hop selection', async () => {
  for (let i = 0; i < 5; i++) {
    await fetch(BASE + '/login', {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Fly-Client-IP':
          i % 3 === 0 ? '' : i % 3 === 1 ? 'not-an-ip' : '198.51.100.81, 198.51.100.82',
        'X-Forwarded-For': `spoof-${i}, 203.0.113.12, 198.51.100.${100 + i}`,
      },
      body: new URLSearchParams({ username: 'admin', password: `bad-${i}` }),
    })
  }
  const blocked = await fetch(BASE + '/login', {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Fly-Client-IP': '203.0.113.99, 203.0.113.12',
      'X-Forwarded-For': 'different-spoof, 203.0.113.12, 198.51.100.111',
    },
    body: new URLSearchParams({ username: 'admin', password: 'test-only-password' }),
  })
  expect(blocked.status).toBe(429)
})

test('XFF fallback selects the configured hop count when the Fly header is absent', async () => {
  for (let i = 0; i < 5; i++) {
    await fetch(BASE + '/login', {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Forwarded-For': `spoof-${i}, 203.0.113.13, 198.51.100.${120 + i}`,
      },
      body: new URLSearchParams({ username: 'admin', password: `bad-${i}` }),
    })
  }
  const blocked = await fetch(BASE + '/login', {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-Forwarded-For': 'another-spoof, 203.0.113.13, 198.51.100.126',
    },
    body: new URLSearchParams({ username: 'admin', password: 'test-only-password' }),
  })
  expect(blocked.status).toBe(429)
})

// Last on purpose: the pre-TS server.js crashed on a `null` frame, which took down every later test.
test('malformed frames (null, arrays, bad JSON) are ignored and do not crash the server', async () => {
  const c = await client(earlyCookie)
  c.ws.send(JSON.stringify({ t: 'join', token: 'test-tok-c', name: 'Grace' }))
  await c.next('welcome')
  for (const bad of ['null', '[]', '5', '"join"', '{"t":', '{"t":"goals","goals":[null]}']) {
    c.ws.send(bad)
  }
  c.ws.send(JSON.stringify({ t: 'react', emoji: '✅' }))
  expect((await c.next('react')).emoji).toBe('✅')
  expect((await fetch(BASE + '/login')).status).toBe(200)
  c.ws.close()
})
