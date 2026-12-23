// Avenue Rush, Silicon Valley: our own take on the valley on a sunny day. Wide boulevards with grass
// verges and rows of trees, low glass campuses set back on lawns, a few taller glass headquarters, and
// golden-green hills all round. Loaded by public/race/race.js the first time someone picks Silicon Valley.
export default ({ THREE, rnd }) => ({
  seed: 63,
  sky: {
    zen: [0.14, 0.4, 0.86],
    hor: [0.72, 0.85, 0.95],
    gnd: [0.45, 0.47, 0.4],
    sun: [-0.4, 0.75, 0.5],
    glow: [1, 0.9, 0.7],
    glowK: 0.3,
    disc: 3,
    fog: '#d3e3ee',
    fogNear: 420,
    fogFar: 2700,
    hemi: ['#d8ecff', '#6c7b50', 1.2],
    light: ['#fff4e0', 2.6],
    exposure: 1.04,
    clouds: { n: 7, opacity: 0.55 },
  },
  ground: '#8fae66',
  road: { asphalt: '#4a4d53', edge: '#f2f2ee', lane: '#f2f2ee' },
  barrier: ['#f4f4f2', '#8f99a4'],
  walk: '#86a85c',
  verge: true,
  deck: '#b7b2a8',
  facades: {
    campus: { style: 'curtain', wall: '#e8ecef', glass: ['#b8d8ec', '#4d7f9c'], cols: 6, rows: 6 },
    glass: { style: 'curtain', wall: '#5d7c90', glass: ['#a7cde4', '#3f6a86'], cols: 5 },
    white: { style: 'ribbon', wall: '#f1f1ee', glass: ['#567388', '#567388'], rows: 6 },
    timber: { style: 'ribbon', wall: '#b88b60', glass: ['#3f5566', '#3f5566'], rows: 6 },
    mint: { style: 'curtain', wall: '#dfe9e4', glass: ['#bfe6da', '#4d8a7c'], cols: 6, rows: 6 },
  },
  zone: () => 'campus',
  zones: {
    campus: {
      kinds: ['campus', 'glass', 'white', 'timber', 'mint', 'campus'],
      h: [9, 24],
      width: [34, 62],
      depth: [24, 40],
      setback: 14,
      skip: 0.35,
      blockSize: [30, 64],
      blockH: [8, 26],
    },
  },
  blocks: {
    x: [-700, 1200],
    z: [-600, 1100],
    step: 78,
    centre: [200, 230],
    radius: 820,
    skip: 0.25,
    clear: 40,
  },
  // every station a tree on both sides: the boulevards are lined with them
  props: (zn, n, r) => (r < 0.1 ? null : 'tree'),
  propStep: 11,
  treeColor: '#4e8a3f',
  groves: [{ x0: -500, x1: 900, z0: -400, z1: 900, n: 700 }],
  landmarks(ctx) {
    // three taller glass headquarters inside the loop, set back on their own lawns
    ;[
      [200, 190, 42, 58],
      [320, 250, 34, 44],
      [80, 300, 30, 38],
    ].forEach(([x, z, w, h]) => {
      if (ctx.fits(x, z, w / 2 + 10, 30))
        ctx.tower(x, z, w, w * 0.7, h, 0.3, 'glass', { setback: 0 })
    })
  },
  decor(ctx) {
    const { scene, T, dummy, hills } = ctx
    hills({
      r0: 900,
      r1: 2500,
      h: 260,
      low: '#8fae66',
      high: '#c4b76a',
      centre: [200, 230],
      peak: 1.15,
    })
    // car parks beside some campuses: a grey slab with rows of parked cars
    const lots = [],
      carsAt = []
    for (let i = 0; i < 14; i++) {
      const x = -350 + rnd() * 1100,
        z = -250 + rnd() * 900
      if (T.dist(x, z) < 45 || !ctx.fits(x, z, 26, 30)) continue
      lots.push([x, z])
      ctx.placed.push([x, z, 26])
      for (let a = -3; a <= 3; a++)
        for (let b = -1; b <= 1; b += 2) if (rnd() < 0.7) carsAt.push([x + a * 6, z + b * 8])
    }
    lots.forEach(([x, z]) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(48, 32),
        new THREE.MeshLambertMaterial({ color: '#7d8084' })
      )
      m.rotation.x = -Math.PI / 2
      m.position.set(x, 0.05, z)
      scene.add(m)
    })
    const cars = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1.9, 1.4, 4.4).translate(0, 0.7, 0),
        new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.35, metalness: 0.3 }),
        carsAt.length
      ),
      c = new THREE.Color(),
      pal = ['#e8e8e6', '#2d3440', '#9aa0a6', '#3f6fa8', '#b8322b', '#1f1f22']
    carsAt.forEach(([x, z], k) => {
      dummy.position.set(x, 0, z)
      dummy.rotation.set(0, 0, 0)
      dummy.scale.set(1, 1, 1)
      dummy.updateMatrix()
      cars.setMatrixAt(k, dummy.matrix)
      cars.setColorAt(k, c.set(pal[Math.floor(rnd() * pal.length)]))
    })
    scene.add(cars)
  },
})
