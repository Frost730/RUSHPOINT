import assert from 'node:assert/strict';
import test from 'node:test';
import { TrainingRange, type RangeEvent } from '../../src/client/trainingRange.js';
import { INPUT_ADS, INPUT_FIRE, MATCH_DURATION_SEC, PROTOCOL_VERSION, SERVER_TICK_RATE } from '../../src/shared/constants.js';
import { MAPS } from '../../src/shared/maps/index.js';
import { getCompiledMap } from '../../src/shared/physics.js';
import { parseClientMessage } from '../../src/shared/validation.js';
import { WEAPONS } from '../../src/shared/weapons.js';

const input = (seq: number, fEdge = 0) => ({
  t: 'input' as const, v: PROTOCOL_VERSION, seq, mx: 0, mz: 0, yaw: 0, pitch: 0,
  flags: INPUT_ADS, jEdge: 0, rEdge: 0, fEdge, slot: 0 as const, rTick: 0,
});

test('training uses isolated geometry and never opens a multiplayer mode', () => {
  const normal = getCompiledMap(MAPS['net-yard'], 1);
  const range = new TrainingRange('carbine', () => {});
  assert.notEqual(normal, range.map);
  assert.equal(getCompiledMap(MAPS['net-yard'], 1), normal);
  assert.equal(range.room.players.size, 1);
  assert.equal(range.room.phase, 'playing');
  assert.ok(!parseClientMessage({ v: PROTOCOL_VERSION, t: 'create_room', mode: 'training' }).ok);
  assert.ok(!parseClientMessage({ v: PROTOCOL_VERSION, t: 'set_map', mapId: 'training' }).ok);
  assert.ok(!parseClientMessage({ v: PROTOCOL_VERSION, t: 'start_practice' }).ok);
  range.room.timeLeftSec = 0.001;
  range.send({ ...input(1), mz: 1 });
  for (let i = 0; i < SERVER_TICK_RATE * 3; i++) range.tick();
  assert.equal(range.room.phase, 'playing');
  assert.ok(range.player.move.z > 14.7 && range.player.move.z < 18);
});

test('range scores real body, head, cover and shotgun traces and never consumes endless ammo', () => {
  const events: RangeEvent[] = [];
  const range = new TrainingRange('carbine', e => events.push(e));
  const player = range.player;
  range.send(input(1, 1));
  range.tick();
  assert.deepEqual([player.shots, player.hits, player.headshots, player.damage, range.accuracy], [1, 1, 1, 38, 100]);
  assert.equal(range.targets[2].lastHitTick, 1);
  assert.ok(events.some(e => e.t === 'hit_confirm' && e.hs && e.dmg === 38 && !e.kill));
  for (let i = 0; i < 4; i++) range.tick();
  range.send({ ...input(2, 2), pitch: -0.044 });
  range.tick();
  assert.deepEqual([player.shots, player.hits, player.headshots, player.damage], [2, 2, 1, 63]);
  for (let i = 0; i < 4; i++) range.tick();
  range.send({ ...input(3, 3), pitch: -0.4 });
  range.tick();
  assert.equal(range.accuracy, 67);
  const last = events.filter(e => e.t === 'shots').at(-1)!;
  assert.equal(last.ev[0].ht?.[0], 1);
  range.send({ ...input(4, 4), flags: INPUT_FIRE | INPUT_ADS });
  for (let i = 0; i < 120; i++) range.tick();
  assert.ok(player.shots > WEAPONS.carbine.magSize);
  assert.equal(player.ammo[0], WEAPONS.carbine.magSize);
  assert.equal(player.reloadTimer, 0);
  const shots = player.shots;
  range.equip('shotgun');
  range.send(input(5, 5));
  range.tick();
  assert.equal(player.shots, shots + WEAPONS.shotgun.pellets);
  assert.ok(player.hits <= player.shots);
});

test('drills pause, resume and restart cleanly with stationary or moving targets', () => {
  const range = new TrainingRange('smg', () => {});
  const positions = () => range.targets.map(t => t.x);
  const start = positions();
  range.tick();
  assert.ok(positions().some((x, i) => x === start[i]));
  assert.ok(positions().some((x, i) => x !== start[i]));
  range.mode = 'still';
  range.tick();
  assert.deepEqual(positions(), start);
  range.mode = 'moving';
  range.tick();
  assert.ok(positions().every((x, i) => x !== start[i]));
  const paused = positions();
  range.paused = true;
  assert.equal(range.send(input(1, 1)), false);
  range.tick();
  assert.equal(range.room.tickCount, 3);
  assert.deepEqual(positions(), paused);
  range.paused = false;
  range.send(input(2, 2));
  range.tick();
  assert.equal(range.player.shots, 1);
  const other = new TrainingRange('smg', () => {});
  assert.equal(other.player.shots, 0);
  assert.equal(other.accuracy, 0);
  assert.equal(other.room.timeLeftSec, MATCH_DURATION_SEC);
  assert.deepEqual(other.targets.map(t => t.x), start);
});

test('reload practice uses real magazines, unlimited refills and sidearm swaps', () => {
  const range = new TrainingRange('sniper', () => {});
  range.endless = false;
  range.send(input(1, 1));
  range.tick();
  assert.equal(range.player.ammo[0], 4);
  range.send({ ...input(2, 1), rEdge: 1 });
  range.tick();
  assert.ok(range.player.reloadTimer > 0);
  for (let i = 0; i < 100; i++) range.tick();
  assert.equal(range.player.ammo[0], 5);
  range.send({ ...input(3, 1), rEdge: 1, slot: 1 });
  range.tick();
  assert.equal(range.player.activeSlot, 1);
  range.equip('smg');
  assert.equal(range.player.activeSlot, 0);
  assert.equal(range.player.ammo[0], WEAPONS.smg.magSize);
  assert.equal(range.player.shots, 1);
});
