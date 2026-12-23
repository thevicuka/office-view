// WebRTC relay (TURN). STUN alone fails between people behind different NATs.
// Configure ONE of these in .env (bun loads it automatically):
//   1. coturn you host:   TURN_URLS=turn:turn.example.com:3478,turns:turn.example.com:5349  +  TURN_SECRET=<coturn static-auth-secret>
//      (short-lived per-request credentials are derived from the secret, nothing long-lived reaches browsers)
//   2. Cloudflare TURN:   CF_TURN_KEY_ID=...  +  CF_TURN_API_TOKEN=...
//   3. Fixed credentials: TURN_URLS=...  +  TURN_USER=...  +  TURN_PASS=...   (simplest; the password is visible to clients)
import { createHmac } from 'node:crypto'
import type { TurnConfig } from '@/config/env'
import type { IceServer } from '@/types'

const STUN: IceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }]

interface CloudflareTurnResponse {
  iceServers?: IceServer | IceServer[]
}

let cfCache: { exp: number; servers: IceServer[] } | null = null

const fetchCloudflare = async (keyId: string, token: string): Promise<void> => {
  try {
    const r = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: 86400 }),
      }
    )
    // Cloudflare's documented response shape; any other shape yields an empty server list.
    const j = (await r.json()) as CloudflareTurnResponse
    cfCache = { exp: Date.now() + 6 * 3600e3, servers: [j.iceServers].flat().filter(s => !!s) }
  } catch (e) {
    console.error('cloudflare turn failed:', e instanceof Error ? e.message : e)
  }
}

export const getIce = async (turn: TurnConfig): Promise<IceServer[]> => {
  const { urls } = turn
  if (turn.cfKeyId && turn.cfApiToken) {
    if (!cfCache || cfCache.exp < Date.now()) await fetchCloudflare(turn.cfKeyId, turn.cfApiToken)
    if (cfCache) return [...STUN, ...cfCache.servers]
  }
  if (urls.length && turn.secret) {
    // coturn REST-API style, expires in 6h
    const username = `${Math.floor(Date.now() / 1000) + 6 * 3600}:office`
    const credential = createHmac('sha1', turn.secret).update(username).digest('base64')
    return [...STUN, { urls, username, credential }]
  }
  if (urls.length && turn.user) {
    return [...STUN, { urls, username: turn.user, credential: turn.pass || '' }]
  }
  return STUN
}

/**
 * Relay servers for one guest: a coturn credential of its own that ends when its link ends (4 hours at most).
 * It is derived from the secret, stored nowhere, and named by link and guest number only (never a name).
 * Only the coturn kind is used for guests; any other setup gives them STUN alone.
 */
export const guestIce = (turn: TurnConfig, tag: string, until: number): IceServer[] => {
  if (!turn.urls.length || !turn.secret) return STUN
  const username = `${Math.ceil(until / 1000)}:${tag}`
  const credential = createHmac('sha1', turn.secret).update(username).digest('base64')
  return [...STUN, { urls: turn.urls, username, credential }]
}
