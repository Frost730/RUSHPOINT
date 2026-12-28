import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { createRushpointServer } from '../../src/server/server.js';
import { discoverLanInterfaces } from '../../src/server/networkUtils.js';
import { WEAPONS } from '../../src/shared/weapons.js';

function findSystemChrome(): string | undefined {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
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
  const bDesk = await chromium.launch(launchOpts);
  const bPhone = await chromium.launch(launchOpts);
  const errors: string[] = [];

  try {
    const desk = await (await bDesk.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
    const phone = await (
      await bPhone.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
    ).newPage();
    desk.on('pageerror', (e) => errors.push(`desk:${e}`));
    phone.on('pageerror', (e) => errors.push(`phone:${e}`));

    // --- 1. Desktop Settings UI + Persistence + Canvas Render Scale ---
    await desk.goto(hostUrl, { waitUntil: 'networkidle' });
    await desk.click('#btn-open-settings');
    await desk.waitForSelector('.settings-panel');
    await sleep(250);
    assert.ok(await desk.locator('.settings-panel').evaluate(panel =>
      panel.scrollWidth <= panel.clientWidth && panel.scrollHeight <= panel.clientHeight
    ), 'Desktop settings should fit at 1280×720');
    await desk.screenshot({ path: path.join(outDir, 'settings-desktop.png') });

    const setRange = async (page: typeof desk, id: string, val: string) => {
      await page.evaluate(
        ({ id, val }) => {
          const el = document.getElementById(id) as HTMLInputElement;
          el.value = val;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        },
        { id, val }
      );
    };

    const canvasBefore = await desk.evaluate(() => {
      const c = document.getElementById('game-canvas') as HTMLCanvasElement;
      return { w: c.width, h: c.height };
    });
    await setRange(desk, 'set-rs', '0.5');
    await sleep(150);
    const canvasAfter = await desk.evaluate(() => {
      const c = document.getElementById('game-canvas') as HTMLCanvasElement;
      return { w: c.width, h: c.height };
    });
    assert.ok(canvasAfter.w < canvasBefore.w, `Expected renderScale=0.5 to shrink canvas backing width (${canvasBefore.w} -> ${canvasAfter.w})`);

    // Toggle every remaining setting
    await setRange(desk, 'set-vol', '0.45');
    await desk.click('#btn-test-sound');
    await setRange(desk, 'set-fov', '94');
    await desk.selectOption('#set-quality', 'high');
    await desk.selectOption('#set-fps', '90');
    await desk.check('#set-adaptive');
    await desk.selectOption('#set-input', 'desktop');
    await setRange(desk, 'set-sens', '1.65');
    await setRange(desk, 'set-tl', '1.45');
    await setRange(desk, 'set-ta', '1.15');
    await setRange(desk, 'set-bs', '1.2');
    await setRange(desk, 'set-op', '0.65');
    await desk.check('#set-left-fire');
    await desk.check('#set-reduced');
    await desk.uncheck('#set-ambience');
    await desk.check('#set-perf');
    await desk.click('#btn-close-settings');

    // Reload and verify ALL persisted identically
    await desk.reload({ waitUntil: 'networkidle' });
    const stored = await desk.evaluate(() => JSON.parse(localStorage.getItem('rushpoint_settings_v1') || '{}'));
    assert.equal(stored.volume, 0.45);
    assert.equal(stored.fov, 94);
    assert.equal(stored.quality, 'high');
    assert.equal(stored.renderScale, 0.5);
    assert.equal(stored.frameLimit, 90);
    assert.equal(stored.adaptiveResolution, true);
    assert.equal(stored.inputMode, 'desktop');
    assert.equal(stored.sensitivity, 1.65);
    assert.equal(stored.touchLookSens, 1.45);
    assert.equal(stored.touchAimSens, 1.15);
    assert.equal(stored.buttonScale, 1.2);
    assert.equal(stored.touchOpacity, 0.65);
    assert.equal(stored.leftFireButton, true);
    assert.equal(stored.reducedMotion, true);
    assert.equal(stored.mapAmbience, false);
    assert.equal(stored.showPerf, true);
    console.log('Settings persistence & renderScale verified OK!');

    // Reset Defaults check (preserves nickname & primary)
    await desk.fill('#input-nick', 'Tester');
    await desk.click('#btn-open-settings');
    await desk.click('#btn-reset-settings');
    await sleep(150);
    const resetStored = await desk.evaluate(() => JSON.parse(localStorage.getItem('rushpoint_settings_v1') || '{}'));
    assert.equal(resetStored.fov, 82);
    assert.equal(resetStored.mapAmbience, true);
    assert.equal(resetStored.frameLimit, 0);
    assert.equal(resetStored.adaptiveResolution, false);
    assert.equal(resetStored.leftFireButton, false);
    assert.equal(resetStored.showPerf, false);
    assert.equal(resetStored.touchOpacity, 0.9);
    await desk.click('#btn-close-settings');
    // Restore desktop settings defaults for match creation below
    await desk.click('#btn-open-settings');
    await desk.check('#set-perf');
    await desk.click('#btn-close-settings');

    // --- 2. Mobile Phone Touch Settings + Interactive HUD Editor Drag & Drop + Live Match Verification ---
    await phone.goto(hostUrl, { waitUntil: 'networkidle' });
    await phone.click('#btn-open-settings');
    await phone.waitForSelector('.settings-panel');
    assert.ok(await phone.locator('.settings-panel').evaluate(panel =>
      panel.scrollWidth <= panel.clientWidth
    ), 'Landscape settings should fit without horizontal scrolling');
    await phone.check('#set-left-fire');
    await phone.selectOption('#set-fps', '30');
    await phone.check('#set-adaptive');
    await phone.check('#set-reduced');
    await phone.check('#set-perf');
    await setRange(phone, 'set-op', '0.8');
    await sleep(250);
    await phone.screenshot({ path: path.join(outDir, 'settings-phone.png') });

    // Open Touch HUD Customizer
    await phone.click('#btn-customize-hud');
    await phone.waitForSelector('#hud-editor-overlay:not(.hidden)');
    await sleep(250);

    // Drag FIRE button leftward & up, bump its size to 130%
    const dragItem = async (id: string, toX: number, toY: number) => {
      const box = (await phone.locator(`[data-hud-id="${id}"]`).boundingBox())!;
      const sx = box.x + box.width / 2;
      const sy = box.y + box.height / 2;
      await phone.mouse.move(sx, sy);
      await phone.mouse.down();
      await phone.mouse.move(toX, toY, { steps: 8 });
      await phone.mouse.up();
    };
    await dragItem('fireRight', 740, 290);
    await setRange(phone, 'hud-ed-size', '1.3');
    await dragItem('jump', 765, 165);
    await dragItem('crouch', 595, 225);
    await dragItem('aim', 565, 315);
    // Select FIRE L and ensure toolbar toggle enables/disables cleanly without overflowing 844px
    await phone.click('[data-hud-id="fireLeft"]');
    await phone.waitForSelector('#hud-ed-toggle-fire:not(.hidden)');
    const barBox = (await phone.locator('#hud-editor-bar').boundingBox())!;
    assert.ok(barBox.x >= 0 && barBox.x + barBox.width <= 844, `Toolbar overflowed 844px: ${barBox.x}..${barBox.x + barBox.width}`);
    await sleep(200);
    await phone.screenshot({ path: path.join(outDir, 'hud-editor-phone.png') });
    // Toggle FIRE L OFF then back ON in editor, verify label updates
    const beforeLbl = (await phone.locator('#hud-ed-toggle-fire').textContent())!.trim();
    await phone.click('#hud-ed-toggle-fire');
    const afterLbl = (await phone.locator('#hud-ed-toggle-fire').textContent())!.trim();
    assert.notEqual(beforeLbl, afterLbl, 'Expected HUD editor fire toggle to flip ON/OFF');
    await phone.click('#hud-ed-toggle-fire');

    // Save Layout
    await phone.click('#hud-ed-save');
    await phone.click('#btn-close-settings');

    // Verify hudLayout saved in localStorage
    const phoneStored = await phone.evaluate(() => JSON.parse(localStorage.getItem('rushpoint_settings_v1') || '{}'));
    assert.ok(phoneStored.hudLayout?.fireRight, 'Expected fireRight layout saved');
    assert.equal(phoneStored.hudLayout.fireRight.scale, 1.3);
    assert.ok(phoneStored.hudLayout.fireRight.x > 0.78 && phoneStored.hudLayout.fireRight.x < 0.94);

    // Launch a real 1v1 match so we verify the live customized touch buttons + Left Fire + FPS/Ping + Opacity!
    await desk.fill('#input-nick', 'HostD');
    await desk.click('#btn-create-room');
    await desk.waitForSelector('.lobby-code');
    const code = (await desk.locator('.lobby-code').textContent())!.trim();

    await phone.goto(`${hostUrl}/?room=${code}`, { waitUntil: 'networkidle' });
    await phone.fill('#input-nick', 'PhoneP');
    await phone.click('#btn-do-join');
    await phone.waitForSelector('.lobby-code');

    await desk.click('#btn-toggle-ready');
    await phone.click('#btn-toggle-ready');
    await desk.waitForSelector('#btn-start-match:not([disabled])');
    await desk.click('#btn-start-match');
    await phone.waitForSelector('#hud-layer:not(.hidden)');
    await desk.waitForSelector('#hud-layer:not(.hidden)');
    await sleep(3900);

    // Check live applied positions & visibility in match
    const liveCheck = await phone.evaluate(() => {
      const fireR = document.getElementById('touch-fire-right')!.getBoundingClientRect();
      const fireL = document.getElementById('touch-fire-left')!;
      const perf = document.getElementById('hud-perf')!;
      const jump = document.getElementById('touch-jump')!.getBoundingClientRect();
      return {
        fireRCx: fireR.left + fireR.width / 2,
        fireRCy: fireR.top + fireR.height / 2,
        fireRW: fireR.width,
        jumpCx: jump.left + jump.width / 2,
        jumpCy: jump.top + jump.height / 2,
        leftFireVisible: !fireL.classList.contains('hidden'),
        perfVisible: !perf.classList.contains('hidden'),
        opacity: getComputedStyle(document.getElementById('touch-fire-right')!).opacity,
      };
    });
    console.log('Live custom HUD check:', liveCheck);
    assert.ok(Math.abs(liveCheck.fireRCx - 740) < 28, `fireRight X mismatch: ${liveCheck.fireRCx}`);
    assert.ok(Math.abs(liveCheck.fireRCy - 290) < 28, `fireRight Y mismatch: ${liveCheck.fireRCy}`);
    assert.ok(liveCheck.fireRW > 110, `Expected scaled fireRight width > 110, got ${liveCheck.fireRW}`);
    assert.equal(liveCheck.leftFireVisible, true, 'Expected Left Fire button visible');
    assert.equal(liveCheck.perfVisible, true, 'Expected FPS/Ping overlay visible');
    const perf = await phone.locator('#hud-perf').innerText();
    assert.match(perf, /\d+ FPS .*\d+×\d+/, 'Adaptive mode should report the drawing buffer dimensions');
    assert.ok(parseInt(perf, 10) <= 31, 'The counter should count rendered frames at the selected limit');
    assert.ok(Math.abs(Number(liveCheck.opacity) - 0.8) < 0.05, `Expected opacity ~0.8, got ${liveCheck.opacity}`);

    await phone.screenshot({ path: path.join(outDir, 'phone-custom-hud-match.png') });

    // Only right fire supports aiming by dragging. Both buttons still apply weapon recoil.
    const room = srv.roomManager.rooms.get(code)!;
    const phoneP = Array.from(room.players.values()).find((p) => p.name === 'PhoneP')!;
    const dragTouchButton = async (id: string) => {
      const cdp = await phone.context().newCDPSession(phone);
      const box = (await phone.locator(`#${id}`).boundingBox())!;
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 1, x, y }] });
      await sleep(60);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ id: 1, x: x + 90, y }] });
      await sleep(80);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(200);
      await cdp.detach();
    };
    const yawBeforeL = phoneP.yaw;
    const pitchBeforeL = phoneP.pitch;
    const shotsBeforeL = phoneP.shotSeq;
    await dragTouchButton('touch-fire-left');
    const yawAfterL = phoneP.yaw;
    const shots = phoneP.shotSeq - shotsBeforeL;
    const weapon = WEAPONS[phoneP.primary];
    assert.ok(shots > 0 && phoneP.pitch > pitchBeforeL, 'Reduced Motion must preserve aiming recoil');
    const yawDelta = Math.abs(Math.atan2(Math.sin(yawAfterL - yawBeforeL), Math.cos(yawAfterL - yawBeforeL)));
    assert.ok(yawDelta <= shots * weapon.recoilYawRad * 0.5 + 0.001, 'Left fire drag exceeded weapon recoil');
    const yawBeforeR = phoneP.yaw;
    await dragTouchButton('touch-fire-right');
    const yawAfterR = phoneP.yaw;
    assert.ok(Math.abs(yawAfterR - yawBeforeR) > 0.15, `Right fire button MUST aim while shooting (delta=${(yawAfterR - yawBeforeR).toFixed(3)})`);
    console.log(`Shoot+aim check OK: leftYawDelta=${(yawAfterL - yawBeforeL).toFixed(3)} rad, rightYawDelta=${(yawAfterR - yawBeforeR).toFixed(3)} rad`);

    // Verify toggling Right Fire OFF inside HUD editor hides #touch-fire-right in live match!
    await phone.tap('#touch-menu');
    await phone.waitForSelector('#btn-pause-settings');
    await phone.click('#btn-pause-settings');
    await phone.click('#btn-customize-hud');
    await phone.waitForSelector('#hud-editor-overlay:not(.hidden)');
    await phone.click('[data-hud-id="fireRight"]');
    await phone.click('#hud-ed-toggle-fire'); // turns Right Fire OFF
    await phone.click('#hud-ed-save');
    await phone.click('#btn-close-settings');
    await phone.click('#btn-pause-resume');
    const rightHidden = await phone.evaluate(() => document.getElementById('touch-fire-right')!.classList.contains('hidden'));
    assert.equal(rightHidden, true, 'Expected right fire button hidden after turning it OFF in HUD editor');
    console.log('Right fire button disable toggle verified OK!');

    // Check left-handed joystick mirroring (move joy to right half > 0.5 and verify moveZone flips to right)
    await phone.tap('#touch-menu');
    await phone.waitForSelector('#btn-pause-settings');
    await phone.click('#btn-pause-settings');
    await phone.click('#btn-customize-hud');
    await phone.waitForSelector('#hud-editor-overlay:not(.hidden)');
    await dragItem('joy', 700, 270);
    await phone.click('#hud-ed-save');
    const mirroredRight = await phone.evaluate(() => document.getElementById('touch-move-zone')!.style.right);
    assert.equal(mirroredRight, '0px', `Expected left-handed moveZone mirrored to right: 0px, got "${mirroredRight}"`);
    console.log('Left-handed joystick mirroring verified OK!');

    if (errors.length > 0) throw new Error(`Page errors: ${errors.join('; ')}`);
    console.log('All settings & mobile HUD customizer tests passed!');
  } finally {
    await bDesk.close();
    await bPhone.close();
    await srv.stop();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
