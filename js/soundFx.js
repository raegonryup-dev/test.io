// Web Audio API synthesizer for TRPG VTT dice, sharp combat hits, Tekken-style critical slash,
// and League-of-Legends-inspired mechanical token ascend/rank-up effects.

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
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.008);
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
  gain.gain.setValueAtTime(gainPeak, now);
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
  gain.gain.setValueAtTime(gainPeak, now);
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

/** Sharp sword slash (blade air swipe + metallic shing + bite) */
export function playSwordSlash(isMonster = false, intensity = 1) {
  if (!enabled) return;
  const g = Math.min(1.3, Math.max(0.6, intensity));
  playBladeSweep(0, 0.20, 0.22 * g, isMonster ? 1100 : 1900, isMonster ? 6200 : 9400, 1600);
  playNoiseBurst(0.01, 0.055, 0.20 * g, 5200, 'highpass', 0.9);
  playSteelRing(0.015, isMonster ? 2250 : 3350, 0.30, 0.095 * g);
  playTone(isMonster ? 140 : 190, 0, 0.14, 'sine', 0.20 * g, 42);
}

/** Dice rattle / whoosh start */
export function playDiceRollStart(isCombat = false) {
  if (!enabled) return;
  if (isCombat) {
    // Quick unsheathe draw "스릉-"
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

/** Crisp stop hit for die #1 / #2 (combat mode = razor blade clash!) */
export function playDieStop(index = 0, isCombat = false) {
  if (!enabled) return;
  if (isCombat) {
    const ringBase = index === 0 ? 2900 : 3650;
    // Tight punch + steel clash
    playTone(index === 0 ? 170 : 195, 0, 0.11, 'sine', 0.22, 46);
    playBladeSweep(0, 0.11, 0.18, 2200, 8800, 3100);
    playNoiseBurst(0, 0.04, 0.22, 5800, 'highpass', 1.0);
    playSteelRing(0, ringBase, 0.24, 0.085);
    return;
  }
  const base = index === 0 ? 392 : 493.88; // G4 -> B4
  playNoiseBurst(0, 0.05, 0.10, 2200);
  playTone(base, 0, 0.14, 'triangle', 0.15, base * 1.02);
  playTone(base * 2, 0.01, 0.11, 'sine', 0.08);
  playTone(110, 0, 0.10, 'sine', 0.13, 58);
}

/** Tekken / anime fighter critical cut-in slash & boom (extra-sharp steel edge) */
export function playCriticalSlash(isMonster = false) {
  if (!enabled) return;
  // Ultra-sharp razor blade swipe + high-frequency metallic bite
  playSwordSlash(isMonster, 1.3);
  playBladeSweep(0.0, 0.16, 0.28, 3200, 12400, 2600);
  playNoiseBurst(0.01, 0.045, 0.26, 7600, 'highpass', 1.1);
  playBladeSweep(0.075, 0.22, 0.26, 2800, 11800, 2000);
  playSteelRing(0.01, isMonster ? 2800 : 4400, 0.42, 0.11);
  playSteelRing(0.08, isMonster ? 3200 : 5100, 0.56, 0.10);
  // Tight punchy sub drop
  playTone(isMonster ? 115 : 140, 0.015, 0.44, 'sine', 0.26, 34);
  playTone(isMonster ? 96 : 128, 0.02, 0.36, 'sawtooth', 0.10, 46);
}

/** Final outcome sting: 'critical' | 'success' | 'partial' | 'miss' | 'neutral' */
export function playOutcomeSound(tier = 'neutral', isCombat = false, isMonster = false) {
  if (!enabled) return;
  if (tier === 'critical') {
    playCriticalSlash(isMonster);
    return;
  }
  if (tier === 'success') {
    if (isCombat) {
      playSwordSlash(isMonster, 1.0);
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
    playNoiseBurst(0, 0.12, 0.11, 700, 'lowpass', 1.2);
    playTone(220, 0, 0.18, 'sawtooth', 0.11, 165);
    playTone(146.83, 0.13, 0.38, 'sawtooth', 0.12, 82);
    return;
  }
  if (isCombat) {
    playSwordSlash(isMonster, 0.85);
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

/** League-of-Legends-inspired rank-up / mechanical lock-in sound for map token aura */
export function playTokenAscendSound(isMonster = false) {
  if (!enabled) return;
  // Unfolding mechanical servo shimmer
  playTone(isMonster ? 220 : 293.66, 0, 0.34, 'sawtooth', 0.06, isMonster ? 440 : 587.33);
  playNoiseBurst(0.02, 0.24, 0.08, 3400, 'bandpass', 2.6);
  // Crisp emblem lock-in chime at wing crest (~0.48s)
  playTone(130, 0.46, 0.26, 'sine', 0.18, 48);
  playNoiseBurst(0.46, 0.08, 0.13, 4800, 'highpass', 1.4);
  const tones = isMonster ? [329.63, 440, 659.25] : [587.33, 880, 1174.66];
  tones.forEach((f, idx) => {
    playTone(f, 0.46 + idx * 0.045, 0.48, 'triangle', 0.10);
  });
}

/** Quick non-impact-mode sound for incoming roll/move/damage messages */
export function playMessageRollSound(msg) {
  if (!enabled || !msg) return;
  if (msg.type === 'damage') {
    playDamageHit();
    return;
  }
  const p = msg.payload || {};
  const text = `${p.moveName || ''} ${p.label || ''} ${msg.text || ''}`;
  const isCombat = /접근전|사격|피해|공격|암습|방어|hack|volley|damage|attack|backstab|defend/i.test(text);
  playDiceRollStart(isCombat);
  const tier = p.d20Tag === 'nat20'
    ? 'critical'
    : p.d20Tag === 'nat1'
      ? 'miss'
      : p.dwOutcome?.tier === 'success'
        ? (Number(p.total) >= 12 ? 'critical' : 'success')
        : (p.dwOutcome?.tier || 'neutral');
  setTimeout(() => playOutcomeSound(tier, isCombat, false), 200);
}

/** Subtle sonar ripple sound for map ping */
export function playPingSound() {
  if (!enabled) return;
  playTone(880, 0, 0.14, 'sine', 0.10, 1174.66);
  playTone(1318.5, 0.08, 0.24, 'sine', 0.07, 1318.5);
}
