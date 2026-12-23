// Designs the Avenue Rush city tracks: scales each raw loop to about the New York lap (so every city
// races in about 1:20), then checks it never comes near itself and has no corner tighter than R_MIN.
// node tools/race-tracks.mjs  -> writes public/race/tracks/<city>.json (New York is left as it is)
import fs from 'node:fs'
const TARGET = 2019,
  R_MIN = 24,
  CLEAR = 34
const RAW = {
  'las-vegas': {
    about: 'Las Vegas: a long neon strip, a hairpin at the far end, back along the desert edge.',
    pts: [
      [0, 0, 0],
      [200, 0, 0],
      [420, 0, 0],
      [560, 0, 6],
      [620, 0, 50],
      [630, 0, 120],
      [600, 0, 175],
      [520, 0, 200],
      [400, 0, 190],
      [330, 0, 230],
      [260, 0, 280],
      [160, 0, 290],
      [60, 0, 260],
      [-20, 0, 220],
      [-90, 0, 170],
      [-120, 0, 100],
      [-100, 0, 40],
      [-60, 0, 8],
    ],
  },
  london: {
    about:
      'London: drive on the left, over the river and back on a second bridge, past the clock tower.',
    pts: [
      [-150, 0, 0],
      [0, 0, 0],
      [70, 0, 0],
      [115, 5, 0],
      [160, 9, 0],
      [205, 5, 0],
      [250, 0, 0],
      [330, 0, -20],
      [400, 0, 30],
      [420, 0, 120],
      [380, 0, 200],
      [400, 0, 300],
      [350, 0, 390],
      [255, 0, 410],
      [205, 5, 410],
      [160, 9, 410],
      [115, 5, 410],
      [60, 0, 410],
      [-20, 0, 440],
      [-120, 0, 420],
      [-180, 0, 340],
      [-150, 0, 260],
      [-220, 0, 180],
      [-260, 0, 90],
      [-230, 0, 20],
    ],
  },
  'silicon-valley': {
    about: 'Silicon Valley: wide, fast boulevards between glass campuses, hills all round.',
    pts: [
      [0, 0, 0],
      [220, 0, 0],
      [400, 0, 30],
      [500, 0, 120],
      [490, 0, 240],
      [400, 0, 320],
      [280, 0, 330],
      [200, 0, 400],
      [80, 0, 430],
      [-60, 0, 400],
      [-130, 0, 300],
      [-120, 0, 180],
      [-170, 0, 90],
      [-120, 0, 20],
    ],
  },
  california: {
    about: 'California coast: the ocean road along the beach at sunset, then up through the hills.',
    pts: [
      [0, 0, 0],
      [160, 0, 8],
      [300, 0, -4],
      [430, 0, 10],
      [540, 0, 40],
      [600, 0, 110],
      [580, 0, 200],
      [500, 0, 260],
      [400, 0, 250],
      [310, 0, 300],
      [200, 0, 330],
      [90, 0, 300],
      [0, 0, 330],
      [-110, 0, 300],
      [-170, 0, 220],
      [-190, 0, 120],
      [-150, 0, 40],
      [-80, 0, 4],
    ],
  },
}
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
const sample = P => {
  const n = P.length,
    D = []
  for (let i = 0; i < n; i++)
    for (let k = 0; k < 40; k++)
      D.push(cr(P[(i - 1 + n) % n], P[i], P[(i + 1) % n], P[(i + 2) % n], k / 40))
  D.push(D[0])
  let L = 0
  for (let i = 1; i < D.length; i++)
    L += Math.hypot(D[i][0] - D[i - 1][0], D[i][1] - D[i - 1][1], D[i][2] - D[i - 1][2])
  return { D, L }
}
const check = (name, P) => {
  const { D, L } = sample(P),
    n = D.length - 1
  // resample every 2 m
  const cum = [0]
  for (let i = 1; i <= n; i++)
    cum.push(cum[i - 1] + Math.hypot(D[i][0] - D[i - 1][0], D[i][2] - D[i - 1][2]))
  const S = []
  for (let s = 0, j = 0; s < cum[n]; s += 2) {
    while (cum[j + 1] < s) j++
    const k = (s - cum[j]) / (cum[j + 1] - cum[j] || 1)
    S.push([D[j][0] + (D[j + 1][0] - D[j][0]) * k, D[j][2] + (D[j + 1][2] - D[j][2]) * k])
  }
  const m = S.length
  let rmin = 1e9,
    near = 1e9
  for (let i = 0; i < m; i++) {
    const a = S[(i - 3 + m) % m],
      b = S[i],
      c = S[(i + 3) % m]
    const h1 = Math.atan2(b[1] - a[1], b[0] - a[0]),
      h2 = Math.atan2(c[1] - b[1], c[0] - b[0])
    let dh = h2 - h1
    while (dh > Math.PI) dh -= 2 * Math.PI
    while (dh < -Math.PI) dh += 2 * Math.PI
    const r = 6 / Math.max(1e-6, Math.abs(dh))
    rmin = Math.min(rmin, r)
    for (let j = i + 60; j < m - 60 + i && j < i + m; j++) {
      const q = S[j % m]
      const d = Math.hypot(q[0] - b[0], q[1] - b[1])
      if (Math.abs((j - i) % m) > 60 && Math.abs(((j - i) % m) - m) > 60) near = Math.min(near, d)
    }
  }
  console.log(
    name.padEnd(15),
    'length',
    L.toFixed(0),
    'tightest radius',
    rmin.toFixed(1),
    'closest other part',
    near.toFixed(1),
    rmin >= R_MIN && near >= CLEAR ? 'ok' : 'FAIL'
  )
  return rmin >= R_MIN && near >= CLEAR
}
let ok = check('new-york', JSON.parse(fs.readFileSync('public/race/tracks/new-york.json')).points)
for (const [id, t] of Object.entries(RAW)) {
  const { L } = sample(t.pts),
    k = TARGET / L
  // scale about the first point so the start line stays at the origin's neighbourhood; y (bridges) is not scaled
  const pts = t.pts.map(p => [Math.round(p[0] * k), p[1], Math.round(p[2] * k)])
  ok = check(id, pts) && ok
  fs.writeFileSync(
    `public/race/tracks/${id}.json`,
    JSON.stringify(
      {
        about:
          t.about +
          ' Closed Catmull-Rom loop through control points [x, y, z] in metres (y up), read by the server (src/lib/games/race.ts) and the browser (public/race/race.js).',
        laps: 2,
        halfWidth: 9,
        ...(id === 'london' ? { keepLeft: true } : {}),
        points: pts,
      },
      null,
      0
    ).replace('"points":', '\n"points":') + '\n'
  )
}
process.exit(ok ? 0 : 1)
