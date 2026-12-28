import assert from 'node:assert/strict';
import test from 'node:test';
import { PlayerAssets } from '../../src/client/modelAssets.js';
import { Viewmodel } from '../../src/client/viewmodel.js';
import { WeaponMotion, type WeaponFrame } from '../../src/client/weaponMotion.js';
import { INDEX_TO_WEAPON, WEAPONS } from '../../src/shared/weapons.js';

const idle: WeaponFrame = {
  ads: false, reloading: false, reloadPct: 0, empty: false, sprinting: false,
  reducedMotion: false, groundSpeed: 0, strafeSpeed: 0, yaw: 0, pitch: 0,
};
const aim = { ...idle, ads: true };

function close(actual: number, expected: number): void {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} != ${expected}`);
}

function advance(m: WeaponMotion, seconds: number, fps: number, frame: WeaponFrame): void {
  for (let t = 0; t < seconds; t += 1 / fps) m.update(Math.min(1 / fps, seconds - t), frame);
}

for (const id of INDEX_TO_WEAPON) {
  test(id + ' zooms with the sights and reverses at a partial aim at 30–120 Hz', () => {
    const w = WEAPONS[id];
    const m = new WeaponMotion();
    for (const fps of [30, 45, 60, 120]) {
      m.reset(id);
      advance(m, w.adsTimeSec / 2, fps, aim);
      close(m.ads, 0.5);
      close(m.zoom, (1 + w.adsFovMult) / 2);
      advance(m, w.adsTimeSec / 2, fps, idle);
      close(m.ads, 0);
      advance(m, w.adsTimeSec, fps, aim);
      close(m.ads, 1);
      close(m.zoom, w.adsFovMult);
      assert.equal(m.scoped, id === 'sniper');
      advance(m, w.adsTimeSec, fps, { ...aim, reloading: true });
      close(m.zoom, 1);
      assert.equal(m.scoped, false);
    }
  });
}

test('recoil recovery follows elapsed time and reduced motion suppresses cosmetic sway', () => {
  const m = new WeaponMotion();
  const moving = { ...idle, groundSpeed: 5, strafeSpeed: 3, yaw: 0.2, pitch: 0.1 };
  m.update(0.016, idle);
  m.fire();
  m.update(0.04, moving);
  assert.ok(m.swayX !== 0 && m.swayY !== 0 && m.lean !== 0);
  const kick = m.kick;
  assert.ok(kick > 0 && kick < 1);
  m.fire();
  advance(m, 0.04, 120, moving);
  close(m.kick, kick);
  m.fire();
  m.update(0.04, { ...moving, reducedMotion: true });
  assert.ok(m.kick < kick);
  for (const value of [m.swayX, m.swayY, m.lean, m.roll]) close(value, 0);
  advance(m, 1, 60, idle);
  close(m.kick, 0);
  close(m.swayX, 0);
  close(m.swayY, 0);
  advance(m, 0.3, 60, { ...moving, ads: true });
  close(m.lean, 0);
  close(m.swayX, 0);
  close(m.swayY, 0);
});

test('reload motion advances between snapshots, stops on a network stall and resets on cancellation', () => {
  const m = new WeaponMotion();
  const frame = { ...idle, reloading: true, reloadPct: 22 };
  m.update(0.016, frame);
  close(m.reload, 0.22);
  m.update(0.016, frame);
  assert.ok(m.reload > 0.22);
  advance(m, 1, 60, frame);
  assert.ok(m.reload < 0.28);
  m.update(0.016, { ...frame, reloadPct: 75 });
  close(m.reload, 0.75);
  m.update(0.016, idle);
  close(m.reload, 0);
});

test('draw lowers the old gun first and a confirmed shot or respawn cancels stale motion', () => {
  const m = new WeaponMotion();
  m.reset('sniper');
  advance(m, 0.3, 60, aim);
  m.swap('pistol');
  const duration = WEAPONS.pistol.swapInSec;
  m.update(duration * 0.25, idle);
  assert.equal(m.weapon, 'sniper');
  assert.ok(m.dip > 0.95 && !m.scoped);
  m.update(duration * 0.25, idle);
  assert.equal(m.weapon, 'pistol');
  assert.ok(m.dip > 0 && m.dip < 1);
  m.update(duration * 0.5, idle);
  close(m.dip, 0);
  m.swap('shotgun');
  m.fire();
  assert.equal(m.weapon, 'shotgun');
  close(m.dip, 0);
  m.update(0.016, idle);
  assert.ok(m.kick > 0);
  m.reset('shotgun');
  m.update(0.016, idle);
  close(m.kick, 0);
  close(m.ads, 0);
});

test('manual actions eject once during extraction, never on a swap or an unrelated reload', () => {
  const assets = new PlayerAssets();
  const view = new Viewmodel(false, assets.weapons.mats);
  for (const id of ['shotgun', 'sniper'] as const) {
    for (const fps of [30, 60, 120]) {
      view.setWeapon(id);
      view.triggerFire();
      const cases: number[] = [];
      for (let i = 1; i <= fps * WEAPONS[id].fireIntervalSec; i++) {
        if (view.update(1 / fps, idle)) cases.push(i / fps);
      }
      assert.equal(cases.length, 1);
      assert.ok(id === 'shotgun' ? cases[0] > 0.30 && cases[0] < 0.40 : cases[0] > 0.45 && cases[0] < 0.57);
      view.triggerFire();
      view.setWeapon('pistol', true);
      for (let i = 0; i < fps; i++) assert.equal(view.update(1 / fps, idle), false);
      view.setWeapon(id);
      for (let i = 0; i < 100; i++) {
        assert.equal(view.update(WEAPONS[id].reloadSec / 100, { ...idle, reloading: true, reloadPct: i }), false);
      }
    }
  }
  view.dispose();
  assets.dispose();
});
