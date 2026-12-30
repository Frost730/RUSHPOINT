export type TeamId = 0 | 1; // 0 = Cyan (triangle), 1 = Amber (diamond)
export type GameMode = 'tdm' | 'ffa';
export type TeamSize = 1 | 2 | 3 | 4;
export type BotDifficulty = 'easy' | 'normal' | 'hard';
export interface BotSettings {
  difficulty: BotDifficulty;
  count: number | 'fill';
}
export type MapId =
  | 'net-yard'
  | 'monsoon-market'
  | 'relay-ridge'
  | 'saltport-yard'
  | 'saffron-kasbah'
  | 'drydock-six';
export type PrimaryWeaponId = 'carbine' | 'smg' | 'shotgun' | 'sniper';
export type WeaponId = PrimaryWeaponId | 'pistol';
export type MatchPhase =
  | 'lobby'
  | 'loading'
  | 'countdown'
  | 'playing'
  | 'sudden_death'
  | 'paused'
  | 'ended';
export type ServerMode = 'lan' | 'online';

export type MaterialTag =
  | 'concrete'
  | 'wood'
  | 'crate_orange'
  | 'crate_teal'
  | 'crate_ivory'
  | 'crate_coral'
  | 'hull_blue'
  | 'hull_red'
  | 'gantry_yellow'
  | 'metal'
  | 'metal_dark'
  | 'sandstone'
  | 'terracotta'
  | 'stucco'
  | 'awning_coral'
  | 'awning_teal'
  | 'awning_amber'
  | 'water'
  | 'grass'
  | 'rock_red'
  | 'dish_white'
  | 'gate_striped'
  | 'trim_navy'
  | 'glass_dark';

export interface MapBox {
  id?: string;
  x: number; // center X
  y: number; // bottom Y
  z: number; // center Z
  w: number; // width X
  h: number; // height Y
  d: number; // depth Z
  mat: MaterialTag;
  color?: string;
  solid?: boolean; // default true
  blocksSight?: boolean; // default = solid
  gateForSmallTeams?: boolean; // active ONLY for 1v1 and 2v2
  decal?: string; // optional painted dock number or sign text
  decalFace?: '+x' | '-x' | '+z' | '-z' | '+y';
  castShadow?: boolean;
}

export interface MapRamp {
  id?: string;
  x: number; // center X
  z: number; // center Z
  w: number; // width X
  d: number; // depth Z
  yLow: number; // bottom Y of low end
  yHigh: number; // top Y of high end
  dir: '+x' | '-x' | '+z' | '-z'; // direction going UP
  mat: MaterialTag;
  color?: string;
  solid?: boolean; // underside solid
  blocksSight?: boolean;
}

export interface MapDecor {
  type:
    | 'cylinder'
    | 'cone'
    | 'dome'
    | 'dish'
    | 'flag'
    | 'buoy'
    | 'clock'
    | 'awning'
    | 'water_plane'
    | 'piling'
    | 'bollard'
    | 'tree'
    | 'mast'
    | 'rope'
    | 'lantern'
    | 'island';
  x: number;
  y: number;
  z: number;
  r?: number;
  rTop?: number;
  h?: number;
  w?: number;
  d?: number;
  rotY?: number;
  rotX?: number;
  rotZ?: number;
  color?: string;
  color2?: string;
  mat?: MaterialTag;
}

export interface SpawnPoint {
  x: number;
  y: number; // ground Y
  z: number;
  yaw: number; // facing direction in radians (0 = -Z, +PI/2 = -X, -PI/2 = +X)
  team: TeamId;
  cluster: 'small' | 'full';
  alternate?: boolean;
}

export interface MapSkyPalette {
  topColor: string;
  horizonColor: string;
  groundColor: string;
  fogColor: string;
  fogNear: number;
  fogFar: number;
  sunColor: string;
  sunIntensity: number;
  sunPos: [number, number, number];
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  ambientWaterColor?: string;
}

export interface MapDefinition {
  id: MapId;
  name: string;
  subtitle: string;
  dockNumber: string;
  width: number;
  depth: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  floorMat: MaterialTag;
  floorColor: string;
  floorThickness: number;
  sky: MapSkyPalette;
  previewCamera: {
    pos: [number, number, number];
    target: [number, number, number];
  };
  boxes: MapBox[];
  ramps: MapRamp[];
  decors: MapDecor[];
  spawns: SpawnPoint[];
}

export interface LobbyPlayerInfo {
  bot?: boolean;
  id: number;
  name: string;
  team: TeamId;
  colorIndex: number;
  ready: boolean;
  isOwner: boolean;
  ping: number;
  primary: PrimaryWeaponId;
  connected: boolean;
  reconnectLeftSec?: number;
  loaded?: boolean;
}

export interface RoomStatePayload {
  /** Omitted by hosts that do not support bots. */
  bots?: BotSettings;
  code: string;
  mode: GameMode;
  mapId: MapId;
  teamSize: TeamSize;
  friendlyFire: boolean;
  ffaRandomWeapons: boolean;
  ownerId: number;
  phase: MatchPhase;
  targetScore: number;
  scores: [number, number];
  timeLeftSec: number;
  suddenDeathLeftSec: number;
  countdownLeftSec: number;
  pauseReason?: string;
  pauseLeftSec?: number;
  players: LobbyPlayerInfo[];
  notice?: string;
}

export interface PlayerResultRow {
  id: number;
  name: string;
  team: TeamId;
  kills: number;
  deaths: number;
  shots: number;
  hits: number;
  headshots: number;
  damage: number;
  accuracy: number; // 0..100 integer
  primary: PrimaryWeaponId;
}

export type ForfeitCause = 'leave' | 'timeout';

export interface MatchResultPayload {
  matchId: number;
  mode: GameMode;
  mapId: MapId;
  teamSize: TeamSize;
  winner: TeamId | 'draw';
  winnerPlayerId?: number;
  winnerName?: string;
  reason: 'score' | 'time' | 'sudden_death' | 'draw' | 'forfeit';
  forfeitCause?: ForfeitCause; // Older hosts only send the base reason.
  scores: [number, number];
  durationSec: number;
  rows: PlayerResultRow[];
}

/**
 * Compact quantized snapshot tuple per player:
 * [id, xCm, yCm, zCm, yawMrad, pitchMrad, hp, flags, wepIdx, ammo, maxAmmo, respawnDs, kills, deaths, ping]
 * Note: xCm, yCm, zCm = cm integers; yawMrad/pitchMrad = milliradians integers; respawnDs = deciseconds
 */
export type PlayerSnapshotTuple = [
  number, // 0 id
  number, // 1 x (cm)
  number, // 2 y (cm)
  number, // 3 z (cm)
  number, // 4 yaw (mrad)
  number, // 5 pitch (mrad)
  number, // 6 hp
  number, // 7 flags (PF_*)
  number, // 8 weapon index (0..4)
  number, // 9 ammo
  number, // 10 maxAmmo
  number, // 11 respawn left (deciseconds, 0 if alive)
  number, // 12 kills
  number, // 13 deaths
  number, // 14 ping ms
  number, // 15 lastProcessedInputSeq (0 for others or own)
  number, // 16 primary weapon index (0..3)
  number, // 17 reload progress (0..100)
  number, // 18 vy (cm/s) for exact jump reconciliation
  number?, // 19 optional private next random primary weapon index (0..3) while dead in FFA random-weapons mode (-1 if none)
  number?, // 20 optional private vx (cm/s) for exact horizontal reconciliation
  number?, // 21 optional private vz (cm/s) for exact horizontal reconciliation
];

export interface ShotEventPayload {
  sid: number; // shooter id
  w: number; // weapon index
  ammo?: number; // rounds left after this shot, absent on older hosts
  ox: number; // origin cm
  oy: number;
  oz: number;
  // End points quantized cm: flat [x1,y1,z1, x2,y2,z2, ...]
  ends: number[];
  // Optional per-pellet hit surface: 0=sky/miss, 1=world, 2=player body/legs, 3=player head, 4=shield
  ht?: number[];
}

export interface ServerInfoResponse {
  mode: ServerMode;
  selectedLanIp: string | null;
  lanInterfaces: Array<{ name: string; address: string; preferred: boolean }>;
  port: number;
  publicOrigin: string | null;
  maxRooms: number;
  activeRooms: number;
  version: number;
  otherHostHint: string;
}

// ---------- Client -> Server Messages ----------
export type ClientMessage =
  | { v: number; t: 'create_room'; name: string; mode?: GameMode; mapId?: MapId; teamSize?: TeamSize; primary?: PrimaryWeaponId; friendlyFire?: boolean; ffaRandomWeapons?: boolean }
  | { v: number; t: 'join_room'; code: string; name: string; primary?: PrimaryWeaponId }
  | { v: number; t: 'reconnect'; code: string; token: string }
  | { v: number; t: 'leave_room' }
  | { v: number; t: 'set_mode'; mode: GameMode }
  | { v: number; t: 'set_map'; mapId: MapId }
  | { v: number; t: 'set_team_size'; teamSize: TeamSize }
  | ({ v: number; t: 'set_bots' } & BotSettings)
  | { v: number; t: 'set_friendly_fire'; enabled: boolean }
  | { v: number; t: 'set_ffa_random_weapons'; enabled: boolean }
  | { v: number; t: 'switch_team'; team: TeamId }
  | { v: number; t: 'auto_balance' }
  | { v: number; t: 'shuffle_teams' }
  | { v: number; t: 'set_ready'; ready: boolean }
  | { v: number; t: 'set_primary'; primary: PrimaryWeaponId }
  | { v: number; t: 'start_match' }
  | { v: number; t: 'map_loaded'; matchId: number }
  | { v: number; t: 'rematch' }
  | { v: number; t: 'change_map' }
  | { v: number; t: 'ping'; cid: number; rtt?: number }
  | {
      v: number;
      t: 'input';
      seq: number;
      actionOnly?: true; // immediate fire/reload sample between fixed movement steps
      mx: number; // -1..1
      mz: number; // -1..1
      yaw: number; // radians
      pitch: number; // radians
      flags: number; // INPUT_* bitmask
      jEdge: number; // monotonic edge counter for jump
      rEdge: number; // monotonic edge counter for reload
      fEdge: number; // monotonic edge counter for semi-auto fire click
      slot: 0 | 1; // 0 primary, 1 secondary
      seenTick?: number; // newest snapshot received when sampling this input
      rTick: number; // server tick client interpolated/viewed for lag comp
    };

// ---------- Server -> Client Messages ----------
export type ServerMessage =
  | { v: number; t: 'error'; code: string; message: string }
  | {
      v: number;
      t: 'joined';
      selfId: number;
      reconnectToken: string; // private! never broadcast or log
      mode: ServerMode;
      room: RoomStatePayload;
      matchId: number;
    }
  | { v: number; t: 'room_state'; room: RoomStatePayload }
  | { v: number; t: 'match_loading'; matchId: number; mode: GameMode; mapId: MapId; teamSize: TeamSize }
  | { v: number; t: 'match_phase'; phase: MatchPhase; matchId: number; countdownLeftSec?: number; pauseReason?: string; pauseLeftSec?: number; scores: [number, number]; timeLeftSec: number; suddenDeathLeftSec: number }
  | {
      v: number;
      t: 'snapshot';
      tick: number;
      st: number; // server timestamp ms (mod or epoch)
      ph: MatchPhase;
      sc: [number, number];
      tl: number; // time left sec
      sd: number; // sudden death left sec
      pl?: number; // pause left sec
      p: PlayerSnapshotTuple[];
    }
  | { v: number; t: 'shots'; ev: ShotEventPayload[] }
  | { v: number; t: 'hit_confirm'; tid: number; dmg: number; hs: boolean; kill: boolean }
  | { v: number; t: 'took_damage'; dmg: number; fx: number; fz: number; aid: number; hs: boolean }
  | {
      v: number;
      t: 'kill_feed';
      aid: number;
      aName: string;
      aTeam: TeamId;
      vid: number;
      vName: string;
      vTeam: TeamId;
      w: WeaponId;
      hs: boolean;
      tk?: boolean;
    }
  | { v: number; t: 'match_result'; result: MatchResultPayload }
  | { v: number; t: 'pong'; cid: number; st: number }
  | { v: number; t: 'kicked'; reason: string };
