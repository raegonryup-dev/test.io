// Shared stat/roll theme registry for impact overlay, Web Audio sound FX,
// critical cut-ins, map token VFX, and battle convergence effects.

export const ROLL_THEMES = {
  STR: {
    key: 'STR',
    cssClass: 'theme-str',
    badge: 'STR · 힘',
    critKicker: 'MIGHT CRITICAL',
    critHeadline: '일격필살!!',
    effectStyle: 'shockwave',
    isSharpCombat: true,
    primary: '#fb923c',
    secondary: '#ef4444',
    glow: 'rgba(251, 146, 60, 0.85)',
    tintRgba: 'rgba(239, 68, 68, 0.30)',
    rim: '#fdba74',
    core: '#fff7ed',
    timing: { firstStopMs: 410, stepMs: 330 },
  },
  DEX: {
    key: 'DEX',
    cssClass: 'theme-dex',
    badge: 'DEX · 민첩',
    critKicker: 'SWIFT CRITICAL',
    critHeadline: '신속섬멸!!',
    effectStyle: 'wind',
    isSharpCombat: true,
    primary: '#34d399',
    secondary: '#06b6d4',
    glow: 'rgba(52, 211, 153, 0.85)',
    tintRgba: 'rgba(16, 185, 129, 0.28)',
    rim: '#6ee7b7',
    core: '#ecfdf5',
    timing: { firstStopMs: 350, stepMs: 260 },
  },
  CON: {
    key: 'CON',
    cssClass: 'theme-con',
    badge: 'CON · 체력',
    critKicker: 'IRON CRITICAL',
    critHeadline: '철벽불굴!!',
    effectStyle: 'shield',
    isSharpCombat: false,
    primary: '#f59e0b',
    secondary: '#b45309',
    glow: 'rgba(245, 158, 11, 0.85)',
    tintRgba: 'rgba(217, 119, 6, 0.30)',
    rim: '#fde68a',
    core: '#fffbeb',
    timing: { firstStopMs: 460, stepMs: 370 },
  },
  INT: {
    key: 'INT',
    cssClass: 'theme-int',
    badge: 'INT · 지능',
    critKicker: 'ARCANE CRITICAL',
    critHeadline: '완벽간파!!',
    effectStyle: 'rune',
    isSharpCombat: false,
    primary: '#38bdf8',
    secondary: '#6366f1',
    glow: 'rgba(56, 189, 248, 0.88)',
    tintRgba: 'rgba(56, 189, 248, 0.28)',
    rim: '#bae6fd',
    core: '#f0f9ff',
    timing: { firstStopMs: 420, stepMs: 330 },
  },
  WIS: {
    key: 'WIS',
    cssClass: 'theme-wis',
    badge: 'WIS · 지혜',
    critKicker: 'INSIGHT CRITICAL',
    critHeadline: '만물통찰!!',
    effectStyle: 'ripple',
    isSharpCombat: false,
    primary: '#c084fc',
    secondary: '#8b5cf6',
    glow: 'rgba(192, 132, 252, 0.88)',
    tintRgba: 'rgba(168, 85, 247, 0.28)',
    rim: '#e9d5ff',
    core: '#faf5ff',
    timing: { firstStopMs: 490, stepMs: 400 },
  },
  CHA: {
    key: 'CHA',
    cssClass: 'theme-cha',
    badge: 'CHA · 매력',
    critKicker: 'CHARISMA CRITICAL',
    critHeadline: '압도적 매혹!!',
    effectStyle: 'sparkle',
    isSharpCombat: false,
    primary: '#f472b6',
    secondary: '#fde047',
    glow: 'rgba(244, 114, 182, 0.88)',
    tintRgba: 'rgba(236, 72, 153, 0.26)',
    rim: '#fbcfe8',
    core: '#fdf2f8',
    timing: { firstStopMs: 430, stepMs: 340 },
  },
  MONSTER: {
    key: 'MONSTER',
    cssClass: 'theme-monster',
    badge: 'MONSTER',
    critKicker: 'MONSTER CRITICAL',
    critHeadline: '치명적 일격!!',
    effectStyle: 'menace',
    isSharpCombat: true,
    primary: '#f87171',
    secondary: '#dc2626',
    glow: 'rgba(239, 68, 68, 0.90)',
    tintRgba: 'rgba(220, 38, 38, 0.34)',
    rim: '#fca5a5',
    core: '#fef2f2',
    timing: { firstStopMs: 410, stepMs: 330 },
  },
  DEFAULT: {
    key: 'DEFAULT',
    cssClass: 'theme-default',
    badge: 'CHECK',
    critKicker: 'CRITICAL SUCCESS',
    critHeadline: '대성공!!',
    effectStyle: 'classic',
    isSharpCombat: false,
    primary: '#f6cf6b',
    secondary: '#d4a039',
    glow: 'rgba(246, 207, 107, 0.82)',
    tintRgba: 'rgba(246, 207, 107, 0.28)',
    rim: '#fde68a',
    core: '#fffdf5',
    timing: { firstStopMs: 460, stepMs: 380 },
  },
};

const STAT_MATCHERS = [
  ['STR', /(^|[^A-Z])STR([^A-Z]|$)|근력|힘\s*판정|(^|\s)힘(\s|$)|접근전|hack\s*&\s*slash|강타|파괴/i],
  ['DEX', /(^|[^A-Z])DEX([^A-Z]|$)|민첩|사격|volley|암습|backstab|회피|은신/i],
  ['CON', /(^|[^A-Z])CON([^A-Z]|$)|체력|건강|인내|방어|defend|버티기/i],
  ['INT', /(^|[^A-Z])INT([^A-Z]|$)|지능|지식|spout\s*lore|주문|마법|시전|학식/i],
  ['WIS', /(^|[^A-Z])WIS([^A-Z]|$)|지혜|상황\s*파악|discern|통찰|감지|직감|치유/i],
  ['CHA', /(^|[^A-Z])CHA([^A-Z]|$)|매력|협상|parley|설득|유혹|연주|카리스마/i],
];

export function getRollTheme(themeKey, isMonster = false) {
  if (isMonster && (!themeKey || String(themeKey).toUpperCase() === 'DEFAULT')) {
    return ROLL_THEMES.MONSTER;
  }
  const key = String(themeKey || '').toUpperCase();
  if (key && Object.prototype.hasOwnProperty.call(ROLL_THEMES, key)) {
    return ROLL_THEMES[key];
  }
  return isMonster ? ROLL_THEMES.MONSTER : ROLL_THEMES.DEFAULT;
}

export function resolveRollTheme(msg, actorInfo = {}) {
  if (actorInfo?.kind === 'monster') return ROLL_THEMES.MONSTER;

  const p = msg?.payload || {};
  const explicitKey = String(p.statKey || '').trim().toUpperCase();
  if (['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'].includes(explicitKey)) {
    return ROLL_THEMES[explicitKey];
  }

  const text = `${p.moveName || ''} ${p.label || ''} ${msg?.text || ''}`;
  for (const [key, regex] of STAT_MATCHERS) {
    if (regex.test(text)) return ROLL_THEMES[key];
  }

  if (msg?.type === 'damage' || /피해|공격|damage|attack/i.test(text)) {
    return ROLL_THEMES.STR;
  }

  return ROLL_THEMES.DEFAULT;
}
