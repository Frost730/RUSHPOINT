import * as THREE from 'three';
import { TEAM_COLORS } from '../shared/constants.js';
import type { TeamId, WeaponId } from '../shared/types.js';
import { PlayerAssets, type RigidPart } from './modelAssets.js';

interface RemoteFrame {
  speed: number;
  dx: number;
  dz: number;
  step: number;
  pitch: number;
  alive: boolean;
  crouching: boolean;
  grounded: boolean;
  sprinting: boolean;
  protected: boolean;
  reloading: boolean;
  firing: boolean;
  weaponId: WeaponId;
  markerVisible: boolean;
  shadowOffsetY: number;
  viewDistanceSq: number;
  reducedMotion: boolean;
}

function makeMarkerSprite(
  team: TeamId,
  name: string,
  accentHex?: string,
  isFfa = false
): { sprite: THREE.Sprite; tex: THREE.CanvasTexture; mat: THREE.SpriteMaterial } {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 96);

  const color = accentHex ?? TEAM_COLORS[team];
  ctx.font = 'bold 28px sans-serif';
  const tw = Math.min(220, ctx.measureText(name).width + 26);
  ctx.fillStyle = 'rgba(14, 34, 56, 0.86)';
  ctx.fillRect(128 - tw / 2, 8, tw, 36);
  ctx.fillStyle = '#F7F3E8';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name.slice(0, 14), 128, 26);

  ctx.fillStyle = color;
  ctx.strokeStyle = '#0E2238';
  ctx.lineWidth = 4;
  ctx.beginPath();
  if (isFfa) {
    // Crisp hexagon badge for Free-For-All players
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 - Math.PI / 2;
      const px = 128 + Math.cos(a) * 16;
      const py = 70 + Math.sin(a) * 16;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
  } else if (team === 0) {
    ctx.moveTo(112, 54);
    ctx.lineTo(144, 54);
    ctx.lineTo(128, 86);
  } else {
    ctx.moveTo(128, 52);
    ctx.lineTo(146, 70);
    ctx.lineTo(128, 88);
    ctx.lineTo(110, 70);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  // depthTest: true so markers are never revealed through walls
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true, depthWrite: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.5, 0.56, 1);
  sprite.position.set(0, 2.28, 0);
  return { sprite, tex, mat };
}

function makeNumberPlateTexture(label: string, accent: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#10243B';
  ctx.fillRect(0, 0, 64, 64);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 5;
  ctx.strokeRect(4, 4, 56, 56);
  ctx.fillStyle = '#F7F3E8';
  ctx.font = 'bold 34px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 32, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const joints = ['leftLeg', 'leftKnee', 'rightLeg', 'rightKnee', 'upperBody', 'headPivot', 'aimPivot'] as const;

function buildSuit(teamColor: string, resolvedSuitHex: string): THREE.Group[] {
  const parts = {
    leftLeg: new THREE.Group(), leftKnee: new THREE.Group(),
    rightLeg: new THREE.Group(), rightKnee: new THREE.Group(),
    upperBody: new THREE.Group(), headPivot: new THREE.Group(), aimPivot: new THREE.Group(),
  };
  const { leftLeg, leftKnee, rightLeg, rightKnee, upperBody, headPivot, aimPivot } = parts;
  const suitMat = new THREE.MeshStandardMaterial({ color: resolvedSuitHex, flatShading: true, roughness: 0.78 });
  const suitDark = new THREE.MeshStandardMaterial({ color: '#334D66', flatShading: true, roughness: 0.80 });
  const vestMat = new THREE.MeshStandardMaterial({ color: teamColor, flatShading: true, roughness: 0.52 });
  const navyMat = new THREE.MeshStandardMaterial({ color: '#22405E', flatShading: true, roughness: 0.70 });
  const ivoryMat = new THREE.MeshStandardMaterial({ color: '#F0E9DA', flatShading: true, roughness: 0.65 });
  const orangeMat = new THREE.MeshStandardMaterial({ color: '#F26419', flatShading: true, roughness: 0.50 });
  const skinMat = new THREE.MeshStandardMaterial({ color: '#E2BD9E', flatShading: true, roughness: 0.84 });
  const visorMat = new THREE.MeshStandardMaterial({ color: '#356E90', flatShading: true, roughness: 0.18, metalness: 0.62 });
  const padMat = new THREE.MeshStandardMaterial({ color: '#4A5F72', flatShading: true, roughness: 0.82 });

  const box = (parent: THREE.Object3D, w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    parent.add(m);
    return m;
  };

  // --- Articulated Legs (thigh + holster/pouch + knee pad + shin + sculpted boot) ---
  const buildLeg = (side: -1 | 1, legPivot: THREE.Group, kneePivot: THREE.Group) => {
    box(legPivot, 0.20, 0.38, 0.22, suitDark, 0, -0.19, 0);
    if (side === 1) {
      box(legPivot, 0.07, 0.18, 0.13, padMat, 0.11, -0.20, -0.02); // thigh drop holster
    } else {
      box(legPivot, 0.06, 0.14, 0.14, orangeMat, -0.11, -0.17, 0); // utility pouch
    }
    box(kneePivot, 0.16, 0.12, 0.08, padMat, 0, 0.01, -0.11); // knee pad
    box(kneePivot, 0.17, 0.30, 0.19, navyMat, 0, -0.15, 0.01); // shin
    box(kneePivot, 0.18, 0.12, 0.29, padMat, 0, -0.34, -0.04); // tactical boot upper
    box(kneePivot, 0.19, 0.04, 0.31, suitDark, 0, -0.40, -0.04); // boot sole
  };
  buildLeg(-1, leftLeg, leftKnee);
  buildLeg(1, rightLeg, rightKnee);

  // Pelvis & tactical utility belt
  box(upperBody, 0.48, 0.14, 0.27, suitDark, 0, 0.05, 0);
  box(upperBody, 0.51, 0.075, 0.30, padMat, 0, 0.08, 0);
  box(upperBody, 0.09, 0.065, 0.05, orangeMat, 0, 0.08, -0.15);
  box(upperBody, 0.10, 0.10, 0.08, suitMat, -0.24, 0.06, -0.04);
  box(upperBody, 0.10, 0.10, 0.08, suitMat, 0.24, 0.06, 0.02);

  // Torso & layered tactical plate carrier vest
  box(upperBody, 0.50, 0.54, 0.28, suitMat, 0, 0.35, 0);
  box(upperBody, 0.54, 0.40, 0.33, vestMat, 0, 0.38, 0);
  box(upperBody, 0.42, 0.30, 0.06, navyMat, 0, 0.40, -0.18);
  // Front triple magazine pouches across chest
  for (let i = -1; i <= 1; i++) {
    box(upperBody, 0.09, 0.15, 0.06, padMat, i * 0.115, 0.28, -0.205);
    box(upperBody, 0.08, 0.03, 0.064, ivoryMat, i * 0.115, 0.34, -0.205);
  }
  // Shoulder pauldrons / harness straps
  box(upperBody, 0.16, 0.06, 0.32, padMat, -0.20, 0.60, 0);
  box(upperBody, 0.16, 0.06, 0.32, padMat, 0.20, 0.60, 0);

  // Coastal comms backpack + radio whip antenna + squad patch
  box(upperBody, 0.34, 0.36, 0.18, padMat, 0, 0.40, 0.23);
  box(upperBody, 0.28, 0.08, 0.19, vestMat, 0, 0.52, 0.23);
  const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, 0.36, 5), navyMat);
  ant.position.set(-0.13, 0.72, 0.24);
  ant.rotation.x = 0.08;
  upperBody.add(ant);
  box(upperBody, 0.03, 0.03, 0.03, orangeMat, -0.13, 0.90, 0.255);

  // Neck collar
  box(upperBody, 0.18, 0.10, 0.18, navyMat, 0, 0.64, -0.01);

  // --- Head + Layered Tactical Helmet + Visor + Headset + NVG Mount ---
  box(headPivot, 0.30, 0.30, 0.30, skinMat, 0, 0.15, 0);
  box(headPivot, 0.31, 0.12, 0.31, navyMat, 0, 0.06, 0); // balaclava
  box(headPivot, 0.36, 0.18, 0.38, vestMat, 0, 0.25, 0.01); // helmet dome
  box(headPivot, 0.39, 0.06, 0.40, navyMat, 0, 0.18, 0.02); // side rim
  box(headPivot, 0.08, 0.03, 0.34, ivoryMat, 0, 0.345, 0.01); // top stripe
  box(headPivot, 0.08, 0.08, 0.06, padMat, 0, 0.28, -0.19); // NVG bracket
  box(headPivot, 0.32, 0.10, 0.07, visorMat, 0, 0.17, -0.155); // visor goggles
  box(headPivot, 0.06, 0.03, 0.02, orangeMat, 0, 0.22, -0.19);
  box(headPivot, 0.06, 0.13, 0.11, padMat, -0.185, 0.14, 0.01); // ear cup L
  box(headPivot, 0.06, 0.13, 0.11, padMat, 0.185, 0.14, 0.01); // ear cup R
  box(headPivot, 0.14, 0.02, 0.02, padMat, -0.10, 0.08, -0.13, 0, 0.5, 0); // boom mic

  const addLimbSegment = (parent: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, thick: number, mat: THREE.Material) => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    const geo = new THREE.BoxGeometry(thick, thick, len);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(a).addScaledVector(dir, 0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.normalize());
    parent.add(mesh);
    return mesh;
  };

  // RIGHT arm: shoulder -> bent elbow down-out -> hand squarely on pistol grip
  const rShoulder = new THREE.Vector3(0.24, 0.04, 0.04);
  const rElbow = new THREE.Vector3(0.27, -0.17, -0.09);
  const rHand = new THREE.Vector3(0.16, -0.06, -0.23);
  addLimbSegment(aimPivot, rShoulder, rElbow, 0.135, suitMat);
  addLimbSegment(aimPivot, rElbow, rHand, 0.118, suitDark);
  box(aimPivot, 0.09, 0.09, 0.10, padMat, rHand.x, rHand.y, rHand.z);
  box(aimPivot, 0.13, 0.08, 0.09, padMat, rElbow.x, rElbow.y, rElbow.z);

  // LEFT arm: shoulder -> bent elbow across chest -> hand cradling under handguard!
  const lShoulder = new THREE.Vector3(-0.30, 0.03, 0.00);
  const lElbow = new THREE.Vector3(-0.18, -0.16, -0.26);
  const lHand = new THREE.Vector3(0.15, -0.02, -0.52);
  addLimbSegment(aimPivot, lShoulder, lElbow, 0.135, suitMat);
  addLimbSegment(aimPivot, lElbow, lHand, 0.118, suitDark);
  box(aimPivot, 0.095, 0.085, 0.105, padMat, lHand.x, lHand.y, lHand.z);
  box(aimPivot, 0.13, 0.08, 0.09, padMat, lElbow.x, lElbow.y, lElbow.z);

  return joints.map(key => parts[key]);
}

export class RemotePlayerModel {
  readonly group = new THREE.Group();
  readonly bodyRoot = new THREE.Group();
  readonly upperBody = new THREE.Group();
  readonly aimPivot = new THREE.Group(); // holds BOTH shoulders/arms + gun rigidly aligned at ANY pitch!
  readonly headPivot = new THREE.Group();
  readonly leftLeg = new THREE.Group();
  readonly leftKnee = new THREE.Group();
  readonly rightLeg = new THREE.Group();
  readonly rightKnee = new THREE.Group();
  readonly weaponSocket = new THREE.Group();
  readonly shieldMesh: THREE.Mesh;
  readonly blobShadow: THREE.Mesh;
  readonly marker: THREE.Sprite;
  private markerTex: THREE.CanvasTexture;
  private markerMat: THREE.SpriteMaterial;
  private readonly parts: { mesh: THREE.Mesh; geometry: RigidPart }[];
  private readonly patch: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly gun: THREE.Mesh;
  private readonly optics = new Map<WeaponId, THREE.Group>();
  private distant = false;
  private ownMaterials: THREE.Material[] = [];
  private ownGeos: THREE.BufferGeometry[] = [];
  private ownTextures: THREE.Texture[] = [];
  private forward = 0;
  private lateral = 0;
  private fallTime = 0;
  private readonly fallAxis = new THREE.Vector3(1, 0, 0);
  private readonly impulse = new THREE.Vector3();
  private recoilKick = 0;
  private currentName: string;
  private currentWeapon: WeaponId;
  readonly team: TeamId;
  readonly accentHex: string;
  readonly isFfa: boolean;

  constructor(
    private readonly assets: PlayerAssets, team: TeamId, name: string,
    accentHex?: string, suitHex?: string, isFfa = false, weapon: WeaponId = 'carbine'
  ) {
    this.currentWeapon = weapon;
    this.team = team;
    this.currentName = name;
    this.isFfa = isFfa;
    this.accentHex = accentHex ?? TEAM_COLORS[team];

    const teamColor = this.accentHex;
    const resolvedSuitHex = suitHex ?? (team === 0 ? '#2C6A91' : '#946224');

    // Blob shadow disc underneath feet
    const shGeo = this.trackGeo(new THREE.CircleGeometry(0.48, 14));
    shGeo.rotateX(-Math.PI / 2);
    const shMat = this.trackMat(new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.30, depthWrite: false }));
    this.blobShadow = new THREE.Mesh(shGeo, shMat);
    this.blobShadow.position.y = 0.02;
    this.group.add(this.blobShadow);

    // Spawn protection shimmer shell
    const shieldGeo = this.trackGeo(new THREE.CylinderGeometry(0.56, 0.56, 1.92, 12, 1, true));
    const shieldMat = this.trackMat(
      new THREE.MeshBasicMaterial({ color: teamColor, transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false })
    );
    this.shieldMesh = new THREE.Mesh(shieldGeo, shieldMat);
    this.shieldMesh.position.y = 0.96;
    this.shieldMesh.visible = false;
    this.group.add(this.shieldMesh);

    this.group.add(this.bodyRoot);

    for (const side of [-1, 1]) {
      const hip = side < 0 ? this.leftLeg : this.rightLeg;
      const knee = side < 0 ? this.leftKnee : this.rightKnee;
      hip.position.set(side * 0.145, 0.80, 0);
      knee.position.set(0, -0.38, 0);
      hip.add(knee);
      this.bodyRoot.add(hip);
    }
    // --- Upper body pivot at hips (y = 0.80) ---
    this.upperBody.position.set(0, 0.80, 0);
    // Natural bladed shooting stance (~10° yaw turns right shoulder slightly back behind stock)
    this.upperBody.rotation.y = 0.18;
    this.bodyRoot.add(this.upperBody);
    this.headPivot.position.set(0, 0.68, -0.01);
    this.headPivot.rotation.y = -0.18;
    this.upperBody.add(this.headPivot);

    // --- Unified Shoulder-Chest Aim Pivot (weapon + BOTH arms pitch together rigidly!) ---
    this.aimPivot.position.set(0.06, 0.50, -0.02);
    this.aimPivot.rotation.y = -0.18;
    this.upperBody.add(this.aimPivot);

    // Shouldered cleanly into right shoulder pocket (buttpad seats against shoulder!)
    this.weaponSocket.position.set(0.16, 0.01, -0.24);
    this.aimPivot.add(this.weaponSocket);

    const suit = assets.suit(teamColor + ':' + resolvedSuitHex, () => buildSuit(teamColor, resolvedSuitHex));
    this.parts = joints.map((key, i) => {
      const geometry = suit[i];
      const mesh = new THREE.Mesh(geometry.near, assets.material);
      this[key].add(mesh);
      return { mesh, geometry };
    });
    const initial = assets.weapon(this.currentWeapon);
    this.gun = new THREE.Mesh(initial.near, assets.material);
    this.weaponSocket.add(this.gun);
    this.setWeapon(this.currentWeapon);

    const patchLabel = this.isFfa
      ? (name.trim()[0]?.toUpperCase() || 'F')
      : team === 0 ? 'C' : 'A';
    const numTex = makeNumberPlateTexture(patchLabel, teamColor);
    this.ownTextures.push(numTex);
    const patchMat = this.trackMat(new THREE.MeshBasicMaterial({ map: numTex }));
    const patch = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(0.18, 0.18)), patchMat);
    patch.position.set(0, 0.36, 0.325);
    this.upperBody.add(patch);
    this.patch = patch;

    // Overhead team marker (hidden behind walls via depthTest + explicit LOS check in engine)
    const mk = makeMarkerSprite(team, name, this.accentHex, this.isFfa);
    this.marker = mk.sprite;
    this.markerTex = mk.tex;
    this.markerMat = mk.mat;
    this.group.add(this.marker);
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.ownMaterials.push(m);
    return m;
  }
  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.ownGeos.push(g);
    return g;
  }

  prepareDetails(renderer: THREE.WebGLRenderer, camera: THREE.Camera, scene: THREE.Scene): void {
    renderer.initTexture(this.patch.material.map!);
    renderer.initTexture(this.markerTex);
    // Nameplates stay hidden until line of sight opens. Compile the sprite
    // and suit variants here without changing visibility or drawing a frame.
    renderer.compile(this.group, camera, scene);
  }

  private setWeapon(id: WeaponId): void {
    const previous = this.optics.get(this.currentWeapon);
    if (previous) this.weaponSocket.remove(previous);
    this.currentWeapon = id;
    const gun = this.assets.weapon(id);
    this.gun.geometry = this.distant ? gun.far : gun.near;
    if (!this.distant && gun.details.children.length) {
      let optics = this.optics.get(id);
      if (!optics) {
        optics = gun.details.clone();
        this.optics.set(id, optics);
      }
      this.weaponSocket.add(optics);
    }
  }

  getMuzzleWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    out.copy(this.assets.weapon(this.currentWeapon).muzzle);
    this.weaponSocket.localToWorld(out);
    return out;
  }

  updateName(name: string): void {
    if (name === this.currentName) return;
    this.currentName = name;
    this.group.remove(this.marker);
    this.markerTex.dispose();
    this.markerMat.dispose();
    const mk = makeMarkerSprite(this.team, name, this.accentHex, this.isFfa);
    (this as { marker: THREE.Sprite }).marker = mk.sprite;
    this.markerTex = mk.tex;
    this.markerMat = mk.mat;
    this.group.add(this.marker);
  }

  setFallDirection(dx: number, dz: number): void {
    // The kill feed precedes the death snapshot. Hold the direction until
    // interpolation reaches it, leaving the living pose untouched.
    this.impulse.set(dx, 0, dz).normalize();
  }

  private fall(dt: number, ground: number, reduced: boolean): void {
    if (!this.fallTime) {
      const { x, z } = this.impulse;
      const yaw = this.group.rotation.y;
      // Convert the world impulse to the player's yaw frame. Rotate about
      // the horizontal axis perpendicular to it, pivoting around the hips.
      if (x || z) {
        this.fallAxis.set(x * Math.sin(yaw) + z * Math.cos(yaw), 0, z * Math.sin(yaw) - x * Math.cos(yaw));
      } else {
        this.fallAxis.set(1, 0, 0);
      }
      this.impulse.set(0, 0, 0);
    }
    this.fallTime = reduced ? 1 : Math.min(1, this.fallTime + dt / 0.52);
    const t = this.fallTime;
    const angle = THREE.MathUtils.smoothstep(t, 0, 0.93) * Math.PI / 2;
    const hip = this.upperBody.position.y;
    const shift = (0.26 - hip) * Math.sin(angle);
    const side = -this.fallAxis.z;
    const clearance = 0.245 + 0.045 * Math.abs(side);
    this.bodyRoot.quaternion.setFromAxisAngle(this.fallAxis, angle);
    this.bodyRoot.position.set(
      -this.fallAxis.z * shift,
      clearance * (1 - Math.cos(angle)) + ground * t * t,
      this.fallAxis.x * shift
    );
    const blend = reduced ? 1 : 1 - Math.exp(-12 * dt);
    const relax = THREE.MathUtils.lerp;
    this.upperBody.rotation.x = relax(this.upperBody.rotation.x, 0, blend);
    this.upperBody.rotation.z = relax(this.upperBody.rotation.z, 0, blend);
    this.aimPivot.rotation.x = relax(this.aimPivot.rotation.x, -1.25, blend);
    this.aimPivot.rotation.z = relax(this.aimPivot.rotation.z, 0.34, blend);
    this.leftLeg.rotation.x = relax(this.leftLeg.rotation.x, 0.16, blend);
    this.rightLeg.rotation.x = relax(this.rightLeg.rotation.x, -0.06, blend);
    // On a side fall, fold the upper leg across instead of leaving it suspended.
    this.leftLeg.rotation.z = relax(this.leftLeg.rotation.z, -0.17 + Math.max(0, side) * 0.42, blend);
    this.rightLeg.rotation.z = relax(this.rightLeg.rotation.z, 0.15 + Math.min(0, side) * 0.39, blend);
    this.leftKnee.rotation.x = relax(this.leftKnee.rotation.x, -0.34, blend);
    this.rightKnee.rotation.x = relax(this.rightKnee.rotation.x, -0.12, blend);
  }

  update(dt: number, frame: RemoteFrame): void {
    const { alive, crouching, grounded, protected: isProtected, reloading, firing,
      pitch, weaponId, markerVisible, shadowOffsetY, viewDistanceSq } = frame;
    // Two thresholds prevent flicker as a moving player crosses the boundary.
    const distant = viewDistanceSq > (this.distant ? 14 * 14 : 17 * 17);
    if (distant !== this.distant) {
      this.distant = distant;
      this.patch.visible = !distant;
      for (const { mesh, geometry } of this.parts) mesh.geometry = distant ? geometry.far : geometry.near;
      this.setWeapon(weaponId);
    } else if (weaponId !== this.currentWeapon) {
      this.setWeapon(weaponId);
    }
    this.marker.visible = alive && markerVisible;
    // Keep blob shadow anchored on the ground/support surface directly below the player while jumping
    const heightAboveGround = Math.max(0, -shadowOffsetY);
    this.blobShadow.position.y = shadowOffsetY + 0.02;
    const shadowScale = Math.max(0.45, 1 - heightAboveGround * 0.22);
    this.blobShadow.scale.set(shadowScale, 1, shadowScale);
    (this.blobShadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0.08, 0.30 - heightAboveGround * 0.08);
    this.shieldMesh.visible = alive && isProtected;
    if (this.shieldMesh.visible) {
      this.shieldMesh.rotation.y += dt * 1.6;
      this.shieldMesh.scale.y = crouching ? 0.68 : 1.0;
      this.shieldMesh.position.y = crouching ? 0.65 : 0.96;
      const sm = this.shieldMesh.material as THREE.MeshBasicMaterial;
      sm.opacity = 0.20 + Math.sin(performance.now() * 0.01) * 0.08;
    }

    if (!alive) {
      this.fall(dt, shadowOffsetY, frame.reducedMotion);
      return;
    }

    const respawned = this.fallTime > 0;
    if (respawned) {
      this.fallTime = this.forward = this.lateral = this.recoilKick = 0;
      this.bodyRoot.position.set(0, 0, 0);
      this.bodyRoot.quaternion.identity();
    }
    const blend = respawned ? 1 : 1 - Math.exp(-16 * dt);
    const lerp = THREE.MathUtils.lerp;
    const dist = Math.hypot(frame.dx, frame.dz);
    const yaw = this.group.rotation.y;
    const travel = dist > 0.0001 && grounded ? Math.min(1, frame.speed / 5) / dist : 0;
    const forward = -(frame.dx * Math.sin(yaw) + frame.dz * Math.cos(yaw)) * travel;
    const side = (frame.dx * Math.cos(yaw) - frame.dz * Math.sin(yaw)) * travel;
    this.forward = lerp(this.forward, forward, blend);
    this.lateral = lerp(this.lateral, side, blend);

    // One half-cycle per footstep, including backward travel and strafes.
    const phase = frame.step * Math.PI;
    const swing = Math.sin(phase);
    const passing = Math.cos(phase);
    const pace = Math.min(1, Math.hypot(this.forward, this.lateral));
    const run = frame.sprinting && !crouching;
    const stride = run ? 0.62 : 0.43;
    const weight = frame.reducedMotion ? 0 : pace;
    const drop = crouching ? 0 : (run ? 0.083 : 0.045) * swing * swing * weight;
    const targetHipY = (crouching ? 0.38 : 0.80) - drop;
    const hipY = lerp(this.upperBody.position.y, targetHipY, blend);
    this.upperBody.position.y = this.leftLeg.position.y = this.rightLeg.position.y = hipY;
    const lean = crouching ? -0.26 : (run ? -0.14 : -0.045) * this.forward * weight;
    this.upperBody.rotation.x = lerp(this.upperBody.rotation.x, lean, blend);
    this.upperBody.rotation.z = lerp(this.upperBody.rotation.z, (-0.075 * this.lateral + 0.025 * swing) * weight, blend);
    this.headPivot.position.y = lerp(this.headPivot.position.y, crouching ? 0.57 : 0.68, blend);
    this.aimPivot.position.y = lerp(this.aimPivot.position.y, crouching ? 0.42 : 0.50, blend);
    this.marker.position.y = crouching ? 1.66 : 2.28;

    // Flex the returning knee and compensate at the hip to lift the boot.
    // Keep the support leg extended and blend into jumps and kneeling.
    const leftLift = Math.max(0, passing) * pace * (run ? 1.04 : 0.64);
    const rightLift = Math.max(0, -passing) * pace * (run ? 1.04 : 0.64);
    const reach = swing * this.forward * (crouching ? 0.18 : stride);
    const lateral = grounded ? swing * this.lateral * (crouching ? 0.15 : stride * 0.76) : 0;
    const legBlend = respawned ? 1 : 1 - Math.exp(-26 * dt);
    this.leftLeg.rotation.z = lerp(this.leftLeg.rotation.z, lateral, legBlend);
    this.rightLeg.rotation.z = lerp(this.rightLeg.rotation.z, -lateral, legBlend);
    this.leftLeg.rotation.x = lerp(this.leftLeg.rotation.x,
      !grounded ? 0.48 : crouching ? 1.42 + reach : reach + leftLift * 0.5, legBlend);
    this.rightLeg.rotation.x = lerp(this.rightLeg.rotation.x,
      !grounded ? -0.28 : crouching ? -0.18 - reach : -reach + rightLift * 0.5, legBlend);
    this.leftKnee.rotation.x = lerp(this.leftKnee.rotation.x,
      !grounded ? -0.78 : crouching ? -2.2 - 0.2 * leftLift : -leftLift, legBlend);
    this.rightKnee.rotation.x = lerp(this.rightKnee.rotation.x,
      !grounded ? -0.52 : crouching ? -1.39 - 0.2 * rightLift : -rightLift, legBlend);

    if (firing) this.recoilKick = 0.085;
    else this.recoilKick = Math.max(0, this.recoilKick - dt * 0.55);

    const clampedPitch = Math.max(-0.9, Math.min(0.9, pitch));
    const pitchComp = -this.upperBody.rotation.x;
    this.headPivot.rotation.x = THREE.MathUtils.lerp(
      this.headPivot.rotation.x,
      clampedPitch * 0.55 + pitchComp,
      blend
    );
    const reloadTiltX = reloading ? -0.35 : 0;
    const reloadTiltZ = reloading ? 0.32 : 0;
    this.aimPivot.rotation.x = THREE.MathUtils.lerp(
      this.aimPivot.rotation.x,
      clampedPitch + pitchComp + reloadTiltX + this.recoilKick,
      blend
    );
    this.aimPivot.rotation.z = THREE.MathUtils.lerp(this.aimPivot.rotation.z, reloadTiltZ, blend);
    this.weaponSocket.position.z = -0.24 + this.recoilKick * 0.45;
  }

  dispose(): void {
    this.markerTex.dispose();
    this.markerMat.dispose();
    for (const t of this.ownTextures) t.dispose();
    for (const g of this.ownGeos) g.dispose();
    for (const m of this.ownMaterials) m.dispose();
  }
}
