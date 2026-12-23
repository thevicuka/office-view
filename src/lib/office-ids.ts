// Public ids: what everyone else sees instead of a person's private token.
import { createHash } from 'node:crypto'
import type { Account, Player, PublicPlayer } from '@/types'

/** Public id derived from a private token. */
export const oidOf = (token: string): string =>
  createHash('sha1').update(String(token)).digest('hex').slice(0, 10)

/** What a person's desks, position and public id hang off. Keyed by username, so it survives a database rebuild. */
export const tokenOf = (a: Account): string => `acct:${a.username}`

export const toPublic = ({ token: _t, ...pub }: Player): PublicPlayer => pub

/** A signed-in account's own public id (what its desk, meetings and phone alerts hang off). */
export const accountOid = (a: Account): string => oidOf(tokenOf(a))
