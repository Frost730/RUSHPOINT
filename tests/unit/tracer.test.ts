import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PlayerAssets } from '../../src/client/modelAssets.js';
import { TracerBoltFX, TRACER_LENGTH } from '../../src/client/tracer.js';
import { Viewmodel } from '../../src/client/viewmodel.js';

const forward = new THREE.Vector3(0, 0, -1);
const hit = new THREE.Vector3(0, 1.5, -35);

function vertex(bolt: TracerBoltFX, i: number): THREE.Vector3 {
  return new THREE.Vector3().fromBufferAttribute(bolt.trailLine.geometry.getAttribute('position'), i);
}

function tip(bolt: TracerBoltFX, side: -1 | 1): THREE.Vector3 {
  return new THREE.Vector3(0, 0, side * TRACER_LENGTH * bolt.mesh.scale.z / 2)
    .applyQuaternion(bolt.mesh.quaternion).add(bolt.mesh.position);
}

test('first drawn bolt and trail match the moving muzzle, including recoil and sprint recovery', () => {
  const assets = new PlayerAssets();
  const view = new Viewmodel(false, assets.weapons.mats);
  const camera = new THREE.PerspectiveCamera();
  camera.add(view.root);
  const bolt = new TracerBoltFX(new THREE.Group());
  for (const weapon of ['carbine', 'smg', 'shotgun', 'sniper', 'pistol'] as const) {
    const frame = { ads: false, reloading: false, reloadPct: 0, empty: false, sprinting: true,
      reducedMotion: false, groundSpeed: 8.6, strafeSpeed: 0, yaw: 0, pitch: 0 };
    view.setWeapon(weapon);
    for (let i = 0; i < 15; i++) view.update(1 / 60, frame);
    view.triggerFire();
    bolt.reset(weapon, null, hit, true, false);
    // Two simulation ticks without a draw must not skip the launch.
    assert.ok(bolt.advance(1 / 60, weapon));
    assert.ok(bolt.advance(1 / 60, weapon));
    frame.sprinting = false;
    frame.strafeSpeed = 6;
    for (let i = 0; i < 4; i++) {
      camera.position.set(i * 0.1, 1.5, -i * 0.04);
      view.update(1 / 60, frame);
      const muzzle = view.getMuzzleWorldPosition();
      bolt.draw(muzzle, forward);
      assert.ok(bolt.mesh.visible && bolt.trailLine.visible);
      assert.ok(vertex(bolt, 0).distanceTo(muzzle) < 1e-5);
      assert.ok(vertex(bolt, 1).distanceTo(hit) < 1e-5);
      if (i === 0) assert.ok(tip(bolt, -1).distanceTo(muzzle) < 1e-5);
      const ray = new THREE.Line3(muzzle, hit);
      assert.ok(ray.closestPointToPoint(bolt.mesh.position, true, new THREE.Vector3()).distanceTo(bolt.mesh.position) < 1e-5);
      bolt.advance(1 / 60, weapon);
    }
  }
  view.dispose();
  assets.dispose();
});

test('the trail fades before the next shot, and swaps or death retire the local effect', () => {
  const bolt = new TracerBoltFX(new THREE.Group());
  const muzzle = new THREE.Vector3(0, 1.5, 0);
  bolt.reset('carbine', null, hit, true, false);
  bolt.draw(muzzle, forward);
  bolt.advance(0.105, 'carbine');
  bolt.draw(muzzle.clone().setX(2), forward);
  assert.ok(!bolt.trailLine.visible && bolt.mesh.visible);
  assert.equal(bolt.mesh.position.x, 0);
  assert.equal(bolt.advance(0, 'pistol'), false);
  assert.equal(bolt.advance(0, null), false);

  bolt.reset('smg', muzzle, hit, false, false);
  assert.ok(bolt.advance(0.02, 'pistol'));
  bolt.draw(new THREE.Vector3(4, 0, 0), forward);
  assert.ok(bolt.trailLine.visible);
  assert.deepEqual(vertex(bolt, 0), muzzle);
  assert.equal(bolt.mesh.position.x, 0);
});

test('a close wall clips the bolt and a hit behind the barrel cannot fire backwards', () => {
  const bolt = new TracerBoltFX(new THREE.Group());
  const muzzle = new THREE.Vector3();
  const wall = new THREE.Vector3(0, 0, -0.15);
  bolt.reset('sniper', null, wall, true, false);
  bolt.draw(muzzle, forward);
  assert.ok(tip(bolt, 1).distanceTo(wall) < 1e-5);
  assert.ok(tip(bolt, -1).distanceTo(muzzle) < 1e-5);
  bolt.reset('sniper', null, new THREE.Vector3(0, 0, 0.3), true, false);
  bolt.draw(muzzle, forward);
  assert.equal(bolt.trailLine.visible || bolt.mesh.visible, false);
});
