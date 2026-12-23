// Click-a-table games: the client half of src/lib/games. A map object type (pingpong now, foosball
// later) maps to a panel here. Clicking the table opens the panel and only watches; Join takes a
// paddle, Ready opts in. The seat, spectator and cleanup rules live on the server.
const Games = (() => {
  const REG = {
    pingpong: {
      title: 'Table tennis',
      hint: 'Play table tennis',
      wide: true,
      make: () => tableTennisPanel(),
    },
    race: {
      title: 'Avenue Rush',
      hint: 'Race',
      far: 'Walk to the racer',
      busy: 'Watch the race',
      wide: true,
      make: () =>
        AvenueRush.panel({
          el,
          send: m => api.send(m),
          myId: () => api.myId(),
          SFX,
          tone,
          knock,
          audio,
          muted: () => muted,
          reducedMotion,
        }),
    },
  }
  let api = null,
    objs = [],
    open = null,
    T = 32
  const WALK_KEYS = new Set([
    'w',
    'a',
    's',
    'd',
    'arrowup',
    'arrowdown',
    'arrowleft',
    'arrowright',
    ' ',
  ])
  const el = (tag, cls, text) => {
    const e = document.createElement(tag)
    if (cls) e.className = cls
    if (text !== undefined) e.textContent = text
    return e
  }
  const reducedMotion = () =>
    window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches

  // ---- sound (WebAudio, no assets) -------------------------------------------------------
  let actx = null,
    muted = false,
    noise = null
  try {
    muted = localStorage.getItem('vo-game-muted') === '1'
  } catch {
    /* storage may be blocked */
  }
  const audio = () => {
    if (muted || (!actx && navigator.userActivation && !navigator.userActivation.hasBeenActive))
      return null // browsers only allow sound after a click
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)()
      if (actx.state === 'suspended') actx.resume()
      if (!noise) {
        noise = actx.createBuffer(1, actx.sampleRate * 0.2, actx.sampleRate)
        const d = noise.getChannelData(0)
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
      }
      return actx
    } catch {
      return null
    }
  }
  const tone = (f, d, type = 'sine', vol = 0.06, slide = 0, delay = 0) => {
    const a = audio()
    if (!a) return
    try {
      const o = a.createOscillator(),
        g = a.createGain(),
        t = a.currentTime + delay
      o.type = type
      o.frequency.setValueAtTime(f, t)
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, f + slide), t + d)
      g.gain.setValueAtTime(vol, t)
      g.gain.exponentialRampToValueAtTime(0.0001, t + d)
      o.connect(g).connect(a.destination)
      o.start(t)
      o.stop(t + d + 0.02)
    } catch {
      /* audio is a bonus */
    }
  }
  /** A short filtered click: the "tock" of a celluloid ball. */
  const knock = (freq, vol, len = 0.05) => {
    const a = audio()
    if (!a) return
    try {
      const t = a.currentTime,
        src = a.createBufferSource(),
        bp = a.createBiquadFilter(),
        g = a.createGain()
      src.buffer = noise
      bp.type = 'bandpass'
      bp.frequency.value = freq
      bp.Q.value = 6
      g.gain.setValueAtTime(vol, t)
      g.gain.exponentialRampToValueAtTime(0.0001, t + len)
      src.connect(bp).connect(g).connect(a.destination)
      src.start(t)
      src.stop(t + len + 0.02)
      tone(freq * 0.55, len * 0.9, 'sine', vol * 0.5, -freq * 0.2)
    } catch {
      /* audio is a bonus */
    }
  }
  const SFX = {
    hit: (q = 0.6) => {
      knock(1700 + q * 900, 0.26 + q * 0.14, 0.04)
      tone(2300 + q * 600, 0.018, 'square', 0.025)
    },
    bounce: () => knock(2600, 0.14, 0.035),
    floor: () => knock(700, 0.08, 0.06),
    net: () => {
      knock(380, 0.16, 0.09)
      tone(140, 0.12, 'triangle', 0.05)
    },
    swish: () => knock(5200, 0.025, 0.09),
    point: () => {
      tone(523, 0.11, 'triangle', 0.05)
      tone(392, 0.18, 'triangle', 0.05, 0, 0.1)
    },
    mine: () => {
      tone(659, 0.1, 'triangle', 0.055)
      tone(880, 0.16, 'triangle', 0.055, 0, 0.09)
    },
    beep: () => tone(660, 0.09, 'square', 0.04),
    go: () => tone(990, 0.22, 'square', 0.045),
    win: () =>
      [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.18, 'triangle', 0.06, 0, i * 0.12)),
  }

  // ---- tiny 3D kit --------------------------------------------------------------------------
  const V = {
    sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
    mul: (a, k) => [a[0] * k, a[1] * k, a[2] * k],
    dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross: (a, b) => [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ],
    norm: a => {
      const l = Math.hypot(a[0], a[1], a[2]) || 1
      return [a[0] / l, a[1] / l, a[2] / l]
    },
    lerp: (a, b, k) => [
      a[0] + (b[0] - a[0]) * k,
      a[1] + (b[1] - a[1]) * k,
      a[2] + (b[2] - a[2]) * k,
    ],
  }
  /** A pinhole camera. p() maps a world point to [screenX, screenY, pixelsPerMetre, depth]. */
  function camera(eye, at, vfov, w, h) {
    const f = V.norm(V.sub(at, eye)),
      r = V.norm(V.cross(f, [0, 0, 1])),
      u = V.cross(r, f),
      fl = h / 2 / Math.tan(vfov / 2)
    return {
      eye,
      f,
      w,
      h,
      p(P) {
        const d = V.sub(P, eye),
          z = V.dot(d, f)
        if (z < 0.05) return null
        const s = fl / z
        return [w / 2 + V.dot(d, r) * s, h / 2 - V.dot(d, u) * s, s, z]
      },
      depth(P) {
        return V.dot(V.sub(P, eye), f)
      },
    }
  }
  const hermite = (p0, v0, p1, v1, dt, k) => {
    const k2 = k * k,
      k3 = k2 * k,
      a = 2 * k3 - 3 * k2 + 1,
      b = k3 - 2 * k2 + k,
      c = -2 * k3 + 3 * k2,
      d = k3 - k2
    return [0, 1, 2].map(i => a * p0[i] + b * dt * v0[i] + c * p1[i] + d * dt * v1[i])
  }
  const ease = k => 1 - Math.pow(1 - k, 3)
  /** Cuts a polygon at the camera's near plane, so shapes reaching behind the camera still draw. */
  const clip = (cam, pts, n = 0.1) => {
    const out = []
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i],
        b = pts[(i + 1) % pts.length],
        da = cam.depth(a),
        db = cam.depth(b)
      if (da >= n) out.push(a)
      if (da >= n !== db >= n) out.push(V.lerp(a, b, (n - da) / (db - da)))
    }
    return out
  }

  // ---- table tennis -------------------------------------------------------------------------
  // Mirrors src/lib/games/tabletennis.ts. Metres: x along the table (seat 0 stands at -x), y across, z up.
  const TT = {
    HL: 1.37,
    HW: 0.7625,
    NET: 0.1525,
    NO: 0.1525,
    R: 0.02,
    FLOOR: -0.76,
    PX: 1.67,
    RANGE: 1.3125,
    THICK: 0.035,
    SPEED: 5.5,
    KEY: 3.4,
    SWING: 0.34,
  }
  const SEAT_COL = ['#ff7a5c', '#5aa6ff'],
    SEAT_DEEP = ['#c4472d', '#2f6fc4']
  const FONT = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
  const VIEWS = {
    0: { eye: [-TT.HL - 1.9, 0, 1.02], at: [0.4, 0, -0.1], fov: 44 },
    1: { eye: [TT.HL + 1.9, 0, 1.02], at: [-0.4, 0, -0.1], fov: 44 },
    // Spectators watch from behind an end too (higher, like a broadcast camera), never side-on.
    watch0: { eye: [-TT.HL - 2.9, 0, 2.05], at: [0.3, 0, -0.12], fov: 42 },
    watch1: { eye: [TT.HL + 2.9, 0, 2.05], at: [-0.3, 0, -0.12], fov: 42 },
  }
  /** Which end of the table a camera stands behind. */
  const endOf = k => (k === 1 || k === 'watch1' ? 1 : 0)
  const WHY = {
    miss: 'Missed it',
    out: 'Long',
    net: 'Into the net',
    side: 'Short, own side',
    serve: 'Serve fault',
    double: 'Two bounces',
  }
  const DELAY = 0.065 // render this far behind the newest server frame, so 30 Hz frames look smooth

  function tableTennisPanel() {
    let root,
      cv,
      cx,
      ui = {},
      st = null,
      raf = 0,
      alive = true,
      ro = null
    let W = 0,
      H = 0,
      dpr = 1
    // timeline
    let clockOff = null,
      keys = [],
      pads = [],
      lastEv = 0,
      pendingEv = [],
      swingAt = [-9, -9],
      trail = [],
      contacts = []
    // local feel
    let aimY = null,
      keyDir = 0,
      myY = 0,
      lastAim = 0,
      sentAim = null,
      lastUnlock = 0,
      mouseQuiet = null
    // camera
    let camKey = 'watch0',
      camFrom = null,
      camBlend = 1,
      sway = 0,
      watchEnd = 0
    // effects
    let fx = [],
      confetti = [],
      shake = 0,
      callout = null,
      netWobble = 0,
      scorePop = [0, 0],
      lastPhase = '',
      lastCount = 0
    const me = () => api.myId()
    const mySeat = () => (st ? st.seats.indexOf(me()) : -1)
    const serverNow = () => performance.now() / 1000 - (clockOff || 0)
    const renderT = () => serverNow() - DELAY

    function mount(host) {
      root = host
      root.classList.add('g-tt')
      ui.seats = el('div', 'g-seats')
      ui.l = el('span', 'g-seat')
      ui.r = el('span', 'g-seat')
      ui.lvl = el('span', 'g-lvlchip')
      ui.seats.append(ui.l, ui.lvl, ui.r)
      ui.stage = el('div', 'g-stage')
      cv = el('canvas', 'g-court')
      cv.tabIndex = 0
      cv.setAttribute('role', 'img')
      cv.setAttribute('aria-label', 'Table tennis table')
      cx = cv.getContext('2d', { alpha: false })
      ui.stage.append(cv)
      ui.status = el('div', 'g-status')
      ui.status.setAttribute('role', 'status')
      ui.status.setAttribute('aria-live', 'polite')
      ui.acts = el('div', 'g-acts')
      // The controls, big and first: arrows move, Space hits. Mouse and touch are extras.
      ui.keys = el('div', 'g-keys')
      ui.keys.innerHTML =
        '<span><kbd class="wide">Mouse</kbd> or <kbd aria-label="Left arrow">←</kbd><kbd aria-label="Right arrow">→</kbd> move</span><span class="g-dot">·</span><span><kbd class="wide">Click</kbd> or <kbd class="wide">Space</kbd> hit</span>'
      ui.lock = el('button', 'g-btn g-lock', 'Lock mouse')
      ui.lock.title = 'Keep the mouse in the game for full-speed play. Esc releases it.'
      ui.lock.onclick = () => {
        try {
          cv.requestPointerLock()
        } catch {
          /* not allowed here */
        }
      }
      ui.keys.append(ui.lock)
      ui.help = el(
        'div',
        'g-help',
        'Hit the ball just after it bounces on your side. The bat follows the mouse anywhere over the game; touch works too.'
      )
      root.append(ui.seats, ui.stage, ui.keys, ui.status, ui.acts, ui.help)
      cv.addEventListener('pointermove', e => aimAt(e))
      document.addEventListener('pointerlockchange', () => {
        ui.lock.textContent =
          document.pointerLockElement === cv ? 'Mouse locked · Esc to release' : 'Lock mouse'
        if (!document.pointerLockElement) lastUnlock = performance.now()
      })
      cv.addEventListener('pointerdown', e => {
        if (e.button > 0) return
        cv.focus({ preventScroll: true })
        if (e.pointerType !== 'mouse') aimAt(e)
        swing()
      })
      cv.style.touchAction = 'none'
      ro = new ResizeObserver(size)
      ro.observe(ui.stage)
      size()
      raf = requestAnimationFrame(frame)
    }
    function size() {
      const b = ui.stage.getBoundingClientRect()
      if (!b.width) return
      // Crisp at any density: draw at device pixels, capped near 4K so a huge screen stays smooth.
      dpr = Math.min(3, window.devicePixelRatio || 1)
      const max = 3840 * 2160,
        px = b.width * b.height * dpr * dpr
      if (px > max) dpr *= Math.sqrt(max / px)
      W = Math.round(b.width * dpr)
      H = Math.round(b.height * dpr)
      if (cv.width !== W || cv.height !== H) {
        cv.width = W
        cv.height = H
      }
    }

    // ---- input ------------------------------------------------------------------------------
    const playing = () =>
      st && mySeat() >= 0 && (st.phase === 'playing' || st.phase === 'countdown')
    function baseCam() {
      const v = VIEWS[mySeat() >= 0 ? mySeat() : 'watch' + watchEnd]
      return camera(v.eye, v.at, fovFor(v.fov), W, H)
    }
    /** Screen pixels per metre sideways at your bat, and the screen x of the table's centre line there. */
    function batScale() {
      const s = mySeat(),
        sg = s === 0 ? -1 : 1,
        c = baseCam(),
        a = c.p([sg * TT.PX, -1, 0.2]),
        z = c.p([sg * TT.PX, 1, 0.2])
      return a && z ? { x0: (a[0] + z[0]) / 2, k: (z[0] - a[0]) / 2 } : null
    }
    function aimAt(e) {
      if (!playing() || !W) return
      // Keys win while held. After using them, the mouse only takes the bat back once it really moves,
      // so a resting hand or a nudge of the trackpad never yanks the bat across the table.
      if (keyDir) return
      if (mouseQuiet) {
        if (document.pointerLockElement === cv) mouseQuiet.d += Math.abs(e.movementX || 0)
        else {
          mouseQuiet.x ??= e.clientX
          mouseQuiet.d = Math.abs(e.clientX - mouseQuiet.x)
        }
        if (mouseQuiet.d < 24) return
        mouseQuiet = null
      }
      const m = batScale()
      if (!m) return
      if (document.pointerLockElement === cv)
        aimY =
          (aimY ?? myY) +
          (((e.movementX || 0) * (W / cv.getBoundingClientRect().width)) / m.k) * 1.15 // relative, full speed
      else {
        const b = cv.getBoundingClientRect(),
          sx = (e.clientX - b.left) * (W / b.width)
        aimY = ((sx - m.x0) / m.k) * 1.15
      } // anywhere over the game, edge to edge
      aimY = Math.max(-TT.RANGE, Math.min(TT.RANGE, aimY))
      myY = aimY // the bat is where the hand is: no lag on your own screen
      sendAim()
    }
    function sendAim(force) {
      const now = performance.now()
      if (
        aimY === null ||
        (!force && now - lastAim < 20) ||
        (sentAim !== null && Math.abs(aimY - sentAim) < 0.005)
      )
        return
      lastAim = now
      sentAim = aimY
      api.send({ t: 'ginput', y: Math.round(aimY * 1000) / 1000 })
    }
    function swing() {
      if (!playing()) return
      const s = mySeat(),
        rt = renderT()
      if (rt - swingAt[s] < 0.42) return
      swingAt[s] = rt
      SFX.swish()
      api.send({
        t: 'ginput',
        swing: true,
        at: Math.round(rt * 1000) / 1000,
        py: Math.round(myY * 1000) / 1000,
      })
    }
    function key(e, down) {
      if (mySeat() < 0 || !st) return false
      const k = e.key.toLowerCase()
      if (k === ' ') {
        if (down && !e.repeat) swing()
        return playing()
      }
      const d = k === 'a' || k === 'arrowleft' ? -1 : k === 'd' || k === 'arrowright' ? 1 : 0
      if (!d) return false
      // Screen left/right to world y depends on which end you play from.
      const world = mySeat() === 0 ? -d : d
      const nd = down ? world : keyDir === world ? 0 : keyDir
      // The keys move your bat on your screen and the server follows that spot, exactly like the
      // mouse: one source of truth, so the bat never snaps back mid-move.
      if (nd !== keyDir) {
        keyDir = nd
        aimY = myY
        mouseQuiet = { x: null, d: 0 }
        sendAim(true)
      }
      return true
    }

    // ---- state from the server ------------------------------------------------------------------
    function onState(s) {
      const first = !st,
        seatBefore = st ? st.seats.indexOf(me()) : -1
      st = s
      const off = performance.now() / 1000 - s.t
      // Track the smallest offset (least network delay), drifting up slowly in case the clocks wander.
      if (clockOff === null || Math.abs(off - clockOff) > 0.6) clockOff = off
      else clockOff = Math.min(clockOff + 0.0015, off)
      const b = s.ball
      pads.push({ t: s.t, pad: s.pad })
      while (pads.length > 40) pads.shift()
      for (const e of s.ev)
        if (e.n > lastEv) {
          lastEv = e.n
          if ((e.k === 'hit' || e.k === 'serve') && e.p) {
            contacts.push({ s: e.s, t: e.t, p: e.p })
            if (contacts.length > 8) contacts.shift()
          }
          if (e.p && e.k !== 'point')
            addKey({
              t: e.t,
              p: e.p,
              vi: e.vi || e.v || [0, 0, 0],
              v: e.v || [0, 0, 0],
              held: false,
              ev: true,
              hit: e.k === 'hit',
            })
          if (first) continue // do not replay old sounds when the panel opens
          if (e.k === 'swing') {
            if (Math.abs(swingAt[e.s] - e.t) > 0.3 || e.s !== mySeat()) swingAt[e.s] = e.t
            continue
          }
          pendingEv.push(e)
        }
      // the frame itself goes in after its events, so a rewound hit never removes it
      addKey({
        t: s.t,
        p: [b[0], b[1], b[2]],
        vi: [b[3], b[4], b[5]],
        v: [b[3], b[4], b[5]],
        held: s.mode === 'serve' || s.mode === 'idle',
      })
      const seat = s.seats.indexOf(me())
      if (seat !== seatBefore || first) setView(seat >= 0 ? seat : 'watch' + watchEnd, first)
      if (seat < 0) {
        aimY = null
        keyDir = 0
      }
      if (!first) {
        if (s.phase === 'countdown') {
          const n = Math.ceil(s.timer)
          if (n !== lastCount && n > 0) SFX.beep()
          lastCount = n
        }
        if (s.phase === 'countdown' && lastPhase !== 'countdown' && seat >= 0)
          cv.focus({ preventScroll: true }) // Space swings, never presses a button
        if (s.phase === 'playing' && lastPhase === 'countdown') SFX.go()
        if (s.phase === 'waiting' && lastPhase && lastPhase !== 'waiting') {
          keys = []
          trail = []
        }
      }
      if (s.phase === 'countdown' && lastPhase !== 'countdown') {
        confetti = []
      }
      lastPhase = s.phase
      cv.setAttribute(
        'aria-label',
        'Table tennis, ' +
          (s.names[0] || 'open seat') +
          ' ' +
          s.score[0] +
          ', ' +
          (s.names[1] || 'open seat') +
          ' ' +
          s.score[1]
      )
      label()
      buttons()
    }
    function addKey(k) {
      // A hit can be placed in the recent past (lag compensation): frames after it showed the old flight.
      if (k.hit) keys = keys.filter(q => q.ev || q.t <= k.t)
      let i = keys.length
      while (i > 0 && keys[i - 1].t > k.t) i--
      if (keys[i - 1] && Math.abs(keys[i - 1].t - k.t) < 1e-4 && !k.ev) return // same moment as an event: keep the event
      keys.splice(i, 0, k)
      const cut = k.t - 2
      while (keys.length > 2 && keys[0].t < cut) keys.shift()
    }
    function setView(k, instant) {
      if (k === camKey && !instant) return
      camFrom = instant ? null : curView()
      camKey = k
      camBlend = instant ? 1 : 0
    }
    function fovFor(f) {
      const asp = W / Math.max(1, H)
      const needH = (66 * Math.PI) / 180
      const v = (f * Math.PI) / 180
      return Math.max(v, 2 * Math.atan(Math.tan(needH / 2) / Math.max(0.5, asp)))
    }
    function curView() {
      const v = VIEWS[camKey],
        k = ease(Math.min(1, camBlend))
      if (!camFrom || k >= 1) return { eye: v.eye, at: v.at, fov: v.fov }
      return {
        eye: V.lerp(camFrom.eye, v.eye, k),
        at: V.lerp(camFrom.at, v.at, k),
        fov: camFrom.fov + (v.fov - camFrom.fov) * k,
      }
    }

    // ---- where things are at render time ---------------------------------------------------------
    function ballAt(t) {
      if (!keys.length) return null
      if (t <= keys[0].t) return keys[0].p
      for (let i = keys.length - 1; i >= 0; i--) {
        const A = keys[i]
        if (A.t > t) continue
        const B = keys[i + 1]
        if (!B) {
          // past the newest frame: carry on along the flight for a moment
          const dt = Math.min(0.12, t - A.t)
          if (A.held) return A.p
          return [
            A.p[0] + A.v[0] * dt,
            A.p[1] + A.v[1] * dt,
            Math.max(TT.FLOOR + TT.R, A.p[2] + A.v[2] * dt - 4.9 * dt * dt),
          ]
        }
        const span = B.t - A.t
        if (span <= 1e-6) return B.p
        const k = (t - A.t) / span
        if (Math.hypot(B.p[0] - A.p[0], B.p[1] - A.p[1], B.p[2] - A.p[2]) > 0.8 && span < 0.1)
          return k < 0.5 ? A.p : B.p // a reset, not a flight
        if (A.held || B.held) return V.lerp(A.p, B.p, k)
        return hermite(A.p, A.v, B.p, B.vi, span, k)
      }
      return keys[keys.length - 1].p
    }
    function padsAt(t) {
      if (!pads.length)
        return [
          [0, 0.22],
          [0, 0.22],
        ]
      let a = pads[0],
        b = pads[0]
      for (let i = pads.length - 1; i >= 0; i--) {
        if (pads[i].t <= t) {
          a = pads[i]
          b = pads[i + 1] || pads[i]
          break
        }
      }
      const k = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 1
      return [0, 1].map(s => [
        a.pad[s][0] + (b.pad[s][0] - a.pad[s][0]) * k,
        a.pad[s][1] + (b.pad[s][1] - a.pad[s][1]) * k,
      ])
    }

    // ---- frame ------------------------------------------------------------------------------------
    let lt = performance.now()
    function frame(now) {
      if (!alive) return
      raf = requestAnimationFrame(frame)
      const dt = Math.min(0.05, (now - lt) / 1000)
      lt = now
      if (!W) {
        size()
        if (!W) return
      }
      const rt = renderT(),
        seat = mySeat()
      // my paddle moves straight away on my screen; the server's copy catches up
      if (st && seat >= 0) {
        const srv = padsAt(rt)[seat][0]
        if (keyDir) aimY = myY = Math.max(-TT.RANGE, Math.min(TT.RANGE, myY + keyDir * TT.KEY * dt))
        else if (aimY !== null) myY = aimY
        else myY += (srv - myY) * Math.min(1, dt * 8)
        if (Math.abs(myY - srv) > 0.45 && aimY === null) myY = srv
        myY = Math.max(-TT.RANGE, Math.min(TT.RANGE, myY))
        if (playing()) sendAim()
      }
      // events land when the ball gets there on this screen, so sound matches sight
      pendingEv = pendingEv.filter(e => {
        if (e.t > rt + 0.01) return true
        react(e)
        return false
      })
      camBlend = Math.min(1, camBlend + dt / 0.9)
      draw(rt, dt)
    }
    function react(e) {
      const seat = mySeat(),
        rm = reducedMotion()
      if (e.k === 'hit' || e.k === 'serve') {
        SFX.hit(e.q ?? 0.5)
        if (e.p) {
          fx.push({ k: 'flash', p: e.p, c: SEAT_COL[e.s], t: 0, life: 0.22 })
          if (e.v) fx.push({ k: 'spin', p: e.p, v: e.v, top: (e.q ?? 0.5) > 0.3, t: 0, life: 0.35 })
        }
        if (!rm && (e.q || 0) > 0.85 && e.s !== seat) shake = Math.max(shake, 5)
      } else if (e.k === 'bounce') {
        SFX.bounce()
        if (e.p) fx.push({ k: 'ring', p: e.p, t: 0, life: 0.45 })
      } else if (e.k === 'floor') SFX.floor()
      else if (e.k === 'net') {
        SFX.net()
        netWobble = 1
      } else if (e.k === 'point') {
        const mine = e.s === seat
        mine ? SFX.mine() : SFX.point()
        scorePop[e.s] = 1
        callout = {
          title:
            seat >= 0
              ? mine
                ? 'Your point'
                : 'Their point'
              : 'Point ' + (st.names[e.s] || 'Player'),
          sub: WHY[e.why] || '',
          c: SEAT_COL[e.s],
          t: 0,
        }
      } else if (e.k === 'win') {
        SFX.win()
        if (!rm) burstConfetti(e.s)
      }
    }
    function burstConfetti(s) {
      const cols = [SEAT_COL[s], '#ffd27a', '#3ddc97', '#ffffff', '#6c8cff']
      for (let i = 0; i < 160; i++)
        confetti.push({
          x: W * (0.3 + Math.random() * 0.4),
          y: H * 0.35,
          vx: (Math.random() - 0.5) * W * 0.9,
          vy: -(Math.random() * 0.7 + 0.3) * H,
          r: Math.random() * 6.3,
          vr: (Math.random() - 0.5) * 12,
          c: cols[i % cols.length],
          life: 2.6 + Math.random(),
        })
    }

    // ---- drawing ------------------------------------------------------------------------------------
    function draw(rt, dt) {
      const view = curView(),
        seat = mySeat()
      const swayT = seat >= 0 ? myY * 0.22 : 0
      sway += (swayT - sway) * Math.min(1, dt * 3)
      let eye = view.eye
      if (seat >= 0 && camKey === seat) eye = [eye[0], eye[1] + sway, eye[2]]
      if (shake > 0.05) {
        const k = shake * 0.002
        eye = [
          eye[0] + (Math.random() - 0.5) * k,
          eye[1] + (Math.random() - 0.5) * k,
          eye[2] + (Math.random() - 0.5) * k,
        ]
        shake *= Math.pow(0.002, dt)
      } else shake = 0
      const cam = camera(
        eye,
        [view.at[0], view.at[1] + sway * 0.5, view.at[2]],
        fovFor(view.fov),
        W,
        H
      )
      const P = (x, y, z) => cam.p([x, y, z])
      const poly = (pts, fill, stroke, lw) => {
        const q = clip(cam, pts).map(p => cam.p(p))
        if (q.length < 3 || q.some(v => !v)) return null
        cx.beginPath()
        q.forEach((v, i) => (i ? cx.lineTo(v[0], v[1]) : cx.moveTo(v[0], v[1])))
        cx.closePath()
        if (fill) {
          cx.fillStyle = fill
          cx.fill()
        }
        if (stroke) {
          cx.strokeStyle = stroke
          cx.lineWidth = lw || 1
          cx.stroke()
        }
        return q
      }

      room(cam)
      const b = st && keys.length ? ballAt(rt) : [0, 0, 0.35]
      const pd = st
        ? padsAt(rt)
        : [
            [0, 0.22],
            [0, 0.22],
          ]
      if (seat >= 0) pd[seat] = [myY, pd[seat][1]]
      const showBall = (!!st && st.phase === 'playing') || (st && st.phase === 'over')

      // what the table hides: things below or behind it from where the camera is
      const hidden = p => {
        if (p[2] >= 0) {
          const inside = Math.abs(p[0]) <= TT.HL && Math.abs(p[1]) <= TT.HW
          if (inside) return false
        }
        const e = cam.eye
        if (p[2] >= e[2]) return false
        const k = e[2] / (e[2] - p[2])
        if (k <= 0 || k >= 1) return false
        const x = e[0] + (p[0] - e[0]) * k,
          y = e[1] + (p[1] - e[1]) * k
        return Math.abs(x) <= TT.HL && Math.abs(y) <= TT.HW
      }
      const items = []
      const players = st ? [0, 1].filter(s => st.seats[s] !== null) : []
      // A player at the camera's end is just in front of it: yourself as your arm and bat, the near
      // player as a see-through figure for spectators. The far player is drawn in full.
      players.forEach(s => {
        const near = s === endOf(camKey),
          mode = !near ? 'full' : seat === s ? 'arm' : 'ghost',
          sg = s ? 1 : -1
        items.push({
          p:
            mode === 'full'
              ? [sg * (TT.PX + 0.36), pd[s][0], -0.3]
              : [sg * TT.PX, pd[s][0], pd[s][1]],
          draw: () => figure(cam, s, pd[s], rt, dt, mode),
        })
      })
      if (showBall) items.push({ p: b, bias: -0.06, draw: () => ball(cam, b), ball: true })

      const before = items.filter(i => hidden(i.p)),
        after = items.filter(i => !hidden(i.p))
      const byDepth = (a, c) => cam.depth(c.p) + (c.bias || 0) - cam.depth(a.p) - (a.bias || 0)
      before.sort(byDepth).forEach(i => i.draw())
      table(cam, poly, P)
      if (showBall) shadow(cam, b)
      fx.filter(f => f.k === 'ring').forEach(f => ring(cam, f))
      // the net splits what is left into the far and near side of it
      const camSide = Math.sign(cam.eye[0]) || -1
      const far = after.filter(i => Math.sign(i.p[0]) !== camSide),
        near = after.filter(i => Math.sign(i.p[0]) === camSide)
      far.sort(byDepth).forEach(i => i.draw())
      net(cam, poly, dt)
      near.sort(byDepth).forEach(i => i.draw())
      fx.filter(f => f.k === 'flash').forEach(f => flash(cam, f))
      fx.filter(f => f.k === 'spin').forEach(f => spinCue(cam, f))
      fx.forEach(f => (f.t += dt))
      fx = fx.filter(f => f.t < f.life)
      names(cam, pd)
      hud(rt, dt)
    }

    function room(cam) {
      const g = cx.createLinearGradient(0, 0, 0, H)
      g.addColorStop(0, '#0b0e1b')
      g.addColorStop(0.55, '#151a30')
      g.addColorStop(1, '#1b2140')
      cx.fillStyle = g
      cx.fillRect(0, 0, W, H)
      // floor: a sports court in the Game Room's green, a soft pool of light under the table
      const F = TT.FLOOR,
        q = clip(cam, [
          [-9, -7, F],
          [9, -7, F],
          [9, 7, F],
          [-9, 7, F],
        ]).map(p => cam.p(p))
      if (q.length > 2 && q.every(Boolean)) {
        cx.beginPath()
        q.forEach((v, i) => (i ? cx.lineTo(v[0], v[1]) : cx.moveTo(v[0], v[1])))
        cx.closePath()
        cx.fillStyle = '#121729'
        cx.fill()
      }
      const c = cam.p([0, 0, F])
      if (c) {
        const r = c[2] * 3.2,
          lg = cx.createRadialGradient(c[0], c[1], 0, c[0], c[1], r)
        lg.addColorStop(0, 'rgba(108,140,255,.16)')
        lg.addColorStop(0.6, 'rgba(108,140,255,.05)')
        lg.addColorStop(1, 'rgba(108,140,255,0)')
        cx.fillStyle = lg
        cx.fillRect(0, 0, W, H)
      }
      cx.lineWidth = Math.max(1, dpr * 0.8)
      for (let x = -6; x <= 6; x += 0.5) line(cam, [x, -5, F], [x, 5, F], 'rgba(140,160,255,.05)')
      for (let y = -5; y <= 5; y += 0.5) line(cam, [-6, y, F], [6, y, F], 'rgba(140,160,255,.05)')
      const cw = 2.6,
        cl = 4.4
      cx.lineWidth = Math.max(1.5, dpr * 1.6)
      ;[
        [
          [-cl, -cw],
          [cl, -cw],
        ],
        [
          [cl, -cw],
          [cl, cw],
        ],
        [
          [cl, cw],
          [-cl, cw],
        ],
        [
          [-cl, cw],
          [-cl, -cw],
        ],
      ].forEach(([a, b]) => line(cam, [a[0], a[1], F], [b[0], b[1], F], 'rgba(61,220,151,.35)'))
    }
    function line(cam, a, b, col) {
      // clip to in front of the camera
      let A = a,
        B = b
      const da = cam.depth(A),
        db = cam.depth(B),
        n = 0.1
      if (da < n && db < n) return
      if (da < n) A = V.lerp(A, B, (n - da) / (db - da))
      else if (db < n) B = V.lerp(B, A, (n - db) / (da - db))
      const p = cam.p(A),
        q = cam.p(B)
      if (!p || !q) return
      cx.strokeStyle = col
      cx.beginPath()
      cx.moveTo(p[0], p[1])
      cx.lineTo(q[0], q[1])
      cx.stroke()
    }
    function table(cam, poly, P) {
      const { HL, HW, THICK: th, FLOOR: F } = TT
      // floor shadow
      const sh = cam.p([0, 0, F])
      if (sh) {
        const pts = [
          [-HL - 0.1, -HW - 0.1, F],
          [HL + 0.1, -HW - 0.1, F],
          [HL + 0.1, HW + 0.1, F],
          [-HL - 0.1, HW + 0.1, F],
        ]
        cx.save()
        cx.filter = 'blur(' + Math.round(sh[2] * 0.12) + 'px)'
        poly(pts, 'rgba(0,0,0,.5)')
        cx.restore()
        cx.filter = 'none'
      }
      // legs and frame
      const legW = 0.05
      for (const lx of [-HL + 0.28, HL - 0.28])
        for (const ly of [-HW + 0.14, HW - 0.14]) {
          const top = P(lx, ly, -th),
            bot = P(lx, ly, F)
          if (!top || !bot) continue
          cx.strokeStyle = '#2a3148'
          cx.lineWidth = (legW * (top[2] + bot[2])) / 2
          cx.lineCap = 'round'
          cx.beginPath()
          cx.moveTo(top[0], top[1])
          cx.lineTo(bot[0], bot[1])
          cx.stroke()
          cx.lineCap = 'butt'
        }
      poly(
        [
          [-HL + 0.25, -0.04, -th - 0.02],
          [HL - 0.25, -0.04, -th - 0.02],
          [HL - 0.25, 0.04, -th - 0.02],
          [-HL + 0.25, 0.04, -th - 0.02],
        ],
        '#232a40'
      )
      // slab sides that face the camera
      const e = cam.eye,
        side = '#1b5e3c'
      if (e[0] < -HL)
        poly(
          [
            [-HL, -HW, 0],
            [-HL, HW, 0],
            [-HL, HW, -th],
            [-HL, -HW, -th],
          ],
          side
        )
      if (e[0] > HL)
        poly(
          [
            [HL, -HW, 0],
            [HL, HW, 0],
            [HL, HW, -th],
            [HL, -HW, -th],
          ],
          side
        )
      if (e[1] < -HW)
        poly(
          [
            [-HL, -HW, 0],
            [HL, -HW, 0],
            [HL, -HW, -th],
            [-HL, -HW, -th],
          ],
          '#174f33'
        )
      if (e[1] > HW)
        poly(
          [
            [-HL, HW, 0],
            [HL, HW, 0],
            [HL, HW, -th],
            [-HL, HW, -th],
          ],
          '#174f33'
        )
      // top, lit from above
      const top = poly(
        [
          [-HL, -HW, 0],
          [HL, -HW, 0],
          [HL, HW, 0],
          [-HL, HW, 0],
        ],
        '#2a8a57'
      )
      if (top) {
        const c = P(0, 0, 0)
        if (c) {
          const g = cx.createRadialGradient(c[0], c[1] - c[2] * 0.2, 0, c[0], c[1], c[2] * 1.9)
          g.addColorStop(0, 'rgba(255,255,255,.16)')
          g.addColorStop(1, 'rgba(255,255,255,0)')
          cx.save()
          cx.beginPath()
          top.forEach((v, i) => (i ? cx.lineTo(v[0], v[1]) : cx.moveTo(v[0], v[1])))
          cx.closePath()
          cx.clip()
          cx.fillStyle = g
          cx.fillRect(0, 0, W, H)
          cx.restore()
        }
      }
      // white lines: 2 cm edges and the 3 mm centre line, as thin quads so they shrink with distance
      const L = '#eef3f0',
        w = 0.02,
        z = 0.0005
      poly(
        [
          [-HL, -HW, z],
          [HL, -HW, z],
          [HL, -HW + w, z],
          [-HL, -HW + w, z],
        ],
        L
      )
      poly(
        [
          [-HL, HW - w, z],
          [HL, HW - w, z],
          [HL, HW, z],
          [-HL, HW, z],
        ],
        L
      )
      poly(
        [
          [-HL, -HW, z],
          [-HL + w, -HW, z],
          [-HL + w, HW, z],
          [-HL, HW, z],
        ],
        L
      )
      poly(
        [
          [HL - w, -HW, z],
          [HL, -HW, z],
          [HL, HW, z],
          [HL - w, HW, z],
        ],
        L
      )
      poly(
        [
          [-HL, -0.0015, z],
          [HL, -0.0015, z],
          [HL, 0.0015, z],
          [-HL, 0.0015, z],
        ],
        'rgba(238,243,240,.8)'
      )
      // a bright lip along the edge nearest the camera
      cx.lineWidth = Math.max(1, dpr)
      const lipA = e[0] < 0 ? -HL : HL
      line(cam, [lipA, -HW, 0], [lipA, HW, 0], 'rgba(255,255,255,.35)')
    }
    function net(cam, poly, dt) {
      const { HW, NO, NET: h } = TT,
        y0 = -HW - NO,
        y1 = HW + NO,
        wob = netWobble * Math.sin(performance.now() / 30) * 0.01
      netWobble = Math.max(0, netWobble - dt * 2.5)
      poly(
        [
          [0, y0, 0],
          [0, y1, 0],
          [wob, y1, h],
          [wob, y0, h],
        ],
        'rgba(18,22,38,.42)'
      )
      cx.lineWidth = Math.max(0.6, dpr * 0.5)
      for (let y = y0; y <= y1 + 1e-6; y += 0.05)
        line(cam, [0, y, 0], [wob, y, h], 'rgba(220,228,240,.16)')
      for (let z = 0.03; z < h; z += 0.03)
        line(cam, [wob, y0, z], [wob, y1, z], 'rgba(220,228,240,.16)')
      poly(
        [
          [wob, y0, h - 0.015],
          [wob, y1, h - 0.015],
          [wob, y1, h + 0.002],
          [wob, y0, h + 0.002],
        ],
        '#f4f6fb'
      )
      for (const y of [y0, y1]) {
        const a = cam.p([0, y, -0.03]),
          b = cam.p([0, y, h + 0.01])
        if (a && b) {
          cx.strokeStyle = '#3a4260'
          cx.lineWidth = 0.025 * a[2]
          cx.lineCap = 'round'
          cx.beginPath()
          cx.moveTo(a[0], a[1])
          cx.lineTo(b[0], b[1])
          cx.stroke()
          cx.lineCap = 'butt'
        }
      }
    }
    function shadow(cam, b) {
      const over = Math.abs(b[0]) <= TT.HL && Math.abs(b[1]) <= TT.HW && b[2] >= -0.01,
        z0 = over ? 0.001 : TT.FLOOR + 0.001,
        h = Math.max(0, b[2] - z0)
      const c = cam.p([b[0], b[1], z0])
      if (!c) return
      const r = TT.R * (1.15 + h * 1.6) * c[2],
        a = 0.5 / (1 + h * 4)
      // a flattened ellipse in the plane: squash by how steeply the camera looks down
      const up = cam.p([b[0] + 0.05, b[1], z0]),
        side = cam.p([b[0], b[1] + 0.05, z0])
      if (!up || !side) return
      const ry = Math.max(
        0.25,
        Math.min(
          1,
          Math.abs(up[1] - c[1]) /
            Math.max(1e-3, Math.hypot(up[0] - c[0], up[1] - c[1]) + Math.abs(side[1] - c[1]))
        )
      )
      const g = cx.createRadialGradient(c[0], c[1], 0, c[0], c[1], r * 1.4)
      g.addColorStop(0, `rgba(0,0,0,${a})`)
      g.addColorStop(1, 'rgba(0,0,0,0)')
      cx.save()
      cx.translate(c[0], c[1])
      cx.scale(1, Math.max(0.35, ry * 1.6))
      cx.translate(-c[0], -c[1])
      cx.fillStyle = g
      cx.beginPath()
      cx.arc(c[0], c[1], r * 1.4, 0, 7)
      cx.fill()
      cx.restore()
    }
    function ball(cam, b) {
      // a short trail makes fast balls readable
      trail.push(b)
      if (trail.length > 7) trail.shift()
      for (let i = 0; i < trail.length - 1; i++) {
        const q = cam.p(trail[i])
        if (!q) continue
        const a = (i + 1) / trail.length
        cx.fillStyle = `rgba(255,236,200,${a * 0.18})`
        cx.beginPath()
        cx.arc(q[0], q[1], Math.max(1.5 * dpr, TT.R * q[2]) * (0.5 + a * 0.5), 0, 7)
        cx.fill()
      }
      const c = cam.p(b)
      if (!c) return
      const r = Math.max(2.2 * dpr, TT.R * c[2])
      const g = cx.createRadialGradient(c[0] - r * 0.35, c[1] - r * 0.4, r * 0.1, c[0], c[1], r)
      g.addColorStop(0, '#ffffff')
      g.addColorStop(0.55, '#fbf3e6')
      g.addColorStop(1, '#d9c7aa')
      cx.fillStyle = g
      cx.beginPath()
      cx.arc(c[0], c[1], r, 0, 7)
      cx.fill()
      cx.strokeStyle = 'rgba(0,0,0,.18)'
      cx.lineWidth = Math.max(0.5, r * 0.08)
      cx.stroke()
    }
    /** The bat, in 3D: a rubber-faced blade on a wooden handle that winds up, strikes and follows through. */
    // ---- players and bats ------------------------------------------------------------------------
    // Procedural, stylized people built from capsules and spheres: legs that shuffle sideways, a torso
    // that coils and turns, a hitting arm holding a regulation-size bat, and a forehand with backswing,
    // contact and follow-through. At the moment of contact the bat is pulled onto the ball.
    const SKIN = ['#e7bd98', '#c48a66'],
      HAIR = ['#3b2a20', '#1d1a28'],
      SHORTS = '#252b44',
      SHOE = '#eef0f6',
      SOLE = '#9aa3bd'
    const POSE = {
      // o = [forward, right, up] of the blade centre from the hitting spot
      ready: { o: [-0.04, 0.04, -0.08], yaw: -0.35, tilt: 0.25 },
      back: { o: [-0.32, 0.1, -0.13], yaw: -1.1, tilt: 0.05 },
      contact: { o: [0, 0, 0], yaw: 0, tilt: 0.35 },
      follow: { o: [0.2, -0.42, 0.42], yaw: 1.3, tilt: 0.55 },
    }
    const mixPose = (a, b, k) => ({
      o: V.lerp(a.o, b.o, k),
      yaw: a.yaw + (b.yaw - a.yaw) * k,
      tilt: a.tilt + (b.tilt - a.tilt) * k,
    })
    const frameOf = s => ({
      sg: s ? 1 : -1,
      f: [s ? -1 : 1, 0, 0],
      r: [0, s ? 1 : -1, 0],
      u: [0, 0, 1],
    })
    const at3 = (F, o) => V.add(V.add(V.mul(F.f, o[0]), V.mul(F.r, o[1])), V.mul(F.u, o[2]))
    /** Where the swing is at render time: wind-up before contact, whip through it, follow through, recover. */
    function swingPose(s, rt) {
      const ts = swingAt[s],
        c = contacts.filter(q => q.s === s && q.t >= ts - 0.05 && q.t <= ts + 0.45).pop()
      const tc = c ? c.t : ts + 0.14,
        pre = Math.max(0.13, tc - ts),
        t0 = tc - pre
      let pose = POSE.ready
      if (rt >= t0 && rt < tc) {
        const k = (rt - t0) / pre
        pose =
          k < 0.55
            ? mixPose(POSE.ready, POSE.back, ease(k / 0.55))
            : mixPose(POSE.back, POSE.contact, Math.pow((k - 0.55) / 0.45, 1.7))
      } else if (rt >= tc && rt < tc + 0.26)
        pose = mixPose(POSE.contact, POSE.follow, ease((rt - tc) / 0.26))
      else if (rt >= tc + 0.26 && rt < tc + 0.62) {
        const k = (rt - tc - 0.26) / 0.36
        pose = mixPose(POSE.follow, POSE.ready, k * k * (3 - 2 * k))
      }
      return { pose, c, tc }
    }
    function batAt(s, pd, rt) {
      const F = frameOf(s),
        A = [F.sg * TT.PX, pd[0], pd[1] + 0.02],
        sw = swingPose(s, rt),
        P = sw.pose
      let C = V.add(A, at3(F, P.o))
      if (sw.c && sw.c.p) {
        const w = Math.exp(-Math.pow((rt - sw.tc) / 0.11, 2))
        C = V.add(C, V.mul(V.sub(sw.c.p, A), w))
      } // meet the ball
      let n = V.add(V.mul(F.f, Math.cos(P.yaw)), V.mul(F.r, -Math.sin(P.yaw))) // red forehand face
      n = V.norm(V.sub(V.mul(n, Math.cos(P.tilt)), V.mul(F.u, Math.sin(P.tilt))))
      let b = V.add(F.u, V.mul(F.r, 0.3))
      b = V.norm(V.sub(b, V.mul(n, V.dot(b, n)))) // tip up and a little out
      return { C, n, b, side: V.cross(b, n), F, A, sw }
    }
    // Blade outline: a rounded, slightly square shape (15.7 x 15 cm), narrowing into the throat.
    const BLADE = (() => {
      const pts = []
      for (let i = 0; i < 44; i++) {
        const a = (i / 44) * Math.PI * 2,
          c = Math.cos(a),
          s = Math.sin(a),
          e = 2 / 2.5
        let x = Math.sign(c) * Math.pow(Math.abs(c), e) * 0.075,
          y = Math.sign(s) * Math.pow(Math.abs(s), e) * 0.079
        if (y < -0.05) x *= 1 - ((-0.05 - y) / 0.029) * 0.55
        pts.push([x, y])
      }
      return pts
    })()
    function drawBat(cam, bat) {
      const { C, n, b, side } = bat,
        W = (x, y, z) => V.add(V.add(V.add(C, V.mul(side, x)), V.mul(b, y)), V.mul(n, z))
      const facing = V.dot(n, V.sub(cam.eye, C)) > 0,
        lit = v => 0.6 + 0.4 * Math.max(0, V.dot(v, V.norm([-0.3, -0.5, 1])))
      const shape = (pts, fill, stroke, lw) => {
        const q = pts.map(p => cam.p(p))
        if (q.some(v => !v)) return null
        cx.beginPath()
        q.forEach((v, i) => (i ? cx.lineTo(v[0], v[1]) : cx.moveTo(v[0], v[1])))
        cx.closePath()
        if (fill) {
          cx.fillStyle = fill
          cx.fill()
        }
        if (stroke) {
          cx.strokeStyle = stroke
          cx.lineWidth = lw
          cx.stroke()
        }
        return q
      }
      // flared wooden handle (10 cm), drawn first so the blade covers the throat
      const hw = y => 0.013 + ((-0.078 - y) / 0.1) * 0.004,
        ht = 0.0125,
        hy = [-0.074, -0.176]
      const handle = [
        W(-hw(hy[0]), hy[0], 0),
        W(hw(hy[0]), hy[0], 0),
        W(hw(hy[1]), hy[1], 0),
        W(-hw(hy[1]), hy[1], 0),
      ]
      const hs = cam.p(C)
      const sc = hs ? hs[2] : 100
      shape(
        [
          W(-hw(hy[0]), hy[0], -ht),
          W(hw(hy[0]), hy[0], -ht),
          W(hw(hy[1]), hy[1], -ht),
          W(-hw(hy[1]), hy[1], -ht),
        ],
        '#8a5a32'
      )
      const hq = shape(handle, '#c08a54')
      if (hq) {
        const a = cam.p(W(0, hy[0], ht)),
          z = cam.p(W(0, hy[1], ht))
        if (a && z) {
          cx.strokeStyle = 'rgba(255,236,200,.35)'
          cx.lineWidth = Math.max(0.8, 0.004 * sc)
          cx.beginPath()
          cx.moveTo(a[0], a[1])
          cx.lineTo(z[0], z[1])
          cx.stroke()
        }
      }
      // the hidden face first as the wooden edge, then the face we see
      const back = facing ? -1 : 1,
        rim = BLADE.map(([x, y]) => W(x, y, back * 0.0055))
      shape(rim, '#c8945c', '#8e5f34', Math.max(1, 0.006 * sc))
      const face = BLADE.map(([x, y]) => W(x, y, -back * 0.0055))
      const rubber = facing
        ? shadeHex('#d0303a', lit(n))
        : shadeHex('#2c2d36', lit(V.mul(n, -1)) + 0.15)
      const fq = shape(face, rubber, '#d9a46a', Math.max(1, 0.004 * sc))
      if (fq && hs) {
        const g = cx.createRadialGradient(
          hs[0] - 0.025 * sc,
          hs[1] - 0.035 * sc,
          0,
          hs[0],
          hs[1],
          0.1 * sc
        )
        g.addColorStop(0, 'rgba(255,255,255,.2)')
        g.addColorStop(1, 'rgba(255,255,255,0)')
        cx.fillStyle = g
        cx.beginPath()
        fq.forEach((v, i) => (i ? cx.lineTo(v[0], v[1]) : cx.moveTo(v[0], v[1])))
        cx.closePath()
        cx.fill()
      }
    }
    /** Two-bone reach: the elbow or knee for a limb from `a` to `c`, bending towards `pole`. */
    function ik(a, c, l1, l2, pole) {
      const d = V.sub(c, a),
        len = Math.min(l1 + l2 - 1e-3, Math.max(1e-3, Math.hypot(d[0], d[1], d[2]))),
        dir = V.norm(d)
      const x = (l1 * l1 - l2 * l2 + len * len) / (2 * len),
        h = Math.sqrt(Math.max(0, l1 * l1 - x * x))
      let p = V.sub(pole, V.mul(dir, V.dot(pole, dir)))
      p = V.norm(p)
      return V.add(V.add(a, V.mul(dir, x)), V.mul(p, h))
    }
    const feetOf = [{}, {}]
    /** Feet plant and step one at a time towards a ready stance under the body: a sideways shuffle. */
    function stepFeet(s, base, F, dt) {
      const st = feetOf[s],
        want = {
          L: V.add(V.add(base, V.mul(F.r, -0.25)), V.mul(F.f, 0.05)),
          R: V.add(V.add(base, V.mul(F.r, 0.27)), V.mul(F.f, -0.1)),
        }
      for (const k of ['L', 'R'])
        if (!st[k] || Math.hypot(st[k][0] - want[k][0], st[k][1] - want[k][1]) > 0.7)
          st[k] = want[k]
      if (st.anim) {
        st.anim.k = Math.min(1, st.anim.k + dt / 0.12)
        st[st.anim.foot] = V.lerp(st.anim.from, st.anim.to(), ease(st.anim.k))
        if (st.anim.k >= 1) st.anim = null
      } else {
        const far = ['L', 'R']
          .map(k => [k, Math.hypot(st[k][0] - want[k][0], st[k][1] - want[k][1])])
          .sort((a, b) => b[1] - a[1])[0]
        if (far[1] > 0.12) {
          const k = far[0],
            dir = V.norm(V.sub(want[k], st[k]))
          st.anim = {
            foot: k,
            k: 0,
            from: st[k],
            to: () => V.add(want[k], V.mul([dir[0], dir[1], 0], 0.05)),
          }
        }
      }
      const lift = k => (st.anim && st.anim.foot === k ? Math.sin(st.anim.k * Math.PI) * 0.07 : 0)
      return {
        L: V.add(st.L, [0, 0, lift('L')]),
        R: V.add(st.R, [0, 0, lift('R')]),
        stepping: !!st.anim,
      }
    }
    /** mode: 'full' (opponent), 'ghost' (the near player seen by a spectator), 'arm' (yourself). */
    function figure(cam, s, pd, rt, dt, mode) {
      const bat = batAt(s, pd, rt),
        F = bat.F,
        P = bat.sw.pose
      const base = [F.sg * (TT.PX + 0.36), pd[0] - F.r[1] * 0.36, TT.FLOOR]
      const ft = stepFeet(s, base, F, dt)
      const crouch = 0.1 + Math.max(0, 0.1 - pd[1]) * 0.5 + (ft.stepping ? 0.015 : 0)
      const hip = V.add(V.add(base, V.mul(F.u, 0.96 - crouch)), V.mul(F.f, 0.02))
      const twist = P.yaw * 0.38,
        rr = V.add(V.mul(F.r, Math.cos(twist)), V.mul(F.f, Math.sin(twist)))
      let neck = V.add(V.add(hip, V.mul(F.f, 0.17)), V.mul(F.u, 0.53))
      const hand = V.add(V.sub(bat.C, V.mul(bat.b, 0.125)), V.mul(bat.n, -0.012))
      let shR = V.add(V.sub(neck, V.mul(F.u, 0.05)), V.mul(rr, 0.19))
      const reach = Math.hypot(...V.sub(hand, shR)) - 0.57 // lean the upper body into a long reach
      if (reach > 0) {
        const lean = V.mul(V.norm(V.sub(hand, shR)), Math.min(0.35, reach))
        neck = V.add(neck, lean)
        shR = V.add(shR, lean)
      }
      const shL = V.sub(V.sub(neck, V.mul(F.u, 0.05)), V.mul(rr, 0.19))
      const head = V.add(V.add(neck, V.mul(F.u, 0.17)), V.mul(F.f, 0.035))
      const elbowR = ik(
        shR,
        hand,
        0.3,
        0.28,
        V.add(V.add(V.mul(F.u, -1), V.mul(F.r, 0.7)), V.mul(F.f, -0.3))
      )
      const handL = V.add(
        V.add(V.add(hip, V.mul(F.f, 0.3 - P.yaw * 0.06)), V.mul(F.r, -0.18)),
        V.mul(F.u, 0.22)
      )
      const elbowL = ik(shL, handL, 0.3, 0.28, V.add(V.mul(F.u, -1), V.mul(F.r, -0.8)))
      const legs = ['L', 'R'].map(k => {
        const hp = V.add(hip, V.mul(F.r, k === 'L' ? -0.1 : 0.1)),
          ank = V.add(ft[k], [0, 0, 0.08])
        return {
          hp,
          ank,
          knee: ik(hp, ank, 0.49, 0.48, V.add(F.f, V.mul(F.r, k === 'L' ? -0.3 : 0.3))),
          toe: V.add(ft[k], V.add(V.mul(F.f, 0.13), [0, 0, 0.035])),
        }
      })
      const shirt = SEAT_COL[s],
        shirtD = SEAT_DEEP[s],
        skin = SKIN[s],
        parts = []
      const cap = (a, b, r, col, sh) =>
        parts.push({ k: 'cap', a, b, r, col, sh, d: cam.depth(V.lerp(a, b, 0.5)) })
      const ball_ = (c, r, col, col2) => parts.push({ k: 'sph', c, r, col, col2, d: cam.depth(c) })
      if (mode !== 'arm') {
        legs.forEach(l => {
          cap(l.hp, l.knee, 0.068, SHORTS)
          cap(l.knee, l.ank, 0.052, skin, SKIN[1])
          cap(l.ank, l.toe, 0.045, SHOE, SOLE)
        })
        cap(V.add(hip, V.mul(F.r, -0.1)), V.add(hip, V.mul(F.r, 0.1)), 0.11, SHORTS)
        cap(V.add(hip, V.mul(F.u, 0.08)), V.sub(neck, V.mul(F.u, 0.1)), 0.15, shirt, shirtD)
        cap(shL, shR, 0.085, shirt, shirtD)
        cap(neck, V.add(neck, V.mul(F.u, 0.08)), 0.045, skin, SKIN[1])
        ball_(head, 0.1, skin, SKIN[1])
        ball_(V.add(V.sub(head, V.mul(F.f, 0.03)), V.mul(F.u, 0.035)), 0.097, HAIR[s], '#000')
        cap(shL, elbowL, 0.045, shirt, shirtD)
        cap(elbowL, handL, 0.037, skin, SKIN[1])
        ball_(handL, 0.04, skin, SKIN[1])
      }
      if (mode !== 'arm') cap(shR, elbowR, 0.045, shirt, shirtD)
      cap(mode === 'arm' ? V.lerp(elbowR, hand, 0.45) : elbowR, hand, 0.037, skin, SKIN[1])
      ball_(hand, 0.042, skin, SKIN[1])
      parts.push({ k: 'bat', d: cam.depth(bat.C) + 0.02 })
      // soft contact shadow on the floor
      if (mode !== 'arm') {
        const fc = cam.p(V.lerp(ft.L, ft.R, 0.5))
        if (fc) {
          cx.save()
          cx.globalAlpha = mode === 'ghost' ? 0.2 : 0.35
          cx.fillStyle = '#000'
          cx.beginPath()
          cx.ellipse(fc[0], fc[1], 0.38 * fc[2], 0.11 * fc[2], 0, 0, 7)
          cx.filter = 'blur(' + Math.round(0.05 * fc[2]) + 'px)'
          cx.fill()
          cx.restore()
          cx.filter = 'none'
        }
      }
      cx.save()
      if (mode === 'ghost') cx.globalAlpha = 0.2
      parts
        .sort((a, b) => b.d - a.d)
        .forEach(p => {
          if (p.k === 'bat') return drawBat(cam, bat)
          if (p.k === 'sph') {
            const c = cam.p(p.c)
            if (!c) return
            const r = p.r * c[2],
              g = cx.createRadialGradient(c[0] - r * 0.35, c[1] - r * 0.45, r * 0.1, c[0], c[1], r)
            g.addColorStop(0, p.col)
            g.addColorStop(1, p.col2)
            cx.fillStyle = g
            cx.beginPath()
            cx.arc(c[0], c[1], r, 0, 7)
            cx.fill()
            return
          }
          const a = cam.p(p.a),
            b = cam.p(p.b)
          if (!a || !b) return
          const w = p.r * (a[2] + b[2])
          cx.lineCap = 'round'
          cx.strokeStyle = p.sh || p.col
          cx.lineWidth = w
          cx.beginPath()
          cx.moveTo(a[0], a[1])
          cx.lineTo(b[0], b[1])
          cx.stroke()
          cx.strokeStyle = p.col
          cx.lineWidth = w * 0.72
          cx.beginPath()
          cx.moveTo(a[0] - w * 0.08, a[1] - w * 0.1)
          cx.lineTo(b[0] - w * 0.08, b[1] - w * 0.1)
          cx.stroke()
          cx.strokeStyle = 'rgba(255,255,255,.13)'
          cx.lineWidth = w * 0.25
          cx.beginPath()
          cx.moveTo(a[0] - w * 0.18, a[1] - w * 0.22)
          cx.lineTo(b[0] - w * 0.18, b[1] - w * 0.22)
          cx.stroke()
        })
      cx.restore()
      cx.lineCap = 'butt'
    }
    /** A quick curl of light around the ball at contact: which way it spins. */
    function spinCue(cam, f) {
      const c = cam.p(f.p)
      if (!c) return
      const k = f.t / f.life,
        r = (0.05 + k * 0.03) * c[2],
        d = cam.p(V.add(f.p, V.mul(f.v, 0.02)))
      const dir = d && d[0] < c[0] ? -1 : 1,
        top = f.top ? 1 : -1,
        a0 = -Math.PI / 2 - dir * top * 0.2
      cx.save()
      cx.globalAlpha = 0.75 * (1 - k)
      cx.strokeStyle = '#fff'
      cx.lineWidth = Math.max(1, 0.006 * c[2])
      cx.lineCap = 'round'
      const sweep = dir * top * (2.2 + k * 2)
      cx.beginPath()
      cx.arc(c[0], c[1], r, a0, a0 + sweep, sweep < 0)
      cx.stroke()
      const ea = a0 + sweep,
        ex = c[0] + Math.cos(ea) * r,
        ey = c[1] + Math.sin(ea) * r,
        tx = -Math.sin(ea) * Math.sign(sweep),
        ty = Math.cos(ea) * Math.sign(sweep),
        h = r * 0.35
      cx.beginPath()
      cx.moveTo(ex, ey)
      cx.lineTo(ex - tx * h + ty * h * 0.6, ey - ty * h - tx * h * 0.6)
      cx.moveTo(ex, ey)
      cx.lineTo(ex - tx * h - ty * h * 0.6, ey - ty * h + tx * h * 0.6)
      cx.stroke()
      cx.restore()
    }
    function ring(cam, f) {
      const k = f.t / f.life,
        r = 0.025 + k * 0.13,
        pts = []
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2
        pts.push(cam.p([f.p[0] + Math.cos(a) * r, f.p[1] + Math.sin(a) * r, 0.001]))
      }
      if (pts.some(v => !v)) return
      cx.beginPath()
      pts.forEach((v, i) => (i ? cx.lineTo(v[0], v[1]) : cx.moveTo(v[0], v[1])))
      cx.closePath()
      cx.strokeStyle = `rgba(255,255,255,${0.55 * (1 - k)})`
      cx.lineWidth = Math.max(1, dpr * 1.5 * (1 - k))
      cx.stroke()
    }
    function flash(cam, f) {
      const c = cam.p(f.p)
      if (!c) return
      const k = f.t / f.life,
        r = (0.05 + k * 0.18) * c[2]
      const g = cx.createRadialGradient(c[0], c[1], 0, c[0], c[1], r)
      g.addColorStop(0, `rgba(255,255,255,${0.7 * (1 - k)})`)
      g.addColorStop(0.4, hexA(f.c, 0.45 * (1 - k)))
      g.addColorStop(1, hexA(f.c, 0))
      cx.fillStyle = g
      cx.beginPath()
      cx.arc(c[0], c[1], r, 0, 7)
      cx.fill()
    }
    function names(cam, pd) {
      if (!st) return
      ;[0, 1].forEach(s => {
        if (st.seats[s] === null || s === endOf(camKey)) return
        const sg = s ? 1 : -1,
          p = cam.p([sg * (TT.PX + 0.42), pd[s][0] * 0.85 - sg * 0.12, 0.82])
        if (!p) return
        const fs = Math.round(13 * dpr),
          text =
            st.names[s] +
            (st.server === s && st.phase === 'playing' && st.mode === 'serve' ? '  •  serving' : '')
        cx.font = `600 ${fs}px ${FONT}`
        const w = cx.measureText(text).width + fs * 1.4,
          h = fs * 1.9
        const x = Math.max(w / 2 + 8 * dpr, Math.min(W - w / 2 - 8 * dpr, p[0])),
          y = Math.max(h + 70 * dpr, p[1]) // stay inside the frame, below the scoreboard
        cx.fillStyle = 'rgba(14,17,32,.78)'
        cx.beginPath()
        cx.roundRect(x - w / 2, y - h, w, h, h / 2)
        cx.fill()
        cx.fillStyle = SEAT_COL[s]
        cx.beginPath()
        cx.arc(x - w / 2 + fs * 0.75, y - h / 2, fs * 0.25, 0, 7)
        cx.fill()
        cx.fillStyle = '#eef0fa'
        cx.textAlign = 'center'
        cx.textBaseline = 'middle'
        cx.fillText(text, x + fs * 0.25, y - h / 2 + dpr * 0.5)
        cx.textBaseline = 'alphabetic'
      })
    }

    // ---- heads-up display -------------------------------------------------------------------------
    function hud(rt, dt) {
      if (!st) {
        centerText('Connecting…', 18, '#c6cce3')
        return
      }
      const s = st,
        seat = mySeat(),
        u = dpr,
        fs = n => `${n * u}px ${FONT}`
      // scoreboard
      const order = endOf(camKey) === 1 ? [1, 0] : [0, 1]
      const bw = 300 * u,
        bh = 48 * u,
        bx = W / 2 - bw / 2,
        by = 14 * u
      cx.fillStyle = 'rgba(14,17,32,.82)'
      cx.beginPath()
      cx.roundRect(bx, by, bw, bh, 14 * u)
      cx.fill()
      cx.strokeStyle = 'rgba(255,255,255,.08)'
      cx.lineWidth = u
      cx.stroke()
      order.forEach((sIdx, i) => {
        const left = i === 0,
          x = left ? bx + 16 * u : bx + bw - 16 * u,
          name = s.names[sIdx] || 'Open seat'
        cx.textAlign = left ? 'left' : 'right'
        cx.textBaseline = 'middle'
        cx.fillStyle = SEAT_COL[sIdx]
        cx.beginPath()
        cx.arc(left ? x + 4 * u : x - 4 * u, by + bh / 2, 4 * u, 0, 7)
        cx.fill()
        cx.fillStyle = s.seats[sIdx] === null ? '#8c93b3' : '#eef0fa'
        cx.font = '600 ' + fs(13)
        const nm = name.length > 12 ? name.slice(0, 11) + '…' : name
        cx.fillText(nm, left ? x + 14 * u : x - 14 * u, by + bh / 2)
        const pop = scorePop[sIdx]
        cx.save()
        const sx = left ? bx + bw / 2 - 30 * u : bx + bw / 2 + 30 * u
        cx.translate(sx, by + bh / 2)
        cx.scale(1 + pop * 0.35, 1 + pop * 0.35)
        cx.textAlign = 'center'
        cx.fillStyle = pop > 0.05 ? '#ffd27a' : '#ffffff'
        cx.font = '800 ' + fs(24)
        cx.fillText(String(s.score[sIdx]), 0, u)
        cx.restore()
        if (s.phase === 'playing' && s.server === sIdx) {
          cx.fillStyle = '#fbf3e6'
          cx.beginPath()
          cx.arc(left ? bx + bw / 2 - 52 * u : bx + bw / 2 + 52 * u, by + bh / 2, 3.5 * u, 0, 7)
          cx.fill()
        }
      })
      cx.fillStyle = 'rgba(255,255,255,.25)'
      cx.fillRect(W / 2 - 0.5 * u, by + 12 * u, u, bh - 24 * u)
      cx.textBaseline = 'alphabetic'
      scorePop = scorePop.map(p => Math.max(0, p - dt * 2.2))

      if (s.phase === 'waiting') {
        const msg =
          s.notice ||
          (s.seats[0] !== null && s.seats[1] !== null
            ? 'Both players: press Ready'
            : 'First to ' + (s.to || 11) + ', win by 2')
        banner(msg, s.notice ? '#ffb35c' : '#c6cce3')
      }
      if (s.phase === 'countdown') {
        const n = Math.max(1, Math.ceil(s.timer)),
          f = s.timer % 1
        cx.save()
        cx.translate(W / 2, H * 0.48)
        const k = 1 + (f > 0.7 ? (f - 0.7) * 1.4 : 0)
        cx.scale(k, k)
        cx.textAlign = 'center'
        cx.textBaseline = 'middle'
        cx.font = '800 ' + fs(88)
        cx.fillStyle = 'rgba(0,0,0,.35)'
        cx.fillText(String(n), 3 * u, 5 * u)
        cx.fillStyle = '#ffd27a'
        cx.fillText(String(n), 0, 0)
        cx.restore()
        cx.textBaseline = 'alphabetic'
        banner(
          seat >= 0
            ? s.server === seat
              ? 'You serve first'
              : (s.names[s.server] || 'Opponent') + ' serves first'
            : 'Match starting',
          '#c6cce3',
          0.27
        )
      }
      if (s.phase === 'playing' && s.mode === 'serve') {
        if (seat === s.server) banner('Your serve: press Space', '#3ddc97', 0.27)
        else banner((s.names[s.server] || 'Player') + ' to serve', '#c6cce3', 0.27)
      }
      if (callout) {
        callout.t += dt
        const k = callout.t,
          a = k < 0.15 ? k / 0.15 : k > 1.25 ? Math.max(0, 1 - (k - 1.25) / 0.3) : 1
        if (a <= 0) callout = null
        else {
          cx.save()
          cx.globalAlpha = a
          cx.translate(W / 2, H * 0.36)
          const sc = 0.9 + 0.1 * ease(Math.min(1, k / 0.2))
          cx.scale(sc, sc)
          cx.textAlign = 'center'
          cx.textBaseline = 'middle'
          cx.font = '800 ' + fs(34)
          cx.fillStyle = 'rgba(0,0,0,.35)'
          cx.fillText(callout.title, 2 * u, 3 * u)
          cx.fillStyle = callout.c
          cx.fillText(callout.title, 0, 0)
          if (callout.sub) {
            cx.font = '600 ' + fs(15)
            cx.fillStyle = '#eef0fa'
            cx.fillText(callout.sub, 0, 30 * u)
          }
          cx.restore()
          cx.textBaseline = 'alphabetic'
        }
      }
      if (s.phase === 'over') {
        cx.fillStyle = 'rgba(8,10,22,.55)'
        cx.fillRect(0, 0, W, H)
        const w = s.winner,
          mine = seat >= 0 && w === seat,
          title = mine ? 'You win!' : (s.names[w] || 'Player') + ' wins'
        cx.textAlign = 'center'
        cx.textBaseline = 'middle'
        cx.font = '800 ' + fs(46)
        cx.fillStyle = 'rgba(0,0,0,.4)'
        cx.fillText(title, W / 2 + 3 * u, H * 0.42 + 4 * u)
        cx.fillStyle = mine ? '#ffd27a' : SEAT_COL[w]
        cx.fillText(title, W / 2, H * 0.42)
        cx.font = '700 ' + fs(28)
        cx.fillStyle = '#ffffff'
        cx.fillText(s.score[w] + ' – ' + s.score[1 - w], W / 2, H * 0.42 + 48 * u)
        cx.font = '600 ' + fs(14)
        cx.fillStyle = '#c6cce3'
        cx.fillText(
          seat >= 0 ? 'Rematch starts when you both press Rematch' : 'Thanks for watching',
          W / 2,
          H * 0.42 + 84 * u
        )
        cx.textBaseline = 'alphabetic'
      }
      if (confetti.length) {
        confetti.forEach(c => {
          c.vy += H * 1.1 * dt
          c.vx *= Math.pow(0.4, dt)
          c.x += c.vx * dt
          c.y += c.vy * dt
          c.r += c.vr * dt
          c.life -= dt
          cx.save()
          cx.translate(c.x, c.y)
          cx.rotate(c.r)
          cx.globalAlpha = Math.min(1, c.life)
          cx.fillStyle = c.c
          cx.fillRect(-4 * u, -2 * u, 8 * u, 4 * u)
          cx.restore()
        })
        confetti = confetti.filter(c => c.life > 0 && c.y < H + 20)
      }
    }
    function banner(text, col, at = 0.27) {
      const u = dpr
      cx.font = `600 ${15 * u}px ${FONT}`
      const w = cx.measureText(text).width + 36 * u,
        h = 36 * u,
        y = H * at
      cx.fillStyle = 'rgba(14,17,32,.8)'
      cx.beginPath()
      cx.roundRect(W / 2 - w / 2, y - h / 2, w, h, h / 2)
      cx.fill()
      cx.fillStyle = col
      cx.textAlign = 'center'
      cx.textBaseline = 'middle'
      cx.fillText(text, W / 2, y + u)
      cx.textBaseline = 'alphabetic'
    }
    function centerText(t, size, col) {
      cx.font = `600 ${size * dpr}px ${FONT}`
      cx.fillStyle = col
      cx.textAlign = 'center'
      cx.fillText(t, W / 2, H / 2)
    }

    // ---- panel chrome: seats, status, buttons -----------------------------------------------------------
    let btnKey = '',
      pickTo = 7 // pickTo: the length a computer match will use, picked before taking a seat
    const CPU = -1,
      LEVEL_NAME = { easy: 'Easy', normal: 'Normal', hard: 'Hard', extra: 'Extra hard' }
    function buttons() {
      if (!st) return
      const s = mySeat(),
        full = st.seats[0] !== null && st.seats[1] !== null,
        cpu = st.cpu
      const people = st.seats.filter(id => id !== null && id !== CPU)
      // Rebuild only when the buttons change: frames arrive 30 times a second and a click must not land on a replaced button.
      const k = [
        s,
        full,
        st.phase === 'over' ? 'over' : st.phase === 'waiting' ? 'wait' : 'play',
        s >= 0 && st.ready[s],
        watchEnd,
        st.names[1 - watchEnd],
        cpu ? cpu.level : '',
        st.level,
        people.length,
        st.to,
        pickTo,
      ].join()
      if (k === btnKey) return
      btnKey = k
      ui.acts.textContent = ''
      const b = (label, cls, fn, off) => {
        const x = el('button', 'g-btn ' + cls, label)
        if (off) x.disabled = true
        else x.onclick = fn
        ui.acts.append(x)
        return x
      }
      // Play vs computer: when you are alone at the table or the other seat is free. A person who joins
      // later takes the computer's paddle, so it never keeps anyone out.
      const lobby = st.phase === 'waiting' || st.phase === 'over'
      const canCpu = lobby && (s >= 0 ? people.length === 1 : people.length === 0 && !cpu)
      const cpuButtons = () => {
        const g = el('span', 'g-cpu')
        g.append(el('span', 'g-cpu-l', 'Play vs computer'))
        ;['easy', 'normal', 'hard', 'extra'].forEach(l => {
          const x = el('button', 'g-btn' + (l === 'easy' ? ' primary' : ''), LEVEL_NAME[l])
          x.onclick = () => api.send({ t: 'gcpu', level: l, to: s >= 0 ? st.to || 7 : pickTo })
          g.append(x)
        })
        ui.acts.append(g)
      }
      // Match length, first to 7 (default) or 11: synced like the level once you are seated; before that it is the length a computer match will use.
      const lengthButtons = () => {
        const cur = s >= 0 ? st.to || 7 : pickTo,
          g = el('span', 'g-cpu g-lvl g-len')
        g.append(el('span', 'g-cpu-l', 'Points'))
        ;[7, 11].forEach(n => {
          const x = el('button', 'g-btn' + (cur === n ? ' primary' : ''), String(n))
          x.setAttribute('aria-pressed', cur === n ? 'true' : 'false')
          x.setAttribute('aria-label', 'First to ' + n)
          x.onclick = () => {
            if (s >= 0) api.send({ t: 'glen', to: n })
            else {
              pickTo = n
              btnKey = ''
              buttons()
            }
          }
          g.append(x)
        })
        ui.acts.append(g)
      }
      // Two people: one level for the match, Easy until somebody picks. The last pick before both press Ready is played.
      const levelButtons = () => {
        const g = el('span', 'g-cpu g-lvl')
        g.append(el('span', 'g-cpu-l', 'Level'))
        ;['easy', 'normal', 'hard'].forEach(l => {
          const x = el('button', 'g-btn' + (st.level === l ? ' primary' : ''), LEVEL_NAME[l])
          x.setAttribute('aria-pressed', st.level === l ? 'true' : 'false')
          x.onclick = () => api.send({ t: 'glevel', level: l })
          g.append(x)
        })
        ui.acts.append(g)
      }
      if (s < 0) {
        if (!full) b('Join', 'primary', () => api.send({ t: 'gjoin' }))
        else if (cpu)
          b("Join (takes the computer's paddle)", 'primary', () => api.send({ t: 'gjoin' }))
        if (canCpu) {
          lengthButtons()
          cpuButtons()
        }
        b(
          'Watch from ' +
            (st.names[1 - watchEnd] ? st.names[1 - watchEnd] + "'s" : 'the other') +
            ' end',
          '',
          () => {
            watchEnd = 1 - watchEnd
            setView('watch' + watchEnd)
            btnKey = ''
            buttons()
          }
        )
        return
      }
      const mine = st.ready[s]
      if (st.phase === 'waiting')
        b(
          mine ? "You're ready" : 'Ready',
          mine ? '' : 'primary',
          () => api.send({ t: 'gready' }),
          mine
        )
      else if (st.phase === 'over') {
        b(
          mine ? 'Waiting for opponent' : 'Rematch',
          mine ? '' : 'primary',
          () => api.send({ t: 'gready' }),
          mine
        )
        if (!mine && (st.to || 7) === 7)
          b('Play to 11', '', () => {
            api.send({ t: 'glen', to: 11 })
            api.send({ t: 'gready' })
          })
      }
      if (lobby && !cpu) levelButtons()
      if (st.phase === 'waiting') lengthButtons()
      if (canCpu && !(cpu && st.phase === 'over')) cpuButtons()
      b('Leave seat', '', () => api.send({ t: 'gleave' }))
    }
    function label() {
      if (!st) return
      const nm = i =>
        st.seats[i] === null
          ? 'Open seat'
          : st.seats[i] === -1 && st.cpu
            ? 'Computer · ' + LEVEL_NAME[st.cpu.level]
            : st.names[i] + (st.seats[i] === me() ? ' (you)' : '')
      ui.lvl.textContent =
        (st.cpu ? '' : (LEVEL_NAME[st.level] || '') + ' · ') + 'To ' + (st.to || 11)
      ui.lvl.hidden = false
      ui.l.textContent = nm(0)
      ui.r.textContent = nm(1)
      ui.l.style.setProperty('--c', SEAT_COL[0])
      ui.r.style.setProperty('--c', SEAT_COL[1])
      ui.l.classList.toggle('on', st.ready[0])
      ui.r.classList.toggle('on', st.ready[1])
      const s = mySeat(),
        full = st.seats[0] !== null && st.seats[1] !== null
      let t = ''
      if (st.phase === 'waiting') {
        if (st.notice) t = st.notice + '. '
        if (s < 0)
          t += st.cpu
            ? 'Someone is playing the computer. Join to take its paddle.'
            : full
              ? 'Both paddles are taken. Watching.'
              : 'Press Join to take a paddle, or play the computer. Watching for now.'
        else if (st.cpu) t += 'Press Ready to play the computer again.'
        else if (!full)
          t += st.ready[s]
            ? "You're ready. Waiting for an opponent."
            : 'Waiting for an opponent. Press Ready when you want to start.'
        else if (st.ready[s]) t += 'Waiting for your opponent to press Ready.'
        else
          t += st.ready[1 - s]
            ? 'Opponent is ready. Press Ready to start.'
            : 'Press Ready to start. The match begins when you both have.'
      } else if (st.phase === 'countdown') t = 'Get set'
      else if (st.phase === 'playing')
        t =
          (s < 0 ? 'Watching. ' : '') +
          (st.names[0] || 'Player') +
          ' ' +
          st.score[0] +
          ', ' +
          (st.names[1] || 'Player') +
          ' ' +
          st.score[1] +
          '.'
      else if (st.phase === 'over')
        t =
          (st.winner === s && s >= 0 ? 'You win ' : (st.names[st.winner] || 'Player') + ' wins ') +
          st.score[st.winner] +
          '-' +
          st.score[1 - st.winner] +
          '. ' +
          (s >= 0
            ? st.ready[s]
              ? 'Waiting for your opponent to accept the rematch.'
              : st.ready[1 - s]
                ? 'Your opponent wants a rematch.'
                : 'Rematch?'
            : '')
      if (ui.status.textContent !== t.trim()) ui.status.textContent = t.trim()
    }

    return {
      mount,
      onState,
      key,
      justUnlocked: () =>
        performance.now() - lastUnlock < 400 || document.pointerLockElement === cv,
      destroy() {
        alive = false
        cancelAnimationFrame(raf)
        if (ro) ro.disconnect()
        if (document.pointerLockElement === cv) document.exitPointerLock()
      },
    }
  }
  const shadeHex = (hex, k) => {
    const n = parseInt(hex.slice(1), 16),
      r = Math.min(255, Math.round((n >> 16) * k)),
      g = Math.min(255, Math.round(((n >> 8) & 255) * k)),
      b = Math.min(255, Math.round((n & 255) * k))
    return `rgb(${r},${g},${b})`
  }
  const hexA = (hex, a) => {
    const n = parseInt(hex.slice(1), 16)
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`
  }

  // ---- shell shared by every game: modal, close, mute, full screen, key capture -----------------------------
  const OPEN_TILES = 2 // mirrors GAME_OPEN_TILES in src/lib/office.ts: the server checks it too
  const status = {} // table type -> { playing, names }, for everyone in the office
  function tilesFromTable(type) {
    const o = objs.find(q => q.t === type),
      p = api.me && api.me()
    if (!o || !p) return Infinity
    const px = p.x / T,
      py = p.y / T,
      dx = Math.max(o.x - px, 0, px - (o.x + o.w)),
      dy = Math.max(o.y - py, 0, py - (o.y + o.h))
    return Math.hypot(dx, dy)
  }
  function show(type) {
    const def = REG[type]
    if (!def || open) return
    if (tilesFromTable(type) > OPEN_TILES) {
      api.toast(type === 'race' ? 'Too far from the racer' : 'Too far from the table')
      return
    }
    if (type === 'race' && typeof AvenueRush === 'undefined') return
    const back = el('div', 'g-back')
    back.setAttribute('role', 'dialog')
    back.setAttribute('aria-modal', 'true')
    back.setAttribute('aria-label', def.title)
    const card = el('div', 'g-card' + (def.wide ? ' wide' : '')),
      head = el('div', 'g-head'),
      body = el('div', 'g-body')
    const title = el('h3', '', def.title),
      mic = el('button', 'g-ic g-mic'),
      mute = el('button', 'g-ic'),
      full = el('button', 'g-ic', '⛶'),
      close = el('button', 'g-ic', '✕')
    const paintMute = () => {
      mute.textContent = muted ? '🔇' : '🔊'
      mute.title = muted ? 'Sound off' : 'Sound on'
      mute.setAttribute('aria-label', mute.title)
    }
    paintMute()
    close.title = 'Close'
    close.setAttribute('aria-label', 'Close game')
    full.title = 'Full screen'
    full.setAttribute('aria-label', 'Full screen')
    mute.onclick = () => {
      muted = !muted
      try {
        localStorage.setItem('vo-game-muted', muted ? '1' : '0')
      } catch {
        /* ignore */
      }
      paintMute()
      if (!muted) SFX.beep()
    }
    full.onclick = () => {
      try {
        if (document.fullscreenElement) document.exitFullscreen()
        else back.requestFullscreen && back.requestFullscreen()
      } catch {
        /* not allowed here */
      }
    }
    if (!back.requestFullscreen) full.classList.add('hidden')
    close.onclick = () => shut(true)
    // your microphone, here because the game covers the bottom bar: same switch as the bar's mic button
    mic.onclick = () => {
      api.toggleMic && api.toggleMic()
    }
    if (!api.toggleMic) mic.classList.add('hidden')
    head.append(title, el('span', 'grow'), mic, mute, full, close)
    card.append(head, body)
    back.append(card)
    back.addEventListener('pointerdown', e => {
      if (e.target === back) shut(true)
    })
    document.getElementById('stageWrap').append(back)
    const panel = def.make()
    panel.mount(body)
    open = { type, back, panel, mic }
    paintMic()
    api.send({ t: 'gopen', game: type })
    close.focus()
    api.onPanel && api.onPanel(back)
  }
  let micOn = false
  const MIC =
    '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4"/>'
  function paintMic() {
    if (!open || !open.mic) return
    const b = open.mic
    b.innerHTML = MIC + (micOn ? '' : '<path d="M3 3l18 18"/>') + '</svg>'
    b.classList.toggle('off', !micOn)
    b.title = micOn ? 'Mute your mic' : 'Unmute your mic'
    b.setAttribute('aria-label', b.title)
    b.setAttribute('aria-pressed', micOn ? 'true' : 'false')
  }
  function shut(tellServer) {
    if (!open) return
    if (tellServer) api.send({ t: 'gclose' })
    if (document.fullscreenElement) {
      try {
        document.exitFullscreen()
      } catch {
        /* ignore */
      }
    }
    open.panel.destroy()
    api.onPanel && api.onPanel(null)
    open.back.remove()
    open = null
  }
  addEventListener(
    'keydown',
    e => {
      if (!open) return
      if (e.key === 'Escape') {
        if (document.fullscreenElement || (open.panel.justUnlocked && open.panel.justUnlocked()))
          return
        e.preventDefault()
        shut(true)
        return
      } // Esc first releases a locked mouse
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target && e.target.tagName === 'INPUT')) return
      if (open.panel.key(e, true)) {
        e.preventDefault()
        e.stopImmediatePropagation()
      } else if (WALK_KEYS.has(e.key.toLowerCase())) {
        e.stopImmediatePropagation() /* the avatar must not walk off while the panel is open */
      }
    },
    true
  )
  addEventListener(
    'keyup',
    e => {
      if (open && open.panel.key(e, false)) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    },
    true
  )
  addEventListener('blur', () => {
    if (open) {
      open.panel.key({ key: 'a' }, false)
      open.panel.key({ key: 'd' }, false)
    }
  })

  return {
    init(a) {
      api = a
      objs = a.objects.filter(o => REG[o.t])
      T = a.tile
    },
    /** The game object under a map tile, if any. */
    /** Is a match being played at this table right now? */
    playing(type) {
      return !!(status[type] && status[type].playing)
    },
    /** Is the table's voice call open (someone seated, or a race lobby gathering)? */
    voice(type) {
      return !!(status[type] && status[type].voice)
    },
    /** Seated people at a table (never the computer): they talk freely, the crowd listens. */
    seated(type) {
      return (status[type] && status[type].ids) || []
    },
    /** The office tells the open game whether your mic is on, so its own mic button matches the bar's. */
    micState(on) {
      if (micOn === !!on) return
      micOn = !!on
      paintMic()
    },
    typeAt(tx, ty) {
      const o = objs.find(o => tx >= o.x && tx < o.x + o.w && ty >= o.y && ty < o.y + o.h)
      return o ? o.t : null
    },
    hint(type) {
      return REG[type] && REG[type].hint
    },
    open: show,
    close: () => shut(false),
    /** Close enough to open the table (the server checks the same distance). */
    near: type => tilesFromTable(type) <= OPEN_TILES,
    onMsg(m) {
      if (m.t === 'game') {
        if (open && open.type === m.game) open.panel.onState(m.state)
      } else if (m.t === 'gameclosed') {
        if (open && open.type === m.game) {
          shut(false)
          if (m.reason !== 'far') api.toast('You walked away from the table')
        }
      } // "far": the server's own hint is already on screen
      else if (m.t === 'tablestatus')
        status[m.game] = {
          playing: m.playing,
          names: m.names,
          voice: m.voice === undefined ? m.playing : !!m.voice,
          ids: m.ids || [],
        }
    },
    /** "Playing: Ann vs Bo" over a table that is in use, for everyone. Called with the world transform active. */
    drawBadges(c, now, k = 1) {
      // k: on-screen scale, so the badge keeps its size at every zoom
      objs.forEach(o => {
        const st = status[o.t]
        if (!st || !st.playing || !st.names) return
        const text =
            o.t === 'race'
              ? 'Racing: ' + st.names.join(', ')
              : 'Playing: ' + st.names[0] + ' vs ' + st.names[1],
          x = (o.x + o.w / 2) * T,
          y = o.y * T - 8,
          pulse = 0.6 + 0.4 * Math.sin((now || performance.now()) / 300)
        c.save()
        c.translate(x, y)
        c.scale(k, k)
        c.translate(-x, -y)
        c.font = '700 10px -apple-system,"Segoe UI",sans-serif'
        const w = c.measureText(text).width + 30
        c.fillStyle = 'rgba(15,20,40,.9)'
        c.beginPath()
        c.roundRect(x - w / 2, y - 20, w, 20, 10)
        c.fill()
        c.strokeStyle = 'rgba(61,220,151,.7)'
        c.lineWidth = 1
        c.stroke()
        c.fillStyle = `rgba(255,93,115,${pulse})`
        c.beginPath()
        c.arc(x - w / 2 + 11, y - 10, 3.5, 0, 7)
        c.fill() // live dot
        c.fillStyle = '#eef0fa'
        c.textAlign = 'center'
        c.fillText(text, x + 6, y - 6.5)
        c.restore()
      })
    },
    /** A small pill over the table the pointer is on. Called with the world transform active. */
    drawHint(c, type, k = 1) {
      if (!type || open) return
      const o = objs.find(q => q.t === type)
      if (!o) return
      const busy = status[type] && status[type].playing,
        far = tilesFromTable(type) > OPEN_TILES
      const text = far
          ? '▶ ' + (REG[type].far || 'Walk to the table')
          : busy
            ? '▶ ' + (REG[type].busy || 'Watch the match')
            : '▶ ' + REG[type].hint,
        x = (o.x + o.w / 2) * T,
        y = o.y * T - (busy ? 32 : 6)
      c.save()
      c.translate(x, y)
      c.scale(k, k)
      c.translate(-x, -y)
      c.font = '700 9px -apple-system,"Segoe UI",sans-serif'
      const w = c.measureText(text).width + 16
      c.fillStyle = 'rgba(15,20,40,.85)'
      c.beginPath()
      c.roundRect(x - w / 2, y - 16, w, 18, 9)
      c.fill()
      c.fillStyle = '#3ddc97'
      c.textAlign = 'center'
      c.fillText(text, x, y - 4)
      c.restore()
    },
  }
})()
