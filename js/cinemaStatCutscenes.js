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
  playDexBowDraw,
  playDexArrowRelease,
  playDexArrowThud,
  playConChainBreak,
  playConChainStrain,
  playIntRingLock,
  playIntRingJam,
  playChaSpotlightOn,
  playChaSpotlightFizzle,
  playCutsceneMergeBurst,
  playOutcomeSound,
} from './soundFx.js?v=vtt21';

// ============================================================================
// ADJUSTABLE TIMING CONSTANTS & STAT METADATA (NODE-SAFE EXPORTS)
// ============================================================================
export const WIS_STEP_INTERVAL_MS = 1500; // Adjustable WIS clock tick cadence (~1.5s)

export const STAT_TIMING = {
  STR: { introMs: 360, holdStartMs: 360, stepMs: 720, tensionMs: 820, maxFinaleMs: 920, confirmMs: 560, transitionMs: 260, staggerMs: 130 },
  WIS: { introMs: 360, holdStartMs: 620, stepMs: WIS_STEP_INTERVAL_MS, animStepMs: 560, tensionMs: 760, maxFinaleMs: 960, confirmMs: 560, transitionMs: 260, staggerMs: 160 },
  DEX: { introMs: 340, holdStartMs: 340, stepMs: 460, tensionMs: 960, maxFinaleMs: 980, confirmMs: 620, transitionMs: 260, staggerMs: 110 },
  CON: { introMs: 360, holdStartMs: 380, stepMs: 640, tensionMs: 820, maxFinaleMs: 940, confirmMs: 560, transitionMs: 260, staggerMs: 140 },
  INT: { introMs: 340, holdStartMs: 360, stepMs: 540, tensionMs: 760, maxFinaleMs: 900, confirmMs: 540, transitionMs: 260, staggerMs: 130 },
  CHA: { introMs: 360, holdStartMs: 380, stepMs: 560, tensionMs: 780, maxFinaleMs: 920, confirmMs: 540, transitionMs: 260, staggerMs: 140 },
};

export const STAT_META = {
  STR: { primary: '#C84B28', accent: '#E88A38', light: '#FFE0B2', bg0: '#1c0f0a', bg1: '#070403', title: '대장간 강화', symbol: '⚒' },
  WIS: { primary: '#8E24AA', accent: '#CE93D8', light: '#F3E5F5', bg0: '#190a29', bg1: '#05030a', title: '마법진 시계', symbol: '👁' },
  DEX: { primary: '#2E7D32', accent: '#A5D6A7', light: '#F5EFE0', bg0: '#17130d', bg1: '#080604', title: '궁술 과녁', symbol: '◎' },
  CON: { primary: '#B4691E', accent: '#D8A352', light: '#F5E6CC', bg0: '#18110b', bg1: '#070504', title: '사슬 해제', symbol: '🛡' },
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

/**
 * Pure deterministic sequential manual-click session builder (Node-safe).
 * Plays 1 die at a time full-screen centered; every step is triggered manually by click / Space / Enter
 * with strict Input Lock during animations.
 */
export function createSequentialStatSession(statKey = 'STR', diceList = [], sides = 6) {
  const key = STAT_TIMING[statKey] ? statKey : 'STR';
  const cfg = STAT_TIMING[key];
  const safeList = diceList.length > 0 ? diceList.slice(0, 4) : [{ value: 1, kept: true }];
  const maxFace = Math.max(2, Math.round(Number(sides) || 6));
  const baseStepDur = cfg.animStepMs || cfg.stepMs;
  const effStepMs = maxFace <= 6 ? baseStepDur : Math.round(Math.max(220, baseStepDur * (6 / maxFace)));

  const dicePlans = safeList.map((d, idx) => {
    const rawVal = Math.round(Number(d?.value) || 1);
    const targetVal = clamp(rawVal, 1, Math.max(maxFace, rawVal));
    const isMaxRoll = targetVal >= maxFace;
    const steps = [];

    for (let stepVal = 2; stepVal <= targetVal; stepVal += 1) {
      const isMaxStep = isMaxRoll && stepVal === targetVal;
      steps.push({
        index: steps.length,
        type: 'advance',
        fromVal: stepVal - 1,
        toVal: stepVal,
        isMaxStep,
        durMs: isMaxStep ? Math.max(effStepMs, cfg.maxFinaleMs) : effStepMs,
      });
    }

    if (!isMaxRoll) {
      steps.push({
        index: steps.length,
        type: 'tension',
        fromVal: targetVal,
        toVal: targetVal,
        isMaxStep: false,
        durMs: cfg.tensionMs,
      });
    }

    return {
      idx,
      statKey: key,
      targetVal,
      kept: d?.kept !== false,
      maxFace,
      isMaxRoll,
      currentVal: 1,
      confirmed: false,
      maxStartMs: null,
      steps,
    };
  });

  return {
    statKey: key,
    cfg,
    dicePlans,
    activeDieIdx: 0,
    stepIdx: -1,
    activeStep: null,
    phase: 'intro', // intro -> waiting -> animating -> die_confirm -> transition -> merge -> finale
    phaseStartMs: 0,
    stepStartMs: 0,
    confirmedDice: [],
    mergeDurMs: dicePlans.length > 1 ? 460 : 220,
    stepFlags: { windup: false, hit: false, release: false, thud: false },
  };
}

/**
 * Attempts to trigger the next manual action step.
 * Enforces strict Input Lock: ignores input unless session.phase === 'waiting'.
 */
export function triggerNextStep(session, nowMs = 0) {
  if (!session || session.phase !== 'waiting') {
    return { accepted: false, reason: 'input_locked' };
  }
  const die = session.dicePlans[session.activeDieIdx];
  if (!die) return { accepted: false, reason: 'no_active_die' };
  const nextIdx = session.stepIdx + 1;
  if (nextIdx >= die.steps.length) {
    return { accepted: false, reason: 'no_more_steps' };
  }
  const step = die.steps[nextIdx];
  session.stepIdx = nextIdx;
  session.activeStep = step;
  session.phase = 'animating';
  session.phaseStartMs = nowMs;
  session.stepStartMs = nowMs;
  session.stepFlags = { windup: false, hit: false, release: false, thud: false };
  return { accepted: true, step, dieIdx: session.activeDieIdx, die };
}

/**
 * Advances non-interactive phase transitions (intro -> waiting, animation end -> waiting / die_confirm,
 * die_confirm -> transition -> next die, last die -> merge -> finale).
 */
export function advanceSessionState(session, nowMs = 0) {
  const events = [];
  if (!session) return events;
  const die = session.dicePlans[session.activeDieIdx];
  const cfg = session.cfg;

  if (session.phase === 'intro') {
    if (nowMs - session.phaseStartMs >= cfg.introMs) {
      session.phase = 'waiting';
      session.phaseStartMs = nowMs;
      events.push({ type: 'waiting', dieIdx: session.activeDieIdx });
    }
  } else if (session.phase === 'animating' && session.activeStep && die) {
    const step = session.activeStep;
    const elapsed = nowMs - session.stepStartMs;
    if (step.isMaxStep && die.maxStartMs === null) {
      const sw = session.statKey === 'STR' ? 0.52 : 0.0;
      if (elapsed >= step.durMs * sw) {
        die.maxStartMs = session.stepStartMs + step.durMs * sw;
      }
    }
    if (elapsed >= step.durMs) {
      die.currentVal = step.toVal;
      if (session.stepIdx < die.steps.length - 1) {
        session.phase = 'waiting';
        session.phaseStartMs = nowMs;
        session.activeStep = null;
        events.push({ type: 'waiting', dieIdx: session.activeDieIdx });
      } else {
        die.confirmed = true;
        session.confirmedDice.push({
          idx: die.idx,
          value: die.targetVal,
          kept: die.kept,
          isMax: die.isMaxRoll,
        });
        session.phase = 'die_confirm';
        session.phaseStartMs = nowMs;
        events.push({ type: 'die_confirmed', dieIdx: session.activeDieIdx, die });
      }
    }
  } else if (session.phase === 'die_confirm' && die) {
    const holdMs = die.isMaxRoll ? Math.round((cfg.confirmMs || 560) * 1.25) : (cfg.confirmMs || 560);
    if (nowMs - session.phaseStartMs >= holdMs) {
      if (session.activeDieIdx < session.dicePlans.length - 1) {
        session.phase = 'transition';
        session.phaseStartMs = nowMs;
        events.push({ type: 'transition', fromIdx: session.activeDieIdx, toIdx: session.activeDieIdx + 1 });
      } else {
        session.phase = 'merge';
        session.phaseStartMs = nowMs;
        events.push({ type: 'merge' });
      }
    }
  } else if (session.phase === 'transition') {
    if (nowMs - session.phaseStartMs >= (cfg.transitionMs || 260)) {
      session.activeDieIdx += 1;
      session.stepIdx = -1;
      session.activeStep = null;
      session.phase = 'waiting';
      session.phaseStartMs = nowMs;
      events.push({ type: 'next_die', dieIdx: session.activeDieIdx });
    }
  } else if (session.phase === 'merge') {
    if (nowMs - session.phaseStartMs >= session.mergeDurMs) {
      session.phase = 'finale';
      session.phaseStartMs = nowMs;
      events.push({ type: 'finale' });
    }
  }

  return events;
}

/**
 * Samples the active die's rendering state object (compatible with all 6 stat renderers).
 */
export function sampleSequentialTrackState(session, nowMs = 0) {
  const die = session.dicePlans[session.activeDieIdx] || session.dicePlans[session.dicePlans.length - 1];
  const maxFace = Math.max(2, die?.maxFace || 6);
  const tierOf = (v) => clamp((v - 1) / Math.max(1, maxFace - 1), 0, 1);

  let displayVal = die?.currentVal || 1;
  let stepVal = displayVal;
  let beatType = null;
  let beatU = 0;
  let beatElapsedMs = 0;
  let isMaxFinale = Boolean(die?.isMaxRoll && die?.confirmed);
  let maxElapsedMs = die?.maxStartMs !== null ? Math.max(0, nowMs - die.maxStartMs) : 0;
  let isLocked = Boolean(die?.confirmed);
  let shakeAmp = 0;

  if (session.phase === 'animating' && session.activeStep) {
    const b = session.activeStep;
    const dt = Math.max(0, nowMs - session.stepStartMs);
    const u = clamp(dt / Math.max(1, b.durMs), 0, 1);
    beatType = b.type;
    beatU = u;
    beatElapsedMs = dt;

    if (b.type === 'advance') {
      stepVal = b.toVal;
      const swapThreshold = session.statKey === 'STR' ? 0.52 : 0.0;
      displayVal = u >= swapThreshold ? b.toVal : b.fromVal;
      const tier = tierOf(b.toVal);

      if (b.isMaxStep) {
        if (u >= swapThreshold) {
          isMaxFinale = true;
          maxElapsedMs = Math.max(0, dt - b.durMs * swapThreshold);
          isLocked = u >= 0.92;
          const shakeStart = session.statKey === 'DEX' ? b.durMs * 0.46 : b.durMs * swapThreshold;
          const shDt = dt - shakeStart;
          if (shDt >= 0) {
            shakeAmp = (14 + 6 * tier) * Math.exp(-shDt / 220);
          }
        }
      } else {
        const hitDt = dt - b.durMs * swapThreshold;
        if (hitDt >= 0 && hitDt < 460) {
          const baseAmp = session.statKey === 'DEX' ? (1.8 + tier * 3.8) : (3.5 + tier * 13.5);
          shakeAmp = baseAmp * Math.exp(-hitDt / 130);
        }
      }
    } else if (b.type === 'tension') {
      stepVal = b.toVal;
      displayVal = b.toVal;
      isLocked = u >= 0.88;
      const impactU = session.statKey === 'STR' ? 0.52 : (session.statKey === 'WIS' ? 0.08 : (session.statKey === 'DEX' ? 0.52 : 0.22));
      const hitDt = dt - b.durMs * impactU;
      if (hitDt >= 0 && hitDt < 480) {
        shakeAmp = (7.0 + tierOf(b.toVal) * 5.0) * Math.exp(-hitDt / 135);
      }
    }
  } else if (die?.confirmed) {
    displayVal = die.targetVal;
    stepVal = die.targetVal;
    isLocked = true;
    isMaxFinale = die.isMaxRoll;
    if (die.isMaxRoll && die.maxStartMs !== null) {
      maxElapsedMs = Math.max(0, nowMs - die.maxStartMs);
    }
  }

  return {
    phase: session.phase,
    waitingForClick: session.phase === 'waiting',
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
// 1. STR — 중세 대장간 강화 (낡은 철제 모루·망치, 어두운 용광로 불빛, 주황빛 불티)
// ============================================================================
const STR_HEAT_PALS = [
  { bg0: '#19181b', bg1: '#2d2a30', top: '#3c3940', edge: '#6d5849', num: '#e7d7c4', glow: '#b8561e' }, // 1 cold wrought iron
  { bg0: '#291511', bg1: '#4d2318', top: '#632c1d', edge: '#9e3e20', num: '#f5dcc0', glow: '#c84b28' }, // 2 dull cherry iron
  { bg0: '#3d190f', bg1: '#752f16', top: '#943b1b', edge: '#c85a24', num: '#ffebd0', glow: '#d96626' }, // 3 forged red-orange
  { bg0: '#4a210c', bg1: '#944314', top: '#b85819', edge: '#e07b28', num: '#fff5e0', glow: '#e88a38' }, // 4 heated forge orange
  { bg0: '#5a2d0b', bg1: '#b85d14', top: '#db791c', edge: '#f0a846', num: '#fffaf0', glow: '#f0a846' }, // 5 incandescent amber
  { bg0: '#6e3c0e', bg1: '#d97b1e', top: '#f0a846', edge: '#ffe6b3', num: '#ffffff', glow: '#ffd180' }, // 6 MAX masterwork iron
];

function renderStrPane(ctx, pane, track, st, fx, sec) {
  const { x, y, w, h } = pane;
  const cx = x + w * 0.5;
  const unit = Math.min(w * 0.145, h * 0.145);
  const anvilTopY = y + h * 0.69;
  const dieSize = unit * 1.44;
  const heat = fx.heat || 0;

  // Soot-darkened medieval stone/brick forge wall with warm furnace firelight
  const fRad = Math.min(w * 0.28, h * 0.28);
  const fBot = anvilTopY + unit * 0.12;
  const fTop = Math.max(y + h * 0.15, fBot - fRad * 1.52);

  const wallGrad = ctx.createRadialGradient(cx, fBot - fRad * 0.45, fRad * 0.12, cx, y + h * 0.52, Math.max(w, h) * 0.72);
  wallGrad.addColorStop(0, `rgba(${96 + Math.round(heat * 48)}, ${38 + Math.round(heat * 22)}, 18, 1)`);
  wallGrad.addColorStop(0.38, '#1e110c');
  wallGrad.addColorStop(0.76, '#110a08');
  wallGrad.addColorStop(1, '#060403');
  ctx.fillStyle = wallGrad;
  ctx.fillRect(x, y, w, h);

  // Weathered masonry brick joints
  const bh = Math.max(28, Math.round(unit * 0.52));
  const bw = bh * 2.1;
  ctx.strokeStyle = 'rgba(0,0,0,0.58)';
  ctx.lineWidth = 1.8;
  for (let row = 0; row * bh < h * 0.74; row += 1) {
    const ry = y + row * bh;
    const off = (row % 2) * (bw * 0.5);
    for (let rx = x - bw; rx < x + w + bw; rx += bw) {
      ctx.strokeRect(rx + off, ry, bw, bh);
    }
  }

  // Heavy stone-arched hearth & furnace interior
  const fPad = fRad * 0.18;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx - fRad - fPad, fBot);
  ctx.lineTo(cx - fRad - fPad, fTop + fRad);
  ctx.arc(cx, fTop + fRad, fRad + fPad, Math.PI, 0, false);
  ctx.lineTo(cx + fRad + fPad, fBot);
  ctx.closePath();
  ctx.fillStyle = '#181210';
  ctx.fill();
  ctx.strokeStyle = '#3b241a';
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx - fRad, fBot);
  ctx.lineTo(cx - fRad, fTop + fRad);
  ctx.arc(cx, fTop + fRad, fRad, Math.PI, 0, false);
  ctx.lineTo(cx + fRad, fBot);
  ctx.closePath();
  ctx.clip();

  const flicker = 0.88 + 0.12 * Math.sin(sec * 8.2 + track.idx * 2.1);
  const fg = ctx.createRadialGradient(cx, fBot - 8, fRad * 0.08, cx, fBot - fRad * 0.35, fRad * 1.42);
  fg.addColorStop(0, '#FFF3D1');
  fg.addColorStop(0.24, '#F0A846');
  fg.addColorStop(0.54, '#C84B28');
  fg.addColorStop(0.84, '#5E1810');
  fg.addColorStop(1, '#1A0706');
  ctx.fillStyle = fg;
  ctx.fillRect(cx - fRad, fTop, fRad * 2, fBot - fTop + 10);

  if (heat > 0.05 || st.isMaxFinale) {
    ctx.fillStyle = `rgba(255, 224, 168, ${Math.min(0.36, (heat + (st.isMaxFinale ? 0.35 : 0)) * 0.24)})`;
    ctx.fillRect(cx - fRad, fTop, fRad * 2, fBot - fTop + 10);
  }

  // Natural hearth flames + dark glowing coals + iron grate bars
  for (let i = -2; i <= 2; i += 1) {
    const flx = cx + i * fRad * 0.28 + Math.sin(sec * 6.5 + i * 2) * 5;
    const flh = fRad * (0.58 + 0.22 * flicker);
    ctx.fillStyle = 'rgba(255, 214, 150, 0.26)';
    ctx.beginPath();
    ctx.ellipse(flx, fBot - flh * 0.34, fRad * 0.15, flh * 0.50, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(16, 7, 5, 0.90)';
  ctx.beginPath();
  ctx.moveTo(cx - fRad, fBot + 6);
  for (let sx = -fRad; sx <= fRad; sx += 18) {
    ctx.lineTo(cx + sx, fBot - 10 - Math.abs(Math.sin(sx * 0.08) * 15));
  }
  ctx.lineTo(cx + fRad, fBot + 6);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = 'rgba(18, 10, 8, 0.78)';
  for (const gx of [-0.46, 0.46]) ctx.fillRect(cx + gx * fRad - 4, fTop, 8, fBot - fTop);
  ctx.fillRect(cx - fRad, fBot - fRad * 0.38, fRad * 2, 7);
  ctx.restore();

  // Dark dirt/stone forge floor below anvil
  ctx.fillStyle = '#0e0806';
  ctx.fillRect(x, anvilTopY + unit * 0.15, w, h);

  // Weathered Heavy Iron Anvil + Banded Oak Stump
  const halfW = unit * 2.15;
  ctx.fillStyle = '#24140c';
  ctx.fillRect(cx - unit * 1.18, anvilTopY + unit * 1.05, unit * 2.36, h);
  ctx.fillStyle = '#4a3222';
  ctx.fillRect(cx - unit * 1.24, anvilTopY + unit * 1.32, unit * 2.48, unit * 0.14);
  ctx.strokeStyle = '#140c08';
  ctx.lineWidth = 2;
  ctx.strokeRect(cx - unit * 1.24, anvilTopY + unit * 1.32, unit * 2.48, unit * 0.14);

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
  anvG.addColorStop(0, '#3e3a3f');
  anvG.addColorStop(0.28, '#232025');
  anvG.addColorStop(1, '#111014');
  ctx.fillStyle = anvG;
  ctx.fill();
  ctx.strokeStyle = heat > 0.12 ? 'rgba(232, 138, 56, 0.72)' : 'rgba(130, 92, 68, 0.38)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Warm firelight sheen along hammered anvil face
  ctx.fillStyle = `rgba(235, 165, 85, ${0.26 + heat * 0.38})`;
  ctx.fillRect(cx - halfW * 0.68, anvilTopY, halfW * 1.60, Math.max(4, unit * 0.07));
  ctx.restore();

  // Subtle heated air shock ring on anvil strike (no harsh neon)
  if (fx.ringProg >= 0 && fx.ringProg < 1) {
    const a = (1 - fx.ringProg) * 0.56;
    ctx.save();
    ctx.strokeStyle = st.isMaxFinale ? `rgba(255, 224, 150, ${a})` : `rgba(232, 138, 56, ${a})`;
    ctx.lineWidth = Math.max(1.5, 4 * (1 - fx.ringProg * 0.6));
    ctx.beginPath();
    ctx.ellipse(cx, anvilTopY + 3, unit * (0.55 + easeOutCubic(fx.ringProg) * 2.1), unit * (0.12 + easeOutCubic(fx.ringProg) * 0.18), 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Uniform-Face Forged Iron Die (EVERY face shows the exact same number!)
  let squashY = 1.0;
  if ((st.beatType === 'advance' || st.beatType === 'tension') && st.beatU >= 0.52 && st.beatU < 0.80) {
    const sq = (st.beatU - 0.52) / 0.28;
    squashY = 1.0 - 0.15 * Math.exp(-sq * 7) * Math.cos(sq * 18);
  }
  const pIdx = clamp(Math.round(st.tierNorm * (STR_HEAT_PALS.length - 1)), 0, STR_HEAT_PALS.length - 1);
  const pal = STR_HEAT_PALS[pIdx];
  const dw = dieSize * (squashY < 0.99 ? 1 + (1 - squashY) * 0.36 : 1);
  const dh = dieSize * squashY;
  const dx0 = cx - dw * 0.5;
  const dy0 = anvilTopY + 2 - dh;
  const corner = dieSize * 0.12;

  // Quench steam wisps during unchanged stop-tension lift
  if (st.beatType === 'tension' && st.beatU >= 0.56) {
    const su = (st.beatU - 0.56) / 0.44;
    ctx.save();
    for (let s = -2; s <= 2; s += 1) {
      const sx = cx + s * dieSize * 0.24 + Math.sin(sec * 6 + s) * 8;
      const sy = dy0 - su * unit * 1.15 - Math.abs(s) * 8;
      ctx.fillStyle = `rgba(195, 200, 208, ${(1 - su) * 0.26})`;
      ctx.beginPath();
      ctx.arc(sx, sy, unit * (0.20 + su * 0.28), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Warm incandescent heat aura on MAX 6
  if (st.isMaxFinale) {
    const pulse = 0.85 + 0.15 * Math.sin(sec * 10);
    const mg = ctx.createRadialGradient(cx, dy0 + dh * 0.5, dieSize * 0.18, cx, dy0 + dh * 0.5, dieSize * 1.45);
    mg.addColorStop(0, `rgba(255, 232, 180, ${0.42 * pulse})`);
    mg.addColorStop(0.45, `rgba(220, 110, 35, ${0.24 * pulse})`);
    mg.addColorStop(1, 'rgba(180, 60, 20, 0)');
    ctx.fillStyle = mg;
    ctx.beginPath();
    ctx.arc(cx, dy0 + dh * 0.5, dieSize * 1.45, 0, Math.PI * 2);
    ctx.fill();
  }

  // Die top bevel face
  ctx.save();
  ctx.shadowColor = pal.glow;
  ctx.shadowBlur = dieSize * (0.06 + st.tierNorm * 0.16);
  const depthY = dieSize * 0.15;
  ctx.fillStyle = pal.top;
  ctx.beginPath();
  ctx.moveTo(dx0 + corner * 0.5, dy0);
  ctx.lineTo(dx0 + dw * 0.14, dy0 - depthY);
  ctx.lineTo(dx0 + dw - dw * 0.14, dy0 - depthY);
  ctx.lineTo(dx0 + dw - corner * 0.5, dy0);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = pal.edge;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Main forged iron front face
  const faceG = ctx.createRadialGradient(cx - dw * 0.14, dy0 + dh * 0.25, dieSize * 0.06, cx, dy0 + dh * 0.5, dieSize * 0.80);
  faceG.addColorStop(0, pal.bg1);
  faceG.addColorStop(0.76, pal.bg0);
  faceG.addColorStop(1, '#090605');
  drawRoundedRect(ctx, dx0, dy0, dw, dh, corner);
  ctx.fillStyle = faceG;
  ctx.fill();
  ctx.strokeStyle = pal.edge;
  ctx.lineWidth = Math.max(2.2, dieSize * 0.028);
  ctx.stroke();
  ctx.shadowBlur = 0;

  // Chiseled inner bevel & forged numeral
  const ins = dieSize * 0.11;
  drawRoundedRect(ctx, dx0 + ins, dy0 + ins, dw - ins * 2, dh - ins * 2, corner * 0.5);
  ctx.strokeStyle = pal.edge;
  ctx.globalAlpha = 0.35 + st.tierNorm * 0.40;
  ctx.lineWidth = Math.max(1.4, dieSize * 0.015);
  ctx.stroke();
  ctx.globalAlpha = 1;

  const txt = String(st.displayVal);
  ctx.font = `900 ${Math.round(dieSize * (txt.length >= 2 ? 0.48 : 0.62))}px Georgia, "Times New Roman", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = pal.glow;
  ctx.shadowBlur = dieSize * (0.04 + st.tierNorm * 0.12);
  ctx.fillStyle = 'rgba(0,0,0,0.92)';
  ctx.fillText(txt, cx + 3, dy0 + dh * 0.52 + 4);
  ctx.fillStyle = pal.num;
  ctx.strokeStyle = pal.edge;
  ctx.lineWidth = Math.max(2.0, dieSize * 0.018);
  ctx.strokeText(txt, cx, dy0 + dh * 0.51);
  ctx.fillText(txt, cx, dy0 + dh * 0.51);
  ctx.restore();

  // Heavy Medieval Blacksmith Sledgehammer swinging down to cover the die, then lifting!
  if (st.beatType === 'advance' || st.beatType === 'tension') {
    const u = st.beatU;
    let hy = y - h * 0.5;
    let hAngle = -0.08;
    let scale = 1.0;
    let blur = 0;
    const coverY = y + h * 0.50;
    if (u < 0.36) {
      const wu = easeOutCubic(u / 0.36);
      hy = lerp(y - h * 0.12, y - h * 0.28, wu);
      hAngle = lerp(-0.04, -0.14, wu);
    } else if (u < 0.52) {
      const du = easeInCubic((u - 0.36) / 0.16);
      hy = lerp(y - h * 0.28, coverY, du);
      hAngle = lerp(-0.14, 0, du);
      scale = lerp(1.0, 1.24, du);
      blur = du;
    } else if (u < 0.62) {
      hy = coverY + Math.sin(sec * 95) * 3.5;
      hAngle = 0;
      scale = 1.26;
      blur = 0.20;
    } else if (u < 0.88) {
      const lu = easeOutCubic((u - 0.62) / 0.26);
      hy = lerp(coverY, y - h * 0.30, lu);
      hAngle = lerp(0, -0.08, lu);
      scale = lerp(1.26, 1.0, lu);
    } else {
      hy = y - h * 0.36;
    }

    const headW = Math.min(w * 0.88, h * 1.15) * scale;
    const headH = h * 0.72 * scale;
    if (hy + headH * 0.5 > y - 20) {
      ctx.save();
      ctx.translate(cx, hy);
      ctx.rotate(hAngle);
      if (blur > 0.05) {
        const smG = ctx.createLinearGradient(0, -headH * 1.1, 0, headH * 0.5);
        smG.addColorStop(0, 'rgba(200, 90, 30, 0)');
        smG.addColorStop(1, `rgba(232, 138, 56, ${0.22 * blur})`);
        ctx.fillStyle = smG;
        ctx.fillRect(-headW * 0.48, -headH * 1.1, headW * 0.96, headH * 1.6);
      }
      // Worn oak haft
      ctx.fillStyle = '#361f12';
      ctx.fillRect(-headW * 0.08, -headH * 2.2, headW * 0.16, headH * 1.8);
      // Heavy weathered wrought-iron hammer head
      const hg = ctx.createLinearGradient(0, -headH * 0.5, 0, headH * 0.5);
      hg.addColorStop(0, '#363338');
      hg.addColorStop(0.45, '#1b191e');
      hg.addColorStop(0.88, '#281812');
      hg.addColorStop(1, '#7a3b1a');
      drawRoundedRect(ctx, -headW * 0.5, -headH * 0.5, headW, headH, 16);
      ctx.fillStyle = hg;
      ctx.fill();
      ctx.strokeStyle = '#6e4e38';
      ctx.lineWidth = 3;
      ctx.stroke();

      // Wrought-iron flank straps & rivets
      ctx.fillStyle = '#473428';
      ctx.fillRect(-headW * 0.32, -headH * 0.5, headW * 0.055, headH);
      ctx.fillRect(headW * 0.265, -headH * 0.5, headW * 0.055, headH);
      ctx.fillStyle = '#8b6f5c';
      for (const rx of [-headW * 0.292, headW * 0.292]) {
        for (const ry of [-headH * 0.32, 0, headH * 0.32]) {
          ctx.beginPath();
          ctx.arc(rx, ry, 4.5, 0, FULL_CIRCLE);
          ctx.fill();
        }
      }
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

  // Compute exact needle & swept lit angle (holds current displayVal cleanly between manual clicks)
  const targetA = valToAngle(track.targetVal);
  const restingA = valToAngle(st.displayVal);
  let angle = restingA;
  let litAngle = Math.max(WIS_START_ANGLE + 0.04, restingA);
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
// 3. DEX — 중세 궁술 과녁 (짚·나무 테두리 원형 과녁, 1~6 동심원, 활시위 당김·발사·적중)
// ============================================================================
const ARCHERY_RINGS = [
  { val: 1, fill: '#d6c39c', stroke: '#8c7248', text: '#2c1f10' }, // 1: outer woven straw
  { val: 2, fill: '#35312c', stroke: '#5a5248', text: '#ede4d2' }, // 2: charcoal ring
  { val: 3, fill: '#2c5138', stroke: '#4c7a58', text: '#f1f5ea' }, // 3: forest green
  { val: 4, fill: '#2b4764', stroke: '#54789c', text: '#eef5fb' }, // 4: medieval slate blue
  { val: 5, fill: '#9c2c24', stroke: '#c85046', text: '#fff5ee' }, // 5: crimson red
  { val: 6, fill: '#d4a02c', stroke: '#f3d27a', text: '#241404' }, // 6: burnished gold bullseye
];

function renderDexPane(ctx, pane, track, st, fx, sec) {
  const { x, y, w, h } = pane;
  const cx = x + w * 0.5;
  const cy = y + h * 0.51;
  const maxFace = Math.min(6, Math.max(2, track.maxFace || 6));

  // Smooth zoom-in toward target center as draw level climbs 1 -> 6
  let aimLevel = st.displayVal;
  let drawPull = (st.displayVal - 1) / Math.max(1, maxFace - 1);
  let bowTremorX = 0;
  let bowTremorY = 0;
  let arrowPhase = 'aiming'; // 'aiming' | 'flying' | 'embedded'
  let arrowFlyU = 0;
  let arrowVibSec = 0;

  if (st.beatType === 'advance') {
    const isMaxShot = st.isMaxFinale || (st.stepVal >= maxFace && track.isMaxRoll);
    if (isMaxShot) {
      // MAX 6: clean pull to dead-center bullseye -> release -> slam straight into 6!
      if (st.beatU < 0.28) {
        const u = easeOutCubic(st.beatU / 0.28);
        aimLevel = lerp(Math.max(1, st.stepVal - 1), maxFace, u);
        drawPull = clamp((aimLevel - 1) / Math.max(1, maxFace - 1), 0, 1);
      } else if (st.beatU < 0.46) {
        aimLevel = maxFace;
        drawPull = lerp(1.0, 0.0, easeOutCubic((st.beatU - 0.28) / 0.18));
        arrowPhase = 'flying';
        arrowFlyU = easeInCubic((st.beatU - 0.28) / 0.18);
      } else {
        aimLevel = maxFace;
        drawPull = 0;
        arrowPhase = 'embedded';
        arrowVibSec = ((st.beatU - 0.46) * (st.beatElapsedMs / Math.max(0.01, st.beatU))) / 1000;
      }
    } else {
      const u = easeOutCubic(clamp(st.beatU / 0.72, 0, 1));
      aimLevel = lerp(Math.max(1, st.stepVal - 1), st.stepVal, u);
      drawPull = clamp((aimLevel - 1) / Math.max(1, maxFace - 1), 0, 1);
      // Slight natural hand strain micro-sway at higher draw
      const sway = (0.3 + drawPull * 1.4) * (1 - u * 0.4);
      bowTremorX = Math.sin(sec * 24) * sway;
      bowTremorY = Math.cos(sec * 19) * sway;
    }
  } else if (st.beatType === 'tension') {
    // n < 6 stop click: tries to pull 1 ring tighter -> hits limit ("틱!") -> snaps loose ("핑—!") -> embeds ("퍽!")
    const u = st.beatU;
    if (u < 0.32) {
      const tu = u / 0.32;
      const push = tu < 0.55 ? easeOutCubic(tu / 0.55) * 0.45 : lerp(0.45, 0, easeOutBack((tu - 0.55) / 0.45));
      aimLevel = st.displayVal + push;
      drawPull = clamp((aimLevel - 1) / Math.max(1, maxFace - 1), 0, 1.05);
      // Sharp limit twitch ("틱!")
      const tw = tu > 0.42 ? Math.sin(tu * 82) * 7.5 : Math.sin(tu * 36) * 2.5;
      bowTremorX = tw;
      bowTremorY = Math.cos(tu * 68) * (tu > 0.42 ? 5.5 : 2.0);
    } else if (u < 0.52) {
      aimLevel = st.displayVal;
      drawPull = lerp(drawPull, 0, easeOutCubic((u - 0.32) / 0.20));
      arrowPhase = 'flying';
      arrowFlyU = easeInCubic((u - 0.32) / 0.20);
    } else {
      aimLevel = st.displayVal;
      drawPull = 0;
      arrowPhase = 'embedded';
      arrowVibSec = ((u - 0.52) * (st.beatElapsedMs / Math.max(0.01, u))) / 1000;
    }
  } else if (st.isLocked) {
    aimLevel = track.targetVal;
    drawPull = 0;
    arrowPhase = 'embedded';
    arrowVibSec = 0.8;
  } else {
    // Idle waiting between clicks: subtle archer breathing sway
    const breath = 1.4 + drawPull * 2.4;
    bowTremorX = Math.sin(sec * 3.1) * breath;
    bowTremorY = Math.cos(sec * 2.3) * breath;
  }

  // Warm dusk medieval archery range backdrop
  const bg = ctx.createRadialGradient(cx, cy * 0.88, Math.min(w, h) * 0.08, cx, cy, Math.max(w, h) * 0.78);
  bg.addColorStop(0, '#2c2419');
  bg.addColorStop(0.45, '#19140e');
  bg.addColorStop(1, '#090705');
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);

  // Distant timber range horizon & wooden A-frame target stand legs
  const zoom = 1.0 + clamp((aimLevel - 1) / Math.max(1, maxFace - 1), 0, 1) * 0.38;
  const baseR = Math.min(w, h) * 0.33 * zoom;

  ctx.save();
  ctx.translate(cx, cy);

  // Wooden tripod stand behind straw target
  ctx.strokeStyle = '#3d2817';
  ctx.lineWidth = Math.max(10, baseR * 0.075);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-baseR * 0.42, baseR * 0.45);
  ctx.lineTo(-baseR * 0.78, h * 0.65);
  ctx.moveTo(baseR * 0.42, baseR * 0.45);
  ctx.lineTo(baseR * 0.78, h * 0.65);
  ctx.moveTo(0, -baseR * 0.95);
  ctx.lineTo(0, -baseR * 1.18);
  ctx.stroke();

  // Subtle drop shadow behind circular straw target
  ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
  ctx.beginPath();
  ctx.arc(8, 12, baseR * 1.10, 0, FULL_CIRCLE);
  ctx.fill();

  // Thick Medieval Turned Wooden Outer Frame Rim
  const rimOuter = baseR * 1.08;
  const rimGrad = ctx.createRadialGradient(-baseR * 0.2, -baseR * 0.25, baseR * 0.7, 0, 0, rimOuter);
  rimGrad.addColorStop(0, '#785230');
  rimGrad.addColorStop(0.75, '#4c3119');
  rimGrad.addColorStop(1, '#2a1a0c');
  ctx.fillStyle = rimGrad;
  ctx.beginPath();
  ctx.arc(0, 0, rimOuter, 0, FULL_CIRCLE);
  ctx.fill();
  ctx.strokeStyle = '#1e1108';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Iron rim rivets around wooden target hoop
  ctx.fillStyle = '#322e2b';
  for (let i = 0; i < 12; i += 1) {
    const a = (i / 12) * FULL_CIRCLE;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * baseR * 1.035, Math.sin(a) * baseR * 1.035, Math.max(2.5, baseR * 0.014), 0, FULL_CIRCLE);
    ctx.fill();
  }

  // 6 Classic Concentric Rings (Outermost = 1 .. Bullseye Center = 6)
  const activeRingVal = clamp(Math.round(st.displayVal), 1, maxFace);
  for (let rIdx = 0; rIdx < maxFace; rIdx += 1) {
    const ringVal = rIdx + 1;
    const frac = (maxFace - rIdx) / maxFace; // 1.0, 5/6, 4/6, 3/6, 2/6, 1/6
    const rr = baseR * frac;
    const def = ARCHERY_RINGS[rIdx % ARCHERY_RINGS.length];
    const isCurrent = ringVal === activeRingVal;

    ctx.fillStyle = def.fill;
    ctx.beginPath();
    ctx.arc(0, 0, rr, 0, FULL_CIRCLE);
    ctx.fill();

    // Subtle woven straw concentric coils texture
    ctx.strokeStyle = 'rgba(36, 24, 10, 0.14)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(0, 0, rr * 0.94, 0, FULL_CIRCLE);
    ctx.stroke();

    // Ring border + warm highlight on currently aimed ring!
    ctx.strokeStyle = isCurrent ? '#FFF3C4' : def.stroke;
    ctx.lineWidth = isCurrent ? Math.max(3, baseR * 0.018) : Math.max(1.4, baseR * 0.008);
    if (isCurrent) {
      ctx.save();
      ctx.shadowColor = ringVal >= maxFace ? '#FFD54F' : '#A5D6A7';
      ctx.shadowBlur = 12 + st.tierNorm * 10;
      ctx.beginPath();
      ctx.arc(0, 0, rr, 0, FULL_CIRCLE);
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, rr, 0, FULL_CIRCLE);
      ctx.stroke();
    }
  }

  // Crisp Ring Numerals 1, 2, 3, 4, 5, 6 printed clearly on each concentric ring!
  const ringStep = baseR / maxFace;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let rIdx = 0; rIdx < maxFace; rIdx += 1) {
    const ringVal = rIdx + 1;
    const def = ARCHERY_RINGS[rIdx % ARCHERY_RINGS.length];
    const isCurrent = ringVal === activeRingVal;
    const midR = ringVal === maxFace ? 0 : (baseR - (rIdx + 0.5) * ringStep);
    const fSize = Math.max(13, Math.round(ringStep * (ringVal === maxFace ? 0.85 : 0.62)));
    ctx.font = `900 ${fSize}px Georgia, "Times New Roman", serif`;

    if (ringVal === maxFace) {
      ctx.fillStyle = def.text;
      ctx.fillText(String(ringVal), 0, 1);
    } else {
      // Draw cleanly at top (-Y) and left (-X) so numbers remain unmistakable while aiming/zooming
      ctx.fillStyle = isCurrent ? '#FFFFFF' : def.text;
      if (isCurrent) {
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.9)';
        ctx.shadowBlur = 6;
        ctx.fillText(String(ringVal), 0, -midR);
        ctx.fillText(String(ringVal), -midR, 0);
        ctx.restore();
      } else {
        ctx.fillText(String(ringVal), 0, -midR);
        ctx.globalAlpha = 0.72;
        ctx.fillText(String(ringVal), -midR, 0);
        ctx.globalAlpha = 1;
      }
    }
  }

  // Target landing point for the arrow on ring `targetVal` (slightly off-top-right for rings 1..5, dead center for 6!)
  const ringRadiusFor = (val) => {
    const v = clamp(val, 1, maxFace);
    if (v >= maxFace) return 0;
    return baseR - ((v - 0.5) * ringStep);
  };
  const impactAngle = -0.35; // clean upper-right quadrant so left/top ring labels stay unobstructed
  const aimR = ringRadiusFor(aimLevel);
  const aimX = Math.cos(impactAngle) * aimR + bowTremorX;
  const aimY = Math.sin(impactAngle) * aimR + bowTremorY;
  const landR = ringRadiusFor(track.targetVal);
  const landX = Math.cos(impactAngle) * landR;
  const landY = Math.sin(impactAngle) * landR;

  // Aiming Sight Ring (narrows & brightens per click while aiming)
  if (arrowPhase === 'aiming') {
    const sightR = Math.max(12, ringStep * (0.48 - drawPull * 0.16));
    ctx.save();
    ctx.translate(aimX, aimY);
    ctx.strokeStyle = st.beatType === 'tension' ? '#FFCC80' : '#E8F5E9';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, 0, sightR, 0, FULL_CIRCLE);
    ctx.stroke();
    // Minimal hunter crosshairs
    ctx.beginPath();
    ctx.moveTo(-sightR - 7, 0); ctx.lineTo(-sightR * 0.45, 0);
    ctx.moveTo(sightR * 0.45, 0); ctx.lineTo(sightR + 7, 0);
    ctx.moveTo(0, -sightR - 7); ctx.lineTo(0, -sightR * 0.45);
    ctx.moveTo(0, sightR * 0.45); ctx.lineTo(0, sightR + 7);
    ctx.stroke();
    ctx.fillStyle = st.beatType === 'tension' ? '#FFB74D' : '#69F0AE';
    ctx.beginPath();
    ctx.arc(0, 0, 3.2, 0, FULL_CIRCLE);
    ctx.fill();
    ctx.restore();
  }

  // Flying / Embedded Wooden Medieval Arrow!
  if (arrowPhase === 'flying' || arrowPhase === 'embedded') {
    const startX = w * 0.32;
    const startY = h * 0.36;
    const tipX = arrowPhase === 'flying' ? lerp(startX, landX, arrowFlyU) : landX;
    const tipY = arrowPhase === 'flying' ? lerp(startY, landY, arrowFlyU) : landY;
    const shaftLen = Math.min(w, h) * (arrowPhase === 'flying' ? lerp(0.36, 0.22, arrowFlyU) : 0.20);
    const vib = arrowPhase === 'embedded'
      ? Math.sin(arrowVibSec * 58) * Math.exp(-arrowVibSec * 4.2) * 14
      : 0;
    const tailX = tipX + shaftLen * 0.72 + vib;
    const tailY = tipY + shaftLen * 0.62 - vib * 0.45;

    ctx.save();
    // Shadow cast onto straw target
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.46)';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(tipX + 2, tipY + 4);
    ctx.lineTo(tailX + 10, tailY + 14);
    ctx.stroke();

    // Impact hole puncture ring on straw
    if (arrowPhase === 'embedded') {
      ctx.fillStyle = '#1b1108';
      ctx.beginPath();
      ctx.arc(tipX, tipY, 5.5, 0, FULL_CIRCLE);
      ctx.fill();
    }

    // Ash-wood arrow shaft
    const shG = ctx.createLinearGradient(tipX, tipY, tailX, tailY);
    shG.addColorStop(0, '#4e342e');
    shG.addColorStop(0.5, '#a1887f');
    shG.addColorStop(1, '#d7ccc8');
    ctx.strokeStyle = shG;
    ctx.lineWidth = 5.2;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(tailX, tailY);
    ctx.stroke();

    // Natural goose-feather fletching (dark forest green & cream vanes)
    const ang = Math.atan2(tailY - tipY, tailX - tipX);
    ctx.translate(tailX, tailY);
    ctx.rotate(ang);
    ctx.fillStyle = '#e8dfc8';
    ctx.beginPath();
    ctx.moveTo(-4, 0);
    ctx.lineTo(-26, -13);
    ctx.lineTo(-36, -10);
    ctx.lineTo(-18, 0);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#2e7d32';
    ctx.beginPath();
    ctx.moveTo(-4, 0);
    ctx.lineTo(-26, 13);
    ctx.lineTo(-36, 10);
    ctx.lineTo(-18, 0);
    ctx.closePath();
    ctx.fill();

    // Bone nock tip
    ctx.fillStyle = '#f5efe0';
    ctx.beginPath();
    ctx.arc(0, 0, 3.2, 0, FULL_CIRCLE);
    ctx.fill();
    ctx.restore();
  }

  ctx.restore();

  // Foreground Medieval Longbow Stave & Taut Bowstring framing the right edge (pulls tighter per click!)
  if (arrowPhase === 'aiming') {
    const bowX = x + w * (0.86 - drawPull * 0.05);
    const bowTopY = y + h * 0.08;
    const bowBotY = y + h * 0.92;
    const bowMidY = y + h * 0.50;
    const bend = 24 + drawPull * 46;
    const strPullX = bowX + 26 + drawPull * 54 + bowTremorX * 0.5;

    ctx.save();
    // Taut hemp bowstring
    ctx.strokeStyle = 'rgba(232, 218, 190, 0.78)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(bowX + bend * 0.35, bowTopY);
    ctx.lineTo(strPullX, bowMidY + bowTremorY * 0.5);
    ctx.lineTo(bowX + bend * 0.35, bowBotY);
    ctx.stroke();

    // Curved yew-wood longbow stave
    ctx.strokeStyle = '#5d3a1e';
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bowX + bend * 0.35, bowTopY);
    ctx.quadraticCurveTo(bowX - bend, bowMidY, bowX + bend * 0.35, bowBotY);
    ctx.stroke();
    ctx.strokeStyle = '#8b5a2b';
    ctx.lineWidth = 5;
    ctx.stroke();

    // Leather grip wrap
    ctx.strokeStyle = '#2c190c';
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(bowX - bend * 0.48, bowMidY - 26);
    ctx.lineTo(bowX - bend * 0.48, bowMidY + 26);
    ctx.stroke();
    ctx.restore();
  }
}

// ============================================================================
// 4. CON — 중세 석조 제단 · 심장 박동 & 무쇠 사슬 (디지털 광원 제거, 묵직한 무쇠·석재 질감)
// ============================================================================
function drawIronChainSegment(ctx, x0, y0, x1, y1, strain = 0, brokenFrac = 0) {
  const dx = x1 - x0, dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  const ang = Math.atan2(dy, dx);
  const links = Math.max(5, Math.floor(dist / 26));

  const drawHalf = (fromF, toF, whipOffset) => {
    ctx.save();
    for (let i = 0; i <= links; i += 1) {
      const f = i / links;
      if (f < fromF || f > toF) continue;
      const lx = lerp(x0, x1, f) + Math.cos(ang + Math.PI * 0.5) * whipOffset * (1 - Math.abs(f - 0.5) * 2);
      const ly = lerp(y0, y1, f) + Math.sin(ang + Math.PI * 0.5) * whipOffset * (1 - Math.abs(f - 0.5) * 2);
      const isFlat = i % 2 === 0;
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(ang);

      // Heavy cast-iron drop shadow
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)';
      ctx.lineWidth = isFlat ? 7.5 : 5.5;
      ctx.beginPath();
      ctx.ellipse(2, 3, 13, isFlat ? 7.2 : 3.6, 0, 0, FULL_CIRCLE);
      ctx.stroke();

      // Wrought-iron link body (dark forged iron, warming subtly to dull ember steel under strain)
      ctx.strokeStyle = strain > 0.25
        ? `rgb(${112 + Math.round(strain * 110)}, ${86 + Math.round(strain * 54)}, ${68 - Math.round(strain * 22)})`
        : (isFlat ? '#58524d' : '#3d3835');
      ctx.lineWidth = isFlat ? 5.6 : 4.2;
      ctx.beginPath();
      ctx.ellipse(0, 0, 13, isFlat ? 7.2 : 3.6, 0, 0, FULL_CIRCLE);
      ctx.stroke();

      // Metallic forged specular highlight ridge
      ctx.strokeStyle = strain > 0.25 ? 'rgba(255, 198, 120, 0.65)' : 'rgba(182, 170, 156, 0.34)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(-1, -1.5, 9, isFlat ? 4.4 : 1.8, 0, Math.PI, FULL_CIRCLE);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  };

  if (brokenFrac <= 0.001) {
    drawHalf(0, 1, strain > 0 ? Math.sin(strain * 65) * 6.5 * strain : 0);
  } else {
    const gap = Math.min(0.48, brokenFrac * 0.56);
    const whip = Math.sin(brokenFrac * Math.PI) * 38;
    drawHalf(0, 0.5 - gap, whip);
    drawHalf(0.5 + gap, 1, -whip);
  }
}

function renderConPane(ctx, pane, track, st, fx, sec) {
  const { x, y, w, h } = pane;
  const cx = x + w * 0.5;
  const cy = y + h * 0.51;
  const unit = Math.min(w, h) * 0.235;

  // Dark weathered stone altar / crypt floor backdrop
  const bg = ctx.createRadialGradient(cx, cy, unit * 0.12, cx, cy, Math.max(w, h) * 0.74);
  bg.addColorStop(0, st.isMaxFinale ? '#2b1c12' : '#1b1512');
  bg.addColorStop(0.55, '#0f0c0b');
  bg.addColorStop(1, '#050404');
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);

  // Subtle carved stone masonry blocks on the altar backdrop
  const blockH = Math.max(44, Math.round(unit * 0.44));
  const blockW = blockH * 2.2;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.52)';
  ctx.lineWidth = 2;
  for (let row = 0; row * blockH < h + blockH; row += 1) {
    const ry = y + row * blockH;
    const off = (row % 2) * (blockW * 0.5);
    for (let rx = x - blockW; rx < x + w + blockW; rx += blockW) {
      ctx.strokeRect(rx + off, ry, blockW, blockH);
    }
  }

  // Carved circular stone altar plinth beneath the shield
  ctx.save();
  ctx.strokeStyle = 'rgba(120, 104, 88, 0.28)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, unit * 1.48, 0, FULL_CIRCLE);
  ctx.stroke();
  ctx.fillStyle = 'rgba(16, 13, 12, 0.72)';
  ctx.beginPath();
  ctx.arc(cx, cy, unit * 1.32, 0, FULL_CIRCLE);
  ctx.fill();
  ctx.strokeStyle = 'rgba(92, 76, 62, 0.35)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // Rhythmic heavy heartbeat swell ("두근—")
  const beatPulse = (st.beatType === 'advance' || st.beatType === 'tension') && st.beatU < 0.38
    ? Math.sin((st.beatU / 0.38) * Math.PI)
    : Math.pow(Math.max(0, Math.sin(sec * 3.4 + track.idx)), 6) * 0.28;

  // Deep crimson heartbeat edge vignette (grounded, not neon)
  const borderAlpha = clamp(0.14 + st.tierNorm * 0.20 + beatPulse * 0.34, 0, 0.64);
  const bVig = ctx.createRadialGradient(cx, cy, Math.min(w, h) * 0.28, cx, cy, Math.max(w, h) * 0.68);
  bVig.addColorStop(0, 'rgba(0,0,0,0)');
  bVig.addColorStop(0.72, `rgba(138, 28, 22, ${borderAlpha * 0.42})`);
  bVig.addColorStop(1, `rgba(165, 36, 24, ${borderAlpha})`);
  ctx.fillStyle = bVig;
  ctx.fillRect(x, y, w, h);

  // Weathered Medieval Iron-Rimmed Heraldic Shield & Ember Heart Core
  const coreR = unit * (0.80 + beatPulse * 0.14 + (st.isMaxFinale ? 0.10 : 0));
  ctx.save();
  ctx.translate(cx, cy);

  // Heavy shield drop shadow on stone altar
  ctx.fillStyle = 'rgba(0, 0, 0, 0.62)';
  ctx.beginPath();
  ctx.moveTo(6, -coreR * 1.12 + 8);
  ctx.lineTo(coreR * 0.92 + 6, -coreR * 0.65 + 8);
  ctx.lineTo(coreR * 0.78 + 6, coreR * 0.38 + 8);
  ctx.quadraticCurveTo(6, coreR * 1.18 + 8, 6, coreR * 1.18 + 8);
  ctx.quadraticCurveTo(6, coreR * 1.18 + 8, -coreR * 0.78 + 6, coreR * 0.38 + 8);
  ctx.lineTo(-coreR * 0.92 + 6, -coreR * 0.65 + 8);
  ctx.closePath();
  ctx.fill();

  // Shield crest silhouette
  ctx.beginPath();
  ctx.moveTo(0, -coreR * 1.12);
  ctx.lineTo(coreR * 0.92, -coreR * 0.65);
  ctx.lineTo(coreR * 0.78, coreR * 0.38);
  ctx.quadraticCurveTo(0, coreR * 1.18, 0, coreR * 1.18);
  ctx.quadraticCurveTo(0, coreR * 1.18, -coreR * 0.78, coreR * 0.38);
  ctx.lineTo(-coreR * 0.92, -coreR * 0.65);
  ctx.closePath();

  const cg = ctx.createRadialGradient(0, -coreR * 0.12, coreR * 0.08, 0, 0, coreR * 1.18);
  cg.addColorStop(0, st.isMaxFinale ? '#f3d285' : '#9c5a24');
  cg.addColorStop(0.40, '#593318');
  cg.addColorStop(0.76, '#2b201b');
  cg.addColorStop(1, '#141110');
  ctx.fillStyle = cg;
  ctx.fill();
  ctx.strokeStyle = '#7e6a54';
  ctx.lineWidth = 4.5;
  ctx.stroke();

  // Inner hammered iron trim & battle-scarred ember cracks
  ctx.strokeStyle = `rgba(232, 148, 62, ${0.42 + st.tierNorm * 0.45 + beatPulse * 0.20})`;
  ctx.lineWidth = 2.4;
  for (let c = 0; c < st.displayVal; c += 1) {
    const a = (c / 6) * FULL_CIRCLE - Math.PI * 0.5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * coreR * 0.44, Math.sin(a) * coreR * 0.44);
    ctx.lineTo(Math.cos(a + 0.22) * coreR * 0.74, Math.sin(a + 0.22) * coreR * 0.74);
    ctx.stroke();
  }
  ctx.restore();

  // 6 Heavy Medieval Wrought-Iron Chains anchored across the stone altar!
  const chainDefs = [
    [x, y + h * 0.22, x + w, y + h * 0.78],
    [x + w, y + h * 0.22, x, y + h * 0.78],
    [x, y + h * 0.51, x + w, y + h * 0.51],
    [x + w * 0.22, y, x + w * 0.78, y + h],
    [x + w * 0.78, y, x + w * 0.22, y + h],
    [x + w * 0.50, y, x + w * 0.50, y + h],
  ];

  for (let i = 0; i < chainDefs.length; i += 1) {
    const chainNum = i + 1;
    const [x0, y0, x1, y1] = chainDefs[i];
    if (chainNum < st.displayVal) continue;
    if (chainNum === st.displayVal) {
      const snapU = st.beatType === 'advance' ? clamp(st.beatU / 0.55, 0, 1) : 1;
      if (snapU < 0.98) drawIronChainSegment(ctx, x0, y0, x1, y1, 1 - snapU, snapU);
      continue;
    }
    const isStraining = st.beatType === 'tension' && chainNum === st.displayVal + 1;
    const strainAmt = isStraining ? Math.sin(clamp(st.beatU / 0.75, 0, 1) * Math.PI) : 0;
    drawIronChainSegment(ctx, x0, y0, x1, y1, strainAmt, 0);
  }

  // Aged bronze-iron numeral boss seal on top of chains so current count is always crisp
  ctx.save();
  ctx.translate(cx, cy);
  const sealR = coreR * 0.42;
  ctx.fillStyle = '#1c1511';
  ctx.strokeStyle = st.isMaxFinale ? '#e8c474' : '#a88450';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, sealR, 0, FULL_CIRCLE);
  ctx.fill();
  ctx.stroke();

  ctx.font = `900 ${Math.round(coreR * 0.72)}px Georgia, "Times New Roman", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f5e6cc';
  ctx.strokeStyle = '#3b2412';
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
// MAIN SEQUENTIAL MANUAL-CLICK 6-STAT CUTSCENE ORCHESTRATOR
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

  const session = createSequentialStatSession(statKey, diceList, effSides);
  const N = session.dicePlans.length;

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
    <div class="cinema-letterbox top">
      <div class="cinema-pinned-bar" id="cinemaPinnedBar" aria-live="polite"></div>
      <button type="button" class="cinema-skip-btn" id="cinemaSkipBtn">건너뛰기 (ESC)</button>
    </div>
    <div class="cinema-hud-top">
      <span class="impact-actor-badge">${esc(badgeText || theme?.badge || statKey)}</span>
      <span class="impact-actor-name">${esc(actorName)}</span>
      <span class="impact-move-title">${esc(title)}</span>
      <span class="cinema-die-counter" id="cinemaDieCounter">${N > 1 ? `DIE 1 / ${N} · ` : ''}${esc(meta.symbol)} ${esc(meta.title)}</span>
    </div>
    <div class="cinema-hud-bottom">
      <div class="cinema-tally-bar" id="cinemaTallyBar"></div>
      <div class="impact-result-box cinema-result-box" id="cinemaResultBox">
        <div class="impact-total-num">${esc(p.total ?? '')}</div>
        <div class="impact-outcome-banner">${esc(outcomeLabel)}</div>
      </div>
    </div>
    <div class="cinema-letterbox bottom">
      <span class="cinema-wait-prompt" id="cinemaWaitPrompt">클릭하여 계속 · Space / Enter</span>
      <span class="cinema-skip-hint" id="cinemaSkipHint">ESC 건너뛰기</span>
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
  const pinnedBar = overlay.querySelector('#cinemaPinnedBar');
  const skipBtn = overlay.querySelector('#cinemaSkipBtn');
  const tallyBar = overlay.querySelector('#cinemaTallyBar');
  const flashEl = overlay.querySelector('#cinemaStatFlash');
  const counterEl = overlay.querySelector('#cinemaDieCounter');
  const waitPromptEl = overlay.querySelector('#cinemaWaitPrompt');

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

  // Active stage FX state (reset cleanly when switching from Die 1 -> Die 2)
  const fx = {
    heat: 0,
    ringProg: -1,
    ringStartMs: -9999,
    particles: [],
    rings: [],
    badgeText: '',
    badgeAlpha: 0,
    badgeIsLock: false,
    badgeIsMax: false,
  };

  const resetFxForNextDie = () => {
    fx.heat = 0;
    fx.ringProg = -1;
    fx.ringStartMs = -9999;
    fx.particles.length = 0;
    fx.rings.length = 0;
    fx.badgeText = '';
    fx.badgeAlpha = 0;
    fx.badgeIsLock = false;
    fx.badgeIsMax = false;
  };

  const spawnBurst = (cx, cy, count, colors, speedScale = 1.0, kind = 'spark') => {
    for (let i = 0; i < count; i += 1) {
      if (fx.particles.length >= 160) fx.particles.shift();
      const ang = Math.random() * FULL_CIRCLE;
      const spd = (110 + Math.random() * 340) * speedScale;
      fx.particles.push({
        x: cx + (Math.random() - 0.5) * 20,
        y: cy + (Math.random() - 0.5) * 20,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - (statKey === 'STR' ? 160 : (kind === 'straw' ? 60 : 0)),
        rot: Math.random() * FULL_CIRCLE,
        vrot: (Math.random() - 0.5) * 14,
        age: 0,
        life: 0.45 + Math.random() * 0.55,
        r: kind === 'straw' ? (4 + Math.random() * 7) : (2.0 + Math.random() * 3.4),
        col: colors[i % colors.length],
        kind,
      });
    }
  };

  const triggerGlobalFlash = (alpha = 0.34) => {
    if (!flashEl) return;
    flashEl.style.setProperty('--stat-flash-alpha', String(clamp(alpha, 0.16, 0.62)));
    flashEl.classList.remove('active');
    void flashEl.offsetWidth;
    flashEl.classList.add('active');
  };

  const pinConfirmedDieBadge = (die) => {
    if (!pinnedBar || !die) return;
    const chip = document.createElement('span');
    chip.className = `cinema-pinned-chip${die.isMaxRoll ? ' is-max' : ''}${die.kept ? '' : ' dropped'}`;
    chip.innerHTML = `<span class="cp-idx">DIE ${die.idx + 1}</span><strong class="cp-val">${die.isMaxRoll ? `★ ${die.targetVal}` : esc(die.targetVal)}</strong>`;
    pinnedBar.appendChild(chip);
  };

  const rebuildAllTallyChips = () => {
    if (!tallyBar) return;
    tallyBar.innerHTML = '';
    session.dicePlans.forEach((tr, i) => {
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
  let finished = false;
  let rafId = null;
  let lastNow = performance.now();
  const startMs = lastNow;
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
    if (waitPromptEl) {
      waitPromptEl.textContent = '클릭 또는 ESC로 닫기';
      waitPromptEl.classList.add('visible');
    }
    playOutcomeSound(outcomeTier, isCombat, isMonster, statKey);

    if (isManualSkip) {
      timers.push(setTimeout(() => {
        overlay.classList.add('leaving');
        onFireToken?.();
        timers.push(setTimeout(cleanup, 220));
      }, 1350));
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
      }, 2100));
    }
  };

  // Dedicated Skip action (top-right button or ESC ONLY):
  // 1st press -> jump straight to final result; 2nd press -> close cleanly
  const handleSkipAction = () => {
    if (finished) return;
    if (!finaleFired) {
      const elapsed = performance.now() - startMs;
      if (pinnedBar) pinnedBar.innerHTML = '';
      for (const d of session.dicePlans) {
        d.currentVal = d.targetVal;
        d.confirmed = true;
        if (d.isMaxRoll && d.maxStartMs === null) d.maxStartMs = elapsed;
        pinConfirmedDieBadge(d);
      }
      session.activeDieIdx = session.dicePlans.length - 1;
      session.activeStep = null;
      session.phase = 'finale';
      session.phaseStartMs = elapsed;
      mergeSoundFired = true;
      revealFinale(true);
      return;
    }
    cleanup();
  };

  // Interactive manual advance (click screen / Space / Enter):
  // Strictly locked during animations; closes cleanly once finale is already revealed
  const handleAdvanceInput = () => {
    if (finished) return;
    if (finaleFired || session.phase === 'finale') {
      cleanup();
      return;
    }
    const elapsed = performance.now() - startMs;
    const res = triggerNextStep(session, elapsed);
    if (!res.accepted) return; // Input Lock active!

    // Immediate audio/visual windup on click
    const { step, die } = res;
    if (statKey === 'STR') {
      session.stepFlags.windup = true;
      playForgeHammerWindup(step.fromVal, die.maxFace);
    }
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      handleSkipAction();
      return;
    }
    if (e.code === 'Space' || e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      handleAdvanceInput();
    }
  };

  skipBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    handleSkipAction();
  });
  overlay.addEventListener('click', (e) => {
    if (e.target && e.target.closest && e.target.closest('#cinemaSkipBtn')) return;
    handleAdvanceInput();
  });
  window.addEventListener('keydown', onKeyDown, true);

  const fireStepImpact = (die, step, pane, elapsed) => {
    const tier = clamp((step.toVal - 1) / Math.max(1, die.maxFace - 1), 0, 1);
    const isMax = step.isMaxStep;
    const isTension = step.type === 'tension';

    if (statKey === 'DEX') {
      // DEX handles bow draw on advance, and release + arrow thud at exact sub-phases
      if (!isTension) {
        fx.badgeText = isMax ? `★ ${step.toVal} BULLSEYE!` : `◎ 조준 ${step.toVal}`;
        fx.badgeAlpha = 1.0;
        fx.badgeIsLock = false;
        fx.badgeIsMax = isMax;
        playDexBowDraw(step.toVal, die.maxFace);
      } else {
        fx.badgeText = `적중 · ${step.toVal}`;
        fx.badgeAlpha = 1.0;
        fx.badgeIsLock = true;
        fx.badgeIsMax = false;
      }
      return;
    }

    const isMedievalGrounded = statKey === 'STR' || statKey === 'CON';
    const colors = statKey === 'STR'
      ? ['#FFB74D', '#FF8F00', '#E65100', '#FFF3D1']
      : (statKey === 'CON'
        ? ['#D8A352', '#B4691E', '#E88A38', '#C8BEB2']
        : [meta.primary, meta.accent, meta.light, '#FFFFFF']);

    if (!isTension) {
      fx.badgeText = isMax ? `★ ${step.toVal} MAX!` : `${meta.symbol} ${step.toVal}`;
      fx.badgeAlpha = 1.0;
      fx.badgeIsLock = false;
      fx.badgeIsMax = isMax;
      fx.heat = isMax ? 1.35 : 0.65 + tier * 0.50;
      fx.ringStartMs = elapsed;

      if (!isMedievalGrounded) {
        const ringCount = 1 + Math.round(tier * 2.8) + (isMax ? 2 : 0);
        const baseR = Math.min(pane.w, pane.h) * 0.34;
        for (let r = 0; r < ringCount; r += 1) {
          fx.rings.push({
            x: pane.cx, y: pane.cy,
            r0: baseR * (0.16 + r * 0.06),
            r1: baseR * (1.12 + tier * 0.48 + r * 0.14),
            age: -r * 0.045,
            life: 0.50 + tier * 0.22,
            col: r % 2 === 0 ? meta.accent : (isMax ? '#FFFFFF' : meta.primary),
            lw: 2.0 + tier * 2.6,
          });
        }
      }

      const ptCount = Math.round(18 + tier * 52 + (isMax ? 28 : 0));
      const spawnY = statKey === 'STR' ? (pane.y + pane.h * 0.64) : pane.cy;
      spawnBurst(pane.cx, spawnY, ptCount, colors, 0.78 + tier * 0.60, 'spark');
      triggerGlobalFlash(isMedievalGrounded ? (0.18 + tier * 0.18 + (isMax ? 0.14 : 0)) : (0.22 + tier * 0.28 + (isMax ? 0.18 : 0)));

      if (statKey === 'STR') playForgeHammerStrike(step.toVal, die.maxFace, true);
      else if (statKey === 'WIS') playWisClockTick(step.toVal, die.maxFace);
      else if (statKey === 'CON') playConChainBreak(step.toVal, die.maxFace);
      else if (statKey === 'INT') playIntRingLock(step.toVal, die.maxFace);
      else if (statKey === 'CHA') playChaSpotlightOn(step.toVal, die.maxFace);
    } else {
      fx.badgeText = `확정 · ${step.toVal}`;
      fx.badgeAlpha = 1.0;
      fx.badgeIsLock = true;
      fx.badgeIsMax = false;
      fx.heat = 0.45;
      fx.ringStartMs = elapsed;

      const spawnY = statKey === 'STR' ? (pane.y + pane.h * 0.64) : pane.cy;
      spawnBurst(pane.cx, spawnY, 22, ['#CBD5E1', meta.accent, '#E8A860'], 0.75, 'spark');
      if (!isMedievalGrounded) {
        fx.rings.push({
          x: pane.cx, y: pane.cy,
          r0: 14, r1: Math.min(pane.w, pane.h) * 0.34,
          age: 0, life: 0.40, col: '#E2E8F0', lw: 2.6,
        });
      }

      if (statKey === 'STR') playForgeHammerStrike(step.toVal, die.maxFace, false);
      else if (statKey === 'WIS') playWisClockLockStall(step.toVal, die.maxFace);
      else if (statKey === 'CON') playConChainStrain(step.toVal);
      else if (statKey === 'INT') playIntRingJam(step.toVal);
      else if (statKey === 'CHA') playChaSpotlightFizzle(step.toVal);
    }
  };

  const renderFrame = (nowMs) => {
    if (finished) return;
    const dtSec = Math.min(0.05, Math.max(0.001, (nowMs - lastNow) / 1000));
    lastNow = nowMs;
    const elapsed = nowMs - startMs;
    const sec = elapsed / 1000;

    // Advance pure sequential state machine
    const events = advanceSessionState(session, elapsed);
    for (const ev of events) {
      if (ev.type === 'die_confirmed') {
        pinConfirmedDieBadge(ev.die);
      } else if (ev.type === 'next_die') {
        resetFxForNextDie();
      } else if (ev.type === 'merge' && !mergeSoundFired) {
        mergeSoundFired = true;
        playCutsceneMergeBurst(outcomeTier, statKey);
      } else if (ev.type === 'finale' && !finaleFired) {
        triggerGlobalFlash(0.42);
        revealFinale(false);
      }
    }

    const activeDie = session.dicePlans[session.activeDieIdx] || session.dicePlans[N - 1];
    const pane = { x: 0, y: 0, w: viewW, h: viewH, cx: viewW * 0.5, cy: viewH * 0.5 };
    const st = sampleSequentialTrackState(session, elapsed);
    const inMerge = session.phase === 'merge';
    const inFinale = session.phase === 'finale';
    const inTransition = session.phase === 'transition';

    if (counterEl) {
      if (inFinale) counterEl.textContent = `${meta.symbol} RESULT`;
      else if (inMerge) counterEl.textContent = `${meta.symbol} CONVERGE`;
      else counterEl.textContent = `${N > 1 ? `DIE ${session.activeDieIdx + 1} / ${N} · ` : ''}${meta.symbol} ${meta.title}`;
    }
    if (waitPromptEl && !inFinale) {
      waitPromptEl.classList.toggle('visible', session.phase === 'waiting');
    }

    // Fire step-synchronized sound & particle beats during 'animating'
    if (session.phase === 'animating' && session.activeStep && activeDie) {
      const b = session.activeStep;
      const bElapsed = elapsed - session.stepStartMs;
      const u = clamp(bElapsed / Math.max(1, b.durMs), 0, 1);

      const hitU = statKey === 'STR'
        ? 0.52
        : (b.type === 'tension' ? (statKey === 'WIS' ? 0.08 : (statKey === 'CON' ? 0.16 : 0.02)) : 0.0);
      if (u >= hitU && !session.stepFlags.hit) {
        session.stepFlags.hit = true;
        fireStepImpact(activeDie, b, pane, elapsed);
      }

      // DEX archery sub-beats: release ("핑—!") + straw impact ("퍽!")
      if (statKey === 'DEX' && (b.type === 'tension' || b.isMaxStep)) {
        const relU = b.type === 'tension' ? 0.16 : 0.28;
        const thudU = b.type === 'tension' ? 0.52 : 0.46;
        if (u >= relU && !session.stepFlags.release) {
          session.stepFlags.release = true;
          playDexArrowRelease(b.type === 'tension');
        }
        if (u >= thudU && !session.stepFlags.thud) {
          session.stepFlags.thud = true;
          playDexArrowThud(b.toVal, b.isMaxStep);
          const strawCols = b.isMaxStep
            ? ['#e8d49c', '#c9a66b', '#8c5e34', '#f5e6ba']
            : ['#d6c39c', '#b39968', '#8c7248', '#e8dfc8'];
          spawnBurst(pane.cx, pane.cy, b.isMaxStep ? 54 : 26, strawCols, b.isMaxStep ? 1.15 : 0.72, 'straw');
          if (b.isMaxStep) triggerGlobalFlash(0.32);
        }
      }
    }

    fx.heat = Math.max(0, fx.heat - dtSec * 1.45);
    fx.badgeAlpha = Math.max(0, fx.badgeAlpha - dtSec * 1.10);
    fx.ringProg = fx.ringStartMs > -5000 ? clamp((elapsed - fx.ringStartMs) / 680, 0, 1) : -1;

    // Clear full viewport
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx2d.fillStyle = meta.bg1;
    ctx2d.fillRect(0, 0, viewW, viewH);

    // Render active single die centered full-screen
    const shX = st.shakeAmp > 0.1 ? Math.sin(sec * 82) * st.shakeAmp : 0;
    const shY = st.shakeAmp > 0.1 ? Math.cos(sec * 71) * st.shakeAmp * 0.85 : 0;

    ctx2d.save();
    ctx2d.translate(shX, shY);
    if (statKey === 'STR') renderStrPane(ctx2d, pane, activeDie, st, fx, sec);
    else if (statKey === 'WIS') renderWisPane(ctx2d, pane, activeDie, st, fx, sec);
    else if (statKey === 'DEX') renderDexPane(ctx2d, pane, activeDie, st, fx, sec);
    else if (statKey === 'CON') renderConPane(ctx2d, pane, activeDie, st, fx, sec);
    else if (statKey === 'INT') renderIntPane(ctx2d, pane, activeDie, st, fx, sec);
    else if (statKey === 'CHA') renderChaPane(ctx2d, pane, activeDie, st, fx, sec);

    // Update & draw shock rings (used by WIS / INT / CHA)
    for (let ri = fx.rings.length - 1; ri >= 0; ri -= 1) {
      const sr = fx.rings[ri];
      sr.age += dtSec;
      if (sr.age >= sr.life) { fx.rings.splice(ri, 1); continue; }
      if (sr.age < 0) continue;
      const u = sr.age / sr.life;
      ctx2d.save();
      ctx2d.globalAlpha = (1 - u) * 0.82;
      ctx2d.strokeStyle = sr.col;
      ctx2d.lineWidth = sr.lw * (1 - u * 0.5);
      ctx2d.beginPath();
      ctx2d.arc(sr.x, sr.y, lerp(sr.r0, sr.r1, easeOutCubic(u)), 0, FULL_CIRCLE);
      ctx2d.stroke();
      ctx2d.restore();
    }

    // Update & draw sparks / straw fibers / wood splinters
    for (let pi = fx.particles.length - 1; pi >= 0; pi -= 1) {
      const pt = fx.particles[pi];
      pt.age += dtSec;
      if (pt.age >= pt.life) { fx.particles.splice(pi, 1); continue; }
      if (statKey === 'STR' || pt.kind === 'straw') pt.vy += 640 * dtSec;
      else { pt.vx *= 0.96; pt.vy *= 0.96; }
      pt.x += pt.vx * dtSec;
      pt.y += pt.vy * dtSec;
      pt.rot += pt.vrot * dtSec;
      const a = 1 - pt.age / pt.life;
      ctx2d.save();
      ctx2d.globalAlpha = a;
      ctx2d.fillStyle = pt.col;
      if (pt.kind === 'straw') {
        ctx2d.translate(pt.x, pt.y);
        ctx2d.rotate(pt.rot);
        ctx2d.fillRect(-pt.r * 1.1, -1.6, pt.r * 2.2, 3.2);
      } else {
        ctx2d.beginPath();
        ctx2d.arc(pt.x, pt.y, pt.r * (0.4 + 0.6 * a), 0, FULL_CIRCLE);
        ctx2d.fill();
      }
      ctx2d.restore();
    }

    // Floating lower-center status badge while active die is stepping / confirming
    if (!inFinale && !inMerge && (fx.badgeAlpha > 0.04 || st.isLocked)) {
      const label = st.isLocked ? (st.isMaxFinale ? `★ ${activeDie.targetVal} MAX` : `확정 · ${activeDie.targetVal}`) : fx.badgeText;
      const alpha = st.isLocked ? 0.94 : Math.min(1, fx.badgeAlpha * 1.4);
      const by = viewH - Math.max(106, viewH * 0.14);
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
    ctx2d.restore();

    // Brief dark transition veil between Die 1 -> Die 2
    if (inTransition) {
      const tu = clamp((elapsed - session.phaseStartMs) / Math.max(1, session.cfg.transitionMs || 260), 0, 1);
      const veilA = Math.sin(tu * Math.PI) * 0.72;
      ctx2d.fillStyle = `rgba(4, 5, 8, ${veilA})`;
      ctx2d.fillRect(0, 0, viewW, viewH);
    }

    // Center Convergence Merge Animation (orbs streak from top-left pinned badges + center -> final fusion!)
    if (inMerge) {
      const mu = clamp((elapsed - session.phaseStartMs) / Math.max(1, session.mergeDurMs), 0, 1);
      const emu = easeInOutCubic(mu);
      const targetX = viewW * 0.5;
      const targetY = viewH * 0.52;

      ctx2d.save();
      ctx2d.globalCompositeOperation = 'lighter';
      for (let i = 0; i < N; i += 1) {
        const startX = i === 0 ? Math.min(180, viewW * 0.16) : viewW * 0.5;
        const startY = i === 0 ? 44 : viewH * 0.52;
        const ox = lerp(startX, targetX, emu);
        const oy = lerp(startY, targetY, emu);
        const orbR = lerp(26, 16, emu);
        const g = ctx2d.createRadialGradient(ox, oy, 2, ox, oy, orbR * 2.1);
        g.addColorStop(0, '#FFFFFF');
        g.addColorStop(0.4, meta.accent);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx2d.fillStyle = g;
        ctx2d.beginPath();
        ctx2d.arc(ox, oy, orbR * 2.1, 0, FULL_CIRCLE);
        ctx2d.fill();
      }
      if (mu > 0.75) {
        const bu = (mu - 0.75) / 0.25;
        ctx2d.fillStyle = `rgba(255, 255, 255, ${bu * 0.42})`;
        ctx2d.beginPath();
        ctx2d.arc(targetX, targetY, bu * Math.min(viewW, viewH) * 0.48, 0, FULL_CIRCLE);
        ctx2d.fill();
      }
      ctx2d.restore();
    }

    rafId = requestAnimationFrame(renderFrame);
  };

  rafId = requestAnimationFrame(renderFrame);
  return { cancel: cleanup };
}
