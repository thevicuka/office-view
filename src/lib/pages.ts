// The sign-in pages: plain form posts that work without scripts. The one script, password.js, adds the
// show-password button, and the Content-Security-Policy allows scripts and styles from our own files
// only, never inline. Every value that comes from a person or the database goes through esc.
import { DEFAULT_APP_NAME } from '@/config/env'
import { dayMinute, summarize } from '@/lib/activity'
import type { ActivityPerson, ActivityView } from '@/lib/activity-admin'

const ESC: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
export const esc = (s: string): string => s.replace(/[&<>"']/g, c => ESC[c])

/** One card over the office background. `wide` is the access admin card, `password` loads the eye button. */
const shell = (
  base: string,
  appName: string,
  title: string,
  body: string,
  opts: { password?: boolean; wide?: boolean } = {}
): string =>
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · ${esc(appName)}</title>
<link rel="icon" href="${base}/signin/logo.svg">
<link rel="stylesheet" href="${base}/signin/style.css">
${opts.password ? `<script src="${base}/signin/password.js" defer></script>\n` : ''}</head>
<body>
<main${opts.wide ? ' class="wide"' : ''}>
<img class="logo" src="${base}/signin/logo.svg" alt="${esc(appName)}" width="40" height="40">
${body}
</main>
</body>
</html>`

const errorLine = (msg: string): string =>
  msg ? `<p class="error" role="alert">${esc(msg)}</p>\n` : ''

export const loginPage = (
  base: string,
  appName: string = DEFAULT_APP_NAME,
  resetUrl: string | undefined,
  msg = '',
  login = '',
  signupOn = false
) =>
  shell(
    base,
    appName,
    'Sign in',
    `<h1>Welcome to ${esc(appName)}</h1>
<p class="lead">Sign in to clock in and head to your desk.</p>
${errorLine(msg)}<form method="post" action="${base}/login">
<label>Username or email<input name="username" placeholder="Enter your username or email" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="200" required${login ? '' : ' autofocus'} value="${esc(login)}"></label>
<label>Password<input name="password" placeholder="Enter your password" type="password" autocomplete="current-password" required${login ? ' autofocus' : ''}></label>
<button>Sign in</button>
</form>
${signupOn ? `<p class="foot"><a href="${base}/signup">Request access</a></p>\n` : ''}${resetUrl ? `<p class="foot">Problem signing in? <a href="${esc(resetUrl)}" target="_blank" rel="noopener">Forgot password?</a></p>` : '<p class="foot">Forgot your password? Ask an admin to reset it.</p>'}`,
    { password: true }
  )

export const signupPage = (
  base: string,
  appName: string = DEFAULT_APP_NAME,
  msg = '',
  values: { name?: string; email?: string } = {}
) => {
  const name = values.name ?? ''
  const email = values.email ?? ''
  return shell(
    base,
    appName,
    'Request access',
    `<h1>Request access</h1>
<p class="lead">Tell us who you are and we will let you in once you are approved.</p>
${errorLine(msg)}<form method="post" action="${base}/signup">
<label>Name<input name="name" placeholder="Enter your name" autocomplete="name" maxlength="100" required${name ? '' : ' autofocus'} value="${esc(name)}"></label>
<label>Email<input name="email" type="email" placeholder="Enter your email" autocomplete="email" autocapitalize="none" spellcheck="false" maxlength="200" required${name && !email ? ' autofocus' : ''} value="${esc(email)}"></label>
<label>Password<input name="password" placeholder="Choose a password" type="password" autocomplete="new-password" minlength="10" maxlength="200" required${name && email ? ' autofocus' : ''}></label>
<button>Request access</button>
</form>
<p class="foot">Already have an account? <a href="${base}/login">Sign in instead</a>. A second account shows up as a second person in the office.</p>`,
    { password: true }
  )
}

export const waitingPage = (base: string, appName: string = DEFAULT_APP_NAME, name: string) =>
  shell(
    base,
    appName,
    'Waiting for approval',
    `<h1>Waiting for approval</h1>
<p class="lead">Thanks, ${esc(name)}. Your request is waiting for approval.</p>
<p class="foot"><a href="${base}/login">Back to sign in</a></p>`
  )

export const notApprovedPage = (base: string, appName: string = DEFAULT_APP_NAME) =>
  shell(
    base,
    appName,
    'Request not approved',
    `<h1>Not approved</h1>
<p class="lead">Your request was not approved. Please contact an admin.</p>
<p class="foot"><a href="${base}/login">Back to sign in</a></p>`
  )

export type AccessRow = {
  id: number
  name: string
  email: string
  status: 'pending' | 'active' | 'denied' | 'revoked' | string
  /** Milliseconds since the epoch, as the accounts table stores them. */
  requestedAt: number | null
  decidedAt: number | null
  decidedBy: string | null
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "Dec 21, 2026, 14:05 UTC": the same words for every viewer, no script and no time zone guessing. */
const when = (ms: number | null): string => {
  if (ms === null || !Number.isFinite(ms)) return ''
  const d = new Date(ms)
  const hh = String(d.getUTCHours()).padStart(2, '0')
  const mm = String(d.getUTCMinutes()).padStart(2, '0')
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}, ${hh}:${mm} UTC`
}

const button = (base: string, id: number, action: string, label: string, kind = ''): string =>
  `<form method="post" action="${base}/admin/access/${id}/${action}"><button class="sm${kind ? ` ${kind}` : ''}">${label}</button></form>`

const row = (base: string, r: AccessRow): string => {
  const state = r.status === 'denied' ? 'Denied' : r.status === 'revoked' ? 'Revoked' : ''
  const decided =
    r.decidedAt !== null ? `${when(r.decidedAt)}${r.decidedBy ? ` by ${r.decidedBy}` : ''}` : ''
  const meta =
    r.status === 'pending'
      ? `Requested ${when(r.requestedAt)}`
      : r.status === 'active'
        ? `Approved ${decided}`
        : `${state} ${decided}`
  const actions =
    r.status === 'pending'
      ? button(base, r.id, 'approve', 'Approve') + button(base, r.id, 'deny', 'Deny', 'quiet')
      : r.status === 'active'
        ? button(base, r.id, 'revoke', 'Revoke', 'quiet')
        : button(base, r.id, 'reactivate', 'Reactivate')
  return `<li>
<div class="who"><strong>${esc(r.name)}</strong><span>${esc(r.email)}</span></div>
<span class="when">${esc(meta.trim())}</span>
<div class="acts">${actions}</div>
</li>`
}

const section = (base: string, title: string, rows: AccessRow[], empty: string): string =>
  `<section>
<h2>${title} <span class="count">${rows.length}</span></h2>
${rows.length ? `<ul class="rows">\n${rows.map(r => row(base, r)).join('\n')}\n</ul>` : `<p class="empty">${empty}</p>`}
</section>`

/** The admin area's two tabs. `pending` is how many requests wait, shown on Requests. */
export const adminTabs = (base: string, active: 'requests' | 'activity', pending: number): string =>
  `<h1>Office admin</h1>
<nav class="tabs" aria-label="Admin"><a href="${base}/admin/access"${active === 'requests' ? ' aria-current="page"' : ''}>Requests${pending ? ` <span class="count">${pending}</span>` : ''}</a><a href="${base}/admin/activity"${active === 'activity' ? ' aria-current="page"' : ''}>Activity</a></nav>`

export const accessAdminPage = (
  base: string,
  appName: string = DEFAULT_APP_NAME,
  rows: AccessRow[],
  msg = ''
) => {
  const byOldest = (a: AccessRow, b: AccessRow) => (a.requestedAt ?? 0) - (b.requestedAt ?? 0)
  const byNewestDecision = (a: AccessRow, b: AccessRow) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0)
  const pending = rows.filter(r => r.status === 'pending').sort(byOldest)
  const members = rows.filter(r => r.status === 'active').sort(byNewestDecision)
  const closed = rows
    .filter(r => r.status === 'denied' || r.status === 'revoked')
    .sort(byNewestDecision)
  return shell(
    base,
    appName,
    'Access requests',
    `${adminTabs(base, 'requests', pending.length)}
${errorLine(msg)}${section(base, 'Pending', pending, 'No requests are waiting.')}
${section(base, 'Members', members, 'No members yet.')}
${section(base, 'Denied and revoked', closed, 'Nobody has been denied or revoked.')}
<p class="foot"><a href="${base}/">Back to the office</a></p>`,
    { wide: true }
  )
}

export type SlackRow = {
  oid: string
  name: string
  email: string
  /** Slack member id and how it was found; null when nobody is matched. */
  slackId: string | null
  by: 'email' | 'name' | 'admin' | null
  /** "Slack me when I'm waved at" is on. */
  on: boolean
}

const BY: Record<string, string> = { email: 'by email', name: 'by name', admin: 'set by an admin' }

const slackRow = (base: string, r: SlackRow): string =>
  `<li>
<div class="who"><strong>${esc(r.name)}</strong><span>${esc(r.email)}${r.on ? '' : ' (Slack messages off)'}</span></div>
<span class="when">${r.slackId ? `${esc(r.slackId)} ${BY[r.by ?? 'admin']}` : 'Not matched'}</span>
<form class="acts" method="post" action="${base}/admin/slack/set">
<input type="hidden" name="oid" value="${esc(r.oid)}">
<input class="sm" name="slack" value="${esc(r.slackId ?? '')}" placeholder="Slack member id, like U0123ABCDEF" aria-label="Slack member id for ${esc(r.name)}" pattern="[UW][A-Z0-9]{6,}" maxlength="20">
<button class="sm">Save</button>
</form>
</li>`

/** Admin screen: which Slack member each Office person gets their wave messages as. */
export const slackAdminPage = (
  base: string,
  appName: string = DEFAULT_APP_NAME,
  rows: SlackRow[],
  msg = '',
  canMatch = true
) => {
  const sorted = [...rows].sort(
    (a, b) => Number(!!a.slackId) - Number(!!b.slackId) || a.name.localeCompare(b.name)
  )
  const left = rows.filter(r => !r.slackId).length
  return shell(
    base,
    appName,
    'Slack matches',
    `<h1>Slack matches</h1>
${errorLine(msg)}<p class="empty">When someone is waved at, knocked for or rung in the Office, whether or not they are in it, the Slack bot sends them a Slack message (at most one per sender in 10 minutes). Each person is matched to a Slack member by email, then by name. ${left} of ${rows.length} still unmatched. Clear a box and save to remove a match.</p>
${canMatch ? `<form method="post" action="${base}/admin/slack/match"><button class="sm">Match again from Slack</button></form>` : ''}
<section>
<h2>People <span class="count">${rows.length}</span></h2>
<ul class="rows">
${sorted.map(r => slackRow(base, r)).join('\n')}
</ul>
</section>
<p class="foot"><a href="${base}/">Back to the office</a></p>`,
    { wide: true }
  )
}

const hm = (m: number): string =>
  `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const dur = (m: number): string =>
  m <= 0 ? '0m' : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
const COLORS: Record<string, string> = { m: '#7c3aed', c: '#2563eb', a: '#16a34a', i: '#cbd5e1' }
const KIND: Record<string, string> = {
  m: 'In a meeting',
  c: 'In a call',
  a: 'Active',
  i: 'Idle or away',
}
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

type Range = [number, number]

/** Hour labels as plain text above a bar, one cell per hour; phones keep every third. */
const axis = ([lo, hi]: Range): string => {
  const cells = Array.from({ length: hi - lo }, (_, k) => {
    const h = lo + k
    const keep = (h - lo) % 3 === 0 ? ' h3' : ''
    const show = hi - lo > 10 ? (h - lo) % 2 === 0 : true
    return `<span class="hr${keep}">${show ? `${String(h % 24).padStart(2, '0')}:00` : ''}</span>`
  }).join('')
  return `<div class="axis" aria-hidden="true">${cells}</div>`
}

/**
 * One person's day as a strip on a 1000-wide scale that stretches to the container (so it never
 * overflows or cuts off). `range` is the hours anyone used; meetings are pale bands behind the bar.
 */
const bar = (
  marks: string,
  [lo, hi]: Range,
  nowMin: number | null,
  bands: { s: number; e: number }[]
): string => {
  const W = 1000
  const X = (min: number) => ((min - lo * 60) / ((hi - lo) * 60)) * W
  const clampX = (min: number) => X(Math.min(Math.max(min, lo * 60), hi * 60))
  const grid = Array.from({ length: hi - lo + 1 }, (_, k) => X((lo + k) * 60))
    .map(x => `<line x1="${x.toFixed(1)}" y1="0" x2="${x.toFixed(1)}" y2="20" stroke="#e5e7eb"/>`)
    .join('')
  const band = bands
    .filter(b => b.e > lo * 60 && b.s < hi * 60)
    .map(
      b =>
        `<rect x="${clampX(b.s).toFixed(1)}" y="0" width="${Math.max(2, clampX(b.e) - clampX(b.s)).toFixed(1)}" height="20" fill="#f3e8ff"/>`
    )
    .join('')
  const runs: string[] = []
  for (let i = 0; i < marks.length;) {
    const c = marks[i]
    let j = i + 1
    while (j < marks.length && marks[j] === c) j++
    if (c !== '.' && COLORS[c] && j > lo * 60 && i < hi * 60)
      runs.push(
        `<rect x="${clampX(i).toFixed(1)}" y="3" width="${Math.max(2, clampX(j) - clampX(i)).toFixed(1)}" height="14" fill="${COLORS[c]}"/>`
      )
    i = j
  }
  const now =
    nowMin !== null && nowMin >= lo * 60 && nowMin <= hi * 60
      ? `<line x1="${X(nowMin).toFixed(1)}" y1="0" x2="${X(nowMin).toFixed(1)}" y2="20" stroke="#dc2626" stroke-width="3"/>`
      : ''
  return `<svg class="tl" viewBox="0 0 ${W} 20" preserveAspectRatio="none" role="img" aria-label="Hour by hour"><rect width="${W}" height="20" fill="#f8fafc"/>${band}${grid}${runs.join('')}${now}</svg>`
}

const legend = (): string =>
  `<p class="legend">${Object.keys(KIND)
    .map(
      k =>
        `<span><svg width="10" height="10" aria-hidden="true"><rect width="10" height="10" rx="2" fill="${COLORS[k]}"/></svg> ${KIND[k]}</span>`
    )
    .join(' ')}</p>`

/** The Activity tab: today's numbers up front, one row per person that opens, extras closed. */
export const activityPage = (
  base: string,
  appName: string = DEFAULT_APP_NAME,
  v: ActivityView,
  pending = 0
): string => {
  const at = (t: number) => hm(dayMinute(t, v.tz).min)
  const dayName = (d: string) => {
    const x = new Date(d + 'T12:00:00Z')
    return `${DAYS[(x.getUTCDay() + 6) % 7]} ${x.getUTCDate()}`
  }
  const shortName = (d: string) => {
    const x = new Date(d + 'T12:00:00Z')
    return `<span class="l">${DAYS[(x.getUTCDay() + 6) % 7]}</span><span class="s">${DAYS[(x.getUTCDay() + 6) % 7][0]}</span> ${x.getUTCDate()}`
  }
  void dayName
  const longDay = new Date(v.day + 'T12:00:00Z').toUTCString().slice(0, 16)
  const sums = v.people.map(p => ({ p, s: summarize(p.marks) }))
  const here = v.people.filter(p => p.now).length
  const came = sums.filter(x => x.s.online > 0).length
  const weekMins = v.people.reduce((n, p) => n + p.week.online, 0)
  const cards = [
    v.isToday ? `<div class="card"><b>${here}</b><span>in the office now</span></div>` : '',
    `<div class="card"><b>${came}</b><span>${v.isToday ? 'in today' : 'in that day'}</span></div>`,
  ].join('')
  const week =
    v.weekDays
      .map(w => {
        const cur = w.date === v.day
        const hours = (m: number) =>
          `<span class="l">${dur(m)}</span><span class="s">${Math.floor(m / 60)}h</span>`
        const inner = `<span>${shortName(w.date)}</span><b>${w.future ? '' : !w.online ? '<em>0m</em>' : hours(w.online)}</b>`
        return w.future
          ? `<span class="wd future">${inner}</span>`
          : `<a class="wd${cur ? ' cur' : ''}" href="${base}/admin/activity?day=${w.date}"${cur ? ' aria-current="date"' : ''}>${inner}</a>`
      })
      .join('') +
    `<span class="wd total"><span>Week</span><b>${weekMins ? `<span class="l">${dur(weekMins)}</span><span class="s">${Math.round(weekMins / 60)}h</span>` : '<em>0m</em>'}</b></span>`
  const nowText: Record<string, string> = {
    m: 'In a meeting',
    c: 'In a call',
    a: 'In now',
    i: 'In, idle',
  }
  const bands = v.meetings.map(m => ({
    s: dayMinute(m.start, v.tz).min,
    e: dayMinute(m.end, v.tz).min,
  }))
  const person = (p: ActivityPerson) => {
    const s = summarize(p.marks)
    const dot = p.now ? p.now : 'out'
    const status = p.now
      ? nowText[p.now]
      : v.isToday
        ? `Left ${hm((s.last ?? 0) + 1)}`
        : `${hm(s.first ?? 0)} to ${hm((s.last ?? 0) + 1)}`
    const meets = p.meetings
      .map(
        m =>
          `<li>${esc(m.title)} <span class="mt">${at(m.start)}-${at(m.end)}</span>: ${
            m.joined
              ? `joined at ${at(m.joined.first)}, ${dur(m.joined.mins)} in the room`
              : '<strong>did not join</strong>'
          }</li>`
      )
      .join('')
    const sub = [p.emails.join(', '), p.emails.length > 1 ? 'two accounts, counted once' : '']
      .filter(Boolean)
      .join(' · ')
    return `<li><details class="person"><summary>
<span class="pn"><strong>${esc(p.name)}</strong></span>
<span class="ps"><span class="dot ${dot}"></span>${esc(status)}</span>
<span class="pvs"><span class="pv"><b>${dur(s.online)}</b><small>${v.isToday ? 'today' : 'that day'}</small></span>
<span class="pv"><b>${p.week.online ? dur(p.week.online) : '0m'}</b><small>this week</small></span></span>
</summary>
<div class="pbody"><p class="spans">${esc(sub)}</p>
<p class="nums">Signed in <strong>${dur(s.online)}</strong> · active ${dur(s.active)} · in calls ${dur(s.call)} · in meetings ${dur(s.meeting)}</p>
<p class="spans">${s.spans.map(([a, b]) => `${hm(a)}-${hm(b)}`).join(', ')}</p>
${axis(v.range)}${bar(p.marks, v.range, v.nowMin, bands)}
${meets ? `<ul class="meets">${meets}</ul>` : ''}
</div></details></li>`
  }
  const inList = sums.filter(x => x.s.online > 0).map(x => x.p)
  const away = sums.filter(x => x.s.online === 0).map(x => x.p)
  const awayRow = away.length
    ? `<details class="extra away"><summary>${v.isToday ? 'Not in today' : 'Not in that day'} <span class="count">${away.length}</span></summary><ul class="names">${away
        .map(
          p =>
            `<li><strong>${esc(p.name)}</strong><span>${p.week.online ? `${dur(p.week.online)} this week` : 'not in this week'}</span></li>`
        )
        .join('')}</ul></details>`
    : ''
  const meetings = v.meetings.length
    ? `<details class="extra"><summary>Scheduled meetings <span class="count">${v.meetings.length}</span></summary><ul class="rows">${v.meetings
        .map(
          m => `<li class="act"><div class="who"><strong>${esc(m.title)}</strong><span>${at(m.start)}-${at(m.end)} · ${esc(m.room)}</span></div>
<p class="spans">Joined: ${m.joined.length ? m.joined.map(j => `${esc(j.name)} (${at(j.first)}, ${dur(j.mins)})`).join(', ') : 'nobody'}</p>
${m.missed.length ? `<p class="spans">Did not join: ${m.missed.map(esc).join(', ')}</p>` : ''}</li>`
        )
        .join('')}</ul></details>`
    : `<p class="quiet">No scheduled meetings ${v.isToday ? 'today' : 'this day'}.</p>`
  const everyone = inList.length
    ? `<details class="extra"><summary>Everyone on one timeline</summary>${legend()}<div class="board">${axis(v.range)}${inList
        .map(
          p =>
            `<div class="trow"><span class="tn">${esc(p.name)}</span>${bar(p.marks, v.range, v.nowMin, bands)}</div>`
        )
        .join('')}</div></details>`
    : ''
  const tz = esc(v.tz)
  return shell(
    base,
    appName,
    'Office activity',
    `${adminTabs(base, 'activity', pending)}
<div class="bar"><nav class="daynav" aria-label="Day"><a href="${base}/admin/activity?day=${v.prev}" aria-label="Day before">&larr;</a>
<form method="get" action="${base}/admin/activity"><input type="date" name="day" value="${v.day}" max="${v.today}" aria-label="Date"><button class="sm quiet">Show</button></form>
${v.next ? `<a href="${base}/admin/activity?day=${v.next}" aria-label="Day after">&rarr;</a>` : '<span class="arrow off" aria-hidden="true">&rarr;</span>'}
${v.isToday ? '' : `<a class="sm-link" href="${base}/admin/activity">Today</a>`}</nav>
<a class="sm-link dl top" href="${base}/admin/activity.csv?day=${v.day}">Download spreadsheet</a></div>
<p class="when-line"><strong>${v.isToday ? 'Today, ' : ''}${esc(longDay)}</strong> · ${tz} time</p>
<div class="cards">${cards}</div>
<div class="weekstrip" aria-label="This week, hours signed in">${week}</div>
<section><h2>Staff <span class="count">${v.people.length}</span></h2>
${inList.length ? `<div class="phead"><span>Person</span><span>Now</span><span class="pvs"><span>${v.isToday ? 'Today' : 'That day'}</span><span>This week</span></span></div><ul class="plist">${inList.map(person).join('\n')}</ul>` : `<p class="quiet">Nobody was in the Office ${v.isToday ? 'yet today' : 'that day'}.</p>`}
${awayRow}
</section>
${everyone}
${meetings}
<p class="foot dl-foot"><a href="${base}/admin/activity.csv?day=${v.day}">Download spreadsheet</a></p>
<p class="foot"><a href="${base}/">Back to the office</a></p>`,
    { wide: true }
  )
}
