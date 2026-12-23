import { readFileSync, writeFileSync } from 'node:fs'
// Builds map.json from floor plan v4, angled 3/4 view (plan/README.md is the source of truth).
//   plan/layout.json    rooms, walls, doors and openings, in plan pixels (2632 x 1378)
//   plan/geometry.json  every seat (where you sit, which way you face, your depth), desk and solid footprint
//                       (python3 plan/extract_geometry.py); furniture sprites: node tools/render-sprites.mjs
// World units are plan pixels. The 32 px grid is only for paths and seats; collision uses the plan's own shapes.
// Run: node gen-map.js. The build FAILS if a seat count is off, a seat or room cannot be reached from the corridor,
// or a piece of furniture blocks a door.
const L = JSON.parse(readFileSync(new URL('./plan/layout.json', import.meta.url)))
const G = JSON.parse(readFileSync(new URL('./plan/geometry.json', import.meta.url)))
const T = 32,
  PW = L.canvas.width,
  PH = L.canvas.height,
  COLS = Math.ceil(PW / T),
  ROWS = Math.ceil(PH / T)

// Plan rooms keep the ids the server already knows, so locks, private audio, saved room chat and desk claims carry over.
const ROOM = {
  office1: { id: 'office1', name: 'Office 1', icon: 'work', accent: '#6c8cff', private: true },
  office2: { id: 'office2', name: 'Office 2', icon: 'work', accent: '#4fc3f7', private: true },
  office3: {
    id: 'brainstorm',
    name: 'Brainstorm room',
    icon: 'meeting',
    accent: '#3ddc97',
    private: true,
    moderators: true,
  }, // moderators only (MODERATORS): everyone else is stopped at the door
  conference: {
    id: 'conference',
    name: 'Conference room',
    icon: 'meeting',
    accent: '#b07cff',
    private: true,
  },
  meeting1: { id: 'meet1', name: 'Genesis', icon: 'meeting', accent: '#ff6b8a', private: true },
  meeting2: { id: 'meet2', name: 'Sunrise', icon: 'meeting', accent: '#4fc3f7', private: true },
  meeting3: { id: 'meet3', name: 'Spark', icon: 'meeting', accent: '#ffd27a', private: true },
  corridor: { id: 'hall', name: 'Corridor', icon: 'lobby', accent: '#ffb35c' },
  team: { id: 'staff', name: 'Team space', icon: 'work', accent: '#8aa0ff' },
  cafe: { id: 'pingpong', name: 'Café', icon: 'pingpong', accent: '#3ddc97' },
  townhall: {
    id: 'townhall',
    name: 'Town hall',
    icon: 'meeting',
    accent: '#f2a03a',
    private: true,
  },
}
const CW = L.building.corridor_walls,
  ENT = L.building.entrances,
  FACE = 60 // every horizontal wall shows a 60 px face below it
// Walkable areas: every room's floor below its back wall face, every door and opening through a corridor wall and its
// face, and the two entrances.
const walk = [],
  doorSpans = []
L.rooms.forEach(r => walk.push([r.x0, r.y0 + FACE, r.x1, r.y1]))
L.rooms.forEach(r => {
  if (!r.door) return
  const spans = Array.isArray(r.door[0]) ? r.door : [r.door],
    top = r.zone === 'top'
  spans.forEach(([a, b]) => {
    const s = top ? [a, CW.top[0], b, CW.top[1] + FACE] : [a, CW.bottom[0], b, CW.bottom[1] + FACE]
    walk.push(s)
    doorSpans.push(s)
  })
})
const entrances = ENT.map(e =>
  e.side === 'left'
    ? [8, Math.max(e.y[0], CW.top[1] + FACE), L.building.interior[0], e.y[1]]
    : [L.building.interior[2], Math.max(e.y[0], CW.top[1] + FACE), PW - 8, e.y[1]]
)
walk.push(...entrances)
const solids = G.solids.map(([x, y, w, h]) => [
  Math.round(x),
  Math.round(y),
  Math.round(w),
  Math.round(h),
])

// The same collision rule the page and the server use: a feet box 18 wide and 17 tall must stay on walkable floor
// (checked at 9 points, closer together than the 12 px walls) and must not touch any solid furniture.
const onFloor = (x, y) => walk.some(([a, b, c, d]) => x >= a && x <= c && y >= b && y <= d)
const free = (x, y) =>
  [-9, 0, 9].every(dx => [-2, 6.5, 15].every(dy => onFloor(x + dx, y + dy))) &&
  !solids.some(([a, b, w, h]) => x + 9 > a && x - 9 < a + w && y + 15 > b && y - 2 < b + h)
const tileFree = (tx, ty) =>
  tx >= 0 && ty >= 0 && tx < COLS && ty < ROWS && free(tx * T + T / 2, ty * T + T / 2)

const roomOf = (x, y) => L.rooms.find(r => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1)
const objects = [],
  seatTiles = new Map(),
  problems = []
// A seat: px, py is where you sit (on the seat, not the backrest), dir the way you face, k your depth when seated
// (just behind a backrest that faces the viewer, otherwise just in front of the seat).
const addSeat = s => {
  const tx = Math.floor(s.x / T),
    ty = Math.floor(s.y / T),
    key = tx + ',' + ty
  if (seatTiles.has(key)) problems.push(`two seats share tile ${key}`)
  seatTiles.set(key, s)
  const o = {
    t: 'chair',
    x: tx,
    y: ty,
    w: 1,
    h: 1,
    dir: s.face,
    px: Math.round(s.x),
    py: Math.round(s.y),
    k: s.k,
    fx: Math.round(s.fx),
    fy: Math.round(s.fy),
  }
  if (s.kind !== 'chair') o.style = s.kind
  objects.push(o)
  return o
}
const deskSeat = new Set(G.desks.map(d => d.seat))
G.seats.forEach((s, i) => {
  if (!deskSeat.has(i)) addSeat(s)
})
// Desks: the two office desks keep ids f1, f2; the 24 team desks are s1..s24 in reading order (top to bottom,
// left to right), so the old Staff Office claims s1..s15 now belong to the first 15 desks of the Team space.
const tileBox = (x, y, w, h) => {
  const x0 = Math.floor(x / T),
    y0 = Math.floor(y / T)
  return { x: x0, y: y0, w: Math.ceil((x + w) / T) - x0, h: Math.ceil((y + h) / T) - y0 }
}
;[
  ['f1', 234, 164],
  ['f2', 536, 472],
].forEach(([id, cx, tx0]) => {
  // office desks: the table at that x, and the leather chair behind it
  const tb = G.solids.find(([x, y, , , k]) => k === 'table' && x === tx0 && y < 300),
    s = G.seats.find(q => q.x === cx && q.y < 220)
  objects.push({
    t: 'desk',
    id,
    ...tileBox(tb[0], tb[1], tb[2], tb[3]),
    seat: [Math.floor(s.x / T), Math.floor(s.y / T)],
    rect: tb.slice(0, 4),
  })
}) // rect: the desk's footprint in plan px
;[...G.desks]
  .sort((a, b) => a.y - b.y || a.x - b.x)
  .forEach((d, i) => {
    const s = addSeat(G.seats[d.seat])
    objects.push({
      t: 'desk',
      id: 's' + (i + 1),
      ...tileBox(d.x, d.y, d.w, d.h),
      seat: [s.x, s.y],
      rect: [d.x, d.y, d.w, d.h],
    })
  })
// Town hall stage: two armchairs for the speakers, side by side at the centre of the stage, facing the audience
// under the screen; drawn by the page in the plan's angled style, raised by the 12 px stage. Not in the 72.
;[
  [2090, 776],
  [2150, 776],
].forEach(([cx, cy]) => {
  objects.push({ t: 'stagechair', cx, cy, z0: 12 })
  addSeat({
    x: cx,
    y: cy - 22 - 12,
    face: 'd',
    kind: 'armchair',
    k: cy + 18.5,
    fx: cx,
    fy: cy + 30,
  })
})
// The table tennis game attaches to the café's ping-pong table.
const pp = G.solids.find(s => s[4] === 'pingpong')
objects.push({
  t: 'pingpong',
  ...tileBox(pp[0], pp[1], pp[2], pp[3]),
  solid: true,
  rect: pp.slice(0, 4),
  z: 26,
}) // rect, z: the table top in plan px (props and the label sit on it)
// The Avenue Rush racing game: one sit-down arcade racer with its seat in the café's free corner, left of the ping-pong
// table (one game setup, no second cabinet and no show car). Others join from the race lobby or by
// clicking the same cabinet. Not in the plan image: the page draws it (cabinet facing the viewer, a bucket seat in front).
// Lined up with the table tennis table as one row: the cabinet top (y - z) starts at the table's top edge (1123) and the
// seat back ends at its front edge (1257). It sits a tile clear of the plant (x 1149) and of the round table's bottom
// chair (x 1282-1316, down to y 1117), leaving an open aisle under that chair.
const RACE_CAB = [1182, 1177, 64, 40],
  RACE_SEATS = [1199, 1227, 30, 30]
solids.push(RACE_CAB, RACE_SEATS)
objects.push({
  t: 'race',
  ...tileBox(
    RACE_CAB[0],
    RACE_CAB[1] - 54,
    RACE_CAB[2],
    RACE_SEATS[1] + RACE_SEATS[3] - RACE_CAB[1] + 54
  ),
  solid: true, // the click box covers the drawn cabinet and its seat
  rect: RACE_CAB,
  seats: RACE_SEATS,
  n: 1,
  z: 54,
}) // n: cabinets side by side, z: cabinet height in plan px

// Rooms: exact pixel bounds for "which room am I in", a rounded tile box for the minimap, and a spot inside the door.
const rooms = L.rooms.map(r => {
  const m = ROOM[r.id],
    px = [[r.x0, r.y0, r.x1, r.y1]]
  if (r.id === 'corridor') px.push(...entrances)
  const x = Math.round(r.x0 / T),
    y = Math.round(r.y0 / T)
  const door = r.door ? (Array.isArray(r.door[0]) ? r.door[0] : r.door) : null
  const want =
    r.id === 'corridor'
      ? [420, 560]
      : [(door[0] + door[1]) / 2, r.zone === 'top' ? r.y1 - 40 : r.y0 + FACE + 40]
  let spot = null,
    bd = Infinity
  for (let ty = 0; ty < ROWS; ty++)
    for (let tx = 0; tx < COLS; tx++) {
      const cx = tx * T + T / 2,
        cy = ty * T + T / 2
      if (!tileFree(tx, ty) || roomOf(cx, cy) !== r || seatTiles.has(tx + ',' + ty)) continue
      const dd = Math.hypot(cx - want[0], cy - want[1])
      if (dd < bd) {
        bd = dd
        spot = [tx, ty]
      }
    }
  // doors: the doorway on the corridor wall face of a private room, where the page draws a closed door with a padlock when it is locked
  const doors =
    m.private && r.door
      ? (Array.isArray(r.door[0]) ? r.door : [r.door]).map(([a, b]) =>
          r.zone === 'top'
            ? [a, CW.top[1], b, CW.top[1] + FACE]
            : [a, CW.bottom[1], b, CW.bottom[1] + FACE]
        )
      : undefined
  return {
    ...m,
    x,
    y,
    w: Math.round(r.x1 / T) - x,
    h: Math.round(r.y1 / T) - y,
    px,
    spot,
    capacity: r.capacity,
    ...(doors ? { doors } : {}),
  }
})

// ---- checker ----------------------------------------------------------------
const hall = rooms.find(r => r.id === 'hall'),
  seen = new Set([hall.spot.join()]),
  q = [hall.spot]
const stepFree = (ax, ay, bx, by) => {
  for (let k = 1; k <= 4; k++)
    if (!free(ax + ((bx - ax) * k) / 4, ay + ((by - ay) * k) / 4)) return false
  return true
} // same step rule as the page
for (let i = 0; i < q.length; i++)
  for (const [dx, dy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    const x = q[i][0] + dx,
      y = q[i][1] + dy
    if (
      !tileFree(x, y) ||
      seen.has(x + ',' + y) ||
      !stepFree(q[i][0] * T + T / 2, q[i][1] * T + T / 2, x * T + T / 2, y * T + T / 2)
    )
      continue
    seen.add(x + ',' + y)
    q.push([x, y])
  }
rooms.forEach(r => {
  if (!seen.has(r.spot.join())) problems.push(`${r.name} cannot be reached from the corridor`)
})
objects
  .filter(o => o.t === 'chair')
  .forEach(o => {
    // a seat counts when a reachable tile is within sitting reach (1.7 tiles) of the floor you sit down from
    let ok = false
    for (let dy = -2; dy <= 2 && !ok; dy++)
      for (let dx = -2; dx <= 2 && !ok; dx++) {
        const tx = o.x + dx,
          ty = o.y + dy
        if (
          seen.has(tx + ',' + ty) &&
          Math.hypot(tx * T + T / 2 - o.fx, ty * T + T / 2 - o.fy) < T * 1.7
        )
          ok = true
      }
    if (!ok) problems.push(`seat at (${o.px}, ${o.py}) cannot be reached`)
  })
solids.forEach(s =>
  doorSpans.forEach(d => {
    if (s[0] < d[2] && s[0] + s[2] > d[0] && s[1] < d[3] && s[1] + s[3] > d[1])
      problems.push(`furniture at ${s} blocks a door`)
  })
)
const count = (id, fn) =>
  objects.filter(
    o => fn(o) && roomOf(o.px ?? (o.x + o.w / 2) * T, o.py ?? (o.y + o.h / 2) * T)?.id === id
  ).length
const want = { conference: 14, meeting1: 6, meeting2: 6, meeting3: 8, townhall: 72 }
Object.entries(want).forEach(([id, n]) => {
  const c = count(id, o => o.t === 'chair' && !o.style)
  if (c !== n) problems.push(`${id} has ${c} seats, the plan says ${n}`)
})
if (objects.filter(o => o.t === 'desk' && o.id[0] === 's').length !== 24)
  problems.push('Team space must have 24 desks')

if (problems.length) {
  console.error('PLAN PROBLEMS (' + problems.length + '):\n  ' + problems.join('\n  '))
  process.exitCode = 1
}
const map = {
  tile: T,
  cols: COLS,
  rows: ROWS,
  rooms,
  doors: [],
  objects,
  plan: {
    version: L.version,
    w: PW,
    h: PH,
    image: 'plan/floor-plan.webp',
    image2x: 'plan/floor-plan@2x.webp',
    sprites: 'plan/sprites.webp',
    spriteMap: 'plan/sprites.json',
    grass: '#93c286',
    walk,
    solids,
  },
}
writeFileSync(new URL('./map.json', import.meta.url), JSON.stringify(map, null, 1))
const seats = objects.filter(o => o.t === 'chair').length
console.log(
  'map.json written from floor plan v' + L.version + ':',
  seats,
  'seats,',
  objects.filter(o => o.t === 'desk').length,
  'desks,',
  rooms.length,
  'rooms,',
  solids.length,
  'solid pieces.',
  problems.length
    ? 'PLAN NOT CLEAN'
    : 'Check passed: seat counts match, every room and seat reachable, doors clear.'
)
