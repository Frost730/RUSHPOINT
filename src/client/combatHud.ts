import { uqPos } from '../shared/constants.js';
import type { RoomStatePayload, ServerMessage } from '../shared/types.js';

type Damage = Extract<ServerMessage, { t: 'took_damage' }>;
type Hit = Extract<ServerMessage, { t: 'hit_confirm' }>;
type Kill = Extract<ServerMessage, { t: 'kill_feed' }>;

export function friendlyHit(room: RoomStatePayload | null, self: number, target: number): boolean {
  if (!room?.friendlyFire || room.mode === 'ffa') return false;
  const team = room.players.find(p => p.id === self)?.team;
  return team !== undefined && room.players.some(p => p.id === target && p.team === team);
}

// Clockwise on screen from 12 o'clock. Keep the source bearing at impact,
// without following the attacker's movements after the shot.
export function damageBearing(dx: number, dz: number): number | null {
  return Math.hypot(dx, dz) < 0.1 ? null : Math.atan2(dx, -dz);
}

const arcLife = 850;
const flashLife = 240;
const pulseLife = 110;
const markerPath = 'M4 4l7 7 M29 29l7 7 M36 4l-7 7 M11 29l-7 7';

// Paint the soft edge once at low resolution. Only the opacity changes during a hit.
function makeVignette(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const depth = Math.min(width, height) * 0.18;
  const gradient = ctx.createLinearGradient(0, 0, 0, depth);
  gradient.addColorStop(0, 'rgba(224,60,49,0.54)');
  gradient.addColorStop(0.45, 'rgba(224,60,49,0.16)');
  gradient.addColorStop(1, 'rgba(224,60,49,0)');
  ctx.fillStyle = gradient;
  for (let i = 0; i < 4; i++) {
    const length = i % 2 === 0 ? width : height;
    ctx.fillRect(0, 0, length, depth);
    ctx.translate(length, 0);
    ctx.rotate(Math.PI / 2);
  }
  return canvas;
}

export class CombatHud {
  private readonly marker: HTMLElement;
  private readonly flash: CanvasRenderingContext2D;
  private readonly directions: CanvasRenderingContext2D;
  private readonly arcPath = new Path2D('M2 22Q50 -7 98 22Q50 5 2 22Z');
  private readonly arrowPath = new Path2D('M42 15L50 10L58 15L50 22Z');
  private readonly vignette = makeVignette(192, 108);
  private readonly notice: HTMLElement;
  private readonly label: HTMLElement;
  private readonly victim: HTMLElement;
  private readonly arcs = Array.from({ length: 3 }, () => ({ source: -1, bearing: 0, until: 0 }));
  private arcsUntil = 0;
  private markerUntil = 0;
  private markerRank = 0;
  private flashUntil = 0;
  private strength = 0;
  private noticeUntil = 0;
  private pulseUntil = 0;
  private pulseSize = 0;

  constructor(root: HTMLElement) {
    root.innerHTML = `
      <div id="hud-hit-marker" class="hit-marker">
        <svg viewBox="0 0 40 40" fill="none">
          <path class="marker-edge" d="${markerPath}"/>
          <path d="${markerPath}"/>
          <path class="head-tick" d="M14 7l6-4 6 4"/>
          <path class="kill-ticks" d="M4 10l5 5 M36 10l-5 5 M4 30l5-5 M36 30l-5-5"/>
        </svg>
      </div>
      <canvas class="damage-vignette" id="hud-dmg-vig" width="192" height="108" aria-hidden="true"></canvas>
      <canvas class="damage-dir" id="hud-dmg-dir" width="400" height="400" aria-hidden="true"></canvas>
      <div class="kill-confirm" id="hud-kill-confirm" role="status">
        <strong></strong><span></span>
      </div>`;
    this.marker = root.querySelector('#hud-hit-marker')!;
    // Small CPU-backed surfaces avoid first-use GPU work for the shadow and rotating SVGs.
    this.flash = root.querySelector<HTMLCanvasElement>('#hud-dmg-vig')!.getContext('2d', { willReadFrequently: true })!;
    this.directions = root.querySelector<HTMLCanvasElement>('#hud-dmg-dir')!.getContext('2d', { willReadFrequently: true })!;
    this.notice = root.querySelector('#hud-kill-confirm')!;
    this.label = this.notice.querySelector('strong')!;
    this.victim = this.notice.querySelector('span')!;
  }

  hit(hit: Hit, friendly: boolean, reduced: boolean): void {
    const now = performance.now();
    // A shotgun can confirm several targets in one tick. Keep the strongest cue.
    const rank = (hit.kill ? 2 : 0) + Number(hit.hs);
    if (now < this.markerUntil && rank < this.markerRank) return;
    this.markerRank = rank;
    this.markerUntil = now + (hit.kill ? 290 : hit.hs ? 215 : 145);
    this.marker.className = `hit-marker show${hit.hs ? ' hs' : ''}${hit.kill ? ' kill' : ''}${friendly ? ' friendly' : ''}`;
    // Resize just the small SVG in the existing HUD loop. Promoting it to an
    // animated compositor layer stalls the first hit on some GPU drivers.
    this.pulseUntil = reduced ? 0 : now + pulseLife;
    this.pulseSize = reduced ? 0 : hit.kill ? 0.4 : 0.2;
    this.marker.style.setProperty('--pulse', String(1 + this.pulseSize));
  }

  kill(kill: Kill): void {
    this.label.textContent = kill.tk ? 'TEAM KILL' : kill.hs ? 'HEADSHOT' : 'ELIMINATED';
    this.victim.textContent = kill.vName;
    this.notice.className = 'kill-confirm show' + (kill.tk ? ' friendly' : kill.hs ? ' hs' : '');
    this.noticeUntil = performance.now() + 1350;
  }

  damage(hit: Damage, x: number, z: number, yaw: number, reduced: boolean): number {
    const now = performance.now();
    this.flashUntil = now + flashLife;
    this.strength = Math.min(1, 0.32 + hit.dmg / 100) * (reduced ? 0.48 : 1);
    const bearing = damageBearing(uqPos(hit.fx) - x, uqPos(hit.fz) - z);
    if (bearing === null) return 0;
    const arc = this.arcs.find(a => a.source === hit.aid) ??
      this.arcs.reduce((oldest, a) => a.until < oldest.until ? a : oldest);
    arc.source = hit.aid;
    arc.bearing = bearing;
    this.arcsUntil = arc.until = now + arcLife;
    return Math.sin(bearing + yaw) * 0.5;
  }

  update(now: number, yaw: number): void {
    if (this.pulseUntil) {
      const remaining = Math.max(0, this.pulseUntil - now) / pulseLife;
      this.marker.style.setProperty('--pulse', String(1 + this.pulseSize * remaining * remaining));
      if (!remaining) this.pulseUntil = 0;
    }
    if (this.markerUntil && now >= this.markerUntil) {
      this.marker.className = 'hit-marker';
      this.markerUntil = 0;
    }
    if (this.noticeUntil && now >= this.noticeUntil) {
      this.notice.className = 'kill-confirm';
      this.noticeUntil = 0;
    }
    if (this.flashUntil) {
      this.flash.clearRect(0, 0, this.vignette.width, this.vignette.height);
      if (now >= this.flashUntil) this.flashUntil = 0;
      else {
        this.flash.globalAlpha = this.strength * (this.flashUntil - now) / flashLife;
        this.flash.drawImage(this.vignette, 0, 0);
      }
    }
    if (!this.arcsUntil) return;
    const ctx = this.directions;
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    if (now >= this.arcsUntil) {
      this.arcsUntil = 0;
      return;
    }
    for (const arc of this.arcs) {
      if (now >= arc.until) continue;
      const remaining = (arc.until - now) / arcLife;
      ctx.save();
      ctx.globalAlpha = Math.min(1, remaining * 2);
      ctx.translate(200, 200);
      ctx.rotate(arc.bearing + yaw);
      // Keep the original 100 × 24 arrow at 55% of the indicator diameter.
      ctx.scale(2.2, 2.2);
      ctx.translate(-50, -90);
      ctx.fillStyle = '#ff5346';
      ctx.fill(this.arcPath);
      ctx.fillStyle = '#fff1cc';
      ctx.fill(this.arrowPath);
      ctx.restore();
    }
  }

  reset(): void {
    for (const arc of this.arcs) arc.until = 0;
    this.update(Infinity, 0);
  }
}
