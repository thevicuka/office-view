// Pixel-art characters (an original chibi style): 20x30 sprites, big heads, 4 directions, 4-frame walk, a seated pose
// and a blink frame for idle life. Drawn in code from the avatar object: skin, hair, shirt, hatColor, pants (hex),
// style (short | long | curly | bald | bun | afro | spiky | buzz | ponytail | braids | locs | mohawk | bob),
// body (male | female), hat (none | cap | backcap | beanie | bucket | headband) and top (tee | hoodie | shirt |
// blazer | sweater | polo). Light comes from the upper left, like the furniture. All of it is original art.
const Sprites = (() => {
  const OUT = '#221d33',
    SHOE = '#2a2433',
    SOLE = '#141119',
    EYE = '#221d33'
  const PANTS = ['#3b4766', '#2f3445', '#6b5a48', '#45566e']
  const cache = new Map()
  const hx = hex => {
    const n = parseInt(String(hex).replace('#', '').slice(0, 6), 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  const sh = (hex, amt) => {
    if (String(hex).startsWith('rgb')) return hex
    const [r, g, b] = hx(hex),
      f = v => Math.max(0, Math.min(255, v + amt))
    return `rgb(${f(r)},${f(g)},${f(b)})`
  }
  const pick = (s, arr) => {
    let h = 0
    for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) | 0
    return arr[Math.abs(h) % arr.length]
  }

  // Add a 1px outline around every opaque pixel (returns a canvas 2px larger in both axes).
  function outline(src, color = OUT) {
    const w = src.width,
      h = src.height,
      d = src.getContext('2d').getImageData(0, 0, w, h).data
    const a = (x, y) =>
      x < 0 || y < 0 || x >= w || y >= h ? 0 : d[(y * w + x) * 4 + 3] > 100 ? 255 : 0 // soft shadows don't get outlined
    const o = document.createElement('canvas')
    o.width = w + 2
    o.height = h + 2
    const c = o.getContext('2d')
    c.fillStyle = color
    for (let y = -1; y <= h; y++)
      for (let x = -1; x <= w; x++)
        if (!a(x, y) && (a(x - 1, y) || a(x + 1, y) || a(x, y - 1) || a(x, y + 1)))
          c.fillRect(x + 1, y + 1, 1, 1)
    c.drawImage(src, 1, 1)
    return o
  }

  const TOPS = ['tee', 'hoodie', 'shirt', 'blazer', 'sweater', 'polo'],
    HATS = ['none', 'cap', 'backcap', 'beanie', 'bucket', 'headband'],
    LIP = '#c4566a'
  const W = 20,
    H = 30,
    Y = 2 // Y: headroom for buns, afros and spikes
  function build(av, dir, frame, seated) {
    const skin = av.skin || '#e0ac84',
      hair = av.hair || '#3b2a20',
      shirt = av.shirt || '#6c8cff',
      style = String(av.style || 'short').toLowerCase()
    const sk2 = sh(skin, -30),
      sk3 = sh(skin, 18),
      hr2 = sh(hair, -36),
      hr3 = sh(hair, 40),
      st2 = sh(shirt, -36),
      st3 = sh(shirt, 28)
    const pants = /^#[0-9a-f]{6}$/i.test(av.pants || '') ? av.pants : pick(shirt + hair, PANTS),
      pn2 = sh(pants, -18)
    const fit = TOPS.includes(av.top)
      ? av.top
      : pick(skin + shirt + style, ['tee', 'blazer', 'hoodie', 'tee']) // looks saved before tops were a choice keep their old outfit
    const female = av.body === 'female',
      longish = style === 'long' || style === 'braids' || style === 'locs',
      sleeve = fit === 'tee' || fit === 'polo' // short sleeves show the forearms
    const cv = document.createElement('canvas')
    cv.width = W
    cv.height = H
    const c = cv.getContext('2d')
    const P = (x, y, w, h, col) => {
      c.fillStyle = col
      c.fillRect(x, y + Y, w, h)
    }
    const side = dir === 'l' || dir === 'r',
      walk = frame >= 1 && frame <= 3 ? frame : 0,
      blink = frame === 4
    const typing = frame === 5 || frame === 6 // seated at a desk: hands tap the keyboard, no body bob
    const b = walk === 1 || walk === 3 ? -1 : 0,
      armL = typing ? (frame === 5 ? -1 : 0) : walk === 1 ? 1 : walk === 3 ? -1 : 0,
      armR = typing ? (frame === 5 ? 0 : -1) : -armL

    // ---- legs and shoes ----
    if (!side) {
      if (seated && dir === 'd') {
        // thighs come toward you, shoes peek out under the knees
        P(5, 21, 4, 3, pants)
        P(11, 21, 4, 3, pants)
        P(5, 21, 10, 1, pn2)
        P(9, 22, 2, 2, pn2)
        P(5, 24, 4, 2, SHOE)
        P(11, 24, 4, 2, SHOE)
        P(5, 25, 4, 1, SOLE)
        P(11, 25, 4, 1, SOLE)
        P(6, 24, 1, 1, '#4a4258')
        P(12, 24, 1, 1, '#4a4258')
      } else if (!seated) {
        const lL = walk === 1 ? 4 : 5,
          lR = walk === 3 ? 4 : 5
        P(6, 21, 3, lL, pants)
        P(11, 21, 3, lR, pants)
        P(8, 21, 1, lL, pn2)
        P(13, 21, 1, lR, pn2)
        P(5, 21 + lL, 4, 2, SHOE)
        P(11, 21 + lR, 4, 2, SHOE)
        P(5, 22 + lL, 4, 1, SOLE)
        P(11, 22 + lR, 4, 1, SOLE)
        P(6, 21 + lL, 1, 1, '#4a4258')
        P(12, 21 + lR, 1, 1, '#4a4258')
      }
    } else if (seated) {
      // side: thigh forward, shin down
      P(8, 21, 7, 3, pants)
      P(8, 23, 7, 1, pn2)
      P(13, 24, 3, 2, pants)
      P(13, 26, 5, 2, SHOE)
      P(13, 27, 5, 1, SOLE)
    } else {
      const sw = [0, 2, 0, -2][walk]
      P(8 - sw, 21, 3, 5, pn2)
      P(8 + sw, 21, 3, 5, pants)
      P(10 + sw, 21, 1, 5, pn2)
      P(7 - sw, 26, 5, 2, SHOE)
      P(7 + sw, 26, 5, 2, SHOE)
      P(7 + sw, 27, 5, 1, SOLE)
      P(8 + sw, 26, 1, 1, '#4a4258')
    }
    // ---- long hair falls behind the back (drawn first so the body overlaps it from the front) ----
    if (longish && dir !== 'u') {
      P(3, 6 + b, 14, 12, hair)
      P(3, 17 + b, 14, 1, hr2)
      if (style !== 'long')
        for (let i = 0; i < 6; i++) {
          P(4 + i * 2, 9 + b, 1, 8, hr2)
        }
    }
    if (style === 'bob' && dir !== 'u') {
      P(3, 6 + b, 14, 6, hair)
      P(3, 11 + b, 14, 1, hr2)
    }
    // ---- torso and arms ----
    if (!side) {
      P(5, 14 + b, 10, 7, shirt)
      P(5, 14 + b, 10, 1, st3)
      P(14, 15 + b, 1, 6, st2)
      P(5, 20 + b, 10, 1, st2)
      if (female) {
        c.clearRect(5, 18 + b + Y, 1, 2)
        c.clearRect(14, 18 + b + Y, 1, 2)
      } // a waist
      P(5, 20 + b, 10, 1, sh(pants, -10)) // belt line
      if (dir === 'd') {
        if (fit === 'blazer') {
          P(8, 14 + b, 4, 6, '#f3efe6')
          P(8, 14 + b, 4, 1, '#d9d2c4')
          P(7, 14 + b, 1, 6, st2)
          P(12, 14 + b, 1, 6, st2)
          P(9, 14 + b, 2, 1, sk2)
          P(12, 17 + b, 1, 1, st3)
        } else if (fit === 'hoodie') {
          P(6, 14 + b, 8, 1, st2)
          P(8, 15 + b, 1, 3, '#f3efe6')
          P(11, 15 + b, 1, 3, '#f3efe6')
          P(7, 18 + b, 6, 2, st2)
        } else if (fit === 'shirt') {
          P(9, 14 + b, 2, 1, sk2)
          P(7, 14 + b, 2, 1, st3)
          P(11, 14 + b, 2, 1, st3)
          P(8, 15 + b, 1, 1, st3)
          P(11, 15 + b, 1, 1, st3)
          P(10, 15 + b, 1, 5, st2)
          P(10, 16 + b, 1, 1, st3)
          P(10, 18 + b, 1, 1, st3)
          P(6, 16 + b, 2, 1, st2)
        } else if (fit === 'sweater') {
          P(8, 14 + b, 4, 1, st2)
          P(9, 14 + b, 2, 1, sk2)
          P(7, 15 + b, 1, 4, st2)
          P(12, 15 + b, 1, 4, st2)
          P(9, 16 + b, 2, 1, st3)
          for (let i = 0; i < 5; i++) P(5 + i * 2, 19 + b, 1, 1, st2)
        } else if (fit === 'polo') {
          P(7, 14 + b, 6, 1, st3)
          P(9, 14 + b, 2, 1, sk2)
          P(9, 15 + b, 2, 2, st2)
          P(10, 15 + b, 1, 1, '#f3efe6')
          P(10, 16 + b, 1, 1, '#f3efe6')
        } else {
          P(9, 14 + b, 2, 2, sk2)
          P(8, 14 + b, 1, 2, st3)
          P(11, 14 + b, 1, 2, st3)
          P(9, 17 + b, 1, 1, st2)
        }
      } else if (fit === 'hoodie') {
        P(6, 14 + b, 8, 3, st2)
        P(7, 14 + b, 6, 1, shirt)
      } else {
        P(7, 14 + b, 6, 1, fit === 'polo' || fit === 'shirt' ? st3 : st2)
        P(9, 16 + b, 2, 4, st2)
        P(5, 15 + b, 1, 5, st3)
        if (fit === 'blazer') P(9, 18 + b, 2, 2, sh(shirt, -50))
        if (fit === 'sweater') for (let i = 0; i < 5; i++) P(5 + i * 2, 19 + b, 1, 1, st2)
      } // back: collar, centre seam, lit left edge
      P(3, 15 + b + armL, 2, 5, shirt)
      P(3, 15 + b + armL, 2, 1, st3)
      P(3, 20 + b + armL, 2, 1, skin)
      P(15, 15 + b + armR, 2, 5, st2)
      P(15, 15 + b + armR, 2, 1, shirt)
      P(15, 20 + b + armR, 2, 1, skin)
      if (sleeve) {
        P(3, 17 + b + armL, 2, 3, skin)
        P(3, 17 + b + armL, 2, 1, sk3)
        P(15, 17 + b + armR, 2, 3, sk2)
      }
      if (fit === 'sweater' || fit === 'blazer') {
        P(3, 19 + b + armL, 2, 1, st2)
        P(15, 19 + b + armR, 2, 1, sh(shirt, -50))
      }
    } else {
      P(6, 14 + b, 8, 7, shirt)
      P(6, 14 + b, 8, 1, st3)
      P(6, 20 + b, 8, 1, sh(pants, -10))
      P(13, 15 + b, 1, 5, st2)
      if (female) c.clearRect(6, 18 + b + Y, 1, 2)
      if (fit === 'hoodie') {
        P(5, 13 + b, 4, 3, st2)
        P(5, 13 + b, 4, 1, shirt)
      } else if (fit !== 'tee' && fit !== 'sweater')
        P(11, 14 + b, 3, 1, fit === 'blazer' ? '#f3efe6' : st3) // hood, or a collar
      const ao = walk === 1 ? 2 : walk === 3 ? -2 : 0
      P(9 + ao, 15 + b, 3, 5, st2)
      P(9 + ao, 15 + b, 3, 1, shirt)
      P(9 + ao, 20 + b, 3, 1, skin)
      if (sleeve) {
        P(9 + ao, 17 + b, 3, 3, skin)
        P(9 + ao, 17 + b, 3, 1, sk3)
      }
      if (seated) {
        P(10, 17 + b, 3, 3, st2)
        P(13, 19 + b, 2, 1, skin)
      }
    }
    // ---- head ----
    const hy = 3 + b // top of the face
    P(8, 13 + b, 4, 1, sk2) // neck
    if (!side) {
      P(4, hy + 1, 12, 9, skin)
      P(5, hy, 10, 1, skin)
      P(5, hy + 10, 10, 1, skin)
      P(6, hy + 11, 8, 1, sk2)
      P(14, hy + 2, 1, 8, sk2)
      P(4, hy + 2, 1, 2, sk3)
      P(3, hy + 5, 1, 3, skin)
      P(16, hy + 5, 1, 3, sk2) // ears
      if (dir === 'd') {
        if (blink) {
          P(6, hy + 6, 2, 1, EYE)
          P(12, hy + 6, 2, 1, EYE)
        } else {
          P(6, hy + 5, 2, 2, EYE)
          P(12, hy + 5, 2, 2, EYE)
          P(6, hy + 5, 1, 1, '#fbf7ff')
          P(12, hy + 5, 1, 1, '#fbf7ff')
        }
        P(5, hy + 7, 2, 1, 'rgba(240,120,120,.55)')
        P(13, hy + 7, 2, 1, 'rgba(240,120,120,.55)')
        if (female) {
          P(5, hy + 4, 1, 1, EYE)
          P(14, hy + 4, 1, 1, EYE)
          P(9, hy + 8, 2, 1, LIP)
        } else P(9, hy + 8, 2, 1, sh(skin, -55))
      }
    } else {
      P(5, hy + 1, 11, 9, skin)
      P(6, hy, 9, 1, skin)
      P(6, hy + 10, 9, 1, skin)
      P(7, hy + 11, 7, 1, sk2)
      P(16, hy + 5, 1, 2, skin)
      P(16, hy + 6, 1, 1, sk2) // nose
      if (blink) P(13, hy + 6, 2, 1, EYE)
      else {
        P(13, hy + 5, 2, 2, EYE)
        P(13, hy + 5, 1, 1, '#fbf7ff')
      }
      P(14, hy + 8, 2, 1, 'rgba(240,120,120,.55)')
      P(14, hy + 9, 1, 1, female ? LIP : sh(skin, -55))
      if (female) P(15, hy + 4, 1, 1, EYE)
      P(8, hy + 5, 2, 3, skin)
      P(9, hy + 5, 1, 3, sk2) // ear
    }
    // ---- hair ----
    hairFront(P, style, dir, hy, hair, hr2, hr3, skin, side)
    const hat = HATS.includes(av.hat) ? av.hat : 'none'
    if (hat !== 'none') {
      if (hat !== 'headband') c.clearRect(0, 0, W, hy - 3 + Y)
      drawHat(P, hat, dir, hy, side, av.hatColor || '#2b3148')
    } // a hat flattens buns, spikes and the top of an afro
    if (dir === 'l') {
      const f = document.createElement('canvas')
      f.width = W
      f.height = H
      const fc = f.getContext('2d')
      fc.translate(W, 0)
      fc.scale(-1, 1)
      fc.drawImage(cv, 0, 0)
      return seatedCrop(f, seated, dir)
    }
    return seatedCrop(cv, seated, dir)
  }
  function seatedCrop(cv, seated, dir) {
    // seen from behind, the chair back hides the legs
    if (!seated || dir !== 'u') return cv
    const c = document.createElement('canvas')
    c.width = W
    c.height = H
    c.getContext('2d').drawImage(cv, 0, 0, W, 21 + Y, 0, 0, W, 21 + Y)
    return c
  }
  function hairFront(P, style, dir, hy, h, h2, h3, skin, side) {
    const longish = style === 'long' || style === 'braids' || style === 'locs',
      stub = sh(skin, -22),
      bead = '#e8c25a'
    if (style === 'buzz') {
      // close crop: a thin even layer
      if (dir === 'u') {
        P(3, hy + 4, 1, 3, skin)
        P(16, hy + 4, 1, 3, sh(skin, -30))
        P(7, hy + 9, 6, 2, skin)
        P(5, hy - 2, 10, 1, h)
        P(4, hy - 1, 12, 9, h)
        P(3, hy + 1, 1, 3, h)
        P(16, hy + 1, 1, 3, h)
        P(6, hy - 1, 3, 1, h3)
        P(5, hy + 7, 10, 1, h2)
        return
      }
      if (side) {
        P(6, hy - 2, 9, 1, h)
        P(5, hy - 1, 11, 2, h)
        P(4, hy, 2, 6, h)
        P(7, hy - 1, 3, 1, h3)
        P(4, hy + 5, 2, 1, h2)
        return
      }
      P(5, hy - 2, 10, 1, h)
      P(4, hy - 1, 12, 2, h)
      P(3, hy, 1, 3, h)
      P(16, hy, 1, 3, h)
      P(6, hy - 1, 3, 1, h3)
      P(4, hy + 1, 12, 1, h2)
      return
    }
    if (style === 'mohawk') {
      // shaved sides, one tall strip down the middle
      if (dir === 'u') {
        P(3, hy + 4, 1, 3, skin)
        P(16, hy + 4, 1, 3, sh(skin, -30))
        P(7, hy + 9, 6, 2, skin)
        P(5, hy - 1, 10, 8, stub)
        P(8, hy - 5, 4, 13, h)
        P(9, hy - 6, 2, 1, h)
        P(8, hy - 5, 1, 12, h3)
        P(11, hy - 4, 1, 12, h2)
        return
      }
      if (side) {
        P(6, hy, 8, 1, stub)
        P(5, hy + 1, 2, 4, stub)
        P(6, hy - 4, 9, 4, h)
        P(7, hy - 5, 7, 1, h)
        P(8, hy - 6, 3, 1, h)
        P(7, hy - 4, 4, 1, h3)
        P(6, hy - 1, 9, 1, h2)
        return
      }
      P(4, hy - 1, 12, 2, stub)
      P(3, hy, 1, 3, stub)
      P(16, hy, 1, 3, stub)
      P(8, hy - 6, 4, 8, h)
      P(9, hy - 7, 2, 1, h)
      P(8, hy - 6, 1, 6, h3)
      P(11, hy - 5, 1, 7, h2)
      return
    }
    if (style === 'bald') {
      if (dir !== 'u') {
        P(7, hy, 3, 1, sh(skin, 26))
      } else {
        P(5, hy, 10, 10, skin)
        P(7, hy + 1, 3, 1, sh(skin, 26))
        P(5, hy + 8, 10, 3, sh(skin, -22))
        P(3, hy + 4, 1, 3, skin)
        P(16, hy + 4, 1, 3, sh(skin, -30))
      }
      return
    } // bald from behind: skin-tone ears, no grey marks
    if (dir === 'u') {
      // back of the head: rounded hair mass with strands, ears and a neck, so it reads as a head and not a slab
      const sk = skin,
        skd = sh(skin, -30)
      P(3, hy + 4, 1, 3, sk)
      P(16, hy + 4, 1, 3, skd) // ears
      if (!longish && style !== 'bob') {
        P(7, hy + 9, 6, 2, sk)
        P(7, hy + 10, 6, 1, skd)
      } // nape and neck
      if (style === 'afro') {
        P(3, hy - 4, 14, 12, h)
        P(2, hy - 2, 16, 9, h)
        P(4, hy - 5, 12, 1, h)
        P(4, hy + 8, 12, 1, h2)
        for (let i = 0; i < 7; i++) {
          P(4 + i * 2, hy - 3 + (i % 2) * 3, 1, 1, h3)
          P(3 + i * 2, hy + 3 + (i % 2) * 2, 1, 1, h2)
        }
        return
      }
      P(5, hy - 2, 10, 1, h)
      P(4, hy - 1, 12, 9, h)
      P(5, hy + 8, 10, 1, h)
      P(3, hy + 1, 1, 3, h)
      P(16, hy + 1, 1, 3, h) // rounded cap
      P(6, hy - 2, 4, 1, h3)
      P(5, hy - 1, 2, 1, h3)
      P(13, hy, 2, 6, h2)
      P(5, hy + 8, 10, 1, h2) // light top-left, shade lower right
      if (!longish && style !== 'bob') for (const x of [7, 10, 12]) P(x, hy + 2 + (x % 2), 1, 4, h2) // strands
      if (style === 'bob') {
        P(3, hy + 1, 14, 8, h)
        P(4, hy + 9, 12, 1, h)
        P(4, hy + 9, 12, 1, h2)
        P(9, hy + 1, 1, 7, h2)
        P(4, hy + 2, 1, 5, h3)
      }
      if (style === 'ponytail') {
        P(8, hy + 7, 4, 7, h)
        P(9, hy + 14, 2, 1, h)
        P(8, hy + 7, 4, 1, bead)
        P(9, hy + 9, 1, 5, h2)
        P(10, hy + 8, 1, 5, h3)
      }
      if (longish) {
        P(5, hy + 9, 10, 4, h)
        P(6, hy + 13, 8, 2, h)
        P(6, hy + 15, 1, 1, h)
        P(8, hy + 15, 2, 1, h)
        P(11, hy + 15, 1, 1, h)
        P(13, hy + 15, 1, 1, h)
        P(9, hy + 3, 1, 11, h2)
        P(13, hy + 9, 1, 5, h2)
        P(5, hy + 9, 1, 4, h3)
        if (style !== 'long') {
          for (let x = 5; x < 15; x += 2) {
            P(x, hy - 1, 1, 15, h2)
            if (style === 'braids') for (let y = hy; y < hy + 14; y += 2) P(x + 1, y, 1, 1, h3)
          }
          if (style === 'braids') for (let x = 5; x < 15; x += 2) P(x, hy + 15, 1, 1, bead)
        }
      }
      if (style === 'bun') {
        P(7, hy - 6, 6, 4, h)
        P(8, hy - 7, 4, 1, h)
        P(8, hy - 6, 2, 1, h3)
        P(7, hy - 3, 6, 1, h2)
        P(9, hy - 2, 2, 1, '#e8c25a')
      }
      if (style === 'curly')
        for (let i = 0; i < 6; i++) {
          P(4 + i * 2, hy - 2, 1, 1, h2)
          P(5 + i * 2, hy + 3, 1, 1, h2)
          P(4 + i * 2, hy + 6, 1, 1, h3)
          P(3 + (i % 2) * 13, hy + i, 1, 1, h)
        }
      if (style === 'spiky')
        for (let i = 0; i < 5; i++) {
          P(4 + i * 2, hy - 3, 2, 1, h)
          P(5 + i * 2, hy - 4, 1, 1, h)
        }
      if (style === 'short' || style === 'spiky') P(6, hy + 8, 8, 1, h2) // a clean fade line above the neck
      return
    }
    if (side) {
      // facing right: hair covers the top and the back half
      if (style === 'afro') {
        P(3, hy - 4, 14, 9, h)
        P(2, hy - 2, 2, 10, h)
        P(3, hy + 5, 6, 5, h)
        P(5, hy - 3, 4, 1, h3)
        P(10, hy - 4, 3, 1, h3)
        return
      }
      P(5, hy - 1, 11, 4, h)
      P(6, hy - 2, 9, 1, h)
      P(4, hy, 2, 9, h)
      P(6, hy + 3, 3, 3, h)
      P(14, hy + 3, 2, 1, h)
      P(7, hy - 1, 4, 1, h3)
      P(5, hy + 8, 3, 1, h2)
      P(6, hy + 1, 1, 4, h2)
      P(9, hy, 3, 1, h2)
      P(4, hy + 2, 1, 5, h3)
      if (longish) {
        P(3, hy + 2, 5, 13, h)
        P(3, hy + 14, 5, 1, h2)
        if (style !== 'long') {
          P(4, hy + 2, 1, 13, h2)
          P(6, hy + 2, 1, 13, h2)
          if (style === 'braids') {
            P(5, hy + 15, 1, 1, bead)
            P(3, hy + 15, 1, 1, bead)
          }
        }
      }
      if (style === 'bob') {
        P(3, hy + 1, 5, 8, h)
        P(3, hy + 8, 5, 1, h2)
        P(12, hy + 1, 4, 2, h)
      }
      if (style === 'ponytail') {
        P(1, hy + 2, 4, 3, h)
        P(1, hy + 5, 3, 5, h)
        P(1, hy + 9, 3, 1, h2)
        P(4, hy + 2, 1, 2, bead)
      }
      if (style === 'bun') {
        P(3, hy - 3, 4, 4, h)
        P(3, hy - 3, 2, 1, h3)
      }
      if (style === 'curly') {
        P(4, hy - 2, 2, 2, h)
        P(15, hy - 1, 2, 2, h)
        P(3, hy + 4, 2, 4, h)
        for (let i = 0; i < 4; i++) P(6 + i * 2, hy, 1, 1, h2)
      }
      if (style === 'spiky')
        for (let i = 0; i < 4; i++) {
          P(6 + i * 2, hy - 3, 2, 1, h)
          P(7 + i * 2, hy - 4, 1, 1, h)
        }
      return
    }
    // facing the camera
    if (style === 'afro') {
      P(2, hy - 4, 16, 7, h)
      P(1, hy - 2, 2, 10, h)
      P(17, hy - 2, 2, 10, h)
      P(3, hy - 5, 14, 1, h)
      P(4, hy + 2, 12, 1, h2)
      for (let i = 0; i < 7; i++) P(3 + i * 2, hy - 3 + (i % 2), 1, 1, h3)
      P(2, hy + 7, 2, 1, h2)
      P(16, hy + 7, 2, 1, h2)
      return
    }
    P(4, hy - 1, 12, 3, h)
    P(5, hy - 2, 10, 1, h)
    P(3, hy, 2, 7, h)
    P(15, hy, 2, 7, h) // cap and sides
    P(6, hy - 1, 4, 1, h3)
    P(4, hy + 2, 12, 1, h2)
    if (style === 'short' || style === 'ponytail') {
      P(4, hy + 2, 5, 1, h)
      P(5, hy + 3, 2, 1, h)
      P(13, hy + 2, 3, 1, h)
    }
    if (style === 'ponytail') {
      P(17, hy + 3, 2, 6, h)
      P(17, hy + 8, 2, 1, h2)
      P(17, hy + 3, 2, 1, bead)
    }
    if (style === 'bob') {
      P(4, hy + 2, 12, 1, h)
      P(4, hy + 3, 3, 1, h)
      P(13, hy + 3, 3, 1, h)
      P(2, hy + 1, 3, 8, h)
      P(15, hy + 1, 3, 8, h)
      P(2, hy + 8, 3, 1, h2)
      P(15, hy + 8, 3, 1, h2)
    }
    if (style === 'braids' || style === 'locs') {
      P(2, hy + 2, 3, 13, h)
      P(15, hy + 2, 3, 13, h)
      P(4, hy + 2, 2, 2, h)
      P(14, hy + 2, 2, 2, h)
      for (const x of [6, 9, 12]) P(x, hy - 2, 1, 4, h2)
      for (let y = hy + 3; y < hy + 15; y += 2) {
        P(3, y, 1, 1, h2)
        P(16, y, 1, 1, h2)
        if (style === 'braids') {
          P(2, y + 1, 1, 1, h3)
          P(17, y + 1, 1, 1, h3)
        }
      }
      if (style === 'braids') {
        P(3, hy + 15, 1, 1, bead)
        P(16, hy + 15, 1, 1, bead)
      } else {
        P(2, hy + 14, 3, 1, h2)
        P(15, hy + 14, 3, 1, h2)
      }
    }
    if (style === 'long') {
      P(4, hy + 2, 4, 2, h)
      P(12, hy + 2, 4, 1, h)
      P(2, hy + 3, 3, 12, h)
      P(15, hy + 3, 3, 12, h)
      P(2, hy + 14, 3, 1, h2)
      P(15, hy + 14, 3, 1, h2)
      P(9, hy - 1, 1, 3, h2)
    }
    if (style === 'bun') {
      P(7, hy - 6, 6, 5, h)
      P(8, hy - 7, 4, 1, h)
      P(8, hy - 6, 2, 1, h3)
      P(7, hy - 2, 6, 1, h2)
      P(4, hy + 2, 3, 1, h)
      P(13, hy + 2, 3, 1, h)
    }
    if (style === 'curly') {
      P(3, hy - 2, 14, 2, h)
      P(2, hy, 2, 8, h)
      P(16, hy, 2, 8, h)
      P(4, hy + 2, 3, 2, h)
      P(13, hy + 2, 3, 2, h)
      P(8, hy + 2, 4, 1, h)
      for (let i = 0; i < 6; i++) {
        P(4 + i * 2, hy - 1, 1, 1, h2)
        P(3 + (i % 2) * 13, hy + 2 + i, 1, 1, h2)
      }
    }
    if (style === 'spiky') {
      for (let i = 0; i < 6; i++) {
        P(4 + i * 2, hy - 3, 2, 1, h)
        P(5 + i * 2, hy - 4, 1, 1, h)
      }
      P(5, hy + 2, 2, 1, h)
      P(9, hy + 2, 2, 1, h)
      P(13, hy + 2, 2, 1, h)
      P(6, hy - 3, 1, 1, h3)
    }
  }

  // Headwear, drawn over the hair in the hat's own colour.
  function drawHat(P, hat, dir, hy, side, col) {
    const c1 = col,
      c2 = sh(col, -40),
      c3 = sh(col, 34),
      shade = 'rgba(20,16,30,.22)'
    if (hat === 'headband') {
      if (side) {
        P(4, hy, 12, 1, c1)
        P(4, hy, 4, 1, c3)
      } else {
        P(3, hy + (dir === 'u' ? 1 : 0), 14, 1, c1)
        P(4, hy + (dir === 'u' ? 1 : 0), 4, 1, c3)
      }
      return
    }
    if (hat === 'beanie') {
      if (side) {
        P(6, hy - 4, 8, 1, c1)
        P(5, hy - 3, 10, 2, c1)
        P(4, hy - 1, 12, 2, c2)
        P(7, hy - 3, 3, 1, c3)
        P(9, hy - 6, 2, 2, c3)
        for (let x = 5; x < 16; x += 2) P(x, hy - 1, 1, 2, sh(col, -60))
        return
      }
      P(5, hy - 4, 10, 1, c1)
      P(4, hy - 3, 12, 2, c1)
      P(3, hy - 1, 14, 2, c2)
      P(6, hy - 3, 3, 1, c3)
      P(9, hy - 6, 2, 2, c3)
      for (let x = 4; x < 17; x += 2) P(x, hy - 1, 1, 2, sh(col, -60))
      return
    }
    if (hat === 'bucket') {
      if (side) {
        P(6, hy - 4, 8, 3, c1)
        P(7, hy - 4, 3, 1, c3)
        P(6, hy - 1, 8, 1, c2)
        P(3, hy, 15, 2, c1)
        P(3, hy + 1, 15, 1, c2)
        return
      }
      P(5, hy - 4, 10, 3, c1)
      P(6, hy - 4, 3, 1, c3)
      P(5, hy - 1, 10, 1, c2)
      P(2, hy, 16, 2, c1)
      P(2, hy + 1, 16, 1, c2)
      if (dir === 'd') P(4, hy + 2, 12, 1, shade)
      return
    }
    // cap and backwards cap
    const back = hat === 'backcap'
    if (side) {
      P(6, hy - 3, 8, 1, c1)
      P(5, hy - 2, 10, 3, c1)
      P(7, hy - 2, 3, 1, c3)
      if (back) {
        P(1, hy + 1, 5, 1, c2)
        P(2, hy, 3, 1, c2)
      } else {
        P(14, hy + 1, 5, 1, c2)
        P(15, hy, 3, 1, c2)
      }
      return
    }
    P(5, hy - 3, 10, 1, c1)
    P(4, hy - 2, 12, 3, c1)
    P(6, hy - 2, 3, 1, c3)
    P(9, hy - 4, 2, 1, c2)
    const brimHere = (dir === 'd') !== back /* the brim faces where the cap points */
    if (brimHere) {
      P(3, hy + 1, 14, 1, c2)
      P(4, hy + 1, 4, 1, c1)
      if (dir === 'd') P(4, hy + 2, 12, 1, shade)
    } else {
      P(4, hy + 1, 12, 1, c1)
      P(8, hy + 1, 4, 1, c2)
      P(9, hy, 2, 1, c3)
    }
  }

  // Returns an outlined 22x32 canvas. frame: 0 idle, 1/3 stride, 4 blink, 5/6 typing. seated: the sitting pose.
  function avatar(av, dir = 'd', frame = 0, seated = false) {
    const key = [
      av.skin,
      av.hair,
      av.shirt,
      av.style,
      av.body,
      av.hat,
      av.hatColor,
      av.top,
      av.pants,
      dir,
      frame,
      seated ? 1 : 0,
    ].join('|')
    let s = cache.get(key)
    if (s) return s
    s = outline(build(av, dir, frame, seated))
    cache.set(key, s)
    return s
  }
  // Round head-and-shoulders portrait for the zoomed-out overview (a canvas, cached).
  function head(av, size = 48) {
    const key =
      'head|' +
      [
        av.skin,
        av.hair,
        av.shirt,
        av.style,
        av.body,
        av.hat,
        av.hatColor,
        av.top,
        av.pants,
        size,
      ].join('|')
    let s = cache.get(key)
    if (s) return s
    const spr = avatar(av, 'd', 0, false),
      c = document.createElement('canvas')
    c.width = c.height = size
    const x = c.getContext('2d')
    x.imageSmoothingEnabled = false
    x.fillStyle = sh(av.shirt || '#6c8cff', 70)
    x.beginPath()
    x.arc(size / 2, size / 2, size / 2, 0, 7)
    x.fill()
    x.save()
    x.clip()
    const k = size / 16
    x.drawImage(spr, 0, 0, 22, 22, size / 2 - 11 * k, size * 0.1 - 2 * k, 22 * k, 22 * k)
    x.restore()
    cache.set(key, c)
    return c
  }
  return { avatar, outline, head, W: W + 2, H: H + 2 }
})()
