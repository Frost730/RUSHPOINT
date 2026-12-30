import {
  FFA_MAX_PLAYERS,
  FFA_MIN_PLAYERS,
  FFA_TARGET_SCORE,
  PLAYER_CROUCH_HEIGHT,
  PLAYER_HEIGHT,
  COUNTDOWN_SEC,
  EMPTY_ROOM_CLEANUP_SEC,
  HISTORY_TICKS,
  INPUT_ADS,
  INPUT_CROUCH,
  INPUT_FIRE,
  INPUT_JUMP,
  INPUT_RELOAD,
  INPUT_SPRINT,
  LAG_COMP_MAX_MS,
  LOBBY_IDLE_TIMEOUT_SEC,
  MAP_LOAD_TIMEOUT_SEC,
  MATCH_DURATION_SEC,
  MAX_BUFFERED_AMOUNT_BYTES,
  MAX_HP,
  MAX_PITCH,
  PF_ADS,
  PF_ALIVE,
  PF_CROUCH,
  PF_DISCONNECTED,
  PF_FIRING,
  PF_GROUNDED,
  PF_PROTECTED,
  PF_RELOADING,
  PF_SPRINT,
  PROTOCOL_VERSION,
  RECONNECT_GRACE_SEC,
  RESPAWN_DELAY_SEC,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  SERVER_DT,
  SERVER_TICK_RATE,
  SNAPSHOT_EVERY_TICKS,
  SPAWN_PROTECT_SEC,
  SUDDEN_DEATH_SEC,
  TARGET_SCORES,
  qAng,
  qPos,
  wrapAngle,
} from '../shared/constants.js';
import { MAPS, isSmallTeamSize } from '../shared/maps/index.js';
import { BotController } from './bots.js';
import { findFfaStarts } from './ffaSpawns.js';
import { arrangeLobbyTeams } from './lobbyTeams.js';
import {
  depenetrateHorizontal,
  getCompiledMap,
  getEyeHeight,
  getSafeFfaSpawns,
  hasLineOfSight,
  raycastPlayerHitbox,
  raycastWorld,
  stepPlayerMovement,
  type CompiledMap,
  type MoveState,
  type PlayerHitResult,
} from '../shared/physics.js';
import type {
  BotSettings,
  ClientMessage,
  ForfeitCause,
  GameMode,
  LobbyPlayerInfo,
  MapId,
  MatchPhase,
  MatchResultPayload,
  PlayerResultRow,
  PlayerSnapshotTuple,
  PrimaryWeaponId,
  RoomStatePayload,
  ServerMessage,
  ServerMode,
  ShotEventPayload,
  SpawnPoint,
  TeamId,
  TeamSize,
  WeaponId,
} from '../shared/types.js';
import {
  PRIMARY_WEAPONS,
  WEAPONS,
  WEAPON_INDEX,
  applySpread,
  computeWeaponDamage,
} from '../shared/weapons.js';

export interface SocketSender {
  send(data: string): void;
  bufferedAmount: number;
  readyState: number;
  close(code?: number, reason?: string): void;
}

// Keep only the fraction of a tick by which a shot was late. If no shot
// consumes it this tick, discard it so idle time cannot build up burst fire.
function advanceFireCooldown(seconds: number, dt: number): number {
  if (seconds <= 0) return 0;
  const remaining = seconds - dt;
  return Math.abs(remaining) < 1e-9 ? 0 : remaining;
}

interface HitboxSnapshotEntry {
  x: number;
  y: number;
  z: number;
  yaw: number;
  crouching: boolean;
  alive: boolean;
  spawnTick: number;
}

interface HitboxSnapshot {
  tick: number;
  entries: Map<number, HitboxSnapshotEntry>;
}

interface RewoundPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  crouching: boolean;
}

interface PendingInput {
  seq: number;
  mx: number;
  mz: number;
  yaw: number;
  pitch: number;
  flags: number;
  jEdge: number;
  rEdge: number;
  fEdge: number;
  slot: 0 | 1;
  rTick: number;
}

export interface ServerPlayer {
  bot?: BotController;
  id: number;
  name: string;
  team: TeamId;
  colorIndex: number;
  ready: boolean;
  joinedAt: number;
  reconnectToken: string;
  ws: SocketSender | null;
  connected: boolean;
  disconnectAt: number | null;
  ping: number;
  loadedMatchId: number;
  primary: PrimaryWeaponId;
  pendingPrimary: PrimaryWeaponId;
  nextRandomPrimary: PrimaryWeaponId | null;
  rematchReady: boolean;

  // Live combat state
  move: MoveState;
  coyoteTimer: number;
  jumpBufferTimer: number;
  yaw: number;
  pitch: number;
  hp: number;
  alive: boolean;
  respawnTimer: number;
  spawnProtectTimer: number;
  lastSpawnTick: number;

  // Weapons
  activeSlot: 0 | 1;
  ammo: [number, number]; // [primary, pistol]
  fireCooldown: number;
  holsteredCooldown: number;
  reloadTimer: number;
  reloadDuration: number;
  swapTimer: number;
  firingFlashTimer: number;
  shotSeq: number;

  // Edge tracking (guarantees exact single-shot handling)
  lastSeq: number;
  lastRecvSeq: number;
  lastJumpEdge: number;
  lastReloadEdge: number;
  lastFireEdge: number;
  lastSlot: 0 | 1;
  input: PendingInput;
  inputQueue: PendingInput[];
  needsResync: boolean;

  // Stats
  kills: number;
  deaths: number;
  shots: number;
  hits: number;
  headshots: number;
  damage: number;
}

export interface RoomTelemetry {
  ticksRun: number;
  totalTickMs: number;
  outboundBytes: number;
  snapshotsSent: number;
  snapshotsSkipped: number;
  disconnects: number;
}

function fillRandomBytes(out: Uint8Array): Uint8Array {
  const c = globalThis.crypto;
  if (!c || typeof c.getRandomValues !== 'function') {
    throw new Error('Secure Web Crypto API (globalThis.crypto.getRandomValues) is unavailable.');
  }
  return c.getRandomValues(out);
}

export function generateRoomCode(existing: Set<string>): string {
  for (let attempt = 0; attempt < 200; attempt++) {
    let code = '';
    const bytes = fillRandomBytes(new Uint8Array(ROOM_CODE_LENGTH));
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
      code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
    }
    if (!existing.has(code)) return code;
  }
  throw new Error('Could not generate unique room code');
}

function generateReconnectToken(): string {
  const bytes = fillRandomBytes(new Uint8Array(24));
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export interface PracticeCourse {
  map: CompiledMap;
  endless: boolean;
  targets: { x: number; z: number; lastHitTick: number }[];
}

export class GameRoom {
  private practice?: PracticeCourse;
  private bots: BotSettings = { count: 0, difficulty: 'normal' };

  get humanCount(): number {
    let count = 0;
    for (const p of this.players.values()) if (!p.bot) count++;
    return count;
  }

  private hasConnectedHuman(): boolean {
    for (const p of this.players.values()) if (!p.bot && p.connected) return true;
    return false;
  }

  // Only rebuild on lobby roster/size changes. A disconnected human still owns a seat.
  private clearBots(): void {
    for (const p of this.players.values()) if (p.bot) this.players.delete(p.id);
  }

  private fillBots(): void {
    const capacity = this.gameMode === 'ffa' ? FFA_MAX_PLAYERS : this.teamSize * 2;
    const count = Math.min(capacity - this.humanCount, this.bots.count === 'fill' ? capacity : this.bots.count);
    if (this.players.size === this.humanCount + count) return;
    this.clearBots();
    const names = new Set([...this.players.values()].map(p => p.name.toLowerCase()));
    const callsigns = ['Echo', 'Jett', 'Flint', 'Nova', 'Rook', 'Dash', 'Iris'];
    for (let i = 0; i < count; i++) {
      const base = '[BOT] ' + callsigns[i];
      let name = base;
      for (let suffix = 2; names.has(name.toLowerCase()); suffix++) name = base + suffix;
      const bot = this.createPlayer(null, name, PRIMARY_WEAPONS[i % PRIMARY_WEAPONS.length]);
      bot.bot = new BotController();
      bot.ready = true;
      this.players.set(bot.id, bot);
    }
  }
  readonly code: string;
  readonly mode: ServerMode;
  readonly telemetry: RoomTelemetry;
  gameMode: GameMode = 'tdm';
  mapId: MapId;
  teamSize: TeamSize;
  friendlyFire = false;
  ffaRandomWeapons = false;
  ownerId = 0;
  phase: MatchPhase = 'lobby';
  matchId = 0;
  scores: [number, number] = [0, 0];
  timeLeftSec = MATCH_DURATION_SEC;
  suddenDeathLeftSec = SUDDEN_DEATH_SEC;
  countdownLeftSec = COUNTDOWN_SEC;
  loadingTimerSec = 0;
  pauseReason: string | undefined;
  pauseLeftSec = 0;
  notice: string | undefined;
  createdAt = Date.now();
  lastActivityAt = Date.now();
  emptySince: number | null = null;
  readyToCleanup = false;
  private lastResult: MatchResultPayload | null = null;
  private idleWarningSent = false;
  tickCount = 0;

  private nextPlayerId = 1;
  readonly players = new Map<number, ServerPlayer>();
  private tokenToPlayerId = new Map<string, number>();
  private compiledMap: CompiledMap;
  private hitboxHistory: HitboxSnapshot[] = [];
  private tickShotEvents: ShotEventPayload[] = [];
  private spawnCounters: [number, number] = [0, 0];
  private pausedFromPhase: 'playing' | 'sudden_death' = 'playing';

  constructor(
    code: string,
    mode: ServerMode,
    mapId: MapId,
    teamSize: TeamSize,
    telemetry: RoomTelemetry,
    friendlyFire = false,
    gameMode: GameMode = 'tdm',
    ffaRandomWeapons = false
  ) {
    this.code = code;
    this.mode = mode;
    this.mapId = mapId;
    this.teamSize = teamSize;
    this.friendlyFire = friendlyFire;
    this.gameMode = gameMode;
    this.ffaRandomWeapons = gameMode === 'ffa' ? ffaRandomWeapons : false;
    this.telemetry = telemetry;
    this.compiledMap = getCompiledMap(MAPS[mapId], this.getEffectiveTeamSize());
  }

  private isRandomWeaponsActive(): boolean {
    return this.gameMode === 'ffa' && this.ffaRandomWeapons;
  }

  // Only the in-process training session can call this. There is no
  // network message or public room option for the range.
  startPractice(course: PracticeCourse): void {
    const player = this.players.get(this.ownerId);
    if (!player || this.players.size !== 1 || this.phase !== 'lobby') throw new Error('Expected a solo lobby');
    this.practice = course;
    this.compiledMap = course.map;
    this.applySpawnPoint(player, course.map.def.spawns[0]);
    player.spawnProtectTimer = 0;
    this.phase = 'playing';
  }

  private pickRandomPrimary(exclude?: PrimaryWeaponId): PrimaryWeaponId {
    const pool = exclude
      ? PRIMARY_WEAPONS.filter((w) => w !== exclude)
      : PRIMARY_WEAPONS;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  private getEffectiveTeamSize(): TeamSize {
    // Open the full arena (all small-team gates removed) for Free-For-All Deathmatch
    return this.gameMode === 'ffa' ? 4 : this.teamSize;
  }

  private getTargetScore(): number {
    return this.gameMode === 'ffa' ? FFA_TARGET_SCORE : TARGET_SCORES[this.teamSize];
  }

  private getActiveWeaponId(p: ServerPlayer): WeaponId {
    return p.activeSlot === 0 ? p.primary : 'pistol';
  }

  private countTeam(team: TeamId): number {
    let n = 0;
    for (const p of this.players.values()) {
      if (p.team === team) n++;
    }
    return n;
  }

  private countConnected(): number {
    let n = 0;
    for (const p of this.players.values()) {
      if (p.connected) n++;
    }
    return n;
  }

  private pickInitialTeam(): TeamId {
    const c0 = this.countTeam(0);
    const c1 = this.countTeam(1);
    if (c0 < this.teamSize && c0 <= c1) return 0;
    if (c1 < this.teamSize) return 1;
    return 0;
  }

  private pickFreeColorIndex(): number {
    const used = new Set<number>();
    for (const p of this.players.values()) used.add(p.colorIndex);
    for (let i = 0; i < 8; i++) {
      if (!used.has(i)) return i;
    }
    return this.players.size % 8;
  }

  private sendRaw(ws: SocketSender | null, json: string, countBytes = true): boolean {
    if (!ws || ws.readyState !== 1) return false;
    try {
      ws.send(json);
      if (countBytes) this.telemetry.outboundBytes += json.length;
      return true;
    } catch {
      return false;
    }
  }

  sendToPlayer(p: ServerPlayer, msg: ServerMessage): void {
    if (!p.ws || !p.connected) return;
    this.sendRaw(p.ws, JSON.stringify(msg));
  }

  broadcast(msg: ServerMessage): void {
    const json = JSON.stringify(msg);
    for (const p of this.players.values()) {
      if (p.connected && p.ws) {
        this.sendRaw(p.ws, json);
      }
    }
  }

  buildRoomState(): RoomStatePayload {
    const now = Date.now();
    const list: LobbyPlayerInfo[] = [];
    for (const p of this.players.values()) {
      const reconnectLeftSec =
        !p.connected && p.disconnectAt
          ? Math.max(0, Math.ceil(RECONNECT_GRACE_SEC - (now - p.disconnectAt) / 1000))
          : undefined;
      list.push({
        id: p.id,
        name: p.name,
        team: p.team,
        colorIndex: p.colorIndex,
        ready: p.ready,
        isOwner: p.id === this.ownerId,
        bot: p.bot ? true : undefined,
        ping: Math.round(p.ping),
        primary: p.pendingPrimary,
        connected: p.connected,
        reconnectLeftSec,
        loaded: this.phase === 'loading' ? p.loadedMatchId === this.matchId : undefined,
      });
    }
    list.sort((a, b) => a.id - b.id);

    return {
      code: this.code,
      bots: { ...this.bots },
      mode: this.gameMode,
      mapId: this.mapId,
      teamSize: this.teamSize,
      friendlyFire: this.friendlyFire,
      ffaRandomWeapons: this.isRandomWeaponsActive(),
      ownerId: this.ownerId,
      phase: this.phase,
      targetScore: this.getTargetScore(),
      scores: [this.scores[0], this.scores[1]],
      timeLeftSec: Math.ceil(this.timeLeftSec),
      suddenDeathLeftSec: Math.ceil(this.suddenDeathLeftSec),
      countdownLeftSec: Math.ceil(this.countdownLeftSec),
      pauseReason: this.pauseReason,
      pauseLeftSec: this.phase === 'paused' ? Math.ceil(this.pauseLeftSec) : undefined,
      players: list,
      notice: this.notice,
    };
  }

  broadcastRoomState(): void {
    this.broadcast({ v: PROTOCOL_VERSION, t: 'room_state', room: this.buildRoomState() });
  }

  private resetAllReady(): void {
    for (const p of this.players.values()) {
      p.ready = !!p.bot;
    }
  }

  private createBlankInput(): PendingInput {
    return { seq: 0, mx: 0, mz: 0, yaw: 0, pitch: 0, flags: 0, jEdge: 0, rEdge: 0, fEdge: 0, slot: 0, rTick: 0 };
  }

  private freezeInput(p: ServerPlayer): void {
    p.input.mx = 0;
    p.input.mz = 0;
    p.input.flags = 0;
    // Discard presses buffered during a draw or behind queued movement.
    // Later samples repeat the same cumulative counter, even after release.
    for (const queued of p.inputQueue) p.input.fEdge = Math.max(p.input.fEdge, queued.fEdge);
    p.lastFireEdge = p.input.fEdge;
    p.inputQueue = [];
    p.move.vx = 0;
    p.move.vz = 0;
    p.move.sprinting = false;
  }

  addPlayer(ws: SocketSender, name: string, primary: PrimaryWeaponId): { ok: true; player: ServerPlayer } | { ok: false; code: string; message: string } {
    if (this.phase !== 'lobby') {
      return {
        ok: false,
        code: 'MATCH_IN_PROGRESS',
        message: 'A match is currently in progress. Wait for the round to return to the lobby.',
      };
    }
    const maxTotal = this.gameMode === 'ffa' ? FFA_MAX_PLAYERS : this.teamSize * 2;
    if (this.humanCount >= maxTotal) {
      return {
        ok: false,
        code: 'ROOM_FULL',
        message:
          this.gameMode === 'ffa'
            ? `This Free-For-All room is full (${this.players.size}/${maxTotal}).`
            : `This ${this.teamSize}v${this.teamSize} room is full (${this.players.size}/${maxTotal}).`,
      };
    }
    const lowerName = name.toLowerCase();
    for (const existing of this.players.values()) {
      if (!existing.bot && existing.name.toLowerCase() === lowerName) {
        return {
          ok: false,
          code: 'DUPLICATE_NAME',
          message: `The nickname "${name}" is already taken in this room.`,
        };
      }
    }

    this.clearBots();
    const p = this.createPlayer(ws, name, primary);
    this.markActivity();
    this.players.set(p.id, p);
    this.tokenToPlayerId.set(p.reconnectToken, p.id);
    if (!this.players.has(this.ownerId)) this.ownerId = p.id;
    this.fillBots();
    this.emptySince = null;
    this.readyToCleanup = false;
    this.notice = undefined;

    this.sendToPlayer(p, {
      v: PROTOCOL_VERSION,
      t: 'joined',
      selfId: p.id,
      reconnectToken: p.reconnectToken,
      mode: this.mode,
      room: this.buildRoomState(),
      matchId: this.matchId,
    });
    this.broadcastRoomState();
    return { ok: true, player: p };
  }

  private createPlayer(ws: SocketSender | null, name: string, primary: PrimaryWeaponId): ServerPlayer {
    const id = this.nextPlayerId++;
    const team = this.pickInitialTeam();
    const colorIndex = this.pickFreeColorIndex();
    const token = ws ? generateReconnectToken() : '';
    const p: ServerPlayer = {
      id,
      name,
      team,
      colorIndex,
      ready: false,
      joinedAt: Date.now(),
      reconnectToken: token,
      ws,
      connected: true,
      disconnectAt: null,
      ping: 0,
      loadedMatchId: -1,
      primary,
      pendingPrimary: primary,
      nextRandomPrimary: null,
      rematchReady: false,
      move: { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, grounded: true, crouching: false, sprinting: false },
      coyoteTimer: 0,
      jumpBufferTimer: 0,
      yaw: 0,
      pitch: 0,
      hp: MAX_HP,
      alive: false,
      respawnTimer: 0,
      spawnProtectTimer: 0,
      lastSpawnTick: 0,
      activeSlot: 0,
      ammo: [WEAPONS[primary].magSize, WEAPONS.pistol.magSize],
      fireCooldown: 0,
      holsteredCooldown: 0,
      reloadTimer: 0,
      reloadDuration: 0,
      swapTimer: 0,
      firingFlashTimer: 0,
      shotSeq: 0,
      lastSeq: 0,
      lastRecvSeq: 0,
      lastJumpEdge: 0,
      lastReloadEdge: 0,
      lastFireEdge: 0,
      lastSlot: 0,
      input: this.createBlankInput(),
      inputQueue: [],
      needsResync: true,
      kills: 0,
      deaths: 0,
      shots: 0,
      hits: 0,
      headshots: 0,
      damage: 0,
    };

    return p;
  }

  reconnectPlayer(ws: SocketSender, token: string): { ok: true; player: ServerPlayer } | { ok: false; code: string; message: string } {
    const pid = this.tokenToPlayerId.get(token);
    if (pid === undefined) {
      return { ok: false, code: 'INVALID_SESSION', message: 'Reconnect session expired or invalid.' };
    }
    const p = this.players.get(pid);
    if (!p) {
      return { ok: false, code: 'INVALID_SESSION', message: 'Player slot is no longer available.' };
    }
    // Check grace expiration
    if (!p.connected && p.disconnectAt && Date.now() - p.disconnectAt > RECONNECT_GRACE_SEC * 1000) {
      return { ok: false, code: 'RECONNECT_EXPIRED', message: 'Reconnect grace window expired.' };
    }

    // Transfer ownership before close callbacks can run, including synchronous loopback callbacks.
    const previous = p.ws;
    p.ws = ws;
    if (previous && previous !== ws) {
      try { previous.close(4000, 'Replaced by reconnect'); } catch { /* noop */ }
    }
    p.connected = true;
    p.disconnectAt = null;
    p.needsResync = true;
    // Do NOT grant free health or reset position on reconnect!
    // Reset input sequence/edge counters so a refreshed browser starting at seq=1 works immediately.
    this.freezeInput(p);
    p.lastSeq = 0;
    p.lastRecvSeq = 0;
    p.lastJumpEdge = 0;
    p.lastReloadEdge = 0;
    p.lastFireEdge = 0;
    p.input.seq = 0;
    p.input.yaw = p.yaw;
    p.input.pitch = p.pitch;
    p.input.jEdge = 0;
    p.input.rEdge = 0;
    p.input.fEdge = 0;
    p.input.slot = p.activeSlot;
    p.lastSlot = p.activeSlot;
    this.emptySince = null;
    if (!this.ownerId) this.ownerId = p.id;
    this.markActivity();

    // If paused waiting for this player/team, resume immediately!
    if (this.phase === 'paused' && this.hasEnoughConnectedToPlay()) {
      this.phase = this.pausedFromPhase;
      this.pauseReason = undefined;
      this.pauseLeftSec = 0;
      this.notice = `${p.name} reconnected — match resumed.`;
      this.broadcastPhase();
    } else {
      this.notice = `${p.name} reconnected.`;
    }

    this.sendToPlayer(p, {
      v: PROTOCOL_VERSION,
      t: 'joined',
      selfId: p.id,
      reconnectToken: p.reconnectToken,
      mode: this.mode,
      room: this.buildRoomState(),
      matchId: this.matchId,
    });
    if (this.phase === 'ended' && this.lastResult) {
      this.sendToPlayer(p, { v: PROTOCOL_VERSION, t: 'match_result', result: this.lastResult });
    }
    // Send immediate snapshot so client catches up to exact HP, ammo, score, position
    if (this.phase === 'playing' || this.phase === 'sudden_death' || this.phase === 'countdown' || this.phase === 'paused') {
      this.sendSnapshotToPlayer(p, true);
    }
    this.broadcastRoomState();
    return { ok: true, player: p };
  }

  private hasEnoughConnectedToPlay(): boolean {
    if (this.gameMode === 'ffa') {
      return this.countConnected() >= FFA_MIN_PLAYERS;
    }
    return this.bothTeamsHaveConnectedPlayer();
  }

  private bothTeamsHaveConnectedPlayer(): boolean {
    let t0 = false;
    let t1 = false;
    for (const p of this.players.values()) {
      if (p.connected) {
        if (p.team === 0) t0 = true;
        else t1 = true;
      }
    }
    return t0 && t1;
  }

  handleDisconnect(playerId: number, explicitLeave: boolean, socket: SocketSender): void {
    const p = this.players.get(playerId);
    if (!p || p.ws !== socket) return;

    this.markActivity();

    if (explicitLeave) {
      this.removePlayerPermanently(playerId, 'leave');
      return;
    }

    // Reserve slot for 30s grace window; freeze stale input immediately; keep avatar vulnerable!
    p.ws = null;
    p.connected = false;
    p.disconnectAt = Date.now();
    this.freezeInput(p);
    this.telemetry.disconnects++;

    if (!this.hasConnectedHuman()) {
      this.emptySince = Date.now();
    }

    if (this.phase === 'lobby') {
      p.ready = false;
      this.notice = `${p.name} disconnected (slot held for ${RECONNECT_GRACE_SEC}s).`;
      this.broadcastRoomState();
      return;
    }

    if (this.phase === 'loading' || this.phase === 'countdown') {
      // Prompt requirement: If someone drops during countdown, return to the lobby.
      p.ready = false;
      this.resetAllReady();
      this.phase = 'lobby';
      this.notice = `${p.name} disconnected during startup — returned to lobby.`;
      this.broadcastPhase();
      this.broadcastRoomState();
      return;
    }

    if (this.phase === 'playing' || this.phase === 'sudden_death') {
      if (this.gameMode === 'ffa') {
        if (this.countConnected() < FFA_MIN_PLAYERS) {
          this.pausedFromPhase = this.phase;
          this.phase = 'paused';
          this.pauseLeftSec = RECONNECT_GRACE_SEC;
          this.pauseReason = `Waiting for an opponent to reconnect`;
          this.notice = `${this.pauseReason} (${RECONNECT_GRACE_SEC}s).`;
          this.broadcastPhase();
        } else {
          this.notice = `${p.name} disconnected — match continues.`;
        }
      } else if (this.teamSize === 1 || !this.bothTeamsHaveConnectedPlayer()) {
        // In 1v1: pause for missing side and forfeit on grace expiry.
        // In team games: continue short-handed; pause only if an entire team is gone.
        this.pausedFromPhase = this.phase;
        this.phase = 'paused';
        this.pauseLeftSec = RECONNECT_GRACE_SEC;
        this.pauseReason =
          this.teamSize === 1
            ? `Waiting for ${p.name} to reconnect`
            : `Team ${p.team === 0 ? 'Cyan' : 'Amber'} disconnected`;
        this.notice = `${this.pauseReason} (${RECONNECT_GRACE_SEC}s).`;
        this.broadcastPhase();
      } else {
        this.notice = `${p.name} disconnected — match continues short-handed.`;
      }
      this.broadcastRoomState();
      return;
    }

    if (this.phase === 'ended') {
      this.broadcastRoomState();
    }
  }

  private removePlayerPermanently(playerId: number, cause: ForfeitCause): void {
    const p = this.players.get(playerId);
    if (!p) return;
    const reason = cause === 'leave' ? `${p.name} left the room.` : `${p.name} timed out.`;
    this.tokenToPlayerId.delete(p.reconnectToken);
    this.players.delete(playerId);
    const wasOwner = this.ownerId === playerId;

    if (!this.hasConnectedHuman()) {
      this.emptySince = Date.now();
    }

    // Transfer ownership to oldest connected player
    if (wasOwner) {
      let nextOwner: ServerPlayer | null = null;
      for (const candidate of this.players.values()) {
        if (!candidate.connected || candidate.bot) continue;
        if (!nextOwner || candidate.joinedAt < nextOwner.joinedAt) {
          nextOwner = candidate;
        }
      }
      this.ownerId = nextOwner ? nextOwner.id : 0;
    }

    if (this.humanCount === 0) {
      this.clearBots();
      this.readyToCleanup = true;
      return;
    }
    if (this.phase === 'lobby' || this.phase === 'loading' || this.phase === 'countdown') this.fillBots();

    if (this.phase === 'loading' || this.phase === 'countdown') {
      this.resetAllReady();
      this.phase = 'lobby';
      this.notice = `${reason} Returned to lobby.`;
      this.broadcastPhase();
      this.broadcastRoomState();
      return;
    }

    if (this.phase === 'playing' || this.phase === 'sudden_death' || this.phase === 'paused') {
      const mustForfeit = this.gameMode === 'ffa'
        ? this.countConnected() < FFA_MIN_PLAYERS
        : this.teamSize === 1 || !this.bothTeamsHaveConnectedPlayer();
      if (mustForfeit) {
        this.finishForfeit(cause);
        return;
      }
    }

    this.notice = reason;
    if (this.phase === 'lobby') {
      this.resetAllReady();
    }
    this.broadcastRoomState();
  }

  private countConnectedOnTeam(team: TeamId): number {
    let n = 0;
    for (const p of this.players.values()) {
      if (p.connected && p.team === team) n++;
    }
    return n;
  }

  private canStartMatch(): { ok: boolean; reason?: string } {
    if (this.gameMode === 'ffa') {
      const connected = this.countConnected();
      if (this.players.size < FFA_MIN_PLAYERS || connected < FFA_MIN_PLAYERS) {
        return {
          ok: false,
          reason: `Need at least ${FFA_MIN_PLAYERS} connected players for Free-For-All (currently ${connected}/${FFA_MAX_PLAYERS}).`,
        };
      }
      if (this.players.size > FFA_MAX_PLAYERS) {
        return { ok: false, reason: `Maximum ${FFA_MAX_PLAYERS} players allowed in Free-For-All.` };
      }
      for (const p of this.players.values()) {
        if (!p.connected) return { ok: false, reason: `Waiting for ${p.name} to reconnect.` };
        if (!p.ready) return { ok: false, reason: `Waiting for ${p.name} to ready up.` };
      }
      return { ok: true };
    }

    const required = this.teamSize * 2;
    const connected = this.countConnected();
    if (this.players.size !== required || connected !== required) {
      return {
        ok: false,
        reason: `Need exactly ${required} connected players for ${this.teamSize}v${this.teamSize} (currently ${connected}/${required}).`,
      };
    }
    let c0 = 0;
    let c1 = 0;
    for (const p of this.players.values()) {
      if (p.team === 0) c0++;
      else c1++;
      if (!p.ready) {
        return { ok: false, reason: `Waiting for ${p.name} to ready up.` };
      }
    }
    if (c0 !== this.teamSize || c1 !== this.teamSize) {
      return {
        ok: false,
        reason: `Teams must be evenly split (${this.teamSize} Cyan vs ${this.teamSize} Amber).`,
      };
    }
    return { ok: true };
  }

  handleMessage(playerId: number, msg: ClientMessage): void {
    const p = this.players.get(playerId);
    if (!p?.connected || !p.ws) return;
    if (msg.t !== 'ping' && msg.t !== 'input' && msg.t !== 'map_loaded') this.markActivity();

    switch (msg.t) {
      case 'ping': {
        if (typeof msg.rtt === 'number' && msg.rtt > 0) {
          p.ping = p.ping === 0 ? msg.rtt : p.ping * 0.65 + msg.rtt * 0.35;
        }
        this.sendToPlayer(p, { v: PROTOCOL_VERSION, t: 'pong', cid: msg.cid, st: Date.now() });
        return;
      }

      case 'leave_room': {
        this.handleDisconnect(playerId, true, p.ws);
        return;
      }

      case 'set_primary': {
        p.pendingPrimary = msg.primary;
        if (!this.isRandomWeaponsActive() && (this.phase === 'lobby' || !p.alive)) {
          p.primary = msg.primary;
          p.ammo[0] = WEAPONS[msg.primary].magSize;
        }
        this.broadcastRoomState();
        return;
      }

      case 'set_ready': {
        if (this.phase !== 'lobby') return;
        p.ready = msg.ready;
        this.notice = undefined;
        this.broadcastRoomState();
        return;
      }

      case 'switch_team': {
        if (this.phase !== 'lobby' || this.gameMode === 'ffa') return;
        if (p.team === msg.team) return;
        const replacement = [...this.players.values()].find(pl => pl.bot && pl.team === msg.team);
        if (replacement) replacement.team = p.team;
        else if (this.countTeam(msg.team) >= this.teamSize) {
          this.sendToPlayer(p, {
            v: PROTOCOL_VERSION,
            t: 'error',
            code: 'TEAM_FULL',
            message: `${msg.team === 0 ? 'Cyan' : 'Amber'} team is full (${this.teamSize}/${this.teamSize}).`,
          });
          return;
        }
        p.team = msg.team;
        this.resetAllReady();
        this.notice = `${p.name} switched to ${msg.team === 0 ? 'Cyan' : 'Amber'}. Readiness reset.`;
        this.broadcastRoomState();
        return;
      }

      case 'set_bots': {
        if (this.phase !== 'lobby') return;
        if (p.id !== this.ownerId) {
          this.sendToPlayer(p, { v: PROTOCOL_VERSION, t: 'error', code: 'NOT_OWNER', message: 'Only the host can configure bots.' });
          return;
        }
        // Team games always need two complete teams. Team size controls bot count.
        const count = this.gameMode === 'tdm' && msg.count !== 0 ? 'fill' : msg.count;
        if (this.bots.count === count && this.bots.difficulty === msg.difficulty) return;
        this.bots = { difficulty: msg.difficulty, count };
        this.fillBots();
        this.resetAllReady();
        this.notice = count ? 'Bot settings updated. Readiness reset.' : 'Bots disabled. Readiness reset.';
        this.broadcastRoomState();
        return;
      }

      case 'set_mode': {
        if (this.phase !== 'lobby') return;
        if (p.id !== this.ownerId) {
          this.sendToPlayer(p, { v: PROTOCOL_VERSION, t: 'error', code: 'NOT_OWNER', message: 'Only the room owner can change the game mode.' });
          return;
        }
        if (this.gameMode === msg.mode) return;
        this.clearBots();
        this.gameMode = msg.mode;
        if (msg.mode === 'tdm') {
          this.ffaRandomWeapons = false;
          if (this.bots.count) this.bots.count = 'fill';
          // Ensure all connected players fit cleanly without ever kicking anyone!
          const neededTeamSize = Math.min(4, Math.max(this.teamSize, Math.ceil(this.players.size / 2))) as TeamSize;
          this.teamSize = neededTeamSize;
          const sorted = Array.from(this.players.values()).sort((a, b) => a.joinedAt - b.joinedAt);
          sorted.forEach((pl, idx) => { pl.team = (idx % 2) as TeamId; });
        }
        this.compiledMap = getCompiledMap(MAPS[this.mapId], this.getEffectiveTeamSize());
        this.fillBots();
        this.resetAllReady();
        this.notice = `Mode changed to ${msg.mode === 'ffa' ? 'Free-For-All Deathmatch (2–8 players)' : 'Team Deathmatch'}. Readiness reset.`;
        this.broadcastRoomState();
        return;
      }

      case 'set_map': {
        if (this.phase !== 'lobby' && this.phase !== 'ended') return;
        if (p.id !== this.ownerId) {
          this.sendToPlayer(p, { v: PROTOCOL_VERSION, t: 'error', code: 'NOT_OWNER', message: 'Only the room owner can change the map.' });
          return;
        }
        this.mapId = msg.mapId;
        this.compiledMap = getCompiledMap(MAPS[this.mapId], this.getEffectiveTeamSize());
        if (this.phase === 'ended') {
          this.returnToLobby(false);
        }
        this.resetAllReady();
        this.notice = `Map changed to ${MAPS[this.mapId].name}. Readiness reset.`;
        this.broadcastRoomState();
        return;
      }

      case 'set_team_size': {
        if (this.phase !== 'lobby') return;
        if (p.id !== this.ownerId) {
          this.sendToPlayer(p, { v: PROTOCOL_VERSION, t: 'error', code: 'NOT_OWNER', message: 'Only the room owner can change team size.' });
          return;
        }
        const newSize = msg.teamSize;
        // Never silently remove players when changing size!
        if (this.humanCount > newSize * 2) {
          this.sendToPlayer(p, {
            v: PROTOCOL_VERSION,
            t: 'error',
            code: 'TOO_MANY_PLAYERS',
            message: `Cannot switch to ${newSize}v${newSize} with ${this.humanCount} players in the room (max ${newSize * 2}). No players were removed.`,
          });
          return;
        }
        const humans = [...this.players.values()].filter(pl => !pl.bot);
        const c0 = humans.filter(pl => pl.team === 0).length;
        const c1 = humans.length - c0;
        if (c0 > newSize || c1 > newSize) {
          this.sendToPlayer(p, {
            v: PROTOCOL_VERSION,
            t: 'error',
            code: 'TEAM_OVER_CAPACITY',
            message: `Cannot switch to ${newSize}v${newSize} while a team has more than ${newSize} players. Use Auto-Balance first.`,
          });
          return;
        }
        this.teamSize = newSize;
        this.fillBots();
        this.compiledMap = getCompiledMap(MAPS[this.mapId], this.getEffectiveTeamSize());
        this.resetAllReady();
        this.notice = `Team size set to ${newSize}v${newSize}. Readiness reset.`;
        this.broadcastRoomState();
        return;
      }

      case 'set_friendly_fire': {
        if (this.phase !== 'lobby') return;
        if (p.id !== this.ownerId) {
          this.sendToPlayer(p, { v: PROTOCOL_VERSION, t: 'error', code: 'NOT_OWNER', message: 'Only the room owner can toggle friendly fire.' });
          return;
        }
        if (this.friendlyFire === msg.enabled) return;
        this.friendlyFire = msg.enabled;
        this.resetAllReady();
        this.notice = `Friendly fire turned ${msg.enabled ? 'ON' : 'OFF'}. Readiness reset.`;
        this.broadcastRoomState();
        return;
      }

      case 'set_ffa_random_weapons': {
        if (this.phase !== 'lobby') return;
        if (p.id !== this.ownerId) {
          this.sendToPlayer(p, { v: PROTOCOL_VERSION, t: 'error', code: 'NOT_OWNER', message: 'Only the room owner can toggle random weapons.' });
          return;
        }
        if (this.gameMode !== 'ffa') {
          this.sendToPlayer(p, { v: PROTOCOL_VERSION, t: 'error', code: 'INVALID_MODE', message: 'Random weapons is only available in Free-For-All mode.' });
          return;
        }
        if (this.ffaRandomWeapons === msg.enabled) return;
        this.ffaRandomWeapons = msg.enabled;
        this.resetAllReady();
        this.notice = `Random weapons on spawn & respawn turned ${msg.enabled ? 'ON' : 'OFF'}. Readiness reset.`;
        this.broadcastRoomState();
        return;
      }

      case 'auto_balance':
      case 'shuffle_teams': {
        if (this.phase !== 'lobby') return;
        if (p.id !== this.ownerId) {
          this.sendToPlayer(p, { v: PROTOCOL_VERSION, t: 'error', code: 'NOT_OWNER', message: 'Only the room owner can balance or shuffle teams.' });
          return;
        }
        if (this.gameMode !== 'tdm') {
          this.sendToPlayer(p, { v: PROTOCOL_VERSION, t: 'error', code: 'INVALID_MODE', message: 'Team controls are only available in Team Deathmatch.' });
          return;
        }
        const shuffle = msg.t === 'shuffle_teams';
        if (!arrangeLobbyTeams(Array.from(this.players.values()), msg.t)) {
          // Give just the host feedback without clearing a lobby notice or anyone's readiness.
          const notice = shuffle ? 'Connect at least two players to shuffle.' : 'Teams already balanced. Ready status unchanged.';
          this.sendToPlayer(p, { v: PROTOCOL_VERSION, t: 'room_state', room: { ...this.buildRoomState(), notice } });
          return;
        }
        this.resetAllReady();
        this.notice = shuffle ? 'Teams shuffled. Readiness reset.' : 'Teams balanced. Readiness reset.';
        this.broadcastRoomState();
        return;
      }

      case 'start_match': {
        if (this.phase !== 'lobby') return;
        if (p.id !== this.ownerId) {
          this.sendToPlayer(p, { v: PROTOCOL_VERSION, t: 'error', code: 'NOT_OWNER', message: 'Only the room owner can start the match.' });
          return;
        }
        const check = this.canStartMatch();
        if (!check.ok) {
          this.sendToPlayer(p, { v: PROTOCOL_VERSION, t: 'error', code: 'CANNOT_START', message: check.reason ?? 'Cannot start yet.' });
          return;
        }
        this.beginMatchLoading();
        return;
      }

      case 'map_loaded': {
        if (this.phase !== 'loading' || msg.matchId !== this.matchId) return;
        p.loadedMatchId = msg.matchId;
        if (this.allPlayersLoaded()) {
          this.startCountdown();
        } else {
          this.broadcastRoomState();
        }
        return;
      }

      case 'rematch': {
        if (this.phase !== 'ended') return;
        if (p.id === this.ownerId) {
          // Owner triggers return to lobby preserving teams/map with match state reset (or instant restart if everyone opted rematch)
          p.rematchReady = true;
          this.returnToLobby(true);
        } else {
          p.rematchReady = true;
          this.notice = `${p.name} wants a rematch!`;
          this.broadcastRoomState();
        }
        return;
      }

      case 'change_map': {
        if (this.phase !== 'ended') return;
        if (p.id !== this.ownerId) {
          this.sendToPlayer(p, { v: PROTOCOL_VERSION, t: 'error', code: 'NOT_OWNER', message: 'Only the room owner can change the map.' });
          return;
        }
        this.returnToLobby(false);
        return;
      }

      case 'input': {
        if (this.phase !== 'playing' && this.phase !== 'sudden_death') return;
        // Reject stale/duplicate sequence numbers cleanly
        if (msg.seq <= p.lastRecvSeq) return;
        p.lastRecvSeq = msg.seq;
        // A press can be in flight at death, or arrive after a stalled connection
        // resumes in the next life. Consume its counter without applying its flags.
        if (!p.alive || (msg.seenTick !== undefined && msg.seenTick < p.lastSpawnTick)) {
          p.lastFireEdge = p.input.fEdge = Math.max(p.input.fEdge, msg.fEdge);
          return;
        }
        if (msg.actionOnly) {
          // A sub-tick press updates the most recent sample. It never adds
          // movement time, consumes a jump, or acknowledges queued moves early.
          const pending = p.inputQueue.at(-1);
          const target = pending ?? p.input;
          target.seq = msg.seq;
          target.fEdge = Math.max(target.fEdge, msg.fEdge);
          target.rEdge = Math.max(target.rEdge, msg.rEdge);
          target.yaw = wrapAngle(msg.yaw);
          target.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, msg.pitch));
          target.rTick = msg.rTick;
          target.slot = msg.slot;
          const actionMask = INPUT_ADS | INPUT_FIRE | INPUT_RELOAD;
          target.flags = (target.flags & ~actionMask) | (msg.flags & actionMask);
          if (!pending) p.lastSeq = msg.seq;
          return;
        }
        const item: PendingInput = {
          seq: msg.seq,
          mx: msg.mx,
          mz: msg.mz,
          yaw: wrapAngle(msg.yaw),
          pitch: Math.max(-MAX_PITCH, Math.min(MAX_PITCH, msg.pitch)),
          flags: msg.flags,
          jEdge: msg.jEdge,
          rEdge: msg.rEdge,
          fEdge: msg.fEdge,
          slot: msg.slot,
          rTick: msg.rTick,
        };
        // Buffer short jitter bursts so TCP packet bunching doesn't drop/overwrite movement ticks.
        p.inputQueue.push(item);
        const MAX_INPUT_QUEUE = 6;
        while (p.inputQueue.length > MAX_INPUT_QUEUE) {
          const dropped = p.inputQueue.shift()!;
          p.input.jEdge = Math.max(p.input.jEdge, dropped.jEdge);
          p.input.rEdge = Math.max(p.input.rEdge, dropped.rEdge);
          p.input.fEdge = Math.max(p.input.fEdge, dropped.fEdge);
          p.lastSeq = Math.max(p.lastSeq, dropped.seq);
        }
        return;
      }
    }
  }

  private resetMatchState(): void {
    this.scores = [0, 0];
    this.timeLeftSec = MATCH_DURATION_SEC;
    this.suddenDeathLeftSec = SUDDEN_DEATH_SEC;
    this.countdownLeftSec = COUNTDOWN_SEC;
    this.pauseReason = undefined;
    this.pauseLeftSec = 0;
    this.lastResult = null;
    this.hitboxHistory = [];
    this.tickShotEvents = [];
    this.spawnCounters = [0, 0];
    this.compiledMap = getCompiledMap(MAPS[this.mapId], this.getEffectiveTeamSize());

    for (const p of this.players.values()) {
      p.kills = 0;
      p.deaths = 0;
      p.shots = 0;
      p.hits = 0;
      p.headshots = 0;
      p.damage = 0;
      p.loadedMatchId = p.bot ? this.matchId : -1;
      p.rematchReady = false;
      p.primary = p.pendingPrimary;
      p.nextRandomPrimary = null;
      p.activeSlot = 0;
      p.lastSlot = 0;
      p.ammo = [WEAPONS[p.primary].magSize, WEAPONS.pistol.magSize];
      p.fireCooldown = 0;
      p.holsteredCooldown = 0;
      p.reloadTimer = 0;
      p.reloadDuration = 0;
      p.swapTimer = 0;
      p.firingFlashTimer = 0;
      p.respawnTimer = 0;
      p.hp = MAX_HP;
      p.alive = true;
      p.spawnProtectTimer = SPAWN_PROTECT_SEC;
      p.input.mx = 0;
      p.input.mz = 0;
      p.input.flags = 0;
      p.inputQueue = [];
      p.lastRecvSeq = p.lastSeq;
      p.lastJumpEdge = p.input.jEdge;
      p.lastReloadEdge = p.input.rEdge;
      p.lastFireEdge = p.input.fEdge;
      p.needsResync = true;
    }

    // Place initial spawns (no overlapping!)
    if (this.gameMode === 'ffa') {
      const shuffled = Array.from(this.players.values());
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = shuffled[i];
        shuffled[i] = shuffled[j];
        shuffled[j] = tmp;
      }
      const starts = findFfaStarts(this.compiledMap, shuffled.length);
      for (const [index, pl] of shuffled.entries()) {
        // If a future map cannot hide everyone, fill only the remaining slots
        // with the least exposed safe points rather than blocking the match.
        if (!starts[index]) starts.push(this.chooseFfaSpawn(pl, starts));
        this.applySpawnPoint(pl, starts[index]);
      }
    } else {
      const team0Players = Array.from(this.players.values()).filter((pl) => pl.team === 0);
      const team1Players = Array.from(this.players.values()).filter((pl) => pl.team === 1);
      team0Players.forEach((pl, i) => this.placeAtInitialSpawn(pl, i));
      team1Players.forEach((pl, i) => this.placeAtInitialSpawn(pl, i));
    }
  }

  private placeAtInitialSpawn(p: ServerPlayer, index: number): void {
    const cluster = isSmallTeamSize(this.teamSize) ? 'small' : 'full';
    const candidates = this.compiledMap.def.spawns.filter(
      (s) => s.team === p.team && s.cluster === cluster && !s.alternate
    );
    const sp = candidates[index % candidates.length];
    this.applySpawnPoint(p, sp);
  }

  private applySpawnPoint(p: ServerPlayer, sp: SpawnPoint, isRespawn = false): void {
    p.move.x = sp.x;
    p.move.y = sp.y;
    p.move.z = sp.z;
    p.move.vx = 0;
    p.move.vy = 0;
    p.move.vz = 0;
    p.move.grounded = true;
    p.move.crouching = false;
    p.move.sprinting = false;
    p.coyoteTimer = 0.1;
    p.jumpBufferTimer = 0;
    p.yaw = sp.yaw;
    p.pitch = 0;
    p.input.yaw = sp.yaw;
    p.input.pitch = 0;
    p.hp = MAX_HP;
    p.alive = true;
    p.respawnTimer = 0;
    p.spawnProtectTimer = SPAWN_PROTECT_SEC;
    p.lastSpawnTick = this.tickCount;
    p.bot?.spawn(this.compiledMap, p, this.gameMode);
    if (this.isRandomWeaponsActive()) {
      // Use server pre-rolled weapon from death (so respawn preview is 100% exact!), or roll fresh excluding previous
      p.primary =
        isRespawn && p.nextRandomPrimary
          ? p.nextRandomPrimary
          : this.pickRandomPrimary(isRespawn ? p.primary : undefined);
    } else {
      p.primary = p.pendingPrimary;
    }
    p.nextRandomPrimary = null;
    p.activeSlot = 0;
    p.lastSlot = 0;
    p.input.slot = 0;
    p.ammo = [WEAPONS[p.primary].magSize, WEAPONS.pistol.magSize];
    p.reloadTimer = 0;
    p.reloadDuration = 0;
    p.fireCooldown = 0;
    p.holsteredCooldown = 0;
    p.swapTimer = 0;
  }

  private chooseFfaSpawn(
    p: ServerPlayer,
    overrideOthers?: Array<{ x: number; y: number; z: number }>
  ): SpawnPoint {
    const pool = getSafeFfaSpawns(this.compiledMap);
    const others = overrideOthers
      ? overrideOthers.map((o) => ({ x: o.x, y: o.y, z: o.z, eyeY: o.y + getEyeHeight(false) }))
      : Array.from(this.players.values())
          .filter((o) => o.id !== p.id && o.alive)
          .map((o) => ({ x: o.move.x, y: o.move.y, z: o.move.z, eyeY: o.move.y + getEyeHeight(o.move.crouching) }));

    // If first player in the match, pick a uniformly random safe spawn anywhere on the map
    if (others.length === 0) {
      return pool[Math.floor(Math.random() * pool.length)];
    }

    const scored: Array<{ sp: SpawnPoint; score: number }> = [];
    let bestExposure = Infinity;
    for (let i = 0; i < pool.length; i++) {
      const sp = pool[i];
      let minDist = 60;
      let visCount = 0;
      let tooClose = false;
      const eyeY = sp.y + getEyeHeight(false);

      for (let j = 0; j < others.length; j++) {
        const o = others[j];
        const d = Math.hypot(o.x - sp.x, o.z - sp.z);
        if (d < minDist) minDist = d;
        if (d < (overrideOthers ? 7.5 : 3.2)) tooClose = true;
        if (hasLineOfSight(this.compiledMap, o.x, o.eyeY, o.z, sp.x, eyeY, sp.z)) {
          visCount++;
        }
      }

      // Randomize only among equally safe choices. A top-six list alone can
      // include visible points even with an unexposed position available.
      const exposure = tooClose ? others.length + 1 : visCount;
      if (exposure > bestExposure) continue;
      if (exposure < bestExposure) {
        bestExposure = exposure;
        scored.length = 0;
      }
      let score = Math.min(minDist, 28) * 5;
      if (minDist < 8.5) score -= (8.5 - minDist) * 45;
      score -= visCount * 320;
      score += Math.random() * 55; // genuine randomness among safe candidates!
      scored.push({ sp, score });
    }

    scored.sort((a, b) => b.score - a.score);
    const pickCount = Math.min(overrideOthers ? 8 : 6, scored.length);
    return scored[Math.floor(Math.random() * pickCount)].sp;
  }

  private chooseRespawnPoint(p: ServerPlayer): SpawnPoint {
    if (this.gameMode === 'ffa') {
      return this.chooseFfaSpawn(p);
    }
    const cluster = isSmallTeamSize(this.teamSize) ? 'small' : 'full';
    const candidates = this.compiledMap.def.spawns.filter(
      (s) => s.team === p.team && s.cluster === cluster
    );
    const enemies = Array.from(this.players.values()).filter((e) => e.team !== p.team && e.alive);
    const allies = Array.from(this.players.values()).filter((a) => a.id !== p.id && a.alive);

    let bestScore = -Infinity;
    let best = candidates[this.spawnCounters[p.team] % candidates.length];

    for (let i = 0; i < candidates.length; i++) {
      const sp = candidates[i];
      let score = 0;

      // Avoid overlapping any alive player
      for (const a of allies) {
        const d = Math.hypot(a.move.x - sp.x, a.move.z - sp.z);
        if (d < 1.8) score -= 500;
        else if (d < 3.5) score -= 40;
      }

      // Strongly prefer out of enemy sightline and far from enemies
      let minEnemyDist = 50;
      let visibleToEnemy = false;
      for (const e of enemies) {
        const d = Math.hypot(e.move.x - sp.x, e.move.z - sp.z);
        if (d < minEnemyDist) minEnemyDist = d;
        const eyeY = sp.y + getEyeHeight(false);
        const eEyeY = e.move.y + getEyeHeight(e.move.crouching);
        if (hasLineOfSight(this.compiledMap, e.move.x, eEyeY, e.move.z, sp.x, eyeY, sp.z)) {
          visibleToEnemy = true;
        }
      }

      if (visibleToEnemy) score -= 250;
      score += Math.min(minEnemyDist, 35) * 4;
      // Slight tie-breaker rotation so we don't camp same spot
      if (i === this.spawnCounters[p.team] % candidates.length) score += 2;

      if (score > bestScore) {
        bestScore = score;
        best = sp;
      }
    }

    this.spawnCounters[p.team]++;
    return best;
  }

  private beginMatchLoading(): void {
    this.matchId++;
    this.resetMatchState();
    this.phase = 'loading';
    this.loadingTimerSec = MAP_LOAD_TIMEOUT_SEC;
    this.notice = undefined;
    this.broadcast({
      v: PROTOCOL_VERSION,
      t: 'match_loading',
      matchId: this.matchId,
      mode: this.gameMode,
      mapId: this.mapId,
      teamSize: this.teamSize,
    });
    this.broadcastPhase();
    this.broadcastRoomState();
  }

  private allPlayersLoaded(): boolean {
    for (const p of this.players.values()) {
      if (!p.connected) return false;
      if (p.loadedMatchId !== this.matchId) return false;
    }
    if (this.gameMode === 'ffa') {
      return this.players.size >= FFA_MIN_PLAYERS && this.players.size <= FFA_MAX_PLAYERS;
    }
    return this.players.size === this.teamSize * 2;
  }

  private startCountdown(): void {
    this.phase = 'countdown';
    this.countdownLeftSec = COUNTDOWN_SEC;
    this.notice = undefined;
    this.broadcastPhase();
    this.broadcastRoomState();
    this.broadcastSnapshots();
  }

  private returnToLobby(keepRematchFlag: boolean): void {
    this.phase = 'lobby';
    this.scores = [0, 0];
    this.timeLeftSec = MATCH_DURATION_SEC;
    this.suddenDeathLeftSec = SUDDEN_DEATH_SEC;
    this.pauseReason = undefined;
    this.pauseLeftSec = 0;
    this.lastResult = null;
    this.fillBots();
    this.notice = keepRematchFlag
      ? 'Rematch lobby — everyone click Ready for the next match!'
      : 'Returned to lobby — choose map and ready up.';
    for (const p of this.players.values()) {
      p.ready = !!p.bot;
      p.rematchReady = false;
      p.nextRandomPrimary = null;
      p.kills = 0;
      p.deaths = 0;
      p.shots = 0;
      p.hits = 0;
      p.headshots = 0;
      p.damage = 0;
      this.freezeInput(p);
    }
    this.broadcastPhase();
    this.broadcastRoomState();
  }

  private broadcastPhase(): void {
    this.broadcast({
      v: PROTOCOL_VERSION,
      t: 'match_phase',
      phase: this.phase,
      matchId: this.matchId,
      countdownLeftSec: this.phase === 'countdown' ? Math.ceil(this.countdownLeftSec) : undefined,
      pauseReason: this.pauseReason,
      pauseLeftSec: this.phase === 'paused' ? Math.ceil(this.pauseLeftSec) : undefined,
      scores: [this.scores[0], this.scores[1]],
      timeLeftSec: Math.ceil(this.timeLeftSec),
      suddenDeathLeftSec: Math.ceil(this.suddenDeathLeftSec),
    });
  }

  tick(dt = SERVER_DT): void {
    const startHr = performance.now();
    this.tickCount++;
    const now = Date.now();

    // Check reconnect grace expiry for disconnected players
    const expired: number[] = [];
    for (const p of this.players.values()) {
      if (!p.connected && p.disconnectAt && now - p.disconnectAt >= RECONNECT_GRACE_SEC * 1000) {
        expired.push(p.id);
      }
    }
    for (const pid of expired) this.removePlayerPermanently(pid, 'timeout');
    if (this.players.size === 0) {
      this.readyToCleanup = true;
      return;
    }

    if (this.phase === 'loading') {
      this.loadingTimerSec -= dt;
      if (this.loadingTimerSec <= 0) {
        this.resetAllReady();
        this.phase = 'lobby';
        this.notice = 'Map loading timed out for one or more players — returned to lobby.';
        this.broadcastPhase();
        this.broadcastRoomState();
      }
      this.recordTickDuration(startHr);
      return;
    }

    if (this.phase === 'countdown') {
      const prevSec = Math.ceil(this.countdownLeftSec);
      this.countdownLeftSec -= dt;
      const curSec = Math.ceil(this.countdownLeftSec);
      if (this.countdownLeftSec <= 0) {
        this.phase = 'playing';
        this.countdownLeftSec = 0;
        for (const p of this.players.values()) {
          p.spawnProtectTimer = SPAWN_PROTECT_SEC;
        }
        this.broadcastPhase();
        this.broadcastRoomState();
        this.broadcastSnapshots();
      } else if (curSec !== prevSec) {
        this.broadcastPhase();
      }
      this.recordTickDuration(startHr);
      return;
    }

    if (this.phase === 'paused') {
      this.pauseLeftSec -= dt;
      if (this.pauseLeftSec <= 0) {
        this.finishForfeit('timeout');
      } else if (this.tickCount % SERVER_TICK_RATE === 0) {
        this.broadcastPhase();
      }
      this.recordTickDuration(startHr);
      return;
    }

    if (this.phase !== 'playing' && this.phase !== 'sudden_death') {
      this.recordTickDuration(startHr);
      return;
    }

    // Hold a bot match while the last human's reconnect slot is reserved.
    if (!this.hasConnectedHuman()) return;

    // Active combat tick!
    this.tickShotEvents = [];

    // 1. Update timers, movement, weapon swaps/reloads
    const shooters: ServerPlayer[] = [];
    for (const p of this.players.values()) {
      p.fireCooldown = advanceFireCooldown(p.fireCooldown, dt);
      p.holsteredCooldown = Math.max(0, p.holsteredCooldown - dt);
      if (p.swapTimer > 0) p.swapTimer = p.swapTimer <= dt + 1e-9 ? 0 : p.swapTimer - dt;
      if (p.firingFlashTimer > 0) p.firingFlashTimer = Math.max(0, p.firingFlashTimer - dt);
      if (p.spawnProtectTimer > 0) p.spawnProtectTimer = Math.max(0, p.spawnProtectTimer - dt);

      if (!p.alive) {
        p.respawnTimer -= dt;
        if (p.respawnTimer <= 0) {
          const sp = this.chooseRespawnPoint(p);
          this.applySpawnPoint(p, sp, true);
        }
        continue;
      }

      // Reload completion
      if (p.reloadTimer > 0) {
        p.reloadTimer -= dt;
        if (p.reloadTimer <= 0) {
          p.reloadTimer = 0;
          const wep = WEAPONS[this.getActiveWeaponId(p)];
          p.ammo[p.activeSlot] = wep.magSize;
        }
      }

      if (p.bot) {
        p.bot.update(p, this.players, this.compiledMap, this.gameMode, this.bots.difficulty, this.tickCount, dt);
      } else if (p.connected && p.inputQueue.length > 0) {
        const nextInp = p.inputQueue.shift()!;
        p.input.seq = nextInp.seq;
        p.input.mx = nextInp.mx;
        p.input.mz = nextInp.mz;
        p.input.yaw = nextInp.yaw;
        p.input.pitch = nextInp.pitch;
        p.input.flags = nextInp.flags;
        p.input.jEdge = Math.max(p.input.jEdge, nextInp.jEdge);
        p.input.rEdge = Math.max(p.input.rEdge, nextInp.rEdge);
        p.input.fEdge = Math.max(p.input.fEdge, nextInp.fEdge);
        p.input.slot = nextInp.slot;
        p.input.rTick = nextInp.rTick;
        p.lastSeq = nextInp.seq;
      }

      const inp = p.connected ? p.input : this.createBlankInput();
      if (p.connected) {
        p.yaw = inp.yaw;
        p.pitch = inp.pitch;
      }

      // Weapon slot switch
      if (p.connected && inp.slot !== p.lastSlot) {
        p.lastSlot = inp.slot;
        p.activeSlot = inp.slot;
        // Drawing the sidearm must neither inherit nor reset a bolt/pump delay.
        [p.fireCooldown, p.holsteredCooldown] = [p.holsteredCooldown, Math.max(0, p.fireCooldown)];
        p.reloadTimer = 0;
        p.reloadDuration = 0;
        const newWep = WEAPONS[this.getActiveWeaponId(p)];
        p.swapTimer = newWep.swapInSec;
      }

      // Reload edge check
      const reloadEdge = p.connected && inp.rEdge > p.lastReloadEdge;
      if (reloadEdge) p.lastReloadEdge = inp.rEdge;
      const reloadHeld = p.connected && (inp.flags & INPUT_RELOAD) !== 0;
      const activeWep = WEAPONS[this.getActiveWeaponId(p)];
      if ((reloadEdge || reloadHeld) && p.reloadTimer <= 0 && p.ammo[p.activeSlot] < activeWep.magSize) {
        p.reloadTimer = activeWep.reloadSec;
        p.reloadDuration = activeWep.reloadSec;
      }

      // Jump edge check with responsive coyote time (0.10s) & jump buffer (0.12s)
      if (p.move.grounded) p.coyoteTimer = 0.10;
      else p.coyoteTimer = Math.max(0, p.coyoteTimer - dt);

      const jumpEdge = p.connected && inp.jEdge > p.lastJumpEdge;
      if (jumpEdge) {
        p.lastJumpEdge = inp.jEdge;
        p.jumpBufferTimer = 0.12;
      } else {
        p.jumpBufferTimer = Math.max(0, p.jumpBufferTimer - dt);
      }

      const jumpPressed = p.jumpBufferTimer > 0 && (p.move.grounded || p.coyoteTimer > 0);
      if (jumpPressed) {
        p.move.grounded = true; // allow coyote jump cleanly in shared step
        p.jumpBufferTimer = 0;
        p.coyoteTimer = 0;
      }

      const fireHeld = p.connected && (inp.flags & INPUT_FIRE) !== 0;

      // Step authoritative physics (firing cancels sprint cleanly so gun & speed match!)
      stepPlayerMovement(
        this.compiledMap,
        p.move,
        {
          mx: inp.mx,
          mz: inp.mz,
          yaw: p.yaw,
          jumpPressed,
          sprintHeld: (inp.flags & INPUT_SPRINT) !== 0,
          crouchHeld: (inp.flags & INPUT_CROUCH) !== 0,
          adsHeld: (inp.flags & INPUT_ADS) !== 0,
          fireHeld: fireHeld || p.firingFlashTimer > 0,
          reloading: p.reloadTimer > 0,
          speedMult: activeWep.moveSpeedMult,
        },
        dt
      );

      // Fire edge / auto-fire check
      const fireEdge = p.connected && inp.fEdge > p.lastFireEdge;
      // A fresh press held through the draw can fire once when ready.
      if (fireEdge && (p.swapTimer <= 0 || !fireHeld)) p.lastFireEdge = inp.fEdge;

      const wantsFire = fireEdge || (activeWep.automatic && fireHeld);
      if (wantsFire && p.connected && p.swapTimer <= 0 && p.fireCooldown <= 0 && p.reloadTimer <= 0) {
        if (p.ammo[p.activeSlot] > 0) {
          shooters.push(p);
        } else {
          // Auto-start reload when pulling trigger on empty mag
          p.reloadTimer = activeWep.reloadSec;
          p.reloadDuration = activeWep.reloadSec;
        }
      }
    }

    // 1b. Gentle player-vs-player horizontal separation (rounded separation + smooth slide!)
    const aliveList = Array.from(this.players.values()).filter((p) => p.alive);
    const minSep = 0.72;
    for (let i = 0; i < aliveList.length; i++) {
      for (let j = i + 1; j < aliveList.length; j++) {
        const a = aliveList[i];
        const b = aliveList[j];
        if (Math.abs(a.move.y - b.move.y) > 1.35) continue;
        const dx = b.move.x - a.move.x;
        const dz = b.move.z - a.move.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 0.001 && dist < minSep) {
          const push = (minSep - dist) * 0.35;
          const nx = dx / dist;
          const nz = dz / dist;
          a.move.x -= nx * push;
          a.move.z -= nz * push;
          b.move.x += nx * push;
          b.move.z += nz * push;
          depenetrateHorizontal(this.compiledMap, a.move, a.move.crouching ? PLAYER_CROUCH_HEIGHT : PLAYER_HEIGHT);
          depenetrateHorizontal(this.compiledMap, b.move, b.move.crouching ? PLAYER_CROUCH_HEIGHT : PLAYER_HEIGHT);
        }
      }
    }

    // 2. Record current hitbox snapshot into lag-comp ring buffer
    this.recordHitboxSnapshot();

    // 3. Resolve all shots in this tick deterministically (simultaneous hits stay fair!)
    const pendingDamage: Array<{
      attacker: ServerPlayer;
      target: ServerPlayer;
      dmg: number;
      isHeadshot: boolean;
      weaponId: WeaponId;
    }> = [];

    // Drop spawn protection symmetrically for EVERY shooter firing on this tick BEFORE raycasting
    // so lower player IDs never get a tick-order shield advantage during simultaneous duels.
    for (const shooter of shooters) {
      shooter.spawnProtectTimer = 0;
    }

    for (const shooter of shooters) {
      this.resolveShot(shooter, pendingDamage);
    }

    // Practice targets take hits indefinitely. There are no eliminations,
    // clock, win conditions or remote clients to wait for.
    if (this.practice) {
      if (this.tickShotEvents.length) this.broadcast({ v: PROTOCOL_VERSION, t: 'shots', ev: this.tickShotEvents });
      this.broadcastSnapshots();
      return;
    }

    // 4. Apply accumulated damage and resolve simultaneous kills
    const killedThisTick: Array<{ killer: ServerPlayer; victim: ServerPlayer; weaponId: WeaponId; hs: boolean; tk: boolean }> = [];
    for (const hit of pendingDamage) {
      const { attacker, target, dmg, isHeadshot, weaponId } = hit;
      if (!target.alive) continue;
      if (target.spawnProtectTimer > 0) continue;

      const isTeamkill = this.gameMode !== 'ffa' && attacker.team === target.team;
      target.hp -= dmg;
      if (!isTeamkill) {
        attacker.damage += dmg;
      }

      const killed = target.hp <= 0;
      if (killed) {
        target.hp = 0;
        target.alive = false;
        target.respawnTimer = RESPAWN_DELAY_SEC;
        target.deaths++;
        target.reloadTimer = 0;
        target.nextRandomPrimary = this.isRandomWeaponsActive()
          ? this.pickRandomPrimary(target.primary)
          : null;
        this.freezeInput(target);
        // Never award kills or team points for hurting/killing teammates!
        if (!isTeamkill) {
          attacker.kills++;
          if (this.gameMode !== 'ffa') {
            this.scores[attacker.team]++;
          }
        }
        killedThisTick.push({ killer: attacker, victim: target, weaponId, hs: isHeadshot, tk: isTeamkill });
      }

      this.sendToPlayer(attacker, {
        v: PROTOCOL_VERSION,
        t: 'hit_confirm',
        tid: target.id,
        dmg,
        hs: isHeadshot,
        kill: killed,
      });

      this.sendToPlayer(target, {
        v: PROTOCOL_VERSION,
        t: 'took_damage',
        dmg,
        fx: qPos(attacker.move.x),
        fz: qPos(attacker.move.z),
        aid: attacker.id,
        hs: isHeadshot,
      });
    }

    for (const k of killedThisTick) {
      this.broadcast({
        v: PROTOCOL_VERSION,
        t: 'kill_feed',
        aid: k.killer.id,
        aName: k.killer.name,
        aTeam: k.killer.team,
        vid: k.victim.id,
        vName: k.victim.name,
        vTeam: k.victim.team,
        w: k.weaponId,
        hs: k.hs,
        tk: k.tk || undefined,
      });
    }

    // Broadcast shot tracer visual events immediately
    if (this.tickShotEvents.length > 0) {
      this.broadcast({ v: PROTOCOL_VERSION, t: 'shots', ev: this.tickShotEvents });
    }

    // 5. Evaluate match clock & win conditions at END of tick (handles simultaneous final hits!)
    const targetScore = this.getTargetScore();
    if (this.gameMode === 'ffa') {
      const ranked = Array.from(this.players.values()).sort(
        (a, b) => b.kills - a.kills || a.deaths - b.deaths || b.damage - a.damage
      );
      const top = ranked[0];
      const second = ranked[1];
      this.scores = [top?.kills ?? 0, second?.kills ?? 0];
      const tiedForFirst = Boolean(top && second && top.kills === second.kills);

      if (this.phase === 'playing') {
        this.timeLeftSec = Math.max(0, this.timeLeftSec - dt);
        if (top && top.kills >= targetScore) {
          if (!tiedForFirst) {
            this.finishMatch(top.team, 'score', top.id, top.name);
          } else {
            this.phase = 'sudden_death';
            this.suddenDeathLeftSec = SUDDEN_DEATH_SEC;
            this.notice = 'Tie for 1st! Sudden Death — next kill to break the tie wins!';
            this.broadcastPhase();
            this.broadcastRoomState();
          }
        } else if (this.timeLeftSec <= 0) {
          if (top && !tiedForFirst) {
            this.finishMatch(top.team, 'time', top.id, top.name);
          } else {
            this.phase = 'sudden_death';
            this.suddenDeathLeftSec = SUDDEN_DEATH_SEC;
            this.notice = 'Regulation tied! Sudden Death (60s) — next kill to break the tie wins!';
            this.broadcastPhase();
            this.broadcastRoomState();
          }
        }
      } else if (this.phase === 'sudden_death') {
        this.suddenDeathLeftSec = Math.max(0, this.suddenDeathLeftSec - dt);
        if (top && !tiedForFirst) {
          this.finishMatch(top.team, 'sudden_death', top.id, top.name);
        } else if (this.suddenDeathLeftSec <= 0) {
          this.finishMatch('draw', 'draw');
        }
      }
    } else if (this.phase === 'playing') {
      this.timeLeftSec = Math.max(0, this.timeLeftSec - dt);
      const t0Hit = this.scores[0] >= targetScore;
      const t1Hit = this.scores[1] >= targetScore;

      if (t0Hit || t1Hit) {
        if (this.scores[0] > this.scores[1]) {
          this.finishMatch(0, 'score');
        } else if (this.scores[1] > this.scores[0]) {
          this.finishMatch(1, 'score');
        } else {
          // Simultaneous final kill hit tying at target score -> Sudden Death!
          this.phase = 'sudden_death';
          this.suddenDeathLeftSec = SUDDEN_DEATH_SEC;
          this.notice = 'Tie score! Sudden Death — next elimination wins!';
          this.broadcastPhase();
          this.broadcastRoomState();
        }
      } else if (this.timeLeftSec <= 0) {
        if (this.scores[0] > this.scores[1]) {
          this.finishMatch(0, 'time');
        } else if (this.scores[1] > this.scores[0]) {
          this.finishMatch(1, 'time');
        } else {
          this.phase = 'sudden_death';
          this.suddenDeathLeftSec = SUDDEN_DEATH_SEC;
          this.notice = 'Regulation tied! Sudden Death (60s) — next elimination wins!';
          this.broadcastPhase();
          this.broadcastRoomState();
        }
      }
    } else if (this.phase === 'sudden_death') {
      this.suddenDeathLeftSec = Math.max(0, this.suddenDeathLeftSec - dt);
      if (this.scores[0] !== this.scores[1]) {
        const winner: TeamId = this.scores[0] > this.scores[1] ? 0 : 1;
        this.finishMatch(winner, 'sudden_death');
      } else if (this.suddenDeathLeftSec <= 0) {
        // Only draw if Sudden Death runs out still tied (ignore teamkills & let same-tick trades play on!)
        this.finishMatch('draw', 'draw');
      }
    }

    // 6. Broadcast compact 15 Hz snapshots
    if (this.tickCount % SNAPSHOT_EVERY_TICKS === 0) {
      this.broadcastSnapshots();
    }

    this.recordTickDuration(startHr);
  }

  private recordTickDuration(startHr: number): void {
    this.telemetry.ticksRun++;
    this.telemetry.totalTickMs += performance.now() - startHr;
  }

  private recordHitboxSnapshot(): void {
    const entries = new Map<number, HitboxSnapshotEntry>();
    for (const p of this.players.values()) {
      entries.set(p.id, {
        x: p.move.x,
        y: p.move.y,
        z: p.move.z,
        yaw: p.yaw,
        crouching: p.move.crouching,
        alive: p.alive,
        spawnTick: p.lastSpawnTick,
      });
    }
    this.hitboxHistory.push({ tick: this.tickCount, entries });
    if (this.hitboxHistory.length > HISTORY_TICKS) {
      this.hitboxHistory.shift();
    }
  }

  private sampleRewoundPose(candidate: ServerPlayer, requestedTick: number, out: RewoundPose): void {
    if (this.hitboxHistory.length === 0) {
      out.x = candidate.move.x;
      out.y = candidate.move.y;
      out.z = candidate.move.z;
      out.yaw = candidate.yaw;
      out.crouching = candidate.move.crouching;
      return;
    }

    const maxRewindTicks = (LAG_COMP_MAX_MS / 1000) * SERVER_TICK_RATE;
    const minAllowedTick = this.tickCount - maxRewindTicks;
    const targetTick = Math.max(minAllowedTick, Math.min(this.tickCount, requestedTick > 0 ? requestedTick : this.tickCount));

    let s0 = this.hitboxHistory[0];
    let s1 = this.hitboxHistory[this.hitboxHistory.length - 1];
    if (targetTick >= s1.tick) {
      s0 = s1;
    } else if (targetTick <= s0.tick) {
      s1 = s0;
    } else {
      for (let i = 0; i < this.hitboxHistory.length - 1; i++) {
        if (this.hitboxHistory[i].tick <= targetTick && this.hitboxHistory[i + 1].tick >= targetTick) {
          s0 = this.hitboxHistory[i];
          s1 = this.hitboxHistory[i + 1];
          break;
        }
      }
    }

    const h0 = s0.entries.get(candidate.id);
    const h1 = s1.entries.get(candidate.id);
    // Respect respawn boundaries: only rewind within the target's current life
    const ok0 = Boolean(h0 && h0.alive && h0.spawnTick === candidate.lastSpawnTick);
    const ok1 = Boolean(h1 && h1.alive && h1.spawnTick === candidate.lastSpawnTick);

    if (ok0 && ok1 && h0 && h1) {
      const span = s1.tick - s0.tick;
      const alpha = span > 0 ? Math.max(0, Math.min(1, (targetTick - s0.tick) / span)) : 1;
      out.x = h0.x + (h1.x - h0.x) * alpha;
      out.y = h0.y + (h1.y - h0.y) * alpha;
      out.z = h0.z + (h1.z - h0.z) * alpha;
      let dyaw = h1.yaw - h0.yaw;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      out.yaw = h0.yaw + dyaw * alpha;
      out.crouching = alpha < 0.5 ? h0.crouching : h1.crouching;
    } else if (ok1 && h1) {
      out.x = h1.x;
      out.y = h1.y;
      out.z = h1.z;
      out.yaw = h1.yaw;
      out.crouching = h1.crouching;
    } else if (ok0 && h0) {
      out.x = h0.x;
      out.y = h0.y;
      out.z = h0.z;
      out.yaw = h0.yaw;
      out.crouching = h0.crouching;
    } else {
      out.x = candidate.move.x;
      out.y = candidate.move.y;
      out.z = candidate.move.z;
      out.yaw = candidate.yaw;
      out.crouching = candidate.move.crouching;
    }
  }

  private resolveShot(
    shooter: ServerPlayer,
    pendingDamage: Array<{
      attacker: ServerPlayer;
      target: ServerPlayer;
      dmg: number;
      isHeadshot: boolean;
      weaponId: WeaponId;
    }>
  ): void {
    const weaponId = this.getActiveWeaponId(shooter);
    const wep = WEAPONS[weaponId];

    // Firing immediately ends spawn protection!
    shooter.spawnProtectTimer = 0;
    if (!this.practice?.endless) shooter.ammo[shooter.activeSlot] = Math.max(0, shooter.ammo[shooter.activeSlot] - 1);
    shooter.fireCooldown += wep.fireIntervalSec;
    shooter.firingFlashTimer = 0.09;
    shooter.shotSeq++;

    const ads = (shooter.input.flags & INPUT_ADS) !== 0;
    const moving = Math.hypot(shooter.move.vx, shooter.move.vz) > 0.8;
    const spread = (ads ? wep.adsSpreadRad : wep.hipSpreadRad) + (moving ? wep.moveSpreadAddRad : 0);

    const ox = shooter.move.x;
    const oy = shooter.move.y + getEyeHeight(shooter.move.crouching);
    const oz = shooter.move.z;

    const ends: number[] = [];
    const hitTypes: number[] = [];
    const candidates: Array<{ player: ServerPlayer; pose: RewoundPose }> = [];
    for (const candidate of this.players.values()) {
      if (candidate.id === shooter.id) continue;
      if (this.gameMode !== 'ffa' && !this.friendlyFire && candidate.team === shooter.team) continue; // Respect FFA / friendly fire toggle
      if (!candidate.alive) continue;
      const pose: RewoundPose = { x: 0, y: 0, z: 0, yaw: 0, crouching: false };
      this.sampleRewoundPose(candidate, shooter.input.rTick, pose);
      candidates.push({ player: candidate, pose });
    }

    const hitOut: PlayerHitResult = { dist: Infinity, zone: 'torso' };
    let practiceDamage = 0;
    let practiceHeadshot = false;
    let anyPelletHit = false;
    const perTarget = new Map<number, { target: ServerPlayer; dmg: number; hs: boolean }>();

    for (let i = 0; i < wep.pellets; i++) {
      shooter.shots++;
      const seed = (this.tickCount * 73856093) ^ (shooter.id * 19349663) ^ (shooter.shotSeq * 83492791);
      const [dx, dy, dz] = applySpread(shooter.yaw, shooter.pitch, spread, seed, i, wep.pellets);

      // First find closest world cover block/ramp hit (cover always wins!)
      const worldDist = raycastWorld(this.compiledMap, ox, oy, oz, dx, dy, dz, wep.maxRange);
      let bestDist = worldDist;
      let hitTarget: ServerPlayer | null = null;
      let hitZone: PlayerHitResult['zone'] = 'torso';

      for (let cIdx = 0; cIdx < candidates.length; cIdx++) {
        const entry = candidates[cIdx];
        const tp = entry.pose;
        if (
          raycastPlayerHitbox(
            ox,
            oy,
            oz,
            dx,
            dy,
            dz,
            bestDist,
            tp.x,
            tp.y,
            tp.z,
            tp.yaw,
            tp.crouching,
            hitOut
          ) &&
          hitOut.dist < bestDist
        ) {
          bestDist = hitOut.dist;
          hitTarget = entry.player;
          hitZone = hitOut.zone;
        }
      }

      // Practice uses the same pellet spread, cover trace, standing hitboxes
      // and damage falloff as live combat. Only the closest plate can score.
      if (this.practice) {
        let plate;
        for (const target of this.practice.targets) {
          if (raycastPlayerHitbox(ox, oy, oz, dx, dy, dz, bestDist,
              target.x, 0, target.z, 0, false, hitOut) && hitOut.dist < bestDist) {
            plate = target;
            bestDist = hitOut.dist;
            hitZone = hitOut.zone;
          }
        }
        if (plate) {
          plate.lastHitTick = this.tickCount;
          const head = hitZone === 'head';
          const damage = computeWeaponDamage(wep, bestDist, hitZone);
          shooter.hits++;
          if (head) shooter.headshots++;
          shooter.damage += damage;
          practiceDamage += damage;
          practiceHeadshot ||= head;
          hitTypes.push(head ? 3 : 2);
          ends.push(qPos(ox + dx * bestDist), qPos(oy + dy * bestDist), qPos(oz + dz * bestDist));
          continue;
        }
      }

      ends.push(
        qPos(ox + dx * bestDist),
        qPos(oy + dy * bestDist),
        qPos(oz + dz * bestDist)
      );

      if (hitTarget) {
        if (hitTarget.spawnProtectTimer > 0) {
          hitTypes.push(4);
          // Shield stops the tracer visually, but blocked shots deal 0 damage and do NOT inflate accuracy/hits or emit fake hitmarkers.
          continue;
        }
        hitTypes.push(hitZone === 'head' ? 3 : 2);
        const hitHead = hitZone === 'head';
        const isFriendly = this.gameMode !== 'ffa' && hitTarget.team === shooter.team;
        if (!isFriendly) {
          anyPelletHit = true;
          shooter.hits++;
          if (hitHead) shooter.headshots++;
        } else {
          anyPelletHit = true;
        }
        const dmg = computeWeaponDamage(wep, bestDist, hitZone);
        const prev = perTarget.get(hitTarget.id);
        if (prev) {
          prev.dmg += dmg;
          prev.hs = prev.hs || hitHead;
        } else {
          perTarget.set(hitTarget.id, { target: hitTarget, dmg, hs: hitHead });
        }
      } else {
        hitTypes.push(worldDist < wep.maxRange - 0.02 ? 1 : 0);
      }
    }

    if (practiceDamage) {
      this.sendToPlayer(shooter, {
        v: PROTOCOL_VERSION, t: 'hit_confirm', tid: -1, dmg: practiceDamage, hs: practiceHeadshot, kill: false,
      });
    }
    if (anyPelletHit) {
      for (const entry of perTarget.values()) {
        pendingDamage.push({
          attacker: shooter,
          target: entry.target,
          dmg: entry.dmg,
          isHeadshot: entry.hs,
          weaponId,
        });
      }
    }

    this.tickShotEvents.push({
      sid: shooter.id,
      w: WEAPON_INDEX[weaponId],
      ammo: shooter.ammo[shooter.activeSlot],
      ox: qPos(ox),
      oy: qPos(oy - 0.14),
      oz: qPos(oz),
      ends,
      ht: hitTypes,
    });
  }

  private finishForfeit(cause: ForfeitCause): void {
    const survivor = this.gameMode === 'ffa'
      ? Array.from(this.players.values()).find((p) => p.connected)
      : undefined;
    const winner = this.gameMode === 'ffa'
      ? survivor?.team ?? 'draw'
      : this.countConnectedOnTeam(0) > 0 ? 0 : 1;
    this.finishMatch(winner, 'forfeit', survivor?.id, survivor?.name, cause);
  }

  private finishMatch(
    winner: TeamId | 'draw',
    reason: MatchResultPayload['reason'],
    winnerPlayerId?: number,
    winnerName?: string,
    forfeitCause?: ForfeitCause
  ): void {
    if (this.lastResult) return;
    this.markActivity();
    this.phase = 'ended';
    this.pauseReason = undefined;
    this.pauseLeftSec = 0;

    const rows: PlayerResultRow[] = [];
    for (const p of this.players.values()) {
      rows.push({
        id: p.id,
        name: p.name,
        team: p.team,
        kills: p.kills,
        deaths: p.deaths,
        shots: p.shots,
        hits: p.hits,
        headshots: p.headshots,
        damage: Math.round(p.damage),
        accuracy: p.shots > 0 ? Math.round((p.hits / p.shots) * 100) : 0,
        primary: p.primary,
      });
    }
    rows.sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || b.damage - a.damage);

    const payload: MatchResultPayload = {
      matchId: this.matchId,
      mode: this.gameMode,
      mapId: this.mapId,
      teamSize: this.teamSize,
      winner,
      winnerPlayerId,
      winnerName,
      reason,
      forfeitCause,
      scores: [this.scores[0], this.scores[1]],
      durationSec: Math.round(MATCH_DURATION_SEC - this.timeLeftSec),
      rows,
    };

    this.lastResult = payload;
    this.broadcastSnapshots();
    this.broadcast({ v: PROTOCOL_VERSION, t: 'match_result', result: payload });
    this.broadcastRoomState();
  }

  private buildPlayerTuples(recipientId: number): PlayerSnapshotTuple[] {
    const tuples: PlayerSnapshotTuple[] = [];
    for (const p of this.players.values()) {
      let flags = 0;
      if (p.alive) flags |= PF_ALIVE;
      if (p.move.crouching) flags |= PF_CROUCH;
      if (p.move.sprinting) flags |= PF_SPRINT;
      if ((p.input.flags & INPUT_ADS) !== 0 && p.connected) flags |= PF_ADS;
      if (p.spawnProtectTimer > 0) flags |= PF_PROTECTED;
      if (p.reloadTimer > 0) flags |= PF_RELOADING;
      if (p.move.grounded) flags |= PF_GROUNDED;
      if (!p.connected) flags |= PF_DISCONNECTED;
      if (p.firingFlashTimer > 0) flags |= PF_FIRING;

      const wepId = this.getActiveWeaponId(p);
      const wep = WEAPONS[wepId];
      const reloadPct =
        p.reloadTimer > 0 && p.reloadDuration > 0
          ? Math.min(100, Math.round((1 - p.reloadTimer / p.reloadDuration) * 100))
          : 0;

      const tuple: PlayerSnapshotTuple = [
        p.id,
        qPos(p.move.x),
        qPos(p.move.y),
        qPos(p.move.z),
        qAng(p.yaw),
        qAng(p.pitch),
        p.hp,
        flags,
        WEAPON_INDEX[wepId],
        p.ammo[p.activeSlot],
        wep.magSize,
        p.alive ? 0 : Math.max(0, Math.round(p.respawnTimer * 10)),
        p.kills,
        p.deaths,
        Math.round(p.ping),
        p.id === recipientId ? p.lastSeq : 0,
        WEAPON_INDEX[p.primary],
        reloadPct,
        qPos(p.move.vy),
      ];
      if (p.id === recipientId) {
        const nextIdx =
          !p.alive && p.nextRandomPrimary && this.isRandomWeaponsActive()
            ? WEAPON_INDEX[p.nextRandomPrimary]
            : -1;
        tuple.push(nextIdx, qPos(p.move.vx), qPos(p.move.vz));
      }
      tuples.push(tuple);
    }
    return tuples;
  }

  private sendSnapshotToPlayer(p: ServerPlayer, force = false): void {
    if (!p.connected || !p.ws || p.ws.readyState !== 1) return;
    if (!force && p.ws.bufferedAmount > MAX_BUFFERED_AMOUNT_BYTES) {
      // Skip stale snapshot for slow socket; mark resync once buffer clears
      p.needsResync = true;
      this.telemetry.snapshotsSkipped++;
      return;
    }
    p.needsResync = false;
    const msg: ServerMessage = {
      v: PROTOCOL_VERSION,
      t: 'snapshot',
      tick: this.tickCount,
      st: Date.now() % 100000000,
      ph: this.phase,
      sc: [this.scores[0], this.scores[1]],
      tl: Math.ceil(this.timeLeftSec),
      sd: Math.ceil(this.suddenDeathLeftSec),
      pl: this.phase === 'paused' ? Math.ceil(this.pauseLeftSec) : undefined,
      p: this.buildPlayerTuples(p.id),
    };
    const json = JSON.stringify(msg);
    if (this.sendRaw(p.ws, json)) {
      this.telemetry.snapshotsSent++;
    }
  }

  broadcastSnapshots(): void {
    for (const p of this.players.values()) {
      this.sendSnapshotToPlayer(p);
    }
  }

  private markActivity(): void {
    this.lastActivityAt = Date.now();
    this.idleWarningSent = false;
  }

  checkIdleWarning(now: number): void {
    if (this.idleWarningSent || (this.phase !== 'lobby' && this.phase !== 'ended')) return;
    const remaining = LOBBY_IDLE_TIMEOUT_SEC * 1000 - (now - this.lastActivityAt);
    if (remaining > 0 && remaining <= 60_000) {
      this.idleWarningSent = true;
      this.broadcast({
        v: PROTOCOL_VERSION, t: 'error', code: 'ROOM_IDLE_WARNING',
        message: this.phase === 'ended'
          ? 'Room closing in one minute. Choose Rematch to keep playing.'
          : 'Room closing in one minute. Change your ready status to keep it open.',
      });
    }
  }

  expire(): void {
    // A transport may still reference this room until its next leave or join.
    // Invalidate it before notifying the synchronous Android host.
    const players = Array.from(this.players.values());
    this.players.clear();
    this.tokenToPlayerId.clear();
    for (const p of players) {
      this.sendToPlayer(p, { v: PROTOCOL_VERSION, t: 'error', code: 'ROOM_EXPIRED', message: 'Room closed after inactivity.' });
    }
  }

  shouldCleanup(now: number): boolean {
    if (this.readyToCleanup && this.players.size === 0) {
      return true;
    }
    if (this.emptySince && now - this.emptySince >= EMPTY_ROOM_CLEANUP_SEC * 1000) {
      return true;
    }
    if (this.players.size === 0 && now - this.createdAt >= EMPTY_ROOM_CLEANUP_SEC * 1000) {
      return true;
    }
    if ((this.phase === 'lobby' || this.phase === 'ended') && now - this.lastActivityAt >= LOBBY_IDLE_TIMEOUT_SEC * 1000) {
      return true;
    }
    return false;
  }
}

export class RoomManager {
  readonly rooms = new Map<string, GameRoom>();
  readonly mode: ServerMode;
  readonly maxRooms: number;
  readonly telemetry: RoomTelemetry = {
    ticksRun: 0,
    totalTickMs: 0,
    outboundBytes: 0,
    snapshotsSent: 0,
    snapshotsSkipped: 0,
    disconnects: 0,
  };

  constructor(mode: ServerMode, maxRooms: number) {
    this.mode = mode;
    this.maxRooms = maxRooms;
  }

  createRoom(
    ws: SocketSender,
    name: string,
    mapId: MapId,
    teamSize: TeamSize,
    primary: PrimaryWeaponId,
    friendlyFire = false,
    gameMode: GameMode = 'tdm',
    ffaRandomWeapons = false
  ): { ok: true; room: GameRoom; player: ServerPlayer } | { ok: false; code: string; message: string } {
    if (this.rooms.size >= this.maxRooms) {
      return {
        ok: false,
        code: 'SERVER_BUSY',
        message:
          this.mode === 'online'
            ? 'This free online server is currently hosting its active room. Try again after the current room finishes, or host locally over LAN.'
            : `Maximum active rooms (${this.maxRooms}) reached on this server.`,
      };
    }
    const existing = new Set(this.rooms.keys());
    const code = generateRoomCode(existing);
    const room = new GameRoom(code, this.mode, mapId, teamSize, this.telemetry, friendlyFire, gameMode, ffaRandomWeapons);
    this.rooms.set(code, room);
    const res = room.addPlayer(ws, name, primary);
    if (!res.ok) {
      this.rooms.delete(code);
      return res;
    }
    return { ok: true, room, player: res.player };
  }

  joinRoom(
    ws: SocketSender,
    code: string,
    name: string,
    primary: PrimaryWeaponId
  ): { ok: true; room: GameRoom; player: ServerPlayer } | { ok: false; code: string; message: string } {
    const room = this.rooms.get(code);
    if (!room) {
      return {
        ok: false,
        code: 'ROOM_NOT_FOUND',
        message: `Room "${code}" was not found on this server. Make sure you opened the correct ${this.mode === 'lan' ? 'LAN' : 'Online'} link.`,
      };
    }
    const res = room.addPlayer(ws, name, primary);
    if (!res.ok) return res;
    return { ok: true, room, player: res.player };
  }

  reconnect(
    ws: SocketSender,
    code: string,
    token: string
  ): { ok: true; room: GameRoom; player: ServerPlayer } | { ok: false; code: string; message: string } {
    const room = this.rooms.get(code);
    if (!room) {
      return {
        ok: false,
        code: 'ROOM_EXPIRED',
        message: 'Room expired or server restarted. Create a new room or join an active room.',
      };
    }
    const res = room.reconnectPlayer(ws, token);
    if (!res.ok) return res;
    return { ok: true, room, player: res.player };
  }

  pruneRoomIfReady(code: string, now = Date.now()): void {
    const room = this.rooms.get(code);
    if (room && room.shouldCleanup(now)) {
      this.rooms.delete(code);
      room.expire();
    }
  }

  tickAll(): void {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      room.tick(SERVER_DT);
      room.checkIdleWarning(now);
      this.pruneRoomIfReady(code, now);
    }
  }

  getActivePlayerCount(): number {
    let total = 0;
    for (const r of this.rooms.values()) {
      for (const p of r.players.values()) {
        if (p.connected && !p.bot) total++;
      }
    }
    return total;
  }
}
