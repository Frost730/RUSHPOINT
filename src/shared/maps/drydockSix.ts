import type { MapDefinition } from '../types.js';

// Drydock Six — 82 x 62 m (Dust2-scale modern industrial coastal drydock & terminal)
// Concrete quay, yellow gantry cranes, grounded red barge splitting Mid container gate,
// North elevated steel catwalk (dual wide ramps), South pump-house tunnel & oil silo yard.
export const DRYDOCK_SIX: MapDefinition = {
  id: 'drydock-six',
  name: 'Drydock Six',
  subtitle: 'Industrial terminal · Catwalk & barge mid',
  dockNumber: '06',
  width: 82,
  depth: 62,
  bounds: { minX: -41, maxX: 41, minZ: -31, maxZ: 31 },
  floorMat: 'concrete',
  floorColor: '#98A3AA',
  floorThickness: 1.6,
  sky: {
    topColor: '#1E619E',
    horizonColor: '#BFE0EE',
    groundColor: '#486578',
    fogColor: '#BFE0EE',
    fogNear: 78,
    fogFar: 210,
    sunColor: '#F7F2E2',
    sunIntensity: 1.75,
    sunPos: [48, 60, -32],
    hemiSky: '#B8E0FA',
    hemiGround: '#6C757D',
    hemiIntensity: 1.06,
    ambientWaterColor: '#1C6C8F',
  },
  previewCamera: {
    pos: [-44, 28, 38],
    target: [0, 2.5, 0],
  },
  boxes: [
    // Perimeter steel-capped seawalls (butt cleanly at corners — zero Z-fighting!)
    { x: 0, y: 0, z: -31.6, w: 84.4, h: 4.8, d: 1.2, mat: 'concrete', color: '#707E87' },
    { x: 0, y: 0, z: 31.6, w: 84.4, h: 4.8, d: 1.2, mat: 'concrete', color: '#707E87' },
    { x: -41.6, y: 0, z: 0, w: 1.2, h: 4.8, d: 62.0, mat: 'concrete', color: '#707E87' },
    { x: 41.6, y: 0, z: 0, w: 1.2, h: 4.8, d: 62.0, mat: 'concrete', color: '#707E87' },
    { x: 0, y: 4.8, z: -31.6, w: 84.6, h: 0.35, d: 1.4, mat: 'gantry_yellow', solid: false },
    { x: 0, y: 4.8, z: 31.6, w: 84.6, h: 0.35, d: 1.4, mat: 'gantry_yellow', solid: false },

    // --- CENTER DRYDOCK: Grounded Red Barge & Container Mid Split ---
    { id: 'barge_hull', x: 0, y: 0, z: 0, w: 16.4, h: 2.6, d: 6.2, mat: 'hull_red', decal: 'DD-06', decalFace: '+z' },
    { x: 0, y: 2.6, z: 0, w: 16.6, h: 0.25, d: 6.4, mat: 'metal_dark', color: '#384652' },
    { x: -3.2, y: 2.85, z: -0.6, w: 5.4, h: 2.4, d: 3.4, mat: 'crate_teal' },
    { x: 3.4, y: 2.85, z: 0.8, w: 4.8, h: 2.4, d: 3.4, mat: 'crate_orange' },

    // Mid container gate walls framing two flanking lanes around barge
    { x: -13.5, y: 0, z: -10.5, w: 6.4, h: 2.8, d: 3.0, mat: 'crate_orange' },
    { x: 13.5, y: 0, z: -10.5, w: 6.4, h: 2.8, d: 3.0, mat: 'crate_teal' },
    { x: -13.5, y: 0, z: 10.5, w: 6.4, h: 2.8, d: 3.0, mat: 'crate_coral' },
    { x: 13.5, y: 0, z: 10.5, w: 6.4, h: 2.8, d: 3.0, mat: 'crate_ivory' },

    // --- NORTH ELEVATED STEEL CATWALK & LOADING BAY (y = 2.8m) ---
    { id: 'catwalk_deck', x: 0, y: 0, z: -23.5, w: 20.0, h: 2.8, d: 6.8, mat: 'metal', color: '#61707B', decal: 'BAY A', decalFace: '+z' },
    { x: -6.2, y: 2.8, z: -20.4, w: 4.0, h: 1.05, d: 0.5, mat: 'gantry_yellow' },
    { x: 6.2, y: 2.8, z: -20.4, w: 4.0, h: 1.05, d: 0.5, mat: 'gantry_yellow' },
    { x: 0, y: 2.8, z: -23.8, w: 3.0, h: 1.6, d: 2.2, mat: 'crate_orange' },

    // Overhead crane arch spanning catwalk (wide 1.55m clearance in front of catwalk deck!)
    { x: -9.0, y: 0, z: -18.0, w: 1.1, h: 9.8, d: 1.1, mat: 'gantry_yellow' },
    { x: 9.0, y: 0, z: -18.0, w: 1.1, h: 9.8, d: 1.1, mat: 'gantry_yellow' },
    { x: 0, y: 9.0, z: -18.0, w: 21.0, h: 1.2, d: 2.2, mat: 'gantry_yellow' },

    // --- SOUTH PUMP-HOUSE TUNNEL (headroom 3.8m, zero Z-fighting!) & FUEL YARD ---
    { id: 'pumphouse_n', x: 0, y: 0, z: 17.8, w: 24.0, h: 3.8, d: 1.3, mat: 'concrete', color: '#83919A' },
    { id: 'pumphouse_s', x: 0, y: 0, z: 26.8, w: 24.0, h: 3.8, d: 1.3, mat: 'concrete', color: '#83919A' },
    { id: 'pumphouse_roof', x: 0, y: 3.8, z: 22.3, w: 24.3, h: 0.85, d: 10.6, mat: 'metal_dark', color: '#394854', decal: 'PUMP', decalFace: '-x' },
    // Interior staggered equipment cabinets
    { x: -5.4, y: 0, z: 20.6, w: 3.0, h: 1.65, d: 2.0, mat: 'gantry_yellow' },
    { x: 5.4, y: 0, z: 24.0, w: 3.0, h: 1.65, d: 2.0, mat: 'crate_teal' },

    // --- Spawn Terminal Container Screens (zero direct spawn-to-spawn sightlines!) ---
    { x: -24.5, y: 0, z: 0, w: 2.6, h: 3.2, d: 11.8, mat: 'hull_blue', decal: 'W6', decalFace: '-x' },
    { x: 24.5, y: 0, z: 0, w: 2.6, h: 3.2, d: 11.8, mat: 'hull_blue', decal: 'E6', decalFace: '+x' },
    { x: -23.5, y: 0, z: -13.5, w: 3.2, h: 2.4, d: 2.8, mat: 'crate_orange' },
    { x: 23.5, y: 0, z: -13.5, w: 3.2, h: 2.4, d: 2.8, mat: 'crate_teal' },
    { x: -23.5, y: 0, z: 13.5, w: 3.2, h: 2.4, d: 2.8, mat: 'crate_ivory' },
    { x: 23.5, y: 0, z: 13.5, w: 3.2, h: 2.4, d: 2.8, mat: 'crate_coral' },

    // Extra side cover near outer flanks (3v3 / 4v4)
    { x: -26.5, y: 0, z: -24.2, w: 2.6, h: 1.8, d: 2.6, mat: 'metal' },
    { x: 26.5, y: 0, z: -24.2, w: 2.6, h: 1.8, d: 2.6, mat: 'metal' },
    { x: -26.5, y: 0, z: 24.2, w: 2.6, h: 1.8, d: 2.6, mat: 'metal' },
    { x: 26.5, y: 0, z: 24.2, w: 2.6, h: 1.8, d: 2.6, mat: 'metal' },

    // --- Physical gates for 1v1 and 2v2 (close extreme outer strips, keep barge mid + catwalk + pump tunnel!) ---
    { id: 'gate_nw', x: -21.0, y: 0, z: -28.6, w: 1.0, h: 3.2, d: 5.4, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_ne', x: 21.0, y: 0, z: -28.6, w: 1.0, h: 3.2, d: 5.4, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_sw', x: -21.0, y: 0, z: 28.6, w: 1.0, h: 3.2, d: 5.4, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_se', x: 21.0, y: 0, z: 28.6, w: 1.0, h: 3.2, d: 5.4, mat: 'gate_striped', gateForSmallTeams: true },
  ],
  ramps: [
    // Wide steel ramps leading onto North Catwalk (slope = 2.8 / 6.0 = 0.47!)
    { id: 'catwalk_ramp_west', x: -13.0, z: -23.5, w: 6.0, d: 4.4, yLow: 0, yHigh: 2.8, dir: '+x', mat: 'metal', color: '#788894' },
    { id: 'catwalk_ramp_east', x: 13.0, z: -23.5, w: 6.0, d: 4.4, yLow: 0, yHigh: 2.8, dir: '-x', mat: 'metal', color: '#788894' },
  ],
  decors: [
    { type: 'water_plane', x: 0, y: -2.4, z: 0, w: 360, d: 360, color: '#1C6C8F' },
    // Industrial fuel silos outside north/south perimeter framing skyline
    { type: 'piling', x: -50, y: 0, z: -16, r: 4.8, h: 12.0, color: '#DFE4E8' },
    { type: 'piling', x: -50, y: 0, z: -2, r: 4.2, h: 10.0, color: '#CFD6DC' },
    { type: 'piling', x: 50, y: 0, z: 14, r: 5.2, h: 13.5, color: '#DFE4E8' },
    { type: 'island', x: -78, y: -2.4, z: -64, r: 38, h: 18, color: '#4B7558' },
    { type: 'island', x: 76, y: -2.4, z: -68, r: 42, h: 20, color: '#40664D' },
    { type: 'mast', x: 0, y: 2.85, z: -1.8, r: 0.16, h: 8.8, color: '#EDE7D8' },
    { type: 'flag', x: 0, y: 11.0, z: -1.8, w: 2.2, h: 1.0, color: '#F26419' },
    { type: 'buoy', x: -52, y: -1.8, z: 24, r: 1.1, h: 2.6, color: '#F26419', color2: '#F7F3E8' },
    { type: 'buoy', x: 54, y: -1.8, z: -26, r: 1.1, h: 2.6, color: '#F26419', color2: '#F7F3E8' },
  ],
  spawns: [
    // Small (1v1 / 2v2)
    { x: -29.5, y: 0, z: -3.6, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -29.5, y: 0, z: -1.2, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -29.5, y: 0, z: 1.2, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -29.5, y: 0, z: 3.6, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -28.0, y: 0, z: -12.0, yaw: -Math.PI / 2, team: 0, cluster: 'small', alternate: true },
    { x: -28.0, y: 0, z: 12.0, yaw: -Math.PI / 2, team: 0, cluster: 'small', alternate: true },

    { x: 29.5, y: 0, z: -3.6, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 29.5, y: 0, z: -1.2, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 29.5, y: 0, z: 1.2, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 29.5, y: 0, z: 3.6, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 28.0, y: 0, z: -12.0, yaw: Math.PI / 2, team: 1, cluster: 'small', alternate: true },
    { x: 28.0, y: 0, z: 12.0, yaw: Math.PI / 2, team: 1, cluster: 'small', alternate: true },

    // Full (3v3 / 4v4)
    { x: -36.5, y: 0, z: -5.4, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -36.5, y: 0, z: -1.8, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -36.5, y: 0, z: 1.8, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -36.5, y: 0, z: 5.4, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -36.0, y: 0, z: -23.0, yaw: -Math.PI / 2, team: 0, cluster: 'full', alternate: true },
    { x: -36.0, y: 0, z: 23.0, yaw: -Math.PI / 2, team: 0, cluster: 'full', alternate: true },

    { x: 36.5, y: 0, z: -5.4, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 36.5, y: 0, z: -1.8, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 36.5, y: 0, z: 1.8, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 36.5, y: 0, z: 5.4, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 36.0, y: 0, z: -23.0, yaw: Math.PI / 2, team: 1, cluster: 'full', alternate: true },
    { x: 36.0, y: 0, z: 23.0, yaw: Math.PI / 2, team: 1, cluster: 'full', alternate: true },
  ],
};
