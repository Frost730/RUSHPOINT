import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { PlayerAssets } from '../../src/client/modelAssets.js';
import { buildDetailedWeapon } from '../../src/client/weaponMeshes.js';
import { Viewmodel } from '../../src/client/viewmodel.js';

test('near and distant weapons share buffers while keeping independent draw ranges', () => {
  const assets = new PlayerAssets();
  const gun = assets.weapon('carbine');
  assert.equal(assets.weapon('carbine'), gun);
  assert.notEqual(assets.weapon('smg'), gun);
  assert.equal(gun.near.index, gun.far.index);
  for (const [key, attribute] of Object.entries(gun.near.attributes)) {
    assert.equal(gun.far.getAttribute(key), attribute);
  }
  assert.ok(gun.far.drawRange.count > 0 && gun.far.drawRange.count < gun.near.index!.count);
  assert.equal(gun.near.drawRange.count, Infinity);

  const owned = [gun.near, gun.far, assets.material, assets.material.roughnessMap!, ...assets.weapons.list];
  const disposed = new Set<unknown>();
  for (const item of owned) item.addEventListener('dispose', () => disposed.add(item));
  const view = new Viewmodel(false, assets.weapons.mats);
  view.setWeapon('pistol');
  view.setWeapon('carbine');
  view.dispose();
  assert.equal(disposed.size, 0, 'Shared assets must survive individual model disposal');
  assets.dispose();
  assert.equal(disposed.size, owned.length);
});

test('batching preserves animated weapon parts and tracks every live mesh for disposal', () => {
  const assets = new PlayerAssets();
  const joints = {
    carbine: ['magPart'], smg: ['magPart'], shotgun: ['pumpPart'],
    sniper: ['boltPart', 'magPart'], pistol: ['slidePart', 'magPart'],
  } as const;
  for (const id of Object.keys(joints) as (keyof typeof joints)[]) {
    const weapon = buildDetailedWeapon(id, assets.weapons.mats);
    for (const key of joints[id]) {
      const pivot = weapon[key];
      assert.ok(pivot && pivot.parent === weapon.group && pivot.children.length > 0, id + ' ' + key);
    }
    const tracked = new Set(weapon.geos);
    weapon.group.traverse(node => {
      if (node instanceof THREE.Mesh) assert.ok(tracked.delete(node.geometry), id);
    });
    assert.equal(tracked.size, 0, id + ' retains unused geometry');
    for (const geometry of weapon.geos) geometry.dispose();
  }
  assets.dispose();
});

test('scoping hides the gun and flash without removing the point light from the scene', () => {
  const assets = new PlayerAssets();
  const view = new Viewmodel(true, assets.weapons.mats);
  const light = view.root.getObjectByProperty('isPointLight', true) as THREE.PointLight;
  assert.ok(light);
  view.setWeapon('sniper');
  const frame = {
    ads: true, reloading: false, reloadPct: 0, empty: false, sprinting: false,
    reducedMotion: false, groundSpeed: 0, strafeSpeed: 0, yaw: 0, pitch: 0,
  };
  for (let i = 0; i < 60; i++) view.update(1 / 60, frame);
  view.triggerFire();
  view.update(1 / 60, frame);
  const visible = new Set<THREE.Object3D>();
  view.root.traverseVisible(node => visible.add(node));
  assert.ok(visible.has(light));
  assert.equal(light.intensity, 0);
  assert.ok(![...visible].some(node => node instanceof THREE.Mesh));

  frame.ads = false;
  view.update(1 / 60, frame);
  assert.equal(view.scoped, true, 'Scope stays visible while the gun is hidden on exit');
  for (let i = 0; i < 60; i++) view.update(1 / 60, frame);
  assert.equal(view.scoped, false);
  view.triggerFire();
  view.update(1 / 60, frame);
  assert.ok(light.intensity > 0);
  for (let i = 0; i < 10; i++) view.update(1 / 60, frame);
  assert.equal(light.intensity, 0);
  view.dispose();
  assets.dispose();
});
