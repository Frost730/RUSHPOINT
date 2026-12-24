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

function createCrateTexture(baseColor: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, 128, 128);
  // Subtle slat lines
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  ctx.fillRect(0, 0, 128, 10);
  ctx.fillRect(0, 118, 128, 10);
  ctx.fillRect(0, 0, 10, 128);
  ctx.fillRect(118, 0, 10, 128);
  ctx.fillRect(0, 40, 128, 4);
  ctx.fillRect(0, 84, 128, 4);
  // Diagonal brace
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(14, 14);
  ctx.lineTo(114, 114);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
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

export class MaterialLibrary {
  private cache = new Map<string, THREE.MeshStandardMaterial>();
  private textures: THREE.Texture[] = [];

  get(mat: MaterialTag, colorOverride?: string): THREE.MeshStandardMaterial {
    const color = colorOverride ?? MATERIAL_COLORS[mat];
    const key = `${mat}:${color}`;
    const existing = this.cache.get(key);
    if (existing) return existing;

    let m: THREE.MeshStandardMaterial;
    if (mat === 'gate_striped') {
      const tex = createGateTexture();
      this.textures.push(tex);
      m = new THREE.MeshStandardMaterial({
        map: tex,
        flatShading: true,
        roughness: 0.72,
        metalness: 0.08,
      });
    } else if (
      mat === 'crate_orange' ||
      mat === 'crate_teal' ||
      mat === 'crate_ivory' ||
      mat === 'crate_coral'
    ) {
      const tex = createCrateTexture(color);
      this.textures.push(tex);
      m = new THREE.MeshStandardMaterial({
        map: tex,
        flatShading: true,
        roughness: 0.85,
        metalness: 0.02,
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
    } else if (mat === 'metal' || mat === 'metal_dark' || mat === 'gantry_yellow') {
      m = new THREE.MeshStandardMaterial({
        color,
        flatShading: true,
        roughness: 0.52,
        metalness: 0.35,
      });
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
    for (const m of this.cache.values()) m.dispose();
    this.cache.clear();
    for (const t of this.textures) t.dispose();
    this.textures = [];
  }
}
