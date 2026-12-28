import * as THREE from 'three';
import { TEAM_COLORS } from '../shared/constants.js';
import { stroke, WeaponMotion, type WeaponFrame } from './weaponMotion.js';
import type { TeamId, WeaponId } from '../shared/types.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { batchViewWeapon, buildDetailedWeapon, type BuiltWeapon, type WeaponMaterials } from './weaponMeshes.js';

const { lerp, smoothstep } = THREE.MathUtils;

// Final sight heights match the optic or front bead in weaponMeshes.
const POSE = {
  carbine: { sight: 0.090, depth: 0.29, kick: 0.48, flash: 1.05 },
  smg:     { sight: 0.086, depth: 0.22, kick: 0.36, flash: 0.85 },
  shotgun: { sight: 0.085, depth: 0.26, kick: 1.25, flash: 1.45 },
  sniper:  { sight: 0.088, depth: 0.22, kick: 1.45, flash: 1.65 },
  pistol:  { sight: 0.066, depth: 0.26, kick: 0.65, flash: 1.05 },
} as const;

// Hot core and tapered side jets share one draw. The warm base fades to a
// transparent orange tip so a muzzle flash cannot leave a solid silhouette.
function flashGeometry(): THREE.BufferGeometry {
  const jets = [];
  for (let i = 0; i < 6; i++) {
    const length = i === 0 ? 0.24 : 0.105 + 0.022 * (i % 3);
    const geo = new THREE.ConeGeometry(i === 0 ? 0.043 : 0.027, length, 5, 2);
    const colors = [];
    const pos = geo.getAttribute('position');
    for (let j = 0; j < pos.count; j++) {
      const t = pos.getY(j) / length + 0.5;
      colors.push(1, 0.93 - t * 0.86, 0.54 * (1 - t) ** 2, 1 - t);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
    geo.translate(0, length * 0.5, 0);
    geo.rotateX(i === 0 ? -Math.PI / 2 : -0.42);
    geo.rotateZ(i * Math.PI * 2 / 5);
    jets.push(geo);
  }
  return mergeGeometries(jets);
}

export class Viewmodel {
  readonly root = new THREE.Group();
  private gunAnchor = new THREE.Group();
  private readonly gunVisuals = new THREE.Group();
  private models: Record<WeaponId, BuiltWeapon>;
  readonly flash: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private muzzleLight: THREE.PointLight | null = null;
  private sleeveMat: THREE.MeshStandardMaterial;
  private cuffMat: THREE.MeshStandardMaterial;
  private gloveMat: THREE.MeshStandardMaterial;
  private skinMat: THREE.MeshStandardMaterial;
  private leftArmGroup = new THREE.Group();
  private rightArmGroup = new THREE.Group();
  private readonly motion = new WeaponMotion();
  private readonly magHome = new THREE.Vector3();
  private pendingCase = false;
  private activeWeapon: WeaponId = 'carbine';
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];

  constructor(enablePointLight: boolean, materials: WeaponMaterials) {
    this.root.add(this.gunAnchor);
    this.gunAnchor.add(this.gunVisuals);

    this.sleeveMat = this.trackMat(new THREE.MeshStandardMaterial({ color: TEAM_COLORS[0], flatShading: true, roughness: 0.72 }));
    this.cuffMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#10243B', flatShading: true, roughness: 0.78 }));
    this.gloveMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#344452', flatShading: true, roughness: 0.86 }));
    this.skinMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#D8B296', flatShading: true, roughness: 0.85 }));

    this.models = {
      carbine: buildDetailedWeapon('carbine', materials),
      smg: buildDetailedWeapon('smg', materials),
      shotgun: buildDetailedWeapon('shotgun', materials),
      sniper: buildDetailedWeapon('sniper', materials),
      pistol: buildDetailedWeapon('pistol', materials),
    };
    for (const bw of Object.values(this.models)) this.geos.push(...bw.geos);
    this.gunVisuals.add(this.models[this.activeWeapon].group);

    const buildArmRig = (side: 'left' | 'right') => {
      const g = new THREE.Group();
      const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        m.position.set(x, y, z);
        if (rx || ry || rz) m.rotation.set(rx, ry, rz);
        g.add(m);
      };
      if (side === 'right') {
        box(0.086, 0.080, 0.34, this.sleeveMat, 0.030, -0.068, 0.21, 0.18, 0.12, 0);
        box(0.082, 0.076, 0.052, this.cuffMat, 0.012, -0.044, 0.062, 0.12, 0.09, 0);
        // Offset the palm to the outside of the grip and curl the index
        // finger back toward the trigger instead of crossing the receiver.
        box(0.046, 0.068, 0.069, this.gloveMat, 0.018, -0.012, 0.015, 0.12);
        box(0.054, 0.042, 0.028, this.gloveMat, 0.002, -0.021, -0.024, 0.14);
        box(0.018, 0.023, 0.050, this.skinMat, -0.022, 0.013, 0.002, 0.26);
        box(0.016, 0.016, 0.048, this.skinMat, 0.026, 0.023, -0.024, 0.16, 0.18);
        box(0.027, 0.016, 0.016, this.skinMat, 0.012, 0.027, -0.043);
      } else {
        box(0.074, 0.068, 0.36, this.sleeveMat, -0.062, -0.082, 0.17, 0.23, -0.32, 0.08);
        box(0.070, 0.064, 0.048, this.cuffMat, -0.018, -0.044, 0.036, 0.2, -0.26, 0.06);
        box(0.069, 0.04, 0.082, this.gloveMat, 0, -0.016, 0);
        box(0.018, 0.042, 0.068, this.gloveMat, -0.031, 0.004, 0, 0, 0, 0.15);
        box(0.017, 0.022, 0.061, this.skinMat, -0.035, 0.026, -0.012, 0.24);
        for (let i = 0; i < 4; i++) {
          box(0.017, 0.038 - i * 0.003, 0.016, this.skinMat, 0.032, 0.006, -0.03 + i * 0.019, 0, 0, 0.2);
        }
      }
      batchViewWeapon(g, this.geos);
      return g;
    };

    this.rightArmGroup = buildArmRig('right');
    this.leftArmGroup = buildArmRig('left');
    this.gunVisuals.add(this.rightArmGroup);
    this.gunVisuals.add(this.leftArmGroup);
    this.magHome.copy(this.models.carbine.magPart!.position);

    this.flash = new THREE.Mesh(this.trackGeo(flashGeometry()), this.trackMat(new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, toneMapped: false,
    })));
    this.flash.visible = false;
    this.gunVisuals.add(this.flash);
    this.setPointLight(enablePointLight);
  }

  setPointLight(enabled: boolean): void {
    if (enabled && !this.muzzleLight) {
      this.muzzleLight = new THREE.PointLight('#FFB74D', 0, 4);
      this.gunAnchor.add(this.muzzleLight);
    } else if (!enabled && this.muzzleLight) {
      this.gunAnchor.remove(this.muzzleLight);
      this.muzzleLight.dispose();
      this.muzzleLight = null;
    }
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.geos.push(g);
    return g;
  }
  private trackMat<T extends THREE.Material>(m: T): T {
    this.mats.push(m);
    return m;
  }

  private showWeapon(id: WeaponId): void {
    if (id === this.activeWeapon) return;
    this.gunVisuals.remove(this.models[this.activeWeapon].group);
    this.activeWeapon = id;
    const model = this.models[id];
    this.gunVisuals.add(model.group);
    if (model.magPart) this.magHome.copy(model.magPart.position);
  }

  setTeam(team: TeamId): void {
    this.sleeveMat.color.set(TEAM_COLORS[team]);
  }

  setSleeveColor(hex: string): void {
    this.sleeveMat.color.set(hex);
  }

  setWeapon(weapon: WeaponId, animate = false): void {
    // Restore the bind pose before shelving an interrupted reload.
    this.models[this.activeWeapon].magPart?.position.copy(this.magHome);
    this.pendingCase = false;
    this.flash.visible = false;
    if (this.muzzleLight) this.muzzleLight.intensity = 0;
    if (animate) {
      this.motion.swap(weapon);
    } else {
      this.motion.reset(weapon);
      this.showWeapon(weapon);
      this.gunVisuals.visible = true;
    }
  }

  getAdsBlend(): number {
    return this.motion.ads;
  }

  get zoom(): number {
    return this.motion.zoom;
  }

  get scoped(): boolean {
    return this.motion.scoped;
  }

  getMuzzleWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    const bw = this.models[this.activeWeapon];
    out.copy(bw.muzzleLocal);
    bw.group.localToWorld(out);
    return out;
  }

  getEjectWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    const bw = this.models[this.activeWeapon];
    out.copy(bw.ejectLocal);
    bw.group.localToWorld(out);
    return out;
  }

  triggerFire(): void {
    this.motion.fire();
    this.showWeapon(this.motion.weapon);
    this.pendingCase = this.activeWeapon === 'shotgun' || this.activeWeapon === 'sniper';
    const bw = this.models[this.activeWeapon];
    this.flash.position.copy(bw.muzzleLocal);
    this.flash.rotation.z = Math.random() * Math.PI * 2;
    if (this.muzzleLight) this.muzzleLight.position.copy(bw.muzzleLocal);
  }

  private reloadMagazine(mag: THREE.Group, r: number): void {
    const sniper = this.activeWeapon === 'sniper';
    const pistol = this.activeWeapon === 'pistol';
    const start = sniper ? 0.22 : 0.11;
    const insert = sniper ? 0.44 : pistol ? 0.41 : 0.46;
    const drop = stroke(r, start, start + 0.13, insert, insert + 0.13);
    const reach = stroke(r, 0, start, insert + 0.13, insert + 0.3);
    const distance = drop * (pistol ? 0.112 : 0.16);
    mag.position.copy(this.magHome);
    mag.position.y -= distance;
    mag.position.z += pistol ? distance * 0.245 : 0;
    mag.position.x -= 0.04 * smoothstep(drop, 0.72, 1);

    // Bring the support hand to the magwell, follow the magazine and regrip.
    const hand = this.leftArmGroup;
    hand.position.x = lerp(hand.position.x, mag.position.x - 0.024, reach);
    hand.position.y = lerp(hand.position.y, mag.position.y - (pistol ? 0.008 : 0.054), reach);
    hand.position.z = lerp(hand.position.z, mag.position.z, reach);
    hand.rotation.z = -reach * 0.42;
  }

  // Return the instant the extractor opens, once per confirmed manual-action shot.
  private animateParts(frame: WeaponFrame): boolean {
    const bw = this.models[this.activeWeapon];
    const { shotAge, reload: r } = this.motion;
    const left = this.leftArmGroup;
    const right = this.rightArmGroup;
    left.position.copy(bw.leftHandLocal);
    right.position.copy(bw.rightHandLocal);
    left.rotation.z = right.rotation.z = 0;
    if (bw.magPart) this.reloadMagazine(bw.magPart, r);
    if (bw.slidePart) {
      const locked = frame.empty && (!frame.reloading || r < 0.78);
      const slide = locked ? 1 - smoothstep(r, 0.73, 0.78) : 1 - smoothstep(shotAge, 0.016, 0.09);
      bw.slidePart.position.z = -0.095 + slide * 0.042;
    }

    let travel = 0;
    if (bw.pumpPart) {
      // The support hand feeds the tube, then racks the fore-end at the pump cue.
      const feed = stroke(r, 0, 0.10, 0.61, 0.73);
      const press = Math.sin(r * Math.PI * 6) ** 2 * feed;
      const cycle = frame.reloading ? (r - 0.73) / 0.22 : (shotAge - 0.22) / 0.42;
      travel = stroke(cycle, 0, 0.37, 0.52, 1);
      bw.pumpPart.position.z = -0.33 + travel * 0.095;
      left.position.z += travel * 0.095 + feed * 0.196;
      left.position.x -= feed * 0.024;
      left.position.y += press * 0.036 - feed * 0.065;
      left.rotation.z = -feed * 0.5;
    }
    if (bw.boltPart) {
      // Lift before pulling, hold the handle up until the bolt is back in battery.
      const cycle = frame.reloading ? (r - 0.60) / 0.35 : (shotAge - 0.25) / 0.72;
      const lift = stroke(cycle, 0, 0.15, 0.84, 1) * 0.82;
      travel = stroke(cycle, 0.15, 0.42, 0.56, 0.84);
      bw.boltPart.rotation.z = lift;
      bw.boltPart.position.z = -0.04 + travel * 0.068;
      const grip = stroke(cycle, -0.17, 0, 1, 1.14);
      // Track the rotating handle knob in receiver space.
      right.position.x = lerp(right.position.x, 0.052 * Math.cos(lift) + 0.012 * Math.sin(lift) + 0.016, grip);
      right.position.y = lerp(right.position.y, 0.028 + 0.052 * Math.sin(lift) - 0.012 * Math.cos(lift), grip);
      right.position.z = lerp(right.position.z, bw.boltPart.position.z + 0.038, grip);
      right.rotation.z = (lift - 0.38) * grip;
    }
    if (!this.pendingCase || travel < 0.65) return false;
    this.pendingCase = false;
    return true;
  }

  update(dt: number, frame: WeaponFrame, alive = true): boolean {
    const m = this.motion;
    m.update(dt, frame);
    this.showWeapon(m.weapon);
    const eject = this.animateParts(frame);
    const pose = POSE[m.weapon];
    const pistol = m.weapon === 'pistol';
    // Keep the light count stable while scoped and during the death camera.
    this.gunVisuals.visible = alive && !m.scoped;
    const life = 1 - smoothstep(m.shotAge, 0.012, m.weapon === 'sniper' ? 0.085 : 0.068);
    this.flash.visible = this.gunVisuals.visible && life > 0;
    if (this.flash.visible) {
      const strength = (1 - m.ads * 0.55) * (frame.reducedMotion ? 0.4 : 1);
      const radius = pose.flash * (0.55 + 0.45 * life) * strength;
      this.flash.scale.set(radius, radius, pose.flash * life);
      this.flash.material.opacity = life * strength;
    }
    if (this.muzzleLight) {
      this.muzzleLight.intensity = this.flash.visible && !frame.reducedMotion
        ? 1.55 * pose.flash * life * life * (1 - m.ads * 0.55) : 0;
    }

    const hip = 1 - m.ads;
    const motion = frame.reducedMotion ? 0.35 : 1;
    const reload = stroke(m.reload, 0, 0.16, m.weapon === 'sniper' ? 0.86 : 0.75, 1);
    const kick = m.kick * pose.kick;
    const sprint = m.sprint * hip * motion;
    // Roll the magwell into view. Keep fully raised sights on the aim ray:
    // aim recoil already rotates the camera, so ADS kick travels straight back.
    this.gunAnchor.position.set(
      0.24 * hip + m.swayX - reload * 0.075 * motion,
      lerp(pistol ? -0.185 : -0.19, -pose.sight, m.ads) + m.swayY + reload * (pistol ? 0.064 : 0.036) * motion - m.dip * 0.31,
      lerp(pistol ? -0.34 : -0.35, -pose.depth, m.ads) + kick * (0.025 + hip * 0.04) - reload * (pistol ? 0.13 : 0.045)
    );
    this.gunAnchor.rotation.set(
      kick * hip * 0.11 + reload * 0.13 * motion - m.dip * 0.48,
      0.055 * hip + sprint * 0.27 + reload * 0.16 * motion,
      (m.weapon === 'shotgun' ? -0.64 : -0.46) * reload * motion + m.roll + m.lean + sprint * 0.105 - m.dip * 0.24 * motion
    );
    return eject;
  }

  dispose(): void {
    this.setPointLight(false);
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}
