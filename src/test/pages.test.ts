// Render tests for the sign-in and access pages: escaping, form actions, no inline scripts. bun test
import { expect, test } from 'bun:test'
import {
  accessAdminPage,
  loginPage,
  notApprovedPage,
  signupPage,
  waitingPage,
  type AccessRow,
} from '@/lib/pages'

const BASE = '/office'
const APP = 'Acme HQ'
const EVIL = `<script>alert(1)</script>"'&`
const ESCAPED = '&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#39;&amp;'
const noInline = (html: string) => {
  expect(html).not.toContain('<script>')
  expect(html).not.toMatch(/<script(?![^>]*\ssrc=)/)
  expect(html).not.toMatch(/\sstyle=|\son[a-z]+=/i)
  expect(html).not.toContain('\u2014')
}

test('loginPage shows Request access only when sign-up is on', () => {
  expect(loginPage(BASE, APP, undefined)).not.toContain('/signup')
  const on = loginPage(BASE, APP, undefined, '', '', true)
  expect(on).toContain(`<a href="${BASE}/signup">Request access</a>`)
  expect(on).toContain(`action="${BASE}/login"`)
  noInline(on)
})

test('loginPage escapes the message and the typed email', () => {
  const html = loginPage(BASE, APP, 'https://x.test/?a=1&b="2"', EVIL, EVIL, true)
  expect(html).not.toContain(EVIL)
  expect(html.split(ESCAPED).length - 1).toBe(2)
  expect(html).toContain('https://x.test/?a=1&amp;b=&quot;2&quot;')
})

test('signupPage posts to /signup with name, email and a 10 character password', () => {
  const html = signupPage(BASE, APP)
  expect(html).toContain(`<form method="post" action="${BASE}/signup">`)
  expect(html).toContain('name="name"')
  expect(html).toContain('name="email"')
  expect(html).toMatch(/name="password"[^>]*type="password"[^>]*minlength="10"/)
  expect(html).toContain('<button>Request access</button>')
  expect(html).toContain(`href="${BASE}/login"`)
  expect(html).toContain('/signin/password.js')
  noInline(html)
})

test('signupPage escapes the message and keeps what was typed, never the password', () => {
  const html = signupPage(BASE, APP, EVIL, { name: EVIL, email: EVIL })
  expect(html).not.toContain(EVIL)
  expect(html.split(ESCAPED).length - 1).toBe(3)
  expect(html).not.toMatch(/name="password"[^>]*value=/)
})

test('waitingPage greets by name, escaped, and links back to sign in', () => {
  const html = waitingPage(BASE, APP, EVIL)
  expect(html).toContain(`Thanks, ${ESCAPED}. Your request is waiting for approval.`)
  expect(html).not.toContain(EVIL)
  expect(html).toContain(`href="${BASE}/login"`)
  expect(html).not.toContain('<form')
  noInline(html)
})

test('notApprovedPage says so and points to an admin', () => {
  const html = notApprovedPage(BASE, APP)
  expect(html).toContain('Your request was not approved.')
  expect(html).toContain('contact an admin')
  noInline(html)
})

const row = (over: Partial<AccessRow>): AccessRow => ({
  id: 1,
  name: 'Ada',
  email: 'ada@example.com',
  status: 'pending',
  requestedAt: Date.UTC(2026, 11, 21, 14, 5),
  decidedAt: null,
  decidedBy: null,
  ...over,
})

test('accessAdminPage posts approve and deny for pending, revoke for members, reactivate for the rest', () => {
  const html = accessAdminPage(BASE, APP, [
    row({ id: 1 }),
    row({
      id: 2,
      status: 'active',
      decidedAt: Date.UTC(2026, 11, 20, 9, 0),
      decidedBy: 'admin:alice',
    }),
    row({
      id: 3,
      status: 'denied',
      decidedAt: Date.UTC(2026, 11, 20, 9, 0),
      decidedBy: 'admin:alice',
    }),
    row({
      id: 4,
      status: 'revoked',
      decidedAt: Date.UTC(2026, 11, 20, 9, 0),
      decidedBy: 'admin:alice',
    }),
  ])
  const actions = [...html.matchAll(/<form method="post" action="([^"]+)"/g)].map(m => m[1])
  expect(actions).toEqual([
    `${BASE}/admin/access/1/approve`,
    `${BASE}/admin/access/1/deny`,
    `${BASE}/admin/access/2/revoke`,
    `${BASE}/admin/access/3/reactivate`,
    `${BASE}/admin/access/4/reactivate`,
  ])
  expect(html).toContain('Requested Dec 21, 2026, 14:05 UTC')
  expect(html).toContain('Approved Dec 20, 2026, 09:00 UTC by admin:alice')
  expect(html).toContain('Denied Dec 20, 2026, 09:00 UTC by admin:alice')
  expect(html).toContain('Revoked Dec 20, 2026, 09:00 UTC by admin:alice')
  noInline(html)
})

test('accessAdminPage escapes every value from a person', () => {
  const html = accessAdminPage(
    BASE,
    APP,
    [
      row({ name: EVIL, email: EVIL }),
      row({ id: 2, status: 'active', decidedAt: 1, decidedBy: EVIL }),
    ],
    EVIL
  )
  expect(html).not.toContain(EVIL)
  expect(html.split(ESCAPED).length - 1).toBe(4)
})

test('accessAdminPage shows plain empty states', () => {
  const html = accessAdminPage(BASE, APP, [])
  expect(html).toContain('No requests are waiting.')
  expect(html).toContain('No members yet.')
  expect(html).toContain('Nobody has been denied or revoked.')
  expect(html).not.toContain('<form')
})

test('signupPage tells people who already have an account to sign in instead (one account per person)', () => {
  const html = signupPage(BASE)
  expect(html).toContain(`Already have an account? <a href="${BASE}/login">Sign in instead</a>.`)
  expect(html).not.toContain('\u2014')
})
