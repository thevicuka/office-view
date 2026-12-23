// Phones sit at their desk: a phone opens seated in its own chair, exactly on the chair's spot,
// stays seated through drops and the laptop-to-phone handoff, and stands up only when it goes somewhere.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { createAccounts, type Accounts } from '@/lib/accounts'
import { accountOid, createOffice } from '@/lib/office'
import type { Account, OfficeMap, ServerMessage } from '@/types'

const map = JSON.parse(readFileSync(join(import.meta.dir, '../../map.json'), 'utf8')) as OfficeMap

let accounts: Accounts
beforeAll(() => {
  accounts = createAccounts(mkdtempSync(join(tmpdir(), 'resume-seat-acc-')))
})
afterAll(() => accounts.close())

class FakeSocket extends EventEmitter {
  readyState = 1
  got: ServerMessage[] = []
  send(s: string) {
    this.got.push(JSON.parse(s))
  }
  close(code?: number) {
    if (this.readyState === 3) return
    this.readyState = 3
    this.emit('close', code)
  }
}
let n = 0
const newAccount = () => accounts.seed(`r${++n}_${Date.now()}`, `Resumer${n}`, 'member')
const clock = Date.now()
const office = (dir: string) =>
  createOffice(
    map,
    { port: 0, dataDir: dir, basePath: '', testMode: false },
    accounts,
    new Map(),
    undefined,
    { now: () => clock }
  )
type Office = ReturnType<typeof office>
const connect = (o: Office, acct: Account, extra: Record<string, unknown> = {}) => {
  const ws = new FakeSocket()
  o.onConnection(ws as unknown as WebSocket, acct)
  ws.emit('message', JSON.stringify({ t: 'join', token: 'x', ...extra }))
  const w = ws.got.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>
  return { ws, w }
}

// ---- phones sit at their desk -------------------------------------------------------------------
type Obj = {
  t: string
  id?: string
  x: number
  y: number
  px?: number
  py?: number
  dir?: string
  seat?: number[]
}
const objs = map.objects as unknown as Obj[]
const face = (o: Obj) => (o.dir ?? 'd') as 'd'
const deskS2 = objs.find(o => o.t === 'desk' && o.id === 's2')!
const chairS2 = objs.find(
  o => o.t === 'chair' && o.x === deskS2.seat![0] && o.y === deskS2.seat![1]
)!
/** A data folder where `acct` owns desk s2 and was last seen standing just behind its chair (the bug in a reported screenshot). */
const standingBehindDesk = (acct: Account) => {
  const dir = mkdtempSync(join(tmpdir(), 'resume-seat-'))
  writeFileSync(
    join(dir, 'claims.json'),
    JSON.stringify({ s2: { name: acct.name, owner: accountOid(acct) } })
  )
  writeFileSync(
    join(dir, 'positions.json'),
    JSON.stringify({
      [`acct:${acct.username}`]: {
        x: chairS2.px! + 3,
        y: chairS2.py! - 26,
        sit: '',
        at: Date.now() - 3600e3,
        presence: 'available',
        status: '',
      },
    })
  )
  return dir
}
const self = (w: Extract<ServerMessage, { t: 'welcome' }>) => w.players.find(p => p.id === w.id)!

test('a phone opens seated in its own desk chair, exactly on the chair, not where it last stood', () => {
  const a = newAccount()
  const o = office(standingBehindDesk(a))
  const P = connect(o, a, { phone: true })
  const me = self(P.w)
  expect([me.x, me.y, me.sit, me.desk]).toEqual([chairS2.px, chairS2.py, face(chairS2), true])
})

test('a laptop that stood up and closed hands over to the phone seated at the desk', () => {
  const a = newAccount()
  const o = office(standingBehindDesk(a))
  const L = connect(o, a)
  L.ws.emit('message', JSON.stringify({ t: 'move', x: self(L.w).x + 20, y: self(L.w).y + 30 })) // stood up and walked a step
  const P = connect(o, a, { phone: true }) // the phone opens alongside (companion)
  L.ws.close() // the laptop closes: the phone is the person now
  const seated = P.ws.got.filter(m => m.t === 'seated').at(-1) as Extract<
    ServerMessage,
    { t: 'seated' }
  >
  expect([seated.x, seated.y, seated.sit]).toEqual([chairS2.px!, chairS2.py!, face(chairS2) as 'd'])
})

test('a phone that drops and resumes stays seated where it was', () => {
  const a = newAccount()
  const o = office(standingBehindDesk(a))
  const P = connect(o, a, { phone: true })
  P.ws.close(1006)
  const back = connect(o, a, { phone: true, resume: P.w.id })
  expect(back.w.resumed).toBe(true)
  const me = self(back.w)
  expect([me.x, me.y, me.sit]).toEqual([chairS2.px, chairS2.py, face(chairS2)])
})
