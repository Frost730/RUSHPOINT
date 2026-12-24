import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalHostEngine } from '../../src/client/localHostEngine.js';
import { PROTOCOL_VERSION } from '../../src/shared/constants.js';
import type { ServerMessage } from '../../src/shared/types.js';

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => queueMicrotask(() => queueMicrotask(resolve)));
}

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
