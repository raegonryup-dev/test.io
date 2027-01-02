// Frameless Cinematic Impact Mode Overlay (no modal box, no background blur)
// - Stat-specific visual/audio/timing profiles (STR/DEX/CON/INT/WIS/CHA/MONSTER/DEFAULT)
// - Dice roll directly over live tabletop from the right to center
// - Sharp manga-style Critical Cut-in tailored to each stat
// - Invokes onComplete({ tokenId, isCrit, isCombat, isMonster, outcomeTier, themeKey })

import { playDiceRollStart, playDieStop, playOutcomeSound } from './soundFx.js?v=vtt21';
import { resolveRollTheme } from './rollThemes.js?v=vtt21';
import { playCinematicDice3D } from './cinematicDice3D.js?v=vtt21';

function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

export function parseBreakdownDice(breakdown = '') {
  const str = String(breakdown || '');
  const m = str.match(/\[([^\]]+)\]/);
  if (!m) return { dice: [], modText: '' };
  const dice = m[1]
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((token) => {
      const dropped = token.startsWith('~') && token.endsWith('~');
      const num = Number(dropped ? token.slice(1, -1) : token);
      return { value: Number.isFinite(num) ? num : token, kept: !dropped };
    });
  const afterBracket = str.slice(m.index + m[0].length);
  const eqIdx = afterBracket.indexOf('=');
  const modText = (eqIdx >= 0 ? afterBracket.slice(0, eqIdx) : afterBracket).trim();
  return { dice, modText };
}

export function isCombatRoll(msg, actorInfo = {}) {
  if (actorInfo.kind === 'monster') return true;
  if (msg?.type === 'damage') return true;
  const p = msg?.payload || {};
  const text = `${p.moveName || ''} ${p.label || ''} ${msg?.text || ''}`;
  return /접근전|사격|피해|공격|암습|방어|hack|volley|damage|attack|backstab|defend/i.test(text);
}

export function isCriticalRoll(msg, parsedDice) {
  const p = msg?.payload || {};
  if (p.d20Tag === 'nat20') return true;
  if (p.dwOutcome?.tier === 'success') {
    const keptVals = (parsedDice?.dice || []).filter((d) => d.kept).map((d) => Number(d.value));
    const rawSum = keptVals.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
    if (rawSum >= 12 || Number(p.total) >= 12) return true;
  }
  const expr = String(p.expression || '');
  const dm = expr.match(/^(\d*)d(\d+)/i);
  if (dm && parsedDice?.dice?.length) {
    const count = dm[1] ? Number(dm[1]) : 1;
    const sides = Number(dm[2]);
    if (sides >= 6 && count >= 1 && parsedDice.dice.length === count) {
      if (parsedDice.dice.every((d) => Number(d.value) === sides)) return true;
    }
  }
  return false;
}

export function isImportantRoll(msg, parsed = null) {
  const p = msg?.payload || {};
  const tier = p.dwOutcome?.tier;
  if (tier === 'success' || tier === 'miss') return true; // 10+ or 6-
  if (p.d20Tag === 'nat20' || p.d20Tag === 'nat1') return true;
  const parsedDice = parsed || parseBreakdownDice(p.breakdown || msg?.text || '');
  if (isCriticalRoll(msg, parsedDice)) return true;
  return false;
}

function buildThemeFxHtml(style) {
  if (style === 'shockwave') {
    return '<div class="fx-shock-ring r1"></div><div class="fx-shock-ring r2"></div>';
  }
  if (style === 'wind') {
    return '<div class="fx-wind-streak w1"></div><div class="fx-wind-streak w2"></div><div class="fx-wind-streak w3"></div>';
  }
  if (style === 'shield') {
    return '<div class="fx-shield-hex"></div>';
  }
  if (style === 'rune') {
    return `
      <svg class="fx-arcane-svg" viewBox="0 0 200 200" aria-hidden="true">
        <circle cx="100" cy="100" r="88" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="10 6" />
        <circle cx="100" cy="100" r="68" fill="none" stroke="currentColor" stroke-width="1.6" />
        <polygon points="100,18 171,141 29,141" fill="none" stroke="currentColor" stroke-width="2" />
        <polygon points="100,182 29,59 171,59" fill="none" stroke="currentColor" stroke-width="2" />
      </svg>
    `;
  }
  if (style === 'ripple') {
    return '<div class="fx-insight-ring i1"></div><div class="fx-insight-ring i2"></div><div class="fx-insight-ring i3"></div><div class="fx-astral-star"></div>';
  }
  if (style === 'sparkle') {
    const stars = [
      ['-190px', '-80px', '0s'],
      ['175px', '-95px', '0.08s'],
      ['-230px', '40px', '0.16s'],
      ['220px', '35px', '0.12s'],
      ['-90px', '-140px', '0.20s'],
      ['105px', '115px', '0.05s'],
    ].map(([sx, sy, sd]) => `<span class="fx-cha-star" style="--sx:${sx}; --sy:${sy}; --sd:${sd};">✦</span>`).join('');
    return `<div class="fx-spotlight"></div>${stars}`;
  }
  return '';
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

const queue = [];
let activeRun = null;

function clearActiveRun() {
  if (!activeRun) return;
  if (typeof activeRun.cancel === 'function') {
    const fn = activeRun.cancel;
    activeRun = null;
    fn();
    return;
  }
  for (const t of (activeRun.timers || [])) clearTimeout(t);
  activeRun.el?.remove();
  activeRun = null;
}

export function enqueueImpactRoll(msg, actorInfo = {}, callbacks = {}) {
  if (!msg || (msg.type !== 'roll' && msg.type !== 'move')) return;
  queue.push({ msg, actorInfo, callbacks });
  if (!activeRun) {
    playNext();
  }
}

function playNext() {
  if (queue.length === 0) return;
  const { msg, actorInfo, callbacks } = queue.shift();
  const p = msg.payload || {};
  const parsed = parseBreakdownDice(p.breakdown || msg.text || '');
  const diceList = parsed.dice.length > 0
    ? parsed.dice.slice(0, 4)
    : [{ value: p.total ?? '?', kept: true }];

  const theme = resolveRollTheme(msg, actorInfo);
  const isCrit = isCriticalRoll(msg, parsed);
  const isCombat = isCombatRoll(msg, actorInfo) || theme.isSharpCombat;
  const isMonster = actorInfo.kind === 'monster' || theme.key === 'MONSTER';
  const outcomeTier = isCrit
    ? 'critical'
    : p.d20Tag === 'nat1'
      ? 'miss'
      : (p.dwOutcome?.tier || 'neutral');

  const outcomeLabel = isCrit
    ? (isCombat ? 'CRITICAL HIT!' : '대성공! CRITICAL!')
    : p.dwOutcome?.label
      || (p.d20Tag === 'nat20' ? 'CRITICAL! (Nat 20)' : p.d20Tag === 'nat1' ? 'FUMBLE! (Nat 1)' : (isCombat ? 'IMPACT' : 'RESULT'));

  const title = p.moveName
    ? `${p.moveName}${p.statKey ? ` (${p.statKey})` : ''}`
    : (p.label || p.expression || '주사위 판정');

  const actorName = actorInfo.name || msg.senderName || '모험가';
  const actorImage = actorInfo.imageUrl || '';
  const tokenId = actorInfo.tokenId || null;
  const initials = String(actorName).trim().slice(0, 2).toUpperCase() || '?';

  const badgeText = theme.key !== 'DEFAULT'
    ? theme.badge
    : (isMonster ? 'MONSTER' : (isCombat ? 'COMBAT' : (msg.senderRole === 'gm' ? 'GM' : 'CHECK')));

  let tokenFired = false;
  const fireTokenCallback = () => {
    if (tokenFired) return;
    tokenFired = true;
    callbacks.onComplete?.({ tokenId, isCrit, isCombat, isMonster, outcomeTier, themeKey: theme.key });
  };

  // Strong Impact Mode: WebGL 3D realistic dice movie cutscene (falls back to 2D if WebGL unavailable)
  if (callbacks.mode === 'strong') {
    const dm = String(p.expression || '').match(/(\d*)d(\d+)/i);
    const sides = dm ? Number(dm[2]) : 6;
    const handle = playCinematicDice3D({
      msg,
      actorInfo,
      parsed,
      diceList,
      sides,
      theme,
      isCrit,
      isCombat,
      isMonster,
      outcomeTier,
      outcomeLabel,
      title,
      badgeText,
      onFireToken: fireTokenCallback,
      onDone: () => {
        activeRun = null;
        if (queue.length > 0) playNext();
      },
    });
    if (handle) {
      activeRun = handle;
      return;
    }
  }

  const overlay = document.createElement('div');
  overlay.className = [
    'impact-overlay',
    `tier-${outcomeTier}`,
    theme.cssClass,
    isCombat ? 'is-combat' : 'is-noncombat',
    isMonster ? 'is-monster' : '',
  ].filter(Boolean).join(' ');
  overlay.setAttribute('role', 'status');
  overlay.setAttribute('aria-live', 'polite');

  const diceHtml = diceList.map((d, idx) => `
    <div class="impact-die-slot" data-die-idx="${idx}">
      <div class="impact-die-cube ${d.kept ? '' : 'dropped'}">
        <span class="impact-die-val">?</span>
      </div>
      <div class="impact-die-ring"></div>
      <div class="impact-die-spark"></div>
    </div>
  `).join('');

  overlay.innerHTML = `
    <div class="impact-hit-flash"></div>
    <div class="impact-slash-line s1"></div>
    <div class="impact-slash-line s2"></div>
    <div class="impact-theme-fx">${buildThemeFxHtml(theme.effectStyle)}</div>

    <div class="impact-floating-stage">
      <div class="impact-header">
        <span class="impact-actor-badge">${esc(badgeText)}</span>
        <span class="impact-actor-name">${esc(actorName)}</span>
        <span class="impact-move-title">${esc(title)}</span>
      </div>

      <div class="impact-dice-row">
        ${diceHtml}
        ${parsed.modText ? `<div class="impact-mod-chip">${esc(parsed.modText)}</div>` : ''}
      </div>

      <div class="impact-result-box">
        <div class="impact-total-num">${esc(p.total ?? '')}</div>
        <div class="impact-outcome-banner">${esc(outcomeLabel)}</div>
      </div>
    </div>

    ${isCrit ? `
      <div class="crit-cutin" id="critCutinLayer">
        <div class="crit-speedlines"></div>
        ${buildCritEmblemHtml(theme.effectStyle)}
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
            <div class="crit-kicker">${esc(theme.critKicker)}</div>
            <div class="crit-headline">${esc(theme.critHeadline)}</div>
            <div class="crit-sub">${esc(actorName)} · ${esc(title)} · ${esc(p.total ?? '')}</div>
          </div>
        </div>
      </div>
    ` : ''}
  `;

  document.body.appendChild(overlay);
  const timers = [];
  let revealed = false;
  let finished = false;

  const finish = () => {
    if (finished) return;
    finished = true;
    window.removeEventListener('keydown', onKeyDown, true);
    clearActiveRun();
    fireTokenCallback();
    if (queue.length > 0) playNext();
  };

  const revealNow = (isManualSkip = false) => {
    if (revealed || finished) return;
    revealed = true;
    // Ensure all dice slots show final rolled values immediately
    diceList.forEach((d, idx) => {
      const slot = overlay.querySelector(`[data-die-idx="${idx}"]`);
      if (!slot) return;
      const valEl = slot.querySelector('.impact-die-val');
      if (valEl) valEl.textContent = String(d.value);
      slot.classList.add('landed');
    });
    overlay.classList.add('revealed');
    playOutcomeSound(outcomeTier, isCombat, isMonster, theme.key);

    if (isManualSkip) {
      timers.push(setTimeout(() => {
        overlay.classList.add('leaving');
        fireTokenCallback();
        timers.push(setTimeout(finish, 220));
      }, 1100));
    } else if (isCrit) {
      timers.push(setTimeout(() => overlay.classList.add('crit-in'), 220));
      timers.push(setTimeout(() => {
        overlay.classList.add('crit-out');
        fireTokenCallback();
      }, 1300));
      timers.push(setTimeout(() => {
        overlay.classList.add('leaving');
        timers.push(setTimeout(finish, 220));
      }, 1640));
    } else {
      timers.push(setTimeout(() => {
        overlay.classList.add('leaving');
        fireTokenCallback();
        timers.push(setTimeout(finish, 240));
      }, isCombat ? 1100 : 1200));
    }
  };

  const handleSkipAction = () => {
    if (finished) return;
    if (!revealed) {
      for (const t of timers) clearTimeout(t);
      timers.length = 0;
      revealNow(true);
      return;
    }
    finish();
  };

  const onKeyDown = (e) => {
    if (e.code === 'Space' || e.key === ' ' || e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      handleSkipAction();
    }
  };

  activeRun = {
    el: overlay,
    timers,
    cancel: () => {
      finished = true;
      for (const t of timers) clearTimeout(t);
      window.removeEventListener('keydown', onKeyDown, true);
      overlay.remove();
    },
  };

  overlay.addEventListener('click', handleSkipAction);
  window.addEventListener('keydown', onKeyDown, true);

  // Start rolling sound tailored to stat
  playDiceRollStart(isCombat, theme.key);
  requestAnimationFrame(() => overlay.classList.add('entered'));

  // Sequentially stop each die with stat-specific cadence & audio
  const firstStopMs = theme.timing.firstStopMs;
  const stepMs = theme.timing.stepMs;
  const shouldShake = isCombat || theme.key === 'STR' || theme.key === 'CON' || isMonster;
  diceList.forEach((d, idx) => {
    timers.push(setTimeout(() => {
      if (revealed || finished) return;
      const slot = overlay.querySelector(`[data-die-idx="${idx}"]`);
      if (!slot) return;
      const valEl = slot.querySelector('.impact-die-val');
      if (valEl) valEl.textContent = String(d.value);
      slot.classList.add('landed');
      if (shouldShake) {
        overlay.classList.remove('micro-shake');
        void overlay.offsetWidth;
        overlay.classList.add('micro-shake');
      }
      playDieStop(idx, isCombat, theme.key);
    }, firstStopMs + idx * stepMs));
  });

  // Reveal final sum + outcome directly over map
  const revealMs = firstStopMs + diceList.length * stepMs + 200;
  timers.push(setTimeout(() => revealNow(false), revealMs));
}
