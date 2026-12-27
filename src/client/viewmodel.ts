import * as THREE from 'three';
import { TEAM_COLORS } from '../shared/constants.js';
import { WEAPONS } from '../shared/weapons.js';
import type { TeamId, WeaponId } from '../shared/types.js';
import { buildDetailedWeapon, type BuiltWeapon, type WeaponMaterials } from './weaponMeshes.js';

export class Viewmodel {
  readonly root = new THREE.Group();
  private gunAnchor = new THREE.Group();
  private readonly gunVisuals = new THREE.Group();
  private models: Record<WeaponId, BuiltWeapon>;
  private muzzleFlashGroup = new THREE.Group();
  private muzzleLight: THREE.PointLight | null = null;
  private sleeveMat: THREE.MeshStandardMaterial;
  private cuffMat: THREE.MeshStandardMaterial;
  private gloveMat: THREE.MeshStandardMaterial;
  private skinMat: THREE.MeshStandardMaterial;
  private leftArmGroup = new THREE.Group();
  private rightArmGroup = new THREE.Group();
  private recoilKick = 0;
  private recoilRoll = 0;
  private flashTimer = 0;
  private bobTime = 0;
  private adsBlend = 0;
  private sprintBlend = 0;
  private fireStraightenTimer = 0;
  private reloadBlend = 0;
  private swapDip = 0;
  private pumpTimer = 0;
  private boltTimer = 0;
  private slideKick = 0;
  private activeWeapon: WeaponId = 'carbine';
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];

  constructor(enablePointLight: boolean, materials: WeaponMaterials) {
    this.root.add(this.gunAnchor);
    this.gunAnchor.add(this.gunVisuals);

    this.sleeveMat = this.trackMat(new THREE.MeshStandardMaterial({ color: TEAM_COLORS[0], flatShading: true, roughness: 0.72 }));
    this.cuffMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#10243B', flatShading: true, roughness: 0.78 }));
    this.gloveMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#202B34', flatShading: true, roughness: 0.86 }));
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
        const m = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(w, h, d)), mat);
        m.position.set(x, y, z);
        if (rx || ry || rz) m.rotation.set(rx, ry, rz);
        g.add(m);
      };
      if (side === 'right') {
        box(0.086, 0.080, 0.34, this.sleeveMat, 0.030, -0.068, 0.21, -0.18, 0.12, 0);
        box(0.082, 0.076, 0.052, this.cuffMat, 0.012, -0.044, 0.062, -0.12, 0.09, 0);
        box(0.066, 0.064, 0.088, this.gloveMat, 0, -0.012, 0.01);
        box(0.030, 0.030, 0.042, this.skinMat, -0.024, 0.020, -0.016);
        box(0.018, 0.048, 0.026, this.skinMat, 0.028, 0.012, -0.026, 0.2);
      } else {
        // Support arm tucked cleanly underneath the handguard/pump (no block poking left!)
        box(0.074, 0.068, 0.36, this.sleeveMat, -0.062, -0.088, 0.17, -0.22, -0.32, 0.08);
        box(0.070, 0.064, 0.048, this.cuffMat, -0.018, -0.044, 0.036, -0.18, -0.26, 0.06);
        box(0.062, 0.048, 0.082, this.gloveMat, 0, -0.016, 0);
        box(0.018, 0.040, 0.062, this.skinMat, 0.028, 0.004, -0.004);
      }
      return g;
    };

    this.rightArmGroup = buildArmRig('right');
    this.leftArmGroup = buildArmRig('left');
    this.gunVisuals.add(this.rightArmGroup);
    this.gunVisuals.add(this.leftArmGroup);
    this.positionArmsForWeapon('carbine');

    // Multi-lobed glowing muzzle flash star + white hot inner core
    const outerMat = this.trackMat(new THREE.MeshBasicMaterial({ color: '#FF9B38', transparent: true, opacity: 0.90 }));
    const innerMat = this.trackMat(new THREE.MeshBasicMaterial({ color: '#FFFCE0', transparent: true, opacity: 0.96 }));
    const spikeGeo = this.trackGeo(new THREE.ConeGeometry(0.048, 0.24, 5));
    spikeGeo.rotateX(-Math.PI / 2);
    const front = new THREE.Mesh(spikeGeo, outerMat);
    front.position.set(0, 0, -0.11);
    this.muzzleFlashGroup.add(front);

    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const petalGeo = this.trackGeo(new THREE.ConeGeometry(0.032, 0.13, 4));
      const petal = new THREE.Mesh(petalGeo, outerMat);
      petal.rotation.z = ang;
      petal.position.set(Math.sin(-ang) * 0.055, Math.cos(-ang) * 0.055, -0.02);
      this.muzzleFlashGroup.add(petal);
    }
    const core = new THREE.Mesh(this.trackGeo(new THREE.OctahedronGeometry(0.052, 0)), innerMat);
    core.scale.set(0.9, 0.9, 1.5);
    this.muzzleFlashGroup.add(core);
    this.muzzleFlashGroup.visible = false;
    this.gunVisuals.add(this.muzzleFlashGroup);

    if (enablePointLight) {
      this.muzzleLight = new THREE.PointLight('#FFB74D', 0, 6.5);
      this.muzzleLight.position.set(0, 0.04, -0.62);
      this.gunAnchor.add(this.muzzleLight);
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

  private positionArmsForWeapon(id: WeaponId): void {
    const bw = this.models[id];
    this.rightArmGroup.position.copy(bw.rightHandLocal);
    this.leftArmGroup.position.copy(bw.leftHandLocal);
  }

  setTeam(team: TeamId): void {
    this.sleeveMat.color.set(TEAM_COLORS[team]);
  }

  setSleeveColor(hex: string): void {
    this.sleeveMat.color.set(hex);
  }

  setWeapon(weapon: WeaponId): void {
    if (weapon === this.activeWeapon) return;
    this.gunVisuals.remove(this.models[this.activeWeapon].group);
    this.activeWeapon = weapon;
    this.gunVisuals.add(this.models[weapon].group);
    this.swapDip = 1.0;
    this.pumpTimer = 0;
    this.boltTimer = 0;
    this.positionArmsForWeapon(weapon);
  }

  getAdsBlend(): number {
    return this.adsBlend;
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
    this.recoilKick =
      this.activeWeapon === 'sniper'
        ? 1.45
        : this.activeWeapon === 'shotgun'
        ? 1.25
        : this.activeWeapon === 'pistol'
        ? 0.65
        : this.activeWeapon === 'carbine'
        ? 0.48
        : 0.36;
    this.recoilRoll = (Math.random() - 0.5) * 0.05;
    this.fireStraightenTimer = 0.25;
    this.slideKick = 1.0;
    if (this.activeWeapon === 'shotgun') {
      this.pumpTimer = 0.62;
    } else if (this.activeWeapon === 'sniper') {
      this.boltTimer = 0.88;
    }

    this.flashTimer = this.activeWeapon === 'sniper' ? 0.08 : 0.06;
    const bw = this.models[this.activeWeapon];
    this.muzzleFlashGroup.position.copy(bw.muzzleLocal);
    this.muzzleFlashGroup.rotation.z = Math.random() * Math.PI * 2;
    const sc =
      this.activeWeapon === 'sniper'
        ? 1.65
        : this.activeWeapon === 'shotgun'
        ? 1.45
        : this.activeWeapon === 'smg'
        ? 0.85
        : 1.05;
    this.muzzleFlashGroup.scale.setScalar(sc);
    this.muzzleFlashGroup.visible = true;
    if (this.muzzleLight) {
      this.muzzleLight.position.copy(bw.muzzleLocal);
    }
  }

  update(
    dt: number,
    speed: number,
    ads: boolean,
    reloading: boolean,
    sprinting: boolean,
    reducedMotion: boolean,
    reloadPct = 0
  ): void {
    const weapon = WEAPONS[this.activeWeapon];
    // Match the camera zoom. Reach 95% of the transition at the weapon's ADS time.
    this.adsBlend = THREE.MathUtils.damp(this.adsBlend, ads && !reloading ? 1 : 0, 3 / weapon.adsTimeSec, dt);
    this.reloadBlend = THREE.MathUtils.lerp(this.reloadBlend, reloading ? 1 : 0, Math.min(1, dt * 10));
    this.recoilKick = Math.max(0, this.recoilKick - dt * weapon.recoilRecoveryRate);
    this.recoilRoll = THREE.MathUtils.lerp(this.recoilRoll, 0, Math.min(1, dt * 10));
    this.slideKick = Math.max(0, this.slideKick - dt * 14);
    this.swapDip = Math.max(0, this.swapDip - dt * 4.5);

    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) {
        this.muzzleFlashGroup.visible = false;
      }
    }

    const bw = this.models[this.activeWeapon];
    const r = reloading ? Math.max(0, Math.min(1, reloadPct / 100)) : 0;
    let pumpBack = 0;
    if (this.pumpTimer > 0) {
      this.pumpTimer = Math.max(0, this.pumpTimer - dt);
      if (this.pumpTimer < 0.42) {
        const t = 1 - this.pumpTimer / 0.42;
        pumpBack = Math.sin(t * Math.PI) * 0.095;
      }
    } else if (reloading && this.activeWeapon === 'shotgun' && r >= 0.73 && r <= 0.95) {
      // Sync pump rack visually to the shotgun reload's studio Benelli Nova pump cycle!
      const p = (r - 0.73) / 0.22;
      pumpBack = Math.sin(p * Math.PI) * 0.095;
    }
    if (bw.pumpPart) {
      bw.pumpPart.position.z = -0.33 + pumpBack;
      this.leftArmGroup.position.z = bw.leftHandLocal.z + pumpBack;
    }
    if (bw.slidePart) {
      bw.slidePart.position.z = -0.095 + this.slideKick * 0.042;
    }
    if (bw.boltPart) {
      let boltBack = 0;
      let boltLift = 0;
      if (this.boltTimer > 0) {
        this.boltTimer = Math.max(0, this.boltTimer - dt);
        if (this.boltTimer < 0.62) {
          const p = 1 - this.boltTimer / 0.62;
          boltLift = Math.sin(p * Math.PI) * 0.72;
          boltBack = Math.sin(p * Math.PI) * 0.068;
        }
      } else if (reloading && this.activeWeapon === 'sniper' && r >= 0.60 && r <= 0.96) {
        // Sync sniper bolt lift -> pull -> push -> lock cleanly to the studio Tikka T3 bolt cycle!
        const p = (r - 0.60) / 0.36;
        boltLift = Math.sin(p * Math.PI) * 0.72;
        boltBack = Math.sin(p * Math.PI) * 0.068;
      }
      bw.boltPart.rotation.z = boltLift;
      bw.boltPart.position.z = -0.04 + boltBack;
    }
    if (bw.magPart) {
      let magDrop = 0;
      if (reloading) {
        // Choreograph smoothstep mag drop, pause, slide-in & lock directly to the studio reload tracks!
        const ease = (u: number) => u * u * (3 - 2 * u);
        const outStart = this.activeWeapon === 'sniper' ? 0.22 : 0.11;
        const outEnd = this.activeWeapon === 'sniper' ? 0.34 : 0.25;
        const inStart = this.activeWeapon === 'sniper' ? 0.44 : this.activeWeapon === 'pistol' ? 0.41 : 0.46;
        const inEnd = this.activeWeapon === 'sniper' ? 0.56 : this.activeWeapon === 'pistol' ? 0.53 : 0.59;
        if (r < outStart) magDrop = 0;
        else if (r < outEnd) magDrop = ease((r - outStart) / (outEnd - outStart));
        else if (r < inStart) magDrop = 1;
        else if (r < inEnd) magDrop = 1 - ease((r - inStart) / (inEnd - inStart));
        else magDrop = 0;
      }
      bw.magPart.position.y = -0.045 - magDrop * 0.115;
    }

    // Removing a light at scope entry changes the shader variant for the whole arena.
    // Hide only the gun and arms, keeping the muzzle light present but dark.
    this.gunVisuals.visible = !(this.activeWeapon === 'sniper' && this.adsBlend > 0.72 && !reloading);
    if (this.muzzleLight) {
      this.muzzleLight.intensity = this.gunVisuals.visible && this.muzzleFlashGroup.visible ? 3.8 : 0;
    }

    if (!reducedMotion && speed > 0.4 && !ads) {
      this.bobTime += dt * (4.6 + speed * 0.9);
    }
    const bobX = reducedMotion || ads ? 0 : Math.sin(this.bobTime) * 0.009;
    const bobY = reducedMotion || ads ? 0 : Math.abs(Math.cos(this.bobTime)) * 0.008;

    const hipX = 0.24;
    const hipY = this.activeWeapon === 'pistol' ? -0.185 : -0.19;
    const hipZ = this.activeWeapon === 'pistol' ? -0.34 : -0.35;
    const adsX = 0.0;
    const adsY =
      this.activeWeapon === 'carbine'
        ? -0.090
        : this.activeWeapon === 'smg'
        ? -0.086
        : this.activeWeapon === 'shotgun'
        ? -0.085
        : this.activeWeapon === 'sniper'
        ? -0.088
        : -0.066;
    const adsZ =
      this.activeWeapon === 'carbine'
        ? -0.29
        : this.activeWeapon === 'pistol' || this.activeWeapon === 'shotgun'
        ? -0.26
        : -0.22;

    const x = THREE.MathUtils.lerp(hipX, adsX, this.adsBlend) + bobX;
    const y = THREE.MathUtils.lerp(hipY, adsY, this.adsBlend) - bobY - this.reloadBlend * 0.12 - this.swapDip * 0.22;
    const z = THREE.MathUtils.lerp(hipZ, adsZ, this.adsBlend) + this.recoilKick * 0.065;

    this.gunAnchor.position.set(x, y, z);
    if (this.fireStraightenTimer > 0) {
      this.fireStraightenTimer = Math.max(0, this.fireStraightenTimer - dt);
    }
    const wantSprint = sprinting && !ads && !reloading && this.fireStraightenTimer <= 0;
    this.sprintBlend = THREE.MathUtils.lerp(
      this.sprintBlend,
      wantSprint ? 1 : 0,
      Math.min(1, dt * (wantSprint ? 10 : 18))
    );
    const sprintTilt = this.sprintBlend * 0.30;
    const hipYaw = THREE.MathUtils.lerp(0.055, 0.0, this.adsBlend);
    this.gunAnchor.rotation.set(
      this.recoilKick * 0.11 - this.reloadBlend * 0.28 - this.swapDip * 0.30,
      hipYaw + sprintTilt * 0.9,
      this.reloadBlend * 0.34 + this.recoilRoll + sprintTilt * 0.35
    );
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}
