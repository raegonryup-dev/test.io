// Self-contained zero-dependency WebGL 3D Cinematic Tavern Dice Engine (Strong Impact Mode)
// - Exact Power-of-Two (POT) procedural texture atlases so WebGL 1 mipmaps NEVER sample black
// - Real Newtonian 3D rigid-body physics with floor impulses, Coulomb friction & symmetry remapping
// - Independent opaque candlelit medieval tavern world (oak planks, backlit hearth window, tankard, candle, dust motes)
// - 4 dramatic hard camera cuts per die + sweeping master shot finale
// - Pure math/mesh/physics exports are Node-safe (no DOM access at module top-level)

import {
  playCinemaIntroWhoosh,
  playCinemaDieBounce,
  playCinemaSlowMoSwell,
  playDieStop,
  playOutcomeSound,
} from './soundFx.js?v=vtt12';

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

function runSinglePhysicsAttempt(mesh, hull, seed, targetYawOffset) {
  const rng = makeRng(seed);
  const dt = 1 / 120;
  const maxSteps = 340;
  const gravity = -15.5;
  const invM = 1.0;
  const invI = 1.45; // solid cube/polyhedron approx rotational inertia inverse
  const restitution = 0.44;
  const friction = 0.48;

  let pos = [3.1 + (rng() - 0.5) * 0.9, 4.5 + rng() * 0.6, -2.3 + (rng() - 0.5) * 0.8];
  let vel = [-2.25 + (rng() - 0.5) * 0.65, -0.9 - rng() * 0.6, 1.55 + (rng() - 0.5) * 0.6];
  let quat = quatFromAxisAngle([rng() - 0.5, rng() - 0.5, rng() - 0.5], rng() * Math.PI * 2);
  let angVel = [
    (rng() < 0.5 ? -1 : 1) * (5.8 + rng() * 3.8),
    (rng() < 0.5 ? -1 : 1) * (4.2 + rng() * 3.2),
    (rng() < 0.5 ? -1 : 1) * (5.4 + rng() * 3.8),
  ];

  const frames = [];
  const impacts = [];
  let lastImpactT = -1;
  let settledSteps = 0;

  for (let step = 0; step < maxSteps; step += 1) {
    const tSim = step * dt;
    frames.push({ tSim, pos: [pos[0], pos[1], pos[2]], quat: [quat[0], quat[1], quat[2], quat[3]] });

    // Integrate gravity & mild air drag
    vel[1] += gravity * dt;
    vel[0] *= 0.996;
    vel[1] *= 0.998;
    vel[2] *= 0.996;
    angVel[0] *= 0.995;
    angVel[1] *= 0.995;
    angVel[2] *= 0.995;

    pos[0] += vel[0] * dt;
    pos[1] += vel[1] * dt;
    pos[2] += vel[2] * dt;

    const wLen = vLen(angVel);
    if (wLen > 1e-5) {
      const dq = quatFromAxisAngle(vScale(angVel, 1 / wLen), wLen * dt);
      quat = quatNormalize(quatMul(dq, quat));
    }

    // Per-vertex rigid-body floor collision against y = 0 oak tabletop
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
      // Positional depenetration
      pos[1] -= minY;

      // Average contact radius vector for stable multi-point resting
      let maxJn = 0;
      const n = [0, 1, 0];
      const invCount = 1 / contacts.length;
      for (const r of contacts) {
        const vPoint = vAdd(vel, vCross(angVel, r));
        const vn = vDot(vPoint, n);
        if (vn >= 0) continue;

        const rCrossN = vCross(r, n);
        const effMassN = invM + invI * vDot(rCrossN, rCrossN);
        const effE = Math.abs(vn) > 1.15 ? restitution : 0.0;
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

      // Extra tabletop rolling resistance so dice settle cleanly instead of spinning forever
      vel[0] *= 0.94;
      vel[2] *= 0.94;
      angVel[0] *= 0.93;
      angVel[1] *= 0.92;
      angVel[2] *= 0.93;

      if (maxJn > 0.35 && tSim - lastImpactT >= 0.08) {
        lastImpactT = tSim;
        const avgR = contacts.reduce((a, b) => vAdd(a, b), [0, 0, 0]);
        const cPos = [pos[0] + avgR[0] * invCount, 0.04, pos[2] + avgR[2] * invCount];
        impacts.push({ tSim, impulse: maxJn, pos: cPos });
      }
    }

    // Gentle flat-face settling torque when slow near the table so dice rock cleanly onto a flat face
    const linSpd = vLen(vel);
    const angSpd = vLen(angVel);
    if (contacts.length > 0 && linSpd < 1.8 && angSpd < 3.6) {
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
        const pull = 28.0 * dt * Math.min(1, axisLen * 2.5);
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
 * Simulates real rigid-body throw, bounces, friction, and settling, then applies exact
 * local symmetry remapping + world-Y yaw alignment so the exact rolled face finishes straight UP.
 */
export function simulateDiePhysics(mesh, targetValue = 1, seed = 42) {
  const hull = getCollisionHull(mesh);
  const numVal = Number(targetValue);
  const fWanted = (Number.isFinite(numVal) && mesh.faces.find((f) => f.value === numVal)) || mesh.faces[0];

  let attempt = null;
  for (let tryIdx = 0; tryIdx < 6; tryIdx += 1) {
    const yawRng = makeRng(seed + tryIdx * 997);
    const yawOffset = (yawRng() - 0.5) * 0.28; // natural ±8° tabletop rest angle
    const cand = runSinglePhysicsAttempt(mesh, hull, seed + tryIdx * 7919, yawOffset);
    attempt = cand;
    if (cand.bestDot > 0.96) break;
  }

  const { frames, impacts, fLanded, targetYawOffset } = attempt;
  const qBaseLand = faceTargetQuaternion(fLanded, 0);
  const qBaseWant = faceTargetQuaternion(fWanted, 0);
  // Local body-frame symmetry rotation mapping fWanted onto fLanded's landing orientation
  const qRemap = quatNormalize(quatMul(quatConjugate(qBaseLand), qBaseWant));

  const lastFrame = frames[frames.length - 1];
  const endPos = lastFrame.pos;
  const qEndRemapped = quatNormalize(quatMul(lastFrame.quat, qRemap));
  const curUp = rotateVecByQuat(fWanted.up, qEndRemapped);
  // Desired upright vector points toward camera (-Z), which is atan2(0, -1) = PI
  const curYaw = Math.atan2(curUp[0], curUp[2]);
  const deltaYaw = (Math.PI + targetYawOffset) - curYaw;
  const qYawCorr = quatFromAxisAngle([0, 1, 0], deltaYaw);
  const qFinalExact = faceTargetQuaternion(fWanted, targetYawOffset);

  const cosY = Math.cos(deltaYaw);
  const sinY = Math.sin(deltaYaw);
  const rotXZ = (px, pz) => {
    const dx = px - endPos[0];
    const dz = pz - endPos[2];
    return [dx * cosY + dz * sinY, -dx * sinY + dz * cosY];
  };

  const remappedFrames = frames.map((fr, idx) => {
    const [rx, rz] = rotXZ(fr.pos[0], fr.pos[2]);
    let q = quatNormalize(quatMul(qYawCorr, quatMul(fr.quat, qRemap)));
    // Blend any tiny residual <2° tilt on the final settling frames onto exact flat rest
    const tailStart = Math.max(0, frames.length - 18);
    if (idx >= tailStart) {
      const bt = (idx - tailStart) / Math.max(1, frames.length - 1 - tailStart);
      q = quatSlerp(q, qFinalExact, bt * bt);
    }
    let y = fr.pos[1];
    if (mesh.sides === 4) {
      // Ensure non-centrosymmetric d4 never clips beneath the oak tabletop when face points up
      let minHullY = 0;
      for (const hv of hull) {
        const wy = y + rotateVecByQuat(hv, q)[1];
        if (wy < minHullY) minHullY = wy;
      }
      y -= minHullY;
    }
    return { tSim: fr.tSim, pos: [rx, Math.max(0, y), rz], quat: q };
  });

  const remappedImpacts = impacts.map((imp) => {
    const [rx, rz] = rotXZ(imp.pos[0], imp.pos[2]);
    return { tSim: imp.tSim, impulse: imp.impulse, pos: [rx, 0.04, rz] };
  });

  const totalSimTime = remappedFrames[remappedFrames.length - 1].tSim || 1.8;
  const firstBounceT = remappedImpacts[0]?.tSim ?? totalSimTime * 0.35;
  const settleStartT = Math.max(firstBounceT + 0.15, totalSimTime * 0.62);

  return {
    frames: remappedFrames,
    impacts: remappedImpacts,
    totalSimTime,
    firstBounceT,
    settleStartT,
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

// POT 1024x1024 Aged Oak Tavern Tabletop Texture
function createOakTableCanvas() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 1024;
  const ctx = c.getContext('2d');
  const rng = makeRng(202701);

  ctx.fillStyle = '#332012';
  ctx.fillRect(0, 0, 1024, 1024);

  const plankCount = 7;
  const plankH = 1024 / plankCount;
  for (let p = 0; p < plankCount; p += 1) {
    const y0 = p * plankH;
    const shade = Math.round((rng() - 0.5) * 18);
    const pg = ctx.createLinearGradient(0, y0, 0, y0 + plankH);
    pg.addColorStop(0, `rgb(${62 + shade}, ${38 + Math.round(shade * 0.6)}, ${20 + Math.round(shade * 0.4)})`);
    pg.addColorStop(0.5, `rgb(${84 + shade}, ${52 + Math.round(shade * 0.6)}, ${26 + Math.round(shade * 0.4)})`);
    pg.addColorStop(1, `rgb(${54 + shade}, ${32 + Math.round(shade * 0.6)}, ${16 + Math.round(shade * 0.4)})`);
    ctx.fillStyle = pg;
    ctx.fillRect(0, y0, 1024, plankH);

    // Wood grain fibers
    for (let g = 0; g < 48; g += 1) {
      const gy = y0 + rng() * plankH;
      ctx.strokeStyle = rng() < 0.5 ? 'rgba(28, 15, 6, 0.34)' : 'rgba(138, 92, 48, 0.16)';
      ctx.lineWidth = 1 + rng() * 2.2;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.bezierCurveTo(
        340, gy + (rng() - 0.5) * 14,
        680, gy + (rng() - 0.5) * 14,
        1024, gy + (rng() - 0.5) * 10
      );
      ctx.stroke();
    }

    // Subtle knot
    if (rng() < 0.65) {
      const kx = 140 + rng() * 740;
      const ky = y0 + 26 + rng() * (plankH - 52);
      const kg = ctx.createRadialGradient(kx, ky, 2, kx, ky, 28);
      kg.addColorStop(0, 'rgba(22, 12, 5, 0.62)');
      kg.addColorStop(0.5, 'rgba(48, 28, 12, 0.28)');
      kg.addColorStop(1, 'rgba(48, 28, 12, 0)');
      ctx.fillStyle = kg;
      ctx.beginPath();
      ctx.ellipse(kx, ky, 32, 12, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Plank bevel seam
    ctx.fillStyle = 'rgba(12, 6, 2, 0.82)';
    ctx.fillRect(0, y0, 1024, 3);
    ctx.fillStyle = 'rgba(165, 118, 66, 0.18)';
    ctx.fillRect(0, y0 + 3, 1024, 2);
  }

  // Subtle scratches
  ctx.strokeStyle = 'rgba(190, 145, 92, 0.11)';
  ctx.lineWidth = 1.2;
  for (let s = 0; s < 35; s += 1) {
    const sx = rng() * 1024;
    const sy = rng() * 1024;
    const len = 30 + rng() * 90;
    const ang = (rng() - 0.5) * 0.45;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
    ctx.stroke();
  }

  return c;
}

// POT 1024x512 Backlit Medieval Tavern Wall & Arched Hearth-Window Backdrop
function createTavernBackdropCanvas(theme) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const ctx = c.getContext('2d');
  const pal = THEME_BODY_PALETTES[theme?.key] || THEME_BODY_PALETTES.DEFAULT;

  // Deep smoky tavern wall gradient
  const bg = ctx.createRadialGradient(512, 235, 30, 512, 260, 620);
  bg.addColorStop(0, '#5a3214');
  bg.addColorStop(0.32, '#2d180b');
  bg.addColorStop(0.75, '#120a05');
  bg.addColorStop(1, '#070403');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1024, 512);

  // Subtle stat-theme atmospheric haze
  const thGlow = ctx.createRadialGradient(512, 220, 40, 512, 240, 500);
  thGlow.addColorStop(0, `${pal.edge}44`);
  thGlow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = thGlow;
  ctx.fillRect(0, 0, 1024, 512);

  // Out-of-focus dark timber vertical beams & cross beam
  ctx.fillStyle = 'rgba(14, 8, 4, 0.85)';
  [90, 290, 734, 934].forEach((bx) => ctx.fillRect(bx - 24, 0, 48, 512));
  ctx.fillRect(0, 96, 1024, 34);
  ctx.fillRect(0, 396, 1024, 42);

  // Arched hearth/leaded tavern window pouring blazing golden-amber backlight (역광)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(392, 415);
  ctx.lineTo(392, 210);
  ctx.arc(512, 210, 120, Math.PI, 0, false);
  ctx.lineTo(632, 415);
  ctx.closePath();

  const winGrad = ctx.createRadialGradient(512, 250, 18, 512, 240, 235);
  winGrad.addColorStop(0, '#fffce6');
  winGrad.addColorStop(0.32, '#ffd470');
  winGrad.addColorStop(0.68, '#d97706');
  winGrad.addColorStop(1, '#7c2d12');
  ctx.fillStyle = winGrad;
  ctx.fill();

  // Soft leaded window mullions
  ctx.strokeStyle = 'rgba(28, 14, 6, 0.72)';
  ctx.lineWidth = 10;
  ctx.stroke();
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(512, 90);
  ctx.lineTo(512, 415);
  ctx.moveTo(452, 105);
  ctx.lineTo(452, 415);
  ctx.moveTo(572, 105);
  ctx.lineTo(572, 415);
  ctx.moveTo(392, 245);
  ctx.lineTo(632, 245);
  ctx.moveTo(392, 330);
  ctx.lineTo(632, 330);
  ctx.stroke();
  ctx.restore();

  // Volumetric golden god-ray shafts radiating forward across the tavern
  ctx.save();
  const rayGrad = ctx.createRadialGradient(512, 240, 20, 512, 240, 480);
  rayGrad.addColorStop(0, 'rgba(255, 224, 130, 0.55)');
  rayGrad.addColorStop(0.45, 'rgba(245, 158, 11, 0.18)');
  rayGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = rayGrad;
  ctx.fillRect(0, 0, 1024, 512);
  ctx.restore();

  // Soft hanging lantern glow hints on left & right walls
  [[195, 210], [829, 210]].forEach(([lx, ly]) => {
    const lg = ctx.createRadialGradient(lx, ly, 4, lx, ly, 95);
    lg.addColorStop(0, 'rgba(255, 215, 120, 0.55)');
    lg.addColorStop(0.4, 'rgba(217, 119, 6, 0.18)');
    lg.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = lg;
    ctx.beginPath();
    ctx.arc(lx, ly, 95, 0, Math.PI * 2);
    ctx.fill();
  });

  return c;
}

// ============================================================================
// PROCEDURAL 3D TAVERN PROPS (ALE TANKARD & CANDLE)
// ============================================================================
function buildCylinderMesh(rBot, rTop, height, segs = 20) {
  const pos = [];
  const norm = [];
  const idx = [];
  for (let i = 0; i <= segs; i += 1) {
    const ang = (Math.PI * 2 * i) / segs;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    pos.push(ca * rBot, 0, sa * rBot);
    norm.push(ca, 0.08, sa);
    pos.push(ca * rTop, height, sa * rTop);
    norm.push(ca, 0.08, sa);
  }
  for (let i = 0; i < segs; i += 1) {
    const a = i * 2;
    idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
  }
  // Top cap
  const topCenter = pos.length / 3;
  pos.push(0, height, 0);
  norm.push(0, 1, 0);
  for (let i = 0; i <= segs; i += 1) {
    const ang = (Math.PI * 2 * i) / segs;
    pos.push(Math.cos(ang) * rTop, height, Math.sin(ang) * rTop);
    norm.push(0, 1, 0);
  }
  for (let i = 0; i < segs; i += 1) {
    idx.push(topCenter, topCenter + 1 + i + 1, topCenter + 1 + i);
  }
  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(norm),
    indices: new Uint16Array(idx),
  };
}

function buildFlameMesh(segs = 18, stacks = 8) {
  const pos = [];
  const norm = [];
  const idx = [];
  for (let s = 0; s <= stacks; s += 1) {
    const t = s / stacks; // 0 = base, 1 = tip
    const y = t;
    // Teardrop profile: swells near bottom-middle, tapers smoothly to a crisp point
    const r = Math.sin(Math.pow(t, 0.55) * Math.PI) * (1 - 0.18 * t) * 0.62;
    const ny = Math.cos(Math.pow(t, 0.55) * Math.PI) * -0.35;
    for (let i = 0; i <= segs; i += 1) {
      const ang = (Math.PI * 2 * i) / segs;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      pos.push(ca * r, y, sa * r);
      const nl = Math.hypot(ca, ny, sa) || 1;
      norm.push(ca / nl, ny / nl, sa / nl);
    }
  }
  const stride = segs + 1;
  for (let s = 0; s < stacks; s += 1) {
    for (let i = 0; i < segs; i += 1) {
      const a = s * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      idx.push(a, c, d, a, d, b);
    }
  }
  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(norm),
    indices: new Uint16Array(idx),
  };
}

// ============================================================================
// SINGLETON WEBGL RENDERER (OAK TABLE, BACKLIT WALL, PROPS, DICE, PARTICLES)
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
  uniform float uFlicker;
  varying vec3 vWorldPos;
  varying vec3 vWorldNorm;
  varying vec2 vUv;
  void main() {
    vec3 N = normalize(vWorldNorm);
    vec3 V = normalize(uCamPos - vWorldPos);
    vec3 texCol = texture2D(uTex, vUv).rgb;

    // Dramatic golden tavern backlight (역광) + warm candle key & subtle top fill
    vec3 backDir = normalize(vec3(0.04, 0.45, -0.92));
    vec3 keyDir = normalize(vec3(0.42, 0.88, 0.52));
    vec3 topFillDir = normalize(vec3(-0.15, 0.98, 0.14));

    float luma = dot(texCol, vec3(0.299, 0.587, 0.114));
    float specMask = mix(1.0, 0.18, smoothstep(0.48, 0.88, luma));
    float rimMask = mix(1.0, 0.30, smoothstep(0.50, 0.90, luma));

    float diffBack = max(dot(N, backDir), 0.0);
    float diffKey = max(dot(N, keyDir), 0.0) * (0.94 + uFlicker * 0.10);
    float diffTop = max(dot(N, topFillDir), 0.0) * 0.24;
    float bounce = max(-N.y, 0.0) * 0.18;

    vec3 Hkey = normalize(keyDir + V);
    float specKey = pow(max(dot(N, Hkey), 0.0), 54.0) * 0.52 * specMask;
    vec3 Hback = normalize(backDir + V);
    float specBack = pow(max(dot(N, Hback), 0.0), 26.0) * 0.48 * specMask;
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.8) * rimMask;

    vec3 warmBackCol = mix(vec3(1.0, 0.74, 0.30), uRimColor, 0.32);
    vec3 lit = texCol * (0.34 + diffKey * 0.66 + diffTop + bounce)
      + warmBackCol * (diffBack * 0.22 * rimMask + fresnel * 0.72 + specBack * 0.52)
      + vec3(1.0, 0.95, 0.82) * specKey;

    lit += (warmBackCol * 0.42 + vec3(0.28)) * uFlash;
    lit *= uDim;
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
  uniform sampler2D uOakTex;
  uniform vec3 uAccent;
  uniform float uFlicker;
  uniform int uCount;
  uniform vec4 uShadow0;
  uniform vec4 uShadow1;
  uniform vec4 uShadow2;
  uniform vec4 uShadow3;
  uniform vec3 uRingPos;
  uniform float uRingTime;
  varying vec3 vWorldPos;
  varying vec2 vUv;

  float dieShadow(vec4 s, vec2 xz) {
    float h = max(0.0, s.z);
    // Offset shadow slightly toward +Z because blazing backlight sits behind at -Z
    vec2 sc = s.xy + vec2(-0.08, 0.28 + h * 0.22);
    float rad = s.w * (1.02 + h * 0.38);
    float d = length(xz - sc);
    float soft = 0.50 + h * 0.55;
    float strength = clamp(0.76 - h * 0.11, 0.20, 0.76);
    return (1.0 - smoothstep(rad * 0.32, rad + soft, d)) * strength;
  }

  void main() {
    vec2 xz = vWorldPos.xz;
    vec3 oak = texture2D(uOakTex, vUv).rgb;

    // Candlelight warm pool around right-back candle (5.6, -3.6)
    float dCandle = length(xz - vec2(5.6, -3.6));
    float candlePool = (1.0 - smoothstep(0.6, 8.8, dCandle)) * (0.52 + uFlicker * 0.14);

    // Blazing golden backlight reflection streak coming from arched window at (0, -9.5)
    float streakX = exp(-xz.x * xz.x * 0.08);
    float streakZ = smoothstep(7.0, -7.5, xz.y);
    float backRefl = streakX * streakZ * 0.62;

    float centerSpot = 1.0 - smoothstep(1.6, 10.5, length(xz));
    vec3 col = oak * (0.28 + centerSpot * 0.72 + candlePool * 0.85)
      + vec3(1.0, 0.76, 0.36) * (backRefl * 0.36 + candlePool * 0.18)
      + uAccent * (centerSpot * 0.08);

    float sh = 0.0;
    if (uCount > 0) sh = max(sh, dieShadow(uShadow0, xz));
    if (uCount > 1) sh = max(sh, dieShadow(uShadow1, xz));
    if (uCount > 2) sh = max(sh, dieShadow(uShadow2, xz));
    if (uCount > 3) sh = max(sh, dieShadow(uShadow3, xz));
    col *= (1.0 - sh * 0.78);

    if (uRingTime > 0.0 && uRingTime < 1.0) {
      float rr = 0.65 + uRingTime * 3.2;
      float rd = abs(length(xz - uRingPos.xz) - rr);
      float ra = (1.0 - smoothstep(0.0, 0.24, rd)) * (1.0 - uRingTime) * 0.95;
      col += mix(vec3(1.0, 0.85, 0.45), uAccent, 0.5) * ra * 1.35;
    }

    gl_FragColor = vec4(col, 1.0);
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
  uniform float uFlicker;
  varying vec2 vUv;
  void main() {
    vec3 col = texture2D(uTex, vUv).rgb * (0.94 + uFlicker * 0.09);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const PROP_VS = `
  attribute vec3 aPos;
  attribute vec3 aNorm;
  uniform mat4 uModel;
  uniform mat4 uVP;
  varying vec3 vWorldPos;
  varying vec3 vWorldNorm;
  void main() {
    vec4 wp = uModel * vec4(aPos, 1.0);
    vWorldPos = wp.xyz;
    vWorldNorm = normalize(mat3(uModel) * aNorm);
    gl_Position = uVP * wp;
  }
`;

const PROP_FS = `
  precision mediump float;
  uniform vec3 uBaseCol;
  uniform vec3 uRimCol;
  uniform vec3 uCamPos;
  uniform float uEmissive;
  varying vec3 vWorldPos;
  varying vec3 vWorldNorm;
  void main() {
    vec3 N = normalize(vWorldNorm);
    vec3 V = normalize(uCamPos - vWorldPos);
    vec3 backDir = normalize(vec3(0.0, 0.4, -0.95));
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.5);
    float diff = max(dot(N, vec3(0.3, 0.9, 0.4)), 0.0) * 0.55 + max(dot(N, backDir), 0.0) * 0.45;
    vec3 col = uBaseCol * (0.35 + diff + uEmissive) + uRimCol * fresnel * 0.72;
    gl_FragColor = vec4(col, 1.0);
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
    gl_PointSize = clamp(aSize / max(1.0, clip.w * 0.25), 1.5, 22.0);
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

function initSharedGL() {
  if (sharedGL) return sharedGL;
  if (typeof document === 'undefined') return null;

  const canvas = document.createElement('canvas');
  canvas.className = 'cinema-3d-canvas';
  const gl = canvas.getContext('webgl', { alpha: false, antialias: true });
  if (!gl) return null;

  const dieProgram = createProgram(gl, DIE_VS, DIE_FS);
  const floorProgram = createProgram(gl, FLOOR_VS, FLOOR_FS);
  const wallProgram = createProgram(gl, WALL_VS, WALL_FS);
  const propProgram = createProgram(gl, PROP_VS, PROP_FS);
  const ptProgram = createProgram(gl, PT_VS, PT_FS);
  if (!dieProgram || !floorProgram || !wallProgram || !propProgram || !ptProgram) return null;

  // Oak tabletop quad
  const floorPos = makeBuf(gl, new Float32Array([
    -15, 0, -13,  15, 0, -13,  15, 0, 12,
    -15, 0, -13,  15, 0, 12,  -15, 0, 12,
  ]));
  const floorUv = makeBuf(gl, new Float32Array([
    0, 0,  3, 0,  3, 2.5,
    0, 0,  3, 2.5,  0, 2.5,
  ]));
  const oakTex = uploadAtlasTexture(gl, createOakTableCanvas(), true);

  // Backlit tavern wall quad
  const wallPos = makeBuf(gl, new Float32Array([
    -15, -1.2, -9.5,  15, -1.2, -9.5,  15, 11.2, -9.5,
    -15, -1.2, -9.5,  15, 11.2, -9.5,  -15, 11.2, -9.5,
  ]));
  const wallUv = makeBuf(gl, new Float32Array([
    0, 1,  1, 1,  1, 0,
    0, 1,  1, 0,  0, 0,
  ]));

  // Reusable cylinder mesh for tankard, iron bands, candle, saucer
  const cyl = buildCylinderMesh(1.0, 1.0, 1.0, 22);
  const cylPos = makeBuf(gl, cyl.positions);
  const cylNorm = makeBuf(gl, cyl.normals);
  const cylIdx = makeBuf(gl, cyl.indices, gl.ELEMENT_ARRAY_BUFFER);

  // Tapered teardrop mesh for flickering candle flame
  const flame = buildFlameMesh(18, 8);
  const flamePos = makeBuf(gl, flame.positions);
  const flameNorm = makeBuf(gl, flame.normals);
  const flameIdx = makeBuf(gl, flame.indices, gl.ELEMENT_ARRAY_BUFFER);

  const ptPosBuf = makeBuf(gl, new Float32Array(120 * 3), gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
  const ptSizeBuf = makeBuf(gl, new Float32Array(120), gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
  const ptAlphaBuf = makeBuf(gl, new Float32Array(120), gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);

  sharedGL = {
    canvas,
    gl,
    dieProgram,
    floorProgram,
    wallProgram,
    propProgram,
    ptProgram,
    floorPos,
    floorUv,
    oakTex,
    wallPos,
    wallUv,
    wallTexCache: new Map(),
    cylPos,
    cylNorm,
    cylIdx,
    cylCount: cyl.indices.length,
    flamePos,
    flameNorm,
    flameIdx,
    flameCount: flame.indices.length,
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
      uDim: gl.getUniformLocation(dieProgram, 'uDim'),
      uFlash: gl.getUniformLocation(dieProgram, 'uFlash'),
      uFlicker: gl.getUniformLocation(dieProgram, 'uFlicker'),
    },
    floorLocs: {
      aPos: gl.getAttribLocation(floorProgram, 'aPos'),
      aUv: gl.getAttribLocation(floorProgram, 'aUv'),
      uVP: gl.getUniformLocation(floorProgram, 'uVP'),
      uOakTex: gl.getUniformLocation(floorProgram, 'uOakTex'),
      uAccent: gl.getUniformLocation(floorProgram, 'uAccent'),
      uFlicker: gl.getUniformLocation(floorProgram, 'uFlicker'),
      uCount: gl.getUniformLocation(floorProgram, 'uCount'),
      uShadow0: gl.getUniformLocation(floorProgram, 'uShadow0'),
      uShadow1: gl.getUniformLocation(floorProgram, 'uShadow1'),
      uShadow2: gl.getUniformLocation(floorProgram, 'uShadow2'),
      uShadow3: gl.getUniformLocation(floorProgram, 'uShadow3'),
      uRingPos: gl.getUniformLocation(floorProgram, 'uRingPos'),
      uRingTime: gl.getUniformLocation(floorProgram, 'uRingTime'),
    },
    wallLocs: {
      aPos: gl.getAttribLocation(wallProgram, 'aPos'),
      aUv: gl.getAttribLocation(wallProgram, 'aUv'),
      uVP: gl.getUniformLocation(wallProgram, 'uVP'),
      uTex: gl.getUniformLocation(wallProgram, 'uTex'),
      uFlicker: gl.getUniformLocation(wallProgram, 'uFlicker'),
    },
    propLocs: {
      aPos: gl.getAttribLocation(propProgram, 'aPos'),
      aNorm: gl.getAttribLocation(propProgram, 'aNorm'),
      uModel: gl.getUniformLocation(propProgram, 'uModel'),
      uVP: gl.getUniformLocation(propProgram, 'uVP'),
      uBaseCol: gl.getUniformLocation(propProgram, 'uBaseCol'),
      uRimCol: gl.getUniformLocation(propProgram, 'uRimCol'),
      uCamPos: gl.getUniformLocation(propProgram, 'uCamPos'),
      uEmissive: gl.getUniformLocation(propProgram, 'uEmissive'),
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

function getOrBuildWallTex(ctx, theme) {
  const key = theme?.key || 'DEFAULT';
  if (ctx.wallTexCache.has(key)) return ctx.wallTexCache.get(key);
  const tex = uploadAtlasTexture(ctx.gl, createTavernBackdropCanvas(theme), false);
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
// MULTI-CAMERA TAVERN CUTSCENE ORCHESTRATOR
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
  const { gl } = ctx;
  const rimRgb = hexToRgbNorm(theme?.primary || '#f6cf6b');

  // Overlay DOM (100% opaque independent tavern backdrop)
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
    <div class="cinema-letterbox top"></div>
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
  const cutFlashEl = overlay.querySelector('#cinemaCutFlash');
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

  // Build POT textures
  const ownedTextures = [];
  const sharedTex = isCustomFace ? null : uploadAtlasTexture(gl, createDieAtlasCanvas(glMesh.cpu, theme, null), false);
  if (sharedTex) ownedTextures.push(sharedTex);

  // Pre-simulate rigid-body physics for every die (deterministic & < 20ms total)
  const N = Math.max(1, diceList.length);
  const perDieMs = N <= 2 ? 4600 : 3400;
  const finaleStartMs = N * perDieMs;
  const dieScale = N >= 4 ? 0.86 : 0.94;
  const spacing = N >= 4 ? 2.55 : (N === 3 ? 2.95 : 3.25);
  const baseSeed = Math.floor(Date.now() % 100000) + 17;

  const dieStates = diceList.map((d, idx) => {
    const sim = simulateDiePhysics(glMesh.cpu, d.value, baseSeed + idx * 3571);
    const tex = isCustomFace ? uploadAtlasTexture(gl, createDieAtlasCanvas(glMesh.cpu, theme, d.value), false) : sharedTex;
    if (isCustomFace && tex) ownedTextures.push(tex);
    const dockX = (idx - (N - 1) * 0.5) * spacing;
    const dockZ = -0.25;
    return {
      idx,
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

  // Backlit tavern dust motes (75 particles drifting gently through backlight god-rays)
  const dustRng = makeRng(baseSeed + 888);
  const motes = Array.from({ length: 75 }, () => ({
    x: (dustRng() - 0.5) * 12,
    y: 0.35 + dustRng() * 5.4,
    z: -7.0 + dustRng() * 9.5,
    vx: (dustRng() - 0.5) * 0.14,
    vy: 0.04 + dustRng() * 0.09,
    size: 5 + dustRng() * 11,
    phase: dustRng() * Math.PI * 2,
  }));
  const sparks = [];

  const spawnImpactSparks = (pos, strength = 1) => {
    const srng = makeRng(Math.floor(Math.random() * 99999) + 11);
    const cnt = Math.round(14 + Math.min(8, strength * 4));
    for (let i = 0; i < cnt; i += 1) {
      const ang = srng() * Math.PI * 2;
      const spd = (1.1 + srng() * 2.1) * Math.min(1.4, Math.max(0.6, strength));
      sparks.push({
        x: pos[0],
        y: 0.06,
        z: pos[2],
        vx: Math.cos(ang) * spd,
        vy: 1.2 + srng() * 2.0,
        vz: Math.sin(ang) * spd,
        age: 0,
        life: 0.55 + srng() * 0.35,
        size: 6 + srng() * 8,
      });
    }
  };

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

  const drawPropCylinder = (modelMat, baseCol, rimCol, emissive, vp, camEye) => {
    gl.uniformMatrix4fv(ctx.propLocs.uModel, false, modelMat);
    gl.uniformMatrix4fv(ctx.propLocs.uVP, false, vp);
    gl.uniform3f(ctx.propLocs.uBaseCol, baseCol[0], baseCol[1], baseCol[2]);
    gl.uniform3f(ctx.propLocs.uRimCol, rimCol[0], rimCol[1], rimCol[2]);
    gl.uniform3f(ctx.propLocs.uCamPos, camEye[0], camEye[1], camEye[2]);
    gl.uniform1f(ctx.propLocs.uEmissive, emissive);
    gl.drawElements(gl.TRIANGLES, ctx.cylCount, gl.UNSIGNED_SHORT, 0);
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

  // Piecewise slow-motion time-dilation curve mapping localT [0..1] -> tSim [0..totalSimTime]
  const mapLocalTToSim = (localT, sim) => {
    const t0 = 0;
    const t1 = sim.firstBounceT;
    const t2 = sim.settleStartT;
    const t3 = sim.totalSimTime;
    if (localT < 0.28) return t0 + (t1 - t0) * (localT / 0.28); // slow-mo backlit drop
    if (localT < 0.56) return t1 + (t2 - t1) * ((localT - 0.28) / 0.28); // physics bounces
    if (localT < 0.80) return t2 + (t3 - t2) * easeInOutCubic((localT - 0.56) / 0.24); // bullet-time edge tease
    return t3;
  };

  const ptPositions = new Float32Array(120 * 3);
  const ptSizes = new Float32Array(120);
  const ptAlphas = new Float32Array(120);

  const renderFrame = (nowMs) => {
    if (finished) return;
    const dtSec = Math.min(0.05, Math.max(0.001, (nowMs - lastNow) / 1000));
    lastNow = nowMs;
    const elapsed = nowMs - startMs;
    const sec = elapsed / 1000;
    const flicker = Math.sin(sec * 11.3) * 0.5 + Math.sin(sec * 23.7) * 0.3 + Math.cos(sec * 7.1) * 0.2;

    const activeIdx = Math.min(N - 1, Math.floor(elapsed / perDieMs));
    const inFinale = elapsed >= finaleStartMs;

    if (counterEl) {
      counterEl.textContent = inFinale ? 'TOTAL' : `DIE ${activeIdx + 1} / ${N}`;
    }

    let camEye = [0, 4.2, 5.4];
    let camTarget = [0, 0.9, 0];
    let fovDeg = 40;
    let curCutId = inFinale ? 'finale' : `${activeIdx}_init`;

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

      const tSim = mapLocalTToSim(clamp(localT, 0, 1), d.sim);
      const sample = samplePhysicsAt(d.sim, tSim);
      const wx = sample.pos[0] * dieScale + d.dockX;
      const wy = sample.pos[1] * dieScale;
      const wz = sample.pos[2] * dieScale + d.dockZ;
      d.pos = [wx, wy, wz];
      d.quat = sample.quat;

      // Trigger real physics bounce audio & oak dust sparks
      for (let k = 0; k < d.sim.impacts.length; k += 1) {
        const imp = d.sim.impacts[k];
        if (!d.impactFired[k] && tSim >= imp.tSim) {
          d.impactFired[k] = true;
          const intensity = clamp(imp.impulse / 3.4, 0.30, 1.05);
          playCinemaDieBounce(intensity, theme?.key);
          spawnImpactSparks([imp.pos[0] * dieScale + d.dockX, imp.pos[1], imp.pos[2] * dieScale + d.dockZ], intensity);
        }
      }

      if (i === activeIdx && !inFinale) {
        if (localT < 0.28) {
          // CUT 1: Wide low-angle backlit hero drop looking UP into arched hearth window
          curCutId = `${i}_c1`;
          const u = localT / 0.28;
          const off = lerpVec([0.9, 1.65, 8.6], [0.45, 1.85, 7.6], u);
          camEye = [d.dockX * 0.45 + off[0], off[1], d.dockZ + off[2]];
          camTarget = lerpVec([d.pos[0] * 0.6 + d.dockX * 0.4, Math.max(1.35, d.pos[1] * 0.85), d.pos[2] * 0.5 + d.dockZ * 0.5], [d.pos[0], Math.max(1.05, d.pos[1] * 0.88), d.pos[2]], 0.45);
          fovDeg = 44;
        } else if (localT < 0.56) {
          // CUT 2: Low oak-table side impact tracking (full die + hearth glow + table grain)
          curCutId = `${i}_c2`;
          const u = (localT - 0.28) / 0.28;
          const off = lerpVec([-5.4, 1.85, 5.2], [-3.6, 2.05, 5.3], u);
          camEye = [d.pos[0] + off[0], off[1], d.pos[2] + off[2]];
          camTarget = [d.pos[0], Math.max(0.85, d.pos[1] * 0.82), d.pos[2]];
          fovDeg = 42;
        } else if (localT < 0.80) {
          // CUT 3: Dramatic slow-mo close-up edge tease (heartbeat + harmonic swell)
          curCutId = `${i}_c3`;
          if (!d.slowMoFired) {
            d.slowMoFired = true;
            playCinemaSlowMoSwell(theme?.key);
          }
          const u = (localT - 0.56) / 0.24;
          const off = lerpVec([2.55, 3.05, 4.75], [1.25, 3.85, 3.65], u);
          camEye = [d.pos[0] + off[0], Math.max(1.6, d.pos[1] + off[1] - 0.6), d.pos[2] + off[2]];
          camTarget = [d.pos[0], Math.max(0.75, d.pos[1] * 0.88), d.pos[2]];
          fovDeg = 38;
        } else {
          // CUT 4: Crisp overhead hero face reveal with generous margin around die & golden ring
          curCutId = `${i}_c4`;
          const u = (localT - 0.80) / 0.20;
          const off = lerpVec([0.0, 7.65, 3.85], [0.0, 7.0, 3.25], easeOutCubic(u));
          camEye = [d.dockX + off[0], off[1], d.dockZ + off[2]];
          camTarget = [d.dockX, d.sim.finalPos[1] * dieScale * 0.65, d.dockZ + 0.25];
          fovDeg = 40;
        }
      }

      if (localT >= 0.80) {
        if (!d.locked) {
          d.locked = true;
          ringPos = [d.dockX, 0, d.dockZ];
          ringStartMs = elapsed;
          addTallyChip(d);
          playDieStop(i, isCombat, theme?.key);
        }
        const lockAge = localT - 0.80;
        d.flash = Math.max(0, 1 - lockAge / 0.08) * 0.82;
        d.pos = [d.dockX, d.sim.finalPos[1] * dieScale, d.dockZ];
        d.quat = d.sim.finalQuat;
      } else {
        d.flash = 0;
      }

      activeShadows.push([d.pos[0], d.pos[2], Math.max(0, d.pos[1] - glMesh.cpu.restY * dieScale), (effSides === 20 ? 1.15 : 1.05) * dieScale]);
    }

    if (inFinale) {
      const finAge = (elapsed - finaleStartMs) / 1000;
      const wideZ = Math.max(8.8, 5.2 + N * 1.55);
      camEye = [Math.sin(finAge * 0.72) * 1.35, 5.9, wideZ];
      camTarget = [0, 0.62, -0.25];
      fovDeg = 40;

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
          timers.push(setTimeout(() => overlay.classList.add('crit-in'), 280));
          timers.push(setTimeout(() => {
            overlay.classList.add('crit-out');
            onFireToken?.();
          }, 1360));
          timers.push(setTimeout(() => {
            overlay.classList.add('leaving');
            timers.push(setTimeout(cleanup, 260));
          }, 1700));
        } else {
          timers.push(setTimeout(() => {
            overlay.classList.add('leaving');
            onFireToken?.();
            timers.push(setTimeout(cleanup, 260));
          }, 1450));
        }
      }
    }

    if (curCutId !== lastCutId && lastCutId !== '') {
      flashCut();
    }
    lastCutId = curCutId;

    // Update dust motes & sparks
    let ptCount = 0;
    for (const m of motes) {
      m.x += m.vx * dtSec;
      m.y += m.vy * dtSec;
      if (m.y > 5.8) m.y = 0.35;
      if (m.x > 6.5) m.x = -6.5;
      if (m.x < -6.5) m.x = 6.5;
      ptPositions[ptCount * 3] = m.x;
      ptPositions[ptCount * 3 + 1] = m.y;
      ptPositions[ptCount * 3 + 2] = m.z;
      ptSizes[ptCount] = m.size;
      ptAlphas[ptCount] = 0.22 + 0.24 * Math.sin(sec * 1.8 + m.phase);
      ptCount += 1;
    }
    for (let si = sparks.length - 1; si >= 0; si -= 1) {
      const sp = sparks[si];
      sp.age += dtSec;
      if (sp.age >= sp.life) { sparks.splice(si, 1); continue; }
      sp.vy -= 5.8 * dtSec;
      sp.x += sp.vx * dtSec;
      sp.y = Math.max(0.03, sp.y + sp.vy * dtSec);
      sp.z += sp.vz * dtSec;
      if (ptCount < 120) {
        ptPositions[ptCount * 3] = sp.x;
        ptPositions[ptCount * 3 + 1] = sp.y;
        ptPositions[ptCount * 3 + 2] = sp.z;
        ptSizes[ptCount] = sp.size * (1 - sp.age / sp.life);
        ptAlphas[ptCount] = (1 - sp.age / sp.life) * 0.92;
        ptCount += 1;
      }
    }

    // Soft warm glow halo at candle flame tip
    if (ptCount < 120) {
      ptPositions[ptCount * 3] = 5.6 + flicker * 0.02;
      ptPositions[ptCount * 3 + 1] = 1.62 + flicker * 0.02;
      ptPositions[ptCount * 3 + 2] = -3.6;
      ptSizes[ptCount] = 22.0 + flicker * 2.5;
      ptAlphas[ptCount] = 0.58 + flicker * 0.08;
      ptCount += 1;
    }

    // ---- RENDER 3D TAVERN SCENE ----
    const aspect = ctx.canvas.width / Math.max(1, ctx.canvas.height);
    const vp = mat4Mul(mat4Perspective((fovDeg * Math.PI) / 180, aspect, 0.1, 60), mat4LookAt(camEye, camTarget, [0, 1, 0]));

    gl.clearColor(0.03, 0.02, 0.015, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);

    // 1. Backlit Tavern Wall / Hearth Window Backdrop
    gl.useProgram(ctx.wallProgram);
    gl.bindBuffer(gl.ARRAY_BUFFER, ctx.wallPos);
    gl.enableVertexAttribArray(ctx.wallLocs.aPos);
    gl.vertexAttribPointer(ctx.wallLocs.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, ctx.wallUv);
    gl.enableVertexAttribArray(ctx.wallLocs.aUv);
    gl.vertexAttribPointer(ctx.wallLocs.aUv, 2, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(ctx.wallLocs.uVP, false, vp);
    gl.uniform1f(ctx.wallLocs.uFlicker, flicker);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, wallTex);
    gl.uniform1i(ctx.wallLocs.uTex, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 2. Aged Oak Tavern Tabletop with Dynamic Backlit Shadows
    gl.useProgram(ctx.floorProgram);
    gl.bindBuffer(gl.ARRAY_BUFFER, ctx.floorPos);
    gl.enableVertexAttribArray(ctx.floorLocs.aPos);
    gl.vertexAttribPointer(ctx.floorLocs.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, ctx.floorUv);
    gl.enableVertexAttribArray(ctx.floorLocs.aUv);
    gl.vertexAttribPointer(ctx.floorLocs.aUv, 2, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(ctx.floorLocs.uVP, false, vp);
    gl.uniform3f(ctx.floorLocs.uAccent, rimRgb[0], rimRgb[1], rimRgb[2]);
    gl.uniform1f(ctx.floorLocs.uFlicker, flicker);
    gl.uniform1i(ctx.floorLocs.uCount, Math.min(4, activeShadows.length));
    for (let sIdx = 0; sIdx < 4; sIdx += 1) {
      const sh = activeShadows[sIdx] || [99, 99, 0, 1];
      gl.uniform4f(ctx.floorLocs[`uShadow${sIdx}`], sh[0], sh[1], sh[2], sh[3]);
    }
    const ringT = clamp((elapsed - ringStartMs) / 720, 0, 1.2);
    gl.uniform3f(ctx.floorLocs.uRingPos, ringPos[0], ringPos[1], ringPos[2]);
    gl.uniform1f(ctx.floorLocs.uRingTime, ringT);
    gl.bindTexture(gl.TEXTURE_2D, ctx.oakTex);
    gl.uniform1i(ctx.floorLocs.uOakTex, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 3. 3D Tavern Props (Ale Tankard & Flickering Wax Candle)
    gl.useProgram(ctx.propProgram);
    gl.bindBuffer(gl.ARRAY_BUFFER, ctx.cylPos);
    gl.enableVertexAttribArray(ctx.propLocs.aPos);
    gl.vertexAttribPointer(ctx.propLocs.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, ctx.cylNorm);
    gl.enableVertexAttribArray(ctx.propLocs.aNorm);
    gl.vertexAttribPointer(ctx.propLocs.aNorm, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ctx.cylIdx);

    const warmRim = [1.0, 0.72, 0.30];
    // Ale Tankard (left background, clear of multi-die lane)
    drawPropCylinder(mat4FromTRS([-5.6, 0, -3.8], 0.66, 1.65, 0.66), [0.30, 0.17, 0.08], warmRim, 0.0, vp, camEye);
    drawPropCylinder(mat4FromTRS([-5.6, 0.27, -3.8], 0.69, 0.13, 0.69), [0.32, 0.34, 0.38], warmRim, 0.05, vp, camEye);
    drawPropCylinder(mat4FromTRS([-5.6, 1.30, -3.8], 0.69, 0.13, 0.69), [0.32, 0.34, 0.38], warmRim, 0.05, vp, camEye);
    drawPropCylinder(mat4FromTRS([-5.6, 1.58, -3.8], 0.59, 0.16, 0.59), [0.85, 0.80, 0.68], warmRim, 0.08, vp, camEye);
    // Tankard handle hint (small side cylinder)
    drawPropCylinder(mat4FromTRS([-4.86, 0.45, -3.8], 0.14, 0.88, 0.14), [0.28, 0.16, 0.08], warmRim, 0.0, vp, camEye);

    // Wax Candle + Saucer (right background, clear of multi-die lane)
    drawPropCylinder(mat4FromTRS([5.6, 0, -3.6], 0.72, 0.12, 0.72), [0.35, 0.26, 0.14], warmRim, 0.05, vp, camEye);
    drawPropCylinder(mat4FromTRS([5.6, 0.10, -3.6], 0.31, 1.32, 0.31), [0.90, 0.80, 0.62], warmRim, 0.14, vp, camEye);

    // Tapered teardrop flickering candle flame
    gl.bindBuffer(gl.ARRAY_BUFFER, ctx.flamePos);
    gl.vertexAttribPointer(ctx.propLocs.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, ctx.flameNorm);
    gl.vertexAttribPointer(ctx.propLocs.aNorm, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ctx.flameIdx);
    const flameH = 0.52 + flicker * 0.07;
    const flameW = 0.22 + flicker * 0.015;
    gl.uniformMatrix4fv(ctx.propLocs.uModel, false, mat4FromTRS([5.6 + flicker * 0.025, 1.40, -3.6], flameW, flameH, flameW));
    gl.uniformMatrix4fv(ctx.propLocs.uVP, false, vp);
    gl.uniform3f(ctx.propLocs.uBaseCol, 1.0, 0.78, 0.22);
    gl.uniform3f(ctx.propLocs.uRimCol, 1.0, 0.96, 0.72);
    gl.uniform3f(ctx.propLocs.uCamPos, camEye[0], camEye[1], camEye[2]);
    gl.uniform1f(ctx.propLocs.uEmissive, 1.65);
    gl.drawElements(gl.TRIANGLES, ctx.flameCount, gl.UNSIGNED_SHORT, 0);

    // 4. Realistic 3D Dice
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
    gl.uniform1f(ctx.dieLocs.uFlicker, flicker);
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

    // 5. Backlit Floating Dust Motes & Oak Impact Sparks (additive)
    if (ptCount > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.depthMask(false);
      gl.useProgram(ctx.ptProgram);
      gl.bindBuffer(gl.ARRAY_BUFFER, ctx.ptPosBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, ptPositions.subarray(0, ptCount * 3));
      gl.enableVertexAttribArray(ctx.ptLocs.aPos);
      gl.vertexAttribPointer(ctx.ptLocs.aPos, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, ctx.ptSizeBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, ptSizes.subarray(0, ptCount));
      gl.enableVertexAttribArray(ctx.ptLocs.aSize);
      gl.vertexAttribPointer(ctx.ptLocs.aSize, 1, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, ctx.ptAlphaBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, ptAlphas.subarray(0, ptCount));
      gl.enableVertexAttribArray(ctx.ptLocs.aAlpha);
      gl.vertexAttribPointer(ctx.ptLocs.aAlpha, 1, gl.FLOAT, false, 0, 0);

      gl.uniformMatrix4fv(ctx.ptLocs.uVP, false, vp);
      gl.uniform3f(ctx.ptLocs.uColor, 1.0, 0.80, 0.42);
      gl.drawArrays(gl.POINTS, 0, ptCount);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    rafId = requestAnimationFrame(renderFrame);
  };

  rafId = requestAnimationFrame(renderFrame);
  return { cancel: cleanup };
}
