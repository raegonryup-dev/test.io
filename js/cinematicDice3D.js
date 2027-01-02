// Self-contained zero-dependency WebGL 3D Arcane-Inspired Pantheon Dice Cutscene Engine
// - Monumental Gothic Pantheon Hall of 6 sculpted TRPG class statues + volumetric god-rays + Rose Oculus
// - Exact Power-of-Two (POT) procedural texture atlases so WebGL 1 mipmaps NEVER sample black
// - Long sweeping parabolic 3D rigid-body physics with k-fold face symmetry & airborne Y-spin ramp
// - Slow-motion 10s+ alternating multi-camera choreography with extreme first-impact shockwave close-up
// - Pure math/mesh/physics exports are Node-safe (no DOM access at module top-level)

import {
  playCinemaIntroWhoosh,
  playCinemaDieBounce,
  playCinemaSlowMoSwell,
  playCinemaGroundShockwave,
  playDieStop,
  playOutcomeSound,
} from './soundFx.js?v=vtt13';
import {
  buildPantheonStatues,
  buildCathedralArchitecture,
  buildLightShafts,
  buildShockwaveMesh,
  createMarbleFloorCanvas,
  createPantheonBackdropCanvas,
} from './pantheonScene3D.js?v=vtt13';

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
function isPowerOfTwo(n) { return n > 0 && (n & (n - 1)) === 0; }

export function quatNormalize(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  return l > 1e-8 ? [q[0] / l, q[1] / l, q[2] / l, q[3] / l] : [0, 0, 0, 1];
}

export function quatConjugate(q) {
  return [-q[0], -q[1], -q[2], q[3]];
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

function mat4FromTRS(pos, sx, sy, sz) {
  return new Float32Array([
    sx, 0, 0, 0,
    0, sy, 0, 0,
    0, 0, sz, 0,
    pos[0], pos[1], pos[2], 1,
  ]);
}

// ============================================================================
// POWER-OF-TWO (POT) DIE MESHES (d4, d6 beveled, d8, d10, d12, d20)
// ============================================================================
function normalizeSideKey(sides) {
  const n = Number(sides);
  if ([4, 6, 8, 10, 12, 20].includes(n)) return n;
  return 6;
}

function getAtlasCellSize(sides) {
  if (sides === 6) return 512;
  return 256;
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
  // Exact Power-of-Two atlas: 4x2 cells of 512x512 = 2048x1024 (6 of 8 cells used)
  const atlasCols = 4;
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
      const ty = iy / segs;
      const ly = ty * 2 - 1;
      for (let ix = 0; ix <= segs; ix += 1) {
        const tx = ix / segs;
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
    atlasCellSize: getAtlasCellSize(6),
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
    atlasCellSize: getAtlasCellSize(sides),
    restY: maxRestY,
  };
}

export function buildDieMesh(sides = 6) {
  const s = normalizeSideKey(sides);
  if (s === 6) return buildD6Beveled();

  if (s === 20) {
    // Exact POT atlas: 8x4 cells of 256x256 = 2048x1024
    const { verts, tris } = icosahedronData(1.28);
    return buildPolygonFaceMesh(20, tris.map(([a, b, c]) => ({ verts: [verts[a], verts[b], verts[c]] })), 8, 4);
  }

  if (s === 8) {
    // Exact POT atlas: 4x2 cells of 256x256 = 1024x512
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
    // Exact POT atlas: 2x2 cells of 256x256 = 512x512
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
    // Exact POT atlas: 4x4 cells of 256x256 = 1024x1024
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
    return buildPolygonFaceMesh(12, polyFaces, 4, 4);
  }

  // d10: exact planar pentagonal trapezohedron, POT atlas 4x4 cells of 256x256 = 1024x1024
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
  return buildPolygonFaceMesh(10, kiteFaces, 4, 4);
}

// ============================================================================
// DETERMINISTIC 3D RIGID-BODY PHYSICS ENGINE + SYMMETRY REMAPPING (EXPORTED)
// ============================================================================
function makeRng(seed) {
  let s = (Math.floor(Math.abs(seed)) || 1234567) >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function getCollisionHull(mesh) {
  if (mesh.sides === 6) {
    const pts = [];
    const c = 0.907; // exact rounded cube corner extent: 0.78 + 0.22 / sqrt(3)
    const e = 0.9355; // exact rounded edge extent: 0.78 + 0.22 / sqrt(2)
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) pts.push([sx * c, sy * c, sz * c]);
      }
    }
    pts.push([1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]);
    for (const s1 of [-1, 1]) {
      for (const s2 of [-1, 1]) {
        pts.push([s1 * e, s2 * e, 0], [s1 * e, 0, s2 * e], [0, s1 * e, s2 * e]);
      }
    }
    return pts;
  }

  const seen = new Set();
  const hull = [];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const x = mesh.positions[i], y = mesh.positions[i + 1], z = mesh.positions[i + 2];
    const key = `${Math.round(x * 100)},${Math.round(y * 100)},${Math.round(z * 100)}`;
    if (!seen.has(key)) {
      seen.add(key);
      hull.push([x, y, z]);
    }
  }
  return hull;
}

function wrapPi(ang) {
  let a = ang;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function runSinglePhysicsAttempt(mesh, hull, seed, targetYawOffset, sideSign = -1) {
  const rng = makeRng(seed);
  const dt = 1 / 120;
  const maxSteps = 540; // up to 4.5s simulated physics
  const gravity = -12.2;
  const invM = 1.0;
  const invI = 1.45;
  const restitution = 0.42;
  const friction = 0.50;
  const sgn = sideSign >= 0 ? 1 : -1;

  // Long soaring parabolic launch down the statue corridor (z ≈ -14.6 -> safely clear of -23.5 back wall)
  let pos = [
    sgn * (3.2 + rng() * 0.9),
    4.6 + rng() * 0.7,
    -14.6 + (rng() - 0.5) * 0.8,
  ];
  let vel = [
    -sgn * (1.75 + rng() * 0.55),
    6.3 + rng() * 0.6,
    7.8 + rng() * 0.8,
  ];
  let quat = quatFromAxisAngle([rng() - 0.5, rng() - 0.5, rng() - 0.5], rng() * Math.PI * 2);
  let angVel = [
    (rng() < 0.5 ? -1 : 1) * (4.5 + rng() * 3.0),
    (rng() < 0.5 ? -1 : 1) * (3.6 + rng() * 2.6),
    (rng() < 0.5 ? -1 : 1) * (4.2 + rng() * 2.8),
  ];

  const frames = [];
  const impacts = [];
  let lastImpactT = -1;
  let settledSteps = 0;

  for (let step = 0; step < maxSteps; step += 1) {
    const tSim = step * dt;
    frames.push({ tSim, pos: [pos[0], pos[1], pos[2]], quat: [quat[0], quat[1], quat[2], quat[3]] });

    // Integrate gravity
    vel[1] += gravity * dt;

    // Check floor contact before updating position? Integrate first, then resolve floor collision
    pos[0] += vel[0] * dt;
    pos[1] += vel[1] * dt;
    pos[2] += vel[2] * dt;

    const wLen = vLen(angVel);
    if (wLen > 1e-5) {
      const dq = quatFromAxisAngle(vScale(angVel, 1 / wLen), wLen * dt);
      quat = quatNormalize(quatMul(dq, quat));
    }

    // Per-vertex rigid-body floor collision against y = 0 marble floor
    let minY = 0;
    const contacts = [];
    for (let vi = 0; vi < hull.length; vi += 1) {
      const r = rotateVecByQuat(hull[vi], quat);
      const wy = pos[1] + r[1];
      if (wy < 0) {
        if (wy < minY) minY = wy;
        contacts.push(r);
      }
    }

    if (contacts.length > 0) {
      pos[1] -= minY;

      let maxJn = 0;
      const n = [0, 1, 0];
      const invCount = 1 / contacts.length;
      for (const r of contacts) {
        const vPoint = vAdd(vel, vCross(angVel, r));
        const vn = vDot(vPoint, n);
        if (vn >= 0) continue;

        const rCrossN = vCross(r, n);
        const effMassN = invM + invI * vDot(rCrossN, rCrossN);
        const effE = Math.abs(vn) > 1.1 ? restitution : 0.0;
        const jn = (-(1 + effE) * vn / effMassN) * invCount;

        vel[1] += jn * invM;
        const tauN = vScale(rCrossN, jn * invI);
        angVel[0] += tauN[0];
        angVel[1] += tauN[1];
        angVel[2] += tauN[2];

        if (jn * contacts.length > maxJn) maxJn = jn * contacts.length;

        // Coulomb tangential friction impulse
        const vtVec = [vPoint[0], 0, vPoint[2]];
        const vtLen = vLen(vtVec);
        if (vtLen > 1e-4) {
          const tDir = vScale(vtVec, 1 / vtLen);
          const rCrossT = vCross(r, tDir);
          const effMassT = invM + invI * vDot(rCrossT, rCrossT);
          let jt = -(vtLen / effMassT) * invCount;
          const maxJt = friction * jn;
          jt = clamp(jt, -maxJt, maxJt);
          const Jt = vScale(tDir, jt);
          vel[0] += Jt[0] * invM;
          vel[2] += Jt[2] * invM;
          const tauT = vScale(vCross(r, Jt), invI);
          angVel[0] += tauT[0];
          angVel[1] += tauT[1];
          angVel[2] += tauT[2];
        }
      }

      // Strong tabletop rolling resistance so dice settle cleanly after 2-3 bounces
      vel[0] *= 0.90;
      vel[2] *= 0.90;
      angVel[0] *= 0.90;
      angVel[1] *= 0.89;
      angVel[2] *= 0.90;

      if (maxJn > 0.35 && tSim - lastImpactT >= 0.09) {
        lastImpactT = tSim;
        const avgR = contacts.reduce((a, b) => vAdd(a, b), [0, 0, 0]);
        const cPos = [pos[0] + avgR[0] * invCount, 0.04, pos[2] + avgR[2] * invCount];
        impacts.push({ tSim, impulse: maxJn, pos: cPos });
      }
    } else {
      // Very light airborne drag so the parabola spans ~15-18 units cleanly
      vel[0] *= 0.9994;
      vel[1] *= 0.9994;
      vel[2] *= 0.9994;
      angVel[0] *= 0.9985;
      angVel[1] *= 0.9985;
      angVel[2] *= 0.9985;
    }

    // Gentle flat-face settling torque when slow near the floor
    const linSpd = vLen(vel);
    const angSpd = vLen(angVel);
    if (contacts.length > 0 && linSpd < 2.2 && angSpd < 4.2) {
      let bestDot = -2;
      let bestFace = mesh.faces[0];
      for (const f of mesh.faces) {
        const wn = rotateVecByQuat(f.normal, quat);
        if (wn[1] > bestDot) {
          bestDot = wn[1];
          bestFace = f;
        }
      }
      const wn = rotateVecByQuat(bestFace.normal, quat);
      const axis = vCross(wn, [0, 1, 0]);
      const axisLen = vLen(axis);
      if (axisLen > 1e-4) {
        const pull = 30.0 * dt * Math.min(1, axisLen * 2.5);
        angVel[0] += (axis[0] / axisLen) * pull;
        angVel[1] += (axis[1] / axisLen) * pull;
        angVel[2] += (axis[2] / axisLen) * pull;
      }
      if (bestDot > 0.96 && linSpd < 0.25 && angSpd < 0.45) {
        settledSteps += 1;
        if (settledSteps >= 18) break;
      } else {
        settledSteps = 0;
      }
    }
  }

  const last = frames[frames.length - 1];
  let bestDot = -2;
  let fLanded = mesh.faces[0];
  for (const f of mesh.faces) {
    const wn = rotateVecByQuat(f.normal, last.quat);
    if (wn[1] > bestDot) {
      bestDot = wn[1];
      fLanded = f;
    }
  }

  return { frames, impacts, fLanded, bestDot, targetYawOffset };
}

/**
 * Simulates a long soaring parabolic rigid-body throw down the statue corridor, then uses
 * k-fold face symmetry + airborne world-Y spin ramp + pure XZ translation (NO corridor rotation!)
 * so the die ALWAYS flies straight between the flanking statues and finishes upright on targetValue.
 */
export function simulateDiePhysics(mesh, targetValue = 1, seed = 42, opts = {}) {
  const hull = getCollisionHull(mesh);
  const numVal = Number(targetValue);
  const fWanted = (Number.isFinite(numVal) && mesh.faces.find((f) => f.value === numVal)) || mesh.faces[0];
  const sideSign = (opts?.sideSign !== undefined && opts.sideSign >= 0) ? 1 : -1;

  let attempt = null;
  let bestScore = -1e9;
  for (let tryIdx = 0; tryIdx < 8; tryIdx += 1) {
    const yawRng = makeRng(seed + tryIdx * 997);
    const yawOffset = (yawRng() - 0.5) * 0.26; // natural ±7.5° marble altar rest angle
    const cand = runSinglePhysicsAttempt(mesh, hull, seed + tryIdx * 7919, yawOffset, sideSign);
    const endP = cand.frames[cand.frames.length - 1].pos;
    const startP = cand.frames[0].pos;
    const shiftStartX = startP[0] - endP[0];
    const shiftStartZ = startP[2] - endP[2];
    const okCorridor = Math.abs(shiftStartX) <= 4.6 && shiftStartZ <= -10.5 && shiftStartZ >= -20.2;
    const okSettled = cand.bestDot > 0.96 && cand.impacts.length >= 1;
    if (okSettled && okCorridor) {
      attempt = cand;
      break;
    }
    const zPen = Math.max(0, -20.2 - shiftStartZ) + Math.max(0, shiftStartZ + 10.5);
    const score = (okSettled ? 10 : cand.bestDot * 4) + (okCorridor ? 5 : 0) + (cand.impacts.length > 0 ? 3 : 0) - Math.max(0, Math.abs(shiftStartX) - 4.6) - zPen;
    if (score > bestScore) {
      bestScore = score;
      attempt = cand;
    }
  }

  const { frames, impacts, fLanded, targetYawOffset } = attempt;
  const qBaseLand = faceTargetQuaternion(fLanded, 0);
  const qBaseWant = faceTargetQuaternion(fWanted, 0);
  const lastFrame = frames[frames.length - 1];
  const endPos = lastFrame.pos;

  // Choose k-fold face symmetry mapping minimizing airborne world-Y yaw correction
  const kFold = { 6: 4, 4: 3, 8: 3, 20: 3, 12: 5, 10: 1 }[mesh.sides] || 1;
  let qRemap = quatNormalize(quatMul(quatConjugate(qBaseLand), qBaseWant));
  let bestDeltaYaw = 0;
  let bestAbsYaw = Infinity;
  for (let m = 0; m < kFold; m += 1) {
    const symYaw = (m * Math.PI * 2) / kFold;
    const qBaseLandM = quatNormalize(quatMul(quatFromAxisAngle([0, 1, 0], symYaw), qBaseLand));
    const qRemapM = quatNormalize(quatMul(quatConjugate(qBaseLandM), qBaseWant));
    const qEndM = quatNormalize(quatMul(lastFrame.quat, qRemapM));
    const curUp = rotateVecByQuat(fWanted.up, qEndM);
    const curYaw = Math.atan2(curUp[0], curUp[2]);
    const dy = wrapPi((Math.PI + targetYawOffset) - curYaw);
    if (Math.abs(dy) < bestAbsYaw) {
      bestAbsYaw = Math.abs(dy);
      bestDeltaYaw = dy;
      qRemap = qRemapM;
    }
  }

  const qFinalExact = faceTargetQuaternion(fWanted, targetYawOffset);
  const rawFirstBounceT = impacts[0]?.tSim ?? (frames[frames.length - 1].tSim * 0.55);
  const rampDur = Math.max(0.2, rawFirstBounceT);

  // Pure horizontal translation ONLY (preserves straight corridor parabola!)
  // Airborne world-Y spin ramp preserves every vertex's Y height to machine precision.
  const remappedFrames = frames.map((fr, idx) => {
    const rx = fr.pos[0] - endPos[0];
    const rz = fr.pos[2] - endPos[2];
    const rampFrac = clamp(fr.tSim / rampDur, 0, 1);
    const qYawRamp = quatFromAxisAngle([0, 1, 0], bestDeltaYaw * rampFrac);
    let q = quatNormalize(quatMul(qYawRamp, quatMul(fr.quat, qRemap)));
    // Blend any tiny residual tilt on final settling frames onto exact flat rest
    const tailStart = Math.max(0, frames.length - 18);
    if (idx >= tailStart) {
      const bt = (idx - tailStart) / Math.max(1, frames.length - 1 - tailStart);
      q = quatSlerp(q, qFinalExact, bt * bt);
    }
    let y = fr.pos[1];
    if (mesh.sides === 4) {
      // Ensure non-centrosymmetric d4 never clips beneath the marble floor
      let minHullY = 0;
      for (const hv of hull) {
        const wy = y + rotateVecByQuat(hv, q)[1];
        if (wy < minHullY) minHullY = wy;
      }
      y -= minHullY;
    }
    return { tSim: fr.tSim, pos: [rx, Math.max(0, y), rz], quat: q };
  });

  const remappedImpacts = impacts.map((imp) => ({
    tSim: imp.tSim,
    impulse: imp.impulse,
    pos: [imp.pos[0] - endPos[0], 0.04, imp.pos[2] - endPos[2]],
  }));

  const totalSimTime = remappedFrames[remappedFrames.length - 1].tSim || 2.8;
  const firstBounceT = remappedImpacts[0]?.tSim ?? totalSimTime * 0.55;
  const settleStartT = Math.max(firstBounceT + 0.15, totalSimTime * 0.72);
  const firstImpactPos = remappedImpacts[0]?.pos || [0, 0.04, 0];

  return {
    frames: remappedFrames,
    impacts: remappedImpacts,
    totalSimTime,
    firstBounceT,
    settleStartT,
    firstImpactPos,
    finalQuat: qFinalExact,
    finalPos: [0, remappedFrames[remappedFrames.length - 1].pos[1], 0],
    targetValue: fWanted.value,
  };
}

function samplePhysicsAt(sim, tSim) {
  const frames = sim.frames;
  if (frames.length === 0) return { pos: [0, 1, 0], quat: [0, 0, 0, 1] };
  if (tSim <= frames[0].tSim) return frames[0];
  const last = frames[frames.length - 1];
  if (tSim >= last.tSim) return last;

  let lo = 0;
  let hi = frames.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].tSim <= tSim) lo = mid;
    else hi = mid;
  }
  const a = frames[lo];
  const b = frames[hi];
  const span = Math.max(1e-6, b.tSim - a.tSim);
  const f = clamp((tSim - a.tSim) / span, 0, 1);
  return {
    pos: [
      a.pos[0] + (b.pos[0] - a.pos[0]) * f,
      a.pos[1] + (b.pos[1] - a.pos[1]) * f,
      a.pos[2] + (b.pos[2] - a.pos[2]) * f,
    ],
    quat: quatSlerp(a.quat, b.quat, f),
  };
}

// ============================================================================
// HIGH-CONTRAST POT PROCEDURAL TEXTURE ATLASES (DICE, OAK TABLE, TAVERN WALL)
// ============================================================================
const THEME_BODY_PALETTES = {
  STR: { base: '#2c110f', mid: '#631c12', vein: '#ea580c', ink: '#fff3c4', edge: '#fb923c' },
  DEX: { base: '#0a2621', mid: '#145349', vein: '#10b981', ink: '#f0fdf4', edge: '#34d399' },
  CON: { base: '#2f2110', mid: '#604012', vein: '#d97706', ink: '#fffbeb', edge: '#fbbf24' },
  INT: { base: '#0f1d3e', mid: '#1e3a8a', vein: '#38bdf8', ink: '#f0f9ff', edge: '#7dd3fc' },
  WIS: { base: '#24103a', mid: '#501c9e', vein: '#c084fc', ink: '#faf5ff', edge: '#e9d5ff' },
  CHA: { base: '#381026', mid: '#8b1749', vein: '#f472b6', ink: '#fef9c3', edge: '#f9a8d4' },
  MONSTER: { base: '#1e0608', mid: '#620b16', vein: '#dc2626', ink: '#fee2e2', edge: '#f87171' },
  DEFAULT: { base: '#1e2128', mid: '#383d4a', vein: '#c79736', ink: '#fffbeb', edge: '#f6cf6b' },
};

const PIP_LAYOUTS = {
  1: [[0.5, 0.5]],
  2: [[0.30, 0.30], [0.70, 0.70]],
  3: [[0.29, 0.29], [0.5, 0.5], [0.71, 0.71]],
  4: [[0.30, 0.30], [0.70, 0.30], [0.30, 0.70], [0.70, 0.70]],
  5: [[0.29, 0.29], [0.71, 0.29], [0.5, 0.5], [0.29, 0.71], [0.71, 0.71]],
  6: [[0.30, 0.27], [0.70, 0.27], [0.30, 0.5], [0.70, 0.5], [0.30, 0.73], [0.70, 0.73]],
};

function createDieAtlasCanvas(mesh, theme, customOverrideValue = null) {
  const cols = mesh.atlasCols;
  const rows = mesh.atlasRows;
  const cellW = mesh.atlasCellSize || 256;
  const cellH = mesh.atlasCellSize || 256;
  const canvas = document.createElement('canvas');
  canvas.width = cols * cellW;
  canvas.height = rows * cellH;
  const ctx = canvas.getContext('2d');
  const pal = THEME_BODY_PALETTES[theme?.key] || THEME_BODY_PALETTES.DEFAULT;

  ctx.fillStyle = pal.base;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (const face of mesh.faces) {
    const x0 = face.atlasCol * cellW;
    const y0 = face.atlasRow * cellH;
    ctx.save();
    ctx.translate(x0, y0);
    ctx.beginPath();
    ctx.rect(0, 0, cellW, cellH);
    ctx.clip();

    const grad = ctx.createRadialGradient(cellW * 0.38, cellH * 0.34, cellW * 0.06, cellW * 0.5, cellH * 0.5, cellW * 0.78);
    grad.addColorStop(0, pal.mid);
    grad.addColorStop(0.66, pal.base);
    grad.addColorStop(1, '#070508');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, cellW, cellH);

    // Subtle marbled veining
    ctx.globalAlpha = 0.22;
    for (let i = 0; i < 6; i += 1) {
      ctx.strokeStyle = i % 2 === 0 ? pal.vein : pal.edge;
      ctx.lineWidth = cellW * (0.01 + (i % 3) * 0.006);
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
    ctx.globalAlpha = 0.28;
    for (let i = 0; i < 24; i += 1) {
      const fx = ((face.value * 71 + i * 97) % 100) / 100 * cellW;
      const fy = ((face.value * 43 + i * 131) % 100) / 100 * cellH;
      const fr = 1 + (i % 3) * 0.85;
      ctx.fillStyle = i % 3 === 0 ? '#ffffff' : pal.edge;
      ctx.beginPath();
      ctx.arc(fx, fy, fr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    if (mesh.sides === 6 && customOverrideValue === null) {
      // Engraved inner trim frame seated comfortably inside the flat face (bevel starts around 0.11 / 0.89)
      ctx.strokeStyle = pal.edge;
      ctx.globalAlpha = 0.42;
      ctx.lineWidth = cellW * 0.016;
      ctx.strokeRect(cellW * 0.13, cellH * 0.13, cellW * 0.74, cellH * 0.74);
      ctx.globalAlpha = 1;

      // Crisp, sculpted, high-contrast carved ivory-gold pips
      const pips = PIP_LAYOUTS[face.value] || PIP_LAYOUTS[1];
      const pipR = face.value === 1 ? cellW * 0.105 : cellW * 0.078;
      if (face.value === 1) {
        ctx.strokeStyle = pal.edge;
        ctx.lineWidth = cellW * 0.016;
        ctx.globalAlpha = 0.82;
        ctx.beginPath();
        ctx.arc(cellW * 0.5, cellH * 0.5, pipR * 1.48, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      for (const [pxN, pyN] of pips) {
        const px = pxN * cellW;
        const py = pyN * cellH;
        // Deep carved bezel well
        ctx.fillStyle = 'rgba(0, 0, 0, 0.88)';
        ctx.beginPath();
        ctx.arc(px - pipR * 0.08, py - pipR * 0.08, pipR * 1.18, 0, Math.PI * 2);
        ctx.fill();
        // Crisp rim bevel catchlight
        ctx.fillStyle = 'rgba(255, 240, 200, 0.45)';
        ctx.beginPath();
        ctx.arc(px + pipR * 0.09, py + pipR * 0.09, pipR * 1.10, 0, Math.PI * 2);
        ctx.fill();
        // Sculpted ivory/gold enamel center (slightly warmer edge for depth)
        const pg = ctx.createRadialGradient(px - pipR * 0.25, py - pipR * 0.25, pipR * 0.08, px, py, pipR);
        pg.addColorStop(0, '#fffdf5');
        pg.addColorStop(0.55, pal.ink);
        pg.addColorStop(1, pal.edge);
        ctx.fillStyle = pg;
        ctx.beginPath();
        ctx.arc(px, py, pipR * 0.96, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      if (Array.isArray(face.localPoly) && face.localPoly.length >= 3) {
        ctx.strokeStyle = pal.edge;
        ctx.globalAlpha = 0.72;
        ctx.lineWidth = cellW * 0.028;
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
      const fontSize = Math.round(cellW * (txt.length >= 3 ? 0.28 : (mesh.sides === 20 ? 0.36 : 0.45)));
      ctx.font = `900 ${fontSize}px Georgia, "Times New Roman", "Noto Serif KR", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.92)';
      ctx.fillText(txt, cellW * 0.5 + 3, cellH * 0.51 + 4);
      ctx.fillStyle = pal.ink;
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = 2.5;
      ctx.fillText(txt, cellW * 0.5, cellH * 0.51);
      ctx.strokeText(txt, cellW * 0.5, cellH * 0.51);

      if (txt === '6' || txt === '9') {
        const uw = fontSize * 0.54;
        ctx.fillStyle = pal.ink;
        ctx.fillRect(cellW * 0.5 - uw * 0.5, cellH * 0.51 + fontSize * 0.42, uw, Math.max(4, cellW * 0.025));
      }
    }

    ctx.restore();
  }

  return canvas;
}

// ============================================================================
// SINGLETON WEBGL RENDERER (GOTHIC PANTHEON HALL, 6 STATUES, GOD-RAYS, DICE)
// ============================================================================
let sharedGL = null;
const FOG_COL = [0.032, 0.038, 0.062]; // Deep smoky cathedral twilight

// Disable unused vertex attribute indices so WebGL 1 never throws GL_INVALID_OPERATION
function useAttribLayout(gl, activeList) {
  const active = new Set(activeList.filter((i) => typeof i === 'number' && i >= 0));
  for (let i = 0; i < 6; i += 1) {
    if (active.has(i)) gl.enableVertexAttribArray(i);
    else gl.disableVertexAttribArray(i);
  }
}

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
  uniform vec3 uFogColor;
  uniform float uDim;
  uniform float uFlash;
  uniform float uTime;
  varying vec3 vWorldPos;
  varying vec3 vWorldNorm;
  varying vec2 vUv;
  void main() {
    vec3 N = normalize(vWorldNorm);
    vec3 V = normalize(uCamPos - vWorldPos);
    vec3 texCol = texture2D(uTex, vUv).rgb;

    // Monumental Rose Oculus backlight (warm gold) vs cool cathedral flank fill
    vec3 backDir = normalize(vec3(0.0, 0.42, -0.92));
    vec3 keyDir = normalize(vec3(0.42, 0.88, 0.52));
    vec3 coolDir = normalize(vec3(-0.78, 0.35, 0.48));
    vec3 topFillDir = normalize(vec3(-0.10, 0.99, 0.12));

    float luma = dot(texCol, vec3(0.299, 0.587, 0.114));
    float specMask = mix(1.0, 0.18, smoothstep(0.48, 0.88, luma));
    float rimMask = mix(1.0, 0.32, smoothstep(0.50, 0.90, luma));
    float flicker = 0.96 + 0.04 * sin(uTime * 3.1);

    float diffBack = max(dot(N, backDir), 0.0);
    float diffKey = max(dot(N, keyDir), 0.0) * flicker;
    float diffCool = max(dot(N, coolDir), 0.0) * 0.28;
    float diffTop = max(dot(N, topFillDir), 0.0) * 0.24;
    float bounce = max(-N.y, 0.0) * 0.16;

    vec3 Hkey = normalize(keyDir + V);
    float specKey = pow(max(dot(N, Hkey), 0.0), 56.0) * 0.54 * specMask;
    vec3 Hback = normalize(backDir + V);
    float specBack = pow(max(dot(N, Hback), 0.0), 22.0) * 0.68 * specMask;
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.4) * rimMask;
    // Extra backlit rim boost when die crosses between camera and Rose Oculus
    float backlitAlign = clamp(dot(-V, backDir) * 0.5 + 0.5, 0.0, 1.0);
    float rimBoost = 0.68 + backlitAlign * 0.62;

    vec3 warmBackCol = mix(vec3(1.0, 0.78, 0.36), uRimColor, 0.30);
    vec3 coolCol = vec3(0.32, 0.48, 0.78);
    vec3 lit = texCol * (0.34 + diffKey * 0.68 + diffTop + bounce)
      + texCol * coolCol * diffCool
      + warmBackCol * (diffBack * 0.26 * rimMask + fresnel * 0.85 * rimBoost + specBack * 0.62)
      + coolCol * fresnel * 0.22 * (1.0 - backlitAlign * 0.6)
      + vec3(1.0, 0.96, 0.86) * specKey;

    lit += (warmBackCol * 0.42 + vec3(0.28)) * uFlash;
    lit *= uDim;

    float dist = length(uCamPos - vWorldPos);
    float fog = 1.0 - exp(-pow(dist * 0.022, 1.65));
    lit = mix(lit, uFogColor, clamp(fog, 0.0, 0.52));

    gl_FragColor = vec4(clamp(lit, 0.0, 1.0), 1.0);
  }
`;

// Arcane Chiaroscuro Sculpted Marble / Antique Bronze / Crystal / Granite Shader
const STATUE_VS = `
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

const STATUE_FS = `
  precision mediump float;
  uniform vec3 uCamPos;
  uniform vec3 uAccent;
  uniform vec3 uFogColor;
  uniform float uTime;
  varying vec3 vWorldPos;
  varying vec3 vWorldNorm;
  varying float vAo;
  varying float vMat;
  void main() {
    vec3 N = normalize(vWorldNorm);
    vec3 V = normalize(uCamPos - vWorldPos);
    vec3 p = vWorldPos;

    // Procedural 3D triplanar marble veining + high-frequency weathered carved stone micro-grain
    float v1 = sin(p.x * 2.4 + sin(p.y * 1.7 + p.z * 2.1) * 1.8);
    float v2 = sin(p.z * 3.1 - sin(p.y * 2.5 + p.x * 1.4) * 1.3);
    float vein = smoothstep(0.52, 0.98, abs(v1 * 0.65 + v2 * 0.35));
    float grain = sin(p.x * 11.0) * sin(p.y * 9.5) * sin(p.z * 10.5);
    float stoneRough = 0.90 + grain * 0.10;

    // Material classification: 0=marble, 1=antique bronze, 2=arcane crystal, 3=granite arch
    float isBronze = smoothstep(0.5, 1.0, vMat) * (1.0 - smoothstep(1.1, 1.6, vMat));
    float isCrystal = smoothstep(1.5, 2.0, vMat) * (1.0 - smoothstep(2.1, 2.6, vMat));
    float isGranite = smoothstep(2.5, 3.0, vMat);

    vec3 marbleCol = mix(vec3(0.15, 0.16, 0.21), vec3(0.34, 0.32, 0.30), vein * 0.62) * stoneRough;
    vec3 bronzeCol = mix(vec3(0.46, 0.33, 0.13), vec3(0.84, 0.64, 0.28), 0.32 + 0.32 * sin(p.y * 4.5 + p.x * 3.2)) * (0.94 + grain * 0.06);
    vec3 graniteCol = mix(vec3(0.09, 0.10, 0.14), vec3(0.18, 0.19, 0.24), vein * 0.48) * stoneRough;
    vec3 crystalCol = mix(uAccent, vec3(1.0, 0.96, 0.86), 0.35);

    vec3 baseCol = marbleCol;
    baseCol = mix(baseCol, bronzeCol, isBronze);
    baseCol = mix(baseCol, graniteCol, isGranite);

    // Signature Arcane chiaroscuro: blazing golden oculus backlight vs cool indigo flank shadow
    vec3 oculusPos = vec3(0.0, 11.5, -22.0);
    vec3 backDir = normalize(oculusPos - p);
    vec3 coolDir = normalize(vec3(p.x >= 0.0 ? 0.88 : -0.88, 0.36, 0.48));
    vec3 keyDir = normalize(vec3(0.18, 0.82, 0.56));

    float diffBack = max(dot(N, backDir), 0.0);
    float diffCool = max(dot(N, coolDir), 0.0);
    float diffKey = max(dot(N, keyDir), 0.0);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    float specPow = mix(16.0, 52.0, isBronze);
    float specAmt = mix(0.12, 0.82, isBronze);
    vec3 Hback = normalize(backDir + V);
    float specBack = pow(max(dot(N, Hback), 0.0), specPow) * specAmt;
    vec3 Hkey = normalize(keyDir + V);
    float specKey = pow(max(dot(N, Hkey), 0.0), specPow) * specAmt * 0.60;

    float ao = mix(0.14, 1.0, clamp(vAo, 0.0, 1.0));
    vec3 goldLight = mix(vec3(1.0, 0.78, 0.38), uAccent, 0.22);
    vec3 coolLight = vec3(0.20, 0.36, 0.68);

    vec3 lit = baseCol * (0.16 + diffKey * 0.40 + diffBack * 0.36) * ao
      + baseCol * coolLight * (0.34 + diffCool * 0.92) * ao
      + goldLight * (fresnel * (1.12 + isBronze * 0.48) + specBack + diffBack * 0.14)
      + mix(coolLight, goldLight, 0.55) * specKey;

    // Luminous pulsing arcane core crystals (Wizard orb, Cleric shield, Ranger arrow, Bard lyre, braziers)
    float pulse = 0.88 + 0.18 * sin(uTime * 2.8 + p.x);
    vec3 crystalLit = crystalCol * (1.30 * pulse) + vec3(1.0) * fresnel * 0.65;
    lit = mix(lit, crystalLit, isCrystal);

    // Subtle distance atmospheric haze into smoky cathedral twilight
    float dist = length(uCamPos - p);
    float fog = 1.0 - exp(-pow(dist * 0.024, 1.55));
    lit = mix(lit, uFogColor, clamp(fog, 0.0, 0.66));

    gl_FragColor = vec4(clamp(lit, 0.0, 1.0), 1.0);
  }
`;

const FLOOR_VS = `
  attribute vec3 aPos;
  attribute vec2 aUv;
  uniform mat4 uVP;
  varying vec3 vWorldPos;
  varying vec2 vUv;
  void main() {
    vWorldPos = aPos;
    vUv = aUv;
    gl_Position = uVP * vec4(aPos, 1.0);
  }
`;

const FLOOR_FS = `
  precision mediump float;
  uniform sampler2D uMarbleTex;
  uniform vec3 uCamPos;
  uniform vec3 uAccent;
  uniform vec3 uFogColor;
  uniform int uCount;
  uniform vec4 uShadow0;
  uniform vec4 uShadow1;
  uniform vec4 uShadow2;
  uniform vec4 uShadow3;
  uniform vec3 uWavePos;
  uniform float uWaveTime;
  uniform float uWaveStrength;
  uniform float uRingPosX;
  uniform float uRingPosZ;
  uniform float uRingTime;
  varying vec3 vWorldPos;
  varying vec2 vUv;

  float dieShadow(vec4 s, vec2 xz) {
    float h = max(0.0, s.z);
    // Cast elongated shadow forward (+Z) from blazing Rose Oculus backlight at -Z
    vec2 sc = s.xy + vec2(0.0, 0.35 + h * 0.24);
    float rad = s.w * (1.0 + h * 0.35);
    float d = length(xz - sc);
    float soft = 0.52 + h * 0.62;
    float strength = clamp(0.80 - h * 0.08, 0.16, 0.80);
    return (1.0 - smoothstep(rad * 0.30, rad + soft, d)) * strength;
  }

  float ringBand(float d, float r, float w) {
    return 1.0 - smoothstep(0.0, w, abs(d - r));
  }

  void main() {
    vec2 xz = vWorldPos.xz;
    vec3 marble = texture2D(uMarbleTex, vUv).rgb;

    // Analytical antique-bronze Celestial Astrolabe inlaid crisply at (0, 0)
    float rC = length(xz);
    float angC = atan(xz.y, xz.x);
    float inlay = 0.0;
    inlay = max(inlay, ringBand(rC, 2.85, 0.055));
    inlay = max(inlay, ringBand(rC, 4.15, 0.075));
    inlay = max(inlay, ringBand(rC, 4.55, 0.035));
    inlay = max(inlay, ringBand(rC, 6.20, 0.050));
    float tickAng = abs(sin(angC * 6.0));
    if (rC > 4.12 && rC < 4.58 && tickAng < 0.06) inlay = max(inlay, 0.92);
    float cardRay = min(abs(xz.x), abs(xz.y));
    if (rC > 2.85 && rC < 6.20 && cardRay < 0.045) inlay = max(inlay, 0.72);
    float triLine = abs(cos(mod(angC + 1.5708, 2.0944) - 1.0472) * rC - 1.42);
    if (rC < 2.88 && triLine < 0.038) inlay = max(inlay, 0.65);

    vec3 bronzeInlay = mix(vec3(0.76, 0.56, 0.24), uAccent, 0.18);
    vec3 baseFloor = mix(marble, bronzeInlay, inlay * 0.72);

    // Blazing Rose Oculus specular sheen down the marble corridor
    float streakX = exp(-xz.x * xz.x * 0.045);
    float streakZ = smoothstep(10.0, -20.0, xz.y);
    float oculusRefl = streakX * streakZ * 0.72;
    float centerAltar = 1.0 - smoothstep(2.0, 12.5, rC);

    vec3 col = baseFloor * (0.28 + centerAltar * 0.65 + oculusRefl * 0.55)
      + mix(vec3(1.0, 0.78, 0.38), uAccent, 0.20) * (oculusRefl * 0.26 + inlay * centerAltar * 0.18)
      + vec3(0.16, 0.24, 0.42) * (1.0 - centerAltar) * 0.16;

    // Dynamic ground shadows under soaring/resting dice
    float sh = 0.0;
    if (uCount > 0) sh = max(sh, dieShadow(uShadow0, xz));
    if (uCount > 1) sh = max(sh, dieShadow(uShadow1, xz));
    if (uCount > 2) sh = max(sh, dieShadow(uShadow2, xz));
    if (uCount > 3) sh = max(sh, dieShadow(uShadow3, xz));
    col *= (1.0 - sh * 0.76);

    // Authentic Concentric Kinetic Shockwave + Contact Core Flash + Subtle Hairline Stone Cracks
    if (uWaveTime > 0.0 && uWaveTime < 1.35) {
      float wt = uWaveTime;
      vec2 dVec = xz - uWavePos.xz;
      float dw = length(dVec);
      float wAng = atan(dVec.y, dVec.x);

      // Brief glowing impact core right under the striking die edge
      float coreFlash = exp(-dw * dw * 3.2) * exp(-wt * 5.8);

      // Asymmetric crisp leading kinetic pressure wave (sharp outer cliff + glowing wake)
      float r1 = 0.22 + wt * 7.2;
      float wave1 = smoothstep(r1 - 0.65, r1, dw) * (1.0 - smoothstep(r1, r1 + 0.14, dw)) * exp(-wt * 1.35);

      // Secondary harmonic ring & tertiary echo ring
      float r2 = max(0.0, wt - 0.10) * 5.2;
      float wave2 = wt > 0.10 ? (1.0 - smoothstep(0.0, 0.20, abs(dw - r2))) * exp(-(wt - 0.10) * 1.85) : 0.0;
      float r3 = max(0.0, wt - 0.22) * 3.6;
      float wave3 = wt > 0.22 ? (1.0 - smoothstep(0.0, 0.20, abs(dw - r3))) * exp(-(wt - 0.22) * 2.2) : 0.0;

      // Subtle razor-thin jagged marble stress cracks (0.18 < dw < 2.3, NO central pinwheel!)
      float crackMask = smoothstep(0.18, 0.36, dw) * (1.0 - smoothstep(1.55, 2.30, dw)) * (1.0 - smoothstep(0.0, 0.60, wt));
      float ca = pow(abs(sin(wAng * 7.0 + sin(dw * 5.5) * 0.35)), 28.0);
      float cb = pow(abs(sin(wAng * 11.0 - cos(dw * 4.0) * 0.40)), 28.0);
      float cracks = (ca + cb) * crackMask * 0.65;

      vec3 coreGold = mix(vec3(1.0, 0.92, 0.62), uAccent, 0.36);
      vec3 edgeCol = mix(vec3(1.0, 0.74, 0.36), uAccent, 0.58);
      col += (coreGold * (coreFlash * 1.65 + wave1 * 1.45 + cracks) + edgeCol * (wave2 * 0.92 + wave3 * 0.58)) * uWaveStrength;
    }

    // Hero settle confirmation ring (Cut 6)
    if (uRingTime > 0.0 && uRingTime < 1.0) {
      float rr = 0.65 + uRingTime * 3.1;
      float rd = abs(length(xz - vec2(uRingPosX, uRingPosZ)) - rr);
      float ra = (1.0 - smoothstep(0.0, 0.24, rd)) * (1.0 - uRingTime) * 0.95;
      col += mix(vec3(1.0, 0.85, 0.45), uAccent, 0.45) * ra * 1.25;
    }

    float dist = length(uCamPos - vWorldPos);
    float fog = 1.0 - exp(-pow(dist * 0.025, 1.55));
    col = mix(col, uFogColor, clamp(fog, 0.0, 0.72));

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
`;

const WALL_VS = `
  attribute vec3 aPos;
  attribute vec2 aUv;
  uniform mat4 uVP;
  varying vec2 vUv;
  void main() {
    vUv = aUv;
    gl_Position = uVP * vec4(aPos, 1.0);
  }
`;

const WALL_FS = `
  precision mediump float;
  uniform sampler2D uTex;
  uniform float uPulse;
  varying vec2 vUv;
  void main() {
    vec3 col = texture2D(uTex, vUv).rgb * (0.94 + uPulse * 0.08);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const BEAM_VS = `
  attribute vec3 aPos;
  attribute vec3 aNorm;
  attribute vec2 aUv;
  uniform mat4 uVP;
  varying vec3 vWorldPos;
  varying vec3 vWorldNorm;
  varying vec2 vUv;
  void main() {
    vWorldPos = aPos;
    vWorldNorm = normalize(aNorm);
    vUv = aUv;
    gl_Position = uVP * vec4(aPos, 1.0);
  }
`;

const BEAM_FS = `
  precision mediump float;
  uniform vec3 uCamPos;
  uniform vec3 uColor;
  uniform vec3 uAccent;
  uniform float uTime;
  varying vec3 vWorldPos;
  varying vec3 vWorldNorm;
  varying vec2 vUv;
  void main() {
    vec3 V = normalize(uCamPos - vWorldPos);
    float edgeFade = pow(clamp(sin(vUv.x * 3.14159265), 0.0, 1.0), 2.2);
    float lenFade = (1.0 - smoothstep(0.0, 0.98, vUv.y)) * smoothstep(0.0, 0.08, vUv.y);
    float viewFade = pow(abs(dot(normalize(vWorldNorm), V)), 0.65);
    float streak = 0.78 + 0.22 * sin(vUv.x * 18.0 + uTime * 0.45 + vUv.y * 5.0);
    float a = edgeFade * lenFade * viewFade * streak * 0.26;
    if (a < 0.004) discard;
    vec3 col = mix(uColor, uAccent, 0.16 + vUv.y * 0.14);
    gl_FragColor = vec4(col, a);
  }
`;

const SHOCK_VS = `
  attribute vec3 aPos;
  attribute vec2 aUv;
  uniform mat4 uModel;
  uniform mat4 uVP;
  varying vec2 vUv;
  void main() {
    vUv = aUv;
    gl_Position = uVP * uModel * vec4(aPos, 1.0);
  }
`;

const SHOCK_FS = `
  precision mediump float;
  uniform vec3 uColor;
  uniform vec3 uAccent;
  uniform float uProgress;
  varying vec2 vUv;
  void main() {
    // Sharp bright leading crest near v=0.65, fading downward at edges & over time
    float crest = exp(-pow((vUv.y - 0.66) * 4.2, 2.0));
    float ripple = 0.78 + 0.22 * sin(vUv.x * 37.7 + uProgress * 12.0);
    float fade = (1.0 - smoothstep(0.0, 1.0, uProgress));
    float a = crest * ripple * fade * 0.78;
    if (a < 0.008) discard;
    vec3 col = mix(uColor, uAccent, 0.35 + (1.0 - vUv.y) * 0.35);
    gl_FragColor = vec4(col, a);
  }
`;

const PT_VS = `
  attribute vec3 aPos;
  attribute float aSize;
  attribute float aAlpha;
  uniform mat4 uVP;
  varying float vAlpha;
  void main() {
    vec4 clip = uVP * vec4(aPos, 1.0);
    gl_Position = clip;
    gl_PointSize = clamp(aSize / max(1.0, clip.w * 0.24), 1.5, 22.0);
    vAlpha = aAlpha;
  }
`;

const PT_FS = `
  precision mediump float;
  uniform vec3 uColor;
  varying float vAlpha;
  void main() {
    vec2 c = gl_PointCoord - vec2(0.5);
    float d = length(c) * 2.0;
    float a = pow(clamp(1.0 - d, 0.0, 1.0), 1.8) * vAlpha;
    if (a < 0.01) discard;
    gl_FragColor = vec4(uColor, a);
  }
`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    console.warn('[cinematicDice3D] Shader compile error:', gl.getShaderInfoLog(sh));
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
    console.warn('[cinematicDice3D] Program link error:', gl.getProgramInfoLog(prog));
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

function uploadAtlasTexture(gl, canvasEl, repeat = false) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvasEl);
  const pot = isPowerOfTwo(canvasEl.width) && isPowerOfTwo(canvasEl.height);
  const wrap = repeat && pot ? gl.REPEAT : gl.CLAMP_TO_EDGE;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  if (pot) {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
  } else {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  }
  return tex;
}

function makeBuf(gl, data, target = gl.ARRAY_BUFFER, usage = gl.STATIC_DRAW) {
  const b = gl.createBuffer();
  gl.bindBuffer(target, b);
  gl.bufferData(target, data, usage);
  return b;
}

function uploadSculptBatch(gl, buffers) {
  return {
    posBuf: makeBuf(gl, buffers.positions),
    normBuf: makeBuf(gl, buffers.normals),
    aoBuf: makeBuf(gl, buffers.aos),
    matBuf: makeBuf(gl, buffers.mats),
    idxBuf: makeBuf(gl, buffers.indices, gl.ELEMENT_ARRAY_BUFFER),
    count: buffers.indexCount,
  };
}

function mat4FromPosRotY(pos, rotY = 0) {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  return new Float32Array([
    c, 0, -s, 0,
    0, 1, 0, 0,
    s, 0, c, 0,
    pos[0], pos[1], pos[2], 1,
  ]);
}

function initSharedGL() {
  if (sharedGL) return sharedGL;
  if (typeof document === 'undefined') return null;

  const canvas = document.createElement('canvas');
  canvas.className = 'cinema-3d-canvas';
  const gl = canvas.getContext('webgl', { alpha: false, antialias: true });
  if (!gl) return null;

  const dieProgram = createProgram(gl, DIE_VS, DIE_FS);
  const statueProgram = createProgram(gl, STATUE_VS, STATUE_FS);
  const floorProgram = createProgram(gl, FLOOR_VS, FLOOR_FS);
  const wallProgram = createProgram(gl, WALL_VS, WALL_FS);
  const beamProgram = createProgram(gl, BEAM_VS, BEAM_FS);
  const shockProgram = createProgram(gl, SHOCK_VS, SHOCK_FS);
  const ptProgram = createProgram(gl, PT_VS, PT_FS);
  if (!dieProgram || !statueProgram || !floorProgram || !wallProgram || !beamProgram || !shockProgram || !ptProgram) {
    return null;
  }

  // Grand honed marble floor quad covering entire Pantheon corridor
  const floorPos = makeBuf(gl, new Float32Array([
    -24, 0, -26,  24, 0, -26,  24, 0, 16,
    -24, 0, -26,  24, 0, 16,  -24, 0, 16,
  ]));
  const floorUv = makeBuf(gl, new Float32Array([
    0, 0,  8, 0,  8, 7,
    0, 0,  8, 7,  0, 7,
  ]));
  const marbleTexCache = new Map();

  // Monumental cathedral Rose Oculus wall quad at z = -23.5 (exact 2:1 = 44x22)
  const wallPos = makeBuf(gl, new Float32Array([
    -22, -1.0, -23.5,  22, -1.0, -23.5,  22, 21.0, -23.5,
    -22, -1.0, -23.5,  22, 21.0, -23.5,  -22, 21.0, -23.5,
  ]));
  const wallUv = makeBuf(gl, new Float32Array([
    0, 1,  1, 1,  1, 0,
    0, 1,  1, 0,  0, 0,
  ]));

  // Upload 6 TRPG class archetype statues + Gothic architecture
  const statueEntries = buildPantheonStatues().map((s) => ({
    id: s.id,
    label: s.label,
    model: mat4FromPosRotY(s.pos, s.rotY),
    gpu: uploadSculptBatch(gl, s.buffers),
  }));
  const archGpu = uploadSculptBatch(gl, buildCathedralArchitecture());

  // Upload 3D volumetric god-ray light shafts
  const beamCpu = buildLightShafts();
  const beamGpu = {
    posBuf: makeBuf(gl, beamCpu.positions),
    normBuf: makeBuf(gl, beamCpu.normals),
    uvBuf: makeBuf(gl, beamCpu.uvs),
    idxBuf: makeBuf(gl, beamCpu.indices, gl.ELEMENT_ARRAY_BUFFER),
    count: beamCpu.count,
  };

  // Upload 3D expanding ground-impact shockwave collar mesh
  const shockCpu = buildShockwaveMesh();
  const shockGpu = {
    posBuf: makeBuf(gl, shockCpu.positions),
    uvBuf: makeBuf(gl, shockCpu.uvs),
    idxBuf: makeBuf(gl, shockCpu.indices, gl.ELEMENT_ARRAY_BUFFER),
    count: shockCpu.count,
  };

  const MAX_PTS = 160;
  const ptPosBuf = makeBuf(gl, new Float32Array(MAX_PTS * 3), gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
  const ptSizeBuf = makeBuf(gl, new Float32Array(MAX_PTS), gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
  const ptAlphaBuf = makeBuf(gl, new Float32Array(MAX_PTS), gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);

  sharedGL = {
    canvas,
    gl,
    MAX_PTS,
    dieProgram,
    statueProgram,
    floorProgram,
    wallProgram,
    beamProgram,
    shockProgram,
    ptProgram,
    floorPos,
    floorUv,
    marbleTexCache,
    wallPos,
    wallUv,
    wallTexCache: new Map(),
    statueEntries,
    archGpu,
    archModel: mat4FromPosRotY([0, 0, 0], 0),
    beamGpu,
    shockGpu,
    ptPosBuf,
    ptSizeBuf,
    ptAlphaBuf,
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
      uFogColor: gl.getUniformLocation(dieProgram, 'uFogColor'),
      uDim: gl.getUniformLocation(dieProgram, 'uDim'),
      uFlash: gl.getUniformLocation(dieProgram, 'uFlash'),
      uTime: gl.getUniformLocation(dieProgram, 'uTime'),
    },
    statueLocs: {
      aPos: gl.getAttribLocation(statueProgram, 'aPos'),
      aNorm: gl.getAttribLocation(statueProgram, 'aNorm'),
      aAo: gl.getAttribLocation(statueProgram, 'aAo'),
      aMat: gl.getAttribLocation(statueProgram, 'aMat'),
      uModel: gl.getUniformLocation(statueProgram, 'uModel'),
      uVP: gl.getUniformLocation(statueProgram, 'uVP'),
      uCamPos: gl.getUniformLocation(statueProgram, 'uCamPos'),
      uAccent: gl.getUniformLocation(statueProgram, 'uAccent'),
      uFogColor: gl.getUniformLocation(statueProgram, 'uFogColor'),
      uTime: gl.getUniformLocation(statueProgram, 'uTime'),
    },
    floorLocs: {
      aPos: gl.getAttribLocation(floorProgram, 'aPos'),
      aUv: gl.getAttribLocation(floorProgram, 'aUv'),
      uVP: gl.getUniformLocation(floorProgram, 'uVP'),
      uMarbleTex: gl.getUniformLocation(floorProgram, 'uMarbleTex'),
      uCamPos: gl.getUniformLocation(floorProgram, 'uCamPos'),
      uAccent: gl.getUniformLocation(floorProgram, 'uAccent'),
      uFogColor: gl.getUniformLocation(floorProgram, 'uFogColor'),
      uCount: gl.getUniformLocation(floorProgram, 'uCount'),
      uShadow0: gl.getUniformLocation(floorProgram, 'uShadow0'),
      uShadow1: gl.getUniformLocation(floorProgram, 'uShadow1'),
      uShadow2: gl.getUniformLocation(floorProgram, 'uShadow2'),
      uShadow3: gl.getUniformLocation(floorProgram, 'uShadow3'),
      uWavePos: gl.getUniformLocation(floorProgram, 'uWavePos'),
      uWaveTime: gl.getUniformLocation(floorProgram, 'uWaveTime'),
      uWaveStrength: gl.getUniformLocation(floorProgram, 'uWaveStrength'),
      uRingPosX: gl.getUniformLocation(floorProgram, 'uRingPosX'),
      uRingPosZ: gl.getUniformLocation(floorProgram, 'uRingPosZ'),
      uRingTime: gl.getUniformLocation(floorProgram, 'uRingTime'),
    },
    wallLocs: {
      aPos: gl.getAttribLocation(wallProgram, 'aPos'),
      aUv: gl.getAttribLocation(wallProgram, 'aUv'),
      uVP: gl.getUniformLocation(wallProgram, 'uVP'),
      uTex: gl.getUniformLocation(wallProgram, 'uTex'),
      uPulse: gl.getUniformLocation(wallProgram, 'uPulse'),
    },
    beamLocs: {
      aPos: gl.getAttribLocation(beamProgram, 'aPos'),
      aNorm: gl.getAttribLocation(beamProgram, 'aNorm'),
      aUv: gl.getAttribLocation(beamProgram, 'aUv'),
      uVP: gl.getUniformLocation(beamProgram, 'uVP'),
      uCamPos: gl.getUniformLocation(beamProgram, 'uCamPos'),
      uColor: gl.getUniformLocation(beamProgram, 'uColor'),
      uAccent: gl.getUniformLocation(beamProgram, 'uAccent'),
      uTime: gl.getUniformLocation(beamProgram, 'uTime'),
    },
    shockLocs: {
      aPos: gl.getAttribLocation(shockProgram, 'aPos'),
      aUv: gl.getAttribLocation(shockProgram, 'aUv'),
      uModel: gl.getUniformLocation(shockProgram, 'uModel'),
      uVP: gl.getUniformLocation(shockProgram, 'uVP'),
      uColor: gl.getUniformLocation(shockProgram, 'uColor'),
      uAccent: gl.getUniformLocation(shockProgram, 'uAccent'),
      uProgress: gl.getUniformLocation(shockProgram, 'uProgress'),
    },
    ptLocs: {
      aPos: gl.getAttribLocation(ptProgram, 'aPos'),
      aSize: gl.getAttribLocation(ptProgram, 'aSize'),
      aAlpha: gl.getAttribLocation(ptProgram, 'aAlpha'),
      uVP: gl.getUniformLocation(ptProgram, 'uVP'),
      uColor: gl.getUniformLocation(ptProgram, 'uColor'),
    },
  };
  return sharedGL;
}

function getOrBuildMarbleTex(ctx, theme) {
  const key = theme?.key || 'DEFAULT';
  if (ctx.marbleTexCache.has(key)) return ctx.marbleTexCache.get(key);
  const tex = uploadAtlasTexture(ctx.gl, createMarbleFloorCanvas(theme), true);
  ctx.marbleTexCache.set(key, tex);
  return tex;
}

function getOrBuildWallTex(ctx, theme) {
  const key = theme?.key || 'DEFAULT';
  if (ctx.wallTexCache.has(key)) return ctx.wallTexCache.get(key);
  const tex = uploadAtlasTexture(ctx.gl, createPantheonBackdropCanvas(theme), false);
  ctx.wallTexCache.set(key, tex);
  return tex;
}

function getOrBuildGLMesh(ctx, sides) {
  const s = normalizeSideKey(sides);
  if (ctx.meshCache.has(s)) return ctx.meshCache.get(s);
  const { gl } = ctx;
  const cpu = buildDieMesh(s);
  const entry = {
    cpu,
    posBuf: makeBuf(gl, cpu.positions),
    normBuf: makeBuf(gl, cpu.normals),
    uvBuf: makeBuf(gl, cpu.uvs),
    idxBuf: makeBuf(gl, cpu.indices, gl.ELEMENT_ARRAY_BUFFER),
    count: cpu.indices.length,
  };
  ctx.meshCache.set(s, entry);
  return entry;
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
function lerpVec(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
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
// 10s+ ARCANE-INSPIRED MULTI-CAMERA PANTHEON CUTSCENE ORCHESTRATOR
// ============================================================================
export function playCinematicDice3D(opts = {}) {
  const ctx = initSharedGL();
  if (!ctx) return null;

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
  const wallTex = getOrBuildWallTex(ctx, theme);
  const marbleTex = getOrBuildMarbleTex(ctx, theme);
  const { gl } = ctx;
  const rimRgb = hexToRgbNorm(theme?.primary || '#f6cf6b');

  // Overlay DOM (100% opaque cathedral obsidian backdrop)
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
    <div class="cinema-stage-wrap" id="cinemaStageWrap"></div>
    <div class="cinema-vignette"></div>
    <div class="cinema-cut-flash" id="cinemaCutFlash"></div>
    <div class="cinema-impact-flash" id="cinemaImpactFlash"></div>
    <div class="cinema-letterbox top"></div>
    <div class="cinema-hud-top">
      <span class="impact-actor-badge">${esc(badgeText)}</span>
      <span class="impact-actor-name">${esc(actorName)}</span>
      <span class="impact-move-title">${esc(title)}</span>
      <span class="cinema-die-counter" id="cinemaDieCounter">PANTHEON</span>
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
  const cutFlashEl = overlay.querySelector('#cinemaCutFlash');
  const impactFlashEl = overlay.querySelector('#cinemaImpactFlash');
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

  // Build POT dice texture atlases
  const ownedTextures = [];
  const sharedTex = isCustomFace ? null : uploadAtlasTexture(gl, createDieAtlasCanvas(glMesh.cpu, theme, null), false);
  if (sharedTex) ownedTextures.push(sharedTex);

  // Arcane-paced 10s+ cutscene schedule
  const N = Math.max(1, diceList.length);
  const introMs = N === 1 ? 2200 : (N === 2 ? 1800 : 1400);
  const dieDurations = N === 1
    ? [9400]
    : N === 2
      ? [7200, 5600]
      : N === 3
        ? [5600, 4000, 4000]
        : diceList.map((_, i) => (i === 0 ? 4800 : 3200));

  const dieStartMs = [];
  let cursor = introMs;
  for (let i = 0; i < N; i += 1) {
    dieStartMs.push(cursor);
    cursor += dieDurations[i];
  }
  const finaleStartMs = cursor;

  const dieScale = N >= 4 ? 0.84 : 0.92;
  const spacing = N >= 4 ? 2.45 : (N === 3 ? 2.85 : 3.2);
  const baseSeed = Math.floor(Date.now() % 100000) + 17;

  const dieStates = diceList.map((d, idx) => {
    const sideSign = idx % 2 === 0 ? -1 : 1;
    const sim = simulateDiePhysics(glMesh.cpu, d.value, baseSeed + idx * 3571, { sideSign });
    const tex = isCustomFace ? uploadAtlasTexture(gl, createDieAtlasCanvas(glMesh.cpu, theme, d.value), false) : sharedTex;
    if (isCustomFace && tex) ownedTextures.push(tex);
    const dockX = (idx - (N - 1) * 0.5) * spacing;
    const dockZ = -0.25;
    return {
      idx,
      sideSign,
      value: d.value,
      kept: d.kept !== false,
      tex,
      sim,
      impactFired: sim.impacts.map(() => false),
      slowMoFired: false,
      locked: false,
      flash: 0,
      dockX,
      dockZ,
      visible: false,
      pos: [sim.frames[0].pos[0] * dieScale + dockX, sim.frames[0].pos[1] * dieScale, sim.frames[0].pos[2] * dieScale + dockZ],
      quat: sim.frames[0].quat,
    };
  });

  // 110 backlit floating gold/ash dust motes suspended in the cathedral god-rays
  const dustRng = makeRng(baseSeed + 888);
  const motes = Array.from({ length: 110 }, () => ({
    x: (dustRng() - 0.5) * 18,
    y: 0.4 + dustRng() * 10.1,
    z: -18.0 + dustRng() * 24.0,
    vx: (dustRng() - 0.5) * 0.16,
    vy: 0.05 + dustRng() * 0.12,
    size: 5 + dustRng() * 10,
    phase: dustRng() * Math.PI * 2,
  }));
  const sparks = [];

  const spawnImpactSparks = (pos, count = 44, strength = 1.0) => {
    const srng = makeRng(Math.floor(Math.random() * 99999) + 11);
    for (let i = 0; i < count; i += 1) {
      if (sparks.length >= 50) sparks.shift();
      const ang = srng() * Math.PI * 2;
      const spd = (1.6 + srng() * 3.8) * Math.min(1.45, Math.max(0.65, strength));
      sparks.push({
        x: pos[0],
        y: 0.08,
        z: pos[2],
        vx: Math.cos(ang) * spd,
        vy: 1.1 + srng() * 2.8,
        vz: Math.sin(ang) * spd,
        age: 0,
        life: 0.72 + srng() * 0.65,
        size: 6 + srng() * 11,
      });
    }
  };

  let wavePos = [0, 0, 0];
  let waveStartMs = -9999;
  let waveStrength = 1.0;
  let shock3DPos = [0, 0, 0];
  let shock3DStartMs = -9999;
  let ringPos = [0, 0, 0];
  let ringStartMs = -9999;
  let lastCutId = '';
  let finaleFired = false;
  let finished = false;
  let rafId = null;
  let lastNow = performance.now();
  const startMs = lastNow;
  const timers = [];

  playCinemaIntroWhoosh(theme?.key);
  requestAnimationFrame(() => overlay.classList.add('entered'));

  const flashCut = () => {
    if (!cutFlashEl) return;
    cutFlashEl.classList.remove('active');
    void cutFlashEl.offsetWidth;
    cutFlashEl.classList.add('active');
  };

  const flashImpact = () => {
    if (!impactFlashEl) return;
    impactFlashEl.classList.remove('active');
    void impactFlashEl.offsetWidth;
    impactFlashEl.classList.add('active');
  };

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

  // Strictly monotonic time-dilation curve with dramatic first-impact slow-mo hitstop
  const mapLocalTToSim = (localT, sim) => {
    const tImp = Math.max(0.05, Math.min(sim.totalSimTime, sim.firstBounceT));
    const tHitEnd = Math.min(sim.totalSimTime, tImp + 0.04);
    const tEnd = sim.totalSimTime;
    if (localT < 0.18) return (tImp * 0.36) * (localT / 0.18);
    if (localT < 0.34) return tImp * (0.36 + 0.26 * ((localT - 0.18) / 0.16));
    if (localT < 0.53) return tImp * (0.62 + 0.22 * ((localT - 0.34) / 0.19));
    if (localT < 0.64) return tImp * (0.84 + 0.11 * ((localT - 0.53) / 0.11));
    if (localT < 0.68) return tImp * (0.95 + 0.05 * ((localT - 0.64) / 0.04));
    if (localT < 0.73) return tImp + (tHitEnd - tImp) * ((localT - 0.68) / 0.05); // Slow-mo hitstop
    if (localT < 0.84) return tHitEnd + (tEnd - tHitEnd) * easeOutCubic((localT - 0.73) / 0.11);
    return tEnd;
  };

  const drawSculptBatch = (gpu, model) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.posBuf);
    gl.vertexAttribPointer(ctx.statueLocs.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.normBuf);
    gl.vertexAttribPointer(ctx.statueLocs.aNorm, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.aoBuf);
    gl.vertexAttribPointer(ctx.statueLocs.aAo, 1, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.matBuf);
    gl.vertexAttribPointer(ctx.statueLocs.aMat, 1, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gpu.idxBuf);
    gl.uniformMatrix4fv(ctx.statueLocs.uModel, false, model);
    gl.drawElements(gl.TRIANGLES, gpu.count, gl.UNSIGNED_SHORT, 0);
  };

  const ptPositions = new Float32Array(ctx.MAX_PTS * 3);
  const ptSizes = new Float32Array(ctx.MAX_PTS);
  const ptAlphas = new Float32Array(ctx.MAX_PTS);

  const renderFrame = (nowMs) => {
    if (finished) return;
    const dtSec = Math.min(0.05, Math.max(0.001, (nowMs - lastNow) / 1000));
    lastNow = nowMs;
    const elapsed = nowMs - startMs;
    const sec = elapsed / 1000;
    const pulse = Math.sin(sec * 1.45) * 0.5 + 0.5;

    const inIntro = elapsed < introMs;
    const inFinale = elapsed >= finaleStartMs;
    let activeIdx = 0;
    if (!inIntro && !inFinale) {
      for (let i = 0; i < N; i += 1) {
        if (elapsed >= dieStartMs[i]) activeIdx = i;
      }
    }

    if (counterEl) {
      counterEl.textContent = inIntro ? 'PANTHEON' : (inFinale ? 'TOTAL' : `DIE ${activeIdx + 1} / ${N}`);
    }

    let camEye = [-2.8, 3.4, 2.2];
    let camTarget = [0, 5.2, -14.5];
    let fovDeg = 45;
    let curCutId = inIntro ? 'intro' : (inFinale ? 'finale' : `${activeIdx}_init`);

    if (inIntro) {
      // Shot 0: Arcane Opening Statue Orbit
      const u = easeInOutCubic(clamp(elapsed / Math.max(1, introMs), 0, 1));
      camEye = lerpVec([-2.8, 3.4, 2.2], [1.8, 4.2, -1.8], u);
      camTarget = lerpVec([0, 5.0, -14.5], [0, 5.4, -15.5], u);
      fovDeg = 45;
    }

    const activeShadows = [];
    for (let i = 0; i < N; i += 1) {
      const d = dieStates[i];
      const dieStart = dieStartMs[i];
      const dieDur = dieDurations[i];
      const localT = (elapsed - dieStart) / dieDur;
      if (inIntro || localT < 0) {
        d.visible = false;
        continue;
      }
      d.visible = true;

      const tSim = mapLocalTToSim(clamp(localT, 0, 1), d.sim);
      const sample = samplePhysicsAt(d.sim, tSim);
      d.pos = [sample.pos[0] * dieScale + d.dockX, sample.pos[1] * dieScale, sample.pos[2] * dieScale + d.dockZ];
      d.quat = sample.quat;

      // Trigger first ground-impact shockwave (k===0) & secondary stone bounces (k>=1)
      for (let k = 0; k < d.sim.impacts.length; k += 1) {
        const imp = d.sim.impacts[k];
        if (!d.impactFired[k] && tSim >= imp.tSim) {
          d.impactFired[k] = true;
          const impW = [imp.pos[0] * dieScale + d.dockX, 0.06, imp.pos[2] * dieScale + d.dockZ];
          if (k === 0) {
            playCinemaGroundShockwave(theme?.key);
            wavePos = [impW[0], 0, impW[2]];
            waveStartMs = elapsed;
            waveStrength = clamp(imp.impulse / 3.2, 0.85, 1.35);
            shock3DPos = [impW[0], 0, impW[2]];
            shock3DStartMs = elapsed;
            spawnImpactSparks(impW, 44, 1.25);
            flashImpact();
          } else {
            const intensity = clamp(imp.impulse / 3.6, 0.28, 0.95);
            playCinemaDieBounce(intensity, theme?.key);
            spawnImpactSparks(impW, 10, intensity * 0.7);
          }
        }
      }

      if (!inFinale && i === activeIdx) {
        const sgn = d.sideSign;
        if (localT < 0.18) {
          // Cut 1: Wide Monumental Hall Shot ("멀리서 동상들과 함께")
          curCutId = `${i}_c1`;
          const u = localT / 0.18;
          camEye = lerpVec([sgn * 3.8, 3.4, 7.6], [sgn * 2.4, 3.9, 5.8], u);
          camTarget = [d.pos[0] * 0.45, Math.max(2.6, d.pos[1] * 0.85), d.pos[2] * 0.65 - 2.0];
          fovDeg = 45;
        } else if (localT < 0.34) {
          // Cut 2: Statue Foreground Framing (clear of shoulder clipping!)
          curCutId = `${i}_c2`;
          const u = (localT - 0.18) / 0.16;
          camEye = lerpVec([sgn * 2.3, 2.7, 0.6], [sgn * 1.5, 3.2, -1.0], u);
          camTarget = lerpVec([-sgn * 2.4, 4.7, -8.8], [d.pos[0], Math.max(2.6, d.pos[1]), d.pos[2]], 0.56);
          fovDeg = 44;
        } else if (localT < 0.53) {
          // Cut 3: Worm's-Eye Backlit Light-Shaft Transit (full die + circular Rose Oculus + god-rays)
          curCutId = `${i}_c3`;
          if (!d.slowMoFired) {
            d.slowMoFired = true;
            playCinemaSlowMoSwell(theme?.key);
          }
          const u = (localT - 0.34) / 0.19;
          camEye = [d.pos[0] - sgn * 2.4, 0.58 + u * 0.25, d.pos[2] + 6.5 - u * 0.5];
          camTarget = [d.pos[0] * 0.72, d.pos[1] + 1.15, d.pos[2] - 2.2];
          fovDeg = 50;
        } else if (localT < 0.64) {
          // Cut 4: Tight Tumbling Close-Up (full beveled die cleanly framed)
          curCutId = `${i}_c4`;
          camEye = [d.pos[0] + sgn * 2.65, d.pos[1] + 0.95, d.pos[2] + 3.95];
          camTarget = [d.pos[0], d.pos[1], d.pos[2]];
          fovDeg = 38;
        } else if (localT < 0.84) {
          // Cut 5: First-Impact Ground Close-Up & Kinetic Shockwave (full die + ripples + 3D wave ring)
          curCutId = `${i}_c5`;
          const imp0 = d.sim.firstImpactPos;
          const impWorld = [imp0[0] * dieScale + d.dockX, 0.28, imp0[2] * dieScale + d.dockZ];
          const macroEye = [impWorld[0] - sgn * 3.1, 0.98, impWorld[2] + 3.85];
          const pullEye = [d.pos[0] - sgn * 3.5, 2.55, d.pos[2] + 5.1];
          const pullU = easeInOutCubic(clamp((localT - 0.72) / 0.12, 0, 1));
          camEye = lerpVec(macroEye, pullEye, pullU);
          camTarget = lerpVec([impWorld[0], 0.62, impWorld[2]], [d.pos[0], Math.max(0.55, d.pos[1] * 0.85), d.pos[2]], pullU);
          fovDeg = 38 + pullU * 4;

          // Damped impact camera shake right after contact
          const shockAge = Math.max(0, (elapsed - waveStartMs) / 1000);
          if (waveStartMs > 0 && shockAge < 0.8) {
            const shakeAmp = 0.14 * Math.exp(-shockAge * 7.5);
            const sx = Math.sin(shockAge * 68.0) * shakeAmp;
            const sy = Math.cos(shockAge * 54.0) * shakeAmp * 0.8;
            camEye = [camEye[0] + sx, Math.max(0.32, camEye[1] + sy), camEye[2]];
            camTarget = [camTarget[0] + sx * 0.5, camTarget[1] + sy * 0.5, camTarget[2]];
          }
        } else {
          // Cut 6: Overhead Hero Face Reveal
          curCutId = `${i}_c6`;
          const u = (localT - 0.84) / 0.16;
          const off = lerpVec([0.0, 7.6, 3.8], [0.0, 6.9, 3.2], easeOutCubic(u));
          camEye = [d.dockX + off[0], off[1], d.dockZ + off[2]];
          camTarget = [d.dockX, d.sim.finalPos[1] * dieScale * 0.65, d.dockZ + 0.25];
          fovDeg = 40;
        }
      }

      if (localT >= 0.84) {
        if (!d.locked) {
          d.locked = true;
          ringPos = [d.dockX, 0, d.dockZ];
          ringStartMs = elapsed;
          addTallyChip(d);
          playDieStop(i, isCombat, theme?.key);
        }
        const lockAge = localT - 0.84;
        d.flash = Math.max(0, 1 - lockAge / 0.08) * 0.78;
        d.pos = [d.dockX, d.sim.finalPos[1] * dieScale, d.dockZ];
        d.quat = d.sim.finalQuat;
      } else {
        d.flash = 0;
      }

      activeShadows.push([d.pos[0], d.pos[2], Math.max(0, d.pos[1] - glMesh.cpu.restY * dieScale), (effSides === 20 ? 1.15 : 1.05) * dieScale]);
    }

    if (inFinale) {
      const finAge = (elapsed - finaleStartMs) / 1000;
      const wideZ = Math.max(9.6, 6.4 + N * 1.5);
      camEye = [Math.sin(finAge * 0.55) * 2.2, 4.35, wideZ];
      camTarget = [0, 1.35, -2.4];
      fovDeg = 44;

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

    if (curCutId !== lastCutId && lastCutId !== '') {
      flashCut();
    }
    lastCutId = curCutId;

    // Update ambient cathedral dust motes & impact sparks
    let ptCount = 0;
    for (const m of motes) {
      m.x += m.vx * dtSec;
      m.y += m.vy * dtSec;
      if (m.y > 10.6) m.y = 0.4;
      if (m.x > 9.0) m.x = -9.0;
      if (m.x < -9.0) m.x = 9.0;
      if (ptCount < ctx.MAX_PTS) {
        ptPositions[ptCount * 3] = m.x;
        ptPositions[ptCount * 3 + 1] = m.y;
        ptPositions[ptCount * 3 + 2] = m.z;
        ptSizes[ptCount] = m.size;
        ptAlphas[ptCount] = 0.16 + 0.22 * Math.sin(sec * 1.4 + m.phase);
        ptCount += 1;
      }
    }
    for (let si = sparks.length - 1; si >= 0; si -= 1) {
      const sp = sparks[si];
      sp.age += dtSec;
      if (sp.age >= sp.life) { sparks.splice(si, 1); continue; }
      sp.vy -= 4.8 * dtSec; // slightly slower floaty slow-mo debris arc
      sp.x += sp.vx * dtSec;
      sp.y = Math.max(0.03, sp.y + sp.vy * dtSec);
      sp.z += sp.vz * dtSec;
      if (ptCount < ctx.MAX_PTS) {
        ptPositions[ptCount * 3] = sp.x;
        ptPositions[ptCount * 3 + 1] = sp.y;
        ptPositions[ptCount * 3 + 2] = sp.z;
        ptSizes[ptCount] = sp.size * (1 - sp.age / sp.life);
        ptAlphas[ptCount] = (1 - sp.age / sp.life) * 0.92;
        ptCount += 1;
      }
    }

    // ---- RENDER 3D GOTHIC PANTHEON SCENE ----
    const aspect = ctx.canvas.width / Math.max(1, ctx.canvas.height);
    const vp = mat4Mul(mat4Perspective((fovDeg * Math.PI) / 180, aspect, 0.1, 90), mat4LookAt(camEye, camTarget, [0, 1, 0]));

    gl.clearColor(FOG_COL[0], FOG_COL[1], FOG_COL[2], 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);

    // 1. Opaque: Cathedral Rose Oculus Backdrop Wall
    gl.useProgram(ctx.wallProgram);
    useAttribLayout(gl, [ctx.wallLocs.aPos, ctx.wallLocs.aUv]);
    gl.bindBuffer(gl.ARRAY_BUFFER, ctx.wallPos);
    gl.vertexAttribPointer(ctx.wallLocs.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, ctx.wallUv);
    gl.vertexAttribPointer(ctx.wallLocs.aUv, 2, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(ctx.wallLocs.uVP, false, vp);
    gl.uniform1f(ctx.wallLocs.uPulse, pulse);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, wallTex);
    gl.uniform1i(ctx.wallLocs.uTex, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 2. Opaque: Honed Dark Marble Floor + Bronze Astrolabe + Multi-Ripple Shockwave
    gl.useProgram(ctx.floorProgram);
    useAttribLayout(gl, [ctx.floorLocs.aPos, ctx.floorLocs.aUv]);
    gl.bindBuffer(gl.ARRAY_BUFFER, ctx.floorPos);
    gl.vertexAttribPointer(ctx.floorLocs.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, ctx.floorUv);
    gl.vertexAttribPointer(ctx.floorLocs.aUv, 2, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(ctx.floorLocs.uVP, false, vp);
    gl.uniform3f(ctx.floorLocs.uCamPos, camEye[0], camEye[1], camEye[2]);
    gl.uniform3f(ctx.floorLocs.uAccent, rimRgb[0], rimRgb[1], rimRgb[2]);
    gl.uniform3f(ctx.floorLocs.uFogColor, FOG_COL[0], FOG_COL[1], FOG_COL[2]);
    gl.uniform1i(ctx.floorLocs.uCount, Math.min(4, activeShadows.length));
    for (let sIdx = 0; sIdx < 4; sIdx += 1) {
      const sh = activeShadows[sIdx] || [99, 99, 0, 1];
      gl.uniform4f(ctx.floorLocs[`uShadow${sIdx}`], sh[0], sh[1], sh[2], sh[3]);
    }
    const waveSec = (elapsed - waveStartMs) / 1000;
    gl.uniform3f(ctx.floorLocs.uWavePos, wavePos[0], wavePos[1], wavePos[2]);
    gl.uniform1f(ctx.floorLocs.uWaveTime, waveStartMs > 0 ? clamp(waveSec, 0, 2.0) : -1.0);
    gl.uniform1f(ctx.floorLocs.uWaveStrength, waveStrength);
    const ringT = clamp((elapsed - ringStartMs) / 760, 0, 1.2);
    gl.uniform1f(ctx.floorLocs.uRingPosX, ringPos[0]);
    gl.uniform1f(ctx.floorLocs.uRingPosZ, ringPos[2]);
    gl.uniform1f(ctx.floorLocs.uRingTime, ringStartMs > 0 ? ringT : -1.0);
    gl.bindTexture(gl.TEXTURE_2D, marbleTex);
    gl.uniform1i(ctx.floorLocs.uMarbleTex, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 3. Opaque: Cathedral Fluted Columns, Gothic Vault Arches & 6 TRPG Class Statues
    gl.useProgram(ctx.statueProgram);
    useAttribLayout(gl, [ctx.statueLocs.aPos, ctx.statueLocs.aNorm, ctx.statueLocs.aAo, ctx.statueLocs.aMat]);
    gl.uniformMatrix4fv(ctx.statueLocs.uVP, false, vp);
    gl.uniform3f(ctx.statueLocs.uCamPos, camEye[0], camEye[1], camEye[2]);
    gl.uniform3f(ctx.statueLocs.uAccent, rimRgb[0], rimRgb[1], rimRgb[2]);
    gl.uniform3f(ctx.statueLocs.uFogColor, FOG_COL[0], FOG_COL[1], FOG_COL[2]);
    gl.uniform1f(ctx.statueLocs.uTime, sec);
    drawSculptBatch(ctx.archGpu, ctx.archModel);
    for (const sEntry of ctx.statueEntries) {
      drawSculptBatch(sEntry.gpu, sEntry.model);
    }

    // 4. Opaque: Realistic 3D Dice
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
    gl.uniform3f(ctx.dieLocs.uRimColor, rimRgb[0], rimRgb[1], rimRgb[2]);
    gl.uniform3f(ctx.dieLocs.uFogColor, FOG_COL[0], FOG_COL[1], FOG_COL[2]);
    gl.uniform1f(ctx.dieLocs.uTime, sec);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(ctx.dieLocs.uTex, 0);

    for (const d of dieStates) {
      if (!d.visible) continue;
      const model = mat4FromPosQuatScale(d.pos, d.quat, dieScale);
      gl.uniformMatrix4fv(ctx.dieLocs.uModel, false, model);
      gl.uniform1f(ctx.dieLocs.uDim, d.kept ? 1.0 : 0.44);
      gl.uniform1f(ctx.dieLocs.uFlash, d.flash);
      gl.bindTexture(gl.TEXTURE_2D, d.tex);
      gl.drawElements(gl.TRIANGLES, glMesh.count, gl.UNSIGNED_SHORT, 0);
    }

    // ---- TRANSLUCENT ADDITIVE PASSES ----
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);

    // 5. Additive: Volumetric 3D God-Ray Light Shafts
    gl.useProgram(ctx.beamProgram);
    useAttribLayout(gl, [ctx.beamLocs.aPos, ctx.beamLocs.aNorm, ctx.beamLocs.aUv]);
    gl.bindBuffer(gl.ARRAY_BUFFER, ctx.beamGpu.posBuf);
    gl.vertexAttribPointer(ctx.beamLocs.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, ctx.beamGpu.normBuf);
    gl.vertexAttribPointer(ctx.beamLocs.aNorm, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, ctx.beamGpu.uvBuf);
    gl.vertexAttribPointer(ctx.beamLocs.aUv, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ctx.beamGpu.idxBuf);
    gl.uniformMatrix4fv(ctx.beamLocs.uVP, false, vp);
    gl.uniform3f(ctx.beamLocs.uCamPos, camEye[0], camEye[1], camEye[2]);
    gl.uniform3f(ctx.beamLocs.uColor, 1.0, 0.84, 0.50);
    gl.uniform3f(ctx.beamLocs.uAccent, rimRgb[0], rimRgb[1], rimRgb[2]);
    gl.uniform1f(ctx.beamLocs.uTime, sec);
    gl.drawElements(gl.TRIANGLES, ctx.beamGpu.count, gl.UNSIGNED_SHORT, 0);

    // 6. Additive: 3D Expanding Ground-Impact Shockwave Ring Mesh
    const shockProg = (elapsed - shock3DStartMs) / 1150;
    if (shock3DStartMs > 0 && shockProg >= 0 && shockProg < 1.0) {
      const scXZ = 0.35 + easeOutCubic(shockProg) * 5.45;
      const scY = 0.55 + Math.sin(shockProg * Math.PI) * 0.95;
      gl.useProgram(ctx.shockProgram);
      useAttribLayout(gl, [ctx.shockLocs.aPos, ctx.shockLocs.aUv]);
      gl.bindBuffer(gl.ARRAY_BUFFER, ctx.shockGpu.posBuf);
      gl.vertexAttribPointer(ctx.shockLocs.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, ctx.shockGpu.uvBuf);
      gl.vertexAttribPointer(ctx.shockLocs.aUv, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ctx.shockGpu.idxBuf);
      gl.uniformMatrix4fv(ctx.shockLocs.uModel, false, mat4FromTRS([shock3DPos[0], 0.02, shock3DPos[2]], scXZ, scY, scXZ));
      gl.uniformMatrix4fv(ctx.shockLocs.uVP, false, vp);
      gl.uniform3f(ctx.shockLocs.uColor, 1.0, 0.88, 0.52);
      gl.uniform3f(ctx.shockLocs.uAccent, rimRgb[0], rimRgb[1], rimRgb[2]);
      gl.uniform1f(ctx.shockLocs.uProgress, shockProg);
      gl.drawElements(gl.TRIANGLES, ctx.shockGpu.count, gl.UNSIGNED_SHORT, 0);
    }

    // 7. Additive: Cathedral Dust Motes & Impact Sparks
    if (ptCount > 0) {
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
      gl.uniform3f(ctx.ptLocs.uColor, 1.0, 0.84, 0.48);
      gl.drawArrays(gl.POINTS, 0, ptCount);
    }

    gl.depthMask(true);
    gl.disable(gl.BLEND);

    rafId = requestAnimationFrame(renderFrame);
  };

  rafId = requestAnimationFrame(renderFrame);
  return { cancel: cleanup };
}

