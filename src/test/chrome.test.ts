import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Office chrome system v1: one line toasts without emojis or em dashes,
// no recording badge, no tooltips on the top bar and dock, no native confirm dialogs.
const dir = join(import.meta.dir, '../../public')
const scripts = readdirSync(dir).filter(f => f.endsWith('.js'))
const html = readFileSync(join(dir, 'index.html'), 'utf8')

const toastTexts = () =>
  scripts.flatMap(f => {
    const src = readFileSync(join(dir, f), 'utf8')
    return [...src.matchAll(/toast\((['`])((?:\\.|(?!\1)[^\\])*)\1/g)].map(m => ({
      f,
      text: m[2] ?? '',
    }))
  })

test('finds the toast calls', () => {
  expect(toastTexts().length).toBeGreaterThan(30)
})

test('toast text has no em dashes or emojis', () => {
  const bad = toastTexts().filter(t => /—|\p{Extended_Pictographic}/u.test(t.text))
  expect(bad).toEqual([])
})

test('toasts carry at most two actions', () => {
  const bad = toastTexts().filter(
    t =>
      (t.text.match(/<button/g) ?? []).length > 2 ||
      (t.text.match(/\['[^']+', '/g) ?? []).length > 2
  )
  expect(bad).toEqual([])
})

test('the recording badge and native confirm are gone', () => {
  expect(html).not.toContain('recBadge')
  for (const f of scripts) expect(readFileSync(join(dir, f), 'utf8')).not.toMatch(/[^.\w]confirm\(/)
})

test('top bar and dock controls have no tooltips', () => {
  const part = (id: string, end: string) =>
    html.slice(html.indexOf(id), html.indexOf(end, html.indexOf(id)))
  expect(part('<header id="topbar">', '</header>')).not.toMatch(/\stitle=/)
  expect(part('<div id="dock">', '<div id="popPresence"')).not.toMatch(/\stitle=/)
})

test('mic menu has a Noise reduction switch with no tooltip or hint text', () => {
  const pop = html.slice(html.indexOf('<div id="popMic"'), html.indexOf('<div id="popCam"'))
  expect(pop).toMatch(/<button[^>]*id="micDn"[^>]*role="switch"/)
  expect(pop).not.toMatch(/\stitle=/)
  expect(pop).toContain('Noise reduction')
  const app = readFileSync(join(dir, 'app.js'), 'utf8')
  expect(app).toContain("store.get('vo-denoise', '1')")
  // vendored locally, never from a CDN
  expect(app).toContain("'denoise/rnnoise-worklet.js'")
  expect(app).not.toMatch(/https?:\/\/[^'"`\s]*(jsdelivr|unpkg|cdnjs)/)
})
