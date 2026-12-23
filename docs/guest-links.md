# Guest links

Someone outside your team joins one meeting call from a temporary link, with no account and no install.

- **Make one:** in a meeting room (any private room), **Guest link** in the top bar (or the room menu) →
  **Create guest link**. The link is copied. Only its maker gets the address.
- **Join:** the guest opens `https://<GUEST_URL host>/g#<secret>`, types a name and joins that room's call:
  audio, video, shared screens and the call chat. They see nothing else: no map, no people list, no other room.
  Members see them as `Guest · <name>`.
- **End:** the link dies when the room has had no member for a minute, when its maker or an admin
  (role admin, OFFICE_OWNERS or OFFICE_RECORDERS) ends it, when the live meeting it was made in is deleted,
  or after 4 hours. A dead link shows "This link has expired".
- **Nothing kept:** links, guests and their chat live in memory. The secret is after the `#`, so it is in no
  request line or log. Guests are never saved (positions, live.json, activity, meetings, waves, Slack, pushes).
  Recording stops when a guest joins and cannot start while one is in the call. On a restart the live links are
  handed to the new process in `DATA_DIR/guests.live`, AES-256-GCM with a key from the session secret, read once
  and deleted at boot (ignored after 2 minutes). Server log lines name a link only by its short id.
- **Calls:** WebRTC (DTLS-SRTP), never recorded. With coturn (`TURN_URLS` + `TURN_SECRET`) each guest gets its
  own relay credential that expires with its link. The guest page sends no LAN (host) ICE candidates.
- **Limits:** 4 guests per link, 5 links per room; per IP 30 socket opens, 20 joins and 10 bad links per
  10 minutes; 120 messages a second per guest socket.

## Setting it up

Set `GUEST_URL` to the public address guests will open, for example `GUEST_URL=https://meet.example.com`.
Unset, guest links are off. On that host the app answers only the guest page and its socket (404 for
everything else, and the member socket is refused), so you can keep the office itself private and publish
only the guest host. With Caddy in front:

```caddyfile
{
	log default {
		exclude http.log.access.guest http.log.error.guest
	}
}

meet.example.com {
	log guest {
		output discard
	}
	header Referrer-Policy no-referrer
	header X-Robots-Tag "noindex, nofollow"
	request_body {
		max_size 16KB
	}
	@guest path /g /g/guest.js /g/guest.css /g/logo.svg /guest/ws
	handle @guest {
		reverse_proxy office:3000
	}
	handle {
		respond "Not found" 404
	}
}
```

The global `exclude` matters: without it Caddy still writes error lines (with the visitor's IP address) for
the guest site.
