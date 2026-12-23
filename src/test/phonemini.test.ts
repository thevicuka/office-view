// The phone call can be minimized to a small floating tile. These guard the markup and the Office rules (no tooltips, no hints).
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const pub = (f: string) => readFileSync(join(import.meta.dir, '../../public', f), 'utf8')

test('the minimized call tile has an open area, mute and leave, all labelled, and no tooltips', () => {
  const html = pub('index.html')
  const tile = /<div id="phMini"[\s\S]*?<\/div>\s*<\/div>/.exec(html)?.[0] ?? ''
  expect(tile).toContain('id="phMiniOpen"')
  expect(tile).toContain('id="phMiniMic"')
  expect(tile).toContain('id="phMiniLeave"')
  expect(tile).not.toMatch(/\btitle=/)
  for (const b of tile.match(/<button[^>]*>/g) ?? []) expect(b).toContain('aria-label=')
})

test('minimize is a button in the call header, and the call screen and map step aside, not unmount', () => {
  const js = pub('app.js')
  expect(js).toMatch(/id=\\?"phMin\\?"/)
  expect(js).toContain('Minimize the call')
  const css = pub('style.css')
  expect(css).toMatch(/body\.phone\.in-call\.mini #phoneHome\s*\{\s*display:\s*flex/)
  expect(css).toMatch(/body\.phone\.mini #tiles[^{]*\{\s*display:\s*none !important/)
  /* the map keeps drawing while the call is minimized */
  expect(pub('omap.js')).toContain("!document.body.classList.contains('mini')")
})
