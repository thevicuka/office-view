// scrypt password hashing, stored as scrypt:<saltHex>:<hashHex>.
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

const SCRYPT = { N: 16384, r: 8, p: 1 }
const STORED = /^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/i

export const isPasswordHash = (s: string | undefined): s is string => STORED.test(s || '')

export const hashPassword = (pw: string, salt: Buffer = randomBytes(16)): string => {
  const h = scryptSync(String(pw), salt, 64, SCRYPT)
  return `scrypt:${salt.toString('hex')}:${h.toString('hex')}`
}

export const verifyPassword = (pw: string, stored: string | null | undefined): boolean => {
  const [alg, saltHex, hashHex] = String(stored || '').split(':')
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false
  const want = Buffer.from(hashHex, 'hex')
  const got = scryptSync(String(pw), Buffer.from(saltHex, 'hex'), want.length, SCRYPT)
  return want.length === got.length && timingSafeEqual(want, got)
}
