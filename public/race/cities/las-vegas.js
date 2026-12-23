// Avenue Rush, Las Vegas: our own night strip. Resort towers lit window by window, neon signs with
// made-up names (no real casino, brand or logo), palms with uplights, desert and dark mountains at the
// edges. Loaded by public/race/race.js the first time someone picks Las Vegas.
const SIGNS = [
  // [name, neon colour, second colour]
  ['NOVA PALACE', '#ff4fd8', '#ffd84f'],
  ['COPPER CROWN', '#ffb347', '#ff5a36'],
  ['LUCKY ORBIT', '#4fe3ff', '#ff4fd8'],
  ['JACKPOT JUNO', '#ffe14f', '#4fff9a'],
  ['MOONLIGHT ACE', '#9d7bff', '#4fe3ff'],
  ['CACTUS QUEEN', '#5cff7a', '#ff4f6d'],
  ['BLUE MESA', '#4f8bff', '#ffffff'],
  ['GILDED MULE', '#ffd24f', '#ff8a3d'],
]
export default ({ THREE, canvasTex, rnd }) => {
  const signTex = ([name, a, b]) =>
    canvasTex(512, 256, (g, W, H) => {
      g.fillStyle = '#120914'
      g.fillRect(0, 0, W, H)
      const glowLine = (col, w, blur, draw) => {
        g.save()
        g.strokeStyle = col
        g.fillStyle = col
        g.lineWidth = w
        g.shadowColor = col
        g.shadowBlur = blur
        draw()
        g.restore()
      }
      glowLine(b, 6, 18, () => g.strokeRect(14, 14, W - 28, H - 28))
      for (let i = 0; i < 26; i++) {
        const x = 28 + (i * (W - 56)) / 25
        glowLine(i % 2 ? a : b, 1, 10, () => {
          g.beginPath()
          g.arc(x, 30, 4, 0, 7)
          g.fill()
          g.beginPath()
          g.arc(x, H - 30, 4, 0, 7)
          g.fill()
        })
      }
      g.font = `italic 800 ${name.length > 11 ? 54 : 62}px Inter, -apple-system, "Segoe UI", sans-serif`
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      glowLine(a, 2, 26, () => g.fillText(name, W / 2, H / 2 + 4))
      g.fillStyle = '#fff'
      g.globalAlpha = 0.55
      g.fillText(name, W / 2, H / 2 + 4)
    })
  return {
    seed: 21,
    night: true,
    sky: {
      zen: [0.015, 0.015, 0.06],
      hor: [0.34, 0.12, 0.32],
      gnd: [0.05, 0.035, 0.06],
      sun: [0.35, 0.42, -0.62],
      glow: [0.55, 0.6, 0.85],
      glowK: 0.05,
      disc: 1.4,
      stars: true,
      spread: 2.6,
      fog: '#2b1631',
      fogNear: 320,
      fogFar: 2300,
      hemi: ['#7a6ab8', '#3a2a3a', 1.0],
      light: ['#b4c2ff', 0.55],
      exposure: 1.18,
      clouds: { n: 0 },
    },
    ground: '#5b4a3d',
    roadGlow: '#2a1638',
    road: { asphalt: '#454852', edge: '#f2f2ee', lane: '#f2f2ee' },
    barrier: ['#f4f4f2', '#e2337f'],
    walk: '#7d7570',
    deck: '#6f6660',
    lampColor: '#c9b58a',
    facades: {
      resort: {
        style: 'curtain',
        wall: '#3b2a1c',
        glass: ['#9a7444', '#4a3018'],
        glow: 0.45,
        rows: 16,
        cols: 8,
        lit: 0.65,
        soft: 0.5,
      },
      azure: {
        style: 'curtain',
        wall: '#16203a',
        glass: ['#34518f', '#141e3c'],
        glow: 0.42,
        rows: 16,
        cols: 8,
        lit: 0.65,
        soft: 0.45,
      },
      rose: {
        style: 'ribbon',
        wall: '#3a1a2a',
        glass: ['#ff9ad0', '#2a1020'],
        glow: 0.42,
        rows: 14,
        cols: 6,
        lit: 0.65,
        soft: 0.5,
      },
      cream: {
        style: 'punched',
        wall: '#4a4036',
        frame: '#2b241e',
        glass: ['#ffd9a0', '#8a6030'],
        glow: 0.6,
        dim: true,
      },
      dark: {
        style: 'curtain',
        wall: '#191a22',
        glass: ['#3c4250', '#15171d'],
        glow: 0.5,
        dim: true,
      },
    },
    // the Strip is the long first straight; the rest is town, then desert
    zone: (x, z) =>
      z < 75 && x > -40 && x < 720
        ? 'strip'
        : Math.hypot(x - 290, z - 150) > 540
          ? 'desert'
          : 'town',
    zones: {
      strip: {
        kinds: ['resort', 'azure', 'rose', 'resort', 'azure'],
        h: [60, 175],
        width: [34, 58],
        depth: [26, 40],
        setback: 6,
        setbackChance: 0.3,
        spires: 0.1,
        blockH: [70, 160],
        blockSize: [30, 50],
      },
      town: {
        kinds: ['cream', 'dark', 'rose', 'cream', 'azure'],
        h: [10, 42],
        skip: 0.25,
        blockSize: [16, 30],
      },
      desert: null,
    },
    blocks: {
      x: [-400, 1000],
      z: [-400, 700],
      step: 46,
      centre: [290, 150],
      radius: 540,
      skip: 0.2,
    },
    props: (zn, n) =>
      zn === 'strip'
        ? n % 2
          ? 'palm'
          : 'lamp'
        : zn === 'town'
          ? n % 2 === 0
            ? 'lamp'
            : null
          : null,
    palmH: [9, 14],
    parked: { every: 18, keep: 0.35, mix: [['car', 1]] },
    landmarks(ctx) {
      const { scene, T, fits, placed, lights, ticks } = ctx,
        p = {}
      // neon signs on tall poles along the Strip, both sides, each one a made-up name
      const mats = SIGNS.map(
          sg =>
            new THREE.MeshBasicMaterial({ map: signTex(sg), fog: false, side: THREE.DoubleSide })
        ),
        poleMat = new THREE.MeshStandardMaterial({
          color: '#2a2a30',
          metalness: 0.6,
          roughness: 0.4,
        })
      const signGeo = new THREE.PlaneGeometry(16, 8),
        poleGeo = new THREE.BoxGeometry(0.7, 1, 0.7)
      poleGeo.translate(0, 0.5, 0)
      let n = 0
      const flick = []
      for (let s = 40; s < T.length; s += 70) {
        T.at(s, 0, p)
        if (ctx.L.zone(p.x, p.z) !== 'strip') continue
        ;[-1, 1].forEach(side => {
          T.at(s + side * 18, side * (T.hw + 9.5), p)
          if (!fits(p.x, p.z, 2, T.hw + 6)) return
          placed.push([p.x, p.z, 4])
          const h = 14 + rnd() * 6,
            m = mats[n++ % mats.length]
          const pole = new THREE.Mesh(poleGeo, poleMat)
          pole.position.set(p.x, 0, p.z)
          pole.scale.y = h
          scene.add(pole)
          const sg = new THREE.Mesh(signGeo, m)
          sg.position.set(p.x, h + 3.6, p.z)
          const nx = -p.fx * 0.8 - side * p.rx * 0.6,
            nz = -p.fz * 0.8 - side * p.rz * 0.6
          sg.rotation.y = Math.atan2(nx, nz)
          /* faces the cars coming, turned a little to the road */ scene.add(sg)
          const col = SIGNS[(n - 1) % SIGNS.length][1]
          lights.push([p.x, h + 3.6, p.z, col, 22])
          flick.push(m)
        })
      }
      // a slow shimmer on the signs
      ticks.push(q => {
        flick.forEach((m, i) => {
          const k = 0.82 + 0.18 * Math.sin(q * (2.2 + i * 0.37) + i)
          m.color.setRGB(k, k, k)
        })
      })
    },
    decor(ctx) {
      const { scene, T, placed, hills, dummy } = ctx
      // dark mountains all round, a purple haze line along their tops
      hills({
        r0: 1300,
        r1: 2200,
        h: 210,
        low: '#2a2030',
        high: '#4a3550',
        peak: 1.1,
        flat: true,
        fog: false,
      })
      // desert scrub and a few tall cacti beyond the town
      const scrub = [],
        cacti = []
      for (let i = 0; i < 900; i++) {
        const a = rnd() * Math.PI * 2,
          r = 560 + rnd() * 700,
          x = 290 + Math.cos(a) * r,
          z = 150 + Math.sin(a) * r
        if (T.dist(x, z) < 20) continue
        ;(rnd() < 0.12 ? cacti : scrub).push([x, z, rnd()])
      }
      const sm = new THREE.InstancedMesh(
        new THREE.IcosahedronGeometry(1, 0),
        new THREE.MeshLambertMaterial({ color: '#4a4a32', flatShading: true }),
        scrub.length
      )
      scrub.forEach(([x, z, r], k) => {
        dummy.position.set(x, 0.3, z)
        dummy.rotation.set(r, r * 4, 0)
        dummy.scale.set(1 + r * 1.5, 0.6 + r * 0.5, 1 + r * 1.2)
        dummy.updateMatrix()
        sm.setMatrixAt(k, dummy.matrix)
      })
      scene.add(sm)
      const cg = new THREE.CylinderGeometry(0.45, 0.5, 1, 7)
      cg.translate(0, 0.5, 0)
      const cm = new THREE.InstancedMesh(
        cg,
        new THREE.MeshLambertMaterial({ color: '#3f6a3a' }),
        cacti.length
      )
      cacti.forEach(([x, z, r], k) => {
        dummy.position.set(x, 0, z)
        dummy.rotation.set(0, 0, 0)
        dummy.scale.set(1, 3 + r * 3, 1)
        dummy.updateMatrix()
        cm.setMatrixAt(k, dummy.matrix)
      })
      scene.add(cm)
      // the resort towers get a band of neon round their crowns
      const crownMat = new THREE.MeshBasicMaterial({ color: '#ff4fd8', fog: false }),
        crownMat2 = new THREE.MeshBasicMaterial({ color: '#4fe3ff', fog: false })
      placed.slice(0, 400).forEach(([x, z, r], i) => {
        if (r < 15 || ctx.L.zone(x, z) !== 'strip' || rnd() < 0.4) return
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(r * 0.92, 0.35, 4, 4),
          i % 2 ? crownMat : crownMat2
        )
        ring.rotation.x = Math.PI / 2
        ring.rotation.z = Math.PI / 4
        ring.position.set(x, 8 + rnd() * 4, z)
        scene.add(ring)
      })
    },
  }
}
