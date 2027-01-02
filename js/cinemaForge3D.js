// Dedicated 3D STR Forge Cutscene (Weapon-Enhancement Style)
// - Blazing arched furnace backdrop + sculpted 3D anvil & stump + colossal runic sledgehammer
// - Uniform-number forged die: EVERY face shows the exact same glowing value, starting at 1
// - Giant hammer swings down covering the screen, swaps the numeral invisibly, lifts to reveal +1
// - Mandatory final unchanged lock strike (quench / masterwork confirmation)
// - Pure geometry & timeline exports are Node-safe (no DOM access at module top-level)

import {
  playForgeIntroAmbience,
  playForgeHammerWindup,
  playForgeHammerStrike,
  playOutcomeSound,
} from './soundFx.js?v=vtt14';

// ============================================================================
// PURE HELPERS & SCULPT MESH BUILDER (NODE-SAFE)
// ============================================================================
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function easeOutCubic(x) { return 1 - Math.pow(1 - clamp(x, 0, 1), 3); }
function easeInCubic(x) { const t = clamp(x, 0, 1); return t * t * t; }
function easeInOutCubic(x) {
  const t = clamp(x, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
function lerp(a, b, t) { return a + (b - a) * t; }
function lerpVec(a, b, t) { return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; }
function vSub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vCross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
function vNorm(a) {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-8 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
}
function vDot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

class ForgeMeshBuilder {
  constructor() {
    this.pos = [];
    this.norm = [];
    this.ao = [];
    this.mat = [];
    this.idx = [];
  }

  addQuad(a, b, c, d, matId = 0, ao = 1.0, refCenter = null) {
    let p0 = a, p1 = b, p2 = c, p3 = d;
    let n = vNorm(vCross(vSub(p1, p0), vSub(p2, p0)));
    if (refCenter) {
      const fcen = [
        (p0[0] + p1[0] + p2[0] + p3[0]) * 0.25,
        (p0[1] + p1[1] + p2[1] + p3[1]) * 0.25,
        (p0[2] + p1[2] + p2[2] + p3[2]) * 0.25,
      ];
      if (vDot(n, vSub(fcen, refCenter)) < 0) {
        p1 = d;
        p3 = b;
        n = [-n[0], -n[1], -n[2]];
      }
    }
    const base = this.pos.length / 3;
    for (const p of [p0, p1, p2, p3]) {
      this.pos.push(p[0], p[1], p[2]);
      this.norm.push(n[0], n[1], n[2]);
      this.ao.push(ao);
      this.mat.push(matId);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  addTaperedBox(cy0, cy1, x0Min, x0Max, z0Min, z0Max, x1Min, x1Max, z1Min, z1Max, matId = 0, topMat = null, aoTop = 1.0, aoBot = 0.45) {
    const b0 = [x0Min, cy0, z0Min];
    const b1 = [x0Max, cy0, z0Min];
    const b2 = [x0Max, cy0, z0Max];
    const b3 = [x0Min, cy0, z0Max];
    const t0 = [x1Min, cy1, z1Min];
    const t1 = [x1Max, cy1, z1Min];
    const t2 = [x1Max, cy1, z1Max];
    const t3 = [x1Min, cy1, z1Max];
    const cen = [
      (x0Min + x0Max + x1Min + x1Max) * 0.25,
      (cy0 + cy1) * 0.5,
      (z0Min + z0Max + z1Min + z1Max) * 0.25,
    ];
    // Top / Bottom / Sides with guaranteed outward CCW normals
    this.addQuad(t3, t2, t1, t0, topMat !== null ? topMat : matId, aoTop, cen);
    this.addQuad(b0, b1, b2, b3, matId, aoBot, cen);
    this.addQuad(b3, b2, t2, t3, matId, (aoTop + aoBot) * 0.5, cen); // +Z front
    this.addQuad(b1, b0, t0, t1, matId, (aoTop + aoBot) * 0.5, cen); // -Z back
    this.addQuad(b2, b1, t1, t2, matId, (aoTop + aoBot) * 0.52, cen); // +X right
    this.addQuad(b0, b3, t3, t0, matId, (aoTop + aoBot) * 0.52, cen); // -X left
  }

  addBox(cx, cy, cz, sx, sy, sz, matId = 0, topMat = null, aoTop = 1.0, aoBot = 0.55) {
    const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
    this.addTaperedBox(cy - hy, cy + hy, cx - hx, cx + hx, cz - hz, cz + hz, cx - hx, cx + hx, cz - hz, cz + hz, matId, topMat, aoTop, aoBot);
  }

  addCylinder(cx, cy0, cy1, cz, r0, r1, segs = 16, matId = 0, ao0 = 0.5, ao1 = 0.95) {
    const rings = [];
    for (let ring = 0; ring <= 1; ring += 1) {
      const y = ring === 0 ? cy0 : cy1;
      const r = ring === 0 ? r0 : r1;
      const ao = ring === 0 ? ao0 : ao1;
      const arr = [];
      for (let i = 0; i < segs; i += 1) {
        const ang = (i / segs) * Math.PI * 2;
        arr.push([cx + Math.cos(ang) * r, y, cz + Math.sin(ang) * r, ao]);
      }
      rings.push(arr);
    }
    const cen = [cx, (cy0 + cy1) * 0.5, cz];
    for (let i = 0; i < segs; i += 1) {
      const j = (i + 1) % segs;
      const a = rings[0][i], b = rings[0][j], c = rings[1][j], d = rings[1][i];
      this.addQuad([a[0], a[1], a[2]], [b[0], b[1], b[2]], [c[0], c[1], c[2]], [d[0], d[1], d[2]], matId, (a[3] + d[3]) * 0.5, cen);
    }
    // Top & bottom caps
    const topBase = this.pos.length / 3;
    this.pos.push(cx, cy1, cz); this.norm.push(0, 1, 0); this.ao.push(ao1); this.mat.push(matId);
    for (let i = 0; i < segs; i += 1) {
      const p = rings[1][i];
      this.pos.push(p[0], p[1], p[2]); this.norm.push(0, 1, 0); this.ao.push(ao1); this.mat.push(matId);
    }
    for (let i = 0; i < segs; i += 1) {
      const j = (i + 1) % segs;
      this.idx.push(topBase, topBase + 1 + j, topBase + 1 + i);
    }
    const botBase = this.pos.length / 3;
    this.pos.push(cx, cy0, cz); this.norm.push(0, -1, 0); this.ao.push(ao0); this.mat.push(matId);
    for (let i = 0; i < segs; i += 1) {
      const p = rings[0][i];
      this.pos.push(p[0], p[1], p[2]); this.norm.push(0, -1, 0); this.ao.push(ao0); this.mat.push(matId);
    }
    for (let i = 0; i < segs; i += 1) {
      const j = (i + 1) % segs;
      this.idx.push(botBase, botBase + 1 + i, botBase + 1 + j);
    }
  }

  addHornX(xBase, xTip, yCenter, zCenter, rBaseY, rBaseZ, rTipY, rTipZ, segs = 12, slices = 5, matId = 0) {
    const rings = [];
    for (let s = 0; s <= slices; s += 1) {
      const t = s / slices;
      const x = lerp(xBase, xTip, t);
      const ry = lerp(rBaseY, rTipY, Math.pow(t, 0.85));
      const rz = lerp(rBaseZ, rTipZ, Math.pow(t, 0.85));
      const yc = yCenter + lerp(0.0, 0.14, t) - t * t * 0.28;
      const ring = [];
      for (let i = 0; i < segs; i += 1) {
        const ang = (i / segs) * Math.PI * 2;
        ring.push([x, yc + Math.sin(ang) * ry, zCenter + Math.cos(ang) * rz]);
      }
      rings.push(ring);
    }
    for (let s = 0; s < slices; s += 1) {
      const rA = rings[s], rB = rings[s + 1];
      const cx = (lerp(xBase, xTip, s / slices) + lerp(xBase, xTip, (s + 1) / slices)) * 0.5;
      for (let i = 0; i < segs; i += 1) {
        const j = (i + 1) % segs;
        this.addQuad(rA[i], rA[j], rB[j], rB[i], matId, 0.65 + (s / slices) * 0.28, [cx, yCenter - 0.1, zCenter]);
      }
    }
    // Tip cap
    const tip = rings[slices];
    const tipBase = this.pos.length / 3;
    this.pos.push(xTip - 0.08, yCenter - 0.14, zCenter);
    this.norm.push(-1, 0, 0);
    this.ao.push(0.95);
    this.mat.push(matId);
    for (const p of tip) {
      this.pos.push(p[0], p[1], p[2]);
      this.norm.push(-1, 0, 0);
      this.ao.push(0.95);
      this.mat.push(matId);
    }
    for (let i = 0; i < segs; i += 1) {
      const j = (i + 1) % segs;
      this.idx.push(tipBase, tipBase + 1 + i, tipBase + 1 + j);
    }
  }

  build() {
    const vertexCount = this.pos.length / 3;
    if (vertexCount >= 65535) {
      throw new Error(`[cinemaForge3D] Vertex limit exceeded: ${vertexCount}`);
    }
    return {
      positions: new Float32Array(this.pos),
      normals: new Float32Array(this.norm),
      aos: new Float32Array(this.ao),
      mats: new Float32Array(this.mat),
      indices: new Uint16Array(this.idx),
      vertexCount,
      indexCount: this.idx.length,
    };
  }
}

/**
 * Procedural sculpted 3D blacksmith anvil + banded oak stump + dark forge floor.
 * Top flat working face sits EXACTLY at y = 0.0 spanning x in [-3.25, 3.25], z in [-1.75, 1.75].
 * mat: 0=dark iron, 1=bronze/runic trim, 2=charred wood, 3=heated anvil top.
 */
export function buildForgeAnvilMesh() {
  const mb = new ForgeMeshBuilder();

  // Main anvil face block (top EXACTLY at y = 0.0 with mat=3 for radial molten shockwave)
  mb.addTaperedBox(-0.56, 0.0, -3.10, 3.10, -1.66, 1.66, -3.25, 3.25, -1.75, 1.75, 0, 3, 1.0, 0.62);
  // Subtle bronze runic collar strip under top slab
  mb.addTaperedBox(-0.68, -0.56, -2.72, 2.72, -1.42, 1.42, -3.05, 3.05, -1.62, 1.62, 1, null, 0.85, 0.60);
  // Tapered left conical horn
  mb.addHornX(-3.0, -5.9, -0.34, 0, 0.42, 0.92, 0.08, 0.12, 14, 7, 0);
  // Stepped right heel + hardy rim accent
  mb.addTaperedBox(-0.62, -0.06, 3.20, 4.35, -1.28, 1.28, 3.20, 4.55, -1.35, 1.35, 0, 3, 0.92, 0.56);
  mb.addBox(3.98, -0.04, 0.0, 0.66, 0.06, 0.66, 1, 1, 0.95, 0.72);
  // Pinched sculpted waist
  mb.addTaperedBox(-1.46, -0.68, -1.72, 1.72, -1.04, 1.04, -2.30, 2.30, -1.26, 1.26, 0, null, 0.62, 0.42);
  // Forged waist reinforcing bronze belt + studs
  mb.addBox(0, -1.08, 0, 3.85, 0.16, 2.36, 1, 1, 0.78, 0.58);
  for (const sx of [-1.4, -0.5, 0.5, 1.4]) {
    mb.addBox(sx, -1.08, 1.20, 0.16, 0.16, 0.14, 1, 1, 0.95, 0.7);
    mb.addBox(sx, -1.08, -1.20, 0.16, 0.16, 0.14, 1, 1, 0.95, 0.7);
  }
  // Splayed forged base feet
  mb.addTaperedBox(-1.98, -1.46, -2.65, 2.65, -1.85, 1.85, -1.85, 1.85, -1.16, 1.16, 0, null, 0.55, 0.36);
  mb.addBox(0, -2.06, 0, 5.55, 0.18, 3.85, 1, 1, 0.68, 0.44);
  // Corner anchor iron spikes on feet
  for (const sx of [-2.45, 2.45]) {
    for (const sz of [-1.55, 1.55]) {
      mb.addBox(sx, -1.98, sz, 0.42, 0.24, 0.42, 0, 1, 0.78, 0.45);
    }
  }

  // Banded charred oak stump down to y = -3.8
  mb.addCylinder(0, -3.8, -2.15, 0, 2.95, 2.60, 16, 2, 0.32, 0.62);
  // Two thick hammered bronze iron hoops binding the oak stump
  mb.addCylinder(0, -2.55, -2.35, 0, 2.74, 2.70, 16, 1, 0.64, 0.80);
  mb.addCylinder(0, -3.38, -3.18, 0, 2.96, 2.92, 16, 1, 0.52, 0.68);
  // Side iron tool rings on stump
  mb.addBox(2.74, -2.45, 0.25, 0.24, 0.22, 0.52, 0, 1, 0.8, 0.55);
  mb.addBox(-2.74, -2.45, 0.25, 0.24, 0.22, 0.52, 0, 1, 0.8, 0.55);

  // Dark stone forge floor slab at y = -3.8 + flanking stone hearth ledges
  mb.addBox(0, -4.05, -2.0, 36.0, 0.50, 28.0, 0, 0, 0.48, 0.25);
  mb.addBox(-7.8, -2.2, -5.2, 3.2, 3.2, 2.6, 2, 0, 0.58, 0.28);
  mb.addBox(7.8, -2.2, -5.2, 3.2, 3.2, 2.6, 2, 0, 0.58, 0.28);
  // Quench bucket / iron ingot stacks on floor flanks for grounded workshop silhouette
  mb.addCylinder(-6.2, -3.8, -2.05, 1.4, 1.15, 1.32, 12, 2, 0.34, 0.62);
  mb.addCylinder(-6.2, -2.48, -2.34, 1.4, 1.34, 1.35, 12, 1, 0.66, 0.82);
  mb.addCylinder(6.2, -3.8, -2.95, 1.6, 1.25, 1.25, 8, 0, 0.42, 0.66);
  for (let i = 0; i < 3; i += 1) {
    mb.addTaperedBox(-3.8 + i * 0.46, -3.38 + i * 0.46, 5.1, 7.1, -1.5, -0.5, 5.3, 6.9, -1.38, -0.62, i === 2 ? 3 : 0, i === 2 ? 3 : 1, 0.88, 0.52);
  }

  // Ornamental forged bevel rivets along anvil front edge
  for (let i = -3; i <= 3; i += 1) {
    mb.addBox(i * 0.88, -0.32, 1.72, 0.14, 0.14, 0.10, 1, 1, 0.92, 0.62);
    mb.addBox(i * 0.88, -0.32, -1.72, 0.14, 0.14, 0.10, 1, 1, 0.92, 0.62);
  }

  return mb.build();
}

/**
 * Massive 3D forged runic sledgehammer centered on origin.
 * Width ≈ 6.2, height ≈ 3.5, depth ≈ 4.2 so sweeping down near camera fills/covers the screen!
 * Striking face sits at bottom (y = -1.75) with glowing mat=3.
 */
export function buildForgeHammerMesh() {
  const mb = new ForgeMeshBuilder();

  // Central octagonal-beveled colossal iron head core
  mb.addBox(0, 0, 0, 5.4, 2.85, 3.6, 0, 0, 0.92, 0.62);
  // Wide flared front & bottom beveled striking face (covers screen cleanly!)
  mb.addTaperedBox(-1.75, -1.42, -3.15, 3.15, -2.12, 2.12, -2.80, 2.80, -1.86, 1.86, 3, 0, 0.95, 0.95);
  // Chamfered upper crown plate
  mb.addTaperedBox(1.42, 1.75, -2.80, 2.80, -1.86, 1.86, -2.42, 2.42, -1.52, 1.52, 0, 1, 1.0, 0.72);
  // Heavy runic bronze collar bands framing both flanks of the head
  for (const sx of [-1.75, 1.75]) {
    mb.addBox(sx, 0, 0, 0.34, 3.04, 3.84, 1, 1, 0.96, 0.74);
  }
  // Center front/back runic plate + glowing molten core strips
  for (const sz of [-1.84, 1.84]) {
    mb.addBox(0, 0, sz, 2.35, 2.15, 0.16, 1, 1, 0.98, 0.76);
    mb.addBox(0, 0, sz * 1.03, 1.25, 1.15, 0.10, 3, 3, 1.0, 0.95);
    mb.addBox(0, 0, sz * 1.06, 0.42, 1.95, 0.08, 3, 3, 1.0, 0.95);
    mb.addBox(0, 0, sz * 1.06, 1.95, 0.38, 0.08, 3, 3, 1.0, 0.95);
  }
  // Side forged cheek wedges
  for (const sx of [-2.95, 2.95]) {
    mb.addTaperedBox(-1.25, 1.25, sx - 0.38, sx + 0.38, -1.45, 1.45, sx - 0.25, sx + 0.25, -1.25, 1.25, 0, 1, 0.88, 0.58);
  }
  // Thick bronze eye socket collar where haft enters
  mb.addCylinder(0, 1.65, 2.38, 0, 0.98, 0.78, 12, 1, 0.82, 0.98);
  // Massive charred-oak + iron-wrapped hammer haft extending upward along +Y
  mb.addCylinder(0, 2.35, 9.2, 0, 0.52, 0.46, 12, 2, 0.62, 0.88);
  for (const ry of [3.5, 5.0, 6.5, 8.0]) {
    mb.addCylinder(0, ry - 0.12, ry + 0.12, 0, 0.56, 0.56, 12, 1, 0.78, 0.92);
  }

  return mb.build();
}

/**
 * Deterministic weapon-enhancement hammer timeline for STR rolls.
 * Every die starts displaying 1, upgrades strictly +1 per strike up to targetVal,
 * and ends with 1 mandatory unchanged lock strike (beforeVal === afterVal === targetVal).
 */
export function buildForgeTimeline(diceList = [], sides = 6) {
  const safeList = diceList.length > 0 ? diceList : [{ value: 1, kept: true }];
  const maxFace = Math.max(1, Number(sides) || 6);
  const introMs = 1050;
  const slideGapMs = 480;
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
        durMs = Math.round(lerp(980, 1220, prog));
      } else {
        const rem = numUpgrades - 1 - u; // 0 = last upgrade
        if (rem === 0) durMs = 1200;
        else if (rem === 1) durMs = 1080;
        else if (rem === 2) durMs = 950;
        else durMs = Math.round(clamp(680 - (rem - 3) * 28, 520, 680));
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

    // Mandatory final unchanged lock strike
    const lockDur = targetVal <= 6 ? 1480 : 1450;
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
// FORGE SHADERS & POT TEXTURES (BROWSER DOM)
// ============================================================================
const FORGE_WALL_VS = `
  attribute vec3 aPos;
  attribute vec2 aUv;
  uniform mat4 uVP;
  varying vec2 vUv;
  void main() {
    vUv = aUv;
    gl_Position = uVP * vec4(aPos, 1.0);
  }
`;

const FORGE_WALL_FS = `
  precision mediump float;
  uniform sampler2D uTex;
  uniform float uTime;
  uniform float uStrikeHeat;
  varying vec2 vUv;
  void main() {
    vec2 uv = vUv;
    // Arched furnace mouth mask centered at (0.5, 0.52)
    vec2 fc = (uv - vec2(0.5, 0.58)) * vec2(2.6, 1.9);
    float archDist = length(vec2(fc.x, max(fc.y, 0.0)));
    float inMouth = (1.0 - smoothstep(0.45, 0.72, archDist)) * smoothstep(0.08, 0.30, uv.y) * (1.0 - smoothstep(0.84, 0.96, uv.y));
    float flicker = 0.85 + 0.15 * sin(uTime * 7.2 + uv.x * 16.0) * sin(uTime * 11.3 - uv.y * 12.0);
    // Rising molten heat distortion inside the furnace opening
    float shimmer = sin(uv.y * 38.0 - uTime * 9.5 + sin(uv.x * 24.0) * 1.4) * 0.0010 * inMouth;
    vec3 col = texture2D(uTex, vec2(clamp(uv.x + shimmer, 0.0, 1.0), uv.y)).rgb;
    vec3 fireGlow = mix(vec3(1.0, 0.34, 0.05), vec3(1.0, 0.86, 0.32), smoothstep(0.4, 0.95, flicker * (0.65 + uStrikeHeat * 0.55)));
    col += fireGlow * inMouth * (0.28 + 0.22 * flicker + uStrikeHeat * 0.88);
    // Global furnace flare bounce on brick wall when hammer slams
    float wallHalo = exp(-dot(fc, fc) * 0.95);
    col += vec3(1.0, 0.48, 0.12) * wallHalo * (0.08 + uStrikeHeat * 0.45);
    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
`;

const FORGE_METAL_VS = `
  attribute vec3 aPos;
  attribute vec3 aNorm;
  attribute float aAo;
  attribute float aMat;
  uniform mat4 uModel;
  uniform mat4 uVP;
  varying vec3 vWorldPos;
  varying vec3 vWorldNorm;
  varying float vAo;
  varying float vMat;
  void main() {
    vec4 wp = uModel * vec4(aPos, 1.0);
    vWorldPos = wp.xyz;
    vWorldNorm = normalize(mat3(uModel) * aNorm);
    vAo = aAo;
    vMat = aMat;
    gl_Position = uVP * wp;
  }
`;

const FORGE_METAL_FS = `
  precision mediump float;
  uniform vec3 uCamPos;
  uniform float uTime;
  uniform float uStrikeHeat;
  uniform float uRingTime;
  uniform vec3 uRingPos;
  uniform float uIsHammer;
  varying vec3 vWorldPos;
  varying vec3 vWorldNorm;
  varying float vAo;
  varying float vMat;
  void main() {
    vec3 N = normalize(vWorldNorm);
    vec3 V = normalize(uCamPos - vWorldPos);
    vec3 p = vWorldPos;

    float grain = sin(p.x * 9.5 + p.z * 7.2) * sin(p.y * 12.0 - p.x * 6.5);
    float micro = 0.90 + grain * 0.10;

    float isBronze = smoothstep(0.5, 1.0, vMat) * (1.0 - smoothstep(1.1, 1.6, vMat));
    float isWood = smoothstep(1.5, 2.0, vMat) * (1.0 - smoothstep(2.1, 2.6, vMat));
    float isHot = smoothstep(2.5, 3.0, vMat);

    vec3 ironCol = vec3(0.11, 0.11, 0.14) * micro;
    vec3 bronzeCol = vec3(0.68, 0.46, 0.18) * (0.92 + grain * 0.08);
    vec3 woodCol = vec3(0.14, 0.08, 0.05) * (0.85 + 0.15 * sin(p.x * 16.0 + p.z * 16.0));
    vec3 hotCol = mix(vec3(0.24, 0.19, 0.18), vec3(0.75, 0.34, 0.10), uStrikeHeat * 0.55) * micro;

    vec3 base = ironCol;
    base = mix(base, bronzeCol, isBronze);
    base = mix(base, woodCol, isWood);
    base = mix(base, hotCol, isHot);

    // Blazing orange-red furnace backlight behind (-Z) vs cool steel overhead fill
    float flick = 0.90 + 0.10 * sin(uTime * 8.4 + p.x * 0.8);
    vec3 furnDir = normalize(vec3(0.0, 0.25, -1.0));
    vec3 keyDir = normalize(vec3(0.38, 0.86, 0.42));
    vec3 coolDir = normalize(vec3(-0.72, 0.42, 0.55));

    float dFurn = max(dot(N, furnDir), 0.0) * flick;
    float dKey = max(dot(N, keyDir), 0.0);
    float dCool = max(dot(N, coolDir), 0.0);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.6);

    vec3 Hkey = normalize(keyDir + V);
    float specPow = mix(24.0, 56.0, isBronze);
    float specKey = pow(max(dot(N, Hkey), 0.0), specPow) * mix(0.38, 0.85, max(isBronze, isHot));
    vec3 Hfurn = normalize(furnDir + V);
    float specFurn = pow(max(dot(N, Hfurn), 0.0), 18.0) * mix(0.45, 0.90, max(isBronze, isHot));

    float ao = mix(0.22, 1.0, clamp(vAo, 0.0, 1.0));
    vec3 fireCol = vec3(1.0, 0.44, 0.09);
    vec3 lit = base * (0.20 + dKey * 0.58) * ao
      + base * vec3(0.34, 0.46, 0.68) * dCool * 0.36 * ao
      + fireCol * (dFurn * 0.55 + fresnel * (0.85 + uStrikeHeat * 0.75) + specFurn * 0.70) * (1.0 - isWood * 0.5)
      + vec3(1.0, 0.88, 0.64) * specKey;

    // Glowing molten runes on hammer face & sides
    if (uIsHammer > 0.5 && isHot > 0.5) {
      float pulse = 0.75 + 0.25 * sin(uTime * 10.0);
      lit += vec3(1.0, 0.48, 0.10) * (0.45 + uStrikeHeat * 0.95) * pulse;
    }

    // Radial molten impact ring glowing across the flat anvil top (y ≈ 0)
    if (uIsHammer < 0.5 && uRingTime > 0.0 && uRingTime < 1.15 && abs(p.y) < 0.16 && N.y > 0.7) {
      float d = length(p.xz - uRingPos.xz);
      float rr = 0.35 + uRingTime * 5.2;
      float band = (1.0 - smoothstep(0.0, 0.42, abs(d - rr))) * (1.0 - smoothstep(0.0, 1.15, uRingTime));
      float core = exp(-d * d * 0.85) * exp(-uRingTime * 4.2);
      lit += mix(vec3(1.0, 0.90, 0.48), vec3(1.0, 0.35, 0.05), 0.35) * (band * 1.45 + core * 1.20);
    }

    float dist = length(uCamPos - p);
    float fog = 1.0 - exp(-pow(dist * 0.028, 1.5));
    lit = mix(lit, vec3(0.09, 0.035, 0.015), clamp(fog, 0.0, 0.58));

    gl_FragColor = vec4(clamp(lit, 0.0, 1.0), 1.0);
  }
`;

function createForgeWallCanvas() {
  const w = 2048, h = 1024;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');

  // Deep soot-darkened stone brick background
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.58, 90, w * 0.5, h * 0.55, w * 0.62);
  bg.addColorStop(0, '#5a1908');
  bg.addColorStop(0.32, '#240b06');
  bg.addColorStop(0.75, '#0d0605');
  bg.addColorStop(1, '#050303');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Masonry brick courses
  ctx.strokeStyle = 'rgba(0,0,0,0.68)';
  ctx.lineWidth = 4;
  const bh = 64, bw = 128;
  for (let row = 0; row * bh < h; row += 1) {
    const y = row * bh;
    const off = (row % 2) * (bw * 0.5);
    for (let x = -bw; x < w + bw; x += bw) {
      const shade = ((row * 31 + x * 17) & 31) / 31;
      ctx.fillStyle = `rgba(${28 + Math.round(shade * 22)}, ${12 + Math.round(shade * 10)}, ${9 + Math.round(shade * 7)}, 0.42)`;
      ctx.fillRect(x + off + 3, y + 3, bw - 6, bh - 6);
      ctx.strokeRect(x + off, y, bw, bh);
    }
  }

  // Hanging iron chains on left & right flanks
  ctx.strokeStyle = 'rgba(18, 12, 12, 0.9)';
  for (const cx of [w * 0.16, w * 0.24, w * 0.76, w * 0.84]) {
    ctx.lineWidth = 10;
    for (let y = 0; y < h * 0.68; y += 34) {
      ctx.beginPath();
      ctx.ellipse(cx, y + 16, 10, 17, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Massive arched stone furnace opening centered directly behind the anvil
  const fcx = w * 0.5;
  const fBot = h * 0.88;
  const fTop = h * 0.22;
  const fRad = 360;

  // Heavy arched stone keystone surround
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(fcx - fRad - 76, fBot);
  ctx.lineTo(fcx - fRad - 76, fTop + fRad);
  ctx.arc(fcx, fTop + fRad, fRad + 76, Math.PI, 0, false);
  ctx.lineTo(fcx + fRad + 76, fBot);
  ctx.closePath();
  ctx.fillStyle = '#1b110f';
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#3a1b10';
  ctx.stroke();

  // Keystone segments
  for (let i = 0; i <= 12; i += 1) {
    const a = Math.PI + (i / 12) * Math.PI;
    ctx.beginPath();
    ctx.moveTo(fcx + Math.cos(a) * fRad, fTop + fRad + Math.sin(a) * fRad);
    ctx.lineTo(fcx + Math.cos(a) * (fRad + 76), fTop + fRad + Math.sin(a) * (fRad + 76));
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.lineWidth = 6;
    ctx.stroke();
  }

  // Inner roaring molten furnace mouth
  ctx.beginPath();
  ctx.moveTo(fcx - fRad, fBot);
  ctx.lineTo(fcx - fRad, fTop + fRad);
  ctx.arc(fcx, fTop + fRad, fRad, Math.PI, 0, false);
  ctx.lineTo(fcx + fRad, fBot);
  ctx.closePath();
  ctx.clip();

  const fire = ctx.createRadialGradient(fcx, fBot - 80, 30, fcx, fBot - 150, fRad * 1.48);
  fire.addColorStop(0, '#fff7cf');
  fire.addColorStop(0.24, '#ffd04d');
  fire.addColorStop(0.52, '#f97316');
  fire.addColorStop(0.82, '#991b1b');
  fire.addColorStop(1, '#260705');
  ctx.fillStyle = fire;
  ctx.fillRect(fcx - fRad, fTop - 20, fRad * 2, fBot - fTop + 40);

  // Jagged silhouetted glowing coal bed & feathered ember hearth glow
  const bedGrad = ctx.createLinearGradient(0, fBot - 150, 0, fBot);
  bedGrad.addColorStop(0, 'rgba(20, 4, 2, 0.0)');
  bedGrad.addColorStop(0.55, 'rgba(24, 6, 3, 0.72)');
  bedGrad.addColorStop(1, 'rgba(10, 2, 1, 0.96)');
  ctx.fillStyle = bedGrad;
  ctx.fillRect(fcx - fRad, fBot - 160, fRad * 2, 180);

  // Soft rising molten light streaks & ember haze (no hard-edged bubbles)
  for (let i = 0; i < 16; i += 1) {
    const ex = fcx + (Math.sin(i * 11.7) * 0.78) * fRad;
    const ey = fBot - 95 - ((i * 59) % 390);
    const er = 48 + (i % 4) * 26;
    const eg = ctx.createRadialGradient(ex, ey, 4, ex, ey, er);
    eg.addColorStop(0, 'rgba(255, 224, 130, 0.24)');
    eg.addColorStop(0.45, 'rgba(249, 115, 22, 0.14)');
    eg.addColorStop(1, 'rgba(180, 40, 8, 0.0)');
    ctx.fillStyle = eg;
    ctx.beginPath();
    ctx.arc(ex, ey, er, 0, Math.PI * 2);
    ctx.fill();
  }

  // Angular jagged coal heap along hearth floor
  ctx.fillStyle = 'rgba(16, 4, 3, 0.88)';
  ctx.beginPath();
  ctx.moveTo(fcx - fRad - 10, fBot + 10);
  for (let sx = -fRad - 10; sx <= fRad + 10; sx += 34) {
    const hVar = 22 + Math.abs(Math.sin(sx * 0.045) * 34) + Math.abs(Math.cos(sx * 0.11) * 18);
    ctx.lineTo(fcx + sx, fBot - hVar);
  }
  ctx.lineTo(fcx + fRad + 10, fBot + 10);
  ctx.closePath();
  ctx.fill();

  // Subtle fine glowing ember flecks
  for (let i = 0; i < 48; i += 1) {
    const px = fcx + Math.sin(i * 23.1) * fRad * 0.88;
    const py = fBot - 40 - ((i * 61) % 480);
    const pr = 1.6 + (i % 3) * 1.1;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 245, 195, 0.65)' : 'rgba(251, 146, 60, 0.55)';
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();
  }

  // Heavy forged iron vertical grate bars & horizontal cross-brace
  ctx.fillStyle = 'rgba(16, 6, 5, 0.78)';
  for (let gx = -2; gx <= 2; gx += 1) {
    if (gx === 0) continue;
    ctx.fillRect(fcx + gx * 124 - 11, fTop, 22, fBot - fTop);
  }
  ctx.fillRect(fcx - fRad, fBot - 150, fRad * 2, 16);
  ctx.restore();

  // Warm ambient soot bounce frame
  const vig = ctx.createRadialGradient(fcx, h * 0.56, 220, fcx, h * 0.56, w * 0.6);
  vig.addColorStop(0, 'rgba(255,140,40,0.12)');
  vig.addColorStop(1, 'rgba(0,0,0,0.72)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);

  return c;
}

const HEAT_PALETTES = [
  { bg0: '#16171d', bg1: '#2d2828', edge: '#784a2a', num: '#ffddb0', glow: '#f97316', rim: '#52403a' }, // 1 cold iron
  { bg0: '#271210', bg1: '#4d1f12', edge: '#c2410c', num: '#ffe4bc', glow: '#fb923c', rim: '#9a3412' }, // 2 cherry warm
  { bg0: '#3c1409', bg1: '#7c2d12', edge: '#f97316', num: '#fff3cd', glow: '#fdba74', rim: '#ea580c' }, // 3 molten orange
  { bg0: '#4a1d06', bg1: '#9a4208', edge: '#fbbf24', num: '#fffbe6', glow: '#fde047', rim: '#f59e0b' }, // 4 blazing amber-gold
  { bg0: '#5a2b08', bg1: '#b45309', edge: '#fde047', num: '#ffffff', glow: '#fef08a', rim: '#fbbf24' }, // 5 incandescent
  { bg0: '#6e3a0a', bg1: '#d97706', edge: '#fffbeb', num: '#ffffff', glow: '#fff6b3', rim: '#fef08a' }, // 6+ masterwork
];

function createForgeDieAtlasCanvas(mesh, displayVal, heatTier = 0) {
  const cols = mesh.atlasCols;
  const rows = mesh.atlasRows;
  const cellW = mesh.atlasCellSize || 256;
  const cellH = mesh.atlasCellSize || 256;
  const canvas = document.createElement('canvas');
  canvas.width = cols * cellW;
  canvas.height = rows * cellH;
  const ctx = canvas.getContext('2d');
  const pIdx = clamp(Math.round(heatTier * (HEAT_PALETTES.length - 1)), 0, HEAT_PALETTES.length - 1);
  const pal = HEAT_PALETTES[pIdx];
  const txt = String(displayVal);

  ctx.fillStyle = pal.bg0;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (const face of mesh.faces) {
    const x0 = face.atlasCol * cellW;
    const y0 = face.atlasRow * cellH;
    ctx.save();
    ctx.translate(x0, y0);
    ctx.beginPath();
    ctx.rect(0, 0, cellW, cellH);
    ctx.clip();

    const g = ctx.createRadialGradient(cellW * 0.5, cellH * 0.48, cellW * 0.08, cellW * 0.5, cellH * 0.5, cellW * 0.72);
    g.addColorStop(0, pal.bg1);
    g.addColorStop(0.75, pal.bg0);
    g.addColorStop(1, '#080403');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, cellW, cellH);

    // Subtle hammered iron veins
    ctx.strokeStyle = pal.edge;
    ctx.globalAlpha = 0.16 + heatTier * 0.24;
    ctx.lineWidth = cellW * 0.012;
    for (let i = 0; i < 4; i += 1) {
      ctx.beginPath();
      const oy = (0.18 + i * 0.21) * cellH;
      ctx.moveTo(0, oy);
      ctx.bezierCurveTo(cellW * 0.35, oy + 26 * (i % 2 ? -1 : 1), cellW * 0.65, oy - 22 * (i % 2 ? -1 : 1), cellW, oy);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Engraved molten inner bevel frame
    if (mesh.sides === 6) {
      ctx.strokeStyle = pal.rim;
      ctx.lineWidth = cellW * 0.028;
      ctx.strokeRect(cellW * 0.125, cellH * 0.125, cellW * 0.75, cellH * 0.75);
      ctx.strokeStyle = pal.glow;
      ctx.globalAlpha = 0.38 + heatTier * 0.52;
      ctx.lineWidth = cellW * 0.012;
      ctx.strokeRect(cellW * 0.155, cellH * 0.155, cellW * 0.69, cellH * 0.69);
      ctx.globalAlpha = 1;
    } else if (Array.isArray(face.localPoly) && face.localPoly.length >= 3) {
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = cellW * 0.028;
      ctx.beginPath();
      face.localPoly.forEach(([pu, pv], idx) => {
        const px = pu * cellW, py = pv * cellH;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.stroke();
    }

    // UNIFORM giant bold forged numeral on EVERY face!
    const fontSize = Math.round(cellW * (txt.length >= 2 ? 0.44 : (mesh.sides === 6 ? 0.56 : 0.44)));
    ctx.font = `900 ${fontSize}px Georgia, "Times New Roman", "Noto Serif KR", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.shadowColor = pal.glow;
    ctx.shadowBlur = cellW * (0.04 + heatTier * 0.09);
    ctx.fillStyle = 'rgba(0,0,0,0.92)';
    ctx.fillText(txt, cellW * 0.5 + 4, cellH * 0.52 + 5);

    ctx.fillStyle = pal.num;
    ctx.strokeStyle = pal.edge;
    ctx.lineWidth = Math.max(3, cellW * 0.016);
    ctx.fillText(txt, cellW * 0.5, cellH * 0.51);
    ctx.strokeText(txt, cellW * 0.5, cellH * 0.51);
    ctx.shadowBlur = 0;

    ctx.restore();
  }

  return canvas;
}

function mat4FromPosRotXScale(pos, rotX = 0, rotZ = 0, sx = 1, sy = sx, sz = sx) {
  const cx = Math.cos(rotX), sxR = Math.sin(rotX);
  const cz = Math.cos(rotZ), szR = Math.sin(rotZ);
  // R = Rz * Rx, column-major
  return new Float32Array([
    cz * sx, szR * sx, 0, 0,
    -szR * cx * sy, cz * cx * sy, sxR * sy, 0,
    szR * sxR * sz, -cz * sxR * sz, cx * sz, 0,
    pos[0], pos[1], pos[2], 1,
  ]);
}

function initForgeGL(ctx, helpers) {
  if (ctx.forge) return ctx.forge;
  const { gl } = ctx;
  const { createProgram, makeBuf, uploadAtlasTexture } = helpers;

  const wallProgram = createProgram(gl, FORGE_WALL_VS, FORGE_WALL_FS);
  const metalProgram = createProgram(gl, FORGE_METAL_VS, FORGE_METAL_FS);
  if (!wallProgram || !metalProgram) return null;

  const uploadMetal = (bufs) => ({
    posBuf: makeBuf(gl, bufs.positions),
    normBuf: makeBuf(gl, bufs.normals),
    aoBuf: makeBuf(gl, bufs.aos),
    matBuf: makeBuf(gl, bufs.mats),
    idxBuf: makeBuf(gl, bufs.indices, gl.ELEMENT_ARRAY_BUFFER),
    count: bufs.indexCount,
  });

  const anvilGpu = uploadMetal(buildForgeAnvilMesh());
  const hammerGpu = uploadMetal(buildForgeHammerMesh());

  const wallPos = makeBuf(gl, new Float32Array([
    -24, -6.5, -12.5,  24, -6.5, -12.5,  24, 17.5, -12.5,
    -24, -6.5, -12.5,  24, 17.5, -12.5,  -24, 17.5, -12.5,
  ]));
  const wallUv = makeBuf(gl, new Float32Array([
    0, 1,  1, 1,  1, 0,
    0, 1,  1, 0,  0, 0,
  ]));
  const wallTex = uploadAtlasTexture(gl, createForgeWallCanvas(), false);

  ctx.forge = {
    wallProgram,
    metalProgram,
    anvilGpu,
    hammerGpu,
    wallPos,
    wallUv,
    wallTex,
    wallLocs: {
      aPos: gl.getAttribLocation(wallProgram, 'aPos'),
      aUv: gl.getAttribLocation(wallProgram, 'aUv'),
      uVP: gl.getUniformLocation(wallProgram, 'uVP'),
      uTex: gl.getUniformLocation(wallProgram, 'uTex'),
      uTime: gl.getUniformLocation(wallProgram, 'uTime'),
      uStrikeHeat: gl.getUniformLocation(wallProgram, 'uStrikeHeat'),
    },
    metalLocs: {
      aPos: gl.getAttribLocation(metalProgram, 'aPos'),
      aNorm: gl.getAttribLocation(metalProgram, 'aNorm'),
      aAo: gl.getAttribLocation(metalProgram, 'aAo'),
      aMat: gl.getAttribLocation(metalProgram, 'aMat'),
      uModel: gl.getUniformLocation(metalProgram, 'uModel'),
      uVP: gl.getUniformLocation(metalProgram, 'uVP'),
      uCamPos: gl.getUniformLocation(metalProgram, 'uCamPos'),
      uTime: gl.getUniformLocation(metalProgram, 'uTime'),
      uStrikeHeat: gl.getUniformLocation(metalProgram, 'uStrikeHeat'),
      uRingTime: gl.getUniformLocation(metalProgram, 'uRingTime'),
      uRingPos: gl.getUniformLocation(metalProgram, 'uRingPos'),
      uIsHammer: gl.getUniformLocation(metalProgram, 'uIsHammer'),
    },
  };
  return ctx.forge;
}

// ============================================================================
// DEDICATED STR WEAPON-ENHANCEMENT FORGE CUTSCENE ORCHESTRATOR
// ============================================================================
export function playForgeStrCutscene(ctx, opts = {}, helpers = {}) {
  const forge = initForgeGL(ctx, helpers);
  if (!forge) return null;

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

  const {
    normalizeSideKey,
    getOrBuildGLMesh,
    uploadAtlasTexture,
    useAttribLayout,
    mat4Perspective,
    mat4LookAt,
    mat4Mul,
    mat4FromPosQuatScale,
    quatFromAxisAngle,
    quatMul,
    faceTargetQuaternion,
    esc,
    buildCritEmblemHtml,
    makeRng,
  } = helpers;

  const { gl } = ctx;
  const p = msg?.payload || {};
  const actorName = actorInfo.name || msg?.senderName || '모험가';
  const actorImage = actorInfo.imageUrl || '';
  const initials = String(actorName).trim().slice(0, 2).toUpperCase() || '?';
  const effSides = normalizeSideKey(sides);
  const glMesh = getOrBuildGLMesh(ctx, effSides);

  const timeline = buildForgeTimeline(diceList, effSides);
  const { dicePlans, finaleStartMs } = timeline;
  const N = dicePlans.length;
  const dieScale = N >= 3 ? 0.72 : (N === 2 ? 0.84 : 0.96);
  const maxNeededVal = Math.max(effSides, ...dicePlans.map((d) => d.targetVal));

  // Pre-build uniform-number molten POT textures for 1..maxNeededVal
  const valueTexMap = new Map();
  for (let v = 1; v <= maxNeededVal; v += 1) {
    const heatTier = (v - 1) / Math.max(1, Math.min(effSides, maxNeededVal) - 1);
    const canvas = createForgeDieAtlasCanvas(glMesh.cpu, v, heatTier);
    valueTexMap.set(v, uploadAtlasTexture(gl, canvas, false));
  }

  // Hero flat-on-anvil orientation showing 3 faces cleanly (all bearing the exact same numeral!)
  const dieHeroQuat = effSides === 6
    ? quatFromAxisAngle([0, 1, 0], 0.56)
    : faceTargetQuaternion(glMesh.cpu.faces[0], 0.52);

  // Overlay DOM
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
    <div class="cinema-stage-wrap" id="cinemaStageWrap"></div>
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
  const stageWrap = overlay.querySelector('#cinemaStageWrap');
  const counterEl = overlay.querySelector('#cinemaDieCounter');
  const tallyBar = overlay.querySelector('#cinemaTallyBar');
  const forgeFlashEl = overlay.querySelector('#cinemaForgeFlash');
  const forgeBadgeEl = overlay.querySelector('#cinemaForgeBadge');
  stageWrap.appendChild(ctx.canvas);

  const resizeCanvas = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    ctx.canvas.width = Math.round(Math.max(1, window.innerWidth) * dpr);
    ctx.canvas.height = Math.round(Math.max(1, window.innerHeight) * dpr);
    gl.viewport(0, 0, ctx.canvas.width, ctx.canvas.height);
  };
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  // Ambient rising furnace embers + strike spark bursts
  const rng = makeRng(Math.floor(Date.now() % 99999) + 31);
  const embers = Array.from({ length: 65 }, () => ({
    x: (rng() - 0.5) * 18,
    y: -3.2 + rng() * 12,
    z: -10.5 + rng() * 11.5,
    vx: (rng() - 0.5) * 0.4,
    vy: 0.9 + rng() * 1.6,
    size: 5 + rng() * 10,
    phase: rng() * Math.PI * 2,
  }));
  const sparks = [];
  const spawnSparks = (origin, count = 65, power = 1.0) => {
    for (let i = 0; i < count; i += 1) {
      if (sparks.length >= 90) sparks.shift();
      const ang = Math.random() * Math.PI * 2;
      const spd = (2.8 + Math.random() * 6.5) * power;
      sparks.push({
        x: origin[0] + (Math.random() - 0.5) * 0.5,
        y: origin[1] + 0.12,
        z: origin[2] + (Math.random() - 0.5) * 0.5,
        vx: Math.cos(ang) * spd,
        vy: 2.2 + Math.random() * 6.4 * power,
        vz: Math.sin(ang) * spd,
        age: 0,
        life: 0.55 + Math.random() * 0.72,
        size: 8 + Math.random() * 14,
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
    badgeTimer = setTimeout(() => {
      forgeBadgeEl.classList.remove('show');
    }, 620);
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

  // Runtime tracking per die/strike
  const dieDisplayVal = dicePlans.map(() => 1);
  const dieLocked = dicePlans.map(() => false);
  const strikeState = dicePlans.map((pItem) => pItem.strikes.map(() => ({ windup: false, hit: false, reveal: false })));
  const ptPositions = new Float32Array(ctx.MAX_PTS * 3);
  const ptSizes = new Float32Array(ctx.MAX_PTS);
  const ptAlphas = new Float32Array(ctx.MAX_PTS);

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
    if (ctx.canvas.parentElement === stageWrap) {
      stageWrap.removeChild(ctx.canvas);
    }
    for (const tex of valueTexMap.values()) {
      try { gl.deleteTexture(tex); } catch {}
    }
    valueTexMap.clear();
    overlay.remove();
    onFireToken?.();
    onDone?.();
  };
  overlay.addEventListener('click', cleanup);

  const drawMetal = (gpu, model, isHammer) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.posBuf);
    gl.vertexAttribPointer(forge.metalLocs.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.normBuf);
    gl.vertexAttribPointer(forge.metalLocs.aNorm, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.aoBuf);
    gl.vertexAttribPointer(forge.metalLocs.aAo, 1, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.matBuf);
    gl.vertexAttribPointer(forge.metalLocs.aMat, 1, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gpu.idxBuf);
    gl.uniformMatrix4fv(forge.metalLocs.uModel, false, model);
    gl.uniform1f(forge.metalLocs.uIsHammer, isHammer ? 1.0 : 0.0);
    gl.drawElements(gl.TRIANGLES, gpu.count, gl.UNSIGNED_SHORT, 0);
  };

  const identityModel = mat4FromPosRotXScale([0, 0, 0], 0, 0, 1);

  // Completed die wing offset so all forged dice rest visibly side-by-side on the anvil
  const getWingPos = (i) => {
    const restY = glMesh.cpu.restY * dieScale;
    if (N === 1) return [0, restY, 0];
    if (N === 2) return [i === 0 ? -1.98 : 1.98, restY, -0.25];
    const spacing = Math.min(1.9, 4.8 / Math.max(1, N - 1));
    return [(i - (N - 1) * 0.5) * spacing, restY, -0.25];
  };

  const renderFrame = (nowMs) => {
    if (finished) return;
    const dtSec = Math.min(0.05, Math.max(0.001, (nowMs - lastNow) / 1000));
    lastNow = nowMs;
    const elapsed = nowMs - startMs;
    const sec = elapsed / 1000;

    strikeHeat = Math.max(0, strikeHeat - dtSec * 1.65);

    const inIntro = elapsed < timeline.introMs;
    const inFinale = elapsed >= finaleStartMs;

    let activeIdx = 0;
    for (let i = 0; i < N; i += 1) {
      if (elapsed >= dicePlans[i].startMs) activeIdx = i;
    }

    if (counterEl) {
      counterEl.textContent = inIntro ? 'FORGE' : (inFinale ? 'FORGED' : `DIE ${activeIdx + 1} / ${N}`);
    }

    let camEye = [0.55, 2.38, 6.20];
    let camTarget = [0.0, 0.90, 0.0];
    let fovDeg = 40;

    let hammerVisible = true;
    let hammerPos = [0.0, 8.2, 0.25];
    let hammerRotX = -0.35;
    let hammerRotZ = 0.08;
    let hammerScale = 1.0;

    let dieSquashY = 1.0;

    if (inIntro) {
      const u = easeInOutCubic(clamp(elapsed / timeline.introMs, 0, 1));
      camEye = lerpVec([1.45, 3.05, 8.2], [0.55, 2.38, 6.20], u);
      camTarget = lerpVec([0.0, 1.05, -0.5], [0.0, 0.90, 0.0], u);
      hammerPos = lerpVec([0.4, 9.6, -0.4], [0.0, 7.6, -0.25], u);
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

        if (u < 0.44) {
          // Tense weapon-enhancement wind-up with slight tremble
          const wu = easeOutCubic(u / 0.44);
          const tremble = Math.sin(sec * 52) * 0.06 * wu;
          hammerPos = [tremble, lerp(5.2, 8.4, wu), lerp(0.1, -0.55, wu)];
          hammerRotX = lerp(-0.12, -0.42, wu);
          hammerRotZ = 0.04 * (1 - wu);
          hammerScale = 1.02;
        } else if (u < 0.55) {
          // Rapid downswing straight toward camera-die axis to cover the screen!
          const du = easeInCubic((u - 0.44) / 0.11);
          hammerPos = [0.0, lerp(7.8, 1.90, du), lerp(-0.45, 2.35, du)];
          hammerRotX = lerp(-0.36, 0.08, du);
          hammerRotZ = 0;
          hammerScale = lerp(1.02, 1.24, du);
        } else if (u < 0.64) {
          // Heavy hitstop pressing completely over the die (screen covered, unclipped!)
          hammerPos = [Math.sin(sec * 95) * 0.05, 1.88, 2.38];
          hammerRotX = 0.08;
          hammerRotZ = 0;
          hammerScale = 1.26;
        } else if (u < 0.88) {
          // Suspenseful lift revealing the newly forged numeral underneath!
          const lu = easeOutCubic((u - 0.64) / 0.24);
          hammerPos = [0.0, lerp(1.88, 7.6, lu), lerp(2.38, -0.35, lu)];
          hammerRotX = lerp(0.08, -0.22, lu);
          hammerRotZ = lerp(0, 0.05, lu);
          hammerScale = lerp(1.26, 1.0, lu);
        } else {
          // Gleaming heat bask
          const bu = (u - 0.88) / 0.12;
          hammerPos = [0.0, lerp(7.6, 8.2, bu), -0.35];
          hammerRotX = -0.22;
          hammerRotZ = 0.05;
          hammerScale = 1.0;
        }

        // Exact screen-cover swap & explosive anvil impact!
        if (u >= 0.54 && !sFlags.hit) {
          sFlags.hit = true;
          dieDisplayVal[activeIdx] = activeStrike.afterVal;
          strikeHeat = activeStrike.isUpgrade ? (activeStrike.isMax ? 1.5 : 1.0) : (activeStrike.isMax ? 1.6 : 0.85);
          ringStartMs = elapsed;
          shakeStartMs = elapsed;
          shakeStrength = activeStrike.isMax ? 0.34 : (activeStrike.isUpgrade ? 0.24 : 0.28);
          playForgeHammerStrike(activeStrike.afterVal, effSides, activeStrike.isUpgrade);
          spawnSparks([0, glMesh.cpu.restY * dieScale * 0.55, 0], activeStrike.isMax ? 85 : 65, activeStrike.isMax ? 1.35 : 1.05);
          triggerForgeFlash();
        }

        // Reveal badge as hammer rises off the die
        if (u >= 0.72 && !sFlags.reveal) {
          sFlags.reveal = true;
          if (activeStrike.isUpgrade) {
            if (activeStrike.isMax) {
              showForgeBadge(`★ ${activeStrike.afterVal} MAX`, 'is-max');
            } else {
              showForgeBadge(`▲ ${activeStrike.afterVal}`, '');
            }
          } else {
            showForgeBadge(activeStrike.isMax ? `MAX 확정 · ${activeStrike.afterVal}` : `확정 · ${activeStrike.afterVal}`, activeStrike.isMax ? 'is-max is-lock' : 'is-lock');
          }
        }

        if (u >= 0.54 && u < 0.76) {
          const sq = (u - 0.54) / 0.22;
          dieSquashY = 1.0 - 0.14 * Math.exp(-sq * 7.0) * Math.cos(sq * 18.0);
        }

        // Lock die when final unchanged strike finishes its reveal
        if (!activeStrike.isUpgrade && u >= 0.86 && !dieLocked[activeIdx]) {
          dieLocked[activeIdx] = true;
          addTallyChip(plan);
        }
      } else {
        // Slide gap between dice
        hammerPos = [0.0, 9.2, -0.5];
      }
    } else {
      hammerVisible = false;
      const finAge = (elapsed - finaleStartMs) / 1000;
      const wideZ = Math.max(7.2, 5.8 + N * 0.65);
      camEye = [Math.sin(finAge * 0.45) * 1.4, 3.05, wideZ];
      camTarget = [0.0, 0.88, -0.2];
      fovDeg = 42;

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
    const shAge = (elapsed - shakeStartMs) / 1000;
    if (shakeStartMs > 0 && shAge < 0.55) {
      const amp = shakeStrength * Math.exp(-shAge * 9.0);
      const sx = Math.sin(shAge * 78) * amp;
      const sy = Math.cos(shAge * 63) * amp * 0.85;
      camEye = [camEye[0] + sx, camEye[1] + sy, camEye[2]];
      camTarget = [camTarget[0] + sx * 0.4, camTarget[1] + sy * 0.4, camTarget[2]];
    }

    // Update embers & molten spark particles
    let ptCount = 0;
    for (const em of embers) {
      em.y += em.vy * dtSec;
      em.x += Math.sin(sec * 1.4 + em.phase) * 0.35 * dtSec;
      if (em.y > 9.5) {
        em.y = -3.4;
        em.x = (Math.random() - 0.5) * 18;
      }
      if (ptCount < ctx.MAX_PTS) {
        ptPositions[ptCount * 3] = em.x;
        ptPositions[ptCount * 3 + 1] = em.y;
        ptPositions[ptCount * 3 + 2] = em.z;
        ptSizes[ptCount] = em.size;
        ptAlphas[ptCount] = 0.25 + 0.32 * Math.sin(sec * 2.8 + em.phase);
        ptCount += 1;
      }
    }
    for (let si = sparks.length - 1; si >= 0; si -= 1) {
      const sp = sparks[si];
      sp.age += dtSec;
      if (sp.age >= sp.life) { sparks.splice(si, 1); continue; }
      sp.vy -= 9.5 * dtSec;
      sp.x += sp.vx * dtSec;
      sp.y += sp.vy * dtSec;
      sp.z += sp.vz * dtSec;
      if (sp.y < 0.02 && Math.abs(sp.x) < 3.2 && Math.abs(sp.z) < 1.8) {
        sp.y = 0.02;
        sp.vy = Math.abs(sp.vy) * 0.48;
      }
      if (ptCount < ctx.MAX_PTS) {
        ptPositions[ptCount * 3] = sp.x;
        ptPositions[ptCount * 3 + 1] = sp.y;
        ptPositions[ptCount * 3 + 2] = sp.z;
        ptSizes[ptCount] = sp.size * (1 - sp.age / sp.life * 0.65);
        ptAlphas[ptCount] = (1 - sp.age / sp.life);
        ptCount += 1;
      }
    }

    // ---- RENDER 3D FORGE SCENE ----
    const aspect = ctx.canvas.width / Math.max(1, ctx.canvas.height);
    const vp = mat4Mul(mat4Perspective((fovDeg * Math.PI) / 180, aspect, 0.1, 80), mat4LookAt(camEye, camTarget, [0, 1, 0]));

    gl.clearColor(0.06, 0.025, 0.015, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);

    // 1. Opaque: Blazing Arched Furnace Masonry Wall
    gl.useProgram(forge.wallProgram);
    useAttribLayout(gl, [forge.wallLocs.aPos, forge.wallLocs.aUv]);
    gl.bindBuffer(gl.ARRAY_BUFFER, forge.wallPos);
    gl.vertexAttribPointer(forge.wallLocs.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, forge.wallUv);
    gl.vertexAttribPointer(forge.wallLocs.aUv, 2, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(forge.wallLocs.uVP, false, vp);
    gl.uniform1f(forge.wallLocs.uTime, sec);
    gl.uniform1f(forge.wallLocs.uStrikeHeat, Math.min(1.5, strikeHeat));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, forge.wallTex);
    gl.uniform1i(forge.wallLocs.uTex, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 2. Opaque: Sculpted Blacksmith Anvil + Stump
    gl.useProgram(forge.metalProgram);
    useAttribLayout(gl, [forge.metalLocs.aPos, forge.metalLocs.aNorm, forge.metalLocs.aAo, forge.metalLocs.aMat]);
    gl.uniformMatrix4fv(forge.metalLocs.uVP, false, vp);
    gl.uniform3f(forge.metalLocs.uCamPos, camEye[0], camEye[1], camEye[2]);
    gl.uniform1f(forge.metalLocs.uTime, sec);
    gl.uniform1f(forge.metalLocs.uStrikeHeat, Math.min(1.5, strikeHeat));
    const rTime = ringStartMs > 0 ? clamp((elapsed - ringStartMs) / 950, 0, 1.2) : -1.0;
    gl.uniform1f(forge.metalLocs.uRingTime, rTime);
    gl.uniform3f(forge.metalLocs.uRingPos, 0.0, 0.0, 0.0);
    drawMetal(forge.anvilGpu, identityModel, false);

    // 3. Opaque: Uniform-Number Molten Forged Dice
    gl.useProgram(ctx.dieProgram);
    useAttribLayout(gl, [ctx.dieLocs.aPos, ctx.dieLocs.aNorm, ctx.dieLocs.aUv]);
    gl.bindBuffer(gl.ARRAY_BUFFER, glMesh.posBuf);
    gl.vertexAttribPointer(ctx.dieLocs.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, glMesh.normBuf);
    gl.vertexAttribPointer(ctx.dieLocs.aNorm, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, glMesh.uvBuf);
    gl.vertexAttribPointer(ctx.dieLocs.aUv, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glMesh.idxBuf);
    gl.uniformMatrix4fv(ctx.dieLocs.uVP, false, vp);
    gl.uniform3f(ctx.dieLocs.uCamPos, camEye[0], camEye[1], camEye[2]);
    gl.uniform3f(ctx.dieLocs.uRimColor, 1.0, 0.56, 0.16);
    gl.uniform3f(ctx.dieLocs.uFogColor, 0.09, 0.035, 0.015);
    gl.uniform1f(ctx.dieLocs.uTime, sec);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(ctx.dieLocs.uTex, 0);

    for (let i = 0; i < N; i += 1) {
      const plan = dicePlans[i];
      if (!inIntro && !inFinale && elapsed < plan.startMs - timeline.slideGapMs) continue;
      if (inIntro && i > 0) continue;

      let pos = [0, glMesh.cpu.restY * dieScale, 0];
      let dScale = dieScale;
      if (inFinale) {
        pos = getWingPos(i);
      } else if (elapsed > plan.endMs) {
        const slU = easeOutCubic(clamp((elapsed - plan.endMs) / timeline.slideGapMs, 0, 1));
        pos = lerpVec([0, glMesh.cpu.restY * dieScale, 0], getWingPos(i), slU);
      } else if (!inIntro && elapsed < plan.startMs) {
        const drU = easeOutCubic(clamp((elapsed - (plan.startMs - timeline.slideGapMs)) / timeline.slideGapMs, 0, 1));
        pos = [0, lerp(4.2, glMesh.cpu.restY * dieScale, drU), 0];
      } else if (i === activeIdx && !inIntro) {
        pos = [0, glMesh.cpu.restY * dieScale * dieSquashY, 0];
        dScale = dieScale * (dieSquashY < 0.99 ? 1.04 : 1.0);
      }

      const val = dieDisplayVal[i];
      const tex = valueTexMap.get(val) || valueTexMap.get(1);
      gl.uniformMatrix4fv(ctx.dieLocs.uModel, false, mat4FromPosQuatScale(pos, dieHeroQuat, dScale));
      gl.uniform1f(ctx.dieLocs.uDim, plan.kept ? 1.0 : 0.55);
      gl.uniform1f(ctx.dieLocs.uFlash, (i === activeIdx && !inFinale) ? Math.min(0.9, strikeHeat * 0.55) : 0.08);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.drawElements(gl.TRIANGLES, glMesh.count, gl.UNSIGNED_SHORT, 0);
    }

    // 4. Opaque: Massive Runic Forged Sledgehammer (drawn after die so depth buffer + near-camera cover cleanly obscures it)
    if (hammerVisible) {
      gl.useProgram(forge.metalProgram);
      useAttribLayout(gl, [forge.metalLocs.aPos, forge.metalLocs.aNorm, forge.metalLocs.aAo, forge.metalLocs.aMat]);
      gl.uniformMatrix4fv(forge.metalLocs.uVP, false, vp);
      gl.uniform3f(forge.metalLocs.uCamPos, camEye[0], camEye[1], camEye[2]);
      gl.uniform1f(forge.metalLocs.uTime, sec);
      gl.uniform1f(forge.metalLocs.uStrikeHeat, Math.min(1.5, strikeHeat));
      gl.uniform1f(forge.metalLocs.uRingTime, -1.0);
      drawMetal(forge.hammerGpu, mat4FromPosRotXScale(hammerPos, hammerRotX, hammerRotZ, hammerScale), true);
    }

    // 5. Additive: Molten Sparks & Rising Furnace Embers
    if (ptCount > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.depthMask(false);
      gl.useProgram(ctx.ptProgram);
      useAttribLayout(gl, [ctx.ptLocs.aPos, ctx.ptLocs.aSize, ctx.ptLocs.aAlpha]);
      gl.bindBuffer(gl.ARRAY_BUFFER, ctx.ptPosBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, ptPositions.subarray(0, ptCount * 3));
      gl.vertexAttribPointer(ctx.ptLocs.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, ctx.ptSizeBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, ptSizes.subarray(0, ptCount));
      gl.vertexAttribPointer(ctx.ptLocs.aSize, 1, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, ctx.ptAlphaBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, ptAlphas.subarray(0, ptCount));
      gl.vertexAttribPointer(ctx.ptLocs.aAlpha, 1, gl.FLOAT, false, 0, 0);
      gl.uniformMatrix4fv(ctx.ptLocs.uVP, false, vp);
      gl.uniform3f(ctx.ptLocs.uColor, 1.0, 0.62, 0.18);
      gl.drawArrays(gl.POINTS, 0, ptCount);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    rafId = requestAnimationFrame(renderFrame);
  };

  rafId = requestAnimationFrame(renderFrame);
  return { cancel: cleanup };
}
