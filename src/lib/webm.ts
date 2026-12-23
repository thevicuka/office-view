// Browsers' MediaRecorder writes WebM without a duration (it is streamed and never rewound), so
// players cannot show the length or seek well. Before upload we write the Duration element into the
// Segment's Info block. Only the first few KB change; the rest of the file is copied as it is.
import {
  createReadStream,
  createWriteStream,
  openSync,
  readSync,
  closeSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { pipeline } from 'node:stream/promises'

const SEGMENT = 0x18538067
const INFO = 0x1549a966
const DURATION = 0x4489
const TIMECODE_SCALE = 0x2ad7b1

/** EBML variable-length integer at `at`: its value, its length, and whether it means "unknown". */
const vint = (b: Buffer, at: number) => {
  const first = b[at]
  let len = 1
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++
  if (len > 8) throw new Error('bad vint')
  let v = first & (0xff >> len)
  let allOnes = v === 0xff >> len
  for (let i = 1; i < len; i++) {
    v = v * 256 + b[at + i]
    if (b[at + i] !== 0xff) allOnes = false
  }
  return { value: v, len, unknown: allOnes }
}
/** Element id (kept with its marker bits, as ids are written). */
const id = (b: Buffer, at: number) => {
  const first = b[at]
  let len = 1
  while (len <= 4 && !(first & (0x80 >> (len - 1)))) len++
  let v = 0
  for (let i = 0; i < len; i++) v = v * 256 + b[at + i]
  return { value: v, len }
}
const size8 = (n: number) => {
  const out = Buffer.alloc(8)
  out[0] = 0x01
  out.writeUIntBE(n, 2, 6)
  return out
}

/** Where the bytes go, or null when the file is not WebM, already has a duration, or is odd. */
export const planDuration = (
  head: Buffer,
  ms: number
): { at: number; cut: number; insert: Buffer } | null => {
  try {
    let p = 0
    const ebml = id(head, p)
    if (ebml.value !== 0x1a45dfa3) return null
    p += ebml.len
    const es = vint(head, p)
    p += es.len + es.value
    const seg = id(head, p)
    if (seg.value !== SEGMENT) return null
    p += seg.len
    const ss = vint(head, p)
    if (!ss.unknown) return null // a finished file with a known size: leave it alone
    p += ss.len
    while (p < head.length - 12) {
      const e = id(head, p)
      const s = vint(head, p + e.len)
      const body = p + e.len + s.len
      if (e.value === INFO) {
        let scale = 1_000_000
        for (let q = body; q < body + s.value;) {
          const ce = id(head, q)
          const cs = vint(head, q + ce.len)
          const cb = q + ce.len + cs.len
          if (ce.value === DURATION) return null
          if (ce.value === TIMECODE_SCALE) scale = head.readUIntBE(cb, cs.value)
          q = cb + cs.value
        }
        const dur = Buffer.alloc(11)
        dur.writeUInt16BE(DURATION, 0)
        dur[2] = 0x88
        dur.writeDoubleBE((ms * 1_000_000) / scale, 3)
        const infoBody = head.subarray(body, body + s.value)
        const idBytes = head.subarray(p, p + e.len)
        return {
          at: p,
          cut: body + s.value,
          insert: Buffer.concat([idBytes, size8(s.value + dur.length), infoBody, dur]),
        }
      }
      if (s.unknown) return null
      p = body + s.value
    }
    return null
  } catch {
    return null
  }
}

/** Rewrites `file` with its duration. Returns false (file untouched) when it cannot. */
export const addWebmDuration = async (file: string, ms: number): Promise<boolean> => {
  const fd = openSync(file, 'r')
  const head = Buffer.alloc(64 * 1024)
  const n = readSync(fd, head, 0, head.length, 0)
  closeSync(fd)
  const plan = planDuration(head.subarray(0, n), ms)
  if (!plan) return false
  const tmp = `${file}.dur.tmp`
  try {
    const out = createWriteStream(tmp)
    out.write(head.subarray(0, plan.at))
    out.write(plan.insert)
    await pipeline(createReadStream(file, { start: plan.cut }), out)
    renameSync(tmp, file)
    return true
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
}
