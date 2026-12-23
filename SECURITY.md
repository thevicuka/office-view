# Security policy

## Reporting a problem

Please do not open a public issue for security problems. Report them privately through
[GitHub security advisories](https://github.com/thevicuka/office-view/security/advisories/new).
Include what you found, how to reproduce it, and the version or commit.

You should get a reply within 7 days. Once a fix is out, you will be credited in the release notes unless you prefer not to be.

## Supported versions

Only the latest release on `main` gets security fixes.

## Run it privately

The recommended setup keeps Office View off the public internet: only devices on your team's private network can reach it. The README has the full walkthrough ([Run it privately](README.md#run-it-privately-recommended)); in short:

1. Install [Tailscale](https://tailscale.com) (free for small teams) on the server and on each teammate's devices.
2. Make the office listen on the server itself only: `OFFICE_BIND=127.0.0.1` with Docker, or `HOST=127.0.0.1` without it.
3. Serve it to the tailnet with HTTPS: `sudo tailscale serve --bg 3000`. Never `tailscale funnel`.
4. Set `COOKIE_SECURE=1` and `TRUST_PROXY_HOPS=1`.
5. Limit the server to the office port for your team's group with a tag and a grant in the tailnet policy (example in the README).

WireGuard, Headscale or a company VPN work the same way: bind to localhost or the private address, and serve HTTPS only there.

If the office has to be on the public internet, put a TLS reverse proxy in front, bind the app to `127.0.0.1`, firewall everything except 80 and 443, add a request limit at the proxy, and keep `OFFICE_SIGNUP` off.

## Your checklist

- Change the first-run admin password right away: `bun run user passwd admin`. It is random and printed once in the log; there is no default password.
- Serve over HTTPS and set `COOKIE_SECURE=1`.
- Set `TRUST_PROXY_HOPS` to the real number of proxies in front of the server, and no more (0 when there is none).
- Never set `TEST_MODE=1` and never run `bun run demo` on a server others can reach: test mode lets one browser act as anyone.
- Keep the data folder (`DATA_DIR`, or the `office-data` volume) private and backed up. It holds password hashes, the session key, push keys, chat files and, if recordings are on, the Google Drive refresh token.
- Keep `OWNERS` and `MODERATORS` short. Owners approve accounts and see activity; moderators record meetings, mute people and assign desks.
- Keep the host, Docker and Office View up to date.

## How the office protects itself

- **Passwords** are hashed with scrypt (N=16384, r=8, p=1, random 16-byte salt) and compared in constant time. Unknown usernames take as long to check as known ones.
- **Sessions** are HMAC-SHA256 signed cookies: `HttpOnly`, `SameSite=Lax`, `Secure` with `COOKIE_SECURE=1`, 7 days by default (`SESSION_TTL_HOURS`). The account is looked up on every request, so removing an account (`bun run user remove`), revoking an approved request, or changing a password (`bun run user passwd`) ends its sessions at once. Without `SESSION_SECRET`, a 256-bit key is made on first start and kept in `DATA_DIR/session-secret` (mode 600).
- **Sign-in rate limit:** 5 wrong attempts per address per 10 minutes, shared with access requests. Uploads (30 per 10 minutes per person) and link lookups (40 per minute per person) are limited too.
- **Cross-site requests:** every write and the WebSocket refuse requests a browser marks as coming from another site (`Sec-Fetch-Site`, or `Origin` against `Host` for older browsers). The admin pages accept only same-origin writes.
- **Every route is behind sign-in** except the sign-in page's own assets and the home-screen icons.
- **Headers:** `X-Content-Type-Options: nosniff`, `X-Frame-Options`, `Referrer-Policy` and `Cross-Origin-Opener-Policy` on every answer; HSTS with `COOKIE_SECURE=1`; a strict Content-Security-Policy on the sign-in and admin pages.
- **Chat files** are limited to an allow-list of types, checked against their first bytes, stored under random ids with mode 600, served with `nosniff` and a sandboxing CSP, and only to people who were in the room.
- **Link cards** fetch page titles only from a fixed list of sites over HTTPS on port 443. Every address a name resolves to must be public (private, loopback, link-local, carrier-grade NAT such as Tailscale's 100.64.0.0/10, and Docker ranges are refused), the connection goes to the address that was checked, and redirects go through the same checks.
- **Google Drive** uses the `drive.file` scope only, an OAuth `state` that expires in 10 minutes, and the refresh token never reaches a browser.
- **WebSocket messages** are size-limited (64 KB), and every field is validated and clipped on the server.
- **The Docker image** runs as the unprivileged `bun` user.

## Known limits

- There is no per-socket message rate limit on the WebSocket beyond the 64 KB size limit and per-feature limits; a signed-in member can send many messages. Members are people you invited.
- The first-run admin is not forced to change the random password at first sign-in; change it as above.
- Signing out clears the cookie on that device only. To end every session of an account, change its password or remove it; to end everyone's, change `SESSION_SECRET` or delete `DATA_DIR/session-secret`.
- The browser app (`public/`) has no Content-Security-Policy yet, because calls, the games and the map need inline styles and canvas work that a strict policy would break. User text is inserted with `textContent` or escaped.
