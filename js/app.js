// Main Application Controller for Web TRPG VTT Platform (Dungeon World + D&D Extensible)
import { loadRuleset, applyCustomJsonOverride, rebuildRulesetIndexes, formatSigned, dwStatModifier, parsePiercingFromTags, STAT_KEYS } from './rulesLoader.js';
import { parseCommand, rollExpression, formatRollBreakdown } from './diceEngine.js';
import { createVttCanvas, compressImageFile } from './vttCanvas.js?v=vtt20';
import { renderCharacterSheet, createDefaultCharacter } from './sheetManager.js?v=vtt20';
import { renderMonsterTracker, calculateArmorDamage } from './monsterTracker.js?v=vtt20';
import { buildSessionMarkdown, buildSessionText, downloadTextFile } from './exporter.js';
import { createFirebaseAdapter } from './realtimeFirebase.js?v=vtt20';
import { createP2PAdapter } from './realtimeP2P.js?v=vtt20';
import { unlockAudio, isSoundEnabled, setSoundEnabled, playMessageRollSound, playTokenAscendSound, playPingSound } from './soundFx.js?v=vtt20';
import { enqueueImpactRoll, isImportantRoll } from './impactOverlay.js?v=vtt20';
import { resolveRollTheme, getRollTheme } from './rollThemes.js?v=vtt20';

const THEME_KEY = 'vtt_theme_v1';
const NICK_KEY = 'vtt_nick_v1';
const MODE_KEY = 'vtt_conn_mode_v1';
const CUTSCENE_PREF_KEY = 'vtt_cutscene_pref_v1';

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', unlockAudio, { once: true, passive: true });
  window.addEventListener('keydown', unlockAudio, { once: true, passive: true });
}

function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function formatMsgTime(ts) {
  if (!ts) return '';
  let d = null;
  if (typeof ts === 'number') d = new Date(ts);
  else if (typeof ts?.toDate === 'function') d = ts.toDate();
  else if (typeof ts?.seconds === 'number') d = new Date(ts.seconds * 1000);
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
}

let toastTimer = null;
function showToast(msg, duration = 2400) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visible'), duration);
}

// App State
const fbAdapter = createFirebaseAdapter();
const p2pAdapter = createP2PAdapter();

let connMode = localStorage.getItem(MODE_KEY) === 'firebase' ? 'firebase' : 'p2p';
let adapter = connMode === 'firebase' ? fbAdapter : p2pAdapter;
let fbUser = null;
let rulesData = null;

let theme = localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
let leftTab = 'sheet';
let mobileTab = 'map';
let secretRollMode = false;
let snapToGrid = true;
let selectedCharId = null;
let selectedTokenId = null;
let targetMonsterId = null;
const appliedDamageMsgIds = new Set();
const seenMessageIds = new Set();
let messagesHydrated = false;
let editingMapId = null;
let mapModalImgDataUrl = '';
let rulesFilterTab = 'basicMoves';
let rulesSearchText = '';

let roomState = {
  session: null,
  members: [],
  maps: [],
  tokens: [],
  characters: [],
  monsters: [],
  messages: [],
  isGm: false,
  role: 'player',
};

let vttCanvas = null;

function currentUid() {
  return adapter.getAuthUser()?.uid || null;
}

function getMyNickname() {
  const uid = currentUid();
  const mem = (roomState.members || []).find((m) => m.uid === uid);
  return mem?.nickname || localStorage.getItem(NICK_KEY) || adapter.getAuthUser()?.displayName || (roomState.isGm ? 'GM' : '플레이어');
}

let gmViewMapId = null;
let rightTab = 'chat';
const undoStack = [];
let lastSeenActiveMapId = null;
let rulesChoiceOpenId = null;
let lastBattleArenaSig = '';
let lastMacroSessionKey = null;
let portalDivePeakTimer = null;
let portalDiveEndTimer = null;
let mapSwipeMidTimer = null;
let mapSwipeEndTimer = null;
const battleFxTimers = new Map();
let activeDraggedRoll = null;
let rollDragSystemBound = false;

const STATUS_CONDITIONS = [
  { key: 'weak', label: '허약', stat: 'STR', mod: -1, desc: 'STR −1' },
  { key: 'shaky', label: '떨림', stat: 'DEX', mod: -1, desc: 'DEX −1' },
  { key: 'sick', label: '병듦', stat: 'CON', mod: -1, desc: 'CON −1' },
  { key: 'stunned', label: '혼란', stat: 'INT', mod: -1, desc: 'INT −1' },
  { key: 'confused', label: '당황', stat: 'WIS', mod: -1, desc: 'WIS −1' },
  { key: 'scarred', label: '상처', stat: 'CHA', mod: -1, desc: 'CHA −1' },
  { key: 'all_m1', label: '전체−1', stat: 'ALL', mod: -1, desc: '모든 판정 −1' },
  { key: 'all_m2', label: '전체−2', stat: 'ALL', mod: -2, desc: '모든 판정 −2' },
  { key: 'all_p1', label: '전체+1', stat: 'ALL', mod: 1, desc: '모든 판정 +1' },
  { key: 'all_p2', label: '전체+2', stat: 'ALL', mod: 2, desc: '모든 판정 +2' },
];
const STATUS_COND_MAP = new Map(STATUS_CONDITIONS.map((c) => [c.key, c]));

function findPcTokenForChar(char) {
  if (!char) return null;
  const activeId = getActiveMap()?.id;
  const tokens = roomState.tokens || [];
  return tokens.find((t) => t.kind === 'pc' && t.linkedId === char.id && (!t.mapId || t.mapId === activeId))
    || tokens.find((t) => t.kind === 'pc' && t.linkedId === char.id)
    || tokens.find((t) => t.kind === 'pc' && t.ownerUid && t.ownerUid === char.ownerUid && (!t.mapId || t.mapId === activeId))
    || tokens.find((t) => t.kind === 'pc' && t.ownerUid && t.ownerUid === char.ownerUid)
    || null;
}

function getCharConditionMod(char, statKey) {
  const tok = findPcTokenForChar(char);
  const conds = Array.isArray(tok?.conditions) ? tok.conditions : [];
  if (conds.length === 0) return { bonus: 0, note: '' };
  let bonus = 0;
  const notes = [];
  for (const key of conds) {
    const def = STATUS_COND_MAP.get(key);
    if (!def) continue;
    if (def.stat === 'ALL' || (statKey && def.stat === statKey)) {
      bonus += def.mod;
      notes.push(`${def.label} ${formatSigned(def.mod)}`);
    }
  }
  return { bonus, note: notes.join(', ') };
}

function getActiveMap() {
  const realActiveId = roomState.session?.activeMapId;
  const viewId = (roomState.isGm && gmViewMapId && roomState.maps.some((m) => m.id === gmViewMapId))
    ? gmViewMapId
    : realActiveId;
  return roomState.maps.find((m) => m.id === viewId) || roomState.maps[0] || {
    id: 'map_default',
    name: '기본 던전 맵',
    imageUrl: '',
    width: 1600,
    height: 1000,
    gridEnabled: true,
    gridSize: 64,
    portals: [],
    shapes: [],
  };
}

function getActiveRulesetName() {
  return roomState.session?.ruleset || document.getElementById('createRulesetSelect')?.value || 'dungeon_world';
}

function getTargetMonster() {
  return roomState.monsters.find((m) => m.id === targetMonsterId) || null;
}

function getTargetTokenId() {
  if (!targetMonsterId) return null;
  const tok = roomState.tokens.find((t) => t.kind === 'monster' && t.linkedId === targetMonsterId);
  return tok?.id || null;
}

// ============================================================================
// THEME
// ============================================================================
function applyTheme(next) {
  theme = next === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem(THEME_KEY, theme);
  const lobbyBtn = document.getElementById('lobbyThemeBtn');
  const vttBtn = document.getElementById('vttThemeBtn');
  if (lobbyBtn) lobbyBtn.textContent = theme === 'dark' ? '라이트 모드' : '다크 모드';
  if (vttBtn) vttBtn.textContent = theme === 'dark' ? '라이트' : '다크';
  vttCanvas?.setState({ theme });
}

document.getElementById('lobbyThemeBtn').addEventListener('click', () => applyTheme(theme === 'dark' ? 'light' : 'dark'));
document.getElementById('vttThemeBtn').addEventListener('click', () => applyTheme(theme === 'dark' ? 'light' : 'dark'));

// ============================================================================
// MODALS
// ============================================================================
function openModal(id) {
  document.getElementById(id)?.classList.remove('hidden');
}
function closeModal(id) {
  document.getElementById(id)?.classList.add('hidden');
}
document.querySelectorAll('[data-close-modal]').forEach((btn) => {
  btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
});
document.querySelectorAll('.modal-backdrop').forEach((bg) => {
  bg.addEventListener('click', (e) => {
    if (e.target === bg) bg.classList.add('hidden');
  });
});

// ============================================================================
// LOBBY & AUTH
// ============================================================================
function setConnectionMode(mode) {
  connMode = mode === 'firebase' ? 'firebase' : 'p2p';
  localStorage.setItem(MODE_KEY, connMode);
  adapter = connMode === 'firebase' ? fbAdapter : p2pAdapter;

  document.getElementById('modeP2PBtn').classList.toggle('active', connMode === 'p2p');
  document.getElementById('modeP2PBtn').setAttribute('aria-selected', connMode === 'p2p' ? 'true' : 'false');
  document.getElementById('modeCloudBtn').classList.toggle('active', connMode === 'firebase');
  document.getElementById('modeCloudBtn').setAttribute('aria-selected', connMode === 'firebase' ? 'true' : 'false');

  const banner = document.getElementById('cloudAuthBanner');
  banner.classList.toggle('hidden', connMode !== 'firebase');
  document.getElementById('historyHeading').textContent = connMode === 'firebase' ? '클라우드 세션 목록' : '이 기기에 저장된 세션';
  refreshCloudAuthUI();
  refreshSessionHistory();
}

function refreshCloudAuthUI(popupErr = null) {
  if (connMode !== 'firebase') return;
  const txt = document.getElementById('cloudAuthText');
  const signInBtn = document.getElementById('cloudSignInBtn');
  const signOutBtn = document.getElementById('cloudSignOutBtn');
  const link = document.getElementById('standaloneAuthLink');

  if (fbUser) {
    txt.textContent = `${fbUser.displayName || fbUser.email} 계정으로 로그인됨`;
    signInBtn.classList.add('hidden');
    signOutBtn.classList.remove('hidden');
    link.classList.add('hidden');
  } else {
    signInBtn.classList.remove('hidden');
    signOutBtn.classList.add('hidden');
    const isEmbedded = window.self !== window.top;
    if (popupErr?.needsStandaloneBrowser || isEmbedded) {
      txt.textContent = '임베디드 화면 또는 팝업 차단 환경입니다. 새 브라우저 창에서 열어 로그인해 주세요.';
      link.href = popupErr?.standaloneUrl || window.location.href;
      link.classList.remove('hidden');
    } else if (popupErr) {
      txt.textContent = `로그인 오류: ${popupErr.message || popupErr}`;
      link.classList.add('hidden');
    } else {
      txt.textContent = '클라우드 세션 생성·재입장 및 영구 아카이빙을 위해 Google 계정으로 로그인하세요.';
      link.classList.add('hidden');
    }
  }
}

document.getElementById('modeP2PBtn').addEventListener('click', () => setConnectionMode('p2p'));
document.getElementById('modeCloudBtn').addEventListener('click', () => setConnectionMode('firebase'));

document.getElementById('cloudSignInBtn').addEventListener('click', async () => {
  try {
    fbUser = await fbAdapter.signIn();
    refreshCloudAuthUI();
    refreshSessionHistory();
    showToast('Google 로그인 완료');
  } catch (err) {
    refreshCloudAuthUI(err);
  }
});

document.getElementById('cloudSignOutBtn').addEventListener('click', async () => {
  await fbAdapter.signOut();
  fbUser = null;
  refreshCloudAuthUI();
  refreshSessionHistory();
  showToast('로그아웃되었습니다.');
});

// Role hint buttons (informational; actual GM role binds to creator UID)
document.querySelectorAll('[data-role-hint]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-role-hint]').forEach((b) => b.classList.toggle('selected', b === btn));
  });
});

async function refreshSessionHistory() {
  const listEl = document.getElementById('sessionHistoryList');
  if (connMode === 'firebase' && !fbUser) {
    listEl.innerHTML = `<div class="empty-state"><p>클라우드 세션 목록을 보려면 위에서 Google 로그인을 해 주세요.</p></div>`;
    return;
  }
  listEl.innerHTML = `<div class="empty-state"><p>불러오는 중...</p></div>`;
  try {
    const sessions = await adapter.listMySessions();
    if (!sessions || sessions.length === 0) {
      listEl.innerHTML = `<div class="empty-state"><p>저장된 세션이 없습니다. 위에서 새 세션을 열어보세요.</p></div>`;
      return;
    }
    const uid = currentUid();
    listEl.innerHTML = sessions.map((s) => {
      const updated = s.updatedAt?.toDate ? s.updatedAt.toDate() : (typeof s.updatedAt === 'number' ? new Date(s.updatedAt) : null);
      const timeStr = updated && !Number.isNaN(updated.getTime()) ? updated.toLocaleString('ko-KR') : '';
      const roleLabel = s.gmUid === uid ? 'GM' : '플레이어';
      return `
        <div class="session-row">
          <div class="session-row-info">
            <div class="session-row-title">${esc(s.title || s.code)}</div>
            <div class="session-row-meta">${esc(s.code || s.id)} · ${esc(roleLabel)} · ${esc(s.ruleset || 'dungeon_world')}${timeStr ? ` · ${esc(timeStr)}` : ''}</div>
          </div>
          <div class="session-row-actions">
            <button type="button" class="btn btn-sm" data-export-sess="${esc(s.id)}">.md</button>
            <button type="button" class="btn btn-sm btn-primary" data-reenter-sess="${esc(s.id)}">재입장</button>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('[data-reenter-sess]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sid = btn.dataset.reenterSess;
        if (connMode === 'p2p') {
          enterP2PExistingSession(sid);
        } else {
          handleJoinSession(sid, localStorage.getItem(NICK_KEY) || fbUser?.displayName || 'GM');
        }
      });
    });

    listEl.querySelectorAll('[data-export-sess]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const snap = await adapter.fetchSessionArchive(btn.dataset.exportSess);
          const md = buildSessionMarkdown(snap, snap.isGm, currentUid());
          downloadTextFile(`${snap.session.code || 'session'}.md`, md, 'text/markdown;charset=utf-8');
          showToast('세션 로그를 .md로 내보냈습니다.');
        } catch (err) {
          showToast(`내보내기 실패: ${err.message}`);
        }
      });
    });
  } catch (err) {
    listEl.innerHTML = `<div class="empty-state"><p>목록 조회 오류: ${esc(err.message)}</p></div>`;
  }
}

document.getElementById('refreshSessionsBtn').addEventListener('click', refreshSessionHistory);

// ============================================================================
// SESSION ENTER / LEAVE
// ============================================================================
function showVttView() {
  document.getElementById('lobbyView').classList.add('hidden');
  document.getElementById('vttView').classList.remove('hidden');
  initCanvasIfNeeded();
  syncCanvasState();
  requestAnimationFrame(() => {
    vttCanvas?.resize();
    syncCanvasState();
  });
  renderMacroBar();
}

function showLobbyView() {
  document.getElementById('vttView').classList.add('hidden');
  document.getElementById('lobbyView').classList.remove('hidden');
  refreshSessionHistory();
}

function setConnStatus(text) {
  const el1 = document.getElementById('topbarConnState');
  const el2 = document.getElementById('mobInfoConn');
  if (el1) el1.textContent = text;
  if (el2) el2.textContent = text;
}

async function ensureCloudSignedIn() {
  if (connMode !== 'firebase') return true;
  if (fbUser) return true;
  try {
    fbUser = await fbAdapter.signIn();
    refreshCloudAuthUI();
    return true;
  } catch (err) {
    refreshCloudAuthUI(err);
    showToast('클라우드 모드는 Google 로그인이 필요합니다.');
    return false;
  }
}

async function handleCreateSession() {
  if (!(await ensureCloudSignedIn())) return;
  const title = document.getElementById('createTitleInput').value.trim() || '새 던전 월드 세션';
  const nick = document.getElementById('createNickInput').value.trim() || fbUser?.displayName || 'GM';
  const ruleset = document.getElementById('createRulesetSelect').value;
  localStorage.setItem(NICK_KEY, nick);

  try {
    const res = await adapter.createSession({ title, nickname: nick, ruleset }, onRoomUpdate, setConnStatus);
    if (connMode === 'firebase') setConnStatus('클라우드 실시간 동기화');
    selectedCharId = null;
    selectedTokenId = null;
    targetMonsterId = null;
    lastSeenActiveMapId = null;
    lastBattleArenaSig = '';
    appliedDamageMsgIds.clear();
    seenMessageIds.clear();
    messagesHydrated = false;
    showVttView();
    showToast(`세션 [${res.code}] 생성 완료`);
  } catch (err) {
    showToast(`세션 생성 실패: ${err.message}`, 3600);
  }
}

async function enterP2PExistingSession(sessionId) {
  const nick = document.getElementById('createNickInput').value.trim() || localStorage.getItem(NICK_KEY) || 'GM';
  try {
    const res = await p2pAdapter.createSession({ existingSessionId: sessionId, nickname: nick }, onRoomUpdate, setConnStatus);
    lastSeenActiveMapId = null;
    lastBattleArenaSig = '';
    seenMessageIds.clear();
    messagesHydrated = false;
    showVttView();
    showToast(`세션 [${res.code}] 재입장`);
  } catch (err) {
    showToast(`재입장 실패: ${err.message}`);
  }
}

async function handleJoinSession(codeOverride = null, nickOverride = null) {
  if (!(await ensureCloudSignedIn())) return;
  const code = String(codeOverride ?? document.getElementById('joinCodeInput').value).trim().toUpperCase();
  const nick = String(nickOverride ?? document.getElementById('joinNickInput').value).trim() || fbUser?.displayName || '플레이어';
  if (!code) {
    document.getElementById('joinCodeInput').focus();
    return showToast('방 코드를 입력해 주세요.');
  }
  localStorage.setItem(NICK_KEY, nick);
  try {
    showToast(`세션 ${code}에 연결 중...`);
    const res = await adapter.joinSession({ code, nickname: nick }, onRoomUpdate, setConnStatus);
    if (connMode === 'firebase') setConnStatus('클라우드 실시간 동기화');
    selectedCharId = null;
    selectedTokenId = null;
    targetMonsterId = null;
    lastSeenActiveMapId = null;
    lastBattleArenaSig = '';
    appliedDamageMsgIds.clear();
    seenMessageIds.clear();
    messagesHydrated = false;
    showVttView();
    showToast(`세션 [${res.code}] 입장 완료`);
  } catch (err) {
    showToast(`입장 실패: ${err.message}`, 3800);
  }
}

document.getElementById('createSessionBtn').addEventListener('click', handleCreateSession);
document.getElementById('joinSessionBtn').addEventListener('click', () => handleJoinSession());

document.getElementById('leaveSessionBtn').addEventListener('click', () => {
  adapter.leaveSession();
  lastSeenActiveMapId = null;
  lastBattleArenaSig = '';
  appliedDamageMsgIds.clear();
  seenMessageIds.clear();
  messagesHydrated = false;
  roomState = { session: null, members: [], maps: [], tokens: [], characters: [], monsters: [], messages: [], isGm: false, role: 'player' };
  showLobbyView();
});

function copyRoomCode() {
  const code = roomState.session?.code || roomState.session?.id;
  if (!code) return;
  navigator.clipboard?.writeText(code)
    .then(() => showToast(`방 코드만 복사되었습니다: ${code}`))
    .catch(() => prompt('아래 방 코드를 복사하세요:', code));
}

function copyInviteLink() {
  const code = roomState.session?.code || roomState.session?.id;
  if (!code) return;
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set(connMode === 'p2p' ? 'p2p' : 'join', code);
  navigator.clipboard?.writeText(url.toString())
    .then(() => showToast(`초대 링크가 복사되었습니다 (${code})`))
    .catch(() => prompt('아래 초대 링크를 복사하세요:', url.toString()));
}
document.getElementById('topbarCodeBtn').addEventListener('click', copyRoomCode);
document.getElementById('mobCopyCodeBtn')?.addEventListener('click', copyRoomCode);
document.getElementById('topbarLinkBtn')?.addEventListener('click', copyInviteLink);
document.getElementById('mobCopyInviteBtn').addEventListener('click', copyInviteLink);

function refreshSoundBtn() {
  const btn = document.getElementById('soundToggleBtn');
  if (!btn) return;
  const on = isSoundEnabled();
  btn.textContent = on ? '🔊 효과음' : '🔇 음소거';
}
document.getElementById('soundToggleBtn')?.addEventListener('click', () => {
  const next = setSoundEnabled(!isSoundEnabled());
  refreshSoundBtn();
  showToast(next ? '효과음이 켜졌습니다.' : '효과음이 꺼졌습니다.');
});

function getCutscenePref() {
  const raw = localStorage.getItem(CUTSCENE_PREF_KEY);
  if (raw === 'important' || raw === 'off') return raw;
  return 'all';
}

function setCutscenePref(val) {
  const next = (val === 'important' || val === 'off') ? val : 'all';
  localStorage.setItem(CUTSCENE_PREF_KEY, next);
  return next;
}

function refreshCutsceneFilterBtn() {
  const pref = getCutscenePref();
  const label = pref === 'important'
    ? '🎞 컷씬: 중요'
    : (pref === 'off' ? '🎞 컷씬: 끄기' : '🎞 컷씬: 전체');
  const title = pref === 'important'
    ? '중요 판정(6- 실패 / 10+ 성공 / 대성공)에만 컷씬 표시 · 클릭하여 변경'
    : (pref === 'off' ? '컷씬 연출 꺼짐 (효과음만 재생) · 클릭하여 변경' : '모든 판정 컷씬 표시 · 클릭하여 변경');
  for (const id of ['cutsceneFilterBtn', 'mobCutsceneFilterBtn']) {
    const btn = document.getElementById(id);
    if (!btn) continue;
    btn.textContent = label;
    btn.title = title;
    btn.classList.toggle('btn-cutscene-important', pref === 'important');
    btn.classList.toggle('btn-cutscene-off', pref === 'off');
  }
}

function cycleCutscenePref() {
  const cur = getCutscenePref();
  const next = cur === 'all' ? 'important' : (cur === 'important' ? 'off' : 'all');
  setCutscenePref(next);
  refreshCutsceneFilterBtn();
  const toastMsg = next === 'important'
    ? '컷씬 설정: 중요 판정만 (6- / 10+ / 대성공)'
    : (next === 'off' ? '컷씬 설정: 끄기' : '컷씬 설정: 전체 연출');
  showToast(toastMsg);
}

document.getElementById('cutsceneFilterBtn')?.addEventListener('click', cycleCutscenePref);
document.getElementById('mobCutsceneFilterBtn')?.addEventListener('click', cycleCutscenePref);

function getImpactMode() {
  const raw = roomState.session?.impactMode;
  if (raw === 'strong') return 'strong';
  if (raw === 'on' || raw === true) return 'on';
  return 'off';
}

document.getElementById('impactModeBtn')?.addEventListener('click', async () => {
  if (!roomState.isGm) return;
  const cur = getImpactMode();
  const next = cur === 'off' ? 'on' : (cur === 'on' ? 'strong' : 'off');
  const labels = {
    off: '임팩트 OFF',
    on: '⚡ 임팩트 ON (시네마틱 2D 연출)',
    strong: '🎬 강 임팩트 ON (6대 능력치 전용 컷씬 · 3D 시뮬레이션)',
  };
  try {
    await adapter.setImpactMode?.(next);
    showToast(labels[next]);
  } catch (err) {
    showToast(`임팩트 모드 전환 실패: ${err.message}`);
  }
});

// Export actions
function doExport(kind) {
  if (!roomState.session) return;
  const code = roomState.session.code || 'session';
  if (kind === 'md') {
    downloadTextFile(`${code}.md`, buildSessionMarkdown(roomState, roomState.isGm, currentUid()), 'text/markdown;charset=utf-8');
    showToast(`${code}.md 다운로드 완료`);
  } else {
    downloadTextFile(`${code}.txt`, buildSessionText(roomState, roomState.isGm, currentUid()), 'text/plain;charset=utf-8');
    showToast(`${code}.txt 다운로드 완료`);
  }
}
document.getElementById('exportMdBtn').addEventListener('click', () => doExport('md'));
document.getElementById('exportTxtBtn').addEventListener('click', () => doExport('txt'));
document.getElementById('mobExportMdBtn').addEventListener('click', () => doExport('md'));
document.getElementById('mobExportTxtBtn').addEventListener('click', () => doExport('txt'));

// ============================================================================
// LAYOUT & TABS
// ============================================================================
document.getElementById('toggleLeftBtn').addEventListener('click', () => {
  document.getElementById('workspaceGrid').classList.toggle('left-collapsed');
});

function switchLeftTab(tabKey) {
  if ((tabKey === 'monsters' || tabKey === 'npcs') && !roomState.isGm) {
    tabKey = 'sheet';
  }
  leftTab = tabKey;
  document.querySelectorAll('[data-left-tab]').forEach((b) => b.classList.toggle('active', b.dataset.leftTab === leftTab));
  document.getElementById('leftTabSheet')?.classList.toggle('hidden', leftTab !== 'sheet');
  document.getElementById('leftTabMonsters')?.classList.toggle('hidden', leftTab !== 'monsters');
  document.getElementById('leftTabNpcs')?.classList.toggle('hidden', leftTab !== 'npcs');
  document.getElementById('leftTabRules')?.classList.toggle('hidden', leftTab !== 'rules');
  renderLeftPane();
}

document.querySelectorAll('[data-left-tab]').forEach((btn) => {
  btn.addEventListener('click', () => switchLeftTab(btn.dataset.leftTab));
});

document.querySelectorAll('[data-mob-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    mobileTab = btn.dataset.mobTab;
    document.getElementById('workspaceGrid').dataset.mobileTab = mobileTab;
    document.querySelectorAll('[data-mob-tab]').forEach((b) => b.classList.toggle('active', b === btn));
    if (mobileTab === 'sheet') renderLeftPane();
  });
});

// ============================================================================
// CANVAS INITIALIZATION & MAP CONTROLS
// ============================================================================
function initCanvasIfNeeded() {
  if (vttCanvas) return;
  vttCanvas = createVttCanvas(document.getElementById('vttCanvas'), {
    onTokenMove(tokenId, x, y, isFinal, orig) {
      const tok = roomState.tokens.find((t) => t.id === tokenId);
      if (tok) {
        tok.x = x;
        tok.y = y;
      }
      if (isFinal) {
        if (orig && (orig.x !== x || orig.y !== y)) {
          pushUndo({ kind: 'moveToken', tokenId, x: orig.x, y: orig.y });
        }
        adapter.moveToken(tokenId, x, y);
      } else if (adapter.mode === 'p2p') {
        adapter.moveToken(tokenId, x, y);
      }
    },
    onTokenSelect(tok) {
      selectedTokenId = tok ? tok.id : null;
      if (!tok) {
        closeTokenQuickPopover();
      } else if (tok.kind === 'monster' && tok.linkedId) {
        targetMonsterId = tok.linkedId;
      } else if (tok.kind === 'pc') {
        // Auto-expand left panel and jump straight to that character's sheet on desktop
        const ws = document.getElementById('workspaceGrid');
        if (ws && window.innerWidth >= 1024 && ws.classList.contains('left-collapsed')) {
          ws.classList.remove('left-collapsed');
        }
        const linked = getLinkedCharForToken(tok);
        if (linked) selectedCharId = linked.id;
        if (leftTab !== 'sheet') switchLeftTab('sheet');
      }
      renderSelectedTokenBar();
      renderChatTargetBadge();
      renderLeftPane();
      syncCanvasState();
    },
    onTokenQuickOpen(tok, screenPos) {
      openTokenQuickPopover(tok, screenPos);
    },
    onPortalClick(portal) {
      handlePortalClick(portal);
    },
    onPortalEdit(portal) {
      if (roomState.isGm) openPortalModal(portal);
    },
    async onPortalMove(portalId, x, y, orig) {
      if (!roomState.isGm) return;
      const m = getActiveMap();
      if (!m) return;
      const portals = Array.isArray(m.portals) ? structuredClone(m.portals) : [];
      const target = portals.find((pt) => pt.id === portalId);
      if (!target) return;
      if (orig && (orig.x !== x || orig.y !== y)) {
        pushUndo({ kind: 'movePortal', mapId: m.id, portalId, x: orig.x, y: orig.y });
      }
      target.x = x;
      target.y = y;
      m.portals = portals;
      syncCanvasState();
      await adapter.upsertMap({ ...m, portals });
    },
    onShapeEdit(shape) {
      if (roomState.isGm) openShapeModal(shape);
    },
    async onShapeMove(shapeId, x, y, orig) {
      if (!roomState.isGm) return;
      const m = getActiveMap();
      if (!m) return;
      const shapes = Array.isArray(m.shapes) ? structuredClone(m.shapes) : [];
      const target = shapes.find((sh) => sh.id === shapeId);
      if (!target) return;
      if (orig && (orig.x !== x || orig.y !== y)) {
        pushUndo({ kind: 'moveShape', mapId: m.id, shapeId, x: orig.x, y: orig.y });
      }
      target.x = x;
      target.y = y;
      m.shapes = shapes;
      syncCanvasState();
      await adapter.upsertMap({ ...m, shapes });
    },
    async onPing(wx, wy) {
      const col = roomState.isGm ? '#f6cf6b' : '#38bdf8';
      const nick = getMyNickname();
      vttCanvas?.triggerPing(wx, wy, col, nick);
      playPingSound();
      await adapter.sendMessage?.({
        type: 'chat',
        senderName: nick,
        senderRole: roomState.isGm ? 'gm' : 'player',
        text: `📍PING|${wx}|${wy}|${col}|${nick}|${getActiveMap()?.id || ''}`,
        isSecret: false,
      });
    },
    onPermissionDenied(tok) {
      showToast(`"${tok.name}" 토큰은 GM 또는 소유자만 이동할 수 있습니다.`);
    },
  });
  vttCanvas.setState({ theme, snapToGrid, isGm: roomState.isGm, role: roomState.isGm ? 'gm' : 'player' });
}

document.getElementById('zoomInBtn').addEventListener('click', () => vttCanvas?.zoomBy(1.2));
document.getElementById('zoomOutBtn').addEventListener('click', () => vttCanvas?.zoomBy(1 / 1.2));
document.getElementById('zoomResetBtn').addEventListener('click', () => vttCanvas?.resetView());

document.getElementById('snapToggleBtn').addEventListener('click', (e) => {
  snapToGrid = !snapToGrid;
  e.currentTarget.textContent = snapToGrid ? '스냅 ON' : '스냅 OFF';
  vttCanvas?.setState({ snapToGrid });
});

document.getElementById('mapSelect').addEventListener('change', (e) => {
  if (!roomState.isGm) return;
  const nextId = e.target.value;
  const curId = getActiveMap()?.id;
  if (nextId === curId) return;
  const nextMap = roomState.maps.find((m) => m.id === nextId);
  playMapSwipe(nextMap?.name || '', () => {
    gmViewMapId = nextId;
    closeSceneOverlay();
    closeTokenQuickPopover();
    renderMapToolbar();
    renderGmReconBar();
    renderMapNavBar();
    syncCanvasState();
  });
});

// Map Modal (GM)
document.getElementById('addMapBtn').addEventListener('click', () => {
  editingMapId = null;
  mapModalImgDataUrl = '';
  document.getElementById('mapModalTitle').textContent = '새 맵 추가';
  document.getElementById('mmName').value = `장면 ${roomState.maps.length + 1}`;
  document.getElementById('mmImageUrl').value = '';
  document.getElementById('mmWidth').value = 1600;
  document.getElementById('mmHeight').value = 1000;
  document.getElementById('mmGridSize').value = 64;
  document.getElementById('mmGridEnabled').value = 'true';
  document.getElementById('mmDeleteBtn').classList.add('hidden');
  openModal('mapModal');
});

document.getElementById('editMapBtn').addEventListener('click', () => {
  const m = getActiveMap();
  editingMapId = m.id;
  mapModalImgDataUrl = m.imageUrl?.startsWith('data:') ? m.imageUrl : '';
  document.getElementById('mapModalTitle').textContent = '현재 맵 설정';
  document.getElementById('mmName').value = m.name || '';
  document.getElementById('mmImageUrl').value = m.imageUrl && !m.imageUrl.startsWith('data:') ? m.imageUrl : '';
  document.getElementById('mmWidth').value = m.width || 1600;
  document.getElementById('mmHeight').value = m.height || 1000;
  document.getElementById('mmGridSize').value = m.gridSize || 64;
  document.getElementById('mmGridEnabled').value = m.gridEnabled !== false ? 'true' : 'false';
  document.getElementById('mmDeleteBtn').classList.toggle('hidden', roomState.maps.length <= 1);
  openModal('mapModal');
});

document.getElementById('mmImageFile').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    mapModalImgDataUrl = await compressImageFile(file, 1280, 0.78);
    document.getElementById('mmImageUrl').value = '';
    showToast('맵 이미지를 준비했습니다.');
  } catch (err) {
    showToast(err.message);
  }
  e.target.value = '';
});

document.getElementById('mmClearImgBtn').addEventListener('click', () => {
  mapModalImgDataUrl = '';
  document.getElementById('mmImageUrl').value = '';
});

document.getElementById('mmSaveBtn').addEventListener('click', async () => {
  const mapObj = {
    id: editingMapId || `map_${Date.now()}`,
    name: document.getElementById('mmName').value.trim() || '새 맵',
    imageUrl: mapModalImgDataUrl || document.getElementById('mmImageUrl').value.trim(),
    width: Number(document.getElementById('mmWidth').value) || 1600,
    height: Number(document.getElementById('mmHeight').value) || 1000,
    gridSize: Number(document.getElementById('mmGridSize').value) || 64,
    gridEnabled: document.getElementById('mmGridEnabled').value === 'true',
  };
  await adapter.upsertMap(mapObj);
  if (!editingMapId) await adapter.setActiveMap(mapObj.id);
  closeModal('mapModal');
  showToast(`맵 "${mapObj.name}" 저장됨`);
});

document.getElementById('mmDeleteBtn').addEventListener('click', async () => {
  if (!editingMapId || roomState.maps.length <= 1) return;
  if (!confirm('이 맵을 삭제할까요?')) return;
  const fallback = roomState.maps.find((m) => m.id !== editingMapId);
  await adapter.deleteMap(editingMapId);
  if (fallback) await adapter.setActiveMap(fallback.id);
  closeModal('mapModal');
  showToast('맵이 삭제되었습니다.');
});

// Token Modal
document.getElementById('addTokenBtn').addEventListener('click', () => {
  const kindSel = document.getElementById('tmKind');
  kindSel.value = 'pc';
  kindSel.disabled = !roomState.isGm;
  document.getElementById('tmName').value = getMyNickname();
  document.getElementById('tmColor').value = '#3b82f6';
  document.getElementById('tmHp').value = 20;
  document.getElementById('tmMaxHp').value = 20;
  document.getElementById('tmImageUrl').value = '';
  openModal('tokenModal');
});

document.getElementById('tmKind').addEventListener('change', (e) => {
  const col = document.getElementById('tmColor');
  if (e.target.value === 'monster') col.value = '#dc4c4c';
  else if (e.target.value === 'npc') col.value = '#d4a039';
  else col.value = '#3b82f6';
});

document.getElementById('tmCreateBtn').addEventListener('click', async () => {
  const center = vttCanvas?.getViewportCenterWorld() || { x: 400, y: 300 };
  const kind = roomState.isGm ? document.getElementById('tmKind').value : 'pc';
  const maxHp = Math.max(0, Number(document.getElementById('tmMaxHp').value) || 0);
  const hp = Math.max(0, Math.min(maxHp || 999, Number(document.getElementById('tmHp').value) || 0));
  await adapter.upsertToken({
    mapId: getActiveMap().id,
    kind,
    name: document.getElementById('tmName').value.trim() || '토큰',
    ownerUid: currentUid(),
    imageUrl: document.getElementById('tmImageUrl').value.trim(),
    color: document.getElementById('tmColor').value.trim() || '#3b82f6',
    x: center.x,
    y: center.y,
    hp,
    maxHp,
    size: 1,
  });
  closeModal('tokenModal');
  showToast('토큰을 배치했습니다.');
});

document.getElementById('deleteSelectedTokenBtn').addEventListener('click', async () => {
  const tok = roomState.tokens.find((t) => t.id === selectedTokenId);
  if (!tok) return;
  if (!roomState.isGm && !(tok.kind === 'pc' && tok.ownerUid === currentUid())) {
    return showToast('본인 토큰만 삭제할 수 있습니다.');
  }
  await adapter.deleteToken(tok.id);
  selectedTokenId = null;
  renderSelectedTokenBar();
  showToast('토큰이 삭제되었습니다.');
});

// Custom Monster Modal (GM)
document.getElementById('cmSpawnBtn').addEventListener('click', async () => {
  const name = document.getElementById('cmName').value.trim() || '커스텀 몬스터';
  const hp = Math.max(1, Number(document.getElementById('cmHp').value) || 10);
  const armor = Math.max(0, Number(document.getElementById('cmArmor').value) || 0);
  const damageDie = document.getElementById('cmDamageDie').value.trim() || '1d8';
  const tags = document.getElementById('cmTags').value.split(',').map((s) => s.trim()).filter(Boolean);
  const instinct = document.getElementById('cmInstinct').value.trim();
  const moves = document.getElementById('cmMoves').value.split('\n').map((s) => s.trim()).filter(Boolean);
  await spawnMonsterAndToken({ name, hp, maxHp: hp, armor, damageDie, tags, instinct, moves, description: '' });
  closeModal('customMonsterModal');
});

async function spawnMonsterAndToken(monData) {
  const monId = `mon_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
  const tokId = `tok_${monId}`;
  await adapter.upsertMonster({
    id: monId,
    codexId: monData.id || '',
    name: monData.name,
    hp: Number(monData.hp) || 10,
    maxHp: Number(monData.maxHp ?? monData.hp) || 10,
    armor: Number(monData.armor) || 0,
    damageDie: monData.damage_die || monData.damageDie || '1d6',
    tags: monData.tags || [],
    instinct: monData.instinct || '',
    moves: monData.moves || [],
    description: monData.description || '',
  });
  const center = vttCanvas?.getViewportCenterWorld() || { x: 800, y: 500 };
  const activeMapId = getActiveMap().id;
  const grid = Number(getActiveMap().gridSize) || 64;
  const mapCount = roomState.tokens.filter((t) => !t.mapId || t.mapId === activeMapId).length;
  const ringOffsets = [
    [grid * 2, 0], [-grid * 2, 0], [0, -grid * 2], [0, grid * 2],
    [grid * 2, -grid * 2], [-grid * 2, -grid * 2], [grid * 2, grid * 2], [-grid * 2, grid * 2],
  ];
  const [ox, oy] = ringOffsets[mapCount % ringOffsets.length];
  await adapter.upsertToken({
    id: tokId,
    mapId: activeMapId,
    kind: 'monster',
    name: monData.name,
    ownerUid: currentUid(),
    linkedId: monId,
    color: '#dc4c4c',
    x: Math.round(Math.max(48, Math.min((getActiveMap().width || 1600) - 48, center.x + ox))),
    y: Math.round(Math.max(48, Math.min((getActiveMap().height || 1000) - 48, center.y + oy))),
    hp: Number(monData.hp) || 10,
    maxHp: Number(monData.maxHp ?? monData.hp) || 10,
    size: (monData.tags || []).some((t) => /거대|large/i.test(t)) ? 1.45 : 1,
  });
  showToast(`"${monData.name}" 등장 & 토큰 배치 완료`);
}

// ============================================================================
// CHAT & DICE ENGINE
// ============================================================================
document.getElementById('secretRollToggle').addEventListener('click', (e) => {
  secretRollMode = !secretRollMode;
  e.currentTarget.textContent = secretRollMode ? '🔒 비밀' : '공개';
  e.currentTarget.classList.toggle('secret-active', secretRollMode);
  showToast(secretRollMode ? '비밀 굴림 모드 (GM과 본인만 확인)' : '공개 굴림 모드');
});

async function performRoll(expr, label = '', isSecret = false, extraOpts = {}) {
  try {
    const result = rollExpression(expr, { ruleset: getActiveRulesetName(), ...extraOpts });
    const breakdown = formatRollBreakdown(result);
    await adapter.sendMessage({
      senderName: getMyNickname(),
      type: 'roll',
      text: `${label ? label + ': ' : ''}${expr} → ${breakdown}`,
      isSecret,
      payload: {
        expression: result.expression,
        total: result.total,
        breakdown,
        label: label || (result.d20Tag ? (expr.includes('kh') ? '유리(Adv)' : expr.includes('kl') ? '불리(Dis)' : 'd20 판정') : expr),
        ...(extraOpts.statKey ? { statKey: String(extraOpts.statKey).toUpperCase().slice(0, 12) } : {}),
        dwOutcome: result.dwOutcome,
        d20Tag: result.d20Tag,
      },
    });
    return result;
  } catch (err) {
    showToast(err.message, 3200);
    return null;
  }
}

document.querySelectorAll('[data-quick-roll]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const expr = btn.dataset.quickRoll;
    const label = btn.textContent.trim();
    performRoll(expr, label, secretRollMode);
  });
});

document.getElementById('chatForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = document.getElementById('chatInput');
  const raw = input.value.trim();
  if (!raw) return;
  input.value = '';

  const cmd = parseCommand(raw);
  if (cmd) {
    await performRoll(cmd.expression, cmd.label, cmd.isSecret || secretRollMode);
  } else {
    await adapter.sendMessage({
      senderName: getMyNickname(),
      type: 'chat',
      text: raw,
      isSecret: secretRollMode,
      payload: {},
    });
  }
});

// ============================================================================
// RENDERING FUNCTIONS
// ============================================================================
function buildMsgCardHtml(m) {
  const timeStr = formatMsgTime(m.createdAt);
  const secBadge = m.isSecret ? `<span class="badge badge-secret">🔒 GM비밀</span>` : '';
  const roleBadge = m.senderRole === 'gm' && m.type !== 'system' ? `<span class="badge badge-neutral">GM</span>` : '';

  if (m.type === 'system') {
    return `<div class="chat-msg system"><div class="msg-text">${esc(m.text)}</div></div>`;
  }

  if (m.type === 'roll' || m.type === 'move') {
    const p = m.payload || {};
    const dw = p.dwOutcome;
    const tierClass = dw ? `outcome-${dw.tier}` : '';
    const badgeHtml = dw
      ? `<span class="badge ${dw.tier === 'success' ? 'badge-success' : dw.tier === 'partial' ? 'badge-warning' : 'badge-danger'}">${esc(dw.label)}</span>`
      : p.d20Tag === 'nat20'
        ? `<span class="badge badge-success">대성공 (Nat 20)</span>`
        : p.d20Tag === 'nat1'
          ? `<span class="badge badge-danger">대실패 (Nat 1)</span>`
          : '';

    const title = p.moveName ? `${p.moveName} (${p.statKey || ''})` : (p.label || p.expression || '주사위');
    const showXpBtn = dw?.tier === 'miss' && m.senderUid === currentUid();

    return `
      <div class="chat-msg ${tierClass} ${m.isSecret ? 'secret' : ''}">
        <div class="msg-meta">
          <span class="msg-sender">${esc(m.senderName)} ${roleBadge} ${secBadge}</span>
          <span class="msg-time">${esc(timeStr)}</span>
        </div>
        <div class="roll-card-head">
          <span class="roll-title">${esc(title)}</span>
          ${badgeHtml}
        </div>
        <div class="roll-total-row">
          <span class="roll-breakdown">${esc(p.breakdown || m.text)}</span>
          <span class="roll-total">${esc(p.total ?? '')}</span>
        </div>
        ${p.outcomeText ? `<div class="roll-outcome-text">${esc(p.outcomeText)}</div>` : ''}
        ${showXpBtn ? `
          <div class="roll-xp-bar">
            <span>실패! GM 액션 발동 · 경험치 +1</span>
            <button type="button" class="btn btn-sm" data-grant-xp="1">내 시트 XP +1</button>
          </div>
        ` : ''}
      </div>
    `;
  }

  if (m.type === 'damage') {
    const targetMon = roomState.isGm && m.senderRole === 'player' && m.payload?.calc && m.payload?.targetId
      ? roomState.monsters.find((mon) => mon.id === m.payload.targetId)
      : null;
    const alreadyApplied = appliedDamageMsgIds.has(m.id);
    const gmApplyHtml = targetMon ? `
      <div class="roll-xp-bar">
        <span>${esc(targetMon.name)} 현재 HP ${esc(targetMon.hp)}/${esc(targetMon.maxHp)}</span>
        <button type="button" class="btn btn-sm btn-danger" data-gm-apply-dmg="${esc(m.id)}" ${alreadyApplied ? 'disabled' : ''}>
          ${alreadyApplied ? '적용 완료' : 'GM: 피해 적용'}
        </button>
      </div>
    ` : '';
    return `
      <div class="chat-msg damage ${m.isSecret ? 'secret' : ''}">
        <div class="msg-meta">
          <span class="msg-sender">${esc(m.senderName)} ${secBadge}</span>
          <span class="msg-time">${esc(timeStr)}</span>
        </div>
        <div class="msg-text">${esc(m.text)}</div>
        ${gmApplyHtml}
      </div>
    `;
  }

  return `
    <div class="chat-msg ${m.isSecret ? 'secret' : ''}">
      <div class="msg-meta">
        <span class="msg-sender">${esc(m.senderName)} ${roleBadge} ${secBadge}</span>
        <span class="msg-time">${esc(timeStr)}</span>
      </div>
      <div class="msg-text">${esc(m.text)}</div>
    </div>
  `;
}

function showEphemeralRollInChat(m) {
  const host = document.getElementById('chatEphemeralRolls');
  if (!host || rightTab !== 'chat') return;
  const wrap = document.createElement('div');
  wrap.className = 'ephemeral-roll-card';
  wrap.title = '클릭하면 판정 기록 탭으로 이동합니다';
  const p = m.payload || {};
  const title = p.moveName ? `${p.moveName}` : (p.label || p.expression || (m.type === 'damage' ? '피해' : '판정'));
  const badge = p.dwOutcome ? esc(p.dwOutcome.label) : (p.total !== undefined ? `${esc(p.total)}` : '');
  wrap.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; font-size:12px;">
      <span><strong>${esc(m.senderName)}</strong> · ${esc(title)}</span>
      <span class="badge badge-gold">${badge}</span>
    </div>
    <div style="font-size:11px; color:var(--text-muted); margin-top:2px;">${esc((p.breakdown || m.text || '').slice(0, 70))}</div>
    <div class="ephemeral-roll-bar"></div>
  `;
  wrap.addEventListener('click', () => switchRightTab('rolls'));
  host.appendChild(wrap);
  while (host.children.length > 3) host.firstElementChild?.remove();
  setTimeout(() => {
    wrap.classList.add('fading');
    setTimeout(() => wrap.remove(), 460);
  }, 6000);
}

function renderChatLog() {
  const chatEl = document.getElementById('chatLog');
  const rollEl = document.getElementById('rollLog');
  const countBadge = document.getElementById('rollCountBadge');
  const visibleMsgs = (roomState.messages || []).filter((m) => !String(m.text || '').startsWith('📍PING|'));
  const chatMsgs = visibleMsgs.filter((m) => m.type !== 'roll' && m.type !== 'move' && m.type !== 'damage');
  const rollMsgs = visibleMsgs.filter((m) => m.type === 'roll' || m.type === 'move' || m.type === 'damage');

  if (countBadge) countBadge.textContent = String(rollMsgs.length);

  if (chatEl) {
    chatEl.innerHTML = chatMsgs.length === 0
      ? `<div class="empty-state"><p>대화를 나누거나 <code>/r 2d6+2</code>로 주사위를 굴려보세요.</p></div>`
      : chatMsgs.map(buildMsgCardHtml).join('');
    chatEl.scrollTop = chatEl.scrollHeight;
  }

  if (rollEl) {
    rollEl.innerHTML = rollMsgs.length === 0
      ? `<div class="empty-state"><p>아직 판정 기록이 없습니다. 주사위를 굴리면 이곳에 영구 보존됩니다.</p></div>`
      : rollMsgs.map(buildMsgCardHtml).join('');
    rollEl.scrollTop = rollEl.scrollHeight;
  }

  [chatEl, rollEl].filter(Boolean).forEach((el) => {
    el.querySelectorAll('[data-grant-xp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const uid = currentUid();
        const myChar = roomState.characters.find((c) => c.ownerUid === uid);
        if (!myChar) return showToast('먼저 내 캐릭터 시트를 만들어주세요.');
        adapter.upsertCharacter({ ...myChar, xp: (Number(myChar.xp) || 0) + 1 }, false);
        showToast(`${myChar.name} XP +1 기록 완료!`);
      });
    });

    el.querySelectorAll('[data-gm-apply-dmg]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const msgId = btn.dataset.gmApplyDmg;
        if (appliedDamageMsgIds.has(msgId)) return;
        const msg = roomState.messages.find((x) => x.id === msgId);
        const calc = msg?.payload?.calc;
      const mon = msg?.payload?.targetId ? roomState.monsters.find((x) => x.id === msg.payload.targetId) : null;
      if (!msg || !calc || !mon) return showToast('대상 몬스터를 찾을 수 없습니다.');
      const liveCalc = calculateArmorDamage(mon, calc.rawDamage, calc.piercing, calc.ignoreArmor);
      appliedDamageMsgIds.add(msgId);
      btn.disabled = true;
      btn.textContent = '적용 완료';
      try {
        await adapter.applyMonsterDamage(mon.id, liveCalc.nextHp, {
          senderName: getMyNickname(),
          type: 'damage',
          text: `${mon.name} 피해 확정(${msg.senderName}): 원본 ${liveCalc.rawDamage} - 유효장갑 ${liveCalc.effectiveArmor}${liveCalc.ignoreArmor ? ' (장갑 무시)' : ` (장갑 ${liveCalc.armor}${liveCalc.piercing ? ` - 관통 ${liveCalc.piercing}` : ''})`} = 최종 ${liveCalc.finalDamage} 피해 (HP ${liveCalc.prevHp} → ${liveCalc.nextHp}/${liveCalc.maxHp})`,
          isSecret: false,
          payload: { calc: liveCalc },
        });
      } catch (err) {
        appliedDamageMsgIds.delete(msgId);
        btn.disabled = false;
        btn.textContent = 'GM: 피해 적용';
        showToast(`피해 적용 실패: ${err.message}`);
      }
      });
    });
  });
}

function renderRulesReference(containerEl) {
  if (!containerEl || !rulesData) return;
  const tabDefs = [
    ['basicMoves', '액션'],
    ['classes', '직업'],
    ['monsters', '몬스터'],
    ['items', '장비'],
  ];

  const q = rulesSearchText.trim().toLowerCase();
  const list = rulesData[rulesFilterTab] || [];
  const filtered = list.filter((it) => {
    if (!q) return true;
    return JSON.stringify(it).toLowerCase().includes(q);
  });

  containerEl.innerHTML = `
    <div class="rules-root">
      <div class="subtabs" style="border-radius:var(--radius-sm); border:1px solid var(--border); overflow:hidden;">
        ${tabDefs.map(([k, lbl]) => `<button type="button" class="subtab-btn ${rulesFilterTab === k ? 'active' : ''}" data-rf-tab="${k}">${lbl}</button>`).join('')}
      </div>
      <input type="search" id="rulesSearchInput" class="input-sm" placeholder="검색..." value="${esc(rulesSearchText)}" />

      <div style="display:flex; flex-direction:column; gap:7px;">
        ${filtered.map((it) => {
          if (rulesFilterTab === 'basicMoves') {
            const isChoice = it.stat === 'CHOICE';
            const mvDrag = JSON.stringify({ kind: 'rulesMove', moveId: it.id, moveName: it.name, statKey: isChoice ? 'DEX' : (it.stat || 'STR'), label: it.name, expression: '2d6' });
            const myChar = getMyActiveCharacter();
            const showChoice = isChoice && rulesChoiceOpenId === it.id;
            return `<div class="rules-item">
              <div class="rules-item-title">
                <span>${esc(it.name)}</span>
                <button type="button" class="btn btn-sm" ${isChoice ? '' : `draggable="true" data-drag-roll='${esc(mvDrag)}'`} data-rf-roll="${esc(it.id)}" title="${isChoice ? '클릭하여 6대 능력치 선택' : '클릭 판정 · 드래그 → 매크로/보정'}">${isChoice ? '능력치 선택' : `${esc(it.stat)} 굴림`}</button>
              </div>
              <div class="rules-item-body">${esc(it.trigger)}</div>
              ${showChoice ? `
                <div class="stat-choice-row" style="margin:6px 0;">
                  ${STAT_KEYS.map((sk) => {
                    const skMod = myChar ? dwStatModifier(myChar.stats?.[sk] ?? 10) : 0;
                    const chDrag = JSON.stringify({ kind: 'rulesMove', moveId: it.id, moveName: it.name, statKey: sk, label: `${it.name} (${sk})`, expression: `2d6${formatSigned(skMod)}` });
                    return `<button type="button" class="btn btn-sm stat-choice-btn" draggable="true" data-drag-roll='${esc(chDrag)}' data-rf-choice-mv="${esc(it.id)}" data-rf-choice-stat="${sk}" title="${esc(sk)} 판정 (드래그 → 매크로/보정)">${sk} ${formatSigned(skMod)}</button>`;
                  }).join('')}
                </div>
              ` : ''}
              <div class="rules-outcomes">
                <div><strong>10+:</strong> ${esc(it.outcomes?.success_10 || '')}</div>
                <div><strong>7-9:</strong> ${esc(it.outcomes?.partial_7_9 || '')}</div>
                <div><strong>6-:</strong> ${esc(it.outcomes?.miss_6 || '')}</div>
              </div>
            </div>`;
          }
          if (rulesFilterTab === 'classes') {
            return `<div class="rules-item">
              <div class="rules-item-title"><span>${esc(it.name)}</span><span class="tiny-tag">HP ${it.base_hp}+CON · ${esc(it.damage_die)}</span></div>
              <div class="rules-item-body">기본 하중 ${it.base_load} · 시작 액션 ${(it.starting_moves || []).length}개 · 고급 액션 ${(it.advanced_moves || []).length}개</div>
            </div>`;
          }
          if (rulesFilterTab === 'monsters') {
            return `<div class="rules-item">
              <div class="rules-item-title"><span>${esc(it.name)}</span><span class="tiny-tag">HP ${it.hp} / 장갑 ${it.armor} / ${esc(it.damage_die)}</span></div>
              <div class="rules-item-body">${esc(it.description || it.instinct || '')}</div>
              <div class="tag-row">${(it.tags || []).map((t) => `<span class="tiny-tag">${esc(t)}</span>`).join('')}</div>
            </div>`;
          }
          return `<div class="rules-item">
            <div class="rules-item-title"><span>${esc(it.name)}</span><span class="tiny-tag">무게 ${it.weight}</span></div>
            <div class="rules-item-body">장갑 +${it.armor_bonus || 0} · 피해 +${it.damage_bonus || 0} · ${esc((it.tags || []).join(', '))}</div>
          </div>`;
        }).join('')}
      </div>

      <div style="padding-top:8px; border-top:1px dashed var(--border);">
        <div class="muted-note" style="margin-bottom:5px;">커스텀 룰북 JSON 주입 (현재 탭 항목 교체 테스트)</div>
        <label class="btn btn-sm" style="cursor:pointer;">
          JSON 파일 불러오기
          <input type="file" id="rulesJsonUpload" accept="application/json" hidden />
        </label>
      </div>
    </div>
  `;

  containerEl.querySelectorAll('[data-rf-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      rulesFilterTab = btn.dataset.rfTab;
      rulesChoiceOpenId = null;
      renderRulesReference(containerEl);
    });
  });
  containerEl.querySelectorAll('[data-rf-roll]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mv = (rulesData?.basicMoves || []).find((m) => m.id === btn.dataset.rfRoll);
      if (!mv) return;
      if (mv.stat === 'CHOICE') {
        rulesChoiceOpenId = rulesChoiceOpenId === mv.id ? null : mv.id;
        renderRulesReference(containerEl);
        return;
      }
      rulesChoiceOpenId = null;
      executeRollPayload({ kind: 'rulesMove', moveId: mv.id, moveName: mv.name, statKey: mv.stat || 'STR', label: mv.name, expression: '2d6' }, 0);
    });
  });
  containerEl.querySelectorAll('[data-rf-choice-mv]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mv = (rulesData?.basicMoves || []).find((m) => m.id === btn.dataset.rfChoiceMv);
      if (!mv) return;
      const sk = btn.dataset.rfChoiceStat || 'STR';
      rulesChoiceOpenId = null;
      renderRulesReference(containerEl);
      executeRollPayload({ kind: 'rulesMove', moveId: mv.id, moveName: mv.name, statKey: sk, label: `${mv.name} (${sk})`, expression: '2d6' }, 0);
    });
  });
  containerEl.querySelector('#rulesSearchInput')?.addEventListener('input', (e) => {
    rulesSearchText = e.target.value;
    renderRulesReference(containerEl);
    const inp = containerEl.querySelector('#rulesSearchInput');
    inp?.focus();
    inp?.setSelectionRange(rulesSearchText.length, rulesSearchText.length);
  });
  containerEl.querySelector('#rulesJsonUpload')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      applyCustomJsonOverride(rulesFilterTab, parsed);
      rulesData = rebuildRulesetIndexes(rulesData);
      renderLeftPane();
      showToast(`${rulesFilterTab} 데이터를 교체했습니다 (${parsed.length}개).`);
    } catch (err) {
      showToast(`JSON 적용 실패: ${err.message}`);
    }
    e.target.value = '';
  });
}

function renderLeftPane() {
  if (!rulesData) return;

  if (leftTab === 'sheet') {
    renderCharacterSheet(document.getElementById('leftTabSheet'), {
      characters: roomState.characters,
      currentUid: currentUid(),
      isGm: roomState.isGm,
      selectedCharId,
      rulesData,
      targetMonster: getTargetMonster(),
      onSelectChar(id) {
        selectedCharId = id;
        renderLeftPane();
      },
      async onCreateChar() {
        const ch = createDefaultCharacter(currentUid(), getMyNickname(), rulesData);
        if (roomState.characters.some((c) => c.id === ch.id)) {
          ch.id = `char_${currentUid()}_${Date.now()}`;
        }
        selectedCharId = ch.id;
        await adapter.upsertCharacter(ch, false);
        showToast('새 캐릭터 시트를 생성했습니다.');
      },
      async onSaveChar(updated, syncTokenHp) {
        await adapter.upsertCharacter(updated, syncTokenHp);
      },
      onOpenBag(char) {
        openBagModal(char);
      },
      async onPlaceToken(char) {
        const existing = roomState.tokens.find((t) => t.kind === 'pc' && t.linkedId === char.id);
        if (existing) {
          showToast('이미 맵에 배치된 토큰입니다. 드래그해 이동하세요.');
          return;
        }
        const center = vttCanvas?.getViewportCenterWorld() || { x: 400, y: 300 };
        await adapter.upsertToken({
          mapId: getActiveMap().id,
          kind: 'pc',
          name: char.name,
          ownerUid: char.ownerUid,
          linkedId: char.id,
          imageUrl: char.imageUrl || '',
          color: '#3b82f6',
          x: center.x,
          y: center.y,
          hp: char.hp,
          maxHp: char.maxHp,
          size: 1,
        });
        showToast(`"${char.name}" 토큰을 맵에 배치했습니다.`);
      },
      async onStatRoll(char, statKey, mod) {
        const condInfo = getCharConditionMod(char, statKey);
        const totalMod = mod + condInfo.bonus;
        const expr = `2d6${formatSigned(totalMod)}`;
        const note = condInfo.note ? ` [${condInfo.note}]` : '';
        await performRoll(expr, `${char.name} · ${statKey} 판정${note}`, secretRollMode, { dwCheck: true, statKey });
      },
      async onMoveRoll(char, move, statKey, mod) {
        const condInfo = getCharConditionMod(char, statKey);
        const totalMod = mod + condInfo.bonus;
        const expr = `2d6${formatSigned(totalMod)}`;
        try {
          const result = rollExpression(expr, { ruleset: 'dungeon_world', dwCheck: true });
          const breakdown = formatRollBreakdown(result);
          const outcomes = move.outcomes || {};
          const outcomeText = result.dwOutcome.tier === 'success'
            ? outcomes.success_10
            : result.dwOutcome.tier === 'partial'
              ? outcomes.partial_7_9
              : outcomes.miss_6;
          const note = condInfo.note ? ` [${condInfo.note}]` : '';

          await adapter.sendMessage({
            senderName: getMyNickname(),
            type: 'move',
            text: `${char.name} · ${move.name} (${statKey})${note} → ${breakdown}`,
            isSecret: secretRollMode,
            payload: {
              expression: result.expression,
              total: result.total,
              breakdown,
              moveName: `${char.name} · ${move.name}${note}`.slice(0, 80),
              statKey,
              dwOutcome: result.dwOutcome,
              outcomeText: outcomeText || '',
            },
          });
        } catch (err) {
          showToast(err.message);
        }
      },
      async onDamageRoll(char, expr, piercing, targetMon) {
        await executeCharacterDamageRoll(char, expr, piercing, targetMon, '');
      },
    });
  } else if (leftTab === 'monsters') {
    renderMonsterTracker(document.getElementById('leftTabMonsters'), {
      monsters: roomState.monsters,
      rulesData,
      isGm: roomState.isGm,
      targetMonsterId,
      onSelectTarget(id) {
        targetMonsterId = id;
        renderChatTargetBadge();
        renderLeftPane();
        vttCanvas?.setState({ targetTokenId: getTargetTokenId() });
      },
      onSpawnCodexMonster(codexMon) {
        spawnMonsterAndToken(codexMon);
      },
      onOpenCustomMonsterModal() {
        openModal('customMonsterModal');
      },
      async onApplyDamage(mon, calc) {
        await adapter.applyMonsterDamage(mon.id, calc.nextHp, {
          senderName: getMyNickname(),
          type: 'damage',
          text: `${mon.name} 피해 적용: 원본 ${calc.rawDamage} - 유효장갑 ${calc.effectiveArmor}${calc.ignoreArmor ? ' (장갑 무시)' : ` (장갑 ${calc.armor}${calc.piercing ? ` - 관통 ${calc.piercing}` : ''})`} = 최종 ${calc.finalDamage} 피해 (HP ${calc.prevHp} → ${calc.nextHp}/${calc.maxHp})`,
          isSecret: false,
          payload: { calc },
        });
      },
      async onHealMonster(mon, amt) {
        const nextHp = Math.min(mon.maxHp, (Number(mon.hp) || 0) + amt);
        await adapter.applyMonsterDamage(mon.id, nextHp, {
          senderName: getMyNickname(),
          type: 'damage',
          text: `${mon.name} HP 회복 (+${amt}) → ${nextHp}/${mon.maxHp}`,
          isSecret: false,
          payload: {},
        });
      },
      onRollMonsterDamage(mon, pierce) {
        performRoll(mon.damageDie || '1d6', `${mon.name} 피해${pierce ? ` (관통 ${pierce})` : ''}`, secretRollMode, { dwCheck: false });
      },
      onPostMonsterMove(mon, moveText) {
        adapter.sendMessage({
          senderName: mon.name,
          type: 'chat',
          text: `[몬스터 액션] ${moveText}`,
          isSecret: false,
          payload: {},
        });
      },
      async onUpdateMonster(updatedMon) {
        if (!roomState.isGm) return;
        await adapter.upsertMonster(updatedMon, true);
        showToast(`${updatedMon.name} 수치 업데이트 (HP ${updatedMon.hp}/${updatedMon.maxHp} · 장갑 ${updatedMon.armor})`);
      },
      onDeleteMonster(mon) {
        if (targetMonsterId === mon.id) targetMonsterId = null;
        adapter.deleteMonster(mon.id);
      },
    });
  } else if (leftTab === 'npcs' && roomState.isGm) {
    renderNpcTab(document.getElementById('leftTabNpcs'));
  } else {
    renderRulesReference(document.getElementById('leftTabRules'));
  }
}

function renderSelectedTokenBar() {
  const bar = document.getElementById('selectedTokenBar');
  const txt = document.getElementById('selectedTokenText');
  const delBtn = document.getElementById('deleteSelectedTokenBtn');
  const tok = roomState.tokens.find((t) => t.id === selectedTokenId);
  if (!tok) {
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');
  txt.textContent = `${tok.name}${tok.maxHp > 0 ? ` · HP ${tok.hp}/${tok.maxHp}` : ''}`;
  const canDel = roomState.isGm || (tok.kind === 'pc' && tok.ownerUid === currentUid());
  delBtn.classList.toggle('hidden', !canDel);
}

function renderChatTargetBadge() {
  const badge = document.getElementById('chatTargetBadge');
  const target = getTargetMonster();
  if (target) {
    badge.textContent = `타겟: ${target.name}`;
    badge.className = 'badge badge-danger';
  } else {
    badge.textContent = '타겟 없음';
    badge.className = 'badge badge-neutral';
  }
}

function renderMapToolbar() {
  const sel = document.getElementById('mapSelect');
  const active = getActiveMap();
  sel.innerHTML = (roomState.maps.length ? roomState.maps : [active]).map((m) =>
    `<option value="${esc(m.id)}" ${m.id === active.id ? 'selected' : ''}>${esc(m.name)}</option>`
  ).join('');
  sel.disabled = !roomState.isGm;

  document.querySelectorAll('.gm-only').forEach((el) => el.classList.toggle('hidden', !roomState.isGm));
}

function renderSessionInfo() {
  const s = roomState.session;
  if (!s) return;
  document.getElementById('topbarTitle').textContent = s.title || s.code;
  document.getElementById('topbarCodeBtn').textContent = s.code || s.id;
  document.getElementById('topbarRoleBadge').textContent = roomState.isGm ? 'GM' : '플레이어';

  const impactBtn = document.getElementById('impactModeBtn');
  if (impactBtn) {
    const mode = getImpactMode();
    impactBtn.textContent = mode === 'strong' ? '🎬 강 임팩트' : (mode === 'on' ? '⚡ 임팩트 ON' : '임팩트 OFF');
    impactBtn.classList.toggle('btn-impact-on', mode === 'on');
    impactBtn.classList.toggle('btn-impact-strong', mode === 'strong');
  }

  document.getElementById('mobInfoTitle').textContent = s.title || s.code;
  document.getElementById('mobInfoCode').textContent = s.code || s.id;
  document.getElementById('mobMemberList').innerHTML = (roomState.members || []).map((m) => `
    <div class="member-row">
      <span>${esc(m.nickname || '익명')}</span>
      <span class="badge ${m.role === 'gm' ? 'badge-warning' : 'badge-neutral'}">${m.role === 'gm' ? 'GM' : '플레이어'}</span>
    </div>
  `).join('');
}

function resolveRollActor(msg) {
  const activeMapId = getActiveMap()?.id;
  const allTokens = roomState.tokens || [];
  const activeTokens = allTokens.filter((t) => !t.mapId || t.mapId === activeMapId);
  const pickTok = (pred) => activeTokens.find(pred) || allTokens.find(pred) || null;

  const label = String(msg?.payload?.label || '');
  const matchedMon = (roomState.monsters || []).find(
    (mon) => mon.name === msg.senderName || (label && label.startsWith(mon.name))
  );
  if (matchedMon) {
    const monTok = pickTok((t) => t.kind === 'monster' && (t.linkedId === matchedMon.id || t.name === matchedMon.name));
    return { kind: 'monster', name: matchedMon.name, imageUrl: monTok?.imageUrl || '', tokenId: monTok?.id || null };
  }
  const matchedChar = (roomState.characters || []).find((c) => c.ownerUid === msg.senderUid);
  if (matchedChar) {
    const pcTok = pickTok((t) => t.kind === 'pc' && t.linkedId === matchedChar.id)
      || pickTok((t) => t.kind === 'pc' && t.ownerUid === msg.senderUid)
      || pickTok((t) => t.name === matchedChar.name || t.name === msg.senderName);
    return {
      kind: 'pc',
      name: matchedChar.name || msg.senderName || '모험가',
      imageUrl: matchedChar.imageUrl || pcTok?.imageUrl || '',
      tokenId: pcTok?.id || null,
    };
  }
  const fallbackTok = pickTok((t) => t.ownerUid === msg.senderUid)
    || pickTok((t) => t.name === msg.senderName)
    || (activeTokens.length === 1 ? activeTokens[0] : null);
  return {
    kind: fallbackTok?.kind === 'monster' ? 'monster' : (msg.senderRole === 'gm' ? 'gm' : 'pc'),
    name: msg.senderName || '모험가',
    imageUrl: fallbackTok?.imageUrl || '',
    tokenId: fallbackTok?.id || null,
  };
}

function processIncomingMessageEffects(messages = []) {
  if (!messagesHydrated) {
    for (const m of messages) {
      if (m.id) seenMessageIds.add(m.id);
    }
    if (messages.length > 0 || roomState.session) {
      messagesHydrated = true;
    }
    return;
  }
  const impactMode = getImpactMode();
  for (const m of messages) {
    if (!m.id || seenMessageIds.has(m.id)) continue;
    seenMessageIds.add(m.id);

    // Handle real-time Map Ping transport message
    const txt = String(m.text || '');
    if (txt.startsWith('📍PING|')) {
      const parts = txt.split('|');
      const px = Number(parts[1]) || 0;
      const py = Number(parts[2]) || 0;
      const col = parts[3] || '#f6cf6b';
      const sender = parts[4] || m.senderName || '';
      const pingMapId = parts[5] || '';
      if (m.senderUid !== currentUid() && (!pingMapId || pingMapId === getActiveMap()?.id)) {
        vttCanvas?.triggerPing(px, py, col, sender);
        playPingSound();
      }
      continue;
    }

    if (m.type === 'roll' || m.type === 'move') {
      showEphemeralRollInChat(m);
      const actor = resolveRollActor(m);
      const theme = resolveRollTheme(m, actor);
      const cutscenePref = getCutscenePref();
      const shouldPlayCutscene = impactMode !== 'off'
        && cutscenePref !== 'off'
        && (cutscenePref === 'all' || isImportantRoll(m));
      if (shouldPlayCutscene) {
        enqueueImpactRoll(m, actor, {
          mode: impactMode,
          onComplete({ tokenId, isCrit, isCombat, isMonster, themeKey }) {
            if (!tokenId) return;
            const tk = themeKey || theme.key;
            const kind = isCrit ? 'critical' : (isCombat ? 'combat' : 'success');
            vttCanvas?.triggerTokenEffect(tokenId, {
              kind,
              isMonster,
              themeKey: tk,
              duration: isCrit ? 2400 : (isCombat ? 1900 : 1600),
            });
            triggerBattleConvergence(tokenId, { isCrit, isCombat, isMonster, themeKey: tk });
            playTokenAscendSound(isMonster, tk, isCrit);
          },
        });
      } else {
        playMessageRollSound(m, actor);
        const isCrit = m.payload?.d20Tag === 'nat20' || (m.payload?.dwOutcome?.tier === 'success' && Number(m.payload?.total) >= 12);
        const isMonster = actor.kind === 'monster' || theme.key === 'MONSTER';
        if (actor.tokenId) {
          setTimeout(() => {
            vttCanvas?.triggerTokenEffect(actor.tokenId, {
              kind: isCrit ? 'critical' : 'success',
              isMonster,
              themeKey: theme.key,
              duration: isCrit ? 1900 : 1300,
            });
          }, 220);
          if (!document.getElementById('battleOverlay')?.classList.contains('hidden')) {
            triggerBattleConvergence(actor.tokenId, { isCrit, isCombat: false, isMonster, themeKey: theme.key });
            playTokenAscendSound(isMonster, theme.key, isCrit);
          }
        }
      }
    } else if (m.type === 'damage') {
      showEphemeralRollInChat(m);
      const actor = resolveRollActor(m);
      const theme = resolveRollTheme(m, actor);
      playMessageRollSound(m, actor);
      if (!document.getElementById('battleOverlay')?.classList.contains('hidden') && actor.tokenId) {
        triggerBattleConvergence(actor.tokenId, { isCrit: false, isCombat: true, isMonster: actor.kind === 'monster', themeKey: theme.key });
        playTokenAscendSound(actor.kind === 'monster', theme.key, false);
      }
    }
  }
}

function syncCanvasState() {
  vttCanvas?.setState({
    map: getActiveMap(),
    tokens: roomState.tokens,
    currentUid: currentUid(),
    isGm: roomState.isGm,
    role: roomState.isGm ? 'gm' : 'player',
    selectedTokenId,
    targetTokenId: getTargetTokenId(),
    snapToGrid,
    theme,
  });
}

function renderGmReconBar() {
  const bar = document.getElementById('gmReconBar');
  const txt = document.getElementById('gmReconText');
  if (!bar || !txt) return;
  if (!roomState.isGm) {
    bar.classList.add('hidden');
    return;
  }
  const activeId = roomState.session?.activeMapId;
  const viewMap = getActiveMap();
  if (!gmViewMapId || gmViewMapId === activeId || viewMap?.id === activeId) {
    bar.classList.add('hidden');
    return;
  }
  const realMap = roomState.maps.find((m) => m.id === activeId);
  txt.textContent = `👁 정찰 중: ${viewMap?.name || ''} (플레이어 위치: ${realMap?.name || '기본 맵'})`;
  bar.classList.remove('hidden');
}

function onRoomUpdate(nextState) {
  const prevMaps = roomState.maps || [];
  roomState = nextState;
  if (!roomState.session) {
    showLobbyView();
    return;
  }
  if (!roomState.isGm && (leftTab === 'monsters' || leftTab === 'npcs')) {
    leftTab = 'sheet';
  }
  const nextActiveMapId = roomState.session.activeMapId || null;
  if (roomState.isGm && !gmViewMapId && nextActiveMapId) {
    gmViewMapId = nextActiveMapId;
  }

  let deferCanvasSync = false;
  if (!roomState.isGm && lastSeenActiveMapId && nextActiveMapId && lastSeenActiveMapId !== nextActiveMapId) {
    const oldMap = prevMaps.find((m) => m.id === lastSeenActiveMapId) || roomState.maps.find((m) => m.id === lastSeenActiveMapId);
    const newMap = roomState.maps.find((m) => m.id === nextActiveMapId);
    const linkingPortal = (Array.isArray(oldMap?.portals) ? oldMap.portals : []).find(
      (pt) => pt.kind === 'map' && pt.targetMapId === nextActiveMapId
    );
    deferCanvasSync = true;
    closeSceneOverlay();
    closeTokenQuickPopover();
    if (linkingPortal) {
      const sp = vttCanvas?.worldToScreen(Number(linkingPortal.x) || 0, Number(linkingPortal.y) || 0);
      playPortalDive(sp?.x, sp?.y, linkingPortal.icon || '🚪', () => syncCanvasState());
    } else {
      playMapSwipe(newMap?.name || '', () => syncCanvasState());
    }
  }
  lastSeenActiveMapId = nextActiveMapId;

  const macroKey = roomState.session.code || roomState.session.id || 'default';
  if (macroKey !== lastMacroSessionKey) {
    lastMacroSessionKey = macroKey;
    renderMacroBar();
  }

  renderSessionInfo();
  renderMapToolbar();
  renderGmReconBar();
  renderChatTargetBadge();
  renderSelectedTokenBar();
  renderChatLog();
  renderLeftPane();
  if (!document.getElementById('battleOverlay')?.classList.contains('hidden')) {
    renderBattleArena(false);
  }
  processIncomingMessageEffects(roomState.messages);
  if (!deferCanvasSync) {
    syncCanvasState();
  }
}

// ============================================================================
// BOOTSTRAP
// ============================================================================
async function bootstrap() {
  applyTheme(theme);
  refreshSoundBtn();
  refreshCutsceneFilterBtn();
  initRollDragSystem();
  renderMacroBar();

  const savedNick = localStorage.getItem(NICK_KEY) || '';
  if (savedNick) {
    document.getElementById('createNickInput').value = savedNick;
    document.getElementById('joinNickInput').value = savedNick;
  }

  try {
    rulesData = await loadRuleset('dungeon_world');
  } catch (err) {
    showToast(`룰북 로딩 오류: ${err.message}`, 4000);
    rulesData = { rulesetId: 'dungeon_world', basicMoves: [], classes: [], monsters: [], items: [], itemsById: {}, classesById: {}, monstersById: {} };
  }

  // Handle invite query params (?join=DW-1234 or ?p2p=DW-1234)
  const params = new URLSearchParams(window.location.search);
  const joinCloud = params.get('join');
  const joinP2p = params.get('p2p');
  if (joinCloud) {
    setConnectionMode('firebase');
    document.getElementById('joinCodeInput').value = joinCloud.toUpperCase();
  } else if (joinP2p) {
    setConnectionMode('p2p');
    document.getElementById('joinCodeInput').value = joinP2p.toUpperCase();
  } else {
    setConnectionMode(connMode);
  }

  // Initialize Firebase auth listener in background without blocking P2P lobby
  fbAdapter.initAuthListener((user) => {
    fbUser = user;
    if (connMode === 'firebase') {
      refreshCloudAuthUI();
      refreshSessionHistory();
    }
  }).catch(() => {});
}

bootstrap();

// ============================================================================
// DRAGGABLE LEFT / RIGHT PANE RESIZERS (PERSISTED IN LOCALSTORAGE)
// ============================================================================
(function initPaneResizers() {
  const ws = document.getElementById('workspaceGrid');
  const resL = document.getElementById('resizerLeft');
  const resR = document.getElementById('resizerRight');
  if (!ws || !resL || !resR) return;

  const savedL = Number(localStorage.getItem('vtt_left_pane_w'));
  const savedR = Number(localStorage.getItem('vtt_right_pane_w'));
  if (savedL >= 220 && savedL <= 540) ws.style.setProperty('--left-pane-w', `${savedL}px`);
  if (savedR >= 240 && savedR <= 560) ws.style.setProperty('--right-pane-w', `${savedR}px`);

  function bindResizer(handle, side) {
    handle.addEventListener('pointerdown', (e) => {
      if (window.innerWidth < 1024) return;
      e.preventDefault();
      handle.setPointerCapture?.(e.pointerId);
      handle.classList.add('dragging');
      const startX = e.clientX;
      const startW = side === 'left'
        ? document.getElementById('paneLeft').getBoundingClientRect().width
        : document.querySelector('.pane-right').getBoundingClientRect().width;

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const nextW = side === 'left'
          ? Math.max(220, Math.min(540, Math.round(startW + dx)))
          : Math.max(240, Math.min(560, Math.round(startW - dx)));
        ws.style.setProperty(side === 'left' ? '--left-pane-w' : '--right-pane-w', `${nextW}px`);
        vttCanvas?.resize?.();
      };
      const onUp = () => {
        handle.classList.remove('dragging');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        const cur = ws.style.getPropertyValue(side === 'left' ? '--left-pane-w' : '--right-pane-w');
        const num = parseInt(cur, 10);
        if (Number.isFinite(num)) {
          try {
            localStorage.setItem(side === 'left' ? 'vtt_left_pane_w' : 'vtt_right_pane_w', String(num));
          } catch {}
        }
        vttCanvas?.resize?.();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  }

  bindResizer(resL, 'left');
  bindResizer(resR, 'right');
})();

// ============================================================================
// TOKEN QUICK ACTION POPOVER (HP / GOLD / BAG DIRECTLY BELOW TOKEN)
// ============================================================================
let quickPopoverTokenId = null;

function closeTokenQuickPopover() {
  quickPopoverTokenId = null;
  document.getElementById('tokenQuickPopover')?.classList.add('hidden');
}

function getLinkedCharForToken(tok) {
  if (!tok) return null;
  if (tok.linkedId) {
    const byId = roomState.characters.find((c) => c.id === tok.linkedId);
    if (byId) return byId;
  }
  if (tok.ownerUid) {
    return roomState.characters.find((c) => c.ownerUid === tok.ownerUid) || null;
  }
  return null;
}

let miniMenuSubMode = null; // null | 'hp' | 'gold' | 'cond'

function openTokenQuickPopover(tok, screenPos) {
  const pop = document.getElementById('tokenQuickPopover');
  const wrap = document.getElementById('canvasWrap');
  if (!pop || !wrap || !tok) return;

  // Toggle OFF when clicking the same token again
  if (quickPopoverTokenId === tok.id && !pop.classList.contains('hidden') && !miniMenuSubMode) {
    closeTokenQuickPopover();
    return;
  }
  if (quickPopoverTokenId !== tok.id) {
    miniMenuSubMode = null;
  }

  const canEdit = roomState.isGm || (tok.kind === 'pc' && tok.ownerUid && tok.ownerUid === currentUid());
  quickPopoverTokenId = tok.id;

  const renderMiniMenu = () => {
    const freshTok = roomState.tokens.find((t) => t.id === tok.id) || tok;
    const freshChar = freshTok.kind === 'pc' ? getLinkedCharForToken(freshTok) : null;
    const freshMon = freshTok.kind === 'monster' && freshTok.linkedId
      ? roomState.monsters.find((m) => m.id === freshTok.linkedId)
      : null;

    const hp = Number(freshChar ? freshChar.hp : (freshMon ? freshMon.hp : freshTok.hp)) || 0;
    const maxHp = Number(freshChar ? freshChar.maxHp : (freshMon ? freshMon.maxHp : freshTok.maxHp)) || 10;
    const maxInputHp = freshTok.kind === 'monster' ? 9999 : 999;
    const gold = freshChar ? (Number(freshChar.gold) || 0) : 0;
    const invCount = freshChar ? (freshChar.inventory || []).length : 0;
    const conds = Array.isArray(freshTok.conditions) ? freshTok.conditions : [];

    let editorHtml = '';
    if (miniMenuSubMode === 'hp' && canEdit) {
      editorHtml = `
        <div class="mini-tok-editor">
          <button type="button" data-hp-step="-5">−5</button>
          <button type="button" data-hp-step="-1">−1</button>
          <input type="number" id="miniHpInput" value="${hp}" min="0" max="${maxInputHp}" aria-label="HP 입력" />
          <span class="text-muted" style="font-size:12px; font-weight:800;">/${maxHp}</span>
          <button type="button" data-hp-step="1">+1</button>
          <button type="button" data-hp-step="5">+5</button>
        </div>
      `;
    } else if (miniMenuSubMode === 'gold' && freshChar && canEdit) {
      editorHtml = `
        <div class="mini-tok-editor">
          <button type="button" data-gold-step="-50">−50</button>
          <button type="button" data-gold-step="-10">−10</button>
          <input type="number" id="miniGoldInput" value="${gold}" min="0" max="9999999" aria-label="소지금 입력" />
          <span class="text-muted" style="font-size:12px; font-weight:800;">G</span>
          <button type="button" data-gold-step="10">+10</button>
          <button type="button" data-gold-step="50">+50</button>
        </div>
      `;
    } else if (miniMenuSubMode === 'cond') {
      editorHtml = `
        <div class="mini-cond-panel" role="group" aria-label="상태 이상 설정">
          ${STATUS_CONDITIONS.map((c) => {
            const active = conds.includes(c.key);
            const activeCls = active ? (c.mod > 0 ? 'active-pos' : 'active-neg') : '';
            return `<button type="button" class="cond-chip ${activeCls}" data-cond="${c.key}" title="${esc(c.desc)}" ${!canEdit ? 'disabled' : ''}>${esc(c.label)}</button>`;
          }).join('')}
        </div>
      `;
    }

    pop.innerHTML = `
      <div class="mini-tok-row">
        <button type="button" class="mini-tok hp ${miniMenuSubMode === 'hp' ? 'active' : ''}" id="miniTokHp" title="${canEdit ? 'HP 조절' : 'HP 확인 (읽기 전용)'}">
          <span class="mini-tok-icon">❤️</span>
          <span class="mini-tok-val">${hp}</span>
          <span class="mini-tok-sub">/${maxHp}</span>
        </button>
        <button type="button" class="mini-tok cond ${miniMenuSubMode === 'cond' ? 'active' : ''}" id="miniTokCond" title="${canEdit ? '상태 이상 / 버프 설정' : '상태 이상 확인 (읽기 전용)'}">
          <span class="mini-tok-icon">🌀</span>
          <span class="mini-tok-val">${conds.length}</span>
          <span class="mini-tok-sub">상태</span>
        </button>
        ${freshChar && canEdit ? `
          <button type="button" class="mini-tok gold ${miniMenuSubMode === 'gold' ? 'active' : ''}" id="miniTokGold" title="소지금 조절">
            <span class="mini-tok-icon">🪙</span>
            <span class="mini-tok-val">${gold}</span>
            <span class="mini-tok-sub">G</span>
          </button>
          <button type="button" class="mini-tok bag" id="miniTokBag" title="가방 열기">
            <span class="mini-tok-icon">🎒</span>
            <span class="mini-tok-val">${invCount}</span>
            <span class="mini-tok-sub">가방</span>
          </button>
        ` : ''}
        ${canEdit ? `
          <button type="button" class="mini-tok del" id="miniTokDel" title="토큰 삭제">
            <span class="mini-tok-icon">🗑</span>
            <span class="mini-tok-sub">삭제</span>
          </button>
        ` : ''}
      </div>
      ${editorHtml}
    `;

    pop.classList.remove('hidden');

    const rect = wrap.getBoundingClientRect();
    const estHalf = 148;
    const left = Math.max(estHalf, Math.min(rect.width - estHalf, Math.round(screenPos?.x || rect.width / 2)));
    const bottomReserve = miniMenuSubMode === 'cond' ? 195 : (miniMenuSubMode ? 128 : 76);
    const top = Math.max(12, Math.min(rect.height - bottomReserve, Math.round(screenPos?.y || rect.height / 2)));
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;

    pop.querySelector('#miniTokHp')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!canEdit) { showToast('본인 소유 토큰 또는 GM만 수정할 수 있습니다.'); return; }
      miniMenuSubMode = miniMenuSubMode === 'hp' ? null : 'hp';
      renderMiniMenu();
    });

    pop.querySelector('#miniTokCond')?.addEventListener('click', (e) => {
      e.stopPropagation();
      miniMenuSubMode = miniMenuSubMode === 'cond' ? null : 'cond';
      renderMiniMenu();
    });

    pop.querySelector('#miniTokGold')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!canEdit) { showToast('본인 소유 토큰 또는 GM만 수정할 수 있습니다.'); return; }
      miniMenuSubMode = miniMenuSubMode === 'gold' ? null : 'gold';
      renderMiniMenu();
    });

    pop.querySelector('#miniTokBag')?.addEventListener('click', (e) => {
      e.stopPropagation();
      closeTokenQuickPopover();
      if (freshChar && canEdit) openBagModal(freshChar);
    });

    pop.querySelector('#miniTokDel')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      closeTokenQuickPopover();
      pushUndo({ kind: 'deleteToken', token: structuredClone(freshTok) });
      await adapter.deleteToken(freshTok.id);
      showToast(`"${freshTok.name}" 토큰을 삭제했습니다. (Ctrl+Z로 복원)`);
    });

    pop.querySelectorAll('[data-cond]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!canEdit) return;
        const key = btn.dataset.cond;
        const curConds = Array.isArray(freshTok.conditions) ? [...freshTok.conditions] : [];
        const idx = curConds.indexOf(key);
        const nextConds = idx >= 0 ? curConds.filter((k) => k !== key) : [...curConds, key];
        freshTok.conditions = nextConds;
        syncCanvasState();
        renderMiniMenu();
        await adapter.upsertToken({ ...freshTok, conditions: nextConds });
        const def = STATUS_COND_MAP.get(key);
        if (def) showToast(`${freshTok.name}: ${def.label} ${idx >= 0 ? '해제' : '적용'} (${def.desc})`);
      });
    });

    const applyHp = async (nextVal) => {
      const clamped = Math.max(0, Math.min(maxHp, Math.round(Number(nextVal) || 0)));
      if (freshChar) await adapter.upsertCharacter({ ...freshChar, hp: clamped }, true);
      else if (freshMon) await adapter.upsertMonster({ ...freshMon, hp: clamped }, true);
      else await adapter.upsertToken({ ...freshTok, hp: clamped });
      renderMiniMenu();
    };
    pop.querySelectorAll('[data-hp-step]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        applyHp(hp + Number(btn.dataset.hpStep));
      });
    });
    pop.querySelector('#miniHpInput')?.addEventListener('change', (e) => applyHp(e.target.value));

    if (freshChar && canEdit) {
      const applyGold = async (nextVal) => {
        const g = Math.max(0, Math.round(Number(nextVal) || 0));
        await adapter.upsertCharacter({ ...freshChar, gold: g }, false);
        renderMiniMenu();
      };
      pop.querySelectorAll('[data-gold-step]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          applyGold(gold + Number(btn.dataset.goldStep));
        });
      });
      pop.querySelector('#miniGoldInput')?.addEventListener('change', (e) => applyGold(e.target.value));
    }
  };

  renderMiniMenu();
}

// ============================================================================
// SPATIAL 3D-STYLE BAG / INVENTORY MODAL (DRAG & DROP SLOT REARRANGEMENT)
// ============================================================================
let activeBagCharId = null;

function inferItemIcon(item) {
  const txt = `${item?.name || ''} ${(item?.tags || []).join(' ')}`.toLowerCase();
  if (/검|칼|도끼|창|활|단검|지팡이|무기|피해|근접|원거리/.test(txt)) return '⚔';
  if (/방패|갑옷|투구|장갑|사슬|판금/.test(txt)) return '🛡';
  if (/물약|포션|붕대|약초|치유/.test(txt)) return '🧪';
  if (/식량|빵|물|술|여관/.test(txt)) return '🍖';
  if (/횃불|등불|랜턴|불/.test(txt)) return '🔦';
  if (/책|주문|두루마리|마법|지도/.test(txt)) return '📜';
  if (/보석|반지|목걸이|금화|열쇠/.test(txt)) return '💎';
  return '🎒';
}

function openBagModal(char) {
  if (!char) return;
  activeBagCharId = char.id;
  renderBagModal();
  document.getElementById('bagModal')?.classList.remove('hidden');
}

function renderBagModal() {
  const char = roomState.characters.find((c) => c.id === activeBagCharId);
  if (!char) return;
  const canEdit = roomState.isGm || char.ownerUid === currentUid();
  const inv = Array.isArray(char.inventory) ? char.inventory : [];

  // Ensure every item has a unique slotIndex
  const used = new Set();
  const normalized = inv.map((item) => {
    let s = Number.isInteger(item.slotIndex) && item.slotIndex >= 0 && !used.has(item.slotIndex)
      ? item.slotIndex
      : 0;
    while (used.has(s)) s += 1;
    used.add(s);
    return { ...item, slotIndex: s };
  });

  const maxSlot = Math.max(15, ...normalized.map((it) => it.slotIndex));
  const totalSlots = Math.ceil((maxSlot + 1) / 4) * 4;
  const totalWeight = normalized.reduce((sum, it) => sum + (Number(it.weight) || 0), 0);
  const maxLoad = Number(char.maxLoad) || 10;

  document.getElementById('bagModalTitle').textContent = `${char.name}의 가방`;
  document.getElementById('bagMetaBar').innerHTML = `
    <span>하중: <strong class="${totalWeight > maxLoad ? 'text-danger' : ''}">${totalWeight} / ${maxLoad}</strong></span>
    <span>소지금: <strong style="color:var(--accent);">${Number(char.gold) || 0} G</strong></span>
    <span class="text-muted" style="font-size:11.5px;">아이템을 드래그하여 가방 내 위치를 자유롭게 바꾸세요</span>
  `;

  const slotMap = new Map(normalized.map((it) => [it.slotIndex, it]));
  const grid = document.getElementById('bagGrid');
  grid.innerHTML = Array.from({ length: totalSlots }, (_, idx) => {
    const it = slotMap.get(idx);
    if (!it) {
      return `<div class="bag-slot" data-slot="${idx}"></div>`;
    }
    const tags = Array.isArray(it.tags) ? it.tags.join(', ') : '';
    return `
      <div class="bag-slot" data-slot="${idx}">
        <div class="bag-item-card" draggable="${canEdit ? 'true' : 'false'}" data-item-slot="${idx}" title="${esc(tags)}">
          <div class="bag-item-top">
            <span class="bag-item-icon">${inferItemIcon(it)}</span>
            ${canEdit ? `<button type="button" class="bag-item-del" data-del-slot="${idx}" title="버리기">✕</button>` : ''}
          </div>
          <div class="bag-item-name">${esc(it.name)}</div>
          <div class="bag-item-foot">
            <span>무게 ${Number(it.weight) || 0}</span>
            <span>${esc(tags.slice(0, 10))}</span>
          </div>
        </div>
      </div>
    `;
  }).join('');

  // Drag & Drop slot rearrangement
  let dragFromSlot = null;
  grid.querySelectorAll('.bag-item-card').forEach((card) => {
    card.addEventListener('dragstart', (e) => {
      dragFromSlot = Number(card.dataset.itemSlot);
      card.classList.add('dragging');
      e.dataTransfer?.setData('text/plain', String(dragFromSlot));
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('dragging');
      grid.querySelectorAll('.bag-slot.drag-over').forEach((el) => el.classList.remove('drag-over'));
    });
  });

  grid.querySelectorAll('.bag-slot').forEach((slotEl) => {
    slotEl.addEventListener('dragover', (e) => {
      if (!canEdit) return;
      e.preventDefault();
      slotEl.classList.add('drag-over');
    });
    slotEl.addEventListener('dragleave', () => slotEl.classList.remove('drag-over'));
    slotEl.addEventListener('drop', async (e) => {
      if (!canEdit) return;
      e.preventDefault();
      slotEl.classList.remove('drag-over');
      const toSlot = Number(slotEl.dataset.slot);
      if (dragFromSlot === null || dragFromSlot === toSlot) return;

      const nextInv = normalized.map((it) => {
        if (it.slotIndex === dragFromSlot) return { ...it, slotIndex: toSlot };
        if (it.slotIndex === toSlot) return { ...it, slotIndex: dragFromSlot };
        return it;
      });
      await adapter.upsertCharacter({ ...char, inventory: nextInv }, false);
      renderBagModal();
    });
  });

  grid.querySelectorAll('[data-del-slot]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const s = Number(btn.dataset.delSlot);
      const nextInv = normalized.filter((it) => it.slotIndex !== s);
      await adapter.upsertCharacter({ ...char, inventory: nextInv }, false);
      renderBagModal();
    });
  });

  // Rulebook quick presets
  const presetRow = document.getElementById('bagPresetRow');
  const ruleItems = Array.isArray(rulesData?.items) ? rulesData.items.slice(0, 6) : [];
  presetRow.innerHTML = canEdit && ruleItems.length > 0
    ? ruleItems.map((ri) => `<button type="button" class="class-pick-chip" data-bag-preset="${esc(ri.id)}">+ ${esc(ri.name)}</button>`).join('')
    : '';
  presetRow.querySelectorAll('[data-bag-preset]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ri = ruleItems.find((x) => x.id === btn.dataset.bagPreset);
      if (!ri) return;
      const nextInv = [...normalized, {
        id: `${ri.id}_${Date.now()}`,
        name: ri.name,
        weight: Number(ri.weight) || 0,
        tags: Array.isArray(ri.tags) ? ri.tags : [],
        armorBonus: Number(ri.armor_bonus) || 0,
        damageBonus: Number(ri.damage_bonus) || 0,
        equipped: true,
      }];
      await adapter.upsertCharacter({ ...char, inventory: nextInv }, false);
      renderBagModal();
    });
  });
}

document.getElementById('bagAddItemBtn')?.addEventListener('click', async () => {
  const char = roomState.characters.find((c) => c.id === activeBagCharId);
  if (!char) return;
  const nameEl = document.getElementById('bagNewName');
  const weightEl = document.getElementById('bagNewWeight');
  const tagsEl = document.getElementById('bagNewTags');
  const name = nameEl.value.trim();
  if (!name) return;
  const tags = tagsEl.value.split(',').map((s) => s.trim()).filter(Boolean);
  const nextInv = [...(char.inventory || []), {
    id: `item_${Date.now()}`,
    name,
    weight: Math.max(0, Number(weightEl.value) || 0),
    tags,
    equipped: true,
  }];
  nameEl.value = '';
  tagsEl.value = '';
  await adapter.upsertCharacter({ ...char, inventory: nextInv }, false);
  renderBagModal();
});

// ============================================================================
// FREE-HIERARCHY MAP PORTALS, SITUATION SCENES (SHOP/FORGE) & BACK NAVIGATION
// ============================================================================
const mapHistoryStack = [];
let activeScenePortal = null;

function renderMapNavBar() {
  const bar = document.getElementById('mapNavBar');
  const crumbEl = document.getElementById('mapBreadcrumb');
  const backBtn = document.getElementById('mapBackBtn');
  if (!bar || !crumbEl || !backBtn) return;

  if (mapHistoryStack.length === 0) {
    bar.classList.add('hidden');
    return;
  }

  const curMap = getActiveMap();
  const prevId = mapHistoryStack[mapHistoryStack.length - 1];
  const prevMap = roomState.maps.find((m) => m.id === prevId);

  bar.classList.remove('hidden');
  backBtn.textContent = `← 이전: ${prevMap ? prevMap.name : '이전 맵'}`;

  const crumbs = mapHistoryStack.map((mid, idx) => {
    const m = roomState.maps.find((x) => x.id === mid);
    return `<button type="button" class="crumb-btn" data-crumb-idx="${idx}">${esc(m ? m.name : mid)}</button><span>›</span>`;
  }).join('');
  crumbEl.innerHTML = `${crumbs}<span class="crumb-current">${esc(curMap ? curMap.name : '')}</span>`;

  crumbEl.querySelectorAll('[data-crumb-idx]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const idx = Number(btn.dataset.crumbIdx);
      const targetId = mapHistoryStack[idx];
      mapHistoryStack.splice(idx);
      await navigateToMapId(targetId, false);
    });
  });
}

async function navigateToMapId(targetMapId, pushHistory = true, opts = {}) {
  if (!roomState.isGm) {
    showToast('플레이어는 GM이 이동시킬 때만 다른 맵으로 넘어갈 수 있습니다.');
    return;
  }
  const curMap = getActiveMap();
  const targetMap = roomState.maps.find((m) => m.id === targetMapId);
  if (!targetMapId || !targetMap) {
    showToast('연결된 대상 맵을 찾을 수 없습니다.');
    return;
  }
  const doSwitch = () => {
    if (pushHistory && curMap && curMap.id !== targetMapId) {
      mapHistoryStack.push(curMap.id);
    }
    closeSceneOverlay();
    closeTokenQuickPopover();
    // Recon mode: ONLY update GM's local viewing map! Players stay on session.activeMapId until summoned.
    gmViewMapId = targetMapId;
    renderMapToolbar();
    renderGmReconBar();
    renderMapNavBar();
    syncCanvasState();
  };
  if (!opts.skipTransition && curMap?.id !== targetMapId) {
    playMapSwipe(targetMap.name || '', doSwitch);
  } else {
    doSwitch();
  }
}

document.getElementById('mapBackBtn')?.addEventListener('click', async () => {
  if (mapHistoryStack.length === 0) return;
  const prevId = mapHistoryStack.pop();
  await navigateToMapId(prevId, false);
});

function handlePortalClick(portal) {
  if (!portal) return;
  if (portal.kind === 'map') {
    if (!roomState.isGm) {
      showToast('플레이어는 GM이 이동시킬 때만 다른 맵으로 넘어갈 수 있습니다.');
      return;
    }
    if (!portal.targetMapId) {
      showToast('이 포탈에 연결된 대상 맵이 없습니다. GM이 우클릭해 설정하세요.');
      return;
    }
  }
  const sp = vttCanvas?.worldToScreen(Number(portal.x) || 0, Number(portal.y) || 0);
  const icon = portal.icon || (portal.kind === 'battle' ? '⚔' : (portal.kind === 'scene' ? '🛒' : '🚪'));
  playPortalDive(sp?.x, sp?.y, icon, () => {
    if (portal.kind === 'battle') {
      openBattleOverlay(portal.name || '전투');
    } else if (portal.kind === 'scene') {
      openSceneOverlay(portal);
    } else if (portal.targetMapId) {
      navigateToMapId(portal.targetMapId, true, { skipTransition: true });
    }
  });
}

// ============================================================================
// STRUCTURED SHOP / SITUATION SCENE TEMPLATES & ONE-CLICK PURCHASE
// ============================================================================
const SCENE_TEMPLATES = {
  weapons: {
    name: '무기·방어구 상점',
    icon: '⚔',
    desc: '벽면 가득 검과 방패가 걸려 있는 견고한 무구점입니다. 주인이 숫돌로 날을 다듬으며 고개를 듭니다.\n"쓸 만한 철물 찾으시는가? 값은 정직하게 받네."',
    items: [
      '롱소드 | 무기 | 15 | 1 | 근접, 피해 +1',
      '단검 | 무기 | 2 | 1 | 손, 은밀',
      '전투 도끼 | 무기 | 25 | 2 | 근접, 관통 1',
      '사냥용 활 | 무기 | 60 | 1 | 중거리, 원거리',
      '가죽 갑옷 | 방어구 | 10 | 1 | 장갑 1',
      '강철 방패 | 방어구 | 30 | 2 | 장갑 +1',
    ].join('\n'),
  },
  general: {
    name: '잡화·물약 상점',
    icon: '🧪',
    desc: '말린 약초와 유리병 향기가 가득한 잡화점입니다. 선반마다 모험에 필요한 소모품이 가지런히 놓여 있습니다.',
    items: [
      '치유 물약 | 소모품 | 50 | 0 | 즉시 HP 10 회복',
      '모험가 도구함 | 장비 | 20 | 1 | 5회 사용, 함정/등반 보조',
      '비상식량 (5일) | 소모품 | 3 | 1 | 야영 시 HP 회복 보조',
      '횃불 묶음 | 장비 | 1 | 1 | 어둠을 밝힘',
      '밧줄 (15m) | 장비 | 5 | 1 | 등반/포박용',
      '해독약 | 소모품 | 35 | 0 | 독 상태 즉시 해제',
    ].join('\n'),
  },
  forge: {
    name: '마을 대장간',
    icon: '⚒',
    desc: '뜨거운 화로와 쇠 두드리는 소리가 울려 퍼지는 대장간입니다.\n"무기 수리나 강화가 필요하면 말만 해."',
    items: [
      '무기 벼리기 (강화) | 서비스 | 40 | 0 | 다음 전투 피해 +1',
      '방어구 수리 | 서비스 | 25 | 0 | 손상된 갑옷 원상 복구',
      '장검 (명품) | 무기 | 75 | 1 | 근접, 관통 1',
      '사슬 갑옷 | 방어구 | 50 | 2 | 장갑 2, 착용',
      '철 화살 (묶음) | 소모품 | 10 | 1 | 화살 3발분',
    ].join('\n'),
  },
  inn: {
    name: '여관·선술집',
    icon: '🍺',
    desc: '따뜻한 스튜 냄새와 웃음소리가 흐르는 선술집입니다. 지친 모험가들이 벽난로 앞에 모여 소문을 나눕니다.',
    items: [
      '하룻밤 숙박 | 숙박 | 10 | 0 | 안전하게 휴식, HP 최대 회복',
      '따뜻한 스튜 & 빵 | 음식 | 2 | 0 | 피로 해소, 분위기 연출',
      '드워프 독주 | 음료 | 5 | 0 | 용기 솟음 (소문 듣기 보너스)',
      '지역 소문 구입 | 정보 | 15 | 0 | GM에게 던전/퀘스트 힌트 1개 요청',
    ].join('\n'),
  },
};

function parseShopLine(line) {
  const parts = line.split('|').map((s) => s.trim());
  if (parts.length >= 4) {
    const priceNum = Number(String(parts[2]).replace(/[^0-9]/g, ''));
    return {
      name: parts[0] || line,
      category: parts[1] || '품목',
      price: Number.isFinite(priceNum) ? priceNum : null,
      priceText: parts[2] || '',
      weight: Math.max(0, Number(String(parts[3]).replace(/[^0-9]/g, '')) || 0),
      note: parts.slice(4).join(' | ').trim(),
    };
  }
  const priceNum = Number(String(parts[1] || '').replace(/[^0-9]/g, ''));
  return {
    name: parts[0] || line,
    category: '상점',
    price: parts[1] && /\d/.test(parts[1]) ? priceNum : null,
    priceText: parts[1] || '',
    weight: 0,
    note: parts[2] || '',
  };
}

function getMyActiveCharacter() {
  const uid = currentUid();
  return roomState.characters.find((c) => c.id === selectedCharId && (roomState.isGm || c.ownerUid === uid))
    || roomState.characters.find((c) => c.ownerUid === uid)
    || null;
}

function openSceneOverlay(portal) {
  activeScenePortal = portal;
  const ov = document.getElementById('sceneOverlay');
  const bg = document.getElementById('sceneOverlayBg');
  const tag = document.getElementById('sceneOverlayTag');
  const title = document.getElementById('sceneOverlayTitle');
  const body = document.getElementById('sceneOverlayBody');
  if (!ov || !body) return;

  bg.style.backgroundImage = portal.sceneImageUrl ? `url("${portal.sceneImageUrl}")` : 'none';
  tag.textContent = `${portal.icon || '🛒'} 상황 씬`;
  title.textContent = portal.name || '상황 씬';

  const myChar = getMyActiveCharacter();
  const parsedItems = String(portal.sceneItems || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map(parseShopLine);

  const itemsHtml = parsedItems.length > 0
    ? `
      <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
        <strong style="font-size:13px;">진열 품목 / 서비스 (${parsedItems.length})</strong>
        ${myChar ? `<span class="badge badge-gold">내 소지금: ${Number(myChar.gold) || 0} G (${esc(myChar.name)})</span>` : '<span class="text-muted" style="font-size:11.5px;">내 캐릭터 시트가 있으면 바로 구매할 수 있습니다.</span>'}
      </div>
      <div class="shop-cards-grid">
        ${parsedItems.map((it, idx) => `
          <div class="shop-card">
            <div>
              <div class="shop-card-head">
                <span class="shop-card-title">${esc(it.name)}</span>
                <span class="shop-cat-badge">${esc(it.category)}</span>
              </div>
              <div class="shop-card-meta">
                ${it.weight > 0 ? `무게 ${it.weight} · ` : ''}${esc(it.note || '')}
              </div>
            </div>
            <div class="shop-card-foot">
              <span class="shop-price-tag">${it.price !== null ? `${it.price} G` : esc(it.priceText || '문의')}</span>
              ${it.price !== null && myChar
                ? `<button type="button" class="btn btn-sm btn-primary" data-buy-idx="${idx}">구매</button>`
                : ''}
            </div>
          </div>
        `).join('')}
      </div>
    `
    : '';

  body.innerHTML = `
    ${portal.sceneDesc ? `<div class="scene-desc-box">${esc(portal.sceneDesc)}</div>` : ''}
    ${itemsHtml || (!portal.sceneDesc ? '<div class="muted-note">GM이 [편집] 버튼으로 상황 설명이나 상점 템플릿을 추가할 수 있습니다.</div>' : '')}
  `;

  body.querySelectorAll('[data-buy-idx]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const it = parsedItems[Number(btn.dataset.buyIdx)];
      const ch = getMyActiveCharacter();
      if (!it || !ch) return;
      const curGold = Number(ch.gold) || 0;
      if (curGold < it.price) {
        showToast(`소지금이 부족합니다. (필요: ${it.price} G / 보유: ${curGold} G)`);
        return;
      }
      const nextGold = curGold - it.price;
      const nextInv = [...(ch.inventory || []), {
        id: `shop_${Date.now()}`,
        name: it.name,
        weight: it.weight || 0,
        tags: [it.category, it.note].filter(Boolean).slice(0, 2),
        armor_bonus: 0,
        damage_bonus: 0,
        equipped: false,
      }];
      await adapter.upsertCharacter({ ...ch, gold: nextGold, inventory: nextInv }, false);
      await adapter.sendMessage?.({
        type: 'chat',
        text: `🛒 ${ch.name}이(가) [${portal.name}]에서 "${it.name}"을(를) ${it.price} G에 구매했습니다. (남은 소지금: ${nextGold} G)`,
        isSecret: false,
      });
      showToast(`"${it.name}" 구매 완료! 가방에 추가되었습니다.`);
      openSceneOverlay(portal);
    });
  });

  ov.classList.remove('hidden');
}

function closeSceneOverlay() {
  activeScenePortal = null;
  document.getElementById('sceneOverlay')?.classList.add('hidden');
}

document.getElementById('sceneBackBtn')?.addEventListener('click', closeSceneOverlay);
document.getElementById('sceneEditBtn')?.addEventListener('click', () => {
  if (activeScenePortal && roomState.isGm) {
    openPortalModal(activeScenePortal);
  }
});

// Template quick-fill buttons inside portalModal
document.querySelectorAll('[data-scene-tpl]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tpl = SCENE_TEMPLATES[btn.dataset.sceneTpl];
    if (!tpl) return;
    if (!document.getElementById('portalName').value.trim()) {
      document.getElementById('portalName').value = tpl.name;
    }
    document.getElementById('portalIcon').value = tpl.icon;
    document.getElementById('portalSceneDesc').value = tpl.desc;
    document.getElementById('portalSceneItems').value = tpl.items;
    showToast(`${tpl.name} 기본 형식을 채웠습니다.`);
  });
});

// GM Portal / Situation Scene Modal (smart recommendation from Map Tree arrows!)
function syncPortalModalKindUi() {
  const kind = document.getElementById('portalKind').value;
  document.getElementById('portalTargetMapWrap').classList.toggle('hidden', kind !== 'map');
  document.getElementById('portalSceneWrap').classList.toggle('hidden', kind !== 'scene');
}

document.getElementById('portalKind')?.addEventListener('change', syncPortalModalKindUi);

function getMapLinks() {
  return Array.isArray(roomState.session?.mapLinks) ? roomState.session.mapLinks : [];
}

function openPortalModal(existing = null) {
  if (!roomState.isGm) return;
  const curMap = getActiveMap();
  document.getElementById('portalModalTitle').textContent = existing ? '포탈 / 상황 씬 편집' : '포탈 / 상황 씬 핀 추가';
  document.getElementById('portalEditId').value = existing?.id || '';
  document.getElementById('portalName').value = existing?.name || '';
  document.getElementById('portalKind').value = existing?.kind || 'map';
  document.getElementById('portalIcon').value = existing?.icon || (existing?.kind === 'scene' ? '🛒' : '🚪');

  // Prioritize arrow-linked child/parent maps from the Obsidian-style Map Tree!
  const links = getMapLinks();
  const childIds = new Set(links.filter((l) => l.from === curMap?.id).map((l) => l.to));
  const parentIds = new Set(links.filter((l) => l.to === curMap?.id).map((l) => l.from));
  const others = roomState.maps.filter((m) => m.id !== curMap?.id);
  const childMaps = others.filter((m) => childIds.has(m.id));
  const parentMaps = others.filter((m) => parentIds.has(m.id) && !childIds.has(m.id));
  const restMaps = others.filter((m) => !childIds.has(m.id) && !parentIds.has(m.id));

  let optsHtml = '';
  if (childMaps.length) {
    optsHtml += `<optgroup label="⭐ 연결된 하위 맵 (추천)">${childMaps.map((m) => `<option value="${esc(m.id)}">↘ ${esc(m.name)}</option>`).join('')}</optgroup>`;
  }
  if (parentMaps.length) {
    optsHtml += `<optgroup label="↩ 연결된 상위 맵">${parentMaps.map((m) => `<option value="${esc(m.id)}">↖ ${esc(m.name)}</option>`).join('')}</optgroup>`;
  }
  if (restMaps.length) {
    optsHtml += `<optgroup label="기타 맵">${restMaps.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}</optgroup>`;
  }

  const sel = document.getElementById('portalTargetMapId');
  sel.innerHTML = optsHtml || '<option value="">(먼저 [+ 맵]으로 이동할 맵을 추가하세요)</option>';
  if (existing?.targetMapId) sel.value = existing.targetMapId;

  document.getElementById('portalSceneImg').value = existing?.sceneImageUrl || '';
  document.getElementById('portalSceneDesc').value = existing?.sceneDesc || '';
  document.getElementById('portalSceneItems').value = existing?.sceneItems || '';
  document.getElementById('portalDeleteBtn').classList.toggle('hidden', !existing);
  document.getElementById('portalSaveBtn').textContent = existing ? '저장' : '맵에 배치';

  syncPortalModalKindUi();
  document.getElementById('portalModal')?.classList.remove('hidden');
}

document.getElementById('addPortalBtn')?.addEventListener('click', () => openPortalModal(null));

document.getElementById('portalSaveBtn')?.addEventListener('click', async () => {
  const m = getActiveMap();
  if (!m || !roomState.isGm) return;
  const editId = document.getElementById('portalEditId').value.trim();
  const name = document.getElementById('portalName').value.trim() || '포탈';
  const kind = document.getElementById('portalKind').value;
  const icon = document.getElementById('portalIcon').value;
  const targetMapId = kind === 'map' ? document.getElementById('portalTargetMapId').value : '';
  const sceneImageUrl = kind === 'scene' ? document.getElementById('portalSceneImg').value.trim() : '';
  const sceneDesc = kind === 'scene' ? document.getElementById('portalSceneDesc').value.trim() : '';
  const sceneItems = kind === 'scene' ? document.getElementById('portalSceneItems').value.trim() : '';

  const portals = Array.isArray(m.portals) ? structuredClone(m.portals) : [];
  if (editId) {
    const idx = portals.findIndex((pt) => pt.id === editId);
    if (idx >= 0) {
      portals[idx] = { ...portals[idx], name, kind, icon, targetMapId, sceneImageUrl, sceneDesc, sceneItems };
      if (activeScenePortal?.id === editId) openSceneOverlay(portals[idx]);
    }
  } else {
    const center = vttCanvas?.getViewportCenterWorld() || { x: 400, y: 300 };
    portals.push({
      id: `portal_${Date.now()}`,
      name,
      kind,
      icon,
      x: center.x,
      y: center.y,
      targetMapId,
      sceneImageUrl,
      sceneDesc,
      sceneItems,
    });
  }

  // Optimistic local update so pin appears immediately even before network round-trip
  m.portals = portals;
  syncCanvasState();
  await adapter.upsertMap({ ...m, portals });
  document.getElementById('portalModal')?.classList.add('hidden');
  showToast(editId ? '포탈/씬을 수정했습니다.' : `"${name}" 핀을 맵에 배치했습니다. 드래그해 위치를 옮기세요.`);
});

document.getElementById('portalDeleteBtn')?.addEventListener('click', async () => {
  const m = getActiveMap();
  const editId = document.getElementById('portalEditId').value.trim();
  if (!m || !editId || !roomState.isGm) return;
  const portals = (Array.isArray(m.portals) ? m.portals : []).filter((pt) => pt.id !== editId);
  m.portals = portals;
  syncCanvasState();
  await adapter.upsertMap({ ...m, portals });
  if (activeScenePortal?.id === editId) closeSceneOverlay();
  document.getElementById('portalModal')?.classList.add('hidden');
  showToast('포탈/씬 핀을 삭제했습니다.');
});

// ============================================================================
// OBSIDIAN-CANVAS STYLE MAP & SCENE HIERARCHY MINDMAP (ZOOM + UNIQUE SCENES)
// ============================================================================
let mapTreeLinkMode = false;
let mapTreeLinkSourceId = null;
let mapTreeZoom = 1;

function getSessionScenes() {
  return Array.isArray(roomState.session?.scenes) ? roomState.session.scenes : [];
}

function setMapTreeZoom(nextZoom) {
  mapTreeZoom = Math.max(0.45, Math.min(1.6, Math.round(nextZoom * 20) / 20));
  const stage = document.getElementById('mapTreeStage');
  const lbl = document.getElementById('mapTreeZoomLabel');
  if (stage) stage.style.transform = `scale(${mapTreeZoom})`;
  if (lbl) lbl.textContent = `${Math.round(mapTreeZoom * 100)}%`;
}

document.getElementById('mapTreeZoomOutBtn')?.addEventListener('click', () => setMapTreeZoom(mapTreeZoom - 0.15));
document.getElementById('mapTreeZoomInBtn')?.addEventListener('click', () => setMapTreeZoom(mapTreeZoom + 0.15));

function openMapTreeModal() {
  if (!roomState.isGm) {
    showToast('맵 트리는 GM 전용입니다.');
    return;
  }
  mapTreeLinkMode = false;
  mapTreeLinkSourceId = null;
  document.getElementById('mapTreeLinkModeBtn')?.classList.remove('btn-impact-on');
  setMapTreeZoom(mapTreeZoom);
  renderMapTree();
  document.getElementById('mapTreeModal')?.classList.remove('hidden');
}

document.getElementById('openMapTreeBtn')?.addEventListener('click', openMapTreeModal);
document.getElementById('navOpenTreeBtn')?.addEventListener('click', openMapTreeModal);

document.getElementById('mapTreeLinkModeBtn')?.addEventListener('click', (e) => {
  if (!roomState.isGm) return;
  mapTreeLinkMode = !mapTreeLinkMode;
  mapTreeLinkSourceId = null;
  e.currentTarget.classList.toggle('btn-impact-on', mapTreeLinkMode);
  document.getElementById('mapTreeHint').textContent = mapTreeLinkMode
    ? '연결 모드: 출발 노드(상위)를 먼저 클릭한 뒤 도착 노드(하위)를 클릭하세요.'
    : '출발=상위 · 도착=하위 · 카드를 드래그해 정리하세요';
  renderMapTree();
});

document.getElementById('mapTreeNewMapBtn')?.addEventListener('click', async () => {
  if (!roomState.isGm) return;
  const name = prompt('새 맵 이름을 입력하세요:', `장면 ${roomState.maps.length + 1}`);
  if (!name || !name.trim()) return;
  const idx = roomState.maps.length;
  await adapter.upsertMap({
    id: `map_${Date.now()}`,
    name: name.trim(),
    imageUrl: '',
    width: 1600,
    height: 1000,
    gridEnabled: true,
    gridSize: 64,
    portals: [],
    shapes: [],
    graphX: 100 + (idx % 4) * 240,
    graphY: 90 + Math.floor(idx / 4) * 190,
  });
  setTimeout(renderMapTree, 140);
  showToast(`"${name.trim()}" 맵을 트리에 추가했습니다.`);
});

document.getElementById('mapTreeNewSceneBtn')?.addEventListener('click', async () => {
  if (!roomState.isGm) return;
  const name = prompt('새 상황 씬 이름을 입력하세요 (예: 북쪽 대장간, 왕도 잡화점):', `상황 씬 ${getSessionScenes().length + 1}`);
  if (!name || !name.trim()) return;
  const scenes = structuredClone(getSessionScenes());
  const idx = roomState.maps.length + scenes.length;
  const newScene = {
    id: `scene_${Date.now()}`,
    name: name.trim(),
    icon: '🛒',
    kind: 'scene',
    sceneImageUrl: '',
    sceneDesc: '',
    sceneItems: SCENE_TEMPLATES.general.items,
    graphX: 120 + (idx % 4) * 240,
    graphY: 260 + Math.floor(idx / 4) * 170,
  };
  scenes.push(newScene);
  roomState.session.scenes = scenes;
  await adapter.setScenes?.(scenes);
  renderMapTree();
  showToast(`"${newScene.name}" 상황 씬을 추가했습니다. 카드를 클릭해 품목/설명을 편집하세요.`);
});

document.getElementById('mapTreeAutoLayoutBtn')?.addEventListener('click', async () => {
  if (!roomState.isGm) return;
  const maps = roomState.maps;
  const scenes = structuredClone(getSessionScenes());
  const allNodes = [...maps.map((m) => ({ type: 'map', ref: m })), ...scenes.map((s) => ({ type: 'scene', ref: s }))];
  const links = getMapLinks();
  const hasParent = new Set(links.map((l) => l.to));
  const depth = new Map();

  const queue = allNodes.filter((n) => !hasParent.has(n.ref.id)).map((n) => ({ id: n.ref.id, d: 0 }));
  if (queue.length === 0 && allNodes.length > 0) queue.push({ id: allNodes[0].ref.id, d: 0 });
  while (queue.length > 0) {
    const { id, d } = queue.shift();
    if (depth.has(id) && depth.get(id) <= d) continue;
    depth.set(id, d);
    links.filter((l) => l.from === id).forEach((l) => queue.push({ id: l.to, d: d + 1 }));
  }
  const levels = new Map();
  allNodes.forEach((n) => {
    const d = depth.get(n.ref.id) ?? 0;
    if (!levels.has(d)) levels.set(d, []);
    levels.get(d).push(n);
  });

  let sceneDirty = false;
  for (const [d, row] of levels.entries()) {
    for (let i = 0; i < row.length; i += 1) {
      const gx = 90 + i * 240;
      const gy = 80 + d * 200;
      const item = row[i];
      item.ref.graphX = gx;
      item.ref.graphY = gy;
      if (item.type === 'map') {
        await adapter.upsertMap({ ...item.ref, graphX: gx, graphY: gy });
      } else {
        sceneDirty = true;
      }
    }
  }
  if (sceneDirty) {
    roomState.session.scenes = scenes;
    await adapter.setScenes?.(scenes);
  }
  renderMapTree();
  showToast('맵과 상황 씬 계층을 자동 정렬했습니다.');
});

function renderMapTree() {
  const nodesEl = document.getElementById('mapTreeNodes');
  const svgEl = document.getElementById('mapTreeSvg');
  if (!nodesEl || !svgEl) return;

  const maps = roomState.maps;
  const scenes = getSessionScenes();
  const links = getMapLinks();
  const curId = getActiveMap()?.id;
  const NODE_W = 204;

  const allNodes = [
    ...maps.map((m, idx) => ({
      type: 'map',
      id: m.id,
      ref: m,
      h: 148,
      x: Number.isFinite(Number(m.graphX)) ? Number(m.graphX) : (80 + (idx % 4) * 240),
      y: Number.isFinite(Number(m.graphY)) ? Number(m.graphY) : (80 + Math.floor(idx / 4) * 200),
    })),
    ...scenes.map((s, idx) => ({
      type: 'scene',
      id: s.id,
      ref: s,
      h: 132,
      x: Number.isFinite(Number(s.graphX)) ? Number(s.graphX) : (80 + ((maps.length + idx) % 4) * 240),
      y: Number.isFinite(Number(s.graphY)) ? Number(s.graphY) : (160 + Math.floor((maps.length + idx) / 4) * 190),
    })),
  ];

  const posMap = new Map(allNodes.map((n) => [n.id, { x: n.x, y: n.y, h: n.h }]));

  const drawEdges = () => {
    const defs = `
      <defs>
        <marker id="mapArrowHead" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto">
          <path d="M0,1 L9,5 L0,9 Z" fill="#d4a039" />
        </marker>
      </defs>
    `;
    const paths = links.map((l, idx) => {
      const a = posMap.get(l.from);
      const b = posMap.get(l.to);
      if (!a || !b) return '';
      const x1 = a.x + NODE_W / 2;
      const y1 = a.y + a.h;
      const x2 = b.x + NODE_W / 2;
      const y2 = b.y;
      const cy = Math.max(36, Math.abs(y2 - y1) * 0.48);
      const d = `M ${x1} ${y1} C ${x1} ${y1 + cy}, ${x2} ${y2 - cy}, ${x2} ${y2}`;
      return `
        <g data-edge-idx="${idx}">
          <path class="edge-hit" d="${d}" stroke="transparent" stroke-width="16" fill="none" />
          <path class="edge-line" d="${d}" stroke="#d4a039" stroke-width="2.6" fill="none" marker-end="url(#mapArrowHead)" />
        </g>
      `;
    }).join('');
    svgEl.innerHTML = defs + paths;

    if (roomState.isGm) {
      svgEl.querySelectorAll('[data-edge-idx]').forEach((g) => {
        g.addEventListener('click', async () => {
          const idx = Number(g.dataset.edgeIdx);
          if (!confirm('이 연결 화살표를 삭제할까요?')) return;
          const next = links.filter((_, i) => i !== idx);
          roomState.session.mapLinks = next;
          await adapter.setMapLinks?.(next);
          renderMapTree();
        });
      });
    }
  };

  nodesEl.innerHTML = allNodes.map((n) => {
    const isScene = n.type === 'scene';
    const isCur = !isScene && n.id === curId;
    const isSrc = mapTreeLinkSourceId === n.id;
    const imgUrl = isScene ? n.ref.sceneImageUrl : n.ref.imageUrl;
    const thumbStyle = imgUrl ? `background-image:url('${esc(imgUrl)}');` : '';
    const pCount = !isScene && Array.isArray(n.ref.portals) ? n.ref.portals.length : 0;
    const itemLines = isScene ? String(n.ref.sceneItems || '').split('\n').filter((l) => l.trim()).length : 0;
    return `
      <div class="maptree-node ${isScene ? 'is-scene' : ''} ${isCur ? 'is-current' : ''} ${isSrc ? 'is-link-source' : ''}" data-node-id="${esc(n.id)}" data-node-type="${n.type}" style="left:${n.x}px; top:${n.y}px;">
        <div class="maptree-node-thumb" style="${thumbStyle}">
          ${isScene ? `<span class="badge badge-warning">${esc(n.ref.icon || '🛒')} 상황 씬</span>` : (isCur ? '<span class="badge badge-gold">현재 위치</span>' : '')}
        </div>
        <div class="maptree-node-body">
          <div class="maptree-node-title">${esc(n.ref.name)}</div>
          <div class="maptree-node-meta">
            <span>${isScene ? `품목 ${itemLines}개` : `핀 ${pCount}개`}</span>
            <span>${isScene ? '독립 씬' : `${n.ref.width || 1600}×${n.ref.height || 1000}`}</span>
          </div>
          <div class="maptree-node-actions">
            <button type="button" class="btn btn-primary" data-jump-node="${esc(n.id)}">${isScene ? '열기' : '이동'}</button>
            ${roomState.isGm ? `<button type="button" class="btn" data-link-node="${esc(n.id)}">${isSrc ? '취소' : '↗ 연결'}</button>` : ''}
            ${isScene && roomState.isGm ? `<button type="button" class="btn" data-edit-scene="${esc(n.id)}" title="편집">✎</button>` : ''}
          </div>
        </div>
      </div>
    `;
  }).join('');

  drawEdges();

  const tryLink = async (toId) => {
    if (!mapTreeLinkSourceId || mapTreeLinkSourceId === toId) return;
    const exists = links.some((l) => l.from === mapTreeLinkSourceId && l.to === toId);
    if (!exists) {
      const next = [...links, { from: mapTreeLinkSourceId, to: toId }];
      roomState.session.mapLinks = next;
      await adapter.setMapLinks?.(next);
      showToast('상위 → 하위 화살표를 연결했습니다!');
    }
    mapTreeLinkSourceId = null;
    mapTreeLinkMode = false;
    document.getElementById('mapTreeLinkModeBtn')?.classList.remove('btn-impact-on');
    renderMapTree();
  };

  nodesEl.querySelectorAll('.maptree-node').forEach((card) => {
    const nid = card.dataset.nodeId;
    const ntype = card.dataset.nodeType;
    const nodeObj = allNodes.find((x) => x.id === nid);
    if (!nodeObj) return;

    card.querySelector('[data-jump-node]')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      document.getElementById('mapTreeModal')?.classList.add('hidden');
      if (ntype === 'scene') {
        openSceneOverlay(nodeObj.ref);
      } else {
        await navigateToMapId(nid, true);
      }
    });

    card.querySelector('[data-edit-scene]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const s = nodeObj.ref;
      const nextName = prompt('상황 씬 이름:', s.name);
      if (nextName === null) return;
      const nextItems = prompt('상점 품목 (줄바꿈 대신 ;; 로 구분 가능, 형식: 이름 | 분류 | 가격 | 무게 | 효과):', String(s.sceneItems || '').replace(/\n/g, ' ;; '));
      const scenes = structuredClone(getSessionScenes());
      const target = scenes.find((x) => x.id === nid);
      if (target) {
        if (nextName.trim()) target.name = nextName.trim();
        if (nextItems !== null) target.sceneItems = nextItems.replace(/\s*;;\s*/g, '\n');
        roomState.session.scenes = scenes;
        adapter.setScenes?.(scenes);
        renderMapTree();
        showToast(`"${target.name}" 씬 정보를 업데이트했습니다.`);
      }
    });

    card.querySelector('[data-link-node]')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!roomState.isGm) return;
      if (!mapTreeLinkSourceId) {
        mapTreeLinkMode = true;
        mapTreeLinkSourceId = nid;
        document.getElementById('mapTreeLinkModeBtn')?.classList.add('btn-impact-on');
        document.getElementById('mapTreeHint').textContent = `"${nodeObj.ref.name}"에서 이어질 도착 노드를 클릭하세요.`;
        renderMapTree();
      } else if (mapTreeLinkSourceId === nid) {
        mapTreeLinkSourceId = null;
        mapTreeLinkMode = false;
        document.getElementById('mapTreeLinkModeBtn')?.classList.remove('btn-impact-on');
        renderMapTree();
      } else {
        await tryLink(nid);
      }
    });

    card.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      if (mapTreeLinkMode && roomState.isGm) {
        if (!mapTreeLinkSourceId) {
          mapTreeLinkSourceId = nid;
          renderMapTree();
        } else {
          tryLink(nid);
        }
        return;
      }
      if (!roomState.isGm) return;
      e.preventDefault();
      card.setPointerCapture?.(e.pointerId);
      const startX = e.clientX;
      const startY = e.clientY;
      const orig = posMap.get(nid);
      let moved = false;

      const onMove = (ev) => {
        const dx = (ev.clientX - startX) / mapTreeZoom;
        const dy = (ev.clientY - startY) / mapTreeZoom;
        const nx = Math.max(20, Math.min(2560, Math.round(orig.x + dx)));
        const ny = Math.max(20, Math.min(1620, Math.round(orig.y + dy)));
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 4) moved = true;
        posMap.set(nid, { ...orig, x: nx, y: ny });
        card.style.left = `${nx}px`;
        card.style.top = `${ny}px`;
        drawEdges();
      };
      const onUp = async () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        if (moved) {
          const finalPos = posMap.get(nid);
          nodeObj.ref.graphX = finalPos.x;
          nodeObj.ref.graphY = finalPos.y;
          if (ntype === 'map') {
            await adapter.upsertMap({ ...nodeObj.ref, graphX: finalPos.x, graphY: finalPos.y });
          } else {
            const scenesArr = structuredClone(getSessionScenes());
            const t = scenesArr.find((x) => x.id === nid);
            if (t) {
              t.graphX = finalPos.x;
              t.graphY = finalPos.y;
              roomState.session.scenes = scenesArr;
              await adapter.setScenes?.(scenesArr);
            }
          }
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  });
}

// ============================================================================
// UNDO (CTRL+Z / CMD+Z) & RIGHT PANEL SPLIT TABS
// ============================================================================
function pushUndo(action) {
  undoStack.push(action);
  if (undoStack.length > 30) undoStack.shift();
  const btn = document.getElementById('undoBtn');
  if (btn) btn.disabled = undoStack.length === 0;
}

async function performUndo() {
  if (undoStack.length === 0) return showToast('되돌릴 작업이 없습니다.');
  const act = undoStack.pop();
  const btn = document.getElementById('undoBtn');
  if (btn) btn.disabled = undoStack.length === 0;

  if (act.kind === 'moveToken') {
    const tok = roomState.tokens.find((t) => t.id === act.tokenId);
    if (tok) {
      tok.x = act.x;
      tok.y = act.y;
    }
    syncCanvasState();
    await adapter.moveToken(act.tokenId, act.x, act.y);
    showToast('토큰 이동을 되돌렸습니다.');
  } else if (act.kind === 'deleteToken') {
    await adapter.upsertToken(act.token);
    showToast(`"${act.token.name}" 토큰을 복원했습니다.`);
  } else if (act.kind === 'movePortal') {
    const m = roomState.maps.find((x) => x.id === act.mapId);
    if (m && Array.isArray(m.portals)) {
      const p = m.portals.find((x) => x.id === act.portalId);
      if (p) {
        p.x = act.x;
        p.y = act.y;
        syncCanvasState();
        await adapter.upsertMap({ ...m });
        showToast('포탈/씬 이동을 되돌렸습니다.');
      }
    }
  } else if (act.kind === 'moveShape') {
    const m = roomState.maps.find((x) => x.id === act.mapId);
    if (m && Array.isArray(m.shapes)) {
      const sh = m.shapes.find((x) => x.id === act.shapeId);
      if (sh) {
        sh.x = act.x;
        sh.y = act.y;
        syncCanvasState();
        await adapter.upsertMap({ ...m });
        showToast('도형 이동을 되돌렸습니다.');
      }
    }
  } else if (act.kind === 'deleteShape') {
    const m = roomState.maps.find((x) => x.id === act.mapId);
    if (m) {
      const shapes = [...(Array.isArray(m.shapes) ? m.shapes : []), act.shape];
      m.shapes = shapes;
      syncCanvasState();
      await adapter.upsertMap({ ...m, shapes });
      showToast('삭제된 도형을 복원했습니다.');
    }
  }
}

document.getElementById('undoBtn')?.addEventListener('click', performUndo);
window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    if (undoStack.length > 0) {
      e.preventDefault();
      performUndo();
    }
  }
});

function switchRightTab(tab) {
  rightTab = tab === 'rolls' ? 'rolls' : 'chat';
  document.querySelectorAll('[data-right-tab]').forEach((b) => b.classList.toggle('active', b.dataset.rightTab === rightTab));
  document.getElementById('chatLog')?.classList.toggle('hidden', rightTab !== 'chat');
  document.getElementById('rollLog')?.classList.toggle('hidden', rightTab !== 'rolls');
  if (rightTab === 'rolls') {
    const host = document.getElementById('chatEphemeralRolls');
    if (host) host.innerHTML = '';
  }
}

document.querySelectorAll('[data-right-tab]').forEach((btn) => {
  btn.addEventListener('click', () => switchRightTab(btn.dataset.rightTab));
});

// ============================================================================
// GM RECON MODE BUTTONS (SUMMON PLAYERS / RETURN TO PLAYERS)
// ============================================================================
document.getElementById('summonPlayersBtn')?.addEventListener('click', async () => {
  if (!roomState.isGm || !gmViewMapId) return;
  await adapter.setActiveMap(gmViewMapId);
  renderGmReconBar();
  showToast('모든 플레이어를 이 맵으로 불러왔습니다!');
});

document.getElementById('returnToPlayersBtn')?.addEventListener('click', () => {
  if (!roomState.isGm) return;
  const realMapId = roomState.session?.activeMapId || null;
  const realMap = roomState.maps.find((m) => m.id === realMapId);
  playMapSwipe(realMap?.name || '', () => {
    gmViewMapId = realMapId;
    renderMapToolbar();
    renderGmReconBar();
    renderMapNavBar();
    syncCanvasState();
  });
});

// ============================================================================
// BASIC MAP SHAPES / PROPS (RECT / CIRCLE / TRIANGLE / LINE)
// ============================================================================
function openShapeModal(existing = null) {
  if (!roomState.isGm) return;
  document.getElementById('shapeModalTitle').textContent = existing ? '도형 편집' : '맵 도형 / 오브젝트 배치';
  document.getElementById('shapeEditId').value = existing?.id || '';
  document.getElementById('shapeKind').value = existing?.kind || 'rect';
  document.getElementById('shapeColor').value = existing?.color || '#64748b';
  document.getElementById('shapeW').value = existing?.w || 140;
  document.getElementById('shapeH').value = existing?.h || 90;
  document.getElementById('shapeLabel').value = existing?.label || '';
  document.getElementById('shapeDeleteBtn').classList.toggle('hidden', !existing);
  document.getElementById('shapeSaveBtn').textContent = existing ? '저장' : '배치';
  document.getElementById('shapeModal')?.classList.remove('hidden');
}

document.getElementById('addShapeBtn')?.addEventListener('click', () => openShapeModal(null));

document.getElementById('shapeSaveBtn')?.addEventListener('click', async () => {
  const m = getActiveMap();
  if (!m || !roomState.isGm) return;
  const editId = document.getElementById('shapeEditId').value.trim();
  const shapeObj = {
    id: editId || `sh_${Date.now()}`,
    kind: document.getElementById('shapeKind').value,
    color: document.getElementById('shapeColor').value || '#64748b',
    w: Math.max(20, Math.min(1200, Number(document.getElementById('shapeW').value) || 140)),
    h: Math.max(20, Math.min(1200, Number(document.getElementById('shapeH').value) || 90)),
    label: document.getElementById('shapeLabel').value.trim().slice(0, 20),
  };
  const shapes = Array.isArray(m.shapes) ? structuredClone(m.shapes) : [];
  if (editId) {
    const idx = shapes.findIndex((s) => s.id === editId);
    if (idx >= 0) shapes[idx] = { ...shapes[idx], ...shapeObj };
  } else {
    const c = vttCanvas?.getViewportCenterWorld() || { x: 400, y: 300 };
    shapes.push({ ...shapeObj, x: c.x, y: c.y });
  }
  m.shapes = shapes;
  syncCanvasState();
  await adapter.upsertMap({ ...m, shapes });
  document.getElementById('shapeModal')?.classList.add('hidden');
  showToast(editId ? '도형을 수정했습니다.' : '도형을 맵에 배치했습니다. 드래그로 이동 / 우클릭으로 편집');
});

document.getElementById('shapeDeleteBtn')?.addEventListener('click', async () => {
  const m = getActiveMap();
  const editId = document.getElementById('shapeEditId').value.trim();
  if (!m || !editId || !roomState.isGm) return;
  const prev = (Array.isArray(m.shapes) ? m.shapes : []).find((s) => s.id === editId);
  if (prev) pushUndo({ kind: 'deleteShape', mapId: m.id, shape: structuredClone(prev) });
  const shapes = (Array.isArray(m.shapes) ? m.shapes : []).filter((s) => s.id !== editId);
  m.shapes = shapes;
  syncCanvasState();
  await adapter.upsertMap({ ...m, shapes });
  document.getElementById('shapeModal')?.classList.add('hidden');
  showToast('도형을 삭제했습니다. (Ctrl+Z로 복원)');
});

// ============================================================================
// NPC SHEET TAB (GM ONLY)
// ============================================================================
function getSessionNpcs() {
  return Array.isArray(roomState.session?.npcs) ? roomState.session.npcs : [];
}

function renderNpcTab(el) {
  if (!el || !roomState.isGm) return;
  const npcs = getSessionNpcs();
  el.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
      <strong style="font-size:13px;">NPC 시트 (${npcs.length})</strong>
      <button type="button" class="btn btn-sm btn-primary" id="addNpcBtn">+ NPC</button>
    </div>
    <div style="display:flex; flex-direction:column; gap:8px;">
      ${npcs.length === 0
        ? '<div class="muted-note">등록된 NPC가 없습니다. 상인·경비병·의뢰인 등을 추가하고 맵에 배치하세요.</div>'
        : npcs.map((n) => `
          <div class="npc-card">
            <div class="npc-card-head">
              <div class="npc-avatar">${n.imageUrl ? `<img src="${esc(n.imageUrl)}" referrerpolicy="no-referrer" />` : esc(String(n.name || 'N').slice(0, 2))}</div>
              <div style="flex:1; min-width:0;">
                <div style="font-weight:800; font-size:13px;">${esc(n.name)}</div>
                <div class="text-muted" style="font-size:11px;">${esc(n.role || 'NPC')} · HP ${n.hp}/${n.maxHp || n.hp} · 장갑 ${n.armor || 0} · ${esc(n.damageDie || '1d6')}</div>
              </div>
            </div>
            ${n.notes ? `<div style="font-size:11.5px; color:var(--text-muted);">${esc(n.notes)}</div>` : ''}
            <div style="display:flex; gap:6px;">
              <button type="button" class="btn btn-sm btn-primary" style="flex:1;" data-spawn-npc="${esc(n.id)}">맵에 배치</button>
              <button type="button" class="btn btn-sm" data-edit-npc="${esc(n.id)}">편집</button>
            </div>
          </div>
        `).join('')}
    </div>
  `;

  el.querySelector('#addNpcBtn')?.addEventListener('click', () => openNpcModal(null));
  el.querySelectorAll('[data-edit-npc]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const n = npcs.find((x) => x.id === btn.dataset.editNpc);
      if (n) openNpcModal(n);
    });
  });
  el.querySelectorAll('[data-spawn-npc]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const n = npcs.find((x) => x.id === btn.dataset.spawnNpc);
      if (!n) return;
      const c = vttCanvas?.getViewportCenterWorld() || { x: 400, y: 300 };
      await adapter.upsertToken({
        mapId: getActiveMap().id,
        kind: 'npc',
        name: n.name,
        ownerUid: currentUid(),
        linkedId: n.id,
        imageUrl: n.imageUrl || '',
        color: '#0f766e',
        x: c.x,
        y: c.y,
        size: 1,
        hp: Number(n.hp) || 12,
        maxHp: Number(n.maxHp || n.hp) || 12,
      });
      showToast(`"${n.name}" NPC 토큰을 맵에 배치했습니다.`);
    });
  });
}

function openNpcModal(existing = null) {
  document.getElementById('npcModalTitle').textContent = existing ? 'NPC 편집' : 'NPC 시트 추가';
  document.getElementById('npcEditId').value = existing?.id || '';
  document.getElementById('npcName').value = existing?.name || '';
  document.getElementById('npcRole').value = existing?.role || '';
  document.getElementById('npcHp').value = existing?.maxHp || existing?.hp || 12;
  document.getElementById('npcArmor').value = existing?.armor || 0;
  document.getElementById('npcDamageDie').value = existing?.damageDie || '1d6';
  document.getElementById('npcImageUrl').value = existing?.imageUrl || '';
  document.getElementById('npcNotes').value = existing?.notes || '';
  document.getElementById('npcDeleteBtn').classList.toggle('hidden', !existing);
  document.getElementById('npcModal')?.classList.remove('hidden');
}

document.getElementById('npcSaveBtn')?.addEventListener('click', async () => {
  if (!roomState.isGm) return;
  const editId = document.getElementById('npcEditId').value.trim();
  const maxHp = Math.max(1, Number(document.getElementById('npcHp').value) || 12);
  const npc = {
    id: editId || `npc_${Date.now()}`,
    name: document.getElementById('npcName').value.trim() || '새 NPC',
    role: document.getElementById('npcRole').value.trim(),
    hp: maxHp,
    maxHp,
    armor: Math.max(0, Number(document.getElementById('npcArmor').value) || 0),
    damageDie: document.getElementById('npcDamageDie').value.trim() || '1d6',
    imageUrl: document.getElementById('npcImageUrl').value.trim(),
    notes: document.getElementById('npcNotes').value.trim(),
  };
  const npcs = structuredClone(getSessionNpcs());
  if (editId) {
    const idx = npcs.findIndex((x) => x.id === editId);
    if (idx >= 0) npcs[idx] = npc;
  } else {
    npcs.push(npc);
  }
  roomState.session.npcs = npcs;
  await adapter.setNpcs?.(npcs);
  document.getElementById('npcModal')?.classList.add('hidden');
  renderLeftPane();
  showToast(`"${npc.name}" NPC를 저장했습니다.`);
});

document.getElementById('npcDeleteBtn')?.addEventListener('click', async () => {
  const editId = document.getElementById('npcEditId').value.trim();
  if (!editId || !roomState.isGm) return;
  const npcs = getSessionNpcs().filter((x) => x.id !== editId);
  roomState.session.npcs = npcs;
  await adapter.setNpcs?.(npcs);
  document.getElementById('npcModal')?.classList.add('hidden');
  renderLeftPane();
  showToast('NPC를 삭제했습니다.');
});

// ============================================================================
// POKEMON-STYLE BATTLE SCENE OVERLAY (TEAM ASSIGN + BG TEMPLATES)
// ============================================================================
const BUILTIN_BATTLE_BGS = [
  { key: 'forest', name: '🌿 숲속 공터' },
  { key: 'dungeon', name: '🪨 던전 석실' },
  { key: 'canyon', name: '🏜 황야 협곡' },
  { key: 'castle', name: '🏰 성문 광장' },
  { key: 'snow', name: '❄️ 설원 빙하' },
  { key: 'volcano', name: '🔥 화산 지대' },
];

let battleTeamMap = new Map(); // tokenId -> 'ally' | 'enemy' | 'out'
let battleBgKey = 'forest';
let battleBgUrl = '';
let battleExcludeAllNpcs = false;

function openBattleOverlay() {
  const curMapId = getActiveMap()?.id;
  const tokens = (roomState.tokens || []).filter((t) => !t.mapId || t.mapId === curMapId);
  battleTeamMap = new Map();
  tokens.forEach((t) => {
    if (t.kind === 'pc') battleTeamMap.set(t.id, 'ally');
    else if (t.kind === 'npc') battleTeamMap.set(t.id, battleExcludeAllNpcs ? 'out' : 'enemy');
    else battleTeamMap.set(t.id, 'enemy');
  });
  document.getElementById('battleOverlay')?.classList.remove('hidden');
  document.getElementById('battleSetupPanel')?.classList.toggle('hidden', !roomState.isGm);
  renderBattleSetup();
  renderBattleArena(true);
}

document.getElementById('openBattleBtn')?.addEventListener('click', openBattleOverlay);
document.getElementById('battleExitBtn')?.addEventListener('click', () => {
  document.getElementById('battleOverlay')?.classList.add('hidden');
});
document.getElementById('battleSetupToggleBtn')?.addEventListener('click', () => {
  document.getElementById('battleSetupPanel')?.classList.toggle('hidden');
});

function renderBattleSetup() {
  const panel = document.getElementById('battleSetupPanel');
  if (!panel || !roomState.isGm) return;
  const curMapId = getActiveMap()?.id;
  const tokens = (roomState.tokens || []).filter((t) => !t.mapId || t.mapId === curMapId);
  const customBgs = Array.isArray(roomState.session?.battleTemplates) ? roomState.session.battleTemplates : [];

  panel.innerHTML = `
    <div style="display:flex; flex-wrap:wrap; gap:6px; align-items:center; justify-content:space-between;">
      <strong style="font-size:12.5px;">배경 템플릿</strong>
      <div style="display:flex; flex-wrap:wrap; gap:4px;">
        ${BUILTIN_BATTLE_BGS.map((bg) => `<button type="button" class="class-pick-chip ${!battleBgUrl && battleBgKey === bg.key ? 'picked' : ''}" data-bt-bg="${bg.key}">${bg.name}</button>`).join('')}
        ${customBgs.map((c) => `<button type="button" class="class-pick-chip ${battleBgUrl === c.imageUrl ? 'picked' : ''}" data-bt-url="${esc(c.imageUrl)}">🖼 ${esc(c.name)}</button>`).join('')}
        <button type="button" class="class-pick-chip" id="btSaveCustomBgBtn">+ 배경 저장</button>
      </div>
    </div>
    <div style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
      <strong style="font-size:12.5px;">참여 토큰 팀 편성</strong>
      <button type="button" class="btn btn-sm ${battleExcludeAllNpcs ? 'btn-primary' : ''}" id="btToggleNpcsBtn">
        ${battleExcludeAllNpcs ? 'NPC 일괄 포함하기' : 'NPC 일괄 제외'}
      </button>
    </div>
    <div style="display:flex; flex-direction:column; gap:4px;">
      ${tokens.map((t) => {
        const team = battleTeamMap.get(t.id) || 'enemy';
        return `
          <div class="battle-roster-row">
            <span>${t.kind === 'pc' ? '🔵' : (t.kind === 'npc' ? '🟢' : '🔴')} <strong>${esc(t.name)}</strong> <span class="text-muted">(${t.hp}/${t.maxHp})</span></span>
            <div class="battle-team-btns">
              <button type="button" class="btn btn-sm ${team === 'ally' ? 'active-ally' : ''}" data-bt-assign="${esc(t.id)}" data-team="ally">아군</button>
              <button type="button" class="btn btn-sm ${team === 'enemy' ? 'active-enemy' : ''}" data-bt-assign="${esc(t.id)}" data-team="enemy">적군</button>
              <button type="button" class="btn btn-sm ${team === 'out' ? 'active-out' : ''}" data-bt-assign="${esc(t.id)}" data-team="out">제외</button>
            </div>
          </div>
        `;
      }).join('') || '<div class="muted-note">현재 맵에 배치된 토큰이 없습니다.</div>'}
    </div>
    <div style="display:flex; justify-content:flex-end;">
      <button type="button" class="btn btn-sm btn-primary" id="btStartCloseSetupBtn">⚔ 전투 집중 (패널 접기)</button>
    </div>
  `;

  panel.querySelectorAll('[data-bt-bg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      battleBgKey = btn.dataset.btBg;
      battleBgUrl = '';
      renderBattleSetup();
      renderBattleArena(true);
    });
  });
  panel.querySelectorAll('[data-bt-url]').forEach((btn) => {
    btn.addEventListener('click', () => {
      battleBgUrl = btn.dataset.btUrl;
      renderBattleSetup();
      renderBattleArena(true);
    });
  });
  panel.querySelector('#btSaveCustomBgBtn')?.addEventListener('click', async () => {
    const name = prompt('저장할 배경 템플릿 이름 (예: 왕성 지하):');
    if (!name || !name.trim()) return;
    const url = prompt('배경 이미지 URL (https://...):');
    if (!url || !url.trim()) return;
    const next = [...customBgs, { id: `bt_${Date.now()}`, name: name.trim(), imageUrl: url.trim() }];
    roomState.session.battleTemplates = next;
    battleBgUrl = url.trim();
    await adapter.setBattleTemplates?.(next);
    renderBattleSetup();
    renderBattleArena(true);
    showToast(`"${name.trim()}" 배경 템플릿을 저장했습니다.`);
  });
  panel.querySelector('#btToggleNpcsBtn')?.addEventListener('click', () => {
    battleExcludeAllNpcs = !battleExcludeAllNpcs;
    tokens.forEach((t) => {
      if (t.kind === 'npc') battleTeamMap.set(t.id, battleExcludeAllNpcs ? 'out' : 'enemy');
    });
    renderBattleSetup();
    renderBattleArena(true);
  });
  panel.querySelectorAll('[data-bt-assign]').forEach((btn) => {
    btn.addEventListener('click', () => {
      battleTeamMap.set(btn.dataset.btAssign, btn.dataset.team);
      renderBattleSetup();
      renderBattleArena(true);
    });
  });
  panel.querySelector('#btStartCloseSetupBtn')?.addEventListener('click', () => {
    panel.classList.add('hidden');
  });
}

function renderBattleArena(force = false) {
  const bgEl = document.getElementById('battleBg');
  const enemyEl = document.getElementById('battleEnemySide');
  const allyEl = document.getElementById('battleAllySide');
  if (!bgEl || !enemyEl || !allyEl) return;

  const curMapId = getActiveMap()?.id;
  const tokens = (roomState.tokens || []).filter((t) => !t.mapId || t.mapId === curMapId);

  const allies = tokens.filter((t) => (battleTeamMap.get(t.id) || (t.kind === 'pc' ? 'ally' : 'enemy')) === 'ally');
  const enemies = tokens.filter((t) => (battleTeamMap.get(t.id) || (t.kind === 'pc' ? 'ally' : 'enemy')) === 'enemy');

  const sig = JSON.stringify({
    bg: battleBgKey,
    url: battleBgUrl,
    sel: selectedTokenId,
    tgt: targetMonsterId,
    a: allies.map((t) => [t.id, t.name, t.hp, t.maxHp, t.imageUrl || '', t.conditions || []]),
    e: enemies.map((t) => [t.id, t.name, t.hp, t.maxHp, t.imageUrl || '', t.conditions || []]),
  });
  if (!force && sig === lastBattleArenaSig) return;
  lastBattleArenaSig = sig;

  bgEl.className = `battle-bg ${battleBgUrl ? '' : `tpl-${battleBgKey}`}`;
  bgEl.style.backgroundImage = battleBgUrl ? `url("${battleBgUrl}")` : '';

  const renderFighter = (t) => {
    const maxHp = Math.max(1, Number(t.maxHp) || 1);
    const hp = Math.max(0, Math.min(maxHp, Number(t.hp) || 0));
    const pct = Math.round((hp / maxHp) * 100);
    const fillCls = pct <= 25 ? 'low' : (pct <= 55 ? 'mid' : '');
    const isTgt = t.id === selectedTokenId || (t.kind === 'monster' && t.linkedId === targetMonsterId);
    const conds = Array.isArray(t.conditions) ? t.conditions.slice(0, 6) : [];
    const condHtml = conds.length > 0
      ? `<div class="battle-cond-row">${conds.map((k) => {
        const def = STATUS_COND_MAP.get(k);
        const cls = def && def.mod > 0 ? 'pos' : 'neg';
        return `<span class="battle-cond-pill ${cls}">${esc(def?.label || k)}</span>`;
      }).join('')}</div>`
      : '';
    return `
      <div class="battle-fighter ${isTgt ? 'targeted' : ''}" data-bf-id="${esc(t.id)}">
        <div class="battle-hp-card">
          <div class="battle-hp-head">
            <span>${esc(t.name)}</span>
            <span>${hp}/${maxHp}</span>
          </div>
          <div class="battle-hp-bar-bg">
            <div class="battle-hp-bar-fill ${fillCls}" style="width:${pct}%;"></div>
          </div>
        </div>
        ${condHtml}
        <div class="battle-sprite-wrap">
          <div class="battle-platform"></div>
          <div class="battle-sprite ${t.kind === 'monster' ? 'is-monster' : (t.kind === 'npc' ? 'is-npc' : '')}">
            ${t.imageUrl ? `<img src="${esc(t.imageUrl)}" referrerpolicy="no-referrer" />` : esc(String(t.name || '?').slice(0, 2))}
          </div>
        </div>
      </div>
    `;
  };

  enemyEl.innerHTML = enemies.map(renderFighter).join('') || '<div class="muted-note">상대 팀 없음</div>';
  allyEl.innerHTML = allies.map(renderFighter).join('') || '<div class="muted-note">우리 팀 없음</div>';

  document.querySelectorAll('[data-bf-id]').forEach((el) => {
    el.addEventListener('click', () => {
      const tok = tokens.find((x) => x.id === el.dataset.bfId);
      if (!tok) return;
      selectedTokenId = tok.id;
      if (tok.kind === 'monster' && tok.linkedId) targetMonsterId = tok.linkedId;
      document.getElementById('battleCmdLabel').textContent = `타겟: ${tok.name} (HP ${tok.hp}/${tok.maxHp})`;
      renderChatTargetBadge();
      renderBattleArena(true);
    });
  });
}

document.getElementById('battleQuick2d6Btn')?.addEventListener('click', () => {
  executeRollPayload({ kind: 'battle2d6', label: '배틀 판정', expression: '2d6' }, 0);
});

document.getElementById('battleQuickDmgBtn')?.addEventListener('click', () => {
  executeRollPayload({ kind: 'battleDamage', label: '피해 굴림', expression: '1d8' }, 0);
});

// ============================================================================
// BATTLE CONVERGENCE VFX (INWARD ENERGY SUCTION ON ROLLS)
// ============================================================================
function triggerBattleConvergence(tokenId, { isCrit = false, isCombat = false, isMonster = false, themeKey = 'DEFAULT' } = {}) {
  const overlay = document.getElementById('battleOverlay');
  if (!overlay || overlay.classList.contains('hidden') || !tokenId) return;
  const safeId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(tokenId)
    : String(tokenId).replace(/"/g, '\\"');
  const fighter = overlay.querySelector(`[data-bf-id="${safeId}"]`);
  const wrap = fighter?.querySelector('.battle-sprite-wrap');
  if (!fighter || !wrap) return;

  const th = getRollTheme(themeKey, isMonster);
  const prevTimer = battleFxTimers.get(tokenId);
  if (prevTimer) clearTimeout(prevTimer);
  wrap.querySelectorAll('.battle-converge-fx').forEach((n) => n.remove());

  fighter.classList.remove('converging', 'is-crit');
  void fighter.offsetWidth;
  fighter.classList.add('converging');
  if (isCrit) fighter.classList.add('is-crit');

  const accentMap = {
    shockwave: '<span class="bc-accent bc-shock"></span>',
    wind: '<span class="bc-accent bc-wind"></span>',
    shield: '<span class="bc-accent bc-shield"></span>',
    rune: '<span class="bc-accent bc-rune"></span>',
    ripple: '<span class="bc-accent bc-ripple"></span>',
    sparkle: '<span class="bc-accent bc-star">✦</span>',
  };
  const accentHtml = accentMap[th.effectStyle] || '';

  const fx = document.createElement('div');
  fx.className = `battle-converge-fx ${th.cssClass}${isCrit ? ' is-crit' : ''}${isMonster ? ' is-monster' : ''}`;
  fx.style.setProperty('--bc-color', th.primary);
  fx.style.setProperty('--bc-glow', isCrit ? th.core : th.secondary);
  const shards = Array.from({ length: 12 }, (_, i) => {
    const ang = i * 30;
    const delay = ((i % 4) * 0.045).toFixed(3);
    return `<span class="bc-shard" style="--ang:${ang}deg; --delay:${delay}s;"></span>`;
  }).join('');
  fx.innerHTML = `<span class="bc-ring r1"></span><span class="bc-ring r2"></span>${shards}${accentHtml}<span class="bc-core-flash"></span>`;
  wrap.appendChild(fx);

  const timer = setTimeout(() => {
    fx.remove();
    fighter.classList.remove('converging', 'is-crit');
    battleFxTimers.delete(tokenId);
  }, 1150);
  battleFxTimers.set(tokenId, timer);
}

// ============================================================================
// PORTAL ZOOM-IN DIVE & COMIC PANEL SWIPE TRANSITIONS
// ============================================================================
function playPortalDive(screenX, screenY, icon, onPeak) {
  const layer = document.getElementById('portalDiveLayer');
  const iconEl = document.getElementById('portalDiveIcon');
  const canvasEl = document.getElementById('vttCanvas');
  const wrap = document.getElementById('canvasWrap');
  if (!layer || !iconEl) {
    onPeak?.();
    return;
  }

  if (portalDivePeakTimer) clearTimeout(portalDivePeakTimer);
  if (portalDiveEndTimer) clearTimeout(portalDiveEndTimer);

  const rect = wrap?.getBoundingClientRect();
  const hasCoords = Number.isFinite(screenX) && Number.isFinite(screenY) && rect && rect.width > 0 && rect.height > 0;
  const xVal = hasCoords ? `${Math.round(Math.max(0, Math.min(rect.width, screenX)))}px` : '50%';
  const yVal = hasCoords ? `${Math.round(Math.max(0, Math.min(rect.height, screenY)))}px` : '50%';

  layer.style.setProperty('--dive-x', xVal);
  layer.style.setProperty('--dive-y', yVal);
  iconEl.textContent = icon || '🚪';
  layer.classList.add('hidden');
  void layer.offsetWidth;
  layer.classList.remove('hidden');

  if (canvasEl) {
    canvasEl.style.setProperty('--dive-x', xVal);
    canvasEl.style.setProperty('--dive-y', yVal);
    canvasEl.classList.remove('canvas-diving');
    void canvasEl.offsetWidth;
    canvasEl.classList.add('canvas-diving');
  }

  portalDivePeakTimer = setTimeout(() => {
    portalDivePeakTimer = null;
    onPeak?.();
  }, 240);
  portalDiveEndTimer = setTimeout(() => {
    portalDiveEndTimer = null;
    layer.classList.add('hidden');
    canvasEl?.classList.remove('canvas-diving');
  }, 580);
}

function playMapSwipe(label, onMid) {
  const layer = document.getElementById('mapSwipeLayer');
  const lblEl = document.getElementById('mapSwipeLabel');
  const canvasEl = document.getElementById('vttCanvas');
  if (!layer || !lblEl) {
    onMid?.();
    return;
  }

  if (mapSwipeMidTimer) clearTimeout(mapSwipeMidTimer);
  if (mapSwipeEndTimer) clearTimeout(mapSwipeEndTimer);

  lblEl.textContent = label || '';
  layer.classList.add('hidden');
  void layer.offsetWidth;
  layer.classList.remove('hidden');

  if (canvasEl) {
    canvasEl.classList.remove('canvas-swiping');
    void canvasEl.offsetWidth;
    canvasEl.classList.add('canvas-swiping');
  }

  mapSwipeMidTimer = setTimeout(() => {
    mapSwipeMidTimer = null;
    onMid?.();
  }, 210);
  mapSwipeEndTimer = setTimeout(() => {
    mapSwipeEndTimer = null;
    layer.classList.add('hidden');
    canvasEl?.classList.remove('canvas-swiping');
  }, 540);
}

// ============================================================================
// UNIFIED ROLL PAYLOAD EXECUTOR & DRAG-TO-MODIFY / MACRO BAR SYSTEM
// ============================================================================
function build2d6Expr(mod) {
  const n = Math.round(Number(mod) || 0);
  return n === 0 ? '2d6' : `2d6${formatSigned(n)}`;
}

function appendExtraMod(expr, delta) {
  const clean = String(expr || '2d6').replace(/\s+/g, '');
  const d = Math.round(Number(delta) || 0);
  return d === 0 ? clean : `${clean}${formatSigned(d)}`;
}

function getCharWeaponDamageInfo(char) {
  const inv = Array.isArray(char?.inventory) ? char.inventory : [];
  let bonus = 0;
  let piercing = 0;
  for (const it of inv) {
    if (it.equipped) {
      bonus += Number(it.damage_bonus) || 0;
      const p = parsePiercingFromTags(it.tags);
      if (p > piercing) piercing = p;
    }
  }
  const baseDie = char?.damageDie || '1d8';
  const expr = bonus > 0 ? `${baseDie}+${bonus}` : baseDie;
  return { expr, piercing };
}

async function executeCharacterDamageRoll(char, expr, piercing, targetMon, extraLabelNote = '') {
  const actorName = char?.name || getMyNickname();
  const res = await performRoll(
    expr,
    `${actorName} 피해${targetMon ? ` → ${targetMon.name}` : ''}${extraLabelNote}`,
    false,
    { dwCheck: false }
  );
  if (!res || !targetMon) return;
  const calc = calculateArmorDamage(targetMon, res.total, piercing, false);
  if (roomState.isGm || connMode === 'p2p') {
    await adapter.applyMonsterDamage(targetMon.id, calc.nextHp, {
      senderName: getMyNickname(),
      type: 'damage',
      text: `${targetMon.name} 피해 적용: 원본 ${calc.rawDamage} - 유효장갑 ${calc.effectiveArmor} (장갑 ${calc.armor}${calc.piercing ? ` - 관통 ${calc.piercing}` : ''}) = 최종 ${calc.finalDamage} 피해 (HP ${calc.prevHp} → ${calc.nextHp}/${calc.maxHp})`,
      isSecret: false,
      payload: { calc },
    });
  } else {
    await adapter.sendMessage({
      senderName: getMyNickname(),
      type: 'damage',
      text: `${targetMon.name} 피해 요청: 원본 ${calc.rawDamage} - 유효장갑 ${calc.effectiveArmor} (장갑 ${calc.armor}${calc.piercing ? ` - 관통 ${calc.piercing}` : ''}) = 최종 ${calc.finalDamage} 피해 (예상 HP ${calc.prevHp} → ${calc.nextHp}/${calc.maxHp}) · GM 확인 대기`,
      isSecret: false,
      payload: { calc, targetId: targetMon.id },
    });
    showToast('피해 적용 요청을 GM에게 전송했습니다.');
  }
}

async function executeRollPayload(payload, extraMod = 0) {
  if (!payload || typeof payload !== 'object') return;
  const delta = Math.round(Number(extraMod) || 0);
  const extraNoteStr = delta !== 0 ? `보정 ${formatSigned(delta)}` : '';
  const extraBracket = extraNoteStr ? ` [${extraNoteStr}]` : '';
  const kind = payload.kind || 'quick';

  if (kind === 'stat') {
    const ch = (payload.charId ? roomState.characters.find((c) => c.id === payload.charId) : null) || getMyActiveCharacter();
    const statKey = String(payload.statKey || 'STR').slice(0, 12);
    const baseMod = ch ? dwStatModifier(ch.stats?.[statKey] ?? 10) : (Number(payload.mod) || 0);
    const condInfo = getCharConditionMod(ch, statKey);
    const totalMod = baseMod + condInfo.bonus + delta;
    const notes = [condInfo.note, extraNoteStr].filter(Boolean);
    const noteStr = notes.length ? ` [${notes.join(', ')}]` : '';
    const actorName = ch?.name || getMyNickname();
    await performRoll(build2d6Expr(totalMod), `${actorName} · ${statKey} 판정${noteStr}`, secretRollMode, { dwCheck: true, statKey });
    return;
  }

  if (kind === 'move' || kind === 'rulesMove') {
    const ch = (payload.charId ? roomState.characters.find((c) => c.id === payload.charId) : null) || getMyActiveCharacter();
    const basicList = rulesData?.basicMoves || [];
    const charMoves = Array.isArray(ch?.moves) ? ch.moves : [];
    const move = (kind === 'rulesMove' || payload.isBasic)
      ? (basicList.find((m) => m.id === payload.moveId) || charMoves.find((m) => m.id === payload.moveId))
      : (charMoves.find((m) => m.id === payload.moveId) || basicList.find((m) => m.id === payload.moveId));
    const moveNameRaw = move?.name || payload.moveName || payload.label || '액션';
    let statKey = String(payload.statKey || move?.stat || 'STR').toUpperCase();
    if (statKey === 'CHOICE') {
      if (ch?.stats) {
        statKey = STAT_KEYS.reduce((best, sk) => ((Number(ch.stats[sk]) || 0) > (Number(ch.stats[best]) || 0) ? sk : best), 'DEX');
      } else {
        statKey = 'DEX';
      }
    }
    statKey = statKey.slice(0, 12);
    const baseMod = ch ? dwStatModifier(ch.stats?.[statKey] ?? 10) : (Number(payload.mod) || 0);
    const condInfo = getCharConditionMod(ch, statKey);
    const totalMod = baseMod + condInfo.bonus + delta;
    const notes = [condInfo.note, extraNoteStr].filter(Boolean);
    const noteStr = notes.length ? ` [${notes.join(', ')}]` : '';
    const actorName = ch?.name || getMyNickname();
    try {
      const result = rollExpression(build2d6Expr(totalMod), { ruleset: 'dungeon_world', dwCheck: true });
      const breakdown = formatRollBreakdown(result);
      const outcomes = move?.outcomes || {};
      const outcomeText = result.dwOutcome?.tier === 'success'
        ? outcomes.success_10
        : result.dwOutcome?.tier === 'partial'
          ? outcomes.partial_7_9
          : outcomes.miss_6;
      await adapter.sendMessage({
        senderName: getMyNickname(),
        type: 'move',
        text: `${actorName} · ${moveNameRaw} (${statKey})${noteStr} → ${breakdown}`,
        isSecret: secretRollMode,
        payload: {
          expression: result.expression,
          total: result.total,
          breakdown,
          moveName: `${actorName} · ${moveNameRaw}${noteStr}`.slice(0, 80),
          statKey,
          dwOutcome: result.dwOutcome,
          outcomeText: String(outcomeText || '').slice(0, 600),
        },
      });
    } catch (err) {
      showToast(err.message, 3200);
    }
    return;
  }

  if (kind === 'damage' || kind === 'battleDamage') {
    const ch = (payload.charId ? roomState.characters.find((c) => c.id === payload.charId) : null) || getMyActiveCharacter();
    let baseExpr = payload.expression || '1d8';
    let piercing = Number(payload.piercing) || 0;
    if (kind === 'battleDamage' && ch) {
      const info = getCharWeaponDamageInfo(ch);
      baseExpr = info.expr;
      piercing = info.piercing;
    }
    const expr = appendExtraMod(baseExpr, delta);
    if (!ch) {
      await performRoll(expr, `${payload.label || '피해 굴림'}${extraBracket}`, false, { dwCheck: false });
      return;
    }
    await executeCharacterDamageRoll(ch, expr, piercing, getTargetMonster(), extraBracket);
    return;
  }

  if (kind === 'monsterDamage') {
    if (!roomState.isGm) {
      showToast('몬스터 피해 굴림은 GM 전용입니다.');
      return;
    }
    const pierce = Number(payload.piercing) || 0;
    const expr = appendExtraMod(payload.expression || '1d6', delta);
    const label = `${payload.label || '몬스터 피해'}${pierce ? ` (관통 ${pierce})` : ''}${extraBracket}`;
    await performRoll(expr, label, secretRollMode, { dwCheck: false });
    return;
  }

  if (kind === 'battle2d6') {
    const ch = getMyActiveCharacter();
    const condInfo = getCharConditionMod(ch, null);
    const totalMod = condInfo.bonus + delta;
    const notes = [condInfo.note, extraNoteStr].filter(Boolean);
    const noteStr = notes.length ? ` [${notes.join(', ')}]` : '';
    await performRoll(build2d6Expr(totalMod), `배틀 판정${noteStr}`, secretRollMode, { dwCheck: true });
    return;
  }

  const expr = appendExtraMod(payload.expression || '2d6', delta);
  await performRoll(expr, `${payload.label || payload.expression || '주사위'}${extraBracket}`, secretRollMode);
}

function macroStorageKey() {
  const code = roomState.session?.code || roomState.session?.id || 'default';
  return `vtt_macros_v1_${code}`;
}

function loadMacros() {
  try {
    const raw = localStorage.getItem(macroStorageKey());
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 12) : [];
  } catch {
    return [];
  }
}

function saveMacros(list) {
  try {
    localStorage.setItem(macroStorageKey(), JSON.stringify(list.slice(0, 12)));
  } catch {}
}

function macroDedupKey(p) {
  return `${p.kind || ''}|${p.charId || ''}|${p.moveId || ''}|${p.statKey || ''}|${p.expression || ''}|${p.label || ''}`;
}

function addMacro(payload) {
  if (!payload || typeof payload !== 'object') return;
  const list = loadMacros();
  const key = macroDedupKey(payload);
  if (list.some((m) => macroDedupKey(m) === key)) {
    showToast('이미 저장된 매크로입니다.');
    return;
  }
  if (list.length >= 12) {
    list.shift();
  }
  list.push(payload);
  saveMacros(list);
  renderMacroBar();
  showToast(`매크로 저장: ${payload.label || payload.moveName || payload.expression}`);
}

function shortMacroTitle(m) {
  if (m.kind === 'stat') return `${m.statKey || 'STAT'}`;
  if (m.kind === 'move' || m.kind === 'rulesMove') {
    const base = String(m.moveName || m.label || '액션').split('(')[0].trim();
    return base.length > 10 ? `${base.slice(0, 10)}…` : base;
  }
  if (m.kind === 'damage' || m.kind === 'battleDamage') return '피해';
  if (m.kind === 'monsterDamage') {
    const raw = String(m.label || '몬스터 피해');
    return raw.length > 10 ? `${raw.slice(0, 10)}…` : raw;
  }
  return String(m.label || m.expression || '굴림').slice(0, 10);
}

function renderMacroBar() {
  const bar = document.getElementById('macroBar');
  if (!bar) return;
  const list = loadMacros();
  if (list.length === 0) {
    bar.innerHTML = '<span class="macro-empty-hint" id="macroEmptyHint">판정 버튼을 여기로 끌어와 매크로 저장</span>';
    return;
  }
  bar.innerHTML = list.map((m, idx) => {
    const json = JSON.stringify(m);
    const title = m.label || m.moveName || m.expression || '매크로';
    return `
      <span class="macro-chip" draggable="true" data-drag-roll='${esc(json)}' data-macro-idx="${idx}" title="${esc(title)} (클릭 실행 · 드래그 → −2~+2 보정)">
        <span class="macro-text">${esc(shortMacroTitle(m))}</span>
        <button type="button" class="macro-del" data-macro-del="${idx}" title="삭제" aria-label="매크로 삭제">✕</button>
      </span>
    `;
  }).join('');

  bar.querySelectorAll('.macro-chip').forEach((chip) => {
    chip.addEventListener('click', (e) => {
      if (e.target.closest('.macro-del')) return;
      const item = list[Number(chip.dataset.macroIdx)];
      if (item) executeRollPayload(item, 0);
    });
  });
  bar.querySelectorAll('[data-macro-del]').forEach((delBtn) => {
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = Number(delBtn.dataset.macroDel);
      const next = list.filter((_, i) => i !== idx);
      saveMacros(next);
      renderMacroBar();
    });
  });
}

function initRollDragSystem() {
  if (rollDragSystemBound) return;
  rollDragSystemBound = true;

  const dropOverlay = document.getElementById('rollModDropOverlay');
  const dropHint = document.getElementById('rollModHint');
  const macroBar = document.getElementById('macroBar');

  const clearDragUi = () => {
    dropOverlay?.classList.add('hidden');
    macroBar?.classList.remove('drag-over', 'drag-ready');
    document.querySelectorAll('.roll-mod-slot.drag-over').forEach((el) => el.classList.remove('drag-over'));
  };

  const readDropPayload = (e) => {
    if (activeDraggedRoll) return activeDraggedRoll;
    const raw = e.dataTransfer?.getData('application/x-vtt-roll');
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  };

  document.addEventListener('dragstart', (e) => {
    const el = e.target?.closest?.('[data-drag-roll]');
    if (!el || el.disabled) return;
    let payload = null;
    try {
      payload = JSON.parse(el.dataset.dragRoll);
    } catch {
      return;
    }
    if (!payload || typeof payload !== 'object') return;
    activeDraggedRoll = payload;
    try {
      e.dataTransfer.setData('application/x-vtt-roll', el.dataset.dragRoll);
      e.dataTransfer.setData('text/plain', payload.label || payload.expression || 'roll');
      e.dataTransfer.effectAllowed = 'copy';
    } catch {}
    if (dropHint) {
      dropHint.textContent = `[${payload.label || payload.moveName || '판정'}] 중앙 칸에 놓아 1회 보정 · 우측 매크로 바에 놓아 저장`;
    }
    dropOverlay?.classList.remove('hidden');
    macroBar?.classList.add('drag-ready');
  });

  document.addEventListener('dragend', () => {
    activeDraggedRoll = null;
    clearDragUi();
  });

  document.querySelectorAll('.roll-mod-slot').forEach((slot) => {
    slot.addEventListener('dragover', (e) => {
      if (!activeDraggedRoll) return;
      e.preventDefault();
      slot.classList.add('drag-over');
    });
    slot.addEventListener('dragleave', () => {
      slot.classList.remove('drag-over');
    });
    slot.addEventListener('drop', (e) => {
      const payload = readDropPayload(e);
      if (!payload) return;
      e.preventDefault();
      const mod = Number(slot.dataset.dropMod) || 0;
      activeDraggedRoll = null;
      clearDragUi();
      executeRollPayload(payload, mod);
    });
  });

  if (macroBar) {
    macroBar.addEventListener('dragover', (e) => {
      if (!activeDraggedRoll) return;
      e.preventDefault();
      macroBar.classList.add('drag-over');
    });
    macroBar.addEventListener('dragleave', (e) => {
      if (!macroBar.contains(e.relatedTarget)) {
        macroBar.classList.remove('drag-over');
      }
    });
    macroBar.addEventListener('drop', (e) => {
      const payload = readDropPayload(e);
      if (!payload) return;
      e.preventDefault();
      activeDraggedRoll = null;
      clearDragUi();
      addMacro(payload);
    });
  }
}

