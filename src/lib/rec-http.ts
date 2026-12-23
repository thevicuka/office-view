// HTTP side of meeting recording:
//   POST /api/rec/chunk               a piece of the recording from the recorder's browser
//   GET  /api/rec/drive               moderators: is Google Drive connected, and as whom
//   GET  /api/rec/drive/connect       moderators: off to Google's consent screen
//   GET  /api/rec/drive/callback      back from Google: keep the refresh token (server only)
import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Drive } from '@/lib/drive'
import { sendHtml, sendJson } from '@/lib/http'
import type { Office } from '@/lib/office'
import { MAX_CHUNK } from '@/lib/recording'
import type { Account } from '@/types'

const readRaw = (req: IncomingMessage, limit: number): Promise<Buffer | null> =>
  new Promise(resolve => {
    const chunks: Buffer[] = []
    let size = 0
    let done = false
    const end = (v: Buffer | null) => {
      if (!done) {
        done = true
        resolve(v)
      }
    }
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > limit) {
        end(null)
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => end(Buffer.concat(chunks)))
    req.on('error', () => end(null))
    req.on('close', () => end(size > limit ? null : Buffer.concat(chunks)))
  })

const esc = (s: string) =>
  s.replace(
    /[&<>"]/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string
  )
const CSP = {
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
}
const page = (title: string, body: string, home = '/') =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title>` +
  `<body style="font:16px system-ui;background:#0f1220;color:#e8ebf7;display:grid;place-items:center;min-height:90vh">` +
  `<div style="max-width:440px"><h2>${esc(title)}</h2><p>${body}</p><p><a style="color:#8fa6ff" href="${esc(home)}">Back to the office</a></p></div>`

export const recordingRoutes = (o: {
  office: Office
  drive: Drive
  basePath: string
  redirectUri?: string
}) => {
  const states = new Map<string, number>() // OAuth state -> expiry
  const redirectUri = (req: IncomingMessage) => {
    if (o.redirectUri || process.env.GOOGLE_REDIRECT_URI)
      return (o.redirectUri || process.env.GOOGLE_REDIRECT_URI) as string
    const proto = String(
      req.headers['x-forwarded-proto'] || (process.env.COOKIE_SECURE === '1' ? 'https' : 'http')
    ).split(',')[0]
    return `${proto}://${req.headers.host}${o.basePath}/api/rec/drive/callback`
  }

  return (req: IncomingMessage, res: ServerResponse, p: string, me: Account): void => {
    const recs = o.office.recordings
    if (p === '/api/rec/chunk' && req.method === 'POST') {
      if (!recs) return sendJson(res, 404, { error: 'recording is off' })
      const h = (k: string) => String(req.headers[k] || '')
      readRaw(req, MAX_CHUNK).then(body => {
        if (!body) return sendJson(res, 413, { error: 'too large' })
        try {
          const r = recs.chunk({
            part: h('x-rec-part'),
            key: h('x-rec-key'),
            seq: Number(h('x-rec-seq')),
            final: h('x-rec-final') === '1',
            mime: h('content-type'),
            body,
          })
          sendJson(res, r.code, r.body)
        } catch (err) {
          console.error('recording chunk failed', err)
          sendJson(res, 500, { error: 'could not save' })
        }
      })
      return
    }
    // Meeting recordings settings and the Drive connection: moderators only
    if (!o.office.isRecorderAccount(me.id)) return sendJson(res, 403, { error: 'moderators only' })
    if (p === '/api/rec/drive') {
      return sendJson(res, 200, {
        configured: o.drive.configured(),
        connected: o.drive.connected(),
        email: o.drive.email() || null,
        folder: o.drive.folderUrl(),
        waiting: recs?.waiting() ?? 0,
      })
    }
    if (p === '/api/rec/drive/connect') {
      if (!o.drive.configured())
        return sendHtml(
          res,
          503,
          page(
            'Google Drive is not set up',
            'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are missing on the server.',
            o.basePath + '/'
          ),
          CSP
        )
      const state = randomBytes(18).toString('base64url')
      const now = Date.now()
      states.forEach((exp, k) => exp < now && states.delete(k))
      states.set(state, now + 10 * 60_000)
      res
        .writeHead(302, {
          Location: o.drive.authorizeUrl(redirectUri(req), state),
          'Cache-Control': 'no-store',
        })
        .end()
      return
    }
    if (p === '/api/rec/drive/callback') {
      const u = new URL(req.url || '/', 'http://x')
      const state = u.searchParams.get('state') || ''
      const code = u.searchParams.get('code') || ''
      const exp = states.get(state)
      states.delete(state)
      if (!exp || exp < Date.now() || !code)
        return sendHtml(
          res,
          400,
          page(
            'Could not connect Google Drive',
            esc(u.searchParams.get('error') || 'The link expired. Try Connect again.')
          )
        )
      o.drive
        .finishConnect(code, redirectUri(req))
        .then(email => {
          recs?.pump()
          sendHtml(
            res,
            200,
            page(
              'Google Drive connected',
              `Recordings now go to the “${esc(o.drive.rootFolder)}” folder${email ? ` in ${esc(email)}’s Drive` : ''}.`,
              o.basePath + '/'
            ),
            CSP
          )
        })
        .catch((err: Error) => {
          console.error('drive connect failed', err.message)
          sendHtml(
            res,
            502,
            page('Could not connect Google Drive', esc(err.message), o.basePath + '/'),
            CSP
          )
        })
      return
    }
    sendJson(res, 404, { error: 'not found' })
  }
}
