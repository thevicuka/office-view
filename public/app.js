;(async function () {
  const $ = id => document.getElementById(id)
  const basePath = document.querySelector('base')?.pathname.replace(/\/$/, '') || '' // set by the server when it lives under e.g. /office
  const appUrl = path => basePath + path
  const toSignIn = () => {
    noReconnect = true
    forgetEntry()
    location.href = appUrl('/login')
  }
  let noReconnect = false
  // Set while this tab is in the office, so a refresh goes straight back in instead of showing the welcome again.
  const entry = {
    get: () => {
      try {
        return sessionStorage.getItem('vo-entered')
      } catch {
        return null
      }
    },
    set: v => {
      try {
        sessionStorage.setItem('vo-entered', v)
      } catch {}
    },
  }
  const forgetEntry = () => {
    try {
      sessionStorage.removeItem('vo-entered')
    } catch {}
  }
  const getJson = async path => {
    const r = await fetch(appUrl(path), { cache: 'no-store' })
    if (r.status === 401) {
      toSignIn()
      throw new Error('signed out')
    }
    return r.json()
  }
  const [map, account] = await Promise.all([getJson('/map.json'), getJson('/api/me')])
  const T = map.tile,
    MW = map.cols * T,
    MH = map.rows * T
  const worldImg = World.build(map)
  const ROOMS = Object.fromEntries(map.rooms.map(r => [r.id, r]))
  const PRESENCE = { available: 'Available', busy: 'Busy', focus: 'Focusing', away: 'Away' }
  const EMOJI = ['👍', '❤️', '😂', '🎉', '👏', '🔥', '😮']
  const setHTML = (el, html) => {
    if (el._h === html) return false
    el._h = html
    el.innerHTML = html
    return true
  }
  const esc = s =>
    String(s).replace(
      /[&<>"]/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]
    )
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
  /* phone meeting view: a phone-sized touch screen (or ?phone=1) gets a meetings list and a call screen instead of the map */
  const PHONE = OfficeDevice.isPhone(OfficeDevice.read())
  if (PHONE) {
    /* Desktop site: ask for a phone-wide page; where the browser ignores that, scale the page to the screen */
    const vp = document.querySelector('meta[name=viewport]')
    if (vp) vp.setAttribute('content', 'width=device-width, initial-scale=1, viewport-fit=cover')
    const fit = () => {
      const k = OfficeDevice.fitScale({ ...OfficeDevice.read(), innerW: window.innerWidth })
      document.documentElement.style.zoom = k > 1 ? String(k) : ''
      document.documentElement.style.setProperty('--zk', String(k))
      /* vw and vh are not scaled by zoom, so the CSS divides by this */ document.body.classList.toggle(
        'phone-wide',
        k > 1
      )
    }
    fit()
    addEventListener('resize', fit)
    setTimeout(fit, 400)
  }
  if (PHONE) document.body.classList.add('phone')
  /* this phone is open alongside a desktop of the same account: the desktop has the avatar, this phone gets alerts */
  let companion = false
  let callMini = false /* phone: the call is shrunk to a small floating tile and the map shows underneath */
  /* phone: who I waved at (id -> when), and who answered, so Go may join them (id -> until) */
  const wavedAt = new Map(),
    goUntil = new Map()
  ICON.leave =
    '<path d="M3 15.5c5-4.7 13-4.7 18 0l-2.2 2.6-3.3-1.6v-2.6a12 12 0 0 0-7 0v2.6l-3.3 1.6z"/>'
  ICON.shrink = '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>'
  ICON.phone = '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18h2"/>'
  ICON.answer =
    '<path d="M21 16.4v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 1.2 3.8 2 2 0 0 1 3.2 1.6h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L7.1 9.5a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>'
  /* a phone is in a call only once it answered or joined (pcall); until then no call includes it */
  const offCall = q => !!(q && q.phone && !q.pcall)

  // ---- icons ---------------------------------------------------------------
  const setIcon = (id, name, size = 20) => {
    $(id).insertAdjacentHTML('afterbegin', icon(name, size))
  }
  document
    .querySelectorAll('.rail-btn[data-panel]')
    .forEach(b =>
      b.insertAdjacentHTML(
        'afterbegin',
        icon(
          { map: 'map', rooms: 'pin', people: 'users', meetings: 'calendar', chat: 'chat' }[
            b.dataset.panel
          ],
          22
        )
      )
    )
  $('btnSignOut').onclick = () => {
    noReconnect = true
    forgetEntry()
    location.href = appUrl('/logout')
  }
  setIcon('btnSettings', 'settings', 22)
  setIcon('zoomIn', 'plus', 16)
  setIcon('zoomFit', 'expand', 16)
  setIcon('zoomCenter', 'target', 16)
  setIcon('btnSit', 'sit', 20)
  setIcon('zoomOut', 'minus', 16)
  setIcon('btnMore', 'more', 16)
  $('roomCaret').innerHTML = icon('caret', 14)
  $('goalsIco').innerHTML = icon('flag', 16)
  setIcon('drawerClose', 'x')
  setIcon('modalClose', 'x')
  $('btnInvite').innerHTML = icon('link', 16) + '<span class="lbl">Share</span>'
  $('btnWave').innerHTML = icon('hand', 20)
  $('btnEmoji').innerHTML = icon('smile', 20)
  $('btnSend').innerHTML = icon('send', 18)
  $('btnAttach').innerHTML = icon('clip', 20)
  ChatX.base = basePath
  $('chatFile').accept = ChatX.accept
  document.querySelectorAll('button[title]').forEach(b => b.setAttribute('aria-label', b.title)) // icon-only buttons get a screen-reader name
  $('world').setAttribute('role', 'img')
  $('world').setAttribute(
    'aria-label',
    'Interactive office map. Use WASD or the arrow keys to walk, E to sit, question mark for help.'
  )
  const helpEl = $('help'),
    toggleHelp = on =>
      helpEl.classList.toggle(
        'hidden',
        on === undefined ? !helpEl.classList.contains('hidden') : !on
      )
  setIcon('helpClose', 'x')
  $('helpClose').onclick = () => toggleHelp(false)
  helpEl.onclick = e => {
    if (e.target === helpEl) toggleHelp(false)
  }
  $('popEmoji').innerHTML = EMOJI.map(e => `<button>${e}</button>`).join('')

  // ---- collision grid ------------------------------------------------------
  // A tile is walkable when someone can stand at its centre (plan floor, clear of furniture); chairs never block, you walk onto them to sit
  const roomAtPx = (x, y) => {
    const r = map.rooms.find(r => r.px.some(([a, b, c, d]) => x >= a && x <= c && y >= b && y <= d))
    return r ? r.id : null
  }
  const blocked = Array.from({ length: map.rows }, (_, ty) =>
    Array.from({ length: map.cols }, (_, tx) => !World.freeAt(map, tx * T + T / 2, ty * T + T / 2))
  )
  const tileRoom = Array.from({ length: map.rows }, (_, ty) =>
    Array.from({ length: map.cols }, (_, tx) => roomAtPx(tx * T + T / 2, ty * T + T / 2))
  )
  let claims = {} // deskId -> { name, owner }: who a moderator gave each desk to
  let deskStyles = {},
    canDecor = false /* how moderators dressed desks; canDecor: I am one of them (the server checks too) */
  const deskObjs = map.objects.filter(o => o.t === 'desk'),
    myFirst = () => ((me() && me().name) || me_name || '').trim().split(/\s+/)[0].toLowerCase()
  Desks.load('')
  Desks.init(map)
  const deskUnder = w => {
    const inX = o => w.x >= o.rect[0] && w.x <= o.rect[0] + o.rect[2],
      withRect = deskObjs.filter(o => o.rect && inX(o))
    return (
      withRect.find(o => w.y >= o.rect[1] - 24 && w.y <= o.rect[1] + o.rect[3] - 24) ||
      withRect.find(o => w.y >= o.rect[1] - 24 && w.y <= o.rect[1] + o.rect[3]) ||
      deskObjs.find(
        o => w.x >= o.x * T && w.x < (o.x + o.w) * T && w.y >= o.y * T && w.y < (o.y + o.h) * T
      )
    )
  } /* the desk top under the pointer first, then a front face (a desk in front hides the front of the one behind it) */
  const deskTitle = id =>
    ({ f1: 'The Office 1 desk', f2: 'The Office 2 desk' })[id] ||
    (claims[id] ? `${esc(claims[id].name)}'s desk` : `Team desk ${id.slice(1)}`)
  function openDeskPanel(id) {
    const el = $('deskPanel')
    if (!canDecor) return
    if (!team.length)
      loadTeam().then(() => {
        if (!el.classList.contains('hidden') && el.dataset.desk === id) openDeskPanel(id)
      })
    /* the Assigned to list is the whole team */ const o = deskObjs.find(q => q.id === id)
    el.dataset.desk = id
    Desks.panel(el, {
      desk: id,
      title: deskTitle(id),
      style: deskStyles[id] || null,
      send: style => send({ t: 'deskstyle', desk: id, style }),
      close: closeDeskPanel,
      people: [
        ...new Map(
          [...team, ...players.values()].map(q => [q.oid, { oid: q.oid, name: q.name }])
        ).values(),
      ].sort((a, b) => a.name.localeCompare(b.name)),
      owner: claims[id] ? claims[id].owner || '-' : null,
      ownerName: claims[id] && claims[id].name,
      assign: oid => send({ t: 'assign', desk: id, oid }),
    })
    el.classList.remove('hidden')
    if (o) {
      const r = o.rect || [o.x * T, o.y * T, o.w * T, o.h * T]
      cam.x = r[0] + r[2] / 2 + Math.min(180, el.offsetWidth / 2) / cam.z
      cam.y = r[1] + r[3] / 2 - 10
      cam.free = true
    }
  }
  function closeDeskPanel() {
    const el = $('deskPanel')
    if (el) {
      el.classList.add('hidden')
      el.dataset.desk = ''
    }
  }
  $('deskPanel').addEventListener('keydown', e => {
    if (e.key === 'Escape') closeDeskPanel()
    e.stopPropagation()
  })
  const deskOfPlayer = p =>
    deskObjs.find(o => Math.floor(p.x / T) === o.seat[0] && Math.floor(p.y / T) === o.seat[1]) // desk whose chair I'm on
  let isOwnerP = false // an Office owner (OFFICE_OWNERS): may delete anyone's meeting
  let locks = {} // roomId -> { owner, allowed:[ids] }
  const modsOnly = rid =>
    !!(
      rid &&
      ROOMS[rid] &&
      ROOMS[rid].moderators &&
      !canMute
    ) /* the Brainstorm room: moderators only (the server checks too) */
  const lockedFor = rid =>
    modsOnly(rid) || !!(rid && locks[rid] && !locks[rid].allowed.includes(myId))
  const doorShut = rid => !!locks[rid] || modsOnly(rid) /* drawn as a closed door with a padlock */
  /* a locked room stops you at its door: you walk up to it and nothing pops up, except the one-line note on the moderators' room */
  const lockedToast = rid => {
    if (modsOnly(rid))
      toast(`<b>${esc(ROOMS[rid].name)}</b> is for moderators only`, ROOMS[rid].accent, 4000)
    const d = ROOMS[rid] && ROOMS[rid].doors && ROOMS[rid].doors[0]
    if (!d) return
    const above =
      ROOMS[rid].y * T + (ROOMS[rid].h * T) / 2 <
      d[1] /* top-row rooms open onto the corridor below their door */
    const fx = Math.floor((d[0] + d[2]) / 2 / T),
      fy = Math.floor((above ? d[3] + 22 : d[1] - 26) / T)
    if (!lockedFor(tileRoom[fy] && tileRoom[fy][fx])) walkTo(fx, fy)
  }
  const isBlocked = (tx, ty) =>
    tx < 0 ||
    ty < 0 ||
    tx >= map.cols ||
    ty >= map.rows ||
    blocked[ty][tx] ||
    lockedFor(tileRoom[ty][tx])
  const roomIdAt = roomAtPx // exact plan bounds, so the corridor and each room meet at the wall
  const hitsWall = (x, y) =>
    !World.freeAt(map, x, y) ||
    [
      [-9, -2],
      [9, -2],
      [-9, 15],
      [9, 15],
    ].some(([dx, dy]) => lockedFor(tileRoom[Math.floor((y + dy) / T)]?.[Math.floor((x + dx) / T)])) // the plan's walls and furniture, and locked rooms

  function nearestFree(tx, ty, occ) {
    for (let rad = 0; rad < 8; rad++)
      for (let dy = -rad; dy <= rad; dy++)
        for (let dx = -rad; dx <= rad; dx++)
          if (
            Math.max(Math.abs(dx), Math.abs(dy)) === rad &&
            !isBlocked(tx + dx, ty + dy) &&
            !(occ && occ.has((ty + dy) * map.cols + tx + dx))
          )
            return [tx + dx, ty + dy]
    return null
  }
  // A step between two tile centres is only allowed when the whole move is clear (thin walls and booth panels can sit between centres)
  const stepFree = (ax, ay, bx, by) => {
    for (let k = 1; k <= 4; k++)
      if (!World.freeAt(map, ax + ((bx - ax) * k) / 4, ay + ((by - ay) * k) / 4)) return false
    return true
  }
  const tc = t => t * T + T / 2,
    canR = blocked.map((row, ty) =>
      row.map(
        (b, tx) =>
          !b &&
          tx + 1 < map.cols &&
          !blocked[ty][tx + 1] &&
          stepFree(tc(tx), tc(ty), tc(tx + 1), tc(ty))
      )
    )
  const canD = blocked.map((row, ty) =>
    row.map(
      (b, tx) =>
        !b &&
        ty + 1 < map.rows &&
        !blocked[ty + 1][tx] &&
        stepFree(tc(tx), tc(ty), tc(tx), tc(ty + 1))
    )
  )
  const canStep = (x, y, nx, ny) =>
    nx > x ? canR[y][x] : nx < x ? canR[ny][nx] : ny > y ? canD[y][x] : canD[ny][nx]
  function findPath(from, to, occ) {
    // BFS, 4-neighbour; occ = tiles other people stand on, which we route around
    to = nearestFree(to[0], to[1], occ)
    if (!to) return []
    {
      const p = me()
      if (p && Math.floor(p.x / T) === from[0] && Math.floor(p.y / T) === from[1]) {
        // start from a tile you can really step onto from where you stand (next to a wall, your own tile may be on the other side)
        let best = null,
          bd = Infinity
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const x = from[0] + dx,
              y = from[1] + dy
            if (isBlocked(x, y) || !stepFree(p.x, p.y, tc(x), tc(y))) continue
            const d = Math.hypot(tc(x) - p.x, tc(y) - p.y)
            if (d < bd) {
              bd = d
              best = [x, y]
            }
          }
        if (best && (best[0] !== from[0] || best[1] !== from[1])) {
          const rest = findPath(best, [to[0], to[1]], occ)
          return rest.length || (best[0] === to[0] && best[1] === to[1])
            ? [{ x: tc(best[0]), y: tc(best[1]) }, ...rest]
            : []
        }
      }
    }
    const key = (x, y) => y * map.cols + x,
      prev = new Map([[key(...from), null]]),
      q = [from]
    for (let i = 0; i < q.length; i++) {
      const [x, y] = q[i]
      if (x === to[0] && y === to[1]) break
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = x + dx,
          ny = y + dy
        if (
          isBlocked(nx, ny) ||
          (isBlocked(x, y) && !(x === from[0] && y === from[1])) ||
          (!isBlocked(x, y) && !canStep(x, y, nx, ny)) ||
          (occ && occ.has(key(nx, ny))) ||
          prev.has(key(nx, ny))
        )
          continue
        prev.set(key(nx, ny), [x, y])
        q.push([nx, ny])
      }
    }
    if (!prev.has(key(...to))) return []
    const out = []
    let cur = to
    while (cur) {
      out.unshift(cur)
      cur = prev.get(key(...cur))
    }
    return out.slice(1).map(([x, y]) => ({ x: x * T + T / 2, y: y * T + T / 2 }))
  }

  // ---- state ---------------------------------------------------------------
  const players = new Map()
  let myId = null,
    ws,
    path = [],
    myRoom = null
  const keys = {},
    fx = [],
    ripples = []
  const store = {
    get: (k, d) => {
      try {
        return JSON.parse(localStorage.getItem(k)) ?? d
      } catch {
        return d
      }
    },
    set: (k, v) => {
      try {
        localStorage.setItem(k, JSON.stringify(v))
      } catch {}
    },
  }
  const testAs = new URLSearchParams(location.search).get('as') // ?as=anna: separate identity when the server runs in TEST_MODE
  let me_avatar = (!testAs && account.avatar) || store.get('vo-avatar', null) || AV.random(),
    me_name = testAs || account.name || ''
  const me = () => players.get(myId)
  const portrait = p => AV.portrait(p.avatar || {}, 64)

  function upsert(p) {
    const old = players.get(p.id)
    const o = Object.assign(old || { rx: p.x, ry: p.y, dir: 'd', step: 0, bubble: null }, p)
    players.set(p.id, o)
    return o
  }

  // ---- join flow -----------------------------------------------------------
  const joinEd = AV.editor($('joinAvatar'), me_avatar, {
    title: 'Pick your look',
    name: new URLSearchParams(location.search).get('name') || me_name,
    requireBody: true,
    actions: [{ label: 'Enter the office', primary: true, submit: true }],
  })
  joinEd.nameInput.required = true
  const enter = () => {
    entry.set(account.login)
    $('join').classList.add('hidden')
    $('app').classList.remove('hidden')
    resize()
    connect()
  }
  let firstVisit = !account.avatar // the look is picked once, then saved with the account
  const welcomeBack = () => {
    const now = new Date(),
      h = now.getHours(),
      part = h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'
    const lines = [
      "You're going to achieve a lot today.",
      "Let's make today count.",
      'Good to see you. Your desk is ready.',
      'One good thing at a time. You got this.',
      'The team is better with you here.',
    ]
    $('backTitle').textContent = `Welcome back, ${me_name.split(' ')[0]}`
    $('backLine').textContent =
      `Good ${part}. ${lines[Math.floor((now - now.getTimezoneOffset() * 60000) / 864e5) % lines.length]}` // one line a day
    $('backFace').src = AV.portrait(me_avatar, 240)
    $('backForm').onsubmit = e => {
      e.preventDefault()
      enter()
    }
    $('join').classList.remove('hidden')
    $('backForm').classList.remove('hidden')
    $('backForm').querySelector('button').focus()
  }
  $('joinForm').onsubmit = e => {
    e.preventDefault()
    me_name = joinEd.name()
    if (!me_name) {
      joinEd.nameInput.focus()
      return
    }
    if (!me_avatar.body) {
      joinEd.needBody()
      return
    } /* body type is picked once, here; later only in Profile */
    store.set('vo-avatar', me_avatar)
    enter()
  }

  const myToken = (() => {
    if (testAs) return 'test-' + testAs.slice(0, 20)
    let t = store.get('vo-token', null)
    if (!t) {
      t = crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()
      store.set('vo-token', t)
    }
    return t
  })()
  let offline = false,
    retry = 0,
    myOid = null,
    welcomed = false
  const isMine = c =>
    !!c && (c.owner ? c.owner === myOid : String(c.name).toLowerCase() === myFirst())
  /* Silent resume. A dropped line (wifi blip, sleep, VPN, Wi-Fi to mobile data, a server restart) reconnects quietly and asks for
     the same person back (`resume`: my id, kept per tab so a reload resumes too): same place, same room, calls carry on.
     The server holds a dropped person 45 s. "Reconnecting…" shows only when the line has been gone over 5 s. */
  const rid = {
    get: () => {
      try {
        return Number(sessionStorage.getItem('vo-rid')) || 0
      } catch {
        return 0
      }
    },
    set: v => {
      try {
        sessionStorage.setItem('vo-rid', String(v))
      } catch {}
    },
  }
  let askedId = 0,
    bootId = 0,
    downSince = 0,
    banner = 0,
    redial = 0
  const outbox =
    [] /* call signals sent while the line was down: delivered once the same session is back */
  function connect() {
    clearTimeout(redial)
    redial = 0
    if (ws && ws.readyState <= 1) return
    const sock = (ws = new WebSocket(
      (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + appUrl('/')
    ))
    const lobby = ROOMS.hall
    askedId = myId || rid.get()
    sock.onopen = () =>
      sock.send(
        JSON.stringify({
          t: 'join',
          token: myToken,
          name: (me() && me().name) || me_name,
          avatar: me_avatar,
          phone: PHONE || undefined,
          resume: askedId || undefined,
          x: (lobby.spot[0] + (Math.random() - 0.5) * 2) * T + T / 2,
          y: (lobby.spot[1] + (Math.random() - 0.5)) * T + T / 2,
        })
      )
    sock.onmessage = ev => {
      lastMsg = Date.now()
      try {
        onMsg(JSON.parse(ev.data))
      } catch (err) {
        console.error('bad message', err)
      }
    }
    sock.onclose = () => {
      if (ws !== sock) return
      if (noReconnect) return
      lineDown()
    }
  }
  function lineDown() {
    if (!downSince) {
      downSince = Date.now()
      clearTimeout(banner)
      banner = setTimeout(() => {
        if (!downSince) return
        offline = true
        Games.close()
        toast('Reconnecting…', { icon: 'spin', key: 'reconnecting', sticky: true })
        getJson('/api/me').catch(() => {}) /* back to sign-in if the session ended */
      }, 5000)
    }
    /* jittered backoff: about 0.3 s, 0.6, 1.2 … up to 10 s, so a whole office coming back after a restart does not knock at once */
    const wait = Math.round(Math.min(10000, 300 * 2 ** retry) * (0.5 + Math.random() * 0.5))
    retry = Math.min(retry + 1, 8)
    clearTimeout(redial)
    redial = setTimeout(connect, navigator.onLine === false ? Math.max(wait, 2000) : wait)
  }
  /* a connection can die without the browser noticing (wifi blip, laptop sleep): the server says "hb" every 15 s, so 35 s of silence means reconnect now instead of a frozen Office until someone refreshes */
  let lastMsg = Date.now()
  const staleCheck = ms => {
    if (!ws || ws.readyState !== 1 || Date.now() - lastMsg < ms) return
    const dead = ws
    dead.onclose = null
    dead.onmessage = null
    try {
      dead.close(4000)
    } catch {}
    if (!noReconnect) lineDown()
  } /* 4000: the server holds me for the resume; detach first so the dead socket's late close event cannot reconnect twice */
  const comeBack = ms => {
    if (noReconnect || (!myId && !askedId)) return
    if (!ws || ws.readyState > 1) {
      retry = 0
      connect()
    } else staleCheck(ms)
  } /* reconnect now, not at the next backoff step */
  setInterval(() => staleCheck(35000), 5000)
  window.addEventListener('online', () =>
    comeBack(0)
  ) /* the network came back or changed: start over at once */
  if (navigator.connection && navigator.connection.addEventListener)
    navigator.connection.addEventListener('change', () =>
      comeBack(4000)
    ) /* Wi-Fi to mobile data, VPN up or down (Chrome) */
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) comeBack(20000)
  }) /* back from sleep or another tab */
  addEventListener('pageshow', e => {
    if (e.persisted) comeBack(0)
  }) /* a phone browser restored the page from memory */
  document.addEventListener('resume', () => comeBack(20000)) /* Chrome unfroze a background tab */
  const send = m => {
    if (PHONE && m.t === 'move') return
    /* a phone has no map: the server places it, and a move only came back as a snap that stood it up */ if (
      ws &&
      ws.readyState === 1
    )
      return ws.send(JSON.stringify(m))
    if (m.t === 'signal' && outbox.length < 100) outbox.push(m)
  }
  Games.init({
    send,
    objects: map.objects,
    tile: T,
    myId: () => myId,
    me: () => me(),
    toast: t => toast(t, '#ffb35c'),
    onPanel: back => stripTo(back),
    toggleMic: () => toggleMedia('audio'),
  })
  Meetings.init({
    isOwner: () => isOwnerP,
    send,
    store,
    rooms: ROOMS,
    phone: PHONE,
    toast: (h, c, ms) => toast(h, c, ms),
    alertUser: (...a) => alertUser(...a),
    me: () => me(),
    myOid: () => myOid,
    online: oid => [...players.values()].find(q => q.oid === oid),
    inRoom: rid => myRoom === rid,
    roomOids: rid => [...players.values()].filter(q => roomIdAt(q.x, q.y) === rid).map(q => q.oid),
    panel: () => panel,
    setPanel: n => setPanel(n),
    callPeers: () => myMeeting().filter(q => q.id !== myId),
    resetCalls: () => tries.clear(),
    camOn: () => !!media.video,
    camOff: () => media.video && toggleMedia('video'),
    walkToMeeting,
    stopWalk: () => {
      path = []
      pathGoal = null
      pendingSit = null
      following = null
    },
    onSeated: m => {
      const p = me()
      if (!p) return
      Games.close()
      p.x = p.rx = m.x
      p.y = p.ry = m.y
      p.sit = m.sit
      path = []
      pathGoal = null
      pendingSit = null
      following = null
      cam.free = false
      const rid = roomIdAt(p.x, p.y)
      if (rid !== myRoom) enterRoom(rid)
      else {
        ui()
        syncPeers()
      }
    } /* a hidden tab's frame loop is paused: switch room and calls now, not on focus */,
    refreshCard: () => {
      const el = $('pcard')
      if (!el.classList.contains('hidden') && el.dataset.id) {
        const q = players.get(+el.dataset.id)
        if (q) showCard(q, true)
      }
    },
  })

  // ---- weekly goals (shared, persisted by the server) ----
  let goals = []
  $('goalsTitle').textContent = new Date().toLocaleDateString('en-US', {
    month: 'long',
  }) /* the pill reads "December 3/8" with a ring, never the full sentence */
  let canMute = false // moderators see a Mute action on other people in their call (the server checks it too)
  let isAdmin = false // only admins can edit the monthly goals; everyone else reads them
  function setGoals(list, push) {
    goals = list
    $('goalForm').style.display = isAdmin ? '' : 'none'
    $('goalsList').innerHTML = goals.length
      ? goals
          .map(
            (g, i) =>
              `<li class="${g.done ? 'done' : ''}"><input type="checkbox" data-i="${i}" ${g.done ? 'checked' : ''} ${isAdmin ? '' : 'disabled'}><span>${esc(g.text)}</span>${isAdmin ? `<button data-del="${i}" title="Remove">✕</button>` : ''}</li>`
          )
          .join('')
      : '<li class="empty-goal">No goals set for this month yet.</li>'
    {
      const done = goals.filter(g => g.done).length,
        n = goals.length
      $('goalsCount').textContent = n ? `${done}/${n}` : ''
      $('goalsCount').classList.toggle('hidden', !n)
      $('goalsRing').classList.toggle('hidden', !n)
      $('goalsIco').classList.toggle('hidden', !!n)
      /* no goals: a flag, not an empty ring that reads as loading */ $('goalsArc').setAttribute(
        'stroke-dasharray',
        `${n ? ((done / n) * 37.7).toFixed(1) : 0} 37.7`
      )
      $('goalsToggle').setAttribute(
        'aria-label',
        `${$('goalsTitle').textContent} goals, ${done} of ${n} done`
      )
    }
    if (push && isAdmin) send({ t: 'goals', goals })
  }

  const setGoalsOpen = on => {
    $('goalsBody').classList.toggle('hidden', !on)
    $('goalsToggle').setAttribute('aria-expanded', String(on))
  }
  $('goalsToggle').onclick = e => {
    e.stopPropagation()
    closeMenu(false)
    setGoalsOpen($('goalsBody').classList.contains('hidden'))
  }
  $('goalsBody').addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      setGoalsOpen(false)
      $('goalsToggle').focus()
    }
  })
  document.addEventListener('click', e => {
    if (!e.target.closest('.goalswrap')) setGoalsOpen(false)
  })
  $('goalsList').onclick = e => {
    const i = e.target.dataset.i,
      d = e.target.dataset.del
    if (i !== undefined)
      setGoals(
        goals.map((g, k) => (k == i ? { ...g, done: e.target.checked } : g)),
        true
      )
    else if (d !== undefined)
      setGoals(
        goals.filter((_, k) => k != d),
        true
      )
  }
  $('goalInput').addEventListener('keydown', e => e.stopPropagation())
  $('goalForm').onsubmit = e => {
    e.preventDefault()
    const t = $('goalInput').value.trim()
    if (t) {
      setGoals([...goals, { text: t, done: false }], true)
      $('goalInput').value = ''
    }
  }

  /* no first-visit coach mark: press ? for the controls */
  $('roomsPane').onkeydown = $('peoplePane').onkeydown = e => {
    if (e.key === 'Enter' && e.target.getAttribute('role') === 'button') e.target.click()
  }
  $('peopleFilter').addEventListener('keydown', e => e.stopPropagation())
  $('peopleFilter').oninput = () => renderPeople()
  let lastInput = Date.now(),
    autoAway = false // auto-away after an hour without touching the office: people leave it open beside their work, and a closed laptop disconnects by itself
  let actSent = 0 /* tells the server you are using the Office (at most once a minute, only with the tab in front), for the admin Activity page */
  const touchInput = () => {
    lastInput = Date.now()
    if (!document.hidden && (lastInput - actSent > 60000 || $('stillHere'))) {
      actSent = lastInput
      send({ t: 'act' })
    }
    if (autoAway) {
      autoAway = false
      send({ t: 'profile', presence: 'available' })
    }
  }
  ;['keydown', 'pointerdown', 'pointermove'].forEach(ev =>
    addEventListener(ev, touchInput, { passive: true })
  )
  /* "Still in the office?": the server asks a phone that has been idle (OFFICE_PHONE_IDLE_MS) and walks it out if nobody
     answers. A call, or sound playing on this phone, counts as being here, so it is never asked mid-call. */
  const stillHere = ms => {
    if ($('stillHere')) return
    const mins = Math.max(1, Math.round(ms / 60000))
    document.body.insertAdjacentHTML(
      'beforeend',
      `<div id="stillHere" role="alertdialog" aria-label="Still in the office?"><div class="modal-card"><h3>Still in the office?</h3><p>You'll leave the Office in ${mins} minute${mins === 1 ? '' : 's'} unless you tap.</p><button class="primary" id="btnStillHere">Yes, I'm here</button></div></div>`
    )
    $('btnStillHere').onclick = () => {
      actSent = Date.now()
      send({ t: 'act' })
      $('stillHere')?.remove()
    }
    ping()
    try {
      navigator.vibrate?.([120, 80, 120])
    } catch {}
  }
  let idledOut = false
  const idleOut = () => {
    idledOut = true
    noReconnect = true
    $('stillHere')?.remove()
    ;[...pcs.keys()].forEach(id => closePeer(id, false))
    dropMedia()
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div id="kicked" role="alertdialog" aria-label="You left the Office"><div class="modal-card"><h3>You left the Office</h3><p>This phone was idle, so you stepped out. Open the Office again to come back.</p><button class="primary" onclick="location.reload()">Back to the office</button></div></div>'
    )
  }
  addEventListener('visibilitychange', () => {
    if (idledOut && !document.hidden) location.reload() // opening the Office again puts them straight back
  })
  if (PHONE)
    setInterval(() => {
      if (document.hidden && !phoneInCall()) return
      const sound =
        phoneInCall() ||
        [...document.querySelectorAll('audio,video')].some(
          e => !e.paused && !e.muted && e.srcObject
        )
      if (sound && Date.now() - actSent > 60000) {
        actSent = Date.now()
        send({ t: 'act' })
      }
    }, 30000)
  setInterval(() => {
    const p = me()
    if (p && p.presence === 'available' && Date.now() - lastInput > 3600000) {
      autoAway = true
      send({ t: 'profile', presence: 'away' })
    }
  }, 20000)
  // ---- desktop alerts: the office usually sits minimised or beside other windows ----
  const canAlert = 'Notification' in window,
    baseTitle = document.title
  let missed = 0
  /* a short two-tone chime (high then low, like a doorbell), made on the fly (no sound file), loud enough to hear over other apps; the switch in Settings turns it off, saved per person on this browser */
  const soundKey = () => 'vo-alert-sound:' + (account.login || ''),
    soundOn = () => store.get(soundKey(), true) !== false
  let pingCtx = null
  const audio = () => {
    try {
      pingCtx = pingCtx || new (window.AudioContext || window.webkitAudioContext)()
      if (pingCtx.state === 'suspended') pingCtx.resume()
    } catch {}
    return pingCtx
  }
  addEventListener('pointerdown', audio, { once: true })
  addEventListener('keydown', audio, {
    once: true,
  }) /* browsers only start sound after a first click or key */
  let pingOut = null
  const chimeOut = c => {
    if (!pingOut) {
      const k = c.createDynamicsCompressor()
      k.threshold.value = -6
      k.knee.value = 6
      k.ratio.value = 12
      k.attack.value = 0.002
      k.release.value = 0.15
      k.connect(c.destination)
      pingOut = k
    }
    return pingOut
  } /* a limiter so the chime sits near full volume without clipping */
  const chimeNote = (c, out, freq, at, len, peak) => {
    const g = c.createGain()
    g.gain.setValueAtTime(0, at)
    g.gain.linearRampToValueAtTime(peak, at + 0.008)
    g.gain.exponentialRampToValueAtTime(0.0001, at + len)
    g.connect(out)
    ;[
      [1, 'sine', 1],
      [2, 'sine', 0.28],
      [3, 'triangle', 0.1],
    ].forEach(([m, type, lvl]) => {
      const o = c.createOscillator(),
        og = c.createGain()
      o.type = type
      o.frequency.setValueAtTime(freq * m, at)
      og.gain.value = lvl
      o.connect(og)
      og.connect(g)
      o.start(at)
      o.stop(at + len + 0.02)
    })
  } /* a bell-ish tone: the note plus two quiet overtones, so it cuts through without a harsh edge */
  const ping = () => {
    if (!soundOn()) return
    const c = audio()
    if (!c || c.state !== 'running') return
    const t = c.currentTime + 0.01,
      out = chimeOut(c)
    chimeNote(c, out, 1318.5, t, 0.32, 0.62)
    chimeNote(c, out, 987.8, t + 0.16, 0.5, 0.7)
  } /* E6 then B5: two clear notes, about half a second in all */
  const alertUser = (title, body, tag) => {
    const focused = document.hasFocus()
    if (!focused || tag !== 'chat') ping()
    /* a focused tab still pings for things aimed at me (wave, knock, come over, meetings); room chat only when away */ if (
      focused
    )
      return
    missed++
    document.title = `(${missed}) ${baseTitle}`
    if (canAlert && Notification.permission === 'granted') {
      const n = new Notification(title, { body, tag, icon: appUrl('/signin/logo.svg') })
      n.onclick = () => {
        window.focus()
        n.close()
      }
    }
  }
  addEventListener('focus', () => {
    missed = 0
    document.title = baseTitle
  })
  let pushOn = true
  const syncPhoneAlerts = () => {
    const l = $('profPhoneAlerts')
    if (l) l.classList.toggle('hidden', pushOn || PHONE)
  } /* no device has alerts on: say how to get the ring on the phone */
  let slackWaves = { on: true, available: false }
  const syncSlackWaves = () => {
    const l = $('profSlackWrap')
    if (!l) return
    l.classList.toggle('hidden', !slackWaves.available)
    $('profSlack').checked = slackWaves.on
  }
  $('profSlack').onchange = e => send({ t: 'slackwaves', on: e.target.checked })
  const askAlerts = async () => {
    const ok = canAlert && (await Notification.requestPermission()) === 'granted'
    syncAlertBtn()
    toast(
      ok ? 'Desktop alerts are on' : 'Alerts are blocked in this browser',
      ok ? '#3ddc97' : '#ffb35c'
    )
  }
  const syncAlertBtn = () => {
    $('btnAlerts').classList.toggle('hidden', !canAlert)
    const on = canAlert && Notification.permission === 'granted'
    $('btnAlerts').disabled = on
    $('btnAlerts').textContent = on ? 'Desktop alerts are on' : 'Turn on desktop alerts'
  }
  $('btnAlerts').onclick = askAlerts
  $('profSound').onchange = e => {
    store.set(soundKey(), e.target.checked)
    if (e.target.checked) {
      audio()
      ping()
    }
  }
  /* alerts are on for everyone: the chime defaults to on, and the browser's own permission prompt comes on the first click (again once a day while undecided; never once blocked) */
  const reportAlerts = () => {
    if (!myOid) return
    let tz
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    } catch {}
    fetch(appUrl('/api/push/state'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        oid: myOid,
        perm: canAlert ? Notification.permission : undefined,
        tz,
      }),
    }).catch(() => {})
  } /* also tells the server this browser's time zone, for meeting emails */
  const askOnClick = () => {
    if (!canAlert || Notification.permission !== 'default') return
    if (Date.now() - store.get('vo-notif-asked-at', 0) < 864e5) return
    store.set('vo-notif-asked-at', Date.now())
    Notification.requestPermission()
      .then(perm => {
        syncAlertBtn()
        reportAlerts()
        if (perm === 'granted') setupAlerts()
      })
      .catch(() => {})
  }
  addEventListener('click', askOnClick, { once: true })

  /* The same session back. Same boot: the server kept everything, so update who is here and carry on (people missing from the
     list left while I was away). After a restart everyone reconnects one by one: people not back yet keep their call for 20 s. */
  const gone = new Map() /* id -> when to let go of someone not back yet after a restart */
  function resumed(m, restarted) {
    const here = new Set(m.players.map(q => q.id))
    const self = me(),
      inCall = PHONE && self && self.pcall
    m.players.forEach(q => {
      if (q.id !== myId) {
        gone.delete(q.id)
        upsert(q)
      } else if (self) {
        const { x, y, ...rest } = q
        upsert(rest)
      } else upsert(q)
    })
    ;[...players.keys()].forEach(id => {
      if (here.has(id) || id === myId) return
      if (restarted) {
        if (!gone.has(id)) gone.set(id, Date.now() + 20000)
      } else {
        players.delete(id)
        closePeer(id, false)
      }
    })
    isAdmin = !!m.admin
    canMute = !!m.mute
    deskStyles = m.deskStyles || {}
    canDecor = !!m.decor
    pushOn = !!m.pushOn
    syncPhoneAlerts()
    locks = m.locks || {}
    claims = m.claims || {}
    setGoals(m.goals || [], false)
    const p = me()
    if (p)
      send({
        t: 'move',
        x: p.x,
        y: p.y,
      }) /* where I walked while the line was down (the server snaps me back if that is not allowed) */
    if (media.audio || media.video || media.screen)
      send({
        t: 'profile',
        mic: !!media.audio,
        cam: !!media.video,
        scr: !!media.screen,
      }) /* a restarted server forgot them */
    if (document.hidden) send({ t: 'vis', hidden: true })
    if (inCall) {
      const q = m.players.find(x => x.id === myId)
      if (q && !q.pcall) {
        me().pcall = true
        send({ t: 'profile', pcall: true })
      }
    } /* a restarted server forgot this phone was in the call */
    outbox.splice(0).forEach(x => send(x))
    pcs.forEach((peer, id) => {
      if (['disconnected', 'failed'].includes(peer.pc.connectionState)) iceRestart(id)
    }) /* media that did not survive (a new network): repair now */
    ui()
  }
  setInterval(() => {
    const t = Date.now()
    gone.forEach((until, id) => {
      if (t < until) return
      gone.delete(id)
      if (!players.has(id)) return
      players.delete(id)
      closePeer(id, false)
      ui()
    })
  }, 2000)
  function onMsg(m) {
    if (document.hidden && ['joined', 'move', 'profile', 'seated'].includes(m.t))
      setTimeout(syncPeers) // background tabs get slow timers; this starts a call the moment someone walks up
    if (Meetings.onMsg(m)) return
    if (m.t === 'welcome') {
      const same = !!askedId && m.id === askedId && !m.companion,
        restarted = !!bootId && m.boot !== bootId
      bootId = m.boot || 0
      rid.set(m.id)
      clearTimeout(banner)
      downSince = 0
      retry = 0
      if (offline) {
        offline = false
        dropToast('reconnecting')
        toast('Back online', '#3ddc97')
      }
      if (same && myId) {
        if (m.sfu) sfuCfg = m.sfu
        resumed(m, restarted)
        return
      } /* the same session: nothing to tear down, nobody rejoins */
      outbox.length = 0
      send({
        t: 'profile',
        mic: !!media.audio,
        cam: !!media.video,
        scr: !!media.screen,
      }) /* the server forgot them (and a running screen share), or this is a reloaded or new page whose mic is off now (a new tab within the 45 s grace resumed a mic that was on, which also held a game talk slot) */
      if (same && !myId)
        m.players.forEach(q => {
          if (q.id !== m.id) send({ t: 'signal', to: q.id, data: { bye: true } })
        }) /* a reloaded page: calls to the old page start fresh at once */
      if (Recorder.active()) Recorder.stop()
      players.clear()
      sfuLeave()
      ;[...pcs.keys()].forEach(id => closePeer(id, false))
      sfuCfg = m.sfu || { on: false, min: 0 }
      myId = m.id
      myOid = m.oid
      isAdmin = !!m.admin
      $('lnkActivity').classList.toggle('hidden', !m.owner)
      isOwnerP = !!m.owner
      canMute = !!m.mute
      deskStyles = m.deskStyles || {}
      canDecor = !!m.decor
      companion = !!m.companion
      if (!canDecor) closeDeskPanel()
      pushOn = !!m.pushOn
      syncPhoneAlerts()
      if (document.hidden) send({ t: 'vis', hidden: true })
      /* the server forgets the tab state when it restarts */ setGoals(m.goals || [], false)
      locks = m.locks || {}
      claims = m.claims || {}
      m.players.forEach(upsert)
      const p = me()
      if (firstVisit) {
        firstVisit = false
        send({ t: 'profile', name: me_name, avatar: me_avatar })
      }
      if (!welcomed) {
        welcomed = true
        cam.x = p.x
        cam.y = p.y
      }
      if (p && !p.sit && !PHONE) {
        const s = nearestSeat(T * 0.5)
        if (s && !seatTaken(s)) sitAt(s)
      }
      ui()
    } else if (m.t === 'goals') setGoals(m.goals, false)
    else if (m.t === 'signedout') toSignIn()
    else if (m.t === 'replaced' && m.by === 'phone') {
      noReconnect = true
      sfuLeave()
      ;[...pcs.keys()].forEach(id => closePeer(id, false))
      dropMedia()
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="kicked" role="alertdialog" aria-label="Moved to your phone"><div class="modal-card"><h3>Moved to your phone</h3><p>You picked up a call on your phone, so the call and your spot in the office moved there.</p><button class="primary" onclick="location.reload()">Use this computer instead</button></div></div>'
      )
    } else if (m.t === 'companion') {
      companion = true
      stopRing()
      phoneHangup()
      sfuLeave()
      ;[...pcs.keys()].forEach(id => closePeer(id, false))
      toast(
        'The Office is open on your computer, so you are there. Calls, waves and chat still reach this phone.',
        { icon: 'info', ms: 8000 }
      )
      ui()
    } else if (m.t === 'solo') {
      companion = false
      tries.clear()
      if (media.audio || media.video || media.screen)
        send({ t: 'profile', mic: !!media.audio, cam: !!media.video, scr: !!media.screen })
      /* the server cleared my mic and camera when the call moved here: say what is really on */ ui()
    } else if (m.t === 'resync') {
      const pr = pcs.get(m.id)
      if (m.id !== myId && pr && performance.now() - pr.t0 > 1500) {
        tries.delete(m.id)
        closePeer(m.id, false)
      }
    } /* (a connection made in the last 1.5 s is already the new one) */
    /* their call moved to another device: drop the old connection, a fresh one follows within a second */
    else if (m.t === 'cango') {
      if (PHONE) {
        goUntil.set(m.id, Date.now() + 115e3)
        wavedAt.delete(m.id)
        toast(`<b>${esc(firstName(m.name))}</b> waved back. Tap Go to join them.`, {
          tone: 'success',
          icon: 'hand',
          ms: 10000,
        })
        ping()
        ui()
      }
    } else if (m.t === 'ringing') {
      toast(
        `Ringing <b>${esc(firstName(m.name))}</b> on their phone…${m.alerts ? '' : `<div class="t-sub">${esc(firstName(m.name))} hasn't turned on alerts, so they'll only see this if the Office is open on their phone.</div>`}`,
        { icon: 'answer', key: 'ring' + m.id, sticky: true }
      )
    } else if (m.t === 'ringres') {
      dropToast('ring' + m.id)
      toast(
        m.result === 'answered'
          ? `<b>${esc(firstName(m.name))}</b> answered`
          : `No answer from <b>${esc(firstName(m.name))}</b>`,
        { tone: m.result === 'answered' ? 'success' : 'info', icon: 'answer', ms: 6000 }
      )
    } else if (m.t === 'stillhere') {
      if (PHONE) stillHere(m.ms)
    } else if (m.t === 'stillok') {
      $('stillHere')?.remove()
    } else if (m.t === 'idleout') {
      idleOut()
    } else if (m.t === 'replaced') {
      noReconnect = true
      dropMedia()
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="kicked" role="alertdialog" aria-label="Opened in another tab"><div class="modal-card"><h3>Opened in another tab</h3><p>You joined the office from another window, so this one went to sleep.</p><button class="primary" onclick="location.reload()">Use this tab instead</button></div></div>'
      )
    } else if (m.t === 'comeover') {
      alertUser(`${m.name} is on the way to you`, '', 'visit')
      toast(`<b>${esc(m.name)}</b> is on the way`, { tone: 'success', icon: 'walk' })
    } else if (m.t === 'notice') toast(esc(m.text), '#ffb35c')
    else if (m.t === 'muted') {
      if (media.audio) toggleMedia('audio')
      toast(`<b>${esc(m.by)}</b> muted you`, { tone: 'warn', icon: 'micOff' })
    } else if (m.t === 'ring') {
      if (PHONE) onRing(m)
    } else if (PHONE && (m.t === 'wave' || m.t === 'knock') && !phoneInCall()) {
      /* the phone rings instead (server 'ring') */
    } else if (PHONE && m.t === 'wave')
      toast(`<b>${esc(firstName(m.name))}</b> waved`, { icon: 'hand' })
    else if (m.t === 'wave') {
      alertUser(`${m.name} waved at you 👋`, 'Open the office to wave back', 'wave')
      toast(
        `<span class="t-wide"><b>${esc(m.name)}</b> waved at you</span><span class="t-narrow"><b>${esc(firstName(m.name))}</b> waved</span><div class="acts"><button data-wave="${m.from}">Wave back</button><button data-walk="${m.from}" data-notify="1">Walk over</button></div>`,
        { icon: 'hand' }
      )
    } else if (m.t === 'missedwaves') showMissedWaves(m.waves || [])
    else if (m.t === 'slackwaves') {
      slackWaves = { on: !!m.on, available: !!m.available }
      syncSlackWaves()
    } else if (m.t === 'admin') {
      isAdmin = !!m.admin
      isOwnerP = !!m.owner
      setGoals(goals, false)
      $('lnkActivity').classList.toggle('hidden', !m.owner)
    } else if (m.t === 'claims') {
      claims = m.claims || {}
      ui()
    } else if (m.t === 'deskstyles') deskStyles = m.styles || {}
    else if (m.t === 'deskstyledenied') {
      toast(esc(m.text), '#ffb35c')
      closeDeskPanel()
    } else if (m.t === 'claimdenied') toast('That desk is already claimed', '#ffb35c')
    else if (m.t === 'joined') {
      gone.delete(m.player.id)
      const known = players.has(m.player.id)
      const p = upsert(m.player)
      if (!m.back && !known)
        toast(`<b>${esc(p.name)}</b> joined`, { tone: 'success', icon: 'person' })
      ui()
    } /* back: resumed after a drop or a restart, not a new arrival */
    else if (m.t === 'move') {
      const p = players.get(m.id)
      if (p) {
        p.x = m.x
        p.y = m.y
        if (companion && m.id === myId) {
          p.rx = p.x
          p.ry = p.y
          const rid = roomIdAt(p.x, p.y)
          if (rid !== myRoom) enterRoom(rid)
        }
      }
    } /* a companion phone follows where its desktop walks */
    else if (m.t === 'profile') {
      const { x, y, ...rest } = m.player
      upsert(m.player.id === myId ? rest : m.player)
      ui()
    } else if (m.t === 'left') {
      players.delete(m.id)
      /* no "left" toast: presence already shows it */ closePeer(m.id)
      if (panel === 'people') loadTeam()
      ui()
    } else if (m.t === 'history') {
      if (m.room === myRoom) loadHistory(m)
    } else if (m.t === 'chat') {
      addChat(m)
      if (m.by !== myOid) alertUser(m.name, ChatX.summary(m), 'chat')
      const p = players.get(m.id)
      if (p) p.bubble = { text: ChatX.summary(m), until: performance.now() + 5500 }
    } else if (m.t === 'react') {
      fx.push({ id: m.id, emoji: m.emoji, t0: performance.now() })
    } else if (m.t === 'locks') {
      const before = locks
      locks = m.locks || {}
      Object.keys(locks).forEach(k => {
        if (!before[k]) toast(`<b>${esc(ROOMS[k].name)}</b> locked`, { icon: 'lock' })
      })
      Object.keys(before).forEach(k => {
        if (!locks[k] && ROOMS[k])
          toast(`<b>${esc(ROOMS[k].name)}</b> unlocked`, { icon: 'unlock' })
      })
      ui()
    } else if (m.t === 'knock') {
      alertUser(`${m.name} is knocking`, ROOMS[m.room].name, 'knock')
      toast(
        `<b>${esc(m.name)}</b> is knocking<div class="acts"><button data-admit="${m.id}">Let in</button></div>`,
        { icon: 'lock', ms: 12000 }
      )
    } else if (m.t === 'admitted') {
      toast(`You're in <b>${esc(ROOMS[m.room].name)}</b>`, { tone: 'success' })
      if (PHONE) {
        tries.clear()
        send({ t: 'phonego', room: m.room })
      } else walkTo(ROOMS[m.room].spot[0], ROOMS[m.room].spot[1])
    } else if (m.t === 'snap') {
      const p = me()
      if (p) {
        p.x = m.x
        p.y = m.y
        p.rx = m.x
        p.ry = m.y
        path = []
        pendingSit = null
        if (p.sit && !PHONE) {
          p.sit = ''
          send({ t: 'profile', sit: '' })
        }
      }
    } else if (m.t === 'seatdenied') {
      const p = me()
      pendingSit = null
      if (p) {
        p.sit = ''
        toast('That seat is taken', '#ffb35c')
        const f = nearestFree(Math.floor(p.x / T), Math.floor(p.y / T))
        if (f) {
          p.x = p.rx = f[0] * T + T / 2
          p.y = p.ry = f[1] * T + T / 2
          send({ t: 'move', x: p.x, y: p.y })
        }
      }
    } else if (m.t === 'signal') onSignal(m.from, m.data)
    else if (m.t === 'sfu') sfuTicket(m)
    else if (m.t === 'rec') {
      if (m.on) {
        recOn = true
        recCan = !!m.can
      }
      const was = recRooms[myRoom]
      recRooms = m.rooms || {}
      const now = recRooms[myRoom]
      if (!m.on && myRoom) {
        if (now && !was && !Recorder.active() && Date.now() - recAskAt > 10000)
          toast(`<b>${esc(firstName(now.by))}</b> started recording`, {
            tone: 'rec',
          }) /* the recorder already got "Recording started" */
        else if (was && !now && Date.now() - recFailAt > 4000)
          toast('Recording saved', { tone: 'success' })
      }
      ui()
    } else if (m.t === 'recgo') startRecorder(m)
    else if (m.t === 'recend') Recorder.stop(m.part)
    else if (m.t === 'game' || m.t === 'gameclosed' || m.t === 'tablestatus') Games.onMsg(m)
    else if (m.t === 'talkfull') {
      if (media.audio) toggleMedia('audio')
      talkFull()
    } /* the server holds the talker limit too (two taps at once) */
  }

  // ---- camera & input ------------------------------------------------------
  const canvas = $('world'),
    ctx = canvas.getContext('2d'),
    mini = $('minimap'),
    mctx = mini.getContext('2d')
  let W = 0,
    H = 0,
    dpr = 1,
    fitted = false
  const cam = { x: 900, y: 900, z: 1, tz: 1, free: false }
  const fitZoom = () => Math.min((W - 80) / MW, (H - 120) / MH) // leave room for the HUD (top) and dock (bottom)
  function resize() {
    const r = $('stageWrap').getBoundingClientRect()
    dpr = window.devicePixelRatio || 1
    W = r.width
    H = r.height
    canvas.width = W * dpr
    canvas.height = H * dpr
    if (!fitted && W > 0) {
      fitted = true
      cam.tz = cam.z = Math.max(fitZoom(), 0.8)
    }
  }
  addEventListener('resize', resize)
  resize()
  const minZoom = () => Math.max(Math.min(0.5, fitZoom() * 0.9), 0.36) // furthest zoom-out: the whole office on a laptop, capped so it stays readable on small screens
  const zoomBy = f => {
    cam.tz = clamp(cam.tz * f, minZoom(), 3)
  }
  $('zoomFit').onclick = () => {
    cam.tz = fitZoom()
    cam.free = true
    cam.x = MW / 2
    cam.y = MH / 2
  } // show the whole office, centred
  $('zoomIn').onclick = () => zoomBy(1.2)
  $('zoomOut').onclick = () => zoomBy(1 / 1.2)
  function zoomAt(e, f) {
    const b = canvas.getBoundingClientRect(),
      sx = e.clientX - b.left,
      sy = e.clientY - b.top,
      w = screenToWorld(sx, sy)
    const z = clamp(cam.tz * f, minZoom(), 3)
    cam.z = cam.tz = z
    cam.x = w.x - (sx - W / 2) / z
    cam.y = w.y - (sy - H / 2) / z
    cam.free = true
  }
  canvas.addEventListener(
    'wheel',
    e => {
      e.preventDefault()
      const mod = e.ctrlKey || e.metaKey // pinch (ctrl) or Cmd/Ctrl + scroll zooms toward the cursor
      const mouseWheel =
        !mod &&
        e.deltaX === 0 &&
        (e.wheelDeltaY !== undefined
          ? e.wheelDeltaY % 120 === 0 && e.deltaY !== 0
          : e.deltaMode === 1)
      if (mod) zoomAt(e, Math.exp(-e.deltaY * 0.01))
      else if (mouseWheel) zoomAt(e, e.deltaY < 0 ? 1.12 : 1 / 1.12)
      else {
        cam.x += e.deltaX / cam.z
        cam.y += e.deltaY / cam.z
        cam.free = true
      }
    },
    { passive: false }
  )
  const focusMe = () => {
    cam.free = false
    cam.tz = Math.max(cam.tz, 1.1)
  } // zoom in to where I am, fully in focus, and follow me
  $('zoomCenter').onclick = focusMe

  addEventListener('keydown', e => {
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const k = e.key.toLowerCase()
    if (e.repeat && 'emvc=-+'.includes(k)) return
    keys[k] = true
    if (
      (e.key.startsWith('Arrow') || e.key === ' ') &&
      (e.target === document.body || e.target.id === 'world')
    )
      e.preventDefault()
    if (k === '?') toggleHelp()
    else if (k === 'escape') {
      stageBig(false)
      toggleHelp(false)
      $('pcard').classList.add('hidden')
      closePops()
    } else if (k === 'e') toggleSit()
    else if (k === 'c') focusMe()
    else if (k === 'm') toggleMedia('audio')
    else if (k === 'v') toggleMedia('video')
    else if (k === '=' || k === '+') zoomBy(1.2)
    else if (k === '-') zoomBy(1 / 1.2)
  })
  addEventListener('keyup', e => {
    if (e.key === 'Meta' || e.key === 'Control') Object.keys(keys).forEach(k => (keys[k] = false))
    keys[e.key.toLowerCase()] = false
  })
  addEventListener('blur', () => Object.keys(keys).forEach(k => (keys[k] = false)))

  function screenToWorld(sx, sy) {
    return { x: (sx - W / 2) / cam.z + cam.x, y: (sy - H / 2) / cam.z + cam.y }
  }
  let drag = null // press+drag pans the camera; a plain click walks / sits
  canvas.addEventListener('pointerdown', e => {
    drag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false }
    canvas.setPointerCapture(e.pointerId)
  })
  // Room names are hidden by default (they covered the furniture); they fade in when the mouse is over a room, and for a moment when you walk into one.
  let hoverGame = null // game table under the pointer (hint + pointer cursor)
  canvas.addEventListener('pointermove', e => {
    {
      const b = canvas.getBoundingClientRect(),
        w = screenToWorld(e.clientX - b.left, e.clientY - b.top)
      ptr = w
      ptrMouse = e.pointerType !== 'touch'
      {
        const g = Games.typeAt(Math.floor(w.x / T), Math.floor(w.y / T))
        if (g !== hoverGame) {
          hoverGame = g
          canvas.style.cursor = g ? 'pointer' : ''
        }
      }
    }
    if (!drag) return
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y
    if (!drag.moved && Math.hypot(dx, dy) > 5) {
      drag.moved = true
      canvas.classList.add('panning')
    }
    if (drag.moved) {
      cam.x = drag.cx - dx / cam.z
      cam.y = drag.cy - dy / cam.z
      cam.free = true
    }
  })
  const endDrag = e => {
    const d = drag
    drag = null
    canvas.classList.remove('panning')
    if (!d || d.moved || e.type === 'pointercancel' || e.button > 0)
      return /* a right-click opens the desk card (contextmenu); its release must not walk away and close it */
    {
      const me0 = me()
      if ((e.ctrlKey || e.metaKey) && canDecor) {
        const b0 = canvas.getBoundingClientRect(),
          dsk = deskUnder(screenToWorld(e.clientX - b0.left, e.clientY - b0.top))
        if (dsk) {
          showDeskCard(dsk)
          return
        }
      }
      if ((e.ctrlKey || e.metaKey) && me0 && me0.sit) {
        const dsk = deskOfPlayer(me0)
        if (dsk) {
          showDeskCard(dsk)
          return
        }
      }
    }
    const b = canvas.getBoundingClientRect(),
      w = screenToWorld(e.clientX - b.left, e.clientY - b.top)
    {
      const gb = groupBadges.find(
          x => Math.abs(w.x - x.x) < 18 * x.k && Math.abs(w.y - x.y) < 15 * x.k
        ),
        gs = gb && groupTag.get(gb.gk)
      if (gs) {
        gs.until = performance.now() + TAG_TAP_MS
        return
      }
    } /* a tap on a chat badge lists who is chatting, for a moment */
    {
      const tq = personAt(w)
      if (tq) tq.tagUntil = performance.now() + TAG_TAP_MS
    } /* a tap or click on someone shows their name for a moment (touch screens have no hover) */
    const hit = [...players.values()].find(
      q => q.id !== myId && Math.abs(w.x - q.rx) < 18 && w.y > q.ry - 34 && w.y < q.ry + 16
    )
    if (hit) {
      showCard(hit)
      closePops()
      return
    }
    $('pcard').classList.add('hidden')
    {
      const g = Games.typeAt(Math.floor(w.x / T), Math.floor(w.y / T))
      if (g) {
        closePops()
        if (Games.near(g)) Games.open(g)
        else walkToTable(g, w)
        return
      }
    } // a game table: from beside it a click opens the game; from farther away you walk up to it, like anywhere else
    const dk = deskUnder(w)
    if (dk) {
      closePops()
      const sd = seatAt.get(dk.seat[1] * map.cols + dk.seat[0]),
        occ = sd && occupantOf(sd),
        dbl2 = performance.now() - lastClick.t < 450
      clickWorld(dk.seat[0], dk.seat[1])
      if (!occ && !dbl2) showDeskCard(dk)
      return
    }
    /* one click on a desk shows whose it is; a double-click still walks or sits */ clickWorld(
      Math.floor(w.x / T),
      Math.floor(w.y / T)
    )
    closePops()
  }
  canvas.addEventListener('contextmenu', e => {
    e.preventDefault()
    if (canDecor) {
      const b0 = canvas.getBoundingClientRect(),
        dsk = deskUnder(screenToWorld(e.clientX - b0.left, e.clientY - b0.top))
      if (dsk) {
        showDeskCard(dsk)
        return
      }
    }
    const me0 = me()
    if (me0 && me0.sit) {
      const dsk = deskOfPlayer(me0)
      if (dsk) showDeskCard(dsk)
    }
  })
  canvas.addEventListener('pointerleave', () => {
    ptr = null
  })
  canvas.addEventListener('pointerup', endDrag)
  canvas.addEventListener('pointercancel', endDrag)
  // ---- seats: every chair and sofa cushion can be sat on --------------------
  const OPP = { u: 'd', d: 'u', l: 'r', r: 'l' },
    seats = [],
    seatAt = new Map()
  map.objects.forEach(o => {
    if (o.t === 'chair')
      seats.push({
        tx: o.x,
        ty: o.y,
        face: o.dir || 'd',
        kind: 'chair',
        px: o.px,
        py: o.py,
        k: o.k,
        fx: o.fx,
        fy: o.fy,
      })
    if (o.t === 'bench') {
      const up = o.dir === 'u'
      for (let x = o.x; x < o.x + o.w; x++)
        seats.push({
          tx: x,
          ty: o.y + o.h - 1,
          face: up ? 'u' : 'd',
          kind: 'bench',
          ay: up ? o.y - 1 : o.y + o.h,
          reach: 2.4,
        })
    } /* long bench: walk up to its FRONT (the side the sitter faces) */
    if (o.t === 'sofa') {
      const up = o.dir === 'u',
        row = up ? o.y + o.h - 1 : o.y
      for (let x = o.x + 1; x < o.x + o.w - 1; x++)
        seats.push({ tx: x, ty: row, face: up ? 'd' : 'u', kind: 'sofa' })
    }
  })
  seats.forEach(s => seatAt.set(s.ty * map.cols + s.tx, s))
  let pendingSit = null
  const seatCenter = s =>
    s.px !== undefined
      ? { x: s.px, y: s.py }
      : { x: s.tx * T + T / 2, y: s.ty * T + T / 2 + (s.kind !== 'chair' ? -2 : 0) } // the chair's own spot on the plan
  const seatTaken = s =>
    [...players.values()].some(
      q => q.id !== myId && q.sit && Math.floor(q.x / T) === s.tx && Math.floor(q.y / T) === s.ty
    )
  function sitAt(s) {
    const p = me()
    if (!p || lockedFor(tileRoom[s.ty][s.tx])) return
    const c = seatCenter(s)
    p.x = p.rx = c.x
    p.y = p.ry = c.y
    p.sit = s.face
    path = []
    pendingSit = null
    cam.free = false
    send({ t: 'move', x: p.x, y: p.y })
    send({ t: 'profile', sit: s.face })
  }
  function stand() {
    const p = me()
    if (!p || !p.sit) return
    const face = p.sit
    p.sit = ''
    send({ t: 'profile', sit: '' })
    const tx = Math.floor(p.x / T),
      ty = Math.floor(p.y / T),
      V = { u: [0, -1], d: [0, 1], l: [-1, 0], r: [1, 0] },
      occ = occupied()
    const order = [
      OPP[face],
      face,
      ...['u', 'd', 'l', 'r'].filter(k => k !== face && k !== OPP[face]),
    ] // behind the chair first, then the front (sofas), then the sides
    let f = null
    for (const k of order) {
      const nx = tx + V[k][0],
        ny = ty + V[k][1]
      if (!isBlocked(nx, ny) && !occ.has(ny * map.cols + nx)) {
        f = [nx, ny]
        break
      }
    }
    f = f || nearestFree(tx, ty, occ)
    if (f) {
      p.x = p.rx = f[0] * T + T / 2
      p.y = p.ry = f[1] * T + T / 2
      send({ t: 'move', x: p.x, y: p.y })
    }
  }
  function walkToSeat(s) {
    const sr = tileRoom[s.ty][s.tx]
    if (lockedFor(sr)) {
      lockedToast(sr)
      return
    }
    if (seatTaken(s)) {
      toast('That seat is taken', '#ffb35c')
      return
    }
    const p = me()
    if (p.sit) stand()
    pathGoal =
      s.fx !== undefined
        ? [Math.floor(s.fx / T), Math.floor(s.fy / T)]
        : s.ay
          ? [s.ax !== undefined ? s.ax : s.tx, s.ay]
          : [s.tx, s.ty]
    /* walk to the open side of the seat */ /* benches: walk up to the FRONT (camera side), then sit */ repaths = 0
    path = findPath([Math.floor(p.x / T), Math.floor(p.y / T)], pathGoal, occupied())
    pendingSit = s
    const c = seatCenter(s)
    if (
      !path.length &&
      (Math.hypot(p.x - c.x, p.y - c.y) < T * (s.reach || 1.6) ||
        (s.fx !== undefined && Math.hypot(p.x - s.fx, p.y - s.fy) < T * 1.7))
    )
      sitAt(s)
    else ripples.push({ x: c.x, y: c.y, t0: performance.now() })
  }
  function nearestSeat(maxD) {
    const p = me()
    if (!p) return null
    let best = null,
      bd = maxD
    seats.forEach(s => {
      const c = seatCenter(s),
        d = Math.hypot(p.x - c.x, p.y - c.y) - (s.ay ? T * 0.8 : 0)
      if (d < bd && !seatTaken(s) && roomIdAt(c.x, c.y) === roomIdAt(p.x, p.y)) {
        bd = d
        best = s
      }
    })
    return best
  }
  function toggleSit() {
    const p = me()
    if (!p) return
    if (p.sit) {
      stand()
      return
    }
    const s = nearestSeat(T * 2.4)
    if (s) walkToSeat(s)
    else toast('No free seat nearby', { icon: 'sit' })
  }
  let following = null,
    followT = 0,
    pathGoal = null,
    repaths = 0,
    stuckT = 0,
    side = 0,
    sideUntil = 0,
    sidePick = 0
  let ghost = false // walking to a scheduled meeting: pass through people (someone standing in a doorway must not block the whole meeting)
  const occupied = except =>
    ghost
      ? new Set()
      : new Set(
          [...players.values()]
            .filter(q => q.id !== myId && q.id !== except)
            .map(q => Math.floor(q.y / T) * map.cols + Math.floor(q.x / T))
        )
  function replan() {
    // someone stepped into the way: find a route around them, a few tries, then give up politely
    const p = me()
    if (!p || !pathGoal) {
      path = []
      return
    }
    if (++repaths > 4) {
      path = []
      pathGoal = null
      pendingSit = null
      toast('Path blocked', '#ffb35c')
      return
    }
    path = findPath([Math.floor(p.x / T), Math.floor(p.y / T)], pathGoal, occupied())
  }
  const podOf = id => {
    if (id === 'f1') return 'Office 1'
    if (id === 'f2') return 'Office 2'
    const n = +String(id).slice(1)
    if (id[0] !== 's' || !n) return ''
    const right = (n - 1) % 6 >= 3
    return n <= 12 ? (right ? 'Team 2' : 'Team 1') : right ? 'Team 4' : 'Team 3'
  } /* the four team pods, by desk number */
  let teamAsked = false
  function showDeskCard(o) {
    const el = $('pcard')
    el.dataset.id = ''
    el.dataset.desk = o.id
    el.classList.add('deskcard')
    const c = claims[o.id],
      mine = isMine(c)
    const live = c && c.owner && [...players.values()].find(q => q.oid === c.owner),
      tm = c && c.owner && team.find(t => t.oid === c.owner),
      who = (live && live.name) || (tm && tm.name) || (c && c.name) || ''
    if (c && !mine && !live && !tm && !teamAsked) {
      teamAsked = true
      loadTeam().then(() => {
        if (!el.classList.contains('hidden') && el.dataset.desk === o.id) showDeskCard(o)
      })
    } /* the owner's full name and picture come from the team list when they are not in the Office */
    const st = live
        ? { available: 'Online', busy: 'Busy', focus: 'Focusing', away: 'Away' }[live.presence] ||
          'Online'
        : 'Offline',
      dot = live ? live.presence : 'offline',
      pod = podOf(o.id)
    const custom = canDecor
      ? '<div class="pc-act"><button data-a="customize">Customize desk</button></div>'
      : ''
    el.classList.toggle('owned', !!c)
    if (!c)
      el.innerHTML = `<div class="pc-name"><b>Free desk</b></div>${pod ? `<div class="pc-st">${esc(pod)}</div>` : ''}${custom}`
    else if (mine)
      el.innerHTML = `<img src="${AV.portrait((live && live.avatar) || (tm && tm.avatar) || {}, 64)}" alt=""><div class="pc-name"><b>${esc(who)}</b></div><div class="pc-st">Your desk${pod ? ' · ' + esc(pod) : ''}</div>${custom}`
    else
      el.innerHTML = `<img src="${AV.portrait((live && live.avatar) || (tm && tm.avatar) || {}, 64)}" alt=""><div class="pc-name"><b>${esc(who)}</b></div>${pod ? `<div class="pc-role">${esc(pod)}</div>` : ''}<div class="pc-st"><i class="status-dot ${dot}"></i> ${st}</div><div class="pc-act"><button data-a="deskwave">Wave</button><button data-a="deskmsg">Message</button></div>${custom}` /* the CEO and CPO assign desks in Customize desk; nobody claims one */
    el.classList.remove('hidden')
    placeCard()
    clearTimeout(el._t)
    el._t = setTimeout(() => {
      if (el.dataset.desk) el.classList.add('hidden')
    }, 10000)
  }
  function showCard(q, keep) {
    const el = $('pcard')
    if (!keep) Meetings.cardOpened()
    el.dataset.id = q.id
    el.dataset.desk = ''
    el.classList.remove('deskcard')
    const day = Meetings.dayHtml(q.oid)
    el.classList.toggle('has-day', !!day)
    el.innerHTML = `<img src="${portrait(q)}" alt=""><div class="pc-name"><b>${esc(q.name)}</b><i class="status-dot ${q.presence}"></i></div><div class="pc-st">${esc(q.status || PRESENCE[q.presence])}</div><div class="pc-act">${q.phone && !q.pcall ? '<button data-a="call">Call</button>' : ''}<button data-a="wave">Wave</button><button data-a="goto">Go to</button><button data-a="follow">Follow</button></div><button class="pc-sched" data-a="schedule">${icon('calendar', 14)} Schedule meeting</button>${day}`
    el.classList.remove('hidden')
    Meetings.afterCard(el)
    placeCard()
  }
  function placeCard() {
    const el = $('pcard')
    if (el.classList.contains('hidden')) return
    let q = players.get(+el.dataset.id)
    if (el.dataset.desk) {
      const d = deskObjs.find(o => o.id === el.dataset.desk)
      if (!d) return
      q = { rx: (d.x + d.w / 2) * T, ry: d.y * T - 10 }
    } else if (!q) {
      el.classList.add('hidden')
      return
    }
    el.style.left =
      clamp((q.rx - cam.x) * cam.z + W / 2 - el.offsetWidth / 2, 8, W - el.offsetWidth - 8) + 'px'
    el.style.top =
      clamp(
        (q.ry - 60 - cam.y) * cam.z + H / 2 - el.offsetHeight - 14,
        60,
        H - el.offsetHeight - 100
      ) + 'px'
  }
  $('pcard').onclick = e => {
    {
      const h = Meetings.onCardClick(e, $('pcard'), players.get(+$('pcard').dataset.id))
      if (h === 'close') $('pcard').classList.add('hidden')
      if (h) return
    }
    const b = e.target.closest('button')
    if (!b) return
    const dk = $('pcard').dataset.desk
    if (dk && (b.dataset.a === 'claim' || b.dataset.a === 'unclaim')) {
      send({ t: b.dataset.a, desk: dk })
      $('pcard').classList.add('hidden')
      return
    }
    if (dk && (b.dataset.a === 'deskwave' || b.dataset.a === 'deskmsg')) {
      const c = claims[dk],
        live = c && c.owner && [...players.values()].find(q => q.oid === c.owner),
        nm =
          (live && live.name) ||
          (team.find(t => t.oid === (c && c.owner)) || {}).name ||
          (c && c.name) ||
          'them'
      if (b.dataset.a === 'deskwave') {
        if (live) {
          send({ t: 'wave', to: live.id })
          toast(`Waved at <b>${esc(nm)}</b>`, { icon: 'hand' })
        } else if (c && c.owner) {
          send({ t: 'wave', oid: c.owner })
          toast(`Waved at <b>${esc(nm)}</b>, they will see it when they are back`, { icon: 'hand' })
        }
      } else {
        if (panel !== 'chat') setPanel('chat')
        const inp = $('chatInput')
        inp.value = `@${firstName(nm)} `
        setTimeout(() => {
          inp.focus()
          inp.setSelectionRange(inp.value.length, inp.value.length)
        }, 60)
      }
      $('pcard').classList.add('hidden')
      return
    }
    if (dk && b.dataset.a === 'customize') {
      $('pcard').classList.add('hidden')
      openDeskPanel(dk)
      return
    }
    const q = players.get(+$('pcard').dataset.id)
    if (b.dataset.a === 'call' && q) send({ t: 'call', to: q.id })
    else if (b.dataset.a === 'wave' && q) {
      send({ t: 'wave', to: q.id })
      toast(`Waved at <b>${esc(q.name)}</b>`, { icon: 'hand' })
    } else if (b.dataset.a === 'goto' && q) walkTo(Math.floor(q.x / T), Math.floor(q.y / T))
    else if (b.dataset.a === 'follow' && q) {
      following = q.id
      toast(`Following <b>${esc(q.name)}</b>`, { icon: 'walk' })
    }
    $('pcard').classList.add('hidden')
  }
  let lastClick = { t: 0, tx: -1, ty: -1 }
  const occupantOf = s =>
    [...players.values()].find(
      q => q.id !== myId && q.sit && Math.floor(q.x / T) === s.tx && Math.floor(q.y / T) === s.ty
    )
  function clickWorld(tx, ty) {
    following = null
    {
      const s0 = seatAt.get(ty * map.cols + tx),
        occ = s0 && occupantOf(s0)
      if (occ) {
        showCard(occ)
        return
      }
    } /* someone is sitting there: open their card (wave / go to / follow) */
    const nowT = performance.now(),
      dbl =
        nowT - lastClick.t < 450 &&
        Math.max(Math.abs(lastClick.tx - tx), Math.abs(lastClick.ty - ty)) <= 1
    lastClick = { t: nowT, tx, ty }
    if (!dbl)
      return /* one click or tap does nothing: a double-click or double-tap walks you there (or sits you down), with nothing popping up */
    lastClick = { t: 0, tx: -1, ty: -1 }
    const s = seatAt.get(ty * map.cols + tx)
    if (s) walkToSeat(s)
    else {
      pendingSit = null
      walkTo(tx, ty)
    }
  }
  /** Walk up beside a game table: the free tile around it nearest to where you clicked. */
  function walkToTable(type, w) {
    const o = map.objects.find(q => q.t === type)
    if (!o) return
    let best = null,
      bd = Infinity
    for (let y = o.y - 1; y <= o.y + o.h; y++)
      for (let x = o.x - 1; x <= o.x + o.w; x++) {
        if (x >= o.x && x < o.x + o.w && y >= o.y && y < o.y + o.h) continue
        if (isBlocked(x, y)) continue
        const d = Math.hypot((x + 0.5) * T - w.x, (y + 0.5) * T - w.y)
        if (d < bd) {
          bd = d
          best = [x, y]
        }
      }
    if (best) walkTo(best[0], best[1])
  }
  /** Scheduled meeting start or Join now: the assigned chair if it is free, else any free chair in the room, else the door. */
  function walkToMeeting(rid, seat) {
    const r = ROOMS[rid]
    if (!r) return
    following = null
    let s = seat && seatAt.get(seat.ty * map.cols + seat.tx)
    if (s && seatTaken(s)) s = null
    if (!s)
      s = seats
        .filter(x => tileRoom[x.ty][x.tx] === rid && !seatTaken(x))
        .sort(
          (a, b) =>
            Math.hypot(a.tx - r.spot[0], a.ty - r.spot[1]) -
            Math.hypot(b.tx - r.spot[0], b.ty - r.spot[1])
        )[0]
    ghost = true
    if (s) walkToSeat(s)
    else walkTo(r.spot[0], r.spot[1] - 1)
    if (!path.length && !pendingSit) ghost = false
  }
  function walkTo(tx, ty) {
    const p = me()
    if (!p) return
    if (p.sit) stand()
    const rid = tileRoom[ty] && tileRoom[ty][tx]
    if (lockedFor(rid)) {
      lockedToast(rid)
      return
    }
    pathGoal = [tx, ty]
    repaths = 0
    path = findPath([Math.floor(p.x / T), Math.floor(p.y / T)], pathGoal, occupied())
    if (path.length) {
      const l = path[path.length - 1]
      ripples.push({ x: l.x, y: l.y, t0: performance.now() })
    }
  }

  // ---- main loop -----------------------------------------------------------
  let last = performance.now(),
    lastSent = 0,
    drawMs = 0,
    lastDraw = 0,
    pokeT = 0,
    frames = 0
  /* Laptops running hot: the map used to redraw 60 times a second even when nothing moved. Now it redraws every frame only
     while something changes (you or anyone walking, the camera gliding, zoom, clicks, reactions, the mouse or keys in the last 1.5 s);
     a still office redraws about 8 times a second, enough for status changes and the soft pulses. Walking logic still runs every frame. */
  ;['pointermove', 'pointerdown', 'wheel', 'keydown', 'keyup'].forEach(ev =>
    addEventListener(
      ev,
      () => {
        pokeT = performance.now()
      },
      { passive: true, capture: true }
    )
  )
  const camWas = { x: 0, y: 0, z: 0 }
  function sceneBusy(now) {
    if (
      now - pokeT < 1500 ||
      path.length ||
      following ||
      ripples.length ||
      fx.length ||
      drag ||
      Math.abs(cam.tz - cam.z) > 0.001
    )
      return true
    for (const k in keys) if (keys[k]) return true
    for (const q of players.values())
      if (Math.abs(q.x - q.rx) + Math.abs(q.y - q.ry) > 0.3) return true
    const moved =
      Math.abs(cam.x - camWas.x) + Math.abs(cam.y - camWas.y) > 0.05 || cam.z !== camWas.z
    camWas.x = cam.x
    camWas.y = cam.y
    camWas.z = cam.z
    return moved /* the view still gliding (it can stop short of you at the map's edge, so compare it with its last frame) */
  }
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    const p = me()
    if (p) {
      if (ghost && !path.length && !pendingSit) ghost = false
      if (following) {
        const q = players.get(following)
        if (!q) following = null
        else if (now - followT > 350) {
          followT = now
          if (p.sit) stand()
          const d = Math.hypot(q.x - p.x, q.y - p.y)
          path =
            d > T * 2.2
              ? findPath(
                  [Math.floor(p.x / T), Math.floor(p.y / T)],
                  [Math.floor(q.x / T), Math.floor(q.y / T)],
                  occupied(q.id)
                )
              : []
        }
      }
      let pathStep = false,
        maxStep = Infinity,
        dx = (keys['d'] || keys['arrowright'] ? 1 : 0) - (keys['a'] || keys['arrowleft'] ? 1 : 0)
      let dy = (keys['s'] || keys['arrowdown'] ? 1 : 0) - (keys['w'] || keys['arrowup'] ? 1 : 0)
      if (dx || dy) {
        path = []
        pendingSit = null
        following = null
        ghost = false
        cam.free = false
        if (p.sit) stand()
      } else if (path.length) {
        cam.free = false
        const t = path[0],
          vx = t.x - p.x,
          vy = t.y - p.y,
          d = Math.hypot(vx, vy)
        const taken =
          !ghost &&
          d > 1.5 &&
          players.size > 1 &&
          [...players.values()].some(
            q => q.id !== myId && Math.hypot(t.x - q.x, (t.y - q.y) * 1.25) < 24
          ) // someone is standing ON this waypoint: it can't be reached, so skip it (or stop beside them if it's the destination)
        if (d < 1.5 || taken) path.shift()
        else {
          dx = vx / d
          dy = vy / d
          maxStep = d
          pathStep = true
        }
      } // never step past the waypoint: overshooting it at low fps made avatars vibrate in place
      else if (pendingSit) {
        const s = pendingSit
        pendingSit = null
        if (!seatTaken(s)) {
          const c = seatCenter(s)
          if (
            Math.hypot(p.x - c.x, p.y - c.y) < T * (s.reach || 1.7) ||
            (s.fx !== undefined && Math.hypot(p.x - s.fx, p.y - s.fy) < T * 1.7)
          )
            sitAt(s)
        }
      }
      const moving = !!(dx || dy)
      if (!moving && p.wasMoving) send({ t: 'move', x: p.x, y: p.y })
      p.wasMoving = moving
      if (dx || dy) {
        const sp = Math.min(
            (pathStep ? (keys['shift'] ? 560 : 460) : keys['shift'] ? 300 : 195) * dt,
            maxStep
          ) /* click-to-walk 460px/s (Shift 560) vs keyboard 195. dt is capped at 50ms so a step is <= 28px: less than a tile, so nothing tunnels through a wall */,
          len = Math.hypot(dx, dy) || 1,
          sx = (dx / len) * sp,
          sy = (dy / len) * sp
        const others = [...players.values()].filter(q => q.id !== myId),
          ox = p.x,
          oy = p.y
        const hitsPeople = (nx, ny) =>
          !ghost &&
          others.some(q => {
            const dn = Math.hypot(nx - q.x, (ny - q.y) * 1.25)
            return dn < 22 && dn < Math.hypot(p.x - q.x, (p.y - q.y) * 1.25) - 0.01
          }) // solid unless you're already overlapping and moving apart
        let vx = sx,
          vy = sy // people are round obstacles: slide along their edge (like along a wall) instead of stopping dead
        for (const q of ghost ? [] : others) {
          let nx = p.x - q.x,
            ny = (p.y - q.y) * 1.25
          const dn = Math.hypot(nx, ny)
          if (dn >= 25 || dn < 0.01) continue
          nx /= dn
          ny /= dn
          const into = vx * nx + vy * 1.25 * ny
          if (into >= 0) continue
          vx -= into * nx
          vy = (vy * 1.25 - into * ny) / 1.25
          if (Math.hypot(vx, vy) < sp * 0.35) {
            const sd = side || (sidePick++ % 2 ? 1 : -1)
            side = sd
            sideUntil = now + 900
            vx += -ny * sd * sp * 0.8
            vy += (nx * sd * sp * 0.8) / 1.25
          }
        } // head-on: pick a side and stick with it
        if (side && now > sideUntil) side = 0
        if (!hitsWall(p.x + vx, p.y) && !hitsPeople(p.x + vx, p.y)) p.x += vx
        if (!hitsWall(p.x, p.y + vy) && !hitsPeople(p.x, p.y + vy)) p.y += vy
        if (path.length && !following && Math.hypot(p.x - ox, p.y - oy) < sp * 0.25) {
          stuckT += dt
          if (stuckT > 0.4) {
            stuckT = 0
            replan()
          }
        } else stuckT = 0
        if (now - lastSent > 45) {
          send({ t: 'move', x: p.x, y: p.y })
          lastSent = now
        }
      }
    }
    players.forEach(q => {
      const ox = q.rx,
        oy = q.ry,
        k = q.id === myId ? 1 : Math.min(1, dt * 11)
      q.rx += (q.x - q.rx) * k
      q.ry += (q.y - q.ry) * k
      const mx = q.rx - ox,
        my = q.ry - oy
      if (Math.hypot(mx, my) > 0.15) {
        q.step +=
          dt * 14 * Math.min(2.4, Math.max(1, Math.hypot(mx, my) / Math.max(dt, 0.001) / 200))
        /* legs cycle faster when moving faster */ q.dir =
          Math.abs(mx) > Math.abs(my) ? (mx > 0 ? 'r' : 'l') : my > 0 ? 'd' : 'u'
      } else q.step = 0
    })
    if (p) {
      if (!cam.free) {
        cam.x += (p.rx - cam.x) * Math.min(1, dt * 6)
        cam.y += (p.ry - tilesLift() - cam.y) * Math.min(1, dt * 6)
      }
      const rid = roomIdAt(p.x, p.y)
      if (rid !== myRoom) enterRoom(rid)
    }
    cam.z += (cam.tz - cam.z) * Math.min(1, dt * 10)
    clampCam()
    if (sceneBusy(now) || now - lastDraw > 120) {
      lastDraw = now
      frames++
      if (!PHONE) {
        const t0 = performance.now()
        draw(now, dt)
        const ms = performance.now() - t0
        drawMs = drawMs ? drawMs * 0.95 + ms * 0.05 : ms
      }
      placeCard()
      mini.style.display = cam.z > fitZoom() * 1.25 ? '' : 'none'
      drawMini(now)
    }
    requestAnimationFrame(frame)
  }

  function clampCam() {
    // keep the map filling the viewport; centre it when it is smaller than the view
    const hw = W / 2 / cam.z,
      hh = H / 2 / cam.z
    const pd = worldImg.pad * T,
      up = 90 / cam.z,
      dn = 120 / cam.z // screen-px of HUD room above/below
    cam.x = MW + 2 * pd <= hw * 2 ? MW / 2 : clamp(cam.x, hw - pd, MW + pd - hw)
    cam.y =
      MH + 2 * pd + up + dn <= hh * 2
        ? MH / 2 + (dn - up) / 2
        : clamp(cam.y, hh - pd - up, MH + pd + dn - hh)
  }
  function draw(now) {
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.setTransform(
      dpr * cam.z,
      0,
      0,
      dpr * cam.z,
      dpr * (W / 2 - cam.x * cam.z),
      dpr * (H / 2 - cam.y * cam.z)
    )
    const sm = cam.z * dpr * T < worldImg.scale * 16
    ctx.imageSmoothingEnabled = sm
    ctx.imageSmoothingQuality = 'high'
    const pd = worldImg.pad * T
    ctx.fillStyle = worldImg.grass
    ctx.fillRect(-pd * 8, -pd * 8, MW + pd * 16, MH + pd * 16)
    if (worldImg.img.complete) {
      ctx.imageSmoothingEnabled = true
      ctx.drawImage(worldImg.img, 0, 0, worldImg.w, worldImg.h)
      Desks.drawPatches(ctx, deskStyles)
      ctx.imageSmoothingEnabled = sm
    } // the floor plan, under everyone
    map.rooms.forEach(r => {
      if (r.doors && doorShut(r.id)) r.doors.forEach(d => drawShutDoor(d))
    }) /* no room outlines or LOCKED pills: a locked room just has its door shut, with a padlock */
    // click ripples: a tiny marker where you clicked that fades in 0.3 s; the walking path itself is never drawn
    for (let i = ripples.length - 1; i >= 0; i--) {
      const r = ripples[i],
        t = (now - r.t0) / 300
      if (t > 1) {
        ripples.splice(i, 1)
        continue
      }
      ctx.strokeStyle = `rgba(108,140,255,${0.8 * (1 - t)})`
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.ellipse(r.x, r.y + 8, 5 + t * 7, 2.5 + t * 3.5, 0, 0, 7)
      ctx.stroke()
    }
    // players
    const grp = clusters(),
      depth = q => {
        const st = q.sit && seatAt.get(Math.floor(q.y / T) * map.cols + Math.floor(q.x / T))
        return st && st.k !== undefined ? st.k : q.ry + 12
      } // seated: the chair's own depth (behind a backrest that faces you); standing: your feet
    const vx0 = cam.x - W / 2 / cam.z - 40,
      vx1 = cam.x + W / 2 / cam.z + 40,
      vy0 = cam.y - H / 2 / cam.z - 40,
      vy1 = cam.y + H / 2 / cam.z + 40,
      inView = s => s.x < vx1 && s.x + s.w > vx0 && s.y < vy1 && s.y + s.h > vy0
    const hideSpr = Desks.hidden(deskStyles, worldImg.sprites)
    const items = [
      ...(worldImg.sheet && worldImg.sheet.complete && worldImg.sheet.naturalWidth
        ? worldImg.sprites.filter(s => inView(s) && !hideSpr.has(s))
        : []
      ).map(s => ({ k: s.sortY, s })),
      ...Desks.items(deskStyles).map(d => ({ k: d.k, dk: d })),
      ...animProps.map(o => ({ k: (o.y + o.h) * T + 0.5, a: o })),
      ...ppTables.map(o => ({ k: o.rect[1] + o.rect[3] + 6.5, pp: o })),
      ...stageChairs.map(o => ({ k: o.cy + 18, sc: o })),
      ...raceCabs.map(o => ({ k: o.rect[1] + o.rect[3], rc: o })),
      ...raceCabs.map(o => ({ k: o.seats[1] + o.seats[3], rs: o })),
      /* just after the table's own sprite, so the props sit on it */ ...[...players.values()].map(
        q => ({ k: depth(q), q })
      ),
    ].sort((a, b) => a.k - b.k)
    items.forEach(i => {
      if (i.s) {
        ctx.imageSmoothingEnabled = true
        ctx.drawImage(worldImg.sheet, i.s.sx, i.s.sy, i.s.sw, i.s.sh, i.s.x, i.s.y, i.s.w, i.s.h)
      } else if (i.a) drawAnim(i.a, now)
      else if (i.pp) drawPingProps(i.pp)
      else if (i.sc) drawStageChair(i.sc)
      else if (i.rc) drawRaceCab(i.rc, now)
      else if (i.rs) drawRaceSeats(i.rs)
      else if (i.dk) Desks.draw(ctx, i.dk, now)
      else drawPlayer(i.q, now)
    })
    ctx.imageSmoothingEnabled = true
    drawHover(now)
    drawPingLabel(now)
    /* desks no longer carry owner name pills; no hint text anywhere. Name pills and bubbles draw after all furniture, so nothing hides them (room names are the door signs in the plan) */ {
      const h = ptr && ptrMouse && !drag ? personAt(ptr) : null
      hoverWho = h ? h.id : null
    }
    players.forEach(q => drawTag(q, now, grp))
    drawGroups(grp, now)
    Games.drawBadges(ctx, now, uiK())
    // reactions
    for (let i = fx.length - 1; i >= 0; i--) {
      const f = fx[i],
        t = (now - f.t0) / 2400,
        q = players.get(f.id)
      if (t > 1 || !q) {
        fx.splice(i, 1)
        continue
      }
      const s = t < 0.12 ? (t / 0.12) * 1.25 : 1.25 - Math.min(0.25, (t - 0.12) * 1)
      ctx.globalAlpha = t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1
      ctx.font = `${30 * s}px "Apple Color Emoji","Segoe UI Emoji",sans-serif`
      ctx.textAlign = 'center'
      ctx.fillText(f.emoji, q.rx + Math.sin(t * 9) * 5, q.ry - 58 - t * 56)
      ctx.globalAlpha = 1
    }
  }

  const PCOL = { available: '#3ddc97', busy: '#ff5d73', focus: '#6c8cff', away: '#ffb35c' }
  /* Name pills are hidden by default: one fades in while the mouse is over that person, for a moment after a tap, and while they speak in your call. The status dot shows only inside that pill; you get a soft ring at your feet instead of a "You" label. */
  const speakAt = new Map()
  let hoverWho = null,
    ptrMouse = false
  const TAG_TAP_MS = 2500,
    TAG_SPEAK_MS = 1200
  function personAt(w) {
    const L = lod()
    let best = null
    players.forEach(q => {
      if (
        Math.abs(w.x - q.rx) < 16.5 * L &&
        w.y > q.ry + 14 - 48 * L &&
        w.y < q.ry + 16 + (q.sit ? 4 : 0) &&
        (!best || q.ry > best.ry)
      )
        best = q
    })
    return best
  }
  const tagWanted = (q, now) =>
    q.id === hoverWho ||
    (q.tagUntil || 0) > now ||
    (q.id !== myId && now - (speakAt.get(q.id) ?? -1e9) < TAG_SPEAK_MS)
  function pill(x, y, text, dot, status, ico) {
    // dark name pill centred on x, bottom at y; ico: a small glyph after the dot (headphones when on audio)
    ctx.font = '600 12px -apple-system, "Segoe UI", sans-serif'
    const w = ctx.measureText(text).width + (dot ? 26 : 16) + (ico ? 15 : 0),
      px = x - w / 2,
      py = y - 18
    ctx.fillStyle = 'rgba(20,24,34,.9)'
    ctx.beginPath()
    ctx.roundRect(px, py, w, 18, 9)
    ctx.fill()
    ctx.beginPath()
    ctx.moveTo(x - 4, y)
    ctx.lineTo(x, y + 4)
    ctx.lineTo(x + 4, y)
    ctx.fill()
    let tx = px + 8
    if (dot) {
      ctx.fillStyle = dot
      ctx.beginPath()
      ctx.arc(px + 11, py + 9, 3.6, 0, 7)
      ctx.fill()
      tx = px + 19
    }
    if (ico) {
      glyph(ico, tx + 5, py + 9, 12, '#e6e9f5', 2.4)
      tx += 15
    }
    ctx.fillStyle = '#fff'
    ctx.textAlign = 'left'
    ctx.fillText(text, tx, py + 12.5)
    if (status) {
      ctx.font = '500 10px -apple-system, sans-serif'
      const sw = ctx.measureText(status).width + 14
      ctx.fillStyle = 'rgba(255,255,255,.95)'
      ctx.beginPath()
      ctx.roundRect(x - sw / 2, py - 17, sw, 15, 7.5)
      ctx.fill()
      ctx.fillStyle = '#1b2038'
      ctx.textAlign = 'center'
      ctx.fillText(status, x, py - 6)
      ctx.textAlign = 'left'
    }
  }
  const reduceMotion = !!(
    window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches
  )
  const clusters = meetingGroups // the group pill shows the same proximity groups the calls use
  const lod = () => Math.min(2, Math.max(1, 0.9 / cam.z)) // people and name pills grow when you zoom out so you can still tell who is where
  const uiK = () => Math.min(2, Math.max(0.36, 1.1 / cam.z)) // name pills, bubbles and hints keep about the same size on screen at every zoom (they must not grow with the map)
  const about = (x, y, k, fn) => {
    if (Math.abs(k - 1) < 0.01) return fn()
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(k, k)
    ctx.translate(-x, -y)
    fn()
    ctx.restore()
  }
  function drawPlayer(q, now) {
    about(q.rx, q.ry + 14, lod(), () => drawPlayer0(q, now))
  }
  function drawPlayer0(q, now) {
    const isMe = q.id === myId
    if (isMe) {
      const pu = reduceMotion ? 0.5 : 0.5 + 0.5 * Math.sin(now / 650)
      ctx.fillStyle = `rgba(108,140,255,${0.2 + 0.1 * pu})`
      ctx.beginPath()
      ctx.ellipse(q.rx, q.ry + 11, 16, 6.5, 0, 0, 7)
      ctx.fill()
      ctx.strokeStyle = `rgba(150,172,255,${0.7 + 0.25 * pu})`
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.ellipse(q.rx, q.ry + 11, 13.5, 5.4, 0, 0, 7)
      ctx.stroke()
    } /* you: a soft blue glow ring at your feet, so you can find yourself without a label */
    ctx.fillStyle = 'rgba(38,28,40,.24)'
    ctx.beginPath()
    ctx.ellipse(q.rx + 2, q.ry + 11, 9, 4, 0, 0, 7)
    ctx.fill() // soft contact shadow, lower right like the furniture
    const idle = q.sit || !q.step,
      ph = ((q.id * 2654435761) >>> 0) % 4000,
      blink = idle && (now + ph) % 4200 < 140 // idle life: everyone blinks on their own beat
    const typing = q.sit === 'u' && !reduceMotion && deskOfPlayer(q) // at a desk: a two-frame typing loop
    const frame = blink
        ? 4
        : typing
          ? 5 + (Math.floor((now + ph) / 230) % 2)
          : q.sit
            ? 0
            : [0, 1, 0, 3][Math.floor(q.step / 2.1) % 4],
      spr = Sprites.avatar(q.avatar || {}, q.sit || q.dir, frame, !!q.sit)
    const breathe = !q.sit && !q.step && !reduceMotion && Math.floor((now + ph) / 600) % 2 ? 1 : 0 // idle: a one-pixel breath every 600 ms
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(
      spr,
      Math.round(q.rx - 16.5),
      Math.round(q.ry - 34 + (q.sit ? 4 : 0)) + breathe,
      33,
      48 - breathe
    )
    ctx.imageSmoothingEnabled = true
    if (q.phone) {
      const bx = q.rx + 13,
        by = q.ry - 26 + (q.sit ? 4 : 0)
      ctx.fillStyle = 'rgba(20,24,34,.92)'
      ctx.beginPath()
      ctx.arc(bx, by, 7.5, 0, 7)
      ctx.fill()
      glyph('phone', bx, by, 11, '#fff', 2.4)
    } /* on a phone: a small phone badge by the head */
    /* no dot by the head: the status dot shows only in the hover or tap name pill */ // 1.5 world px per art px: a person stands about a third of a desk wide, like the references
  }
  function drawTag(q, now, grp) {
    const want = tagWanted(q, now),
      dt = Math.min(0.1, Math.max(0, (now - (q.tagT ?? now)) / 1000))
    q.tagT = now
    q.tagA = reduceMotion
      ? want
        ? 1
        : 0
      : Math.max(0, Math.min(1, (q.tagA || 0) + (want ? dt / 0.15 : -dt / 0.25)))
    const ay = q.ry + 14 - 52 * lod(),
      k = uiK()
    ctx.save()
    ctx.translate(q.rx, ay)
    ctx.scale(k, k)
    ctx.translate(-q.rx, -(q.ry - 38))
    drawTag0(q, now, grp)
    ctx.restore()
  }
  function drawTag0(q, now, grp) {
    const isMe = q.id === myId,
      g = grp.get(q.id),
      solo = g.length < 2
    if (q.tagA > 0.01) {
      ctx.save()
      ctx.globalAlpha = q.tagA
      pill(
        q.rx,
        q.ry - 38,
        isMe ? 'You' : q.name,
        PCOL[q.presence] || PCOL.available,
        q.status || (q.presence && q.presence !== 'available' ? PRESENCE[q.presence] : ''),
        (isMe ? media.audio : q.mic) ? 'headphones' : null
      )
      ctx.restore()
    }
    if (!solo) return /* in a call the group pill carries the chat bubbles */
    if (q.bubble && q.bubble.until > now) {
      const t = q.bubble.text.length > 70 ? q.bubble.text.slice(0, 68) + '…' : q.bubble.text
      ctx.font = '500 12px -apple-system, sans-serif'
      const bw = Math.min(220, ctx.measureText(t).width + 18),
        bx = q.rx - bw / 2,
        by = q.ry - 80
      ctx.fillStyle = 'rgba(255,255,255,.97)'
      ctx.beginPath()
      ctx.roundRect(bx, by, bw, 24, 10)
      ctx.moveTo(q.rx - 5, by + 24)
      ctx.lineTo(q.rx, by + 30)
      ctx.lineTo(q.rx + 5, by + 24)
      ctx.fill()
      ctx.fillStyle = '#161a2e'
      ctx.textAlign = 'center'
      ctx.fillText(t, q.rx, by + 16, bw - 12)
      ctx.textAlign = 'left'
    }
  }
  const groupTag = new Map()
  let groupBadges = []
  function drawGroups(grp, now) {
    groupBadges = []
    const seenKeys = new Set(),
      seen = new Set()
    grp.forEach(g => {
      if (g.length < 2 || seen.has(g)) return
      seen.add(g)
      const cx = g.reduce((a, q) => a + q.rx, 0) / g.length,
        top = Math.min(...g.map(q => q.ry)),
        names = g.map(q => (q.id === myId ? 'You' : q.name)).join(', ')
      const ay = top + 14 - 52 * lod(),
        k = uiK(),
        lift =
          Math.max(0, ...g.map(q => q.tagA || 0)) *
          (g.some(q => q.tagA > 0.01 && (q.status || (q.presence && q.presence !== 'available')))
            ? 42
            : 24)
      ctx.save()
      ctx.translate(cx, ay)
      ctx.scale(k, k)
      ctx.translate(-cx, -(top - 38) - lift)
      let namesUp = 0
      /* a name pill showing in the group: the group badge steps up over it */ ;(() => {
        /* a chat group shows one small bubble with a count; the names come only on hover or tap */
        const gk = g
            .map(q => q.id)
            .sort()
            .join(','),
          st = groupTag.get(gk) || { a: 0, t: now }
        groupTag.set(gk, st)
        const bcy = ay - k * (12 + lift),
          hit =
            ptr &&
            ptrMouse &&
            !drag &&
            Math.abs(ptr.x - cx) < 18 * k &&
            Math.abs(ptr.y - bcy) < 15 * k
        groupBadges.push({ gk, x: cx, y: bcy, k })
        const want = hit || (st.until || 0) > now,
          dt = Math.min(0.1, Math.max(0, (now - st.t) / 1000))
        st.t = now
        st.a = reduceMotion
          ? want
            ? 1
            : 0
          : Math.max(0, Math.min(1, st.a + (want ? dt / 0.15 : -dt / 0.25)))
        seenKeys.add(gk)
        const by = top - 60,
          bx = cx - 15
        ctx.fillStyle = 'rgba(255,255,255,.97)'
        ctx.beginPath()
        ctx.roundRect(bx, by, 30, 20, 10)
        ctx.fill()
        ctx.beginPath()
        ctx.moveTo(cx - 7, by + 16)
        ctx.lineTo(cx - 10, by + 25)
        ctx.lineTo(cx + 2, by + 18)
        ctx.fill()
        for (let i = 0; i < 3; i++) {
          const o = reduceMotion ? 0.6 : 0.35 + 0.65 * Math.max(0, Math.sin(now / 180 - i * 0.9))
          ctx.fillStyle = `rgba(40,46,70,${o})`
          ctx.beginPath()
          ctx.arc(cx - 7 + i * 7, by + 10, 2.3, 0, 7)
          ctx.fill()
        }
        ctx.fillStyle = 'rgba(20,24,34,.95)'
        ctx.beginPath()
        ctx.arc(bx + 30, by + 1, 8, 0, 7)
        ctx.fill()
        ctx.strokeStyle = '#fff'
        ctx.lineWidth = 1.5
        ctx.stroke()
        ctx.fillStyle = '#fff'
        ctx.font = '700 10px -apple-system, "Segoe UI", sans-serif'
        ctx.textAlign = 'center'
        ctx.fillText(String(g.length), bx + 30, by + 4.6)
        ctx.textAlign = 'left'
        if (st.a > 0.01) {
          ctx.save()
          ctx.globalAlpha = st.a
          pill(cx, by - 6, names, null)
          ctx.restore()
        }
        namesUp = st.a > 0.01 ? 24 : 0
      })()
      g.forEach(q => {
        if (q.bubble && q.bubble.until > now) {
          const t = q.bubble.text.slice(0, 60)
          ctx.font = '500 12px -apple-system, sans-serif'
          const bw = Math.min(220, ctx.measureText(t).width + 18),
            bx = q.rx - bw / 2,
            by = top - 92 - namesUp /* above the group badge and its names, never over them */
          ctx.fillStyle = 'rgba(255,255,255,.97)'
          ctx.beginPath()
          ctx.roundRect(bx, by, bw, 24, 10)
          ctx.fill()
          ctx.fillStyle = '#161a2e'
          ctx.textAlign = 'center'
          ctx.fillText(t, q.rx, by + 16, bw - 12)
          ctx.textAlign = 'left'
        }
      })
      ctx.restore()
    })
    groupTag.forEach((_, key) => {
      if (!seenKeys.has(key)) groupTag.delete(key)
    })
  }

  let ptr = null // pointer position in the world, for hover highlights
  const ICONP = {}
  const iconPath = n =>
    ICONP[n] ||
    (ICONP[n] = (() => {
      const p = new Path2D(),
        s = ICON[n] || ''
      for (const m of s.matchAll(/<path d="([^"]+)"/g)) p.addPath(new Path2D(m[1]))
      for (const m of s.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/g)) {
        p.moveTo(+m[1] + +m[3], +m[2])
        p.arc(+m[1], +m[2], +m[3], 0, Math.PI * 2)
      }
      for (const m of s.matchAll(
        /<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"(?: rx="([\d.]+)")?/g
      ))
        p.roundRect(+m[1], +m[2], +m[3], +m[4], +(m[5] || 0))
      return p
    })())
  function glyph(n, x, y, size, col, lw = 2) {
    const k = size / 24
    ctx.save()
    ctx.translate(x - size / 2, y - size / 2)
    ctx.scale(k, k)
    ctx.strokeStyle = col
    ctx.lineWidth = lw
    ctx.lineCap = ctx.lineJoin = 'round'
    ctx.stroke(iconPath(n))
    ctx.restore()
  }
  // Live props: fish and bubbles in the aquariums, steam over the coffee machines (art pixels are 2 world px)
  const animProps = map.objects.filter(o => o.t === 'aquarium' || o.t === 'coffee')
  function drawAnim(o, now) {
    const t = reduceMotion ? 0 : now / 1000,
      X = v => o.x * T + v * 2,
      Y = v => o.y * T + v * 2,
      w = o.w * 16
    if (o.t === 'aquarium') {
      ;[
        ['#f2b94d', '#f2705a'],
        ['#ff9b85', '#fff1c9'],
        ['#5db0e6', '#ffe27a'],
      ].forEach(([c1, c2], i) => {
        const sp = 0.35 + i * 0.13,
          ph = Math.sin(t * sp + i * 2.1),
          fx = 5 + (ph * 0.5 + 0.5) * (w - 14),
          fy = -10 + i * 4 + Math.sin(t * 1.3 + i) * 1.2,
          dir = Math.cos(t * sp + i * 2.1) >= 0 ? 1 : -1
        ctx.fillStyle = c1
        ctx.fillRect(X(fx), Y(fy), 6, 4)
        ctx.fillStyle = c2
        ctx.fillRect(X(fx - dir * 1.5 + (dir < 0 ? 3 : 0)), Y(fy), 2, 4)
        ctx.fillStyle = '#1d1a2e'
        ctx.fillRect(X(fx + (dir > 0 ? 2 : 0)), Y(fy), 2, 2)
      })
      ctx.fillStyle = 'rgba(235,250,255,.85)'
      for (let i = 0; i < 4; i++) {
        const p = (t * 0.45 + i * 0.27) % 1,
          bx = (i % 2 ? w - 11 : 10) + Math.sin(t * 3 + i) * 0.8
        ctx.fillRect(X(bx), Y(1 - p * 13), 2, 2)
      }
    } else {
      // coffee steam: three soft wisps
      for (let i = 0; i < 3; i++) {
        const p = (t * 0.5 + i / 3) % 1
        ctx.fillStyle = `rgba(255,255,255,${0.55 * (1 - p)})`
        ctx.fillRect(
          X(10 + Math.sin(t * 2 + i * 2) * 1.4),
          Y(-1 - p * 12),
          2 + (p > 0.5 ? 2 : 0),
          2
        )
      }
    }
  }
  // Table tennis: two bats and a ball resting on the table, the net posts, and a "walk up to play" label, so the table reads as a game
  const ppTables = map.objects.filter(o => o.t === 'pingpong' && o.rect)
  function drawPingProps(o) {
    const [x0, y0f, w, d] = o.rect,
      y0 = y0f - (o.z || 0),
      mid = x0 + w / 2 // y0: the top surface as drawn in the angled view
    ctx.save()
    ctx.fillStyle = '#262b30'
    ;[y0 + 2, y0 + d - 4].forEach(py => {
      ctx.fillRect(mid - 4, py - 9, 8, 11)
      ctx.fillStyle = '#e9ecef'
      ctx.fillRect(mid - 3, py - 9, 6, 2)
      ctx.fillStyle = '#262b30'
    }) // net posts
    if (Games.playing(o.t)) {
      ctx.restore()
      return
    } // during a match the bats and ball are in the players' hands
    const bat = (cx, cy, ang, face, rim) => {
      ctx.save()
      ctx.translate(cx, cy)
      ctx.rotate(ang)
      ctx.fillStyle = 'rgba(15,40,50,.28)'
      ctx.beginPath()
      ctx.ellipse(3, 4, 14, 12, 0, 0, 7)
      ctx.fill() // shadow on the table
      ctx.fillStyle = '#c9a36b'
      ctx.beginPath()
      ctx.roundRect(10, -3.5, 16, 7, 3)
      ctx.fill()
      ctx.fillStyle = '#a5824f'
      ctx.fillRect(10, 1.5, 16, 2) // wooden handle
      ctx.fillStyle = rim
      ctx.beginPath()
      ctx.ellipse(0, 0, 13, 11.5, 0, 0, 7)
      ctx.fill()
      ctx.fillStyle = face
      ctx.beginPath()
      ctx.ellipse(-0.5, -0.8, 11.5, 10, 0, 0, 7)
      ctx.fill()
      ctx.fillStyle = 'rgba(255,255,255,.18)'
      ctx.beginPath()
      ctx.ellipse(-4, -4, 5, 3, -0.5, 0, 7)
      ctx.fill()
      ctx.restore()
    }
    bat(x0 + 30, y0 + 34, 2.6, '#d9483b', '#8f2a21')
    bat(x0 + w - 34, y0 + d - 30, -0.5, '#2f3439', '#121416')
    const bx = mid - 28,
      by = y0 + d / 2 + 12
    ctx.fillStyle = 'rgba(15,40,50,.3)'
    ctx.beginPath()
    ctx.ellipse(bx + 2, by + 3, 5, 3, 0, 0, 7)
    ctx.fill()
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(bx, by, 4.6, 0, 7)
    ctx.fill()
    ctx.fillStyle = '#d8dde2'
    ctx.beginPath()
    ctx.arc(bx + 1.2, by + 1.4, 2.4, 0, 7)
    ctx.fill()
    ctx.restore()
  }
  // Town hall stage: speakers' armchairs facing the audience, in the plan's angled style (footprint, height, raised by the stage)
  const stageChairs = map.objects.filter(o => o.t === 'stagechair')
  function drawShutDoor([x0, y0, x1, y1]) {
    /* a wooden door filling the doorway on the wall face, with a padlock in the middle */
    const w = x1 - x0,
      h = y1 - y0 - 2,
      y = y0 + 4,
      g = ctx.createLinearGradient(x0, y, x1, y)
    g.addColorStop(0, '#9a7754')
    g.addColorStop(1, '#7d5c3e')
    ctx.save()
    ctx.fillStyle = g
    ctx.fillRect(x0, y, w, h - 4)
    ctx.strokeStyle = 'rgba(60,40,24,.55)'
    ctx.lineWidth = 1
    ctx.strokeRect(x0 + 5.5, y + 5.5, w / 2 - 8, h - 15)
    ctx.strokeRect(x0 + w / 2 + 2.5, y + 5.5, w / 2 - 8, h - 15)
    ctx.fillStyle = 'rgba(0,0,0,.18)'
    ctx.fillRect(x0 + w / 2 - 0.5, y, 1, h - 4)
    const cx = x0 + w / 2,
      cy = y + h / 2 - 1
    ctx.strokeStyle = '#3b4148'
    ctx.lineWidth = 2.2
    ctx.beginPath()
    ctx.arc(cx, cy - 3, 4.2, Math.PI, 0)
    ctx.lineTo(cx + 4.2, cy)
    ctx.moveTo(cx - 4.2, cy - 3)
    ctx.lineTo(cx - 4.2, cy)
    ctx.stroke()
    ctx.fillStyle = '#e8b04b'
    ctx.beginPath()
    ctx.roundRect(cx - 6.5, cy - 1, 13, 10, 2)
    ctx.fill()
    ctx.fillStyle = '#7a5a1e'
    ctx.beginPath()
    ctx.arc(cx, cy + 3, 1.6, 0, 7)
    ctx.fill()
    ctx.fillRect(cx - 0.7, cy + 3, 1.4, 3.5)
    ctx.restore()
  }
  function drawStageChair(o) {
    const z0 = o.z0 || 0,
      box = (x, y, w, d, z, top, front, r) => {
        ctx.fillStyle = front
        ctx.beginPath()
        ctx.roundRect(x, y + d - z0 - z, w, z, r)
        ctx.fill()
        ctx.fillStyle = top
        ctx.beginPath()
        ctx.roundRect(x, y - z0 - z, w, d, r)
        ctx.fill()
      }
    const { cx, cy } = o
    ctx.save()
    ctx.fillStyle = 'rgba(26,30,35,.22)'
    ctx.beginPath()
    ctx.roundRect(cx - 17, cy - 14 - z0, 44, 36, 8)
    ctx.fill() // shadow on the stage
    box(cx - 20, cy - 18, 40, 10, 30, '#5a6a7f', '#47546a', 5) // backrest, behind the speaker
    box(cx - 20, cy - 18, 40, 36, 15, '#5f7086', '#445166', 8)
    ctx.fillStyle = '#7a8ca3'
    ctx.beginPath()
    ctx.roundRect(cx - 13, cy - 26 - z0, 26, 20, 5)
    ctx.fill() // cushion
    ctx.fillStyle = 'rgba(255,255,255,.12)'
    ctx.beginPath()
    ctx.roundRect(cx - 10, cy - 24 - z0, 20, 4, 2)
    ctx.fill()
    ctx.restore()
  }
  // Avenue Rush: a sit-down arcade racer in the café (o.n cabinets side by side, default 2), facing the viewer, a bucket seat in front of each
  const raceCabs = map.objects.filter(o => o.t === 'race' && o.rect && o.seats)
  function drawRaceCab(o, now) {
    const [x, y, w, d] = o.rect,
      Z = o.z || 54,
      live = Games.playing('race'),
      t = reduceMotion ? 0 : now / 1000,
      n = o.n || 2,
      cw = (w - 10 * (n - 1)) / n
    ctx.save()
    ctx.fillStyle = 'rgba(20,24,30,.22)'
    ctx.beginPath()
    ctx.roundRect(x - 4, y + 4, w + 8, d + 4, 8)
    ctx.fill() // floor shadow
    for (let i = 0; i < n; i++) {
      const x0 = x + i * (cw + 10),
        top = y - Z,
        fy = y + d - Z
      ctx.fillStyle = '#2b3146'
      ctx.beginPath()
      ctx.roundRect(x0, top, cw, d, 6)
      ctx.fill() // top face
      const g = ctx.createLinearGradient(0, fy, 0, fy + Z)
      g.addColorStop(0, '#20263a')
      g.addColorStop(1, '#141826')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.roundRect(x0, fy, cw, Z, [2, 2, 6, 6])
      ctx.fill() // front face
      ctx.fillStyle = '#ff7a2f'
      ctx.fillRect(x0, fy + 4, 3, Z - 10)
      ctx.fillRect(x0 + cw - 3, fy + 4, 3, Z - 10) // side light strips
      ctx.fillStyle = '#0d0f17'
      ctx.beginPath()
      ctx.roundRect(x0 + 5, fy + 2, cw - 10, 9, 3)
      ctx.fill() // marquee
      ctx.font = `italic 800 ${Math.min(6.5, cw / 10.5).toFixed(2)}px -apple-system,"Segoe UI",sans-serif`
      ctx.textAlign = 'center'
      ctx.fillStyle = live ? `rgba(255,140,70,${0.75 + 0.25 * Math.sin(t * 6)})` : '#ff8a45'
      ctx.fillText('AVENUE RUSH', x0 + cw / 2, fy + 9)
      const sx = x0 + 6,
        sy = fy + 14,
        sw = cw - 12,
        sh = 22 // the screen: a little road rushing towards you
      const sk = ctx.createLinearGradient(0, sy, 0, sy + sh)
      sk.addColorStop(0, '#5aa6f0')
      sk.addColorStop(0.5, '#cfe6f6')
      sk.addColorStop(0.5, '#7d838c')
      sk.addColorStop(1, '#5a5f68')
      ctx.fillStyle = sk
      ctx.beginPath()
      ctx.roundRect(sx, sy, sw, sh, 3)
      ctx.fill()
      ctx.save()
      ctx.beginPath()
      ctx.roundRect(sx, sy, sw, sh, 3)
      ctx.clip()
      ctx.fillStyle = '#9aa7b6'
      ;[
        [0.08, 6],
        [0.2, 9],
        [0.72, 8],
        [0.86, 5],
      ].forEach(([u, h]) => ctx.fillRect(sx + sw * u, sy + sh / 2 - h, 4, h)) // skyline
      ctx.fillStyle = '#3f444c'
      ctx.beginPath()
      ctx.moveTo(sx + sw / 2 - 2, sy + sh / 2)
      ctx.lineTo(sx + sw / 2 + 2, sy + sh / 2)
      ctx.lineTo(sx + sw - 2, sy + sh)
      ctx.lineTo(sx + 2, sy + sh)
      ctx.fill()
      ctx.fillStyle = '#f2f2ee'
      for (let k = 0; k < 3; k++) {
        const u = (t * (live ? 1.6 : 0.6) + k / 3 + i * 0.17) % 1,
          yy = sy + sh / 2 + (u * u * sh) / 2
        ctx.fillRect(sx + sw / 2 - 0.5 - u, yy, 1 + u * 2, 1 + u * 2.5)
      }
      ctx.fillStyle = i ? '#2563eb' : '#ff5a1f'
      ctx.beginPath()
      ctx.roundRect(sx + sw / 2 - 5 + Math.sin(t * 1.3 + i) * 4, sy + sh - 7, 10, 5, 2)
      ctx.fill()
      ctx.restore()
      ctx.fillStyle = `rgba(150,200,255,${live ? 0.18 : 0.08})`
      ctx.fillRect(sx, sy, sw, 3) // glass glint
      ctx.strokeStyle = '#8a93a8'
      ctx.lineWidth = 2.2
      ctx.beginPath()
      ctx.arc(x0 + cw / 2, fy + Z - 9, 6, Math.PI * 1.05, Math.PI * 1.95)
      ctx.stroke() // wheel
    }
    ctx.restore()
  }
  function drawRaceSeats(o) {
    const [x, y, w, d] = o.seats,
      n = o.n || 2,
      cw = (o.rect[2] - 10 * (n - 1)) / n
    ctx.save()
    for (let i = 0; i < n; i++) {
      const cx = o.rect[0] + i * (cw + 10) + cw / 2,
        sw = 30
      ctx.fillStyle = 'rgba(20,24,30,.2)'
      ctx.beginPath()
      ctx.ellipse(cx, y + d - 2, 18, 6, 0, 0, 7)
      ctx.fill()
      ctx.fillStyle = '#1b1f2b'
      ctx.beginPath()
      ctx.roundRect(cx - sw / 2, y - 6, sw, d - 6, 7)
      ctx.fill() // cushion
      ctx.fillStyle = '#2a3042'
      ctx.beginPath()
      ctx.roundRect(cx - sw / 2, y + d - 30, sw, 9, 5)
      ctx.fill() // backrest top
      const g = ctx.createLinearGradient(0, y + d - 22, 0, y + d)
      g.addColorStop(0, '#232838')
      g.addColorStop(1, '#151925')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.roundRect(cx - sw / 2, y + d - 22, sw, 22, [2, 2, 7, 7])
      ctx.fill() // backrest, its back to you
      ctx.fillStyle = '#ff7a2f'
      ctx.fillRect(cx - 2, y + d - 21, 4, 19) // racing stripe
    }
    void x
    void w
    ctx.restore()
  }
  function drawPingLabel(now) {
    // hover: a warm outline around the table (the hover hint itself comes from games.js); no floating label, the paddles say enough
    raceCabs.forEach(o => {
      if (hoverGame !== o.t) return
      const [x0, y0] = o.rect,
        w = o.rect[2],
        y1 = o.seats[1] + o.seats[3],
        top = y0 - (o.z || 0),
        a = 0.55 + Math.sin(now / 260) * 0.2
      ctx.save()
      ctx.strokeStyle = `rgba(255,209,102,${a + 0.25})`
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.roundRect(x0 - 6, top - 6, w + 12, y1 - top + 10, 9)
      ctx.stroke()
      ctx.restore()
    })
    ppTables.forEach(o => {
      const [x0, y0f, w, d] = o.rect,
        y0 = y0f - (o.z || 0)
      if (hoverGame !== o.t) return
      const a = 0.55 + Math.sin(now / 260) * 0.2
      ctx.save()
      ctx.strokeStyle = `rgba(255,209,102,${a + 0.25})`
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.roundRect(x0 - 5, y0 - 5, w + 10, d + (o.z || 0) + 10, 8)
      ctx.stroke()
      ctx.restore()
    })
  }
  function drawHover(now) {
    // detail view: a soft glow on the seat or desk under the pointer, no text
    if (!ptr || drag) return
    const tx = Math.floor(ptr.x / T),
      ty = Math.floor(ptr.y / T),
      s = seatAt.get(ty * map.cols + tx),
      dk =
        !s &&
        deskUnder(
          ptr
        ) /* the desk you see under the pointer (its top face), so every seat's desk gets its own highlight */
    if (!s && !dk) return
    if (s && occupantOf(s)) return
    const p = me()
    if (p && p.sit && s && Math.floor(p.x / T) === tx && Math.floor(p.y / T) === ty) return
    const dr = dk && dk.rect,
      x = s ? (s.px !== undefined ? s.px - 17 : s.tx * T) : dr ? dr[0] : dk.x * T,
      y = s ? (s.py !== undefined ? s.py - 17 : s.ty * T) : dr ? dr[1] - 24 : dk.y * T,
      w = s ? (s.px !== undefined ? 34 : T) : dr ? dr[2] : dk.w * T,
      h = s ? (s.px !== undefined ? 34 : T) : dr ? dr[3] + 24 : dk.h * T,
      a = 0.55 + Math.sin(now / 260) * 0.2
    ctx.save()
    ctx.strokeStyle = `rgba(255,209,102,${a + 0.25})`
    ctx.lineWidth = 2
    ctx.fillStyle = `rgba(255,209,102,${a * 0.22})`
    ctx.beginPath()
    ctx.roundRect(x - 3, y - 3, w + 6, h + 6, 8)
    ctx.fill()
    ctx.stroke()
    ctx.restore()
    /* no text: the highlight is enough; double-click sits */
  }

  function drawMini() {
    const cw = mini.width,
      ch = mini.height,
      s = Math.min(cw / MW, ch / MH),
      ox = (cw - MW * s) / 2,
      oy = (ch - MH * s) / 2
    mctx.clearRect(0, 0, cw, ch)
    map.rooms.forEach(r => {
      mctx.fillStyle = r.accent + (myRoom === r.id ? '77' : '33')
      mctx.beginPath()
      mctx.roundRect(ox + r.x * T * s, oy + r.y * T * s, r.w * T * s, r.h * T * s, 6)
      mctx.fill()
      mctx.strokeStyle = r.accent + '99'
      mctx.lineWidth = 2
      mctx.stroke()
      mctx.fillStyle = 'rgba(255,255,255,.75)'
      mctx.font = '600 15px -apple-system,sans-serif'
      mctx.textAlign = 'center'
      mctx.fillText(r.name, ox + (r.x + r.w / 2) * T * s, oy + (r.y + r.h / 2) * T * s + 5)
    })
    players.forEach(q => {
      mctx.fillStyle = q.id === myId ? '#fff' : '#ffd27a'
      mctx.beginPath()
      mctx.arc(ox + q.rx * s, oy + q.ry * s, q.id === myId ? 7 : 5, 0, 7)
      mctx.fill()
      if (q.id === myId) {
        mctx.strokeStyle = '#6c8cff'
        mctx.lineWidth = 3
        mctx.stroke()
      }
    })
    mctx.strokeStyle = 'rgba(255,255,255,.55)'
    mctx.lineWidth = 2
    mctx.strokeRect(
      ox + (cam.x - W / 2 / cam.z) * s,
      oy + (cam.y - H / 2 / cam.z) * s,
      (W / cam.z) * s,
      (H / cam.z) * s
    )
  }
  mini.onclick = e => {
    const b = mini.getBoundingClientRect(),
      s = Math.min(mini.width / MW, mini.height / MH),
      ox = (mini.width - MW * s) / 2,
      oy = (mini.height - MH * s) / 2
    const x = (((e.clientX - b.left) / b.width) * mini.width - ox) / s,
      y = (((e.clientY - b.top) / b.height) * mini.height - oy) / s
    const nt = performance.now()
    if (nt - (mini._t || 0) < 400) walkTo(Math.floor(x / T), Math.floor(y / T))
    else {
      cam.free = true
      cam.x = x
      cam.y = y
    }
    mini._t = nt
  }

  // ---- rooms & UI ----------------------------------------------------------
  function enterRoom(rid) {
    myRoom = rid
    const r = ROOMS[rid]
    if (r) addSys(`You entered ${r.name}`) /* no toast: the room pill already says where you are */
    $('chatInput').placeholder = r ? `Message ${r.name}…` : 'Message this room…'
    clearPending()
    $('log').innerHTML = ''
    {
      const p = me()
      if (p) send({ t: 'move', x: p.x, y: p.y })
    }
    /* the throttled step through the door can be up to 45 ms behind: without it the server answers chathist for the corridor */ send(
      { t: 'chathist' }
    )
    /* each room has its own chat */ ui()
    syncPeers()
    Meetings.onRoom(rid)
  }
  const inMyRoom = () => [...players.values()].filter(p => myRoom && roomIdAt(p.x, p.y) === myRoom)

  // ---- meetings -------------------------------------------------------------
  // Public rooms: a meeting starts when people come within MEET_IN of each other (sitting or standing) and ends once they drift past MEET_OUT.
  // The gap between the two is hysteresis, so a call doesn't flap on/off at the edge. Groups chain: if A is near B and B is near C, all three are in one meeting.
  // Private rooms (offices, meeting rooms) stay one room-wide meeting. This one function drives the group pill, the video tiles AND the calls.
  const MEET_IN = 80,
    MEET_OUT = 112 // px: 2.5 / 3.5 tiles
  let linked = new Set() // "a-b" keys of pairs that are currently close
  function meetingGroups() {
    const ps = [...players.values()],
      grp = new Map(),
      next = new Set()
    ps.forEach(q => grp.set(q.id, [q]))
    for (let i = 0; i < ps.length; i++)
      for (let j = i + 1; j < ps.length; j++) {
        const a = ps[i],
          b = ps[j],
          k = a.id < b.id ? a.id + '-' + b.id : b.id + '-' + a.id
        if (
          offCall(a) ||
          offCall(b) ||
          roomIdAt(a.x, a.y) !== roomIdAt(b.x, b.y) ||
          Math.hypot(a.x - b.x, a.y - b.y) >= (linked.has(k) ? MEET_OUT : MEET_IN)
        )
          continue
        next.add(k)
        const ga = grp.get(a.id),
          gb = grp.get(b.id)
        if (ga !== gb)
          gb.forEach(m => {
            ga.push(m)
            grp.set(m.id, ga)
          })
      }
    linked = next
    tableCall(ps, grp)
    return grp
  }
  // Table tennis voice zone: while a match is on, the two players and everyone standing around the table (same room,
  // within TT_IN tiles of its edge; out past TT_OUT) are one call, so players hear each other and the crowd can cheer.
  // The Avenue Rush booth has its own zone: while a race is on, racers and the crowd around the booth are one call.
  let ttIn = new Set()
  const ZONES = [
    ['pingpong', 5, 6],
    ['race', 4, 5],
  ]
    .map(([t, IN, OUT]) => {
      const o = map.objects.find(q => q.t === t)
      return (
        o && {
          t,
          o,
          IN,
          OUT,
          room: roomIdAt((o.x + o.w / 2) * T, (o.y + o.h / 2) * T),
          ids: new Set(),
        }
      )
    })
    .filter(Boolean)
  const zTiles = (o, q) => {
    const px = q.x / T,
      py = q.y / T
    return Math.hypot(
      Math.max(o.x - px, 0, px - (o.x + o.w)),
      Math.max(o.y - py, 0, py - (o.y + o.h))
    )
  }
  function tableCall(ps, grp) {
    const all = new Set(),
      anchors = []
    ZONES.forEach(z => {
      if (!Games.voice(z.t)) {
        z.ids = new Set()
        return
      }
      const zone = ps.filter(
        q =>
          !offCall(q) &&
          roomIdAt(q.x, q.y) === z.room &&
          zTiles(z.o, q) < (z.ids.has(q.id) ? z.OUT : z.IN)
      )
      z.ids = new Set(zone.map(q => q.id))
      if (zone.length < 2) return
      anchors.push(zone[0].id)
      const g = grp.get(zone[0].id)
      zone.slice(1).forEach(q => {
        const o = grp.get(q.id)
        if (o !== g)
          o.forEach(m => {
            g.push(m)
            grp.set(m.id, g)
          })
      })
    })
    /* anyone chained into a game call by standing close to its crowd is in that call too, so the game rules (listeners, talker limit, voice only) hold for all of them */
    anchors.forEach(id => grp.get(id).forEach(m => all.add(m.id)))
    ttIn = all
  }
  const inTableCall = () => ttIn.has(myId) && ttIn.size > 1
  /* Game voice for a crowd (13+ people round the games: a big all-to-all call would fall over). Calls are mesh, so around a
     game only the players and up to TALKERS others send their voice; everyone else listens and sends nothing. Game calls are voice
     only, and two people who both send nothing never open a connection, so 20 listeners cost each player 20 small audio streams,
     not a 20-way video call. The server holds the same talker limit (office.ts GAME_TALKERS). */
  const TALKERS = 4,
    SEND_HOLD = 20000 /* a connection stays up this long after someone mutes, so tap-to-talk does not reconnect every time */
  const gamePlayers = () => {
    const s = new Set()
    ZONES.forEach(z => {
      if (Games.voice(z.t)) Games.seated(z.t).forEach(id => s.add(id))
    })
    return s
  } /* players of either game: with both games on, the two crowds can chain into one call */
  const amPlayer = () => ZONES.some(z => Games.seated(z.t).includes(myId) && Games.voice(z.t))
  const crowdTalkers = () => {
    const pl = gamePlayers()
    return [...players.values()].filter(
      q => q.id !== myId && ttIn.has(q.id) && q.mic && !pl.has(q.id)
    ).length
  }
  const sentAt = new Map() /* id -> last time that person was sending (mic, camera or screen) */
  const sends = q => !!(q && (q.mic || q.cam || q.scr))
  /* where the crowd rule applies: a game call, or anywhere in a room with a game (between races the crowd is still standing there) */
  const crowdRule = () => inTableCall() || ZONES.some(z => z.room === myRoom)
  function needsLink(q, now) {
    if (!crowdRule()) return true
    const pl = gamePlayers()
    if (pl.has(myId) || pl.has(q.id)) return true
    if (media.audio || media.video || media.screen || now - (sentAt.get(myId) || 0) < SEND_HOLD)
      return true
    return (
      sends(q) ||
      now - (sentAt.get(q.id) || 0) < SEND_HOLD ||
      (pcs.get(q.id) && pcs.get(q.id).pc.connectionState === 'connecting')
    )
  }
  function talkFull() {
    toast(`${TALKERS} people are already talking. Try again in a moment.`, {
      icon: 'micOff',
      key: 'talkfull',
    })
  }
  let ttMic = false // the mic came on once for this table call; muting after that sticks until you leave
  function myMeeting() {
    // everyone I'm in a meeting with, including me
    const p = me()
    if (!p) return []
    if (offCall(p)) return [p]
    const r = ROOMS[roomIdAt(p.x, p.y)]
    return r && r.private ? inMyRoom().filter(q => !offCall(q)) : meetingGroups().get(p.id) || [p]
  }
  let meet = { ids: [], priv: false }
  function trackMeeting() {
    // toast when a meeting starts / grows / ends, and refresh the tiles
    const p = me()
    if (!p) return
    const r = ROOMS[roomIdAt(p.x, p.y)],
      priv = !!(r && r.private),
      now = myMeeting(),
      ids = now.map(q => q.id).sort((a, b) => a - b),
      key = ids.join(',')
    if (key === meet.ids.join(',') && priv === meet.priv) return
    if (inTableCall()) {
      if (!ttMic) {
        ttMic = true /* players join talking; the crowd joins as listeners and taps the mic to talk. Game calls are voice only */
        if (media.video) toggleMedia('video')
        if (!amPlayer() && media.audio)
          toggleMedia('audio') /* players: syncPeers turns their mic on */
      }
    } else ttMic = false
    const prev = meet
    meet = { ids, priv }
    ui()
    pcs.forEach(({ pc }) => {
      if (pc.connectionState === 'connected') capSenders(pc)
    }) // the cap follows the call size
    if (priv || prev.priv) return // rooms already announce themselves
    const others = now.filter(q => q.id !== myId),
      fresh = others.filter(q => !prev.ids.includes(q.id)).map(q => `<b>${esc(q.name)}</b>`)
    if (inTableCall()) {
      if (prev.ids.length <= 1 && others.length)
        toast(
          amPlayer() ? 'Game call: everyone round the table hears you' : 'Listening to the game',
          { tone: 'success', icon: 'headphones', key: 'gamecall' }
        )
      return
    } /* a crowd comes and goes: no toast per person */
    if (prev.ids.length <= 1 && others.length)
      toast(`Call with ${fresh.join(', ')}`, { tone: 'success', icon: 'headphones' })
    else if (fresh.length)
      toast(`${fresh.join(', ')} joined`, { tone: 'success', icon: 'headphones' })
    else if (prev.ids.length > 1 && !others.length) toast('Call ended', { icon: 'headphones' })
  }

  let uiTimer = 0
  const ui = () => {
    clearTimeout(uiTimer)
    uiTimer = setTimeout(renderUI, 40)
  }
  function renderUI() {
    const p = me()
    if (!p) return
    const r = ROOMS[myRoom]
    $('dockAvatar').src = portrait(p)
    $('dockDot').className = 'status-dot ' + p.presence
    if (r) {
      $('roomName').textContent = r.name
      $('roomDot').style.background = r.accent
    }
    const here = inMyRoom(),
      rr = recRooms[myRoom],
      canRec = recOn && recCan && REC_ROOMS.includes(myRoom)
    $('roomCount').textContent = here.length
    $('roomFaces').innerHTML = here
      .slice(0, 3)
      .map(q => `<img src="${portrait(q)}" alt="">`)
      .join('')
    /* recording lives in the room pill for everyone in the room: red dot + timer, nothing else (chrome v1) */
    $('roomPill').classList.toggle('rec', !!rr)
    ;['roomFaces', 'roomCount'].forEach(id => $(id).classList.toggle('hidden', !!rr))
    ;['recSep', 'recDot', 'recTime'].forEach(id => $(id).classList.toggle('hidden', !rr))
    $('roomPill').setAttribute(
      'aria-label',
      `${r ? r.name : 'Room'}, ${rr ? 'recording' : here.length + (here.length === 1 ? ' person' : ' people')}`
    )
    tickRec()
    $('btnMic').setAttribute('aria-pressed', !!media.audio)
    $('btnCam').setAttribute('aria-pressed', !!media.video)
    $('btnSit').setAttribute('aria-pressed', !!p.sit)
    $('btnMic').className = 'd-btn ' + (media.audio ? 'live' : 'off')
    Games.micState(!!media.audio)
    $('btnMic').innerHTML = icon(media.audio ? 'mic' : 'micOff', 20)
    $('btnCam').className = 'd-btn ' + (media.video ? 'live' : 'off')
    $('btnCam').innerHTML = icon(media.video ? 'cam' : 'camOff', 20)
    {
      const inMeet = myMeeting().length > 1
      $('btnScr').classList.toggle('hidden', !canShareScreen || (!inMeet && !media.screen))
      $('btnScr').classList.toggle('live', !!media.screen)
      $('btnScr').classList.toggle('off', !media.screen)
      $('btnScr').setAttribute('aria-pressed', String(!!media.screen))
      $('btnScr').setAttribute('aria-label', media.screen ? 'Stop sharing screen' : 'Share screen')
      setHTML($('btnScr'), icon('screen', 20))
    }
    const priv = r && r.private,
      lk = !!(r && locks[myRoom])
    $('btnLock').classList.toggle('hidden', !priv)
    setHTML(
      $('btnLock'),
      icon(lk ? 'lock' : 'unlock', 16) + `<span class="lbl">${lk ? 'Unlock' : 'Lock'}</span>`
    )
    $('btnLock').setAttribute('aria-pressed', String(lk))
    $('btnLock').setAttribute('aria-label', lk ? 'Unlock room' : 'Lock room')
    $('btnRec').classList.toggle(
      'hidden',
      !canRec || !!rr
    ) /* while recording, Stop lives in the room menu */
    $('actGroup').classList.toggle(
      'empty',
      ![...$('actGroup').children].some(b => !b.classList.contains('hidden'))
    )
    if (menuOpen) refreshMenu()
    renderTiles(tileFolk())
    renderStage(myMeeting())
    if (PHONE) renderPhone()
    if (panel === 'people') renderPeople()
    if (panel === 'rooms') renderRooms()
    $('btnSit').classList.toggle('on', !!p.sit)
    $('btnSit').removeAttribute('title')
    const dk = p.sit ? deskOfPlayer(p) : null,
      cl = dk && claims[dk.id],
      mineD = isMine(cl)
    $('btnDesk').classList.add('hidden')
    /* desks are given out by moderators in Customize desk: no claim button */ $(
      'btnDesk'
    ).textContent = mineD ? 'Unclaim desk' : 'Claim desk'
    $('btnDesk').dataset.desk = dk ? dk.id : ''
    $('btnDesk').dataset.a = mineD ? 'unclaim' : 'claim'
  }

  /* a game crowd shows tiles only for the players and whoever is talking (and you), not 20 listeners */
  function tileFolk() {
    const here = myMeeting()
    if (!inTableCall()) return here
    const pl = gamePlayers()
    return here.filter(q => q.id === myId || pl.has(q.id) || q.mic)
  }
  const tilesLift = () => {
    const t = $('tiles')
    return t && t.offsetHeight ? (t.offsetHeight + 40) / 2 / cam.z : 0
  } // with the video strip open, keep yourself (and your group's pill) in the clear space below it
  // video tiles
  $('tilesToggle').onclick = () => {
    store.set('vo-tiles-collapsed', !store.get('vo-tiles-collapsed', false))
    renderUI()
  } // collapse or expand the video strip, remembered on this device
  const tiles = new Map()
  /* with a game open, the call tiles move into its overlay as a strip down the right side; the game card keeps the rest, so nothing covers the table */
  const tilesHome = document.createComment('tiles')
  let stripBack = null
  function stripTo(back) {
    const t = $('tiles')
    if (!tilesHome.parentNode) t.before(tilesHome)
    if (back) {
      stripBack = back
      back.append(t)
      t.classList.add('side')
    } else {
      stripBack = null
      t.classList.remove('side')
      tilesHome.after(t)
    }
    renderUI()
  }
  function renderTiles(here) {
    const show =
      here.length > 1 ||
      !!media.video ||
      here.some(q => q.id !== myId && q.cam) ||
      (PHONE && phoneInCall())
    /* tiles appear once a meeting exists (private room, or people close together) or a camera is on */ $(
      'tiles'
    ).classList.toggle('hidden', !show)
    if (stripBack) stripBack.classList.toggle('has-strip', show)
    {
      const tg = $('tilesToggle'),
        col = !!store.get('vo-tiles-collapsed', false)
      tg.classList.toggle('hidden', !show)
      $('tiles').classList.toggle('collapsed', col)
      tg.textContent = col ? `Show video (${here.length})` : 'Hide video'
      tg.setAttribute('aria-expanded', String(!col))
    }
    const ids = new Set(show ? here.map(q => q.id) : [])
    tiles.forEach((t, id) => {
      if (!ids.has(id)) {
        t.el.remove()
        tiles.delete(id)
      }
    })
    const order = []
    here
      .sort((a, b) => (a.id === myId ? -1 : b.id === myId ? 1 : a.id - b.id))
      .forEach(q => {
        if (!ids.has(q.id)) return
        let t = tiles.get(q.id)
        if (!t) {
          const el = document.createElement('div')
          el.className = 'tile'
          el.innerHTML =
            '<video autoplay playsinline muted></video><div class="ph"><img alt=""></div><div class="nm"><span></span></div><div class="tile-top">' +
            (q.id === myId ? '' : '<input class="vol" type="range" min="0" max="100" step="5">') +
            '<button class="mute-btn hidden" type="button">Mute</button></div>'
          /* one row: volume on the left, Mute on the right, so they can never overlap */ $(
            'tiles'
          ).appendChild(el)
          t = {
            el,
            v: el.querySelector('video'),
            img: el.querySelector('img'),
            nm: el.querySelector('.nm'),
            mb: el.querySelector('.mute-btn'),
            vol: el.querySelector('.vol'),
          }
          t.mb.onclick = e => {
            e.stopPropagation()
            send({ t: 'mute', id: q.id })
          }
          if (t.vol) {
            t.vol.value = Math.round(volFor(q.id) * 100)
            t.vol.setAttribute('aria-label', `Volume for ${q.name}`)
            ;['pointerdown', 'click', 'keydown'].forEach(ev =>
              t.vol.addEventListener(ev, e => e.stopPropagation())
            )
            t.vol.oninput = () => {
              const v = +t.vol.value,
                who = players.get(q.id)
              if (who) store.set(volKey(who), v)
              t.vol.style.setProperty('--v', v + '%')
              applyVol(q.id)
            }
            t.vol.style.setProperty('--v', t.vol.value + '%')
          }
          if (q.id === myId) {
            t.v.muted = true
            t.v.classList.add('mirror')
          }
          tiles.set(q.id, t)
        }
        const isMe = q.id === myId,
          stream = isMe
            ? media.video
              ? new MediaStream([media.video])
              : null
            : pcs.get(q.id)?.stream
        if (isMe) {
          if (t.v.srcObject?.getVideoTracks?.()[0] !== media.video) t.v.srcObject = stream
        } else if (stream && t.v.srcObject !== stream) t.v.srcObject = stream
        const camOn = isMe ? !!media.video : q.cam
        t.v.style.display = camOn ? '' : 'none'
        t.el.querySelector('.ph').style.display = camOn ? 'none' : ''
        const ps = portrait(q)
        if (t.ps !== ps) {
          t.ps = ps
          t.img.src = ps
        }
        const muted = isMe ? !media.audio : !q.mic
        const nk = (muted ? 'm' : 'u') + (isMe ? 'You' : q.name)
        if (t.nk !== nk) {
          t.nk = nk
          t.nm.className = 'nm' + (muted ? ' muted' : '')
          t.nm.innerHTML =
            icon(muted ? 'micOff' : 'mic', 13) + `<span>${esc(isMe ? 'You' : q.name)}</span>`
        }
        t.mb.classList.toggle('hidden', !(canMute && !isMe && q.mic))
        t.mb.setAttribute('aria-label', `Mute ${q.name}`)
        order.push(t.el)
      })
    /* only touch the DOM when the order really changed: re-appending a node replays its pop-in animation, which made the tiles flash every refresh */
    const box = $('tiles')
    if (box.children.length !== order.length || order.some((el, i) => box.children[i] !== el))
      order.forEach(el => box.appendChild(el))
  }

  // ---- shared screen: one stage under the video strip; everyone in the meeting sees it ----
  let stageId = 0,
    stageSrc = null,
    scrAlone = 0
  const stageBig = on => {
    if (typeof resetZoom === 'function') setTimeout(resetZoom)
    const st = $('stage')
    const big = on === undefined ? !st.classList.contains('big') : !!on
    st.classList.toggle('big', big && !st.classList.contains('hidden'))
    setHTML($('stageSize'), icon(st.classList.contains('big') ? 'shrink' : 'expand', 18))
    $('stageSize').setAttribute(
      'aria-label',
      st.classList.contains('big') ? 'View smaller' : 'View larger'
    )
  }
  $('stageSize').onclick = () => {
    landBig = false
    stageBig()
  }
  $('stage').querySelector('video').ondblclick = () => {
    if (!PHONE) stageBig()
  }
  /* Pinch (or a trackpad pinch) zooms into a shared screen and one finger pans it; a double tap zooms in or back out. On a phone,
     turning it sideways shows the screen full size, and turning it back returns to the call. */
  const zoom = { s: 1, x: 0, y: 0 },
    touches = new Map()
  let pinch = null,
    lastTap = 0,
    landBig = false
  const applyZoom = () => {
    const st = $('stage'),
      v = st.querySelector('video'),
      w = st.clientWidth,
      h = st.clientHeight
    zoom.s = Math.min(6, Math.max(1, zoom.s))
    zoom.x = Math.min(0, Math.max(w - w * zoom.s, zoom.x))
    zoom.y = Math.min(0, Math.max(h - h * zoom.s, zoom.y))
    v.style.transformOrigin = '0 0'
    v.style.transform = zoom.s > 1.01 ? `translate(${zoom.x}px,${zoom.y}px) scale(${zoom.s})` : ''
    st.classList.toggle('zoomed', zoom.s > 1.01)
  }
  const resetZoom = () => {
    zoom.s = 1
    zoom.x = 0
    zoom.y = 0
    applyZoom()
  }
  const scrZoomAt = (s, cx, cy) => {
    const r = $('stage').getBoundingClientRect(),
      px = cx - r.left,
      py = cy - r.top,
      k = Math.min(6, Math.max(1, s)) / zoom.s
    zoom.x = px - (px - zoom.x) * k
    zoom.y = py - (py - zoom.y) * k
    zoom.s *= k
    applyZoom()
  }
  {
    const st = $('stage')
    st.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
      try {
        st.setPointerCapture(e.pointerId)
      } catch {}
      if (touches.size === 2) {
        const [a, b] = [...touches.values()]
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s: zoom.s }
      }
    })
    st.addEventListener('pointermove', e => {
      const t = touches.get(e.pointerId)
      if (!t) return
      const dx = e.clientX - t.x,
        dy = e.clientY - t.y
      t.x = e.clientX
      t.y = e.clientY
      if (touches.size >= 2 && pinch) {
        const [a, b] = [...touches.values()]
        scrZoomAt(
          (pinch.s * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.d,
          (a.x + b.x) / 2,
          (a.y + b.y) / 2
        )
      } else if (touches.size === 1 && zoom.s > 1.01) {
        zoom.x += dx
        zoom.y += dy
        applyZoom()
      }
    })
    const up = e => {
      if (!touches.delete(e.pointerId)) return
      if (touches.size < 2) pinch = null
      if (e.type === 'pointerup' && e.pointerType === 'touch' && !touches.size) {
        const t = performance.now()
        if (t - lastTap < 300) {
          lastTap = 0
          if (zoom.s > 1.01) resetZoom()
          else scrZoomAt(2.5, e.clientX, e.clientY)
        } else lastTap = t
      }
    }
    st.addEventListener('pointerup', up)
    st.addEventListener('pointercancel', up)
    st.addEventListener(
      'wheel',
      e => {
        if (!e.ctrlKey && zoom.s <= 1.01) return
        e.preventDefault()
        if (e.ctrlKey) scrZoomAt(zoom.s * Math.exp(-e.deltaY / 100), e.clientX, e.clientY)
        else {
          zoom.x -= e.deltaX
          zoom.y -= e.deltaY
          applyZoom()
        }
      },
      { passive: false }
    )
    addEventListener('resize', () =>
      setTimeout(() => {
        syncLandscape()
        applyZoom()
      }, 60)
    )
  }
  const landscape = () =>
    screen.orientation && screen.orientation.type
      ? screen.orientation.type.startsWith('landscape')
      : innerWidth > innerHeight
  function syncLandscape() {
    if (!PHONE) return
    const st = $('stage'),
      shown = !st.classList.contains('hidden')
    if (shown && landscape() && !st.classList.contains('big')) {
      landBig = true
      stageBig(true)
      resetZoom()
    } else if (landBig && (!landscape() || !shown)) {
      landBig = false
      stageBig(false)
      resetZoom()
    }
  }
  $('stageStop').onclick = () => stopScreen()
  function renderStage(here) {
    const st = $('stage'),
      v = st.querySelector('video')
    /* someone else's screen first (the one I came to see), else my own so I can see it is live */
    const other = here.find(q => q.id !== myId && q.scr && pcs.get(q.id)?.screen)
    const who = other || (media.screen ? me() : null),
      src = other
        ? pcs.get(other.id).screen
        : media.screen
          ? stageSrc && stageSrc.getVideoTracks()[0] === media.screen
            ? stageSrc
            : new MediaStream([media.screen])
          : null
    if (!who || !src) {
      if (!st.classList.contains('hidden')) {
        st.classList.add('hidden')
        st.classList.remove('big')
        v.srcObject = null
        stageSrc = null
        stageId = 0
        landBig = false
        resetZoom()
      }
      return
    }
    const wasHidden = st.classList.contains('hidden')
    st.classList.remove('hidden')
    if (v.srcObject !== src) {
      v.srcObject = src
      v.play().catch(() => {})
      resetZoom()
    }
    stageSrc = src
    if (wasHidden) syncLandscape()
    if (stageId !== who.id) {
      stageId = who.id
      st.querySelector('.stage-who').textContent =
        who.id === myId ? 'Your screen' : `${who.name}'s screen`
      stageBig(st.classList.contains('big'))
    }
    $('stageStop').classList.toggle('hidden', who.id !== myId)
    const t = $('tiles')
    st.style.top = (t.classList.contains('hidden') ? 66 : t.offsetTop + t.offsetHeight + 8) + 'px'
  }

  // drawer: people + chat
  let panel = 'map',
    unread = 0
  function setPanel(name) {
    panel = panel === name ? 'map' : name
    document
      .querySelectorAll('.rail-btn[data-panel]')
      .forEach(b => b.classList.toggle('on', b.dataset.panel === panel))
    $('drawer').classList.toggle('hidden', panel === 'map')
    $('peoplePane').classList.toggle('hidden', panel !== 'people')
    $('roomsPane').classList.toggle('hidden', panel !== 'rooms')
    $('meetingsPane').classList.toggle('hidden', panel !== 'meetings')
    $('chatPane').classList.toggle('hidden', panel !== 'chat')
    $('peopleFilter').classList.toggle('hidden', panel !== 'people')
    $('drawerTitle').textContent = {
      people: 'People',
      rooms: 'Rooms',
      meetings: 'Meetings',
      chat: 'Room chat',
    }[panel]
    if (panel === 'rooms') renderRooms()
    if (panel === 'meetings') {
      send({ t: 'mpeople' })
      Meetings.renderPanel()
    }
    if (panel === 'people') {
      renderPeople()
      loadTeam()
    }
    if (panel === 'chat') {
      unread = 0
      $('chatBadge').classList.add('hidden')
      $('log').scrollTop = 1e9
      setTimeout(() => $('chatInput').focus(), 50)
    }
    setTimeout(resize, 20)
  }
  document
    .querySelectorAll('.rail-btn[data-panel]')
    .forEach(
      b =>
        (b.onclick = () =>
          b.dataset.panel === 'map'
            ? panel !== 'map' && setPanel(panel)
            : setPanel(b.dataset.panel))
    )
  $('drawerClose').onclick = () => setPanel(panel)

  function renderRooms() {
    const all = [...players.values()]
    setHTML(
      $('roomsPane'),
      map.rooms
        .map(r => {
          const ps = all.filter(q => roomIdAt(q.x, q.y) === r.id),
            lk = !!locks[r.id],
            here = r.id === myRoom
          return `<div class="room-card${here ? ' here' : ''}${lk ? ' locked' : ''}" role="button" tabindex="0" data-room="${r.id}" style="--c:${r.accent}">
        <div class="rc-ico">${icon(r.icon || 'meeting', 20)}</div>
        <div class="rc-main"><b>${r.name}</b><small>${here ? 'You are here · ' : ''}${ps.length ? ps.length + (ps.length === 1 ? ' person' : ' people') : 'Empty'}${r.private ? (lk ? ' · Locked' : ' · Private') : ''}</small></div>
        <div class="rc-side">${lk ? `<span class="rc-lock">${icon('lock', 15)}</span>` : ''}<span class="faces">${ps
          .slice(0, 3)
          .map(q => `<img src="${portrait(q)}" alt="">`)
          .join('')}</span></div></div>`
        })
        .join('')
    )
  }
  /* Where a Rooms click walks to: the room's arrival spot, or the nearest tile in that room we can really reach when people stand in the way. A one-tile doorway with somebody in it leaves no route around them (the click did nothing), so then we walk through people, like a scheduled meeting does, to the nearest free tile inside. */
  function arrivalTile(r) {
    const p = me(),
      from = [Math.floor(p.x / T), Math.floor(p.y / T)],
      sx = r.spot[0],
      sy = r.spot[1]
    for (const pass of [0, 1]) {
      const busy = pass
          ? new Set(
              [...players.values()]
                .filter(q => q.id !== myId)
                .map(q => Math.floor(q.y / T) * map.cols + Math.floor(q.x / T))
            )
          : occupied(),
        none = new Set()
      for (let d = 0; d <= 5; d++)
        for (let y = sy - d; y <= sy + d; y++)
          for (let x = sx - d; x <= sx + d; x++) {
            if (
              Math.max(Math.abs(x - sx), Math.abs(y - sy)) !== d ||
              !tileRoom[y] ||
              tileRoom[y][x] !== r.id ||
              isBlocked(x, y) ||
              busy.has(y * map.cols + x)
            )
              continue
            if (findPath(from, [x, y], pass ? none : busy).length) {
              if (pass) ghost = true
              return [x, y]
            }
          }
    }
    return [sx, sy]
  }
  $('roomsPane').onclick = e => {
    const el = e.target.closest('.room-card')
    if (!el) return
    const r = ROOMS[el.dataset.room]
    if (r.id !== myRoom) {
      const t = arrivalTile(r)
      walkTo(t[0], t[1])
    }
  }
  $('peoplePane').onclick = e => {
    const mb = e.target.closest('[data-mute]')
    if (mb) {
      e.stopPropagation()
      send({ t: 'mute', id: +mb.dataset.mute })
      return
    }
    const el = e.target.closest('.person')
    if (!el) return
    const q = players.get(+el.dataset.id)
    if (q && q.id !== myId) showCard(q)
  }
  let team = []
  const loadTeam = () =>
    getJson('/api/team')
      .then(j => {
        team = j.team
        if (panel === 'people') renderPeople()
      })
      .catch(() => {})
  setInterval(() => {
    if (panel === 'people') loadTeam()
  }, 60000)
  const ago = at => {
    const m = Math.round((Date.now() - at) / 60000),
      d = new Date(at),
      time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    if (m < 60) return m < 2 ? 'just now' : `${m} min ago`
    if (d.toDateString() === new Date().toDateString()) return `today at ${time}`
    if (d.toDateString() === new Date(Date.now() - 864e5).toDateString())
      return `yesterday at ${time}`
    return `on ${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}`
  }
  function renderPeople() {
    const mine = me(),
      myRoomId = mine ? roomIdAt(mine.x, mine.y) : null
    const pf = ($('peopleFilter').value || '').trim().toLowerCase(),
      all = [...players.values()].filter(q => !pf || q.name.toLowerCase().includes(pf))
    let html = `<div class="grp"><span>${all.length} ${pf ? 'found' : 'online'}</span></div>`
    map.rooms.forEach(r => {
      const ps = all.filter(q => roomIdAt(q.x, q.y) === r.id)
      if (!ps.length) return
      html += `<div class="grp"><span><i style="background:${r.accent}"></i>${r.name}</span><span>${ps.length}</span></div>`
      html += ps.length
        ? ps
            .map(
              q => `<div class="person" role="button" tabindex="0" data-id="${q.id}"><div class="pa"><img src="${portrait(q)}"><i class="status-dot ${q.presence}"></i></div>
        <div><b>${esc(q.name)}${q.id === myId ? ' <span style="color:var(--muted);font-weight:400">(you)</span>' : ''}</b><small>${esc(q.status || PRESENCE[q.presence])}</small></div>
        <div class="ico">${canMute && q.mic && q.id !== myId && r.id === myRoomId ? `<button class="mute-btn" type="button" data-mute="${q.id}" title="Mute ${esc(q.name)}">Mute</button>` : ''}${q.mic ? icon('mic', 15) : `<span class="bad">${icon('micOff', 15)}</span>`}${q.cam ? icon('cam', 15) : ''}</div></div>`
            )
            .join('')
        : '<div class="empty">Nobody here</div>'
    })
    const here = new Set([...players.values()].map(q => q.oid)),
      out = team
        .filter(t => !here.has(t.oid) && (!pf || t.name.toLowerCase().includes(pf)))
        .sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0))
    if (out.length)
      html +=
        `<div class="grp"><span>Not in the office</span><span>${out.length}</span></div>` +
        out
          .map(
            t =>
              `<div class="person out"><div class="pa"><img src="${portrait(t)}" alt=""></div><div><b>${esc(t.name)}</b><small>${t.lastSeenAt ? 'Last in ' + ago(t.lastSeenAt) : 'Not been in yet'}</small></div></div>`
          )
          .join('')
    setHTML($('peoplePane'), html)
  }
  function loadHistory(h) {
    $('log').innerHTML = ''
    if (h.saved)
      addSys(
        h.msgs.length
          ? 'Messages from this meeting'
          : 'Messages here last for this meeting and clear when everyone has left'
      )
    h.msgs.forEach(x => addChat(x, true))
  }
  const DRIVE_LINKS = ['https:' + '/' + '/drive.google.com/', 'https:' + '/' + '/docs.google.com/'] // only Drive links become clickable (split so no "//" reads as a comment)
  function addChat(m, quiet) {
    if (m.by === 'office') {
      const d = document.createElement('div')
      d.className = 'sys office'
      d.textContent = m.text
      if (typeof m.link === 'string' && DRIVE_LINKS.some(p => m.link.startsWith(p))) {
        const a = document.createElement('a')
        a.href = m.link
        a.target = '_blank'
        a.rel = 'noopener noreferrer'
        a.textContent = 'Open in Google Drive'
        d.appendChild(a)
      }
      $('log').appendChild(d)
      $('log').scrollTop = 1e9
      if (!quiet && panel !== 'chat') {
        unread++
        $('chatBadge').textContent = unread
        $('chatBadge').classList.remove('hidden')
      }
      return
    }
    const mine = m.by ? m.by === myOid : m.id === myId,
      q = players.get(m.id),
      d = document.createElement('div')
    d.className = 'msg' + (mine ? ' me' : '')
    const dt = new Date(m.at || Date.now()),
      tm =
        dt.toDateString() === new Date().toDateString()
          ? dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : dt.toLocaleDateString([], { day: 'numeric', month: 'short' }) +
            ' ' +
            dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    d.innerHTML = `<img src="${q && q.oid === m.by ? portrait(q) : m.av ? portrait({ avatar: m.av }) : q ? portrait(q) : ''}"><div class="bub"><b>${esc(m.name)} <i style="font-weight:400;opacity:.55;font-size:11px;font-style:normal">${tm}</i></b></div>`
    d.querySelector('.bub').appendChild(ChatX.body(m))
    $('log').appendChild(d)
    $('log').scrollTop = 1e9
    if (!quiet && panel !== 'chat' && !mine) {
      unread++
      $('chatBadge').textContent = unread
      $('chatBadge').classList.remove('hidden')
    }
  }
  function addSys(t) {
    const d = document.createElement('div')
    d.className = 'sys'
    d.textContent = t
    $('log').appendChild(d)
    $('log').scrollTop = 1e9
  }
  $('chatForm').onsubmit = e => {
    e.preventDefault()
    if (pendingFiles.some(f => f.state === 'up')) return
    const t = $('chatInput').value.trim(),
      ready = pendingFiles.filter(f => f.state === 'ok')
    if (!t && !ready.length) return
    send({ t: 'chat', text: t, files: ready.map(f => f.meta.id) })
    $('chatInput').value = ''
    pendingFiles.forEach(f => {
      if (f.preview) URL.revokeObjectURL(f.preview)
    })
    pendingFiles = []
    drawTray()
  }
  /* ---- attachments: paperclip, drag and drop, paste ---- */
  let pendingFiles = []
  function drawTray() {
    const tray = $('chatTray')
    tray.replaceChildren()
    tray.classList.toggle('hidden', !pendingFiles.length)
    const busy = pendingFiles.some(f => f.state === 'up')
    $('btnSend').classList.toggle('busy', busy)
    $('btnSend').setAttribute('aria-busy', busy ? 'true' : 'false')
    pendingFiles.forEach(f => {
      const row = document.createElement('div')
      row.className = 'tray-item ' + f.state
      if (f.preview) {
        const im = document.createElement('img')
        im.src = f.preview
        im.alt = ''
        row.appendChild(im)
      } else {
        const ic = document.createElement('span')
        ic.className = 'af-ico'
        ic.textContent = (ChatX.extOf(f.file.name) || 'file').slice(0, 4).toUpperCase()
        row.appendChild(ic)
      }
      const t = document.createElement('span')
      t.className = 'af-t'
      const n = document.createElement('b')
      n.textContent = f.file.name
      const sm = document.createElement('small')
      sm.textContent =
        f.state === 'err'
          ? f.error
          : f.state === 'up'
            ? ChatX.sizeText(f.file.size) + ' · ' + Math.round(f.progress * 100) + '%'
            : ChatX.sizeText(f.file.size)
      t.append(n, sm)
      row.appendChild(t)
      if (f.state === 'up') {
        const bar = document.createElement('i')
        bar.className = 'bar'
        bar.style.width = Math.round(f.progress * 100) + '%'
        row.appendChild(bar)
      }
      const x = document.createElement('button')
      x.type = 'button'
      x.className = 'tray-x'
      x.setAttribute('aria-label', 'Remove ' + f.file.name)
      x.innerHTML = icon('x', 14)
      x.onclick = () => dropFile(f)
      row.appendChild(x)
      tray.appendChild(row)
    })
  }
  function dropFile(f) {
    if (f.state === 'up' && f.job) f.job.abort()
    else if (f.state === 'ok') ChatX.discard(f.meta.id)
    if (f.preview) URL.revokeObjectURL(f.preview)
    pendingFiles = pendingFiles.filter(x => x !== f)
    drawTray()
  }
  function clearPending() {
    pendingFiles.slice().forEach(dropFile)
  }
  function addFiles(list) {
    const files = [...list]
    if (!files.length) return
    if (pendingFiles.length + files.length > ChatX.MAX_FILES) {
      toast(`Up to ${ChatX.MAX_FILES} files at a time`, { tone: 'warn' })
      files.splice(Math.max(0, ChatX.MAX_FILES - pendingFiles.length))
    }
    files.forEach(file => {
      const why = ChatX.check(file)
      if (why) {
        toast(why, { tone: 'error' })
        return
      }
      const f = {
        file,
        state: 'up',
        progress: 0,
        preview: ChatX.isImage(file.type) ? URL.createObjectURL(file) : '',
      }
      f.job = ChatX.upload(file, myRoom, myOid, p => {
        f.progress = p
        drawTray()
      })
      f.job.done
        .then(meta => {
          f.meta = meta
          f.state = 'ok'
          drawTray()
        })
        .catch(err => {
          if (err.message === 'cancelled') return
          f.state = 'err'
          f.error = err.message
          toast(err.message, { tone: 'error' })
          pendingFiles = pendingFiles.filter(x => x !== f)
          if (f.preview) URL.revokeObjectURL(f.preview)
          drawTray()
        })
      pendingFiles.push(f)
    })
    drawTray()
  }
  $('btnAttach').onclick = () => $('chatFile').click()
  $('chatFile').onchange = () => {
    addFiles($('chatFile').files)
    $('chatFile').value = ''
  }
  $('chatInput').addEventListener('paste', e => {
    const fs = [...(e.clipboardData ? e.clipboardData.files : [])]
    if (!fs.length) return
    e.preventDefault()
    addFiles(
      fs.map(f =>
        f.name && f.name !== 'image.png'
          ? f
          : new File(
              [f],
              'Pasted image ' +
                new Date()
                  .toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                  .replace(':', '.') +
                '.' +
                (f.type.split('/')[1] || 'png'),
              { type: f.type }
            )
      )
    )
  })
  const hasFiles = e => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files')
  let dragDepth = 0
  window.addEventListener('dragenter', e => {
    if (!hasFiles(e)) return
    e.preventDefault()
    dragDepth++
    document.body.classList.add('drag-files')
  })
  window.addEventListener('dragover', e => {
    if (hasFiles(e)) e.preventDefault()
  })
  window.addEventListener('dragleave', e => {
    if (!hasFiles(e)) return
    dragDepth = Math.max(0, dragDepth - 1)
    if (!dragDepth) document.body.classList.remove('drag-files')
  })
  window.addEventListener('drop', e => {
    if (!hasFiles(e)) return
    e.preventDefault()
    dragDepth = 0
    document.body.classList.remove('drag-files')
    if (panel !== 'chat') setPanel('chat')
    addFiles(e.dataTransfer.files)
  })
  $('chatInput').addEventListener('keydown', e => e.stopPropagation())

  /* ---- one toast (chrome system v1): toast(text, { icon, tone, ms, key, sticky }) ----
     bottom centre just above the dock, one line, an icon and up to 2 inline actions; 3.5 s, 8 s with actions; at most 3, hover pauses.
     The old toast(html, color, ms, key) still works: the colour picks the tone. */
  const TONES = {
    info: ['info', '#a3a9c4'],
    success: ['check', '#3ddc97'],
    warn: ['alert', '#ffb35c'],
    error: ['alert', '#ff7a80'],
    rec: ['dot', '#f2555a'],
  }
  const toneOf = c =>
    ({ '#3ddc97': 'success', '#ffb35c': 'warn', '#ff5d73': 'error', '#e5484d': 'error' })[c] ||
    'info'
  const fadeToast = d => {
    if (d.classList.contains('out')) return
    clearTimeout(d._t)
    d.classList.add('out')
    setTimeout(() => d.remove(), 260)
  }
  function toast(html, o = {}, ms, key) {
    if (typeof o === 'string') o = { tone: toneOf(o), ms, key }
    const tone = TONES[o.tone] ? o.tone : 'info',
      ic = o.icon || TONES[tone][0],
      box = $('toasts')
    if (o.key) box.querySelectorAll(`.toast[data-key="${o.key}"]`).forEach(fadeToast)
    const d = document.createElement('div')
    d.className = 'toast t-' + tone
    d.style.setProperty('--c', TONES[tone][1])
    if (o.key) d.dataset.key = o.key
    if (o.sticky) d.dataset.sticky = '1'
    if (tone === 'error') d.setAttribute('role', 'alert')
    d.innerHTML = `<span class="t-ico${ic === 'dot' ? ' dot' : ic === 'spin' ? ' spin' : ''}" aria-hidden="true">${ic === 'dot' ? '' : icon(ic, 16)}</span><span class="t-txt">${html}</span>`
    const acts = d.querySelector('.t-txt .acts')
    if (acts)
      d.appendChild(acts) /* callers write their buttons into the text; they sit on the same line */
    box.appendChild(d)
    const shown = [...box.querySelectorAll('.toast:not(.out):not([data-sticky])')]
    shown.slice(0, Math.max(0, shown.length - 3)).forEach(fadeToast) /* oldest goes first */
    if (!o.sticky) {
      let left = o.ms || (acts ? 8000 : 3500),
        t0 = 0
      const run = () => {
        t0 = Date.now()
        d._t = setTimeout(() => fadeToast(d), left)
      }
      d.onmouseenter = () => {
        clearTimeout(d._t)
        left = Math.max(1000, left - (Date.now() - t0))
      }
      d.onmouseleave = run
      run()
    }
    return d
  }
  /** Closes a toast that stays until something happens (the reconnect note). */
  function dropToast(key) {
    document.querySelectorAll(`#toasts .toast[data-key="${key}"]`).forEach(fadeToast)
  }

  /* ---- menus (chrome system v1): the room menu and the "..." menu. Esc or a click outside closes; focus goes in and comes back ---- */
  let menuOpen = null
  function closeMenu(back = true) {
    if (!menuOpen) return
    const { el, btn } = menuOpen
    menuOpen = null
    el.classList.add('hidden')
    btn.setAttribute('aria-expanded', 'false')
    if (back) btn.focus()
  }
  const menuIco = n => (n === 'dot' ? '<span class="rec-ico"></span>' : icon(n, 16))
  function fillMenu(el, items) {
    el.innerHTML = items
      .map((it, i) =>
        it.hr
          ? '<hr>'
          : it.meta
            ? `<div class="meta">${it.meta}</div>`
            : `<button type="button" role="menuitem" data-i="${i}"${it.danger ? ' class="danger"' : ''}>${menuIco(it.icon)}<span>${it.label}</span></button>`
      )
      .join('')
    el.onclick = e => {
      const b = e.target.closest('button[data-i]')
      if (!b) return
      e.stopPropagation()
      const it = items[+b.dataset.i]
      if (!it.keep) closeMenu()
      it.run()
    }
  }
  function openMenu(el, btn, build) {
    const was = menuOpen && menuOpen.el === el
    closeMenu(false)
    if (was) return
    setGoalsOpen(false)
    closePops()
    fillMenu(el, build())
    el.classList.remove('hidden')
    btn.setAttribute('aria-expanded', 'true')
    menuOpen = { el, btn, build }
    const f = el.querySelector('button')
    if (f) f.focus({ preventScroll: true })
  }
  const refreshMenu = () => {
    const a = document.activeElement,
      i = a && a.closest && a.closest('.menu') ? a.dataset.i : null
    fillMenu(menuOpen.el, menuOpen.build())
    const b = i !== null && menuOpen.el.querySelector(`button[data-i="${i}"]`)
    if (b) b.focus({ preventScroll: true })
  }
  ;['roomMenu', 'moreMenu'].forEach(id =>
    $(id).addEventListener('keydown', e => {
      e.stopPropagation() /* arrows and WASD stay in the menu */
      const bs = [...$(id).querySelectorAll('button')],
        k = bs.indexOf(document.activeElement)
      if (e.key === 'Escape') {
        e.preventDefault()
        closeMenu()
      } else if (e.key === 'Tab') closeMenu(false)
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const n = bs[(k + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length]
        if (n) n.focus()
      }
    })
  )
  document.addEventListener(
    'pointerdown',
    e => {
      if (menuOpen && !menuOpen.el.contains(e.target) && !menuOpen.btn.contains(e.target))
        closeMenu(false)
    },
    true
  )
  const waveTime = at => {
    const d = new Date(at),
      t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    return d.toDateString() === new Date().toDateString()
      ? t
      : `${d.toLocaleDateString([], { weekday: 'short' })} ${t}`
  }
  function showMissedWaves(list) {
    const shown = list.slice(-3).reverse()
    ping()
    shown.forEach((w, i) =>
      setTimeout(
        () =>
          toast(
            `<b>${esc(w.name)}</b> waved at you${w.n > 1 ? ' ' + w.n + ' times, last' : ''} at ${esc(waveTime(w.at))}`,
            { icon: 'hand', ms: 14000, key: 'missedwave' + i }
          ),
        i * 250
      )
    )
    if (list.length > 3)
      setTimeout(
        () =>
          toast(`and ${list.length - 3} more waved`, {
            icon: 'hand',
            ms: 14000,
            key: 'missedwave-more',
          }),
        3 * 250
      )
  } /* waves from while you were away, once, when you open the Office */
  const firstName = n =>
    String(n || '')
      .trim()
      .split(/\s+/)[0]
  const toggleLock = () => send({ t: myRoom && locks[myRoom] ? 'unlock' : 'lock' })
  const startRec = () => {
    recAskAt = Date.now()
    send({ t: 'recstart' })
  }
  function roomItems() {
    const r = ROOMS[myRoom],
      rr = recRooms[myRoom],
      canRec = recOn && recCan && REC_ROOMS.includes(myRoom),
      lk = locks[myRoom],
      its = []
    if (rr) {
      its.push({
        meta: `Recording · started by ${esc(firstName(rr.by))} · <span class="rec-clock">${fmtDur(Date.now() - rr.at)}</span>`,
      })
      if (canRec)
        its.push({
          label: 'Stop recording',
          icon: 'square',
          danger: true,
          run: () => send({ t: 'recstop' }),
        })
      its.push({ hr: 1 })
    } else if (canRec) its.push({ label: 'Record', icon: 'dot', run: startRec })
    if (r && r.private)
      its.push({
        label: lk ? 'Unlock room' : 'Lock room',
        icon: lk ? 'unlock' : 'lock',
        run: toggleLock,
      })
    its.push({ label: 'Copy office link', icon: 'link', run: shareLink })
    return its
  }
  function moreItems() {
    const r = ROOMS[myRoom],
      rr = recRooms[myRoom],
      canRec = recOn && recCan && REC_ROOMS.includes(myRoom),
      lk = locks[myRoom],
      its = []
    if (canRec)
      its.push(
        rr
          ? {
              label: 'Stop recording',
              icon: 'square',
              danger: true,
              run: () => send({ t: 'recstop' }),
            }
          : { label: 'Record', icon: 'dot', run: startRec }
      )
    if (r && r.private)
      its.push({
        label: lk ? 'Unlock room' : 'Lock room',
        icon: lk ? 'unlock' : 'lock',
        run: toggleLock,
      })
    its.push(
      { label: 'Share', icon: 'link', run: shareLink },
      { hr: 1 },
      { label: 'Fit whole office', icon: 'expand', run: () => $('zoomFit').click() },
      { label: 'Zoom in', icon: 'plus', keep: true, run: () => zoomBy(1.2) },
      { label: 'Zoom out', icon: 'minus', keep: true, run: () => zoomBy(1 / 1.2) }
    )
    return its
  }
  $('roomPill').onclick = e => {
    e.stopPropagation()
    openMenu($('roomMenu'), $('roomPill'), roomItems)
  }
  $('btnMore').onclick = e => {
    e.stopPropagation()
    openMenu($('moreMenu'), $('btnMore'), moreItems)
  }
  /* the recording timer in the pill and the room menu: wall clock since the server's start time, for everyone in the room */
  const fmtDur = ms => {
    const t = Math.max(0, Math.floor(ms / 1000)),
      h = Math.floor(t / 3600),
      m = Math.floor((t % 3600) / 60),
      p2 = n => String(n).padStart(2, '0')
    return h ? `${h}:${p2(m)}:${p2(t % 60)}` : `${p2(m)}:${p2(t % 60)}`
  }
  function tickRec() {
    const rr = recRooms[myRoom]
    if (!rr) return
    const t = fmtDur(Date.now() - rr.at)
    if ($('recTime').textContent !== t) $('recTime').textContent = t
    const c = document.querySelector('#roomMenu .rec-clock')
    if (c) c.textContent = t
  }
  setInterval(tickRec, 1000)

  $('toasts').onclick = e => {
    const b = e.target.closest('button')
    if (!b) return
    const t = b.closest('.toast')
    if (Meetings.onToastClick(b)) {
      /* meeting buttons */
    } else if (b.dataset.alerts) askAlerts()
    else if (b.dataset.settings) $('btnSettings').onclick(null, 'settings')
    else if (b.dataset.walk) {
      const q = players.get(+b.dataset.walk)
      if (q) walkTo(Math.floor(q.x / T), Math.floor(q.y / T))
      if (b.dataset.notify) send({ t: 'comeover', to: +b.dataset.walk })
    } else if ('wave' in b.dataset) send({ t: 'wave', to: +b.dataset.wave || undefined })
    else if (b.dataset.admit) send({ t: 'admit', id: +b.dataset.admit })
    else if (b.dataset.knock) {
      send({ t: 'knock', room: b.dataset.knock })
      toast('Knocked', { icon: 'lock' })
    }
    t && t.remove()
  }
  // dock interactions
  $('btnSit').onclick = () => {
    const p = me(),
      dk = p && deskObjs.find(o => isMine(claims[o.id])),
      s = dk && seatAt.get(dk.seat[1] * map.cols + dk.seat[0])
    if (!s) return
    if (p.sit && Math.floor(p.x / T) === s.tx && Math.floor(p.y / T) === s.ty) return
    following = null
    walkToSeat(s)
  } /* walk back to my own seat and sit: my assigned desk; no desk, nothing happens. E still sits on the nearest seat */
  $('btnDesk').onclick = () => {
    const bt = $('btnDesk')
    if (bt.dataset.desk) send({ t: bt.dataset.a, desk: bt.dataset.desk })
  }
  const placePop = (pop, btn) => {
    const r = btn.getBoundingClientRect(),
      sr = $('stageWrap').getBoundingClientRect()
    pop.style.left =
      clamp(
        r.left - sr.left + r.width / 2 - pop.offsetWidth / 2,
        8,
        sr.width - pop.offsetWidth - 8
      ) + 'px'
  }
  function closePops() {
    $('popPresence').classList.add('hidden')
    $('popEmoji').classList.add('hidden')
    $('popMic').classList.add('hidden')
    $('popCam').classList.add('hidden')
  }
  ;['popPresence', 'popEmoji'].forEach(id =>
    $(id).addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        closePops()
        $(id === 'popEmoji' ? 'btnEmoji' : 'btnPresence').focus()
      }
    })
  )
  $('btnPresence').onclick = e => {
    e.stopPropagation()
    const open = $('popPresence').classList.contains('hidden')
    closePops()
    if (open) {
      $('statusText').value = me().status || ''
      $('popPresence').classList.remove('hidden')
      placePop($('popPresence'), $('btnPresence'))
    }
  }
  $('btnEmoji').onclick = e => {
    e.stopPropagation()
    const open = $('popEmoji').classList.contains('hidden')
    closePops()
    if (open) {
      $('popEmoji').classList.remove('hidden')
      placePop($('popEmoji'), $('btnEmoji'))
    }
  }
  document.addEventListener('click', e => {
    if (!e.target.closest('.pop')) closePops()
  })
  $('popPresence').onclick = e => {
    const pr = e.target.closest('button[data-preset]')
    if (pr) {
      const [presence, status] = pr.dataset.preset.split('|')
      send({ t: 'profile', presence, status })
      closePops()
      return
    }
    const b = e.target.closest('button[data-p]')
    if (b) {
      send({ t: 'profile', presence: b.dataset.p })
      closePops()
    }
  }
  $('statusText').onkeydown = e => {
    e.stopPropagation()
    if (e.key === 'Enter') {
      send({ t: 'profile', status: e.target.value })
      closePops()
    }
  }
  $('popEmoji').onclick = e => {
    const b = e.target.closest('button')
    if (b) {
      send({ t: 'react', emoji: b.textContent })
      closePops()
    }
  }
  $('btnLock').onclick = toggleLock
  $('btnWave').onclick = () => send({ t: 'wave' })
  $('btnMic').onclick = () => toggleMedia('audio')
  $('btnCam').onclick = () => toggleMedia('video')
  async function shareLink() {
    let url = location.origin + appUrl('/')
    try {
      const info = await (await fetch(appUrl('/lan'))).json()
      if (/localhost|127\.0\.0\.1/.test(url) && info.url) url = info.url
    } catch {}
    try {
      await navigator.clipboard.writeText(url)
      toast('Link copied', { tone: 'success' })
    } catch {
      toast(esc(url), { icon: 'link', ms: 8000 })
    }
  }
  $('btnInvite').onclick = shareLink

  // ---- meeting recording (recorder.js records; the server stores and uploads to Google Drive) ----
  let recOn = false,
    recCan = false,
    recRooms = {},
    recAskAt = 0,
    recFailAt = 0
  const REC_ROOMS = map.rooms.filter(r => r.private).map(r => r.id) // only moderators record, in any room with its own call (the server enforces both)
  $('btnRec').onclick = () => {
    if (recRooms[myRoom]) send({ t: 'recstop' })
    else startRec()
  }
  let myRec = { key: '', stream: null } // my own camera and mic as one stream, remade only when they change
  const myRecStream = () => {
    const tr = [media.video, media.audio].filter(Boolean),
      key = tr.map(t => t.id).join()
    if (myRec.key !== key) myRec = { key, stream: tr.length ? new MediaStream(tr) : null }
    return myRec.stream
  }
  const recImgs = new Map() // portraits for people with the camera off, made once per look
  const recImg = q => {
    const src = portrait(q),
      had = recImgs.get(q.id)
    if (had && had.src === src) return had.img
    const img = new Image()
    img.src = src
    recImgs.set(q.id, { src, img })
    return img
  }
  const recSources = () =>
    myMeeting().map(q => {
      const isMe = q.id === myId,
        peer = !isMe && pcs.get(q.id)
      const stream = isMe ? myRecStream() : peer ? peer.stream : null
      return {
        id: q.id,
        name: q.name,
        stream,
        camOn: isMe ? !!media.video : !!q.cam,
        img: recImg(q),
        audio: stream ? stream.getAudioTracks() : [],
      }
    })
  /* screens being shared in my meeting right now, for the recording (mine is a bare track, a peer's is its third transceiver) */
  let myScrRec = null
  const recScreens = () =>
    myMeeting()
      .filter(q => q.scr)
      .map(q => {
        const isMe = q.id === myId,
          peer = !isMe && pcs.get(q.id)
        if (isMe) {
          if (!media.screen) return null
          if (!myScrRec || myScrRec.getVideoTracks()[0] !== media.screen)
            myScrRec = new MediaStream([media.screen])
          return { id: q.id, name: q.name, stream: myScrRec }
        }
        return peer && peer.screen ? { id: q.id, name: q.name, stream: peer.screen } : null
      })
      .filter(Boolean)
  function startRecorder(m) {
    const ok = Recorder.start({
      part: m.part,
      key: m.key,
      at: m.at,
      roomName: (ROOMS[m.room] || {}).name || 'Meeting',
      url: appUrl('/api/rec/chunk'),
      sources: recSources,
      screens: recScreens,
      onFail: why => {
        recFailAt = Date.now()
        toast(`Recording stopped: ${esc(why)}`, { tone: 'error', ms: 6000 })
        send({ t: 'recfail' })
      },
    })
    if (ok)
      toast('Recording started', {
        tone: 'rec',
      }) /* no "keep this tab open" note: the beforeunload guard below is the real protection */
  }
  window.addEventListener('beforeunload', e => {
    if (Recorder.active()) {
      e.preventDefault()
      e.returnValue = ''
    }
  })
  async function renderRecAdmin() {
    const box = $('recAdmin')
    if (!recCan || !recOn) {
      /* moderators (the MODERATORS list) only, not every admin; the server checks too */ box.classList.add(
        'hidden'
      )
      return
    }
    try {
      const j = await getJson('/api/rec/drive')
      box.classList.remove('hidden')
      box.innerHTML =
        '<b>Meeting recordings</b>' +
        (!j.configured
          ? 'Google Drive is not set up on the server yet.'
          : j.connected
            ? `Saving to Google Drive${j.email ? ' (' + esc(j.email) + ')' : ''}.${j.folder ? ` <a href="${esc(j.folder)}" target="_blank" rel="noopener">Open folder</a>` : ''}${j.waiting ? ` ${j.waiting} waiting to upload.` : ''}<br><a class="primary" href="${appUrl('/api/rec/drive/connect')}">Reconnect Google Drive</a>`
            : `Recordings wait on the office server${j.waiting ? ` (${j.waiting} waiting)` : ''} until Google Drive is connected.<br><a class="primary" href="${appUrl('/api/rec/drive/connect')}">Connect Google Drive</a>`)
    } catch {
      box.classList.add('hidden')
    }
  }

  // settings modal
  $('profAutoWalk').onchange = e => Meetings.setAutoWalk(e.target.checked)
  const closeProfile = () => $('modal').classList.add('hidden')
  $('btnSettings').onclick = (e, tab) => {
    $('profAutoWalk').checked = Meetings.autoWalk()
    const a = { ...me().avatar }
    $('profLogin').textContent = account.login
    $('profSound').checked = soundOn()
    syncAlertBtn()
    $('profIosAlerts').classList.toggle('hidden', !(isIOS && !standalone))
    renderRecAdmin()
    $('modal').classList.remove('hidden')
    let ed = null
    const save = () => {
      const name = ed.name() || me().name
      me_avatar = a
      store.set('vo-avatar', a)
      me_name = name
      send({ t: 'profile', name, avatar: a })
      closeProfile()
    }
    ed = AV.editor($('profAvatar'), a, {
      title: 'Your profile',
      name: me().name,
      extra: [{ id: 'settings', label: 'Settings', icon: 'settings', el: $('profExtra') }],
      actions: [
        { label: 'Cancel', onClick: closeProfile },
        { label: 'Save', primary: true, onClick: save },
      ],
    })
    ed.nameInput.onkeydown = e => {
      if (e.key === 'Enter') save()
    }
    if (tab) ed.tab(tab)
  }
  $('modalClose').onclick = () => $('modal').classList.add('hidden')
  $('modal').onclick = e => {
    if (e.target === $('modal')) $('modal').classList.add('hidden')
  }
  $('modal').addEventListener('keydown', e => e.stopPropagation())

  // ---- camera / mic --------------------------------------------------------
  const media = { audio: null, video: null, screen: null }
  /* Phone browsers cannot share their screen (Android Chrome has the call but always refuses, iPhone Safari lacks it): no button there */
  const canShareScreen =
    !PHONE && !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia)
  async function toggleScreen() {
    if (media.screen) return stopScreen()
    if (!me() || myMeeting().length < 2) return
    if (!canShareScreen) return
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 12, max: 15 } },
        audio: false,
      })
      const tr = s.getVideoTracks()[0]
      if (!tr) return
      try {
        tr.contentHint = 'detail'
      } catch {}
      tr.onended = () => {
        if (media.screen === tr) stopScreen()
      }
      media.screen = tr
      scrAlone = 0
      setScreenTrack(tr)
      send({ t: 'profile', scr: true })
      renderUI()
    } catch {
      /* closed the browser picker: nothing to say */
    }
  }
  function stopScreen() {
    const tr = media.screen
    if (!tr) return
    media.screen = null
    try {
      tr.stop()
    } catch {}
    setScreenTrack(null)
    stageBig(false)
    send({ t: 'profile', scr: false })
    renderUI()
  }
  $('btnScr').onclick = () => toggleScreen()
  /* the third transceiver of every call carries the screen; it is always negotiated, so starting a share needs no renegotiation */
  const SCR = 2
  function setScreenTrack(track) {
    pcs.forEach(({ pc }) => {
      const t = pc.getTransceivers()[SCR]
      if (t) t.sender.replaceTrack(track).catch(() => {})
    })
    if (typeof sfuPublish === 'function') sfuPublish()
  }
  /* a share never outlives its meeting: walk away (or everyone leaves) for 3 s and it stops */
  setInterval(() => {
    if (!media.screen) return
    if (myMeeting().length > 1) {
      scrAlone = 0
      return
    }
    scrAlone = scrAlone || Date.now()
    if (Date.now() - scrAlone > 3000) {
      stopScreen()
      toast('Screen sharing stopped', { icon: 'screen' })
    }
  }, 1000)
  async function toggleMedia(kind) {
    if (!me()) return
    if (media[kind]) {
      media[kind].stop()
      media[kind] = null
      setSenderTrack(kind, null)
      if (kind === 'audio') {
        unboost()
        unmeter(myId)
      }
    } else {
      if (kind === 'video' && inTableCall()) {
        toast('Game calls are voice only', { icon: 'camOff', key: 'gamecam' })
        return
      }
      if (kind === 'audio' && inTableCall() && !amPlayer() && crowdTalkers() >= TALKERS) {
        talkFull()
        return
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        toast('Camera needs HTTPS', '#ff5d73')
        return
      }
      try {
        if (kind === 'audio') media.audio = await openMic()
        else media.video = await openCam()
        setSenderTrack(kind, media[kind])
        if (kind === 'audio') meter(myId, media.audio)
      } catch {
        toast(`Can't reach your ${kind === 'audio' ? 'microphone' : 'camera'}`, '#ff5d73')
        return
      }
    }
    if (media.audio || media.video) sentAt.set(myId, Date.now())
    pcs.forEach(({ pc }) => {
      if (pc.connectionState === 'connected') capSenders(pc)
    })
    send({ t: 'profile', mic: !!media.audio, cam: !!media.video })
    renderUI()
    syncPeers()
  }
  function setSenderTrack(kind, track) {
    pcs.forEach(({ pc }) =>
      pc.getTransceivers().forEach((t, i) => {
        if (i !== SCR && t.receiver.track.kind === kind)
          t.sender.replaceTrack(track).catch(() => {})
      })
    )
    if (typeof sfuPublish === 'function') sfuPublish()
  }

  // ---- voice quality: send boost, speaking indicator, mic level, autoplay unlock, Opus tuning ----------
  const AC = window.AudioContext || window.webkitAudioContext
  let actx = null
  const meters = new Map()
  const mkCtx = () => {
    if (PHONE) return new AC()
    /* phones keep the context they always had */ try {
      return new AC({ sampleRate: 48000 })
    } catch {
      return new AC()
    }
  } /* RNNoise needs 48 kHz */
  /* The browser's own gain control leaves speech around -20 dBFS with peaks near -9, so voices came out quiet next to other call apps.
     The mic runs through RNNoise (noise reduction, below), an 80 Hz high-pass, +4.6 dB of gain, a gentle compressor and a hard limiter before it is sent: speech lands near -16 LUFS (Meet-like), peaks held under -1 dBFS.
     Echo cancellation and the browser's own noise suppression already ran inside getUserMedia, so they are unchanged. If audio processing can't start, the plain mic is sent. */
  let boosted = null // { raw, nodes, out, dn }
  /* Noise reduction: RNNoise (a small neural network, MIT/BSD, vendored in denoise/) in an AudioWorklet, first in the chain. It removes keyboards, fans, traffic
     and other voices that the browser's suppression leaves. On by default on desktop, switch in the mic menu (store vo-denoise: '0' = off). Phones keep the browser's own suppression. */
  const denoiseOn = () => store.get('vo-denoise', '1') !== '0'
  let rnnoiseBin = null /* the compiled-in-the-browser wasm bytes, fetched once per page */
  const loadRnnoise = () =>
    rnnoiseBin ||
    (rnnoiseBin = (async () => {
      let simd = false
      try {
        simd = WebAssembly.validate(
          new Uint8Array([
            0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0,
            253, 15, 253, 98, 11,
          ])
        )
      } catch {}
      const r = await fetch(simd ? 'denoise/rnnoise_simd.wasm' : 'denoise/rnnoise.wasm')
      if (!r.ok) throw new Error('wasm ' + r.status)
      const bin = await r.arrayBuffer()
      await WebAssembly.compile(bin)
      /* a wasm the browser can't compile would leave the worklet silent: find out here instead */ return bin
    })().catch(e => {
      rnnoiseBin = null
      throw e
    }))
  const rnnoiseCtx = new WeakMap()
  async function makeDenoiser(ctx) {
    /* an RNNoise node on this 48 kHz context, or throws */
    if (ctx.sampleRate !== 48000) throw new Error('rate ' + ctx.sampleRate)
    if (!ctx.audioWorklet || !window.AudioWorkletNode || !window.WebAssembly)
      throw new Error('no worklet')
    const bin = await loadRnnoise()
    if (!rnnoiseCtx.has(ctx))
      rnnoiseCtx.set(ctx, ctx.audioWorklet.addModule('denoise/rnnoise-worklet.js'))
    await rnnoiseCtx.get(ctx).catch(e => {
      rnnoiseCtx.delete(ctx)
      throw e
    })
    return new AudioWorkletNode(ctx, '@sapphi-red/web-noise-suppressor/rnnoise', {
      channelCount: 1,
      channelCountMode: 'explicit',
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      processorOptions: { maxChannels: 1, wasmBinary: bin },
    })
  }
  async function boost(raw) {
    unboost()
    if (!AC || PHONE) return raw /* phones keep their own tuned mic path */
    try {
      actx = actx || mkCtx()
      await Promise.race([actx.resume(), new Promise(r => setTimeout(r, 600))])
      if (actx.state !== 'running') return raw
      const src = actx.createMediaStreamSource(new MediaStream([raw])),
        hp = actx.createBiquadFilter(),
        g = actx.createGain(),
        comp = actx.createDynamicsCompressor(),
        lim = actx.createDynamicsCompressor(),
        dst = actx.createMediaStreamDestination()
      let dn = null,
        dnState = denoiseOn() ? 'on' : 'off'
      if (dnState === 'on') {
        try {
          dn = await makeDenoiser(actx)
        } catch (e) {
          dnState = 'failed'
          console.warn(
            '[office mic] noise reduction unavailable, using the plain path:',
            (e && e.message) || e
          )
        }
      }
      hp.type = 'highpass'
      hp.frequency.value = 80
      hp.Q.value = 0.7
      /* cuts rumble and desk thumps that eat headroom */ g.gain.value = 1.7
      comp.threshold.value = -20
      comp.knee.value = 8
      comp.ratio.value = 3
      comp.attack.value = 0.005
      comp.release.value = 0.2
      lim.threshold.value = -2
      lim.knee.value = 0
      lim.ratio.value = 20
      lim.attack.value = 0.001
      lim.release.value = 0.08
      if (dn) {
        src.connect(dn)
        dn.connect(hp)
        dn.onprocessorerror = () => {
          try {
            src.disconnect(dn)
            dn.disconnect()
          } catch {}
          try {
            src.connect(hp)
          } catch {}
          if (boosted && boosted.dn === dn) boosted.dn = null
          console.warn('[office mic] noise reduction stopped, back to the plain path')
          send({ t: 'micinfo', label: raw.label || 'Microphone', denoise: 'failed' })
        }
      } else src.connect(hp)
      hp.connect(g)
      g.connect(comp)
      comp.connect(lim)
      lim.connect(dst)
      const out = dst.stream.getAudioTracks()[0]
      if (!out) {
        if (dn)
          try {
            dn.port.postMessage('destroy')
          } catch {}
        return raw
      }
      out.stop = (stop => () => {
        stop()
        raw.stop()
      })(out.stop.bind(out)) /* stopping what we send also releases the mic */
      raw.onended = () => {
        if (media.audio === out) toggleMedia('audio')
      }
      boosted = { raw, nodes: [src, ...(dn ? [dn] : []), hp, g, comp, lim], out, dn, dnState }
      return out
    } catch {
      return raw
    }
  }
  /* the chosen microphone ('' = the system default), remembered on this browser; a mic that has gone away falls back to the default */
  const MIC_OPTS = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    channelCount: 1,
  }
  async function openMic() {
    const want = store.get('vo-mic', '')
    let s
    try {
      s = await navigator.mediaDevices.getUserMedia({
        audio: want ? { ...MIC_OPTS, deviceId: { exact: want } } : MIC_OPTS,
      })
    } catch (err) {
      if (!want) throw err
      store.set('vo-mic', '')
      s = await navigator.mediaDevices.getUserMedia({ audio: MIC_OPTS })
    }
    const raw = s.getAudioTracks()[0],
      out = await boost(raw)
    logMic(
      raw,
      out !== raw,
      PHONE ? 'phone' : out === raw ? 'off' : (boosted && boosted.dnState) || 'off'
    )
    return out
  }
  function logMic(raw, boosted, denoise) {
    /* which mic and processing the call really uses: browser console here, and the server log */
    const st = raw.getSettings ? raw.getSettings() : {},
      info = {
        label: raw.label || 'Microphone',
        deviceId: st.deviceId || '',
        echoCancellation: st.echoCancellation,
        noiseSuppression: st.noiseSuppression,
        autoGainControl: st.autoGainControl,
        sampleRate: st.sampleRate,
        channelCount: st.channelCount,
        boost: boosted,
        denoise,
      }
    console.info('[office mic]', info)
    send({ t: 'micinfo', ...info, deviceId: undefined })
  }
  async function reopenMic() {
    /* a new mic stream (another device, or noise reduction switched) swapped in under the running call */
    if (!media.audio) return
    const old = media.audio
    let next
    try {
      next = await openMic()
    } catch {
      toast("Can't reach that microphone", { tone: 'error', icon: 'micOff' })
      return
    }
    media.audio = next
    setSenderTrack('audio', next)
    meter(myId, next)
    try {
      old.stop()
    } catch {}
  }
  async function pickMic(id) {
    store.set('vo-mic', id)
    closePops()
    await reopenMic()
  }
  const syncDn = () => {
    const b = $('micDn')
    if (b) {
      b.setAttribute('aria-checked', String(denoiseOn()))
      b.classList.toggle('on', denoiseOn())
    }
  }
  async function toggleDenoise() {
    store.set('vo-denoise', denoiseOn() ? '0' : '1')
    syncDn()
    await reopenMic()
  }
  async function renderMicPop() {
    const box = $('micList')
    let devs = []
    try {
      devs = (await navigator.mediaDevices.enumerateDevices()).filter(
        d => d.kind === 'audioinput' && d.deviceId !== 'communications'
      )
    } catch {}
    const cur = store.get('vo-mic', ''),
      live = media.audio && boosted ? boosted.raw : media.audio
    syncDn()
    const sysDefault = devs.find(d => d.deviceId === 'default'),
      rest = devs.filter(d => d.deviceId !== 'default')
    const rows = [
      {
        id: '',
        name: sysDefault?.label
          ? sysDefault.label.replace(/^Default - /, 'System default: ')
          : 'System default',
      },
    ].concat(rest.map((d, i) => ({ id: d.deviceId, name: d.label || `Microphone ${i + 1}` })))
    box.innerHTML = rows
      .map(
        r =>
          `<button type="button" data-mic="${esc(r.id)}" aria-pressed="${r.id === cur}">${icon('mic', 15)}<span>${esc(r.name)}</span>${r.id === cur ? '<i class="tick">✓</i>' : ''}</button>`
      )
      .join('')
    $('micNow').textContent = live ? `In use: ${live.label || 'Microphone'}` : ''
  }
  $('btnMicPick').onclick = async e => {
    e.stopPropagation()
    const open = $('popMic').classList.contains('hidden')
    closePops()
    if (!open) return
    await renderMicPop()
    $('popMic').classList.remove('hidden')
    placePop($('popMic'), $('btnMic'))
  }
  $('popMic').onclick = e => {
    const b = e.target.closest('button[data-mic]')
    if (b) pickMic(b.dataset.mic)
    else if (e.target.closest('#micDn')) toggleDenoise()
  }
  $('popMic').addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      closePops()
      $('btnMicPick').focus()
    }
  })
  navigator.mediaDevices?.addEventListener?.('devicechange', () => {
    if (!$('popMic').classList.contains('hidden')) renderMicPop()
  })
  /* the chosen camera ('' = the system default), remembered on this browser, same as the mic. 15 fps (was up to 30): in a mesh call every
     person's video is encoded once per viewer, so frame rate is the biggest CPU cost on laptops; talking heads look the same. */
  const CAM_OPTS = {
    width: { ideal: 640 },
    height: { ideal: 360 },
    frameRate: { ideal: 15, max: 20 },
  }
  async function openCam() {
    const want = store.get('vo-cam', '')
    let s
    try {
      s = await navigator.mediaDevices.getUserMedia({
        video: want ? { ...CAM_OPTS, deviceId: { exact: want } } : CAM_OPTS,
      })
    } catch (err) {
      if (!want) throw err
      store.set('vo-cam', '')
      s = await navigator.mediaDevices.getUserMedia({ video: CAM_OPTS })
    }
    return s.getVideoTracks()[0]
  }
  async function pickCam(id) {
    store.set('vo-cam', id)
    closePops()
    if (!media.video) return
    const old = media.video
    try {
      old.stop()
    } catch {} /* many cameras open only once: release it before opening the next */
    let next
    try {
      next = await openCam()
    } catch {
      media.video = null
      setSenderTrack('video', null)
      send({ t: 'profile', mic: !!media.audio, cam: false })
      renderUI()
      toast("Can't reach that camera", { tone: 'error', icon: 'camOff' })
      return
    }
    media.video = next
    setSenderTrack('video', next)
    renderUI()
  }
  async function renderCamPop() {
    const box = $('camList')
    let devs = []
    try {
      devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput')
    } catch {}
    const cur = store.get('vo-cam', '')
    const rows = [{ id: '', name: 'System default' }].concat(
      devs.map((d, i) => ({ id: d.deviceId, name: d.label || `Camera ${i + 1}` }))
    )
    box.innerHTML = rows
      .map(
        r =>
          `<button type="button" data-cam="${esc(r.id)}" aria-pressed="${r.id === cur}">${icon('cam', 15)}<span>${esc(r.name)}</span>${r.id === cur ? '<i class="tick">✓</i>' : ''}</button>`
      )
      .join('')
    $('camNow').textContent = media.video ? `In use: ${media.video.label || 'Camera'}` : ''
  }
  $('btnCamPick').onclick = async e => {
    e.stopPropagation()
    const open = $('popCam').classList.contains('hidden')
    closePops()
    if (!open) return
    await renderCamPop()
    $('popCam').classList.remove('hidden')
    placePop($('popCam'), $('btnCam'))
  }
  $('popCam').onclick = e => {
    const b = e.target.closest('button[data-cam]')
    if (b) pickCam(b.dataset.cam)
  }
  $('popCam').addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      closePops()
      $('btnCamPick').focus()
    }
  })
  navigator.mediaDevices?.addEventListener?.('devicechange', () => {
    if (!$('popCam').classList.contains('hidden')) renderCamPop()
  })
  function unboost() {
    if (!boosted) return
    boosted.nodes.forEach(n => {
      try {
        n.disconnect()
      } catch {}
    })
    if (boosted.dn) {
      try {
        boosted.dn.onprocessorerror = null
        boosted.dn.port.postMessage('destroy')
      } catch {}
    }
    boosted = null
  }
  /* per-person listening volume, remembered on this browser */
  const volKey = q => 'vo-vol-' + (q.oid || q.name)
  const volFor = id => {
    const q = players.get(id)
    const v = q ? +store.get(volKey(q), 100) : 100
    return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) / 100 : 1
  }
  const applyVol = id => {
    const p = pcs.get(id)
    if (p) p.audio.volume = volFor(id)
  }
  function meter(id, track) {
    if (!AC || !track) return
    unmeter(id)
    try {
      actx = actx || mkCtx()
      actx.resume().catch(() => {})
      const src = actx.createMediaStreamSource(new MediaStream([track])),
        an = actx.createAnalyser()
      an.fftSize = 512
      src.connect(an)
      meters.set(id, { an, src, buf: new Uint8Array(an.fftSize) })
    } catch {}
  }
  function unmeter(id) {
    const m = meters.get(id)
    if (m) {
      try {
        m.src.disconnect()
      } catch {}
      meters.delete(id)
      const t = tiles.get(id)
      if (t) t.el.classList.remove('speaking')
    }
  }
  const micLvl = x =>
    ['btnMic', 'phMic'].forEach(k => {
      const b = $(k)
      if (b) b.style.setProperty('--lvl', x.toFixed(2))
    })
  setInterval(() => {
    let mine = false
    meters.forEach((m, id) => {
      m.an.getByteTimeDomainData(m.buf)
      let mx = 0
      for (const v of m.buf) mx = Math.max(mx, Math.abs(v - 128))
      const t = tiles.get(id)
      if (t) t.el.classList.toggle('speaking', mx > 9)
      if (mx > 9) speakAt.set(id, performance.now())
      if (id === myId) {
        mine = true
        micLvl(Math.min(1, mx / 90))
      }
    })
    if (!mine) micLvl(0)
  }, 80) /* the mic button fills with your own level: what the others hear */
  /* iPhones only let sound start from a real tap (touchend/click, not pointerdown), so every kind of tap retries playback of everyone's voice */
  const unlockAudio = () => {
    pcs.forEach(p => {
      if (p.audio.paused) p.audio.play().catch(() => {})
    })
    if (actx && actx.state === 'suspended') actx.resume().catch(() => {})
  }
  ;['pointerdown', 'touchend', 'click', 'keydown'].forEach(ev =>
    document.addEventListener(ev, unlockAudio, { passive: true, capture: true })
  )
  /* a device that lets go of the call (the call moved to the phone, or this tab was replaced) releases its mic, camera and share, so nothing keeps sending from it */
  function dropMedia() {
    ;['audio', 'video', 'screen'].forEach(k => {
      const t = media[k]
      if (!t) return
      media[k] = null
      try {
        t.stop()
      } catch {}
    })
    if (typeof unboost === 'function') unboost()
  }
  /* playback is kept alive without a tap where the browser allows it, and on the first tap where it does not: a call that was taken over on this device
     (a new connection made outside a tap) must not stay silent. Silent: no text. */
  setInterval(() => {
    if (!pcs.size) return
    unlockAudio()
  }, 1000)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) unlockAudio()
  })
  addEventListener('online', () => {
    tries.clear()
    pcs.forEach((peer, id) => {
      if (['disconnected', 'failed'].includes(peer.pc.connectionState)) iceRestart(id)
    })
  }) /* the network came back or changed: calls that lost their media get a new path at once */
  /* mono speech Opus with forward error correction and DTX (no packets in silence) at ~40 kbps: clearer on bad Wi-Fi than the browser default */
  const tuneOpus = d => {
    const m = /a=rtpmap:(\d+) opus\/48000/.exec(d.sdp)
    if (!m) return d
    const pt = m[1],
      want = 'minptime=10;useinbandfec=1;usedtx=1;stereo=0;maxaveragebitrate=40000',
      re = new RegExp('a=fmtp:' + pt + ' ([^\\r\\n]*)')
    let sdp = d.sdp
    if (re.test(sdp))
      sdp = sdp.replace(
        re,
        (_, p) =>
          'a=fmtp:' +
          pt +
          ' ' +
          p
            .split(';')
            .filter(x => x && !/^(minptime|useinbandfec|usedtx|stereo|maxaveragebitrate)=/.test(x))
            .concat(want)
            .join(';')
      )
    else sdp = sdp.replace(m[0], m[0] + '\r\na=fmtp:' + pt + ' ' + want)
    return { type: d.type, sdp }
  }
  /* each video sender gets min(700 kbps, 2.4 Mbps shared across everyone else in the call), so a 6-person room stays under about 2.4 Mbps up */
  const videoCap = () => Math.round(Math.min(700000, 2400000 / Math.max(1, myMeeting().length - 1)))
  /* game voice: players 32 kbps, a talking spectator 24 kbps (speech stays clear; a player sends to the whole crowd) */
  const audioCap = () => (!inTableCall() ? 48000 : amPlayer() ? 32000 : 24000)
  function capSenders(pc) {
    pc.getTransceivers().forEach((t, i) => {
      try {
        const k = t.receiver.track.kind,
          p = t.sender.getParameters()
        if (!p.encodings || !p.encodings.length) p.encodings = [{}]
        p.encodings[0].maxBitrate = i === SCR ? 1500000 : k === 'video' ? videoCap() : audioCap()
        if (k === 'audio') {
          p.encodings[0].priority = 'high'
          p.encodings[0].networkPriority = 'high'
        }
        t.sender.setParameters(p).catch(() => {})
      } catch {}
    })
  }

  // ---- WebRTC (mesh between people in the same meeting; lower id offers) ------
  const pcs = new Map()
  const sig = (to, data) => send({ t: 'signal', to, data })
  let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }] // replaced by the server's STUN+TURN list
  const loadIce = () =>
    fetch(appUrl('/ice'), { cache: 'no-store' })
      .then(r => r.json())
      .then(j => {
        if (j.iceServers && j.iceServers.length) iceServers = j.iceServers
      })
      .catch(() => {})
  loadIce()
  setInterval(loadIce, 300e3)
  addEventListener(
    'focus',
    loadIce
  ) /* an Office window left open (the installed app) picks up relay changes within minutes, not an hour */
  function createPeer(id) {
    const pc = new RTCPeerConnection({ iceServers })
    const peer = { pc, stream: new MediaStream(), cands: [], remote: false, t0: performance.now() }
    pcs.set(id, peer)
    /* remote voice plays here, independent of video tiles. It lives in the page (Safari on iPhone can stay silent for audio elements that are not)
       and gets playsinline so iOS never hands it to the full-screen player */
    peer.audio = document.createElement('audio')
    peer.audio.autoplay = true
    peer.audio.setAttribute('playsinline', '')
    peer.audio.playsInline = true
    peer.audio.srcObject = peer.stream
    peer.audio.volume = volFor(id)
    ;($('voices') || document.body).appendChild(peer.audio)
    pc.onicecandidate = e => e.candidate && sig(id, { cand: e.candidate })
    pc.ontrack = e => {
      if (pc.getTransceivers().indexOf(e.transceiver) === SCR) {
        peer.screen = new MediaStream([e.track])
        ui()
        return
      }
      peer.stream.addTrack(e.track)
      /* Safari (all iPhone browsers) does not pick up a track added to a stream that is already playing: hand the element the stream again */
      peer.audio.srcObject = null
      peer.audio.srcObject = peer.stream
      peer.audio.play().catch(() => {})
      /* the speaking ring reads the voice through Web Audio; on phones that can take the sound away from the speaker (WebKit), so phones skip it for other people */
      if (e.track.kind === 'audio' && !PHONE) meter(id, e.track)
      ui()
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        tries.delete(id)
        peer.ir = 0
        peer.up = true
        capSenders(pc)
      }
      if (pc.connectionState === 'failed' && pcs.get(id) === peer && (peer.ir || 0) < 3) {
        if (myId < id) iceRestart(id)
        return
      } /* the media path failed: a new one, same call (the lower id offers) */
      if (['failed', 'closed'].includes(pc.connectionState) && pcs.get(id) === peer)
        closePeer(id, false)
    }
    return peer
  }
  function attachLocal(pc) {
    pc.getTransceivers().forEach((t, i) => {
      t.direction = 'sendrecv'
      const tr =
        i === SCR ? media.screen : media[t.receiver.track.kind === 'audio' ? 'audio' : 'video']
      if (tr) t.sender.replaceTrack(tr).catch(() => {})
    })
  }
  async function callPeer(id) {
    {
      const p = me()
      if (p) send({ t: 'move', x: p.x, y: p.y })
    } // the server relays only within one room: make sure it has my latest step (a walker's offer could beat its own move through the door and be dropped)
    const peer = createPeer(id)
    peer.pc.addTransceiver('audio', { direction: 'sendrecv' })
    peer.pc.addTransceiver('video', { direction: 'sendrecv' })
    peer.pc.addTransceiver('video', { direction: 'sendrecv' })
    attachLocal(peer.pc)
    await peer.pc.setLocalDescription(tuneOpus(await peer.pc.createOffer()))
    sig(id, { sdp: peer.pc.localDescription })
  }
  // An offer from someone who is not in my meeting yet (their move has not reached me): hold it 1 s and look again,
  // instead of answering and hanging up, which caused 1 to 3 s of connect-and-drop churn when a room filled at once.
  const heldOffers = new Map() // from -> candidates that arrived while the offer was held
  const inMyMeeting = id => myMeeting().some(q => q.id === id)
  async function onSignal(from, d, waited) {
    try {
      if (pcs.get(from)?.sfu || (sfuHas(from) && !(d.sdp && d.sdp.type === 'answer'))) {
        if (d.sdp && d.sdp.type === 'offer') sig(from, { bye: true })
        return
      } /* we are both in the SFU call: no mesh link */
      if (d.bye) {
        heldOffers.delete(from)
        return closePeer(from, false)
      }
      if (d.sdp && d.sdp.type === 'offer' && !waited && !inMyMeeting(from)) {
        heldOffers.set(from, [])
        setTimeout(() => {
          const cands = heldOffers.get(from)
          if (!cands) return
          heldOffers.delete(from)
          onSignal(from, d, true).then(() => cands.forEach(c => onSignal(from, { cand: c })))
        }, 1000)
        return
      }
      if (d.cand && heldOffers.has(from)) {
        heldOffers.get(from).push(d.cand)
        return
      }
      let peer = pcs.get(from)
      if (d.sdp) {
        if (d.sdp.type === 'offer' && d.re && !peer) {
          sig(from, { bye: true })
          return
        } /* a repair for a call I no longer have: they start a fresh one */
        if (
          d.sdp.type === 'offer' &&
          d.re &&
          peer &&
          peer.remote &&
          peer.pc.signalingState === 'stable'
        ) {
          /* a new media path for the call we have: answer in place */
          await peer.pc.setRemoteDescription(d.sdp)
          await peer.pc.setLocalDescription(tuneOpus(await peer.pc.createAnswer()))
          sig(from, { sdp: peer.pc.localDescription })
          return
        }
        if (d.sdp.type === 'offer') {
          if (peer) closePeer(from, false)
          peer = createPeer(from)
          await peer.pc.setRemoteDescription(d.sdp)
          peer.remote = true
          attachLocal(peer.pc)
          await peer.pc.setLocalDescription(tuneOpus(await peer.pc.createAnswer()))
          sig(from, { sdp: peer.pc.localDescription })
          flush(peer)
        } else if (peer) {
          await peer.pc.setRemoteDescription(d.sdp)
          peer.remote = true
          flush(peer)
        }
      } else if (d.cand && peer) {
        peer.remote ? peer.pc.addIceCandidate(d.cand).catch(() => {}) : peer.cands.push(d.cand)
      }
    } catch (err) {
      console.warn('signal error', err)
    }
  }
  /* A call whose media stopped (new network, VPN, NAT rebinding) gets a new path in the same connection: no hang-up, no rejoin. The lower id offers. */
  async function iceRestart(id) {
    const peer = pcs.get(id)
    if (!peer || myId > id || !ws || ws.readyState !== 1) return
    const pc = peer.pc
    if (pc.signalingState !== 'stable' || performance.now() - (peer.irAt || 0) < 4000) return
    peer.irAt = performance.now()
    peer.ir = (peer.ir || 0) + 1
    try {
      if (pc.restartIce) pc.restartIce()
      await pc.setLocalDescription(tuneOpus(await pc.createOffer({ iceRestart: true })))
      sig(id, { sdp: pc.localDescription, re: true })
    } catch (err) {
      console.warn('ice restart', err)
    }
  }
  const flush = peer => {
    peer.cands.splice(0).forEach(c => peer.pc.addIceCandidate(c).catch(() => {}))
  }
  function closePeer(id, notify = true) {
    const peer = pcs.get(id)
    if (!peer) return
    pcs.delete(id)
    try {
      peer.pc.close()
    } catch {}
    peer.audio.srcObject = null
    peer.audio.remove()
    unmeter(id)
    if (notify) sig(id, { bye: true })
    ui()
  }
  // Stalled-call recovery. An offer is dropped by the server if the two of you were not yet in the same room at that instant
  // (easy to hit when walking through a door), which used to leave a dead "connecting" peer forever.
  // BOUNDED: the lower id re-offers at most 5 times per person (one try every >=7 s), counter resets once connected or when either leaves the room.
  const tries = new Map()
  let wasPlayer = false /* taking a seat at a game turns your mic on once (players talk while they play) */
  function syncPeers() {
    if (!myId) return
    {
      const pl = inTableCall() && amPlayer()
      if (pl && !wasPlayer && !media.audio && !companion) toggleMedia('audio')
      wasPlayer = pl
    }
    if (companion) {
      if (sfu.room) sfuLeave()
      ;[...pcs.keys()].forEach(id => closePeer(id, false))
      return
    }
    /* the desktop has the call */ trackMeeting()
    sfuSync()
    const want = new Set(
      myMeeting()
        .filter(q => q.id !== myId)
        .map(q => q.id)
    )
    /* people in my SFU call are reached through it (a stand-in peer); everyone else in the meeting keeps a mesh link */
    const viaSfu = new Set([...want].filter(id => sfuHas(id)))
    viaSfu.forEach(id => {
      want.delete(id)
      const pr = pcs.get(id)
      if (!pr || !pr.sfu) sfuPeer(id, true)
    })
    ;[...pcs].forEach(([id, pr]) => {
      if (pr.sfu && !viaSfu.has(id)) closePeer(id, false)
    })
    /* game crowd on mesh (SFU off or not reached yet): two people who both send nothing need no link */
    {
      const wall = Date.now()
      players.forEach(q => {
        if (q.id !== myId && sends(q)) sentAt.set(q.id, wall)
      })
      if (media.audio || media.video || media.screen) sentAt.set(myId, wall)
      ;[...want].forEach(id => {
        const q = players.get(id)
        if (q && !needsLink(q, wall)) want.delete(id)
      })
    }
    const now = performance.now()
    want.forEach(id => {
      const pr = pcs.get(id)
      if (
        pr &&
        !pr.up &&
        myId < id &&
        pr.pc.connectionState !== 'connected' &&
        now - pr.t0 > 7000 &&
        (tries.get(id) || 0) < 5
      ) {
        tries.set(id, (tries.get(id) || 0) + 1)
        closePeer(id, false)
      }
      if (pr && pr.pc.connectionState === 'disconnected') {
        pr.dis = pr.dis || now
        if (now - pr.dis > 2500 && myId < id) {
          if ((pr.ir || 0) < 3) iceRestart(id)
          else closePeer(id, false)
        }
      } else if (pr) pr.dis = 0
    })
    ;[...tries.keys()].forEach(id => {
      if (!want.has(id)) tries.delete(id)
    })
    want.forEach(id => {
      if (!pcs.has(id) && myId < id) callPeer(id)
    })
    ;[...pcs.keys()].forEach(id => {
      if (!want.has(id) && !viaSfu.has(id)) closePeer(id)
    })
  }
  setInterval(syncPeers, 800)
  setInterval(() => {
    if (myId) renderUI()
  }, 1500)

  // ---- server-relayed calls (SFU) -----------------------------------------------------------
  // A mesh call makes every person upload to every other person, which breaks at around 11 people.
  // From sfuCfg.min people (5) a call goes through your own LiveKit server: each person
  // uploads once, the server forwards. 2 to 4 stay mesh. Remote people still live in `pcs` (as peers with
  // `sfu: true`), so tiles, voices, the speaking ring, volume and recording work the same either way.
  // Anyone not (yet) in the SFU call keeps a mesh link, so a group that is half switched still hears everyone.
  let sfuCfg = { on: false, min: 0 } // from the server's welcome (OFFICE_SFU, SFU_MIN)
  const sfu = {
    room: null,
    lk: null,
    live: '',
    low: 0,
    bad: new Map(),
    pubs: {},
    tracks: new Map(),
    chain: Promise.resolve(),
  }
  let lkLib = null
  const loadLk = () =>
    lkLib
      ? Promise.resolve(lkLib)
      : new Promise((ok, no) => {
          const s = document.createElement('script')
          s.src = 'vendor/livekit-client.umd.js'
          s.onload = () => {
            lkLib = window.LivekitClient
            if (lkLib) ok(lkLib)
            else no(new Error('livekit'))
          }
          s.onerror = () => {
            s.remove()
            no(new Error('livekit'))
          }
          document.head.appendChild(s)
        })
  /* the call's name: "<room>~all" for a private room (one room-wide meeting), "<room>~g<lowest id>" for a group out in the open */
  function callName() {
    const p = me()
    if (!p) return null
    const rid = roomIdAt(p.x, p.y) || 'open',
      r = ROOMS[rid]
    return rid + '~' + (r && r.private ? 'all' : 'g' + Math.min(...myMeeting().map(q => q.id)))
  }
  /* the SFU call this page should be in now, or null for mesh. Under the threshold it stays for 15 s, so a call does not flap at the edge */
  function sfuWanted() {
    if (!sfuCfg.on || companion || !myId || !ws || ws.readyState !== 1) return null
    const p = me()
    if (!p || offCall(p)) return null
    const n = myMeeting().length,
      name = callName()
    if (!name) return null
    const bad = sfu.bad.get(name)
    if (bad && performance.now() - bad < 60000) return null
    if (n >= sfuCfg.min) {
      sfu.low = 0
      return name
    }
    if (sfu.room && n >= 2) {
      sfu.low = sfu.low || performance.now()
      if (performance.now() - sfu.low < 15000) return sfu.room
    }
    sfu.low = 0
    return null
  }
  /* true while my call is carried by the SFU (game voice uses this to leave the media to it) */
  const sfuActive = () => !!(sfu.lk && sfu.live && sfu.live === sfu.room)
  const sfuHas = id =>
    !!(sfu.lk && sfu.live && sfu.lk.remoteParticipants && sfu.lk.remoteParticipants.has(String(id)))
  function sfuSync() {
    const want = sfuWanted()
    if (want === sfu.room) return
    if (sfu.room) sfuLeave()
    if (want) {
      sfu.room = want
      sfu.asked = performance.now()
      send({ t: 'sfu', room: want })
    }
  }
  /* no ticket within 8 s (a dropped message): ask again */
  setInterval(() => {
    if (sfu.room && !sfu.lk && sfu.asked && performance.now() - sfu.asked > 8000) {
      sfu.asked = performance.now()
      send({ t: 'sfu', room: sfu.room })
    }
  }, 2000)
  async function sfuTicket(m) {
    if (!m || m.room !== sfu.room || sfu.lk) return
    if (m.off || !m.token) {
      sfu.bad.set(m.room, performance.now())
      sfu.room = null
      return
    } /* off or not my room: mesh, ask again in a minute */
    let L
    try {
      L = await loadLk()
    } catch {
      sfu.bad.set(m.room, performance.now())
      sfu.room = null
      return
    }
    if (m.room !== sfu.room || sfu.lk) return
    const room = new L.Room({
      adaptiveStream: false,
      dynacast: true,
      disconnectOnPageLeave: false,
      stopLocalTrackOnUnpublish: false,
      publishDefaults: {
        simulcast: true,
        videoSimulcastLayers: [L.VideoPresets.h180],
        videoEncoding: { maxBitrate: 450000, maxFramerate: 15 },
        screenShareEncoding: { maxBitrate: 1500000, maxFramerate: 12 },
        screenShareSimulcastLayers: [],
        dtx: true,
        red: false,
        audioPreset: { maxBitrate: 40000 },
      },
    })
    sfu.lk = room
    sfu.live = ''
    const E = L.RoomEvent
    room.on(E.TrackSubscribed, (track, pub, part) => sfuTrack(room, part, track, pub, true))
    room.on(E.TrackUnsubscribed, (track, pub, part) => sfuTrack(room, part, track, pub, false))
    room.on(E.ParticipantConnected, () => syncPeers())
    room.on(E.ParticipantDisconnected, part => {
      if (sfu.lk !== room) return
      const id = +part.identity
      sfu.tracks.delete(id)
      const pr = pcs.get(id)
      if (pr && pr.sfu) closePeer(id, false)
      syncPeers()
    })
    room.on(E.Disconnected, () => {
      if (sfu.lk !== room) return
      sfuDrop()
    }) /* LiveKit already retried: the next sync joins again or goes back to mesh */
    try {
      await room.connect(
        m.url ||
          (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + basePath + '/sfu',
        m.token,
        { autoSubscribe: true, rtcConfig: { iceServers } }
      )
    } catch (err) {
      console.warn('sfu connect', err)
      if (sfu.lk === room) {
        sfu.bad.set(m.room, performance.now())
        sfuDrop()
      }
      try {
        room.disconnect(false)
      } catch {}
      return
    }
    if (sfu.lk !== room) {
      try {
        room.disconnect(false)
      } catch {}
      return
    }
    sfu.live = m.room
    sfuPublish()
    syncPeers()
    ui()
  }
  /* one remote person's track arrived or went: kept per person, so their peer can be rebuilt at any time */
  function sfuTrack(room, part, track, pub, on) {
    if (sfu.lk !== room || !lkLib) return
    const id = +part.identity
    if (!Number.isFinite(id) || id === myId) return
    const mt = track.mediaStreamTrack,
      src =
        pub.source === lkLib.Track.Source.ScreenShare
          ? 'screen'
          : track.kind === 'audio'
            ? 'audio'
            : 'video'
    const t = sfu.tracks.get(id) || {}
    if (on) t[src] = mt
    else if (t[src] === mt) delete t[src]
    sfu.tracks.set(id, t)
    if (on && src === 'video' && myMeeting().length > 8) {
      try {
        pub.setVideoQuality(lkLib.VideoQuality.LOW)
      } catch {}
    } /* many tiles: the small camera layer */
    sfuPeer(id, true)
  }
  /* the stand-in peer for someone reached through the SFU: no RTCPeerConnection of mine, the same shape as a mesh peer */
  function sfuPeer(id, fresh) {
    let peer = pcs.get(id)
    if (peer && !peer.sfu) {
      closePeer(id, false)
      peer = null
    }
    if (!peer) {
      const pc = {
        connectionState: 'connected',
        signalingState: 'stable',
        getTransceivers: () => [],
        close() {},
        restartIce() {},
        addIceCandidate: () => Promise.resolve(),
        setRemoteDescription: () => Promise.resolve(),
      }
      peer = {
        pc,
        sfu: true,
        stream: new MediaStream(),
        cands: [],
        remote: true,
        up: true,
        t0: performance.now(),
      }
      pcs.set(id, peer)
      peer.audio = document.createElement('audio')
      peer.audio.autoplay = true
      peer.audio.setAttribute('playsinline', '')
      peer.audio.playsInline = true
      peer.audio.volume = volFor(id)
      ;($('voices') || document.body).appendChild(peer.audio)
      fresh = true
    }
    if (!fresh) return peer
    const t = sfu.tracks.get(id) || {},
      want = [t.audio, t.video].filter(Boolean)
    peer.stream.getTracks().forEach(x => {
      if (!want.includes(x)) peer.stream.removeTrack(x)
    })
    want.forEach(x => {
      if (!peer.stream.getTracks().includes(x)) peer.stream.addTrack(x)
    })
    peer.screen = t.screen
      ? peer.screen && peer.screen.getVideoTracks()[0] === t.screen
        ? peer.screen
        : new MediaStream([t.screen])
      : null
    peer.audio.srcObject = null
    peer.audio.srcObject = peer.stream
    peer.audio.play().catch(() => {})
    if (t.audio && !PHONE) meter(id, t.audio)
    else if (!t.audio) unmeter(id)
    ui()
    return peer
  }
  /* what this page sends into the SFU call follows media.audio / video / screen; one change at a time */
  function sfuPublish() {
    const room = sfu.lk
    if (!room || !sfu.live || !lkLib) return
    sfu.chain = sfu.chain
      .then(async () => {
        const S = lkLib.Track.Source,
          lp = room.localParticipant
        for (const [k, src] of [
          ['audio', S.Microphone],
          ['video', S.Camera],
          ['screen', S.ScreenShare],
        ]) {
          if (sfu.lk !== room) return
          const want = media[k] || null,
            had = sfu.pubs[k] || null
          if (want === had) continue
          if (had) {
            try {
              await lp.unpublishTrack(had, false)
            } catch {}
            delete sfu.pubs[k]
          }
          if (want && want.readyState === 'live') {
            try {
              await lp.publishTrack(want, {
                source: src,
                name: k,
                ...(k === 'audio' && inTableCall()
                  ? { audioPreset: { maxBitrate: audioCap() } }
                  : {}),
              }) /* game voice: players 32 kbps, talking fans 24 kbps */
              sfu.pubs[k] = want
            } catch (err) {
              console.warn('sfu publish', k, err)
            }
          }
        }
      })
      .catch(() => {})
  }
  /* leave the SFU call; the next sync goes back to mesh (or joins the next SFU call) */
  function sfuDrop() {
    const room = sfu.lk
    sfu.lk = null
    sfu.live = ''
    sfu.room = null
    sfu.pubs = {}
    sfu.tracks.clear()
    ;[...pcs].forEach(([id, pr]) => {
      if (pr.sfu) closePeer(id, false)
    })
    if (room) {
      try {
        room.disconnect(false)
      } catch {}
    }
    ui()
  }
  const sfuLeave = () => sfuDrop()
  /* Leaving an SFU call must never cost me my own mic or camera (LiveKit stops local tracks on disconnect unless told not to).
     Safety net: a mic or camera that ended while its button is still on is opened again and sent on every call. */
  const healing = {}
  setInterval(async () => {
    for (const k of ['audio', 'video']) {
      const t = media[k]
      if (!t || t.readyState !== 'ended' || healing[k]) continue
      healing[k] = true
      try {
        if (k === 'audio') {
          unboost()
          media.audio = await openMic()
          meter(myId, media.audio)
        } else media.video = await openCam()
        setSenderTrack(k, media[k])
      } catch {
        media[k] = null
        setSenderTrack(k, null)
        send({ t: 'profile', mic: !!media.audio, cam: !!media.video })
        renderUI()
      }
      healing[k] = false
    }
  }, 1000)

  // ---- phone meeting view -------------------------------------------------------------
  // No map on a phone: a list of my meetings and rooms with a call in them, each with Join, and a call screen.
  // Join asks the server to seat me (mseatme for my live meeting, phonego for a room); the call itself is the same
  // room-wide WebRTC mesh as on desktop, because a private room is one meeting for everyone in it.
  function phoneInCall() {
    const p = me()
    return !!(p && p.pcall)
  }
  /* Minimize: the call keeps running (audio, mic, screen share) while the call screen steps aside for the map and the meetings list.
     A small tile floats over it: the first person with a camera on (else a face), a mute button and leave. Tap it to open the call again; drag it to any corner. */
  function setMini(on) {
    if (callMini === on || !PHONE) return
    callMini = on
    document.body.classList.toggle('mini', on)
    $('phMini').classList.toggle('hidden', !on)
    if (on) {
      stageBig(false)
      if (panel === 'chat') setPanel('chat')
      if (sheetOpen) setSheet(false)
      $('phMini').dataset.corner = store.get('vo-mini-corner', 'br')
      renderPhone()
      requestAnimationFrame(() => {
        if (officeMap) {
          officeMap.fit()
          officeMap.refresh()
        }
      })
    } else {
      const v = $('phMini').querySelector('video')
      v.srcObject = null
      v.dataset.who = ''
      $('phMini').style.transform = ''
      renderPhone()
    }
  }
  function renderMini() {
    const t = $('phMini'),
      v = t.querySelector('video'),
      img = t.querySelector('img'),
      more = t.querySelector('.mini-more')
    const others = myMeeting().filter(q => q.id !== myId),
      first = others.find(q => q.cam && pcs.get(q.id)) || others[0] || me(),
      cam = !!(first && first.id !== myId && first.cam && pcs.get(first.id))
    if (cam) {
      const st = pcs.get(first.id).stream
      if (v.srcObject !== st) v.srcObject = st
      v.style.display = ''
      img.style.display = 'none'
    } else {
      v.style.display = 'none'
      img.style.display = ''
      if (first) {
        const ps = portrait(first)
        if (img.getAttribute('src') !== ps) img.src = ps
      }
    }
    more.textContent = others.length > 1 ? '+' + (others.length - 1) : ''
    more.style.display = others.length > 1 ? '' : 'none'
    t.querySelector('.mini-face').setAttribute(
      'aria-label',
      `Open the call${ROOMS[myRoom] ? ' in ' + ROOMS[myRoom].name : ''}`
    )
    const mic = $('phMiniMic')
    setHTML(mic, icon(media.audio ? 'mic' : 'micOff', 20))
    mic.className = 'mini-btn ' + (media.audio ? 'live' : 'off')
    mic.setAttribute('aria-pressed', String(!!media.audio))
    mic.setAttribute('aria-label', media.audio ? 'Mute' : 'Unmute')
    const lv = $('phMiniLeave')
    if (!lv.firstChild) setHTML(lv, icon('leave', 20))
  }
  if (PHONE) {
    const t = $('phMini')
    let g = null,
      moved = false
    $('phRoom').addEventListener('click', e => {
      if (e.target.closest('#phMin')) setMini(true)
    })
    $('phMiniMic').onclick = () => toggleMedia('audio')
    $('phMiniLeave').onclick = () => phoneLeave()
    t.addEventListener('pointerdown', e => {
      if (e.target.closest('.mini-acts')) return
      const r = t.getBoundingClientRect()
      g = { x: e.clientX, y: e.clientY, s: r.width / t.offsetWidth || 1, id: e.pointerId }
      moved = false
      try {
        t.setPointerCapture(e.pointerId)
      } catch {}
    })
    t.addEventListener('pointermove', e => {
      if (!g || e.pointerId !== g.id) return
      const dx = e.clientX - g.x,
        dy = e.clientY - g.y
      if (!moved && Math.hypot(dx, dy) < 8) return
      moved = true
      t.classList.add('drag')
      t.style.transform = `translate(${dx / g.s}px, ${dy / g.s}px)`
    })
    const end = e => {
      if (!g || e.pointerId !== g.id) return
      g = null
      t.classList.remove('drag')
      if (moved) {
        const c =
          (e.clientY < innerHeight / 2 ? 't' : 'b') + (e.clientX < innerWidth / 2 ? 'l' : 'r')
        t.style.transform = ''
        t.dataset.corner = c
        store.set('vo-mini-corner', c)
        setTimeout(() => {
          moved = false
        }, 0)
      } else if (e.type === 'pointerup') setMini(false)
    }
    t.addEventListener('pointerup', end)
    t.addEventListener('pointercancel', end)
    $('phMiniOpen').addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        setMini(false)
      }
    })
  }
  function phoneHangup() {
    if (media.audio) toggleMedia('audio')
    if (media.video) toggleMedia('video')
    if (panel === 'chat') setPanel('chat')
  }
  const phoneHome = () => ({
    t: 'phonego',
    room: 'desk',
  }) /* back to my desk, seated (no desk: a free team chair) */
  function phoneLeave() {
    phoneHangup()
    send(phoneHome())
  }
  /* a room call where everyone else has left: say so once, instead of leaving a one-person call looking alive */
  let hadOthers = false,
    toldAlone = false
  if (PHONE)
    setInterval(() => {
      const p = me()
      if (!p || !p.pcall) {
        hadOthers = false
        toldAlone = false
        return
      }
      if (myMeeting().length > 1) {
        hadOthers = true
        toldAlone = false
        return
      }
      if (hadOthers && !toldAlone && ROOMS[myRoom] && ROOMS[myRoom].private) {
        toldAlone = true
        toast('Everyone else left this call. Tap Leave, or join another call from Calls.', {
          icon: 'headphones',
          ms: 9000,
        })
      }
    }, 1000)
  /* a walk-up call out in the open ends when everyone has walked off: back to the list after a few seconds alone */
  let aloneSince = 0
  if (PHONE)
    setInterval(() => {
      const p = me()
      if (!p || !p.pcall || (ROOMS[myRoom] && ROOMS[myRoom].private)) {
        aloneSince = 0
        return
      }
      if (myMeeting().length > 1) {
        aloneSince = 0
        return
      }
      aloneSince = aloneSince || Date.now()
      if (Date.now() - aloneSince > 6000) {
        aloneSince = 0
        phoneHangup()
        p.pcall = false
        send({ t: 'profile', pcall: false })
        send(phoneHome())
        toast('Call ended', { icon: 'headphones' })
        ui()
      }
    }, 1000)

  // ---- incoming calls on the phone: a full-screen ring with Answer and Decline ----------------
  // The server rings a phone when someone stays beside it, waves at it, knocks on its room, or a meeting of its starts.
  let ring = null // { m, t0, timer, beat }
  const RING_MS = 30000
  function ringText(m) {
    const r = ROOMS[m.room]
    return m.kind === 'meeting'
      ? `Meeting starting${r ? ' in ' + r.name : ''}`
      : m.kind === 'wave'
        ? 'Waved at you'
        : m.kind === 'knock'
          ? `Knocking${r ? ' on ' + r.name : ''}`
          : me() && me().desk
            ? 'At your desk'
            : 'Wants to talk'
  }
  /* Walk-up: someone walks up to a phone and it joins them the way a laptop would. With the Office open in front, a tap already made on this page (so sound can play)
     and the microphone already allowed, it just connects. Anything less and the full-screen ring waits for one tap on Answer. Tapping a push alert counts as that tap. */
  let touched = false,
    alertTap = 0,
    deciding = null
  ;['pointerdown', 'touchend', 'click', 'keydown'].forEach(ev =>
    document.addEventListener(
      ev,
      () => {
        touched = true
      },
      { passive: true, capture: true, once: true }
    )
  )
  if (/[?&]alert=1\b/.test(location.search)) {
    alertTap = Date.now()
    try {
      const u = new URL(location.href)
      u.searchParams.delete('alert')
      history.replaceState(null, '', u.pathname + u.search + u.hash)
    } catch {}
  }
  if ('serviceWorker' in navigator)
    navigator.serviceWorker.addEventListener('message', e => {
      if (e.data && e.data.t === 'alert') alertTap = Date.now()
    })
  const micAllowed = () =>
    navigator.permissions && navigator.permissions.query
      ? navigator.permissions.query({ name: 'microphone' }).then(
          r => r.state === 'granted',
          () => false
        )
      : Promise.resolve(false)
  const soundAllowed = async () => {
    if (!AC) return false
    let c
    try {
      c = new AC()
      await Promise.race([c.resume(), new Promise(r => setTimeout(r, 300))])
      return c.state === 'running'
    } catch {
      return false
    } finally {
      try {
        c && c.close()
      } catch {}
    }
  } /* the browser lets this page play sound without a tap */
  const walkerGone = m => {
    const q = players.get(m.from),
      p = me()
    return (
      !q ||
      !p ||
      roomIdAt(q.x, q.y) !== myRoom ||
      (!(ROOMS[myRoom] && ROOMS[myRoom].private) && Math.hypot(q.x - p.x, q.y - p.y) > MEET_OUT)
    )
  }
  function onRing(m) {
    if (phoneInCall()) return
    if (ring && ring.m.kind === m.kind && ring.m.from === m.from && ring.m.meeting === m.meeting)
      return
    if (m.kind === 'walkup') {
      const key = m.from
      if (deciding === key) return
      deciding = key
      ;(async () => {
        let go = false
        try {
          go =
            !document.hidden &&
            !walkerGone(m) &&
            (await micAllowed()) &&
            (touched || Date.now() - alertTap < 60e3 || (await soundAllowed()))
        } catch {}
        deciding = null
        if (phoneInCall()) return
        if (go && !walkerGone(m)) autoJoin(m)
        else showRing(m)
      })()
      return
    }
    showRing(m)
  }
  function autoJoin(m) {
    stopRing()
    tries.clear()
    send({ t: 'phonego', to: m.from })
    if (!media.audio) toggleMedia('audio')
    toast(`Joined <b>${esc(firstName(m.name))}</b>`, { tone: 'success', icon: 'answer', ms: 3000 })
  }
  function showRing(m) {
    if (phoneInCall()) return
    if (ring && ring.m.kind === m.kind && ring.m.from === m.from && ring.m.meeting === m.meeting)
      return
    stopRing()
    const q = m.from !== undefined ? players.get(m.from) : null,
      r = ROOMS[m.room]
    $('ringFace').innerHTML = q
      ? `<img src="${portrait(q)}" alt="">`
      : `<span style="--c:${(r && r.accent) || '#6c8cff'}">${icon('calendar', 44)}</span>`
    $('ringName').textContent = m.name
    $('ringWhat').textContent = ringText(m)
    $('ring').classList.remove('hidden')
    $('ringYes').focus({ preventScroll: true })
    const beat = () => {
      ping()
      try {
        navigator.vibrate && navigator.vibrate([350, 180, 350])
      } catch {}
    }
    ring = {
      m,
      t0: Date.now(),
      beat: setInterval(beat, 2400),
      timer: setTimeout(() => missRing(), m.kind === 'walkup' ? 300e3 : RING_MS),
    }
    beat() /* a walk-up rings until they join or the walker leaves */
    if (document.hidden) alertUser(m.name, ringText(m), 'ring')
  }
  /* Decline, or a ring that ran out: the person who walked up sees "No answer" */
  function ringEnded(m) {
    if (m && m.kind === 'walkup' && m.from !== undefined) send({ t: 'ringend', from: m.from })
  }
  function stopRing() {
    if (!ring) return
    clearInterval(ring.beat)
    clearTimeout(ring.timer)
    try {
      navigator.vibrate && navigator.vibrate(0)
    } catch {}
    ring = null
    $('ring').classList.add('hidden')
  }
  function missRing() {
    if (!ring) return
    const m = ring.m
    stopRing()
    ringEnded(m)
    toast(`Missed: <b>${esc(m.name)}</b>`, {
      icon: m.kind === 'meeting' ? 'calendar' : 'answer',
      ms: 8000,
    })
  }
  function answerRing() {
    if (!ring) return
    const m = ring.m
    stopRing()
    tries.clear()
    if (m.kind === 'meeting') send({ t: 'mseatme', id: m.meeting })
    else if (m.kind === 'knock') {
      send({ t: 'admit', id: m.from })
      send({ t: 'phonego', room: myRoom })
    } else send({ t: 'phonego', to: m.from })
    if (!media.audio)
      toggleMedia(
        'audio'
      ) /* answering a call means talking: the mic comes on (Answer is the tap the browser needs) */
  }
  /* someone who walked up and then walked off before Answer: the ring stops */
  if (PHONE)
    setInterval(() => {
      if (!ring || ring.m.kind !== 'walkup') return
      if (walkerGone(ring.m)) missRing()
    }, 1000)
  function phoneItems() {
    const now = Date.now(),
      st = Meetings._state(),
      oid = myOid,
      going = m => (m.organizer === oid || oid in m.attendees) && m.attendees[oid] !== 'declined'
    const live = m => Meetings.shown(m, now),
      strict = m => Meetings.isLive(m, now),
      out = [],
      seen = new Set()
    st.list
      .filter(
        m =>
          going(m) &&
          (live(m) ||
            (m.startAt > now && new Date(m.startAt).toDateString() === new Date().toDateString()))
      )
      .sort((a, b) => a.startAt - b.startAt)
      .forEach(m => {
        const r = ROOMS[m.room] || { name: m.room, accent: '#6c8cff' },
          on = live(m)
        if (on) seen.add(m.room)
        out.push({
          key: 'm' + m.id,
          title: m.title,
          sub: `${r.name} · ${new Date(m.startAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} to ${new Date(m.endAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
          accent: r.accent,
          room: m.room,
          live: on,
          join: strict(m) ? `m:${m.id}` : '',
        })
      })
    st.list
      .filter(
        m =>
          !going(m) &&
          strict(m) &&
          !seen.has(m.room) &&
          ROOMS[m.room] &&
          ROOMS[m.room].private &&
          !lockedFor(m.room)
      )
      .forEach(m => {
        const r = ROOMS[m.room]
        seen.add(m.room)
        out.push({
          key: 'v' + m.id,
          title: m.title,
          sub: `${r.name} · live`,
          accent: r.accent,
          room: m.room,
          live: true,
          join: `r:${m.room}`,
        })
      })
    officeRooms().forEach(({ r, join, shut }) => {
      if (seen.has(r.id) || !r.private || (!join && !shut)) return
      const n = [...players.values()].filter(
        q => q.id !== myId && roomIdAt(q.x, q.y) === r.id && !offCall(q)
      ).length
      out.push({
        key: 'r' + r.id,
        title: r.name,
        sub: `${n} ${n === 1 ? 'person' : 'people'} in a call`,
        accent: r.accent,
        room: r.id,
        live: true,
        join,
        knock: shut ? r.id : '',
      })
    })
    return out
  }
  /* every live call I could move to from inside a call: rooms and meetings, plus walk-up calls out in the open; never the one I am in */
  function callChoices() {
    const mine = meetingGroups().get(myId),
      out = phoneItems()
        .filter(it => (it.join || it.knock) && it.live && it.room !== myRoom)
        .map(it => ({
          title: it.title,
          sub: it.sub,
          accent: it.accent,
          join: it.join,
          knock: it.knock,
        }))
    officeRooms().forEach(({ r, calls }) =>
      calls.forEach(g => {
        if (mine && g.some(q => mine.includes(q))) return
        out.push({
          title: g.map(q => firstName(q.name)).join(', '),
          sub: `${r.name} · walk-up call`,
          accent: r.accent,
          join: `p:${g[0].id}`,
        })
      })
    )
    return out
  }
  let sheetOpen = false
  function renderSheet() {
    const items = callChoices(),
      n = items.filter(it => it.join).length
    setHTML($('phCalls'), icon('headphones', 24) + (n ? `<i class="badge">${n}</i>` : ''))
    $('phCalls').setAttribute(
      'aria-label',
      n ? `Join another call (${n} live)` : 'Join another call'
    )
    $('phSheet').classList.toggle('hidden', !sheetOpen)
    if (!sheetOpen) return
    const here = ROOMS[myRoom],
      hereRow = here
        ? `<div class="ph-item here" style="--c:${here.accent}"><div class="ph-txt"><b>${esc(here.name)}</b><small>You are in this call</small></div><span class="ph-waved">Here</span></div>`
        : ''
    setHTML(
      $('phSheetList'),
      hereRow +
        (items.length
          ? items
              .map(
                it =>
                  `<div class="ph-item" style="--c:${it.accent}"><div class="ph-txt"><b>${esc(it.title)}</b><small><span class="ph-live">Live</span>${esc(it.sub)}</small></div>${it.join ? `<button class="ph-join" data-join="${esc(it.join)}">Join</button>` : `<button class="ph-join" data-knock="${esc(it.knock)}">Knock</button>`}</div>`
              )
              .join('')
          : '<div class="ph-empty">No other live calls right now</div>')
    )
  }
  const setSheet = on => {
    sheetOpen = on
    renderSheet()
    if (on) $('phSheetX').focus({ preventScroll: true })
    else $('phCalls').focus({ preventScroll: true })
  }
  /* the Office list: every room with people in it, who is there and how they are; Join on any live call */
  const STATUS = { available: 'Free', busy: 'Busy', focus: 'Busy', away: 'Away' }
  function officeRooms() {
    const groups = meetingGroups(),
      all = [...players.values()].filter(q => q.id !== myId),
      now = Date.now()
    const liveMeet = rid =>
      Meetings._state().list.some(m => m.room === rid && m.started && !m.ended && now < m.endAt)
    return map.rooms
      .map(r => {
        const ppl = all.filter(q => roomIdAt(q.x, q.y) === r.id)
        if (!ppl.length) return null
        const inRoomCall =
          r.private &&
          (ppl.filter(q => !offCall(q)).length + (myRoom === r.id && !offCall(me()) ? 1 : 0) > 1 ||
            liveMeet(r.id))
        const calls = [] /* out in the open: each walk-up call is its own group */
        if (!r.private) {
          const seen = new Set()
          ppl.forEach(q => {
            const g = groups.get(q.id)
            if (!g || g.length < 2 || seen.has(g)) return
            seen.add(g)
            calls.push(g.filter(x => x.id !== myId))
          })
        }
        const busyIn = new Set(
          r.private
            ? inRoomCall
              ? ppl.filter(q => !offCall(q)).map(q => q.id)
              : []
            : calls.flat().map(q => q.id)
        )
        const shut = r.private && inRoomCall && lockedFor(r.id) && !modsOnly(r.id)
        const canJoin = r.private ? inRoomCall && !lockedFor(r.id) : true
        return { r, ppl, calls, busyIn, shut, join: r.private && canJoin ? `r:${r.id}` : '' }
      })
      .filter(Boolean)
  }
  /* tap someone to wave; Go shows once they wave back (the server checks it too) */
  function reachHtml(q) {
    const now = Date.now()
    if ((goUntil.get(q.id) || 0) > now)
      return `<button class="ph-go" type="button" data-go="${q.id}">Go</button>`
    if (now - (wavedAt.get(q.id) || 0) < 120e3) return '<span class="ph-waved">Waved</span>'
    return `<button class="ph-wave" type="button" data-wave="${q.id}" aria-label="Wave at ${esc(q.name)}">${icon('hand', 16)}</button>`
  }
  const personRow = (q, inCall, join) =>
    `<div class="ph-person${inCall && !join ? '' : ' ph-tap'}"${inCall ? (join ? ` data-join="${esc(join)}" role="button" aria-label="Join the call with ${esc(q.name)}"` : '') : ` data-wave="${q.id}"`}><img src="${portrait(q)}" alt=""><b>${esc(q.name)}</b>${q.phone ? `<span class="ph-dev" aria-label="on a phone">${icon('phone', 13)}</span>` : ''}<span class="ph-st ${inCall ? 'meet' : q.presence}"><i></i>${inCall ? 'In a meeting' : STATUS[q.presence] || 'Free'}${q.status ? ' · ' + esc(q.status) : ''}</span>${inCall ? '' : reachHtml(q)}</div>`
  function renderOffice() {
    const rooms = officeRooms()
    setHTML(
      $('phOffice'),
      rooms.length
        ? rooms
            .map(({ r, ppl, calls, busyIn, join, shut }) => {
              const loose = ppl.filter(q => !calls.some(g => g.includes(q)))
              const callHtml = calls
                .map(
                  g =>
                    `<div class="ph-call"><div class="ph-call-h"><span class="ph-live">Live call</span><button class="ph-join" data-join="p:${g[0].id}">Join</button></div>${g.map(q => personRow(q, true, `p:${g[0].id}`)).join('')}</div>`
                )
                .join('')
              return `<div class="ph-room" style="--c:${r.accent}"><div class="ph-room-h"><b>${esc(r.name)}</b>${join ? '<span class="ph-live">Live call</span>' : ''}${join ? `<button class="ph-join" data-join="${join}">Join</button>` : shut ? `<button class="ph-join" data-knock="${r.id}">Knock</button>` : ''}</div>${callHtml}${loose.map(q => personRow(q, busyIn.has(q.id), join)).join('')}</div>`
            })
            .join('')
        : '<div class="ph-empty">Nobody else is in the office</div>'
    )
  }
  let officeMap = null
  /* Office map data: who is in a call (and how to join it), and which rooms have a live call */
  function mapInfo() {
    const rooms = new Map(),
      people = new Map()
    officeRooms().forEach(({ r, ppl, calls, busyIn, join, shut }) => {
      const live = r.private && !!(join || shut),
        n = busyIn.size
      rooms.set(r.id, { live, join, shut, n })
      ppl.forEach(q => {
        if (!busyIn.has(q.id)) return
        const g = calls.find(c => c.includes(q))
        people.set(q.id, {
          inCall: true,
          join: g ? `p:${g[0].id}` : join,
          shut: !g && shut,
          rid: r.id,
        })
      })
    })
    return { rooms, people }
  }
  const mapPeople = () => [
    ...players.values(),
  ] /* everyone, me included (drawn on top with a You tag): my spot is the laptop avatar when my computer is open, else this phone's place */
  /* the card's Wave is a labelled pill (not a bare icon next to the close button); Go and Waved as in the list */
  function mapReach(q) {
    const now = Date.now()
    if ((goUntil.get(q.id) || 0) > now)
      return `<button class="ph-go" type="button" data-go="${q.id}">Go</button>`
    if (now - (wavedAt.get(q.id) || 0) < 120e3) return '<span class="ph-waved">Waved</span>'
    return `<button class="ph-wave mc-wave" type="button" data-wave="${q.id}">${icon('hand', 18)}Wave</button>`
  }
  function mapCard(sel) {
    if (sel.kind === 'room') {
      const r = ROOMS[sel.id],
        i = mapInfo().rooms.get(sel.id)
      if (!r || !i || !i.live) return null
      const act = i.join
        ? `<button class="ph-join" type="button" data-join="${esc(i.join)}">Join</button>`
        : `<button class="ph-join" type="button" data-knock="${r.id}">Knock</button>`
      return {
        key: `r|${r.id}|${i.n}|${i.join}`,
        html: `<span class="mc-dot" style="background:${r.accent}"></span><div class="mc-txt"><b>${esc(r.name)}</b><small><span class="ph-live">Live call</span>${i.n} ${i.n === 1 ? 'person' : 'people'}</small></div>${act}<button class="mc-x" type="button" data-close="1" aria-label="Close">${icon('x', 16)}</button>`,
      }
    }
    const q = players.get(sel.id)
    if (!q) return null
    const inf = mapInfo().people.get(q.id) || {},
      st = inf.inCall ? 'In a call' : STATUS[q.presence] || 'Free'
    if (q.id === myId)
      return {
        key: `me|${q.name}|${q.presence}|${q.status || ''}|${st}`,
        html: `<img src="${portrait(q)}" alt=""><div class="mc-txt"><b>${esc(q.name)} (you)</b><small><span class="ph-st ${inf.inCall ? 'meet' : q.presence}"><i></i>${st}${q.status ? ' · ' + esc(q.status) : ''}</span></small></div><button class="mc-x" type="button" data-close="1" aria-label="Close">${icon('x', 16)}</button>`,
      } /* my own card: no Wave, Go or Join */
    const act = inf.inCall
      ? inf.join
        ? `<button class="ph-join" type="button" data-join="${esc(inf.join)}">Join</button>`
        : inf.shut
          ? `<button class="ph-join" type="button" data-knock="${esc(inf.rid)}">Knock</button>`
          : ''
      : mapReach(q)
    return {
      key: `p|${q.id}|${q.name}|${q.presence}|${q.status || ''}|${st}|${act}`,
      html: `<img src="${portrait(q)}" alt=""><div class="mc-txt"><b>${esc(q.name)}</b><small><span class="ph-st ${inf.inCall ? 'meet' : q.presence}"><i></i>${st}${q.status ? ' · ' + esc(q.status) : ''}</span></small></div>${act}<button class="mc-x" type="button" data-close="1" aria-label="Close">${icon('x', 16)}</button>`,
    }
  }
  function renderSeat() {
    const p = me()
    if (!p) return
    const home = !!p.desk
    if (companion) {
      setHTML(
        $('phSeat'),
        `${icon('info', 18)}<span>Open on your computer.</span><button class="ph-text" type="button" data-take="1">Use this phone</button>`
      )
      return
    }
    setHTML(
      $('phSeat'),
      home
        ? `${icon('sit', 18)}<span>At your desk</span><button class="ph-text" type="button" data-seat="hall">Leave seat</button>`
        : `<button class="ph-seat" type="button" data-seat="desk">${icon('sit', 18)}Back to my seat</button>`
    )
  }
  function renderMyStatus() {
    renderSeat()
    const p = me()
    if (!p) return
    document.querySelectorAll('#phStatus button').forEach(b => {
      const on = b.dataset.p === (p.presence === 'focus' ? 'busy' : p.presence)
      b.classList.toggle('on', on)
      b.setAttribute('aria-pressed', String(on))
    })
  }
  function renderPhone() {
    const call = phoneInCall()
    if (!call && callMini) setMini(false)
    document.body.classList.toggle('in-call', call)
    document.body.classList.toggle('has-stage', call && !$('stage').classList.contains('hidden'))
    document.body.classList.toggle('chat-open', panel === 'chat')
    if (call && callMini) renderMini()
    if (call && !callMini) {
      const r = ROOMS[myRoom] || { name: 'Call', accent: '#6c8cff' },
        n = myMeeting().length
      setHTML(
        $('phRoom'),
        `<i style="background:${r.accent}"></i><b>${esc(r.name)}</b><span>${n} ${n === 1 ? 'person' : 'people'}</span><button id="phMin" class="ph-min" type="button" aria-label="Minimize the call">${icon('shrink', 20)}</button>`
      )
      setHTML($('phMic'), icon(media.audio ? 'mic' : 'micOff', 24))
      $('phMic').className = 'ph-btn ' + (media.audio ? 'live' : 'off')
      $('phMic').setAttribute('aria-pressed', String(!!media.audio))
      $('phMic').setAttribute('aria-label', media.audio ? 'Mute' : 'Unmute')
      setHTML($('phCam'), icon(media.video ? 'cam' : 'camOff', 24))
      $('phCam').className = 'ph-btn ' + (media.video ? 'live' : 'off')
      $('phCam').setAttribute('aria-pressed', String(!!media.video))
      $('phCam').setAttribute('aria-label', media.video ? 'Turn camera off' : 'Turn camera on')
      const b = $('chatBadge')
      setHTML(
        $('phChat'),
        icon('chat', 24) +
          (b.classList.contains('hidden') ? '' : `<i class="badge">${esc(b.textContent)}</i>`)
      )
      $('tiles').dataset.n = String(Math.min(6, $('tiles').children.length))
      renderSheet()
      return
    }
    if (sheetOpen) setSheet(false)
    const items = phoneItems()
    setHTML(
      $('phList'),
      items.length
        ? items
            .map(
              it =>
                `<div class="ph-item" style="--c:${it.accent}"><div class="ph-txt"><b>${esc(it.title)}</b><small>${it.live ? '<span class="ph-live">Live</span>' : ''}${esc(it.sub)}</small></div>${it.join ? `<button class="ph-join" data-join="${esc(it.join)}">Join</button>` : it.knock ? `<button class="ph-join" data-knock="${esc(it.knock)}">Knock</button>` : ''}</div>`
            )
            .join('')
        : '<div class="ph-empty">No meetings right now</div>'
    )
    renderOffice()
    renderMyStatus()
    if (officeMap) officeMap.refresh()
  }
  // ---- alerts when the Office is not open (Web Push through this server's own keys; no paid service) ----
  const isIOS =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const standalone =
    matchMedia('(display-mode: standalone)').matches || navigator.standalone === true
  let swReg = null
  async function pushSubscribe() {
    const key = (await getJson('/api/push/key')).key
    if (!key || !swReg) return false
    const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c =>
      c.charCodeAt(0)
    )
    const sub =
      (await swReg.pushManager.getSubscription()) ||
      (await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw }))
    const r = await fetch(appUrl('/api/push/sub'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oid: myOid, sub: { ...sub.toJSON(), phone: PHONE } }),
    })
    if (r.ok) {
      pushOn = true
      syncPhoneAlerts()
    }
    reportAlerts()
    return r.ok
  }
  function renderAlerts(state) {
    if (!PHONE) return
    const el = $('phAlerts')
    const html = {
      ios: '',
      off: '<button class="ph-seat" type="button" data-alerts="on">Turn on alerts</button>',
      on: 'Alerts are on, also when the Office is closed.',
      blocked: 'Alerts are blocked for this site in your phone settings.',
      failed: 'Alerts could not be turned on in this browser.',
    }[state]
    el.classList.toggle('hidden', !html)
    if (html) setHTML(el, html)
  }
  async function setupAlerts() {
    if (isIOS && !standalone) {
      /* Safari only allows alerts for a Home Screen app: the steps are in Settings, announced once */
      renderAlerts('ios')
      const k = 'vo-ios-alerts:' + account.login
      if (!store.get(k, false)) {
        store.set(k, true)
        setTimeout(
          () =>
            toast(
              'Phone alerts need the Office on your Home Screen<div class="acts"><button data-settings="1">Show how</button></div>',
              { tone: 'info', icon: 'info', ms: 20000 }
            ),
          4000
        )
      }
      return
    }
    if (!('serviceWorker' in navigator)) {
      renderAlerts('')
      return
    }
    try {
      swReg = await navigator.serviceWorker.register(appUrl('/sw.js'), { scope: appUrl('/') })
    } catch {
      renderAlerts('')
      return
    }
    if (!('PushManager' in window) || !('Notification' in window)) {
      renderAlerts(isIOS && !standalone ? 'ios' : '')
      return
    }
    if (Notification.permission === 'denied') return renderAlerts('blocked')
    if (Notification.permission === 'granted') {
      const wait = () =>
        myOid
          ? pushSubscribe()
              .then(ok => renderAlerts(ok ? 'on' : 'failed'))
              .catch(() => renderAlerts('failed'))
          : setTimeout(wait, 500)
      wait()
      return
    }
    renderAlerts('off')
  }
  $('phAlerts').onclick = async e => {
    if (!e.target.closest('[data-alerts]')) return
    const ok = await Notification.requestPermission()
    if (ok !== 'granted') return renderAlerts(ok === 'denied' ? 'blocked' : 'off')
    try {
      renderAlerts((await pushSubscribe()) ? 'on' : 'failed')
    } catch {
      renderAlerts('failed')
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && swReg)
      swReg
        .getNotifications()
        .then(l => l.forEach(n => n.close()))
        .catch(() => {})
  }) /* a ring left on the lock screen goes away once the Office is open */
  document.addEventListener('visibilitychange', () =>
    send({ t: 'vis', hidden: document.hidden })
  ) /* in the background (phone or laptop tab), waves and rings also go out as push alerts */
  setupAlerts()
  setTimeout(
    reportAlerts,
    4000
  ) /* desktops register for push too, so a meeting reminder reaches a closed Office */
  if (PHONE) {
    officeMap = OfficeMap.create({
      box: $('phMap'),
      canvas: $('phMapCv'),
      cardEl: $('phMapCard'),
      map,
      people: mapPeople,
      me: () => myId,
      info: mapInfo,
      card: mapCard,
      portrait,
    })
    setHTML($('phMapFull'), icon('expand', 20))
    setHTML($('phMapClose'), icon('shrink', 20))
    /* enlarge opens at about 2x, centred on me; close goes back to the whole plan */
    /* I am not drawn on the map, so it opens on the live call if there is one, else on where I am */
    const mapFull = on => {
      $('phMap').classList.toggle('full', on)
      document.body.classList.toggle('map-full', on)
      officeMap.fit()
      const p = me(),
        live = [...mapInfo().rooms].find(([, i]) => i.live),
        rc = live && ROOMS[live[0]].px && ROOMS[live[0]].px[0]
      if (on && rc) officeMap.focus((rc[0] + rc[2]) / 2, (rc[1] + rc[3]) / 2, 2)
      else if (on && p) officeMap.focus(p.x, p.y, 2)
      else officeMap.zoomReset()
      if (on) officeMap.reveal()
    }
    $('phMapFull').onclick = () => mapFull(true)
    $('phMapClose').onclick = () => mapFull(false)
    setHTML($('ringNo'), icon('leave', 30))
    setHTML($('ringYes'), icon('answer', 28))
    $('ringNo').onclick = () => {
      const m = ring && ring.m
      stopRing()
      ringEnded(m)
    }
    $('ringYes').onclick = answerRing
    $('phHello').textContent = `Hi ${(account.name || '').split(' ')[0] || 'there'}`
    $('phoneHome').onclick = e => {
      const go = e.target.closest('[data-go]')
      if (go) {
        const id = +go.dataset.go
        goUntil.delete(id)
        tries.clear()
        send({ t: 'phonego', to: id })
        if (!media.audio) toggleMedia('audio')
        renderPhone()
        return
      }
      const kn = e.target.closest('button[data-knock]')
      if (kn) {
        send({ t: 'knock', room: kn.dataset.knock })
        toast('Knocked. You will join once they let you in.', { icon: 'lock' })
        kn.disabled = true
        setTimeout(() => {
          kn.disabled = false
        }, 5000)
        return
      }
      const w = !e.target.closest('[data-join]') && e.target.closest('[data-wave]')
      if (w) {
        const id = +w.dataset.wave,
          q = players.get(id)
        if (
          !q ||
          (goUntil.get(id) || 0) > Date.now() ||
          Date.now() - (wavedAt.get(id) || 0) < 120e3
        )
          return
        wavedAt.set(id, Date.now())
        send({ t: 'wave', to: id })
        toast(`Waved at <b>${esc(firstName(q.name))}</b>. You can join once they wave back.`, {
          icon: 'hand',
        })
        renderPhone()
        return
      }
      const b = e.target.closest('[data-join]')
      if (b) phoneJoin(b)
    }
    /* Join from the list, or from inside a call: the server moves me straight out of the call I am in (no prompt); my mic and camera stay as they are */
    const phoneJoin = b => {
      const [k, id] = b.dataset.join.split(':')
      if (callMini && k === 'r' && id === myRoom) {
        setMini(false)
        return
      }
      /* Join on the call I am already in opens it */ b.disabled = true
      setTimeout(() => {
        b.disabled = false
      }, 3000)
      if (phoneInCall()) {
        if (panel === 'chat') setPanel('chat')
        if (sheetOpen) setSheet(false)
      }
      tries.clear()
      send(
        k === 'm'
          ? { t: 'mseatme', id }
          : k === 'p'
            ? { t: 'phonego', to: +id }
            : { t: 'phonego', room: id }
      )
    }
    $('phCalls').onclick = () => setSheet(true)
    $('phSheetX').onclick = () => setSheet(false)
    setHTML($('phSheetX'), icon('x', 18))
    $('phSheet').onclick = e => {
      if (e.target.closest('[data-close]')) return setSheet(false)
      const kn = e.target.closest('button[data-knock]')
      if (kn) {
        send({ t: 'knock', room: kn.dataset.knock })
        toast('Knocked. You will join once they let you in.', { icon: 'lock' })
        kn.disabled = true
        setTimeout(() => {
          kn.disabled = false
        }, 5000)
        return
      }
      const b = e.target.closest('[data-join]')
      if (b) phoneJoin(b)
    }
    addEventListener('keydown', e => {
      if (e.key === 'Escape' && sheetOpen) setSheet(false)
    })
    $('phStatus').onclick = e => {
      const b = e.target.closest('button[data-p]')
      if (!b) return
      const p = me()
      if (p) {
        p.presence = b.dataset.p
        renderMyStatus()
      }
      send({ t: 'profile', presence: b.dataset.p })
    }
    $('phMic').onclick = () => toggleMedia('audio')
    $('phCam').onclick = () => toggleMedia('video')
    $('phChat').onclick = () => setPanel('chat')
    $('phLeave').onclick = phoneLeave
    setHTML($('phLeave'), icon('leave', 24))
    $('phSeat').onclick = e => {
      if (e.target.closest('button[data-take]')) {
        tries.clear()
        send({ t: 'phonetake' })
        if (!media.audio) toggleMedia('audio')
        /* the call moves here with its sound: this tap is the one the phone needs to play it */ return
      }
      const b = e.target.closest('button[data-seat]')
      if (b) send({ t: 'phonego', room: b.dataset.seat })
    }
    $('phOut').onclick = () => {
      send({ t: 'bye' })
      noReconnect = true
      forgetEntry()
      location.href = appUrl('/logout')
    }
    setInterval(() => {
      if (myId && !phoneInCall()) renderPhone()
    }, 5000)
  }

  if (testAs)
    window.__vo = {
      map: () => officeMap && officeMap.state(),
      mapTap: (x, y) => officeMap && officeMap.hit(x, y),
      mapPos: id => officeMap && officeMap.screenPos(id),
      badges: () =>
        groupBadges.map(b => ({
          x: b.x,
          y: b.y,
          k: b.k,
          a: +((groupTag.get(b.gk) || {}).a || 0).toFixed(2),
        })),
      drawMs: () => drawMs,
      frames: () => frames,
      tags: () => [...players.values()].map(q => ({ name: q.name, a: +(q.tagA || 0).toFixed(2) })),
      hoverWho: () => hoverWho,
      speaking: () => [...speakAt.keys()],
      cam,
      walkTo,
      me,
      players,
      send,
      seat: (tx, ty) => {
        const s = seatAt.get(ty * map.cols + tx)
        if (s) walkToSeat(s)
      },
      worldToScreen: (x, y) => ({ x: (x - cam.x) * cam.z + W / 2, y: (y - cam.y) * cam.z + H / 2 }),
      say: text => send({ t: 'chat', text }),
      peers: () =>
        [...pcs].map(([id, p]) => ({
          id,
          name: players.get(id)?.name,
          state: p.pc.connectionState,
          sfu: !!p.sfu,
          ms: Math.round(performance.now() - p.t0),
        })),
      sfu: () => ({
        room: sfu.room,
        live: sfu.live,
        active: sfuActive(),
        remotes: sfu.lk ? [...sfu.lk.remoteParticipants.keys()] : [],
        pubs: Object.keys(sfu.pubs),
      }),
      room: () => myRoom,
      who: () =>
        [...players.values()].map(q => ({
          name: q.name,
          room: roomIdAt(q.x, q.y),
          sit: q.sit || '',
        })),
      meetings: () => Meetings._state(),
      ring: () => ring && ring.m,
      sw: () => !!swReg,
      inCall: () => phoneInCall(),
      meeting: () => myMeeting().map(q => q.name),
      pcMap: () => pcs,
      mic: () => !!media.audio,
      tableCall: () => inTableCall(),
      gamePlayers: () => [...gamePlayers()],
      talkers: () => {
        const pl = gamePlayers()
        return [...players.values()]
          .filter(q => q.id !== myId && ttIn.has(q.id) && q.mic && !pl.has(q.id))
          .map(q => q.name)
      },
    } // local test hook (only with ?as=, which needs TEST_MODE on the server)
  requestAnimationFrame(frame)
  if (PHONE) {
    firstVisit = false
    enter()
  } else if (testAs || (!firstVisit && entry.get() === account.login)) enter()
  else if (!firstVisit) welcomeBack()
  else {
    $('join').classList.remove('hidden')
    $('joinForm').classList.remove('hidden')
  }
})()
