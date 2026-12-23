// Meeting recorder. Runs in one browser in the call (the server picks it): draws every person's
// video tile (or their portrait when the camera is off) onto a 1280x720 canvas, mixes all voices,
// and records both with MediaRecorder. While someone shares their screen, the screen is the big
// tile and the people sit in a strip beside it; the latest share wins, and the grid comes back
// when sharing stops. A 5 s piece is posted to the office server as soon as it is
// ready, in order, with retries, so a crash or a closed tab loses at most the last few seconds.
// The server uploads the finished file to Google Drive.
window.Recorder = (function () {
  const W = 1280,
    H = 720,
    FPS = 15,
    SLICE = 5000
  let cur = null // the recording in progress

  const pickMime = () =>
    [
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9,opus',
      'video/webm',
      'video/mp4;codecs=avc1,mp4a',
      'video/mp4',
    ].find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || ''
  const supported = () =>
    !!(window.MediaRecorder && HTMLCanvasElement.prototype.captureStream && pickMime())

  // A worker's timer keeps ticking in a background tab, where requestAnimationFrame stops.
  const ticker = fn => {
    try {
      const url = URL.createObjectURL(
        new Blob([`setInterval(() => postMessage(0), ${Math.round(1000 / FPS)})`], {
          type: 'text/javascript',
        })
      )
      const w = new Worker(url)
      w.onmessage = fn
      return () => {
        w.terminate()
        URL.revokeObjectURL(url)
      }
    } catch {
      const t = setInterval(fn, 1000 / FPS)
      return () => clearInterval(t)
    }
  }

  const fmt = ms => {
    const s = Math.max(0, Math.floor(ms / 1000))
    return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
  }

  function tile(r, c, s, x, y, cw, ch) {
    c.save()
    c.beginPath()
    c.roundRect(x, y, cw, ch, 12)
    c.clip()
    c.fillStyle = '#1b2036'
    c.fillRect(x, y, cw, ch)
    let v = r.videos.get(s.id)
    const vt = s.camOn && s.stream && s.stream.getVideoTracks()[0]
    if (vt) {
      if (!v) {
        v = document.createElement('video')
        v.muted = true
        v.playsInline = true
        r.videos.set(s.id, v)
      }
      if (v.srcObject !== s.stream) {
        v.srcObject = s.stream
        v.play().catch(() => {})
      }
    }
    if (vt && v && v.videoWidth) {
      // cover the cell, like the tiles on screen
      const k = Math.max(cw / v.videoWidth, ch / v.videoHeight),
        dw = v.videoWidth * k,
        dh = v.videoHeight * k
      c.drawImage(v, x + (cw - dw) / 2, y + (ch - dh) / 2, dw, dh) // not mirrored: the file shows people as others see them
    } else if (s.img && s.img.complete && s.img.naturalWidth) {
      const sz = Math.min(cw, ch) * 0.45
      c.imageSmoothingEnabled = false
      c.drawImage(s.img, x + (cw - sz) / 2, y + (ch - sz) / 2 - 10, sz, sz)
      c.imageSmoothingEnabled = true
    }
    c.restore()
    label(c, s.name, x, y, ch, cw)
  }

  function label(c, text, x, y, ch, cw) {
    c.font = '600 18px system-ui, sans-serif'
    let t = text
    const max = cw - 40
    while (t.length > 3 && c.measureText(t).width > max) t = t.slice(0, -2)
    if (t !== text) t = t.trimEnd() + '...'
    const tw = c.measureText(t).width
    c.fillStyle = 'rgba(0,0,0,.55)'
    c.beginPath()
    c.roundRect(x + 10, y + ch - 38, tw + 20, 28, 8)
    c.fill()
    c.fillStyle = '#fff'
    c.fillText(t, x + 20, y + ch - 18)
  }

  /** The shared screen to show big: the most recent sharer whose picture is already flowing, or null. */
  function pickShare(r) {
    const list = (r.screens ? r.screens() : []).filter(s => s && s.stream),
      live = new Set()
    let best = null
    list.forEach(s => {
      live.add(s.id)
      if (!r.shareSince.has(s.id)) r.shareSince.set(s.id, Date.now())
      let v = r.svideos.get(s.id)
      if (!v) {
        v = document.createElement('video')
        v.muted = true
        v.playsInline = true
        r.svideos.set(s.id, v)
      }
      if (v.srcObject !== s.stream) {
        v.srcObject = s.stream
        v.play().catch(() => {})
      }
      if (v.videoWidth && (!best || r.shareSince.get(s.id) >= r.shareSince.get(best.s.id)))
        best = { s, v }
    })
    r.svideos.forEach((v, id) => {
      if (!live.has(id)) {
        v.srcObject = null
        r.svideos.delete(id)
        r.shareSince.delete(id)
      }
    })
    return best
  }

  function draw(r) {
    const c = r.ctx,
      srcs = r.sources().slice(0, 16),
      n = Math.max(1, srcs.length),
      pad = 10,
      top = 44
    c.fillStyle = '#0f1220'
    c.fillRect(0, 0, W, H)
    const share = pickShare(r)
    if (share) {
      // screen on the left (fitted whole, not cropped), people in a strip on the right
      const cols = n > 5 ? 2 : 1,
        stripW = cols === 2 ? 420 : 250,
        rows = Math.ceil(n / cols)
      const sx = pad,
        sy = top + pad,
        sw = W - stripW - pad * 3,
        sh = H - top - pad * 2
      const cw = (stripW - pad * (cols - 1)) / cols,
        ch = Math.min(cw * 0.75, (sh - pad * (rows - 1)) / rows)
      const bx = W - pad - stripW,
        by = sy + (sh - (ch * rows + pad * (rows - 1))) / 2
      c.save()
      c.beginPath()
      c.roundRect(sx, sy, sw, sh, 12)
      c.clip()
      c.fillStyle = '#05060c'
      c.fillRect(sx, sy, sw, sh)
      const v = share.v,
        k = Math.min(sw / v.videoWidth, sh / v.videoHeight),
        dw = v.videoWidth * k,
        dh = v.videoHeight * k
      c.imageSmoothingQuality = 'high'
      c.drawImage(v, sx + (sw - dw) / 2, sy + (sh - dh) / 2, dw, dh)
      c.restore()
      label(c, `${share.s.name}'s screen`, sx, sy, sh, sw)
      srcs.forEach((s, i) =>
        tile(r, c, s, bx + (i % cols) * (cw + pad), by + Math.floor(i / cols) * (ch + pad), cw, ch)
      )
    } else {
      const cols = Math.ceil(Math.sqrt(n)),
        rows = Math.ceil(n / cols)
      const cw = (W - pad * (cols + 1)) / cols,
        ch = (H - top - pad * (rows + 1)) / rows
      srcs.forEach((s, i) =>
        tile(
          r,
          c,
          s,
          pad + (i % cols) * (cw + pad),
          top + pad + Math.floor(i / cols) * (ch + pad),
          cw,
          ch
        )
      )
    }
    const seen = new Set(srcs.map(s => s.id))
    r.videos.forEach((v, id) => {
      if (!seen.has(id)) {
        v.srcObject = null
        r.videos.delete(id)
      }
    })
    c.fillStyle = '#e5484d'
    c.beginPath()
    c.arc(22, 22, 8, 0, Math.PI * 2)
    c.fill()
    c.font = '700 18px system-ui, sans-serif'
    c.fillStyle = '#fff'
    c.fillText(`REC  ${r.roomName}  ${fmt(Date.now() - r.at)}`, 40, 29)
  }

  /** Adds any voice that joined since the last look to the mix (and drops ones that ended). */
  function mixVoices(r) {
    const want = new Map()
    r.sources().forEach(s =>
      (s.audio || []).forEach(t => {
        if (t.readyState === 'live') want.set(t.id, t)
      })
    )
    /* sound that comes with a shared screen, if the share has any */
    ;(r.screens ? r.screens() : []).forEach(
      s =>
        s &&
        s.stream &&
        s.stream.getAudioTracks().forEach(t => {
          if (t.readyState === 'live') want.set(t.id, t)
        })
    )
    want.forEach((t, id) => {
      if (!r.voices.has(id)) {
        try {
          const n = r.ac.createMediaStreamSource(new MediaStream([t]))
          n.connect(r.dest)
          r.voices.set(id, n)
        } catch {}
      }
    })
    r.voices.forEach((n, id) => {
      if (!want.has(id)) {
        try {
          n.disconnect()
        } catch {}
        r.voices.delete(id)
      }
    })
  }

  // ---- upload: one piece at a time, in order, retried until the server has it ----------------
  async function pump(r) {
    if (r.sending) return
    r.sending = true
    while (r.queue.length && !r.dead) {
      const q = r.queue[0]
      try {
        const res = await fetch(r.url, {
          method: 'POST',
          credentials: 'same-origin',
          keepalive: q.blob.size < 60000,
          headers: {
            'Content-Type': r.mime || 'video/webm',
            'X-Rec-Part': r.part,
            'X-Rec-Key': r.key,
            'X-Rec-Seq': String(q.seq),
            'X-Rec-Final': q.final ? '1' : '0',
          },
          body: q.blob,
        })
        if (res.ok) {
          r.queue.shift()
          r.fails = 0
          continue
        }
        if (res.status === 403 || res.status === 409 || res.status === 400) {
          r.dead = true
          break
        } // this part is closed on the server
        throw new Error('HTTP ' + res.status)
      } catch {
        r.fails = (r.fails || 0) + 1
        await new Promise(ok => setTimeout(ok, Math.min(15000, 500 * 2 ** r.fails)))
        if (r.fails > 40) {
          r.dead = true
          break
        }
      }
    }
    r.sending = false
    if (r.stopped && !r.queue.length) r.done()
  }

  /**
   * opts: { part, key, at, roomName, url, sources: () => [{ id, name, stream, camOn, img, audio: [tracks] }],
   *         screens: () => [{ id, name, stream }] (people sharing a screen right now), onFail(msg) }
   */
  function start(opts) {
    if (cur) stop(cur.part)
    if (!supported()) {
      opts.onFail && opts.onFail('This browser cannot record. Try Chrome, Edge or Firefox.')
      return false
    }
    const canvas = document.createElement('canvas')
    canvas.width = W
    canvas.height = H
    const AC = window.AudioContext || window.webkitAudioContext,
      ac = new AC(),
      dest = ac.createMediaStreamDestination()
    ac.resume().catch(() => {})
    const r = {
      ...opts,
      canvas,
      ctx: canvas.getContext('2d'),
      ac,
      dest,
      videos: new Map(),
      svideos: new Map(),
      shareSince: new Map(),
      voices: new Map(),
      queue: [],
      seq: 0,
      mime: pickMime(),
      stopped: false,
      done: () => {},
    }
    draw(r)
    const stream = new MediaStream([
      ...canvas.captureStream(FPS).getVideoTracks(),
      ...dest.stream.getAudioTracks(),
    ])
    try {
      r.rec = new MediaRecorder(stream, {
        mimeType: r.mime,
        videoBitsPerSecond: 1200000,
        audioBitsPerSecond: 64000,
      })
    } catch {
      ac.close().catch(() => {})
      opts.onFail && opts.onFail('This browser cannot record. Try Chrome, Edge or Firefox.')
      return false
    }
    r.mime = r.rec.mimeType || r.mime
    r.rec.ondataavailable = e => {
      if (e.data && e.data.size) {
        r.queue.push({ seq: r.seq++, blob: e.data })
        pump(r)
      }
    }
    r.rec.onstop = () => {
      r.queue.push({ seq: r.seq++, blob: new Blob([]), final: true })
      r.stopped = true
      pump(r)
    }
    r.rec.onerror = () => {
      opts.onFail && opts.onFail('Recording failed in this browser')
      stop(r.part)
    }
    r.stopTick = ticker(() => draw(r))
    mixVoices(r)
    r.mixTimer = setInterval(() => mixVoices(r), 1000)
    r.rec.start(SLICE)
    cur = r
    return true
  }

  /** Stops and sends what is left; resolves once the server has the whole file (or gave up). */
  function stop(part) {
    const r = cur
    if (!r || (part && r.part !== part)) return Promise.resolve()
    cur = null
    return new Promise(ok => {
      r.done = () => {
        r.ac.close().catch(() => {})
        ok()
      }
      r.stopTick()
      clearInterval(r.mixTimer)
      r.videos.forEach(v => {
        v.srcObject = null
      })
      r.svideos.forEach(v => {
        v.srcObject = null
      })
      try {
        if (r.rec.state !== 'inactive') r.rec.stop()
        else {
          r.stopped = true
          pump(r)
        }
      } catch {
        r.stopped = true
        pump(r)
      }
      setTimeout(ok, 30000)
    })
  }

  return { start, stop, supported, active: () => (cur ? cur.part : null) }
})()
