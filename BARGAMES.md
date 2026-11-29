# Bar Games integration: Music Requests (app)

**Level 2, `kind: "app"`, SDK 0.25.0, game kit 0.10.6.** No rooms or commands; `x-music-*`
events; plays files on the box's speakers (`audio.play`).

## Manifest
`bargames.json`: id `music`, port 3009, routes player `/` (guests), table `/tv` (now
playing, up next, QR), host `/host` (staff queue), admin `/admin` (setup),
`routing.basePath`, `audio: { play: true }`, `network.internet: true` (Spotify's Web API),
brandable `displayName` and `accent`, 384m.

`npx bargames validate .` passes with one expected warning: the image isn't pinned by
digest. The events carry no room; the mock box accepts and prints them (see below).

## Events
| Event | Data |
|---|---|
| `x-music-requested` | `title`, `artist`, `guestName`, `needsApproval` |
| `x-music-approved` | `title`, `artist`, `guestName` |
| `x-music-rejected` | `title`, `artist` |
| `x-music-now-playing` | `title`, `artist`, `guestName`, `requested` (false: the source's own music) |
| `x-music-skipped` | `title`, `artist` |
| `x-music-requests-open` / `x-music-requests-closed` | none |

## `npx bargames check` (SDK 0.25.0 mock box, `--base /music`)
```
music@0.1.6 · level 2 · http://127.0.0.1:3009
✓ health /health → 200
✓ /__bargames/venue.json returns the box's branding ("Music Requests (mock)")
✓ /__bargames/theme.css served
✓ phone page (routes.player) / → 200
✓ TV view (routes.table) /tv → 200
all checks passed
```

## Audio through the mock box (2026-11-13)
`server/test/tools/mock-box-drive.ts` against `npx bargames mock-box . --base /music`:
upload two generated MP3s, request both as a guest (automatic approval). The mock box
fetched `/box-audio/<file>` with its token, "played" each on the box jack, `watch` saw
`ended`, and the second song followed; history and the guest's "your requests" show both
as played. Events printed: `x-music-requested` ×2, `x-music-now-playing` ×2. The admin and
staff pages list the mock's outputs (jack, Bluetooth, AirPlay TV) by the venue's names.
Staff sign-in through the gateway (`/__bargames/staff?next=/host`) opens /host and /admin
without a password.

## endReason through the mock box (SDK 0.13.2, 2026-11-14)
`server/test/tools/mock-box-endreason.ts` (mock box on free ports, see CLAUDE.md), six
songs; the mock's `POST /__bargames/dev/audio/end?reason=…` ends the playing one:
- `finished` (song 1 played to its end): song 2 followed.
- `stopped`, `replaced`, `disconnected`: nothing started, the next song waited first in the
  queue, staff saw why ("The speaker went away (The speaker disconnected). The queue is
  paused until you carry on."); "Carry on" (or "Take the speaker over" for `replaced`)
  started it.
- `error`: the queue moved on at once, with a note for staff.
All passed ("ALL OK"). The unit tests in `server/test/files.test.ts` cover the same.

With `--public-url https://requests.the-longest-bar-name-in-town.example.net/music` the TV
prints the address under the QR (kit `JoinAddress`), wrapped at "." and "/" inside the QR
box at 1920x1080 and 1280x720.

## Admin tabs under path routing (0.1.6)
`history.replaceState` with a bare "#tab" resolves against `<base href>` (/music/, the guest
page). Tabs now use `tabUrl(location, tab)` (own path and query + hash).
`server/test/tools/admin-tabs-drive.mjs` (headless Edge, `--base /music`): each tab keeps
`/music/admin#<tab>` and a reload stays on it. Rule: never pass a bare "#…" or relative URL to
`replaceState`/`pushState` here; `bgUrl()` or the page's own path.

## Closing time (business hours, SDK 0.24.0+, 2026-11-29)
`server/src/closing.ts` asks `bg.venueOpen(now - N min)` every 30 s; when that turns from open
to closed, it pauses the music, holds the queue (`player.closeForTheNight`) and turns requests
off, once a night. Optional reopen at `bg.venueOpen(now)` turning open. `known: false` changes
nothing. No `openHoursOnly` (staff may want music after hours). Mock box:
`server/test/tools/mock-box-closing.ts` with `/__bargames/dev/hours?state=closes&in=2`: the
song paused, requests went off and the queue held 106 s after the start (the pretend venue
closed at the 2-minute mark; the app saw the hours ~40 s in). Unit tests:
`server/test/closing.test.ts`.

## On-screen keyboard (kit 0.10.6, 2026-11-17)
`<OnScreenKeyboard />` is mounted once in `client/src/main.tsx` (every page). Checked with
`server/test/tools/keyboard-drive.mjs`: headless Edge over the DevTools protocol, real taps on
the keys, against the mock box at 1080p and 4K with `?bg_keyboard=1`:
- guest search (typed, Enter searches), guest name (starts with a capital, Enter closes),
  Request; staff search; the speaker dropdown (the kit's big-button list; choosing changes
  the speaker); a rule number (number pad, ⌫, Enter saves); the app's name and a library
  title (Enter saves);
- `?bg_shared=1`: no remembered name, no "Your requests", fresh 5 s after a request;
- `?bg_keyboard=0` and a phone (390x844, no flag): no keyboard, no sideways scrolling.
All passed ("ALL OK"). Nothing on these pages is fixed to the bottom; `body` is padded by
`--bargames-keyboard` so a field near the end can scroll above the keyboard.

## Server
- `createBarGames({ gameId: "music" })`, middleware before `/api` and the SPA; status
  `{ rooms: [] }`.
- Name: the venue's name for the app on a box, else the admin's setting, `GAME_NAME`,
  "Music Requests".
- Staff sign-in: `adminRouter({ trusted: bg.isStaff })`, `createAdminAuth({ venuePassword:
  bg.checkVenuePassword, onBox: bg.connected })`, `staffSignIn()` on /host, /admin and
  /speaker. The speaker socket accepts an admin session token or `bg.isStaff`.
- Audio: `/box-audio/*` only for `bg.fromBox(req)` (`express.static`, so Range works);
  `bg.audio.play({ path, output?, title, artist, album, durationMs, replace? })`; `watch`
  for ended/error and its `endReason` (see CLAUDE.md "How a box song ends"); staff pick the output (default: the venue's); `replace: true` only when
  staff press "Take the speaker over"; volume only while playing there.
- QR code and the address under it: `bg.publicUrl("/")` on a box; `PUBLIC_URL` standalone; else the TV page uses
  its own address.

## Path routing
Vite `base: "./"`, `serveSpa` injects the base, every fetch through `bgUrl()`, socket.io
with `socketPath()`, the guest cookie's path is the base path, local storage keys
`music.*`. Checked under `--base /music` with the mock gateway; tests run at the root.

## Container
Writes only under `/data`. Multi-stage `Dockerfile` on `node:22-slim`, `USER node`,
`/data` chowned; `docker-compose.yml` runs it `read_only` with a `/tmp` tmpfs. Not built
locally (no Docker on the dev PC): the publish workflow builds it.
