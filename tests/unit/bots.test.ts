import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager, type SocketSender } from '../../src/server/room.js';
import { BotNavigation } from '../../src/server/botNavigation.js';
import { INPUT_FIRE, PROTOCOL_VERSION as v, SERVER_DT, SERVER_TICK_RATE } from '../../src/shared/constants.js';
import { MAP_LIST } from '../../src/shared/maps/index.js';
import { getCompiledMap, hasLineOfSight } from '../../src/shared/physics.js';
import type { BotDifficulty, ClientMessage, TeamSize } from '../../src/shared/types.js';
import { parseClientMessage } from '../../src/shared/validation.js';

function socket(): SocketSender {
  return { readyState: 1, bufferedAmount: 0, send() {}, close() {} };
}

function lobby(size: TeamSize = 2) {
  const manager = new RoomManager('lan', 1);
  const host = socket();
  const result = manager.createRoom(host, 'Player', 'net-yard', size, 'carbine');
  assert.ok(result.ok);
  const { room, player } = result;
  const send = (msg: ClientMessage) => room.handleMessage(player.id, msg);
  const bots = () => [...room.players.values()].filter(p => p.bot);
  const configure = (count: number | 'fill', difficulty: BotDifficulty = 'normal') =>
    send({ v, t: 'set_bots', count, difficulty });
  function start() {
    send({ v, t: 'set_ready', ready: true });
    send({ v, t: 'start_match' });
    assert.equal(room.phase, 'loading');
    assert.ok(bots().every(p => p.loadedMatchId === room.matchId));
    send({ v, t: 'map_loaded', matchId: room.matchId });
    for (let i = 0; i < SERVER_TICK_RATE * 5 && room.buildRoomState().phase === 'countdown'; i++) room.tick();
    assert.equal(room.buildRoomState().phase, 'playing');
  }
  return { manager, host, room, player, send, bots, configure, start };
}

test('bot control messages require a valid difficulty and bounded integer or fill', () => {
  const parse = (count: unknown, difficulty: unknown) => parseClientMessage({ v, t: 'set_bots', count, difficulty }).ok;
  for (const count of ['fill', 0, 1, 7]) assert.ok(parse(count, 'normal'));
  for (const count of [-1, 8, 1.2, null, '7', true, NaN]) assert.equal(parse(count, 'easy'), false);
  assert.equal(parse(1, 'expert'), false);
});

test('bot fill keeps reserved seats, replaces bots on join and never grants bot ownership', () => {
  const { manager, host, room, player, send, bots, configure } = lobby();
  assert.equal(bots().length, 0);
  configure('fill');
  assert.equal(bots().length, 3);
  assert.ok(bots().every(b => !b.ws && !b.reconnectToken && b.ready));
  const guest = socket();
  const joined = room.addPlayer(guest, '[BOT] Echo', 'smg');
  assert.ok(joined.ok);
  assert.equal(new Set([...room.players.values()].map(p => p.name)).size, 4);
  assert.equal(bots().length, 2);
  assert.equal(manager.getActivePlayerCount(), 2);
  room.handleMessage(joined.player.id, { v, t: 'set_bots', count: 0, difficulty: 'hard' });
  assert.deepEqual(room.buildRoomState().bots, { count: 'fill', difficulty: 'normal' });
  room.handleDisconnect(joined.player.id, false, guest);
  assert.equal(bots().length, 2);
  const replacement = socket();
  assert.ok(room.reconnectPlayer(replacement, joined.player.reconnectToken).ok);
  send({ v, t: 'switch_team', team: 1 });
  assert.equal(player.team, 1);
  send({ v, t: 'set_team_size', teamSize: 1 });
  assert.equal(room.teamSize, 2, 'two humans on one side cannot be squeezed into a duel');
  room.handleDisconnect(player.id, true, host);
  assert.equal(room.ownerId, joined.player.id);
  assert.equal(bots().length, 3);
  room.handleDisconnect(joined.player.id, true, replacement);
  manager.tickAll();
  assert.equal(manager.rooms.size, 0);
});

test('resize, FFA count, team shuffle and disabling preserve human players and bot readiness', () => {
  const { room, send, bots, configure } = lobby();
  configure('fill');
  send({ v, t: 'set_team_size', teamSize: 4 });
  assert.equal(bots().length, 7);
  send({ v, t: 'shuffle_teams' });
  assert.equal([...room.players.values()].filter(p => p.team === 1).length, 4);
  assert.ok(bots().every(p => p.ready));
  send({ v, t: 'set_team_size', teamSize: 1 });
  assert.equal(bots().length, 1);
  send({ v, t: 'set_mode', mode: 'ffa' });
  configure(5, 'hard');
  assert.equal(bots().length, 5);
  assert.equal(new Set([...room.players.values()].map(p => p.colorIndex)).size, 6);
  send({ v, t: 'set_mode', mode: 'tdm' });
  assert.equal(bots().length, 1);
  configure(0);
  assert.equal(room.players.size, 1);
});

test('navigation finds cross-map paths and reachable cover on both gate layouts', () => {
  for (const def of MAP_LIST) for (const size of [1, 4] as const) {
    const map = getCompiledMap(def, size);
    const nav = BotNavigation.forMap(map);
    const starts = def.spawns.filter(p => p.cluster === (size === 1 ? 'small' : 'full') && !p.alternate);
    const a = starts.find(p => p.team === 0)!;
    const b = starts.find(p => p.team === 1)!;
    const route = nav.route(a, b);
    assert.ok(route.length > 10, def.id + ' ' + size);
    const covered = route.some(point => {
      if (!hasLineOfSight(map, a.x, 1.6, a.z, point.x, 1.6, point.z)) return false;
      const cover = nav.route(point, a, 1.6)[0];
      return cover && !hasLineOfSight(map, a.x, 1.6, a.z, cover.x, 1.6, cover.z);
    });
    assert.ok(covered, 'cover on ' + def.id);
  }
});

test('reaction delays differ by difficulty, with no shooting through cover or at teammates', () => {
  function firstShot(level: BotDifficulty) {
    const { room, player, bots, configure, start } = lobby(1);
    configure('fill', level);
    start();
    const bot = bots()[0];
    const map = getCompiledMap(MAP_LIST[0], 1);
    const update = (tick: number) => {
      bot.bot!.update(bot, room.players, map, 'tdm', level, tick, SERVER_DT);
      bot.yaw = bot.input.yaw;
      bot.pitch = bot.input.pitch;
    };
    for (let tick = 0; tick < 40; tick++) {
      update(tick);
      assert.equal(bot.input.flags & INPUT_FIRE, 0, 'spawn wall');
    }
    player.move.x = bot.move.x;
    player.move.z = bot.move.z + 1;
    player.team = bot.team;
    bot.yaw = Math.PI;
    for (let tick = 0; tick < 40; tick++) {
      update(tick);
      assert.equal(bot.input.flags & INPUT_FIRE, 0, 'teammate');
    }
    player.team = 0;
    for (let tick = 0; tick < 40; tick++) {
      update(tick);
      if (bot.input.flags & INPUT_FIRE) return tick;
    }
    throw new Error('No shot at visible enemy');
  }
  const normal = firstShot('normal');
  assert.ok(firstShot('hard') < normal && normal < firstShot('easy'));
});

test('bots play through loading, normal weapons, respawns and rematch in both modes', () => {
  for (const mode of ['tdm', 'ffa'] as const) {
    const { room, send, bots, configure, start, host, player } = lobby();
    send({ v, t: 'set_mode', mode });
    configure('fill', 'hard');
    start();
    configure(0);
    assert.equal(bots().length, mode === 'tdm' ? 3 : 7);
    const startTick = room.tickCount;
    for (let i = 0; i < 24 * SERVER_TICK_RATE; i++) room.tick();
    assert.ok(bots().some(p => p.shots && p.damage && p.kills));
    assert.ok([...room.players.values()].some(p => p.lastSpawnTick > startTick));
    room.handleDisconnect(player.id, false, host);
    const remaining = room.timeLeftSec;
    for (let i = 0; i < SERVER_TICK_RATE; i++) room.tick();
    assert.equal(room.timeLeftSec, remaining);
    assert.ok(room.reconnectPlayer(socket(), player.reconnectToken).ok);
    room.timeLeftSec = 0;
    room.tick();
    if (room.phase === 'sudden_death') {
      room.suddenDeathLeftSec = 0;
      room.tick();
    }
    assert.equal(room.phase, 'ended');
    send({ v, t: 'rematch' });
    assert.ok(bots().every(p => p.ready));
    start();
    assert.ok(bots().every(p => !p.shots && !p.kills && p.hp === 100));
  }
});
