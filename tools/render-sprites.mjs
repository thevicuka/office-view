// Renders plan/objects.json (every raised piece of furniture from floor plan v4) into one sprite sheet at 2x:
// public/plan/sprites.png (then: cwebp -q 90 -alpha_q 100 -m 6 to sprites.webp, and delete the png) + public/plan/sprites.json ({ k: depth key, x, y, w, h: plan px; sx, sy: sheet px }).
// The page draws these over the floor-plan picture, depth-sorted with people, so you can walk behind a desk.
// Run: node tools/render-sprites.mjs  (needs playwright-core with a Chromium, as the proof scripts use)
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(process.env.PW_FROM || import.meta.url)
const { chromium } = require('playwright-core')
const root = new URL('..', import.meta.url).pathname
const data = JSON.parse(readFileSync(root + 'plan/objects.json', 'utf8'))
const b = await chromium.launch(),
  p = await b.newPage()
// Sprites with text (the brand plate on the reception desk) need Inter, which Chromium does not ship: point INTER_DIR at a
// folder with Inter-Medium/SemiBold/Bold/ExtraBold.woff2 (rsms.me/inter), or the text falls back to a serif face. Each sprite is
// drawn as its own SVG image, which cannot see page fonts, so the fonts go inside the SVG of every sprite that has text.
const fontDir = process.env.INTER_DIR,
  face = (fam, file, w) =>
    `@font-face{font-family:'${fam}';font-weight:${w};src:url(data:font/woff2;base64,${readFileSync(`${fontDir}/Inter-${file}.woff2`).toString('base64')}) format('woff2')}`,
  fontCss = fontDir
    ? [
        ['Medium', 500],
        ['SemiBold', 600],
        ['Bold', 700],
        ['ExtraBold', 800],
      ]
        .flatMap(([f, w]) => [face('Inter', f, w), face('Inter Display', f, w)])
        .join('')
    : ''
if (!fontDir && data.objects.some(o => o.svg.includes('<text')))
  console.warn('INTER_DIR not set: sprite text will not use Inter')
await p.setContent('<html><body style="margin:0"></body></html>')
const out = await p.evaluate(
  async ({ w, h, defs, objects, fontCss }) => {
    const NS = 'http://www.w3.org/2000/svg',
      S = 2,
      PAD = 3
    const svg = document.createElementNS(NS, 'svg')
    svg.setAttribute('width', w)
    svg.setAttribute('height', h)
    svg.innerHTML = defs
    document.body.appendChild(svg)
    const boxes = objects.map(o => {
      const g = document.createElementNS(NS, 'g')
      g.innerHTML = o.svg
      svg.appendChild(g)
      const r = g.getBBox()
      g.remove()
      const x = Math.floor(r.x) - PAD,
        y = Math.floor(r.y) - PAD
      return {
        k: o.k,
        x,
        y,
        w: Math.ceil(r.x + r.width) + PAD - x,
        h: Math.ceil(r.y + r.height) + PAD - y,
        svg: o.svg,
      }
    })
    // shelf packing, tallest first
    const order = boxes.map((bx, i) => i).sort((a, c) => boxes[c].h - boxes[a].h),
      SW = 4096
    let cx = 0,
      cy = 0,
      rowH = 0
    for (const i of order) {
      const bx = boxes[i],
        bw = bx.w * S,
        bh = bx.h * S
      if (cx + bw > SW) {
        cx = 0
        cy += rowH + 2
        rowH = 0
      }
      bx.sx = cx
      bx.sy = cy
      cx += bw + 2
      rowH = Math.max(rowH, bh)
    }
    const sheet = document.createElement('canvas')
    sheet.width = SW
    sheet.height = cy + rowH
    const c = sheet.getContext('2d')
    for (const bx of boxes) {
      const src = `<svg xmlns="${NS}" width="${bx.w * S}" height="${bx.h * S}" viewBox="${bx.x} ${bx.y} ${bx.w} ${bx.h}">${defs}${fontCss && bx.svg.includes('<text') ? `<style>${fontCss}</style>` : ''}${bx.svg}</svg>`
      const img = new Image()
      img.src = URL.createObjectURL(new Blob([src], { type: 'image/svg+xml' }))
      await img.decode()
      c.drawImage(img, bx.sx, bx.sy)
    }
    return {
      png: sheet.toDataURL('image/png'),
      sprites: boxes.map(({ k, x, y, w, h, sx, sy }) => ({ k, x, y, w, h, sx, sy })),
      size: [sheet.width, sheet.height],
    }
  },
  { ...data, fontCss }
)
writeFileSync(root + 'public/plan/sprites.png', Buffer.from(out.png.split(',')[1], 'base64'))
writeFileSync(root + 'public/plan/sprites.json', JSON.stringify({ scale: 2, sprites: out.sprites }))
console.log('sprite sheet', out.size.join('x'), out.sprites.length, 'sprites')
await b.close()
