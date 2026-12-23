// The page scripts keep several statements on one line. A `//` comment in the middle of such a line silently turns
// everything after it into comment text: that is how the name pills disappeared (Dec 19 2026). This test fails when
// a line comment is followed by more code on the same line.
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = join(import.meta.dir, '../../public')
/** Index of a `//` that starts a comment (outside strings, regexes are rare enough to skip), or -1. */
const commentAt = (line: string): number => {
  let q: string | null = null
  for (let i = 0; i < line.length - 1; i++) {
    const c = line[i]
    if (q) {
      if (c === '\\') i++
      else if (c === q) q = null
    } else if (c === "'" || c === '"' || c === '`') q = c
    else if (c === '/' && line[i + 1] === '/' && line[i - 1] !== ':') return i
  }
  return -1
}

test('no line comment swallows code in the page scripts', () => {
  const bad: string[] = []
  for (const f of readdirSync(dir).filter(n => n.endsWith('.js'))) {
    readFileSync(join(dir, f), 'utf8')
      .split('\n')
      .forEach((line, n) => {
        const at = commentAt(line)
        if (at < 0 || !line.slice(0, at).trim()) return // only comments that follow code on the same line
        const rest = line.slice(at + 2)
        // code after the comment: a call or an assignment ending in a semicolon
        if (/[A-Za-z_$][\w$.]*\([^)]*\)\s*;|\b[A-Za-z_$][\w$]*\s*=\s*[^=>]+;/.test(rest))
          bad.push(`${f}:${n + 1}: ${rest.trim().slice(0, 80)}`)
      })
  }
  expect(bad).toEqual([])
})
