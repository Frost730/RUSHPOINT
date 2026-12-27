# RUSHPOINT

An original low-poly 3D coastal first-person shooter built for fast matches with friends on laptops and phones—playable offline over home **LAN** or online through a single free **Render Web Service**.

- **Maps:**
  - *Compact / mid-size:* `Net Yard` (46 × 36 m fishing port), `Monsoon Market` (54 × 42 m coastal bazaar), `Relay Ridge` (64 × 48 m hill station)
  - *Large three-lane:* `Saltport Yard` (78 × 58 m port town), `Saffron Kasbah` (80 × 60 m desert fortress), `Drydock Six` (82 × 62 m industrial terminal)
- **Modes:**
  - **Team Deathmatch (TDM):** `1v1` (first to 10), `2v2` (20), `3v3` (30), `4v4` (40) with optional host-only **Friendly Fire** toggle
  - **Free-For-All (FFA):** `2–8` players, first to 20 kills, open arena gates, 8 distinct high-contrast player colors, verified safe random spawns/respawns, and optional host-only **Random Weapons** toggle (rolls a new primary on spawn and every respawn, previewing the exact next gun during the respawn countdown)
  - 6:00 match clock, 60 s Sudden Death on ties, `1.5 s` spawn protection (drops immediately when firing)
- **Loadouts:** Harbor Carbine (25 dmg / 600 RPM / 30), Skiff SMG (18 dmg / 800 RPM / 32), Breach Pump Shotgun (8×13 dmg / 6 shells / 850 ms pump), Tidebolt SR Sniper (78 body / 156 HS / 1.30 s bolt / 5), plus Signal Pistol (22 dmg / 12)
- **Tech Stack:** TypeScript, Vite, Three.js (WebGL2), HTML/CSS, Node.js 24, Express 5, `ws`, bundled local fonts, offline CC0 weapon audio ([`public/audio/CREDITS.txt`](./public/audio/CREDITS.txt)), and QR generator (zero external CDNs or network requests during play)

---

## Quick Start (Windows LAN)

Friends **never** need Node.js, port forwarding, or any installation—only a modern browser on the same Wi-Fi or Ethernet network.

### First-Time Setup (Host Laptop Only, while online)

```powershell
npm ci
npm run build
npm run lan
```

### Offline Play Anytime Afterwards

Double-click **`Start-LAN.cmd`** (safe from folders with spaces in their path) or run:

```powershell
npm run lan
```

Both commands use the compiled production server (`dist/server`) and client (`dist/client`) with zero internet requests or package fetches. If the build is missing, clear setup instructions are printed.

---

## Choosing the Right LAN Address

When `npm run lan` starts, it binds to `0.0.0.0:3000` (configurable via `PORT` or `--port=<num>`) and discovers all active non-loopback IPv4 interfaces, automatically prioritizing physical Wi-Fi/Ethernet adapters over WSL/Hyper-V/Docker/VPN virtual adapters.

If multiple IPv4 addresses exist:
1. Choose one interactively in the terminal prompt, **or**
2. Pass `--ip=192.168.x.x` (or set `LAN_IP`), **or**
3. Switch the active address directly inside the lobby's **LAN Address (Host)** dropdown (available only from the host machine).

Invites and QR codes **always** use the selected private IPv4 address (never `localhost` or `0.0.0.0`), even when the host opens `http://localhost:3000`.

### Windows Defender Firewall (Trusted Private Network)

When Windows asks whether to allow `Node.js JavaScript Runtime`, allow it **only** on **Private networks** (your home Wi-Fi or Ethernet)—keep **Public networks** unchecked. Do **not** port-forward TCP `3000` on your home router; use the hosted Render Online mode for internet play instead.

To verify or add a rule manually (elevated PowerShell):

```powershell
New-NetFirewallRule -DisplayName "RUSHPOINT LAN (TCP 3000)" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private
```

### Diagnosing Guest Wi-Fi / AP Isolation

If phones can open nothing when visiting `http://<host-ip>:3000`:
- Confirm both devices are on the same router SSID (and not on a **Guest** network, which usually blocks peer-to-peer traffic).
- On your router admin page, check that **AP Isolation** / **Client Isolation** is disabled.
- Quick workaround: turn on Windows **Mobile Hotspot** or a phone hotspot, connect the laptop and phones to it, and restart `Start-LAN.cmd` so it picks up the hotspot's IPv4 address.
- Wired Ethernet to the same router also bypasses Wi-Fi isolation issues.

---

## Hosting Online on Render Free

The repository includes a ready-to-deploy [`render.yaml`](./render.yaml) configured for **one free Node Web Service in Singapore**:

- **Build command:** `npm ci --include=dev && npm run build`
- **Start command:** `npm start`
- **Health check:** `/healthz`
- **Environment variables:**
  - `NODE_VERSION=24`
  - `RUSHPOINT_MODE=online`
  - `MAX_ACTIVE_ROOMS=1` (configurable; increase later on larger instances)
  - Optional: `PUBLIC_ORIGIN` (otherwise invite links automatically use the browser's active HTTPS origin and `wss://`)

### Operational Notes for Render Free
- **Cold starts:** Free instances sleep after inactivity. The first visitor waits ~30–60 s for the container to wake up; do not use artificial keep-awake pings.
- **Temporary rooms only:** Room state lives strictly in RAM (no database or paid add-ons). A restart clears stale rooms; affected browsers automatically clear old `sessionStorage` tokens and offer **Create Room** or **Join Room**.
- With `MAX_ACTIVE_ROOMS=1`, additional creators receive `SERVER_BUSY` while the room is occupied. Idle lobbies and post-match rooms close after 15 minutes with a one-minute warning. Pings do not extend the timeout. Empty rooms are removed 30 seconds after the last disconnect.
- **Bandwidth monitoring:** Check your Render dashboard monthly egress. Each active 4v4 room transmits compact quantized 15 Hz snapshots (see `TEST_REPORT.md` for measured bytes/second).
- **Sharing online invites:** Open the `https://*.onrender.com` URL, click **Create Room**, and share the HTTPS invite link or QR code. Local LAN and Online rooms are completely separate.

---

## Playing a 1v1 or 4v4 Match

1. **Create Room:** Host enters a nickname, picks a primary weapon (`Carbine`, `SMG`, `Shotgun`, or `Sniper`), and clicks **Create Room**.
2. **Configure:** Host chooses any of the 6 maps (`Net Yard`, `Monsoon Market`, `Relay Ridge`, `Saltport Yard`, `Saffron Kasbah`, or `Drydock Six`) and team size (`1v1`, `2v2`, `3v3`, or `4v4`). Small modes (`1v1`/`2v2`) physically close distant outer lanes with striped hazard gates and pull spawns inward; `3v3`/`4v4` open the full arena.
3. **Invite Friends:** Show the lobby **QR code** (phones scan it straight into the room with the code prefilled), or copy/select the link and 6-character room code (unambiguous alphabet — no `0`, `O`, `1`, or `I`).
4. **Teams & Readiness:** Players can switch teams within slot limits; the host can click **Auto-Balance**. Changing map, team size, or teams resets readiness. The server never silently removes players when lowering team size.
5. **Start & Finish:** **Start Match** unlocks only when exact evenly split connected players are ready (2, 4, 6, or 8). All clients load the map before the 3-second countdown. Disconnecting during countdown returns to the lobby. Mid-match disconnects reserve the slot for 30 s with a private token stored in `sessionStorage` (no free HP on reconnect; 1v1 pauses and forfeits on expiry, team games continue short-handed unless an entire team drops).
6. **Rematch / Change Map:** Post-match screen displays K/D, damage, accuracy %, and final score with **Rematch** (preserves group & teams, resets match state), **Change Map**, and **Leave**.

---

## Controls

Hold fire for continuous shots with the carbine or SMG. Press once per shot with the pistol, shotgun or sniper. Switching to the pistol lets you fire after drawing it while the primary weapon finishes cycling. Reduced Motion keeps the same aiming recoil.

### Desktop (Keyboard & Mouse)
| Action | Input |
| --- | --- |
| Move | `W` `A` `S` `D` / Arrow keys |
| Look | Mouse (pointer lock on click, **drag-to-look fallback** if unavailable) |
| Fire / Aim | Left Click / Right Click |
| Sprint / Crouch / Jump | `Shift` / `C` (`Ctrl`) / `Space` |
| Reload | `R` |
| Swap Weapon | `1`, `2`, `Q`, or Mouse Wheel |
| Scoreboard / Menu | `Tab` (hold) / `Esc` |

### Mobile (Landscape Two-Thumb Touch)
- **Left side:** Floating joystick (push forward into outer ring to sprint automatically)
- **Right side swipe:** Look around
- Drag your thumb on the right `FIRE` button to aim while shooting.
- **Buttons (>= 48 CSS px):** `AIM` (**Tap**, **Hold**, or **Mixed** mode selectable in Settings & HUD Editor; Hold/Mixed also support drag-to-track), `JMP`, `RLD`, `CRCH` (toggle), `SWP`, `TAB` (hold scoreboard), `≡` (menu)
- **Settings & HUD Customizer:** Drag-and-drop touch layout editor (per-button scale, grid snap, left/right fire toggles, `AIM` mode selector, automatic left-handed joystick mirroring), separate look & aim sensitivity, FOV, volume with **Test** tone, reduced motion, Low/Medium/High quality preset, render scale, opacity, FPS/ping overlay, and manual Desktop/Touch override.

---

## Android performance settings

**Match Frame Limit** defaults to Auto. Choose 30, 45, 60, 90 or 120 FPS to cap
3D rendering during a match. The display and Android WebView determine the
highest available rate. Input processing and the 30 Hz host simulation run
independently of this setting. The menu preview renders at up to 30 FPS.

**Adaptive Resolution** is off by default. With it enabled, the game starts
at **Base Render Scale** and adjusts the 3D drawing buffer between 70% and
150% of that starting size, up to the display's native resolution. It lowers
resolution after sustained slow frames and raises it more gradually when
performance recovers. The HUD stays at display resolution. Enable **Show FPS
& Ping** to see the drawing buffer dimensions while adaptation is active.

Android Battery Saver and severe thermal pressure temporarily cap matches at
30 FPS. Moderate thermal pressure caps matches at 60 FPS. A lower user limit
still applies. In these modes the menu preview runs at up to 15 FPS and
adaptive resolution stays at or below the base scale. The game checks Android
on startup, on return to the foreground and every 15 seconds while visible.
Thermal readings require Android 10 or newer. These limits leave saved settings
intact. The game keeps the screen awake in a room and releases it on exit.

**Calibrate Gyro** appears in Settings on Android devices with a gyroscope.
Lay the phone flat, tap the button and leave it still for two seconds. The game
measures drift and noise for this session. Movement or interruption leaves the
last good reading intact. Reset Defaults or restarting the app clears the
correction. Choose **Scope On** to sample the gyroscope only while aiming down
sights, or **Always On** to use it while playing from the hip as well.

The APK uses the six thumbnails in `public/map-previews/` at startup. Run
`npm run build:previews` after changing a map, preview camera or texture
and before rebuilding the APK. The script renders the maps locally in Chrome.

## Available Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Compiles server in LAN mode and runs Vite dev server with WS/API proxy |
| `npm run build` | Builds production client (`dist/client`) and server (`dist/server`) |
| `npm start` | Starts compiled server in Online mode (`0.0.0.0`, `PORT \|\| 3000`) |
| `npm run lan` | Starts compiled server in offline LAN mode with IPv4 discovery |
| `npm run typecheck` | Runs strict TypeScript checks across client, server, and tests |
| `npm test` | Runs unit tests for all six maps, movement, hitboxes, FFA spawns, weapon timing, input handling, room cleanup and Android hosting |
| `npm run test:multiplayer` | Runs real production WS protocol suite across all 24 TDM combos, friendly fire, spawn protection, FFA (2–8), FFA random weapons, and edge cases |
| `npm run test:browser` | Runs Playwright verification across desktop & phone touch viewports (external internet blocked) |
| `npm run profile:4v4` | Runs 10-minute 8-player 4v4 soak profile + 60 s latency/jitter pass |
| `npm run profile:players` | Measures WebGL draws and triangles for seven nearby and distant players and each first-person weapon in Chrome. Checks detail transitions and resource cleanup. |

---

## Repository Structure

```text
src/
  shared/        # Constants, weapons, versioned protocol, validation, physics, 6 maps
  server/        # Authoritative 30 Hz Express + ws server, lag comp, LAN IP discovery
  client/        # Vite + Three.js WebGL2 engine, world builder, soldiers, viewmodel, audio, UI, touch
tests/
  unit/          # Map reachability, sightline, ramp, gate, physics & validation tests
  multiplayer/   # Real WS tests across all 24 combos, reconnect, simultaneous hits, restarts
  browser/       # Dual-context Playwright LAN invite, screenshot & multi-touch verification
  profile/       # 4v4 host, latency, jitter and isolated player rendering benchmarks
public/
  audio/         # Offline CC0 weapon firing & reload clips (see CREDITS.txt)
scripts/
  dev.mjs        # Local development runner
Start-LAN.cmd    # Offline Windows launcher (safe with spaces in folder path)
render.yaml      # Render Free Singapore deployment blueprint
TEST_REPORT.md   # Measured test, browser, and 4v4 soak results + manual checklist
```
