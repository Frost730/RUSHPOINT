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
const markerPath = 'M4 4l7 7 M29 29l7 7 M36 4l-7 7 M11 29l-7 7';

export class CombatHud {
  private readonly marker: HTMLElement;
  private readonly flash: HTMLElement;
  private readonly notice: HTMLElement;
  private readonly label: HTMLElement;
  private readonly victim: HTMLElement;
  private readonly arcs: { el: HTMLElement; source: number; bearing: number; until: number }[];
  private markerUntil = 0;
  private markerRank = 0;
  private flashUntil = 0;
  private strength = 0;
  private noticeUntil = 0;
  private pulse?: Animation;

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
      <div class="damage-vignette" id="hud-dmg-vig"></div>
      <div id="hud-dmg-dir"></div>
      <div class="kill-confirm" id="hud-kill-confirm" role="status">
        <strong></strong><span></span>
      </div>`;
    this.marker = root.querySelector('#hud-hit-marker')!;
    this.flash = root.querySelector('#hud-dmg-vig')!;
    this.notice = root.querySelector('#hud-kill-confirm')!;
    this.label = this.notice.querySelector('strong')!;
    this.victim = this.notice.querySelector('span')!;
    const directions = root.querySelector('#hud-dmg-dir')!;
    this.arcs = Array.from({ length: 3 }, () => {
      const el = document.createElement('div');
      el.className = 'damage-dir';
      el.innerHTML = `<svg viewBox="0 0 100 24">
        <path d="M2 22Q50 -7 98 22Q50 5 2 22Z"/>
        <path d="M42 15L50 10L58 15L50 22Z" fill="#fff1cc"/>
      </svg>`;
      directions.append(el);
      return { el, source: -1, bearing: 0, until: 0 };
    });
  }

  hit(hit: Hit, friendly: boolean, reduced: boolean): void {
    const now = performance.now();
    // A shotgun can confirm several targets in one tick. Keep the strongest cue.
    const rank = (hit.kill ? 2 : 0) + Number(hit.hs);
    if (now < this.markerUntil && rank < this.markerRank) return;
    this.markerRank = rank;
    this.markerUntil = now + (hit.kill ? 290 : hit.hs ? 215 : 145);
    this.marker.className = `hit-marker show${hit.hs ? ' hs' : ''}${hit.kill ? ' kill' : ''}${friendly ? ' friendly' : ''}`;
    this.pulse?.cancel();
    if (!reduced) {
      this.pulse = this.marker.animate([{ scale: hit.kill ? 1.4 : 1.2 }, { scale: 1 }], { duration: 110, easing: 'ease-out' });
    }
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
    arc.until = now + arcLife;
    return Math.sin(bearing + yaw) * 0.5;
  }

  update(now: number, yaw: number): void {
    if (this.markerUntil && now >= this.markerUntil) {
      this.marker.className = 'hit-marker';
      this.markerUntil = 0;
    }
    if (this.noticeUntil && now >= this.noticeUntil) {
      this.notice.className = 'kill-confirm';
      this.noticeUntil = 0;
    }
    if (this.flashUntil) {
      this.flash.style.opacity = String(this.strength * Math.max(0, this.flashUntil - now) / flashLife);
      if (now >= this.flashUntil) this.flashUntil = 0;
    }
    for (const arc of this.arcs) {
      if (!arc.until) continue;
      const remaining = (arc.until - now) / arcLife;
      arc.el.style.opacity = String(Math.max(0, Math.min(1, remaining * 2)));
      if (remaining <= 0) arc.until = 0;
      else arc.el.style.transform = `rotate(${arc.bearing + yaw}rad)`;
    }
  }

  reset(): void {
    this.pulse?.cancel();
    this.update(Infinity, 0);
  }
}
