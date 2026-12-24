import type { MapDefinition } from '../types.js';

// Saffron Kasbah — 80 x 60 m (Dust2-scale sun-baked fortress & oasis market)
// Saffron ochre & limestone walls, North Long watchtower terrace (sniper duel line),
// Central Mid Twin-Gate courtyard, South covered Cistern Vault tunnel.
export const SAFFRON_KASBAH: MapDefinition = {
  id: 'saffron-kasbah',
  name: 'Saffron Kasbah',
  subtitle: 'Desert fortress · Long ramp & twin gate',
  dockNumber: '05',
  width: 80,
  depth: 60,
  bounds: { minX: -40, maxX: 40, minZ: -30, maxZ: 30 },
  floorMat: 'sandstone',
  floorColor: '#D9BC8C',
  floorThickness: 1.6,
  sky: {
    topColor: '#2260A8',
    horizonColor: '#F6D6A8',
    groundColor: '#A87D4E',
    fogColor: '#F0CFA0',
    fogNear: 78,
    fogFar: 205,
    sunColor: '#FFE8B6',
    sunIntensity: 1.82,
    sunPos: [-46, 56, 38],
    hemiSky: '#FFE8C7',
    hemiGround: '#9E6E46',
    hemiIntensity: 1.08,
    ambientWaterColor: '#287D9C',
  },
  previewCamera: {
    pos: [42, 28, 36],
    target: [0, 2.5, 0],
  },
  boxes: [
    // Perimeter sandstone fortress walls (butt cleanly at corners — zero Z-fighting!)
    { x: 0, y: 0, z: -30.6, w: 82.4, h: 5.4, d: 1.2, mat: 'rock_red', color: '#BC7C46' },
    { x: 0, y: 0, z: 30.6, w: 82.4, h: 5.4, d: 1.2, mat: 'rock_red', color: '#BC7C46' },
    { x: -40.6, y: 0, z: 0, w: 1.2, h: 5.4, d: 60.0, mat: 'rock_red', color: '#BC7C46' },
    { x: 40.6, y: 0, z: 0, w: 1.2, h: 5.4, d: 60.0, mat: 'rock_red', color: '#BC7C46' },

    // --- CENTER MID COURTYARD & TWIN MINARET GATE ---
    { id: 'kasbah_mid_pillar_n', x: 0, y: 0, z: -7.5, w: 4.8, h: 10.5, d: 4.4, mat: 'stucco', color: '#EFE0C4', decal: '05', decalFace: '+z' },
    { x: 0, y: 10.5, z: -7.5, w: 5.4, h: 0.6, d: 5.0, mat: 'hull_blue', solid: false },
    { id: 'kasbah_mid_pillar_s', x: 0, y: 0, z: 7.5, w: 4.8, h: 10.5, d: 4.4, mat: 'stucco', color: '#EFE0C4' },
    { x: 0, y: 10.5, z: 7.5, w: 5.4, h: 0.6, d: 5.0, mat: 'hull_blue', solid: false },
    // Arch bridge connecting the twin minaret towers (headroom 4.6m)
    { x: 0, y: 4.6, z: 0, w: 4.2, h: 1.1, d: 11.4, mat: 'terracotta' },
    // Central oasis water basin blocking exact center sniper pixel
    { id: 'oasis_basin', x: 0, y: 0, z: 0, w: 4.6, h: 0.88, d: 4.6, mat: 'sandstone', color: '#C2A880' },
    { x: 0, y: 0.45, z: 0, w: 3.4, h: 0.48, d: 3.4, mat: 'water', solid: false },
    { x: 0, y: 0, z: 0, w: 1.8, h: 2.8, d: 1.8, mat: 'crate_ivory' },

    // Side wing dividers creating classic three-lane fortress structure
    { x: -12.8, y: 0, z: -13.0, w: 10.4, h: 4.4, d: 3.8, mat: 'stucco', color: '#EBD7B7' },
    { x: 12.8, y: 0, z: -13.0, w: 10.4, h: 4.4, d: 3.8, mat: 'stucco', color: '#EBD7B7' },
    { x: -12.8, y: 0, z: 13.0, w: 10.4, h: 4.4, d: 3.8, mat: 'stucco', color: '#EBD7B7' },
    { x: 12.8, y: 0, z: 13.0, w: 10.4, h: 4.4, d: 3.8, mat: 'stucco', color: '#EBD7B7' },

    // --- NORTH LONG WATCHTOWER TERRACE (y = 3.0m, sniper/rifle duel lane!) ---
    { id: 'long_terrace', x: 0, y: 0, z: -24.2, w: 18.0, h: 3.0, d: 7.4, mat: 'rock_red', color: '#C0824E', decal: 'LONG', decalFace: '+z' },
    { x: -5.6, y: 3.0, z: -20.8, w: 3.6, h: 1.15, d: 0.6, mat: 'stucco' },
    { x: 5.6, y: 3.0, z: -20.8, w: 3.6, h: 1.15, d: 0.6, mat: 'stucco' },
    { x: 0, y: 3.0, z: -24.5, w: 2.6, h: 1.65, d: 2.4, mat: 'crate_teal' },

    // Long lane cover pillars
    { x: -21.0, y: 0, z: -23.5, w: 2.4, h: 2.2, d: 2.8, mat: 'crate_orange' },
    { x: 21.0, y: 0, z: -23.5, w: 2.4, h: 2.2, d: 2.8, mat: 'crate_orange' },

    // --- SOUTH COVERED CISTERN VAULT (headroom 3.8m, zero Z-fighting!) ---
    { id: 'cistern_wall_n', x: 0, y: 0, z: 18.2, w: 20.0, h: 3.8, d: 1.2, mat: 'stucco', color: '#E3CAA0' },
    { id: 'cistern_wall_s', x: 0, y: 0, z: 26.8, w: 20.0, h: 3.8, d: 1.2, mat: 'stucco', color: '#E3CAA0' },
    { id: 'cistern_roof', x: 0, y: 3.8, z: 22.5, w: 20.3, h: 0.8, d: 10.1, mat: 'terracotta', decal: 'VAULT', decalFace: '-x' },
    // Inside cistern staggered cover flush against vault walls (zero narrow rear slit!)
    { x: -4.8, y: 0, z: 19.7, w: 2.8, h: 1.75, d: 1.8, mat: 'crate_coral' },
    { x: 4.8, y: 0, z: 25.3, w: 2.8, h: 1.75, d: 1.8, mat: 'crate_teal' },

    // Mid courtyard tactical cover blocks
    { x: -11.5, y: 0, z: -2.2, w: 2.0, h: 1.4, d: 2.8, mat: 'crate_orange' },
    { x: 11.5, y: 0, z: 2.2, w: 2.0, h: 1.4, d: 2.8, mat: 'crate_teal' },
    { x: -11.5, y: 0, z: 5.2, w: 2.0, h: 2.2, d: 2.0, mat: 'crate_ivory' },
    { x: 11.5, y: 0, z: -5.2, w: 2.0, h: 2.2, d: 2.0, mat: 'crate_ivory' },

    // --- Spawn defensive fortress bastions (zero direct spawn-to-spawn sightlines!) ---
    { x: -24.5, y: 0, z: 0, w: 2.4, h: 3.8, d: 11.4, mat: 'stucco', color: '#EFE0C4', decal: 'W5', decalFace: '-x' },
    { x: 24.5, y: 0, z: 0, w: 2.4, h: 3.8, d: 11.4, mat: 'stucco', color: '#EFE0C4', decal: 'E5', decalFace: '+x' },
    { x: -24.0, y: 0, z: -13.0, w: 2.8, h: 2.4, d: 3.2, mat: 'crate_teal' },
    { x: 24.0, y: 0, z: -13.0, w: 2.8, h: 2.4, d: 3.2, mat: 'crate_orange' },
    { x: -24.0, y: 0, z: 13.0, w: 2.8, h: 2.4, d: 3.2, mat: 'crate_orange' },
    { x: 24.0, y: 0, z: 13.0, w: 2.8, h: 2.4, d: 3.2, mat: 'crate_teal' },

    // --- Physical gates for 1v1 and 2v2 (close outer back edges, preserve Mid + Watchtower + Vault!) ---
    { id: 'gate_nw', x: -22.5, y: 0, z: -27.5, w: 1.0, h: 3.4, d: 5.2, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_ne', x: 22.5, y: 0, z: -27.5, w: 1.0, h: 3.4, d: 5.2, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_sw', x: -22.5, y: 0, z: 27.5, w: 1.0, h: 3.4, d: 5.2, mat: 'gate_striped', gateForSmallTeams: true },
    { id: 'gate_se', x: 22.5, y: 0, z: 27.5, w: 1.0, h: 3.4, d: 5.2, mat: 'gate_striped', gateForSmallTeams: true },
  ],
  ramps: [
    // Two wide ramps up onto North Long Watchtower Terrace (slope = 3.0 / 6.2 = 0.48)
    { id: 'kasbah_ramp_west', x: -12.1, z: -24.2, w: 6.2, d: 4.4, yLow: 0, yHigh: 3.0, dir: '+x', mat: 'sandstone', color: '#C5A272' },
    { id: 'kasbah_ramp_east', x: 12.1, z: -24.2, w: 6.2, d: 4.4, yLow: 0, yHigh: 3.0, dir: '-x', mat: 'sandstone', color: '#C5A272' },
  ],
  decors: [
    { type: 'water_plane', x: 0, y: -2.4, z: 0, w: 360, d: 360, color: '#287D9C' },
    // Striped bazaar awnings
    { type: 'awning', x: -11.5, y: 3.6, z: 0, w: 3.4, d: 7.4, h: 0.14, rotZ: -0.18, color: '#F59F00', color2: '#F7F3E8' },
    { type: 'awning', x: 11.5, y: 3.6, z: 0, w: 3.4, d: 7.4, h: 0.14, rotZ: 0.18, color: '#22B8CF', color2: '#F7F3E8' },
    // Distant dunes/cliffs & oasis palms
    { type: 'island', x: -82, y: -2.4, z: -56, r: 44, h: 20, color: '#C79B68' },
    { type: 'island', x: 80, y: -2.4, z: -52, r: 40, h: 18, color: '#B58958' },
    { type: 'tree', x: -46, y: 0, z: -22, r: 2.5, h: 9.0, color: '#4B8B56' },
    { type: 'tree', x: 46, y: 0, z: -20, r: 2.6, h: 8.6, color: '#457D4D' },
    { type: 'tree', x: -46, y: 0, z: 22, r: 2.2, h: 7.8, color: '#528F5A' },
    { type: 'tree', x: 46, y: 0, z: 20, r: 2.4, h: 8.4, color: '#4B8B56' },
    { type: 'lantern', x: -3.2, y: 2.2, z: -3.2, r: 0.28, h: 0.4, color: '#FFD166' },
    { type: 'lantern', x: 3.2, y: 2.2, z: 3.2, r: 0.28, h: 0.4, color: '#FFD166' },
  ],
  spawns: [
    // Small (1v1 / 2v2)
    { x: -29.0, y: 0, z: -3.2, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -29.0, y: 0, z: -0.8, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -29.0, y: 0, z: 1.6, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -29.0, y: 0, z: 4.0, yaw: -Math.PI / 2, team: 0, cluster: 'small' },
    { x: -27.5, y: 0, z: -12.0, yaw: -Math.PI / 2, team: 0, cluster: 'small', alternate: true },
    { x: -27.5, y: 0, z: 12.0, yaw: -Math.PI / 2, team: 0, cluster: 'small', alternate: true },

    { x: 29.0, y: 0, z: -3.2, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 29.0, y: 0, z: -0.8, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 29.0, y: 0, z: 1.6, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 29.0, y: 0, z: 4.0, yaw: Math.PI / 2, team: 1, cluster: 'small' },
    { x: 27.5, y: 0, z: -12.0, yaw: Math.PI / 2, team: 1, cluster: 'small', alternate: true },
    { x: 27.5, y: 0, z: 12.0, yaw: Math.PI / 2, team: 1, cluster: 'small', alternate: true },

    // Full (3v3 / 4v4)
    { x: -35.5, y: 0, z: -5.4, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -35.5, y: 0, z: -1.8, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -35.5, y: 0, z: 1.8, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -35.5, y: 0, z: 5.4, yaw: -Math.PI / 2, team: 0, cluster: 'full' },
    { x: -35.0, y: 0, z: -22.5, yaw: -Math.PI / 2, team: 0, cluster: 'full', alternate: true },
    { x: -35.0, y: 0, z: 22.5, yaw: -Math.PI / 2, team: 0, cluster: 'full', alternate: true },

    { x: 35.5, y: 0, z: -5.4, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 35.5, y: 0, z: -1.8, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 35.5, y: 0, z: 1.8, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 35.5, y: 0, z: 5.4, yaw: Math.PI / 2, team: 1, cluster: 'full' },
    { x: 35.0, y: 0, z: -22.5, yaw: Math.PI / 2, team: 1, cluster: 'full', alternate: true },
    { x: 35.0, y: 0, z: 22.5, yaw: Math.PI / 2, team: 1, cluster: 'full', alternate: true },
  ],
};
