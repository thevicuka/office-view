// A small stand-in for Google's OAuth token endpoint and the Drive v3 API (folders and resumable
// uploads), so recording tests run offline and check exactly what the office sends.
export interface FakeFile {
  id: string
  name: string
  parents: string[]
  mimeType: string
  data?: Buffer
}

export const startFakeGoogle = () => {
  const files = new Map<string, FakeFile>()
  const sessions = new Map<string, { meta: FakeFile; size: number; got: Buffer[]; have: number }>()
  const log: string[] = []
  let nextId = 1
  let failNextPut = 0
  const tokens = { refresh: 'refresh-1', access: 'access-1' }

  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const u = new URL(req.url)
      log.push(`${req.method} ${u.pathname}`)
      if (u.pathname === '/token') {
        const f = new URLSearchParams(await req.text())
        if (f.get('grant_type') === 'authorization_code' && f.get('code') === 'good-code') {
          const idToken = `x.${Buffer.from(JSON.stringify({ email: 'team@example.com' })).toString('base64url')}.y`
          return Response.json({
            access_token: tokens.access,
            refresh_token: tokens.refresh,
            expires_in: 3600,
            id_token: idToken,
          })
        }
        if (f.get('grant_type') === 'refresh_token' && f.get('refresh_token') === tokens.refresh)
          return Response.json({ access_token: tokens.access, expires_in: 3600 })
        return Response.json({ error: 'invalid_grant' }, { status: 400 })
      }
      const authed = req.headers.get('authorization') === `Bearer ${tokens.access}`
      if (u.pathname === '/drive/files' && req.method === 'GET') {
        if (!authed) return new Response('no', { status: 401 })
        const q = u.searchParams.get('q') || ''
        const name = /name='((?:[^'\\]|\\.)*)'/.exec(q)?.[1]?.replace(/\\(.)/g, '$1')
        const parent = /'([^']+)' in parents/.exec(q)?.[1]
        const hit = [...files.values()].filter(
          f => f.name === name && f.parents.includes(parent || '')
        )
        return Response.json({ files: hit.map(f => ({ id: f.id })) })
      }
      if (u.pathname === '/drive/files' && req.method === 'POST') {
        if (!authed) return new Response('no', { status: 401 })
        const b = (await req.json()) as FakeFile
        const f = { ...b, id: `folder${nextId++}` }
        files.set(f.id, f)
        return Response.json({ id: f.id })
      }
      if (u.pathname === '/upload/files' && req.method === 'POST') {
        if (!authed) return new Response('no', { status: 401 })
        const b = (await req.json()) as FakeFile
        const sid = `s${nextId++}`
        sessions.set(sid, {
          meta: { ...b, id: `file${nextId++}` },
          size: Number(req.headers.get('x-upload-content-length')),
          got: [],
          have: 0,
        })
        return new Response(null, {
          status: 200,
          headers: { Location: `${u.origin}/session/${sid}` },
        })
      }
      if (u.pathname.startsWith('/session/') && req.method === 'PUT') {
        const s = sessions.get(u.pathname.slice(9))
        if (!s) return new Response('gone', { status: 404 })
        const range = req.headers.get('content-range') || ''
        const body = Buffer.from(await req.arrayBuffer())
        const rangeHeader = (): Record<string, string> =>
          s.have ? { Range: `bytes=0-${s.have - 1}` } : {}
        if (range.startsWith('bytes */')) {
          if (s.have === s.size)
            return Response.json({
              id: s.meta.id,
              webViewLink: `https://drive.google.com/file/d/${s.meta.id}/view`,
            })
          return new Response(null, { status: 308, headers: rangeHeader() })
        }
        if (failNextPut > 0) {
          failNextPut--
          return new Response('busy', { status: 503 })
        }
        const m = /bytes (\d+)-(\d+)\/(\d+)/.exec(range)
        if (!m || Number(m[1]) !== s.have) return new Response('bad range', { status: 400 })
        s.got.push(body)
        s.have += body.length
        if (s.have < s.size) return new Response(null, { status: 308, headers: rangeHeader() })
        const f = { ...s.meta, data: Buffer.concat(s.got) }
        files.set(f.id, f)
        return Response.json({
          id: f.id,
          webViewLink: `https://drive.google.com/file/d/${f.id}/view`,
        })
      }
      return new Response('not found', { status: 404 })
    },
  })
  const origin = `http://127.0.0.1:${server.port}`
  return {
    origin,
    files,
    log,
    failPuts: (n: number) => {
      failNextPut = n
    },
    env: {
      GOOGLE_CLIENT_ID: 'client-id',
      GOOGLE_CLIENT_SECRET: 'client-secret',
      GOOGLE_AUTH_URL: `${origin}/auth`,
      GOOGLE_TOKEN_URL: `${origin}/token`,
      GOOGLE_DRIVE_API_URL: `${origin}/drive`,
      GOOGLE_DRIVE_UPLOAD_URL: `${origin}/upload`,
    },
    /** Folder path of a file, "Office View Recordings/Meeting 1/2026-12-19". */
    pathOf: (f: FakeFile): string => {
      const names: string[] = []
      let p = f.parents[0]
      while (p && p !== 'root') {
        const d = files.get(p)
        if (!d) break
        names.unshift(d.name)
        p = d.parents[0]
      }
      return names.join('/')
    },
    stop: () => server.stop(true),
  }
}
