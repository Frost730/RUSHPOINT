import {
  AIR_ACCEL,
  CROUCH_EYE_HEIGHT,
  CROUCH_SPEED,
  EYE_HEIGHT,
  GRAVITY,
  GROUND_ACCEL,
  GROUND_FRICTION,
  HEAD_CENTER_Y,
  HEAD_CENTER_Y_CROUCH,
  HEAD_CENTER_Z,
  HEAD_CENTER_Z_CROUCH,
  HEAD_RADIUS,
  HEAD_RADIUS_CROUCH,
  JUMP_SPEED,
  LEGS_RADIUS,
  LEGS_RADIUS_CROUCH,
  PLAYER_CROUCH_HEIGHT,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  RELOAD_SPEED_MULT,
  SPRINT_SPEED,
  STEP_HEIGHT,
  TORSO_HALF_D,
  TORSO_HALF_D_CROUCH,
  TORSO_HALF_W,
  TORSO_HALF_W_CROUCH,
  TORSO_MAX_Y,
  TORSO_MAX_Y_CROUCH,
  TORSO_MIN_Y,
  TORSO_MIN_Y_CROUCH,
  TORSO_OFFSET_Z,
  TORSO_OFFSET_Z_CROUCH,
  WALK_SPEED,
  ADS_SPEED_MULT,
} from './constants.js';
import { isSmallTeamSize } from './maps/index.js';
import type { MapBox, MapDefinition, MapRamp, MaterialTag, SpawnPoint, TeamSize } from './types.js';
import type { HitZone } from './weapons.js';

export interface AABB {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  mat?: MaterialTag;
}

export interface CompiledMap {
  def: MapDefinition;
  teamSize: TeamSize;
  solidBoxes: AABB[];
  sightBoxes: AABB[];
  ramps: MapRamp[];
  rampTris: Array<{ mat: MaterialTag; v0: [number, number, number]; v1: [number, number, number]; v2: [number, number, number] }>;
}

const compiledCache = new Map<string, CompiledMap>();

export function boxToAABB(b: MapBox): AABB {
  return {
    minX: b.x - b.w * 0.5,
    maxX: b.x + b.w * 0.5,
    minY: b.y,
    maxY: b.y + b.h,
    minZ: b.z - b.d * 0.5,
    maxZ: b.z + b.d * 0.5,
    mat: b.mat,
  };
}

function buildRampTriangles(r: MapRamp) {
  const minX = r.x - r.w * 0.5;
  const maxX = r.x + r.w * 0.5;
  const minZ = r.z - r.d * 0.5;
  const maxZ = r.z + r.d * 0.5;
  const yl = r.yLow;
  const yh = r.yHigh;
  const tris: Array<{ v0: [number, number, number]; v1: [number, number, number]; v2: [number, number, number] }> = [];

  // Slope top quad + vertical back wall (blocks horizontal rays)
  if (r.dir === '+x') {
    const a: [number, number, number] = [minX, yl, minZ];
    const b: [number, number, number] = [maxX, yh, minZ];
    const c: [number, number, number] = [maxX, yh, maxZ];
    const d: [number, number, number] = [minX, yl, maxZ];
    const e: [number, number, number] = [maxX, yl, minZ];
    const f: [number, number, number] = [maxX, yl, maxZ];
    tris.push({ v0: a, v1: b, v2: c }, { v0: a, v1: c, v2: d });
    tris.push({ v0: b, v1: e, v2: f }, { v0: b, v1: f, v2: c });
    tris.push({ v0: a, v1: e, v2: b }, { v0: d, v1: c, v2: f });
  } else if (r.dir === '-x') {
    const a: [number, number, number] = [maxX, yl, minZ];
    const b: [number, number, number] = [minX, yh, minZ];
    const c: [number, number, number] = [minX, yh, maxZ];
    const d: [number, number, number] = [maxX, yl, maxZ];
    const e: [number, number, number] = [minX, yl, minZ];
    const f: [number, number, number] = [minX, yl, maxZ];
    tris.push({ v0: a, v1: b, v2: c }, { v0: a, v1: c, v2: d });
    tris.push({ v0: b, v1: e, v2: f }, { v0: b, v1: f, v2: c });
    tris.push({ v0: a, v1: e, v2: b }, { v0: d, v1: c, v2: f });
  } else if (r.dir === '+z') {
    const a: [number, number, number] = [minX, yl, minZ];
    const b: [number, number, number] = [minX, yh, maxZ];
    const c: [number, number, number] = [maxX, yh, maxZ];
    const d: [number, number, number] = [maxX, yl, minZ];
    const e: [number, number, number] = [minX, yl, maxZ];
    const f: [number, number, number] = [maxX, yl, maxZ];
    tris.push({ v0: a, v1: b, v2: c }, { v0: a, v1: c, v2: d });
    tris.push({ v0: b, v1: e, v2: f }, { v0: b, v1: f, v2: c });
    tris.push({ v0: a, v1: e, v2: b }, { v0: d, v1: c, v2: f });
  } else {
    const a: [number, number, number] = [minX, yl, maxZ];
    const b: [number, number, number] = [minX, yh, minZ];
    const c: [number, number, number] = [maxX, yh, minZ];
    const d: [number, number, number] = [maxX, yl, maxZ];
    const e: [number, number, number] = [minX, yl, minZ];
    const f: [number, number, number] = [maxX, yl, minZ];
    tris.push({ v0: a, v1: b, v2: c }, { v0: a, v1: c, v2: d });
    tris.push({ v0: b, v1: e, v2: f }, { v0: b, v1: f, v2: c });
    tris.push({ v0: a, v1: e, v2: b }, { v0: d, v1: c, v2: f });
  }
  return tris;
}

export function getCompiledMap(def: MapDefinition, teamSize: TeamSize): CompiledMap {
  const key = `${def.id}:${isSmallTeamSize(teamSize) ? 'small' : 'full'}`;
  const cached = compiledCache.get(key);
  if (cached) return cached;

  const compiled = compileMap(def, teamSize);
  compiledCache.set(key, compiled);
  return compiled;
}

// Local variants such as the practice lanes must not replace a multiplayer arena in the cache.
export function compileMap(def: MapDefinition, teamSize: TeamSize): CompiledMap {
  const small = isSmallTeamSize(teamSize);
  const solidBoxes: AABB[] = [];
  const sightBoxes: AABB[] = [];
  for (const b of def.boxes) {
    if (b.gateForSmallTeams && !small) continue;
    const isSolid = b.solid !== false;
    const blocksSight = b.blocksSight !== undefined ? b.blocksSight : isSolid;
    const aabb = boxToAABB(b);
    if (isSolid) solidBoxes.push(aabb);
    if (blocksSight) sightBoxes.push(aabb);
  }
  // Include floor slab for ray blocking
  sightBoxes.push({
    minX: def.bounds.minX - 6,
    maxX: def.bounds.maxX + 6,
    minY: -def.floorThickness,
    mat: def.floorMat,
    maxY: 0,
    minZ: def.bounds.minZ - 6,
    maxZ: def.bounds.maxZ + 6,
  });

  const rampTris: CompiledMap['rampTris'] = [];
  for (const r of def.ramps) {
    if (r.blocksSight !== false) {
      for (const tri of buildRampTriangles(r)) rampTris.push({ ...tri, mat: r.mat });
    }
  }

  return { def, teamSize, solidBoxes, sightBoxes, ramps: def.ramps, rampTris };
}

export function sampleRampHeight(r: MapRamp, x: number, z: number): number | null {
  const minX = r.x - r.w * 0.5;
  const maxX = r.x + r.w * 0.5;
  const minZ = r.z - r.d * 0.5;
  const maxZ = r.z + r.d * 0.5;
  if (x < minX || x > maxX || z < minZ || z > maxZ) return null;
  let t = 0;
  if (r.dir === '+x') t = (x - minX) / r.w;
  else if (r.dir === '-x') t = (maxX - x) / r.w;
  else if (r.dir === '+z') t = (z - minZ) / r.d;
  else t = (maxZ - z) / r.d;
  t = Math.max(0, Math.min(1, t));
  return r.yLow + (r.yHigh - r.yLow) * t;
}

export function getSupportHeight(
  map: CompiledMap,
  x: number,
  z: number,
  currentFeetY: number,
  radius = PLAYER_RADIUS
): number {
  let maxSupport = 0; // Main floor at y = 0
  const maxStepY = currentFeetY + STEP_HEIGHT + 0.08;

  // Check solid boxes under player footprint
  for (let i = 0; i < map.solidBoxes.length; i++) {
    const b = map.solidBoxes[i];
    if (b.maxY > maxStepY) continue;
    if (x + radius > b.minX && x - radius < b.maxX && z + radius > b.minZ && z - radius < b.maxZ) {
      if (b.maxY > maxSupport) maxSupport = b.maxY;
    }
  }

  // Check ramps — only snap onto a ramp when player center is actually inside the ramp's width
  // (prevents walking beside a ramp side wall from warping/snagging players up onto the ramp!).
  for (let i = 0; i < map.ramps.length; i++) {
    const r = map.ramps[i];
    const minX = r.x - r.w * 0.5;
    const maxX = r.x + r.w * 0.5;
    const minZ = r.z - r.d * 0.5;
    const maxZ = r.z + r.d * 0.5;
    const isX = r.dir === '+x' || r.dir === '-x';
    const xMargin = isX ? 0.08 : 0.02;
    const zMargin = isX ? 0.02 : 0.08;
    if (x < minX - xMargin || x > maxX + xMargin || z < minZ - zMargin || z > maxZ + zMargin) continue;
    const cx = Math.max(minX, Math.min(maxX, x));
    const cz = Math.max(minZ, Math.min(maxZ, z));
    const rh = sampleRampHeight(r, cx, cz);
    if (rh !== null && rh <= maxStepY + 0.08 && rh > maxSupport) {
      maxSupport = rh;
    }
  }

  return maxSupport;
}

export function hasHeadroom(
  map: CompiledMap,
  x: number,
  y: number,
  z: number,
  height: number,
  radius = PLAYER_RADIUS
): boolean {
  const minX = x - radius;
  const maxX = x + radius;
  const minZ = z - radius;
  const maxZ = z + radius;
  const minY = y + 0.05;
  const maxY = y + height;

  for (let i = 0; i < map.solidBoxes.length; i++) {
    const b = map.solidBoxes[i];
    if (maxX > b.minX && minX < b.maxX && maxZ > b.minZ && minZ < b.maxZ && maxY > b.minY && minY < b.maxY) {
      return false;
    }
  }
  for (let k = 0; k < map.ramps.length; k++) {
    const r = map.ramps[k];
    if (r.solid === false) continue;
    if (isRampBlockingAt(r, x, z, y, radius)) return false;
  }
  return true;
}

export interface MoveState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  grounded: boolean;
  crouching: boolean;
  sprinting: boolean;
}

export interface MoveInput {
  mx: number; // -1..1 right
  mz: number; // -1..1 forward (positive = forward)
  yaw: number;
  jumpPressed: boolean; // edge-triggered jump
  sprintHeld: boolean;
  crouchHeld: boolean;
  adsHeld: boolean;
  fireHeld?: boolean;
  reloading?: boolean;
  speedMult?: number;
}

function overlapsXZ(ax: number, az: number, r: number, b: AABB): boolean {
  return ax + r > b.minX && ax - r < b.maxX && az + r > b.minZ && az - r < b.maxZ;
}

export function getGroundSurface(
  map: CompiledMap,
  x: number,
  feetY: number,
  z: number
): MaterialTag {
  // Check ramps directly under feet first
  for (let i = 0; i < map.ramps.length; i++) {
    const r = map.ramps[i];
    const rh = sampleRampHeight(r, x, z);
    if (rh !== null && Math.abs(rh - feetY) <= 0.35) {
      return r.mat;
    }
  }
  // Check solid boxes directly under feet
  let bestMat: MaterialTag = map.def.floorMat;
  let bestTop = -1;
  for (let i = 0; i < map.solidBoxes.length; i++) {
    const b = map.solidBoxes[i];
    if (x >= b.minX - 0.15 && x <= b.maxX + 0.15 && z >= b.minZ - 0.15 && z <= b.maxZ + 0.15) {
      if (Math.abs(b.maxY - feetY) <= 0.25 && b.maxY > bestTop) {
        bestTop = b.maxY;
        if (b.mat) bestMat = b.mat;
      }
    }
  }
  return bestMat;
}

function isRampBlockingAt(
  r: MapRamp,
  cx: number,
  cz: number,
  footY: number,
  radius: number
): boolean {
  const minX = r.x - r.w * 0.5;
  const maxX = r.x + r.w * 0.5;
  const minZ = r.z - r.d * 0.5;
  const maxZ = r.z + r.d * 0.5;
  if (cx + radius <= minX || cx - radius >= maxX || cz + radius <= minZ || cz - radius >= maxZ) {
    return false;
  }
  // Sample ramp surface right at the player's clamped point inside the ramp footprint
  const sx = Math.max(minX, Math.min(maxX, cx));
  const sz = Math.max(minZ, Math.min(maxZ, cz));
  const rh = sampleRampHeight(r, sx, sz);
  if (rh === null) return false;
  // Walkable smoothly when ramp surface is within step-up range (or player is already above it)
  return rh > footY + STEP_HEIGHT + 0.08;
}

interface PushResult {
  hit: boolean;
  nx: number;
  nz: number;
  pen: number;
}

// Quake/Source-style circle-vs-AABB closest-point collision (glides smoothly past corners & tight gaps!)
function testCircleAABB(cx: number, cz: number, r: number, minX: number, maxX: number, minZ: number, maxZ: number): PushResult | null {
  const qx = Math.max(minX, Math.min(maxX, cx));
  const qz = Math.max(minZ, Math.min(maxZ, cz));
  const dx = cx - qx;
  const dz = cz - qz;
  const distSq = dx * dx + dz * dz;
  if (distSq >= r * r) return null;

  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    return { hit: true, nx: dx / dist, nz: dz / dist, pen: r - dist };
  }

  // Center is deep inside the box — eject along the nearest face normal cleanly
  const left = cx - minX;
  const right = maxX - cx;
  const top = cz - minZ;
  const bot = maxZ - cz;
  const m = Math.min(left, right, top, bot);
  if (m === left) return { hit: true, nx: -1, nz: 0, pen: left + r };
  if (m === right) return { hit: true, nx: 1, nz: 0, pen: right + r };
  if (m === top) return { hit: true, nx: 0, nz: -1, pen: top + r };
  return { hit: true, nx: 0, nz: 1, pen: bot + r };
}

function shouldSkipBoxForFlushRamp(map: CompiledMap, x: number, z: number, footY: number, b: AABB): boolean {
  if (!(b.maxY > footY && b.maxY <= footY + 0.65)) return false;
  for (let k = 0; k < map.ramps.length; k++) {
    const ramp = map.ramps[k];
    if (Math.abs(ramp.yHigh - b.maxY) < 0.15) {
      const rh = sampleRampHeight(ramp, x, z);
      if (rh !== null && rh >= b.maxY - 0.55) return true;
    }
  }
  return false;
}

// Preallocated scratch buffers for zero-allocation contact resolution (up to 64 contacts/substep)
const MAX_CONTACT_NORMALS = 64;
const SCRATCH_NX = new Float32Array(MAX_CONTACT_NORMALS);
const SCRATCH_NZ = new Float32Array(MAX_CONTACT_NORMALS);

function resolveCircleContacts(
  map: CompiledMap,
  state: MoveState,
  height: number,
  clipVel: boolean
): void {
  const r = PLAYER_RADIUS;
  const bnd = map.def.bounds;
  const footY = state.y;
  const headY = footY + height;
  let normalCount = 0;

  const pushNormal = (nx: number, nz: number) => {
    if (normalCount < MAX_CONTACT_NORMALS) {
      SCRATCH_NX[normalCount] = nx;
      SCRATCH_NZ[normalCount] = nz;
      normalCount++;
    }
  };

  for (let iter = 0; iter < 4; iter++) {
    let anyHit = false;

    // World bounds
    if (state.x - r < bnd.minX) {
      state.x = bnd.minX + r;
      pushNormal(1, 0);
      anyHit = true;
    } else if (state.x + r > bnd.maxX) {
      state.x = bnd.maxX - r;
      pushNormal(-1, 0);
      anyHit = true;
    }
    if (state.z - r < bnd.minZ) {
      state.z = bnd.minZ + r;
      pushNormal(0, 1);
      anyHit = true;
    } else if (state.z + r > bnd.maxZ) {
      state.z = bnd.maxZ - r;
      pushNormal(0, -1);
      anyHit = true;
    }

    // Solid boxes (rounded circle-vs-AABB!)
    for (let i = 0; i < map.solidBoxes.length; i++) {
      const b = map.solidBoxes[i];
      if (headY <= b.minY + 0.01) continue;
      if (b.maxY <= footY + STEP_HEIGHT + 0.02) continue;
      const res = testCircleAABB(state.x, state.z, r, b.minX, b.maxX, b.minZ, b.maxZ);
      if (!res) continue;
      if (shouldSkipBoxForFlushRamp(map, state.x, state.z, footY, b)) continue;
      state.x += res.nx * res.pen;
      state.z += res.nz * res.pen;
      pushNormal(res.nx, res.nz);
      anyHit = true;
    }

    // Solid tall sides/backs of ramps (rounded circle-vs-AABB!)
    for (let k = 0; k < map.ramps.length; k++) {
      const ramp = map.ramps[k];
      if (ramp.solid === false) continue;
      if (!isRampBlockingAt(ramp, state.x, state.z, footY, r)) continue;
      const res = testCircleAABB(
        state.x,
        state.z,
        r,
        ramp.x - ramp.w * 0.5,
        ramp.x + ramp.w * 0.5,
        ramp.z - ramp.d * 0.5,
        ramp.z + ramp.d * 0.5
      );
      if (!res) continue;
      state.x += res.nx * res.pen;
      state.z += res.nz * res.pen;
      pushNormal(res.nx, res.nz);
      anyHit = true;
    }

    if (!anyHit) break;
  }

  // Clamp strictly inside bounds on final exit
  if (state.x - r < bnd.minX) state.x = bnd.minX + r;
  else if (state.x + r > bnd.maxX) state.x = bnd.maxX - r;
  if (state.z - r < bnd.minZ) state.z = bnd.minZ + r;
  else if (state.z + r > bnd.maxZ) state.z = bnd.maxZ - r;

  if (clipVel && normalCount > 0) {
    // Source/Quake ClipVelocity with directional opposing-wall pinch freeze
    // (stops sideways wall-bouncing oscillation WITHOUT killing forward momentum down narrow lanes!)
    let pinched = false;
    let pinchNx = 0;
    let pinchNz = 0;
    for (let i = 0; i < normalCount; i++) {
      const n1x = SCRATCH_NX[i];
      const n1z = SCRATCH_NZ[i];
      for (let j = i + 1; j < normalCount; j++) {
        const dotN = n1x * SCRATCH_NX[j] + n1z * SCRATCH_NZ[j];
        if (dotN < -0.7) {
          pinched = true;
          pinchNx = n1x;
          pinchNz = n1z;
          break;
        }
      }
      if (pinched) break;
    }
    if (pinched) {
      // Kill only the velocity component bouncing between opposing walls; preserve corridor slide!
      const pLen = Math.hypot(pinchNx, pinchNz);
      if (pLen > 1e-4) {
        const ax = pinchNx / pLen;
        const az = pinchNz / pLen;
        const proj = state.vx * ax + state.vz * az;
        state.vx -= ax * proj * 0.85;
        state.vz -= az * proj * 0.85;
      } else {
        state.vx *= 0.2;
        state.vz *= 0.2;
      }
    } else {
      for (let i = 0; i < normalCount; i++) {
        const nx = SCRATCH_NX[i];
        const nz = SCRATCH_NZ[i];
        const into = state.vx * nx + state.vz * nz;
        if (into < 0) {
          state.vx -= nx * into;
          state.vz -= nz * into;
        }
      }
    }
  }
}

export function depenetrateHorizontal(map: CompiledMap, state: MoveState, height: number): void {
  resolveCircleContacts(map, state, height, false);
}

export function stepPlayerMovement(
  map: CompiledMap,
  state: MoveState,
  input: MoveInput,
  dt: number
): void {
  // Handle crouch & ceiling clearance check
  if (input.crouchHeld) {
    state.crouching = true;
  } else if (state.crouching) {
    if (hasHeadroom(map, state.x, state.y, state.z, PLAYER_HEIGHT)) {
      state.crouching = false;
    }
  }
  const height = state.crouching ? PLAYER_CROUCH_HEIGHT : PLAYER_HEIGHT;

  // Normalize diagonal input
  let ix = input.mx;
  let iz = input.mz;
  const mag = Math.hypot(ix, iz);
  if (mag > 1) {
    ix /= mag;
    iz /= mag;
  }

  // Forward/Right vectors in XZ plane (yaw=0 faces -Z)
  const sinY = Math.sin(input.yaw);
  const cosY = Math.cos(input.yaw);
  const wishX = -sinY * iz + cosY * ix;
  const wishZ = -cosY * iz - sinY * ix;

  const canSprint =
    input.sprintHeld &&
    !state.crouching &&
    !input.adsHeld &&
    !input.fireHeld &&
    !input.reloading &&
    iz > 0.2;
  state.sprinting = canSprint && mag > 0.1;

  let maxSpeed = WALK_SPEED;
  if (state.crouching) maxSpeed = CROUCH_SPEED;
  else if (state.sprinting) maxSpeed = SPRINT_SPEED;
  if (input.adsHeld) maxSpeed *= ADS_SPEED_MULT;
  if (input.reloading) maxSpeed *= RELOAD_SPEED_MULT;
  maxSpeed *= input.speedMult ?? 1.0;

  const targetVx = wishX * maxSpeed;
  const targetVz = wishZ * maxSpeed;

  if (state.grounded) {
    if (mag > 0.01) {
      const accel = GROUND_ACCEL * dt;
      const dx = targetVx - state.vx;
      const dz = targetVz - state.vz;
      const dLen = Math.hypot(dx, dz);
      if (dLen <= accel) {
        state.vx = targetVx;
        state.vz = targetVz;
      } else {
        state.vx += (dx / dLen) * accel;
        state.vz += (dz / dLen) * accel;
      }
    } else {
      const drop = GROUND_FRICTION * dt;
      const spd = Math.hypot(state.vx, state.vz);
      if (spd <= drop) {
        state.vx = 0;
        state.vz = 0;
      } else {
        const s = (spd - drop) / spd;
        state.vx *= s;
        state.vz *= s;
      }
    }

    if (input.jumpPressed && hasHeadroom(map, state.x, state.y, state.z, height + 0.25)) {
      state.vy = JUMP_SPEED;
      state.grounded = false;
    }
  } else {
    // Air control
    const accel = AIR_ACCEL * dt;
    if (mag > 0.01) {
      const dx = targetVx - state.vx;
      const dz = targetVz - state.vz;
      const dLen = Math.hypot(dx, dz);
      if (dLen > 0.001) {
        const step = Math.min(dLen, accel);
        state.vx += (dx / dLen) * step;
        state.vz += (dz / dLen) * step;
      }
    }
  }

  // Swept horizontal sub-stepping with rounded circle-vs-AABB + ClipVelocity slide
  const totalMove = Math.hypot(state.vx * dt, state.vz * dt);
  const subSteps = Math.max(1, Math.min(4, Math.ceil(totalMove / 0.14)));
  const subDt = dt / subSteps;
  for (let s = 0; s < subSteps; s++) {
    state.x += state.vx * subDt;
    state.z += state.vz * subDt;
    resolveCircleContacts(map, state, height, true);
  }

  // Vertical motion + gravity + ceiling check
  const prevY = state.y;
  state.vy -= GRAVITY * dt;
  state.y += state.vy * dt;

  // Ceiling check when moving upward (solid boxes + undersides of overhead ramps)
  if (state.vy > 0) {
    const r = PLAYER_RADIUS;
    const headY = state.y + height;
    let ceilingHit = false;
    for (let i = 0; i < map.solidBoxes.length; i++) {
      const b = map.solidBoxes[i];
      if (!overlapsXZ(state.x, state.z, r, b)) continue;
      if (prevY + height <= b.minY + 0.08 && headY > b.minY) {
        state.y = b.minY - height;
        state.vy = 0;
        ceilingHit = true;
        break;
      }
    }
    if (!ceilingHit) {
      for (let k = 0; k < map.ramps.length; k++) {
        const ramp = map.ramps[k];
        if (ramp.solid === false) continue;
        const minX = ramp.x - ramp.w * 0.5;
        const maxX = ramp.x + ramp.w * 0.5;
        const minZ = ramp.z - ramp.d * 0.5;
        const maxZ = ramp.z + ramp.d * 0.5;
        if (state.x + r <= minX || state.x - r >= maxX || state.z + r <= minZ || state.z - r >= maxZ) continue;
        const sx = Math.max(minX, Math.min(maxX, state.x));
        const sz = Math.max(minZ, Math.min(maxZ, state.z));
        const rh = sampleRampHeight(ramp, sx, sz);
        // Only treat as underside ceiling if the ramp starts above player's head (floating ramp slab)
        if (rh !== null && ramp.yLow > prevY + height * 0.5) {
          const underY = rh - 0.18;
          if (prevY + height <= underY + 0.08 && headY > underY) {
            state.y = underY - height;
            state.vy = 0;
            break;
          }
        }
      }
    }
  }

  // Ground / ramp / step-down snapping
  const support = getSupportHeight(map, state.x, state.z, prevY, PLAYER_RADIUS);
  if (state.y <= support) {
    state.y = support;
    state.vy = 0;
    state.grounded = true;
  } else if (state.grounded && state.vy <= 0 && state.y - support <= STEP_HEIGHT + 0.08) {
    // Keep smoothly stuck when descending ramps/curbs
    state.y = support;
    state.vy = 0;
    state.grounded = true;
  } else {
    state.grounded = false;
  }
  // Safety: never remain stuck inside an obstacle after vertical snap
  depenetrateHorizontal(map, state, height);
}

export function getEyeHeight(crouching: boolean): number {
  return crouching ? CROUCH_EYE_HEIGHT : EYE_HEIGHT;
}

export function getPlayerHitboxes(
  x: number,
  y: number,
  z: number,
  crouching: boolean
): { head: AABB; body: AABB } {
  const hr = crouching ? HEAD_RADIUS_CROUCH : HEAD_RADIUS;
  const hcy = y + (crouching ? HEAD_CENTER_Y_CROUCH : HEAD_CENTER_Y);
  const hw = crouching ? TORSO_HALF_W_CROUCH : TORSO_HALF_W;
  const torsoTop = y + (crouching ? TORSO_MAX_Y_CROUCH : TORSO_MAX_Y);
  return {
    head: {
      minX: x - hr,
      maxX: x + hr,
      minY: hcy - hr,
      maxY: hcy + hr,
      minZ: z - hr,
      maxZ: z + hr,
    },
    body: {
      minX: x - hw,
      maxX: x + hw,
      minY: y,
      maxY: torsoTop,
      minZ: z - hw,
      maxZ: z + hw,
    },
  };
}

export interface PlayerHitResult {
  dist: number;
  zone: HitZone;
}

// Inline slab ray-AABB helper (zero allocations)
function raycastSlab(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number
): number {
  let tmin = 0;
  let tmax = maxDist;

  if (Math.abs(dx) < 1e-8) {
    if (ox < minX || ox > maxX) return Infinity;
  } else {
    const inv = 1 / dx;
    let t1 = (minX - ox) * inv;
    let t2 = (maxX - ox) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return Infinity;
  }

  if (Math.abs(dy) < 1e-8) {
    if (oy < minY || oy > maxY) return Infinity;
  } else {
    const inv = 1 / dy;
    let t1 = (minY - oy) * inv;
    let t2 = (maxY - oy) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return Infinity;
  }

  if (Math.abs(dz) < 1e-8) {
    if (oz < minZ || oz > maxZ) return Infinity;
  } else {
    const inv = 1 / dz;
    let t1 = (minZ - oz) * inv;
    let t2 = (maxZ - oz) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return Infinity;
  }

  return tmin >= 0 && tmin <= maxDist ? tmin : Infinity;
}

/**
 * Multi-zone, zero-allocation analytical player raycast:
 * - Broad-phase bounding sphere rejection skips off-axis / occluded players immediately
 * - Head: exact ray-sphere (no floating cube corners!)
 * - Torso: yaw-oriented box (OBB) matching plate carrier/shoulders at every facing angle
 * - Legs: vertical capped cylinder (0.78x damage, zero corner bloat!)
 */
export function raycastPlayerHitbox(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  tx: number,
  ty: number,
  tz: number,
  tYaw: number,
  crouching: boolean,
  out: PlayerHitResult
): boolean {
  // 1. Broad-phase bounding sphere early reject
  const midY = ty + (crouching ? 0.64 : 0.92);
  const boundR = crouching ? 0.86 : 1.06;
  const rx = tx - ox;
  const ry = midY - oy;
  const rz = tz - oz;
  const proj = rx * dx + ry * dy + rz * dz;
  if (proj < -boundR || proj > maxDist + boundR) return false;
  const clamped = proj < 0 ? 0 : proj > maxDist ? maxDist : proj;
  const px = rx - dx * clamped;
  const py = ry - dy * clamped;
  const pz = rz - dz * clamped;
  if (px * px + py * py + pz * pz > boundR * boundR) return false;

  // 2. Transform ray XZ origin & direction into player-local space (facing -Z)
  const cosY = Math.cos(tYaw);
  const sinY = Math.sin(tYaw);
  const dOx = ox - tx;
  const dOz = oz - tz;
  const lx = dOx * cosY - dOz * sinY;
  const lz = dOx * sinY + dOz * cosY;
  const ldx = dx * cosY - dz * sinY;
  const ldz = dx * sinY + dz * cosY;

  let bestT = maxDist;
  let bestZone: HitZone | null = null;

  // 3. Head sphere (exact, zero diagonal corner bloat)
  const headR = crouching ? HEAD_RADIUS_CROUCH : HEAD_RADIUS;
  const headCy = ty + (crouching ? HEAD_CENTER_Y_CROUCH : HEAD_CENTER_Y);
  const headCz = crouching ? HEAD_CENTER_Z_CROUCH : HEAD_CENTER_Z;
  const ocY = oy - headCy;
  const ocZ = lz - headCz;
  const hc = lx * lx + ocY * ocY + ocZ * ocZ - headR * headR;
  if (hc <= 0) {
    out.dist = 0;
    out.zone = 'head';
    return true;
  }
  const hb = lx * ldx + ocY * dy + ocZ * ldz;
  if (hb <= 0) {
    const disc = hb * hb - hc;
    if (disc >= 0) {
      const tHead = -hb - Math.sqrt(disc);
      if (tHead >= 0 && tHead < bestT) {
        bestT = tHead;
        bestZone = 'head';
      }
    }
  }

  // 4. Torso yaw-oriented box (OBB) — 2cm chin/collar tie-break favors crisp headshots
  const torsoMinY = ty + (crouching ? TORSO_MIN_Y_CROUCH : TORSO_MIN_Y);
  const torsoMaxY = ty + (crouching ? TORSO_MAX_Y_CROUCH : TORSO_MAX_Y);
  const torsoHW = crouching ? TORSO_HALF_W_CROUCH : TORSO_HALF_W;
  const torsoHD = crouching ? TORSO_HALF_D_CROUCH : TORSO_HALF_D;
  const torsoOz = crouching ? TORSO_OFFSET_Z_CROUCH : TORSO_OFFSET_Z;
  const torsoLimit = bestZone === 'head' ? Math.max(0, bestT - 0.02) : bestT;
  const tTorso = raycastSlab(
    lx,
    oy,
    lz,
    ldx,
    dy,
    ldz,
    torsoLimit,
    -torsoHW,
    torsoHW,
    torsoMinY,
    torsoMaxY,
    torsoOz - torsoHD,
    torsoOz + torsoHD
  );
  if (tTorso < torsoLimit) {
    bestT = tTorso;
    bestZone = 'torso';
  }

  // 5. Legs vertical capped cylinder (zero corner bloat, 0.78x damage)
  const legsR = crouching ? LEGS_RADIUS_CROUCH : LEGS_RADIUS;
  const legsTop = torsoMinY;
  const legsRSq = legsR * legsR;
  const lc = lx * lx + lz * lz - legsRSq;
  if (lc <= 0 && oy >= ty && oy <= legsTop) {
    out.dist = 0;
    out.zone = 'legs';
    return true;
  }
  const la = ldx * ldx + ldz * ldz;
  if (la > 1e-8) {
    const lhb = lx * ldx + lz * ldz;
    const disc = lhb * lhb - la * lc;
    if (disc >= 0) {
      const t0 = (-lhb - Math.sqrt(disc)) / la;
      if (t0 >= 0 && t0 < bestT) {
        const y0 = oy + dy * t0;
        if (y0 >= ty && y0 <= legsTop) {
          bestT = t0;
          bestZone = 'legs';
        }
      }
    }
  }
  if (Math.abs(dy) > 1e-8) {
    const tTop = (legsTop - oy) / dy;
    if (tTop >= 0 && tTop < bestT) {
      const cx = lx + ldx * tTop;
      const cz = lz + ldz * tTop;
      if (cx * cx + cz * cz <= legsRSq) {
        bestT = tTop;
        bestZone = 'legs';
      }
    }
    const tBot = (ty - oy) / dy;
    if (tBot >= 0 && tBot < bestT) {
      const cx = lx + ldx * tBot;
      const cz = lz + ldz * tBot;
      if (cx * cx + cz * cz <= legsRSq) {
        bestT = tBot;
        bestZone = 'legs';
      }
    }
  }

  if (bestZone === null) return false;
  out.dist = bestT;
  out.zone = bestZone;
  return true;
}

// Fast slab ray-AABB intersection; returns hit distance >= 0 or Infinity
export function raycastAABB(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  box: AABB
): number {
  let tmin = 0;
  let tmax = maxDist;

  if (Math.abs(dx) < 1e-8) {
    if (ox < box.minX || ox > box.maxX) return Infinity;
  } else {
    const inv = 1 / dx;
    let t1 = (box.minX - ox) * inv;
    let t2 = (box.maxX - ox) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return Infinity;
  }

  if (Math.abs(dy) < 1e-8) {
    if (oy < box.minY || oy > box.maxY) return Infinity;
  } else {
    const inv = 1 / dy;
    let t1 = (box.minY - oy) * inv;
    let t2 = (box.maxY - oy) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return Infinity;
  }

  if (Math.abs(dz) < 1e-8) {
    if (oz < box.minZ || oz > box.maxZ) return Infinity;
  } else {
    const inv = 1 / dz;
    let t1 = (box.minZ - oz) * inv;
    let t2 = (box.maxZ - oz) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return Infinity;
  }

  return tmin >= 0 && tmin <= maxDist ? tmin : Infinity;
}

// Möller–Trumbore ray-triangle intersection (two-sided)
export function raycastTriangle(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  v0: [number, number, number],
  v1: [number, number, number],
  v2: [number, number, number]
): number {
  const e1x = v1[0] - v0[0], e1y = v1[1] - v0[1], e1z = v1[2] - v0[2];
  const e2x = v2[0] - v0[0], e2y = v2[1] - v0[1], e2z = v2[2] - v0[2];
  const hx = dy * e2z - dz * e2y;
  const hy = dz * e2x - dx * e2z;
  const hz = dx * e2y - dy * e2x;
  const a = e1x * hx + e1y * hy + e1z * hz;
  if (a > -1e-7 && a < 1e-7) return Infinity;
  const f = 1 / a;
  const sx = ox - v0[0], sy = oy - v0[1], sz = oz - v0[2];
  const u = f * (sx * hx + sy * hy + sz * hz);
  if (u < 0 || u > 1) return Infinity;
  const qx = sy * e1z - sz * e1y;
  const qy = sz * e1x - sx * e1z;
  const qz = sx * e1y - sy * e1x;
  const v = f * (dx * qx + dy * qy + dz * qz);
  if (v < 0 || u + v > 1) return Infinity;
  const t = f * (e2x * qx + e2y * qy + e2z * qz);
  return t >= 0 && t <= maxDist ? t : Infinity;
}

export function raycastWorld(
  map: CompiledMap,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number
): number {
  let closest = maxDist;
  for (let i = 0; i < map.sightBoxes.length; i++) {
    const t = raycastAABB(ox, oy, oz, dx, dy, dz, closest, map.sightBoxes[i]);
    if (t < closest) closest = t;
  }
  for (let i = 0; i < map.rampTris.length; i++) {
    const tri = map.rampTris[i];
    const t = raycastTriangle(ox, oy, oz, dx, dy, dz, closest, tri.v0, tri.v1, tri.v2);
    if (t < closest) closest = t;
  }
  return closest;
}

export function hasLineOfSight(
  map: CompiledMap,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number
): boolean {
  const vx = bx - ax;
  const vy = by - ay;
  const vz = bz - az;
  const dist = Math.hypot(vx, vy, vz);
  if (dist < 1e-4) return true;
  const inv = 1 / dist;
  const hit = raycastWorld(map, ax, ay, az, vx * inv, vy * inv, vz * inv, dist);
  return hit >= dist - 0.05;
}

/**
 * Finds the outward surface normal of the nearest world box or ramp face at a hit point
 * so bullet-hole decals sit dead-flush instead of tilting or floating in mid-air.
 */
export function findWorldSurfaceNormal(
  map: CompiledMap,
  px: number,
  py: number,
  pz: number,
  dx: number,
  dy: number,
  dz: number,
  out: [number, number, number]
): boolean {
  return findWorldSurface(map, px, py, pz, dx, dy, dz, out) !== null;
}

// Resolve the normal and finish together so a pellet only searches the map once.
export function findWorldSurface(
  map: CompiledMap,
  px: number, py: number, pz: number,
  dx: number, dy: number, dz: number,
  out: [number, number, number]
): MaterialTag | null {
  const margin = 0.09;
  let bestErr = 0.10;
  let material: MaterialTag | null = null;

  for (let i = 0; i < map.sightBoxes.length; i++) {
    const b = map.sightBoxes[i];
    if (
      px < b.minX - margin || px > b.maxX + margin ||
      py < b.minY - margin || py > b.maxY + margin ||
      pz < b.minZ - margin || pz > b.maxZ + margin
    ) {
      continue;
    }

    const previous = bestErr;
    const dMinX = Math.abs(px - b.minX);
    if (dx > -0.15 && dMinX < bestErr) { bestErr = dMinX; out[0] = -1; out[1] = 0; out[2] = 0; }
    const dMaxX = Math.abs(px - b.maxX);
    if (dx < 0.15 && dMaxX < bestErr) { bestErr = dMaxX; out[0] = 1; out[1] = 0; out[2] = 0; }
    const dMinY = Math.abs(py - b.minY);
    if (dy > -0.15 && dMinY < bestErr) { bestErr = dMinY; out[0] = 0; out[1] = -1; out[2] = 0; }
    const dMaxY = Math.abs(py - b.maxY);
    if (dy < 0.15 && dMaxY < bestErr) { bestErr = dMaxY; out[0] = 0; out[1] = 1; out[2] = 0; }
    const dMinZ = Math.abs(pz - b.minZ);
    if (dz > -0.15 && dMinZ < bestErr) { bestErr = dMinZ; out[0] = 0; out[1] = 0; out[2] = -1; }
    const dMaxZ = Math.abs(pz - b.maxZ);
    if (dz < 0.15 && dMaxZ < bestErr) { bestErr = dMaxZ; out[0] = 0; out[1] = 0; out[2] = 1; }
    if (bestErr < previous) material = b.mat ?? map.def.floorMat;
  }

  if (material && bestErr <= 0.04) return material;

  for (let i = 0; i < map.rampTris.length; i++) {
    const tri = map.rampTris[i];
    const v0 = tri.v0, v1 = tri.v1, v2 = tri.v2;
    const minX = Math.min(v0[0], v1[0], v2[0]) - margin;
    const maxX = Math.max(v0[0], v1[0], v2[0]) + margin;
    if (px < minX || px > maxX) continue;
    const minY = Math.min(v0[1], v1[1], v2[1]) - margin;
    const maxY = Math.max(v0[1], v1[1], v2[1]) + margin;
    if (py < minY || py > maxY) continue;
    const minZ = Math.min(v0[2], v1[2], v2[2]) - margin;
    const maxZ = Math.max(v0[2], v1[2], v2[2]) + margin;
    if (pz < minZ || pz > maxZ) continue;

    const e1x = v1[0] - v0[0], e1y = v1[1] - v0[1], e1z = v1[2] - v0[2];
    const e2x = v2[0] - v0[0], e2y = v2[1] - v0[1], e2z = v2[2] - v0[2];
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-6) continue;
    nx /= len; ny /= len; nz /= len;
    if (nx * dx + ny * dy + nz * dz > 0) {
      nx = -nx; ny = -ny; nz = -nz;
    }
    const planeDist = Math.abs((px - v0[0]) * nx + (py - v0[1]) * ny + (pz - v0[2]) * nz);
    if (planeDist < bestErr) {
      bestErr = planeDist;
      out[0] = nx; out[1] = ny; out[2] = nz;
      material = tri.mat;
    }
  }

  return material;
}

const ffaSpawnCache = new Map<string, SpawnPoint[]>();

/**
 * Computes and caches open, obstacle-free, flat, connected random spawn/respawn points across
 * the entire arena for Free-For-All Deathmatch (rejects obstacles, tight alleys, ramp slopes,
 * ledge corners, and isolated spots).
 */
export function getSafeFfaSpawns(map: CompiledMap): SpawnPoint[] {
  const key = `${map.def.id}:${isSmallTeamSize(map.teamSize) ? 'small' : 'full'}`;
  const cached = ffaSpawnCache.get(key);
  if (cached) return cached;

  const def = map.def;
  const bnd = def.bounds;

  // 1. Build 1.0m reachability set from a guaranteed valid primary spawn so no isolated cubby/roof slips in
  const reachStep = 1.0;
  const anchor = def.spawns.find((s) => s.cluster === 'full' && !s.alternate) ?? def.spawns[0];
  const anchorKey = `${Math.round(anchor.x / reachStep)},${Math.round(anchor.z / reachStep)}`;
  const reachable = new Set<string>([anchorKey]);
  const q: Array<[number, number, number]> = [[Math.round(anchor.x / reachStep), Math.round(anchor.z / reachStep), anchor.y]];
  while (q.length > 0) {
    const [ix, iz, cy] = q.shift()!;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = ix + dx;
      const nz = iz + dz;
      const nk = `${nx},${nz}`;
      if (reachable.has(nk)) continue;
      const wx = nx * reachStep;
      const wz = nz * reachStep;
      if (wx < bnd.minX + 0.7 || wx > bnd.maxX - 0.7 || wz < bnd.minZ + 0.7 || wz > bnd.maxZ - 0.7) continue;
      const sy = getSupportHeight(map, wx, wz, cy, PLAYER_RADIUS);
      if (sy - cy > 1.25) continue;
      if (!hasHeadroom(map, wx, sy, wz, PLAYER_HEIGHT, PLAYER_RADIUS)) continue;
      reachable.add(nk);
      q.push([nx, nz, sy]);
    }
  }

  const clearR = 1.05; // ~2.10m open diameter bubble — guarantees zero tight spots or clipping!
  const probeR = 0.85;
  const results: SpawnPoint[] = [];
  const usedKey = new Set<string>();

  const testCandidate = (x: number, z: number, hintY = 0): SpawnPoint | null => {
    const rKey = `${Math.round(x * 2)},${Math.round(z * 2)}`;
    if (usedKey.has(rKey)) return null;
    if (
      x < bnd.minX + 1.6 ||
      x > bnd.maxX - 1.6 ||
      z < bnd.minZ + 1.6 ||
      z > bnd.maxZ - 1.6
    ) {
      return null;
    }

    // Never spawn directly on a ramp slope or edge
    for (let i = 0; i < map.ramps.length; i++) {
      const r = map.ramps[i];
      if (
        x >= r.x - r.w * 0.5 - 0.85 &&
        x <= r.x + r.w * 0.5 + 0.85 &&
        z >= r.z - r.d * 0.5 - 0.85 &&
        z <= r.z + r.d * 0.5 + 0.85
      ) {
        return null;
      }
    }

    const y = getSupportHeight(map, x, z, hintY, PLAYER_RADIUS);
    // Reject spots disconnected from main arena
    if (!reachable.has(`${Math.round(x / reachStep)},${Math.round(z / reachStep)}`)) {
      return null;
    }
    // Wide obstacle & ceiling clearance
    if (!hasHeadroom(map, x, y, z, PLAYER_HEIGHT + 0.15, clearR)) {
      return null;
    }

    // Flat walkable ring around the spawn (rejects cliff/crate edges and narrow corridors)
    for (let a = 0; a < 8; a++) {
      const ang = (a / 8) * Math.PI * 2;
      const px = x + Math.cos(ang) * probeR;
      const pz = z + Math.sin(ang) * probeR;
      const py = getSupportHeight(map, px, pz, y, PLAYER_RADIUS);
      if (Math.abs(py - y) > 0.12) return null;
      if (!hasHeadroom(map, px, y, pz, PLAYER_HEIGHT, PLAYER_RADIUS)) return null;
    }

    // Ensure at least 3 open 4m+ sightlines and orient default yaw toward an open lane!
    const eyeY = y + EYE_HEIGHT;
    const openDirs: Array<{ yaw: number; dist: number }> = [];
    for (let a = 0; a < 8; a++) {
      const yaw = (a / 8) * Math.PI * 2;
      const dx = -Math.sin(yaw);
      const dz = -Math.cos(yaw);
      const d = raycastWorld(map, x, eyeY, z, dx, 0, dz, 10.0);
      if (d >= 4.0) openDirs.push({ yaw, dist: d });
    }
    if (openDirs.length < 3) return null;
    openDirs.sort((u, v) => v.dist - u.dist);

    usedKey.add(rKey);
    return { x, y, z, yaw: openDirs[0].yaw, team: 0, cluster: 'full' };
  };

  // Seed with existing curated map spawns first
  for (const sp of def.spawns) {
    const ok = testCandidate(sp.x, sp.z, sp.y);
    if (ok) results.push(ok);
  }

  // Sweep whole arena on a 1.75m grid (both ground y=0 and elevated terrace levels)
  const step = 1.75;
  const levels = [0];
  for (const b of map.solidBoxes) {
    if (b.maxY >= 1.2 && b.maxY <= 4.5 && !levels.some((lv) => Math.abs(lv - b.maxY) < 0.25)) {
      levels.push(b.maxY);
    }
  }
  for (let x = bnd.minX + 2.0; x <= bnd.maxX - 2.0; x += step) {
    for (let z = bnd.minZ + 2.0; z <= bnd.maxZ - 2.0; z += step) {
      for (let li = 0; li < levels.length; li++) {
        const ok = testCandidate(Math.round(x * 100) / 100, Math.round(z * 100) / 100, levels[li]);
        if (ok) {
          results.push(ok);
          break;
        }
      }
    }
  }

  // Guarantee fallback if a custom tiny map yields very few ultra-wide points
  if (results.length < 8) {
    for (const sp of def.spawns) {
      if (hasHeadroom(map, sp.x, sp.y, sp.z, PLAYER_HEIGHT, PLAYER_RADIUS)) {
        results.push({ ...sp });
      }
    }
  }

  ffaSpawnCache.set(key, results);
  return results;
}
