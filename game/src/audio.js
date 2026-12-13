// Original WebAudio feedback + ambient music — no audio files, all synthesized.
// SFX and music have independent toggles and volumes (Phase 4 settings).
let ctx = null;
let enabled = true;
let sfxVolume = 0.8;
let musicEnabled = true;
let musicVolume = 0.5;
let musicTimer = null;
let musicGain = null;
let chordIdx = 0;

export function setSoundEnabled(v) { enabled = v; }
export function soundEnabled() { return enabled; }
export function setSfxVolume(v) { sfxVolume = Math.min(1, Math.max(0, v)); }
export function setMusicVolume(v) {
  musicVolume = Math.min(1, Math.max(0, v));
  if (musicGain && ctx) musicGain.gain.setTargetAtTime(musicVolume * 0.16, ctx.currentTime, 0.1);
}
export function setMusicEnabled(v) {
  musicEnabled = v;
  if (!v) stopMusic();
}

function ensureCtx() {
  ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function tone(freq, dur, type = 'sine', vol = 0.12, slideTo = null, delay = 0) {
  if (!enabled || sfxVolume <= 0) return;
  try {
    ensureCtx();
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    gain.gain.setValueAtTime(vol * sfxVolume, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  } catch { /* audio is optional polish */ }
}

// Slow minor-key pad loop: two detuned triangles per chord, crossfaded by
// their envelopes. Started only after a user gesture (browser policy).
const CHORDS = [[110, 164.8, 261.6], [87.3, 130.8, 220], [98, 146.8, 246.9], [82.4, 123.5, 196]];
export function startMusic() {
  if (!musicEnabled || musicTimer) return;
  try {
    ensureCtx();
    musicGain = ctx.createGain();
    musicGain.gain.value = musicVolume * 0.16;
    musicGain.connect(ctx.destination);
    const playChord = () => {
      if (!musicEnabled) return;
      const t = ctx.currentTime;
      for (const f of CHORDS[chordIdx % CHORDS.length]) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.33, t + 1.2);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 4.4);
        osc.connect(g).connect(musicGain);
        osc.start(t);
        osc.stop(t + 4.5);
      }
      chordIdx += 1;
    };
    playChord();
    musicTimer = setInterval(playChord, 4000);
  } catch { /* audio is optional polish */ }
}
export function stopMusic() {
  if (musicTimer) clearInterval(musicTimer);
  musicTimer = null;
  if (musicGain) { try { musicGain.disconnect(); } catch { /* already gone */ } musicGain = null; }
}
export function musicPlaying() { return !!musicTimer; }

export const sfx = {
  shard: () => { tone(880, 0.12, 'sine', 0.1, 1320); },
  key: () => { tone(660, 0.12, 'triangle', 0.14); tone(990, 0.18, 'triangle', 0.14, null, 0.1); },
  door: () => { tone(220, 0.3, 'sawtooth', 0.06, 440); },
  locked: () => { tone(160, 0.15, 'square', 0.07, 120); },
  portal: () => { tone(300, 0.35, 'sine', 0.12, 1200); },
  trap: () => { tone(200, 0.25, 'sawtooth', 0.14, 60); },
  hurt: () => { tone(320, 0.2, 'square', 0.1, 140); },
  win: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, 'triangle', 0.13, null, i * 0.12)),
  lose: () => [392, 330, 262, 196].forEach((f, i) => tone(f, 0.28, 'triangle', 0.12, null, i * 0.16)),
  click: () => tone(700, 0.06, 'sine', 0.06),
  hover: () => tone(520, 0.04, 'sine', 0.025),
  back: () => tone(440, 0.09, 'sine', 0.07, 330),
  scan: () => { tone(500, 0.3, 'sine', 0.1, 1500); tone(1500, 0.18, 'sine', 0.06, 900, 0.22); },
  denied: () => tone(180, 0.16, 'square', 0.08, 140),
  switchOn: () => { tone(440, 0.14, 'triangle', 0.14); tone(880, 0.22, 'triangle', 0.14, null, 0.1); },
  laser: () => tone(1400, 0.22, 'sawtooth', 0.12, 180),
};
