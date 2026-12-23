// Browsers record WebM with no duration; the office writes it in before upload so Drive's player
// shows the length. The fixture is the first 60 KB of a real Chrome MediaRecorder file (fake camera).
import { expect, test } from 'bun:test'
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addWebmDuration, planDuration } from '@/lib/webm'

const fixture = join(import.meta.dir, 'fixtures/chrome-recording-head.webm')

test('writes the duration into a Chrome recording once, and keeps every other byte', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'webm-'))
  const f = join(dir, 'a.webm')
  copyFileSync(fixture, f)
  const before = readFileSync(f)
  expect(planDuration(before, 1)).not.toBeNull() // Chrome leaves it out
  expect(await addWebmDuration(f, 61_500)).toBe(true)
  const after = readFileSync(f)
  expect(after.length).toBe(before.length + 11 + 7) // the Duration element, and the Info size now in 8 bytes
  expect(planDuration(after, 1)).toBeNull() // now it has one: a second pass changes nothing
  expect(await addWebmDuration(f, 99)).toBe(false)
  const at = after.indexOf(Buffer.from([0x44, 0x89, 0x88]))
  expect(after.readDoubleBE(at + 3)).toBe(61_500) // milliseconds at the default 1 ms timecode scale
  expect(
    after.subarray(after.length - 50_000).equals(before.subarray(before.length - 50_000))
  ).toBe(true)
})

test('anything that is not a streamed WebM is left alone', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'webm-'))
  const f = join(dir, 'x.mp4')
  writeFileSync(f, Buffer.from('....ftypisom not a webm at all'))
  expect(await addWebmDuration(f, 1000)).toBe(false)
  expect(readFileSync(f, 'utf8')).toContain('ftypisom')
  expect(planDuration(Buffer.alloc(0), 1)).toBeNull()
})
