// Interactive Dungeon World Character Sheet manager
import { dwStatModifier, formatSigned, parsePiercingFromTags, STAT_KEYS, STAT_LABELS } from './rulesLoader.js';
import { compressImageFile } from './vttCanvas.js?v=vtt11';

function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

export function createDefaultCharacter(ownerUid, nickname, rulesData) {
  const defaultClass = rulesData?.classes?.[0] || {
    id: 'fighter',
    name: '전사 (Fighter)',
    base_hp: 10,
    damage_die: '1d10',
    base_load: 12,
    starting_moves: [],
    starting_gear: [],
  };
  const stats = { STR: 16, DEX: 12, CON: 15, INT: 9, WIS: 11, CHA: 8 };
  const strMod = dwStatModifier(stats.STR);
  const maxHp = (Number(defaultClass.base_hp) || 8) + stats.CON;
  const inventory = (defaultClass.starting_gear || [])
    .map((id) => rulesData?.itemsById?.[id])
    .filter(Boolean)
    .map((item) => ({
      id: item.id,
      name: item.name,
      weight: Number(item.weight) || 0,
      tags: Array.isArray(item.tags) ? [...item.tags] : [],
      armor_bonus: Number(item.armor_bonus) || 0,
      damage_bonus: Number(item.damage_bonus) || 0,
      equipped: (Number(item.armor_bonus) || 0) > 0 || (Number(item.damage_bonus) || 0) > 0 || item.id === 'longsword' || item.id === 'dagger' || item.id === 'staff',
    }));

  const armor = inventory.reduce((sum, it) => sum + (it.equipped ? (Number(it.armor_bonus) || 0) : 0), 0);

  return {
    id: `char_${ownerUid}`,
    ownerUid,
    name: nickname || '새 모험가',
    classId: defaultClass.id,
    className: defaultClass.name,
    level: 1,
    xp: 0,
    alignment: '중립',
    race: '인간',
    imageUrl: '',
    hp: maxHp,
    maxHp,
    armor,
    armorManualOverride: null,
    damageDie: defaultClass.damage_die || '1d6',
    baseLoad: Number(defaultClass.base_load) || 10,
    maxLoad: (Number(defaultClass.base_load) || 10) + strMod,
    stats,
    moves: Array.isArray(defaultClass.starting_moves) ? structuredClone(defaultClass.starting_moves) : [],
    inventory,
    bonds: '',
    notes: '',
  };
}

function calcEquippedArmor(char) {
  if (char.armorManualOverride !== null && char.armorManualOverride !== undefined && char.armorManualOverride !== '') {
    return Math.max(0, Number(char.armorManualOverride) || 0);
  }
  return (char.inventory || []).reduce(
    (sum, it) => sum + (it.equipped ? (Number(it.armor_bonus) || 0) : 0),
    0
  );
}

function calcCurrentLoad(char) {
  return (char.inventory || []).reduce((sum, it) => sum + (Number(it.weight) || 0), 0);
}

function getBestWeaponPiercing(char) {
  let maxP = 0;
  for (const it of (char.inventory || [])) {
    if (it.equipped) {
      const p = parsePiercingFromTags(it.tags);
      if (p > maxP) maxP = p;
    }
  }
  return maxP;
}

function getBestWeaponDamageBonus(char) {
  let bonus = 0;
  for (const it of (char.inventory || [])) {
    if (it.equipped) bonus += Number(it.damage_bonus) || 0;
  }
  return bonus;
}

let activeMovePickerId = null;
let classGuideOpen = false;

/**
 * Render the interactive character sheet into containerEl.
 * ctx: {
 *   characters, currentUid, isGm, selectedCharId, rulesData, targetMonster,
 *   onSelectChar(charId), onCreateChar(), onSaveChar(char, syncTokenHp),
 *   onPlaceToken(char), onStatRoll(char, statKey, mod),
 *   onMoveRoll(char, move, statKey, mod),
 *   onDamageRoll(char, expr, piercing, targetMonster)
 * }
 */
export function renderCharacterSheet(containerEl, ctx) {
  if (!containerEl) return;
  const { characters = [], currentUid, isGm, rulesData, targetMonster } = ctx;
  const editableChars = isGm ? characters : characters.filter((c) => c.ownerUid === currentUid);

  let char = characters.find((c) => c.id === ctx.selectedCharId)
    || editableChars[0]
    || characters[0]
    || null;

  if (!char) {
    containerEl.innerHTML = `
      <div class="empty-state">
        <p>아직 등록된 캐릭터 시트가 없습니다.</p>
        <button class="btn btn-primary touch-btn" id="cs-create-first">+ 내 캐릭터 만들기</button>
      </div>
    `;
    containerEl.querySelector('#cs-create-first')?.addEventListener('click', () => ctx.onCreateChar?.());
    return;
  }

  const canEdit = isGm || char.ownerUid === currentUid;
  const computedArmor = calcEquippedArmor(char);
  const currentLoad = calcCurrentLoad(char);
  const strMod = dwStatModifier(char.stats?.STR ?? 10);
  const maxLoad = (Number(char.baseLoad) || 10) + strMod;
  const levelUpReady = (Number(char.xp) || 0) >= (Number(char.level) || 1) + 7;
  const basicMoves = rulesData?.basicMoves || [];
  const playbook = rulesData?.classesById?.[char.classId];
  const advMoves = playbook?.advanced_moves || [];
  const dmgBonus = getBestWeaponDamageBonus(char);
  const dmgExpr = dmgBonus > 0 ? `${char.damageDie || '1d6'}+${dmgBonus}` : (char.damageDie || '1d6');
  const weaponPierce = getBestWeaponPiercing(char);

  const selectorHtml = characters.length > 0 ? `
    <div class="sheet-toolbar">
      <select id="cs-char-select" class="input-sm" aria-label="캐릭터 선택">
        ${characters.map((c) => `<option value="${esc(c.id)}" ${c.id === char.id ? 'selected' : ''}>${esc(c.name)} (${esc(c.className || c.classId || '')})${c.ownerUid === currentUid ? ' · 나' : ''}</option>`).join('')}
      </select>
      ${editableChars.length === 0 || isGm ? `<button type="button" class="btn btn-sm" id="cs-new-btn">+ 새 시트</button>` : ''}
    </div>
  ` : '';

  const avatarHtml = char.imageUrl
    ? `<img src="${esc(char.imageUrl)}" alt="${esc(char.name)}" referrerpolicy="no-referrer" />`
    : `<span>${esc((char.name || '?').slice(0, 2).toUpperCase())}</span>`;

  const renderMoveCard = (mv, isBasic) => {
    const stat = mv.stat || 'STR';
    const isChoice = stat === 'CHOICE';
    const mod = isChoice ? null : dwStatModifier(char.stats?.[stat] ?? 10);
    const showPicker = activeMovePickerId === mv.id;
    const dragPayload = JSON.stringify({
      kind: 'move',
      charId: char.id,
      moveId: mv.id,
      isBasic,
      moveName: mv.name,
      statKey: isChoice ? 'STR' : stat,
      mod: mod ?? 0,
      label: `${char.name} · ${mv.name}`,
      expression: `2d6${formatSigned(mod ?? 0)}`,
    });
    return `
      <div class="move-item">
        <div class="move-item-head">
          <button type="button" class="move-roll-btn touch-btn" draggable="${canEdit ? 'true' : 'false'}" data-drag-roll='${esc(dragPayload)}' data-mv-id="${esc(mv.id)}" data-mv-basic="${isBasic ? '1' : '0'}" ${!canEdit ? 'disabled' : ''}>
            <span class="move-name">${esc(mv.name)}</span>
            <span class="move-stat-pill">${isChoice ? '능력치 선택' : `${esc(stat)} ${formatSigned(mod)}`}</span>
          </button>
        </div>
        <div class="move-trigger">${esc(mv.trigger || mv.description || '')}</div>
        ${showPicker ? `
          <div class="stat-choice-row">
            ${STAT_KEYS.map((sk) => {
              const skMod = dwStatModifier(char.stats?.[sk] ?? 10);
              const choiceDrag = JSON.stringify({
                kind: 'move',
                charId: char.id,
                moveId: mv.id,
                isBasic,
                moveName: mv.name,
                statKey: sk,
                mod: skMod,
                label: `${char.name} · ${mv.name} (${sk})`,
                expression: `2d6${formatSigned(skMod)}`,
              });
              return `
              <button type="button" class="btn btn-sm stat-choice-btn" draggable="${canEdit ? 'true' : 'false'}" data-drag-roll='${esc(choiceDrag)}' data-choice-mv="${esc(mv.id)}" data-choice-basic="${isBasic ? '1' : '0'}" data-choice-stat="${sk}" title="${esc(sk)} 판정 (드래그 → 매크로/보정)">
                ${sk} ${formatSigned(skMod)}
              </button>`;
            }).join('')}
          </div>
        ` : ''}
      </div>
    `;
  };

  containerEl.innerHTML = `
    <div class="sheet-root">
      ${selectorHtml}

      <div class="sheet-header">
        <div class="sheet-avatar">${avatarHtml}</div>
        <div class="sheet-identity">
          <input type="text" id="cs-name" class="sheet-name-input" value="${esc(char.name)}" placeholder="캐릭터 이름" ${!canEdit ? 'disabled' : ''} />
          <div class="sheet-sub-row">
            <select id="cs-class" class="input-sm" ${!canEdit ? 'disabled' : ''}>
              ${(rulesData?.classes || []).map((cl) => `<option value="${esc(cl.id)}" ${cl.id === char.classId ? 'selected' : ''}>${esc(cl.name)}</option>`).join('')}
            </select>
            ${canEdit ? `<button type="button" class="btn btn-sm" id="cs-apply-class" title="선택한 직업의 기본 HP·피해 주사위·액션·장비를 적용합니다">기본값 적용</button>` : ''}
          </div>
        </div>
      </div>

      ${canEdit ? `
        <div class="sheet-quick-actions">
          <button type="button" class="btn btn-sm btn-primary touch-btn" id="cs-place-token">맵에 토큰 배치</button>
          <label class="btn btn-sm touch-btn" style="cursor:pointer;">
            이미지
            <input type="file" id="cs-avatar-file" accept="image/*" hidden />
          </label>
          <button type="button" class="btn btn-sm" id="cs-avatar-url-btn">URL</button>
        </div>
      ` : `<div class="muted-note">다른 플레이어의 시트 (읽기 전용)</div>`}

      <div class="sheet-meta-grid">
        <label class="field-sm">레벨
          <input type="number" id="cs-level" min="1" max="20" value="${Number(char.level) || 1}" ${!canEdit ? 'disabled' : ''} />
        </label>
        <label class="field-sm">XP ${levelUpReady ? '<span class="badge badge-success">레벨업!</span>' : ''}
          <div class="inline-stepper">
            <input type="number" id="cs-xp" min="0" max="99" value="${Number(char.xp) || 0}" ${!canEdit ? 'disabled' : ''} />
            ${canEdit ? `<button type="button" class="btn btn-sm" id="cs-xp-plus">+1</button>` : ''}
          </div>
        </label>
        <label class="field-sm">가치관
          <input type="text" id="cs-alignment" value="${esc(char.alignment || '')}" maxlength="20" ${!canEdit ? 'disabled' : ''} />
        </label>
        <label class="field-sm">종족
          <input type="text" id="cs-race" value="${esc(char.race || '')}" maxlength="20" ${!canEdit ? 'disabled' : ''} />
        </label>
      </div>

      <div class="combat-strip">
        <div class="combat-box hp-box">
          <span class="combat-label">HP</span>
          <div class="inline-stepper">
            ${canEdit ? `<button type="button" class="btn btn-sm" id="cs-hp-minus">-</button>` : ''}
            <input type="number" id="cs-hp" min="0" max="999" value="${Number(char.hp) ?? 0}" ${!canEdit ? 'disabled' : ''} />
            <span>/</span>
            <input type="number" id="cs-max-hp" min="1" max="999" value="${Number(char.maxHp) || 1}" ${!canEdit ? 'disabled' : ''} />
            ${canEdit ? `<button type="button" class="btn btn-sm" id="cs-hp-plus">+</button>` : ''}
          </div>
        </div>
        <div class="combat-box">
          <span class="combat-label">장갑</span>
          <input type="number" id="cs-armor" min="0" max="20" value="${computedArmor}" title="비워두면 장착 장비 합계로 자동 계산" ${!canEdit ? 'disabled' : ''} />
        </div>
        <div class="combat-box">
          <span class="combat-label">하중</span>
          <strong class="${currentLoad > maxLoad ? 'text-danger' : ''}">${currentLoad} / ${maxLoad}</strong>
        </div>
        <div class="combat-box">
          <span class="combat-label">소지금</span>
          <input type="number" id="cs-gold" min="0" max="999999" value="${Number(char.gold) || 0}" ${!canEdit ? 'disabled' : ''} />
        </div>
      </div>

      <div style="display:flex; gap:6px; margin-bottom:8px;">
        <button type="button" class="btn btn-sm btn-primary touch-btn" id="cs-open-bag" style="flex:1;">🎒 가방 열기 (${(char.inventory || []).length})</button>
      </div>

      <div class="damage-roll-strip">
        <div>
          <span class="combat-label">피해 주사위</span>
          <input type="text" id="cs-damage-die" class="input-sm" value="${esc(char.damageDie || '1d6')}" ${!canEdit ? 'disabled' : ''} style="width:74px;" />
          ${dmgBonus > 0 ? `<span class="tiny-tag">장비 +${dmgBonus}</span>` : ''}
          ${weaponPierce > 0 ? `<span class="tiny-tag warn">관통 ${weaponPierce}</span>` : ''}
        </div>
        <button type="button" class="btn btn-sm btn-danger touch-btn" id="cs-roll-damage" draggable="${canEdit ? 'true' : 'false'}" data-drag-roll='${esc(JSON.stringify({ kind: 'damage', charId: char.id, label: `${char.name} 피해`, expression: dmgExpr, piercing: weaponPierce }))}' ${!canEdit ? 'disabled' : ''}>
          피해 굴림${targetMonster ? ` → ${esc(targetMonster.name)}` : ''}
        </button>
      </div>

      <div class="sheet-section">
        <div class="sheet-section-title">6대 능력치 (클릭 판정 · 드래그 → 매크로/보정)</div>
        <div class="stats-grid">
          ${STAT_KEYS.map((sk) => {
            const val = Number(char.stats?.[sk] ?? 10);
            const mod = dwStatModifier(val);
            const statDrag = JSON.stringify({ kind: 'stat', charId: char.id, statKey: sk, mod, label: `${char.name} · ${sk}`, expression: `2d6${formatSigned(mod)}` });
            return `
              <div class="stat-cell">
                <div class="stat-key">${esc(sk)}</div>
                <input type="number" class="stat-score-input" data-stat-input="${sk}" min="1" max="24" value="${val}" ${!canEdit ? 'disabled' : ''} />
                <button type="button" class="stat-roll-btn touch-btn" draggable="${canEdit ? 'true' : 'false'}" data-drag-roll='${esc(statDrag)}' data-stat-roll="${sk}" title="${esc(STAT_LABELS[sk])} 판정 (드래그하여 매크로 저장 또는 중앙 -2~+2 보정)" ${!canEdit ? 'disabled' : ''}>
                  ${formatSigned(mod)}
                </button>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="sheet-section">
        <div class="sheet-section-title">기본 액션 (Basic Moves)</div>
        <div class="moves-list">
          ${basicMoves.map((mv) => renderMoveCard(mv, true)).join('')}
        </div>
      </div>

      <div class="sheet-section">
        <div class="sheet-section-title">
          <span>직업 / 보유 액션</span>
          ${canEdit && advMoves.length > 0 ? `
            <select id="cs-add-adv-move" class="input-sm" style="max-width:160px;">
              <option value="">+ 고급 액션 추가</option>
              ${advMoves.map((am) => `<option value="${esc(am.id)}">${esc(am.name)}</option>`).join('')}
            </select>
          ` : ''}
        </div>
        <div class="moves-list">
          ${(char.moves || []).length === 0 ? `<div class="muted-note">직업 기본값 적용으로 액션을 불러올 수 있습니다.</div>` : ''}
          ${(char.moves || []).map((mv) => renderMoveCard(mv, false)).join('')}
        </div>
      </div>

      <div class="sheet-section">
        <div class="sheet-section-title">
          <span>장비 / 인벤토리</span>
          ${canEdit ? `
            <select id="cs-add-item" class="input-sm" style="max-width:160px;">
              <option value="">+ 아이템 추가</option>
              ${(rulesData?.items || []).map((it) => `<option value="${esc(it.id)}">${esc(it.name)}</option>`).join('')}
            </select>
          ` : ''}
        </div>
        <div class="inv-list">
          ${(char.inventory || []).map((it, idx) => `
            <div class="inv-row">
              <label class="inv-check">
                <input type="checkbox" data-inv-eq="${idx}" ${it.equipped ? 'checked' : ''} ${!canEdit ? 'disabled' : ''} />
                <span>${esc(it.name)}</span>
              </label>
              <span class="inv-meta">
                ${it.weight ? `${it.weight}무게` : ''}
                ${it.armor_bonus ? ` 장갑+${it.armor_bonus}` : ''}
                ${it.damage_bonus ? ` 피해+${it.damage_bonus}` : ''}
                ${Array.isArray(it.tags) && it.tags.length ? ` · ${esc(it.tags.join(', '))}` : ''}
              </span>
              ${canEdit ? `<button type="button" class="icon-btn" data-inv-del="${idx}" title="삭제">✕</button>` : ''}
            </div>
          `).join('')}
        </div>
      </div>

      <div class="sheet-section">
        <label class="field-sm">인연 (Bonds)
          <textarea id="cs-bonds" rows="2" placeholder="다른 모험가와의 관계..." ${!canEdit ? 'disabled' : ''}>${esc(char.bonds || '')}</textarea>
        </label>
        <label class="field-sm" style="margin-top:8px;">메모 (Notes)
          <textarea id="cs-notes" rows="3" placeholder="중요 단서, 소지금, 상태 메모..." ${!canEdit ? 'disabled' : ''}>${esc(char.notes || '')}</textarea>
        </label>
      </div>
    </div>
  `;

  // Persist helper (debounced for typing)
  let saveTimer = null;
  const saveChar = (patch, immediate = false, syncTokenHp = false) => {
    const updated = { ...char, ...patch };
    char = updated;
    if (saveTimer) clearTimeout(saveTimer);
    if (immediate) {
      ctx.onSaveChar?.(updated, syncTokenHp);
    } else {
      saveTimer = setTimeout(() => ctx.onSaveChar?.(updated, syncTokenHp), 320);
    }
  };

  containerEl.querySelector('#cs-char-select')?.addEventListener('change', (e) => {
    activeMovePickerId = null;
    ctx.onSelectChar?.(e.target.value);
  });
  containerEl.querySelector('#cs-new-btn')?.addEventListener('click', () => ctx.onCreateChar?.());

  if (!canEdit) return;

  containerEl.querySelector('#cs-name')?.addEventListener('input', (e) => saveChar({ name: e.target.value }, false, true));
  containerEl.querySelector('#cs-alignment')?.addEventListener('input', (e) => saveChar({ alignment: e.target.value }));
  containerEl.querySelector('#cs-race')?.addEventListener('input', (e) => saveChar({ race: e.target.value }));
  containerEl.querySelector('#cs-bonds')?.addEventListener('input', (e) => saveChar({ bonds: e.target.value }));
  containerEl.querySelector('#cs-notes')?.addEventListener('input', (e) => saveChar({ notes: e.target.value }));
  containerEl.querySelector('#cs-level')?.addEventListener('change', (e) => saveChar({ level: Math.max(1, Number(e.target.value) || 1) }, true));
  containerEl.querySelector('#cs-xp')?.addEventListener('change', (e) => saveChar({ xp: Math.max(0, Number(e.target.value) || 0) }, true));
  containerEl.querySelector('#cs-xp-plus')?.addEventListener('click', () => saveChar({ xp: (Number(char.xp) || 0) + 1 }, true));
  containerEl.querySelector('#cs-damage-die')?.addEventListener('change', (e) => saveChar({ damageDie: e.target.value.trim() || '1d6' }, true));

  containerEl.querySelector('#cs-class')?.addEventListener('change', (e) => {
    const cl = rulesData?.classesById?.[e.target.value];
    if (!cl) return;
    classGuideOpen = true;
    saveChar({ classId: cl.id, className: cl.name }, true);
  });

  containerEl.querySelector('#cs-class-guide')?.addEventListener('toggle', (e) => {
    classGuideOpen = Boolean(e.currentTarget.open);
  });

  containerEl.querySelectorAll('[data-guide-move]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mvId = btn.dataset.guideMove;
      const pool = btn.dataset.guidePool === 'adv' ? advMoves : startMoves;
      const mv = pool.find((m) => m.id === mvId);
      if (!mv) return;
      const curMoves = char.moves || [];
      const exists = curMoves.some((m) => m.id === mv.id);
      if (exists) {
        saveChar({ moves: curMoves.filter((m) => m.id !== mv.id) }, true);
      } else {
        if (curMoves.length >= 10) {
          alert('액션은 최대 10개까지 보유할 수 있습니다.');
          return;
        }
        saveChar({ moves: [...curMoves, structuredClone(mv)] }, true);
      }
    });
  });

  containerEl.querySelectorAll('[data-guide-gear]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = rulesData?.itemsById?.[btn.dataset.guideGear];
      if (!item) return;
      const curInv = char.inventory || [];
      if (curInv.length >= 12) {
        alert('장비는 최대 12개까지 소지할 수 있습니다.');
        return;
      }
      const nextInv = [
        ...curInv,
        {
          id: `${item.id}_${Date.now()}`,
          name: item.name,
          weight: Number(item.weight) || 0,
          tags: Array.isArray(item.tags) ? [...item.tags] : [],
          armor_bonus: Number(item.armor_bonus) || 0,
          damage_bonus: Number(item.damage_bonus) || 0,
          equipped: (Number(item.armor_bonus) || 0) > 0 || (Number(item.damage_bonus) || 0) > 0,
        },
      ];
      const nextArmor = char.armorManualOverride !== null && char.armorManualOverride !== undefined
        ? char.armor
        : nextInv.reduce((sum, it) => sum + (it.equipped ? (Number(it.armor_bonus) || 0) : 0), 0);
      saveChar({ inventory: nextInv, armor: nextArmor }, true);
    });
  });

  containerEl.querySelector('#cs-apply-class')?.addEventListener('click', () => {
    const clId = containerEl.querySelector('#cs-class').value;
    const cl = rulesData?.classesById?.[clId];
    if (!cl) return;
    if (!confirm(`"${cl.name}"의 기본 HP, 피해 주사위, 시작 액션 및 장비를 적용할까요?`)) return;
    const conScore = Number(char.stats?.CON ?? 10);
    const maxHp = (Number(cl.base_hp) || 8) + conScore;
    const inventory = (cl.starting_gear || [])
      .map((id) => rulesData?.itemsById?.[id])
      .filter(Boolean)
      .map((item) => ({
        id: item.id,
        name: item.name,
        weight: Number(item.weight) || 0,
        tags: Array.isArray(item.tags) ? [...item.tags] : [],
        armor_bonus: Number(item.armor_bonus) || 0,
        damage_bonus: Number(item.damage_bonus) || 0,
        equipped: (Number(item.armor_bonus) || 0) > 0 || (Number(item.damage_bonus) || 0) > 0 || item.id === 'longsword' || item.id === 'dagger' || item.id === 'staff',
      }));
    const armor = inventory.reduce((s, it) => s + (it.equipped ? (Number(it.armor_bonus) || 0) : 0), 0);
    saveChar({
      classId: cl.id,
      className: cl.name,
      hp: maxHp,
      maxHp,
      damageDie: cl.damage_die || '1d6',
      baseLoad: Number(cl.base_load) || 10,
      maxLoad: (Number(cl.base_load) || 10) + dwStatModifier(char.stats?.STR ?? 10),
      armor,
      armorManualOverride: null,
      moves: Array.isArray(cl.starting_moves) ? structuredClone(cl.starting_moves) : [],
      inventory,
    }, true, true);
  });

  // HP controls (also sync linked token)
  const setHp = (nextHp, nextMax = char.maxHp) => {
    const m = Math.max(1, Number(nextMax) || 1);
    const h = Math.max(0, Math.min(m, Number(nextHp) || 0));
    saveChar({ hp: h, maxHp: m }, true, true);
  };
  containerEl.querySelector('#cs-hp')?.addEventListener('change', (e) => setHp(e.target.value));
  containerEl.querySelector('#cs-max-hp')?.addEventListener('change', (e) => setHp(char.hp, e.target.value));
  containerEl.querySelector('#cs-hp-minus')?.addEventListener('click', () => setHp((Number(char.hp) || 0) - 1));
  containerEl.querySelector('#cs-hp-plus')?.addEventListener('click', () => setHp((Number(char.hp) || 0) + 1));

  containerEl.querySelector('#cs-armor')?.addEventListener('change', (e) => {
    const val = e.target.value.trim();
    if (val === '') saveChar({ armorManualOverride: null, armor: calcEquippedArmor({ ...char, armorManualOverride: null }) }, true);
    else {
      const n = Math.max(0, Number(val) || 0);
      saveChar({ armorManualOverride: n, armor: n }, true);
    }
  });

  containerEl.querySelector('#cs-gold')?.addEventListener('change', (e) => {
    const g = Math.max(0, Math.round(Number(e.target.value) || 0));
    saveChar({ gold: g }, true);
  });

  containerEl.querySelector('#cs-open-bag')?.addEventListener('click', () => {
    ctx.onOpenBag?.(char);
  });

  containerEl.querySelector('#cs-place-token')?.addEventListener('click', () => ctx.onPlaceToken?.(char));

  containerEl.querySelector('#cs-avatar-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageFile(file, 220, 0.8);
      saveChar({ imageUrl: dataUrl }, true, true);
    } catch (err) {
      alert(err.message);
    }
    e.target.value = '';
  });

  containerEl.querySelector('#cs-avatar-url-btn')?.addEventListener('click', () => {
    const nextUrl = prompt('캐릭터 이미지 URL을 입력하세요 (비우면 이니셜 표시):', char.imageUrl || '');
    if (nextUrl === null) return;
    saveChar({ imageUrl: nextUrl.trim() }, true, true);
  });

  // Damage roll button
  containerEl.querySelector('#cs-roll-damage')?.addEventListener('click', () => {
    ctx.onDamageRoll?.(char, dmgExpr, weaponPierce, targetMonster || null);
  });

  // 6 Stat inputs & roll buttons
  containerEl.querySelectorAll('[data-stat-input]').forEach((input) => {
    input.addEventListener('change', () => {
      const key = input.dataset.statInput;
      const val = Math.max(1, Math.min(24, Number(input.value) || 10));
      const nextStats = { ...char.stats, [key]: val };
      const patch = { stats: nextStats };
      if (key === 'STR') patch.maxLoad = (Number(char.baseLoad) || 10) + dwStatModifier(val);
      saveChar(patch, true);
    });
  });

  containerEl.querySelectorAll('[data-stat-roll]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.statRoll;
      const mod = dwStatModifier(char.stats?.[key] ?? 10);
      ctx.onStatRoll?.(char, key, mod);
    });
  });

  // Move roll buttons
  const findMove = (id, isBasic) => {
    if (isBasic) return basicMoves.find((m) => m.id === id);
    return (char.moves || []).find((m) => m.id === id);
  };

  containerEl.querySelectorAll('.move-roll-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mv = findMove(btn.dataset.mvId, btn.dataset.mvBasic === '1');
      if (!mv) return;
      if (mv.stat === 'CHOICE') {
        activeMovePickerId = activeMovePickerId === mv.id ? null : mv.id;
        renderCharacterSheet(containerEl, ctx);
        return;
      }
      activeMovePickerId = null;
      const statKey = mv.stat || 'STR';
      const mod = dwStatModifier(char.stats?.[statKey] ?? 10);
      ctx.onMoveRoll?.(char, mv, statKey, mod);
    });
  });

  containerEl.querySelectorAll('.stat-choice-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mv = findMove(btn.dataset.choiceMv, btn.dataset.choiceBasic === '1');
      if (!mv) return;
      const statKey = btn.dataset.choiceStat;
      const mod = dwStatModifier(char.stats?.[statKey] ?? 10);
      activeMovePickerId = null;
      renderCharacterSheet(containerEl, ctx);
      ctx.onMoveRoll?.(char, mv, statKey, mod);
    });
  });

  // Add advanced move
  containerEl.querySelector('#cs-add-adv-move')?.addEventListener('change', (e) => {
    const id = e.target.value;
    if (!id) return;
    const am = advMoves.find((m) => m.id === id);
    if (!am) return;
    const exists = (char.moves || []).some((m) => m.id === am.id);
    if (!exists) {
      if ((char.moves || []).length >= 10) {
        alert('액션은 최대 10개까지 보유할 수 있습니다.');
        e.target.value = '';
        return;
      }
      saveChar({ moves: [...(char.moves || []), structuredClone(am)] }, true);
    }
    e.target.value = '';
  });

  // Inventory add / equip / delete
  containerEl.querySelector('#cs-add-item')?.addEventListener('change', (e) => {
    const item = rulesData?.itemsById?.[e.target.value];
    if (!item) return;
    if ((char.inventory || []).length >= 12) {
      alert('장비는 최대 12개까지 소지할 수 있습니다.');
      e.target.value = '';
      return;
    }
    const nextInv = [
      ...(char.inventory || []),
      {
        id: `${item.id}_${Date.now()}`,
        name: item.name,
        weight: Number(item.weight) || 0,
        tags: Array.isArray(item.tags) ? [...item.tags] : [],
        armor_bonus: Number(item.armor_bonus) || 0,
        damage_bonus: Number(item.damage_bonus) || 0,
        equipped: false,
      },
    ];
    saveChar({ inventory: nextInv }, true);
    e.target.value = '';
  });

  containerEl.querySelectorAll('[data-inv-eq]').forEach((chk) => {
    chk.addEventListener('change', () => {
      const idx = Number(chk.dataset.invEq);
      const nextInv = (char.inventory || []).map((it, i) => (i === idx ? { ...it, equipped: chk.checked } : it));
      const nextArmor = char.armorManualOverride !== null && char.armorManualOverride !== undefined
        ? char.armor
        : nextInv.reduce((sum, it) => sum + (it.equipped ? (Number(it.armor_bonus) || 0) : 0), 0);
      saveChar({ inventory: nextInv, armor: nextArmor }, true);
    });
  });

  containerEl.querySelectorAll('[data-inv-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.invDel);
      const nextInv = (char.inventory || []).filter((_, i) => i !== idx);
      const nextArmor = char.armorManualOverride !== null && char.armorManualOverride !== undefined
        ? char.armor
        : nextInv.reduce((sum, it) => sum + (it.equipped ? (Number(it.armor_bonus) || 0) : 0), 0);
      saveChar({ inventory: nextInv, armor: nextArmor }, true);
    });
  });
}
