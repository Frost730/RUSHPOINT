import * as THREE from 'three';
import {
  getPlayerAccentColor,
  getPlayerSuitColor,
  INPUT_ADS,
  INPUT_CROUCH,
  INPUT_FIRE,
  INPUT_SPRINT,
  PF_ADS,
  PF_ALIVE,
  PF_CROUCH,
  PF_DISCONNECTED,
  PF_FIRING,
  PF_GROUNDED,
  PF_PROTECTED,
  PF_RELOADING,
  PF_SPRINT,
  PROTOCOL_VERSION,
  RESPAWN_DELAY_SEC,
  SERVER_DT,
  SERVER_TICK_RATE,
  SNAPSHOT_RATE,
  uqAng,
  uqPos,
} from '../shared/constants.js';
import { MAPS } from '../shared/maps/index.js';
import {
  getCompiledMap,
  getEyeHeight,
  getGroundSurface,
  getSupportHeight,
  hasLineOfSight,
  raycastWorld,
  stepPlayerMovement,
  type CompiledMap,
  type MoveState,
} from '../shared/physics.js';
import type {
  ClientMessage,
  GameMode,
  LobbyPlayerInfo,
  MapId,
  MatchPhase,
  PlayerSnapshotTuple,
  RoomStatePayload,
  ShotEventPayload,
  TeamId,
  TeamSize,
  WeaponId,
} from '../shared/types.js';
import { INDEX_TO_WEAPON, WEAPONS } from '../shared/weapons.js';
import { SoundEngine, materialToSurface } from './audio.js';
import { spatialCue } from './mapAudio.js';
import { ImpactEffects } from './impactEffects.js';
import { InputController, type SampledInput } from './controls.js';
import type { NetworkClient } from './network.js';
import type { TrainingRange } from './trainingRange.js';
import { RemotePlayerModel } from './playerModel.js';
import { PlayerAssets } from './modelAssets.js';
import { effectiveLimit, FramePacing, type PowerMode } from './framePacing.js';
import type { QualityPreset, UserSettings } from './settings.js';
import { Viewmodel } from './viewmodel.js';
import { TRACER_LENGTH, TracerBoltFX } from './tracer.js';
import { buildWorld, type BuiltWorld } from './world.js';

interface RemoteInterpSample {
  time: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  hp: number;
  flags: number;
  weaponId: WeaponId;
  ammo: number;
  maxAmmo: number;
  respawnSec: number;
  kills: number;
  deaths: number;
  ping: number;
}

interface RemoteActor {
  id: number;
  name: string;
  team: TeamId;
  colorHex: string;
  model: RemotePlayerModel;
  samples: RemoteInterpSample[];
  stepAccum: number;
  lastX: number;
  lastZ: number;
  smoothSpeed: number;
  wasReloading: boolean;
}

interface PendingMove {
  seq: number;
  mx: number;
  mz: number;
  yaw: number;
  jumpPressed: boolean;
  sprint: boolean;
  crouch: boolean;
  ads: boolean;
  fire: boolean;
  reloading: boolean;
  speedMult: number;
}

const MAX_TRACERS = 48;

interface CasingFX {
  mesh: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshStandardMaterial>;
  vel: THREE.Vector3;
  life: number;
}

export interface HudFrameData {
  dt: number;
  alive: boolean;
  hp: number;
  ammo: number;
  maxAmmo: number;
  weaponId: WeaponId;
  primaryId: WeaponId;
  nextPrimaryId: WeaponId | null;
  reloading: boolean;
  reloadPct: number;
  respawnSec: number;
  spawnProtected: boolean;
  ads: boolean;
  adsBlend: number;
  scoped: boolean;
  fps: number;
  ping: number;
  scores: [number, number];
  timeLeftSec: number;
  suddenDeathLeftSec: number;
  phase: MatchPhase;
  pointerLocked: boolean;
  mode: GameMode;
  selfKills: number;
}

// Run the next chunk of startup work after a paint opportunity, not inside
// the animation callback that precedes that paint.
function afterPaint(): Promise<void> {
  return new Promise(resolve => requestAnimationFrame(() => window.setTimeout(resolve, 0)));
}

function createContext(canvas: HTMLCanvasElement): WebGL2RenderingContext {
  const gl = canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance' });
  if (!gl) throw new Error('WEBGL2_UNSUPPORTED');
  return gl;
}

export class GameEngine {
  readonly ready: Promise<void>;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(82, 16 / 9, 0.08, 360);
  readonly audio = new SoundEngine();
  private network: NetworkClient;
  readonly input: InputController;
  private getSettings: () => UserSettings;
  private onHudFrame: (data: HudFrameData) => void;

  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private currentWorld: BuiltWorld | null = null;
  private currentMapId: MapId = 'net-yard';
  private training: TrainingRange | null = null;
  private currentTeamSize: TeamSize = 1;
  private gameMode: GameMode = 'tdm';
  private compiledMap: CompiledMap;
  private readonly playerAssets = new PlayerAssets();
  private viewmodel: Viewmodel;

  private selfId = 0;
  private selfTeam: TeamId = 0;
  private selfMove: MoveState = {
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, grounded: true, crouching: false, sprinting: false,
  };
  private prevSelfX = 0;
  private prevSelfY = 0;
  private prevSelfZ = 0;
  private predErrX = 0;
  private predErrY = 0;
  private predErrZ = 0;
  private selfCoyoteTimer = 0;
  private selfJumpBufferTimer = 0;
  private selfFireSprintTimer = 0;
  private sprintFov = 0;
  private renderedScope = false;
  private selfPredictReloadTimer = 0;
  private smoothEyeHeight = 1.58;
  private lastCamFootY = 0;
  private selfHp = 100;
  private selfAlive = true;
  private awaitingSpawnFrame = false;
  private selfAmmo = 30;
  private selfMaxAmmo = 30;
  private selfWeapon: WeaponId = 'carbine';
  private selfPrimary: WeaponId = 'carbine';
  private selfNextPrimary: WeaponId | null = null;
  private selfReloading = false;
  private selfReloadPct = 0;
  private selfRespawnSec = 0;
  private selfProtected = false;
  private selfStepAccum = 0;
  private wasSelfGrounded = true;
  private lastAirVy = 0;
  private wasSelfReloading = false;
  private lastSelfReloadPct = 0;
  private prevSelfWeapon: WeaponId = 'carbine';
  readonly liveStats = new Map<number, { kills: number; deaths: number; ping: number; primary: WeaponId }>();
  private lastJumpEdgeSent = 0;
  private lastReloadEdgeSent = 0;
  private lastFireEdgeSent = 0;
  private inputSeq = 0;
  private inputAccum = 0;
  private pendingMoves: PendingMove[] = [];
  private snapshotClock: Array<{ time: number; tick: number }> = [];
  private serverTimeOffsetMs: number | null = null;
  private lastSnapArrivalMs = 0;
  private snapJitterMs = 0;
  private lastSeenServerTick = 0;
  private lastMatchId = -1;
  private inMatchMode = false;
  private phase: MatchPhase = 'lobby';
  private scores: [number, number] = [0, 0];
  private timeLeftSec = 360;
  private suddenDeathLeftSec = 60;
  private cameraShake = 0;
  private previewAngle = 0;
  private worldTime = 0;

  private actors = new Map<number, RemoteActor>();
  private playerRoster = new Map<number, LobbyPlayerInfo>();
  private tracerBolts: TracerBoltFX[] = [];
  private readonly idleTracers: TracerBoltFX[] = [];
  private shotEffectsReady = false;
  private readonly impacts = new ImpactEffects();
  private readonly casings: CasingFX[] = [];
  private readonly idleCasings: CasingFX[] = [];
  private fxGeos: THREE.BufferGeometry[] = [];
  private fxMats: THREE.Material[] = [];
  private boltCoreGeo!: THREE.CylinderGeometry;
  private boltGlowGeo!: THREE.CylinderGeometry;
  private boltCoreMat!: THREE.MeshBasicMaterial;
  private boltGlowMat!: THREE.MeshBasicMaterial;
  private brassGeo!: THREE.CylinderGeometry;
  private brassMat!: THREE.MeshStandardMaterial;
  private shellHullMat!: THREE.MeshStandardMaterial;
  private quality: QualityPreset = 'medium';

  private rafId = 0;
  private lastFrameMs = 0;
  private readonly pacing = new FramePacing();
  private powerMode: PowerMode = 'normal';
  private disposed = false;
  private contextLost = false;
  private canvasEl: HTMLCanvasElement;
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpMuzzlePos = new THREE.Vector3();
  private readonly tmpEndPos = new THREE.Vector3();
  private readonly tmpDiff = new THREE.Vector3();

  private mapThumbCache = new Map<MapId, string>();

  static async prepareAndroidRenderer(canvas: HTMLCanvasElement): Promise<THREE.WebGLRenderer> {
    // Context creation, WebGL capability queries and model construction can
    // each block a cold WebView. Let the splash paint between them.
    await afterPaint();
    const context = createContext(canvas);
    await afterPaint();
    const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true });
    await afterPaint();
    return renderer;
  }

  constructor(opts: {
    preparedRenderer?: THREE.WebGLRenderer;
    canvas: HTMLCanvasElement;
    network: NetworkClient;
    getSettings: () => UserSettings;
    onHudFrame: (data: HudFrameData) => void;
    onScoreToggle: (show: boolean) => void;
    onMenuToggle: () => void;
    onPointerLockChange: (locked: boolean) => void;
  }) {
    this.network = opts.network;
    this.getSettings = opts.getSettings;
    this.onHudFrame = opts.onHudFrame;
    this.canvasEl = opts.canvas;

    opts.canvas.addEventListener('webglcontextlost', this.handleContextLost);
    opts.canvas.addEventListener('webglcontextrestored', this.handleContextRestored);

    this.renderer = opts.preparedRenderer ?? new THREE.WebGLRenderer({
      canvas: opts.canvas, context: createContext(opts.canvas), antialias: true,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;

    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    // Lighting rig
    this.hemiLight = new THREE.HemisphereLight('#8ED0F5', '#7C6D55', 0.72);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#FFF5DD', 1.75);
    this.sunLight.position.set(30, 46, 28);
    this.sunLight.shadow.mapSize.set(1024, 1024);
    // Only static world geometry casts. Characters use projected contact shadows.
    this.renderer.shadowMap.autoUpdate = false;
    this.scene.add(this.sunLight);

    const settings = this.getSettings();
    this.quality = settings.quality;
    this.audio.setVolume(settings.volume);

    this.viewmodel = new Viewmodel(settings.quality !== 'low', this.playerAssets.weapons.mats);
    this.viewmodel.root.visible = false;
    this.camera.add(this.viewmodel.root);

    // Shared FX geometries & materials (zero per-shot allocations!)
    this.boltCoreGeo = new THREE.CylinderGeometry(0.011, 0.005, 1.35, 5);
    this.boltCoreGeo.rotateX(Math.PI / 2);
    this.boltGlowGeo = new THREE.CylinderGeometry(0.028, 0.012, TRACER_LENGTH, 6);
    this.boltGlowGeo.rotateX(Math.PI / 2);
    this.boltCoreMat = new THREE.MeshBasicMaterial({ color: '#FFFCE6' });
    this.boltGlowMat = new THREE.MeshBasicMaterial({ color: '#FF982E', transparent: true, opacity: 0.54, depthWrite: false });
    this.scene.add(this.impacts.group);
    this.brassGeo = new THREE.CylinderGeometry(0.007, 0.007, 0.032, 6);
    this.brassMat = new THREE.MeshStandardMaterial({ color: '#D9B14C', roughness: 0.35, metalness: 0.78 });
    this.shellHullMat = new THREE.MeshStandardMaterial({ color: '#C63D32', roughness: 0.55, metalness: 0.1 });
    this.fxGeos.push(this.boltCoreGeo, this.boltGlowGeo, this.brassGeo);
    this.fxMats.push(this.boltCoreMat, this.boltGlowMat, this.brassMat, this.shellHullMat);

    this.idleTracers.push(this.createTracer());
    this.compiledMap = getCompiledMap(MAPS['net-yard'], 1);

    this.input = new InputController({
      canvas: opts.canvas,
      getSettings: opts.getSettings,
      onScoreToggle: opts.onScoreToggle,
      onMenuToggle: opts.onMenuToggle,
      onPointerLockChange: opts.onPointerLockChange,
      onFirstGesture: () => this.audio.unlock(),
      canStartFire: () => this.inMatchMode && this.canAct() && !this.awaitingSpawnFrame,
      onFirePress: () => {
        // Dispatch inside the input event, even when the next frame is capped or late.
        this.sendPendingActions(this.input.sample(), performance.now());
      },
    });

    this.applyGraphicsSettings();
    this.applyAudioSettings();
    window.addEventListener('resize', this.handleResize);

    this.ready = this.start(!!opts.preparedRenderer);
  }

  private async start(staged: boolean): Promise<void> {
    if (staged) await afterPaint();
    if (this.disposed) return;
    this.loadMap('net-yard', 1);
    if (staged && this.currentWorld) {
      await afterPaint();
      if (this.disposed) return;
      await this.preparePreview(this.currentWorld.group);
      await afterPaint();
      if (this.disposed) return;
    }
    this.lastFrameMs = performance.now();
    this.loop(this.lastFrameMs);
    if (staged) await afterPaint();
  }

  private async preparePreview(world: THREE.Group): Promise<void> {
    // Start shader compilation while uploading the initial map's textures.
    // Only prepare textures used by this quality preset and this arena.
    this.renderer.compile(world, this.camera, this.scene);
    await afterPaint();
    const textures = new Set<THREE.Texture>();
    world.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      const material = node.material;
      if (material.map) textures.add(material.map);
      if (material.bumpMap) textures.add(material.bumpMap);
    });
    let sliceStart = performance.now();
    for (const texture of textures) {
      if (this.disposed || this.contextLost) return;
      this.renderer.initTexture(texture);
      if (performance.now() - sliceStart >= 6) {
        await afterPaint();
        sliceStart = performance.now();
      }
    }
  }

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
  };

  private handleContextRestored = (): void => {
    this.contextLost = false;
    this.shotEffectsReady = false;
    this.pacing.reset();
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.sunLight.shadow.needsUpdate = true;
    this.handleResize();
  };

  private handleResize = (): void => {
    const s = this.getSettings();
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const dprCap = s.quality === 'high' ? 2.0 : s.quality === 'medium' ? 1.5 : 1.0;
    const native = window.devicePixelRatio || 1;
    const base = Math.min(native, dprCap) * s.renderScale;
    const pixelRatio = this.pacing.pixelRatio(base, native);
    if (this.canvasEl.width !== Math.floor(w * pixelRatio) || this.canvasEl.height !== Math.floor(h * pixelRatio)
        || this.renderer.getPixelRatio() !== pixelRatio) {
      this.renderer.setDrawingBufferSize(w, h, pixelRatio);
    }
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  applyAudioSettings(): void {
    const s = this.getSettings();
    this.audio.setVolume(s.volume);
    this.audio.setMenuMusicEnabled(s.menuMusic);
  }

  setPowerMode(mode: PowerMode): void {
    if (this.powerMode === mode) return;
    this.powerMode = mode;
    const scale = this.pacing.scale;
    this.pacing.reset();
    this.pacing.scale = mode === 'normal' ? scale : Math.min(scale, 1);
    if (scale !== this.pacing.scale) this.handleResize();
  }

  applyGraphicsSettings(): void {
    this.pacing.reset();
    const s = this.getSettings();
    const shadowsChanged = (this.quality !== 'low') !== (s.quality !== 'low');
    this.quality = s.quality;
    const wantMapSize = s.quality === 'high' ? 2048 : 1024;
    if (this.sunLight.shadow.mapSize.x !== wantMapSize) {
      this.sunLight.shadow.mapSize.set(wantMapSize, wantMapSize);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }
    this.renderer.shadowMap.enabled = s.quality === 'high' || s.quality === 'medium';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.sunLight.castShadow = this.renderer.shadowMap.enabled;
    this.viewmodel.setPointLight(this.renderer.shadowMap.enabled);
    this.renderer.shadowMap.needsUpdate = true;
    this.sunLight.shadow.needsUpdate = true;
    this.audio.setVolume(s.volume);
    this.handleResize();
    if (shadowsChanged) {
      this.shotEffectsReady = false;
      this.loadMap(this.currentMapId, this.currentTeamSize, true);
    }
  }

  loadMap(mapId: MapId, teamSize: TeamSize, rebuild = false): void {
    // The lobby normally has the correct arena already. Match start and rematches
    // must still clear effects without disposing the world and uploading it again.
    if (!rebuild && this.currentWorld && mapId === this.currentMapId && teamSize === this.currentTeamSize) {
      this.clearTransientFX();
      return;
    }
    if (this.currentWorld) {
      this.scene.remove(this.currentWorld.group);
      this.currentWorld.dispose();
      this.currentWorld = null;
    }
    this.currentMapId = mapId;
    this.currentTeamSize = teamSize;
    this.compiledMap = this.training?.map ?? getCompiledMap(MAPS[mapId], teamSize);
    const def = this.compiledMap.def;

    // Apply sky lighting & fog
    this.scene.fog = new THREE.Fog(def.sky.fogColor, def.sky.fogNear, def.sky.fogFar);
    this.hemiLight.color.set(def.sky.hemiSky);
    this.hemiLight.groundColor.set(def.sky.hemiGround);
    this.hemiLight.intensity = def.sky.hemiIntensity + 0.12;
    this.sunLight.color.set(def.sky.sunColor);
    this.sunLight.intensity = def.sky.sunIntensity;
    this.sunLight.position.set(...def.sky.sunPos);

    // Fit the arena diagonal with a margin for elevated buildings. Smaller
    // arenas use more of the depth texture, especially at 1024 resolution.
    const shadow = this.sunLight.shadow;
    const extent = Math.ceil(Math.hypot(def.width, def.depth) * 0.5) + 4;
    const distance = this.sunLight.position.length();
    Object.assign(shadow.camera, {
      left: -extent, right: extent, top: extent, bottom: -extent,
      near: Math.max(1, distance - extent - 12), far: distance + extent,
    });
    shadow.camera.updateProjectionMatrix();
    shadow.bias = -0.00035;
    shadow.normalBias = 0.032;
    this.renderer.shadowMap.needsUpdate = true;

    this.currentWorld = buildWorld(def, teamSize, this.quality !== 'low');
    this.scene.add(this.currentWorld.group);
    this.clearTransientFX();
  }

  private releaseCasing(casing: CasingFX): void {
    this.scene.remove(casing.mesh);
    this.idleCasings.push(casing);
  }

  private createTracer(): TracerBoltFX {
    const mesh = new THREE.Group();
    mesh.add(
      new THREE.Mesh(this.boltGlowGeo, this.boltGlowMat),
      new THREE.Mesh(this.boltCoreGeo, this.boltCoreMat)
    );
    return new TracerBoltFX(mesh);
  }

  private releaseTracer(tb: TracerBoltFX): void {
    this.scene.remove(tb.mesh, tb.trailLine);
    // Keep each line's geometry and material alive between shots. Disposing
    // the last line would evict the shader, even after a successful warmup.
    this.idleTracers.push(tb);
  }

  private prepareShotEffects(): void {
    // Use the actual match fog, shadows and viewmodel light. Compile detached
    // probes so preparation cannot fire a shot or put a flash on screen.
    const effects = new THREE.Group();
    const line = (this.idleTracers[0] ?? this.tracerBolts[0]).trailLine;
    effects.add(
      new THREE.Mesh(this.viewmodel.flash.geometry, this.viewmodel.flash.material),
      new THREE.Line(line.geometry, line.material),
      new THREE.Mesh(this.brassGeo, [this.brassMat, this.shellHullMat]),
      new THREE.Mesh(this.boltCoreGeo, this.boltCoreMat),
      new THREE.Mesh(this.boltGlowGeo, this.boltGlowMat),
    );
    this.renderer.compile(this.impacts.group, this.camera, this.scene);
    this.renderer.compile(effects, this.camera, this.scene);
    for (const actor of this.actors.values()) actor.model.prepareDetails(this.renderer, this.camera, this.scene);
    this.shotEffectsReady = true;
  }

  private clearTransientFX(): void {
    for (const tb of this.tracerBolts) this.releaseTracer(tb);
    this.tracerBolts = [];
    for (const casing of this.casings) this.releaseCasing(casing);
    this.casings.length = 0;
    this.impacts.clear();
  }

  clearMapThumbCache(): void {
    this.mapThumbCache.clear();
  }

  // Generate actual menu/lobby thumbnail preview images from the real 3D maps!
  renderMapPreview(mapId: MapId): string {
    const cached = this.mapThumbCache.get(mapId);
    if (cached) return cached;

    const prevWorld = this.currentWorld;
    const prevFog = this.scene.fog;
    const prevPos = this.camera.position.clone();
    const prevRot = this.camera.rotation.clone();
    const prevFov = this.camera.fov;
    const prevVm = this.viewmodel.root.visible;

    const prevActorsVis = new Map<number, boolean>();
    for (const [id, a] of this.actors) {
      prevActorsVis.set(id, a.model.group.visible);
      a.model.group.visible = false;
    }

    const def = MAPS[mapId];
    const tmpWorld = buildWorld(def, 4, false);
    const prevHemiSky = this.hemiLight.color.clone();
    const prevHemiGnd = this.hemiLight.groundColor.clone();
    const prevHemiInt = this.hemiLight.intensity;
    const prevSunCol = this.sunLight.color.clone();
    const prevSunInt = this.sunLight.intensity;
    const prevSunPos = this.sunLight.position.clone();
    this.hemiLight.color.set(def.sky.hemiSky);
    this.hemiLight.groundColor.set(def.sky.hemiGround);
    this.hemiLight.intensity = def.sky.hemiIntensity + 0.15;
    this.sunLight.color.set(def.sky.sunColor);
    this.sunLight.intensity = def.sky.sunIntensity + 0.15;
    this.sunLight.position.set(...def.sky.sunPos);
    if (prevWorld) this.scene.remove(prevWorld.group);
    this.scene.add(tmpWorld.group);
    this.scene.fog = new THREE.Fog(def.sky.fogColor, def.sky.fogNear, def.sky.fogFar);
    this.viewmodel.root.visible = false;

    const tmpTarget = new THREE.WebGLRenderTarget(384, 216);
    const prevTarget = this.renderer.getRenderTarget();
    const oldAspect = this.camera.aspect;

    this.camera.aspect = 384 / 216;
    this.camera.fov = 55;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(...def.previewCamera.pos);
    this.camera.lookAt(...def.previewCamera.target);

    this.renderer.setRenderTarget(tmpTarget);
    this.renderer.render(this.scene, this.camera);

    const pixels = new Uint8Array(384 * 216 * 4);
    this.renderer.readRenderTargetPixels(tmpTarget, 0, 0, 384, 216, pixels);

    // Flip Y into 2D canvas to produce data URL
    const c = document.createElement('canvas');
    c.width = 384;
    c.height = 216;
    const ctx = c.getContext('2d')!;
    const imgData = ctx.createImageData(384, 216);
    for (let y = 0; y < 216; y++) {
      const srcRow = (215 - y) * 384 * 4;
      const dstRow = y * 384 * 4;
      imgData.data.set(pixels.subarray(srcRow, srcRow + 384 * 4), dstRow);
    }
    ctx.putImageData(imgData, 0, 0);
    const url = c.toDataURL('image/jpeg', 0.82);
    this.mapThumbCache.set(mapId, url);

    // Restore live scene state cleanly
    this.renderer.setRenderTarget(prevTarget);
    tmpTarget.dispose();
    this.scene.remove(tmpWorld.group);
    tmpWorld.dispose();
    if (prevWorld) this.scene.add(prevWorld.group);
    this.scene.fog = prevFog;
    this.hemiLight.color.copy(prevHemiSky);
    this.hemiLight.groundColor.copy(prevHemiGnd);
    this.hemiLight.intensity = prevHemiInt;
    this.sunLight.color.copy(prevSunCol);
    this.sunLight.intensity = prevSunInt;
    this.sunLight.position.copy(prevSunPos);
    this.renderer.shadowMap.needsUpdate = true;
    this.camera.aspect = oldAspect;
    this.camera.fov = prevFov;
    this.camera.updateProjectionMatrix();
    this.camera.position.copy(prevPos);
    this.camera.rotation.copy(prevRot);
    this.viewmodel.root.visible = prevVm;
    for (const [id, vis] of prevActorsVis) {
      const a = this.actors.get(id);
      if (a) a.model.group.visible = vis;
    }

    return url;
  }

  syncRoomState(room: RoomStatePayload, selfId: number): void {
    this.selfId = selfId;
    this.gameMode = room.mode;
    this.phase = room.phase;
    this.scores = room.scores;
    this.timeLeftSec = room.timeLeftSec;
    this.suddenDeathLeftSec = room.suddenDeathLeftSec;

    this.playerRoster.clear();
    const presentIds = new Set<number>();
    for (const p of room.players) {
      this.playerRoster.set(p.id, p);
      presentIds.add(p.id);
      if (p.id === selfId) {
        this.selfTeam = p.team;
        this.viewmodel.setSleeveColor(getPlayerAccentColor(room.mode, p.team, p.colorIndex));
      } else {
        const wantHex = getPlayerAccentColor(room.mode, p.team, p.colorIndex);
        const wantSuitHex = getPlayerSuitColor(room.mode, p.team, p.colorIndex);
        const isFfa = room.mode === 'ffa';
        const existing = this.actors.get(p.id);
        if (existing) {
          existing.name = p.name;
          existing.model.updateName(p.name);
          if (existing.team !== p.team || existing.colorHex !== wantHex || existing.model.isFfa !== isFfa) {
            this.scene.remove(existing.model.group);
            existing.model.dispose();
            this.actors.delete(p.id);
          }
        }
        if (!this.actors.has(p.id)) {
          const model = new RemotePlayerModel(this.playerAssets, p.team, p.name, wantHex, wantSuitHex, isFfa, p.primary);
          model.group.visible = false;
          this.scene.add(model.group);
          this.shotEffectsReady = false;
          this.actors.set(p.id, {
            id: p.id,
            name: p.name,
            team: p.team,
            colorHex: wantHex,
            model,
            samples: [],
            stepAccum: 0,
            lastX: 0,
            lastZ: 0,
            smoothSpeed: 0,
            wasReloading: false,
          });
        }
      }
    }

    // Remove actors no longer in room
    for (const [id, actor] of this.actors.entries()) {
      if (!presentIds.has(id)) {
        this.scene.remove(actor.model.group);
        actor.model.dispose();
        this.actors.delete(id);
      }
    }

    // Reload 3D world if map or effective arena size changed (FFA opens all small-team gates!)
    const effectiveSize: TeamSize = room.mode === 'ffa' ? 4 : room.teamSize;
    if (this.currentMapId !== room.mapId || this.currentTeamSize !== effectiveSize) {
      this.loadMap(room.mapId, effectiveSize);
    }

    const activePlay =
      room.phase === 'countdown' ||
      room.phase === 'playing' ||
      room.phase === 'sudden_death' ||
      room.phase === 'paused';
    this.setInMatchMode(activePlay);
  }

  setInMatchMode(inMatch: boolean): void {
    if (inMatch !== this.inMatchMode) {
      this.pacing.reset();
      this.handleResize();
    }
    this.inMatchMode = inMatch;
    // The root carries a light. Removing it on death invalidates the warmed
    // match shaders just as the final tracers and impact effects are drawn.
    this.viewmodel.root.visible = inMatch;
    if (!inMatch) {
      this.audio.stopReload();
      this.audio.stopShotAction();
      this.input.setActive(false, false);
      this.pendingMoves = [];
      this.predErrX = 0;
      this.predErrY = 0;
      this.predErrZ = 0;
      for (const a of this.actors.values()) {
        a.model.group.visible = false;
      }
    }
  }

  private offlinePaused = false;

  setControlsEnabled(enabled: boolean, touchMode: boolean, offlinePaused = false): void {
    this.offlinePaused = offlinePaused;
    if (this.training) this.training.paused = !enabled;
    this.input.setActive(enabled, touchMode);
  }

  setTraining(range: TrainingRange | null, menuMap: MapId = 'net-yard'): void {
    const restart = this.training !== null && range !== null;
    this.training = range;
    this.resetInputStream();
    this.liveStats.clear();
    this.cameraShake = 0;
    if (range) {
      this.loadMap('net-yard', 1, !restart);
      this.syncRoomState(range.room.buildRoomState(), range.player.id);
      range.room.broadcastSnapshots();
    } else {
      this.loadMap(menuMap, 4, true);
    }
  }

  private sendInput(msg: Extract<ClientMessage, { t: 'input' }>): boolean {
    return this.training ? this.training.send(msg) : this.network.send(msg);
  }

  // A new or reconnected socket starts a new sequence on the server. Do not
  // replay predicted moves or jump/fire/reload presses from the previous one.
  resetInputStream(): void {
    this.input.clearInputs();
    this.input.jEdge = this.lastJumpEdgeSent = 0;
    this.input.rEdge = this.lastReloadEdgeSent = 0;
    this.input.fEdge = this.lastFireEdgeSent = 0;
    this.inputSeq = 0;
    this.inputAccum = 0;
    this.pendingMoves = [];
    this.selfAlive = false;
    this.snapshotClock = [];
    this.serverTimeOffsetMs = null;
    this.lastSnapArrivalMs = 0;
    this.snapJitterMs = 0;
    for (const actor of this.actors.values()) actor.samples = [];
  }

  onMatchLoading(matchId: number, mode: GameMode, mapId: MapId, teamSize: TeamSize): void {
    this.liveStats.clear();
    this.lastMatchId = matchId;
    this.gameMode = mode;
    this.selfAlive = false;
    this.pendingMoves = [];
    this.snapshotClock = [];
    this.serverTimeOffsetMs = null;
    this.lastSnapArrivalMs = 0;
    this.snapJitterMs = 0;
    this.predErrX = 0;
    this.predErrY = 0;
    this.predErrZ = 0;
    this.loadMap(mapId, mode === 'ffa' ? 4 : teamSize);
    this.audio.unlock();
    // Acknowledge map loaded immediately once Three.js world is built
    this.network.send({ v: PROTOCOL_VERSION, t: 'map_loaded', matchId });
  }

  private getAdaptiveRenderDelayMs(): number {
    const expectedSnapMs = 1000 / SNAPSHOT_RATE;
    return Math.max(120, Math.min(260, expectedSnapMs * 1.8 + this.snapJitterMs * 2.2));
  }

  private getRenderedServerTick(nowMs: number): number {
    if (this.snapshotClock.length === 0) return Math.max(0, this.lastSeenServerTick - 1);
    const renderTime = nowMs - this.getAdaptiveRenderDelayMs(); // Matches exact adaptive remote jitter buffer!
    let c0 = this.snapshotClock[0];
    let c1 = this.snapshotClock[this.snapshotClock.length - 1];
    if (renderTime <= c0.time) {
      return Math.max(0, Math.min(this.lastSeenServerTick, c0.tick));
    }
    if (renderTime >= c1.time) {
      return Math.max(0, Math.min(this.lastSeenServerTick, c1.tick));
    }
    for (let i = 0; i < this.snapshotClock.length - 1; i++) {
      if (this.snapshotClock[i].time <= renderTime && this.snapshotClock[i + 1].time >= renderTime) {
        c0 = this.snapshotClock[i];
        c1 = this.snapshotClock[i + 1];
        break;
      }
    }
    const span = c1.time - c0.time;
    const t = span > 0 ? Math.max(0, Math.min(1, (renderTime - c0.time) / span)) : 1;
    const interp = c0.tick + (c1.tick - c0.tick) * t;
    return Math.round(Math.max(0, Math.min(this.lastSeenServerTick, interp)) * 100) / 100;
  }

  onSnapshot(msg: {
    tick: number;
    ph: MatchPhase;
    sc: [number, number];
    tl: number;
    sd: number;
    p: PlayerSnapshotTuple[];
  }): void {
    this.lastSeenServerTick = msg.tick;
    this.phase = msg.ph;
    this.scores = msg.sc;
    this.timeLeftSec = msg.tl;
    this.suddenDeathLeftSec = msg.sd;
    const nowMs = performance.now();
    const expectedSnapMs = 1000 / SNAPSHOT_RATE;
    if (this.lastSnapArrivalMs > 0) {
      const arrivalDelta = nowMs - this.lastSnapArrivalMs;
      if (arrivalDelta > 0 && arrivalDelta < 500) {
        const dev = Math.abs(arrivalDelta - expectedSnapMs);
        this.snapJitterMs = this.snapJitterMs === 0 ? dev : this.snapJitterMs * 0.8 + dev * 0.2;
      }
    }
    this.lastSnapArrivalMs = nowMs;

    // Map snapshot server tick onto local monotonic clock so TCP arrival bursts never collapse sample spans
    const serverMs = msg.tick * (1000 / SERVER_TICK_RATE);
    const rawOffset = nowMs - serverMs;
    if (this.serverTimeOffsetMs === null || Math.abs(rawOffset - this.serverTimeOffsetMs) > 600) {
      this.serverTimeOffsetMs = rawOffset;
    } else {
      const k = rawOffset < this.serverTimeOffsetMs ? 0.12 : 0.025;
      this.serverTimeOffsetMs += (rawOffset - this.serverTimeOffsetMs) * k;
    }
    const sampleTimeMs = serverMs + this.serverTimeOffsetMs;

    const lastClk = this.snapshotClock[this.snapshotClock.length - 1];
    if (!lastClk || msg.tick > lastClk.tick) {
      this.snapshotClock.push({ time: sampleTimeMs, tick: msg.tick });
      if (this.snapshotClock.length > 24) {
        this.snapshotClock.shift();
      }
    }

    for (const tuple of msg.p) {
      const id = tuple[0];
      const x = uqPos(tuple[1]);
      const y = uqPos(tuple[2]);
      const z = uqPos(tuple[3]);
      const yaw = uqAng(tuple[4]);
      const pitch = uqAng(tuple[5]);
      const hp = tuple[6];
      const flags = tuple[7];
      const wepIdx = tuple[8];
      const ammo = tuple[9];
      const maxAmmo = tuple[10];
      const respawnDs = tuple[11];
      const kills = tuple[12];
      const deaths = tuple[13];
      const ping = tuple[14];
          const ackSeq = tuple[15];
          const primaryIdx = tuple[16];
          const reloadPct = tuple[17];
          const vy = tuple.length > 18 ? uqPos(tuple[18]) : this.selfMove.vy;
          const nextPrimaryIdx = tuple.length > 19 ? (tuple[19] ?? -1) : -1;
          const authVx = tuple.length > 20 && tuple[20] !== undefined ? uqPos(tuple[20]) : this.selfMove.vx;
          const authVz = tuple.length > 21 && tuple[21] !== undefined ? uqPos(tuple[21]) : this.selfMove.vz;

      const alive = (flags & PF_ALIVE) !== 0;
      const weaponId = INDEX_TO_WEAPON[wepIdx] ?? 'carbine';
      const primaryId = INDEX_TO_WEAPON[primaryIdx] ?? 'carbine';
      this.liveStats.set(id, { kills, deaths, ping, primary: primaryId });

      if (id === this.selfId) {
        const wasAlive = this.selfAlive;
        const nowReloading = (flags & PF_RELOADING) !== 0;
        const swapped = weaponId !== this.prevSelfWeapon && wasAlive && alive;
        if (!alive) {
          this.audio.stopReload();
          this.audio.stopShotAction();
        } else if (swapped) {
          this.audio.playSwap();
        }
        if (alive && nowReloading && (!this.wasSelfReloading || swapped)) {
          this.audio.playReload(weaponId, {
            empty: ammo === 0,
            reloadSec: WEAPONS[weaponId].reloadSec,
          });
        } else if (!nowReloading && this.wasSelfReloading && this.lastSelfReloadPct < 88) {
          this.audio.stopReload();
        }
        this.wasSelfReloading = alive && nowReloading;
        this.lastSelfReloadPct = nowReloading ? reloadPct : 0;
        this.prevSelfWeapon = weaponId;
        this.selfHp = hp;
        this.selfAlive = alive;
        this.selfAmmo = ammo;
        this.selfMaxAmmo = maxAmmo;
        this.selfWeapon = weaponId;
        this.selfPrimary = primaryId;
        this.selfNextPrimary =
          !alive && nextPrimaryIdx >= 0 && nextPrimaryIdx <= 3
            ? (INDEX_TO_WEAPON[nextPrimaryIdx] ?? null)
            : null;
        this.selfReloading = nowReloading;
        this.selfReloadPct = reloadPct;
        this.selfRespawnSec = respawnDs / 10;
        this.selfProtected = (flags & PF_PROTECTED) !== 0;
        if (swapped || (alive && !wasAlive)) this.viewmodel.setWeapon(weaponId, swapped);

        if (!alive) {
          // Death cancels gameplay inputs. A held scoreboard stays accessible through respawn.
          this.input.clearInputs(true);
        } else if (!wasAlive && alive) {
          // Fresh spawn/respawn — snap cleanly to server spawn & facing!
          this.awaitingSpawnFrame = deaths > 0;
          this.selfMove.x = x;
          this.selfMove.y = y;
          this.selfMove.z = z;
          this.prevSelfX = x;
          this.prevSelfY = y;
          this.prevSelfZ = z;
          this.selfMove.vx = 0;
          this.selfMove.vy = 0;
          this.selfMove.vz = 0;
          this.selfMove.crouching = (flags & PF_CROUCH) !== 0;
          this.selfMove.grounded = (flags & PF_GROUNDED) !== 0;
          this.selfCoyoteTimer = 0.1;
          this.selfJumpBufferTimer = 0;
          this.selfFireSprintTimer = 0;
          this.sprintFov = 0;
          this.renderedScope = false;
          this.selfPredictReloadTimer = 0;
          this.smoothEyeHeight = getEyeHeight(this.selfMove.crouching);
          this.lastCamFootY = y;
          this.predErrX = 0;
          this.predErrY = 0;
          this.predErrZ = 0;
          this.input.slot = weaponId === 'pistol' ? 1 : 0;
          this.input.setOrientation(yaw, pitch);
          this.pendingMoves = [];
        } else {
          // Exact client-side prediction reconciliation (sync server vx, vy, vz & crouching!)
          const authState: MoveState = {
            x, y, z,
            vx: authVx,
            vy,
            vz: authVz,
            grounded: (flags & PF_GROUNDED) !== 0,
            crouching: (flags & PF_CROUCH) !== 0,
            sprinting: (flags & PF_SPRINT) !== 0,
          };
          this.pendingMoves = this.pendingMoves.filter((m) => m.seq > ackSeq);
          for (let i = 0; i < this.pendingMoves.length; i++) {
            const mv = this.pendingMoves[i];
            stepPlayerMovement(
              this.compiledMap,
              authState,
              {
                mx: mv.mx,
                mz: mv.mz,
                yaw: mv.yaw,
                jumpPressed: mv.jumpPressed,
                sprintHeld: mv.sprint,
                crouchHeld: mv.crouch,
                adsHeld: mv.ads,
                fireHeld: mv.fire,
                reloading: mv.reloading,
                speedMult: mv.speedMult,
              },
              SERVER_DT
            );
          }
          const errXZ = Math.hypot(authState.x - this.selfMove.x, authState.z - this.selfMove.z);
          const errY = Math.abs(authState.y - this.selfMove.y);
          if (errXZ > 1.8 || errY > 2.0) {
            this.selfMove.x = authState.x;
            this.selfMove.y = authState.y;
            this.selfMove.z = authState.z;
            this.prevSelfX = authState.x;
            this.prevSelfY = authState.y;
            this.prevSelfZ = authState.z;
            this.selfMove.vx = authState.vx;
            this.selfMove.vy = authState.vy;
            this.selfMove.vz = authState.vz;
            this.lastCamFootY = authState.y;
            this.predErrX = 0;
            this.predErrY = 0;
            this.predErrZ = 0;
          } else if (errXZ > 0.04 || errY > 0.06) {
            // Shift physics to exact authoritative state and absorb visual delta into predErr for smooth decay
            const corrX = authState.x - this.selfMove.x;
            const corrY = authState.y - this.selfMove.y;
            const corrZ = authState.z - this.selfMove.z;
            this.predErrX = Math.max(-1.5, Math.min(1.5, this.predErrX - corrX));
            this.predErrY = Math.max(-1.5, Math.min(1.5, this.predErrY - corrY));
            this.predErrZ = Math.max(-1.5, Math.min(1.5, this.predErrZ - corrZ));
            this.selfMove.x = authState.x;
            this.selfMove.y = authState.y;
            this.selfMove.z = authState.z;
            this.prevSelfX += corrX;
            this.prevSelfY += corrY;
            this.prevSelfZ += corrZ;
            this.lastCamFootY += corrY;
            this.selfMove.vx = authState.vx;
            this.selfMove.vy = authState.vy;
            this.selfMove.vz = authState.vz;
          }
          this.selfMove.grounded = authState.grounded;
          this.selfMove.crouching = authState.crouching;
          this.selfMove.sprinting = authState.sprinting;
        }
        // Sync initial camera facing on countdown start
        if (msg.ph === 'countdown' && this.inputSeq < 3) {
          this.input.setOrientation(yaw, pitch);
          this.selfMove.x = x;
          this.selfMove.y = y;
          this.selfMove.z = z;
          this.prevSelfX = x;
          this.prevSelfY = y;
          this.prevSelfZ = z;
          this.lastCamFootY = y;
          this.smoothEyeHeight = getEyeHeight(this.selfMove.crouching);
          this.predErrX = 0;
          this.predErrY = 0;
          this.predErrZ = 0;
        }
      } else {
        let actor = this.actors.get(id);
        if (!actor) {
          const info = this.playerRoster.get(id);
          const team: TeamId = info?.team ?? (this.selfTeam === 0 ? 1 : 0);
          const name = info?.name ?? `P${id}`;
          const wantHex = getPlayerAccentColor(this.gameMode, team, info?.colorIndex ?? id);
          const wantSuitHex = getPlayerSuitColor(this.gameMode, team, info?.colorIndex ?? id);
          const isFfa = this.gameMode === 'ffa';
          const model = new RemotePlayerModel(this.playerAssets, team, name, wantHex, wantSuitHex, isFfa, weaponId);
          this.scene.add(model.group);
          this.shotEffectsReady = false;
          actor = { id, name, team, colorHex: wantHex, model, samples: [], stepAccum: 0, lastX: x, lastZ: z, smoothSpeed: 0, wasReloading: false };
          this.actors.set(id, actor);
        }
        const lastSample = actor.samples[actor.samples.length - 1];
        if (!lastSample || sampleTimeMs > lastSample.time) {
          actor.samples.push({
            time: sampleTimeMs,
            x, y, z, yaw, pitch, hp, flags, weaponId, ammo, maxAmmo, respawnSec: respawnDs / 10, kills, deaths, ping,
          });
        }
        while (actor.samples.length > 12 || (actor.samples.length > 2 && sampleTimeMs - actor.samples[0].time > 1000)) {
          actor.samples.shift();
        }
      }
    }
  }

  onElimination(killerId: number, victimId: number): void {
    if (victimId === this.selfId) {
      // The kill feed can arrive a tick before the first dead snapshot.
      this.selfAlive = false;
      this.selfHp = 0;
      this.selfProtected = false;
      this.selfRespawnSec = RESPAWN_DELAY_SEC;
      this.input.clearInputs(true);
    }
    const victim = this.actors.get(victimId);
    const hit = victim?.samples.at(-1);
    const source = killerId === this.selfId ? this.selfMove : this.actors.get(killerId)?.samples.at(-1);
    if (victim && hit && source) victim.model.setFallDirection(hit.x - source.x, hit.z - source.z);
  }

  private spawnShellCasing(weaponId: WeaponId): void {
    if (this.casings.length >= 16) this.releaseCasing(this.casings.shift()!);
    const casing = this.idleCasings.pop() ?? {
      mesh: new THREE.Mesh(this.brassGeo, this.brassMat), vel: new THREE.Vector3(), life: 0,
    };
    const m = casing.mesh;
    casing.life = 0.85;
    m.material = weaponId === 'shotgun' ? this.shellHullMat : this.brassMat;
    m.scale.setScalar(1);
    this.viewmodel.getEjectWorldPosition(m.position);
    if (weaponId === 'shotgun') m.scale.set(1.6, 1.5, 1.6);
    else if (weaponId === 'sniper') m.scale.set(1.35, 1.35, 1.7);
    // Toss casing out right + slightly up relative to camera yaw
    const rightX = Math.cos(this.input.yaw);
    const rightZ = -Math.sin(this.input.yaw);
    const fwdX = -Math.sin(this.input.yaw);
    const fwdZ = -Math.cos(this.input.yaw);
    casing.vel.set(
      rightX * (2.2 + Math.random() * 0.8) + fwdX * (Math.random() * 0.4),
      1.6 + Math.random() * 0.7,
      rightZ * (2.2 + Math.random() * 0.8) + fwdZ * (Math.random() * 0.4)
    );
    this.scene.add(m);
    this.casings.push(casing);
  }

  private remoteSound(x: number, y: number, z: number) {
    const ear = this.camera.position;
    const blocked = !hasLineOfSight(this.compiledMap, ear.x, ear.y, ear.z, x, y, z);
    return spatialCue(x - ear.x, y - ear.y, z - ear.z, this.input.yaw, blocked);
  }

  onShots(events: ShotEventPayload[]): void {
    const reduced = this.getSettings().reducedMotion;
    for (const ev of events) {
      const wepId = INDEX_TO_WEAPON[ev.w] ?? 'carbine';
      const ox = uqPos(ev.ox);
      const oy = uqPos(ev.oy);
      const oz = uqPos(ev.oz);

      const isSelf = ev.sid === this.selfId;
      const fromBarrel = isSelf && wepId === this.selfWeapon && this.selfAlive;
      const muzzleStart = this.tmpMuzzlePos.set(ox, oy, oz);
      if (isSelf) {
        // Update the counter with the confirmed shot instead of waiting for
        // the next 15 Hz snapshot. Never apply an old weapon's ammo to a swap.
        if (ev.ammo !== undefined && wepId === this.selfWeapon) this.selfAmmo = ev.ammo;
        this.selfProtected = false;
        if (fromBarrel) {
          this.viewmodel.triggerFire();
          // Manual actions eject at the rear of the stroke, after the shot.
          if (wepId !== 'shotgun' && wepId !== 'sniper') this.spawnShellCasing(wepId);
        }
        this.audio.playShot(wepId);
        const w = WEAPONS[wepId];
        // Aim is gameplay state. Reduced Motion only affects cosmetic shake.
        this.input.addRecoilKick(w.recoilPitchRad * 0.55, (Math.random() - 0.5) * w.recoilYawRad);
        if (!reduced) {
          this.cameraShake = Math.min(0.035, this.cameraShake + (wepId === 'shotgun' ? 0.022 : 0.008));
        }
      } else {
        const actor = this.actors.get(ev.sid);
        if (actor && actor.model.group.visible) {
          actor.model.getMuzzleWorldPosition(muzzleStart);
        }
        this.audio.playShot(wepId, this.remoteSound(ox, oy, oz));
      }

      // Emit volumetric glowing bullet tracer bolt + smoky vapor trail + impact sparks/decal
      const isShotgun = wepId === 'shotgun';
      for (let i = 0; i < ev.ends.length; i += 3) {
        const pelletIdx = i / 3;
        const hitType = ev.ht ? (ev.ht[pelletIdx] ?? 1) : 1;
        const ex = uqPos(ev.ends[i]);
        const ey = uqPos(ev.ends[i + 1]);
        const ez = uqPos(ev.ends[i + 2]);
        const end = this.tmpEndPos.set(ex, ey, ez);

        if (this.tracerBolts.length >= MAX_TRACERS) {
          this.releaseTracer(this.tracerBolts.shift()!);
        }
        const tracer = this.idleTracers.pop() ?? this.createTracer();
        tracer.reset(wepId, fromBarrel ? null : muzzleStart, end, isSelf, reduced);
        this.scene.add(tracer.mesh, tracer.trailLine);
        this.tracerBolts.push(tracer);

        // Resolve the actual shot direction, independent of the animated muzzle.
        const incoming = this.tmpDiff.set(ex - ox, ey - oy, ez - oz).normalize();
        this.impacts.hit(this.compiledMap, end, incoming, hitType, isShotgun, reduced);
      }
    }
  }

  private canAct(): boolean {
    return !this.offlinePaused && !this.training?.paused && this.selfAlive && (this.phase === 'playing' || this.phase === 'sudden_death');
  }

  private sendPendingActions(sample: SampledInput, nowMs: number): void {
    const fire = sample.fEdge > this.lastFireEdgeSent;
    const reload = sample.rEdge > this.lastReloadEdgeSent;
    if (!fire && !reload) return;
    // The regular tick still owns movement and jump. Reusing the same edge
    // counters on that tick prevents a second shot for a single press.
    if (!this.sendInput({
      ...sample,
      v: PROTOCOL_VERSION,
      t: 'input',
      actionOnly: true,
      seq: ++this.inputSeq,
      jEdge: this.lastJumpEdgeSent,
      seenTick: this.lastSeenServerTick,
      rTick: this.getRenderedServerTick(nowMs),
    })) return;
    if (fire) this.selfFireSprintTimer = 0.09;
    if (reload && this.selfAmmo < this.selfMaxAmmo) this.selfPredictReloadTimer = 0.16;
    this.lastFireEdgeSent = sample.fEdge;
    this.lastReloadEdgeSent = sample.rEdge;
  }

  private loop = (nowMs: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    if (this.contextLost) return;

    const settings = this.getSettings();
    const previousScale = this.pacing.scale;
    const draw = this.pacing.shouldDraw(
      nowMs, effectiveLimit(settings.frameLimit, this.powerMode, this.inMatchMode),
      this.inMatchMode && settings.adaptiveResolution, this.powerMode === 'normal'
    );
    if (!draw && !this.inMatchMode) return;
    if (this.pacing.scale !== previousScale) this.handleResize();

    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;
    this.worldTime += dt;

    // Animate flags gently
    if (this.currentWorld) {
      for (const flag of this.currentWorld.animatedFlags) {
        flag.rotation.y = Math.sin(this.worldTime * 3.1) * 0.14;
      }
    }

    // Age effects on simulation frames, but pose them only on rendered frames.
    const equipped = this.inMatchMode && this.selfAlive ? this.selfWeapon : null;
    for (let i = this.tracerBolts.length - 1; i >= 0; i--) {
      const tb = this.tracerBolts[i];
      if (!tb.advance(dt, equipped)) {
        this.releaseTracer(tb);
        this.tracerBolts.splice(i, 1);
      }
    }

    this.impacts.update(dt);
    for (let i = this.casings.length - 1; i >= 0; i--) {
      const sp = this.casings[i];
      sp.life -= dt;
      if (sp.life <= 0) {
        this.releaseCasing(sp);
        this.casings.splice(i, 1);
      } else {
        sp.vel.y -= 13.5 * dt;
        sp.mesh.position.addScaledVector(sp.vel, dt);
        sp.mesh.rotation.x += 14 * dt;
        sp.mesh.rotation.y += 18 * dt;
        sp.mesh.rotation.z += 9 * dt;
        if (sp.mesh.position.y < 0.02 && sp.vel.y < 0) {
          sp.mesh.position.y = 0.02;
          sp.vel.y *= -0.35;
          sp.vel.x *= 0.65;
          sp.vel.z *= 0.65;
        }
      }
    }

    if (!this.inMatchMode) {
      // Live animated coastal showcase orbit over the real map!
      this.previewAngle += settings.reducedMotion ? 0 : dt * 0.08;
      const def = MAPS[this.currentMapId];
      const base = def.previewCamera.pos;
      const tgt = def.previewCamera.target;
      const rad = Math.hypot(base[0] - tgt[0], base[2] - tgt[2]);
      const ang = Math.atan2(base[2] - tgt[2], base[0] - tgt[0]) + this.previewAngle;
      this.camera.position.set(tgt[0] + Math.cos(ang) * rad, base[1], tgt[2] + Math.sin(ang) * rad);
      this.camera.lookAt(tgt[0], tgt[1], tgt[2]);
      this.camera.fov = 56;
      this.camera.updateProjectionMatrix();
      this.renderer.render(this.scene, this.camera);
      return;
    }

    // Active match input send & local prediction at 30 Hz fixed intervals with reliable jump latching!
    const canAct = this.canAct();
    this.inputAccum += dt;
    const sampledNow = this.input.sample();

    // Always latch new jump presses immediately so they are NEVER swallowed on sub-tick frames!
    if (canAct && sampledNow.jEdge > this.lastJumpEdgeSent) {
      this.selfJumpBufferTimer = 0.12;
    }

    // Step fixed physics ticks cleanly (handles multiple ticks if frame spiked)
    const wStats = WEAPONS[this.selfWeapon];
    if (canAct) {
      while (this.inputAccum >= SERVER_DT) {
        this.inputAccum -= SERVER_DT;
        this.prevSelfX = this.selfMove.x;
        this.prevSelfY = this.selfMove.y;
        this.prevSelfZ = this.selfMove.z;

        if (this.selfMove.grounded) this.selfCoyoteTimer = 0.10;
        else this.selfCoyoteTimer = Math.max(0, this.selfCoyoteTimer - SERVER_DT);

        if (sampledNow.jEdge > this.lastJumpEdgeSent) {
          this.lastJumpEdgeSent = sampledNow.jEdge;
          this.selfJumpBufferTimer = 0.12;
        } else {
          this.selfJumpBufferTimer = Math.max(0, this.selfJumpBufferTimer - SERVER_DT);
        }

        const jPressed = this.selfJumpBufferTimer > 0 && (this.selfMove.grounded || this.selfCoyoteTimer > 0);
        if (jPressed) {
          this.selfMove.grounded = true;
          this.selfJumpBufferTimer = 0;
          this.selfCoyoteTimer = 0;
        }

        const seq = ++this.inputSeq;
        if (sampledNow.rEdge > this.lastReloadEdgeSent && this.selfAmmo < this.selfMaxAmmo) {
          this.selfPredictReloadTimer = 0.16;
        }
        if (sampledNow.fEdge > this.lastFireEdgeSent) {
          this.selfFireSprintTimer = 0.09; // match server firingFlashTimer so sprint cancellation stays in sync
        }
        const fireBlockSprint = (sampledNow.flags & INPUT_FIRE) !== 0 || this.selfFireSprintTimer > 0;
        const reloadPredict = this.selfReloading || this.selfPredictReloadTimer > 0;
        if (this.selfFireSprintTimer > 0) this.selfFireSprintTimer = Math.max(0, this.selfFireSprintTimer - SERVER_DT);
        if (this.selfPredictReloadTimer > 0) this.selfPredictReloadTimer = Math.max(0, this.selfPredictReloadTimer - SERVER_DT);
        this.lastReloadEdgeSent = sampledNow.rEdge;
        this.lastFireEdgeSent = sampledNow.fEdge;

        this.sendInput({
          v: PROTOCOL_VERSION,
          t: 'input',
          seq,
          mx: sampledNow.mx,
          mz: sampledNow.mz,
          yaw: sampledNow.yaw,
          pitch: sampledNow.pitch,
          flags: sampledNow.flags,
          jEdge: sampledNow.jEdge,
          rEdge: sampledNow.rEdge,
          fEdge: sampledNow.fEdge,
          slot: sampledNow.slot,
          seenTick: this.lastSeenServerTick,
          rTick: this.getRenderedServerTick(nowMs),
        });

        this.pendingMoves.push({
          seq,
          mx: sampledNow.mx,
          mz: sampledNow.mz,
          yaw: sampledNow.yaw,
          jumpPressed: jPressed,
          sprint: (sampledNow.flags & INPUT_SPRINT) !== 0,
          crouch: (sampledNow.flags & INPUT_CROUCH) !== 0,
          ads: (sampledNow.flags & INPUT_ADS) !== 0,
          fire: fireBlockSprint,
          reloading: reloadPredict,
          speedMult: wStats.moveSpeedMult,
        });
        if (this.pendingMoves.length > 30) this.pendingMoves.shift();

        stepPlayerMovement(
          this.compiledMap,
          this.selfMove,
          {
            mx: sampledNow.mx,
            mz: sampledNow.mz,
            yaw: sampledNow.yaw,
            jumpPressed: jPressed,
            sprintHeld: (sampledNow.flags & INPUT_SPRINT) !== 0,
            crouchHeld: (sampledNow.flags & INPUT_CROUCH) !== 0,
            adsHeld: (sampledNow.flags & INPUT_ADS) !== 0,
            fireHeld: fireBlockSprint,
            reloading: reloadPredict,
            speedMult: wStats.moveSpeedMult,
          },
          SERVER_DT
        );
        // Tick only after the predicted move is queued so that the synchronous
        // local snapshot can acknowledge it without replaying it twice.
        this.training?.tick();
      }

      this.sendPendingActions(sampledNow, nowMs);
    } else {
      this.inputAccum = Math.min(this.inputAccum, SERVER_DT);
    }

    // Cosmetic camera shake decay
    this.cameraShake = Math.max(0, this.cameraShake - dt * 0.14);

    // Update FPS camera position with smooth 30 Hz -> 60/120+ Hz visual interpolation!
    const isFiringForFov = (sampledNow.flags & INPUT_FIRE) !== 0 || this.selfFireSprintTimer > 0;
    const isAds = (sampledNow.flags & INPUT_ADS) !== 0 && this.selfAlive && !this.selfReloading;
    const sprintFovKick =
      !settings.reducedMotion && this.selfAlive && this.selfMove.sprinting && !isAds && !this.selfReloading && !isFiringForFov
        ? 4.0
        : 0;
    const alpha = Math.max(0, Math.min(1, this.inputAccum / SERVER_DT));
    const renX = THREE.MathUtils.lerp(this.prevSelfX, this.selfMove.x, alpha);
    const renY = THREE.MathUtils.lerp(this.prevSelfY, this.selfMove.y, alpha);
    const renZ = THREE.MathUtils.lerp(this.prevSelfZ, this.selfMove.z, alpha);
    // Smooth rendered eye height on crouch/uncrouch AND small grounded curb/step transitions (physics height stays instant!)
    const targetEyeHeight = getEyeHeight(this.selfMove.crouching);
    const eyeLerp = 1 - Math.exp(-16 * dt);
    this.smoothEyeHeight = THREE.MathUtils.lerp(this.smoothEyeHeight, targetEyeHeight, eyeLerp);
    if (this.selfMove.grounded && Math.abs(renY - this.lastCamFootY) <= 0.55) {
      this.lastCamFootY = THREE.MathUtils.lerp(this.lastCamFootY, renY, eyeLerp);
    } else {
      this.lastCamFootY = renY;
    }
    const eyeY = this.lastCamFootY + this.smoothEyeHeight;
    const shakeX = settings.reducedMotion ? 0 : (Math.random() - 0.5) * this.cameraShake;
    const shakeY = settings.reducedMotion ? 0 : (Math.random() - 0.5) * this.cameraShake;

    const errDecay = Math.exp(-16 * dt);
    this.predErrX *= errDecay;
    this.predErrY *= errDecay;
    this.predErrZ *= errDecay;
    if (Math.abs(this.predErrX) < 0.001) this.predErrX = 0;
    if (Math.abs(this.predErrY) < 0.001) this.predErrY = 0;
    if (Math.abs(this.predErrZ) < 0.001) this.predErrZ = 0;

    if (this.selfAlive) {
      this.camera.position.set(renX + this.predErrX + shakeX, eyeY + this.predErrY + shakeY, renZ + this.predErrZ);
      this.camera.rotation.set(this.input.pitch, this.input.yaw, 0);
    } else {
      // Collision-aware death camera so dying next to a wall never clips outside the map
      const ox = this.selfMove.x;
      const oy = this.selfMove.y + 1.2;
      const oz = this.selfMove.z;
      const camLen = Math.hypot(0, 2.0, 2.8);
      const hitDist = raycastWorld(this.compiledMap, ox, oy, oz, 0, 2.0 / camLen, 2.8 / camLen, camLen);
      const safeDist = Math.max(0.6, hitDist - 0.35);
      const k = safeDist / camLen;
      this.camera.position.set(ox, oy + 2.0 * k, oz + 2.8 * k);
      this.camera.lookAt(ox, this.selfMove.y + 0.6, oz);
    }

    // Self footstep rhythm (surface-aware, dynamic stance) & velocity-scaled landing thud
    const selfSpeed = Math.hypot(this.selfMove.vx, this.selfMove.vz);
    if (this.selfAlive) {
      if (!this.selfMove.grounded) {
        this.lastAirVy = Math.max(this.lastAirVy, Math.abs(this.selfMove.vy));
      } else if (!this.wasSelfGrounded && this.selfMove.grounded) {
        const surf = materialToSurface(getGroundSurface(this.compiledMap, this.selfMove.x, this.selfMove.y, this.selfMove.z));
        this.audio.playLand(0, 0, surf, Math.max(4, this.lastAirVy));
        this.lastAirVy = 0;
      }
      this.wasSelfGrounded = this.selfMove.grounded;
      const minMove = this.selfMove.crouching ? 0.9 : 1.2;
      if (this.selfMove.grounded && selfSpeed > minMove) {
        const stride = this.selfMove.crouching ? 1.85 : this.selfMove.sprinting ? 2.65 : 2.15;
        this.selfStepAccum += dt * (selfSpeed / stride);
        if (this.selfStepAccum >= 1) {
          this.selfStepAccum = 0;
          const surf = materialToSurface(getGroundSurface(this.compiledMap, this.selfMove.x, this.selfMove.y, this.selfMove.z));
          this.audio.playFootstep({
            sprinting: this.selfMove.sprinting,
            crouching: this.selfMove.crouching,
            surface: surf,
          });
        }
      }
    }

    const eject = this.viewmodel.update(this.phase === 'paused' ? 0 : dt, {
      groundSpeed: this.selfMove.grounded ? selfSpeed : 0,
      strafeSpeed: this.selfMove.vx * Math.cos(sampledNow.yaw) - this.selfMove.vz * Math.sin(sampledNow.yaw),
      yaw: sampledNow.yaw,
      pitch: sampledNow.pitch,
      ads: isAds,
      reloading: this.selfReloading,
      reloadPct: this.selfReloadPct,
      empty: this.selfAmmo === 0,
      sprinting: this.selfMove.sprinting && !isFiringForFov,
      reducedMotion: settings.reducedMotion,
    }, this.selfAlive);
    if (eject && this.selfAlive) this.spawnShellCasing(this.selfWeapon);
    this.sprintFov = THREE.MathUtils.damp(this.sprintFov, sprintFovKick, 16, dt);
    this.camera.fov = settings.fov * this.viewmodel.zoom + this.sprintFov * (1 - this.viewmodel.getAdsBlend());
    this.camera.updateProjectionMatrix();

    // Interpolate remote players on a server-tick timeline with adaptive jitter buffer & brief capped extrapolation
    const renderTime = nowMs - this.getAdaptiveRenderDelayMs();
    const camPos = this.camera.position;
    // Equivalent distance at the default 82 degree FOV. A scoped target
    // occupies more of the screen and should recover its close-up details.
    const distanceScale = Math.tan(this.camera.fov * Math.PI / 360) / Math.tan(82 * Math.PI / 360);
    const distanceScaleSq = distanceScale * distanceScale;

    for (const actor of this.actors.values()) {
      const samples = actor.samples;
      if (samples.length === 0) {
        actor.model.group.visible = false;
        continue;
      }
      const firstFrame = !actor.model.group.visible;
      actor.model.group.visible = true;

      let s0 = samples[0];
      let s1 = samples[samples.length - 1];
      let extrapMs = 0;
      if (renderTime > s1.time) {
        if (samples.length >= 2) {
          s0 = samples[samples.length - 2];
          extrapMs = Math.min(80, renderTime - s1.time);
        } else {
          s0 = s1;
        }
      } else {
        for (let i = 0; i < samples.length - 1; i++) {
          if (samples[i].time <= renderTime && samples[i + 1].time >= renderTime) {
            s0 = samples[i];
            s1 = samples[i + 1];
            break;
          }
        }
      }

      const span = s1.time - s0.time;
      const t = span > 1 ? Math.max(0, Math.min(1, (renderTime - s0.time) / span)) : 1;
      const s0Alive = (s0.flags & PF_ALIVE) !== 0;
      const s1Alive = (s1.flags & PF_ALIVE) !== 0;
      // Snap instantly across deaths, respawns, or large teleports instead of lerping through walls
      const teleported = firstFrame || s0Alive !== s1Alive || Math.hypot(s1.x - s0.x, s1.z - s0.z) > 6.0;
      let ix = teleported ? s1.x : THREE.MathUtils.lerp(s0.x, s1.x, t);
      let iy = teleported ? s1.y : THREE.MathUtils.lerp(s0.y, s1.y, t);
      let iz = teleported ? s1.z : THREE.MathUtils.lerp(s0.z, s1.z, t);
      if (extrapMs > 0 && !teleported && span >= 16) {
        const vx = ((s1.x - s0.x) / span) * 1000;
        const vy = ((s1.y - s0.y) / span) * 1000;
        const vz = ((s1.z - s0.z) / span) * 1000;
        const hSpd = Math.hypot(vx, vz);
        if (hSpd <= 10.5) {
          const es = extrapMs / 1000;
          ix += vx * es;
          iy += Math.max(-10, Math.min(10, vy)) * es;
          iz += vz * es;
        }
      }
      // Shortest-angle yaw lerp
      let dyaw = s1.yaw - s0.yaw;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      const iyaw = teleported ? s1.yaw : s0.yaw + dyaw * t;
      const ipitch = teleported ? s1.pitch : THREE.MathUtils.lerp(s0.pitch, s1.pitch, t);

      const dx = teleported ? 0 : ix - actor.lastX;
      const dz = teleported ? 0 : iz - actor.lastZ;
      const moveDist = Math.hypot(dx, dz);
      const rawSpeed = teleported ? 0 : Math.min(12, moveDist / Math.max(0.004, dt));
      actor.smoothSpeed = teleported
        ? 0
        : THREE.MathUtils.lerp(actor.smoothSpeed, rawSpeed, 1 - Math.exp(-12 * dt));
      const speed = actor.smoothSpeed;
      actor.lastX = ix;
      actor.lastZ = iz;

      const alive = (s1.flags & PF_ALIVE) !== 0;
      const crouching = (s1.flags & PF_CROUCH) !== 0;
      const isProtected = (s1.flags & PF_PROTECTED) !== 0;
      const reloading = (s1.flags & PF_RELOADING) !== 0;
      const firing = (s1.flags & PF_FIRING) !== 0;
      const disconnected = (s1.flags & PF_DISCONNECTED) !== 0;

      // Hide enemy overhead markers behind walls (NO wallhack reveal! In FFA everyone is an enemy!)
      const isAlly = this.gameMode !== 'ffa' && actor.team === this.selfTeam;
      let markerVisible = false;
      if (alive && !disconnected) {
        if (isAlly) {
          markerVisible = true;
        } else {
          const tEyeY = iy + getEyeHeight(crouching);
          markerVisible = hasLineOfSight(this.compiledMap, camPos.x, camPos.y, camPos.z, ix, tEyeY, iz);
        }
      }

      const groundY = getSupportHeight(this.compiledMap, ix, iz, iy, 0.25);
      const shadowOffsetY = Math.min(0, groundY - iy);

      actor.model.group.position.set(ix, iy, iz);
      actor.model.group.rotation.y = iyaw;
      const sprinting = (s1.flags & PF_SPRINT) !== 0;
      const grounded = (s1.flags & PF_GROUNDED) !== 0;
      const stepping = alive && grounded && speed > 0.1;
      const stride = crouching ? 1.9 : sprinting ? 2.65 : 2.2;
      if (!alive || teleported) actor.stepAccum = 0;
      const previousStep = actor.stepAccum;
      if (stepping) actor.stepAccum = (previousStep + speed * dt / stride) % 2;
      actor.model.update(dt, {
        speed, dx, dz, step: actor.stepAccum, pitch: ipitch, alive, crouching, grounded,
        sprinting, protected: isProtected, reloading, firing, weaponId: s1.weaponId,
        markerVisible, shadowOffsetY, reducedMotion: settings.reducedMotion,
        viewDistanceSq: camPos.distanceToSquared(actor.model.group.position) * distanceScaleSq,
      });

      // Only raycast for audible events. A reload and step on the same tick
      // share the listener transform and obstruction test.
      const reloadCue = alive && reloading && !actor.wasReloading;
      actor.wasReloading = alive && reloading;
      const stepCue = stepping && speed > 1.4 && Math.floor(previousStep) !== Math.floor(actor.stepAccum);
      if (reloadCue || stepCue) {
        const y = iy + getEyeHeight(crouching);
        const d2 = (ix - camPos.x) ** 2 + (y - camPos.y) ** 2 + (iz - camPos.z) ** 2;
        if (d2 > (stepCue ? 32 * 32 : 14 * 14)) continue;
        const source = this.remoteSound(ix, y, iz);
        if (reloadCue) {
          this.audio.playReload(s1.weaponId, {
            empty: s1.ammo === 0,
            reloadSec: WEAPONS[s1.weaponId].reloadSec,
            source,
          });
        }
        if (stepCue) {
          this.audio.playFootstep({
            sprinting, crouching, source, actorId: actor.id,
            surface: materialToSurface(getGroundSurface(this.compiledMap, ix, iy, iz)),
          });
        }
      }
    }

    if (draw) {
      // Camera, recoil and sprint recovery now match the frame being drawn.
      // Sample once for all pellets, even when simulation outpaces rendering.
      let haveMuzzle = false;
      for (const tracer of this.tracerBolts) {
        if (tracer.localWeapon && !haveMuzzle) {
          this.viewmodel.getMuzzleWorldPosition(this.tmpMuzzlePos);
          this.camera.getWorldDirection(this.tmpForward);
          haveMuzzle = true;
        }
        tracer.draw(this.tmpMuzzlePos, this.tmpForward);
      }
      // The first live view during countdown (or rejoin) has the right lights.
      if (!this.shotEffectsReady && this.viewmodel.root.visible) this.prepareShotEffects();
      this.renderer.render(this.scene, this.camera);
      // The HUD can run faster than the capped renderer. Change reticles only
      // when the corresponding mesh visibility has actually reached the screen.
      this.renderedScope = this.viewmodel.scoped;
    }

    // Emit HUD frame snapshot
    this.onHudFrame({
      dt,
      alive: this.selfAlive,
      hp: this.selfHp,
      ammo: this.selfAmmo,
      maxAmmo: this.selfMaxAmmo,
      weaponId: this.selfWeapon,
      primaryId: this.selfPrimary,
      nextPrimaryId: this.selfNextPrimary,
      reloading: this.selfReloading,
      reloadPct: this.selfReloadPct,
      respawnSec: this.selfRespawnSec,
      spawnProtected: this.selfProtected,
      ads: isAds,
      adsBlend: this.viewmodel.getAdsBlend(),
      scoped: this.renderedScope,
      fps: this.pacing.fps,
      ping: this.network.rttMs,
      scores: this.scores,
      timeLeftSec: this.timeLeftSec,
      suddenDeathLeftSec: this.suddenDeathLeftSec,
      phase: this.phase,
      pointerLocked: this.input.isPointerLocked(),
      mode: this.gameMode,
      selfKills: this.liveStats.get(this.selfId)?.kills ?? 0,
    });
    // Do not arm Fire while the last frame of the respawn timer is visible.
    this.awaitingSpawnFrame = false;
  };

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    this.canvasEl.removeEventListener('webglcontextlost', this.handleContextLost);
    this.canvasEl.removeEventListener('webglcontextrestored', this.handleContextRestored);
    this.input.dispose();
    this.audio.dispose();
    if (this.currentWorld) {
      this.currentWorld.dispose();
      this.currentWorld = null;
    }
    this.viewmodel.dispose();
    for (const a of this.actors.values()) a.model.dispose();
    this.playerAssets.dispose();
    this.actors.clear();
    this.clearTransientFX();
    for (const { trailLine } of this.idleTracers) {
      trailLine.geometry.dispose();
      trailLine.material.dispose();
    }
    this.idleTracers.length = 0;
    this.idleCasings.length = 0;
    this.impacts.dispose();
    for (const g of this.fxGeos) g.dispose();
    for (const m of this.fxMats) m.dispose();
    this.sunLight.shadow.dispose();
    this.renderer.dispose();
  }
}
