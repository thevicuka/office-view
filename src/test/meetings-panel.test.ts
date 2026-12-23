// The Meetings panel (public/meetings.js) only lists what is on or still to come: an ended meeting is hidden (its
// record stays on the server), but one that runs past its end time with its people still in the room stays Live.
// The browser script is loaded into a vm with a few stubs; no DOM, no network.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'
import type { Meeting } from '@/types'

const src = readFileSync(join(import.meta.dir, '../../public/meetings.js'), 'utf8')
const NOW = new Date(2026, 11, 22, 14, 0).getTime()
const H = 3600e3
const ME = 'aaaaaaaaaa'
const OTHER = 'bbbbbbbbbb'

type Api = Record<string, unknown>
type Hook = { shown(m: Meeting, t: number): boolean; isLive(m: Meeting, t: number): boolean }

const meeting = (
  id: string,
  startAt: number,
  endAt: number,
  extra: Partial<Meeting> = {}
): Meeting =>
  ({
    id,
    title: `Meeting ${id}`,
    agenda: '',
    room: 'meet1',
    startAt,
    endAt,
    organizer: ME,
    attendees: { [OTHER]: 'accepted' },
    names: { [ME]: 'Me', [OTHER]: 'Other' },
    createdAt: startAt - H,
    cancelled: false,
    reminded: true,
    started: startAt <= NOW,
    ended: endAt <= NOW,
    ...extra,
  }) as Meeting

/** Loads the panel script with the clock stopped at NOW; `inRoom` is who stands in meet1. */
const load = (meetings: Meeting[], inRoom: string[], extra: Api = {}) => {
  let html = ''
  const pane = {
    set innerHTML(v: string) {
      html = v
    },
    get innerHTML() {
      return html
    },
    addEventListener() {},
  }
  const timers: { fn: () => void; ms: number }[] = []
  const stubs = {
    ICON: {} as Record<string, string>,
    AV: { portrait: () => '' },
    icon: () => '',
    document: { getElementById: (id: string) => (id === 'meetingsPane' ? pane : null) },
    setInterval: (fn: () => void, ms: number) => {
      timers.push({ fn, ms })
      return 0
    },
    Date: class extends Date {
      constructor(...a: unknown[]) {
        super(...((a.length ? a : [NOW]) as [number]))
      }
      static now() {
        return NOW
      }
    },
  }
  const ctx = vm.createContext(stubs)
  vm.runInContext(`${src}\nglobalThis.Meetings = Meetings`, ctx)
  const M = (ctx as { Meetings: Record<string, (...a: unknown[]) => unknown> }).Meetings
  const api: Api = {
    rooms: {
      meet1: { name: 'Genesis', accent: '#fc0' },
      meet2: { name: 'Sunrise', accent: '#0cf' },
    },
    store: { get: () => true, set() {} },
    myOid: () => ME,
    online: () => undefined,
    roomOids: (rid: string) => (rid === 'meet1' ? inRoom : []),
    panel: () => 'meetings',
    inRoom: () => false,
    refreshCard() {},
    toast() {},
    alertUser() {},
    me: () => null,
    ...extra,
  }
  M.init(api)
  M.onMsg({ t: 'meetings', meetings })
  M.renderPanel()
  return {
    M: M as unknown as Hook & Record<string, (...a: unknown[]) => unknown>,
    html: () => html,
    room: inRoom,
    /** Runs the script's timers once (what the browser does every 15 s). */
    tick: () => timers.forEach(t => t.fn()),
    timers,
  }
}

test('an ended meeting is gone from the panel; live, later today and later stay', () => {
  const live = meeting('live', NOW - H, NOW + H, { room: 'meet2' })
  const soon = meeting('soon', NOW + H, NOW + 2 * H)
  const tomorrow = meeting('tomor', NOW + 22 * H, NOW + 23 * H)
  const done = meeting('done', NOW - 3 * H, NOW - 2 * H)
  const doneFlag = meeting('flag', NOW - 3 * H, NOW - 2 * H, { ended: true })
  const { html } = load([done, doneFlag, live, soon, tomorrow], [])
  const out = html()
  expect(out).toContain('Meeting live')
  expect(out).toContain('Meeting soon')
  expect(out).toContain('Meeting tomor')
  expect(out).not.toContain('Meeting done')
  expect(out).not.toContain('Meeting flag')
  expect(out).not.toContain('Earlier today')
  expect(out).toContain('Upcoming today')
  expect(out).toContain('Later')
})

test('only ended meetings: the panel shows the empty note', () => {
  const { html } = load([meeting('done', NOW - 3 * H, NOW - 2 * H)], [])
  expect(html()).toContain('No meetings coming up')
  expect(html()).not.toContain('Meeting done')
})

test('over time with its people still in the room: stays under Live, and drops when the room empties', () => {
  const over = meeting('over', NOW - 2 * H, NOW - 60e3, { ended: true })
  const busy = load([over], [OTHER])
  expect(busy.html()).toContain('Meeting over')
  expect(busy.html()).toContain('Live')
  expect(busy.html()).not.toContain('data-m="mjoin"') // the server only seats people into a meeting that is on
  expect(busy.M.shown(over, NOW)).toBe(true)
  expect(busy.M.isLive(over, NOW)).toBe(false)
  const empty = load([over], [])
  expect(empty.html()).not.toContain('Meeting over')
  expect(empty.M.shown(over, NOW)).toBe(false)
})

test('overrun: strangers in the room do not count, a newer live meeting takes over, two hours is the cap', () => {
  const over = meeting('over', NOW - 2 * H, NOW - 60e3, { ended: true })
  expect(load([over], ['cccccccccc']).M.shown(over, NOW)).toBe(false)
  const next = meeting('next', NOW - 30e3, NOW + H, {
    organizer: OTHER,
    attendees: { [ME]: 'accepted' },
  })
  expect(load([over, next], [OTHER]).M.shown(over, NOW)).toBe(false)
  const old = meeting('old', NOW - 5 * H, NOW - 3 * H, { ended: true })
  expect(load([old], [OTHER]).M.shown(old, NOW)).toBe(false)
})

test('a meeting never started stays out of Live even with people in the room', () => {
  const never = meeting('never', NOW - 2 * H, NOW - H, { started: false })
  expect(load([never], [OTHER]).M.shown(never, NOW)).toBe(false)
})

test('the end event and the timer both re-render the open panel without a reload', () => {
  const room: string[] = []
  const live = meeting('run', NOW - H, NOW + H)
  const { M, html } = load([live], room)
  expect(html()).toContain('Meeting run')
  // the server ends it at its end time, nobody is left in the room
  M.onMsg({ t: 'meeting', phase: 'end', meeting: { ...live, ended: true, endAt: NOW - 1000 } })
  expect(html()).not.toContain('Meeting run')
  // timer: the same meeting over time with a person in the room shows, then the room empties
  const over = meeting('over', NOW - 2 * H, NOW - 60e3, { ended: true })
  const t2 = load([over], [OTHER])
  expect(t2.html()).toContain('Meeting over')
  t2.room.length = 0
  t2.tick()
  expect(t2.html()).not.toContain('Meeting over')
  expect(t2.timers.every(t => t.ms <= 30000)).toBe(true)
})

test('the second a meeting is due but the server has not started it yet it is listed once, as Live', () => {
  const due = meeting('due', NOW - 500, NOW + H, { started: false, ended: false })
  const { html, M } = load([due], [])
  expect(M.shown(due, NOW)).toBe(true)
  expect(html().match(/Meeting due/g)).toHaveLength(1)
  expect(html()).toContain('>Live<')
  expect(html()).not.toContain('Upcoming today')
})

test('Delete meeting shows for the creator and for an Office owner, never for a guest; Add to calendar for people going', () => {
  const mine = meeting('mine', NOW + H, NOW + 2 * H)
  const theirs = meeting('their', NOW + 3 * H, NOW + 4 * H, {
    organizer: OTHER,
    attendees: { [ME]: 'invited' },
  })
  const del = (out: string, id: string) =>
    new RegExp(`data-m="mcancel" data-mid="${id}">Delete meeting`).test(out)
  const guest = load([mine, theirs], []).html()
  expect(del(guest, 'mine')).toBe(true)
  expect(del(guest, 'their')).toBe(false)
  expect(guest).not.toContain('Cancel meeting')
  expect(guest).toContain('data-m="mcal" data-mid="mine">Add to calendar')
  expect(guest).toContain('data-m="mcal" data-mid="their">Add to calendar')
  const owner = load([mine, theirs], [], { isOwner: () => true }).html()
  expect(del(owner, 'their')).toBe(true)
  expect(owner.match(/<button[^>]*title=/g) ?? []).toEqual([]) // no tooltips on buttons
})
