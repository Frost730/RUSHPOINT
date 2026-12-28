import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { WeaponId } from '../shared/types.js';

export interface BuiltWeapon {
  group: THREE.Group;
  muzzleLocal: THREE.Vector3;
  ejectLocal: THREE.Vector3;
  leftHandLocal: THREE.Vector3;
  rightHandLocal: THREE.Vector3;
  pumpPart?: THREE.Group;
  slidePart?: THREE.Group;
  boltPart?: THREE.Group;
  magPart?: THREE.Group;
  geos: THREE.BufferGeometry[];
  mats: THREE.Material[];
}

export interface WeaponMaterials {
  steelDark: THREE.MeshStandardMaterial;
  steelMid: THREE.MeshStandardMaterial;
  polymer: THREE.MeshStandardMaterial;
  rifleTan: THREE.MeshStandardMaterial;
  ivory: THREE.MeshStandardMaterial;
  orange: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  rubber: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  shellRed: THREE.MeshStandardMaterial;
  opticGlass: THREE.MeshStandardMaterial;
  glowDot: THREE.MeshBasicMaterial;
  lensWhite: THREE.MeshBasicMaterial;
  cyanAccent: THREE.MeshStandardMaterial;
}

export function createWeaponMaterials(): { mats: WeaponMaterials; list: THREE.Material[] } {
  const m: WeaponMaterials = {
    // A cool reflection floor keeps the steel readable in shadow without a cubemap.
    steelDark: new THREE.MeshStandardMaterial({ color: '#2B3845', emissive: '#0D141C', flatShading: true, roughness: 0.4, metalness: 0.42 }),
    steelMid: new THREE.MeshStandardMaterial({ color: '#75899A', emissive: '#16212A', flatShading: true, roughness: 0.33, metalness: 0.54 }),
    polymer: new THREE.MeshStandardMaterial({ color: '#394550', flatShading: true, roughness: 0.8, metalness: 0.04 }),
    rifleTan: new THREE.MeshStandardMaterial({ color: '#D0B789', flatShading: true, roughness: 0.62, metalness: 0.08 }),
    ivory: new THREE.MeshStandardMaterial({ color: '#F0E9DA', flatShading: true, roughness: 0.62, metalness: 0.05 }),
    orange: new THREE.MeshStandardMaterial({ color: '#F26419', flatShading: true, roughness: 0.48, metalness: 0.12 }),
    wood: new THREE.MeshStandardMaterial({ color: '#AA6036', flatShading: true, roughness: 0.54 }),
    rubber: new THREE.MeshStandardMaterial({ color: '#171C21', flatShading: true, roughness: 0.92, metalness: 0.04 }),
    brass: new THREE.MeshStandardMaterial({ color: '#EAB955', emissive: '#261803', flatShading: true, roughness: 0.32, metalness: 0.56 }),
    shellRed: new THREE.MeshStandardMaterial({ color: '#C63D32', flatShading: true, roughness: 0.55, metalness: 0.08 }),
    opticGlass: new THREE.MeshStandardMaterial({
      color: '#5CE1F5',
      flatShading: true,
      roughness: 0.1,
      metalness: 0.45,
      transparent: true,
      opacity: 0.15,
      depthWrite: false,
    }),
    glowDot: new THREE.MeshBasicMaterial({ color: '#FF6020', toneMapped: false }),
    lensWhite: new THREE.MeshBasicMaterial({ color: '#FFF6D8' }),
    cyanAccent: new THREE.MeshStandardMaterial({ color: '#22B8CF', flatShading: true, roughness: 0.5, metalness: 0.15 }),
  };
  return { mats: m, list: Object.values(m) };
}

// Only combine siblings with the same opaque finish. A magazine, slide, bolt
// or pump stays on its own pivot, and lenses keep their transparency order.
export function batchViewWeapon(group: THREE.Group, geos: THREE.BufferGeometry[]): void {
  const batches = new Map<THREE.Material, THREE.Mesh[]>();
  for (const part of group.children) {
    if (part instanceof THREE.Group) batchViewWeapon(part, geos);
    if (!(part instanceof THREE.Mesh)) continue;
    if (part.material.transparent) {
      geos.push(part.geometry);
      continue;
    }
    let batch = batches.get(part.material);
    if (!batch) batches.set(part.material, batch = []);
    batch.push(part);
  }
  for (const [material, pieces] of batches) {
    if (pieces.length === 1) {
      geos.push(pieces[0].geometry);
      continue;
    }
    const geometry = mergeGeometries(pieces.map(piece => {
      piece.updateMatrix();
      return piece.geometry.applyMatrix4(piece.matrix);
    }));
    group.remove(...pieces);
    group.add(new THREE.Mesh(geometry, material));
    geos.push(geometry);
  }
}

export function buildDetailedWeapon(
  id: WeaponId,
  sharedMats?: WeaponMaterials,
  isFirstPerson = true
): BuiltWeapon {
  const created = sharedMats ? null : createWeaponMaterials();
  const M = sharedMats ?? created!.mats;
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = created ? created.list : [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const box = (
    parent: THREE.Object3D,
    w: number, h: number, d: number,
    mat: THREE.Material,
    x: number, y: number, z: number,
    rx = 0, ry = 0, rz = 0
  ) => {
    const mesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, h, d)), mat);
    mesh.position.set(x, y, z);
    if (rx || ry || rz) mesh.rotation.set(rx, ry, rz);
    parent.add(mesh);
    return mesh;
  };
  const cyl = (
    parent: THREE.Object3D,
    rTop: number, rBot: number, len: number, segs: number,
    mat: THREE.Material,
    x: number, y: number, z: number,
    rx = Math.PI / 2, ry = 0, rz = 0
  ) => {
    const mesh = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(rTop, rBot, len, segs)), mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    parent.add(mesh);
    return mesh;
  };

  const group = new THREE.Group();
  let muzzleLocal = new THREE.Vector3(0, 0.025, -0.58);
  let ejectLocal = new THREE.Vector3(0.04, 0.03, -0.10);
  let leftHandLocal = new THREE.Vector3(0, -0.025, -0.28);
  let rightHandLocal = new THREE.Vector3(0, -0.075, 0.01);
  let pumpPart: THREE.Group | undefined;
  let slidePart: THREE.Group | undefined;
  let boltPart: THREE.Group | undefined;
  let magPart: THREE.Group | undefined;

  if (id === 'carbine') {
    // Harbor Carbine — unmistakable SCAR/ACR-inspired coastal assault rifle
    // (Matte khaki-tan monolithic upper, extended slotted M-LOK handguard, tubular red-dot, full boot stock!)

    // Monolithic tan upper receiver + chamfered top shoulders + dark lower magwell
    box(group, 0.054, 0.054, 0.44, M.rifleTan, 0, 0.024, -0.18);
    box(group, 0.044, 0.016, 0.43, M.steelDark, 0, 0.052, -0.18); // dark top rail spine
    box(group, 0.058, 0.024, 0.24, M.rifleTan, 0, 0.016, -0.10); // flared mid-body shoulder
    box(group, 0.048, 0.040, 0.21, M.polymer, 0, -0.024, -0.10); // dark lower receiver & magwell
    // Sloped forward nose bevel
    box(group, 0.050, 0.028, 0.06, M.steelMid, 0, 0.036, -0.40, 0.28);

    // Brass ejection port, hinged dust cover, shell deflector & ambidextrous charging handle
    box(group, 0.012, 0.024, 0.072, M.brass, 0.026, 0.024, -0.088);
    box(group, 0.012, 0.009, 0.078, M.steelDark, 0.027, 0.008, -0.088);
    box(group, 0.018, 0.022, 0.020, M.steelDark, 0.030, 0.024, -0.038, 0, 0.35, 0); // shell deflector
    box(group, 0.026, 0.012, 0.014, M.steelDark, -0.036, 0.028, -0.22); // left folding charging handle
    cyl(group, 0.008, 0.008, 0.018, 6, M.orange, -0.048, 0.028, -0.22, 0, 0, Math.PI / 2); // orange knob tip
    // Fire selector lever & mag release paddle
    box(group, 0.012, 0.010, 0.026, M.orange, -0.028, -0.014, -0.032, 0.35);
    box(group, 0.010, 0.014, 0.022, M.steelMid, 0.026, -0.024, -0.108);

    // Angled rubberized pistol grip + oversized winter trigger guard + match trigger
    box(group, 0.036, 0.118, 0.048, M.rubber, 0, -0.085, 0.015, 0.30);
    box(group, 0.038, 0.072, 0.030, M.rifleTan, 0, -0.086, 0.020, 0.30); // tan backstrap inlay
    box(group, 0.016, 0.010, 0.062, M.polymer, 0, -0.062, -0.038);
    box(group, 0.008, 0.024, 0.010, M.orange, 0, -0.048, -0.028, 0.22);

    // Flared magwell collar + wide 5.56 curved polymer magazine (seamless parent-child forward curve!)
    box(group, 0.054, 0.016, 0.078, M.steelDark, 0, -0.048, -0.155);
    magPart = new THREE.Group();
    magPart.position.set(0, -0.045, -0.155);
    // Upper straight section seated cleanly inside the magwell
    box(magPart, 0.040, 0.082, 0.068, M.rifleTan, 0, -0.032, 0);
    // Seam collar hiding the bend cleanly
    box(magPart, 0.044, 0.012, 0.072, M.polymer, 0, -0.066, 0);
    // Lower curved section pivoted cleanly forward (+X rotation tilts downward vector toward -Z!)
    const lowerMag = new THREE.Group();
    lowerMag.position.set(0, -0.068, 0);
    lowerMag.rotation.x = 0.18;
    box(lowerMag, 0.038, 0.092, 0.066, M.rifleTan, 0, -0.046, 0);
    // Side ammo window showing stacked brass 5.56 rounds (flush in lowerMag local space!)
    box(lowerMag, 0.0405, 0.058, 0.026, M.steelDark, 0, -0.044, 0);
    box(lowerMag, 0.042, 0.048, 0.014, M.brass, 0, -0.044, 0);
    // Orange floorplate & rubber mag-pull loop (flush at bottom of curve!)
    box(lowerMag, 0.042, 0.015, 0.072, M.orange, 0, -0.094, 0);
    box(lowerMag, 0.020, 0.018, 0.030, M.rubber, 0, -0.109, 0);
    magPart.add(lowerMag);
    group.add(magPart);

    // Extended slender M-LOK tactical handguard + grip panels + side laser/PEQ box!
    box(group, 0.052, 0.054, 0.25, M.rifleTan, 0, 0.012, -0.32);
    box(group, 0.056, 0.020, 0.14, M.rubber, 0, 0.008, -0.31); // ribbed side rail cover
    // Recessed dark M-LOK vent slots
    for (let i = 0; i < 4; i++) {
      box(group, 0.058, 0.008, 0.026, M.steelDark, 0, 0.024, -0.24 - i * 0.048);
    }
    // Tactical PEQ laser/designator box mounted on upper-left rail (iconic rifle silhouette in FPS!)
    if (isFirstPerson) {
      box(group, 0.026, 0.026, 0.082, M.steelDark, -0.036, 0.030, -0.34);
      box(group, 0.016, 0.010, 0.028, M.orange, -0.036, 0.044, -0.35);
      cyl(group, 0.006, 0.006, 0.010, 6, M.glowDot, -0.036, 0.030, -0.383);
    } else {
      box(group, 0.022, 0.022, 0.068, M.steelDark, -0.034, 0.028, -0.34);
    }
    // Continuous top Picatinny rail teeth
    const toothCount = isFirstPerson ? 10 : 6;
    for (let i = 0; i < toothCount; i++) {
      box(group, 0.026, 0.007, 0.016, M.steelMid, 0, 0.060, 0.02 - i * 0.044);
    }
    // Angled handstop foregrip under handguard
    box(group, 0.030, 0.046, 0.078, M.rubber, 0, -0.030, -0.32, -0.38);

    // Long exposed fluted rifle barrel + stepped gas block + folding iron post + 3-prong flash hider
    cyl(group, 0.013, 0.015, 0.25, 8, M.steelDark, 0, 0.024, -0.54);
    cyl(group, 0.010, 0.010, 0.11, 6, M.steelMid, 0, 0.040, -0.45); // upper gas piston rod
    box(group, 0.028, 0.048, 0.042, M.steelDark, 0, 0.028, -0.47); // stepped gas block
    box(group, 0.010, 0.030, 0.014, M.steelMid, 0, 0.062, -0.47); // front flip-up sight post
    box(group, 0.0035, 0.005, 0.004, M.glowDot, 0, 0.074, -0.47);
    // 3-prong tactical muzzle flash hider + orange collar ring
    cyl(group, 0.019, 0.019, 0.020, 8, M.orange, 0, 0.024, -0.648);
    cyl(group, 0.018, 0.018, 0.028, 8, M.steelDark, 0, 0.024, -0.668);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
      box(
        group,
        0.007,
        0.007,
        0.042,
        M.steelDark,
        Math.cos(a) * 0.013,
        0.024 + Math.sin(a) * 0.013,
        -0.695
      );
    }

    // Iconic HOLLOW TUBULAR CANTILEVER RED-DOT (Aimpoint-style round tube — totally distinct from SMG's square box!)
    box(group, 0.024, 0.010, 0.044, M.steelDark, 0, 0.059, -0.068); // slim riser base below tube aperture
    box(group, 0.020, 0.010, 0.028, M.steelMid, 0, 0.063, -0.075, -0.20); // low cantilever arm
    const ringSegs = 10;
    const tubeR = 0.024;
    const tubeLen = 0.068;
    const opticY = 0.090;
    const opticZ = -0.075;
    for (let i = 0; i < ringSegs; i++) {
      const ang = (i / ringSegs) * Math.PI * 2;
      const sx = Math.cos(ang) * tubeR;
      const sy = opticY + Math.sin(ang) * tubeR;
      box(group, 0.017, 0.0055, tubeLen, M.steelDark, sx, sy, opticZ, 0, 0, ang + Math.PI / 2);
    }
    // Front/rear optic cap rings + flipped-open top lens cap + turret knobs!
    cyl(group, 0.010, 0.010, 0.014, 6, M.steelMid, 0, opticY + 0.029, opticZ - 0.004, 0, 0, 0); // elevation cap
    cyl(group, 0.010, 0.010, 0.014, 6, M.orange, 0.029, opticY, opticZ - 0.004, 0, 0, Math.PI / 2); // windage cap
    box(group, 0.034, 0.006, 0.016, M.rubber, 0, opticY + 0.031, opticZ - 0.028, -0.55); // open flip cap
    cyl(group, 0.022, 0.022, 0.002, 10, M.opticGlass, 0, opticY, opticZ);
    box(group, 0.0032, 0.0032, 0.004, M.glowDot, 0, opticY, opticZ); // dead-center red dot!

    // Full SCAR-style hinged rifle boot stock with raised cheek riser & thick rubber buttpad
    box(group, 0.044, 0.056, 0.040, M.steelDark, 0, 0.014, 0.06); // folding hinge knuckle
    box(group, 0.042, 0.072, 0.21, M.rifleTan, 0, 0.006, 0.175); // main stock body
    box(group, 0.046, 0.024, 0.14, M.ivory, 0, 0.040, 0.175); // raised adjustable cheekpiece
    box(group, 0.036, 0.036, 0.10, M.polymer, 0, -0.024, 0.18, 0.16); // angled lower toe
    box(group, 0.046, 0.118, 0.028, M.rubber, 0, -0.006, 0.292); // thick stepped recoil pad
    box(group, 0.050, 0.012, 0.016, M.orange, 0, 0.028, 0.265); // rear sling plate accent

    muzzleLocal = new THREE.Vector3(0, 0.024, -0.71);
    ejectLocal = new THREE.Vector3(0.042, 0.028, -0.088);
    leftHandLocal = new THREE.Vector3(-0.004, -0.038, -0.32);
    rightHandLocal = new THREE.Vector3(0, -0.080, 0.015);
  } else if (id === 'smg') {
    // Compact machined Skiff SMG body
    box(group, 0.060, 0.082, 0.27, M.steelDark, 0, 0.012, -0.09);
    box(group, 0.064, 0.044, 0.19, M.cyanAccent, 0, 0.030, -0.10);
    box(group, 0.056, 0.028, 0.10, M.ivory, 0, 0.044, -0.04);
    // Side bolt handle & ejection slot
    box(group, 0.014, 0.024, 0.052, M.steelMid, 0.029, 0.028, -0.095);
    box(group, 0.020, 0.014, 0.014, M.orange, -0.038, 0.038, -0.17);

    // Pistol grip & trigger guard
    box(group, 0.038, 0.108, 0.046, M.rubber, 0, -0.075, 0.005, 0.26);
    box(group, 0.016, 0.010, 0.052, M.polymer, 0, -0.055, -0.042);

    // Long curved stick mag (forward)
    magPart = new THREE.Group();
    magPart.position.set(0, -0.040, -0.145);
    box(magPart, 0.034, 0.175, 0.046, M.steelDark, 0, -0.085, -0.01, -0.10);
    box(magPart, 0.038, 0.026, 0.050, M.orange, 0, -0.115, -0.014, -0.10);
    box(magPart, 0.038, 0.014, 0.050, M.rubber, 0, -0.172, -0.020, -0.10);
    group.add(magPart);

    // Barrel shroud + stubby suppressor + side flashlight
    cyl(group, 0.024, 0.026, 0.13, 8, M.steelDark, 0, 0.018, -0.27);
    cyl(group, 0.026, 0.026, 0.020, 8, M.orange, 0, 0.018, -0.325);
    cyl(group, 0.020, 0.020, 0.06, 8, M.steelMid, 0, 0.018, -0.355);
    // Side mini flashlight
    cyl(group, 0.012, 0.012, 0.075, 6, M.polymer, 0.036, 0.010, -0.22);
    cyl(group, 0.011, 0.011, 0.008, 6, M.lensWhite, 0.036, 0.010, -0.26);

    // Stubby vertical foregrip
    box(group, 0.030, 0.078, 0.032, M.rubber, 0, -0.056, -0.22, -0.08);

    // Top rail & micro reflex sight
    for (let i = 0; i < 5; i++) {
      box(group, 0.026, 0.008, 0.016, M.steelDark, 0, 0.062, 0.0 - i * 0.048);
    }
    box(group, 0.036, 0.012, 0.052, M.steelDark, 0, 0.068, -0.08);
    box(group, 0.006, 0.030, 0.036, M.steelDark, -0.016, 0.088, -0.08);
    box(group, 0.006, 0.030, 0.036, M.steelDark, 0.016, 0.088, -0.08);
    box(group, 0.036, 0.006, 0.036, M.steelDark, 0, 0.102, -0.08);
    box(group, 0.026, 0.024, 0.004, M.opticGlass, 0, 0.086, -0.084);
    box(group, 0.0030, 0.0030, 0.004, M.glowDot, 0, 0.086, -0.084); // pinpoint reflex dot!

    // Skeletal folding stock
    box(group, 0.010, 0.012, 0.18, M.steelMid, 0.015, 0.028, 0.13);
    box(group, 0.010, 0.012, 0.18, M.steelMid, 0.015, -0.010, 0.13, -0.10);
    box(group, 0.032, 0.095, 0.022, M.rubber, 0.006, 0.004, 0.22);

    muzzleLocal = new THREE.Vector3(0, 0.018, -0.39);
    ejectLocal = new THREE.Vector3(0.038, 0.028, -0.095);
    leftHandLocal = new THREE.Vector3(-0.006, -0.051, -0.22);
    rightHandLocal = new THREE.Vector3(0, -0.075, 0.005);
  } else if (id === 'shotgun') {
    // Heavy steel receiver
    box(group, 0.062, 0.082, 0.24, M.steelDark, 0, 0.016, -0.09);
    // Recessed brass/shell ejection port (right side)
    box(group, 0.014, 0.030, 0.086, M.shellRed, 0.026, 0.022, -0.09);
    box(group, 0.014, 0.030, 0.022, M.brass, 0.027, 0.022, -0.056);
    // Side shell saddle with 4 visible red/brass 12ga shells (left side!)
    box(group, 0.016, 0.048, 0.145, M.polymer, -0.036, 0.014, -0.09);
    for (let i = 0; i < 4; i++) {
      const sz = -0.038 - i * 0.034;
      cyl(group, 0.012, 0.012, 0.046, 6, M.shellRed, -0.046, 0.014, sz, 0, 0, 0);
      cyl(group, 0.0125, 0.0125, 0.014, 6, M.brass, -0.046, -0.012, sz, 0, 0, 0);
    }

    // Twin upper barrel + vented sight rib + raised front fiber-optic sight tower!
    cyl(group, 0.020, 0.022, 0.48, 8, M.steelMid, 0, 0.036, -0.42);
    box(group, 0.014, 0.010, 0.44, M.steelDark, 0, 0.058, -0.41); // vented top rib
    box(group, 0.012, 0.022, 0.022, M.steelDark, 0, 0.072, -0.62); // front sight ramp pedestal
    box(group, 0.0055, 0.0065, 0.014, M.glowDot, 0, 0.085, -0.62); // bright raised fiber-optic bead!
    cyl(group, 0.018, 0.018, 0.40, 8, M.steelDark, 0, -0.004, -0.38); // mag tube
    box(group, 0.044, 0.072, 0.026, M.steelMid, 0, 0.016, -0.51); // front barrel clamp
    cyl(group, 0.020, 0.020, 0.018, 8, M.orange, 0, -0.004, -0.575); // mag cap accent

    // Wide-open luminous tactical shotgun rear wing sight (clear central gap framing front bead!)
    box(group, 0.052, 0.010, 0.026, M.steelMid, 0, 0.062, -0.01); // rear sight base
    box(group, 0.008, 0.032, 0.018, M.steelDark, -0.021, 0.082, -0.01); // left wing post
    box(group, 0.008, 0.032, 0.018, M.steelDark, 0.021, 0.082, -0.01); // right wing post
    box(group, 0.004, 0.006, 0.006, M.cyanAccent, -0.019, 0.085, 0.001); // left tritium alignment dot
    box(group, 0.004, 0.006, 0.006, M.cyanAccent, 0.019, 0.085, 0.001); // right tritium alignment dot
    // Low center U-notch saddle so front bead sits cleanly framed right above it
    box(group, 0.034, 0.008, 0.016, M.steelDark, 0, 0.070, -0.01);

    // Animated ribbed orange pump slide forend!
    pumpPart = new THREE.Group();
    pumpPart.position.set(0, -0.010, -0.33);
    box(pumpPart, 0.064, 0.060, 0.165, M.orange, 0, 0, 0);
    for (let i = 0; i < 5; i++) {
      box(pumpPart, 0.069, 0.052, 0.014, M.rubber, 0, -0.004, -0.06 + i * 0.03);
    }
    group.add(pumpPart);

    // Classic walnut wooden stock + pistol neck + rubber recoil pad
    box(group, 0.046, 0.088, 0.088, M.wood, 0, -0.036, 0.035, 0.42);
    box(group, 0.050, 0.092, 0.21, M.wood, 0, -0.036, 0.165, 0.18);
    box(group, 0.052, 0.036, 0.18, M.ivory, 0, 0.008, 0.18, 0.16); // subtle ivory coastal trim
    box(group, 0.054, 0.122, 0.028, M.rubber, 0, -0.050, 0.275, 0.14);
    box(group, 0.016, 0.010, 0.058, M.polymer, 0, -0.040, -0.030); // trigger guard

    muzzleLocal = new THREE.Vector3(0, 0.036, -0.66);
    ejectLocal = new THREE.Vector3(0.042, 0.026, -0.09);
    leftHandLocal = new THREE.Vector3(0, -0.045, -0.33);
    rightHandLocal = new THREE.Vector3(0, -0.055, 0.025);
  } else if (id === 'sniper') {
    // Tidebolt SR — long-range precision coastal bolt-action sniper rifle!
    // Precision matte chassis stock + ivory upper shroud + orange stripe
    box(group, 0.052, 0.068, 0.34, M.polymer, 0, 0.008, -0.10);
    box(group, 0.056, 0.036, 0.24, M.ivory, 0, 0.032, -0.10);
    box(group, 0.058, 0.012, 0.14, M.cyanAccent, 0, 0.014, -0.26); // sleek coastal marking
    // Free-floated forend chassis + folded twin bipod legs underneath
    box(group, 0.048, 0.052, 0.28, M.polymer, 0, 0.010, -0.38);
    box(group, 0.010, 0.010, 0.18, M.steelMid, -0.024, -0.026, -0.44, -0.06);
    box(group, 0.010, 0.010, 0.18, M.steelMid, 0.024, -0.026, -0.44, -0.06);
    box(group, 0.016, 0.016, 0.024, M.rubber, -0.024, -0.032, -0.53);
    box(group, 0.016, 0.016, 0.024, M.rubber, 0.024, -0.032, -0.53);

    // Long heavy fluted barrel + slotted rectangular muzzle brake
    cyl(group, 0.014, 0.017, 0.44, 8, M.steelMid, 0, 0.028, -0.64);
    box(group, 0.030, 0.028, 0.088, M.steelDark, 0, 0.028, -0.87);
    box(group, 0.032, 0.020, 0.014, M.orange, 0, 0.028, -0.845);

    // Animated bolt-action handle & receiver bolt body (cycles cleanly after shot!)
    box(group, 0.012, 0.026, 0.072, M.brass, 0.024, 0.026, -0.06);
    boltPart = new THREE.Group();
    boltPart.position.set(0, 0.028, -0.04);
    cyl(boltPart, 0.012, 0.012, 0.10, 6, M.steelMid, 0, 0, 0);
    box(boltPart, 0.048, 0.010, 0.012, M.steelMid, 0.026, -0.004, 0.038);
    cyl(boltPart, 0.012, 0.012, 0.026, 6, M.orange, 0.052, -0.012, 0.038, 0, 0, Math.PI / 2);
    group.add(boltPart);

    // High-power telescopic scope with dual mounting rings + lens hoods
    box(group, 0.028, 0.010, 0.16, M.steelDark, 0, 0.054, -0.09); // scope rail
    cyl(group, 0.019, 0.019, 0.020, 6, M.steelDark, 0, 0.072, -0.14); // front mount ring
    cyl(group, 0.019, 0.019, 0.020, 6, M.steelDark, 0, 0.072, -0.03); // rear mount ring
    cyl(group, 0.018, 0.018, 0.24, 10, M.steelDark, 0, 0.088, -0.10); // scope main tube
    cyl(group, 0.027, 0.020, 0.095, 10, M.steelDark, 0, 0.088, -0.255); // objective bell
    cyl(group, 0.025, 0.025, 0.010, 10, M.opticGlass, 0, 0.088, -0.302); // front blue glass lens
    cyl(group, 0.024, 0.021, 0.058, 10, M.steelDark, 0, 0.088, 0.042); // eyepiece hood
    cyl(group, 0.020, 0.020, 0.006, 10, M.opticGlass, 0, 0.088, 0.070); // rear lens
    // Elevation & windage adjustment turrets
    cyl(group, 0.010, 0.010, 0.026, 6, M.steelMid, 0, 0.108, -0.10, 0, 0, 0);
    cyl(group, 0.010, 0.010, 0.026, 6, M.orange, 0.022, 0.088, -0.10, 0, 0, Math.PI / 2);

    // Pistol grip + trigger guard + detachable 5-rd box magazine
    box(group, 0.038, 0.112, 0.048, M.rubber, 0, -0.076, 0.02, 0.24);
    box(group, 0.016, 0.010, 0.058, M.polymer, 0, -0.055, -0.032);
    magPart = new THREE.Group();
    magPart.position.set(0, -0.042, -0.145);
    box(magPart, 0.038, 0.110, 0.074, M.steelDark, 0, -0.048, 0);
    box(magPart, 0.042, 0.016, 0.078, M.orange, 0, -0.105, 0);
    group.add(magPart);

    // Precision rifle chassis buttstock with adjustable cheek rest & rubber recoil pad
    box(group, 0.040, 0.068, 0.24, M.polymer, 0, -0.004, 0.18);
    box(group, 0.044, 0.028, 0.14, M.ivory, 0, 0.038, 0.20); // cheek riser
    box(group, 0.044, 0.118, 0.028, M.rubber, 0, -0.012, 0.305);

    muzzleLocal = new THREE.Vector3(0, 0.028, -0.92);
    ejectLocal = new THREE.Vector3(0.042, 0.028, -0.06);
    leftHandLocal = new THREE.Vector3(0, -0.028, -0.34);
    rightHandLocal = new THREE.Vector3(0, -0.075, 0.02);
  } else {
    // Signal Pistol (sculpted frame + animated serrated slide)
    box(group, 0.038, 0.030, 0.21, M.polymer, 0, 0.008, -0.095); // lower frame
    box(group, 0.034, 0.014, 0.068, M.steelDark, 0, -0.008, -0.155); // under rail
    box(group, 0.014, 0.010, 0.054, M.polymer, 0, -0.030, -0.058); // trigger guard
    box(group, 0.008, 0.020, 0.010, M.orange, 0, -0.015, -0.048, 0.2); // orange match trigger
    const gripAngle = isFirstPerson ? -0.24 : 0.24;
    box(group, 0.038, 0.105, 0.052, M.rubber, 0, -0.054, 0.002, gripAngle); // grip
    box(group, 0.042, 0.068, 0.036, M.polymer, 0, -0.054, 0.004, gripAngle); // side grip panels
    if (isFirstPerson) {
      // The magazine slides along the rake of the grip.
      magPart = new THREE.Group();
      magPart.position.set(0, -0.106, 0.018);
      magPart.rotation.x = gripAngle;
      box(magPart, 0.028, 0.088, 0.04, M.steelDark, 0, 0.047, 0);
      box(magPart, 0.042, 0.014, 0.058, M.orange, 0, 0, 0);
      group.add(magPart);
    } else {
      box(group, 0.042, 0.014, 0.058, M.orange, 0, -0.106, 0.018, 0.24);
    }

    // Dark recessed steel barrel
    cyl(group, 0.011, 0.011, 0.12, 8, M.steelDark, 0, 0.040, -0.16);

    // Animated blowback slide
    slidePart = new THREE.Group();
    slidePart.position.set(0, 0.040, -0.095);
    box(slidePart, 0.042, 0.040, 0.215, M.ivory, 0, 0, 0);
    box(slidePart, 0.044, 0.014, 0.058, M.brass, 0.002, 0.006, -0.02); // ejection cutout
    // Rear slide serration ribs
    for (let i = 0; i < 4; i++) {
      box(slidePart, 0.045, 0.032, 0.008, M.steelMid, 0, 0, 0.058 + i * 0.014);
    }
    // High-visibility iron sights
    box(slidePart, 0.010, 0.014, 0.014, M.steelDark, -0.011, 0.026, 0.092);
    box(slidePart, 0.010, 0.014, 0.014, M.steelDark, 0.011, 0.026, 0.092);
    box(slidePart, 0.0042, 0.007, 0.010, M.glowDot, 0, 0.026, -0.095);
    group.add(slidePart);

    muzzleLocal = new THREE.Vector3(0, 0.040, -0.22);
    ejectLocal = new THREE.Vector3(0.032, 0.048, -0.10);
    leftHandLocal = new THREE.Vector3(-0.026, -0.061, -0.016);
    rightHandLocal = new THREE.Vector3(0, -0.056, 0.005);
  }

  if (isFirstPerson) {
    geos.length = 0;
    batchViewWeapon(group, geos);
  }
  return { group, muzzleLocal, ejectLocal, leftHandLocal, rightHandLocal, pumpPart, slidePart, boltPart, magPart, geos, mats };
}
