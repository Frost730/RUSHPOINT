import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/barlow-condensed/800.css';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import './styles.css';

import { ACTIVE_PING_INTERVAL_MS, FFA_COLORS, PING_INTERVAL_MS, PROTOCOL_VERSION } from '../shared/constants.js';
import { MAP_LIST, MAPS } from '../shared/maps/index.js';
import type {
  GameMode,
  MapId,
  MatchResultPayload,
  PrimaryWeaponId,
  RoomStatePayload,
  ServerInfoResponse,
  ServerMessage,
  TeamId,
  TeamSize,
  WeaponId,
} from '../shared/types.js';
import { normalizeRoomCode, sanitizeNickname } from '../shared/validation.js';
import { PRIMARY_WEAPONS, WEAPONS } from '../shared/weapons.js';
import { CombatHud, friendlyHit } from './combatHud.js';
import { controlButton, RoundHud } from './roundHud.js';
import { escapeHtml, liveBoard, matchGoal, modeLabel, resultScreen } from './matchUi.js';
import { GameEngine, type HudFrameData } from './engine.js';
import { bindBotControls, botControls } from './botLobby.js';
import type { TrainingView } from './trainingView.js';
import type { TargetMode } from './trainingRange.js';
import { FRAME_LIMITS, parseFrameLimit } from './framePacing.js';
import { preloadMapTextures } from './materials.js';
import { NetworkClient } from './network.js';
import { renderQrSvg } from './qr.js';
import {
  clearSession,
  defaultSettings,
  getDefaultHudLayout,
  HUD_BUTTON_META,
  isProbablyTouchDevice,
  loadSession,
  loadSettings,
  saveSession,
  saveSettings,
  type HudButtonId,
  type HudButtonPlacement,
  type InputModePref,
  type QualityPreset,
  type TouchAimMode,
  type UserSettings,
} from './settings.js';

type Screen = 'menu' | 'lobby' | 'playing' | 'result';
type ToastKind = 'info' | 'error' | 'ok' | 'loadout';

class RushpointApp {
  private uiRoot: HTMLElement;
  private canvas: HTMLCanvasElement;
  private settings: UserSettings;
  private network: NetworkClient;
  private engine: GameEngine | null = null;
  private training: TrainingView | null = null;

  private serverInfoLoaded = false;
  private serverInfo: ServerInfoResponse = {
    mode: 'online',
    selectedLanIp: null,
    lanInterfaces: [],
    port: Number(window.location.port || (window.location.protocol === 'https:' ? 443 : 80)),
    publicOrigin: null,
    maxRooms: 1,
    activeRooms: 0,
    version: PROTOCOL_VERSION,
    otherHostHint: '',
  };

  private screen: Screen = 'menu';
  private showSettings = false;
  private showHudEditor = false;
  private editorDraft: Record<HudButtonId, HudButtonPlacement> | null = null;
  private editorLeftFire = false;
  private editorRightFire = true;
  private editorAimMode: TouchAimMode = 'tap';
  private editorSelected: HudButtonId = 'fireRight';
  private editorSnap = true;
  private showModePopover = false;
  private showScoreboard = false;
  private nextBoardUpdate = 0;
  private boardMarkup = '';
  private boardScores: readonly number[] | null = null;
  private showPauseMenu = false;

  private selfId = 0;
  private room: RoomStatePayload | null = null;
  private lastResult: MatchResultPayload | null = null;
  private pendingJoinCode = '';
  private selectedMenuMap: MapId = 'net-yard';
  private joinModeExpanded = false;
  private toastMsg = '';
  private toastKind: ToastKind = 'info';
  private toastTimer = 0;
  private roundHud!: RoundHud;
  private combat!: CombatHud;
  private lastSelfHp = 100;
  private lastHudAlive = false;
  private lastHudPrimary: WeaponId | null = null;
  private lastCountdownShown = 0;
  private restoringSession = false;
  private menuBusy = false;
  private readonly bootStartedAt = performance.now();
  private bootSplashDismissed = false;
  private lastPerf = '';

  // Persistent DOM containers updated smoothly without full re-render during gameplay
  private hudLayer!: HTMLElement;
  private touchLayer!: HTMLElement;
  private overlayContainer!: HTMLElement;
  private toastEl!: HTMLElement;
  private modeBadgeWrap!: HTMLElement;
  private modePopoverEl!: HTMLElement;
  private scoreboardOverlay!: HTMLElement;
  private pauseOverlay!: HTMLElement;
  private settingsOverlay!: HTMLElement;
  private hudEditorOverlay!: HTMLElement;
  private hudRefs: {
    perf: HTMLElement;
    crosshair: HTMLElement;
    sniperScope: HTMLElement;
    resumeHint: HTMLElement;
    fireLeftBtn: HTMLElement;
    fireRightBtn: HTMLElement;
  } | null = null;

  constructor() {
    this.uiRoot = document.getElementById('ui-root')!;
    this.canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    this.settings = loadSettings();
    document.documentElement.style.setProperty('--btn-scale', String(this.settings.buttonScale));
    document.documentElement.style.setProperty('--touch-opacity', String(this.settings.touchOpacity));

    // Read ?room=XXXXXX from invite link
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    if (roomParam) {
      const normalized = normalizeRoomCode(roomParam);
      if (normalized) {
        this.pendingJoinCode = normalized;
        this.joinModeExpanded = true;
      }
    }

    this.network = new NetworkClient({
      onStatus: (status, info) => {
        if (this.training) return;
        if (status === 'reconnecting' && info) {
          this.showToast(info, 'info', 4000);
        } else if (status === 'disconnected' && (this.room || this.restoringSession) && info) {
          this.leaveRoom(false);
          this.showToast(info, 'error', 6000);
        }
      },
      onMessage: (msg) => { if (!this.training) this.handleServerMessage(msg); },
      onRtt: (rtt) => this.patchLobbyPing(rtt),
    });

    this.buildStaticShell();
    void this.initializeGame();
  }

  private async initializeGame(): Promise<void> {
    const saved = this.pendingJoinCode ? null : loadSession();
    this.restoringSession = !!saved;
    const serverInfo = this.loadServerInfo();
    preloadMapTextures();
    // Fetch solo modules during renderer warmup so both modes work after going offline.
    if (!saved) {
      void Promise.all([import('./offlineHost.js'), import('./trainingView.js')]).catch(() => {
        // Each menu action reports a loading failure if its module is still unavailable.
      });
    }
    try {
      // A reload during a match should reconnect without waiting for menu warmup.
      this.engine = new GameEngine({
        preparedRenderer: saved ? undefined : await GameEngine.prepareRenderer(this.canvas),
        canvas: this.canvas,
        network: this.network,
        getSettings: () => this.settings,
        onHudFrame: (d) => this.updateHud(d),
        onScoreToggle: (show) => {
          this.showScoreboard = show;
          this.renderScoreboard();
        },
        onMenuToggle: () => {
          if (this.screen === 'playing') {
            this.showPauseMenu = !this.showPauseMenu;
            this.renderPauseMenu();
            this.syncControlState();
          }
        },
        onPointerLockChange: () => {
          // Handled smoothly inside HUD frame update
        },
      });
      await this.engine.ready;
    } catch (err) {
      this.dismissBootSplash(true);
      this.renderWebGlError(String(err));
      return;
    }

    // Safety fallback so the animated boot splash never lingers if initialization stalls
    window.setTimeout(() => this.dismissBootSplash(false), 3800);

    this.engine.input.attachTouchOverlay({
      root: this.touchLayer,
      moveZone: document.getElementById('touch-move-zone')!,
      joyBase: document.getElementById('joy-base')!,
      joyKnob: document.getElementById('joy-knob')!,
      lookZone: document.getElementById('touch-look-zone')!,
      fireRightBtn: document.getElementById('touch-fire-right')!,
      fireLeftBtn: document.getElementById('touch-fire-left')!,
      aimBtn: document.getElementById('touch-aim')!,
      jumpBtn: document.getElementById('touch-jump')!,
      reloadBtn: document.getElementById('touch-reload')!,
      crouchBtn: document.getElementById('touch-crouch')!,
      swapBtn: document.getElementById('touch-swap')!,
      scoreBtn: document.getElementById('touch-score')!,
    });

    document.getElementById('touch-menu')!.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.showPauseMenu = !this.showPauseMenu;
      this.renderPauseMenu();
      this.syncControlState();
    });

    // Reliably unlock/resume Web Audio on every gesture type across Chrome, Android, and iOS Safari
    const unlockAudio = () => this.engine?.audio.unlock();
    window.addEventListener('pointerup', unlockAudio, { passive: true });
    window.addEventListener('touchend', unlockAudio, { passive: true });
    window.addEventListener('click', unlockAudio, { passive: true });
    window.addEventListener('keydown', unlockAudio, { passive: true });
    this.applyTouchHudLayout();
    window.addEventListener('resize', () => this.applyTouchHudLayout());
    window.addEventListener('orientationchange', () => setTimeout(() => this.applyTouchHudLayout(), 120));
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.showHudEditor) {
        e.stopPropagation();
        this.closeHudEditor(false);
      } else if (e.code === 'Escape' && this.showSettings) {
        e.stopPropagation();
        this.showSettings = false;
        this.renderSettings();
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden || this.screen !== 'playing' || !(this.training || this.network.offlineHost) || this.showPauseMenu) return;
      this.showPauseMenu = true;
      this.renderPauseMenu();
      this.syncControlState();
    });
    if (!this.serverInfoLoaded) this.renderScreen();
    await serverInfo;
    this.restoringSession = saved?.mode === this.serverInfo.mode;
    this.renderScreen();
    this.dismissBootSplash(false);

    if (saved && this.restoringSession) {
      try {
        await this.network.connect();
        this.network.setReconnectAuth(saved.roomCode, saved.token);
        this.network.send({ v: PROTOCOL_VERSION, t: 'reconnect', code: saved.roomCode, token: saved.token });
      } catch {
        clearSession();
        this.restoringSession = false;
      }
    }
  }

  private renderWebGlError(err: string): void {
    this.uiRoot.innerHTML = `
      <div class="screen">
        <div class="panel" style="max-width:480px;text-align:center;">
          <h1 class="brand-title" style="font-size:40px;color:#f26419;">WEBGL2 REQUIRED</h1>
          <p style="line-height:1.5;">RUSHPOINT needs a browser with WebGL2 enabled to render the 3D arena.</p>
          <p style="font-size:13px;color:rgba(247,243,232,0.7);">Try enabling hardware acceleration in Chrome, Edge, Safari, or Firefox and reloading this page. (${escapeHtml(err)})</p>
        </div>
      </div>
    `;
  }

  private buildStaticShell(): void {
    this.uiRoot.innerHTML = `
      <div class="mode-badge-wrap" id="mode-badge-wrap"></div>
      <div class="mode-popover hidden" id="mode-popover"></div>
      <div class="toast hidden" id="toast"></div>
      <div id="overlay-container"></div>

      <div class="hud-layer hidden" id="hud-layer">
        <div class="range-stats" aria-label="Training statistics">
          <span>Hits<b id="range-hits">0/0</b></span>
          <span>Accuracy<b id="range-accuracy">0%</b></span>
          <span>Headshots<b id="range-headshots">0</b></span>
          <span>Damage<b id="range-damage">0</b></span>
        </div>
        <div class="range-badge">Range<small>Offline</small></div>
        <div class="hud-top-bar" id="hud-top-bar">
          <div class="hud-score cyan"><span id="hud-score-c-lbl">▲</span><b id="hud-score-c">0</b></div>
          <div class="hud-time"><b id="hud-clock">6:00</b><span id="hud-goal"></span></div>
          <div class="hud-score amber"><b id="hud-score-a">0</b><span id="hud-score-a-lbl">◆</span></div>
        </div>
        <div class="hud-perf hidden" id="hud-perf"></div>
        <div class="hud-killfeed" id="hud-killfeed"></div>
        <div class="hud-hp" id="hud-hp" aria-label="Health">
          <div class="vital"><i aria-hidden="true"></i><b id="hud-hp-num">100</b><span>HP</span></div>
          <div class="hud-hp-bar"><div id="hud-hp-fill"></div></div>
          <strong id="hud-shield" hidden>Shield</strong>
        </div>
        <div class="hud-ammo" id="hud-ammo" aria-label="Ammunition">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M2 17V8l2.5-5L7 8v9zm7.5 0V8L12 3l2.5 5v9zm7.5 0V8l2.5-5L22 8v9zM2 19h5v2H2zm7.5 0h5v2h-5zm7.5 0h5v2h-5z"/>
          </svg>
          <div class="hud-wep-name" id="hud-wep-name"></div>
          <div class="hud-ammo-num"><b id="hud-ammo-num"></b> <span id="hud-ammo-max"></span></div>
          <div class="hud-reload-bar hidden" id="hud-reload-bar"><div id="hud-reload-fill"></div></div>
        </div>
        <div class="sniper-scope hidden" id="hud-sniper-scope">
          <div class="scope-ring">
            <span class="scope-line-h"></span>
            <span class="scope-line-v"></span>
            <span class="scope-ticks"></span>
            <span class="scope-dot"></span>
          </div>
        </div>
        <div class="crosshair" id="hud-crosshair">
          <span class="ch-tick ch-top"></span>
          <span class="ch-tick ch-bot"></span>
          <span class="ch-tick ch-left"></span>
          <span class="ch-tick ch-right"></span>
          <span class="ch-tick ch-dot"></span>
        </div>
        <div id="hud-combat"></div>
        <div class="center-banner" id="hud-center-banner" hidden>
          <span id="hud-banner-title"></span><b id="hud-banner-count"></b><span id="hud-banner-detail"></span>
        </div>
        <div class="resume-hint hidden" id="hud-resume-hint">Click arena to lock mouse · Drag to look · Esc for menu</div>
      </div>

      <div class="touch-layer hidden" id="touch-layer">
        <div class="touch-move-zone" id="touch-move-zone">
          <div class="joy-base" id="joy-base"><div class="joy-knob" id="joy-knob"></div></div>
        </div>
        <div class="touch-look-zone" id="touch-look-zone"></div>
        ${controlButton('fire-right')}${controlButton('fire-left')}
        ${controlButton('aim')}${controlButton('jump')}${controlButton('reload')}
        ${controlButton('crouch')}${controlButton('swap')}${controlButton('score')}${controlButton('menu')}
      </div>

      <div class="rotate-hint">Rotate phone to landscape for best two-thumb controls</div>
      <div id="scoreboard-overlay" class="screen hidden" style="background:rgba(11,28,46,0.58);z-index:45;"></div>
      <div id="pause-overlay" class="screen hidden" style="background:rgba(11,28,46,0.68);z-index:55;"></div>
      <div id="settings-overlay" class="screen hidden" style="z-index:80;"></div>
      <div id="hud-editor-overlay" class="hud-editor-overlay hidden"></div>
    `;

    this.modeBadgeWrap = document.getElementById('mode-badge-wrap')!;
    this.modePopoverEl = document.getElementById('mode-popover')!;
    this.toastEl = document.getElementById('toast')!;
    this.overlayContainer = document.getElementById('overlay-container')!;
    this.hudLayer = document.getElementById('hud-layer')!;
    this.touchLayer = document.getElementById('touch-layer')!;
    this.scoreboardOverlay = document.getElementById('scoreboard-overlay')!;
    this.pauseOverlay = document.getElementById('pause-overlay')!;
    this.settingsOverlay = document.getElementById('settings-overlay')!;
    this.hudEditorOverlay = document.getElementById('hud-editor-overlay')!;

    this.combat = new CombatHud(document.getElementById('hud-combat')!);
    this.roundHud = new RoundHud();
    this.hudRefs = {
      perf: document.getElementById('hud-perf')!,
      crosshair: document.getElementById('hud-crosshair')!,
      sniperScope: document.getElementById('hud-sniper-scope')!,
      resumeHint: document.getElementById('hud-resume-hint')!,
      fireLeftBtn: document.getElementById('touch-fire-left')!,
      fireRightBtn: document.getElementById('touch-fire-right')!,
    };
  }

  private async loadServerInfo(): Promise<void> {
    try {
      const resp = await fetch('/api/server-info', { cache: 'no-store' });
      if (resp.ok) {
        this.serverInfo = (await resp.json()) as ServerInfoResponse;
        this.serverInfoLoaded = true;
      }
    } catch {
      // Fallback stays on online/origin detection
    }
  }

  private isTouchActive(): boolean {
    if (this.settings.inputMode === 'touch') return true;
    if (this.settings.inputMode === 'desktop') return false;
    return isProbablyTouchDevice();
  }

  private syncControlState(): void {
    const touch = this.isTouchActive();
    document.body.classList.toggle('touch-active', touch && this.screen === 'playing');
    if (this.hudRefs) {
      this.hudRefs.fireLeftBtn.classList.toggle('hidden', !(touch && this.settings.leftFireButton));
      this.hudRefs.fireRightBtn.classList.toggle('hidden', !(touch && this.settings.rightFireButton));
      this.hudRefs.perf.classList.toggle('hidden', !this.settings.showPerf);
    }
    const enableControls =
      this.screen === 'playing' &&
      !this.showPauseMenu &&
      !this.showSettings &&
      !this.showHudEditor &&
      this.room !== null &&
      (this.room.phase === 'playing' || this.room.phase === 'sudden_death' || this.room.phase === 'countdown');
    const offlinePaused = !!this.network.offlineHost && this.screen === 'playing' && !enableControls;
    this.network.offlineHost?.setPaused(offlinePaused);
    this.engine?.setControlsEnabled(enableControls, touch, offlinePaused);
    this.engine?.audio.setAmbience(enableControls && this.settings.mapAmbience ? this.room!.mapId : null);
  }

  private getTouchElementMap(): Record<HudButtonId, HTMLElement | null> {
    return {
      joy: document.getElementById('joy-base'),
      fireRight: document.getElementById('touch-fire-right'),
      fireLeft: document.getElementById('touch-fire-left'),
      aim: document.getElementById('touch-aim'),
      jump: document.getElementById('touch-jump'),
      reload: document.getElementById('touch-reload'),
      crouch: document.getElementById('touch-crouch'),
      swap: document.getElementById('touch-swap'),
      score: document.getElementById('touch-score'),
      menu: document.getElementById('touch-menu'),
    };
  }

  private applyTouchHudLayout(): void {
    const els = this.getTouchElementMap();
    const moveZone = document.getElementById('touch-move-zone');
    const lookZone = document.getElementById('touch-look-zone');
    const layout = this.settings.hudLayout;
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);

    // Clear inline overrides when using factory CSS layout
    if (!layout) {
      if (moveZone) {
        moveZone.style.left = '';
        moveZone.style.right = '';
      }
      if (lookZone) {
        lookZone.style.left = '';
        lookZone.style.right = '';
      }
      for (const meta of HUD_BUTTON_META) {
        const el = els[meta.id];
        if (!el) continue;
        el.style.removeProperty('--item-scale');
        el.style.removeProperty('--joy-rest-x');
        el.style.removeProperty('--joy-rest-y');
        if (meta.id !== 'joy') {
          el.style.left = '';
          el.style.top = '';
          el.style.right = '';
          el.style.bottom = '';
          el.style.transform = '';
        }
      }
      return;
    }

    // Mirror joystick & look zones automatically if user moves MOVE to the right half!
    const joyPos = layout.joy;
    const leftHanded = Boolean(joyPos && joyPos.x > 0.5);
    if (moveZone && lookZone) {
      if (leftHanded) {
        moveZone.style.left = 'auto';
        moveZone.style.right = '0';
        lookZone.style.left = '0';
        lookZone.style.right = 'auto';
      } else {
        moveZone.style.left = '';
        moveZone.style.right = '';
        lookZone.style.left = '';
        lookZone.style.right = '';
      }
    }

    for (const meta of HUD_BUTTON_META) {
      const el = els[meta.id];
      const pos = layout[meta.id];
      if (!el || !pos) continue;
      el.style.setProperty('--item-scale', String(pos.scale));
      const halfW = (meta.baseW * this.settings.buttonScale * pos.scale) * 0.5;
      const halfH = (meta.baseH * this.settings.buttonScale * pos.scale) * 0.5;
      const cx = Math.max(halfW + 6, Math.min(vw - halfW - 6, pos.x * vw));
      const cy = Math.max(halfH + 6, Math.min(vh - halfH - 6, pos.y * vh));

      if (meta.id === 'joy' && moveZone) {
        const zoneLeft = leftHanded ? vw * 0.56 : 0;
        const zoneTop = vh * 0.24;
        const relX = Math.max(halfW * 0.5, Math.min(vw * 0.44 - halfW * 0.5, cx - zoneLeft));
        const relY = Math.max(halfH * 0.5, Math.min(vh * 0.76 - halfH * 0.5, cy - zoneTop));
        el.style.setProperty('--joy-rest-x', `${Math.round(relX)}px`);
        el.style.setProperty('--joy-rest-y', `${Math.round(relY)}px`);
      } else {
        el.style.left = `${Math.round(cx)}px`;
        el.style.top = `${Math.round(cy)}px`;
        el.style.right = 'auto';
        el.style.bottom = 'auto';
        el.style.transform = 'translate(-50%, -50%)';
      }
    }
  }

  private getInviteUrl(roomCode: string): string {
    if (this.serverInfo.mode === 'lan') {
      const ip = this.serverInfo.selectedLanIp;
      const port = this.serverInfo.port || Number(window.location.port || 3000);
      if (ip && ip !== 'localhost' && ip !== '127.0.0.1' && ip !== '0.0.0.0') {
        return `http://${ip}:${port}/?room=${roomCode}`;
      }
      return '';
    }
    const origin = this.serverInfo.publicOrigin || window.location.origin;
    return `${origin}/?room=${roomCode}`;
  }

  private showToast(msg: string, kind: ToastKind = 'info', ms = 3500): void {
    this.toastMsg = msg;
    this.toastKind = kind;
    this.toastEl.textContent = msg;
    this.toastEl.className = `toast ${kind}`;
    this.toastEl.classList.remove('hidden');
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.add('hidden');
    }, ms);
  }

  private handleServerMessage(msg: ServerMessage): void {
    switch (msg.t) {
      case 'error': {
        this.restoringSession = false;
        if (msg.code === 'ROOM_IDLE_WARNING') {
          this.showToast(msg.message, 'info', 10000);
          return;
        }
        if (msg.code === 'ROOM_EXPIRED' || msg.code === 'INVALID_SESSION' || msg.code === 'RECONNECT_EXPIRED') {
          this.leaveRoom(false);
        }
        this.showToast(msg.message, 'error', 5000);
        return;
      }

      case 'joined': {
        this.restoringSession = false;
        this.selfId = msg.selfId;
        this.room = msg.room;
        if (!this.network.offlineHost) {
          this.network.setReconnectAuth(msg.room.code, msg.reconnectToken);
          saveSession({
            roomCode: msg.room.code,
            token: msg.reconnectToken,
            mode: msg.mode,
            nickname: this.settings.nickname,
          });
        }
        this.resetMatchHud();
        this.engine?.resetInputStream();
        this.engine?.syncRoomState(msg.room, this.selfId);
        // Strip ?room= query param after joining cleanly
        if (!this.network.offlineHost && window.location.search.includes('room=')) {
          window.history.replaceState({}, '', window.location.pathname);
        }
        this.lastResult = null;
        this.showPauseMenu = false;
        this.screen =
          msg.room.phase === 'lobby' || msg.room.phase === 'loading'
            ? 'lobby'
            : msg.room.phase === 'ended'
            ? 'result'
            : 'playing';
        this.renderScreen();
        return;
      }

      case 'room_state': {
        const prevPhase = this.room?.phase;
        this.room = msg.room;
        this.engine?.syncRoomState(msg.room, this.selfId);
        if (msg.room.phase === 'lobby' || msg.room.phase === 'loading') {
          this.screen = 'lobby';
          this.showPauseMenu = false;
          this.showScoreboard = false;
          this.lastCountdownShown = 0;
        } else if (
          msg.room.phase === 'countdown' ||
          msg.room.phase === 'playing' ||
          msg.room.phase === 'sudden_death' ||
          msg.room.phase === 'paused'
        ) {
          this.screen = 'playing';
          if (prevPhase === 'lobby' || prevPhase === 'loading') {
            if (!this.isTouchActive()) {
              this.engine?.input.requestPointerLock();
            }
          }
        } else if (msg.room.phase === 'ended') {
          this.screen = 'result';
          this.showPauseMenu = false;
          this.showScoreboard = false;
        }
        this.renderScreen();
        return;
      }

      case 'match_loading': {
        this.resetMatchHud();
        this.engine?.audio.setMenuMusicActive(false);
        this.engine?.onMatchLoading(msg.matchId, msg.mode, msg.mapId, msg.teamSize);
        return;
      }

      case 'match_phase': {
        if (this.room) {
          this.room.phase = msg.phase;
          this.room.scores = msg.scores;
          this.room.timeLeftSec = msg.timeLeftSec;
          this.room.suddenDeathLeftSec = msg.suddenDeathLeftSec;
          this.room.countdownLeftSec = msg.countdownLeftSec ?? 0;
          this.room.pauseReason = msg.pauseReason;
          this.room.pauseLeftSec = msg.pauseLeftSec;
        }
        if (msg.phase === 'countdown' && msg.countdownLeftSec && msg.countdownLeftSec !== this.lastCountdownShown) {
          this.lastCountdownShown = msg.countdownLeftSec;
          this.engine?.audio.playCountdown(false);
        } else if (msg.phase === 'playing' && this.lastCountdownShown > 0) {
          this.lastCountdownShown = 0;
          this.engine?.audio.playCountdown(true);
        }
        return;
      }

      case 'snapshot': {
        this.engine?.onSnapshot(msg);
        return;
      }

      case 'shots': {
        this.engine?.onShots(msg.ev);
        return;
      }

      case 'hit_confirm': {
        const friendly = friendlyHit(this.room, this.selfId, msg.tid);
        this.combat.hit(msg, friendly, this.settings.reducedMotion);
        if (!friendly) this.engine?.audio.playHitConfirm(msg.hs, msg.kill);
        return;
      }

      case 'took_damage': {
        if (!this.engine) return;
        const { x, z } = this.engine.camera.position;
        const pan = this.combat.damage(msg, x, z, this.engine.input.yaw, this.settings.reducedMotion);
        const fatal = msg.dmg >= this.lastSelfHp && this.lastSelfHp > 0;
        this.engine?.audio.playDamage({
          headshot: msg.hs,
          fatal,
          pan,
          damage: msg.dmg,
        });
        return;
      }

      case 'kill_feed': {
        this.engine?.onElimination(msg.aid, msg.vid);
        if (msg.aid === this.selfId) this.combat.kill(msg);
        this.roundHud.kill(msg, this.room, this.selfId);
        return;
      }

      case 'match_result': {
        this.lastResult = msg.result;
        this.screen = 'result';
        this.showPauseMenu = false;
        this.showScoreboard = false;
        const myTeam = this.room?.players.find((p) => p.id === this.selfId)?.team;
        const didWin =
          msg.result.mode === 'ffa'
            ? msg.result.winnerPlayerId === this.selfId
            : msg.result.winner === myTeam;
        this.engine?.audio.playMatchEnd(didWin);
        this.engine?.setInMatchMode(false);
        this.renderScreen();
        return;
      }
    }
  }

  private renderModeBadge(): void {
    const isLan = this.serverInfo.mode === 'lan';
    const label = !this.serverInfoLoaded ? '...' : isLan ? 'LAN' : 'ONLINE';
    // Hide floating corner badge in lobby/playing so it never overlaps lobby header buttons on phones!
    this.modeBadgeWrap.classList.toggle('hidden', this.screen === 'playing' || this.screen === 'lobby');
    this.modeBadgeWrap.innerHTML = `
      <button class="mode-badge" id="btn-mode-info" type="button">
        <span class="mode-dot ${isLan ? '' : 'online'}"></span>
        ${label}
      </button>
      <button class="btn btn-sm" id="btn-open-settings" type="button" style="min-height:34px;font-size:13px;">Settings</button>
    `;
    document.getElementById('btn-mode-info')!.addEventListener('click', () => {
      this.showModePopover = !this.showModePopover;
      this.renderModePopover();
    });
    document.getElementById('btn-open-settings')!.addEventListener('click', () => {
      this.showSettings = true;
      this.renderSettings();
    });
    this.renderModePopover();
  }

  private renderModePopover(): void {
    if (!this.showModePopover || this.screen === 'playing') {
      this.modePopoverEl.classList.add('hidden');
      return;
    }
    const isLan = this.serverInfo.mode === 'lan';
    this.modePopoverEl.classList.remove('hidden');
    this.modePopoverEl.innerHTML = `
      <h4>${isLan ? 'Local LAN Host' : 'Online Cloud Host'}</h4>
      <p style="margin:0 0 8px;">${
        isLan
          ? 'Running offline on your local network. Friends on the same Wi-Fi or Ethernet connect directly with zero internet required.'
          : 'Running on an internet host. Friends in different houses connect over HTTPS / WSS. Local and online rooms are kept separate.'
      }</p>
      <p style="margin:0;color:var(--ivory-muted);font-size:12px;">${escapeHtml(this.serverInfo.otherHostHint)}</p>
      <p style="margin:8px 0 0;color:var(--ivory-muted);font-size:12px;">Rooms active: ${this.serverInfo.activeRooms} / ${this.serverInfo.maxRooms}</p>
    `;
  }

  private renderScreen(): void {
    this.network.setPingIntervalMs(this.screen === 'playing' ? ACTIVE_PING_INTERVAL_MS : PING_INTERVAL_MS);
    this.engine?.audio.setMenuMusicActive(this.screen === 'menu' || this.screen === 'lobby' || this.screen === 'result');
    this.renderModeBadge();
    this.hudLayer.classList.toggle('hidden', this.screen !== 'playing');
    this.hudLayer.classList.toggle('in-range', !!this.training);
    this.hudLayer.classList.toggle('endless', !!this.training?.endless);
    if (this.screen !== 'playing' && this.toastKind === 'loadout') this.toastEl.classList.add('hidden');
    this.renderPauseMenu();
    this.renderScoreboard();
    this.syncControlState();

    if (this.screen === 'playing') {
      this.overlayContainer.innerHTML = '';
      return;
    }
    if (this.screen === 'menu') {
      this.renderMenu();
      return;
    }
    if (this.screen === 'lobby' && this.room) {
      this.renderLobby(this.room);
      return;
    }
    if (this.screen === 'result' && this.lastResult) {
      this.renderResult(this.lastResult);
      return;
    }
  }

  private dismissBootSplash(immediate: boolean): void {
    if (this.bootSplashDismissed) return;
    const el = document.getElementById('boot-splash');
    if (!el) {
      this.bootSplashDismissed = true;
      return;
    }
    const minMs = immediate ? 0 : 280;
    const elapsed = performance.now() - this.bootStartedAt;
    const wait = Math.max(0, minMs - elapsed);
    this.bootSplashDismissed = true;
    window.setTimeout(() => {
      el.classList.add('is-leaving');
      window.setTimeout(() => el.remove(), 260);
    }, wait);
  }

  private renderMenu(): void {
    const mapCards = MAP_LIST.map((m) => {
      return `
        <button class="map-card ${this.selectedMenuMap === m.id ? 'active' : ''}" data-map="${m.id}" type="button">
          <img data-map-thumb="${m.id}" src="/map-previews/${m.id}.jpg" decoding="async" alt="${escapeHtml(m.name)}" />
          <div class="map-card-meta">
            <div class="map-card-name">${m.dockNumber} · ${escapeHtml(m.name)}</div>
            <div class="map-card-sub">${escapeHtml(m.subtitle)}</div>
          </div>
        </button>
      `;
    }).join('');

    const rightColumn = this.joinModeExpanded
      ? `<div class="menu-side-col menu-side-empty" aria-hidden="true"></div>`
      : `
          <div class="menu-side-col">
            <div style="display:flex;justify-content:space-between;align-items:baseline;">
              <span style="font-family:var(--font-display);font-size:15px;letter-spacing:0.12em;color:var(--ivory);">ARENAS</span>
              <span style="font-size:12px;color:var(--ivory-muted);">1v1–4v4 · FFA 2–8</span>
            </div>
            <div class="menu-preview-list">${mapCards}</div>
          </div>
        `;

    this.overlayContainer.innerHTML = `
      <div class="screen">
        <div class="menu-layout ${this.joinModeExpanded ? 'menu-layout-single' : ''}">
          <div class="panel">
            <div class="brand-mark">
              <span class="dock-pill">PORT 01–06</span>
              <span style="font-family:var(--font-display);letter-spacing:0.12em;font-size:13px;color:var(--ivory-muted);">COASTAL FPS</span>
            </div>
            <h1 class="brand-title">RUSH<span style="color:var(--orange);">POINT</span></h1>
            <p class="brand-sub">Fast low-poly coastal skirmishes for friends on laptops and phones.</p>

            <label class="field-label" for="input-nick">Nickname</label>
            <input id="input-nick" class="text-input" type="text" maxlength="16" placeholder="Enter your name" value="${escapeAttr(this.settings.nickname)}" autocomplete="nickname" />

            ${
              this.joinModeExpanded
                ? `
              <div style="margin-top:12px;">
                <label class="field-label" for="input-room-code">Room Code (6 characters)</label>
                <input id="input-room-code" class="text-input room-code-input" type="text" maxlength="6" placeholder="AB3CD4" value="${escapeAttr(this.pendingJoinCode)}" />
              </div>
              <div class="menu-actions">
                <button class="btn btn-primary" id="btn-do-join" type="button">Join Room</button>
                <button class="btn" id="btn-back-create" type="button">Create New</button>
              </div>
            `
                : `
              <div style="font-size:12px;color:var(--ivory-muted);margin-top:10px;">Pick mode, loadout, and match rules inside the lobby.</div>
              <div class="menu-actions">
                <button class="btn btn-primary" id="btn-create-room" type="button">Create Room</button>
                <button class="btn" id="btn-show-join" type="button">Join Room</button>
              </div>
            `
            }
            ${this.joinModeExpanded ? '' : `
              <div class="solo-actions">
                <button class="btn range-entry" id="btn-bots" type="button">
                  <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="14" rx="4"/><path d="M12 7V2m-2 0h4M8 11v4m8-4v4M9 18h6"/></svg>
                  Offline Bots
                </button>
                <button class="btn range-entry" id="btn-training" type="button">
                  <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 1v6m0 10v6M1 12h6m10 0h6"/></svg>
                  Training Range
                </button>
              </div>`}
          </div>

          ${rightColumn}
        </div>
      </div>
    `;

    const nickInput = document.getElementById('input-nick') as HTMLInputElement;
    document.getElementById('btn-bots')?.addEventListener('click', () => void this.enterBotMatch());
    document.getElementById('btn-training')?.addEventListener('click', () => void this.enterTraining());
    nickInput.addEventListener('input', () => {
      this.settings.nickname = nickInput.value;
      saveSettings(this.settings);
    });

    this.overlayContainer.querySelectorAll<HTMLButtonElement>('[data-map]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mId = btn.dataset.map as MapId;
        this.selectedMenuMap = mId;
        this.engine?.loadMap(mId, 4);
        this.renderMenu();
      });
    });

    const requireNick = (): string | null => {
      const cleaned = sanitizeNickname(nickInput.value);
      if (!cleaned) {
        this.showToast('Please enter a nickname (1–16 characters).', 'error');
        nickInput.focus();
        return null;
      }
      this.settings.nickname = cleaned;
      saveSettings(this.settings);
      return cleaned;
    };

    if (this.joinModeExpanded) {
      const codeInput = document.getElementById('input-room-code') as HTMLInputElement;
      codeInput.addEventListener('input', () => {
        this.pendingJoinCode = codeInput.value.toUpperCase();
      });
      document.getElementById('btn-back-create')!.addEventListener('click', () => {
        this.joinModeExpanded = false;
        this.renderMenu();
      });
      document.getElementById('btn-do-join')!.addEventListener('click', async (ev) => {
        if (this.menuBusy) return;
        const name = requireNick();
        if (!name) return;
        const code = normalizeRoomCode(codeInput.value);
        if (!code) {
          this.showToast('Enter a valid 6-character room code (no 0, O, 1, or I).', 'error');
          codeInput.focus();
          return;
        }
        const btn = ev.currentTarget as HTMLButtonElement;
        const origText = btn.textContent;
        this.menuBusy = true;
        btn.disabled = true;
        btn.textContent = 'Connecting...';
        this.engine?.audio.unlock();
        try {
          await this.network.connect();
          this.network.send({
            v: PROTOCOL_VERSION,
            t: 'join_room',
            code,
            name,
            primary: this.settings.primary,
          });
        } catch (err) {
          this.showToast((err as Error).message, 'error');
        } finally {
          this.menuBusy = false;
          if (btn.isConnected) {
            btn.disabled = false;
            btn.textContent = origText;
          }
        }
      });
      if (this.pendingJoinCode && !this.settings.nickname) {
        nickInput.focus();
      }
    } else {
      document.getElementById('btn-show-join')!.addEventListener('click', () => {
        this.joinModeExpanded = true;
        this.renderMenu();
      });
      document.getElementById('btn-create-room')!.addEventListener('click', async (ev) => {
        if (this.menuBusy) return;
        const name = requireNick();
        if (!name) return;
        const btn = ev.currentTarget as HTMLButtonElement;
        const origText = btn.textContent;
        this.menuBusy = true;
        btn.disabled = true;
        btn.textContent = 'Connecting...';
        this.engine?.audio.unlock();
        try {
          await this.network.connect();
          this.network.send({
            v: PROTOCOL_VERSION,
            t: 'create_room',
            name,
            mode: 'tdm',
            mapId: this.selectedMenuMap,
            teamSize: 1,
            primary: this.settings.primary,
            ffaRandomWeapons: false,
          });
        } catch (err) {
          this.showToast((err as Error).message, 'error');
        } finally {
          this.menuBusy = false;
          if (btn.isConnected) {
            btn.disabled = false;
            btn.textContent = origText;
          }
        }
      });
    }
  }

  private async enterBotMatch(): Promise<void> {
    if (!this.engine || this.menuBusy || this.restoringSession) return;
    this.menuBusy = true;
    this.engine.audio.unlock();
    try {
      const { OfflineHost } = await import('./offlineHost.js');
      if (this.screen !== 'menu') return;
      this.showModePopover = false;
      const host = new OfflineHost();
      this.network.playOffline(host);
      host.start(sanitizeNickname(this.settings.nickname) ?? 'Player', this.selectedMenuMap,
        this.settings.primary, event => this.handleServerMessage(event));
      this.network.send({ v: PROTOCOL_VERSION, t: 'set_bots', count: 'fill', difficulty: 'normal' });
    } catch (error) {
      if (this.network.offlineHost) this.leaveRoom(false);
      this.showToast('Unable to start offline play. ' + (error as Error).message, 'error');
    } finally {
      this.menuBusy = false;
    }
  }

  private async enterTraining(): Promise<void> {
    if (!this.engine || this.menuBusy || this.restoringSession) return;
    const previous = this.training;
    this.menuBusy = true;
    this.engine.audio.unlock();
    try {
      const { TrainingView } = await import('./trainingView.js');
      if (!previous && this.screen !== 'menu') return;
      if (!previous) this.network.close();
      const range = new TrainingView(previous?.player.primary ?? this.settings.primary, event => this.handleServerMessage(event));
      if (previous) {
        range.mode = previous.mode;
        range.endless = previous.endless;
        previous.dispose();
      }
      this.training = range;
      this.room = range.room.buildRoomState();
      this.selfId = range.player.id;
      this.showModePopover = this.showScoreboard = this.showPauseMenu = false;
      this.resetMatchHud();
      this.engine.scene.add(range.group);
      this.engine.setTraining(range);
      this.screen = 'playing';
      this.renderScreen();
      if (!this.isTouchActive()) this.engine.input.requestPointerLock();
    } catch (error) {
      if (this.training) this.leaveRoom(false);
      this.showToast('Unable to open training range. ' + (error as Error).message, 'error');
    } finally {
      this.menuBusy = false;
    }
  }

  private renderLobby(room: RoomStatePayload): void {
    const me = room.players.find((p) => p.id === this.selfId);
    const isOwner = room.ownerId === this.selfId;
    const isFfa = room.mode === 'ffa';
    const team0 = room.players.filter((p) => p.team === 0);
    const team1 = room.players.filter((p) => p.team === 1);
    const solo = !!this.network.offlineHost;
    const inviteUrl = solo ? '' : this.getInviteUrl(room.code);
    const allReady = room.players.every(p => p.ready || (solo && p.id === this.selfId));
    const connected = room.players.filter(p => p.connected).length;
    const canStart = isFfa
      ? isOwner && room.players.length >= 2 && room.players.length <= 8 && connected === room.players.length && allReady
      : isOwner &&
        room.players.length === room.teamSize * 2 &&
        connected === room.players.length &&
        team0.length === room.teamSize &&
        team1.length === room.teamSize &&
        allReady;

    const startButton = `<button class="btn btn-primary" id="btn-start-match" ${canStart && room.phase === 'lobby' ? '' : 'disabled'} type="button">Start Match</button>`;
    const renderFfaRoster = () => {
      const sorted = [...room.players].sort((a, b) => a.id - b.id);
      const rows: string[] = [];
      for (let i = 0; i < 8; i++) {
        const p = sorted[i];
        if (!p) {
          rows.push(`<div class="slot-row empty">Open slot (${i + 1}/8)</div>`);
        } else {
          const youTag = p.id === this.selfId ? ' <span style="opacity:.65;font-size:12px;">(You)</span>' : '';
          const ownerTag = !solo && p.isOwner ? '<span class="pill pill-owner">HOST</span>' : '';
          const statusTag = solo ? '' : !p.connected
            ? `<span class="pill" style="background:rgba(224,82,82,.3);color:#ffb0b0;">${p.reconnectLeftSec ?? 0}s</span>`
            : room.phase === 'loading'
            ? `<span class="pill ${p.loaded ? 'pill-ready' : 'pill-wait'}">${p.loaded ? 'LOADED' : 'LOADING'}</span>`
            : `<span class="pill ${p.ready ? 'pill-ready' : 'pill-wait'}">${p.ready ? 'READY' : 'WAIT'}</span>`;
          const pColor = FFA_COLORS[p.colorIndex % FFA_COLORS.length];
          rows.push(`
            <div class="slot-row ${!p.connected ? 'disconnected' : ''}" style="border-left:3px solid ${pColor.hex};">
              <div class="slot-name"><span style="width:10px;height:10px;border-radius:50%;background:${pColor.hex};display:inline-block;flex-shrink:0;" title="${pColor.name}"></span>${ownerTag} ${escapeHtml(p.name)}${youTag}</div>
              <div class="slot-meta">
                <span style="color:${pColor.hex};font-weight:600;">${pColor.name}</span>
                <span>${room.ffaRandomWeapons ? 'RANDOM' : WEAPONS[p.primary].shortName}</span>
                <span data-lobby-ping="${p.id}">${solo ? '' : p.bot ? 'AI' : p.connected ? `${p.id === this.selfId && this.network.rttMs > 0 ? this.network.rttMs : p.ping}ms` : 'DC'}</span>
                ${statusTag}
              </div>
            </div>
          `);
        }
      }
      return `
        <div class="team-col ffa-panel">
          <div class="team-col-head">
            <span>★ FREE-FOR-ALL PLAYERS</span>
            <span style="font-size:14px;">${sorted.length} / 8 (min 2)</span>
          </div>
          <div class="team-slots ffa-slots">${rows.join('')}</div>
        </div>
      `;
    };

    const renderTeamRows = (list: RoomStatePayload['players'], team: TeamId) => {
      const rows: string[] = [];
      for (let i = 0; i < room.teamSize; i++) {
        const p = list[i];
        if (!p) {
          rows.push(`<div class="slot-row empty">Open slot (${i + 1}/${room.teamSize})</div>`);
        } else {
          const youTag = p.id === this.selfId ? ' <span style="opacity:.65;font-size:12px;">(You)</span>' : '';
          const ownerTag = !solo && p.isOwner ? '<span class="pill pill-owner">HOST</span>' : '';
          const statusTag = solo ? '' : !p.connected
            ? `<span class="pill" style="background:rgba(224,82,82,.3);color:#ffb0b0;">${p.reconnectLeftSec ?? 0}s</span>`
            : room.phase === 'loading'
            ? `<span class="pill ${p.loaded ? 'pill-ready' : 'pill-wait'}">${p.loaded ? 'LOADED' : 'LOADING'}</span>`
            : `<span class="pill ${p.ready ? 'pill-ready' : 'pill-wait'}">${p.ready ? 'READY' : 'WAIT'}</span>`;
          rows.push(`
            <div class="slot-row ${!p.connected ? 'disconnected' : ''}">
              <div class="slot-name">${ownerTag} ${escapeHtml(p.name)}${youTag}</div>
              <div class="slot-meta">
                <span>${WEAPONS[p.primary].shortName}</span>
                <span data-lobby-ping="${p.id}">${solo ? '' : p.bot ? 'AI' : p.connected ? `${p.id === this.selfId && this.network.rttMs > 0 ? this.network.rttMs : p.ping}ms` : 'DC'}</span>
                ${statusTag}
              </div>
            </div>
          `);
        }
      }
      const canJoinTeam = me && me.team !== team && (list.length < room.teamSize || list.some(p => p.bot)) && room.phase === 'lobby';
      return `
        <div class="team-col ${team === 0 ? 'cyan' : 'amber'}">
          <div class="team-col-head">
            <span>${team === 0 ? '▲ CYAN' : '◆ AMBER'}</span>
            <span style="font-size:14px;">${list.length} / ${room.teamSize}</span>
          </div>
          <div class="team-slots">${rows.join('')}</div>
          ${
            canJoinTeam
              ? `<div style="padding:0 8px 8px;"><button class="btn btn-sm ${team === 0 ? 'btn-cyan' : 'btn-amber'}" style="width:100%;" data-switch-team="${team}" type="button">Join ${team === 0 ? 'Cyan' : 'Amber'}</button></div>`
              : ''
          }
        </div>
      `;
    };

    const lanSelector =
      this.serverInfo.mode === 'lan' && this.serverInfo.lanInterfaces.length > 1
        ? `
        <div style="width:100%;">
          <label class="field-label" for="sel-lan-ip" style="font-size:11px;">LAN Address (Host)</label>
          <select id="sel-lan-ip" class="select-input" style="min-height:34px;font-size:12px;">
            ${this.serverInfo.lanInterfaces
              .map(
                (i) =>
                  `<option value="${escapeAttr(i.address)}" ${i.address === this.serverInfo.selectedLanIp ? 'selected' : ''}>${escapeHtml(i.address)} (${escapeHtml(i.name)})</option>`
              )
              .join('')}
          </select>
        </div>
      `
        : '';

    this.overlayContainer.innerHTML = `
      <div class="screen">
        <div class="panel lobby-panel ${solo ? 'solo-lobby' : ''}">
          <div class="lobby-header">
            <div class="lobby-code-box">
              <div>
                <div class="field-label" style="margin:0;">${solo ? 'Offline' : 'Room Code'}</div>
                <div class="lobby-code">${solo ? 'BOTS' : room.code}</div>
              </div>
              <div style="border-left:1px solid var(--navy-line);padding-left:12px;">
                <div style="font-family:var(--font-display);font-size:20px;font-weight:700;">${escapeHtml(MAPS[room.mapId].name)}</div>
                <div style="font-size:12px;color:var(--ivory-muted);">${
                  isFfa
                    ? `Free-For-All (2–8) · First to ${room.targetScore} · 6:00${room.ffaRandomWeapons ? ' · <span style="color:var(--amber);font-weight:600;">Random Guns</span>' : ''}`
                    : `${room.teamSize}v${room.teamSize} · First to ${room.targetScore} · 6:00 · <span style="color:${room.friendlyFire ? '#ff9e9e' : 'inherit'};font-weight:${room.friendlyFire ? '600' : '400'};">FF ${room.friendlyFire ? 'ON' : 'OFF'}</span>`
                }</div>
              </div>
            </div>
            <div class="lobby-actions">
              ${solo ? '' : `<button class="mode-badge" id="btn-lobby-mode-info" type="button" style="min-height:36px;">
                <span class="mode-dot ${this.serverInfo.mode === 'lan' ? '' : 'online'}"></span>
                ${this.serverInfo.mode === 'lan' ? 'LAN' : 'ONLINE'}
              </button>`}
              <button class="btn btn-sm" id="btn-lobby-settings" type="button">Settings</button>
              ${!isFfa && isOwner && room.phase === 'lobby' ? `
                <button class="btn btn-sm" ${solo ? 'hidden' : ''} id="btn-auto-balance" type="button" ${room.players.length < 2 ? 'disabled' : ''}
                  title="Even out team sizes with the fewest moves">Auto-Balance</button>
                <button class="btn btn-sm" id="btn-shuffle-teams" type="button" ${connected < 2 ? 'disabled' : ''}
                  title="${connected < 2 ? 'Needs two connected players' : connected === 2 ? 'Swap sides or split the two players' : 'Randomize teammates and keep teams even'}">Shuffle Teams</button>
              ` : ''}
              <button class="btn btn-sm" id="btn-leave-room" type="button">Leave</button>
            </div>
          </div>

          <div class="lobby-grid ${isFfa ? 'ffa' : ''}">
            ${isFfa ? renderFfaRoster() : `${renderTeamRows(team0, 0)}${renderTeamRows(team1, 1)}`}
            ${solo ? `<div class="solo-settings">
              ${botControls(room, isOwner, true)}
              ${room.phase === 'loading' ? 'Loading arena…' : startButton}
            </div>` : `<div class="invite-box">
              ${
                inviteUrl
                  ? `<div class="qr-wrap">${renderQrSvg(inviteUrl)}</div>
                     <input class="invite-link-input" id="invite-link-input" type="text" readonly value="${escapeAttr(inviteUrl)}" />
                     <button class="btn btn-sm" id="btn-copy-link" style="width:100%;" type="button">Copy Invite Link</button>`
                  : `<div style="font-size:13px;color:#ffd180;text-align:center;">No LAN IPv4 address detected. Connect Wi-Fi/Ethernet and restart <code>npm run lan</code>.</div>`
              }
              ${lanSelector}
              <div style="font-size:11px;color:var(--ivory-muted);text-align:center;">
                ${this.serverInfo.mode === 'lan' ? 'Code works only on this LAN host.' : 'Code works only on this Online host.'}
              </div>
            </div>`}
          </div>

          <div class="lobby-controls">
            <div>
              <span class="field-label">Map ${isOwner ? '' : '(Host chooses)'}</span>
              <div class="menu-preview-list" style="margin-top:4px;display:grid;">
                ${MAP_LIST.map((m) => {
                  return `
                    <button class="map-card ${room.mapId === m.id ? 'active' : ''}" data-lobby-map="${m.id}" ${isOwner && room.phase === 'lobby' ? '' : 'disabled'} type="button">
                      <img data-map-thumb="${m.id}" src="/map-previews/${m.id}.jpg" decoding="async" alt="${escapeHtml(m.name)}" />
                      <div class="map-card-meta"><div class="map-card-name" style="font-size:13px;">${escapeHtml(m.name)}</div></div>
                    </button>
                  `;
                }).join('')}
              </div>
            </div>

            <div class="lobby-options">
              <div>
                <span class="field-label">Mode ${isOwner ? '' : '(Host chooses)'}</span>
                <div class="mode-strip" style="margin-top:0;">
                  <button class="chip ${!isFfa ? 'active' : ''}" data-lobby-mode="tdm" ${isOwner && room.phase === 'lobby' ? '' : 'disabled'} type="button">TEAM DM</button>
                  <button class="chip ${isFfa ? 'active' : ''}" data-lobby-mode="ffa" ${isOwner && room.phase === 'lobby' ? '' : 'disabled'} type="button">FREE-FOR-ALL</button>
                </div>
              </div>
              ${
                isFfa
                  ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
                      <span class="field-label" style="margin:0;">Random Weapons ${isOwner ? '' : '(Host)'}</span>
                      <button
                        class="chip ${room.ffaRandomWeapons ? 'active' : ''}"
                        id="btn-toggle-ffa-random"
                        style="min-width:92px;"
                        ${isOwner && room.phase === 'lobby' ? '' : 'disabled'}
                        type="button"
                      >${room.ffaRandomWeapons ? 'ON' : 'OFF'}</button>
                    </div>
                    <div style="font-size:11px;color:var(--ivory-muted);line-height:1.3;">${
                      room.ffaRandomWeapons
                        ? 'New random gun assigned to each player on spawn & every respawn.'
                        : 'Everyone vs everyone · 2–8 players · Safe random spawns.'
                    }</div>`
                  : `<div>
                      <span class="field-label">Team Size ${isOwner ? '' : '(Host chooses)'}</span>
                      <div class="size-strip">
                        ${([1, 2, 3, 4] as TeamSize[])
                          .map(
                            (sz) =>
                              `<button class="chip ${room.teamSize === sz ? 'active' : ''}" data-team-size="${sz}" ${isOwner && room.phase === 'lobby' ? '' : 'disabled'} type="button">${sz}v${sz}</button>`
                          )
                          .join('')}
                      </div>
                    </div>`
              }
              ${!solo && room.bots ? botControls(room, isOwner, false) : ''}
              <div>
                <span class="field-label">Primary Loadout ${isFfa && room.ffaRandomWeapons ? '(Random active)' : ''}</span>
                <div class="weapon-strip" style="margin-top:0;">
                  ${PRIMARY_WEAPONS.map(
                    (w) =>
                      `<button class="chip ${me?.primary === w ? 'active' : ''}" data-lobby-wep="${w}" ${isFfa && room.ffaRandomWeapons ? 'disabled' : ''} type="button">${WEAPONS[w].shortName}</button>`
                  ).join('')}
                </div>
              </div>
              ${
                isFfa
                  ? ''
                  : `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
                      <span class="field-label" style="margin:0;">Friendly Fire ${isOwner ? '' : '(Host)'}</span>
                      <button
                        class="chip ${room.friendlyFire ? 'chip-danger' : ''}"
                        id="btn-toggle-ff"
                        style="min-width:92px;"
                        ${isOwner && room.phase === 'lobby' ? '' : 'disabled'}
                        type="button"
                      >${room.friendlyFire ? 'ON' : 'OFF'}</button>
                    </div>`
              }
            </div>
          </div>

          ${solo ? '' : `<div class="lobby-footer">
            <div class="lobby-notice">${escapeHtml(
              room.notice ??
                (room.phase === 'loading'
                  ? 'Loading arena for all players...'
                  : isFfa
                  ? room.players.length < 2
                    ? 'Share the room code or QR link — need at least 2 players to start.'
                    : !allReady
                    ? 'Everyone click Ready Up so the host can start.'
                    : 'All players ready — host can start anytime!'
                  : room.players.length < room.teamSize * 2
                  ? `Share the room code or QR link — need ${room.teamSize * 2 - room.players.length} more player(s).`
                  : !allReady
                  ? 'Everyone click Ready Up so the host can start.'
                  : 'All players ready — host can start!')
            )}</div>
            <div style="display:flex;gap:10px;align-items:center;">
              <button class="btn btn-ready ${me?.ready ? 'active' : ''}" id="btn-toggle-ready" ${room.phase !== 'lobby' ? 'disabled' : ''} type="button">
                ${me?.ready ? '✓ Ready' : 'Ready Up'}
              </button>
              ${
                isOwner
                  ? startButton
                  : `<span style="font-size:13px;color:var(--ivory-muted);">Waiting for host to start</span>`
              }
            </div>
          </div>`}
        </div>
      </div>
    `;

    // Wire events
    document.getElementById('btn-leave-room')!.addEventListener('click', () => this.leaveRoom());
    document.getElementById('btn-lobby-mode-info')?.addEventListener('click', () => {
      this.showModePopover = !this.showModePopover;
      this.renderModePopover();
    });
    document.getElementById('btn-lobby-settings')?.addEventListener('click', () => {
      this.showSettings = true;
      this.renderSettings();
    });
    document.getElementById('btn-auto-balance')?.addEventListener('click', () => {
      this.network.send({ v: PROTOCOL_VERSION, t: 'auto_balance' });
    });
    document.getElementById('btn-shuffle-teams')?.addEventListener('click', () => {
      this.network.send({ v: PROTOCOL_VERSION, t: 'shuffle_teams' });
    });
    document.getElementById('btn-toggle-ff')?.addEventListener('click', () => {
      this.network.send({ v: PROTOCOL_VERSION, t: 'set_friendly_fire', enabled: !room.friendlyFire });
    });
    document.getElementById('btn-toggle-ffa-random')?.addEventListener('click', () => {
      this.network.send({ v: PROTOCOL_VERSION, t: 'set_ffa_random_weapons', enabled: !room.ffaRandomWeapons });
    });
    if (room.bots && isOwner) bindBotControls(this.overlayContainer, room.bots, settings => {
      this.network.send({ v: PROTOCOL_VERSION, t: 'set_bots', ...settings });
    });
    document.getElementById('btn-toggle-ready')?.addEventListener('click', () => {
      this.engine?.audio.unlock();
      this.network.send({ v: PROTOCOL_VERSION, t: 'set_ready', ready: !(me?.ready ?? false) });
    });
    document.getElementById('btn-start-match')?.addEventListener('click', () => {
      this.engine?.audio.unlock();
      if (solo) this.network.send({ v: PROTOCOL_VERSION, t: 'set_ready', ready: true });
      this.network.send({ v: PROTOCOL_VERSION, t: 'start_match' });
    });

    this.overlayContainer.querySelectorAll<HTMLButtonElement>('[data-lobby-mode]').forEach((b) => {
      b.addEventListener('click', () => {
        this.network.send({ v: PROTOCOL_VERSION, t: 'set_mode', mode: b.dataset.lobbyMode as GameMode });
      });
    });
    this.overlayContainer.querySelectorAll<HTMLButtonElement>('[data-switch-team]').forEach((b) => {
      b.addEventListener('click', () => {
        this.network.send({ v: PROTOCOL_VERSION, t: 'switch_team', team: Number(b.dataset.switchTeam) as TeamId });
      });
    });
    this.overlayContainer.querySelectorAll<HTMLButtonElement>('[data-lobby-map]').forEach((b) => {
      b.addEventListener('click', () => {
        this.network.send({ v: PROTOCOL_VERSION, t: 'set_map', mapId: b.dataset.lobbyMap as MapId });
      });
    });
    this.overlayContainer.querySelectorAll<HTMLButtonElement>('[data-team-size]').forEach((b) => {
      b.addEventListener('click', () => {
        this.network.send({ v: PROTOCOL_VERSION, t: 'set_team_size', teamSize: Number(b.dataset.teamSize) as TeamSize });
      });
    });
    this.overlayContainer.querySelectorAll<HTMLButtonElement>('[data-lobby-wep]').forEach((b) => {
      b.addEventListener('click', () => {
        const w = b.dataset.lobbyWep as PrimaryWeaponId;
        this.settings.primary = w;
        saveSettings(this.settings);
        this.network.send({ v: PROTOCOL_VERSION, t: 'set_primary', primary: w });
      });
    });

    document.getElementById('btn-copy-link')?.addEventListener('click', async () => {
      const inp = document.getElementById('invite-link-input') as HTMLInputElement;
      if (navigator.clipboard && window.isSecureContext) {
        try {
          await navigator.clipboard.writeText(inp.value);
          this.showToast('Invite link copied!', 'ok', 2000);
          return;
        } catch {
          // fall through to manual select
        }
      }
      inp.focus();
      inp.select();
      try {
        const ok = document.execCommand('copy');
        this.showToast(ok ? 'Invite link copied!' : 'Link selected — press Ctrl+C / Copy.', ok ? 'ok' : 'info', 3000);
      } catch {
        this.showToast('Link selected — press Ctrl+C / Copy.', 'info', 3000);
      }
    });

    document.getElementById('sel-lan-ip')?.addEventListener('change', async (e) => {
      const address = (e.target as HTMLSelectElement).value;
      try {
        const resp = await fetch('/api/lan-interface', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ address }),
        });
        if (resp.ok) {
          this.serverInfo.selectedLanIp = address;
          this.renderLobby(room);
          this.showToast(`Invite address updated to ${address}`, 'ok', 2500);
        } else {
          this.showToast('Only the host laptop can change the invite IP.', 'error');
        }
      } catch {
        this.showToast('Could not update LAN address.', 'error');
      }
    });
  }

  private renderResult(res: MatchResultPayload): void {
    const isOwner = this.room?.ownerId === this.selfId;
    this.overlayContainer.innerHTML = resultScreen(res, this.room, this.selfId);

    document.getElementById('btn-rematch')!.addEventListener('click', () => {
      this.network.send({ v: PROTOCOL_VERSION, t: 'rematch' });
      if (!isOwner) {
        this.showToast('Rematch vote sent to host!', 'ok', 2000);
      }
    });
    document.getElementById('btn-change-map')?.addEventListener('click', () => {
      this.network.send({ v: PROTOCOL_VERSION, t: 'change_map' });
    });
    document.getElementById('btn-res-leave')!.addEventListener('click', () => this.leaveRoom());
  }

  private patchLobbyPing(selfRtt: number): void {
    if (this.screen === 'lobby' && this.selfId) {
      const el = this.overlayContainer.querySelector<HTMLElement>(`[data-lobby-ping="${this.selfId}"]`);
      if (el && selfRtt > 0) {
        const text = `${selfRtt}ms`;
        if (el.textContent !== text) el.textContent = text;
      }
    }
  }

  private renderScoreboard(): void {
    if (!this.showScoreboard || !this.room || !this.engine || this.screen !== 'playing') {
      this.scoreboardOverlay.classList.add('hidden');
      return;
    }
    const markup = this.training?.summary() ?? liveBoard(this.room, this.selfId, this.engine.liveStats,
      this.boardScores ?? this.room.scores, this.network.rttMs);
    if (this.boardMarkup !== markup) {
      this.scoreboardOverlay.innerHTML = this.boardMarkup = markup;
    }
    this.scoreboardOverlay.classList.remove('hidden');
  }

  private renderPauseMenu(): void {
    if (!this.showPauseMenu || this.screen !== 'playing') {
      this.pauseOverlay.classList.add('hidden');
      return;
    }
    this.pauseOverlay.classList.remove('hidden');
    this.pauseOverlay.innerHTML = this.training?.menu() ?? `
      <div class="panel match-menu">
        <div class="match-kicker">${this.room ? modeLabel(this.room) + ' · ' + matchGoal(this.room) : 'Match menu'}</div>
        <h2>${this.room ? MAPS[this.room.mapId].name : 'Match menu'}</h2>
        <p>${this.network.offlineHost || this.room?.phase === 'paused' ? 'Match paused' : 'The match continues while this menu is open.'}</p>
        <div style="display:flex;flex-direction:column;gap:10px;">
          <button class="btn btn-primary" id="btn-pause-resume" type="button">Resume</button>
          <button class="btn" id="btn-pause-settings" type="button">Settings</button>
          <button class="btn" id="btn-pause-leave" type="button">Leave Match</button>
        </div>
      </div>
    `;
    const range = this.training;
    if (range) {
      document.getElementById('btn-range-restart')!.addEventListener('click', () => void this.enterTraining());
      this.pauseOverlay.querySelectorAll<HTMLButtonElement>('.range-row button').forEach(button => {
        button.addEventListener('click', () => {
          const { rangeWeapon, targetMode, rangeAmmo } = button.dataset;
          if (targetMode) {
            range.mode = targetMode as TargetMode;
            range.positionTargets();
          } else {
            if (rangeAmmo) range.endless = rangeAmmo === 'endless';
            range.equip((rangeWeapon as PrimaryWeaponId) ?? range.player.primary);
            this.engine!.input.slot = 0;
            this.hudLayer.classList.toggle('endless', range.endless);
          }
          this.renderPauseMenu();
        });
      });
    }
    document.getElementById('btn-pause-resume')!.addEventListener('click', () => {
      this.showPauseMenu = false;
      this.renderPauseMenu();
      this.syncControlState();
      if (!this.isTouchActive()) this.engine?.input.requestPointerLock();
    });
    document.getElementById('btn-pause-settings')!.addEventListener('click', () => {
      this.showSettings = true;
      this.renderSettings();
    });
    document.getElementById('btn-pause-leave')!.addEventListener('click', () => this.leaveRoom());
  }

  private renderSettings(): void {
    if (!this.showSettings) {
      this.settingsOverlay.classList.add('hidden');
      this.syncControlState();
      return;
    }
    this.settingsOverlay.classList.remove('hidden');
    this.syncControlState();
    const s = this.settings;

    this.settingsOverlay.innerHTML = `
      <div class="panel settings-panel">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <h2 style="margin:0;font-family:var(--font-display);font-size:30px;">SETTINGS</h2>
          <button class="btn btn-sm" id="btn-close-settings" type="button">Done</button>
        </div>
        <div class="settings-grid">
          <div class="settings-section-title">Audio &amp; Display</div>
          <div class="setting-row">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
              <label class="field-label" style="margin:0;">Volume: <span id="lbl-vol">${Math.round(s.volume * 100)}%</span></label>
              <button class="btn btn-sm" id="btn-test-sound" type="button" style="min-height:24px;padding:1px 8px;font-size:11px;">Test</button>
            </div>
            <input id="set-vol" type="range" min="0" max="1" step="0.05" value="${s.volume}" />
          </div>
          <div class="setting-row">
            <label class="field-label">FOV: <span id="lbl-fov">${s.fov}°</span></label>
            <input id="set-fov" type="range" min="65" max="100" step="1" value="${s.fov}" />
          </div>
          <div class="setting-row">
            <label class="field-label">Quality Preset</label>
            <select id="set-quality" class="select-input" style="min-height:36px;">
              <option value="low" ${s.quality === 'low' ? 'selected' : ''}>Low (fast / mobile)</option>
              <option value="medium" ${s.quality === 'medium' ? 'selected' : ''}>Medium (balanced)</option>
              <option value="high" ${s.quality === 'high' ? 'selected' : ''}>High (soft shadows)</option>
            </select>
          </div>
          <div class="setting-row">
            <label class="field-label" for="set-rs">Base Render Scale: <span id="lbl-rs">${Math.round(s.renderScale * 100)}%</span></label>
            <input id="set-rs" type="range" min="0.5" max="1" step="0.05" value="${s.renderScale}" />
          </div>
          <div class="setting-row setting-wide">
            <label class="field-label" for="set-fps">Match Frame Limit</label>
            <select id="set-fps" class="select-input" style="min-height:36px;">
              ${FRAME_LIMITS.map(limit =>
                `<option value="${limit}" ${s.frameLimit === limit ? 'selected' : ''}>${limit ? limit + ' FPS' : 'Auto (display rate)'}</option>`
              ).join('')}
            </select>
          </div>
          <div class="setting-row setting-wide">
            <label class="setting-check"><input id="set-adaptive" type="checkbox" ${s.adaptiveResolution ? 'checked' : ''} /> Adaptive Resolution</label>
            <span class="setting-hint">Adjusts 3D resolution to keep FPS steady and the HUD sharp.</span>
          </div>

          <div class="settings-section-title">Controls &amp; Sensitivity</div>
          <div class="setting-row">
            <label class="field-label">Input Device Mode</label>
            <select id="set-input" class="select-input" style="min-height:36px;">
              <option value="auto" ${s.inputMode === 'auto' ? 'selected' : ''}>Auto-detect</option>
              <option value="desktop" ${s.inputMode === 'desktop' ? 'selected' : ''}>Keyboard &amp; Mouse</option>
              <option value="touch" ${s.inputMode === 'touch' ? 'selected' : ''}>Touch Controls</option>
            </select>
          </div>
          <div class="setting-row">
            <label class="field-label">Mouse Sensitivity: <span id="lbl-sens">${s.sensitivity.toFixed(2)}</span></label>
            <input id="set-sens" type="range" min="0.25" max="3" step="0.05" value="${s.sensitivity}" />
          </div>
          <div class="setting-row">
            <label class="field-label">Touch Look Sens: <span id="lbl-tl">${s.touchLookSens.toFixed(2)}</span></label>
            <input id="set-tl" type="range" min="0.25" max="3" step="0.05" value="${s.touchLookSens}" />
          </div>
          <div class="setting-row">
            <label class="field-label">Touch Aim Sens: <span id="lbl-ta">${s.touchAimSens.toFixed(2)}</span></label>
            <input id="set-ta" type="range" min="0.2" max="3" step="0.05" value="${s.touchAimSens}" />
          </div>

          <div class="settings-section-title">Mobile Touch &amp; HUD</div>
          <div class="setting-row">
            <label class="field-label">Global Button Size: <span id="lbl-bs">${Math.round(s.buttonScale * 100)}%</span></label>
            <input id="set-bs" type="range" min="0.8" max="1.35" step="0.05" value="${s.buttonScale}" />
          </div>
          <div class="setting-row">
            <label class="field-label">Button Opacity: <span id="lbl-op">${Math.round(s.touchOpacity * 100)}%</span></label>
            <input id="set-op" type="range" min="0.35" max="1" step="0.05" value="${s.touchOpacity}" />
          </div>
          <div class="setting-row setting-wide">
            <label class="field-label">Aim Button Mode</label>
            <select id="set-aim-mode" class="select-input" style="min-height:36px;">
              <option value="tap" ${s.touchAimMode === 'tap' ? 'selected' : ''}>Tap (Toggle On / Off)</option>
              <option value="hold" ${s.touchAimMode === 'hold' ? 'selected' : ''}>Hold (Press &amp; Release)</option>
              <option value="mixed" ${s.touchAimMode === 'mixed' ? 'selected' : ''}>Mixed (Tap Toggle / Hold)</option>
            </select>
          </div>
          <div class="setting-row" style="grid-column: 1 / -1;flex-direction:row;flex-wrap:wrap;gap:10px 18px;align-items:center;">
            <label class="setting-check"><input id="set-left-fire" type="checkbox" ${s.leftFireButton ? 'checked' : ''} /> Left Fire (fixed)</label>
            <label class="setting-check"><input id="set-right-fire" type="checkbox" ${s.rightFireButton ? 'checked' : ''} /> Right Fire (aim + fire)</label>
            <label class="setting-check"><input id="set-menu-music" type="checkbox" ${s.menuMusic ? 'checked' : ''} /> Menu Music</label>
            <label class="setting-check"><input id="set-ambience" type="checkbox" ${s.mapAmbience ? 'checked' : ''} /> Map Ambience</label>
            <label class="setting-check"><input id="set-reduced" type="checkbox" ${s.reducedMotion ? 'checked' : ''} /> Reduced Motion</label>
            <label class="setting-check"><input id="set-perf" type="checkbox" ${s.showPerf ? 'checked' : ''} /> Show FPS &amp; Ping</label>
          </div>
        </div>
        <div class="settings-actions">
          <button class="btn btn-sm btn-accent" id="btn-customize-hud" type="button">Customize Touch HUD</button>
          <button class="btn btn-sm" id="btn-reset-settings" type="button">Reset Defaults</button>
        </div>
      </div>
    `;

    // Fast path for non-WebGL-resizing settings (no backbuffer reallocation during slider drags!)
    const applyUiOnly = () => {
      saveSettings(this.settings);
      document.documentElement.style.setProperty('--btn-scale', String(this.settings.buttonScale));
      document.documentElement.style.setProperty('--touch-opacity', String(this.settings.touchOpacity));
      this.engine?.applyAudioSettings();
      this.applyTouchHudLayout();
      this.syncControlState();
    };

    const applyGraphics = () => {
      saveSettings(this.settings);
      this.engine?.applyGraphicsSettings();
      this.engine?.applyAudioSettings();
      this.applyTouchHudLayout();
      this.syncControlState();
    };

    document.getElementById('btn-close-settings')!.addEventListener('click', () => {
      this.showSettings = false;
      this.renderSettings();
    });
    document.getElementById('btn-test-sound')!.addEventListener('click', () => {
      this.engine?.audio.setVolume(this.settings.volume);
      this.engine?.audio.playTestTone();
    });
    document.getElementById('btn-customize-hud')!.addEventListener('click', () => {
      this.openHudEditor();
    });
    document.getElementById('btn-reset-settings')!.addEventListener('click', () => {
      const keepNick = this.settings.nickname;
      const keepPrimary = this.settings.primary;
      this.settings = { ...defaultSettings(), nickname: keepNick, primary: keepPrimary };
      saveSettings(this.settings);
      document.documentElement.style.setProperty('--btn-scale', String(this.settings.buttonScale));
      document.documentElement.style.setProperty('--touch-opacity', String(this.settings.touchOpacity));
      this.engine?.applyGraphicsSettings();
      this.engine?.applyAudioSettings();
      this.applyTouchHudLayout();
      this.renderSettings();
      this.showToast('Settings reset to defaults.', 'info', 2200);
    });
    document.getElementById('set-vol')!.addEventListener('input', (e) => {
      this.settings.volume = Number((e.target as HTMLInputElement).value);
      document.getElementById('lbl-vol')!.textContent = `${Math.round(this.settings.volume * 100)}%`;
      applyUiOnly();
    });
    document.getElementById('set-vol')!.addEventListener('change', () => {
      if (this.settings.volume > 0.01) this.engine?.audio.playTestTone();
    });
    document.getElementById('set-fov')!.addEventListener('input', (e) => {
      this.settings.fov = Number((e.target as HTMLInputElement).value);
      document.getElementById('lbl-fov')!.textContent = `${this.settings.fov}°`;
      applyUiOnly();
    });
    document.getElementById('set-sens')!.addEventListener('input', (e) => {
      this.settings.sensitivity = Number((e.target as HTMLInputElement).value);
      document.getElementById('lbl-sens')!.textContent = this.settings.sensitivity.toFixed(2);
      applyUiOnly();
    });
    document.getElementById('set-rs')!.addEventListener('input', (e) => {
      this.settings.renderScale = Number((e.target as HTMLInputElement).value);
      document.getElementById('lbl-rs')!.textContent = `${Math.round(this.settings.renderScale * 100)}%`;
      applyGraphics();
    });
    document.getElementById('set-tl')!.addEventListener('input', (e) => {
      this.settings.touchLookSens = Number((e.target as HTMLInputElement).value);
      document.getElementById('lbl-tl')!.textContent = this.settings.touchLookSens.toFixed(2);
      applyUiOnly();
    });
    document.getElementById('set-ta')!.addEventListener('input', (e) => {
      this.settings.touchAimSens = Number((e.target as HTMLInputElement).value);
      document.getElementById('lbl-ta')!.textContent = this.settings.touchAimSens.toFixed(2);
      applyUiOnly();
    });
    document.getElementById('set-bs')!.addEventListener('input', (e) => {
      this.settings.buttonScale = Number((e.target as HTMLInputElement).value);
      document.getElementById('lbl-bs')!.textContent = `${Math.round(this.settings.buttonScale * 100)}%`;
      applyUiOnly();
    });
    document.getElementById('set-op')!.addEventListener('input', (e) => {
      this.settings.touchOpacity = Number((e.target as HTMLInputElement).value);
      document.getElementById('lbl-op')!.textContent = `${Math.round(this.settings.touchOpacity * 100)}%`;
      applyUiOnly();
    });
    document.getElementById('set-quality')!.addEventListener('change', (e) => {
      this.settings.quality = (e.target as HTMLSelectElement).value as QualityPreset;
      applyGraphics();
    });
    document.getElementById('set-fps')!.addEventListener('change', (e) => {
      this.settings.frameLimit = parseFrameLimit(Number((e.target as HTMLSelectElement).value));
      applyGraphics();
    });
    document.getElementById('set-adaptive')!.addEventListener('change', (e) => {
      this.settings.adaptiveResolution = (e.target as HTMLInputElement).checked;
      applyGraphics();
    });
    document.getElementById('set-aim-mode')!.addEventListener('change', (e) => {
      this.settings.touchAimMode = (e.target as HTMLSelectElement).value as TouchAimMode;
      applyUiOnly();
    });
    document.getElementById('set-input')!.addEventListener('change', (e) => {
      this.settings.inputMode = (e.target as HTMLSelectElement).value as InputModePref;
      applyUiOnly();
    });
    document.getElementById('set-left-fire')!.addEventListener('change', (e) => {
      this.settings.leftFireButton = (e.target as HTMLInputElement).checked;
      applyUiOnly();
    });
    document.getElementById('set-right-fire')!.addEventListener('change', (e) => {
      this.settings.rightFireButton = (e.target as HTMLInputElement).checked;
      applyUiOnly();
    });
    document.getElementById('set-menu-music')!.addEventListener('change', (e) => {
      this.settings.menuMusic = (e.target as HTMLInputElement).checked;
      applyUiOnly();
    });
    document.getElementById('set-ambience')!.addEventListener('change', (e) => {
      this.settings.mapAmbience = (e.target as HTMLInputElement).checked;
      applyUiOnly();
    });
    document.getElementById('set-reduced')!.addEventListener('change', (e) => {
      this.settings.reducedMotion = (e.target as HTMLInputElement).checked;
      applyUiOnly();
    });
    document.getElementById('set-perf')!.addEventListener('change', (e) => {
      this.settings.showPerf = (e.target as HTMLInputElement).checked;
      applyUiOnly();
    });
  }

  private openHudEditor(): void {
    const base = getDefaultHudLayout();
    const current = this.settings.hudLayout;
    const draft = {} as Record<HudButtonId, HudButtonPlacement>;
    for (const meta of HUD_BUTTON_META) {
      draft[meta.id] = current?.[meta.id] ? { ...current[meta.id]! } : { ...base[meta.id] };
    }
    this.editorDraft = draft;
    this.editorLeftFire = this.settings.leftFireButton;
    this.editorRightFire = this.settings.rightFireButton;
    this.editorAimMode = this.settings.touchAimMode;
    this.editorSelected = 'fireRight';
    this.showHudEditor = true;
    this.settingsOverlay.classList.add('hidden');
    this.hudEditorOverlay.classList.remove('hidden');
    this.syncControlState();
    this.renderHudEditor();
  }

  private closeHudEditor(save: boolean): void {
    if (save && this.editorDraft) {
      this.settings.hudLayout = this.editorDraft;
      this.settings.leftFireButton = this.editorLeftFire;
      this.settings.rightFireButton = this.editorRightFire;
      this.settings.touchAimMode = this.editorAimMode;
      saveSettings(this.settings);
      this.applyTouchHudLayout();
      if (this.showSettings) this.renderSettings();
      this.showToast(
        !this.editorLeftFire && !this.editorRightFire
          ? 'Saved — note: both fire buttons are OFF!'
          : 'Touch HUD layout saved.',
        !this.editorLeftFire && !this.editorRightFire ? 'info' : 'ok',
        2600
      );
    }
    this.showHudEditor = false;
    this.editorDraft = null;
    this.hudEditorOverlay.classList.add('hidden');
    this.hudEditorOverlay.innerHTML = '';
    if (this.showSettings) {
      this.settingsOverlay.classList.remove('hidden');
    }
    this.syncControlState();
  }

  private renderHudEditor(): void {
    if (!this.showHudEditor || !this.editorDraft) return;
    const draft = this.editorDraft;
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    const selMeta = HUD_BUTTON_META.find((m) => m.id === this.editorSelected) ?? HUD_BUTTON_META[1];
    const selPos = draft[selMeta.id];

    this.hudEditorOverlay.classList.toggle('show-grid', this.editorSnap);

    const itemsHtml = HUD_BUTTON_META.map((meta) => {
      const p = draft[meta.id];
      const w = Math.round(meta.baseW * this.settings.buttonScale * p.scale);
      const h = Math.round(meta.baseH * this.settings.buttonScale * p.scale);
      const cx = Math.max(w * 0.5 + 6, Math.min(vw - w * 0.5 - 6, p.x * vw));
      const cy = Math.max(h * 0.5 + 6, Math.min(vh - h * 0.5 - 6, p.y * vh));
      const isOff =
        (meta.id === 'fireLeft' && !this.editorLeftFire) ||
        (meta.id === 'fireRight' && !this.editorRightFire);
      const cls = [
        'hud-editor-item',
        meta.round ? 'round' : 'rect',
        meta.id === 'fireRight' || meta.id === 'fireLeft' ? 'fire' : '',
        meta.id === 'joy' ? 'joy' : '',
        isOff ? 'optional' : '',
        meta.id === this.editorSelected ? 'selected' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const sub = isOff
        ? 'OFF'
        : meta.id === 'fireRight'
        ? `AIM ${Math.round(p.scale * 100)}%`
        : meta.id === 'aim'
        ? `${this.editorAimMode.toUpperCase()} ${Math.round(p.scale * 100)}%`
        : `${Math.round(p.scale * 100)}%`;
      const fSize = Math.max(11, Math.round(13 * this.settings.buttonScale * p.scale));
      return `<div class="${cls}" data-hud-id="${meta.id}" style="left:${Math.round(cx)}px;top:${Math.round(cy)}px;width:${w}px;height:${h}px;font-size:${fSize}px;">
        <span>${meta.label}</span>
        <span class="hud-editor-sub">${sub}</span>
      </div>`;
    }).join('');

    const isFireSel = this.editorSelected === 'fireLeft' || this.editorSelected === 'fireRight';
    const isAimSel = this.editorSelected === 'aim';
    const selEnabled =
      this.editorSelected === 'fireLeft' ? this.editorLeftFire : this.editorRightFire;

    this.hudEditorOverlay.innerHTML = `
      <div class="hud-editor-bar" id="hud-editor-bar">
        <span class="hud-editor-bar-label" id="hud-ed-sel-label">DRAG: ${selMeta.label}</span>
        <button class="btn btn-sm ${isFireSel ? (selEnabled ? 'btn-accent' : 'chip-danger') : 'hidden'}" id="hud-ed-toggle-fire" type="button">${selMeta.label}: ${selEnabled ? 'ON' : 'OFF'}</button>
        <div class="hud-editor-aim-modes ${isAimSel ? '' : 'hidden'}" id="hud-ed-aim-modes" style="display:flex;gap:4px;align-items:center;">
          <button class="btn btn-sm ${this.editorAimMode === 'tap' ? 'btn-accent' : ''}" data-ed-aim-mode="tap" type="button">Tap</button>
          <button class="btn btn-sm ${this.editorAimMode === 'hold' ? 'btn-accent' : ''}" data-ed-aim-mode="hold" type="button">Hold</button>
          <button class="btn btn-sm ${this.editorAimMode === 'mixed' ? 'btn-accent' : ''}" data-ed-aim-mode="mixed" type="button">Mixed</button>
        </div>
        <div class="hud-editor-size-wrap">
          <span>Size</span>
          <input id="hud-ed-size" type="range" min="0.7" max="1.6" step="0.05" value="${selPos.scale}" />
          <span id="hud-ed-size-val">${Math.round(selPos.scale * 100)}%</span>
        </div>
        <button class="btn btn-sm ${this.editorSnap ? 'btn-accent' : ''}" id="hud-ed-snap" type="button">Snap: ${this.editorSnap ? 'ON' : 'OFF'}</button>
        <button class="btn btn-sm" id="hud-ed-reset" type="button">Reset</button>
        <button class="btn btn-sm" id="hud-ed-cancel" type="button">Cancel</button>
        <button class="btn btn-sm btn-primary" id="hud-ed-save" type="button">Save Layout</button>
      </div>
      ${itemsHtml}
    `;

    // Prevent clicks on toolbar from interfering with drag items
    const bar = document.getElementById('hud-editor-bar')!;
    bar.addEventListener('pointerdown', (e) => e.stopPropagation());

    const toggleFireBtn = document.getElementById('hud-ed-toggle-fire')!;
    toggleFireBtn.addEventListener('click', () => {
      if (this.editorSelected === 'fireLeft') this.editorLeftFire = !this.editorLeftFire;
      else if (this.editorSelected === 'fireRight') this.editorRightFire = !this.editorRightFire;
      this.renderHudEditor();
    });

    const aimModesWrap = document.getElementById('hud-ed-aim-modes')!;
    aimModesWrap.querySelectorAll<HTMLButtonElement>('[data-ed-aim-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.editorAimMode = btn.dataset.edAimMode as TouchAimMode;
        this.renderHudEditor();
      });
    });

    document.getElementById('hud-ed-snap')!.addEventListener('click', () => {
      this.editorSnap = !this.editorSnap;
      this.renderHudEditor();
    });
    document.getElementById('hud-ed-reset')!.addEventListener('click', () => {
      this.editorDraft = getDefaultHudLayout();
      this.editorLeftFire = false;
      this.editorRightFire = true;
      this.editorAimMode = 'tap';
      this.renderHudEditor();
    });
    document.getElementById('hud-ed-cancel')!.addEventListener('click', () => this.closeHudEditor(false));
    document.getElementById('hud-ed-save')!.addEventListener('click', () => this.closeHudEditor(true));

    const sizeSlider = document.getElementById('hud-ed-size') as HTMLInputElement;
    const sizeLbl = document.getElementById('hud-ed-size-val')!;
    sizeSlider.addEventListener('input', () => {
      if (!this.editorDraft) return;
      const val = Number(sizeSlider.value);
      this.editorDraft[this.editorSelected].scale = val;
      sizeLbl.textContent = `${Math.round(val * 100)}%`;
      const meta = HUD_BUTTON_META.find((m) => m.id === this.editorSelected)!;
      const el = this.hudEditorOverlay.querySelector<HTMLElement>(`[data-hud-id="${this.editorSelected}"]`);
      if (el) {
        const w = Math.round(meta.baseW * this.settings.buttonScale * val);
        const h = Math.round(meta.baseH * this.settings.buttonScale * val);
        el.style.width = `${w}px`;
        el.style.height = `${h}px`;
        el.style.fontSize = `${Math.max(11, Math.round(13 * this.settings.buttonScale * val))}px`;
        const subEl = el.querySelector('.hud-editor-sub');
        const isOff =
          (meta.id === 'fireLeft' && !this.editorLeftFire) ||
          (meta.id === 'fireRight' && !this.editorRightFire);
        if (subEl && !isOff) {
          subEl.textContent =
            meta.id === 'fireRight'
              ? `AIM ${Math.round(val * 100)}%`
              : meta.id === 'aim'
              ? `${this.editorAimMode.toUpperCase()} ${Math.round(val * 100)}%`
              : `${Math.round(val * 100)}%`;
        }
      }
    });

    // Bind smooth pointer drag-and-drop to every button item!
    this.hudEditorOverlay.querySelectorAll<HTMLElement>('[data-hud-id]').forEach((el) => {
      const id = el.dataset.hudId as HudButtonId;
      const meta = HUD_BUTTON_META.find((m) => m.id === id)!;
      let draggingId: number | null = null;
      let offsetX = 0;
      let offsetY = 0;

      el.addEventListener('pointerdown', (e) => {
        if (!this.editorDraft) return;
        e.preventDefault();
        e.stopPropagation();
        this.editorSelected = id;
        // Highlight selected immediately without recreating the dragged element mid-gesture!
        this.hudEditorOverlay.querySelectorAll('.hud-editor-item').forEach((n) => n.classList.remove('selected'));
        el.classList.add('selected');
        const sel = this.editorDraft[id];
        document.getElementById('hud-ed-sel-label')!.textContent = `DRAG: ${meta.label}`;
        const fireSelNow = id === 'fireLeft' || id === 'fireRight';
        toggleFireBtn.classList.toggle('hidden', !fireSelNow);
        aimModesWrap.classList.toggle('hidden', id !== 'aim');
        if (fireSelNow) {
          const on = id === 'fireLeft' ? this.editorLeftFire : this.editorRightFire;
          toggleFireBtn.textContent = `${meta.label}: ${on ? 'ON' : 'OFF'}`;
          toggleFireBtn.classList.toggle('btn-accent', on);
          toggleFireBtn.classList.toggle('chip-danger', !on);
        }
        sizeSlider.value = String(sel.scale);
        sizeLbl.textContent = `${Math.round(sel.scale * 100)}%`;

        draggingId = e.pointerId;
        try { el.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
        const rect = el.getBoundingClientRect();
        offsetX = e.clientX - (rect.left + rect.width * 0.5);
        offsetY = e.clientY - (rect.top + rect.height * 0.5);
      });

      el.addEventListener('pointermove', (e) => {
        if (e.pointerId !== draggingId || !this.editorDraft) return;
        e.preventDefault();
        const curW = Math.max(1, window.innerWidth);
        const curH = Math.max(1, window.innerHeight);
        const scale = this.editorDraft[id].scale;
        const halfW = (meta.baseW * this.settings.buttonScale * scale) * 0.5;
        const halfH = (meta.baseH * this.settings.buttonScale * scale) * 0.5;
        let nx = (e.clientX - offsetX) / curW;
        let ny = (e.clientY - offsetY) / curH;
        if (this.editorSnap) {
          nx = Math.round(nx / 0.02) * 0.02;
          ny = Math.round(ny / 0.02) * 0.02;
        }
        const cx = Math.max(halfW + 6, Math.min(curW - halfW - 6, nx * curW));
        const cy = Math.max(halfH + 6, Math.min(curH - halfH - 6, ny * curH));
        this.editorDraft[id].x = Math.max(0.03, Math.min(0.97, cx / curW));
        this.editorDraft[id].y = Math.max(0.04, Math.min(0.96, cy / curH));
        el.style.left = `${Math.round(cx)}px`;
        el.style.top = `${Math.round(cy)}px`;
      });

      const endDrag = (e: PointerEvent) => {
        if (e.pointerId === draggingId) {
          draggingId = null;
        }
      };
      el.addEventListener('pointerup', endDrag);
      el.addEventListener('pointercancel', endDrag);
      el.addEventListener('lostpointercapture', endDrag);
    });
  }

  private leaveRoom(notifyServer = true): void {
    this.restoringSession = false;
    if (this.training) {
      this.training.dispose();
      this.training = null;
      this.engine?.setTraining(null, this.selectedMenuMap);
    } else if (this.network.offlineHost) {
      this.network.close();
    } else {
      if (notifyServer) this.network.send({ v: PROTOCOL_VERSION, t: 'leave_room' });
      this.network.setReconnectAuth(null, null);
      clearSession();
    }
    this.room = null;
    this.lastResult = null;
    this.showPauseMenu = false;
    this.showScoreboard = false;
    this.resetMatchHud();
    this.screen = 'menu';
    this.engine?.setInMatchMode(false);
    this.renderScreen();
  }

  private resetMatchHud(): void {
    this.combat.reset();
    this.roundHud.reset();
    this.lastSelfHp = 100;
    this.lastHudAlive = false;
    this.lastHudPrimary = null;
    this.boardScores = null;
    this.nextBoardUpdate = 0;
  }

  private updateHud(d: HudFrameData): void {
    const refs = this.hudRefs;
    if (!refs || this.screen !== 'playing') return;
    const now = performance.now();
    this.boardScores = d.scores;
    this.training?.updateStats(this.hudLayer);
    if (this.room && this.engine) {
      this.roundHud.update(d, this.room, this.selfId, this.engine.liveStats, now);
    }
    refs.perf.classList.toggle('hidden', !this.settings.showPerf);
    if (this.settings.showPerf) {
      const size = this.settings.adaptiveResolution ? ` · ${this.canvas.width}×${this.canvas.height}` : '';
      const perfStr = `${d.fps || '…'} FPS${this.training || this.network.offlineHost ? '' : ' · ' + d.ping + ' ms'}${size}`;
      if (this.lastPerf !== perfStr) { this.lastPerf = perfStr; refs.perf.textContent = perfStr; }
    }
    if (this.showScoreboard && now >= this.nextBoardUpdate) {
      this.nextBoardUpdate = now + 250;
      this.renderScoreboard();
    }
    this.lastSelfHp = d.hp;
    if (
      d.mode === 'ffa' &&
      this.room?.ffaRandomWeapons &&
      d.alive &&
      (!this.lastHudAlive || (this.lastHudPrimary !== null && this.lastHudPrimary !== d.primaryId))
    ) {
      this.showToast(`Loadout: ${WEAPONS[d.primaryId].name}`, 'loadout');
    }
    this.lastHudAlive = d.alive;
    this.lastHudPrimary = d.alive ? d.primaryId : this.lastHudPrimary;

    // Use the same transition as the gun, including the first frames of zoom-out.
    refs.sniperScope.classList.toggle('hidden', !d.alive || !d.scoped);
    refs.crosshair.classList.toggle('ads', d.ads);
    refs.crosshair.classList.toggle('hidden', !d.alive || d.scoped || (d.weaponId !== 'sniper' && d.adsBlend >= 0.9));

    this.combat.update(now, this.engine?.input.yaw ?? 0);

    // Click-to-resume pointer lock hint on desktop (hidden while ADSing so sight picture stays unobstructed!)
    const showHint = !this.isTouchActive() && d.alive && !d.pointerLocked && !d.ads && !this.showPauseMenu && !this.showSettings;
    refs.resumeHint.classList.toggle('hidden', !showHint);
  }
}

function escapeAttr(s: string): string {
  return escapeHtml(s);
}

window.addEventListener('DOMContentLoaded', () => {
  new RushpointApp();
});
