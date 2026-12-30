import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { verifyCombatFeedback } from './combat-feedback.js';
import { createRushpointServer } from '../../src/server/server.js';
import { discoverLanInterfaces } from '../../src/server/networkUtils.js';
import { LOBBY_IDLE_TIMEOUT_SEC } from '../../src/shared/constants.js';
import { MAP_LIST } from '../../src/shared/maps/index.js';

function findSystemChrome(): string | undefined {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  return candidates.find((p) => fs.existsSync(p));
}

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const outDir = path.resolve(process.cwd(), 'test-artifacts');
  fs.mkdirSync(outDir, { recursive: true });

  const lanIfaces = discoverLanInterfaces();
  const lanIp = lanIfaces[0]?.address ?? '127.0.0.1';
  const srv = createRushpointServer({
    mode: 'lan',
    port: 0,
    maxRooms: 2,
    clientDistDir: path.resolve(process.cwd(), 'dist', 'client'),
    selectedLanIp: lanIp,
  });
  const { port } = await srv.start();
  const hostUrl = `http://localhost:${port}`;
  const lanOrigin = `http://${lanIp}:${port}`;
  console.log(`Test LAN server started: host=${hostUrl}, inviteOrigin=${lanOrigin}`);

  const executablePath = findSystemChrome();
  const launchOpts = {
    headless: true,
    executablePath,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--no-sandbox',
    ],
  };
  // Launch TWO independent browser instances simulating a real laptop and a real phone!
  const browser = await chromium.launch(launchOpts);
  const phoneBrowser = await chromium.launch(launchOpts);

  const externalBlocked: string[] = [];
  const desktopErrors: string[] = [];
  const phoneErrors: string[] = [];

  try {
    // Exercise the normal web menu on a fresh touch device with no saved session.
    const startup = await phoneBrowser.newPage({
      viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true,
    });
    startup.on('pageerror', e => phoneErrors.push(String(e)));
    let rangeSockets = 0;
    startup.on('websocket', () => rangeSockets++);
    await startup.goto(hostUrl);
    await startup.waitForSelector('#btn-training');
    await startup.waitForLoadState('networkidle');
    await startup.context().setOffline(true);
    await startup.tap('#btn-training');
    await startup.waitForSelector('.in-range.endless');
    await startup.tap('#touch-aim');
    await startup.tap('#touch-fire-right');
    await startup.waitForFunction(() => Number(document.querySelector('#range-damage')?.textContent) > 0);
    await startup.tap('#touch-menu');
    await startup.tap('[data-range-weapon="sniper"]');
    await startup.tap('[data-target-mode="moving"]');
    await startup.tap('[data-range-ammo="reload"]');
    await startup.tap('#btn-range-restart');
    await startup.waitForFunction(() => document.querySelector('.in-range:not(.endless) #range-hits')?.textContent === '0/0'
      && document.querySelector('#hud-wep-name')?.textContent === 'SNIPER');
    await startup.tap('#touch-menu');
    await startup.waitForSelector('[data-target-mode="moving"].active');
    await startup.tap('#btn-pause-leave');
    await startup.waitForSelector('#btn-create-room');
    if (rangeSockets || await startup.locator('.in-range').count()) throw new Error('Training did not stay isolated');
    console.log('Offline training, scoring, restart and return to menu passed');
    await startup.tap('#btn-bots');
    await startup.tap('[data-team-size="4"]');
    await startup.tap('[data-bot-level="hard"]');
    await startup.waitForSelector('[data-bot-level="hard"].active');
    if (await startup.locator('.slot-row:not(.empty)').count() !== 8) throw new Error('Offline 4v4 roster incomplete');
    await startup.tap('[data-lobby-mode="ffa"]');
    await startup.tap('[data-bot-count="6"]');
    if (await startup.locator('.slot-row:not(.empty)').count() !== 7) throw new Error('FFA bot count failed');
    await startup.tap('#btn-start-match');
    await startup.waitForFunction(() => document.querySelector('#hud-clock')?.textContent?.startsWith('5:'));
    await startup.tap('#touch-menu');
    await startup.waitForSelector('#btn-pause-resume');
    const frozen = await startup.locator('#hud-clock').textContent();
    await startup.waitForTimeout(1300);
    if (frozen !== await startup.locator('#hud-clock').textContent()) throw new Error('Offline timer ran while paused');
    await startup.tap('#btn-pause-resume');
    await startup.waitForFunction(time => document.querySelector('#hud-clock')?.textContent !== time, frozen);
    await startup.tap('#touch-menu');
    await startup.tap('#btn-pause-leave');
    await startup.waitForSelector('#btn-create-room');
    if (rangeSockets || await startup.evaluate(() => sessionStorage.getItem('rushpoint_session_v1'))) {
      throw new Error('Offline play opened a socket or saved a multiplayer session');
    }
    console.log('Offline bot lobby, FFA, match, pause and teardown passed');
    await startup.close();

    await verifyCombatFeedback(browser);

    // 1. Desktop Browser Context (1280x720) — fresh cache
    const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const desktop = await desktopCtx.newPage();
    desktop.on('pageerror', (e) => desktopErrors.push(String(e)));
    desktop.on('console', (m) => { if (m.type() === 'error') desktopErrors.push(m.text()); });

    // Block ALL external internet traffic to prove offline LAN works!
    await desktop.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(hostUrl) || url.startsWith(lanOrigin) || url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('ws://localhost:') || url.startsWith(`ws://${lanIp}:`)) {
        void route.continue();
      } else {
        externalBlocked.push(`desktop:${url}`);
        void route.abort('internetdisconnected');
      }
    });

    const checkMapPreviews = async (attribute: 'data-map' | 'data-lobby-map') => {
      await desktop.waitForFunction(({ attribute, ids }) => ids.every(id => {
        const img = document.querySelector<HTMLImageElement>(`[${attribute}="${id}"] img[data-map-thumb="${id}"]`);
        return img?.getAttribute('src') === `/map-previews/${id}.jpg` &&
          img.complete && img.naturalWidth === 384 && img.naturalHeight === 216;
      }), { attribute, ids: MAP_LIST.map(map => map.id) }, { timeout: 10000 });
    };

    await desktop.goto(hostUrl, { waitUntil: 'networkidle' });
    await desktop.waitForSelector('#boot-splash', { state: 'detached', timeout: 10000 });
    await checkMapPreviews('data-map');
    const blur = await desktop.locator('.panel').first().evaluate(el => getComputedStyle(el).backdropFilter);
    if (blur !== 'none') throw new Error('The menu should not blur the live arena');
    await desktop.screenshot({ path: path.join(outDir, 'desktop-menu.png') });
    // Also inspect Monsoon Market & Relay Ridge previews in live 3D!
    await desktop.click('[data-map="monsoon-market"]');
    await desktop.waitForSelector('[data-map="monsoon-market"].active');
    await sleep(500);
    await desktop.screenshot({ path: path.join(outDir, 'desktop-menu-monsoon.png') });
    await desktop.click('[data-map="relay-ridge"]');
    await desktop.waitForSelector('[data-map="relay-ridge"].active');
    await sleep(500);
    await desktop.screenshot({ path: path.join(outDir, 'desktop-menu-relay.png') });
    await desktop.click('[data-map="net-yard"]');
    await sleep(300);

    // Verify LAN badge is shown
    const badgeText = await desktop.locator('#btn-mode-info').textContent();
    if (!badgeText?.includes('LAN')) throw new Error(`Expected LAN badge, got: ${badgeText}`);

    // Enter nickname and create room
    await desktop.fill('#input-nick', 'LaptopHost');
    await desktop.click('#btn-create-room');
    await desktop.waitForSelector('.lobby-code', { timeout: 10000 });
    await checkMapPreviews('data-lobby-map');

    const roomCode = (await desktop.locator('.lobby-code').textContent())?.trim() ?? '';
    const inviteLink = await desktop.locator('#invite-link-input').inputValue();
    console.log(`Created room ${roomCode} with invite link: ${inviteLink}`);

    if (lanIp !== '127.0.0.1' && (inviteLink.includes('localhost') || inviteLink.includes('0.0.0.0'))) {
      throw new Error(`LAN invite must NEVER contain localhost or 0.0.0.0! Got: ${inviteLink}`);
    }
    const qrCount = await desktop.locator('.qr-wrap svg').count();
    if (qrCount !== 1) throw new Error('QR SVG not rendered locally in lobby!');
    await desktop.screenshot({ path: path.join(outDir, 'desktop-lobby.png') });

    // 2. Phone Touch Browser Context (844x390 landscape, hasTouch=true) — fresh cache + external internet blocked
    const phoneCtx = await phoneBrowser.newContext({
      viewport: { width: 844, height: 390 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    });
    const phone = await phoneCtx.newPage();
    phone.on('pageerror', (e) => phoneErrors.push(String(e)));
    phone.on('console', (m) => { if (m.type() === 'error') phoneErrors.push(m.text()); });

    await phone.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(lanOrigin) || url.startsWith(hostUrl) || url.startsWith('data:') || url.startsWith('blob:') || url.startsWith(`ws://${lanIp}:`) || url.startsWith('ws://localhost:')) {
        void route.continue();
      } else {
        externalBlocked.push(`phone:${url}`);
        void route.abort('internetdisconnected');
      }
    });

    // Open the actual LAN invite link on phone!
    await phone.goto(inviteLink, { waitUntil: 'networkidle' });
    // The WebGL warmup can outlast network idle on a fresh mobile context.
    await phone.waitForSelector('#input-room-code', { timeout: 10000 });

    // Confirm room code was prefilled by invite link!
    const prefilledCode = await phone.locator('#input-room-code').inputValue();
    console.log('Phone prefilledCode:', prefilledCode);
    if (prefilledCode !== roomCode) {
      throw new Error(`Expected invite link to prefill ${roomCode}, got ${prefilledCode}`);
    }
    await phone.fill('#input-nick', 'PhoneGuest');
    await phone.click('#btn-do-join');
    await phone.waitForSelector('.lobby-code', { timeout: 10000 });
    await sleep(400);
    await phone.screenshot({ path: path.join(outDir, 'phone-lobby.png') });

    // Both ready up and host starts match
    await desktop.click('#btn-toggle-ready');
    await phone.click('#btn-toggle-ready');
    await sleep(300);
    await desktop.waitForSelector('#btn-start-match:not([disabled])', { timeout: 8000 });
    await desktop.click('#btn-start-match');

    // Tap the mouse and left trigger, and keep the right trigger held across GO.
    // Neither a queued press nor a held automatic rifle should spend ammo.
    const room = srv.roomManager.rooms.get(roomCode)!;
    await Promise.all([
      desktop.waitForSelector('#hud-layer:not(.hidden)', { timeout: 10000 }).then(() => desktop.mouse.click(640, 360)),
      phone.waitForSelector('#touch-layer:not(.hidden)', { timeout: 10000 }).then(() => phone.evaluate(() => {
        const left = document.getElementById('touch-fire-left')!;
        left.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 41 }));
        left.dispatchEvent(new PointerEvent('pointerup', { pointerId: 41 }));
        document.getElementById('touch-fire-right')!.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 42 }));
      })),
    ]);
    if (room.phase !== 'countdown') throw new Error('Missed countdown for spawn fire test');
    await sleep(3900);
    await phone.evaluate(() => {
      document.getElementById('touch-fire-right')!.dispatchEvent(new PointerEvent('pointerup', { pointerId: 42 }));
    });
    for (const player of room.players.values()) {
      if (!player.lastRecvSeq || player.shotSeq || player.input.fEdge) {
        throw new Error(`Unexpected opening input for ${player.name}: seq=${player.lastRecvSeq}, shots=${player.shotSeq}, fire=${player.input.fEdge}`);
      }
    }
    console.log('Countdown taps and holds did not fire on spawn.');

    await desktop.waitForSelector('#hud-goal');
    if (await desktop.textContent('#hud-goal') !== 'First to 10') throw new Error('Incorrect 1v1 target');
    await desktop.keyboard.down('Tab');
    await desktop.waitForSelector('#scoreboard-overlay .own-row');
    if (await desktop.locator('#scoreboard-overlay tbody tr').count() !== 2) throw new Error('Missing duel player');
    await desktop.keyboard.up('Tab');
    await desktop.waitForSelector('#scoreboard-overlay', { state: 'hidden' });

    await desktop.screenshot({ path: path.join(outDir, 'desktop-match.png') });
    await phone.screenshot({ path: path.join(outDir, 'phone-match.png') });

    // Verify phone portrait rotate hint screenshot
    await phone.setViewportSize({ width: 390, height: 844 });
    await sleep(250);
    await phone.screenshot({ path: path.join(outDir, 'phone-portrait.png') });
    await phone.setViewportSize({ width: 844, height: 390 });
    await sleep(250);

    // Verify touch targets >= 48 CSS px on phone
    const btnMetrics = await phone.evaluate(() => {
      const ids = ['touch-fire-right', 'touch-aim', 'touch-jump', 'touch-reload', 'touch-crouch', 'touch-swap', 'touch-score', 'touch-menu'];
      return ids.map((id) => {
        const el = document.getElementById(id)!;
        const r = el.getBoundingClientRect();
        return { id, w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom), vw: window.innerWidth, vh: window.innerHeight };
      });
    });
    console.log('Phone touch target metrics:', btnMetrics);
    for (const m of btnMetrics) {
      if (m.w < 48 || m.h < 48) throw new Error(`Touch button ${m.id} smaller than 48px: ${m.w}x${m.h}`);
      if (m.right > m.vw + 2 || m.bottom > m.vh + 2) throw new Error(`Touch button ${m.id} clipped offscreen: ${JSON.stringify(m)}`);
    }

    const claimed = await phone.evaluate(() => {
      const claimsTouch = (element: Element) =>
        !element.dispatchEvent(new Event('touchstart', { bubbles: true, cancelable: true }));
      return claimsTouch(document.getElementById('touch-fire-right')!) &&
        claimsTouch(document.getElementById('touch-move-zone')!) && !claimsTouch(document.body);
    });
    if (!claimed) throw new Error('Only the active game controls should suppress native touch gestures');

    // Check the driver work directly. Wall-clock thresholds vary by GPU and CI load.
    // Leave a gap long enough for every tracer from the first shot to expire.
    const shotProbe = await desktop.evaluateHandle(() => {
      const gl = document.querySelector<HTMLCanvasElement>('#game-canvas')!.getContext('webgl2')!;
      const original = gl.linkProgram;
      let links = 0;
      gl.linkProgram = program => {
        links++;
        original.call(gl, program);
      };
      return () => {
        gl.linkProgram = original;
        return links;
      };
    });
    for (let i = 0; i < 2; i++) {
      const ammo = Number(await desktop.innerText('#hud-ammo-num'));
      await desktop.mouse.click(640, 360);
      await desktop.waitForFunction(previous =>
        Number(document.getElementById('hud-ammo-num')!.textContent) < previous, ammo, { timeout: 5000 });
      await desktop.waitForTimeout(450);
    }
    const shotLinks = await shotProbe.evaluate(stop => stop());
    await shotProbe.dispose();
    if (shotLinks) throw new Error(`Expected no shader links while firing, got ${shotLinks}`);
    console.log('First and repeated shots verified without shader links.');

    // Verify MULTI-TOUCH simultaneous movement (pointerId 1 on left joystick) + aim & fire (pointerId 2 on right fire btn dragging!)
    const phonePlayer = Array.from(room.players.values()).find((p) => p.name === 'PhoneGuest')!;
    const beforeX = phonePlayer.move.x;
    const beforeZ = phonePlayer.move.z;
    const beforeShotSeq = phonePlayer.shotSeq;
    const beforeYaw = phonePlayer.yaw;

    const cdp = await phoneCtx.newCDPSession(phone);
    // Start thumb 1 on left move zone (x=130, y=280) and thumb 2 on right fire button center
    const fireRect = await phone.locator('#touch-fire-right').boundingBox();
    const fx = fireRect!.x + fireRect!.width / 2;
    const fy = fireRect!.y + fireRect!.height / 2;

    // A fire press must leave the client inside pointerdown, even with the
    // renderer capped. Count action packets before the next animation frame.
    const fireProbe = await phone.evaluateHandle(() => {
      const original = WebSocket.prototype.send;
      let sent = 0;
      let atPress = 0;
      WebSocket.prototype.send = function(data) {
        if (typeof data === 'string' && JSON.parse(data).actionOnly) sent++;
        original.call(this, data);
      };
      document.getElementById('touch-fire-right')!.addEventListener('pointerdown', () => {
        atPress = sent;
      }, { once: true });
      return () => {
        WebSocket.prototype.send = original;
        return { atPress, sent };
      };
    });

    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x: 130, y: 280, id: 1 },
        { x: fx, y: fy, id: 2 },
      ],
    });
    // Move thumb 1 up-forward (outer-ring sprint!) AND drag thumb 2 left to aim while firing!
    for (let s = 1; s <= 12; s++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          { x: 130, y: 280 - s * 6, id: 1 },
          { x: fx - s * 8, y: fy - s * 2, id: 2 },
        ],
      });
      await sleep(55);
    }
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await sleep(200);

    const fireCounts = await fireProbe.evaluate(stop => stop());
    await fireProbe.dispose();
    if (fireCounts.atPress !== 1 || fireCounts.sent !== 1) {
      throw new Error(`Expected one immediate fire action, got ${JSON.stringify(fireCounts)}`);
    }

    const movedDist = Math.hypot(phonePlayer.move.x - beforeX, phonePlayer.move.z - beforeZ);
    // A long drag can empty the magazine and finish an automatic reload on slow renderers.
    // The server increments shotSeq once per round fired, including across reloads.
    const ammoUsed = phonePlayer.shotSeq - beforeShotSeq;
    const yawChanged = Math.abs(phonePlayer.yaw - beforeYaw);
    console.log(`Multi-touch result -> movedDist=${movedDist.toFixed(2)}m, ammoUsed=${ammoUsed}, yawDelta=${yawChanged.toFixed(3)}rad`);
    if (movedDist < 0.8) throw new Error(`Expected simultaneous touch movement, got ${movedDist.toFixed(2)}m`);
    if (ammoUsed < 1) throw new Error(`Expected simultaneous touch firing, ammoUsed=${ammoUsed}`);
    if (yawChanged < 0.05) throw new Error(`Expected simultaneous drag-to-aim on fire button, yawDelta=${yawChanged}`);

    // Move desktop player with WASD too and confirm server agrees
    const hostPlayer = Array.from(room.players.values()).find((p) => p.name === 'LaptopHost')!;
    const hBefore = Math.hypot(hostPlayer.move.x, hostPlayer.move.z);
    await desktop.keyboard.down('KeyD');
    await sleep(600);
    await desktop.keyboard.up('KeyD');
    await sleep(180);
    const hAfter = Math.hypot(hostPlayer.move.x, hostPlayer.move.z);
    console.log(`Desktop movement check: distFromOrigin ${hBefore.toFixed(2)} -> ${hAfter.toFixed(2)}`);

    // Finish the 1v1 match cleanly via real direct duel on south open quay (z=12.6)
    hostPlayer.move.x = -3.0; hostPlayer.move.y = 0; hostPlayer.move.z = 12.6; hostPlayer.spawnProtectTimer = 0; hostPlayer.lastSpawnTick = room.tickCount + 1;
    phonePlayer.move.x = 3.0; phonePlayer.move.y = 0; phonePlayer.move.z = 12.6; phonePlayer.spawnProtectTimer = 0; phonePlayer.lastSpawnTick = room.tickCount + 1;
    room.scores = [9, 0];
    phonePlayer.hp = 20;
    phonePlayer.alive = true;
    hostPlayer.alive = true;
    hostPlayer.ammo[0] = 30;
    hostPlayer.reloadTimer = 0;
    hostPlayer.swapTimer = 0;
    // Submit real validated shot input on host so desktop client receives real kill_feed + match_result!
    hostPlayer.fireCooldown = 0;
    room.handleMessage(hostPlayer.id, {
      v: 1,
      t: 'input',
      seq: hostPlayer.lastSeq + 1000,
      mx: 0,
      mz: 0,
      yaw: -Math.PI / 2,
      pitch: -0.05,
      flags: 8, // INPUT_FIRE
      jEdge: hostPlayer.lastJumpEdge,
      rEdge: hostPlayer.lastReloadEdge,
      fEdge: hostPlayer.lastFireEdge + 1,
      slot: 0,
      rTick: room.tickCount,
    });
    room.tick(1 / 30);
    await desktop.waitForSelector('text=VICTORY', { timeout: 5000 });
    await phone.waitForSelector('.result-title .lost', { timeout: 5000 });
    // A relative URL in a CSS variable can resolve under the bundled stylesheet's /assets/ path.
    const resultBackground = await desktop.locator('.result-header').evaluate(el => getComputedStyle(el).backgroundImage);
    if (!resultBackground.includes(`${hostUrl}/map-previews/${room.mapId}.jpg`)) {
      throw new Error(`Incorrect results map preview: ${resultBackground}`);
    }
    if (await phone.locator('.result-stats .own-row .board-player span').textContent() !== phonePlayer.name) {
      throw new Error('Results highlighted the wrong player');
    }
    const confirmed = await desktop.locator('#hud-kill-confirm span').textContent();
    if (confirmed !== phonePlayer.name) throw new Error('Final elimination identified the wrong player');
    await sleep(350);

    const hasResult = await desktop.locator('text=VICTORY').count();
    await desktop.screenshot({ path: path.join(outDir, 'desktop-result.png') });
    await phone.screenshot({ path: path.join(outDir, 'phone-result.png') });

    // Reload must recover the final scoreboard and the host's rematch action.
    const reloadStart = Date.now();
    await desktop.reload({ waitUntil: 'networkidle' });
    await desktop.waitForSelector('text=VICTORY', { timeout: 20000 });
    const resultReloadMs = Date.now() - reloadStart;

    // Verify Rematch button resets cleanly back to lobby with group intact!
    await desktop.click('#btn-rematch');
    // Both software-rendered browsers can be building fresh map previews on return.
    await Promise.all([desktop, phone].map(async (page) => {
      const code = page.locator('.lobby-code');
      await code.waitFor({ state: 'visible' });
      if ((await code.innerText()).trim() !== roomCode) throw new Error('Rematch lost the original room');
    }));

    // Simulate the end of the idle window without changing the client clocks.
    room.lastActivityAt = Date.now() - (LOBBY_IDLE_TIMEOUT_SEC - 50) * 1000;
    await phone.waitForSelector('text=Room closing in one minute');
    room.lastActivityAt -= 51_000;
    for (const page of [desktop, phone]) {
      await page.waitForSelector('#input-nick');
      const saved = await page.evaluate(() => sessionStorage.getItem('rushpoint_session_v1'));
      if (saved) throw new Error('Idle expiry must clear the saved session');
    }

    // Clean summary
    const report = {
      roomCode,
      inviteLink,
      lanIpUsed: lanIp,
      externalRequestsBlocked: externalBlocked,
      desktopErrors,
      phoneErrors,
      phoneTouchMetrics: btnMetrics,
      multiTouch: { movedDist: Number(movedDist.toFixed(2)), ammoUsed, yawDeltaRad: Number(yawChanged.toFixed(3)) },
      resultScreenShown: hasResult > 0,
      resultReloadMs,
      screenshotsSaved: [
        'desktop-menu.png',
        'desktop-lobby.png',
        'phone-lobby.png',
        'desktop-match.png',
        'phone-match.png',
        'phone-portrait.png',
        'desktop-result.png',
        'phone-result.png',
      ],
    };
    fs.writeFileSync(path.join(outDir, 'browser-report.json'), JSON.stringify(report, null, 2));
    console.log('\nBrowser verification report:\n', JSON.stringify(report, null, 2));

    if (externalBlocked.length > 0) {
      throw new Error(`Unexpected external requests attempted: ${externalBlocked.join(', ')}`);
    }
    if (desktopErrors.length > 0 || phoneErrors.length > 0) {
      throw new Error(`Browser console/page errors: desktop=${JSON.stringify(desktopErrors)} phone=${JSON.stringify(phoneErrors)}`);
    }
  } finally {
    await browser.close();
    await phoneBrowser.close();
    await srv.stop();
  }
}

main().catch((err) => {
  console.error('Browser verification failed:', err);
  process.exit(1);
});
