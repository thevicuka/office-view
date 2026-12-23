// Google Drive for meeting recordings. One OAuth connection owned by your team's Google account: an
// admin clicks "Connect Google Drive" once, and the refresh token is kept in DATA_DIR/google-drive.json
// (mode 600). It never reaches a browser. The scope is drive.file, so the office can only see the
// folders and files it created itself, nothing else in that Drive.
import { chmodSync, existsSync, openSync, readSync, closeSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { readJson, writeJsonAtomic } from '@/lib/store'

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file'
/** Upload pieces: Google wants multiples of 256 KiB; 8 MiB keeps memory low on a small server. */
export const CHUNK = 8 * 1024 * 1024
const FOLDER = 'application/vnd.google-apps.folder'

export interface DriveConfig {
  /** Top-level Drive folder every recording goes under. */
  rootFolder: string
  clientId?: string
  clientSecret?: string
  /** Overridable for tests (a fake Google on localhost). */
  authUrl: string
  tokenUrl: string
  apiUrl: string
  uploadUrl: string
}

export const loadDriveConfig = (
  env: Record<string, string | undefined> = process.env
): DriveConfig => ({
  rootFolder:
    (env.DRIVE_FOLDER || '').trim() || `${(env.APP_NAME || '').trim() || 'Office View'} Recordings`,
  clientId: env.GOOGLE_CLIENT_ID,
  clientSecret: env.GOOGLE_CLIENT_SECRET,
  authUrl: env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token',
  apiUrl: env.GOOGLE_DRIVE_API_URL || 'https://www.googleapis.com/drive/v3',
  uploadUrl: env.GOOGLE_DRIVE_UPLOAD_URL || 'https://www.googleapis.com/upload/drive/v3',
})

interface Saved {
  refreshToken?: string
  email?: string
  connectedAt?: number
  /** Folder path ("Office View Recordings/Conference room/2026-12-19") -> Drive folder id. */
  folders?: Record<string, string>
}

export interface UploadDone {
  id: string
  url: string
}

export type Drive = ReturnType<typeof createDrive>

export const createDrive = (cfg: DriveConfig, dataDir: string, fetchFn: typeof fetch = fetch) => {
  const FILE = join(dataDir, 'google-drive.json')
  const saved: Saved = readJson<Saved>(FILE, {})
  const save = () => {
    writeJsonAtomic(FILE, saved)
    try {
      chmodSync(FILE, 0o600)
    } catch {
      // best effort: the data folder itself is private on the server
    }
  }
  let access: { token: string; until: number } | null = null

  const configured = () => !!(cfg.clientId && cfg.clientSecret)
  const connected = () => configured() && !!saved.refreshToken

  const form = (o: Record<string, string>) => new URLSearchParams(o).toString()

  const accessToken = async (): Promise<string> => {
    if (access && Date.now() < access.until - 60_000) return access.token
    if (!connected()) throw new Error('Google Drive is not connected')
    const res = await fetchFn(cfg.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({
        client_id: cfg.clientId as string,
        client_secret: cfg.clientSecret as string,
        refresh_token: saved.refreshToken as string,
        grant_type: 'refresh_token',
      }),
    })
    const j = (await res.json().catch(() => ({}))) as {
      access_token?: string
      expires_in?: number
      error?: string
    }
    if (!res.ok || !j.access_token) {
      if (j.error === 'invalid_grant') {
        // revoked or expired: an admin has to connect again
        saved.refreshToken = undefined
        save()
      }
      throw new Error(`Google token refresh failed (${res.status} ${j.error || ''})`.trim())
    }
    access = { token: j.access_token, until: Date.now() + (j.expires_in || 3600) * 1000 }
    return access.token
  }

  const api = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const token = await accessToken()
    return fetchFn(path, {
      ...init,
      headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` },
    })
  }

  const q = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")

  /** Finds or makes one folder under `parent` ("root" for the top of My Drive). */
  const folder = async (name: string, parent: string): Promise<string> => {
    const query = `name='${q(name)}' and mimeType='${FOLDER}' and '${parent}' in parents and trashed=false`
    const found = await api(
      `${cfg.apiUrl}/files?${new URLSearchParams({ q: query, fields: 'files(id)', spaces: 'drive' })}`
    )
    if (found.ok) {
      const j = (await found.json()) as { files?: { id: string }[] }
      if (j.files?.[0]?.id) return j.files[0].id
    }
    const made = await api(`${cfg.apiUrl}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: FOLDER, parents: [parent] }),
    })
    if (!made.ok) throw new Error(`Could not create Drive folder ${name} (${made.status})`)
    return ((await made.json()) as { id: string }).id
  }

  /** "Office View Recordings/<room>/<date>", made on first use and remembered. */
  const folderPath = async (parts: string[]): Promise<string> => {
    saved.folders = saved.folders || {}
    let parent = 'root'
    let key = ''
    for (const name of [cfg.rootFolder, ...parts]) {
      key = key ? `${key}/${name}` : name
      let id = saved.folders[key]
      if (!id) {
        id = await folder(name, parent)
        saved.folders[key] = id
        save()
      }
      parent = id
    }
    return parent
  }

  /** Starts a resumable upload; the returned session URL is kept so a restart can carry on. */
  const startUpload = async (
    name: string,
    mimeType: string,
    size: number,
    parts: string[]
  ): Promise<string> => {
    const parent = await folderPath(parts)
    const res = await api(`${cfg.uploadUrl}/files?uploadType=resumable&fields=id,webViewLink`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(size),
      },
      body: JSON.stringify({ name, parents: [parent], mimeType }),
    })
    const loc = res.headers.get('location')
    if (res.status === 404 || res.status === 403) {
      // a folder we remembered may have been deleted: forget them and try again next time
      saved.folders = {}
      save()
    }
    if (!res.ok || !loc) throw new Error(`Could not start Drive upload (${res.status})`)
    return loc
  }

  /** How many bytes Google already has for a session; null when the session is gone. */
  const uploadedSoFar = async (session: string, size: number): Promise<number | 'done' | null> => {
    const res = await fetchFn(session, {
      method: 'PUT',
      headers: { 'Content-Range': `bytes */${size}` },
    })
    if (res.status === 200 || res.status === 201) return 'done'
    if (res.status === 308) {
      const r = res.headers.get('range')
      return r ? Number(r.split('-')[1]) + 1 : 0
    }
    return null
  }

  /**
   * Sends a file in 8 MiB pieces through a resumable session, starting where Google left off.
   * `onSession` is called with the session URL before the first byte, so it can be saved.
   */
  const upload = async (
    file: string,
    o: {
      name: string
      mimeType: string
      parts: string[]
      session?: string
      onSession: (s: string) => void
    }
  ): Promise<UploadDone> => {
    const size = statSync(file).size
    let session = o.session
    let from = 0
    if (session) {
      const had = await uploadedSoFar(session, size).catch(() => null)
      if (had === null) session = undefined
      else if (had !== 'done') from = had
    }
    if (!session) {
      session = await startUpload(o.name, o.mimeType, size, o.parts)
      o.onSession(session)
    }
    const fd = openSync(file, 'r')
    try {
      for (;;) {
        const len = Math.min(CHUNK, size - from)
        const buf = Buffer.alloc(len)
        if (len) readSync(fd, buf, 0, len, from)
        const res = await fetchFn(session, {
          method: 'PUT',
          headers: {
            'Content-Length': String(len),
            'Content-Range': size === 0 ? 'bytes */0' : `bytes ${from}-${from + len - 1}/${size}`,
          },
          body: buf,
        })
        if (res.status === 200 || res.status === 201) {
          const j = (await res.json()) as { id: string; webViewLink?: string }
          return { id: j.id, url: j.webViewLink || `https://drive.google.com/file/d/${j.id}/view` }
        }
        if (res.status === 308) {
          const r = res.headers.get('range')
          from = r ? Number(r.split('-')[1]) + 1 : 0
          continue
        }
        if (res.status === 404 || res.status === 410) {
          throw Object.assign(new Error('Drive upload session expired'), { expired: true })
        }
        throw new Error(`Drive upload failed (${res.status})`)
      }
    } finally {
      closeSync(fd)
    }
  }

  const authorizeUrl = (redirectUri: string, state: string) =>
    `${cfg.authUrl}?${new URLSearchParams({
      client_id: cfg.clientId || '',
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: `${DRIVE_SCOPE} openid email`,
      access_type: 'offline',
      prompt: 'consent',
      state,
    })}`

  /** Swaps the consent code for a refresh token, which is kept server-side only. */
  const finishConnect = async (code: string, redirectUri: string): Promise<string | undefined> => {
    const res = await fetchFn(cfg.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({
        code,
        client_id: cfg.clientId || '',
        client_secret: cfg.clientSecret || '',
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    })
    const j = (await res.json().catch(() => ({}))) as {
      refresh_token?: string
      access_token?: string
      expires_in?: number
      id_token?: string
    }
    if (!res.ok || !j.refresh_token)
      throw new Error(`Google did not return a refresh token (${res.status})`)
    let email: string | undefined
    try {
      const payload = JSON.parse(
        Buffer.from(String(j.id_token).split('.')[1], 'base64url').toString()
      )
      email = typeof payload.email === 'string' ? payload.email : undefined
    } catch {
      email = undefined
    }
    saved.refreshToken = j.refresh_token
    saved.email = email
    saved.connectedAt = Date.now()
    saved.folders = {}
    save()
    access = j.access_token
      ? { token: j.access_token, until: Date.now() + (j.expires_in || 3600) * 1000 }
      : null
    return email
  }

  return {
    rootFolder: cfg.rootFolder,
    configured,
    connected,
    email: () => saved.email,
    folderUrl: () =>
      saved.folders?.[cfg.rootFolder]
        ? `https://drive.google.com/drive/folders/${saved.folders[cfg.rootFolder]}`
        : null,
    authorizeUrl,
    finishConnect,
    upload,
    /** Kept for tests and the status page. */
    file: FILE,
    exists: () => existsSync(FILE),
  }
}
