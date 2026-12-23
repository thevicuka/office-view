// Presence + signaling server: static files, WebSocket state relay, WebRTC signal relay.
import { readFile, readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { networkInterfaces } from 'node:os'
import { extname, join, normalize, sep } from 'node:path'
import { WebSocketServer, type WebSocket } from 'ws'
import {
  loadAccessConfig,
  loadAuthConfig,
  loadServerConfig,
  loadTurnConfig,
  ROOT,
} from '@/config/env'
import { accessRoutes, createAccess } from '@/lib/access'
import { createAccounts } from '@/lib/accounts'
import { createAuth, loadOrCreateSecret } from '@/lib/auth'
import { chatRoutes } from '@/lib/chat-http'
import { createDrive, loadDriveConfig } from '@/lib/drive'
import { isCrossSite, readBody, sendJson } from '@/lib/http'
import { cleanSubscription, createPush } from '@/lib/push'
import { createMailer, loadMailConfig } from '@/lib/mail'
import { recordingRoutes } from '@/lib/rec-http'
import { getIce, guestIce } from '@/lib/ice'
import { createLimiter, guestKey, ipKey } from '@/lib/guests'
import { createLinkPreview } from '@/lib/linkpreview'
import { accountOid, createOffice } from '@/lib/office'
import { slackRoutes } from '@/lib/slack-admin'
import { createActivity } from '@/lib/activity'
import { activityRoutes } from '@/lib/activity-admin'
import { flushOnShutdown } from '@/lib/shutdown'
import { createWaves } from '@/lib/waves'
import { createSlack } from '@/lib/slack'
import type { OfficeMap } from '@/types'

const config = loadServerConfig()
const base = config.basePath
const authConfig = loadAuthConfig()
// No SESSION_SECRET: make one once and keep it in DATA_DIR, so a restart does not sign everyone out.
authConfig.sessionSecret ||= loadOrCreateSecret(config.dataDir)
const accounts = createAccounts(config.dataDir)
const turn = loadTurnConfig()
const map = JSON.parse(readFileSync(join(ROOT, 'map.json'), 'utf8')) as OfficeMap
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
}

const claimNames = new Map(
  [
    [authConfig.user, authConfig.name],
    [authConfig.user2, authConfig.name2],
  ].flatMap(([user, name]) => (user ? [[user, name || user] as const] : []))
)
const drive = createDrive(loadDriveConfig(), config.dataDir)
// Waves at people who are away: kept for their next visit, plus a Slack message from your Slack bot when
// SLACK_BOT_TOKEN is set (needs chat:write and im:write; users:read.email lets it match people by email).
// Unset token: only the "waved at you" note on their next visit.
const publicHost = (process.env.OFFICE_PUBLIC_URL || process.env.OFFICE_HOST || 'localhost')
  .replace(/^https?:\/\//, '')
  .replace(/\/.*$/, '')
const waves = createWaves(config.dataDir, {
  token: process.env.SLACK_BOT_TOKEN || undefined,
  host: publicHost,
})
// Phone alerts (Web Push) with this server's own VAPID keys, made on first start in DATA_DIR.
const push = createPush(config.dataDir)
// Meeting invite and reminder emails: off unless RESEND_API_KEY or SMTP_USER and SMTP_PASS are set.
const mailCfg = loadMailConfig()
const mail = createMailer(mailCfg)
console.log(
  `meeting email: ${
    !mailCfg
      ? 'off (no sender configured)'
      : `on, from ${mailCfg.from}${mailCfg.kind === 'resend' && mailCfg.fallback ? `, backup ${mailCfg.fallback.from}` : ''}`
  }`
)
// Guest links (lib/guests.ts): GUEST_URL is the public address guests open, e.g. https://meet.example.com.
// That host serves only the guest page and its socket; everything else there is "Not found".
const guestOrigin = (process.env.GUEST_URL ?? '').trim().replace(/\/+$/, '')
const guestHost = guestOrigin ? new URL(guestOrigin).host.toLowerCase() : ''
const office = createOffice(map, config, accounts, claimNames, drive, {
  ...(guestOrigin
    ? {
        guestUrl: (token: string) => `${guestOrigin}/g#${token}`,
        guestIce: async (tag: string, until: number) => guestIce(turn, tag, until),
        guestKey: guestKey(authConfig.sessionSecret),
      }
    : {}),
  waves,
  push,
  mail,
  // calendar invites name this as the meeting's place and link; unset: this server on localhost
  publicUrl: process.env.OFFICE_PUBLIC_URL?.trim() || `http://localhost:${config.port}${base}`,
  calKey: authConfig.sessionSecret ? `cal:${authConfig.sessionSecret}` : undefined,
})
const recHttp = recordingRoutes({ office, drive, basePath: base })
// Who is in the Office each minute, for the admin Activity page (/admin/activity).
const activity = createActivity(config.dataDir, process.env.ACTIVITY_TZ?.trim() || 'UTC')
setInterval(
  () => activity.sample(Date.now(), office.activityNow(), office.liveMeetings()),
  (config.testMode && Number(process.env.ACTIVITY_SAMPLE_MS)) || 60e3
).unref()
// Chat attachments and link cards. The link fetcher never reaches this server's own public address.
const chatHttp = chatRoutes({
  office,
  preview: createLinkPreview({ blocked: [process.env.PUBLIC_IP ?? ''].filter(Boolean) }),
})
// Deploys stop the container with SIGTERM: save positions, locks, chat, goals and desks first.
flushOnShutdown(async () => {
  // Saves who is online (data/live.json) first, then tells every page "restarting" (1012) so it reconnects at once
  // to the new container and resumes inside the grace, instead of waiting for a timeout.
  office.flush()
  closeSockets()
  await mail.drain?.()
  waves.flush()
  activity.flush()
  push.flush()
  accounts.close()
})
// Request access (OFFICE_SIGNUP=1): approved on /admin/access, or in Slack when set (lib/access.ts).
const accessConfig = loadAccessConfig()
const slack =
  accessConfig.slackToken && accessConfig.slackChannel
    ? createSlack({
        token: accessConfig.slackToken,
        channel: accessConfig.slackChannel,
        publicUrl: accessConfig.publicUrl,
      })
    : null
if (slack && accessConfig.approvers.size === 0) {
  console.warn(
    'Slack is set but OFFICE_APPROVER_SLACK_IDS is empty: Slack replies will not decide.'
  )
}
const access = createAccess(accounts, {
  slack,
  approvers: accessConfig.approvers,
  onEnded: office.signOut,
})
access.start()
const adminAccess = accessRoutes(access, accounts, config.owners, base, config.appName)
const adminSlack = slackRoutes(waves, accounts, accountOid, base, config.appName)
const adminActivity = activityRoutes(
  activity,
  accounts,
  accountOid,
  config.owners,
  base,
  config.appName
)
// Login wall in front of everything (see lib/auth.ts).
// Set once the socket server exists (further down): the shutdown hook closes every page's socket with it.
let closeSockets = () => {}
const auth = createAuth(authConfig, accounts, {
  basePath: base,
  appName: config.appName,
  signup: accessConfig.signup,
  onRequested: row => void access.requested(row),
})
const appName = (config.appName || 'Office View').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

/** Decoded path below the base path; null when malformed, undefined when outside the base path. */
const routeOf = (req: IncomingMessage): string | null | undefined => {
  let p: string
  try {
    p = decodeURIComponent((req.url ?? '/').split('?')[0])
  } catch {
    return null
  }
  if (!base) return p
  if (p === base) return '/'
  return p.startsWith(base + '/') ? p.slice(base.length) : undefined
}

const PUBLIC_DIR = join(ROOT, 'public')
// Sent with every answer; pages and files can add stricter ones (sign-in pages, chat files).
const BASE_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  ...(authConfig.cookieSecure ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
}

// ---- Guest page (public) ----------------------------------------------------------------
// Per address (hashed, memory only): 30 socket opens and 20 join tries per 10 minutes, and after 10 tries
// with a dead or wrong link, nothing more for the rest of those 10 minutes.
const guestSockets = createLimiter(30, 10 * 60e3)
const guestJoins = createLimiter(20, 10 * 60e3)
const guestFails = createLimiter(10, 10 * 60e3)
const GUEST_FILES: Record<string, string> = {
  '/g': 'index.html',
  '/g/guest.js': 'guest.js',
  '/g/guest.css': 'guest.css',
  '/g/logo.svg': 'logo.svg',
}
const isGuestRoute = (p: string) => p in GUEST_FILES
const guestHttp = (req: IncomingMessage, res: ServerResponse, p: string) => {
  if (!guestOrigin || req.method !== 'GET') {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found')
    return
  }
  const name = GUEST_FILES[p]
  // the page's own address for its socket (Safari before 15.4 does not count wss: as 'self')
  const host = String(req.headers.host ?? '').replace(/[^A-Za-z0-9.:-]/g, '')
  readFile(join(ROOT, 'public', 'guest', name), (err, data) => {
    if (err) {
      res.writeHead(404).end('Not found')
      return
    }
    res
      .writeHead(200, {
        'Content-Type': `${TYPES[extname(name)] || 'application/octet-stream'}; charset=utf-8`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex, nofollow',
        'Permissions-Policy': 'camera=(self), microphone=(self), display-capture=()',
        'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self' wss://${host} ws://${host}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      })
      .end(data)
  })
}

const server = createServer((req, res) => {
  for (const [k, v] of Object.entries(BASE_HEADERS)) res.setHeader(k, v)
  let p = routeOf(req)
  if (p === null) {
    res.writeHead(400, { 'Content-Type': 'text/plain' }).end('Bad request')
    return
  }
  if (p === undefined) {
    res.writeHead(404).end('Not found')
    return
  }
  const host = String(req.headers.host ?? '').toLowerCase()
  if (isGuestRoute(p)) return guestHttp(req, res, p)
  if (guestHost && host === guestHost) {
    // the public guest address answers nothing but the guest page
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found')
    return
  }
  // A meeting's calendar file. The link in an invite email carries a signed key, so it opens
  // without signing in; otherwise the person must be signed in and on the meeting.
  const cal = /^\/cal\/([0-9a-f]{12})\.ics$/.exec(p)
  if (cal && req.method === 'GET') {
    const q = new URL(req.url ?? '/', 'http://x').searchParams
    const viaKey = q.has('k')
    const out = office.calendarFile(cal[1], {
      oid: q.get('o') ?? undefined,
      key: q.get('k') ?? undefined,
      account: viaKey ? null : auth.accountOf(req),
    })
    if (out.status === 200) {
      res
        .writeHead(200, {
          'Content-Type': 'text/calendar; charset=utf-8',
          'Content-Disposition': `attachment; filename="meeting-${cal[1]}.ics"`,
          'Cache-Control': 'no-store',
        })
        .end(out.body)
      return
    }
    if (out.status === 404 && !viaKey && !auth.accountOf(req) && auth.handle(req, res, p)) return
    res
      .writeHead(out.status, { 'Content-Type': 'text/plain; charset=utf-8' })
      .end(out.status === 410 ? 'This meeting was cancelled.' : 'Meeting not found.')
    return
  }
  if (p === '/healthz') {
    // Deploys wait for this before they count the new container as up (no sign-in, no data).
    res
      .writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' })
      .end(`ok ${process.env.IMAGE_TAG ?? 'dev'}\n`)
    return
  }
  if (auth.handle(req, res, p)) return // not signed in, or the sign-in page
  if (adminAccess(req, res, p, auth.accountOf(req))) return
  if (adminSlack(req, res, p, auth.accountOf(req))) return
  if (adminActivity(req, res, p, auth.accountOf(req))) return
  if (p === '/api/me') {
    const me = auth.accountOf(req)
    sendJson(res, 200, { name: me?.name, login: me?.email ?? me?.username, avatar: me?.avatar })
    return
  }
  if (p.startsWith('/api/rec/')) {
    const me = auth.accountOf(req)
    if (!me) return
    if (req.method === 'POST' && isCrossSite(req)) {
      res.writeHead(403).end()
      return
    }
    recHttp(req, res, p, me)
    return
  }
  if (p.startsWith('/api/push/')) {
    const me = auth.accountOf(req)
    if (!me) return
    if (p === '/api/push/key' && req.method === 'GET') {
      sendJson(res, 200, { key: push.publicKey })
      return
    }
    if (req.method !== 'POST' || isCrossSite(req)) {
      res.writeHead(403).end()
      return
    }
    void readBody(req).then(raw => {
      let body: Record<string, unknown> = {}
      try {
        body = JSON.parse(raw ?? '') as Record<string, unknown>
      } catch {
        // falls through to 400
      }
      const oid = typeof body.oid === 'string' ? body.oid : ''
      if (!oid || !office.ownsOid(me, oid)) return sendJson(res, 400, { error: 'bad request' })
      if (p === '/api/push/sub') {
        const sub = cleanSubscription(body.sub)
        if (!sub) return sendJson(res, 400, { error: 'unsupported push service' })
        push.subscribe(oid, sub)
        return sendJson(res, 200, { ok: true })
      }
      if (p === '/api/push/state') {
        return sendJson(res, push.setPrefs(oid, body) ? 200 : 400, { ok: true })
      }
      if (p === '/api/push/unsub' && typeof body.endpoint === 'string') {
        push.unsubscribe(oid, body.endpoint)
        return sendJson(res, 200, { ok: true })
      }
      sendJson(res, 404, { error: 'not found' })
    })
    return
  }
  if (p.startsWith('/api/chat/')) {
    const me = auth.accountOf(req)
    if (!me) return
    if (req.method !== 'GET' && isCrossSite(req)) {
      res.writeHead(403).end()
      return
    }
    chatHttp(req, res, p, me)
    return
  }
  if (p === '/api/team') {
    sendJson(res, 200, { team: office.team() })
    return
  }
  if (p === '/ice') {
    getIce(turn).then(ice =>
      res
        .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        .end(JSON.stringify({ iceServers: ice }))
    )
    return
  }
  if (p === '/lan') {
    const ip = Object.values(networkInterfaces())
      .flat()
      .find(i => i?.family === 'IPv4' && !i.internal)
    res
      .writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ url: ip ? `http://${ip.address}:${config.port}${base}` : null }))
    return
  }
  if (p === '/') p = '/index.html'
  const file = p === '/map.json' ? join(ROOT, 'map.json') : join(PUBLIC_DIR, normalize(p))
  if (file !== join(ROOT, 'map.json') && !file.startsWith(PUBLIC_DIR + sep)) {
    res.writeHead(403).end()
    return
  }
  readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404).end('Not found')
      return
    }
    const ext = extname(file)
    const body =
      ext === '.html' || ext === '.webmanifest'
        ? data
            .toString()
            .replace(
              '<head>',
              base && ext === '.html' ? `<head>\n<base href="${base}/">` : '<head>'
            )
            .replaceAll('%APP_NAME%', appName)
        : data
    res
      .writeHead(200, {
        'Content-Type': TYPES[ext] || 'application/octet-stream',
        // versioned libraries (race/vendor/three-r188b.min.js): cached for a year; everything else is fresh on every deploy
        'Cache-Control': p.startsWith('/race/vendor/')
          ? 'public, max-age=31536000, immutable'
          : 'no-store',
      })
      .end(body)
  })
})

// No session cookie, no socket. A page on another site cannot open one with your cookie either.
// Guests have their own socket server on /guest/ws (no cookie, a link instead).
const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 })
const gss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 })
server.on('upgrade', (req, socket, head) => {
  const p = routeOf(req)
  const host = String(req.headers.host ?? '').toLowerCase()
  const refuse = (code: 401 | 403 | 429) => {
    const text = { 401: 'Unauthorized', 403: 'Forbidden', 429: 'Too Many Requests' }[code]
    socket.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  }
  if (p === '/guest/ws') {
    if (!guestOrigin) return refuse(403)
    // pages from anywhere else may not open a guest socket (the origin is the guest address or this office)
    const origin = String(req.headers.origin ?? '').toLowerCase()
    let originHost = ''
    try {
      originHost = origin ? new URL(origin).host : ''
    } catch {
      return refuse(403)
    }
    if (origin && origin !== guestOrigin.toLowerCase() && originHost !== host) return refuse(403)
    const k = ipKey(auth.ipOf(req))
    if (!guestSockets.hit(k)) return refuse(429)
    return gss.handleUpgrade(req, socket, head, ws => {
      alive.add(ws)
      ws.on('pong', () => alive.add(ws))
      office.onGuestConnection(ws, {
        ok: () => !guestFails.blocked(k) && guestJoins.hit(k),
        bad: () => void guestFails.hit(k),
      })
    })
  }
  if (guestHost && host === guestHost) return refuse(403)
  if (p !== '/' || isCrossSite(req) || !auth.isAuthed(req)) return refuse(401)
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req))
})
closeSockets = () => {
  wss.clients.forEach(ws => ws.close(1012, 'restart'))
  gss.clients.forEach(ws => ws.close(1012, 'restart'))
}
const alive = new WeakSet<WebSocket>()

wss.on('connection', (ws, req) => {
  const account = auth.accountOf(req)
  if (!account) return ws.close()
  office.onConnection(ws, account)
  alive.add(ws)
  ws.on('pong', () => alive.add(ws))
})

// Drop dead connections (laptop lid, wifi) so ghosts don't hold seats.
setInterval(
  () =>
    [...wss.clients, ...gss.clients].forEach(ws => {
      if (!alive.has(ws)) return ws.terminate()
      alive.delete(ws)
      try {
        ws.ping()
        // browsers never see ping frames: this tells the page the line is still live, so a dead one reconnects on its own
        ws.send('{"t":"hb"}')
      } catch {
        // socket closed between the check and the ping; the next sweep terminates it
      }
    }),
  15000
)

// Listens on IPv4 only (HOST, default every interface). HOST=127.0.0.1 keeps it reachable only through a
// proxy on this machine, such as `tailscale serve`. On Fly.io, IPv4 only also keeps private IPv6 requests
// from forging Fly-Client-IP (see TRUST_FLY_CLIENT_IP).
const host = config.host || '0.0.0.0'
server.listen(Number(config.port), host, () => {
  getIce(turn).then(i =>
    console.log(
      `Office View on http://${host === '0.0.0.0' ? 'localhost' : host}:${config.port}${base}  (${config.appName}; calls: ${i.length > 1 ? 'STUN + TURN relay' : 'STUN only; add TURN for calls across networks, see README'})`
    )
  )
})
