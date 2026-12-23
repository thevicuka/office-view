// What the office remembers about each person: their login, look, role and when they were last in.
// Accounts are created by `bun run user add`, by the AUTH_USER logins in .env, or by the first-run
// admin the server makes when there is no login at all, or by Request access (OFFICE_SIGNUP=1), which
// stays pending until an admin approves it. SQLite (bun:sqlite, built into Bun).
import { Database } from 'bun:sqlite'
import { chmodSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { AccessRow, Account, AccountRole, AccountStatus, Avatar } from '@/types'

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    email TEXT,
    name TEXT NOT NULL,
    avatar TEXT,
    role TEXT NOT NULL CHECK (role IN ('member','admin')),
    session_epoch INTEGER NOT NULL DEFAULT 1,
    password_hash TEXT,
    last_seen_at INTEGER
  );
`

/**
 * Access requests (Request access, approved by an admin or in Slack). Added to existing files with
 * ALTER TABLE, so old rows keep working: every existing account becomes 'active'. Only adds columns.
 */
const ADDED_COLUMNS: [name: string, definition: string][] = [
  [
    'status',
    "TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('pending','active','denied','revoked'))",
  ],
  ['requested_at', 'INTEGER'],
  ['decided_at', 'INTEGER'],
  ['decided_by', 'TEXT'],
  ['slack_channel', 'TEXT'],
  ['slack_ts', 'TEXT'],
  ['slack_seen_ts', 'TEXT'],
]

const migrate = (db: Database): void => {
  const have = new Set(
    db
      .query<{ name: string }, []>('PRAGMA table_info(accounts)')
      .all()
      .map(c => c.name)
  )
  db.transaction(() => {
    for (const [name, definition] of ADDED_COLUMNS) {
      if (!have.has(name)) db.exec(`ALTER TABLE accounts ADD COLUMN ${name} ${definition}`)
    }
  })()
}

/** At most this many requests wait for a decision at once. */
export const MAX_PENDING = 10

interface Row {
  id: number
  username: string
  email: string | null
  name: string
  avatar: string | null
  role: AccountRole
  session_epoch: number
  password_hash: string | null
  last_seen_at: number | null
  status: AccountStatus
  requested_at: number | null
  decided_at: number | null
  decided_by: string | null
  slack_channel: string | null
  slack_ts: string | null
  slack_seen_ts: string | null
}

const fromRow = (r: Row): Account => ({
  id: r.id,
  username: r.username,
  email: r.email,
  name: r.name,
  // Written only by saveProfile, from an already cleaned Avatar.
  avatar: r.avatar ? (JSON.parse(r.avatar) as Avatar) : null,
  role: r.role,
  status: r.status,
  local: r.requested_at !== null,
  sessionEpoch: r.session_epoch,
  lastSeenAt: r.last_seen_at,
})

const accessOf = (r: Row): AccessRow => ({
  id: r.id,
  name: r.name,
  email: r.email ?? r.username,
  status: r.status,
  requestedAt: r.requested_at,
  decidedAt: r.decided_at,
  decidedBy: r.decided_by,
  slackChannel: r.slack_channel,
  slackTs: r.slack_ts,
  slackSeenTs: r.slack_seen_ts,
})

/** How an account signs in, in words for the person approving a request. */
const methodOf = (r: Row): string =>
  r.requested_at !== null ? 'signed up here' : 'login set up by the host'

/** A name as people would see it as "the same": case, accents and spacing ignored. */
const sameName = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()

/** The part of an email before the @ (a login name without one counts as a whole). */
const localPart = (s: string | null): string | null => {
  const v = s?.trim().toLowerCase()
  return v ? v.split('@')[0] || null : null
}

/** An existing account that a new request may belong to (same person, second sign-in). */
export interface Lookalike {
  name: string
  method: string
}

export type PendingResult =
  { ok: true; row: AccessRow } | { ok: false; reason: 'exists' | 'pending' | 'full' }

/**
 * Signed-up accounts are the ones with a request time. Accounts made with `bun run user`, from .env
 * or at first run never have one, so approve, deny and revoke cannot touch them.
 */
const LOCAL = 'requested_at IS NOT NULL'

export type Accounts = ReturnType<typeof createAccounts>

export const accountsFile = (dataDir: string): string => join(dataDir, 'accounts.sqlite')

export const createAccounts = (dataDir: string) => {
  mkdirSync(dataDir, { recursive: true })
  const file = accountsFile(dataDir)
  const db = new Database(file, { create: true })
  chmodSync(file, 0o600)
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA busy_timeout = 5000;')
  db.exec(SCHEMA)
  migrate(db)

  type Value = string | number | null
  const row = (sql: string, ...args: Value[]): Row | null =>
    db.query<Row, Value[]>(sql).get(...args)
  const one = (sql: string, ...args: Value[]): Account | null => {
    const r = row(sql, ...args)
    return r ? fromRow(r) : null
  }
  const must = (a: Account | null): Account => {
    if (!a) throw new Error('account write did not return a row')
    return a
  }
  const run = (sql: string, ...args: Value[]): void => {
    db.query<Row, Value[]>(sql).run(...args)
  }
  const access = (sql: string, ...args: Value[]): AccessRow | null => {
    const r = row(sql, ...args)
    return r ? accessOf(r) : null
  }
  /** One conditional UPDATE: only a row still in one of `from` changes, so repeats are no-ops. */
  const move = (
    id: number,
    from: AccountStatus[],
    to: AccountStatus,
    by: string,
    endSessions = false
  ): AccessRow | null =>
    access(
      `UPDATE accounts SET status = ?, decided_at = ?, decided_by = ?${endSessions ? ', session_epoch = session_epoch + 1' : ''}
       WHERE id = ? AND ${LOCAL} AND status IN (${from.map(() => '?').join(',')}) RETURNING *`,
      to,
      Date.now(),
      by,
      id,
      ...from
    )
  const pendingCount = (): number =>
    db.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM accounts WHERE status = 'pending'`).get()
      ?.n ?? 0

  return {
    findById: (id: number) => one('SELECT * FROM accounts WHERE id = ?', id),
    /** By username or email, ignoring case. */
    findByLogin: (login: string) =>
      one(
        'SELECT * FROM accounts WHERE username = ?1 OR lower(email) = lower(?1) ORDER BY id LIMIT 1',
        login
      ),
    /** Everyone who may be in the office. Pending, denied and revoked requests are not listed. */
    list: (): Account[] =>
      db
        .query<Row, []>(
          `SELECT * FROM accounts WHERE status = 'active' ORDER BY name COLLATE NOCASE, id`
        )
        .all()
        .map(fromRow),
    findAccess: (id: number) => access(`SELECT * FROM accounts WHERE id = ? AND ${LOCAL}`, id),

    // ---- Access requests (Request access, approved on /admin/access or in Slack) ------------

    /**
     * Saves a request to join, with the email as the username. Refused when any account already
     * uses this email (as a username or an email), when one is already waiting for it, or when
     * MAX_PENDING are waiting.
     */
    createPending: (p: { email: string; name: string; passwordHash: string }): PendingResult =>
      db.transaction((): PendingResult => {
        const email = p.email.toLowerCase()
        const taken = row(
          'SELECT * FROM accounts WHERE username = ?1 OR lower(email) = ?1 LIMIT 1',
          email
        )
        if (taken) return { ok: false, reason: taken.status === 'pending' ? 'pending' : 'exists' }
        if (pendingCount() >= MAX_PENDING) return { ok: false, reason: 'full' }
        const saved = access(
          `INSERT INTO accounts (username, email, name, role, password_hash, status, requested_at)
           VALUES (?, ?, ?, 'member', ?, 'pending', ?) RETURNING *`,
          email,
          email,
          p.name,
          p.passwordHash,
          Date.now()
        )
        if (!saved) throw new Error('account write did not return a row')
        return { ok: true, row: saved }
      })(),

    /**
     * Active accounts that look like the same person as this request: the same name (case and
     * spacing ignored) or the same email before the @. Only a hint for whoever approves; nothing is blocked.
     */
    lookalikes: (id: number): Lookalike[] => {
      const me = db.query<Row, [number]>('SELECT * FROM accounts WHERE id = ?').get(id)
      if (!me) return []
      const name = sameName(me.name)
      const local = localPart(me.email ?? me.username)
      return db
        .query<Row, [number]>(
          `SELECT * FROM accounts WHERE status = 'active' AND id != ? ORDER BY id`
        )
        .all(id)
        .filter(
          r =>
            (!!name && sameName(r.name) === name) ||
            (!!local && [r.email, r.username].some(v => localPart(v) === local))
        )
        .map(r => ({ name: r.name, method: methodOf(r) }))
    },

    /** First decision wins: null when the request is no longer pending (already decided). */
    decide: (id: number, decision: 'approve' | 'deny', by: string) =>
      move(id, ['pending'], decision === 'approve' ? 'active' : 'denied', by),
    /** Ends every session of an active signed-up account at once. Null when it was not active. */
    revoke: (id: number, by: string) => move(id, ['active'], 'revoked', by, true),
    /** Lets a denied or revoked account in after all. */
    reactivate: (id: number, by: string) => move(id, ['denied', 'revoked'], 'active', by),
    /** Signed-up accounts, newest request first; one status or all. */
    listByStatus: (status?: AccountStatus): AccessRow[] =>
      db
        .query<Row, Value[]>(
          `SELECT * FROM accounts WHERE ${LOCAL}${status ? ' AND status = ?' : ''}
           ORDER BY requested_at DESC, id DESC`
        )
        .all(...(status ? [status] : []))
        .map(accessOf),
    pendingCount,
    /** Where the Slack message for this request was posted. */
    setSlackThread: (id: number, channel: string, ts: string) =>
      run(
        'UPDATE accounts SET slack_channel = ?, slack_ts = ?, slack_seen_ts = ? WHERE id = ?',
        channel,
        ts,
        ts,
        id
      ),
    /** The newest Slack reply already read for this request. */
    setSlackSeen: (id: number, ts: string) =>
      run('UPDATE accounts SET slack_seen_ts = ? WHERE id = ?', ts, id),
    /** True when at least one account can sign in with a password. */
    hasLogins: (): boolean =>
      !!db.query('SELECT 1 FROM accounts WHERE password_hash IS NOT NULL LIMIT 1').get(),

    /** Creates the account, or updates its role (and its password when one is given). */
    seed: (username: string, name: string, role: AccountRole, passwordHash?: string): Account =>
      must(
        one(
          `INSERT INTO accounts (username, name, role, password_hash) VALUES (?, ?, ?, ?)
           ON CONFLICT (username) DO UPDATE SET role = excluded.role,
             password_hash = coalesce(excluded.password_hash, password_hash)
           RETURNING *`,
          username,
          name,
          role,
          passwordHash ?? null
        )
      ),
    /** Stored scrypt hash for this account, or null when it has no password. */
    passwordHashOf: (id: number): string | null =>
      row('SELECT * FROM accounts WHERE id = ?', id)?.password_hash ?? null,
    setPassword: (id: number, passwordHash: string) =>
      run(
        'UPDATE accounts SET password_hash = ?, session_epoch = session_epoch + 1 WHERE id = ?',
        passwordHash,
        id
      ),
    setEmail: (id: number, email: string | null) =>
      run('UPDATE accounts SET email = ? WHERE id = ?', email ? email.toLowerCase() : null, id),
    setRole: (id: number, role: AccountRole) =>
      run('UPDATE accounts SET role = ? WHERE id = ?', role, id),
    /** Every cookie of this person stops working. */
    endSessions: (id: number) =>
      run('UPDATE accounts SET session_epoch = session_epoch + 1 WHERE id = ?', id),
    remove: (id: number) => run('DELETE FROM accounts WHERE id = ?', id),

    saveProfile: (id: number, p: { name: string; avatar: Avatar }) =>
      run(
        'UPDATE accounts SET name = ?, avatar = ? WHERE id = ?',
        p.name,
        JSON.stringify(p.avatar),
        id
      ),
    touch: (id: number) => run('UPDATE accounts SET last_seen_at = ? WHERE id = ?', Date.now(), id),
    close: () => db.close(),
  }
}
