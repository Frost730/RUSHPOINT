import {
  MAX_ACTION_PACKETS_PER_SEC,
  MAX_CLIENT_MSG_BYTES,
  MAX_INPUT_PACKETS_PER_SEC,
  PROTOCOL_VERSION,
  SERVER_TICK_RATE,
} from '../shared/constants.js';
import type { ServerMessage } from '../shared/types.js';
import { parseClientMessage } from '../shared/validation.js';
import { RoomManager, type GameRoom, type SocketSender } from '../server/room.js';

const MAX_PING_PACKETS_PER_SEC = 10;
const LOOPBACK_CLIENT_ID = 0;
const TICK_MS = 1000 / SERVER_TICK_RATE;

interface HostClientSession {
  id: number;
  isLoopback: boolean;
  socket: SocketSender;
  room: GameRoom | null;
  playerId: number;
  inputWindowStart: number;
  inputCount: number;
  actionWindowStart: number;
  actionCount: number;
  pingWindowStart: number;
  pingCount: number;
}

export interface HostRoomMeta {
  code: string;
  hostName: string;
  mapId: string;
  mode: string;
  players: number;
  maxPlayers: number;
  phase: string;
}

export interface HostTransport {
  /** Deliver one or more batched JSON frames to remote WebSocket clients. */
  sendBatch(items: Array<{ id: number; data: string }>): void;
  /** Close a remote WebSocket client. */
  closeClient(id: number, code?: number, reason?: string): void;
  /** Optional notification whenever active room count or room summary changes. */
  onMeta?: (activeRooms: number, activeRoom: HostRoomMeta | null) => void;
}

/**
 * Browser/WebView-safe host wrapper around RUSHPOINT's authoritative RoomManager.
 *
 * - Runs the exact same 30 Hz simulation, physics, lag compensation, FFA/TDM/Random Weapons,
 *   validation, and rate limits as the Node.js server.
 * - Host player connects via an in-memory loopback SocketSender (0 ms latency).
 * - Remote friends connect via native WebSockets bridged through HostTransport, with
 *   microtask-coalesced batch delivery so 15 Hz broadcasts cross the bridge in 1 call/tick.
 */
export class LocalHostEngine {
  readonly roomManager: RoomManager;
  private readonly transport: HostTransport;
  private readonly sessions = new Map<number, HostClientSession>();
  private readonly outQueue: Array<{ id: number; data: string }> = [];
  private flushScheduled = false;
  private tickTimer: ReturnType<typeof setTimeout> | null = null;
  private tickFrame: number | null = null;
  private nextTickAt = 0;
  private stopped = true;
  private paused = false;

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    this.nextTickAt = performance.now() + TICK_MS;
  }
  private lastMetaSig = '';
  private loopbackSink: ((data: string) => void) | null = null;

  constructor(transport: HostTransport, maxRooms = 1) {
    this.roomManager = new RoomManager('lan', maxRooms);
    this.transport = transport;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.nextTickAt = performance.now() + TICK_MS;
    if (typeof requestAnimationFrame === 'function') {
      this.tickFrame = requestAnimationFrame(this.onFrame);
    }
    this.scheduleTimer();
    this.emitMetaIfChanged();
  }

  stop(): void {
    this.stopped = true;
    if (this.tickFrame !== null) {
      cancelAnimationFrame(this.tickFrame);
      this.tickFrame = null;
    }
    if (this.tickTimer !== null) {
      clearTimeout(this.tickTimer);
      this.tickTimer = null;
    }
    for (const s of this.sessions.values()) {
      if (s.room && s.playerId) {
        const room = s.room;
        const pid = s.playerId;
        s.room = null;
        s.playerId = 0;
        room.handleDisconnect(pid, true, s.socket);
      }
      if (!s.isLoopback) {
        this.transport.closeClient(s.id, 1001, 'Host stopped');
      }
    }
    this.sessions.clear();
    this.roomManager.rooms.clear();
    this.outQueue.length = 0;
    this.flushScheduled = false;
    this.loopbackSink = null;
    this.emitMetaIfChanged();
  }

  /** Connects the host phone's own UI/engine directly in-memory (0 ms latency). */
  openLoopback(onServerMessage: (data: string) => void): void {
    this.closeLoopback();
    this.loopbackSink = onServerMessage;
    const sock: SocketSender = {
      bufferedAmount: 0,
      readyState: 1,
      send: (data: string) => {
        if (this.loopbackSink) {
          this.loopbackSink(data);
        }
      },
      close: () => {
        this.closeLoopback();
      },
    };
    this.sessions.set(LOOPBACK_CLIENT_ID, this.createSession(LOOPBACK_CLIENT_ID, true, sock));
  }

  sendLoopback(rawText: string): void {
    this.handleMessage(LOOPBACK_CLIENT_ID, rawText);
  }

  closeLoopback(): void {
    this.loopbackSink = null;
    this.handleClose(LOOPBACK_CLIENT_ID, true);
  }

  /** Called by the native WebSocket bridge when a remote player connects. */
  handleRemoteOpen(id: number): void {
    if (id === LOOPBACK_CLIENT_ID) return;
    const sock: SocketSender = {
      bufferedAmount: 0,
      readyState: 1,
      send: (data: string) => {
        if (sock.readyState !== 1) return;
        this.enqueueRemote(id, data);
      },
      close: (code?: number, reason?: string) => {
        if (sock.readyState !== 1) return;
        // Native closeWs removes the client before its reader exits, so a
        // server-initiated close may never send a wsClose event back to JS.
        this.handleClose(id, false);
        this.transport.closeClient(id, code, reason);
      },
    };
    this.sessions.set(id, this.createSession(id, false, sock));
  }

  /** Called by the native WebSocket bridge for each incoming text frame. */
  handleRemoteMessage(id: number, rawText: string): void {
    if (id === LOOPBACK_CLIENT_ID) return;
    this.handleMessage(id, rawText);
  }

  /** Called by the native WebSocket bridge when a remote player disconnects. */
  handleRemoteClose(id: number): void {
    if (id === LOOPBACK_CLIENT_ID) return;
    this.handleClose(id, false);
  }

  private createSession(id: number, isLoopback: boolean, socket: SocketSender): HostClientSession {
    const now = Date.now();
    return {
      id,
      isLoopback,
      socket,
      room: null,
      playerId: 0,
      inputWindowStart: now,
      inputCount: 0,
      actionWindowStart: now,
      actionCount: 0,
      pingWindowStart: now,
      pingCount: 0,
    };
  }

  private enqueueRemote(id: number, data: string): void {
    this.outQueue.push({ id, data });
    if (!this.flushScheduled) {
      this.flushScheduled = true;
      queueMicrotask(() => this.flushBatch());
    }
  }

  private flushBatch(): void {
    this.flushScheduled = false;
    if (this.outQueue.length === 0) return;
    const batch = this.outQueue.splice(0, this.outQueue.length);
    this.transport.sendBatch(batch);
  }

  private sendErr(session: HostClientSession, code: string, message: string): void {
    if (session.socket.readyState !== 1) return;
    const payload: ServerMessage = { v: PROTOCOL_VERSION, t: 'error', code, message };
    session.socket.send(JSON.stringify(payload));
  }

  private detachFromRoom(session: HostClientSession, explicitLeave: boolean): void {
    if (session.room && session.playerId) {
      const room = session.room;
      const pid = session.playerId;
      session.room = null;
      session.playerId = 0;
      room.handleDisconnect(pid, explicitLeave, session.socket);
      if (explicitLeave) {
        this.roomManager.pruneRoomIfReady(room.code);
      }
      this.emitMetaIfChanged();
    }
  }

  private handleClose(id: number, explicitLeave: boolean): void {
    const session = this.sessions.get(id);
    if (!session) return;
    session.socket.readyState = 3;
    this.sessions.delete(id);
    this.detachFromRoom(session, explicitLeave);
  }

  private handleMessage(id: number, rawText: string): void {
    const session = this.sessions.get(id);
    if (!session || session.socket.readyState !== 1) return;
    if (session.room && session.room.players.get(session.playerId)?.ws !== session.socket) {
      session.room = null;
      session.playerId = 0;
    }

    if (!session.isLoopback && rawText.length > MAX_CLIENT_MSG_BYTES * 2) {
      this.sendErr(session, 'MSG_TOO_LARGE', 'Message exceeds size limit.');
      return;
    }

    let raw: unknown;
    try {
      raw = JSON.parse(rawText);
    } catch {
      this.sendErr(session, 'BAD_JSON', 'Invalid JSON.');
      return;
    }

    const parsed = parseClientMessage(raw);
    if (!parsed.ok) {
      this.sendErr(session, 'BAD_MSG', parsed.error);
      return;
    }

    const msg = parsed.msg;
    const now = Date.now();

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
        this.sendErr(session, 'RATE_LIMIT', 'Too many actions. Slow down.');
        return;
      }
    }

    if (msg.t === 'create_room') {
      if (session.room) this.detachFromRoom(session, true);
      const res = this.roomManager.createRoom(
        session.socket,
        msg.name,
        msg.mapId ?? 'net-yard',
        msg.teamSize ?? 1,
        msg.primary ?? 'carbine',
        msg.friendlyFire ?? false,
        msg.mode ?? 'tdm',
        msg.ffaRandomWeapons ?? false
      );
      if (!res.ok) {
        this.sendErr(session, res.code, res.message);
        return;
      }
      session.room = res.room;
      session.playerId = res.player.id;
      this.emitMetaIfChanged();
      return;
    }

    if (msg.t === 'join_room') {
      if (session.room) this.detachFromRoom(session, true);
      const res = this.roomManager.joinRoom(session.socket, msg.code, msg.name, msg.primary ?? 'carbine');
      if (!res.ok) {
        this.sendErr(session, res.code, res.message);
        return;
      }
      session.room = res.room;
      session.playerId = res.player.id;
      return;
    }

    if (msg.t === 'reconnect') {
      if (session.room) this.detachFromRoom(session, false);
      const res = this.roomManager.reconnect(session.socket, msg.code, msg.token);
      if (!res.ok) {
        this.sendErr(session, res.code, res.message);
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
      } else if (session.socket.readyState === 1) {
        session.socket.send(JSON.stringify({ v: PROTOCOL_VERSION, t: 'pong', cid: msg.cid, st: Date.now() }));
      }
      return;
    }

    if (!session.room || !session.playerId) {
      this.sendErr(session, 'NOT_IN_ROOM', 'Join or create a room first.');
      return;
    }

    if (msg.t === 'leave_room') {
      this.detachFromRoom(session, true);
      return;
    }

    session.room.handleMessage(session.playerId, msg);
  }

  private emitMetaIfChanged(): void {
    const count = this.roomManager.rooms.size;
    let activeRoom: HostRoomMeta | null = null;
    if (count > 0) {
      const room = this.roomManager.rooms.values().next().value;
      if (room) {
        const owner = room.players.get(room.ownerId);
        activeRoom = {
          code: room.code,
          hostName: owner?.name ?? 'Host',
          mapId: room.mapId,
          mode: room.gameMode,
          players: room.humanCount,
          maxPlayers: room.gameMode === 'ffa' ? 8 : room.teamSize * 2,
          phase: room.phase,
        };
      }
    }
    const sig = activeRoom
      ? `${count}|${activeRoom.code}|${activeRoom.hostName}|${activeRoom.mapId}|${activeRoom.mode}|${activeRoom.players}|${activeRoom.maxPlayers}|${activeRoom.phase}`
      : `${count}|none`;
    if (sig !== this.lastMetaSig) {
      this.lastMetaSig = sig;
      this.transport.onMeta?.(count, activeRoom);
    }
  }

  // WebView may delay timers during a held touch. Frames keep running then,
  // while the timer covers slow rendering, hidden views and non-browser hosts.
  // Both wake the same fixed-step clock, so a late callback cannot tick twice.
  private readonly onFrame = (): void => {
    if (this.stopped) return;
    this.tickFrame = requestAnimationFrame(this.onFrame);
    this.advanceTicks();
  };

  private scheduleTimer(): void {
    if (this.stopped) return;
    const delay = Math.max(0, Math.ceil(this.nextTickAt - performance.now()));
    this.tickTimer = setTimeout(() => {
      this.tickTimer = null;
      this.advanceTicks();
      this.scheduleTimer();
    }, delay);
  }

  private advanceTicks(): void {
    const now = performance.now();
    if (this.stopped || now < this.nextTickAt) return;
    if (this.paused) {
      this.nextTickAt = now + TICK_MS;
      return;
    }
    for (let step = 0; step < 2 && now >= this.nextTickAt; step++) {
      this.nextTickAt += TICK_MS;
      this.roomManager.tickAll();
      if (this.stopped) return;
    }
    // Never replay a long suspension as a burst of movement and gunfire.
    if (this.nextTickAt <= now) this.nextTickAt = now + TICK_MS;
    this.emitMetaIfChanged();
  }
}
