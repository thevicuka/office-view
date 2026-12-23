// Character rendering, avatar customizer, icon set. Globals: AV, ICON.
const AV = (() => {
  const SKIN = [
    '#ffe9d9',
    '#fde0c8',
    '#f4c7a1',
    '#eac09a',
    '#d9a074',
    '#c68c5e',
    '#b07a52',
    '#9c6644',
    '#8a5a3a',
    '#6e4329',
    '#5e3b26',
    '#4a2c1c',
  ]
  const HAIR = [
    '#1f1a17',
    '#4a2f1d',
    '#7a2e1c',
    '#8a5a2b',
    '#e07a32',
    '#d6a84a',
    '#e9dfc7',
    '#c9482e',
    '#8d8f9a',
    '#f1f1f1',
    '#6c8cff',
    '#3fae7a',
    '#8a5cd6',
    '#ff6bb5',
  ]
  const SHIRT = [
    '#6c8cff',
    '#ff6b8a',
    '#3ddc97',
    '#ffb35c',
    '#b07cff',
    '#35c6d6',
    '#2b3148',
    '#f2f4fa',
    '#c9482e',
    '#e8c25a',
    '#2f7a5a',
    '#7a4a2c',
  ]
  const HATC = [
    '#2b3148',
    '#f2f4fa',
    '#c9482e',
    '#6c8cff',
    '#3ddc97',
    '#ffb35c',
    '#b07cff',
    '#8a5a2b',
  ]
  const PANTS = ['#3b4766', '#2f3445', '#1f1a17', '#45566e', '#6b5a48', '#c2b59b']
  const STYLES = [
    'short',
    'buzz',
    'long',
    'bob',
    'curly',
    'afro',
    'bun',
    'ponytail',
    'braids',
    'locs',
    'spiky',
    'mohawk',
    'bald',
  ]
  const BODY = ['male', 'female'],
    HATS = ['none', 'cap', 'backcap', 'beanie', 'bucket', 'headband'],
    TOPS = ['tee', 'hoodie', 'shirt', 'blazer', 'sweater', 'polo']
  const LABEL = {
    male: 'Male',
    female: 'Female',
    none: 'None',
    cap: 'Cap',
    backcap: 'Cap backwards',
    beanie: 'Beanie',
    bucket: 'Bucket hat',
    headband: 'Headband',
    tee: 'T-shirt',
    hoodie: 'Hoodie',
    shirt: 'Shirt',
    blazer: 'Shirt and blazer',
    sweater: 'Sweater',
    polo: 'Polo',
  }
  const rand = a => a[Math.floor(Math.random() * a.length)]
  /* Body type is never randomized: each person picks it once. */
  const random = () => ({
    skin: rand(SKIN),
    hair: rand(HAIR),
    shirt: rand(SHIRT),
    style: rand(STYLES.slice(0, 12)),
    top: rand(TOPS),
    hat: Math.random() < 0.3 ? rand(HATS.slice(1)) : 'none',
    hatColor: rand(HATC),
    pants: rand(PANTS),
  })
  const shade = (hex, amt) => {
    const n = parseInt(hex.slice(1), 16)
    const c = v => Math.max(0, Math.min(255, v + amt))
    return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`
  }

  // Draws a character centred at (x,y) (body centre). dir: d|u|l|r. step: walk phase (0 = idle).
  function draw(ctx, a, x, y, dir = 'd', step = 0, scale = 1) {
    const sw = Math.sin(step),
      bob = step ? Math.abs(Math.sin(step)) * 1.8 : 0
    ctx.save()
    ctx.translate(x, y - bob * scale)
    ctx.scale(scale, scale)
    const skin = a.skin || SKIN[1],
      hair = a.hair || HAIR[1],
      shirt = a.shirt || SHIRT[0]
    const side = dir === 'l' || dir === 'r',
      fx = dir === 'l' ? -1 : 1
    ctx.lineJoin = 'round'
    // legs
    ctx.fillStyle = '#2b3148'
    const l1 = side ? sw * 4 : 0,
      l2 = side ? -sw * 4 : 0,
      ly = side ? 0 : sw * 1.5
    rr(ctx, -6 + l1, 7 - ly, 5.5, 8, 2.5)
    ctx.fill()
    rr(ctx, 0.5 + l2, 7 + ly, 5.5, 8, 2.5)
    ctx.fill()
    // back arm (side view) / hair-back for up
    if (dir === 'u') hairBack(ctx, a.style, hair)
    // arms
    ctx.fillStyle = shade(shirt, -18)
    if (!side) {
      rr(ctx, -12.5, -6, 5, 11 + sw * 1.5, 2.5)
      ctx.fill()
      rr(ctx, 7.5, -6, 5, 11 - sw * 1.5, 2.5)
      ctx.fill()
    }
    // torso
    const g = ctx.createLinearGradient(0, -8, 0, 9)
    g.addColorStop(0, shirt)
    g.addColorStop(1, shade(shirt, -22))
    ctx.fillStyle = g
    rr(ctx, side ? -7 : -9.5, -8, side ? 14 : 19, 17, 6)
    ctx.fill()
    if (side) {
      ctx.fillStyle = shade(shirt, -28)
      rr(ctx, fx * (sw * 3) - 2.5, -5, 5, 11, 2.5)
      ctx.fill()
    }
    if (!side) {
      ctx.fillStyle = skin
      ctx.beginPath()
      ctx.arc(-10 + 0, 5 + sw * 1.5, 2.6, 0, 7)
      ctx.arc(10, 5 - sw * 1.5, 2.6, 0, 7)
      ctx.fill()
    }
    // head
    ctx.fillStyle = skin
    ctx.beginPath()
    ctx.arc(0, -15, 9.5, 0, 7)
    ctx.fill()
    if (dir !== 'u') {
      ctx.fillStyle = '#2b2118'
      if (dir === 'd') {
        dot(ctx, -3.4, -14.5)
        dot(ctx, 3.4, -14.5)
        ctx.fillStyle = 'rgba(255,120,120,.28)'
        dot(ctx, -6, -11.5, 2)
        dot(ctx, 6, -11.5, 2)
      } else {
        dot(ctx, fx * 4.2, -14.5)
        ctx.fillStyle = 'rgba(255,120,120,.28)'
        dot(ctx, fx * 6, -11.5, 2)
      }
    }
    hairFront(ctx, a.style, hair, dir, fx)
    ctx.restore()
  }
  function hairBack(ctx, style, c) {
    ctx.fillStyle = c
    if (style === 'long') {
      rr(ctx, -10.5, -22, 21, 24, 9)
      ctx.fill()
    }
  }
  function hairFront(ctx, style, c, dir, fx) {
    ctx.fillStyle = c
    if (style === 'bald') return
    if (dir === 'u') {
      ctx.beginPath()
      ctx.arc(0, -15, 9.8, 0, 7)
      ctx.fill()
      if (style === 'curly') bumps(ctx)
      return
    }
    ctx.beginPath()
    if (dir === 'd') {
      ctx.arc(0, -15, 9.8, Math.PI * 1.03, Math.PI * 1.97)
      ctx.quadraticCurveTo(0, -17.5, -9.6, -17.5)
      ctx.fill()
    } else {
      ctx.arc(0, -15, 9.8, Math.PI * (fx > 0 ? 0.85 : 0.0), Math.PI * (fx > 0 ? 2 : 1.15))
      ctx.lineTo(0, -15)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(-fx * 3, -15, 7.5, 0, 7)
      ctx.fill()
    }
    if (style === 'long') {
      rr(ctx, -10.6, -17, 4, 15, 2)
      ctx.fill()
      rr(ctx, 6.6, -17, 4, 15, 2)
      ctx.fill()
    }
    if (style === 'curly') bumps(ctx)
  }
  function bumps(ctx) {
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath()
      ctx.arc(i * 4.3, -22.5 + Math.abs(i) * 1.3, 4.2, 0, 7)
      ctx.fill()
    }
  }
  const dot = (ctx, x, y, r = 1.5) => {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, 7)
    ctx.fill()
  }
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, r)
  }

  const cache = new Map()
  // Small head-and-shoulders portrait as a data URL (for tiles, lists, dock).
  function portrait(a, size = 64) {
    const key = JSON.stringify(a) + size
    if (cache.has(key)) return cache.get(key)
    const c = document.createElement('canvas')
    c.width = c.height = size * 2
    const x = c.getContext('2d') // the same pixel character you walk around as, head and shoulders
    const spr = Sprites.avatar(a, 'd', 0, false),
      k = Math.max(1, Math.floor((size * 2) / 20))
    x.imageSmoothingEnabled = false
    x.drawImage(spr, size - 11 * k, size * 0.16, 22 * k, 32 * k)
    const url = c.toDataURL()
    cache.set(key, url)
    return url
  }

  // ---- Avatar editor --------------------------------------------------------
  // Two panes: a stage with the live character (idle bounce, blink, rotate) and the name; and the controls, one
  // category at a time behind icon tabs, items as thumbnail tiles drawn with the real sprite, colours as swatch
  // rows ending in a custom colour. The footer (Randomize, then the caller's buttons) never scrolls away.
  // editor(host, a, { name, nameMax, extra: [{ id, label, icon, el }], actions: [{ label, primary, onClick }], requireBody })
  const STYLE_LABEL = {
    short: 'Short',
    buzz: 'Buzz',
    long: 'Long',
    bob: 'Bob',
    curly: 'Curly',
    afro: 'Afro',
    bun: 'Bun',
    ponytail: 'Ponytail',
    braids: 'Braids',
    locs: 'Locs',
    spiky: 'Spiky',
    mohawk: 'Mohawk',
    bald: 'Bald',
  }
  const TABS = [
    { id: 'body', label: 'Body', icon: 'person' },
    { id: 'hair', label: 'Hair', icon: 'hair' },
    { id: 'hat', label: 'Headwear', icon: 'hat' },
    { id: 'outfit', label: 'Outfit', icon: 'shirt' },
    { id: 'colours', label: 'Colours', icon: 'palette' },
  ]
  const DIRS = ['d', 'l', 'u', 'r']
  function editor(host, a, opts = {}) {
    /* extra tabs show an element that lives elsewhere in the page: park it back home before clearing */
    const park = () =>
      (opts.extra || []).forEach(x => {
        if (!x.el._home) x.el._home = x.el.parentNode
        if (x.el.parentNode !== x.el._home) {
          x.el.hidden = true
          x.el._home.appendChild(x.el)
        }
      })
    park()
    host.innerHTML = ''
    host.classList.add('ave')
    let dir = 0,
      tab = 'body'
    const tabs = TABS.concat(
      (opts.extra || []).map(x => ({ id: x.id, label: x.label, icon: x.icon, el: x.el }))
    )
    const el = (tag, cls, html) => {
      const e = document.createElement(tag)
      if (cls) e.className = cls
      if (html !== undefined) e.innerHTML = html
      return e
    }

    /* stage */
    const stage = el('div', 'ave-stage'),
      cv = el('canvas', 'ave-cv')
    cv.width = cv.height = 320
    cv.setAttribute('aria-hidden', 'true')
    const rot = el('button', 'ave-rot', typeof icon === 'function' ? icon('rotate', 18) : '⟳')
    rot.type = 'button'
    rot.setAttribute('aria-label', 'Turn around')
    rot.onclick = () => {
      dir = (dir + 1) % 4
    }
    stage.append(el('div', 'ave-glow'), cv, rot)
    if (opts.title) stage.append(el('div', 'ave-eyebrow', opts.title))
    const nameIn = el('input', 'ave-name')
    nameIn.maxLength = opts.nameMax || 24
    nameIn.value = opts.name || ''
    nameIn.setAttribute('aria-label', 'Name')
    nameIn.autocomplete = 'off'
    nameIn.spellcheck = false
    stage.append(nameIn)
    let t0 = performance.now()
    const loop = now => {
      if (!cv.isConnected) return
      const x = cv.getContext('2d'),
        t = now - t0
      x.clearRect(0, 0, 320, 320)
      const bob = Math.round((Math.sin(t / 520) + 1) * 2.5),
        d = DIRS[dir],
        blink = d !== 'u' && t % 3800 < 130
      x.fillStyle = 'rgba(0,0,0,.18)'
      x.beginPath()
      x.ellipse(160, 284, 62 - bob * 2, 11, 0, 0, 7)
      x.fill()
      x.imageSmoothingEnabled = false
      x.drawImage(
        Sprites.avatar(a, d, blink ? 4 : 0, false),
        160 - 77,
        284 - 224 - bob * 2 + 6,
        154,
        224
      )
      requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)

    /* controls */
    const panel = el('div', 'ave-panel'),
      bar = el('div', 'ave-tabs'),
      body = el('div', 'ave-body'),
      foot = el('div', 'ave-foot')
    bar.setAttribute('role', 'tablist')
    bar.setAttribute('aria-label', 'Customize')
    tabs.forEach(tb => {
      const b = el(
        'button',
        'ave-tab',
        `${typeof icon === 'function' ? icon(tb.icon, 20) : ''}<span>${tb.label}</span>`
      )
      b.type = 'button'
      b.dataset.tab = tb.id
      b.setAttribute('role', 'tab')
      b.onclick = () => show(tb.id)
      bar.appendChild(b)
    })
    bar.addEventListener('keydown', e => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
      e.preventDefault()
      const i = tabs.findIndex(x => x.id === tab),
        n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length].id
      show(n)
      bar.querySelector(`[data-tab="${n}"]`).focus()
    })
    body.setAttribute('role', 'tabpanel')
    panel.append(bar, body)

    /* footer: Randomize on the left, the caller's buttons on the right */
    const rnd = el(
      'button',
      'ave-btn ghost',
      `${typeof icon === 'function' ? icon('dice', 18) : ''}<span>Randomize</span>`
    )
    rnd.type = 'button'
    rnd.onclick = () => {
      Object.assign(a, random())
      render(true)
    }
    const right = el('div', 'ave-acts')
    const gated = []
    ;(opts.actions || []).forEach(ac => {
      const b = el('button', 'ave-btn ' + (ac.primary ? 'primary' : 'ghost'), ac.label)
      if (ac.primary && opts.requireBody) gated.push(b)
      b.type = ac.submit ? 'submit' : 'button'
      if (ac.onClick) b.onclick = ac.onClick
      right.appendChild(b)
    })
    foot.append(rnd, right)
    host.append(stage, panel, foot)

    /* tiles: each item drawn on the character itself */
    const thumb = (variant, part) => {
      const c = el('canvas')
      c.width = c.height = 112
      const x = c.getContext('2d')
      x.imageSmoothingEnabled = false
      const spr = Sprites.avatar(variant, 'd', 0, false)
      if (part === 'head') x.drawImage(spr, 0, 0, 22, 19, 56 - 11 * 5, 10, 22 * 5, 19 * 5)
      else if (part === 'torso')
        x.drawImage(spr, 0, 6, 22, 24, 56 - 11 * 4.2, 6, 22 * 4.2, 24 * 4.2)
      else x.drawImage(spr, 56 - 11 * 3.3, 4, 22 * 3.3, 32 * 3.3)
      return c
    }
    const section = title => {
      const s = el('section', 'ave-sec')
      if (title) s.appendChild(el('h4', '', title))
      body.appendChild(s)
      return s
    }
    const grid = (sec, key, vals, label, part, dflt) => {
      const g = el('div', 'ave-grid')
      g.setAttribute('role', 'radiogroup')
      g.setAttribute('aria-label', label || key)
      vals.forEach(v => {
        const on = (a[key] ?? dflt) === v,
          b = el('button', 'ave-tile' + (on ? ' on' : ''))
        b.type = 'button'
        b.dataset.v = v
        b.setAttribute('role', 'radio')
        b.setAttribute('aria-checked', String(on))
        b.tabIndex = on ? 0 : -1
        b.appendChild(
          thumb(
            {
              ...a,
              ...(key === 'style' ? { hat: 'none' } : {}),
              [key]: v,
              ...(key === 'hat' && v !== 'none' && !a.hatColor ? { hatColor: HATC[0] } : {}),
            },
            part
          )
        ) /* hair tiles without the hat, so the style shows */
        b.appendChild(el('span', '', LABEL[v] || STYLE_LABEL[v] || v))
        b.onclick = () => {
          a[key] = v
          if (key === 'hat' && v !== 'none' && !a.hatColor) a.hatColor = HATC[0]
          render()
        }
        g.appendChild(b)
      })
      if (!g.querySelector('.on')) g.firstChild.tabIndex = 0
      g.addEventListener('keydown', e => {
        const items = [...g.children],
          i = items.indexOf(document.activeElement)
        if (i < 0) return
        const cols = Math.max(1, items.filter(n => n.offsetTop === items[0].offsetTop).length)
        const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key]
        if (!step) return
        e.preventDefault()
        const n = items[Math.max(0, Math.min(items.length - 1, i + step))]
        n.focus()
      })
      sec.appendChild(g)
      return g
    }
    const swatches = (sec, key, vals, label, dflt) => {
      const r = el('div', 'ave-row')
      r.appendChild(el('span', 'ave-row-l', label))
      const box = el('div', 'ave-sws')
      box.setAttribute('role', 'radiogroup')
      box.setAttribute('aria-label', label)
      const cur = (a[key] || dflt || '').toLowerCase()
      vals.forEach(v => {
        const b = el('button', 'ave-sw' + (cur === v.toLowerCase() ? ' on' : ''))
        b.type = 'button'
        b.style.setProperty('--c', v)
        b.setAttribute('role', 'radio')
        b.setAttribute('aria-checked', String(cur === v.toLowerCase()))
        b.setAttribute('aria-label', `${label} ${v}`)
        b.onclick = () => {
          a[key] = v
          render()
        }
        box.appendChild(b)
      })
      const own = !vals.some(v => v.toLowerCase() === cur) && cur
      const cl = el('label', 'ave-sw ave-custom' + (own ? ' on' : ''))
      if (own) cl.style.setProperty('--c', cur)
      const ci = el('input')
      ci.type = 'color'
      ci.value = /^#[0-9a-f]{6}$/i.test(cur) ? cur : '#888888'
      ci.setAttribute('aria-label', `${label}: custom colour`)
      ci.oninput = () => {
        a[key] = ci.value
        cl.style.setProperty('--c', ci.value)
        cl.classList.add('on')
        box.querySelectorAll('.ave-sw').forEach(n => n !== cl && n.classList.remove('on'))
        refreshTiles()
      }
      ci.onchange = () => render()
      cl.appendChild(ci)
      box.appendChild(cl)
      r.appendChild(box)
      sec.appendChild(r)
      return r
    }
    let refreshTiles = () => {}
    const panels = {
      body() {
        const s = section('Body type')
        const g = grid(s, 'body', BODY, 'Body type', 'full')
        g.classList.add(
          'ave-grid-lg'
        ) /* neutral until picked: the primary button waits instead of a red warning */
        swatches(section(), 'skin', SKIN, 'Skin tone', SKIN[1])
      },
      hair() {
        grid(section('Hairstyle'), 'style', STYLES, 'Hairstyle', 'head')
        swatches(section(), 'hair', HAIR, 'Hair colour', HAIR[1])
      },
      hat() {
        grid(section('Headwear'), 'hat', HATS, 'Headwear', 'head', 'none')
        if (a.hat && a.hat !== 'none') swatches(section(), 'hatColor', HATC, 'Hat colour', HATC[0])
      },
      outfit() {
        grid(section('Top'), 'top', TOPS, 'Top', 'torso', 'tee')
        const s = section()
        swatches(s, 'shirt', SHIRT, 'Top colour', SHIRT[0])
        swatches(s, 'pants', PANTS, 'Trousers', PANTS[0])
      },
      colours() {
        const s = section('Colours')
        swatches(s, 'skin', SKIN, 'Skin', SKIN[1])
        swatches(s, 'hair', HAIR, 'Hair', HAIR[1])
        swatches(s, 'shirt', SHIRT, 'Top', SHIRT[0])
        swatches(s, 'pants', PANTS, 'Trousers', PANTS[0])
        if (a.hat && a.hat !== 'none') swatches(s, 'hatColor', HATC, 'Hat', HATC[0])
      },
    }
    function render(anim) {
      gated.forEach(b => {
        b.disabled = !a.body
      })
      const keep = body.scrollTop,
        focusV =
          document.activeElement && body.contains(document.activeElement)
            ? [
                document.activeElement.closest('[role=radiogroup]')?.getAttribute('aria-label'),
                document.activeElement.dataset.v,
              ]
            : null
      park()
      body.innerHTML = ''
      const extra = tabs.find(x => x.id === tab && x.el)
      if (extra) {
        body.appendChild(extra.el)
        extra.el.hidden = false
      } else panels[tab]()
      refreshTiles = () => {
        if (!extra && tab !== 'colours') {
          const k = body.scrollTop
          body.innerHTML = ''
          panels[tab]()
          body.scrollTop = k
        }
      }
      if (anim) {
        body.classList.remove('in')
        void body.offsetWidth
        body.classList.add('in')
      } else body.scrollTop = keep
      if (focusV && focusV[0]) {
        const g = body.querySelector(`[aria-label="${focusV[0]}"]`)
        const n =
          g && (focusV[1] ? g.querySelector(`[data-v="${focusV[1]}"]`) : g.querySelector('.on'))
        if (n) n.focus()
      }
    }
    function show(id) {
      tab = id
      bar.querySelectorAll('.ave-tab').forEach(b => {
        const on = b.dataset.tab === id
        b.classList.toggle('on', on)
        b.setAttribute('aria-selected', String(on))
        b.tabIndex = on ? 0 : -1
      })
      body.scrollTop = 0
      render(true)
    }
    show('body')
    return {
      name: () => nameIn.value.trim(),
      nameInput: nameIn,
      tab: show,
      needBody() {
        show('body')
        const g = body.querySelector('.ave-grid')
        if (g) {
          g.classList.add('shake')
          setTimeout(() => g.classList.remove('shake'), 450)
          const f = g.querySelector('button')
          if (f) f.focus()
        }
      },
    }
  }
  /* kept for callers of the old API */
  const customizer = (el, a) => editor(el, a, {})
  return {
    draw,
    portrait,
    editor,
    customizer,
    random,
    shade,
    SKIN,
    HAIR,
    SHIRT,
    STYLES,
    HATS,
    TOPS,
  }
})()

const ICON = {
  mic: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M19 11a7 7 0 0 1-14 0M12 18v3"/>',
  micOff:
    '<path d="M3 3l18 18M9 9v3a3 3 0 0 0 5 2.2M15 9.3V6a3 3 0 0 0-5.9-.8M19 11a7 7 0 0 1-1.2 3.9M5 11a7 7 0 0 0 10.5 6M12 18v3"/>',
  cam: '<rect x="2" y="6" width="14" height="12" rx="3"/><path d="M16 10l6-3v10l-6-3z"/>',
  screen:
    '<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4M12 13V8M9.5 10.5L12 8l2.5 2.5"/>',
  shrink: '<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/>',
  camOff:
    '<path d="M3 3l18 18M16 11l6-4v10l-4-2.5M14 6H5a3 3 0 0 0-3 3v7a3 3 0 0 0 3 3h9a3 3 0 0 0 2.7-1.7"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8 14a5 5 0 0 0 8 0M9 9.5h.01M15 9.5h.01"/>',
  hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11m0-6.5a1.5 1.5 0 0 1 3 0V11m0-5a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-7 7h-1a6 6 0 0 1-5-2.7L4 14.5a1.6 1.6 0 0 1 2.6-1.8L8 14"/>',
  map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14"/>',
  users:
    '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M21.5 20a6.5 6.5 0 0 0-4-6"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  send: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/>',
  work: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  meeting:
    '<rect x="3" y="9" width="18" height="7" rx="3"/><path d="M6 19v-3M18 19v-3M8 5.5h.01M12 5.5h.01M16 5.5h.01"/>',
  lobby: '<path d="M4 20V10l8-6 8 6v10M9 20v-6h6v6"/>',
  gym: '<path d="M6 7v10M3 9v6M18 7v10M21 9v6M6 12h12"/>',
  pingpong: '<circle cx="9" cy="9" r="6"/><path d="M13.5 13.5 20 20M17 6.5h.01"/>',
  pin: '<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  target:
    '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  sit: '<path d="M8 3h6a2 2 0 0 1 2 2v7H8zM6 12h12v3H6zM8 15v6M16 15v6"/>',
  walk: '<circle cx="13" cy="4.5" r="2"/><path d="m9 21 2-7-2.5-2.5L10 8l3-1 2.5 3.5 3 .5M11 14l4 2v5"/>',
  headphones:
    '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="5" height="7" rx="2"/><rect x="16" y="14" width="5" height="7" rx="2"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  person:
    '<circle cx="12" cy="7" r="3.5"/><path d="M5 21v-1.5A5.5 5.5 0 0 1 10.5 14h3a5.5 5.5 0 0 1 5.5 5.5V21"/>',
  hair: '<path d="M5 13c0-5 3-9 7-9s7 4 7 9v6"/><path d="M5 13v6M8.5 8.5c2 1.5 5 2 8 1.5"/><path d="M9 14a3 3 0 0 0 6 0"/>',
  hat: '<path d="M4 16c0-5 3.6-9 8-9s8 4 8 9"/><path d="M2.5 16h13a5 5 0 0 0 5-0M12 7V5"/>',
  shirt: '<path d="M8 3 3.5 6 5.5 10 8 9v12h8V9l2.5 1 2-4L16 3a4 4 0 0 1-8 0z"/>',
  palette:
    '<path d="M12 3a9 9 0 0 0 0 18c1.4 0 2-1 2-2 0-1.3-1-1.7-1-3a2 2 0 0 1 2-2h2a4 4 0 0 0 4-4c0-4-4-7-9-7z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/>',
  rotate: '<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v5h-5"/>',
  dice: '<rect x="4" y="4" width="16" height="16" rx="4"/><circle cx="9" cy="9" r="1.1" fill="currentColor"/><circle cx="15" cy="15" r="1.1" fill="currentColor"/><circle cx="15" cy="9" r="1.1" fill="currentColor"/><circle cx="9" cy="15" r="1.1" fill="currentColor"/>',
}
/* chrome system v1: toast, menu and top bar icons */
Object.assign(ICON, {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5h.01"/>',
  square: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
  more: '<path d="M5.5 12h.01M12 12h.01M18.5 12h.01" stroke-width="2.8"/>',
  caret: '<path d="M7 10l5 5 5-5"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  unlock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.7-1.5"/>',
  spin: '<path d="M12 3a9 9 0 1 0 9 9" />',
})
const icon = (n, s = 20) =>
  `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON[n] || ''}</svg>`
