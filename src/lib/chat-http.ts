// HTTP side of chat attachments and link cards (all need a signed-in session):
//   POST   /api/chat/upload   raw file body; headers x-file-name (URL-encoded) and x-chat-room (room id, '-' = outside rooms)
//   GET    /api/chat/file/ID  the file, for people who may read it ("?dl=1" forces a download)
//   DELETE /api/chat/file/ID  the uploader takes back a file that is not posted yet
//   GET    /api/chat/link?url=  { title } for a link-card site, or { title: null }
import { createWriteStream, createReadStream, rmSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  cleanName,
  extOf,
  isImage,
  MAX_FILE,
  readHead,
  sniff,
  typeFor,
  type FileMeta,
} from '@/lib/chatfiles'
import { sendJson } from '@/lib/http'
import type { LinkPreview } from '@/lib/linkpreview'
import type { Office } from '@/lib/office'
import type { Account } from '@/types'

const UPLOAD_WINDOW = 10 * 60 * 1000
const UPLOAD_MAX = 30 // per person per window
const LINK_WINDOW = 60 * 1000
const LINK_MAX = 40

/** Remembers hits per key and says whether one more is allowed. */
const limiter = (windowMs: number, max: number) => {
  const hits = new Map<number, number[]>()
  return (key: number): boolean => {
    const t = Date.now()
    const list = (hits.get(key) ?? []).filter(x => t - x < windowMs)
    if (list.length >= max) {
      hits.set(key, list)
      return false
    }
    list.push(t)
    hits.set(key, list)
    return true
  }
}

export const chatRoutes = (o: { office: Office; preview: LinkPreview }) => {
  const files = o.office.chatFiles
  const uploadOk = limiter(UPLOAD_WINDOW, UPLOAD_MAX)
  const linkOk = limiter(LINK_WINDOW, LINK_MAX)
  let uploading = 0 // at most a few uploads at once on this small server

  const upload = (req: IncomingMessage, res: ServerResponse, me: Account) => {
    const hdr = (k: string) => String(req.headers[k] ?? '')
    let name: string
    try {
      name = cleanName(decodeURIComponent(hdr('x-file-name')))
    } catch {
      return sendJson(res, 400, { error: 'That file name is not valid.' })
    }
    const room = hdr('x-chat-room') === '-' ? '' : hdr('x-chat-room')
    const by = o.office.uploaderIn(me.id, room, hdr('x-chat-oid'))
    if (by === null)
      return sendJson(res, 403, { error: 'Join the office first, then attach the file.' })
    const type = typeFor(name)
    if (!type)
      return sendJson(res, 415, {
        error: 'That file type is not allowed. Use PDF, Office documents, pictures or text files.',
      })
    const declared = Number(hdr('content-length'))
    if (!Number.isFinite(declared) || declared <= 0)
      return sendJson(res, 411, { error: 'The file is empty.' })
    if (declared > MAX_FILE) return sendJson(res, 413, { error: 'That file is over 25 MB.' })
    if (!uploadOk(me.id))
      return sendJson(res, 429, { error: 'Too many files, try again in a few minutes.' })
    if (uploading >= 3)
      return sendJson(res, 429, { error: 'The office is busy, try again in a moment.' })
    const full = files.roomFor(declared)
    if (full) return sendJson(res, 507, { error: full })

    const id = files.newId()
    const path = files.pathOf(id)
    const out = createWriteStream(path, { flags: 'wx', mode: 0o600 })
    let size = 0
    let failed = false
    uploading++
    const fail = (code: number, error: string) => {
      if (failed) return
      failed = true
      uploading--
      out.destroy()
      rmSync(path, { force: true })
      if (!res.headersSent) sendJson(res, code, { error })
      if (code === 413) req.destroy()
    }
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_FILE || size > declared) fail(413, 'That file is over 25 MB.')
    })
    req.on('aborted', () => fail(400, 'The upload was cut off.'))
    req.on('error', () => fail(400, 'The upload failed.'))
    req.pipe(out)
    out.on('error', () => fail(500, 'Could not save the file.'))
    out.on('finish', () => {
      if (failed) return
      uploading--
      failed = true
      if (size === 0 || size !== statSync(path).size || size !== declared) {
        rmSync(path, { force: true })
        return sendJson(res, 400, { error: 'The upload was cut off.' })
      }
      const bad = sniff(type.kind, readHead(path), extOf(name))
      if (bad) {
        rmSync(path, { force: true })
        return sendJson(res, 415, { error: bad })
      }
      const meta: FileMeta = {
        id,
        name,
        mime: type.mime,
        size,
        by,
        room,
        at: Date.now(),
        posted: false,
        members: [],
      }
      files.add(meta)
      sendJson(res, 200, { file: files.toChatFile(meta) })
    })
  }

  const download = (req: IncomingMessage, res: ServerResponse, id: string, me: Account) => {
    const meta = files.get(id)
    // The same answer for "no such file" and "not yours": nobody learns which ids exist.
    if (!meta || !o.office.canReadFile(me.id, meta))
      return sendJson(res, 404, { error: 'Not found' })
    const inline = isImage(meta.mime) && !/[?&]dl=1\b/.test(req.url ?? '')
    const ascii = meta.name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')
    const stream = createReadStream(files.pathOf(id))
    stream.on('error', () => {
      if (!res.headersSent) sendJson(res, 404, { error: 'Not found' })
      else res.destroy()
    })
    res.writeHead(200, {
      'Content-Type': meta.mime,
      'Content-Length': meta.size,
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-origin',
    })
    stream.pipe(res)
  }

  return (req: IncomingMessage, res: ServerResponse, p: string, me: Account): void => {
    if (p === '/api/chat/upload' && req.method === 'POST') return upload(req, res, me)
    const m = /^\/api\/chat\/file\/([0-9a-f]{32})$/.exec(p)
    if (m && req.method === 'GET') return download(req, res, m[1], me)
    if (m && req.method === 'DELETE') {
      const meta = files.get(m[1])
      if (!meta || meta.posted || !o.office.canReadFile(me.id, meta))
        return sendJson(res, 404, { error: 'Not found' })
      files.remove(meta.id)
      return sendJson(res, 200, { ok: true })
    }
    if (p === '/api/chat/link' && req.method === 'GET') {
      if (!linkOk(me.id)) return sendJson(res, 429, { title: null })
      const url = new URL(req.url ?? '', 'http://x').searchParams.get('url') ?? ''
      void o.preview.title(url.slice(0, 600)).then(title => sendJson(res, 200, { title }))
      return
    }
    sendJson(res, 404, { error: 'Not found' })
  }
}
