import type { MapId, MaterialTag, WeaponId } from '../shared/types.js';
import { startAmbience, type SpatialCue } from './mapAudio.js';
import { WEAPONS } from '../shared/weapons.js';

export type StepSurface = 'concrete' | 'sandstone' | 'grass' | 'wood' | 'metal';
type NoiseKind = 'white' | 'pink' | 'brown';

type SampleKey =
  | 'fire_carbine'
  | 'fire_smg'
  | 'fire_shotgun'
  | 'fire_sniper'
  | 'fire_pistol'
  | 'rel_carbine_mag_out'
  | 'rel_carbine_mag_in'
  | 'rel_carbine_bolt_drop'
  | 'rel_smg_mag_out'
  | 'rel_smg_mag_in'
  | 'rel_smg_bolt_lock'
  | 'rel_shotgun_shells'
  | 'rel_shotgun_pump'
  | 'rel_sniper_mag_out'
  | 'rel_sniper_mag_in'
  | 'rel_sniper_bolt_cycle'
  | 'rel_pistol_mag_out'
  | 'rel_pistol_mag_in'
  | 'rel_pistol_slide_drop'
  | 'step_concrete_1'
  | 'step_concrete_2'
  | 'step_concrete_3'
  | 'step_sandstone_1'
  | 'step_sandstone_2'
  | 'step_sandstone_3'
  | 'step_grass_1'
  | 'step_grass_2'
  | 'step_grass_3'
  | 'step_wood_1'
  | 'step_wood_2'
  | 'step_metal_1'
  | 'step_metal_2'
  | 'sfx_land'
  | 'sfx_swap'
  | 'sfx_hit'
  | 'sfx_headshot'
  | 'sfx_kill'
  | 'sfx_damage'
  | 'sfx_cd_tick'
  | 'sfx_cd_go'
  | 'sfx_victory'
  | 'sfx_defeat';

const SAMPLE_URLS: Record<SampleKey, string> = {
  fire_carbine: '/audio/fire_carbine.wav',
  fire_smg: '/audio/fire_smg.mp3',
  fire_shotgun: '/audio/fire_shotgun.wav?v=101d1d9a',
  fire_sniper: '/audio/fire_sniper.wav?v=247f33e6',
  fire_pistol: '/audio/fire_pistol.wav',
  rel_carbine_mag_out: '/audio/rel_carbine_mag_out.wav',
  rel_carbine_mag_in: '/audio/rel_carbine_mag_in.wav',
  rel_carbine_bolt_drop: '/audio/rel_carbine_bolt_drop.wav',
  rel_smg_mag_out: '/audio/rel_smg_mag_out.wav',
  rel_smg_mag_in: '/audio/rel_smg_mag_in.wav',
  rel_smg_bolt_lock: '/audio/rel_smg_bolt_lock.wav',
  rel_shotgun_shells: '/audio/rel_shotgun_shells.wav',
  rel_shotgun_pump: '/audio/rel_shotgun_pump.wav',
  rel_sniper_mag_out: '/audio/rel_sniper_mag_out.wav',
  rel_sniper_mag_in: '/audio/rel_sniper_mag_in.wav',
  rel_sniper_bolt_cycle: '/audio/rel_sniper_bolt_cycle.wav',
  rel_pistol_mag_out: '/audio/rel_pistol_mag_out.wav',
  rel_pistol_mag_in: '/audio/rel_pistol_mag_in.wav',
  rel_pistol_slide_drop: '/audio/rel_pistol_slide_drop.wav',
  step_concrete_1: '/audio/step_concrete_1.wav',
  step_concrete_2: '/audio/step_concrete_2.wav',
  step_concrete_3: '/audio/step_concrete_3.wav',
  step_sandstone_1: '/audio/step_sandstone_1.wav',
  step_sandstone_2: '/audio/step_sandstone_2.wav',
  step_sandstone_3: '/audio/step_sandstone_3.wav',
  step_grass_1: '/audio/step_grass_1.wav',
  step_grass_2: '/audio/step_grass_2.wav',
  step_grass_3: '/audio/step_grass_3.wav',
  step_wood_1: '/audio/step_wood_1.wav',
  step_wood_2: '/audio/step_wood_2.wav',
  step_metal_1: '/audio/step_metal_1.wav',
  step_metal_2: '/audio/step_metal_2.wav',
  sfx_land: '/audio/sfx_land.wav',
  sfx_swap: '/audio/sfx_swap.wav',
  sfx_hit: '/audio/sfx_hit.wav',
  sfx_headshot: '/audio/sfx_headshot.wav',
  sfx_kill: '/audio/sfx_kill.wav',
  sfx_damage: '/audio/sfx_damage.wav',
  sfx_cd_tick: '/audio/sfx_cd_tick.wav',
  sfx_cd_go: '/audio/sfx_cd_go.wav',
  sfx_victory: '/audio/sfx_victory.wav',
  sfx_defeat: '/audio/sfx_defeat.wav',
};

const SURFACE_STEP_KEYS: Record<StepSurface, readonly SampleKey[]> = {
  concrete: ['step_concrete_1', 'step_concrete_2', 'step_concrete_3'],
  sandstone: ['step_sandstone_1', 'step_sandstone_2', 'step_sandstone_3'],
  grass: ['step_grass_1', 'step_grass_2', 'step_grass_3'],
  wood: ['step_wood_1', 'step_wood_2'],
  metal: ['step_metal_1', 'step_metal_2'],
};

export function materialToSurface(mat: MaterialTag): StepSurface {
  if (mat === 'grass') return 'grass';
  if (mat === 'sandstone' || mat === 'rock_red' || mat === 'terracotta') {
    return 'sandstone';
  }
  if (
    mat === 'wood' ||
    mat === 'crate_orange' ||
    mat === 'crate_teal' ||
    mat === 'crate_ivory' ||
    mat === 'crate_coral' ||
    mat === 'hull_blue' ||
    mat === 'hull_red'
  ) {
    return 'wood';
  }
  if (
    mat === 'metal' ||
    mat === 'metal_dark' ||
    mat === 'gantry_yellow' ||
    mat === 'gate_striped' ||
    mat === 'dish_white'
  ) {
    return 'metal';
  }
  return 'concrete';
}

// A sniper shot, bolt and hit cues can overlap faster than the compressor
// reacts. Apply makeup gain inside the curve so peaks round off before the
// output clips. The normal part of the mix keeps its original linear gain.
function effectsOutput(ctx: AudioContext, makeup: number): AudioNode {
  if (typeof ctx.createWaveShaper !== 'function') {
    const gain = ctx.createGain();
    gain.gain.value = makeup;
    return gain;
  }
  const knee = 0.84;
  const ceiling = 0.92;
  const width = ceiling - knee;
  const curve = new Float32Array(2049);
  for (let i = 0; i < curve.length; i++) {
    const x = (2 * i / (curve.length - 1) - 1) * makeup;
    const over = Math.abs(x) - knee;
    curve[i] = over <= 0 ? x : Math.sign(x) * (knee + width * Math.tanh(over / width));
  }
  const shaper = ctx.createWaveShaper();
  shaper.curve = curve;
  return shaper;
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private whiteBuffer: AudioBuffer | null = null;
  private pinkBuffer: AudioBuffer | null = null;
  private brownBuffer: AudioBuffer | null = null;
  private warmthCurve: Float32Array<ArrayBuffer> | null = null;
  private bellCurve: Float32Array<ArrayBuffer> | null = null;
  private glideCurve: Float32Array<ArrayBuffer> | null = null;
  private volume = 0.7;
  private unlocked = false;

  private stepFlip = false;
  private stepVariant = 0;
  private lastRemoteStepMs = 0;
  private lastActorStepMs = new Map<number, number>();

  private activeReloadBus: GainNode | null = null;
  private activeShotActionBus: GainNode | null = null;
  private sampleBuffers = new Map<SampleKey, AudioBuffer>();
  private samplesPreloadStarted = false;

  // Lazy-loaded menu background music (zero bytes downloaded until menu plays & enabled)
  private menuAudio: HTMLAudioElement | null = null;
  private menuMusicEnabled = true;
  private menuMusicActive = false;
  private menuFadeTimer: number | null = null;
  private visibilityBound = false;
  private ambienceMap: MapId | null = null;
  private ambience: ReturnType<typeof startAmbience> | null = null;
  private readonly menuMusicGain = 0.24;

  private readonly handleVisibilityChange = (): void => {
    this.syncMenuMusic();
    this.syncAmbience();
  };

  private bindVisibility(): void {
    if (!this.visibilityBound && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
      this.visibilityBound = true;
    }
  }

  setAmbience(map: MapId | null): void {
    this.ambienceMap = map;
    this.syncAmbience();
  }

  private syncAmbience(): void {
    const hidden = typeof document !== 'undefined' && document.hidden;
    const map = hidden || this.volume <= 0.005 ? null : this.ambienceMap;
    if (this.ambience?.map === map) return;
    this.ambience?.stop(hidden || this.volume <= 0.005);
    this.ambience = null;
    if (map && this.ctx && this.masterGain && this.pinkBuffer && this.whiteBuffer) {
      this.ambience = startAmbience(this.ctx, this.masterGain, map, this.pinkBuffer, this.whiteBuffer);
    }
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    this.syncAmbience();
    if (this.masterGain && this.ctx) {
      const target = this.volume * 0.92;
      if (this.ctx.state !== 'running') {
        this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
        this.masterGain.gain.value = target;
      } else {
        this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.015);
      }
    }
    if (this.menuAudio) {
      if (this.volume <= 0.005 || this.menuAudio.paused || this.menuFadeTimer !== null) {
        this.syncMenuMusic();
      } else {
        this.menuAudio.volume = this.getTargetMenuVolume();
      }
    }
  }

  setMenuMusicEnabled(enabled: boolean): void {
    this.menuMusicEnabled = enabled;
    this.syncMenuMusic();
  }

  setMenuMusicActive(active: boolean): void {
    this.menuMusicActive = active;
    this.syncMenuMusic();
  }

  private getTargetMenuVolume(): number {
    return Math.max(0, Math.min(1, this.volume * this.menuMusicGain));
  }

  private ensureMenuAudio(): HTMLAudioElement | null {
    if (typeof Audio === 'undefined') return null;
    if (!this.menuAudio) {
      const a = new Audio();
      // Buffer quietly in the background once menu music is enabled & active (0 bytes when OFF)
      // so playback starts instantly on the user's first click/tap instead of waiting for fetch.
      a.preload = 'auto';
      a.loop = true;
      a.volume = 0;
      a.src = '/audio/menu_music.mp3';
      this.menuAudio = a;
      this.bindVisibility();
    }
    return this.menuAudio;
  }

  private fadeMenuAudio(targetVol: number, durationMs: number, pauseAtEnd: boolean): void {
    const a = this.menuAudio;
    if (!a) return;
    if (this.menuFadeTimer !== null) {
      clearInterval(this.menuFadeTimer);
      this.menuFadeTimer = null;
    }
    const startVol = a.volume;
    if (Math.abs(targetVol - startVol) < 0.005 || durationMs <= 0) {
      a.volume = targetVol;
      if (pauseAtEnd) a.pause();
      return;
    }
    const startedAt = performance.now();
    this.menuFadeTimer = window.setInterval(() => {
      const p = Math.min(1, (performance.now() - startedAt) / durationMs);
      // Ease-out fade-in so music becomes audible immediately without sluggish silence
      const k = pauseAtEnd ? p : 1 - (1 - p) * (1 - p);
      a.volume = startVol + (targetVol - startVol) * k;
      if (p >= 1) {
        if (this.menuFadeTimer !== null) {
          clearInterval(this.menuFadeTimer);
          this.menuFadeTimer = null;
        }
        if (pauseAtEnd) a.pause();
      }
    }, 30);
  }

  private syncMenuMusic(): void {
    const hidden = typeof document !== 'undefined' && document.hidden;
    const shouldPlay = this.menuMusicEnabled && this.menuMusicActive && !hidden && this.volume > 0.005;
    if (!shouldPlay) {
      if (this.menuAudio && !this.menuAudio.paused) {
        this.fadeMenuAudio(0, this.menuMusicActive ? 250 : 450, true);
      }
      return;
    }
    const a = this.ensureMenuAudio();
    if (!a) return;
    const target = this.getTargetMenuVolume();
    if (a.paused) {
      a.volume = 0;
      const playPromise = a.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            if (this.menuMusicEnabled && this.menuMusicActive && !(typeof document !== 'undefined' && document.hidden)) {
              this.fadeMenuAudio(this.getTargetMenuVolume(), 220, false);
            } else {
              a.pause();
            }
          })
          .catch(() => {
            // Autoplay blocked until user gesture; unlock() retries smoothly.
          });
      } else {
        this.fadeMenuAudio(target, 220, false);
      }
    } else {
      this.fadeMenuAudio(target, 300, false);
    }
  }

  dispose(): void {
    this.ambience?.stop(true);
    this.ambience = null;
    this.ambienceMap = null;
    if (this.menuFadeTimer !== null) {
      clearInterval(this.menuFadeTimer);
      this.menuFadeTimer = null;
    }
    if (this.menuAudio) {
      this.menuAudio.pause();
      this.menuAudio.src = '';
      this.menuAudio = null;
    }
    if (this.visibilityBound && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
      this.visibilityBound = false;
    }
  }

  playTestTone(): void {
    this.unlock();
    const dest = this.getDest(0, 1);
    if (!dest || !this.ctx) return;
    const t = this.ctx.currentTime;
    this.tone(580, 740, 0.09, 'triangle', 0.55, dest, t);
  }

  unlock(): void {
    try {
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.volume * 0.92;
        if (typeof this.ctx.createDynamicsCompressor === 'function') {
          this.compressor = this.ctx.createDynamicsCompressor();
          this.compressor.threshold.value = -12;
          this.compressor.knee.value = 10;
          this.compressor.ratio.value = 6;
          this.compressor.attack.value = 0.002;
          this.compressor.release.value = 0.10;
          this.masterGain.connect(this.compressor);
        }
        const output = effectsOutput(this.ctx, this.compressor ? 1.85 : 1);
        (this.compressor ?? this.masterGain).connect(output);
        output.connect(this.ctx.destination);

        this.buildNoiseBuffers();
        this.bindVisibility();
        this.syncAmbience();
      }

      if (this.ctx.state !== 'running') {
        void this.ctx.resume().catch(() => {});
      }
      // iOS Safari / WebKit silent 1-sample unlock ping inside user gesture
      if (!this.unlocked) {
        const silent = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
        const src = this.ctx.createBufferSource();
        src.buffer = silent;
        src.connect(this.ctx.destination);
        src.start(0);
        this.unlocked = true;
      }
      this.preloadSamples();
      this.syncMenuMusic();
    } catch {
      // Ignore audio failures on restricted devices
    }
  }

  private preloadSamples(): void {
    if (this.samplesPreloadStarted || !this.ctx) return;
    if (typeof fetch !== 'function' || typeof this.ctx.decodeAudioData !== 'function') return;
    this.samplesPreloadStarted = true;
    const ctx = this.ctx;
    for (const [key, url] of Object.entries(SAMPLE_URLS) as Array<[SampleKey, string]>) {
      void (async () => {
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const raw = await res.arrayBuffer();
          const buf = await ctx.decodeAudioData(raw.slice(0));
          this.sampleBuffers.set(key, buf);
        } catch {
          // Gracefully keep procedural fallback if a clip fails to fetch/decode
        }
      })();
    }
  }

  private playBuffer(
    key: SampleKey,
    startTime: number,
    dest: AudioNode,
    opts?: { gain?: number; rate?: number; offsetSec?: number; maxDur?: number; fadeOutSec?: number }
  ): boolean {
    if (!this.ctx) return false;
    const buf = this.sampleBuffers.get(key);
    if (!buf) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const rate = opts?.rate ?? 1;
    const offset = Math.max(0, Math.min(buf.duration - 0.02, opts?.offsetSec ?? 0));
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    const peak = opts?.gain ?? 1;
    g.gain.setValueAtTime(peak, startTime);
    const availDur = (buf.duration - offset) / rate;
    const maxDur = opts?.maxDur;
    if (maxDur !== undefined && maxDur < availDur) {
      const fade = Math.min(opts?.fadeOutSec ?? 0.04, maxDur * 0.4);
      g.gain.setValueAtTime(peak, startTime + Math.max(0, maxDur - fade));
      g.gain.linearRampToValueAtTime(0.0001, startTime + maxDur);
      src.connect(g);
      g.connect(dest);
      src.start(startTime, offset);
      src.stop(startTime + maxDur + 0.02);
    } else {
      src.connect(g);
      g.connect(dest);
      src.start(startTime, offset);
    }
    return true;
  }

  private buildNoiseBuffers(): void {
    if (!this.ctx) return;
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * 1.5);

    // 1. White noise (crisp metallic transients, snaps, gravel sparks)
    const white = this.ctx.createBuffer(1, len, sr);
    const wData = white.getChannelData(0);
    for (let i = 0; i < len; i++) {
      wData[i] = Math.random() * 2 - 1;
    }
    this.whiteBuffer = white;

    // 2. Pink noise (Paul Kellet filter: natural friction, cloth rustle, dirt, turf)
    const pink = this.ctx.createBuffer(1, len, sr);
    const pData = pink.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    let maxP = 0.001;
    for (let i = 0; i < len; i++) {
      const wn = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + wn * 0.0555179;
      b1 = 0.99332 * b1 + wn * 0.0750759;
      b2 = 0.96900 * b2 + wn * 0.1538520;
      b3 = 0.86650 * b3 + wn * 0.3104856;
      b4 = 0.55000 * b4 + wn * 0.5329522;
      b5 = -0.7616 * b5 - wn * 0.0168980;
      const sample = b0 + b1 + b2 + b3 + b4 + b5 + b6 + wn * 0.5362;
      b6 = wn * 0.115926;
      pData[i] = sample;
      const a = Math.abs(sample);
      if (a > maxP) maxP = a;
    }
    const pScale = 0.88 / maxP;
    for (let i = 0; i < len; i++) pData[i] *= pScale;
    this.pinkBuffer = pink;

    // 3. Brown noise (warm heavy sub-thumps, hollow wood/concrete resonance, bolt mass)
    const brown = this.ctx.createBuffer(1, len, sr);
    const brData = brown.getChannelData(0);
    let last = 0;
    let dcPrev = 0;
    let maxB = 0.001;
    for (let i = 0; i < len; i++) {
      const wn = Math.random() * 2 - 1;
      last = (last + 0.028 * wn) / 1.028;
      // Gentle 1-pole high-pass to remove sub-DC drift
      const hp = last - dcPrev * 0.995;
      dcPrev = last;
      brData[i] = hp;
      const a = Math.abs(hp);
      if (a > maxB) maxB = a;
    }
    const bScale = 0.88 / maxB;
    for (let i = 0; i < len; i++) brData[i] *= bScale;
    this.brownBuffer = brown;

    // Gentle analog tape/console saturation curve for smooth, cohesive tactical foley glue
    const wLen = 256;
    const curve = new Float32Array(new ArrayBuffer(wLen * 4));
    for (let i = 0; i < wLen; i++) {
      const x = (i * 2) / (wLen - 1) - 1;
      curve[i] = Math.tanh(x * 1.35) / Math.tanh(1.35);
    }
    this.warmthCurve = curve;

    // Smooth raised-cosine bell envelope (soft ease-in & ease-out — zero zipper clicks or static hiss!)
    const eLen = 64;
    const bell = new Float32Array(new ArrayBuffer(eLen * 4));
    const glide = new Float32Array(new ArrayBuffer(eLen * 4));
    for (let i = 0; i < eLen; i++) {
      const u = i / (eLen - 1);
      bell[i] = Math.max(0.0001, Math.sin(u * Math.PI) ** 1.35);
      // Asymmetric mechanical glide: soft 25% ramp-in, sustained oily body, smooth tapered stop
      glide[i] = Math.max(
        0.0001,
        u < 0.25
          ? Math.sin((u / 0.25) * Math.PI * 0.5)
          : u < 0.72
            ? 1 - 0.16 * ((u - 0.25) / 0.47)
            : 0.84 * Math.cos(((u - 0.72) / 0.28) * Math.PI * 0.5) ** 1.2
      );
    }
    this.bellCurve = bell;
    this.glideCurve = glide;
  }

  private getNoiseBuffer(kind: NoiseKind): AudioBuffer | null {
    if (kind === 'pink') return this.pinkBuffer ?? this.whiteBuffer;
    if (kind === 'brown') return this.brownBuffer ?? this.pinkBuffer ?? this.whiteBuffer;
    return this.whiteBuffer;
  }

  private getDest(pan = 0, distanceGain = 1, lowpassHz?: number, warmGlue = false): GainNode | null {
    if (!this.ctx || !this.masterGain || this.volume <= 0.001) return null;
    if (this.ctx.state !== 'running') {
      void this.ctx.resume().catch(() => {});
    }
    const g = this.ctx.createGain();
    g.gain.value = Math.max(0, Math.min(1, distanceGain));

    let tail: AudioNode = g;
    if (warmGlue && typeof this.ctx.createWaveShaper === 'function' && this.warmthCurve) {
      // Wide-band transparent mastering bus for gun foley: keeps full crisp steel detail up to 9.5 kHz!
      const airCap = this.ctx.createBiquadFilter();
      airCap.type = 'lowpass';
      airCap.frequency.value = lowpassHz !== undefined ? Math.min(lowpassHz, 9500) : 9500;
      airCap.Q.value = 0.5;
      const shaper = this.ctx.createWaveShaper();
      shaper.curve = this.warmthCurve;
      shaper.oversample = 'none';
      g.connect(airCap);
      airCap.connect(shaper);
      tail = shaper;
    } else if (lowpassHz !== undefined && lowpassHz < 11000) {
      const lpf = this.ctx.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.frequency.value = Math.max(180, Math.min(12000, lowpassHz));
      lpf.Q.value = 0.7;
      g.connect(lpf);
      tail = lpf;
    }

    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      tail.connect(panner);
      panner.connect(this.masterGain);
    } else {
      tail.connect(this.masterGain);
    }
    return g;
  }

  private fadeOutBus(bus: GainNode | null, fadeSec = 0.028): void {
    if (!bus || !this.ctx) return;
    try {
      const t = this.ctx.currentTime;
      bus.gain.cancelScheduledValues(t);
      bus.gain.setValueAtTime(Math.max(0.0001, bus.gain.value), t);
      bus.gain.linearRampToValueAtTime(0.0001, t + fadeSec);
    } catch {
      // Ignore already-disconnected nodes
    }
  }

  stopReload(): void {
    if (this.activeReloadBus) {
      this.fadeOutBus(this.activeReloadBus, 0.026);
      this.activeReloadBus = null;
    }
  }

  stopShotAction(): void {
    if (this.activeShotActionBus) {
      this.fadeOutBus(this.activeShotActionBus, 0.024);
      this.activeShotActionBus = null;
    }
  }

  playShot(weapon: WeaponId, source?: SpatialCue): void {
    if (!this.ctx || !this.whiteBuffer) return;
    const isSelf = !source;
    const distGain = source ? Math.max(0.10, 1 / (1 + source.distance * 0.068)) : 1;
    const lowpassHz = source?.occluded ? Math.min(2100, source.cutoff) : source?.cutoff;
    const dest = this.getDest(source?.pan, distGain * (source?.occluded ? 0.72 : 1), lowpassHz);
    if (!dest) return;
    const t = this.ctx.currentTime;

    // Prefer the real recorded CC0 firing clip (calibrated RMS balance, trimmed lead silence & spray tails)
    const fireKey = `fire_${weapon}` as SampleKey;
    const fireCfg =
      weapon === 'sniper'
        ? { gain: 0.90, offsetSec: 0, maxDur: 1.85, fadeOutSec: 0.25, rate: 0.985 + Math.random() * 0.03 }
        : weapon === 'shotgun'
          ? { gain: 0.80, offsetSec: 0, maxDur: 1.05, fadeOutSec: 0.18, rate: 0.965 + Math.random() * 0.06 }
          : weapon === 'smg'
            ? { gain: 0.42, offsetSec: 0, maxDur: 0.28, fadeOutSec: 0.05, rate: 0.97 + Math.random() * 0.06 }
            : weapon === 'carbine'
              ? { gain: 0.68, offsetSec: 0, maxDur: 0.95, fadeOutSec: 0.18, rate: 0.965 + Math.random() * 0.07 }
              : { gain: 1.25, offsetSec: 0, maxDur: 0.40, fadeOutSec: 0.08, rate: 0.97 + Math.random() * 0.06 };

    const playedSample = this.playBuffer(fireKey, t, dest, fireCfg);
    if (playedSample) {
      if (isSelf && weapon === 'shotgun') {
        this.stopShotAction();
        const actBus = this.getDest(0.06, 0.70);
        if (actBus) {
          this.activeShotActionBus = actBus;
          // Leave headroom for the pump transient overlapping the blast at high volume.
          const pumpGain = Math.min(0.86, 0.62 / this.volume);
          if (!this.playBuffer('rel_shotgun_pump', t + 0.22, actBus, { gain: pumpGain, maxDur: 0.60, fadeOutSec: 0.04 })) {
            this.rackShotgunPump(t + 0.22, actBus, 0.65);
          }
        }
      } else if (isSelf && weapon === 'sniper') {
        this.stopShotAction();
        const actBus = this.getDest(0.08, 0.74);
        if (actBus) {
          this.activeShotActionBus = actBus;
          if (!this.playBuffer('rel_sniper_bolt_cycle', t + 0.25, actBus, { gain: 0.90, offsetSec: 0.094, maxDur: 0.92, fadeOutSec: 0.05 })) {
            this.cycleSniperBolt(t + 0.30, actBus, 0.22, 0.65);
          }
        }
      }
      return;
    }

    // Procedural fallback before samples finish decoding
    if (weapon === 'carbine') {
      this.noiseBurst(t, 0.14, 'lowpass', isSelf ? 4800 : 3200, 0.7, 0.92, dest, 'white');
      this.noiseBurst(t, 0.065, 'bandpass', 1550, 0.65, 0.78, dest, 'pink');
      this.tone(210, 56, 0.10, 'sawtooth', 0.68, dest, t);
    } else if (weapon === 'smg') {
      this.noiseBurst(t, 0.085, 'lowpass', isSelf ? 5200 : 3400, 0.7, 0.80, dest, 'white');
      this.noiseBurst(t, 0.05, 'bandpass', 2100, 0.8, 0.65, dest, 'pink');
      this.tone(285, 108, 0.06, 'triangle', 0.56, dest, t);
    } else if (weapon === 'shotgun') {
      this.noiseBurst(t, 0.30, 'lowpass', isSelf ? 2800 : 1900, 0.6, 1.0, dest, 'white');
      this.noiseBurst(t, 0.14, 'bandpass', 1050, 0.7, 0.85, dest, 'brown');
      this.tone(135, 32, 0.22, 'sawtooth', 0.82, dest, t);
      if (isSelf) {
        this.stopShotAction();
        const actBus = this.getDest(0.06, 0.42, 9500, true);
        if (actBus) {
          this.activeShotActionBus = actBus;
          this.rackShotgunPump(t + 0.22, actBus, 1.0);
        }
      }
    } else if (weapon === 'sniper') {
      this.noiseBurst(t, 0.46, 'lowpass', isSelf ? 4200 : 2600, 0.6, 1.0, dest, 'white');
      this.noiseBurst(t, 0.20, 'bandpass', 1350, 0.7, 0.90, dest, 'pink');
      this.tone(175, 28, 0.34, 'sawtooth', 0.88, dest, t);
      this.tone(980, 220, 0.12, 'triangle', 0.46, dest, t);
      if (isSelf) {
        this.stopShotAction();
        const actBus = this.getDest(0.08, 0.42, 9500, true);
        if (actBus) {
          this.activeShotActionBus = actBus;
          this.cycleSniperBolt(t + 0.32, actBus, 0.22, 0.92);
        }
      }
    } else {
      // pistol
      this.noiseBurst(t, 0.11, 'lowpass', isSelf ? 4600 : 3000, 0.7, 0.78, dest, 'white');
      this.noiseBurst(t, 0.055, 'bandpass', 1850, 0.75, 0.62, dest, 'pink');
      this.tone(310, 92, 0.075, 'triangle', 0.55, dest, t);
    }
  }

  playFootstep(
    opts?: {
      sprinting?: boolean;
      crouching?: boolean;
      surface?: StepSurface;
      source?: SpatialCue;
      actorId?: number;
    }
  ): void {
    if (!this.ctx || !this.whiteBuffer) return;
    const source = opts?.source;
    const distance = source?.distance ?? 0;
    if (distance > 32) return;

    const sprinting = opts?.sprinting ?? false;
    const crouching = opts?.crouching ?? false;
    const surface: StepSurface = opts?.surface ?? 'concrete';
    const occluded = source?.occluded ?? false;
    const isSelf = !source;

    if (!isSelf) {
      const now = performance.now();
      if (opts?.actorId !== undefined) {
        const last = this.lastActorStepMs.get(opts.actorId) ?? 0;
        if (now - last < 55) return;
        this.lastActorStepMs.set(opts.actorId, now);
        if (this.lastActorStepMs.size > 16) {
          for (const [k, v] of this.lastActorStepMs) {
            if (now - v > 4000) this.lastActorStepMs.delete(k);
          }
        }
      }
      // Keep global flood cap loose enough that distant bots never eat a nearby enemy's step
      if (now - this.lastRemoteStepMs < 18) return;
      this.lastRemoteStepMs = now;
    }

    // Stance weight: stealthy crouch forefoot, balanced walk, heavy sprint heel slam
    // (Compensates for narrow bandpass insertion loss on brown/pink noise so boots read clearly on speakers & headphones!)
    const stanceGain = crouching ? 0.34 : sprinting ? 1.18 : 0.88;
    const baseDist = isSelf ? 0.95 : Math.max(0.14, 1 / (1 + distance * 0.068)) * 1.0;
    const occMult = !isSelf && occluded ? 0.62 : 1.0;
    const randGain = 0.90 + Math.random() * 0.20;
    const lowpassHz = occluded ? Math.max(420, 960 - distance * 14) : source?.cutoff ?? 6600;

    this.stepFlip = !this.stepFlip;
    this.stepVariant = (this.stepVariant + 1) & 3;
    const finalPan = source?.pan ?? (this.stepFlip ? -0.10 : 0.10);
    const dest = this.getDest(finalPan, Math.min(1, baseDist * stanceGain * occMult * randGain), lowpassHz);
    if (!dest) return;

    const t = this.ctx.currentTime;
    // 4-step natural cadence asymmetry (L/R heel + micro variation so no two steps repeat!)
    const variantPitch = [0.95, 1.04, 0.98, 1.07][this.stepVariant];
    const pitchVar = (this.stepFlip ? 0.94 : 1.06) * variantPitch * (0.97 + Math.random() * 0.06);

    // Prefer recorded CC0 boot foley; keep procedural surface synth as instant fallback while decoding
    const stepKeys = SURFACE_STEP_KEYS[surface];
    const pickedKey = stepKeys[this.stepVariant % stepKeys.length];
    const stanceRate = crouching ? 0.90 : sprinting ? 1.12 : 1.0;
    const sampleGain = surface === 'metal' ? 0.72 : surface === 'wood' ? 0.88 : 0.94;
    if (this.playBuffer(pickedKey, t, dest, { gain: sampleGain, rate: stanceRate * pitchVar })) {
      if (isSelf && !crouching) {
        this.clothShift(t + 0.012, dest, sprinting ? 0.088 : 0.068, sprinting ? 0.22 : 0.12, sprinting);
      }
      return;
    }

    const toeDelay = sprinting
      ? 0.030 + Math.random() * 0.012
      : 0.046 + Math.random() * 0.016;
    const bright = !isSelf && occluded ? 0.58 : 1.0;

    if (surface === 'grass') {
      // Soft damp earth impact + organic grass blade swish + loose dirt ticks
      this.noiseBurst(t, crouching ? 0.075 : 0.11, 'lowpass', 210 * pitchVar, 0.8, 1.45, dest, 'brown', 0.010);
      this.tone((sprinting ? 92 : 80) * pitchVar, 34, 0.082, 'sine', 0.58, dest, t);
      this.noiseBurst(t + 0.004, 0.12, 'bandpass', 920 * pitchVar * bright, 0.65, 0.92, dest, 'pink', 0.014);
      if (!crouching) {
        this.noiseBurst(t + toeDelay * 0.72, 0.095, 'highpass', 1850 * bright, 0.75, sprinting ? 0.42 : 0.28, dest, 'pink', 0.012);
        // Occasional loose soil/twig crunch tick
        if (Math.random() < (sprinting ? 0.65 : 0.38)) {
          const tickT = t + 0.015 + Math.random() * 0.035;
          this.noiseBurst(tickT, 0.022, 'bandpass', (2400 + Math.random() * 1300) * bright, 1.8, 0.32, dest, 'white', 0.002);
        }
      }
    } else if (surface === 'wood') {
      // Hollow deck cavity knock (dual plank modes!) + leather heel tap + toe scuff
      const plankA = (182 + (this.stepVariant & 1) * 14) * pitchVar;
      this.noiseBurst(t, 0.095, 'bandpass', 240 * pitchVar, 2.2, 1.85, dest, 'brown', 0.004);
      this.noiseBurst(t, 0.078, 'bandpass', 435 * pitchVar * bright, 2.4, 1.15, dest, 'brown', 0.004);
      this.tone(plankA, plankA * 0.46, 0.076, 'triangle', 0.72, dest, t);
      this.noiseBurst(t, 0.036, 'bandpass', 1180 * pitchVar * bright, 1.4, 0.88, dest, 'pink', 0.003);
      if (!crouching) {
        this.noiseBurst(t + toeDelay, 0.062, 'bandpass', 880 * pitchVar * bright, 1.2, sprinting ? 0.68 : 0.48, dest, 'pink', 0.006);
        // Subtle timber plank creak on ~22% of steps
        if (Math.random() < 0.22) {
          this.noiseSweep(t + 0.022, 0.085, 'bandpass', 520 * pitchVar, 680 * pitchVar, 5.0, 0.16, dest, 'pink', 0.014);
        }
      }
    } else if (surface === 'metal') {
      // Heavy steel deck clank + non-harmonic damped plate ring modes + grate rubber scuff
      this.noiseBurst(t, 0.080, 'lowpass', 290 * pitchVar, 1.0, 1.65, dest, 'brown', 0.003);
      this.tone(142 * pitchVar, 52, 0.064, 'triangle', 0.62, dest, t);
      // 3 detuned steel plate partials (attenuated behind walls!)
      const ringGain = occluded ? 0.05 : sprinting ? 0.24 : 0.18;
      this.tone(412 * pitchVar, 404 * pitchVar, 0.125, 'sine', ringGain, dest, t);
      this.tone(695 * pitchVar, 682 * pitchVar, 0.105, 'sine', ringGain * 0.78, dest, t);
      if (!occluded) {
        this.tone(1185 * pitchVar, 1150 * pitchVar, 0.075, 'sine', ringGain * 0.48, dest, t);
      }
      this.noiseBurst(t, 0.036, 'bandpass', 2050 * pitchVar * bright, 1.6, 1.05, dest, 'white', 0.002);
      if (!crouching) {
        this.noiseBurst(t + toeDelay, 0.058, 'bandpass', 1620 * pitchVar * bright, 1.4, sprinting ? 0.72 : 0.48, dest, 'pink', 0.005);
      }
    } else if (surface === 'sandstone') {
      // Warm dusty courtyard step: muted stone tap + sandy crunch + scattered dry grit grains!
      this.noiseBurst(t, 0.085, 'lowpass', (sprinting ? 230 : 190) * pitchVar, 0.85, 1.55, dest, 'brown', 0.004);
      this.tone((sprinting ? 110 : 94) * pitchVar, 38, 0.064, 'triangle', 0.56, dest, t);
      this.noiseBurst(t, 0.068, 'bandpass', (sprinting ? 1160 : 940) * pitchVar * bright, 1.0, 1.15, dest, 'pink', 0.005);
      // 2-3 micro sand/pebble crunch grains
      const grains = crouching ? 1 : sprinting ? 3 : 2;
      for (let g = 0; g < grains; g++) {
        const gt = t + 0.006 + Math.random() * (sprinting ? 0.045 : 0.058);
        this.noiseBurst(gt, 0.015 + Math.random() * 0.012, 'bandpass', (2100 + Math.random() * 1900) * bright, 1.9, 0.42 * (sprinting ? 1.15 : 0.9), dest, 'white', 0.002);
      }
      if (!crouching) {
        this.noiseSweep(
          t + toeDelay,
          0.075,
          'bandpass',
          1120 * pitchVar * bright,
          1900 * pitchVar * bright,
          1.1,
          sprinting ? 0.82 : 0.58,
          dest,
          'pink',
          0.007
        );
      }
    } else {
      // Hard concrete: authoritative rubber boot heel strike + crisp sole click + grit + toe-off roll
      this.noiseBurst(t, 0.078, 'lowpass', (sprinting ? 250 : 200) * pitchVar, 0.9, 1.65, dest, 'brown', 0.004);
      this.tone((sprinting ? 132 : 112) * pitchVar, 42, 0.064, 'triangle', 0.64, dest, t);
      this.noiseBurst(t, 0.036, 'bandpass', (sprinting ? 1620 : 1340) * pitchVar * bright, 1.5, 1.15, dest, 'white', 0.003);
      if (Math.random() < (sprinting ? 0.75 : 0.45)) {
        this.noiseBurst(
          t + 0.012 + Math.random() * 0.024,
          0.016,
          'bandpass',
          (2900 + Math.random() * 1300) * bright,
          1.8,
          0.42,
          dest,
          'white',
          0.002
        );
      }
      if (!crouching) {
        this.noiseSweep(
          t + toeDelay,
          0.062,
          'bandpass',
          940 * pitchVar * bright,
          1580 * pitchVar * bright,
          1.2,
          sprinting ? 0.76 : 0.52,
          dest,
          'pink',
          0.006
        );
      }
    }

    // Subtle tactical kit/fabric swish on self walk/sprint steps for grounded presence
    if (isSelf && !crouching) {
      this.clothShift(t + 0.012, dest, sprinting ? 0.088 : 0.068, sprinting ? 0.24 : 0.14, sprinting);
    }
  }

  playLand(pan = 0, distance = 0, surface: StepSurface = 'concrete', impactSpeed = 7.5): void {
    if (!this.ctx || !this.whiteBuffer) return;
    const strength = Math.max(0.38, Math.min(1.25, impactSpeed / 7.8));
    const distGain = (distance <= 1 ? 0.78 : Math.max(0.08, 1 / (1 + distance * 0.095))) * strength;
    const dest = this.getDest(pan, Math.min(1, distGain));
    if (!dest) return;
    const t = this.ctx.currentTime;
    const landRate =
      surface === 'wood' ? 1.08 : surface === 'grass' ? 0.86 : surface === 'metal' ? 1.04 : surface === 'sandstone' ? 0.92 : 1.0;
    if (this.playBuffer('sfx_land', t, dest, { gain: 0.96, rate: landRate * (0.96 + Math.random() * 0.08), maxDur: 0.36, fadeOutSec: 0.08 })) {
      if (distance <= 1) {
        this.clothShift(t + 0.035, dest, 0.10, Math.min(0.24, 0.11 * strength), true);
      }
      return;
    }
    const baseFreq =
      surface === 'wood' ? 168 : surface === 'grass' ? 80 : surface === 'metal' ? 136 : surface === 'sandstone' ? 98 : 112;

    // Staggered dual-boot landing impact + surface debris
    this.noiseBurst(t, 0.13, 'lowpass', surface === 'grass' ? 190 : 280, 0.85, 0.86, dest, 'brown', 0.004);
    this.tone(baseFreq, 34, 0.13, 'triangle', 0.72, dest, t);
    this.tone(baseFreq * 1.07, 36, 0.10, 'triangle', 0.44, dest, t + 0.022);

    if (surface === 'grass') {
      this.noiseBurst(t, 0.15, 'bandpass', 980, 0.75, 0.56, dest, 'pink', 0.012);
    } else if (surface === 'wood') {
      this.noiseBurst(t, 0.12, 'bandpass', 245, 3.0, 0.78, dest, 'brown', 0.004);
      this.noiseBurst(t + 0.018, 0.09, 'bandpass', 435, 3.0, 0.48, dest, 'brown', 0.004);
      this.noiseBurst(t, 0.06, 'bandpass', 1200, 1.4, 0.46, dest, 'pink', 0.003);
    } else if (surface === 'metal') {
      this.tone(415, 402, 0.16, 'sine', 0.18, dest, t);
      this.tone(708, 690, 0.12, 'sine', 0.12, dest, t);
      this.noiseBurst(t, 0.065, 'bandpass', 1950, 1.8, 0.58, dest, 'white', 0.003);
    } else if (surface === 'sandstone') {
      this.noiseBurst(t, 0.13, 'bandpass', 1050, 1.0, 0.64, dest, 'pink', 0.005);
      for (let g = 0; g < 4; g++) {
        this.noiseBurst(t + 0.01 + g * 0.022 + Math.random() * 0.01, 0.018, 'bandpass', 2100 + Math.random() * 1900, 2.0, 0.28, dest, 'white', 0.002);
      }
    } else {
      this.noiseBurst(t, 0.075, 'bandpass', 1420, 1.5, 0.58, dest, 'white', 0.003);
      this.noiseBurst(t + 0.024, 0.08, 'bandpass', 1100, 1.1, 0.40, dest, 'pink', 0.006);
    }

    // Subtle tactical rig/sling bounce on heavy landings
    if (distance <= 1) {
      this.clothShift(t + 0.045, dest, 0.11, Math.min(0.24, 0.10 * strength), true);
      if (strength > 0.72) {
        this.gunLatch(t + 0.058, dest, 0.95, 0.22, false);
      }
    }
  }

  private noiseBurst(
    startTime: number,
    duration: number,
    type: BiquadFilterType,
    freq: number,
    Q: number,
    gainPeak: number,
    dest: AudioNode,
    kind: NoiseKind = 'white',
    attackSec = 0.005
  ): void {
    const buf = this.getNoiseBuffer(kind);
    if (!this.ctx || !buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    // Randomize start offset so consecutive layers never phase-align or sound robotic
    const maxOffset = Math.max(0, buf.duration - duration - 0.05);
    const offset = maxOffset > 0 ? Math.random() * maxOffset : 0;

    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(Math.max(55, Math.min(12000, freq)), startTime);
    filter.Q.value = Q;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(gainPeak, startTime + Math.min(duration * 0.45, attackSec));
    env.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);
    src.connect(filter);
    filter.connect(env);
    env.connect(dest);
    src.start(startTime, offset, duration + 0.02);
  }

  private noiseSweep(
    startTime: number,
    duration: number,
    type: BiquadFilterType,
    fStart: number,
    fEnd: number,
    Q: number,
    gainPeak: number,
    dest: AudioNode,
    kind: NoiseKind = 'pink',
    attackSec = 0.006
  ): void {
    const buf = this.getNoiseBuffer(kind);
    if (!this.ctx || !buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const maxOffset = Math.max(0, buf.duration - duration - 0.05);
    const offset = maxOffset > 0 ? Math.random() * maxOffset : 0;

    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(Math.max(60, Math.min(12000, fStart)), startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(60, Math.min(12000, fEnd)), startTime + duration);
    filter.Q.value = Q;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(gainPeak, startTime + Math.min(duration * 0.4, attackSec));
    env.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);
    src.connect(filter);
    filter.connect(env);
    env.connect(dest);
    src.start(startTime, offset, duration + 0.02);
  }

  private smoothGlide(
    startTime: number,
    duration: number,
    fStart: number,
    fEnd: number,
    Q: number,
    gainPeak: number,
    dest: AudioNode,
    kind: NoiseKind = 'pink',
    envelope: 'bell' | 'glide' = 'glide'
  ): void {
    const buf = this.getNoiseBuffer(kind);
    if (!this.ctx || !buf || duration < 0.012) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const maxOffset = Math.max(0, buf.duration - duration - 0.05);
    const offset = maxOffset > 0 ? Math.random() * maxOffset : 0;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(Math.max(80, Math.min(8500, fStart)), startTime);
    if (fEnd !== fStart) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(80, Math.min(8500, fEnd)), startTime + duration);
    }
    filter.Q.value = Math.max(0.6, Q);

    const env = this.ctx.createGain();
    const curve = envelope === 'bell' ? this.bellCurve : this.glideCurve;
    if (curve && typeof env.gain.setValueCurveAtTime === 'function') {
      const scaled = new Float32Array(curve.length);
      for (let i = 0; i < curve.length; i++) scaled[i] = curve[i] * gainPeak;
      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.setValueCurveAtTime(scaled, startTime, duration);
    } else {
      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(gainPeak, startTime + duration * 0.35);
      env.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);
    }
    src.connect(filter);
    filter.connect(env);
    env.connect(dest);
    src.start(startTime, offset, duration + 0.02);
  }

  // Impulse-excited inharmonic steel/aluminum modal bank (models REAL gunmetal latches & receivers — NOT boots or sine bells!)
  private metalTransient(
    t: number,
    dest: AudioNode,
    modes: Array<{ f: number; q: number; g: number; d: number }>,
    gain: number
  ): void {
    const buf = this.getNoiseBuffer('white');
    if (!this.ctx || !buf) return;
    // Ultra-short 3.5 ms mechanical exciter burst shared across parallel resonant gunmetal modes
    const exc = this.ctx.createBufferSource();
    exc.buffer = buf;
    const maxOff = Math.max(0, buf.duration - 0.06);
    const off = maxOff > 0 ? Math.random() * maxOff : 0;
    const excEnv = this.ctx.createGain();
    excEnv.gain.setValueAtTime(0.0001, t);
    excEnv.gain.linearRampToValueAtTime(1.0, t + 0.0008);
    excEnv.gain.exponentialRampToValueAtTime(0.001, t + 0.0055);
    exc.connect(excEnv);

    for (let i = 0; i < modes.length; i++) {
      const m = modes[i];
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(Math.max(180, Math.min(10000, m.f)), t);
      bp.Q.value = m.q;
      const mg = this.ctx.createGain();
      mg.gain.setValueAtTime(0.0001, t);
      mg.gain.linearRampToValueAtTime(m.g * gain, t + 0.0012);
      mg.gain.exponentialRampToValueAtTime(0.0008, t + m.d);
      excEnv.connect(bp);
      bp.connect(mg);
      mg.connect(dest);
    }
    exc.start(t, off, 0.07);
  }

  // Crisp metallic latch / catch click (zero bass boot stomp!)
  private gunLatch(t: number, dest: AudioNode, baseScale: number, gain: number, heavy = false): void {
    const s = baseScale;
    this.metalTransient(
      t,
      dest,
      [
        { f: 540 * s, q: 6.5, g: heavy ? 1.05 : 0.72, d: heavy ? 0.042 : 0.028 },
        { f: 1480 * s, q: 9.0, g: 0.95, d: heavy ? 0.036 : 0.024 },
        { f: 2760 * s, q: 11.0, g: 1.05, d: 0.028 },
        { f: 4280 * s, q: 10.0, g: 0.78, d: 0.022 },
        { f: 6150 * s, q: 8.5, g: 0.42, d: 0.016 },
      ],
      gain
    );
  }

  // Hollow aluminum / steel receiver clack (signature metallic gun-body lock!)
  private gunReceiverClack(t: number, dest: AudioNode, baseScale: number, gain: number): void {
    const s = baseScale;
    this.metalTransient(
      t,
      dest,
      [
        { f: 390 * s, q: 5.5, g: 1.25, d: 0.052 },
        { f: 880 * s, q: 7.5, g: 1.10, d: 0.042 },
        { f: 1920 * s, q: 9.5, g: 1.15, d: 0.038 },
        { f: 3340 * s, q: 11.0, g: 0.98, d: 0.032 },
        { f: 5120 * s, q: 9.0, g: 0.62, d: 0.024 },
        { f: 7200 * s, q: 7.0, g: 0.34, d: 0.016 },
      ],
      gain
    );
  }

  // High-frequency oiled machined-steel rail glide + subtle coil-spring serrations ("zzt-shhk")
  private steelRailSlide(
    t: number,
    dest: AudioNode,
    dur: number,
    dir: 'back' | 'fwd',
    pitchScale: number,
    gain: number,
    withSpring = true
  ): void {
    const s = pitchScale;
    const f0 = (dir === 'back' ? 3200 : 1950) * s;
    const f1 = (dir === 'back' ? 1850 : 3550) * s;
    // Silky metallic rail sheen (lives firmly in 1.8–4.8 kHz gunmetal zone — NEVER muddy like footsteps!)
    this.smoothGlide(t, dur, f0, f1, 2.6, gain * 0.95, dest, 'white', 'glide');
    // Subtle anodized aluminum/steel friction track
    this.smoothGlide(t + 0.004, dur * 0.92, f0 * 0.56, f1 * 0.56, 3.2, gain * 0.72, dest, 'pink', 'glide');
    // Micro coil-spring / guide-rod ticks along stroke (authentic firearm slide feel!)
    if (withSpring) {
      const teeth = Math.max(2, Math.min(5, Math.floor(dur / 0.024)));
      for (let i = 0; i < teeth; i++) {
        const dt = t + (i + 0.4) * (dur / teeth);
        const f = (2600 + (dir === 'fwd' ? i * 320 : (teeth - i) * 240)) * s;
        this.metalTransient(
          dt,
          dest,
          [
            { f, q: 12, g: 0.42, d: 0.014 },
            { f: f * 1.65, q: 10, g: 0.25, d: 0.010 },
          ],
          gain * 0.45
        );
      }
    }
  }

  // Double-beat mag release button + detent clearance ("tik-chk!")
  private magRelease(t: number, dest: AudioNode, scale: number, gain: number): void {
    this.gunLatch(t, dest, scale * 1.18, gain * 0.78, false);
    this.gunLatch(t + 0.022, dest, scale * 0.92, gain * 1.05, false);
  }

  // Crisp hollow magazine-well slide (polymer/steel scraping inside aluminum/steel lower!)
  private magSlide(
    t: number,
    dest: AudioNode,
    dur: number,
    dir: 'out' | 'in',
    scale: number,
    gain: number
  ): void {
    const s = scale;
    const f0 = (dir === 'out' ? 2900 : 1450) * s;
    const f1 = (dir === 'out' ? 1400 : 3250) * s;
    // Primary metallic/polymer guide scrape
    this.smoothGlide(t, dur, f0, f1, 2.3, gain * 0.92, dest, 'white', dir === 'out' ? 'glide' : 'bell');
    // Hollow magwell wall resonance (higher & tighter than any boot stomp: 620–980 Hz!)
    this.smoothGlide(t + 0.005, dur * 0.94, (dir === 'out' ? 920 : 620) * s, (dir === 'out' ? 600 : 980) * s, 3.6, gain * 0.72, dest, 'pink', 'bell');
    // High-band rib / feed-lip brush
    this.smoothGlide(t + dur * 0.12, dur * 0.7, f0 * 1.55, f1 * 1.55, 3.0, gain * 0.42, dest, 'white', 'bell');
  }

  // Signature firearm magazine seat & lock ("CHK-CLACK!")
  private magSeatLock(t: number, dest: AudioNode, scale: number, gain: number): void {
    // 1. Feed lips hit bottom of bolt carrier (sharp dry polymer/steel knock)
    this.gunLatch(t, dest, scale * 0.85, gain * 0.82, true);
    // 2. Magazine catch snaps fiercely across steel notch 24 ms later!
    this.gunReceiverClack(t + 0.024, dest, scale * 1.04, gain * 1.18);
    // 3. Tiny spring-catch settle tick
    this.gunLatch(t + 0.048, dest, scale * 1.38, gain * 0.34, false);
  }

  private clothShift(t: number, dest: AudioNode, dur: number, gain: number, bright = false): void {
    // Whisper-light tactical rig brush (kept airy & subtle so it never sounds like feet!)
    this.smoothGlide(
      t,
      dur,
      bright ? 2100 : 1550,
      bright ? 3400 : 2400,
      1.2,
      gain * 0.75,
      dest,
      'pink',
      'bell'
    );
  }

  private rackShotgunPump(t: number, dest: AudioNode, scale = 1): void {
    // Stroke 1: unlock action bar + twin steel rails BACK ("CHK-shhhk-CLNK!")
    this.gunLatch(t, dest, 0.92, 0.88 * scale, true);
    this.steelRailSlide(t + 0.016, dest, 0.125, 'back', 0.82, 1.05 * scale, true);
    this.gunReceiverClack(t + 0.122, dest, 0.80, 0.92 * scale);

    // Stroke 2: twin steel rails FORWARD + heavy chamber lock-up ("shhhk-CHAK!")
    const tFwd = t + 0.215;
    this.steelRailSlide(tFwd, dest, 0.115, 'fwd', 0.88, 1.05 * scale, true);
    this.gunReceiverClack(tFwd + 0.105, dest, 0.94, 1.22 * scale);
    this.gunLatch(tFwd + 0.128, dest, 1.18, 0.48 * scale, false);
  }

  private cycleSniperBolt(t: number, dest: AudioNode, holdGapSec: number, scale = 1): void {
    // 1. Lift machined bolt handle ("CLNK-tik")
    this.gunReceiverClack(t, dest, 1.05, 0.88 * scale);
    // 2. Pull steel bolt rearward along receiver raceways
    this.steelRailSlide(t + 0.052, dest, 0.125, 'back', 0.94, 0.96 * scale, true);
    this.gunLatch(t + 0.165, dest, 0.88, 0.76 * scale, false);

    // 3. Push steel bolt forward (strip brass round off feed lips)
    const tFwd = t + 0.195 + holdGapSec;
    this.steelRailSlide(tFwd, dest, 0.125, 'fwd', 0.98, 0.98 * scale, true);
    this.gunLatch(tFwd + 0.056, dest, 1.48, 0.40 * scale, false); // brass cartridge kiss
    // 4. Rotate bolt handle down & lock steel lugs tight ("CLNK-CHAK!")
    this.gunReceiverClack(tFwd + 0.118, dest, 0.92, 1.18 * scale);
    this.gunLatch(tFwd + 0.142, dest, 1.12, 0.42 * scale, false);
  }

  playHitConfirm(headshot: boolean, kill: boolean): void {
    if (!this.ctx) return;
    const dest = this.getDest(0, 0.92);
    if (!dest) return;
    const t = this.ctx.currentTime;
    if (headshot) {
      if (!this.playBuffer('sfx_headshot', t, dest, { gain: 0.86, rate: 1.15 })) {
        this.tone(1680, 2150, 0.10, 'triangle', 0.85, dest, t);
        this.tone(2420, 2060, 0.12, 'sine', 0.52, dest, t + 0.01);
        if (this.whiteBuffer) {
          this.noiseBurst(t, 0.05, 'bandpass', 3200, 1.5, 0.72, dest, 'white');
        }
      }
    } else {
      if (!this.playBuffer('sfx_hit', t, dest, { gain: 0.92, rate: 1.05 })) {
        this.tone(980, 520, 0.055, 'triangle', 0.76, dest, t);
        if (this.whiteBuffer) {
          this.noiseBurst(t, 0.036, 'highpass', 2600, 0.8, 0.62, dest, 'white');
        }
      }
    }
    if (kill) {
      if (!this.playBuffer('sfx_kill', t + 0.03, dest, { gain: 0.74, rate: 1.0 })) {
        this.tone(640, 960, 0.10, 'triangle', 0.72, dest, t + 0.03);
        this.tone(960, 1280, 0.18, 'sine', 0.68, dest, t + 0.09);
      }
    }
  }

  playDamage(opts?: { headshot?: boolean; fatal?: boolean; pan?: number; damage?: number }): void {
    if (!this.ctx) return;
    const dmg = opts?.damage ?? 25;
    const hs = Boolean(opts?.headshot);
    const fatal = Boolean(opts?.fatal);
    const pan = opts?.pan ?? 0;
    const weight = Math.max(0.75, Math.min(1.15, 0.72 + dmg / 140));
    const dest = this.getDest(pan, Math.min(1, 0.94 * weight));
    if (!dest) return;
    const t = this.ctx.currentTime;

    const playedBody = this.playBuffer('sfx_damage', t, dest, {
      gain: fatal ? 1.0 : 0.88,
      rate: hs ? 1.08 : 0.96 + Math.random() * 0.08,
      maxDur: 0.42,
      fadeOutSec: 0.08,
    });
    if (!playedBody) {
      // Deep body impact thump fallback
      this.tone(185, 48, 0.13, 'triangle', 0.88, dest, t);
      if (this.whiteBuffer) {
        this.noiseBurst(t, 0.085, 'bandpass', 1150, 1.0, 0.95, dest, 'pink');
        this.noiseBurst(t, 0.042, 'highpass', 2350, 0.7, 0.58, dest, 'white');
      }
    }

    // Distinct metallic helmet "dink!" crack when hit in the head
    if (hs) {
      if (!this.playBuffer('sfx_headshot', t, dest, { gain: 0.72, rate: 0.92 })) {
        this.tone(1520, 620, 0.11, 'triangle', 0.62, dest, t);
        this.tone(1980, 1650, 0.13, 'sine', 0.42, dest, t + 0.01);
        if (this.whiteBuffer) {
          this.noiseBurst(t, 0.055, 'bandpass', 3100, 1.6, 0.65, dest, 'white');
        }
      }
    }

    // Heavy low punch on fatal hit or big sniper chunk (>= 65 dmg)
    if (fatal || dmg >= 65) {
      this.tone(115, 32, 0.24, 'sawtooth', 0.48, dest, t);
    }
  }

  playReload(
    weapon: WeaponId = 'carbine',
    opts?: {
      empty?: boolean;
      reloadSec?: number;
      source?: SpatialCue;
    }
  ): void {
    if (!this.ctx || !this.whiteBuffer) return;
    const source = opts?.source;
    const distance = source?.distance ?? 0;
    const isSelf = !source;
    if (!isSelf && distance > 14) return;

    const empty = opts?.empty ?? false;
    const occluded = source?.occluded ?? false;
    const pan = source?.pan ?? 0.05;
    const distGain = isSelf
      ? 0.36
      : Math.max(0.10, 1 / (1 + distance * 0.11)) * (occluded ? 0.44 : 0.54);
    const lowpassHz = occluded ? 1450 : source?.cutoff;

    if (isSelf) {
      this.stopReload();
      this.stopShotAction();
    }

    const t0 = this.ctx.currentTime;
    const total = Math.max(0.6, opts?.reloadSec ?? WEAPONS[weapon].reloadSec);
    // Normalize every cue to exact fraction of weapon reloadSec so audio always finishes right on time!
    const at = (pct: number) => t0 + total * pct;
    const sc = isSelf ? 1.0 : 0.85;

    // Prefer real CC0 studio-recorded mechanical reload clips (crisp, zero synthetic artifacts!)
    const realGain = isSelf ? 0.78 : Math.max(0.12, 1 / (1 + distance * 0.11)) * (occluded ? 0.45 : 0.58);
    const hasRealSet =
      (weapon === 'carbine' && this.sampleBuffers.has('rel_carbine_mag_out') && this.sampleBuffers.has('rel_carbine_mag_in')) ||
      (weapon === 'smg' && this.sampleBuffers.has('rel_smg_mag_out') && this.sampleBuffers.has('rel_smg_mag_in')) ||
      (weapon === 'shotgun' && this.sampleBuffers.has('rel_shotgun_shells') && this.sampleBuffers.has('rel_shotgun_pump')) ||
      (weapon === 'sniper' &&
        this.sampleBuffers.has('rel_sniper_mag_out') &&
        this.sampleBuffers.has('rel_sniper_mag_in') &&
        this.sampleBuffers.has('rel_sniper_bolt_cycle')) ||
      (weapon === 'pistol' && this.sampleBuffers.has('rel_pistol_mag_out') && this.sampleBuffers.has('rel_pistol_mag_in'));

    if (hasRealSet) {
      const realDest = this.getDest(pan, realGain, lowpassHz);
      if (!realDest) return;
      if (isSelf) this.activeReloadBus = realDest;
      if (weapon === 'carbine') {
        this.playBuffer('rel_carbine_mag_out', at(0.12), realDest, { gain: 0.86 * sc });
        this.playBuffer('rel_carbine_mag_in', at(0.49), realDest, { gain: 0.94 * sc });
        if (empty) this.playBuffer('rel_carbine_bolt_drop', at(0.84), realDest, { gain: 0.96 * sc });
      } else if (weapon === 'smg') {
        this.playBuffer('rel_smg_mag_out', at(0.12), realDest, { gain: 0.84 * sc });
        this.playBuffer('rel_smg_mag_in', at(0.48), realDest, { gain: 0.92 * sc });
        if (empty) this.playBuffer('rel_smg_bolt_lock', at(0.74), realDest, { gain: 0.92 * sc });
      } else if (weapon === 'shotgun') {
        this.playBuffer('rel_shotgun_shells', at(0.05), realDest, { gain: 0.56 * sc, rate: 1.65, maxDur: total * 0.66, fadeOutSec: 0.06 });
        this.playBuffer('rel_shotgun_pump', at(0.73), realDest, { gain: 0.94 * sc, maxDur: total * 0.27, fadeOutSec: 0.04 });
      } else if (weapon === 'sniper') {
        this.playBuffer('rel_sniper_mag_out', at(0.24), realDest, { gain: 0.88 * sc });
        this.playBuffer('rel_sniper_mag_in', at(0.46), realDest, { gain: 0.92 * sc });
        this.playBuffer('rel_sniper_bolt_cycle', at(0.60), realDest, { gain: 0.96 * sc, offsetSec: 0.094, maxDur: total * 0.38, fadeOutSec: 0.05 });
      } else {
        this.playBuffer('rel_pistol_mag_out', at(0.11), realDest, { gain: 0.84 * sc });
        this.playBuffer('rel_pistol_mag_in', at(0.43), realDest, { gain: 0.92 * sc });
        if (empty) this.playBuffer('rel_pistol_slide_drop', at(0.74), realDest, { gain: 0.96 * sc });
      }
      return;
    }

    const dest = this.getDest(pan, distGain, lowpassHz, true);
    if (!dest) return;
    if (isSelf) {
      this.activeReloadBus = dest;
    }

    // Procedural fallback before samples finish decoding
    if (weapon === 'carbine') {
      // Harbor Carbine — crisp aluminum AR/SCAR rifle ("tik-chk ... shhk ... shhk-CLACK ... CHK-zzt-CLACK!")
      this.clothShift(at(0.02), dest, total * 0.08, 0.18 * sc);
      this.magRelease(at(0.125), dest, 1.02, 0.86 * sc);
      this.magSlide(at(0.16), dest, total * 0.11, 'out', 1.0, 0.78 * sc);
      this.gunLatch(at(0.268), dest, 0.86, 0.34 * sc, false);
      // Clean tactical breath while grabbing fresh magazine (light pouch brush, NOT loud floor noise!)
      this.clothShift(at(0.35), dest, total * 0.12, 0.22 * sc, true);
      // Guide curved PMAG into aluminum magwell & SNAP steel catch home
      this.magSlide(at(0.505), dest, total * 0.105, 'in', 1.02, 0.88 * sc);
      this.magSeatLock(at(0.618), dest, 1.0, 1.08 * sc);

      if (empty) {
        // Charging handle latch -> buffer-spring rail pull -> fierce bolt carrier slam into battery!
        this.gunLatch(at(0.755), dest, 1.12, 0.68 * sc, false);
        this.steelRailSlide(at(0.772), dest, total * 0.068, 'back', 1.02, 0.96 * sc, true);
        this.gunLatch(at(0.840), dest, 0.94, 0.56 * sc, false);
        this.steelRailSlide(at(0.852), dest, total * 0.045, 'fwd', 1.08, 1.02 * sc, false);
        this.gunReceiverClack(at(0.896), dest, 1.06, 1.24 * sc);
        this.gunLatch(at(0.916), dest, 1.32, 0.44 * sc, false);
      } else {
        // Tactical reload: crisp polymer PMAG baseplate tap checking seat!
        this.gunLatch(at(0.76), dest, 0.88, 0.62 * sc, true);
        this.gunLatch(at(0.782), dest, 1.24, 0.30 * sc, false);
      }
    } else if (weapon === 'smg') {
      // Skiff SMG — snappy high-pitched polymer stick-mag & razor-fast HK bolt slap!
      this.clothShift(at(0.02), dest, total * 0.07, 0.16 * sc, true);
      this.magRelease(at(0.105), dest, 1.22, 0.84 * sc);
      this.magSlide(at(0.135), dest, total * 0.105, 'out', 1.22, 0.76 * sc);
      this.clothShift(at(0.32), dest, total * 0.11, 0.20 * sc, true);
      this.magSlide(at(0.49), dest, total * 0.105, 'in', 1.24, 0.84 * sc);
      this.magSeatLock(at(0.602), dest, 1.22, 1.04 * sc);

      if (empty) {
        // Iconic crisp HK charging-handle slap release ("zzt-CHAK!")
        this.steelRailSlide(at(0.745), dest, total * 0.062, 'back', 1.24, 0.88 * sc, true);
        this.gunReceiverClack(at(0.828), dest, 1.26, 1.18 * sc);
        this.gunLatch(at(0.848), dest, 1.52, 0.42 * sc, false);
      } else {
        this.gunLatch(at(0.76), dest, 1.18, 0.48 * sc, false);
      }
    } else if (weapon === 'shotgun') {
      // Breach Pump — 4 crisp 12ga brass-hull tube clicks ("zzp-CHIK!") + twin-bar steel pump rack!
      this.clothShift(at(0.02), dest, total * 0.08, 0.20 * sc);
      const shells = 4;
      const startPct = 0.12;
      const stepPct = 0.145;
      for (let i = 0; i < shells; i++) {
        const st = at(startPct + i * stepPct);
        const springLift = 0.94 + i * 0.08;
        // Brass rim ticks loading gate -> hull zip -> unmistakable steel shell-stop snap!
        this.gunLatch(st, dest, 1.28 * springLift, 0.36 * sc, false);
        this.smoothGlide(st + 0.012, 0.072, 1750 * springLift, 3250 * springLift, 2.5, 0.68 * sc, dest, 'white', 'bell');
        this.gunReceiverClack(st + 0.078, dest, 1.02 * springLift, 0.82 * sc);
      }
      this.rackShotgunPump(at(0.74), dest, 1.02 * sc);
    } else if (weapon === 'sniper') {
      // Tidebolt SR — heavy precision machined-steel bolt & box mag!
      this.clothShift(at(0.02), dest, total * 0.06, 0.18 * sc);
      // Unlock bolt & glide smoothly rearward
      this.gunReceiverClack(at(0.082), dest, 1.0, 0.90 * sc);
      this.steelRailSlide(at(0.105), dest, total * 0.068, 'back', 0.94, 0.96 * sc, true);
      // Heavy steel 5-rd box mag release + metallic draw out
      this.magRelease(at(0.262), dest, 0.86, 0.90 * sc);
      this.magSlide(at(0.295), dest, total * 0.10, 'out', 0.84, 0.84 * sc);
      this.gunLatch(at(0.392), dest, 0.78, 0.38 * sc, false);
      this.clothShift(at(0.435), dest, total * 0.10, 0.22 * sc, true);
      // Heavy steel box mag glide IN + fierce lock ("CHK-CLACK!")
      this.magSlide(at(0.555), dest, total * 0.095, 'in', 0.86, 0.92 * sc);
      this.magSeatLock(at(0.652), dest, 0.86, 1.14 * sc);
      // Precision bolt push forward & rotate steel locking lugs down!
      this.steelRailSlide(at(0.752), dest, total * 0.072, 'fwd', 0.96, 1.0 * sc, true);
      this.gunLatch(at(0.798), dest, 1.44, 0.40 * sc, false);
      this.gunReceiverClack(at(0.846), dest, 0.92, 1.24 * sc);
      this.gunLatch(at(0.870), dest, 1.12, 0.42 * sc, false);
    } else {
      // Signal Pistol — sharp compact 9mm steel mag & crisp slide drop!
      this.clothShift(at(0.02), dest, total * 0.06, 0.14 * sc, true);
      this.magRelease(at(0.11), dest, 1.38, 0.82 * sc);
      this.magSlide(at(0.14), dest, total * 0.105, 'out', 1.36, 0.72 * sc);
      this.clothShift(at(0.30), dest, total * 0.10, 0.18 * sc, true);
      this.magSlide(at(0.44), dest, total * 0.105, 'in', 1.38, 0.80 * sc);
      this.magSeatLock(at(0.548), dest, 1.36, 1.06 * sc);

      if (empty) {
        // Sleek steel slide-release drop ("SHKK-CHAK!")
        this.steelRailSlide(at(0.695), dest, total * 0.064, 'fwd', 1.34, 0.92 * sc, false);
        this.gunReceiverClack(at(0.768), dest, 1.38, 1.20 * sc);
        this.gunLatch(at(0.788), dest, 1.62, 0.42 * sc, false);
      } else {
        this.gunLatch(at(0.75), dest, 1.28, 0.46 * sc, false);
      }
    }
  }

  playSwap(): void {
    if (!this.ctx || !this.whiteBuffer) return;
    this.stopReload();
    this.stopShotAction();
    const dest = this.getDest(0.05, 0.72, 9500, true);
    if (!dest) return;
    const t = this.ctx.currentTime;
    this.clothShift(t, dest, 0.085, 0.26, true);
    if (!this.playBuffer('sfx_swap', t + 0.03, dest, { gain: 0.78, rate: 1.0 })) {
      this.gunLatch(t + 0.058, dest, 1.06, 0.68, false);
    }
  }

  playCountdown(go = false): void {
    if (!this.ctx) return;
    const dest = this.getDest(0, 0.62);
    if (!dest) return;
    const t = this.ctx.currentTime;
    if (go) {
      if (!this.playBuffer('sfx_cd_go', t, dest, { gain: 0.86 })) {
        this.tone(880, 1046, 0.24, 'triangle', 0.45, dest, t);
      }
    } else {
      if (!this.playBuffer('sfx_cd_tick', t, dest, { gain: 0.76 })) {
        this.tone(520, 520, 0.12, 'triangle', 0.35, dest, t);
      }
    }
  }

  playMatchEnd(victory: boolean): void {
    if (!this.ctx) return;
    this.stopReload();
    this.stopShotAction();
    const dest = this.getDest(0, 0.68);
    if (!dest) return;
    const t = this.ctx.currentTime;
    if (!this.playBuffer(victory ? 'sfx_victory' : 'sfx_defeat', t, dest, { gain: 0.90 })) {
      const notes = victory ? [523, 659, 784, 1046] : [392, 349, 311, 261];
      notes.forEach((f, idx) => {
        this.tone(f, f, 0.22, 'triangle', 0.30, dest, t + idx * 0.11);
      });
    }
  }

  private tone(
    fStart: number,
    fEnd: number,
    dur: number,
    type: OscillatorType,
    gainPeak: number,
    dest: AudioNode,
    t: number
  ): void {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(fStart, t);
    if (fEnd !== fStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, fEnd), t + dur);
    }
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gainPeak, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }
}
