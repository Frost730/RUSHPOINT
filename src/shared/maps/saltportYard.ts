import type { MapDefinition } from '../types.js';

// Saltport Yard — 78 x 58 m (Dust2-scale three-lane Mediterranean port town)
// Warm golden limestone walls, mid double-arch doors (classic sniper/rifle duel lane),
// West A-Site plaza with elevated balcony ramp, East B-Yard covered boat tunnel & courtyard.
export const SALTPORT_YARD: MapDefinition = {
  id: 'saltport-yard',
  name: 'Saltport Yard',
  subtitle: 'Three-lane port town · Mid doors & plazas',
  dockNumber: '04',
  width: 78,
  depth: 58,
  bounds: { minX: -39, maxX: 39, minZ: -29, maxZ: 29 },
  floorMat: 'sandstone',
  floorColor: '#DCC49E',
  floorThickness: 1.6,
  sky: {
    topColor: '#2475BA',
    horizonColor: '#F2DFC2',
    groundColor: '#9E825E',
    fogColor: '#EBD7B8',
    fogNear: 76,
    fogFar: 195,
    sunColor: '#FFEFC9',
    sunIntensity: 1.80,
    sunPos: [44, 58, 36],
    hemiSky: '#C7E6FF',
    hemiGround: '#A07C56',
    hemiIntensity: 1.08,
    ambientWaterColor: '#1E7EA6',
  },
  previewCamera: {
    pos: [-42, 27, 36],
    target: [0, 2.0, 0],
  },
  boxes: [
    // Perimeter limestone town walls with terracotta caps (butt cleanly at corners — zero Z-fighting!)
    { x: 0, y: 0, z: -29.6, w: 80.4, h: 5.2, d: 1.2, mat: 'stucco', color: '#E8D6B9' },
    { x: 0, y: 0, z: 29.6, w: 80.4, h: 5.2, d: 1.2, mat: 'stucco', color: '#E8D6B9' },
    { x: -39.6, y: 0, z: 0, w: 1.2, h: 5.2, d: 58.0, mat: 'stucco', color: '#E8D6B9' },
    { x: 39.6, y: 0, z: 0, w: 1.2, h: 5.2, d: 58.0, mat: 'stucco', color: '#E8D6B9' },
    { x: 0, y: 5.2, z: -29.6, w: 80.6, h: 0.45, d: 1.5, mat: 'terracotta', solid: false },
    { x: 0, y: 5.2, z: 29.6, w: 80.6, h: 0.45, d: 1.5, mat: 'terracotta', solid: false },

    // Dock markings
    { x: -30, y: 0.01, z: 0, w: 4.0, h: 0.02, d: 4.0, mat: 'sandstone', color: '#DCC49E', solid: false, decal: 'A-LONG', decalFace: '+y' },
    { x: 30, y: 0.01, z: 0, w: 4.0, h: 0.02, d: 4.0, mat: 'sandstone', color: '#DCC49E', solid: false, decal: 'B-YARD', decalFace: '+y' },

    // --- CENTER MID ARCHWAY & DOUBLE DOORS (classic Dust2 peek lane!) ---
    // North & South mid divider buildings carving out a clean central avenue (z in [-7, 7])
    { id: 'mid_wall_north', x: 0, y: 0, z: -12.4, w: 12.0, h: 5.4, d: 7.4, mat: 'stucco', color: '#EADCC2', decal: 'MID', decalFace: '+z' },
    { x: 0, y: 5.4, z: -12.4, w: 12.4, h: 0.5, d: 7.8, mat: 'terracotta', solid: false },
    { id: 'mid_wall_south', x: 0, y: 0, z: 12.4, w: 12.0, h: 5.4, d: 7.4, mat: 'stucco', color: '#EADCC2' },
    { x: 0, y: 5.4, z: 12.4, w: 12.4, h: 0.5, d: 7.8, mat: 'terracotta', solid: false },

    // Classic angled Mid double doors (leaves tactical peek gap off-center while blocking direct spawn-to-spawn sniping!)
    { id: 'mid_door_n', x: -0.9, y: 0, z: -3.2, w: 1.0, h: 3.6, d: 5.4, mat: 'wood', color: '#7D5436', decal: '04', decalFace: '-x' },
    { id: 'mid_door_s', x: 0.9, y: 0, z: 3.2, w: 1.0, h: 3.6, d: 5.4, mat: 'wood', color: '#7D5436' },
    // Overhead mid bridge beam (clear headroom 4.4m, recessed cleanly below 5.4m roofs!)
    { x: 0, y: 4.4, z: 0, w: 6.4, h: 0.9, d: 17.4, mat: 'stucco', color: '#E2D0B1' },
    // Mid tactical crate boxes (Xbox-inspired jump/cover crate!)
    { x: -4.2, y: 0, z: 0.6, w: 2.0, h: 1.25, d: 2.0, mat: 'crate_ivory' },
    { x: 4.2, y: 0, z: -0.6, w: 2.0, h: 1.25, d: 2.0, mat: 'crate_teal' },

    // --- NORTH LANE: A-SITE PLAZA & ELEVATED SHORT/CATWALK (y = 2.6m) ---
    { id: 'a_platform', x: 0, y: 0, z: -23.0, w: 16.0, h: 2.6, d: 8.2, mat: 'sandstone', color: '#CBB188', decal: 'SITE A', decalFace: '+z' },
    // Low parapet shooting cover on A-site plaza
    { x: -4.8, y: 2.6, z: -19.2, w: 3.6, h: 1.05, d: 0.6, mat: 'terracotta' },
    { x: 4.8, y: 2.6, z: -19.2, w: 3.6, h: 1.05, d: 0.6, mat: 'terracotta' },
    { x: 0, y: 2.6, z: -23.4, w: 2.8, h: 1.4, d: 2.4, mat: 'crate_orange' },
    // Site A approach sightline-breaker walls & stacked crates
    { x: -18.5, y: 0, z: -19.5, w: 2.6, h: 3.8, d: 7.2, mat: 'stucco', color: '#E5D3B3' },
    { x: 18.5, y: 0, z: -19.5, w: 2.6, h: 3.8, d: 7.2, mat: 'stucco', color: '#E5D3B3' },
    { x: -16.0, y: 0, z: -10.0, w: 2.6, h: 2.4, d: 3.6, mat: 'crate_coral' },
    { x: 16.0, y: 0, z: -10.0, w: 2.6, h: 2.4, d: 3.6, mat: 'crate_teal' },

    // --- SOUTH LANE: B-YARD COVERED BOAT TUNNEL & COURTYARD (headroom 3.8m, zero Z-fighting!) ---
    { id: 'b_tunnel_wall_n', x: 0, y: 0, z: 18.0, w: 22.0, h: 3.8, d: 1.2, mat: 'stucco', color: '#DFCCA9' },
    { id: 'b_tunnel_wall_s', x: 0, y: 0, z: 26.2, w: 22.0, h: 3.8, d: 1.2, mat: 'stucco', color: '#DFCCA9' },
    { id: 'b_tunnel_roof', x: 0, y: 3.8, z: 22.1, w: 22.3, h: 0.8, d: 9.7, mat: 'wood', color: '#7D583B', decal: 'TUNNEL', decalFace: '-x' },
    // Staggered boat crates flush against B tunnel walls (zero narrow rear slit!)
    { x: -5.2, y: 0, z: 19.5, w: 2.6, h: 1.55, d: 1.8, mat: 'crate_orange' },
    { x: 5.2, y: 0, z: 24.7, w: 2.6, h: 1.55, d: 1.8, mat: 'crate_teal' },
    // B-Yard outer pillar & crate cover
    { x: -18.5, y: 0, z: 19.8, w: 2.6, h: 3.4, d: 6.4, mat: 'stucco', color: '#E5D3B3' },
    { x: 18.5, y: 0, z: 19.8, w: 2.6, h: 3.4, d: 6.4, mat: 'stucco', color: '#E5D3B3' },
    { x: -16.0, y: 0, z: 9.6, w: 2.6, h: 2.2, d: 3.4, mat: 'crate_teal' },
    { x: 16.0, y: 0, z: 9.6, w: 2.6, h: 2.2, d: 3.4, mat: 'crate_orange' },

    // --- Spawn Courtyard Defensive Screens (zero direct spawn-to-spawn sightlines!) ---
    // West (Cyan)
    { x: -24.5, y: 0, z: 0, w: 2.2, h: 3.4, d: 10.6, mat: 'stucco', color: '#EADCC2', decal: 'W4', decalFace: '-x' },
    { x: -28.6, y: 0, z: -13.0, w: 3.2, h: 2.4, d: 2.4, mat: 'crate_teal' },
    { x: -28.6, y: 0, z: 13.0, w: 3.2, h: 2.4, d: 2.4, mat: 'crate_orange' },
    // East (Amber)
    { x: 24.5, y: 0, z: 0, w: 2.2, h: 3.4, d: 10.6, mat: 'stucco', color: '#EADCC2', decal: 'E4', decalFace: '+x' },
    { x: 28.6, y: 0, z: -13.0, w: 3.2, h: 2.4, d: 2.4, mat: 'crate_orange' },
    { x: 28.6, y: 0, z: 13.0, w: 3.2, h: 2.4, d: 2.4, mat: 'crate_coral' },

    // Extra Dust2-style sniper duel corner cover along long lanes
    { x: -25.5, y: 0, z: -24.2, w: 2.2, h: 1.5, d: 2.2, mat: 'crate_ivory' },
    { x: 25.5, y: 0, z: -24.2, w: 2.2, h: 1.5, d: 2.2, mat: 'crate_ivory' },
    { x: -25.5, y: 0, z: 24.2, w: 2.2, h: 1.5, d: 2.2, mat: 'crate_ivory' },
    { x: 25.5, y: 0, z: 24.2, w: 2.2, h: 1.5, d: 2.2, mat: 'crate_ivory' },

    // --- Physical gates for 1v1 and 2v2 (close distant outer north/south long wings, keep Mid + B/A-inner!) ---
    { id: 'gate_nw', x: -18.5, y: 0, z: -26.2, w: 1.0, h: 3.4, d: 6.2, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_ne', x: 18.5, y: 0, z: -26.2, w: 1.0, h: 3.4, d: 6.2, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_sw', x: -18.5, y: 0, z: 26.0, w: 1.0, h: 3.4, d: 6.2, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_se', x: 18.5, y: 0, z: 26.0, w: 1.0, h: 3.4, d: 6.2, mat: 'gate_striped', gateForSmallTeams: true },
    // Seal far back wings |x| > 29.0 in small mode? Better: keep spawns inside x = ±28
    { id: 'gate_w_outer_n', x: -32.0, y: 0, z: -21.0, w: 1.0, h: 3.4, d: 16.0, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_e_outer_n', x: 32.0, y: 0, z: -21.0, w: 1.0, h: 3.4, d: 16.0, mat: 'gate_striped', gateForSmallTeams: true },
  ],
  ramps: [
    // Two wide ramps climbing to elevated Site A plaza (slope = 2.6 / 5.4 = 0.48!)
    { id: 'a_ramp_west', x: -10.7, z: -23.0, w: 5.4, d: 4.4, yLow: 0, yHigh: 2.6, dir: '+x', mat: 'sandstone', color: '#C2A67D' },
    { id: 'a_ramp_east', x: 10.7, z: -23.0, w: 5.4, d: 4.4, yLow: 0, yHigh: 2.6, dir: '-x', mat: 'sandstone', color: '#C2A67D' },
  ],
  decors: [
    { type: 'water_plane', x: 0, y: -2.2, z: 0, w: 340, d: 340, color: '#1E7EA6' },
    // Mediterranean awnings framing Mid & plazas
    { type: 'awning', x: -14.8, y: 3.4, z: -10.0, w: 3.8, d: 5.0, h: 0.14, rotZ: 0.18, color: '#22B8CF', color2: '#F7F3E8' },
    { type: 'awning', x: 14.8, y: 3.4, z: 9.6, w: 3.8, d: 5.0, h: 0.14, rotZ: -0.18, color: '#D95D39', color2: '#F7F3E8' },
    // Distant coastal hills & palm trees framing skyline
    { type: 'island', x: -78, y: -2.2, z: -58, r: 36, h: 18, color: '#9E855F' },
    { type: 'island', x: 74, y: -2.2, z: -64, r: 42, h: 22, color: '#8F7552' },
    { type: 'tree', x: -46, y: 0, z: -18, r: 2.6, h: 8.6, color: '#4B8B56' },
    { type: 'tree', x: 46, y: 0, z: 16, r: 2.5, h: 8.2, color: '#528F5A' },
    { type: 'tree', x: -46, y: 0, z: 20, r: 2.3, h: 7.4, color: '#447A4B' },
    { type: 'tree', x: 46, y: 0, z: -18, r: 2.4, h: 8.0, color: '#4B8B56' },
    { type: 'mast', x: 0, y: 5.8, z: -12.4, r: 0.16, h: 7.5, color: '#EDE7D8' },
    { type: 'flag', x: 0, y: 12.6, z: -12.4, w: 2.2, h: 1.0, color: '#F26419' },
  ],
  spawns: [
    // Small (1v1 / 2v2) — pulled inside behind defensive courtyards
    { x: -28.0, y: 0, z: -3.0, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -28.0, y: 0, z: -0.5, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -28.0, y: 0, z: 2.0, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -28.0, y: 0, z: 4.5, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -26.5, y: 0, z: -10.0, yaw: -Math.PI / 2, team: 0, cluster: 'small', alternate: true },
    { x: -26.5, y: 0, z: 10.0, yaw: -Math.PI / 2, team: 0, cluster: 'small', alternate: true },

    { x: 28.0, y: 0, z: -3.0, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 28.0, y: 0, z: -0.5, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 28.0, y: 0, z: 2.0, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 28.0, y: 0, z: 4.5, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 26.5, y: 0, z: -10.0, yaw: Math.PI / 2, team: 1, cluster: 'small', alternate: true },
    { x: 26.5, y: 0, z: 10.0, yaw: Math.PI / 2, team: 1, cluster: 'small', alternate: true },

    // Full (3v3 / 4v4)
    { x: -34.5, y: 0, z: -5.0, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -34.5, y: 0, z: -1.6, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -34.5, y: 0, z: 1.8, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -34.5, y: 0, z: 5.2, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -34.0, y: 0, z: -21.0, yaw: -Math.PI / 2, team: 0, cluster: 'full', alternate: true },
    { x: -34.0, y: 0, z: 21.0, yaw: -Math.PI / 2, team: 0, cluster: 'full', alternate: true },

    { x: 34.5, y: 0, z: -5.0, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 34.5, y: 0, z: -1.6, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 34.5, y: 0, z: 1.8, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 34.5, y: 0, z: 5.2, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 34.0, y: 0, z: -21.0, yaw: Math.PI / 2, team: 1, cluster: 'full', alternate: true },
    { x: 34.0, y: 0, z: 21.0, yaw: Math.PI / 2, team: 1, cluster: 'full', alternate: true },
  ],
};
