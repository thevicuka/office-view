# Office View

[![CI](https://github.com/thevicuka/office-view/actions/workflows/ci.yml/badge.svg)](https://github.com/thevicuka/office-view/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Bun](https://img.shields.io/badge/runtime-Bun%201.4-black?logo=bun)](https://bun.sh)

A virtual office for remote teams. You walk an avatar around a shared floor plan, sit at your desk, and talk to the people near you. Walk into a meeting room and the video call starts by itself. Walk out and it ends.

Office View is free and open source, built for small startups and remote teams who want the feeling of a real office without paying per seat for one.

![Office View: the whole office, with people in the corridor and a call open](docs/screenshots/office.png)

[Quick start](#quick-start-docker) · [Run it privately](#run-it-privately-recommended) · [Configuration](#configuration) · [Upgrades and backups](#upgrades-and-backups) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

## What it does

- **Shared office:** a 2D office map with avatars, name tags and live presence.
- **Video calls:** people near each other in the open office hear and see each other; room calls start when you walk into a meeting room. Screen sharing and noise reduction are built in.
- **Desks:** moderators assign desks, and everyone sees whose desk is whose.
- **Scheduled meetings:** RSVPs, email invites with a calendar (.ics) attachment that Google Calendar and Outlook pick up, Add to calendar links, 10-minute reminders, and invitees are taken to the room at start time.
- **Phones:** a phone view for joining calls and meetings, with push alerts when someone waves or a meeting starts.
- **Recording:** optional, saved to Google Drive, with a visible "Recording" badge for everyone.
- **Moderator controls:** mute a participant in your call, assign and dress desks, start and stop recordings.
- **Private rooms:** anyone inside a private room can lock it; a private office with an assigned desk can only be locked by its owner.
- **Extras:** status (available, busy, focusing, away), room chat with files and link cards, table tennis and a racing game in the café.

## Why Office View

Remote teams lose the small moments an office gives you: seeing who is around, catching someone for a quick question, or drifting into a conversation without booking a call. Most virtual office tools that bring this back are priced per seat, which adds up fast for a small team.

Office View is a free, self-hosted alternative. Run it on your own server, invite your team, and you have a shared space where people can find each other, talk, and meet, with your data staying on your own machine.

It is built and maintained by Victor Ukachukwu ([@thevicuka](https://github.com/thevicuka)).

## Quick start (Docker)

You need [Docker](https://docs.docker.com/get-docker/) with Compose. This gives you a working office on your own computer in about two minutes.

```sh
git clone https://github.com/thevicuka/office-view.git
cd office-view
cp .env.example .env          # every setting is optional; the defaults work on localhost
docker compose up -d --build
docker compose logs office    # shows the one-time admin password
```

The log contains a block like this:

```text
No login was configured, so an admin was created.
  username: admin
  password: Xq3...
```

1. Open <http://localhost:3000> and sign in as `admin` with that password.
2. Change it right away, and add your team. Each `add` prints a random password to hand to that person.

   ```sh
   docker compose exec office bun run user passwd admin
   docker compose exec office bun run user add alice --name "Alice Smith" --email alice@example.com
   docker compose exec office bun run user add bob --name "Bob Lee" --admin
   docker compose exec office bun run user list
   ```

3. To see two people at once, open the office in a second browser (or a private window) and sign in as `alice`. You will see each other on the map, and walking close starts a call.

Everything the office saves (accounts, desks, chat, meetings, the session key) is in the `office-data` Docker volume, so it survives restarts and upgrades.

This setup is fine on your laptop. Before your team uses it, read [Run it privately](#run-it-privately-recommended).

## Quick start (Bun, no Docker)

You need [Bun](https://bun.sh) 1.4 or newer.

```sh
git clone https://github.com/thevicuka/office-view.git
cd office-view
bun install --frozen-lockfile --production
cp .env.example .env
bun run start                 # http://localhost:3000, prints the one-time admin password
```

In another terminal, in the same folder:

```sh
bun run user passwd admin
bun run user add alice --name "Alice Smith" --email alice@example.com
```

Data goes to `./data` (set `DATA_DIR` to move it). To keep it running after you log out, use a process manager such as systemd:

```ini
# /etc/systemd/system/office-view.service
[Unit]
Description=Office View
After=network-online.target

[Service]
User=office
WorkingDirectory=/opt/office-view
ExecStart=/usr/local/bin/bun src/server.ts
Restart=on-failure
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

To try it with fake people and no setup, run `bun install && bun run demo` and open <http://localhost:4077> (logins `anna` / `office-demo` and `ben` / `office-demo`; add `?as=Cara` to the URL for more people in one browser). The demo is for your own machine only.

## Run it privately (recommended)

An office is for your team, not the internet. The safest setup is to keep Office View off the public internet entirely and let only your team's devices reach it over a private network. Then nobody else can even see the sign-in page, and a leaked password is useless without a device on your network.

### With Tailscale (free for small teams)

[Tailscale](https://tailscale.com) puts your server and your team's laptops and phones on one private network (a "tailnet"), with HTTPS certificates handled for you. The free plan covers small teams.

**1. Install Tailscale on the server and sign in.**

```sh
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
```

In the [admin console](https://login.tailscale.com/admin/dns), turn on **MagicDNS** and **HTTPS certificates**.

**2. Make the office listen on this machine only.** In `.env`:

```sh
OFFICE_BIND=127.0.0.1   # Docker: publish the port on localhost only
HOST=127.0.0.1          # Bun without Docker: listen on localhost only
COOKIE_SECURE=1         # the office is served over HTTPS from here on
TRUST_PROXY_HOPS=1      # tailscale serve is the one proxy in front
```

Restart: `docker compose up -d` (or restart `bun run start`). Check that port 3000 no longer answers from another machine on your LAN.

**3. Serve it on the tailnet with HTTPS.**

```sh
sudo tailscale serve --bg 3000
tailscale serve status
```

The office is now at `https://<server-name>.<your-tailnet>.ts.net`, reachable only from devices on your tailnet. WebSockets and calls work through it. Do **not** use `tailscale funnel`: that publishes the office to the internet.

**4. Invite your team.** In the admin console, go to **Users > Invite users**. Each person installs Tailscale on their laptop and phone, signs in, and opens the office address. Then give them an Office View account with `bun run user add`.

**5. Limit who can reach the server (optional but recommended).** By default everyone on a tailnet can reach every device. A tag and a rule in the [access controls](https://login.tailscale.com/admin/acls) limit the server to the office port:

```jsonc
{
  "groups": { "group:office": ["alice@example.com", "bob@example.com"] },
  "tagOwners": { "tag:office": ["autogroup:admin"] },
  "grants": [
    // your team may open the office (HTTPS through tailscale serve) and nothing else on that server
    { "src": ["group:office"], "dst": ["tag:office"], "ip": ["tcp:443"] },
    // admins may also SSH in
    { "src": ["autogroup:admin"], "dst": ["tag:office"], "ip": ["tcp:22"] },
  ],
}
```

These rules only narrow access once the default allow-all rule is gone from the policy file, so remove it (and add rules for anything else your tailnet needs). Tag the server with `sudo tailscale up --advertise-tags=tag:office` (or from the console). Remove someone from the group, or from the tailnet, and they lose access at once.

Calls between people on the tailnet usually connect directly. For people on strict company or mobile networks, add TURN (see [Calls across networks](#calls-across-networks)).

### Other private networks

- **WireGuard:** run WireGuard on the server, give each teammate a peer config, set `HOST` (or `OFFICE_BIND`) to the server's WireGuard address, and serve HTTPS with a reverse proxy listening on that address only.
- **Your company VPN:** put the server on the internal network, give it an internal name and certificate, and allow only VPN address ranges in its firewall.
- **Headscale** (a self-hosted Tailscale control server) works with the same steps as Tailscale above.

### If you must put it on the public internet

It works, but you take on more:

1. **HTTPS in front.** Put a reverse proxy with TLS in front of port 3000 (Caddy is the shortest; nginx and Traefik work too) and pass WebSockets through. Example `Caddyfile`:

   ```caddyfile
   office.example.com {
       reverse_proxy 127.0.0.1:3000
   }
   ```

2. **Only the proxy reaches the app.** Set `HOST=127.0.0.1` (or `OFFICE_BIND=127.0.0.1` with Docker), and `COOKIE_SECURE=1` and `TRUST_PROXY_HOPS=1` in `.env`.
3. **Firewall.** Allow only 80 and 443 (plus your TURN ports, if TURN runs on this machine) and SSH from your own address. For example with ufw: `ufw default deny incoming && ufw allow 80,443/tcp && ufw allow from <your-ip> to any port 22 && ufw enable`.
4. **Rate limits.** The app already limits sign-in attempts per address (5 in 10 minutes), uploads and link lookups. Add a request limit at the proxy too, and consider fail2ban on the proxy's log.
5. **Keep sign-up off** (`OFFICE_SIGNUP` unset) unless you want strangers to be able to request accounts. Requests still need an admin to approve them.
6. Keep the server and Office View up to date ([Upgrades](#upgrades-and-backups)), and read [SECURITY.md](SECURITY.md).

## Configuration

Everything is set with environment variables, in `.env` or in `docker-compose.yml`. [`.env.example`](.env.example) lists every one with a comment. The ones you will most likely want:

| Variable                                   | What it does                                                                                                                    |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `APP_NAME`                                 | Name shown in the title, sign-in page and recordings folder. Default `Office View`.                                             |
| `HOST`, `OFFICE_BIND`                      | Where the server (`HOST`) or the Docker port (`OFFICE_BIND`) listens. `127.0.0.1` keeps it to this machine.                     |
| `COOKIE_SECURE=1`                          | Use when the office is served over HTTPS.                                                                                       |
| `OFFICE_GRACE_MS`                          | How long someone whose connection dropped stays on the map before they count as gone. Default `45000` (45 s); `0` turns it off. |
| `SESSION_SECRET`                           | Signs session cookies. Unset: one is made on first start and kept in the data folder. Changing it signs everyone out.           |
| `MODERATORS`                               | Usernames or emails, comma separated. Moderators record meetings, mute people in a call and assign desks.                       |
| `OWNERS`                                   | Usernames or emails, comma separated. Only these people can open the admin area (access requests and activity). Empty: nobody.  |
| `TURN_URLS`, `TURN_SECRET`                 | Your own TURN server ([coturn](https://github.com/coturn/coturn)), so calls work across different networks.                     |
| `CF_TURN_KEY_ID`, `CF_TURN_API_TOKEN`      | Or use Cloudflare's managed TURN instead.                                                                                       |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional: save meeting recordings to Google Drive.                                                                              |
| `BASE_PATH`                                | Serve the office under a path such as `/office`.                                                                                |
| `TRUST_PROXY_HOPS`                         | Number of reverse proxies in front of the server. Leave unset (0) when there is none.                                           |

### Accounts and roles

- **Members** walk around, talk, chat, lock private rooms they are in, and schedule meetings.
- **Admins** also edit the monthly goals and match people to Slack at `/admin/slack`. Make someone an admin with `bun run user role <name> admin`.
- **Moderators** (the `MODERATORS` list) assign and dress desks, start and stop recordings, connect Google Drive, and mute people in their call.
- **Owners** (the `OWNERS` list) can open `/admin/access` and `/admin/activity`, and delete any scheduled meeting (organizers can delete their own).

People are managed with `bun run user` (`add`, `passwd`, `role`, `remove`, `list`). With Docker, prefix it with `docker compose exec office`. It works while the office is running. Passing `--password` on the command line leaves the password in your shell history; leave it out and a random one is printed instead.

With `OFFICE_SIGNUP=1`, the sign-in page also offers **Request access**. Requests wait until an owner approves them on `/admin/access` (or in Slack, see `.env.example`).

### Calls across networks

Video and audio go directly between browsers (WebRTC). Public STUN is enough when everyone is on the same network, on a tailnet, or on friendly home networks. For people behind strict company or mobile networks, add a TURN relay. The server prints which one is active on start.

**Your own coturn** (recommended: no long-lived password reaches browsers). On a machine with a public address:

```sh
sudo apt install coturn
```

```ini
# /etc/turnserver.conf
listening-port=3478
fingerprint
use-auth-secret
static-auth-secret=<long random value, the same as TURN_SECRET>
realm=turn.example.com
min-port=49160
max-port=49200
no-cli
no-tlsv1
no-tlsv1_1
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
```

Open UDP and TCP 3478 and UDP 49160 to 49200 in its firewall, then set in the office's `.env`:

```sh
TURN_URLS=turn:turn.example.com:3478,turn:turn.example.com:3478?transport=tcp
TURN_SECRET=<the same long random value>
```

**Cloudflare Realtime TURN:** set `CF_TURN_KEY_ID` and `CF_TURN_API_TOKEN` instead.

### Recordings to Google Drive

1. In Google Cloud, create an OAuth client of type "Web application" with the redirect URI `https://<your office host>/api/rec/drive/callback`.
2. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` and restart.
3. A moderator opens Settings in the office and clicks **Connect Google Drive** once.

The office only asks for the `drive.file` scope, so it can see nothing in that Drive except the folders and files it creates.

### Big calls (5+ people)

Peer-to-peer calls make every person upload their voice, camera and screen once per other person, which breaks at around 11 people. Office View can send calls of 5 or more people through your own [LiveKit](https://github.com/livekit/livekit) server instead, so each person uploads once. Calls of 2 to 4 stay peer to peer. Phones, screen sharing, recording and reconnects work the same either way.

1. In `.env`: `OFFICE_SFU=1`, `SFU_API_KEY=<any name>`, `SFU_API_SECRET=<32+ random characters>`, `SFU_NODE_IP=<the address browsers reach this machine on>`, and `SFU_URL` (`wss://office.example.com/sfu` when your HTTPS proxy forwards `/sfu/*` to port 7880 with the prefix removed, or `ws://<host>:7880` on a private network).
2. `docker compose --profile sfu up -d`. Allow UDP 49300 (`SFU_UDP_PORT`) through your firewall.
3. The server prints `calls: 5+ people go through the SFU` on start. `SFU_MIN` changes the threshold; `OFFICE_SFU=0` goes back to peer to peer.

Measured on a 2 vCPU / 1 GB machine: 25 people with one speaker and one HD screen share used 12 to 25% of one core and about 40 Mbps out; 25 people with 10 small cameras used about 22% of one core and 124 MB of memory, with no packet loss.

## Upgrades and backups

**Upgrade (Docker):**

```sh
git pull
docker compose up -d --build
```

**Upgrade (Bun):** `git pull && bun install --frozen-lockfile --production`, then restart the service. Read the release notes first; settings that change are listed there.

**Back up** the data folder. It holds the accounts database, desks, chat, meetings, the session key and, if recordings are on, the Google Drive token. Stop the office for a moment so the database is copied in a consistent state:

```sh
# Docker (the volume is named after the folder: office-view_office-data)
docker compose stop office
docker run --rm -v office-view_office-data:/data -v "$PWD":/backup alpine \
  tar czf /backup/office-backup-$(date +%F).tgz -C /data .
docker compose start office

# Bun
tar czf office-backup-$(date +%F).tgz -C data .
```

Restore by extracting the archive back into the empty volume or `data` folder while the office is stopped. Keep backups private: they contain password hashes and tokens.

## Development

```sh
bun install
bun run demo          # throwaway office with test logins on http://localhost:4077
bun run dev           # restarts on change, uses .env
bun run typecheck
bun run lint
bun run format:check
bun test
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for where things live and how to send a change.

## Roadmap

Ideas, roughly in order. Issues and pull requests are welcome.

- Invite links and sign-in with Google or GitHub, so admins don't hand out passwords
- An admin page for people, roles and moderators, instead of the command line
- A map editor, and support for your own floor plans and furniture
- Two-way calendar sync (today invites go out as .ics; RSVPs and edits made in Google Calendar or Outlook are not read back)
- Recording to storage other than Google Drive (S3-compatible)
- One-click deploy templates

## Security

Please report security problems privately. See [SECURITY.md](SECURITY.md), which also explains how the office protects accounts and what to set up on your side.

## Credits

Created by **Victor Ukachukwu ([@thevicuka](https://github.com/thevicuka))**.

Office View ships these open-source pieces in `public/`, each with its license next to it:

- [three.js](https://threejs.org) r188 (MIT), for the racing game: `public/race/vendor/`
- [web-noise-suppressor](https://github.com/sapphi-red/web-noise-suppressor) (MIT) with [RNNoise](https://github.com/xiph/rnnoise) (BSD-3-Clause), for mic noise reduction: `public/denoise/`

## License

[GNU AGPL-3.0](LICENSE). You can use, change and self-host Office View for free, including at work. If you run a changed version as a service for other people, you must share your changes under the same license.
