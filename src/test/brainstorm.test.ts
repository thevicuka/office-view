// The Brainstorm room is for moderators only (the MODERATORS list): the server stops
// everyone else at the door with a short note, and lets moderators walk in.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccounts, type Accounts } from '@/lib/accounts'
import { createOffice } from '@/lib/office'
import type { Account, OfficeMap, PublicPlayer, ServerMessage } from '@/types'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap

let accounts: Accounts
beforeAll(() => {
  accounts = createAccounts(mkdtempSync(join(tmpdir(), 'brainstorm-acc-')))
})
afterAll(() => accounts.close())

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
let n = 0
const MODERATORS_ = new Set<string>()
const member = (name: string) => accounts.seed(`b${++n}_${Date.now()}`, name, 'member')
const moderator = (name: string) => {
  const a = member(name)
  MODERATORS_.add(String(a.username).toLowerCase())
  return a
}
const office = (dataDir = mkdtempSync(join(tmpdir(), 'brainstorm-'))) => ({
  dataDir,
  o: createOffice(
    map,
    { port: 0, dataDir, basePath: '', testMode: false, recorders: MODERATORS_ },
    accounts
  ),
})
type Office = ReturnType<typeof createOffice>
const connect = (o: Office, acct: Account) => {
  const ws = new FakeSocket()
  o.onConnection(ws as unknown as WebSocket, acct)
  const say = (m: object) => ws.emit('message', JSON.stringify(m))
  say({ t: 'join', token: 'x' })
  const welcome = ws.got.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>
  const of = <K extends ServerMessage['t']>(t: K) =>
    ws.got.filter(m => m.t === t) as Extract<ServerMessage, { t: K }>[]
  const self = () => welcome.players.find(p => p.id === welcome.id) as PublicPlayer
  return { ws, say, welcome, of, self }
}

const room = map.rooms.find(r => r.id === 'brainstorm')!
const [x0, , x1, y1] = room.px![0]
const DOOR = { x: (x0 + x1) / 2 + 66, y: y1 + 40 } // in the corridor doorway, below the room
const INSIDE = { x: DOOR.x, y: y1 - 50 }

/** Walks in short hops (moves are speed-checked), stopping at the first snap back. */
const at = new WeakMap<object, { x: number; y: number }>()
const walk = (c: ReturnType<typeof connect>, to: { x: number; y: number }) => {
  let { x, y } = at.get(c) ?? c.self()
  for (let i = 0; i < 200; i++) {
    const d = Math.hypot(to.x - x, to.y - y)
    if (d < 1) return true
    const k = Math.min(1, 40 / d)
    x += (to.x - x) * k
    y += (to.y - y) * k
    const before = c.of('snap').length
    c.say({ t: 'move', x, y })
    if (c.of('snap').length > before) return false
    at.set(c, { x, y })
  }
  return false
}

test('the map marks the Brainstorm room as moderators only', () => {
  expect(room.name).toBe('Brainstorm room')
  expect(room.moderators).toBe(true)
  expect(map.objects.some(o => o.t === 'desk' && o.id === 'f3')).toBe(false)
})

test('someone who is not a moderator is stopped at the door with a note', () => {
  const { o } = office()
  const sam = connect(o, member('Sam'))
  expect(walk(sam, { x: DOOR.x, y: sam.self().y })).toBe(true)
  expect(walk(sam, DOOR)).toBe(true) // the corridor and the doorway are fine
  expect(walk(sam, INSIDE)).toBe(false)
  expect(sam.of('notice').at(-1)?.text).toBe('The Brainstorm room is for moderators only')
})

test('moderators walk in', () => {
  const { o } = office()
  const alex = connect(o, moderator('Alex'))
  expect(walk(alex, { x: DOOR.x, y: alex.self().y })).toBe(true)
  expect(walk(alex, DOOR)).toBe(true)
  expect(walk(alex, INSIDE)).toBe(true)
  expect(alex.of('snap')).toHaveLength(0)
  expect(alex.of('notice')).toHaveLength(0)
  expect(walk(alex, { x: INSIDE.x - 60, y: INSIDE.y - 40 })).toBe(true) // and move around inside
})
