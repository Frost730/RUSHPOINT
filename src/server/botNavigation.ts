import { PLAYER_HEIGHT, PLAYER_RADIUS, STEP_HEIGHT } from '../shared/constants.js';
import { getSupportHeight, hasHeadroom, hasLineOfSight, type CompiledMap } from '../shared/physics.js';

export interface Point { x: number; z: number }
interface Cell extends Point { y: number; index: number; links: Cell[] }

const STEP = 0.8;
const grids = new WeakMap<CompiledMap, BotNavigation>();

/** Built once per arena/gate layout, during loading. Searches run synchronously
 * on the host so all bots can share the queue and predecessor array. */
export class BotNavigation {
  static forMap(map: CompiledMap): BotNavigation {
    let grid = grids.get(map);
    if (!grid) grids.set(map, grid = new BotNavigation(map));
    return grid;
  }

  private readonly cells: Cell[] = [];
  private readonly queue: Cell[] = [];
  private readonly parent: Int32Array;

  private constructor(private readonly map: CompiledMap) {
    const { minX, minZ, maxX, maxZ } = map.def.bounds;
    const width = Math.ceil((maxX - minX) / STEP);
    const depth = Math.ceil((maxZ - minZ) / STEP);
    const grid: (Cell | undefined)[] = new Array(width * depth);
    // Flood from the spawn areas. Use the movement solver's actual step, ramp,
    // gate and headroom tests rather than treating roofs as walkable ground.
    const visit = (i: number, fromY: number) => {
      if (grid[i]) return;
      const x = minX + (i % width) * STEP;
      const z = minZ + Math.floor(i / width) * STEP;
      if (x < minX + 0.6 || x > maxX - 0.6 || z < minZ + 0.6 || z > maxZ - 0.6) return;
      const y = getSupportHeight(map, x, z, fromY);
      if (Math.abs(y - fromY) > STEP_HEIGHT + 0.08 ||
          !hasHeadroom(map, x, y, z, PLAYER_HEIGHT, PLAYER_RADIUS + 0.12)) return;
      const cell = { x, y, z, index: this.cells.length, links: [] };
      grid[i] = cell;
      this.cells.push(cell);
      pending.push(i);
    };
    const pending: number[] = [];
    const cluster = map.teamSize <= 2 ? 'small' : 'full';
    for (const sp of map.def.spawns) {
      if (sp.cluster === cluster) visit(Math.round((sp.z - minZ) / STEP) * width + Math.round((sp.x - minX) / STEP), sp.y);
    }
    const steps = [1, width, -1, -width];
    for (let head = 0; head < pending.length; head++) {
      const i = pending[head];
      const node = grid[i]!;
      for (const delta of steps) visit(i + delta, node.y);
    }
    for (const i of pending) {
      const node = grid[i]!;
      const reachable = (n: Cell | undefined) => n && Math.abs(n.y - node.y) <= STEP_HEIGHT + 0.08;
      for (let k = 0; k < 4; k++) {
        const a = steps[k], b = steps[(k + 1) % 4];
        if (!reachable(grid[i + a])) continue;
        node.links.push(grid[i + a]!);
        // A diagonal must clear both sides of a corner.
        if (reachable(grid[i + b]) && reachable(grid[i + a + b])) node.links.push(grid[i + a + b]!);
      }
    }
    this.parent = new Int32Array(this.cells.length);
  }

  private nearest(point: Point): Cell | undefined {
    let best: Cell | undefined;
    let distance = Infinity;
    for (const cell of this.cells) {
      const d = (point.x - cell.x) ** 2 + (point.z - cell.z) ** 2;
      if (d < distance) {
        best = cell;
        distance = d;
        if (d < STEP * STEP / 4) break;
      }
    }
    return best;
  }

  // Returned in reverse order to consume waypoints with pop().
  route(from: Point, to: Point, hideFromY?: number): Point[] {
    const start = this.nearest(from);
    const goal = hideFromY === undefined ? this.nearest(to) : undefined;
    if (!start) return [];
    const queue = this.queue, parent = this.parent;
    queue.length = 0;
    queue.push(start);
    parent.fill(-1);
    parent[start.index] = start.index;
    for (let head = 0; head < queue.length; head++) {
      const cell = queue[head];
      const distSq = (cell.x - from.x) ** 2 + (cell.z - from.z) ** 2;
      if (hideFromY !== undefined && distSq > 49) continue;
      if (cell === goal || (hideFromY !== undefined && distSq >= 1 &&
          !hasLineOfSight(this.map, to.x, hideFromY, to.z, cell.x, cell.y + 1.6, cell.z))) {
        const route: Point[] = [];
        for (let i = cell.index; i !== start.index; i = parent[i]) route.push(this.cells[i]);
        return route;
      }
      for (const next of cell.links) {
        if (parent[next.index] !== -1) continue;
        parent[next.index] = cell.index;
        queue.push(next);
      }
    }
    return [];
  }
}
