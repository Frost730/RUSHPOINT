import assert from 'node:assert/strict';
import test from 'node:test';
import { clockText, liveBoard, matchGoal, resultReason, resultScreen } from '../../src/client/matchUi.js';
import { ammoState, feedItem } from '../../src/client/roundHud.js';
import type { MatchResultPayload, RoomStatePayload } from '../../src/shared/types.js';

function match() {
  const players = ([0, 1, 0, 1] as const).map((team, i) => ({
    id: i + 1, name: i ? 'Player' + i : 'A<&"B', team, ready: true, colorIndex: i, connected: true,
    isOwner: !i, ping: 35, primary: 'carbine' as const,
  }));
  const room: RoomStatePayload = {
    players, ownerId: 1, code: 'PARTY', mapId: 'net-yard', teamSize: 2, mode: 'tdm', phase: 'playing',
    targetScore: 20, scores: [1, 5], friendlyFire: false, ffaRandomWeapons: false,
    timeLeftSec: 61, suddenDeathLeftSec: 0, countdownLeftSec: 0,
  };
  const result: MatchResultPayload = {
    ...room, reason: 'forfeit', winner: 0, forfeitCause: 'leave', durationSec: 145, matchId: 7,
    rows: players.map(p => ({ ...p, kills: 0, deaths: 0, headshots: 0, shots: 0, hits: 0, accuracy: 0, damage: 0 })),
  };
  return { room, result };
}

test('magazine warnings follow capacity and reloading takes priority', () => {
  assert.equal(ammoState(6, 30, false), 'low');
  assert.equal(ammoState(7, 30, false), 'ready');
  assert.equal(ammoState(2, 6, false), 'ready');
  assert.equal(ammoState(1, 5, false), 'low');
  assert.equal(ammoState(0, 5, false), 'empty');
  assert.equal(ammoState(0, 5, true), 'reloading');
});

test('the clock rolls over at whole seconds and sudden death replaces the target', () => {
  assert.equal(clockText(59.8), '1:00');
  assert.equal(clockText(0.2), '0:01');
  assert.equal(clockText(-1), '0:00');
  const { room } = match();
  assert.equal(matchGoal(room), 'First to 20');
  assert.equal(matchGoal({ ...room, phase: 'sudden_death' }), 'Sudden death');
});

test('live rows reflect changing kills, deaths, weapon, ping and disconnections', () => {
  const { room } = match();
  const stats = new Map(room.players.map(p => [p.id, { kills: 0, deaths: 0, ping: 10, primary: 'smg' as const }]));
  const board = () => liveBoard(room, 1, stats, [1, 5], 23);
  const order = () => [...board().matchAll(/data-player="(\d+)"/g)].map(m => Number(m[1]));
  assert.deepEqual(order(), [1, 3, 2, 4]);
  stats.get(3)!.kills = 2;
  stats.get(4)!.kills = 2;
  stats.get(3)!.deaths = 1;
  room.players[1].connected = false;
  assert.deepEqual(order(), [3, 1, 4, 2]);
  room.mode = 'ffa';
  assert.deepEqual(order(), [4, 3, 1, 2]);
  assert.match(board(), /SMG/);
  assert.match(board(), /23 ms/);
  assert.match(board(), /Offline/);
  assert.match(board(), /A&lt;&amp;&quot;B/);
});

test('personal outcome follows the host winner even with a lower score or a tied FFA team', () => {
  const { result, room } = match();
  const page = (id: number) => resultScreen(result, room, id);
  assert.match(page(1), /VICTORY/);
  assert.match(page(2), /DEFEAT/);
  assert.match(page(1), /btn-change-map/);
  assert.doesNotMatch(page(2), /btn-change-map/);
  assert.match(page(2), /Vote Rematch/);
  assert.match(page(1), /a player left the match/);
  assert.match(resultReason({ ...result, forfeitCause: 'timeout' }), /reconnect time expired/);
  assert.equal(resultReason({ ...result, forfeitCause: undefined }), 'Forfeit');
  result.mode = room.mode = 'ffa';
  result.winnerPlayerId = 3;
  result.winnerName = '<img>';
  assert.match(page(1), /DEFEAT/);
  assert.match(page(3), /VICTORY/);
  assert.match(page(3), /&lt;img&gt; wins/);
  result.winner = 'draw';
  result.reason = 'draw';
  assert.doesNotMatch(page(3), /VICTORY|DEFEAT| wins/);
});

test('kill feed preserves headshots and friendly kills and escapes both player names', () => {
  const { room } = match();
  const html = feedItem({ t: 'kill_feed', v: 1, aid: 1, vid: 3, aTeam: 0, vTeam: 0,
    w: 'pistol', hs: true, tk: true, aName: '<b>test', vName: '</span><svg>' }, room, 3);
  assert.match(html, /PISTOL/);
  assert.match(html, />HS</);
  assert.match(html, />TK</);
  assert.match(html, /&lt;b&gt;test/);
  assert.match(html, /&lt;\/span&gt;&lt;svg&gt;/);
});
