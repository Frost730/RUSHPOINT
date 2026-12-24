import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { createRushpointServer } from '../../src/server/server.js';
import { discoverLanInterfaces } from '../../src/server/networkUtils.js';

function findSystemChrome(): string | undefined {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  return candidates.find((p) => fs.existsSync(p));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const outDir = path.resolve(process.cwd(), 'test-artifacts');
  fs.mkdirSync(outDir, { recursive: true });
  const ip = discoverLanInterfaces()[0]?.address ?? '127.0.0.1';
  const srv = createRushpointServer({ mode: 'lan', port: 0, maxRooms: 2, clientDistDir: 'dist/client', selectedLanIp: ip });
  const { port } = await srv.start();
  const hostUrl = `http://localhost:${port}`;
  const launchOpts = {
    headless: true,
    executablePath: findSystemChrome(),
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'],
  };
  const b1 = await chromium.launch(launchOpts);
  const b2 = await chromium.launch(launchOpts);
  const errors: string[] = [];

  try {
    const p1 = await (await b1.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
    const p2 = await (await b2.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true })).newPage();
    p1.on('pageerror', (e) => errors.push(`p1:${e}`));
    p2.on('pageerror', (e) => errors.push(`p2:${e}`));

    await p1.goto(hostUrl, { waitUntil: 'networkidle' });
    await sleep(600);
    // Capture live menu views of the 3 new Dust2-scale tactical maps
    for (const [mId, fname] of [
      ['saltport-yard', 'desktop-menu-saltport.png'],
      ['saffron-kasbah', 'desktop-menu-kasbah.png'],
      ['drydock-six', 'desktop-menu-drydock.png'],
    ] as const) {
      await p1.click(`[data-map="${mId}"]`);
      await sleep(350);
      await p1.screenshot({ path: path.join(outDir, fname) });
    }
    await p1.fill('#input-nick', 'Scout');
    await p1.click('#btn-create-room');
    await p1.waitForSelector('.lobby-code');
    const code = (await p1.locator('.lobby-code').textContent())!.trim();

    await p2.goto(`${hostUrl}/?room=${code}`, { waitUntil: 'networkidle' });
    await p2.fill('#input-nick', 'Ranger');
    await p2.click('#btn-do-join');
    await p2.waitForSelector('.lobby-code');
    await sleep(450);
    // Capture updated 6-map + 4-weapon lobbies on desktop & phone landscape
    await p1.screenshot({ path: path.join(outDir, 'desktop-lobby-6maps.png') });
    await p2.screenshot({ path: path.join(outDir, 'phone-lobby-6maps.png') });

    await p1.click('#btn-toggle-ready');
    await p2.click('#btn-toggle-ready');
    await p1.waitForSelector('#btn-start-match:not([disabled])');
    await p1.click('#btn-start-match');
    await p1.waitForSelector('#hud-layer:not(.hidden)');
    await p2.waitForSelector('#hud-layer:not(.hidden)');
    await sleep(3900);

    const room = srv.roomManager.rooms.get(code)!;
    const hostP = Array.from(room.players.values()).find((p) => p.name === 'Scout')!;
    const guestP = Array.from(room.players.values()).find((p) => p.name === 'Ranger')!;

    // 1. Capture first-person Carbine viewmodel & close-up 3rd-person enemy soldier (front-3/4 angle!)
    hostP.move.x = -3.0; hostP.move.y = 0; hostP.move.z = 12.6; hostP.yaw = -Math.PI / 2; hostP.lastSpawnTick = room.tickCount + 1;
    guestP.move.x = 0.0; guestP.move.y = 0; guestP.move.z = 12.6; guestP.yaw = Math.PI / 2 + 0.55; guestP.lastSpawnTick = room.tickCount + 1;
    // Also align client yaw via camera? Even better: place guest directly ahead of host's CURRENT spawn yaw!
    // Reset host to face -Z (-Math.PI/2 -> +X)
    const camYaw = await p1.evaluate(() => 0);
    void camYaw;
    // Place guest 2.8m straight along host's actual facing direction!
    const hYaw = hostP.yaw;
    const fx = -Math.sin(hYaw);
    const fz = -Math.cos(hYaw);
    guestP.move.x = hostP.move.x + fx * 2.8;
    guestP.move.z = hostP.move.z + fz * 2.8;
    // Angle guest 3/4 toward host so we inspect front vest, helmet, visor, AND shouldered weapon posture!
    guestP.yaw = hYaw + Math.PI - 0.55;
    guestP.input.yaw = guestP.yaw;
    guestP.input.pitch = 0.05;
    // Clear protection so vest renders crisp
    guestP.spawnProtectTimer = 0;
    hostP.spawnProtectTimer = 0;
    // Push fresh snapshots so clients snap right away
    for (let i = 0; i < 6; i++) { room.tick(1 / 30); await sleep(60); }
    await sleep(300);
    await p1.screenshot({ path: path.join(outDir, 'closeup-carbine-and-soldier.png') });

    // 2. Capture SIDE view of soldier holding weapon (tests bent elbows, shoulder pocket, left hand on handguard!)
    guestP.yaw = hYaw + Math.PI / 2;
    guestP.input.yaw = guestP.yaw;
    for (let i = 0; i < 5; i++) { room.tick(1 / 30); await sleep(60); }
    await sleep(300);
    await p1.screenshot({ path: path.join(outDir, 'closeup-soldier-side.png') });

    // 3. Capture Pistol viewmodel (press Digit2!)
    await p1.keyboard.press('Digit2');
    await sleep(500);
    await p1.screenshot({ path: path.join(outDir, 'closeup-pistol.png') });

    // 4. Test real Jump input responsiveness on desktop (Space key triggers immediate vy > 0 & server agrees!)
    const preY = hostP.move.y;
    await p1.keyboard.press('Space');
    await sleep(160);
    const midAirY = hostP.move.y;
    await sleep(800);
    const landY = hostP.move.y;
    console.log(`Jump check: startY=${preY.toFixed(2)} -> midAirY=${midAirY.toFixed(2)} -> landY=${landY.toFixed(2)}`);
    if (midAirY < 0.4) throw new Error(`Jump did not leave the ground cleanly! midAirY=${midAirY}`);
    if (landY > 0.1) throw new Error(`Player did not land cleanly! landY=${landY}`);

    // 5. Switch back to Carbine and fire a quick burst from BOTH host & guest to capture live volumetric tracer + muzzle flash!
    await p1.keyboard.press('Digit1');
    await sleep(350);
    await p1.evaluate(() => {
      document.getElementById('game-canvas')!.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
    });
    for (let i = 0; i < 4; i++) {
      room.handleMessage(guestP.id, {
        v: 1, t: 'input', seq: guestP.lastSeq + 50 + i, mx: 0, mz: 0,
        yaw: hYaw + Math.PI * 0.65, pitch: 0.04, flags: 8,
        jEdge: guestP.lastJumpEdge, rEdge: guestP.lastReloadEdge, fEdge: guestP.lastFireEdge + 1,
        slot: 0, rTick: room.tickCount,
      });
      guestP.fireCooldown = 0;
      room.tick(1 / 30);
      await sleep(30);
    }
    await p1.screenshot({ path: path.join(outDir, 'closeup-tracer-fire.png') });
    await p1.evaluate(() => {
      window.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }));
    });

    // 6. Test Shotgun viewmodel by spawning with Shotgun in a quick restart OR switching pendingPrimary -> respawn
    await p1.keyboard.press('Digit1');
    room.handleMessage(hostP.id, { v: 1, t: 'set_primary', primary: 'shotgun' });
    hostP.primary = 'shotgun';
    hostP.ammo[0] = 6;
    await sleep(450);
    await p1.screenshot({ path: path.join(outDir, 'closeup-shotgun.png') });

    // 7. SMG viewmodel
    hostP.primary = 'smg';
    hostP.ammo[0] = 32;
    await sleep(450);
    await p1.screenshot({ path: path.join(outDir, 'closeup-smg.png') });

    // 8. Verify ADS sight alignment & hidden hipfire crosshair for BOTH Carbine AND Shotgun!
    hostP.primary = 'carbine';
    hostP.ammo[0] = 30;
    await sleep(300);
    await p1.evaluate(() => {
      document.getElementById('game-canvas')!.dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true }));
    });
    await sleep(450);
    const chHidden = await p1.evaluate(() => document.getElementById('hud-crosshair')!.classList.contains('hidden'));
    console.log('ADS crosshair hidden:', chHidden);
    if (!chHidden) throw new Error('Expected hipfire crosshair to be hidden while aiming down sights!');
    await p1.screenshot({ path: path.join(outDir, 'closeup-ads-carbine.png') });

    // Capture Shotgun ADS iron sight!
    hostP.primary = 'shotgun';
    hostP.ammo[0] = 6;
    await sleep(500);
    await p1.screenshot({ path: path.join(outDir, 'closeup-ads-shotgun.png') });

    // Capture SMG ADS reflex sight!
    hostP.primary = 'smg';
    hostP.ammo[0] = 32;
    await sleep(500);
    await p1.screenshot({ path: path.join(outDir, 'closeup-ads-smg.png') });

    // Capture Sniper scoped ADS telescopic reticle!
    hostP.primary = 'sniper';
    hostP.ammo[0] = 5;
    await sleep(550);
    const scopeVisible = await p1.evaluate(() => !document.getElementById('hud-sniper-scope')!.classList.contains('hidden'));
    const scopeChHidden = await p1.evaluate(() => document.getElementById('hud-crosshair')!.classList.contains('hidden'));
    console.log('Sniper scope visible:', scopeVisible, 'crosshair hidden:', scopeChHidden);
    if (!scopeVisible) throw new Error('Expected #hud-sniper-scope to be visible when scoped with Sniper!');
    if (!scopeChHidden) throw new Error('Expected hipfire crosshair to be hidden while scoped with Sniper!');
    await p1.screenshot({ path: path.join(outDir, 'closeup-ads-sniper-scope.png') });

    await p1.evaluate(() => {
      window.dispatchEvent(new MouseEvent('mouseup', { button: 2, bubbles: true }));
    });
    await sleep(450);
    // Capture Sniper hipfire viewmodel + fire supersonic bolt tracer!
    await p1.screenshot({ path: path.join(outDir, 'closeup-sniper.png') });
    await p1.evaluate(() => {
      document.getElementById('game-canvas')!.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
    });
    await sleep(80);
    await p1.screenshot({ path: path.join(outDir, 'closeup-sniper-fire.png') });
    await p1.evaluate(() => {
      window.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }));
    });

    if (errors.length > 0) throw new Error(`Errors: ${errors.join('; ')}`);
    console.log('Showcase capture complete!');
  } finally {
    await b1.close();
    await b2.close();
    await srv.stop();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
