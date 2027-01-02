// Dedicated STR Weapon-Enhancement Forge Cutscene (HiDPI Canvas 2D)
// - Arched brick furnace with animated flickering flame, jagged coal bed, and rising embers
// - Crisp 2D forged anvil + banded oak stump centered on stage
// - Beveled uniform-number forged die starting at 1, heating from cold iron -> masterwork gold
// - Colossal 2D runic sledgehammer swings down covering the screen, swaps numeral invisibly, lifts to reveal +1
// - Mandatory final unchanged lock strike (quench / masterwork confirmation)
// - Pure timeline export is Node-safe (no DOM access at module top-level)

import {
  playForgeIntroAmbience,
  playForgeHammerWindup,
  playForgeHammerStrike,
  playOutcomeSound,
} from './soundFx.js?v=vtt14';

// ============================================================================
// PURE HELPERS & TIMELINE BUILDER (NODE-SAFE)
// ============================================================================
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function easeOutCubic(x) { return 1 - Math.pow(1 - clamp(x, 0, 1), 3); }
function easeInCubic(x) { const t = clamp(x, 0, 1); return t * t * t; }
function easeInOutCubic(x) {
  const t = clamp(x, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Deterministic weapon-enhancement hammer timeline for STR rolls.
 * Every die starts displaying 1, upgrades strictly +1 per strike up to targetVal,
 * and ends with 1 mandatory unchanged lock strike (beforeVal === afterVal === targetVal).
 */
export function buildForgeTimeline(diceList = [], sides = 6) {
  const safeList = diceList.length > 0 ? diceList : [{ value: 1, kept: true }];
  const maxFace = Math.max(1, Number(sides) || 6);
  const introMs = 950;
  const slideGapMs = 520;
  let cursor = introMs;
  const dicePlans = [];

  for (let i = 0; i < safeList.length; i += 1) {
    const rawVal = Math.round(Number(safeList[i]?.value) || 1);
    const targetVal = clamp(rawVal, 1, Math.max(maxFace, rawVal));
    const numUpgrades = Math.max(0, targetVal - 1);
    const strikes = [];
    const dieStartMs = cursor;

    for (let u = 0; u < numUpgrades; u += 1) {
      const beforeVal = u + 1;
      const afterVal = beforeVal + 1;
      let durMs;
      if (targetVal <= 6) {
        const prog = numUpgrades > 1 ? u / (numUpgrades - 1) : 1;
        durMs = Math.round(lerp(940, 1180, prog));
      } else {
        const rem = numUpgrades - 1 - u;
        if (rem === 0) durMs = 1160;
        else if (rem === 1) durMs = 1040;
        else if (rem === 2) durMs = 920;
        else durMs = Math.round(clamp(660 - (rem - 3) * 28, 500, 660));
      }
      strikes.push({
        index: strikes.length,
        startMs: cursor,
        endMs: cursor + durMs,
        durMs,
        beforeVal,
        afterVal,
        isUpgrade: true,
        isMax: afterVal >= maxFace,
      });
      cursor += durMs;
    }

    const lockDur = targetVal <= 6 ? 1420 : 1380;
    strikes.push({
      index: strikes.length,
      startMs: cursor,
      endMs: cursor + lockDur,
      durMs: lockDur,
      beforeVal: targetVal,
      afterVal: targetVal,
      isUpgrade: false,
      isMax: targetVal >= maxFace,
    });
    cursor += lockDur;

    dicePlans.push({
      idx: i,
      targetVal,
      kept: safeList[i]?.kept !== false,
      startMs: dieStartMs,
      endMs: cursor,
      strikes,
    });

    if (i < safeList.length - 1) {
      cursor += slideGapMs;
    }
  }

  return {
    introMs,
    slideGapMs,
    dicePlans,
    finaleStartMs: cursor,
  };
}

// ============================================================================
// 2D FORGE PALETTES & DRAWING HELPERS (BROWSER DOM)
// ============================================================================
const HEAT_PALETTES = [
  { bg0: '#16181f', bg1: '#2e2b2e', edge: '#7c5333', num: '#ffdfb5', glow: '#f97316', rim: '#52403a' }, // 1 cold iron
  { bg0: '#2b1310', bg1: '#532114', edge: '#c2410c', num: '#ffe6c2', glow: '#fb923c', rim: '#9a3412' }, // 2 cherry warm
  { bg0: '#42160a', bg1: '#863012', edge: '#f97316', num: '#fff3cd', glow: '#fdba74', rim: '#ea580c' }, // 3 molten orange
  { bg0: '#501f07', bg1: '#a84708', edge: '#fbbf24', num: '#fffbe6', glow: '#fde047', rim: '#f59e0b' }, // 4 blazing amber
  { bg0: '#602e08', bg1: '#c25a0a', edge: '#fde047', num: '#ffffff', glow: '#fef08a', rim: '#fbbf24' }, // 5 incandescent
  { bg0: '#76400a', bg1: '#e0820a', edge: '#fffbeb', num: '#ffffff', glow: '#fff6b3', rim: '#fef08a' }, // 6+ masterwork
];

function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function buildCritEmblemHtml(style) {
  if (style === 'shockwave') return '<div class="crit-theme-emblem is-shockwave"></div>';
  return '';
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

function drawForgeBackdrop(ctx, w, h, sec, strikeHeat) {
  const cx = w * 0.5;
  const fBot = h * 0.67;
  const fTop = h * 0.14;
  const fRad = Math.min(w * 0.25, h * 0.34);

  // Deep warm brick forge wall
  const wallGrad = ctx.createRadialGradient(cx, fBot - fRad * 0.6, fRad * 0.2, cx, h * 0.52, Math.max(w, h) * 0.72);
  wallGrad.addColorStop(0, `rgba(${105 + Math.round(strikeHeat * 75)}, ${34 + Math.round(strikeHeat * 28)}, 12, 1)`);
  wallGrad.addColorStop(0.38, '#260d07');
  wallGrad.addColorStop(0.75, '#0e0605');
  wallGrad.addColorStop(1, '#040202');
  ctx.fillStyle = wallGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle brick masonry lines
  const bh = Math.max(36, Math.round(h * 0.065));
  const bw = bh * 2;
  ctx.strokeStyle = 'rgba(0,0,0,0.52)';
  ctx.lineWidth = 2;
  for (let row = 0; row * bh < h; row += 1) {
    const y = row * bh;
    const off = (row % 2) * (bw * 0.5);
    for (let x = -bw; x < w + bw; x += bw) {
      const shade = ((row * 31 + x * 17) & 15) / 15;
      ctx.fillStyle = `rgba(38, 16, 11, ${0.14 + shade * 0.14})`;
      ctx.fillRect(x + off + 2, y + 2, bw - 4, bh - 4);
      ctx.strokeRect(x + off, y, bw, bh);
    }
  }

  // Hanging iron chains on left & right flanks
  ctx.strokeStyle = 'rgba(20, 12, 12, 0.85)';
  ctx.lineWidth = 4;
  for (const fx of [w * 0.14, w * 0.21, w * 0.79, w * 0.86]) {
    for (let y = 0; y < h * 0.58; y += 22) {
      ctx.beginPath();
      ctx.ellipse(fx, y + 10, 5.5, 10, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Arched stone furnace frame
  const framePad = fRad * 0.16;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx - fRad - framePad, fBot + 18);
  ctx.lineTo(cx - fRad - framePad, fTop + fRad);
  ctx.arc(cx, fTop + fRad, fRad + framePad, Math.PI, 0, false);
  ctx.lineTo(cx + fRad + framePad, fBot + 18);
  ctx.closePath();
  ctx.fillStyle = '#180f0d';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#3d1c11';
  ctx.stroke();

  // Keystone joints
  for (let i = 0; i <= 10; i += 1) {
    const a = Math.PI + (i / 10) * Math.PI;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * fRad, fTop + fRad + Math.sin(a) * fRad);
    ctx.lineTo(cx + Math.cos(a) * (fRad + framePad), fTop + fRad + Math.sin(a) * (fRad + framePad));
    ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }

  // Inner roaring furnace opening
  ctx.beginPath();
  ctx.moveTo(cx - fRad, fBot + 12);
  ctx.lineTo(cx - fRad, fTop + fRad);
  ctx.arc(cx, fTop + fRad, fRad, Math.PI, 0, false);
  ctx.lineTo(cx + fRad, fBot + 12);
  ctx.closePath();
  ctx.clip();

  const flicker = 0.90 + 0.10 * Math.sin(sec * 8.2) * Math.cos(sec * 12.7);
  const fireGrad = ctx.createRadialGradient(cx, fBot - 10, fRad * 0.08, cx, fBot - fRad * 0.35, fRad * 1.48);
  fireGrad.addColorStop(0, '#fff9db');
  fireGrad.addColorStop(0.24, '#ffd04d');
  fireGrad.addColorStop(0.55, '#f97316');
  fireGrad.addColorStop(0.84, '#991b1b');
  fireGrad.addColorStop(1, '#260705');
  ctx.fillStyle = fireGrad;
  ctx.fillRect(cx - fRad, fTop, fRad * 2, fBot - fTop + 20);

  // Subtle animated heat flame glow surge on hammer strike
  if (strikeHeat > 0.04) {
    ctx.fillStyle = `rgba(255, 244, 196, ${Math.min(0.45, strikeHeat * 0.28)})`;
    ctx.fillRect(cx - fRad, fTop, fRad * 2, fBot - fTop + 20);
  }

  // Soft flickering flame tongues
  for (let i = -3; i <= 3; i += 1) {
    const fx = cx + i * fRad * 0.24 + Math.sin(sec * 6.5 + i * 1.9) * 8;
    const fh = fRad * (0.68 + 0.22 * flicker + (i === 0 ? 0.28 : 0));
    const fg = ctx.createLinearGradient(fx, fBot, fx, fBot - fh);
    fg.addColorStop(0, 'rgba(255, 250, 210, 0.55)');
    fg.addColorStop(0.55, 'rgba(251, 146, 60, 0.28)');
    fg.addColorStop(1, 'rgba(239, 68, 68, 0.0)');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.ellipse(fx, fBot - fh * 0.38, fRad * 0.16, fh * 0.62, Math.sin(sec * 4.5 + i) * 0.08, 0, Math.PI * 2);
    ctx.fill();
  }

  // Jagged coal bed silhouette along hearth floor
  ctx.fillStyle = 'rgba(18, 5, 3, 0.88)';
  ctx.beginPath();
  ctx.moveTo(cx - fRad - 8, fBot + 16);
  for (let sx = -fRad - 8; sx <= fRad + 8; sx += 22) {
    const hVar = 12 + Math.abs(Math.sin(sx * 0.06) * 20) + Math.abs(Math.cos(sx * 0.14) * 10);
    ctx.lineTo(cx + sx, fBot - hVar);
  }
  ctx.lineTo(cx + fRad + 8, fBot + 16);
  ctx.closePath();
  ctx.fill();

  // Crisp forged vertical iron grate bars & horizontal cross-brace
  ctx.fillStyle = 'rgba(18, 6, 5, 0.72)';
  for (const gx of [-0.52, -0.26, 0.26, 0.52]) {
    ctx.fillRect(cx + gx * fRad - 4, fTop, 8, fBot - fTop + 14);
  }
  ctx.fillRect(cx - fRad, fBot - fRad * 0.36, fRad * 2, 9);
  ctx.restore();

  // Dark forge floor horizon below anvil line
  const floorY = h * 0.70;
  const floorGrad = ctx.createLinearGradient(0, floorY, 0, h);
  floorGrad.addColorStop(0, '#140906');
  floorGrad.addColorStop(1, '#040202');
  ctx.fillStyle = floorGrad;
  ctx.fillRect(0, floorY, w, h - floorY);

  // Furnace ambient glow bouncing onto the wall flanks
  const glowR = Math.max(w, h) * 0.58;
  const bounce = ctx.createRadialGradient(cx, fBot - 20, fRad * 0.2, cx, fBot - 20, glowR);
  bounce.addColorStop(0, `rgba(255, 145, 42, ${0.14 + strikeHeat * 0.22})`);
  bounce.addColorStop(1, 'rgba(0, 0, 0, 0.45)');
  ctx.fillStyle = bounce;
  ctx.fillRect(0, 0, w, h);
}

function drawForgeAnvil(ctx, cx, topY, unit, strikeHeat, ringProg) {
  const halfW = unit * 2.55;

  // Charred oak stump beneath anvil
  const stTop = topY + unit * 1.15;
  const stH = unit * 1.95;
  const stW = unit * 2.75;
  const stumpGrad = ctx.createLinearGradient(cx - stW * 0.5, stTop, cx + stW * 0.5, stTop);
  stumpGrad.addColorStop(0, '#120805');
  stumpGrad.addColorStop(0.5, '#2b160d');
  stumpGrad.addColorStop(1, '#0f0704');
  ctx.fillStyle = stumpGrad;
  ctx.fillRect(cx - stW * 0.5, stTop, stW, stH);
  // Bronze iron hoop bands on stump
  ctx.fillStyle = '#5c3c18';
  ctx.fillRect(cx - stW * 0.52, stTop + stH * 0.16, stW * 1.04, unit * 0.14);
  ctx.fillRect(cx - stW * 0.52, stTop + stH * 0.56, stW * 1.04, unit * 0.14);

  // Anvil body silhouette (tapered left horn, broad flat face, pinched waist, splayed feet)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx - halfW * 1.48, topY + unit * 0.14); // left horn tip
  ctx.lineTo(cx - halfW * 0.72, topY);
  ctx.lineTo(cx + halfW * 0.96, topY);
  ctx.lineTo(cx + halfW * 0.96, topY + unit * 0.42);
  ctx.quadraticCurveTo(cx + halfW * 0.46, topY + unit * 0.52, cx + halfW * 0.46, topY + unit * 0.88);
  ctx.lineTo(cx + halfW * 0.78, topY + unit * 1.24);
  ctx.lineTo(cx - halfW * 0.78, topY + unit * 1.24);
  ctx.lineTo(cx - halfW * 0.46, topY + unit * 0.88);
  ctx.quadraticCurveTo(cx - halfW * 0.46, topY + unit * 0.50, cx - halfW * 0.88, topY + unit * 0.36);
  ctx.closePath();

  const ironGrad = ctx.createLinearGradient(cx, topY, cx, topY + unit * 1.24);
  ironGrad.addColorStop(0, '#3a353a');
  ironGrad.addColorStop(0.24, '#1b1a22');
  ironGrad.addColorStop(0.75, '#0f0f15');
  ironGrad.addColorStop(1, '#261812');
  ctx.fillStyle = ironGrad;
  ctx.fill();
  ctx.strokeStyle = strikeHeat > 0.1 ? `rgba(251, 146, 60, ${0.45 + strikeHeat * 0.55})` : 'rgba(180, 125, 72, 0.42)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Heated top working plate highlight
  const topGrad = ctx.createLinearGradient(cx - halfW * 0.85, topY, cx + halfW * 0.95, topY);
  topGrad.addColorStop(0, 'rgba(251, 146, 60, 0.18)');
  topGrad.addColorStop(0.5, `rgba(255, 210, 120, ${0.42 + strikeHeat * 0.52})`);
  topGrad.addColorStop(1, 'rgba(251, 146, 60, 0.18)');
  ctx.fillStyle = topGrad;
  ctx.fillRect(cx - halfW * 0.74, topY, halfW * 1.70, Math.max(4, unit * 0.08));

  // Decorative bronze waist collar + rivets
  ctx.fillStyle = '#785020';
  ctx.fillRect(cx - halfW * 0.48, topY + unit * 0.68, halfW * 0.96, unit * 0.11);
  ctx.fillStyle = '#f59e0b';
  for (let i = -2; i <= 2; i += 1) {
    ctx.beginPath();
    ctx.arc(cx + i * halfW * 0.18, topY + unit * 0.735, Math.max(2.5, unit * 0.032), 0, Math.PI * 2);
    ctx.fill();
  }

  // Expanding molten shockwave ellipse on the anvil top face
  if (ringProg >= 0 && ringProg < 1.0) {
    const a = (1 - ringProg) * 0.92;
    const rx = unit * (0.65 + easeOutCubic(ringProg) * 2.8);
    const ry = unit * (0.14 + easeOutCubic(ringProg) * 0.24);
    ctx.save();
    ctx.strokeStyle = `rgba(255, 224, 130, ${a})`;
    ctx.shadowColor = '#f97316';
    ctx.shadowBlur = 16;
    ctx.lineWidth = Math.max(2, 6 * (1 - ringProg * 0.6));
    ctx.beginPath();
    ctx.ellipse(cx, topY + unit * 0.04, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

function drawForgedDie(ctx, x, bottomY, size, displayVal, heatTier, squashY = 1.0, kept = true) {
  const pIdx = clamp(Math.round(heatTier * (HEAT_PALETTES.length - 1)), 0, HEAT_PALETTES.length - 1);
  const pal = HEAT_PALETTES[pIdx];
  const w = size * (squashY < 0.99 ? (1 + (1 - squashY) * 0.45) : 1.0);
  const h = size * squashY;
  const y0 = bottomY - h;
  const x0 = x - w * 0.5;
  const corner = size * 0.14;

  ctx.save();
  ctx.globalAlpha = kept ? 1.0 : 0.55;

  // Ambient molten contact shadow on anvil
  const shGrad = ctx.createRadialGradient(x, bottomY, size * 0.08, x, bottomY, size * 0.72);
  shGrad.addColorStop(0, `rgba(251, 146, 60, ${0.28 + heatTier * 0.36})`);
  shGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = shGrad;
  ctx.beginPath();
  ctx.ellipse(x, bottomY + 3, size * 0.72, size * 0.16, 0, 0, Math.PI * 2);
  ctx.fill();

  // Outer forged die glow
  ctx.shadowColor = pal.glow;
  ctx.shadowBlur = size * (0.14 + heatTier * 0.32);

  // Subtle top bevel face for depth
  const depthY = size * 0.14;
  ctx.fillStyle = pal.bg1;
  ctx.beginPath();
  ctx.moveTo(x0 + corner * 0.6, y0);
  ctx.lineTo(x0 + w * 0.12, y0 - depthY);
  ctx.lineTo(x0 + w - w * 0.12, y0 - depthY);
  ctx.lineTo(x0 + w - corner * 0.6, y0);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = pal.rim;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Main front beveled forged die face
  const faceGrad = ctx.createRadialGradient(x - w * 0.15, y0 + h * 0.25, size * 0.06, x, y0 + h * 0.5, size * 0.76);
  faceGrad.addColorStop(0, pal.bg1);
  faceGrad.addColorStop(0.76, pal.bg0);
  faceGrad.addColorStop(1, '#070403');
  drawRoundedRect(ctx, x0, y0, w, h, corner);
  ctx.fillStyle = faceGrad;
  ctx.fill();
  ctx.strokeStyle = pal.edge;
  ctx.lineWidth = Math.max(2.5, size * 0.032);
  ctx.stroke();

  ctx.shadowBlur = 0;

  // Inner engraved molten trim border
  const inset = size * 0.11;
  drawRoundedRect(ctx, x0 + inset, y0 + inset, w - inset * 2, h - inset * 2, corner * 0.55);
  ctx.strokeStyle = pal.glow;
  ctx.globalAlpha = (kept ? 1.0 : 0.55) * (0.38 + heatTier * 0.52);
  ctx.lineWidth = Math.max(1.5, size * 0.018);
  ctx.stroke();
  ctx.globalAlpha = kept ? 1.0 : 0.55;

  // Crisp giant forged numeral
  const txt = String(displayVal);
  const fontSize = Math.round(size * (txt.length >= 2 ? 0.48 : 0.62));
  ctx.font = `900 ${fontSize}px Georgia, "Times New Roman", "Noto Serif KR", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.shadowColor = pal.glow;
  ctx.shadowBlur = size * (0.08 + heatTier * 0.18);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
  ctx.fillText(txt, x + 3, y0 + h * 0.52 + 4);

  ctx.fillStyle = pal.num;
  ctx.strokeStyle = pal.edge;
  ctx.lineWidth = Math.max(2.5, size * 0.022);
  ctx.strokeText(txt, x, y0 + h * 0.51);
  ctx.fillText(txt, x, y0 + h * 0.51);
  ctx.shadowBlur = 0;

  ctx.restore();
}

function drawForgeHammer(ctx, cx, cy, headW, headH, angleRad, strikeHeat) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angleRad);

  // Heavy charred oak haft extending upward
  const haftW = headW * 0.13;
  const haftH = headH * 2.8;
  const haftGrad = ctx.createLinearGradient(-haftW * 0.5, 0, haftW * 0.5, 0);
  haftGrad.addColorStop(0, '#120805');
  haftGrad.addColorStop(0.5, '#3b1f12');
  haftGrad.addColorStop(1, '#120805');
  ctx.fillStyle = haftGrad;
  ctx.fillRect(-haftW * 0.5, -headH * 0.5 - haftH, haftW, haftH);
  // Bronze wrap bands on haft
  ctx.fillStyle = '#9a6522';
  for (let i = 1; i <= 3; i += 1) {
    ctx.fillRect(-haftW * 0.56, -headH * 0.5 - haftH * (i * 0.24), haftW * 1.12, headH * 0.08);
  }

  // Massive forged iron sledgehammer head
  const hw = headW * 0.5;
  const hh = headH * 0.5;
  const hGrad = ctx.createLinearGradient(0, -hh, 0, hh);
  hGrad.addColorStop(0, '#2a2832');
  hGrad.addColorStop(0.45, '#17171f');
  hGrad.addColorStop(0.88, '#2b1812');
  hGrad.addColorStop(1, '#ea580c');
  drawRoundedRect(ctx, -hw, -hh, headW, headH, headH * 0.10);
  ctx.fillStyle = hGrad;
  ctx.fill();
  ctx.strokeStyle = strikeHeat > 0.1 ? '#fdba74' : '#785024';
  ctx.lineWidth = Math.max(3, headH * 0.025);
  ctx.stroke();

  // Bronze collar bands on hammer flanks
  ctx.fillStyle = '#8a5a1e';
  ctx.fillRect(-hw * 0.56, -hh, headW * 0.075, headH);
  ctx.fillRect(hw * 0.485, -hh, headW * 0.075, headH);

  // Glowing molten cross rune on hammer center face
  ctx.save();
  ctx.shadowColor = '#f97316';
  ctx.shadowBlur = 14 + strikeHeat * 24;
  ctx.fillStyle = strikeHeat > 0.2 ? '#fef08a' : '#f97316';
  ctx.fillRect(-hw * 0.16, -hh * 0.56, headW * 0.16, headH * 0.56);
  ctx.fillRect(-hw * 0.34, -hh * 0.16, headW * 0.34, headH * 0.16);
  ctx.restore();

  // Molten bottom striking edge glow
  ctx.fillStyle = `rgba(255, 224, 130, ${0.42 + strikeHeat * 0.55})`;
  ctx.fillRect(-hw * 0.94, hh - headH * 0.08, headW * 0.94 * 2, headH * 0.08);

  ctx.restore();
}

// ============================================================================
// DEDICATED STR WEAPON-ENHANCEMENT 2D FORGE CUTSCENE ORCHESTRATOR
// ============================================================================
export function playForgeStrCutscene(ctxOrOpts = {}, maybeOpts = null) {
  const opts = maybeOpts || ctxOrOpts || {};
  const {
    msg,
    actorInfo = {},
    parsed = { dice: [], modText: '' },
    diceList = [],
    sides = 6,
    theme,
    isCrit = false,
    isCombat = true,
    isMonster = false,
    outcomeTier = 'neutral',
    outcomeLabel = '',
    title = '',
    badgeText = 'STR · 힘',
    onFireToken,
    onDone,
  } = opts;

  const p = msg?.payload || {};
  const actorName = actorInfo.name || msg?.senderName || '모험가';
  const actorImage = actorInfo.imageUrl || '';
  const initials = String(actorName).trim().slice(0, 2).toUpperCase() || '?';
  const effSides = Math.max(2, Number(sides) || 6);

  const timeline = buildForgeTimeline(diceList, effSides);
  const { dicePlans, finaleStartMs } = timeline;
  const N = dicePlans.length;

  const overlay = document.createElement('div');
  overlay.className = [
    'impact-overlay',
    'is-cinema-3d',
    'is-cinema-forge',
    `tier-${outcomeTier}`,
    theme?.cssClass || 'theme-str',
    isCombat ? 'is-combat' : 'is-noncombat',
    isMonster ? 'is-monster' : '',
  ].filter(Boolean).join(' ');
  overlay.setAttribute('role', 'status');
  overlay.setAttribute('aria-live', 'polite');

  overlay.innerHTML = `
    <canvas class="cinema-clock-canvas" id="cinemaForgeCanvas"></canvas>
    <div class="cinema-vignette"></div>
    <div class="cinema-forge-flash" id="cinemaForgeFlash"></div>
    <div class="cinema-forge-badge" id="cinemaForgeBadge"></div>
    <div class="cinema-letterbox top"></div>
    <div class="cinema-hud-top">
      <span class="impact-actor-badge">${esc(badgeText)}</span>
      <span class="impact-actor-name">${esc(actorName)}</span>
      <span class="impact-move-title">${esc(title)}</span>
      <span class="cinema-die-counter" id="cinemaDieCounter">FORGE</span>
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
            <div class="crit-kicker">${esc(theme?.critKicker || 'MIGHT CRITICAL')}</div>
            <div class="crit-headline">${esc(theme?.critHeadline || '일격필살!!')}</div>
            <div class="crit-sub">${esc(actorName)} · ${esc(title)} · ${esc(p.total ?? '')}</div>
          </div>
        </div>
      </div>
    ` : ''}
  `;

  document.body.appendChild(overlay);
  const canvas = overlay.querySelector('#cinemaForgeCanvas');
  const ctx2d = canvas.getContext('2d');
  const counterEl = overlay.querySelector('#cinemaDieCounter');
  const tallyBar = overlay.querySelector('#cinemaTallyBar');
  const forgeFlashEl = overlay.querySelector('#cinemaForgeFlash');
  const forgeBadgeEl = overlay.querySelector('#cinemaForgeBadge');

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

  // Ambient rising furnace embers + molten impact sparks
  const embers = Array.from({ length: 58 }, () => ({
    x: Math.random(),
    y: Math.random(),
    vx: (Math.random() - 0.5) * 0.025,
    vy: -0.08 - Math.random() * 0.14,
    r: 1.4 + Math.random() * 2.6,
    phase: Math.random() * Math.PI * 2,
  }));
  const sparks = [];
  const spawnSparks = (ox, oy, count = 65, power = 1.0) => {
    for (let i = 0; i < count; i += 1) {
      if (sparks.length >= 120) sparks.shift();
      const ang = -Math.PI * 0.08 - Math.random() * Math.PI * 0.84;
      const spd = (240 + Math.random() * 480) * power;
      sparks.push({
        x: ox + (Math.random() - 0.5) * 60,
        y: oy + (Math.random() - 0.5) * 16,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        age: 0,
        life: 0.45 + Math.random() * 0.58,
        r: 2.2 + Math.random() * 3.8,
        col: i % 3 === 0 ? '#fef08a' : (i % 2 === 0 ? '#fb923c' : '#f97316'),
      });
    }
  };

  let badgeTimer = null;
  const showForgeBadge = (text, cls = '') => {
    if (!forgeBadgeEl) return;
    if (badgeTimer) clearTimeout(badgeTimer);
    forgeBadgeEl.className = `cinema-forge-badge ${cls}`;
    forgeBadgeEl.textContent = text;
    void forgeBadgeEl.offsetWidth;
    forgeBadgeEl.classList.add('show');
    badgeTimer = setTimeout(() => forgeBadgeEl.classList.remove('show'), 640);
  };

  const triggerForgeFlash = () => {
    if (!forgeFlashEl) return;
    forgeFlashEl.classList.remove('active');
    void forgeFlashEl.offsetWidth;
    forgeFlashEl.classList.add('active');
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

  const dieDisplayVal = dicePlans.map(() => 1);
  const dieLocked = dicePlans.map(() => false);
  const strikeState = dicePlans.map((pItem) => pItem.strikes.map(() => ({ windup: false, hit: false, reveal: false })));

  let strikeHeat = 0;
  let ringStartMs = -9999;
  let shakeStartMs = -9999;
  let shakeStrength = 0;
  let finaleFired = false;
  let finished = false;
  let rafId = null;
  let lastNow = performance.now();
  const startMs = lastNow;
  const timers = [];

  playForgeIntroAmbience();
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

    strikeHeat = Math.max(0, strikeHeat - dtSec * 1.55);

    const inIntro = elapsed < timeline.introMs;
    const inFinale = elapsed >= finaleStartMs;
    let activeIdx = 0;
    for (let i = 0; i < N; i += 1) {
      if (elapsed >= dicePlans[i].startMs) activeIdx = i;
    }
    if (counterEl) {
      counterEl.textContent = inIntro ? 'FORGE' : (inFinale ? 'FORGED' : `DIE ${activeIdx + 1} / ${N}`);
    }

    const unit = Math.min(viewW * 0.14, viewH * 0.155);
    const anvilTopY = viewH * 0.67;
    const dieSize = N >= 3 ? unit * 1.05 : (N === 2 ? unit * 1.24 : unit * 1.42);
    const centerX = viewW * 0.5;

    const getWingX = (i) => {
      if (N === 1) return centerX;
      if (N === 2) return centerX + (i === 0 ? -unit * 1.32 : unit * 1.32);
      const spacing = Math.min(unit * 1.32, (unit * 3.8) / Math.max(1, N - 1));
      return centerX + (i - (N - 1) * 0.5) * spacing;
    };

    let hammerVisible = true;
    let hammerX = centerX;
    let hammerY = -viewH * 0.4;
    let hammerW = Math.max(viewW * 0.68, unit * 5.2);
    let hammerH = Math.max(viewH * 0.34, unit * 2.4);
    let hammerAngle = -0.05;
    let dieSquashY = 1.0;

    if (inIntro) {
      const u = easeInOutCubic(clamp(elapsed / timeline.introMs, 0, 1));
      hammerY = lerp(-viewH * 0.55, -viewH * 0.08, u);
      hammerAngle = lerp(-0.18, -0.06, u);
    } else if (!inFinale) {
      const plan = dicePlans[activeIdx];
      let activeStrike = null;
      for (const st of plan.strikes) {
        if (elapsed >= st.startMs && elapsed <= st.endMs) {
          activeStrike = st;
          break;
        }
      }

      if (activeStrike) {
        const sFlags = strikeState[activeIdx][activeStrike.index];
        const u = clamp((elapsed - activeStrike.startMs) / activeStrike.durMs, 0, 1);

        if (!sFlags.windup) {
          sFlags.windup = true;
          playForgeHammerWindup(activeStrike.beforeVal, effSides);
        }

        const coverY = anvilTopY - dieSize * 0.52;
        if (u < 0.44) {
          const wu = easeOutCubic(u / 0.44);
          hammerX = centerX + Math.sin(sec * 56) * 4 * wu;
          hammerY = lerp(viewH * 0.04, -viewH * 0.14, wu);
          hammerAngle = lerp(-0.04, -0.14, wu);
        } else if (u < 0.54) {
          // Rapid heavy downswing straight over the die, covering center screen!
          const du = easeInCubic((u - 0.44) / 0.10);
          hammerX = centerX;
          hammerY = lerp(-viewH * 0.14, coverY, du);
          hammerAngle = lerp(-0.14, 0.0, du);
          hammerW *= lerp(1.0, 1.38, du);
          hammerH *= lerp(1.0, 1.48, du);
        } else if (u < 0.63) {
          // Hitstop covering the die invisibly while numeral swaps
          hammerX = centerX + Math.sin(sec * 92) * 5;
          hammerY = coverY + Math.cos(sec * 78) * 3;
          hammerAngle = 0;
          hammerW *= 1.40;
          hammerH *= 1.50;
        } else if (u < 0.87) {
          // Lift back up to unveil the newly forged glowing numeral!
          const lu = easeOutCubic((u - 0.63) / 0.24);
          hammerX = centerX;
          hammerY = lerp(coverY, -viewH * 0.08, lu);
          hammerAngle = lerp(0, -0.08, lu);
          hammerW *= lerp(1.40, 1.0, lu);
          hammerH *= lerp(1.50, 1.0, lu);
        } else {
          hammerY = lerp(-viewH * 0.08, -viewH * 0.12, (u - 0.87) / 0.13);
          hammerAngle = -0.08;
        }

        if (u >= 0.54 && !sFlags.hit) {
          sFlags.hit = true;
          dieDisplayVal[activeIdx] = activeStrike.afterVal;
          strikeHeat = activeStrike.isUpgrade ? (activeStrike.isMax ? 1.45 : 1.0) : (activeStrike.isMax ? 1.6 : 0.9);
          ringStartMs = elapsed;
          shakeStartMs = elapsed;
          shakeStrength = activeStrike.isMax ? 18 : (activeStrike.isUpgrade ? 12 : 15);
          playForgeHammerStrike(activeStrike.afterVal, effSides, activeStrike.isUpgrade);
          spawnSparks(centerX, anvilTopY - dieSize * 0.25, activeStrike.isMax ? 84 : 62, activeStrike.isMax ? 1.25 : 1.0);
          triggerForgeFlash();
        }

        if (u >= 0.72 && !sFlags.reveal) {
          sFlags.reveal = true;
          if (activeStrike.isUpgrade) {
            showForgeBadge(activeStrike.isMax ? `★ ${activeStrike.afterVal} MAX` : `▲ ${activeStrike.afterVal}`, activeStrike.isMax ? 'is-max' : '');
          } else {
            showForgeBadge(activeStrike.isMax ? `MAX 확정 · ${activeStrike.afterVal}` : `확정 · ${activeStrike.afterVal}`, activeStrike.isMax ? 'is-max is-lock' : 'is-lock');
          }
        }

        if (u >= 0.54 && u < 0.78) {
          const sq = (u - 0.54) / 0.24;
          dieSquashY = 1.0 - 0.18 * Math.exp(-sq * 7.2) * Math.cos(sq * 18.0);
        }

        if (!activeStrike.isUpgrade && u >= 0.86 && !dieLocked[activeIdx]) {
          dieLocked[activeIdx] = true;
          addTallyChip(plan);
        }
      } else {
        hammerVisible = false;
      }
    } else {
      hammerVisible = false;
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

    // Damped impact camera shake
    let shX = 0, shY = 0;
    const shAge = (elapsed - shakeStartMs) / 1000;
    if (shakeStartMs > 0 && shAge < 0.50) {
      const amp = shakeStrength * Math.exp(-shAge * 8.5);
      shX = Math.sin(shAge * 80) * amp;
      shY = Math.cos(shAge * 66) * amp * 0.85;
    }

    // ---- RENDER HIDPI 2D FORGE ----
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx2d.save();
    ctx2d.translate(shX, shY);

    drawForgeBackdrop(ctx2d, viewW, viewH, sec, strikeHeat);

    // Rising ambient furnace embers behind anvil
    for (const em of embers) {
      em.y += em.vy * dtSec;
      em.x += (em.vx + Math.sin(sec * 1.5 + em.phase) * 0.012) * dtSec;
      if (em.y < -0.04) {
        em.y = 0.72 + Math.random() * 0.14;
        em.x = 0.15 + Math.random() * 0.70;
      }
      const a = 0.25 + 0.35 * Math.sin(sec * 3.0 + em.phase);
      ctx2d.fillStyle = `rgba(255, 195, 92, ${a})`;
      ctx2d.beginPath();
      ctx2d.arc(em.x * viewW, em.y * viewH, em.r, 0, Math.PI * 2);
      ctx2d.fill();
    }

    const ringProg = ringStartMs > 0 ? clamp((elapsed - ringStartMs) / 720, 0, 1) : -1;
    drawForgeAnvil(ctx2d, centerX, anvilTopY, unit, strikeHeat, ringProg);

    // Draw uniform-number forged dice on anvil
    for (let i = 0; i < N; i += 1) {
      const plan = dicePlans[i];
      if (!inIntro && !inFinale && elapsed < plan.startMs - timeline.slideGapMs) continue;
      if (inIntro && i > 0) continue;

      let dx = centerX;
      let dyBottom = anvilTopY + 2;
      let sq = 1.0;

      if (inFinale) {
        dx = getWingX(i);
      } else if (elapsed > plan.endMs) {
        const slU = easeOutCubic(clamp((elapsed - plan.endMs) / timeline.slideGapMs, 0, 1));
        dx = lerp(centerX, getWingX(i), slU);
      } else if (!inIntro && elapsed < plan.startMs) {
        const drU = easeOutCubic(clamp((elapsed - (plan.startMs - timeline.slideGapMs)) / timeline.slideGapMs, 0, 1));
        dyBottom = lerp(anvilTopY - viewH * 0.42, anvilTopY + 2, drU);
      } else if (i === activeIdx && !inIntro) {
        sq = dieSquashY;
      }

      const val = dieDisplayVal[i];
      const heatTier = (val - 1) / Math.max(1, Math.min(effSides, 6) - 1);
      drawForgedDie(ctx2d, dx, dyBottom, dieSize, val, clamp(heatTier, 0, 1), sq, plan.kept);
    }

    // Colossal 2D runic hammer sweeping over the die
    if (hammerVisible) {
      drawForgeHammer(ctx2d, hammerX, hammerY, hammerW, hammerH, hammerAngle, strikeHeat);
    }

    // Hot molten sparks bouncing off anvil
    for (let si = sparks.length - 1; si >= 0; si -= 1) {
      const sp = sparks[si];
      sp.age += dtSec;
      if (sp.age >= sp.life) { sparks.splice(si, 1); continue; }
      sp.vy += 980 * dtSec;
      sp.x += sp.vx * dtSec;
      sp.y += sp.vy * dtSec;
      if (sp.y > anvilTopY && Math.abs(sp.x - centerX) < unit * 2.5) {
        sp.y = anvilTopY;
        sp.vy = -Math.abs(sp.vy) * 0.45;
      }
      const a = 1 - sp.age / sp.life;
      ctx2d.save();
      ctx2d.globalAlpha = a;
      ctx2d.fillStyle = sp.col;
      ctx2d.beginPath();
      ctx2d.arc(sp.x, sp.y, sp.r * (0.4 + 0.6 * a), 0, Math.PI * 2);
      ctx2d.fill();
      ctx2d.restore();
    }

    ctx2d.restore();
    rafId = requestAnimationFrame(renderFrame);
  };

  rafId = requestAnimationFrame(renderFrame);
  return { cancel: cleanup };
}
