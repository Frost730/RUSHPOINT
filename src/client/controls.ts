import {
  INPUT_ADS,
  INPUT_CROUCH,
  INPUT_FIRE,
  INPUT_JUMP,
  INPUT_RELOAD,
  INPUT_SPRINT,
  MAX_PITCH,
  wrapAngle,
} from '../shared/constants.js';
import type { UserSettings } from './settings.js';

export interface SampledInput {
  mx: number;
  mz: number;
  yaw: number;
  pitch: number;
  flags: number;
  jEdge: number;
  rEdge: number;
  fEdge: number;
  slot: 0 | 1;
}

export interface TouchOverlayElements {
  root: HTMLElement;
  moveZone: HTMLElement;
  joyBase: HTMLElement;
  joyKnob: HTMLElement;
  lookZone: HTMLElement;
  fireRightBtn: HTMLElement;
  fireLeftBtn: HTMLElement;
  aimBtn: HTMLElement;
  jumpBtn: HTMLElement;
  reloadBtn: HTMLElement;
  crouchBtn: HTMLElement;
  swapBtn: HTMLElement;
  scoreBtn: HTMLElement;
}

export class InputController {
  private canvas: HTMLCanvasElement;
  private getSettings: () => UserSettings;
  private onScoreToggle: (show: boolean) => void;
  private onMenuToggle: () => void;
  private onPointerLockChange: (locked: boolean) => void;
  private onFirstGesture: () => void;
  private canStartFire: () => boolean;
  private onFirePress: () => void;

  private active = false;
  private touchModeActive = false;
  private pointerLocked = false;
  private pointerLockUnsupported = false;

  // View angles
  yaw = 0;
  pitch = 0;

  // Desktop states
  private keys = new Set<string>();
  private mouseFire = false;
  private mouseAds = false;
  private dragLookPointerId: number | null = null;
  private dragLookLastX = 0;
  private dragLookLastY = 0;

  // Touch multi-pointer states (each pointer ID tracked independently!)
  private joyPointerId: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private joyVecX = 0;
  private joyVecY = 0;
  private joySprint = false;

  private lookPointerId: number | null = null;
  private lookLastX = 0;
  private lookLastY = 0;

  private fireRightPointerId: number | null = null;
  private fireRightHeld = false;
  private fireRightLastX = 0;
  private fireRightLastY = 0;

  private fireLeftPointerId: number | null = null;

  private aimPointerId: number | null = null;
  private aimDownAt = 0;
  private aimWasOn = false;
  private aimLastX = 0;
  private aimLastY = 0;

  private touchAds = false;
  private touchCrouch = false;
  private scorePointerId: number | null = null;
  private scoreKeyHeld = false;

  // Edge counters (monotonic — guarantees exact single-shot handling!)
  jEdge = 0;
  rEdge = 0;
  fEdge = 0;
  slot: 0 | 1 = 0;

  private touchEls: TouchOverlayElements | null = null;
  private cleanups: Array<() => void> = [];

  constructor(opts: {
    canvas: HTMLCanvasElement;
    getSettings: () => UserSettings;
    onScoreToggle: (show: boolean) => void;
    onMenuToggle: () => void;
    onPointerLockChange: (locked: boolean) => void;
    onFirstGesture: () => void;
    canStartFire: () => boolean;
    onFirePress: () => void;
  }) {
    this.canvas = opts.canvas;
    this.getSettings = opts.getSettings;
    this.onScoreToggle = opts.onScoreToggle;
    this.onMenuToggle = opts.onMenuToggle;
    this.onPointerLockChange = opts.onPointerLockChange;
    this.onFirstGesture = opts.onFirstGesture;
    this.canStartFire = opts.canStartFire;
    this.onFirePress = opts.onFirePress;

    this.bindDesktopEvents();
    this.bindGlobalSafetyEvents();
  }

  private pressFire(): void {
    this.fEdge++;
    this.onFirePress();
  }

  attachTouchOverlay(els: TouchOverlayElements): void {
    this.touchEls = els;
    const maxRadius = 56;

    const add = (
      el: EventTarget,
      type: string,
      handler: EventListener,
      options?: AddEventListenerOptions
    ) => {
      el.addEventListener(type, handler, options);
      this.cleanups.push(() => el.removeEventListener(type, handler, options));
    };

    // Pointer events drive the controls, but Android WebView can still defer
    // timers and incoming messages while it waits for a possible scroll.
    // Claim the gesture at touchstart, only on the active gameplay overlay.
    add(els.root, 'touchstart', (event) => {
      if (this.active && this.touchModeActive && event.cancelable) event.preventDefault();
    }, { passive: false });

    const setJoyKnob = (dx: number, dy: number, sprinting: boolean) => {
      els.joyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
      els.joyBase.classList.toggle('sprinting', sprinting);
    };

    // Floating Left Joystick with outer-ring sprint
    add(els.moveZone, 'pointerdown', (ev) => {
      const e = ev as PointerEvent;
      if (!this.active || this.joyPointerId !== null) return;
      e.preventDefault();
      this.onFirstGesture();
      this.joyPointerId = e.pointerId;
      try { els.moveZone.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
      const rect = els.moveZone.getBoundingClientRect();
      this.joyOriginX = e.clientX;
      this.joyOriginY = e.clientY;
      els.joyBase.style.left = `${e.clientX - rect.left}px`;
      els.joyBase.style.top = `${e.clientY - rect.top}px`;
      els.joyBase.classList.add('active');
      this.joyVecX = 0;
      this.joyVecY = 0;
      this.joySprint = false;
      setJoyKnob(0, 0, false);
    });

    add(els.moveZone, 'pointermove', (ev) => {
      const e = ev as PointerEvent;
      if (e.pointerId !== this.joyPointerId) return;
      e.preventDefault();
      const dx = e.clientX - this.joyOriginX;
      const dy = e.clientY - this.joyOriginY;
      const dist = Math.hypot(dx, dy);
      const clamped = Math.min(maxRadius, dist);
      const scale = dist > 0.001 ? clamped / dist : 0;
      const kx = dx * scale;
      const ky = dy * scale;
      this.joyVecX = kx / maxRadius;
      this.joyVecY = -ky / maxRadius; // up on screen = forward (+Z)
      // Outer-ring sprint with hysteresis (prevents flickering near the edge of the ring!)
      if (this.joySprint) {
        this.joySprint = dist >= maxRadius * 0.68 && this.joyVecY > 0.22;
      } else {
        this.joySprint = dist >= maxRadius * 0.78 && this.joyVecY > 0.35;
      }
      setJoyKnob(kx, ky, this.joySprint);
    });

    const endJoy = (ev: Event) => {
      const e = ev as PointerEvent;
      if (e.pointerId !== this.joyPointerId) return;
      this.joyPointerId = null;
      this.joyVecX = 0;
      this.joyVecY = 0;
      this.joySprint = false;
      els.joyBase.classList.remove('active', 'sprinting');
      els.joyBase.style.left = '';
      els.joyBase.style.top = '';
      setJoyKnob(0, 0, false);
    };
    add(els.moveZone, 'pointerup', endJoy);
    add(els.moveZone, 'pointercancel', endJoy);
    add(els.moveZone, 'lostpointercapture', endJoy);

    // Right-side swipe to look
    add(els.lookZone, 'pointerdown', (ev) => {
      const e = ev as PointerEvent;
      if (!this.active || this.lookPointerId !== null) return;
      e.preventDefault();
      this.onFirstGesture();
      this.lookPointerId = e.pointerId;
      this.lookLastX = e.clientX;
      this.lookLastY = e.clientY;
      try { els.lookZone.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
    });
    add(els.lookZone, 'pointermove', (ev) => {
      const e = ev as PointerEvent;
      if (e.pointerId !== this.lookPointerId) return;
      e.preventDefault();
      const dx = e.clientX - this.lookLastX;
      const dy = e.clientY - this.lookLastY;
      this.lookLastX = e.clientX;
      this.lookLastY = e.clientY;
      this.applyTouchLookDelta(dx, dy);
    });
    const endLook = (ev: Event) => {
      const e = ev as PointerEvent;
      if (e.pointerId !== this.lookPointerId) return;
      this.lookPointerId = null;
    };
    add(els.lookZone, 'pointerup', endLook);
    add(els.lookZone, 'pointercancel', endLook);
    add(els.lookZone, 'lostpointercapture', endLook);

    // Large right FIRE button that ALSO drags to aim while firing!
    add(els.fireRightBtn, 'pointerdown', (ev) => {
      const e = ev as PointerEvent;
      if (!this.active) return;
      e.preventDefault();
      e.stopPropagation();
      this.onFirstGesture();
      this.fireRightPointerId = e.pointerId;
      this.fireRightLastX = e.clientX;
      this.fireRightLastY = e.clientY;
      // A countdown drag can aim. Only a press begun during play can fire,
      // even if the same finger stays down across the start of the round.
      this.fireRightHeld = this.canStartFire();
      if (this.fireRightHeld) {
        this.pressFire();
        els.fireRightBtn.classList.add('pressed');
      }
      try { els.fireRightBtn.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
    });
    add(els.fireRightBtn, 'pointermove', (ev) => {
      const e = ev as PointerEvent;
      if (e.pointerId !== this.fireRightPointerId) return;
      e.preventDefault();
      const dx = e.clientX - this.fireRightLastX;
      const dy = e.clientY - this.fireRightLastY;
      this.fireRightLastX = e.clientX;
      this.fireRightLastY = e.clientY;
      this.applyTouchLookDelta(dx, dy);
    });
    const endFireRight = (ev: Event) => {
      const e = ev as PointerEvent;
      if (e.pointerId !== this.fireRightPointerId) return;
      this.fireRightPointerId = null;
      this.fireRightHeld = false;
      els.fireRightBtn.classList.remove('pressed');
    };
    add(els.fireRightBtn, 'pointerup', endFireRight);
    add(els.fireRightBtn, 'pointercancel', endFireRight);
    add(els.fireRightBtn, 'lostpointercapture', endFireRight);

    // Optional left FIRE button (fire only — only right FIRE drags to aim while firing!)
    add(els.fireLeftBtn, 'pointerdown', (ev) => {
      const e = ev as PointerEvent;
      if (!this.active) return;
      e.preventDefault();
      e.stopPropagation();
      this.onFirstGesture();
      if (!this.canStartFire()) return;
      this.fireLeftPointerId = e.pointerId;
      this.pressFire();
      els.fireLeftBtn.classList.add('pressed');
      try { els.fireLeftBtn.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
    });
    const endFireLeft = (ev: Event) => {
      const e = ev as PointerEvent;
      if (e.pointerId !== this.fireLeftPointerId) return;
      this.fireLeftPointerId = null;
      els.fireLeftBtn.classList.remove('pressed');
    };
    add(els.fireLeftBtn, 'pointerup', endFireLeft);
    add(els.fireLeftBtn, 'pointercancel', endFireLeft);
    add(els.fireLeftBtn, 'lostpointercapture', endFireLeft);

    // Aim button — supports Tap (toggle), Hold (press & release), and Mixed (quick tap toggles, hold >= 260ms releases!)
    add(els.aimBtn, 'pointerdown', (ev) => {
      const e = ev as PointerEvent;
      if (!this.active || this.aimPointerId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      this.onFirstGesture();
      const mode = this.getSettings().touchAimMode;
      this.aimPointerId = e.pointerId;
      this.aimDownAt = performance.now();
      this.aimWasOn = this.touchAds;
      this.aimLastX = e.clientX;
      this.aimLastY = e.clientY;
      if (mode === 'tap') {
        this.touchAds = !this.touchAds;
      } else {
        this.touchAds = true;
      }
      els.aimBtn.classList.toggle('active', this.touchAds);
      try { els.aimBtn.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
    });
    add(els.aimBtn, 'pointermove', (ev) => {
      const e = ev as PointerEvent;
      if (e.pointerId !== this.aimPointerId) return;
      const mode = this.getSettings().touchAimMode;
      if (mode === 'tap') return;
      e.preventDefault();
      const dx = e.clientX - this.aimLastX;
      const dy = e.clientY - this.aimLastY;
      this.aimLastX = e.clientX;
      this.aimLastY = e.clientY;
      this.applyTouchLookDelta(dx, dy);
    });
    const endAim = (ev: Event) => {
      const e = ev as PointerEvent;
      if (e.pointerId !== this.aimPointerId) return;
      this.aimPointerId = null;
      const mode = this.getSettings().touchAimMode;
      if (mode === 'hold') {
        this.touchAds = false;
      } else if (mode === 'mixed') {
        const heldMs = performance.now() - this.aimDownAt;
        if (heldMs >= 260) {
          // Press-and-hold: release exits ADS
          this.touchAds = false;
        } else {
          // Quick tap: toggle relative to state before tap
          this.touchAds = !this.aimWasOn;
        }
      }
      els.aimBtn.classList.toggle('active', this.touchAds);
    };
    add(els.aimBtn, 'pointerup', endAim);
    add(els.aimBtn, 'pointercancel', endAim);
    add(els.aimBtn, 'lostpointercapture', endAim);

    // Jump button
    add(els.jumpBtn, 'pointerdown', (ev) => {
      const e = ev as PointerEvent;
      if (!this.active) return;
      e.preventDefault();
      e.stopPropagation();
      this.onFirstGesture();
      this.jEdge++;
      els.jumpBtn.classList.add('pressed');
    });
    const endJump = () => els.jumpBtn.classList.remove('pressed');
    add(els.jumpBtn, 'pointerup', endJump);
    add(els.jumpBtn, 'pointercancel', endJump);

    // Reload button
    add(els.reloadBtn, 'pointerdown', (ev) => {
      const e = ev as PointerEvent;
      if (!this.active) return;
      e.preventDefault();
      e.stopPropagation();
      this.onFirstGesture();
      this.rEdge++;
      els.reloadBtn.classList.add('pressed');
    });
    const endReload = () => els.reloadBtn.classList.remove('pressed');
    add(els.reloadBtn, 'pointerup', endReload);
    add(els.reloadBtn, 'pointercancel', endReload);

    // Crouch toggle button
    add(els.crouchBtn, 'pointerdown', (ev) => {
      const e = ev as PointerEvent;
      if (!this.active) return;
      e.preventDefault();
      e.stopPropagation();
      this.onFirstGesture();
      this.touchCrouch = !this.touchCrouch;
      els.crouchBtn.classList.toggle('active', this.touchCrouch);
    });

    // Switch weapon button
    add(els.swapBtn, 'pointerdown', (ev) => {
      const e = ev as PointerEvent;
      if (!this.active) return;
      e.preventDefault();
      e.stopPropagation();
      this.onFirstGesture();
      this.slot = this.slot === 0 ? 1 : 0;
    });

    // Scoreboard hold button
    add(els.scoreBtn, 'pointerdown', (ev) => {
      const e = ev as PointerEvent;
      if (!this.active || this.scorePointerId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      this.scorePointerId = e.pointerId;
      try { els.scoreBtn.setPointerCapture(e.pointerId); } catch { /* implicit touch capture */ }
      this.onScoreToggle(true);
    });
    const endScore = (ev: Event) => {
      if (this.scorePointerId === (ev as PointerEvent).pointerId) {
        this.scorePointerId = null;
        if (!this.scoreKeyHeld) this.onScoreToggle(false);
      }
    };
    add(els.scoreBtn, 'pointerup', endScore);
    add(els.scoreBtn, 'pointercancel', endScore);
    add(els.scoreBtn, 'lostpointercapture', endScore);
  }

  private applyTouchLookDelta(dx: number, dy: number): void {
    const s = this.getSettings();
    const isAds = this.touchAds || this.mouseAds;
    const sens = (isAds ? s.touchAimSens : s.touchLookSens) * 0.0052;
    this.yaw = wrapAngle(this.yaw - dx * sens);
    this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch - dy * sens));
  }

  applyGyroDelta(rawYawRad: number, rawPitchRad: number): void {
    if (!this.active || !this.touchModeActive) return;
    const s = this.getSettings();
    if (s.gyroMode === 'off') return;
    const isAds = this.touchAds || this.mouseAds;
    if (s.gyroMode === 'ads' && !isAds) return;
    const mult = isAds ? s.gyroAdsSens : s.gyroSens;
    this.yaw = wrapAngle(this.yaw + rawYawRad * mult);
    this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch + rawPitchRad * mult));
  }

  private bindDesktopEvents(): void {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!this.active) return;
      this.onFirstGesture();
      if (e.code === 'Tab') {
        e.preventDefault();
        if (this.scoreKeyHeld) return;
        this.scoreKeyHeld = true;
        this.onScoreToggle(true);
        return;
      }
      if (e.code === 'Escape') {
        // Release pointer lock first if locked; otherwise toggle menu
        if (document.pointerLockElement === this.canvas) {
          document.exitPointerLock?.();
        } else {
          this.onMenuToggle();
        }
        return;
      }
      // Avoid stealing keys while typing in an input
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
      const already = this.keys.has(e.code);
      this.keys.add(e.code);
      if (!already) {
        if (e.code === 'Space') this.jEdge++;
        else if (e.code === 'KeyR') this.rEdge++;
        else if (e.code === 'Digit1') this.slot = 0;
        else if (e.code === 'Digit2') this.slot = 1;
        else if (e.code === 'KeyQ') this.slot = this.slot === 0 ? 1 : 0;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
      if (e.code === 'Tab') {
        this.scoreKeyHeld = false;
        if (this.scorePointerId === null) this.onScoreToggle(false);
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!this.active || !this.pointerLocked) return;
      const s = this.getSettings();
      const adsMult = this.mouseAds ? 0.65 : 1.0;
      const sens = s.sensitivity * 0.0022 * adsMult;
      this.yaw = wrapAngle(this.yaw - e.movementX * sens);
      this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch - e.movementY * sens));
    };

    const onMouseDown = (e: MouseEvent) => {
      if (!this.active || this.touchModeActive) return;
      this.onFirstGesture();
      if (e.target !== this.canvas) return;
      if (!this.pointerLocked && !this.pointerLockUnsupported) {
        this.requestPointerLock();
      }
      if (e.button === 0 && this.canStartFire()) {
        this.mouseFire = true;
        this.pressFire();
      } else if (e.button === 2) {
        this.mouseAds = true;
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 0) this.mouseFire = false;
      else if (e.button === 2) this.mouseAds = false;
    };

    const onContextMenu = (e: MouseEvent) => {
      if (this.active && e.target === this.canvas) {
        e.preventDefault();
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (!this.active) return;
      if (Math.abs(e.deltaY) > 4) {
        this.slot = this.slot === 0 ? 1 : 0;
      }
    };

    // Drag-to-look fallback when pointer lock is unavailable or declined
    const onCanvasPointerDown = (e: PointerEvent) => {
      if (!this.active || this.touchModeActive || e.pointerType === 'touch') return;
      if (this.pointerLocked) return;
      if (e.button === 0 || e.button === 2) {
        this.dragLookPointerId = e.pointerId;
        this.dragLookLastX = e.clientX;
        this.dragLookLastY = e.clientY;
        try { this.canvas.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
      }
    };
    const onCanvasPointerMove = (e: PointerEvent) => {
      if (this.pointerLocked || e.pointerId !== this.dragLookPointerId) return;
      const dx = e.clientX - this.dragLookLastX;
      const dy = e.clientY - this.dragLookLastY;
      this.dragLookLastX = e.clientX;
      this.dragLookLastY = e.clientY;
      const s = this.getSettings();
      const adsMult = this.mouseAds ? 0.65 : 1.0;
      const sens = s.sensitivity * 0.0045 * adsMult;
      this.yaw = wrapAngle(this.yaw - dx * sens);
      this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch - dy * sens));
    };
    const onCanvasPointerUp = (e: PointerEvent) => {
      if (e.pointerId === this.dragLookPointerId) {
        this.dragLookPointerId = null;
      }
    };

    const onLockChange = () => {
      const locked = document.pointerLockElement === this.canvas;
      this.pointerLocked = locked;
      if (!locked) {
        this.mouseFire = false;
        this.mouseAds = false;
      }
      this.onPointerLockChange(locked);
    };
    const onLockError = () => {
      this.pointerLockUnsupported = true;
      this.pointerLocked = false;
      this.onPointerLockChange(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('wheel', onWheel, { passive: true });
    this.canvas.addEventListener('pointerdown', onCanvasPointerDown);
    this.canvas.addEventListener('pointermove', onCanvasPointerMove);
    this.canvas.addEventListener('pointerup', onCanvasPointerUp);
    this.canvas.addEventListener('pointercancel', onCanvasPointerUp);
    document.addEventListener('pointerlockchange', onLockChange);
    document.addEventListener('pointerlockerror', onLockError);

    this.cleanups.push(() => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('wheel', onWheel);
      this.canvas.removeEventListener('pointerdown', onCanvasPointerDown);
      this.canvas.removeEventListener('pointermove', onCanvasPointerMove);
      this.canvas.removeEventListener('pointerup', onCanvasPointerUp);
      this.canvas.removeEventListener('pointercancel', onCanvasPointerUp);
      document.removeEventListener('pointerlockchange', onLockChange);
      document.removeEventListener('pointerlockerror', onLockError);
    });
  }

  private bindGlobalSafetyEvents(): void {
    const clear = () => this.clearInputs();
    const onVis = () => {
      if (document.hidden) this.clearInputs();
    };
    window.addEventListener('blur', clear);
    document.addEventListener('visibilitychange', onVis);
    this.cleanups.push(() => {
      window.removeEventListener('blur', clear);
      document.removeEventListener('visibilitychange', onVis);
    });
  }

  setActive(active: boolean, touchMode: boolean): void {
    this.active = active;
    this.touchModeActive = touchMode;
    if (!active) {
      this.clearInputs();
      this.exitPointerLock();
    }
    if (this.touchEls) {
      this.touchEls.root.classList.toggle('hidden', !(active && touchMode));
    }
  }

  setOrientation(yaw: number, pitch = 0): void {
    this.yaw = wrapAngle(yaw);
    this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch));
  }

  addRecoilKick(pitchRad: number, yawRad: number): void {
    this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch + pitchRad));
    this.yaw = wrapAngle(this.yaw + yawRad);
  }

  requestPointerLock(): void {
    if (this.touchModeActive || !this.canvas.requestPointerLock) return;
    try {
      const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          this.pointerLockUnsupported = true;
        });
      }
    } catch {
      this.pointerLockUnsupported = true;
    }
  }

  exitPointerLock(): void {
    if (document.pointerLockElement === this.canvas) {
      try { document.exitPointerLock?.(); } catch { /* noop */ }
    }
  }

  isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  clearInputs(keepScoreboard = false): void {
    this.keys.clear();
    this.mouseFire = false;
    this.mouseAds = false;
    this.dragLookPointerId = null;
    this.joyPointerId = null;
    this.joyVecX = 0;
    this.joyVecY = 0;
    this.joySprint = false;
    this.lookPointerId = null;
    this.fireRightPointerId = null;
    this.fireRightHeld = false;
    this.fireLeftPointerId = null;
    this.aimPointerId = null;
    this.touchAds = false;
    this.touchCrouch = false;
    if (!keepScoreboard && (this.scorePointerId !== null || this.scoreKeyHeld)) {
      this.scoreKeyHeld = false;
      this.scorePointerId = null;
      this.onScoreToggle(false);
    }
    if (this.touchEls) {
      this.touchEls.joyBase.classList.remove('active', 'sprinting');
      this.touchEls.joyBase.style.left = '';
      this.touchEls.joyBase.style.top = '';
      this.touchEls.joyKnob.style.transform = 'translate(0px, 0px)';
      this.touchEls.fireRightBtn.classList.remove('pressed');
      this.touchEls.fireLeftBtn.classList.remove('pressed');
      this.touchEls.aimBtn.classList.remove('active');
      this.touchEls.crouchBtn.classList.remove('active');
      this.touchEls.jumpBtn.classList.remove('pressed');
      this.touchEls.reloadBtn.classList.remove('pressed');
    }
  }

  sample(): SampledInput {
    let mx = 0;
    let mz = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) mz += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) mz -= 1;

    // Combine with floating touch joystick
    if (this.joyPointerId !== null) {
      mx = this.joyVecX;
      mz = this.joyVecY;
    }

    // Normalize diagonals cleanly
    const mag = Math.hypot(mx, mz);
    if (mag > 1) {
      mx /= mag;
      mz /= mag;
    }

    let flags = 0;
    if (this.keys.has('Space')) flags |= INPUT_JUMP;
    if (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.joySprint) flags |= INPUT_SPRINT;
    if (this.keys.has('KeyC') || this.keys.has('ControlLeft') || this.touchCrouch) flags |= INPUT_CROUCH;
    if (this.mouseFire || this.fireRightHeld || this.fireLeftPointerId !== null) flags |= INPUT_FIRE;
    if (this.mouseAds || this.touchAds) flags |= INPUT_ADS;
    if (this.keys.has('KeyR')) flags |= INPUT_RELOAD;

    return {
      mx,
      mz,
      yaw: this.yaw,
      pitch: this.pitch,
      flags,
      jEdge: this.jEdge,
      rEdge: this.rEdge,
      fEdge: this.fEdge,
      slot: this.slot,
    };
  }

  dispose(): void {
    this.clearInputs();
    for (const fn of this.cleanups) fn();
    this.cleanups = [];
  }
}
