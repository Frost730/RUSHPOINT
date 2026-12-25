import * as THREE from 'three';
import type { MaterialTag } from '../shared/types.js';

export const MATERIAL_COLORS: Record<MaterialTag, string> = {
  concrete: '#9CA6AC',
  wood: '#8D6748',
  crate_orange: '#E86A28',
  crate_teal: '#2094A8',
  crate_ivory: '#EFE9DB',
  crate_coral: '#D65A4F',
  hull_blue: '#215B8C',
  hull_red: '#A83834',
  gantry_yellow: '#E6B325',
  metal: '#6A7780',
  metal_dark: '#38434C',
  sandstone: '#D6C3A3',
  terracotta: '#BD573C',
  stucco: '#EFE5D1',
  awning_coral: '#D95D39',
  awning_teal: '#22B8CF',
  awning_amber: '#F59F00',
  water: '#2A9BB5',
  grass: '#5E9458',
  rock_red: '#AE5440',
  dish_white: '#F4F6F8',
  gate_striped: '#F26419',
  trim_navy: '#16304B',
  glass_dark: '#1A2B3C',
};

function createGateTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0E2238';
  ctx.fillRect(0, 0, 256, 128);
  // Diagonal coastal hazard stripes
  ctx.fillStyle = '#F26419';
  for (let x = -128; x < 384; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 24, 0);
    ctx.lineTo(x - 24, 128);
    ctx.lineTo(x - 48, 128);
    ctx.closePath();
    ctx.fill();
  }
  // Top and bottom ivory frame
  ctx.fillStyle = '#F7F3E8';
  ctx.fillRect(0, 0, 256, 12);
  ctx.fillRect(0, 116, 256, 12);
  // Crossbar label
  ctx.fillStyle = '#0E2238';
  ctx.fillRect(28, 44, 200, 40);
  ctx.fillStyle = '#F7F3E8';
  ctx.font = 'bold 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('CLOSED · 1v1 / 2v2', 128, 64);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export function createDecalTexture(text: string, bg: string, fg = '#F7F3E8'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = fg;
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 240, 112);
  ctx.fillStyle = fg;
  ctx.font = 'bold 54px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 66);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createAwningTexture(colorA: string, colorB: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 === 0 ? colorA : colorB;
    ctx.fillRect(i * 16, 0, 16, 64);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function createClockTexture(bg: string, fg: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = fg;
  ctx.beginPath();
  ctx.arc(64, 64, 62, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(64, 64, 52, 0, Math.PI * 2);
  ctx.fill();
  // Hour ticks
  ctx.strokeStyle = fg;
  ctx.lineWidth = 4;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(64 + Math.cos(a) * 38, 64 + Math.sin(a) * 38);
    ctx.lineTo(64 + Math.cos(a) * 48, 64 + Math.sin(a) * 48);
    ctx.stroke();
  }
  // Clock hands (~10:10 coastal morning)
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(64, 64);
  ctx.lineTo(42, 46);
  ctx.stroke();
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(64, 64);
  ctx.lineTo(88, 42);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export type TextureSetId =
  | 'concrete'
  | 'corrugated'
  | 'wood'
  | 'stucco'
  | 'bricks'
  | 'sandstone'
  | 'metal'
  | 'grass'
  | 'rock';

interface MaterialTexConfig {
  set: TextureSetId;
  tileM: number;
  bumpScale: number;
  roughness: number;
  metalness: number;
}

const MATERIAL_TEX_CONFIG: Partial<Record<MaterialTag, MaterialTexConfig>> = {
  concrete: { set: 'concrete', tileM: 4.2, bumpScale: 0.045, roughness: 0.90, metalness: 0.03 },
  crate_orange: { set: 'corrugated', tileM: 2.6, bumpScale: 0.085, roughness: 0.58, metalness: 0.24 },
  crate_teal: { set: 'corrugated', tileM: 2.6, bumpScale: 0.085, roughness: 0.58, metalness: 0.24 },
  crate_ivory: { set: 'corrugated', tileM: 2.6, bumpScale: 0.085, roughness: 0.62, metalness: 0.20 },
  crate_coral: { set: 'corrugated', tileM: 2.6, bumpScale: 0.085, roughness: 0.58, metalness: 0.24 },
  wood: { set: 'wood', tileM: 2.6, bumpScale: 0.055, roughness: 0.86, metalness: 0.02 },
  stucco: { set: 'stucco', tileM: 3.8, bumpScale: 0.04, roughness: 0.92, metalness: 0.02 },
  terracotta: { set: 'bricks', tileM: 2.8, bumpScale: 0.075, roughness: 0.86, metalness: 0.03 },
  sandstone: { set: 'sandstone', tileM: 4.4, bumpScale: 0.05, roughness: 0.94, metalness: 0.01 },
  metal: { set: 'metal', tileM: 3.2, bumpScale: 0.055, roughness: 0.50, metalness: 0.35 },
  metal_dark: { set: 'metal', tileM: 3.2, bumpScale: 0.055, roughness: 0.48, metalness: 0.42 },
  gantry_yellow: { set: 'metal', tileM: 3.4, bumpScale: 0.05, roughness: 0.50, metalness: 0.30 },
  hull_blue: { set: 'metal', tileM: 4.0, bumpScale: 0.055, roughness: 0.56, metalness: 0.30 },
  hull_red: { set: 'metal', tileM: 4.0, bumpScale: 0.055, roughness: 0.56, metalness: 0.30 },
  trim_navy: { set: 'metal', tileM: 3.6, bumpScale: 0.045, roughness: 0.58, metalness: 0.26 },
  grass: { set: 'grass', tileM: 4.0, bumpScale: 0.05, roughness: 0.96, metalness: 0.01 },
  rock_red: { set: 'rock', tileM: 4.2, bumpScale: 0.085, roughness: 0.93, metalness: 0.02 },
};

export function getMaterialTileMeters(mat: MaterialTag): number | null {
  return MATERIAL_TEX_CONFIG[mat]?.tileM ?? null;
}

interface LoadedTexPair {
  map: THREE.Texture | null;
  bump: THREE.Texture | null;
}

const sharedTexCache = new Map<TextureSetId, LoadedTexPair>();
const sharedTexPromises = new Map<TextureSetId, Promise<LoadedTexPair>>();
const texReadyListeners = new Set<() => void>();
let allPreloadStarted = false;

const ALL_TEXTURE_SETS: TextureSetId[] = [
  'concrete', 'corrugated', 'wood', 'stucco', 'bricks', 'sandstone', 'metal', 'grass', 'rock',
];

function configureRepeat(tex: THREE.Texture, isColor: boolean): THREE.Texture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function loadTexUrl(url: string, isColor: boolean): Promise<THREE.Texture | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const loader = new THREE.TextureLoader();
    loader.load(
      url,
      (tex) => resolve(configureRepeat(tex, isColor)),
      undefined,
      () => resolve(null)
    );
  });
}

function ensureTextureSet(id: TextureSetId): Promise<LoadedTexPair> {
  const existing = sharedTexCache.get(id);
  if (existing) return Promise.resolve(existing);
  const inflight = sharedTexPromises.get(id);
  if (inflight) return inflight;

  const p = Promise.all([
    loadTexUrl(`./textures/${id}_albedo.webp`, true),
    loadTexUrl(`./textures/${id}_bump.webp`, false),
  ]).then(([map, bump]) => {
    const pair: LoadedTexPair = { map, bump };
    sharedTexCache.set(id, pair);
    sharedTexPromises.delete(id);
    return pair;
  });
  sharedTexPromises.set(id, p);
  return p;
}

export function preloadMapTextures(onReady?: () => void): void {
  if (onReady) texReadyListeners.add(onReady);
  if (typeof window === 'undefined') return;
  if (ALL_TEXTURE_SETS.every((id) => sharedTexCache.has(id))) {
    onReady?.();
    return;
  }
  if (allPreloadStarted) return;
  allPreloadStarted = true;
  void Promise.all(ALL_TEXTURE_SETS.map((id) => ensureTextureSet(id))).then(() => {
    for (const cb of Array.from(texReadyListeners)) cb();
    texReadyListeners.clear();
  });
}

export class MaterialLibrary {
  private cache = new Map<string, THREE.MeshStandardMaterial>();
  private textures: THREE.Texture[] = [];
  private disposed = false;
  private enableBump: boolean;

  constructor(enableBump = true) {
    this.enableBump = enableBump;
  }

  get(mat: MaterialTag, colorOverride?: string): THREE.MeshStandardMaterial {
    const color = colorOverride ?? MATERIAL_COLORS[mat];
    const key = `${mat}:${color}`;
    const existing = this.cache.get(key);
    if (existing) return existing;

    let m: THREE.MeshStandardMaterial;
    const texCfg = MATERIAL_TEX_CONFIG[mat];

    if (mat === 'gate_striped') {
      const tex = createGateTexture();
      this.textures.push(tex);
      m = new THREE.MeshStandardMaterial({
        map: tex,
        flatShading: true,
        roughness: 0.72,
        metalness: 0.08,
      });
    } else if (mat === 'water') {
      m = new THREE.MeshStandardMaterial({
        color,
        flatShading: true,
        roughness: 0.25,
        metalness: 0.12,
        transparent: true,
        opacity: 0.88,
      });
    } else if (mat === 'glass_dark') {
      m = new THREE.MeshStandardMaterial({
        color,
        flatShading: true,
        roughness: 0.15,
        metalness: 0.55,
      });
    } else if (texCfg) {
      const cached = sharedTexCache.get(texCfg.set);
      m = new THREE.MeshStandardMaterial({
        color,
        map: cached?.map ?? null,
        bumpMap: this.enableBump ? (cached?.bump ?? null) : null,
        bumpScale: texCfg.bumpScale,
        flatShading: false,
        roughness: texCfg.roughness,
        metalness: texCfg.metalness,
      });
      if (!cached && typeof window !== 'undefined') {
        void ensureTextureSet(texCfg.set).then((pair) => {
          if (this.disposed) return;
          let changed = false;
          if (pair.map && m.map !== pair.map) {
            m.map = pair.map;
            changed = true;
          }
          if (this.enableBump && pair.bump && m.bumpMap !== pair.bump) {
            m.bumpMap = pair.bump;
            m.bumpScale = texCfg.bumpScale;
            changed = true;
          }
          if (changed) m.needsUpdate = true;
        });
      }
    } else {
      m = new THREE.MeshStandardMaterial({
        color,
        flatShading: true,
        roughness: 0.88,
        metalness: 0.04,
      });
    }

    this.cache.set(key, m);
    return m;
  }

  trackTexture(t: THREE.Texture): THREE.Texture {
    this.textures.push(t);
    return t;
  }

  dispose(): void {
    this.disposed = true;
    for (const m of this.cache.values()) m.dispose();
    this.cache.clear();
    for (const t of this.textures) t.dispose();
    this.textures = [];
  }
}
