// Interactive HTML5 VTT Canvas (Pan, Zoom, Pinch-to-Zoom, Grid, Permission-Checked Token Drag)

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
    for (let i = 0; i < count; i += 1) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.28;
      list.push({
        angle,
        speed: (isCrit ? 1.85 : 1.3) + Math.random() * (isCrit ? 2.1 : 1.4),
        size: (isCrit ? 4.2 : 3.0) + Math.random() * 4.5,
        delay: Math.random() * 0.16,
        spin: (Math.random() - 0.5) * 6,
        kind: i % 3 === 0 ? 'diamond' : 'spark',
      });
    }
    return list;
  }

  function drawCurvedWing(side, unfold, span, primary, secondary, core) {
    if (unfold <= 0.01) return;
    ctx.save();
    ctx.scale(side, 1);
    const baseAngle = -0.28 + unfold * 0.42;
    ctx.rotate(baseAngle);

    const feathers = [
      { ox: 0.72, oy: -0.26, len: 2.05, w: 0.36, rot: -0.52, delay: 0.0 },
      { ox: 0.74, oy: -0.06, len: 1.85, w: 0.32, rot: -0.22, delay: 0.06 },
      { ox: 0.70, oy: 0.12, len: 1.56, w: 0.28, rot: 0.08, delay: 0.12 },
      { ox: 0.62, oy: 0.28, len: 1.24, w: 0.24, rot: 0.36, delay: 0.18 },
      { ox: 0.50, oy: 0.40, len: 0.92, w: 0.20, rot: 0.62, delay: 0.24 },
    ];

    for (const f of feathers) {
      const fu = clamp((unfold - f.delay) / (1 - f.delay), 0, 1);
      if (fu <= 0.01) continue;
      const e = easeOutBack(fu);
      ctx.save();
      ctx.translate(span * f.ox, span * f.oy);
      ctx.rotate(f.rot * fu);
      const fl = span * f.len * Math.max(0.05, e);
      const fw = span * f.w * (0.45 + 0.55 * fu);

      // Outer energy feather silhouette (curved Bezier blade)
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(fl * 0.48, -fw * 1.15, fl, -fw * 0.18);
      ctx.quadraticCurveTo(fl * 0.58, fw * 0.72, 0, fw * 0.22);
      ctx.closePath();

      const grad = ctx.createLinearGradient(0, 0, fl, 0);
      grad.addColorStop(0, primary);
      grad.addColorStop(0.55, secondary);
      grad.addColorStop(1, core);
      ctx.fillStyle = grad;
      ctx.fill();

      // Inner luminous rib highlight (no shadowBlur!)
      ctx.beginPath();
      ctx.moveTo(fl * 0.08, 0);
      ctx.quadraticCurveTo(fl * 0.52, -fw * 0.35, fl * 0.92, -fw * 0.12);
      ctx.strokeStyle = core;
      ctx.lineWidth = Math.max(1.2, span * 0.045);
      ctx.stroke();

      ctx.restore();
    }
    ctx.restore();
  }

  function drawPolygonRing(radius, sides, lineWidth, strokeStyle, dash) {
    ctx.save();
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    for (let i = 0; i < sides; i += 1) {
      const a = (Math.PI * 2 * i) / sides;
      const px = Math.cos(a) * radius;
      const py = Math.sin(a) * radius;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
    ctx.restore();
  }

  function drawTokenRankUpEffect(r, fx, nowMs) {
    const t = clamp((nowMs - fx.startAt) / fx.duration, 0, 1);
    const isCrit = fx.kind === 'critical';
    const isMon = Boolean(fx.isMonster);

    const primary = isMon ? '#ef4444' : (isCrit ? '#f59e0b' : '#0ea5e9');
    const secondary = isMon ? '#fb7185' : (isCrit ? '#fde047' : '#38bdf8');
    const core = '#fffef7';
    const bloomRgba = isMon
      ? 'rgba(239, 68, 68, 0.52)'
      : (isCrit ? 'rgba(246, 207, 107, 0.56)' : 'rgba(56, 189, 248, 0.46)');

    // Envelope: explosive unfold (0..0.32), lock-in crest hold (0.32..0.64), smooth retract (0.64..1.0)
    const unfold = t < 0.32
      ? easeOutCubic(t / 0.32)
      : (t < 0.64 ? 1.0 : Math.max(0, 1 - easeOutCubic((t - 0.64) / 0.36)));
    const alpha = t < 0.10
      ? t / 0.10
      : (t < 0.70 ? 1.0 : Math.max(0, 1 - (t - 0.70) / 0.30));
    const crestFlash = t >= 0.28 && t <= 0.56 ? Math.sin(((t - 0.28) / 0.28) * Math.PI) : 0;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = 'lighter';

    // 1. Multi-layer additive radial bloom (replaces expensive shadowBlur at 60fps)
    const bloomR = r * (2.2 + unfold * (isCrit ? 1.9 : 1.2) + crestFlash * 0.6);
    const bloom = ctx.createRadialGradient(0, 0, r * 0.25, 0, 0, bloomR);
    bloom.addColorStop(0, core);
    bloom.addColorStop(0.28, bloomRgba);
    bloom.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = bloom;
    ctx.beginPath();
    ctx.arc(0, 0, bloomR, 0, Math.PI * 2);
    ctx.fill();

    // 2. Rotating radiant light beams (18 beams on crit, 10 on combat)
    const rayCount = isCrit ? 18 : 10;
    const rayOuter = r * (1.5 + easeOutCubic(Math.min(1, t * 1.5)) * (isCrit ? 2.5 : 1.65));
    ctx.save();
    ctx.rotate(t * (isCrit ? 1.8 : 1.0));
    for (let i = 0; i < rayCount; i += 1) {
      const a = (Math.PI * 2 * i) / rayCount;
      const len = i % 2 === 0 ? rayOuter : rayOuter * 0.74;
      const w = (i % 2 === 0 ? 0.055 : 0.03) * (1 - t * 0.45);
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.55);
      ctx.lineTo(Math.cos(a - w) * len, Math.sin(a - w) * len);
      ctx.lineTo(Math.cos(a + w) * len, Math.sin(a + w) * len);
      ctx.closePath();
      ctx.fillStyle = i % 2 === 0 ? secondary : primary;
      ctx.globalAlpha = alpha * (0.45 + 0.35 * crestFlash);
      ctx.fill();
    }
    ctx.restore();
    ctx.globalAlpha = alpha;

    // 3. Curved 5-feather LoL-style rank-up wings
    if (isCrit || fx.kind === 'combat') {
      const wingSpan = r * (isCrit ? 1.15 : 0.88);
      drawCurvedWing(-1, unfold, wingSpan, primary, secondary, core);
      drawCurvedWing(1, unfold, wingSpan, primary, secondary, core);
    }

    // 4. Triple counter-rotating geometric rune/emblem rings
    ctx.save();
    ctx.rotate(-t * 2.4);
    drawPolygonRing(r * (1.25 + 0.32 * unfold), 6, 2.8 + crestFlash * 2.2, secondary, null);
    ctx.restore();

    ctx.save();
    ctx.rotate(t * 3.1);
    drawPolygonRing(r * (1.52 + 0.42 * unfold), 8, 2.0 + crestFlash * 1.4, primary, [10, 6]);
    ctx.restore();

    if (isCrit) {
      ctx.save();
      ctx.rotate(-t * 1.4);
      ctx.beginPath();
      ctx.setLineDash([4, 8]);
      ctx.arc(0, 0, r * (1.88 + 0.35 * unfold), 0, Math.PI * 2);
      ctx.strokeStyle = core;
      ctx.lineWidth = 1.6;
      ctx.globalAlpha = alpha * 0.65;
      ctx.stroke();
      ctx.restore();
    }

    // 5. Twin expanding shockwave rings on lock-in
    if (t >= 0.24) {
      const wave1 = clamp((t - 0.24) / 0.42, 0, 1);
      if (wave1 < 1) {
        const e1 = easeOutCubic(wave1);
        ctx.beginPath();
        ctx.arc(0, 0, r * (1.0 + e1 * (isCrit ? 2.9 : 2.1)), 0, Math.PI * 2);
        ctx.strokeStyle = core;
        ctx.lineWidth = (1 - wave1) * 6.5;
        ctx.globalAlpha = alpha * (1 - wave1) * 0.92;
        ctx.stroke();
      }
      const wave2 = clamp((t - 0.34) / 0.44, 0, 1);
      if (wave2 > 0 && wave2 < 1) {
        const e2 = easeOutCubic(wave2);
        ctx.beginPath();
        ctx.arc(0, 0, r * (0.95 + e2 * (isCrit ? 2.4 : 1.7)), 0, Math.PI * 2);
        ctx.strokeStyle = secondary;
        ctx.lineWidth = (1 - wave2) * 4.2;
        ctx.globalAlpha = alpha * (1 - wave2) * 0.85;
        ctx.stroke();
      }
    }

    // 6. Burst diamond & spark particles
    const particles = fx.particles || [];
    for (const p of particles) {
      const pt = clamp((t - p.delay) / 0.72, 0, 1);
      if (pt <= 0 || pt >= 1) continue;
      const dist = r * (0.9 + easeOutCubic(pt) * p.speed * 1.65);
      const px = Math.cos(p.angle) * dist;
      const py = Math.sin(p.angle) * dist;
      const ps = p.size * (1 - pt * 0.75);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(p.angle + pt * p.spin);
      ctx.globalAlpha = alpha * (1 - pt) * 0.95;
      ctx.fillStyle = p.kind === 'diamond' ? core : secondary;
      ctx.beginPath();
      if (p.kind === 'diamond') {
        ctx.moveTo(0, -ps * 1.3);
        ctx.lineTo(ps * 0.7, 0);
        ctx.lineTo(0, ps * 1.3);
        ctx.lineTo(-ps * 0.7, 0);
      } else {
        ctx.moveTo(ps * 1.6, 0);
        ctx.lineTo(-ps * 1.2, -ps * 0.45);
        ctx.lineTo(-ps * 1.2, ps * 0.45);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  function drawTokenRankUpForeground(r, fx, nowMs) {
    const t = clamp((nowMs - fx.startAt) / fx.duration, 0, 1);
    const isCrit = fx.kind === 'critical';
    const isMon = Boolean(fx.isMonster);
    const flare = t >= 0.24 && t <= 0.58 ? Math.sin(((t - 0.24) / 0.34) * Math.PI) : 0;
    if (flare <= 0.01) return;

    const accent = isMon ? '#fca5a5' : (isCrit ? '#fef08a' : '#bae6fd');

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // Crisp face flash
    ctx.globalAlpha = flare * (isCrit ? 0.62 : 0.42);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.98, 0, Math.PI * 2);
    ctx.fill();

    // Anamorphic horizontal + vertical lens flare blades
    const hLen = r * (isCrit ? 3.8 : 2.6) * flare;
    const hThick = Math.max(2, r * 0.14 * flare);
    ctx.globalAlpha = flare * 0.9;
    const hGrad = ctx.createLinearGradient(-hLen, 0, hLen, 0);
    hGrad.addColorStop(0, 'rgba(255,255,255,0)');
    hGrad.addColorStop(0.35, accent);
    hGrad.addColorStop(0.5, '#ffffff');
    hGrad.addColorStop(0.65, accent);
    hGrad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hGrad;
    ctx.beginPath();
    ctx.ellipse(0, 0, hLen, hThick, 0, 0, Math.PI * 2);
    ctx.fill();

    if (isCrit) {
      const vLen = r * 2.2 * flare;
      const vThick = Math.max(1.5, r * 0.1 * flare);
      ctx.beginPath();
      ctx.ellipse(0, 0, vThick, vLen, 0, 0, Math.PI * 2);
      ctx.fill();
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

      // Post-cut-in LoL-style Rank-Up Aura behind token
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
        ctx.beginPath();
        ctx.arc(0, 0, r + 6, 0, Math.PI * 2);
        ctx.strokeStyle = isTargeted ? '#e05252' : '#d4a039';
        ctx.lineWidth = 3.5;
        ctx.stroke();
      }

      // Token drop shadow
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.48)';
      ctx.shadowBlur = tok.id === dragTokenId ? 18 : 8;
      ctx.shadowOffsetY = tok.id === dragTokenId ? 6 : 3;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fillStyle = ringColor;
      ctx.fill();
      ctx.restore();

      // Clipped interior avatar or initials
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, r - 3, 0, Math.PI * 2);
      ctx.clip();

      const tImg = tok.imageUrl ? loadImage(tok.imageUrl) : null;
      if (tImg && tImg.complete && !tImg._broken && tImg.naturalWidth > 0) {
        // Cover-fit image inside circle
        const aspect = tImg.naturalWidth / tImg.naturalHeight;
        const inner = (r - 3) * 2;
        let dw = inner;
        let dh = inner;
        if (aspect > 1) dw = inner * aspect;
        else dh = inner / aspect;
        ctx.drawImage(tImg, -dw / 2, -dh / 2, dw, dh);
      } else {
        ctx.fillStyle = isLight ? '#2c333f' : '#1b2029';
        ctx.fillRect(-r, -r, r * 2, r * 2);
        ctx.fillStyle = '#f8f5ec';
        ctx.font = `800 ${Math.max(12, Math.round(r * 0.78))}px -apple-system, BlinkMacSystemFont, "Noto Sans KR", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(getInitials(tok.name), 0, 1);
      }
      ctx.restore();

      // Outer crisp ring
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.strokeStyle = isMine ? '#f6d57a' : ringColor;
      ctx.lineWidth = isMine ? 3.5 : 3;
      ctx.stroke();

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

  function onPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
    canvasEl.setPointerCapture?.(e.pointerId);
    const p = pointerLocal(e);
    activePointers.set(e.pointerId, p);

    if (activePointers.size === 2) {
      // Cancel any single-finger drag and begin pinch zoom
      dragTokenId = null;
      dragLocalPos = null;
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
      callbacks.onTokenSelect?.(hit);
      if (canMoveToken(hit)) {
        dragTokenId = hit.id;
        dragLocalPos = { x: Number(hit.x) || 0, y: Number(hit.y) || 0 };
        dragOffset = { x: dragLocalPos.x - wPt.x, y: dragLocalPos.y - wPt.y };
        lastEmitAt = 0;
        canvasEl.style.cursor = 'grabbing';
        scheduleRender();
        return;
      } else {
        // Not allowed to move — notify cleanly, allow panning instead
        callbacks.onPermissionDenied?.(hit);
      }
    } else {
      callbacks.onTokenSelect?.(null);
    }

    panAnchor = { camX, camY, ptrX: p.x, ptrY: p.y };
    canvasEl.style.cursor = 'grabbing';
  }

  function onPointerMove(e) {
    const p = pointerLocal(e);
    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, p);
    }

    if (activePointers.size === 2 && pinchState) {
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
        callbacks.onTokenMove?.(dragTokenId, Math.round(nx), Math.round(ny), false);
      }
      return;
    }

    if (panAnchor) {
      camX = panAnchor.camX - (p.x - panAnchor.ptrX) / zoom;
      camY = panAnchor.camY - (p.y - panAnchor.ptrY) / zoom;
      scheduleRender();
    } else if (e.pointerType === 'mouse') {
      const wPt = screenToWorld(p.x, p.y);
      const hit = hitTestToken(wPt.x, wPt.y);
      canvasEl.style.cursor = hit ? (canMoveToken(hit) ? 'grab' : 'pointer') : 'default';
    }
  }

  function onPointerUp(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) pinchState = null;

    if (dragTokenId && dragLocalPos) {
      const bounds = getMapBounds();
      const finalX = clamp(Math.round(snapCoord(dragLocalPos.x)), 20, bounds.w - 20);
      const finalY = clamp(Math.round(snapCoord(dragLocalPos.y)), 20, bounds.h - 20);
      const tid = dragTokenId;
      dragTokenId = null;
      dragLocalPos = null;
      canvasEl.style.cursor = 'default';
      callbacks.onTokenMove?.(tid, finalX, finalY, true);
      scheduleRender();
    }

    if (activePointers.size === 0) {
      panAnchor = null;
      canvasEl.style.cursor = 'default';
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
        duration: Number(opts.duration) || (isCrit ? 2400 : 1850),
        kind: opts.kind || 'critical',
        isMonster: Boolean(opts.isMonster),
        particles: createBurstParticles(isCrit ? 34 : 20, isCrit),
      });
      scheduleRender();
    },
    destroy() {
      destroyed = true;
      canvasEl.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      canvasEl.removeEventListener('wheel', onWheel);
      ro?.disconnect();
    },
  };
}
