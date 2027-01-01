// Cinematic Impact Mode Overlay:
// - Rolls dice in from the right into screen center
// - Reveals Die 1 then Die 2 sequentially with stop impact flash & "빠밤!" audio
// - Displays final total + outcome badge
// - Triggers full-screen manga speedline character/monster cut-in on Critical Success

import { playDiceRollStart, playDieStop, playOutcomeSound } from './soundFx.js';

function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

/**
 * Parse the first dice bracket from formatRollBreakdown output:
 *   "[5, 6] + 2 = 13" -> { dice: [{ value: 5, kept: true }, { value: 6, kept: true }], modText: "+ 2" }
 *   "[20, ~4~] = 20"  -> { dice: [{ value: 20, kept: true }, { value: 4, kept: false }], modText: "" }
 */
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

/**
 * Determine whether a roll/move message qualifies as a Critical Success (대성공):
 * - D&D natural 20 (d20Tag === 'nat20')
 * - Dungeon World 2d6 with total >= 12 OR double-6 (boxcars)
 * - Monster / damage roll hitting max die face (e.g., 1d10 -> 10, 1d8 -> 8)
 */
export function isCriticalRoll(msg, parsedDice) {
  const p = msg?.payload || {};
  if (p.d20Tag === 'nat20') return true;
  if (p.dwOutcome?.tier === 'success') {
    const keptVals = (parsedDice?.dice || []).filter((d) => d.kept).map((d) => Number(d.value));
    const rawSum = keptVals.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
    if (rawSum >= 12 || Number(p.total) >= 12) return true;
  }
  // Single die damage/monster roll hitting exact max face (e.g. 1d8=8, 1d10=10)
  const expr = String(p.expression || '');
  const dm = expr.match(/^(\d*)d(\d+)/i);
  if (dm && parsedDice?.dice?.length) {
    const count = dm[1] ? Number(dm[1]) : 1;
    const sides = Number(dm[2]);
    if (sides >= 6 && count >= 1 && parsedDice.dice.length === count) {
      const allMax = parsedDice.dice.every((d) => Number(d.value) === sides);
      if (allMax) return true;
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

export function enqueueImpactRoll(msg, actorInfo = {}) {
  if (!msg || (msg.type !== 'roll' && msg.type !== 'move')) return;
  queue.push({ msg, actorInfo });
  if (!activeRun) {
    playNext();
  }
}

function playNext() {
  if (queue.length === 0) return;
  const { msg, actorInfo } = queue.shift();
  const p = msg.payload || {};
  const parsed = parseBreakdownDice(p.breakdown || msg.text || '');
  const diceList = parsed.dice.length > 0
    ? parsed.dice.slice(0, 4)
    : [{ value: p.total ?? '?', kept: true }];

  const isCrit = isCriticalRoll(msg, parsed);
  const outcomeTier = isCrit
    ? 'critical'
    : p.d20Tag === 'nat1'
      ? 'miss'
      : (p.dwOutcome?.tier || 'neutral');

  const outcomeLabel = isCrit
    ? '대성공! CRITICAL!'
    : p.dwOutcome?.label
      || (p.d20Tag === 'nat20' ? '대성공 (Nat 20)!' : p.d20Tag === 'nat1' ? '대실패 (Nat 1)!' : '판정 결과');

  const title = p.moveName
    ? `${p.moveName}${p.statKey ? ` (${p.statKey})` : ''}`
    : (p.label || p.expression || '주사위 판정');

  const actorName = actorInfo.name || msg.senderName || '모험가';
  const actorImage = actorInfo.imageUrl || '';
  const actorKind = actorInfo.kind || (msg.senderRole === 'gm' ? 'monster' : 'pc');
  const initials = String(actorName).trim().slice(0, 2).toUpperCase() || '?';

  const overlay = document.createElement('div');
  overlay.className = `impact-overlay tier-${outcomeTier} ${actorKind === 'monster' ? 'is-monster' : ''}`;
  overlay.setAttribute('role', 'status');
  overlay.setAttribute('aria-live', 'polite');

  const diceHtml = diceList.map((d, idx) => `
    <div class="impact-die-slot" data-die-idx="${idx}">
      <div class="impact-die-cube ${d.kept ? '' : 'dropped'}">
        <span class="impact-die-val">?</span>
      </div>
      <div class="impact-die-ring"></div>
      <span class="impact-die-tag">${idx + 1}번 주사위</span>
    </div>
  `).join('');

  overlay.innerHTML = `
    <div class="impact-backdrop"></div>
    <div class="impact-stage">
      <div class="impact-header">
        <span class="impact-actor-badge">${actorKind === 'monster' ? 'MONSTER' : (msg.senderRole === 'gm' ? 'GM' : 'PLAYER')}</span>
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
      <div class="impact-skip-hint">클릭하면 닫기</div>
    </div>

    ${isCrit ? `
      <div class="crit-cutin" id="critCutinLayer">
        <div class="crit-speedlines"></div>
        <div class="crit-slash-band">
          <div class="crit-portrait-wrap">
            ${actorImage
              ? `<img src="${esc(actorImage)}" alt="${esc(actorName)}" referrerpolicy="no-referrer" />`
              : `<div class="crit-portrait-fallback">${esc(initials)}</div>`}
          </div>
          <div class="crit-text-wrap">
            <div class="crit-kicker">${actorKind === 'monster' ? 'MONSTER CRITICAL' : 'CRITICAL SUCCESS'}</div>
            <div class="crit-headline">${esc(actorName)}</div>
            <div class="crit-sub">${esc(title)} · 합계 ${esc(p.total ?? '')}</div>
          </div>
        </div>
      </div>
    ` : ''}
  `;

  document.body.appendChild(overlay);
  const timers = [];
  activeRun = { el: overlay, timers };

  const finish = () => {
    clearActiveRun();
    if (queue.length > 0) playNext();
  };

  overlay.addEventListener('click', finish);

  // Start rolling sound
  playDiceRollStart();

  // Trigger entrance animation on next frame
  requestAnimationFrame(() => overlay.classList.add('entered'));

  // Sequentially stop each die with "빠밤!" impact
  const firstStopMs = 520;
  const stepMs = 460;
  diceList.forEach((d, idx) => {
    const t = setTimeout(() => {
      const slot = overlay.querySelector(`[data-die-idx="${idx}"]`);
      if (!slot) return;
      const valEl = slot.querySelector('.impact-die-val');
      if (valEl) valEl.textContent = String(d.value);
      slot.classList.add('landed');
      playDieStop(idx);
    }, firstStopMs + idx * stepMs);
    timers.push(t);
  });

  // Reveal final sum + outcome banner
  const revealMs = firstStopMs + diceList.length * stepMs + 240;
  timers.push(setTimeout(() => {
    overlay.classList.add('revealed');
    playOutcomeSound(outcomeTier);
  }, revealMs));

  // If Critical Success, trigger full-screen manga cut-in sweep!
  if (isCrit) {
    timers.push(setTimeout(() => {
      overlay.classList.add('crit-active');
    }, revealMs + 280));
  }

  // Auto-dismiss
  const totalMs = revealMs + (isCrit ? 2250 : 1450);
  timers.push(setTimeout(() => {
    overlay.classList.add('leaving');
    timers.push(setTimeout(finish, 260));
  }, totalMs));
}
