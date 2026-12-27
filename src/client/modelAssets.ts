import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { WeaponId } from '../shared/types.js';
import { buildDetailedWeapon, createWeaponMaterials } from './weaponMeshes.js';

export interface RigidPart {
  near: THREE.BufferGeometry;
  far: THREE.BufferGeometry;
}

interface RemoteWeapon extends RigidPart {
  muzzle: THREE.Vector3;
  details: THREE.Group;
}

// These models use flat, untextured solids. Bake their colours into the vertices
// and use one texel per surface finish (G = roughness, B = metalness). This lets
// steel, fabric and paint share a draw without changing the lighting model.
export class PlayerAssets {
  readonly weapons = createWeaponMaterials();
  private readonly finishes = new Map<number, number>();
  private readonly pixels = new Uint8Array(64 * 4);
  private readonly palette = new THREE.DataTexture(this.pixels, this.pixels.length / 4, 1);
  readonly material = new THREE.MeshStandardMaterial({
    flatShading: true, vertexColors: true, roughness: 1, metalness: 1,
    roughnessMap: this.palette, metalnessMap: this.palette,
  });
  private readonly geometry = new Set<THREE.BufferGeometry>();
  private readonly guns = new Map<WeaponId, RemoteWeapon>();
  private readonly suits = new Map<string, RigidPart[]>();

  private finishUV(m: THREE.MeshStandardMaterial): number {
    const roughness = Math.round(m.roughness * 255);
    const metalness = Math.round(m.metalness * 255);
    const key = roughness * 256 + metalness;
    let slot = this.finishes.get(key);
    if (slot === undefined) {
      slot = this.finishes.size;
      if (slot >= this.palette.image.width) throw new Error('Player material palette full');
      this.finishes.set(key, slot);
      this.pixels.set([0, roughness, metalness, 255], slot * 4);
      this.palette.needsUpdate = true;
    }
    return (slot + 0.5) / this.palette.image.width;
  }

  // The inputs are temporary construction meshes in local space, never live
  // scene objects. Keep the large shapes first so distant actors can draw a
  // shorter index range from the same GPU buffers, independently of each other.
  private bake(root: THREE.Group, threshold: number, details?: THREE.Group): RigidPart {
    const silhouette: THREE.BufferGeometry[] = [];
    const trim: THREE.BufferGeometry[] = [];
    const size = new THREE.Vector3();
    let indexCount = 0;
    root.updateMatrixWorld(true);
    root.traverse((mesh) => {
      if (!(mesh instanceof THREE.Mesh)) return;
      const g: THREE.BufferGeometry = mesh.geometry;
      const m = mesh.material;
      g.applyMatrix4(mesh.matrixWorld);
      if (!(m instanceof THREE.MeshStandardMaterial) || m.transparent) {
        // Transparent lenses and emissive dots need their original shaders.
        if (details) {
          details.add(new THREE.Mesh(g, m));
          this.geometry.add(g);
        }
        return;
      }
      const uv = g.getAttribute('uv');
      const u = this.finishUV(m);
      const colors = new Float32Array(uv.count * 3);
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, u, 0.5);
        m.color.toArray(colors, i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      g.computeBoundingBox();
      g.boundingBox!.getSize(size);
      if (Math.max(size.x, size.y, size.z) >= threshold) {
        silhouette.push(g);
        indexCount += g.index!.count;
      } else {
        trim.push(g);
      }
    });
    const near = mergeGeometries([...silhouette, ...trim]);
    this.geometry.add(near);
    if (!trim.length || !indexCount) return { near, far: near };
    const far = new THREE.BufferGeometry();
    for (const [key, attr] of Object.entries(near.attributes)) far.setAttribute(key, attr);
    far.setIndex(near.index);
    far.setDrawRange(0, indexCount);
    this.geometry.add(far);
    return { near, far };
  }

  suit(key: string, build: () => THREE.Group[]): RigidPart[] {
    let parts = this.suits.get(key);
    if (!parts) {
      parts = build().map(root => this.bake(root, 0.16));
      this.suits.set(key, parts);
    }
    return parts;
  }

  weapon(id: WeaponId): RemoteWeapon {
    let gun = this.guns.get(id);
    if (!gun) {
      const source = buildDetailedWeapon(id, this.weapons.mats, false);
      const details = new THREE.Group();
      gun = { ...this.bake(source.group, 0.085, details), muzzle: source.muzzleLocal, details };
      this.guns.set(id, gun);
    }
    return gun;
  }

  // The engine owns these buffers for the whole session. Departing players
  // release only their private textures, sprites and effects.
  dispose(): void {
    for (const g of this.geometry) g.dispose();
    this.geometry.clear();
    this.guns.clear();
    this.suits.clear();
    this.material.dispose();
    this.palette.dispose();
    for (const m of this.weapons.list) m.dispose();
  }
}
