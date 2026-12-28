import { MAPS } from '../shared/maps/index.js';
import type { RoomStatePayload, ServerMessage, WeaponId } from '../shared/types.js';
import { WEAPONS } from '../shared/weapons.js';
import type { GameEngine, HudFrameData } from './engine.js';
import { clockText, escapeHtml, matchGoal, modeLabel, playerColor } from './matchUi.js';

type Kill = Extract<ServerMessage, { t: 'kill_feed' }>;

// Keep the touch targets and their pointer handlers on the buttons.
const paths = {
  aim: 'M12 2v5m0 10v5M2 12h5m10 0h5M12 4a8 8 0 1 0 .01 0M12 12h.01',
  jump: 'M5 21h14M12 17V3m-6 6 6-6 6 6M6 15l6-6 6 6',
  crouch: 'M4 21h16M8 9l5-1 3 5 4 1M8 9l-3 6 9-1-3 6M15 3a2 2 0 1 0 .01 0',
  swap: 'M3 8h17l-4-4M21 16H4l4 4',
  reload: 'M20 9a8.5 8.5 0 1 0-1 8M20 3v6h-6M10 16v-5l2-3 2 3v5z',
  score: 'M4 19v-7h3v7zM10.5 19V5h3v14zM17 19V9h3v10z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  fire: 'M6 12h12M12 6v12M2 8V4h5m10 0h5v4M2 16v4h5m10 0h5v-4',
};

export function controlButton(action: keyof typeof paths | 'fire-left' | 'fire-right'): string {
  const key = action === 'fire-left' || action === 'fire-right' ? 'fire' : action;
  const label = key === 'score' ? 'Hold for scoreboard' : key.charAt(0).toUpperCase() + key.slice(1);
  return `<button type="button" aria-label="${label}" class="touch-btn touch-${action}${action === 'fire-left' ? ' hidden' : ''}" id="touch-${action}">
    <svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[key]}"/></svg>
    ${key === 'score' || key === 'menu' ? '' : `<span>${label}</span>`}
  </button>`;
}

export function ammoState(ammo: number, capacity: number, reloading: boolean): string {
  if (reloading) return 'reloading';
  if (ammo <= 0) return 'empty';
  return ammo <= Math.max(1, Math.floor(capacity * 0.2)) ? 'low' : 'ready';
}

const weaponPaths: Record<WeaponId, string> = {
  carbine: 'M1 4h6l2-2h9v2h8v2h5v2H17l2 5-4 1-2-6h-2l-1 5H7l1-6-7 3z',
  smg: 'M3 3h16l2 2h7v3h-8l-1 5h-3l1-5h-6l-1 6H6l1-7H3z',
  sniper: 'M0 5h7l2-2h2V1h8v2h-3v2h6v1h10v2H17v4h-4V8h-3l-2 5H5l1-5-6 3z',
  shotgun: 'M0 6l7-2h25v3H22v3h-9V7H9L0 12z',
  pistol: 'M5 2h20v5h-9v3h-4l-1 4H6l2-7H5zM13 7v2h2V7z',
};

export function feedItem(kill: Kill, room: RoomStatePayload | null, self: number): string {
  const a = playerColor(room, kill.aid, kill.aTeam);
  const v = playerColor(room, kill.vid, kill.vTeam);
  return `<span style="--accent:${a}">${escapeHtml(kill.aName)}</span>
    <svg viewBox="0 0 32 16" role="img" aria-label="${WEAPONS[kill.w].shortName}"><path fill-rule="evenodd" d="${weaponPaths[kill.w]}"/></svg>
    ${kill.hs ? '<b>HS</b>' : ''}${kill.tk ? '<b class="tk">TK</b>' : ''}
    <span style="--accent:${v}">${escapeHtml(kill.vName)}</span>${kill.vid === self ? '<i>YOU</i>' : ''}`;
}

export class RoundHud {
  private readonly score = document.getElementById('hud-top-bar')!;
  private readonly left = document.getElementById('hud-score-c')!;
  private readonly right = document.getElementById('hud-score-a')!;
  private readonly leftLabel = document.getElementById('hud-score-c-lbl')!;
  private readonly rightLabel = document.getElementById('hud-score-a-lbl')!;
  private readonly clock = document.getElementById('hud-clock')!;
  private readonly goal = document.getElementById('hud-goal')!;
  private readonly hp = document.getElementById('hud-hp')!;
  private readonly hpNum = document.getElementById('hud-hp-num')!;
  private readonly hpFill = document.getElementById('hud-hp-fill')!;
  private readonly shield = document.getElementById('hud-shield')!;
  private readonly ammo = document.getElementById('hud-ammo')!;
  private readonly ammoNum = document.getElementById('hud-ammo-num')!;
  private readonly ammoMax = document.getElementById('hud-ammo-max')!;
  private readonly weapon = document.getElementById('hud-wep-name')!;
  private readonly reload = document.getElementById('hud-reload-bar')!;
  private readonly reloadFill = document.getElementById('hud-reload-fill')!;
  private readonly reloadButton = document.getElementById('touch-reload')!;
  private readonly feed = document.getElementById('hud-killfeed')!;
  private readonly banner = document.getElementById('hud-center-banner')!;
  private readonly title = document.getElementById('hud-banner-title')!;
  private readonly count = document.getElementById('hud-banner-count')!;
  private readonly detail = document.getElementById('hud-banner-detail')!;
  private readonly expiry: number[] = [];
  private recap = '';
  private wasAlive = false;
  private lastTime = -1;
  private lastPhase = '';
  private lastHp = -1;
  private lastAmmo = -1;
  private lastWeapon?: WeaponId;
  private lastReload = -1;
  private lastLeft = -1;
  private lastRight = -1;

  reset(): void {
    this.expiry.length = 0;
    this.feed.replaceChildren();
    this.banner.hidden = true;
    this.wasAlive = false;
    this.recap = '';
    this.lastPhase = '';
    this.lastLeft = this.lastRight = -1;
  }

  kill(kill: Kill, room: RoomStatePayload | null, self: number): void {
    if (kill.vid === self) {
      const how = kill.tk ? 'Friendly fire' : kill.hs ? 'Headshot' : 'Eliminated';
      this.recap = `${how} · ${kill.aName} · ${WEAPONS[kill.w].shortName}`;
    }
    const item = document.createElement('div');
    const local = kill.vid === self ? ' against' : kill.aid === self ? ' own' : '';
    item.className = 'kf-item' + local;
    item.innerHTML = feedItem(kill, room, self);
    this.feed.prepend(item);
    this.expiry.push(performance.now() + 4800);
    if (this.expiry.length > 3) this.expireItem();
  }

  private expireItem(): void {
    this.expiry.shift();
    this.feed.lastElementChild?.remove();
  }

  private updateScore(d: HudFrameData, room: RoomStatePayload, self: number, stats: GameEngine['liveStats']): void {
    const sudden = d.phase === 'sudden_death';
    const seconds = sudden ? d.suddenDeathLeftSec : d.timeLeftSec;
    const phaseChanged = this.lastPhase !== d.phase;
    if (phaseChanged || seconds !== this.lastTime) {
      this.lastPhase = d.phase;
      this.lastTime = seconds;
      this.goal.textContent = sudden ? 'Sudden death' : `First to ${room.targetScore}`;
      this.clock.textContent = clockText(seconds);
      this.clock.classList.toggle('urgent', sudden || (d.phase === 'playing' && seconds <= 10));
    }

    const ffa = d.mode === 'ffa';
    const left = ffa ? d.selfKills : d.scores[0];
    const right = ffa ? d.scores[0] : d.scores[1];
    if (!phaseChanged && left === this.lastLeft && right === this.lastRight) return;
    this.lastLeft = left;
    this.lastRight = right;
    this.left.textContent = String(left);
    this.right.textContent = String(right);
    const me = room.players.find(p => p.id === self);
    this.leftLabel.textContent = ffa ? 'YOU' : '▲';
    this.rightLabel.textContent = ffa ? 'TOP' : '◆';
    this.score.classList.toggle('ffa', ffa);
    this.score.dataset.side = ffa || me?.team === 0 ? 'left' : 'right';
    this.score.style.setProperty('--left-color', playerColor(room, self, 0));
    const leader = ffa ? room.players.find(p => stats.get(p.id)?.kills === right) : null;
    this.score.style.setProperty('--right-color', leader ? playerColor(room, leader.id, 1) : 'var(--amber)');
    const target = Math.max(1, room.targetScore);
    this.score.style.setProperty('--left-progress', String(Math.min(1, left / target)));
    this.score.style.setProperty('--right-progress', String(Math.min(1, right / target)));
  }

  update(d: HudFrameData, room: RoomStatePayload, self: number, stats: GameEngine['liveStats'], now: number): void {
    this.updateScore(d, room, self, stats);
    if (this.lastHp !== d.hp) {
      this.lastHp = d.hp;
      this.hpNum.textContent = String(d.hp);
      this.hp.dataset.state = d.hp <= 25 ? 'critical' : d.hp <= 50 ? 'hurt' : 'healthy';
      this.hpFill.style.transform = `scaleX(${Math.max(0, Math.min(1, d.hp / 100))})`;
    }
    const protectedNow = d.spawnProtected && d.alive;
    if (this.shield.hidden === protectedNow) this.shield.hidden = !protectedNow;
    const pct = d.reloading ? d.reloadPct : -1;
    if (this.lastAmmo !== d.ammo || this.lastWeapon !== d.weaponId || this.lastReload !== pct) {
      const state = ammoState(d.ammo, d.maxAmmo, d.reloading);
      if (this.lastAmmo !== d.ammo) this.ammoNum.textContent = String(d.ammo);
      if (this.lastWeapon !== d.weaponId) {
        this.ammoMax.textContent = '/ ' + d.maxAmmo;
        this.weapon.textContent = WEAPONS[d.weaponId].shortName;
      }
      if (this.ammo.dataset.state !== state) {
        this.ammo.dataset.state = this.reloadButton.dataset.state = state;
        this.reload.classList.toggle('hidden', !d.reloading);
      }
      if (d.reloading) this.reloadFill.style.transform = `scaleX(${d.reloadPct / 100})`;
      this.lastWeapon = d.weaponId;
      this.lastAmmo = d.ammo;
      this.lastReload = pct;
    }
    while (this.expiry.length && this.expiry[0] <= now) this.expireItem();
    if (d.alive && !this.wasAlive) this.recap = '';
    this.wasAlive = d.alive;
    if (d.phase === 'countdown') {
      this.setBanner('countdown', MAPS[room.mapId].name, String(Math.max(1, room.countdownLeftSec)),
        `${modeLabel(room)} · ${matchGoal(room)}`);
    } else if (d.phase === 'paused') {
      this.setBanner('paused', 'Match paused', `${room.pauseLeftSec ?? 0}s`, room.pauseReason ?? 'Waiting for player');
    } else if (!d.alive && (d.phase === 'playing' || d.phase === 'sudden_death')) {
      const next = d.mode === 'ffa' && room.ffaRandomWeapons
        ? ' · Next ' + (d.nextPrimaryId ? WEAPONS[d.nextPrimaryId].shortName : 'random') : '';
      this.setBanner('respawn', this.recap || 'Eliminated', d.respawnSec.toFixed(1) + 's', 'Respawning' + next);
    } else if (!this.banner.hidden) {
      this.banner.hidden = true;
    }
  }

  private setBanner(kind: string, title: string, count: string, detail: string): void {
    if (this.banner.hidden) this.banner.hidden = false;
    if (this.banner.dataset.kind !== kind) this.banner.dataset.kind = kind;
    if (this.title.textContent !== title) this.title.textContent = title;
    if (this.count.textContent !== count) this.count.textContent = count;
    if (this.detail.textContent !== detail) this.detail.textContent = detail;
  }
}
