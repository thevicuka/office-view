// Web Push for the phone app: "someone is at your desk", waves, knocks and meetings starting, when the
// Office is not open on the phone. Standard Web Push (RFC 8030/8291/8292) with VAPID keys this server
// makes for itself on first start (DATA_DIR/vapid.json): no paid service, no third-party account.
// Browsers deliver through their own push service (Google for Chrome/Android, Apple for iPhone).
import {
  createECDH,
  createCipheriv,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
  type KeyObject,
} from 'node:crypto'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
type Jwk = { kty?: string; crv?: string; x?: string; y?: string; d?: string }
import { jsonFile, readJson } from '@/lib/store'
import { validTimeZone } from '@/lib/meeting-mail'

export type PushSubscriptionJson = {
  endpoint: string
  keys: { p256dh: string; auth: string }
  /** Which device made it: a phone (always alerted) or a desktop (skipped while it has the Office in focus). Missing on old ones: treated as a phone. */
  phone?: boolean
}
export type PushMessage = { title: string; body: string; tag: string }
type Fetch = (url: string, init: RequestInit) => Promise<{ status: number }>

const b64u = (b: Buffer) => b.toString('base64url')
const unb64u = (s: string) => Buffer.from(s, 'base64url')

/**
 * Only the browsers' own push services: a subscription is sent by the page, so without this list a
 * signed-in person could make the server POST to any address (an internal one included).
 */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^(.+\.)?push\.apple\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^(.+\.)?push\.services\.mozilla\.com$/,
  /^(.+\.)?notify\.windows\.com$/,
]
export const pushEndpointAllowed = (endpoint: string): boolean => {
  try {
    const u = new URL(endpoint)
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some(re => re.test(u.hostname))
  } catch {
    return false
  }
}

/** A subscription as the page sent it, checked; null when anything is off. */
export const cleanSubscription = (v: unknown): PushSubscriptionJson | null => {
  if (typeof v !== 'object' || v === null) return null
  const r = v as Record<string, unknown>
  const keys = (typeof r.keys === 'object' && r.keys !== null ? r.keys : {}) as Record<
    string,
    unknown
  >
  if (typeof r.endpoint !== 'string' || r.endpoint.length > 1000) return null
  if (!pushEndpointAllowed(r.endpoint)) return null
  if (typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') return null
  const p = unb64u(keys.p256dh)
  const a = unb64u(keys.auth)
  if (p.length !== 65 || p[0] !== 4 || a.length !== 16) return null
  return {
    endpoint: r.endpoint,
    keys: { p256dh: keys.p256dh, auth: keys.auth },
    ...(typeof r.phone === 'boolean' ? { phone: r.phone } : {}),
  }
}

/** RFC 8291 (aes128gcm): the message encrypted for one browser, as the request body. */
export const encryptPayload = (sub: PushSubscriptionJson, plaintext: Buffer): Buffer => {
  const uaPublic = unb64u(sub.keys.p256dh)
  const authSecret = unb64u(sub.keys.auth)
  const ecdh = createECDH('prime256v1')
  const asPublic = ecdh.generateKeys()
  const shared = ecdh.computeSecret(uaPublic)
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic])
  const ikm = Buffer.from(hkdfSync('sha256', shared, authSecret, keyInfo, 32))
  const salt = randomBytes(16)
  const cek = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
  )
  const nonce = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12)
  )
  const cipher = createCipheriv('aes-128-gcm', cek, nonce)
  const body = Buffer.concat([
    cipher.update(Buffer.concat([plaintext, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ])
  const rs = Buffer.alloc(4)
  rs.writeUInt32BE(4096)
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body])
}

type Vapid = { publicKey: string; privateKey: KeyObject }
const loadVapid = (dataDir: string): Vapid => {
  const file = join(dataDir, 'vapid.json')
  if (!existsSync(file)) {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    writeFileSync(file, JSON.stringify({ jwk: privateKey.export({ format: 'jwk' }) }))
    try {
      chmodSync(file, 0o600)
    } catch {
      // best effort: the data folder is private to the app already
    }
  }
  const { jwk } = JSON.parse(readFileSync(file, 'utf8')) as { jwk: Jwk }
  const privateKey = createPrivateKey({ key: jwk, format: 'jwk' })
  const pub = createPublicKey(privateKey).export({ format: 'jwk' }) as Jwk
  const raw = Buffer.concat([Buffer.from([4]), unb64u(pub.x ?? ''), unb64u(pub.y ?? '')])
  return { publicKey: b64u(raw), privateKey }
}

/** RFC 8292: the signed token that says this server sent the push. */
export const vapidHeader = (vapid: Vapid, endpoint: string, nowS: number): string => {
  const aud = new URL(endpoint).origin
  const head = b64u(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const claims = b64u(
    Buffer.from(
      JSON.stringify({
        aud,
        exp: nowS + 12 * 3600,
        sub: process.env.VAPID_SUBJECT || 'https://github.com/thevicuka/office-view',
      })
    )
  )
  const sig = sign('sha256', Buffer.from(`${head}.${claims}`), {
    key: vapid.privateKey,
    dsaEncoding: 'ieee-p1363',
  })
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${vapid.publicKey}`
}

export type Push = ReturnType<typeof createPush>

/** Subscriptions by person (oid), saved in DATA_DIR/push.json. At most 5 devices a person. */
export const createPush = (
  dataDir: string,
  opts: { fetch?: Fetch; log?: (line: string) => void } = {}
) => {
  const send: Fetch = opts.fetch ?? ((url, init) => fetch(url, init))
  const log = opts.log ?? ((line: string) => console.log(line))
  const vapid = loadVapid(dataDir)
  const FILE = join(dataDir, 'push.json')
  const subs: Record<string, PushSubscriptionJson[]> = {}
  Object.entries(readJson<Record<string, unknown[]>>(FILE, {})).forEach(([oid, list]) => {
    const ok = (Array.isArray(list) ? list : []).map(cleanSubscription).filter(s => !!s)
    if (ok.length) subs[oid] = ok as PushSubscriptionJson[]
  })
  const file = jsonFile(FILE, () => subs, 500)
  // What each person's browser said about notifications (granted, denied, default): for the count of
  // members with alerts on. Written by the page itself; one small file.
  type Perm = 'granted' | 'denied' | 'default'
  const PERM_FILE = join(dataDir, 'alert-perms.json')
  const perms: Record<string, { perm?: Perm; tz?: string; at: number }> = readJson(PERM_FILE, {})
  const permFile = jsonFile(PERM_FILE, () => perms, 500)
  const drop = (oid: string, endpoint: string) => {
    const list = (subs[oid] ?? []).filter(s => s.endpoint !== endpoint)
    if (list.length) subs[oid] = list
    else delete subs[oid]
    file.save()
  }
  return {
    publicKey: vapid.publicKey,
    subscribe: (oid: string, sub: PushSubscriptionJson) => {
      const list = (subs[oid] ?? []).filter(s => s.endpoint !== sub.endpoint)
      list.push(sub)
      subs[oid] = list.slice(-5)
      file.save()
    },
    unsubscribe: drop,
    /** What a person's browser says: notification permission, and its time zone (for meeting emails). */
    setPrefs: (oid: string, prefs: { perm?: unknown; tz?: unknown }, at = Date.now()) => {
      const perm =
        prefs.perm === 'granted' || prefs.perm === 'denied' || prefs.perm === 'default'
          ? prefs.perm
          : undefined
      const tz = validTimeZone(prefs.tz) ? prefs.tz : undefined
      if (!perm && !tz) return false
      perms[oid] = { ...perms[oid], ...(perm ? { perm } : {}), ...(tz ? { tz } : {}), at }
      permFile.save()
      return true
    },
    timeZoneOf: (oid: string): string | undefined => perms[oid]?.tz,
    /** Members by what their browser says, plus how many can get a push when the Office is closed. */
    stats: () => {
      const count = (p: Perm) => Object.values(perms).filter(v => v.perm === p).length
      return {
        granted: count('granted'),
        denied: count('denied'),
        undecided: count('default'),
        pushDevices: Object.keys(subs).length,
      }
    },
    has: (oid: string) => !!subs[oid]?.length,
    /** Sends to every device of that person (`skipDesktop`: phones only); gone subscriptions (404, 410) are forgotten. */
    notify: async (
      oid: string,
      msg: PushMessage,
      opts: { skipDesktop?: boolean } = {}
    ): Promise<number> => {
      const list = (subs[oid] ?? []).filter(s => !(opts.skipDesktop && s.phone === false))
      const body = Buffer.from(JSON.stringify(msg))
      let sent = 0
      await Promise.all(
        list.map(async sub => {
          const t0 = performance.now()
          const host = new URL(sub.endpoint).host
          try {
            const r = await send(sub.endpoint, {
              method: 'POST',
              headers: {
                Authorization: vapidHeader(vapid, sub.endpoint, Math.floor(Date.now() / 1000)),
                'Content-Encoding': 'aes128gcm',
                'Content-Type': 'application/octet-stream',
                TTL: '120',
                Urgency: 'high',
                Topic: msg.tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'office',
              },
              body: new Uint8Array(encryptPayload(sub, body)),
            })
            // how long the push service took to accept it: the server's whole share of the delay
            const ms = Math.round(performance.now() - t0)
            if (r.status === 404 || r.status === 410) drop(oid, sub.endpoint)
            else if (r.status >= 200 && r.status < 300) {
              sent++
              log(`push ${msg.tag} to ${host}: ${r.status} in ${ms} ms`)
            } else console.warn(`push to ${host} answered ${r.status} in ${ms} ms`)
          } catch (err) {
            console.warn('push failed', (err as Error).message)
          }
        })
      )
      return sent
    },
    flush: () => {
      file.flush()
      permFile.flush()
    },
  }
}
