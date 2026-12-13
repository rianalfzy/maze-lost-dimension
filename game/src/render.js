// Canvas rendering: neon maze, entities, particles, fog of war, minimap.
// Reads game state, never mutates it (particles are aged by main.js).

import { laserStateAt, laserSegment, phaseWallStateAt, phaseWallTile } from './mechanics.js';

export function fitView(canvas, tiles) {
  const tile = Math.min(canvas.width / tiles.W, canvas.height / tiles.H);
  return {
    tile,
    ox: (canvas.width - tile * tiles.W) / 2,
    oy: (canvas.height - tile * tiles.H) / 2,
  };
}

const cellCenter = (c) => ({ x: c.x * 2 + 1.5, y: c.y * 2 + 1.5 });

export function drawGame(ctx, s, view, now) {
  const { tile, ox, oy } = view;
  const z = s.theme; // Phase 5: visual theme is per-sector, zone is progression
  const px = (tx) => ox + tx * tile;
  const py = (ty) => oy + ty * tile;

  ctx.fillStyle = '#04070d';
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);

  // Floor + walls.
  for (let y = 0; y < s.tiles.H; y++) for (let x = 0; x < s.tiles.W; x++) {
    const t = s.tiles.tiles[y * s.tiles.W + x];
    if (t === 1) {
      ctx.fillStyle = z.wall;
      ctx.fillRect(px(x), py(y), tile + 0.5, tile + 0.5);
    } else {
      ctx.fillStyle = z.floor;
      ctx.fillRect(px(x), py(y), tile + 0.5, tile + 0.5);
    }
  }
  // Neon wall edges where wall meets floor.
  ctx.strokeStyle = z.wallEdge;
  ctx.lineWidth = Math.max(1, tile * 0.09);
  ctx.shadowColor = z.wallEdge;
  ctx.shadowBlur = tile * 0.35;
  ctx.beginPath();
  for (let y = 0; y < s.tiles.H; y++) for (let x = 0; x < s.tiles.W; x++) {
    if (s.tiles.tiles[y * s.tiles.W + x] !== 1) continue;
    const open = (dx, dy) => {
      const nx = x + dx, ny = y + dy;
      return nx >= 0 && ny >= 0 && nx < s.tiles.W && ny < s.tiles.H &&
        s.tiles.tiles[ny * s.tiles.W + nx] !== 1;
    };
    if (open(0, 1)) { ctx.moveTo(px(x), py(y + 1)); ctx.lineTo(px(x + 1), py(y + 1)); }
    if (open(0, -1)) { ctx.moveTo(px(x), py(y)); ctx.lineTo(px(x + 1), py(y)); }
    if (open(1, 0)) { ctx.moveTo(px(x + 1), py(y)); ctx.lineTo(px(x + 1), py(y + 1)); }
    if (open(-1, 0)) { ctx.moveTo(px(x), py(y)); ctx.lineTo(px(x), py(y + 1)); }
  }
  ctx.stroke();
  ctx.shadowBlur = 0;

  const pulse = 0.75 + 0.25 * Math.sin(now / 280);

  // Exit: swirling portal with a beacon so the way out is always findable.
  const ex = cellCenter(s.obj.exit);
  const grad = ctx.createRadialGradient(px(ex.x), py(ex.y), 1, px(ex.x), py(ex.y), tile * 1.5);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.35, z.glow + '0.85)');
  grad.addColorStop(1, z.glow + '0)');
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.arc(px(ex.x), py(ex.y), tile * 1.5 * pulse, 0, 7); ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(px(ex.x), py(ex.y), tile * 0.42, now / 400, now / 400 + 4.4); ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = `bold ${Math.max(10, tile * 0.5)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('EXIT', px(ex.x), py(ex.y) - tile * 0.75);

  // Locked door with a drawn padlock (no emoji font dependency).
  if (s.obj.door && !s.doorOpen) {
    const d = cellCenter(s.obj.door);
    ctx.fillStyle = 'rgba(255,51,85,0.25)';
    ctx.fillRect(px(d.x - 0.5), py(d.y - 0.5), tile, tile);
    ctx.strokeStyle = '#ff3355';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(px(d.x - 0.42), py(d.y - 0.42), tile * 0.84, tile * 0.84);
    ctx.strokeStyle = '#ff8fa3';
    ctx.lineWidth = Math.max(2, tile * 0.09);
    ctx.beginPath(); ctx.arc(px(d.x), py(d.y) - tile * 0.08, tile * 0.16, Math.PI, 0); ctx.stroke();
    ctx.fillStyle = '#ff8fa3';
    ctx.fillRect(px(d.x) - tile * 0.2, py(d.y) - tile * 0.08, tile * 0.4, tile * 0.34);
    ctx.fillStyle = '#2b0a12';
    ctx.beginPath(); ctx.arc(px(d.x), py(d.y) + tile * 0.08, tile * 0.06, 0, 7); ctx.fill();
  }

  // Dimension key, drawn as a glowing gold key.
  if (s.obj.key && !s.hasKey) {
    const k = cellCenter(s.obj.key);
    ctx.save();
    ctx.translate(px(k.x), py(k.y) + Math.sin(now / 300) * tile * 0.08);
    ctx.rotate(-0.6);
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = Math.max(2.5, tile * 0.13);
    ctx.shadowColor = '#ffd166'; ctx.shadowBlur = 14;
    ctx.beginPath(); ctx.arc(-tile * 0.18, 0, tile * 0.17, 0, 7); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-tile * 0.02, 0); ctx.lineTo(tile * 0.34, 0);
    ctx.moveTo(tile * 0.22, 0); ctx.lineTo(tile * 0.22, tile * 0.16);
    ctx.moveTo(tile * 0.34, 0); ctx.lineTo(tile * 0.34, tile * 0.2);
    ctx.stroke();
    ctx.restore();
  }

  // Energy shards.
  for (const key of s.shardsLeft) {
    const [cx, cy] = key.split(',').map(Number);
    const c = cellCenter({ x: cx, y: cy });
    const r = tile * 0.26 * pulse;
    ctx.save();
    ctx.translate(px(c.x), py(c.y));
    ctx.rotate(now / 600);
    ctx.fillStyle = '#ffe66d';
    ctx.shadowColor = '#ffd166'; ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.moveTo(0, -r); ctx.lineTo(r * 0.7, 0); ctx.lineTo(0, r); ctx.lineTo(-r * 0.7, 0);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  // Spike traps: telegraphed cycle (retracted -> warning -> spikes).
  for (const t of s.obj.traps) {
    const c = cellCenter(t);
    const phase = (((s.clockMs || 0) / 1600) + (t.x * 7 + t.y * 13) % 1) % 1;
    const up = phase > 0.55;
    ctx.fillStyle = up ? 'rgba(255,51,85,0.35)' : 'rgba(255,170,0,0.16)';
    ctx.fillRect(px(c.x - 0.5), py(c.y - 0.5), tile, tile);
    ctx.fillStyle = up ? '#ff5577' : '#8a6d3b';
    const h = up ? tile * 0.42 : tile * 0.14;
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(px(c.x + i * 0.28) - tile * 0.1, py(c.y) + tile * 0.3);
      ctx.lineTo(px(c.x + i * 0.28), py(c.y) + tile * 0.3 - h);
      ctx.lineTo(px(c.x + i * 0.28) + tile * 0.1, py(c.y) + tile * 0.3);
      ctx.closePath(); ctx.fill();
    }
  }

  // Portal pair.
  s.obj.portals.forEach((p, i) => {
    const c = cellCenter(p);
    ctx.strokeStyle = i ? '#c39bff' : '#19d3ff';
    ctx.lineWidth = 3;
    ctx.shadowColor = ctx.strokeStyle; ctx.shadowBlur = 14;
    ctx.beginPath(); ctx.arc(px(c.x), py(c.y), tile * 0.4 * pulse, now / 350, now / 350 + 5); ctx.stroke();
    ctx.beginPath(); ctx.arc(px(c.x), py(c.y), tile * 0.22, -now / 300, -now / 300 + 5); ctx.stroke();
    ctx.shadowBlur = 0;
  });

  // Phase 3 pressure switch plate + energy gate bars.
  if (s.obj.pressureSwitch) {
    const c = cellCenter(s.obj.pressureSwitch);
    ctx.strokeStyle = s.switchPressed ? '#3d7a5c' : '#7df9ff';
    ctx.lineWidth = 2.5;
    ctx.shadowColor = '#7df9ff'; ctx.shadowBlur = s.switchPressed ? 0 : 12;
    ctx.strokeRect(px(c.x - 0.38), py(c.y - 0.38), tile * 0.76, tile * 0.76);
    ctx.fillStyle = s.switchPressed ? 'rgba(61,122,92,0.5)' : 'rgba(125,249,255,0.28)';
    const inset = s.switchPressed ? 0.3 : 0.38;
    ctx.fillRect(px(c.x - inset), py(c.y - inset), tile * inset * 2, tile * inset * 2);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#dffaff';
    ctx.font = `bold ${Math.max(9, tile * 0.3)}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('SW', px(c.x), py(c.y));
    ctx.textBaseline = 'alphabetic';
  }
  if (s.obj.gate && !s.gateOpen) {
    const c = cellCenter(s.obj.gate);
    ctx.fillStyle = 'rgba(162,89,255,0.22)';
    ctx.fillRect(px(c.x - 0.5), py(c.y - 0.5), tile, tile);
    ctx.strokeStyle = '#a259ff';
    ctx.lineWidth = Math.max(2.5, tile * 0.1);
    ctx.shadowColor = '#a259ff'; ctx.shadowBlur = 12;
    ctx.beginPath();
    for (let i = -1; i <= 1; i++) {
      ctx.moveTo(px(c.x + i * 0.3), py(c.y - 0.5));
      ctx.lineTo(px(c.x + i * 0.3), py(c.y + 0.5));
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  // Phase 3 laser traps: emitters on both walls; amber dashed warning,
  // thick red active beam, faint dots while off.
  for (const l of s.obj.lasers || []) {
    const seg = laserSegment(l);
    const state = laserStateAt(l, s.clockMs || 0);
    for (const [ex, ey] of [[seg.x1, seg.y1], [seg.x2, seg.y2]]) {
      ctx.fillStyle = state === 'active' ? '#ff3355' : state === 'warning' ? '#ffb347' : '#5a2432';
      ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = state === 'off' ? 0 : 10;
      ctx.beginPath(); ctx.arc(px(ex), py(ey), tile * 0.13, 0, 7); ctx.fill();
    }
    ctx.shadowBlur = 0;
    if (state === 'warning') {
      ctx.strokeStyle = 'rgba(255,179,71,0.85)';
      ctx.lineWidth = Math.max(1.5, tile * 0.05);
      ctx.setLineDash([tile * 0.16, tile * 0.13]);
      ctx.beginPath(); ctx.moveTo(px(seg.x1), py(seg.y1)); ctx.lineTo(px(seg.x2), py(seg.y2)); ctx.stroke();
      ctx.setLineDash([]);
    } else if (state === 'active') {
      ctx.strokeStyle = 'rgba(255,51,85,0.45)';
      ctx.lineWidth = tile * 0.3;
      ctx.beginPath(); ctx.moveTo(px(seg.x1), py(seg.y1)); ctx.lineTo(px(seg.x2), py(seg.y2)); ctx.stroke();
      ctx.strokeStyle = '#ff5c7a';
      ctx.lineWidth = Math.max(2.5, tile * 0.1);
      ctx.shadowColor = '#ff3355'; ctx.shadowBlur = 14;
      ctx.beginPath(); ctx.moveTo(px(seg.x1), py(seg.y1)); ctx.lineTo(px(seg.x2), py(seg.y2)); ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(px(seg.x1), py(seg.y1)); ctx.lineTo(px(seg.x2), py(seg.y2)); ctx.stroke();
    }
  }

  // Phase 3 shifting phase walls: violet block while closed, blinking
  // during the warning second, faint chevrons while open.
  for (const w of s.phaseWalls || []) {
    const t = phaseWallTile(w);
    const state = phaseWallStateAt(w, s.clockMs || 0);
    const blink = Math.floor(now / 160) % 2 === 0;
    if (!w.open) {
      ctx.fillStyle = (state === 'opening' && blink) ? 'rgba(195,155,255,0.75)' : 'rgba(90,45,160,0.92)';
      ctx.fillRect(px(t.x) + 1, py(t.y) + 1, tile - 2, tile - 2);
      ctx.strokeStyle = '#c39bff'; ctx.lineWidth = 2;
      ctx.strokeRect(px(t.x) + 2, py(t.y) + 2, tile - 4, tile - 4);
    } else {
      ctx.strokeStyle = (state === 'closing' && blink) ? '#ffb347' : 'rgba(195,155,255,0.55)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(px(t.x) + 2, py(t.y) + 2, tile - 4, tile - 4);
      ctx.setLineDash([]);
    }
  }

  // Phase 2 power-ups: shield / time / speed cells.
  const PU = { shield: ['#7df9ff', 'S'], time: ['#8dff9a', '+15'], speed: ['#ffb347', '»'] };
  for (const [key, kind] of s.powerupsLeft || []) {
    const [cx, cy] = key.split(',').map(Number);
    const c = cellCenter({ x: cx, y: cy });
    const [color, label] = PU[kind] || PU.shield;
    ctx.strokeStyle = color; ctx.lineWidth = 2.5;
    ctx.shadowColor = color; ctx.shadowBlur = 12;
    ctx.beginPath(); ctx.arc(px(c.x), py(c.y), tile * 0.36 * pulse, 0, 7); ctx.stroke();
    ctx.fillStyle = color;
    ctx.font = `bold ${Math.max(10, tile * 0.34)}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, px(c.x), py(c.y));
    ctx.shadowBlur = 0; ctx.textBaseline = 'alphabetic';
  }

  // Phase 2 sentry drones: red diamond with a scanning eye.
  for (const g of s.sentries || []) {
    const r = tile * 0.34;
    ctx.save();
    ctx.translate(px(g.x), py(g.y));
    ctx.rotate(now / 500);
    ctx.fillStyle = g.chasing ? '#ff3355' : '#8f1d33';
    ctx.shadowColor = '#ff3355'; ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.moveTo(0, -r); ctx.lineTo(r, 0); ctx.lineTo(0, r); ctx.lineTo(-r, 0);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(px(g.x), py(g.y), tile * 0.1, 0, 7); ctx.fill();
    ctx.fillStyle = '#ff3355';
    ctx.beginPath(); ctx.arc(px(g.x), py(g.y), tile * 0.05, 0, 7); ctx.fill();
  }

  // Click-to-move path preview.
  if (s.path && s.path.length) {
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 6]);
    ctx.beginPath();
    ctx.moveTo(px(s.player.x), py(s.player.y));
    for (const w of s.path) ctx.lineTo(px(w.x), py(w.y));
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Player orb.
  const blink = s.invulnUntil > now && Math.floor(now / 90) % 2 === 0;
  if (!blink) {
    const p = s.player;
    const pg = ctx.createRadialGradient(px(p.x), py(p.y), 1, px(p.x), py(p.y), tile * 0.55);
    pg.addColorStop(0, '#ffffff');
    pg.addColorStop(0.5, z.accent);
    pg.addColorStop(1, z.glow + '0)');
    ctx.fillStyle = pg;
    ctx.beginPath(); ctx.arc(px(p.x), py(p.y), tile * 0.55, 0, 7); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(px(p.x), py(p.y), tile * 0.2, 0, 7); ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(px(p.x), py(p.y));
    ctx.lineTo(px(p.x + p.dirX * 0.42), py(p.y + p.dirY * 0.42));
    ctx.stroke();
    if (s.shield) {
      ctx.strokeStyle = 'rgba(125,249,255,0.9)';
      ctx.lineWidth = 2.5;
      ctx.shadowColor = '#7df9ff'; ctx.shadowBlur = 12;
      ctx.beginPath(); ctx.arc(px(p.x), py(p.y), tile * 0.46 * pulse, 0, 7); ctx.stroke();
      ctx.shadowBlur = 0;
    }
  }

  // Particles.
  for (const pt of s.particles) {
    ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
    ctx.fillStyle = pt.color;
    ctx.beginPath(); ctx.arc(px(pt.x), py(pt.y), pt.r * tile, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;

  drawFog(ctx, s, view);

  // Beacons drawn over the fog: the EXIT and the player stay findable.
  const exB = cellCenter(s.obj.exit);
  const bg = ctx.createRadialGradient(px(exB.x), py(exB.y), 1, px(exB.x), py(exB.y), tile * 1.35);
  bg.addColorStop(0, 'rgba(255,255,255,0.9)');
  bg.addColorStop(0.4, z.glow + '0.55)');
  bg.addColorStop(1, z.glow + '0)');
  ctx.fillStyle = bg;
  ctx.beginPath(); ctx.arc(px(exB.x), py(exB.y), tile * 1.35 * pulse, 0, 7); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = `bold ${Math.max(11, tile * 0.52)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.shadowColor = z.wallEdge; ctx.shadowBlur = 10;
  ctx.fillText(s.cfg.needsKey && !s.hasKey ? 'EXIT (LOCKED)' : 'EXIT',
    px(exB.x), py(exB.y) - tile * 0.8);
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(px(s.player.x), py(s.player.y), tile * 0.17, 0, 7); ctx.fill();
}

// Fog of war: darkness everywhere, punched clear around the player and
// dimly remembered where the player has already explored.
const fogCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
function drawFog(ctx, s, view) {
  if (!fogCanvas || s.fogEnabled === false) return; // graphics setting
  const { tile, ox, oy } = view;
  fogCanvas.width = ctx.canvas.width;
  fogCanvas.height = ctx.canvas.height;
  const f = fogCanvas.getContext('2d');
  // Phase 3 fog: unexplored maze stays hidden; explored cells are a dim
  // memory and the player's sight radius is fully clear.
  f.fillStyle = 'rgba(2,5,11,0.94)';
  f.fillRect(0, 0, fogCanvas.width, fogCanvas.height);
  f.globalCompositeOperation = 'destination-out';
  for (const key of s.explored) {
    const [cx, cy] = key.split(',').map(Number);
    const c = cellCenter({ x: cx, y: cy });
    const g = f.createRadialGradient(ox + c.x * tile, oy + c.y * tile, 1,
      ox + c.x * tile, oy + c.y * tile, tile * 1.9);
    g.addColorStop(0, 'rgba(0,0,0,0.58)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    f.fillStyle = g;
    f.beginPath(); f.arc(ox + c.x * tile, oy + c.y * tile, tile * 1.9, 0, 7); f.fill();
  }
  const pxp = ox + s.player.x * tile, pyp = oy + s.player.y * tile;
  const sight = tile * 6.5;
  const g = f.createRadialGradient(pxp, pyp, tile * 1.5, pxp, pyp, sight);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  f.fillStyle = g;
  f.beginPath(); f.arc(pxp, pyp, sight, 0, 7); f.fill();
  ctx.drawImage(fogCanvas, 0, 0);
}

// Minimap that fills in as you explore; exit always marked.
export function drawMinimap(ctx, s) {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const cw = W / s.maze.cols, ch = H / s.maze.rows;
  ctx.fillStyle = '#050a13';
  ctx.fillRect(0, 0, W, H);
  for (const key of s.explored) {
    const [x, y] = key.split(',').map(Number);
    const c = s.maze.at(x, y);
    ctx.fillStyle = 'rgba(120,180,220,0.20)';
    ctx.fillRect(x * cw, y * ch, cw, ch);
    ctx.strokeStyle = s.theme.wallEdge;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    if (c.N) { ctx.moveTo(x * cw, y * ch); ctx.lineTo((x + 1) * cw, y * ch); }
    if (c.S) { ctx.moveTo(x * cw, (y + 1) * ch); ctx.lineTo((x + 1) * cw, (y + 1) * ch); }
    if (c.W) { ctx.moveTo(x * cw, y * ch); ctx.lineTo(x * cw, (y + 1) * ch); }
    if (c.E) { ctx.moveTo((x + 1) * cw, y * ch); ctx.lineTo((x + 1) * cw, (y + 1) * ch); }
    ctx.stroke();
  }
  const dot = (c, color, r = 3.4) => {
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc((c.x + 0.5) * cw, (c.y + 0.5) * ch, r, 0, 7); ctx.fill();
  };
  if (s.obj.key && !s.hasKey && s.explored.has(s.obj.key.x + ',' + s.obj.key.y)) dot(s.obj.key, '#ffd166');
  if (s.obj.pressureSwitch && !s.switchPressed &&
      s.explored.has(s.obj.pressureSwitch.x + ',' + s.obj.pressureSwitch.y))
    dot(s.obj.pressureSwitch, '#7df9ff');
  if (s.obj.gate && !s.gateOpen && s.explored.has(s.obj.gate.x + ',' + s.obj.gate.y))
    dot(s.obj.gate, '#a259ff');
  for (const l of s.obj.lasers || [])
    if (s.explored.has(l.x + ',' + l.y)) dot(l, '#ff3355', 2.6);
  dot(s.obj.exit, '#ffffff', 4.2);
  ctx.strokeStyle = s.theme.accent;
  ctx.beginPath(); ctx.arc((s.obj.exit.x + 0.5) * cw, (s.obj.exit.y + 0.5) * ch, 6.5, 0, 7); ctx.stroke();
  for (const g of s.sentries || []) {
    const gc = { x: Math.floor(g.x / 2), y: Math.floor(g.y / 2) };
    if (s.explored.has(gc.x + ',' + gc.y)) dot(gc, '#ff3355', 3.2);
  }
  dot({ x: Math.floor(s.player.x / 2), y: Math.floor(s.player.y / 2) }, '#ffe66d', 3.8);
}
