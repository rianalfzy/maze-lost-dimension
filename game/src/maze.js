// Pure maze logic: recursive-backtracking generation, BFS pathfinding and
// objective placement. No DOM here, so the same code is unit-tested in Node.
//
// A maze is a grid of cells; each cell carries wall flags N/E/S/W. The tile
// grid used for collision expands cells to (2*cols+1) x (2*rows+1) tiles.

export function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const DIRS = [
  { dx: 0, dy: -1, wall: 'N', opp: 'S' },
  { dx: 1, dy: 0, wall: 'E', opp: 'W' },
  { dx: 0, dy: 1, wall: 'S', opp: 'N' },
  { dx: -1, dy: 0, wall: 'W', opp: 'E' },
];

export function generateMaze(cols, rows, rng, braid = 0.08) {
  const cells = [];
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++)
      cells.push({ x, y, N: true, E: true, S: true, W: true, seen: false });
  const at = (x, y) => cells[y * cols + x];

  // Recursive backtracking (iterative stack, same carve order as recursion).
  const stack = [at(0, 0)];
  at(0, 0).seen = true;
  while (stack.length) {
    const cur = stack[stack.length - 1];
    const next = DIRS
      .map((d) => ({ d, c: (cur.x + d.dx >= 0 && cur.y + d.dy >= 0 && cur.x + d.dx < cols && cur.y + d.dy < rows) ? at(cur.x + d.dx, cur.y + d.dy) : null }))
      .filter((o) => o.c && !o.c.seen);
    if (!next.length) { stack.pop(); continue; }
    const pick = next[Math.floor(rng() * next.length)];
    cur[pick.d.wall] = false;
    pick.c[pick.d.opp] = false;
    pick.c.seen = true;
    stack.push(pick.c);
  }

  // Braid: knock out some dead-end walls so wrong turns can loop back.
  for (const c of cells) {
    const walls = DIRS.filter((d) => c[d.wall]);
    if (walls.length === 3 && rng() < braid * 4) {
      const d = walls[Math.floor(rng() * walls.length)];
      const nx = c.x + d.dx, ny = c.y + d.dy;
      if (nx >= 0 && ny >= 0 && nx < cols && ny < rows) {
        c[d.wall] = false;
        at(nx, ny)[d.opp] = false;
      }
    }
  }
  for (const c of cells) delete c.seen;
  return { cols, rows, cells, at };
}

// BFS distances over cells. `blocked` is an optional Set of "x,y" door cells
// treated as impassable (used to prove the key is reachable before the door).
export function bfsDistances(maze, sx, sy, blocked = null) {
  const dist = new Array(maze.cols * maze.rows).fill(-1);
  const queue = [[sx, sy]];
  dist[sy * maze.cols + sx] = 0;
  while (queue.length) {
    const [x, y] = queue.shift();
    const c = maze.at(x, y);
    for (const d of DIRS) {
      if (c[d.wall]) continue;
      const nx = x + d.dx, ny = y + d.dy;
      if (dist[ny * maze.cols + nx] !== -1) continue;
      if (blocked && blocked.has(nx + ',' + ny)) continue;
      dist[ny * maze.cols + nx] = dist[y * maze.cols + x] + 1;
      queue.push([nx, ny]);
    }
  }
  return dist;
}

// `extraEdges` is an optional Set of "x,y>x,y" openings that are not maze
// passages (currently-open phase walls), so pathfinding can use shortcuts.
export function bfsPath(maze, sx, sy, tx, ty, blocked = null, extraEdges = null) {
  const prev = new Map();
  const queue = [[sx, sy]];
  prev.set(sx + ',' + sy, null);
  while (queue.length) {
    const [x, y] = queue.shift();
    if (x === tx && y === ty) break;
    const c = maze.at(x, y);
    const neighbours = [];
    for (const d of DIRS) if (!c[d.wall]) neighbours.push([x + d.dx, y + d.dy]);
    if (extraEdges) for (const e of extraEdges) {
      const [from, to] = e.split('>');
      if (from === x + ',' + y) neighbours.push(to.split(',').map(Number));
    }
    for (const [nx, ny] of neighbours) {
      const k = nx + ',' + ny;
      if (prev.has(k)) continue;
      if (blocked && blocked.has(k) && !(nx === tx && ny === ty)) continue;
      prev.set(k, x + ',' + y);
      queue.push([nx, ny]);
    }
  }
  if (!prev.has(tx + ',' + ty)) return null;
  const path = [];
  let k = tx + ',' + ty;
  while (k) { const [x, y] = k.split(',').map(Number); path.push({ x, y }); k = prev.get(k); }
  return path.reverse();
}

// Place start, exit, key, door, portals, shards and traps so that:
//  - exit is the farthest reachable cell from start (a real journey),
//  - the key is reachable WITHOUT passing the locked door cell,
//  - the door guards the exit approach (a cell on the solution path),
//  - every shard / trap / portal cell is reachable.
// Retries with fresh shuffles until all invariants hold; generation itself
// guarantees full connectivity, so this always terminates quickly.
export function placeObjectives(maze, cfg, rng) {
  const { cols, rows } = maze;
  const start = { x: 0, y: rows - 1 };
  const dist = bfsDistances(maze, start.x, start.y);
  let exit = start, best = -1;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const d = dist[y * cols + x];
    if (d > best) { best = d; exit = { x, y }; }
  }
  const solution = bfsPath(maze, start.x, start.y, exit.x, exit.y);

  for (let attempt = 0; attempt < 200; attempt++) {
    const used = new Set([start.x + ',' + start.y, exit.x + ',' + exit.y]);
    const take = (pool) => {
      const free = pool.filter((c) => !used.has(c.x + ',' + c.y));
      if (!free.length) return null;
      const c = free[Math.floor(rng() * free.length)];
      used.add(c.x + ',' + c.y);
      return c;
    };
    const all = maze.cells.map((c) => ({ x: c.x, y: c.y, d: dist[c.y * cols + c.x] }));

    let door = null, key = null;
    if (cfg.needsKey) {
      // Door sits on the solution path, in its last third, never on exit.
      const tail = solution.slice(Math.floor(solution.length * 0.6), -1);
      door = take(tail);
      if (!door) continue;
      // Key must be reachable with the door cell blocked.
      const blocked = new Set([door.x + ',' + door.y]);
      const distNoDoor = bfsDistances(maze, start.x, start.y, blocked);
      const keyPool = all.filter((c) => distNoDoor[c.y * cols + c.x] > 2);
      key = take(keyPool);
      if (!key) continue;
      // And the exit must still be reachable once the door opens.
      if (bfsDistances(maze, start.x, start.y)[exit.y * cols + exit.x] < 0) continue;
    }

    // Phase 3: pressure switch + energy gate. The gate sits on the solution
    // path before the key door; the switch is proven reachable with BOTH
    // the gate and the key door blocked, so pressing it always comes first.
    let gate = null, pressureSwitch = null;
    if (cfg.switches) {
      const mid = solution.slice(Math.floor(solution.length * 0.3),
        Math.floor(solution.length * 0.55));
      gate = take(mid);
      if (!gate) continue;
      const blocked = new Set([gate.x + ',' + gate.y]);
      if (door) blocked.add(door.x + ',' + door.y);
      const distNoGate = bfsDistances(maze, start.x, start.y, blocked);
      pressureSwitch = take(all.filter((c) => distNoGate[c.y * cols + c.x] > 2));
      if (!pressureSwitch) continue;
    }

    let portals = [];
    if (cfg.portals) {
      const far = all.filter((c) => c.d > best * 0.45);
      const near = all.filter((c) => c.d > 2 && c.d < best * 0.4);
      const a = take(near), b = take(far);
      if (!a || !b) continue;
      portals = [a, b];
    }

    const shards = [];
    for (let i = 0; i < cfg.shards; i++) {
      const s = take(all.filter((c) => c.d > 1));
      if (s) shards.push(s);
    }
    const traps = [];
    for (let i = 0; i < cfg.traps; i++) {
      const t = take(all.filter((c) => c.d > 3));
      if (t) traps.push(t);
    }
    // Phase 3: laser traps guard straight corridor cells; the beam runs
    // perpendicular to the corridor between its two walled sides.
    const lasers = [];
    for (let i = 0; i < (cfg.lasers || 0); i++) {
      const pool = all.filter((c) => {
        if (c.d <= 4) return false;
        const cell = maze.at(c.x, c.y);
        const ewCorridor = !cell.E && !cell.W && cell.N && cell.S;
        const nsCorridor = !cell.N && !cell.S && cell.E && cell.W;
        return ewCorridor || nsCorridor;
      });
      const l = take(pool);
      if (l) {
        const cell = maze.at(l.x, l.y);
        lasers.push({
          x: l.x, y: l.y,
          axis: (!cell.E && !cell.W) ? 'v' : 'h',
          offsetMs: Math.floor(rng() * 3000),
        });
      }
    }
    // Phase 2: power-up cells and sentry spawn cells, all reachable and
    // never on top of another objective.
    const kinds = ['shield', 'time', 'speed'];
    const powerups = [];
    for (let i = 0; i < (cfg.powerups || 0); i++) {
      const p = take(all.filter((c) => c.d > 2));
      // Rotate kinds by sector so all three spawn across the campaign
      // (with 2 cells per sector, a fixed order would never spawn speed).
      if (p) powerups.push({ ...p, kind: kinds[(i + cfg.n - 1) % kinds.length] });
    }
    const sentrySpawns = [];
    for (let i = 0; i < (cfg.sentries || 0); i++) {
      const sp = take(all.filter((c) => c.d > best * 0.35));
      if (sp) sentrySpawns.push(sp);
    }
    // Phase 3: shifting phase walls — timer-opened shortcuts in existing
    // walls. Safety invariants, all proven here:
    //  - neither endpoint holds an objective or touches start/exit/door/gate;
    //  - both endpoints are on the SAME side of the locked door + gate
    //    (both reachable with them blocked, or both beyond), so an open
    //    phase wall can never bypass the key door or the energy gate;
    //  - the base maze stays solvable with every phase wall closed.
    const phaseWalls = [];
    if (cfg.phaseWalls) {
      const blocked = new Set();
      if (door) blocked.add(door.x + ',' + door.y);
      if (gate) blocked.add(gate.x + ',' + gate.y);
      const distBlocked = bfsDistances(maze, start.x, start.y, blocked);
      const side = (c) => distBlocked[c.y * cols + c.x] >= 0;
      const candidates = [];
      for (const c of maze.cells) {
        for (const d of [DIRS[1], DIRS[2]]) { // E and S: each edge once
          if (!c[d.wall]) continue;
          const nx = c.x + d.dx, ny = c.y + d.dy;
          if (nx >= cols || ny >= rows) continue;
          const a = { x: c.x, y: c.y }, b = { x: nx, y: ny };
          if (used.has(a.x + ',' + a.y) || used.has(b.x + ',' + b.y)) continue;
          if (side(a) !== side(b)) continue;
          const shortcut = Math.abs(dist[a.y * cols + a.x] - dist[b.y * cols + b.x]);
          if (shortcut >= 4) candidates.push({ a, b, shortcut });
        }
      }
      candidates.sort((p, q) => q.shortcut - p.shortcut);
      for (const cand of candidates) {
        if (phaseWalls.length >= cfg.phaseWalls) break;
        // Keep phase walls apart so shifts read as separate mechanisms.
        const clash = phaseWalls.some((w) =>
          Math.abs(w.a.x - cand.a.x) + Math.abs(w.a.y - cand.a.y) < 4);
        if (clash) continue;
        phaseWalls.push({
          a: cand.a, b: cand.b,
          offsetMs: Math.floor(rng() * 12000),
        });
      }
    }
    return { start, exit, door, key, gate, pressureSwitch, portals, shards, traps, lasers, phaseWalls, powerups, sentrySpawns, solutionLength: solution.length };
  }
  throw new Error('objective placement failed');
}

// Expand cells to a tile grid for rendering + collision: 1 = wall, 0 = floor.
// Door centre = 2 (locked), energy-gate centre = 3 (switch-locked),
// phase-wall segment = 4 while closed (main.js flips it to 0 when open).
export function toTiles(maze, door = null, gate = null, phaseWalls = []) {
  const W = maze.cols * 2 + 1, H = maze.rows * 2 + 1;
  const tiles = new Uint8Array(W * H).fill(1);
  const set = (x, y, v) => { tiles[y * W + x] = v; };
  for (const c of maze.cells) {
    const tx = c.x * 2 + 1, ty = c.y * 2 + 1;
    set(tx, ty, 0);
    if (!c.E) set(tx + 1, ty, 0);
    if (!c.S) set(tx, ty + 1, 0);
  }
  if (door) set(door.x * 2 + 1, door.y * 2 + 1, 2);
  if (gate) set(gate.x * 2 + 1, gate.y * 2 + 1, 3);
  for (const w of phaseWalls) set(w.a.x + w.b.x + 1, w.a.y + w.b.y + 1, 4);
  return { W, H, tiles };
}
