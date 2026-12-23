// Desktop video strip (public/tilegrid.js): tiles wrap into even rows that fit the window, so nobody is cut off the right edge,
// and whoever starts talking moves into the first row.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

type Grid = { cols: number; rows: number; w: number; h: number }
type Api = {
  grid: (n: number, avail: number) => Grid
  promote: (
    order: number[],
    cols: number,
    talking: (id: number) => boolean,
    lastSpoke: (id: number) => number | undefined,
    sharing: (id: number) => boolean
  ) => number[] | null
  GAP: number
}
const mod: { exports: Api } = { exports: {} as never }
new Function(
  'module',
  'self',
  readFileSync(join(import.meta.dir, '../../public/tilegrid.js'), 'utf8')
)(mod, {})
const { grid, promote, GAP } = mod.exports
const width = (g: Grid) => g.cols * g.w + (g.cols - 1) * GAP

// strip widths measured in the browser for 1280, 1512 and 1920 px windows (window minus rail and the Hide video button margins)
for (const avail of [980, 1210, 1620]) {
  for (const n of [1, 3, 8, 12, 20, 30]) {
    test(`${n} people in ${avail} px: every tile fits inside the strip`, () => {
      const g = grid(n, avail)
      expect(width(g)).toBeLessThanOrEqual(avail)
      expect(g.cols * g.rows).toBeGreaterThanOrEqual(n)
      expect(g.w).toBeGreaterThanOrEqual(120)
      expect(g.w).toBeLessThanOrEqual(176)
    })
  }
}

test('a small meeting stays on one row at full size', () => {
  expect(grid(3, 980)).toEqual({ cols: 3, rows: 1, w: 176, h: 110 })
})

test('8 people on a laptop: two rows of four, not one long line', () => {
  expect(grid(8, 1210)).toMatchObject({ cols: 4, rows: 2 })
})

test('rows are even when the strip has to scroll (7+7+6, not 9+9+2)', () => {
  const g = grid(20, 1210)
  expect(g.rows).toBe(3)
  expect(g.cols).toBe(7)
})

test('a wide window fits 20 people in two rows', () => {
  expect(grid(20, 1620)).toMatchObject({ cols: 10, rows: 2 })
})

test('tiles shrink a little as the meeting grows', () => {
  expect(grid(3, 1620).w).toBeGreaterThan(grid(12, 1620).w)
  expect(grid(12, 1620).w).toBeGreaterThan(grid(20, 1620).w)
})

test('someone talking in the second row swaps with the first-row tile that spoke longest ago', () => {
  const spoke: Record<number, number> = { 1: 50, 2: 10, 3: 90 }
  const next = promote(
    [1, 2, 3, 4, 5, 6],
    4,
    id => id === 6,
    id => spoke[id],
    () => false
  )
  expect(next).toEqual([1, 6, 3, 4, 5, 2])
})

test('a screen sharer keeps a first-row place', () => {
  const next = promote(
    [1, 2, 3, 4, 5, 6],
    4,
    id => id === 6,
    () => 0,
    id => id === 1
  )
  expect(next?.[0]).toBe(1)
  expect(next?.slice(0, 3)).toContain(6)
})

test('nothing moves when the talker is already in the first row', () => {
  expect(
    promote(
      [1, 2, 3, 4, 5, 6],
      4,
      id => id === 2,
      () => 0,
      () => false
    )
  ).toBeNull()
})
