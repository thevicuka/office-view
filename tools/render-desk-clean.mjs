// Renders plan/desk-clean.json (from plan/desk_clean.py) into public/plan/desks-clean.png (then: cwebp -q 90 -m 6 to
// desks-clean.webp, and delete the png) + public/plan/desks-clean.json ({ scale, desks: { id: { x, y, w, h: plan px;
// sx, sy: sheet px } } }). Each patch is the floor plan around one desk with that desk taken out.
// Run: node tools/render-desk-clean.mjs  (needs playwright-core with a Chromium, as the proof scripts use)
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(process.env.PW_FROM || import.meta.url)
const { chromium } = require('playwright-core')
const root = new URL('..', import.meta.url).pathname
const data = JSON.parse(readFileSync(root + 'plan/desk-clean.json', 'utf8'))
const b = await chromium.launch(),
  p = await b.newPage()
await p.setContent('<html><body style="margin:0"></body></html>')
const out = await p.evaluate(async ({ w, h, defs, clean, desks }) => {
  const NS = 'http://www.w3.org/2000/svg',
    S = 2,
    PAD = 4
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('width', w)
  svg.setAttribute('height', h)
  svg.innerHTML = defs
  document.body.appendChild(svg)
  const boxes = Object.entries(desks).map(([id, parts]) => {
    const g = document.createElementNS(NS, 'g')
    g.innerHTML = parts.join('')
    svg.appendChild(g)
    const r = g.getBBox()
    g.remove()
    const x = Math.floor(r.x) - PAD,
      y = Math.floor(r.y) - PAD
    return {
      id,
      x,
      y,
      w: Math.ceil(r.x + r.width) + PAD - x,
      h: Math.ceil(r.y + r.height) + PAD - y,
    }
  })
  const full = new Image()
  full.src = URL.createObjectURL(
    new Blob(
      [
        `<svg xmlns="${NS}" width="${w * S}" height="${h * S}" viewBox="0 0 ${w} ${h}">${defs}${clean}</svg>`,
      ],
      {
        type: 'image/svg+xml',
      }
    )
  )
  await full.decode()
  const SW = 2048
  let cx = 0,
    cy = 0,
    rowH = 0
  for (const bx of boxes) {
    if (cx + bx.w * S > SW) {
      cx = 0
      cy += rowH + 2
      rowH = 0
    }
    bx.sx = cx
    bx.sy = cy
    cx += bx.w * S + 2
    rowH = Math.max(rowH, bx.h * S)
  }
  const sheet = document.createElement('canvas')
  sheet.width = SW
  sheet.height = cy + rowH
  const c = sheet.getContext('2d')
  for (const bx of boxes)
    c.drawImage(full, bx.x * S, bx.y * S, bx.w * S, bx.h * S, bx.sx, bx.sy, bx.w * S, bx.h * S)
  const desksOut = {}
  for (const { id, x, y, w: bw, h: bh, sx, sy } of boxes)
    desksOut[id] = { x, y, w: bw, h: bh, sx, sy }
  return { png: sheet.toDataURL('image/png'), desks: desksOut, size: [sheet.width, sheet.height] }
}, data)
writeFileSync(root + 'public/plan/desks-clean.png', Buffer.from(out.png.split(',')[1], 'base64'))
writeFileSync(root + 'public/plan/desks-clean.json', JSON.stringify({ scale: 2, desks: out.desks }))
console.log('desk patches', out.size.join('x'), Object.keys(out.desks).length, 'desks')
await b.close()
