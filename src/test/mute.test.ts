// Muting someone in a call: only moderators (MODERATORS) can, the server refuses
// everyone else, nobody else can mute a moderator, and the muted person is told and can unmute.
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
const T = map.tile
const at = (tx: number, ty: number) => ({ x: tx * T + T / 2, y: ty * T + T / 2 })
const CONF = at(45, 12)
const CONF_B = at(43, 12)
const CONF_C = at(44, 12)
const MEET1 = at(50, 12)

let accounts: Accounts
beforeAll(() => {
  accounts = createAccounts(mkdtempSync(join(tmpdir(), 'mute-acc-')))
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
const LEADS = new Set<string>()
const member = (name: string, role: 'admin' | 'member' = 'member') =>
  accounts.seed(`m${++n}_${Date.now()}`, name, role)
const lead = (name: string) => {
  const a = member(name)
  LEADS.add(String(a.username).toLowerCase())
  return a
}
const office = () =>
  createOffice(
    map,
    {
      port: 0,
      dataDir: mkdtempSync(join(tmpdir(), 'mute-')),
      basePath: '',
      testMode: false,
      recorders: LEADS,
    },
    accounts
  )
type Office = ReturnType<typeof createOffice>
const connect = (o: Office, acct: Account) => {
  const ws = new FakeSocket()
  o.onConnection(ws as unknown as WebSocket, acct)
  const say = (m: object) => ws.emit('message', JSON.stringify(m))
  say({ t: 'join', token: 'x' })
  const welcome = ws.got.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>
  const self = welcome.players.find(p => p.id === welcome.id) as PublicPlayer
  const of = <K extends ServerMessage['t']>(t: K) =>
    ws.got.filter(m => m.t === t) as Extract<ServerMessage, { t: K }>[]
  return {
    ws,
    say,
    self,
    id: welcome.id,
    welcome,
    of,
    where: undefined as { x: number; y: number } | undefined,
  }
}
type Conn = ReturnType<typeof connect>
let clock = 0
const walkTo = (c: Conn, to: { x: number; y: number }) => {
  let { x, y } = c.where ?? c.self
  const realNow = Date.now
  let fake = Math.max(realNow(), clock)
  let first = true
  Date.now = () => fake
  try {
    while (Math.hypot(to.x - x, to.y - y) > 1) {
      fake += 1000
      const d = Math.hypot(to.x - x, to.y - y)
      const k = Math.min(1, (first ? 60 : 500) / d)
      first = false
      x += (to.x - x) * k
      y += (to.y - y) * k
      c.say({ t: 'move', x, y })
    }
  } finally {
    Date.now = realNow
    clock = fake
  }
  c.where = { x, y }
}
/** The mic state everyone sees for `who`, from the last profile broadcast `seer` received. */
const micOf = (seer: Conn, who: Conn) =>
  seer
    .of('profile')
    .filter(m => m.player.id === who.id)
    .at(-1)?.player.mic
const notices = (c: Conn) => c.of('notice').map(m => m.text)

test('a moderator mutes someone in the call: mic off for everyone, the person is told and can unmute', () => {
  const o = office()
  const vera = connect(o, lead('Vera'))
  const ben = connect(o, member('Ben'))
  expect(vera.welcome.mute).toBe(true) // his page shows the Mute action
  expect(ben.welcome.mute).toBe(false)
  walkTo(vera, CONF)
  walkTo(ben, CONF_B)
  ben.say({ t: 'profile', mic: true })
  expect(micOf(vera, ben)).toBe(true)

  vera.say({ t: 'mute', id: ben.id })
  expect(micOf(vera, ben)).toBe(false)
  expect(micOf(ben, ben)).toBe(false)
  expect(ben.of('muted')).toEqual([{ t: 'muted', by: 'Vera' }])
  expect(notices(vera).at(-1)).toBe('You muted Ben')

  ben.say({ t: 'profile', mic: true }) // like Zoom: they can turn it back on to speak
  expect(micOf(vera, ben)).toBe(true)
})

test('anyone else is refused by the server, admins included', () => {
  const o = office()
  const ben = connect(o, member('Ben'))
  const ada = connect(o, member('Ada', 'admin'))
  const cara = connect(o, member('Cara'))
  for (const c of [ben, ada, cara]) walkTo(c, c === ben ? CONF : c === ada ? CONF_B : CONF_C)
  cara.say({ t: 'profile', mic: true })
  const before = cara.ws.got.length

  ben.say({ t: 'mute', id: cara.id })
  ada.say({ t: 'mute', id: cara.id })
  expect(notices(ben).at(-1)).toBe('Only moderators can mute people')
  expect(notices(ada).at(-1)).toBe('Only moderators can mute people')
  expect(cara.of('muted')).toHaveLength(0)
  expect(cara.ws.got.length).toBe(before) // nothing at all reached Cara
  expect(micOf(ben, cara)).toBe(true)
})

test('nobody else can mute a moderator, but they can mute each other', () => {
  const o = office()
  const vera = connect(o, lead('Vera'))
  const eli = connect(o, lead('Eli'))
  const ben = connect(o, member('Ben'))
  walkTo(vera, CONF)
  walkTo(eli, CONF_B)
  walkTo(ben, CONF_C)
  vera.say({ t: 'profile', mic: true })
  eli.say({ t: 'profile', mic: true })

  ben.say({ t: 'mute', id: vera.id })
  expect(vera.of('muted')).toHaveLength(0)
  expect(micOf(ben, vera)).toBe(true)

  eli.say({ t: 'mute', id: vera.id })
  expect(vera.of('muted')).toEqual([{ t: 'muted', by: 'Eli' }])
  vera.say({ t: 'mute', id: eli.id })
  expect(eli.of('muted')).toEqual([{ t: 'muted', by: 'Vera' }])
})

test('only people in your own call, not yourself, not someone who is not there', () => {
  const o = office()
  const vera = connect(o, lead('Vera'))
  const ben = connect(o, member('Ben'))
  walkTo(vera, CONF)
  walkTo(ben, MEET1)
  ben.say({ t: 'profile', mic: true })

  vera.say({ t: 'mute', id: ben.id })
  expect(notices(vera).at(-1)).toBe('Ben is not in your call')
  expect(ben.of('muted')).toHaveLength(0)
  vera.say({ t: 'mute', id: vera.id })
  vera.say({ t: 'mute', id: 99999 })
  vera.say({ t: 'mute', id: 'x' })
  expect(notices(vera).slice(-3)).toEqual(Array(3).fill('That person is not here'))
})
