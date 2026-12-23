// Login wall: every HTTP route and the WebSocket upgrade require a signed session cookie. People get
// one by signing in with a username (or email) and password stored in the accounts database.
// Accounts come from `bun run user add`, from AUTH_USER / AUTH_USER_2 in .env, or, on a first run with
// no login at all, from a generated admin whose password is printed once in the server log.
// SESSION_SECRET signs cookies; rotating it signs everyone out.
// With OFFICE_SIGNUP=1, anyone who can reach the sign-in page can request an account (/signup); it
// stays pending until an admin approves it on /admin/access or in Slack (lib/access.ts), and only
// active accounts ever get a session.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import type { AuthConfig } from '@/config/env'
import type { Accounts } from '@/lib/accounts'
import { isCrossSite, readBody, run, sendHtml } from '@/lib/http'
import { loginPage, notApprovedPage, signupPage, waitingPage } from '@/lib/pages'
import { hashPassword, isPasswordHash, verifyPassword } from '@/lib/password'
import type { AccessRow, Account, Session } from '@/types'

const COOKIE = 'vo_session'
const WINDOW = 10 * 60e3
const MAX_TRIES = 5
const DUMMY_HASH = hashPassword(randomBytes(16).toString('hex'))
const PUBLIC_FILES: ReadonlySet<string> = new Set([
  '/signin/style.css',
  '/signin/password.js',
  '/signin/office.webp',
  '/signin/logo.svg',
  // the home-screen app's manifest and icons: phones fetch them without the sign-in cookie
  '/manifest.webmanifest',
  '/app/icon-192.png',
  '/app/icon-512.png',
  '/app/icon-maskable-512.png',
  '/app/apple-touch-icon.png',
])

export interface AuthOptions {
  basePath?: string
  appName?: string
  /** Called with the generated password when a first-run admin is created. */
  onBootstrap?: (username: string, password: string) => void
  /** OFFICE_SIGNUP=1: /signup takes requests for an account. */
  signup?: boolean
  /** A request was saved (it is pending). Posting it to Slack must not hold up the reply. */
  onRequested?: (row: AccessRow) => void
}

const MIN_PASSWORD = 10
const EMAIL = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/

const safeEq = (a: string, b: string): boolean => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** The session key kept in DATA_DIR/session-secret (mode 600), made on first start. */
export const loadOrCreateSecret = (dataDir: string): string => {
  const file = join(dataDir, 'session-secret')
  if (existsSync(file)) {
    const saved = readFileSync(file, 'utf8').trim()
    if (saved.length >= 32) return saved
  }
  const secret = randomBytes(32).toString('hex')
  writeFileSync(file, secret + '\n', { mode: 0o600 })
  chmodSync(file, 0o600)
  return secret
}

/** A memorable random password for the first-run admin. */
export const randomPassword = (): string => randomBytes(12).toString('base64url')

/** Syncs the .env logins into the accounts database, and makes a first-run admin if nobody can sign in. */
const seedLogins = (
  config: AuthConfig,
  accounts: Accounts,
  onBootstrap: (username: string, password: string) => void
): void => {
  const { user, passwordHash, user2, passwordHash2 } = config
  if (!user !== !passwordHash) {
    throw new Error('AUTH_USER and AUTH_PASSWORD_HASH must be set together.')
  }
  if (!user2 !== !passwordHash2) {
    throw new Error('AUTH_USER_2 and AUTH_PASSWORD_HASH_2 must be set together.')
  }
  if (config.name2 && !user2) {
    throw new Error('AUTH_NAME_2 requires AUTH_USER_2 and AUTH_PASSWORD_HASH_2.')
  }
  if (user && user2 === user) throw new Error('AUTH_USER_2 must differ from AUTH_USER.')
  for (const [username, hash, name] of [
    [user, passwordHash, config.name],
    [user2, passwordHash2, config.name2],
  ]) {
    if (!username) continue
    if (!isPasswordHash(hash)) {
      throw new Error('AUTH_PASSWORD_HASH and AUTH_PASSWORD_HASH_2 must be a scrypt hash.')
    }
    const role = config.admins.has(username.toLowerCase()) ? 'admin' : 'member'
    accounts.seed(username, name || username, role, hash)
  }
  if (!accounts.hasLogins()) {
    const password = randomPassword()
    accounts.seed('admin', 'Admin', 'admin', hashPassword(password))
    onBootstrap('admin', password)
  }
}

export type Auth = ReturnType<typeof createAuth>

export const createAuth = (config: AuthConfig, accounts: Accounts, options: AuthOptions = {}) => {
  const { basePath: base = '', appName, onBootstrap, onRequested } = options
  const signupOn = !!options.signup
  seedLogins(
    config,
    accounts,
    onBootstrap ??
      ((u, pw) =>
        console.log(
          `\nNo login was configured, so an admin was created.\n  username: ${u}\n  password: ${pw}\nChange it with: bun run user passwd ${u}\n`
        ))
  )
  const { sessionTtlMs: ttl, trustFlyClientIp, trustProxyHops } = config
  const key = config.sessionSecret || randomBytes(32).toString('hex')
  if (!config.sessionSecret) {
    console.warn('SESSION_SECRET not set: using a random one, sessions end on restart.')
  }

  // ---- Session cookie -----------------------------------------------------------------
  const sign = (payload: string) => createHmac('sha256', key).update(payload).digest('base64url')
  const cookie = (val: string, maxAgeMs: number) =>
    `${COOKIE}=${val}; Path=${base || '/'}; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(maxAgeMs / 1000)}${config.cookieSecure ? '; Secure' : ''}`
  const sessionCookie = (a: Account): string => {
    const session: Session = {
      u: a.id,
      e: a.sessionEpoch,
      exp: Date.now() + ttl,
      n: randomBytes(8).toString('hex'),
    }
    const payload = Buffer.from(JSON.stringify(session)).toString('base64url')
    return cookie(`${payload}.${sign(payload)}`, ttl)
  }

  /** Who this request belongs to. Looked up every time, so ended sessions stop at once. */
  const accountOf = (req: IncomingMessage): Account | null => {
    const raw = String(req.headers.cookie || '')
      .split(/;\s*/)
      .find(c => c.startsWith(COOKIE + '='))
    const [payload, sig] = (raw ?? '').slice(COOKIE.length + 1).split('.')
    if (!payload || !sig || !safeEq(sig, sign(payload))) return null
    // Signed by this server, so the shape is what sessionCookie wrote.
    const s = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Session
    const account = s.exp > Date.now() ? accounts.findById(Number(s.u) || 0) : null
    // Pending, denied and revoked accounts never get in, whatever cookie they hold.
    return account && account.status === 'active' && account.sessionEpoch === s.e ? account : null
  }

  // ---- Rate limit: 5 wrong logins / 10 min per IP -------------------------------------------
  const tries = new Map<string, { n: number; start: number }>()
  const triesOf = (ip: string) => {
    const t = tries.get(ip)
    return t && Date.now() - t.start <= WINDOW ? t : undefined
  }
  const fail = (ip: string): void => {
    const t = triesOf(ip)
    if (t) t.n++
    else tries.set(ip, { n: 1, start: Date.now() })
  }
  setInterval(() => {
    tries.forEach((_t, ip) => {
      if (!triesOf(ip)) tries.delete(ip)
    })
  }, WINDOW).unref?.()
  const ipOf = (req: IncomingMessage): string => {
    const remote = req.socket.remoteAddress || '?'
    // Fly Proxy overwrites this header with the client address it observed. Trust it
    // only in the explicit Fly deployment mode, where the listener is IPv4-only so
    // direct 6PN IPv6 connections cannot reach it.
    const flyClientIp = String(req.headers['fly-client-ip'] || '').trim()
    if (trustFlyClientIp && isIP(flyClientIp)) return flyClientIp
    if (trustProxyHops < 1) return remote
    const forwarded = String(req.headers['x-forwarded-for'] || '')
      .split(',')
      .map(address => address.trim())
      .filter(Boolean)
    // A proxy appends the address it observed. Select from the right by configured hop
    // count, so arbitrary client-supplied entries at the left cannot change the rate-limit key.
    return forwarded.length >= trustProxyHops
      ? forwarded[forwarded.length - trustProxyHops]
      : remote
  }

  // ---- Routes -----------------------------------------------------------------------------
  const page = (msg = '', login = '') =>
    loginPage(base, appName, config.resetUrl, msg, login, signupOn)
  const redirect = (res: ServerResponse, to: string, setCookie?: string) => {
    res
      .writeHead(303, {
        Location: base + to,
        'Cache-Control': 'no-store',
        ...(setCookie ? { 'Set-Cookie': setCookie } : {}),
      })
      .end()
  }

  const postLogin = async (req: IncomingMessage, res: ServerResponse) => {
    const form = new URLSearchParams((await readBody(req)) ?? '')
    const login = (form.get('username') || '').trim().slice(0, 200)
    const password = form.get('password') || ''
    const ip = ipOf(req)
    if ((triesOf(ip)?.n ?? 0) >= MAX_TRIES) {
      const msg = 'Too many attempts. Try again in a few minutes.'
      sendHtml(res, 429, page(msg, login), { 'Retry-After': '600' })
      return
    }
    const found = login && password ? accounts.findByLogin(login) : null
    // Hash even when nobody has this login, so the answer takes as long either way.
    const ok = verifyPassword(password, (found && accounts.passwordHashOf(found.id)) || DUMMY_HASH)
    const account: Account | null = found && ok ? found : null
    const message = 'Wrong username or password.'
    if (!account) {
      fail(ip)
      sendHtml(res, 401, page(message, login))
      return
    }
    // A right password on a request that is not approved: say so, but give no session and leave
    // the rate limit as it is, so these answers cannot be used to reset the counter.
    if (account.status === 'pending') {
      sendHtml(res, 200, waitingPage(base, appName, account.name))
      return
    }
    if (account.status !== 'active') {
      sendHtml(res, 403, notApprovedPage(base, appName))
      return
    }
    tries.delete(ip)
    redirect(res, '/', sessionCookie(account))
  }

  /** POST /signup: saves a pending account. Never signs anyone in. */
  const postSignup = async (req: IncomingMessage, res: ServerResponse) => {
    const form = new URLSearchParams((await readBody(req)) ?? '')
    const name = (form.get('name') || '').trim().replace(/\s+/g, ' ').slice(0, 100)
    const email = (form.get('email') || '').trim().toLowerCase().slice(0, 200)
    const password = form.get('password') || ''
    const ip = ipOf(req)
    const again = (code: number, msg: string, extra = {}) =>
      sendHtml(res, code, signupPage(base, appName, msg, { name, email }), extra)
    // Shares the sign-in limit: every request counts, so a script cannot fill the queue.
    if ((triesOf(ip)?.n ?? 0) >= MAX_TRIES) {
      again(429, 'Too many attempts. Try again in a few minutes.', { 'Retry-After': '600' })
      return
    }
    fail(ip)
    if (!name) return again(400, 'Enter your name.')
    if (!EMAIL.test(email)) return again(400, 'Enter a valid email address.')
    if (password.length < MIN_PASSWORD || password.length > 200) {
      return again(400, `Choose a password of at least ${MIN_PASSWORD} characters.`)
    }
    // Existing accounts (from .env, `bun run user` or an earlier request) are never taken over.
    const saved = accounts.createPending({ email, name, passwordHash: hashPassword(password) })
    if (!saved.ok) {
      if (saved.reason === 'full') {
        return again(503, 'Too many requests are waiting right now. Try again later.')
      }
      return again(
        409,
        saved.reason === 'pending'
          ? 'A request for this email is already waiting for approval.'
          : 'This email already has an account. Sign in instead.'
      )
    }
    try {
      onRequested?.(saved.row)
    } catch (e) {
      console.error('access request hook failed:', e instanceof Error ? e.message : e)
    }
    sendHtml(res, 200, waitingPage(base, appName, saved.row.name))
  }

  /**
   * Answers the sign-in routes and turns away anyone who is not signed in. `p` is the decoded path
   * below the base path. True means the request was handled; false means it may proceed.
   */
  const handle = (req: IncomingMessage, res: ServerResponse, p: string): boolean => {
    const get = req.method === 'GET' || req.method === 'HEAD'
    if (get && PUBLIC_FILES.has(p)) return false
    if (p === '/login' && get) {
      if (accountOf(req)) redirect(res, '/')
      else sendHtml(res, 200, page())
      return true
    }
    if (p === '/login' && req.method === 'POST') {
      if (isCrossSite(req)) res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden')
      else run(res, postLogin(req, res))
      return true
    }
    if (p === '/signup' && signupOn && get) {
      if (accountOf(req)) redirect(res, '/')
      else sendHtml(res, 200, signupPage(base, appName))
      return true
    }
    if (p === '/signup' && signupOn && req.method === 'POST') {
      if (isCrossSite(req)) res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden')
      else run(res, postSignup(req, res))
      return true
    }
    if (p === '/logout') {
      redirect(res, '/login', cookie('', 0))
      return true
    }
    if (accountOf(req)) return false
    if (get && (p === '/' || p.endsWith('.html'))) {
      res.writeHead(302, { Location: `${base}/login` }).end()
    } else {
      res.writeHead(401, { 'Content-Type': 'text/plain' }).end('Unauthorized')
    }
    return true
  }

  return { handle, accountOf, ipOf, isAuthed: (req: IncomingMessage) => !!accountOf(req) }
}
