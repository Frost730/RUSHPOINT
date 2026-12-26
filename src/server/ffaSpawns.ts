import { EYE_HEIGHT } from '../shared/constants.js';
import { getSafeFfaSpawns, hasLineOfSight, type CompiledMap } from '../shared/physics.js';
import type { SpawnPoint } from '../shared/types.js';

/** Plan the whole starting lineup before assigning any players. An early
 * greedy choice can otherwise leave the last player exposed on compact maps. */
export function findFfaStarts(map: CompiledMap, count: number): SpawnPoint[] {
  const pool = getSafeFfaSpawns(map);
  const areaPerPlayer = map.def.width * map.def.depth / count;
  const preferred = count === 2 ? 28 : Math.min(28, Math.sqrt(areaPerPlayer) * 0.6);
  let best: SpawnPoint[] = [];
  // Limit server work by relaxing preferred spacing over a fixed number of
  // attempts. Keep the 7.5 m minimum and cover checks throughout the search.
  for (let attempt = 0; attempt < 32; attempt++) {
    const minDistance = Math.max(7.5, preferred * (1 - attempt * 0.1));
    const remaining = pool.slice();
    const chosen: SpawnPoint[] = [];
    while (remaining.length && chosen.length < count) {
      const i = Math.floor(Math.random() * remaining.length);
      const a = remaining[i];
      remaining[i] = remaining[remaining.length - 1];
      remaining.pop();
      const safe = chosen.every((b) =>
        (a.x - b.x) ** 2 + (a.z - b.z) ** 2 >= minDistance ** 2 &&
        !hasLineOfSight(map, a.x, a.y + EYE_HEIGHT, a.z, b.x, b.y + EYE_HEIGHT, b.z)
      );
      if (safe) chosen.push(a);
    }
    if (chosen.length === count) return chosen;
    if (chosen.length > best.length) best = chosen;
  }
  return best;
}
