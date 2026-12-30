import {
  INPUT_ADS, INPUT_FIRE, INPUT_RELOAD, INPUT_SPRINT, MAX_PITCH, wrapAngle,
} from '../shared/constants.js';
import { isSmallTeamSize } from '../shared/maps/index.js';
import { getEyeHeight, hasLineOfSight, type CompiledMap } from '../shared/physics.js';
import type { BotDifficulty, GameMode } from '../shared/types.js';
import { WEAPONS } from '../shared/weapons.js';
import { BotNavigation, type Point } from './botNavigation.js';
import type { ServerPlayer } from './room.js';

// Difficulty affects perception and decisions, never damage, health or weapon stats.
const SKILL = {
  easy:   { reaction: 0.62, turn: 2.7, error: 0.061, scan: 6, speed: 0.68, burst: 0.34, rest: 0.48 },
  normal: { reaction: 0.35, turn: 4.1, error: 0.030, scan: 4, speed: 0.85, burst: 0.55, rest: 0.28 },
  hard:   { reaction: 0.21, turn: 5.8, error: 0.014, scan: 3, speed: 1.00, burst: 0.76, rest: 0.16 },
};

const clamp = (v: number, max: number) => Math.max(-max, Math.min(max, v));
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const eye = (p: ServerPlayer) => p.move.y + getEyeHeight(p.move.crouching);
const bearing = (a: Point, b: Point) => Math.atan2(a.x - b.x, a.z - b.z);

export class BotController {
  private nav!: BotNavigation;
  private path: Point[] = [];
  private patrol: Point[] = [];
  private nextStop = 0;
  private target = 0;
  private lastSeen: Point | null = null;
  private seenFor = 0;
  private hiding = 0;
  private coverCooldown = 0;
  private lastHp = 0;
  private aimX = 0;
  private aimY = 0;
  private strafe = 1;
  private checkMove = 0;
  private previous: Point = { x: 0, z: 0 };

  spawn(map: CompiledMap, self: ServerPlayer, mode: GameMode): void {
    this.nav = BotNavigation.forMap(map);
    const cluster = isSmallTeamSize(map.teamSize) ? 'small' : 'full';
    const starts = map.def.spawns.filter(s => s.cluster === cluster && !s.alternate);
    // Sweep a lane to the opposite spawn, then circle back. Patrol objectives
    // come from the map, never from the coordinates of unseen players.
    const far = starts.filter(s => mode === 'ffa' ? s.x * self.move.x <= 0 : s.team !== self.team);
    const destination = far[self.id % far.length] ?? starts[0];
    this.patrol = [
      { x: 0, z: (Math.random() - 0.5) * map.def.depth * 0.55 },
      destination, starts[(self.id + 1) % starts.length],
      { x: -destination.x, z: -destination.z },
    ];
    this.nextStop = 0;
    this.target = 0;
    this.lastSeen = null;
    this.hiding = this.coverCooldown = this.seenFor = 0;
    this.lastHp = self.hp;
    this.checkMove = 1;
    this.previous = { x: self.move.x, z: self.move.z };
    this.strafe = Math.random() < 0.5 ? -1 : 1;
    this.path = this.nav.route(self.move, this.patrol[this.nextStop++]);
  }

  private visible(self: ServerPlayer, other: ServerPlayer, map: CompiledMap, mode: GameMode): boolean {
    if (other === self || !other.alive || !other.connected || (mode === 'tdm' && self.team === other.team)) return false;
    const a = self.move, b = other.move;
    const near = distance(a, b) < (other.firingFlashTimer > 0 ? 24 : 6);
    if (!near && Math.abs(wrapAngle(bearing(a, b) - self.yaw)) > 1.35) return false;
    return hasLineOfSight(map, a.x, eye(self), a.z, b.x, eye(other) - 0.35, b.z);
  }

  update(self: ServerPlayer, players: Map<number, ServerPlayer>, map: CompiledMap,
         mode: GameMode, difficulty: BotDifficulty, tick: number, dt: number): void {
    const skill = SKILL[difficulty];
    const inp = self.input, pos = self.move;
    const weapon = WEAPONS[self.primary];
    this.coverCooldown -= dt;
    this.hiding -= dt;
    this.checkMove -= dt;
    // Stagger perception across ticks. Recheck the firing line before each shot.
    let enemy = players.get(this.target);
    if ((tick + self.id) % skill.scan === 0) {
      let best = Infinity;
      enemy = undefined;
      for (const other of players.values()) {
        const score = distance(pos, other.move) * (other.id === this.target ? 0.7 : 1);
        if (score < best && this.visible(self, other, map, mode)) {
          enemy = other;
          best = score;
        }
      }
      this.aimX = (Math.random() * 2 - 1) * skill.error;
      this.aimY = (Math.random() * 2 - 1) * skill.error * 0.7;
    } else if (enemy && !this.visible(self, enemy, map, mode)) {
      enemy = undefined;
    }
    if (this.target !== (enemy?.id ?? 0)) {
      this.seenFor = 0;
      this.target = enemy?.id ?? 0;
      if (this.hiding <= 0) this.path.length = 0;
    }
    const reload = !self.ammo[0] || (!enemy && self.ammo[0] < weapon.magSize * 0.45);
    inp.flags = reload ? INPUT_RELOAD : 0;
    inp.rTick = tick;
    if (enemy) {
      this.seenFor += dt;
      this.lastSeen = { x: enemy.move.x, z: enemy.move.z };
      if (this.coverCooldown <= 0 && (reload || self.hp < this.lastHp && self.hp <= 60)) {
        const cover = this.nav.route(pos, enemy.move, eye(enemy));
        if (cover.length) {
          this.path = cover;
          this.hiding = reload ? weapon.reloadSec : 1.3;
        }
        this.coverCooldown = 4;
      }
    }
    this.lastHp = self.hp;
    if (this.checkMove <= 0) {
      if (distance(pos, this.previous) < 0.6) {
        this.path.length = 0;
        this.strafe *= -1;
        this.hiding = 0;
      }
      this.previous = { x: pos.x, z: pos.z };
      this.checkMove = 0.9;
    }

    let dx = 0, dz = 0;
    let yaw = self.yaw, pitch = 0;
    const turn = skill.turn * dt;
    if (enemy) {
      const d = distance(pos, enemy.move);
      const direction = bearing(pos, enemy.move);
      yaw = direction + this.aimX;
      pitch = Math.atan2(eye(enemy) - 0.35 - eye(self), d) + this.aimY;
      const elapsed = this.seenFor - skill.reaction;
      const firing = elapsed >= 0 && elapsed % (skill.burst + skill.rest) < skill.burst;
      if (!reload && self.reloadTimer <= 0 && this.hiding <= 0) {
        if (d > 7 || self.primary === 'sniper') inp.flags |= INPUT_ADS;
        if (firing && d <= weapon.maxRange && Math.abs(wrapAngle(yaw - self.yaw)) < turn + 0.04 &&
            Math.abs(pitch - self.pitch) < turn + 0.04 && self.fireCooldown <= 0) {
          inp.flags |= INPUT_FIRE;
          inp.fEdge++;
        }
      }
      const preferred = self.primary === 'shotgun' ? 4 : self.primary === 'sniper' ? 23 : 12;
      const advance = clamp((d - preferred) / 5, 1);
      const side = this.strafe * (Math.floor(this.seenFor / 1.15) % 2 ? -0.6 : 0.6);
      dx = -Math.sin(direction) * advance + Math.cos(direction) * side;
      dz = -Math.cos(direction) * advance - Math.sin(direction) * side;
    }

    if (!enemy || this.hiding > 0) {
      while (this.path.length && distance(pos, this.path[this.path.length - 1]) < 0.42) this.path.pop();
      if (!this.path.length && this.hiding <= 0) {
        const goal = this.lastSeen ?? this.patrol[this.nextStop++ % this.patrol.length];
        this.lastSeen = null;
        this.path = this.nav.route(pos, goal);
      }
      const next = this.path[this.path.length - 1];
      dx = next ? next.x - pos.x : 0;
      dz = next ? next.z - pos.z : 0;
      if (!enemy && next) {
        yaw = bearing(pos, next);
        if (difficulty !== 'easy' && this.path.length > 5) inp.flags |= INPUT_SPRINT;
      }
    }

    inp.yaw = wrapAngle(self.yaw + clamp(wrapAngle(yaw - self.yaw), turn));
    inp.pitch = clamp(self.pitch + clamp(pitch - self.pitch, turn), MAX_PITCH);
    const scale = skill.speed / Math.max(0.5, Math.hypot(dx, dz));
    const sin = Math.sin(inp.yaw), cos = Math.cos(inp.yaw);
    inp.mx = (cos * dx - sin * dz) * scale;
    inp.mz = (-sin * dx - cos * dz) * scale;
  }
}
