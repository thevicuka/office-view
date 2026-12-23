// Web Push: what the server sends must decrypt in a browser (RFC 8291), carry a valid VAPID
// signature (RFC 8292), go only to real push services, and go out when the phone app is closed.
import { expect, test } from 'bun:test'
import {
  createDecipheriv,
  createECDH,
  createPublicKey,
  hkdfSync,
  randomBytes,
  verify,
} from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanSubscription, createPush, encryptPayload, pushEndpointAllowed } from '@/lib/push'

/** A pretend browser: its keys, and how it decrypts a push body. */
const browserKeys = () => {
  const ecdh = createECDH('prime256v1')
  const pub = ecdh.generateKeys()
  const auth = randomBytes(16)
  const sub = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    keys: { p256dh: pub.toString('base64url'), auth: auth.toString('base64url') },
  }
  const decrypt = (body: Buffer) => {
    const salt = body.subarray(0, 16)
    const idlen = body[20]
    const asPublic = body.subarray(21, 21 + idlen)
    const ct = body.subarray(21 + idlen)
    const shared = ecdh.computeSecret(asPublic)
    const info = Buffer.concat([Buffer.from('WebPush: info\0'), pub, asPublic])
    const ikm = Buffer.from(hkdfSync('sha256', shared, auth, info, 32))
    const cek = Buffer.from(
      hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
    )
    const nonce = Buffer.from(
      hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12)
    )
    const d = createDecipheriv('aes-128-gcm', cek, nonce)
    d.setAuthTag(ct.subarray(ct.length - 16))
    const out = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()])
    expect(out[out.length - 1]).toBe(2) // last-record delimiter
    return out.subarray(0, out.length - 1).toString()
  }
  return { sub, decrypt }
}

test('the body decrypts in the browser', () => {
  const b = browserKeys()
  expect(b.decrypt(encryptPayload(b.sub, Buffer.from('{"title":"Ana waved"}')))).toBe(
    '{"title":"Ana waved"}'
  )
})

test('only real push services; malformed subscriptions are refused', () => {
  expect(pushEndpointAllowed('https://fcm.googleapis.com/fcm/send/x')).toBe(true)
  expect(pushEndpointAllowed('https://web.push.apple.com/QGx')).toBe(true)
  expect(pushEndpointAllowed('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true)
  expect(pushEndpointAllowed('http://fcm.googleapis.com/x')).toBe(false)
  expect(pushEndpointAllowed('https://169.254.169.254/latest')).toBe(false)
  expect(pushEndpointAllowed('https://evil.com/push.apple.com')).toBe(false)
  expect(pushEndpointAllowed('https://fcm.googleapis.com:8443/x')).toBe(false)
  const b = browserKeys()
  expect(cleanSubscription(b.sub)).toEqual(b.sub)
  expect(cleanSubscription({ ...b.sub, endpoint: 'https://10.0.0.1/x' })).toBeNull()
  expect(
    cleanSubscription({ ...b.sub, keys: { p256dh: 'AAAA', auth: b.sub.keys.auth } })
  ).toBeNull()
})

test('push: signed with the server VAPID key, keys kept, gone devices forgotten', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'push-'))
  const calls: { url: string; init: RequestInit }[] = []
  let status = 201
  const push = createPush(dir, {
    fetch: async (url, init) => (calls.push({ url, init }), { status }),
  })
  const b = browserKeys()
  push.subscribe('oid1', b.sub)
  expect(
    await push.notify('oid1', { title: 'Standup is starting', body: 'In Sunrise', tag: 'meeting' })
  ).toBe(1)
  const h = calls[0].init.headers as Record<string, string>
  expect(h['Content-Encoding']).toBe('aes128gcm')
  const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(h.Authorization)!
  expect(k).toBe(push.publicKey)
  const [head, claims, sig] = t.split('.')
  expect(JSON.parse(Buffer.from(claims, 'base64url').toString()).aud).toBe(
    'https://fcm.googleapis.com'
  )
  const raw = Buffer.from(k, 'base64url')
  const key = createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: raw.subarray(1, 33).toString('base64url'),
      y: raw.subarray(33).toString('base64url'),
    },
    format: 'jwk',
  })
  expect(
    verify(
      'sha256',
      Buffer.from(`${head}.${claims}`),
      { key, dsaEncoding: 'ieee-p1363' },
      Buffer.from(sig, 'base64url')
    )
  ).toBe(true)
  expect(JSON.parse(b.decrypt(Buffer.from(calls[0].init.body as Uint8Array)))).toEqual({
    title: 'Standup is starting',
    body: 'In Sunrise',
    tag: 'meeting',
  })
  // same keys after a restart
  expect(createPush(dir).publicKey).toBe(push.publicKey)
  expect(JSON.parse(readFileSync(join(dir, 'vapid.json'), 'utf8')).jwk.d).toBeTruthy()
  // a device that unsubscribed answers 410: forgotten
  status = 410
  await push.notify('oid1', { title: 'x', body: '', tag: 'wave' })
  expect(push.has('oid1')).toBe(false)
})

test('counts members by what their browser says about notifications', () => {
  const dir = mkdtempSync(join(tmpdir(), 'push-'))
  const push = createPush(dir)
  expect(push.setPrefs('aaaaaaaaaa', { perm: 'granted', tz: 'Europe/London' })).toBe(true)
  expect(push.setPrefs('bbbbbbbbbb', { perm: 'denied' })).toBe(true)
  expect(push.setPrefs('cccccccccc', { perm: 'default' })).toBe(true)
  expect(push.setPrefs('dddddddddd', { perm: 'nonsense', tz: 'Not/AZone' })).toBe(false)
  expect(push.timeZoneOf('aaaaaaaaaa')).toBe('Europe/London')
  expect(push.timeZoneOf('bbbbbbbbbb')).toBeUndefined()
  expect(push.stats()).toEqual({ granted: 1, denied: 1, undecided: 1, pushDevices: 0 })
  push.flush()
  expect(JSON.parse(readFileSync(join(dir, 'alert-perms.json'), 'utf8')).aaaaaaaaaa.perm).toBe(
    'granted'
  )
})

test('push: high urgency, short life, one per kind, and the push service time is logged', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'push-'))
  const lines: string[] = []
  let headers: Record<string, string> = {}
  const push = createPush(dir, {
    fetch: async (_url, init) => (
      (headers = init.headers as Record<string, string>),
      { status: 201 }
    ),
    log: line => lines.push(line),
  })
  push.subscribe('oid1', browserKeys().sub)
  await push.notify('oid1', { title: 'Ana waved at you', body: '', tag: 'wave' })
  expect(headers.Urgency).toBe('high') // lets it through Android Doze at once
  expect(Number(headers.TTL)).toBeLessThanOrEqual(120)
  expect(headers.Topic).toBe('wave') // a newer wave replaces one still waiting
  expect(lines[0]).toMatch(/^push wave to fcm\.googleapis\.com: 201 in \d+ ms$/)
})

// The service worker rings the moment the push lands: it shows the alert before anything else and
// never touches the network for it (Chrome downloads a notification's images before showing it, and the
// Office sits behind the private network).
test('sw.js: the alert shows with no network, icon and badge inline', async () => {
  const src = readFileSync(join(import.meta.dir, '../../public/sw.js'), 'utf8')
  const on: Record<string, (e: unknown) => void> = {}
  const shown: { title: string; o: Record<string, unknown> }[] = []
  let fetched = 0
  const self = {
    addEventListener: (t: string, f: (e: unknown) => void) => (on[t] = f),
    skipWaiting: () => {},
    clients: { claim: async () => {} },
    registration: {
      scope: 'https://office.example/',
      showNotification: async (title: string, o: Record<string, unknown>) => {
        shown.push({ title, o })
      },
    },
  }
  const fetch = () => (fetched++, Promise.reject(new Error('no network')))
  new Function('self', 'fetch', src)(self, fetch)
  const waits: Promise<unknown>[] = []
  on.push({
    data: { json: () => ({ title: 'Ana waved at you', body: 'Open the Office', tag: 'wave' }) },
    waitUntil: (p: Promise<unknown>) => waits.push(p),
  })
  expect(shown).toHaveLength(1) // called in the same tick, not after an await
  await Promise.all(waits)
  expect(fetched).toBe(0)
  const o = shown[0].o
  expect(shown[0].title).toBe('Ana waved at you')
  expect(o.tag).toBe('wave')
  expect(o.renotify).toBe(true)
  expect(o.vibrate).toBeTruthy()
  const inline = (s: unknown) =>
    Buffer.from(String(s).replace(/^data:image\/png;base64,/, ''), 'base64')
  expect(String(o.icon)).toStartWith('data:image/png;base64,')
  expect(String(o.badge)).toStartWith('data:image/png;base64,')
  const pub = join(import.meta.dir, '../../public/app')
  expect(inline(o.icon).equals(readFileSync(join(pub, 'icon-192.png')))).toBe(true)
  expect(inline(o.badge).equals(readFileSync(join(pub, 'badge-96.png')))).toBe(true)
  expect(src).not.toMatch(/icon:\s*'app\//)
})

// Tapping an alert tells an open Office to join the call it rang about, and opens a closed one with ?alert=1
// (the tap counts as the tap the browser wants before it plays sound).
test('sw.js: tapping an alert tells the open page, or opens the Office marked as tapped', async () => {
  const src = readFileSync(join(import.meta.dir, '../../public/sw.js'), 'utf8')
  const on: Record<string, (e: unknown) => void> = {}
  const posted: unknown[] = []
  const opened: string[] = []
  let open: { url: string; focus: () => unknown; postMessage: (m: unknown) => void }[] = []
  const self = {
    addEventListener: (t: string, f: (e: unknown) => void) => (on[t] = f),
    skipWaiting: () => {},
    clients: {
      claim: async () => {},
      matchAll: async () => open,
      openWindow: async (u: string) => void opened.push(u),
    },
    registration: { scope: 'https://office.example/', showNotification: async () => {} },
  }
  new Function('self', 'fetch', src)(self, () => Promise.reject(new Error('no network')))
  const click = async () => {
    const waits: Promise<unknown>[] = []
    on.notificationclick({
      notification: { close: () => {} },
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    })
    await Promise.all(waits)
  }
  await click()
  expect(opened).toEqual(['https://office.example/?alert=1'])
  open = [
    { url: 'https://office.example/', focus: () => 'focused', postMessage: m => posted.push(m) },
  ]
  await click()
  expect(posted).toEqual([{ t: 'alert' }])
  expect(opened).toHaveLength(1)
})

test('sw.js: a reminder is a normal alert, only waves, walk-ups, knocks and starts stay until acted on', () => {
  const src = readFileSync(join(import.meta.dir, '../../public/sw.js'), 'utf8')
  const on: Record<string, (e: unknown) => void> = {}
  const shown: Record<string, unknown>[] = []
  const self = {
    addEventListener: (t: string, f: (e: unknown) => void) => (on[t] = f),
    skipWaiting: () => {},
    clients: { claim: async () => {} },
    registration: {
      scope: 'https://o/',
      showNotification: async (_t: string, o: Record<string, unknown>) => void shown.push(o),
    },
  }
  new Function('self', 'fetch', src)(self, () => {})
  for (const tag of ['wave', 'walkup', 'knock', 'meeting', 'meeting-reminder'])
    on.push({ data: { json: () => ({ title: 't', tag }) }, waitUntil: () => {} })
  expect(shown.map(o => o.requireInteraction)).toEqual([true, true, true, true, false])
})
