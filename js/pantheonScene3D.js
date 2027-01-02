// Procedural 3D Gothic Pantheon Hall of TRPG Class Statues (Zero-dependency, Node-safe)
// - Pure 3D MeshBuilder with per-vertex position, normal, cavity AO, and material ID
// - 6 monumental sculpted TRPG class archetype statues (Fighter, Wizard, Rogue, Ranger, Cleric, Bard/Druid)
// - Fluted cathedral columns, pointed Gothic vault arches, volumetric god-ray light shafts, 3D shockwave ring
// - Strict Power-of-Two (POT) procedural textures for dark veined marble floor and Gothic Rose Oculus backdrop

// ============================================================================
// PURE 3D MATH & TRANSFORM HELPERS
// ============================================================================
function vAdd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function vSub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vScale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function vDot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function vCross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
function vLen(a) { return Math.hypot(a[0], a[1], a[2]); }
function vNorm(a) {
  const l = vLen(a);
  return l > 1e-8 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
}
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

function makeRng(seed) {
  let s = (Math.floor(Math.abs(seed)) || 7654321) >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildXform(xf = {}) {
  const tx = xf.t ? xf.t[0] : (xf.x || 0);
  const ty = xf.t ? xf.t[1] : (xf.y || 0);
  const tz = xf.t ? xf.t[2] : (xf.z || 0);
  const rx = xf.rx || 0;
  const ry = xf.ry || 0;
  const rz = xf.rz || 0;
  const sx = xf.sx ?? xf.s ?? 1;
  const sy = xf.sy ?? xf.s ?? 1;
  const sz = xf.sz ?? xf.s ?? 1;

  const cx = Math.cos(rx), sxr = Math.sin(rx);
  const cy = Math.cos(ry), syr = Math.sin(ry);
  const cz = Math.cos(rz), szr = Math.sin(rz);

  // R = Ry * Rx * Rz (column basis vectors)
  const r00 = cy * cz + syr * sxr * szr;
  const r01 = -cy * szr + syr * sxr * cz;
  const r02 = syr * cx;
  const r10 = cx * szr;
  const r11 = cx * cz;
  const r12 = -sxr;
  const r20 = -syr * cz + cy * sxr * szr;
  const r21 = syr * szr + cy * sxr * cz;
  const r22 = cy * cx;

  const isx = Math.abs(sx) > 1e-6 ? 1 / sx : 1;
  const isy = Math.abs(sy) > 1e-6 ? 1 / sy : 1;
  const isz = Math.abs(sz) > 1e-6 ? 1 / sz : 1;

  return {
    pt(p) {
      const px = p[0] * sx;
      const py = p[1] * sy;
      const pz = p[2] * sz;
      return [
        r00 * px + r01 * py + r02 * pz + tx,
        r10 * px + r11 * py + r12 * pz + ty,
        r20 * px + r21 * py + r22 * pz + tz,
      ];
    },
    nm(n) {
      const nx = n[0] * isx;
      const ny = n[1] * isy;
      const nz = n[2] * isz;
      return vNorm([
        r00 * nx + r01 * ny + r02 * nz,
        r10 * nx + r11 * ny + r12 * nz,
        r20 * nx + r21 * ny + r22 * nz,
      ]);
    },
  };
}

// ============================================================================
// PURE 3D MESH BUILDER (POS, NORM, AO, MAT, INDICES)
// Material IDs: 0=marble statue, 1=antique bronze, 2=arcane crystal, 3=granite arch
// ============================================================================
class MeshBuilder {
  constructor() {
    this.pos = [];
    this.norm = [];
    this.ao = [];
    this.mat = [];
    this.idx = [];
  }

  vertCount() {
    return this.pos.length / 3;
  }

  pushVert(p, n, aoVal = 1.0, matType = 0) {
    const id = this.pos.length / 3;
    this.pos.push(p[0], p[1], p[2]);
    const nn = vNorm(n);
    this.norm.push(nn[0], nn[1], nn[2]);
    this.ao.push(clamp(aoVal, 0.25, 1.0));
    this.mat.push(matType);
    return id;
  }

  tri(a, b, c) {
    this.idx.push(a, b, c);
  }

  quad(a, b, c, d) {
    this.idx.push(a, b, c, a, c, d);
  }

  /**
   * Lathe along Y axis with optional elliptical scaling and vertical fluting.
   * profile: [[r, y, ao?], ...] ordered bottom -> top.
   */
  addLathe(profile, segs = 16, xform = {}, opts = {}) {
    const xf = buildXform(xform);
    const matType = opts.mat ?? 0;
    const rxScale = opts.rxScale ?? 1.0;
    const rzScale = opts.rzScale ?? 1.0;
    const fluteCount = opts.fluteCount || 0;
    const fluteAmp = opts.fluteAmp || 0;
    const capBottom = opts.capBottom !== false;
    const capTop = opts.capTop !== false;
    const aoMult = opts.aoMult ?? 1.0;
    const flat = Boolean(opts.flat);
    const rows = profile.length;
    if (rows < 2) return;

    if (flat) {
      for (let j = 0; j < rows - 1; j += 1) {
        const [r0Raw, y0, ao0Raw = 0.82] = profile[j];
        const [r1Raw, y1, ao1Raw = 0.88] = profile[j + 1];
        for (let i = 0; i < segs; i += 1) {
          const a0 = (Math.PI * 2 * i) / segs;
          const a1 = (Math.PI * 2 * (i + 1)) / segs;
          const f0 = fluteCount > 0 ? Math.cos(a0 * fluteCount) : 0;
          const f1 = fluteCount > 0 ? Math.cos(a1 * fluteCount) : 0;
          const r0a = Math.max(0.001, r0Raw * (1 + fluteAmp * f0));
          const r0b = Math.max(0.001, r0Raw * (1 + fluteAmp * f1));
          const r1a = Math.max(0.001, r1Raw * (1 + fluteAmp * f0));
          const r1b = Math.max(0.001, r1Raw * (1 + fluteAmp * f1));
          const p0 = [Math.cos(a0) * r0a * rxScale, y0, Math.sin(a0) * r0a * rzScale];
          const p1 = [Math.cos(a1) * r0b * rxScale, y0, Math.sin(a1) * r0b * rzScale];
          const p2 = [Math.cos(a1) * r1b * rxScale, y1, Math.sin(a1) * r1b * rzScale];
          const p3 = [Math.cos(a0) * r1a * rxScale, y1, Math.sin(a0) * r1a * rzScale];
          const fn = vNorm(vCross(vSub(p3, p0), vSub(p2, p0)));
          const wn = xf.nm(fn);
          const fAo0 = fluteCount > 0 ? (1 - fluteAmp * 1.45 * (0.5 - 0.5 * f0)) : 1.0;
          const fAo1 = fluteCount > 0 ? (1 - fluteAmp * 1.45 * (0.5 - 0.5 * f1)) : 1.0;
          const v0 = this.pushVert(xf.pt(p0), wn, clamp(ao0Raw * aoMult * fAo0, 0.25, 1.0), matType);
          const v1 = this.pushVert(xf.pt(p1), wn, clamp(ao0Raw * aoMult * fAo1, 0.25, 1.0), matType);
          const v2 = this.pushVert(xf.pt(p2), wn, clamp(ao1Raw * aoMult * fAo1, 0.25, 1.0), matType);
          const v3 = this.pushVert(xf.pt(p3), wn, clamp(ao1Raw * aoMult * fAo0, 0.25, 1.0), matType);
          this.quad(v0, v3, v2, v1);
        }
      }
    } else {
      const ringIds = [];
      for (let j = 0; j < rows; j += 1) {
        const [rRaw, y, aoRaw = 0.85] = profile[j];
        const rPrev = profile[Math.max(0, j - 1)][0];
        const yPrev = profile[Math.max(0, j - 1)][1];
        const rNext = profile[Math.min(rows - 1, j + 1)][0];
        const yNext = profile[Math.min(rows - 1, j + 1)][1];
        const dr = rNext - rPrev;
        const dy = yNext - yPrev;
        const slopeLen = Math.hypot(dr, dy) || 1;
        const nyBase = -dr / slopeLen;
        const nrBase = dy / slopeLen;

        const row = [];
        for (let i = 0; i <= segs; i += 1) {
          const ang = (Math.PI * 2 * i) / segs;
          const fluteWave = fluteCount > 0 ? Math.cos(ang * fluteCount) : 0;
          const r = Math.max(0.001, rRaw * (1 + fluteAmp * fluteWave));
          const ca = Math.cos(ang);
          const sa = Math.sin(ang);
          const pLocal = [ca * r * rxScale, y, sa * r * rzScale];
          // Slight flute normal perturbation for dramatic grazing chiaroscuro
          const fluteSlope = fluteCount > 0 ? fluteAmp * fluteCount * Math.sin(ang * fluteCount) * 0.42 : 0;
          const tx = -sa * rxScale;
          const tz = ca * rzScale;
          const nx = (ca / rxScale) * nrBase + tx * fluteSlope;
          const nz = (sa / rzScale) * nrBase + tz * fluteSlope;
          const fluteAo = fluteCount > 0 ? (1 - fluteAmp * 1.45 * (0.5 - 0.5 * fluteWave)) : 1.0;
          const aoV = clamp(aoRaw * aoMult * fluteAo, 0.25, 1.0);
          row.push(this.pushVert(xf.pt(pLocal), xf.nm([nx, nyBase, nz]), aoV, matType));
        }
        ringIds.push(row);
      }

      for (let j = 0; j < rows - 1; j += 1) {
        for (let i = 0; i < segs; i += 1) {
          const a = ringIds[j][i];
          const b = ringIds[j][i + 1];
          const c = ringIds[j + 1][i + 1];
          const d = ringIds[j + 1][i];
          this.quad(a, d, c, b);
        }
      }
    }

    if (capBottom && profile[0][0] > 0.004) {
      const y0 = profile[0][1];
      const ao0 = clamp((profile[0][2] ?? 0.6) * aoMult * 0.85, 0.25, 1.0);
      const center = this.pushVert(xf.pt([0, y0, 0]), xf.nm([0, -1, 0]), ao0, matType);
      const r0 = profile[0][0];
      for (let i = 0; i < segs; i += 1) {
        const a0 = (Math.PI * 2 * i) / segs;
        const a1 = (Math.PI * 2 * (i + 1)) / segs;
        const v0 = this.pushVert(xf.pt([Math.cos(a0) * r0 * rxScale, y0, Math.sin(a0) * r0 * rzScale]), xf.nm([0, -1, 0]), ao0, matType);
        const v1 = this.pushVert(xf.pt([Math.cos(a1) * r0 * rxScale, y0, Math.sin(a1) * r0 * rzScale]), xf.nm([0, -1, 0]), ao0, matType);
        this.tri(center, v0, v1);
      }
    }

    if (capTop && profile[rows - 1][0] > 0.004) {
      const yt = profile[rows - 1][1];
      const aot = clamp((profile[rows - 1][2] ?? 0.9) * aoMult, 0.25, 1.0);
      const center = this.pushVert(xf.pt([0, yt, 0]), xf.nm([0, 1, 0]), aot, matType);
      const rt = profile[rows - 1][0];
      for (let i = 0; i < segs; i += 1) {
        const a0 = (Math.PI * 2 * i) / segs;
        const a1 = (Math.PI * 2 * (i + 1)) / segs;
        const v0 = this.pushVert(xf.pt([Math.cos(a0) * rt * rxScale, yt, Math.sin(a0) * rt * rzScale]), xf.nm([0, 1, 0]), aot, matType);
        const v1 = this.pushVert(xf.pt([Math.cos(a1) * rt * rxScale, yt, Math.sin(a1) * rt * rzScale]), xf.nm([0, 1, 0]), aot, matType);
        this.tri(center, v1, v0);
      }
    }
  }

  /**
   * Centered chamfered rectangular stone block with crisp flat normals and vertical AO.
   */
  addBoxBeveled(sx, sy, sz, xform = {}, opts = {}) {
    const xf = buildXform(xform);
    const matType = opts.mat ?? 0;
    const aoBot = opts.aoBot ?? 0.56;
    const aoTop = opts.aoTop ?? 0.94;
    const b = Math.min(opts.bevel ?? Math.min(sx, sy, sz) * 0.08, sx * 0.22, sy * 0.22, sz * 0.22);
    const hx = sx * 0.5;
    const hy = sy * 0.5;
    const hz = sz * 0.5;
    const ix = Math.max(0.001, hx - b);
    const iy = Math.max(0.001, hy - b);
    const iz = Math.max(0.001, hz - b);

    const addFace = (pts, nrm, aoArr) => {
      const wn = xf.nm(nrm);
      const ids = pts.map((p, idx) => this.pushVert(xf.pt(p), wn, aoArr[idx], matType));
      this.quad(ids[0], ids[1], ids[2], ids[3]);
    };

    // 6 main inner faces
    addFace([[-ix, -iy, hz], [ix, -iy, hz], [ix, iy, hz], [-ix, iy, hz]], [0, 0, 1], [aoBot, aoBot, aoTop, aoTop]);
    addFace([[ix, -iy, -hz], [-ix, -iy, -hz], [-ix, iy, -hz], [ix, iy, -hz]], [0, 0, -1], [aoBot, aoBot, aoTop, aoTop]);
    addFace([[hx, -iy, iz], [hx, -iy, -iz], [hx, iy, -iz], [hx, iy, iz]], [1, 0, 0], [aoBot, aoBot, aoTop, aoTop]);
    addFace([[-hx, -iy, -iz], [-hx, -iy, iz], [-hx, iy, iz], [-hx, iy, -iz]], [-1, 0, 0], [aoBot, aoBot, aoTop, aoTop]);
    addFace([[-ix, hy, iz], [ix, hy, iz], [ix, hy, -iz], [-ix, hy, -iz]], [0, 1, 0], [aoTop, aoTop, aoTop, aoTop]);
    addFace([[-ix, -hy, -iz], [ix, -hy, -iz], [ix, -hy, iz], [-ix, -hy, iz]], [0, -1, 0], [aoBot, aoBot, aoBot, aoBot]);

    // 12 beveled edge strips
    if (b > 1e-4) {
      const edges = [
        // Vertical 4 corners
        [[ix, -iy, hz], [hx, -iy, iz], [hx, iy, iz], [ix, iy, hz], [1, 0, 1], [aoBot, aoBot, aoTop, aoTop]],
        [[hx, -iy, -iz], [ix, -iy, -hz], [ix, iy, -hz], [hx, iy, -iz], [1, 0, -1], [aoBot, aoBot, aoTop, aoTop]],
        [[-ix, -iy, -hz], [-hx, -iy, -iz], [-hx, iy, -iz], [-ix, iy, -hz], [-1, 0, -1], [aoBot, aoBot, aoTop, aoTop]],
        [[-hx, -iy, iz], [-ix, -iy, hz], [-ix, iy, hz], [-hx, iy, iz], [-1, 0, 1], [aoBot, aoBot, aoTop, aoTop]],
        // Top 4 bevels
        [[-ix, iy, hz], [ix, iy, hz], [ix, hy, iz], [-ix, hy, iz], [0, 1, 1], [aoTop, aoTop, aoTop, aoTop]],
        [[ix, iy, -hz], [-ix, iy, -hz], [-ix, hy, -iz], [ix, hy, -iz], [0, 1, -1], [aoTop, aoTop, aoTop, aoTop]],
        [[hx, iy, iz], [hx, iy, -iz], [ix, hy, -iz], [ix, hy, iz], [1, 1, 0], [aoTop, aoTop, aoTop, aoTop]],
        [[-hx, iy, -iz], [-hx, iy, iz], [-ix, hy, iz], [-ix, hy, -iz], [-1, 1, 0], [aoTop, aoTop, aoTop, aoTop]],
        // Bottom 4 bevels
        [[ix, -iy, hz], [-ix, -iy, hz], [-ix, -hy, iz], [ix, -hy, iz], [0, -1, 1], [aoBot, aoBot, aoBot, aoBot]],
        [[-ix, -iy, -hz], [ix, -iy, -hz], [ix, -hy, -iz], [-ix, -hy, -iz], [0, -1, -1], [aoBot, aoBot, aoBot, aoBot]],
        [[hx, -iy, -iz], [hx, -iy, iz], [ix, -hy, iz], [ix, -hy, -iz], [1, -1, 0], [aoBot, aoBot, aoBot, aoBot]],
        [[-hx, -iy, iz], [-hx, -iy, -iz], [-ix, -hy, -iz], [-ix, -hy, iz], [-1, -1, 0], [aoBot, aoBot, aoBot, aoBot]],
      ];
      for (const [p0, p1, p2, p3, nrm, aos] of edges) {
        addFace([p0, p1, p2, p3], nrm, aos);
      }
      // 8 corner triangles
      const corners = [
        [1, 1, 1], [-1, 1, 1], [1, 1, -1], [-1, 1, -1],
        [1, -1, 1], [-1, -1, 1], [1, -1, -1], [-1, -1, -1],
      ];
      for (const [cx, cy, cz] of corners) {
        const px = [cx * hx, cy * iy, cz * iz];
        const py = [cx * ix, cy * hy, cz * iz];
        const pz = [cx * ix, cy * iy, cz * hz];
        const wn = xf.nm([cx, cy, cz]);
        const aoV = cy > 0 ? aoTop : aoBot;
        const id0 = this.pushVert(xf.pt(px), wn, aoV, matType);
        const id1 = this.pushVert(xf.pt(py), wn, aoV, matType);
        const id2 = this.pushVert(xf.pt(pz), wn, aoV, matType);
        if (cx * cy * cz > 0) this.tri(id0, id1, id2);
        else this.tri(id0, id2, id1);
      }
    }
  }

  /**
   * Extrudes a 2D simple/star-convex polygon (XY plane) along Z in [-depth/2, +depth/2].
   */
  addExtrudedPoly(poly2D, depth = 0.2, xform = {}, opts = {}) {
    if (!Array.isArray(poly2D) || poly2D.length < 3) return;
    const xf = buildXform(xform);
    const matType = opts.mat ?? 0;
    const aoFront = opts.aoFront ?? 0.90;
    const aoBack = opts.aoBack ?? 0.72;
    const aoSide = opts.aoSide ?? 0.78;
    const hz = depth * 0.5;

    // Ensure CCW winding in XY plane via signed area
    let area2 = 0;
    for (let i = 0; i < poly2D.length; i += 1) {
      const p0 = poly2D[i];
      const p1 = poly2D[(i + 1) % poly2D.length];
      area2 += p0[0] * p1[1] - p1[0] * p0[1];
    }
    const pts = area2 < 0 ? [...poly2D].reverse() : poly2D;

    // Centroid fan triangulation (fast, crisp for blades, shields, capes, arch ribs)
    let cx = 0, cy = 0;
    for (const p of pts) { cx += p[0]; cy += p[1]; }
    cx /= pts.length; cy /= pts.length;

    const nf = xf.nm([0, 0, 1]);
    const nb = xf.nm([0, 0, -1]);
    const fc = this.pushVert(xf.pt([cx, cy, hz]), nf, aoFront, matType);
    const bc = this.pushVert(xf.pt([cx, cy, -hz]), nb, aoBack, matType);
    const fRing = pts.map(([x, y]) => this.pushVert(xf.pt([x, y, hz]), nf, aoFront, matType));
    const bRing = pts.map(([x, y]) => this.pushVert(xf.pt([x, y, -hz]), nb, aoBack, matType));

    for (let i = 0; i < pts.length; i += 1) {
      const ni = (i + 1) % pts.length;
      this.tri(fc, fRing[i], fRing[ni]);
      this.tri(bc, bRing[ni], bRing[i]);

      // Flat side quad
      const p0 = pts[i];
      const p1 = pts[ni];
      const dx = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      const sn = xf.nm([dy, -dx, 0]);
      const s0 = this.pushVert(xf.pt([p0[0], p0[1], hz]), sn, aoSide, matType);
      const s1 = this.pushVert(xf.pt([p0[0], p0[1], -hz]), sn, aoSide * 0.9, matType);
      const s2 = this.pushVert(xf.pt([p1[0], p1[1], -hz]), sn, aoSide * 0.9, matType);
      const s3 = this.pushVert(xf.pt([p1[0], p1[1], hz]), sn, aoSide, matType);
      this.quad(s0, s1, s2, s3);
    }
  }

  /**
   * Torus / partial arc centered in XY plane (major radius in XY, tube around it).
   */
  addTorusArc(majorR, minorR, arcStart = 0, arcEnd = Math.PI * 2, segsU = 28, segsV = 10, xform = {}, opts = {}) {
    const xf = buildXform(xform);
    const matType = opts.mat ?? 1;
    const aoBase = opts.ao ?? 0.92;
    const rings = [];
    for (let iu = 0; iu <= segsU; iu += 1) {
      const u = arcStart + ((arcEnd - arcStart) * iu) / segsU;
      const cu = Math.cos(u);
      const su = Math.sin(u);
      const row = [];
      for (let iv = 0; iv <= segsV; iv += 1) {
        const v = (Math.PI * 2 * iv) / segsV;
        const cv = Math.cos(v);
        const sv = Math.sin(v);
        const r = majorR + minorR * cv;
        const px = r * cu;
        const py = r * su;
        const pz = minorR * sv;
        const nx = cv * cu;
        const ny = cv * su;
        const nz = sv;
        const aoV = clamp(aoBase * (0.78 + 0.22 * (cv * 0.5 + 0.5)), 0.25, 1.0);
        row.push(this.pushVert(xf.pt([px, py, pz]), xf.nm([nx, ny, nz]), aoV, matType));
      }
      rings.push(row);
    }
    for (let iu = 0; iu < segsU; iu += 1) {
      for (let iv = 0; iv < segsV; iv += 1) {
        const a = rings[iu][iv];
        const b = rings[iu + 1][iv];
        const c = rings[iu + 1][iv + 1];
        const d = rings[iu][iv + 1];
        this.quad(a, b, c, d);
      }
    }
  }

  /**
   * Swept tubular limb/branch along a 3D polyline with parallel-transport frames.
   */
  addTube(points, radii, segs = 10, xform = {}, opts = {}) {
    if (points.length < 2) return;
    const xf = buildXform(xform);
    const matType = opts.mat ?? 0;
    const aoBase = opts.ao ?? 0.85;
    const rings = [];

    let prevT = vNorm(vSub(points[1], points[0]));
    let ref = Math.abs(prevT[1]) < 0.88 ? [0, 1, 0] : [1, 0, 0];
    let normal = vNorm(vCross(ref, prevT));
    let binormal = vCross(prevT, normal);

    for (let k = 0; k < points.length; k += 1) {
      const p = points[k];
      const r = Array.isArray(radii) ? radii[Math.min(k, radii.length - 1)] : radii;
      let T;
      if (k === 0) T = vNorm(vSub(points[1], points[0]));
      else if (k === points.length - 1) T = vNorm(vSub(points[k], points[k - 1]));
      else T = vNorm(vAdd(vNorm(vSub(points[k], points[k - 1])), vNorm(vSub(points[k + 1], points[k]))));

      if (k > 0) {
        const dot = clamp(vDot(normal, T), -0.99, 0.99);
        normal = vNorm(vSub(normal, vScale(T, dot)));
        binormal = vCross(T, normal);
      }
      prevT = T;

      const row = [];
      const aoStep = aoBase * (0.76 + 0.24 * (k / Math.max(1, points.length - 1)));
      for (let i = 0; i <= segs; i += 1) {
        const ang = (Math.PI * 2 * i) / segs;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const dir = vAdd(vScale(normal, ca), vScale(binormal, sa));
        const wp = vAdd(p, vScale(dir, r));
        row.push(this.pushVert(xf.pt(wp), xf.nm(dir), aoStep, matType));
      }
      rings.push(row);
    }

    for (let k = 0; k < points.length - 1; k += 1) {
      for (let i = 0; i < segs; i += 1) {
        const a = rings[k][i];
        const b = rings[k][i + 1];
        const c = rings[k + 1][i + 1];
        const d = rings[k + 1][i];
        this.quad(a, b, c, d);
      }
    }

    // End caps
    if (opts.capEnds !== false) {
      const startN = xf.nm(vScale(vNorm(vSub(points[1], points[0])), -1));
      const sc = this.pushVert(xf.pt(points[0]), startN, aoBase * 0.72, matType);
      const r0 = Array.isArray(radii) ? radii[0] : radii;
      for (let i = 0; i < segs; i += 1) {
        this.tri(sc, rings[0][i + 1], rings[0][i]);
      }
      const last = points.length - 1;
      const endN = xf.nm(vNorm(vSub(points[last], points[last - 1])));
      const ec = this.pushVert(xf.pt(points[last]), endN, aoBase, matType);
      for (let i = 0; i < segs; i += 1) {
        this.tri(ec, rings[last][i], rings[last][i + 1]);
      }
    }
  }

  /**
   * Sharp faceted double-pyramid arcane crystal (matType = 2 by default).
   */
  addOctaCrystal(rx, ry, rz, xform = {}, opts = {}) {
    const xf = buildXform(xform);
    const matType = opts.mat ?? 2;
    const aoV = opts.ao ?? 1.0;
    const top = [0, ry, 0];
    const bot = [0, -ry, 0];
    const eq = [
      [rx, 0, 0], [0, 0, rz], [-rx, 0, 0], [0, 0, -rz],
    ];
    for (let i = 0; i < 4; i += 1) {
      const p0 = eq[i];
      const p1 = eq[(i + 1) % 4];
      const nTop = vNorm(vCross(vSub(p1, top), vSub(p0, top)));
      const wnTop = xf.nm(nTop);
      const a0 = this.pushVert(xf.pt(top), wnTop, aoV, matType);
      const a1 = this.pushVert(xf.pt(p1), wnTop, aoV * 0.9, matType);
      const a2 = this.pushVert(xf.pt(p0), wnTop, aoV * 0.9, matType);
      this.tri(a0, a1, a2);

      const nBot = vNorm(vCross(vSub(p0, bot), vSub(p1, bot)));
      const wnBot = xf.nm(nBot);
      const b0 = this.pushVert(xf.pt(bot), wnBot, aoV * 0.85, matType);
      const b1 = this.pushVert(xf.pt(p0), wnBot, aoV * 0.9, matType);
      const b2 = this.pushVert(xf.pt(p1), wnBot, aoV * 0.9, matType);
      this.tri(b0, b1, b2);
    }
  }

  toBuffers() {
    const vertexCount = this.pos.length / 3;
    if (vertexCount >= 65535) {
      throw new Error(`[pantheonScene3D] Batch exceeded Uint16 vertex limit: ${vertexCount}`);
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

// ============================================================================
// SHARED PLINTH HELPER
// ============================================================================
function addMonumentPlinth(mb, totalH = 1.85, baseW = 2.35) {
  // Lower heavy dark base slab
  mb.addBoxBeveled(baseW, 0.34, baseW, { y: 0.17 }, { mat: 3, aoBot: 0.42, aoTop: 0.78 });
  // Lower molded bronze band
  mb.addBoxBeveled(baseW * 0.88, 0.08, baseW * 0.88, { y: 0.38 }, { mat: 1, aoBot: 0.72, aoTop: 0.95 });
  // Tall recessed marble shaft
  const shaftH = Math.max(0.6, totalH - 0.82);
  mb.addBoxBeveled(baseW * 0.76, shaftH, baseW * 0.76, { y: 0.42 + shaftH * 0.5 }, { mat: 0, aoBot: 0.52, aoTop: 0.84 });
  // Corner carved pilasters on shaft
  const co = baseW * 0.38;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      mb.addBoxBeveled(0.22, shaftH * 0.96, 0.22, { x: sx * co, y: 0.42 + shaftH * 0.5, z: sz * co }, { mat: 3, aoBot: 0.48, aoTop: 0.82 });
    }
  }
  // Upper bronze frieze & cornice cap
  const topY = 0.42 + shaftH;
  mb.addBoxBeveled(baseW * 0.88, 0.09, baseW * 0.88, { y: topY + 0.045 }, { mat: 1, aoBot: 0.75, aoTop: 0.96 });
  mb.addBoxBeveled(baseW * 0.94, 0.31, baseW * 0.94, { y: topY + 0.245 }, { mat: 0, aoBot: 0.65, aoTop: 0.95 });
  return topY + 0.40;
}

// ============================================================================
// 6 MONUMENTAL TRPG CLASS ARCHETYPE STATUES (SCULPTED GOTHIC SILHOUETTES)
// ============================================================================
function buildFighterStatue() {
  const mb = new MeshBuilder();
  const baseY = addMonumentPlinth(mb, 1.85, 2.52);

  // Armored greaves & planted noble stance
  mb.addLathe([[0.30, 0.0, 0.50], [0.26, 0.85, 0.72], [0.33, 1.78, 0.84], [0.28, 2.22, 0.78]], 8, { x: -0.34, y: baseY, z: 0.06 }, { mat: 0, flat: true });
  mb.addLathe([[0.30, 0.0, 0.50], [0.26, 0.85, 0.72], [0.33, 1.78, 0.84], [0.28, 2.22, 0.78]], 8, { x: 0.34, y: baseY, z: -0.06 }, { mat: 0, flat: true });
  // Fluted armored knee guards (poleyns) & steel sabatons
  for (const [lx, lz] of [[-0.34, 0.24], [0.34, 0.12]]) {
    mb.addBoxBeveled(0.32, 0.18, 0.48, { x: lx, y: baseY + 0.09, z: lz }, { mat: 0, aoBot: 0.45, aoTop: 0.84 });
    mb.addOctaCrystal(0.18, 0.19, 0.15, { x: lx, y: baseY + 1.05, z: lz + 0.10 }, { mat: 1, ao: 0.92 });
  }
  // Sculpted armored tassets & tabard
  mb.addExtrudedPoly([[-0.56, 0], [0.56, 0], [0.46, 1.32], [-0.46, 1.32]], 0.36, { y: baseY + 1.22, z: 0.06 }, { mat: 0, aoFront: 0.86, aoBack: 0.62 });
  mb.addExtrudedPoly([[-0.18, 0.05], [0.18, 0.05], [0.22, 1.32], [-0.22, 1.32]], 0.40, { y: baseY + 1.22, z: 0.08 }, { mat: 1 });
  // Keeled faceted Gothic breastplate
  mb.addLathe([
    [0.54, 0.0, 0.70], [0.64, 0.58, 0.86], [0.84, 1.42, 0.96], [0.78, 1.92, 0.92], [0.38, 2.15, 0.84],
  ], 10, { y: baseY + 2.12 }, { mat: 0, rxScale: 1.08, rzScale: 0.74, fluteCount: 6, fluteAmp: 0.04, flat: true });
  // Bronze belt & gorget collar
  mb.addTorusArc(0.56, 0.075, 0, Math.PI * 2, 16, 6, { y: baseY + 2.30, rx: Math.PI * 0.5 }, { mat: 1 });
  mb.addLathe([[0.48, 0, 0.72], [0.42, 0.24, 0.92], [0.36, 0.34, 0.96]], 10, { y: baseY + 4.02 }, { mat: 1, flat: true });
  // Multi-tiered flared Gothic pauldrons with bronze rims
  for (const sx of [-1, 1]) {
    mb.addLathe([[0.44, 0, 0.72], [0.58, 0.22, 0.94], [0.46, 0.52, 0.96], [0.18, 0.66, 0.92]], 8, { x: sx * 0.90, y: baseY + 3.48, rz: sx * -0.42 }, { mat: 0, flat: true });
    mb.addLathe([[0.46, 0, 0.68], [0.48, 0.14, 0.92], [0.32, 0.28, 0.95]], 8, { x: sx * 0.98, y: baseY + 3.22, rz: sx * -0.58 }, { mat: 0, flat: true });
    mb.addTorusArc(0.48, 0.055, 0, Math.PI, 14, 6, { x: sx * 0.92, y: baseY + 3.52, rz: sx * -0.46 }, { mat: 1 });
  }
  // Chiseled Gothic sallet/greathelm with recessed dark T-visor & bronze crest
  mb.addLathe([
    [0.29, 0.0, 0.62], [0.37, 0.24, 0.86], [0.35, 0.64, 0.95], [0.19, 0.88, 0.98], [0.02, 0.98, 1.0],
  ], 8, { y: baseY + 4.24, rxScale: 0.90, rzScale: 1.08 }, { mat: 0, flat: true });
  // Recessed dark T-visor faceplate slit
  mb.addBoxBeveled(0.38, 0.10, 0.14, { y: baseY + 4.66, z: 0.31 }, { mat: 3, aoBot: 0.25, aoTop: 0.32 });
  mb.addBoxBeveled(0.11, 0.34, 0.14, { y: baseY + 4.54, z: 0.32 }, { mat: 3, aoBot: 0.25, aoTop: 0.32 });
  // Sharp bronze crest fin
  mb.addExtrudedPoly([[0, 0.12], [0.20, 0.48], [0.14, 0.92], [-0.10, 1.10], [-0.22, 0.72], [-0.06, 0.26]], 0.09, { y: baseY + 4.46, z: -0.04, ry: Math.PI * 0.5 }, { mat: 1 });
  // Dramatic angular sweeping stone cape covering upper arm joints
  mb.addExtrudedPoly([[-0.96, 3.95], [0.96, 3.95], [1.38, 0.10], [0.38, 0.42], [-0.38, 0.05], [-1.38, 0.30]], 0.28, { y: baseY + 0.18, z: -0.58, rx: 0.16 }, { mat: 0, aoFront: 0.56, aoBack: 0.78 });
  // Sculpted vambraced arms + gauntlets gripping greatsword hilt
  mb.addTube([[-0.88, 3.62, 0.04], [-0.82, 2.86, 0.48], [-0.14, 3.02, 0.94]], [0.26, 0.22, 0.17], 8, { y: baseY }, { mat: 0 });
  mb.addTube([[0.88, 3.62, 0.04], [0.82, 2.86, 0.48], [0.14, 3.22, 0.94]], [0.26, 0.22, 0.17], 8, { y: baseY }, { mat: 0 });
  mb.addBoxBeveled(0.24, 0.22, 0.24, { x: -0.10, y: baseY + 3.02, z: 0.96 }, { mat: 1 });
  mb.addBoxBeveled(0.24, 0.22, 0.24, { x: 0.10, y: baseY + 3.22, z: 0.96 }, { mat: 1 });
  // Towering antique-bronze Two-Handed Greatsword planted flush on plinth top
  mb.addExtrudedPoly([[-0.16, 0.0], [0.16, 0.0], [0.26, 0.65], [0.20, 3.00], [0.0, 3.22], [-0.20, 3.00], [-0.26, 0.65]], 0.13, { y: baseY + 3.22, z: 0.96, rz: Math.PI }, { mat: 1, aoFront: 0.95, aoBack: 0.85 });
  mb.addExtrudedPoly([[-0.92, 0.0], [-0.58, 0.22], [0, 0.08], [0.58, 0.22], [0.92, 0.0], [0.54, -0.14], [0, -0.06], [-0.54, -0.14]], 0.18, { y: baseY + 2.86, z: 0.96 }, { mat: 1 });
  mb.addLathe([[0.09, 0.0, 0.8], [0.09, 0.92, 0.92], [0.20, 1.06, 0.98], [0.04, 1.24, 1.0]], 8, { y: baseY + 2.78, z: 0.96 }, { mat: 1, flat: true });
  // Heraldic kite shield resting cleanly ON TOP of plinth beside left leg (zero plinth clipping!)
  mb.addExtrudedPoly([[0, 0], [0.52, 0.66], [0.58, 1.56], [0.38, 1.78], [-0.38, 1.78], [-0.58, 1.56], [-0.52, 0.66]], 0.13, { x: -0.82, y: baseY + 0.02, z: 0.52, ry: 0.42, rx: -0.08 }, { mat: 0, aoFront: 0.90 });
  mb.addExtrudedPoly([[0, 0.20], [0.34, 0.72], [0.38, 1.46], [-0.38, 1.46], [-0.34, 0.72]], 0.17, { x: -0.82, y: baseY + 0.02, z: 0.52, ry: 0.42, rx: -0.08 }, { mat: 1 });

  return { id: 'fighter', label: '전사 / 성기사', pos: [-5.8, 0, -5.0], rotY: 0.58, buffers: mb.toBuffers() };
}

function buildWizardStatue() {
  const mb = new MeshBuilder();
  const baseY = addMonumentPlinth(mb, 1.85, 2.48);

  // Towering deeply fluted archmage robe flaring gracefully at the plinth
  mb.addLathe([
    [1.06, 0.0, 0.50], [0.90, 0.90, 0.70], [0.74, 1.92, 0.80], [0.58, 2.86, 0.88],
    [0.72, 3.74, 0.94], [0.50, 4.28, 0.90],
  ], 20, { y: baseY }, { mat: 0, fluteCount: 14, fluteAmp: 0.085, rzScale: 0.90 });
  // Bronze stole, hem band & faceted rune shoulder collar
  mb.addTorusArc(0.98, 0.06, 0, Math.PI * 2, 22, 6, { y: baseY + 0.20, rx: Math.PI * 0.5 }, { mat: 1 });
  mb.addExtrudedPoly([[-0.20, 0.25], [0.20, 0.25], [0.28, 3.92], [-0.28, 3.92]], 0.12, { y: baseY, z: 0.56 }, { mat: 1 });
  mb.addLathe([[0.98, 0.0, 0.56], [0.92, 0.36, 0.86], [0.58, 0.76, 0.96], [0.42, 0.92, 0.88]], 10, { y: baseY + 3.55 }, { mat: 0, rxScale: 1.12, rzScale: 0.90, flat: true });
  mb.addLathe([[0.64, 0.0, 0.74], [0.56, 0.16, 0.96], [0.44, 0.26, 0.92]], 8, { y: baseY + 4.18 }, { mat: 1, rxScale: 1.12, rzScale: 0.96, flat: true });
  // Angular faceted Gothic hooded cowl with deep shadowed face cavity
  mb.addLathe([
    [0.42, 0.0, 0.32], [0.48, 0.32, 0.50], [0.42, 0.74, 0.84], [0.22, 1.06, 0.95], [0.03, 1.24, 0.98],
  ], 8, { y: baseY + 4.30, z: -0.04, rx: 0.22, rzScale: 1.18 }, { mat: 0, flat: true });
  mb.addLathe([[0.05, 0, 0.25], [0.22, 0.20, 0.28], [0.22, 0.48, 0.32], [0.05, 0.66, 0.28]], 8, { y: baseY + 4.38, z: 0.08 }, { mat: 3, flat: true });

  // Wide draped sleeves hiding arm tubes
  mb.addTube([[0.68, 3.74, 0.0], [1.06, 3.92, 0.46], [0.96, 4.52, 0.80]], [0.38, 0.34, 0.26], 8, { y: baseY }, { mat: 0 });
  mb.addTube([[-0.68, 3.74, 0.0], [-0.96, 3.12, 0.46], [-0.46, 3.12, 0.80]], [0.38, 0.32, 0.24], 8, { y: baseY }, { mat: 0 });
  mb.addBoxBeveled(0.80, 0.16, 0.62, { x: -0.46, y: baseY + 3.18, z: 0.90, rx: 0.38, rz: -0.18 }, { mat: 1, aoBot: 0.68, aoTop: 0.98 });

  // Towering enlarged Arcane Astrolabe Staff + Glowing Octahedron Core
  const stX = 0.96, stZ = 0.80;
  mb.addTube([[stX, 0.0, stZ], [stX, 5.20, stZ]], [0.10, 0.08], 8, { y: baseY }, { mat: 1 });
  const orbY = baseY + 5.82;
  mb.addTorusArc(0.72, 0.06, 0, Math.PI * 2, 26, 8, { x: stX, y: orbY, z: stZ, rx: 0.35, ry: 0.42 }, { mat: 1 });
  mb.addTorusArc(0.54, 0.052, 0, Math.PI * 2, 22, 8, { x: stX, y: orbY, z: stZ, rx: -0.58, ry: 1.05 }, { mat: 1 });
  mb.addTorusArc(0.88, 0.045, 0, Math.PI * 2, 26, 8, { x: stX, y: orbY, z: stZ, ry: -0.32, rz: 0.42 }, { mat: 1 });
  mb.addOctaCrystal(0.30, 0.46, 0.30, { x: stX, y: orbY, z: stZ, ry: 0.45 }, { mat: 2 });

  return { id: 'wizard', label: '마법사', pos: [5.8, 0, -5.2], rotY: -0.62, buffers: mb.toBuffers() };
}

function buildRogueStatue() {
  const mb = new MeshBuilder();
  const baseY = addMonumentPlinth(mb, 2.30, 2.15);

  // Poised crouched assassin legs
  mb.addTube([[-0.38, 0.0, 0.28], [-0.46, 0.95, 0.14], [-0.20, 1.88, -0.06]], [0.24, 0.27, 0.25], 8, { y: baseY }, { mat: 0 });
  mb.addTube([[0.38, 0.0, -0.22], [0.46, 0.98, 0.18], [0.22, 1.88, -0.06]], [0.24, 0.27, 0.25], 8, { y: baseY }, { mat: 0 });
  // Forward-leaning sculpted torso & high-collared assassin mantle
  mb.addLathe([
    [0.42, 0.0, 0.62], [0.48, 0.65, 0.80], [0.66, 1.50, 0.92], [0.44, 1.86, 0.86],
  ], 10, { y: baseY + 1.68, z: 0.05, rx: 0.34, rzScale: 0.74 }, { mat: 0, flat: true });
  mb.addLathe([[0.76, 0.0, 0.56], [0.68, 0.42, 0.84], [0.48, 0.68, 0.92]], 8, { y: baseY + 2.98, z: 0.28, rx: 0.22, rzScale: 0.92 }, { mat: 0, flat: true });
  mb.addTorusArc(0.46, 0.055, 0, Math.PI * 2, 16, 6, { y: baseY + 2.62, z: 0.32, rx: 0.42, rz: 0.62 }, { mat: 1 });
  // Angular faceted Gothic cowl hood with dark recessed face cavity
  mb.addLathe([
    [0.34, 0.0, 0.30], [0.42, 0.28, 0.56], [0.34, 0.68, 0.84], [0.16, 0.96, 0.94], [0.04, 1.12, 0.98],
  ], 6, { y: baseY + 3.42, z: 0.52, rx: 0.28, rzScale: 1.24 }, { mat: 0, flat: true });
  mb.addLathe([[0.05, 0, 0.25], [0.20, 0.18, 0.28], [0.20, 0.44, 0.30], [0.05, 0.60, 0.26]], 6, { y: baseY + 3.50, z: 0.62, rx: 0.26 }, { mat: 3, flat: true });

  // Multi-layered wind-swept angular stone scarf & cloak streaming behind
  mb.addExtrudedPoly([
    [0.0, 3.3], [0.55, 3.0], [1.68, 2.3], [2.52, 2.75], [1.75, 1.72], [0.65, 1.18], [0.0, 1.78],
  ], 0.14, { y: baseY + 0.20, z: 0.10, ry: Math.PI * 0.52, rx: 0.14 }, { mat: 0, aoFront: 0.66, aoBack: 0.84 });
  mb.addExtrudedPoly([
    [-0.58, 3.3], [0.58, 3.3], [1.26, 1.12], [0.15, 0.60], [-1.15, 1.42],
  ], 0.16, { y: baseY + 0.28, z: -0.56, rx: 0.56 }, { mat: 0, aoFront: 0.54, aoBack: 0.82 });

  // Arms poised cleanly OUTSIDE torso & BELOW head level (zero dagger-through-head clipping!)
  mb.addTube([[0.64, 3.08, 0.22], [1.02, 2.35, 0.45], [0.98, 1.85, 0.65]], [0.23, 0.19, 0.15], 8, { y: baseY }, { mat: 0 });
  mb.addTube([[-0.64, 3.08, 0.22], [-0.98, 2.65, 0.58], [-0.95, 2.35, 0.92]], [0.23, 0.19, 0.15], 8, { y: baseY }, { mat: 0 });
  // Twin curved bronze assassin blades angled clearly outward & downward
  const daggerPoly = [[0, 0], [0.13, 0.44], [0.21, 1.12], [0.03, 1.62], [-0.07, 1.06], [-0.10, 0.40]];
  mb.addExtrudedPoly(daggerPoly, 0.08, { x: 0.98, y: baseY + 1.85, z: 0.65, rz: -2.45, ry: -0.25 }, { mat: 1 });
  mb.addExtrudedPoly(daggerPoly, 0.08, { x: -0.95, y: baseY + 2.35, z: 0.92, rz: 0.55, ry: 0.35 }, { mat: 1 });

  return { id: 'rogue', label: '도적 / 암살자', pos: [-7.8, 0, -10.8], rotY: 0.68, buffers: mb.toBuffers() };
}

function buildRangerStatue() {
  const mb = new MeshBuilder();
  const baseY = addMonumentPlinth(mb, 2.15, 2.36);

  // Striding hunter boots & legs
  mb.addTube([[-0.28, 0.0, 0.34], [-0.30, 1.05, 0.18], [-0.22, 2.08, 0.0]], [0.25, 0.26, 0.29], 8, { y: baseY }, { mat: 0 });
  mb.addTube([[0.32, 0.0, -0.32], [0.30, 1.05, -0.12], [0.22, 2.08, 0.0]], [0.25, 0.26, 0.29], 8, { y: baseY }, { mat: 0 });
  // Deeply fluted hunter coat & torso
  mb.addLathe([
    [0.68, 0.0, 0.58], [0.56, 0.85, 0.78], [0.56, 1.58, 0.88], [0.74, 2.38, 0.95], [0.46, 2.74, 0.88],
  ], 16, { y: baseY + 1.55 }, { mat: 0, fluteCount: 10, fluteAmp: 0.06, rzScale: 0.80 });
  // Draped hunter shoulder mantle, sweeping cloak & slung quiver
  mb.addLathe([[0.90, 0.0, 0.60], [0.84, 0.34, 0.86], [0.54, 0.66, 0.95]], 10, { y: baseY + 3.68 }, { mat: 0, rxScale: 1.08, rzScale: 0.90, flat: true });
  mb.addExtrudedPoly([[-0.74, 3.85], [0.74, 3.85], [1.22, 0.32], [-0.24, 0.55], [-1.28, 0.22]], 0.22, { y: baseY + 0.35, z: -0.54, rx: 0.22 }, { mat: 0, aoFront: 0.62, aoBack: 0.82 });
  mb.addLathe([[0.16, 0, 0.70], [0.20, 1.24, 0.92]], 8, { x: -0.35, y: baseY + 2.92, z: -0.45, rz: -0.58 }, { mat: 1, flat: true });
  // Faceted hooded hunter head with recessed visor shadow
  mb.addLathe([
    [0.32, 0.0, 0.34], [0.38, 0.28, 0.66], [0.34, 0.68, 0.90], [0.18, 0.96, 0.96], [0.04, 1.10, 0.98],
  ], 8, { y: baseY + 4.28, ry: -0.35, rzScale: 1.14 }, { mat: 0, flat: true });
  mb.addLathe([[0.05, 0, 0.26], [0.19, 0.18, 0.28], [0.19, 0.42, 0.32]], 6, { y: baseY + 4.35, z: 0.08, ry: -0.35 }, { mat: 3, flat: true });

  // Cloaked vambraced arms
  mb.addTube([[0.64, 3.82, 0.05], [0.98, 3.90, 0.80], [0.95, 3.95, 1.48]], [0.28, 0.24, 0.18], 8, { y: baseY }, { mat: 0 });
  mb.addTube([[-0.64, 3.82, 0.0], [-0.74, 3.96, -0.32], [-0.15, 4.08, 0.32]], [0.28, 0.23, 0.17], 8, { y: baseY }, { mat: 0 });
  // Sweeping antique-bronze Recurve Longbow + taut string + glowing notched arrow
  mb.addTorusArc(2.08, 0.09, -0.96, 0.96, 26, 8, { x: 0.95, y: baseY + 3.95, z: 0.25, ry: Math.PI * 0.5, rx: 0.22 }, { mat: 1 });
  mb.addTube([[0.95, baseY + 2.28, 1.38], [0.95, baseY + 5.62, 1.38]], [0.028, 0.028], 6, {}, { mat: 1 });
  mb.addTube([[0.30, baseY + 3.98, 0.40], [1.34, baseY + 4.22, 2.58]], [0.044, 0.038], 6, {}, { mat: 1 });
  mb.addOctaCrystal(0.09, 0.22, 0.09, { x: 1.38, y: baseY + 4.24, z: 2.66, rx: 1.35 }, { mat: 2 });

  return { id: 'ranger', label: '사냥꾼 / 레인저', pos: [7.8, 0, -10.8], rotY: -0.68, buffers: mb.toBuffers() };
}

function buildClericStatue() {
  const mb = new MeshBuilder();
  const baseY = addMonumentPlinth(mb, 2.20, 2.52);

  // Deeply fluted sanctuary armor-vestments
  mb.addLathe([
    [1.04, 0.0, 0.50], [0.88, 0.95, 0.70], [0.76, 1.98, 0.82], [0.64, 2.90, 0.88],
    [0.84, 3.72, 0.94], [0.56, 4.26, 0.90],
  ], 20, { y: baseY }, { mat: 0, fluteCount: 14, fluteAmp: 0.075, rzScale: 0.90 });
  // Wide sculpted ecclesiastical shoulder mantle & bronze stole
  mb.addLathe([[1.02, 0.0, 0.58], [0.96, 0.36, 0.86], [0.60, 0.76, 0.95], [0.46, 0.92, 0.88]], 10, { y: baseY + 3.55 }, { mat: 0, rxScale: 1.12, rzScale: 0.90, flat: true });
  mb.addExtrudedPoly([[-0.22, 0.25], [0.22, 0.25], [0.28, 3.92], [-0.28, 3.92]], 0.12, { y: baseY, z: 0.56 }, { mat: 1 });
  // Faceted Gothic crown-mitre helm with dark recessed face cavity
  mb.addLathe([
    [0.32, 0.0, 0.54], [0.39, 0.30, 0.86], [0.36, 0.68, 0.95], [0.19, 1.06, 0.98], [0.03, 1.28, 1.0],
  ], 8, { y: baseY + 4.28 }, { mat: 0, flat: true });
  mb.addBoxBeveled(0.34, 0.18, 0.14, { y: baseY + 4.62, z: 0.30 }, { mat: 3, aoBot: 0.25, aoTop: 0.32 });
  mb.addTorusArc(0.38, 0.05, 0, Math.PI * 2, 16, 6, { y: baseY + 4.82, rx: Math.PI * 0.5 }, { mat: 1 });

  // Monumental radiant bronze Sunburst Halo (slender twin rings + 16 razor-tapered needle rays)
  const haloY = baseY + 4.78;
  mb.addTorusArc(1.26, 0.058, 0, Math.PI * 2, 32, 8, { y: haloY, z: -0.46 }, { mat: 1 });
  mb.addTorusArc(0.88, 0.042, 0, Math.PI * 2, 26, 8, { y: haloY, z: -0.46 }, { mat: 1 });
  for (let i = 0; i < 16; i += 1) {
    const ang = (Math.PI * 2 * i) / 16;
    const len = i % 2 === 0 ? 2.02 : 1.52;
    const px = Math.cos(ang) * (0.94 + len * 0.26);
    const py = haloY + Math.sin(ang) * (0.94 + len * 0.26);
    mb.addExtrudedPoly([[0, -0.32], [0.06, 0.10], [0, len * 0.56], [-0.06, 0.10]], 0.06, { x: px, y: py, z: -0.46, rz: ang - Math.PI * 0.5 }, { mat: 1 });
  }

  // Arms: tall grounded flanged war-mace (6 sculpted flanges) + sanctuary shield on plinth top
  mb.addTube([[0.78, 3.72, 0.05], [1.08, 3.16, 0.54], [0.96, 2.58, 0.85]], [0.28, 0.24, 0.18], 8, { y: baseY }, { mat: 0 });
  mb.addTube([[0.96, baseY, 0.85], [0.96, baseY + 4.55, 0.85]], [0.085, 0.075], 8, {}, { mat: 1 });
  // Flanged mace head (6 sharp bronze fins + crown finial)
  mb.addLathe([[0.12, 0, 0.78], [0.19, 0.26, 0.94], [0.19, 0.56, 0.96], [0.04, 0.82, 1.0]], 8, { x: 0.96, y: baseY + 4.18, z: 0.85 }, { mat: 1, flat: true });
  for (let f = 0; f < 6; f += 1) {
    const fa = (Math.PI * 2 * f) / 6;
    mb.addExtrudedPoly([[0, 0], [0.24, 0.16], [0.30, 0.42], [0.08, 0.62], [0, 0.58]], 0.05, { x: 0.96, y: baseY + 4.22, z: 0.85, ry: fa }, { mat: 1 });
  }

  mb.addTube([[-0.78, 3.72, 0.05], [-0.96, 2.78, 0.56], [-0.66, 2.15, 0.85]], [0.28, 0.24, 0.18], 8, { y: baseY }, { mat: 0 });
  mb.addExtrudedPoly([[0, 0], [0.64, 0.62], [0.72, 2.04], [0.44, 2.40], [-0.44, 2.40], [-0.72, 2.04], [-0.64, 0.62]], 0.14, { x: -0.78, y: baseY + 0.02, z: 0.84, ry: 0.28 }, { mat: 1 });
  mb.addOctaCrystal(0.22, 0.36, 0.18, { x: -0.76, y: baseY + 1.42, z: 0.98, ry: 0.28 }, { mat: 2 });

  return { id: 'cleric', label: '성직자 / 사제', pos: [-5.6, 0, -17.2], rotY: 0.42, buffers: mb.toBuffers() };
}

function buildBardDruidStatue() {
  const mb = new MeshBuilder();
  const baseY = addMonumentPlinth(mb, 2.20, 2.46);

  // Deeply fluted classical robes
  mb.addLathe([
    [1.00, 0.0, 0.50], [0.80, 0.92, 0.70], [0.62, 1.90, 0.84], [0.54, 2.76, 0.90],
    [0.74, 3.60, 0.95], [0.46, 4.10, 0.90],
  ], 20, { y: baseY }, { mat: 0, fluteCount: 14, fluteAmp: 0.08, rzScale: 0.88 });
  // Draped shoulder stole hiding arm joints + sweeping leaf-like cloak
  mb.addLathe([[0.90, 0.0, 0.58], [0.84, 0.32, 0.88], [0.52, 0.64, 0.95]], 10, { y: baseY + 3.55 }, { mat: 0, rxScale: 1.12, rzScale: 0.90, flat: true });
  mb.addExtrudedPoly([[-0.76, 3.85], [0.76, 3.85], [1.46, 0.25], [0.26, 0.55], [-0.26, 0.18], [-1.36, 0.45]], 0.20, { y: baseY + 0.2, z: -0.54, rx: 0.18 }, { mat: 0, aoFront: 0.60, aoBack: 0.84 });
  // Graceful elevated sculpted head + majestic branching bronze Stag-Antler Crown (fully visible!)
  mb.addLathe([
    [0.29, 0.0, 0.62], [0.35, 0.30, 0.86], [0.33, 0.68, 0.96], [0.16, 0.92, 0.98],
  ], 8, { y: baseY + 4.12, rx: -0.10 }, { mat: 0, flat: true });
  for (const sx of [-1, 1]) {
    const ay = baseY + 4.82;
    mb.addTube([[sx * 0.22, ay, 0.0], [sx * 0.72, ay + 0.48, -0.08], [sx * 1.22, ay + 1.22, -0.18], [sx * 1.04, ay + 1.78, -0.12]], [0.085, 0.068, 0.052, 0.032], 8, {}, { mat: 1 });
    mb.addTube([[sx * 0.66, ay + 0.42, -0.07], [sx * 0.84, ay + 0.96, 0.18]], [0.055, 0.028], 6, {}, { mat: 1 });
    mb.addTube([[sx * 1.08, ay + 1.02, -0.14], [sx * 1.54, ay + 1.34, 0.08]], [0.048, 0.025], 6, {}, { mat: 1 });
  }
  // Arms cradling ornate Lyre/Harp cleanly at side/lower-chest (never blocking head/antlers!)
  mb.addTube([[-0.66, 3.60, 0.05], [-0.96, 3.16, 0.48], [-0.74, 3.10, 0.82]], [0.26, 0.22, 0.17], 8, { y: baseY }, { mat: 0 });
  mb.addTube([[0.66, 3.60, 0.05], [0.64, 3.22, 0.56], [-0.18, 3.24, 0.86]], [0.26, 0.21, 0.16], 8, { y: baseY }, { mat: 0 });
  const lyX = -0.68, lyY = baseY + 2.68, lyZ = 0.85, lyRy = 0.34;
  mb.addBoxBeveled(0.92, 0.22, 0.20, { x: lyX, y: lyY, z: lyZ, ry: lyRy }, { mat: 1 });
  mb.addTorusArc(0.64, 0.07, -0.1, Math.PI * 0.68, 16, 8, { x: lyX + 0.42, y: lyY + 0.58, z: lyZ - 0.12, ry: lyRy, rz: -1.1 }, { mat: 1 });
  mb.addTorusArc(0.64, 0.07, Math.PI * 0.32, Math.PI * 1.1, 16, 8, { x: lyX - 0.42, y: lyY + 0.58, z: lyZ + 0.12, ry: lyRy, rz: 1.1 }, { mat: 1 });
  mb.addBoxBeveled(1.30, 0.11, 0.13, { x: lyX, y: lyY + 1.16, z: lyZ, ry: lyRy }, { mat: 1 });
  for (let s = -2; s <= 2; s += 1) {
    const off = s * 0.18;
    mb.addTube([[lyX + off * Math.cos(lyRy), lyY + 0.1, lyZ - off * Math.sin(lyRy)], [lyX + off * Math.cos(lyRy), lyY + 1.14, lyZ - off * Math.sin(lyRy)]], [0.018, 0.018], 5, {}, { mat: 1 });
  }
  mb.addOctaCrystal(0.16, 0.24, 0.16, { x: lyX, y: lyY + 0.64, z: lyZ }, { mat: 2 });

  return { id: 'bard_druid', label: '음유시인 / 드루이드', pos: [5.6, 0, -17.2], rotY: -0.42, buffers: mb.toBuffers() };
}

export function buildPantheonStatues() {
  return [
    buildFighterStatue(),
    buildWizardStatue(),
    buildRogueStatue(),
    buildRangerStatue(),
    buildClericStatue(),
    buildBardDruidStatue(),
  ];
}

// ============================================================================
// CATHEDRAL ARCHITECTURE (FLUTED COLUMNS, POINTED GOTHIC ARCHES, BRAZIERS)
// ============================================================================
export function buildCathedralArchitecture() {
  const mb = new MeshBuilder();
  const zRows = [-20.0, -13.5, -7.0, -0.5];
  const colX = 11.2;

  for (const z of zRows) {
    for (const sx of [-1, 1]) {
      const cx = sx * colX;
      mb.addBoxBeveled(2.55, 0.65, 2.55, { x: cx, y: 0.325, z }, { mat: 3, aoBot: 0.38, aoTop: 0.72 });
      mb.addBoxBeveled(2.15, 0.55, 2.15, { x: cx, y: 0.925, z }, { mat: 3, aoBot: 0.50, aoTop: 0.78 });
      mb.addLathe([[1.02, 0, 0.78], [0.95, 0.24, 0.95]], 16, { x: cx, y: 1.20, z }, { mat: 1 });
      mb.addLathe([
        [0.92, 0.0, 0.62], [0.88, 6.0, 0.78], [0.82, 12.1, 0.85],
      ], 18, { x: cx, y: 1.44, z }, { mat: 3, fluteCount: 12, fluteAmp: 0.075, capBottom: false, capTop: false });
      mb.addLathe([[0.95, 0, 0.78], [0.98, 0.26, 0.95]], 16, { x: cx, y: 13.54, z }, { mat: 1 });
      mb.addBoxBeveled(2.35, 0.68, 2.35, { x: cx, y: 14.12, z }, { mat: 3, aoBot: 0.56, aoTop: 0.88 });
      mb.addBoxBeveled(2.75, 0.44, 2.75, { x: cx, y: 14.66, z }, { mat: 3, aoBot: 0.62, aoTop: 0.92 });
    }

    // Monumental pointed Gothic overhead vault arch rib spanning x=-11.2..+11.2 peaking at y=17.4
    for (const side of [-1, 1]) {
      const segs = 12;
      const pts = [];
      const rads = [];
      for (let i = 0; i <= segs; i += 1) {
        const t = i / segs;
        const x = side * colX * (1 - t);
        const y = 11.4 + Math.sin(t * Math.PI * 0.5) * 6.0 + (1 - Math.abs(t - 0.5) * 2) * 0.65;
        pts.push([x, y, z]);
        rads.push(0.56 - t * 0.08);
      }
      mb.addTube(pts, rads, 8, {}, { mat: 3, ao: 0.74 });
    }
    mb.addOctaCrystal(0.45, 0.75, 0.45, { x: 0, y: 17.35, z }, { mat: 1, ao: 0.95 });
  }

  // Low carved stone colonnade curbs flanking the statue corridor (outside |x| >= 9.6)
  for (const sx of [-1, 1]) {
    mb.addBoxBeveled(1.65, 0.55, 28.0, { x: sx * 10.6, y: 0.275, z: -8.5 }, { mat: 3, aoBot: 0.36, aoTop: 0.78 });
    mb.addBoxBeveled(1.75, 0.09, 28.0, { x: sx * 10.6, y: 0.59, z: -8.5 }, { mat: 1, aoBot: 0.7, aoTop: 0.92 });
  }

  // Distant raised sanctuary altar steps behind z = -20.8
  mb.addBoxBeveled(16.5, 0.45, 3.2, { x: 0, y: 0.225, z: -21.8 }, { mat: 3, aoBot: 0.40, aoTop: 0.80 });
  mb.addBoxBeveled(13.2, 0.45, 2.2, { x: 0, y: 0.675, z: -22.3 }, { mat: 3, aoBot: 0.48, aoTop: 0.86 });
  mb.addBoxBeveled(10.0, 0.08, 2.2, { x: 0, y: 0.94, z: -22.3 }, { mat: 1, aoBot: 0.75, aoTop: 0.96 });

  // 2 Sanctuary Stone+Bronze Fire Braziers flanking the back altar steps
  for (const bx of [-3.8, 3.8]) {
    const bz = -21.2;
    mb.addBoxBeveled(1.05, 0.22, 1.05, { x: bx, y: 0.56, z: bz }, { mat: 3, aoBot: 0.42, aoTop: 0.78 });
    mb.addLathe([[0.36, 0.0, 0.54], [0.22, 0.85, 0.78], [0.32, 1.25, 0.88]], 8, { x: bx, y: 0.67, z: bz }, { mat: 3, flat: true });
    mb.addLathe([[0.30, 0.0, 0.72], [0.68, 0.34, 0.95], [0.62, 0.48, 0.92]], 10, { x: bx, y: 1.92, z: bz }, { mat: 1, flat: true });
    mb.addOctaCrystal(0.28, 0.44, 0.28, { x: bx, y: 2.52, z: bz, ry: 0.3 }, { mat: 2 });
    mb.addOctaCrystal(0.18, 0.28, 0.18, { x: bx + 0.16, y: 2.38, z: bz + 0.12, rz: 0.35 }, { mat: 2 });
  }

  return mb.toBuffers();
}

// ============================================================================
// 3D VOLUMETRIC GOD-RAY LIGHT SHAFTS (CROSSED TAPERED QUADS)
// ============================================================================
export function buildLightShafts() {
  const pos = [];
  const norm = [];
  const uv = [];
  const idx = [];

  const addCrossedBeam = (top, bot, topW, botW) => {
    const dir = vNorm(vSub(bot, top));
    const ref = Math.abs(dir[0]) < 0.8 ? [1, 0, 0] : [0, 0, 1];
    const sideA = vNorm(vCross(dir, ref));
    const sideB = vNorm(vCross(dir, sideA));

    for (const side of [sideA, sideB]) {
      const nrm = vNorm(vCross(dir, side));
      const base = pos.length / 3;
      const p0 = vSub(top, vScale(side, topW * 0.5));
      const p1 = vAdd(top, vScale(side, topW * 0.5));
      const p2 = vAdd(bot, vScale(side, botW * 0.5));
      const p3 = vSub(bot, vScale(side, botW * 0.5));
      pos.push(...p0, ...p1, ...p2, ...p3);
      norm.push(...nrm, ...nrm, ...nrm, ...nrm);
      uv.push(0, 0, 1, 0, 1, 1, 0, 1);
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  };

  const oculus = [0, 11.8, -22.5];
  addCrossedBeam(oculus, [0, 0.0, -3.5], 4.4, 8.8);          // Hero central shaft onto astrolabe
  addCrossedBeam([-0.8, 11.4, -22.5], [-4.8, 0.0, -5.8], 2.2, 5.2); // Grazing Fighter & Rogue
  addCrossedBeam([0.8, 11.4, -22.5], [4.8, 0.0, -5.8], 2.2, 5.2);   // Grazing Wizard & Ranger
  addCrossedBeam([-1.4, 12.6, -22.5], [-1.8, 0.0, 2.5], 2.6, 6.4);  // Long low-angle foreground beam
  addCrossedBeam([1.4, 12.6, -22.5], [1.8, 0.0, -10.5], 2.0, 4.8);  // Sanctuary upper shaft

  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(norm),
    uvs: new Float32Array(uv),
    indices: new Uint16Array(idx),
    vertexCount: pos.length / 3,
    indexCount: idx.length,
    count: idx.length,
  };
}

// ============================================================================
// 3D EXPANDING GROUND-IMPACT SHOCKWAVE COLLAR MESH
// ============================================================================
export function buildShockwaveMesh(segs = 48, rings = 4) {
  const pos = [];
  const uv = [];
  const idx = [];
  const rProfile = [0.46, 0.68, 0.88, 1.0];
  const yProfile = [0.02, 0.34, 0.44, 0.04];

  for (let r = 0; r < rings; r += 1) {
    const rad = rProfile[r];
    const y = yProfile[r];
    const v = r / (rings - 1);
    for (let i = 0; i <= segs; i += 1) {
      const u = i / segs;
      const ang = u * Math.PI * 2;
      pos.push(Math.cos(ang) * rad, y, Math.sin(ang) * rad);
      uv.push(u, v);
    }
  }
  const stride = segs + 1;
  for (let r = 0; r < rings - 1; r += 1) {
    for (let i = 0; i < segs; i += 1) {
      const a = r * stride + i;
      const b = a + 1;
      const c = a + stride + 1;
      const d = a + stride;
      idx.push(a, d, c, a, c, b);
    }
  }
  return {
    positions: new Float32Array(pos),
    uvs: new Float32Array(uv),
    indices: new Uint16Array(idx),
    vertexCount: pos.length / 3,
    indexCount: idx.length,
    count: idx.length,
  };
}

// ============================================================================
// POT PROCEDURAL TEXTURES (BROWSER DOM ONLY)
// ============================================================================
/** Strict POT 1024x1024 honed dark obsidian-slate marble slab tile (seamless repeat). */
export function createMarbleFloorCanvas(theme = null) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 1024;
  const ctx = c.getContext('2d');
  const rng = makeRng(884213);

  ctx.fillStyle = '#0d1016';
  ctx.fillRect(0, 0, 1024, 1024);

  const tiles = 4;
  const step = 1024 / tiles;
  for (let ty = 0; ty < tiles; ty += 1) {
    for (let tx = 0; tx < tiles; tx += 1) {
      const x0 = tx * step;
      const y0 = ty * step;
      const tone = Math.round((rng() - 0.5) * 14);
      const r = 18 + tone;
      const g = 21 + tone;
      const b = 30 + Math.round(tone * 1.15);
      const tg = ctx.createLinearGradient(x0, y0, x0 + step, y0 + step);
      tg.addColorStop(0, `rgb(${r}, ${g}, ${b})`);
      tg.addColorStop(0.5, `rgb(${r + 8}, ${g + 9}, ${b + 12})`);
      tg.addColorStop(1, `rgb(${Math.max(8, r - 4)}, ${Math.max(10, g - 4)}, ${Math.max(14, b - 4)})`);
      ctx.fillStyle = tg;
      ctx.fillRect(x0 + 2, y0 + 2, step - 4, step - 4);

      // Subtle mineral veining (diagonal white/antique-gold wisps)
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0 + 2, y0 + 2, step - 4, step - 4);
      ctx.clip();
      for (let v = 0; v < 5; v += 1) {
        const isGold = v === 0 && rng() < 0.65;
        ctx.strokeStyle = isGold
          ? (theme?.primary ? `${theme.primary}2c` : 'rgba(218, 178, 96, 0.22)')
          : `rgba(180, 195, 220, ${(0.04 + rng() * 0.08).toFixed(3)})`;
        ctx.lineWidth = isGold ? 1.6 : 0.8 + rng() * 2.2;
        const sx = x0 + rng() * step * 0.6;
        const sy = y0 + rng() * step;
        ctx.beginPath();
        ctx.moveTo(sx - 40, sy + (rng() - 0.5) * 80);
        ctx.bezierCurveTo(
          sx + step * 0.3, sy + (rng() - 0.5) * 90,
          sx + step * 0.65, sy + (rng() - 0.5) * 90,
          sx + step + 30, sy + (rng() - 0.5) * 110
        );
        ctx.stroke();
      }
      ctx.restore();

      // Crisp dark mortar seam + micro bevel highlight
      ctx.strokeStyle = 'rgba(4, 5, 9, 0.92)';
      ctx.lineWidth = 4;
      ctx.strokeRect(x0, y0, step, step);
      ctx.strokeStyle = 'rgba(130, 145, 175, 0.08)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x0 + 3, y0 + 3, step - 6, step - 6);
    }
  }
  return c;
}

/** Strict POT 2048x1024 (2:1) Gothic Rose Window / Celestial Oculus matching 44x22 wall quad. */
export function createPantheonBackdropCanvas(theme = null) {
  const W = 2048;
  const H = 1024;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  const accentHex = theme?.primary || '#f6cf6b';
  const cx = 1024;
  const cy = 340;
  const outerR = 235;

  // Deep shadowy Gothic cathedral wall
  const bg = ctx.createRadialGradient(cx, cy + 20, 60, cx, cy + 120, 1080);
  bg.addColorStop(0, '#3e2d1b');
  bg.addColorStop(0.28, '#1b161d');
  bg.addColorStop(0.62, '#0b0c13');
  bg.addColorStop(1, '#040509');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle stat-theme atmospheric haze around sanctuary wall
  const wash = ctx.createRadialGradient(cx, cy, 40, cx, cy + 60, 860);
  wash.addColorStop(0, `${accentHex}30`);
  wash.addColorStop(0.45, `${accentHex}10`);
  wash.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, W, H);

  // Ashlar stone masonry courses across entire 2048x1024 wall
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.34)';
  ctx.lineWidth = 2;
  for (let y = 0; y < H; y += 44) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
    const off = ((y / 44) % 2) * 52;
    for (let x = off; x < W; x += 104) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + 44);
      ctx.stroke();
    }
  }

  // Tall flanking pointed Gothic lancet windows bathed in cool moonlight
  [380, 560, 1488, 1668].forEach((lx, idx) => {
    const isOuter = idx === 0 || idx === 3;
    const hw = isOuter ? 44 : 52;
    const topY = isOuter ? 235 : 195;
    const botY = 890;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(lx - hw, botY);
    ctx.lineTo(lx - hw, topY + 185);
    ctx.quadraticCurveTo(lx - hw, topY + 60, lx, topY);
    ctx.quadraticCurveTo(lx + hw, topY + 60, lx + hw, topY + 185);
    ctx.lineTo(lx + hw, botY);
    ctx.closePath();
    const lg = ctx.createLinearGradient(lx, topY, lx, botY);
    lg.addColorStop(0, isOuter ? 'rgba(135, 178, 240, 0.30)' : 'rgba(180, 198, 232, 0.36)');
    lg.addColorStop(0.45, 'rgba(62, 88, 142, 0.16)');
    lg.addColorStop(1, 'rgba(10, 14, 24, 0.08)');
    ctx.fillStyle = lg;
    ctx.fill();
    ctx.strokeStyle = 'rgba(8, 9, 14, 0.85)';
    ctx.lineWidth = 8;
    ctx.stroke();
    // Slender Gothic vertical mullions & transom bars
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(lx, topY + 12);
    ctx.lineTo(lx, botY);
    ctx.moveTo(lx - hw, 480);
    ctx.lineTo(lx + hw, 480);
    ctx.moveTo(lx - hw, 680);
    ctx.lineTo(lx + hw, 680);
    ctx.stroke();
    // Small lancet arch tracery circle near apex
    ctx.beginPath();
    ctx.arc(lx, topY + 128, hw * 0.36, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  });

  // Lower Gothic blind arcade beneath the Rose Window
  for (let i = -2; i <= 2; i += 1) {
    const ax = cx + i * 118;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(ax - 44, 920);
    ctx.lineTo(ax - 44, 690);
    ctx.quadraticCurveTo(ax - 44, 635, ax, 602);
    ctx.quadraticCurveTo(ax + 44, 635, ax + 44, 690);
    ctx.lineTo(ax + 44, 920);
    ctx.closePath();
    const ag = ctx.createLinearGradient(ax, 602, ax, 920);
    ag.addColorStop(0, 'rgba(255, 214, 134, 0.24)');
    ag.addColorStop(1, 'rgba(12, 10, 12, 0.06)');
    ctx.fillStyle = ag;
    ctx.fill();
    ctx.strokeStyle = 'rgba(10, 10, 16, 0.82)';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(ax, 616);
    ctx.lineTo(ax, 920);
    ctx.stroke();
    ctx.restore();
  }

  // Monumental true-circle Gothic Rose Window / Celestial Oculus at (1024, 340)
  ctx.save();
  // Soft blazing outer atmospheric halation behind window
  const halo = ctx.createRadialGradient(cx, cy, outerR * 0.25, cx, cy, outerR * 2.45);
  halo.addColorStop(0, 'rgba(255, 248, 216, 0.72)');
  halo.addColorStop(0.32, 'rgba(255, 200, 102, 0.36)');
  halo.addColorStop(0.62, `${accentHex}1c`);
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, W, H);

  // Stained-glass circular disc with rich golden-amber gradient
  ctx.beginPath();
  ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
  ctx.save();
  ctx.clip();
  const core = ctx.createRadialGradient(cx, cy, 10, cx, cy, outerR);
  core.addColorStop(0, '#fffef6');
  core.addColorStop(0.30, '#fff0bd');
  core.addColorStop(0.62, '#e39e3c');
  core.addColorStop(0.88, '#9b521f');
  core.addColorStop(1, '#4c2210');
  ctx.fillStyle = core;
  ctx.fillRect(cx - outerR, cy - outerR, outerR * 2, outerR * 2);

  // Subtle alternating stained-glass wedge tinting (warm amber vs pale gold vs stat hint)
  const spokes = 16;
  for (let i = 0; i < spokes; i += 1) {
    const a0 = (Math.PI * 2 * i) / spokes;
    const a1 = (Math.PI * 2 * (i + 1)) / spokes;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, outerR, a0, a1);
    ctx.closePath();
    if (i % 4 === 0) ctx.fillStyle = `${accentHex}28`;
    else if (i % 2 === 0) ctx.fillStyle = 'rgba(255, 240, 195, 0.14)';
    else ctx.fillStyle = 'rgba(130, 62, 18, 0.16)';
    ctx.fill();
  }
  ctx.restore();

  // Slender sculpted stone tracery rings (translucent dark bronze-charcoal, NOT harsh flat black)
  ctx.strokeStyle = 'rgba(16, 12, 14, 0.88)';
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 5.5;
  ctx.beginPath();
  ctx.arc(cx, cy, outerR * 0.78, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.arc(cx, cy, outerR * 0.50, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.arc(cx, cy, outerR * 0.24, 0, Math.PI * 2);
  ctx.stroke();

  // 16 slender radial Gothic mullions + pointed lancet-petal arches + inner trefoil dots
  for (let i = 0; i < spokes; i += 1) {
    const a0 = (Math.PI * 2 * i) / spokes;
    const a1 = (Math.PI * 2 * (i + 1)) / spokes;
    const mid = (a0 + a1) * 0.5;
    const xIn = cx + Math.cos(a0) * outerR * 0.24;
    const yIn = cy + Math.sin(a0) * outerR * 0.24;
    const xOut = cx + Math.cos(a0) * outerR;
    const yOut = cy + Math.sin(a0) * outerR;
    ctx.lineWidth = 3.8;
    ctx.beginPath();
    ctx.moveTo(xIn, yIn);
    ctx.lineTo(xOut, yOut);
    ctx.stroke();

    // Pointed Gothic lancet-petal arch spanning between spoke a0 and spoke a1 in outer tier
    const p0x = cx + Math.cos(a0) * outerR * 0.78;
    const p0y = cy + Math.sin(a0) * outerR * 0.78;
    const p1x = cx + Math.cos(a1) * outerR * 0.78;
    const p1y = cy + Math.sin(a1) * outerR * 0.78;
    const apexX = cx + Math.cos(mid) * outerR * 0.96;
    const apexY = cy + Math.sin(mid) * outerR * 0.96;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(p0x, p0y);
    ctx.quadraticCurveTo(cx + Math.cos(a0 + 0.04) * outerR * 0.93, cy + Math.sin(a0 + 0.04) * outerR * 0.93, apexX, apexY);
    ctx.quadraticCurveTo(cx + Math.cos(a1 - 0.04) * outerR * 0.93, cy + Math.sin(a1 - 0.04) * outerR * 0.93, p1x, p1y);
    ctx.stroke();

    // Pointed inner petal arch spanning middle tier (0.50 -> 0.75)
    const m0x = cx + Math.cos(a0) * outerR * 0.50;
    const m0y = cy + Math.sin(a0) * outerR * 0.50;
    const m1x = cx + Math.cos(a1) * outerR * 0.50;
    const m1y = cy + Math.sin(a1) * outerR * 0.50;
    const mApexX = cx + Math.cos(mid) * outerR * 0.73;
    const mApexY = cy + Math.sin(mid) * outerR * 0.73;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(m0x, m0y);
    ctx.quadraticCurveTo(cx + Math.cos(a0 + 0.05) * outerR * 0.68, cy + Math.sin(a0 + 0.05) * outerR * 0.68, mApexX, mApexY);
    ctx.quadraticCurveTo(cx + Math.cos(a1 - 0.05) * outerR * 0.68, cy + Math.sin(a1 - 0.05) * outerR * 0.68, m1x, m1y);
    ctx.stroke();

    // Delicate inner ring quatrefoil tracery accent
    const tx = cx + Math.cos(mid) * outerR * 0.37;
    const ty = cy + Math.sin(mid) * outerR * 0.37;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.arc(tx, ty, 6.5, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Soft sunlit atmospheric bloom bleeding gently OVER the tracery (Arcane backlit mist look!)
  const mist = ctx.createRadialGradient(cx, cy, 12, cx, cy, outerR * 1.15);
  mist.addColorStop(0, 'rgba(255, 253, 240, 0.56)');
  mist.addColorStop(0.38, 'rgba(255, 224, 152, 0.24)');
  mist.addColorStop(0.75, 'rgba(255, 188, 92, 0.09)');
  mist.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = mist;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  return c;
}
