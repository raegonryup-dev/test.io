// Main Application Controller for Web TRPG VTT Platform (Dungeon World + D&D Extensible)
import { loadRuleset, applyCustomJsonOverride, rebuildRulesetIndexes, formatSigned } from './rulesLoader.js';
import { parseCommand, rollExpression, formatRollBreakdown } from './diceEngine.js';
import { createVttCanvas, compressImageFile } from './vttCanvas.js?v=vtt7';
import { renderCharacterSheet, createDefaultCharacter } from './sheetManager.js?v=vtt7';
import { renderMonsterTracker, calculateArmorDamage } from './monsterTracker.js';
import { buildSessionMarkdown, buildSessionText, downloadTextFile } from './exporter.js';
import { createFirebaseAdapter } from './realtimeFirebase.js?v=vtt7';
import { createP2PAdapter } from './realtimeP2P.js?v=vtt7';
import { unlockAudio, isSoundEnabled, setSoundEnabled, playMessageRollSound, playTokenAscendSound } from './soundFx.js?v=vtt7';
import { enqueueImpactRoll } from './impactOverlay.js?v=vtt7';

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
      if (!tok) closeTokenQuickPopover();
      if (tok && tok.kind === 'monster' && tok.linkedId) {
        targetMonsterId = tok.linkedId;
      }
      renderSelectedTokenBar();
      renderChatTargetBadge();
      renderLeftPane();
      vttCanvas?.setState({ selectedTokenId, targetTokenId: getTargetTokenId() });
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
    async onPortalMove(portalId, x, y) {
      if (!roomState.isGm) return;
      const m = getActiveMap();
      if (!m) return;
      const portals = Array.isArray(m.portals) ? structuredClone(m.portals) : [];
      const target = portals.find((pt) => pt.id === portalId);
      if (!target) return;
      target.x = x;
      target.y = y;
      await adapter.upsertMap({ ...m, portals });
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

let miniMenuSubMode = null; // null | 'hp' | 'gold'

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

  const canEdit = roomState.isGm || (tok.ownerUid && tok.ownerUid === currentUid());
  const linkedChar = tok.kind === 'pc' ? getLinkedCharForToken(tok) : null;
  const linkedMon = tok.kind === 'monster' && tok.linkedId
    ? roomState.monsters.find((m) => m.id === tok.linkedId)
    : null;

  quickPopoverTokenId = tok.id;

  const renderMiniMenu = () => {
    const freshTok = roomState.tokens.find((t) => t.id === tok.id) || tok;
    const freshChar = freshTok.kind === 'pc' ? getLinkedCharForToken(freshTok) : null;
    const freshMon = freshTok.kind === 'monster' && freshTok.linkedId
      ? roomState.monsters.find((m) => m.id === freshTok.linkedId)
      : null;

    const hp = Number(freshChar ? freshChar.hp : (freshMon ? freshMon.hp : freshTok.hp)) || 0;
    const maxHp = Number(freshChar ? freshChar.maxHp : (freshMon ? freshMon.maxHp : freshTok.maxHp)) || 10;
    const gold = freshChar ? (Number(freshChar.gold) || 0) : 0;
    const invCount = freshChar ? (freshChar.inventory || []).length : 0;

    let editorHtml = '';
    if (miniMenuSubMode === 'hp' && canEdit) {
      editorHtml = `
        <div class="mini-tok-editor">
          <button type="button" data-hp-step="-5">−5</button>
          <button type="button" data-hp-step="-1">−1</button>
          <input type="number" id="miniHpInput" value="${hp}" min="0" max="999" aria-label="HP 입력" />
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
    }

    pop.innerHTML = `
      <div class="mini-tok-row">
        <button type="button" class="mini-tok hp ${miniMenuSubMode === 'hp' ? 'active' : ''}" id="miniTokHp" title="HP 조절">
          <span class="mini-tok-icon">❤️</span>
          <span class="mini-tok-val">${hp}</span>
          <span class="mini-tok-sub">/${maxHp}</span>
        </button>
        ${freshChar ? `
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
    const estHalf = 135;
    const left = Math.max(estHalf, Math.min(rect.width - estHalf, Math.round(screenPos?.x || rect.width / 2)));
    const top = Math.max(12, Math.min(rect.height - (miniMenuSubMode ? 128 : 76), Math.round(screenPos?.y || rect.height / 2)));
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;

    pop.querySelector('#miniTokHp')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!canEdit) { showToast('본인 소유 토큰 또는 GM만 수정할 수 있습니다.'); return; }
      miniMenuSubMode = miniMenuSubMode === 'hp' ? null : 'hp';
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
      if (freshChar) openBagModal(freshChar);
    });

    pop.querySelector('#miniTokDel')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      closeTokenQuickPopover();
      await adapter.deleteToken(freshTok.id);
      showToast(`"${freshTok.name}" 토큰을 삭제했습니다.`);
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

    if (freshChar) {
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

async function navigateToMapId(targetMapId, pushHistory = true) {
  const curMap = getActiveMap();
  if (!targetMapId || !roomState.maps.some((m) => m.id === targetMapId)) {
    showToast('연결된 대상 맵을 찾을 수 없습니다.');
    return;
  }
  if (pushHistory && curMap && curMap.id !== targetMapId) {
    mapHistoryStack.push(curMap.id);
  }
  closeSceneOverlay();
  closeTokenQuickPopover();
  if (roomState.isGm) {
    await adapter.setActiveMap(targetMapId);
  } else {
    roomState.session.activeMapId = targetMapId;
    renderMapToolbar();
    syncCanvasState();
  }
  renderMapNavBar();
}

document.getElementById('mapBackBtn')?.addEventListener('click', async () => {
  if (mapHistoryStack.length === 0) return;
  const prevId = mapHistoryStack.pop();
  await navigateToMapId(prevId, false);
});

function handlePortalClick(portal) {
  if (!portal) return;
  if (portal.kind === 'scene') {
    openSceneOverlay(portal);
    return;
  }
  if (portal.targetMapId) {
    navigateToMapId(portal.targetMapId, true);
  } else {
    showToast('이 포탈에 연결된 대상 맵이 없습니다. GM이 우클릭해 설정하세요.');
  }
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
// OBSIDIAN-CANVAS STYLE MAP HIERARCHY MINDMAP
// ============================================================================
let mapTreeLinkMode = false;
let mapTreeLinkSourceId = null;

function openMapTreeModal() {
  mapTreeLinkMode = false;
  mapTreeLinkSourceId = null;
  document.getElementById('mapTreeLinkModeBtn')?.classList.remove('btn-impact-on');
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
    ? '연결 모드: 출발 맵(상위) 카드를 먼저 클릭한 뒤 도착 맵(하위) 카드를 클릭하세요.'
    : '화살표 출발지 = 상위 맵 · 도착지 = 하위 맵 · 카드를 드래그해 정리하세요';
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
    graphX: 120 + (idx % 4) * 260,
    graphY: 100 + Math.floor(idx / 4) * 190,
  });
  setTimeout(renderMapTree, 120);
  showToast(`"${name.trim()}" 맵을 트리에 추가했습니다.`);
});

document.getElementById('mapTreeAutoLayoutBtn')?.addEventListener('click', async () => {
  if (!roomState.isGm) return;
  const maps = roomState.maps;
  const links = getMapLinks();
  const hasParent = new Set(links.map((l) => l.to));
  const depth = new Map();

  // BFS depth from root maps
  const queue = maps.filter((m) => !hasParent.has(m.id)).map((m) => ({ id: m.id, d: 0 }));
  if (queue.length === 0 && maps.length > 0) queue.push({ id: maps[0].id, d: 0 });
  while (queue.length > 0) {
    const { id, d } = queue.shift();
    if (depth.has(id) && depth.get(id) <= d) continue;
    depth.set(id, d);
    links.filter((l) => l.from === id).forEach((l) => queue.push({ id: l.to, d: d + 1 }));
  }
  const levels = new Map();
  maps.forEach((m) => {
    const d = depth.get(m.id) ?? 0;
    if (!levels.has(d)) levels.set(d, []);
    levels.get(d).push(m);
  });

  for (const [d, row] of levels.entries()) {
    for (let i = 0; i < row.length; i += 1) {
      const m = row[i];
      const gx = 100 + i * 250;
      const gy = 80 + d * 210;
      m.graphX = gx;
      m.graphY = gy;
      await adapter.upsertMap({ ...m, graphX: gx, graphY: gy });
    }
  }
  renderMapTree();
  showToast('계층 구조에 따라 자동 정렬했습니다.');
});

function renderMapTree() {
  const nodesEl = document.getElementById('mapTreeNodes');
  const svgEl = document.getElementById('mapTreeSvg');
  if (!nodesEl || !svgEl) return;

  const maps = roomState.maps;
  const links = getMapLinks();
  const curId = getActiveMap()?.id;
  const NODE_W = 204;
  const NODE_H = 148;

  const posMap = new Map();
  maps.forEach((m, idx) => {
    const gx = Number.isFinite(Number(m.graphX)) ? Number(m.graphX) : (80 + (idx % 4) * 250);
    const gy = Number.isFinite(Number(m.graphY)) ? Number(m.graphY) : (80 + Math.floor(idx / 4) * 200);
    posMap.set(m.id, { x: gx, y: gy });
  });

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
      const y1 = a.y + NODE_H;
      const x2 = b.x + NODE_W / 2;
      const y2 = b.y;
      const cy = Math.max(40, Math.abs(y2 - y1) * 0.48);
      const d = `M ${x1} ${y1} C ${x1} ${y1 + cy}, ${x2} ${y2 - cy}, ${x2} ${y2}`;
      return `
        <g data-edge-idx="${idx}">
          <path class="edge-hit" d="${d}" stroke="transparent" stroke-width="14" fill="none" />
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

  nodesEl.innerHTML = maps.map((m) => {
    const pos = posMap.get(m.id);
    const pCount = Array.isArray(m.portals) ? m.portals.length : 0;
    const isCur = m.id === curId;
    const isSrc = mapTreeLinkSourceId === m.id;
    const thumbStyle = m.imageUrl ? `background-image:url('${esc(m.imageUrl)}');` : '';
    return `
      <div class="maptree-node ${isCur ? 'is-current' : ''} ${isSrc ? 'is-link-source' : ''}" data-node-id="${esc(m.id)}" style="left:${pos.x}px; top:${pos.y}px;">
        <div class="maptree-node-thumb" style="${thumbStyle}">
          ${isCur ? '<span class="badge badge-gold">현재 위치</span>' : ''}
        </div>
        <div class="maptree-node-body">
          <div class="maptree-node-title">${esc(m.name)}</div>
          <div class="maptree-node-meta">
            <span>핀 ${pCount}개</span>
            <span>${m.width || 1600}×${m.height || 1000}</span>
          </div>
          <div class="maptree-node-actions">
            <button type="button" class="btn btn-primary" data-jump-map="${esc(m.id)}">이동</button>
            ${roomState.isGm ? `<button type="button" class="btn" data-link-map="${esc(m.id)}">${isSrc ? '취소' : '↗ 연결'}</button>` : ''}
          </div>
        </div>
      </div>
    `;
  }).join('');

  drawEdges();

  // Dragging node cards & link interactions
  nodesEl.querySelectorAll('.maptree-node').forEach((card) => {
    const mid = card.dataset.nodeId;
    const m = maps.find((x) => x.id === mid);
    if (!m) return;

    card.querySelector('[data-jump-map]')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      document.getElementById('mapTreeModal')?.classList.add('hidden');
      await navigateToMapId(mid, true);
    });

    card.querySelector('[data-link-map]')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!roomState.isGm) return;
      if (!mapTreeLinkSourceId) {
        mapTreeLinkMode = true;
        mapTreeLinkSourceId = mid;
        document.getElementById('mapTreeLinkModeBtn')?.classList.add('btn-impact-on');
        document.getElementById('mapTreeHint').textContent = `"${m.name}"에서 이어질 하위 맵의 [↗ 연결] 또는 카드를 클릭하세요.`;
        renderMapTree();
      } else if (mapTreeLinkSourceId === mid) {
        mapTreeLinkSourceId = null;
        mapTreeLinkMode = false;
        document.getElementById('mapTreeLinkModeBtn')?.classList.remove('btn-impact-on');
        renderMapTree();
      } else {
        const exists = links.some((l) => l.from === mapTreeLinkSourceId && l.to === mid);
        if (!exists) {
          const next = [...links, { from: mapTreeLinkSourceId, to: mid }];
          roomState.session.mapLinks = next;
          await adapter.setMapLinks?.(next);
          showToast('상위 → 하위 화살표를 연결했습니다!');
        }
        mapTreeLinkSourceId = null;
        mapTreeLinkMode = false;
        document.getElementById('mapTreeLinkModeBtn')?.classList.remove('btn-impact-on');
        renderMapTree();
      }
    });

    card.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      if (mapTreeLinkMode && roomState.isGm) {
        if (!mapTreeLinkSourceId) {
          mapTreeLinkSourceId = mid;
          renderMapTree();
        } else if (mapTreeLinkSourceId !== mid) {
          const exists = links.some((l) => l.from === mapTreeLinkSourceId && l.to === mid);
          if (!exists) {
            const next = [...links, { from: mapTreeLinkSourceId, to: mid }];
            roomState.session.mapLinks = next;
            adapter.setMapLinks?.(next);
            showToast('상위 → 하위 화살표를 연결했습니다!');
          }
          mapTreeLinkSourceId = null;
          mapTreeLinkMode = false;
          document.getElementById('mapTreeLinkModeBtn')?.classList.remove('btn-impact-on');
          renderMapTree();
        }
        return;
      }
      if (!roomState.isGm) return;
      e.preventDefault();
      card.setPointerCapture?.(e.pointerId);
      const startX = e.clientX;
      const startY = e.clientY;
      const orig = posMap.get(mid);
      let moved = false;

      const onMove = (ev) => {
        const nx = Math.max(20, Math.min(2180, Math.round(orig.x + (ev.clientX - startX))));
        const ny = Math.max(20, Math.min(1420, Math.round(orig.y + (ev.clientY - startY))));
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 4) moved = true;
        posMap.set(mid, { x: nx, y: ny });
        card.style.left = `${nx}px`;
        card.style.top = `${ny}px`;
        drawEdges();
      };
      const onUp = async () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        if (moved) {
          const finalPos = posMap.get(mid);
          m.graphX = finalPos.x;
          m.graphY = finalPos.y;
          await adapter.upsertMap({ ...m, graphX: finalPos.x, graphY: finalPos.y });
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  });
}
