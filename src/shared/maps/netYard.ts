import type { MapDefinition } from '../types.js';

// Net Yard — 46 x 36 m sunny fishing port
// Grounded blue trawler splits the middle.
// North: short covered passage under yellow gantry.
// South: longer exposed quay with painted fish crate stacks.
export const NET_YARD: MapDefinition = {
  id: 'net-yard',
  name: 'Net Yard',
  subtitle: 'Sunny fishing port · Fast duel arena',
  dockNumber: '01',
  width: 46,
  depth: 36,
  bounds: { minX: -23, maxX: 23, minZ: -18, maxZ: 18 },
  floorMat: 'concrete',
  floorColor: '#9EA8AD',
  floorThickness: 1.4,
  sky: {
    topColor: '#2B83C6',
    horizonColor: '#B8E0F0',
    groundColor: '#3B6F85',
    fogColor: '#B8E0F0',
    fogNear: 52,
    fogFar: 135,
    sunColor: '#FFF5DD',
    sunIntensity: 1.75,
    sunPos: [30, 46, 28],
    hemiSky: '#B6E3FA',
    hemiGround: '#8B8270',
    hemiIntensity: 1.05,
    ambientWaterColor: '#1E7EA6',
  },
  previewCamera: {
    pos: [-24, 15, 22],
    target: [1, 1.8, -1],
  },
  boxes: [
    // --- Perimeter seawalls (butt cleanly at corners — zero Z-fighting!) ---
    { x: 0, y: 0, z: -18.4, w: 47.6, h: 2.6, d: 0.8, mat: 'concrete', color: '#7D8B94' },
    { x: 0, y: 0, z: 18.4, w: 47.6, h: 2.6, d: 0.8, mat: 'concrete', color: '#7D8B94' },
    { x: -23.4, y: 0, z: 0, w: 0.8, h: 2.6, d: 36.0, mat: 'concrete', color: '#7D8B94' },
    { x: 23.4, y: 0, z: 0, w: 0.8, h: 2.6, d: 36.0, mat: 'concrete', color: '#7D8B94' },
    // Trim caps along seawall
    { x: 0, y: 2.6, z: -18.4, w: 47.8, h: 0.22, d: 1.0, mat: 'trim_navy', solid: false },
    { x: 0, y: 2.6, z: 18.4, w: 47.8, h: 0.22, d: 1.0, mat: 'trim_navy', solid: false },

    // Painted dock number floor decals (visual only, flush on concrete)
    { x: -16, y: 0.01, z: 0, w: 3.6, h: 0.02, d: 3.6, mat: 'concrete', color: '#9EA8AD', solid: false, decal: '01', decalFace: '+y' },
    { x: 16, y: 0.01, z: 0, w: 3.6, h: 0.02, d: 3.6, mat: 'concrete', color: '#9EA8AD', solid: false, decal: '02', decalFace: '+y' },

    // --- CENTERPIECE: Grounded Blue Trawler splitting the middle ---
    // Waterline keel / lower red hull
    { id: 'trawler_keel', x: 0, y: 0, z: 0, w: 13.8, h: 0.72, d: 5.8, mat: 'hull_red' },
    // Main blue hull
    { id: 'trawler_hull', x: 0, y: 0.72, z: 0, w: 13.4, h: 1.9, d: 5.4, mat: 'hull_blue', decal: 'N-07', decalFace: '+z' },
    // Hull top gunwale ivory stripe
    { x: 0, y: 2.62, z: 0, w: 13.6, h: 0.2, d: 5.6, mat: 'crate_ivory', color: '#EDE7D8' },
    // Bow taper (-X side, flush non-overlapping against keel/hull!)
    { x: -7.6, y: 0, z: 0, w: 1.4, h: 0.72, d: 4.0, mat: 'hull_red' },
    { x: -7.45, y: 0.72, z: 0, w: 1.5, h: 1.9, d: 3.8, mat: 'hull_blue' },
    { x: -8.7, y: 0.72, z: 0, w: 1.0, h: 1.85, d: 2.1, mat: 'hull_blue' },
    // Stern (+X side, flush non-overlapping against keel/hull!)
    { x: 7.35, y: 0, z: 0, w: 0.9, h: 0.72, d: 4.9, mat: 'hull_red' },
    { x: 7.25, y: 0.72, z: 0, w: 1.1, h: 1.9, d: 4.7, mat: 'hull_blue' },
    // Wheelhouse cabin on deck
    { x: 1.6, y: 2.82, z: 0, w: 4.2, h: 2.7, d: 3.4, mat: 'stucco', color: '#F3EDE0' },
    { x: 1.6, y: 5.52, z: 0, w: 4.6, h: 0.35, d: 3.8, mat: 'hull_blue' },
    // Wheelhouse windows (visual dark glass strip)
    { x: -0.52, y: 4.15, z: 0, w: 0.08, h: 0.85, d: 2.7, mat: 'glass_dark', solid: false },
    { x: 1.6, y: 4.15, z: 1.72, w: 2.8, h: 0.85, d: 0.08, mat: 'glass_dark', solid: false },
    { x: 1.6, y: 4.15, z: -1.72, w: 2.8, h: 0.85, d: 0.08, mat: 'glass_dark', solid: false },
    // Deck cargo crates
    { x: -3.6, y: 2.82, z: 0.5, w: 1.6, h: 1.2, d: 1.6, mat: 'crate_orange' },
    { x: -2.0, y: 2.82, z: -0.9, w: 1.4, h: 1.0, d: 1.3, mat: 'crate_teal' },

    // --- NORTH ROUTE: Yellow Gantry Covered Passage (z in [-11.3, -4.3], headroom 4.2m) ---
    // Four sturdy vertical gantry legs outside main lane (clear >=1.5m flank around trawler hull!)
    { id: 'gantry_leg_nw', x: -6.8, y: 0, z: -11.5, w: 0.95, h: 5.4, d: 0.95, mat: 'gantry_yellow' },
    { id: 'gantry_leg_ne', x: 6.8, y: 0, z: -11.5, w: 0.95, h: 5.4, d: 0.95, mat: 'gantry_yellow' },
    { id: 'gantry_leg_sw', x: -6.8, y: 0, z: -4.85, w: 0.95, h: 5.4, d: 0.95, mat: 'gantry_yellow' },
    { id: 'gantry_leg_se', x: 6.8, y: 0, z: -4.85, w: 0.95, h: 5.4, d: 0.95, mat: 'gantry_yellow' },
    // Overhead yellow gantry cross beams & roof canopy (clear headroom 4.2m!)
    { id: 'gantry_roof', x: 0, y: 4.2, z: -8.175, w: 14.8, h: 1.15, d: 7.85, mat: 'gantry_yellow', decal: 'GANTRY 1', decalFace: '+z' },
    { x: 0, y: 5.35, z: -8.175, w: 14.8, h: 0.35, d: 8.05, mat: 'trim_navy', color: '#1E3F63' },
    { x: -6.8, y: 5.70, z: -8.175, w: 1.2, h: 0.75, d: 8.05, mat: 'gantry_yellow' },
    { x: 6.8, y: 5.70, z: -8.175, w: 1.2, h: 0.75, d: 8.05, mat: 'gantry_yellow' },
    // Cover inside gantry passage (breaks direct sightline down the north lane)
    { x: 0, y: 0, z: -8.2, w: 2.5, h: 1.45, d: 1.8, mat: 'crate_orange' },
    { x: -3.2, y: 0, z: -10.1, w: 1.8, h: 1.2, d: 1.5, mat: 'crate_teal' },
    { x: 3.2, y: 0, z: -6.2, w: 1.8, h: 1.2, d: 1.5, mat: 'crate_coral' },

    // --- SOUTH ROUTE: Exposed Quay with Painted Fish Crates ---
    // Center quay cover stack blocks full-length z=4.5 sightline
    { x: -2.6, y: 0, z: 8.5, w: 2.2, h: 1.35, d: 1.6, mat: 'crate_teal' },
    { x: 2.6, y: 0, z: 7.4, w: 2.2, h: 2.15, d: 1.5, mat: 'crate_orange' },
    { x: 0.0, y: 0, z: 5.0, w: 2.6, h: 2.2, d: 1.6, mat: 'crate_coral' },
    { x: 0.1, y: 0, z: 10.6, w: 2.0, h: 1.15, d: 1.4, mat: 'crate_ivory' },
    { x: -7.8, y: 0, z: 6.6, w: 2.1, h: 1.35, d: 1.6, mat: 'crate_coral' },
    { x: -7.8, y: 1.35, z: 6.6, w: 1.4, h: 1.0, d: 1.2, mat: 'crate_ivory' },
    { x: 7.8, y: 0, z: 9.2, w: 2.1, h: 1.35, d: 1.6, mat: 'crate_orange' },
    { x: 7.8, y: 1.35, z: 9.2, w: 1.4, h: 1.0, d: 1.2, mat: 'crate_teal' },

    // --- Spawn exit sightline breakers (prevent direct spawn-to-spawn sightlines!) ---
    // West side (Cyan)
    { x: -12.4, y: 0, z: -6.4, w: 1.7, h: 2.35, d: 4.6, mat: 'crate_teal', decal: 'W1', decalFace: '-x' },
    { x: -12.4, y: 0, z: 5.8, w: 1.7, h: 2.35, d: 4.4, mat: 'crate_orange' },
    { x: -13.0, y: 0, z: -0.4, w: 1.4, h: 2.0, d: 2.4, mat: 'crate_ivory' },
    // East side (Amber)
    { x: 12.4, y: 0, z: -6.4, w: 1.7, h: 2.35, d: 4.6, mat: 'crate_coral', decal: 'E2', decalFace: '+x' },
    { x: 12.4, y: 0, z: 6.2, w: 1.7, h: 2.35, d: 4.4, mat: 'crate_teal' },
    { x: 13.0, y: 0, z: 0.4, w: 1.4, h: 2.0, d: 2.4, mat: 'crate_ivory' },

    // --- Outer Wing Warehouses / Containers (full map tactical cover for 3v3 & 4v4) ---
    { x: -4.2, y: 0, z: -15.3, w: 4.4, h: 2.4, d: 2.4, mat: 'crate_teal' },
    { x: 4.6, y: 0, z: -15.0, w: 4.2, h: 2.4, d: 2.4, mat: 'crate_orange' },
    { x: -4.8, y: 0, z: 14.8, w: 4.6, h: 2.4, d: 2.4, mat: 'crate_coral' },
    { x: 5.0, y: 0, z: 15.1, w: 4.6, h: 2.4, d: 2.4, mat: 'crate_teal' },

    // Back-side spawn cover for full 3v3/4v4 spawns
    { x: -18.5, y: 0, z: -12.4, w: 2.2, h: 2.2, d: 1.8, mat: 'crate_orange' },
    { x: -18.5, y: 0, z: 12.6, w: 2.2, h: 2.2, d: 1.8, mat: 'crate_teal' },
    { x: 18.5, y: 0, z: -12.6, w: 2.2, h: 2.2, d: 1.8, mat: 'crate_teal' },
    { x: 18.5, y: 0, z: 12.4, w: 2.2, h: 2.2, d: 1.8, mat: 'crate_orange' },

    // --- Physical gates for 1v1 and 2v2 (close distant outer routes visibly) ---
    // Close North outer lane flush against gantry legs (zero snagging slit!)
    { id: 'gate_nw', x: -6.8, y: 0, z: -15.0, w: 0.95, h: 2.6, d: 6.2, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_ne', x: 6.8, y: 0, z: -15.0, w: 0.95, h: 2.6, d: 6.2, mat: 'gate_striped', gateForSmallTeams: true },
    // Close South outer lane (z=12.0..18.0)
    { id: 'gate_sw', x: -7.2, y: 0, z: 15.0, w: 0.7, h: 2.6, d: 6.2, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_se', x: 7.2, y: 0, z: 15.0, w: 0.7, h: 2.6, d: 6.2, mat: 'gate_striped', gateForSmallTeams: true },
    // Also close the long side strips past |x|=19 so 1v1/2v2 stays tight around trawler
    { id: 'gate_w_north', x: -18.8, y: 0, z: -15.0, w: 0.7, h: 2.6, d: 6.2, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_e_north', x: 18.8, y: 0, z: -15.0, w: 0.7, h: 2.6, d: 6.2, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_w_south', x: -18.8, y: 0, z: 15.0, w: 0.7, h: 2.6, d: 6.2, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_e_south', x: 18.8, y: 0, z: 15.0, w: 0.7, h: 2.6, d: 6.2, mat: 'gate_striped', gateForSmallTeams: true },
  ],
  ramps: [],
  decors: [
    // Surrounding ocean plane
    { type: 'water_plane', x: 0, y: -1.6, z: 0, w: 260, d: 260, color: '#1E7EA6' },
    // Distant coastal islands framing the skyline
    { type: 'island', x: -58, y: -1.6, z: -48, r: 22, h: 12, color: '#4E825E' },
    { type: 'island', x: 52, y: -1.6, z: -56, r: 28, h: 15, color: '#457658' },
    { type: 'island', x: 64, y: -1.6, z: 36, r: 18, h: 9, color: '#5A8D66' },
    { type: 'island', x: -62, y: -1.6, z: 42, r: 20, h: 10, color: '#4D7D5B' },
    // Wooden harbor pilings outside seawalls
    { type: 'piling', x: -18, y: -2, z: -20.2, r: 0.42, h: 4.4, color: '#6E5038' },
    { type: 'piling', x: -6, y: -2, z: -20.2, r: 0.42, h: 4.8, color: '#6E5038' },
    { type: 'piling', x: 6, y: -2, z: -20.2, r: 0.42, h: 4.2, color: '#6E5038' },
    { type: 'piling', x: 18, y: -2, z: -20.2, r: 0.42, h: 4.6, color: '#6E5038' },
    { type: 'piling', x: -18, y: -2, z: 20.2, r: 0.42, h: 4.4, color: '#6E5038' },
    { type: 'piling', x: 0, y: -2, z: 20.2, r: 0.42, h: 4.6, color: '#6E5038' },
    { type: 'piling', x: 18, y: -2, z: 20.2, r: 0.42, h: 4.4, color: '#6E5038' },
    // Trawler mast & radar boom
    { type: 'mast', x: -1.4, y: 2.8, z: 0, r: 0.16, h: 6.8, color: '#EDE7D8' },
    { type: 'flag', x: -1.4, y: 8.8, z: 0, w: 1.8, h: 0.85, color: '#F26419' },
    // Buoys floating in the bay
    { type: 'buoy', x: -30, y: -1.2, z: 8, r: 0.9, h: 2.2, color: '#F26419', color2: '#F7F3E8' },
    { type: 'buoy', x: 32, y: -1.2, z: -12, r: 0.9, h: 2.2, color: '#F26419', color2: '#F7F3E8' },
    // Mooring bollards on edges
    { type: 'bollard', x: -14, y: 0, z: 16.9, r: 0.32, h: 0.72, color: '#2B3A4A' },
    { type: 'bollard', x: 14, y: 0, z: 16.9, r: 0.32, h: 0.72, color: '#2B3A4A' },
    { type: 'bollard', x: -14, y: 0, z: -16.9, r: 0.32, h: 0.72, color: '#2B3A4A' },
    { type: 'bollard', x: 14, y: 0, z: -16.9, r: 0.32, h: 0.72, color: '#2B3A4A' },
  ],
  spawns: [
    // Small (1v1 / 2v2) — pulled inward, zero direct sightlines (behind trawler & crate walls)
    { x: -16.2, y: 0, z: -2.2, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -16.2, y: 0, z: 0.0, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -16.2, y: 0, z: 2.2, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -14.8, y: 0, z: -5.8, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -15.4, y: 0, z: 6.4, yaw: -Math.PI / 2, team: 0, cluster: 'small', alternate: true },
    { x: -15.4, y: 0, z: -8.8, yaw: -Math.PI / 2, team: 0, cluster: 'small', alternate: true },

    { x: 16.2, y: 0, z: -2.2, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 16.2, y: 0, z: 0.0, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 16.2, y: 0, z: 2.2, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 14.8, y: 0, z: 5.8, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 15.4, y: 0, z: -6.4, yaw: Math.PI / 2, team: 1, cluster: 'small', alternate: true },
    { x: 15.4, y: 0, z: 8.8, yaw: Math.PI / 2, team: 1, cluster: 'small', alternate: true },

    // Full (3v3 / 4v4)
    { x: -20.6, y: 0, z: -4.5, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -20.6, y: 0, z: -1.5, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -20.6, y: 0, z: 1.5, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -20.6, y: 0, z: 4.5, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -20.4, y: 0, z: -14.8, yaw: -Math.PI / 2, team: 0, cluster: 'full', alternate: true },
    { x: -20.4, y: 0, z: 14.8, yaw: -Math.PI / 2, team: 0, cluster: 'full', alternate: true },

    { x: 20.6, y: 0, z: -4.5, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 20.6, y: 0, z: -1.5, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 20.6, y: 0, z: 1.5, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 20.6, y: 0, z: 4.5, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 20.4, y: 0, z: -14.8, yaw: Math.PI / 2, team: 1, cluster: 'full', alternate: true },
    { x: 20.4, y: 0, z: 14.8, yaw: Math.PI / 2, team: 1, cluster: 'full', alternate: true },
  ],
};
