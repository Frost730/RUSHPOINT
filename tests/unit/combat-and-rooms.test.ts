import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager, type SocketSender } from '../../src/server/room.js';
import { findFfaStarts } from '../../src/server/ffaSpawns.js';
import {
  COUNTDOWN_SEC, EYE_HEIGHT, INPUT_FIRE, INPUT_SPRINT, LOBBY_IDLE_TIMEOUT_SEC, PROTOCOL_VERSION, RECONNECT_GRACE_SEC,
} from '../../src/shared/constants.js';
import { MAP_LIST } from '../../src/shared/maps/index.js';
import { getCompiledMap, hasLineOfSight } from '../../src/shared/physics.js';
import type { GameMode, PrimaryWeaponId, ServerMessage } from '../../src/shared/types.js';
import { parseClientMessage } from '../../src/shared/validation.js';

const v = PROTOCOL_VERSION;

function endpoint() {
  const messages: ServerMessage[] = [];
  const socket: SocketSender = {
    readyState: 1, bufferedAmount: 0,
    send: (raw) => messages.push(JSON.parse(raw)),
    close: () => {},
  };
  return { socket, messages };
}

function lobby(primary: PrimaryWeaponId = 'carbine') {
  const manager = new RoomManager('online', 1);
  const host = endpoint();
  const created = manager.createRoom(host.socket, 'Host', 'net-yard', 1, primary);
  assert.ok(created.ok);
  return { manager, host, room: created.room, player: created.player };
}

function match(primary: PrimaryWeaponId, mode: GameMode = 'tdm') {
  const fixture = lobby(primary);
  const { room, player } = fixture;
  if (mode !== room.gameMode) room.handleMessage(player.id, { v, t: 'set_mode', mode });
  const guest = endpoint();
  const joined = room.addPlayer(guest.socket, 'Guest', 'carbine');
  assert.ok(joined.ok);
  for (const id of room.players.keys()) room.handleMessage(id, { v, t: 'set_ready', ready: true });
  room.handleMessage(player.id, { v, t: 'start_match' });
  for (const id of room.players.keys()) room.handleMessage(id, { v, t: 'map_loaded', matchId: room.matchId });
  room.tick(COUNTDOWN_SEC + 0.01);
  assert.equal(room.phase, 'playing');
  return { ...fixture, guest: joined.player, guestSocket: guest.socket };
}

function shotTicks(primary: PrimaryWeaponId, ticks: number, repeatPress = false) {
  const { room, player } = match(primary);
  player.input.flags = INPUT_FIRE;
  const shots: number[] = [];
  for (let tick = 0; tick < ticks; tick++) {
    if (!tick || repeatPress) player.input.fEdge++;
    const before = player.shotSeq;
    room.tick();
    if (player.shotSeq !== before) shots.push(tick);
  }
  return shots;
}

test('a confirmed shot reports remaining ammo even on a tick without a snapshot', () => {
  const { room, player, host } = match('shotgun');
  if (room.tickCount % 2) room.tick();
  host.messages.length = 0;
  player.input.fEdge++;
  room.tick();
  const shots = host.messages.filter(m => m.t === 'shots');
  assert.equal(shots.length, 1);
  assert.equal(shots[0].ev.length, 1);
  assert.equal(shots[0].ev[0].ammo, player.ammo[0]);
  assert.equal(host.messages.some(m => m.t === 'snapshot'), false);
  player.input.fEdge++;
  room.tick();
  assert.equal(host.messages.filter(m => m.t === 'shots').length, 1, 'cooldown must not send phantom shots');
});

test('30 Hz firing preserves configured cadence across fractional tick boundaries', () => {
  assert.deepEqual(shotTicks('carbine', 17), [0, 3, 6, 9, 12, 15]);
  assert.deepEqual(shotTicks('smg', 19), [0, 3, 5, 7, 9, 12, 14, 16, 18]);
  assert.deepEqual(shotTicks('shotgun', 52, true), [0, 26, 51]);
  assert.deepEqual(shotTicks('sniper', 79, true), [0, 39, 78]);
});

test('holding a semi-automatic trigger fires once and drawing the pistol preserves the bolt delay', () => {
  assert.deepEqual(shotTicks('shotgun', 60), [0]);
  assert.deepEqual(shotTicks('sniper', 60), [0]);
  const { room, player } = match('sniper');
  player.input.flags = INPUT_FIRE;
  player.input.fEdge++;
  room.tick();
  player.input.slot = 1;
  player.input.fEdge++;
  for (let i = 0; i < 6; i++) room.tick();
  assert.equal(player.shotSeq, 1);
  room.tick();
  assert.equal(player.shotSeq, 2);
  for (let i = 0; i < 8; i++) room.tick();
  assert.equal(player.shotSeq, 2);
  player.input.slot = 0;
  for (let tick = 16; tick <= 39; tick++) {
    player.input.fEdge++;
    room.tick();
    assert.equal(player.shotSeq, tick < 39 ? 2 : 3);
  }
});

test('idle time cannot bank a faster burst and the pistol follows its configured cadence', () => {
  const { room, player } = match('smg');
  player.input.fEdge++;
  room.tick();
  for (let i = 0; i < 20; i++) room.tick();
  player.input.flags = INPUT_FIRE;
  room.tick();
  room.tick();
  room.tick();
  assert.equal(player.shotSeq, 2);
  room.tick();
  assert.equal(player.shotSeq, 3);
  player.input.flags = 0;
  player.input.slot = 1;
  for (let i = 0; i < 10; i++) room.tick();
  const shots: number[] = [];
  for (let tick = 0; tick < 20; tick++) {
    const before = player.shotSeq;
    player.input.fEdge++;
    room.tick();
    if (player.shotSeq > before) shots.push(tick);
  }
  assert.deepEqual(shots, [0, 5, 10, 14, 19]);
});

for (const timing of ['queued at death', 'received while dead', 'delayed past respawn'] as const) {
  test(`a fire press ${timing} cannot fire in the next life`, () => {
    const { room, player, guest } = match('carbine');
    let seq = 0;
    const input = (fEdge: number, flags = 0, seenTick?: number, actionOnly = false) => {
      const parsed = parseClientMessage({
        v, t: 'input', seq: ++seq, mx: 0, mz: 0, yaw: player.yaw, pitch: 0,
        jEdge: 0, rEdge: 0, fEdge, flags, slot: 0, rTick: 0, seenTick, actionOnly,
      });
      assert.ok(parsed.ok);
      room.handleMessage(player.id, parsed.msg);
    };
    const oldTick = room.tickCount;
    if (timing === 'queued at death') {
      input(0);
      input(0);
      input(1, INPUT_FIRE, oldTick, true);
    }

    // Kill on the first movement tick, before the second queued sample runs.
    Object.assign(player.move, { x: 3, y: 0, z: 12.6 });
    Object.assign(guest.move, { x: -3, y: 0, z: 12.6 });
    player.spawnProtectTimer = 0;
    player.hp = 1;
    guest.input.yaw = -Math.PI / 2;
    guest.input.pitch = -0.05;
    guest.input.fEdge++;
    room.tick();
    assert.equal(player.alive, false);
    if (timing === 'received while dead') input(1, INPUT_FIRE, undefined, true);
    room.tick(player.respawnTimer + 0.01);
    assert.ok(player.alive);
    const full = player.ammo[0];
    if (timing === 'delayed past respawn') input(1, INPUT_FIRE, oldTick);
    input(1, 0, room.tickCount);
    room.tick();
    room.tick();
    assert.equal(player.shotSeq, 0);
    assert.equal(player.ammo[0], full);
    assert.ok(player.spawnProtectTimer > 0);

    // A fresh tap with an older interpolation tick still fires immediately.
    input(2, INPUT_FIRE, room.tickCount, true);
    room.tick();
    assert.equal(player.shotSeq, 1);
    assert.equal(player.ammo[0], full - 1);
    assert.equal(player.spawnProtectTimer, 0);
  });
}

test('immediate actions preserve queued movement, jump edges and acknowledgement order', () => {
  const { room, player } = match('carbine');
  const move = { v, t: 'input', mx: 0, mz: 1, yaw: 0, pitch: 0, flags: INPUT_SPRINT,
    jEdge: 0, rEdge: 0, fEdge: 0, slot: 0, rTick: room.tickCount };
  for (const packet of [
    { ...move, seq: 1 },
    { ...move, seq: 2, jEdge: 1 },
    { ...move, seq: 3, actionOnly: true, mz: 0, fEdge: 1, jEdge: 2, yaw: 1, flags: INPUT_FIRE },
    { ...move, seq: 4, jEdge: 1, fEdge: 1 },
  ]) {
    const parsed = parseClientMessage(packet);
    assert.ok(parsed.ok);
    room.handleMessage(player.id, parsed.msg);
  }
  assert.equal(player.inputQueue.length, 3);
  room.tick();
  assert.equal(player.lastSeq, 1);
  assert.equal(player.shotSeq, 0);
  room.tick();
  assert.equal(player.lastSeq, 3);
  assert.equal(player.input.mz, 1);
  assert.equal(player.lastJumpEdge, 1);
  assert.equal(player.yaw, 1);
  assert.equal(player.shotSeq, 1);
  room.tick();
  assert.equal(player.lastSeq, 4);
  assert.equal(player.inputQueue.length, 0);
  assert.equal(player.shotSeq, 1);
});

for (const mode of ['tdm', 'ffa'] as const) {
  for (const exit of ['leave', 'slot expiry', 'pause expiry'] as const) {
    test(`${mode} reports the forfeit cause after ${exit} and preserves it on reconnect`, () => {
      const { room, player, host, guest, guestSocket } = match('carbine', mode);
      if (exit === 'leave') {
        room.handleMessage(guest.id, { v, t: 'leave_room' });
      } else {
        room.handleDisconnect(guest.id, false, guestSocket);
        assert.equal(room.phase, 'paused');
        assert.ok(!host.messages.some(m => m.t === 'match_result'));
        if (exit === 'slot expiry') guest.disconnectAt = Date.now() - RECONNECT_GRACE_SEC * 1000;
        room.tick(exit === 'pause expiry' ? RECONNECT_GRACE_SEC : undefined);
      }

      const results = host.messages.filter(m => m.t === 'match_result');
      assert.equal(results.length, 1);
      const { result } = results[0];
      assert.equal(result.mode, mode);
      assert.equal(result.winner, player.team);
      if (mode === 'ffa') assert.equal(result.winnerPlayerId, player.id);
      assert.equal(result.reason, 'forfeit');
      assert.equal(result.forfeitCause, exit === 'leave' ? 'leave' : 'timeout');

      const rejoined = endpoint();
      assert.ok(room.reconnectPlayer(rejoined.socket, player.reconnectToken).ok);
      assert.deepEqual(rejoined.messages.filter(m => m.t === 'match_result'), results);
    });
  }
}

test('pings cannot hold an idle room open and player activity resets the warning', () => {
  const { room, manager, player, host } = lobby();
  const codes = () => host.messages.filter((m) => m.t === 'error').map((m) => m.code);
  room.lastActivityAt = Date.now() - (LOBBY_IDLE_TIMEOUT_SEC - 50) * 1000;
  room.handleMessage(player.id, { v, t: 'ping', cid: 1 });
  manager.tickAll();
  manager.tickAll();
  assert.deepEqual(codes(), ['ROOM_IDLE_WARNING']);
  room.handleMessage(player.id, { v, t: 'set_ready', ready: true });
  assert.equal(room.shouldCleanup(Date.now() + 61_000), false);
  room.lastActivityAt -= (LOBBY_IDLE_TIMEOUT_SEC - 50) * 1000;
  manager.tickAll();
  room.lastActivityAt -= 51_000;
  room.handleMessage(player.id, { v, t: 'ping', cid: 2 });
  manager.tickAll();
  assert.deepEqual(codes(), ['ROOM_IDLE_WARNING', 'ROOM_IDLE_WARNING', 'ROOM_EXPIRED']);
  assert.equal(manager.rooms.size, 0);
  assert.equal(room.players.size, 0);
  assert.ok(manager.createRoom(host.socket, 'Host', 'net-yard', 1, 'smg').ok);
});

test('idle expiry only applies after the match ends and gives the results a fresh timeout', () => {
  const { manager, room } = match('smg');
  room.lastActivityAt -= LOBBY_IDLE_TIMEOUT_SEC * 1000;
  manager.tickAll();
  assert.equal(manager.rooms.size, 1);
  room.scores = [1, 0];
  room.timeLeftSec = 0;
  manager.tickAll();
  assert.equal(room.phase, 'ended');
  assert.equal(manager.rooms.size, 1);
  room.lastActivityAt -= LOBBY_IDLE_TIMEOUT_SEC * 1000;
  manager.tickAll();
  assert.equal(manager.rooms.size, 0);
});

test('FFA starts separate every pair with cover across all maps and player counts', (t) => {
  let seed = 42;
  t.mock.method(Math, 'random', () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  });
  for (const def of MAP_LIST) {
    const map = getCompiledMap(def, 4);
    for (let count = 2; count <= 8; count++) {
      const starts = findFfaStarts(map, count);
      assert.equal(starts.length, count, def.id);
      for (const [i, a] of starts.entries()) {
        for (const b of starts.slice(0, i)) {
          assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= 7.5, def.id);
          assert.ok(!hasLineOfSight(map, a.x, a.y + EYE_HEIGHT, a.z, b.x, b.y + EYE_HEIGHT, b.z), def.id);
        }
      }
    }
  }
});
