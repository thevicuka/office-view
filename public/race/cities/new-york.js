// Avenue Rush, New York: our own take on the city. Avenues of stone and brick with water tanks on the
// roofs, glass towers downtown, yellow cabs at the kerb, a suspension bridge over the harbour inlet and a
// skyline across the water. Loaded by public/race/race.js the first time someone picks New York.
export default ({ pick }) => ({
  seed: 7,
  sky: {
    zen: [0.2, 0.47, 0.86],
    hor: [0.81, 0.89, 0.94],
    gnd: [0.42, 0.43, 0.45],
    sun: [-0.55, 0.62, 0.56],
    glow: [1, 0.86, 0.62],
    glowK: 0.35,
    disc: 3,
    fog: '#cfe2ef',
    fogNear: 260,
    fogFar: 1900,
    hemi: ['#cfe4ff', '#6b6257', 1.15],
    light: ['#fff0db', 2.4],
    exposure: 1.02,
    clouds: { n: 16, opacity: 0.75 },
  },
  ground: '#8e9096',
  water: {
    rects: [{ x0: 330, x1: 4000, z0: 198, z1: 282 }],
    color: '#2b6f8f',
    y: -4,
    quay: '#7d746a',
  },
  patches: [{ x0: -447, x1: -297, z0: 40, z1: 470, color: '#7bae5e' }],
  road: { asphalt: '#41454c', edge: '#f2f2ee', lane: '#f2f2ee' },
  barrier: ['#f4f4f2', '#e0412f'],
  walk: '#cfcbc3',
  deck: '#a69d92',
  bridge: { kind: 'suspension', color: '#b48f6e' },
  parking: true,
  parked: {
    every: 14,
    keep: 0.5,
    mix: [
      ['cab', 0.6],
      ['car', 0.4],
    ],
  },
  facades: {
    glass: { style: 'curtain', wall: '#5f7f99', glass: ['#9cc3df', '#4d7595'] },
    stone: { style: 'punched', wall: '#d9cdb4', frame: '#b9ac93' },
    brick: { style: 'punched', wall: '#9c5a43', frame: '#efe7da', lines: true },
    white: { style: 'ribbon', wall: '#e8e6e1', glass: ['#4b6378', '#4b6378'] },
    dark: { style: 'curtain', wall: '#39424d', glass: ['#6d8396', '#26313d'] },
    teal: { style: 'curtain', wall: '#4f8a8b', glass: ['#a6d8d4', '#3d7473'] },
    bronze: { style: 'curtain', wall: '#7a6650', glass: ['#d8c3a4', '#6b5640'] },
  },
  zone: (x, z) =>
    z > 380 && x > -260 && x < 345
      ? 'downtown'
      : z < 70 && x > -60 && x < 300
        ? 'avenue'
        : x < -255 && z > 60 && z < 460
          ? 'park'
          : 'mid',
  zones: {
    downtown: {
      kinds: ['glass', 'teal', 'dark', 'bronze', 'stone', 'white', 'glass'],
      h: [70, 220],
      blockH: [60, 180],
    },
    avenue: {
      kinds: ['stone', 'brick', 'stone', 'white', 'brick'],
      h: [12, 30],
      skip: 0.15,
      tanks: 0.45,
    },
    park: {
      kinds: ['brick', 'stone', 'brick', 'white', 'glass'],
      h: [22, 72],
      side: 1,
      blocks: false,
      tanks: 0.45,
    },
    mid: { kinds: ['brick', 'stone', 'brick', 'white', 'glass'], h: [22, 72], tanks: 0.45 },
  },
  blocks: {
    x: [-900, 1100],
    z: [-700, 1150],
    step: 34,
    centre: [45, 240],
    radius: 900,
    far: 520,
    farKinds: ['glass', 'dark', 'stone', 'white'],
    farH: [40, 190],
  },
  // street trees on the avenues and round the park, lamps elsewhere
  props: (zn, n, r) =>
    zn === 'avenue' || zn === 'park'
      ? 'tree'
      : zn === 'mid' && r < 0.2
        ? 'tree'
        : n % 2 === 0
          ? 'lamp'
          : null,
  groves: [{ x0: -440, x1: -285, z0: 50, z1: 460, n: 170 }],
  // a skyline across the water and one tall landmark with a spire
  skyline: ({ fits, tower, wet, rnd, roofs }) => {
    for (let i = 0; i < 70; i++) {
      const x = 520 + rnd() * 900,
        z = -260 + rnd() * 1000
      if (wet(x, z, 30)) continue
      const w = 18 + rnd() * 22
      if (!fits(x, z, w / 2, 30)) continue
      tower(
        x,
        z,
        w,
        18 + rnd() * 20,
        70 + rnd() * 220,
        0,
        pick(['glass', 'dark', 'stone', 'glass'])
      )
    }
    if (fits(640, 120, 26, 30)) {
      tower(640, 120, 46, 46, 330, 0, 'dark', { setback: 0 })
      roofs.push(['spire', 640, 360, 120, 90])
    }
  },
})
