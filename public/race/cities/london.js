// Avenue Rush, London: our own take on the city under a grey sky. Traffic keeps left, red double-decker
// buses and black cabs wait at the kerb, the road crosses the river on two steel-arch bridges, and a tall
// stone clock tower stands on the bank. Loaded by public/race/race.js the first time someone picks London.
export default ({ THREE, canvasTex }) => {
  const clockTex = () =>
    canvasTex(256, 256, (g, W) => {
      g.fillStyle = '#c9b98f'
      g.fillRect(0, 0, W, W)
      g.fillStyle = '#3a3226'
      g.fillRect(10, 10, W - 20, W - 20)
      g.beginPath()
      g.arc(W / 2, W / 2, 104, 0, 7)
      g.fillStyle = '#f3ecd8'
      g.fill()
      g.lineWidth = 6
      g.strokeStyle = '#2a241b'
      g.stroke()
      g.fillStyle = '#2a241b'
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2
        g.save()
        g.translate(W / 2 + Math.sin(a) * 86, W / 2 - Math.cos(a) * 86)
        g.rotate(a)
        g.fillRect(-3, -10, 6, 20)
        g.restore()
      }
      g.lineCap = 'round'
      g.lineWidth = 9
      g.beginPath()
      g.moveTo(W / 2, W / 2)
      g.lineTo(W / 2 + 46, W / 2 - 22)
      g.stroke()
      g.lineWidth = 6
      g.beginPath()
      g.moveTo(W / 2, W / 2)
      g.lineTo(W / 2 - 10, W / 2 - 80)
      g.stroke()
    })
  return {
    seed: 44,
    sky: {
      zen: [0.56, 0.61, 0.67],
      hor: [0.8, 0.82, 0.84],
      gnd: [0.42, 0.43, 0.44],
      sun: [0.3, 0.5, 0.55],
      glow: [1, 0.97, 0.9],
      glowK: 0.08,
      disc: 0.25,
      fog: '#c2c7cc',
      fogNear: 160,
      fogFar: 1350,
      hemi: ['#dde3ea', '#5d5a55', 1.45],
      light: ['#f4f1ea', 1.1],
      exposure: 1.0,
      clouds: { n: 46, opacity: 0.9, color: '#c6cbd1', y: [150, 330] },
    },
    ground: '#858681',
    water: {
      rects: [{ x0: 128, x1: 194, z0: -4000, z1: 4000 }],
      color: '#4f625f',
      y: -5,
      quay: '#8f8a80',
    },
    road: { asphalt: '#3e4045', edge: '#f2cf3a', lane: '#f2f2ee', double: true },
    barrier: ['#f4f4f2', '#1d1e22'],
    walk: '#bfbcb5',
    deck: '#9b958b',
    lampColor: '#2c3330',
    bridge: { kind: 'arch', color: '#3f6b55', rise: 12 },
    parking: true,
    parked: {
      every: 15,
      keep: 0.5,
      mix: [
        ['bus', 0.35],
        ['blackcab', 0.4],
        ['car', 0.25],
      ],
    },
    facades: {
      portland: {
        style: 'punched',
        wall: '#e4ddcc',
        frame: '#cbc1ab',
        glass: ['#7f97a8', '#2c3a45'],
      },
      stock: {
        style: 'punched',
        wall: '#b39064',
        frame: '#f2eee5',
        lines: true,
        glass: ['#7f97a8', '#2c3a45'],
      },
      redbrick: {
        style: 'punched',
        wall: '#8c4a3a',
        frame: '#ece6da',
        lines: true,
        glass: ['#7f97a8', '#2c3a45'],
      },
      stucco: {
        style: 'punched',
        wall: '#efebe2',
        frame: '#ffffff',
        glass: ['#6f8798', '#26323c'],
      },
      glass: { style: 'curtain', wall: '#4f5d68', glass: ['#a9bccb', '#4a5e6e'] },
      dark: { style: 'curtain', wall: '#2f363d', glass: ['#7a8894', '#262d34'] },
    },
    // the river splits west (terraces, the tower) from east (offices, a cluster of glass towers far east)
    zone: (x, z) =>
      x > 520 && z < 260 ? 'towers' : x > 194 ? 'east' : x > -300 ? 'west' : 'outer',
    zones: {
      west: {
        kinds: ['stucco', 'portland', 'stucco', 'redbrick', 'stock'],
        h: [12, 26],
        width: [14, 24],
        spires: 0,
      },
      east: {
        kinds: ['portland', 'stock', 'redbrick', 'stucco', 'portland'],
        h: [14, 32],
        spires: 0,
        setback: 0,
      },
      towers: {
        kinds: ['portland', 'glass', 'portland', 'stucco'],
        h: [22, 48],
        blockH: [24, 62],
        spires: 0,
        setback: 0,
      },
      outer: { kinds: ['stock', 'redbrick', 'stucco'], h: [10, 22], spires: 0 },
    },
    blocks: {
      x: [-800, 1300],
      z: [-700, 1100],
      step: 32,
      centre: [130, 210],
      radius: 850,
      far: 560,
      farKinds: ['portland', 'stucco', 'stock'],
      farH: [12, 34],
    },
    props: (zn, n, r) => (zn === 'west' && r < 0.45 ? 'tree' : n % 2 === 0 ? 'lamp' : null),
    treeColor: '#567f45',
    groves: [{ x0: -330, x1: -200, z0: 120, z1: 320, n: 120 }],
    patches: [{ x0: -330, x1: -200, z0: 120, z1: 320, color: '#6e9a55' }],
    landmarks(ctx) {
      const { scene, placed, roofs } = ctx,
        stone = new THREE.MeshLambertMaterial({ color: '#cdbd94' }),
        dark = new THREE.MeshLambertMaterial({ color: '#3b3f3a' }),
        gold = new THREE.MeshStandardMaterial({ color: '#c9a24a', metalness: 0.6, roughness: 0.4 })
      // the clock tower on the west bank, by the first bridge: a square stone shaft, a clock stage, a pointed roof
      const X = 92,
        Z = -58,
        add = (geo, mat, y) => {
          const m = new THREE.Mesh(geo, mat)
          m.position.set(X, y, Z)
          scene.add(m)
          return m
        }
      add(new THREE.BoxGeometry(13, 54, 13), stone, 27)
      for (let i = 0; i < 4; i++) {
        const r = new THREE.Mesh(new THREE.BoxGeometry(1.1, 54, 1.1), stone)
        r.position.set(X + (i % 2 ? 6.6 : -6.6), 27, Z + (i < 2 ? 6.6 : -6.6))
        scene.add(r)
      }
      add(new THREE.BoxGeometry(15, 13, 15), stone, 60.5)
      const face = new THREE.MeshBasicMaterial({ map: clockTex() }),
        fg = new THREE.PlaneGeometry(10.5, 10.5)
      ;[
        [0, 7.56, 0],
        [Math.PI, -7.56, 0],
        [Math.PI / 2, 0, 7.56],
        [-Math.PI / 2, 0, -7.56],
      ].forEach(([ry, dx, dz]) => {
        const f = new THREE.Mesh(fg, face)
        f.position.set(
          X + (dz ? 0 : 0) + (ry === Math.PI / 2 ? 7.56 : ry === -Math.PI / 2 ? -7.56 : 0),
          60.5,
          Z + (ry === 0 ? 7.56 : ry === Math.PI ? -7.56 : 0)
        )
        f.rotation.y = ry
        scene.add(f)
        void dx
      })
      add(new THREE.BoxGeometry(12, 6, 12), stone, 70)
      add(new THREE.BoxGeometry(9, 5, 9), dark, 75.5)
      const roof = add(new THREE.ConeGeometry(7.4, 22, 4), dark, 89)
      roof.rotation.y = Math.PI / 4
      add(new THREE.ConeGeometry(0.5, 6, 6), gold, 102)
      ;[
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ].forEach(([a, b]) => {
        const p = new THREE.Mesh(new THREE.ConeGeometry(0.9, 7, 4), stone)
        p.position.set(X + a * 6.8, 70.5, Z + b * 6.8)
        scene.add(p)
      })
      placed.push([X, Z, 14])
      // a long stone building along the bank beside it, with small turrets
      const bx = 112,
        bz0 = -260,
        bz1 = -82
      const hall = new THREE.Mesh(new THREE.BoxGeometry(22, 20, bz1 - bz0), stone)
      hall.position.set(bx, 10, (bz0 + bz1) / 2)
      scene.add(hall)
      const roofH = new THREE.Mesh(new THREE.BoxGeometry(18, 4, bz1 - bz0 - 4), dark)
      roofH.position.set(bx, 22, (bz0 + bz1) / 2)
      scene.add(roofH)
      for (let z = bz0 + 8; z < bz1; z += 14)
        [-1, 1].forEach(s => roofs.push(['spire', bx + s * 10, 20, z, 8]))
      for (let z = bz0; z < bz1; z += 30) placed.push([bx, z + 15, 16])
    },
  }
}
