// Typed view of the environment. Bun loads .env automatically; .env.example lists every key.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

/** Repository root: static files and map.json live here. Saved state goes to DATA_DIR (default ./data). */
export const ROOT = join(import.meta.dir, '..', '..')

type Env = Record<string, string | undefined>

export interface AuthConfig {
  user?: string
  passwordHash?: string
  name?: string
  user2?: string
  passwordHash2?: string
  name2?: string
  /** Lower-cased usernames among the .env logins that are admins. */
  admins: Set<string>
  /** Where "Forgot your password?" leads. Unset: no link on the sign-in page. */
  resetUrl?: string
  sessionSecret?: string
  sessionTtlMs: number
  cookieSecure: boolean
  /** Trust Fly Proxy's Fly-Client-IP header only when the listener is IPv4-only. */
  trustFlyClientIp: boolean
  /** Number of trusted reverse proxies in front of the server; zero ignores X-Forwarded-For. */
  trustProxyHops: number
}

export interface TurnConfig {
  urls: string[]
  secret?: string
  user?: string
  pass?: string
  cfKeyId?: string
  cfApiToken?: string
}

export interface ServerConfig {
  /** Kept as given (string from env, or 3000) so the /lan URL prints exactly as before. */
  port: string | number
  /** IPv4 address to listen on (HOST). Default 0.0.0.0, every interface. */
  host?: string
  dataDir: string
  /** URL prefix when served behind a reverse proxy, e.g. "/office". Empty at the root. */
  basePath: string
  testMode: boolean
  /** Product name shown in the page title, sign-in page and recording folder. */
  appName?: string
  /**
   * Moderators: who may start and stop meeting recordings and mute people in a call. Lower-cased
   * usernames or emails, from MODERATORS. Empty: nobody can. Set explicitly, never from desk
   * claims, because anyone can claim a free office desk.
   */
  recorders?: Set<string>
  /**
   * Who may open the admin area (access requests and activity): lower-cased emails or usernames, from
   * OWNERS. Empty: nobody can. Being an Office admin is not enough.
   */
  owners?: Set<string>
}

export const DEFAULT_APP_NAME = 'Office View'

/** Access requests (Request access). Unset: no sign-up, nothing changes. */
export interface AccessConfig {
  /** OFFICE_SIGNUP=1 shows Request access and accepts /signup. */
  signup: boolean
  /** A Slack bot token. Unset: requests are only on /admin/access, nothing is posted. */
  slackToken?: string
  /** Where requests are posted: a channel id (C..., G...) or a member id (U..., W...) for a DM. */
  slackChannel?: string
  /** Slack member ids whose "Approved" or "Denied" reply counts, upper-cased. */
  approvers: Set<string>
  /** Public address for the link to /admin/access in the Slack message, without a trailing slash. */
  publicUrl?: string
}

const csv = (v: string | undefined): string[] =>
  (v || '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean)

export const loadAuthConfig = (env: Env = process.env): AuthConfig => {
  // TRUST_PROXY=1 remains a one-proxy compatibility setting. Prefer the explicit hop count.
  const configuredHops =
    env.TRUST_PROXY_HOPS === undefined
      ? env.TRUST_PROXY === '1'
        ? 1
        : 0
      : Number(env.TRUST_PROXY_HOPS)
  const trustProxyHops = Number.isFinite(configuredHops)
    ? Math.max(0, Math.floor(configuredHops))
    : 0
  return {
    user: env.AUTH_USER,
    passwordHash: env.AUTH_PASSWORD_HASH,
    name: env.AUTH_NAME,
    user2: env.AUTH_USER_2,
    passwordHash2: env.AUTH_PASSWORD_HASH_2,
    name2: env.AUTH_NAME_2,
    admins: new Set(csv(env.ADMIN_USERS || env.AUTH_USER || 'admin')),
    resetUrl: env.PASSWORD_RESET_URL || undefined,
    sessionSecret: env.SESSION_SECRET,
    sessionTtlMs: (Number(env.SESSION_TTL_HOURS) || 168) * 3600e3,
    cookieSecure: env.COOKIE_SECURE === '1',
    trustFlyClientIp: env.TRUST_FLY_CLIENT_IP === '1',
    trustProxyHops,
  }
}

export const loadAccessConfig = (env: Env = process.env): AccessConfig => ({
  signup: env.OFFICE_SIGNUP === '1',
  slackToken: env.SLACK_BOT_TOKEN || undefined,
  slackChannel: env.OFFICE_APPROVAL_CHANNEL?.trim() || undefined,
  approvers: new Set(csv(env.OFFICE_APPROVER_SLACK_IDS).map(id => id.toUpperCase())),
  publicUrl: env.OFFICE_PUBLIC_URL?.trim().replace(/\/+$/, '') || undefined,
})

export const loadTurnConfig = (env: Env = process.env): TurnConfig => ({
  urls: (env.TURN_URLS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean),
  secret: env.TURN_SECRET,
  user: env.TURN_USER,
  pass: env.TURN_PASS,
  cfKeyId: env.CF_TURN_KEY_ID,
  cfApiToken: env.CF_TURN_API_TOKEN,
})

const cleanBasePath = (v: string | undefined): string => {
  const p = (v || '').replace(/^\/+|\/+$/g, '')
  return p ? `/${p}` : ''
}

/** DATA_DIR, or ./data in the repository; made if missing, readable by this user only. */
const dataDirOf = (env: Env): string => {
  const dir = env.DATA_DIR || join(ROOT, 'data')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

export const loadServerConfig = (env: Env = process.env): ServerConfig => ({
  port: env.PORT || 3000,
  host: env.HOST?.trim() || '0.0.0.0',
  basePath: cleanBasePath(env.BASE_PATH),
  dataDir: dataDirOf(env),
  testMode: env.TEST_MODE === '1',
  appName: (env.APP_NAME || '').trim() || DEFAULT_APP_NAME,
  recorders: new Set(csv(env.MODERATORS)),
  owners: new Set(csv(env.OWNERS)),
})
