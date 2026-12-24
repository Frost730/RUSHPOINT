import type { MapDefinition } from '../types.js';

// Monsoon Market — 54 x 42 m sheltered coastal market
// Terracotta roofs, striped awnings, clock tower, central fountain,
// looping colonnade arcade, broken diagonal sightline, and two accessible balconies.
export const MONSOON_MARKET: MapDefinition = {
  id: 'monsoon-market',
  name: 'Monsoon Market',
  subtitle: 'Coastal bazaar · Arcade loops & balconies',
  dockNumber: '02',
  width: 54,
  depth: 42,
  bounds: { minX: -27, maxX: 27, minZ: -21, maxZ: 21 },
  floorMat: 'sandstone',
  floorColor: '#D6C3A3',
  floorThickness: 1.4,
  sky: {
    topColor: '#2A6EA6',
    horizonColor: '#F3D9B5',
    groundColor: '#A98A68',
    fogColor: '#EBD1AD',
    fogNear: 56,
    fogFar: 145,
    sunColor: '#FFE8BE',
    sunIntensity: 1.75,
    sunPos: [-28, 44, 30],
    hemiSky: '#FFEBD0',
    hemiGround: '#A58062',
    hemiIntensity: 1.05,
    ambientWaterColor: '#2C8EA8',
  },
  previewCamera: {
    pos: [-26, 17, 24],
    target: [0, 2.5, -1],
  },
  boxes: [
    // Perimeter stucco walls with terracotta caps (butt cleanly at corners — zero Z-fighting!)
    { x: 0, y: 0, z: -21.5, w: 56.0, h: 4.8, d: 1.0, mat: 'stucco', color: '#E8DAC2' },
    { x: 0, y: 0, z: 21.5, w: 56.0, h: 4.8, d: 1.0, mat: 'stucco', color: '#E8DAC2' },
    { x: -27.5, y: 0, z: 0, w: 1.0, h: 4.8, d: 42.0, mat: 'stucco', color: '#E8DAC2' },
    { x: 27.5, y: 0, z: 0, w: 1.0, h: 4.8, d: 42.0, mat: 'stucco', color: '#E8DAC2' },
    { x: 0, y: 4.8, z: -21.5, w: 55.8, h: 0.45, d: 1.4, mat: 'terracotta', solid: false },
    { x: 0, y: 4.8, z: 21.5, w: 55.8, h: 0.45, d: 1.4, mat: 'terracotta', solid: false },

    // --- LANDMARK: Clock Tower (North center edge, iconic skyline) ---
    { id: 'clock_tower_base', x: 0, y: 0, z: -19.2, w: 5.4, h: 12.6, d: 4.2, mat: 'stucco', color: '#EFE5D1' },
    { x: 0, y: 12.6, z: -19.2, w: 6.0, h: 0.6, d: 4.8, mat: 'trim_navy' },
    { x: 0, y: 13.2, z: -19.2, w: 4.4, h: 2.2, d: 3.4, mat: 'terracotta' },
    { x: 0, y: 15.4, z: -19.2, w: 1.4, h: 1.0, d: 1.4, mat: 'gantry_yellow' },

    // --- CENTRAL FOUNTAIN (breaks diagonal sightline across courtyard) ---
    { id: 'fountain_basin', x: 0, y: 0, z: 0, w: 6.2, h: 0.92, d: 6.2, mat: 'sandstone', color: '#C4B39A' },
    { x: 0, y: 0.45, z: 0, w: 5.0, h: 0.5, d: 5.0, mat: 'water', solid: false },
    { id: 'fountain_pillar', x: 0, y: 0, z: 0, w: 2.3, h: 3.8, d: 2.3, mat: 'stucco', color: '#EFE5D1' },
    { x: 0, y: 3.8, z: 0, w: 3.0, h: 0.4, d: 3.0, mat: 'terracotta' },

    // --- Market Stalls / Awning Kiosks (counter sits cleanly in front of backboard — zero Z-fighting!) ---
    // NW stall
    { x: -8.6, y: 0, z: -5.15, w: 3.4, h: 1.3, d: 1.7, mat: 'wood' },
    { x: -8.6, y: 0, z: -6.25, w: 3.4, h: 2.55, d: 0.5, mat: 'stucco' },
    // NE stall
    { x: 8.6, y: 0, z: -5.65, w: 3.4, h: 1.3, d: 1.7, mat: 'wood' },
    { x: 8.6, y: 0, z: -4.55, w: 3.4, h: 2.55, d: 0.5, mat: 'stucco' },
    // SW stall
    { x: -8.6, y: 0, z: 5.65, w: 3.4, h: 1.3, d: 1.7, mat: 'wood' },
    { x: -8.6, y: 0, z: 4.55, w: 3.4, h: 2.55, d: 0.5, mat: 'stucco' },
    // SE stall
    { x: 8.6, y: 0, z: 5.15, w: 3.4, h: 1.3, d: 1.7, mat: 'wood' },
    { x: 8.6, y: 0, z: 6.25, w: 3.4, h: 2.55, d: 0.5, mat: 'stucco' },

    // --- Spawn-blocking market spice screens (zero direct spawn sightlines!) ---
    { x: -14.8, y: 0, z: 0, w: 1.8, h: 2.8, d: 11.4, mat: 'stucco', color: '#E9DBC3', decal: 'W', decalFace: '-x' },
    { x: 14.8, y: 0, z: 0, w: 1.8, h: 2.8, d: 11.4, mat: 'stucco', color: '#E9DBC3', decal: 'E', decalFace: '+x' },
    { x: -13.8, y: 0, z: -8.2, w: 2.0, h: 2.2, d: 2.4, mat: 'crate_coral' },
    { x: 13.8, y: 0, z: 8.2, w: 2.0, h: 2.2, d: 2.4, mat: 'crate_teal' },

    // --- TWO ACCESSIBLE BALCONIES (y = 3.0m) WITH 2 SEPARATE APPROACH RAMPS EACH ---
    // Balcony A (South-West overlooking courtyard)
    { id: 'balcony_sw', x: -10.5, y: 0, z: 13.4, w: 8.4, h: 3.0, d: 4.4, mat: 'sandstone', color: '#CBB692' },
    // Low parapet cover along north edge of SW balcony (leaves shooting & drop openings)
    { x: -13.1, y: 3.0, z: 11.4, w: 2.6, h: 1.0, d: 0.45, mat: 'terracotta' },
    { x: -7.9, y: 3.0, z: 11.4, w: 2.6, h: 1.0, d: 0.45, mat: 'terracotta' },

    // Balcony B (North-East overlooking courtyard)
    { id: 'balcony_ne', x: 10.5, y: 0, z: -13.4, w: 8.4, h: 3.0, d: 4.4, mat: 'sandstone', color: '#CBB692' },
    { x: 13.1, y: 3.0, z: -11.4, w: 2.6, h: 1.0, d: 0.45, mat: 'terracotta' },
    { x: 7.9, y: 3.0, z: -11.4, w: 2.6, h: 1.0, d: 0.45, mat: 'terracotta' },

    // --- Looping Covered Arcade Colonnade Pillars & Terracotta Overhangs ---
    // North arcade overhang roof (headroom 4.2m, recessed inside perimeter walls!)
    { x: -13.5, y: 4.2, z: -19.0, w: 22.0, h: 0.55, d: 3.9, mat: 'terracotta' },
    { x: 13.5, y: 4.2, z: -19.0, w: 22.0, h: 0.55, d: 3.9, mat: 'terracotta' },
    // South arcade overhang roof
    { x: 0, y: 4.2, z: 19.0, w: 50.0, h: 0.55, d: 3.9, mat: 'terracotta' },
    // Arcade pillars (spaced cleanly for wide passageways)
    { x: -19.5, y: 0, z: -17.4, w: 0.9, h: 4.2, d: 0.9, mat: 'stucco' },
    { x: -11.5, y: 0, z: -17.4, w: 0.9, h: 4.2, d: 0.9, mat: 'stucco' },
    { x: -4.5, y: 0, z: -17.4, w: 0.9, h: 4.2, d: 0.9, mat: 'stucco' },
    { x: 4.5, y: 0, z: -17.4, w: 0.9, h: 4.2, d: 0.9, mat: 'stucco' },
    { x: 19.5, y: 0, z: -17.4, w: 0.9, h: 4.2, d: 0.9, mat: 'stucco' },
    { x: -19.5, y: 0, z: 17.4, w: 0.9, h: 4.2, d: 0.9, mat: 'stucco' },
    { x: -10.5, y: 0, z: 17.4, w: 0.9, h: 4.2, d: 0.9, mat: 'stucco' },
    { x: -2.0, y: 0, z: 17.4, w: 0.9, h: 4.2, d: 0.9, mat: 'stucco' },
    { x: 6.5, y: 0, z: 17.4, w: 0.9, h: 4.2, d: 0.9, mat: 'stucco' },
    { x: 15.0, y: 0, z: 17.4, w: 0.9, h: 4.2, d: 0.9, mat: 'stucco' },

    // Side market cover boxes (3v3 / 4v4 outer alleys — clear of small-team gates at |x|=22.0!)
    { x: -24.2, y: 0, z: -9.5, w: 2.2, h: 1.5, d: 2.6, mat: 'crate_teal' },
    { x: -24.2, y: 0, z: 9.5, w: 2.2, h: 1.5, d: 2.6, mat: 'crate_orange' },
    { x: 24.2, y: 0, z: -9.5, w: 2.2, h: 1.5, d: 2.6, mat: 'crate_orange' },
    { x: 24.2, y: 0, z: 9.5, w: 2.2, h: 1.5, d: 2.6, mat: 'crate_teal' },

    // Low courtyard planters / spice crates near balconies
    { x: -1.5, y: 0, z: -9.8, w: 2.2, h: 1.35, d: 1.6, mat: 'crate_orange' },
    { x: 1.5, y: 0, z: 9.8, w: 2.2, h: 1.35, d: 1.6, mat: 'crate_teal' },

    // --- Physical gates for 1v1 and 2v2 (close distant outer arcade wings while keeping balcony ramps reachable) ---
    { id: 'gate_w_outer', x: -22.0, y: 0, z: 0, w: 0.7, h: 2.8, d: 14.0, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_w_n', x: -22.0, y: 0, z: -13.5, w: 0.7, h: 2.8, d: 7.4, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_w_s', x: -22.0, y: 0, z: 13.5, w: 0.7, h: 2.8, d: 7.4, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_e_outer', x: 22.0, y: 0, z: 0, w: 0.7, h: 2.8, d: 14.0, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_e_n', x: 22.0, y: 0, z: -13.5, w: 0.7, h: 2.8, d: 7.4, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_e_s', x: 22.0, y: 0, z: 13.5, w: 0.7, h: 2.8, d: 7.4, mat: 'gate_striped', gateForSmallTeams: true },
    // Seal arcade outer corners on west/east edges in small mode
    { id: 'gate_nw_arc', x: -22.0, y: 0, z: -19.2, w: 0.7, h: 2.8, d: 4.0, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_ne_arc', x: 22.0, y: 0, z: -19.2, w: 0.7, h: 2.8, d: 4.0, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_sw_arc', x: -22.0, y: 0, z: 19.2, w: 0.7, h: 2.8, d: 4.0, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_se_arc', x: 22.0, y: 0, z: 19.2, w: 0.7, h: 2.8, d: 4.0, mat: 'gate_striped', gateForSmallTeams: true },
  ],
  ramps: [
    // SW Balcony approaches (two separate ramps: outer west & inner east)
    { id: 'ramp_sw_west', x: -17.3, z: 13.4, w: 5.2, d: 3.0, yLow: 0, yHigh: 3.0, dir: '+x', mat: 'sandstone', color: '#BFA780' },
    { id: 'ramp_sw_east', x: -3.7, z: 13.4, w: 5.2, d: 3.0, yLow: 0, yHigh: 3.0, dir: '-x', mat: 'sandstone', color: '#BFA780' },

    // NE Balcony approaches (two separate ramps: inner west & outer east)
    { id: 'ramp_ne_west', x: 3.7, z: -13.4, w: 5.2, d: 3.0, yLow: 0, yHigh: 3.0, dir: '+x', mat: 'sandstone', color: '#BFA780' },
    { id: 'ramp_ne_east', x: 17.3, z: -13.4, w: 5.2, d: 3.0, yLow: 0, yHigh: 3.0, dir: '-x', mat: 'sandstone', color: '#BFA780' },
  ],
  decors: [
    // Striped canvas awnings over market stalls (visual only overhead)
    { type: 'awning', x: -8.6, y: 3.2, z: -5.4, w: 4.2, d: 3.4, h: 0.14, rotX: 0.22, color: '#D95D39', color2: '#F7F3E8' },
    { type: 'awning', x: 8.6, y: 3.2, z: -5.4, w: 4.2, d: 3.4, h: 0.14, rotX: 0.22, color: '#22B8CF', color2: '#F7F3E8' },
    { type: 'awning', x: -8.6, y: 3.2, z: 5.4, w: 4.2, d: 3.4, h: 0.14, rotX: -0.22, color: '#F59F00', color2: '#F7F3E8' },
    { type: 'awning', x: 8.6, y: 3.2, z: 5.4, w: 4.2, d: 3.4, h: 0.14, rotX: -0.22, color: '#D95D39', color2: '#F7F3E8' },
    // Clock faces on tower (south & north)
    { type: 'clock', x: 0, y: 10.6, z: -17.02, r: 1.45, color: '#F7F3E8', color2: '#0E2238' },
    // Warm market ground border plane & distant sea hint
    { type: 'water_plane', x: 0, y: -1.8, z: 0, w: 260, d: 260, color: '#2C8EA8' },
    // Low-poly coastal palms / trees outside courtyard walls
    { type: 'tree', x: -31, y: 0, z: -14, r: 2.2, h: 7.5, color: '#4B8B56' },
    { type: 'tree', x: 31, y: 0, z: -12, r: 2.5, h: 8.2, color: '#3F7A4A' },
    { type: 'tree', x: -31, y: 0, z: 12, r: 2.0, h: 6.8, color: '#528F5A' },
    { type: 'tree', x: 31, y: 0, z: 14, r: 2.4, h: 7.4, color: '#4B8B56' },
    { type: 'island', x: 0, y: -1.8, z: -58, r: 34, h: 14, color: '#B89A74' },
    // Decorative lanterns near fountain
    { type: 'lantern', x: -3.2, y: 1.4, z: -3.2, r: 0.25, h: 0.4, color: '#FFCC66' },
    { type: 'lantern', x: 3.2, y: 1.4, z: -3.2, r: 0.25, h: 0.4, color: '#FFCC66' },
    { type: 'lantern', x: -3.2, y: 1.4, z: 3.2, r: 0.25, h: 0.4, color: '#FFCC66' },
    { type: 'lantern', x: 3.2, y: 1.4, z: 3.2, r: 0.25, h: 0.4, color: '#FFCC66' },
  ],
  spawns: [
    // Small (1v1 / 2v2) — pulled inside x=±18.2 behind spice screen walls
    { x: -18.2, y: 0, z: -2.0, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -18.2, y: 0, z: 0.2, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -18.2, y: 0, z: 2.4, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -17.6, y: 0, z: -6.2, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -17.2, y: 0, z: -13.0, yaw: -Math.PI / 2, team: 0, cluster: 'small', alternate: true },
    { x: -17.2, y: 0, z: 6.4, yaw: -Math.PI / 2, team: 0, cluster: 'small', alternate: true },

    { x: 18.2, y: 0, z: -2.4, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 18.2, y: 0, z: -0.2, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 18.2, y: 0, z: 2.0, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 17.6, y: 0, z: 6.2, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 17.2, y: 0, z: 13.0, yaw: Math.PI / 2, team: 1, cluster: 'small', alternate: true },
    { x: 17.2, y: 0, z: -6.4, yaw: Math.PI / 2, team: 1, cluster: 'small', alternate: true },

    // Full (3v3 / 4v4)
    { x: -24.2, y: 0, z: -5.0, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -24.2, y: 0, z: -1.6, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -24.2, y: 0, z: 1.8, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -24.2, y: 0, z: 5.2, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -23.8, y: 0, z: -14.8, yaw: -Math.PI / 2, team: 0, cluster: 'full', alternate: true },
    { x: -23.8, y: 0, z: 14.8, yaw: -Math.PI / 2, team: 0, cluster: 'full', alternate: true },

    { x: 24.2, y: 0, z: -5.0, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 24.2, y: 0, z: -1.6, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 24.2, y: 0, z: 1.8, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 24.2, y: 0, z: 5.2, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 23.8, y: 0, z: -14.8, yaw: Math.PI / 2, team: 1, cluster: 'full', alternate: true },
    { x: 23.8, y: 0, z: 14.8, yaw: Math.PI / 2, team: 1, cluster: 'full', alternate: true },
  ],
};
