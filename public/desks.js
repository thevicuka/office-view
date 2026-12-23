// Desk styles: moderators (the MODERATORS list) can dress any desk (table finish, monitor, things on the desk, a beanbag or a plant
// beside the chair). Everyone sees it. Drawn in code in the floor plan's angled 3/4 view: a desk is a 24 px tall
// box (top face, then its front face below), things on it rise straight up from where they stand. All of it is
// original art. A customized desk hides the plan's own desk: plan/desks-clean.* holds each desk's surroundings
// with the desk taken out, drawn under the new desk so no old monitor or plant shows at the edges.
// Global: Desks.
const Desks = (() => {
  const Z = 24
  const TABLES = {
    white: { label: 'White', top: ['#fbfbfa', '#eceef0'], front: '#d9dde1', edge: '#cfd4d9' },
    oak: {
      label: 'Oak',
      top: ['#e9d2aa', '#cfae80'],
      front: '#b3946b',
      edge: '#b08c5f',
      grain: 'rgba(120,78,34,.13)',
    },
    walnut: {
      label: 'Walnut',
      top: ['#8f5e3b', '#674026'],
      front: '#56341f',
      edge: '#4a2c1a',
      grain: 'rgba(0,0,0,.12)',
    },
    black: { label: 'Black', top: ['#41464f', '#2c3037'], front: '#1f2329', edge: '#15181c' },
    glass: {
      label: 'Glass',
      top: ['#eaf6fb', '#c9e4ef'],
      front: '#b4d3e0',
      edge: '#8fb5c7',
      glass: true,
    },
  }
  const MONITORS = {
    single: 'Single',
    dual: 'Dual',
    ultrawide: 'Ultrawide',
    laptop: 'Laptop',
    none: 'None',
  }
  /* the monitor's (or laptop's) body colour; no entry means black */
  const MONITOR_COLORS = { black: 'Black', white: 'White', silver: 'Silver', grey: 'Space grey' }
  const MCOL = {
    black: {
      frame: '#1d2228',
      back: '#2a3038',
      plate: '#353c45',
      stand: '#59616b',
      deck: '#3a3f47',
      keys: '#2a2e35',
      edge: null,
    },
    white: {
      frame: '#eef0f2',
      back: '#f6f7f8',
      plate: '#dde1e5',
      stand: '#cfd4d9',
      deck: '#f1f2f4',
      keys: '#dfe2e6',
      edge: '#c2c8cf',
    },
    silver: {
      frame: '#b8bec5',
      back: '#cbd0d6',
      plate: '#aeb4bb',
      stand: '#9ea5ad',
      deck: '#c9ced6',
      keys: '#aeb4bd',
      edge: '#9aa1a9',
    },
    grey: {
      frame: '#4b5059',
      back: '#5e646d',
      plate: '#6d737c',
      stand: '#7c828b',
      deck: '#6a7079',
      keys: '#555b63',
      edge: null,
    },
  }
  const TOP_DECOR = {
    plant: 'Plant',
    lamp: 'Lamp',
    mug: 'Coffee mug',
    books: 'Books',
    cactus: 'Cactus',
    photo: 'Photo frame',
    headphones: 'Headphones',
  }
  const FLOOR_DECOR = { beanbag: 'Beanbag', floorplant: 'Floor plant' }
  const TOP_MAX = 4
  const BEAN = ['#e07a5f', '#3d9c8f', '#8a6fd1', '#e3ad5f']
  const native = id => (id === 'f3' ? 'oak' : id[0] === 'f' ? 'walnut' : 'white')
  const fresh = id => ({ table: native(id), monitor: 'single', decor: [] })

  let clean = null
  const sheet = new Image()
  sheet.decoding = 'async'
  function load(base) {
    sheet.src = base + 'plan/desks-clean.webp'
    fetch(base + 'plan/desks-clean.json')
      .then(r => r.json())
      .then(m => {
        clean = m
      })
      .catch(() => {})
  }

  // ---- geometry ----
  let desks = []
  function init(map) {
    const T = map.tile,
      chairs = map.objects.filter(o => o.t === 'chair')
    desks = map.objects
      .filter(o => o.t === 'desk' && o.rect)
      .map(o => {
        const [x, y, w, d] = o.rect,
          ch = chairs.find(c => c.x === o.seat[0] && c.y === o.seat[1])
        const cx = ch && ch.px !== undefined ? ch.px : o.seat[0] * T + T / 2,
          cy = ch && ch.py !== undefined ? ch.py + 18 : o.seat[1] * T + T / 2
        return {
          id: o.id,
          x,
          y,
          w,
          d,
          top: y - Z,
          above: cy < y,
          chair: { x: cx, y: cy },
          k: y + d,
        }
      })
    return desks
  }
  const byId = id => desks.find(q => q.id === id)
  /* The plan's own pieces of a desk: its top (key y + d) and, on the office desks, what stands on it (y + d + .1). */
  const ownSprites = new Map()
  function spritesOf(dk, sprites) {
    let s = ownSprites.get(dk.id)
    if (s && s.n === sprites.length) return s.list
    const list = sprites.filter(
      p =>
        (Math.abs(p.sortY - dk.k) < 0.01 || Math.abs(p.sortY - dk.k - 0.1) < 0.01) &&
        p.x + p.w / 2 >= dk.x &&
        p.x + p.w / 2 <= dk.x + dk.w
    )
    ownSprites.set(dk.id, { n: sprites.length, list })
    return list
  }
  function hidden(styles, sprites) {
    const out = new Set()
    if (!sprites.length) return out
    for (const id in styles) {
      const dk = byId(id)
      if (dk) spritesOf(dk, sprites).forEach(p => out.add(p))
    }
    return out
  }
  /* Under everyone: the plan around each customized desk, without the desk. */
  function drawPatches(ctx, styles) {
    if (!clean || !sheet.complete || !sheet.naturalWidth) return
    for (const id in styles) {
      const c = clean.desks[id]
      if (c)
        ctx.drawImage(sheet, c.sx, c.sy, c.w * clean.scale, c.h * clean.scale, c.x, c.y, c.w, c.h)
    }
  }
  /* Depth-sorted pieces: the desk with what is on it, and floor decor beside the chair. */
  function items(styles) {
    const out = []
    for (const id in styles) {
      const dk = byId(id),
        st = styles[id]
      if (!dk || !st) continue
      out.push({ k: dk.k + 0.2, desk: dk, st })
      if (st.decor.includes('beanbag')) out.push({ k: dk.chair.y + 14, bean: dk })
      if (st.decor.includes('floorplant')) out.push({ k: dk.chair.y + 10, fplant: dk })
    }
    return out
  }
  function draw(ctx, it, now) {
    ctx.save()
    if (it.desk) drawDesk(ctx, it.desk, it.st, now)
    else if (it.bean)
      beanbag(
        ctx,
        it.bean.chair.x + 40,
        it.bean.chair.y + 6,
        BEAN[[...it.bean.id].reduce((a, ch) => a + ch.charCodeAt(0), 0) % BEAN.length]
      )
    else if (it.fplant) floorPlant(ctx, it.fplant.chair.x - 40, it.fplant.chair.y + 4)
    ctx.restore()
  }

  // ---- drawing helpers ----
  const R = (ctx, x, y, w, h, fill, r = 0) => {
    ctx.fillStyle = fill
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, r)
    ctx.fill()
  }
  const E = (ctx, x, y, rx, ry, fill) => {
    ctx.fillStyle = fill
    ctx.beginPath()
    ctx.ellipse(x, y, rx, ry, 0, 0, 7)
    ctx.fill()
  }
  const shadow = (ctx, x, y, rx, ry) => E(ctx, x + 2, y + 2, rx, ry, 'rgba(26,30,35,.22)')

  function drawDesk(ctx, dk, st, now) {
    const t = TABLES[st.table] || TABLES[native(dk.id)],
      { x, w, d, top } = dk,
      cx = x + w / 2
    /* the desk itself: front face, then the top */
    R(ctx, x, top + d - 4, w, Z + 4, t.front, 4)
    if (t.glass) {
      R(ctx, x + 4, top + d, 3, Z - 2, '#8b98a3', 1)
      R(ctx, x + w - 7, top + d, 3, Z - 2, '#8b98a3', 1)
    }
    const g = ctx.createLinearGradient(x, top, x + w * 0.6, top + d)
    g.addColorStop(0, t.top[0])
    g.addColorStop(1, t.top[1])
    ctx.fillStyle = g
    ctx.strokeStyle = t.edge
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.roundRect(x + 0.5, top + 0.5, w - 1, d - 1, 4)
    ctx.fill()
    ctx.stroke()
    if (t.grain) {
      ctx.strokeStyle = t.grain
      for (let i = 1; i < 5; i++) {
        const gy = top + (d * i) / 5
        ctx.beginPath()
        ctx.moveTo(x + 8, gy)
        ctx.quadraticCurveTo(cx, gy + (i % 2 ? 2 : -2), x + w - 8, gy + (i % 2 ? -1 : 1))
        ctx.stroke()
      }
    }
    if (t.glass) {
      ctx.strokeStyle = 'rgba(255,255,255,.75)'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(x + 12, top + d - 6)
      ctx.lineTo(x + 26, top + 6)
      ctx.moveTo(x + 20, top + d - 6)
      ctx.lineTo(x + 30, top + 14)
      ctx.stroke()
    }
    /* what stands on it, back to front so nearer things overlap farther ones */
    const dark = st.table === 'black' || st.table === 'walnut'
    const nearY = dk.above ? top + 10 : top + d - 12,
      farY = dk.above ? top + d - 6 : top + 10
    const things = []
    const monBottom = dk.above ? top + d - 4 : top + 20,
      facing =
        !dk.above /* the plan's spots: back-to-back monitors across a pod, each facing its own seat */
    if (st.monitor === 'laptop')
      things.push({
        y: dk.above ? top + 22 : top + d - 8,
        f: () =>
          laptop(
            ctx,
            cx,
            dk.above ? top + 6 : top + d - 22,
            facing,
            MCOL[st.monitorColor] || MCOL.black
          ),
      })
    else if (st.monitor === 'none') things.push({ y: nearY, f: () => notebook(ctx, cx, nearY) })
    else {
      things.push({
        y: monBottom,
        f: () =>
          monitors(
            ctx,
            cx,
            monBottom,
            st.monitor,
            facing,
            now,
            MCOL[st.monitorColor] || MCOL.black
          ),
      })
      things.push({ y: nearY, f: () => keyboard(ctx, cx, nearY, dark) })
    }
    const slots = {
      farL: [x + 11, farY],
      farR: [x + w - 11, farY],
      nearL: [x + 11, nearY],
      nearR: [x + w - 11, nearY],
    }
    const wide = st.monitor === 'dual' || st.monitor === 'ultrawide'
    if (wide) {
      slots.farL[0] = x + 7
      slots.farR[0] = x + w - 7
    }
    const PREF = {
      plant: ['farL', 'farR', 'nearL', 'nearR'],
      lamp: ['farR', 'farL', 'nearR', 'nearL'],
      mug: ['nearR', 'nearL', 'farR', 'farL'],
      books: ['nearL', 'farL', 'nearR', 'farR'],
      cactus: ['farR', 'farL', 'nearR', 'nearL'],
      photo: ['farL', 'farR', 'nearL', 'nearR'],
      headphones: ['nearL', 'nearR', 'farL', 'farR'],
    }
    const used = new Set()
    st.decor
      .filter(k => TOP_DECOR[k])
      .slice(0, TOP_MAX)
      .forEach(k => {
        const s = PREF[k].find(q => !used.has(q))
        if (!s) return
        used.add(s)
        const [ax, ay] = slots[s]
        things.push({ y: ay, f: () => DECOR[k](ctx, ax, ay, now, s.endsWith('R') ? -1 : 1) })
      })
    things.sort((a, b) => a.y - b.y).forEach(q => q.f())
  }

  function monitors(ctx, cx, bottom, kind, facing, now, mc) {
    const panel = (px, pw, ph) => {
      R(ctx, px, bottom - ph - 4, pw, 4, mc.frame, 1)
      if (mc.edge) {
        ctx.strokeStyle = mc.edge
        ctx.lineWidth = 0.8
        ctx.strokeRect(px + 0.4, bottom - ph - 3.6, pw - 0.8, ph + 3.2)
      }
      if (facing) {
        const g = ctx.createLinearGradient(px, bottom - ph, px + pw, bottom)
        g.addColorStop(0, '#3d6fa8')
        g.addColorStop(0.6, '#22436b')
        g.addColorStop(1, '#152a45')
        R(ctx, px, bottom - ph, pw, ph, mc.frame, 1)
        R(ctx, px + 1.5, bottom - ph + 1.5, pw - 3, ph - 3, g, 1)
        ctx.fillStyle = 'rgba(255,255,255,.28)'
        for (let i = 0; i < 3; i++)
          ctx.fillRect(
            px + 5,
            bottom - ph + 5 + i * 4,
            (pw - 12) * (0.4 + ((i * 37 + Math.floor(now / 2400)) % 5) / 9),
            1.5
          )
        ctx.fillStyle = 'rgba(255,255,255,.08)'
        ctx.beginPath()
        ctx.moveTo(px + pw * 0.55, bottom - ph + 1.5)
        ctx.lineTo(px + pw - 1.5, bottom - ph + 1.5)
        ctx.lineTo(px + pw - 1.5, bottom - ph * 0.45)
        ctx.fill()
      } else {
        E(ctx, px + pw / 2, bottom - ph - 7, pw / 2 - 2, 4, 'rgba(156,195,255,.22)')
        R(ctx, px, bottom - ph, pw, ph, mc.back, 1)
        R(ctx, px + pw / 2 - 7, bottom - ph + 6, 14, 9, mc.plate, 2)
      }
    }
    const stand = sx => {
      R(ctx, sx - 4, bottom - 2, 8, 4, mc.stand, 1)
    }
    if (kind === 'dual') {
      panel(cx - 39, 38, 22)
      panel(cx + 1, 38, 22)
      stand(cx - 20)
      stand(cx + 20)
    } else if (kind === 'ultrawide') {
      panel(cx - 33, 66, 20)
      if (facing) {
        R(ctx, cx - 33, bottom - 20, 3, 20, 'rgba(0,0,0,.25)')
        R(ctx, cx + 30, bottom - 20, 3, 20, 'rgba(0,0,0,.25)')
      }
      stand(cx)
    } else {
      panel(cx - 22, 44, 22)
      stand(cx)
    }
  }
  function keyboard(ctx, cx, y, dark) {
    const k = dark ? '#2f343c' : '#eef0f2',
      e = dark ? '#1b1e23' : '#c5cad0'
    ctx.fillStyle = k
    ctx.strokeStyle = e
    ctx.lineWidth = 0.8
    ctx.beginPath()
    ctx.roundRect(cx - 15, y - 4, 30, 8, 2)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = dark ? '#454b55' : '#d9dde2'
    for (let i = 0; i < 6; i++) ctx.fillRect(cx - 13 + i * 4.6, y - 2, 3.4, 1.2)
    ctx.beginPath()
    ctx.ellipse(cx + 23, y, 3, 4, 0, 0, 7)
    ctx.fillStyle = k
    ctx.fill()
    ctx.stroke()
  }
  function laptop(ctx, cx, y, facing, mc) {
    /* deck flat on the desk, lid up at its far edge */
    if (facing) {
      R(ctx, cx - 16, y, 32, 14, mc.deck, 2)
      R(ctx, cx - 13, y + 3, 26, 6, mc.keys, 1)
      R(ctx, cx - 5, y + 10, 10, 3, mc.keys, 1)
      R(ctx, cx - 16, y - 18, 32, 18, mc.frame, 2)
      const g = ctx.createLinearGradient(cx - 14, y - 16, cx + 14, y - 2)
      g.addColorStop(0, '#4b7cb4')
      g.addColorStop(1, '#1d3656')
      R(ctx, cx - 14, y - 16, 28, 14, g, 1)
      ctx.fillStyle = 'rgba(255,255,255,.3)'
      ctx.fillRect(cx - 11, y - 13, 14, 1.4)
      ctx.fillRect(cx - 11, y - 10, 9, 1.4)
    } else {
      R(ctx, cx - 16, y - 4, 32, 18, mc.back, 2)
      R(ctx, cx - 16, y + 12, 32, 3, mc.edge || mc.frame, 1)
      E(ctx, cx, y + 5, 3, 3, '#e9ecf0')
    }
  }
  function notebook(ctx, cx, y) {
    R(ctx, cx - 10, y - 6, 20, 13, '#3d6fa8', 2)
    R(ctx, cx - 8, y - 5, 17, 11, '#f6f3ea', 1)
    ctx.fillStyle = '#c9c2b0'
    for (let i = 0; i < 3; i++) ctx.fillRect(cx - 6, y - 2 + i * 3, 12, 0.8)
    ctx.save()
    ctx.translate(cx + 13, y)
    ctx.rotate(-0.5)
    R(ctx, -1, -7, 2.2, 14, '#e8b04b', 1)
    ctx.restore()
  }
  const DECOR = {
    plant(ctx, x, y) {
      shadow(ctx, x, y, 6, 3)
      R(ctx, x - 5, y - 8, 10, 9, '#e9e3da', 2)
      R(ctx, x - 5, y - 9, 10, 2, '#cfc6b8', 1)
      ;[
        [-5, -14, 5],
        [4, -15, 5],
        [0, -19, 6],
        [-2, -12, 4],
        [3, -11, 4],
      ].forEach(([dx, dy, r], i) =>
        E(ctx, x + dx, y + dy, r, r * 0.85, i % 2 ? '#3f8a3a' : '#5fae4e')
      )
      E(ctx, x - 2, y - 21, 2, 1.5, '#86c76f')
    },
    cactus(ctx, x, y) {
      shadow(ctx, x, y, 5, 2.5)
      R(ctx, x - 4, y - 6, 8, 7, '#c97b5a', 2)
      R(ctx, x - 4, y - 7, 8, 2, '#a85d3c', 1)
      R(ctx, x - 2.5, y - 20, 5, 15, '#4f9a55', 2.5)
      R(ctx, x - 6, y - 15, 3, 6, '#4f9a55', 1.5)
      R(ctx, x + 3, y - 17, 3, 5, '#4f9a55', 1.5)
      ctx.fillStyle = 'rgba(255,255,255,.35)'
      ctx.fillRect(x - 1.5, y - 18, 1, 11)
      E(ctx, x, y - 21, 1.6, 1.2, '#ff8aa8')
    },
    lamp(ctx, x, y, now, side) {
      const glow = ctx.createRadialGradient(x - side * 8, y - 2, 1, x - side * 8, y - 2, 18)
      glow.addColorStop(0, 'rgba(255,214,130,.45)')
      glow.addColorStop(1, 'rgba(255,214,130,0)')
      ctx.fillStyle = glow
      ctx.beginPath()
      ctx.ellipse(x - side * 8, y - 2, 18, 10, 0, 0, 7)
      ctx.fill()
      shadow(ctx, x, y, 5, 2.5)
      E(ctx, x, y, 5, 2.4, '#2f343c')
      ctx.strokeStyle = '#2f343c'
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x + side * 2, y - 16)
      ctx.lineTo(x - side * 6, y - 22)
      ctx.stroke()
      ctx.fillStyle = '#e8b04b'
      ctx.beginPath()
      ctx.moveTo(x - side * 3, y - 24)
      ctx.lineTo(x - side * 11, y - 21)
      ctx.lineTo(x - side * 8, y - 16)
      ctx.closePath()
      ctx.fill()
      E(ctx, x - side * 9, y - 18, 2, 1.4, '#fff3cf')
    },
    mug(ctx, x, y, now) {
      shadow(ctx, x, y, 4, 2)
      R(ctx, x - 3.5, y - 7, 7, 8, '#ffffff', 2)
      E(ctx, x, y - 7, 3.5, 1.6, '#6b4a33')
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 1.4
      ctx.beginPath()
      ctx.arc(x + 4.5, y - 3, 2.2, -1.4, 1.4)
      ctx.stroke()
      ctx.strokeStyle = 'rgba(255,255,255,.55)'
      ctx.lineWidth = 1
      const t = now / 600
      for (let i = 0; i < 2; i++) {
        ctx.beginPath()
        ctx.moveTo(x - 1 + i * 2, y - 9)
        ctx.quadraticCurveTo(x - 3 + i * 2 + Math.sin(t + i) * 2, y - 12, x - 1 + i * 2, y - 15)
        ctx.stroke()
      }
    },
    books(ctx, x, y) {
      shadow(ctx, x, y, 8, 3)
      ;[
        ['#c9482e', 0, 13],
        ['#3d6fa8', 1, 12],
        ['#e3ad5f', -1, 11],
      ].forEach(([c, dx, bw], i) => {
        R(ctx, x - bw / 2 + dx, y - 3 - i * 3.4, bw, 3.4, c, 1)
        ctx.fillStyle = 'rgba(255,255,255,.6)'
        ctx.fillRect(x - bw / 2 + dx + 1, y - 2 - i * 3.4, bw - 3, 0.8)
      })
    },
    photo(ctx, x, y) {
      shadow(ctx, x, y, 5, 2)
      R(ctx, x - 6, y - 13, 12, 13, '#7a4a2c', 1.5)
      R(ctx, x - 4.5, y - 11.5, 9, 9, '#bfe3f5', 1)
      R(ctx, x - 4.5, y - 6, 9, 3.5, '#6dbb6a')
      E(ctx, x + 1.5, y - 9.5, 1.4, 1.4, '#ffd166')
      E(ctx, x - 1.5, y - 6.5, 1.6, 2, '#2b3148')
    },
    headphones(ctx, x, y) {
      shadow(ctx, x, y, 7, 3)
      ctx.strokeStyle = '#2f343c'
      ctx.lineWidth = 2.2
      ctx.beginPath()
      ctx.ellipse(x, y - 1, 7, 4.5, 0, Math.PI * 1.05, Math.PI * 1.95)
      ctx.stroke()
      E(ctx, x - 6.5, y, 3, 3.6, '#2f343c')
      E(ctx, x + 6.5, y, 3, 3.6, '#2f343c')
      E(ctx, x - 6.5, y, 1.6, 2, '#6c8cff')
      E(ctx, x + 6.5, y, 1.6, 2, '#6c8cff')
    },
  }
  function beanbag(ctx, x, y, col) {
    const dk = AV.shade(col, -40),
      lt = AV.shade(col, 30)
    E(ctx, x + 3, y + 4, 19, 8, 'rgba(26,30,35,.22)')
    E(ctx, x, y - 6, 17, 13, dk)
    E(ctx, x - 1, y - 8, 16, 12, col)
    E(ctx, x - 2, y - 13, 10, 6, lt)
    E(ctx, x + 1, y - 9, 7, 4, AV.shade(col, -18))
    ctx.strokeStyle = 'rgba(0,0,0,.12)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(x - 12, y - 2)
    ctx.quadraticCurveTo(x, y + 3, x + 13, y - 3)
    ctx.stroke()
  }
  function floorPlant(ctx, x, y) {
    E(ctx, x + 3, y + 3, 11, 5, 'rgba(26,30,35,.22)')
    R(ctx, x - 9, y - 16, 18, 17, '#e9e3da', 3)
    R(ctx, x - 9, y - 17, 18, 3, '#cfc6b8', 1.5)
    R(ctx, x - 9, y - 4, 18, 5, '#d8d0c3', 3)
    ;[
      [-8, -30, 8, -0.5],
      [8, -32, 8, 0.5],
      [0, -40, 9, 0],
      [-4, -24, 7, -0.3],
      [5, -24, 7, 0.4],
      [-10, -38, 6, -0.7],
      [10, -40, 6, 0.7],
    ].forEach(([dx, dy, r, a], i) => {
      ctx.fillStyle = i % 2 ? '#3f8a3a' : '#5fae4e'
      ctx.beginPath()
      ctx.ellipse(x + dx, y + dy, r * 0.55, r, a, 0, 7)
      ctx.fill()
    })
  }

  // ---- the moderators' panel ----
  /* opts: { desk, title, style (or null), send(style or null), close() } */
  function panel(el, opts) {
    const st = opts.style
      ? {
          table: opts.style.table,
          monitor: opts.style.monitor,
          monitorColor: opts.style.monitorColor || 'black',
          decor: [...opts.style.decor],
        }
      : { ...fresh(opts.desk), monitorColor: 'black' }
    const chips = (label, entries, isOn, onPick, note) => {
      const r = document.createElement('div')
      r.className = 'dp-row'
      r.innerHTML = `<span>${label}</span>`
      const box = document.createElement('div')
      box.setAttribute('role', 'group')
      box.setAttribute('aria-label', label)
      r.appendChild(box)
      Object.entries(entries).forEach(([v, text]) => {
        const b = document.createElement('button')
        b.type = 'button'
        b.className = 'sw txt'
        b.textContent = text
        b.dataset.v = v
        const on = isOn(v)
        b.classList.toggle('on', on)
        b.setAttribute('aria-pressed', String(on))
        b.onclick = () => onPick(v)
        box.appendChild(b)
      })
      if (note) {
        const n = document.createElement('small')
        n.textContent = note
        r.appendChild(n)
      }
      return r
    }
    const render = () => {
      el.innerHTML = `<div class="drawer-head"><h3>Customize desk</h3><button class="dp-close" aria-label="Close"></button></div><p class="dp-sub">${opts.title}. Changes show for everyone right away.</p>`
      el.querySelector('.dp-close').innerHTML = typeof icon === 'function' ? icon('x', 18) : '×'
      el.querySelector('.dp-close').onclick = opts.close
      const pick = fn => v => {
        if (fn(v) === false) return
        opts.send({
          table: st.table,
          monitor: st.monitor,
          monitorColor: st.monitorColor,
          decor: [...st.decor],
        })
        render()
      }
      const toggle = v => {
        const i = st.decor.indexOf(v)
        if (i >= 0) st.decor.splice(i, 1)
        else st.decor.push(v)
      }
      const onDesk = st.decor.filter(k => TOP_DECOR[k]).length
      if (opts.people) {
        /* moderators give each desk to one person; nobody else claims one */
        const r = document.createElement('div')
        r.className = 'dp-row'
        r.innerHTML = '<span>Assigned to</span>'
        const sel = document.createElement('select')
        sel.className = 'dp-assign'
        sel.setAttribute('aria-label', 'Assigned to')
        const o0 = document.createElement('option')
        o0.value = ''
        o0.textContent = 'Unassigned'
        sel.appendChild(o0)
        opts.people.forEach(p => {
          const o = document.createElement('option')
          o.value = p.oid
          o.textContent = p.name
          sel.appendChild(o)
        })
        if (opts.owner && !opts.people.some(p => p.oid === opts.owner)) {
          const o = document.createElement('option')
          o.value = opts.owner
          o.textContent = opts.ownerName || 'Someone'
          sel.appendChild(o)
        }
        sel.value = opts.owner || ''
        sel.onchange = () => {
          opts.owner = sel.value || null
          opts.assign(opts.owner)
        }
        r.appendChild(sel)
        el.appendChild(r)
      }
      el.appendChild(
        chips(
          'Table',
          Object.fromEntries(Object.entries(TABLES).map(([k, v]) => [k, v.label])),
          v => st.table === v,
          pick(v => {
            st.table = v
          })
        )
      )
      el.appendChild(
        chips(
          'Monitor',
          MONITORS,
          v => st.monitor === v,
          pick(v => {
            st.monitor = v
          })
        )
      )
      if (st.monitor !== 'none')
        el.appendChild(
          chips(
            'Monitor colour',
            MONITOR_COLORS,
            v => (st.monitorColor || 'black') === v,
            pick(v => {
              st.monitorColor = v
            })
          )
        )
      el.appendChild(
        chips(
          'On the desk',
          TOP_DECOR,
          v => st.decor.includes(v),
          pick(v => {
            if (!st.decor.includes(v) && onDesk >= TOP_MAX) return false
            toggle(v)
          }),
          `Up to ${TOP_MAX} (${onDesk} chosen)`
        )
      )
      el.appendChild(chips('Beside it', FLOOR_DECOR, v => st.decor.includes(v), pick(toggle)))
      const acts = document.createElement('div')
      acts.className = 'dp-acts'
      acts.innerHTML = `<button type="button" class="ghost" data-a="reset">Back to original</button><button type="button" class="primary" data-a="done">Done</button>`
      acts.querySelector('[data-a="reset"]').onclick = () => {
        opts.send(null)
        Object.assign(st, fresh(opts.desk), { monitorColor: 'black' })
        opts.style = null
        render()
      }
      acts.querySelector('[data-a="done"]').onclick = opts.close
      el.appendChild(acts)
    }
    render()
  }

  return {
    load,
    init,
    hidden,
    drawPatches,
    items,
    draw,
    panel,
    TABLES,
    MONITORS,
    MONITOR_COLORS,
    TOP_DECOR,
    FLOOR_DECOR,
  }
})()
