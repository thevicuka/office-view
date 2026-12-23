// Files shared in Office chats. Bytes live on this server's disk (DATA_DIR/chat-files/<id>), the facts about each
// file in DATA_DIR/chat-files/index.json. A file belongs to the room it was uploaded in; who may read it is decided
// by the Office (members at the time it was posted, plus anyone standing in that private room later).
import { randomBytes } from 'node:crypto'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  rmSync,
  statfsSync,
  statSync,
} from 'node:fs'
import { join } from 'node:path'
import { jsonFile, readJson } from '@/lib/store'

export const MAX_FILE = 25 * 1024 * 1024
/** Everything shared in chats together; uploads are refused past it (the Office box has a small shared disk). */
export const MAX_TOTAL = 1024 * 1024 * 1024
/** Uploads are also refused when the disk itself has less than this left. */
export const MIN_FREE = 1536 * 1024 * 1024
export const MAX_FILES_PER_MESSAGE = 5
const UNPOSTED_KEEP = 60 * 60 * 1000
const POSTED_KEEP = 24 * 60 * 60 * 1000

export interface FileMeta {
  id: string
  name: string
  mime: string
  size: number
  /** Uploader (public id). */
  by: string
  /** Room it was uploaded in ('' outside every room). */
  room: string
  at: number
  /** Set when a chat message carries it. Until then only the uploader can read it. */
  posted: boolean
  /** Public ids of everyone in the room when it was posted. */
  members: string[]
}

/** What the page needs to draw an attachment. */
export interface ChatFile {
  id: string
  name: string
  mime: string
  size: number
}

type Kind = 'image' | 'pdf' | 'ooxml' | 'ole' | 'odf' | 'rtf' | 'text'
// Allowed types, by extension. The type a file is served as comes from here, never from what the sender claimed.
// No SVG (scripts), HTML, archives or programs.
const TYPES: Record<string, { mime: string; kind: Kind }> = {
  png: { mime: 'image/png', kind: 'image' },
  jpg: { mime: 'image/jpeg', kind: 'image' },
  jpeg: { mime: 'image/jpeg', kind: 'image' },
  gif: { mime: 'image/gif', kind: 'image' },
  webp: { mime: 'image/webp', kind: 'image' },
  pdf: { mime: 'application/pdf', kind: 'pdf' },
  docx: {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    kind: 'ooxml',
  },
  xlsx: {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    kind: 'ooxml',
  },
  pptx: {
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    kind: 'ooxml',
  },
  doc: { mime: 'application/msword', kind: 'ole' },
  xls: { mime: 'application/vnd.ms-excel', kind: 'ole' },
  ppt: { mime: 'application/vnd.ms-powerpoint', kind: 'ole' },
  odt: { mime: 'application/vnd.oasis.opendocument.text', kind: 'odf' },
  ods: { mime: 'application/vnd.oasis.opendocument.spreadsheet', kind: 'odf' },
  odp: { mime: 'application/vnd.oasis.opendocument.presentation', kind: 'odf' },
  rtf: { mime: 'application/rtf', kind: 'rtf' },
  txt: { mime: 'text/plain; charset=utf-8', kind: 'text' },
  md: { mime: 'text/plain; charset=utf-8', kind: 'text' },
  csv: { mime: 'text/csv; charset=utf-8', kind: 'text' },
  tsv: { mime: 'text/plain; charset=utf-8', kind: 'text' },
  log: { mime: 'text/plain; charset=utf-8', kind: 'text' },
  json: { mime: 'application/json; charset=utf-8', kind: 'text' },
}

export const extOf = (name: string): string => {
  const i = name.lastIndexOf('.')
  return i < 0 ? '' : name.slice(i + 1).toLowerCase()
}

/** A name that is safe to keep and to put in a header: no path, no control characters, at most 120 characters. */
export const cleanName = (raw: unknown): string => {
  const base =
    String(raw ?? '')
      .split(/[\\/]/)
      .pop() ?? ''
  // eslint-disable-next-line no-control-regex
  const s = base.replace(/[\u0000-\u001f\u007f"<>:|?*]/g, '').trim()
  const out = s.length > 120 ? s.slice(0, 100 - extOf(s).length) + '.' + extOf(s) : s
  return out.replace(/^\.+/, '') || 'file'
}

export const typeFor = (name: string): { mime: string; kind: Kind } | null =>
  TYPES[extOf(name)] ?? null
export const isImage = (mime: string): boolean => mime.startsWith('image/')

/** Checks the first bytes against what the extension promises. Returns null when fine, else a short reason. */
export const sniff = (kind: Kind, head: Buffer, ext: string): string | null => {
  const starts = (...bytes: number[]) => bytes.every((b, i) => head[i] === b)
  switch (kind) {
    case 'image':
      if (ext === 'png') return starts(0x89, 0x50, 0x4e, 0x47) ? null : 'That is not a PNG picture.'
      if (ext === 'gif') return starts(0x47, 0x49, 0x46, 0x38) ? null : 'That is not a GIF picture.'
      if (ext === 'webp')
        return head.subarray(0, 4).toString('latin1') === 'RIFF' &&
          head.subarray(8, 12).toString('latin1') === 'WEBP'
          ? null
          : 'That is not a WebP picture.'
      return starts(0xff, 0xd8, 0xff) ? null : 'That is not a JPEG picture.'
    case 'pdf':
      return head.subarray(0, 1024).toString('latin1').includes('%PDF-')
        ? null
        : 'That is not a PDF.'
    case 'ooxml':
    case 'odf':
      return starts(0x50, 0x4b, 0x03, 0x04) ? null : 'That is not a valid document.'
    case 'ole':
      return starts(0xd0, 0xcf, 0x11, 0xe0) ? null : 'That is not a valid document.'
    case 'rtf':
      return head.subarray(0, 5).toString('latin1') === '{\\rtf'
        ? null
        : 'That is not a valid document.'
    case 'text':
      return head.includes(0) ? 'That is not a text file.' : null
  }
}

/** Reads the first `n` bytes of a file on disk. */
export const readHead = (path: string, n = 4096): Buffer => {
  const fd = openSync(path, 'r')
  try {
    const buf = Buffer.alloc(n)
    const got = readSync(fd, buf, 0, n, 0)
    return buf.subarray(0, got)
  } finally {
    closeSync(fd)
  }
}

export const createChatFiles = (dataDir: string, opts: { now?: () => number } = {}) => {
  const now = opts.now ?? Date.now
  const dir = join(dataDir, 'chat-files')
  mkdirSync(dir, { recursive: true })
  const INDEX = join(dir, 'index.json')
  const metas = new Map<string, FileMeta>(
    Object.entries(readJson<Record<string, FileMeta>>(INDEX, {}))
  )
  const file = jsonFile(INDEX, () => Object.fromEntries(metas), 300)
  const pathOf = (id: string) => join(dir, id)
  const validId = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{32}$/.test(id)

  const total = () => [...metas.values()].reduce((n, m) => n + m.size, 0)
  /** null when an upload of `size` bytes fits, else why not. */
  const roomFor = (size: number): string | null => {
    if (total() + size > MAX_TOTAL) return 'The office file storage is full.'
    try {
      const s = statfsSync(dir)
      if (Number(s.bavail) * Number(s.bsize) - size < MIN_FREE)
        return 'The office server is low on disk space.'
    } catch {
      // no disk numbers on this platform: the total cap above still applies
    }
    return null
  }

  return {
    dir,
    newId: () => randomBytes(16).toString('hex'),
    pathOf,
    validId,
    get: (id: unknown): FileMeta | undefined => (validId(id) ? metas.get(id) : undefined),
    roomFor,
    total,
    /** Adds an uploaded file (already at pathOf(meta.id)). */
    add: (meta: FileMeta) => {
      metas.set(meta.id, meta)
      file.save()
    },
    /** A chat message carries these files now: they are readable by `members` (and by the room, when it is private). */
    post: (ids: string[], members: string[]) => {
      for (const id of ids) {
        const m = metas.get(id)
        if (!m) continue
        m.posted = true
        m.members = members
      }
      file.save()
    },
    /** Every file uploaded in that room, posted or not. */
    idsInRoom: (room: string): string[] =>
      [...metas.values()].filter(m => m.room === room).map(m => m.id),
    remove: (id: string) => {
      metas.delete(id)
      rmSync(pathOf(id), { force: true })
      file.save()
    },
    /** Drops files nobody can reach any more: never posted (an hour), or whose message is gone (a day). */
    sweep: (referenced: ReadonlySet<string>) => {
      const t = now()
      for (const m of [...metas.values()]) {
        const age = t - m.at
        const stale = m.posted ? !referenced.has(m.id) && age > POSTED_KEEP : age > UNPOSTED_KEEP
        if (stale || !existsSync(pathOf(m.id))) {
          metas.delete(m.id)
          rmSync(pathOf(m.id), { force: true })
        }
      }
      // leftovers from uploads that never finished
      for (const name of readdirSync(dir)) {
        if (name === 'index.json' || metas.has(name)) continue
        try {
          if (t - statSync(join(dir, name)).mtimeMs > UNPOSTED_KEEP)
            rmSync(join(dir, name), { force: true })
        } catch {
          // gone already
        }
      }
      file.save()
    },
    flush: () => file.flush(),
    toChatFile: (m: FileMeta): ChatFile => ({ id: m.id, name: m.name, mime: m.mime, size: m.size }),
  }
}

export type ChatFiles = ReturnType<typeof createChatFiles>
