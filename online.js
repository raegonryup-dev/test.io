import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
} from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js';
import {
  getFirestore,
  doc,
  setDoc,
  getDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
  increment,
} from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js';

const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyDAtQNDQohcPw7VwVMLxfN2SXqZ-1MXiYk',
  authDomain: 'seraphic-chariot-z3zd3.firebaseapp.com',
  projectId: 'seraphic-chariot-z3zd3',
  storageBucket: 'seraphic-chariot-z3zd3.firebasestorage.app',
  messagingSenderId: '566783434043',
  appId: '1:566783434043:web:77da05691cda42f7a42b1e',
};
const DB_ID = 'custom-mon-db';
const STORAGE_KEY = 'custom_mon_roster_v1';

const app = initializeApp(FIREBASE_CONFIG);
const auth = getAuth(app);
const db = getFirestore(app, DB_ID);
const provider = new GoogleAuthProvider();

const TYPE_MAP = {
  normal: { ko: '노말', color: '#7f8991' }, fire: { ko: '불꽃', color: '#d95729' },
  water: { ko: '물', color: '#3c7fd1' }, grass: { ko: '풀', color: '#4e9b3c' },
  electric: { ko: '전기', color: '#c9a116' }, ice: { ko: '얼음', color: '#49a8a4' },
  fighting: { ko: '격투', color: '#b83842' }, poison: { ko: '독', color: '#8f4aa8' },
  ground: { ko: '땅', color: '#b8763e' }, flying: { ko: '비행', color: '#6b8ec4' },
  psychic: { ko: '에스퍼', color: '#d1566f' }, bug: { ko: '벌레', color: '#7ba127' },
  rock: { ko: '바위', color: '#9c8d57' }, ghost: { ko: '고스트', color: '#525a99' },
  dragon: { ko: '드래곤', color: '#2e5eb8' }, dark: { ko: '악', color: '#4b4554' },
  steel: { ko: '강철', color: '#4f7c8c' }, fairy: { ko: '페어리', color: '#c965a0' },
};

const CHART = {
  normal: { rock: 0.5, ghost: 0, steel: 0.5 },
  fire: { fire: 0.5, water: 0.5, grass: 2, ice: 2, bug: 2, rock: 0.5, dragon: 0.5, steel: 2 },
  water: { fire: 2, water: 0.5, grass: 0.5, ground: 2, rock: 2, dragon: 0.5 },
  electric: { water: 2, electric: 0.5, grass: 0.5, ground: 0, flying: 2, dragon: 0.5 },
  grass: { fire: 0.5, water: 2, grass: 0.5, poison: 0.5, ground: 2, flying: 0.5, bug: 0.5, rock: 2, dragon: 0.5, steel: 0.5 },
  ice: { fire: 0.5, water: 0.5, grass: 2, ice: 0.5, ground: 2, flying: 2, dragon: 2, steel: 0.5 },
  fighting: { normal: 2, ice: 2, poison: 0.5, flying: 0.5, psychic: 0.5, bug: 0.5, rock: 2, ghost: 0, dark: 2, steel: 2, fairy: 0.5 },
  poison: { grass: 2, poison: 0.5, ground: 0.5, rock: 0.5, ghost: 0.5, steel: 0, fairy: 2 },
  ground: { fire: 2, electric: 2, grass: 0.5, poison: 2, flying: 0, bug: 0.5, rock: 2, steel: 2 },
  flying: { electric: 0.5, grass: 2, fighting: 2, bug: 2, rock: 0.5, steel: 0.5 },
  psychic: { fighting: 2, poison: 2, psychic: 0.5, dark: 0, steel: 0.5 },
  bug: { fire: 0.5, grass: 2, fighting: 0.5, poison: 0.5, flying: 0.5, psychic: 2, ghost: 0.5, dark: 2, steel: 0.5, fairy: 0.5 },
  rock: { fire: 2, ice: 2, fighting: 0.5, ground: 0.5, flying: 2, bug: 2, steel: 0.5 },
  ghost: { normal: 0, psychic: 2, ghost: 2, dark: 0.5 },
  dragon: { dragon: 2, steel: 0.5, fairy: 0 },
  dark: { fighting: 0.5, psychic: 2, ghost: 2, dark: 0.5, fairy: 0.5 },
  steel: { fire: 0.5, water: 0.5, electric: 0.5, ice: 2, rock: 2, steel: 0.5, fairy: 2 },
  fairy: { fire: 0.5, fighting: 2, poison: 0.5, dragon: 2, dark: 2, steel: 0.5 },
};

function calcRealStats(base) {
  return {
    hp: Math.floor(((2 * base.hp + 31) * 50) / 100) + 60,
    atk: Math.floor(((2 * base.atk + 31) * 50) / 100) + 5,
    def: Math.floor(((2 * base.def + 31) * 50) / 100) + 5,
    spa: Math.floor(((2 * base.spa + 31) * 50) / 100) + 5,
    spd: Math.floor(((2 * base.spd + 31) * 50) / 100) + 5,
    spe: Math.floor(((2 * base.spe + 31) * 50) / 100) + 5,
  };
}
function getTypeMult(atkType, defTypes) {
  const row = CHART[atkType] || {};
  return defTypes.reduce((acc, dt) => acc * (row[dt] !== undefined ? row[dt] : 1), 1);
}
function stageMult(s) {
  const c = Math.max(-6, Math.min(6, s || 0));
  return c >= 0 ? (2 + c) / 2 : 2 / (2 - c);
}
function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function loadRoster() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}
function sanitizeMonForCloud(mon) {
  const clone = structuredClone(mon);
  if (clone.image && clone.image.startsWith('data:') && clone.image.length > 80000) {
    clone.image = '';
  }
  return clone;
}
function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

// Inject Online Tab & Panel dynamically
const tabsEl = document.querySelector('.tabs');
const onlineTabBtn = document.createElement('button');
onlineTabBtn.className = 'tab-btn';
onlineTabBtn.dataset.tab = 'online';
onlineTabBtn.textContent = '온라인 대전';
tabsEl.insertBefore(onlineTabBtn, document.getElementById('sfxToggleBtn'));

const onlinePanel = document.createElement('section');
onlinePanel.className = 'panel';
onlinePanel.id = 'panel-online';
onlinePanel.innerHTML = `
  <div class="card">
    <div class="card-title">
      <span>🌐 온라인 1v1 대전 (Firebase Firestore 실시간)</span>
      <div class="actions" id="onAuthArea">
        <button class="btn btn-sm btn-primary" id="onLoginBtn">Google 로그인</button>
      </div>
    </div>
    <div id="onAuthHint" class="muted">실시간 방 만들기, 대기방 참가, 랭킹 기록을 사용하려면 Google 로그인을 해 주세요.</div>
  </div>

  <div id="onLobbyWrap" style="display:none;">
    <div class="card">
      <div class="card-title"><span>방 만들기 / 코드로 참가</span></div>
      <div class="row" style="margin-bottom:8px;">
        <label class="field">출전 포켓몬 (도감에서 선택)
          <select id="onMonSelect"></select>
        </label>
        <label class="field">방 코드 (참가 시 입력)
          <input type="text" id="onRoomCodeInput" placeholder="예: A3K9P2" maxlength="6" style="text-transform:uppercase;" />
        </label>
      </div>
      <div class="actions">
        <button class="btn btn-primary" id="onCreateRoomBtn">새 방 만들기</button>
        <button class="btn" id="onJoinRoomBtn">코드로 참가</button>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>실시간 대기방 목록</span></div>
      <div id="onRoomsList" class="muted">불러오는 중...</div>
    </div>

    <div class="card">
      <div class="card-title"><span>🏆 랭킹 TOP 10</span></div>
      <div id="onRankingList" class="muted">불러오는 중...</div>
    </div>
  </div>

  <div id="onRoomWrap" style="display:none;">
    <div class="card">
      <div class="card-title">
        <span>방 코드: <strong id="onActiveCode" style="color:var(--ui-gold); letter-spacing:0.12em;"></strong></span>
        <button class="btn btn-sm btn-danger" id="onLeaveRoomBtn">나가기</button>
      </div>
      <div id="onRoomStatus" class="muted" style="margin-bottom:10px;">상대방 대기 중...</div>

      <div class="row" id="onVersusHud" style="margin-bottom:10px;"></div>
      <div id="onMoveArea" class="move-buttons" style="margin-bottom:10px; border-radius:6px;"></div>
      <div class="battle-log" id="onBattleLog"><div class="muted">배틀 로그가 여기에 표시됩니다.</div></div>
    </div>
  </div>
`;
document.querySelector('.app').appendChild(onlinePanel);

onlineTabBtn.addEventListener('click', () => {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  onlineTabBtn.classList.add('active');
  onlinePanel.classList.add('active');
  syncOnlineMonSelect();
});

function syncOnlineMonSelect() {
  const sel = document.getElementById('onMonSelect');
  const arr = loadRoster();
  sel.innerHTML = arr.length
    ? arr.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')
    : '<option value="">먼저 도감에서 포켓몬을 저장하세요</option>';
}

let currentUser = null;
let unsubLobby = null;
let unsubRank = null;
let unsubRoom = null;
let activeRoomId = null;
let resolvingTurn = false;
let recordedResultFor = null;

function subscribeLobbyAndRankings() {
  if (unsubLobby) unsubLobby();
  if (unsubRank) unsubRank();

  const roomsQ = query(collection(db, 'rooms'), where('status', '==', 'waiting'), limit(15));
  unsubLobby = onSnapshot(roomsQ, (snap) => {
    const box = document.getElementById('onRoomsList');
    if (snap.empty) {
      box.innerHTML = '<div class="muted">현재 대기 중인 방이 없습니다. 새 방을 만들어 보세요!</div>';
      return;
    }
    box.innerHTML = snap.docs.map(d => {
      const r = d.data();
      return `
        <div style="display:flex; justify-content:space-between; align-items:center; padding:7px 0; border-bottom:1px dashed var(--ui-border);">
          <span><strong>${esc(d.id)}</strong> · ${esc(r.hostName)} (${esc(r.hostMon?.name || '?')})</span>
          <button class="btn btn-sm btn-primary" data-join="${esc(d.id)}">참가</button>
        </div>
      `;
    }).join('');
    box.querySelectorAll('[data-join]').forEach(btn => {
      btn.addEventListener('click', () => joinRoom(btn.dataset.join));
    });
  }, (err) => {
    document.getElementById('onRoomsList').innerHTML = `<div class="muted">대기방 오류: ${esc(err.message)}</div>`;
  });

  const rankQ = query(collection(db, 'rankings'), orderBy('wins', 'desc'), limit(10));
  unsubRank = onSnapshot(rankQ, (snap) => {
    const box = document.getElementById('onRankingList');
    if (snap.empty) {
      box.innerHTML = '<div class="muted">아직 기록이 없습니다. 첫 승리를 거둬보세요!</div>';
      return;
    }
    box.innerHTML = snap.docs.map((d, i) => {
      const r = d.data();
      return `<div style="display:flex; justify-content:space-between; padding:4px 0; border-bottom:1px dashed var(--ui-border);">
        <span>${i + 1}. <strong>${esc(r.name || '익명')}</strong></span>
        <span>${r.wins || 0}승 / ${r.losses || 0}패</span>
      </div>`;
    }).join('');
  }, (err) => {
    document.getElementById('onRankingList').innerHTML = `<div class="muted">랭킹 오류: ${esc(err.message)}</div>`;
  });
}

onAuthStateChanged(auth, (user) => {
  currentUser = user;
  const authArea = document.getElementById('onAuthArea');
  const hint = document.getElementById('onAuthHint');
  const lobby = document.getElementById('onLobbyWrap');
  const roomWrap = document.getElementById('onRoomWrap');

  if (user) {
    authArea.innerHTML = `<span class="muted" style="font-weight:700;">${esc(user.displayName || user.email)}</span>
      <button class="btn btn-sm" id="onLogoutBtn">로그아웃</button>`;
    document.getElementById('onLogoutBtn').addEventListener('click', () => signOut(auth));
    hint.textContent = '로그인 완료! 방을 만들거나 대기방에 참가하세요.';
    lobby.style.display = activeRoomId ? 'none' : 'block';
    roomWrap.style.display = activeRoomId ? 'block' : 'none';
    syncOnlineMonSelect();
    subscribeLobbyAndRankings();
  } else {
    authArea.innerHTML = `<button class="btn btn-sm btn-primary" id="onLoginBtn">Google 로그인</button>`;
    document.getElementById('onLoginBtn').addEventListener('click', () =>
      signInWithPopup(auth, provider).catch(err => alert('로그인 실패: ' + err.message))
    );
    hint.textContent = '실시간 방 만들기, 대기방 참가, 랭킹 기록을 사용하려면 Google 로그인을 해 주세요.';
    lobby.style.display = 'none';
    roomWrap.style.display = 'none';
    if (unsubLobby) { unsubLobby(); unsubLobby = null; }
    if (unsubRank) { unsubRank(); unsubRank = null; }
    if (unsubRoom) { unsubRoom(); unsubRoom = null; }
  }
});

document.getElementById('onLoginBtn')?.addEventListener('click', () =>
  signInWithPopup(auth, provider).catch(err => alert('로그인 실패: ' + err.message))
);

function getSelectedMon() {
  const arr = loadRoster();
  const id = document.getElementById('onMonSelect').value;
  return arr.find(m => m.id === id) || arr[0] || null;
}

document.getElementById('onCreateRoomBtn').addEventListener('click', async () => {
  if (!currentUser) return alert('먼저 Google 로그인을 해 주세요.');
  const mon = getSelectedMon();
  if (!mon) return alert('먼저 도감/제작 탭에서 포켓몬을 저장해 주세요.');
  const code = makeCode();
  const clean = sanitizeMonForCloud(mon);
  const real = calcRealStats(clean.stats);

  await setDoc(doc(db, 'rooms', code), {
    status: 'waiting',
    hostUid: currentUser.uid,
    hostName: currentUser.displayName || 'Player 1',
    hostMon: clean,
    hostReal: real,
    hostHp: real.hp,
    hostStatus: null,
    hostStages: { atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
    guestUid: null,
    guestName: null,
    guestMon: null,
    guestReal: null,
    guestHp: 0,
    guestStatus: null,
    guestStages: { atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
    turn: 1,
    turnMoves: { host: null, guest: null },
    logs: [`방 ${code} 생성됨. 상대방 대기 중...`],
    winnerUid: null,
    createdAt: serverTimestamp(),
  });
  enterRoom(code);
});

document.getElementById('onJoinRoomBtn').addEventListener('click', () => {
  const code = document.getElementById('onRoomCodeInput').value.trim().toUpperCase();
  if (code.length < 4) return alert('올바른 방 코드를 입력해 주세요.');
  joinRoom(code);
});

async function joinRoom(code) {
  if (!currentUser) return alert('먼저 Google 로그인을 해 주세요.');
  const mon = getSelectedMon();
  if (!mon) return alert('먼저 도감/제작 탭에서 포켓몬을 저장해 주세요.');
  const ref = doc(db, 'rooms', code);
  const snap = await getDoc(ref);
  if (!snap.exists()) return alert('존재하지 않는 방 코드입니다.');
  const data = snap.data();
  if (data.hostUid === currentUser.uid) { enterRoom(code); return; }
  if (data.status !== 'waiting' && data.guestUid !== currentUser.uid) return alert('이미 진행 중인 방입니다.');

  const clean = sanitizeMonForCloud(mon);
  const real = calcRealStats(clean.stats);
  await updateDoc(ref, {
    status: 'playing',
    guestUid: currentUser.uid,
    guestName: currentUser.displayName || 'Player 2',
    guestMon: clean,
    guestReal: real,
    guestHp: real.hp,
    logs: [...(data.logs || []), `${currentUser.displayName || 'Player 2'} (${clean.name}) 참가! 배틀 시작!`],
  });
  enterRoom(code);
}

function enterRoom(code) {
  activeRoomId = code;
  recordedResultFor = null;
  document.getElementById('onLobbyWrap').style.display = 'none';
  document.getElementById('onRoomWrap').style.display = 'block';
  document.getElementById('onActiveCode').textContent = code;
  if (unsubRoom) unsubRoom();
  unsubRoom = onSnapshot(doc(db, 'rooms', code), (snap) => {
    if (!snap.exists()) { leaveRoom(false); return; }
    renderRoom(snap.data());
  });
}

async function leaveRoom(removeIfHost = true) {
  const code = activeRoomId;
  activeRoomId = null;
  if (unsubRoom) { unsubRoom(); unsubRoom = null; }
  if (removeIfHost && code && currentUser) {
    try {
      const snap = await getDoc(doc(db, 'rooms', code));
      if (snap.exists() && snap.data().hostUid === currentUser.uid && snap.data().status === 'waiting') {
        await deleteDoc(doc(db, 'rooms', code));
      }
    } catch {}
  }
  document.getElementById('onRoomWrap').style.display = 'none';
  if (currentUser) document.getElementById('onLobbyWrap').style.display = 'block';
}
document.getElementById('onLeaveRoomBtn').addEventListener('click', () => leaveRoom(true));

async function recordRanking(isWin) {
  if (!currentUser) return;
  const rRef = doc(db, 'rankings', currentUser.uid);
  await setDoc(rRef, {
    name: currentUser.displayName || '익명',
    wins: increment(isWin ? 1 : 0),
    losses: increment(isWin ? 0 : 1),
    updatedAt: serverTimestamp(),
  }, { merge: true });
}

function renderRoom(r) {
  const isHost = currentUser && r.hostUid === currentUser.uid;
  const myRole = isHost ? 'host' : 'guest';
  const myMon = isHost ? r.hostMon : r.guestMon;
  const oppMon = isHost ? r.guestMon : r.hostMon;

  const statusEl = document.getElementById('onRoomStatus');
  if (r.status === 'waiting') statusEl.textContent = `상대방 대기 중... (위 방 코드 ${activeRoomId}를 친구에게 공유하세요)`;
  else if (r.status === 'finished') {
    const won = r.winnerUid === currentUser.uid;
    statusEl.textContent = won ? '🎉 승리했습니다! 랭킹에 기록되었습니다.' : '💀 패배했습니다. 랭킹에 기록되었습니다.';
    if (recordedResultFor !== activeRoomId) {
      recordedResultFor = activeRoomId;
      recordRanking(won).catch(() => {});
    }
  } else {
    const mySubmitted = r.turnMoves?.[myRole] !== null && r.turnMoves?.[myRole] !== undefined;
    statusEl.textContent = mySubmitted ? `턴 ${r.turn} · 상대방 기술 선택 대기 중...` : `턴 ${r.turn} · 기술을 선택하세요!`;
  }

  const hud = document.getElementById('onVersusHud');
  const card = (label, name, mon, hp, real) => {
    if (!mon) return `<div class="mon-card"><div class="muted">${label} 대기 중...</div></div>`;
    const pct = Math.max(0, Math.min(100, (hp / real.hp) * 100));
    const col = pct > 50 ? 'var(--hp-high)' : pct > 20 ? 'var(--hp-mid)' : 'var(--hp-low)';
    return `<div class="mon-card">
      <div class="mon-head">
        <div class="mon-avatar">${mon.image ? `<img src="${esc(mon.image)}" />` : esc(mon.emoji || '✨')}</div>
        <div><div class="mon-name">${esc(mon.name)}</div><div class="muted">${esc(name || label)}</div></div>
      </div>
      <div class="hp-bar-wrap"><div class="hp-bar" style="width:${pct}%; background:${col};"></div></div>
      <div class="muted" style="text-align:right;">HP ${Math.max(0, hp)} / ${real.hp}</div>
    </div>`;
  };
  hud.innerHTML = card('호스트', r.hostName, r.hostMon, r.hostHp, r.hostReal) +
                  card('도전자', r.guestName, r.guestMon, r.guestHp, r.guestReal);

  const moveArea = document.getElementById('onMoveArea');
  if (r.status === 'playing' && myMon) {
    const mySubmitted = r.turnMoves?.[myRole] !== null && r.turnMoves?.[myRole] !== undefined;
    moveArea.innerHTML = myMon.moves.map((m, idx) => {
      const t = TYPE_MAP[m.type] || { ko: m.type, color: '#666' };
      return `<button class="move-btn" style="background:${t.color}" data-midx="${idx}" ${mySubmitted ? 'disabled' : ''}>
        <div class="move-btn-title"><span>${esc(m.name)}</span><span class="eff-tag">${t.ko}</span></div>
        <div class="move-btn-meta"><span>${m.cat === 'physical' ? '물리' : m.cat === 'special' ? '특수' : '변화'}</span><span>위력 ${m.power || '-'}</span></div>
      </button>`;
    }).join('');
    moveArea.querySelectorAll('[data-midx]').forEach(btn => {
      btn.addEventListener('click', () => submitOnlineMove(myRole, Number(btn.dataset.midx)));
    });
  } else {
    moveArea.innerHTML = '';
  }

  const logEl = document.getElementById('onBattleLog');
  logEl.innerHTML = (r.logs || []).map(l => `<div>${esc(l)}</div>`).join('');
  logEl.scrollTop = logEl.scrollHeight;

  // Host resolves turn when both moves are submitted
  if (isHost && r.status === 'playing' && !resolvingTurn &&
      r.turnMoves?.host !== null && r.turnMoves?.host !== undefined &&
      r.turnMoves?.guest !== null && r.turnMoves?.guest !== undefined) {
    resolvingTurn = true;
    resolveOnlineTurn(activeRoomId, r).finally(() => { resolvingTurn = false; });
  }
}

async function submitOnlineMove(role, moveIdx) {
  await updateDoc(doc(db, 'rooms', activeRoomId), {
    [`turnMoves.${role}`]: moveIdx,
  });
}

async function resolveOnlineTurn(roomId, r) {
  const mH = r.hostMon.moves[r.turnMoves.host];
  const mG = r.guestMon.moves[r.turnMoves.guest];
  let hostHp = r.hostHp, guestHp = r.guestHp;
  const hostStages = { ...(r.hostStages || { atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }) };
  const guestStages = { ...(r.guestStages || { atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }) };
  const logs = [...(r.logs || []), `— 턴 ${r.turn} —`];
  let status = 'playing', winnerUid = null;

  function applyHit(atkMon, atkReal, atkSt, defMon, defReal, defSt, defHp, move) {
    if (move.cat === 'status') {
      logs.push(`${atkMon.name}의 ${move.name}! (변화기)`);
      if (move.effect === 'heal') {
        const heal = Math.floor(atkReal.hp * 0.5);
        logs.push(`${atkMon.name} HP +${heal}`);
        return { defHp, atkHeal: heal };
      }
      if (move.effect === 'atk_up') { atkSt.atk = Math.min(6, atkSt.atk + 2); logs.push(`${atkMon.name} 공격 +2!`); }
      if (move.effect === 'spa_up') { atkSt.spa = Math.min(6, atkSt.spa + 2); logs.push(`${atkMon.name} 특공 +2!`); }
      if (move.effect === 'spe_up') { atkSt.spe = Math.min(6, atkSt.spe + 2); logs.push(`${atkMon.name} 스피드 +2!`); }
      return { defHp, atkHeal: 0 };
    }
    const mult = getTypeMult(move.type, defMon.types);
    if (mult === 0 || (move.type === 'ground' && defMon.ability === 'levitate')) {
      logs.push(`${atkMon.name}의 ${move.name}! 하지만 효과가 없었다.`);
      return { defHp, atkHeal: 0 };
    }
    const isPhys = move.cat === 'physical';
    let a = isPhys ? atkReal.atk * stageMult(atkSt.atk) : atkReal.spa * stageMult(atkSt.spa);
    let d = isPhys ? defReal.def * stageMult(defSt.def) : defReal.spd * stageMult(defSt.spd);
    if (isPhys && atkMon.ability === 'hugepower') a *= 1.5;
    const stab = atkMon.types.includes(move.type) ? (atkMon.ability === 'adapt' ? 2.0 : 1.5) : 1.0;
    const crit = Math.random() < 0.0625;
    let dmg = Math.floor(((((2 * 50) / 5 + 2) * move.power * (a / d)) / 50 + 2) * stab * mult * (crit ? 1.5 : 1) * (0.85 + Math.random() * 0.15));
    if (defMon.ability === 'multiscale' && defHp === defReal.hp) dmg = Math.floor(dmg * 0.5);
    dmg = Math.max(1, dmg);
    if (defMon.ability === 'sturdy' && defHp === defReal.hp && dmg >= defHp) dmg = defHp - 1;
    const nextHp = Math.max(0, defHp - dmg);
    logs.push(`${atkMon.name}의 ${move.name}! ${defMon.name}에게 ${dmg} 피해${crit ? ' (급소!)' : ''}${mult >= 2 ? ' (효과 굉장!)' : ''}`);
    return { defHp: nextHp, atkHeal: 0 };
  }

  const hSpe = r.hostReal.spe * stageMult(hostStages.spe);
  const gSpe = r.guestReal.spe * stageMult(guestStages.spe);
  const hostFirst = (mH.priority || 0) !== (mG.priority || 0)
    ? (mH.priority || 0) > (mG.priority || 0)
    : hSpe >= gSpe;

  if (hostFirst) {
    const res1 = applyHit(r.hostMon, r.hostReal, hostStages, r.guestMon, r.guestReal, guestStages, guestHp, mH);
    guestHp = res1.defHp; hostHp = Math.min(r.hostReal.hp, hostHp + res1.atkHeal);
    if (guestHp <= 0) { status = 'finished'; winnerUid = r.hostUid; logs.push(`${r.guestMon.name} 쓰러짐! ${r.hostName} 승리!`); }
    else {
      const res2 = applyHit(r.guestMon, r.guestReal, guestStages, r.hostMon, r.hostReal, hostStages, hostHp, mG);
      hostHp = res2.defHp; guestHp = Math.min(r.guestReal.hp, guestHp + res2.atkHeal);
      if (hostHp <= 0) { status = 'finished'; winnerUid = r.guestUid; logs.push(`${r.hostMon.name} 쓰러짐! ${r.guestName} 승리!`); }
    }
  } else {
    const res1 = applyHit(r.guestMon, r.guestReal, guestStages, r.hostMon, r.hostReal, hostStages, hostHp, mG);
    hostHp = res1.defHp; guestHp = Math.min(r.guestReal.hp, guestHp + res1.atkHeal);
    if (hostHp <= 0) { status = 'finished'; winnerUid = r.guestUid; logs.push(`${r.hostMon.name} 쓰러짐! ${r.guestName} 승리!`); }
    else {
      const res2 = applyHit(r.hostMon, r.hostReal, hostStages, r.guestMon, r.guestReal, guestStages, guestHp, mH);
      guestHp = res2.defHp; hostHp = Math.min(r.hostReal.hp, hostHp + res2.atkHeal);
      if (guestHp <= 0) { status = 'finished'; winnerUid = r.hostUid; logs.push(`${r.guestMon.name} 쓰러짐! ${r.hostName} 승리!`); }
    }
  }

  await updateDoc(doc(db, 'rooms', roomId), {
    hostHp, guestHp, hostStages, guestStages,
    status, winnerUid,
    turn: r.turn + 1,
    turnMoves: { host: null, guest: null },
    logs: logs.slice(-40),
  });
}
