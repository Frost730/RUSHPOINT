import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HEAD_CENTER_Y, HEAD_CENTER_Z, HEAD_RADIUS, LEGS_RADIUS, TORSO_HALF_D, TORSO_HALF_W,
  TORSO_MAX_Y, TORSO_MIN_Y, TORSO_OFFSET_Z } from '../shared/constants.js';
import { PRIMARY_WEAPONS, WEAPONS } from '../shared/weapons.js';
import { TrainingRange, type TargetMode } from './trainingRange.js';

function laneSign(metres: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 100;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0b2236';
  ctx.fillRect(0, 0, 256, 100);
  ctx.fillStyle = '#ff8130';
  ctx.fillRect(0, 0, 12, 100);
  ctx.fillStyle = '#fff5e0';
  ctx.font = 'bold 80px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(metres + ' m', 134, 78);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Match the standing sphere, box and cylinder that the combat raycast uses.
// One vertex-colored mesh per target keeps the number of draws low.
function targetGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  function part(g: THREE.BufferGeometry, color: string, y: number, z = 0) {
    g.translate(0, y, z);
    const tint = new THREE.Color(color);
    const count = g.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) tint.toArray(colors, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(g);
  }
  const steel = '#192d40', chalk = '#fff5d9', orange = '#ff501e';
  const chest = (TORSO_MIN_Y + TORSO_MAX_Y) / 2;
  part(new THREE.CylinderGeometry(LEGS_RADIUS, LEGS_RADIUS, TORSO_MIN_Y, 16), steel, TORSO_MIN_Y / 2);
  part(new THREE.CylinderGeometry(LEGS_RADIUS + 0.004, LEGS_RADIUS + 0.004, 0.1, 16), orange, 0.31);
  part(new THREE.BoxGeometry(TORSO_HALF_W * 2, TORSO_MAX_Y - TORSO_MIN_Y, TORSO_HALF_D * 2), chalk, chest, TORSO_OFFSET_Z);
  part(new THREE.SphereGeometry(HEAD_RADIUS, 18, 12), orange, HEAD_CENTER_Y, HEAD_CENTER_Z);
  const rings = [steel, chalk, steel, orange, chalk];
  rings.forEach((color, i) => part(new THREE.CircleGeometry(0.265 - i * 0.052, 28), color, chest,
    TORSO_OFFSET_Z + TORSO_HALF_D + 0.003 * (i + 1)));
  part(new THREE.CircleGeometry(0.126, 24), chalk, HEAD_CENTER_Y, HEAD_CENTER_Z + HEAD_RADIUS + 0.002);
  part(new THREE.CircleGeometry(0.088, 24), orange, HEAD_CENTER_Y, HEAD_CENTER_Z + HEAD_RADIUS + 0.005);
  const shape = mergeGeometries(parts);
  for (const g of parts) g.dispose();
  return shape;
}

export class TrainingView extends TrainingRange {
  readonly group = new THREE.Group();
  private readonly geometry = targetGeometry();
  private readonly sign = new THREE.PlaneGeometry(1, 0.42);
  private readonly plates = this.targets.map(target => {
    const mesh = new THREE.Mesh(this.geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 }));
    mesh.position.set(target.x, 0, target.z);
    const metres = 18 - target.z;
    const label = new THREE.Mesh(this.sign, new THREE.MeshBasicMaterial({ map: laneSign(metres) }));
    label.position.y = 2.04 + metres * 0.044;
    label.scale.setScalar(metres * 0.122);
    mesh.add(label);
    this.group.add(mesh);
    return { mesh, label };
  });

  override tick(): void {
    super.tick();
    this.targets.forEach((target, i) => {
      const { mesh } = this.plates[i];
      mesh.position.x = target.x;
      mesh.material.emissive.setHex(this.room.tickCount - target.lastHitTick < 4 ? 0xff6821 : 0);
    });
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const { mesh, label } of this.plates) {
      mesh.material.dispose();
      label.material.map?.dispose();
      label.material.dispose();
    }
    this.geometry.dispose();
    this.sign.dispose();
  }

  private lastShots = -1;
  updateStats(root: HTMLElement): void {
    const p = this.player;
    if (p.shots === this.lastShots) return;
    this.lastShots = p.shots;
    root.querySelector('#range-accuracy')!.textContent = this.accuracy + '%';
    root.querySelector('#range-hits')!.textContent = p.hits + '/' + p.shots;
    root.querySelector('#range-headshots')!.textContent = String(p.headshots);
    root.querySelector('#range-damage')!.textContent = String(p.damage);
  }

  summary(): string {
    const p = this.player;
    return `<div class="panel match-menu">
      <div class="match-kicker">Training Range</div><h2>${this.accuracy}% accuracy</h2>
      <p>${p.hits} hits · ${p.shots - p.hits} misses · ${p.headshots} headshots · ${p.damage} damage</p>
      <p>Each shotgun pellet counts separately. Open the menu to change drills or restart.</p>
    </div>`;
  }

  menu(): string {
    const weapons = PRIMARY_WEAPONS.map(id =>
      `<button type="button" class="chip ${this.player.primary === id ? 'active' : ''}" data-range-weapon="${id}">${WEAPONS[id].shortName}</button>`).join('');
    const modes: [TargetMode, string][] = [['mixed', 'Mixed'], ['still', 'Stationary'], ['moving', 'Moving']];
    return `<div class="panel range-menu">
      <div class="match-kicker">Solo practice · Paused</div>
      <h2>Training Range</h2>
      <div class="range-row"><span>Primary</span><div>${weapons}</div></div>
      <div class="range-row"><span>Targets</span><div>
        ${modes.map(([id, name]) => `<button type="button" data-target-mode="${id}" class="chip ${this.mode === id ? 'active' : ''}">${name}</button>`).join('')}
      </div></div>
      <div class="range-row"><span>Ammo</span><div>
        <button type="button" data-range-ammo="endless" class="chip ${this.endless ? 'active' : ''}">Endless mag</button>
        <button type="button" data-range-ammo="reload" class="chip ${this.endless ? '' : 'active'}">Practice reloads</button>
      </div></div>
      <p>Swap to draw the pistol. Accuracy counts each pellet. Adjust aim and gyro in Settings.</p>
      <div class="range-actions">
        <button class="btn btn-primary" id="btn-pause-resume">Resume</button>
        <button class="btn" id="btn-range-restart">Restart</button>
        <button class="btn" id="btn-pause-settings">Settings</button>
        <button class="btn" id="btn-pause-leave">Leave</button>
      </div></div>`;
  }
}
