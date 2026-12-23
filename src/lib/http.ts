// Small helpers shared by the sign-in page and the API.
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http'

const BODY_LIMIT = 4096

/** Reads a small request body; null when it is too large or the connection drops. */
export const readBody = (req: IncomingMessage): Promise<string | null> =>
  new Promise(resolve => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size <= BODY_LIMIT) chunks.push(c)
    })
    req.on('end', () => resolve(size > BODY_LIMIT ? null : Buffer.concat(chunks).toString('utf8')))
    req.on('error', () => resolve(null))
    req.on('close', () => resolve(null))
  })

/**
 * True when a browser sent this request from another site, so writes and the WebSocket can refuse it.
 * Modern browsers say so in Sec-Fetch-Site. Older ones only send Origin: then its host must be this
 * server's Host. No Origin at all is a non-browser client (curl, a test), which cannot carry a victim's cookie.
 */
export const isCrossSite = (req: IncomingMessage): boolean => {
  const site = req.headers['sec-fetch-site']
  if (site) return site === 'cross-site'
  const origin = req.headers.origin
  if (!origin) return false
  if (origin === 'null') return true
  try {
    return new URL(origin).host.toLowerCase() !== String(req.headers.host || '').toLowerCase()
  } catch {
    return true
  }
}

export const sendJson = (res: ServerResponse, code: number, body: unknown): void => {
  res
    .writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    .end(JSON.stringify(body))
}

export const sendHtml = (
  res: ServerResponse,
  code: number,
  body: string,
  extra: OutgoingHttpHeaders = {}
): void => {
  res
    .writeHead(code, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'none'; img-src 'self'; style-src 'self'; script-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      ...extra,
    })
    .end(body)
}

/** Runs an async handler; a thrown error becomes a 500 instead of an unhandled rejection. */
export const run = (res: ServerResponse, work: Promise<void>): void => {
  work.catch(e => {
    console.error('request failed:', e instanceof Error ? e.message : e)
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' })
    res.end('Something went wrong')
  })
}
