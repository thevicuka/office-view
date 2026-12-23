// Access requests: the accounts migration, sign-up, pending and revoked accounts at the login
// wall, and approval by Slack reply (against a fake Slack, nothing is posted anywhere). bun test
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROOT } from '@/config/env'
import { createAccess } from '@/lib/access'
import { createAccounts, MAX_PENDING } from '@/lib/accounts'
import { hashPassword } from '@/lib/password'
import { createSlack, decisionOf, type SlackMessage } from '@/lib/slack'

const APPROVER = 'U0APPROVER'
const tmp = (prefix: string) => mkdtempSync(join(tmpdir(), prefix))
const HASH = hashPassword('long-enough-password')

// ---- Fake Slack ----------------------------------------------------------------------------------

/** Answers the three Slack methods the server uses; `down` makes every call fail like an outage. */
const fakeSlack = () => {
  const state = {
    down: false,
    calls: [] as { method: string; args: Record<string, string> }[],
    /** Replies per thread ts, as Slack would return them (parent first). */
    threads: new Map<string, SlackMessage[]>(),
    next: 1000,
  }
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    if (state.down) throw new Error('getaddrinfo ENOTFOUND slack.com')
    const method = String(url).replace('https://slack.com/api/', '')
    const args = Object.fromEntries(new URLSearchParams(String(init?.body ?? '')))
    state.calls.push({ method, args })
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 })
    if (method === 'conversations.open') return json({ ok: true, channel: { id: 'D0DM' } })
    if (method === 'chat.postMessage') {
      const ts = `1700000000.${String(state.next++).padStart(6, '0')}`
      if (!args.thread_ts) state.threads.set(ts, [{ ts, bot_id: 'B0BOT', text: args.text }])
      return json({ ok: true, channel: args.channel, ts })
    }
    if (method === 'conversations.replies') {
      const all = state.threads.get(args.ts) ?? []
      // Like Slack: the parent always comes back, replies only after `oldest`.
      return json({ ok: true, messages: all.filter((m, i) => i === 0 || m.ts > args.oldest) })
    }
    return json({ ok: false, error: 'unknown_method' })
  }) as typeof fetch
  const reply = (threadTs: string, m: Omit<SlackMessage, 'ts'>) => {
    const list = state.threads.get(threadTs)!
    list.push({ ts: `1700000001.${String(state.next++).padStart(6, '0')}`, ...m })
  }
  return { state, fetchFn, reply }
}

const setup = (slackDown = false) => {
  const accounts = createAccounts(tmp('access-'))
  const fake = fakeSlack()
  fake.state.down = slackDown
  const slack = createSlack({
    token: 'xoxb-test',
    channel: APPROVER,
    publicUrl: 'https://office.test',
    fetch: fake.fetchFn,
  })
  const ended: number[] = []
  const logs: string[] = []
  const access = createAccess(accounts, {
    slack,
    approvers: new Set([APPROVER]),
    onEnded: id => ended.push(id),
    log: m => logs.push(m),
  })
  const request = async (email = 'ada@example.com', name = 'Ada') => {
    const r = accounts.createPending({ email, name, passwordHash: HASH })
    if (!r.ok) throw new Error(r.reason)
    await access.requested(r.row)
    return accounts.findAccess(r.row.id)!
  }
  const threadReplies = () =>
    fake.state.calls.filter(c => c.method === 'chat.postMessage' && c.args.thread_ts)
  return { accounts, access, fake, ended, logs, request, threadReplies }
}

// ---- Accounts ------------------------------------------------------------------------------------

describe('accounts migration', () => {
  test('an old accounts file gains the new columns and every existing row stays active', () => {
    const dir = tmp('migrate-')
    const old = new Database(join(dir, 'accounts.sqlite'), { create: true })
    old.exec(`CREATE TABLE accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      email TEXT, name TEXT NOT NULL, avatar TEXT,
      role TEXT NOT NULL CHECK (role IN ('member','admin')),
      session_epoch INTEGER NOT NULL DEFAULT 1, password_hash TEXT, last_seen_at INTEGER)`)
    old.exec(
      `INSERT INTO accounts (username, email, name, role, password_hash) VALUES ('alice', 'alice@example.com', 'Alice', 'member', '${HASH}')`
    )
    old.exec(`INSERT INTO accounts (username, name, role) VALUES ('admin', 'Admin', 'admin')`)
    old.close()

    const accounts = createAccounts(dir)
    const all = accounts.list()
    expect(all.map(a => [a.name, a.status, a.role, a.local])).toEqual([
      ['Admin', 'active', 'admin', false],
      ['Alice', 'active', 'member', false],
    ])
    // Accounts made by an admin or from .env never asked for access: not on the access screen, and
    // approve, deny and revoke cannot touch them.
    expect(accounts.listByStatus()).toEqual([])
    const alice = accounts.findByLogin('alice')!
    expect(accounts.findAccess(alice.id)).toBeNull()
    expect(accounts.revoke(alice.id, 'admin:admin')).toBeNull()
    accounts.close()
    // Running the migration again is a no-op.
    const again = createAccounts(dir)
    expect(again.list()).toHaveLength(2)
    again.close()
  })

  test('createPending: one pending per email, no reuse of a taken email, at most MAX_PENDING', () => {
    const accounts = createAccounts(tmp('pending-'))
    const staff = accounts.seed('staff', 'Staff', 'admin', HASH)
    accounts.setEmail(staff.id, 'Staff@Example.com')
    const first = accounts.createPending({
      email: 'Ada@example.com',
      name: 'Ada',
      passwordHash: HASH,
    })
    expect(first.ok && first.row).toMatchObject({ email: 'ada@example.com', status: 'pending' })
    expect(accounts.findByLogin('ADA@example.com')).toMatchObject({
      role: 'member',
      status: 'pending',
      local: true,
    })
    expect(
      accounts.createPending({ email: 'ada@example.com', name: 'A', passwordHash: HASH })
    ).toEqual({ ok: false, reason: 'pending' })
    expect(
      accounts.createPending({ email: 'staff@example.com', name: 'S', passwordHash: HASH })
    ).toEqual({ ok: false, reason: 'exists' })
    expect(accounts.createPending({ email: 'STAFF', name: 'S', passwordHash: HASH })).toEqual({
      ok: false,
      reason: 'exists',
    })
    // Pending people are not on the team list.
    expect(accounts.list().map(a => a.name)).toEqual(['Staff'])
    for (let i = 1; i < MAX_PENDING; i++) {
      expect(
        accounts.createPending({ email: `p${i}@example.com`, name: `P${i}`, passwordHash: HASH }).ok
      ).toBe(true)
    }
    expect(accounts.pendingCount()).toBe(MAX_PENDING)
    expect(
      accounts.createPending({ email: 'late@example.com', name: 'L', passwordHash: HASH })
    ).toEqual({ ok: false, reason: 'full' })
    accounts.close()
  })
})

// ---- Slack decisions -----------------------------------------------------------------------------

describe('Slack approval', () => {
  test('reply words: approver only, never a bot, whole words only', () => {
    const v = new Set([APPROVER])
    const by = (text: string, user = APPROVER, extra: Partial<SlackMessage> = {}) =>
      decisionOf({ ts: '1.1', user, text, ...extra }, v)
    expect(by('Approved')).toBe('approve')
    expect(by('  *approve*  ')).toBe('approve')
    expect(by('Approved!')).toBe('approve')
    expect(by('approve please')).toBeNull()
    expect(by('yes, but wait for the manager')).toBeNull()
    expect(by('Approve? not sure')).toBeNull()
    expect(by('no thanks')).toBeNull()
    expect(by('~approved~')).toBeNull()
    expect(by('yes')).toBe('approve')
    expect(by('Denied')).toBe('deny')
    expect(by('reject')).toBe('deny')
    expect(by('No.')).toBe('deny')
    expect(by('yesterday was busy')).toBeNull()
    expect(by('nope')).toBeNull()
    expect(by('who is this?')).toBeNull()
    expect(by('Approved', 'U0SOMEONE')).toBeNull()
    expect(by('Approved', APPROVER, { bot_id: 'B1' })).toBeNull()
    expect(by('Approved', APPROVER, { subtype: 'message_changed' })).toBeNull()
  })

  test('a request that looks like an existing person says so in Slack, and is still only pending', async () => {
    const { accounts, fake, request } = setup()
    accounts.seed('sam.rivera@example.org', 'Sam Rivera', 'admin')
    accounts.seed('ada', 'Ada Backup', 'member')
    // same name, other case and spacing, other email (the same person signing up from a phone)
    const row = await request('sam@example.com', '  sam   RIVERA ')
    const text = fake.state.calls.find(c => c.method === 'chat.postMessage')!.args.text
    expect(text).toContain('Possible duplicate of Sam Rivera (login set up by the host).')
    expect(text).not.toContain('\u2014')
    expect(row.status).toBe('pending') // a hint, never a block
    // same email before the @, other name and domain
    const ada = await request('ada@example.com', 'Ada Lovelace')
    expect(ada.status).toBe('pending')
    const second = fake.state.calls.filter(c => c.method === 'chat.postMessage').at(-1)!.args.text
    expect(second).toContain('Possible duplicate of Ada Backup (login set up by the host).')
    expect(second).not.toContain('Sam')
  })

  test('lookalikes: nobody alike, pending or denied requests, and the request itself do not count', () => {
    const { accounts } = setup()
    const a = accounts.createPending({ email: 'grace@x.io', name: 'Grace', passwordHash: HASH })
    const b = accounts.createPending({ email: 'grace@y.io', name: 'Grace H', passwordHash: HASH })
    if (!a.ok || !b.ok) throw new Error('setup')
    expect(accounts.lookalikes(a.row.id)).toEqual([]) // b is only pending
    accounts.decide(b.row.id, 'deny', 'test')
    expect(accounts.lookalikes(a.row.id)).toEqual([])
    accounts.reactivate(b.row.id, 'test')
    expect(accounts.lookalikes(a.row.id)).toEqual([{ name: 'Grace H', method: 'signed up here' }])
    expect(accounts.lookalikes(9999)).toEqual([])
  })

  test('a request with no lookalike has no duplicate line', async () => {
    const { fake, request } = setup()
    await request('new.person@example.com', 'New Person')
    const text = fake.state.calls.find(c => c.method === 'chat.postMessage')!.args.text
    expect(text).not.toContain('Possible duplicate')
  })

  test('a request is posted as a DM from the bot, with the admin link', async () => {
    const { fake, request } = setup()
    const row = await request()
    expect(fake.state.calls.map(c => c.method)).toEqual(['conversations.open', 'chat.postMessage'])
    const post = fake.state.calls[1].args
    expect(post.channel).toBe('D0DM')
    expect(post.text).toContain('Ada (ada@example.com)')
    expect(post.text).toContain('https://office.test/admin/access')
    expect(post.text).not.toContain('\u2014')
    expect(row).toMatchObject({ slackChannel: 'D0DM', status: 'pending' })
    expect(row.slackTs).toBeTruthy()
  })

  test('a reply from someone who is not an approver is ignored', async () => {
    const { accounts, access, fake, request, threadReplies } = setup()
    const row = await request()
    fake.reply(row.slackTs!, { user: 'U0SOMEONE', text: 'Approved' })
    fake.reply(row.slackTs!, { bot_id: 'B0OTHER', user: APPROVER, text: 'Approved' })
    await access.pollOnce()
    expect(accounts.findAccess(row.id)?.status).toBe('pending')
    expect(threadReplies()).toHaveLength(0)
    // Those replies are remembered as read, so a later poll does not look at them again.
    expect(accounts.findAccess(row.id)?.slackSeenTs).not.toBe(row.slackTs)
  })

  test('"Approved" from the approver activates once; a second reply changes nothing', async () => {
    const { accounts, access, fake, request, threadReplies } = setup()
    const row = await request()
    fake.reply(row.slackTs!, { user: APPROVER, text: 'Approved' })
    await access.pollOnce()
    const after = accounts.findAccess(row.id)!
    expect(after).toMatchObject({ status: 'active', decidedBy: `slack:${APPROVER}` })
    expect(accounts.findByLogin('ada@example.com')?.status).toBe('active')
    expect(threadReplies().map(c => c.args.text)).toEqual(['Approved. Ada can now sign in.'])
    fake.reply(row.slackTs!, { user: APPROVER, text: 'Denied' })
    await access.pollOnce()
    await access.pollOnce()
    expect(accounts.decide(row.id, 'deny', 'slack:late')).toBeNull()
    expect(accounts.findAccess(row.id)).toMatchObject({
      status: 'active',
      decidedAt: after.decidedAt,
    })
    expect(threadReplies()).toHaveLength(1)
  })

  test('"Denied" from the approver turns the request away', async () => {
    const { accounts, access, fake, request, threadReplies } = setup()
    const row = await request()
    fake.reply(row.slackTs!, { user: APPROVER, text: 'who is this?' })
    fake.reply(row.slackTs!, { user: APPROVER, text: 'denied' })
    await access.pollOnce()
    expect(accounts.findAccess(row.id)?.status).toBe('denied')
    expect(threadReplies().map(c => c.args.text)).toEqual(['Denied. Ada was not let in.'])
  })

  test('revoke ends every session, empties the chair and says so in the thread', async () => {
    const { accounts, access, ended, request, threadReplies } = setup()
    const row = await request()
    access.approve(row.id, 'admin:admin')
    const before = accounts.findById(row.id)!.sessionEpoch
    expect(access.revoke(row.id, 'admin:admin')?.status).toBe('revoked')
    expect(accounts.findById(row.id)!.sessionEpoch).toBe(before + 1)
    expect(ended).toEqual([row.id])
    expect(access.revoke(row.id, 'admin:admin')).toBeNull() // already revoked: no second walk-out
    expect(ended).toEqual([row.id])
    expect(threadReplies().map(c => c.args.text)).toEqual([
      'Approved. Ada can now sign in.',
      'Access revoked. Ada can no longer sign in.',
    ])
    expect(access.reactivate(row.id, 'admin:admin')?.status).toBe('active')
  })

  test('Slack down: the request is still saved, and posted on the next poll', async () => {
    const { accounts, access, fake, logs, request } = setup(true)
    const row = await request()
    expect(row).toMatchObject({ status: 'pending', slackTs: null })
    expect(logs.some(l => l.includes('slack post failed'))).toBe(true)
    expect(access.isPolling()).toBe(true)
    // The admin screen path still works while Slack is down.
    fake.state.down = false
    await access.pollOnce()
    expect(accounts.findAccess(row.id)?.slackTs).toBeTruthy()
    expect(fake.state.calls.filter(c => c.method === 'chat.postMessage')).toHaveLength(1)
    access.stop()
  })

  test('polling runs only while a request is pending', async () => {
    const { access, request } = setup()
    access.start()
    expect(access.isPolling()).toBe(false)
    const row = await request()
    expect(access.isPolling()).toBe(true)
    access.approve(row.id, 'admin:admin')
    access.stop()
    access.start()
    expect(access.isPolling()).toBe(false)
  })
})

// ---- The login wall, end to end ------------------------------------------------------------------

describe('sign-up and sign-in over HTTP', () => {
  const PORT = 38000 + Math.floor(Math.random() * 2000)
  const BASE = `http://127.0.0.1:${PORT}`
  let srv: ChildProcess | undefined

  beforeAll(async () => {
    srv = spawn('bun', ['src/server.ts'], {
      cwd: ROOT,
      env: {
        ...process.env,
        PORT: String(PORT),
        AUTH_USER: 'admin',
        ADMIN_USERS: 'admin',
        AUTH_PASSWORD_HASH: hashPassword('test-only-password'),
        AUTH_USER_2: 'cofounder',
        AUTH_PASSWORD_HASH_2: hashPassword('test-only-password-2'),
        OFFICE_SIGNUP: '1',
        MODERATORS: 'rec@example.com',
        OWNERS: 'admin',
        SLACK_BOT_TOKEN: '',
        OFFICE_APPROVAL_CHANNEL: '',
        SESSION_SECRET: 'test-secret',
        TRUST_PROXY_HOPS: '1',
        DATA_DIR: tmp('vo-access-'),
      },
      stdio: 'ignore',
    })
    for (let i = 0; i < 50; i++) {
      try {
        await fetch(BASE + '/login')
        return
      } catch {
        await Bun.sleep(100)
      }
    }
    throw new Error('access test server did not start')
  })
  afterAll(() => srv?.kill())

  /** Each call gets its own client address so the shared 5-per-10-minutes limit stays out of the way. */
  let ipN = 0
  const post = (path: string, body: Record<string, string>, headers: Record<string, string> = {}) =>
    fetch(BASE + path, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Forwarded-For': `203.0.113.${++ipN}`,
        ...headers,
      },
      body: new URLSearchParams(body),
    })
  const cookieOf = (r: Response) => (r.headers.get('set-cookie') ?? '').split(';')[0]
  const signup = (email: string, password = 'long-enough-password', name = 'Ada') =>
    post('/signup', { name, email, password })
  const login = (username: string, password: string) => post('/login', { username, password })
  const adminCookie = async () => cookieOf(await login('admin', 'test-only-password'))
  const idOf = async (cookie: string, email: string) => {
    const html = await (await fetch(BASE + '/admin/access', { headers: { cookie } })).text()
    const m = new RegExp(`/admin/access/(\\d+)/\\w+"[^]*?`).exec(html.slice(html.indexOf(email)))
    if (!m) throw new Error(`no row for ${email}`)
    return m[1]
  }
  const decide = (cookie: string, id: string, action: string, site = 'same-origin') =>
    post(`/admin/access/${id}/${action}`, {}, { cookie, 'Sec-Fetch-Site': site })

  test('sign-in page links to Request access; GET /signup shows the form', async () => {
    expect(await (await fetch(BASE + '/login')).text()).toContain('/signup')
    const r = await fetch(BASE + '/signup')
    expect(r.status).toBe(200)
    expect(await r.text()).toContain('action="/signup"')
  })

  test('sign-up creates a pending request and never a session', async () => {
    const r = await signup('ada@example.com')
    expect(r.status).toBe(200)
    expect(r.headers.get('set-cookie')).toBeNull()
    expect(await r.text()).toContain('Waiting for approval')
    expect((await signup('ADA@example.com')).status).toBe(409)
  })

  test('sign-up checks: short password, bad email, .env backup usernames, cross-site', async () => {
    expect((await signup('bob@example.com', 'short')).status).toBe(400)
    expect((await signup('not-an-email')).status).toBe(400)
    expect((await signup('admin')).status).toBe(400) // not an email, and never a backup login
    const cross = await post(
      '/signup',
      { name: 'X', email: 'x@example.com', password: 'long-enough-password' },
      { 'Sec-Fetch-Site': 'cross-site' }
    )
    expect(cross.status).toBe(403)
  })

  test('a pending account cannot sign in: waiting page, no cookie', async () => {
    const r = await login('ada@example.com', 'long-enough-password')
    expect(r.status).toBe(200)
    expect(r.headers.get('set-cookie')).toBeNull()
    expect(await r.text()).toContain('Waiting for approval')
    expect((await login('ada@example.com', 'wrong-password-here')).status).toBe(401)
  })

  test('/admin/access is for admins only, and refuses other sites', async () => {
    const member = cookieOf(await login('cofounder', 'test-only-password-2'))
    expect(member).toContain('vo_session=')
    expect((await fetch(BASE + '/admin/access', { headers: { cookie: member } })).status).toBe(403)
    expect((await fetch(BASE + '/admin/access')).status).toBe(401)
    const admin = await adminCookie()
    const id = await idOf(admin, 'ada@example.com')
    expect((await decide(member, id, 'approve')).status).toBe(403)
    expect((await decide(admin, id, 'approve', 'same-site')).status).toBe(403)
    expect((await decide(admin, id, 'approve', 'cross-site')).status).toBe(403)
    expect(
      (await fetch(`${BASE}/admin/access/${id}/approve`, { headers: { cookie: admin } })).status
    ).toBe(405)
  })

  test('approve lets them in; revoke ends their session at once; reactivate restores', async () => {
    const admin = await adminCookie()
    const id = await idOf(admin, 'ada@example.com')
    const ok = await decide(admin, id, 'approve')
    expect(ok.status).toBe(303)
    expect(ok.headers.get('location')).toBe('/admin/access')
    const r = await login('ada@example.com', 'long-enough-password')
    expect(r.status).toBe(303)
    const ada = cookieOf(r)
    expect((await fetch(BASE + '/api/me', { headers: { cookie: ada } })).status).toBe(200)

    expect((await decide(admin, id, 'revoke')).status).toBe(303)
    expect((await fetch(BASE + '/api/me', { headers: { cookie: ada } })).status).toBe(401)
    const again = await login('ada@example.com', 'long-enough-password')
    expect(again.status).toBe(403)
    expect(again.headers.get('set-cookie')).toBeNull()
    expect(await again.text()).toContain('not approved')

    expect((await decide(admin, id, 'reactivate')).status).toBe(303)
    expect((await login('ada@example.com', 'long-enough-password')).status).toBe(303)
  })

  test('a denied request sees the not approved page and gets no cookie', async () => {
    expect((await signup('eve@example.com', 'long-enough-password', 'Eve')).status).toBe(200)
    const admin = await adminCookie()
    expect((await decide(admin, await idOf(admin, 'eve@example.com'), 'deny')).status).toBe(303)
    const r = await login('eve@example.com', 'long-enough-password')
    expect(r.status).toBe(403)
    expect(r.headers.get('set-cookie')).toBeNull()
  })

  test('a pending sign-in does not reset the wrong-password limit', async () => {
    expect((await signup('pat@example.com', 'long-enough-password', 'Pat')).status).toBe(200)
    const ip = { 'X-Forwarded-For': '198.51.100.20' }
    const wrong = () =>
      post('/login', { username: 'admin', password: 'guess-guess-guess' }, ip).then(r => r.status)
    const codes: number[] = []
    for (let i = 0; i < 4; i++) codes.push(await wrong())
    const pending = await post(
      '/login',
      { username: 'pat@example.com', password: 'long-enough-password' },
      ip
    )
    expect(pending.status).toBe(200)
    codes.push(await wrong(), await wrong())
    expect(codes).toEqual([401, 401, 401, 401, 401, 429])
  })

  test('a signed-up email on the MODERATORS list gets no moderator rights', async () => {
    expect((await signup('rec@example.com', 'long-enough-password', 'Rec')).status).toBe(200)
    const admin = await adminCookie()
    expect((await decide(admin, await idOf(admin, 'rec@example.com'), 'approve')).status).toBe(303)
    const rec = cookieOf(await login('rec@example.com', 'long-enough-password'))
    expect(rec).toContain('vo_session=')
    expect((await fetch(BASE + '/api/rec/drive', { headers: { cookie: rec } })).status).toBe(403)
    // The office itself: no mute or desk decor rights either.
    const welcome = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const ws = new WebSocket(BASE.replace('http', 'ws') + '/', { headers: { cookie: rec } })
      const t = setTimeout(() => reject(new Error('no welcome')), 5000)
      ws.onopen = () => ws.send(JSON.stringify({ t: 'join', token: 'x' }))
      ws.onmessage = e => {
        const m = JSON.parse(String(e.data)) as Record<string, unknown>
        if (m.t !== 'welcome') return
        clearTimeout(t)
        ws.close()
        resolve(m)
      }
    })
    expect(welcome.mute).toBe(false)
    expect(welcome.decor).toBe(false)
  })

  test('sign-up shares the 5 tries per 10 minutes limit per address', async () => {
    const codes: number[] = []
    for (let i = 0; i < 6; i++) {
      const r = await post(
        '/signup',
        { name: 'Spam', email: `spam${i}@example.com`, password: 'short' },
        { 'X-Forwarded-For': '198.51.100.7' }
      )
      codes.push(r.status)
    }
    expect(codes).toEqual([400, 400, 400, 400, 400, 429])
  })
})

test('without OFFICE_SIGNUP there is no sign-up: no link, /signup is behind the login wall', async () => {
  const PORT = 40000 + Math.floor(Math.random() * 2000)
  const srv = spawn('bun', ['src/server.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      AUTH_USER: 'admin',
      AUTH_PASSWORD_HASH: hashPassword('test-only-password'),
      OFFICE_SIGNUP: '',
      SESSION_SECRET: 'test-secret',
      DATA_DIR: tmp('vo-access-off-'),
    },
    stdio: 'ignore',
  })
  try {
    let page = ''
    for (let i = 0; i < 50 && !page; i++) {
      page = await fetch(`http://127.0.0.1:${PORT}/login`).then(
        r => r.text(),
        () => Bun.sleep(100).then(() => '')
      )
    }
    expect(page).not.toContain('/signup')
    const r = await fetch(`http://127.0.0.1:${PORT}/signup`, {
      method: 'POST',
      body: new URLSearchParams({
        name: 'A',
        email: 'a@example.com',
        password: 'long-enough-password',
      }),
    })
    expect(r.status).toBe(401)
  } finally {
    srv.kill()
  }
})
