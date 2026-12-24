import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import {
  INPUT_CROUCH,
  INPUT_FIRE,
  INPUT_SPRINT,
  PROTOCOL_VERSION,
  PF_ALIVE,
  uqPos,
} from '../../src/shared/constants.js';
import type { MapId, ServerMessage, PlayerSnapshotTuple } from '../../src/shared/types.js';
import { createRushpointServer } from '../../src/server/server.js';

interface SoakBot {
  ws: WebSocket;
  name: string;
  id: number;
  team: number;
  seq: number;
  jEdge: number;
  rEdge: number;
  fEdge: number;
  yaw: number;
  pos: { x: number; y: number; z: number; alive: boolean };
  enemyPos: { x: number; z: number } | null;
  lastSnapshotTick: number;
  close(): Promise<void>;
  send(obj: unknown): void;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function parseArgNum(name: string, fallback: number): number {
  const pref = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(pref));
  if (!hit) return fallback;
  const n = Number(hit.slice(pref.length));
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

async function runSoakPass(label: string, durationSec: number, latencyMs: number, jitterMs: number) {
  const srv = createRushpointServer({
    mode: 'online',
    port: 0,
    maxRooms: 1,
    clientDistDir: path.resolve(process.cwd(), 'dist', 'client'),
  });
  const { port } = await srv.start();
  const wsUrl = `ws://127.0.0.1:${port}/ws`;

  // Instrument per-tick duration percentiles by wrapping tickAll!
  const tickSamples: number[] = [];
  const origTickAll = srv.roomManager.tickAll.bind(srv.roomManager);
  srv.roomManager.tickAll = () => {
    const t0 = performance.now();
    origTickAll();
    tickSamples.push(performance.now() - t0);
  };

  const bots: SoakBot[] = [];
  const maps: MapId[] = ['net-yard', 'monsoon-market', 'relay-ridge'];
  let mapIdx = 0;
  let matchEndedCount = 0;
  let disconnects = 0;
  let currentPhase = 'lobby';
  let currentCode = '';
  let currentMatchId = 0;
  let maxHeapMb = 0;
  let maxRssMb = 0;
  const startHeapMb = process.memoryUsage().heapUsed / (1024 * 1024);
  const startRssMb = process.memoryUsage().rss / (1024 * 1024);
  const startTime = Date.now();
  let stopped = false;

  const delaySend = (ws: WebSocket, payload: string) => {
    if (latencyMs <= 0 && jitterMs <= 0) {
      if (ws.readyState === WebSocket.OPEN) ws.send(payload);
      return;
    }
    const d = Math.max(0, latencyMs + (Math.random() * 2 - 1) * jitterMs);
    setTimeout(() => {
      if (!stopped && ws.readyState === WebSocket.OPEN) ws.send(payload);
    }, d);
  };

  try {
    for (let i = 0; i < 8; i++) {
      const ws = new WebSocket(wsUrl);
      await new Promise<void>((res, rej) => {
        ws.once('open', () => res());
        ws.once('error', rej);
      });
      const bot: SoakBot = {
        ws,
        name: `Bot${i + 1}`,
        id: 0,
        team: i % 2,
        seq: 0,
        jEdge: 0,
        rEdge: 0,
        fEdge: 0,
        yaw: i % 2 === 0 ? -Math.PI / 2 : Math.PI / 2,
        pos: { x: 0, y: 0, z: 0, alive: true },
        enemyPos: null,
        lastSnapshotTick: 0,
        send(obj) {
          delaySend(ws, JSON.stringify(obj));
        },
        async close() {
          if (ws.readyState === WebSocket.CLOSED) return;
          await new Promise<void>((res) => {
            ws.once('close', () => res());
            ws.close();
          });
        },
      };

      ws.on('close', () => {
        if (!stopped) disconnects++;
      });

      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString('utf8')) as ServerMessage;
        if (msg.t === 'joined') {
          bot.id = msg.selfId;
          currentCode = msg.room.code;
          const me = msg.room.players.find((p) => p.id === bot.id);
          if (me) bot.team = me.team;
        } else if (msg.t === 'room_state') {
          currentPhase = msg.room.phase;
          const me = msg.room.players.find((p) => p.id === bot.id);
          if (me) bot.team = me.team;
          if (bot.name === 'Bot1' && currentPhase === 'lobby') {
            // Auto-start when everyone joined and ready
          }
        } else if (msg.t === 'match_loading') {
          currentMatchId = msg.matchId;
          currentPhase = 'loading';
          bot.send({ v: PROTOCOL_VERSION, t: 'map_loaded', matchId: msg.matchId });
        } else if (msg.t === 'match_phase') {
          currentPhase = msg.phase;
        } else if (msg.t === 'snapshot') {
          bot.lastSnapshotTick = msg.tick;
          const tuples = msg.p as PlayerSnapshotTuple[];
          let nearestDist = Infinity;
          let nearestEnemy: { x: number; z: number } | null = null;
          for (const t of tuples) {
            const x = uqPos(t[1]);
            const y = uqPos(t[2]);
            const z = uqPos(t[3]);
            const alive = (t[7] & PF_ALIVE) !== 0;
            if (t[0] === bot.id) {
              bot.pos = { x, y, z, alive };
            } else if (alive) {
              const d = Math.hypot(x - bot.pos.x, z - bot.pos.z);
              if (d < nearestDist) {
                nearestDist = d;
                nearestEnemy = { x, z };
              }
            }
          }
          bot.enemyPos = nearestEnemy;
        } else if (msg.t === 'match_result') {
          if (bot.name === 'Bot1') {
            matchEndedCount++;
            currentPhase = 'ended';
            setTimeout(() => {
              if (stopped) return;
              mapIdx = (mapIdx + 1) % maps.length;
              bot.send({ v: PROTOCOL_VERSION, t: 'set_map', mapId: maps[mapIdx] });
            }, 400);
          }
        }
      });

      bots.push(bot);
    }

    // Create 4v4 room & join all 8 bots
    const host = bots[0];
    host.send({ v: PROTOCOL_VERSION, t: 'create_room', name: host.name, mapId: 'net-yard', teamSize: 4, primary: 'carbine' });
    while (!currentCode) await sleep(50);

    for (let i = 1; i < 8; i++) {
      bots[i].send({ v: PROTOCOL_VERSION, t: 'join_room', code: currentCode, name: bots[i].name, primary: i % 3 === 0 ? 'shotgun' : i % 3 === 1 ? 'smg' : 'carbine' });
      await sleep(30);
    }
    await sleep(300);

    let lastReadyCheck = 0;
    let lastMemLog = 0;
    const endTime = startTime + durationSec * 1000;

    while (Date.now() < endTime) {
      const now = Date.now();
      // Manage lobby -> ready -> start loop for continuous rematches
      if (currentPhase === 'lobby' && now - lastReadyCheck > 800) {
        lastReadyCheck = now;
        for (const b of bots) {
          b.send({ v: PROTOCOL_VERSION, t: 'set_ready', ready: true });
        }
        setTimeout(() => {
          if (!stopped && currentPhase === 'lobby') {
            host.send({ v: PROTOCOL_VERSION, t: 'start_match' });
          }
        }, 300);
      }

      // Send realistic 30 Hz inputs for all 8 bots during playing/sudden_death
      if (currentPhase === 'playing' || currentPhase === 'sudden_death') {
        const room = srv.roomManager.rooms.get(currentCode);
        for (let i = 0; i < bots.length; i++) {
          const b = bots[i];
          const phase = now * 0.001 + i * 1.1;
          const mx = Math.sin(phase * 1.4);
          const mz = Math.cos(phase * 0.85);
          if (b.enemyPos) {
            b.yaw = Math.atan2(-(b.enemyPos.x - b.pos.x), -(b.enemyPos.z - b.pos.z));
          } else {
            b.yaw += 0.08;
          }
          const wantsJump = (b.seq % 90) === (i * 11 % 90);
          const wantsFire = (b.seq % 3) === 0;
          const flags =
            (wantsFire ? INPUT_FIRE : 0) |
            (Math.sin(phase * 0.5) > 0.3 ? INPUT_SPRINT : 0) |
            (Math.cos(phase * 0.4) > 0.85 ? INPUT_CROUCH : 0);
          b.send({
            v: PROTOCOL_VERSION,
            t: 'input',
            seq: ++b.seq,
            mx,
            mz,
            yaw: b.yaw,
            pitch: Math.sin(phase * 2.1) * 0.12,
            flags,
            jEdge: wantsJump ? ++b.jEdge : b.jEdge,
            rEdge: b.rEdge,
            fEdge: wantsFire ? ++b.fEdge : b.fEdge,
            slot: 0,
            rTick: Math.max(0, b.lastSnapshotTick - 1),
          });
        }
        // Check if queue grows continuously
        void room;
      }

      const mem = process.memoryUsage();
      const heapMb = mem.heapUsed / (1024 * 1024);
      const rssMb = mem.rss / (1024 * 1024);
      if (heapMb > maxHeapMb) maxHeapMb = heapMb;
      if (rssMb > maxRssMb) maxRssMb = rssMb;

      if (now - lastMemLog >= 60_000) {
        lastMemLog = now;
        const elapsedSec = Math.round((now - startTime) / 1000);
        const tel = srv.getTelemetry();
        console.log(
          `[${label}] ${elapsedSec}s/${durationSec}s | phase=${currentPhase} | rematches=${matchEndedCount} | heap=${heapMb.toFixed(1)}MB | rss=${rssMb.toFixed(1)}MB | outB/s=${Math.round(tel.outboundBytes / Math.max(1, elapsedSec))} | skipped=${tel.snapshotsSkipped}`
        );
      }

      await sleep(33);
    }

    stopped = true;
    const elapsedSec = (Date.now() - startTime) / 1000;
    const tel = srv.getTelemetry();
    const sorted = [...tickSamples].sort((a, b) => a - b);
    const pct = (p: number) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0;
    const endMem = process.memoryUsage();

    return {
      label,
      durationSec: Number(elapsedSec.toFixed(1)),
      latencyMs,
      jitterMs,
      ticksRun: tickSamples.length,
      tickMs: {
        p50: Number(pct(0.50).toFixed(3)),
        p95: Number(pct(0.95).toFixed(3)),
        p99: Number(pct(0.99).toFixed(3)),
        max: Number((sorted[sorted.length - 1] ?? 0).toFixed(3)),
      },
      memoryMb: {
        startHeap: Number(startHeapMb.toFixed(2)),
        endHeap: Number((endMem.heapUsed / (1024 * 1024)).toFixed(2)),
        maxHeap: Number(maxHeapMb.toFixed(2)),
        startRss: Number(startRssMb.toFixed(2)),
        endRss: Number((endMem.rss / (1024 * 1024)).toFixed(2)),
        maxRss: Number(maxRssMb.toFixed(2)),
      },
      outboundBytesTotal: tel.outboundBytes,
      outboundBytesPerSec: Math.round(tel.outboundBytes / Math.max(1, elapsedSec)),
      outboundBytesPerClientPerSec: Math.round(tel.outboundBytes / Math.max(1, elapsedSec) / 8),
      snapshotsSent: tel.snapshotsSent,
      snapshotsSkipped: tel.snapshotsSkipped,
      rematchesCompleted: matchEndedCount,
      unexpectedDisconnects: disconnects,
      unusedMatchIdRef: currentMatchId,
    };
  } finally {
    stopped = true;
    await Promise.all(bots.map((b) => b.close()));
    await srv.stop();
  }
}

async function main() {
  const durationSec = parseArgNum('durationSec', 600);
  const jitterDurationSec = parseArgNum('jitterSec', 60);
  console.log(`Starting RUSHPOINT 4v4 soak profile: ${durationSec}s baseline + ${jitterDurationSec}s latency/jitter...`);

  const baseline = await runSoakPass('baseline-4v4', durationSec, 0, 0);
  console.log('\nBaseline 4v4 complete:', JSON.stringify(baseline, null, 2));

  const withJitter = await runSoakPass('latency-jitter-4v4', jitterDurationSec, 65, 25);
  console.log('\nLatency+Jitter 4v4 complete:', JSON.stringify(withJitter, null, 2));

  const outDir = path.resolve(process.cwd(), 'test-artifacts');
  fs.mkdirSync(outDir, { recursive: true });
  const reportPath = path.join(outDir, 'soak-report.json');
  fs.writeFileSync(reportPath, JSON.stringify({ baseline, withJitter, generatedAt: new Date().toISOString() }, null, 2));
  console.log(`\nSaved soak report to ${reportPath}`);

  if (baseline.tickMs.p95 > 33 || withJitter.tickMs.p95 > 33) {
    console.error('WARNING: p95 tick time exceeded 33 ms budget!');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Soak profile failed:', err);
  process.exit(1);
});
