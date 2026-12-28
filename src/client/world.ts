import * as THREE from 'three';
import { isSmallTeamSize } from '../shared/maps/index.js';
import type { MapDefinition, MapRamp, TeamSize } from '../shared/types.js';
import {
  MaterialLibrary,
  createAwningTexture,
  createClockTexture,
  createDecalTexture,
  getMaterialTileMeters,
} from './materials.js';

export interface BuiltWorld {
  group: THREE.Group;
  animatedFlags: THREE.Mesh[];
  waterMesh: THREE.Mesh | null;
  dispose: () => void;
}

function applyWorldBoxUVs(geo: THREE.BoxGeometry, w: number, h: number, d: number, tileM: number): THREE.BoxGeometry {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const inv = 1 / Math.max(0.25, tileM);
  const scales: Array<[number, number]> = [
    [d * inv, h * inv],
    [d * inv, h * inv],
    [w * inv, d * inv],
    [w * inv, d * inv],
    [w * inv, h * inv],
    [w * inv, h * inv],
  ];
  for (let face = 0; face < 6; face++) {
    const [su, sv] = scales[face];
    const base = face * 4;
    for (let i = 0; i < 4; i++) {
      uv.setXY(base + i, uv.getX(base + i) * su, uv.getY(base + i) * sv);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

function buildRampGeometry(r: MapRamp, tileM = 3.5): THREE.BufferGeometry {
  const hw = r.w * 0.5;
  const hd = r.d * 0.5;
  const yl = r.yLow;
  const yh = r.yHigh;

  // Build wedge corners in local space relative to (r.x, 0, r.z)
  let p0: [number, number, number];
  let p1: [number, number, number];
  let p2: [number, number, number];
  let p3: [number, number, number];
  let b0: [number, number, number];
  let b1: [number, number, number];

  if (r.dir === '+x') {
    p0 = [-hw, yl, -hd]; p1 = [hw, yh, -hd]; p2 = [hw, yh, hd]; p3 = [-hw, yl, hd];
    b0 = [hw, yl, -hd]; b1 = [hw, yl, hd];
  } else if (r.dir === '-x') {
    p0 = [hw, yl, -hd]; p1 = [-hw, yh, -hd]; p2 = [-hw, yh, hd]; p3 = [hw, yl, hd];
    b0 = [-hw, yl, -hd]; b1 = [-hw, yl, hd];
  } else if (r.dir === '+z') {
    p0 = [-hw, yl, -hd]; p1 = [-hw, yh, hd]; p2 = [hw, yh, hd]; p3 = [hw, yl, -hd];
    b0 = [-hw, yl, hd]; b1 = [hw, yl, hd];
  } else {
    p0 = [-hw, yl, hd]; p1 = [-hw, yh, -hd]; p2 = [hw, yh, -hd]; p3 = [hw, yl, hd];
    b0 = [-hw, yl, -hd]; b1 = [hw, yl, -hd];
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const inv = 1 / Math.max(0.25, tileM);
  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    plane: 'xz' | 'xy' | 'zy'
  ) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    for (const p of [a, b, c]) {
      if (plane === 'xz') uvs.push(p[0] * inv, p[2] * inv);
      else if (plane === 'xy') uvs.push(p[0] * inv, p[1] * inv);
      else uvs.push(p[2] * inv, p[1] * inv);
    }
  };
  const backPlane = r.dir === '+x' || r.dir === '-x' ? 'zy' : 'xy';
  const sidePlane = r.dir === '+x' || r.dir === '-x' ? 'xy' : 'zy';
  pushTri(p0, p2, p1, 'xz');
  pushTri(p0, p3, p2, 'xz');
  pushTri(p1, p2, b1, backPlane);
  pushTri(p1, b1, b0, backPlane);
  pushTri(p0, p1, b0, sidePlane);
  pushTri(p3, b1, p2, sidePlane);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

function buildSkyDome(def: MapDefinition): { mesh: THREE.Mesh; geo: THREE.BufferGeometry; mat: THREE.ShaderMaterial } {
  const geo = new THREE.SphereGeometry(190, 20, 14);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color(def.sky.topColor) },
      horizonColor: { value: new THREE.Color(def.sky.horizonColor) },
      groundColor: { value: new THREE.Color(def.sky.groundColor) },
      sunDirection: { value: new THREE.Vector3(...def.sky.sunPos).normalize() },
      sunColor: { value: new THREE.Color(def.sky.sunColor) },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 groundColor;
      uniform vec3 sunDirection;
      uniform vec3 sunColor;
      varying vec3 vWorldPos;
      void main() {
        vec3 ray = normalize(vWorldPos - cameraPosition);
        float h = ray.y;
        vec3 col = h >= 0.0
          ? mix(horizonColor, topColor, pow(clamp(h, 0.0, 1.0), 0.58))
          : mix(horizonColor, groundColor, pow(clamp(-h, 0.0, 1.0), 0.45));
        // Broad atmospheric glow above the lanes. No screen-space flare.
        float facing = max(0.0, dot(ray, sunDirection));
        float glow = 0.22 * pow(facing, 9.0) + 0.53 * pow(facing, 125.0);
        col = mix(col, sunColor, glow + 0.22 * smoothstep(0.9992, 0.9996, facing));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  return { mesh, geo, mat };
}

// Bake two soft bands at the foot of solid cover, including on low quality.
// A single mesh covers the map. No screen-space pass or per-frame sampling.
export function contactShadows(def: MapDefinition, small: boolean): THREE.BufferGeometry {
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  for (const b of def.boxes) {
    if ((b.gateForSmallTeams && !small) || b.solid === false || b.y > 0.02 || b.y + b.h < 0.3) continue;
    const width = Math.min(0.6, 0.18 + b.h * 0.12);
    for (const radius of [0, 0.33, 1]) {
      const x = b.w / 2 + width * radius;
      const z = b.d / 2 + width * radius;
      const base = positions.length / 3;
      positions.push(b.x - x, 0, b.z - z, b.x + x, 0, b.z - z, b.x + x, 0, b.z + z, b.x - x, 0, b.z + z);
      for (let i = 0; i < 4; i++) {
        colors.push(0.008, 0.014, 0.023, 0.28 * (1 - radius) ** 2);
        if (radius === 0) continue;
        const a = base + i, next = base + (i + 1) % 4;
        indices.push(a - 4, next - 4, next, a - 4, next, a);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geometry.setIndex(indices);
  return geometry;
}

export function buildWorld(
  def: MapDefinition,
  teamSize: TeamSize,
  enableShadows: boolean
): BuiltWorld {
  const group = new THREE.Group();
  const matLib = new MaterialLibrary(enableShadows);
  const geometries: THREE.BufferGeometry[] = [];
  const extraMaterials: THREE.Material[] = [];
  const animatedFlags: THREE.Mesh[] = [];
  let waterMesh: THREE.Mesh | null = null;
  const small = isSmallTeamSize(teamSize);

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    extraMaterials.push(m);
    return m;
  };

  // Sky dome
  const sky = buildSkyDome(def);
  group.add(sky.mesh);
  trackGeo(sky.geo);
  trackMat(sky.mat);

  // Main floor slab with world-meter UV tiling (zero stretching on large maps!)
  const floorTileM = getMaterialTileMeters(def.floorMat) ?? 4.0;
  const floorGeo = trackGeo(
    applyWorldBoxUVs(
      new THREE.BoxGeometry(def.width + 2.4, def.floorThickness, def.depth + 2.4),
      def.width + 2.4,
      def.floorThickness,
      def.depth + 2.4,
      floorTileM
    )
  );
  const floorMesh = new THREE.Mesh(floorGeo, matLib.get(def.floorMat, def.floorColor));
  floorMesh.position.set(0, -def.floorThickness * 0.5, 0);
  floorMesh.receiveShadow = enableShadows;
  group.add(floorMesh);

  const contacts = new THREE.Mesh(trackGeo(contactShadows(def, small)), trackMat(new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true,
    polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  })));
  contacts.renderOrder = -1;
  group.add(contacts);

  // Untiled unit box for non-repeating materials (e.g. gate signs), plus world-scaled UV boxes for textured surfaces
  const unitBox = trackGeo(new THREE.BoxGeometry(1, 1, 1));

  for (const b of def.boxes) {
    if (b.gateForSmallTeams && !small) continue;
    const mat = matLib.get(b.mat, b.color);
    const tileM = getMaterialTileMeters(b.mat);
    const mesh = tileM
      ? new THREE.Mesh(trackGeo(applyWorldBoxUVs(new THREE.BoxGeometry(b.w, b.h, b.d), b.w, b.h, b.d, tileM)), mat)
      : new THREE.Mesh(unitBox, mat);
    mesh.position.set(b.x, b.y + b.h * 0.5, b.z);
    if (!tileM) mesh.scale.set(b.w, b.h, b.d);
    if (enableShadows) {
      mesh.castShadow = b.castShadow !== false && b.h > 0.3;
      mesh.receiveShadow = true;
    }
    group.add(mesh);

    // Optional painted dock/sign decal overlay
    if (b.decal && b.decalFace) {
      const bg = b.decalFace === '+y' ? 'rgba(22,48,75,0.88)' : '#16304B';
      const tex = matLib.trackTexture(createDecalTexture(b.decal, bg));
      const dMat = trackMat(new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
      const pw = b.decalFace === '+y' ? Math.min(b.w, 3.2) : Math.min(b.w > b.d ? b.w : b.d, 2.8);
      const ph = b.decalFace === '+y' ? Math.min(b.d, 1.8) : Math.min(b.h, 1.2);
      const pGeo = trackGeo(new THREE.PlaneGeometry(pw, ph));
      const dMesh = new THREE.Mesh(pGeo, dMat);
      if (b.decalFace === '+y') {
        dMesh.rotation.x = -Math.PI / 2;
        dMesh.position.set(b.x, b.y + b.h + 0.02, b.z);
      } else if (b.decalFace === '+z') {
        dMesh.position.set(b.x, b.y + b.h * 0.55, b.z + b.d * 0.5 + 0.03);
      } else if (b.decalFace === '-z') {
        dMesh.rotation.y = Math.PI;
        dMesh.position.set(b.x, b.y + b.h * 0.55, b.z - b.d * 0.5 - 0.03);
      } else if (b.decalFace === '+x') {
        dMesh.rotation.y = Math.PI / 2;
        dMesh.position.set(b.x + b.w * 0.5 + 0.03, b.y + b.h * 0.55, b.z);
      } else {
        dMesh.rotation.y = -Math.PI / 2;
        dMesh.position.set(b.x - b.w * 0.5 - 0.03, b.y + b.h * 0.55, b.z);
      }
      group.add(dMesh);
    }
  }

  // Ramps with world-meter UVs
  for (const r of def.ramps) {
    const geo = trackGeo(buildRampGeometry(r, getMaterialTileMeters(r.mat) ?? 3.5));
    const mat = matLib.get(r.mat, r.color).clone();
    mat.side = THREE.DoubleSide;
    trackMat(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(r.x, 0, r.z);
    if (enableShadows) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
    group.add(mesh);
  }

  // Visual decorations (landmarks, water, islands, flags, awnings, satellite dish, trees, clocks)
  for (const d of def.decors) {
    if (d.type === 'water_plane') {
      const geo = trackGeo(new THREE.PlaneGeometry(d.w ?? 260, d.d ?? 260, 12, 12));
      geo.rotateX(-Math.PI / 2);
      const mat = trackMat(
        new THREE.MeshStandardMaterial({
          color: d.color ?? '#1E7EA6',
          flatShading: true,
          roughness: 0.28,
          metalness: 0.14,
        })
      );
      const m = new THREE.Mesh(geo, mat);
      m.position.set(d.x, d.y, d.z);
      group.add(m);
      waterMesh = m;
    } else if (d.type === 'island') {
      const geo = trackGeo(new THREE.ConeGeometry(d.r ?? 20, d.h ?? 10, 7));
      const mat = trackMat(
        new THREE.MeshStandardMaterial({ color: d.color ?? '#4D7D5B', flatShading: true, roughness: 0.95 })
      );
      const m = new THREE.Mesh(geo, mat);
      m.position.set(d.x, d.y + (d.h ?? 10) * 0.5, d.z);
      m.rotation.y = (d.x * 0.17 + d.z * 0.13) % Math.PI;
      group.add(m);
    } else if (d.type === 'piling' || d.type === 'bollard' || d.type === 'mast') {
      const h = d.h ?? 4;
      const r = d.r ?? 0.3;
      const geo = trackGeo(new THREE.CylinderGeometry(r * 0.9, r, h, d.type === 'mast' ? 6 : 8));
      const mat = trackMat(
        new THREE.MeshStandardMaterial({ color: d.color ?? '#6E5038', flatShading: true, roughness: 0.85 })
      );
      const m = new THREE.Mesh(geo, mat);
      m.position.set(d.x, d.y + h * 0.5, d.z);
      if (enableShadows) m.castShadow = true;
      group.add(m);
    } else if (d.type === 'flag') {
      const geo = trackGeo(new THREE.BoxGeometry(d.w ?? 1.8, d.h ?? 0.8, 0.08));
      const mat = trackMat(
        new THREE.MeshStandardMaterial({ color: d.color ?? '#F26419', flatShading: true, roughness: 0.8 })
      );
      const m = new THREE.Mesh(geo, mat);
      m.position.set(d.x + (d.w ?? 1.8) * 0.5, d.y, d.z);
      group.add(m);
      animatedFlags.push(m);
    } else if (d.type === 'buoy') {
      const baseGeo = trackGeo(new THREE.CylinderGeometry(d.r ?? 0.8, (d.r ?? 0.8) * 0.7, (d.h ?? 2) * 0.55, 8));
      const baseMat = trackMat(new THREE.MeshStandardMaterial({ color: d.color ?? '#F26419', flatShading: true }));
      const base = new THREE.Mesh(baseGeo, baseMat);
      base.position.set(d.x, d.y, d.z);
      group.add(base);
      const topGeo = trackGeo(new THREE.ConeGeometry((d.r ?? 0.8) * 0.5, (d.h ?? 2) * 0.8, 6));
      const topMat = trackMat(new THREE.MeshStandardMaterial({ color: d.color2 ?? '#F7F3E8', flatShading: true }));
      const top = new THREE.Mesh(topGeo, topMat);
      top.position.set(d.x, d.y + (d.h ?? 2) * 0.6, d.z);
      group.add(top);
    } else if (d.type === 'awning') {
      const tex = matLib.trackTexture(createAwningTexture(d.color ?? '#D95D39', d.color2 ?? '#F7F3E8'));
      const geo = trackGeo(new THREE.BoxGeometry(d.w ?? 4, d.h ?? 0.14, d.d ?? 3));
      const mat = trackMat(new THREE.MeshStandardMaterial({ map: tex, flatShading: true, roughness: 0.9 }));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(d.x, d.y, d.z);
      if (d.rotX) m.rotation.x = d.rotX;
      if (d.rotY) m.rotation.y = d.rotY;
      if (enableShadows) m.castShadow = true;
      group.add(m);
    } else if (d.type === 'clock') {
      const tex = matLib.trackTexture(createClockTexture(d.color ?? '#F7F3E8', d.color2 ?? '#0E2238'));
      const geo = trackGeo(new THREE.CircleGeometry(d.r ?? 1.4, 20));
      const mat = trackMat(new THREE.MeshBasicMaterial({ map: tex }));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(d.x, d.y, d.z);
      group.add(m);
    } else if (d.type === 'lantern') {
      const geo = trackGeo(new THREE.OctahedronGeometry(d.r ?? 0.25, 0));
      const mat = trackMat(
        new THREE.MeshBasicMaterial({ color: d.color ?? '#FFCC66' })
      );
      const m = new THREE.Mesh(geo, mat);
      m.position.set(d.x, d.y, d.z);
      group.add(m);
    } else if (d.type === 'tree') {
      const h = d.h ?? 7;
      const r = d.r ?? 2.2;
      const trunkGeo = trackGeo(new THREE.CylinderGeometry(0.28, 0.42, h * 0.55, 6));
      const trunkMat = trackMat(new THREE.MeshStandardMaterial({ color: '#6D4C34', flatShading: true }));
      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.position.set(d.x, d.y + h * 0.275, d.z);
      group.add(trunk);

      const leafGeo = trackGeo(new THREE.ConeGeometry(r, h * 0.65, 6));
      const leafMat = trackMat(new THREE.MeshStandardMaterial({ color: d.color ?? '#4B8B56', flatShading: true }));
      const crown = new THREE.Mesh(leafGeo, leafMat);
      crown.position.set(d.x, d.y + h * 0.72, d.z);
      group.add(crown);
    } else if (d.type === 'dish') {
      const dishGroup = new THREE.Group();
      dishGroup.position.set(d.x, d.y, d.z);
      if (d.rotY) dishGroup.rotation.y = d.rotY;
      if (d.rotX) dishGroup.rotation.x = d.rotX;

      const r = d.r ?? 4.5;
      // Parabolic low-poly bowl built from half-sphere (DoubleSide)
      const bowlGeo = trackGeo(new THREE.SphereGeometry(r, 14, 7, 0, Math.PI * 2, Math.PI * 0.58, Math.PI * 0.42));
      bowlGeo.scale(1, 0.55, 1);
      const bowlMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: d.color ?? '#F4F6F8',
          flatShading: true,
          roughness: 0.45,
          metalness: 0.15,
          side: THREE.DoubleSide,
        })
      );
      const bowl = new THREE.Mesh(bowlGeo, bowlMat);
      bowl.rotation.x = Math.PI;
      if (enableShadows) bowl.castShadow = true;
      dishGroup.add(bowl);

      // Signal orange receiver boom & beacon tip
      const boomGeo = trackGeo(new THREE.CylinderGeometry(0.12, 0.16, r * 0.9, 6));
      const boomMat = trackMat(new THREE.MeshStandardMaterial({ color: d.color2 ?? '#F26419', flatShading: true }));
      const boom = new THREE.Mesh(boomGeo, boomMat);
      boom.position.set(0, r * 0.35, 0);
      dishGroup.add(boom);

      const tipGeo = trackGeo(new THREE.BoxGeometry(0.55, 0.4, 0.55));
      const tip = new THREE.Mesh(tipGeo, boomMat);
      tip.position.set(0, r * 0.82, 0);
      dishGroup.add(tip);

      group.add(dishGroup);
    }
  }

  return {
    group,
    animatedFlags,
    waterMesh,
    dispose: () => {
      matLib.dispose();
      for (const g of geometries) g.dispose();
      for (const m of extraMaterials) m.dispose();
    },
  };
}
