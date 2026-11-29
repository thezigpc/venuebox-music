# Venuebox Music Requests: project notes

An **app** for the Bar Games box ("Venuebox"): guests scan a QR code, search and request a
song; staff approve or skip (or requests go straight on, within rules); the songs play from
whichever **music source** the venue connects. The TVs show what's playing, what's next and
the QR code. Runs standalone too. Repo: https://github.com/thezigpc/venuebox-music, image
`ghcr.io/thezigpc/venuebox-music`.

## Design rules (decided)
- **The app owns requests, rules, the queue and the pages.** Each music service is a
  source connector behind `MusicSource` (`server/src/sources/types.ts`); `can` tells the
  pages what to hide.
- **The app owns the queue** because Spotify can't remove or reorder its own queue. Songs
  go to the source **one at a time**, `leadMs` before the current one ends (Spotify 15 s,
  files 10 s), or at once when nothing plays. Until then staff can reorder or remove them;
  after ("handed") they're locked. `server/src/player.ts` does this for every source.
- **Licensing is built in, not a note:** no Spotify credentials in the app (no operator
  fallback client, unlike the YouTube app). Each user makes their own Spotify developer app
  and pastes its client id; PKCE, no secret. The setup screen shows the personal-use notice
  and stores when it was confirmed (`spotify.consentAt`). Never call the app "licensed" or
  "approved". README has the Licensing section.
- **Speakers belong to the box.** Files play through `bg.audio` (SDK 0.25.0, box 0.15.0+)
  or the speaker page. Never pair Bluetooth, open sound devices, ask for host access, or use
  librespot or any unofficial Spotify player.
- **Don't play sound on the user's real TVs or speakers without asking them** (the box
  session's request; AirPlay/Bluetooth playback isn't proven on the real box yet).

## How a box song ends (0.1.1+, SDK `AudioEndReason`, box 0.15.4+; box 0.16.0 "stop all sound" = `stopped`)
`BoxOutput` passes `endReason` on its events; `FilesSource.onOutput` decides:
- `finished`: the next song starts. `error`: move on, and staff see a note for 2 min
  (`files.notice()`, host state `notice`).
- `stopped` / `replaced` / `disconnected`: **hold** (`MusicSource.hold()`). The player hands
  nothing over and puts a handed song back in the queue; staff see why (host `held`) and
  press "Carry on with the queue" (`player/resume` → `release()`), or for `replaced`, also
  "Take the speaker over".
- No `endReason` (older boxes, the speaker page): the 0.1.0 behaviour (ended → next;
  error → stop with the problem shown).
Our own skip/stop forgets the session first, so it never looks like a hold.

## Closing time (0.1.5, business hours, box 0.35.0+)
Staff setting `settings.closing` `{ enabled, afterMinutes, reopen }`, off by default.
`server/src/closing.ts` (`ClosingTime`, every 30 s): when `venueOpen(now - N)` goes open →
closed: pause the music, `player.closeForTheNight()` (a hold like the end-reason holds; host
`held: "closing"`, staff "Carry on" resumes), requests off and `settings.closedByHours`. Once a
night by design (edge-triggered; staff's music after that is left alone). `reopen`: when
`venueOpen(now)` goes closed → open, requests back on (only if we turned them off) and the hold
clears; no sound starts by itself. `known: false` = do nothing. Not done on purpose: volume
fades (they'd change the venue's speaker volume) and starting music at opening.

## Code map (0.1.0, built 2026-11-13)
- `shared/src/rules.ts`: `checkRequest()` (one pure function: closed, full, explicit,
  artist, word, length, repeat, pending, rate; plain-word messages), `cleanRules`,
  `describeRules`. `shared/src/links.ts`: redirect URI choice and `parseRedirect` (pasted
  address).
- `server/src/queue.ts`: `RequestQueue` (pending → queued → handed → playing → played /
  skipped / failed; rejected, removed). Request and play logs for the rate and repeat rules.
- `server/src/player.ts`: polls the source (`pollMs`), notices a handed song starting or the
  current one ending (incl. Spotify stopping *on* the last song), hands over the next,
  drops a handed song that never starts (90 s grace), skip = hand next first then skip,
  staff pause isn't mistaken for "queue ended". The source's own music (a Spotify
  playlist between requests) goes to history and counts for "no repeats".
- `server/src/sources/spotify.ts`: Web API, PKCE, scopes `user-read-playback-state` +
  `user-modify-playback-state` only (search needs none). play = `PUT /me/player/play`
  with `uris` when idle, else `POST /me/player/queue`. 429 → back off for Retry-After.
  `NO_ACTIVE_DEVICE`, Premium and an expired sign-in come back in plain words.
- `server/src/sources/files.ts`: `Library` (streamed upload into `/data/music`, tags and
  cover art via music-metadata, word-prefix search) and `FilesSource` (one current song +
  one "next" slot on an `Output`).
- `server/src/outputs/`: `BoxOutput` (`bg.audio.play` of `/box-audio/<file>`, served only
  to `bg.fromBox`; `watch` for ended/error; 409 → "take over" on the staff page, which
  passes `replace: true` once) and `SpeakerOutput` (socket.io namespace `/speaker`, staff
  only; newest page plays, older ones stand by; signed, expiring `/speaker-audio` links;
  15 s grace for a reload).
- `server/src/app.ts`: all routes. Guests: `/api/now`, `/api/me`, `/api/search`,
  `/api/request` (by `sourceId` the server has seen in a search; the browser never says
  how long or explicit a song is). Staff/admin under `/api/admin` (kit `adminRouter`, box
  staff trusted). Guest id = `music_guest` cookie (httpOnly, path = base path).
- Client pages: `GuestPage` (/), `TvPage` (/tv, `tableMode`, client-side QR), `HostPage`
  (/host), `AdminPage` (/admin, Spotify wizard, rules, library, history; also handles
  `/admin/spotify/callback`), `SpeakerPage` (/speaker).

## Data (DATA_DIR = /data)
`settings.json`, `rules.json`, `queue.json`, `history.json`, `library.json`, `music/`
(files + `art/`), `spotify.json` (0600: client id, tokens, consent time, device),
`admin.json` (kit). umask 077.

## Spotify facts (checked 2026-11-13)
- Feb 2026 dev-mode changes: owner needs Premium; 5 users per app; search `limit` max 10
  (default 5). Search, player state, devices, queue, next, pause/play and transfer still
  work. Batch `GET /tracks` was removed (single lookups weren't), so we don't use it.
- Redirect URIs: https, or loopback `http://127.0.0.1:<port>` (not `localhost`). The
  wizard picks `https://<host>/<base>/admin/spotify/callback`, the app's own address when
  opened at 127.0.0.1, else `http://127.0.0.1:8909/callback` + paste the error page's
  address.

## Platform
- `bargames.json`: id `music`, port 3009, `kind: app`, SDK 0.25.0 level 2 (events, no
  commands), routes player `/`, table `/tv`, host `/host`, admin `/admin`, `basePath`,
  `audio.play`, `network.internet`, 384m.
- Vendored: `vendor/bargames-sdk-0.25.0.tgz` (GameBroker/integration),
  `vendor/bargames-gamekit-0.10.6.tgz` (`gh release download v<ver> --repo thezigpc/gamekit`).
  When changing them: update both package.json files and run `npm install` (lockfile).
- The TV prints the guest address under the QR with kit `JoinAddress align="start"` (width
  set by `.tv-qr`). Check long ones with `mock-box --public-url https://<long>/music`.
- **Mock box on this PC:** other sessions run mock boxes and servers side by side, and no
  port is reserved for us (7080/7199 and 7381/7399 have both been taken by others).
  1. **Before starting**, check the ports are free (`netstat -ano | grep LISTEN`) and pick
     others if not; a busy port means your mock box didn't start and `check` would test
     someone else's (it names the venue's app: make sure it says "Music Requests").
  2. Start: `MSYS_NO_PATHCONV=1 npx bargames mock-box . --base /music --port <P> --core-port <C>`;
     the app with `BG_BASE_PATH=/music BG_CORE_URL=http://127.0.0.1:<C>` and the absolute
     path `node c:/CodeProjects/VenueboxMusic/server/dist/index.js` (something has killed
     relative-path ones).
  3. **Stop only our own processes, by the PID listening on the port we started** (and its
     npx parent if it's our mock box). Never by a command-line pattern: on 2026-11-15 a
     `--port 7381` match stopped the Matter session's mock box.
  `GW=http://localhost:<P> npx tsx server/test/tools/mock-box-endreason.ts` drives all five
  end reasons (mock control `POST /__bargames/dev/audio/end?reason=…`).
- **On-screen keyboard (kit 0.10.6, box touch screens):** `<OnScreenKeyboard />` in
  `main.tsx`. Typing fields: real inputs with `maxLength` inside a `<form onSubmit>` (Enter);
  numbers `type="text" inputMode="numeric"` (server checks ranges); `autoCapitalize="none"`
  on the client id and pasted address. Nothing fixed to the bottom; `body` has
  `padding-bottom: var(--bargames-keyboard)`. Our global `button { white-space: nowrap }` is
  undone for `[role="dialog"] button` (the kit's dropdown list). The guest page uses
  `useSharedScreen()` (kiosk): no remembered name or "Your requests", reset 5 s after a
  request. Test: `server/test/tools/keyboard-drive.mjs` (headless Edge over DevTools; it
  closes Edge itself), see BARGAMES.md.
- **Path routing and the address bar:** never `replaceState`/`pushState` a bare "#…" or a
  relative URL (it resolves against `<base href>`, the guest page). Use `tabUrl(location, tab)`
  (`shared/src/links.ts`) or `bgUrl("/admin#…")`.
- Don't edit `C:\CodeProjects\GameBroker` or other modules; platform needs go to the
  GameBroker session (ListAgents, name starts with "GameBroker") as "SDK requests".

## Conventions
npm workspaces (`shared`, `server`, `client`), TypeScript, Express 4, React 18 + Vite 5,
socket.io 4, Node 22, `node:test` via tsx (`npm test`). Commit when it makes sense; push
and publish when the user or the box session asks. Never put tokens, client ids or account
names in the repo.

## Box status (2026-11-13)
- 0.1.0 installed on the dev box (box 0.15.2): healthy at /music/, no source chosen yet,
  nothing played on real speakers or TVs.
- The box forwards an app's room-less events to integrations (Home Assistant) like a
  game's. SDK 0.13.1's `validate` no longer warns about it.
- 0.1.2 (SDK 0.13.2, kit 0.7.4) installed on the dev box 2026-11-14 (nothing played). The
  box is on 0.16.0, which reports `endReason` for real.
- 0.1.3 (SDK 0.14.0, kit 0.8.0; no code changes: the hosting commands are for games with a
  host phone) published and installed on the dev box 2026-11-15 (nothing played).
- 0.1.4 (SDK 0.16.0, kit 0.10.6, on-screen keyboard) published 2026-11-17.
- 0.1.5 (SDK 0.25.0, closing time) published 2026-11-29.
- 0.1.6 (admin tab address fix) published 2026-11-29; the box (0.35.2) is at the venue and
  the box session installs it.

## Not yet verified against the real thing
- Real Spotify (the user's account and developer app): the wizard, PKCE sign-in, devices,
  and the handover timing on a real player. Only tested against a fake Spotify.
- The real box's audio and its `endReason` (box 0.16.0): tested with unit fakes and
  `bargames mock-box` (all five reasons).
- The speaker page in a real browser playing real audio (the socket protocol is tested).
- The Docker image (no Docker on the dev PC; the GitHub Actions publish builds it).
