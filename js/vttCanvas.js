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

  function drawWing(side, unfold, span, primary, glow) {
    // Stylized geometric rank-up wing (3 stacked razor feathers)
    ctx.save();
    ctx.scale(side, 1);
    const angle = -0.35 + unfold * 0.55;
    ctx.rotate(angle);
    ctx.shadowColor = glow;
    ctx.shadowBlur = 16;

    const feathers = [
      { ox: 0.72, oy: -0.15, len: 1.55, w: 0.30, rot: -0.42 },
      { ox: 0.68, oy: 0.08, len: 1.32, w: 0.26, rot: -0.05 },
      { ox: 0.60, oy: 0.28, len: 1.02, w: 0.22, rot: 0.32 },
    ];
    for (const f of feathers) {
      ctx.save();
      ctx.translate(span * f.ox, span * f.oy);
      ctx.rotate(f.rot * unfold);
      const fl = span * f.len * unfold;
      const fw = span * f.w * (0.4 + 0.6 * unfold);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(fl * 0.7, -fw);
      ctx.lineTo(fl, -fw * 0.2);
      ctx.lineTo(fl * 0.45, fw * 0.65);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, 0, fl, 0);
      grad.addColorStop(0, primary);
      grad.addColorStop(1, '#fffdf5');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  function drawTokenRankUpEffect(r, fx, nowMs) {
    const t = clamp((nowMs - fx.startAt) / fx.duration, 0, 1);
    const isCrit = fx.kind === 'critical';
    const isMon = Boolean(fx.isMonster);

    const primary = isMon ? '#ef4444' : (isCrit ? '#f6cf6b' : '#38bdf8');
    const accent = isMon ? '#fca5a5' : (isCrit ? '#fff4cc' : '#bae6fd');
    const glow = isMon ? 'rgba(239, 68, 68, 0.9)' : (isCrit ? 'rgba(246, 207, 107, 0.95)' : 'rgba(56, 189, 248, 0.85)');

    // Phase envelope: unfold (0..0.34), lock-in flash/hold (0.34..0.62), smooth fade/retract (0.62..1.0)
    const unfold = t < 0.34
      ? easeOutCubic(t / 0.34)
      : (t < 0.62 ? 1.0 : Math.max(0, 1 - (t - 0.62) / 0.38));
    const alpha = t < 0.14
      ? t / 0.14
      : (t < 0.66 ? 1.0 : Math.max(0, 1 - (t - 0.66) / 0.34));
    const crestFlash = t >= 0.32 && t <= 0.56 ? Math.sin(((t - 0.32) / 0.24) * Math.PI) : 0;

    ctx.save();
    ctx.globalAlpha = alpha;

    // Expanding radiant light rays behind token
    const rayCount = isCrit ? 12 : 8;
    const rayRadius = r * (1.2 + easeOutCubic(Math.min(1, t * 1.4)) * (isCrit ? 1.9 : 1.35));
    ctx.save();
    ctx.rotate(t * (isCrit ? 1.5 : 0.8));
    ctx.strokeStyle = accent;
    for (let i = 0; i < rayCount; i += 1) {
      const a = (Math.PI * 2 * i) / rayCount;
      ctx.beginPath();
      ctx.lineWidth = (i % 2 === 0 ? 3.2 : 1.8) * (1 - t * 0.65);
      ctx.moveTo(Math.cos(a) * r * 0.85, Math.sin(a) * r * 0.85);
      ctx.lineTo(Math.cos(a) * rayRadius, Math.sin(a) * rayRadius);
      ctx.stroke();
    }
    ctx.restore();

    // Unfolding LoL-style wings (prominent on critical & combat)
    if (isCrit || fx.kind === 'combat') {
      drawWing(-1, unfold, r * (isCrit ? 1.05 : 0.82), primary, glow);
      drawWing(1, unfold, r * (isCrit ? 1.05 : 0.82), primary, glow);
    }

    // Rotating geometric hexagon emblem ring drawing around the token
    ctx.save();
    ctx.rotate(-t * 2.2);
    const hexR = r * (1.18 + 0.32 * unfold);
    ctx.beginPath();
    for (let i = 0; i < 6; i += 1) {
      const a = (Math.PI / 3) * i;
      const hx = Math.cos(a) * hexR;
      const hy = Math.sin(a) * hexR;
      if (i === 0) ctx.moveTo(hx, hy);
      else ctx.lineTo(hx, hy);
    }
    ctx.closePath();
    ctx.strokeStyle = primary;
    ctx.lineWidth = 2.6 + crestFlash * 2.5;
    ctx.shadowColor = glow;
    ctx.shadowBlur = 14 + crestFlash * 18;
    ctx.stroke();
    ctx.restore();

    // Shockwave ring burst on lock-in
    if (crestFlash > 0) {
      const waveT = clamp((t - 0.32) / 0.34, 0, 1);
      ctx.beginPath();
      ctx.arc(0, 0, r * (1.0 + waveT * 2.1), 0, Math.PI * 2);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = (1 - waveT) * 6;
      ctx.globalAlpha = alpha * (1 - waveT) * 0.9;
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
      tokenEffects.set(tokenId, {
        startAt: performance.now(),
        duration: Number(opts.duration) || (opts.kind === 'critical' ? 2100 : 1450),
        kind: opts.kind || 'critical',
        isMonster: Boolean(opts.isMonster),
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
