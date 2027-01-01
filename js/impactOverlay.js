// Frameless Cinematic Impact Mode Overlay (no modal box, no background blur)
// - Combat vs Non-Combat visual/audio profiles
// - Dice roll directly over live tabletop from the right to center
// - Sharp Tekken/manga-style Critical Cut-in: slices IN -> brief hold -> slices OUT horizontally
// - Invokes onComplete({ tokenId, isCrit, isCombat, isMonster }) to trigger post-cut-in token rank-up aura

import { playDiceRollStart, playDieStop, playOutcomeSound } from './soundFx.js';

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

const queue = [];
let activeRun = null;

function clearActiveRun() {
  if (!activeRun) return;
  for (const t of activeRun.timers) clearTimeout(t);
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

  const isCrit = isCriticalRoll(msg, parsed);
  const isCombat = isCombatRoll(msg, actorInfo);
  const isMonster = actorInfo.kind === 'monster';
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

  const overlay = document.createElement('div');
  overlay.className = [
    'impact-overlay',
    `tier-${outcomeTier}`,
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

    <div class="impact-floating-stage">
      <div class="impact-header">
        <span class="impact-actor-badge">${isMonster ? 'MONSTER' : (isCombat ? 'COMBAT' : (msg.senderRole === 'gm' ? 'GM' : 'CHECK'))}</span>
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
            <div class="crit-kicker">${isMonster ? 'MONSTER CRITICAL' : (isCombat ? 'CRITICAL STRIKE' : 'CRITICAL SUCCESS')}</div>
            <div class="crit-headline">${esc(isCombat ? '대성공!!' : '완벽한 성공!')}</div>
            <div class="crit-sub">${esc(actorName)} · ${esc(title)} · ${esc(p.total ?? '')}</div>
          </div>
        </div>
      </div>
    ` : ''}
  `;

  document.body.appendChild(overlay);
  const timers = [];
  let finished = false;
  let tokenFired = false;
  activeRun = { el: overlay, timers };

  const fireTokenCallback = () => {
    if (tokenFired) return;
    tokenFired = true;
    callbacks.onComplete?.({ tokenId, isCrit, isCombat, isMonster, outcomeTier });
  };

  const finish = () => {
    if (finished) return;
    finished = true;
    clearActiveRun();
    fireTokenCallback();
    if (queue.length > 0) playNext();
  };

  overlay.addEventListener('click', finish);

  // Start rolling sound
  playDiceRollStart(isCombat);
  requestAnimationFrame(() => overlay.classList.add('entered'));

  // Sequentially stop each die with sharp impact
  const firstStopMs = isCombat ? 420 : 480;
  const stepMs = isCombat ? 340 : 410;
  diceList.forEach((d, idx) => {
    timers.push(setTimeout(() => {
      const slot = overlay.querySelector(`[data-die-idx="${idx}"]`);
      if (!slot) return;
      const valEl = slot.querySelector('.impact-die-val');
      if (valEl) valEl.textContent = String(d.value);
      slot.classList.add('landed');
      if (isCombat) {
        overlay.classList.remove('micro-shake');
        void overlay.offsetWidth;
        overlay.classList.add('micro-shake');
      }
      playDieStop(idx, isCombat);
    }, firstStopMs + idx * stepMs));
  });

  // Reveal final sum + outcome directly over map
  const revealMs = firstStopMs + diceList.length * stepMs + 200;
  timers.push(setTimeout(() => {
    overlay.classList.add('revealed');
    playOutcomeSound(outcomeTier, isCombat, isMonster);
  }, revealMs));

  if (isCrit) {
    // Tekken-style sharp cut-in: SLASH IN -> HOLD -> SLASH OUT horizontally
    const cutInStart = revealMs + 220;
    timers.push(setTimeout(() => {
      overlay.classList.add('crit-in');
    }, cutInStart));

    timers.push(setTimeout(() => {
      overlay.classList.add('crit-out');
      // Fire token wing aura right as the cut-in sweeps away!
      fireTokenCallback();
    }, cutInStart + 1080));

    timers.push(setTimeout(() => {
      overlay.classList.add('leaving');
      timers.push(setTimeout(finish, 220));
    }, cutInStart + 1420));
  } else {
    timers.push(setTimeout(() => {
      overlay.classList.add('leaving');
      fireTokenCallback();
      timers.push(setTimeout(finish, 240));
    }, revealMs + (isCombat ? 1100 : 1200)));
  }
}
