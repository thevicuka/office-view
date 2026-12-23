/* Chat extras, the client half of src/lib/chatfiles.ts and chat-http.ts:
   clickable links, link cards (Google Docs, Sheets, Slides, Drive, Figma, Notion, GitHub, Loom) and file attachments.
   Everything is built with DOM calls and textContent, never with HTML strings from message text. */
ICON.clip =
  '<path d="M21 11.5 12.6 20a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.4 8.5a1.8 1.8 0 0 1-2.6-2.6l7.7-7.7"/>'
ICON.download = '<path d="M12 4v11m0 0 4-4m-4 4-4-4M5 20h14"/>'
const ChatX = (() => {
  const MAX_FILE = 25 * 1024 * 1024
  const MAX_FILES = 5
  /* extension -> short label shown on the file card */
  const KINDS = {
    png: 'Image',
    jpg: 'Image',
    jpeg: 'Image',
    gif: 'Image',
    webp: 'Image',
    pdf: 'PDF',
    doc: 'Word',
    docx: 'Word',
    xls: 'Excel',
    xlsx: 'Excel',
    ppt: 'PowerPoint',
    pptx: 'PowerPoint',
    odt: 'Text document',
    ods: 'Spreadsheet',
    odp: 'Presentation',
    rtf: 'Document',
    txt: 'Text',
    md: 'Text',
    csv: 'CSV',
    tsv: 'Text',
    log: 'Text',
    json: 'JSON',
  }
  const extOf = n => {
    const i = String(n).lastIndexOf('.')
    return i < 0 ? '' : n.slice(i + 1).toLowerCase()
  }
  const isImage = mime => String(mime || '').startsWith('image/')
  const kindOf = f => KINDS[extOf(f.name)] || 'File'
  const sizeText = n =>
    n < 1024
      ? n + ' B'
      : n < 1048576
        ? Math.max(1, Math.round(n / 1024)) + ' KB'
        : (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB'
  const el = (tag, cls, text) => {
    const e = document.createElement(tag)
    if (cls) e.className = cls
    if (text !== undefined) e.textContent = text
    return e
  }
  const svg = (name, size) => {
    const s = el('span', 'ic')
    s.innerHTML = icon(name, size || 18)
    return s
  }

  /* ---- links ---- */
  const URL_RE = /https?:\/\/[^\s<>"']+/g
  const TRAIL = /[.,;:!?)\]}'"]+$/
  const GOOGLE = {
    document: ['Google Doc', '#4285f4'],
    spreadsheets: ['Google Sheet', '#0f9d58'],
    presentation: ['Google Slides', '#f4b400'],
    forms: ['Google Form', '#7248b9'],
    drawings: ['Google Drawing', '#db4437'],
  }
  const classify = raw => {
    let u
    try {
      u = new URL(raw)
    } catch {
      return null
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    const h = u.hostname.toLowerCase().replace(/^www\./, '')
    // a bad escape such as %E0%A4%A must not throw: one broken link would stop the whole room history rendering
    const safeDecode = x => {
      try {
        return decodeURIComponent(x)
      } catch {
        return x
      }
    }
    const seg = u.pathname.split('/').filter(Boolean)
    const out = (kind, type, color, glyph, fallback) => ({
      kind,
      type,
      color,
      glyph,
      host: h,
      fallback: fallback || type,
      url: u.href,
    })
    if (h === 'docs.google.com') {
      const g = GOOGLE[seg[0]]
      return g
        ? out('google', g[0], g[1], seg[0])
        : out('google', 'Google Docs', '#4285f4', 'document')
    }
    if (h === 'sheets.google.com') return out('google', 'Google Sheet', '#0f9d58', 'spreadsheets')
    if (h === 'slides.google.com') return out('google', 'Google Slides', '#f4b400', 'presentation')
    if (h === 'drive.google.com')
      return out(
        'google',
        seg.includes('folders') ? 'Google Drive folder' : 'Google Drive file',
        '#1fa463',
        'drive'
      )
    if (h === 'figma.com')
      return out(
        'figma',
        'Figma',
        '#a259ff',
        'F',
        seg[1] ? safeDecode(seg[1]).replace(/-/g, ' ') : 'Figma file'
      )
    if (
      h === 'notion.so' ||
      h === 'notion.site' ||
      h.endsWith('.notion.site') ||
      h.endsWith('.notion.so')
    )
      return out('notion', 'Notion', '#cfd3e4', 'N', 'Notion page')
    if (h === 'github.com') {
      const repo = seg.length >= 2 ? seg[0] + '/' + seg[1] : seg[0] || 'GitHub'
      const type =
        seg[2] === 'pull'
          ? 'GitHub pull request'
          : seg[2] === 'issues'
            ? 'GitHub issue'
            : seg.length >= 2
              ? 'GitHub repository'
              : 'GitHub'
      return out(
        'github',
        type,
        '#9aa3c7',
        'GH',
        repo + (seg[3] && /^\d+$/.test(seg[3]) ? ' #' + seg[3] : '')
      )
    }
    if (h === 'loom.com') return out('loom', 'Loom video', '#8a7bff', 'L', 'Loom video')
    return null
  }

  const glyph = info => {
    const s = el('span', 'lc-ico')
    s.style.setProperty('--c', info.color)
    const g = info.glyph
    const paths = {
      document: '<path d="M7 3h7l4 4v14H7zM14 3v4h4M9.5 12h5M9.5 15h5M9.5 18h3"/>',
      spreadsheets: '<path d="M7 3h10v18H7zM7 8h10M7 13h10M12 8v13"/>',
      presentation:
        '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M12 16v4M8 20h8"/>',
      forms: '<path d="M7 3h10v18H7zM10 8h4M10 12h4M10 16h2"/>',
      drawings: '<path d="M4 20l4-1 11-11-3-3L5 16zM14 7l3 3"/>',
      drive: '<path d="M9 4h6l6 10-3 5H6l-3-5zM9 4l6 10h6M15 4 9 14H3"/>',
    }
    if (paths[g])
      s.innerHTML =
        '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
        paths[g] +
        '</svg>'
    else s.textContent = g
    return s
  }

  const titles = new Map()
  const getTitle = info => {
    if (titles.has(info.url)) return titles.get(info.url)
    const p = fetch(ChatX.base + '/api/chat/link?url=' + encodeURIComponent(info.url), {
      cache: 'no-store',
    })
      .then(r => (r.ok ? r.json() : { title: null }))
      .then(j => (typeof j.title === 'string' && j.title) || null)
      .catch(() => null)
    titles.set(info.url, p)
    return p
  }

  const chip = info => {
    const a = el('a', 'lchip')
    a.href = info.url
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    const t = el('span', 'lc-t'),
      name = el('b', '', info.fallback),
      sub = el('small', '', info.fallback === info.type ? info.host : info.type + ' · ' + info.host)
    t.append(name, sub)
    a.append(glyph(info), t)
    if (info.kind !== 'github')
      getTitle(info).then(title => {
        if (title) {
          name.textContent = title
          sub.textContent = info.type + ' · ' + info.host
        }
      })
    return a
  }

  const linkEl = url => {
    const a = el('a', 'lnk', url)
    a.href = url
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    return a
  }

  /* The message text as nodes: plain text with clickable links. Returns { nodes, urls }. */
  const linkify = text => {
    const nodes = [],
      urls = []
    let last = 0,
      m
    URL_RE.lastIndex = 0
    while ((m = URL_RE.exec(text))) {
      let url = m[0]
      const cut = TRAIL.exec(url)
      if (cut) {
        /* keep a closing bracket that has its opening bracket inside the link, like wiki links */
        const keep = cut[0].split('').filter(ch => ch === ')' && url.includes('(')).length
        url = url.slice(0, url.length - cut[0].length + keep)
      }
      if (!url) continue
      if (m.index > last) nodes.push(document.createTextNode(text.slice(last, m.index)))
      nodes.push(linkEl(url))
      urls.push(url)
      last = m.index + url.length
      URL_RE.lastIndex = last
    }
    if (last < text.length) nodes.push(document.createTextNode(text.slice(last)))
    return { nodes, urls }
  }

  const fileUrl = (f, dl) => ChatX.base + '/api/chat/file/' + f.id + (dl ? '?dl=1' : '')

  const attachment = f => {
    if (isImage(f.mime)) {
      const box = el('div', 'att att-img')
      const a = el('a', 'att-thumb')
      a.href = fileUrl(f)
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      const img = el('img')
      img.src = fileUrl(f)
      img.alt = f.name
      img.loading = 'lazy'
      img.decoding = 'async'
      a.appendChild(img)
      const row = el('div', 'att-row')
      const t = el('span', 'af-t'),
        n = el('b', '', f.name),
        s = el('small', '', sizeText(f.size))
      t.append(n, s)
      const dl = el('a', 'af-dl')
      dl.href = fileUrl(f, true)
      dl.setAttribute('download', f.name)
      dl.setAttribute('aria-label', 'Download ' + f.name)
      dl.appendChild(svg('download', 16))
      row.append(t, dl)
      box.append(a, row)
      return box
    }
    const box = el('div', 'att att-file')
    const ico = el('span', 'af-ico', (extOf(f.name) || 'file').slice(0, 4).toUpperCase())
    const t = el('span', 'af-t'),
      n = el('b', '', f.name),
      s = el('small', '', kindOf(f) + ' · ' + sizeText(f.size))
    t.append(n, s)
    const dl = el('a', 'af-dl')
    dl.href = fileUrl(f, true)
    dl.setAttribute('download', f.name)
    dl.setAttribute('aria-label', 'Download ' + f.name)
    dl.appendChild(svg('download', 18))
    box.append(ico, t, dl)
    return box
  }

  /* The whole body of a chat message: text with links, link cards, attachments. */
  const body = m => {
    const frag = document.createDocumentFragment()
    const text = String(m.text || '')
    const { nodes, urls } = linkify(text)
    const infos = [...new Set(urls)].map(classify).filter(Boolean).slice(0, 3)
    /* a message that is only one card link shows the card alone, not the long address as well */
    const onlyLink = infos.length === 1 && text.trim() === infos[0].url
    if (text && !onlyLink) {
      const t = el('div', 'txt')
      nodes.forEach(n => t.appendChild(n))
      frag.appendChild(t)
    }
    infos.forEach(i => frag.appendChild(chip(i)))
    ;(m.files || []).forEach(f => frag.appendChild(attachment(f)))
    return frag
  }

  /* Words for notifications and the speech bubble over a head. */
  const summary = m =>
    m.text ||
    ((m.files || []).length > 1
      ? 'Shared ' + m.files.length + ' files'
      : (m.files || [])[0]
        ? 'Shared ' + m.files[0].name
        : '')

  /* ---- uploading ---- */
  /* null when the file is fine to try, else what to tell the person */
  const check = file => {
    if (!file.size) return 'That file is empty.'
    if (file.size > MAX_FILE) return 'That file is over 25 MB.'
    if (!KINDS[extOf(file.name)])
      return 'That file type is not allowed. Use PDF, Office documents, pictures or text files.'
    return null
  }
  /* resolves with the file record; rejects with an Error whose message is shown to the person */
  const upload = (file, room, oid, onProgress) => {
    const xhr = new XMLHttpRequest()
    const done = new Promise((resolve, reject) => {
      xhr.open('POST', ChatX.base + '/api/chat/upload')
      xhr.setRequestHeader('x-file-name', encodeURIComponent(file.name))
      xhr.setRequestHeader('x-chat-room', room || '-')
      xhr.setRequestHeader('x-chat-oid', oid || '')
      xhr.upload.onprogress = e => {
        if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total)
      }
      xhr.onload = () => {
        let j = {}
        try {
          j = JSON.parse(xhr.responseText)
        } catch {
          /* not JSON: use the generic message below */
        }
        if (xhr.status === 401) {
          location.reload()
          return
        }
        if (xhr.status === 200 && j.file) resolve(j.file)
        else reject(new Error(j.error || 'Could not upload that file.'))
      }
      xhr.onerror = () => reject(new Error('Could not upload that file. Check your connection.'))
      xhr.onabort = () => reject(new Error('cancelled'))
      xhr.send(file)
    })
    return { done, abort: () => xhr.abort() }
  }
  const discard = id => {
    fetch(ChatX.base + '/api/chat/file/' + id, { method: 'DELETE' }).catch(() => {})
  }

  return {
    base: '',
    MAX_FILES,
    linkify,
    classify,
    body,
    summary,
    attachment,
    check,
    upload,
    discard,
    sizeText,
    kindOf,
    isImage,
    extOf,
    accept: Object.keys(KINDS)
      .map(k => '.' + k)
      .join(','),
  }
})()
