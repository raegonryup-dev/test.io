// Interactive HTML5 VTT Canvas (Pan, Zoom, Pinch-to-Zoom, Grid, Permission-Checked Token Drag)
import { getRollTheme } from './rollThemes.js?v=vtt11';

const KIND_COLORS = {
  pc: '#3b82f6',
  monster: '#dc4c4c',
  npc: '#d4a039',
};

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function getInitials(name) {
  const clean = String(name || '?').trim();
  if (!clean) return '?';
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

export async function compressImageFile(file, maxDim = 256, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('이미지 파일을 읽지 못했습니다.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('유효한 이미지 형식이 아닙니다.'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/webp', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export function createVttCanvas(canvasEl, callbacks = {}) {
  const ctx = canvasEl.getContext('2d');
  const imgCache = new Map();

  let width = 800;
  let height = 500;
  let dpr = window.devicePixelRatio || 1;

  // Camera state (world coordinates at viewport center)
  let camX = 800;
  let camY = 500;
  let zoom = 0.72;
  let hasAutoFit = false;

  let state = {
    map: null,
    tokens: [],
    currentUid: null,
    isGm: false,
    selectedTokenId: null,
    targetTokenId: null,
    snapToGrid: true,
    theme: 'dark',
  };

  // Drag / pointer tracking
  const activePointers = new Map();
  const tokenEffects = new Map(); // tokenId -> { startAt, duration, kind, isMonster }
  let dragTokenId = null;
  let dragLocalPos = null; // { x, y }
  let dragOffset = { x: 0, y: 0 };
  let lastEmitAt = 0;
  let panAnchor = null; // { camX, camY, ptrX, ptrY }
  let pinchState = null; // { dist, zoom, midWorldX, midWorldY }
  let rafPending = false;
  let destroyed = false;

  function scheduleRender() {
    if (destroyed || rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      render();
      if (tokenEffects.size > 0 && !destroyed) {
        scheduleRender();
      }
    });
  }

  function easeOutCubic(x) {
    return 1 - Math.pow(1 - clamp(x, 0, 1), 3);
  }

  function easeOutBack(x) {
    const t = clamp(x, 0, 1);
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }

  function createBurstParticles(count, isCrit) {
    const list = [];
    const n = isCrit ? Math.min(count, 26) : Math.min(count, 16);
    for (let i = 0; i < n; i += 1) {
      const angle = (Math.PI * 2 * i) / n + (Math.random() - 0.5) * 0.35;
      list.push({
        angle,
        startDist: (isCrit ? 4.4 : 3.4) + Math.random() * (isCrit ? 3.2 : 2.2),
        swirl: (Math.random() - 0.5) * 1.1,
        size: (isCrit ? 2.6 : 2.0) + Math.random() * 2.2,
        delay: Math.random() * 0.22,
      });
    }
    return list;
  }

  function drawTokenRankUpEffect(r, fx, nowMs) {
    const t = clamp((nowMs - fx.startAt) / fx.duration, 0, 1);
    const isCrit = fx.kind === 'critical';
    const isMon = Boolean(fx.isMonster);
    const th = getRollTheme(fx.themeKey, isMon);

    const primary = th.primary;
    const secondary = th.secondary;
    const core = th.core;

    // Phase 1 (0..0.52): Energy streaks converge inward into the token
    // Phase 2 (0.30..1.0): Stat-distinct geometric aura + soft ambient rim
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    const particles = fx.particles || [];
    for (const p of particles) {
      const pt = clamp((t - p.delay) / 0.44, 0, 1);
      if (pt <= 0 || pt >= 1) continue;
      const easeIn = pt * pt * pt;
      const dist = r * (p.startDist * (1 - easeIn) + 0.55 * easeIn);
      const prevDist = r * (p.startDist * (1 - Math.max(0, easeIn - 0.14)) + 0.55 * Math.max(0, easeIn - 0.14));
      const ang = p.angle + p.swirl * (1 - easeIn);
      const prevAng = p.angle + p.swirl * (1 - Math.max(0, easeIn - 0.14));

      const x = Math.cos(ang) * dist;
      const y = Math.sin(ang) * dist;
      const px = Math.cos(prevAng) * prevDist;
      const py = Math.sin(prevAng) * prevDist;

      const pAlpha = Math.sin(pt * Math.PI) * (isCrit ? 0.95 : 0.85);
      ctx.globalAlpha = pAlpha;
      ctx.strokeStyle = primary;
      ctx.lineWidth = p.size * (1 - pt * 0.35);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(x, y);
      ctx.stroke();

      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(x, y, p.size * 0.55, 0, Math.PI * 2);
      ctx.fill();
    }

    // Phase 2: stat-tailored visual motif around the token
    if (t >= 0.30) {
      const settleT = clamp((t - 0.30) / 0.70, 0, 1);
      const env = settleT < 0.25
        ? easeOutCubic(settleT / 0.25)
        : Math.max(0, 1 - easeOutCubic((settleT - 0.25) / 0.75));
      const rimR = r * (1.28 + 0.18 * env + (isCrit ? 0.16 : 0));
      const grad = ctx.createRadialGradient(0, 0, r * 0.8, 0, 0, rimR);
      grad.addColorStop(0, th.tintRgba);
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.globalAlpha = env * (isCrit ? 0.95 : 0.82);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, rimR, 0, Math.PI * 2);
      ctx.fill();

      const style = th.effectStyle;
      if (style === 'shockwave') {
        // STR: molten expanding shockwave ring + 6 sharp radiating spikes
        const sr = r * (0.9 + easeOutCubic(settleT) * (isCrit ? 1.9 : 1.4));
        ctx.globalAlpha = env * 0.9;
        ctx.strokeStyle = primary;
        ctx.lineWidth = (isCrit ? 4.2 : 3.0) * (1 - settleT * 0.55);
        ctx.beginPath();
        ctx.arc(0, 0, sr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = secondary;
        ctx.lineWidth = isCrit ? 3.2 : 2.2;
        for (let i = 0; i < 6; i += 1) {
          const ang = (Math.PI * 2 * i) / 6 + 0.2;
          const r0 = sr * 0.86;
          const r1 = sr * (isCrit ? 1.24 : 1.14);
          ctx.beginPath();
          ctx.moveTo(Math.cos(ang) * r0, Math.sin(ang) * r0);
          ctx.lineTo(Math.cos(ang) * r1, Math.sin(ang) * r1);
          ctx.stroke();
        }
      } else if (style === 'wind') {
        // DEX: 2 fast spinning emerald crescent wind arcs
        const wr = r * (isCrit ? 1.56 : 1.42);
        const rot = settleT * Math.PI * 3.5;
        ctx.lineCap = 'round';
        for (let i = 0; i < 2; i += 1) {
          const baseAng = rot + i * Math.PI;
          ctx.globalAlpha = env * 0.9;
          ctx.strokeStyle = i === 0 ? primary : secondary;
          ctx.lineWidth = isCrit ? 4.2 : 3.0;
          ctx.beginPath();
          ctx.arc(0, 0, wr, baseAng, baseAng + 1.25);
          ctx.stroke();
        }
      } else if (style === 'shield') {
        // CON: golden 6-sided hexagonal shield barrier tightening around token
        const hr = r * (1.55 - 0.22 * easeOutCubic(Math.min(1, settleT * 2)));
        const drawHex = (rad, lw, col) => {
          ctx.strokeStyle = col;
          ctx.lineWidth = lw;
          ctx.beginPath();
          for (let i = 0; i < 6; i += 1) {
            const ang = (Math.PI * i) / 3 - Math.PI / 2;
            const hx = Math.cos(ang) * rad;
            const hy = Math.sin(ang) * rad;
            if (i === 0) ctx.moveTo(hx, hy);
            else ctx.lineTo(hx, hy);
          }
          ctx.closePath();
          ctx.stroke();
        };
        ctx.globalAlpha = env * 0.92;
        drawHex(hr, isCrit ? 3.8 : 2.8, primary);
        ctx.globalAlpha = env * 0.65;
        drawHex(hr * 0.88, 1.8, core);
      } else if (style === 'rune') {
        // INT: rotating arcane magic circle + 6-point inscribed star
        const rr = r * (isCrit ? 1.62 : 1.5);
        const rot = settleT * Math.PI * 1.4;
        ctx.globalAlpha = env * 0.88;
        ctx.strokeStyle = primary;
        ctx.lineWidth = isCrit ? 2.6 : 2.0;
        ctx.beginPath();
        ctx.arc(0, 0, rr, 0, Math.PI * 2);
        ctx.stroke();
        const drawTri = (offsetAng, col) => {
          ctx.strokeStyle = col;
          ctx.lineWidth = isCrit ? 2.2 : 1.7;
          ctx.beginPath();
          for (let i = 0; i < 3; i += 1) {
            const ang = offsetAng + (Math.PI * 2 * i) / 3;
            const px = Math.cos(ang) * rr * 0.92;
            const py = Math.sin(ang) * rr * 0.92;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.stroke();
        };
        drawTri(rot, secondary);
        drawTri(-rot + Math.PI / 3, core);
      } else if (style === 'ripple') {
        // WIS: 3 staggered concentric astral insight ripples + 4-point star flare
        for (let i = 0; i < 3; i += 1) {
          const lt = clamp((settleT - i * 0.14) / 0.72, 0, 1);
          if (lt <= 0 || lt >= 1) continue;
          const ir = r * (0.85 + easeOutCubic(lt) * (isCrit ? 2.1 : 1.6));
          ctx.globalAlpha = Math.sin(lt * Math.PI) * 0.85;
          ctx.strokeStyle = i % 2 === 0 ? primary : secondary;
          ctx.lineWidth = Math.max(1.2, (isCrit ? 3.2 : 2.2) * (1 - lt * 0.6));
          ctx.beginPath();
          ctx.arc(0, 0, ir, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.save();
        ctx.rotate(settleT * Math.PI * 0.8);
        const sr = r * (isCrit ? 0.95 : 0.75) * env;
        ctx.globalAlpha = env * 0.72;
        ctx.fillStyle = core;
        ctx.beginPath();
        for (let i = 0; i < 8; i += 1) {
          const ang = (Math.PI * i) / 4;
          const rad = i % 2 === 0 ? sr * 1.45 : sr * 0.28;
          const sx = Math.cos(ang) * rad;
          const sy = Math.sin(ang) * rad;
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else if (style === 'sparkle') {
        // CHA: 6 orbiting 4-point twinkling star sparkles in rose-gold & champagne
        const orbitR = r * (isCrit ? 1.66 : 1.52);
        for (let i = 0; i < 6; i += 1) {
          const ang = (Math.PI * 2 * i) / 6 + settleT * Math.PI * 1.6;
          const cx = Math.cos(ang) * orbitR;
          const cy = Math.sin(ang) * orbitR;
          const twinkle = 0.55 + 0.45 * Math.sin(settleT * Math.PI * 5 + i * 1.7);
          const ss = (isCrit ? 10 : 7.5) * env * twinkle;
          ctx.save();
          ctx.translate(cx, cy);
          ctx.globalAlpha = env * 0.95;
          ctx.fillStyle = i % 2 === 0 ? primary : secondary;
          ctx.beginPath();
          for (let j = 0; j < 8; j += 1) {
            const sa = (Math.PI * j) / 4;
            const rad = j % 2 === 0 ? ss : ss * 0.3;
            const sx = Math.cos(sa) * rad;
            const sy = Math.sin(sa) * rad;
            if (j === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      } else if (style === 'menace') {
        // MONSTER: jagged spiky crimson ring expanding & pulsing menacingly
        const mr = r * (1.0 + easeOutCubic(settleT) * (isCrit ? 1.5 : 1.15));
        ctx.globalAlpha = env * 0.92;
        ctx.strokeStyle = primary;
        ctx.lineWidth = isCrit ? 3.6 : 2.6;
        ctx.beginPath();
        const spikes = 16;
        for (let i = 0; i < spikes * 2; i += 1) {
          const ang = (Math.PI * i) / spikes + settleT * 0.4;
          const rr = i % 2 === 0 ? mr * 1.24 : mr * 0.88;
          const px = Math.cos(ang) * rr;
          const py = Math.sin(ang) * rr;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  function drawTokenRankUpForeground(r, fx, nowMs) {
    const t = clamp((nowMs - fx.startAt) / fx.duration, 0, 1);
    const isCrit = fx.kind === 'critical';
    const isMon = Boolean(fx.isMonster);
    const th = getRollTheme(fx.themeKey, isMon);

    // Subtle, passive color shift on the token face that gently fades in and slowly returns to original
    if (t < 0.32) return;
    const shiftT = clamp((t - 0.32) / 0.68, 0, 1);
    const env = shiftT < 0.26
      ? easeOutCubic(shiftT / 0.26)
      : Math.max(0, 1 - easeOutCubic((shiftT - 0.26) / 0.74));
    if (env <= 0.01) return;

    ctx.save();
    ctx.globalAlpha = env;
    ctx.fillStyle = th.tintRgba;
    ctx.beginPath();
    ctx.arc(0, 0, r - 2, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = th.rim;
    ctx.lineWidth = isCrit ? 3.0 : 2.2;
    ctx.globalAlpha = env * 0.86;
    ctx.beginPath();
    ctx.arc(0, 0, r + 1.5, 0, Math.PI * 2);
    ctx.stroke();

    if (isCrit) {
      ctx.strokeStyle = th.core;
      ctx.lineWidth = 1.6;
      ctx.globalAlpha = env * 0.68;
      ctx.beginPath();
      ctx.arc(0, 0, r + 6, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function loadImage(url) {
    if (!url) return null;
    if (imgCache.has(url)) return imgCache.get(url);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => scheduleRender();
    img.onerror = () => {
      img._broken = true;
      scheduleRender();
    };
    img.src = url;
    imgCache.set(url, img);
    return img;
  }

  function getMapBounds() {
    const m = state.map;
    return {
      w: Number(m?.width) || 1600,
      h: Number(m?.height) || 1000,
      gridSize: clamp(Number(m?.gridSize) || 64, 24, 160),
      gridEnabled: m ? m.gridEnabled !== false : true,
    };
  }

  function resetView() {
    const { w, h } = getMapBounds();
    camX = w / 2;
    camY = h / 2;
    if (width > 20 && height > 20) {
      const pad = 0.92;
      zoom = clamp(Math.min((width * pad) / w, (height * pad) / h), 0.25, 2.2);
      hasAutoFit = true;
    }
    scheduleRender();
  }

  function resize() {
    const rect = canvasEl.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    width = rect.width;
    height = rect.height;
    dpr = window.devicePixelRatio || 1;
    canvasEl.width = Math.round(width * dpr);
    canvasEl.height = Math.round(height * dpr);
    if (!hasAutoFit) resetView();
    else scheduleRender();
  }

  function screenToWorld(sx, sy) {
    return {
      x: (sx - width / 2) / zoom + camX,
      y: (sy - height / 2) / zoom + camY,
    };
  }

  function worldToScreen(wx, wy) {
    return {
      x: (wx - camX) * zoom + width / 2,
      y: (wy - camY) * zoom + height / 2,
    };
  }

  function canMoveToken(tok) {
    if (!tok) return false;
    if (state.isGm) return true;
    return tok.kind === 'pc' && tok.ownerUid && tok.ownerUid === state.currentUid;
  }

  function getVisibleTokens() {
    const activeMapId = state.map?.id;
    return (state.tokens || []).filter((t) => !activeMapId || !t.mapId || t.mapId === activeMapId);
  }

  function tokenRadius(tok) {
    const { gridSize } = getMapBounds();
    const scale = clamp(Number(tok?.size) || 1, 0.7, 3);
    return (gridSize * 0.44) * scale;
  }

  function hitTestToken(wx, wy) {
    const list = getVisibleTokens();
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const t = list[i];
      const tx = t.id === dragTokenId && dragLocalPos ? dragLocalPos.x : t.x;
      const ty = t.id === dragTokenId && dragLocalPos ? dragLocalPos.y : t.y;
      const r = tokenRadius(t) + 6;
      const dx = wx - tx;
      const dy = wy - ty;
      if (dx * dx + dy * dy <= r * r) return t;
    }
    return null;
  }

  function drawRoundedRect(x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function render() {
    if (destroyed || !ctx) return;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Outer table backdrop
    const isLight = state.theme === 'light';
    ctx.fillStyle = isLight ? '#d8d0c0' : '#0f1216';
    ctx.fillRect(0, 0, width, height);

    // Camera transform
    ctx.translate(width / 2, height / 2);
    ctx.scale(zoom, zoom);
    ctx.translate(-camX, -camY);

    const { w, h, gridSize, gridEnabled } = getMapBounds();

    // Map base drop shadow & parchment/slate tabletop surface
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.42)';
    ctx.shadowBlur = 24 / zoom;
    ctx.fillStyle = isLight ? '#efe8d8' : '#1b2028';
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    // Map background image (if provided)
    const mapUrl = state.map?.imageUrl || '';
    const mapImg = mapUrl ? loadImage(mapUrl) : null;
    if (mapImg && mapImg.complete && !mapImg._broken && mapImg.naturalWidth > 0) {
      ctx.drawImage(mapImg, 0, 0, w, h);
    } else {
      // Subtle tactile floor gradient
      const grad = ctx.createLinearGradient(0, 0, w, h);
      if (isLight) {
        grad.addColorStop(0, '#f3ecdd');
        grad.addColorStop(1, '#e2d7c1');
      } else {
        grad.addColorStop(0, '#222831');
        grad.addColorStop(1, '#161b22');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }

    // Optional grid overlay
    if (gridEnabled) {
      ctx.beginPath();
      ctx.strokeStyle = isLight ? 'rgba(42, 36, 28, 0.22)' : 'rgba(255, 248, 232, 0.16)';
      ctx.lineWidth = Math.max(1, 1 / zoom);
      for (let x = 0; x <= w; x += gridSize) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      for (let y = 0; y <= h; y += gridSize) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();
    }

    // Map border frame
    ctx.strokeStyle = isLight ? '#8a7a61' : '#3d4654';
    ctx.lineWidth = Math.max(2, 2.5 / zoom);
    ctx.strokeRect(0, 0, w, h);

    // Basic Map Shapes / Props (under portals & tokens)
    const shapes = Array.isArray(state.map?.shapes) ? state.map.shapes : [];
    for (const sh of shapes) {
      const sx = sh.id === dragShapeId && dragShapePos ? dragShapePos.x : (Number(sh.x) || 200);
      const sy = sh.id === dragShapeId && dragShapePos ? dragShapePos.y : (Number(sh.y) || 200);
      const sw = Math.max(16, Number(sh.w) || 120);
      const shh = Math.max(16, Number(sh.h) || 80);
      const col = sh.color || '#64748b';

      ctx.save();
      ctx.translate(sx, sy);
      ctx.fillStyle = col;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.72;

      if (sh.kind === 'circle') {
        ctx.beginPath();
        ctx.ellipse(0, 0, sw / 2, shh / 2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.9;
        ctx.stroke();
      } else if (sh.kind === 'triangle') {
        ctx.beginPath();
        ctx.moveTo(0, -shh / 2);
        ctx.lineTo(sw / 2, shh / 2);
        ctx.lineTo(-sw / 2, shh / 2);
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 0.9;
        ctx.stroke();
      } else if (sh.kind === 'line') {
        ctx.globalAlpha = 0.95;
        ctx.strokeStyle = col;
        ctx.lineWidth = Math.max(4, Math.min(18, shh * 0.16));
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-sw / 2, 0);
        ctx.lineTo(sw / 2, 0);
        ctx.stroke();
        // Arrow tip
        ctx.beginPath();
        ctx.moveTo(sw / 2 - 14, -10);
        ctx.lineTo(sw / 2, 0);
        ctx.lineTo(sw / 2 - 14, 10);
        ctx.stroke();
      } else {
        drawRoundedRect(-sw / 2, -shh / 2, sw, shh, 8);
        ctx.fill();
        ctx.globalAlpha = 0.9;
        ctx.stroke();
      }

      if (sh.label) {
        ctx.globalAlpha = 1;
        ctx.font = '700 12px -apple-system, BlinkMacSystemFont, "Noto Sans KR", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#0f1218';
        ctx.fillText(String(sh.label).slice(0, 20), 1, 1);
        ctx.fillStyle = '#fffdf8';
        ctx.fillText(String(sh.label).slice(0, 20), 0, 0);
      }
      ctx.restore();
    }

    // Interactive Portal / Situation Scene / Battle Scene Pins
    const portals = Array.isArray(state.map?.portals) ? state.map.portals : [];
    for (const pt of portals) {
      const px = pt.id === dragPortalId && dragPortalPos ? dragPortalPos.x : (Number(pt.x) || 200);
      const py = pt.id === dragPortalId && dragPortalPos ? dragPortalPos.y : (Number(pt.y) || 200);
      const pr = 26;
      const isScene = pt.kind === 'scene';
      const isBattle = pt.kind === 'battle';
      const pinColor = isBattle ? '#ef4444' : (isScene ? '#e0a52c' : '#2dd4bf');
      const bgFill = isBattle ? 'rgba(48, 12, 16, 0.94)' : (isScene ? 'rgba(42, 30, 12, 0.92)' : 'rgba(12, 36, 40, 0.92)');

      ctx.save();
      ctx.translate(px, py);

      // Outer luminous ring
      ctx.beginPath();
      ctx.arc(0, 0, pr + 4, 0, Math.PI * 2);
      ctx.strokeStyle = isBattle ? 'rgba(239, 68, 68, 0.5)' : (isScene ? 'rgba(224, 165, 44, 0.45)' : 'rgba(45, 212, 191, 0.45)');
      ctx.lineWidth = 3;
      ctx.stroke();

      // Pin disc (diamond for battle, rounded square for scene, circle for map portal)
      ctx.beginPath();
      if (isBattle) {
        ctx.moveTo(0, -pr - 3);
        ctx.lineTo(pr + 3, 0);
        ctx.lineTo(0, pr + 3);
        ctx.lineTo(-pr - 3, 0);
        ctx.closePath();
      } else if (isScene) {
        drawRoundedRect(-pr, -pr, pr * 2, pr * 2, 12);
      } else {
        ctx.arc(0, 0, pr, 0, Math.PI * 2);
      }
      ctx.fillStyle = bgFill;
      ctx.fill();
      ctx.strokeStyle = pinColor;
      ctx.lineWidth = 2.8;
      ctx.stroke();

      // Icon
      ctx.font = '20px -apple-system, BlinkMacSystemFont, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pt.icon || (isBattle ? '⚔' : (isScene ? '🛒' : '🚪')), 0, 1);

      // Label pill below pin
      const pLabel = String(pt.name || (isBattle ? '배틀 씬' : (isScene ? '상황 씬' : '포탈'))).slice(0, 18);
      ctx.font = '800 12px -apple-system, BlinkMacSystemFont, "Noto Sans KR", sans-serif';
      const tw = ctx.measureText(pLabel).width;
      const pw = tw + 14;
      const ph = 20;
      const ly = pr + 6;
      ctx.fillStyle = 'rgba(12, 15, 20, 0.9)';
      drawRoundedRect(-pw / 2, ly, pw, ph, 6);
      ctx.fill();
      ctx.strokeStyle = pinColor;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = '#fff9eb';
      ctx.fillText(pLabel, 0, ly + ph / 2 + 0.5);

      ctx.restore();
    }

    function traceTokenShape(kind, radius) {
      ctx.beginPath();
      if (kind === 'monster') {
        // Faceted spiky octagon silhouette for Monsters
        const pts = 8;
        for (let i = 0; i < pts * 2; i += 1) {
          const ang = (Math.PI * i) / pts - Math.PI / 2;
          const rr = i % 2 === 0 ? radius * 1.08 : radius * 0.90;
          const px = Math.cos(ang) * rr;
          const py = Math.sin(ang) * rr;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
      } else if (kind === 'npc') {
        // Rounded squircle / shield badge for NPCs
        drawRoundedRect(-radius * 0.96, -radius * 0.96, radius * 1.92, radius * 1.92, radius * 0.42);
      } else {
        // Classic crisp circle for Player Characters
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
      }
    }

    // Tokens
    const nowMs = performance.now();
    const tokens = getVisibleTokens();
    for (const tok of tokens) {
      const tx = tok.id === dragTokenId && dragLocalPos ? dragLocalPos.x : (Number(tok.x) || 0);
      const ty = tok.id === dragTokenId && dragLocalPos ? dragLocalPos.y : (Number(tok.y) || 0);
      const r = tokenRadius(tok);
      const ringColor = tok.color || KIND_COLORS[tok.kind] || '#3b82f6';
      const isSelected = tok.id === state.selectedTokenId;
      const isTargeted = tok.id === state.targetTokenId;
      const isMine = tok.kind === 'pc' && tok.ownerUid === state.currentUid;

      ctx.save();
      ctx.translate(tx, ty);

      // Post-cut-in subtle energy convergence aura
      const fx = tokenEffects.get(tok.id);
      if (fx) {
        if (nowMs - fx.startAt >= fx.duration) {
          tokenEffects.delete(tok.id);
        } else {
          drawTokenRankUpEffect(r, fx, nowMs);
        }
      }

      // Selection / target indicator ring
      if (isSelected || isTargeted) {
        traceTokenShape(tok.kind, r + 6);
        ctx.strokeStyle = isTargeted ? '#ef4444' : '#d4a039';
        ctx.lineWidth = 3.5;
        ctx.stroke();
      }

      // Token drop shadow
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.48)';
      ctx.shadowBlur = tok.id === dragTokenId ? 18 : 8;
      ctx.shadowOffsetY = tok.id === dragTokenId ? 6 : 3;
      traceTokenShape(tok.kind, r);
      ctx.fillStyle = ringColor;
      ctx.fill();
      ctx.restore();

      // Clipped interior avatar or initials
      ctx.save();
      traceTokenShape(tok.kind, r - 3);
      ctx.clip();

      const tImg = tok.imageUrl ? loadImage(tok.imageUrl) : null;
      if (tImg && tImg.complete && !tImg._broken && tImg.naturalWidth > 0) {
        const aspect = tImg.naturalWidth / tImg.naturalHeight;
        const inner = (r - 2) * 2.1;
        let dw = inner;
        let dh = inner;
        if (aspect > 1) dw = inner * aspect;
        else dh = inner / aspect;
        ctx.drawImage(tImg, -dw / 2, -dh / 2, dw, dh);
      } else {
        ctx.fillStyle = isLight ? '#2c333f' : (tok.kind === 'monster' ? '#2a1216' : (tok.kind === 'npc' ? '#132729' : '#1b2029'));
        ctx.fillRect(-r * 1.2, -r * 1.2, r * 2.4, r * 2.4);
        ctx.fillStyle = '#f8f5ec';
        ctx.font = `800 ${Math.max(12, Math.round(r * 0.78))}px -apple-system, BlinkMacSystemFont, "Noto Sans KR", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(getInitials(tok.name), 0, 1);
      }
      ctx.restore();

      // Outer crisp distinct border
      traceTokenShape(tok.kind, r);
      ctx.strokeStyle = isMine ? '#f6d57a' : (tok.kind === 'monster' ? '#ff6b6b' : (tok.kind === 'npc' ? '#2dd4bf' : ringColor));
      ctx.lineWidth = isMine ? 3.8 : 3.2;
      ctx.stroke();

      // Small corner kind badge so PC / Monster / NPC are unmistakable
      if (tok.kind === 'monster' || tok.kind === 'npc') {
        const bx = r * 0.72;
        const by = -r * 0.72;
        ctx.fillStyle = tok.kind === 'monster' ? '#dc2626' : '#0f766e';
        ctx.beginPath();
        ctx.arc(bx, by, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 9px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tok.kind === 'monster' ? 'M' : 'N', bx, by + 0.5);
      }

      // Nameplate pill (top)
      const label = String(tok.name || '').slice(0, 14);
      if (label) {
        ctx.font = '700 12px -apple-system, BlinkMacSystemFont, "Noto Sans KR", sans-serif';
        const tw = ctx.measureText(label).width;
        const pw = tw + 12;
        const ph = 18;
        const py = -r - ph - 5;
        ctx.fillStyle = isLight ? 'rgba(28, 25, 21, 0.86)' : 'rgba(12, 15, 20, 0.86)';
        drawRoundedRect(-pw / 2, py, pw, ph, 5);
        ctx.fill();
        ctx.fillStyle = '#f8f5ec';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, 0, py + ph / 2 + 0.5);
      }

      // Active Status Condition pills above nameplate
      const conds = Array.isArray(tok.conditions) ? tok.conditions.slice(0, 4) : [];
      if (conds.length > 0) {
        const badgeText = conds.map((c) => {
          const map = {
            weak: '허약', shaky: '떨림', sick: '병듦', stunned: '혼란', confused: '당황', scarred: '상처',
            all_m1: '전체-1', all_p1: '전체+1', all_m2: '전체-2', all_p2: '전체+2',
          };
          return map[c] || c;
        }).join(' · ');
        ctx.font = '800 10px -apple-system, BlinkMacSystemFont, "Noto Sans KR", sans-serif';
        const ctw = ctx.measureText(badgeText).width;
        const cpw = ctw + 12;
        const cph = 16;
        const cpy = -r - 42;
        const hasBuff = conds.some((c) => c === 'all_p1' || c === 'all_p2');
        const hasDebuff = conds.some((c) => c !== 'all_p1' && c !== 'all_p2');
        ctx.fillStyle = hasDebuff ? 'rgba(185, 28, 28, 0.92)' : (hasBuff ? 'rgba(21, 128, 61, 0.92)' : 'rgba(180, 83, 9, 0.92)');
        drawRoundedRect(-cpw / 2, cpy, cpw, cph, 8);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeText, 0, cpy + cph / 2 + 0.5);
      }

      // Mini HP bar (bottom)
      const maxHp = Number(tok.maxHp) || 0;
      if (maxHp > 0) {
        const hp = clamp(Number(tok.hp) || 0, 0, maxHp);
        const pct = hp / maxHp;
        const bw = Math.max(46, r * 1.9);
        const bh = 8;
        const bx = -bw / 2;
        const by = r + 5;
        ctx.fillStyle = 'rgba(12, 15, 20, 0.86)';
        drawRoundedRect(bx - 1, by - 1, bw + 2, bh + 2, 4);
        ctx.fill();

        ctx.fillStyle = pct > 0.5 ? '#2fb866' : pct > 0.2 ? '#e0a52c' : '#db4b4b';
        if (pct > 0) {
          drawRoundedRect(bx, by, bw * pct, bh, 3);
          ctx.fill();
        }
      }

      // Dead/0HP badge
      if (maxHp > 0 && (Number(tok.hp) || 0) <= 0) {
        ctx.fillStyle = 'rgba(20, 12, 12, 0.68)';
        ctx.beginPath();
        ctx.arc(0, 0, r - 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f26d6d';
        ctx.font = `900 ${Math.max(12, Math.round(r * 0.7))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('✕', 0, 1);
      }

      // Foreground lock-in flare over token face
      if (fx && tokenEffects.has(tok.id)) {
        drawTokenRankUpForeground(r, fx, nowMs);
      }

      ctx.restore();
    }

    drawPings(nowMs);

    ctx.restore();
  }

  function pointerLocal(e) {
    const rect = canvasEl.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function snapCoord(val) {
    if (!state.snapToGrid) return val;
    const { gridSize } = getMapBounds();
    return Math.round((val - gridSize / 2) / gridSize) * gridSize + gridSize / 2;
  }

  // Active Ping Ripples
  const pings = [];

  function drawPings(nowMs) {
    for (let i = pings.length - 1; i >= 0; i -= 1) {
      const pg = pings[i];
      const t = (nowMs - pg.startAt) / pg.duration;
      if (t >= 1) {
        pings.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.translate(pg.x, pg.y);
      const maxR = 115;
      for (let rIdx = 0; rIdx < 3; rIdx += 1) {
        const lt = clamp((t - rIdx * 0.16) / 0.68, 0, 1);
        if (lt <= 0 || lt >= 1) continue;
        const rad = 8 + easeOutCubic(lt) * maxR;
        ctx.beginPath();
        ctx.arc(0, 0, rad, 0, Math.PI * 2);
        ctx.strokeStyle = pg.color || '#f6cf6b';
        ctx.lineWidth = Math.max(1.5, (1 - lt) * 6);
        ctx.globalAlpha = (1 - lt) * 0.92;
        ctx.stroke();
      }
      // Center dot & sender label
      const fade = t < 0.7 ? 1 : (1 - t) / 0.3;
      ctx.globalAlpha = Math.max(0, fade);
      ctx.fillStyle = pg.color || '#f6cf6b';
      ctx.beginPath();
      ctx.arc(0, 0, 7, 0, Math.PI * 2);
      ctx.fill();
      if (pg.label) {
        ctx.font = '800 12px -apple-system, BlinkMacSystemFont, "Noto Sans KR", sans-serif';
        const tw = ctx.measureText(pg.label).width;
        const pw = tw + 12;
        ctx.fillStyle = 'rgba(12, 15, 20, 0.88)';
        drawRoundedRect(-pw / 2, -32, pw, 20, 6);
        ctx.fill();
        ctx.fillStyle = '#fff9e6';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(pg.label, 0, -22);
      }
      ctx.restore();
    }
    if (pings.length > 0) scheduleRender();
  }

  function isGmUser() {
    return Boolean(state.isGm || state.role === 'gm');
  }

  let dragPortalId = null;
  let dragPortalPos = null;
  let dragPortalOrig = null;
  let dragShapeId = null;
  let dragShapePos = null;
  let dragShapeOrig = null;
  let dragTokenOrig = null;
  let pointerDownScreen = null;
  let pointerDownToken = null;
  let pointerDownPortal = null;
  let pointerDownShape = null;
  let pingHoldTimer = null;
  let pingFiredThisPress = false;

  function cancelPingTimer() {
    if (pingHoldTimer) {
      clearTimeout(pingHoldTimer);
      pingHoldTimer = null;
    }
  }

  function worldToScreen(wx, wy) {
    return {
      x: (wx - camX) * zoom + width / 2,
      y: (wy - camY) * zoom + height / 2,
    };
  }

  function hitTestPortal(wx, wy) {
    const portals = Array.isArray(state.map?.portals) ? state.map.portals : [];
    for (let i = portals.length - 1; i >= 0; i -= 1) {
      const pt = portals[i];
      const dx = wx - (Number(pt.x) || 0);
      const dy = wy - (Number(pt.y) || 0);
      if (Math.hypot(dx, dy) <= 32) return pt;
    }
    return null;
  }

  function hitTestShape(wx, wy) {
    const shapes = Array.isArray(state.map?.shapes) ? state.map.shapes : [];
    for (let i = shapes.length - 1; i >= 0; i -= 1) {
      const sh = shapes[i];
      const sx = Number(sh.x) || 0;
      const sy = Number(sh.y) || 0;
      const hw = Math.max(20, (Number(sh.w) || 120) / 2);
      const hh = Math.max(18, (Number(sh.h) || 80) / 2);
      if (wx >= sx - hw && wx <= sx + hw && wy >= sy - hh && wy <= sy + hh) return sh;
    }
    return null;
  }

  function onPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
    canvasEl.setPointerCapture?.(e.pointerId);
    const p = pointerLocal(e);
    activePointers.set(e.pointerId, p);
    pointerDownScreen = { x: p.x, y: p.y };
    pointerDownToken = null;
    pointerDownPortal = null;
    pointerDownShape = null;
    pingFiredThisPress = false;
    cancelPingTimer();

    if (activePointers.size === 2) {
      dragTokenId = null;
      dragLocalPos = null;
      dragPortalId = null;
      dragPortalPos = null;
      dragShapeId = null;
      dragShapePos = null;
      panAnchor = null;
      const pts = Array.from(activePointers.values());
      const dx = pts[1].x - pts[0].x;
      const dy = pts[1].y - pts[0].y;
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const midWorld = screenToWorld(mid.x, mid.y);
      pinchState = {
        dist: Math.hypot(dx, dy) || 1,
        zoom,
        midWorldX: midWorld.x,
        midWorldY: midWorld.y,
      };
      return;
    }

    const wPt = screenToWorld(p.x, p.y);
    const hit = e.button === 1 ? null : hitTestToken(wPt.x, wPt.y);

    if (hit) {
      pointerDownToken = hit;
      callbacks.onTokenSelect?.(hit);
      if (canMoveToken(hit)) {
        dragTokenId = hit.id;
        dragTokenOrig = { x: Number(hit.x) || 0, y: Number(hit.y) || 0 };
        dragLocalPos = { x: dragTokenOrig.x, y: dragTokenOrig.y };
        dragOffset = { x: dragLocalPos.x - wPt.x, y: dragLocalPos.y - wPt.y };
        lastEmitAt = 0;
        canvasEl.style.cursor = 'grabbing';
        scheduleRender();
        return;
      } else {
        callbacks.onPermissionDenied?.(hit);
      }
    } else {
      const hitPortal = e.button === 1 ? null : hitTestPortal(wPt.x, wPt.y);
      if (hitPortal) {
        pointerDownPortal = hitPortal;
        callbacks.onTokenSelect?.(null);
        if (isGmUser()) {
          dragPortalId = hitPortal.id;
          dragPortalOrig = { x: Number(hitPortal.x) || 0, y: Number(hitPortal.y) || 0 };
          dragPortalPos = { x: dragPortalOrig.x, y: dragPortalOrig.y };
          dragOffset = { x: dragPortalPos.x - wPt.x, y: dragPortalPos.y - wPt.y };
          canvasEl.style.cursor = 'grabbing';
          scheduleRender();
        }
        return;
      }
      if (e.button !== 1 && isGmUser()) {
        const hitSh = hitTestShape(wPt.x, wPt.y);
        if (hitSh) {
          pointerDownShape = hitSh;
          callbacks.onTokenSelect?.(null);
          dragShapeId = hitSh.id;
          dragShapeOrig = { x: Number(hitSh.x) || 0, y: Number(hitSh.y) || 0 };
          dragShapePos = { x: dragShapeOrig.x, y: dragShapeOrig.y };
          dragOffset = { x: dragShapePos.x - wPt.x, y: dragShapePos.y - wPt.y };
          canvasEl.style.cursor = 'grabbing';
          scheduleRender();
          return;
        }
      }
      callbacks.onTokenSelect?.(null);
    }

    // Long-press on empty canvas triggers Ping wave!
    if (e.button === 0 || e.pointerType === 'touch') {
      const pingPt = { x: Math.round(wPt.x), y: Math.round(wPt.y) };
      pingHoldTimer = setTimeout(() => {
        pingFiredThisPress = true;
        panAnchor = null;
        canvasEl.style.cursor = 'default';
        callbacks.onPing?.(pingPt.x, pingPt.y);
      }, 420);
    }

    panAnchor = { camX, camY, ptrX: p.x, ptrY: p.y };
    canvasEl.style.cursor = 'grabbing';
  }

  function onPointerMove(e) {
    const p = pointerLocal(e);
    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, p);
    }

    if (pointerDownScreen && Math.hypot(p.x - pointerDownScreen.x, p.y - pointerDownScreen.y) > 8) {
      cancelPingTimer();
    }

    if (activePointers.size === 2 && pinchState) {
      cancelPingTimer();
      const pts = Array.from(activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      zoom = clamp(pinchState.zoom * (dist / pinchState.dist), 0.25, 3.0);
      camX = pinchState.midWorldX - (mid.x - width / 2) / zoom;
      camY = pinchState.midWorldY - (mid.y - height / 2) / zoom;
      scheduleRender();
      return;
    }

    if (dragTokenId && dragLocalPos) {
      const wPt = screenToWorld(p.x, p.y);
      const bounds = getMapBounds();
      const nx = clamp(wPt.x + dragOffset.x, 20, bounds.w - 20);
      const ny = clamp(wPt.y + dragOffset.y, 20, bounds.h - 20);
      dragLocalPos = { x: nx, y: ny };
      scheduleRender();

      const now = performance.now();
      if (now - lastEmitAt > 120) {
        lastEmitAt = now;
        callbacks.onTokenMove?.(dragTokenId, Math.round(nx), Math.round(ny), false, dragTokenOrig);
      }
      return;
    }

    if (dragPortalId && dragPortalPos) {
      const wPt = screenToWorld(p.x, p.y);
      const bounds = getMapBounds();
      dragPortalPos = {
        x: clamp(wPt.x + dragOffset.x, 30, bounds.w - 30),
        y: clamp(wPt.y + dragOffset.y, 30, bounds.h - 30),
      };
      scheduleRender();
      return;
    }

    if (dragShapeId && dragShapePos) {
      const wPt = screenToWorld(p.x, p.y);
      const bounds = getMapBounds();
      dragShapePos = {
        x: clamp(wPt.x + dragOffset.x, 20, bounds.w - 20),
        y: clamp(wPt.y + dragOffset.y, 20, bounds.h - 20),
      };
      scheduleRender();
      return;
    }

    if (panAnchor) {
      camX = panAnchor.camX - (p.x - panAnchor.ptrX) / zoom;
      camY = panAnchor.camY - (p.y - panAnchor.ptrY) / zoom;
      scheduleRender();
    } else if (e.pointerType === 'mouse') {
      const wPt = screenToWorld(p.x, p.y);
      const hit = hitTestToken(wPt.x, wPt.y);
      if (hit) {
        canvasEl.style.cursor = canMoveToken(hit) ? 'grab' : 'pointer';
      } else if (hitTestPortal(wPt.x, wPt.y)) {
        canvasEl.style.cursor = isGmUser() ? 'grab' : 'pointer';
      } else if (isGmUser() && hitTestShape(wPt.x, wPt.y)) {
        canvasEl.style.cursor = 'grab';
      } else {
        canvasEl.style.cursor = 'default';
      }
    }
  }

  function onPointerUp(e) {
    cancelPingTimer();
    const p = pointerLocal(e);
    const movedDist = pointerDownScreen ? Math.hypot(p.x - pointerDownScreen.x, p.y - pointerDownScreen.y) : 999;
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) pinchState = null;

    if (dragTokenId && dragLocalPos) {
      const bounds = getMapBounds();
      const finalX = clamp(Math.round(snapCoord(dragLocalPos.x)), 20, bounds.w - 20);
      const finalY = clamp(Math.round(snapCoord(dragLocalPos.y)), 20, bounds.h - 20);
      const tid = dragTokenId;
      const orig = dragTokenOrig;
      dragTokenId = null;
      dragLocalPos = null;
      dragTokenOrig = null;
      canvasEl.style.cursor = 'default';
      if (movedDist >= 6) {
        callbacks.onTokenMove?.(tid, finalX, finalY, true, orig);
      } else if (pointerDownToken) {
        const sp = worldToScreen(Number(pointerDownToken.x) || 0, (Number(pointerDownToken.y) || 0) + tokenRadius(pointerDownToken) + 14);
        callbacks.onTokenQuickOpen?.(pointerDownToken, sp);
      }
      scheduleRender();
    } else if (movedDist < 6 && pointerDownToken && !pingFiredThisPress) {
      const sp = worldToScreen(Number(pointerDownToken.x) || 0, (Number(pointerDownToken.y) || 0) + tokenRadius(pointerDownToken) + 14);
      callbacks.onTokenQuickOpen?.(pointerDownToken, sp);
    }

    if (dragPortalId && dragPortalPos) {
      const pid = dragPortalId;
      const fx = Math.round(dragPortalPos.x);
      const fy = Math.round(dragPortalPos.y);
      const orig = dragPortalOrig;
      dragPortalId = null;
      dragPortalPos = null;
      dragPortalOrig = null;
      canvasEl.style.cursor = 'default';
      if (movedDist >= 6) {
        callbacks.onPortalMove?.(pid, fx, fy, orig);
      } else if (pointerDownPortal) {
        callbacks.onPortalClick?.(pointerDownPortal);
      }
      scheduleRender();
    } else if (movedDist < 6 && pointerDownPortal && !pingFiredThisPress) {
      callbacks.onPortalClick?.(pointerDownPortal);
    }

    if (dragShapeId && dragShapePos) {
      const sid = dragShapeId;
      const fx = Math.round(dragShapePos.x);
      const fy = Math.round(dragShapePos.y);
      const orig = dragShapeOrig;
      dragShapeId = null;
      dragShapePos = null;
      dragShapeOrig = null;
      canvasEl.style.cursor = 'default';
      if (movedDist >= 6) {
        callbacks.onShapeMove?.(sid, fx, fy, orig);
      }
      scheduleRender();
    }

    pointerDownScreen = null;
    pointerDownToken = null;
    pointerDownPortal = null;
    pointerDownShape = null;

    if (activePointers.size === 0) {
      panAnchor = null;
      canvasEl.style.cursor = 'default';
    }
  }

  function onContextMenu(e) {
    cancelPingTimer();
    const p = pointerLocal(e);
    const wPt = screenToWorld(p.x, p.y);
    const hitTok = hitTestToken(wPt.x, wPt.y);
    if (hitTok) {
      e.preventDefault();
      callbacks.onTokenSelect?.(hitTok);
      const sp = worldToScreen(Number(hitTok.x) || 0, (Number(hitTok.y) || 0) + tokenRadius(hitTok) + 14);
      callbacks.onTokenQuickOpen?.(hitTok, sp);
      return;
    }
    const hitP = hitTestPortal(wPt.x, wPt.y);
    if (hitP && isGmUser()) {
      e.preventDefault();
      callbacks.onPortalEdit?.(hitP);
      return;
    }
    const hitSh = hitTestShape(wPt.x, wPt.y);
    if (hitSh && isGmUser()) {
      e.preventDefault();
      callbacks.onShapeEdit?.(hitSh);
    }
  }

  function onWheel(e) {
    e.preventDefault();
    const p = pointerLocal(e);
    const before = screenToWorld(p.x, p.y);
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    zoom = clamp(zoom * factor, 0.25, 3.0);
    camX = before.x - (p.x - width / 2) / zoom;
    camY = before.y - (p.y - height / 2) / zoom;
    scheduleRender();
  }

  canvasEl.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  canvasEl.addEventListener('contextmenu', onContextMenu);
  canvasEl.addEventListener('wheel', onWheel, { passive: false });

  let ro = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => resize());
    ro.observe(canvasEl);
  }
  resize();

  return {
    setState(partial) {
      const mapChanged = partial.map && state.map?.id !== partial.map?.id;
      state = { ...state, ...partial };
      if (mapChanged) {
        hasAutoFit = false;
        resetView();
      } else {
        scheduleRender();
      }
    },
    zoomBy(factor) {
      zoom = clamp(zoom * factor, 0.25, 3.0);
      scheduleRender();
    },
    resetView,
    resize,
    worldToScreen,
    getViewportCenterWorld() {
      const bounds = getMapBounds();
      return {
        x: clamp(Math.round(snapCoord(camX)), 40, bounds.w - 40),
        y: clamp(Math.round(snapCoord(camY)), 40, bounds.h - 40),
      };
    },
    getZoom() {
      return zoom;
    },
    triggerTokenEffect(tokenId, opts = {}) {
      if (!tokenId || destroyed) return;
      const isCrit = (opts.kind || 'critical') === 'critical';
      tokenEffects.set(tokenId, {
        startAt: performance.now(),
        duration: Number(opts.duration) || (isCrit ? 2200 : 1700),
        kind: opts.kind || 'critical',
        isMonster: Boolean(opts.isMonster),
        themeKey: opts.themeKey || (opts.isMonster ? 'MONSTER' : 'DEFAULT'),
        particles: createBurstParticles(isCrit ? 26 : 16, isCrit),
      });
      scheduleRender();
    },
    triggerPing(wx, wy, color = '#f6cf6b', label = '') {
      if (destroyed) return;
      pings.push({
        x: Number(wx) || 0,
        y: Number(wy) || 0,
        color,
        label,
        startAt: performance.now(),
        duration: 1850,
      });
      scheduleRender();
    },
    destroy() {
      destroyed = true;
      cancelPingTimer();
      canvasEl.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      canvasEl.removeEventListener('contextmenu', onContextMenu);
      canvasEl.removeEventListener('wheel', onWheel);
      ro?.disconnect();
    },
  };
}
