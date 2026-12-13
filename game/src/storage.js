// MAZE: THE LOST DIMENSION — local progress, statistics and settings.
// Pure data helpers (no DOM) so they can be unit-tested in Node. main.js
// owns reading/writing localStorage; nothing here fabricates numbers —
// every statistic starts at zero and only moves when gameplay records it.
//
// Phase 5 progression: versioned save with validated fallback, zone and
// level unlocking gated on actual completion, configurable star
// thresholds, achievements derived from recorded results, and personal
// records that replaying can only improve, never erase.

export const SAVE_KEY = 'maze-lost-save-v2';
export const SAVE_VERSION = 2;

export function defaultSave() {
  return {
    version: SAVE_VERSION,
    unlocked: 1, // highest campaign sector the player may start (1..5)
    levels: {},  // "1".."5" -> completion record (see normalizeSave)
    stats: { games: 0, cores: 0, playTime: 0 },
    settings: {
      sound: true, music: true, sfxVolume: 0.8, musicVolume: 0.5,
      particles: true, fog: true, minimap: true, glow: true,
      clickMove: true, touchControls: true,
    },
  };
}

const num = (v, d = 0) => (Number.isFinite(v) && v >= 0 ? v : d);

// Merge an untrusted parsed save (or legacy best/sector values) into a
// complete, sane save object. Corrupt or non-object data falls back to a
// fresh save; out-of-range values are clamped, never trusted as-is.
export function normalizeSave(raw, legacy = {}, campaignLevels = 5) {
  const save = defaultSave();
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    save.unlocked = Math.min(campaignLevels, Math.max(1, Math.floor(num(raw.unlocked, 1))));
    if (raw.levels && typeof raw.levels === 'object') {
      for (let n = 1; n <= campaignLevels; n++) {
        const l = raw.levels[n] || raw.levels[String(n)];
        if (!l || typeof l !== 'object') continue;
        save.levels[n] = {
          completed: !!l.completed,
          // Completion always earns at least 1 star; an unfinished
          // sector never carries stars.
          stars: l.completed ? Math.max(1, Math.min(3, Math.floor(num(l.stars)))) : 0,
          bestScore: Math.floor(num(l.bestScore)),
          bestTime: num(l.bestTime) || null,
          bestCores: Math.floor(num(l.bestCores)),
          // Most cores already credited to lifetime stats for this sector,
          // so dying/restarting cannot farm the same cores repeatedly.
          coresCredited: Math.floor(num(l.coresCredited)),
          // Phase 5 achievement evidence, recorded at completion time.
          flawless: !!l.flawless,                    // completed, no hit taken
          fastClear: !!l.fastClear,                  // completed within target time
          bestExplored: Math.min(100, Math.floor(num(l.bestExplored))), // % fog revealed
        };
      }
    }
    if (raw.stats && typeof raw.stats === 'object') {
      save.stats.games = Math.floor(num(raw.stats.games));
      save.stats.cores = Math.floor(num(raw.stats.cores));
      save.stats.playTime = num(raw.stats.playTime);
    }
    if (raw.settings && typeof raw.settings === 'object') {
      for (const k of ['sound', 'music', 'particles', 'fog', 'minimap', 'glow', 'clickMove', 'touchControls'])
        save.settings[k] = raw.settings[k] !== false;
      for (const k of ['sfxVolume', 'musicVolume'])
        if (Number.isFinite(raw.settings[k]))
          save.settings[k] = Math.min(1, Math.max(0, raw.settings[k]));
    }
  }
  // Legacy Phase 1-3 keys: deepest sector reached unlocks that sector.
  const legacySector = Math.floor(num(legacy.sector));
  if (legacySector > save.unlocked)
    save.unlocked = Math.min(campaignLevels, legacySector);
  // Unlocking is earned, never declared: a sector beyond the first
  // unfinished one cannot be unlocked, however the save was edited.
  // One exception preserves real progress: a player who reached sector
  // N under Phase 1-3 (legacy key) or whose records show play/completion
  // at sector N necessarily completed the sectors before N, even though
  // those completions predate per-level records. Those implicit
  // completions are restored (1 star, no invented score/time) instead
  // of clamping the player back to sector 1 on their next save.
  const recordNs = Object.keys(save.levels).map(Number);
  const reached = Math.max(0, ...recordNs,
    ...recordNs.filter((n) => save.levels[n].completed).map((n) => n + 1));
  const implicitLegacy = save.unlocked > 1 &&
    (legacySector >= save.unlocked || reached >= save.unlocked);
  if (implicitLegacy) {
    for (let n = 1; n < save.unlocked; n++) {
      const prev = save.levels[n] || {};
      if (!prev.completed) save.levels[n] = {
        completed: true, stars: Math.max(1, prev.stars || 0),
        bestScore: prev.bestScore || 0, bestTime: prev.bestTime || null,
        bestCores: prev.bestCores || 0, coresCredited: prev.coresCredited || 0,
        flawless: !!prev.flawless, fastClear: !!prev.fastClear,
        bestExplored: prev.bestExplored || 0,
      };
    }
  } else if (recordNs.length > 0) {
    // Repair in both directions: clamp an edited unlock down to what
    // the completion chain earned, and restore the next sector when
    // completions exist but the unlock counter fell behind.
    let earned = 1;
    while (earned <= campaignLevels && save.levels[earned]?.completed) earned += 1;
    save.unlocked = Math.max(1, Math.min(campaignLevels, earned));
  } else if (raw && typeof raw === 'object') {
    // A v2 save claiming an unlock with no records and no legacy
    // evidence behind it is not trusted.
    save.unlocked = 1;
  }
  return save;
}

export function levelRecord(save, n) {
  return save.levels[n] || null;
}

// A sector is startable only if it is built (<= campaign), unlocked, and
// every previous sector is completed. Planned sectors beyond the
// campaign are never playable, and no sector unlocks without meeting
// its requirement (completing the previous one).
export function isPlayable(save, n, campaignLevels = 5) {
  if (n < 1 || n > campaignLevels || n > save.unlocked) return false;
  if (n === 1) return true;
  // Legacy saves may carry an unlocked sector without level records;
  // only enforce the chain when records exist to check against.
  if (Object.keys(save.levels).length === 0) return true;
  return !!save.levels[n - 1]?.completed;
}

// Zone z (0-based, five levels each) is unlocked when every built level
// of the previous zone is completed. Zone 1 is always unlocked. Zones
// beyond the campaign report unlocked only as progression state — their
// levels stay planned/unplayable until built (see isPlayable).
export function zoneUnlocked(save, zone, campaignLevels = 5, levelsPerZone = 5) {
  if (zone <= 0) return true;
  const prevStart = (zone - 1) * levelsPerZone + 1;
  const prevEnd = Math.min(zone * levelsPerZone, campaignLevels);
  if (prevEnd < prevStart) return false;
  for (let n = prevStart; n <= prevEnd; n++)
    if (!save.levels[n]?.completed) return false;
  return true;
}

export function hasProgress(save) {
  return save.unlocked > 1 || save.stats.games > 0 ||
    Object.values(save.levels).some((l) => l.completed);
}

// First unlocked-but-unfinished sector, else the deepest unlocked one.
export function continueSector(save, campaignLevels = 5) {
  for (let n = 1; n <= Math.min(save.unlocked, campaignLevels); n++)
    if (!save.levels[n]?.completed) return n;
  return Math.min(save.unlocked, campaignLevels);
}

// Star rating from the level's configurable thresholds: 1 star for
// completion, +1 for collecting at least coreFraction of the Energy
// Cores, +1 for finishing with at least timeFraction of the clock left
// and at least scoreTarget level score. Defaults match Phase 4.
export function starRating({ cores, coresTotal, timeLeft, timeTotal, score = 0, thresholds }) {
  const t = { coreFraction: 0.5, timeFraction: 0.25, scoreTarget: 0, ...thresholds };
  let stars = 1;
  if (coresTotal > 0 && cores >= Math.ceil(coresTotal * t.coreFraction)) stars += 1;
  if (timeTotal > 0 && timeLeft >= timeTotal * t.timeFraction && score >= t.scoreTarget)
    stars += 1;
  return stars;
}

// Record a sector completion exactly once per call. Returns whether this
// was the first completion (callers use it to avoid duplicate rewards).
// Records only ever improve: replaying cannot erase a better score,
// time, star rating or achievement flag.
export function recordCompletion(save, n, result, campaignLevels = 5) {
  if (!Number.isInteger(n) || n < 1 || n > campaignLevels) return false;
  const prev = save.levels[n];
  const firstCompletion = !prev?.completed;
  save.levels[n] = {
    completed: true,
    stars: Math.max(prev?.stars || 0, Math.min(3, result.stars || 1)),
    bestScore: Math.max(prev?.bestScore || 0, Math.floor(num(result.score))),
    bestTime: prev?.bestTime != null && (!(result.time > 0) || prev.bestTime <= result.time)
      ? prev.bestTime : (result.time > 0 ? result.time : null),
    bestCores: Math.max(prev?.bestCores || 0, Math.floor(num(result.cores))),
    coresCredited: Math.max(prev?.coresCredited || 0, Math.floor(num(result.cores))),
    flawless: !!(prev?.flawless || result.flawless),
    fastClear: !!(prev?.fastClear || result.fastClear),
    bestExplored: Math.max(prev?.bestExplored || 0,
      Math.min(100, Math.floor(num(result.exploredPct)))),
  };
  if (n < campaignLevels) save.unlocked = Math.max(save.unlocked, n + 1);
  return firstCompletion;
}

export function completedCount(save) {
  return Object.values(save.levels).filter((l) => l.completed).length;
}

// Personal records summary, derived only from recorded results.
export function personalRecords(save, campaignLevels = 5) {
  const levels = Object.values(save.levels);
  const totalStars = levels.reduce((sum, l) => sum + (l.completed ? l.stars : 0), 0);
  const done = completedCount(save);
  return {
    totalStars,
    maxStars: campaignLevels * 3,
    completed: done,
    campaignLevels,
    completionPct: campaignLevels ? Math.round(100 * done / campaignLevels) : 0,
    bestScore: Math.max(0, ...levels.map((l) => l.bestScore || 0)),
  };
}

// Achievements are derived from recorded statistics and completion
// evidence only — each is earned exactly when its condition is met.
export function achievements(save, campaignLevels = 5) {
  const done = completedCount(save);
  const levels = Object.values(save.levels);
  const zone1Done = zoneUnlocked(save, 1, campaignLevels);
  return [
    { id: 'first-escape', name: 'First Escape', desc: 'Complete any sector', earned: done >= 1 },
    { id: 'zone-1', name: 'Labyrinth Mastered', desc: 'Complete Zone 1: The Forgotten Labyrinth', earned: zone1Done && done >= Math.min(5, campaignLevels) },
    { id: 'cores-10', name: 'Core Finder', desc: 'Collect 10 Energy Cores', earned: save.stats.cores >= 10 },
    { id: 'cores-25', name: 'Core Collector', desc: 'Collect 25 Energy Cores', earned: save.stats.cores >= 25 },
    { id: 'cores-50', name: 'Core Hoarder', desc: 'Collect 50 Energy Cores', earned: save.stats.cores >= 50 },
    { id: 'flawless', name: 'Untouchable', desc: 'Complete a sector without taking damage', earned: levels.some((l) => l.completed && l.flawless) },
    { id: 'fast', name: 'Against the Clock', desc: 'Complete a sector within its target time', earned: levels.some((l) => l.completed && l.fastClear) },
    { id: 'explorer', name: 'Cartographer', desc: 'Explore at least 80% of a sector and complete it', earned: levels.some((l) => l.completed && l.bestExplored >= 80) },
    { id: 'deep-diver', name: 'Deep Diver', desc: 'Unlock Sector 3', earned: save.unlocked >= 3 },
    { id: 'all-sectors', name: 'Dimension Restored', desc: `Complete all ${campaignLevels} available sectors`, earned: done >= campaignLevels },
  ];
}
