// Room chat lasts for the meeting only: it stays while anyone is in the room, clears (with its files)
// once the room has been empty for the grace time, survives a quick step out, and survives a restart
// for the people put back in the room.
import { afterAll, beforeEach, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccounts, type Accounts } from '@/lib/accounts'
import { CHAT_GRACE_MS, createOffice } from '@/lib/office'
import type { Account, OfficeMap, ServerMessage } from '@/types'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap
const GRACE = 120_000
const clock = { t: Date.UTC(2026, 11, 22, 14, 0) }
let accounts: Accounts
let dataDir: string
let office: ReturnType<typeof createOffice>
let n = 0
const offices: ReturnType<typeof createOffice>[] = []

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
type History = Extract<ServerMessage, { t: 'history' }>

const open = () => {
  const o = createOffice(
    map,
    { port: 0, dataDir, basePath: '', testMode: false },
    accounts,
    new Map(),
    undefined,
    { now: () => clock.t, chatGraceMs: GRACE }
  )
  offices.push(o)
  return o
}
const connect = (acct?: Account) => {
  const a = acct ?? accounts.seed(`cc${++n}_${Date.now()}`, `Clear${n}`, 'member')
  const ws = new FakeSocket()
  office.onConnection(ws as unknown as WebSocket, a)
  const say = (m: object) => ws.emit('message', JSON.stringify(m))
  say({ t: 'join', token: 'x', phone: true })
  const welcome = ws.got.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>
  const history = () => {
    ws.got = ws.got.filter(m => m.t !== 'history')
    say({ t: 'chathist' })
    return ws.got.find(m => m.t === 'history') as History
  }
  return { acct: a, ws, say, history, oid: welcome.players.find(p => p.id === welcome.id)!.oid }
}
type Person = ReturnType<typeof connect>

/** a and b in meet1 for a live meeting. */
const meeting = () => {
  const a = connect()
  const b = connect()
  a.say({
    t: 'mcreate',
    title: 'Sync',
    agenda: '',
    room: 'meet1',
    startAt: clock.t + 10 * 60e3,
    duration: 60,
    invitees: [b.oid],
  })
  clock.t += 10 * 60e3 + 1000
  office.tickMeetings()
  a.say({ t: 'phonego', room: 'meet1' })
  b.say({ t: 'phonego', room: 'meet1' })
  return { a, b }
}
const wait = (ms: number) => {
  clock.t += ms
  office.tickChat()
}
const texts = (p: Person) => p.history().msgs.map(m => m.text)
/** Puts a posted file in meet1 the way an upload does. */
const shareFile = (p: Person) => {
  const id = office.chatFiles.newId()
  writeFileSync(office.chatFiles.pathOf(id), 'notes')
  office.chatFiles.add({
    id,
    name: 'notes.txt',
    mime: 'text/plain; charset=utf-8',
    size: 5,
    by: p.oid,
    room: 'meet1',
    at: clock.t,
    posted: false,
    members: [],
  })
  p.say({ t: 'chat', text: 'file', files: [id] })
  return id
}

beforeEach(() => {
  accounts = createAccounts(mkdtempSync(join(tmpdir(), 'chatclr-acct-')))
  dataDir = mkdtempSync(join(tmpdir(), 'chatclr-'))
  office = open()
})
afterAll(() => offices.forEach(o => o.flush()))

test('the grace time defaults to two minutes', () => {
  expect(CHAT_GRACE_MS).toBe(2 * 60 * 1000)
})

test('chat stays while someone is still in the room, and a late joiner sees it', () => {
  const { a, b } = meeting()
  a.say({ t: 'chat', text: 'hello' })
  a.ws.close()
  office.tickChat()
  wait(GRACE * 3)
  expect(texts(b)).toEqual(['hello'])
  const late = connect()
  late.say({ t: 'phonego', room: 'meet1' })
  expect(texts(late)).toEqual(['hello'])
})

test('chat clears once the last person leaves and the grace time passes', () => {
  const { a, b } = meeting()
  a.say({ t: 'chat', text: 'secret plan' })
  a.ws.close()
  b.ws.close()
  wait(0) // the room is seen empty
  wait(GRACE - 1000)
  office.flush()
  expect(JSON.parse(readFileSync(join(dataDir, 'chat.json'), 'utf8')).meet1).toHaveLength(1)
  wait(1000)
  office.flush()
  expect(JSON.parse(readFileSync(join(dataDir, 'chat.json'), 'utf8')).meet1).toBeUndefined()
  const back = connect(a.acct)
  back.say({ t: 'phonego', room: 'meet1' })
  expect(texts(back)).toEqual([])
})

test('coming back inside the grace time keeps the chat', () => {
  const { a, b } = meeting()
  a.say({ t: 'chat', text: 'keep me' })
  b.ws.close()
  a.say({ t: 'phonego', room: 'hall' }) // stepped out
  wait(0)
  wait(GRACE - 5000)
  a.say({ t: 'phonego', room: 'meet1' }) // and back
  wait(0)
  wait(GRACE * 2)
  expect(texts(a)).toEqual(['keep me'])
})

test('files shared in the room are deleted with its chat', () => {
  const { a, b } = meeting()
  const id = shareFile(a)
  expect(office.chatFiles.get(id)?.posted).toBe(true)
  a.ws.close()
  b.ws.close()
  wait(0)
  wait(GRACE)
  expect(office.chatFiles.get(id)).toBeUndefined()
  expect(existsSync(office.chatFiles.pathOf(id))).toBe(false)
})

test('a restart keeps the chat for the people put back in the room', () => {
  const { a, b } = meeting()
  a.say({ t: 'chat', text: 'before deploy' })
  office.flush()
  // the old server stops: nobody is connected to the new one yet
  office = open()
  office.tickChat()
  wait(GRACE / 2)
  const back = connect(a.acct) // put back in meet1 from the saved positions
  expect(texts(back)).toEqual(['before deploy'])
  wait(GRACE * 2)
  expect(texts(back)).toEqual(['before deploy'])
  void b
})

test('after a restart, a room nobody comes back to clears after the grace time', () => {
  const { a } = meeting()
  a.say({ t: 'chat', text: 'old QA notes' })
  office.flush()
  office = open()
  office.tickChat()
  wait(GRACE)
  office.flush()
  expect(JSON.parse(readFileSync(join(dataDir, 'chat.json'), 'utf8')).meet1).toBeUndefined()
})

test('walking in: the step through the door, then chathist, gets the room history', () => {
  // a desktop walker: no phone, steps of at most 70 px
  const wa = accounts.seed(`cc${++n}_${Date.now()}`, `Walker${n}`, 'member')
  const ws = new FakeSocket()
  office.onConnection(ws as unknown as WebSocket, wa)
  const say = (m: object) => ws.emit('message', JSON.stringify(m))
  say({ t: 'join', token: 'x' })
  const welcome = ws.got.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>
  const me = welcome.players.find(p => p.id === welcome.id)!
  const a = connect()
  a.say({
    t: 'mcreate',
    title: 'Sync',
    agenda: '',
    room: 'meet1',
    startAt: clock.t + 10 * 60e3,
    duration: 60,
    invitees: [me.oid],
  })
  clock.t += 10 * 60e3 + 1000
  office.tickMeetings()
  a.say({ t: 'phonego', room: 'meet1' })
  a.say({ t: 'chat', text: 'in the room' })
  expect(texts(a)).toEqual(['in the room'])
  let x = me.x
  let y = me.y
  const walk = (tx: number, ty: number) => {
    while (Math.hypot(tx - x, ty - y) > 0.5) {
      const d = Math.hypot(tx - x, ty - y)
      const s = Math.min(70, d)
      x += ((tx - x) / d) * s
      y += ((ty - y) / d) * s
      say({ t: 'move', x, y })
    }
  }
  const hist = () => {
    ws.got = []
    say({ t: 'chathist' })
    return ws.got.find(m => m.t === 'history') as History
  }
  walk(1632, 560) // corridor below meet1's door
  walk(1632, 470) // in the doorway (still the hall)
  // the page crosses into the room and asks for history before its throttled move goes out: the bug
  expect(hist().room).toBe('hall')
  // the fix: the page sends its current position first, then asks
  x = 1632
  y = 410
  ws.got = []
  say({ t: 'move', x, y })
  expect(ws.got.some(m => m.t === 'snap')).toBe(false) // accepted, no jump back
  const h = hist()
  expect(h.room).toBe('meet1')
  expect(h.msgs.map(m => m.text)).toEqual(['in the room'])
  // the same spot again (enterRoom's extra move while standing still) is accepted too
  ws.got = []
  say({ t: 'move', x, y })
  expect(ws.got.some(m => m.t === 'snap')).toBe(false)
})
