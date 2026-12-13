// Phase 3 advanced mechanics: pure timing / geometry helpers, no DOM.
// All cycles run on the sector clock (ms accumulated while playing), so
// pausing freezes lasers and shifting walls exactly where they were.

// --- Laser traps -----------------------------------------------------------
// A laser guards one straight corridor cell. The beam runs perpendicular to
// the corridor: axis 'v' is a vertical beam across an east-west corridor,
// axis 'h' a horizontal beam across a north-south corridor.
// Cycle (3s): off -> warning (thin amber, safe) -> active (red, damage)
// -> cooldown off. The warning window is the player's cue to wait or dash.
export const LASER_CYCLE_MS = 3000;

export function laserStateAt(laser, clockMs) {
  const t = ((clockMs + (laser.offsetMs || 0)) % LASER_CYCLE_MS + LASER_CYCLE_MS) % LASER_CYCLE_MS;
  if (t < 900) return 'off';
  if (t < 1500) return 'warning';
  if (t < 2400) return 'active';
  return 'off';
}

// Beam segment in tile coordinates, spanning the guarded cell.
export function laserSegment(laser) {
  const cx = laser.x * 2 + 1.5, cy = laser.y * 2 + 1.5;
  return laser.axis === 'v'
    ? { x1: cx, y1: cy - 1, x2: cx, y2: cy + 1 }
    : { x1: cx - 1, y1: cy, x2: cx + 1, y2: cy };
}

export function laserHitsPlayer(laser, clockMs, px, py, radius = 0.34) {
  if (laserStateAt(laser, clockMs) !== 'active') return false;
  const s = laserSegment(laser);
  // Distance from point to segment.
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
  const len2 = dx * dx + dy * dy || 1;
  let t = ((px - s.x1) * dx + (py - s.y1) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const qx = s.x1 + t * dx, qy = s.y1 + t * dy;
  return Math.hypot(px - qx, py - qy) < radius;
}

// --- Shifting maze (phase walls) -------------------------------------------
// A phase wall is an extra opening in a wall between two cells: a shortcut
// that opens and closes on a timer. The base maze is fully solvable with
// every phase wall closed, so a shift can never make a sector impossible.
// Cycle (12s): open -> closing warning (still open, blinking) -> closed
// -> opening warning (still closed, blinking).
export const PHASE_CYCLE_MS = 12000;

export function phaseWallStateAt(wall, clockMs) {
  const t = ((clockMs + (wall.offsetMs || 0)) % PHASE_CYCLE_MS + PHASE_CYCLE_MS) % PHASE_CYCLE_MS;
  if (t < 5000) return 'open';
  if (t < 6000) return 'closing';
  if (t < 11000) return 'closed';
  return 'opening';
}

export function phaseWallDesiredOpen(wall, clockMs) {
  const st = phaseWallStateAt(wall, clockMs);
  return st === 'open' || st === 'closing';
}

// Tile coordinate of the wall segment between two adjacent cells.
export function phaseWallTile(wall) {
  return {
    x: wall.a.x + wall.b.x + 1,
    y: wall.a.y + wall.b.y + 1,
  };
}

// Extra BFS edges for currently-open phase walls, both directions,
// keyed "x,y>x,y" as consumed by bfsPath in maze.js.
export function openPhaseEdges(phaseWalls) {
  const edges = new Set();
  for (const w of phaseWalls || []) {
    if (!w.open) continue;
    edges.add(`${w.a.x},${w.a.y}>${w.b.x},${w.b.y}`);
    edges.add(`${w.b.x},${w.b.y}>${w.a.x},${w.a.y}`);
  }
  return edges;
}

// --- Quantum portal ----------------------------------------------------------
// A teleport is only safe when the destination cell centre is clear of
// sentry drones; otherwise the portal refuses and the player stays put.
export function portalDestinationSafe(dest, sentries, clearRadius = 0.9) {
  const cx = dest.x * 2 + 1.5, cy = dest.y * 2 + 1.5;
  for (const g of sentries || [])
    if (Math.hypot(g.x - cx, g.y - cy) < clearRadius) return false;
  return true;
}
