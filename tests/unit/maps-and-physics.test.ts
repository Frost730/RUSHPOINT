import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  ROOM_CODE_ALPHABET,
  SERVER_DT,
  WALK_SPEED,
} from '../../src/shared/constants.js';
import { MAP_LIST, MAPS } from '../../src/shared/maps/index.js';
import {
  findWorldSurfaceNormal,
  getCompiledMap,
  getEyeHeight,
  getGroundSurface,
  getSafeFfaSpawns,
  getSupportHeight,
  hasHeadroom,
  hasLineOfSight,
  raycastPlayerHitbox,
  stepPlayerMovement,
  type MoveState,
  type PlayerHitResult,
} from '../../src/shared/physics.js';
import type { TeamSize } from '../../src/shared/types.js';
import { normalizeRoomCode, parseClientMessage, sanitizeNickname } from '../../src/shared/validation.js';
import { WEAPONS, computeWeaponDamage } from '../../src/shared/weapons.js';

describe('Map geometry, spawns, sightlines, ramps, and gates', () => {
  for (const def of MAP_LIST) {
    for (const size of [1, 3] as TeamSize[]) {
      const label = `${def.id} (${size === 1 ? 'small 1v1/2v2' : 'full 3v3/4v4'})`;
      const cluster = size === 1 ? 'small' : 'full';
      const cmap = getCompiledMap(def, size);

      it(`${label}: has >= 4 non-overlapping starts per team plus alternates, clear of walls`, () => {
        for (const team of [0, 1] as const) {
          const primaries = def.spawns.filter((s) => s.team === team && s.cluster === cluster && !s.alternate);
          const alts = def.spawns.filter((s) => s.team === team && s.cluster === cluster && s.alternate);
          assert.ok(primaries.length >= 4, `Expected >=4 primary spawns for team ${team} on ${label}`);
          assert.ok(alts.length >= 2, `Expected >=2 alternate spawns for team ${team} on ${label}`);

          const all = [...primaries, ...alts];
          for (let i = 0; i < all.length; i++) {
            const s = all[i];
            assert.ok(
              s.x > def.bounds.minX + PLAYER_RADIUS + 0.2 && s.x < def.bounds.maxX - PLAYER_RADIUS - 0.2,
              `Spawn out of X bounds on ${label}: (${s.x}, ${s.z})`
            );
            assert.ok(
              s.z > def.bounds.minZ + PLAYER_RADIUS + 0.2 && s.z < def.bounds.maxZ - PLAYER_RADIUS - 0.2,
              `Spawn out of Z bounds on ${label}: (${s.x}, ${s.z})`
            );
            assert.ok(
              hasHeadroom(cmap, s.x, s.y, s.z, PLAYER_HEIGHT, PLAYER_RADIUS),
              `Spawn inside obstacle or low headroom on ${label}: (${s.x}, ${s.y}, ${s.z})`
            );
            for (let j = i + 1; j < all.length; j++) {
              const dist = Math.hypot(all[i].x - all[j].x, all[i].z - all[j].z);
              assert.ok(dist >= PLAYER_RADIUS * 2 + 0.5, `Overlapping spawns on ${label}: ${i} & ${j} (${dist.toFixed(2)}m)`);
            }
          }
        }
      });

      it(`${label}: has ZERO direct line-of-sight between starting team clusters`, () => {
        const t0 = def.spawns.filter((s) => s.team === 0 && s.cluster === cluster && !s.alternate);
        const t1 = def.spawns.filter((s) => s.team === 1 && s.cluster === cluster && !s.alternate);
        for (const a of t0) {
          for (const b of t1) {
            const vis = hasLineOfSight(
              cmap,
              a.x,
              a.y + getEyeHeight(false),
              a.z,
              b.x,
              b.y + getEyeHeight(false),
              b.z
            );
            assert.equal(
              vis,
              false,
              `Direct spawn sightline found on ${label}: (${a.x},${a.z}) -> (${b.x},${b.z})`
            );
          }
        }
      });

      it(`${label}: connects Team 0 to Team 1 via >= 2 walkable paths (BFS grid)`, () => {
        const step = 1.0;
        const t0 = def.spawns.find((s) => s.team === 0 && s.cluster === cluster && !s.alternate)!;
        const t1 = def.spawns.find((s) => s.team === 1 && s.cluster === cluster && !s.alternate)!;

        const key = (ix: number, iz: number) => `${ix},${iz}`;
        const toCell = (x: number, z: number): [number, number] => [Math.round(x / step), Math.round(z / step)];
        const isWalkable = (ix: number, iz: number): boolean => {
          const x = ix * step;
          const z = iz * step;
          if (x < def.bounds.minX + 0.6 || x > def.bounds.maxX - 0.6) return false;
          if (z < def.bounds.minZ + 0.6 || z > def.bounds.maxZ - 0.6) return false;
          // Try floor y=0 and elevated ramp/terrace height
          const y0 = getSupportHeight(cmap, x, z, 0, PLAYER_RADIUS);
          if (hasHeadroom(cmap, x, y0, z, PLAYER_HEIGHT, PLAYER_RADIUS)) return true;
          return false;
        };

        const bfs = (blockedZ?: [number, number]) => {
          const start = toCell(t0.x, t0.z);
          const goal = toCell(t1.x, t1.z);
          const visited = new Set<string>([key(start[0], start[1])]);
          const q: Array<[number, number]> = [start];
          while (q.length > 0) {
            const [cx, cz] = q.shift()!;
            if (cx === goal[0] && cz === goal[1]) return true;
            for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
              const nx = cx + dx;
              const nz = cz + dz;
              const k = key(nx, nz);
              if (visited.has(k)) continue;
              if (blockedZ && nx === 0 && nz * step >= blockedZ[0] && nz * step <= blockedZ[1]) continue;
              if (isWalkable(nx, nz)) {
                visited.add(k);
                q.push([nx, nz]);
              }
            }
          }
          return false;
        };

        assert.equal(bfs(), true, `No walkable path from Cyan to Amber on ${label}`);
        // Confirm at least two separated routes across the midline (block south half OR north half)
        const northOpen = bfs([0, def.bounds.maxZ]);
        const southOpen = bfs([def.bounds.minZ, 0]);
        assert.equal(northOpen, true, `Expected connected north route on ${label}`);
        assert.equal(southOpen, true, `Expected connected south route on ${label}`);
      });

      it(`${label}: ramps traverse smoothly up and down without snagging`, () => {
        for (const r of def.ramps) {
          // Skip ramps behind small-team gates when checking small mode
          if (size === 1 && r.id?.startsWith('terrace_ramp')) continue;
          const startDist = (r.dir === '+x' || r.dir === '-x' ? r.w : r.d) * 0.5 + 1.0;
          const vx = r.dir === '+x' ? -1 : r.dir === '-x' ? 1 : 0;
          const vz = r.dir === '+z' ? -1 : r.dir === '-z' ? 1 : 0;
          const state: MoveState = {
            x: r.x + vx * startDist,
            y: r.yLow,
            z: r.z + vz * startDist,
            vx: 0, vy: 0, vz: 0, grounded: true, crouching: false, sprinting: false,
          };
          const yaw = r.dir === '+x' ? -Math.PI / 2 : r.dir === '-x' ? Math.PI / 2 : r.dir === '+z' ? Math.PI : 0;
          // Walk forward across the ramp for 2.2 seconds
          for (let i = 0; i < 66; i++) {
            stepPlayerMovement(cmap, state, { mx: 0, mz: 1, yaw, jumpPressed: false, sprintHeld: false, crouchHeld: false, adsHeld: false }, SERVER_DT);
          }
          assert.ok(
            state.y >= r.yHigh - 0.15,
            `Failed to climb ramp ${r.id} on ${label}: reached y=${state.y.toFixed(2)}, expected >= ${(r.yHigh - 0.15).toFixed(2)}`
          );
          // Turn around and walk back down
          const backYaw = yaw + Math.PI;
          for (let i = 0; i < 75; i++) {
            stepPlayerMovement(cmap, state, { mx: 0, mz: 1, yaw: backYaw, jumpPressed: false, sprintHeld: false, crouchHeld: false, adsHeld: false }, SERVER_DT);
          }
          assert.ok(
            state.y <= r.yLow + 0.15,
            `Failed to descend ramp ${r.id} on ${label}: y=${state.y.toFixed(2)}`
          );
        }
      });

      it(`${label}: has ZERO one-way drop traps and ZERO ramp side-snagging`, () => {
        // 1. 0.5m multi-level reachability check: every reachable cell must have a return path to Team 0 spawn
        const step = 0.5;
        const levels = new Set<number>([0]);
        for (const b of cmap.solidBoxes) {
          if (b.maxY > 0.2 && b.maxY < 6.0) levels.add(Math.round(b.maxY * 100) / 100);
        }
        for (const r of cmap.ramps) levels.add(Math.round(r.yHigh * 100) / 100);
        const levelList = Array.from(levels).sort((a, b) => a - b);

        type Node = { ix: number; iz: number; y: number; key: string };
        const nodes = new Map<string, Node>();
        const cellNodes = new Map<string, Node[]>();
        const minX = Math.ceil(def.bounds.minX / step) + 1;
        const maxX = Math.floor(def.bounds.maxX / step) - 1;
        const minZ = Math.ceil(def.bounds.minZ / step) + 1;
        const maxZ = Math.floor(def.bounds.maxZ / step) - 1;

        for (let ix = minX; ix <= maxX; ix++) {
          for (let iz = minZ; iz <= maxZ; iz++) {
            const x = ix * step;
            const z = iz * step;
            if (x < def.bounds.minX + PLAYER_RADIUS || x > def.bounds.maxX - PLAYER_RADIUS) continue;
            if (z < def.bounds.minZ + PLAYER_RADIUS || z > def.bounds.maxZ - PLAYER_RADIUS) continue;
            const hs: number[] = [];
            for (const ly of levelList) {
              const sy = getSupportHeight(cmap, x, z, ly, PLAYER_RADIUS);
              if (Math.abs(sy - ly) <= 0.35 && hasHeadroom(cmap, x, sy, z, PLAYER_HEIGHT, PLAYER_RADIUS)) {
                if (!hs.some((v) => Math.abs(v - sy) < 0.25)) hs.push(sy);
              }
            }
            for (const r of cmap.ramps) {
              if (x >= r.x - r.w * 0.5 && x <= r.x + r.w * 0.5 && z >= r.z - r.d * 0.5 && z <= r.z + r.d * 0.5) {
                for (const ly of [r.yLow, r.yHigh]) {
                  const sy = getSupportHeight(cmap, x, z, ly, PLAYER_RADIUS);
                  if (hasHeadroom(cmap, x, sy, z, PLAYER_HEIGHT, PLAYER_RADIUS) && !hs.some((v) => Math.abs(v - sy) < 0.25)) {
                    hs.push(sy);
                  }
                }
              }
            }
            const list: Node[] = [];
            for (const h of hs) {
              const k = `${ix},${iz},${Math.round(h * 10)}`;
              const n: Node = { ix, iz, y: h, key: k };
              nodes.set(k, n);
              list.push(n);
            }
            if (list.length > 0) cellNodes.set(`${ix},${iz}`, list);
          }
        }

        const adjOut = new Map<string, string[]>();
        const adjIn = new Map<string, string[]>();
        for (const n of nodes.values()) {
          adjOut.set(n.key, []);
          adjIn.set(n.key, []);
        }
        for (const n of nodes.values()) {
          for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const list = cellNodes.get(`${n.ix + dx},${n.iz + dz}`);
            if (!list) continue;
            for (const m of list) {
              if (m.y - n.y <= 1.28) {
                adjOut.get(n.key)!.push(m.key);
                adjIn.get(m.key)!.push(n.key);
              }
            }
          }
        }

        const startSp = def.spawns.find((s) => s.team === 0 && s.cluster === cluster && !s.alternate)!;
        const startKey = `${Math.round(startSp.x / step)},${Math.round(startSp.z / step)},0`;
        const startNode = nodes.get(startKey) ?? cellNodes.get(`${Math.round(startSp.x / step)},${Math.round(startSp.z / step)}`)![0];

        const canReach = new Set<string>([startNode.key]);
        const qF = [startNode.key];
        while (qF.length > 0) {
          const cur = qF.shift()!;
          for (const nxt of adjOut.get(cur)!) {
            if (!canReach.has(nxt)) { canReach.add(nxt); qF.push(nxt); }
          }
        }
        const canReturn = new Set<string>([startNode.key]);
        const qB = [startNode.key];
        while (qB.length > 0) {
          const cur = qB.shift()!;
          for (const prv of adjIn.get(cur)!) {
            if (!canReturn.has(prv)) { canReturn.add(prv); qB.push(prv); }
          }
        }
        const trapped = Array.from(canReach).filter((k) => !canReturn.has(k));
        assert.equal(trapped.length, 0, `Found ${trapped.length} one-way trap cells on ${label}: sample=${trapped.slice(0, 3).join(', ')}`);

        // 2. Walking straight beside every ramp side wall must stay grounded at y=0 (never snag up!)
        for (const r of def.ramps) {
          if (size === 1 && r.id?.startsWith('terrace_ramp')) continue;
          const isX = r.dir === '+x' || r.dir === '-x';
          for (const side of [-1, 1]) {
            const startX = isX ? r.x - r.w * 0.5 - 0.5 : r.x + side * (r.w * 0.5 + 0.38);
            const startZ = isX ? r.z + side * (r.d * 0.5 + 0.38) : r.z - r.d * 0.5 - 0.5;
            if (!hasHeadroom(cmap, startX, 0, startZ, PLAYER_HEIGHT, PLAYER_RADIUS)) continue;
            const yaw = isX ? -Math.PI / 2 : Math.PI;
            const st: MoveState = { x: startX, y: 0, z: startZ, vx: 0, vy: 0, vz: 0, grounded: true, crouching: false, sprinting: false };
            for (let t = 0; t < 40; t++) {
              stepPlayerMovement(cmap, st, { mx: 0, mz: 1, yaw, jumpPressed: false, sprintHeld: true, crouchHeld: false, adsHeld: false }, SERVER_DT);
              assert.ok(st.y <= 0.15, `Ramp side-snag on ${r.id} (${label}, side=${side}): warped to y=${st.y.toFixed(2)}`);
            }
          }
        }
      });
    }

    it(`${def.id}: physical gates toggle properly between 1v1/2v2 and 3v3/4v4`, () => {
      const smallGates = def.boxes.filter((b) => b.gateForSmallTeams);
      assert.ok(smallGates.length >= 2, `Expected physical gates on ${def.id}`);
      const cSmall = getCompiledMap(def, 1);
      const cFull = getCompiledMap(def, 3);
      assert.ok(cSmall.solidBoxes.length > cFull.solidBoxes.length, `Expected more solid boxes (gates) in small mode on ${def.id}`);
    });
  }
});

describe('Shared movement physics', () => {
  const cmap = getCompiledMap(MAPS['net-yard'], 1);

  it('normalizes diagonal movement speed to match cardinal speed', () => {
    const a: MoveState = { x: -16, y: 0, z: 12, vx: 0, vy: 0, vz: 0, grounded: true, crouching: false, sprinting: false };
    const b: MoveState = { x: -16, y: 0, z: 12, vx: 0, vy: 0, vz: 0, grounded: true, crouching: false, sprinting: false };
    for (let i = 0; i < 20; i++) {
      stepPlayerMovement(cmap, a, { mx: 0, mz: 1, yaw: 0, jumpPressed: false, sprintHeld: false, crouchHeld: false, adsHeld: false }, SERVER_DT);
      stepPlayerMovement(cmap, b, { mx: 1, mz: 1, yaw: 0, jumpPressed: false, sprintHeld: false, crouchHeld: false, adsHeld: false }, SERVER_DT);
    }
    const distA = Math.hypot(a.x - -16, a.z - 12);
    const distB = Math.hypot(b.x - -16, b.z - 12);
    assert.ok(Math.abs(distA - distB) < 0.08, `Diagonal (${distB.toFixed(2)}) != Cardinal (${distA.toFixed(2)})`);
    assert.ok(distA <= WALK_SPEED * (20 * SERVER_DT) + 0.05);
  });

  it('blocks walking out of bounds and slides along solid walls', () => {
    const s: MoveState = { x: -16, y: 0, z: -17, vx: 0, vy: 0, vz: 0, grounded: true, crouching: false, sprinting: false };
    for (let i = 0; i < 40; i++) {
      stepPlayerMovement(cmap, s, { mx: 1, mz: 1, yaw: 0, jumpPressed: false, sprintHeld: false, crouchHeld: false, adsHeld: false }, SERVER_DT);
    }
    assert.ok(s.z >= cmap.def.bounds.minZ + PLAYER_RADIUS - 0.01);
    assert.ok(s.x > -15, 'Should slide along north wall in +X direction');
  });

  it('cancels sprint while firing and resumes smoothly when fire is released', () => {
    const s: MoveState = { x: -16, y: 0, z: 12, vx: 0, vy: 0, vz: 0, grounded: true, crouching: false, sprinting: false };
    for (let i = 0; i < 15; i++) {
      stepPlayerMovement(cmap, s, { mx: 0, mz: 1, yaw: -Math.PI / 2, jumpPressed: false, sprintHeld: true, crouchHeld: false, adsHeld: false, fireHeld: false }, SERVER_DT);
    }
    assert.equal(s.sprinting, true);
    const sprintSpeed = Math.hypot(s.vx, s.vz);
    for (let i = 0; i < 15; i++) {
      stepPlayerMovement(cmap, s, { mx: 0, mz: 1, yaw: -Math.PI / 2, jumpPressed: false, sprintHeld: true, crouchHeld: false, adsHeld: false, fireHeld: true }, SERVER_DT);
    }
    assert.equal(s.sprinting, false, 'Firing must cancel sprint');
    const fireSpeed = Math.hypot(s.vx, s.vz);
    assert.ok(fireSpeed <= WALK_SPEED + 0.05 && fireSpeed < sprintSpeed - 1.5, `Expected walk speed while firing (sprint=${sprintSpeed.toFixed(2)}, fire=${fireSpeed.toFixed(2)})`);
    stepPlayerMovement(cmap, s, { mx: 0, mz: 1, yaw: -Math.PI / 2, jumpPressed: false, sprintHeld: true, crouchHeld: false, adsHeld: false, fireHeld: false }, SERVER_DT);
    assert.equal(s.sprinting, true, 'Releasing fire while holding sprint should resume sprinting');
  });

  it('slows movement while reloading and glides smoothly past corners without oscillating', () => {
    const s: MoveState = { x: -16, y: 0, z: 12, vx: 0, vy: 0, vz: 0, grounded: true, crouching: false, sprinting: false };
    for (let i = 0; i < 15; i++) {
      stepPlayerMovement(cmap, s, { mx: 0, mz: 1, yaw: -Math.PI / 2, jumpPressed: false, sprintHeld: true, crouchHeld: false, adsHeld: false, reloading: true }, SERVER_DT);
    }
    assert.equal(s.sprinting, false, 'Reloading must cancel sprint');
    const reloadSpeed = Math.hypot(s.vx, s.vz);
    assert.ok(reloadSpeed < WALK_SPEED * 0.82 && reloadSpeed > WALK_SPEED * 0.65, `Expected reload speed ~0.76x walk (got ${reloadSpeed.toFixed(2)})`);

    // Corner glide test: sprint toward corner of center crate on Net Yard (x=0, z=-7.8, w=2.5, d=1.8)
    const c: MoveState = { x: -2.2, y: 0, z: -6.95, vx: 0, vy: 0, vz: 0, grounded: true, crouching: false, sprinting: false };
    let flips = 0;
    let prevDx = 0;
    for (let i = 0; i < 30; i++) {
      const px = c.x;
      stepPlayerMovement(cmap, c, { mx: 0, mz: 1, yaw: -Math.PI / 2, jumpPressed: false, sprintHeld: true, crouchHeld: false, adsHeld: false }, SERVER_DT);
      const dx = c.x - px;
      if (i > 2 && dx * prevDx < -0.01) flips++;
      prevDx = dx;
    }
    assert.ok(flips < 3, `Expected smooth rounded corner glide without oscillation (flips=${flips})`);
  });

  it('jumps cleanly with gravity and blocks standing under low ceiling', () => {
    const s: MoveState = { x: -16, y: 0, z: 0, vx: 0, vy: 0, vz: 0, grounded: true, crouching: false, sprinting: false };
    stepPlayerMovement(cmap, s, { mx: 0, mz: 0, yaw: 0, jumpPressed: true, sprintHeld: false, crouchHeld: false, adsHeld: false }, SERVER_DT);
    assert.ok(s.vy > 0 && !s.grounded);
    let peak = 0;
    for (let i = 0; i < 40; i++) {
      stepPlayerMovement(cmap, s, { mx: 0, mz: 0, yaw: 0, jumpPressed: false, sprintHeld: false, crouchHeld: false, adsHeld: false }, SERVER_DT);
      if (s.y > peak) peak = s.y;
    }
    assert.ok(peak > 1.0 && peak < 1.8);
    assert.equal(s.grounded, true);
    assert.equal(s.y, 0);
  });

  it('prevents walking into the solid tall sides of ramps and detects ground surfaces', () => {
    const mm = getCompiledMap(MAPS['monsoon-market'], 3);
    const r = MAPS['monsoon-market'].ramps.find((x) => x.id === 'ramp_sw_west')!;
    // Approach the ramp perpendicularly from its south side right near the tall end (yHigh=3.0)
    const highX = r.x + r.w * 0.35;
    const startZ = r.z + r.d * 0.5 + 1.5;
    const p: MoveState = { x: highX, y: 0, z: startZ, vx: 0, vy: 0, vz: 0, grounded: true, crouching: false, sprinting: false };
    for (let i = 0; i < 45; i++) {
      stepPlayerMovement(mm, p, { mx: 0, mz: 1, yaw: 0, jumpPressed: false, sprintHeld: true, crouchHeld: false, adsHeld: false }, SERVER_DT);
    }
    assert.ok(p.z >= r.z + r.d * 0.5 + 0.3, `Clipped inside tall side of ${r.id}! p.z=${p.z.toFixed(2)}`);
    assert.equal(p.y, 0);

    // Same check on Relay Ridge central ridge ramp
    const rr = getCompiledMap(MAPS['relay-ridge'], 3);
    const rrRamp = MAPS['relay-ridge'].ramps.find((x) => x.id === 'ridge_ramp_west')!;
    const rp: MoveState = { x: rrRamp.x + rrRamp.w * 0.3, y: 0, z: rrRamp.z + rrRamp.d * 0.5 + 1.4, vx: 0, vy: 0, vz: 0, grounded: true, crouching: false, sprinting: false };
    for (let i = 0; i < 45; i++) {
      stepPlayerMovement(rr, rp, { mx: 0, mz: 1, yaw: 0, jumpPressed: false, sprintHeld: true, crouchHeld: false, adsHeld: false }, SERVER_DT);
    }
    assert.ok(rp.z >= rrRamp.z + rrRamp.d * 0.5 + 0.3, `Clipped inside tall side of ${rrRamp.id}! rp.z=${rp.z.toFixed(2)}`);

    // Tall-side anti-clip check on each of the 3 larger tactical maps
    for (const [mapId, rampId] of [
      ['saltport-yard', 'a_ramp_west'],
      ['saffron-kasbah', 'kasbah_ramp_west'],
      ['drydock-six', 'catwalk_ramp_west'],
    ] as const) {
      const dm = getCompiledMap(MAPS[mapId], 3);
      const dr = MAPS[mapId].ramps.find((x) => x.id === rampId);
      assert.ok(dr, `Missing ramp ${rampId} on ${mapId}`);
      const isX = dr.dir === '+x' || dr.dir === '-x';
      const dp: MoveState = isX
        ? { x: dr.x + dr.w * 0.3, y: 0, z: dr.z + dr.d * 0.5 + 1.4, vx: 0, vy: 0, vz: 0, grounded: true, crouching: false, sprinting: false }
        : { x: dr.x + dr.w * 0.5 + 1.4, y: 0, z: dr.z + dr.d * 0.3, vx: 0, vy: 0, vz: 0, grounded: true, crouching: false, sprinting: false };
      const yaw = isX ? 0 : Math.PI / 2;
      for (let i = 0; i < 45; i++) {
        stepPlayerMovement(dm, dp, { mx: 0, mz: 1, yaw, jumpPressed: false, sprintHeld: true, crouchHeld: false, adsHeld: false }, SERVER_DT);
      }
      const distOut = isX ? dp.z - (dr.z + dr.d * 0.5) : dp.x - (dr.x + dr.w * 0.5);
      assert.ok(distOut >= 0.3, `Clipped inside tall side of ${rampId} on ${mapId}! distOut=${distOut.toFixed(2)}`);
    }

    // Surface material lookup
    assert.equal(getGroundSurface(rr, -20, 0, 0), 'grass');
    assert.equal(getGroundSurface(rr, rrRamp.x, (rrRamp.yLow + rrRamp.yHigh) / 2, rrRamp.z), 'concrete');
    assert.equal(getGroundSurface(mm, 0, 0, 8), 'sandstone');
    assert.equal(getGroundSurface(cmap, -16, 0, 0), 'concrete');
  });

  it('never leaves player stuck inside any solid box when sprinting into obstacles on all maps', () => {
    for (const def of MAP_LIST) {
      for (const sz of [1, 3] as TeamSize[]) {
        const m = getCompiledMap(def, sz);
        for (const b of def.boxes) {
          if (b.solid === false || b.y > 0.1 || b.h < 1.0) continue;
          if (b.gateForSmallTeams && sz > 2) continue;
          // Skip outer perimeter boundary walls whose west face sits outside arena bounds
          if (b.x - b.w * 0.5 < def.bounds.minX) continue;
          // Start just outside west face and sprint directly east into it
          const p: MoveState = { x: b.x - b.w * 0.5 - 1.2, y: 0, z: b.z, vx: 0, vy: 0, vz: 0, grounded: true, crouching: false, sprinting: false };
          if (!hasHeadroom(m, p.x, 0, p.z, PLAYER_HEIGHT, PLAYER_RADIUS)) continue;
          for (let i = 0; i < 30; i++) {
            stepPlayerMovement(m, p, { mx: 0, mz: 1, yaw: -Math.PI / 2, jumpPressed: false, sprintHeld: true, crouchHeld: false, adsHeld: false }, SERVER_DT);
          }
          // Standing cleanly ON TOP of a balcony/platform reached via a flush ramp is not penetration
          if (p.y >= b.y + b.h - 0.05) continue;
          const insideX = p.x + PLAYER_RADIUS > b.x - b.w * 0.5 + 0.02 && p.x - PLAYER_RADIUS < b.x + b.w * 0.5 - 0.02;
          const insideZ = p.z + PLAYER_RADIUS > b.z - b.d * 0.5 + 0.02 && p.z - PLAYER_RADIUS < b.z + b.d * 0.5 - 0.02;
          assert.equal(
            insideX && insideZ,
            false,
            `Player penetrated solid box on ${def.id} (sz=${sz}, ${b.id ?? `${b.x},${b.z}`}): p=(${p.x.toFixed(2)}, ${p.z.toFixed(2)})`
          );
        }
      }
    }
  });

  it('stops crisply on release and preserves forward slide in tight opposing-wall lanes', () => {
    const emptyMap = {
      def: {
        ...MAP_LIST[0],
        bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 },
        spawns: [],
        boxes: [],
        ramps: [],
      },
      teamSize: 1 as TeamSize,
      solidBoxes: [],
      sightBoxes: [],
      ramps: [],
      rampTris: [],
    };

    // 1. Crisp stopping friction: sprinting at 8.6 m/s stops within ~0.35 s (11 ticks)
    const p: MoveState = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: -8.6, grounded: true, crouching: false, sprinting: true };
    for (let i = 0; i < 11; i++) {
      stepPlayerMovement(emptyMap, p, { mx: 0, mz: 0, yaw: 0, jumpPressed: false, sprintHeld: false, crouchHeld: false, adsHeld: false }, SERVER_DT);
    }
    assert.ok(Math.hypot(p.vx, p.vz) < 0.05, `Expected crisp sprint stop within ~0.37s, got speed=${Math.hypot(p.vx, p.vz).toFixed(2)}`);

    // 2. Narrow corridor (0.76m gap, exact player diameter) with opposing walls: forward velocity stays strong!
    const laneMap = {
      ...emptyMap,
      solidBoxes: [
        { minX: -2.38, maxX: -0.38, minY: 0, maxY: 3, minZ: -10, maxZ: 10 },
        { minX: 0.38, maxX: 2.38, minY: 0, maxY: 3, minZ: -10, maxZ: 10 },
      ],
    };
    const runner: MoveState = { x: 0, y: 0, z: 5, vx: 1.5, vy: 0, vz: -8.0, grounded: true, crouching: false, sprinting: true };
    for (let i = 0; i < 6; i++) {
      stepPlayerMovement(laneMap, runner, { mx: 0, mz: 1, yaw: 0, jumpPressed: false, sprintHeld: true, crouchHeld: false, adsHeld: false }, SERVER_DT);
    }
    assert.ok(runner.vz < -7.0, `Expected forward corridor speed preserved, got vz=${runner.vz.toFixed(2)}`);
    assert.ok(Math.abs(runner.x) < 0.05, `Expected player centered in lane, got x=${runner.x.toFixed(2)}`);

    // 3. Overhead floating ramp blocks upward jump head clipping
    const overheadMap = {
      ...emptyMap,
      ramps: [
        { id: 'over', x: 0, z: 0, w: 4, d: 6, yLow: 2.2, yHigh: 3.0, dir: '+z' as const, mat: 'metal' as const },
      ],
    };
    const jumper: MoveState = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, grounded: true, crouching: false, sprinting: false };
    stepPlayerMovement(overheadMap, jumper, { mx: 0, mz: 0, yaw: 0, jumpPressed: true, sprintHeld: false, crouchHeld: false, adsHeld: false }, SERVER_DT);
    for (let i = 0; i < 15; i++) {
      stepPlayerMovement(overheadMap, jumper, { mx: 0, mz: 0, yaw: 0, jumpPressed: false, sprintHeld: false, crouchHeld: false, adsHeld: false }, SERVER_DT);
      assert.ok(jumper.y + PLAYER_HEIGHT <= 2.6 - 0.17, `Jumper clipped through overhead ramp underside: headY=${(jumper.y + PLAYER_HEIGHT).toFixed(2)}`);
    }
  });
});

describe('Weapons and protocol validation', () => {
  it('matches exact specified weapon tuning values and balanced TTK roles', () => {
    assert.equal(WEAPONS.carbine.bodyDamage, 25);
    assert.equal(WEAPONS.carbine.rpm, 600);
    assert.equal(WEAPONS.carbine.magSize, 30);

    assert.equal(WEAPONS.smg.bodyDamage, 18);
    assert.equal(WEAPONS.smg.rpm, 800);
    assert.equal(WEAPONS.smg.magSize, 32);

    assert.equal(WEAPONS.shotgun.pellets, 8);
    assert.equal(WEAPONS.shotgun.bodyDamage, 13);
    assert.equal(WEAPONS.shotgun.magSize, 6);
    assert.equal(WEAPONS.shotgun.fireIntervalSec, 0.85);

    assert.equal(WEAPONS.sniper.bodyDamage, 78);
    assert.equal(WEAPONS.sniper.headMultiplier, 2.0);
    assert.equal(WEAPONS.sniper.magSize, 5);
    assert.equal(WEAPONS.sniper.fireIntervalSec, 1.3);

    assert.equal(WEAPONS.pistol.bodyDamage, 22);
    assert.equal(WEAPONS.pistol.magSize, 12);

    // Balance invariants: no single weapon dominates every range
    const sniperBodyClose = computeWeaponDamage(WEAPONS.sniper, 15, false);
    const sniperHeadLong = computeWeaponDamage(WEAPONS.sniper, 70, true);
    assert.ok(sniperBodyClose < 100, `Sniper must NOT 1-shot body kill (got ${sniperBodyClose})`);
    assert.ok(sniperHeadLong >= 100, `Sniper headshot must 1-shot kill at long range (got ${sniperHeadLong})`);
    assert.equal(WEAPONS.sniper.bodyDamage + WEAPONS.pistol.bodyDamage, 100, 'Sniper body + Pistol finisher should total 100');
    assert.ok(WEAPONS.sniper.moveSpeedMult < WEAPONS.carbine.moveSpeedMult);
    assert.ok(WEAPONS.sniper.hipSpreadRad > WEAPONS.carbine.hipSpreadRad * 4);
    assert.ok(WEAPONS.sniper.moveSpreadAddRad > WEAPONS.carbine.moveSpreadAddRad * 2);

    // SMG beats Carbine up close on raw RPM DPS, loses sharply at long range
    const smgCloseDps = WEAPONS.smg.bodyDamage * (WEAPONS.smg.rpm / 60);
    const carbineCloseDps = WEAPONS.carbine.bodyDamage * (WEAPONS.carbine.rpm / 60);
    assert.ok(smgCloseDps <= carbineCloseDps * 1.05 && WEAPONS.smg.moveSpeedMult > WEAPONS.carbine.moveSpeedMult);
    assert.ok(computeWeaponDamage(WEAPONS.smg, 35, false) < computeWeaponDamage(WEAPONS.carbine, 35, false) * 0.5);
    assert.ok(computeWeaponDamage(WEAPONS.shotgun, 22, false) < computeWeaponDamage(WEAPONS.carbine, 22, false) * 0.4);
    assert.ok(computeWeaponDamage(WEAPONS.smg, 32, false) < computeWeaponDamage(WEAPONS.smg, 5, false));
  });

  it('validates room codes, nicknames, and rejects malformed/wrong-version messages', () => {
    assert.equal(normalizeRoomCode('ab3cd4'), 'AB3CD4');
    assert.equal(normalizeRoomCode('AB0CD4'), null); // 0 forbidden
    assert.equal(normalizeRoomCode('ABICD4'), null); // I forbidden
    assert.equal(normalizeRoomCode('ABOCD4'), null); // O forbidden
    assert.equal(normalizeRoomCode('AB1CD4'), null); // 1 forbidden
    for (const bad of ['0', 'O', '1', 'I']) {
      assert.equal(ROOM_CODE_ALPHABET.includes(bad), false);
    }
    assert.equal(sanitizeNickname('  <b>Ace</b>  '), 'bAce/b');
    assert.equal(sanitizeNickname('   '), null);
    assert.equal(parseClientMessage({ v: 99, t: 'ping', cid: 1 }).ok, false);
    assert.equal(parseClientMessage({ v: 1, t: 'input', seq: -1 }).ok, false);
    const subTick = parseClientMessage({
      v: 1, t: 'input', seq: 1, mx: 0, mz: 0, yaw: 0, pitch: 0,
      flags: 0, jEdge: 0, rEdge: 0, fEdge: 0, slot: 0, rTick: 142.375,
    });
    assert.equal(subTick.ok, true);
    if (subTick.ok && subTick.msg.t === 'input') {
      assert.equal(subTick.msg.rTick, 142.38, 'Sub-tick rTick should be rounded cleanly to 0.01');
    }
  });
});

describe('Optimized multi-zone player hitboxes', () => {
  it('eliminates diagonal cube corner bloat on head and legs and classifies zones accurately', () => {
    const out: PlayerHitResult = { dist: Infinity, zone: 'torso' };
    // Player standing at origin facing -Z (yaw=0)

    // 1. Center head shot hits head sphere
    assert.equal(raycastPlayerHitbox(0, 1.64, -5, 0, 0, 1, 20, 0, 0, 0, 0, false, out), true);
    assert.equal(out.zone, 'head');

    // 2. Old head AABB corner at (0.20, 1.64, -0.20) is OUTSIDE sphere radius 0.195 (dist=0.283) — must MISS!
    const diagX = 0.20;
    const diagZ = -0.20;
    const len = Math.hypot(1, 1);
    const dx = -1 / len;
    const dz = -1 / len;
    assert.equal(
      raycastPlayerHitbox(diagX + 5 * (1 / len), 1.64, diagZ + 5 * (1 / len), dx, 0, dz, 20, 0, 0, 0, 0, false, out),
      false,
      'Old floating square corner around head must miss!'
    );

    // 3. Upper chest (y=1.40) is torso, NOT a fake headshot (old HEAD_HEIGHT=0.40 started at y=1.38!)
    assert.equal(raycastPlayerHitbox(0, 1.40, -5, 0, 0, 1, 20, 0, 0, 0, 0, false, out), true);
    assert.equal(out.zone, 'torso');

    // 4. Legs (y=0.40) hit legs zone and deal 0.78x damage
    assert.equal(raycastPlayerHitbox(0, 0.40, -5, 0, 0, 1, 20, 0, 0, 0, 0, false, out), true);
    assert.equal(out.zone, 'legs');
    assert.equal(computeWeaponDamage(WEAPONS.carbine, 10, 'legs'), 20);
    assert.equal(computeWeaponDamage(WEAPONS.sniper, 10, 'legs'), 61);
    assert.equal(computeWeaponDamage(WEAPONS.sniper, 10, 'torso'), 78);
    assert.equal(computeWeaponDamage(WEAPONS.sniper, 10, 'head'), 156);

    // 5. Legs diagonal corner outside r=0.25 (old BODY_HALF_W=0.34 -> 0.48 diagonal!) must MISS!
    assert.equal(raycastPlayerHitbox(0.30, 0.40, -5, 0, 0, 1, 20, 0, 0, 0, 0, false, out), false);

    // 6. Crouched head aligns with crouched visual model (y=1.10, shifted forward z=-0.15)
    assert.equal(raycastPlayerHitbox(0, 1.12, -5, 0, 0, 1, 20, 0, 0, 0, 0, true, out), true);
    assert.equal(out.zone, 'head');
    assert.ok(Math.abs(out.dist - (5 - 0.15 - 0.185)) < 0.04, `Expected crouched head shifted forward (dist=${out.dist.toFixed(3)})`);
    // Shooting way above crouched helmet misses cleanly
    assert.equal(raycastPlayerHitbox(0, 1.48, -5, 0, 0, 1, 20, 0, 0, 0, 0, true, out), false);
  });

  it('orients torso OBB with player yaw (wide shoulder-to-shoulder, slim front-to-back)', () => {
    const out: PlayerHitResult = { dist: Infinity, zone: 'torso' };
    // Facing -Z (yaw=0): wide along X (0.30 halfW), slim along Z (0.19 halfD)
    // Shoot from +X along -X past chest front at z=-0.26 -> MISSES slim front!
    assert.equal(raycastPlayerHitbox(5, 1.15, -0.26, -1, 0, 0, 20, 0, 0, 0, 0, false, out), false);
    // Rotate player 90 deg (yaw = Math.PI/2, now facing -X): shoulders span along Z!
    // Same ray at z=-0.26 now hits the soldier's shoulder!
    assert.equal(raycastPlayerHitbox(5, 1.15, -0.26, -1, 0, 0, 20, 0, 0, 0, Math.PI / 2, false, out), true);
    assert.equal(out.zone, 'torso');
    // Broad-phase rejects target behind shooter and beyond maxDist
    assert.equal(raycastPlayerHitbox(0, 1.15, -5, 0, 0, -1, 20, 0, 0, 0, 0, false, out), false);
    assert.equal(raycastPlayerHitbox(0, 1.15, -5, 0, 0, 1, 4.0, 0, 0, 0, 0, false, out), false);
  });

  it('snaps world decals to true surface normals and rejects mid-air points', () => {
    const m = getCompiledMap(MAPS['net-yard'], 1);
    const n: [number, number, number] = [0, 0, 0];
    // Floor hit at (0, 0, 12.6) shooting slightly downward
    assert.equal(findWorldSurfaceNormal(m, 0, 0, 12.6, 1, -0.3, 0, n), true);
    assert.deepEqual(n, [0, 1, 0]);
    // Mid-air point well away from all walls/floor must return false (never float a decal!)
    assert.equal(findWorldSurfaceNormal(m, -10, 3.0, 12.6, 1, 0, 0, n), false);
    // West face of Net Yard center crate (x=0, w=2.5 -> minX=-1.25, z=-7.8, y=0..1.5)
    assert.equal(findWorldSurfaceNormal(m, -1.25, 0.8, -7.8, 0.9, 0, 0.4, n), true);
    assert.deepEqual(n, [-1, 0, 0]);
  });
});

describe('Free-For-All safe random spawn pools', () => {
  for (const def of MAP_LIST) {
    it(`${def.id}: generates >= 24 open, flat, obstacle-free FFA spawns (no tight spots or ramps)`, () => {
      const m = getCompiledMap(def, 4);
      const pool = getSafeFfaSpawns(m);
      assert.ok(pool.length >= 24, `Expected >= 24 safe FFA spawns on ${def.id}, got ${pool.length}`);
      for (const sp of pool) {
        assert.ok(sp.x > def.bounds.minX + 1.5 && sp.x < def.bounds.maxX - 1.5);
        assert.ok(sp.z > def.bounds.minZ + 1.5 && sp.z < def.bounds.maxZ - 1.5);
        assert.equal(
          hasHeadroom(m, sp.x, sp.y, sp.z, PLAYER_HEIGHT + 0.15, 1.05),
          true,
          `FFA spawn too close to obstacle/tight spot on ${def.id}: (${sp.x}, ${sp.y}, ${sp.z})`
        );
        for (const r of m.ramps) {
          const onRamp =
            sp.x >= r.x - r.w * 0.5 - 0.8 &&
            sp.x <= r.x + r.w * 0.5 + 0.8 &&
            sp.z >= r.z - r.d * 0.5 - 0.8 &&
            sp.z <= r.z + r.d * 0.5 + 0.8;
          assert.equal(onRamp, false, `FFA spawn on/next to ramp ${r.id} on ${def.id}: (${sp.x}, ${sp.z})`);
        }
      }
    });
  }
});
