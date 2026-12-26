import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  MAX_ACTION_PACKETS_PER_SEC,
  MAX_CLIENT_MSG_BYTES,
  MAX_INPUT_PACKETS_PER_SEC,
  PROTOCOL_VERSION,
  SERVER_TICK_RATE,
} from '../shared/constants.js';
import type { ServerInfoResponse, ServerMessage, ServerMode } from '../shared/types.js';
import { parseClientMessage } from '../shared/validation.js';
import { discoverLanInterfaces, isLoopbackAddress } from './networkUtils.js';
import { RoomManager, type GameRoom, type ServerPlayer } from './room.js';

export interface ServerOptions {
  mode: ServerMode;
  port: number;
  host?: string;
  maxRooms?: number;
  clientDistDir?: string;
  selectedLanIp?: string | null;
  publicOrigin?: string | null;
}

interface SocketSession {
  room: GameRoom | null;
  playerId: number;
  isAlive: boolean;
  missedPongs: number;
  inputWindowStart: number;
  inputCount: number;
  actionWindowStart: number;
  actionCount: number;
  pingWindowStart: number;
  pingCount: number;
  lastPingSent: number;
  lastPingId: number;
  pingTimer: NodeJS.Timeout | null;
}

const MAX_PING_PACKETS_PER_SEC = 10;
const MAX_WS_PER_IP = 12;

export function createRushpointServer(options: ServerOptions) {
  const mode = options.mode;
  const port = options.port;
  const host = options.host ?? '0.0.0.0';
  const maxRooms = options.maxRooms ?? (mode === 'online' ? 1 : 4);
  const publicOrigin = options.publicOrigin ?? null;

  let lanInterfaces = mode === 'lan' ? discoverLanInterfaces() : [];
  let selectedLanIp: string | null =
    mode === 'lan'
      ? options.selectedLanIp && lanInterfaces.some((i) => i.address === options.selectedLanIp)
        ? options.selectedLanIp
        : lanInterfaces[0]?.address ?? null
      : null;

  const app = express();
  app.disable('x-powered-by');
  if (mode === 'online') {
    app.set('trust proxy', 1);
  }
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (mode === 'online') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    }
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data: blob:; font-src 'self'; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    );
    next();
  });
  app.use(express.json({ limit: '4kb' }));

  const roomManager = new RoomManager(mode, maxRooms);
  const startedAt = Date.now();

  app.get('/healthz', (_req, res) => {
    res.json({
      status: 'ok',
      mode,
      activeRooms: roomManager.rooms.size,
      maxRooms,
      activePlayers: roomManager.getActivePlayerCount(),
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    });
  });

  app.get('/api/server-info', (_req, res) => {
    if (mode === 'lan') {
      lanInterfaces = discoverLanInterfaces();
      if (!selectedLanIp || !lanInterfaces.some((i) => i.address === selectedLanIp)) {
        selectedLanIp = lanInterfaces[0]?.address ?? null;
      }
    }
    const payload: ServerInfoResponse = {
      mode,
      selectedLanIp: mode === 'lan' ? selectedLanIp : null,
      lanInterfaces: mode === 'lan' ? lanInterfaces : [],
      port,
      publicOrigin: mode === 'online' ? publicOrigin : null,
      maxRooms,
      activeRooms: roomManager.rooms.size,
      version: PROTOCOL_VERSION,
      otherHostHint:
        mode === 'lan'
          ? 'To play over the internet with friends in different houses, open the hosted Online URL (Render Web Service).'
          : 'To play offline on home Wi-Fi/Ethernet, run Start-LAN.cmd or npm run lan on a laptop and open its printed http://192.168.x.x:3000 link.',
    };
    res.json(payload);
  });

  app.post('/api/lan-interface', (req, res) => {
    if (mode !== 'lan') {
      res.status(403).json({ error: 'Interface selection is only available in LAN mode.' });
      return;
    }
    // Restrict changing host LAN IP to loopback or current private subnet clients
    if (!isLoopbackAddress(req.socket.remoteAddress)) {
      res.status(403).json({ error: 'Only the host machine can change the LAN invite address.' });
      return;
    }
    const ip = typeof req.body?.address === 'string' ? req.body.address.trim() : '';
    lanInterfaces = discoverLanInterfaces();
    if (!lanInterfaces.some((i) => i.address === ip)) {
      res.status(400).json({ error: 'Selected IP is not an active local IPv4 interface.' });
      return;
    }
    selectedLanIp = ip;
    res.json({ selectedLanIp });
  });

  // Serve Vite production build (never cache index.html so Render redeploys propagate instantly; cache hashed /assets/ forever!)
  const clientDistDir = path.resolve(options.clientDistDir ?? path.join(process.cwd(), 'dist', 'client'));
  if (fs.existsSync(clientDistDir)) {
    const assetsDir = path.join(clientDistDir, 'assets');
    if (fs.existsSync(assetsDir)) {
      app.use('/assets', express.static(assetsDir, { maxAge: mode === 'online' ? '1y' : 0, immutable: mode === 'online' }));
    }
    const audioDir = path.join(clientDistDir, 'audio');
    if (fs.existsSync(audioDir)) {
      app.use('/audio', express.static(audioDir, { maxAge: mode === 'online' ? '7d' : 0 }));
    }
    const texDir = path.join(clientDistDir, 'textures');
    if (fs.existsSync(texDir)) {
      app.use('/textures', express.static(texDir, { maxAge: mode === 'online' ? '7d' : 0 }));
    }
    app.use(express.static(clientDistDir, { index: false, maxAge: 0 }));
    app.get(/^(?!\/(ws|api|healthz)).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res
        .status(503)
        .type('text/plain')
        .send('RUSHPOINT client build not found in dist/client. Run: npm ci && npm run build');
    });
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_CLIENT_MSG_BYTES });
  const maxTotalWs = maxRooms * 8 + 16;
  const wsCountByIp = new Map<string, number>();

  const getClientIp = (req: http.IncomingMessage): string => {
    if (mode === 'online') {
      const fwd = req.headers['x-forwarded-for'];
      const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim();
      if (first) return first;
    }
    return req.socket.remoteAddress ?? 'unknown';
  };

  // Exact native Capacitor WebView origins (no port, so local dev servers like localhost:5173 stay rejected).
  const CAPACITOR_ORIGINS = new Set([
    'http://localhost',
    'https://localhost',
    'capacitor://localhost',
  ]);

  const isAllowedOrigin = (req: http.IncomingMessage): boolean => {
    if (mode !== 'online') return true;
    const origin = req.headers.origin;
    if (!origin) return true; // allow non-browser test/CLI clients
    try {
      const parsedOrigin = new URL(origin);
      const originKey = `${parsedOrigin.protocol}//${parsedOrigin.host}`.toLowerCase();
      if (CAPACITOR_ORIGINS.has(originKey)) return true;
      const originHost = parsedOrigin.host.toLowerCase();
      const reqHost = (req.headers.host ?? '').toLowerCase();
      if (originHost === reqHost) return true;
      if (publicOrigin && new URL(publicOrigin).host.toLowerCase() === originHost) return true;
      return false;
    } catch {
      return false;
    }
  };

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }
      if (!isAllowedOrigin(req)) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      const clientIp = getClientIp(req);
      const hasForwardedFor = mode === 'online' && Boolean(req.headers['x-forwarded-for']);
      const isLoop = !hasForwardedFor && isLoopbackAddress(req.socket.remoteAddress);
      if (wss.clients.size >= maxTotalWs || (!isLoop && (wsCountByIp.get(clientIp) ?? 0) >= MAX_WS_PER_IP)) {
        socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        wsCountByIp.set(clientIp, (wsCountByIp.get(clientIp) ?? 0) + 1);
        const releaseIp = () => {
          const cur = wsCountByIp.get(clientIp) ?? 0;
          if (cur <= 1) wsCountByIp.delete(clientIp);
          else wsCountByIp.set(clientIp, cur - 1);
        };
        ws.once('close', releaseIp);
        wss.emit('connection', ws, req);
      });
    } catch {
      socket.destroy();
    }
  });

  function sendErr(ws: WebSocket, code: string, message: string): void {
    if (ws.readyState !== 1) return;
    const payload: ServerMessage = { v: PROTOCOL_VERSION, t: 'error', code, message };
    ws.send(JSON.stringify(payload));
  }

  wss.on('connection', (ws: WebSocket) => {
    const session: SocketSession = {
      room: null,
      playerId: 0,
      isAlive: true,
      missedPongs: 0,
      inputWindowStart: Date.now(),
      inputCount: 0,
      actionWindowStart: Date.now(),
      actionCount: 0,
      pingWindowStart: Date.now(),
      pingCount: 0,
      lastPingSent: 0,
      lastPingId: 0,
      pingTimer: null,
    };

    const detachFromRoom = (explicitLeave: boolean) => {
      if (session.room && session.playerId) {
        const room = session.room;
        const pid = session.playerId;
        session.room = null;
        session.playerId = 0;
        room.handleDisconnect(pid, explicitLeave, ws);
        if (explicitLeave) {
          roomManager.pruneRoomIfReady(room.code);
        }
      }
    };

    ws.on('message', (data, isBinary) => {
      if (ws.readyState !== 1) return;
      if (session.room && session.room.players.get(session.playerId)?.ws !== ws) {
        session.room = null;
        session.playerId = 0;
      }
      if (isBinary) {
        sendErr(ws, 'BAD_FORMAT', 'Binary messages are not supported.');
        return;
      }
      const str = data.toString('utf8');
      if (Buffer.byteLength(str, 'utf8') > MAX_CLIENT_MSG_BYTES) {
        sendErr(ws, 'MSG_TOO_LARGE', 'Message exceeds size limit.');
        return;
      }

      let raw: unknown;
      try {
        raw = JSON.parse(str);
      } catch {
        sendErr(ws, 'BAD_JSON', 'Invalid JSON.');
        return;
      }

      const parsed = parseClientMessage(raw);
      if (!parsed.ok) {
        sendErr(ws, 'BAD_MSG', parsed.error);
        return;
      }
      const msg = parsed.msg;
      const now = Date.now();

      // Rate limiting
      if (msg.t === 'input') {
        if (now - session.inputWindowStart >= 1000) {
          session.inputWindowStart = now;
          session.inputCount = 0;
        }
        session.inputCount++;
        if (session.inputCount > MAX_INPUT_PACKETS_PER_SEC) return;
      } else if (msg.t !== 'ping') {
        if (now - session.actionWindowStart >= 1000) {
          session.actionWindowStart = now;
          session.actionCount = 0;
        }
        session.actionCount++;
        if (session.actionCount > MAX_ACTION_PACKETS_PER_SEC) {
          sendErr(ws, 'RATE_LIMIT', 'Too many actions. Slow down.');
          return;
        }
      }

      if (msg.t === 'create_room') {
        if (session.room) detachFromRoom(true);
        const res = roomManager.createRoom(
          ws,
          msg.name,
          msg.mapId ?? 'net-yard',
          msg.teamSize ?? 1,
          msg.primary ?? 'carbine',
          msg.friendlyFire ?? false,
          msg.mode ?? 'tdm',
          msg.ffaRandomWeapons ?? false
        );
        if (!res.ok) {
          sendErr(ws, res.code, res.message);
          return;
        }
        session.room = res.room;
        session.playerId = res.player.id;
        return;
      }

      if (msg.t === 'join_room') {
        if (session.room) detachFromRoom(true);
        const res = roomManager.joinRoom(ws, msg.code, msg.name, msg.primary ?? 'carbine');
        if (!res.ok) {
          sendErr(ws, res.code, res.message);
          return;
        }
        session.room = res.room;
        session.playerId = res.player.id;
        return;
      }

      if (msg.t === 'reconnect') {
        if (session.room) detachFromRoom(false);
        const res = roomManager.reconnect(ws, msg.code, msg.token);
        if (!res.ok) {
          sendErr(ws, res.code, res.message);
          return;
        }
        session.room = res.room;
        session.playerId = res.player.id;
        return;
      }

      if (msg.t === 'ping') {
        if (now - session.pingWindowStart >= 1000) {
          session.pingWindowStart = now;
          session.pingCount = 0;
        }
        session.pingCount++;
        if (session.pingCount > MAX_PING_PACKETS_PER_SEC) return;
        if (session.room && session.playerId) {
          session.room.handleMessage(session.playerId, msg);
        } else if (ws.readyState === 1) {
          ws.send(JSON.stringify({ v: PROTOCOL_VERSION, t: 'pong', cid: msg.cid, st: Date.now() }));
        }
        return;
      }

      if (!session.room || !session.playerId) {
        sendErr(ws, 'NOT_IN_ROOM', 'Join or create a room first.');
        return;
      }

      if (msg.t === 'leave_room') {
        detachFromRoom(true);
        return;
      }

      session.room.handleMessage(session.playerId, msg);
    });

    // Server-driven WebSocket ping/pong for zombie-socket cleanup; only populate p.ping
    // from control-frame pong in LAN mode because online reverse proxies (e.g. Render) can
    // terminate upstream ws.ping() locally in ~1 ms instead of measuring client RTT.
    ws.on('pong', () => {
      session.isAlive = true;
      session.missedPongs = 0;
      if (mode === 'lan' && session.lastPingSent > 0 && session.room && session.playerId) {
        const p: ServerPlayer | undefined = session.room.players.get(session.playerId);
        if (p && p.ws === ws) {
          const rtt = Math.max(1, Date.now() - session.lastPingSent);
          p.ping = p.ping === 0 ? rtt : p.ping * 0.65 + rtt * 0.35;
        }
      }
    });

    session.pingTimer = setInterval(() => {
      if (ws.readyState !== 1) return;
      if (!session.isAlive) {
        session.missedPongs++;
        // Terminate dead half-open mobile sockets after ~16s of zero pong responses
        if (session.missedPongs >= 8) {
          try { ws.terminate(); } catch { /* noop */ }
          return;
        }
      }
      session.isAlive = false;
      session.lastPingSent = Date.now();
      try { ws.ping(); } catch { /* noop */ }
    }, 2000);

    ws.on('close', () => {
      if (session.pingTimer) {
        clearInterval(session.pingTimer);
        session.pingTimer = null;
      }
      detachFromRoom(false);
    });

    ws.on('error', () => {
      if (session.pingTimer) {
        clearInterval(session.pingTimer);
        session.pingTimer = null;
      }
      detachFromRoom(false);
    });
  });

  // High-precision fixed 30 Hz simulation loop
  let tickTimer: NodeJS.Timeout | null = null;
  let nextTickAt = 0;
  let stopped = false;

  const scheduleTick = () => {
    if (stopped) return;
    const now = performance.now();
    const intervalMs = 1000 / SERVER_TICK_RATE;
    if (nextTickAt === 0) nextTickAt = now + intervalMs;
    const delay = Math.max(0, nextTickAt - now);
    tickTimer = setTimeout(() => {
      if (stopped) return;
      const tNow = performance.now();
      // Catch up at most 2 ticks if event loop stalled briefly
      let steps = 0;
      while (nextTickAt <= tNow && steps < 2) {
        roomManager.tickAll();
        nextTickAt += intervalMs;
        steps++;
      }
      if (nextTickAt < tNow - 200) {
        nextTickAt = tNow + intervalMs;
      }
      scheduleTick();
    }, delay);
  };

  async function start(): Promise<{ port: number; selectedLanIp: string | null }> {
    await new Promise<void>((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(port, host, () => {
        httpServer.removeListener('error', reject);
        resolve();
      });
    });
    const addr = httpServer.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : port;
    scheduleTick();
    return { port: actualPort, selectedLanIp };
  }

  async function stop(): Promise<void> {
    stopped = true;
    if (tickTimer) {
      clearTimeout(tickTimer);
      tickTimer = null;
    }
    for (const client of wss.clients) {
      try { client.close(1001, 'Server shutting down'); } catch { /* noop */ }
    }
    // Force-terminate lingering half-open sockets so Render rolling deploys exit promptly
    const forceTimer = setTimeout(() => {
      for (const client of wss.clients) {
        try { client.terminate(); } catch { /* noop */ }
      }
    }, 500);
    forceTimer.unref?.();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    clearTimeout(forceTimer);
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  }

  function setSelectedLanIp(ip: string | null): void {
    selectedLanIp = ip;
  }

  return {
    httpServer,
    wss,
    roomManager,
    start,
    stop,
    setSelectedLanIp,
    getTelemetry: () => ({ ...roomManager.telemetry }),
    getLanInterfaces: () => lanInterfaces,
    getSelectedLanIp: () => selectedLanIp,
  };
}
