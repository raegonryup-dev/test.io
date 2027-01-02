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
    primary: '#FF6D00',
    secondary: '#E53935',
    glow: 'rgba(255, 109, 0, 0.88)',
    tintRgba: 'rgba(229, 57, 53, 0.30)',
    rim: '#FFAB40',
    core: '#FFF7ED',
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
    primary: '#00C853',
    secondary: '#69F0AE',
    glow: 'rgba(0, 200, 83, 0.86)',
    tintRgba: 'rgba(0, 200, 83, 0.28)',
    rim: '#69F0AE',
    core: '#ECFDF5',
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
    primary: '#FF8F00',
    secondary: '#FFD54F',
    glow: 'rgba(255, 143, 0, 0.86)',
    tintRgba: 'rgba(255, 143, 0, 0.30)',
    rim: '#FFD54F',
    core: '#FFFBEB',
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
    primary: '#00B8D4',
    secondary: '#80DEEA',
    glow: 'rgba(0, 184, 212, 0.88)',
    tintRgba: 'rgba(0, 184, 212, 0.28)',
    rim: '#80DEEA',
    core: '#F0F9FF',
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
    primary: '#8E24AA',
    secondary: '#CE93D8',
    glow: 'rgba(142, 36, 170, 0.88)',
    tintRgba: 'rgba(142, 36, 170, 0.30)',
    rim: '#CE93D8',
    core: '#FAF5FF',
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
    primary: '#FFB300',
    secondary: '#FFE082',
    glow: 'rgba(255, 179, 0, 0.88)',
    tintRgba: 'rgba(255, 179, 0, 0.28)',
    rim: '#FFE082',
    core: '#FFFDF5',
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
