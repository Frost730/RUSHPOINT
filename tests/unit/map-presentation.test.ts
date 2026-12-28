import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { MAP_LIST } from '../../src/shared/maps/index.js';
import { MAP_AMBIENCE, spatialCue } from '../../src/client/mapAudio.js';
import { contactShadows } from '../../src/client/world.js';
import { PlayerAssets } from '../../src/client/modelAssets.js';
import { Viewmodel } from '../../src/client/viewmodel.js';

test('remote cues follow yaw, elevation, rear direction and cover even at arm’s length', () => {
  const right = spatialCue(0.4, 0, 0, 0, false);
  assert.ok(right.pan > 0.8);
  assert.ok(spatialCue(0.4, 0, 0, Math.PI, false).pan < -0.8);
  assert.ok(spatialCue(0, 0, -3, Math.PI / 2, false).pan > 0.8);
  const above = spatialCue(0.4, 5, 0, 0, true);
  assert.ok(above.pan < 0.1 && above.distance > 5 && above.occluded);
  assert.equal(spatialCue(0, 0, 0, 0, false).pan, 0);
  const front = spatialCue(0, 0, -5, 0, false);
  assert.ok(spatialCue(0, 0, 5, 0, false).cutoff < front.cutoff);
  assert.ok(spatialCue(0, 0, -35, 0, false).cutoff < front.cutoff);
});

test('every map has its own sound and floor shading only follows active cover', () => {
  const presets = new Set(MAP_LIST.map(def => JSON.stringify(MAP_AMBIENCE[def.id])));
  assert.equal(presets.size, MAP_LIST.length);
  for (const def of MAP_LIST) {
    for (const small of [true, false]) {
      const geo = contactShadows(def, small);
      const p = geo.getAttribute('position');
      const colors = geo.getAttribute('color');
      const index = geo.getIndex()!;
      assert.ok(p.count > 0 && p.count === colors.count);
      for (let i = 0; i < index.count; i += 3) {
        const [a, b, c] = [0, 1, 2].map(j => new THREE.Vector3().fromBufferAttribute(p, index.getX(i + j)));
        assert.ok(b.sub(a).cross(c.sub(a)).y > 0, def.id + ' shadow faces up');
      }
      const cover = def.boxes.filter(b => (small || !b.gateForSmallTeams) &&
        b.solid !== false && b.y <= 0.02 && b.y + b.h >= 0.3);
      assert.equal(p.count, cover.length * 12);
      for (let i = 0; i < p.count; i += 12) {
        assert.ok(colors.getW(i) > colors.getW(i + 4));
        assert.equal(colors.getW(i + 8), 0);
      }
      geo.dispose();
    }
  }
});

test('muzzle flashes fade, respect reduced motion and follow runtime quality switches', () => {
  const assets = new PlayerAssets();
  const view = new Viewmodel(false, assets.weapons.mats);
  view.setPointLight(true);
  view.setPointLight(true);
  const light = view.root.getObjectByProperty('isPointLight', true) as THREE.PointLight;
  assert.ok(light);
  const frame = {
    ads: false, reloading: false, reloadPct: 0, empty: false, sprinting: false,
    reducedMotion: false, groundSpeed: 0, strafeSpeed: 0, yaw: 0, pitch: 0,
  };
  for (const weapon of ['carbine', 'smg', 'shotgun', 'sniper', 'pistol'] as const) {
    view.setWeapon(weapon);
    view.triggerFire();
    view.update(0.016, frame);
    const peak = light.intensity, radius = view.flash.scale.x;
    assert.ok(view.flash.visible && peak > 0);
    view.update(0.033, frame);
    assert.ok(light.intensity < peak && view.flash.scale.x < radius);
    view.update(0.05, frame);
    assert.ok(!view.flash.visible && light.intensity === 0);
    view.triggerFire();
    view.update(0.016, { ...frame, reducedMotion: true });
    assert.ok(view.flash.scale.x < radius / 2 && light.intensity === 0);
    view.update(1, { ...frame, ads: true });
    view.triggerFire();
    view.update(0.016, { ...frame, ads: true });
    assert.ok(!view.flash.visible || view.flash.scale.x < radius / 2);
  }
  // Death must hide the weapon and stop an active flash without changing
  // the lights visible to the renderer. Respawning restores the meshes.
  view.setWeapon('carbine');
  view.triggerFire();
  view.update(0.016, frame);
  assert.ok(light.intensity > 0);
  view.update(0.016, frame, false);
  const visible: THREE.Object3D[] = [];
  view.root.traverseVisible(obj => visible.push(obj));
  assert.ok(visible.includes(light));
  assert.ok(!visible.some(obj => obj instanceof THREE.Mesh));
  assert.equal(light.intensity, 0);
  assert.equal(view.flash.visible, false);
  view.update(1, frame, true);
  assert.ok(view.flash.parent!.visible);
  view.setPointLight(false);
  assert.equal(view.root.getObjectByProperty('isPointLight', true), undefined);
  view.dispose();
  assets.dispose();
});
