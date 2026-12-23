// Desk customizing (table, monitor, beanbags and other decor) is for moderators only: the
// MODERATORS list. The server refuses everyone else, saves what moderators do, and shows it to all.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccounts, type Accounts } from '@/lib/accounts'
import { cleanDeskStyle, createOffice } from '@/lib/office'
import type { Account, OfficeMap, PublicPlayer, ServerMessage } from '@/types'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap

let accounts: Accounts
beforeAll(() => {
  accounts = createAccounts(mkdtempSync(join(tmpdir(), 'desk-acc-')))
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
const member = (name: string) => accounts.seed(`d${++n}_${Date.now()}`, name, 'member')
const moderator = (name: string) => {
  const a = member(name)
  MODERATORS_.add(String(a.username).toLowerCase())
  return a
}
const office = (dataDir = mkdtempSync(join(tmpdir(), 'desk-'))) => ({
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

const STYLE = { table: 'oak', monitor: 'dual', decor: ['plant', 'lamp', 'beanbag'] }

test('a non-moderator is refused: nothing changes, nothing is saved or broadcast', () => {
  const { o, dataDir } = office()
  const lead = connect(o, moderator('Alex'))
  const staff = connect(o, member('Sam'))
  expect(lead.welcome.decor).toBe(true)
  expect(staff.welcome.decor).toBe(false)

  staff.say({ t: 'deskstyle', desk: 's3', style: STYLE })
  expect(staff.of('deskstyledenied')).toEqual([
    { t: 'deskstyledenied', desk: 's3', text: 'Only moderators can customize desks' },
  ])
  expect(staff.of('deskstyles')).toHaveLength(0)
  expect(lead.of('deskstyles')).toHaveLength(0)
  o.flush()
  const saved = join(dataDir, 'desk-styles.json')
  expect(existsSync(saved) ? JSON.parse(readFileSync(saved, 'utf8')) : {}).toEqual({})

  // A moderator's desk cannot be reset by someone else either.
  lead.say({ t: 'deskstyle', desk: 'f1', style: STYLE })
  staff.say({ t: 'deskstyle', desk: 'f1', style: null })
  expect(staff.of('deskstyledenied')).toHaveLength(2)
  expect(staff.of('deskstyles').at(-1)?.styles.f1).toEqual(STYLE as never)
})

test('a moderator dresses a desk: everyone sees it and it survives a restart', () => {
  const { o, dataDir } = office()
  const jo = moderator('Jo')
  const lead = connect(o, jo)
  const staff = connect(o, member('Ada'))
  lead.say({ t: 'deskstyle', desk: 's7', style: STYLE })
  expect(lead.of('deskstyledenied')).toHaveLength(0)
  expect(staff.of('deskstyles').at(-1)?.styles).toEqual({ s7: STYLE } as never)

  o.flush()
  const again = office(dataDir).o
  const later = connect(again, member('Ola'))
  expect(later.welcome.deskStyles).toEqual({ s7: STYLE } as never)

  // Reset puts the plan's look back.
  const lead2 = connect(again, jo)
  lead2.say({ t: 'deskstyle', desk: 's7', style: null })
  expect(later.of('deskstyles').at(-1)?.styles).toEqual({})
})

test('desk styles are checked: unknown desks, tables, monitors and decor are dropped', () => {
  expect(cleanDeskStyle({ table: 'gold', monitor: 'dual', decor: [] })).toBeNull()
  expect(cleanDeskStyle({ table: 'oak', monitor: 'crt', decor: [] })).toBeNull()
  expect(cleanDeskStyle('oak')).toBeNull()
  // At most four things on the desk top; floor decor is extra; repeats and unknown items go.
  expect(
    cleanDeskStyle({
      table: 'black',
      monitor: 'laptop',
      decor: ['mug', 'mug', 'plant', 'lamp', 'books', 'cactus', 'piano', 'beanbag', 'floorplant'],
    })
  ).toEqual({
    table: 'black',
    monitor: 'laptop',
    decor: ['plant', 'lamp', 'mug', 'books', 'beanbag', 'floorplant'],
  })

  const { o } = office()
  const lead = connect(o, moderator('Alex'))
  lead.say({ t: 'deskstyle', desk: 'nope', style: STYLE })
  lead.say({ t: 'deskstyle', desk: 's1', style: { table: 'gold' } })
  expect(lead.of('deskstyles')).toHaveLength(0)
})
