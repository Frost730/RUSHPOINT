import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { damageBearing, friendlyHit } from '../../src/client/combatHud.js';
import { ImpactEffects, impactFinish } from '../../src/client/impactEffects.js';
import { MAPS } from '../../src/shared/maps/index.js';
import { findWorldSurface, getCompiledMap } from '../../src/shared/physics.js';

test('damage bearings point to the source as the camera turns', () => {
  assert.equal(damageBearing(0, -2), 0);
  assert.equal(damageBearing(2, 0), Math.PI / 2);
  assert.equal(damageBearing(-2, 0), -Math.PI / 2);
  assert.equal(damageBearing(0, 2), Math.PI);
  assert.equal(damageBearing(0, 0), null);
  const yaw = Math.PI / 2;
  assert.equal(damageBearing(-2, 0)! + yaw, 0);
  assert.equal(Math.sin(damageBearing(0, -2)! + yaw), 1);
});

test('friendly fire warnings require a matching team in a team match', () => {
  const room = { mode: 'tdm', friendlyFire: true, players: [
    { id: 1, team: 0 }, { id: 2, team: 0 }, { id: 3, team: 1 },
  ] } as NonNullable<Parameters<typeof friendlyHit>[0]>;
  assert.ok(friendlyHit(room, 1, 2));
  assert.ok(!friendlyHit(room, 1, 3));
  assert.ok(!friendlyHit(room, 1, 9));
  assert.ok(!friendlyHit({ ...room, mode: 'ffa' }, 1, 2));
  assert.ok(!friendlyHit({ ...room, friendlyFire: false }, 1, 2));
});

const map = getCompiledMap(MAPS['net-yard'], 1);
const normal: [number, number, number] = [0, 0, 0];

test('world surface queries return the finish of the actual floor, cover or ramp', () => {
  assert.equal(findWorldSurface(map, 0, 0, 12.6, 0, -1, 0, normal), 'concrete');
  assert.deepEqual(normal, [0, 1, 0]);
  assert.equal(findWorldSurface(map, -13.7, 1, -0.4, 1, 0, 0, normal), 'crate_ivory');
  assert.deepEqual(normal, [-1, 0, 0]);
  const docks = getCompiledMap(MAPS['drydock-six'], 1);
  const ramp = docks.rampTris[0];
  const center = (axis: number) => (ramp.v0[axis] + ramp.v1[axis] + ramp.v2[axis]) / 3;
  assert.equal(findWorldSurface(docks, center(0), center(1), center(2), 0, -1, 0, normal), 'metal');
  assert.ok(normal[1] > 0);
  assert.equal(findWorldSurface(map, 0, 3, 12.6, 0, -1, 0, normal), null);
  assert.equal(impactFinish('crate_teal'), 'wood');
  assert.equal(impactFinish('gantry_yellow'), 'steel');
  assert.equal(impactFinish('terracotta'), 'sand');
  assert.equal(impactFinish('grass'), 'turf');
});

test('impacts stay bounded, expire and never mark open air, players or shields', () => {
  const fx = new ImpactEffects();
  const point = new THREE.Vector3(0, 0, 12.6);
  const dir = new THREE.Vector3(0, -1, 0);
  const meshes = fx.group.children as THREE.InstancedMesh[];
  const counts = () => meshes.map(m => m.count);
  fx.hit(map, point, dir, 0, false, false);
  fx.update(0.01);
  assert.deepEqual(counts(), [0, 0, 0]);
  for (const kind of [2, 3, 4]) {
    fx.hit(map, point, dir, kind, false, false);
    fx.update(0.01);
    assert.deepEqual(counts(), [kind === 3 ? 6 : 4, 0, 0]);
    fx.update(0.4);
    assert.deepEqual(counts(), [0, 0, 0]);
  }
  fx.hit(map, point, dir, 1, false, true);
  fx.update(0.01);
  assert.deepEqual(counts(), [1, 0, 1]);
  for (let i = 0; i < 150; i++) fx.hit(map, point, dir, 1, true, false);
  fx.update(0.01);
  assert.deepEqual(counts(), [96, 12, 36]);
  assert.ok(meshes.every(m => m.instanceMatrix.array.every(Number.isFinite)));
  fx.update(0.5);
  assert.deepEqual(counts(), [0, 0, 36]);
  fx.clear();
  assert.deepEqual(counts(), [0, 0, 0]);
  fx.dispose();
});
