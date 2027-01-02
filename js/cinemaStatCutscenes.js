// Unified 6-Stat Split-Screen Cutscene Engine (HiDPI Canvas 2D, Zero External Dependencies)
// Implements dedicated interactive cutscenes for all 6 Dungeon World / TRPG stats:
//   - STR (#E53935 / #FF6D00): Forge Weapon Enhancement (uniform die + screen-covering hammer)
//   - WIS (#8E24AA / #CE93D8): Arcane Magic-Circle Clock (eye + needle, 1500ms constant, swept light)
//   - DEX (#00C853 / #69F0AE): Sequential Target Piercing (arrow shattering 1..6 glass rune plates)
//   - CON (#FF8F00 / #FFD54F): Heartbeat & Chain Breaking (6 iron chains snapping off molten core)
//   - INT (#00B8D4 / #80DEEA): Ancient Cipher Astrolabe Rings (6 concentric gear rings locking in)
//   - CHA (#FFB300 / #FFE082): Royal Stage Spotlights (6 theatre beams illuminating central crown)
//
// Features:
// - Responsive 2-split screen for 2d6 (Left/Right in landscape, Top/Bottom in portrait)
// - Simultaneous asymmetric rise with center convergence merge into Dungeon World outcome badge
// - Strict boundary rules: value === 1 skips climb (immediate stop fake-tension); value === 6 skips
//   failure fake-tension and triggers blazing MAX finale
// - Click / Space / ESC instant skip-to-result + clean resource teardown
// - Pure timing/layout/math helpers are Node-safe (no DOM access at module top-level)

import {
  playForgeIntroAmbience,
  playForgeHammerWindup,
  playForgeHammerStrike,
  playWisClockIntro,
  playWisClockTick,
  playWisClockLockStall,
  playDexPierceStep,
  playDexArrowDeflect,
  playConChainBreak,
  playConChainStrain,
  playIntRingLock,
  playIntRingJam,
  playChaSpotlightOn,
  playChaSpotlightFizzle,
  playCutsceneMergeBurst,
  playOutcomeSound,
} from './soundFx.js?v=vtt20';

// ============================================================================
// ADJUSTABLE TIMING CONSTANTS & STAT METADATA (NODE-SAFE EXPORTS)
// ============================================================================
export const WIS_STEP_INTERVAL_MS = 1500; // Adjustable WIS clock tick cadence (~1.5s)

export const STAT_TIMING = {
  STR: { introMs: 580, holdStartMs: 360, stepMs: 960, tensionMs: 1180, maxFinaleMs: 1150, staggerMs: 130 },
  WIS: { introMs: 580, holdStartMs: 620, stepMs: WIS_STEP_INTERVAL_MS, tensionMs: 940, maxFinaleMs: 1200, staggerMs: 160 },
  DEX: { introMs: 480, holdStartMs: 340, stepMs: 560, tensionMs: 840, maxFinaleMs: 1050, staggerMs: 110 },
  CON: { introMs: 560, holdStartMs: 380, stepMs: 820, tensionMs: 960, maxFinaleMs: 1150, staggerMs: 140 },
  INT: { introMs: 520, holdStartMs: 360, stepMs: 680, tensionMs: 880, maxFinaleMs: 1100, staggerMs: 130 },
  CHA: { introMs: 540, holdStartMs: 380, stepMs: 740, tensionMs: 920, maxFinaleMs: 1150, staggerMs: 140 },
};

export const STAT_META = {
  STR: { primary: '#E53935', accent: '#FF6D00', light: '#FFAB40', bg0: '#240b07', bg1: '#070303', title: '대장간 강화', symbol: '⚒' },
  WIS: { primary: '#8E24AA', accent: '#CE93D8', light: '#F3E5F5', bg0: '#190a29', bg1: '#05030a', title: '마법진 시계', symbol: '👁' },
  DEX: { primary: '#00C853', accent: '#69F0AE', light: '#E8F5E9', bg0: '#041f12', bg1: '#020806', title: '연속 관통', symbol: '➴' },
  CON: { primary: '#FF8F00', accent: '#FFD54F', light: '#FFF8E1', bg0: '#241305', bg1: '#080402', title: '사슬 해제', symbol: '🛡' },
  INT: { primary: '#00B8D4', accent: '#80DEEA', light: '#E0F7FA', bg0: '#041a24', bg1: '#02060a', title: '고대 암호 링', symbol: '⚙' },
  CHA: { primary: '#FFB300', accent: '#FFE082', light: '#FFFDE7', bg0: '#211806', bg1: '#050402', title: '스포트라이트', symbol: '♛' },
};

const WIS_START_ANGLE = -Math.PI; // 9 o'clock (far left): 1 on left, clockwise around full 360° circle
const FULL_CIRCLE = Math.PI * 2;

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function easeOutCubic(x) { return 1 - Math.pow(1 - clamp(x, 0, 1), 3); }
function easeInCubic(x) { const t = clamp(x, 0, 1); return t * t * t; }
function easeInOutCubic(x) {
  const t = clamp(x, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
function easeOutBack(x) {
  const t = clamp(x, 0, 1);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

/**
 * Full 360-degree tick distribution for WIS clock starting at far left (-PI)
 * going clockwise: for d6 => 1:-180°, 2:-120°, 3:-60°, 4:0°, 5:60°, 6:120°.
 */
export function computeWisFullCircleTicks(sides = 6) {
  const n = Math.max(2, Math.round(Number(sides) || 6));
  const out = [];
  for (let v = 1; v <= n; v += 1) {
    out.push({ value: v, angle: WIS_START_ANGLE + ((v - 1) / n) * FULL_CIRCLE });
  }
  return out;
}

/**
 * Pure responsive split-screen pane calculator:
 * - count === 1: 1 full viewport pane
 * - count === 2: Left/Right when viewW >= viewH; Top/Bottom when viewH > viewW
 * - count >= 3: 2x2 grid
 */
export function computeSplitLayout(viewW, viewH, count = 2) {
  const n = Math.max(1, Math.min(4, Math.round(Number(count) || 1)));
  if (n === 1) {
    return { orientation: 'single', panes: [{ x: 0, y: 0, w: viewW, h: viewH, cx: viewW * 0.5, cy: viewH * 0.5 }] };
  }
  if (n === 2) {
    if (viewW >= viewH) {
      const hw = viewW * 0.5;
      return {
        orientation: 'horizontal',
        panes: [
          { x: 0, y: 0, w: hw, h: viewH, cx: hw * 0.5, cy: viewH * 0.5 },
          { x: hw, y: 0, w: hw, h: viewH, cx: hw * 1.5, cy: viewH * 0.5 },
        ],
      };
    }
    const hh = viewH * 0.5;
    return {
      orientation: 'vertical',
      panes: [
        { x: 0, y: 0, w: viewW, h: hh, cx: viewW * 0.5, cy: hh * 0.5 },
        { x: 0, y: hh, w: viewW, h: hh, cx: viewW * 0.5, cy: hh * 1.5 },
      ],
    };
  }
  const hw = viewW * 0.5;
  const hh = viewH * 0.5;
  const panes = [];
  for (let i = 0; i < n; i += 1) {
    const col = i % 2;
    const row = Math.floor(i / 2);
    panes.push({ x: col * hw, y: row * hh, w: hw, h: hh, cx: (col + 0.5) * hw, cy: (row + 0.5) * hh });
  }
  return { orientation: 'grid', panes };
}

/**
 * Pure deterministic split-screen timeline builder enforcing:
 * - Parallel simultaneous tracks with slight stagger for asymmetric drama
 * - Exact boundary rules:
 *     targetVal === 1      -> 0 advance steps, 1 immediate stop-tension beat
 *     1 < targetVal < max  -> advance beats 2..targetVal, then 1 stop-tension beat
 *     targetVal >= max (6) -> advance beats 2..max, NO fail tension, immediate MAX finale!
 */
export function buildStatSplitTimeline(statKey = 'STR', diceList = [], sides = 6) {
  const key = STAT_TIMING[statKey] ? statKey : 'STR';
  const cfg = STAT_TIMING[key];
  const safeList = diceList.length > 0 ? diceList.slice(0, 4) : [{ value: 1, kept: true }];
  const maxFace = Math.max(2, Math.round(Number(sides) || 6));
  const effStepMs = maxFace <= 6 ? cfg.stepMs : Math.round(Math.max(240, cfg.stepMs * (6 / maxFace)));

  const tracks = safeList.map((d, idx) => {
    const rawVal = Math.round(Number(d?.value) || 1);
    const targetVal = clamp(rawVal, 1, Math.max(maxFace, rawVal));
    const isMaxRoll = targetVal >= maxFace;
    const startMs = cfg.introMs + idx * cfg.staggerMs;
    const beats = [];
    let cursor = startMs + cfg.holdStartMs;

    // Boundary rule: targetVal === 1 -> 0 climb beats; targetVal > 1 -> step 2..targetVal
    for (let stepVal = 2; stepVal <= targetVal; stepVal += 1) {
      const isMaxStep = isMaxRoll && stepVal === targetVal;
      const durMs = isMaxStep ? Math.max(effStepMs, cfg.maxFinaleMs) : effStepMs;
      beats.push({
        index: beats.length,
        type: 'advance',
        startMs: cursor,
        durMs,
        endMs: cursor + durMs,
        fromVal: stepVal - 1,
        toVal: stepVal,
        isMaxStep,
      });
      cursor += durMs;
    }

    // Boundary rule: n < maxFace -> mandatory 1x stop fake-tension; n >= maxFace -> NO fail tension!
    if (!isMaxRoll) {
      beats.push({
        index: beats.length,
        type: 'tension',
        startMs: cursor,
        durMs: cfg.tensionMs,
        endMs: cursor + cfg.tensionMs,
        fromVal: targetVal,
        toVal: targetVal,
        isMaxStep: false,
      });
      cursor += cfg.tensionMs;
    }

    return {
      idx,
      statKey: key,
      targetVal,
      kept: d?.kept !== false,
      maxFace,
      isMaxRoll,
      startMs,
      endMs: cursor,
      stepIntervalMs: effStepMs,
      beats,
    };
  });

  const allDoneMs = Math.max(...tracks.map((t) => t.endMs));
  const mergeStartMs = allDoneMs + 280;
  const mergeDurMs = tracks.length > 1 ? 520 : 280;
  const finaleStartMs = mergeStartMs + mergeDurMs;

  return {
    statKey: key,
    introMs: cfg.introMs,
    stepIntervalMs: effStepMs,
    tracks,
    allDoneMs,
    mergeStartMs,
    mergeDurMs,
    finaleStartMs,
  };
}

/**
 * Pure deterministic track state sampler for any timestamp globalMs.
 */
export function sampleStatTrackState(track, globalMs) {
  const maxFace = Math.max(2, track.maxFace || 6);
  const tierOf = (v) => clamp((v - 1) / Math.max(1, maxFace - 1), 0, 1);

  if (globalMs < track.startMs) {
    return {
      phase: 'intro',
      displayVal: 1,
      stepVal: 1,
      tierNorm: 0,
      beatType: null,
      beatU: 0,
      beatElapsedMs: 0,
      isMaxFinale: false,
      maxElapsedMs: 0,
      isLocked: false,
      shakeAmp: 0,
    };
  }

  let displayVal = 1;
  let stepVal = 1;
  let phase = 'hold_one';
  let beatType = null;
  let beatU = 0;
  let beatElapsedMs = 0;
  let isMaxFinale = false;
  let maxElapsedMs = 0;
  let isLocked = false;
  let shakeAmp = 0;

  for (const b of track.beats) {
    const dt = globalMs - b.startMs;
    if (dt < 0) break;
    const u = clamp(dt / Math.max(1, b.durMs), 0, 1);
    beatType = b.type;
    beatU = u;
    beatElapsedMs = dt;

    if (b.type === 'advance') {
      stepVal = b.toVal;
      // STR swaps numeral mid-strike behind the covering hammer (u >= 0.52); others swap on beat arrival
      const swapThreshold = track.statKey === 'STR' ? 0.52 : 0.0;
      displayVal = u >= swapThreshold ? b.toVal : b.fromVal;
      const tier = tierOf(b.toVal);

      if (b.isMaxStep) {
        if (u >= swapThreshold) {
          isMaxFinale = true;
          maxElapsedMs = Math.max(0, dt - b.durMs * swapThreshold);
          phase = u >= 0.92 ? 'locked' : 'max_finale';
          isLocked = u >= 0.92;
          shakeAmp = (18 + 6 * tier) * Math.exp(-maxElapsedMs / 240);
        } else {
          phase = 'advancing';
        }
      } else {
        phase = u < 0.85 ? 'advancing' : 'stepped';
        const hitDt = dt - b.durMs * swapThreshold;
        if (hitDt >= 0 && hitDt < 460) {
          shakeAmp = (3.5 + tier * 15.5) * Math.exp(-hitDt / 130);
        }
      }
    } else if (b.type === 'tension') {
      stepVal = b.toVal;
      displayVal = b.toVal;
      phase = u >= 0.88 ? 'locked' : 'tension';
      isLocked = u >= 0.88;
      const impactU = track.statKey === 'STR' ? 0.52 : (track.statKey === 'WIS' ? 0.08 : 0.22);
      const hitDt = dt - b.durMs * impactU;
      if (hitDt >= 0 && hitDt < 480) {
        shakeAmp = (7.5 + tierOf(b.toVal) * 5.0) * Math.exp(-hitDt / 135);
      }
    }
  }

  if (globalMs >= track.endMs) {
    displayVal = track.targetVal;
    stepVal = track.targetVal;
    isLocked = true;
    if (track.isMaxRoll) {
      isMaxFinale = true;
      const lastB = track.beats[track.beats.length - 1];
      const sw = track.statKey === 'STR' ? 0.52 : 0.0;
      maxElapsedMs = Math.max(0, globalMs - (lastB.startMs + lastB.durMs * sw));
      phase = 'locked';
      shakeAmp = 0;
    } else {
      phase = 'locked';
      shakeAmp = 0;
    }
  }

  return {
    phase,
    displayVal,
    stepVal,
    tierNorm: tierOf(displayVal),
    beatType,
    beatU,
    beatElapsedMs,
    isMaxFinale,
    maxElapsedMs,
    isLocked,
    shakeAmp,
  };
}

// ============================================================================
// SHARED 2D DRAWING PRIMITIVES (BROWSER DOM)
// ============================================================================
function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function buildCritEmblemHtml(style) {
  if (style === 'rune') {
    return `
      <div class="crit-theme-emblem is-rune">
        <svg viewBox="0 0 200 200" aria-hidden="true">
          <circle cx="100" cy="100" r="90" fill="none" stroke="currentColor" stroke-width="3" stroke-dasharray="14 8" />
          <polygon points="100,12 176,144 24,144" fill="none" stroke="currentColor" stroke-width="2.5" />
          <polygon points="100,188 24,56 176,56" fill="none" stroke="currentColor" stroke-width="2.5" />
        </svg>
      </div>
    `;
  }
  if (style === 'shield') return '<div class="crit-theme-emblem is-shield"></div>';
  if (style === 'ripple') return '<div class="crit-theme-emblem is-ripple"></div>';
  if (style === 'sparkle') return '<div class="crit-theme-emblem is-sparkle">✦</div>';
  if (style === 'wind') return '<div class="crit-theme-emblem is-wind"></div>';
  if (style === 'shockwave') return '<div class="crit-theme-emblem is-shockwave"></div>';
  return '';
}

// ============================================================================
// 1. STR — 대장간 강화 (#E53935, #FF6D00 / 모루와 망치)
// ============================================================================
const STR_HEAT_PALS = [
  { bg0: '#191a22', bg1: '#302e38', top: '#44424e', edge: '#8b5e3c', num: '#ffdfb5', glow: '#FF6D00' }, // 1
  { bg0: '#311212', bg1: '#641c18', top: '#80241e', edge: '#E53935', num: '#ffe6c6', glow: '#E53935' }, // 2
  { bg0: '#4a140d', bg1: '#992616', top: '#c62828', edge: '#FF5722', num: '#fff3d1', glow: '#FF6D00' }, // 3
  { bg0: '#5a1e08', bg1: '#c4420a', top: '#e65100', edge: '#FF6D00', num: '#fffbe6', glow: '#FF9100' }, // 4
  { bg0: '#6e2e06', bg1: '#e66008', top: '#ff8f00', edge: '#FFD54F', num: '#ffffff', glow: '#FFC400' }, // 5
  { bg0: '#8a480a', bg1: '#ff9100', top: '#ffd54f', edge: '#FFF8E1', num: '#ffffff', glow: '#FFF59D' }, // 6 MAX
];

function renderStrPane(ctx, pane, track, st, fx, sec) {
  const { x, y, w, h } = pane;
  const cx = x + w * 0.5;
  const unit = Math.min(w * 0.16, h * 0.145);
  const anvilTopY = y + h * 0.69;
  const dieSize = unit * 1.46;
  const heat = fx.heat || 0;

  // Brick forge wall + glowing arched furnace
  const fRad = Math.min(w * 0.34, h * 0.28);
  const fBot = anvilTopY + unit * 0.1;
  const fTop = Math.max(y + h * 0.14, fBot - fRad * 1.55);

  const wallGrad = ctx.createRadialGradient(cx, fBot - fRad * 0.5, fRad * 0.15, cx, y + h * 0.5, Math.max(w, h) * 0.72);
  wallGrad.addColorStop(0, `rgba(${135 + Math.round(heat * 80)}, ${34 + Math.round(heat * 36)}, 14, 1)`);
  wallGrad.addColorStop(0.45, '#260b07');
  wallGrad.addColorStop(1, '#060303');
  ctx.fillStyle = wallGrad;
  ctx.fillRect(x, y, w, h);

  // Subtle brick grid
  const bh = Math.max(26, Math.round(unit * 0.52));
  const bw = bh * 2;
  ctx.strokeStyle = 'rgba(0,0,0,0.48)';
  ctx.lineWidth = 1.5;
  for (let row = 0; row * bh < h * 0.74; row += 1) {
    const ry = y + row * bh;
    const off = (row % 2) * (bw * 0.5);
    for (let rx = x - bw; rx < x + w + bw; rx += bw) {
      ctx.strokeRect(rx + off, ry, bw, bh);
    }
  }

  // Arched furnace frame + blazing fire interior
  const fPad = fRad * 0.16;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx - fRad - fPad, fBot);
  ctx.lineTo(cx - fRad - fPad, fTop + fRad);
  ctx.arc(cx, fTop + fRad, fRad + fPad, Math.PI, 0, false);
  ctx.lineTo(cx + fRad + fPad, fBot);
  ctx.closePath();
  ctx.fillStyle = '#1b0e0b';
  ctx.fill();
  ctx.strokeStyle = '#5c2314';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx - fRad, fBot);
  ctx.lineTo(cx - fRad, fTop + fRad);
  ctx.arc(cx, fTop + fRad, fRad, Math.PI, 0, false);
  ctx.lineTo(cx + fRad, fBot);
  ctx.closePath();
  ctx.clip();

  const flicker = 0.88 + 0.12 * Math.sin(sec * 9.5 + track.idx * 2.1);
  const fg = ctx.createRadialGradient(cx, fBot - 8, fRad * 0.08, cx, fBot - fRad * 0.35, fRad * 1.45);
  fg.addColorStop(0, '#FFFDE7');
  fg.addColorStop(0.24, '#FFD54F');
  fg.addColorStop(0.55, '#FF6D00');
  fg.addColorStop(0.84, '#B71C1C');
  fg.addColorStop(1, '#260605');
  ctx.fillStyle = fg;
  ctx.fillRect(cx - fRad, fTop, fRad * 2, fBot - fTop + 10);

  if (heat > 0.05 || st.isMaxFinale) {
    ctx.fillStyle = `rgba(255, 245, 200, ${Math.min(0.55, (heat + (st.isMaxFinale ? 0.45 : 0)) * 0.35)})`;
    ctx.fillRect(cx - fRad, fTop, fRad * 2, fBot - fTop + 10);
  }

  // Flickering flame tongues + jagged coals + crisp grates
  for (let i = -2; i <= 2; i += 1) {
    const flx = cx + i * fRad * 0.30 + Math.sin(sec * 7 + i * 2) * 6;
    const flh = fRad * (0.65 + 0.25 * flicker);
    ctx.fillStyle = 'rgba(255, 236, 179, 0.32)';
    ctx.beginPath();
    ctx.ellipse(flx, fBot - flh * 0.35, fRad * 0.16, flh * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(18, 5, 4, 0.88)';
  ctx.beginPath();
  ctx.moveTo(cx - fRad, fBot + 6);
  for (let sx = -fRad; sx <= fRad; sx += 18) {
    ctx.lineTo(cx + sx, fBot - 10 - Math.abs(Math.sin(sx * 0.08) * 16));
  }
  ctx.lineTo(cx + fRad, fBot + 6);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = 'rgba(18, 6, 5, 0.72)';
  for (const gx of [-0.46, 0.46]) ctx.fillRect(cx + gx * fRad - 4, fTop, 8, fBot - fTop);
  ctx.fillRect(cx - fRad, fBot - fRad * 0.38, fRad * 2, 7);
  ctx.restore();

  // Floor below anvil
  ctx.fillStyle = '#120705';
  ctx.fillRect(x, anvilTopY + unit * 0.15, w, h);

  // Sculpted Iron Anvil + Oak Stump
  const halfW = unit * 2.15;
  ctx.fillStyle = '#25120a';
  ctx.fillRect(cx - unit * 1.18, anvilTopY + unit * 1.05, unit * 2.36, h);
  ctx.fillStyle = '#8d5524';
  ctx.fillRect(cx - unit * 1.24, anvilTopY + unit * 1.32, unit * 2.48, unit * 0.14);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx - halfW * 1.38, anvilTopY + unit * 0.14);
  ctx.lineTo(cx - halfW * 0.68, anvilTopY);
  ctx.lineTo(cx + halfW * 0.92, anvilTopY);
  ctx.lineTo(cx + halfW * 0.92, anvilTopY + unit * 0.38);
  ctx.quadraticCurveTo(cx + halfW * 0.44, anvilTopY + unit * 0.48, cx + halfW * 0.44, anvilTopY + unit * 0.80);
  ctx.lineTo(cx + halfW * 0.74, anvilTopY + unit * 1.12);
  ctx.lineTo(cx - halfW * 0.74, anvilTopY + unit * 1.12);
  ctx.lineTo(cx - halfW * 0.44, anvilTopY + unit * 0.80);
  ctx.quadraticCurveTo(cx - halfW * 0.44, anvilTopY + unit * 0.46, cx - halfW * 0.84, anvilTopY + unit * 0.34);
  ctx.closePath();
  const anvG = ctx.createLinearGradient(cx, anvilTopY, cx, anvilTopY + unit * 1.12);
  anvG.addColorStop(0, '#443d44');
  anvG.addColorStop(0.25, '#211f28');
  anvG.addColorStop(1, '#100f15');
  ctx.fillStyle = anvG;
  ctx.fill();
  ctx.strokeStyle = heat > 0.1 ? '#FFAB40' : 'rgba(255, 109, 0, 0.42)';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // Heated top steel face highlight
  ctx.fillStyle = `rgba(255, 213, 79, ${0.42 + heat * 0.55})`;
  ctx.fillRect(cx - halfW * 0.68, anvilTopY, halfW * 1.60, Math.max(4, unit * 0.08));
  ctx.restore();

  // Expanding molten anvil ring
  if (fx.ringProg >= 0 && fx.ringProg < 1) {
    const a = (1 - fx.ringProg) * 0.92;
    ctx.save();
    ctx.strokeStyle = st.isMaxFinale ? `rgba(255, 245, 157, ${a})` : `rgba(255, 109, 0, ${a})`;
    ctx.shadowColor = '#FF6D00';
    ctx.shadowBlur = 16;
    ctx.lineWidth = Math.max(2, 6 * (1 - fx.ringProg * 0.6));
    ctx.beginPath();
    ctx.ellipse(cx, anvilTopY + 3, unit * (0.6 + easeOutCubic(fx.ringProg) * 2.4), unit * (0.14 + easeOutCubic(fx.ringProg) * 0.22), 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Uniform-Face Forged Die (EVERY face shows the exact same number!)
  let squashY = 1.0;
  if ((st.beatType === 'advance' || st.beatType === 'tension') && st.beatU >= 0.52 && st.beatU < 0.80) {
    const sq = (st.beatU - 0.52) / 0.28;
    squashY = 1.0 - 0.18 * Math.exp(-sq * 7) * Math.cos(sq * 18);
  }
  const pIdx = clamp(Math.round(st.tierNorm * (STR_HEAT_PALS.length - 1)), 0, STR_HEAT_PALS.length - 1);
  const pal = STR_HEAT_PALS[pIdx];
  const dw = dieSize * (squashY < 0.99 ? 1 + (1 - squashY) * 0.42 : 1);
  const dh = dieSize * squashY;
  const dx0 = cx - dw * 0.5;
  const dy0 = anvilTopY + 2 - dh;
  const corner = dieSize * 0.14;

  // Quench steam wisps during unchanged stop-tension lift
  if (st.beatType === 'tension' && st.beatU >= 0.56) {
    const su = (st.beatU - 0.56) / 0.44;
    ctx.save();
    for (let s = -2; s <= 2; s += 1) {
      const sx = cx + s * dieSize * 0.24 + Math.sin(sec * 6 + s) * 8;
      const sy = dy0 - su * unit * 1.15 - Math.abs(s) * 8;
      ctx.fillStyle = `rgba(210, 220, 232, ${(1 - su) * 0.28})`;
      ctx.beginPath();
      ctx.arc(sx, sy, unit * (0.20 + su * 0.28), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Radiant MAX 6 masterwork aura behind die
  if (st.isMaxFinale) {
    const pulse = 0.82 + 0.18 * Math.sin(sec * 12);
    const mg = ctx.createRadialGradient(cx, dy0 + dh * 0.5, dieSize * 0.15, cx, dy0 + dh * 0.5, dieSize * 1.75);
    mg.addColorStop(0, `rgba(255, 248, 225, ${0.65 * pulse})`);
    mg.addColorStop(0.42, `rgba(255, 109, 0, ${0.42 * pulse})`);
    mg.addColorStop(1, 'rgba(229, 57, 53, 0)');
    ctx.fillStyle = mg;
    ctx.beginPath();
    ctx.arc(cx, dy0 + dh * 0.5, dieSize * 1.75, 0, Math.PI * 2);
    ctx.fill();
  }

  // Die top bevel face (also bearing subtle matching numeral glimpse)
  ctx.save();
  ctx.shadowColor = pal.glow;
  ctx.shadowBlur = dieSize * (0.14 + st.tierNorm * 0.34);
  const depthY = dieSize * 0.16;
  ctx.fillStyle = pal.top;
  ctx.beginPath();
  ctx.moveTo(dx0 + corner * 0.5, dy0);
  ctx.lineTo(dx0 + dw * 0.14, dy0 - depthY);
  ctx.lineTo(dx0 + dw - dw * 0.14, dy0 - depthY);
  ctx.lineTo(dx0 + dw - corner * 0.5, dy0);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = pal.edge;
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // Main front beveled face
  const faceG = ctx.createRadialGradient(cx - dw * 0.14, dy0 + dh * 0.25, dieSize * 0.06, cx, dy0 + dh * 0.5, dieSize * 0.78);
  faceG.addColorStop(0, pal.bg1);
  faceG.addColorStop(0.76, pal.bg0);
  faceG.addColorStop(1, '#080403');
  drawRoundedRect(ctx, dx0, dy0, dw, dh, corner);
  ctx.fillStyle = faceG;
  ctx.fill();
  ctx.strokeStyle = pal.edge;
  ctx.lineWidth = Math.max(2.4, dieSize * 0.032);
  ctx.stroke();
  ctx.shadowBlur = 0;

  // Inner engraved frame + bold numeral
  const ins = dieSize * 0.11;
  drawRoundedRect(ctx, dx0 + ins, dy0 + ins, dw - ins * 2, dh - ins * 2, corner * 0.5);
  ctx.strokeStyle = pal.glow;
  ctx.globalAlpha = 0.45 + st.tierNorm * 0.50;
  ctx.lineWidth = Math.max(1.5, dieSize * 0.018);
  ctx.stroke();
  ctx.globalAlpha = 1;

  const txt = String(st.displayVal);
  ctx.font = `900 ${Math.round(dieSize * (txt.length >= 2 ? 0.48 : 0.62))}px Georgia, "Times New Roman", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = pal.glow;
  ctx.shadowBlur = dieSize * (0.08 + st.tierNorm * 0.20);
  ctx.fillStyle = 'rgba(0,0,0,0.88)';
  ctx.fillText(txt, cx + 3, dy0 + dh * 0.52 + 4);
  ctx.fillStyle = pal.num;
  ctx.strokeStyle = pal.edge;
  ctx.lineWidth = Math.max(2.5, dieSize * 0.022);
  ctx.strokeText(txt, cx, dy0 + dh * 0.51);
  ctx.fillText(txt, cx, dy0 + dh * 0.51);
  ctx.restore();

  // Giant Runic Sledgehammer swinging down to COMPLETELY COVER the pane, then lifting!
  if (st.beatType === 'advance' || st.beatType === 'tension') {
    const u = st.beatU;
    let hy = y - h * 0.5;
    let hAngle = -0.08;
    let scale = 1.0;
    let blur = 0;
    const coverY = y + h * 0.50;
    if (u < 0.38) {
      const wu = easeOutCubic(u / 0.38);
      hy = lerp(y - h * 0.12, y - h * 0.26, wu);
      hAngle = lerp(-0.04, -0.15, wu);
    } else if (u < 0.52) {
      const du = easeInCubic((u - 0.38) / 0.14);
      hy = lerp(y - h * 0.26, coverY, du);
      hAngle = lerp(-0.15, 0, du);
      scale = lerp(1.0, 1.25, du);
      blur = du;
    } else if (u < 0.61) {
      hy = coverY + Math.sin(sec * 95) * 4;
      hAngle = 0;
      scale = 1.28;
      blur = 0.25;
    } else if (u < 0.88) {
      const lu = easeOutCubic((u - 0.61) / 0.27);
      hy = lerp(coverY, y - h * 0.28, lu);
      hAngle = lerp(0, -0.08, lu);
      scale = lerp(1.28, 1.0, lu);
    } else {
      hy = y - h * 0.32;
    }

    const headW = w * 0.94 * scale;
    const headH = h * 0.72 * scale;
    if (hy + headH * 0.5 > y - 20) {
      ctx.save();
      ctx.translate(cx, hy);
      ctx.rotate(hAngle);
      if (blur > 0.05) {
        const smG = ctx.createLinearGradient(0, -headH * 1.1, 0, headH * 0.5);
        smG.addColorStop(0, 'rgba(255, 109, 0, 0)');
        smG.addColorStop(1, `rgba(255, 180, 70, ${0.32 * blur})`);
        ctx.fillStyle = smG;
        ctx.fillRect(-headW * 0.48, -headH * 1.1, headW * 0.96, headH * 1.6);
      }
      // Haft
      ctx.fillStyle = '#3b1d10';
      ctx.fillRect(-headW * 0.08, -headH * 2.2, headW * 0.16, headH * 1.8);
      // Colossal forged iron head covering the pane!
      const hg = ctx.createLinearGradient(0, -headH * 0.5, 0, headH * 0.5);
      hg.addColorStop(0, '#32303c');
      hg.addColorStop(0.45, '#171720');
      hg.addColorStop(0.88, '#361710');
      hg.addColorStop(1, '#FF6D00');
      drawRoundedRect(ctx, -headW * 0.5, -headH * 0.5, headW, headH, 16);
      ctx.fillStyle = hg;
      ctx.fill();
      ctx.strokeStyle = '#FFAB40';
      ctx.lineWidth = 3.5;
      ctx.stroke();
      // Flank bronze straps + glowing cross rune
      ctx.fillStyle = '#995c1e';
      ctx.fillRect(-headW * 0.32, -headH * 0.5, headW * 0.055, headH);
      ctx.fillRect(headW * 0.265, -headH * 0.5, headW * 0.055, headH);
      ctx.fillStyle = '#FF6D00';
      ctx.shadowColor = '#FF6D00';
      ctx.shadowBlur = 18;
      ctx.fillRect(-headW * 0.05, -headH * 0.26, headW * 0.10, headH * 0.52);
      ctx.fillRect(-headW * 0.16, -headH * 0.055, headW * 0.32, headH * 0.11);
      ctx.restore();
    }
  }
}

// ============================================================================
// 2. WIS — 마법진 시계 (#8E24AA, #CE93D8 / 눈과 시계침)
// ============================================================================
function drawWisClockDial(ctx, cx, cy, R, ticks, isLit, isBlueMax) {
  ctx.save();
  ctx.translate(cx, cy);
  if (isLit) {
    const aura = ctx.createRadialGradient(0, 0, R * 0.05, 0, 0, R * 1.18);
    aura.addColorStop(0, isBlueMax ? 'rgba(56, 189, 248, 0.44)' : 'rgba(206, 147, 216, 0.38)');
    aura.addColorStop(0.50, isBlueMax ? 'rgba(142, 36, 170, 0.30)' : 'rgba(142, 36, 170, 0.24)');
    aura.addColorStop(1, 'rgba(18, 6, 36, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, R * 1.18, 0, FULL_CIRCLE);
    ctx.fill();
  } else {
    const face = ctx.createRadialGradient(0, 0, R * 0.06, 0, 0, R * 1.02);
    face.addColorStop(0, '#100d1a');
    face.addColorStop(0.72, '#090712');
    face.addColorStop(1, '#040308');
    ctx.fillStyle = face;
    ctx.beginPath();
    ctx.arc(0, 0, R * 1.02, 0, FULL_CIRCLE);
    ctx.fill();
  }

  const cMain = isLit ? (isBlueMax ? '#80DEEA' : '#CE93D8') : 'rgba(92, 84, 122, 0.28)';
  const cSub = isLit ? (isBlueMax ? '#38BDF8' : '#AB47BC') : 'rgba(68, 60, 96, 0.22)';
  const cGold = isLit ? '#F3E5F5' : 'rgba(110, 96, 126, 0.20)';

  if (isLit) {
    ctx.shadowColor = isBlueMax ? '#38BDF8' : '#CE93D8';
    ctx.shadowBlur = R * 0.05;
  }

  // Concentric magic-circle astrolabe rings
  for (const [rm, lw, col, dash] of [
    [1.00, 2.8, cGold, []],
    [0.94, 1.8, cMain, []],
    [0.82, 2.0, cSub, [R * 0.036, R * 0.02]],
    [0.72, 2.2, cMain, []],
    [0.50, 1.5, cSub, []],
  ]) {
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.arc(0, 0, R * rm, 0, FULL_CIRCLE);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Interlocking Hexagram & 12-point star
  ctx.strokeStyle = isLit ? (isBlueMax ? 'rgba(128, 222, 234, 0.78)' : 'rgba(206, 147, 216, 0.72)') : 'rgba(72, 64, 102, 0.16)';
  ctx.lineWidth = isLit ? 1.8 : 1.0;
  for (let poly = 0; poly < 2; poly += 1) {
    ctx.beginPath();
    for (let k = 0; k <= 3; k += 1) {
      const a = -Math.PI * 0.5 + poly * (Math.PI / 3) + (k * FULL_CIRCLE) / 3;
      const px = Math.cos(a) * R * 0.72;
      const py = Math.sin(a) * R * 0.72;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  // Rune marks & tick spokes
  const glyphs = ['ᚠ', 'ᚢ', 'ᚦ', 'ᚨ', 'ᚱ', 'ᚲ', 'ᚷ', 'ᚹ', 'ᚺ', 'ᚾ', 'ᛁ', 'ᛃ'];
  ctx.font = `700 ${Math.max(9, Math.round(R * 0.06))}px Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = isLit ? cGold : 'rgba(84, 78, 114, 0.28)';
  for (let g = 0; g < glyphs.length; g += 1) {
    const a = (g / glyphs.length) * FULL_CIRCLE;
    ctx.save();
    ctx.translate(Math.cos(a) * R * 0.88, Math.sin(a) * R * 0.88);
    ctx.rotate(a + Math.PI * 0.5);
    ctx.fillText(glyphs[g], 0, 0);
    ctx.restore();
  }

  for (const tk of ticks) {
    const ca = Math.cos(tk.angle), sa = Math.sin(tk.angle);
    ctx.strokeStyle = isLit ? cGold : 'rgba(86, 80, 118, 0.24)';
    ctx.lineWidth = isLit ? 2.2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(ca * R * 0.22, sa * R * 0.22);
    ctx.lineTo(ca * R * 0.72, sa * R * 0.72);
    ctx.stroke();

    ctx.fillStyle = isLit ? '#FFFDE7' : '#1b1729';
    ctx.strokeStyle = cMain;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(ca * R * 0.72, sa * R * 0.72, R * (isLit ? 0.030 : 0.022), 0, FULL_CIRCLE);
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();
}

function drawWisClockNumerals(ctx, cx, cy, R, ticks, litMaxVal, isBlueMax) {
  ctx.save();
  ctx.translate(cx, cy);
  const numSize = Math.max(14, Math.round(R * (ticks.length <= 6 ? 0.19 : 0.11)));
  ctx.font = `900 ${numSize}px Georgia, "Times New Roman", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const tk of ticks) {
    const nx = Math.cos(tk.angle) * R * 1.14;
    const ny = Math.sin(tk.angle) * R * 1.14;
    const isLit = tk.value <= litMaxVal;
    if (isLit) {
      ctx.shadowColor = isBlueMax ? '#38BDF8' : '#CE93D8';
      ctx.shadowBlur = 14;
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = isBlueMax ? '#0284C7' : '#8E24AA';
      ctx.lineWidth = 2.6;
      ctx.strokeText(String(tk.value), nx, ny);
      ctx.fillText(String(tk.value), nx, ny);
      ctx.shadowBlur = 0;
    } else {
      ctx.fillStyle = 'rgba(155, 145, 192, 0.56)';
      ctx.fillText(String(tk.value), nx, ny);
    }
  }
  ctx.restore();
}

function renderWisPane(ctx, pane, track, st, fx, sec) {
  const { x, y, w, h } = pane;
  const cx = x + w * 0.5;
  const cy = y + h * 0.51;
  const R = Math.min(w, h) * 0.34;
  const ticks = computeWisFullCircleTicks(track.maxFace);
  const valToAngle = (v) => WIS_START_ANGLE + ((clamp(v, 1, track.maxFace) - 1) / track.maxFace) * FULL_CIRCLE;

  // Cosmic deep purple background
  const bg = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, Math.max(w, h) * 0.72);
  bg.addColorStop(0, st.isMaxFinale ? '#1b1140' : '#140924');
  bg.addColorStop(0.6, '#070411');
  bg.addColorStop(1, '#020206');
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);

  // Compute exact needle & swept lit angle
  const targetA = valToAngle(track.targetVal);
  let angle = WIS_START_ANGLE;
  let litAngle = WIS_START_ANGLE + 0.04;
  let barrierFlash = 0;

  if (st.isMaxFinale) {
    litAngle = WIS_START_ANGLE + FULL_CIRCLE;
    // Continuous fast clockwise spin on MAX 6!
    angle = targetA + (st.maxElapsedMs / 1000) * FULL_CIRCLE * 4.0;
  } else if (st.beatType === 'advance') {
    const fromA = valToAngle(Math.max(1, st.stepVal - 1));
    const toA = valToAngle(st.stepVal);
    if (st.beatElapsedMs < 210) {
      angle = fromA + (toA - fromA) * easeOutBack(st.beatElapsedMs / 210);
      litAngle = Math.max(WIS_START_ANGLE + 0.04, Math.min(toA + 0.03, angle));
    } else {
      angle = toA;
      litAngle = toA;
    }
  } else if (st.beatType === 'tension') {
    const dt = st.beatElapsedMs;
    const lurch = 0.19; // ~11 deg fake-advance lurch!
    if (dt < 80) {
      const u = easeOutCubic(dt / 80);
      angle = targetA + lurch * u;
      litAngle = Math.max(targetA, angle);
    } else if (dt < 660) {
      const u = (dt - 80) / 580;
      const recoil = Math.exp(-u * 6.0) * Math.cos(u * 68) * 0.105 + Math.exp(-u * 8.8) * 0.05;
      angle = targetA + recoil;
      litAngle = targetA;
      barrierFlash = Math.max(0, 1 - (dt - 80) / 420);
    } else {
      angle = targetA;
      litAngle = targetA;
    }
  } else if (st.isLocked) {
    angle = targetA;
    litAngle = targetA;
  }

  // 1. Dark dormant clock dial
  drawWisClockDial(ctx, cx, cy, R, ticks, false, false);

  // 2. Exact swept-angle sector clip revealing awakened magic circle!
  if (litAngle > WIS_START_ANGLE + 0.01) {
    ctx.save();
    ctx.beginPath();
    if (st.isMaxFinale || litAngle >= WIS_START_ANGLE + FULL_CIRCLE - 0.01) {
      ctx.arc(cx, cy, R * 1.34, 0, FULL_CIRCLE);
    } else {
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, R * 1.34, WIS_START_ANGLE, litAngle, false);
    }
    ctx.closePath();
    ctx.clip();

    drawWisClockDial(ctx, cx, cy, R, ticks, true, st.isMaxFinale);

    // Counter-rotating dashed inner magic ring strictly inside lit wedge
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-sec * (st.isMaxFinale ? 3.8 : 0.4 + st.tierNorm * 0.6));
    ctx.strokeStyle = st.isMaxFinale ? 'rgba(128, 222, 234, 0.85)' : `rgba(206, 147, 216, ${0.42 + st.tierNorm * 0.45})`;
    ctx.lineWidth = st.isMaxFinale ? 2.8 : 1.8;
    ctx.setLineDash([10, 7]);
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.42, 0, FULL_CIRCLE);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // Arcane lightning arc at higher tiers (>= 4 or MAX)
    if (st.tierNorm >= 0.55 || st.isMaxFinale) {
      const span = st.isMaxFinale ? FULL_CIRCLE : (litAngle - WIS_START_ANGLE);
      ctx.strokeStyle = st.isMaxFinale ? 'rgba(186, 230, 253, 0.82)' : 'rgba(243, 229, 245, 0.62)';
      ctx.lineWidth = st.isMaxFinale ? 2.4 : 1.6;
      ctx.beginPath();
      for (let k = 0; k <= 10; k += 1) {
        const a = WIS_START_ANGLE + span * (k / 10);
        const jit = (!st.isMaxFinale && (k === 0 || k === 10)) ? 0 : Math.sin(sec * 44 + k * 7.1) * (5 + st.tierNorm * 8);
        const rr = R * 0.66 + jit;
        const px = cx + Math.cos(a) * rr;
        const py = cy + Math.sin(a) * rr;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.restore();

    // Luminous dividing beam along needle
    ctx.save();
    ctx.strokeStyle = st.isMaxFinale ? '#80DEEA' : '#F3E5F5';
    ctx.shadowColor = st.isMaxFinale ? '#38BDF8' : '#8E24AA';
    ctx.shadowBlur = 16;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(angle) * R * 0.99, cy + Math.sin(angle) * R * 0.99);
    ctx.stroke();
    ctx.restore();
  }

  // Draw outer numerals unclipped so reached digits glow completely intact!
  drawWisClockNumerals(ctx, cx, cy, R, ticks, st.isMaxFinale ? track.maxFace : st.displayVal, st.isMaxFinale);

  // Arcane stop barrier flash ("탁!")
  if (barrierFlash > 0.02) {
    const ba = targetA + 0.10;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = `rgba(128, 222, 234, ${barrierFlash})`;
    ctx.shadowColor = '#80DEEA';
    ctx.shadowBlur = 18;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(Math.cos(ba) * R * 0.38, Math.sin(ba) * R * 0.38);
    ctx.lineTo(Math.cos(ba) * R * 0.96, Math.sin(ba) * R * 0.96);
    ctx.stroke();
    ctx.restore();
  }

  // Ornate Arcane Clock Needle ("침")
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.shadowColor = st.isMaxFinale ? '#38BDF8' : '#CE93D8';
  ctx.shadowBlur = 16 + st.tierNorm * 14;
  ctx.fillStyle = '#311b4f';
  ctx.strokeStyle = '#CE93D8';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(-R * 0.24, 0);
  ctx.lineTo(-R * 0.13, -R * 0.042);
  ctx.lineTo(0, 0);
  ctx.lineTo(-R * 0.13, R * 0.042);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  const ng = ctx.createLinearGradient(0, 0, R * 0.90, 0);
  ng.addColorStop(0, st.isMaxFinale ? '#38BDF8' : '#8E24AA');
  ng.addColorStop(0.55, '#F3E5F5');
  ng.addColorStop(1, '#FFFFFF');
  ctx.fillStyle = ng;
  ctx.beginPath();
  ctx.moveTo(0, -R * 0.032);
  ctx.lineTo(R * 0.72, -R * 0.014);
  ctx.lineTo(R * 0.94, 0);
  ctx.lineTo(R * 0.72, R * 0.014);
  ctx.lineTo(0, R * 0.032);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Central Mystical Eye Symbol ("눈") opening wider as step climbs!
  const eyeOpen = clamp(0.18 + st.tierNorm * 0.72 + (st.isMaxFinale ? 0.25 : 0), 0.18, 1.0);
  const eyeW = R * 0.22;
  const eyeH = R * 0.13 * eyeOpen;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = '#120820';
  ctx.strokeStyle = st.isMaxFinale ? '#80DEEA' : '#CE93D8';
  ctx.lineWidth = 2.2;
  ctx.shadowColor = st.isMaxFinale ? '#38BDF8' : '#8E24AA';
  ctx.shadowBlur = 12 + st.tierNorm * 14;
  ctx.beginPath();
  ctx.moveTo(-eyeW, 0);
  ctx.quadraticCurveTo(0, -eyeH * 1.45, eyeW, 0);
  ctx.quadraticCurveTo(0, eyeH * 1.45, -eyeW, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Glowing iris
  ctx.fillStyle = st.isMaxFinale ? '#38BDF8' : '#CE93D8';
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(2, eyeH * 0.58), 0, FULL_CIRCLE);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(1.5, eyeH * 0.24), 0, FULL_CIRCLE);
  ctx.fill();
  ctx.restore();
}

// ============================================================================
// 3. DEX — 연속 관통 (#00C853, #69F0AE / 과녁과 화살)
// ============================================================================
function renderDexPane(ctx, pane, track, st, fx, sec) {
  const { x, y, w, h } = pane;
  const cx = x + w * 0.5;
  const cy = y + h * 0.50;
  const unit = Math.min(w, h) * 0.24;

  // Deep emerald wind corridor backdrop
  const bg = ctx.createRadialGradient(cx, cy, unit * 0.08, cx, cy, Math.max(w, h) * 0.72);
  bg.addColorStop(0, st.isMaxFinale ? '#063d22' : '#042214');
  bg.addColorStop(0.55, '#02100a');
  bg.addColorStop(1, '#010504');
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);

  // High-speed 1-point perspective tunnel rails
  ctx.save();
  ctx.strokeStyle = `rgba(0, 200, 83, ${0.18 + st.tierNorm * 0.24})`;
  ctx.lineWidth = 1.4;
  for (let i = 0; i < 12; i += 1) {
    const a = (i / 12) * FULL_CIRCLE;
    const r0 = unit * 0.16;
    const r1 = Math.max(w, h) * 0.85;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }
  ctx.restore();

  // Camera progress along targets 1..maxFace
  let camDepth = st.displayVal;
  if (st.beatType === 'advance') {
    camDepth = lerp(Math.max(1, st.stepVal - 1), st.stepVal, easeOutCubic(Math.min(1, st.beatU / 0.55)));
  } else if (st.beatType === 'tension') {
    const u = st.beatU;
    camDepth = st.displayVal + (u < 0.22 ? easeInCubic(u / 0.22) * 0.65 : 0.65 - easeOutCubic((u - 0.22) / 0.78) * 0.18);
  }

  // Render remaining lined-up glass rune target plates from back to front!
  const maxFace = track.maxFace;
  for (let plate = maxFace; plate >= 1; plate -= 1) {
    const rel = plate - camDepth;
    const isBroken = plate <= st.displayVal && !(st.beatType === 'advance' && plate === st.stepVal && st.beatU < 0.20);
    if (isBroken || rel < -0.35) continue;

    const persp = 1 / (1 + Math.max(-0.2, rel) * 0.62);
    const pr = unit * 1.18 * persp;
    const alpha = clamp(1.15 - rel * 0.22, 0.16, 1.0);
    const isBlockedPlate = st.beatType === 'tension' && plate === st.displayVal + 1;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalAlpha = alpha;

    // Octagonal translucent glass-rune target plate
    ctx.beginPath();
    for (let k = 0; k < 8; k += 1) {
      const a = (k / 8) * FULL_CIRCLE + Math.PI / 8;
      const px = Math.cos(a) * pr;
      const py = Math.sin(a) * pr;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    const pg = ctx.createRadialGradient(0, 0, pr * 0.08, 0, 0, pr);
    pg.addColorStop(0, isBlockedPlate ? 'rgba(105, 240, 174, 0.34)' : 'rgba(0, 200, 83, 0.22)');
    pg.addColorStop(0.75, 'rgba(6, 48, 28, 0.48)');
    pg.addColorStop(1, 'rgba(105, 240, 174, 0.52)');
    ctx.fillStyle = pg;
    ctx.fill();
    ctx.strokeStyle = isBlockedPlate ? '#B9F6CA' : '#00C853';
    ctx.lineWidth = Math.max(1.5, 3.2 * persp);
    ctx.stroke();

    // Bullseye target rings
    ctx.strokeStyle = 'rgba(105, 240, 174, 0.55)';
    ctx.lineWidth = Math.max(1, 1.8 * persp);
    ctx.beginPath();
    ctx.arc(0, 0, pr * 0.62, 0, FULL_CIRCLE);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, pr * 0.28, 0, FULL_CIRCLE);
    ctx.stroke();

    // Plate number badge at top of plate
    ctx.fillStyle = '#E8F5E9';
    ctx.font = `900 ${Math.max(13, Math.round(pr * 0.34))}px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(plate), 0, -pr * 0.45);

    // Spiderweb fracture lines on blocked plate during stop-tension!
    if (isBlockedPlate && st.beatU >= 0.20) {
      const crU = clamp((st.beatU - 0.20) / 0.16, 0, 1);
      ctx.strokeStyle = '#FFFFFF';
      ctx.shadowColor = '#69F0AE';
      ctx.shadowBlur = 12;
      ctx.lineWidth = 2.0;
      for (let c = 0; c < 9; c += 1) {
        const ca = (c / 9) * FULL_CIRCLE + 0.3;
        const len = pr * (0.48 + (c % 3) * 0.18) * crU;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(ca) * len * 0.55, Math.sin(ca) * len * 0.55 + Math.sin(c * 4) * 8);
        ctx.lineTo(Math.cos(ca + 0.12) * len, Math.sin(ca + 0.12) * len);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Stacked pierced step indicator pills along bottom-center of pane
  const barW = Math.min(w * 0.72, 220);
  const stepGap = barW / maxFace;
  for (let p = 1; p <= maxFace; p += 1) {
    const bx = cx - barW * 0.5 + (p - 0.5) * stepGap;
    const by = y + h * 0.775;
    const pierced = p <= st.displayVal;
    ctx.fillStyle = pierced ? '#00C853' : 'rgba(105, 240, 174, 0.16)';
    ctx.strokeStyle = pierced ? '#69F0AE' : 'rgba(105, 240, 174, 0.32)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(bx, by, pierced ? 7 : 5, 0, FULL_CIRCLE);
    ctx.fill();
    ctx.stroke();
  }

  // Luminous Emerald Piercing Arrow (vibrates wildly when deflected & embedded on stop tension!)
  let arrowVib = 0;
  let arrowZ = 0;
  if (st.beatType === 'tension' && st.beatU >= 0.20) {
    const vu = (st.beatU - 0.20) / 0.80;
    arrowVib = Math.sin(vu * 85) * Math.exp(-vu * 4.5) * 0.24;
    arrowZ = 1;
  }
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(arrowVib);
  ctx.shadowColor = '#69F0AE';
  ctx.shadowBlur = 18 + st.tierNorm * 16;

  // Arrow shaft seen in dramatic near-frontal perspective plunging into center
  const tailY = unit * (arrowZ ? 0.62 : 0.74);
  const tailX = unit * (arrowZ ? 0.22 : 0.12);
  ctx.strokeStyle = '#E8F5E9';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(tailX, tailY);
  ctx.lineTo(0, 0);
  ctx.stroke();

  // Emerald glowing fletching feathers
  ctx.fillStyle = '#00C853';
  ctx.beginPath();
  ctx.moveTo(tailX, tailY);
  ctx.lineTo(tailX - 18, tailY + 14);
  ctx.lineTo(tailX - 5, tailY - 12);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(tailX, tailY);
  ctx.lineTo(tailX + 22, tailY + 4);
  ctx.lineTo(tailX + 2, tailY - 16);
  ctx.closePath();
  ctx.fill();

  // Razor emerald arrowhead tip gleam
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(0, 0, 6 + st.tierNorm * 5, 0, FULL_CIRCLE);
  ctx.fill();
  ctx.restore();

  // Big clean pierced counter readout
  ctx.save();
  ctx.font = `900 ${Math.round(unit * 0.62)}px Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = st.isMaxFinale ? '#FFFFFF' : '#69F0AE';
  ctx.shadowColor = '#00C853';
  ctx.shadowBlur = 18;
  ctx.fillText(String(st.displayVal), cx, y + h * 0.22);
  ctx.restore();
}

// ============================================================================
// 4. CON — 심장 박동 & 사슬 해제 (#FF8F00, #FFD54F / 방패, 심장, 사슬)
// ============================================================================
function drawIronChainSegment(ctx, x0, y0, x1, y1, strain = 0, brokenFrac = 0) {
  const dx = x1 - x0, dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  const ang = Math.atan2(dy, dx);
  const links = Math.max(4, Math.floor(dist / 22));

  const drawHalf = (fromF, toF, whipOffset) => {
    ctx.save();
    for (let i = 0; i <= links; i += 1) {
      const f = i / links;
      if (f < fromF || f > toF) continue;
      const lx = lerp(x0, x1, f) + Math.cos(ang + Math.PI * 0.5) * whipOffset * (1 - Math.abs(f - 0.5) * 2);
      const ly = lerp(y0, y1, f) + Math.sin(ang + Math.PI * 0.5) * whipOffset * (1 - Math.abs(f - 0.5) * 2);
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(ang);
      ctx.strokeStyle = strain > 0.2 ? `rgba(255, ${Math.round(213 - strain * 100)}, 79, 1)` : '#8d6e63';
      ctx.lineWidth = i % 2 === 0 ? 4.5 : 3.2;
      if (strain > 0.2) {
        ctx.shadowColor = '#FF8F00';
        ctx.shadowBlur = 14 * strain;
      }
      ctx.beginPath();
      ctx.ellipse(0, 0, 10, i % 2 === 0 ? 5.5 : 3.0, 0, 0, FULL_CIRCLE);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  };

  if (brokenFrac <= 0.001) {
    drawHalf(0, 1, strain > 0 ? Math.sin(strain * 65) * 7 * strain : 0);
  } else {
    const gap = Math.min(0.48, brokenFrac * 0.55);
    const whip = Math.sin(brokenFrac * Math.PI) * 34;
    drawHalf(0, 0.5 - gap, whip);
    drawHalf(0.5 + gap, 1, -whip);
  }
}

function renderConPane(ctx, pane, track, st, fx, sec) {
  const { x, y, w, h } = pane;
  const cx = x + w * 0.5;
  const cy = y + h * 0.50;
  const unit = Math.min(w, h) * 0.24;

  // Deep molten iron backdrop
  const bg = ctx.createRadialGradient(cx, cy, unit * 0.1, cx, cy, Math.max(w, h) * 0.72);
  bg.addColorStop(0, st.isMaxFinale ? '#3d2204' : '#211105');
  bg.addColorStop(0.55, '#0d0704');
  bg.addColorStop(1, '#040202');
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);

  // Rhythmic heartbeat swell
  const beatPulse = (st.beatType === 'advance' || st.beatType === 'tension') && st.beatU < 0.35
    ? Math.sin((st.beatU / 0.35) * Math.PI)
    : Math.pow(Math.max(0, Math.sin(sec * 3.8 + track.idx)), 6) * 0.35;

  // Red-amber pulsing border vignette ("화면 테두리 붉은 펄스")
  const borderAlpha = clamp(0.18 + st.tierNorm * 0.25 + beatPulse * 0.42, 0, 0.78);
  const bVig = ctx.createRadialGradient(cx, cy, Math.min(w, h) * 0.26, cx, cy, Math.max(w, h) * 0.65);
  bVig.addColorStop(0, 'rgba(0,0,0,0)');
  bVig.addColorStop(0.7, `rgba(229, 57, 53, ${borderAlpha * 0.35})`);
  bVig.addColorStop(1, `rgba(255, 87, 34, ${borderAlpha})`);
  ctx.fillStyle = bVig;
  ctx.fillRect(x, y, w, h);

  // Central Shield-Heart Molten Core
  const coreR = unit * (0.72 + beatPulse * 0.18 + (st.isMaxFinale ? 0.14 : 0));
  ctx.save();
  ctx.translate(cx, cy);
  ctx.shadowColor = '#FF8F00';
  ctx.shadowBlur = 24 + st.tierNorm * 34 + beatPulse * 28;

  // Shield crest silhouette
  ctx.beginPath();
  ctx.moveTo(0, -coreR * 1.12);
  ctx.lineTo(coreR * 0.92, -coreR * 0.65);
  ctx.lineTo(coreR * 0.78, coreR * 0.38);
  ctx.quadraticCurveTo(0, coreR * 1.18, 0, coreR * 1.18);
  ctx.quadraticCurveTo(0, coreR * 1.18, -coreR * 0.78, coreR * 0.38);
  ctx.lineTo(-coreR * 0.92, -coreR * 0.65);
  ctx.closePath();

  const cg = ctx.createRadialGradient(0, -coreR * 0.15, coreR * 0.08, 0, 0, coreR * 1.15);
  cg.addColorStop(0, st.isMaxFinale ? '#FFFFFF' : '#FFF8E1');
  cg.addColorStop(0.35, '#FFD54F');
  cg.addColorStop(0.72, '#FF8F00');
  cg.addColorStop(1, '#4e1d04');
  ctx.fillStyle = cg;
  ctx.fill();
  ctx.strokeStyle = '#FFD54F';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Internal glowing molten heart-cracks multiplying with displayVal
  ctx.strokeStyle = '#FFFDE7';
  ctx.lineWidth = 2.2;
  for (let c = 0; c < st.displayVal; c += 1) {
    const a = (c / 6) * FULL_CIRCLE - Math.PI * 0.5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * coreR * 0.45, Math.sin(a) * coreR * 0.45);
    ctx.lineTo(Math.cos(a + 0.22) * coreR * 0.76, Math.sin(a + 0.22) * coreR * 0.76);
    ctx.stroke();
  }

  ctx.restore();

  // 6 Heavy Iron Chains binding the core!
  const chainDefs = [
    [x, y + h * 0.20, x + w, y + h * 0.80],
    [x + w, y + h * 0.20, x, y + h * 0.80],
    [x, y + h * 0.50, x + w, y + h * 0.50],
    [x + w * 0.18, y, x + w * 0.82, y + h],
    [x + w * 0.82, y, x + w * 0.18, y + h],
    [x + w * 0.50, y, x + w * 0.50, y + h],
  ];

  for (let i = 0; i < chainDefs.length; i += 1) {
    const chainNum = i + 1;
    const [x0, y0, x1, y1] = chainDefs[i];
    if (chainNum < st.displayVal) continue; // Already snapped away!
    if (chainNum === st.displayVal) {
      // Currently snapping chain!
      const snapU = st.beatType === 'advance' ? clamp(st.beatU / 0.55, 0, 1) : 1;
      if (snapU < 0.98) drawIronChainSegment(ctx, x0, y0, x1, y1, 1 - snapU, snapU);
      continue;
    }
    // Straining chain during stop-tension (pulls razor-taut, sparks, holds without snapping!)
    const isStraining = st.beatType === 'tension' && chainNum === st.displayVal + 1;
    const strainAmt = isStraining ? Math.sin(clamp(st.beatU / 0.75, 0, 1) * Math.PI) : 0;
    drawIronChainSegment(ctx, x0, y0, x1, y1, strainAmt, 0);
  }

  // Crisp foreground numeral seal over core center so chains never hide the digit
  ctx.save();
  ctx.translate(cx, cy);
  const sealR = coreR * 0.44;
  ctx.fillStyle = 'rgba(28, 12, 3, 0.82)';
  ctx.strokeStyle = '#FFD54F';
  ctx.lineWidth = 2.6;
  ctx.shadowColor = '#FF8F00';
  ctx.shadowBlur = 16 + beatPulse * 14;
  ctx.beginPath();
  ctx.arc(0, 0, sealR, 0, FULL_CIRCLE);
  ctx.fill();
  ctx.stroke();

  ctx.font = `900 ${Math.round(coreR * 0.76)}px Georgia, "Times New Roman", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#FFFDE7';
  ctx.strokeStyle = '#FF8F00';
  ctx.lineWidth = 2.0;
  ctx.strokeText(String(st.displayVal), 0, 2);
  ctx.fillText(String(st.displayVal), 0, 2);
  ctx.restore();
}

// ============================================================================
// 5. INT — 고대 천구의 / 암호 링 (#00B8D4, #80DEEA / 톱니와 크리스탈)
// ============================================================================
function renderIntPane(ctx, pane, track, st, fx, sec) {
  const { x, y, w, h } = pane;
  const cx = x + w * 0.5;
  const cy = y + h * 0.51;
  const maxR = Math.min(w, h) * 0.39;

  // Deep cyan-slate observatory backdrop
  const bg = ctx.createRadialGradient(cx, cy, maxR * 0.08, cx, cy, Math.max(w, h) * 0.74);
  bg.addColorStop(0, st.isMaxFinale ? '#053a47' : '#041d29');
  bg.addColorStop(0.58, '#020b12');
  bg.addColorStop(1, '#010408');
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);

  // Top keystone alignment axis beam (12 o'clock target slot!)
  ctx.save();
  ctx.strokeStyle = 'rgba(128, 222, 234, 0.34)';
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(cx, cy - maxR * 1.15);
  ctx.lineTo(cx, cy - maxR * 0.18);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#80DEEA';
  ctx.beginPath();
  ctx.moveTo(cx, cy - maxR * 1.06);
  ctx.lineTo(cx - 7, cy - maxR * 1.16);
  ctx.lineTo(cx + 7, cy - maxR * 1.16);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 6 Concentric Astrolabe Cipher Rings (innermost = 1 .. outermost = 6)
  const ringCount = Math.min(6, Math.max(2, track.maxFace));
  for (let rIdx = 1; rIdx <= ringCount; rIdx += 1) {
    const r = maxR * (0.28 + (rIdx / ringCount) * 0.72);
    const misalignedBase = (rIdx % 2 === 0 ? 1 : -1) * (0.85 + rIdx * 0.28);
    let rot = misalignedBase;
    let isAligned = false;
    let isJamming = false;

    if (rIdx < st.displayVal) {
      rot = st.isMaxFinale ? (rIdx % 2 === 0 ? sec * 1.6 : -sec * 1.6) : 0;
      isAligned = true;
    } else if (rIdx === st.displayVal) {
      if (st.beatType === 'advance') {
        const u = clamp(st.beatU / 0.52, 0, 1);
        rot = lerp(misalignedBase, 0, easeOutBack(u));
        isAligned = u >= 0.45;
      } else {
        rot = st.isMaxFinale ? (rIdx % 2 === 0 ? sec * 1.6 : -sec * 1.6) : 0;
        isAligned = true;
      }
    } else if (st.beatType === 'tension' && rIdx === st.displayVal + 1) {
      // Nearly reaches keystone, hits tooth ("덜컥"), reverses slightly and stops!
      isJamming = true;
      const u = st.beatU;
      if (u < 0.26) {
        rot = lerp(misalignedBase, 0.14 * Math.sign(misalignedBase), easeOutCubic(u / 0.26));
      } else {
        const ju = (u - 0.26) / 0.74;
        const backOff = easeOutCubic(Math.min(1, ju * 1.8)) * 0.34 * Math.sign(misalignedBase);
        const shudder = Math.sin(ju * 62) * Math.exp(-ju * 6) * 0.06;
        rot = 0.14 * Math.sign(misalignedBase) + backOff + shudder;
      }
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);

    // Gear teeth & circuit ring body
    ctx.strokeStyle = isAligned ? (st.isMaxFinale ? '#E0F7FA' : '#00B8D4') : (isJamming ? '#FFB74D' : 'rgba(100, 130, 152, 0.32)');
    ctx.lineWidth = isAligned ? 3.2 : 2.0;
    if (isAligned) {
      ctx.shadowColor = '#00B8D4';
      ctx.shadowBlur = 14 + st.tierNorm * 10;
    }
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, FULL_CIRCLE);
    ctx.stroke();

    // Mechanical gear teeth around ring
    const teeth = 12 + rIdx * 4;
    for (let t = 0; t < teeth; t += 1) {
      const a = (t / teeth) * FULL_CIRCLE;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * (r - 4), Math.sin(a) * (r - 4));
      ctx.lineTo(Math.cos(a) * (r + 5), Math.sin(a) * (r + 5));
      ctx.stroke();
    }

    // Glowing Alignment Keystone Notch Marker (sits at -PI/2 when aligned!)
    ctx.fillStyle = isAligned ? '#80DEEA' : (isJamming ? '#FFAB40' : '#455A64');
    ctx.beginPath();
    ctx.arc(0, -r, isAligned ? 6.5 : 4.5, 0, FULL_CIRCLE);
    ctx.fill();

    // Glowing radial cyan circuit trace when aligned
    if (isAligned) {
      ctx.strokeStyle = 'rgba(128, 222, 234, 0.65)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(0, -maxR * 0.24);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Central Floating Hexagonal Cyan Crystal Core + Numeral
  const cr = maxR * 0.23;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.shadowColor = '#00B8D4';
  ctx.shadowBlur = 20 + st.tierNorm * 24;
  ctx.beginPath();
  for (let k = 0; k < 6; k += 1) {
    const a = (k / 6) * FULL_CIRCLE - Math.PI * 0.5;
    const px = Math.cos(a) * cr;
    const py = Math.sin(a) * cr;
    if (k === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  const crG = ctx.createRadialGradient(0, -cr * 0.2, cr * 0.08, 0, 0, cr);
  crG.addColorStop(0, '#FFFFFF');
  crG.addColorStop(0.45, '#80DEEA');
  crG.addColorStop(1, '#006064');
  ctx.fillStyle = crG;
  ctx.fill();
  ctx.strokeStyle = '#E0F7FA';
  ctx.lineWidth = 2.4;
  ctx.stroke();

  ctx.shadowColor = '#00B8D4';
  ctx.shadowBlur = 10;
  ctx.font = `900 ${Math.round(cr * 1.12)}px Georgia, "Times New Roman", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#031e28';
  ctx.strokeStyle = '#E0F7FA';
  ctx.lineWidth = 2.4;
  ctx.strokeText(String(st.displayVal), 0, 2);
  ctx.fillText(String(st.displayVal), 0, 2);
  ctx.restore();
}

// ============================================================================
// 6. CHA — 무대 스포트라이트 (#FFB300, #FFE082 / 왕관과 빛)
// ============================================================================
function renderChaPane(ctx, pane, track, st, fx, sec) {
  const { x, y, w, h } = pane;
  const cx = x + w * 0.5;
  const stageY = y + h * 0.72;
  const unit = Math.min(w, h) * 0.22;

  // Pitch-dark velvet theatre stage backdrop
  const bg = ctx.createRadialGradient(cx, stageY - unit * 0.4, unit * 0.1, cx, y + h * 0.5, Math.max(w, h) * 0.75);
  bg.addColorStop(0, st.isMaxFinale ? '#382706' : '#181104');
  bg.addColorStop(0.6, '#070504');
  bg.addColorStop(1, '#020203');
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);

  // Polished reflective theatre floor
  const flG = ctx.createLinearGradient(0, stageY - unit * 0.18, 0, y + h);
  flG.addColorStop(0, '#1c1509');
  flG.addColorStop(0.4, '#0c0905');
  flG.addColorStop(1, '#030202');
  ctx.fillStyle = flG;
  ctx.fillRect(x, stageY - unit * 0.18, w, h);

  // 6 Overhead Spotlight Fixtures + Volumetric Golden Light Cones!
  const lampCount = Math.min(6, Math.max(2, track.maxFace));
  const lampArcW = Math.min(w * 0.84, unit * 3.8);
  const lampY = y + h * 0.13;

  // Determine fizzling lamp intensity during stop-tension ("번쩍였다가 지지직 꺼짐")
  let fizzleAlpha = 0;
  if (st.beatType === 'tension') {
    const dt = st.beatElapsedMs;
    if (dt < 105) fizzleAlpha = 0.95; // Strong initial flash!
    else if (dt < 380) fizzleAlpha = Math.sin(dt * 0.13) > 0.15 ? 0.55 * (1 - (dt - 105) / 275) : 0.04; // Sputter!
    else fizzleAlpha = 0;
  }

  for (let i = 1; i <= lampCount; i += 1) {
    const frac = (i - 0.5) / lampCount;
    const lx = cx - lampArcW * 0.5 + frac * lampArcW;
    const ly = lampY + Math.abs(frac - 0.5) * 28;
    const isLit = i <= st.displayVal;
    const isFizzle = st.beatType === 'tension' && i === st.displayVal + 1;
    const beamAlpha = isLit ? (st.isMaxFinale ? 0.42 : 0.25 + st.tierNorm * 0.10) : (isFizzle ? fizzleAlpha * 0.38 : 0);

    // Ceiling fixture housing
    ctx.fillStyle = isLit || (isFizzle && fizzleAlpha > 0.1) ? '#FFE082' : '#26211c';
    ctx.strokeStyle = '#6d5424';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(lx, ly, 7.5, 0, FULL_CIRCLE);
    ctx.fill();
    ctx.stroke();

    // Volumetric spotlight cone converging onto central crown!
    if (beamAlpha > 0.01) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const spread = unit * (0.68 + (isLit ? 0.22 : 0));
      const coneG = ctx.createLinearGradient(lx, ly, cx, stageY);
      coneG.addColorStop(0, `rgba(255, 245, 200, ${beamAlpha * 1.4})`);
      coneG.addColorStop(0.55, `rgba(255, 179, 0, ${beamAlpha * 0.72})`);
      coneG.addColorStop(1, `rgba(255, 224, 130, ${beamAlpha * 0.18})`);
      ctx.fillStyle = coneG;
      ctx.beginPath();
      ctx.moveTo(lx - 6, ly);
      ctx.lineTo(lx + 6, ly);
      ctx.lineTo(cx + spread, stageY + unit * 0.16);
      ctx.lineTo(cx - spread, stageY + unit * 0.16);
      ctx.closePath();
      ctx.fill();

      // Overlapping stage floor light pool
      ctx.fillStyle = `rgba(255, 224, 130, ${beamAlpha * 0.65})`;
      ctx.beginPath();
      ctx.ellipse(cx, stageY + unit * 0.08, spread * 0.88, unit * 0.22, 0, 0, FULL_CIRCLE);
      ctx.fill();
      ctx.restore();
    }
  }

  // Grand MAX 6 royal sunburst halo behind crown
  if (st.isMaxFinale) {
    ctx.save();
    ctx.translate(cx, stageY - unit * 0.56);
    ctx.rotate(sec * 0.35);
    ctx.globalCompositeOperation = 'lighter';
    for (let r = 0; r < 12; r += 1) {
      const a = (r / 12) * FULL_CIRCLE;
      ctx.fillStyle = 'rgba(255, 224, 130, 0.16)';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, unit * 2.2, a, a + 0.13);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // Central Royal Crown Emblem ("왕관") gleaming progressively brighter
  const cw = unit * 0.88;
  const ch = unit * 0.58;
  const cyCrown = stageY - unit * 0.52;
  const glow = 0.25 + st.tierNorm * 0.75;
  ctx.save();
  ctx.translate(cx, cyCrown);
  ctx.shadowColor = '#FFB300';
  ctx.shadowBlur = 14 + glow * 34;

  ctx.beginPath();
  ctx.moveTo(-cw * 0.50, ch * 0.48);
  ctx.lineTo(-cw * 0.62, -ch * 0.32);
  ctx.lineTo(-cw * 0.24, ch * 0.05);
  ctx.lineTo(0, -ch * 0.56);
  ctx.lineTo(cw * 0.24, ch * 0.05);
  ctx.lineTo(cw * 0.62, -ch * 0.32);
  ctx.lineTo(cw * 0.50, ch * 0.48);
  ctx.closePath();

  const crG = ctx.createLinearGradient(0, -ch * 0.55, 0, ch * 0.48);
  crG.addColorStop(0, st.isMaxFinale ? '#FFFFFF' : '#FFE082');
  crG.addColorStop(0.55, '#FFB300');
  crG.addColorStop(1, '#794800');
  ctx.fillStyle = crG;
  ctx.fill();
  ctx.strokeStyle = '#FFFDE7';
  ctx.lineWidth = 2.4;
  ctx.stroke();

  // Crown jewel tips
  ctx.fillStyle = '#FFFFFF';
  for (const [jx, jy] of [[-cw * 0.62, -ch * 0.36], [0, -ch * 0.60], [cw * 0.62, -ch * 0.36]]) {
    ctx.beginPath();
    ctx.arc(jx, jy, 4.5, 0, FULL_CIRCLE);
    ctx.fill();
  }

  // Numeral beneath crown on royal stage medallion
  ctx.font = `900 ${Math.round(unit * 0.54)}px Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#FFFDE7';
  ctx.fillText(String(st.displayVal), 0, ch * 1.15);
  ctx.restore();
}

// ============================================================================
// MAIN UNIFIED 6-STAT SPLIT-SCREEN ORCHESTRATOR
// ============================================================================
export function playStatCutscene2D(opts = {}) {
  const {
    msg,
    actorInfo = {},
    parsed = { dice: [], modText: '' },
    diceList = [],
    sides = 6,
    theme,
    statKey: explicitStatKey,
    isCrit = false,
    isCombat = false,
    isMonster = false,
    outcomeTier = 'neutral',
    outcomeLabel = '',
    title = '',
    badgeText,
    onFireToken,
    onDone,
  } = opts;

  const statKey = String(explicitStatKey || theme?.key || 'STR').toUpperCase();
  const meta = STAT_META[statKey] || STAT_META.STR;
  const p = msg?.payload || {};
  const actorName = actorInfo.name || msg?.senderName || '모험가';
  const actorImage = actorInfo.imageUrl || '';
  const initials = String(actorName).trim().slice(0, 2).toUpperCase() || '?';
  const effSides = Math.max(2, Number(sides) || 6);

  const timeline = buildStatSplitTimeline(statKey, diceList, effSides);
  const { tracks, mergeStartMs, mergeDurMs, finaleStartMs } = timeline;
  const N = tracks.length;

  const overlay = document.createElement('div');
  overlay.className = [
    'impact-overlay',
    'is-cinema-3d',
    'is-cinema-stat',
    `is-stat-${statKey.toLowerCase()}`,
    `tier-${outcomeTier}`,
    theme?.cssClass || `theme-${statKey.toLowerCase()}`,
    isCombat ? 'is-combat' : 'is-noncombat',
    isMonster ? 'is-monster' : '',
  ].filter(Boolean).join(' ');
  overlay.style.setProperty('--stat-primary', meta.primary);
  overlay.style.setProperty('--stat-accent', meta.accent);
  overlay.setAttribute('role', 'status');
  overlay.setAttribute('aria-live', 'polite');

  overlay.innerHTML = `
    <canvas class="cinema-clock-canvas" id="cinemaStatCanvas"></canvas>
    <div class="cinema-vignette"></div>
    <div class="cinema-stat-flash" id="cinemaStatFlash"></div>
    <div class="cinema-letterbox top"></div>
    <div class="cinema-hud-top">
      <span class="impact-actor-badge">${esc(badgeText || theme?.badge || statKey)}</span>
      <span class="impact-actor-name">${esc(actorName)}</span>
      <span class="impact-move-title">${esc(title)}</span>
      <span class="cinema-die-counter" id="cinemaDieCounter">${esc(meta.symbol)} ${esc(meta.title)}</span>
    </div>
    <div class="cinema-hud-bottom">
      <div class="cinema-tally-bar" id="cinemaTallyBar"></div>
      <div class="impact-result-box cinema-result-box" id="cinemaResultBox">
        <div class="impact-total-num">${esc(p.total ?? '')}</div>
        <div class="impact-outcome-banner">${esc(outcomeLabel)}</div>
      </div>
    </div>
    <div class="cinema-letterbox bottom">
      <span class="cinema-skip-hint">클릭 · Space · ESC 건너뛰기</span>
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
            <div class="crit-kicker">${esc(theme?.critKicker || 'CRITICAL SUCCESS')}</div>
            <div class="crit-headline">${esc(theme?.critHeadline || '대성공!!')}</div>
            <div class="crit-sub">${esc(actorName)} · ${esc(title)} · ${esc(p.total ?? '')}</div>
          </div>
        </div>
      </div>
    ` : ''}
  `;

  document.body.appendChild(overlay);
  const canvas = overlay.querySelector('#cinemaStatCanvas');
  const ctx2d = canvas.getContext('2d');
  const tallyBar = overlay.querySelector('#cinemaTallyBar');
  const flashEl = overlay.querySelector('#cinemaStatFlash');
  const counterEl = overlay.querySelector('#cinemaDieCounter');

  let viewW = 1, viewH = 1, dpr = 1;
  const resizeCanvas = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    viewW = Math.max(1, window.innerWidth);
    viewH = Math.max(1, window.innerHeight);
    canvas.width = Math.round(viewW * dpr);
    canvas.height = Math.round(viewH * dpr);
  };
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  // Per-track FX state (particles, shock rings, beat trigger flags, floating step toast)
  const trackFx = tracks.map((tr) => ({
    heat: 0,
    ringProg: -1,
    ringStartMs: -9999,
    particles: [],
    rings: [],
    beatFlags: tr.beats.map(() => ({ windup: false, hit: false })),
    chipAdded: false,
    badgeText: '',
    badgeAlpha: 0,
    badgeIsLock: false,
    badgeIsMax: false,
  }));

  const spawnPaneBurst = (fx, cx, cy, count, colors, speedScale = 1.0, isShard = false) => {
    for (let i = 0; i < count; i += 1) {
      if (fx.particles.length >= 130) fx.particles.shift();
      const ang = Math.random() * FULL_CIRCLE;
      const spd = (120 + Math.random() * 340) * speedScale;
      fx.particles.push({
        x: cx + (Math.random() - 0.5) * 20,
        y: cy + (Math.random() - 0.5) * 20,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - (statKey === 'STR' ? 140 : 0),
        rot: Math.random() * FULL_CIRCLE,
        vrot: (Math.random() - 0.5) * 14,
        age: 0,
        life: 0.45 + Math.random() * 0.55,
        r: isShard ? (5 + Math.random() * 8) : (2.2 + Math.random() * 3.8),
        col: colors[i % colors.length],
        isShard,
      });
    }
  };

  const triggerGlobalFlash = (alpha = 0.42) => {
    if (!flashEl) return;
    flashEl.style.setProperty('--stat-flash-alpha', String(clamp(alpha, 0.22, 0.72)));
    flashEl.classList.remove('active');
    void flashEl.offsetWidth;
    flashEl.classList.add('active');
  };

  const rebuildAllTallyChips = () => {
    if (!tallyBar) return;
    tallyBar.innerHTML = '';
    tracks.forEach((tr, i) => {
      if (i > 0) {
        const op = document.createElement('span');
        op.className = 'cinema-tally-op';
        op.textContent = '+';
        tallyBar.appendChild(op);
      }
      const chip = document.createElement('span');
      chip.className = `cinema-tally-chip${tr.kept ? '' : ' dropped'}`;
      chip.textContent = String(tr.targetVal);
      tallyBar.appendChild(chip);
      trackFx[i].chipAdded = true;
    });
    if (parsed.modText) {
      const modEl = document.createElement('span');
      modEl.className = 'cinema-tally-mod';
      modEl.textContent = parsed.modText;
      tallyBar.appendChild(modEl);
    }
  };

  let mergeSoundFired = false;
  let finaleFired = false;
  let skippedToResult = false;
  let finished = false;
  let rafId = null;
  let lastNow = performance.now();
  const startMs = lastNow;
  let virtualElapsedOffset = 0;
  const timers = [];

  if (statKey === 'STR') playForgeIntroAmbience();
  else if (statKey === 'WIS') playWisClockIntro();

  requestAnimationFrame(() => overlay.classList.add('entered'));

  const cleanup = () => {
    if (finished) return;
    finished = true;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    for (const t of timers) clearTimeout(t);
    window.removeEventListener('resize', resizeCanvas);
    window.removeEventListener('keydown', onKeyDown, true);
    overlay.remove();
    onFireToken?.();
    onDone?.();
  };

  const revealFinale = (isManualSkip = false) => {
    if (finaleFired) return;
    finaleFired = true;
    rebuildAllTallyChips();
    overlay.classList.add('revealed');
    playOutcomeSound(outcomeTier, isCombat, isMonster, statKey);

    if (isManualSkip) {
      timers.push(setTimeout(() => {
        overlay.classList.add('leaving');
        onFireToken?.();
        timers.push(setTimeout(cleanup, 220));
      }, 1250));
    } else if (isCrit) {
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
  };

  const handleSkipAction = () => {
    if (finished) return;
    if (!finaleFired) {
      skippedToResult = true;
      virtualElapsedOffset = finaleStartMs - (performance.now() - startMs) + 120;
      for (const fx of trackFx) {
        for (const f of fx.beatFlags) { f.windup = true; f.hit = true; }
      }
      mergeSoundFired = true;
      revealFinale(true);
      return;
    }
    // Second click / Space / ESC after result is already visible closes immediately
    cleanup();
  };

  const onKeyDown = (e) => {
    if (e.code === 'Space' || e.key === ' ' || e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      handleSkipAction();
    }
  };
  overlay.addEventListener('click', handleSkipAction);
  window.addEventListener('keydown', onKeyDown, true);

  const fireStepEffects = (tr, fx, pane, beat) => {
    const tier = clamp((beat.toVal - 1) / Math.max(1, tr.maxFace - 1), 0, 1);
    const isMax = beat.isMaxStep;
    const isTension = beat.type === 'tension';
    const colors = [meta.primary, meta.accent, meta.light, '#FFFFFF'];

    if (!isTension) {
      fx.badgeText = isMax ? `★ ${beat.toVal} MAX!` : `${meta.symbol} ${beat.toVal}`;
      fx.badgeAlpha = 1.0;
      fx.badgeIsLock = false;
      fx.badgeIsMax = isMax;
      fx.heat = isMax ? 1.5 : 0.7 + tier * 0.55;
      fx.ringStartMs = performance.now() - startMs + virtualElapsedOffset;

      // Escalating concentric rings (1 -> 5!)
      const ringCount = 1 + Math.round(tier * 3.2) + (isMax ? 2 : 0);
      const baseR = Math.min(pane.w, pane.h) * 0.34;
      for (let r = 0; r < ringCount; r += 1) {
        fx.rings.push({
          x: pane.cx, y: pane.cy,
          r0: baseR * (0.16 + r * 0.06),
          r1: baseR * (1.15 + tier * 0.55 + r * 0.16),
          age: -r * 0.045,
          life: 0.52 + tier * 0.25,
          col: r % 2 === 0 ? meta.accent : (isMax ? '#FFFFFF' : meta.primary),
          lw: 2.2 + tier * 3.0,
        });
      }
      const ptCount = Math.round(16 + tier * 64 + (isMax ? 32 : 0));
      spawnPaneBurst(fx, pane.cx, pane.cy, ptCount, colors, 0.75 + tier * 0.65, statKey === 'DEX');
      triggerGlobalFlash(0.22 + tier * 0.32 + (isMax ? 0.22 : 0));

      if (statKey === 'STR') playForgeHammerStrike(beat.toVal, tr.maxFace, true);
      else if (statKey === 'WIS') playWisClockTick(beat.toVal, tr.maxFace);
      else if (statKey === 'DEX') playDexPierceStep(beat.toVal, tr.maxFace);
      else if (statKey === 'CON') playConChainBreak(beat.toVal, tr.maxFace);
      else if (statKey === 'INT') playIntRingLock(beat.toVal, tr.maxFace);
      else if (statKey === 'CHA') playChaSpotlightOn(beat.toVal, tr.maxFace);
    } else {
      // Stop fake-tension ("n < 6")
      fx.badgeText = `확정 · ${beat.toVal}`;
      fx.badgeAlpha = 1.0;
      fx.badgeIsLock = true;
      fx.badgeIsMax = false;
      fx.heat = 0.75;
      fx.ringStartMs = performance.now() - startMs + virtualElapsedOffset;

      spawnPaneBurst(fx, pane.cx, pane.cy, 24, ['#CBD5E1', meta.accent, '#FFFFFF'], 0.8, false);
      fx.rings.push({
        x: pane.cx, y: pane.cy,
        r0: 14, r1: Math.min(pane.w, pane.h) * 0.36,
        age: 0, life: 0.42, col: '#E2E8F0', lw: 3.0,
      });

      if (statKey === 'STR') playForgeHammerStrike(beat.toVal, tr.maxFace, false);
      else if (statKey === 'WIS') playWisClockLockStall(beat.toVal, tr.maxFace);
      else if (statKey === 'DEX') playDexArrowDeflect(beat.toVal);
      else if (statKey === 'CON') playConChainStrain(beat.toVal);
      else if (statKey === 'INT') playIntRingJam(beat.toVal);
      else if (statKey === 'CHA') playChaSpotlightFizzle(beat.toVal);
    }
  };

  const renderFrame = (nowMs) => {
    if (finished) return;
    const dtSec = Math.min(0.05, Math.max(0.001, (nowMs - lastNow) / 1000));
    lastNow = nowMs;
    const elapsed = (nowMs - startMs) + virtualElapsedOffset;
    const sec = elapsed / 1000;

    const layout = computeSplitLayout(viewW, viewH, N);
    const inMerge = elapsed >= mergeStartMs && elapsed < finaleStartMs;
    const inFinale = elapsed >= finaleStartMs;

    if (counterEl) {
      counterEl.textContent = inFinale ? `${meta.symbol} RESULT` : (inMerge ? `${meta.symbol} CONVERGE` : `${meta.symbol} ${meta.title}`);
    }

    // Clear full viewport
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx2d.fillStyle = meta.bg1;
    ctx2d.fillRect(0, 0, viewW, viewH);

    const trackStates = tracks.map((tr) => sampleStatTrackState(tr, elapsed));

    // Process beat audio/particle triggers per track
    for (let i = 0; i < N; i += 1) {
      const tr = tracks[i];
      const fx = trackFx[i];
      const pane = layout.panes[i];
      fx.heat = Math.max(0, fx.heat - dtSec * 1.45);
      fx.badgeAlpha = Math.max(0, fx.badgeAlpha - dtSec * 1.15);
      fx.ringProg = fx.ringStartMs > -5000 ? clamp((elapsed - fx.ringStartMs) / 680, 0, 1) : -1;

      if (!skippedToResult) {
        for (let bi = 0; bi < tr.beats.length; bi += 1) {
          const b = tr.beats[bi];
          const bf = fx.beatFlags[bi];
          if (statKey === 'STR' && elapsed >= b.startMs && !bf.windup) {
            bf.windup = true;
            playForgeHammerWindup(b.fromVal, tr.maxFace);
          }
          const hitDelay = statKey === 'STR'
            ? b.durMs * 0.52
            : (b.type === 'tension' ? (statKey === 'WIS' ? 80 : b.durMs * 0.22) : 0);
          if (elapsed >= b.startMs + hitDelay && !bf.hit) {
            bf.hit = true;
            fireStepEffects(tr, fx, pane, b);
          }
        }
      }

      // Render each split pane clipped cleanly to its own viewport slice
      const st = trackStates[i];
      const shX = st.shakeAmp > 0.1 ? Math.sin(sec * 82 + i * 2.1) * st.shakeAmp : 0;
      const shY = st.shakeAmp > 0.1 ? Math.cos(sec * 71 + i * 1.7) * st.shakeAmp * 0.85 : 0;

      ctx2d.save();
      ctx2d.beginPath();
      ctx2d.rect(pane.x, pane.y, pane.w, pane.h);
      ctx2d.clip();
      ctx2d.translate(shX, shY);

      if (statKey === 'STR') renderStrPane(ctx2d, pane, tr, st, fx, sec);
      else if (statKey === 'WIS') renderWisPane(ctx2d, pane, tr, st, fx, sec);
      else if (statKey === 'DEX') renderDexPane(ctx2d, pane, tr, st, fx, sec);
      else if (statKey === 'CON') renderConPane(ctx2d, pane, tr, st, fx, sec);
      else if (statKey === 'INT') renderIntPane(ctx2d, pane, tr, st, fx, sec);
      else if (statKey === 'CHA') renderChaPane(ctx2d, pane, tr, st, fx, sec);

      // Update & draw pane-local shock rings
      for (let ri = fx.rings.length - 1; ri >= 0; ri -= 1) {
        const sr = fx.rings[ri];
        sr.age += dtSec;
        if (sr.age >= sr.life) { fx.rings.splice(ri, 1); continue; }
        if (sr.age < 0) continue;
        const u = sr.age / sr.life;
        ctx2d.save();
        ctx2d.globalAlpha = (1 - u) * 0.85;
        ctx2d.strokeStyle = sr.col;
        ctx2d.lineWidth = sr.lw * (1 - u * 0.5);
        ctx2d.beginPath();
        ctx2d.arc(sr.x, sr.y, lerp(sr.r0, sr.r1, easeOutCubic(u)), 0, FULL_CIRCLE);
        ctx2d.stroke();
        ctx2d.restore();
      }

      // Update & draw pane-local particles / glass shards
      for (let pi = fx.particles.length - 1; pi >= 0; pi -= 1) {
        const pt = fx.particles[pi];
        pt.age += dtSec;
        if (pt.age >= pt.life) { fx.particles.splice(pi, 1); continue; }
        if (statKey === 'STR') pt.vy += 680 * dtSec;
        else { pt.vx *= 0.96; pt.vy *= 0.96; }
        pt.x += pt.vx * dtSec;
        pt.y += pt.vy * dtSec;
        pt.rot += pt.vrot * dtSec;
        const a = 1 - pt.age / pt.life;
        ctx2d.save();
        ctx2d.globalAlpha = a;
        ctx2d.fillStyle = pt.col;
        if (pt.isShard) {
          ctx2d.translate(pt.x, pt.y);
          ctx2d.rotate(pt.rot);
          ctx2d.beginPath();
          ctx2d.moveTo(0, -pt.r);
          ctx2d.lineTo(pt.r * 0.7, pt.r * 0.6);
          ctx2d.lineTo(-pt.r * 0.8, pt.r * 0.35);
          ctx2d.closePath();
          ctx2d.fill();
        } else {
          ctx2d.beginPath();
          ctx2d.arc(pt.x, pt.y, pt.r * (0.4 + 0.6 * a), 0, FULL_CIRCLE);
          ctx2d.fill();
        }
        ctx2d.restore();
      }

      // Dim finished non-MAX pane slightly while the other track is still climbing asymmetrically!
      const otherStillActive = trackStates.some((os, oi) => oi !== i && !os.isLocked);
      if (st.isLocked && otherStillActive && !st.isMaxFinale) {
        ctx2d.fillStyle = 'rgba(0, 0, 0, 0.24)';
        ctx2d.fillRect(pane.x, pane.y, pane.w, pane.h);
      }

      // Floating pane step / lock badge (lower-center of pane, hidden once merged into finale)
      if (!inFinale && (fx.badgeAlpha > 0.04 || st.isLocked)) {
        const label = st.isLocked ? (st.isMaxFinale ? `★ ${tr.targetVal} MAX` : `확정 · ${tr.targetVal}`) : fx.badgeText;
        const alpha = st.isLocked ? 0.94 : Math.min(1, fx.badgeAlpha * 1.4);
        const by = pane.y + Math.min(pane.h - 104, pane.h * 0.875);
        ctx2d.save();
        ctx2d.globalAlpha = alpha;
        ctx2d.font = '800 15px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
        const tw = ctx2d.measureText(label).width + 26;
        drawRoundedRect(ctx2d, pane.cx - tw * 0.5, by - 16, tw, 32, 16);
        ctx2d.fillStyle = st.isMaxFinale ? 'rgba(20, 24, 38, 0.90)' : 'rgba(10, 12, 20, 0.86)';
        ctx2d.fill();
        ctx2d.strokeStyle = st.isMaxFinale ? '#FFF59D' : (fx.badgeIsLock ? '#CBD5E1' : meta.accent);
        ctx2d.lineWidth = 1.8;
        ctx2d.stroke();
        ctx2d.fillStyle = '#FFFFFF';
        ctx2d.textAlign = 'center';
        ctx2d.textBaseline = 'middle';
        ctx2d.fillText(label, pane.cx, by);
        ctx2d.restore();
      }

      // Corner track label (`DIE 1` top-left, `DIE 2` top-right in horizontal split so top HUD stays completely clear!)
      if (N > 1 && !inFinale) {
        const isRightPane = layout.orientation === 'horizontal' && i === 1;
        ctx2d.save();
        ctx2d.font = '800 12px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx2d.fillStyle = 'rgba(255, 255, 255, 0.56)';
        ctx2d.textAlign = isRightPane ? 'right' : 'left';
        ctx2d.textBaseline = 'middle';
        const lx = isRightPane ? (pane.x + pane.w - 20) : (pane.x + 20);
        const ly = pane.y + (layout.orientation === 'vertical' && i === 1 ? 22 : 94);
        ctx2d.fillText(`DIE ${i + 1}`, lx, ly);
        ctx2d.restore();
      }

      ctx2d.restore();
    }

    // Glowing split-screen divider seam (dissolves during convergence merge!)
    if (N > 1 && !inFinale) {
      const divAlpha = inMerge ? (1 - easeOutCubic((elapsed - mergeStartMs) / mergeDurMs)) : 0.92;
      ctx2d.save();
      ctx2d.globalAlpha = divAlpha;
      ctx2d.strokeStyle = meta.accent;
      ctx2d.shadowColor = meta.primary;
      ctx2d.shadowBlur = 16;
      ctx2d.lineWidth = 3;
      if (layout.orientation === 'horizontal') {
        ctx2d.beginPath();
        ctx2d.moveTo(viewW * 0.5, 0);
        ctx2d.lineTo(viewW * 0.5, viewH);
        ctx2d.stroke();
      } else if (layout.orientation === 'vertical') {
        ctx2d.beginPath();
        ctx2d.moveTo(0, viewH * 0.5);
        ctx2d.lineTo(viewW, viewH * 0.5);
        ctx2d.stroke();
      } else {
        ctx2d.beginPath();
        ctx2d.moveTo(viewW * 0.5, 0);
        ctx2d.lineTo(viewW * 0.5, viewH);
        ctx2d.moveTo(0, viewH * 0.5);
        ctx2d.lineTo(viewW, viewH * 0.5);
        ctx2d.stroke();
      }
      ctx2d.restore();
    }

    // Center Convergence Merge Animation (orbs streak from each split pane -> center fusion!)
    if (inMerge) {
      if (!mergeSoundFired) {
        mergeSoundFired = true;
        playCutsceneMergeBurst(outcomeTier, statKey);
      }
      const mu = clamp((elapsed - mergeStartMs) / Math.max(1, mergeDurMs), 0, 1);
      const emu = easeInOutCubic(mu);
      const targetX = viewW * 0.5;
      const targetY = viewH * 0.52;

      ctx2d.save();
      ctx2d.globalCompositeOperation = 'lighter';
      for (let i = 0; i < N; i += 1) {
        const pRect = layout.panes[i];
        const ox = lerp(pRect.cx, targetX, emu);
        const oy = lerp(pRect.cy, targetY, emu);
        const orbR = lerp(34, 18, emu);
        const g = ctx2d.createRadialGradient(ox, oy, 2, ox, oy, orbR * 2.2);
        g.addColorStop(0, '#FFFFFF');
        g.addColorStop(0.35, meta.accent);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx2d.fillStyle = g;
        ctx2d.beginPath();
        ctx2d.arc(ox, oy, orbR * 2.2, 0, FULL_CIRCLE);
        ctx2d.fill();

        // Trailing energy beam
        ctx2d.strokeStyle = meta.accent;
        ctx2d.lineWidth = 5 * (1 - mu * 0.5);
        ctx2d.beginPath();
        ctx2d.moveTo(lerp(pRect.cx, ox, 0.35), lerp(pRect.cy, oy, 0.35));
        ctx2d.lineTo(ox, oy);
        ctx2d.stroke();
      }
      if (mu > 0.78) {
        const bu = (mu - 0.78) / 0.22;
        ctx2d.fillStyle = `rgba(255, 255, 255, ${bu * 0.52})`;
        ctx2d.beginPath();
        ctx2d.arc(targetX, targetY, bu * Math.min(viewW, viewH) * 0.55, 0, FULL_CIRCLE);
        ctx2d.fill();
      }
      ctx2d.restore();
    }

    if (inFinale && !finaleFired) {
      triggerGlobalFlash(0.50);
      revealFinale(false);
    }

    rafId = requestAnimationFrame(renderFrame);
  };

  rafId = requestAnimationFrame(renderFrame);
  return { cancel: cleanup };
}
