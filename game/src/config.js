// MAZE: THE LOST DIMENSION — zones, level configurations and scoring.
// Phase 5 progression: three named zones of five levels each (15 planned).
// The campaign ships the five Zone 1 sectors as fully playable; Zones 2-3
// are structured configurations only and are never marked playable until
// they are built and tested (extend CAMPAIGN_LEVELS, no code change).
// Visual themes cycle per sector so the playable campaign keeps its
// cyan / violet / crimson identity inside Zone 1.

export const ZONES = [
  { id: 'zone-1', name: 'THE FORGOTTEN LABYRINTH', short: 'Forgotten Labyrinth' },
  { id: 'zone-2', name: 'THE QUANTUM DEPTHS', short: 'Quantum Depths' },
  { id: 'zone-3', name: 'THE LOST DIMENSION', short: 'Lost Dimension' },
];

// Per-sector visual themes (rendering only; progression uses ZONES above).
export const THEMES = [
  { name: 'NEON DEPTHS', wall: '#0e3a4a', wallEdge: '#19d3ff', floor: '#06121e', accent: '#19d3ff', glow: 'rgba(25,211,255,' },
  { name: 'VIOLET RIFT', wall: '#2c1450', wallEdge: '#a259ff', floor: '#120826', accent: '#c39bff', glow: 'rgba(162,89,255,' },
  { name: 'CRIMSON CORE', wall: '#4a1020', wallEdge: '#ff3355', floor: '#1c060d', accent: '#ff6b81', glow: 'rgba(255,51,85,' },
];

const LEVEL_NAMES = [
  'First Signal', 'Locked Frequency', 'Laser Corridor', 'Shifting Vault',
  'Heart of the Labyrinth',
  'Quantum Shallows', 'Entangled Halls', 'Probability Maze', 'Observer Effect',
  'Depth Charge',
  'Lost Horizon', 'Broken Meridian', 'Echo Chamber', 'Final Frequency',
  'The Lost Dimension',
];

const DIFFICULTY = ['Easy', 'Easy', 'Normal', 'Normal', 'Hard'];

function sector(n) {
  const zone = Math.floor((n - 1) / 5); // 0,1,2 — five levels per zone
  const time = 75 + n * 25;
  return {
    // Identity
    id: `sector-${n}`,
    n,
    name: LEVEL_NAMES[n - 1],
    zone,
    zoneId: ZONES[zone].id,
    theme: n <= 2 ? 0 : n <= 4 ? 1 : 2,
    difficulty: DIFFICULTY[(n - 1) % 5],
    // Maze dimensions (cells); start/exit/core/key cells are placed by
    // maze.js under proven reachability rules (see placement below).
    cols: 11 + n * 2,
    rows: 8 + Math.ceil(n * 1.2),
    time, // seconds on the clock
    // Placement rules: start and exit sit far apart on reachable cells;
    // the key is reachable without crossing the locked door or energy
    // gate; cores, traps, portals, power-ups and sentry spawns never
    // overlap another objective.
    placement: {
      start: 'reachable cell, far from exit',
      exit: 'reachable cell, far from start, sealed until key held (sector 2+)',
      cores: 'reachable, non-overlapping',
      key: 'reachable with door blocked once the switch opens the gate (sector 2+)',
    },
    shards: 4 + n,               // Energy Cores to collect (optional score)
    traps: n === 1 ? 2 : 2 + n,  // spike traps
    portals: n >= 2,             // a linked portal pair from sector 2
    needsKey: n >= 2,            // exit locked behind a key from sector 2
    sentries: n === 1 ? 0 : Math.min(3, n - 1), // patrol drones (Phase 2)
    powerups: 2,                 // shield / time / speed cells (Phase 2)
    switches: n >= 2 ? 1 : 0,    // pressure switch + energy gate (Phase 3)
    lasers: n >= 3 ? Math.min(3, n - 1) : 0, // laser traps (Phase 3)
    phaseWalls: n >= 3 ? Math.min(2, n - 2) : 0, // shifting walls (Phase 3)
    braid: 0.06 + n * 0.015,     // fraction of dead ends opened into loops
    // Completion: reach EXIT (with key from sector 2). Cores, stars and
    // achievements are optional objectives on top of completion.
    completion: n >= 2
      ? 'Press the pressure switch, take the key, reach EXIT'
      : 'Reach EXIT before the clock collapses',
    // Star thresholds (configurable per level): 1 star for completion,
    // +1 for collecting at least coreFraction of the cores, +1 for
    // finishing with at least timeFraction of the clock left and at
    // least scoreTarget level score.
    stars: {
      coreFraction: 0.5,
      timeFraction: 0.25,
      scoreTarget: 600 + n * 250,
    },
    // Achievement target: complete within this many seconds.
    targetTime: Math.round(time * 0.6),
  };
}

export const LEVELS = Array.from({ length: 15 }, (_, i) => sector(i + 1));
export const CAMPAIGN_LEVELS = 5; // sectors online in this build (Zone 1)
export const LEVELS_PER_ZONE = 5;
export const START_LIVES = 3;
export const PLAYER_SPEED = 4.6;  // tiles per second
export const SCORE = { shard: 100, key: 250, portal: 25, switch: 50, secondLeft: 10, sector: 500 };
