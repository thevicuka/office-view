// Phone detection (public/device.js): the physical screen decides, so Chrome's "Desktop site" (a 980 px page) on a phone still
// gets the phone layout, while tablets, touch laptops and desktops keep the full Office.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

type Env = {
  search?: string
  narrowTouch?: boolean
  screenW?: number
  screenH?: number
  innerW?: number
  touch?: boolean
  landscape?: boolean
  ua?: string
}
const mod: { exports: { isPhone: (e: Env) => boolean; fitScale: (e: Env) => number } } = {
  exports: {} as never,
}
new Function(
  'module',
  'self',
  readFileSync(join(import.meta.dir, '../../public/device.js'), 'utf8')
)(mod, {})
const { isPhone, fitScale } = mod.exports

const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36'
const DESKTOP_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36'
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'

test('phone with the normal mobile site is a phone', () => {
  expect(
    isPhone({
      narrowTouch: true,
      screenW: 412,
      screenH: 915,
      innerW: 412,
      touch: true,
      ua: ANDROID,
    })
  ).toBe(true)
})

test('Desktop site on an Android phone (980 px page, desktop UA, no mobile hint) is still a phone', () => {
  expect(isPhone({ screenW: 412, screenH: 915, innerW: 980, touch: true, ua: DESKTOP_UA })).toBe(
    true
  )
  expect(isPhone({ screenW: 412, screenH: 915, innerW: 980, touch: true, ua: ANDROID })).toBe(true)
})

test('Desktop site on an iPhone is a phone', () => {
  expect(isPhone({ screenW: 390, screenH: 844, innerW: 980, touch: true, ua: IPHONE })).toBe(true)
})

test('a phone held sideways is a phone', () => {
  expect(isPhone({ screenW: 915, screenH: 412, innerW: 980, touch: true, ua: ANDROID })).toBe(true)
})

test('tablets, touch laptops and desktops keep the full layout', () => {
  expect(
    isPhone({
      screenW: 800,
      screenH: 1280,
      innerW: 800,
      touch: true,
      ua: ANDROID.replace(' Mobile', ''),
    })
  ).toBe(false)
  expect(isPhone({ screenW: 1920, screenH: 1080, innerW: 1920, touch: true, ua: DESKTOP_UA })).toBe(
    false
  )
  expect(isPhone({ screenW: 1440, screenH: 900, innerW: 1440, touch: false, ua: DESKTOP_UA })).toBe(
    false
  )
})

test('a small non-touch window on a desktop is not a phone', () => {
  expect(isPhone({ screenW: 400, screenH: 400, innerW: 400, touch: false, ua: DESKTOP_UA })).toBe(
    false
  )
})

test('?phone=1 forces the phone layout and ?phone=0 forces the full one', () => {
  expect(isPhone({ search: '?phone=1', screenW: 1920, screenH: 1080, ua: DESKTOP_UA })).toBe(true)
  expect(
    isPhone({
      search: '?x=1&phone=0',
      narrowTouch: true,
      screenW: 412,
      screenH: 915,
      touch: true,
      ua: ANDROID,
    })
  ).toBe(false)
  expect(
    isPhone({
      search: '?phone=0',
      screenW: 412,
      screenH: 915,
      innerW: 980,
      touch: true,
      ua: ANDROID,
    })
  ).toBe(false)
})

test('a 980 px page on a 412 px screen is scaled down to the screen, a phone-wide page is not', () => {
  expect(fitScale({ screenW: 412, screenH: 915, innerW: 980 })).toBeCloseTo(980 / 412, 3)
  expect(fitScale({ screenW: 412, screenH: 915, innerW: 412 })).toBe(1)
  expect(fitScale({ screenW: 412, screenH: 915, innerW: 980, landscape: false })).toBeCloseTo(
    980 / 412,
    3
  )
})

test('a phone held sideways is not scaled up: its page is as wide as its screen', () => {
  expect(fitScale({ screenW: 915, screenH: 412, innerW: 915, landscape: true })).toBe(1)
  expect(fitScale({ screenW: 412, screenH: 915, innerW: 915, landscape: true })).toBe(
    1
  ) /* iOS does not swap screen sizes */
  expect(fitScale({ screenW: 915, screenH: 412, innerW: 980, landscape: true })).toBe(
    1
  ) /* Desktop site sideways: 980 on 915 needs no scaling */
})
