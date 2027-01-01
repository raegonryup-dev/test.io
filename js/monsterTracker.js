// GM Monster Tracker & Armor/Piercing Combat Calculator
import { parsePiercingFromTags } from './rulesLoader.js';

function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

export function calculateArmorDamage(monster, rawDamage, piercing = 0, ignoreArmor = false) {
  const raw = Math.max(0, Math.round(Number(rawDamage) || 0));
  const armor = Math.max(0, Math.round(Number(monster?.armor) || 0));
  const pierce = Math.max(0, Math.round(Number(piercing) || 0));
  const effectiveArmor = ignoreArmor ? 0 : Math.max(0, armor - pierce);
  const finalDamage = Math.max(0, raw - effectiveArmor);
  const prevHp = Math.max(0, Math.round(Number(monster?.hp) || 0));
  const maxHp = Math.max(1, Math.round(Number(monster?.maxHp) || 1));
  const nextHp = Math.max(0, Math.min(maxHp, prevHp - finalDamage));
  return { rawDamage: raw, armor, piercing: pierce, ignoreArmor: Boolean(ignoreArmor), effectiveArmor, finalDamage, prevHp, nextHp, maxHp };
}

/**
 * Render monster tracker cards into containerEl.
 * ctx: {
 *   monsters, rulesData, isGm, targetMonsterId,
 *   onSelectTarget(monsterId),
 *   onSpawnCodexMonster(codexMonster),
 *   onOpenCustomMonsterModal(),
 *   onApplyDamage(monster, calcResult),
 *   onHealMonster(monster, amount),
 *   onRollMonsterDamage(monster, piercing),
 *   onPostMonsterMove(monster, moveText),
 *   onDeleteMonster(monster)
 * }
 */
let lastCodexId = '';

export function renderMonsterTracker(containerEl, ctx) {
  if (!containerEl) return;
  const { monsters = [], rulesData, isGm, targetMonsterId } = ctx;
  const codex = rulesData?.monsters || [];
  if (lastCodexId && !codex.some((m) => m.id === lastCodexId)) lastCodexId = '';

  const gmControlsHtml = isGm ? `
    <div class="tracker-controls">
      <select id="mt-codex-select" class="input-sm" aria-label="도감 몬스터 선택">
        ${codex.map((m) => `<option value="${esc(m.id)}" ${m.id === lastCodexId ? 'selected' : ''}>${esc(m.name)} (HP ${m.hp} / 장갑 ${m.armor})</option>`).join('')}
      </select>
      <button type="button" class="btn btn-sm btn-primary touch-btn" id="mt-spawn-btn">등장</button>
      <button type="button" class="btn btn-sm touch-btn" id="mt-custom-btn">직접 추가</button>
    </div>
  ` : `<div class="muted-note">몬스터를 클릭해 타겟으로 지정하면 내 시트에서 피해 굴림이 자동 연동됩니다.</div>`;

  const cardsHtml = monsters.length === 0
    ? `<div class="empty-state"><p>현재 장면에 등장한 몬스터가 없습니다.</p></div>`
    : monsters.map((m) => {
      const pct = Math.max(0, Math.min(100, ((Number(m.hp) || 0) / (Number(m.maxHp) || 1)) * 100));
      const hpColor = pct > 50 ? 'var(--success)' : pct > 20 ? 'var(--warning)' : 'var(--danger)';
      const isTarget = m.id === targetMonsterId;
      const monPierce = parsePiercingFromTags(m.tags);
      const tags = Array.isArray(m.tags) ? m.tags : [];
      const moves = Array.isArray(m.moves) ? m.moves : [];
      return `
        <div class="monster-card ${isTarget ? 'targeted' : ''}" data-mon-id="${esc(m.id)}">
          <div class="monster-head">
            <div>
              <div class="monster-name">
                ${esc(m.name)}
                ${isTarget ? '<span class="badge badge-danger">타겟</span>' : ''}
              </div>
              <div class="monster-meta">장갑 <strong>${Number(m.armor) || 0}</strong> · 피해 <strong>${esc(m.damageDie || '1d6')}</strong>${monPierce > 0 ? ` · 관통 ${monPierce}` : ''}</div>
            </div>
            <div class="monster-head-btns">
              <button type="button" class="btn btn-sm" data-mt-target="${esc(m.id)}">${isTarget ? '해제' : '타겟'}</button>
              ${isGm ? `<button type="button" class="icon-btn" data-mt-del="${esc(m.id)}" title="몬스터 제거">✕</button>` : ''}
            </div>
          </div>

          <div class="hp-meter">
            <div class="hp-meter-track"><div class="hp-meter-fill" style="width:${pct}%; background:${hpColor};"></div></div>
            <span class="hp-meter-text">${Number(m.hp) || 0} / ${Number(m.maxHp) || 1}</span>
          </div>

          ${tags.length ? `<div class="tag-row">${tags.map((t) => `<span class="tiny-tag ${/관통|pierc/i.test(t) ? 'warn' : ''}">${esc(t)}</span>`).join('')}</div>` : ''}
          ${m.instinct ? `<div class="monster-instinct">본능: ${esc(m.instinct)}</div>` : ''}

          <div class="dmg-apply-row">
            <input type="number" class="input-sm" data-dmg-val="${esc(m.id)}" min="0" max="999" placeholder="피해량" aria-label="피해량" />
            <input type="number" class="input-sm" data-dmg-pierce="${esc(m.id)}" min="0" max="20" value="0" title="관통 수치" aria-label="관통" placeholder="관통" />
            <label class="chk-inline" title="장갑 무시">
              <input type="checkbox" data-dmg-ignore="${esc(m.id)}" /> 무시
            </label>
            <button type="button" class="btn btn-sm btn-danger" data-dmg-apply="${esc(m.id)}">적용</button>
          </div>

          ${isGm ? `
            <div class="gm-monster-actions">
              <button type="button" class="btn btn-sm" data-mt-roll="${esc(m.id)}">피해 굴림</button>
              <button type="button" class="btn btn-sm" data-mt-heal="${esc(m.id)}">HP +3</button>
            </div>
            ${moves.length ? `
              <details class="monster-moves-wrap">
                <summary>몬스터 액션 (${moves.length})</summary>
                <div class="monster-moves-list">
                  ${moves.map((mv, idx) => `<button type="button" class="monster-move-btn" data-mt-move="${esc(m.id)}" data-mv-idx="${idx}">${esc(mv)}</button>`).join('')}
                </div>
              </details>
            ` : ''}
          ` : ''}
        </div>
      `;
    }).join('');

  containerEl.innerHTML = `
    <div class="tracker-root">
      ${gmControlsHtml}
      <div class="monster-list">${cardsHtml}</div>
    </div>
  `;

  containerEl.querySelector('#mt-spawn-btn')?.addEventListener('click', () => {
    const id = containerEl.querySelector('#mt-codex-select')?.value;
    const found = codex.find((m) => m.id === id);
    if (found) ctx.onSpawnCodexMonster?.(found);
  });
  containerEl.querySelector('#mt-custom-btn')?.addEventListener('click', () => ctx.onOpenCustomMonsterModal?.());

  containerEl.querySelectorAll('[data-mt-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.mtTarget;
      ctx.onSelectTarget?.(id === targetMonsterId ? null : id);
    });
  });

  containerEl.querySelectorAll('[data-dmg-apply]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.dmgApply;
      const mon = monsters.find((m) => m.id === id);
      if (!mon) return;
      const rawVal = Number(containerEl.querySelector(`[data-dmg-val="${id}"]`)?.value);
      if (!Number.isFinite(rawVal) || rawVal <= 0) return;
      const pierce = Number(containerEl.querySelector(`[data-dmg-pierce="${id}"]`)?.value) || 0;
      const ignore = Boolean(containerEl.querySelector(`[data-dmg-ignore="${id}"]`)?.checked);
      const calc = calculateArmorDamage(mon, rawVal, pierce, ignore);
      ctx.onApplyDamage?.(mon, calc);
    });
  });

  if (isGm) {
    containerEl.querySelectorAll('[data-mt-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mon = monsters.find((m) => m.id === btn.dataset.mtDel);
        if (mon && confirm(`"${mon.name}"을(를) 장면에서 제거할까요?`)) {
          ctx.onDeleteMonster?.(mon);
        }
      });
    });

    containerEl.querySelectorAll('[data-mt-roll]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mon = monsters.find((m) => m.id === btn.dataset.mtRoll);
        if (mon) ctx.onRollMonsterDamage?.(mon, parsePiercingFromTags(mon.tags));
      });
    });

    containerEl.querySelectorAll('[data-mt-heal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mon = monsters.find((m) => m.id === btn.dataset.mtHeal);
        if (mon) ctx.onHealMonster?.(mon, 3);
      });
    });

    containerEl.querySelectorAll('[data-mt-move]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mon = monsters.find((m) => m.id === btn.dataset.mtMove);
        if (!mon) return;
        const mvText = mon.moves?.[Number(btn.dataset.mvIdx)];
        if (mvText) ctx.onPostMonsterMove?.(mon, mvText);
      });
    });
  }
}
