// Web Audio API synthesizer for TRPG VTT dice, sharp combat hits, stat-specific checks
// (STR/DEX/CON/INT/WIS/CHA/MONSTER), critical cut-in slashes, and token convergence sounds.

import { resolveRollTheme } from './rollThemes.js?v=vtt21';

const SOUND_KEY = 'vtt_sound_enabled_v1';

let audioCtx = null;
let enabled = typeof localStorage !== 'undefined' ? localStorage.getItem(SOUND_KEY) !== '0' : true;

function getCtx() {
  if (!enabled) return null;
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function unlockAudio() {
  const ctx = getCtx();
  if (ctx && ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
}

export function isSoundEnabled() {
  return enabled;
}

export function setSoundEnabled(next) {
  enabled = Boolean(next);
  try {
    localStorage.setItem(SOUND_KEY, enabled ? '1' : '0');
  } catch {}
  if (enabled) unlockAudio();
  return enabled;
}

function playTone(freq, startOffset, duration, type = 'triangle', gainPeak = 0.14, freqEnd = null) {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(20, freq), now);
  if (freqEnd !== null) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
  }
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(Math.min(0.26, gainPeak), now + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.03);
}

function playNoiseBurst(startOffset, duration, gainPeak = 0.10, filterFreq = 1800, filterType = 'bandpass', q = 1.6) {
  const ctx = getCtx();
  if (!ctx) return;
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * duration));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.4));
  }
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.value = filterFreq;
  filter.Q.value = q;
  const gain = ctx.createGain();
  const now = ctx.currentTime + startOffset;
  gain.gain.setValueAtTime(Math.min(0.26, gainPeak), now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  src.start(now);
}

/** Helper: sweeping bandpass noise resembling a steel blade slicing air */
function playBladeSweep(startOffset, duration, gainPeak = 0.20, fStart = 1800, fPeak = 8200, fEnd = 2200) {
  const ctx = getCtx();
  if (!ctx) return;
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * duration));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    const p = i / length;
    const env = p < 0.12 ? p / 0.12 : Math.pow(1 - (p - 0.12) / 0.88, 1.8);
    data[i] = (Math.random() * 2 - 1) * env;
  }
  const src = ctx.createBufferSource();
  src.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = 1.9;
  const now = ctx.currentTime + startOffset;
  filter.frequency.setValueAtTime(fStart, now);
  filter.frequency.exponentialRampToValueAtTime(fPeak, now + duration * 0.28);
  filter.frequency.exponentialRampToValueAtTime(fEnd, now + duration);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(Math.min(0.26, gainPeak), now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  src.start(now);
}

/** Helper: high metallic "shing!" steel ring overtones */
function playSteelRing(startOffset, baseFreq = 3100, duration = 0.36, gainPeak = 0.08) {
  playTone(baseFreq, startOffset, duration, 'sine', gainPeak, baseFreq * 0.985);
  playTone(baseFreq * 1.49, startOffset + 0.005, duration * 0.85, 'sine', gainPeak * 0.72, baseFreq * 1.46);
  playTone(baseFreq * 2.18, startOffset + 0.008, duration * 0.65, 'triangle', gainPeak * 0.42, baseFreq * 2.12);
}

function normKey(themeKey) {
  return String(themeKey || 'DEFAULT').toUpperCase();
}

/** Sharp sword slash (blade air swipe + metallic shing + bite) */
export function playSwordSlash(isMonster = false, intensity = 1) {
  if (!enabled) return;
  const g = Math.min(1.25, Math.max(0.6, intensity));
  playBladeSweep(0, 0.20, 0.20 * g, isMonster ? 1100 : 1900, isMonster ? 6200 : 9400, 1600);
  playNoiseBurst(0.01, 0.055, 0.18 * g, 5200, 'highpass', 0.9);
  playSteelRing(0.015, isMonster ? 2250 : 3350, 0.30, 0.09 * g);
  playTone(isMonster ? 140 : 190, 0, 0.14, 'sine', 0.18 * g, 42);
}

/** Stat-tailored dice rattle / whoosh start */
export function playDiceRollStart(isCombat = false, themeKey = 'DEFAULT') {
  if (!enabled) return;
  const tk = normKey(themeKey);

  if (tk === 'STR') {
    playBladeSweep(0, 0.22, 0.15, 1100, 5800, 1500);
    playTone(120, 0, 0.16, 'sine', 0.18, 52);
    for (let i = 0; i < 3; i += 1) {
      playNoiseBurst(i * 0.065, 0.035, 0.08, 2200 + i * 350, 'bandpass', 1.8);
    }
    return;
  }
  if (tk === 'DEX') {
    playBladeSweep(0, 0.18, 0.15, 2600, 9800, 4200);
    for (let i = 0; i < 3; i += 1) {
      playNoiseBurst(i * 0.04, 0.024, 0.075, 4800 + i * 650, 'highpass', 1.5);
    }
    return;
  }
  if (tk === 'CON') {
    playTone(98, 0, 0.22, 'sine', 0.19, 50);
    playTone(210, 0.04, 0.18, 'triangle', 0.12, 140);
    playNoiseBurst(0, 0.14, 0.08, 620, 'lowpass', 1.2);
    return;
  }
  if (tk === 'INT') {
    playTone(740, 0, 0.24, 'sine', 0.09, 1480);
    [1760, 2093, 2637].forEach((f, i) => {
      playTone(f, i * 0.055, 0.11, 'sine', 0.06);
    });
    return;
  }
  if (tk === 'WIS') {
    playTone(396, 0, 0.36, 'sine', 0.09, 396);
    playTone(594, 0.04, 0.34, 'sine', 0.065, 594);
    playBladeSweep(0, 0.30, 0.055, 700, 1800, 900);
    return;
  }
  if (tk === 'CHA') {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      playTone(f, i * 0.045, 0.16, 'triangle', 0.085);
    });
    return;
  }
  if (tk === 'MONSTER') {
    playBladeSweep(0, 0.25, 0.14, 800, 3900, 1200);
    playTone(85, 0, 0.26, 'sawtooth', 0.09, 42);
    return;
  }

  if (isCombat) {
    playBladeSweep(0, 0.24, 0.14, 1400, 7200, 3200);
    playSteelRing(0.03, 2850, 0.22, 0.05);
    for (let i = 0; i < 3; i += 1) {
      playNoiseBurst(i * 0.06, 0.03, 0.07, 3600 + i * 500, 'highpass', 1.4);
    }
    return;
  }
  for (let i = 0; i < 4; i += 1) {
    playNoiseBurst(i * 0.065, 0.045, 0.065, 1100 + i * 240);
    playTone(260 + i * 55, i * 0.065, 0.04, 'triangle', 0.05, 180);
  }
}

/** Stat-tailored crisp stop hit for each die */
export function playDieStop(index = 0, isCombat = false, themeKey = 'DEFAULT') {
  if (!enabled) return;
  const tk = normKey(themeKey);

  if (tk === 'STR') {
    const ringBase = index === 0 ? 2550 : 3150;
    playTone(index === 0 ? 155 : 145, 0, 0.14, 'sine', 0.22, 38);
    playNoiseBurst(0, 0.06, 0.18, 1600, 'bandpass', 1.1);
    playSteelRing(0.006, ringBase, 0.26, 0.085);
    return;
  }
  if (tk === 'DEX') {
    playBladeSweep(0, 0.09, 0.16, 3200, 10500, 3800);
    const f = index === 0 ? 1318.5 : 1760;
    playTone(f, 0.004, 0.11, 'sine', 0.10, f * 1.03);
    playNoiseBurst(0, 0.028, 0.14, 6200, 'highpass', 1.2);
    return;
  }
  if (tk === 'CON') {
    const base = index === 0 ? 293.66 : 369.99;
    playTone(135, 0, 0.16, 'sine', 0.20, 55);
    playTone(base, 0.004, 0.22, 'triangle', 0.12, base * 0.99);
    playTone(base * 2, 0.008, 0.18, 'sine', 0.06);
    playNoiseBurst(0, 0.05, 0.09, 820, 'lowpass', 1.2);
    return;
  }
  if (tk === 'INT') {
    const f = index === 0 ? 1046.5 : 1318.5;
    playTone(f, 0, 0.20, 'sine', 0.11);
    playTone(f * 2, 0.01, 0.16, 'sine', 0.06);
    playNoiseBurst(0, 0.025, 0.055, 5600, 'highpass', 1.8);
    return;
  }
  if (tk === 'WIS') {
    const f = index === 0 ? 528 : 660;
    playTone(f, 0, 0.26, 'sine', 0.11);
    playTone(f * 2, 0.012, 0.24, 'sine', 0.05);
    return;
  }
  if (tk === 'CHA') {
    const f = index === 0 ? 659.25 : 880;
    playTone(f, 0, 0.18, 'triangle', 0.11);
    playTone(f * 2, 0.01, 0.16, 'sine', 0.075);
    return;
  }
  if (tk === 'MONSTER') {
    const ringBase = index === 0 ? 2350 : 2950;
    playTone(index === 0 ? 130 : 118, 0, 0.15, 'sine', 0.22, 36);
    playBladeSweep(0, 0.12, 0.18, 1600, 6600, 1800);
    playNoiseBurst(0, 0.045, 0.18, 4200, 'highpass', 1.0);
    playSteelRing(0, ringBase, 0.25, 0.08);
    return;
  }

  if (isCombat) {
    const ringBase = index === 0 ? 2900 : 3650;
    playTone(index === 0 ? 170 : 195, 0, 0.11, 'sine', 0.22, 46);
    playBladeSweep(0, 0.11, 0.18, 2200, 8800, 3100);
    playNoiseBurst(0, 0.04, 0.22, 5800, 'highpass', 1.0);
    playSteelRing(0, ringBase, 0.24, 0.085);
    return;
  }
  const base = index === 0 ? 392 : 493.88;
  playNoiseBurst(0, 0.05, 0.10, 2200);
  playTone(base, 0, 0.14, 'triangle', 0.15, base * 1.02);
  playTone(base * 2, 0.01, 0.11, 'sine', 0.08);
  playTone(110, 0, 0.10, 'sine', 0.13, 58);
}

/** Stat-tailored critical cut-in slash / resonance fanfare */
export function playCriticalSlash(isMonster = false, themeKey = 'DEFAULT') {
  if (!enabled) return;
  const tk = isMonster ? 'MONSTER' : normKey(themeKey);

  if (tk === 'STR') {
    playSwordSlash(false, 1.25);
    playTone(130, 0, 0.48, 'sine', 0.25, 28);
    playTone(98, 0.02, 0.34, 'sawtooth', 0.11, 44);
    playBladeSweep(0.08, 0.22, 0.24, 1500, 8800, 1400);
    playSteelRing(0.01, 4200, 0.45, 0.095);
    playSteelRing(0.09, 5000, 0.56, 0.09);
    return;
  }
  if (tk === 'DEX') {
    [0, 0.055, 0.11].forEach((off, i) => {
      playBladeSweep(off, 0.12, 0.20, 3200 + i * 700, 13200, 2800);
    });
    playNoiseBurst(0.02, 0.06, 0.20, 8200, 'highpass', 1.2);
    [659.25, 987.77, 1318.5, 1975.5].forEach((f, i) => {
      playTone(f, 0.04 + i * 0.045, 0.34, 'triangle', 0.095);
    });
    return;
  }
  if (tk === 'CON') {
    playTone(110, 0, 0.62, 'sine', 0.24, 34);
    playNoiseBurst(0, 0.12, 0.16, 950, 'lowpass', 1.0);
    [261.63, 392.0, 523.25, 783.99].forEach((f, i) => {
      playTone(f, 0.04 + i * 0.04, 0.58, i < 2 ? 'sawtooth' : 'triangle', i < 2 ? 0.065 : 0.10);
    });
    playSteelRing(0.06, 1980, 0.55, 0.07);
    return;
  }
  if (tk === 'INT') {
    playTone(523.25, 0, 0.38, 'sine', 0.11, 2093);
    playBladeSweep(0.02, 0.28, 0.10, 2200, 10800, 4200);
    [1046.5, 1318.5, 1567.98, 2093.0, 2637.02].forEach((f, i) => {
      playTone(f, 0.05 + i * 0.05, 0.48, 'sine', 0.085);
    });
    return;
  }
  if (tk === 'WIS') {
    playTone(132, 0, 0.72, 'sine', 0.18, 66);
    [528, 660, 792, 1056, 1320].forEach((f, i) => {
      playTone(f, 0.04 + i * 0.07, 0.75, 'sine', 0.085);
    });
    playBladeSweep(0.06, 0.45, 0.05, 1400, 4200, 2200);
    return;
  }
  if (tk === 'CHA') {
    [523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98].forEach((f, i) => {
      playTone(f, i * 0.045, 0.46, 'triangle', 0.085);
    });
    [1046.5, 1318.5, 1567.98].forEach((f) => {
      playTone(f, 0.28, 0.52, 'sine', 0.07);
    });
    playNoiseBurst(0.24, 0.14, 0.065, 6800, 'highpass', 1.5);
    return;
  }
  if (tk === 'MONSTER') {
    playSwordSlash(true, 1.25);
    playTone(105, 0, 0.52, 'sine', 0.25, 28);
    playTone(88, 0.02, 0.40, 'sawtooth', 0.11, 40);
    playBladeSweep(0.07, 0.24, 0.24, 1800, 9600, 1500);
    playSteelRing(0.01, 2600, 0.45, 0.10);
    playSteelRing(0.09, 3100, 0.56, 0.09);
    return;
  }

  // Default golden critical slash
  playSwordSlash(false, 1.25);
  playBladeSweep(0.0, 0.16, 0.24, 3200, 12400, 2600);
  playNoiseBurst(0.01, 0.045, 0.24, 7600, 'highpass', 1.1);
  playBladeSweep(0.075, 0.22, 0.22, 2800, 11800, 2000);
  playSteelRing(0.01, 4400, 0.42, 0.10);
  playSteelRing(0.08, 5100, 0.56, 0.095);
  playTone(140, 0.015, 0.44, 'sine', 0.24, 34);
  playTone(128, 0.02, 0.36, 'sawtooth', 0.095, 46);
}

/** Final outcome sting: 'critical' | 'success' | 'partial' | 'miss' | 'neutral' */
export function playOutcomeSound(tier = 'neutral', isCombat = false, isMonster = false, themeKey = 'DEFAULT') {
  if (!enabled) return;
  const tk = isMonster ? 'MONSTER' : normKey(themeKey);

  if (tier === 'critical') {
    playCriticalSlash(isMonster || tk === 'MONSTER', tk);
    return;
  }
  if (tier === 'success') {
    if (tk === 'STR') {
      playSwordSlash(false, 1.0);
      playTone(196, 0.02, 0.22, 'sawtooth', 0.075);
      playTone(293.66, 0.08, 0.30, 'sawtooth', 0.085);
      playTone(392.0, 0.14, 0.38, 'triangle', 0.12);
      return;
    }
    if (tk === 'DEX') {
      playBladeSweep(0, 0.14, 0.14, 2800, 10800, 3600);
      [587.33, 880, 1174.66, 1760].forEach((f, i) => playTone(f, i * 0.045, 0.22, 'triangle', 0.09));
      return;
    }
    if (tk === 'CON') {
      playTone(130.81, 0, 0.28, 'sine', 0.18, 65);
      [261.63, 329.63, 392.0, 523.25].forEach((f, i) => playTone(f, 0.03 + i * 0.045, 0.34, 'triangle', 0.095));
      return;
    }
    if (tk === 'INT') {
      [587.33, 739.99, 880, 1174.66].forEach((f, i) => playTone(f, i * 0.055, 0.30, 'sine', 0.095));
      return;
    }
    if (tk === 'WIS') {
      [396, 528, 660, 792].forEach((f, i) => playTone(f, i * 0.07, 0.44, 'sine', 0.085));
      return;
    }
    if (tk === 'CHA') {
      [523.25, 659.25, 783.99, 987.77, 1046.5].forEach((f, i) => playTone(f, i * 0.05, 0.32, 'triangle', 0.09));
      return;
    }
    if (isCombat || tk === 'MONSTER') {
      playSwordSlash(tk === 'MONSTER', 1.0);
      playTone(523.25, 0.05, 0.16, 'sawtooth', 0.08);
      playTone(783.99, 0.11, 0.24, 'sawtooth', 0.09);
      playTone(1046.5, 0.17, 0.36, 'triangle', 0.14);
      return;
    }
    playTone(523.25, 0, 0.14, 'triangle', 0.14);
    playTone(659.25, 0.09, 0.16, 'triangle', 0.15);
    playTone(783.99, 0.18, 0.32, 'triangle', 0.16);
    return;
  }
  if (tier === 'partial') {
    if (tk === 'STR' || tk === 'CON') {
      playTone(185, 0, 0.16, 'triangle', 0.13, 140);
      playSteelRing(0.02, 1850, 0.20, 0.055);
      playTone(349.23, 0.09, 0.20, 'triangle', 0.09, 329.63);
      return;
    }
    if (tk === 'DEX' || tk === 'MONSTER') {
      playBladeSweep(0, 0.15, 0.15, 1600, 5800, 1400);
      playSteelRing(0.01, 2100, 0.20, 0.06);
      playTone(440, 0.02, 0.15, 'sawtooth', 0.08, 370);
      return;
    }
    if (tk === 'INT' || tk === 'WIS') {
      playTone(528, 0, 0.18, 'sine', 0.095);
      playTone(594, 0.11, 0.24, 'sine', 0.085);
      return;
    }
    if (tk === 'CHA') {
      playTone(493.88, 0, 0.14, 'triangle', 0.095);
      playTone(587.33, 0.10, 0.20, 'sine', 0.09);
      return;
    }
    if (isCombat) {
      playBladeSweep(0, 0.15, 0.15, 1600, 5800, 1400);
      playSteelRing(0.01, 2100, 0.20, 0.06);
      playTone(440, 0.02, 0.15, 'sawtooth', 0.08, 370);
      return;
    }
    playTone(440, 0, 0.14, 'triangle', 0.12);
    playTone(523.25, 0.11, 0.20, 'sine', 0.11);
    return;
  }
  if (tier === 'miss') {
    if (tk === 'DEX') {
      playBladeSweep(0, 0.20, 0.12, 4200, 1400, 480);
      playTone(310, 0.08, 0.24, 'triangle', 0.10, 155);
      return;
    }
    if (tk === 'INT' || tk === 'WIS') {
      playTone(440, 0, 0.24, 'sine', 0.095, 293.66);
      playTone(329.63, 0.14, 0.36, 'sine', 0.08, 196);
      return;
    }
    if (tk === 'CHA') {
      playTone(392, 0, 0.16, 'triangle', 0.095, 349.23);
      playTone(293.66, 0.12, 0.26, 'triangle', 0.09, 220);
      return;
    }
    playNoiseBurst(0, 0.14, 0.12, 680, 'lowpass', 1.2);
    playTone(tk === 'CON' ? 165 : 220, 0, 0.20, 'sawtooth', 0.11, 130);
    playTone(tk === 'STR' ? 123.47 : 146.83, 0.13, 0.38, 'sawtooth', 0.12, 74);
    return;
  }
  if (isCombat) {
    playSwordSlash(tk === 'MONSTER', 0.85);
    return;
  }
  playTone(587.33, 0, 0.12, 'sine', 0.10);
  playTone(783.99, 0.07, 0.16, 'sine', 0.09);
}

/** Combat damage impact thud */
export function playDamageHit() {
  if (!enabled) return;
  playNoiseBurst(0, 0.11, 0.16, 1200, 'bandpass', 1.0);
  playNoiseBurst(0, 0.05, 0.14, 4200, 'highpass', 1.0);
  playTone(155, 0, 0.20, 'sawtooth', 0.15, 42);
}

/** Stat-tailored convergence lock-in sound for map token & battle aura */
export function playTokenAscendSound(isMonster = false, themeKey = 'DEFAULT', isCrit = false) {
  if (!enabled) return;
  const tk = isMonster ? 'MONSTER' : normKey(themeKey);
  const boost = isCrit ? 1.22 : 1.0;

  if (tk === 'STR') {
    playTone(145, 0, 0.26, 'sawtooth', 0.06 * boost, 290);
    playTone(110, 0.42, 0.28, 'sine', 0.18 * boost, 40);
    playSteelRing(0.42, 2750, 0.32, 0.085 * boost);
    return;
  }
  if (tk === 'DEX') {
    playBladeSweep(0, 0.26, 0.10 * boost, 2200, 9600, 3200);
    [659.25, 987.77, 1318.5].forEach((f, i) => playTone(f, 0.36 + i * 0.035, 0.30, 'triangle', 0.085 * boost));
    return;
  }
  if (tk === 'CON') {
    playTone(196, 0, 0.32, 'sine', 0.08 * boost, 261.63);
    playTone(110, 0.40, 0.32, 'sine', 0.18 * boost, 52);
    [261.63, 392, 523.25].forEach((f, i) => playTone(f, 0.42 + i * 0.04, 0.44, 'triangle', 0.09 * boost));
    return;
  }
  if (tk === 'INT') {
    playTone(587.33, 0, 0.28, 'sine', 0.06 * boost, 1174.66);
    [880, 1174.66, 1760].forEach((f, i) => playTone(f, 0.40 + i * 0.045, 0.42, 'sine', 0.085 * boost));
    return;
  }
  if (tk === 'WIS') {
    playTone(264, 0, 0.34, 'sine', 0.06 * boost, 396);
    [528, 792, 1056].forEach((f, i) => playTone(f, 0.40 + i * 0.06, 0.56, 'sine', 0.085 * boost));
    return;
  }
  if (tk === 'CHA') {
    [523.25, 783.99, 1046.5, 1318.5].forEach((f, i) => playTone(f, 0.36 + i * 0.04, 0.38, 'triangle', 0.085 * boost));
    playNoiseBurst(0.38, 0.10, 0.055 * boost, 6400, 'highpass', 1.6);
    return;
  }

  // MONSTER / DEFAULT lock-in
  playTone(tk === 'MONSTER' ? 220 : 293.66, 0, 0.34, 'sawtooth', 0.06 * boost, tk === 'MONSTER' ? 440 : 587.33);
  playNoiseBurst(0.02, 0.24, 0.08 * boost, 3400, 'bandpass', 2.6);
  playTone(130, 0.46, 0.26, 'sine', 0.17 * boost, 48);
  playNoiseBurst(0.46, 0.08, 0.12 * boost, 4800, 'highpass', 1.4);
  const tones = tk === 'MONSTER' ? [329.63, 440, 659.25] : [587.33, 880, 1174.66];
  tones.forEach((f, idx) => {
    playTone(f, 0.46 + idx * 0.045, 0.48, 'triangle', 0.095 * boost);
  });
}

/** Quick non-impact-mode sound for incoming roll/move/damage messages */
export function playMessageRollSound(msg, actorInfo = {}) {
  if (!enabled || !msg) return;
  if (msg.type === 'damage') {
    playDamageHit();
    return;
  }
  const theme = resolveRollTheme(msg, actorInfo);
  const isMonster = actorInfo?.kind === 'monster' || theme.key === 'MONSTER';
  const p = msg.payload || {};
  const text = `${p.moveName || ''} ${p.label || ''} ${msg.text || ''}`;
  const isCombat = theme.isSharpCombat || /접근전|사격|피해|공격|암습|방어|hack|volley|damage|attack|backstab|defend/i.test(text);
  playDiceRollStart(isCombat, theme.key);
  const tier = p.d20Tag === 'nat20'
    ? 'critical'
    : p.d20Tag === 'nat1'
      ? 'miss'
      : p.dwOutcome?.tier === 'success'
        ? (Number(p.total) >= 12 ? 'critical' : 'success')
        : (p.dwOutcome?.tier || 'neutral');
  setTimeout(() => playOutcomeSound(tier, isCombat, isMonster, theme.key), 200);
}

/** Subtle sonar ripple sound for map ping */
export function playPingSound() {
  if (!enabled) return;
  playTone(880, 0, 0.14, 'sine', 0.10, 1174.66);
  playTone(1318.5, 0.08, 0.24, 'sine', 0.07, 1318.5);
}

/** Clean vast minimalist simulation-map horizon intro: soft airy sub-swell & breeze */
export function playCinemaIntroWhoosh(themeKey = 'DEFAULT') {
  if (!enabled) return;
  const tk = normKey(themeKey);
  playTone(65.41, 0.0, 1.05, 'sine', 0.14, 73.42);
  playTone(130.81, 0.05, 0.95, 'sine', 0.06, 146.83);
  playBladeSweep(0.0, 0.95, 0.065, 220, 1180, 320);
  playNoiseBurst(0.08, 0.85, 0.024, 520, 'bandpass', 1.2);
  if (tk === 'INT') {
    playTone(659.25, 0.10, 0.72, 'sine', 0.045, 987.77);
  } else if (tk === 'DEX') {
    playBladeSweep(0.08, 0.48, 0.065, 1100, 5600, 1400);
  } else if (tk === 'CON') {
    playTone(164.81, 0.08, 0.75, 'triangle', 0.06, 130.81);
  } else if (tk === 'CHA') {
    playTone(523.25, 0.10, 0.55, 'triangle', 0.045);
    playTone(783.99, 0.22, 0.65, 'triangle', 0.04);
  } else if (tk === 'MONSTER') {
    playTone(98.0, 0.04, 0.85, 'sawtooth', 0.045, 73.42);
  }
}

/** Dense resonant stone/slate die bounce impact */
export function playCinemaDieBounce(intensity = 1, themeKey = 'DEFAULT') {
  if (!enabled) return;
  const tk = normKey(themeKey);
  const g = Math.max(0.25, Math.min(1.05, Number(intensity) || 1));
  const stoneFreq = 380 + Math.random() * 140;
  playTone(95, 0, 0.095, 'sine', 0.16 * g, 42);
  playTone(stoneFreq, 0, 0.058, 'triangle', 0.17 * g, stoneFreq * 0.62);
  playTone(stoneFreq * 2.15, 0.002, 0.036, 'sine', 0.06 * g, stoneFreq * 1.45);
  playNoiseBurst(0, 0.020, 0.12 * g, 3200 + Math.random() * 1600, 'bandpass', 2.4);
  playNoiseBurst(0.002, 0.012, 0.10 * g, 6400, 'highpass', 1.4);
  if (tk === 'INT' || tk === 'WIS') {
    playTone(stoneFreq * 3.4, 0.005, 0.08, 'sine', 0.03 * g, stoneFreq * 3.0);
  }
}

/** Dramatic slow-motion tension riser with heartbeat double-thump */
export function playCinemaSlowMoSwell(themeKey = 'DEFAULT') {
  if (!enabled) return;
  const tk = normKey(themeKey);
  playTone(54, 0.0, 0.17, 'sine', 0.22, 36);
  playTone(72, 0.0, 0.08, 'triangle', 0.075, 42);
  playTone(54, 0.26, 0.22, 'sine', 0.20, 34);
  playTone(68, 0.26, 0.09, 'triangle', 0.07, 38);
  playTone(55, 0.08, 1.15, 'sine', 0.11, 92);
  playNoiseBurst(0.20, 0.92, 0.030, 340, 'bandpass', 1.5);
  const pairMap = {
    STR: [196, 392],
    DEX: [440, 880],
    CON: [146.83, 293.66],
    INT: [523.25, 1046.5],
    WIS: [396, 528],
    CHA: [523.25, 783.99],
    MONSTER: [110, 164.81],
    DEFAULT: [329.63, 493.88],
  };
  const [f0, f1] = pairMap[tk] || pairMap.DEFAULT;
  playTone(f0, 0.12, 1.05, 'sine', 0.06, f1);
}

/** Monumental first ground-impact shockwave: sub drop, crack, harmonic ring, air sweep */
export function playCinemaGroundShockwave(themeKey = 'DEFAULT') {
  if (!enabled) return;
  const tk = normKey(themeKey);
  playTone(62, 0.0, 0.65, 'sine', 0.25, 26);
  playTone(118, 0.0, 0.22, 'triangle', 0.14, 42);
  playNoiseBurst(0.0, 0.045, 0.18, 1600, 'bandpass', 1.8);
  playNoiseBurst(0.008, 0.030, 0.14, 4800, 'highpass', 1.2);
  const overtoneMap = {
    STR: 293.66,
    DEX: 523.25,
    CON: 246.94,
    INT: 659.25,
    WIS: 528.0,
    CHA: 587.33,
    MONSTER: 196.0,
    DEFAULT: 440.0,
  };
  const ov = overtoneMap[tk] || overtoneMap.DEFAULT;
  playTone(220, 0.01, 0.95, 'sine', 0.10, 214);
  playTone(330, 0.02, 0.88, 'triangle', 0.06, 322);
  playTone(ov, 0.03, 0.92, 'sine', 0.055, ov * 0.985);
  playBladeSweep(0.02, 0.68, 0.10, 1100, 320, 140);
}

/** STR Forge intro: deep furnace rumble + crackling ember pops */
export function playForgeIntroAmbience() {
  if (!enabled) return;
  playTone(52, 0.0, 1.35, 'sine', 0.16, 56);
  playTone(78, 0.02, 1.25, 'triangle', 0.075, 74);
  playNoiseBurst(0.0, 1.25, 0.085, 190, 'lowpass', 1.1);
  playNoiseBurst(0.12, 0.95, 0.045, 420, 'bandpass', 1.3);
  // Subtle ember crackles
  playNoiseBurst(0.24, 0.028, 0.06, 3800, 'highpass', 1.6);
  playNoiseBurst(0.49, 0.022, 0.05, 4600, 'highpass', 1.8);
  playNoiseBurst(0.76, 0.032, 0.065, 3400, 'bandpass', 2.2);
}

/** STR Forge hammer wind-up: heavy iron-in-air whoosh + faint haft creak */
export function playForgeHammerWindup(tier = 1, maxTier = 6) {
  if (!enabled) return;
  const norm = Math.max(0, Math.min(1, (tier - 1) / Math.max(1, maxTier - 1)));
  playBladeSweep(0.0, 0.34, 0.08 + norm * 0.03, 240 + norm * 120, 980 + norm * 420, 320);
  playNoiseBurst(0.02, 0.24, 0.045 + norm * 0.02, 520 + norm * 180, 'bandpass', 2.2);
}

/**
 * STR Forge anvil hammer strike:
 * - Upgrade: crisp metallic blacksmith anvil ring ("깡! 깡!") via inharmonic high partials + 0.65~1.0s clear metal decay, rising pitch per step.
 * - Stop/unchanged (n < 6): short, muted dull iron thud + brief steam hiss.
 */
export function playForgeHammerStrike(newVal = 2, maxVal = 6, isUpgrade = true) {
  if (!enabled) return;
  const stepIdx = Math.max(0, Math.min(7, Math.round(newVal) - 1));
  const tierNorm = Math.max(0, Math.min(1, (newVal - 1) / Math.max(1, maxVal - 1)));
  const isMax = newVal >= maxVal;

  if (isUpgrade) {
    // Heavy anvil body weight + razor steel-on-steel impact transient
    playTone(64, 0.0, 0.16, 'sine', 0.22, 34);
    playNoiseBurst(0.0, 0.014, 0.20, 3600 + tierNorm * 1400, 'bandpass', 2.4);
    playNoiseBurst(0.0, 0.010, 0.16, 7200, 'highpass', 1.5);

    // Crisp blacksmith anvil inharmonic metallic partials (0.65s -> 1.0s clear metal ring!)
    const f0 = 640 * Math.pow(1.095, stepIdx);
    const ringDur = 0.68 + tierNorm * 0.28 + (isMax ? 0.18 : 0);
    const partials = [
      [1.00, 0.16, ringDur],
      [2.13, 0.12, ringDur * 0.88],
      [3.47, 0.085, ringDur * 0.72],
      [4.89, 0.055, ringDur * 0.56],
      [6.24, 0.035, ringDur * 0.42],
    ];
    for (const [ratio, gain, dur] of partials) {
      const freq = f0 * ratio;
      playTone(freq, 0.001, dur, 'sine', Math.min(0.24, gain), freq * 0.996);
    }
    // Bright metallic overtone shimmer on impact
    playTone(f0 * 1.498, 0.003, ringDur * 0.65, 'triangle', 0.045 + tierNorm * 0.025, f0 * 1.494);

    if (isMax) {
      // Masterwork anvil resonance — fuller bright upper metallic shimmer
      playTone(f0 * 2.0, 0.02, 1.02, 'sine', 0.10, f0 * 1.995);
      playTone(f0 * 2.99, 0.03, 0.92, 'sine', 0.075, f0 * 2.98);
      playNoiseBurst(0.02, 0.14, 0.05, 5800, 'highpass', 1.6);
    }
  } else {
    // Unchanged stop lock: short, muted, dull heavy iron thud (no long bright ring!)
    playTone(76, 0.0, 0.22, 'sine', 0.23, 32);
    playTone(175, 0.0, 0.14, 'triangle', 0.15, 78);
    playTone(390, 0.002, 0.17, 'triangle', 0.085, 310);
    playTone(815, 0.002, 0.11, 'sine', 0.055, 740);
    playNoiseBurst(0.0, 0.024, 0.18, 1250, 'lowpass', 1.4);
    // Subtle quench steam hiss
    playNoiseBurst(0.07, 0.28, 0.075, 2200, 'bandpass', 1.5);
  }
}

/** WIS Arcane Clock intro: quiet astral void breath + delicate escapement gear click */
export function playWisClockIntro() {
  if (!enabled) return;
  playTone(146.83, 0.0, 0.85, 'sine', 0.08, 164.81);
  playNoiseBurst(0.0, 0.72, 0.025, 760, 'bandpass', 2.0);
  playNoiseBurst(0.18, 0.018, 0.08, 5200, 'highpass', 2.2);
  playTone(1174.66, 0.18, 0.22, 'sine', 0.05, 1174.66);
}

/** WIS Arcane Clock escalating magic-circle tick ("땅!"): refreshing escapement click + Lydian bell */
export function playWisClockTick(stepVal = 2, maxVal = 6) {
  if (!enabled) return;
  const lydian = [587.33, 659.25, 739.99, 880.0, 987.77, 1174.66];
  const idx = Math.max(0, Math.min(lydian.length - 1, Math.round(stepVal) - 1));
  const t = Math.max(0, Math.min(1, (stepVal - 1) / Math.max(1, maxVal - 1)));
  const bellF = lydian[idx];

  // Tight crisp mechanical escapement click
  playNoiseBurst(0.0, 0.016, 0.16, 5600, 'highpass', 1.8);
  playTone(bellF * 2.0, 0.0, 0.032, 'triangle', 0.08, bellF * 1.5);

  // Escalating sub-bass magic pulse ("땅!")
  playTone(72, 0.0, 0.26 + t * 0.16, 'sine', 0.09 + t * 0.15, 34);

  // Luminous crystalline astral bell
  playTone(bellF, 0.0, 0.56 + t * 0.28, 'sine', 0.14 + t * 0.07, bellF);
  playTone(bellF * 1.5, 0.03, 0.44 + t * 0.22, 'triangle', 0.055 + t * 0.045, bellF * 1.5);
  playTone(bellF * 2.0, 0.07, 0.48 + t * 0.22, 'sine', 0.045 + t * 0.05, bellF * 2.008);

  // Airy ascending magic sweep
  playBladeSweep(0.01, 0.34 + t * 0.20, 0.05 + t * 0.06, 900 + t * 800, 4600 + t * 2600, 1400);

  if (stepVal >= 4) {
    // Shimmering crystalline arpeggio burst for high-tier dopamine climb
    playTone(bellF * 1.25, 0.09, 0.42, 'sine', 0.065, bellF * 1.25);
    playTone(bellF * 1.875, 0.14, 0.48, 'sine', 0.06, bellF * 1.875);
  }
  if (stepVal >= maxVal) {
    // Full euphoric celestial chord + radiant shimmer tail
    playTone(587.33, 0.06, 1.15, 'sine', 0.11, 587.33);
    playTone(739.99, 0.10, 1.10, 'triangle', 0.08, 739.99);
    playTone(880.0, 0.14, 1.10, 'sine', 0.095, 880.0);
    playTone(1174.66, 0.18, 1.15, 'sine', 0.11, 1174.66);
    playTone(1760.0, 0.22, 1.05, 'sine', 0.075, 1760.0);
  }
}

/** WIS Arcane Clock fake-advance barrier recoil & lock ("탁!"): stop-clack + 3 spring clicks + seal tone */
export function playWisClockLockStall(lockedVal = 1, maxVal = 6) {
  if (!enabled) return;
  const lydian = [587.33, 659.25, 739.99, 880.0, 987.77, 1174.66];
  const idx = Math.max(0, Math.min(lydian.length - 1, Math.round(lockedVal) - 1));
  const lockF = lydian[idx];

  // Crisp metallic-crystal stop clack ("탁!")
  playTone(1420, 0.0, 0.065, 'triangle', 0.17, 680);
  playNoiseBurst(0.0, 0.022, 0.18, 4800, 'bandpass', 2.4);
  playTone(92, 0.0, 0.18, 'sine', 0.18, 44);

  // 3 rapid decaying spring-recoil micro-clicks
  playNoiseBurst(0.050, 0.014, 0.11, 5400, 'highpass', 2.0);
  playTone(1240, 0.050, 0.032, 'triangle', 0.09, 980);
  playNoiseBurst(0.105, 0.012, 0.08, 5100, 'highpass', 2.1);
  playTone(1080, 0.105, 0.028, 'triangle', 0.065, 920);
  playNoiseBurst(0.165, 0.010, 0.055, 4800, 'highpass', 2.2);
  playTone(980, 0.165, 0.025, 'sine', 0.045, 880);

  // Warm confirming harmonic seal tone at the locked pitch
  playTone(lockF * 0.5, 0.14, 0.85, 'sine', 0.12, lockF * 0.5);
  playTone(lockF, 0.18, 0.82, 'sine', 0.10 + (lockedVal >= maxVal ? 0.04 : 0), lockF);
  playTone(lockF * 1.5, 0.24, 0.72, 'triangle', 0.055, lockF * 1.5);
}

/** DEX Medieval Archery: wooden bow & taut bowstring creak ("끼이익—"), pitch/tension climbs per ring */
export function playDexBowDraw(stepVal = 2, maxVal = 6) {
  if (!enabled) return;
  const t = Math.max(0, Math.min(1, (stepVal - 1) / Math.max(1, maxVal - 1)));
  // Wooden stave flex & hemp string creak friction ("끼이익—")
  playNoiseBurst(0.0, 0.26, 0.075 + t * 0.055, 680 + t * 920, 'bandpass', 4.6);
  playNoiseBurst(0.05, 0.20, 0.055 + t * 0.045, 1350 + t * 1400, 'bandpass', 5.2);
  // Subtle taut bowstring harmonic tension hum
  const baseF = 165 + t * 135;
  playTone(baseF, 0.0, 0.28, 'sawtooth', 0.045 + t * 0.03, baseF * 1.26);
  playTone(baseF * 2.02, 0.03, 0.22, 'triangle', 0.035 + t * 0.025, baseF * 2.42);
  // Crisp nock/aim focus tick
  playNoiseBurst(0.20, 0.014, 0.07 + t * 0.04, 3400 + t * 1200, 'bandpass', 3.0);
}

/** DEX Medieval Archery: bowstring limit tremor ("틱!") + bowstring release ("핑—!") */
export function playDexArrowRelease(hasTremor = true) {
  if (!enabled) return;
  const relDelay = hasTremor ? 0.14 : 0.02;
  if (hasTremor) {
    // Limit strain tick ("틱!") before snapping loose
    playNoiseBurst(0.0, 0.018, 0.14, 2800, 'bandpass', 4.2);
    playTone(420, 0.0, 0.055, 'triangle', 0.09, 290);
    playNoiseBurst(0.055, 0.014, 0.08, 3200, 'bandpass', 3.8);
  }
  // Bowstring twang ("핑—!") + feathered arrow flight whoosh
  playTone(340, relDelay, 0.24, 'triangle', 0.15, 178);
  playTone(680, relDelay, 0.14, 'sine', 0.08, 410);
  playBladeSweep(relDelay + 0.01, 0.19, 0.13, 1400, 4800, 1200);
}

/** DEX Medieval Archery: arrow slamming into woven straw target ("퍽!") + wood shaft wobble */
export function playDexArrowThud(targetVal = 1, isMax = false) {
  if (!enabled) return;
  // Dense straw target impact thump ("퍽!")
  playTone(84, 0.0, 0.16, 'sine', isMax ? 0.24 : 0.19, 34);
  playTone(155, 0.0, 0.085, 'triangle', 0.13, 62);
  playNoiseBurst(0.0, 0.045, isMax ? 0.18 : 0.14, 760, 'bandpass', 1.6);
  playNoiseBurst(0.008, 0.032, 0.11, 2100, 'bandpass', 2.2);
  // Rapid wooden arrow tail vibration ("부르르")
  playTone(230, 0.035, 0.22, 'triangle', 0.065, 195);
  playNoiseBurst(0.05, 0.014, 0.055, 1800, 'bandpass', 3.0);
  playNoiseBurst(0.105, 0.012, 0.04, 1650, 'bandpass', 3.0);

  if (isMax) {
    // Bullseye dead-center wood crack + resonant medieval brass/harp confirmation
    playNoiseBurst(0.0, 0.025, 0.16, 3600, 'highpass', 1.8);
    playTone(392.0, 0.05, 0.78, 'triangle', 0.10, 392.0);
    playTone(587.33, 0.08, 0.82, 'sine', 0.10, 587.33);
    playTone(783.99, 0.12, 0.88, 'sine', 0.095, 783.99);
  }
}

/** Compatibility aliases for DEX exports */
export function playDexPierceStep(stepVal = 2, maxVal = 6) {
  playDexBowDraw(stepVal, maxVal);
}

export function playDexArrowDeflect(lockedVal = 1) {
  playDexArrowRelease(true);
  setTimeout(() => playDexArrowThud(lockedVal, false), 190);
}

/** CON Medieval Heartbeat & Iron Chain Break: heavy lub-dub ("두근—") + wrought-iron clank-snap ("철컥—") */
export function playConChainBreak(stepVal = 2, maxVal = 6) {
  if (!enabled) return;
  const t = Math.max(0, Math.min(1, (stepVal - 1) / Math.max(1, maxVal - 1)));

  // Heavy deep medieval heartbeat ("두근—")
  playTone(56 + t * 6, 0.0, 0.19, 'sine', 0.19 + t * 0.05, 28);
  playTone(52 + t * 5, 0.13, 0.28, 'sine', 0.20 + t * 0.04, 24);

  // Heavy wrought-iron chain tension clank & snap ("철컥— 쨍!")
  playNoiseBurst(0.11, 0.036, 0.16 + t * 0.05, 2100 + t * 900, 'bandpass', 2.4);
  playNoiseBurst(0.12, 0.022, 0.13 + t * 0.05, 4800, 'highpass', 1.8);
  const fIron = 780 + t * 340;
  playTone(fIron, 0.11, 0.34 + t * 0.14, 'triangle', 0.11, fIron * 0.94);
  playTone(fIron * 2.17, 0.112, 0.28 + t * 0.12, 'sine', 0.075, fIron * 2.12);
  playTone(fIron * 3.41, 0.115, 0.20, 'sine', 0.045, fIron * 3.35);
  // Falling iron chain link rattle
  playNoiseBurst(0.22, 0.024, 0.08, 3200, 'bandpass', 3.0);
  playNoiseBurst(0.27, 0.020, 0.06, 2800, 'bandpass', 3.0);

  if (stepVal >= maxVal) {
    // All 6 iron chains shattered — deep medieval bronze-iron gong resonance
    playTone(130.81, 0.14, 1.05, 'triangle', 0.14, 129.5);
    playTone(196.0, 0.16, 1.00, 'sine', 0.11, 195.0);
    playTone(261.63, 0.18, 1.05, 'triangle', 0.11, 261.0);
    playTone(523.25, 0.20, 0.92, 'sine', 0.08, 522.0);
  }
}

/** CON Stop tension: heavy heartbeat + taut iron chain groan/sparks that refuses to snap and settles heavily */
export function playConChainStrain(lockedVal = 1) {
  if (!enabled) return;
  playTone(54, 0.0, 0.20, 'sine', 0.21, 30);
  // Taut iron chain scrape + spark crackles
  playTone(155, 0.04, 0.30, 'sawtooth', 0.065, 225);
  playNoiseBurst(0.05, 0.18, 0.11, 2600, 'bandpass', 3.4);
  playNoiseBurst(0.12, 0.022, 0.09, 5400, 'highpass', 2.0);
  // Heavy dull iron clunk settle (chain holds!)
  playTone(72, 0.26, 0.30, 'sine', 0.20, 32);
  playTone(340, 0.26, 0.16, 'triangle', 0.085, 240);
  playNoiseBurst(0.26, 0.040, 0.13, 1200, 'bandpass', 1.8);
}

/** INT Cipher Ring Lock: crisp clockwork "찰칵!" + cumulative ascending cyan harmonic stack */
export function playIntRingLock(stepVal = 2, maxVal = 6) {
  if (!enabled) return;
  const chord = [523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98];
  const step = Math.max(1, Math.min(chord.length, Math.round(stepVal)));
  const t = Math.max(0, Math.min(1, (stepVal - 1) / Math.max(1, maxVal - 1)));

  // Crisp precision gear detent click ("찰칵!")
  playNoiseBurst(0.0, 0.015, 0.16, 5800, 'highpass', 2.4);
  playTone(2100 + t * 900, 0.0, 0.04, 'triangle', 0.11, 1400);
  playTone(125, 0.0, 0.10, 'sine', 0.11 + t * 0.07, 68);

  // Stack harmonic voices progressively up to current ring!
  const startIdx = Math.max(0, step - 3);
  for (let i = startIdx; i < step; i += 1) {
    const delay = (i - startIdx) * 0.032;
    const isTop = i === step - 1;
    playTone(chord[i], delay + 0.01, 0.52 + t * 0.28, isTop ? 'sine' : 'triangle', isTop ? (0.12 + t * 0.06) : 0.055, chord[i]);
  }
  playBladeSweep(0.01, 0.28, 0.045 + t * 0.04, 1400, 4800 + t * 2400, 2200);

  if (stepVal >= maxVal) {
    // Full 6-ring holographic astrolabe resonance
    playTone(523.25, 0.05, 1.05, 'sine', 0.09, 523.25);
    playTone(783.99, 0.09, 1.05, 'sine', 0.09, 783.99);
    playTone(1046.5, 0.13, 1.10, 'triangle', 0.09, 1046.5);
    playTone(1567.98, 0.17, 1.15, 'sine', 0.11, 1567.98);
  }
}

/** INT Stop tension: gear tooth jams ("덜컥!") and slightly reverses */
export function playIntRingJam(lockedVal = 1) {
  if (!enabled) return;
  playNoiseBurst(0.0, 0.025, 0.17, 2900, 'bandpass', 2.8);
  playTone(620, 0.0, 0.07, 'sawtooth', 0.10, 310);
  playTone(110, 0.0, 0.16, 'sine', 0.16, 56);
  // Reverse ratchet slip clicks
  playNoiseBurst(0.085, 0.018, 0.12, 4200, 'highpass', 2.2);
  playTone(480, 0.085, 0.06, 'triangle', 0.09, 340);
  playNoiseBurst(0.17, 0.015, 0.08, 3600, 'highpass', 2.0);
  const f = 392 + Math.min(6, lockedVal) * 36;
  playTone(f, 0.18, 0.50, 'sine', 0.075, f * 0.99);
}

/** CHA Stage Spotlight ON: heavy stage-breaker "텅!" + warm royal golden chord */
export function playChaSpotlightOn(stepVal = 2, maxVal = 6) {
  if (!enabled) return;
  const chord = [440.0, 554.37, 659.25, 880.0, 1108.73, 1318.51];
  const step = Math.max(1, Math.min(chord.length, Math.round(stepVal)));
  const t = Math.max(0, Math.min(1, (stepVal - 1) / Math.max(1, maxVal - 1)));

  // Heavy theatrical spotlight breaker thump ("텅!")
  playTone(76, 0.0, 0.22, 'sine', 0.18 + t * 0.06, 36);
  playNoiseBurst(0.0, 0.024, 0.15, 1900, 'bandpass', 1.8);
  playNoiseBurst(0.004, 0.018, 0.11, 4600, 'highpass', 1.4);

  // Rich royal gold harmonic swell
  const f = chord[step - 1];
  playTone(f, 0.01, 0.58 + t * 0.25, 'triangle', 0.12 + t * 0.06, f);
  playTone(f * 0.5, 0.02, 0.52 + t * 0.22, 'sine', 0.08 + t * 0.04, f * 0.5);
  playTone(f * 1.5, 0.05, 0.45 + t * 0.22, 'sine', 0.055 + t * 0.045, f * 1.5);

  if (stepVal >= maxVal) {
    // Grand royal gold fanfare shimmer!
    playTone(440.0, 0.04, 1.10, 'triangle', 0.10, 440.0);
    playTone(659.25, 0.08, 1.10, 'sine', 0.10, 659.25);
    playTone(880.0, 0.12, 1.15, 'triangle', 0.11, 880.0);
    playTone(1318.51, 0.16, 1.20, 'sine', 0.11, 1318.51);
    playBladeSweep(0.06, 0.55, 0.08, 1200, 6400, 2600);
  }
}

/** CHA Stop tension: next spotlight flashes then crackles ("지지직") and dies out */
export function playChaSpotlightFizzle(lockedVal = 1) {
  if (!enabled) return;
  // Brief power surge flash click
  playTone(960, 0.0, 0.055, 'sine', 0.11, 620);
  playNoiseBurst(0.0, 0.018, 0.13, 3800, 'highpass', 1.8);
  // Electrical filament sputter ("지지직")
  playNoiseBurst(0.07, 0.045, 0.12, 5400, 'bandpass', 3.0);
  playNoiseBurst(0.13, 0.038, 0.10, 6200, 'highpass', 2.4);
  playNoiseBurst(0.19, 0.055, 0.085, 4200, 'bandpass', 2.6);
  playTone(140, 0.08, 0.24, 'sawtooth', 0.06, 52);
  // Confirming warm stage glow chord at current locked tier
  const f = 329.63 + Math.min(6, lockedVal) * 40;
  playTone(f, 0.22, 0.52, 'sine', 0.07, f);
}

/** Split-screen 2d6 convergence merge burst into final total */
export function playCutsceneMergeBurst(outcomeTier = 'neutral', themeKey = 'DEFAULT') {
  if (!enabled) return;
  const tk = normKey(themeKey);
  playBladeSweep(0.0, 0.38, 0.11, 320, 3600, 920);
  playTone(68, 0.18, 0.36, 'sine', 0.22, 32);
  const root = outcomeTier === 'miss' ? 220 : (outcomeTier === 'success' || outcomeTier === 'critical' ? 523.25 : 392.0);
  playTone(root, 0.18, 0.65, 'triangle', 0.12, root);
  if (tk === 'WIS' || tk === 'INT') {
    playTone(root * 1.5, 0.20, 0.62, 'sine', 0.09, root * 1.5);
  }
}





