import {
  PROTOCOL_VERSION,
  FFA_MAX_PLAYERS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  MAX_PITCH,
} from './constants.js';
import type {
  ClientMessage,
  GameMode,
  MapId,
  PrimaryWeaponId,
  TeamId,
  TeamSize,
} from './types.js';

export const VALID_GAME_MODES: readonly GameMode[] = ['tdm', 'ffa'];

export const VALID_MAPS: readonly MapId[] = [
  'net-yard',
  'monsoon-market',
  'relay-ridge',
  'saltport-yard',
  'saffron-kasbah',
  'drydock-six',
];
export const VALID_TEAM_SIZES: readonly TeamSize[] = [1, 2, 3, 4];
export const VALID_PRIMARIES: readonly PrimaryWeaponId[] = ['carbine', 'smg', 'shotgun', 'sniper'];

export function isValidGameMode(v: unknown): v is GameMode {
  return typeof v === 'string' && (VALID_GAME_MODES as readonly string[]).includes(v);
}

export function isValidMapId(v: unknown): v is MapId {
  return typeof v === 'string' && (VALID_MAPS as readonly string[]).includes(v);
}

export function isValidTeamSize(v: unknown): v is TeamSize {
  return typeof v === 'number' && Number.isInteger(v) && (v === 1 || v === 2 || v === 3 || v === 4);
}

export function isValidPrimary(v: unknown): v is PrimaryWeaponId {
  return typeof v === 'string' && (VALID_PRIMARIES as readonly string[]).includes(v);
}

export function isValidTeamId(v: unknown): v is TeamId {
  return v === 0 || v === 1;
}

export function sanitizeNickname(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // Remove control chars, collapse whitespace, trim
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F-\u009F<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
  if (cleaned.length < 1) return null;
  return cleaned;
}

export function normalizeRoomCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== ROOM_CODE_LENGTH) return null;
  for (const ch of code) {
    if (!ROOM_CODE_ALPHABET.includes(ch)) return null;
  }
  return code;
}

export function clampFinite(v: unknown, min: number, max: number, fallback = 0): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

export function parseClientMessage(raw: unknown): { ok: true; msg: ClientMessage } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Malformed message' };
  }
  const o = raw as Record<string, unknown>;
  if (o.v !== PROTOCOL_VERSION) {
    return { ok: false, error: `Protocol version mismatch (expected ${PROTOCOL_VERSION})` };
  }
  const t = o.t;
  if (typeof t !== 'string') {
    return { ok: false, error: 'Missing message type' };
  }

  switch (t) {
    case 'create_room': {
      const name = sanitizeNickname(o.name);
      if (!name) return { ok: false, error: 'Enter a valid nickname (1-16 characters).' };
      const mode = o.mode !== undefined ? (isValidGameMode(o.mode) ? o.mode : null) : 'tdm';
      if (!mode) return { ok: false, error: 'Invalid game mode.' };
      const mapId = o.mapId !== undefined ? (isValidMapId(o.mapId) ? o.mapId : null) : 'net-yard';
      if (!mapId) return { ok: false, error: 'Invalid map selection.' };
      const teamSize = o.teamSize !== undefined ? (isValidTeamSize(o.teamSize) ? o.teamSize : null) : 1;
      if (!teamSize) return { ok: false, error: 'Invalid team size.' };
      const primary = o.primary !== undefined ? (isValidPrimary(o.primary) ? o.primary : null) : 'carbine';
      if (!primary) return { ok: false, error: 'Invalid weapon selection.' };
      if (o.friendlyFire !== undefined && typeof o.friendlyFire !== 'boolean') {
        return { ok: false, error: 'Invalid friendly fire flag.' };
      }
      if (o.ffaRandomWeapons !== undefined && typeof o.ffaRandomWeapons !== 'boolean') {
        return { ok: false, error: 'Invalid random weapons flag.' };
      }
      return {
        ok: true,
        msg: {
          v: PROTOCOL_VERSION,
          t,
          name,
          mode,
          mapId,
          teamSize,
          primary,
          friendlyFire: o.friendlyFire ?? false,
          ffaRandomWeapons: mode === 'ffa' ? (o.ffaRandomWeapons ?? false) : false,
        },
      };
    }

    case 'join_room': {
      const code = normalizeRoomCode(o.code);
      if (!code) return { ok: false, error: 'Room code must be 6 valid characters (no 0, O, 1, or I).' };
      const name = sanitizeNickname(o.name);
      if (!name) return { ok: false, error: 'Enter a valid nickname (1-16 characters).' };
      const primary = o.primary !== undefined ? (isValidPrimary(o.primary) ? o.primary : null) : 'carbine';
      if (!primary) return { ok: false, error: 'Invalid weapon selection.' };
      return { ok: true, msg: { v: PROTOCOL_VERSION, t, code, name, primary } };
    }

    case 'reconnect': {
      const code = normalizeRoomCode(o.code);
      if (!code) return { ok: false, error: 'Invalid room code.' };
      if (typeof o.token !== 'string' || o.token.length < 16 || o.token.length > 128) {
        return { ok: false, error: 'Invalid reconnect token.' };
      }
      return { ok: true, msg: { v: PROTOCOL_VERSION, t, code, token: o.token } };
    }

    case 'leave_room':
    case 'auto_balance':
    case 'shuffle_teams':
    case 'start_match':
    case 'rematch':
    case 'change_map':
      return { ok: true, msg: { v: PROTOCOL_VERSION, t } };

    case 'set_mode':
      if (!isValidGameMode(o.mode)) return { ok: false, error: 'Invalid game mode.' };
      return { ok: true, msg: { v: PROTOCOL_VERSION, t, mode: o.mode } };

    case 'set_map':
      if (!isValidMapId(o.mapId)) return { ok: false, error: 'Invalid map selection.' };
      return { ok: true, msg: { v: PROTOCOL_VERSION, t, mapId: o.mapId } };

    case 'set_bots': {
      const { count, difficulty } = o;
      if (difficulty !== 'easy' && difficulty !== 'normal' && difficulty !== 'hard') {
        return { ok: false, error: 'Invalid bot difficulty.' };
      }
      if (count !== 'fill' && !(typeof count === 'number' && Number.isInteger(count) && count >= 0 && count < FFA_MAX_PLAYERS)) {
        return { ok: false, error: 'Invalid bot count.' };
      }
      return { ok: true, msg: { v: PROTOCOL_VERSION, t, count, difficulty } };
    }

    case 'set_team_size':
      if (!isValidTeamSize(o.teamSize)) return { ok: false, error: 'Invalid team size.' };
      return { ok: true, msg: { v: PROTOCOL_VERSION, t, teamSize: o.teamSize } };

    case 'set_friendly_fire':
      if (typeof o.enabled !== 'boolean') return { ok: false, error: 'Invalid friendly fire flag.' };
      return { ok: true, msg: { v: PROTOCOL_VERSION, t, enabled: o.enabled } };

    case 'set_ffa_random_weapons':
      if (typeof o.enabled !== 'boolean') return { ok: false, error: 'Invalid random weapons flag.' };
      return { ok: true, msg: { v: PROTOCOL_VERSION, t, enabled: o.enabled } };

    case 'switch_team':
      if (!isValidTeamId(o.team)) return { ok: false, error: 'Invalid team.' };
      return { ok: true, msg: { v: PROTOCOL_VERSION, t, team: o.team } };

    case 'set_ready':
      if (typeof o.ready !== 'boolean') return { ok: false, error: 'Invalid ready flag.' };
      return { ok: true, msg: { v: PROTOCOL_VERSION, t, ready: o.ready } };

    case 'set_primary':
      if (!isValidPrimary(o.primary)) return { ok: false, error: 'Invalid weapon.' };
      return { ok: true, msg: { v: PROTOCOL_VERSION, t, primary: o.primary } };

    case 'map_loaded': {
      if (typeof o.matchId !== 'number' || !Number.isInteger(o.matchId) || o.matchId < 0) {
        return { ok: false, error: 'Invalid matchId.' };
      }
      return { ok: true, msg: { v: PROTOCOL_VERSION, t, matchId: o.matchId } };
    }

    case 'ping': {
      const cid = typeof o.cid === 'number' && Number.isFinite(o.cid) ? Math.floor(o.cid) : 0;
      const rtt =
        typeof o.rtt === 'number' && Number.isFinite(o.rtt) && o.rtt > 0
          ? Math.min(5000, Math.round(o.rtt))
          : undefined;
      return { ok: true, msg: rtt !== undefined ? { v: PROTOCOL_VERSION, t, cid, rtt } : { v: PROTOCOL_VERSION, t, cid } };
    }

    case 'input': {
      if (typeof o.seq !== 'number' || !Number.isInteger(o.seq) || o.seq < 0 || o.seq > 1e9) {
        return { ok: false, error: 'Invalid input seq' };
      }
      const mx = clampFinite(o.mx, -1, 1, 0);
      const mz = clampFinite(o.mz, -1, 1, 0);
      const yaw = clampFinite(o.yaw, -100, 100, 0);
      const pitch = clampFinite(o.pitch, -MAX_PITCH, MAX_PITCH, 0);
      const flags = typeof o.flags === 'number' && Number.isInteger(o.flags) ? o.flags & 0x3f : 0;
      const jEdge = typeof o.jEdge === 'number' && Number.isInteger(o.jEdge) && o.jEdge >= 0 ? o.jEdge : 0;
      const rEdge = typeof o.rEdge === 'number' && Number.isInteger(o.rEdge) && o.rEdge >= 0 ? o.rEdge : 0;
      const fEdge = typeof o.fEdge === 'number' && Number.isInteger(o.fEdge) && o.fEdge >= 0 ? o.fEdge : 0;
      const slot: 0 | 1 = o.slot === 1 ? 1 : 0;
      if (o.seenTick !== undefined && !(typeof o.seenTick === 'number' && Number.isSafeInteger(o.seenTick) && o.seenTick >= 0)) {
        return { ok: false, error: 'Invalid snapshot tick' };
      }
      const rTick =
        typeof o.rTick === 'number' && Number.isFinite(o.rTick) && o.rTick >= 0 && o.rTick <= 1e9
          ? Math.round(o.rTick * 100) / 100
          : 0;
      return {
        ok: true,
        msg: {
          v: PROTOCOL_VERSION, t, seq: o.seq, mx, mz, yaw, pitch, flags, jEdge, rEdge, fEdge, slot, rTick,
          ...(o.seenTick !== undefined ? { seenTick: o.seenTick } : {}),
          ...(o.actionOnly === true ? { actionOnly: true } : {}),
        },
      };
    }

    default:
      return { ok: false, error: `Unknown message type: ${t}` };
  }
}
