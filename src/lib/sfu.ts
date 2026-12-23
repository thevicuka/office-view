// Server-relayed calls (SFU). In a mesh call every person uploads their voice, camera and screen once per
// other person, which breaks at around 11 people. Calls of SFU_MIN or more people
// go through a self-hosted LiveKit server instead: each person uploads once and the server forwards.
// Calls of 2 to SFU_MIN - 1 stay peer to peer (mesh). OFFICE_SFU=0 (or no key) turns the whole path off.
//
//   OFFICE_SFU=1                 the switch
//   SFU_API_KEY / SFU_API_SECRET the LiveKit server's key pair (docker-compose.yml passes the same pair to it)
//   SFU_URL                      optional; default: wss://<this page's host><base>/sfu (your HTTPS proxy forwards it to LiveKit)
//   SFU_MIN                      optional; people in a call before it moves to the SFU (default 5)
import { createHmac } from 'node:crypto'

type Env = Record<string, string | undefined>

export interface SfuConfig {
  on: boolean
  key: string
  secret: string
  url: string
  min: number
}

export const loadSfuConfig = (env: Env = process.env): SfuConfig => {
  const key = env.SFU_API_KEY || ''
  const secret = env.SFU_API_SECRET || ''
  const min = Math.round(Number(env.SFU_MIN) || 5)
  return {
    on: env.OFFICE_SFU === '1' && !!key && secret.length >= 32,
    key,
    secret,
    url: env.SFU_URL || '',
    min: Math.max(2, Math.min(50, min)),
  }
}

/** What a page needs to know up front: whether to use the SFU and from how many people on. */
export const sfuInfo = (c: SfuConfig) => ({ on: c.on, min: c.min })

const b64url = (v: string | Buffer) => Buffer.from(v).toString('base64url')

/** A LiveKit access token (HS256 JWT) for one person in one call, valid for six hours. */
export const sfuToken = (
  c: SfuConfig,
  identity: string,
  name: string,
  room: string,
  nowMs = Date.now()
): string => {
  const now = Math.floor(nowMs / 1000)
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = b64url(
    JSON.stringify({
      iss: c.key,
      sub: identity,
      jti: identity,
      name,
      nbf: now - 10,
      exp: now + 6 * 3600,
      video: {
        room,
        roomJoin: true,
        canPublish: true,
        canSubscribe: true,
        canPublishData: false,
        canUpdateOwnMetadata: false,
      },
    })
  )
  const sig = createHmac('sha256', c.secret).update(`${head}.${body}`).digest('base64url')
  return `${head}.${body}.${sig}`
}

/** Call names are "<office room>~<group>": a person may only get a token for a call in the room they stand in. */
export const SFU_ROOM = /^([a-z0-9_-]{1,40})~([a-z0-9_-]{1,40})$/i
export const sfuRoomOf = (call: string): string | null => SFU_ROOM.exec(call)?.[1] ?? null
