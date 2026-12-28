import { MathUtils } from 'three';
import { SNAPSHOT_RATE, WALK_SPEED, wrapAngle } from '../shared/constants.js';
import type { WeaponId } from '../shared/types.js';
import { WEAPONS } from '../shared/weapons.js';

const { clamp, damp, lerp, smoothstep } = MathUtils;

// Rise, hold, return. Both ends and the changes of direction have zero velocity.
export function stroke(t: number, start: number, open: number, close: number, end: number): number {
  return smoothstep(t, start, open) - smoothstep(t, close, end);
}

export interface WeaponFrame {
  ads: boolean;
  sprinting: boolean;
  reducedMotion: boolean;
  reloading: boolean;
  reloadPct: number;
  empty: boolean;
  groundSpeed: number;
  strafeSpeed: number;
  yaw: number;
  pitch: number;
}

// Visual state only. Neither aiming nor the animation clock gates a shot.
export class WeaponMotion {
  weapon: WeaponId = 'carbine';
  private target: WeaponId = 'carbine';
  private swapTime = 0;
  private aimTime = 0;
  private previousYaw = 0;
  private previousPitch = 0;
  private hasLook = false;
  private stride = 0;
  private walk = 0;
  private turn = 0;
  private tilt = 0;
  private strafe = 0;
  private rollImpulse = 0;

  ads = 0;
  dip = 0;
  sprint = 0;
  reload = 0;
  shotAge = Infinity;
  kick = 0;
  roll = 0;
  swayX = 0;
  swayY = 0;
  lean = 0;

  reset(weapon: WeaponId): void {
    this.target = this.weapon = weapon;
    this.swapTime = this.aimTime = this.ads = this.dip = this.sprint = this.reload = 0;
    this.shotAge = Infinity;
    this.kick = this.roll = 0;
    this.hasLook = false;
    this.stride = this.walk = this.turn = this.tilt = this.strafe = 0;
    this.swayX = this.swayY = this.lean = 0;
  }

  swap(weapon: WeaponId): void {
    if (this.target === weapon) return;
    this.target = weapon;
    this.swapTime = WEAPONS[weapon].swapInSec;
    this.shotAge = Infinity;
    this.reload = 0;
  }

  fire(): void {
    // A confirmed shot can beat the last frame of the draw on a slow client.
    this.weapon = this.target;
    this.swapTime = this.dip = 0;
    this.shotAge = 0;
    this.rollImpulse = (Math.random() - 0.5) * 0.042;
  }

  get zoom(): number {
    return lerp(1, WEAPONS[this.weapon].adsFovMult, this.ads);
  }

  get scoped(): boolean {
    return this.weapon === 'sniper' && this.ads >= 0.72;
  }

  update(dt: number, frame: WeaponFrame): void {
    if (this.swapTime > 0) {
      this.swapTime = Math.max(0, this.swapTime - dt);
      const t = 1 - this.swapTime / WEAPONS[this.target].swapInSec;
      // Exchange meshes only at the bottom of the holster arc.
      this.dip = stroke(t, 0, 0.26, 0.3, 1);
      if (t >= 0.28) this.weapon = this.target;
    }
    const w = WEAPONS[this.weapon];
    const aiming = frame.ads && !frame.reloading && this.weapon === this.target;
    // Reversing a partial aim retraces the curve. Camera, sights and scope all
    // use the same clock and reach the endpoint at the configured ADS time.
    this.aimTime = clamp(this.aimTime + (aiming ? dt : -dt) / w.adsTimeSec, 0, 1 - this.dip);
    this.ads = smoothstep(this.aimTime, 0, 1);

    if (frame.reloading && this.weapon === this.target) {
      // Fill the 15 Hz gaps. Limit extrapolation if snapshots stop arriving.
      const sample = clamp(frame.reloadPct / 100, 0, 1);
      this.reload = clamp(this.reload + dt / w.reloadSec, sample, Math.min(1, sample + 1.5 / SNAPSHOT_RATE / w.reloadSec));
    } else {
      this.reload = 0;
    }

    this.shotAge += dt;
    const recovery = 1 - smoothstep(this.shotAge, 0.018, 1 / w.recoilRecoveryRate);
    this.kick = recovery * (frame.reducedMotion ? 0.32 : 1);
    this.roll = frame.reducedMotion ? 0 : this.rollImpulse * recovery * (1 - this.ads);
    const sprint = frame.sprinting && !aiming && !frame.reloading && this.shotAge > 0.25;
    this.sprint = damp(this.sprint, sprint ? 1 : 0, sprint ? 11 : 24, dt);
    this.updateSway(dt, frame);
  }

  private updateSway(dt: number, frame: WeaponFrame): void {
    const yaw = this.hasLook ? wrapAngle(frame.yaw - this.previousYaw) : 0;
    const pitch = this.hasLook ? frame.pitch - this.previousPitch : 0;
    this.previousYaw = frame.yaw;
    this.previousPitch = frame.pitch;
    this.hasLook = true;

    // Filter angular speed, not per-frame displacement. Cap fast touch swipes.
    const speed = frame.groundSpeed;
    const step = Math.max(0.001, dt);
    this.turn = damp(this.turn, clamp(yaw / step, -4, 4), 14, dt);
    this.tilt = damp(this.tilt, clamp(pitch / step, -3, 3), 14, dt);
    this.strafe = damp(this.strafe, clamp(frame.strafeSpeed / WALK_SPEED, -1, 1), 10, dt);
    this.walk = damp(this.walk, Math.min(1.3, speed / WALK_SPEED), 12, dt);
    if (speed > 0.1) this.stride += dt * (4.6 + speed * 0.9);
    const weight = frame.reducedMotion ? 0 : (1 - this.ads) * (1 - this.dip);
    this.swayX = (Math.sin(this.stride) * this.walk * 0.008 + this.turn * 0.003 - this.strafe * 0.009) * weight;
    this.swayY = (Math.cos(2 * this.stride) * this.walk * 0.004 - this.tilt * 0.003) * weight;
    this.lean = (this.strafe * 0.038 - this.turn * 0.009) * weight;
  }
}
