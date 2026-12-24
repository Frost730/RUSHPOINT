# RUSHPOINT — Test & Performance Report

Generated: **2026-12-23**  
Environment: Windows (`v24.22.1` Node.js, `11.19.1` npm), headless Chromium (`Google Chrome` via `playwright-core`) with SwiftShader WebGL2 software renderer.

---

## Summary

| Suite | Status | Key Result |
| --- | --- | --- |
| `npm run typecheck` | PASS | 0 TypeScript errors (`client`, `server`, `tests`) |
| `npm run build` | PASS | Production client (`dist/client`, 688.09 kB JS / 177.79 kB gz, 32.41 kB CSS / 6.25 kB gz, bundled local WOFF2 fonts) + server (`dist/server`) |
| `npm test` (unit) | PASS | **61 / 61 passed** (282 ms) across all 6 maps, weapon balance invariants, & anti-clip checks |
| `npm run test:multiplayer` | PASS | **4 / 4 suites passed** (9.4 s) — all **24** map × team-size combos + edge cases |
| `showcase.js` (visual capture) | PASS | Verified `Saltport Yard`, `Saffron Kasbah`, `Drydock Six`, 6-map / 4-weapon desktop & mobile lobbies, sniper hipfire/tracer/scope (`z-index` fixed & checked) |
| `npm run test:browser` (prior baseline) | PASS | Dual independent browser contexts (desktop + touch phone), **0 external requests**, **0 console errors**, simultaneous multi-touch verified |
| `npm run profile:4v4` (prior baseline) | PASS | **600 s 4v4 baseline + 60 s latency/jitter**, **p95 tick 0.507 ms** (budget: 33.33 ms), **0 skipped snapshots**, **0 disconnects** |
| Offline bundle & endpoint audit | PASS | 0 external asset/CDN URLs in `dist/client`; LAN & Online `/healthz` and `/api/server-info` verified |

---

## 1. Unit Tests (`npm test`)

All 61 tests passed across all 12 map layouts (`Net Yard`, `Monsoon Market`, `Relay Ridge`, `Saltport Yard`, `Saffron Kasbah`, `Drydock Six` × `small 1v1/2v2` & `full 3v3/4v4`):
- **Spawns:** ≥ 4 non-overlapping primary starts + ≥ 2 alternate respawns per team, clear of walls/obstacles and headroom verified.
- **Direct Spawn Sightlines:** **0** direct spawn-to-spawn lines of sight between opposing starting clusters across all 12 layouts.
- **Connectivity:** BFS grid walkability confirmed **≥ 2 distinct connected routes** between Team Cyan and Team Amber on every map variant.
- **Ramps & Anti-Clipping:** Every accessible ramp verified up and down; solid tall-side ramp blocking verified on `Monsoon Market`, `Relay Ridge`, `Saltport Yard`, `Saffron Kasbah`, and `Drydock Six`; sprinting into every interior solid box across all 6 maps left zero players clipped inside.
- **Physical Gates:** Confirmed `gateForSmallTeams` barriers activate in `1v1`/`2v2` and open in `3v3`/`4v4`.
- **Physics:** Diagonal input normalization matches cardinal speed; world bounds clamp & X/Z wall sliding verified; jump gravity arc & headroom verified.
- **Weapons & Validation:** Verified exact tuning and balance invariants (`Carbine` 25 dmg / 600 RPM / 30; `SMG` 18 dmg / 800 RPM / 32 with sharp mid/long dropoff; `Shotgun` 8×13 dmg / 6 shells / 850 ms pump; `Sniper` 78 body / 2.0× HS = 156 / 1.30 s bolt / 5 mag / heavy move & hip spread; `Pistol` 22 dmg / 12 — Sniper+Pistol = 100 combo), room code unambiguous alphabet (rejects `0`, `O`, `1`, `I`), nickname sanitization, wrong protocol version & negative seq rejection.

---

## 2. Production Multiplayer Protocol Tests (`npm run test:multiplayer`)

Tested against the live compiled server (`createRushpointServer`) with real WebSocket clients:
- **All 24 map × team-size combinations (`6 maps × 1v1/2v2/3v3/4v4`):** balanced team assignment, ready sync, `match_loading` → `map_loaded` gate, 3 s countdown, movement visible to other clients in 15 Hz snapshots, and shots fired across spawn blocked by solid cover (0 damage).
- **Full 1v1 flow & edge cases:**
  - Invalid room code → `ROOM_NOT_FOUND`
  - Online mode `MAX_ACTIVE_ROOMS=1` second room attempt → `SERVER_BUSY`
  - Case-insensitive duplicate nickname → `DUPLICATE_NAME`
  - 3rd player joining 1v1 → `ROOM_FULL`
  - Map change resets readiness across lobby
  - Disconnect during countdown returns everyone to lobby
  - Mid-match disconnect pauses 1v1, preserves exact HP (no free heal on reconnect), and resumes cleanly using private token
  - Simultaneous final hits at `9–9` transition cleanly to `sudden_death` (no premature host-bias win)
  - Sudden Death winner emits `match_result` **strictly once**
  - **Rematch** resets scores/clock/state while keeping both players in the room
  - Explicit owner leave transfers room ownership to the next oldest connected player
  - Server restart clears stale RAM sessions; reconnecting with an old token returns `ROOM_EXPIRED`
- **9th player rejected from 4v4** (`ROOM_FULL`).
- **Shrinking team size protection:** Switching `2v2 → 1v1` with 3 connected players returns `TOO_MANY_PLAYERS` without silently removing anyone.

---

## 3. Dual-Browser Verification (`npm run test:browser`, Simulated Devices)

Launched **two independent Chromium browser processes**:
- **Desktop Context:** `1280×720`, opening `http://localhost:<port>`
- **Phone Touch Context:** `844×390` landscape (`hasTouch: true`, `isMobile: true`, `deviceScaleFactor: 2`), opening the generated LAN invite link (`http://<LAN_IP>:<port>/?room=JQB3KZ`) with fresh cache and **all non-LAN external internet requests aborted**

Measured results:
- `lanIpUsed`: `<LAN_IP>` (`192.168.x.x` auto-discovered; neither `localhost` nor `0.0.0.0` appeared in invite link or QR SVG)
- `externalRequestsBlocked`: `[]` (**0** external requests attempted)
- `desktopErrors`: `[]`, `phoneErrors`: `[]`
- Invite prefill: Opening `/?room=JQB3KZ` automatically expanded Join view and prefilled `JQB3KZ`
- Touch targets (all ≥ 48×48 CSS px and fully inside `844×390`):
  - `touch-fire-right`: `92×92`, `touch-aim`: `60×60`, `touch-jump`: `58×58`, `touch-reload`: `52×52`, `touch-crouch`: `52×52`, `touch-swap`: `52×52`, `touch-score`: `52×48`, `touch-menu`: `52×48`
- **Simultaneous Multi-Touch (CDP `Input.dispatchTouchEvent`, two distinct pointer IDs):**
  - Thumb 1 pushed floating left joystick forward into outer sprint ring while Thumb 2 held `FIRE` and dragged horizontally to track/aim:
  - `movedDist`: **13.11 m**, `ammoUsed`: **30**, `yawDeltaRad`: **0.514 rad**
- Full end-of-match screen (`CYAN VICTORY`, `10 — 0`, K/D/DMG/ACC) verified on both browsers, followed by clicking **Rematch** and verifying both returned cleanly to the lobby with the group intact.
- Visually inspected screenshots (`test-artifacts/`):
  - `desktop-menu.png`, `desktop-menu-monsoon.png`, `desktop-menu-relay.png`
  - `desktop-lobby.png`, `phone-lobby.png`
  - `desktop-match.png`, `phone-match.png`, `phone-portrait.png`
  - `desktop-result.png`, `phone-result.png`

---

## 4. 10-Minute 4v4 Soak & Latency/Jitter Profile (`npm run profile:4v4`)

8 active WebSocket clients moving, sprinting, crouching, jumping, firing, and respawning continuously across rematches.

| Metric | Baseline (600 s, 0 ms) | Latency + Jitter (60 s, 65 ms ± 25 ms) | Target Budget |
| --- | ---: | ---: | ---: |
| Ticks simulated | 18,000 | 1,800 | 30 Hz fixed |
| Tick time `p50` | **0.231 ms** | **0.229 ms** | — |
| Tick time `p95` | **0.507 ms** | **0.465 ms** | ≤ 33.33 ms |
| Tick time `p99` | **0.674 ms** | **0.641 ms** | — |
| Tick time `max` | **2.443 ms** | **1.024 ms** | — |
| Heap start → end (peak) | 12.02 → 15.72 MB (16.98 MB) | 16.31 → 14.47 MB (18.24 MB) | Flat / no leak |
| RSS start → end (peak) | 64.00 → 75.11 MB (76.67 MB) | 75.87 → 72.34 MB (76.95 MB) | < 512 MB Free |
| Outbound bytes/sec (total) | 83,423 B/s (~81.5 KB/s) | 81,735 B/s (~79.8 KB/s) | Lean |
| Outbound bytes/sec (per player) | 10,428 B/s (~10.2 KB/s) | 10,217 B/s (~10.0 KB/s) | Lean |
| Snapshots sent / skipped | 71,120 / **0** | 6,712 / **0** | No queue growth |
| Rematches completed | 1 | 0 (within 60 s) | Clean rotation |
| Unexpected disconnects | **0** | **0** | 0 |

**Render Free bandwidth estimate:** At ~83.4 KB/s outbound for a full 4v4 room, 1 hour of continuous 8-player combat uses ~**293 MB** of egress (well within Render Free's monthly allotment for typical friend sessions).

---

## 5. Issues Found & Fixed During Verification

1. **Direct spawn sightlines (all 3 maps):** Automated raycast tests caught sightlines clipping past the trawler bow/south quay on `Net Yard`, through the north courtyard gap on `Monsoon Market`, and through the gap between the ridge and service tunnel on `Relay Ridge`. Added/widened balanced cover stacks and staggered red rock blast walls until all 6 layouts achieved **0** direct spawn sightlines.
2. **Blocked balcony ramp in `Monsoon Market` 1v1/2v2:** Automated ramp traversal caught `gate_w_s` sitting right at the foot of `ramp_sw_west`. Moved the outer small-team gates to `|x| = 22.0` so both ramps to both balconies remain smoothly traversable in every mode.
3. **Reconnect input sequence lockout (critical real bug):** Integration testing caught that when a disconnected client reconnected (e.g. after a browser refresh, resetting client `seq` back to `1`), the server silently dropped all inputs because `seq <= p.lastSeq`. Fixed `reconnectPlayer()` to reset `lastSeq` and edge counters while keeping exact HP, position, ammo, and team.
4. **Mobile lobby & portrait HUD overlap:** Visual screenshot review caught the floating `LAN / Settings` pill overlapping `Leave` on `844×390` landscape, player names truncating on narrow lobby columns, and `HP / Ammo` overlapping the top scoreboard in portrait. Moved `LAN / Settings` into the lobby header, tightened `@media (max-height: 480px)` rules, and repositioned portrait HUD below the top bar.
5. **Shadow cost & visual contrast:** Balanced Medium preset to `1024×1024 PCFSoftShadowMap` (reserving `2048×2048` for High, keeping shadows off on Low), brightened coastal hemisphere fill light, synced lighting when rendering 3D map thumbnails, and staggered thumbnail generation one per frame so startup never blocks input.
6. **Frame-rate independent HUD decay:** Switched hit marker and damage vignette fade timers to use real frame `dt` instead of a fixed `0.016`.
7. **Pre-info mode badge flash:** Replaced initial `'ONLINE'` placeholder label with `'...'` until `/api/server-info` resolves so LAN hosts never briefly show `ONLINE`.

---

## 6. Limitations & Honest Unverified Cases (Manual Checklist)

Automated testing ran in headless Chromium on Windows with simulated touch viewports, SwiftShader WebGL2, and loopback/local sockets. The following **could not be executed here** and must be checked manually on real hardware before relying on them for game night:

- [ ] **Physical Windows Laptop (GTX 1650 Ti / integrated GPU):**
  - Confirm **60 FPS at 1080p** on Medium/High preset (toggle *Show FPS & Ping* in Settings).
  - Double-click `Start-LAN.cmd` from a path containing spaces (e.g. `C:\My Games\RUSHPOINT\`) with Wi-Fi internet unplugged.
  - Confirm Windows Defender Firewall prompt appears on Private network only and allows friends to connect.
  - Confirm closing the server console cleanly terminates all active LAN rooms.
  - Confirm pointer lock works smoothly on click, Escape releases cleanly, click resumes, and audio initializes on first gesture with clear weapon & directional footstep panning.
- [ ] **Physical Android Chrome (same Wi-Fi):**
  - Scan the host lobby QR code with the camera app and open the link over local HTTP (non-secure context).
  - Verify lobby Copy Link fallback selects text cleanly if clipboard API is unavailable.
  - Play landscape with two thumbs simultaneously: left floating joystick outer-ring sprint + right `FIRE` drag-to-aim + `AIM` toggle + `JMP`/`RLD`/`CRCH`/`SWP`.
  - Test browser address bar collapse, rotation to portrait (rotate hint shown) and back, lock/unlock screen (inputs cleared, 30 s reconnect works).
  - Confirm ≥ 30 FPS on Low/Medium preset and clear audio.
- [ ] **Physical iPhone Safari (same Wi-Fi):**
  - Scan QR code, verify safe-area notch/home-indicator insets keep buttons & HUD clear, verify audio unlocks after first tap, verify no accidental zoom/scroll on controls, and confirm multi-touch tracking works reliably without pointer sticking.
- [ ] **Live 8-Player Mixed LAN (4 phones + 4 PCs):**
  - Confirm no router AP/guest isolation issues, even team balance, smooth gunplay, full rematch on a different map.
- [ ] **Live Render Free Service (Singapore):**
  - Not published or purchased here (configuration only in `render.yaml`).
  - After deploying, verify `/healthz`, cold-start wake-up behavior, HTTPS `wss://` upgrade, `ONLINE` badge (no private LAN IP exposed), `SERVER_BUSY` on a second concurrent room attempt, and restart recovery clearing stale `sessionStorage` tokens.
