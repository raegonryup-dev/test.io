// Main Application Controller for Web TRPG VTT Platform (Dungeon World + D&D Extensible)
import { loadRuleset, applyCustomJsonOverride, rebuildRulesetIndexes, formatSigned } from './rulesLoader.js';
import { parseCommand, rollExpression, formatRollBreakdown } from './diceEngine.js';
import { createVttCanvas, compressImageFile } from './vttCanvas.js?v=vtt4';
import { renderCharacterSheet, createDefaultCharacter } from './sheetManager.js';
import { renderMonsterTracker, calculateArmorDamage } from './monsterTracker.js';
import { buildSessionMarkdown, buildSessionText, downloadTextFile } from './exporter.js';
import { createFirebaseAdapter } from './realtimeFirebase.js';
import { createP2PAdapter } from './realtimeP2P.js';
import { unlockAudio, isSoundEnabled, setSoundEnabled, playMessageRollSound, playTokenAscendSound } from './soundFx.js?v=vtt4';
import { enqueueImpactRoll } from './impactOverlay.js?v=vtt4';

const THEME_KEY = 'vtt_theme_v1';
const NICK_KEY = 'vtt_nick_v1';
const MODE_KEY = 'vtt_conn_mode_v1';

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

function getActiveMap() {
  const activeId = roomState.session?.activeMapId;
  return roomState.maps.find((m) => m.id === activeId) || roomState.maps[0] || {
    id: 'map_default',
    name: '기본 던전 맵',
    imageUrl: '',
    width: 1600,
    height: 1000,
    gridEnabled: true,
    gridSize: 64,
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

document.getElementById('impactModeBtn')?.addEventListener('click', async () => {
  if (!roomState.isGm) return;
  const next = !Boolean(roomState.session?.impactMode);
  try {
    await adapter.setImpactMode?.(next);
    showToast(next ? '임팩트 모드 ON (모든 참가자 시네마틱 연출)' : '임팩트 모드 OFF');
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

document.querySelectorAll('[data-left-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    leftTab = btn.dataset.leftTab;
    document.querySelectorAll('[data-left-tab]').forEach((b) => b.classList.toggle('active', b === btn));
    document.getElementById('leftTabSheet').classList.toggle('hidden', leftTab !== 'sheet');
    document.getElementById('leftTabMonsters').classList.toggle('hidden', leftTab !== 'monsters');
    document.getElementById('leftTabRules').classList.toggle('hidden', leftTab !== 'rules');
    renderLeftPane();
  });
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
    onTokenMove(tokenId, x, y, isFinal) {
      // Optimistically update local array so canvas never snaps back mid-drag
      const tok = roomState.tokens.find((t) => t.id === tokenId);
      if (tok) {
        tok.x = x;
        tok.y = y;
      }
      if (isFinal) {
        adapter.moveToken(tokenId, x, y);
      } else if (adapter.mode === 'p2p') {
        adapter.moveToken(tokenId, x, y);
      }
    },
    onTokenSelect(tok) {
      selectedTokenId = tok ? tok.id : null;
      if (tok && tok.kind === 'monster' && tok.linkedId) {
        targetMonsterId = tok.linkedId;
      }
      renderSelectedTokenBar();
      renderChatTargetBadge();
      renderLeftPane();
      vttCanvas?.setState({ selectedTokenId, targetTokenId: getTargetTokenId() });
    },
    onPermissionDenied(tok) {
      showToast(`"${tok.name}" 토큰은 GM 또는 소유자만 이동할 수 있습니다.`);
    },
  });
  vttCanvas.setState({ theme, snapToGrid });
}

document.getElementById('zoomInBtn').addEventListener('click', () => vttCanvas?.zoomBy(1.2));
document.getElementById('zoomOutBtn').addEventListener('click', () => vttCanvas?.zoomBy(1 / 1.2));
document.getElementById('zoomResetBtn').addEventListener('click', () => vttCanvas?.resetView());

document.getElementById('snapToggleBtn').addEventListener('click', (e) => {
  snapToGrid = !snapToGrid;
  e.currentTarget.textContent = snapToGrid ? '스냅 ON' : '스냅 OFF';
  vttCanvas?.setState({ snapToGrid });
});

document.getElementById('gridToggleBtn').addEventListener('click', () => {
  const m = getActiveMap();
  if (!roomState.isGm) {
    showToast('격자 설정 변경은 GM만 가능합니다.');
    return;
  }
  adapter.upsertMap({ ...m, gridEnabled: !(m.gridEnabled !== false) });
});

document.getElementById('gridSizeSlider').addEventListener('change', (e) => {
  const m = getActiveMap();
  if (!roomState.isGm) return;
  adapter.upsertMap({ ...m, gridSize: Number(e.target.value) || 64 });
});

document.getElementById('mapSelect').addEventListener('change', (e) => {
  if (!roomState.isGm) return;
  adapter.setActiveMap(e.target.value);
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
function renderChatLog() {
  const el = document.getElementById('chatLog');
  const msgs = roomState.messages || [];
  if (msgs.length === 0) {
    el.innerHTML = `<div class="empty-state"><p>대화를 나누거나 <code>/r 2d6+2</code>로 주사위를 굴려보세요.</p></div>`;
    return;
  }

  el.innerHTML = msgs.map((m) => {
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
  }).join('');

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

  el.scrollTop = el.scrollHeight;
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
            return `<div class="rules-item">
              <div class="rules-item-title"><span>${esc(it.name)}</span><span class="tiny-tag">${esc(it.stat)}</span></div>
              <div class="rules-item-body">${esc(it.trigger)}</div>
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
      renderRulesReference(containerEl);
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
        const expr = `2d6${formatSigned(mod)}`;
        await performRoll(expr, `${char.name} · ${statKey} 판정`, secretRollMode, { dwCheck: true });
      },
      async onMoveRoll(char, move, statKey, mod) {
        const expr = `2d6${formatSigned(mod)}`;
        try {
          const result = rollExpression(expr, { ruleset: 'dungeon_world', dwCheck: true });
          const breakdown = formatRollBreakdown(result);
          const outcomes = move.outcomes || {};
          const outcomeText = result.dwOutcome.tier === 'success'
            ? outcomes.success_10
            : result.dwOutcome.tier === 'partial'
              ? outcomes.partial_7_9
              : outcomes.miss_6;

          await adapter.sendMessage({
            senderName: getMyNickname(),
            type: 'move',
            text: `${char.name} · ${move.name} (${statKey}) → ${breakdown}`,
            isSecret: secretRollMode,
            payload: {
              expression: result.expression,
              total: result.total,
              breakdown,
              moveName: `${char.name} · ${move.name}`.slice(0, 80),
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
        const res = await performRoll(expr, `${char.name} 피해${targetMon ? ` → ${targetMon.name}` : ''}`, false, { dwCheck: false });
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
      onDeleteMonster(mon) {
        if (targetMonsterId === mon.id) targetMonsterId = null;
        adapter.deleteMonster(mon.id);
      },
    });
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
  document.getElementById('gridToggleBtn').textContent = active.gridEnabled !== false ? '격자 ON' : '격자 OFF';
  document.getElementById('gridSizeSlider').value = active.gridSize || 64;
}

function renderSessionInfo() {
  const s = roomState.session;
  if (!s) return;
  document.getElementById('topbarTitle').textContent = s.title || s.code;
  document.getElementById('topbarCodeBtn').textContent = s.code || s.id;
  document.getElementById('topbarRoleBadge').textContent = roomState.isGm ? 'GM' : '플레이어';

  const impactBtn = document.getElementById('impactModeBtn');
  if (impactBtn) {
    const on = Boolean(s.impactMode);
    impactBtn.textContent = on ? '⚡ 임팩트 ON' : '임팩트 OFF';
    impactBtn.classList.toggle('btn-impact-on', on);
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
  const impactOn = Boolean(roomState.session?.impactMode);
  for (const m of messages) {
    if (!m.id || seenMessageIds.has(m.id)) continue;
    seenMessageIds.add(m.id);
    if (m.type === 'roll' || m.type === 'move') {
      if (impactOn) {
        enqueueImpactRoll(m, resolveRollActor(m), {
          onComplete({ tokenId, isCrit, isCombat, isMonster }) {
            if (!tokenId) return;
            const kind = isCrit ? 'critical' : (isCombat ? 'combat' : 'success');
            vttCanvas?.triggerTokenEffect(tokenId, {
              kind,
              isMonster,
              duration: isCrit ? 2400 : (isCombat ? 1900 : 1600),
            });
            playTokenAscendSound(isMonster);
          },
        });
      } else {
        playMessageRollSound(m);
      }
    } else if (m.type === 'damage') {
      playMessageRollSound(m);
    }
  }
}

function onRoomUpdate(nextState) {
  roomState = nextState;
  if (!roomState.session) {
    showLobbyView();
    return;
  }
  processIncomingMessageEffects(roomState.messages);
  renderSessionInfo();
  renderMapToolbar();
  renderChatTargetBadge();
  renderSelectedTokenBar();
  renderChatLog();
  renderLeftPane();
  vttCanvas?.setState({
    map: getActiveMap(),
    tokens: roomState.tokens,
    currentUid: currentUid(),
    isGm: roomState.isGm,
    selectedTokenId,
    targetTokenId: getTargetTokenId(),
    snapToGrid,
    theme,
  });
}

// ============================================================================
// BOOTSTRAP
// ============================================================================
async function bootstrap() {
  applyTheme(theme);
  refreshSoundBtn();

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
