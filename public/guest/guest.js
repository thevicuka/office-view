// Guest page: someone outside the team joins one meeting room's call from a temporary link.
// The link's secret is after the # (browsers never send that part to any server, so it is in no log).
// It is moved into this tab's session storage and taken out of the address bar at once.
// The call is the same mesh as the Office's: one RTCPeerConnection per person, the lower id offers,
// transceivers in the order audio, camera, screen. A guest sends audio and camera, and receives screens.
;(function () {
  'use strict'
  const $ = id => document.getElementById(id)
  const esc = s =>
    String(s ?? '').replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    )
  const store = {
    get: k => {
      try {
        return sessionStorage.getItem(k) || ''
      } catch {
        return ''
      }
    },
    set: (k, v) => {
      try {
        sessionStorage.setItem(k, v)
      } catch {}
    },
    del: k => {
      try {
        sessionStorage.removeItem(k)
      } catch {}
    },
  }
  const fromHash = location.hash.slice(1)
  if (fromHash) {
    store.set('g-token', fromHash)
    history.replaceState(null, '', location.pathname + location.search)
  }
  const token = store.get('g-token')
  const base = location.pathname.replace(/\/g\/?$/, '')
  const wsUrl =
    (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + base + '/guest/ws'
  const SCR = 2

  let ws = null,
    myId = 0,
    myName = '',
    iceServers = [{ urls: 'stun:stun.l.google.com:19302' }]
  let roster = [],
    ended = false,
    left = false,
    retry = 0,
    chatOpen = false,
    unread = 0
  const media = { audio: null, video: null }
  const pcs = new Map() // id -> { pc, stream, screen, audio, cands, remote, t0 }
  const held = new Map() // offers from someone not in my roster yet: from -> candidates

  function show(id) {
    ;['join', 'ended', 'call'].forEach(x => $(x).classList.toggle('hidden', x !== id))
  }
  function end(title, sub, canRejoin) {
    ended = !canRejoin
    left = true
    closeAll()
    stopMedia()
    if (ws) {
      try {
        ws.close()
      } catch {}
      ws = null
    }
    if (!canRejoin) store.del('g-token')
    $('endedTitle').textContent = title
    $('endedSub').textContent = sub || ''
    $('rejoin').classList.toggle('hidden', !canRejoin)
    show('ended')
  }
  const expired = () =>
    end('This link has expired', 'Ask the person who invited you for a new link.', false)
  if (!token) {
    expired()
    return
  }

  // ---- joining ------------------------------------------------------------------------------
  $('guestName').value = store.get('g-name')
  show('join')
  $('guestName').focus()
  $('joinForm').addEventListener('submit', async e => {
    e.preventDefault()
    const name = $('guestName').value.trim()
    if (!name) {
      $('joinErr').textContent = 'Type your name to join'
      return
    }
    myName = name
    store.set('g-name', name)
    $('joinErr').textContent = ''
    $('joinBtn').disabled = true
    await toggleMic(true) // asks for the microphone now; joining muted if it is refused
    connect()
  })
  $('rejoin').addEventListener('click', () => {
    left = false
    retry = 0
    $('joinBtn').disabled = false
    show('join')
  })

  function connect() {
    if (ended || left) return
    ws = new WebSocket(wsUrl)
    const me = ws
    ws.onopen = () => {
      retry = 0
      me.send(JSON.stringify({ t: 'gjoin', token, name: myName }))
    }
    ws.onmessage = ev => {
      let m
      try {
        m = JSON.parse(ev.data)
      } catch {
        return
      }
      onMsg(m)
    }
    ws.onclose = ev => {
      if (ws !== me) return
      ws = null
      if (ended || left) return
      if (ev.code === 4000) {
        expired()
        return
      }
      if (ev.code === 1008) {
        end('Too many tries', 'Wait a few minutes, then open the link again.', true)
        return
      }
      // a network drop or a server restart: back in a moment, as the same guest name
      setStatus('Reconnecting…')
      closeAll()
      if (++retry > 40) {
        end('The connection was lost', 'Check your internet connection and join again.', true)
        return
      }
      setTimeout(connect, Math.min(5000, 600 * retry))
    }
  }
  const send = m => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(m))
  }
  const sig = (to, data) => send({ t: 'signal', to, data })

  function onMsg(m) {
    if (m.t === 'gwelcome') {
      myId = m.id
      myName = m.name
      if (Array.isArray(m.iceServers) && m.iceServers.length) iceServers = m.iceServers
      $('roomName').textContent = m.room
      setStatus('')
      show('call')
      $('joinBtn').disabled = false
      send({ t: 'profile', mic: !!media.audio, cam: !!media.video })
      send({ t: 'chathist' })
      render()
    } else if (m.t === 'groster') {
      roster = m.people || []
      sync()
      render()
    } else if (m.t === 'signal') onSignal(m.from, m.data || {})
    else if (m.t === 'gend') expired()
    else if (m.t === 'gerror') {
      $('joinErr').textContent = m.text
      $('joinBtn').disabled = false
      show('join')
      if (ws) {
        left = true
        try {
          ws.close()
        } catch {}
        ws = null
        left = false
      }
    } else if (m.t === 'chat') addChat(m)
    else if (m.t === 'history') {
      $('log').innerHTML = ''
      ;(m.msgs || []).forEach(addChat)
    } else if (m.t === 'muted') {
      if (media.audio) toggleMic(false)
      setStatus('You were muted', 5000)
    } else if (m.t === 'resync') {
      const p = pcs.get(m.id)
      if (p && performance.now() - p.t0 > 1500) closePeer(m.id, false)
    }
  }
  let statusTimer = 0
  function setStatus(text, ms) {
    $('status').textContent = text
    clearTimeout(statusTimer)
    if (ms)
      statusTimer = setTimeout(() => {
        $('status').textContent = ''
      }, ms)
  }

  // ---- media ---------------------------------------------------------------------------------
  async function toggleMic(on) {
    if (on && !media.audio) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        })
        media.audio = s.getAudioTracks()[0]
      } catch {
        setStatus('Microphone blocked. Allow it in your browser to talk.', 8000)
      }
    } else if (!on && media.audio) {
      media.audio.stop()
      media.audio = null
    }
    setTrack(0, media.audio)
    send({ t: 'profile', mic: !!media.audio })
    render()
  }
  async function toggleCam(on) {
    if (on && !media.video) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { max: 24 } },
        })
        media.video = s.getVideoTracks()[0]
      } catch {
        setStatus('Camera blocked. Allow it in your browser to turn it on.', 8000)
      }
    } else if (!on && media.video) {
      media.video.stop()
      media.video = null
    }
    setTrack(1, media.video)
    send({ t: 'profile', cam: !!media.video })
    render()
  }
  function stopMedia() {
    ;['audio', 'video'].forEach(k => {
      if (media[k]) {
        media[k].stop()
        media[k] = null
      }
    })
  }
  function setTrack(i, track) {
    pcs.forEach(({ pc }) => {
      const t = pc.getTransceivers()[i]
      if (t) t.sender.replaceTrack(track).catch(() => {})
    })
  }
  $('btnMic').onclick = () => toggleMic(!media.audio)
  $('btnCam').onclick = () => toggleCam(!media.video)
  $('btnLeave').onclick = () => {
    send({ t: 'bye' })
    end('You left the call', 'You can join again while the meeting is on.', true)
  }
  $('btnChat').onclick = () => {
    chatOpen = !chatOpen
    if (chatOpen) {
      unread = 0
    }
    $('chat').classList.toggle('hidden', !chatOpen)
    render()
    if (chatOpen) $('chatInput').focus()
  }

  // ---- calls -----------------------------------------------------------------------------------
  function createPeer(id) {
    const pc = new RTCPeerConnection({ iceServers })
    const peer = {
      pc,
      stream: new MediaStream(),
      screen: null,
      cands: [],
      remote: false,
      t0: performance.now(),
    }
    peer.audio = document.createElement('audio')
    peer.audio.autoplay = true
    peer.audio.setAttribute('playsinline', '')
    peer.audio.srcObject = peer.stream
    $('voices').appendChild(peer.audio)
    pcs.set(id, peer)
    // only public routes leave this page (no home or office network addresses)
    pc.onicecandidate = e => {
      if (e.candidate && !/ typ host /.test(e.candidate.candidate)) sig(id, { cand: e.candidate })
    }
    pc.ontrack = e => {
      if (pc.getTransceivers().indexOf(e.transceiver) === SCR) {
        peer.screen = new MediaStream([e.track])
        e.track.onended = () => {
          peer.screen = null
          render()
        }
        render()
        return
      }
      peer.stream.addTrack(e.track)
      peer.audio.srcObject = null
      peer.audio.srcObject = peer.stream
      peer.audio.play().catch(() => {})
      render()
    }
    pc.onconnectionstatechange = () => {
      if (pcs.get(id) !== peer) return
      if (pc.connectionState === 'connected') {
        peer.up = true
        render()
      }
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') closePeer(id, false)
    }
    return peer
  }
  function attachLocal(pc) {
    pc.getTransceivers().forEach((t, i) => {
      t.direction = 'sendrecv'
      const tr = i === 0 ? media.audio : i === 1 ? media.video : null
      if (tr) t.sender.replaceTrack(tr).catch(() => {})
    })
  }
  async function callPeer(id) {
    const peer = createPeer(id)
    ;['audio', 'video', 'video'].forEach(k => peer.pc.addTransceiver(k, { direction: 'sendrecv' }))
    attachLocal(peer.pc)
    await peer.pc.setLocalDescription(await peer.pc.createOffer())
    sig(id, { sdp: peer.pc.localDescription })
  }
  const inRoster = id => roster.some(q => q.id === id)
  async function onSignal(from, d, waited) {
    try {
      if (d.bye) {
        held.delete(from)
        closePeer(from, false)
        return
      }
      if (d.sdp && d.sdp.type === 'offer' && !waited && !inRoster(from)) {
        held.set(from, [])
        setTimeout(() => {
          const c = held.get(from)
          if (!c) return
          held.delete(from)
          onSignal(from, d, true).then(() => c.forEach(x => onSignal(from, { cand: x })))
        }, 1000)
        return
      }
      if (d.cand && held.has(from)) {
        held.get(from).push(d.cand)
        return
      }
      let peer = pcs.get(from)
      if (d.sdp) {
        if (d.sdp.type === 'offer' && d.re && !peer) {
          sig(from, { bye: true })
          return
        }
        if (
          d.sdp.type === 'offer' &&
          d.re &&
          peer &&
          peer.remote &&
          peer.pc.signalingState === 'stable'
        ) {
          await peer.pc.setRemoteDescription(d.sdp)
          await peer.pc.setLocalDescription(await peer.pc.createAnswer())
          sig(from, { sdp: peer.pc.localDescription })
          return
        }
        if (d.sdp.type === 'offer') {
          if (peer) closePeer(from, false)
          peer = createPeer(from)
          await peer.pc.setRemoteDescription(d.sdp)
          peer.remote = true
          attachLocal(peer.pc)
          await peer.pc.setLocalDescription(await peer.pc.createAnswer())
          sig(from, { sdp: peer.pc.localDescription })
          flush(peer)
        } else if (peer) {
          await peer.pc.setRemoteDescription(d.sdp)
          peer.remote = true
          flush(peer)
        }
      } else if (d.cand && peer) {
        if (peer.remote) peer.pc.addIceCandidate(d.cand).catch(() => {})
        else peer.cands.push(d.cand)
      }
    } catch (err) {
      console.warn('call setup', err)
    }
  }
  const flush = peer =>
    peer.cands.splice(0).forEach(c => peer.pc.addIceCandidate(c).catch(() => {}))
  function closePeer(id, notify = true) {
    const peer = pcs.get(id)
    if (!peer) return
    pcs.delete(id)
    try {
      peer.pc.close()
    } catch {}
    peer.audio.srcObject = null
    peer.audio.remove()
    if (notify) sig(id, { bye: true })
    render()
  }
  function closeAll() {
    ;[...pcs.keys()].forEach(id => closePeer(id, false))
  }
  const tries = new Map()
  function sync() {
    if (!myId) return
    const want = new Set(roster.map(q => q.id)),
      now = performance.now()
    want.forEach(id => {
      const pr = pcs.get(id)
      // a call that never connected: the lower id starts it again, at most 5 times, 7 s apart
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
      if (!pcs.has(id) && myId < id) callPeer(id)
    })
    ;[...pcs.keys()].forEach(id => {
      if (!want.has(id)) closePeer(id, false)
    })
  }
  setInterval(sync, 800)

  // ---- screen ------------------------------------------------------------------------------------
  const initials = n =>
    String(n || '?')
      .replace(/^Guest · /, '')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map(w => w[0] || '')
      .join('')
      .toUpperCase() || '?'
  function tile(key, name, stream, cam, mic, self) {
    let el = $('tiles').querySelector(`[data-k="${key}"]`)
    if (!el) {
      el = document.createElement('div')
      el.className = 'tile'
      el.dataset.k = key
      el.innerHTML =
        '<video autoplay playsinline></video><span class="face"></span><span class="name"></span>'
      if (self) el.querySelector('video').muted = true
      $('tiles').appendChild(el)
    }
    const v = el.querySelector('video')
    if (v.srcObject !== stream) v.srcObject = stream
    if (self) v.muted = true
    el.classList.toggle('cam', !!cam)
    el.querySelector('.face').textContent = initials(name)
    el.querySelector('.name').innerHTML =
      esc(name) + (mic ? '' : ' <i class="muted" aria-label="muted">muted</i>')
    el.setAttribute('aria-label', name + (mic ? '' : ', muted'))
    return el
  }
  let selfStream = null
  function render() {
    const keep = new Set()
    if (!selfStream) selfStream = new MediaStream()
    selfStream.getTracks().forEach(t => {
      if (t !== media.video) selfStream.removeTrack(t)
    })
    if (media.video && !selfStream.getTracks().includes(media.video))
      selfStream.addTrack(media.video)
    keep.add('me')
    tile('me', myName + ' (you)', selfStream, !!media.video, !!media.audio, true)
    let screen = null
    roster.forEach(q => {
      const p = pcs.get(q.id)
      keep.add(String(q.id))
      tile(
        String(q.id),
        q.name,
        p ? p.stream : null,
        q.cam && p && p.stream.getVideoTracks().length,
        q.mic,
        false
      )
      if (!screen && p && p.screen && q.scr) screen = { who: q.name, stream: p.screen }
    })
    ;[...$('tiles').children].forEach(el => {
      if (!keep.has(el.dataset.k)) el.remove()
    })
    $('tiles').dataset.n = String(Math.min(keep.size, 9))
    const st = $('stage'),
      sv = st.querySelector('video')
    st.classList.toggle('hidden', !screen)
    document.body.classList.toggle('sharing', !!screen)
    if (screen) {
      if (sv.srcObject !== screen.stream) sv.srcObject = screen.stream
      st.querySelector('.stage-who').textContent = screen.who + ' is sharing'
    } else sv.srcObject = null
    const mic = $('btnMic'),
      cam = $('btnCam')
    mic.textContent = media.audio ? 'Mute' : 'Unmute'
    mic.className = 'ctl ' + (media.audio ? 'live' : 'off')
    mic.setAttribute('aria-pressed', String(!!media.audio))
    cam.textContent = media.video ? 'Stop video' : 'Start video'
    cam.className = 'ctl ' + (media.video ? 'live' : 'off')
    cam.setAttribute('aria-pressed', String(!!media.video))
    $('btnChat').setAttribute('aria-pressed', String(chatOpen))
    $('chatDot').classList.toggle('hidden', !unread || chatOpen)
    if (myId && !roster.length && !$('status').textContent)
      $('status').textContent = 'Waiting for others to join…'
    else if (roster.length && $('status').textContent === 'Waiting for others to join…')
      $('status').textContent = ''
  }

  // ---- chat ----------------------------------------------------------------------------------------
  function addChat(m) {
    const row = document.createElement('div')
    row.className = 'msg' + (m.mine ? ' mine' : '')
    const time = new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    row.innerHTML = `<b>${esc(m.mine ? 'You' : m.name)}</b><time>${esc(time)}</time><p>${esc(m.text)}</p>`
    $('log').appendChild(row)
    $('log').scrollTop = $('log').scrollHeight
    if (!chatOpen && !m.mine) {
      unread++
      render()
    }
  }
  $('chatForm').addEventListener('submit', e => {
    e.preventDefault()
    const v = $('chatInput').value.trim()
    if (!v) return
    send({ t: 'chat', text: v })
    $('chatInput').value = ''
  })
  addEventListener('pagehide', () => send({ t: 'bye' }))
})()
