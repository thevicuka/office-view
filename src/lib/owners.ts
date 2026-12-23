// Who may open the admin area (Requests and Activity): the people named in OWNERS, matched by
// email or login name, and nobody else. Being an Office admin is not enough, and there is no way to
// add people from a page. One place decides, so the pages, the routes and the menu item agree.
import type { Account } from '@/types'

/**
 * True for an active account whose email or login name is on the owners list. A signed-up email is
 * not verified by the Office, but sign-up refuses an email that already has an account and an admin
 * approves each request, so a listed email that already has an account cannot be taken by someone else.
 */
export const isOwner = (
  a: Account | null | undefined,
  owners: ReadonlySet<string> | undefined
): a is Account => {
  if (!a || a.status !== 'active' || !owners?.size) return false
  return [a.email, a.username].some(v => !!v && owners.has(v.trim().toLowerCase()))
}
