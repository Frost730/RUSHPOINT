import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import WebSocket from 'ws';
import {
  FFA_TARGET_SCORE,
  INPUT_FIRE,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  PROTOCOL_VERSION,
  PF_ALIVE,
  TARGET_SCORES,
  uqPos,
} from '../../src/shared/constants.js';
import { MAPS, MAP_LIST } from '../../src/shared/maps/index.js';
import { getCompiledMap, hasHeadroom } from '../../src/shared/physics.js';
import { PRIMARY_WEAPONS, WEAPONS, WEAPON_INDEX } from '../../src/shared/weapons.js';
import type {
  ClientMessage,
  MapId,
  MatchResultPayload,
  PlayerSnapshotTuple,
  RoomStatePayload,
  ServerMessage,
  TeamSize,
} from '../../src/shared/types.js';
import { createRushpointServer } from '../../src/server/server.js';
import { NetworkClient } from '../../src/client/network.js';

interface TestClient {
  ws: WebSocket;
  name: string;
  selfId: number;
  reconnectToken: string;
  room: RoomStatePayload | null;
  lastSnapshot: { tick: number; sc: [number, number]; ph: string; p: PlayerSnapshotTuple[] } | null;
  results: MatchResultPayload[];
  errors: Array<{ code: string; message: string }>;
  hitConfirms: number;
  seq: number;
  jEdge: number;
  rEdge: number;
  fEdge: number;
  send(msg: ClientMessage): void;
  waitFor(pred: (m: ServerMessage) => boolean, timeoutMs?: number): Promise<ServerMessage>;
  close(): Promise<void>;
  getSelfPos(): { x: number; y: number; z: number; alive: boolean; hp: number } | null;
  getPlayerPos(id: number): { x: number; y: number; z: number; alive: boolean; hp: number } | null;
}

async function connectClient(url: string, name: string): Promise<TestClient> {
  const ws = new WebSocket(url);
  await new Promise<void>((res, rej) => {
    ws.once('open', () => res());
    ws.once('error', rej);
  });

  const waiters: Array<{ pred: (m: ServerMessage) => boolean; resolve: (m: ServerMessage) => void; timer: NodeJS.Timeout }> = [];
  const client: TestClient = {
    ws,
    name,
    selfId: 0,
    reconnectToken: '',
    room: null,
    lastSnapshot: null,
    results: [],
    errors: [],
    hitConfirms: 0,
    seq: 0,
    jEdge: 0,
    rEdge: 0,
    fEdge: 0,
    send(msg) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
      }
    },
    waitFor(pred, timeoutMs = 15000) {
      return new Promise<ServerMessage>((resolve, reject) => {
        const timer = setTimeout(() => {
          const idx = waiters.findIndex((w) => w.timer === timer);
          if (idx >= 0) waiters.splice(idx, 1);
          reject(new Error(`Client ${name} timed out waiting for server message (${timeoutMs}ms)`));
        }, timeoutMs);
        waiters.push({ pred, resolve, timer });
      });
    },
    async close() {
      if (ws.readyState === WebSocket.CLOSED) return;
      await new Promise<void>((res) => {
        ws.once('close', () => res());
        ws.close();
      });
    },
    getSelfPos() {
      return this.getPlayerPos(this.selfId);
    },
    getPlayerPos(id: number) {
      if (!this.lastSnapshot) return null;
      const t = this.lastSnapshot.p.find((row) => row[0] === id);
      if (!t) return null;
      return { x: uqPos(t[1]), y: uqPos(t[2]), z: uqPos(t[3]), alive: (t[7] & PF_ALIVE) !== 0, hp: t[6] };
    },
  };

  ws.on('message', (data) => {
    const msg = JSON.parse(data.toString('utf8')) as ServerMessage;
    if (msg.t === 'joined') {
      client.selfId = msg.selfId;
      client.reconnectToken = msg.reconnectToken;
      client.room = msg.room;
    } else if (msg.t === 'room_state') {
      client.room = msg.room;
    } else if (msg.t === 'snapshot') {
      client.lastSnapshot = { tick: msg.tick, sc: msg.sc, ph: msg.ph, p: msg.p };
    } else if (msg.t === 'match_result') {
      client.results.push(msg.result);
    } else if (msg.t === 'error') {
      client.errors.push({ code: msg.code, message: msg.message });
    } else if (msg.t === 'hit_confirm') {
      client.hitConfirms++;
    }

    for (let i = waiters.length - 1; i >= 0; i--) {
      const w = waiters[i];
      if (w.pred(msg)) {
        clearTimeout(w.timer);
        waiters.splice(i, 1);
        w.resolve(msg);
      }
    }
  });

  return client;
}

function yawToTarget(ax: number, az: number, bx: number, bz: number): number {
  return Math.atan2(-(bx - ax), -(bz - az));
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function runMatchCombo(wsUrl: string, mapId: MapId, teamSize: TeamSize) {
  const clients: TestClient[] = [];
  try {
    const total = teamSize * 2;
    for (let i = 0; i < total; i++) {
      clients.push(await connectClient(wsUrl, `P${i + 1}`));
    }

    const host = clients[0];
    const joinedHost = host.waitFor((m) => m.t === 'joined');
    host.send({ v: PROTOCOL_VERSION, t: 'create_room', name: host.name, mapId, teamSize, primary: 'carbine' });
    await joinedHost;
    const code = host.room!.code;

    for (let i = 1; i < total; i++) {
      const p = clients[i].waitFor((m) => m.t === 'joined');
      clients[i].send({ v: PROTOCOL_VERSION, t: 'join_room', code, name: clients[i].name, primary: 'carbine' });
      await p;
    }
    if (!host.room || host.room.players.length < total) {
      await host.waitFor((m) => m.t === 'room_state' && m.room.players.length === total);
    }

    // Verify balanced teams
    const t0 = host.room!.players.filter((p) => p.team === 0);
    const t1 = host.room!.players.filter((p) => p.team === 1);
    assert.equal(t0.length, teamSize);
    assert.equal(t1.length, teamSize);

    // Everyone ready up
    for (const c of clients) {
      c.send({ v: PROTOCOL_VERSION, t: 'set_ready', ready: true });
    }
    await host.waitFor((m) => m.t === 'room_state' && m.room.players.every((p) => p.ready));

    // Host starts -> wait for match_loading -> all send map_loaded
    const loadWaiters = clients.map((c) => c.waitFor((m) => m.t === 'match_loading'));
    host.send({ v: PROTOCOL_VERSION, t: 'start_match' });
    const loadMsgs = await Promise.all(loadWaiters);
    for (let i = 0; i < clients.length; i++) {
      const lm = loadMsgs[i] as Extract<ServerMessage, { t: 'match_loading' }>;
      clients[i].send({ v: PROTOCOL_VERSION, t: 'map_loaded', matchId: lm.matchId });
    }

    // Wait for match to enter playing phase (after 3s countdown)
    await host.waitFor((m) => m.t === 'match_phase' && m.phase === 'playing', 10000);
    await sleep(150);

    // 1. Verify movement is visible to another player
    const mover = clients[0];
    const observer = clients[1];
    const before = observer.getPlayerPos(mover.selfId)!;
    for (let step = 0; step < 12; step++) {
      mover.send({
        v: PROTOCOL_VERSION,
        t: 'input',
        seq: ++mover.seq,
        mx: 1,
        mz: 0,
        yaw: -Math.PI / 2,
        pitch: 0,
        flags: 0,
        jEdge: 0,
        rEdge: 0,
        fEdge: 0,
        slot: 0,
        rTick: mover.lastSnapshot?.tick ?? 0,
      });
      await sleep(33);
    }
    await sleep(140);
    const after = observer.getPlayerPos(mover.selfId)!;
    assert.ok(Math.hypot(after.x - before.x, after.z - before.z) > 0.4, `Movement not visible on ${mapId} ${teamSize}v${teamSize}`);

    // 2. Verify shots fired straight across spawn through solid cover do ZERO damage!
    const shooter = clients[0];
    const enemy = clients.find((c) => c.room!.players.find((p) => p.id === c.selfId)!.team === 1)!;
    const sp = shooter.getSelfPos()!;
    const ep = enemy.getSelfPos()!;
    const aimYaw = yawToTarget(sp.x, sp.z, ep.x, ep.z);
    for (let i = 0; i < 6; i++) {
      shooter.send({
        v: PROTOCOL_VERSION,
        t: 'input',
        seq: ++shooter.seq,
        mx: 0,
        mz: 0,
        yaw: aimYaw,
        pitch: 0,
        flags: INPUT_FIRE,
        jEdge: 0,
        rEdge: 0,
        fEdge: ++shooter.fEdge,
        slot: 0,
        rTick: shooter.lastSnapshot?.tick ?? 0,
      });
      await sleep(105);
    }
    await sleep(120);
    assert.equal(shooter.hitConfirms, 0, `Shot penetrated spawn cover on ${mapId} ${teamSize}v${teamSize}!`);
  } finally {
    await Promise.all(clients.map((c) => c.close()));
  }
}

describe('Production multiplayer protocol tests', () => {
  it('verifies all 24 map x team-size combinations (starts, movement visibility, cover blocking)', async () => {
    const srv = createRushpointServer({
      mode: 'lan',
      port: 0,
      maxRooms: 24,
      clientDistDir: path.resolve(process.cwd(), 'dist', 'client'),
    });
    const { port } = await srv.start();
    const wsUrl = `ws://127.0.0.1:${port}/ws`;

    try {
      const jobs: Array<Promise<void>> = [];
      for (const m of MAP_LIST) {
        for (const sz of [1, 2, 3, 4] as TeamSize[]) {
          jobs.push(runMatchCombo(wsUrl, m.id, sz));
        }
      }
      await Promise.all(jobs);
    } finally {
      await srv.stop();
    }
  });

  it('verifies full 1v1 combat damage, death, respawn, win, rematch reset, and edge cases', async () => {
    const srv = createRushpointServer({
      mode: 'online',
      port: 0,
      maxRooms: 1,
      clientDistDir: path.resolve(process.cwd(), 'dist', 'client'),
    });
    const { port } = await srv.start();
    const wsUrl = `ws://127.0.0.1:${port}/ws`;

    let a: TestClient | null = null;
    let b: TestClient | null = null;
    let c: TestClient | null = null;

    try {
      // Bad room code rejected
      a = await connectClient(wsUrl, 'Alice');
      const badCodeErr = a.waitFor((m) => m.t === 'error');
      a.send({ v: PROTOCOL_VERSION, t: 'join_room', code: 'ZZZZZ9', name: 'Alice' });
      await badCodeErr;
      assert.equal(a.errors[0].code, 'ROOM_NOT_FOUND');

      // Create 1v1 room
      const ja = a.waitFor((m) => m.t === 'joined');
      a.send({ v: PROTOCOL_VERSION, t: 'create_room', name: 'Alice', mapId: 'net-yard', teamSize: 1, primary: 'carbine' });
      await ja;
      const code = a.room!.code;

      // SERVER_BUSY on second room creation (maxRooms = 1 in online mode)
      c = await connectClient(wsUrl, 'Charlie');
      const busyErr = c.waitFor((m) => m.t === 'error' && m.code === 'SERVER_BUSY');
      c.send({ v: PROTOCOL_VERSION, t: 'create_room', name: 'Charlie', mapId: 'net-yard', teamSize: 1 });
      await busyErr;

      // Duplicate name rejected
      const dupErr = c.waitFor((m) => m.t === 'error' && m.code === 'DUPLICATE_NAME');
      c.send({ v: PROTOCOL_VERSION, t: 'join_room', code, name: 'alice' });
      await dupErr;

      // Second player joins
      b = await connectClient(wsUrl, 'Bob');
      const jb = b.waitFor((m) => m.t === 'joined');
      b.send({ v: PROTOCOL_VERSION, t: 'join_room', code, name: 'Bob', primary: 'carbine' });
      await jb;

      // Third player rejected (1v1 full)
      const fullErr = c.waitFor((m) => m.t === 'error' && m.code === 'ROOM_FULL');
      c.send({ v: PROTOCOL_VERSION, t: 'join_room', code, name: 'Charlie' });
      await fullErr;
      await c.close();
      c = null;

      // Ready reset on map change
      a.send({ v: PROTOCOL_VERSION, t: 'set_ready', ready: true });
      b.send({ v: PROTOCOL_VERSION, t: 'set_ready', ready: true });
      await a.waitFor((m) => m.t === 'room_state' && m.room.players.every((p) => p.ready));
      a.send({ v: PROTOCOL_VERSION, t: 'set_map', mapId: 'monsoon-market' });
      await a.waitFor((m) => m.t === 'room_state' && m.room.mapId === 'monsoon-market' && m.room.players.every((p) => !p.ready));
      a.send({ v: PROTOCOL_VERSION, t: 'set_map', mapId: 'net-yard' });
      await a.waitFor((m) => m.t === 'room_state' && m.room.mapId === 'net-yard');

      // Disconnect during countdown returns to lobby
      a.send({ v: PROTOCOL_VERSION, t: 'set_ready', ready: true });
      b.send({ v: PROTOCOL_VERSION, t: 'set_ready', ready: true });
      await a.waitFor((m) => m.t === 'room_state' && m.room.players.every((p) => p.ready));
      const mlA = a.waitFor((m) => m.t === 'match_loading');
      const mlB = b.waitFor((m) => m.t === 'match_loading');
      a.send({ v: PROTOCOL_VERSION, t: 'start_match' });
      const [la, lb] = await Promise.all([mlA, mlB]);
      a.send({ v: PROTOCOL_VERSION, t: 'map_loaded', matchId: (la as Extract<ServerMessage, { t: 'match_loading' }>).matchId });
      b.send({ v: PROTOCOL_VERSION, t: 'map_loaded', matchId: (lb as Extract<ServerMessage, { t: 'match_loading' }>).matchId });
      await a.waitFor((m) => m.t === 'match_phase' && m.phase === 'countdown');
      const savedBToken = b.reconnectToken;
      await b.close();
      await a.waitFor((m) => m.t === 'room_state' && m.room.phase === 'lobby');

      // Reconnect Bob into lobby cleanly
      b = await connectClient(wsUrl, 'Bob');
      const rb = b.waitFor((m) => m.t === 'joined');
      b.send({ v: PROTOCOL_VERSION, t: 'reconnect', code, token: savedBToken });
      await rb;

      // Start actual duel!
      a.send({ v: PROTOCOL_VERSION, t: 'set_ready', ready: true });
      b.send({ v: PROTOCOL_VERSION, t: 'set_ready', ready: true });
      await a.waitFor((m) => m.t === 'room_state' && m.room.players.every((p) => p.ready));
      const mlA2 = a.waitFor((m) => m.t === 'match_loading');
      const mlB2 = b.waitFor((m) => m.t === 'match_loading');
      a.send({ v: PROTOCOL_VERSION, t: 'start_match' });
      const [la2, lb2] = await Promise.all([mlA2, mlB2]);
      a.send({ v: PROTOCOL_VERSION, t: 'map_loaded', matchId: (la2 as Extract<ServerMessage, { t: 'match_loading' }>).matchId });
      b.send({ v: PROTOCOL_VERSION, t: 'map_loaded', matchId: (lb2 as Extract<ServerMessage, { t: 'match_loading' }>).matchId });
      await a.waitFor((m) => m.t === 'match_phase' && m.phase === 'playing', 10000);

      // Test authoritative room manipulation directly inside test (verify simultaneous final hits -> sudden death & rematch)
      const room = srv.roomManager.rooms.get(code)!;
      const pA = room.players.get(a.selfId)!;
      const pB = room.players.get(b.selfId)!;

      // Position both facing each other in the open south quay corridor (z = 12.6, zero crates between -3 and +3)
      pA.move.x = -3.0; pA.move.y = 0; pA.move.z = 12.6; pA.spawnProtectTimer = 0;
      pB.move.x = 3.0; pB.move.y = 0; pB.move.z = 12.6; pB.spawnProtectTimer = 0;

      // Fire to kill Bob and verify damage, death, respawn, score
      const kfWait = a.waitFor((m) => m.t === 'kill_feed');
      for (let i = 0; i < 8; i++) {
        a.send({
          v: PROTOCOL_VERSION,
          t: 'input',
          seq: ++a.seq,
          mx: 0,
          mz: 0,
          yaw: -Math.PI / 2,
          pitch: -0.05,
          flags: INPUT_FIRE,
          jEdge: 0,
          rEdge: 0,
          fEdge: ++a.fEdge,
          slot: 0,
          rTick: a.lastSnapshot?.tick ?? 0,
        });
        await sleep(110);
      }
      await kfWait;
      assert.equal(room.scores[0], 1);
      assert.equal(pB.alive, false);

      // Test mid-match reconnect keeps exact HP (no free heal) & pauses 1v1
      pA.hp = 45;
      const aToken = a.reconnectToken;
      await a.close();
      await b.waitFor((m) => m.t === 'match_phase' && m.phase === 'paused');
      a = await connectClient(wsUrl, 'Alice');
      const ra = a.waitFor((m) => m.t === 'joined');
      a.send({ v: PROTOCOL_VERSION, t: 'reconnect', code, token: aToken });
      await ra;
      assert.equal(pA.hp, 45, 'Reconnect must NOT grant free health');
      assert.equal(room.phase, 'playing');

      // Test simultaneous final hits at 9-9 -> Sudden Death!
      room.scores = [9, 9];
      pA.hp = 20; pA.alive = true; pA.spawnProtectTimer = 0; pA.fireCooldown = 0; pA.reloadTimer = 0;
      pA.move.x = -3.0; pA.move.y = 0; pA.move.z = 12.6;
      pB.hp = 20; pB.alive = true; pB.spawnProtectTimer = 0; pB.fireCooldown = 0; pB.reloadTimer = 0;
      pB.move.x = 3.0; pB.move.y = 0; pB.move.z = 12.6;
      // Wait for countdown reset if needed and start
      // Also make sure a's fEdge/seq continue smoothly after reconnect!
      const sdWait = a.waitFor((m) => m.t === 'match_phase' && m.phase === 'sudden_death');
      a.send({ v: PROTOCOL_VERSION, t: 'input', seq: ++a.seq, mx: 0, mz: 0, yaw: -Math.PI / 2, pitch: -0.05, flags: INPUT_FIRE, jEdge: 0, rEdge: 0, fEdge: ++a.fEdge, slot: 0, rTick: room.tickCount });
      b.send({ v: PROTOCOL_VERSION, t: 'input', seq: ++b.seq, mx: 0, mz: 0, yaw: Math.PI / 2, pitch: -0.05, flags: INPUT_FIRE, jEdge: 0, rEdge: 0, fEdge: ++b.fEdge, slot: 0, rTick: room.tickCount });
      await sdWait;
      assert.equal(room.scores[0], 10);
      assert.equal(room.scores[1], 10);

      // Sudden Death winner -> result emitted strictly once!
      pA.hp = 100; pA.alive = true; pA.spawnProtectTimer = 0; pA.fireCooldown = 0; pA.move.x = -3.0; pA.move.z = 12.6;
      pB.hp = 20; pB.alive = true; pB.spawnProtectTimer = 0; pB.fireCooldown = 0; pB.move.x = 3.0; pB.move.z = 12.6;
      const resA = a.waitFor((m) => m.t === 'match_result');
      const resB = b.waitFor((m) => m.t === 'match_result');
      a.send({ v: PROTOCOL_VERSION, t: 'input', seq: ++a.seq, mx: 0, mz: 0, yaw: -Math.PI / 2, pitch: -0.05, flags: INPUT_FIRE, jEdge: 0, rEdge: 0, fEdge: ++a.fEdge, slot: 0, rTick: room.tickCount });
      await Promise.all([resA, resB]);
      await sleep(150);
      assert.equal(a.results.length, 1, 'Match result must be emitted exactly once');
      assert.equal(b.results.length, 1);
      assert.equal(a.results[0].winner, 0);
      assert.equal(a.results[0].reason, 'sudden_death');

      const finalResults = b.results;
      const finalToken = b.reconnectToken;
      await b.close();
      b = await connectClient(wsUrl, 'Bob');
      const replay = b.waitFor((m) => m.t === 'match_result');
      b.send({ v: PROTOCOL_VERSION, t: 'reconnect', code, token: finalToken });
      await replay;
      assert.deepEqual(b.results, finalResults);
      assert.equal(a.results.length, 1, 'Only the reconnecting client needs the result replay');

      // Rematch resets all match state cleanly while keeping group!
      a.send({ v: PROTOCOL_VERSION, t: 'rematch' });
      await a.waitFor((m) => m.t === 'room_state' && m.room.phase === 'lobby' && m.room.scores[0] === 0 && m.room.scores[1] === 0);
      assert.equal(room.players.size, 2);

      // Ownership transfer when owner explicitly leaves
      const oldOwner = a.selfId;
      a.send({ v: PROTOCOL_VERSION, t: 'leave_room' });
      await b.waitFor((m) => m.t === 'room_state' && m.room.ownerId === b!.selfId);
      assert.notEqual(room.ownerId, oldOwner);
      assert.equal(room.ownerId, b.selfId);
    } finally {
      if (a) await a.close();
      if (b) await b.close();
      if (c) await c.close();
      await srv.stop();
    }

    // Server restart clears stale sessions -> reconnect fails cleanly with ROOM_EXPIRED
    const srv2 = createRushpointServer({ mode: 'online', port, maxRooms: 1, clientDistDir: path.resolve(process.cwd(), 'dist', 'client') });
    await srv2.start();
    let d: TestClient | null = null;
    try {
      d = await connectClient(`ws://127.0.0.1:${port}/ws`, 'Alice');
      const exp = d.waitFor((m) => m.t === 'error' && m.code === 'ROOM_EXPIRED');
      d.send({ v: PROTOCOL_VERSION, t: 'reconnect', code: 'AB3CD4', token: '0123456789abcdef0123456789abcdef' });
      await exp;
    } finally {
      if (d) await d.close();
      await srv2.stop();
    }
  });

  it('limits team actions to the TDM host, preserves a ready split and synchronizes shuffles', async () => {
    const srv = createRushpointServer({ mode: 'online', host: '127.0.0.1', port: 0 });
    const { port } = await srv.start();
    const url = `ws://127.0.0.1:${port}/ws`;
    const clients: TestClient[] = [];
    const v = PROTOCOL_VERSION;
    try {
      const host = await connectClient(url, 'Host');
      clients.push(host);
      const created = host.waitFor(m => m.t === 'joined');
      host.send({ v, t: 'create_room', name: host.name, teamSize: 4 });
      await created;
      const code = host.room!.code;
      for (const name of ['A', 'B', 'C']) {
        const guest = await connectClient(url, name);
        clients.push(guest);
        const joined = guest.waitFor(m => m.t === 'joined');
        guest.send({ v, t: 'join_room', name, code });
        await joined;
      }
      const actions = ['auto_balance', 'shuffle_teams'] as const;
      const split = (r: RoomStatePayload) => r.players.map(p => p.team).join('');
      const sync = (check: (r: RoomStatePayload) => boolean) =>
        Promise.all(clients.map(c => c.waitFor(m => m.t === 'room_state' && check(m.room))));
      for (const t of actions) {
        const denied = clients[1].waitFor(m => m.t === 'error' && m.code === 'NOT_OWNER');
        clients[1].send({ v, t });
        await denied;
      }
      const uneven = sync(r => split(r) === '0001');
      clients[1].send({ v, t: 'switch_team', team: 0 });
      await uneven;
      const even = sync(r => split(r) === '0011');
      host.send({ v, t: 'auto_balance' });
      await even;
      const ready = sync(r => r.players.every(p => p.ready));
      for (const c of clients) c.send({ v, t: 'set_ready', ready: true });
      await ready;
      const unchanged = host.waitFor(m => m.t === 'room_state' && !!m.room.notice?.includes('already balanced'));
      host.send({ v, t: 'auto_balance' });
      await unchanged;
      assert.equal(split(host.room!), '0011');
      assert.ok(host.room!.players.every(p => p.ready));
      for (let i = 0; i < 3; i++) {
        const previous = split(host.room!);
        const shuffled = sync(r => split(r) !== previous && r.players.every(p => !p.ready));
        host.send({ v, t: 'shuffle_teams' });
        await shuffled;
        assert.ok(clients.every(c => split(c.room!) === split(host.room!)));
        assert.equal(host.room!.players.filter(p => p.team === 0).length, 2);
      }
      const ffa = sync(r => r.mode === 'ffa');
      host.send({ v, t: 'set_mode', mode: 'ffa' });
      await ffa;
      const hostReady = sync(r => r.players[0].ready);
      host.send({ v, t: 'set_ready', ready: true });
      await hostReady;
      for (const t of actions) {
        const invalid = host.waitFor(m => m.t === 'error' && m.code === 'INVALID_MODE');
        host.send({ v, t });
        await invalid;
        assert.ok(host.room!.players[0].ready);
      }
    } finally {
      await Promise.all(clients.map(c => c.close()));
      await srv.stop();
    }
  });

  it('lets humans join a bot-filled lobby and synchronizes host-only bot changes', async () => {
    const srv = createRushpointServer({ mode: 'lan', host: '127.0.0.1', port: 0 });
    const { port } = await srv.start();
    const url = `ws://127.0.0.1:${port}/ws`;
    const clients: TestClient[] = [];
    const v = PROTOCOL_VERSION;
    try {
      const host = await connectClient(url, 'Host');
      clients.push(host);
      const created = host.waitFor(m => m.t === 'joined');
      host.send({ v, t: 'create_room', name: host.name, teamSize: 2 });
      await created;
      const filled = host.waitFor(m => m.t === 'room_state' && m.room.players.filter(p => p.bot).length === 3);
      host.send({ v, t: 'set_bots', count: 'fill', difficulty: 'easy' });
      await filled;
      const guest = await connectClient(url, 'Guest');
      clients.push(guest);
      const joined = Promise.all(clients.map(c => c.waitFor(m =>
        m.t === 'room_state' && m.room.players.filter(p => p.bot).length === 2)));
      guest.send({ v, t: 'join_room', name: guest.name, code: host.room!.code });
      await joined;
      assert.deepEqual(host.room!.players, guest.room!.players);
      assert.equal(guest.room!.bots?.difficulty, 'easy');
      const denied = guest.waitFor(m => m.t === 'error' && m.code === 'NOT_OWNER');
      guest.send({ v, t: 'set_bots', count: 0, difficulty: 'hard' });
      await denied;
      const disabled = Promise.all(clients.map(c => c.waitFor(m =>
        m.t === 'room_state' && m.room.players.length === 2 && m.room.players.every(p => !p.bot))));
      host.send({ v, t: 'set_bots', count: 0, difficulty: 'normal' });
      await disabled;
    } finally {
      await Promise.all(clients.map(c => c.close()));
      await srv.stop();
    }
  });

  it('rejects 9th player from 4v4 room', async () => {
    const srv = createRushpointServer({ mode: 'lan', port: 0, maxRooms: 1, clientDistDir: path.resolve(process.cwd(), 'dist', 'client') });
    const { port } = await srv.start();
    const wsUrl = `ws://127.0.0.1:${port}/ws`;
    const clients: TestClient[] = [];
    try {
      const host = await connectClient(wsUrl, 'H1');
      clients.push(host);
      const j = host.waitFor((m) => m.t === 'joined');
      host.send({ v: PROTOCOL_VERSION, t: 'create_room', name: 'H1', mapId: 'relay-ridge', teamSize: 4 });
      await j;
      const code = host.room!.code;

      for (let i = 2; i <= 8; i++) {
        const cl = await connectClient(wsUrl, `P${i}`);
        clients.push(cl);
        const jw = cl.waitFor((m) => m.t === 'joined');
        cl.send({ v: PROTOCOL_VERSION, t: 'join_room', code, name: `P${i}` });
        await jw;
      }
      if (!host.room || host.room.players.length < 8) {
        await host.waitFor((m) => m.t === 'room_state' && m.room.players.length === 8);
      }
      assert.equal(host.room!.players.length, 8);

      const ninth = await connectClient(wsUrl, 'P9');
      clients.push(ninth);
      const err = ninth.waitFor((m) => m.t === 'error' && m.code === 'ROOM_FULL');
      ninth.send({ v: PROTOCOL_VERSION, t: 'join_room', code, name: 'P9' });
      await err;
    } finally {
      await Promise.all(clients.map((c) => c.close()));
      await srv.stop();
    }
  });

  it('verifies cannot shrink team size below connected players without kicking anyone', async () => {
    const srv = createRushpointServer({ mode: 'lan', port: 0, maxRooms: 1, clientDistDir: path.resolve(process.cwd(), 'dist', 'client') });
    const { port } = await srv.start();
    const wsUrl = `ws://127.0.0.1:${port}/ws`;
    const clients: TestClient[] = [];
    try {
      for (let i = 1; i <= 3; i++) {
        clients.push(await connectClient(wsUrl, `U${i}`));
      }
      const j = clients[0].waitFor((m) => m.t === 'joined');
      clients[0].send({ v: PROTOCOL_VERSION, t: 'create_room', name: 'U1', mapId: 'net-yard', teamSize: 2 });
      await j;
      const code = clients[0].room!.code;
      for (let i = 1; i < 3; i++) {
        const jw = clients[i].waitFor((m) => m.t === 'joined');
        clients[i].send({ v: PROTOCOL_VERSION, t: 'join_room', code, name: `U${i + 1}` });
        await jw;
      }
      const err = clients[0].waitFor((m) => m.t === 'error' && m.code === 'TOO_MANY_PLAYERS');
      clients[0].send({ v: PROTOCOL_VERSION, t: 'set_team_size', teamSize: 1 });
      await err;
      assert.equal(clients[0].room!.players.length, 3);
      assert.equal(clients[0].room!.teamSize, 2);
    } finally {
      await Promise.all(clients.map((c) => c.close()));
      await srv.stop();
    }
  });

  it('verifies host-only friendly fire toggle, teamkill rules, and spawn protection edge cases', async () => {
    const srv = createRushpointServer({ mode: 'lan', port: 0, maxRooms: 1, clientDistDir: path.resolve(process.cwd(), 'dist', 'client') });
    const { port } = await srv.start();
    const wsUrl = `ws://127.0.0.1:${port}/ws`;
    const clients: TestClient[] = [];
    try {
      for (let i = 1; i <= 4; i++) {
        clients.push(await connectClient(wsUrl, `F${i}`));
      }
      const host = clients[0];
      const j = host.waitFor((m) => m.t === 'joined');
      host.send({ v: PROTOCOL_VERSION, t: 'create_room', name: 'F1', mapId: 'net-yard', teamSize: 2, primary: 'carbine' });
      await j;
      assert.equal(host.room!.friendlyFire, false);
      const code = host.room!.code;
      for (let i = 1; i < 4; i++) {
        const jw = clients[i].waitFor((m) => m.t === 'joined');
        clients[i].send({ v: PROTOCOL_VERSION, t: 'join_room', code, name: `F${i + 1}`, primary: 'carbine' });
        await jw;
      }
      if (host.room!.players.length < 4) {
        await host.waitFor((m) => m.t === 'room_state' && m.room.players.length === 4);
      }

      // Non-owner cannot toggle friendly fire
      const nonOwnerErr = clients[1].waitFor((m) => m.t === 'error' && m.code === 'NOT_OWNER');
      clients[1].send({ v: PROTOCOL_VERSION, t: 'set_friendly_fire', enabled: true });
      await nonOwnerErr;

      // Everyone readies up, then host toggles FF ON -> resets readiness cleanly
      for (const c of clients) c.send({ v: PROTOCOL_VERSION, t: 'set_ready', ready: true });
      await host.waitFor((m) => m.t === 'room_state' && m.room.players.every((p) => p.ready));
      host.send({ v: PROTOCOL_VERSION, t: 'set_friendly_fire', enabled: true });
      await host.waitFor((m) => m.t === 'room_state' && m.room.friendlyFire === true && m.room.players.every((p) => !p.ready));

      // Ready again and start
      for (const c of clients) c.send({ v: PROTOCOL_VERSION, t: 'set_ready', ready: true });
      await host.waitFor((m) => m.t === 'room_state' && m.room.players.every((p) => p.ready));
      const loaders = clients.map((c) => c.waitFor((m) => m.t === 'match_loading'));
      host.send({ v: PROTOCOL_VERSION, t: 'start_match' });
      const loadMsgs = await Promise.all(loaders);
      for (let i = 0; i < clients.length; i++) {
        const lm = loadMsgs[i] as Extract<ServerMessage, { t: 'match_loading' }>;
        clients[i].send({ v: PROTOCOL_VERSION, t: 'map_loaded', matchId: lm.matchId });
      }
      await host.waitFor((m) => m.t === 'match_phase' && m.phase === 'playing', 10000);

      const room = srv.roomManager.rooms.get(code)!;
      const team0 = Array.from(room.players.values()).filter((p) => p.team === 0);
      const shooterP = team0[0];
      const allyP = team0[1];
      const shooterC = clients.find((c) => c.selfId === shooterP.id)!;

      // Place shooter & teammate facing each other on open south quay corridor (z=12.6)
      shooterP.move.x = -3.0; shooterP.move.y = 0; shooterP.move.z = 12.6; shooterP.lastSpawnTick = room.tickCount + 1;
      allyP.move.x = 3.0; allyP.move.y = 0; allyP.move.z = 12.6; allyP.lastSpawnTick = room.tickCount + 1;

      // 1. Spawn-protected ally takes ZERO damage & shooter gets ZERO hit confirms or fake hits,
      //    while shooter immediately LOSES their own spawn protection on firing!
      shooterP.spawnProtectTimer = 1.5;
      allyP.spawnProtectTimer = 1.5;
      const preHits = shooterP.hits;
      shooterC.hitConfirms = 0;
      // Send one press edge per assertion. Holding automatic fire across the
      // wait can queue another shield event before we remove the protection.
      const shieldShotWait = host.waitFor((m) => m.t === 'shots' && m.ev.some((e) => e.sid === shooterP.id)) as Promise<Extract<ServerMessage, { t: 'shots' }>>;
      shooterC.send({
        v: PROTOCOL_VERSION, t: 'input', seq: ++shooterC.seq, mx: 0, mz: 0,
        yaw: -Math.PI / 2, pitch: -0.05, flags: 0,
        jEdge: 0, rEdge: 0, fEdge: ++shooterC.fEdge, slot: 0, rTick: room.tickCount,
      });
      const shieldShot = await shieldShotWait;
      const shieldEv = shieldShot.ev.find((e) => e.sid === shooterP.id)!;
      assert.equal(shieldEv.ht?.[0], 4, 'Spawn-protected player hit must emit ht=4 (shield, no floating decal)');
      await sleep(80);
      assert.equal(shooterP.spawnProtectTimer, 0, 'Firing must immediately drop shooter spawn protection');
      assert.equal(allyP.hp, 100, 'Spawn-protected player must take 0 damage');
      assert.equal(shooterP.hits, preHits, 'Blocked shield shots must not inflate hit stats');
      assert.equal(shooterC.hitConfirms, 0, 'Blocked shield shots must not emit hit_confirm');

      // 2. Unprotected ally with FF ON takes real damage & teamkill does NOT award kill or score!
      allyP.spawnProtectTimer = 0;
      allyP.hp = 20;
      shooterP.fireCooldown = 0;
      const bodyShotWait = host.waitFor((m) => m.t === 'shots' && m.ev.some((e) => e.sid === shooterP.id)) as Promise<Extract<ServerMessage, { t: 'shots' }>>;
      const tkFeedWait = host.waitFor((m) => m.t === 'kill_feed') as Promise<Extract<ServerMessage, { t: 'kill_feed' }>>;
      shooterC.send({
        v: PROTOCOL_VERSION, t: 'input', seq: ++shooterC.seq, mx: 0, mz: 0,
        yaw: -Math.PI / 2, pitch: -0.05, flags: 0,
        jEdge: 0, rEdge: 0, fEdge: ++shooterC.fEdge, slot: 0, rTick: room.tickCount,
      });
      const [bodyShot, tkMsg] = await Promise.all([bodyShotWait, tkFeedWait]);
      const bodyEv = bodyShot.ev.find((e) => e.sid === shooterP.id)!;
      assert.equal(bodyEv.ht?.[0], 2, 'Body hit on player must emit ht=2 (no floating wall decal)');
      assert.equal(tkMsg.tk, true, 'Expected kill_feed tk flag on teamkill');
      assert.equal(allyP.alive, false, 'Teamkill should eliminate teammate');
      assert.equal(allyP.deaths, 1, 'Victim should record a death');
      assert.equal(shooterP.kills, 0, 'Teamkill must NOT award a kill');
      assert.equal(room.scores[0], 0, 'Teamkill must NOT award a team score point');

      // 3. Same-tick mutual shield drop: both protected players firing simultaneously BOTH lose shields & hit each other!
      const enemyP = Array.from(room.players.values()).find((p) => p.team === 1)!;
      const enemyC = clients.find((c) => c.selfId === enemyP.id)!;
      shooterP.alive = true; shooterP.hp = 100; shooterP.spawnProtectTimer = 1.5; shooterP.fireCooldown = 0;
      shooterP.move.x = -3.0; shooterP.move.z = 12.6; shooterP.lastSpawnTick = room.tickCount + 1;
      enemyP.alive = true; enemyP.hp = 100; enemyP.spawnProtectTimer = 1.5; enemyP.fireCooldown = 0;
      enemyP.move.x = 3.0; enemyP.move.z = 12.6; enemyP.lastSpawnTick = room.tickCount + 1;
      // Inject directly onto next tick so both fire on the EXACT same tick
      room.handleMessage(shooterP.id, {
        v: PROTOCOL_VERSION, t: 'input', seq: ++shooterC.seq, mx: 0, mz: 0,
        yaw: -Math.PI / 2, pitch: -0.05, flags: INPUT_FIRE,
        jEdge: 0, rEdge: 0, fEdge: ++shooterC.fEdge, slot: 0, rTick: room.tickCount,
      });
      room.handleMessage(enemyP.id, {
        v: PROTOCOL_VERSION, t: 'input', seq: ++enemyC.seq, mx: 0, mz: 0,
        yaw: Math.PI / 2, pitch: -0.05, flags: INPUT_FIRE,
        jEdge: 0, rEdge: 0, fEdge: ++enemyC.fEdge, slot: 0, rTick: room.tickCount,
      });
      room.tick(1 / 30);
      assert.equal(shooterP.spawnProtectTimer, 0);
      assert.equal(enemyP.spawnProtectTimer, 0);
      assert.ok(shooterP.hp < 100 && enemyP.hp < 100, `Expected symmetric same-tick damage (shooter=${shooterP.hp}, enemy=${enemyP.hp})`);

      // 4. Accidental teamkill during TDM Sudden Death (FF ON) must NOT prematurely end match as draw!
      room.phase = 'sudden_death';
      room.suddenDeathLeftSec = 45;
      room.scores = [5, 5];
      shooterP.alive = true; shooterP.hp = 100; shooterP.spawnProtectTimer = 0; shooterP.fireCooldown = 0;
      shooterP.move.x = -3.0; shooterP.move.z = 12.6; shooterP.lastSpawnTick = room.tickCount + 1;
      allyP.alive = true; allyP.hp = 15; allyP.spawnProtectTimer = 0;
      allyP.move.x = 3.0; allyP.move.z = 12.6; allyP.lastSpawnTick = room.tickCount + 1;
      enemyP.alive = false; enemyP.respawnTimer = 10;
      room.handleMessage(shooterP.id, {
        v: PROTOCOL_VERSION, t: 'input', seq: ++shooterC.seq, mx: 0, mz: 0,
        yaw: -Math.PI / 2, pitch: -0.05, flags: INPUT_FIRE,
        jEdge: 0, rEdge: 0, fEdge: ++shooterC.fEdge, slot: 0, rTick: room.tickCount,
      });
      room.tick(1 / 30);
      assert.equal(allyP.alive, false, 'Teamkill should eliminate teammate');
      assert.equal(room.phase, 'sudden_death', 'Teamkill during Sudden Death must NOT cause a false draw');
      assert.deepEqual(room.scores, [5, 5], 'Teamkill must not change scores');

      // 5. Same-tick mutual enemy kills keep Sudden Death running; 60s expiry still draws cleanly
      shooterP.alive = true; shooterP.hp = 15; shooterP.spawnProtectTimer = 0; shooterP.fireCooldown = 0;
      shooterP.move.x = -3.0; shooterP.move.z = 12.6; shooterP.lastSpawnTick = room.tickCount + 1;
      enemyP.alive = true; enemyP.hp = 15; enemyP.spawnProtectTimer = 0; enemyP.fireCooldown = 0;
      enemyP.move.x = 3.0; enemyP.move.z = 12.6; enemyP.lastSpawnTick = room.tickCount + 1;
      room.handleMessage(shooterP.id, {
        v: PROTOCOL_VERSION, t: 'input', seq: ++shooterC.seq, mx: 0, mz: 0,
        yaw: -Math.PI / 2, pitch: -0.05, flags: INPUT_FIRE,
        jEdge: 0, rEdge: 0, fEdge: ++shooterC.fEdge, slot: 0, rTick: room.tickCount,
      });
      room.handleMessage(enemyP.id, {
        v: PROTOCOL_VERSION, t: 'input', seq: ++enemyC.seq, mx: 0, mz: 0,
        yaw: Math.PI / 2, pitch: -0.05, flags: INPUT_FIRE,
        jEdge: 0, rEdge: 0, fEdge: ++enemyC.fEdge, slot: 0, rTick: room.tickCount,
      });
      room.tick(1 / 30);
      assert.equal(room.phase, 'sudden_death', 'Mutual trade with time remaining should continue Sudden Death');
      assert.deepEqual(room.scores, [6, 6]);
      room.suddenDeathLeftSec = 0.01;
      room.tick(1 / 30);
      assert.equal(room.phase, 'ended', 'Sudden Death clock expiry while tied should end in draw');
    } finally {
      await Promise.all(clients.map((c) => c.close()));
      await srv.stop();
    }
  });

  it('verifies Free-For-All deathmatch (2–8 limit, mode switch, safe random spawns, scoring, win)', async () => {
    const srv = createRushpointServer({ mode: 'lan', port: 0, maxRooms: 1, clientDistDir: path.resolve(process.cwd(), 'dist', 'client') });
    const { port } = await srv.start();
    const wsUrl = `ws://127.0.0.1:${port}/ws`;
    const clients: TestClient[] = [];
    try {
      // 1. Create FFA room & confirm 1 player cannot start (min = 2)
      const host = await connectClient(wsUrl, 'Solo');
      clients.push(host);
      const jh = host.waitFor((m) => m.t === 'joined');
      host.send({ v: PROTOCOL_VERSION, t: 'create_room', name: 'Solo', mode: 'ffa', mapId: 'net-yard', primary: 'carbine' });
      await jh;
      assert.equal(host.room!.mode, 'ffa');
      host.send({ v: PROTOCOL_VERSION, t: 'set_ready', ready: true });
      await host.waitFor((m) => m.t === 'room_state' && m.room.players[0].ready);
      const soloStartErr = host.waitFor((m) => m.t === 'error' && m.code === 'CANNOT_START');
      host.send({ v: PROTOCOL_VERSION, t: 'start_match' });
      await soloStartErr;

      // 2. Fill to 8 players; 9th player rejected (max = 8)
      const code = host.room!.code;
      for (let i = 2; i <= 8; i++) {
        const cl = await connectClient(wsUrl, `F${i}`);
        clients.push(cl);
        const jw = cl.waitFor((m) => m.t === 'joined');
        cl.send({ v: PROTOCOL_VERSION, t: 'join_room', code, name: `F${i}`, primary: 'carbine' });
        await jw;
      }
      if (host.room!.players.length < 8) {
        await host.waitFor((m) => m.t === 'room_state' && m.room.players.length === 8);
      }
      const colorSet = new Set(host.room!.players.map((pl) => pl.colorIndex));
      assert.equal(colorSet.size, 8, `Expected 8 unique FFA player colors, got ${Array.from(colorSet).join(',')}`);
      const ninth = await connectClient(wsUrl, 'F9');
      clients.push(ninth);
      const fullErr = ninth.waitFor((m) => m.t === 'error' && m.code === 'ROOM_FULL');
      ninth.send({ v: PROTOCOL_VERSION, t: 'join_room', code, name: 'F9' });
      await fullErr;
      await ninth.close();
      clients.pop();

      // 3. Switching FFA -> TDM with 8 players auto-expands teamSize to 4 and balances cleanly!
      host.send({ v: PROTOCOL_VERSION, t: 'set_mode', mode: 'tdm' });
      await host.waitFor((m) => m.t === 'room_state' && m.room.mode === 'tdm' && m.room.teamSize === 4);
      assert.equal(host.room!.players.filter((p) => p.team === 0).length, 4);
      assert.equal(host.room!.players.filter((p) => p.team === 1).length, 4);
      // Switch back to FFA for live 8-player match
      host.send({ v: PROTOCOL_VERSION, t: 'set_mode', mode: 'ffa' });
      await host.waitFor((m) => m.t === 'room_state' && m.room.mode === 'ffa');

      // 4. All 8 ready & start -> verify all 8 spawn cleanly in safe, well-spaced open areas!
      for (const c of clients) c.send({ v: PROTOCOL_VERSION, t: 'set_ready', ready: true });
      await host.waitFor((m) => m.t === 'room_state' && m.room.players.every((p) => p.ready));
      const loaders = clients.map((c) => c.waitFor((m) => m.t === 'match_loading'));
      host.send({ v: PROTOCOL_VERSION, t: 'start_match' });
      const loadMsgs = await Promise.all(loaders);
      for (let i = 0; i < clients.length; i++) {
        const lm = loadMsgs[i] as Extract<ServerMessage, { t: 'match_loading' }>;
        assert.equal(lm.mode, 'ffa');
        clients[i].send({ v: PROTOCOL_VERSION, t: 'map_loaded', matchId: lm.matchId });
      }
      await host.waitFor((m) => m.t === 'match_phase' && m.phase === 'playing', 10000);

      const room = srv.roomManager.rooms.get(code)!;
      const cmap = getCompiledMap(MAPS['net-yard'], 4);
      const players = Array.from(room.players.values());
      assert.equal(players.length, 8);
      for (let i = 0; i < players.length; i++) {
        const a = players[i];
        assert.equal(hasHeadroom(cmap, a.move.x, a.move.y, a.move.z, PLAYER_HEIGHT, PLAYER_RADIUS), true);
        for (let j = i + 1; j < players.length; j++) {
          const b = players[j];
          const d = Math.hypot(a.move.x - b.move.x, a.move.z - b.move.z);
          assert.ok(d >= 4.0, `FFA initial spawns too close: ${d.toFixed(2)}m`);
        }
      }

      // 5. Same-team-id player IS a valid enemy in FFA & hitting target score wins with winnerPlayerId!
      const killer = players[0];
      const victim = players.find((pl) => pl.id !== killer.id && pl.team === killer.team)!;
      const killerC = clients.find((c) => c.selfId === killer.id)!;
      killer.kills = FFA_TARGET_SCORE - 1;
      killer.spawnProtectTimer = 0;
      killer.fireCooldown = 0;
      killer.move.x = -3.0; killer.move.y = 0; killer.move.z = 12.6; killer.lastSpawnTick = room.tickCount + 1;
      victim.spawnProtectTimer = 0;
      victim.hp = 20;
      victim.move.x = 3.0; victim.move.y = 0; victim.move.z = 12.6; victim.lastSpawnTick = room.tickCount + 1;

      const resWait = host.waitFor((m) => m.t === 'match_result') as Promise<Extract<ServerMessage, { t: 'match_result' }>>;
      room.handleMessage(killer.id, {
        v: PROTOCOL_VERSION, t: 'input', seq: ++killerC.seq, mx: 0, mz: 0,
        yaw: -Math.PI / 2, pitch: -0.05, flags: INPUT_FIRE,
        jEdge: 0, rEdge: 0, fEdge: ++killerC.fEdge, slot: 0, rTick: room.tickCount,
      });
      room.tick(1 / 30);
      const resMsg = await resWait;
      assert.equal(resMsg.result.mode, 'ffa');
      assert.equal(resMsg.result.winnerPlayerId, killer.id);
      assert.equal(resMsg.result.winnerName, killer.name);
      assert.equal(resMsg.result.scores[0], FFA_TARGET_SCORE);
      assert.equal(victim.alive, false);
    } finally {
      await Promise.all(clients.map((c) => c.close()));
      await srv.stop();
    }
  });

  it('verifies FFA random weapons toggle (host-only, resets ready, changes on every respawn, off in TDM)', async () => {
    const srv = createRushpointServer({ mode: 'lan', port: 0, maxRooms: 1, clientDistDir: path.resolve(process.cwd(), 'dist', 'client') });
    const { port } = await srv.start();
    const wsUrl = `ws://127.0.0.1:${port}/ws`;
    const clients: TestClient[] = [];
    try {
      // 1. Rejected in TDM mode
      const host = await connectClient(wsUrl, 'RHost');
      clients.push(host);
      const jh = host.waitFor((m) => m.t === 'joined');
      host.send({ v: PROTOCOL_VERSION, t: 'create_room', name: 'RHost', mode: 'tdm', mapId: 'net-yard', teamSize: 1, ffaRandomWeapons: true });
      await jh;
      assert.equal(host.room!.ffaRandomWeapons, false, 'TDM must never enable FFA random weapons');
      const badModeErr = host.waitFor((m) => m.t === 'error' && m.code === 'INVALID_MODE');
      host.send({ v: PROTOCOL_VERSION, t: 'set_ffa_random_weapons', enabled: true });
      await badModeErr;

      // 2. Switch to FFA, join 3 more players (4 total)
      host.send({ v: PROTOCOL_VERSION, t: 'set_mode', mode: 'ffa' });
      await host.waitFor((m) => m.t === 'room_state' && m.room.mode === 'ffa' && m.room.ffaRandomWeapons === false);
      const code = host.room!.code;
      for (let i = 2; i <= 4; i++) {
        const cl = await connectClient(wsUrl, `RP${i}`);
        clients.push(cl);
        const jw = cl.waitFor((m) => m.t === 'joined');
        cl.send({ v: PROTOCOL_VERSION, t: 'join_room', code, name: `RP${i}`, primary: 'carbine' });
        await jw;
      }
      if (host.room!.players.length < 4) {
        await host.waitFor((m) => m.t === 'room_state' && m.room.players.length === 4);
      }

      // 3. Non-owner rejected
      const nonOwnerErr = clients[1].waitFor((m) => m.t === 'error' && m.code === 'NOT_OWNER');
      clients[1].send({ v: PROTOCOL_VERSION, t: 'set_ffa_random_weapons', enabled: true });
      await nonOwnerErr;

      // 4. Ready reset when host enables random weapons
      for (const c of clients) c.send({ v: PROTOCOL_VERSION, t: 'set_ready', ready: true });
      await host.waitFor((m) => m.t === 'room_state' && m.room.players.every((p) => p.ready));
      host.send({ v: PROTOCOL_VERSION, t: 'set_ffa_random_weapons', enabled: true });
      await host.waitFor((m) => m.t === 'room_state' && m.room.ffaRandomWeapons === true && m.room.players.every((p) => !p.ready));

      // 5. Ready again & start match
      for (const c of clients) c.send({ v: PROTOCOL_VERSION, t: 'set_ready', ready: true });
      await host.waitFor((m) => m.t === 'room_state' && m.room.players.every((p) => p.ready));
      const loaders = clients.map((c) => c.waitFor((m) => m.t === 'match_loading'));
      host.send({ v: PROTOCOL_VERSION, t: 'start_match' });
      const loadMsgs = await Promise.all(loaders);
      for (let i = 0; i < clients.length; i++) {
        const lm = loadMsgs[i] as Extract<ServerMessage, { t: 'match_loading' }>;
        clients[i].send({ v: PROTOCOL_VERSION, t: 'map_loaded', matchId: lm.matchId });
      }
      await host.waitFor((m) => m.t === 'match_phase' && m.phase === 'playing', 10000);

      // 6. Verify every player spawned with a valid random primary + full mag,
      //    and across 10 respawns each (40 respawns), every respawn ALWAYS changes the weapon!
      const room = srv.roomManager.rooms.get(code)!;
      const players = Array.from(room.players.values());
      const seen = new Set<string>();
      for (const p of players) {
        assert.ok(PRIMARY_WEAPONS.includes(p.primary));
        assert.equal(p.activeSlot, 0);
        assert.equal(p.ammo[0], WEAPONS[p.primary].magSize);
        seen.add(p.primary);
      }

      // Calling set_primary while alive must NOT overwrite random weapon
      const testP = players[0];
      const beforeSet = testP.primary;
      const overrideTo = PRIMARY_WEAPONS.find((w) => w !== beforeSet)!;
      room.handleMessage(testP.id, { v: PROTOCOL_VERSION, t: 'set_primary', primary: overrideTo });
      assert.equal(testP.primary, beforeSet, 'set_primary must not overwrite active gun during random-weapon FFA');

      for (let round = 0; round < 10; round++) {
        const prevMap = new Map<number, string>();
        for (const p of players) {
          prevMap.set(p.id, p.primary);
          // Even if a player died holding their pistol (slot 1), respawn must assign a new random primary in slot 0!
          p.activeSlot = 1;
          p.lastSlot = 1;
          p.alive = false;
          p.respawnTimer = 0.01;
        }
        room.tick(1 / 30);
        for (const p of players) {
          assert.equal(p.alive, true, `Player ${p.name} should have respawned`);
          assert.notEqual(p.primary, prevMap.get(p.id), `Player ${p.name} must get a DIFFERENT gun on respawn`);
          assert.equal(p.activeSlot, 0, 'Respawn must switch back to primary slot');
          assert.equal(p.ammo[0], WEAPONS[p.primary].magSize, 'Respawn must grant full mag for new random primary');
          seen.add(p.primary);
        }
      }
      assert.equal(seen.size, PRIMARY_WEAPONS.length, `Expected all 4 primary weapons across 40 respawns, saw ${Array.from(seen).join(',')}`);

      // 6b. Real kill -> verify pre-rolled nextPrimary is sent ONLY to the dead player in snapshot tuple[19]
      //     and matches the exact weapon equipped when that player respawns!
      const killerP = players[0];
      const victimP = players[1];
      const killerC = clients.find((c) => c.selfId === killerP.id)!;
      const victimC = clients.find((c) => c.selfId === victimP.id)!;
      const prevVictimWep = victimP.primary;
      killerP.alive = true; killerP.spawnProtectTimer = 0; killerP.fireCooldown = 0; killerP.reloadTimer = 0;
      killerP.move.x = -3.0; killerP.move.y = 0; killerP.move.z = 12.6; killerP.lastSpawnTick = room.tickCount + 1;
      victimP.alive = true; victimP.hp = 10; victimP.spawnProtectTimer = 0;
      victimP.move.x = 3.0; victimP.move.y = 0; victimP.move.z = 12.6; victimP.lastSpawnTick = room.tickCount + 1;

      const deadSnapWait = victimC.waitFor(
        (m) => m.t === 'snapshot' && m.p.some((t) => t[0] === victimP.id && (t[7] & PF_ALIVE) === 0)
      ) as Promise<Extract<ServerMessage, { t: 'snapshot' }>>;
      const otherSnapWait = killerC.waitFor(
        (m) => m.t === 'snapshot' && m.p.some((t) => t[0] === victimP.id && (t[7] & PF_ALIVE) === 0)
      ) as Promise<Extract<ServerMessage, { t: 'snapshot' }>>;

      room.handleMessage(killerP.id, {
        v: PROTOCOL_VERSION, t: 'input', seq: ++killerC.seq, mx: 0, mz: 0,
        yaw: -Math.PI / 2, pitch: -0.05, flags: INPUT_FIRE,
        jEdge: 0, rEdge: 0, fEdge: ++killerC.fEdge, slot: 0, rTick: room.tickCount,
      });
      room.tick(1 / 30);
      room.tick(1 / 30); // trigger snapshot broadcast cleanly
      const [deadSnap, otherSnap] = await Promise.all([deadSnapWait, otherSnapWait]);
      const deadSelfTuple = deadSnap.p.find((t) => t[0] === victimP.id)!;
      const otherTuple = otherSnap.p.find((t) => t[0] === victimP.id)!;
      const previewedIdx = deadSelfTuple[19];
      assert.ok(victimP.nextRandomPrimary, 'Expected server to pre-roll nextRandomPrimary on death');
      assert.notEqual(victimP.nextRandomPrimary, prevVictimWep, 'Pre-rolled next weapon must differ from previous weapon');
      assert.equal(previewedIdx, WEAPON_INDEX[victimP.nextRandomPrimary!], 'Dead player snapshot tuple[19] must match pre-rolled weapon');
      assert.equal(otherTuple.length, 19, 'Other players must NOT receive another player\'s next weapon preview');

      const expectedAfterRespawn = victimP.nextRandomPrimary!;
      victimP.respawnTimer = 0.01;
      room.tick(1 / 30);
      assert.equal(victimP.alive, true);
      assert.equal(victimP.primary, expectedAfterRespawn, 'Respawned player must receive the exact pre-rolled weapon');
      assert.equal(victimP.nextRandomPrimary, null, 'nextRandomPrimary must clear after respawn');

      // 7. Switching back to lobby then TDM clears ffaRandomWeapons cleanly
      room.phase = 'lobby';
      host.send({ v: PROTOCOL_VERSION, t: 'set_mode', mode: 'tdm' });
      await host.waitFor((m) => m.t === 'room_state' && m.room.mode === 'tdm' && m.room.ffaRandomWeapons === false);
    } finally {
      await Promise.all(clients.map((c) => c.close()));
      await srv.stop();
    }
  });

  it('allows exact Capacitor WebView origins in online mode while rejecting untrusted origins', async () => {
    const srv = createRushpointServer({
      mode: 'online',
      port: 0,
      maxRooms: 1,
      publicOrigin: 'https://rushpoint.example',
      clientDistDir: path.resolve(process.cwd(), 'dist', 'client'),
    });
    const { port } = await srv.start();
    const wsUrl = `ws://127.0.0.1:${port}/ws`;

    const tryUpgrade = (origin?: string) =>
      new Promise<number>((resolve, reject) => {
        const ws = new WebSocket(wsUrl, origin ? { headers: { Origin: origin } } : undefined);
        ws.once('open', () => {
          ws.close();
          resolve(101);
        });
        ws.once('unexpected-response', (_req, res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        ws.once('error', reject);
      });

    try {
      for (const allowed of [
        undefined,
        'http://localhost',
        'https://localhost',
        'capacitor://localhost',
        'https://rushpoint.example',
        `http://127.0.0.1:${port}`,
      ]) {
        assert.equal(await tryUpgrade(allowed), 101, `Expected origin ${allowed ?? '<none>'} to be allowed`);
      }

      for (const blocked of [
        'https://evil.example',
        'http://localhost:5173',
        'http://localhost.evil.example',
        'http://127.0.0.1:9999',
      ]) {
        assert.equal(await tryUpgrade(blocked), 403, `Expected origin ${blocked} to be rejected with 403`);
      }
    } finally {
      await srv.stop();
    }
  });

  it('shares an in-flight client connection and ignores close events from an earlier connection', async (t) => {
    const srv = createRushpointServer({ mode: 'online', port: 0, host: '127.0.0.1' });
    const { port } = await srv.start();
    const statuses: string[] = [];
    const client = new NetworkClient({
      onStatus: (status) => statuses.push(status),
      onMessage: () => {},
    });
    try {
      // The browser normally derives this URL from window.location.
      t.mock.method(client, 'getWsUrl', () => `ws://127.0.0.1:${port}/ws`);
      const pending = client.connect();
      assert.equal(client.connect(), pending);
      await pending;
      client.close();
      await client.connect();
      assert.equal(client.isOpen(), true);
      assert.deepEqual(statuses, ['connecting', 'connected', 'disconnected', 'connecting', 'connected']);
    } finally {
      client.close();
      await srv.stop();
    }
  });

  it('keeps the replacement socket connected when the old socket closes late', async () => {
    const srv = createRushpointServer({ mode: 'online', port: 0, host: '127.0.0.1' });
    const { port } = await srv.start();
    const url = `ws://127.0.0.1:${port}/ws`;
    const clients: TestClient[] = [];
    try {
      const old = await connectClient(url, 'Host');
      clients.push(old);
      const joined = old.waitFor((m) => m.t === 'joined');
      old.send({ v: PROTOCOL_VERSION, t: 'create_room', name: 'Host', mapId: 'net-yard', teamSize: 1 });
      await joined;
      const code = old.room!.code;
      const replacement = await connectClient(url, 'Host');
      clients.push(replacement);
      const closed = new Promise<number>((resolve) => old.ws.once('close', resolve));
      const rejoined = replacement.waitFor((m) => m.t === 'joined');
      replacement.send({ v: PROTOCOL_VERSION, t: 'reconnect', code, token: old.reconnectToken });
      await rejoined;
      assert.equal(await closed, 4000);
      assert.equal(replacement.selfId, old.selfId);
      const ready = replacement.waitFor((m) => m.t === 'room_state' && m.room.players[0].ready, 2000);
      replacement.send({ v: PROTOCOL_VERSION, t: 'set_ready', ready: true });
      await ready;
      const room = srv.roomManager.rooms.get(code)!;
      assert.equal(room.players.get(old.selfId)?.connected, true);
      assert.equal(srv.roomManager.telemetry.disconnects, 0);
    } finally {
      await Promise.all(clients.map((c) => c.close()));
      await srv.stop();
    }
  });

  it('queues burst inputs without dropping movement ticks and tracks app-level RTT in online mode', async () => {
    const srv = createRushpointServer({
      mode: 'online',
      port: 0,
      maxRooms: 1,
      clientDistDir: path.resolve(process.cwd(), 'dist', 'client'),
    });
    const { port } = await srv.start();
    const wsUrl = `ws://127.0.0.1:${port}/ws`;
    const clients: TestClient[] = [];
    try {
      const host = await connectClient(wsUrl, 'H1');
      const guest = await connectClient(wsUrl, 'G1');
      clients.push(host, guest);
      const hj = host.waitFor((m) => m.t === 'joined');
      host.send({ v: PROTOCOL_VERSION, t: 'create_room', name: 'H1', mapId: 'net-yard', teamSize: 1 });
      await hj;
      const code = host.room!.code;
      const gj = guest.waitFor((m) => m.t === 'joined');
      guest.send({ v: PROTOCOL_VERSION, t: 'join_room', code, name: 'G1' });
      await gj;
      await host.waitFor((m) => m.t === 'room_state' && m.room.players.length === 2);

      const room = srv.roomManager.rooms.get(code)!;
      const p1 = Array.from(room.players.values()).find((p) => p.name === 'H1')!;
      const p2 = Array.from(room.players.values()).find((p) => p.name === 'G1')!;
      room.phase = 'playing';
      p1.alive = true;
      p1.move.x = -16; p1.move.y = 0; p1.move.z = 0; p1.move.grounded = true;
      p2.alive = true;
      p2.move.x = 16; p2.move.y = 0; p2.move.z = 0; p2.move.grounded = true;

      // App-level ping carries true end-to-end RTT (not overwritten by proxy pong in online mode)
      room.handleMessage(p1.id, { v: PROTOCOL_VERSION, t: 'ping', cid: 1, rtt: 118 });
      assert.equal(Math.round(p1.ping), 118, 'Expected server p.ping to record app-level RTT');
      assert.equal(room.buildRoomState().players.find((p) => p.id === p1.id)!.ping, 118);

      // Simulate TCP jitter burst: 2 movement inputs arrive before 1 server tick runs
      const startX = p1.move.x;
      const startZ = p1.move.z;
      room.handleMessage(p1.id, {
        v: PROTOCOL_VERSION, t: 'input', seq: 1, mx: 1, mz: 0, yaw: 0, pitch: 0,
        flags: 0, jEdge: 0, rEdge: 0, fEdge: 0, slot: 0, rTick: 0,
      });
      room.handleMessage(p1.id, {
        v: PROTOCOL_VERSION, t: 'input', seq: 2, mx: 1, mz: 0, yaw: 0, pitch: 0,
        flags: 0, jEdge: 0, rEdge: 0, fEdge: 0, slot: 0, rTick: 0,
      });
      assert.equal(p1.inputQueue.length, 2, 'Expected both burst inputs queued');
      room.tick(1 / 30);
      assert.equal(p1.lastSeq, 1, 'Tick 1 must process seq 1 first instead of overwriting it');
      assert.equal(p1.inputQueue.length, 1);
      const after1Dist = Math.hypot(p1.move.x - startX, p1.move.z - startZ);
      room.tick(1 / 30);
      assert.equal(p1.lastSeq, 2, 'Tick 2 must process seq 2 sequentially');
      assert.equal(p1.inputQueue.length, 0);
      const after2Dist = Math.hypot(p1.move.x - startX, p1.move.z - startZ);
      assert.ok(after2Dist > after1Dist, 'Both queued ticks must advance player position');

      // Queue stays bounded at 6 under large bursts and folds dropped edge counters forward
      for (let s = 3; s <= 10; s++) {
        room.handleMessage(p1.id, {
          v: PROTOCOL_VERSION, t: 'input', seq: s, mx: 1, mz: 0, yaw: 0, pitch: 0,
          flags: 0, jEdge: s === 3 ? 1 : 0, rEdge: 0, fEdge: 0, slot: 0, rTick: 0,
        });
      }
      assert.equal(p1.inputQueue.length, 6, 'Queue must stay capped at 6 ticks');
      assert.equal(p1.input.jEdge, 1, 'Dropped input jump edge must be folded forward');
      assert.equal(p1.lastSeq, 4, 'Dropped seqs must advance lastSeq so client reconciles');
    } finally {
      await Promise.all(clients.map((c) => c.close()));
      await srv.stop();
    }
  });
});

// Keep TARGET_SCORES imported cleanly
void TARGET_SCORES;
