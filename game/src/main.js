// MAZE: THE LOST DIMENSION — game state, rules and UI wiring.
// Maze generation lives in maze.js, drawing in render.js, input in input.js.

import { LEVELS, CAMPAIGN_LEVELS, ZONES, THEMES, LEVELS_PER_ZONE, START_LIVES, PLAYER_SPEED, SCORE } from './config.js';
import { makeRng, generateMaze, placeObjectives, toTiles, bfsPath } from './maze.js';
import { drawGame, drawMinimap, fitView } from './render.js';
import { createInput } from './input.js';
import {
  sfx, setSoundEnabled, soundEnabled, setSfxVolume, setMusicVolume,
  setMusicEnabled, startMusic, stopMusic, musicPlaying,
} from './audio.js';
import {
  normalizeSave, isPlayable, hasProgress, continueSector, zoneUnlocked,
  starRating, recordCompletion, completedCount, achievements, personalRecords,
} from './storage.js';
import {
  laserStateAt, laserHitsPlayer, phaseWallStateAt, phaseWallDesiredOpen,
  phaseWallTile, openPhaseEdges, portalDestinationSafe,
} from './mechanics.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game'), ctx = canvas.getContext('2d');
const minimap = $('minimap'), mctx = minimap.getContext('2d');
const params = new URLSearchParams(location.search);
const baseSeed = Number(params.get('seed')) || (Date.now() % 100000000);

const store = {
  get(k, d) { try { const v = localStorage.getItem('maze-lost-' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('maze-lost-' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};
// Phase 4: one versioned save (progress + statistics + settings),
// migrating the Phase 1-3 best/sector/sound keys on first load.
let save = normalizeSave(store.get('save-v2', null),
  { sector: store.get('sector', 0) }, CAMPAIGN_LEVELS);
if (store.get('save-v2', null) === null && store.get('sound', null) !== null)
  save.settings.sound = store.get('sound', true);
function persist() {
  store.set('save-v2', save);
  store.set('best', Math.max(store.get('best', 0),
    ...Object.values(save.levels).map((l) => l.bestScore), 0));
  store.set('sector', save.unlocked);
  store.set('sound', save.settings.sound);
}
function applySettings() {
  const st = save.settings;
  setSoundEnabled(st.sound);
  setSfxVolume(st.sfxVolume);
  setMusicEnabled(st.music);
  setMusicVolume(st.musicVolume);
  document.body.classList.toggle('no-glow', !st.glow);
  document.body.classList.toggle('no-minimap', !st.minimap);
  document.body.classList.toggle('touch-on', st.touchControls);
  if (s) s.fogEnabled = st.fog;
  $('btn-sound').textContent = st.sound ? '🔊 Sound' : '🔇 Muted';
}

let mode = 'menu'; // menu | levels | stats | settings | playing | paused | sector-clear | game-over | victory
let s = null;       // sector state
let score = 0, lives = START_LIVES, levelIdx = 0, runShards = 0, runTime = 0;
let pausedAt = 0;   // performance.now() when paused, 0 when not paused
let sectorStart = null; // score/lives/shards snapshot for restart rollback
let settingsReturn = 'menu'; // screen the settings overlay returns to
let lastClear = null;        // level-complete payload, recorded once
let playTimePending = 0;     // seconds played since last stats flush
const staging = !!params.get('shot'); // screenshots never write progress
applySettings();

function newSector(idx) {
  const cfg = LEVELS[idx];
  const rng = makeRng(baseSeed + idx * 7919);
  const maze = generateMaze(cfg.cols, cfg.rows, rng, cfg.braid);
  const obj = placeObjectives(maze, cfg, rng);
  const tiles = toTiles(maze, obj.door, obj.gate, obj.phaseWalls);
  s = {
    cfg, zone: ZONES[cfg.zone], theme: THEMES[cfg.theme], maze, obj, tiles,
    player: { x: obj.start.x * 2 + 1.5, y: obj.start.y * 2 + 1.5, dirX: 1, dirY: 0 },
    explored: new Set(), particles: [], path: null,
    shardsLeft: new Set(obj.shards.map((c) => c.x + ',' + c.y)),
    shardsTotal: obj.shards.length,
    hasKey: !cfg.needsKey, doorOpen: !cfg.needsKey,
    timeLeft: cfg.time, invulnUntil: 0, portalReadyAt: 0, msgUntil: 0,
    // Phase 2 core gameplay state.
    powerupsLeft: new Map((obj.powerups || []).map((p) => [p.x + ',' + p.y, p.kind])),
    sentries: (obj.sentrySpawns || []).map((c) => ({
      x: c.x * 2 + 1.5, y: c.y * 2 + 1.5, path: null, speed: 2.1 + cfg.n * 0.18,
    })),
    shield: false, speedUntil: 0, combo: 0, comboUntil: 0,
    clockOffset: 0, portalScored: false,
    // Phase 3 advanced mechanics state. clockMs only advances while
    // playing, so pause freezes traps, lasers and shifting walls.
    clockMs: 0,
    gateOpen: !obj.gate, switchPressed: false,
    phaseWalls: (obj.phaseWalls || []).map((w) => ({ ...w, open: false })),
    portalArmed: true,
    // Phase 4 HUD/ability state.
    energy: 100, sectorTime: 0, coresCollected: 0, hits: 0, // Phase 5 flawless tracking
    fogEnabled: save.settings.fog,
    wasCompleted: !!save.levels[cfg.n]?.completed,
    clearRecorded: false,
  };
  applyPhaseWalls();
  pausedAt = 0;
  sectorStart = { score, lives, runShards };
  markExplored();
  setMsg(cfg.lasers
    ? `Sector ${cfg.n} ${cfg.name} — ${s.zone.short}. Press the pressure switch, mind the lasers and shifting walls, find the key.`
    : cfg.needsKey
      ? `Sector ${cfg.n} ${cfg.name} — ${s.zone.short}. Step on the pressure switch, find the gold key, reach EXIT.`
      : `Sector ${cfg.n} ${cfg.name} — ${s.zone.short}. Reach the EXIT portal before time runs out.`);
  updateHud();
}

function startGame(idx) {
  if (!isPlayable(save, idx + 1, CAMPAIGN_LEVELS) && !staging) return;
  flushPlayTime();
  score = 0; lives = START_LIVES; levelIdx = idx; runShards = 0; runTime = 0;
  if (!staging) { save.stats.games += 1; persist(); }
  newSector(idx);
  mode = 'playing';
  hideOverlay();
  input.clear();
  startMusic();
}
function startRun() { startGame(0); }

function flushPlayTime() {
  if (playTimePending > 0 && !staging) {
    save.stats.playTime += playTimePending;
    persist();
  }
  playTimePending = 0;
}

// Restarting a sector rolls score/lives/shards back to sector entry, so
// shards and power-ups cannot be farmed by pressing R repeatedly.
function restartSector() {
  if (!['playing', 'paused', 'game-over', 'sector-clear', 'victory'].includes(mode)) return;
  flushPlayTime();
  if (sectorStart) {
    score = sectorStart.score;
    lives = Math.max(1, sectorStart.lives);
    runShards = sectorStart.runShards;
  }
  newSector(levelIdx);
  mode = 'playing';
  hideOverlay();
  input.clear();
}

function playerCell() {
  return { x: Math.floor(s.player.x / 2), y: Math.floor(s.player.y / 2) };
}

function markExplored() {
  const c = playerCell();
  for (let y = c.y - 3; y <= c.y + 3; y++) for (let x = c.x - 3; x <= c.x + 3; x++) {
    if (x < 0 || y < 0 || x >= s.maze.cols || y >= s.maze.rows) continue;
    if (Math.hypot(x - c.x, y - c.y) <= 3.2) s.explored.add(x + ',' + y);
  }
}

function setMsg(text, holdMs = 4200) {
  $('msg').textContent = text;
  s.msgUntil = performance.now() + holdMs;
}

function burst(x, y, color, n = 16) {
  if (!save.settings.particles) return; // graphics setting
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = 0.8 + Math.random() * 2.2;
    s.particles.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      r: 0.05 + Math.random() * 0.07, color,
      life: 0.45 + Math.random() * 0.4, maxLife: 0.85,
    });
  }
}

// Circle-vs-wall collision, axis separated so the orb slides along walls.
function solid(tx, ty) {
  if (tx < 0 || ty < 0 || tx >= s.tiles.W || ty >= s.tiles.H) return true;
  const t = s.tiles.tiles[ty * s.tiles.W + tx];
  return t === 1 || (t === 2 && !s.doorOpen) || (t === 3 && !s.gateOpen) || t === 4;
}

// Cells pathfinding must not route through while their locks are closed.
function blockedCells() {
  const blocked = new Set();
  if (!s.doorOpen && s.obj.door) blocked.add(s.obj.door.x + ',' + s.obj.door.y);
  if (!s.gateOpen && s.obj.gate) blocked.add(s.obj.gate.x + ',' + s.obj.gate.y);
  return blocked.size ? blocked : null;
}

// Phase 3 shifting walls: flip tiles to match the timer, but never close
// a wall on top of the player or a sentry — closing defers until clear.
function applyPhaseWalls() {
  for (const w of s.phaseWalls) {
    const desired = phaseWallDesiredOpen(w, s.clockMs);
    if (desired === w.open) continue;
    const t = phaseWallTile(w);
    if (!desired) {
      const occupied = (e) => Math.abs(e.x - (t.x + 0.5)) < 0.85 &&
        Math.abs(e.y - (t.y + 0.5)) < 0.85;
      if (occupied(s.player) || s.sentries.some(occupied)) continue;
    }
    w.open = desired;
    s.tiles.tiles[t.y * s.tiles.W + t.x] = desired ? 0 : 4;
    // Routes planned through the old state are stale: a sentry waypoint
    // path would walk through a just-closed wall (sentries have no tile
    // collision), and a click path would push against it until it reopens.
    // Cancel both so they replan against the new layout.
    s.path = null;
    for (const g of s.sentries) { g.path = null; g.chasing = false; }
    if (desired) burst(t.x + 0.5, t.y + 0.5, '#c39bff', 10);
  }
}
function movePlayer(dx, dy) {
  const r = 0.3, p = s.player;
  const tryAxis = (nx, ny) => {
    for (const [cx, cy] of [[nx - r, ny - r], [nx + r, ny - r], [nx - r, ny + r], [nx + r, ny + r]])
      if (solid(Math.floor(cx), Math.floor(cy))) return false;
    p.x = nx; p.y = ny; return true;
  };
  if (dx) tryAxis(p.x + dx, p.y);
  if (dy) tryAxis(p.x, p.y + dy);
}

function hurt(reason, now, force = false) {
  if ((now < s.invulnUntil && !force) || mode !== 'playing') return;
  s.hits += 1; // any landed hit (shield included) ends a flawless run
  if (s.shield) {
    s.shield = false;
    s.invulnUntil = now + 1600;
    burst(s.player.x, s.player.y, '#7df9ff', 26);
    sfx.door();
    setMsg('Shield absorbed the hit!');
    updateHud();
    return;
  }
  lives -= 1;
  s.invulnUntil = now + 1600;
  burst(s.player.x, s.player.y, '#ff5577', 22);
  sfx.hurt();
  updateHud();
  if (lives <= 0) return gameOver(reason);
  setMsg(`${reason} ${lives} ${lives === 1 ? 'life' : 'lives'} left.`);
}

// Credit lifetime Energy Cores once per sector high-water mark: a failed
// attempt credits its cores, but restarting (or re-entering) the same
// unfinished sector only credits cores beyond the most already credited,
// so the same shards cannot be farmed by dying repeatedly. Replaying an
// already-completed sector credits nothing (existing rule).
function creditCores() {
  if (staging || s.wasCompleted) return;
  const prev = save.levels[s.cfg.n] || {};
  const already = prev.coresCredited || 0;
  if (s.coresCollected > already) {
    save.stats.cores += s.coresCollected - already;
    save.levels[s.cfg.n] = { ...prev, coresCredited: s.coresCollected };
  }
}

function gameOver(reason) {
  if (mode === 'game-over') return;
  mode = 'game-over';
  sfx.lose();
  flushPlayTime();
  creditCores();
  if (!staging) persist();
  showGameOver(reason);
}

function sectorClear() {
  if (s.clearRecorded) return; // no duplicate rewards / repeated completion
  s.clearRecorded = true;
  const bonus = Math.ceil(s.timeLeft) * SCORE.secondLeft + SCORE.sector;
  score += bonus;
  burst(s.player.x, s.player.y, '#ffffff', 40);
  burst(s.player.x, s.player.y, s.theme.accent, 30);
  sfx.win();
  flushPlayTime();
  const levelScore = score - (sectorStart?.score || 0);
  const stars = starRating({
    cores: s.coresCollected, coresTotal: s.shardsTotal,
    timeLeft: s.timeLeft, timeTotal: s.cfg.time,
    score: levelScore, thresholds: s.cfg.stars,
  });
  const exploredPct = Math.round(100 * s.explored.size / (s.maze.cols * s.maze.rows));
  lastClear = {
    sector: s.cfg.n, bonus, score, stars,
    time: s.sectorTime, cores: s.coresCollected, coresTotal: s.shardsTotal,
    lives, levelScore, exploredPct, hits: s.hits, newAchievements: [],
  };
  if (!staging) {
    const earnedBefore = new Set(achievements(save, CAMPAIGN_LEVELS)
      .filter((a) => a.earned).map((a) => a.id));
    creditCores(); // before recordCompletion raises the high-water mark
    recordCompletion(save, s.cfg.n, {
      stars, score: levelScore, time: s.sectorTime, cores: s.coresCollected,
      flawless: s.hits === 0,
      fastClear: s.sectorTime <= s.cfg.targetTime,
      exploredPct,
    }, CAMPAIGN_LEVELS);
    lastClear.newAchievements = achievements(save, CAMPAIGN_LEVELS)
      .filter((a) => a.earned && !earnedBefore.has(a.id)).map((a) => a.name);
    persist();
  }
  mode = levelIdx + 1 >= CAMPAIGN_LEVELS ? 'victory' : 'sector-clear';
  showLevelComplete();
  updateHud();
}

// Phase 2: patrol drones walk BFS routes between random reachable cells
// (never through the locked door) and chase briefly when close to the player.
function updateSentries(dt, now) {
  for (const g of s.sentries) {
    const cell = { x: Math.floor(g.x / 2), y: Math.floor(g.y / 2) };
    const pc = playerCell();
    const nearPlayer = Math.abs(cell.x - pc.x) + Math.abs(cell.y - pc.y) <= 4;
    if (!g.path || !g.path.length || (nearPlayer && !g.chasing)) {
      const blocked = blockedCells();
      const lockedKeys = new Set(blocked || []);
      let path = null;
      g.chasing = false;
      if (nearPlayer) {
        path = bfsPath(s.maze, cell.x, cell.y, pc.x, pc.y, blocked, openPhaseEdges(s.phaseWalls));
        // Player may be near in Manhattan terms but unreachable behind the
        // locked door; then patrol instead of freezing with an empty path.
        if (path) g.chasing = true;
      }
      if (!path) {
        const pool = s.maze.cells.filter((c) =>
          Math.abs(c.x - cell.x) + Math.abs(c.y - cell.y) > 6 &&
          !lockedKeys.has(c.x + ',' + c.y));
        const target = pool[Math.floor(Math.random() * pool.length)] || pc;
        path = bfsPath(s.maze, cell.x, cell.y, target.x, target.y, blocked, openPhaseEdges(s.phaseWalls));
      }
      g.path = path ? path.slice(1).map((c) => ({ x: c.x * 2 + 1.5, y: c.y * 2 + 1.5 })) : [];
    }
    if (g.path.length) {
      const w = g.path[0];
      const dx = w.x - g.x, dy = w.y - g.y, d = Math.hypot(dx, dy);
      const step = g.speed * (g.chasing ? 1.25 : 1) * dt;
      if (d < Math.max(0.12, step)) { g.x = w.x; g.y = w.y; g.path.shift(); }
      else { g.x += (dx / d) * step; g.y += (dy / d) * step; }
    }
    if (Math.hypot(g.x - s.player.x, g.y - s.player.y) < 0.55) {
      hurt('Sentry drone strike!', now);
      g.path = null; g.chasing = false;
    }
  }
}

function update(dt, now) {
  if (mode !== 'playing') return;
  runTime += dt;
  s.sectorTime += dt;
  playTimePending += dt;
  if (playTimePending >= 10) flushPlayTime();
  s.energy = Math.min(100, s.energy + 7 * dt); // scanner energy regen
  s.clockMs += dt * 1000;
  applyPhaseWalls();
  s.timeLeft -= dt;
  if (s.timeLeft <= 0) {
    s.timeLeft = s.cfg.time;
    s.player.x = s.obj.start.x * 2 + 1.5;
    s.player.y = s.obj.start.y * 2 + 1.5;
    s.path = null;
    hurt('Time collapsed — back to the entry point.', now, true);
    if (mode === 'playing') setMsg('Time collapsed! Back to the entry point, clock reset.');
    return;
  }

  const v = input.vector();
  let mx = 0, my = 0;
  if (v.active) {
    s.path = null;
    mx = v.x; my = v.y;
  } else if (s.path && s.path.length) {
    const w = s.path[0];
    const dx = w.x - s.player.x, dy = w.y - s.player.y;
    const d = Math.hypot(dx, dy);
    if (d < 0.12) s.path.shift();
    else { mx = dx / d; my = dy / d; }
  }
  if (mx || my) {
    s.player.dirX = mx; s.player.dirY = my;
    const speed = PLAYER_SPEED * (now < s.speedUntil ? 1.45 : 1);
    movePlayer(mx * speed * dt, my * speed * dt);
  }
  updateSentries(dt, now);
  if (mode !== 'playing') return; // sentry strike may have ended the run
  if (s.combo && now >= s.comboUntil) s.combo = 0;
  markExplored();

  const cell = playerCell();
  const ck = cell.x + ',' + cell.y;

  if (s.shardsLeft.has(ck)) {
    s.shardsLeft.delete(ck);
    runShards += 1;
    s.coresCollected += 1;
    s.combo = now < s.comboUntil ? Math.min(5, s.combo + 1) : 1;
    s.comboUntil = now + 4000;
    const gained = SCORE.shard * s.combo;
    score += gained;
    burst(s.player.x, s.player.y, '#ffe66d');
    sfx.shard();
    setMsg(`Energy shard +${gained}${s.combo > 1 ? ` (combo x${s.combo})` : ''}. ${s.shardsLeft.size} left in this sector.`);
  }

  if (s.powerupsLeft.has(ck)) {
    const kind = s.powerupsLeft.get(ck);
    s.powerupsLeft.delete(ck);
    sfx.key();
    if (kind === 'shield') { s.shield = true; setMsg('Aegis shield online — it absorbs one hit.'); }
    if (kind === 'time') { s.timeLeft += 15; setMsg('Time cell +15 seconds.'); }
    if (kind === 'speed') { s.speedUntil = now + 6000; setMsg('Overdrive! Speed boosted for 6 seconds.'); }
    burst(s.player.x, s.player.y, '#7df9ff', 24);
  }

  if (s.obj.key && !s.hasKey && cell.x === s.obj.key.x && cell.y === s.obj.key.y) {
    s.hasKey = true;
    score += SCORE.key;
    burst(s.player.x, s.player.y, '#ffd166', 24);
    sfx.key();
    setMsg('Dimension key secured — the locked door and EXIT are open to you.');
  }

  // Phase 3 pressure switch: stepping on the plate latches the energy
  // gate open for the rest of the sector.
  if (s.obj.pressureSwitch && !s.switchPressed &&
      cell.x === s.obj.pressureSwitch.x && cell.y === s.obj.pressureSwitch.y) {
    s.switchPressed = true;
    s.gateOpen = true;
    score += SCORE.switch;
    if (s.obj.gate) {
      s.tiles.tiles[(s.obj.gate.y * 2 + 1) * s.tiles.W + (s.obj.gate.x * 2 + 1)] = 0;
      burst(s.obj.gate.x * 2 + 1.5, s.obj.gate.y * 2 + 1.5, '#c39bff', 26);
    }
    burst(s.player.x, s.player.y, '#7df9ff', 20);
    sfx.switchOn();
    setMsg(`Pressure switch pressed +${SCORE.switch} — the energy gate is open.`);
  }
  if (s.obj.gate && !s.gateOpen) {
    const g = s.obj.gate;
    if (Math.abs(cell.x - g.x) + Math.abs(cell.y - g.y) <= 1 && now > s.msgUntil) {
      sfx.locked();
      setMsg('Energy gate sealed — find the cyan pressure switch.', 1600);
    }
  }

  if (s.obj.door && !s.doorOpen) {
    const d = s.obj.door;
    const near = Math.abs(cell.x - d.x) + Math.abs(cell.y - d.y) <= 1;
    if (near && s.hasKey) {
      s.doorOpen = true;
      s.tiles.tiles[(d.y * 2 + 1) * s.tiles.W + (d.x * 2 + 1)] = 0;
      burst(d.x * 2 + 1.5, d.y * 2 + 1.5, '#ff8fa3', 26);
      sfx.door();
      setMsg('Locked door opened. The EXIT is close now.');
    } else if (near && now > s.msgUntil) {
      sfx.locked();
      setMsg('Locked. You need the gold dimension key first.', 1600);
    }
  }

  // Phase 3 quantum portal: re-arms only after the player leaves the
  // portal cell (no bounce-back while standing on it), refuses unsafe
  // destinations, and grants brief cover on arrival.
  if (s.obj.portals.length === 2) {
    const [a, b] = s.obj.portals;
    const hit = (p) => cell.x === p.x && cell.y === p.y;
    if (!hit(a) && !hit(b)) s.portalArmed = true;
    if (s.portalArmed && now >= s.portalReadyAt && (hit(a) || hit(b))) {
      const dest = hit(a) ? b : a;
      if (!portalDestinationSafe(dest, s.sentries)) {
        s.portalReadyAt = now + 500;
        if (now > s.msgUntil) {
          sfx.locked();
          setMsg('Quantum portal unstable — a sentry guards the exit side.', 1500);
        }
      } else {
        burst(s.player.x, s.player.y, '#c39bff', 26);
        s.player.x = dest.x * 2 + 1.5;
        s.player.y = dest.y * 2 + 1.5;
        s.path = null;
        s.portalArmed = false;
        s.portalReadyAt = now + 1200;
        s.invulnUntil = Math.max(s.invulnUntil, now + 700);
        if (!s.portalScored) { s.portalScored = true; score += SCORE.portal; }
        burst(s.player.x, s.player.y, '#19d3ff', 26);
        sfx.portal();
        markExplored();
        setMsg('◎ Quantum portal jump! Step off to re-arm it.');
      }
    }
  }

  for (const t of s.obj.traps) {
    if (cell.x !== t.x || cell.y !== t.y) continue;
    const phase = ((s.clockMs / 1600) + (t.x * 7 + t.y * 13) % 1) % 1;
    if (phase > 0.55) { sfx.trap(); hurt('Spike trap! The floor bites back.', now); }
  }
  if (mode !== 'playing') return; // trap may have ended the run

  // Phase 3 laser traps: only the active beam burns; the amber warning
  // phase is safe to cross or wait out.
  for (const l of s.obj.lasers || []) {
    if (laserHitsPlayer(l, s.clockMs, s.player.x, s.player.y)) {
      sfx.laser();
      hurt('Laser trap! Cross on the amber warning, never on red.', now);
      break;
    }
  }
  if (mode !== 'playing') return; // laser may have ended the run

  if (cell.x === s.obj.exit.x && cell.y === s.obj.exit.y) {
    if (s.cfg.needsKey && !s.hasKey) {
      if (now > s.msgUntil) { sfx.locked(); setMsg('EXIT sealed — bring the gold dimension key.', 1600); }
    } else {
      sectorClear();
      return;
    }
  }

  for (const pt of s.particles) {
    pt.x += pt.vx * dt; pt.y += pt.vy * dt;
    pt.vx *= 0.92; pt.vy *= 0.92; pt.life -= dt;
  }
  s.particles = s.particles.filter((pt) => pt.life > 0);
  updateHud();
}

function formatTime(sec) {
  const m = Math.floor(sec / 60), ss = Math.floor(sec % 60);
  return `${m}:${String(ss).padStart(2, '0')}`;
}

function updateHud() {
  if (!s) return;
  $('hud-zone').textContent = `${s.zone.name} · ${s.cfg.name.toUpperCase()}`;
  $('hud-level').textContent = `${s.cfg.n} / ${CAMPAIGN_LEVELS}`;
  $('hud-clock').textContent = formatTime(Math.max(0, s.timeLeft));
  $('hud-time').classList.toggle('warn', s.timeLeft < 15);
  $('hud-score').textContent = score;
  $('hud-lives').textContent = '♥'.repeat(Math.max(0, lives)) + '♡'.repeat(Math.max(0, START_LIVES - lives));
  $('hud-shards').textContent = `${s.shardsTotal - s.shardsLeft.size} / ${s.shardsTotal}`;
  $('hud-key').textContent = s.cfg.needsKey ? (s.hasKey ? 'held' : 'missing') : 'not needed';
  const comboEl = $('hud-combo');
  const effNow = pausedAt || performance.now(); // deadlines freeze while paused
  if (comboEl) comboEl.textContent = s.combo > 1 && effNow < s.comboUntil ? `x${s.combo}` : '—';
  const shieldEl = $('hud-shield');
  if (shieldEl) shieldEl.textContent = s.shield ? 'online' : '—';
  const mapEl = $('hud-map');
  if (mapEl) mapEl.textContent =
    Math.round(100 * s.explored.size / (s.maze.cols * s.maze.rows)) + '%';
  $('hud-best').textContent = Math.max(0,
    ...Object.values(save.levels).map((l) => l.bestScore));
  const energyEl = $('hud-energy');
  if (energyEl) energyEl.style.width = Math.round(s.energy) + '%';
  const energyNum = $('hud-energy-num');
  if (energyNum) energyNum.textContent = Math.floor(s.energy);
  const objEl = $('hud-objective');
  if (objEl) objEl.textContent = objectiveText();
}

function objectiveText() {
  if (s.obj.pressureSwitch && !s.switchPressed) return 'Objective: press the cyan SW pressure switch.';
  if (s.cfg.needsKey && !s.hasKey) return 'Objective: find the gold dimension key.';
  if (s.obj.door && !s.doorOpen) return 'Objective: open the locked door.';
  return 'Objective: reach the EXIT portal.';
}

// Phase 4 scanner ability: costs energy, reveals fog in a wide radius and
// reports the current objective's direction and distance.
function scan() {
  if (mode !== 'playing') return;
  if (s.energy < 35) {
    sfx.denied();
    setMsg('Scanner needs 35 energy — it recharges over time.', 1800);
    return;
  }
  s.energy -= 35;
  const c = playerCell();
  for (let y = c.y - 5; y <= c.y + 5; y++) for (let x = c.x - 5; x <= c.x + 5; x++) {
    if (x < 0 || y < 0 || x >= s.maze.cols || y >= s.maze.rows) continue;
    if (Math.hypot(x - c.x, y - c.y) <= 5.2) s.explored.add(x + ',' + y);
  }
  const target = (s.obj.pressureSwitch && !s.switchPressed) ? s.obj.pressureSwitch
    : (s.cfg.needsKey && !s.hasKey && s.obj.key) ? s.obj.key : s.obj.exit;
  const dx = target.x - c.x, dy = target.y - c.y;
  const dir = Math.abs(dx) >= Math.abs(dy)
    ? (dx >= 0 ? 'east' : 'west') : (dy >= 0 ? 'south' : 'north');
  burst(s.player.x, s.player.y, '#19d3ff', 30);
  sfx.scan();
  setMsg(`Scanner ping: objective ${Math.round(Math.hypot(dx, dy))} cells ${dir}. Fog revealed nearby.`, 2600);
  updateHud();
}

// Phase 4 interact: manually trigger the switch / door from beside them
// (stepping on / walking into them still works as before).
function interact() {
  if (mode !== 'playing') return;
  const c = playerCell();
  const near = (p) => p && Math.abs(c.x - p.x) + Math.abs(c.y - p.y) <= 1;
  if (near(s.obj.pressureSwitch) && !s.switchPressed &&
      (c.x === s.obj.pressureSwitch.x && c.y === s.obj.pressureSwitch.y ||
       bfsPath(s.maze, c.x, c.y, s.obj.pressureSwitch.x, s.obj.pressureSwitch.y,
         blockedCells(), openPhaseEdges(s.phaseWalls))?.length <= 2)) {
    s.switchPressed = true;
    s.gateOpen = true;
    score += SCORE.switch;
    if (s.obj.gate) {
      s.tiles.tiles[(s.obj.gate.y * 2 + 1) * s.tiles.W + (s.obj.gate.x * 2 + 1)] = 0;
      burst(s.obj.gate.x * 2 + 1.5, s.obj.gate.y * 2 + 1.5, '#c39bff', 26);
    }
    sfx.switchOn();
    setMsg(`Pressure switch pressed +${SCORE.switch} — the energy gate is open.`);
    updateHud();
    return;
  }
  if (near(s.obj.door) && !s.doorOpen) {
    if (s.hasKey) setMsg('Key turns — walk through the door.', 1600);
    else { sfx.locked(); setMsg('Locked. You need the gold dimension key first.', 1600); }
    return;
  }
  if (near(s.obj.exit) && s.cfg.needsKey && !s.hasKey) {
    sfx.locked();
    setMsg('EXIT sealed — bring the gold dimension key.', 1600);
    return;
  }
  sfx.click();
  setMsg(objectiveText(), 1800);
}

// Phase 4 overlay screens. Actions are real buttons; the first is the
// primary action Enter/Space confirms. Hover/click give audio feedback.
function showOverlay(title, bodyHtml, actions) {
  $('ov-title').innerHTML = title;
  $('ov-body').innerHTML = bodyHtml;
  const box = $('ov-actions');
  box.innerHTML = '';
  actions.forEach((a, i) => {
    const btn = document.createElement('button');
    btn.textContent = a.label;
    if (i === 0) { btn.id = 'ov-btn'; btn.className = 'primary'; }
    if (a.disabled) btn.disabled = true;
    btn.addEventListener('mouseenter', () => sfx.hover());
    btn.addEventListener('click', () => { sfx.click(); startMusic(); a.fn(); });
    box.appendChild(btn);
  });
  $('overlay').classList.remove('hidden');
  input?.clear();
}
function hideOverlay() { $('overlay').classList.add('hidden'); }
const esc = (t) => String(t).replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const starsText = (n) => '★'.repeat(n) + '☆'.repeat(3 - n);

function showMainMenu() {
  mode = 'menu';
  pausedAt = 0;
  flushPlayTime();
  const actions = [{ label: '▶ PLAY', fn: () => startGame(0) }];
  if (hasProgress(save))
    actions.push({
      label: `CONTINUE — SECTOR ${continueSector(save, CAMPAIGN_LEVELS)}`,
      fn: () => startGame(continueSector(save, CAMPAIGN_LEVELS) - 1),
    });
  actions.push(
    { label: 'LEVEL SELECT', fn: showLevelSelect },
    { label: 'STATISTICS', fn: showStats },
    { label: 'SETTINGS', fn: () => showSettings('menu') },
    {
      label: save.settings.sound ? '🔊 SOUND ON' : '🔇 SOUND OFF',
      fn: () => { toggleSound(); showMainMenu(); },
    },
  );
  showOverlay('MAZE<span>:</span> THE LOST<br>DIMENSION',
    '<div class="tagline">Every path has a price. Every move has a consequence.</div>' +
    `<div>Zone 1: The Forgotten Labyrinth · ${completedCount(save)}/${CAMPAIGN_LEVELS} completed · ` +
    `★ ${personalRecords(save, CAMPAIGN_LEVELS).totalStars}/${personalRecords(save, CAMPAIGN_LEVELS).maxStars} · ` +
    `Best sector score ${personalRecords(save, CAMPAIGN_LEVELS).bestScore}</div>`,
    actions);
}

function showLevelSelect() {
  mode = 'levels';
  let html = '';
  for (let z = 0; z < ZONES.length; z++) {
    const zUnlocked = zoneUnlocked(save, z, CAMPAIGN_LEVELS, LEVELS_PER_ZONE);
    const zBuilt = z * LEVELS_PER_ZONE < CAMPAIGN_LEVELS;
    const status = !zBuilt
      ? (zUnlocked ? 'UNLOCKED · LEVELS PLANNED' : `🔒 COMPLETE ZONE ${z} TO UNLOCK`)
      : 'ONLINE';
    html += `<div class="zone">ZONE ${z + 1}: ${ZONES[z].name} · ${status}</div><div class="levels">`;
    for (let i = 1; i <= LEVELS_PER_ZONE; i++) {
      const n = z * LEVELS_PER_ZONE + i;
      const cfg = LEVELS[n - 1];
      const rec = save.levels[n];
      const playable = isPlayable(save, n, CAMPAIGN_LEVELS);
      const label = n > CAMPAIGN_LEVELS
        ? `${n}<br>${esc(cfg.name)}<br>PLANNED 🔒`
        : `${n} · ${esc(cfg.name)}<br>${rec?.completed ? starsText(rec.stars) : playable ? 'OPEN' : '🔒 LOCKED'}` +
          `<br>${cfg.difficulty}` +
          (rec?.bestScore ? `<br>${rec.bestScore} · ${formatTime(rec.bestTime || 0)}` : '');
      html += `<button data-level="${n}" ${playable ? '' : 'disabled'}>${label}</button>`;
    }
    html += '</div>';
  }
  showOverlay('LEVEL SELECT', html, [{ label: '← BACK', fn: showMainMenu }]);
  document.querySelectorAll('[data-level]').forEach((btn) => {
    btn.addEventListener('mouseenter', () => sfx.hover());
    btn.addEventListener('click', () => {
      sfx.click(); startMusic(); startGame(Number(btn.dataset.level) - 1);
    });
  });
}

function showStats() {
  mode = 'stats';
  flushPlayTime();
  const records = personalRecords(save, CAMPAIGN_LEVELS);
  const achList = achievements(save, CAMPAIGN_LEVELS);
  const rows = [
    ['Games played', save.stats.games],
    ['Levels completed', `${records.completed} / ${CAMPAIGN_LEVELS} (${records.completionPct}%)`],
    ['Total stars', `★ ${records.totalStars} / ${records.maxStars}`],
    ['Achievements', `${achList.filter((a) => a.earned).length} / ${achList.length}`],
    ['Energy Cores collected', save.stats.cores],
    ['Total play time', formatTime(save.stats.playTime)],
  ];
  for (let n = 1; n <= CAMPAIGN_LEVELS; n++) {
    const r = save.levels[n];
    rows.push([`Sector ${n} best`,
      r?.completed ? `${r.bestScore} · ${formatTime(r.bestTime || 0)} · ${starsText(r.stars)}` : '—']);
  }
  const ach = achList
    .map((a) => `<div>${a.earned ? '🏆' : '○'} <b>${esc(a.name)}</b> — ${esc(a.desc)}</div>`).join('');
  showOverlay('STATISTICS',
    `<table>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>` +
    `<div class="zone">ACHIEVEMENTS (local only)</div>${ach}`,
    [{ label: '← BACK', fn: showMainMenu }]);
}

function showSettings(returnTo) {
  settingsReturn = returnTo;
  mode = 'settings';
  const st = save.settings;
  const toggle = (key, label) =>
    `<div class="setrow"><span>${label}</span>` +
    `<button data-setting="${key}">${st[key] ? 'ON' : 'OFF'}</button></div>`;
  const slider = (key, label) =>
    `<div class="setrow"><span>${label}</span>` +
    `<input type="range" min="0" max="100" value="${Math.round(st[key] * 100)}" data-volume="${key}"></div>`;
  showOverlay('SETTINGS',
    toggle('sound', 'Sound effects') + slider('sfxVolume', 'SFX volume') +
    toggle('music', 'Ambient music') + slider('musicVolume', 'Music volume') +
    toggle('clickMove', 'Click / tap to pathfind') +
    toggle('touchControls', 'Touch controls (mobile)') +
    toggle('particles', 'Graphics: particles') +
    toggle('fog', 'Graphics: fog of war') +
    toggle('minimap', 'Graphics: minimap') +
    toggle('glow', 'Graphics: neon glow') +
    '<div>Controls: WASD / arrows move · E interact · F scanner · P pause · M mute · R restart</div>',
    [
      { label: '← BACK', fn: backFromSettings },
      { label: 'RESET PROGRESS', fn: resetProgress },
    ]);
  document.querySelectorAll('[data-setting]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const k = btn.dataset.setting;
      save.settings[k] = !save.settings[k];
      persist(); applySettings();
      if (k === 'music' && save.settings.music) startMusic();
      if (k === 'music' && !save.settings.music) stopMusic();
      sfx.click();
      showSettings(settingsReturn);
    }));
  document.querySelectorAll('[data-volume]').forEach((inputEl) =>
    inputEl.addEventListener('input', () => {
      save.settings[inputEl.dataset.volume] = Number(inputEl.value) / 100;
      persist(); applySettings();
    }));
}
function backFromSettings() {
  sfx.back();
  if (settingsReturn === 'paused') showPause();
  else showMainMenu();
}
let resetArmed = false;
function resetProgress() {
  if (!resetArmed) {
    resetArmed = true;
    sfx.denied();
    showOverlay('RESET PROGRESS?',
      'This clears unlocked sectors, stars, best scores and statistics on this device.',
      [
        { label: 'CANCEL', fn: () => { resetArmed = false; showSettings(settingsReturn); } },
        {
          label: 'YES, RESET', fn: () => {
            resetArmed = false;
            const settings = save.settings;
            save = normalizeSave(null, {}, CAMPAIGN_LEVELS);
            save.settings = settings;
            persist(); applySettings();
            showMainMenu();
          },
        },
      ]);
    return;
  }
}

function showPause() {
  mode = 'paused';
  showOverlay('PAUSED',
    `Sector ${s.cfg.n} · Score ${score} · Time ${formatTime(s.timeLeft)}<br>${esc(objectiveText())}`,
    [
      { label: 'RESUME', fn: togglePause },
      { label: 'RESTART LEVEL', fn: restartSector },
      { label: 'SETTINGS', fn: () => showSettings('paused') },
      { label: 'MAIN MENU', fn: showMainMenu },
    ]);
}

function showLevelComplete() {
  const c = lastClear;
  const victory = mode === 'victory';
  const actions = [];
  if (!victory)
    actions.push({
      label: 'NEXT LEVEL ▶',
      fn: () => { levelIdx += 1; newSector(levelIdx); mode = 'playing'; hideOverlay(); input.clear(); },
    });
  actions.push(
    { label: 'RETRY', fn: restartSector },
    { label: 'LEVEL SELECT', fn: showLevelSelect },
    { label: 'MAIN MENU', fn: showMainMenu },
  );
  showOverlay(victory ? 'DIMENSION RESTORED' : `SECTOR ${c.sector} COMPLETE`,
    `<div class="stars">${starsText(c.stars)}</div>` +
    `<table>
      <tr><td>Final score</td><td>${c.score}</td></tr>
      <tr><td>Completion time</td><td>${formatTime(c.time)}</td></tr>
      <tr><td>Energy Cores</td><td>${c.cores} / ${c.coresTotal}</td></tr>
      <tr><td>Remaining health</td><td>${'♥'.repeat(Math.max(0, c.lives))}</td></tr>
      <tr><td>Time + sector bonus</td><td>+${c.bonus}</td></tr>
      <tr><td>Explored</td><td>${c.exploredPct}%</td></tr>
    </table>` +
    (c.newAchievements?.length
      ? `<div>🏆 Achievement unlocked: ${c.newAchievements.map(esc).join(' · ')}</div>` : '') +
    (victory ? `<div>You escaped all ${CAMPAIGN_LEVELS} sectors. Total time ${formatTime(runTime)}.</div>` : ''),
    actions);
}

function showGameOver(reason) {
  showOverlay('GAME OVER',
    `${esc(reason)}<table>
      <tr><td>Final score</td><td>${score}</td></tr>
      <tr><td>Sector reached</td><td>${s.cfg.n}</td></tr>
      <tr><td>Energy Cores</td><td>${runShards}</td></tr>
    </table>`,
    [
      { label: 'RESTART LEVEL', fn: restartSector },
      { label: 'LEVEL SELECT', fn: showLevelSelect },
      { label: 'MAIN MENU', fn: showMainMenu },
    ]);
}

function confirmAction() {
  const primary = $('ov-btn');
  if (primary && !primary.disabled && mode !== 'playing') primary.click();
}
function backAction() {
  if (mode === 'playing' || mode === 'paused') togglePause();
  else if (mode === 'settings') backFromSettings();
  else if (mode === 'levels' || mode === 'stats') { sfx.back(); showMainMenu(); }
}
function togglePause() {
  if (mode === 'playing') {
    pausedAt = performance.now();
    showPause();
  } else if (mode === 'paused') {
    // Shift every wall-clock deadline by the paused duration so speed,
    // combo, invulnerability, portal cooldown and the trap cycle resume
    // exactly where they froze instead of expiring during the pause.
    const shift = pausedAt ? performance.now() - pausedAt : 0;
    if (shift > 0) {
      for (const k of ['invulnUntil', 'portalReadyAt', 'msgUntil', 'speedUntil', 'comboUntil'])
        if (s[k] > 0) s[k] += shift;
      s.clockOffset += shift;
    }
    pausedAt = 0;
    mode = 'playing';
    hideOverlay();
  }
}

const input = createInput(canvas, {
  onPause: togglePause,
  onBack: backAction,
  onMute: toggleSound,
  onInteract: interact,
  onScan: scan,
  onConfirm: () => { if (mode !== 'playing') confirmAction(); },
  onRestart: restartSector,
  onTap: (fx, fy) => {
    if (mode !== 'playing' || !save.settings.clickMove) return;
    const view = fitView(canvas, s.tiles);
    const tx = (fx * canvas.width - view.ox) / view.tile;
    const ty = (fy * canvas.height - view.oy) / view.tile;
    const target = { x: Math.floor(tx / 2), y: Math.floor(ty / 2) };
    if (target.x < 0 || target.y < 0 || target.x >= s.maze.cols || target.y >= s.maze.rows) return;
    const cell = playerCell();
    const path = bfsPath(s.maze, cell.x, cell.y, target.x, target.y,
      blockedCells(), openPhaseEdges(s.phaseWalls));
    if (path) {
      s.path = path.slice(1).map((c) => ({ x: c.x * 2 + 1.5, y: c.y * 2 + 1.5 }));
      setMsg('Path plotted — click elsewhere or use WASD to take over.', 1800);
    } else {
      setMsg('No route there yet — a locked door or energy gate blocks the way.', 2000);
    }
  },
});

function toggleSound() {
  save.settings.sound = !save.settings.sound;
  persist();
  applySettings();
  if (save.settings.sound) sfx.click();
}
applySettings();
$('btn-pause').addEventListener('click', () => { sfx.click(); togglePause(); });
$('btn-sound').addEventListener('click', toggleSound);
$('btn-restart').addEventListener('click', () => { sfx.click(); restartSector(); });

// Deterministic screenshot staging (?shot=play|title|zone3|win): real game
// state, explored along the solution path, used only for maker screenshots.
function stageShot(kind) {
  if (kind === 'zone3') { levelIdx = 2; score = 1450; }
  if (kind === 'play') { score = 350; runShards = 3; }
  if (kind === 'win') { levelIdx = 4; score = 6230; runShards = 31; runTime = 402; }
  newSector(levelIdx);
  const sol = bfsPath(s.maze, s.obj.start.x, s.obj.start.y, s.obj.exit.x, s.obj.exit.y);
  const upto = kind === 'title' ? sol.length : Math.floor(sol.length * 0.62);
  for (let i = 0; i < upto; i++) {
    const c = sol[i];
    for (let y = c.y - 3; y <= c.y + 3; y++) for (let x = c.x - 3; x <= c.x + 3; x++)
      if (x >= 0 && y >= 0 && x < s.maze.cols && y < s.maze.rows &&
          Math.hypot(x - c.x, y - c.y) <= 3.2) s.explored.add(x + ',' + y);
  }
  const here = sol[Math.min(upto, sol.length - 1)];
  s.player.x = here.x * 2 + 1.5;
  s.player.y = here.y * 2 + 1.5;
  s.hasKey = true;
  if (s.obj.door) {
    s.doorOpen = true;
    s.tiles.tiles[(s.obj.door.y * 2 + 1) * s.tiles.W + (s.obj.door.x * 2 + 1)] = 0;
  }
  // Phase 3 staging: freeze the sector clock on a laser warning and
  // reveal the switch / gate / laser / phase wall so screenshots show them.
  if (s.obj.lasers && s.obj.lasers.length) {
    for (let t = 0; t < 30000; t += 50)
      if (laserStateAt(s.obj.lasers[0], t) === 'warning') { s.clockMs = t; break; }
    applyPhaseWalls();
    const reveal = [s.obj.pressureSwitch, s.obj.gate, ...s.obj.lasers,
      ...(s.phaseWalls[0] ? [s.phaseWalls[0].a, s.phaseWalls[0].b] : [])];
    for (const c of reveal) {
      if (!c) continue;
      for (let y = c.y - 2; y <= c.y + 2; y++) for (let x = c.x - 2; x <= c.x + 2; x++)
        if (x >= 0 && y >= 0 && x < s.maze.cols && y < s.maze.rows)
          s.explored.add(x + ',' + y);
    }
  }
  let removed = 0;
  for (const k of [...s.shardsLeft]) if (removed++ < 3) s.shardsLeft.delete(k);
  s.coresCollected = 3;
  s.sectorTime = 96;
  s.energy = 72;
  s.timeLeft = s.cfg.time * 0.58;
  burst(s.player.x, s.player.y, '#ffe66d', 18);
  burst(s.player.x, s.player.y, s.theme.accent, 14);
  updateHud();
  if (kind === 'title' || kind === 'menu') showMainMenu();
  else if (kind === 'levels') showLevelSelect();
  else if (kind === 'stats') showStats();
  else if (kind === 'settings') showSettings('menu');
  else if (kind === 'pause') { mode = 'playing'; togglePause(); }
  else if (kind === 'gameover') { mode = 'playing'; lives = 0; gameOver('Sentry drone strike!'); }
  else if (kind === 'win') { mode = 'playing'; sectorClear(); }
  else { mode = 'playing'; hideOverlay(); }
}

newSector(0);
const shot = params.get('shot');
const sectorParam = Number(params.get('sector'));
if (shot) stageShot(shot);
else if (sectorParam >= 1 && sectorParam <= CAMPAIGN_LEVELS) {
  // QA staging (?sector=N): fresh sector, used by automated tests.
  levelIdx = sectorParam - 1;
  newSector(levelIdx);
  mode = 'playing';
  hideOverlay();
} else showMainMenu();

// Read-only QA snapshot for automated tests (no gameplay effect).
window.__maze = {
  state: () => {
    const now = pausedAt || performance.now(); // remaining times freeze while paused
    const cellOf = (k) => { const [x, y] = k.split(',').map(Number); return { x, y }; };
    return {
      mode, score, lives, level: levelIdx + 1,
      player: { x: s.player.x, y: s.player.y },
      cell: playerCell(), hasKey: s.hasKey, doorOpen: s.doorOpen,
      shield: s.shield, combo: s.combo,
      comboLeftMs: Math.max(0, s.comboUntil - now),
      speedLeftMs: Math.max(0, s.speedUntil - now),
      invulnLeftMs: Math.max(0, s.invulnUntil - now),
      sentries: s.sentries.map((g) => ({
        x: g.x, y: g.y, chasing: !!g.chasing,
        cell: { x: Math.floor(g.x / 2), y: Math.floor(g.y / 2) },
        solidAtSentry: solid(Math.floor(g.x), Math.floor(g.y)),
      })),
      powerups: [...s.powerupsLeft.entries()].map(([k, kind]) => ({ ...cellOf(k), kind })),
      shards: [...s.shardsLeft].map(cellOf),
      traps: s.obj.traps, portals: s.obj.portals,
      portalArmed: s.portalArmed,
      portalReadyInMs: Math.max(0, s.portalReadyAt - now),
      // Phase 3 mechanics snapshot.
      clockMs: s.clockMs,
      pressureSwitch: s.obj.pressureSwitch, gate: s.obj.gate,
      gateOpen: s.gateOpen, switchPressed: s.switchPressed,
      lasers: (s.obj.lasers || []).map((l) => ({
        x: l.x, y: l.y, axis: l.axis, state: laserStateAt(l, s.clockMs),
      })),
      phaseWalls: s.phaseWalls.map((w) => ({
        a: w.a, b: w.b, open: w.open, state: phaseWallStateAt(w, s.clockMs),
        tile: phaseWallTile(w),
        tileValue: s.tiles.tiles[phaseWallTile(w).y * s.tiles.W + phaseWallTile(w).x],
      })),
      exploredCount: s.explored.size,
      totalCells: s.maze.cols * s.maze.rows,
      key: s.obj.key, door: s.obj.door, exit: s.obj.exit, start: s.obj.start,
      cols: s.maze.cols, rows: s.maze.rows,
      timeLeft: s.timeLeft,
      solidAtPlayer: solid(Math.floor(s.player.x), Math.floor(s.player.y)),
      // Phase 4 UI / save snapshot.
      energy: s.energy, sectorTime: s.sectorTime,
      coresCollected: s.coresCollected, objective: objectiveText(),
      unlocked: save.unlocked, levels: save.levels, stats: save.stats,
      settings: save.settings, musicPlaying: musicPlaying(),
      lastClear, hits: s.hits, zone: s.cfg.zone, zoneName: s.zone.name,
      levelName: s.cfg.name, difficulty: s.cfg.difficulty,
      records: personalRecords(save, CAMPAIGN_LEVELS),
      achievements: achievements(save, CAMPAIGN_LEVELS),
      zonesUnlocked: ZONES.map((_, z) => zoneUnlocked(save, z, CAMPAIGN_LEVELS, LEVELS_PER_ZONE)),
      overlayTitle: $('ov-title').textContent,
      overlayButtons: [...document.querySelectorAll('#ov-actions button')]
        .map((b) => ({ label: b.textContent, disabled: b.disabled })),
      levelButtons: [...document.querySelectorAll('[data-level]')]
        .map((b) => ({ level: Number(b.dataset.level), disabled: b.disabled, label: b.textContent })),
    };
  },
};

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  update(dt, now);
  const view = fitView(canvas, s.tiles);
  drawGame(ctx, s, view, now);
  drawMinimap(mctx, s);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
