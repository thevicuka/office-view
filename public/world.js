// The office map: floor plan v4, angled 3/4 view (plan/README.md), drawn as one picture under everyone,
// with every raised piece of furniture also cut out as its own sprite (public/plan/sprites.*). The page draws those
// sprites depth-sorted with people, so you walk behind a desk and in front of it, and sit down into a chair.
// World units are plan pixels. The plan's own shapes give collision (plan.walk = floor you can stand on below each
// wall face, plan.solids = furniture footprints); map.json is built from them by gen-map.js.
const World = (() => {
  function build(map) {
    const p = map.plan,
      img = new Image(),
      sheet = new Image(),
      big = window.innerWidth * (window.devicePixelRatio || 1) >= 1600
    img.decoding = 'async'
    img.src = big ? p.image2x : p.image
    const w = {
      plan: true,
      img,
      sheet,
      w: p.w,
      h: p.h,
      grass: p.grass,
      scale: 1,
      sprites: [],
      pad: 2,
    }
    if (p.sprites) {
      sheet.decoding = 'async'
      sheet.src = p.sprites
      fetch(p.spriteMap)
        .then(r => r.json())
        .then(m => {
          w.sprites = m.sprites.map(s => ({
            sortY: s.k,
            x: s.x,
            y: s.y,
            w: s.w,
            h: s.h,
            sx: s.sx,
            sy: s.sy,
            sw: s.w * m.scale,
            sh: s.h * m.scale,
          }))
        })
        .catch(() => {})
    }
    return w
  }
  // Can someone stand here? The feet box (18 wide, 17 tall) must stay on floor and off furniture.
  function freeAt(map, x, y) {
    const p = map.plan,
      onFloor = (px, py) => p.walk.some(([a, b, c, d]) => px >= a && px <= c && py >= b && py <= d)
    return (
      [-9, 0, 9].every(dx => [-2, 6.5, 15].every(dy => onFloor(x + dx, y + dy))) &&
      !p.solids.some(([a, b, w, h]) => x + 9 > a && x - 9 < a + w && y + 15 > b && y - 2 < b + h)
    )
  }
  return { build, freeAt }
})()
