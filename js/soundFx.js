// Web Audio API synthesizer for TRPG VTT dice, outcome, critical cut-in, and damage sound effects.
// Works without external audio assets and automatically unlocks on first user gesture.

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
  osc.frequency.setValueAtTime(freq, now);
  if (freqEnd !== null) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
  }
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.014);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

function playNoiseBurst(startOffset, duration, gainPeak = 0.09, filterFreq = 1600) {
  const ctx = getCtx();
  if (!ctx) return;
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * duration));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.45));
  }
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = filterFreq;
  filter.Q.value = 1.6;
  const gain = ctx.createGain();
  const now = ctx.currentTime + startOffset;
  gain.gain.setValueAtTime(gainPeak, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  src.start(now);
}

/** Wooden dice rattle/roll start */
export function playDiceRollStart() {
  if (!enabled) return;
  for (let i = 0; i < 4; i += 1) {
    playNoiseBurst(i * 0.065, 0.045, 0.065, 1100 + i * 240);
    playTone(260 + i * 55, i * 0.065, 0.04, 'triangle', 0.05, 180);
  }
}

/** Punchy "빠밤!" stop hit for die #1 or #2 */
export function playDieStop(index = 0) {
  if (!enabled) return;
  const base = index === 0 ? 392 : 493.88; // G4 then B4
  playNoiseBurst(0, 0.06, 0.11, 2200);
  playTone(base, 0, 0.14, 'triangle', 0.16, base * 1.03);
  playTone(base * 2, 0.01, 0.11, 'sine', 0.08);
  playTone(110, 0, 0.11, 'sine', 0.14, 58);
}

/** Final outcome sting: 'critical' | 'success' | 'partial' | 'miss' | 'neutral' */
export function playOutcomeSound(tier = 'neutral') {
  if (!enabled) return;
  if (tier === 'critical') {
    // Dramatic fanfare chord + shimmer
    playNoiseBurst(0, 0.18, 0.14, 2800);
    playTone(130.81, 0, 0.38, 'sawtooth', 0.11, 98);
    playTone(523.25, 0.02, 0.22, 'triangle', 0.16);
    playTone(659.25, 0.10, 0.24, 'triangle', 0.16);
    playTone(783.99, 0.18, 0.28, 'triangle', 0.17);
    playTone(1046.5, 0.26, 0.55, 'triangle', 0.20);
    playTone(1318.5, 0.28, 0.48, 'sine', 0.11);
    return;
  }
  if (tier === 'success') {
    playTone(523.25, 0, 0.14, 'triangle', 0.14);
    playTone(659.25, 0.09, 0.16, 'triangle', 0.15);
    playTone(783.99, 0.18, 0.32, 'triangle', 0.16);
    return;
  }
  if (tier === 'partial') {
    playTone(440, 0, 0.14, 'triangle', 0.12);
    playTone(523.25, 0.11, 0.20, 'sine', 0.11);
    return;
  }
  if (tier === 'miss') {
    playTone(246.94, 0, 0.18, 'sawtooth', 0.10, 220);
    playTone(185.0, 0.15, 0.36, 'sawtooth', 0.11, 130);
    return;
  }
  // neutral roll chime
  playTone(587.33, 0, 0.12, 'sine', 0.10);
  playTone(783.99, 0.07, 0.16, 'sine', 0.09);
}

/** Combat damage impact thud */
export function playDamageHit() {
  if (!enabled) return;
  playNoiseBurst(0, 0.11, 0.14, 900);
  playTone(150, 0, 0.18, 'sawtooth', 0.14, 48);
}

/** Quick non-impact-mode sound for any incoming roll/move/damage message */
export function playMessageRollSound(msg) {
  if (!enabled || !msg) return;
  if (msg.type === 'damage') {
    playDamageHit();
    return;
  }
  const p = msg.payload || {};
  playDiceRollStart();
  const tier = p.d20Tag === 'nat20'
    ? 'critical'
    : p.d20Tag === 'nat1'
      ? 'miss'
      : p.dwOutcome?.tier === 'success'
        ? (Number(p.total) >= 12 ? 'critical' : 'success')
        : (p.dwOutcome?.tier || 'neutral');
  setTimeout(() => playOutcomeSound(tier), 210);
}
