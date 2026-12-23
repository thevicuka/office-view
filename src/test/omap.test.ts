// The phone Office map (public/omap.js): static checks that the page wires it up and that the drawn area covers the
// whole plan. The behaviour itself (pinch, taps, live positions) is proven in a browser with a phone-sized window.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { OfficeMap } from '@/types'

const pub = (f: string) => readFileSync(join(import.meta.dir, '../../public', f), 'utf8')
type Desk = { t: string; rect?: [number, number, number, number] }
const map = JSON.parse(
  readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')
) as OfficeMap & {
  plan: { w: number }
  objects: Desk[]
}

test('the phone home page has an Office map section and loads omap.js before app.js', () => {
  const html = pub('index.html')
  expect(html).toContain('id="phMap"')
  expect(html).toContain('id="phMapCv"')
  expect(html.indexOf('src="omap.js"')).toBeGreaterThan(0)
  expect(html.indexOf('src="omap.js"')).toBeLessThan(html.indexOf('src="app.js"'))
  expect(html.indexOf('<h2>Meetings</h2>')).toBeLessThan(html.indexOf('<h2>Office map</h2>'))
  expect(html.indexOf('<h2>Office map</h2>')).toBeLessThan(html.indexOf('<h2>Office</h2>'))
})

test('the map view covers every room, door and desk of the plan', () => {
  const m = pub('omap.js').match(/const VX = (\d+),\s*VY = (\d+),\s*VW = P\.w,\s*VH = (\d+)/)
  expect(m).not.toBeNull()
  const [vx, vy, vh] = [Number(m![1]), Number(m![2]), Number(m![3])]
  const vw = map.plan.w
  const inside = (x: number, y: number) => x >= vx && x <= vx + vw && y >= vy && y <= vy + vh
  for (const r of map.rooms)
    for (const [a, b, c, d] of r.px ?? []) {
      expect(inside(a, b)).toBe(true)
      expect(inside(c, d)).toBe(true)
    }
  for (const o of map.objects)
    if (o.t === 'desk' && o.rect) {
      const [a, b, w, h] = o.rect
      expect(inside(a, b) && inside(a + w, b + h)).toBe(true)
    }
})

test('the map never names people on its own and gives no instructions', () => {
  const src = pub('omap.js').replace(/\/\*[\s\S]*?\*\//g, '')
  expect(src).not.toContain('fillText(q.name')
  expect(src).not.toMatch(/pinch to|tap to|swipe to|double-tap to/i)
})

test('the map shows me: everyone is drawn, mine on top with a You tag, and my own card has no Wave or Go', () => {
  const app = pub('app.js')
  const om = pub('omap.js')
  // the people list is no longer filtered by my id, and the map is told which one is me
  expect(app).toMatch(/const mapPeople = \(\) => \[\s*\.\.\.players\.values\(\),?\s*\]/)
  expect(app).toContain('me: () => myId')
  // my own card: no Wave, Go, Join or Knock
  const start = app.search(/if \(q\.id === myId\)\s*return \{\s*key:/)
  expect(start).toBeGreaterThan(0)
  const own = app.slice(start)
  const ownCard = own.slice(0, own.indexOf('const act'))
  expect(ownCard).toContain('(you)')
  expect(ownCard).not.toMatch(/data-wave|data-go|data-join|data-knock/)
  // drawn last (on top), tagged, found first on a tap, and brought into view when off-screen
  expect(om).toContain("fillText('You'")
  expect(om).toContain('isMe(a.q.id) - isMe(b.q.id)')
  expect(om).toContain('isMe(b.q.id) - isMe(a.q.id)')
  expect(app).toContain('officeMap.reveal()')
})
