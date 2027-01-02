// Self-contained zero-dependency WebGL 3D Cinematic Dice Engine for Strong Impact Mode.
// Pure math/geometry exports are Node-safe (no DOM access at module top-level).

import {
  playCinemaIntroWhoosh,
  playCinemaDieBounce,
  playCinemaSlowMoSwell,
  playDieStop,
  playOutcomeSound,
} from './soundFx.js?v=vtt11';

// ============================================================================
// PURE 3D MATH & QUATERNION HELPERS (EXPORTED FOR UNIT VERIFICATION)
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

export function quatNormalize(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  return l > 1e-8 ? [q[0] / l, q[1] / l, q[2] / l, q[3] / l] : [0, 0, 0, 1];
}

export function quatMul(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export function quatFromAxisAngle(axis, rad) {
  const n = vNorm(axis);
  const half = rad * 0.5;
  const s = Math.sin(half);
  return quatNormalize([n[0] * s, n[1] * s, n[2] * s, Math.cos(half)]);
}

export function quatSlerp(a, b, t) {
  let ax = a[0], ay = a[1], az = a[2], aw = a[3];
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let cosHalf = ax * bx + ay * by + az * bz + aw * bw;
  if (cosHalf < 0) {
    cosHalf = -cosHalf;
    bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  if (cosHalf >= 0.9995) {
    return quatNormalize([
      ax + (bx - ax) * t,
      ay + (by - ay) * t,
      az + (bz - az) * t,
      aw + (bw - aw) * t,
    ]);
  }
  const half = Math.acos(clamp(cosHalf, -1, 1));
  const sinHalf = Math.sin(half);
  const wa = Math.sin((1 - t) * half) / sinHalf;
  const wb = Math.sin(t * half) / sinHalf;
  return quatNormalize([
    ax * wa + bx * wb,
    ay * wa + by * wb,
    az * wa + bz * wb,
    aw * wa + bw * wb,
  ]);
}

// Convert 3x3 orthogonal rotation matrix (passed as 3 rows: r0, r1, r2) to unit quaternion
function quatFromMat3Rows(r0, r1, r2) {
  const m00 = r0[0], m01 = r0[1], m02 = r0[2];
  const m10 = r1[0], m11 = r1[1], m12 = r1[2];
  const m20 = r2[0], m21 = r2[1], m22 = r2[2];
  const tr = m00 + m11 + m22;
  let x, y, z, w;
  if (tr > 0) {
    const S = Math.sqrt(tr + 1.0) * 2;
    w = 0.25 * S;
    x = (m21 - m12) / S;
    y = (m02 - m20) / S;
    z = (m10 - m01) / S;
  } else if (m00 > m11 && m00 > m22) {
    const S = Math.sqrt(1.0 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / S;
    x = 0.25 * S;
    y = (m01 + m10) / S;
    z = (m02 + m20) / S;
  } else if (m11 > m22) {
    const S = Math.sqrt(1.0 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / S;
    x = (m01 + m10) / S;
    y = 0.25 * S;
    z = (m12 + m21) / S;
  } else {
    const S = Math.sqrt(1.0 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / S;
    x = (m02 + m20) / S;
    y = (m12 + m21) / S;
    z = 0.25 * S;
  }
  return quatNormalize([x, y, z, w]);
}

export function rotateVecByQuat(v, q) {
  const qv = [q[0], q[1], q[2]];
  const qw = q[3];
  const t = vScale(vCross(qv, v), 2);
  return vAdd(v, vAdd(vScale(t, qw), vCross(qv, t)));
}

/**
 * Exact unit quaternion rotating face.normal -> [0, 1, 0] (world up)
 * and face.up -> [0, 0, -1] (upright toward camera), plus optional Y yaw.
 */
export function faceTargetQuaternion(face, yawRad = 0) {
  const n = vNorm(face.normal);
  const rawU = vSub(face.up, vScale(n, vDot(face.up, n)));
  const u = vNorm(rawU);
  const r = vNorm(vCross(u, n));
  const qBase = quatFromMat3Rows(r, n, vScale(u, -1));
  if (!yawRad) return qBase;
  return quatNormalize(quatMul(quatFromAxisAngle([0, 1, 0], yawRad), qBase));
}

function mat4Perspective(fovRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovRad * 0.5);
  const nf = 1.0 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function mat4LookAt(eye, target, up) {
  const z = vNorm(vSub(eye, target));
  const x = vNorm(vCross(up, z));
  const y = vCross(z, x);
  return new Float32Array([
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -vDot(x, eye), -vDot(y, eye), -vDot(z, eye), 1,
  ]);
}

function mat4Mul(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

function mat4FromPosQuatScale(pos, q, scale = 1) {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  return new Float32Array([
    (1 - (yy + zz)) * scale, (xy + wz) * scale, (xz - wy) * scale, 0,
    (xy - wz) * scale, (1 - (xx + zz)) * scale, (yz + wx) * scale, 0,
    (xz + wy) * scale, (yz - wx) * scale, (1 - (xx + yy)) * scale, 0,
    pos[0], pos[1], pos[2], 1,
  ]);
}

// ============================================================================
// REALISTIC 3D DIE MESHES (d4, d6 beveled, d8, d10 planar kite, d12, d20)
// ============================================================================
function normalizeSideKey(sides) {
  const n = Number(sides);
  if ([4, 6, 8, 10, 12, 20].includes(n)) return n;
  return 6;
}

function icosahedronData(radius = 1.28) {
  const phi = (1 + Math.sqrt(5)) * 0.5;
  const rawV = [
    [-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0],
    [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi],
    [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1],
  ];
  const verts = rawV.map((v) => vScale(vNorm(v), radius));
  const rawTris = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  const tris = rawTris.map(([i0, i1, i2]) => {
    const v0 = verts[i0], v1 = verts[i1], v2 = verts[i2];
    const cen = vScale(vAdd(vAdd(v0, v1), v2), 1 / 3);
    const fn = vNorm(vCross(vSub(v1, v0), vSub(v2, v0)));
    if (vDot(fn, cen) < 0) return [i0, i2, i1];
    return [i0, i1, i2];
  });
  return { verts, tris };
}

function buildD6Beveled() {
  const H = 1.0;
  const bevelR = 0.22;
  const inner = H - bevelR;
  const segs = 10;
  const atlasCols = 3;
  const atlasRows = 2;

  const faceDefs = [
    { value: 1, normal: [0, 1, 0], up: [0, 0, -1], col: 0, row: 0 },
    { value: 6, normal: [0, -1, 0], up: [0, 0, 1], col: 2, row: 1 },
    { value: 2, normal: [0, 0, 1], up: [0, 1, 0], col: 1, row: 0 },
    { value: 5, normal: [0, 0, -1], up: [0, 1, 0], col: 1, row: 1 },
    { value: 3, normal: [1, 0, 0], up: [0, 1, 0], col: 2, row: 0 },
    { value: 4, normal: [-1, 0, 0], up: [0, 1, 0], col: 0, row: 1 },
  ];

  const posArr = [];
  const normArr = [];
  const uvArr = [];
  const idxArr = [];
  const faces = [];

  for (const fd of faceDefs) {
    const n = vNorm(fd.normal);
    const u = vNorm(fd.up);
    const r = vNorm(vCross(u, n));
    const baseIdx = posArr.length / 3;

    for (let iy = 0; iy <= segs; iy += 1) {
      const ty = iy / segs; // 0 (bottom) .. 1 (top)
      const ly = ty * 2 - 1;
      for (let ix = 0; ix <= segs; ix += 1) {
        const tx = ix / segs; // 0 (left) .. 1 (right)
        const lx = tx * 2 - 1;
        const pCube = vAdd(vAdd(vScale(n, H), vScale(r, lx * H)), vScale(u, ly * H));
        const clamped = [
          clamp(pCube[0], -inner, inner),
          clamp(pCube[1], -inner, inner),
          clamp(pCube[2], -inner, inner),
        ];
        const diff = vSub(pCube, clamped);
        const dl = vLen(diff);
        const pOut = dl > 1e-6 ? vAdd(clamped, vScale(diff, bevelR / dl)) : pCube;
        const nOut = dl > 1e-6 ? vScale(diff, 1 / dl) : n;

        posArr.push(pOut[0], pOut[1], pOut[2]);
        normArr.push(nOut[0], nOut[1], nOut[2]);

        const cellU = clamp(tx, 0.015, 0.985);
        const cellV = clamp(1 - ty, 0.015, 0.985);
        uvArr.push((fd.col + cellU) / atlasCols, (fd.row + cellV) / atlasRows);
      }
    }

    for (let iy = 0; iy < segs; iy += 1) {
      for (let ix = 0; ix < segs; ix += 1) {
        const a = baseIdx + iy * (segs + 1) + ix;
        const b = a + 1;
        const c = a + (segs + 1);
        const d = c + 1;
        idxArr.push(a, b, d, a, d, c);
      }
    }

    faces.push({
      value: fd.value,
      normal: n,
      up: u,
      atlasCol: fd.col,
      atlasRow: fd.row,
    });
  }

  return {
    sides: 6,
    positions: new Float32Array(posArr),
    normals: new Float32Array(normArr),
    uvs: new Float32Array(uvArr),
    indices: new Uint16Array(idxArr),
    faces,
    atlasCols,
    atlasRows,
    restY: 1.0,
  };
}

function buildPolygonFaceMesh(sides, polyFaces, atlasCols, atlasRows) {
  const posArr = [];
  const normArr = [];
  const uvArr = [];
  const idxArr = [];
  const faces = [];
  let maxRestY = 0;

  for (let fi = 0; fi < polyFaces.length; fi += 1) {
    const pf = polyFaces[fi];
    const col = fi % atlasCols;
    const row = Math.floor(fi / atlasCols);
    const verts = pf.verts;
    const center = vScale(verts.reduce((acc, v) => vAdd(acc, v), [0, 0, 0]), 1 / verts.length);
    const n = vNorm(vCross(vSub(verts[1], verts[0]), vSub(verts[2], verts[0])));
    const oriented = vDot(n, center) < 0 ? [verts[0], ...verts.slice(1).reverse()] : verts;
    const normal = vNorm(vCross(vSub(oriented[1], oriented[0]), vSub(oriented[2], oriented[0])));

    // Choose upright vector in face plane (align toward vertex 0 for crisp triangles/pentagons/kites)
    let rawUp = vSub(oriented[0], center);
    rawUp = vSub(rawUp, vScale(normal, vDot(rawUp, normal)));
    const up = vNorm(rawUp);
    const right = vNorm(vCross(up, normal));

    const maxExtent = Math.max(
      1e-4,
      ...oriented.map((v) => {
        const d = vSub(v, center);
        return Math.max(Math.abs(vDot(d, right)), Math.abs(vDot(d, up)));
      })
    );
    const uvScale = 0.42 / maxExtent;

    const baseIdx = posArr.length / 3;
    for (const v of oriented) {
      posArr.push(v[0], v[1], v[2]);
      normArr.push(normal[0], normal[1], normal[2]);
      const d = vSub(v, center);
      const cu = 0.5 + vDot(d, right) * uvScale;
      const cv = 0.5 - vDot(d, up) * uvScale;
      uvArr.push((col + cu) / atlasCols, (row + cv) / atlasRows);
    }

    for (let k = 1; k < oriented.length - 1; k += 1) {
      idxArr.push(baseIdx, baseIdx + k, baseIdx + k + 1);
    }

    const faceDist = vDot(oriented[0], normal);
    if (faceDist > maxRestY) maxRestY = faceDist;

    faces.push({
      value: fi + 1,
      normal,
      up,
      atlasCol: col,
      atlasRow: row,
      localPoly: oriented.map((v) => {
        const d = vSub(v, center);
        return [0.5 + vDot(d, right) * uvScale, 0.5 - vDot(d, up) * uvScale];
      }),
    });
  }

  return {
    sides,
    positions: new Float32Array(posArr),
    normals: new Float32Array(normArr),
    uvs: new Float32Array(uvArr),
    indices: new Uint16Array(idxArr),
    faces,
    atlasCols,
    atlasRows,
    restY: maxRestY,
  };
}

export function buildDieMesh(sides = 6) {
  const s = normalizeSideKey(sides);
  if (s === 6) return buildD6Beveled();

  if (s === 20) {
    const { verts, tris } = icosahedronData(1.28);
    return buildPolygonFaceMesh(20, tris.map(([a, b, c]) => ({ verts: [verts[a], verts[b], verts[c]] })), 5, 4);
  }

  if (s === 8) {
    const r = 1.38;
    const v = [
      [0, r, 0], [0, -r, 0],
      [r, 0, 0], [-r, 0, 0],
      [0, 0, r], [0, 0, -r],
    ];
    const tris = [
      [0, 4, 2], [0, 2, 5], [0, 5, 3], [0, 3, 4],
      [1, 2, 4], [1, 5, 2], [1, 3, 5], [1, 4, 3],
    ];
    return buildPolygonFaceMesh(8, tris.map(([a, b, c]) => ({ verts: [v[a], v[b], v[c]] })), 4, 2);
  }

  if (s === 4) {
    const r = 1.45;
    const v = [
      [1, 1, 1], [-1, -1, 1], [-1, 1, -1], [1, -1, -1],
    ].map((p) => vScale(vNorm(p), r));
    const tris = [
      [0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2],
    ];
    return buildPolygonFaceMesh(4, tris.map(([a, b, c]) => ({ verts: [v[a], v[b], v[c]] })), 2, 2);
  }

  if (s === 12) {
    const { verts: icoV, tris: icoF } = icosahedronData(1.0);
    const dualVerts = icoF.map(([a, b, c]) => vScale(vNorm(vAdd(vAdd(icoV[a], icoV[b]), icoV[c])), 1.32));
    const polyFaces = [];
    for (let vi = 0; vi < icoV.length; vi += 1) {
      const n = vNorm(icoV[vi]);
      const adj = [];
      for (let fi = 0; fi < icoF.length; fi += 1) {
        if (icoF[fi].includes(vi)) adj.push(dualVerts[fi]);
      }
      const ref = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const t1 = vNorm(vCross(ref, n));
      const t2 = vNorm(vCross(n, t1));
      adj.sort((pa, pb) => Math.atan2(vDot(pa, t2), vDot(pa, t1)) - Math.atan2(vDot(pb, t2), vDot(pb, t1)));
      polyFaces.push({ verts: adj });
    }
    return buildPolygonFaceMesh(12, polyFaces, 4, 3);
  }

  // d10: exact planar pentagonal trapezohedron
  const r = 1.25;
  const a = 0.14;
  const c = Math.cos(Math.PI / 5);
  const h = a * ((1 + c) / (1 - c));
  const N = [0, h, 0];
  const S = [0, -h, 0];
  const U = Array.from({ length: 5 }, (_, k) => {
    const ang = (Math.PI * 2 * k) / 5;
    return [r * Math.cos(ang), a, r * Math.sin(ang)];
  });
  const L = Array.from({ length: 5 }, (_, k) => {
    const ang = (Math.PI * 2 * k) / 5 + Math.PI / 5;
    return [r * Math.cos(ang), -a, r * Math.sin(ang)];
  });
  const kiteFaces = [];
  for (let k = 0; k < 5; k += 1) {
    const kn = (k + 1) % 5;
    kiteFaces.push({ verts: [N, U[k], L[k], U[kn]] });
  }
  for (let k = 0; k < 5; k += 1) {
    const kn = (k + 1) % 5;
    kiteFaces.push({ verts: [S, L[kn], U[kn], L[k]] });
  }
  return buildPolygonFaceMesh(10, kiteFaces, 5, 2);
}

// ============================================================================
// HIGH-RES PROCEDURAL MARBLED RESIN / STONE FACE TEXTURE ATLAS
// ============================================================================
const THEME_BODY_PALETTES = {
  STR: { base: '#2b1210', mid: '#5f1d14', vein: '#ea580c', ink: '#fde68a', edge: '#fb923c' },
  DEX: { base: '#0a2420', mid: '#134e4a', vein: '#10b981', ink: '#ecfdf5', edge: '#34d399' },
  CON: { base: '#2c2010', mid: '#5a3d14', vein: '#d97706', ink: '#fffbeb', edge: '#f59e0b' },
  INT: { base: '#0f1c3a', mid: '#1e3a8a', vein: '#38bdf8', ink: '#f0f9ff', edge: '#7dd3fc' },
  WIS: { base: '#221036', mid: '#4c1d95', vein: '#c084fc', ink: '#faf5ff', edge: '#d8b4fe' },
  CHA: { base: '#341024', mid: '#831843', vein: '#f472b6', ink: '#fef08a', edge: '#f9a8d4' },
  MONSTER: { base: '#1e0608', mid: '#5a0c16', vein: '#dc2626', ink: '#fecaca', edge: '#ef4444' },
  DEFAULT: { base: '#1b1f27', mid: '#323947', vein: '#c79736', ink: '#fef3c7', edge: '#f6cf6b' },
};

const PIP_LAYOUTS = {
  1: [[0.5, 0.5]],
  2: [[0.28, 0.28], [0.72, 0.72]],
  3: [[0.28, 0.28], [0.5, 0.5], [0.72, 0.72]],
  4: [[0.28, 0.28], [0.72, 0.28], [0.28, 0.72], [0.72, 0.72]],
  5: [[0.28, 0.28], [0.72, 0.28], [0.5, 0.5], [0.28, 0.72], [0.72, 0.72]],
  6: [[0.28, 0.24], [0.72, 0.24], [0.28, 0.5], [0.72, 0.5], [0.28, 0.76], [0.72, 0.76]],
};

function createDieAtlasCanvas(mesh, theme, customOverrideValue = null) {
  const cols = mesh.atlasCols;
  const rows = mesh.atlasRows;
  const cellW = mesh.sides === 6 ? 512 : (mesh.sides === 20 ? 320 : 256);
  const cellH = mesh.sides === 6 ? 512 : (mesh.sides === 20 ? 320 : 256);
  const canvas = document.createElement('canvas');
  canvas.width = cols * cellW;
  canvas.height = rows * cellH;
  const ctx = canvas.getContext('2d');
  const pal = THEME_BODY_PALETTES[theme?.key] || THEME_BODY_PALETTES.DEFAULT;

  for (const face of mesh.faces) {
    const x0 = face.atlasCol * cellW;
    const y0 = face.atlasRow * cellH;
    ctx.save();
    ctx.translate(x0, y0);
    ctx.beginPath();
    ctx.rect(0, 0, cellW, cellH);
    ctx.clip();

    // Artisan marbled resin / stone base
    const grad = ctx.createRadialGradient(cellW * 0.36, cellH * 0.32, cellW * 0.06, cellW * 0.5, cellH * 0.5, cellW * 0.78);
    grad.addColorStop(0, pal.mid);
    grad.addColorStop(0.68, pal.base);
    grad.addColorStop(1, '#090b10');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, cellW, cellH);

    // Subtle marbled veining
    ctx.globalAlpha = 0.22;
    for (let i = 0; i < 6; i += 1) {
      ctx.strokeStyle = i % 2 === 0 ? pal.vein : pal.edge;
      ctx.lineWidth = cellW * (0.012 + (i % 3) * 0.008);
      ctx.beginPath();
      const seed = (face.value * 37 + i * 53) % 100;
      ctx.moveTo(0, (seed / 100) * cellH);
      ctx.bezierCurveTo(
        cellW * 0.35, ((seed + 41) % 100) / 100 * cellH,
        cellW * 0.65, ((seed + 19) % 100) / 100 * cellH,
        cellW, ((seed + 67) % 100) / 100 * cellH
      );
      ctx.stroke();
    }

    // Metallic micro-flecks
    ctx.globalAlpha = 0.32;
    for (let i = 0; i < 28; i += 1) {
      const fx = ((face.value * 71 + i * 97) % 100) / 100 * cellW;
      const fy = ((face.value * 43 + i * 131) % 100) / 100 * cellH;
      const fr = 1 + (i % 3) * 0.9;
      ctx.fillStyle = i % 3 === 0 ? '#ffffff' : pal.edge;
      ctx.beginPath();
      ctx.arc(fx, fy, fr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    if (mesh.sides === 6 && customOverrideValue === null) {
      // Engraved inner frame border on d6 face
      ctx.strokeStyle = pal.edge;
      ctx.globalAlpha = 0.26;
      ctx.lineWidth = cellW * 0.02;
      ctx.strokeRect(cellW * 0.08, cellH * 0.08, cellW * 0.84, cellH * 0.84);
      ctx.globalAlpha = 1;

      // Recessed metallic pips
      const pips = PIP_LAYOUTS[face.value] || PIP_LAYOUTS[1];
      const pipR = face.value === 1 ? cellW * 0.13 : cellW * 0.095;
      if (face.value === 1) {
        ctx.strokeStyle = pal.edge;
        ctx.lineWidth = cellW * 0.016;
        ctx.globalAlpha = 0.72;
        ctx.beginPath();
        ctx.arc(cellW * 0.5, cellH * 0.5, pipR * 1.48, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      for (const [pxN, pyN] of pips) {
        const px = pxN * cellW;
        const py = pyN * cellH;
        // Carved shadow rim
        ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
        ctx.beginPath();
        ctx.arc(px - pipR * 0.08, py - pipR * 0.08, pipR * 1.07, 0, Math.PI * 2);
        ctx.fill();
        // Catchlight bottom-right
        ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
        ctx.beginPath();
        ctx.arc(px + pipR * 0.08, py + pipR * 0.08, pipR * 1.04, 0, Math.PI * 2);
        ctx.fill();
        // Lustrous metallic enamel fill
        const pg = ctx.createRadialGradient(px - pipR * 0.25, py - pipR * 0.28, pipR * 0.1, px, py, pipR);
        pg.addColorStop(0, '#ffffff');
        pg.addColorStop(0.28, pal.ink);
        pg.addColorStop(1, pal.edge);
        ctx.fillStyle = pg;
        ctx.beginPath();
        ctx.arc(px, py, pipR * 0.94, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // Polyhedral metallic edge trim along face polygon
      if (Array.isArray(face.localPoly) && face.localPoly.length >= 3) {
        ctx.strokeStyle = pal.edge;
        ctx.globalAlpha = 0.65;
        ctx.lineWidth = cellW * 0.025;
        ctx.beginPath();
        face.localPoly.forEach(([pu, pv], idx) => {
          const px = pu * cellW;
          const py = pv * cellH;
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      const txt = customOverrideValue !== null ? String(customOverrideValue) : String(face.value);
      const fontSize = Math.round(cellW * (txt.length >= 3 ? 0.26 : (mesh.sides === 20 ? 0.34 : 0.42)));
      ctx.font = `900 ${fontSize}px Georgia, "Times New Roman", "Noto Serif KR", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
      ctx.fillText(txt, cellW * 0.5 + 3, cellH * 0.51 + 4);
      ctx.fillStyle = pal.ink;
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = 2;
      ctx.fillText(txt, cellW * 0.5, cellH * 0.51);
      ctx.strokeText(txt, cellW * 0.5, cellH * 0.51);

      // Underline indicator for 6 and 9
      if (txt === '6' || txt === '9') {
        const uw = fontSize * 0.52;
        ctx.fillStyle = pal.ink;
        ctx.fillRect(cellW * 0.5 - uw * 0.5, cellH * 0.51 + fontSize * 0.42, uw, Math.max(4, cellW * 0.022));
      }
    }

    ctx.restore();
  }

  return canvas;
}

// ============================================================================
// SINGLETON WEBGL RENDERER (PBR-STYLE DIE SHADER + DYNAMIC CONTACT SHADOWS)
// ============================================================================
let sharedGL = null;

const DIE_VS = `
  attribute vec3 aPos;
  attribute vec3 aNorm;
  attribute vec2 aUv;
  uniform mat4 uModel;
  uniform mat4 uVP;
  varying vec3 vWorldPos;
  varying vec3 vWorldNorm;
  varying vec2 vUv;
  void main() {
    vec4 wp = uModel * vec4(aPos, 1.0);
    vWorldPos = wp.xyz;
    vWorldNorm = normalize(mat3(uModel) * aNorm);
    vUv = aUv;
    gl_Position = uVP * wp;
  }
`;

const DIE_FS = `
  precision mediump float;
  uniform sampler2D uTex;
  uniform vec3 uCamPos;
  uniform vec3 uRimColor;
  uniform float uDim;
  uniform float uFlash;
  varying vec3 vWorldPos;
  varying vec3 vWorldNorm;
  varying vec2 vUv;
  void main() {
    vec3 N = normalize(vWorldNorm);
    vec3 V = normalize(uCamPos - vWorldPos);
    vec3 texCol = texture2D(uTex, vUv).rgb;

    vec3 keyDir = normalize(vec3(0.35, 0.90, 0.55));
    vec3 rimDir = normalize(vec3(-0.75, 0.45, -0.60));
    float diffKey = max(dot(N, keyDir), 0.0);
    float diffRim = max(dot(N, rimDir), 0.0);
    float bounce = max(-N.y, 0.0) * 0.25;

    vec3 H = normalize(keyDir + V);
    float spec = pow(max(dot(N, H), 0.0), 48.0) * 0.72;
    vec3 H2 = normalize(rimDir + V);
    float specRim = pow(max(dot(N, H2), 0.0), 28.0) * 0.35;
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);

    vec3 ambient = texCol * 0.34;
    vec3 lit = ambient
      + texCol * (diffKey * 0.88 + bounce)
      + uRimColor * (diffRim * 0.48 + fresnel * 0.52 + specRim)
      + vec3(1.0, 0.97, 0.90) * spec;

    lit += (uRimColor * 0.55 + vec3(0.45)) * uFlash;
    lit *= uDim;
    gl_FragColor = vec4(lit, 1.0);
  }
`;

const FLOOR_VS = `
  attribute vec3 aPos;
  uniform mat4 uVP;
  varying vec3 vWorldPos;
  void main() {
    vWorldPos = aPos;
    gl_Position = uVP * vec4(aPos, 1.0);
  }
`;

const FLOOR_FS = `
  precision mediump float;
  uniform vec3 uAccent;
  uniform int uCount;
  uniform vec4 uShadow0;
  uniform vec4 uShadow1;
  uniform vec4 uShadow2;
  uniform vec4 uShadow3;
  uniform vec3 uRingPos;
  uniform float uRingTime;
  varying vec3 vWorldPos;

  float dieShadow(vec4 s, vec2 xz) {
    float h = max(0.0, s.z);
    float rad = s.w * (1.05 + h * 0.42);
    float d = length(xz - s.xy);
    float soft = 0.55 + h * 0.55;
    float strength = clamp(0.72 - h * 0.12, 0.18, 0.72);
    return (1.0 - smoothstep(rad * 0.35, rad + soft, d)) * strength;
  }

  void main() {
    vec2 xz = vWorldPos.xz;
    float distCenter = length(xz);
    float spot = 1.0 - smoothstep(1.2, 8.8, distCenter);
    vec3 baseCol = mix(vec3(0.02, 0.03, 0.05), vec3(0.09, 0.11, 0.16) + uAccent * 0.06, spot);

    float sh = 0.0;
    if (uCount > 0) sh = max(sh, dieShadow(uShadow0, xz));
    if (uCount > 1) sh = max(sh, dieShadow(uShadow1, xz));
    if (uCount > 2) sh = max(sh, dieShadow(uShadow2, xz));
    if (uCount > 3) sh = max(sh, dieShadow(uShadow3, xz));

    vec3 col = baseCol * (1.0 - sh * 0.82);

    float ringAlpha = 0.0;
    if (uRingTime > 0.0 && uRingTime < 1.0) {
      float rr = 0.65 + uRingTime * 3.1;
      float rd = abs(length(xz - uRingPos.xz) - rr);
      ringAlpha = (1.0 - smoothstep(0.0, 0.24, rd)) * (1.0 - uRingTime) * 0.92;
      col += uAccent * ringAlpha * 1.4;
    }

    float alpha = clamp(spot * 0.62 + sh * 0.75 + ringAlpha * 0.85, 0.0, 0.94);
    gl_FragColor = vec4(col, alpha);
  }
`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function createProgram(gl, vsSrc, fsSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

function initSharedGL() {
  if (sharedGL) return sharedGL;
  if (typeof document === 'undefined') return null;

  const canvas = document.createElement('canvas');
  canvas.className = 'cinema-3d-canvas';
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: false });
  if (!gl) return null;

  const dieProgram = createProgram(gl, DIE_VS, DIE_FS);
  const floorProgram = createProgram(gl, FLOOR_VS, FLOOR_FS);
  if (!dieProgram || !floorProgram) return null;

  const floorVerts = new Float32Array([
    -14, 0, -14,  14, 0, -14,  14, 0, 14,
    -14, 0, -14,  14, 0, 14,  -14, 0, 14,
  ]);
  const floorBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, floorBuf);
  gl.bufferData(gl.ARRAY_BUFFER, floorVerts, gl.STATIC_DRAW);

  sharedGL = {
    canvas,
    gl,
    dieProgram,
    floorProgram,
    floorBuf,
    meshCache: new Map(),
    dieLocs: {
      aPos: gl.getAttribLocation(dieProgram, 'aPos'),
      aNorm: gl.getAttribLocation(dieProgram, 'aNorm'),
      aUv: gl.getAttribLocation(dieProgram, 'aUv'),
      uModel: gl.getUniformLocation(dieProgram, 'uModel'),
      uVP: gl.getUniformLocation(dieProgram, 'uVP'),
      uTex: gl.getUniformLocation(dieProgram, 'uTex'),
      uCamPos: gl.getUniformLocation(dieProgram, 'uCamPos'),
      uRimColor: gl.getUniformLocation(dieProgram, 'uRimColor'),
      uDim: gl.getUniformLocation(dieProgram, 'uDim'),
      uFlash: gl.getUniformLocation(dieProgram, 'uFlash'),
    },
    floorLocs: {
      aPos: gl.getAttribLocation(floorProgram, 'aPos'),
      uVP: gl.getUniformLocation(floorProgram, 'uVP'),
      uAccent: gl.getUniformLocation(floorProgram, 'uAccent'),
      uCount: gl.getUniformLocation(floorProgram, 'uCount'),
      uShadow0: gl.getUniformLocation(floorProgram, 'uShadow0'),
      uShadow1: gl.getUniformLocation(floorProgram, 'uShadow1'),
      uShadow2: gl.getUniformLocation(floorProgram, 'uShadow2'),
      uShadow3: gl.getUniformLocation(floorProgram, 'uShadow3'),
      uRingPos: gl.getUniformLocation(floorProgram, 'uRingPos'),
      uRingTime: gl.getUniformLocation(floorProgram, 'uRingTime'),
    },
  };
  return sharedGL;
}

function getOrBuildGLMesh(ctx, sides) {
  const s = normalizeSideKey(sides);
  if (ctx.meshCache.has(s)) return ctx.meshCache.get(s);
  const { gl } = ctx;
  const cpu = buildDieMesh(s);
  const posBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.bufferData(gl.ARRAY_BUFFER, cpu.positions, gl.STATIC_DRAW);
  const normBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
  gl.bufferData(gl.ARRAY_BUFFER, cpu.normals, gl.STATIC_DRAW);
  const uvBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
  gl.bufferData(gl.ARRAY_BUFFER, cpu.uvs, gl.STATIC_DRAW);
  const idxBuf = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, cpu.indices, gl.STATIC_DRAW);
  const entry = { cpu, posBuf, normBuf, uvBuf, idxBuf, count: cpu.indices.length };
  ctx.meshCache.set(s, entry);
  return entry;
}

function uploadAtlasTexture(gl, canvasEl) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvasEl);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);
  return tex;
}

function hexToRgbNorm(hex) {
  const h = String(hex || '#f6cf6b').replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0').slice(0, 6);
  const n = parseInt(full, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function easeOutCubic(x) { return 1 - Math.pow(1 - clamp(x, 0, 1), 3); }
function easeInOutCubic(x) {
  const t = clamp(x, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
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
// MOVIE-CUTSCENE 3D DICE ORCHESTRATOR
// ============================================================================
export function playCinematicDice3D(opts = {}) {
  const ctx = initSharedGL();
  if (!ctx) return null; // Caller falls back to 2D impact overlay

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
    badgeText = 'CHECK',
    onFireToken,
    onDone,
  } = opts;

  const p = msg?.payload || {};
  const actorName = actorInfo.name || msg?.senderName || '모험가';
  const actorImage = actorInfo.imageUrl || '';
  const initials = String(actorName).trim().slice(0, 2).toUpperCase() || '?';
  const effSides = normalizeSideKey(sides);
  const isCustomFace = !([4, 6, 8, 10, 12, 20].includes(Number(sides)));
  const glMesh = getOrBuildGLMesh(ctx, effSides);
  const { gl } = ctx;
  const rimRgb = hexToRgbNorm(theme?.primary || '#f6cf6b');

  // Create overlay DOM with cinema letterbox bars & HUD
  const overlay = document.createElement('div');
  overlay.className = [
    'impact-overlay',
    'is-cinema-3d',
    `tier-${outcomeTier}`,
    theme?.cssClass || 'theme-default',
    isCombat ? 'is-combat' : 'is-noncombat',
    isMonster ? 'is-monster' : '',
  ].filter(Boolean).join(' ');
  overlay.setAttribute('role', 'status');
  overlay.setAttribute('aria-live', 'polite');

  overlay.innerHTML = `
    <div class="cinema-letterbox top"></div>
    <div class="cinema-stage-wrap" id="cinemaStageWrap"></div>
    <div class="cinema-hud-top">
      <span class="impact-actor-badge">${esc(badgeText)}</span>
      <span class="impact-actor-name">${esc(actorName)}</span>
      <span class="impact-move-title">${esc(title)}</span>
      <span class="cinema-die-counter" id="cinemaDieCounter">DIE 1 / ${diceList.length}</span>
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
            <div class="crit-kicker">${esc(theme?.critKicker || 'CRITICAL SUCCESS')}</div>
            <div class="crit-headline">${esc(theme?.critHeadline || '대성공!!')}</div>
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

  // Attach reusable singleton WebGL canvas
  stageWrap.appendChild(ctx.canvas);

  const resizeCanvas = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    ctx.canvas.width = Math.round(w * dpr);
    ctx.canvas.height = Math.round(h * dpr);
    gl.viewport(0, 0, ctx.canvas.width, ctx.canvas.height);
  };
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  // Build per-die textures (shared atlas for standard dice, custom numeral if unusual sides like d100)
  const ownedTextures = [];
  const sharedTex = isCustomFace
    ? null
    : uploadAtlasTexture(gl, createDieAtlasCanvas(glMesh.cpu, theme, null));
  if (sharedTex) ownedTextures.push(sharedTex);

  const N = Math.max(1, diceList.length);
  const perDieMs = N >= 3 ? 1750 : 2250;
  const finaleStartMs = N * perDieMs;
  const spacing = N >= 4 ? 2.15 : 2.45;

  const dieStates = diceList.map((d, idx) => {
    const numVal = Number(d.value);
    const face = (!isCustomFace && Number.isFinite(numVal))
      ? (glMesh.cpu.faces.find((f) => f.value === numVal) || glMesh.cpu.faces[0])
      : glMesh.cpu.faces[0];
    const tex = isCustomFace
      ? uploadAtlasTexture(gl, createDieAtlasCanvas(glMesh.cpu, theme, d.value))
      : sharedTex;
    if (isCustomFace && tex) ownedTextures.push(tex);
    const yaw = (idx % 2 === 0 ? -1 : 1) * (0.06 + (idx * 0.03));
    const qTarget = faceTargetQuaternion(face, yaw);
    const tiltAxis = vNorm([0.55 + (idx % 2) * 0.35, 0.1, 0.8 - (idx % 2) * 0.4]);
    const qEdgeTease = quatNormalize(quatMul(quatFromAxisAngle(tiltAxis, 0.84), qTarget));
    const dockX = (idx - (N - 1) * 0.5) * spacing;
    const dockZ = -0.35;
    return {
      idx,
      value: d.value,
      kept: d.kept !== false,
      tex,
      qTarget,
      qEdgeTease,
      dockX,
      dockZ,
      bounceFired: [false, false, false],
      slowMoFired: false,
      locked: false,
      flash: 0,
      pos: [6.0, 4.0, -2.5],
      quat: qTarget,
    };
  });

  // Ring & finale state
  let ringPos = [0, 0, 0];
  let ringStartMs = -9999;
  let finaleFired = false;
  let finished = false;
  let rafId = null;
  const timers = [];
  const startMs = performance.now();

  playCinemaIntroWhoosh(theme?.key);
  requestAnimationFrame(() => overlay.classList.add('entered'));

  const addTallyChip = (die) => {
    if (!tallyBar) return;
    if (tallyBar.children.length > 0) {
      const op = document.createElement('span');
      op.className = 'cinema-tally-op';
      op.textContent = '+';
      tallyBar.appendChild(op);
    }
    const chip = document.createElement('span');
    chip.className = `cinema-tally-chip${die.kept ? '' : ' dropped'}`;
    chip.textContent = String(die.value);
    tallyBar.appendChild(chip);
  };

  const cleanup = () => {
    if (finished) return;
    finished = true;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    for (const t of timers) clearTimeout(t);
    window.removeEventListener('resize', resizeCanvas);
    if (ctx.canvas.parentElement === stageWrap) {
      stageWrap.removeChild(ctx.canvas);
    }
    for (const t of ownedTextures) {
      try { gl.deleteTexture(t); } catch {}
    }
    overlay.remove();
    onFireToken?.();
    onDone?.();
  };

  overlay.addEventListener('click', cleanup);

  const restY = glMesh.cpu.restY;
  const renderFrame = (nowMs) => {
    if (finished) return;
    const elapsed = nowMs - startMs;

    // Camera targets
    let camEye = [0, 4.2, 6.2];
    let camTarget = [0, restY * 0.8, 0];

    const activeIdx = Math.min(N - 1, Math.floor(elapsed / perDieMs));
    const inFinale = elapsed >= finaleStartMs;

    if (!inFinale && counterEl) {
      counterEl.textContent = `DIE ${activeIdx + 1} / ${N}`;
    } else if (counterEl) {
      counterEl.textContent = `TOTAL`;
    }

    const activeShadows = [];

    for (let i = 0; i < N; i += 1) {
      const d = dieStates[i];
      const dieStart = i * perDieMs;
      const localT = (elapsed - dieStart) / perDieMs;

      if (localT < 0) {
        d.visible = false;
        continue;
      }
      d.visible = true;

      if (localT < 0.50) {
        // Phase 1: Arc throw from right-back with 3 parabolic gravity bounces
        const u = localT / 0.50;
        const x = 5.2 * (1 - easeOutCubic(u));
        const z = -2.2 * (1 - easeOutCubic(u));
        let yOffset = 0;
        if (u < 0.42) {
          const bu = u / 0.42;
          yOffset = 3.2 * (1 - bu * bu);
        } else if (u < 0.72) {
          if (!d.bounceFired[0]) { d.bounceFired[0] = true; playCinemaDieBounce(1.0, theme?.key); }
          const bu = (u - 0.42) / 0.30;
          yOffset = 1.45 * 4 * bu * (1 - bu);
        } else if (u < 0.90) {
          if (!d.bounceFired[1]) { d.bounceFired[1] = true; playCinemaDieBounce(0.60, theme?.key); }
          const bu = (u - 0.72) / 0.18;
          yOffset = 0.62 * 4 * bu * (1 - bu);
        } else {
          if (!d.bounceFired[2]) { d.bounceFired[2] = true; playCinemaDieBounce(0.32, theme?.key); }
          const bu = (u - 0.90) / 0.10;
          yOffset = 0.22 * 4 * bu * (1 - bu);
        }
        d.pos = [x, restY + yOffset, z];
        const spinRemain = Math.pow(1 - u, 1.55);
        const angle = spinRemain * 14.5 + i * 1.4;
        const axis = vNorm([Math.sin(u * 4 + i), 0.75, Math.cos(u * 3 + i)]);
        d.quat = quatNormalize(quatMul(quatFromAxisAngle(axis, angle), d.qEdgeTease));
        d.flash = 0;
      } else if (localT < 0.78) {
        // Phase 2: Bullet-time slow-motion edge tease + close-up camera dolly
        if (!d.slowMoFired) {
          d.slowMoFired = true;
          playCinemaSlowMoSwell(theme?.key);
        }
        const u = (localT - 0.50) / 0.28;
        const wobble = Math.sin(u * Math.PI * 2.5) * 0.08 * (1 - u);
        d.pos = [0, restY + Math.sin(u * Math.PI) * 0.14 * (1 - u), 0];
        d.quat = quatSlerp(d.qEdgeTease, d.qTarget, easeInOutCubic(u));
        if (wobble) {
          d.quat = quatNormalize(quatMul(quatFromAxisAngle([0, 0, 1], wobble), d.quat));
        }
        const dolly = easeOutCubic(u);
        camEye = [0.25 * dolly, 4.0 - 0.85 * dolly, 6.2 - 2.95 * dolly];
        camTarget = [0, restY * 0.88, 0];
        d.flash = 0;
      } else {
        // Phase 3: Lock-in hero hold & dock smoothly onto tabletop showcase slot
        if (!d.locked) {
          d.locked = true;
          ringPos = [0, 0, 0];
          ringStartMs = elapsed;
          addTallyChip(d);
          playDieStop(i, isCombat, theme?.key);
        }
        const lockElapsed = localT - 0.78;
        d.flash = Math.max(0, 1 - lockElapsed / 0.10) * 0.85;
        if (lockElapsed < 0.10) {
          d.pos = [0, restY, 0];
          d.quat = d.qTarget;
          if (i === activeIdx) {
            camEye = [0.25, 3.15, 3.25];
            camTarget = [0, restY * 0.88, 0];
          }
        } else {
          const slideT = easeInOutCubic(clamp((lockElapsed - 0.10) / 0.12, 0, 1));
          d.pos = [d.dockX * slideT, restY, d.dockZ * slideT];
          d.quat = d.qTarget;
          if (i === activeIdx && !inFinale) {
            camEye = [0.25 * (1 - slideT), 3.15 + 0.85 * slideT, 3.25 + 2.95 * slideT];
            camTarget = [0, restY * 0.8, 0];
          }
        }
      }

      activeShadows.push([d.pos[0], d.pos[2], d.pos[1] - restY, effSides === 20 ? 1.15 : 1.05]);
    }

    if (inFinale) {
      const finT = easeOutCubic(clamp((elapsed - finaleStartMs) / 560, 0, 1));
      const wideZ = Math.max(5.4, 3.6 + N * 0.85);
      camEye = [0, 4.0 + 0.8 * finT, 6.2 + (wideZ - 6.2) * finT];
      camTarget = [0, restY * 0.65, -0.25];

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
          timers.push(setTimeout(() => {
            overlay.classList.add('crit-in');
          }, 260));
          timers.push(setTimeout(() => {
            overlay.classList.add('crit-out');
            onFireToken?.();
          }, 1340));
          timers.push(setTimeout(() => {
            overlay.classList.add('leaving');
            timers.push(setTimeout(cleanup, 260));
          }, 1680));
        } else {
          timers.push(setTimeout(() => {
            overlay.classList.add('leaving');
            onFireToken?.();
            timers.push(setTimeout(cleanup, 260));
          }, 1150));
        }
      }
    }

    // Draw WebGL frame
    const aspect = ctx.canvas.width / Math.max(1, ctx.canvas.height);
    const vp = mat4Mul(mat4Perspective((40 * Math.PI) / 180, aspect, 0.1, 60), mat4LookAt(camEye, camTarget, [0, 1, 0]));

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    // 1. Tabletop Floor + Dynamic Contact Shadows + Lock-in Ring
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(ctx.floorProgram);
    gl.bindBuffer(gl.ARRAY_BUFFER, ctx.floorBuf);
    gl.enableVertexAttribArray(ctx.floorLocs.aPos);
    gl.vertexAttribPointer(ctx.floorLocs.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(ctx.floorLocs.uVP, false, vp);
    gl.uniform3f(ctx.floorLocs.uAccent, rimRgb[0], rimRgb[1], rimRgb[2]);
    gl.uniform1i(ctx.floorLocs.uCount, Math.min(4, activeShadows.length));
    for (let sIdx = 0; sIdx < 4; sIdx += 1) {
      const sh = activeShadows[sIdx] || [99, 99, 0, 1];
      gl.uniform4f(ctx.floorLocs[`uShadow${sIdx}`], sh[0], sh[1], sh[2], sh[3]);
    }
    const ringT = clamp((elapsed - ringStartMs) / 680, 0, 1.2);
    gl.uniform3f(ctx.floorLocs.uRingPos, ringPos[0], ringPos[1], ringPos[2]);
    gl.uniform1f(ctx.floorLocs.uRingTime, ringT);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 2. Realistic 3D Dice
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(ctx.dieProgram);
    gl.bindBuffer(gl.ARRAY_BUFFER, glMesh.posBuf);
    gl.enableVertexAttribArray(ctx.dieLocs.aPos);
    gl.vertexAttribPointer(ctx.dieLocs.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, glMesh.normBuf);
    gl.enableVertexAttribArray(ctx.dieLocs.aNorm);
    gl.vertexAttribPointer(ctx.dieLocs.aNorm, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, glMesh.uvBuf);
    gl.enableVertexAttribArray(ctx.dieLocs.aUv);
    gl.vertexAttribPointer(ctx.dieLocs.aUv, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glMesh.idxBuf);

    gl.uniformMatrix4fv(ctx.dieLocs.uVP, false, vp);
    gl.uniform3f(ctx.dieLocs.uCamPos, camEye[0], camEye[1], camEye[2]);
    gl.uniform3f(ctx.dieLocs.uRimColor, rimRgb[0], rimRgb[1], rimRgb[2]);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(ctx.dieLocs.uTex, 0);

    for (const d of dieStates) {
      if (!d.visible) continue;
      const model = mat4FromPosQuatScale(d.pos, d.quat, 1.0);
      gl.uniformMatrix4fv(ctx.dieLocs.uModel, false, model);
      gl.uniform1f(ctx.dieLocs.uDim, d.kept ? 1.0 : 0.44);
      gl.uniform1f(ctx.dieLocs.uFlash, d.flash);
      gl.bindTexture(gl.TEXTURE_2D, d.tex);
      gl.drawElements(gl.TRIANGLES, glMesh.count, gl.UNSIGNED_SHORT, 0);
    }

    rafId = requestAnimationFrame(renderFrame);
  };

  rafId = requestAnimationFrame(renderFrame);
  return { cancel: cleanup };
}
