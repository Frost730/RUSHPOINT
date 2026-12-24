import { LEG_DAMAGE_MULT } from './constants.js';
import type { PrimaryWeaponId, WeaponId } from './types.js';

export type HitZone = 'head' | 'torso' | 'legs';

export interface WeaponStats {
  id: WeaponId;
  name: string;
  shortName: string;
  slot: 'primary' | 'secondary';
  automatic: boolean;
  bodyDamage: number;
  headMultiplier: number;
  rpm: number;
  fireIntervalSec: number;
  pellets: number;
  magSize: number;
  reloadSec: number;
  rangeFalloffStart: number;
  rangeFalloffEnd: number;
  minDamageMult: number;
  maxRange: number;
  hipSpreadRad: number;
  adsSpreadRad: number;
  moveSpreadAddRad: number;
  recoilPitchRad: number;
  recoilYawRad: number;
  recoilRecoveryRate: number;
  adsFovMult: number;
  adsTimeSec: number;
  moveSpeedMult: number;
  swapInSec: number;
  accentColor: string;
}

export const PRIMARY_WEAPONS: PrimaryWeaponId[] = ['carbine', 'smg', 'shotgun', 'sniper'];

export const WEAPONS: Record<WeaponId, WeaponStats> = {
  carbine: {
    id: 'carbine',
    name: 'Harbor Carbine',
    shortName: 'CARBINE',
    slot: 'primary',
    automatic: true,
    bodyDamage: 25,
    headMultiplier: 1.5, // 38 HS (3 HS or 4 body shots)
    rpm: 600,
    fireIntervalSec: 60 / 600, // 0.100s
    pellets: 1,
    magSize: 30,
    reloadSec: 1.90,
    rangeFalloffStart: 28,
    rangeFalloffEnd: 58,
    minDamageMult: 0.74,
    maxRange: 135,
    hipSpreadRad: 0.016,
    adsSpreadRad: 0.0028,
    moveSpreadAddRad: 0.013,
    recoilPitchRad: 0.017,
    recoilYawRad: 0.007,
    recoilRecoveryRate: 8.5,
    adsFovMult: 0.76,
    adsTimeSec: 0.16,
    moveSpeedMult: 0.98,
    swapInSec: 0.30,
    accentColor: '#F26419',
  },
  smg: {
    id: 'smg',
    name: 'Skiff SMG',
    shortName: 'SMG',
    slot: 'primary',
    automatic: true,
    bodyDamage: 18,
    headMultiplier: 1.5, // 27 HS (4 HS in 0.225s close!)
    rpm: 800,
    fireIntervalSec: 60 / 800, // 0.075s
    pellets: 1,
    magSize: 32,
    reloadSec: 1.48,
    rangeFalloffStart: 13,
    rangeFalloffEnd: 34,
    minDamageMult: 0.46,
    maxRange: 95,
    hipSpreadRad: 0.019,
    adsSpreadRad: 0.007,
    moveSpreadAddRad: 0.005, // nimble run-and-gun CQB edge!
    recoilPitchRad: 0.011,
    recoilYawRad: 0.008,
    recoilRecoveryRate: 10.5,
    adsFovMult: 0.85,
    adsTimeSec: 0.11,
    moveSpeedMult: 1.08,
    swapInSec: 0.22,
    accentColor: '#22B8CF',
  },
  shotgun: {
    id: 'shotgun',
    name: 'Breach Pump',
    shortName: 'SHOTGUN',
    slot: 'primary',
    automatic: false,
    bodyDamage: 13, // 8 pellets = 104 max point-blank only
    headMultiplier: 1.35, // 18/pellet
    rpm: 70.588,
    fireIntervalSec: 0.850, // exact 850 ms pump delay
    pellets: 8,
    magSize: 6,
    reloadSec: 2.20,
    rangeFalloffStart: 7,
    rangeFalloffEnd: 20,
    minDamageMult: 0.28,
    maxRange: 50,
    hipSpreadRad: 0.070,
    adsSpreadRad: 0.048,
    moveSpreadAddRad: 0.009,
    recoilPitchRad: 0.055,
    recoilYawRad: 0.016,
    recoilRecoveryRate: 6.5,
    adsFovMult: 0.88,
    adsTimeSec: 0.17,
    moveSpeedMult: 0.99,
    swapInSec: 0.34,
    accentColor: '#F59F00',
  },
  sniper: {
    id: 'sniper',
    name: 'Tidebolt SR',
    shortName: 'SNIPER',
    slot: 'primary',
    automatic: false,
    bodyDamage: 78, // NOT a cheesy 1-shot-body-kill! Leaves 22 HP (perfect Pistol finisher!)
    headMultiplier: 2.0, // 156 HS — clean instant OSK at any range!
    rpm: 46.15,
    fireIntervalSec: 1.30, // deliberate bolt-action cadence
    pellets: 1,
    magSize: 5,
    reloadSec: 2.65,
    rangeFalloffStart: 68,
    rangeFalloffEnd: 115,
    minDamageMult: 0.88,
    maxRange: 170,
    hipSpreadRad: 0.095, // discourages effortless cross-map noscoping
    adsSpreadRad: 0.0005, // laser pinpoint while scoped!
    moveSpreadAddRad: 0.042, // rewards counter-strafing / holding angles!
    recoilPitchRad: 0.062,
    recoilYawRad: 0.010,
    recoilRecoveryRate: 4.8,
    adsFovMult: 0.38, // crisp 2.6x telescopic zoom
    adsTimeSec: 0.26,
    moveSpeedMult: 0.86, // heaviest weapon — flankers punish campers
    swapInSec: 0.42,
    accentColor: '#48CAE4',
  },
  pistol: {
    id: 'pistol',
    name: 'Signal Pistol',
    shortName: 'PISTOL',
    slot: 'secondary',
    automatic: false,
    bodyDamage: 22, // pairs with Sniper 78+22 = 100 combo!
    headMultiplier: 1.5, // 33 HS
    rpm: 387,
    fireIntervalSec: 0.155,
    pellets: 1,
    magSize: 12,
    reloadSec: 1.25,
    rangeFalloffStart: 18,
    rangeFalloffEnd: 42,
    minDamageMult: 0.55,
    maxRange: 100,
    hipSpreadRad: 0.016,
    adsSpreadRad: 0.005,
    moveSpreadAddRad: 0.008,
    recoilPitchRad: 0.022,
    recoilYawRad: 0.007,
    recoilRecoveryRate: 9.5,
    adsFovMult: 0.88,
    adsTimeSec: 0.11,
    moveSpeedMult: 1.09,
    swapInSec: 0.18,
    accentColor: '#E9C46A',
  },
};

export function computeWeaponDamage(
  weapon: WeaponStats,
  distance: number,
  hit: boolean | HitZone
): number {
  let falloff = 1;
  if (distance > weapon.rangeFalloffStart) {
    const span = Math.max(1, weapon.rangeFalloffEnd - weapon.rangeFalloffStart);
    const t = Math.min(1, (distance - weapon.rangeFalloffStart) / span);
    falloff = 1 - t * (1 - weapon.minDamageMult);
  }
  const zoneMult =
    hit === true || hit === 'head'
      ? weapon.headMultiplier
      : hit === 'legs'
        ? LEG_DAMAGE_MULT
        : 1.0;
  const base = weapon.bodyDamage * falloff * zoneMult;
  return Math.max(1, Math.round(base));
}

// Fast deterministic PRNG (Mulberry32) for pellet spreads
export function hashRand(seed: number): number {
  let t = (seed + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function getForwardVector(yaw: number, pitch: number): [number, number, number] {
  const cosP = Math.cos(pitch);
  return [
    -Math.sin(yaw) * cosP,
    Math.sin(pitch),
    -Math.cos(yaw) * cosP,
  ];
}

export function applySpread(
  yaw: number,
  pitch: number,
  spreadRad: number,
  seed: number,
  pelletIndex: number,
  totalPellets: number
): [number, number, number] {
  const [fx, fy, fz] = getForwardVector(yaw, pitch);
  if (spreadRad <= 0.0001) return [fx, fy, fz];

  // Right vector = normalize(forward x up)
  let rx = Math.cos(yaw);
  let rz = -Math.sin(yaw);
  // Up vector = right x forward
  const ux = -Math.sin(yaw) * Math.sin(pitch);
  const uy = Math.cos(pitch);
  const uz = -Math.cos(yaw) * Math.sin(pitch);

  let angle: number;
  let radius: number;
  if (totalPellets > 1) {
    // Ring + center pattern for consistent shotgun feel with slight jitter
    if (pelletIndex === 0) {
      angle = hashRand(seed) * Math.PI * 2;
      radius = hashRand(seed + 11) * spreadRad * 0.25;
    } else {
      const baseAngle = ((pelletIndex - 1) / (totalPellets - 1)) * Math.PI * 2;
      angle = baseAngle + (hashRand(seed + pelletIndex * 17) - 0.5) * 0.45;
      radius = (0.45 + 0.55 * hashRand(seed + pelletIndex * 31)) * spreadRad;
    }
  } else {
    angle = hashRand(seed + 3) * Math.PI * 2;
    radius = Math.sqrt(hashRand(seed + 7)) * spreadRad;
  }

  const sx = Math.cos(angle) * radius;
  const sy = Math.sin(angle) * radius;
  const dx = fx + rx * sx + ux * sy;
  const dy = fy + uy * sy;
  const dz = fz + rz * sx + uz * sy;
  const invLen = 1 / Math.hypot(dx, dy, dz);
  return [dx * invLen, dy * invLen, dz * invLen];
}

export const WEAPON_INDEX: Record<WeaponId, number> = {
  carbine: 0,
  smg: 1,
  shotgun: 2,
  sniper: 3,
  pistol: 4,
};

export const INDEX_TO_WEAPON: WeaponId[] = ['carbine', 'smg', 'shotgun', 'sniper', 'pistol'];
