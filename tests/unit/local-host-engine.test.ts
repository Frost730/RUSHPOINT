import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalHostEngine } from '../../src/client/localHostEngine.js';
import { LOBBY_IDLE_TIMEOUT_SEC, PROTOCOL_VERSION } from '../../src/shared/constants.js';
import type { ServerMessage } from '../../src/shared/types.js';

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => queueMicrotask(() => queueMicrotask(resolve)));
}

test('host shares one fixed-step clock across frame and timer stalls', (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrameId = 0;
  const oldRequest = globalThis.requestAnimationFrame;
  const oldCancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (cb) => {
    frames.set(++nextFrameId, cb);
    return nextFrameId;
  };
  globalThis.cancelAnimationFrame = (id) => { frames.delete(id); };
  const engine = new LocalHostEngine({ sendBatch() {}, closeClient() {} });
  t.after(() => {
    engine.stop();
    if (oldRequest) globalThis.requestAnimationFrame = oldRequest;
    else Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
    if (oldCancel) globalThis.cancelAnimationFrame = oldCancel;
    else Reflect.deleteProperty(globalThis, 'cancelAnimationFrame');
  });
  let ticks = 0;
  t.mock.method(engine.roomManager, 'tickAll', () => { ticks++; });
  const frameAt = (ms: number) => {
    now = ms;
    assert.equal(frames.size, 1);
    const [id, cb] = [...frames.entries()][0];
    frames.delete(id);
    cb(ms);
  };

  engine.start();
  engine.start();
  // Simulate a 200 ms held touch in which only frame callbacks run.
  for (let i = 1; i <= 12; i++) frameAt(i * 1000 / 60 + 0.1);
  assert.equal(ticks, 6);
  t.mock.timers.tick(200);
  assert.equal(ticks, 6, 'late timer must not duplicate frame-driven ticks');
  now = 234;
  t.mock.timers.tick(34);
  assert.equal(ticks, 7, 'timer must keep a stalled renderer from blocking hosting');
  frameAt(235);
  assert.equal(ticks, 7);
  frameAt(5000);
  assert.equal(ticks, 9, 'a long suspension has a two-step catch-up limit');
  frameAt(5017);
  assert.equal(ticks, 9, 'old debt must be discarded');
  engine.stop();
  assert.equal(frames.size, 0);
  now = 6000;
  t.mock.timers.tick(1000);
  assert.equal(ticks, 9);
});

test('Android LAN discovery advertises human seats while bots fill the roster and play', async () => {
  const advertised: number[] = [];
  const remote: ServerMessage[] = [];
  const engine = new LocalHostEngine({
    onMeta: (_, room) => { if (room) advertised.push(room.players); },
    sendBatch: items => { for (const item of items) remote.push(JSON.parse(item.data)); },
    closeClient() {},
  });
  const v = PROTOCOL_VERSION;
  try {
    engine.openLoopback(() => {});
    engine.sendLoopback(JSON.stringify({ v, t: 'create_room', name: 'Host', teamSize: 2 }));
    const [room] = engine.roomManager.rooms.values();
    engine.sendLoopback(JSON.stringify({ v, t: 'set_bots', count: 'fill', difficulty: 'normal' }));
    assert.equal(room.players.size, 4);
    engine.handleRemoteOpen(1);
    engine.handleRemoteMessage(1, JSON.stringify({ v, t: 'join_room', name: 'Guest', code: room.code }));
    // Discovery publishes roster changes on the host clock, not in the join callback.
    engine.start();
    assert.deepEqual(advertised, [1, 2]);
    engine.sendLoopback(JSON.stringify({ v, t: 'set_ready', ready: true }));
    engine.handleRemoteMessage(1, JSON.stringify({ v, t: 'set_ready', ready: true }));
    engine.sendLoopback(JSON.stringify({ v, t: 'start_match' }));
    const loaded = JSON.stringify({ v, t: 'map_loaded', matchId: room.matchId });
    engine.sendLoopback(loaded);
    engine.handleRemoteMessage(1, loaded);
    await flushMicrotasks();
    assert.equal(room.phase, 'countdown');
    assert.ok(remote.some(m => m.t === 'snapshot' && m.p.length === 4));
    assert.ok(remote.every(m => m.t !== 'error'));
  } finally {
    engine.stop();
  }
});

test('Android host ignores replaced remote events and delivers idle expiry to both players', async () => {
  const host: ServerMessage[] = [];
  const remote: ServerMessage[] = [];
  const closed: number[] = [];
  const engine = new LocalHostEngine({
    sendBatch: (items) => {
      for (const item of items) if (item.id === 2) remote.push(JSON.parse(item.data));
    },
    closeClient: (id) => closed.push(id),
  }, 1);
  const v = PROTOCOL_VERSION;
  try {
    engine.openLoopback((raw) => host.push(JSON.parse(raw)));
    engine.sendLoopback(JSON.stringify({ v, t: 'create_room', name: 'Host' }));
    const [room] = engine.roomManager.rooms.values();
    const code = room.code;
    engine.handleRemoteOpen(1);
    engine.handleRemoteMessage(1, JSON.stringify({ v, t: 'join_room', name: 'Guest', code }));
    const guest = [...room.players.values()].find((p) => p.name === 'Guest')!;
    engine.handleRemoteOpen(2);
    engine.handleRemoteMessage(2, JSON.stringify({ v, t: 'reconnect', token: guest.reconnectToken, code }));
    engine.handleRemoteMessage(1, JSON.stringify({ v, t: 'leave_room' }));
    assert.deepEqual(closed, [1]);
    engine.handleRemoteMessage(2, JSON.stringify({ v, t: 'set_ready', ready: true }));
    assert.equal(guest.connected, true);
    assert.equal(guest.ready, true);
    room.lastActivityAt -= LOBBY_IDLE_TIMEOUT_SEC * 1000;
    engine.roomManager.tickAll();
    await flushMicrotasks();
    for (const messages of [host, remote]) {
      assert.ok(messages.some((m) => m.t === 'error' && m.code === 'ROOM_EXPIRED'));
    }
    assert.equal(engine.roomManager.rooms.size, 0);
    engine.handleRemoteMessage(2, JSON.stringify({ v, t: 'create_room', name: 'Guest' }));
    assert.equal(engine.roomManager.rooms.size, 1);
    engine.stop();
    assert.deepEqual(closed, [1, 2], 'Native transport may omit wsClose for server-initiated closes');
  } finally {
    engine.stop();
  }
});

test('LocalHostEngine runs loopback host + remote player join, batching, SERVER_BUSY, and instant leave cleanup', async () => {
  const hostMsgs: ServerMessage[] = [];
  const remoteBatches: Array<Array<{ id: number; data: string }>> = [];
  const remoteClosed: number[] = [];
  const metaCounts: number[] = [];
  const metaRooms: Array<{ code: string; players: number; maxPlayers: number } | null> = [];

  const engine = new LocalHostEngine(
    {
      sendBatch: (items) => remoteBatches.push(items),
      closeClient: (id) => remoteClosed.push(id),
      onMeta: (activeRooms, activeRoom) => {
        metaCounts.push(activeRooms);
        metaRooms.push(
          activeRoom
            ? { code: activeRoom.code, players: activeRoom.players, maxPlayers: activeRoom.maxPlayers }
            : null
        );
      },
    },
    1
  );

  try {
    engine.openLoopback((raw) => hostMsgs.push(JSON.parse(raw) as ServerMessage));
    engine.handleRemoteOpen(1);
    engine.handleRemoteOpen(2);

    // Host creates a 1v1 room via loopback (0 ms in-memory)
    engine.sendLoopback(
      JSON.stringify({
        v: PROTOCOL_VERSION,
        t: 'create_room',
        name: 'PhoneHost',
        mode: 'tdm',
        mapId: 'net-yard',
        teamSize: 1,
        primary: 'carbine',
      })
    );

    const joined = hostMsgs.find((m) => m.t === 'joined');
    assert.ok(joined && joined.t === 'joined', 'Host should receive joined message synchronously');
    assert.equal(engine.roomManager.rooms.size, 1);
    assert.equal(metaCounts.at(-1), 1);

    const code = joined.room.code;
    assert.equal(metaRooms.at(-1)?.code, code);
    assert.equal(metaRooms.at(-1)?.players, 1);
    assert.equal(metaRooms.at(-1)?.maxPlayers, 2);

    // Second client trying to create a room while maxRooms=1 gets SERVER_BUSY
    engine.handleRemoteMessage(
      2,
      JSON.stringify({ v: PROTOCOL_VERSION, t: 'create_room', name: 'ExtraHost' })
    );
    await flushMicrotasks();
    const busyMsg = remoteBatches
      .flat()
      .filter((x) => x.id === 2)
      .map((x) => JSON.parse(x.data) as ServerMessage)
      .find((m) => m.t === 'error');
    assert.ok(busyMsg && busyMsg.t === 'error' && busyMsg.code === 'SERVER_BUSY', 'Expected SERVER_BUSY');

    // Remote friend joins the host phone's room
    engine.handleRemoteMessage(
      1,
      JSON.stringify({ v: PROTOCOL_VERSION, t: 'join_room', code, name: 'Friend', primary: 'smg' })
    );
    await flushMicrotasks();
    const r1Joined = remoteBatches
      .flat()
      .filter((x) => x.id === 1)
      .map((x) => JSON.parse(x.data) as ServerMessage)
      .find((m) => m.t === 'joined');
    assert.ok(r1Joined && r1Joined.t === 'joined', 'Remote friend should join host phone room');
    assert.equal(r1Joined.room.players.length, 2);

    // Ping responds cleanly
    engine.handleRemoteMessage(1, JSON.stringify({ v: PROTOCOL_VERSION, t: 'ping', cid: 7 }));
    await flushMicrotasks();
    const pong = remoteBatches
      .flat()
      .filter((x) => x.id === 1)
      .map((x) => JSON.parse(x.data) as ServerMessage)
      .find((m) => m.t === 'pong');
    assert.ok(pong && pong.t === 'pong' && pong.cid === 7);

    // Both leave explicitly -> room pruned immediately (activeRooms=0)
    engine.handleRemoteMessage(1, JSON.stringify({ v: PROTOCOL_VERSION, t: 'leave_room' }));
    engine.sendLoopback(JSON.stringify({ v: PROTOCOL_VERSION, t: 'leave_room' }));
    assert.equal(engine.roomManager.rooms.size, 0, 'Empty room must be cleaned up immediately on explicit leave');
    assert.equal(metaCounts.at(-1), 0);

    // Remote clients cleanly closed on stop()
    engine.stop();
    assert.ok(remoteClosed.includes(1) && remoteClosed.includes(2));
  } finally {
    engine.stop();
  }
});
