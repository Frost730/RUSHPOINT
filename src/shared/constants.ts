export const PROTOCOL_VERSION = 1;

export const SERVER_TICK_RATE = 30;
export const SERVER_DT = 1 / SERVER_TICK_RATE;
export const SNAPSHOT_RATE = 15;
export const SNAPSHOT_EVERY_TICKS = SERVER_TICK_RATE / SNAPSHOT_RATE; // 2 ticks

export const LAG_COMP_MAX_MS = 150;
export const HISTORY_TICKS = 10; // ~333 ms ring buffer for smooth sub-tick rewind interpolation

export const MATCH_DURATION_SEC = 360; // 6 minutes
export const SUDDEN_DEATH_SEC = 60;
export const COUNTDOWN_SEC = 3;
export const RESPAWN_DELAY_SEC = 3.0;
export const SPAWN_PROTECT_SEC = 1.5;
export const RECONNECT_GRACE_SEC = 30;
export const MAP_LOAD_TIMEOUT_SEC = 15;
export const EMPTY_ROOM_CLEANUP_SEC = 30;
export const LOBBY_IDLE_TIMEOUT_SEC = 900; // 15 minutes

export const MAX_HP = 100;
export const MAX_PLAYERS_PER_ROOM = 8;
export const FFA_MIN_PLAYERS = 2;
export const FFA_MAX_PLAYERS = 8;
export const FFA_TARGET_SCORE = 20;
export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const TARGET_SCORES: Record<1 | 2 | 3 | 4, number> = {
  1: 10,
  2: 20,
  3: 30,
  4: 40,
};

// Player physics dimensions (meters) — rounded cylinder collider glides smoothly through tight spaces
export const PLAYER_RADIUS = 0.38;
export const PLAYER_HEIGHT = 1.78;
export const PLAYER_CROUCH_HEIGHT = 1.28;
export const EYE_HEIGHT = 1.58;
export const CROUCH_EYE_HEIGHT = 1.04;

// Multi-zone hitbox dimensions (meters) matched to RemotePlayerModel silhouette
export const BODY_HALF_W = 0.30;
export const HEAD_HALF_W = 0.195;
export const HEAD_HEIGHT = 0.39;
export const HEAD_RADIUS = 0.195;
export const HEAD_RADIUS_CROUCH = 0.185;
export const HEAD_CENTER_Y = 1.64;
export const HEAD_CENTER_Z = -0.01;
export const HEAD_CENTER_Y_CROUCH = 1.10;
export const HEAD_CENTER_Z_CROUCH = -0.15;
export const TORSO_MIN_Y = 0.80;
export const TORSO_MAX_Y = 1.47;
export const TORSO_HALF_W = 0.30;
export const TORSO_HALF_D = 0.19;
export const TORSO_OFFSET_Z = -0.01;
export const TORSO_MIN_Y_CROUCH = 0.44;
export const TORSO_MAX_Y_CROUCH = 0.96;
export const TORSO_HALF_W_CROUCH = 0.29;
export const TORSO_HALF_D_CROUCH = 0.20;
export const TORSO_OFFSET_Z_CROUCH = -0.07;
export const LEGS_RADIUS = 0.25;
export const LEGS_RADIUS_CROUCH = 0.27;
export const LEG_DAMAGE_MULT = 0.78;

// Movement tuning (m/s, m/s^2)
export const WALK_SPEED = 6.2;
export const SPRINT_SPEED = 8.6;
export const CROUCH_SPEED = 3.4;
export const ADS_SPEED_MULT = 0.68;
export const RELOAD_SPEED_MULT = 0.76;
export const GROUND_ACCEL = 42.0;
export const AIR_ACCEL = 11.0;
export const GROUND_FRICTION = 30.0;
export const GRAVITY = 22.0;
export const JUMP_SPEED = 7.7;
export const STEP_HEIGHT = 0.45;
export const MAX_PITCH = 1.48; // ~85 deg

// Input button bitmask
export const INPUT_JUMP = 1 << 0;
export const INPUT_SPRINT = 1 << 1;
export const INPUT_CROUCH = 1 << 2;
export const INPUT_FIRE = 1 << 3;
export const INPUT_ADS = 1 << 4;
export const INPUT_RELOAD = 1 << 5;

// Player snapshot state flags bitmask
export const PF_ALIVE = 1 << 0;
export const PF_CROUCH = 1 << 1;
export const PF_SPRINT = 1 << 2;
export const PF_ADS = 1 << 3;
export const PF_PROTECTED = 1 << 4;
export const PF_RELOADING = 1 << 5;
export const PF_GROUNDED = 1 << 6;
export const PF_DISCONNECTED = 1 << 7;
export const PF_FIRING = 1 << 8;

// Network limits
export const MAX_CLIENT_MSG_BYTES = 2048;
export const MAX_BUFFERED_AMOUNT_BYTES = 32 * 1024;
export const MAX_INPUT_PACKETS_PER_SEC = 100;
export const MAX_ACTION_PACKETS_PER_SEC = 20;
export const PING_INTERVAL_MS = 2000;
export const ACTIVE_PING_INTERVAL_MS = 500;

export const TEAM_NAMES: Record<0 | 1, string> = {
  0: 'Cyan',
  1: 'Amber',
};

export const TEAM_COLORS: Record<0 | 1, string> = {
  0: '#22B8CF',
  1: '#F59F00',
};

export interface PlayerColorEntry {
  name: string;
  hex: string;
  suitHex: string;
}

export const FFA_COLORS: readonly PlayerColorEntry[] = [
  { name: 'Cyan', hex: '#1ECBE1', suitHex: '#14667A' },
  { name: 'Amber', hex: '#F59F00', suitHex: '#8C5C0E' },
  { name: 'Crimson', hex: '#EE4242', suitHex: '#8A2424' },
  { name: 'Lime', hex: '#40C057', suitHex: '#246E35' },
  { name: 'Violet', hex: '#9B5DE5', suitHex: '#532D82' },
  { name: 'Magenta', hex: '#F15BB5', suitHex: '#8C3066' },
  { name: 'Cobalt', hex: '#4361EE', suitHex: '#233487' },
  { name: 'Chartreuse', hex: '#B5E42C', suitHex: '#617B16' },
];

export function getPlayerAccentColor(mode: 'tdm' | 'ffa', team: 0 | 1, colorIndex = 0): string {
  if (mode === 'ffa') {
    return FFA_COLORS[((colorIndex % FFA_COLORS.length) + FFA_COLORS.length) % FFA_COLORS.length].hex;
  }
  return TEAM_COLORS[team];
}

export function getPlayerSuitColor(mode: 'tdm' | 'ffa', team: 0 | 1, colorIndex = 0): string {
  if (mode === 'ffa') {
    return FFA_COLORS[((colorIndex % FFA_COLORS.length) + FFA_COLORS.length) % FFA_COLORS.length].suitHex;
  }
  return team === 0 ? '#2C6A91' : '#946224';
}

// Quantization helpers (1cm positions, 0.001 rad angles)
export function qPos(v: number): number {
  return Math.round(v * 100);
}
export function uqPos(v: number): number {
  return v / 100;
}
export function qAng(rad: number): number {
  return Math.round(rad * 1000);
}
export function uqAng(v: number): number {
  return v / 1000;
}
export function wrapAngle(rad: number): number {
  let a = rad % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}
