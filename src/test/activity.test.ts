import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createActivity, dayMinute, summarize } from '@/lib/activity'
import type { Meeting } from '@/types'

const T0 = Date.UTC(2026, 11, 22, 7, 0) // 08:00 in Paris
const meeting = (over: Partial<Meeting> = {}): Meeting => ({
  id: 'm1',
  title: 'Standup',
  agenda: '',
  room: 'conference',
  startAt: T0 + 60 * 60e3,
  endAt: T0 + 90 * 60e3,
  organizer: 'aaaaaaaaaa',
  attendees: { bbbbbbbbbb: 'accepted', cccccccccc: 'invited' },
  names: { aaaaaaaaaa: 'Ada', bbbbbbbbbb: 'Bola', cccccccccc: 'Chi' },
  createdAt: T0,
  cancelled: false,
  reminded: true,
  started: true,
  ended: false,
  ...over,
})

describe('activity', () => {
  test('day and minute follow the Office time zone', () => {
    expect(dayMinute(T0, 'Europe/Paris')).toEqual({ day: '2026-12-22', min: 480 })
    expect(dayMinute(Date.UTC(2026, 11, 22, 23, 30), 'Europe/Paris')).toEqual({
      day: '2026-12-23',
      min: 30,
    })
  })

  test('summary: hours, active time and signed-in stretches (short gaps joined)', () => {
    const m =
      '.'.repeat(480) +
      'a'.repeat(60) +
      'i'.repeat(30) +
      '.'.repeat(5) +
      'c'.repeat(25) +
      '.'.repeat(60) +
      'm'.repeat(30)
    const s = summarize(m.padEnd(1440, '.'))
    expect(s.online).toBe(145)
    expect(s.active).toBe(115)
    expect(s.call).toBe(25)
    expect(s.meeting).toBe(30)
    expect(s.first).toBe(480)
    expect(s.spans).toEqual([
      [480, 600],
      [660, 690],
    ])
  })

  test('sampling keeps the busiest state per minute and records who joined a meeting', () => {
    const dir = mkdtempSync(join(tmpdir(), 'act-'))
    const a = createActivity(dir, 'Europe/Paris')
    for (let i = 0; i < 90; i++) {
      const t = T0 + i * 60e3
      const inMeeting = i >= 62 && i < 80
      a.sample(
        t,
        [
          {
            oid: 'aaaaaaaaaa',
            name: 'Ada',
            mark: inMeeting ? 'm' : 'a',
            room: inMeeting ? 'conference' : 'hall',
          },
          { oid: 'bbbbbbbbbb', name: 'Bola', mark: 'i', room: 'hall' },
        ],
        i >= 60 ? [meeting()] : []
      )
    }
    a.flush()
    const again = createActivity(dir, 'Europe/Paris').day('2026-12-22') // read back from disk
    expect(summarize(again.people.aaaaaaaaaa.m)).toMatchObject({
      online: 90,
      meeting: 18,
      first: 480,
    })
    expect(summarize(again.people.bbbbbbbbbb.m).active).toBe(0)
    const m = again.meetings.m1
    expect(m.joined.aaaaaaaaaa).toEqual({ first: T0 + 62 * 60e3, mins: 18 })
    expect(m.joined.bbbbbbbbbb).toBeUndefined()
    expect(m.invitees.sort()).toEqual(['aaaaaaaaaa', 'bbbbbbbbbb', 'cccccccccc'])
  })

  test('declined invitees are not counted as missing', () => {
    const a = createActivity(null)
    a.sample(T0 + 61 * 60e3, [], [meeting({ attendees: { bbbbbbbbbb: 'declined' } })])
    expect(a.day('2026-12-22').meetings.m1.invitees).toEqual(['aaaaaaaaaa'])
  })
})
