// Data-driven rulebook loader for TRPG VTT (default: Dungeon World)
// Always uses relative paths so GitHub Pages subpaths (/test.io/) work cleanly.

const BASE_PATHS = {
  dungeon_world: './data/dungeon_world',
};

const customOverrides = {
  basicMoves: null,
  classes: null,
  monsters: null,
  items: null,
};

function indexById(list) {
  const map = {};
  if (Array.isArray(list)) {
    for (const item of list) {
      if (item && item.id) map[item.id] = item;
    }
  }
  return map;
}

export async function loadRuleset(rulesetId = 'dungeon_world') {
  const base = BASE_PATHS[rulesetId] || BASE_PATHS.dungeon_world;
  const fetchJson = async (file) => {
    const res = await fetch(`${base}/${file}`);
    if (!res.ok) throw new Error(`룰북 데이터를 불러오지 못했습니다: ${file} (${res.status})`);
    return res.json();
  };

  const [basicMovesRaw, classesRaw, monstersRaw, itemsRaw] = await Promise.all([
    fetchJson('basic_moves.json'),
    fetchJson('classes.json'),
    fetchJson('monsters.json'),
    fetchJson('items.json'),
  ]);

  const basicMoves = customOverrides.basicMoves || basicMovesRaw;
  const classes = customOverrides.classes || classesRaw;
  const monsters = customOverrides.monsters || monstersRaw;
  const items = customOverrides.items || itemsRaw;

  return {
    rulesetId,
    basicMoves,
    classes,
    monsters,
    items,
    itemsById: indexById(items),
    classesById: indexById(classes),
    monstersById: indexById(monsters),
    basicMovesById: indexById(basicMoves),
  };
}

export function applyCustomJsonOverride(kind, jsonData) {
  if (!Array.isArray(jsonData)) {
    throw new Error('JSON 최상위 구조는 배열([...])이어야 합니다.');
  }
  if (!['basicMoves', 'classes', 'monsters', 'items'].includes(kind)) {
    throw new Error(`알 수 없는 데이터 종류: ${kind}`);
  }
  customOverrides[kind] = jsonData;
}

export function rebuildRulesetIndexes(rulesData) {
  const basicMoves = customOverrides.basicMoves || rulesData.basicMoves;
  const classes = customOverrides.classes || rulesData.classes;
  const monsters = customOverrides.monsters || rulesData.monsters;
  const items = customOverrides.items || rulesData.items;
  return {
    ...rulesData,
    basicMoves,
    classes,
    monsters,
    items,
    itemsById: indexById(items),
    classesById: indexById(classes),
    monstersById: indexById(monsters),
    basicMovesById: indexById(basicMoves),
  };
}

/**
 * Official Dungeon World ability score -> modifier table.
 */
export function dwStatModifier(score) {
  const n = Number(score);
  if (!Number.isFinite(n)) return 0;
  if (n <= 3) return -3;
  if (n <= 5) return -2;
  if (n <= 8) return -1;
  if (n <= 12) return 0;
  if (n <= 15) return 1;
  if (n <= 17) return 2;
  return 3;
}

/**
 * Format signed modifier like "+2", "0", "-1".
 */
export function formatSigned(n) {
  const num = Number(n) || 0;
  return num >= 0 ? `+${num}` : `${num}`;
}

/**
 * Extract piercing integer from tag array (e.g. ["근접", "관통 2"] -> 2).
 */
export function parsePiercingFromTags(tags) {
  if (!Array.isArray(tags)) return 0;
  let maxPierce = 0;
  for (const raw of tags) {
    const str = String(raw || '');
    const m = str.match(/(?:관통|piercing|pierce)\s*(\d+)/i);
    if (m) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val > maxPierce) maxPierce = val;
    }
  }
  return maxPierce;
}

export const STAT_KEYS = ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'];

export const STAT_LABELS = {
  STR: '근력 (STR)',
  DEX: '민첩 (DEX)',
  CON: '체력 (CON)',
  INT: '지능 (INT)',
  WIS: '지혜 (WIS)',
  CHA: '매력 (CHA)',
};
