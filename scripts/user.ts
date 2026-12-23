// Manage who can sign in. Works while the server runs (SQLite in WAL mode).
//   bun run user add <username> [--name "Full Name"] [--email a@b.c] [--admin] [--password <pw>]
//   bun run user passwd <username> [--password <pw>]   (no --password: a random one is printed)
//   bun run user role <username> admin|member
//   bun run user remove <username>
//   bun run user list
//   bun run user hash <password>                       (prints an AUTH_PASSWORD_HASH line for .env)
// In Docker: docker compose exec office bun run user add alice --name "Alice"
import { loadServerConfig } from '@/config/env'
import { createAccounts } from '@/lib/accounts'
import { randomPassword } from '@/lib/auth'
import { hashPassword } from '@/lib/password'

const USAGE = `usage:
  bun run user add <username> [--name "Full Name"] [--email a@b.c] [--admin] [--password <pw>]
  bun run user passwd <username> [--password <pw>]
  bun run user role <username> admin|member
  bun run user remove <username>
  bun run user list
  bun run user hash <password>`

const fail = (msg: string): never => {
  console.error(msg)
  process.exit(1)
}

const [cmd, target, ...rest] = process.argv.slice(2)
const flag = (name: string): string | undefined => {
  const i = rest.indexOf(`--${name}`)
  return i >= 0 ? rest[i + 1] : undefined
}
const has = (name: string): boolean => rest.includes(`--${name}`)

if (cmd === 'hash') {
  if (!target) fail(USAGE)
  console.log(`AUTH_PASSWORD_HASH=${hashPassword(target)}`)
  process.exit(0)
}
if (!cmd || (cmd !== 'list' && !target)) fail(USAGE)

const accounts = createAccounts(loadServerConfig().dataDir)
const find = (login: string) =>
  accounts.findByLogin(login) ?? fail(`No account named "${login}". See: bun run user list`)

switch (cmd) {
  case 'list': {
    const rows = accounts.list()
    if (!rows.length) console.log('No accounts yet.')
    for (const a of rows) {
      console.log(
        `${a.username.padEnd(20)} ${a.role.padEnd(7)} ${a.name}${a.email ? ` <${a.email}>` : ''}`
      )
    }
    break
  }
  case 'add': {
    if (!/^[a-z0-9._@-]{2,64}$/i.test(target)) {
      fail('Usernames are 2 to 64 letters, digits, dots, dashes, underscores or @.')
    }
    if (accounts.findByLogin(target))
      fail(`"${target}" already exists. Use: bun run user passwd ${target}`)
    const password = flag('password') || randomPassword()
    const a = accounts.seed(
      target,
      flag('name') || target,
      has('admin') ? 'admin' : 'member',
      hashPassword(password)
    )
    const email = flag('email')
    if (email) accounts.setEmail(a.id, email)
    console.log(
      `Added ${a.username} (${a.role}).${flag('password') ? '' : `\nPassword: ${password}`}`
    )
    break
  }
  case 'passwd': {
    const a = find(target)
    const password = flag('password') || randomPassword()
    accounts.setPassword(a.id, hashPassword(password))
    console.log(
      `Password changed for ${a.username}; their old sessions are signed out.${flag('password') ? '' : `\nPassword: ${password}`}`
    )
    break
  }
  case 'role': {
    const a = find(target)
    const role = rest[0] === 'admin' ? 'admin' : rest[0] === 'member' ? 'member' : fail(USAGE)
    accounts.setRole(a.id, role)
    console.log(`${a.username} is now ${role}.`)
    break
  }
  case 'remove': {
    const a = find(target)
    accounts.remove(a.id)
    console.log(`Removed ${a.username}.`)
    break
  }
  default:
    fail(USAGE)
}
accounts.close()
