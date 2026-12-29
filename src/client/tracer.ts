import * as THREE from 'three';
import type { WeaponId } from '../shared/types.js';
import { WEAPONS } from '../shared/weapons.js';

export const TRACER_LENGTH = 1.85;
const FORWARD = new THREE.Vector3(0, 0, 1);

// A pooled cosmetic bolt. The confirmed endpoint never changes, even when
// recoil or movement changes where the first-person barrel is drawn.
export class TracerBoltFX {
  readonly trailLine: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private readonly start = new THREE.Vector3();
  private readonly end = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private dist = 0;
  private speed = 0;
  private trailOpacity = 0;
  private trailTime = 0;
  private length = 0;
  private pending = false;
  localWeapon: WeaponId | null = null;
  life = 0;
  maxLife = 0;

  constructor(readonly mesh: THREE.Group) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(6, 3).setUsage(THREE.DynamicDrawUsage));
    this.trailLine = new THREE.Line(geometry, new THREE.LineBasicMaterial({ transparent: true, depthWrite: false }));
  }

  reset(weapon: WeaponId, origin: THREE.Vector3 | null, end: THREE.Vector3, self: boolean, reduced: boolean): void {
    const sniper = weapon === 'sniper';
    const shotgun = weapon === 'shotgun';
    const scale = (sniper ? 1.55 : shotgun ? 0.65 : 1) * 0.9;
    this.length = sniper ? 1.85 : shotgun ? 0.55 : 1;
    this.mesh.scale.set(scale, scale, this.length);
    this.speed = sniper ? 210 : shotgun ? 95 : 145;
    this.life = this.maxLife = sniper ? 0.30 : shotgun ? 0.14 : 0.22;
    this.trailLine.material.color.set(sniper ? '#FFF1C2' : self ? '#FFE4A3' : '#FFB36B');
    this.trailOpacity = (sniper ? 0.62 : shotgun ? 0.30 : 0.42) * (reduced ? 0.55 : 1);
    this.end.copy(end);
    this.localWeapon = origin ? null : weapon;
    this.pending = !origin;
    this.trailTime = origin ? this.maxLife : Math.min(0.1, WEAPONS[weapon].fireIntervalSec);
    this.mesh.visible = this.trailLine.visible = false;
    if (origin) this.aimFrom(origin);
  }

  private aimFrom(origin: THREE.Vector3): void {
    this.start.copy(origin);
    this.dir.subVectors(this.end, origin);
    this.dist = this.dir.length();
    if (this.dist > 0) this.dir.divideScalar(this.dist);
    this.mesh.quaternion.setFromUnitVectors(FORWARD, this.dir);
    const geometry = this.trailLine.geometry;
    const position = geometry.getAttribute('position');
    position.setXYZ(0, origin.x, origin.y, origin.z);
    position.setXYZ(1, this.end.x, this.end.y, this.end.z);
    position.needsUpdate = true;
    geometry.computeBoundingSphere();
  }

  advance(dt: number, equipped: WeaponId | null): boolean {
    if (this.localWeapon && this.localWeapon !== equipped) return false;
    // Wait for a drawn frame, even when simulation runs faster than rendering.
    if (!this.pending) this.life -= dt;
    return this.life > 0;
  }

  draw(muzzle: THREE.Vector3, forward: THREE.Vector3): void {
    const age = this.maxLife - this.life;
    if (this.localWeapon && age < this.trailTime) {
      this.pending = false;
      this.aimFrom(muzzle);
      // At point-blank range the server's eye ray may hit behind the muzzle.
      if (this.dir.dot(forward) <= 0 || this.dist < 0.01) {
        this.mesh.visible = this.trailLine.visible = false;
        this.life = 0;
        return;
      }
    }

    // Fade the near trail before the next shot. The distant bolt continues
    // along the last launch ray, independent of subsequent camera motion.
    const fade = this.localWeapon ? Math.min(1, (this.trailTime - age) / 0.035) : 1;
    this.trailLine.visible = fade > 0;
    this.trailLine.material.opacity = Math.max(0, fade) * (this.life / this.maxLife) ** 1.5 * this.trailOpacity;
    if (this.localWeapon) {
      // The glow cylinder is centered. Start its rear at the barrel and
      // shorten its nose at close impacts instead of poking through the wall.
      const rear = this.speed * age;
      const length = Math.min(TRACER_LENGTH * this.length, Math.max(0, this.dist - rear));
      this.mesh.visible = length > 0.01;
      this.mesh.scale.z = length / TRACER_LENGTH;
      this.mesh.position.copy(this.start).addScaledVector(this.dir, rear + length * 0.5);
    } else {
      const distance = Math.min(this.dist, 0.9 + this.speed * age);
      this.mesh.visible = distance < this.dist - 0.25;
      this.mesh.position.copy(this.start).addScaledVector(this.dir, distance);
    }
  }
}
