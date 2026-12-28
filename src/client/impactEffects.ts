import * as THREE from 'three';
import { findWorldSurface, type CompiledMap } from '../shared/physics.js';
import type { MaterialTag } from '../shared/types.js';

const finishes = {
  steel: { color: 0xffd36b, width: 0.017, length: 0.16, speed: 6, dust: 0 },
  wood:  { color: 0xd69856, width: 0.028, length: 0.09, speed: 3, dust: 0xdbaa72 },
  stone: { color: 0xc5bdb2, width: 0.041, length: 0.05, speed: 3, dust: 0xd8d4cb },
  sand:  { color: 0xe6ad76, width: 0.037, length: 0.05, speed: 2.5, dust: 0xedc599 },
  turf:  { color: 0x88934c, width: 0.028, length: 0.05, speed: 2, dust: 0xa89469 },
  body:  { color: 0xff8553, width: 0.024, length: 0.11, speed: 3, dust: 0 },
  head:  { color: 0xffef96, width: 0.026, length: 0.14, speed: 4, dust: 0 },
  shield: { color: 0x59ebff, width: 0.024, length: 0.13, speed: 4, dust: 0 },
};

export function impactFinish(tag: MaterialTag): keyof typeof finishes {
  switch (tag) {
    case 'metal': case 'metal_dark': case 'gantry_yellow': case 'gate_striped':
    case 'dish_white': case 'trim_navy': return 'steel';
    case 'wood': case 'crate_orange': case 'crate_teal': case 'crate_ivory':
    case 'crate_coral': case 'hull_blue': case 'hull_red': return 'wood';
    case 'sandstone': case 'terracotta': case 'rock_red': return 'sand';
    case 'grass': return 'turf';
    default: return 'stone';
  }
}

const zAxis = new THREE.Vector3(0, 0, 1);

class Particles {
  readonly mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly slots;
  private next = 0;
  private active = false;
  private readonly direction = new THREE.Vector3();

  constructor(size: number, private readonly dust = false) {
    this.mesh = new THREE.InstancedMesh(
      dust ? new THREE.IcosahedronGeometry(0.5) : new THREE.BoxGeometry(),
      new THREE.MeshBasicMaterial({ transparent: dust, opacity: dust ? 0.28 : 1, depthWrite: !dust }),
      size
    );
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Allocate the color attribute before shader warmup, even for an empty batch.
    this.mesh.setColorAt(0, new THREE.Color());
    this.mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.slots = Array.from({ length: size }, () => ({
      position: new THREE.Vector3(), velocity: new THREE.Vector3(), color: new THREE.Color(),
      width: 0, length: 0, life: 0, duration: 0, spark: false,
    }));
  }

  spawn(point: THREE.Vector3, normal: THREE.Vector3, color: number, width: number, length: number,
        speed: number, duration: number): void {
    this.active = true;
    const p = this.slots[this.next];
    this.next = (this.next + 1) % this.slots.length;
    p.position.copy(point).addScaledVector(normal, this.dust ? 0.065 : 0.025);
    const v = p.velocity.randomDirection();
    // Scatter into the outward hemisphere, including on ceilings and slopes.
    v.addScaledVector(normal, 0.45 + Math.abs(v.dot(normal)));
    v.normalize().multiplyScalar(speed * (0.65 + Math.random() * 0.7));
    p.color.setHex(color);
    p.spark = color === finishes.steel.color;
    p.width = width;
    p.length = length;
    p.life = p.duration = duration;
  }

  update(dt: number, pose: THREE.Object3D): void {
    if (!this.active) return;
    let count = 0;
    for (const p of this.slots) {
      if (p.life <= 0 || (p.life -= dt) <= 0) continue;
      const remaining = p.life / p.duration;
      p.velocity.y += (this.dust ? 1.6 : -12) * dt;
      p.position.addScaledVector(p.velocity, dt);
      pose.position.copy(p.position);
      if (this.dust) {
        const size = p.width * (1.2 - remaining) * Math.min(1, remaining * 3);
        pose.scale.set(size, size * (1.45 - remaining * 0.8), size * 0.86);
        pose.rotation.set(0, remaining * 2, remaining);
      } else {
        const size = Math.min(1, remaining * 2);
        const stretch = p.spark ? 0.35 + 1.25 * remaining : 1;
        pose.scale.set(p.width * size, p.width * size, p.length * size * stretch);
        if (p.spark) {
          // Cool from yellow to amber as the glint falls, independent of FPS.
          p.color.setRGB(1, 0.11 + 0.74 * remaining ** 2, 0.21 * remaining ** 3);
        }
        pose.quaternion.setFromUnitVectors(zAxis, this.direction.copy(p.velocity).normalize());
      }
      pose.updateMatrix();
      this.mesh.setMatrixAt(count, pose.matrix);
      this.mesh.setColorAt(count++, p.color);
    }
    this.active = count > 0;
    this.mesh.count = count;
    if (count) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.mesh.instanceColor!.needsUpdate = true;
    }
  }

  clear(): void {
    this.active = false;
    this.mesh.count = this.next = 0;
    for (const p of this.slots) p.life = 0;
  }
}

// Three bounded draw calls regardless of pellet count. No mesh construction on impact.
export class ImpactEffects {
  readonly group = new THREE.Group();
  private readonly chips = new Particles(96);
  private readonly dust = new Particles(12, true);
  private readonly marks = new THREE.InstancedMesh(
    new THREE.CircleGeometry(0.054, 8),
    new THREE.MeshBasicMaterial({
      color: 0x151a21, transparent: true, opacity: 0.72, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2,
    }), 36
  );
  private markIndex = 0;
  private readonly pose = new THREE.Object3D();
  private readonly normal = new THREE.Vector3();
  private readonly surface: [number, number, number] = [0, 0, 0];

  constructor() {
    this.marks.count = 0;
    this.marks.frustumCulled = false;
    this.group.add(this.chips.mesh, this.dust.mesh, this.marks);
  }

  hit(map: CompiledMap, point: THREE.Vector3, direction: THREE.Vector3,
      kind: number, shotgun: boolean, reduced: boolean): void {
    if (!kind) return;
    const n = this.normal;
    let finish;
    if (kind === 1) {
      const mat = findWorldSurface(map, point.x, point.y, point.z, direction.x, direction.y, direction.z, this.surface);
      if (!mat) return;
      n.fromArray(this.surface);
      finish = finishes[impactFinish(mat)];
      if (finish !== finishes.turf) {
        const pose = this.pose;
        pose.position.copy(point).addScaledVector(n, 0.012);
        pose.quaternion.setFromUnitVectors(zAxis, n);
        pose.scale.setScalar(shotgun ? 0.67 : 1);
        pose.updateMatrix();
        this.marks.setMatrixAt(this.markIndex, pose.matrix);
        this.markIndex = (this.markIndex + 1) % this.marks.instanceMatrix.count;
        this.marks.count = Math.min(this.marks.count + 1, this.marks.instanceMatrix.count);
        this.marks.instanceMatrix.needsUpdate = true;
      }
      if (finish.dust && !reduced) {
        const size = shotgun ? 0.24 : 0.4;
        this.dust.spawn(point, n, finish.dust, size, size, 0.42, 0.31);
      }
    } else {
      // No floating decals on players or spawn shields.
      n.copy(direction).negate();
      finish = kind === 4 ? finishes.shield : kind === 3 ? finishes.head : finishes.body;
    }
    const count = reduced ? 1 : shotgun ? 2 : kind === 3 || finish === finishes.steel ? 6 : 4;
    for (let i = 0; i < count; i++) {
      this.chips.spawn(point, n, finish.color, finish.width, finish.length, finish.speed,
        reduced ? 0.09 : (kind === 1 ? 0.2 : 0.12) + Math.random() * 0.06);
    }
  }

  update(dt: number): void {
    this.chips.update(dt, this.pose);
    this.dust.update(dt, this.pose);
  }

  clear(): void {
    this.chips.clear();
    this.dust.clear();
    this.marks.count = this.markIndex = 0;
  }

  dispose(): void {
    for (const mesh of [this.chips.mesh, this.dust.mesh, this.marks]) {
      mesh.dispose();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.group.removeFromParent();
  }
}
