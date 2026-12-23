// Page titles for the link cards in chat (Google Docs, Sheets, Slides, Drive, Figma, Notion, GitHub, Loom).
// The server fetches the page, so every step is guarded:
//   - only https, only these hosts, no user:password, only port 443;
//   - every address the name resolves to must be public (never this server, the VPN, the VPC or Docker), and the
//     connection goes to the address that was checked (no second lookup), so DNS tricks cannot swap it;
//   - redirects are followed up to 3 times and each hop goes through the same checks;
//   - 4 seconds, 256 KB, HTML only. Anything that goes wrong means no title: the page shows the site and type.
import { lookup } from 'node:dns'
import { request } from 'node:https'
import { isIP } from 'node:net'

const HOSTS = [
  'docs.google.com',
  'drive.google.com',
  'sheets.google.com',
  'slides.google.com',
  'figma.com',
  'www.figma.com',
  'notion.so',
  'www.notion.so',
  'notion.site',
  'github.com',
  'www.github.com',
  'loom.com',
  'www.loom.com',
]
const isAllowedHost = (h: string) =>
  HOSTS.includes(h) || h.endsWith('.notion.site') || h.endsWith('.notion.so')

const v4 = (ip: string): number[] | null => {
  const p = ip.split('.').map(Number)
  return p.length === 4 && p.every(n => Number.isInteger(n) && n >= 0 && n <= 255) ? p : null
}

/** True for any address that is not an ordinary public internet address. */
export const isPrivateAddress = (ip: string, extraBlocked: readonly string[] = []): boolean => {
  if (extraBlocked.includes(ip)) return true
  const fam = isIP(ip)
  if (fam === 0) return true
  if (fam === 6) {
    const s = ip.toLowerCase()
    const mapped = /^(?:0:0:0:0:0:ffff:|::ffff:)(\d+\.\d+\.\d+\.\d+)$/.exec(s)
    if (mapped) return isPrivateAddress(mapped[1], extraBlocked)
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(s)
    if (hex) {
      const a = parseInt(hex[1], 16)
      const b = parseInt(hex[2], 16)
      return isPrivateAddress(`${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`, extraBlocked)
    }
    // Only global unicast (2000::/3) is public, minus documentation (2001:db8::/32) and 6to4/Teredo transition ranges.
    const first = parseInt(s.split(':')[0] || '0', 16)
    if ((first & 0xe000) !== 0x2000) return true
    if (s.startsWith('2001:db8') || s.startsWith('2001:0:') || s.startsWith('2002:')) return true
    return false
  }
  const p = v4(ip)
  if (!p) return true
  const [a, b] = p
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 || // multicast and reserved
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT: private VPNs such as Tailscale and Headscale live here
    (a === 169 && b === 254) || // link local, cloud metadata
    (a === 172 && b >= 16 && b <= 31) || // Docker and the VPC
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && p[2] === 100) ||
    (a === 203 && b === 0 && p[2] === 113)
  )
}

/** A hostname that can only mean something inside a network. */
const looksInternal = (h: string) =>
  !h.includes('.') ||
  h.endsWith('.local') ||
  h.endsWith('.internal') ||
  h === 'localhost' ||
  isIP(h) !== 0

/** The fixed set of pages the server may ever fetch: https, a known host, plain port, no credentials. */
export const fetchable = (raw: string): URL | null => {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || u.username || u.password) return null
  if (u.port && u.port !== '443') return null
  const h = u.hostname.toLowerCase()
  if (looksInternal(h) || !isAllowedHost(h)) return null
  return u
}

const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(+d))

const SIGN_IN = /sign.?in|log.?in|accounts\.google|access denied|request access|just a moment/i

/** The title in an HTML page: og:title first, then <title>. Null when missing or when it is a sign-in page. */
export const titleOf = (html: string): string | null => {
  const og =
    /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']+)["']/i.exec(html) ||
    /<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:title["']/i.exec(html)
  const t = og?.[1] ?? /<title[^>]*>([^<]{1,300})<\/title>/i.exec(html)?.[1]
  if (!t) return null
  const title = decode(t).replace(/\s+/g, ' ').trim()
  return !title || SIGN_IN.test(title) ? null : title.slice(0, 140)
}

export interface PreviewOptions {
  /** Addresses that must never be reached (this server's own public address). */
  blocked?: readonly string[]
  /** Replaces the network, for tests. */
  fetchHtml?: (url: URL) => Promise<string | null>
}

const MAX_BYTES = 256 * 1024
const TIMEOUT_MS = 4000

const fetchHtml = (start: URL, blocked: readonly string[]): Promise<string | null> =>
  new Promise(resolve => {
    const deadline = setTimeout(() => finish(null), TIMEOUT_MS)
    let current: import('node:http').ClientRequest | null = null
    const finish = (v: string | null) => {
      clearTimeout(deadline)
      current?.destroy()
      resolve(v)
    }
    const get = (u: URL, hops: number) => {
      if (!fetchable(u.href)) return finish(null)
      const req = request(
        {
          protocol: 'https:',
          hostname: u.hostname,
          port: 443,
          path: u.pathname + u.search,
          method: 'GET',
          servername: u.hostname,
          headers: {
            Host: u.hostname,
            'User-Agent': 'Mozilla/5.0 (compatible; OfficeViewLinkPreview/1)',
            Accept: 'text/html',
            'Accept-Language': 'en',
          },
          // The one name lookup of this connection: all answers must be public, and the socket uses that answer.
          lookup: ((host: string, o: { all?: boolean }, cb: (...a: unknown[]) => void) =>
            lookup(host, { all: true, verbatim: true }, (err, addrs) => {
              if (err) return cb(err)
              if (!addrs.length || addrs.some(a => isPrivateAddress(a.address, blocked)))
                return cb(new Error('blocked address'))
              if (o && o.all) return cb(null, addrs)
              cb(null, addrs[0].address, addrs[0].family)
            })) as never,
        },
        res => {
          const code = res.statusCode ?? 0
          if (code >= 300 && code < 400 && res.headers.location) {
            res.resume()
            if (hops >= 3) return finish(null)
            try {
              return get(new URL(res.headers.location, u), hops + 1)
            } catch {
              return finish(null)
            }
          }
          if (code !== 200 || !/text\/html/i.test(String(res.headers['content-type']))) {
            res.resume()
            return finish(null)
          }
          let size = 0
          const parts: Buffer[] = []
          res.on('data', (c: Buffer) => {
            size += c.length
            parts.push(c)
            if (size >= MAX_BYTES || /<\/head>/i.test(c.toString('latin1'))) {
              finish(Buffer.concat(parts).toString('utf8'))
            }
          })
          res.on('end', () => finish(Buffer.concat(parts).toString('utf8')))
          res.on('error', () => finish(null))
        }
      )
      current = req
      req.on('error', () => finish(null))
      req.end()
    }
    get(start, 0)
  })

export const createLinkPreview = (opts: PreviewOptions = {}) => {
  const blocked = opts.blocked ?? []
  const get = opts.fetchHtml ?? ((u: URL) => fetchHtml(u, blocked))
  const cache = new Map<string, { at: number; title: string | null }>()
  const inflight = new Map<string, Promise<string | null>>()
  const TTL = 6 * 60 * 60 * 1000
  return {
    /** The page title for a link, or null (not a card site, no title, sign-in page, slow, unreachable). */
    title: async (raw: string): Promise<string | null> => {
      const u = fetchable(raw)
      if (!u) return null
      const key = u.origin + u.pathname + u.search
      const hit = cache.get(key)
      if (hit && Date.now() - hit.at < TTL) return hit.title
      let p = inflight.get(key)
      if (!p) {
        p = get(u)
          .then(html => (html ? titleOf(html) : null))
          .catch(() => null)
          .finally(() => inflight.delete(key))
        inflight.set(key, p)
      }
      const title = await p
      if (cache.size > 500) cache.delete(cache.keys().next().value as string)
      cache.set(key, { at: Date.now(), title })
      return title
    },
  }
}

export type LinkPreview = ReturnType<typeof createLinkPreview>
