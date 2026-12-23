import { describe, expect, it } from 'bun:test'
import { createHmac } from 'node:crypto'
import { loadSfuConfig, sfuRoomOf, sfuToken } from '@/lib/sfu'

const SECRET = 'x'.repeat(40)

describe('sfu', () => {
  it('is off without the switch, a key or a long enough secret', () => {
    expect(loadSfuConfig({}).on).toBe(false)
    expect(loadSfuConfig({ OFFICE_SFU: '1', SFU_API_KEY: 'k', SFU_API_SECRET: 'short' }).on).toBe(
      false
    )
    expect(loadSfuConfig({ OFFICE_SFU: '0', SFU_API_KEY: 'k', SFU_API_SECRET: SECRET }).on).toBe(
      false
    )
    const c = loadSfuConfig({ OFFICE_SFU: '1', SFU_API_KEY: 'k', SFU_API_SECRET: SECRET })
    expect(c.on).toBe(true)
    expect(c.min).toBe(5)
  })

  it('signs a LiveKit token for one call', () => {
    const c = loadSfuConfig({ OFFICE_SFU: '1', SFU_API_KEY: 'k', SFU_API_SECRET: SECRET })
    const t = sfuToken(c, '7', 'Ana', 'townhall~all', 1_000_000_000)
    const [h, b, s] = t.split('.')
    expect(createHmac('sha256', SECRET).update(`${h}.${b}`).digest('base64url')).toBe(s)
    const body = JSON.parse(Buffer.from(b, 'base64url').toString())
    expect(body).toMatchObject({
      iss: 'k',
      sub: '7',
      name: 'Ana',
      video: { room: 'townhall~all', roomJoin: true },
    })
    expect(body.exp - body.nbf).toBe(6 * 3600 + 10)
  })

  it('reads the office room out of a call name', () => {
    expect(sfuRoomOf('townhall~all')).toBe('townhall')
    expect(sfuRoomOf('open~g12')).toBe('open')
    expect(sfuRoomOf('townhall')).toBe(null)
    expect(sfuRoomOf('a~b~c')).toBe(null)
  })
})
