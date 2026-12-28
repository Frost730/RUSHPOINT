import type { PrimaryWeaponId, ServerMode } from '../shared/types.js';
import { parseFrameLimit, type FrameLimit } from './framePacing.js';

export type QualityPreset = 'low' | 'medium' | 'high';
export type InputModePref = 'auto' | 'desktop' | 'touch';
export type TouchAimMode = 'tap' | 'hold' | 'mixed';
export type GyroMode = 'off' | 'ads' | 'always';

export type HudButtonId =
  | 'joy'
  | 'fireRight'
  | 'fireLeft'
  | 'aim'
  | 'jump'
  | 'reload'
  | 'crouch'
  | 'swap'
  | 'score'
  | 'menu';

export interface HudButtonPlacement {
  x: number; // normalized center X (0..1)
  y: number; // normalized center Y (0..1)
  scale: number; // per-button multiplier (0.7..1.6)
}

export type HudLayoutMap = Partial<Record<HudButtonId, HudButtonPlacement>>;

export interface HudButtonMeta {
  id: HudButtonId;
  label: string;
  baseW: number;
  baseH: number;
  round: boolean;
  defaultPos: HudButtonPlacement;
}

// Defaults mirror the exact standard CSS layout in landscape (844x390 reference).
export const HUD_BUTTON_META: HudButtonMeta[] = [
  { id: 'joy', label: 'MOVE', baseW: 126, baseH: 126, round: true, defaultPos: { x: 0.14, y: 0.72, scale: 1.0 } },
  { id: 'fireRight', label: 'FIRE', baseW: 92, baseH: 92, round: true, defaultPos: { x: 0.91, y: 0.72, scale: 1.0 } },
  { id: 'fireLeft', label: 'FIRE L', baseW: 68, baseH: 68, round: true, defaultPos: { x: 0.08, y: 0.28, scale: 1.0 } },
  { id: 'aim', label: 'AIM', baseW: 60, baseH: 60, round: true, defaultPos: { x: 0.81, y: 0.76, scale: 1.0 } },
  { id: 'jump', label: 'JMP', baseW: 58, baseH: 58, round: true, defaultPos: { x: 0.93, y: 0.49, scale: 1.0 } },
  { id: 'reload', label: 'RLD', baseW: 52, baseH: 52, round: true, defaultPos: { x: 0.85, y: 0.56, scale: 1.0 } },
  { id: 'crouch', label: 'CRCH', baseW: 52, baseH: 52, round: true, defaultPos: { x: 0.76, y: 0.61, scale: 1.0 } },
  { id: 'swap', label: 'SWP', baseW: 52, baseH: 52, round: true, defaultPos: { x: 0.73, y: 0.78, scale: 1.0 } },
  { id: 'score', label: 'TAB', baseW: 52, baseH: 48, round: false, defaultPos: { x: 0.05, y: 0.09, scale: 1.0 } },
  { id: 'menu', label: '☰', baseW: 52, baseH: 48, round: false, defaultPos: { x: 0.95, y: 0.09, scale: 1.0 } },
];

export interface UserSettings {
  nickname: string;
  primary: PrimaryWeaponId;
  volume: number; // 0..1
  menuMusic: boolean;
  mapAmbience: boolean;
  sensitivity: number; // 0.25..3.0 (desktop mouse)
  touchLookSens: number; // 0.25..3.0
  touchAimSens: number; // 0.2..3.0
  touchAimMode: TouchAimMode; // 'tap' | 'hold' | 'mixed'
  gyroMode: GyroMode; // 'off' | 'ads' | 'always'
  gyroSens: number; // 0.2..3.0 (hipfire)
  gyroAdsSens: number; // 0.2..3.0 (scoped / ADS)
  fov: number; // 65..100
  reducedMotion: boolean;
  quality: QualityPreset;
  renderScale: number; // 0.5..1.0
  adaptiveResolution: boolean;
  frameLimit: FrameLimit;
  leftFireButton: boolean;
  rightFireButton: boolean;
  buttonScale: number; // 0.8..1.35
  touchOpacity: number; // 0.35..1.0
  hudLayout: HudLayoutMap | null;
  showPerf: boolean;
  inputMode: InputModePref;
}

const VALID_HUD_IDS = new Set<HudButtonId>(HUD_BUTTON_META.map((m) => m.id));

export function sanitizeHudLayout(raw: unknown): HudLayoutMap | null {
  if (!raw || typeof raw !== 'object') return null;
  const out: HudLayoutMap = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!VALID_HUD_IDS.has(k as HudButtonId)) continue;
    if (!v || typeof v !== 'object') continue;
    const obj = v as Record<string, unknown>;
    if (typeof obj.x !== 'number' || typeof obj.y !== 'number' || !Number.isFinite(obj.x) || !Number.isFinite(obj.y)) {
      continue;
    }
    const scale = typeof obj.scale === 'number' && Number.isFinite(obj.scale) ? obj.scale : 1.0;
    out[k as HudButtonId] = {
      x: Math.max(0.03, Math.min(0.97, obj.x)),
      y: Math.max(0.04, Math.min(0.96, obj.y)),
      scale: Math.max(0.7, Math.min(1.6, scale)),
    };
    count++;
  }
  return count > 0 ? out : null;
}

export function getDefaultHudLayout(): Record<HudButtonId, HudButtonPlacement> {
  const out = {} as Record<HudButtonId, HudButtonPlacement>;
  for (const m of HUD_BUTTON_META) {
    out[m.id] = { ...m.defaultPos };
  }
  return out;
}

const SETTINGS_KEY = 'rushpoint_settings_v1';
const SESSION_KEY = 'rushpoint_session_v1';

export function isProbablyTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(pointer: coarse)').matches ||
    navigator.maxTouchPoints > 0 ||
    'ontouchstart' in window
  );
}

export function defaultSettings(): UserSettings {
  const touch = isProbablyTouchDevice();
  return {
    nickname: '',
    primary: 'carbine',
    volume: 0.7,
    menuMusic: true,
    mapAmbience: true,
    sensitivity: 1.0,
    touchLookSens: 1.0,
    touchAimSens: 0.65,
    touchAimMode: 'tap',
    gyroMode: 'off',
    gyroSens: 1.0,
    gyroAdsSens: 0.75,
    fov: touch ? 78 : 82,
    reducedMotion: false,
    quality: touch ? 'low' : 'medium',
    renderScale: touch ? 0.85 : 1.0,
    adaptiveResolution: false,
    frameLimit: 0,
    leftFireButton: false,
    rightFireButton: true,
    buttonScale: 1.0,
    touchOpacity: 0.9,
    hudLayout: null,
    showPerf: false,
    inputMode: 'auto',
  };
}

export function loadSettings(): UserSettings {
  const defs = defaultSettings();
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defs;
    const p = JSON.parse(raw) as Partial<UserSettings>;
    return {
      nickname: typeof p.nickname === 'string' ? p.nickname.slice(0, 16) : defs.nickname,
      primary:
        p.primary === 'carbine' ||
        p.primary === 'smg' ||
        p.primary === 'shotgun' ||
        p.primary === 'sniper'
          ? p.primary
          : defs.primary,
      volume: typeof p.volume === 'number' ? Math.max(0, Math.min(1, p.volume)) : defs.volume,
      menuMusic: p.menuMusic === undefined ? defs.menuMusic : Boolean(p.menuMusic),
      mapAmbience: p.mapAmbience === undefined ? defs.mapAmbience : Boolean(p.mapAmbience),
      sensitivity: typeof p.sensitivity === 'number' ? Math.max(0.25, Math.min(3.0, p.sensitivity)) : defs.sensitivity,
      touchLookSens: typeof p.touchLookSens === 'number' ? Math.max(0.25, Math.min(3.0, p.touchLookSens)) : defs.touchLookSens,
      touchAimSens: typeof p.touchAimSens === 'number' ? Math.max(0.2, Math.min(3.0, p.touchAimSens)) : defs.touchAimSens,
      touchAimMode: p.touchAimMode === 'tap' || p.touchAimMode === 'hold' || p.touchAimMode === 'mixed' ? p.touchAimMode : defs.touchAimMode,
      gyroMode: p.gyroMode === 'off' || p.gyroMode === 'ads' || p.gyroMode === 'always' ? p.gyroMode : defs.gyroMode,
      gyroSens: typeof p.gyroSens === 'number' && Number.isFinite(p.gyroSens) ? Math.max(0.2, Math.min(3.0, p.gyroSens)) : defs.gyroSens,
      gyroAdsSens: typeof p.gyroAdsSens === 'number' && Number.isFinite(p.gyroAdsSens) ? Math.max(0.2, Math.min(3.0, p.gyroAdsSens)) : defs.gyroAdsSens,
      fov: typeof p.fov === 'number' ? Math.max(65, Math.min(100, Math.round(p.fov))) : defs.fov,
      reducedMotion: Boolean(p.reducedMotion),
      quality: p.quality === 'low' || p.quality === 'medium' || p.quality === 'high' ? p.quality : defs.quality,
      renderScale: typeof p.renderScale === 'number' ? Math.max(0.5, Math.min(1.0, p.renderScale)) : defs.renderScale,
      adaptiveResolution: p.adaptiveResolution === true,
      frameLimit: parseFrameLimit(p.frameLimit),
      leftFireButton: Boolean(p.leftFireButton),
      rightFireButton: p.rightFireButton === undefined ? true : Boolean(p.rightFireButton),
      buttonScale: typeof p.buttonScale === 'number' ? Math.max(0.8, Math.min(1.35, p.buttonScale)) : defs.buttonScale,
      touchOpacity: typeof p.touchOpacity === 'number' ? Math.max(0.35, Math.min(1.0, p.touchOpacity)) : defs.touchOpacity,
      hudLayout: sanitizeHudLayout(p.hudLayout),
      showPerf: Boolean(p.showPerf),
      inputMode: p.inputMode === 'auto' || p.inputMode === 'desktop' || p.inputMode === 'touch' ? p.inputMode : defs.inputMode,
    };
  } catch {
    return defs;
  }
}

export function saveSettings(s: UserSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // storage may be disabled
  }
}

export interface StoredSession {
  roomCode: string;
  token: string;
  mode: ServerMode;
  nickname: string;
}

export function saveSession(session: StoredSession): void {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // noop
  }
}

export function loadSession(): StoredSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<StoredSession>;
    if (
      typeof p.roomCode === 'string' &&
      typeof p.token === 'string' &&
      (p.mode === 'lan' || p.mode === 'online') &&
      typeof p.nickname === 'string'
    ) {
      return p as StoredSession;
    }
    return null;
  } catch {
    return null;
  }
}

export function clearSession(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // noop
  }
}
