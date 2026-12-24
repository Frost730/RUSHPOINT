import type { MapDefinition } from '../types.js';

// Relay Ridge — 64 x 48 m green coastal hill station
// White satellite dish on high ridge, red rock terraces, concrete service tunnel,
// contested ridge with two challenge ramps, readable skyline against the sky.
export const RELAY_RIDGE: MapDefinition = {
  id: 'relay-ridge',
  name: 'Relay Ridge',
  subtitle: 'Hill station · High ridge & service tunnel',
  dockNumber: '03',
  width: 64,
  depth: 48,
  bounds: { minX: -32, maxX: 32, minZ: -24, maxZ: 24 },
  floorMat: 'grass',
  floorColor: '#5B8F56',
  floorThickness: 1.6,
  sky: {
    topColor: '#2369B8',
    horizonColor: '#CBE7F4',
    groundColor: '#5D8051',
    fogColor: '#CBE7F4',
    fogNear: 68,
    fogFar: 170,
    sunColor: '#FFF9E8',
    sunIntensity: 1.75,
    sunPos: [36, 52, -24],
    hemiSky: '#BEE4FF',
    hemiGround: '#916B54',
    hemiIntensity: 1.05,
    ambientWaterColor: '#307BA0',
  },
  previewCamera: {
    pos: [-32, 19, 26],
    target: [0, 3.2, -2],
  },
  boxes: [
    // Perimeter red rock ridge boundary walls (butt cleanly at corners — zero Z-fighting!)
    { x: 0, y: 0, z: -24.6, w: 66.4, h: 3.8, d: 1.2, mat: 'rock_red' },
    { x: 0, y: 0, z: 24.6, w: 66.4, h: 3.8, d: 1.2, mat: 'rock_red' },
    { x: -32.6, y: 0, z: 0, w: 1.2, h: 3.8, d: 48.0, mat: 'rock_red' },
    { x: 32.6, y: 0, z: 0, w: 1.2, h: 3.8, d: 48.0, mat: 'rock_red' },

    // --- CONTESTED CENTRAL HIGH RIDGE (y = 3.0m) ---
    { id: 'central_ridge', x: 0, y: 0, z: -3.0, w: 18.0, h: 3.0, d: 13.0, mat: 'rock_red', decal: '03', decalFace: '+z' },
    // Grass cap top of ridge (visual surface layer slightly inset)
    { x: 0, y: 2.95, z: -3.0, w: 17.6, h: 0.08, d: 12.6, mat: 'grass', color: '#6AA160', solid: false },

    // LANDMARK: Satellite Dish Concrete Relay Base (on top of central ridge)
    { id: 'dish_pedestal', x: 0, y: 3.0, z: -6.2, w: 4.8, h: 2.6, d: 3.8, mat: 'concrete', color: '#C6CDD1' },
    { x: 0, y: 5.6, z: -6.2, w: 2.0, h: 1.6, d: 2.0, mat: 'metal' },
    // Low tactical cabinets & red rock cover along ridge rim
    { x: -5.4, y: 3.0, z: 1.6, w: 2.6, h: 1.2, d: 1.2, mat: 'crate_ivory' },
    { x: 5.4, y: 3.0, z: 1.6, w: 2.6, h: 1.2, d: 1.2, mat: 'crate_orange' },
    { x: -5.8, y: 3.0, z: -5.2, w: 1.8, h: 1.35, d: 1.4, mat: 'crate_teal' },
    { x: 5.8, y: 3.0, z: -5.2, w: 1.8, h: 1.35, d: 1.4, mat: 'crate_coral' },
    { x: 0, y: 3.0, z: 0.6, w: 3.2, h: 1.1, d: 1.2, mat: 'concrete', color: '#ABB4B9' },

    // --- PROTECTED CONCRETE SERVICE TUNNEL (South low route, headroom 3.6m, zero coplanar overlap!) ---
    { id: 'tunnel_wall_north', x: 0, y: 0, z: 8.6, w: 24.0, h: 3.6, d: 1.4, mat: 'concrete', color: '#9BA6AB' },
    { id: 'tunnel_wall_south', x: 0, y: 0, z: 17.4, w: 24.0, h: 3.6, d: 1.4, mat: 'concrete', color: '#9BA6AB' },
    { id: 'tunnel_roof', x: 0, y: 3.6, z: 13.0, w: 24.3, h: 0.9, d: 10.5, mat: 'concrete', color: '#8A969C', decal: 'TUNNEL', decalFace: '-x' },
    // Grass berm on top of tunnel roof
    { x: 0, y: 4.5, z: 13.0, w: 22.8, h: 0.55, d: 9.0, mat: 'grass', color: '#588B53' },
    // Interior staggered generator cover (blocks direct sight through tunnel)
    { x: -4.6, y: 0, z: 11.4, w: 2.6, h: 1.65, d: 1.8, mat: 'crate_orange' },
    { x: 4.6, y: 0, z: 14.6, w: 2.6, h: 1.65, d: 1.8, mat: 'crate_teal' },

    // --- NORTHERN RED ROCK TERRACE (3v3 & 4v4 flank, y = 1.5m) ---
    { id: 'north_terrace', x: 0, y: 0, z: -17.5, w: 24.0, h: 1.5, d: 6.2, mat: 'rock_red' },
    { x: 0, y: 1.45, z: -17.5, w: 23.6, h: 0.08, d: 5.8, mat: 'grass', color: '#6AA160', solid: false },
    { x: 0, y: 1.5, z: -17.6, w: 3.0, h: 1.5, d: 2.0, mat: 'crate_ivory' },
    { x: -7.5, y: 1.5, z: -16.8, w: 2.2, h: 1.25, d: 1.4, mat: 'crate_coral' },
    { x: 7.5, y: 1.5, z: -16.8, w: 2.2, h: 1.25, d: 1.4, mat: 'crate_teal' },

    // Staggered red rock blast cover between ridge and tunnel (leaves open escape lanes on BOTH ends!)
    { x: -4.2, y: 0, z: 5.7, w: 2.2, h: 2.35, d: 1.8, mat: 'rock_red' },
    { x: 4.2, y: 0, z: 5.7, w: 2.2, h: 2.35, d: 1.8, mat: 'rock_red' },

    // --- West & East Approach Bunkers / Outcrops (block spawn-to-spawn sightlines!) ---
    { x: -17.6, y: 0, z: -2.2, w: 2.4, h: 3.0, d: 5.8, mat: 'concrete', color: '#B4BEC2' },
    { x: 17.6, y: 0, z: -2.2, w: 2.4, h: 3.0, d: 5.8, mat: 'concrete', color: '#B4BEC2' },
    { x: -16.8, y: 0, z: 13.0, w: 2.0, h: 2.5, d: 3.2, mat: 'rock_red' },
    { x: 16.8, y: 0, z: 13.0, w: 2.0, h: 2.5, d: 3.2, mat: 'rock_red' },
    { x: -16.0, y: 0, z: -11.5, w: 2.8, h: 2.2, d: 2.2, mat: 'crate_teal' },
    { x: 16.0, y: 0, z: -11.5, w: 2.8, h: 2.2, d: 2.2, mat: 'crate_orange' },

    // Outer wing rock cover (3v3 / 4v4)
    { x: -24.5, y: 0, z: -14.5, w: 2.6, h: 2.1, d: 2.4, mat: 'rock_red' },
    { x: 24.5, y: 0, z: -14.5, w: 2.6, h: 2.1, d: 2.4, mat: 'rock_red' },
    { x: -24.5, y: 0, z: 11.2, w: 2.6, h: 1.8, d: 2.4, mat: 'crate_ivory' },
    { x: 24.5, y: 0, z: 11.2, w: 2.6, h: 1.8, d: 2.4, mat: 'crate_ivory' },

    // --- Physical Gates for 1v1 and 2v2 (close distant far-corner strips while keeping EVERY drop zone escapable!) ---
    { id: 'gate_n_west', x: -17.0, y: 0, z: -18.2, w: 0.8, h: 3.0, d: 11.8, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_n_east', x: 17.0, y: 0, z: -18.2, w: 0.8, h: 3.0, d: 11.8, mat: 'gate_striped', gateForSmallTeams: true },
    // Close south edge flank beyond tunnel wall
    { id: 'gate_s_west', x: -12.0, y: 0, z: 21.0, w: 0.8, h: 2.8, d: 6.4, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_s_east', x: 12.0, y: 0, z: 21.0, w: 0.8, h: 2.8, d: 6.4, mat: 'gate_striped', gateForSmallTeams: true },
  ],
  ramps: [
    // Two wide challenge ramps up to the Central High Ridge (slope = 3.0 / 6.0 = 0.50!)
    { id: 'ridge_ramp_west', x: -12.0, z: -3.0, w: 6.0, d: 4.8, yLow: 0, yHigh: 3.0, dir: '+x', mat: 'concrete', color: '#BFC8CC' },
    { id: 'ridge_ramp_east', x: 12.0, z: -3.0, w: 6.0, d: 4.8, yLow: 0, yHigh: 3.0, dir: '-x', mat: 'concrete', color: '#BFC8CC' },

    // Gentle ramps onto the Northern Red Rock Terrace (slope = 1.5 / 4.2 = 0.36)
    { id: 'terrace_ramp_west', x: -14.1, z: -17.5, w: 4.2, d: 3.4, yLow: 0, yHigh: 1.5, dir: '+x', mat: 'rock_red' },
    { id: 'terrace_ramp_east', x: 14.1, z: -17.5, w: 4.2, d: 3.4, yLow: 0, yHigh: 1.5, dir: '-x', mat: 'rock_red' },
  ],
  decors: [
    // Iconic angled White Satellite Dish towering against the sky
    { type: 'dish', x: 0, y: 7.4, z: -6.2, r: 4.6, rotX: -0.58, rotY: 0.45, color: '#F4F6F8', color2: '#F26419' },
    // Secondary slender relay radio mast
    { type: 'mast', x: -7.2, y: 3.0, z: -8.2, r: 0.14, h: 11.2, color: '#EDE7D8' },
    { type: 'flag', x: -7.2, y: 13.0, z: -8.2, w: 1.8, h: 0.85, color: '#F26419' },
    // Distant hills & coastline framing the skyline
    { type: 'island', x: -66, y: -6, z: -52, r: 34, h: 20, color: '#4E7D4E' },
    { type: 'island', x: 60, y: -6, z: -48, r: 38, h: 24, color: '#456F4A' },
    { type: 'island', x: 0, y: -8, z: -78, r: 46, h: 18, color: '#618C5B' },
    { type: 'water_plane', x: 0, y: -8, z: 0, w: 300, d: 300, color: '#307BA0' },
    // Pine/hill station trees outside the fence
    { type: 'tree', x: -37, y: 0, z: -16, r: 2.4, h: 8.5, color: '#3B6F42' },
    { type: 'tree', x: -36, y: 0, z: 12, r: 2.1, h: 7.6, color: '#447A4B' },
    { type: 'tree', x: 37, y: 0, z: -14, r: 2.6, h: 9.0, color: '#3B6F42' },
    { type: 'tree', x: 36, y: 0, z: 14, r: 2.2, h: 7.8, color: '#4B8251' },
    { type: 'tree', x: -16, y: 0, z: -29, r: 2.5, h: 8.4, color: '#3F7246' },
    { type: 'tree', x: 18, y: 0, z: -28, r: 2.3, h: 7.8, color: '#467B4C' },
  ],
  spawns: [
    // Small (1v1 / 2v2) — pulled inside behind approach bunkers
    { x: -21.6, y: 0, z: -4.2, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -21.6, y: 0, z: -1.4, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -21.6, y: 0, z: 1.4, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -20.8, y: 0, z: 6.2, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -20.5, y: 0, z: 13.0, yaw: -Math.PI / 2, team: 0, cluster: 'small', alternate: true },
    { x: -20.5, y: 0, z: -9.0, yaw: -Math.PI / 2, team: 0, cluster: 'small', alternate: true },

    { x: 21.6, y: 0, z: -4.2, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 21.6, y: 0, z: -1.4, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 21.6, y: 0, z: 1.4, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 20.8, y: 0, z: 6.2, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 20.5, y: 0, z: 13.0, yaw: Math.PI / 2, team: 1, cluster: 'small', alternate: true },
    { x: 20.5, y: 0, z: -9.0, yaw: Math.PI / 2, team: 1, cluster: 'small', alternate: true },

    // Full (3v3 / 4v4)
    { x: -28.0, y: 0, z: -6.0, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -28.0, y: 0, z: -2.0, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -28.0, y: 0, z: 2.0, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -28.0, y: 0, z: 6.0, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -28.2, y: 0, z: -16.5, yaw: -Math.PI / 2, team: 0, cluster: 'full', alternate: true },
    { x: -28.2, y: 0, z: 14.5, yaw: -Math.PI / 2, team: 0, cluster: 'full', alternate: true },

    { x: 28.0, y: 0, z: -6.0, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 28.0, y: 0, z: -2.0, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 28.0, y: 0, z: 2.0, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 28.0, y: 0, z: 6.0, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 28.2, y: 0, z: -16.5, yaw: Math.PI / 2, team: 1, cluster: 'full', alternate: true },
    { x: 28.2, y: 0, z: 14.5, yaw: Math.PI / 2, team: 1, cluster: 'full', alternate: true },
  ],
};
