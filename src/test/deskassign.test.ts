// Desks belong to whoever moderators (the MODERATORS list) assign them to. Nobody else
// can claim, unclaim or reassign a desk, and the server refuses it. Moderators also pick a monitor colour.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccounts, type Accounts } from '@/lib/accounts'
import { cleanDeskStyle, createOffice } from '@/lib/office'
import type { Account, OfficeMap, PublicPlayer, ServerMessage } from '@/types'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap

let accounts: Accounts
beforeAll(() => {
  accounts = createAccounts(mkdtempSync(join(tmpdir(), 'assign-acc-')))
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
const member = (name: string) => accounts.seed(`a${++n}_${Date.now()}`, name, 'member')
const moderator = (name: string) => {
  const a = member(name)
  MODERATORS_.add(String(a.username).toLowerCase())
  return a
}
const office = (dataDir = mkdtempSync(join(tmpdir(), 'assign-'))) => ({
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

const WHITE = { table: 'white', monitor: 'dual', monitorColor: 'white', decor: [] }

test('monitor colour: white, silver and space grey are kept, black is the default, others are dropped', () => {
  for (const c of ['white', 'silver', 'grey'])
    expect(cleanDeskStyle({ table: 'oak', monitor: 'single', monitorColor: c, decor: [] })).toEqual(
      {
        table: 'oak',
        monitor: 'single',
        monitorColor: c,
        decor: [],
      } as never
    )
  expect(
    cleanDeskStyle({ table: 'oak', monitor: 'single', monitorColor: 'black', decor: [] })
  ).toEqual({
    table: 'oak',
    monitor: 'single',
    decor: [],
  })
  expect(
    cleanDeskStyle({ table: 'oak', monitor: 'single', monitorColor: 'gold', decor: [] })
  ).toEqual({
    table: 'oak',
    monitor: 'single',
    decor: [],
  })
})

test('a moderator sets a white monitor: everyone sees it and it survives a restart', () => {
  const { o, dataDir } = office()
  const jo = moderator('Jo')
  const lead = connect(o, jo)
  const staff = connect(o, member('Ada'))
  lead.say({ t: 'deskstyle', desk: 'f2', style: WHITE })
  expect(staff.of('deskstyles').at(-1)?.styles).toEqual({ f2: WHITE } as never)
  o.flush()
  expect(connect(office(dataDir).o, member('Ola')).welcome.deskStyles).toEqual({
    f2: WHITE,
  } as never)
})

test('nobody but moderators claims, unclaims or assigns a desk', () => {
  const { o, dataDir } = office()
  const lead = connect(o, moderator('Alex'))
  const sam = connect(o, member('Sam'))
  sam.say({ t: 'claim', desk: 's4' })
  sam.say({ t: 'assign', desk: 's5', oid: sam.self().oid })
  expect(sam.of('claimdenied')).toHaveLength(2)
  expect(lead.of('claims')).toHaveLength(0)

  lead.say({ t: 'assign', desk: 's5', oid: sam.self().oid })
  expect(sam.of('claims').at(-1)?.claims).toEqual({ s5: { name: 'Sam', owner: sam.self().oid } })
  sam.say({ t: 'unclaim', desk: 's5' }) // an assigned desk stays assigned
  expect(sam.of('claimdenied')).toHaveLength(3)
  o.flush()
  expect(JSON.parse(readFileSync(join(dataDir, 'claims.json'), 'utf8'))).toEqual({
    s5: { name: 'Sam', owner: sam.self().oid },
  })
})

test('a moderator moves someone to another desk, frees a desk, and unknown people are ignored', () => {
  const { o } = office()
  const lead = connect(o, moderator('Jo'))
  const ada = connect(o, member('Ada'))
  lead.say({ t: 'assign', desk: 's1', oid: ada.self().oid })
  lead.say({ t: 'assign', desk: 's9', oid: ada.self().oid }) // one desk per person: s1 is free again
  expect(ada.of('claims').at(-1)?.claims).toEqual({ s9: { name: 'Ada', owner: ada.self().oid } })
  lead.say({ t: 'assign', desk: 's2', oid: 'nobody00000' })
  lead.say({ t: 'assign', desk: 'nope', oid: ada.self().oid })
  expect(ada.of('claims')).toHaveLength(2)
  lead.say({ t: 'assign', desk: 's9', oid: null })
  expect(ada.of('claims').at(-1)?.claims).toEqual({})
})
