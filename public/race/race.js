// Avenue Rush: the browser half of src/lib/games/race.ts. A third-person street race through our own
// city, drawn with three.js (loaded the first time someone opens the game, then cached for a year).
// Your own car is driven right here for instant controls; its place on the track goes to the server
// 20 times a second, and the server sends back everyone else (people and the computer cars).
// Track coordinates: s metres along the racing line, d metres right of the centre line.
const AvenueRush = (() => {
  const THREE_URL = 'race/vendor/three-r188b.min.js'
  const TOP = 64,
    BOOST_TOP = 82,
    ACC = 17,
    BOOST_ACC = 13,
    BRAKE = 34,
    EDGE_PAD = 1.1
  const BOOST_USE = 2.6,
    BOOST_FILL = 7.5 // seconds to empty, seconds to refill
  const CAR_L = 4.5,
    CAR_W = 1.98
  const MINE = '#ff7a2f',
    RIVALS = ['#3b82f6', '#facc15', '#22c55e', '#e5e7eb'] // you are always orange; nobody else is ever orange or red
  const AI_NAMES = ['Vega', 'Kestrel', 'Juno', 'Sable', 'Orion'] // same order as the server fills the grid
  let THREE = null,
    loading = null,
    world = null,
    trk = null // world and trk: the city on screen now

  // ---- the track: same Catmull-Rom sampler as the server ---------------------------------------
  function buildTrack(def) {
    const P = def.points,
      n = P.length,
      dense = []
    const cr = (a, b, c, d, t) => {
      const t2 = t * t,
        t3 = t2 * t
      return [0, 1, 2].map(
        i =>
          0.5 *
          (2 * b[i] +
            (-a[i] + c[i]) * t +
            (2 * a[i] - 5 * b[i] + 4 * c[i] - d[i]) * t2 +
            (-a[i] + 3 * b[i] - 3 * c[i] + d[i]) * t3)
      )
    }
    for (let i = 0; i < n; i++)
      for (let k = 0; k < 40; k++)
        dense.push(cr(P[(i - 1 + n) % n], P[i], P[(i + 1) % n], P[(i + 2) % n], k / 40))
    dense.push(dense[0])
    const cum = [0]
    for (let i = 1; i < dense.length; i++) {
      const a = dense[i - 1],
        b = dense[i]
      cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]))
    }
    const length = cum[cum.length - 1],
      count = Math.round(length / 2),
      step = length / count,
      x = [],
      y = [],
      z = []
    for (let i = 0, j = 0; i < count; i++) {
      const want = i * step
      while (cum[j + 1] < want) j++
      const k = (want - cum[j]) / (cum[j + 1] - cum[j] || 1)
      x.push(dense[j][0] + (dense[j + 1][0] - dense[j][0]) * k)
      y.push(dense[j][1] + (dense[j + 1][1] - dense[j][1]) * k)
      z.push(dense[j][2] + (dense[j + 1][2] - dense[j][2]) * k)
    }
    const head = x.map((_, i) => Math.atan2(z[(i + 1) % count] - z[i], x[(i + 1) % count] - x[i]))
    const curv = head.map((h, i) => {
      let dh = h - head[(i - 1 + count) % count]
      while (dh > Math.PI) dh -= 2 * Math.PI
      while (dh < -Math.PI) dh += 2 * Math.PI
      return dh / step
    })
    const tx = x.map((_, i) => {
      const a = (i - 1 + count) % count,
        b = (i + 1) % count,
        dx = x[b] - x[a],
        dz = z[b] - z[a],
        l = Math.hypot(dx, dz) || 1
      return [dx / l, dz / l]
    })
    const T = { length, count, step, x, y, z, curv, tx, laps: def.laps, hw: def.halfWidth }
    const idx = s => {
      const L = length,
        u = (((s % L) + L) % L) / step,
        i = Math.floor(u)
      return [i % count, (i + 1) % count, u - i]
    }
    /** World point at (s, d), plus the forward and right directions there. */
    T.at = (s, d = 0, out = {}) => {
      const [i, j, k] = idx(s),
        fx = tx[i][0] + (tx[j][0] - tx[i][0]) * k,
        fz = tx[i][1] + (tx[j][1] - tx[i][1]) * k,
        l = Math.hypot(fx, fz) || 1
      out.fx = fx / l
      out.fz = fz / l
      out.rx = -out.fz
      out.rz = out.fx
      out.x = x[i] + (x[j] - x[i]) * k + out.rx * d
      out.y = y[i] + (y[j] - y[i]) * k
      out.z = z[i] + (z[j] - z[i]) * k + out.rz * d
      return out
    }
    T.curvAt = s => {
      const [i, j, k] = idx(s)
      return curv[i] + (curv[j] - curv[i]) * k
    }
    /** Distance from a ground point to the centre line (coarse: every 4th sample, then refined). */
    T.dist = (px, pz) => {
      let best = Infinity,
        bi = 0
      for (let i = 0; i < count; i += 4) {
        const d = (x[i] - px) ** 2 + (z[i] - pz) ** 2
        if (d < best) {
          best = d
          bi = i
        }
      }
      for (let i = bi - 4; i <= bi + 4; i++) {
        const q = (i + count) % count,
          d = (x[q] - px) ** 2 + (z[q] - pz) ** 2
        if (d < best) best = d
      }
      return Math.sqrt(best)
    }
    return T
  }

  // ---- cities: each one's track (race/tracks/<id>.json) and look (race/cities/<id>.js) load the first
  // time someone picks it, and the city built from them stays cached while the page is open
  const CITIES = [
    { id: 'new-york', name: 'New York', sub: 'Avenues, cabs and the bridge' },
    { id: 'las-vegas', name: 'Las Vegas', sub: 'The neon strip at night' },
    { id: 'london', name: 'London', sub: 'Keep left, over the river' },
    { id: 'silicon-valley', name: 'Silicon Valley', sub: 'Glass campuses and hills' },
    { id: 'california', name: 'California', sub: 'The ocean road at sunset' },
  ]
  const DEFAULT_CITY = 'new-york',
    cityCache = new Map()
  const asset = p => new URL(p, document.baseURI).href
  // difficulty: how well the computer cars drive (src/lib/games/race.ts PROFILES); the host picks it with the city
  const LEVELS = [
      { id: 'easy', name: 'Easy' },
      { id: 'normal', name: 'Normal' },
      { id: 'hard', name: 'Hard' },
    ],
    DEFAULT_LEVEL = 'normal'
  const lastLevel = {
    get() {
      try {
        const v = localStorage.getItem('raceLevel')
        return LEVELS.some(l => l.id === v) ? v : null
      } catch {
        return null
      }
    },
    set(v) {
      try {
        localStorage.setItem('raceLevel', v)
      } catch {
        /* private mode */
      }
    },
  }
  const lastCity = {
    get() {
      try {
        const v = localStorage.getItem('raceCity')
        return CITIES.some(c => c.id === v) ? v : null
      } catch {
        return null
      }
    },
    set(v) {
      try {
        localStorage.setItem('raceCity', v)
      } catch {
        /* private mode */
      }
    },
  }
  function loadThree() {
    if (!loading)
      loading = import(asset(THREE_URL))
        .then(m => {
          THREE = m
        })
        .catch(e => {
          loading = null
          throw e
        })
    return loading
  }
  /** A city: { id, trk, look, world }. The world is built on first show (buildWorld), then kept. */
  function loadCity(id) {
    if (!CITIES.some(c => c.id === id)) id = DEFAULT_CITY
    if (!cityCache.has(id))
      cityCache.set(
        id,
        loadThree()
          .then(() =>
            Promise.all([
              fetch(asset(`race/tracks/${id}.json`)).then(r => {
                if (!r.ok) throw new Error('track ' + r.status)
                return r.json()
              }),
              import(asset(`race/cities/${id}.js`)),
            ])
          )
          .then(([def, mod]) => ({
            id,
            trk: buildTrack(def),
            look: mod.default(cityKit()),
            world: null,
          }))
          .catch(e => {
            cityCache.delete(id)
            throw e
          })
      )
    return cityCache.get(id)
  }
  /** What a city's look module gets to build with. */
  const cityKit = () => ({
    THREE,
    rnd,
    pick,
    canvasTex,
    glowTex,
    addBox,
    Batch,
    mergeGeos,
    palmCrown,
  })

  // ---- small helpers ------------------------------------------------------------------------------
  let seed = 7
  const rnd = () => {
    seed = (seed * 16807) % 2147483647
    return (seed - 1) / 2147483646
  } // repeatable city
  const pick = a => a[Math.floor(rnd() * a.length)]
  const canvasTex = (w, h, draw, srgb = true) => {
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    draw(c.getContext('2d'), w, h)
    const t = new THREE.CanvasTexture(c)
    if (srgb) t.colorSpace = THREE.SRGBColorSpace
    t.anisotropy = 8
    return t
  }

  /** Collects triangles (position, normal, uv, colour) and turns them into one mesh: one draw call per material. */
  function Batch() {
    const P = [],
      N = [],
      U = [],
      C = []
    const api = {
      tri(a, b, c, n, ua, ub, uc, col) {
        P.push(...a, ...b, ...c)
        N.push(...n, ...n, ...n)
        U.push(...ua, ...ub, ...uc)
        C.push(...col, ...col, ...col)
      },
      quad(a, b, c, d, n, ua, ub, uc, ud, col, colTop) {
        // a b bottom, c d top (a->b->c->d around)
        P.push(...a, ...b, ...c, ...a, ...c, ...d)
        for (let i = 0; i < 6; i++) N.push(...n)
        U.push(...ua, ...ub, ...uc, ...ua, ...uc, ...ud)
        const t = colTop || col
        C.push(...col, ...col, ...t, ...col, ...t, ...t)
      },
      geo() {
        const g = new THREE.BufferGeometry()
        g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3))
        g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3))
        g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2))
        g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3))
        g.computeBoundingSphere()
        return g
      },
      get size() {
        return P.length
      },
    }
    return api
  }
  /** A box with a yaw, walls textured in metres (one texture tile = 16 m wide, 32 m tall), roof flat. */
  function addBox(B, cx, y0, cz, w, h, d, yaw, tint, u0 = 0, roof = [0.42, 0.43, 0.46]) {
    const ca = Math.cos(yaw),
      sa = Math.sin(yaw),
      ax = [(ca * w) / 2, (sa * w) / 2],
      az = [(-sa * d) / 2, (ca * d) / 2],
      y1 = y0 + h
    const cs = [
      [cx - ax[0] - az[0], cz - ax[1] - az[1]],
      [cx + ax[0] - az[0], cz + ax[1] - az[1]],
      [cx + ax[0] + az[0], cz + ax[1] + az[1]],
      [cx - ax[0] + az[0], cz - ax[1] + az[1]],
    ]
    const lo = tint.map(c => c * 0.72)
    let u = u0
    for (let i = 0; i < 4; i++) {
      let a = cs[i],
        b = cs[(i + 1) % 4]
      const ex = b[0] - a[0],
        ez = b[1] - a[1],
        len = Math.hypot(ex, ez)
      let n = [-ez / len, 0, ex / len]
      if (((a[0] + b[0]) / 2 - cx) * n[0] + ((a[1] + b[1]) / 2 - cz) * n[2] < 0) {
        ;[a, b] = [b, a]
        n = [-n[0], 0, -n[2]]
      }
      const u1 = u + len / 16,
        v1 = h / 32
      B.quad(
        [a[0], y0, a[1]],
        [b[0], y0, b[1]],
        [b[0], y1, b[1]],
        [a[0], y1, a[1]],
        n,
        [u, 0],
        [u1, 0],
        [u1, v1],
        [u, v1],
        lo,
        tint
      )
      u = u1
    }
    const top = cs.map(c => [c[0], y1, c[1]]),
      e = [0.003, 0.003]
    const up = (p, q, r) => (q[2] - p[2]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[2] - p[2]) > 0 // (q-p)x(r-p) has +y
    const t1 = up(top[0], top[1], top[2]) ? [top[0], top[1], top[2]] : [top[0], top[2], top[1]],
      t2 = up(top[0], top[2], top[3]) ? [top[0], top[2], top[3]] : [top[0], top[3], top[2]]
    B.tri(...t1, [0, 1, 0], e, e, e, roof)
    B.tri(...t2, [0, 1, 0], e, e, e, roof)
  }

  // ---- textures ------------------------------------------------------------------------------------
  /** A wall texture from a city's facade spec: { style: curtain | ribbon | punched, wall, glass: [top, bottom], frame, lines, cols, rows }.
   * At night most windows are lit; the city then draws the texture as its own light too (see buildWorld). */
  function facade(f, night) {
    return canvasTex(256, 512, (g, W, H) => {
      const cols = f.cols || 4,
        rows = f.rows || 8,
        cw = W / cols,
        rh = H / rows,
        glass = f.glass || ['#8fb1c9', '#2f4454']
      g.fillStyle = f.wall
      g.fillRect(0, 0, W, H)
      if (f.lines) {
        g.fillStyle = 'rgba(0,0,0,.06)'
        for (let y = 0; y < H; y += 4) g.fillRect(0, y, W, 1)
      }
      const warm = night ? `rgba(255,214,150,${f.soft ?? 0.92})` : 'rgba(255,236,200,.3)',
        litAt = night ? (f.lit !== undefined ? 1 - f.lit : f.dim ? 0.6 : 0.3) : 0.74
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++) {
          const x = c * cw,
            y = r * rh,
            lit = rnd()
          if (f.style === 'curtain') {
            // curtain wall: glass edge to edge, thin mullions, sky reflected
            const gr = g.createLinearGradient(0, y, 0, y + rh)
            gr.addColorStop(0, glass[0])
            gr.addColorStop(1, glass[1])
            g.fillStyle = gr
            g.fillRect(x + 2, y + 3, cw - 4, rh - 6)
            if (lit > litAt) {
              g.fillStyle = warm
              g.fillRect(x + 2, y + 3, cw - 4, rh - 6)
            }
            g.fillStyle = 'rgba(255,255,255,.12)'
            g.fillRect(x + 2, y + 3, cw - 4, 4)
          } else if (f.style === 'ribbon') {
            // ribbon windows
            g.fillStyle = glass[1]
            g.fillRect(x, y + rh * 0.34, cw, rh * 0.4)
            if (lit > litAt) {
              g.fillStyle = warm
              g.fillRect(x + 1, y + rh * 0.34, cw - 2, rh * 0.4)
            }
            g.fillStyle = 'rgba(255,255,255,.18)'
            g.fillRect(x, y + rh * 0.34, cw, 3)
          } else {
            // punched windows with frames
            const ww = cw * 0.46,
              wh = rh * 0.56,
              wx = x + (cw - ww) / 2,
              wy = y + rh * 0.2
            g.fillStyle = f.frame || '#b9ac93'
            g.fillRect(wx - 3, wy - 3, ww + 6, wh + 6)
            const gr = g.createLinearGradient(0, wy, 0, wy + wh)
            gr.addColorStop(0, glass[0])
            gr.addColorStop(1, glass[1])
            g.fillStyle = gr
            g.fillRect(wx, wy, ww, wh)
            if (lit > (night ? litAt : 0.85)) {
              g.fillStyle = night ? warm : 'rgba(255,226,170,.35)'
              g.fillRect(wx, wy, ww, wh)
            }
            g.fillStyle = 'rgba(255,255,255,.5)'
            g.fillRect(wx + ww / 2 - 1, wy, 2, wh)
          }
        }
      g.fillStyle = f.wall
      g.fillRect(0, 0, 3, 3) // a plain wall pixel at the origin: roofs sample it
    })
  }
  const roadTex = R =>
    canvasTex(512, 1024, (g, W, H) => {
      // 18 m wide, 36 m long
      g.fillStyle = R.asphalt
      g.fillRect(0, 0, W, H)
      for (let i = 0; i < 9000; i++) {
        const v = 52 + rnd() * 30
        g.fillStyle = `rgba(${v},${v + 2},${v + 6},.55)`
        g.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 2, 1 + rnd() * 2)
      }
      for (let i = 0; i < 6; i++) {
        g.fillStyle = 'rgba(20,22,26,.10)'
        const x = W * (0.18 + 0.21 * Math.floor(rnd() * 4)) + rnd() * 14
        g.fillRect(x, 0, 18 + rnd() * 10, H)
      } // tyre-worn lanes
      const m = W / 18
      g.fillStyle = R.edge
      if (R.double) {
        ;[0.4, 0.75].forEach(o => {
          g.fillRect(o * m, 0, 0.14 * m, H)
          g.fillRect(W - (o + 0.14) * m, 0, 0.14 * m, H)
        })
      } // two lines along both kerbs
      else {
        g.fillRect(0.45 * m, 0, 0.22 * m, H)
        g.fillRect(W - 0.67 * m, 0, 0.22 * m, H)
      } // edge lines
      g.fillStyle = R.lane
      ;[-4.5, 0, 4.5].forEach(d => {
        const x = (9 + d) * m - 0.09 * m
        for (let y = 0; y < H; y += H / 3) g.fillRect(x, y, 0.18 * m, (H / 3) * 0.45)
      })
    })
  const stripeTex = (a, b) =>
    canvasTex(64, 256, (g, W, H) => {
      g.fillStyle = a
      g.fillRect(0, 0, W, H)
      g.fillStyle = b
      g.fillRect(0, 0, W, H / 2)
      g.fillStyle = 'rgba(0,0,0,.12)'
      g.fillRect(0, H * 0.78, W, H * 0.22)
    })
  const walkTex = (col, verge) =>
    canvasTex(256, 256, (g, W, H) => {
      g.fillStyle = col
      g.fillRect(0, 0, W, H)
      if (verge) {
        for (let i = 0; i < 4000; i++) {
          g.fillStyle = `rgba(${rnd() < 0.5 ? '255,255,200' : '0,40,0'},${rnd() * 0.12})`
          g.fillRect(rnd() * W, rnd() * H, 2, 3)
        }
        return
      }
      for (let i = 0; i < 2500; i++) {
        g.fillStyle = `rgba(0,0,0,${rnd() * 0.05})`
        g.fillRect(rnd() * W, rnd() * H, 2, 2)
      }
      g.fillStyle = 'rgba(0,0,0,.12)'
      for (let i = 0; i <= 4; i++) {
        g.fillRect(0, (i * H) / 4, W, 2)
      }
      g.fillRect(W * 0.5, 0, 2, H)
    })
  const blobTex = () =>
    canvasTex(256, 128, (g, W, H) => {
      const gr = g.createRadialGradient(H / 2, H / 2, 4, H / 2, H / 2, H / 2)
      gr.addColorStop(0, 'rgba(0,0,0,.66)')
      gr.addColorStop(0.65, 'rgba(0,0,0,.38)')
      gr.addColorStop(1, 'rgba(0,0,0,0)')
      g.setTransform(W / H, 0, 0, 1, 0, 0)
      g.fillStyle = gr
      g.fillRect(0, 0, H, H)
    })
  const glowTex = (inner, outer) =>
    canvasTex(128, 128, (g, W) => {
      const gr = g.createRadialGradient(W / 2, W / 2, 0, W / 2, W / 2, W / 2)
      gr.addColorStop(0, inner)
      gr.addColorStop(0.35, outer)
      gr.addColorStop(1, 'rgba(0,0,0,0)')
      g.fillStyle = gr
      g.fillRect(0, 0, W, W)
    })
  const checkerTex = () =>
    canvasTex(256, 32, (g, W, H) => {
      const n = 32
      for (let i = 0; i < n; i++)
        for (let j = 0; j < 4; j++) {
          g.fillStyle = (i + j) % 2 ? '#111' : '#f5f5f5'
          g.fillRect((i * W) / n, (j * H) / 4, W / n, H / 4)
        }
    })
  const bannerTex = () =>
    canvasTex(1024, 128, (g, W, H) => {
      const gr = g.createLinearGradient(0, 0, W, 0)
      gr.addColorStop(0, '#12131a')
      gr.addColorStop(0.5, '#1d2030')
      gr.addColorStop(1, '#12131a')
      g.fillStyle = gr
      g.fillRect(0, 0, W, H)
      for (let i = 0; i < 16; i++)
        for (let j = 0; j < 2; j++) {
          g.fillStyle = (i + j) % 2 ? '#f5f5f5' : '#111'
          g.fillRect(i * 12, j * 64, 12, 64)
          g.fillRect(W - 192 + i * 12, j * 64, 12, 64)
        }
      g.font = 'italic 800 74px Inter, -apple-system, "Segoe UI", sans-serif'
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillStyle = '#ff7a2f'
      g.fillText('AVENUE', W / 2 - 150, H / 2 + 4)
      g.fillStyle = '#ffffff'
      g.fillText('RUSH', W / 2 + 175, H / 2 + 4)
    })
  const cloudTex = () =>
    canvasTex(256, 128, (g, W, H) => {
      for (let i = 0; i < 14; i++) {
        const x = 40 + rnd() * (W - 80),
          y = 50 + rnd() * 40,
          r = 18 + rnd() * 34,
          gr = g.createRadialGradient(x, y, 0, x, y, r)
        gr.addColorStop(0, 'rgba(255,255,255,.85)')
        gr.addColorStop(1, 'rgba(255,255,255,0)')
        g.fillStyle = gr
        g.fillRect(0, 0, W, H)
      }
    })

  // ---- a city's world (built once per city, kept while the page is open) -------------------------------
  // The look (race/cities/<id>.js) is data plus two hooks: landmarks() places its own buildings before the
  // streets fill in, decor() adds what only that city has. Everything is batched or instanced, so every
  // city draws in about the same number of calls as the first one did.
  function buildWorld(city) {
    const L = city.look,
      T = city.trk,
      S = L.sky,
      night = !!L.night
    seed = L.seed || 7
    const scene = new THREE.Scene()
    scene.fog = new THREE.Fog(S.fog, S.fogNear, S.fogFar)
    const SUN = new THREE.Vector3(...S.sun).normalize(),
      v3 = a => `vec3(${a.map(x => (+x).toFixed(3)).join(',')})`
    // sky: a gradient dome with a sun (or moon) glow, stars at night; also the source of every reflection
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { sun: { value: SUN } },
      vertexShader:
        'varying vec3 vd; void main(){ vd = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
      fragmentShader: `varying vec3 vd; uniform vec3 sun;
        void main(){ float h = vd.y; vec3 zen = ${v3(S.zen)}, hor = ${v3(S.hor)}, gnd = ${v3(S.gnd)};
          vec3 c = h > 0. ? mix(hor, zen, pow(min(1., h * ${(S.spread || 1.6).toFixed(2)}), .7)) : mix(hor, gnd, min(1., -h * 5.));
          float s = max(0., dot(normalize(vd), sun)); c += ${v3(S.glow)} * (pow(s, 8.) * ${(S.glowK ?? 0.35).toFixed(3)} + pow(s, 900.) * ${(S.disc ?? 3).toFixed(2)});
          ${S.stars ? 'if (h > .04) { vec3 q = floor(vd * 520.); float n = fract(sin(dot(q, vec3(12.9898, 78.233, 37.719))) * 43758.5453); c += step(.9972, n) * .85 * smoothstep(.04, .3, h); }' : ''}
          gl_FragColor = vec4(c, 1.); }`,
    })
    const sky = new THREE.Mesh(new THREE.SphereGeometry(3000, 32, 16), skyMat)
    sky.frustumCulled = false
    scene.add(sky)
    scene.add(new THREE.HemisphereLight(S.hemi[0], S.hemi[1], S.hemi[2]))
    const sun = new THREE.DirectionalLight(S.light[0], S.light[1])
    sun.position.copy(SUN).multiplyScalar(100)
    scene.add(sun)
    const C = S.clouds || { n: 0 }
    if (C.n) {
      const clouds = cloudTex()
      for (let i = 0; i < C.n; i++) {
        const sp = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: clouds,
            color: C.color || '#ffffff',
            fog: false,
            transparent: true,
            opacity: C.opacity ?? 0.75,
            depthWrite: false,
          })
        )
        const a = rnd() * Math.PI * 2,
          r = 1300 + rnd() * 900,
          y = C.y || [260, 520]
        sp.position.set(Math.cos(a) * r, y[0] + rnd() * (y[1] - y[0]), Math.sin(a) * r)
        sp.scale.set(520 + rnd() * 400, 200 + rnd() * 120, 1)
        scene.add(sp)
      }
    }

    // ground with the water cut out of it (axis-aligned rectangles), the water below, a quay along its edges
    const W8 = (L.water && L.water.rects) || [],
      wet = (x, z, m = 0) =>
        W8.some(w => x > w.x0 - m && x < w.x1 + m && z > w.z0 - m && z < w.z1 + m)
    const noBuild = L.noBuild || [],
      blocked = (x, z, m = 0) =>
        noBuild.some(w => x > w.x0 - m && x < w.x1 + m && z > w.z0 - m && z < w.z1 + m)
    {
      const xs = [...new Set([-4000, 4000, ...W8.flatMap(w => [w.x0, w.x1])])]
          .filter(v => v >= -4000 && v <= 4000)
          .sort((a, b) => a - b),
        zs = [...new Set([-4000, 4000, ...W8.flatMap(w => [w.z0, w.z1])])]
          .filter(v => v >= -4000 && v <= 4000)
          .sort((a, b) => a - b)
      const B = Batch(),
        gc = [1, 1, 1]
      for (let i = 0; i < xs.length - 1; i++)
        for (let j = 0; j < zs.length - 1; j++) {
          const x0 = xs[i],
            x1 = xs[i + 1],
            z0 = zs[j],
            z1 = zs[j + 1]
          if (wet((x0 + x1) / 2, (z0 + z1) / 2)) continue
          B.quad(
            [x0, -0.18, z1],
            [x1, -0.18, z1],
            [x1, -0.18, z0],
            [x0, -0.18, z0],
            [0, 1, 0],
            [0, 0],
            [0, 0],
            [0, 0],
            [0, 0],
            gc
          )
        }
      scene.add(new THREE.Mesh(B.geo(), new THREE.MeshLambertMaterial({ color: L.ground })))
    }
    if (W8.length) {
      const wm = new THREE.MeshStandardMaterial({
          color: L.water.color,
          roughness: 0.08,
          metalness: 0.35,
          ...(night ? { emissive: L.water.color, emissiveIntensity: 0.15 } : {}),
        }),
        wy = L.water.y ?? -4
      W8.forEach(w => {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(w.x1 - w.x0, w.z1 - w.z0), wm)
        m.rotation.x = -Math.PI / 2
        m.position.set((w.x0 + w.x1) / 2, wy, (w.z0 + w.z1) / 2)
        scene.add(m)
        if (L.water.quay) {
          const qm = new THREE.MeshLambertMaterial({ color: L.water.quay })
          ;[
            [w.x0, w.z0, w.x1, w.z0],
            [w.x0, w.z1, w.x1, w.z1],
            [w.x0, w.z0, w.x0, w.z1],
            [w.x1, w.z0, w.x1, w.z1],
          ].forEach(([x0, z0, x1, z1]) => {
            if ((Math.abs(x0) >= 3999 && x0 === x1) || (Math.abs(z0) >= 3999 && z0 === z1)) return
            const q = new THREE.Mesh(
              new THREE.BoxGeometry(Math.max(1, x1 - x0), -wy + 0.2, Math.max(1, z1 - z0)),
              qm
            )
            q.position.set((x0 + x1) / 2, wy / 2, (z0 + z1) / 2)
            scene.add(q)
          })
        }
      })
    }
    ;(L.patches || []).forEach(pa => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(pa.x1 - pa.x0, pa.z1 - pa.z0),
        new THREE.MeshLambertMaterial({ color: pa.color })
      )
      m.rotation.x = -Math.PI / 2
      m.position.set((pa.x0 + pa.x1) / 2, pa.y ?? 0.02, (pa.z0 + pa.z1) / 2)
      scene.add(m)
    })

    // the road, its sidewalks (and a parking lane) and barriers, as ribbons along the samples
    const ribbon = (d0, d1, yOff, mat, vLen) => {
      const pos = [],
        uv = [],
        nor = [],
        idx = [],
        p = {}
      for (let i = 0; i <= T.count; i++) {
        const s = i * T.step
        ;[d0, d1].forEach((d, k) => {
          T.at(s, d, p)
          pos.push(p.x, p.y + yOff, p.z)
          uv.push(k, s / vLen)
          nor.push(0, 1, 0)
        })
      }
      for (let i = 0; i < T.count; i++) {
        const a = i * 2,
          b = a + 1,
          c = a + 2,
          d = a + 3
        idx.push(a, b, c, b, d, c)
      }
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
      g.setIndex(idx)
      const m = new THREE.Mesh(g, mat)
      scene.add(m)
      return m
    }
    const wall = (d, y0, y1, faceRight, mat, vLen, when = () => true) => {
      const pos = [],
        uv = [],
        nor = [],
        idx = []
      let n = 0
      for (let i = 0; i < T.count; i++) {
        if (!when(i)) continue
        const s0 = i * T.step,
          s1 = s0 + T.step
        const a = T.at(s0, d, {}),
          b = T.at(s1, d, {})
        const pa = [a.x, a.y + y0, a.z],
          pb = [b.x, b.y + y0, b.z],
          qa = [a.x, a.y + y1, a.z],
          qb = [b.x, b.y + y1, b.z]
        const quad = faceRight ? [pa, pb, qb, qa] : [pb, pa, qa, qb]
        quad.forEach(q => pos.push(...q))
        const nx = (faceRight ? 1 : -1) * a.rx,
          nz = (faceRight ? 1 : -1) * a.rz
        for (let k = 0; k < 4; k++) nor.push(nx, 0, nz)
        uv.push(0, s0 / vLen, 0, s1 / vLen, 1, s1 / vLen, 1, s0 / vLen)
        idx.push(n, n + 1, n + 2, n, n + 2, n + 3)
        n += 4
      }
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
      g.setIndex(idx)
      scene.add(new THREE.Mesh(g, mat))
    }
    const rt = roadTex(L.road)
    rt.wrapS = rt.wrapT = THREE.RepeatWrapping
    ribbon(
      -T.hw,
      T.hw,
      0,
      new THREE.MeshStandardMaterial({
        map: rt,
        roughness: night ? 0.55 : 0.86,
        metalness: 0,
        ...(L.roadGlow ? { emissive: L.roadGlow, emissiveIntensity: 1 } : {}),
      }),
      36
    )
    const wt = walkTex(L.walk, L.verge)
    wt.wrapS = wt.wrapT = THREE.RepeatWrapping
    const walkMat = new THREE.MeshLambertMaterial({ map: wt }),
      park = L.parking ? 3.4 : 6.5
    ribbon(T.hw + 0.7, T.hw + park, 0.16, walkMat, 6)
    ribbon(-T.hw - park, -T.hw - 0.7, 0.16, walkMat, 6)
    if (L.parking) {
      const lane = new THREE.MeshLambertMaterial({ color: L.road.asphalt })
      ribbon(T.hw + park, T.hw + 6.5, 0.04, lane, 6)
      ribbon(-T.hw - 6.5, -T.hw - park, 0.04, lane, 6)
    }
    const st = stripeTex(...L.barrier)
    st.wrapS = st.wrapT = THREE.RepeatWrapping
    const barMat = new THREE.MeshLambertMaterial({ map: st })
    const bTop = new THREE.MeshLambertMaterial({ color: '#d9d8d4' })
    ;[-1, 1].forEach(side => {
      const d = side * (T.hw + 0.15)
      wall(d, 0, 0.95, side < 0, barMat, 4)
      wall(d + side * 0.5, 0, 0.95, side > 0, bTop, 4)
      ribbon(side < 0 ? d - 0.5 : d, side < 0 ? d : d + 0.5, 0.95, bTop, 4)
    })
    // ramps and bridges: a deck edge and pillars wherever the road leaves the ground
    const raised = i => T.y[i] > 0.4 || T.y[(i + 1) % T.count] > 0.4
    const deckMat = new THREE.MeshLambertMaterial({ color: L.deck || '#a69d92' })
    ;[-1, 1].forEach(side => wall(side * (T.hw + 6.5), -1.6, 0.16, side > 0, deckMat, 4, raised))
    const pillarGeo = new THREE.BoxGeometry(1.6, 1, 1.6),
      pillars = [],
      wy = (L.water && L.water.y) ?? -4
    for (let i = 0; i < T.count; i += 7)
      if (T.y[i] > 1.5)
        [-6, 6].forEach(d => {
          const p = T.at(i * T.step, d, {}),
            floor = wet(p.x, p.z) ? wy : 0
          pillars.push([p.x, (p.y - 1.4 + floor) / 2, p.z, p.y - 1.4 - floor])
        })
    const dummy = new THREE.Object3D()
    if (pillars.length) {
      const pil = new THREE.InstancedMesh(pillarGeo, deckMat, pillars.length)
      pillars.forEach(([x, y, z, h], k) => {
        dummy.position.set(x, y, z)
        dummy.scale.set(1, h, 1)
        dummy.rotation.set(0, 0, 0)
        dummy.updateMatrix()
        pil.setMatrixAt(k, dummy.matrix)
      })
      scene.add(pil)
    }
    const steel = new THREE.MeshStandardMaterial({
      color: '#2b2f38',
      roughness: 0.45,
      metalness: 0.6,
    })
    // a bridge over each stretch of water the raised road crosses: towers and cables, or steel arches
    if (L.bridge) {
      const spans = []
      let run = null
      for (let i = 0; i <= T.count; i++) {
        const k = i % T.count,
          over = T.y[k] > 4 && wet(T.x[k], T.z[k], -4)
        if (over && !run) run = [i, i]
        else if (over) run[1] = i
        else if (run) {
          spans.push(run)
          run = null
        }
      }
      spans
        .filter(r => (r[1] - r[0]) * T.step > 20)
        .forEach(([i0, i1]) => {
          const s1 = i0 * T.step,
            s2 = i1 * T.step
          bridge(scene, T, L.bridge, s1, s2)
        })
    }

    // start / finish: a gantry with our banner and five lamps, a chequered line, grid marks
    const g0 = T.at(0, 0, {}),
      yaw = -Math.atan2(g0.fz, g0.fx),
      gantry = new THREE.Group()
    gantry.position.set(g0.x, g0.y, g0.z)
    gantry.rotation.y = yaw
    scene.add(gantry)
    ;[-1, 1].forEach(side => {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.8, 8.4, 0.8), steel)
      leg.position.set(0, 4.2, side * (T.hw + 1.6))
      gantry.add(leg)
    })
    const beam = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.9, 2 * T.hw + 4.6), steel)
    beam.position.set(0, 8.2, 0)
    gantry.add(beam)
    const banner = new THREE.Mesh(
      new THREE.PlaneGeometry(2 * T.hw + 4, 1.6),
      new THREE.MeshBasicMaterial({ map: bannerTex(), fog: !night })
    )
    banner.position.set(-0.57, 8.2, 0)
    banner.rotation.y = -Math.PI / 2
    gantry.add(banner)
    const lamps = []
    for (let i = 0; i < 5; i++) {
      const m = new THREE.MeshBasicMaterial({ color: '#30343c' }),
        l = new THREE.Mesh(new THREE.SphereGeometry(0.34, 14, 10), m)
      l.position.set(-0.62, 9.55, (i - 2) * 1.2)
      gantry.add(l)
      lamps.push(m)
    }
    const lampBack = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.95, 6.6), steel)
    lampBack.position.set(-0.45, 9.55, 0)
    gantry.add(lampBack)
    const chk = new THREE.Mesh(
      new THREE.PlaneGeometry(2 * T.hw, 1.8),
      new THREE.MeshLambertMaterial({
        map: checkerTex(),
        polygonOffset: true,
        polygonOffsetFactor: -2,
      })
    )
    chk.rotation.set(-Math.PI / 2, 0, 0)
    const cg = new THREE.Group()
    cg.add(chk)
    chk.rotation.z = Math.PI / 2
    cg.position.set(g0.x, g0.y + 0.02, g0.z)
    cg.rotation.y = yaw
    scene.add(cg)
    const gridMat = new THREE.MeshBasicMaterial({
      color: '#eeeeea',
      polygonOffset: true,
      polygonOffsetFactor: -2,
    })
    for (let k = 0; k < 5; k++) {
      const p = T.at(-8 - 7 * k + 2.6, k % 2 ? 3 : -3, {}),
        g = new THREE.Group(),
        bar = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 2.6), gridMat)
      bar.rotation.x = -Math.PI / 2
      g.add(bar)
      g.position.set(p.x, p.y + 0.02, p.z)
      g.rotation.y = -Math.atan2(p.fz, p.fx)
      scene.add(g)
    }

    // buildings: the city's landmarks first, then frontage rows along the road, then blocks behind them
    const kinds = Object.keys(L.facades),
      batches = Object.fromEntries(kinds.map(k => [k, Batch()])),
      placed = [],
      roofs = []
    const fits = (x, z, r, clear) => {
      if (wet(x, z, r + 6) || blocked(x, z, r)) return false
      if (T.dist(x, z) < clear + r) return false
      for (const q of placed)
        if ((q[0] - x) ** 2 + (q[1] - z) ** 2 < (q[2] + r) ** 2 * 0.82) return false
      return true
    }
    const tint = () => {
      const k = 0.86 + rnd() * 0.18
      return [k, k * (0.98 + rnd() * 0.04), k * (0.97 + rnd() * 0.06)]
    }
    const span = a => a[0] + rnd() * (a[1] - a[0])
    const tower = (x, z, w, d, h, yaw, kind, o = {}) => {
      placed.push([x, z, Math.max(w, d) / 2])
      const tn = tint(),
        u0 = Math.floor(rnd() * 4) / 4,
        B = batches[kind],
        roof = L.facades[kind].roof ? hex3(L.facades[kind].roof) : undefined
      if (h > 70 && rnd() < (o.setback ?? 0.7)) {
        const h1 = h * (0.55 + rnd() * 0.15)
        addBox(B, x, 0, z, w, h1, d, yaw, tn, u0, roof)
        addBox(B, x, h1, z, w * 0.78, h - h1, d * 0.78, yaw, tn, u0, roof)
        if (rnd() < 0.5) addBox(B, x, h, z, w * 0.45, h * 0.08, d * 0.45, yaw, tn, u0, roof)
        if (rnd() < (o.spires ?? 0.35)) roofs.push(['spire', x, h * 1.08, z, h * 0.18])
      } else {
        addBox(B, x, 0, z, w, h, d, yaw, tn, u0, roof)
        if (rnd() < (o.tanks || 0) && h < 50)
          roofs.push(['tank', x + (rnd() - 0.5) * w * 0.4, h, z + (rnd() - 0.5) * d * 0.4])
      }
    }
    const ctx = {
      THREE,
      scene,
      T,
      L,
      rnd,
      pick,
      span,
      wet,
      fits,
      tower,
      placed,
      roofs,
      dummy,
      steel,
      night,
      canvasTex,
      glowTex,
      mergeGeos,
      palmCrown,
      Batch,
      addBox,
      hills: o => hills(scene, o),
      lights: [],
      ticks: [],
    }
    if (L.landmarks) L.landmarks(ctx)
    const p = {}
    for (let s = 0; s < T.length; s += 0) {
      // frontage: both sides, stepping along the road
      const zn0 = L.zones[L.zone(...xz(T, s))] || {},
        w = span(zn0.width || [16, 30])
      s += w * 0.55
      ;[-1, 1].forEach(side => {
        T.at(s, 0, p)
        if (T.y[Math.floor(s / T.step) % T.count] > 0.3) return
        const zn = L.zones[L.zone(p.x, p.z)]
        if (!zn || !zn.kinds || zn.side === -side || rnd() < (zn.skip || 0)) return
        const dd = span(zn.depth || [16, 26]),
          off = T.hw + 7 + (zn.setback || 0) + dd / 2 + 1
        T.at(s, side * off, p)
        if (!fits(p.x, p.z, Math.max(w, dd) / 2, T.hw + 6.8)) return
        tower(p.x, p.z, w, dd, span(zn.h), Math.atan2(p.fz, p.fx), pick(zn.kinds), zn)
      })
      s += w * 0.55
    }
    const BL = L.blocks
    if (BL)
      for (let gx = BL.x[0]; gx <= BL.x[1]; gx += BL.step)
        for (let gz = BL.z[0]; gz <= BL.z[1]; gz += BL.step) {
          // blocks behind, on a loose grid
          const x = gx + (rnd() - 0.5) * BL.step * 0.3,
            z = gz + (rnd() - 0.5) * BL.step * 0.3,
            dc = Math.hypot(x - BL.centre[0], z - BL.centre[1])
          if (dc > BL.radius) continue
          const far = BL.far && dc > BL.far,
            zn = L.zones[L.zone(x, z)]
          if (!far && (!zn || !zn.kinds || zn.blocks === false)) continue
          if (rnd() < (BL.skip || 0)) continue
          const sz = (far ? BL.farSize : zn.blockSize) || [14, 28],
            w = span(sz),
            d = span(sz)
          if (!fits(x, z, Math.max(w, d) / 2, BL.clear || 30)) continue
          tower(
            x,
            z,
            w,
            d,
            far ? span(BL.farH) : span(zn.blockH || zn.h),
            0,
            far ? pick(BL.farKinds) : pick(zn.kinds),
            far ? {} : zn
          )
        }
    if (L.skyline) L.skyline(ctx)
    kinds.forEach(k => {
      if (!batches[k].size) return
      const f = L.facades[k],
        t = facade(f, night)
      t.wrapS = t.wrapT = THREE.RepeatWrapping
      const glassy = f.style === 'curtain'
      scene.add(
        new THREE.Mesh(
          batches[k].geo(),
          new THREE.MeshStandardMaterial({
            map: t,
            vertexColors: true,
            roughness: glassy ? 0.22 : 0.82,
            metalness: glassy ? 0.45 : 0.02,
            ...(night
              ? { emissive: '#ffffff', emissiveMap: t, emissiveIntensity: f.glow ?? 0.55 }
              : {}),
          })
        )
      )
    })
    // rooftop water tanks (wooden barrels on legs) and spires
    const tanks = roofs.filter(r => r[0] === 'tank'),
      spires = roofs.filter(r => r[0] === 'spire')
    if (tanks.length) {
      const tankGeo = new THREE.CylinderGeometry(2.1, 2.1, 3.6, 12)
      tankGeo.translate(0, 3.8, 0)
      const capGeo = new THREE.ConeGeometry(2.35, 1.6, 12)
      capGeo.translate(0, 6.4, 0)
      const tm = new THREE.InstancedMesh(
          tankGeo,
          new THREE.MeshLambertMaterial({ color: '#8a6a4c' }),
          tanks.length
        ),
        cm = new THREE.InstancedMesh(
          capGeo,
          new THREE.MeshLambertMaterial({ color: '#5b4a3c' }),
          tanks.length
        )
      tanks.forEach((r, k) => {
        dummy.position.set(r[1], r[2], r[3])
        dummy.scale.set(1, 1, 1)
        dummy.rotation.set(0, 0, 0)
        dummy.updateMatrix()
        tm.setMatrixAt(k, dummy.matrix)
        cm.setMatrixAt(k, dummy.matrix)
      })
      scene.add(tm, cm)
    }
    if (spires.length) {
      const spGeo = new THREE.CylinderGeometry(0.15, 0.9, 1, 6)
      spGeo.translate(0, 0.5, 0)
      const sm = new THREE.InstancedMesh(spGeo, steel, spires.length)
      spires.forEach((r, k) => {
        dummy.position.set(r[1], r[2] - r[4] * 0.1, r[3])
        dummy.scale.set(1, r[4], 1)
        dummy.rotation.set(0, 0, 0)
        dummy.updateMatrix()
        sm.setMatrixAt(k, dummy.matrix)
      })
      scene.add(sm)
    }

    // along the road: palms, round trees or street lamps (the city says which, zone by zone); groves off it
    const palms = [],
      trees = [],
      lampsAt = [],
      propD = T.hw + (L.parking ? 2.2 : 4.2)
    for (let s = 0, n = 0; s < T.length; s += L.propStep || 13, n++) {
      T.at(s, 0, p)
      const zn = L.zone(p.x, p.z)
      if (T.y[Math.floor(s / T.step) % T.count] > 0.3) continue
      ;[-1, 1].forEach(side => {
        const what = L.props(zn, n, rnd(), side)
        if (!what) return
        T.at(s, side * propD, p)
        if (wet(p.x, p.z, 1)) return
        if (what === 'palm') palms.push([p.x, p.z, rnd()])
        else if (what === 'tree') trees.push([p.x, p.z, rnd(), 1])
        else if (what === 'lamp')
          lampsAt.push([
            p.x,
            p.y + 0.16,
            p.z,
            side > 0 ? Math.atan2(p.fx, p.fz) : Math.atan2(-p.fx, -p.fz),
          ])
      })
    }
    ;(L.groves || []).forEach(gv => {
      for (let i = 0; i < gv.n; i++) {
        const x = gv.x0 + rnd() * (gv.x1 - gv.x0),
          z = gv.z0 + rnd() * (gv.z1 - gv.z0)
        if (T.dist(x, z) < T.hw + 9 || wet(x, z, 2) || !fits(x, z, 1, 0)) continue
        ;(rnd() < (gv.palm || 0) ? palms : trees).push([x, z, rnd()])
      }
    })
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.3, 1, 6)
    trunkGeo.translate(0, 0.5, 0)
    if (palms.length) {
      const trunks = new THREE.InstancedMesh(
        trunkGeo,
        new THREE.MeshLambertMaterial({ color: '#8b6d4f' }),
        palms.length
      )
      const crowns = new THREE.InstancedMesh(
          palmCrown(),
          new THREE.MeshLambertMaterial({
            vertexColors: true,
            side: THREE.DoubleSide,
            ...(night ? { color: '#9aa0b8' } : {}),
          }),
          palms.length
        ),
        tall = L.palmH || [8, 13]
      palms.forEach(([x, z, r], k) => {
        const h = tall[0] + r * (tall[1] - tall[0]),
          lean = (r - 0.5) * 0.12
        dummy.position.set(x, 0, z)
        dummy.rotation.set(lean, r * 6, 0)
        dummy.scale.set(1, h, 1)
        dummy.updateMatrix()
        trunks.setMatrixAt(k, dummy.matrix)
        dummy.position.set(x, h * Math.cos(lean), z + Math.sin(lean) * h)
        dummy.scale.set(1, 1, 1)
        dummy.rotation.set(0, r * 6, 0)
        dummy.updateMatrix()
        crowns.setMatrixAt(k, dummy.matrix)
      })
      scene.add(trunks, crowns)
    }
    if (trees.length) {
      const treeMesh = new THREE.InstancedMesh(
          new THREE.SphereGeometry(1, 8, 6),
          new THREE.MeshLambertMaterial({ color: L.treeColor || '#4f8f45', flatShading: true }),
          trees.length
        ),
        tTrunk = new THREE.InstancedMesh(
          trunkGeo,
          new THREE.MeshLambertMaterial({ color: '#6e5440' }),
          trees.length
        )
      trees.forEach(([x, z, r, street], k) => {
        const s = street ? 2 + r * 1.1 : 3 + r * 2.5
        /* street trees stay over the pavement */ dummy.rotation.set(0, r * 5, 0)
        dummy.position.set(x, 2.2 + s * 0.8, z)
        dummy.scale.set(s, s * 0.9, s)
        dummy.updateMatrix()
        treeMesh.setMatrixAt(k, dummy.matrix)
        dummy.position.set(x, 0, z)
        dummy.scale.set(1.2, 3, 1.2)
        dummy.updateMatrix()
        tTrunk.setMatrixAt(k, dummy.matrix)
      })
      scene.add(treeMesh, tTrunk)
    }
    if (lampsAt.length) {
      const lampGeo = mergeGeos([
        new THREE.CylinderGeometry(0.09, 0.13, 7.5, 6).translate(0, 3.75, 0),
        new THREE.BoxGeometry(2.4, 0.12, 0.12).translate(1.1, 7.4, 0),
        new THREE.BoxGeometry(0.7, 0.16, 0.34).translate(2.2, 7.3, 0),
      ])
      const lampMesh = new THREE.InstancedMesh(
        lampGeo,
        new THREE.MeshStandardMaterial({
          color: L.lampColor || '#3c424c',
          roughness: 0.5,
          metalness: 0.5,
        }),
        lampsAt.length
      )
      lampsAt.forEach(([x, y, z, a], k) => {
        dummy.position.set(x, y, z)
        dummy.rotation.set(0, a, 0)
        dummy.scale.set(1, 1, 1)
        dummy.updateMatrix()
        lampMesh.setMatrixAt(k, dummy.matrix)
        if (night)
          ctx.lights.push([x + Math.cos(a) * 2.2, y + 7.15, z - Math.sin(a) * 2.2, '#ffd59a', 5])
      })
      scene.add(lampMesh)
    }
    if (L.parked) parked(ctx)
    if (L.decor) L.decor(ctx)
    // night: every lamp and sign gets a soft glow, all of them one draw call
    if (ctx.lights.length) {
      const P = [],
        Cc = [],
        col = new THREE.Color()
      ctx.lights.forEach(([x, y, z, c]) => {
        P.push(x, y, z)
        col.set(c)
        Cc.push(col.r, col.g, col.b)
      })
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3))
      g.setAttribute('color', new THREE.Float32BufferAttribute(Cc, 3))
      scene.add(
        new THREE.Points(
          g,
          new THREE.PointsMaterial({
            size: 9,
            map: glowTex('rgba(255,255,255,1)', 'rgba(255,255,255,.35)'),
            vertexColors: true,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            sizeAttenuation: true,
            fog: false,
          })
        )
      )
    }
    return { scene, lamps, sky, ticks: ctx.ticks, exposure: S.exposure || 1.02, night }
  }
  const xz = (T, s) => {
    const q = T.at(s, 0, {})
    return [q.x, q.z]
  }
  const hex3 = h => {
    const c = new THREE.Color(h)
    return [c.r, c.g, c.b]
  }

  /** Towers and cables (suspension) or steel arches over the deck between s1 and s2. */
  function bridge(scene, T, B, s1, s2) {
    const mat = new THREE.MeshStandardMaterial({
        color: B.color,
        roughness: 0.7,
        metalness: B.kind === 'arch' ? 0.4 : 0,
      }),
      cableMat = new THREE.MeshStandardMaterial({
        color: '#2d3540',
        roughness: 0.5,
        metalness: 0.6,
      }),
      hangers = []
    if (B.kind === 'suspension') {
      const H = 34
      ;[s1, s2].forEach(s => {
        ;[-1, 1].forEach(side => {
          const p = T.at(s, side * (T.hw + 3.2), {})
          const leg = new THREE.Mesh(new THREE.BoxGeometry(2.4, p.y + 4 + H, 3), mat)
          leg.position.set(p.x, (p.y + H - 4) / 2, p.z)
          leg.rotation.y = -Math.atan2(p.fz, p.fx)
          scene.add(leg)
        })
        const c = T.at(s, 0, {})
        ;[H - 3, H - 12].forEach(hh => {
          const beam = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.2, 2 * T.hw + 9), mat)
          beam.position.set(c.x, c.y + hh, c.z)
          beam.rotation.y = -Math.atan2(c.fz, c.fx)
          scene.add(beam)
        })
      })
      ;[-1, 1].forEach(side => {
        const d = side * (T.hw + 3.2),
          pts = [],
          sp = s2 - s1
        for (let k = -6; k <= 26; k++) {
          const s = s1 + (sp * k) / 20,
            p = T.at(s, d, {})
          let h
          if (k < 0) h = H * (1 + k / 6) + 1.2 * (-k / 6)
          else if (k > 20) h = H * (1 - (k - 20) / 6) + 1.2 * ((k - 20) / 6)
          else {
            const u = (k / 20) * 2 - 1
            h = 3 + (H - 3) * u * u
          }
          pts.push(new THREE.Vector3(p.x, p.y + Math.max(1.2, h), p.z))
          if (k > 0 && k < 20) hangers.push(p.x, p.y + 0.9, p.z, p.x, p.y + Math.max(1.2, h), p.z)
        }
        scene.add(
          new THREE.Mesh(
            new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 90, 0.32, 6),
            cableMat
          )
        )
      })
    } else {
      // through arches: one steel arch each side, hangers down to the deck, stone piers in the water
      const H = B.rise || 13
      ;[-1, 1].forEach(side => {
        const d = side * (T.hw + 2.6),
          pts = []
        for (let k = 0; k <= 24; k++) {
          const s = s1 + ((s2 - s1) * k) / 24,
            p = T.at(s, d, {}),
            h = 0.4 + H * Math.sin((Math.PI * k) / 24)
          pts.push(new THREE.Vector3(p.x, p.y + h, p.z))
          if (k > 0 && k < 24 && k % 2 === 0) hangers.push(p.x, p.y + 0.9, p.z, p.x, p.y + h, p.z)
        }
        scene.add(
          new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, 0.55, 6), mat)
        )
      })
      for (let k = 1; k < 4; k++) {
        const s = s1 + ((s2 - s1) * k) / 4,
          c = T.at(s, 0, {})
        const brace = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.6, 2 * T.hw + 5.2), mat)
        brace.position.set(c.x, c.y + 0.4 + H * Math.sin((Math.PI * k) / 4) * 0.98, c.z)
        brace.rotation.y = -Math.atan2(c.fz, c.fx)
        scene.add(brace)
      }
    }
    const hg = new THREE.BufferGeometry()
    hg.setAttribute('position', new THREE.Float32BufferAttribute(hangers, 3))
    scene.add(new THREE.LineSegments(hg, new THREE.LineBasicMaterial({ color: '#3a434f' })))
  }

  /** Rolling hills or far mountains: a ring of ground rising from r0 to r1, optionally only part of the circle. */
  function hills(scene, o) {
    const segA = 160,
      segR = 12,
      P = [],
      Cc = [],
      idx = [],
      lo = new THREE.Color(o.low),
      hi = new THREE.Color(o.high),
      c = new THREE.Color(),
      a0 = o.arc ? o.arc[0] : 0,
      a1 = o.arc ? o.arc[1] : Math.PI * 2,
      cx = o.centre ? o.centre[0] : 0,
      cz = o.centre ? o.centre[1] : 0
    for (let j = 0; j <= segR; j++)
      for (let i = 0; i <= segA; i++) {
        const a = a0 + ((a1 - a0) * i) / segA,
          u = j / segR,
          r = o.r0 + (o.r1 - o.r0) * u
        const wave =
            0.55 +
            0.25 * Math.sin(a * 5 + 1.3) +
            0.15 * Math.sin(a * 13 + 0.4) +
            0.08 * Math.sin(a * 29),
          edge = o.arc ? Math.min(1, Math.min(i, segA - i) / 12) : 1
        const h = o.h * wave * Math.sin(Math.PI * Math.min(1, u * (o.peak || 1.3))) ** 0.8 * edge
        P.push(cx + Math.cos(a) * r, h - 0.3, cz + Math.sin(a) * r)
        c.copy(lo).lerp(hi, Math.min(1, h / o.h))
        Cc.push(c.r, c.g, c.b)
      }
    for (let j = 0; j < segR; j++)
      for (let i = 0; i < segA; i++) {
        const a = j * (segA + 1) + i,
          b = a + 1,
          d = a + segA + 1,
          e = d + 1
        idx.push(a, d, b, b, d, e)
      }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(Cc, 3))
    g.setIndex(idx)
    g.computeVertexNormals()
    const m = new THREE.Mesh(
      g,
      new THREE.MeshLambertMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
        flatShading: !!o.flat,
        fog: o.fog !== false,
      })
    )
    scene.add(m)
    return m
  }

  /** Parked cars, cabs and buses in the parking lane: two instanced meshes per kind (paint, glass). */
  function parked(ctx) {
    const { THREE: Th, scene, T, L, rnd: r, dummy } = ctx,
      spec = L.parked,
      slots = { car: [], cab: [], blackcab: [], bus: [] },
      p = {}
    for (let s = 30; s < T.length - 60; s += spec.every || 16) {
      if (T.y[Math.floor(s / T.step) % T.count] > 0.3) continue
      ;(spec.sides || [-1, 1]).forEach(side => {
        if (r() > (spec.keep ?? 0.5)) return
        let roll = r(),
          kind = 'car'
        for (const [k, w] of spec.mix) {
          if ((roll -= w) <= 0) {
            kind = k
            break
          }
        }
        const len = kind === 'bus' ? 10.4 : 4.6
        T.at(s, side * (T.hw + 4.95), p)
        if (ctx.wet(p.x, p.z, 2)) return
        slots[kind].push([
          p.x,
          p.y + 0.04,
          p.z,
          Math.atan2(p.fz, p.fx) + (side < 0 && spec.facing !== 'same' ? 0 : 0),
          len,
        ])
      })
    }
    const paint = { cab: '#f4c11c', blackcab: '#17191d', bus: '#c62a22' },
      cars = ['#e8e8e6', '#2d3440', '#8a1f1f', '#3f6fa8', '#9aa0a6', '#1f1f22', '#c9b48a']
    const geo = {
      car: [box(4.4, 0.9, 1.8, 0.55), box(2.3, 0.62, 1.62, 1.31, -0.2)],
      cab: [
        mergeGeos([
          box(4.5, 0.9, 1.82, 0.55),
          box(2.3, 0.1, 1.64, 1.66, -0.2),
          box(0.7, 0.26, 0.24, 1.84, -0.2),
        ]),
        box(2.3, 0.62, 1.64, 1.31, -0.2),
      ],
      blackcab: [
        mergeGeos([box(4.4, 1.0, 1.84, 0.62), box(2.5, 0.12, 1.7, 1.9, -0.35)]),
        box(2.5, 0.74, 1.66, 1.48, -0.35),
      ],
      bus: [
        mergeGeos([
          box(10.4, 1.9, 2.5, 1.2),
          box(10.4, 0.5, 2.5, 3.05),
          box(10.4, 0.26, 2.46, 4.4),
        ]),
        mergeGeos([box(10.1, 0.8, 2.54, 2.35), box(10.1, 0.8, 2.54, 3.85)]),
      ],
    }
    function box(l, h, w, y, x = 0) {
      return new Th.BoxGeometry(l, h, w).translate(x, y, 0)
    }
    const glass = new Th.MeshStandardMaterial({
        color: '#141a22',
        roughness: 0.15,
        metalness: 0.5,
      }),
      col = new Th.Color()
    Object.entries(slots).forEach(([kind, list]) => {
      if (!list.length) return
      const body = new Th.InstancedMesh(
          geo[kind][0],
          new Th.MeshStandardMaterial({ color: '#ffffff', roughness: 0.35, metalness: 0.3 }),
          list.length
        ),
        win = new Th.InstancedMesh(geo[kind][1], glass, list.length)
      list.forEach(([x, y, z, a], k) => {
        dummy.position.set(x, y, z)
        dummy.rotation.set(0, -a, 0)
        dummy.scale.set(1, 1, 1)
        dummy.updateMatrix()
        body.setMatrixAt(k, dummy.matrix)
        win.setMatrixAt(k, dummy.matrix)
        body.setColorAt(k, col.set(paint[kind] || cars[Math.floor(r() * cars.length)]))
      })
      scene.add(body, win)
    })
  }
  function mergeGeos(list) {
    const P = [],
      N = []
    list.forEach(g => {
      const q = g.index ? g.toNonIndexed() : g
      P.push(...q.attributes.position.array)
      N.push(...q.attributes.normal.array)
    })
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3))
    return g
  }
  /** Nine drooping fronds around a small top, as one geometry with a light-to-dark green gradient. */
  function palmCrown() {
    const P = [],
      C = [],
      segs = 7
    for (let f = 0; f < 9; f++) {
      const a = (f / 9) * Math.PI * 2 + (f % 2) * 0.2,
        ca = Math.cos(a),
        sa = Math.sin(a),
        L = 4.2 + (f % 3) * 0.5
      for (let i = 0; i < segs; i++) {
        const pt = k => {
          const u = k / segs,
            r = u * L,
            y = 0.5 * Math.sin(u * 2.2) * 1.4 - u * u * 2.6,
            w = (1 - u) * 0.85 + 0.05
          return [r, y, w]
        }
        const [r0, y0, w0] = pt(i),
          [r1, y1, w1] = pt(i + 1)
        const P0 = (r, y, w, side) => [
          ca * r - sa * w * side,
          y - Math.abs(side) * w * 0.25,
          sa * r + ca * w * side,
        ]
        const a0 = P0(r0, y0, w0, -1),
          b0 = P0(r0, y0, w0, 1),
          a1 = P0(r1, y1, w1, -1),
          b1 = P0(r1, y1, w1, 1),
          c0 = [ca * r0, y0 + 0.08, sa * r0],
          c1 = [ca * r1, y1 + 0.08, sa * r1]
        P.push(...a0, ...c0, ...c1, ...a0, ...c1, ...a1, ...c0, ...b0, ...b1, ...c0, ...b1, ...c1)
        const g0 = [0.22 + i * 0.02, 0.52 - i * 0.025, 0.2],
          g1 = [0.2 + (i + 1) * 0.02, 0.52 - (i + 1) * 0.025, 0.2]
        ;[g0, g0, g1, g0, g1, g1, g0, g0, g1, g0, g1, g1].forEach(c => C.push(...c))
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3))
    g.computeVertexNormals()
    return g
  }

  // ---- cars: our own wedge-shaped coupe ---------------------------------------------------------------
  let carParts = null
  function makeCarParts() {
    const body = new THREE.Shape()
    body.moveTo(-2.2, 0.26)
    body.lineTo(-2.28, 0.6)
    body.quadraticCurveTo(-2.3, 0.86, -2.02, 0.9)
    body.lineTo(-1.15, 0.93)
    body.lineTo(0.9, 0.88)
    body.quadraticCurveTo(1.7, 0.8, 2.12, 0.58)
    body.quadraticCurveTo(2.32, 0.5, 2.3, 0.36)
    body.lineTo(2.18, 0.24)
    body.lineTo(-2.1, 0.24)
    body.closePath()
    const bodyGeo = new THREE.ExtrudeGeometry(body, {
      depth: 1.68,
      bevelEnabled: true,
      bevelThickness: 0.15,
      bevelSize: 0.12,
      bevelSegments: 5,
      curveSegments: 14,
    })
    bodyGeo.translate(0, 0, -0.84)
    bodyGeo.computeVertexNormals()
    const cab = new THREE.Shape()
    cab.moveTo(-1.32, 0.9)
    cab.quadraticCurveTo(-0.78, 1.24, -0.12, 1.28)
    cab.quadraticCurveTo(0.48, 1.29, 1.02, 0.9)
    cab.closePath()
    const cabGeo = new THREE.ExtrudeGeometry(cab, {
      depth: 1.18,
      bevelEnabled: true,
      bevelThickness: 0.1,
      bevelSize: 0.09,
      bevelSegments: 4,
      curveSegments: 16,
    })
    cabGeo.translate(0, 0, -0.59)
    const roof = new THREE.Shape()
    roof.moveTo(-0.95, 1.17)
    roof.quadraticCurveTo(-0.5, 1.31, -0.05, 1.335)
    roof.quadraticCurveTo(0.3, 1.335, 0.5, 1.27)
    roof.lineTo(0.48, 1.22)
    roof.quadraticCurveTo(-0.1, 1.3, -0.9, 1.13)
    roof.closePath()
    const roofGeo = new THREE.ExtrudeGeometry(roof, {
      depth: 0.9,
      bevelEnabled: true,
      bevelThickness: 0.06,
      bevelSize: 0.05,
      bevelSegments: 3,
    })
    roofGeo.translate(0, 0, -0.45)
    const tyreGeo = new THREE.CylinderGeometry(0.37, 0.37, 0.32, 22)
    tyreGeo.rotateX(Math.PI / 2)
    const rimGeo = new THREE.CylinderGeometry(0.25, 0.25, 0.34, 10)
    rimGeo.rotateX(Math.PI / 2)
    return {
      bodyGeo,
      cabGeo,
      roofGeo,
      tyreGeo,
      rimGeo,
      dark: new THREE.MeshStandardMaterial({ color: '#15171c', roughness: 0.55, metalness: 0.3 }),
      glass: new THREE.MeshPhysicalMaterial({
        color: '#0b1117',
        roughness: 0.04,
        metalness: 0.3,
        clearcoat: 1,
        clearcoatRoughness: 0.02,
      }),
      tyre: new THREE.MeshStandardMaterial({ color: '#141414', roughness: 0.9 }),
      rim: new THREE.MeshStandardMaterial({ color: '#c9ccd2', roughness: 0.25, metalness: 0.9 }),
      tail: new THREE.MeshBasicMaterial({ color: '#ff2638' }),
      head: new THREE.MeshBasicMaterial({ color: '#f4f7ff' }),
      blob: new THREE.MeshBasicMaterial({
        map: blobTex(),
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
      }),
      flame: glowTex('rgba(235,248,255,1)', 'rgba(70,160,255,.7)'),
      redGlow: glowTex('rgba(255,90,90,.9)', 'rgba(255,30,50,.35)'),
    }
  }
  function makeCar(paint) {
    const P = carParts || (carParts = makeCarParts()),
      car = new THREE.Group(),
      tilt = new THREE.Group(),
      tailMat = P.tail.clone()
    car.add(tilt)
    const paintMat = new THREE.MeshPhysicalMaterial({
      color: paint,
      metalness: 0.62,
      roughness: 0.22,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      envMapIntensity: 1.35,
    })
    const add = (geo, mat, x, y, z, parent = tilt) => {
      const m = new THREE.Mesh(geo, mat)
      m.position.set(x, y, z)
      parent.add(m)
      return m
    }
    add(P.bodyGeo, paintMat, 0, 0, 0)
    add(P.cabGeo, P.glass, 0, 0, 0)
    add(P.roofGeo, paintMat, 0, 0, 0)
    add(new THREE.BoxGeometry(0.32, 0.26, 1.76), P.dark, -2.3, 0.34, 0) // diffuser
    add(new THREE.BoxGeometry(0.5, 0.07, 1.9), P.dark, 2.3, 0.22, 0) // splitter
    ;[-1, 1].forEach(sd => {
      add(new THREE.BoxGeometry(0.06, 0.09, 0.6), tailMat, -2.45, 0.68, sd * 0.58)
      add(new THREE.BoxGeometry(0.06, 0.05, 0.42), P.head, 2.36, 0.52, sd * 0.62).rotation.y =
        sd * 0.25
      add(new THREE.BoxGeometry(1.2, 0.22, 0.05), P.dark, -0.2, 0.52, sd * 1.0)
      add(new THREE.BoxGeometry(0.22, 0.1, 0.14), paintMat, 0.72, 1.0, sd * 0.86)
    })
    add(new THREE.BoxGeometry(0.05, 0.05, 1.5), tailMat, -2.455, 0.7, 0) // full-width light bar
    add(new THREE.BoxGeometry(0.04, 0.26, 1.46), P.dark, -2.445, 0.46, 0) // dark rear panel under it
    ;[-1, 1].forEach(sd =>
      add(new THREE.BoxGeometry(0.05, 0.16, 0.16), tailMat, -2.45, 0.64, sd * 0.8)
    ) // corner lamps
    const wing = add(new THREE.BoxGeometry(0.42, 0.05, 1.86), P.dark, -1.98, 1.16, 0)
    wing.rotation.z = 0.08
    ;[-0.55, 0.55].forEach(z =>
      add(new THREE.BoxGeometry(0.08, 0.24, 0.05), P.dark, -1.92, 1.02, z)
    )
    const pipes = [-0.28, 0.28].map(z => {
      const m = add(
        new THREE.CylinderGeometry(0.075, 0.075, 0.14, 10).rotateZ(Math.PI / 2),
        P.rim,
        -2.47,
        0.36,
        z
      )
      return m
    })
    const wheels = []
    ;[
      [1.42, 1],
      [1.42, -1],
      [-1.36, 1],
      [-1.36, -1],
    ].forEach(([x, sd]) => {
      const w = new THREE.Group()
      w.position.set(x, 0.37, sd * 0.86)
      add(P.tyreGeo, P.tyre, 0, 0, 0, w)
      add(P.rimGeo, P.rim, 0, 0, sd * 0.005, w)
      car.add(w)
      wheels.push(w)
    })
    const blob = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 2.9), P.blob)
    blob.rotation.x = -Math.PI / 2
    blob.position.y = 0.03
    car.add(blob)
    const flames = pipes.map(pp => {
      const sp = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: P.flame,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      )
      sp.position.set(pp.position.x - 0.35, pp.position.y, pp.position.z)
      sp.scale.set(0.01, 0.01, 1)
      tilt.add(sp)
      return sp
    })
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: P.redGlow,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0.5,
      })
    )
    glow.position.set(-2.56, 0.7, 0)
    glow.scale.set(3, 0.7, 1)
    tilt.add(glow)
    return { obj: car, tilt, wheels, flames, glow, paintMat, tailMat, spin: 0, yaw: 0, steer: 0 }
  }

  // ---- the panel ----------------------------------------------------------------------------------------
  function panel(kit) {
    const el = kit.el,
      ord = n =>
        n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th')
    const fmt = t =>
      t === null || t === undefined
        ? '—'
        : `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`
    let root,
      stage,
      canvas,
      fx,
      fxc,
      hud = {},
      renderer = null,
      camera = null,
      alive = true,
      raf = 0,
      ro = null,
      W = 0,
      H = 0
    let st = null,
      stAt = 0,
      lastN = -1,
      lastPhase = ''
    const cars = new Map() // car key -> { view, s, d, v, b, rs, rd, ... }
    let follow = null // spectators: the car key they follow (null: the leader)
    const keys = new Set()
    let touch = null,
      mouse = null // mouse: cursor x across the stage (0..1) and its smoothed steer
    const me = {
      s: 0,
      d: 0,
      v: 0,
      lat: 0,
      steer: 0,
      boost: 1,
      boosting: false,
      boostLock: false,
      fin: false,
      sentAt: 0,
      bumpT: 0,
      scrape: 0,
    }
    const camS = { pos: null, look: null, fov: 62, shake: 0, orbit: 0 }
    let engine = null,
      lastBeep = 99,
      toldGo = false,
      finishShown = false
    const myId = () => kit.myId()
    const mine = () => st && st.cars.find(c => c.id && c.id === myId())
    const seated = () => !!(st && st.seats.includes(myId()))
    const raceClock = () =>
      st
        ? st.t +
          (st.phase === 'countdown' || st.phase === 'racing'
            ? (performance.now() - stAt) / 1000
            : 0)
        : 0

    function mount(host) {
      root = host
      root.classList.add('rr')
      stage = el('div', 'g-stage rr-stage')
      stage.tabIndex = 0
      stage.setAttribute('aria-label', 'Avenue Rush race')
      canvas = el('canvas', 'rr-gl')
      fx = el('canvas', 'rr-fx')
      fxc = fx.getContext('2d')
      hud.root = el('div', 'rr-hud')
      hud.pos = el('div', 'rr-pos')
      hud.lap = el('div', 'rr-lap')
      hud.spd = el('div', 'rr-spd')
      hud.count = el('div', 'rr-count')
      hud.chips = el('div', 'rr-chips')
      hud.watch = el('div', 'rr-watch')
      hud.vig = el('div', 'rr-vig')
      hud.flag = el('div', 'rr-flag')
      hud.spd.innerHTML =
        '<b>0</b><span>km/h</span><i class="rr-bwrap"><kbd>Shift</kbd><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M7 .5 1.8 7H6l-1 4.5L10.2 5H6z"/></svg><i class="rr-boost"><i></i></i></i>'
      hud.boost = hud.spd.querySelector('.rr-boost > i')
      hud.num = hud.spd.querySelector('b')
      hud.card = el('div', 'rr-card')
      hud.load = el('div', 'rr-load')
      hud.load.innerHTML = '<i></i><span>Building the city…</span>'
      hud.scrimT = el('div', 'rr-scrim t')
      hud.scrimB = el('div', 'rr-scrim b')
      hud.root.append(
        hud.vig,
        hud.scrimT,
        hud.scrimB,
        hud.chips,
        hud.watch,
        hud.pos,
        hud.lap,
        hud.spd,
        hud.count,
        hud.flag,
        hud.card
      )
      stage.append(canvas, fx, hud.root, hud.load)
      root.append(stage)
      stage.addEventListener('pointerdown', e => {
        stage.focus({ preventScroll: true })
        if (e.pointerType !== 'mouse' && !e.target.closest('button')) {
          touch = { x: e.clientX, id: e.pointerId }
          stage.setPointerCapture(e.pointerId)
        }
      })
      stage.addEventListener('pointermove', e => {
        if (touch && e.pointerId === touch.id) touch.x = e.clientX
        else if (e.pointerType === 'mouse' && !e.target.closest('.rr-card')) {
          const r = stage.getBoundingClientRect()
          const u = (e.clientX - r.left) / r.width
          if (!mouse) mouse = { u, s: 0, x0: e.clientX }
          mouse.u = u
        }
      })
      stage.addEventListener('pointerleave', e => {
        if (e.pointerType === 'mouse') mouse = null
      }) // off the game: straight ahead
      const up = e => {
        if (touch && e.pointerId === touch.id) touch = null
      }
      stage.addEventListener('pointerup', up)
      stage.addEventListener('pointercancel', up)
      stage.style.touchAction = 'none'
      addEventListener('blur', release)
      document.addEventListener('visibilitychange', release)
      loadThree()
        .then(start)
        .catch(e => {
          console.error('Avenue Rush failed to start', e)
          if (alive)
            hud.load.innerHTML = '<span>The race could not load. Close and open it again.</span>'
        })
      paintCard()
    }

    // ---- which city is on screen: always the race's own (st.city), so racers and watchers see the same one ----
    let shown = null,
      pending = null
    const envs = new Map()
    const wantCity = () => (st && st.city ? st.city : lastCity.get() || DEFAULT_CITY)
    const cityName = id => (CITIES.find(c => c.id === id) || CITIES[0]).name
    const wantLevel = () => (st && st.level ? st.level : lastLevel.get() || DEFAULT_LEVEL)
    const levelName = id => (LEVELS.find(l => l.id === id) || LEVELS[1]).name
    function ensureCity() {
      const id = wantCity()
      if (!renderer || id === shown || id === pending) return
      pending = id
      hud.load.style.display = ''
      hud.load.innerHTML = `<i></i><span>Building ${cityName(id)}…</span>`
      loadCity(id)
        .then(c => {
          if (pending === id) pending = null
          if (!alive) return
          if (wantCity() !== id) return ensureCity()
          showCity(c)
        })
        .catch(e => {
          if (pending === id) pending = null
          console.error('Avenue Rush city failed to load', e)
          if (alive)
            hud.load.innerHTML =
              '<span>That city could not load. Close and open the race again.</span>'
        })
    }
    function showCity(c) {
      if (world) {
        cars.forEach(r => {
          if (r.view) {
            world.scene.remove(r.view.obj)
            r.view = null
          }
        })
        if (world.parked) {
          world.parked.forEach(v => world.scene.remove(v.obj))
          world.parked.clear()
        }
      }
      if (!c.world) c.world = buildWorld(c)
      world = c.world
      trk = c.trk
      shown = c.id
      // reflections: the city's sky dome, blurred, on every glossy surface (paint, glass towers, water); one per city, made once
      if (!envs.has(c.id)) {
        const pm = new THREE.PMREMGenerator(renderer),
          skyOnly = new THREE.Scene()
        skyOnly.add(new THREE.Mesh(world.sky.geometry, world.sky.material))
        envs.set(c.id, pm.fromScene(skyOnly, 0.02))
        pm.dispose()
      }
      world.scene.environment = envs.get(c.id).texture
      renderer.toneMappingExposure = world.exposure
      camPos = null
      hud.load.style.display = 'none'
      if (mine()) resetMine()
      paintCard()
    }

    function start() {
      if (!alive) return
      try {
        renderer = new THREE.WebGLRenderer({
          canvas,
          antialias: true,
          powerPreference: 'high-performance',
        })
      } catch {
        hud.load.innerHTML = '<span>This browser cannot show 3D right now.</span>'
        return
      }
      renderer.toneMapping = THREE.ACESFilmicToneMapping
      renderer.toneMappingExposure = 1.02
      renderer.outputColorSpace = THREE.SRGBColorSpace
      camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.3, 3200)
      ro = new ResizeObserver(resize)
      ro.observe(stage)
      resize()
      stage.focus({ preventScroll: true })
      ensureCity()
      let last = performance.now()
      const loop = now => {
        if (!alive) return
        raf = requestAnimationFrame(loop)
        const dt = Math.min(0.05, (now - last) / 1000)
        last = now
        frame(dt, now)
      }
      raf = requestAnimationFrame(loop)
    }
    function resize() {
      if (!renderer) return
      const r = stage.getBoundingClientRect()
      W = Math.max(1, Math.round(r.width))
      H = Math.max(1, Math.round(r.height))
      const dpr = Math.min(window.devicePixelRatio || 1, W * H > 1.4e6 ? 1.25 : 1.6)
      renderer.setPixelRatio(dpr)
      renderer.setSize(W, H, false)
      fx.width = Math.round(W * Math.min(2, window.devicePixelRatio || 1))
      fx.height = Math.round(H * Math.min(2, window.devicePixelRatio || 1))
      camera.aspect = W / H
      camera.updateProjectionMatrix()
    }

    // ---- state from the server ----
    function onState(s) {
      const prev = st
      st = s
      stAt = performance.now()
      ensureCity()
      if (s.n !== lastN && (s.phase === 'countdown' || s.phase === 'racing')) {
        lastN = s.n
        resetMine()
      }
      if (s.phase !== lastPhase) {
        if (s.phase === 'countdown') {
          lastBeep = 99
          toldGo = false
          finishShown = false
        }
        if (s.phase === 'over' && prev && prev.phase !== 'over') kit.SFX.win()
        lastPhase = s.phase
        paintCard()
      } else if (s.phase === 'lobby' || s.phase === 'waiting' || s.phase === 'over') paintCard()
      const now = performance.now(),
        seen = new Set()
      s.cars.forEach(c => {
        const k = c.id ? 'p' + c.id : 'c' + c.name
        seen.add(k)
        let r = cars.get(k)
        if (!r) {
          r = { key: k, s: c.s, d: c.d, v: c.v, rs: c.s, rd: c.d, view: null, slot: c.slot }
          cars.set(k, r)
        }
        Object.assign(r, {
          s: c.s,
          d: c.d,
          v: c.v,
          b: c.b,
          fin: c.fin,
          id: c.id,
          name: c.name,
          at: now,
        })
        if (Math.abs(r.rs - c.s) > 40) {
          r.rs = c.s
          r.rd = c.d
        }
      })
      ;[...cars.keys()].forEach(k => {
        if (!seen.has(k)) {
          const r = cars.get(k)
          if (r.view && world) world.scene.remove(r.view.obj)
          if (r.chip) r.chip.remove()
          cars.delete(k)
        }
      })
    }
    function resetMine() {
      const c = mine()
      if (!c) return
      Object.assign(me, {
        s: c.s,
        d: c.d,
        v: 0,
        lat: 0,
        steer: 0,
        boost: 1,
        boosting: false,
        boostLock: false,
        fin: false,
        scrape: 0,
      })
    }

    // ---- the lobby and results card ----
    function paintCard() {
      if (!hud.card) return
      const ph = st ? st.phase : 'waiting',
        sit = seated()
      // rebuilt only when what it shows changes: the server ticks 30 times a second in the lobby and on the results, and a
      // card rebuilt that often would swap its buttons out from under the pointer (the lobby countdown text updates in frame())
      const key = JSON.stringify([
        ph,
        sit,
        st && st.seats,
        st && st.names,
        st && st.n,
        st && st.city,
        st && st.level,
        st && st.host,
        ph === 'over' && st.cars.map(c => [c.id, c.name, c.fin]),
      ])
      if (key === hud.cardKey) return
      hud.cardKey = key
      hud.card.replaceChildren()
      hud.card.className = 'rr-card'
      const racing = ph === 'countdown' || ph === 'racing'
      hud.root.classList.toggle('racing', racing || ph === 'over')
      if (racing) {
        hud.card.classList.add('hide')
        return
      }
      const title = el('div', 'rr-title')
      title.innerHTML = '<b>AVENUE</b> RUSH'
      const sub = el(
        'div',
        'rr-sub',
        `${cityName(wantCity())} · ${levelName(wantLevel())} · ${st ? st.laps : 2} laps · 5 cars`
      )
      const acts = el('div', 'rr-acts'),
        btn = (label, cls, fn) => {
          const b = el('button', 'g-btn ' + cls, label)
          b.onclick = e => {
            e.stopPropagation()
            fn()
            stage.focus({ preventScroll: true })
          }
          acts.append(b)
          return b
        }
      if (ph === 'over') {
        hud.card.classList.add('results')
        const list = el('ol', 'rr-res'),
          ordered = order(st.cars),
          best = ordered[0] && ordered[0].fin
        ordered.forEach((c, i) => {
          const li = el('li', c.id === myId() ? 'me' : '')
          const dot = el('i')
          dot.style.background = paintOf(c)
          li.append(
            dot,
            el('span', 'rr-nm', standing(c, i)),
            el(
              'span',
              'rr-tm',
              c.fin === null ? 'DNF' : i === 0 ? fmt(c.fin) : '+' + (c.fin - best).toFixed(2)
            )
          )
          list.append(li)
        })
        const head = el('div', 'rr-title')
        const mineAt = ordered.findIndex(c => c.id === myId())
        head.textContent =
          mineAt >= 0
            ? mineAt === 0
              ? 'You win!'
              : `You finished ${ord(mineAt + 1)}`
            : 'Race results'
        hud.card.append(
          head,
          el('div', 'rr-sub rr-rlevel', `${cityName(st.city)} · ${levelName(st.level)}`),
          list
        )
        if (sit && st.host === myId()) hud.card.append(cityPicker(true), levelPicker(true))
        hud.card.append(acts)
        if (sit) {
          btn('Race again', 'primary', () => kit.send({ t: 'gready' })).focus({
            preventScroll: true,
          })
          btn('Leave', '', () => kit.send({ t: 'gleave' }))
        } else btn('Join', 'primary', () => kit.send({ t: 'gjoin' }))
        return
      }
      const grid = el('div', 'rr-grid'),
        people = st
          ? st.seats.map((id, i) => ({ id, name: st.names[i] })).filter(q => q.id !== null)
          : []
      people.forEach(q =>
        grid.append(
          el('span', q.id === myId() ? 'you' : 'on', q.id === myId() ? `${q.name} · you` : q.name)
        )
      )
      AI_NAMES.slice(0, 5 - people.length).forEach(n => grid.append(el('span', 'open', n))) // open seats: the computer drives them unless someone joins
      const host = ph === 'waiting' || (ph === 'lobby' && st.host === myId())
      hud.card.append(title, sub, cityPicker(host), levelPicker(host), grid, acts)
      if (ph === 'lobby') {
        const t = el('div', 'rr-sub rr-timer', `Starting in ${Math.ceil(st.timer)}`)
        hud.card.insertBefore(t, acts)
        if (sit) {
          btn('Start now', 'primary', () => kit.send({ t: 'gready' }))
          btn('Leave', '', () => kit.send({ t: 'gleave' }))
        } else btn('Join', 'primary', () => kit.send({ t: 'gjoin' }))
      } else
        btn('Race', 'primary', () => {
          const own = lastCity.get(),
            lv = lastLevel.get()
          if (st && !st.picked && own && own !== st.city) kit.send({ t: 'glevel', level: own })
          if (st && lv && lv !== st.level) kit.send({ t: 'glevel', level: lv })
          kit.send({ t: 'gjoin' })
          kit.SFX.beep()
        }).focus({ preventScroll: true })
    }
    /** Five city cards with a small preview. The host picks (anyone before a race); everyone else sees the pick. */
    function cityPicker(canPick) {
      const cur = wantCity(),
        row = el('div', 'rr-cities' + (canPick ? '' : ' locked')),
        hostName = st && st.host ? st.names[st.seats.indexOf(st.host)] : ''
      CITIES.forEach(c => {
        const b = el('button', 'rr-city' + (c.id === cur ? ' on' : ''))
        b.type = 'button'
        b.dataset.city = c.id
        b.title = c.sub
        b.setAttribute('aria-pressed', c.id === cur ? 'true' : 'false')
        b.disabled = !canPick && c.id !== cur
        const img = el('i', 'rr-cimg c-' + c.id)
        img.style.backgroundImage = `url(${asset(`race/previews/${c.id}.jpg`)})`
        b.append(img, el('b', '', c.name))
        b.onclick = e => {
          e.stopPropagation()
          stage.focus({ preventScroll: true })
          if (!canPick || c.id === cur) return
          lastCity.set(c.id)
          kit.send({ t: 'glevel', level: c.id })
          kit.SFX.beep()
          loadCity(c.id).catch(() => {})
        }
        row.append(b)
      })
      const wrap = el('div', 'rr-cwrap')
      wrap.append(row)
      if (!canPick && hostName)
        wrap.append(el('div', 'rr-chint', `${hostName} picks the city and level`))
      return wrap
    }
    /** Easy, Normal, Hard: how well the computer cars drive. Same rule as the city: the host picks, everyone sees it. */
    function levelPicker(canPick) {
      const cur = wantLevel(),
        row = el('div', 'rr-levels' + (canPick ? '' : ' locked'))
      LEVELS.forEach(l => {
        const b = el('button', 'rr-lvl' + (l.id === cur ? ' on' : ''), l.name)
        b.type = 'button'
        b.dataset.level = l.id
        b.setAttribute('aria-pressed', l.id === cur ? 'true' : 'false')
        b.disabled = !canPick && l.id !== cur
        b.onclick = e => {
          e.stopPropagation()
          stage.focus({ preventScroll: true })
          if (!canPick || l.id === cur) return
          lastLevel.set(l.id)
          kit.send({ t: 'glevel', level: l.id })
          kit.SFX.beep()
        }
        row.append(b)
      })
      return row
    }
    const order = list =>
      [...list].sort((a, b) =>
        a.fin !== null && b.fin !== null
          ? a.fin - b.fin
          : a.fin !== null
            ? -1
            : b.fin !== null
              ? 1
              : b.s - a.s
      )
    const paintOf = c => {
      // you: orange. Watching: the first person on the grid is orange. Everyone else by grid slot.
      if (!st || !st.cars.length) return RIVALS[0]
      const hero = mine() || st.cars.find(q => q.id)
      if (hero && c.id === hero.id && (c.id || c.name === hero.name)) return MINE
      const others = [...st.cars]
        .filter(q => !(hero && q.id === hero.id && q.id))
        .sort((a, b) => a.slot - b.slot)
      return RIVALS[
        Math.max(
          0,
          others.findIndex(q => (q.id ? q.id === c.id : q.name === c.name && !c.id))
        ) % RIVALS.length
      ]
    }

    // ---- input ----
    function key(e, down) {
      const k = (e.key || '').toLowerCase(),
        code = e.code || ''
      // Layout: Space accelerates, Enter brakes, Shift boosts; steer with the mouse or Left/Right (A/D). Up/W and Down/S stay as extras.
      if (k === 'enter' && down && st && st.phase === 'over' && seated()) {
        kit.send({ t: 'gready' })
        return true
      } // on the results card Enter is Race again
      const map = {
        arrowleft: 'L',
        a: 'L',
        arrowright: 'R',
        d: 'R',
        ' ': 'U',
        arrowup: 'U',
        w: 'U',
        enter: 'D',
        arrowdown: 'D',
        s: 'D',
        shift: 'B',
      }
      const act =
        map[k] ||
        (code === 'Space'
          ? 'U'
          : code === 'Enter' || code === 'NumpadEnter'
            ? 'D'
            : code.startsWith('Shift')
              ? 'B'
              : null)
      if (!act) return false
      if (act === 'L' || act === 'R') mouse = null // keys take over steering until the mouse moves again
      if (down) keys.add(act)
      else keys.delete(act)
      if (act === 'B' && !down) me.boostLock = false
      return true
    }

    // ---- the frame ----
    const tmp = {},
      V3 = () => new THREE.Vector3()
    let camPos = null,
      camLook = null,
      photo = null // photo: a fixed camera for the lobby card images (test hook only)
    function frame(dt, now) {
      if (!world) return
      if (!st || shown !== st.city) {
        render()
        return
      } // the race's city is still loading: no driving on another track
      const ph = st.phase,
        t = raceClock(),
        myCar = mine(),
        driving = myCar && (ph === 'racing' || ph === 'countdown')
      if (driving) drive(dt, ph === 'racing' && t > 0)
      // others: carried forward from the last report, then eased in
      cars.forEach(r => {
        if (myCar && r.id === myId()) {
          r.rs = me.s
          r.rd = me.d
          r.rv = me.v
          return
        }
        const age = Math.min(0.35, (now - r.at) / 1000),
          want = r.s + (ph === 'racing' && r.fin === null ? r.v * age : 0)
        const k = 1 - Math.exp(-dt * 10)
        r.rs += (want - r.rs) * k
        r.rd += (r.d - r.rd) * k
        r.rv = r.v
      })
      if (driving && ph === 'racing') collide(dt)
      placeCars(dt, now)
      lightsAndCount(t, ph)
      chase(dt, now, ph)
      paintHud(t, ph, myCar)
      speedLines(dt)
      sound(ph)
      if (driving && now - me.sentAt > 50) {
        me.sentAt = now
        kit.send({
          t: 'ginput',
          pose: [+me.s.toFixed(2), +me.d.toFixed(2), +me.v.toFixed(2), me.boosting ? 1 : 0],
        })
      }
      if (ph === 'lobby' && hud.timerEl !== Math.ceil(st.timer - (now - stAt) / 1000)) {
        hud.timerEl = Math.ceil(st.timer - (now - stAt) / 1000)
        const te = hud.card.querySelector('.rr-timer')
        if (te) te.textContent = `Starting in ${Math.max(1, hud.timerEl)}`
      }
      render()
    }
    function drive(dt, go) {
      const T = trk,
        edge = T.hw - EDGE_PAD
      let throttle = keys.has('U'),
        brake = keys.has('D'),
        steerIn = (keys.has('R') ? 1 : 0) - (keys.has('L') ? 1 : 0),
        boostKey = keys.has('B')
      if (touch) {
        const r = stage.getBoundingClientRect()
        throttle = true
        steerIn = Math.max(-1, Math.min(1, ((touch.x - r.left) / r.width - 0.5) * 3))
      } else if (mouse && !keys.has('L') && !keys.has('R')) {
        // mouse: the cursor's x across the screen, centre is straight, a small dead zone, full lock at 70% of the way to an edge, eased
        const off = (mouse.u - 0.5) * 2,
          dz = 0.06,
          a = Math.max(0, Math.abs(off) - dz) / (0.7 - dz),
          want = Math.sign(off) * Math.min(1, a) ** 1.4
        mouse.s += (want - mouse.s) * Math.min(1, dt * 12)
        steerIn = mouse.s
      }
      if (!go) {
        me.v = 0
        return
      }
      if (me.fin) {
        throttle = false
        brake = false
        steerIn = Math.max(-1, Math.min(1, -me.d * 0.15))
        boostKey = false
        me.v = Math.max(18, me.v - 9 * dt)
      }
      me.steer += (steerIn - me.steer) * Math.min(1, dt * (steerIn ? 7 : 9))
      // boost: hold Space while the meter has charge; it refills when you let go
      const canBoost = boostKey && !me.boostLock && me.boost > 0.02 && throttle !== false
      if (canBoost && !me.boosting) kit.SFX.swish && whoosh()
      me.boosting = canBoost
      if (me.boosting) {
        me.boost = Math.max(0, me.boost - dt / BOOST_USE)
        if (me.boost <= 0.02) me.boostLock = true
      } else me.boost = Math.min(1, me.boost + dt / BOOST_FILL)
      const top = me.boosting ? BOOST_TOP : TOP
      if (throttle || me.boosting)
        me.v +=
          (ACC * Math.max(0, 1 - me.v / top) ** 1.3 +
            (me.boosting ? BOOST_ACC * (1 - me.v / BOOST_TOP) : 0)) *
          dt
      if (brake) me.v = Math.max(0, me.v - BRAKE * dt)
      if (!throttle && !brake && !me.boosting) me.v = Math.max(0, me.v - (1.2 + me.v * 0.018) * dt)
      if (me.v > top) me.v = Math.max(top, me.v - 10 * dt)
      // steering moves you across the road; corners push you to the outside the faster you take them
      const steerRate = 6 + Math.min(me.v, 70) * 0.14,
        want = me.steer * steerRate
      me.lat += (want - me.lat) * Math.min(1, dt * 8)
      const push = -T.curvAt(me.s) * me.v * me.v * 0.3
      me.d += (me.lat + push) * dt
      me.s += me.v * dt
      if (Math.abs(me.d) > edge) {
        // the barrier: slide along it and lose speed, never stop dead
        const hit = Math.abs(me.lat + push)
        me.d = Math.sign(me.d) * edge
        me.lat = -Math.sign(me.d) * Math.min(4, hit * 0.3)
        me.v = Math.max(8, me.v - (6 + hit * 0.9) * dt * 3)
        me.scrape = Math.min(1, me.scrape + dt * 6)
        if (hit > 6 && performance.now() - me.bumpT > 250) bump(0.5)
      } else me.scrape = Math.max(0, me.scrape - dt * 4)
      if (!me.fin && me.s >= T.length * T.laps) {
        me.fin = true
        kit.SFX.mine()
      }
    }
    function collide() {
      cars.forEach(r => {
        if (r.id === myId() || r.rs === undefined) return
        const ds = r.rs - me.s,
          dd = r.rd - me.d
        if (Math.abs(ds) > CAR_L * 0.95 || Math.abs(dd) > CAR_W * 0.95) return
        const push = CAR_W * 0.95 - Math.abs(dd),
          side = Math.sign(dd) || 1
        if (Math.abs(ds) > Math.abs(dd) * 1.6 && ds > 0) {
          me.s = r.rs - CAR_L * 0.95
          if (me.v > r.rv) me.v = Math.max(0, r.rv - 2.5)
          bump(0.7)
        } // into the car ahead: you drop behind it
        else if (Math.abs(ds) > Math.abs(dd) * 1.6) {
          me.v += 1.2
          bump(0.45)
        } // tapped from behind
        else {
          me.d -= side * push * 0.7
          me.lat = -side * 5
          me.v *= 0.985
          bump(0.35)
        } // side by side: rub and push apart
      })
    }
    function bump(k) {
      if (performance.now() - me.bumpT < 180) return
      me.bumpT = performance.now()
      camS.shake = Math.max(camS.shake, k)
      kit.knock ? kit.knock(380 + Math.random() * 120, 0.14 * k + 0.05, 0.09) : null
    }
    function whoosh() {
      kit.tone(180, 0.45, 'sawtooth', 0.025, 520)
      kit.tone(90, 0.5, 'sine', 0.04, 60)
    }

    function placeCars(dt, now) {
      const ph = st.phase
      let k = 0
      // before a race: the grid is shown with five parked cars
      const list =
        ph === 'waiting' || ph === 'lobby'
          ? Array.from({ length: 5 }, (_, i) => ({
              key: 'g' + i,
              rs: -8 - 7 * i,
              rd: i % 2 ? 3 : -3,
              rv: 0,
              paint: i === 4 ? MINE : RIVALS[i],
            }))
          : [...cars.values()]
      const keep = new Set(list.map(r => r.key))
      if (world.parked)
        world.parked.forEach((v, kk) => {
          if (!keep.has(kk)) {
            world.scene.remove(v.obj)
            world.parked.delete(kk)
          }
        })
      world.parked = world.parked || new Map()
      list.forEach(r => {
        k++
        let v = r.view || world.parked.get(r.key)
        const paint = r.paint || paintOf(r)
        if (!v) {
          v = makeCar(paint)
          world.scene.add(v.obj)
        }
        if (r.key[0] === 'g') world.parked.set(r.key, v)
        else r.view = v
        if (v.paint !== paint || v.night !== !!world.night) {
          v.paint = paint
          v.night = !!world.night
          v.paintMat.color.set(paint)
          v.paintMat.emissive.set(world.night ? paint : '#000000')
          v.paintMat.emissiveIntensity = world.night ? 0.32 : 0
        }
        const T = trk,
          p = T.at(r.rs, r.rd, tmp),
          heading = Math.atan2(p.fz, p.fx),
          isMe = r.id && r.id === myId()
        const latV = isMe ? me.lat + -T.curvAt(me.s) * me.v * me.v * 0.3 : 0,
          yawOff = isMe ? Math.max(-0.35, Math.min(0.35, (latV / Math.max(12, me.v)) * 0.9)) : 0
        v.yaw += (yawOff - v.yaw) * Math.min(1, dt * 10)
        v.obj.position.set(p.x, p.y, p.z)
        v.obj.rotation.set(0, -(heading + v.yaw), 0)
        const steerVis = isMe ? me.steer : 0
        v.tilt.rotation.x = -steerVis * Math.min(1, (r.rv || 0) / 40) * 0.04
        v.tilt.rotation.z = isMe ? (keys.has('D') ? -0.012 : keys.has('U') ? 0.01 : 0) : 0
        v.spin += ((r.rv || 0) * dt) / 0.37
        v.wheels.forEach((w, i) => {
          w.rotation.z = -v.spin
          if (i < 2) w.rotation.y = -steerVis * 0.32
        })
        const boosting = isMe ? me.boosting : r.b
        const fl = boosting
          ? 0.9 + Math.random() * 0.5
          : (r.rv || 0) > 2 && (isMe ? keys.has('U') : true)
            ? 0.25 + Math.random() * 0.1
            : 0
        v.flames.forEach(f => f.scale.set(fl * (boosting ? 1.9 : 1), fl * 0.8, 1))
        const braking = isMe && keys.has('D')
        v.glow.material.opacity = braking ? 1 : 0.4
        v.glow.scale.set(braking ? 3.8 : 3, braking ? 1.1 : 0.7, 1)
        v.tailMat.color.set(braking ? '#ff6a6a' : '#ff2d2d')
        v.obj.visible = true
      })
      void now
      void k
    }
    function lightsAndCount(t, ph) {
      const L = world.lamps
      const on = ph === 'countdown' ? Math.min(5, Math.floor(((t + 3) / 3) * 5) + 1) : 0
      L.forEach((m, i) =>
        m.color.set(ph === 'racing' && t < 2.5 ? '#2bff7a' : i < on ? '#ff2a2a' : '#30343c')
      )
      if (ph === 'countdown') {
        const n = Math.ceil(-t)
        if (n !== lastBeep && n <= 3 && n >= 1) {
          lastBeep = n
          kit.SFX.beep()
          showCount(String(n))
        }
      } else if (ph === 'racing' && !toldGo && t < 1.5) {
        toldGo = true
        kit.SFX.go()
        showCount('GO')
      }
    }
    function showCount(txt) {
      hud.count.textContent = txt
      hud.count.classList.remove('rr-on')
      void hud.count.offsetWidth
      hud.count.classList.add('rr-on')
      hud.count.classList.toggle('go', txt === 'GO')
    }

    function chase(dt, now, ph) {
      const T = trk
      let target = null
      if (ph === 'countdown' || ph === 'racing' || ph === 'over') {
        const lead = order([...cars.values()].map(r => ({ key: r.key, fin: r.fin, s: r.rs })))[0]
        target = mine()
          ? cars.get('p' + myId())
          : (follow && cars.get(follow)) || (lead && cars.get(lead.key))
      }
      if (!camPos) {
        camPos = V3()
        camLook = V3()
      }
      if (photo) {
        camera.position.set(...photo.pos)
        camera.lookAt(...photo.look)
        if (camera.fov !== photo.fov) {
          camera.fov = photo.fov
          camera.updateProjectionMatrix()
        }
        return
      }
      const k = 1 - Math.exp(-dt * 7)
      if (!target) {
        // lobby: a slow orbit round the grid, the gantry and the avenue behind
        // a slow glide over the road itself (never out among the palms, poles or the gantry): forward and back along the grid, side to side within the lanes
        camS.orbit += dt * 0.12
        const gs = -52 + Math.cos(camS.orbit) * 7,
          gd = Math.sin(camS.orbit * 1.3) * 6,
          c = T.at(-20, 0, tmp),
          q = T.at(gs, gd, {}),
          h = 4.6 + Math.sin(camS.orbit * 0.7) * 0.8
        const want = new THREE.Vector3(q.x, q.y + h, q.z)
        camPos.lerp(want, ph === 'waiting' || ph === 'lobby' ? 1 - Math.exp(-dt * 2) : k)
        camLook.lerp(new THREE.Vector3(c.x, c.y + 1, c.z), k)
        camS.fov += (55 - camS.fov) * k
      } else {
        const s = target.rs,
          v = target.rv || 0,
          p = T.at(s, target.rd, {}),
          yaw = target.view ? target.view.yaw * 0.5 : 0,
          fx = Math.cos(Math.atan2(p.fz, p.fx) + yaw),
          fz = Math.sin(Math.atan2(p.fz, p.fx) + yaw)
        const back = 5.5 + Math.min(1.3, v * 0.017),
          up = 1.72 + Math.min(0.3, v * 0.003)
        const want = new THREE.Vector3(p.x - fx * back, p.y + up, p.z - fz * back),
          look = new THREE.Vector3(p.x + fx * 8, p.y + 1.1, p.z + fz * 8)
        const snap = camPos.distanceTo(want) > 60
        camPos.lerp(want, snap ? 1 : 1 - Math.exp(-dt * 9))
        camLook.lerp(look, snap ? 1 : 1 - Math.exp(-dt * 12))
        const boost = target.id === myId() ? me.boosting : target.b
        camS.fov +=
          (56 + Math.min(13, v * 0.18) + (boost ? 7 : 0) - camS.fov) * (1 - Math.exp(-dt * 3))
      }
      camera.position.copy(camPos)
      const sp = target ? target.rv || 0 : 0
      camS.shake = Math.max(0, camS.shake - dt * 2.2)
      const amp =
        (kit.reducedMotion() ? 0 : 1) *
        ((Math.max(0, sp - 52) / 30) * 0.045 + camS.shake * 0.22 + me.scrape * 0.05)
      if (amp > 0) {
        const q = now / 1000
        camera.position.x += Math.sin(q * 41) * amp
        camera.position.y += Math.sin(q * 53 + 1) * amp * 0.8
        camera.position.z += Math.sin(q * 37 + 2) * amp
      }
      camera.lookAt(camLook)
      if (Math.abs(camera.fov - camS.fov) > 0.05) {
        camera.fov = camS.fov
        camera.updateProjectionMatrix()
      }
    }

    function paintHud(t, ph, myCar) {
      const racing = ph === 'countdown' || ph === 'racing'
      hud.pos.hidden =
        hud.lap.hidden =
        hud.spd.hidden =
        hud.scrimT.hidden =
        hud.scrimB.hidden =
          !(racing && myCar)
      hud.flag.hidden = !(me.fin && ph === 'racing')
      const list = [...cars.values()].map(r => ({ ...r, s: r.rs }))
      const ordered = order(list)
      const T = trk
      if (racing && myCar) {
        const place = ordered.findIndex(r => r.id === myId()) + 1,
          lap = Math.max(1, Math.min(T.laps, Math.floor(Math.max(0, me.s) / T.length) + 1))
        const ph1 = `<b>${place}</b><sup>${ord(place).slice(-2)}</sup><span>/${ordered.length}</span>`
        if (hud.pos._h !== ph1) {
          hud.pos.innerHTML = ph1
          hud.pos._h = ph1
        }
        const lt = `<span>LAP</span><b>${lap}/${T.laps}</b><em>${fmt(Math.max(0, t))}</em>`
        if (hud.lap._h !== lt) {
          hud.lap.innerHTML = lt
          hud.lap._h = lt
        }
        hud.num.textContent = Math.round(me.v * 3.6)
        hud.boost.style.width = (me.boost * 100).toFixed(1) + '%'
        hud.spd.classList.toggle('full', me.boost > 0.98)
        hud.spd.classList.toggle('on', me.boosting)
        if (me.fin && !finishShown) {
          finishShown = true
          hud.flag.innerHTML = `<b>${ord(place)}</b><span>${fmt(t)}</span>`
        }
      }
      paintWatch(ordered, racing, !myCar)
      hud.vig.style.opacity = (me.boosting && racing ? 0.9 : 0) + me.scrape * 0.4
      // a small place chip over each rival ahead of the camera
      const v3 = new THREE.Vector3(),
        showChips = (ph === 'racing' && t > 0) || ph === 'over',
        chipIn = ph === 'racing' ? Math.min(1, Math.max(0, t / 0.3)) : 1,
        boxes = []
      ordered.forEach((r, i) => {
        const c = cars.get(r.key)
        if (!c) return
        if (!c.chip) {
          c.chip = el('div', 'rr-chip')
          hud.chips.append(c.chip)
        }
        const isMe = myCar && c.id === myId()
        if (!showChips || isMe || !c.view) {
          c.chip.hidden = true
          return
        }
        const p = c.view.obj.position
        v3.set(p.x, p.y + 2.1, p.z)
        const dist = v3.distanceTo(camera.position)
        v3.project(camera)
        if (v3.z > 1 || dist > 72 || Math.abs(v3.x) > 1.1 || Math.abs(v3.y) > 1.1) {
          c.chip.hidden = true
          return
        }
        const x = ((v3.x + 1) / 2) * W,
          y = ((1 - v3.y) / 2) * H,
          bw = 34,
          bh = 20 // nearest first (ordered by place), so a chip that would mostly cover another one is dropped
        if (
          boxes.some(
            b =>
              Math.max(0, Math.min(b.x + bw / 2, x + bw / 2) - Math.max(b.x - bw / 2, x - bw / 2)) *
                Math.max(0, Math.min(b.y, y) - Math.max(b.y - bh, y - bh)) >
              bw * bh * 0.5
          )
        ) {
          c.chip.hidden = true
          return
        }
        boxes.push({ x, y })
        c.chip.hidden = false
        const txt = ord(i + 1)
        if (c.chip.textContent !== txt) c.chip.textContent = txt
        c.chip.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`
        c.chip.style.opacity = (chipIn * Math.max(0, Math.min(1, (72 - dist) / 14))).toFixed(2)
      })
    }

    // spectators: a live standings strip; tap a racer to follow them, tap again to go back to the leader
    // the leaderboard: first name with place, "Sam (1st)", for racers under their big place number and for the crowd
    function paintWatch(ordered, show, watcher) {
      hud.watch.hidden = !show
      if (!show) return
      const key = JSON.stringify([ordered.map(r => r.key + ':' + r.name), follow, watcher])
      if (hud.watch._k === key) return
      hud.watch._k = key
      hud.watch.replaceChildren()
      hud.watch.classList.toggle('racer', !watcher)
      ordered.forEach((r, i) => {
        const b = el(
            watcher ? 'button' : 'div',
            'rr-w' +
              (watcher
                ? follow === r.key || (!follow && i === 0)
                  ? ' on'
                  : ''
                : r.id && r.id === myId()
                  ? ' me'
                  : '')
          ),
          dot = el('i')
        dot.style.background = paintOf(r)
        b.append(dot, el('span', '', standing(r, i)))
        if (watcher)
          b.onclick = e => {
            e.stopPropagation()
            follow = follow === r.key ? null : r.key
            hud.watch._k = null
          }
        hud.watch.append(b)
      })
    }
    const standing = (c, i) =>
      `${c.name || 'Player'} (${ord(i + 1)})` /* the server already sends first names (with an initial when two share one) */
    // speed lines: thin white streaks rushing out from the middle, only when you are really moving
    const lines = Array.from({ length: 70 }, () => ({
      a: Math.random() * Math.PI * 2,
      r: Math.random(),
      l: 0.05 + Math.random() * 0.12,
    }))
    function speedLines(dt) {
      const Wp = fx.width,
        Hp = fx.height
      fxc.clearRect(0, 0, Wp, Hp)
      if (kit.reducedMotion() || !st || st.phase !== 'racing') return
      const sp = me.v,
        k = Math.max(0, Math.min(1, (sp - 40) / 34)) * 0.5 + (me.boosting ? 0.55 : 0)
      if (k < 0.02) return
      const cx = Wp / 2,
        cy = Hp * 0.46,
        R = Math.hypot(Wp, Hp) * 0.55
      fxc.lineCap = 'round'
      lines.forEach(L => {
        L.r += dt * (1.2 + sp / 30) * (0.6 + L.l * 4)
        if (L.r > 1) {
          L.r = 0.25 + Math.random() * 0.1
          L.a = Math.random() * Math.PI * 2
        }
        const r0 = L.r * R,
          r1 = (L.r + L.l) * R,
          ca = Math.cos(L.a),
          sa = Math.sin(L.a) * 0.62
        const a = k * Math.min(1, (L.r - 0.25) * 3) * 0.55
        if (a <= 0) return
        fxc.strokeStyle = `rgba(255,255,255,${a.toFixed(3)})`
        fxc.lineWidth = (1 + L.l * 14) * (Wp / 1400)
        fxc.beginPath()
        fxc.moveTo(cx + ca * r0, cy + sa * r0)
        fxc.lineTo(cx + ca * r1, cy + sa * r1)
        fxc.stroke()
      })
    }

    function sound(ph) {
      const want = ph === 'racing' && mine() && !kit.muted()
      if (want && !engine) {
        const a = kit.audio()
        if (a) {
          try {
            const o1 = a.createOscillator(),
              o2 = a.createOscillator(),
              f = a.createBiquadFilter(),
              g = a.createGain()
            o1.type = 'sawtooth'
            o2.type = 'square'
            f.type = 'lowpass'
            f.frequency.value = 600
            g.gain.value = 0
            o1.connect(f)
            o2.connect(f)
            f.connect(g).connect(a.destination)
            o1.start()
            o2.start()
            engine = { a, o1, o2, f, g }
          } catch {
            /* sound is a bonus */
          }
        }
      }
      if (!want && engine) {
        try {
          engine.g.gain.setTargetAtTime(0, engine.a.currentTime, 0.05)
          const e = engine
          setTimeout(() => {
            try {
              e.o1.stop()
              e.o2.stop()
            } catch {
              /* gone */
            }
          }, 300)
        } catch {
          /* gone */
        }
        engine = null
      }
      if (engine) {
        const t = engine.a.currentTime,
          v = me.v,
          band = TOP / 4.2,
          gear = Math.min(4, Math.floor(v / band)),
          f0 = 52 + ((v - gear * band) / band) * 70 + gear * 14 + (me.boosting ? 30 : 0)
        engine.o1.frequency.setTargetAtTime(f0, t, 0.05)
        engine.o2.frequency.setTargetAtTime(f0 * 0.5, t, 0.05)
        engine.f.frequency.setTargetAtTime(380 + v * 18 + (me.boosting ? 900 : 0), t, 0.08)
        engine.g.gain.setTargetAtTime(keys.has('U') || me.boosting ? 0.05 : 0.03, t, 0.1)
      }
    }

    function render() {
      if (renderer && camera && world) {
        world.sky.position.copy(camera.position)
        if (world.ticks.length) {
          const q = performance.now() / 1000
          world.ticks.forEach(f => f(q))
        }
        renderer.render(world.scene, camera)
      }
    }

    function release() {
      keys.clear()
      touch = null
      mouse = null
    }
    function destroy() {
      removeEventListener('blur', release)
      document.removeEventListener('visibilitychange', release)
      alive = false
      cancelAnimationFrame(raf)
      if (ro) ro.disconnect()
      keys.clear()
      if (engine) {
        try {
          engine.o1.stop()
          engine.o2.stop()
        } catch {
          /* gone */
        }
        engine = null
      }
      cars.forEach(r => {
        if (r.view && world) world.scene.remove(r.view.obj)
      })
      envs.forEach(e => e.dispose())
      envs.clear()
      if (renderer) {
        renderer.dispose()
        renderer.forceContextLoss()
      }
    }
    if (window.__vo)
      window.__race = {
        me,
        keys,
        photo: o => {
          photo = o
        },
        at: (s, d) => trk && trk.at(s, d, {}),
        shown: () => shown,
        st: () => st,
        curv: s => trk && trk.curvAt(s),
        hw: () => trk && trk.hw,
      } // local test hook (TEST_MODE ?as= only)
    return { mount, onState, key, justUnlocked: () => false, destroy }
  }

  return { panel, preload: () => loadCity(lastCity.get() || DEFAULT_CITY).catch(() => {}) }
})()
