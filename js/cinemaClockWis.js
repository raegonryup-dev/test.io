// Dedicated WIS Arcane Magic-Circle Clock Cutscene (HiDPI Canvas 2D)
// - Dual offscreen layers: dark dormant dial + radiant awakened magic circle
// - Exact angular sector clipping so ONLY the swept angle behind the needle lights up
// - 1..6 ticks strictly left-to-right across the upper semicircle (-PI .. 0)
// - Exact 1500ms tick cadence for d6 with escalating dopamine impacts + fake-advance barrier recoil ("탁!")
// - Pure geometry & timeline exports are Node-safe (no DOM access at module top-level)

import {
  playWisClockIntro,
  playWisClockTick,
  playWisClockLockStall,
  playOutcomeSound,
} from './soundFx.js?v=vtt21';
import { playStatCutscene2D } from './cinemaStatCutscenes.js?v=vtt21';

// ============================================================================
// PURE GEOMETRY & TIMELINE HELPERS (NODE-SAFE)
// ============================================================================
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function easeOutCubic(x) { return 1 - Math.pow(1 - clamp(x, 0, 1), 3); }
function easeOutBack(x) {
  const t = clamp(x, 0, 1);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

const START_ANGLE = -Math.PI * 0.5; // 12 o'clock top
const FULL_CIRCLE = Math.PI * 2;

function easeInOutCubic(x) {
  const t = clamp(x, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Distributes 1..sides evenly clockwise around the FULL 360-degree circle
 * with max face (e.g. 6) at 12 o'clock (-90°), and 1 at the first step clockwise (-30° for d6).
 * For d6: 6=-90° (top/start), 1=-30°, 2=30°, 3=90°, 4=150°, 5=210°.
 */
export function computeWisTickAngles(sides = 6) {
  const n = Math.max(2, Math.round(Number(sides) || 6));
  const out = [];
  for (let v = 1; v <= n; v += 1) {
    const angle = START_ANGLE + (v / n) * FULL_CIRCLE;
    out.push({ value: v, angle });
  }
  return out;
}

/**
 * Builds deterministic WIS magic-circle clock timeline.
 * Exact 1500ms step interval for sides <= 6 (e.g. d6 / 2d6).
 * Needle starts at the max-face (6) top position (0) and advances 0->1->2->...->targetVal,
 * followed by a mandatory stall beat (+1500ms after reaching targetVal).
 */
export function buildWisClockTimeline(diceList = [], sides = 6) {
  const safeList = diceList.length > 0 ? diceList : [{ value: 1, kept: true }];
  const maxFace = Math.max(2, Math.round(Number(sides) || 6));
  const stepIntervalMs = maxFace <= 6
    ? 1500
    : Math.round(Math.max(320, Math.min(1500, 9000 / Math.max(6, maxFace))));
  const introMs = 850;
  const postStallHoldMs = 680;
  const resetSweepMs = 750; // Smooth camera pan to adjacent magic circle

  let cursor = introMs;
  const dicePlans = [];

  for (let i = 0; i < safeList.length; i += 1) {
    const rawVal = Math.round(Number(safeList[i]?.value) || 1);
    const targetVal = clamp(rawVal, 1, Math.max(maxFace, rawVal));
    const dieStartMs = cursor;
    const holdAtStartMs = i === 0 ? 850 : 650;
    const beats = [];

    let beatTime = cursor + holdAtStartMs;
    for (let stepVal = 1; stepVal <= targetVal; stepVal += 1) {
      beats.push({
        type: 'advance',
        timeMs: beatTime,
        fromVal: stepVal - 1,
        toVal: stepVal,
      });
      beatTime += stepIntervalMs;
    }

    // Mandatory fake-advance barrier recoil & lock (or continuous overdrive spin on max face)
    beats.push({
      type: 'stall',
      timeMs: beatTime,
      fromVal: targetVal,
      toVal: targetVal,
    });

    const dieEndMs = beatTime + (targetVal >= maxFace ? 900 : 620) + postStallHoldMs;
    dicePlans.push({
      idx: i,
      targetVal,
      kept: safeList[i]?.kept !== false,
      sides: maxFace,
      stepIntervalMs,
      startMs: dieStartMs,
      stallMs: beatTime,
      endMs: dieEndMs,
      beats,
    });

    cursor = dieEndMs + (i < safeList.length - 1 ? resetSweepMs : 0);
  }

  return {
    introMs,
    stepIntervalMs,
    resetSweepMs,
    postStallHoldMs,
    dicePlans,
    finaleStartMs: cursor,
  };
}

/**
 * Pure sampler returning exact needle angle, lit sector angle, active tier,
 * screen-shake amplitude, and stall recoil state for any timestamp relative to die start.
 */
export function sampleWisNeedleState(diePlan, globalMs) {
  const maxFace = Math.max(2, diePlan.sides || 6);
  const valToAngle = (v) => START_ANGLE + (clamp(v, 0, maxFace) / maxFace) * FULL_CIRCLE;
  const targetAngle = valToAngle(diePlan.targetVal);

  if (globalMs < diePlan.startMs) {
    return {
      angle: START_ANGLE,
      litAngle: START_ANGLE + 0.03,
      activeStepVal: 0,
      tierNorm: 0,
      phase: 'waiting',
      shakeAmp: 0,
      isStallHit: false,
      stallBurst: 0,
      isMaxOverdrive: false,
      overdriveGlow: 0,
    };
  }

  let currentVal = 0;
  let angle = START_ANGLE;
  let litAngle = START_ANGLE + 0.035;
  let phase = 'hold_start';
  let shakeAmp = 0;
  let isStallHit = false;
  let stallBurst = 0;
  let isMaxOverdrive = false;
  let overdriveGlow = 0;

  for (const b of diePlan.beats) {
    const dt = globalMs - b.timeMs;
    if (dt < 0) break;

    if (b.type === 'advance') {
      currentVal = b.toVal;
      const fromA = valToAngle(b.fromVal);
      const toA = valToAngle(b.toVal);
      const tier = clamp(b.toVal / Math.max(1, maxFace), 0, 1);
      if (dt < 210) {
        const u = dt / 210;
        const eased = easeOutBack(u);
        angle = fromA + (toA - fromA) * eased;
        litAngle = Math.max(START_ANGLE + 0.035, Math.min(toA + 0.03, angle));
        phase = 'advancing';
      } else {
        angle = toA;
        litAngle = toA;
        phase = 'stepped';
      }
      if (dt < 420) {
        const maxShake = 3 + tier * 18;
        shakeAmp = maxShake * Math.exp(-dt / 120);
      }
    } else if (b.type === 'stall') {
      currentVal = b.toVal;
      if (b.toVal >= maxFace) {
        // MAX (6) OVERDRIVE: keep spinning fast continuously & illuminate 100% with electric blue glow!
        isStallHit = true;
        isMaxOverdrive = true;
        litAngle = START_ANGLE + FULL_CIRCLE;
        // Continuous high-speed clockwise spin (~4.2 rev/s, never stops!)
        angle = targetAngle + (dt / 1000) * FULL_CIRCLE * 4.2;
        if (dt < 900) {
          const u = dt / 900;
          phase = 'overdrive';
          overdriveGlow = 0.70 + 0.30 * Math.sin(u * Math.PI);
          shakeAmp = 14.0 * (1 - u * 0.55);
          stallBurst = 1 - u * 0.4;
        } else {
          phase = 'locked';
          overdriveGlow = 0.85 + 0.15 * Math.sin((dt / 1000) * 6.0);
          shakeAmp = 0;
          stallBurst = 0;
        }
      } else {
        phase = 'stall';
        const lurchRad = 0.165; // ~9.5 deg fake advance lurch forward!
        if (dt < 75) {
          // Lunge forward as if moving to next tick
          const u = easeOutCubic(dt / 75);
          angle = targetAngle + lurchRad * u;
          litAngle = Math.min(START_ANGLE + FULL_CIRCLE, Math.max(targetAngle, angle));
          shakeAmp = 2.0 * u;
        } else if (dt < 620) {
          // Hit arcane barrier "탁!" -> snap back with rapid damped spring vibration
          isStallHit = true;
          const u = (dt - 75) / 545;
          const recoil = Math.exp(-u * 6.2) * Math.cos(u * 66.0) * 0.095;
          const bounceBack = Math.exp(-u * 9.0) * 0.055;
          angle = targetAngle + recoil + bounceBack;
          litAngle = targetAngle;
          stallBurst = Math.max(0, 1 - (dt - 75) / 420);
          shakeAmp = 8.5 * Math.exp(-(dt - 75) / 130);
        } else {
          isStallHit = true;
          angle = targetAngle;
          litAngle = targetAngle;
          phase = 'locked';
        }
      }
    }
  }

  return {
    angle,
    litAngle: clamp(litAngle, START_ANGLE + 0.035, START_ANGLE + FULL_CIRCLE),
    activeStepVal: currentVal,
    tierNorm: clamp((currentVal - 1) / Math.max(1, maxFace - 1), 0, 1),
    phase,
    shakeAmp,
    isStallHit,
    stallBurst,
    isMaxOverdrive,
    overdriveGlow,
  };
}

// ============================================================================
// DUAL-LAYER MAGIC-CIRCLE CLOCK CANVAS BUILDERS (BROWSER DOM)
// ============================================================================
function drawSacredClockLayer(ctx, cx, cy, R, ticks, isLit) {
  ctx.save();
  ctx.translate(cx, cy);

  if (isLit) {
    // Awakened radiant violet-cyan-gold astral magic-circle backdrop
    const aura = ctx.createRadialGradient(0, 0, R * 0.05, 0, 0, R * 1.16);
    aura.addColorStop(0, 'rgba(192, 132, 252, 0.36)');
    aura.addColorStop(0.45, 'rgba(56, 189, 248, 0.24)');
    aura.addColorStop(0.78, 'rgba(139, 92, 246, 0.16)');
    aura.addColorStop(1, 'rgba(20, 10, 42, 0.0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, R * 1.16, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Dark dormant obsidian slate clock body
    const face = ctx.createRadialGradient(0, 0, R * 0.06, 0, 0, R * 1.04);
    face.addColorStop(0, '#0f101a');
    face.addColorStop(0.72, '#090a12');
    face.addColorStop(1, '#04050a');
    ctx.fillStyle = face;
    ctx.beginPath();
    ctx.arc(0, 0, R * 1.04, 0, Math.PI * 2);
    ctx.fill();
  }

  const lineMain = isLit ? '#e9d5ff' : 'rgba(92, 98, 128, 0.32)';
  const lineSub = isLit ? '#38bdf8' : 'rgba(66, 72, 102, 0.24)';
  const lineGold = isLit ? '#fde68a' : 'rgba(110, 96, 72, 0.22)';

  if (isLit) {
    ctx.shadowColor = 'rgba(192, 132, 252, 0.85)';
    ctx.shadowBlur = R * 0.04;
  }

  // Concentric astrolabe rings
  const rings = [
    [1.00, 3.2, lineGold, []],
    [0.955, 1.8, lineMain, []],
    [0.835, 2.2, lineSub, [R * 0.032, R * 0.018]],
    [0.745, 2.5, lineMain, []],
    [0.54, 1.6, lineSub, []],
    [0.34, 2.0, lineGold, []],
  ];
  for (const [radMult, lw, color, dash] of rings) {
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.arc(0, 0, R * radMult, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Fine minute/arcane graduation ticks along outer ring (72 ticks)
  for (let i = 0; i < 72; i += 1) {
    const a = (i / 72) * Math.PI * 2;
    const major = i % 6 === 0;
    const rIn = R * (major ? 0.90 : 0.928);
    const rOut = R * 0.955;
    ctx.strokeStyle = major ? lineGold : lineSub;
    ctx.lineWidth = major ? 2.4 : 1.1;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * rIn, Math.sin(a) * rIn);
    ctx.lineTo(Math.cos(a) * rOut, Math.sin(a) * rOut);
    ctx.stroke();
  }

  // Sacred 12-point star + interlocking hexagram geometry
  ctx.strokeStyle = isLit ? 'rgba(125, 211, 252, 0.72)' : 'rgba(66, 74, 108, 0.18)';
  ctx.lineWidth = isLit ? 2.0 : 1.1;
  for (let poly = 0; poly < 2; poly += 1) {
    ctx.beginPath();
    for (let k = 0; k <= 3; k += 1) {
      const a = -Math.PI / 2 + poly * (Math.PI / 3) + (k * Math.PI * 2) / 3;
      const px = Math.cos(a) * R * 0.73;
      const py = Math.sin(a) * R * 0.73;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  ctx.strokeStyle = isLit ? 'rgba(216, 180, 254, 0.58)' : 'rgba(66, 74, 108, 0.15)';
  ctx.lineWidth = isLit ? 1.5 : 0.9;
  ctx.beginPath();
  for (let k = 0; k <= 12; k += 1) {
    const a = -Math.PI / 2 + (k * 5 * Math.PI * 2) / 12;
    const px = Math.cos(a) * R * 0.54;
    const py = Math.sin(a) * R * 0.54;
    if (k === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();

  // Ornate rune glyphs around ring 0.89
  const glyphs = ['ᚠ', 'ᚢ', 'ᚦ', 'ᚨ', 'ᚱ', 'ᚲ', 'ᚷ', 'ᚹ', 'ᚺ', 'ᚾ', 'ᛁ', 'ᛃ', 'ᛇ', 'ᛈ', 'ᛉ', 'ᛊ', 'ᛏ', 'ᛒ'];
  ctx.font = `700 ${Math.round(R * 0.048)}px Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = isLit ? 'rgba(253, 230, 138, 0.82)' : 'rgba(84, 88, 120, 0.28)';
  for (let g = 0; g < glyphs.length; g += 1) {
    const a = (g / glyphs.length) * Math.PI * 2;
    ctx.save();
    ctx.translate(Math.cos(a) * R * 0.89, Math.sin(a) * R * 0.89);
    ctx.rotate(a + Math.PI / 2);
    ctx.fillText(glyphs[g], 0, 0);
    ctx.restore();
  }

  // Radiant ley-line spokes to each numbered tick
  for (const tk of ticks) {
    const ca = Math.cos(tk.angle), sa = Math.sin(tk.angle);
    ctx.strokeStyle = isLit ? 'rgba(253, 230, 138, 0.78)' : 'rgba(88, 92, 126, 0.24)';
    ctx.lineWidth = isLit ? 2.4 : 1.3;
    ctx.beginPath();
    ctx.moveTo(ca * R * 0.16, sa * R * 0.16);
    ctx.lineTo(ca * R * 0.745, sa * R * 0.745);
    ctx.stroke();

    // Tick gem medallion on rim
    const gx = ca * R * 0.745;
    const gy = sa * R * 0.745;
    ctx.fillStyle = isLit ? '#fde68a' : '#1b1d2e';
    ctx.strokeStyle = isLit ? '#e9d5ff' : 'rgba(98, 102, 138, 0.42)';
    ctx.lineWidth = isLit ? 2.5 : 1.5;
    ctx.beginPath();
    ctx.arc(gx, gy, R * (isLit ? 0.026 : 0.020), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Lower semicircle decorative moon-phase crescent accents
  ctx.strokeStyle = isLit ? 'rgba(192, 132, 252, 0.45)' : 'rgba(72, 78, 108, 0.20)';
  ctx.lineWidth = 1.6;
  for (let m = 1; m <= 3; m += 1) {
    const ma = (m / 4) * Math.PI;
    ctx.beginPath();
    ctx.arc(Math.cos(ma) * R * 0.64, Math.sin(ma) * R * 0.64, R * 0.042, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Center pivot medallion
  ctx.fillStyle = isLit ? '#c084fc' : '#141522';
  ctx.strokeStyle = lineGold;
  ctx.lineWidth = 3.0;
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.092, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.shadowBlur = 0;

  // Draw crisp serif numerals 1..N strictly LEFT-TO-RIGHT outside the bezel so the needle never obscures them
  const numSize = Math.round(R * (ticks.length <= 6 ? 0.165 : 0.088));
  ctx.font = `900 ${numSize}px Georgia, "Times New Roman", "Noto Serif KR", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const tk of ticks) {
    const nx = Math.cos(tk.angle) * R * 1.115;
    const ny = Math.sin(tk.angle) * R * 1.115;
    if (isLit) {
      ctx.shadowColor = 'rgba(253, 230, 138, 0.95)';
      ctx.shadowBlur = R * 0.075;
      ctx.fillStyle = '#fffdf5';
      ctx.strokeStyle = '#c084fc';
      ctx.lineWidth = 3;
      ctx.strokeText(String(tk.value), nx, ny);
      ctx.fillText(String(tk.value), nx, ny);
      ctx.shadowBlur = 0;
    } else {
      ctx.fillStyle = 'rgba(148, 156, 194, 0.68)';
      ctx.strokeStyle = 'rgba(6, 8, 16, 0.92)';
      ctx.lineWidth = 2.5;
      ctx.strokeText(String(tk.value), nx, ny);
      ctx.fillText(String(tk.value), nx, ny);
    }
  }

  ctx.restore();
}

function buildClockOffscreenCanvases(dialPx, ticks) {
  const dark = document.createElement('canvas');
  dark.width = dialPx; dark.height = dialPx;
  const dCtx = dark.getContext('2d');
  const cx = dialPx * 0.5;
  const cy = dialPx * 0.55;
  const R = dialPx * 0.375;
  drawSacredClockLayer(dCtx, cx, cy, R, ticks, false);

  const lit = document.createElement('canvas');
  lit.width = dialPx; lit.height = dialPx;
  const lCtx = lit.getContext('2d');
  drawSacredClockLayer(lCtx, cx, cy, R, ticks, true);

  return { dark, lit, cx, cy, R };
}

function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function buildCritEmblemHtml(style) {
  if (style === 'ripple') return '<div class="crit-theme-emblem is-ripple"></div>';
  return '';
}

// ============================================================================
// DEDICATED WIS ARCANE MAGIC-CIRCLE CLOCK CUTSCENE ORCHESTRATOR
// ============================================================================
export function playArcaneClockWisCutscene(opts = {}) {
  if (!opts.legacy) {
    return playStatCutscene2D({ ...opts, statKey: 'WIS' });
  }
  const {
    msg,
    actorInfo = {},
    parsed = { dice: [], modText: '' },
    diceList = [],
    sides = 6,
    theme,
    isCrit = false,
    isCombat = false,
    isMonster = false,
    outcomeTier = 'neutral',
    outcomeLabel = '',
    title = '',
    badgeText = 'WIS · 지혜',
    onFireToken,
    onDone,
  } = opts;

  const p = msg?.payload || {};
  const actorName = actorInfo.name || msg?.senderName || '모험가';
  const actorImage = actorInfo.imageUrl || '';
  const initials = String(actorName).trim().slice(0, 2).toUpperCase() || '?';
  const maxFace = Math.max(2, Number(sides) || 6);
  const ticks = computeWisTickAngles(maxFace);
  const timeline = buildWisClockTimeline(diceList, maxFace);
  const { dicePlans, finaleStartMs } = timeline;
  const N = dicePlans.length;

  const overlay = document.createElement('div');
  overlay.className = [
    'impact-overlay',
    'is-cinema-3d',
    'is-cinema-clock',
    `tier-${outcomeTier}`,
    theme?.cssClass || 'theme-wis',
    isCombat ? 'is-combat' : 'is-noncombat',
    isMonster ? 'is-monster' : '',
  ].filter(Boolean).join(' ');
  overlay.setAttribute('role', 'status');
  overlay.setAttribute('aria-live', 'polite');

  overlay.innerHTML = `
    <canvas class="cinema-clock-canvas" id="cinemaClockCanvas"></canvas>
    <div class="cinema-vignette"></div>
    <div class="cinema-clock-flash" id="cinemaClockFlash"></div>
    <div class="cinema-clock-badge" id="cinemaClockBadge"></div>
    <div class="cinema-letterbox top"></div>
    <div class="cinema-hud-top">
      <span class="impact-actor-badge">${esc(badgeText)}</span>
      <span class="impact-actor-name">${esc(actorName)}</span>
      <span class="impact-move-title">${esc(title)}</span>
      <span class="cinema-die-counter" id="cinemaDieCounter">CHRONO</span>
    </div>
    <div class="cinema-hud-bottom">
      <div class="cinema-tally-bar" id="cinemaTallyBar"></div>
      <div class="impact-result-box cinema-result-box" id="cinemaResultBox">
        <div class="impact-total-num">${esc(p.total ?? '')}</div>
        <div class="impact-outcome-banner">${esc(outcomeLabel)}</div>
      </div>
    </div>
    <div class="cinema-letterbox bottom">
      <span class="cinema-skip-hint">클릭하여 건너뛰기</span>
    </div>
    ${isCrit ? `
      <div class="crit-cutin" id="critCutinLayer">
        <div class="crit-speedlines"></div>
        ${buildCritEmblemHtml(theme?.effectStyle)}
        <div class="crit-flash"></div>
        <div class="crit-slash-band">
          <div class="crit-diagonal-edge top"></div>
          <div class="crit-diagonal-edge bottom"></div>
          <div class="crit-portrait-wrap">
            ${actorImage
              ? `<img src="${esc(actorImage)}" alt="${esc(actorName)}" referrerpolicy="no-referrer" />`
              : `<div class="crit-portrait-fallback">${esc(initials)}</div>`}
          </div>
          <div class="crit-text-wrap">
            <div class="crit-kicker">${esc(theme?.critKicker || 'INSIGHT CRITICAL')}</div>
            <div class="crit-headline">${esc(theme?.critHeadline || '만물통찰!!')}</div>
            <div class="crit-sub">${esc(actorName)} · ${esc(title)} · ${esc(p.total ?? '')}</div>
          </div>
        </div>
      </div>
    ` : ''}
  `;

  document.body.appendChild(overlay);
  const canvas = overlay.querySelector('#cinemaClockCanvas');
  const ctx2d = canvas.getContext('2d');
  const counterEl = overlay.querySelector('#cinemaDieCounter');
  const tallyBar = overlay.querySelector('#cinemaTallyBar');
  const flashEl = overlay.querySelector('#cinemaClockFlash');
  const badgeEl = overlay.querySelector('#cinemaClockBadge');

  let viewW = 1, viewH = 1, dpr = 1;
  let dialObj = null;

  const resizeCanvas = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    viewW = Math.max(1, window.innerWidth);
    viewH = Math.max(1, window.innerHeight);
    canvas.width = Math.round(viewW * dpr);
    canvas.height = Math.round(viewH * dpr);
    const dialPx = Math.min(1200, Math.round(Math.min(viewW, viewH) * dpr * 0.88));
    dialObj = buildClockOffscreenCanvases(Math.max(320, dialPx), ticks);
  };
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  // Ambient astral stars & active magic particles / shockwave rings
  const stars = Array.from({ length: 85 }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: 0.7 + Math.random() * 1.9,
    phase: Math.random() * Math.PI * 2,
    spd: 0.8 + Math.random() * 2.2,
  }));
  const particles = [];
  const shockRings = [];
  const lockedMarks = [];

  const spawnMagicBurst = (x, y, tierNorm, count, isBarrier = false) => {
    const hueChoices = isBarrier ? ['#7dd3fc', '#f0f9ff', '#c084fc'] : ['#c084fc', '#38bdf8', '#fde68a', '#f5d0fe'];
    for (let i = 0; i < count; i += 1) {
      const ang = isBarrier ? (Math.random() - 0.5) * Math.PI : Math.random() * Math.PI * 2;
      const spd = (1.6 + Math.random() * (4.2 + tierNorm * 4.8));
      particles.push({
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        age: 0,
        life: 0.5 + Math.random() * (0.45 + tierNorm * 0.45),
        r: 2.0 + Math.random() * (2.8 + tierNorm * 2.8),
        col: hueChoices[i % hueChoices.length],
      });
    }
  };

  let badgeTimer = null;
  const showClockBadge = (text, cls = '') => {
    if (!badgeEl) return;
    if (badgeTimer) clearTimeout(badgeTimer);
    badgeEl.className = `cinema-clock-badge ${cls}`;
    badgeEl.textContent = text;
    void badgeEl.offsetWidth;
    badgeEl.classList.add('show');
    badgeTimer = setTimeout(() => badgeEl.classList.remove('show'), 700);
  };

  const triggerClockFlash = (alphaBoost = 1.0) => {
    if (!flashEl) return;
    flashEl.style.setProperty('--clk-alpha', String(clamp(0.28 + alphaBoost * 0.34, 0.25, 0.65)));
    flashEl.classList.remove('active');
    void flashEl.offsetWidth;
    flashEl.classList.add('active');
  };

  const addTallyChip = (plan) => {
    if (!tallyBar) return;
    if (tallyBar.children.length > 0) {
      const op = document.createElement('span');
      op.className = 'cinema-tally-op';
      op.textContent = '+';
      tallyBar.appendChild(op);
    }
    const chip = document.createElement('span');
    chip.className = `cinema-tally-chip${plan.kept ? '' : ' dropped'}`;
    chip.textContent = String(plan.targetVal);
    tallyBar.appendChild(chip);
  };

  const beatFired = dicePlans.map((pl) => pl.beats.map(() => ({ hit: false, stallTriggered: false })));
  const dieLocked = dicePlans.map(() => false);
  let finaleFired = false;
  let finished = false;
  let rafId = null;
  let lastNow = performance.now();
  const startMs = lastNow;
  const timers = [];

  playWisClockIntro();
  requestAnimationFrame(() => overlay.classList.add('entered'));

  const cleanup = () => {
    if (finished) return;
    finished = true;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (badgeTimer) clearTimeout(badgeTimer);
    for (const t of timers) clearTimeout(t);
    window.removeEventListener('resize', resizeCanvas);
    overlay.remove();
    onFireToken?.();
    onDone?.();
  };
  overlay.addEventListener('click', cleanup);

  const renderFrame = (nowMs) => {
    if (finished) return;
    const dtSec = Math.min(0.05, Math.max(0.001, (nowMs - lastNow) / 1000));
    lastNow = nowMs;
    const elapsed = nowMs - startMs;
    const sec = elapsed / 1000;

    const inIntro = elapsed < timeline.introMs;
    const inFinale = elapsed >= finaleStartMs;

    let activeIdx = 0;
    for (let i = 0; i < N; i += 1) {
      if (elapsed >= dicePlans[i].startMs) activeIdx = i;
    }
    if (counterEl) {
      counterEl.textContent = inIntro ? 'CHRONO' : (inFinale ? 'AWAKENED' : `DIE ${activeIdx + 1} / ${N}`);
    }

    const plan = dicePlans[activeIdx];
    const dialScale = 1 / dpr;
    const screenCx = viewW * 0.5;
    const screenCy = viewH * 0.52;
    const screenR = dialObj ? dialObj.R * dialScale : Math.min(viewW, viewH) * 0.36;
    const clockSpacing = screenR * 2.58;

    // Camera target in world space (origin = clock 0 center)
    let camX = 0;
    let camZoom = 1.0;
    if (inFinale) {
      const finAge = clamp((elapsed - finaleStartMs) / 650, 0, 1);
      const easeF = easeInOutCubic(finAge);
      const centerAllX = ((N - 1) * clockSpacing) * 0.5;
      const totalSpanW = (N - 1) * clockSpacing + screenR * 2.55;
      const fitZoom = Math.min(1.0, (viewW * 0.90) / Math.max(1, totalSpanW));
      const fromX = (N - 1) * clockSpacing;
      camX = fromX + (centerAllX - fromX) * easeF;
      camZoom = 1.0 + (fitZoom - 1.0) * easeF;
    } else if (!inIntro) {
      const curEnd = plan.endMs;
      if (activeIdx < N - 1 && elapsed > curEnd) {
        // Smooth cinematic camera pan from clock i to clock i+1
        const nextPlan = dicePlans[activeIdx + 1];
        const u = clamp((elapsed - curEnd) / Math.max(1, nextPlan.startMs - curEnd), 0, 1);
        camX = (activeIdx + easeInOutCubic(u)) * clockSpacing;
        camZoom = 1.0 - 0.14 * Math.sin(u * Math.PI);
      } else {
        camX = activeIdx * clockSpacing;
        camZoom = 1.0;
      }
    }

    // Sample needle states for all N magic circles
    const allStates = dicePlans.map((pl, idx) => {
      if (inIntro || elapsed < pl.startMs) {
        return {
          angle: START_ANGLE,
          litAngle: START_ANGLE + 0.035,
          activeStepVal: 1,
          tierNorm: 0,
          phase: 'waiting',
          shakeAmp: 0,
          isStallHit: false,
          stallBurst: 0,
        };
      }
      if (inFinale || elapsed >= pl.endMs) {
        const isMaxRoll = pl.targetVal >= maxFace;
        const s = sampleWisNeedleState(pl, isMaxRoll ? elapsed : pl.endMs);
        return { ...s, shakeAmp: 0, stallBurst: 0 };
      }
      return sampleWisNeedleState(pl, elapsed);
    });

    const activeState = allStates[activeIdx];
    const activeWorldX = activeIdx * clockSpacing;

    if (!inIntro && !inFinale) {
      // Fire escalating beat audio + shockwaves + particles on the active clock
      for (let bi = 0; bi < plan.beats.length; bi += 1) {
        const b = plan.beats[bi];
        const bf = beatFired[activeIdx][bi];
        if (elapsed >= b.timeMs && b.type === 'advance' && !bf.hit) {
          bf.hit = true;
          const tNorm = clamp((b.toVal - 1) / Math.max(1, maxFace - 1), 0, 1);
          const tk = ticks[clamp(b.toVal - 1, 0, ticks.length - 1)];
          const tx = activeWorldX + Math.cos(tk.angle) * screenR * 0.745;
          const ty = Math.sin(tk.angle) * screenR * 0.745;
          playWisClockTick(b.toVal, maxFace);
          triggerClockFlash(0.25 + tNorm * 0.75);
          const ringCnt = 1 + Math.round(tNorm * 3.5);
          for (let r = 0; r < ringCnt; r += 1) {
            shockRings.push({
              x: activeWorldX, y: 0,
              rStart: screenR * (0.20 + r * 0.06),
              rEnd: screenR * (1.25 + tNorm * 0.45 + r * 0.14),
              age: -r * 0.055,
              life: 0.65 + tNorm * 0.25,
              col: r % 2 === 0 ? '#c084fc' : (r % 3 === 0 ? '#fde68a' : '#38bdf8'),
              lw: 2.5 + tNorm * 3.0,
            });
          }
          const ptCnt = [18, 30, 46, 64, 90][clamp(Math.round(tNorm * 4), 0, 4)];
          spawnMagicBurst(tx, ty, tNorm, Math.round(ptCnt * 0.65));
          spawnMagicBurst(activeWorldX, 0, tNorm, Math.round(ptCnt * 0.35));
          showClockBadge(b.toVal >= maxFace ? `✦ ${b.toVal} · 각성!` : `✦ ${b.toVal}`, b.toVal >= maxFace ? 'is-max' : '');
        }
        if (b.type === 'stall' && elapsed >= b.timeMs + 75 && !bf.stallTriggered) {
          bf.stallTriggered = true;
          const tk = ticks[clamp(b.toVal - 1, 0, ticks.length - 1)];
          const barAngle = tk.angle + 0.095;
          const bx = activeWorldX + Math.cos(barAngle) * screenR * 0.745;
          const by = Math.sin(barAngle) * screenR * 0.745;
          playWisClockLockStall(b.toVal, maxFace);
          spawnMagicBurst(bx, by, 0.55, 28, true);
          shockRings.push({
            x: bx, y: by, rStart: 6, rEnd: screenR * 0.28,
            age: 0, life: 0.42, col: '#7dd3fc', lw: 3.0,
          });
          showClockBadge(`확정 · ${b.toVal}`, b.toVal >= maxFace ? 'is-max is-lock' : 'is-lock');
        }
      }

      if (activeState.phase === 'locked' && !dieLocked[activeIdx]) {
        dieLocked[activeIdx] = true;
        lockedMarks.push({ dieIdx: activeIdx, val: plan.targetVal });
        addTallyChip(plan);
      }
    } else if (inFinale) {
      if (!finaleFired) {
        finaleFired = true;
        if (parsed.modText && tallyBar) {
          const modEl = document.createElement('span');
          modEl.className = 'cinema-tally-mod';
          modEl.textContent = parsed.modText;
          tallyBar.appendChild(modEl);
        }
        overlay.classList.add('revealed');
        playOutcomeSound(outcomeTier, isCombat, isMonster, theme?.key);

        if (isCrit) {
          timers.push(setTimeout(() => overlay.classList.add('crit-in'), 360));
          timers.push(setTimeout(() => {
            overlay.classList.add('crit-out');
            onFireToken?.();
          }, 1680));
          timers.push(setTimeout(() => {
            overlay.classList.add('leaving');
            timers.push(setTimeout(cleanup, 260));
          }, 2100));
        } else {
          timers.push(setTimeout(() => {
            overlay.classList.add('leaving');
            onFireToken?.();
            timers.push(setTimeout(cleanup, 260));
          }, 1950));
        }
      }
    }

    // ---- RENDER HIDPI 2D ARCANE MAGIC-CIRCLE CLOCKS (WORLD SPACE CAMERA) ----
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    const bgGrad = ctx2d.createRadialGradient(screenCx, screenCy, screenR * 0.1, screenCx, screenCy, Math.max(viewW, viewH) * 0.72);
    bgGrad.addColorStop(0, inFinale ? '#1d1038' : '#120d24');
    bgGrad.addColorStop(0.55, '#070612');
    bgGrad.addColorStop(1, '#020206');
    ctx2d.fillStyle = bgGrad;
    ctx2d.fillRect(0, 0, viewW, viewH);

    // Subtle parallax twinkling astral stars
    for (const st of stars) {
      const tw = 0.25 + 0.55 * (Math.sin(sec * st.spd + st.phase) * 0.5 + 0.5);
      const px = ((st.x * viewW - camX * 0.12) % viewW + viewW) % viewW;
      ctx2d.fillStyle = `rgba(216, 200, 255, ${tw})`;
      ctx2d.beginPath();
      ctx2d.arc(px, st.y * viewH, st.r, 0, Math.PI * 2);
      ctx2d.fill();
    }

    const shX = activeState.shakeAmp > 0.1 ? (Math.sin(sec * 82) * activeState.shakeAmp) : 0;
    const shY = activeState.shakeAmp > 0.1 ? (Math.cos(sec * 71) * activeState.shakeAmp * 0.85) : 0;

    // Enter camera world transform
    ctx2d.save();
    ctx2d.translate(screenCx + shX, screenCy + shY);
    ctx2d.scale(camZoom, camZoom);
    ctx2d.translate(-camX, 0);

    // Subtle luminous ley-line energy bridge connecting adjacent magic circles
    if (N > 1) {
      for (let i = 0; i < N - 1; i += 1) {
        const x0 = i * clockSpacing + screenR * 0.98;
        const x1 = (i + 1) * clockSpacing - screenR * 0.98;
        ctx2d.save();
        ctx2d.strokeStyle = 'rgba(192, 132, 252, 0.34)';
        ctx2d.lineWidth = 2.4;
        ctx2d.setLineDash([10, 8]);
        ctx2d.beginPath();
        ctx2d.moveTo(x0, 0);
        ctx2d.lineTo(x1, 0);
        ctx2d.stroke();
        ctx2d.setLineDash([]);
        ctx2d.restore();
      }
    }

    if (dialObj) {
      const drawW = dialObj.dark.width * dialScale;
      const drawH = dialObj.dark.height * dialScale;

      for (let i = 0; i < N; i += 1) {
        const cxS = i * clockSpacing;
        const cyS = 0;
        const dx = cxS - dialObj.cx * dialScale;
        const dy = cyS - dialObj.cy * dialScale;
        const ns = allStates[i];
        const pl = dicePlans[i];

        // 1. Always render dark dormant clock dial in full
        ctx2d.drawImage(dialObj.dark, dx, dy, drawW, drawH);

        // 2. Exact swept-angle sector clip revealing awakened luminous magic circle!
        if (ns.litAngle > START_ANGLE + 0.01) {
          ctx2d.save();
          ctx2d.beginPath();
          if (ns.isMaxOverdrive || ns.litAngle >= START_ANGLE + FULL_CIRCLE - 0.005) {
            ctx2d.arc(cxS, cyS, screenR * 1.28, 0, FULL_CIRCLE);
          } else {
            ctx2d.moveTo(cxS, cyS);
            ctx2d.arc(cxS, cyS, screenR * 1.28, START_ANGLE, ns.litAngle, false);
          }
          ctx2d.closePath();
          ctx2d.clip();

          ctx2d.drawImage(dialObj.lit, dx, dy, drawW, drawH);

          // Full-circle electric blue awakening wash when 6 (MAX) triggers overdrive!
          if (ns.isMaxOverdrive && ns.overdriveGlow > 0.02) {
            const blueGrad = ctx2d.createRadialGradient(cxS, cyS, screenR * 0.05, cxS, cyS, screenR * 1.15);
            blueGrad.addColorStop(0, `rgba(186, 230, 253, ${0.42 * ns.overdriveGlow})`);
            blueGrad.addColorStop(0.55, `rgba(56, 189, 248, ${0.34 * ns.overdriveGlow})`);
            blueGrad.addColorStop(1, `rgba(37, 99, 235, ${0.22 * ns.overdriveGlow})`);
            ctx2d.fillStyle = blueGrad;
            ctx2d.fillRect(cxS - screenR * 1.3, cyS - screenR * 1.3, screenR * 2.6, screenR * 2.6);
          }

          // Animated counter-rotating inner sacred ring strictly inside the lit swept sector
          ctx2d.save();
          ctx2d.translate(cxS, cyS);
          ctx2d.rotate(-sec * (ns.isMaxOverdrive ? 3.8 : (0.28 + ns.tierNorm * 0.55)));
          ctx2d.strokeStyle = ns.isMaxOverdrive
            ? `rgba(125, 211, 252, ${0.72 + 0.28 * Math.sin(sec * 18)})`
            : `rgba(125, 211, 252, ${0.32 + ns.tierNorm * 0.48})`;
          ctx2d.lineWidth = ns.isMaxOverdrive ? 3.0 : 2.0;
          ctx2d.setLineDash([12, 8]);
          ctx2d.beginPath();
          ctx2d.arc(0, 0, screenR * 0.46, 0, Math.PI * 2);
          ctx2d.stroke();
          ctx2d.setLineDash([]);
          ctx2d.restore();

          // Crackling lightning filaments inside swept sector at higher tiers (step >= 4)
          if (ns.tierNorm >= 0.55 || ns.isMaxOverdrive) {
            ctx2d.strokeStyle = ns.isMaxOverdrive
              ? `rgba(186, 230, 253, ${0.65 + 0.35 * Math.sin(sec * 36)})`
              : `rgba(224, 242, 254, ${0.42 + 0.35 * Math.sin(sec * 28)})`;
            ctx2d.lineWidth = ns.isMaxOverdrive ? 2.6 : (1.6 + ns.tierNorm * 1.4);
            const arcSpan = ns.isMaxOverdrive ? FULL_CIRCLE : (ns.litAngle - START_ANGLE);
            for (let ln = 0; ln < 2; ln += 1) {
              ctx2d.beginPath();
              for (let k = 0; k <= 8; k += 1) {
                const frac = k / 8;
                const a = START_ANGLE + arcSpan * frac;
                const jitter = (!ns.isMaxOverdrive && (k === 0 || k === 8)) ? 0 : Math.sin(sec * 42 + k * 7.3 + ln * 13) * (8 + ns.tierNorm * 10);
                const rr = screenR * (0.745 - ln * 0.16) + jitter;
                const px = cxS + Math.cos(a) * rr;
                const py = cyS + Math.sin(a) * rr;
                if (k === 0) ctx2d.moveTo(px, py);
                else ctx2d.lineTo(px, py);
              }
              ctx2d.stroke();
            }
          }
          ctx2d.restore();

          // Razor-sharp luminous dividing beam right along the needle edge
          ctx2d.save();
          ctx2d.strokeStyle = ns.isMaxOverdrive ? 'rgba(186, 230, 253, 0.92)' : 'rgba(253, 230, 138, 0.72)';
          ctx2d.shadowColor = ns.isMaxOverdrive ? '#38bdf8' : '#c084fc';
          ctx2d.shadowBlur = ns.isMaxOverdrive ? 24 : 16;
          ctx2d.lineWidth = ns.isMaxOverdrive ? 3.6 : 2.6;
          ctx2d.beginPath();
          ctx2d.moveTo(cxS, cyS);
          ctx2d.lineTo(cxS + Math.cos(ns.angle) * screenR * 0.99, cyS + Math.sin(ns.angle) * screenR * 0.99);
          ctx2d.stroke();
          ctx2d.restore();
        }

        // Curved arcane barrier rune flash during fake-advance stall recoil ("탁!")
        if (ns.stallBurst > 0.02) {
          const ba = ticks[clamp(pl.targetVal - 1, 0, ticks.length - 1)].angle + 0.088;
          ctx2d.save();
          ctx2d.translate(cxS, cyS);
          ctx2d.strokeStyle = `rgba(125, 211, 252, ${ns.stallBurst})`;
          ctx2d.shadowColor = '#38bdf8';
          ctx2d.shadowBlur = 18;
          ctx2d.lineWidth = 4.2;
          ctx2d.beginPath();
          ctx2d.moveTo(Math.cos(ba) * screenR * 0.42, Math.sin(ba) * screenR * 0.42);
          ctx2d.lineTo(Math.cos(ba) * screenR * 0.96, Math.sin(ba) * screenR * 0.96);
          ctx2d.stroke();
          ctx2d.restore();
        }

        // Locked seal marker on this magic circle
        if (dieLocked[i]) {
          const tk = ticks[clamp(pl.targetVal - 1, 0, ticks.length - 1)];
          const mx = cxS + Math.cos(tk.angle) * screenR * 0.745;
          const my = cyS + Math.sin(tk.angle) * screenR * 0.745;
          ctx2d.save();
          ctx2d.strokeStyle = '#fde68a';
          ctx2d.shadowColor = '#fbbf24';
          ctx2d.shadowBlur = 14;
          ctx2d.lineWidth = 2.6;
          ctx2d.beginPath();
          ctx2d.arc(mx, my, screenR * 0.044, 0, Math.PI * 2);
          ctx2d.stroke();
          ctx2d.restore();
        }

        // 3. Ornate Arcane Clock Needle ("침")
        ctx2d.save();
        ctx2d.translate(cxS, cyS);
        ctx2d.rotate(ns.angle);
        ctx2d.shadowColor = '#c084fc';
        ctx2d.shadowBlur = 18 + ns.tierNorm * 14;

        ctx2d.fillStyle = '#2e1065';
        ctx2d.strokeStyle = '#fde68a';
        ctx2d.lineWidth = 2.2;
        ctx2d.beginPath();
        ctx2d.moveTo(-screenR * 0.24, 0);
        ctx2d.lineTo(-screenR * 0.14, -screenR * 0.038);
        ctx2d.lineTo(0, 0);
        ctx2d.lineTo(-screenR * 0.14, screenR * 0.038);
        ctx2d.closePath();
        ctx2d.fill();
        ctx2d.stroke();

        const nGrad = ctx2d.createLinearGradient(0, 0, screenR * 0.90, 0);
        nGrad.addColorStop(0, '#c084fc');
        nGrad.addColorStop(0.55, '#e0f2fe');
        nGrad.addColorStop(1, '#fffbeb');
        ctx2d.fillStyle = nGrad;
        ctx2d.beginPath();
        ctx2d.moveTo(0, -screenR * 0.030);
        ctx2d.lineTo(screenR * 0.72, -screenR * 0.014);
        ctx2d.lineTo(screenR * 0.92, 0);
        ctx2d.lineTo(screenR * 0.72, screenR * 0.014);
        ctx2d.lineTo(0, screenR * 0.030);
        ctx2d.closePath();
        ctx2d.fill();
        ctx2d.strokeStyle = '#fde68a';
        ctx2d.lineWidth = 1.6;
        ctx2d.stroke();

        ctx2d.fillStyle = '#fffdf5';
        ctx2d.beginPath();
        ctx2d.arc(0, 0, screenR * 0.038, 0, Math.PI * 2);
        ctx2d.fill();
        ctx2d.restore();
      }
    }

    // Expanding magic-circle shockwave rings (in world space)
    for (let ri = shockRings.length - 1; ri >= 0; ri -= 1) {
      const sr = shockRings[ri];
      sr.age += dtSec;
      if (sr.age >= sr.life) { shockRings.splice(ri, 1); continue; }
      if (sr.age < 0) continue;
      const u = sr.age / sr.life;
      const rad = sr.rStart + (sr.rEnd - sr.rStart) * easeOutCubic(u);
      ctx2d.save();
      ctx2d.globalAlpha = (1 - u) * 0.85;
      ctx2d.strokeStyle = sr.col;
      ctx2d.lineWidth = sr.lw * (1 - u * 0.5);
      ctx2d.beginPath();
      ctx2d.arc(sr.x, sr.y, rad, 0, Math.PI * 2);
      ctx2d.stroke();
      ctx2d.restore();
    }

    // Starlight / barrier sparks (in world space)
    for (let pi = particles.length - 1; pi >= 0; pi -= 1) {
      const pt = particles[pi];
      pt.age += dtSec;
      if (pt.age >= pt.life) { particles.splice(pi, 1); continue; }
      pt.x += pt.vx;
      pt.y += pt.vy;
      pt.vx *= 0.96;
      pt.vy *= 0.96;
      const a = 1 - pt.age / pt.life;
      ctx2d.save();
      ctx2d.globalAlpha = a;
      ctx2d.fillStyle = pt.col;
      ctx2d.beginPath();
      ctx2d.arc(pt.x, pt.y, pt.r * (0.4 + 0.6 * a), 0, Math.PI * 2);
      ctx2d.fill();
      ctx2d.restore();
    }

    ctx2d.restore(); // Exit camera world transform

    rafId = requestAnimationFrame(renderFrame);
  };

  rafId = requestAnimationFrame(renderFrame);
  return { cancel: cleanup };
}
