// Pure, DOM-free universal dice parser and Dungeon World / D&D auto-classifier.

const MAX_TERMS = 10;
const MAX_DICE_PER_TERM = 50;
const MAX_SIDES = 1000;

/**
 * Parse chat command strings:
 *   /r 2d6+2 [label]
 *   /roll 1d20+5 [label]
 *   /gmroll 2d6+1 [label]
 *   /gr 1d8 [label]
 * Returns null if input is normal chat text.
 */
export function parseCommand(rawInput) {
  if (typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  const m = trimmed.match(/^\/(r|roll|gmroll|gr)\s+(\S+)(?:\s+([\s\S]+))?$/i);
  if (!m) return null;
  const cmd = m[1].toLowerCase();
  const isSecret = cmd === 'gmroll' || cmd === 'gr';
  return {
    command: cmd,
    isSecret,
    expression: m[2],
    label: (m[3] || '').trim(),
  };
}

function defaultRng(sides) {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    const buf = new Uint32Array(1);
    const limit = Math.floor(0x100000000 / sides) * sides;
    let val;
    do {
      globalThis.crypto.getRandomValues(buf);
      val = buf[0];
    } while (val >= limit);
    return (val % sides) + 1;
  }
  return Math.floor(Math.random() * sides) + 1;
}

/**
 * Roll a multi-term dice expression supporting:
 *   - NdX, dX (e.g., 2d6+2, 1d20+5, d8)
 *   - Keep Highest / Lowest: 2d20kh1, 2d20kl1, 4d6kh3
 *   - Signed integer modifiers: +2, -1
 *
 * opts:
 *   - ruleset: 'dungeon_world' | 'dnd5e' | 'free'
 *   - dwCheck: boolean (force Dungeon World 10+/7-9/6- classification)
 *   - rng: optional (sides) => 1..sides for deterministic testing
 */
export function rollExpression(expr, opts = {}) {
  const cleaned = String(expr || '').replace(/\s+/g, '');
  if (!cleaned) {
    throw new Error('주사위 식을 입력해 주세요. (예: 2d6+2)');
  }

  // Normalize leading sign
  const normalized = cleaned.startsWith('+') || cleaned.startsWith('-') ? cleaned : `+${cleaned}`;
  const termRegex = /([+-])((?:\d*)d\d+(?:k[hl]\d+)?|\d+)/gi;

  const matches = [];
  let consumed = '';
  let match;
  while ((match = termRegex.exec(normalized)) !== null) {
    matches.push({ sign: match[1] === '-' ? -1 : 1, token: match[2] });
    consumed += match[0];
  }

  if (consumed.length !== normalized.length || matches.length === 0) {
    throw new Error(`올바르지 않은 주사위 식입니다: "${expr}"`);
  }
  if (matches.length > MAX_TERMS) {
    throw new Error(`항목은 최대 ${MAX_TERMS}개까지만 입력할 수 있습니다.`);
  }

  const rng = typeof opts.rng === 'function' ? opts.rng : defaultRng;
  const terms = [];
  let total = 0;

  for (const { sign, token } of matches) {
    const diceMatch = token.match(/^(\d*)d(\d+)(?:k([hl])(\d+))?$/i);
    if (diceMatch) {
      const count = diceMatch[1] === '' ? 1 : Number(diceMatch[1]);
      const sides = Number(diceMatch[2]);
      const keepMode = diceMatch[3] ? diceMatch[3].toLowerCase() : null;
      const keepCountRaw = diceMatch[4] ? Number(diceMatch[4]) : null;

      if (!Number.isInteger(count) || count < 1 || count > MAX_DICE_PER_TERM) {
        throw new Error(`주사위 개수는 1~${MAX_DICE_PER_TERM} 사이여야 합니다.`);
      }
      if (!Number.isInteger(sides) || sides < 2 || sides > MAX_SIDES) {
        throw new Error(`주사위 면 수는 2~${MAX_SIDES} 사이여야 합니다.`);
      }

      const keepCount = keepMode ? Math.max(1, Math.min(count, keepCountRaw || 1)) : count;
      const rawRolls = [];
      for (let i = 0; i < count; i += 1) {
        rawRolls.push({ idx: i, value: rng(sides), kept: true });
      }

      if (keepMode && keepCount < count) {
        const sorted = rawRolls.slice().sort((a, b) =>
          keepMode === 'h' ? b.value - a.value : a.value - b.value
        );
        const keptSet = new Set(sorted.slice(0, keepCount).map((r) => r.idx));
        for (const r of rawRolls) {
          r.kept = keptSet.has(r.idx);
        }
      }

      const rolls = rawRolls.map(({ value, kept }) => ({ value, kept }));
      const sum = rolls.reduce((acc, r) => acc + (r.kept ? r.value : 0), 0);
      const subtotal = sign * sum;
      total += subtotal;

      terms.push({
        sign,
        raw: token,
        kind: 'dice',
        count,
        sides,
        keepMode,
        keepCount,
        rolls,
        subtotal,
      });
    } else {
      const modVal = Number(token);
      if (!Number.isFinite(modVal) || modVal > 10000) {
        throw new Error(`수정치 범위가 너무 큽니다: "${token}"`);
      }
      const subtotal = sign * modVal;
      total += subtotal;
      terms.push({
        sign,
        raw: token,
        kind: 'mod',
        value: modVal,
        subtotal,
      });
    }
  }

  // Dungeon World 2d6 auto-classification
  const firstDiceTerm = terms.find((t) => t.kind === 'dice');
  const isClassic2d6 =
    Boolean(firstDiceTerm) &&
    firstDiceTerm.sign === 1 &&
    firstDiceTerm.count === 2 &&
    firstDiceTerm.sides === 6 &&
    !firstDiceTerm.keepMode;

  let dwOutcome = null;
  if (opts.dwCheck || (opts.ruleset === 'dungeon_world' && isClassic2d6)) {
    if (total >= 10) {
      dwOutcome = { tier: 'success', label: '완전 성공 (10+)', xpHint: false };
    } else if (total >= 7) {
      dwOutcome = { tier: 'partial', label: '부분 성공 (7-9)', xpHint: false };
    } else {
      dwOutcome = { tier: 'miss', label: '실패 (6-)', xpHint: true };
    }
  }

  // D&D 20-sided natural roll tag (1d20, 2d20kh1, 2d20kl1)
  let d20Tag = null;
  if (firstDiceTerm && firstDiceTerm.sides === 20 && firstDiceTerm.keepCount === 1) {
    const keptDie = firstDiceTerm.rolls.find((r) => r.kept);
    if (keptDie) {
      if (keptDie.value === 20) d20Tag = 'nat20';
      else if (keptDie.value === 1) d20Tag = 'nat1';
    }
  }

  return {
    expression: cleaned,
    total,
    terms,
    dwOutcome,
    d20Tag,
  };
}

/**
 * Format a roll result into a readable breakdown string.
 */
export function formatRollBreakdown(result) {
  if (!result || !Array.isArray(result.terms)) return '';
  const parts = result.terms.map((t, idx) => {
    const prefix = idx === 0 ? (t.sign < 0 ? '-' : '') : (t.sign < 0 ? ' - ' : ' + ');
    if (t.kind === 'dice') {
      const diceStr = t.rolls
        .map((r) => (r.kept ? String(r.value) : `~${r.value}~`))
        .join(', ');
      return `${prefix}[${diceStr}]`;
    }
    return `${prefix}${t.value}`;
  });
  return `${parts.join('')} = ${result.total}`;
}
