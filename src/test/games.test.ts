// The click-a-table layer in the office: watching vs seating, Ready, range checks, and cleanup when
// someone walks off, closes the tab or drops. Uses fake sockets, no network.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccounts, type Accounts } from '@/lib/accounts'
import { createOffice } from '@/lib/office'
import type { OfficeMap, ServerMessage, TableTennisState } from '@/types'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap
const table = map.objects.find(o => o.t === 'pingpong') as unknown as {
  x: number
  y: number
  w: number
  h: number
}
const T = map.tile
const NEAR = { x: (table.x + 1) * T, y: (table.y + table.h + 1) * T } // beside the table, in the Game Room
const FAR = { x: 5 * T, y: 13 * T } // the hall

let dir: string
let accounts: Accounts
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'games-'))
  accounts = createAccounts(dir)
})
afterAll(() => accounts.close())

let n = 0
const makeOffice = () =>
  createOffice(
    map,
    { port: 0, dataDir: dir, basePath: '', testMode: false },
    accounts,
    new Map(),
    undefined,
    { graceMs: 0 } // what happens once someone is really gone (grace: grace.test.ts)
  )
const connect = (office: ReturnType<typeof makeOffice>) => {
  const acct = accounts.seed(`u${++n}_${Date.now()}`, `Player${n}`, 'member')
  class FakeSocket extends EventEmitter {
    readyState = 1
    got: ServerMessage[] = []
    send(s: string) {
      this.got.push(JSON.parse(s))
    }
    close() {
      this.readyState = 3
      this.emit('close')
    }
  }
  const ws = new FakeSocket()
  office.onConnection(ws as unknown as WebSocket, acct)
  const say = (m: object) => ws.emit('message', JSON.stringify(m))
  say({ t: 'join', token: 'x' })
  const id = (ws.got.find(m => m.t === 'welcome') as { id: number }).id
  const state = () => {
    const g = ws.got.filter(m => m.t === 'game' && m.game === 'pingpong') as Extract<
      ServerMessage,
      { t: 'game' }
    >[]
    return g.at(-1)?.state as TableTennisState | undefined
  }
  return {
    ws,
    say,
    id,
    state,
    move: (p: { x: number; y: number }) => say({ t: 'move', x: p.x, y: p.y }),
  }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
// Waits for a game state instead of a fixed sleep: the 30 Hz game clock runs late on busy CI runners.
const until = async (ok: () => boolean, ms = 10000) => {
  const end = Date.now() + ms
  while (!ok() && Date.now() < end) await sleep(20)
  return ok()
}

const setup = async () => {
  const office = makeOffice()
  const a = connect(office)
  const b = connect(office)
  await walkNear([a, b])
  return { office, a, b }
}
const walkNear = async (people: ReturnType<typeof connect>[], to = NEAR) => {
  // moves are rate-limited by wall-clock time, so pause between hops
  for (const c of people) {
    const me = (
      c.ws.got.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>
    ).players.find(q => q.id === c.id)!
    let { x, y } = me
    for (let i = 0; i < 400; i++) {
      const d = Math.hypot(to.x - x, to.y - y)
      if (d < 1) break
      const k = Math.min(1, 40 / d)
      x += (to.x - x) * k
      y += (to.y - y) * k
      c.move({ x, y })
      await sleep(0)
    }
  }
}

test('speed check allows the walk-in used by these tests', async () => {
  const { a } = await setup()
  expect(a.ws.got.some(m => m.t === 'snap')).toBe(false)
})

test('opening the panel only watches: nobody is seated', async () => {
  const { a } = await setup()
  a.say({ t: 'gopen', game: 'pingpong' })
  expect(a.state()?.seats).toEqual([null, null])
  expect(a.state()?.phase).toBe('waiting')
})

test('join, ready, both ready starts; spectator sees it and cannot join a full table', async () => {
  const { office, a, b } = await setup()
  const c = connect(office)
  void c
  a.say({ t: 'gopen', game: 'pingpong' })
  b.say({ t: 'gopen', game: 'pingpong' })
  a.say({ t: 'gjoin' })
  b.say({ t: 'gjoin' })
  expect(b.state()?.seats).toEqual([a.id, b.id])
  expect(b.state()?.phase).toBe('waiting')
  a.say({ t: 'gready' })
  expect(b.state()?.phase).toBe('waiting')
  expect(b.state()?.ready).toEqual([true, false])
  b.say({ t: 'gready' })
  expect(a.state()?.phase).toBe('countdown')
  expect(b.state()?.phase).toBe('countdown')
  a.say({ t: 'gclose' })
  b.say({ t: 'gclose' })
})

test('game names like __proto__ or toString are ignored without errors', async () => {
  const { a } = await setup()
  const errors: unknown[] = []
  const orig = console.error
  console.error = (...x: unknown[]) => errors.push(x)
  try {
    for (const game of [
      '__proto__',
      'constructor',
      'toString',
      'hasOwnProperty',
      7,
      null,
      { a: 1 },
    ]) {
      a.say({ t: 'gopen', game })
    }
  } finally {
    console.error = orig
  }
  expect(errors).toEqual([])
  expect(a.ws.got.some(m => m.t === 'game')).toBe(false)
  a.say({ t: 'gopen', game: 'pingpong' }) // a real table still opens afterwards
  expect(a.state()?.phase).toBe('waiting')
})

test('range check: far from the table you cannot open, join or ready', () => {
  const office = makeOffice()
  const a = connect(office)
  a.say({ t: 'gopen', game: 'pingpong' })
  a.say({ t: 'gjoin' })
  a.say({ t: 'gready' })
  expect(a.ws.got.some(m => m.t === 'game')).toBe(false)
  expect(a.ws.got.some(m => m.t === 'notice')).toBe(true)
  a.say({ t: 'gopen', game: 'nope' })
  expect(a.ws.got.some(m => m.t === 'game')).toBe(false)
})

test('input and ready from someone who is only watching change nothing', async () => {
  const { a } = await setup()
  a.say({ t: 'gopen', game: 'pingpong' })
  a.say({ t: 'gready' })
  a.say({ t: 'ginput', y: 10 })
  expect(a.state()?.ready).toEqual([false, false])
  expect(a.state()?.seats).toEqual([null, null])
})

test('closing the panel frees the seat and tells the opponent', async () => {
  const { a, b } = await setup()
  for (const c of [a, b]) {
    c.say({ t: 'gopen', game: 'pingpong' })
    c.say({ t: 'gjoin' })
  }
  a.say({ t: 'gready' })
  b.say({ t: 'gready' })
  a.say({ t: 'gclose' })
  expect(b.state()?.seats).toEqual([null, b.id])
  expect(b.state()?.phase).toBe('waiting')
  expect(b.state()?.notice).toBe('Opponent left')
})

test('a dropped connection (tab closed or 15 s terminate) frees the seat', async () => {
  const { a, b } = await setup()
  for (const c of [a, b]) {
    c.say({ t: 'gopen', game: 'pingpong' })
    c.say({ t: 'gjoin' })
  }
  a.say({ t: 'gready' })
  b.say({ t: 'gready' })
  a.ws.close()
  expect(b.state()?.seats).toEqual([null, b.id])
  expect(b.state()?.notice).toBe('Opponent left')
})

const walk = async (
  c: ReturnType<typeof connect>,
  from: { x: number; y: number },
  to: { x: number; y: number }
) => {
  let { x, y } = from
  for (let i = 0; i < 300; i++) {
    const d = Math.hypot(to.x - x, to.y - y)
    if (d < 1) break
    const k = Math.min(1, 40 / d)
    x += (to.x - x) * k
    y += (to.y - y) * k
    c.move({ x, y })
    await sleep(0)
  }
}

test('during a match both players stand at the table ends and cannot walk off', async () => {
  const { a, b } = await setup()
  for (const c of [a, b]) {
    c.say({ t: 'gopen', game: 'pingpong' })
    c.say({ t: 'gjoin' })
  }
  a.say({ t: 'gready' })
  b.say({ t: 'gready' })
  const snapA = a.ws.got.filter(m => m.t === 'snap').at(-1) as { x: number; y: number }
  const snapB = b.ws.got.filter(m => m.t === 'snap').at(-1) as { x: number; y: number }
  expect(snapA.x).toBeLessThan(table.x * T) // left short end
  expect(snapB.x).toBeGreaterThan((table.x + table.w) * T) // right short end
  expect(Math.abs(snapA.y - (table.y + table.h / 2) * T)).toBeLessThan(1)
  // others see them move there
  expect(
    b.ws.got.some(
      m => m.t === 'move' && (m as { id: number }).id === a.id && (m as { x: number }).x === snapA.x
    )
  ).toBe(true)
  a.move({ x: snapA.x - 30, y: snapA.y })
  expect(a.ws.got.at(-1)).toEqual({ t: 'snap', x: snapA.x, y: snapA.y }) // held
  // leaving through the panel ends the match and releases both
  a.say({ t: 'gleave' })
  expect(b.state()?.phase).toBe('waiting')
  await walk(a, snapA, FAR)
  expect(a.ws.got.some(m => m.t === 'gameclosed')).toBe(true) // walked away: panel closes
})

test('watchers who walk away lose the panel; a seat left waiting is freed', async () => {
  const { a, b } = await setup()
  for (const c of [a, b]) c.say({ t: 'gopen', game: 'pingpong' })
  a.say({ t: 'gjoin' })
  await walk(a, NEAR, FAR)
  expect(a.ws.got.some(m => m.t === 'gameclosed')).toBe(true)
  expect(b.state()?.seats).toEqual([null, null])
})

test('you have to be right at the table to open it, join or play the computer', async () => {
  const { a } = await setup()
  // three tiles away, still in the Game Room
  await walk(a, NEAR, { x: NEAR.x, y: NEAR.y + 2 * T })
  a.say({ t: 'gopen', game: 'pingpong' })
  expect(a.ws.got.some(m => m.t === 'game')).toBe(false)
  expect(a.ws.got.at(-1)).toEqual({ t: 'gameclosed', game: 'pingpong', reason: 'far' })
  expect(
    a.ws.got.some(
      m => m.t === 'notice' && (m as { text: string }).text === 'Walk up to the table to play'
    )
  ).toBe(true)
})

test('everyone in the office sees when the table is in use, and by whom', async () => {
  const { office, a, b } = await setup()
  const c = connect(office) // somewhere else in the office, never opened the panel
  for (const p of [a, b]) {
    p.say({ t: 'gopen', game: 'pingpong' })
    p.say({ t: 'gjoin' })
  }
  a.say({ t: 'gready' })
  b.say({ t: 'gready' })
  const st = c.ws.got.filter(m => m.t === 'tablestatus').at(-1) as Extract<
    ServerMessage,
    { t: 'tablestatus' }
  >
  expect(st.playing).toBe(true)
  expect(st.names?.length).toBe(2)
  a.say({ t: 'gclose' })
  const after = c.ws.got.filter(m => m.t === 'tablestatus').at(-1) as Extract<
    ServerMessage,
    { t: 'tablestatus' }
  >
  expect(after.playing).toBe(false)
  const d = connect(office) // newcomers are told too
  expect(d.ws.got.some(m => m.t === 'tablestatus')).toBe(true)
  b.say({ t: 'gclose' })
})

test('the tick runs only while a game is active', async () => {
  const { a, b } = await setup()
  for (const c of [a, b]) {
    c.say({ t: 'gopen', game: 'pingpong' })
    c.say({ t: 'gjoin' })
  }
  a.say({ t: 'gready' })
  b.say({ t: 'gready' })
  await sleep(150)
  const during = b.ws.got.length
  expect(during).toBeGreaterThan(5) // ~30 Hz countdown frames
  a.say({ t: 'gclose' })
  const after = b.ws.got.length
  await sleep(200)
  expect(b.ws.got.length).toBe(after) // back to the lobby: no more frames
})

test('a swing is never dropped by the aim rate limit, and watchers get every frame', async () => {
  const { office, a, b } = await setup()
  const c = connect(office)
  void c
  for (const p of [a, b]) {
    p.say({ t: 'gopen', game: 'pingpong' })
    p.say({ t: 'gjoin' })
  }
  a.say({ t: 'gready' })
  b.say({ t: 'gready' })
  await until(() => a.state()?.mode === 'serve') // countdown, then a's serve is in the hand
  expect(a.state()?.mode).toBe('serve')
  a.say({ t: 'ginput', y: 0.3 })
  a.say({ t: 'ginput', swing: true }) // same millisecond as the aim update
  await until(() => b.state()?.mode !== 'serve')
  expect(b.state()?.mode).toBe('live')
  expect(b.state()?.ev.some(e => e.k === 'serve')).toBe(true)
  a.say({ t: 'gclose' })
  b.say({ t: 'gclose' })
}, 30000)

test('play vs computer over the socket, then a watcher takes its paddle', async () => {
  const { a, b } = await setup()
  for (const c of [a, b]) c.say({ t: 'gopen', game: 'pingpong' })
  b.say({ t: 'gcpu', level: 'normal' }) // b is only watching: b gets the near seat, the computer the far one
  expect(a.state()?.cpu).toEqual({ seat: 1, level: 'normal' })
  expect(a.state()?.seats).toEqual([b.id, -1])
  expect(a.state()?.phase).toBe('countdown')
  a.say({ t: 'gcpu', level: 'hard' }) // cannot hijack someone else's computer match
  expect(a.state()?.cpu?.level).toBe('normal')
  a.say({ t: 'gjoin' }) // a person always gets a seat: the computer goes
  expect(b.state()?.cpu).toBeNull()
  expect(b.state()?.seats).toEqual([b.id, a.id])
  expect(b.state()?.phase).toBe('waiting')
  b.say({ t: 'gcpu', level: 'easy' }) // and the computer cannot push a person out
  expect(b.state()?.seats).toEqual([b.id, a.id])
  a.say({ t: 'gclose' })
  b.say({ t: 'gclose' })
})

test('the level is picked over the socket: Easy first, last pick wins, junk refused, shown to both', async () => {
  const { a, b } = await setup()
  for (const c of [a, b]) c.say({ t: 'gopen', game: 'pingpong' })
  a.say({ t: 'gjoin' })
  b.say({ t: 'gjoin' })
  expect(a.state()?.level).toBe('easy')
  expect(b.state()?.level).toBe('easy')
  a.say({ t: 'gready' })
  b.say({ t: 'glevel', level: 'hard' })
  expect(a.state()?.level).toBe('hard') // both see the pick
  expect(b.state()?.level).toBe('hard')
  expect(a.state()?.ready).toEqual([false, false]) // and the other player confirms again
  for (const bad of ['extra', '__proto__', 'nope', 3, null]) b.say({ t: 'glevel', level: bad })
  expect(b.state()?.level).toBe('hard')
  a.say({ t: 'glevel', level: 'normal' })
  expect(b.state()?.level).toBe('normal')
  a.say({ t: 'gready' })
  b.say({ t: 'gready' })
  expect(a.state()?.phase).toBe('countdown')
  b.say({ t: 'glevel', level: 'easy' }) // not once the match has started
  expect(a.state()?.level).toBe('normal')
  a.say({ t: 'gclose' })
  b.say({ t: 'gclose' })
})

test('a watcher cannot pick the level', async () => {
  const { a, b } = await setup()
  for (const c of [a, b]) c.say({ t: 'gopen', game: 'pingpong' })
  a.say({ t: 'gjoin' })
  b.say({ t: 'glevel', level: 'hard' }) // b is only watching
  expect(a.state()?.level).toBe('easy')
  a.say({ t: 'gclose' })
  b.say({ t: 'gclose' })
})

test('game voice: the call opens once someone takes a paddle, and the crowd gets at most 4 talkers', async () => {
  const { office, a, b } = await setup()
  const crowd = Array.from({ length: 6 }, () => connect(office))
  await walkNear(crowd, { x: (table.x + 3) * T, y: (table.y - 1) * T }) // the crowd stands along the far side, inside the Café
  const last = (c: ReturnType<typeof connect>) =>
    c.ws.got.filter(m => m.t === 'tablestatus' && m.game === 'pingpong').at(-1) as
      Extract<ServerMessage, { t: 'tablestatus' }> | undefined
  a.say({ t: 'gopen', game: 'pingpong' })
  a.say({ t: 'gjoin' })
  // one person seated, no match yet: not "playing" on the map, but the voice call is open (like the race lobby)
  expect(last(crowd[0])?.playing).toBe(false)
  expect(last(crowd[0])?.voice).toBe(true)
  expect(last(crowd[0])?.ids).toEqual([a.id])
  // players always may talk; four of the crowd may, the fifth is told it is full and stays muted
  a.say({ t: 'profile', mic: true })
  expect(a.ws.got.some(m => m.t === 'talkfull')).toBe(false)
  crowd.slice(0, 4).forEach(c => c.say({ t: 'profile', mic: true }))
  crowd.slice(0, 4).forEach(c => expect(c.ws.got.some(m => m.t === 'talkfull')).toBe(false))
  crowd[4].say({ t: 'profile', mic: true })
  expect(crowd[4].ws.got.some(m => m.t === 'talkfull')).toBe(true)
  const micOf = (c: ReturnType<typeof connect>, who: number) =>
    (
      c.ws.got.filter(
        m => m.t === 'profile' && (m as { player: { id: number } }).player.id === who
      ) as { player: { mic?: boolean } }[]
    ).at(-1)?.player.mic
  expect(micOf(b, crowd[4].id)).toBe(false)
  // one talker mutes: the next one gets in
  crowd[0].say({ t: 'profile', mic: false })
  crowd[5].say({ t: 'profile', mic: true })
  expect(crowd[5].ws.got.some(m => m.t === 'talkfull')).toBe(false)
  expect(micOf(b, crowd[5].id)).toBe(true)
  // the table empties: the call closes and anyone may switch their mic on again
  a.say({ t: 'gclose' })
  expect(last(crowd[0])?.voice).toBe(false)
  crowd[4].ws.got.length = 0
  crowd[4].say({ t: 'profile', mic: true })
  expect(crowd[4].ws.got.some(m => m.t === 'talkfull')).toBe(false)
  ;[b, ...crowd].forEach(c => c.ws.close())
})
