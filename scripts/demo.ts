// Local demo only: `bun run demo`. Starts the office on http://localhost:4077 with two test logins
// and TEST_MODE, and its own throwaway data folder. Never use for a deploy.
//   anna / office-demo      ben / office-demo      more people: add ?as=Cara to the URL
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { hashPassword } from '@/lib/password'

const root = join(import.meta.dir, '..')
const data = join(root, '.demo-data')
mkdirSync(data, { recursive: true })
const pw = 'office-demo'
Object.assign(process.env, {
  PORT: process.env.DEMO_PORT || '4077',
  DATA_DIR: data,
  TEST_MODE: '1',
  AUTH_USER: 'anna',
  AUTH_NAME: 'Anna',
  AUTH_PASSWORD_HASH: hashPassword(pw),
  AUTH_USER_2: 'ben',
  AUTH_NAME_2: 'Ben',
  AUTH_PASSWORD_HASH_2: hashPassword(pw),
  ADMIN_USERS: 'anna',
  SESSION_SECRET: 'local-demo-only-not-a-secret-0123456789abcdef',
  COOKIE_SECURE: '0',
})
delete process.env.BASE_PATH
console.log(`Demo logins: anna / ${pw}  and  ben / ${pw}. Extra people: add ?as=Cara to the URL.`)
await import('../src/server')
