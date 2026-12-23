// Scheduled meetings, the client half of src/lib/meetings.ts: the Meetings panel (list and form),
// the day strip on a person's card, reminders, and the walk to the room when a meeting starts.
// The server decides when a meeting starts and who sits where; this file decides whether to walk.
ICON.calendar = '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>'
const Meetings = (() => {
  let api = null,
    list = [],
    people = new Map(),
    form = null,
    detail = null
  const ROOM_IDS = ['conference', 'meet1', 'meet2', 'meet3', 'townhall']
  const DAY_FROM = 8,
    DAY_TO = 20,
    HOUR_PX = 64 // the card strip: 8:00 to 20:00
  const skipped = new Set(),
    told = new Set() // per page load
  let walk = null // { id, timer, toast } while an auto-walk is pending or under way
  const esc = s =>
    String(s ?? '').replace(
      /[&<>"]/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]
    )
  const $ = id => document.getElementById(id)
  const hm = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString()
  const dayLabel = t =>
    sameDay(t, Date.now())
      ? 'Today'
      : sameDay(t, Date.now() + 864e5)
        ? 'Tomorrow'
        : new Date(t).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })
  const room = id => api.rooms[id] || { name: id, accent: '#6c8cff' }
  const autoWalk = () => api.store.get('vo-autowalk', true) !== false
  const myOid = () => api.myOid()
  const going = (m, oid) =>
    (m.organizer === oid || oid in m.attendees) && m.attendees[oid] !== 'declined'
  const isLive = (m, t = Date.now()) => m.started && !m.ended && t < m.endAt
  /* The server ends a meeting at its end time. One that runs over while people of it are still in its room stays on the
     list as Live until the room empties (never longer than OVERRUN_MS, so a parked avatar cannot pin it forever). */
  const OVERRUN_MS = 2 * 3600e3
  const overrun = (m, t = Date.now()) =>
    m.started &&
    (m.ended || t >= m.endAt) &&
    t < m.endAt + OVERRUN_MS &&
    !list.some(x => x.id !== m.id && x.room === m.room && isLive(x, t)) &&
    api.roomOids(m.room).some(o => going(m, o))
  /** On the list as Live: on now, or over time with people still in the room. Ended meetings are gone from it. */
  /* inside its time slot but the server has not ticked it to started yet (about a second): still on the list, never a gap */
  const shown = (m, t = Date.now()) =>
    isLive(m, t) || overrun(m, t) || (!m.started && !m.ended && m.startAt <= t && t < m.endAt)
  const mine = () => list.filter(m => going(m, myOid()))
  const nameOf = (m, oid) => {
    const p = api.online(oid)
    return (p && p.name) || (people.get(oid) || {}).name || m.names[oid] || 'Someone'
  }
  const face = oid => {
    const p = api.online(oid) || people.get(oid)
    return p && p.avatar ? AV.portrait(p.avatar, 64) : ''
  }
  const faces = (m, max = 3) => {
    const all = [m.organizer, ...Object.keys(m.attendees)].filter(o => going(m, o))
    return `<span class="faces">${all
      .slice(0, max)
      .map(o => `<img src="${face(o)}" alt="${esc(nameOf(m, o))}" title="${esc(nameOf(m, o))}">`)
      .join(
        ''
      )}</span>${all.length > max ? `<span class="mt-more">+${all.length - max}</span>` : ''}`
  }
  /* "Add to calendar" on a meeting card: Google, Outlook or the .ics file (same links as the invite email). */
  const calStamp = t =>
    new Date(Math.floor(t / 1000) * 1000).toISOString().replace(/[-:]/g, '').replace('.000', '')
  const calLinks = m => {
    const r = room(m.room),
      base = (window.ChatX && ChatX.base) || '',
      site = location.origin + base + '/'
    const where = `Office, ${r.name} (${site})`,
      about = [
        m.agenda,
        `Room: ${r.name}`,
        `Scheduled by: ${nameOf(m, m.organizer)}`,
        `Join in the Office: ${site}`,
      ]
        .filter(Boolean)
        .join('\n'),
      e = encodeURIComponent,
      iso = t => new Date(t).toISOString().replace('.000', '')
    return {
      google: `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${e(m.title)}&dates=${calStamp(m.startAt)}/${calStamp(m.endAt)}&details=${e(about)}&location=${e(where)}`,
      outlook: `https://outlook.office.com/calendar/0/deeplink/compose?path=%2Fcalendar%2Faction%2Fcompose&rru=addevent&subject=${e(m.title)}&startdt=${e(iso(m.startAt))}&enddt=${e(iso(m.endAt))}&body=${e(about)}&location=${e(where)}`,
      ics: `${base}/cal/${m.id}.ics`,
    }
  }
  const calRow = m => {
    const l = calLinks(m)
    return `<div class="mt-acts mt-cal" role="group" aria-label="Add to calendar"><a href="${esc(l.google)}" target="_blank" rel="noopener">Google Calendar</a><a href="${esc(l.outlook)}" target="_blank" rel="noopener">Outlook</a><a href="${esc(l.ics)}" download>Download .ics</a><button data-m="mkeep">Back</button></div>`
  }
  const presenceDot = oid => {
    const p = api.online(oid)
    return `<i class="status-dot ${p ? p.presence : 'offline'}" title="${p ? p.presence : 'Not in the office'}"></i>`
  }

  // ---- server messages --------------------------------------------------------------
  function onMsg(m) {
    if (m.t === 'meetings') {
      const first = !list.length && !told.size
      list = m.meetings
      refresh()
      if (first) lateJoin()
      return true
    }
    if (m.t === 'mpeople') {
      people = new Map(m.people.map(p => [p.oid, p]))
      if (form) renderPanel()
      return true
    }
    if (m.t === 'mok') {
      if (m.action === 'create' || m.action === 'update') {
        form = null
        api.toast(m.action === 'create' ? 'Meeting scheduled' : 'Meeting updated', '#3ddc97')
      }
      if (m.action === 'cancel') api.toast('Meeting deleted', '#8c93b3')
      renderPanel()
      return true
    }
    if (m.t === 'seated') {
      api.onSeated(m)
      const mt = list.find(x => x.id === m.meeting)
      if (mt) {
        api.alertUser(`${mt.title} started`, `You're seated in ${room(mt.room).name}`, 'meeting')
        api.toast(`<b>${esc(mt.title)}</b> started`, { tone: 'success', icon: 'calendar' })
      }
      return true
    }
    if (m.t !== 'meeting') return false
    const mt = m.meeting,
      r = room(mt.room)
    list = list.map(x => (x.id === mt.id ? mt : x))
    if (m.phase === 'reminder') {
      const mins = Math.max(1, Math.round((mt.startAt - Date.now()) / 60000))
      api.alertUser(`${mt.title} starts in ${mins} min`, `In ${r.name}`, 'meeting')
      api.toast(
        `<b>${esc(mt.title)}</b> in ${mins} min${acts([
          ['Walk now', 'mjoin', mt.id],
          ['Skip', 'mskip', mt.id],
        ])}`,
        { icon: 'calendar', ms: 30000 }
      )
    } else if (m.phase === 'start') onStart(mt, m.seat, m.order || 0, !!m.playing)
    else if (m.phase === 'end') {
      if (walk && walk.id === mt.id) stopWalk(false)
      api.toast(`<b>${esc(mt.title)}</b> ended`, { icon: 'calendar' })
    }
    refresh()
    return true
  }
  const acts = bs =>
    `<div class="acts">${bs.map(([label, a, id]) => `<button data-m="${a}" data-mid="${id}">${label}</button>`).join('')}</div>`

  // ---- the auto-walk rules ------------------------------------------------------------
  function prompt(mt, why) {
    const r = room(mt.room)
    told.add(mt.id)
    api.alertUser(`${mt.title} has started`, `In ${r.name}`, 'meeting')
    api.toast(
      `<b>${esc(mt.title)}</b> started${acts([
        ['Go now', 'mjoin', mt.id],
        ['Skip', 'mskip', mt.id],
      ])}`,
      { icon: 'calendar', ms: 120000 }
    )
    /* one line, 2 actions (chrome v1); why we did not walk you is left out */ void why
  }
  function onStart(mt, seat, order, playing) {
    const p = api.me()
    if (!p || !going(mt, myOid())) return
    told.add(mt.id)
    if (api.phone) return // the phone view lists it with Join; a phone is never walked into a call
    if (api.inRoom(mt.room)) return // already there
    if (skipped.has(mt.id)) return
    if (playing) return prompt(mt, 'Finish your match first')
    if (p.presence === 'busy' || p.presence === 'focus' || p.presence === 'away')
      return prompt(
        mt,
        `You are set to ${p.presence === 'focus' ? 'Focusing' : p.presence === 'busy' ? 'Busy' : 'Away'}, so we did not move you`
      )
    if (!autoWalk()) return prompt(mt)
    const goingOids = new Set(
      [mt.organizer, ...Object.keys(mt.attendees)].filter(o => going(mt, o))
    )
    const others = api.callPeers() // people I'm in a call with right now
    if (others.some(q => !goingOids.has(q.oid)))
      return prompt(mt, "You're in a conversation, so we did not pull you out")
    api.resetCalls()
    if (goingOids.size > 6 && api.camOn()) {
      api.camOff()
      api.toast('Camera off: big meeting', { tone: 'warn', icon: 'camOff' })
    }
    if (document.hidden) {
      api.send({ t: 'mseatme', id: mt.id })
      return
    } // a background tab cannot walk; the server seats you
    const r = room(mt.room)
    const t = api.toast(
      `Heading to <b>${esc(r.name)}</b>${acts([['Stay here', 'mstay', mt.id]])}`,
      { icon: 'walk', ms: 12000 }
    )
    walk = { id: mt.id, room: mt.room, toast: t, timer: 0 }
    const go = () => {
      if (!walk || walk.id !== mt.id) return
      if (document.hidden) {
        api.send({ t: 'mseatme', id: mt.id })
        return
      }
      api.walkToMeeting(mt.room, seat)
    }
    const typing = () => {
      const a = document.activeElement
      return a && ['INPUT', 'TEXTAREA', 'SELECT'].includes(a.tagName) && !a.closest('#meetingsPane')
    }
    const afterTyping = fn => {
      if (!typing()) return fn()
      const until = Date.now() + 15000
      const iv = setInterval(() => {
        if (!typing() || Date.now() > until) {
          clearInterval(iv)
          fn()
        }
      }, 300)
    }
    afterTyping(() => {
      if (walk && walk.id === mt.id) walk.timer = setTimeout(go, order * 250)
    })
  }
  /** Arrived: the "Heading to" toast and its Stay here button are done. */
  function onRoom(rid) {
    if (!walk || walk.room !== rid) return
    const t = walk.toast
    stopWalk(false)
    if (t) {
      t.style.opacity = 0
      setTimeout(() => t.remove(), 450)
    }
  }
  function stopWalk(user) {
    if (!walk) return
    clearTimeout(walk.timer)
    if (user) api.stopWalk()
    walk = null
  }
  function join(id) {
    const mt = list.find(x => x.id === id)
    if (!mt) return
    skipped.delete(id)
    if (api.phone) {
      if (isLive(mt)) {
        api.resetCalls()
        api.send({ t: 'mseatme', id })
      }
      return
    }
    if (isLive(mt) && document.hidden) {
      api.send({ t: 'mseatme', id })
      return
    }
    if (isLive(mt)) api.resetCalls()
    api.walkToMeeting(mt.room, null)
  }
  /** On arrival: anything live that I'm in, and I'm not there yet, gets a Join now. */
  function lateJoin() {
    if (api.phone) return
    mine()
      .filter(m => isLive(m) && !told.has(m.id))
      .forEach(m => {
        told.add(m.id)
        api.toast(
          `<b>${esc(m.title)}</b> is live${acts([
            ['Join now', 'mjoin', m.id],
            ['Not now', 'mlate', m.id],
          ])}`,
          { icon: 'calendar', ms: 60000 }
        )
      })
  }
  function onToastClick(b) {
    const a = b.dataset.m,
      id = b.dataset.mid
    if (!a) return false
    if (a === 'mjoin') join(id)
    else if (a === 'mskip') {
      skipped.add(id)
    } else if (a === 'mstay') {
      stopWalk(true)
      skipped.add(id)
      api.toast('Staying here', { icon: 'check' })
    }
    return true
  }

  // ---- panel -----------------------------------------------------------------------------
  const pane = () => $('meetingsPane')
  function refresh() {
    badge()
    if (api.panel() === 'meetings') renderPanel()
    api.refreshCard()
  }
  function badge() {
    const now = Date.now(),
      n = mine().filter(
        m => shown(m, now) || (m.startAt > now && m.startAt - now <= 5 * 60e3)
      ).length
    const b = $('meetBadge')
    if (!b) return
    b.textContent = n
    b.classList.toggle('hidden', !n)
  }
  setInterval(() => {
    if (api) {
      badge()
      if (api.panel() === 'meetings' && !form) renderPanel()
    }
  }, 15000)
  /** For the organizer: "1 going, 1 declined, 1 invited" (people who have not answered yet are invited). */
  function rsvpLine(m) {
    const n = { accepted: 0, declined: 0, invited: 0 }
    Object.values(m.attendees).forEach(a => {
      n[a in n ? a : 'invited']++
    })
    return (
      [
        [n.accepted, 'going'],
        [n.declined, 'declined'],
        [n.invited, 'invited'],
      ]
        .filter(([k]) => k)
        .map(([k, w]) => `${k} ${w}`)
        .join(', ') || 'No invitees'
    )
  }
  function item(m) {
    const r = room(m.room),
      me = myOid(),
      org = m.organizer === me,
      ans = m.attendees[me],
      live = shown(m),
      strict = isLive(m),
      past = !live && (m.ended || Date.now() >= m.endAt)
    const btns = []
    if (strict && going(m, me) && !api.inRoom(m.room))
      btns.push(`<button class="mt-primary" data-m="mjoin" data-mid="${m.id}">Join now</button>`)
    if (!past && ans) {
      if (ans !== 'accepted')
        btns.push(`<button data-m="maccept" data-mid="${m.id}">Accept</button>`)
      if (ans !== 'declined')
        btns.push(`<button data-m="mdecline" data-mid="${m.id}">Decline</button>`)
    }
    if (!past && !strict && going(m, me))
      btns.push(`<button data-m="mcal" data-mid="${m.id}">Add to calendar</button>`)
    if (org && !m.started) btns.push(`<button data-m="medit" data-mid="${m.id}">Edit</button>`)
    if ((org || (api.isOwner && api.isOwner())) && !past && !m.ended)
      btns.push(
        `<button data-m="mcancel" data-mid="${m.id}">Delete meeting</button>`
      ) /* organizer or Office owner; a live meeting ends for everyone */
    const status = live
      ? '<span class="mt-live">Live</span>'
      : org
        ? '<span class="mt-tag">You organize</span>'
        : ans === 'accepted'
          ? '<span class="mt-tag">Going</span>'
          : ans === 'declined'
            ? '<span class="mt-tag">Declined</span>'
            : ans
              ? '<span class="mt-tag">Invited</span>'
              : ''
    return `<div class="mt-item${past ? ' past' : ''}" style="--c:${r.accent}" data-name="meeting-${m.id}">
      <div class="mt-top"><span class="mt-time">${dayLabel(m.startAt)} · ${hm(m.startAt)} to ${hm(m.endAt)}</span>${status}</div>
      <b class="mt-title">${esc(m.title)}</b>
      <small class="mt-sub"><i class="mt-dot"></i>${esc(r.name)} · by ${esc(m.organizer === me ? 'you' : nameOf(m, m.organizer))}</small>
      ${org ? `<small class="mt-rsvp">${esc(rsvpLine(m))}</small>` : ''}
      ${m.agenda ? `<small class="mt-agenda">${esc(m.agenda)}</small>` : ''}
      <div class="mt-foot"><span class="mt-faces">${faces(m, 4)}</span>${btns.length ? `<div class="mt-acts">${btns.join('')}</div>` : ''}</div></div>`
  }
  function renderPanel() {
    const el = pane()
    if (!el) return
    if (form) return renderForm()
    const now = Date.now(),
      live = list.filter(m => shown(m, now)),
      waiting = m => !m.started && !m.ended && m.startAt > now,
      today = list.filter(m => waiting(m) && sameDay(m.startAt, now)),
      later = list.filter(m => waiting(m) && !sameDay(m.startAt, now))
    const sec = (title, ms) =>
      ms.length
        ? `<div class="grp"><span>${title}</span><span>${ms.length}</span></div>${ms.map(item).join('')}`
        : ''
    el.innerHTML =
      `<button class="mt-new" data-m="mnew">${icon('plus', 16)} New meeting</button>` +
      (sec('Live', live) + sec('Upcoming today', today) + sec('Later', later) ||
        '<div class="empty">No meetings coming up. Schedule one and everyone you invite walks to the room when it starts.</div>')
  }
  // ---- create / edit form -----------------------------------------------------------------
  const pad = n => String(n).padStart(2, '0')
  const nextHalfHour = () => {
    const d = new Date(Date.now() + 60e3)
    d.setSeconds(0, 0)
    d.setMinutes(d.getMinutes() < 30 ? 30 : 60)
    return d
  }
  function openForm(opts = {}) {
    const ed = opts.edit && list.find(m => m.id === opts.edit)
    const d = ed ? new Date(ed.startAt) : nextHalfHour()
    form = {
      id: ed ? ed.id : null,
      title: ed ? ed.title : '',
      agenda: ed ? ed.agenda : '',
      date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
      duration: ed ? Math.round((ed.endAt - ed.startAt) / 60e3) : 30,
      room: ed ? ed.room : '',
      invitees: new Set(ed ? Object.keys(ed.attendees) : opts.invite ? [opts.invite] : []),
      filter: '',
    }
    api.send({ t: 'mpeople' })
    if (api.panel() !== 'meetings') api.setPanel('meetings')
    renderPanel()
  }
  const formStart = () => new Date(`${form.date}T${form.time}`).getTime()
  const booked = rid => {
    const s = formStart(),
      e = s + form.duration * 60e3
    return list.find(m => m.room === rid && m.id !== form.id && m.startAt < e && s < m.endAt)
  }
  const roomFits = (rid, n) => {
    const cap = { conference: 14, meet1: 6, meet2: 6, meet3: 8, townhall: 72 }[rid]
    return n <= cap
  }
  function pickRoom() {
    const n = form.invitees.size + 1
    if (form.room && !booked(form.room)) return
    form.room =
      ['meet1', 'meet2', 'meet3', 'conference', 'townhall'].find(
        r => !booked(r) && roomFits(r, n)
      ) ||
      ROOM_IDS.find(r => !booked(r)) ||
      ''
  }
  function renderForm() {
    pickRoom()
    const el = pane(),
      me = myOid(),
      f = form.filter.toLowerCase()
    const ppl = [...people.values()]
      .filter(p => p.oid !== me)
      .sort(
        (a, b) =>
          (api.online(b.oid) ? 1 : 0) - (api.online(a.oid) ? 1 : 0) || a.name.localeCompare(b.name)
      )
    const n = form.invitees.size + 1
    const html = `<form id="mtForm" class="mt-form" data-name="meeting-form">
      <label>Title<input name="title" maxlength="80" required value="${esc(form.title)}" placeholder="Design Crit"></label>
      <div class="mt-row"><label>Date<input name="date" type="date" required value="${form.date}"></label><label>Start<input name="time" type="time" required value="${form.time}"></label></div>
      <label>Length<select name="duration">${[15, 30, 45, 60].map(v => `<option value="${v}"${v === form.duration ? ' selected' : ''}>${v} min</option>`).join('')}</select></label>
      <label>Room<select name="room">${ROOM_IDS.map(r => {
        const b = booked(r)
        return `<option value="${r}"${r === form.room ? ' selected' : ''}${b ? ' disabled' : ''}>${esc(room(r).name)}${b ? ` (booked: ${esc(b.title)})` : !roomFits(r, n) ? ' (tight fit)' : ''}</option>`
      }).join('')}</select></label>
      <div class="mt-lbl">Invite <small>${form.invitees.size} picked</small></div>
      <input class="pfilter mt-filter" name="filter" placeholder="Search people…" value="${esc(form.filter)}" autocomplete="off">
      <div class="mt-people">${
        ppl
          .filter(p => !f || p.name.toLowerCase().includes(f))
          .map(
            p =>
              `<label class="mt-person"><input type="checkbox" data-oid="${p.oid}"${form.invitees.has(p.oid) ? ' checked' : ''}><span class="pa"><img src="${p.avatar ? AV.portrait(p.avatar, 64) : ''}" alt="">${presenceDot(p.oid)}</span><span>${esc(p.name)}</span></label>`
          )
          .join('') || '<div class="empty">Nobody else yet</div>'
      }</div>
      <label>Agenda <small class="mt-opt">optional</small><input name="agenda" maxlength="200" value="${esc(form.agenda)}" placeholder="One line people see on arrival"></label>
      <div class="mt-formacts"><button class="primary" type="submit">${form.id ? 'Save changes' : 'Schedule meeting'}</button><button type="button" class="ghost" data-m="mback">Cancel</button></div>
    </form>`
    const focus = document.activeElement && document.activeElement.name,
      caret = focus && document.activeElement.selectionStart
    el.innerHTML = html
    if (focus) {
      const i = el.querySelector(`[name="${focus}"]`)
      if (i) {
        i.focus()
        try {
          if (caret != null) i.setSelectionRange(caret, caret)
        } catch {}
      }
    }
  }
  function readForm() {
    const fm = $('mtForm')
    if (!fm) return
    const v = n => fm.elements[n].value
    form.title = v('title')
    form.agenda = v('agenda')
    form.date = v('date')
    form.time = v('time')
    form.duration = +v('duration')
    form.room = v('room')
    form.filter = v('filter')
  }
  function submit() {
    readForm()
    const startAt = formStart()
    if (!Number.isFinite(startAt)) {
      api.toast('Pick a date and start time', '#ffb35c')
      return
    }
    if (!form.invitees.size) {
      api.toast('Invite at least one person', '#ffb35c')
      return
    }
    api.send({
      t: form.id ? 'mupdate' : 'mcreate',
      id: form.id || undefined,
      title: form.title.trim(),
      agenda: form.agenda.trim(),
      room: form.room,
      startAt,
      duration: form.duration,
      invitees: [...form.invitees],
    })
  }
  function wirePanel(el) {
    el.addEventListener('keydown', e => e.stopPropagation()) // typing here never walks the avatar
    el.addEventListener('submit', e => {
      e.preventDefault()
      submit()
    })
    el.addEventListener('input', e => {
      if (!form) return
      const t = e.target
      readForm()
      if (t.dataset.oid) {
        t.checked ? form.invitees.add(t.dataset.oid) : form.invitees.delete(t.dataset.oid)
        renderForm()
        return
      }
      if (t.name === 'filter' || t.name === 'date' || t.name === 'time' || t.name === 'duration') {
        readForm()
        if (t.name !== 'filter') form.room = form.room && booked(form.room) ? '' : form.room
        renderForm()
      }
    })
    el.addEventListener('click', e => {
      const b = e.target.closest('button[data-m]')
      if (!b) return
      const a = b.dataset.m,
        id = b.dataset.mid
      if (a === 'mnew') openForm()
      else if (a === 'mback') {
        form = null
        renderPanel()
      } else if (a === 'medit') openForm({ edit: id })
      else if (a === 'mcancel') {
        const box = b.closest('.mt-acts')
        if (box)
          box.outerHTML = `<div class="mt-acts mt-confirm" role="group" aria-label="Delete meeting?"><span>${list.some(x => x.id === id && isLive(x)) ? 'Delete and end it for everyone?' : 'Delete for everyone?'}</span><button class="danger" data-m="mcancelyes" data-mid="${id}">Delete meeting</button><button data-m="mkeep">Keep</button></div>`
        const y = pane().querySelector('[data-m="mcancelyes"]')
        if (y) y.focus()
      } /* inline confirm, no native dialog (chrome v1) */
      else if (a === 'mcal') {
        const box = b.closest('.mt-acts'),
          m = list.find(x => x.id === id)
        if (box && m) {
          box.outerHTML = calRow(m)
          const f = pane().querySelector('.mt-cal a')
          if (f) f.focus()
        }
      } else if (a === 'mcancelyes') api.send({ t: 'mcancel', id })
      else if (a === 'mkeep') renderPanel()
      else if (a === 'maccept' || a === 'mdecline')
        api.send({ t: 'mrsvp', id, rsvp: a === 'maccept' ? 'accepted' : 'declined' })
      else if (a === 'mjoin') join(id)
    })
  }

  // ---- day strip on a person's card ---------------------------------------------------------
  function dayHtml(oid) {
    const now = Date.now(),
      [h0, h1] = dayRange(oid),
      d0 = new Date()
    d0.setHours(h0, 0, 0, 0)
    const from = d0.getTime(),
      to = from + (h1 - h0) * 3600e3
    const ms = list.filter(m => going(m, oid) && m.endAt > from && m.startAt < to)
    if (!ms.length) return ''
    const x = t => ((Math.min(Math.max(t, from), to) - from) / 3600e3) * HOUR_PX,
      W = (h1 - h0) * HOUR_PX
    const hours = Array.from(
      { length: h1 - h0 + 1 },
      (_, i) => `<i class="pd-h" style="left:${i * HOUR_PX}px">${pad((h0 + i) % 24)}</i>`
    ).join('')
    const blocks = ms
      .map(m => {
        const r = room(m.room),
          live = isLive(m, now),
          past = now >= m.endAt
        return `<button class="pd-b${live ? ' live' : ''}${past ? ' past' : ''}" style="left:${x(m.startAt)}px;width:${Math.max(28, x(m.endAt) - x(m.startAt) - 2)}px;--c:${r.accent}" data-pd="${m.id}" title="${esc(m.title)} · ${hm(m.startAt)} to ${hm(m.endAt)} · ${esc(r.name)}"><b>${esc(m.title)}</b><span>${faces(m, 3)}</span></button>`
      })
      .join('')
    const nowLine =
      now >= from && now <= to ? `<i class="pd-now" style="left:${x(now)}px"></i>` : ''
    return `<div class="pc-day" data-name="day-timeline"><div class="pd-head">Today</div><div class="pd-scroll" data-from="${h0}"><div class="pd-track" style="width:${W}px">${hours}${blocks}${nowLine}</div></div><div class="pd-detail"></div></div>`
  }
  /** 8:00 to 20:00, stretched to take in today's early or late meetings and the current time. */
  function dayRange(oid) {
    const d = new Date(),
      midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(),
      hr = t => (t - midnight) / 3600e3
    const today = list.filter(
      m => going(m, oid) && m.endAt > midnight && m.startAt < midnight + 864e5
    )
    const lo = Math.min(DAY_FROM, hr(Date.now()), ...today.map(m => hr(m.startAt))),
      hi = Math.max(DAY_TO, hr(Date.now()) + 1, ...today.map(m => hr(m.endAt)))
    return [Math.max(0, Math.floor(lo)), Math.min(24, Math.ceil(hi))]
  }
  function afterCard(el) {
    const s = el.querySelector('.pd-scroll')
    if (!s) return
    const d0 = new Date()
    d0.setHours(+s.dataset.from, 0, 0, 0)
    s.scrollLeft = Math.max(0, ((Date.now() - d0.getTime()) / 3600e3) * HOUR_PX - s.clientWidth / 2)
    if (detail) showDetail(el, detail)
  }
  function showDetail(el, id) {
    const m = list.find(x => x.id === id),
      box = el.querySelector('.pd-detail')
    if (!m || !box) return
    detail = id
    const r = room(m.room),
      all = [m.organizer, ...Object.keys(m.attendees)]
    box.innerHTML = `<b>${esc(m.title)}</b><small>${hm(m.startAt)} to ${hm(m.endAt)} · ${esc(r.name)}</small><div class="pd-people">${all.map(o => `<span>${presenceDot(o)}${esc(nameOf(m, o))}${m.attendees[o] === 'declined' ? ' (declined)' : ''}</span>`).join('')}</div>${isLive(m) && going(m, myOid()) && !api.inRoom(m.room) ? `<button class="mt-primary" data-m="mjoin" data-mid="${m.id}">Join now</button>` : ''}`
  }
  /** Clicks inside the card that belong to meetings. True when handled. */
  function onCardClick(e, el, q) {
    const blk = e.target.closest('[data-pd]')
    if (blk) {
      showDetail(el, blk.dataset.pd)
      return true
    }
    const b = e.target.closest('button')
    if (!b) return false
    if (b.dataset.m === 'mjoin') {
      join(b.dataset.mid)
      return 'close'
    }
    if (b.dataset.a === 'schedule' && q) {
      openForm({ invite: q.oid })
      return 'close'
    }
    return false
  }
  function cardOpened() {
    detail = null
  }

  return {
    init(a) {
      api = a
      const el = pane()
      if (el) wirePanel(el)
    },
    shown,
    isLive,
    onMsg,
    onRoom,
    onToastClick,
    renderPanel,
    dayHtml,
    afterCard,
    onCardClick,
    cardOpened,
    openForm,
    /** For the profile modal: the "Walk me to meetings automatically" switch. */
    autoWalk,
    setAutoWalk: on => api.store.set('vo-autowalk', !!on),
    _state: () => ({ list, walk, skipped: [...skipped] }),
  }
})()
