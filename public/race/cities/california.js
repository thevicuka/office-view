// Avenue Rush, California coast: our own ocean road at sunset. The road runs along the beach with palms
// on both sides, lifeguard towers and a wooden pier on the sand, low stucco houses with tiled roofs, then
// climbs inland toward dry golden hills. Loaded by public/race/race.js the first time someone picks California.
export default ({ THREE, rnd }) => ({
  seed: 85,
  sky: {
    zen: [0.16, 0.17, 0.42],
    hor: [1.0, 0.6, 0.38],
    gnd: [0.32, 0.25, 0.28],
    sun: [0.08, 0.07, -1],
    glow: [1, 0.52, 0.22],
    glowK: 0.85,
    disc: 4,
    spread: 2.2,
    fog: '#e6a57f',
    fogNear: 320,
    fogFar: 2300,
    hemi: ['#ffcaa2', '#4a3a45', 1.05],
    light: ['#ffb47c', 2.3],
    exposure: 1.05,
    clouds: { n: 14, opacity: 0.75, color: '#ffb39a', y: [170, 300] },
  },
  ground: '#a59a6c',
  water: { rects: [{ x0: -4000, x1: 4000, z0: -4000, z1: -82 }], color: '#2d4f7c', y: -1.2 },
  patches: [{ x0: -4000, x1: 4000, z0: -82, z1: -24, color: '#e4c896', y: 0.03 }],
  noBuild: [{ x0: -4000, x1: 4000, z0: -4000, z1: -18 }],
  road: { asphalt: '#45474c', edge: '#f2f2ee', lane: '#f2c94c' },
  barrier: ['#f4f4f2', '#2f7fa8'],
  walk: '#d9cdb6',
  deck: '#b5ab9a',
  facades: {
    stucco: {
      style: 'punched',
      wall: '#f2e6d3',
      frame: '#ffffff',
      roof: '#b5583a',
      glass: ['#86a9c0', '#2f4a5e'],
      rows: 4,
    },
    peach: {
      style: 'punched',
      wall: '#eab99b',
      frame: '#fff4ea',
      roof: '#a84f35',
      glass: ['#86a9c0', '#2f4a5e'],
      rows: 4,
    },
    sand: {
      style: 'ribbon',
      wall: '#e9dcc0',
      roof: '#b8603f',
      glass: ['#3f6077', '#3f6077'],
      rows: 4,
    },
    aqua: {
      style: 'punched',
      wall: '#cfe7e3',
      frame: '#ffffff',
      roof: '#9c4b33',
      glass: ['#86a9c0', '#2f4a5e'],
      rows: 4,
    },
  },
  zone: (x, z) => (z < -18 ? 'beach' : z > 300 ? 'hills' : 'town'),
  zones: {
    beach: null,
    town: {
      kinds: ['stucco', 'peach', 'sand', 'aqua', 'stucco'],
      h: [5, 13],
      width: [12, 20],
      depth: [12, 18],
      skip: 0.25,
      blockSize: [12, 20],
    },
    hills: {
      kinds: ['stucco', 'peach', 'sand'],
      h: [5, 9],
      width: [12, 18],
      depth: [12, 16],
      skip: 0.55,
      blockSize: [12, 18],
    },
  },
  blocks: { x: [-500, 900], z: [-20, 700], step: 30, centre: [210, 200], radius: 560, skip: 0.3 },
  props: (zn, n, r) => (zn === 'town' && r < 0.25 ? null : 'palm'),
  palmH: [10, 16],
  propStep: 12,
  groves: [{ x0: -400, x1: 800, z0: -70, z1: -26, n: 60, palm: 1 }],
  decor(ctx) {
    const { scene, T, dummy, hills } = ctx
    hills({
      r0: 650,
      r1: 1900,
      h: 230,
      low: '#a59a6c',
      high: '#c9a86a',
      centre: [210, 200],
      arc: [0.15, Math.PI - 0.15],
      peak: 1.1,
    })
    const wood = new THREE.MeshLambertMaterial({ color: '#8a6a4c' }),
      white = new THREE.MeshLambertMaterial({ color: '#f4f1ea' }),
      red = new THREE.MeshLambertMaterial({ color: '#d2453a' })
    // a wooden pier from the sand out over the water
    const px = 240,
      deck = new THREE.Mesh(new THREE.BoxGeometry(8, 0.6, 220), wood)
    deck.position.set(px, 2.2, -150)
    scene.add(deck)
    const post = new THREE.CylinderGeometry(0.35, 0.35, 1, 6)
    post.translate(0, 0.5, 0)
    const posts = []
    for (let z = -50; z > -260; z -= 9) [-3.4, 3.4].forEach(dx => posts.push([px + dx, z]))
    const pm = new THREE.InstancedMesh(post, wood, posts.length)
    posts.forEach(([x, z], k) => {
      dummy.position.set(x, -1.2, z)
      dummy.rotation.set(0, 0, 0)
      dummy.scale.set(1, 3.6, 1)
      dummy.updateMatrix()
      pm.setMatrixAt(k, dummy.matrix)
    })
    scene.add(pm)
    const hut = new THREE.Mesh(new THREE.BoxGeometry(10, 5, 12), white)
    hut.position.set(px, 5, -255)
    scene.add(hut)
    const hr = new THREE.Mesh(new THREE.ConeGeometry(9, 3, 4), red)
    hr.position.set(px, 9, -255)
    hr.rotation.y = Math.PI / 4
    scene.add(hr)
    // lifeguard towers on the sand: a hut on stilts with a red roof
    ;[-120, 60, 420, 600].forEach(x => {
      if (T.dist(x, -58) < 25) return
      const g = new THREE.Group()
      g.position.set(x, 0, -58)
      ;[
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ].forEach(([a, b]) => {
        const l = new THREE.Mesh(new THREE.BoxGeometry(0.25, 3, 0.25), white)
        l.position.set(a * 1.2, 1.5, b * 1.2)
        g.add(l)
      })
      const box = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.2, 3.2), white)
      box.position.y = 4.1
      g.add(box)
      const rf = new THREE.Mesh(new THREE.ConeGeometry(2.8, 1.2, 4), red)
      rf.position.y = 5.8
      rf.rotation.y = Math.PI / 4
      g.add(rf)
      scene.add(g)
    })
    // a few sails out on the water, catching the sunset
    const sail = new THREE.MeshLambertMaterial({ color: '#fff3e6', side: THREE.DoubleSide })
    for (let i = 0; i < 9; i++) {
      const x = -300 + rnd() * 1200,
        z = -260 - rnd() * 700,
        g = new THREE.Group()
      g.position.set(x, -1, z)
      const hull = new THREE.Mesh(new THREE.BoxGeometry(6, 0.9, 2), white)
      hull.position.y = 0.5
      g.add(hull)
      const sh = new THREE.Shape()
      sh.moveTo(0, 0)
      sh.lineTo(3.4, 0)
      sh.lineTo(0, 9)
      sh.closePath()
      const s = new THREE.Mesh(
        new THREE.ExtrudeGeometry(sh, { depth: 0.05, bevelEnabled: false }),
        sail
      )
      s.position.set(-1, 1, 0)
      g.add(s)
      g.rotation.y = rnd() * 6
      scene.add(g)
    }
  },
})
