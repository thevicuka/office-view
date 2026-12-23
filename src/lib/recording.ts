// Meeting recording. One browser in the call (the recorder) draws every video tile plus the mixed
// audio into a MediaRecorder and posts a piece every 5 s; this module appends the pieces to a file
// in DATA_DIR/recordings and, once the recording stops, uploads it to Google Drive (resumable) and
// posts the link in the room chat. No media server, no extra cost.
//
// Nothing is lost when people come and go:
// - the recorder leaves the room or closes the tab: the recording stops, and the file is closed,
//   kept and uploaded;
// - the recorder's browser crashes: what reached the server (all but the last few seconds) is kept;
// - the server restarts mid-recording: the file and its notes are on disk, and the next start
//   uploads them;
// - Drive is not connected yet, or Google is down: files wait on disk and go up later.
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statfsSync,
  statSync,
} from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import type { Drive } from '@/lib/drive'
import { readJson, writeJsonAtomic } from '@/lib/store'
import { addWebmDuration } from '@/lib/webm'

/** One recording, at most this long (then it stops by itself and is saved). */
export const MAX_MS = 2 * 60 * 60 * 1000
/** One file, at most this big. About 2.5 hours at the bit rate the page records with. */
export const MAX_BYTES = 1200 * 1024 * 1024
/** Free disk the server keeps for everything else; below it a new recording is refused. */
export const MIN_FREE = 1500 * 1024 * 1024
/** One piece from the browser, at most (5 s at ~1 Mbps is about 0.7 MB). */
export const MAX_CHUNK = 16 * 1024 * 1024
/** After a stop, how long the last pieces may still arrive before the file is closed. */
export const GRACE_MS = 20_000

type PartState = 'recording' | 'closing' | 'pending' | 'uploading' | 'done'

export interface PartMeta {
  id: string
  session: string
  room: string
  roomName: string
  partNo: number
  startedAt: number
  endedAt?: number
  names: string[]
  mime: string
  state: PartState
  bytes: number
  seq: number
  upload?: string
  url?: string
  name?: string
  tries?: number
  error?: string
  /** The duration was written into the file (WebM from browsers has none). */
  timed?: boolean
}

export interface Person {
  id: number
  name: string
}

export interface Hooks {
  /** Tells one browser something. */
  sendTo: (id: number, msg: Record<string, unknown>) => void
  /** Tells everyone which rooms are being recorded right now. */
  announce: (rooms: Record<string, { by: string; at: number }>) => void
  /** A line in the room chat from the office itself, saved with the room's messages. */
  postChat: (room: string, text: string, link?: string) => void
  /** Who is in a room now, in the order they should take over. */
  peopleIn: (room: string) => Person[]
}

interface Session {
  id: string
  room: string
  roomName: string
  startedAt: number
  startedBy: string
  recorder: number
  key: string
  part: PartMeta
  partNo: number
  names: Set<string>
  limit: ReturnType<typeof setTimeout>
}

const two = (n: number) => String(n).padStart(2, '0')
/** "2026-12-19" and "09.05" in UTC, so everyone reads the same time whatever their zone. */
export const stamp = (at: number) => {
  const d = new Date(at)
  return {
    date: `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`,
    time: `${two(d.getUTCHours())}.${two(d.getUTCMinutes())}`,
  }
}
const clean = (s: string) =>
  s
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
/** Room, date, time and who took part: "Conference room 2026-12-19 09.05 UTC - Anna, Ben.webm". */
export const fileName = (
  p: Pick<PartMeta, 'roomName' | 'startedAt' | 'names' | 'partNo' | 'mime'>
) => {
  const { date, time } = stamp(p.startedAt)
  let who = p.names.map(clean).filter(Boolean).join(', ')
  if (who.length > 120) who = who.slice(0, 117).replace(/,?\s*\S*$/, '') + ' and others'
  const ext = p.mime.includes('mp4') ? 'mp4' : 'webm'
  return `${clean(p.roomName)} ${date} ${time} UTC${who ? ' - ' + who : ''}${p.partNo > 1 ? ` (part ${p.partNo})` : ''}.${ext}`
}
const MIMES = ['video/webm', 'video/mp4']
const cleanMime = (m: unknown) => {
  const s = String(m || '').toLowerCase()
  return MIMES.find(x => s.startsWith(x)) || 'video/webm'
}
const minutes = (ms: number) => {
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} seconds`
  const m = Math.round(ms / 60000)
  return m === 1 ? '1 minute' : `${m} minutes`
}

export type Recordings = ReturnType<typeof createRecordings>

export const createRecordings = (
  dataDir: string,
  drive: Drive,
  hooks: Hooks,
  opts: { freeBytes?: () => number; retryMs?: number[] } = {}
) => {
  const DIR = join(dataDir, 'recordings')
  mkdirSync(DIR, { recursive: true, mode: 0o700 })
  const metaFile = (id: string) => join(DIR, `${id}.json`)
  const dataFile = (id: string) => join(DIR, `${id}.media`)
  const saveMeta = (p: PartMeta) => writeJsonAtomic(metaFile(p.id), p)
  const freeBytes =
    opts.freeBytes ||
    (() => {
      try {
        const s = statfsSync(DIR)
        return s.bavail * s.bsize
      } catch {
        return Number.MAX_SAFE_INTEGER
      }
    })
  const retryMs = opts.retryMs || [30_000, 120_000, 600_000, 1_800_000]

  const sessions = new Map<string, Session>() // by room
  const parts = new Map<string, PartMeta>() // every part not yet uploaded, by id
  const keys = new Map<string, string>() // part id -> upload key, only while it records or closes
  const grace = new Map<string, ReturnType<typeof setTimeout>>()

  const state = () =>
    Object.fromEntries(
      [...sessions].map(([room, s]) => [room, { by: s.startedBy, at: s.startedAt }])
    )
  const announce = () => hooks.announce(state())

  const newPart = (
    s: Pick<Session, 'id' | 'room' | 'roomName'>,
    partNo: number,
    names: string[]
  ): PartMeta => {
    const p: PartMeta = {
      id: `${Date.now().toString(36)}-${randomBytes(6).toString('hex')}`,
      session: s.id,
      room: s.room,
      roomName: s.roomName,
      partNo,
      startedAt: Date.now(),
      names,
      mime: 'video/webm',
      state: 'recording',
      bytes: 0,
      seq: 0,
    }
    parts.set(p.id, p)
    saveMeta(p)
    return p
  }

  /** Hands the camera to one browser: it starts recording and posts pieces with this key. */
  const engage = (s: Session, recorder: number) => {
    s.recorder = recorder
    s.key = randomBytes(24).toString('base64url')
    keys.set(s.part.id, s.key)
    hooks.sendTo(recorder, {
      t: 'recgo',
      room: s.room,
      part: s.part.id,
      key: s.key,
      at: s.startedAt,
    })
  }

  /** Stops one part: its recorder sends what it still holds, then the file is closed and queued. */
  const closePart = (p: PartMeta, recorder: number | null) => {
    if (p.state !== 'recording') return
    p.state = 'closing'
    p.endedAt = Date.now()
    saveMeta(p)
    if (recorder !== null) hooks.sendTo(recorder, { t: 'recend', part: p.id })
    grace.set(
      p.id,
      setTimeout(() => finish(p), GRACE_MS)
    )
  }

  /** The file is complete: nothing more is accepted for it, and it goes in the upload queue. */
  const finish = (p: PartMeta) => {
    if (p.state !== 'closing' && p.state !== 'recording') return
    clearTimeout(grace.get(p.id))
    grace.delete(p.id)
    keys.delete(p.id)
    p.endedAt = p.endedAt || Date.now()
    if (!p.bytes) {
      // nothing reached the server (stopped straight away): no empty file in Drive
      parts.delete(p.id)
      rmSync(metaFile(p.id), { force: true })
      rmSync(dataFile(p.id), { force: true })
      return
    }
    p.state = 'pending'
    p.name = fileName(p)
    saveMeta(p)
    pump()
  }

  const start = (
    room: string,
    roomName: string,
    by: Person
  ): { ok: true } | { ok: false; reason: string } => {
    if (sessions.has(room)) return { ok: false, reason: 'This call is already being recorded' }
    if (freeBytes() < MIN_FREE)
      return { ok: false, reason: 'The office server is low on space, so recording is off for now' }
    const people = hooks.peopleIn(room)
    const id = randomBytes(8).toString('hex')
    const base = { id, room, roomName }
    const s: Session = {
      ...base,
      startedAt: Date.now(),
      startedBy: by.name,
      recorder: by.id,
      key: '',
      partNo: 1,
      names: new Set([by.name, ...people.map(p => p.name)]),
      part: newPart(base, 1, []),
      limit: setTimeout(
        () => stop(room, null, `it reached the ${MAX_MS / 3600000} hour limit`),
        MAX_MS
      ),
    }
    s.limit.unref?.()
    s.part.names = [...s.names]
    s.part.startedAt = s.startedAt
    saveMeta(s.part)
    sessions.set(room, s)
    engage(s, by.id)
    hooks.postChat(
      room,
      `● Recording started by ${by.name}. Everyone in this call is being recorded. ` +
        (drive.connected()
          ? 'It is saved to Google Drive when it stops.'
          : 'It is kept on the office server until an admin connects Google Drive.')
    )
    announce()
    return { ok: true }
  }

  /** `by` null: stopped by the office (limit, everyone left). */
  const stop = (room: string, by: Person | null, why?: string) => {
    const s = sessions.get(room)
    if (!s) return false
    sessions.delete(room)
    clearTimeout(s.limit)
    closePart(s.part, s.recorder)
    const took = minutes(Date.now() - s.startedAt)
    hooks.postChat(
      room,
      `■ Recording stopped${by ? ` by ${by.name}` : why ? ` because ${why}` : ''} after ${took}. ` +
        (drive.connected()
          ? 'Uploading to Google Drive…'
          : 'It is kept on the office server until an admin connects Google Drive.')
    )
    announce()
    return true
  }

  /** Someone came into the room: they are named in the file. */
  const entered = (room: string | null, p: Person) => {
    const s = room === null ? undefined : sessions.get(room)
    if (!s) return false
    s.names.add(p.name)
    s.part.names = [...s.names]
    saveMeta(s.part)
    return true
  }

  /**
   * Someone left the room or the office. If they were recording, the recording stops and their
   * file is closed, kept and uploaded (no hand-off to someone else).
   */
  const left = (room: string | null, who: Person, gone: boolean) => {
    const s = room === null ? undefined : sessions.get(room)
    if (!s || s.recorder !== who.id) return
    if (gone) s.recorder = -1 // the tab is closed: nobody to tell, the grace period collects the last piece
    stop(s.room, null, `${who.name} left the call`)
  }

  /** A recorder's browser could not record (no permission, unsupported): stop cleanly. */
  const failed = (room: string | null, who: Person) => {
    const s = room === null ? undefined : sessions.get(room)
    if (!s || s.recorder !== who.id) return
    stop(s.room, null, `${who.name}’s browser could not record`)
  }

  type ChunkResult = { code: number; body: Record<string, unknown> }
  /** One piece from the recorder's browser, in order. A repeat of a piece already kept is fine. */
  const chunk = (o: {
    part: string
    key: string
    seq: number
    final: boolean
    mime: string
    body: Buffer
  }): ChunkResult => {
    const p = parts.get(o.part)
    const key = keys.get(o.part)
    if (!p || !key || key !== o.key) return { code: 403, body: { error: 'not recording' } }
    if (!Number.isInteger(o.seq) || o.seq < 0) return { code: 400, body: { error: 'bad seq' } }
    if (o.seq < p.seq) return { code: 200, body: { ok: true, next: p.seq } } // a retry of a piece we kept
    if (o.seq > p.seq) return { code: 409, body: { error: 'out of order', next: p.seq } }
    if (o.body.length) {
      if (p.seq === 0) p.mime = cleanMime(o.mime)
      appendFileSync(dataFile(p.id), o.body)
      p.bytes += o.body.length
    }
    p.seq++
    saveMeta(p)
    if (o.final) finish(p)
    else if (p.bytes > MAX_BYTES && p.state === 'recording') {
      const s = sessions.get(p.room)
      if (s && s.part === p) stop(p.room, null, 'the file reached its size limit')
    }
    return { code: 200, body: { ok: true, next: p.seq } }
  }

  // ---- upload queue: one file at a time, oldest first ---------------------------------------
  let busy = false
  let wake: ReturnType<typeof setTimeout> | undefined
  const pump = () => {
    if (busy) return
    if (!drive.connected()) return // waits for an admin to connect Drive; connect() calls pump
    const next = [...parts.values()]
      .filter(p => p.state === 'pending')
      .sort((a, b) => a.startedAt - b.startedAt)[0]
    if (!next) return
    busy = true
    next.state = 'uploading'
    saveMeta(next)
    const timed =
      next.timed || !next.mime.includes('webm')
        ? Promise.resolve()
        : addWebmDuration(
            dataFile(next.id),
            Math.max(1000, (next.endedAt || Date.now()) - next.startedAt)
          )
            .catch(err => console.error(`recording ${next.id}: could not add the duration`, err))
            .then(() => {
              next.timed = true
              next.upload = undefined // the bytes changed: a session from before must not be resumed
              saveMeta(next)
            })
    timed
      .then(() =>
        drive.upload(dataFile(next.id), {
          name: next.name || fileName(next),
          mimeType: next.mime,
          parts: [clean(next.roomName), stamp(next.startedAt).date],
          session: next.upload,
          onSession: u => {
            next.upload = u
            saveMeta(next)
          },
        })
      )
      .then(done => {
        next.state = 'done'
        next.url = done.url
        next.error = undefined
        saveMeta(next)
        rmSync(dataFile(next.id), { force: true })
        parts.delete(next.id)
        hooks.postChat(next.room, `Recording saved to Google Drive: ${next.name}`, done.url)
      })
      .catch((err: Error & { expired?: boolean }) => {
        next.state = 'pending'
        if (err.expired) next.upload = undefined
        next.tries = (next.tries || 0) + 1
        next.error = err.message
        saveMeta(next)
        console.error(`recording ${next.id} upload failed (try ${next.tries}):`, err.message)
        clearTimeout(wake)
        wake = setTimeout(pump, retryMs[Math.min(next.tries - 1, retryMs.length - 1)])
        wake.unref?.()
      })
      .finally(() => {
        busy = false
        if ([...parts.values()].some(p => p.state === 'pending' && !p.tries)) pump()
      })
  }

  // ---- after a restart: files that were recording, closing or uploading are finished and queued
  for (const f of existsSync(DIR) ? readdirSync(DIR) : []) {
    if (!f.endsWith('.json')) continue
    const p = readJson<PartMeta | null>(join(DIR, f), null)
    if (!p || !p.id || p.state === 'done') continue
    const media = dataFile(p.id)
    p.bytes = existsSync(media) ? statSync(media).size : 0
    if (!p.bytes) {
      rmSync(join(DIR, f), { force: true })
      continue
    }
    const interrupted = p.state === 'recording' || p.state === 'closing'
    p.state = 'pending'
    p.endedAt = p.endedAt || Date.now()
    p.name = p.name || fileName(p)
    p.tries = 0
    parts.set(p.id, p)
    saveMeta(p)
    if (interrupted)
      hooks.postChat(
        p.room,
        `■ The recording stopped because the office restarted. What was recorded is kept and goes to Google Drive now.`
      )
  }
  setTimeout(pump, 0)

  return {
    start,
    stop,
    entered,
    left,
    failed,
    chunk,
    state,
    recording: (room: string | null) => (room === null ? undefined : sessions.get(room)),
    /** After an admin connects Drive: send what has been waiting. */
    pump,
    /** For the admin status line. */
    waiting: () =>
      [...parts.values()].filter(p => p.state === 'pending' || p.state === 'uploading').length,
    /** Shutdown: close every open part so the next start uploads it. */
    flush: () => {
      parts.forEach(p => {
        if (p.state === 'recording' || p.state === 'closing') saveMeta(p)
      })
    },
  }
}
