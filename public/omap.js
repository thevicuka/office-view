/* Office map (phone view): a read-only, simplified 2D floor plan of the whole Office with everyone at their current spot.
   Rooms and desks come from map.json; people come from the same live presence the page already receives (nothing extra
   is fetched). Pinch to zoom, drag to pan, double-tap to zoom in. Tap a person for a card, tap a room with a live call
   for Join. People are never named on the map: names show on tap only; the one exception is a small "You" tag under my own
   avatar, which is always drawn on top. Use block comments only: a line comment after
   code swallows the rest of the line (src/test/swallowed.test.ts). */
const OfficeMap = (() => {
  function create(o) {
    const { box, canvas, cardEl, map } = o,
      ctx = canvas.getContext('2d'),
      P = map.plan
    const VX = 0,
      VY = 54,
      VW = P.w,
      VH = 1282 /* the part of the plan we draw: rooms plus a margin */
    const cv = getComputedStyle(document.documentElement),
      col = (n, d) => cv.getPropertyValue(n).trim() || d
    const C = {
      bg: col('--panel', '#161a2e'),
      panel2: col('--panel2', '#1d2240'),
      text: col('--text', '#eef0fa'),
      muted: col('--muted', '#8c93b3'),
      good: col('--good', '#3ddc97'),
      call: col('--accent', '#6c8cff'),
      bad: col('--bad', '#ff5d73'),
      warn: col('--warn', '#ffb35c'),
    }
    const cam = { z: 1, x: VX + VW / 2, y: VY + VH / 2 },
      MAXZ = 8
    let cw = 0,
      ch = 0,
      dpr = 1,
      dirty = true,
      sel = null,
      cardKey = '',
      visible = false,
      shown = new Map(),
      imgs = new Map(),
      info = { rooms: new Map(), people: new Map() },
      lastSig = ''
    const rooms = map.rooms.map(r => ({ r, rects: r.px || [] }))
    const desks = map.objects.filter(d => d.t === 'desk' && d.rect),
      solids = P.solids || []
    const s0 = () => Math.min(cw / VW, ch / VH),
      sc = () => s0() * cam.z
    const toS = (wx, wy) => {
      const s = sc()
      return [(wx - cam.x) * s + cw / 2, (wy - cam.y) * s + ch / 2]
    }
    const toW = (sx, sy) => {
      const s = sc()
      return [(sx - cw / 2) / s + cam.x, (sy - ch / 2) / s + cam.y]
    }
    function clampCam() {
      const s = sc(),
        hw = cw / s / 2,
        hh = ch / s / 2
      cam.x = VW * s <= cw ? VX + VW / 2 : Math.max(VX + hw, Math.min(VX + VW - hw, cam.x))
      cam.y = VH * s <= ch ? VY + VH / 2 : Math.max(VY + hh, Math.min(VY + VH - hh, cam.y))
    }
    function zoomAt(sx, sy, nz) {
      const [wx, wy] = toW(sx, sy)
      cam.z = Math.max(1, Math.min(MAXZ, nz))
      const s = sc()
      cam.x = wx - (sx - cw / 2) / s
      cam.y = wy - (sy - ch / 2) / s
      clampCam()
      dirty = true
    }
    function fit() {
      const full = box.classList.contains('full'),
        w = box.clientWidth
      const nh = full
          ? Math.max(
              260,
              window.innerHeight / (parseFloat(document.documentElement.style.zoom) || 1)
            )
          : Math.round(Math.max(210, (w * VH) / VW + 30)),
        nd = Math.min(2, window.devicePixelRatio || 1)
      if (w === cw && nh === ch && nd === dpr) return
      cw = w
      ch = nh
      dpr = nd
      canvas.style.height = ch + 'px'
      canvas.width = Math.round(cw * dpr)
      canvas.height = Math.round(ch * dpr)
      clampCam()
      dirty = true
    }
    new ResizeObserver(fit).observe(box)
    fit()
    new IntersectionObserver(es => {
      visible = es[es.length - 1].isIntersecting
      if (visible) {
        dirty = true
        reveal()
      }
    }).observe(box)
    const isMe = id => !!o.me && o.me() === id
    /* my avatar is off the screen (zoomed in somewhere else): pan to it */
    function reveal() {
      const sp = o.me && shown.get(o.me())
      if (!sp) return
      const [x, y] = toS(sp.x, sp.y),
        pad = radius() + 4
      if (x >= pad && y >= pad && x <= cw - pad && y <= ch - pad) return
      cam.x = sp.x
      cam.y = sp.y
      clampCam()
      dirty = true
    }

    function img(q) {
      const u = o.portrait(q)
      let e = imgs.get(u)
      if (!e) {
        e = new Image()
        e.onload = () => {
          dirty = true
        }
        e.src = u
        imgs.set(u, e)
      }
      return e
    }
    const inRect = (x, y, [a, b, c, d]) => x >= a && x <= c && y >= b && y <= d
    const roomOf = (x, y) => {
      const f = rooms.find(m => m.rects.some(rc => inRect(x, y, rc)))
      return f ? f.r : null
    }
    function rr(x, y, w, h, r) {
      ctx.beginPath()
      ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h)
    }
    function tint(hex, a) {
      const n = parseInt(hex.slice(1), 16)
      return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`
    }

    /* where each avatar is drawn: its real spot, nudged down off the room's name strip, then spread so nobody hides anybody
       (the data keeps the real spot; only the drawing and the tap targets use this) */
    const radius = () => 11 * Math.min(1.5, 1 + (cam.z - 1) * 0.08)
    function layout() {
      const rad = radius(),
        out = new Map(),
        base = new Map(),
        ids = []
      o.people().forEach(q => {
        const sp = shown.get(q.id)
        if (!sp) return
        let [x, y] = toS(sp.x, sp.y)
        const r = roomOf(sp.x, sp.y),
          m = r && rooms.find(m => m.r === r),
          rc = m && m.rects[0]
        if (rc) {
          const top = toS(rc[0], rc[1])[1] + 20 + rad,
            bot = toS(rc[0], rc[3])[1] - rad
          if (y < top && top < bot) y = top
        }
        out.set(q.id, [x, y])
        base.set(q.id, [x, y])
        ids.push(q.id)
      })
      ids.sort((a, b) => a - b)
      const gap = rad * 2 + 2
      for (let pass = 0; pass < 6; pass++) {
        let moved = false
        for (let i = 0; i < ids.length; i++)
          for (let j = i + 1; j < ids.length; j++) {
            const a = out.get(ids[i]),
              b = out.get(ids[j])
            let dx = b[0] - a[0],
              dy = b[1] - a[1],
              d = Math.hypot(dx, dy)
            if (d >= gap) continue
            if (d < 0.01) {
              dx = 1
              dy = 0
              d = 1
            }
            const k = (gap - d) / 2 / d
            a[0] -= dx * k
            a[1] -= dy * k * 0.5
            b[0] += dx * k
            b[1] += dy * k * 0.5
            moved = true
          }
        if (!moved) break
      }
      /* a pair that had to be pushed apart is centred on its room (so the spill past a narrow room's walls is small and even), or kept inside the room when it fits */
      const byRoom = new Map()
      ids.forEach(id => {
        const sp = shown.get(id),
          r = roomOf(sp.x, sp.y)
        if (!r) return
        const a = out.get(id),
          b = base.get(id)
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.5) return
        ;(byRoom.get(r.id) || byRoom.set(r.id, []).get(r.id)).push(id)
      })
      byRoom.forEach((g, rid) => {
        const m = rooms.find(m => m.r.id === rid),
          rc = m && m.rects[0]
        if (!rc) return
        const l = toS(rc[0], rc[1])[0],
          rt = toS(rc[2], rc[1])[0],
          xs = g.map(id => out.get(id)[0]),
          lo = Math.min(...xs) - rad,
          hi = Math.max(...xs) + rad
        const dx =
          hi - lo + 2 >= rt - l
            ? (l + rt) / 2 - (lo + hi) / 2
            : lo < l
              ? l - lo
              : hi > rt
                ? rt - hi
                : 0
        if (dx)
          g.forEach(id => {
            out.get(id)[0] += dx
          })
      })
      return out
    }

    let draws = 0
    function draw() {
      draws++
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, cw, ch)
      ctx.fillStyle = C.bg
      ctx.fillRect(0, 0, cw, ch)
      const s = sc(),
        live = info.rooms
      ctx.lineJoin = 'round'
      /* rooms: a quiet tint of the room's own colour; a room with a live call gets a stronger fill and a coloured edge */
      rooms.forEach(({ r, rects }) => {
        const on = live.has(r.id) && live.get(r.id).live,
          hall = !r.private
        rects.slice(0, 1).forEach(rc => {
          const [x, y] = toS(rc[0], rc[1]),
            w = (rc[2] - rc[0]) * s,
            h = (rc[3] - rc[1]) * s
          rr(x, y, w, h, Math.max(3, 22 * s))
          ctx.fillStyle = hall ? 'rgba(255,255,255,.035)' : tint(r.accent, on ? 0.3 : 0.1)
          ctx.fill()
          ctx.lineWidth = on ? 2 : 1
          ctx.strokeStyle = on
            ? tint(r.accent, 0.95)
            : hall
              ? 'rgba(255,255,255,.07)'
              : tint(r.accent, 0.38)
          ctx.stroke()
        })
      })
      /* doors: a small opening in the wall between a room and the corridor */
      rooms.forEach(({ r, rects }) => {
        ;(r.doors || []).forEach(d => {
          const rc = rects[0]
          if (!rc || !r.private) return
          const top = d[1] >= rc[3] - 4,
            y1 = top ? rc[3] - 8 : d[1] - 8,
            y2 = top ? d[1] + 8 : rc[1] + 8
          const [x, y] = toS(d[0] + 6, Math.min(y1, y2))
          ctx.fillStyle = 'rgba(255,255,255,.09)'
          ctx.fillRect(
            x,
            y,
            Math.max(2, (d[2] - d[0] - 12) * s),
            Math.max(2, Math.abs(y2 - y1) * s)
          )
        })
      })
      /* furniture footprints, very faint, then desks a little brighter */
      ctx.fillStyle = 'rgba(255,255,255,.055)'
      solids.forEach(([a, b, w, h]) => {
        const [x, y] = toS(a, b)
        rr(x, y, w * s, h * s, 2)
        ctx.fill()
      })
      ctx.fillStyle = 'rgba(255,255,255,.13)'
      desks.forEach(d => {
        const [a, b, w, h] = d.rect,
          [x, y] = toS(a, b)
        rr(x, y, w * s, h * s, Math.max(1.5, 5 * s))
        ctx.fill()
      })
      /* room names (small, fixed size, only where they fit) and, on a room with a live call, a green LIVE pill at its top-left */
      ctx.font = '600 10px Inter, -apple-system, sans-serif'
      ctx.textBaseline = 'top'
      ctx.textAlign = 'left'
      rooms.forEach(({ r, rects }) => {
        const rc = rects[0]
        if (!rc) return
        const [x, y] = toS(rc[0], rc[1]),
          w = (rc[2] - rc[0]) * s,
          name = r.name.toUpperCase(),
          nw = ctx.measureText(name).width,
          i = live.get(r.id),
          on = !!(i && i.live)
        let lx = x + 7
        if (on) {
          ctx.font = '700 9px Inter, -apple-system, sans-serif'
          const lw = ctx.measureText('LIVE').width,
            pw = lw + 18
          ctx.font = '600 10px Inter, -apple-system, sans-serif'
          if (pw + 8 <= w) {
            rr(x + 5, y + 4, pw, 15, 7.5)
            ctx.fillStyle = C.good
            ctx.fill()
            ctx.fillStyle = '#06281a'
            ctx.beginPath()
            ctx.arc(x + 11.5, y + 11.5, 2.2, 0, 7)
            ctx.fill()
            ctx.font = '700 9px Inter, -apple-system, sans-serif'
            ctx.fillText('LIVE', x + 16, y + 7)
            ctx.font = '600 10px Inter, -apple-system, sans-serif'
            lx = x + 5 + pw + 6
          } else {
            ctx.fillStyle = C.good
            ctx.beginPath()
            ctx.arc(x + 9, y + 11, 4, 0, 7)
            ctx.fill()
            lx = x + 17
          }
        }
        if (lx + nw + 6 > x + w) return
        ctx.fillStyle = tint(r.accent === '#ffb35c' ? '#ffffff' : r.accent, 0.85)
        ctx.fillText(name, lx, y + 6)
      })
      /* people */
      const rad = radius(),
        L = layout()
      o.people()
        .map(q => ({ q, d: L.get(q.id) }))
        .filter(e => e.d)
        .sort((a, b) => isMe(a.q.id) - isMe(b.q.id) || a.d[1] - b.d[1])
        .forEach(({ q, d: [x, y] }) => {
          const inf = info.people.get(q.id) || {}
          if (x < -rad || y < -rad || x > cw + rad || y > ch + rad) return
          if (sel && sel.kind === 'person' && sel.id === q.id) {
            ctx.beginPath()
            ctx.arc(x, y, rad + 6, 0, 7)
            ctx.fillStyle = 'rgba(255,255,255,.16)'
            ctx.fill()
          }
          ctx.save()
          ctx.beginPath()
          ctx.arc(x, y, rad, 0, 7)
          ctx.fillStyle = C.panel2
          ctx.fill()
          ctx.clip()
          const im = img(q)
          if (im.complete && im.naturalWidth) ctx.drawImage(im, x - rad, y - rad, rad * 2, rad * 2)
          ctx.restore()
          /* one colour scheme with the card and the Office list: green free, blue in a call, red busy, amber away */
          ctx.beginPath()
          ctx.arc(x, y, rad + 1.5, 0, 7)
          ctx.lineWidth = inf.inCall ? 3 : 2
          ctx.strokeStyle = inf.inCall
            ? C.call
            : q.presence === 'busy' || q.presence === 'focus'
              ? C.bad
              : q.presence === 'away'
                ? C.warn
                : C.good
          ctx.stroke()
          if (isMe(q.id)) {
            /* me: a white ring outside the status ring and a small You tag, drawn last so nobody hides it */
            ctx.beginPath()
            ctx.arc(x, y, rad + 5, 0, 7)
            ctx.lineWidth = 2.5
            ctx.strokeStyle = '#ffffff'
            ctx.stroke()
            ctx.font = '700 9px Inter, -apple-system, sans-serif'
            ctx.textBaseline = 'middle'
            ctx.textAlign = 'center'
            const tw = ctx.measureText('You').width + 12,
              ty = y + rad + 7
            rr(x - tw / 2, ty, tw, 14, 7)
            ctx.fillStyle = '#ffffff'
            ctx.fill()
            ctx.fillStyle = '#10142a'
            ctx.fillText('You', x, ty + 7.5)
            ctx.textAlign = 'left'
            ctx.textBaseline = 'top'
          }
        })
      if (sel && sel.kind === 'room') {
        const m = rooms.find(m => m.r.id === sel.id)
        if (m)
          m.rects.forEach(rc => {
            const [x, y] = toS(rc[0], rc[1])
            rr(x, y, (rc[2] - rc[0]) * s, (rc[3] - rc[1]) * s, Math.max(3, 22 * s))
            ctx.lineWidth = 2.5
            ctx.strokeStyle = C.text
            ctx.stroke()
          })
      }
    }

    /* positions ease toward the live ones, so people glide instead of jumping between presence updates */
    function step(dt) {
      let moving = false
      const seen = new Set()
      o.people().forEach(q => {
        seen.add(q.id)
        let sp = shown.get(q.id)
        if (!sp) {
          sp = { x: q.x, y: q.y }
          shown.set(q.id, sp)
          moving = true
        }
        const dx = q.x - sp.x,
          dy = q.y - sp.y,
          d = Math.hypot(dx, dy)
        if (d < 0.5) {
          if (d) {
            sp.x = q.x
            sp.y = q.y
            moving = true
          }
          return
        }
        const k = d > 500 ? 1 : 1 - Math.exp(-dt * 12)
        sp.x += dx * k
        sp.y += dy * k
        moving = true
      })
      ;[...shown.keys()].forEach(id => {
        if (!seen.has(id)) {
          shown.delete(id)
          moving = true
        }
      })
      return moving
    }

    let prev = 0,
      tick = 0,
      infoAt = 0
    function loop(t) {
      requestAnimationFrame(loop)
      if (
        !visible ||
        document.hidden ||
        (document.body.classList.contains('in-call') && !document.body.classList.contains('mini'))
      ) {
        prev = 0
        return
      }
      if (t - tick < 55) return
      const dt = prev ? Math.min(0.2, (t - prev) / 1000) : 0.1
      prev = t
      tick = t
      const mv = step(dt)
      if (mv && t - infoAt > 250) {
        infoAt = t
        info = o.info()
      }
      if (mv || dirty) {
        if (mv && sel) refreshCard()
        dirty = false
        draw()
      }
    }
    requestAnimationFrame(loop)

    /* ---- gestures: one finger pans, two pinch, double-tap zooms, a tap selects ---- */
    const ptrs = new Map()
    let g = null,
      lastTap = { t: 0, x: 0, y: 0 }
    const pos = e => {
      const b = canvas.getBoundingClientRect(),
        kx = b.width ? canvas.clientWidth / b.width : 1,
        ky = b.height ? canvas.clientHeight / b.height : 1
      /* a scaled page (Desktop site fit) reports a bigger box than the canvas has */ return [
        (e.clientX - b.left) * kx,
        (e.clientY - b.top) * ky,
      ]
    }
    canvas.addEventListener('pointerdown', e => {
      canvas.setPointerCapture(e.pointerId)
      ptrs.set(e.pointerId, pos(e))
      const pts = [...ptrs.values()]
      g =
        pts.length === 1
          ? { mode: 'pan', t0: performance.now(), x0: pts[0][0], y0: pts[0][1], moved: false }
          : {
              mode: 'pinch',
              d0: Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]),
              z0: cam.z,
              moved: true,
            }
    })
    canvas.addEventListener('pointermove', e => {
      if (!ptrs.has(e.pointerId) || !g) return
      const prevP = ptrs.get(e.pointerId),
        p = pos(e)
      ptrs.set(e.pointerId, p)
      const pts = [...ptrs.values()]
      if (g.mode === 'pinch' && pts.length >= 2) {
        const d = Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1])
        zoomAt((pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2, (g.z0 * d) / (g.d0 || 1))
        return
      }
      if (g.mode !== 'pan') return
      if (!g.moved && Math.hypot(p[0] - g.x0, p[1] - g.y0) < 7) return
      g.moved = true
      const s = sc()
      cam.x -= (p[0] - prevP[0]) / s
      cam.y -= (p[1] - prevP[1]) / s
      clampCam()
      dirty = true
    })
    const up = e => {
      const was = g,
        p = ptrs.get(e.pointerId)
      ptrs.delete(e.pointerId)
      if (ptrs.size) {
        g = { mode: 'pan', t0: 0, x0: 0, y0: 0, moved: true }
        return
      }
      g = null
      if (e.type === 'pointercancel' || !was || was.mode !== 'pan' || was.moved || !p) return
      const now = performance.now()
      if (now - lastTap.t < 320 && Math.hypot(p[0] - lastTap.x, p[1] - lastTap.y) < 30) {
        lastTap.t = 0
        zoomAt(p[0], p[1], cam.z > 1.5 ? 1 : 3)
        return
      }
      lastTap = { t: now, x: p[0], y: p[1] }
      tap(p[0], p[1])
    }
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('pointercancel', up)
    canvas.addEventListener(
      'wheel',
      e => {
        e.preventDefault()
        const p = pos(e)
        zoomAt(p[0], p[1], cam.z * Math.exp(-e.deltaY * 0.0015))
      },
      { passive: false }
    )

    function tap(sx, sy) {
      const L = layout(),
        hit = o
          .people()
          .map(q => {
            const p = L.get(q.id)
            return p ? { q, d: Math.hypot(p[0] - sx, p[1] - sy) } : null
          })
          .filter(h => h && h.d <= radius() + 5)
          .sort(
            (a, b) => isMe(b.q.id) - isMe(a.q.id) || a.d - b.d
          )[0] /* mine is on top, so a tap on it is mine */
      if (hit) return select({ kind: 'person', id: hit.q.id })
      const [wx, wy] = toW(sx, sy),
        r = roomOf(wx, wy),
        i = r && info.rooms.get(r.id)
      if (r && i && i.live) return select({ kind: 'room', id: r.id })
      select(null)
    }
    function select(s) {
      sel = s
      if (s) cardKey = ''
      refreshCard()
      dirty = true
    }
    function refreshCard() {
      if (!sel) {
        if (cardKey) {
          cardEl.classList.add('hidden')
          cardEl.innerHTML = ''
          cardKey = ''
        }
        return
      }
      const c = o.card(sel)
      if (!c) {
        sel = null
        return refreshCard()
      }
      if (c.key === cardKey) return
      cardKey = c.key
      cardEl.innerHTML = c.html
      cardEl.classList.remove('hidden')
    }
    cardEl.addEventListener('click', e => {
      if (e.target.closest('[data-close]')) select(null)
    })

    return {
      redraw: () => {
        dirty = true
      },
      select,
      refresh: () => {
        info = o.info()
        const sg = JSON.stringify([
          [...info.rooms],
          [...info.people],
          o.people().map(q => [q.id, q.presence, q.avatar && 1]),
        ])
        if (sg !== lastSig) {
          lastSig = sg
          dirty = true
        }
        refreshCard()
      },
      focus: (wx, wy, z) => {
        cam.z = Math.max(1, Math.min(MAXZ, z))
        cam.x = wx
        cam.y = wy
        clampCam()
        dirty = true
      },
      screenPos: id => {
        const p = layout().get(id)
        return p ? [p[0], p[1]] : null
      },
      fit,
      reveal,
      zoomReset: () => {
        cam.z = 1
        clampCam()
        dirty = true
      },
      get zoom() {
        return cam.z
      },
      state: () => ({
        draws,
        z: +cam.z.toFixed(2),
        sel,
        shown: [...shown].map(([id, p]) => ({ id, x: Math.round(p.x), y: Math.round(p.y) })),
      }),
      toScreen: toS,
      hit: tap,
    }
  }
  return { create }
})()
