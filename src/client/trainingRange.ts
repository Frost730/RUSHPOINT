import { NET_YARD } from '../shared/maps/netYard.js';
import { compileMap } from '../shared/physics.js';
import type { ClientMessage, MapBox, MapDefinition, PrimaryWeaponId, ServerMessage } from '../shared/types.js';
import { SERVER_DT } from '../shared/constants.js';
import { WEAPONS } from '../shared/weapons.js';
import { RoomManager, type GameRoom, type ServerPlayer, type PracticeCourse } from '../server/room.js';

// A private variant of Net Yard, outside the multiplayer map list. The
// firing line faces -Z and distances are measured from the white stripe.
const lanes = [
  { center: -5, distance: 8, travel: 0 },
  { center: -5, distance: 20, travel: 2.5 },
  { center: 0, distance: 10, travel: 0 },
  { center: 7, distance: 30, travel: 3.2 },
  { center: 5, distance: 8, travel: 0 },
];

function buildRange(): MapDefinition {
  const boxes: MapBox[] = [];
  function box(x: number, y: number, z: number, w: number, h: number, d: number,
    mat: MapBox['mat'], color?: string, decal?: string) {
    boxes.push({ x, y, z, w, h, d, mat, color, decal, decalFace: '+z' });
  }
  // Backstop, container stacks, painted rails and a shaded shooting bay.
  box(0, 0, -20, 34, 4.2, 1, 'concrete', '#708695');
  box(0, 4.2, -20, 34, 0.24, 1.2, 'gantry_yellow');
  for (let i = -2; i <= 2; i++) {
    box(i * 6.65, 0, -19.32, 6.35, 3.9, 0.25, 'metal_dark', '#253f50');
    if (i === 0) box(0, 2.7, -19.14, 3.3, 1.1, 0.14, 'trim_navy', undefined, 'RANGE');
    if (i !== 0) box(i * 6.65, 4.44, -20, 6.55, 2.3, 2.5, i < 0 ? 'crate_coral' : 'crate_teal');
  }
  for (const sign of [-1, 1]) {
    const x = sign * 16;
    box(x, 0, 1, 0.9, 1, 43, 'concrete');
    for (let i = 0; i < 5; i++) {
      box(x, 1, -15.6 + i * 8, 0.8, 2.55, 7.8, i % 2 ? 'crate_teal' : 'crate_ivory');
      box(x, 0, -19.56 + i * 8, 1.1, 4.3, 0.18, 'gantry_yellow');
    }
    box(sign * 9.8, 0, 18.5, 0.45, 4.1, 8, 'hull_blue');
    box(sign * 9.4, 0, 14.6, 0.35, 4.1, 0.4, 'gantry_yellow');
    box(sign * 12.4, 0, 12, 4.3, 2.7, 2.6, sign < 0 ? 'crate_orange' : 'crate_teal');
  }
  box(0, 0, 22.2, 20, 4, 0.5, 'hull_blue');
  box(0, 4, 18.5, 20.5, 0.25, 8.8, 'metal_dark');
  box(0, 3.7, 14.1, 20.5, 0.35, 0.2, 'gantry_yellow');
  box(0, 0, 14.5, 19, 0.56, 0.45, 'trim_navy');
  box(0, 0.56, 14.5, 19, 0.055, 0.55, 'gantry_yellow');
  for (const z of [18, 8, -2, -12]) {
    boxes.push({ x: 0, y: 0.006, z, w: 31, d: 0.12, h: 0.008, mat: 'dish_white', solid: false });
  }
  for (const { center, distance, travel } of lanes) {
    const width = (travel || 1.3) * 2 + 1;
    box(center, 0, 18 - distance, width + 0.1, 0.085, 0.55, 'metal_dark');
    box(center, 0.085, 18 - distance, width, 0.03, 0.44, 'gantry_yellow');
  }
  for (const x of [-14, -8, -2.5, 2.5, 8, 14]) {
    boxes.push({ x, y: 0.003, z: -2.5, w: 0.07, h: 0.006, d: 34, mat: 'dish_white', solid: false });
  }
  return {
    ...NET_YARD, name: 'Training Range', width: 34, depth: 46, boxes, ramps: [],
    bounds: { minX: -16, maxX: 16, minZ: -20, maxZ: 22 },
    decors: [
      { type: 'water_plane', x: 0, y: -1.1, z: 0, w: 280, d: 280 },
      { type: 'island', x: -26, y: -1, z: -51, r: 21, h: 15 },
      { type: 'island', x: 21, y: -1, z: -60, r: 27, h: 18 },
      { type: 'mast', x: -11, y: 4.5, z: -20, h: 9, r: 0.13 },
      { type: 'mast', x: 11, y: 4.5, z: -20, h: 9, r: 0.13 },
      { type: 'flag', x: -11, y: 12.3, z: -20, w: 3.6, h: 1.9, color: '#00bbd0' },
      { type: 'flag', x: 11, y: 12.3, z: -20, w: 3.6, h: 1.9, color: '#ff640f' },
    ],
    spawns: [{ x: 0, y: 0, z: 18, yaw: 0, team: 0, cluster: 'small' }],
  };
}

const map = compileMap(buildRange(), 1);
// Keep the player behind the safety rail without blocking shots above it.
map.solidBoxes.push({ minX: -16, maxX: 16, minY: 0, maxY: 8, minZ: 14.3, maxZ: 14.7 });

export type TargetMode = 'mixed' | 'still' | 'moving';
export type RangeEvent = Extract<ServerMessage, { t: 'snapshot' | 'shots' | 'hit_confirm' }>;

export class TrainingRange implements PracticeCourse {
  readonly map = map;
  readonly targets = lanes.map(l => ({ x: l.center, z: 18 - l.distance, lastHitTick: -100 }));
  readonly room: GameRoom;
  readonly player: ServerPlayer;
  endless = true;
  mode: TargetMode = 'mixed';
  paused = false;

  constructor(primary: PrimaryWeaponId, receive: (event: RangeEvent) => void) {
    // No listener, network transport, reconnect token storage or background timer.
    const session = new RoomManager('lan', 1).createRoom({
      readyState: 1, bufferedAmount: 0, close() {},
      send(raw) {
        const event: ServerMessage = JSON.parse(raw);
        if (event.t === 'snapshot' || event.t === 'shots' || event.t === 'hit_confirm') receive(event);
      },
    }, 'Practice', 'net-yard', 1, primary);
    if (!session.ok) throw new Error(session.message);
    this.room = session.room;
    this.player = session.player;
    this.room.startPractice(this);
  }

  send(input: Extract<ClientMessage, { t: 'input' }>): boolean {
    if (this.paused) return false;
    this.room.handleMessage(this.player.id, input);
    return true;
  }

  tick(): void {
    if (this.paused) return;
    this.room.tick();
    this.positionTargets();
  }

  positionTargets(): void {
    const t = this.room.tickCount * SERVER_DT;
    this.targets.forEach((target, i) => {
      const lane = lanes[i];
      const travel = this.mode === 'still' ? 0 : lane.travel || (this.mode === 'moving' ? 1.3 : 0);
      target.x = lane.center + travel * Math.sin(t * (0.95 + i * 0.12));
    });
  }

  equip(primary: PrimaryWeaponId): void {
    const p = this.player;
    p.primary = p.pendingPrimary = primary;
    p.input.slot = p.lastSlot = p.activeSlot = 0;
    p.ammo = [WEAPONS[primary].magSize, WEAPONS.pistol.magSize];
    p.reloadDuration = p.reloadTimer = p.swapTimer = p.fireCooldown = p.holsteredCooldown = 0;
    this.room.broadcastSnapshots();
  }

  get accuracy(): number {
    return this.player.shots ? Math.round(100 * this.player.hits / this.player.shots) : 0;
  }
}
