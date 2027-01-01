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

const CMR = window.CMR;
const {
  TYPE_MAP, ABILITIES, STATUS_META,
  sleep, loadRoster, calcRealStats, getTypeMult, stageMult,
  esc, playSfx, createBattleStage,
} = CMR;

const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyDAtQNDQohcPw7VwVMLxfN2SXqZ-1MXiYk',
  authDomain: 'seraphic-chariot-z3zd3.firebaseapp.com',
  projectId: 'seraphic-chariot-z3zd3',
  storageBucket: 'seraphic-chariot-z3zd3.firebasestorage.app',
  messagingSenderId: '566783434043',
  appId: '1:566783434043:web:77da05691cda42f7a42b1e',
};
const DB_ID = 'custom-mon-db';

const app = initializeApp(FIREBASE_CONFIG);
const auth = getAuth(app);
const db = getFirestore(app, DB_ID);
const provider = new GoogleAuthProvider();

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

// Inject Online Tab & Panel cleanly into main UI
const tabsEl = document.getElementById('mainTabs');
const onlineTabBtn = document.createElement('button');
onlineTabBtn.className = 'tab-btn';
onlineTabBtn.dataset.tab = 'online';
onlineTabBtn.textContent = '온라인';
tabsEl.appendChild(onlineTabBtn);

const onlinePanel = document.createElement('section');
onlinePanel.className = 'panel';
onlinePanel.id = 'panel-online';
onlinePanel.innerHTML = `
  <div class="card">
    <div class="card-title">
      <span>🌐 온라인 1v1 실시간 대전</span>
      <div class="actions" id="onAuthArea">
        <button class="btn btn-sm btn-primary" id="onLoginBtn">Google 로그인</button>
      </div>
    </div>
    <div id="onAuthHint" class="muted">실시간 방 만들기, 대기방 참가, 랭킹 기록을 사용하려면 Google 로그인을 해 주세요.</div>
  </div>

  <div id="onLobbyWrap" style="display:none;">
    <div class="card">
      <div class="card-title"><span>방 만들기 / 코드 참가</span></div>
      <div class="row" style="margin-bottom:10px;">
        <label class="field">출전 포켓몬
          <select id="onMonSelect"></select>
        </label>
        <label class="field">바이옴 (방 생성 시)
          <select id="onBiomeSelect">
            <option value="plains">초원 (Plains)</option>
            <option value="volcano">화산 (Volcano)</option>
            <option value="sea">바다 (Sea)</option>
            <option value="forest">밤의 숲 (Forest)</option>
            <option value="space">우주 (Space)</option>
          </select>
        </label>
        <label class="field">방 코드 (참가 시)
          <input type="text" id="onRoomCodeInput" placeholder="예: A3K9P2" maxlength="6" style="text-transform:uppercase; font-weight:800; letter-spacing:0.12em;" />
        </label>
      </div>
      <div class="actions">
        <button class="btn btn-gold" id="onCreateRoomBtn">✨ 새 방 만들기</button>
        <button class="btn btn-primary" id="onJoinRoomBtn">코드로 참가</button>
      </div>
    </div>

    <div class="row" style="grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));">
      <div class="card">
        <div class="card-title"><span>실시간 대기방</span></div>
        <div id="onRoomsList" class="muted">불러오는 중...</div>
      </div>

      <div class="card">
        <div class="card-title"><span>🏆 랭킹 TOP 10</span></div>
        <div id="onRankingList" class="muted">불러오는 중...</div>
      </div>
    </div>
  </div>

  <div id="onRoomWrap" style="display:none;">
    <div class="card" style="padding:10px 14px;">
      <div class="card-title" style="margin-bottom:0;">
        <div class="actions">
          <span>방 코드 <strong id="onActiveCode" style="color:var(--gold); letter-spacing:0.14em; font-size:16px;"></strong></span>
          <button class="btn btn-sm" id="onCopyCodeBtn">코드 복사</button>
        </div>
        <button class="btn btn-sm btn-danger" id="onLeaveRoomBtn">나가기</button>
      </div>
    </div>

    <!-- Identical PokeRogue Battle Stage mounted here! -->
    <div id="onlineStageWrap"></div>

    <div class="card">
      <div class="card-title"><span>온라인 배틀 로그</span></div>
      <div class="battle-log" id="onBattleLog"><div class="muted">배틀 로그가 여기에 표시됩니다.</div></div>
    </div>
  </div>
`;
document.querySelector('.app').appendChild(onlinePanel);

// Mount unified PokeRogue BattleStageRenderer for Online Battle
const onlineStage = createBattleStage(document.getElementById('onlineStageWrap'), { biome: 'plains' });

onlineTabBtn.addEventListener('click', () => {
  playSfx('click');
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b === onlineTabBtn));
  document.querySelectorAll('.panel').forEach(p => p.classList.toggle('active', p === onlinePanel));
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
let replayingTurn = false;
let lastReplayedTurnId = 0;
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
      const mon = r.hostMon || {};
      return `
        <div class="room-row">
          <div style="display:flex; align-items:center; gap:9px; min-width:0;">
            <div class="mon-avatar" style="width:40px; height:40px; font-size:20px;">${mon.image ? `<img src="${esc(mon.image)}" />` : esc(mon.emoji || '✨')}</div>
            <div style="min-width:0;">
              <div><strong style="color:var(--gold); letter-spacing:0.08em;">${esc(d.id)}</strong> · ${esc(r.hostName)}</div>
              <div class="muted">${esc(mon.name || '?')}</div>
            </div>
          </div>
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
      const topCls = i === 0 ? 'top1' : i === 1 ? 'top2' : i === 2 ? 'top3' : '';
      return `<div class="rank-row">
        <div><span class="rank-num ${topCls}">${i + 1}</span><strong>${esc(r.name || '익명')}</strong></div>
        <span class="muted" style="font-weight:700;">${r.wins || 0}승 ${r.losses || 0}패</span>
      </div>`;
    }).join('');
  }, (err) => {
    document.getElementById('onRankingList').innerHTML = `<div class="muted">랭킹 오류: ${esc(err.message)}</div>`;
  });
}

function bindLoginBtn() {
  document.getElementById('onLoginBtn')?.addEventListener('click', () =>
    signInWithPopup(auth, provider).catch(err => alert('로그인 실패: ' + err.message))
  );
}
bindLoginBtn();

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
    hint.textContent = '로그인 완료! 방을 만들거나 대기방에 참가하면 동일한 PokeRogue 연출로 실시간 대전이 시작됩니다.';
    lobby.style.display = activeRoomId ? 'none' : 'block';
    roomWrap.style.display = activeRoomId ? 'block' : 'none';
    syncOnlineMonSelect();
    subscribeLobbyAndRankings();
  } else {
    authArea.innerHTML = `<button class="btn btn-sm btn-primary" id="onLoginBtn">Google 로그인</button>`;
    bindLoginBtn();
    hint.textContent = '실시간 방 만들기, 대기방 참가, 랭킹 기록을 사용하려면 Google 로그인을 해 주세요.';
    lobby.style.display = 'none';
    roomWrap.style.display = 'none';
    if (unsubLobby) { unsubLobby(); unsubLobby = null; }
    if (unsubRank) { unsubRank(); unsubRank = null; }
    if (unsubRoom) { unsubRoom(); unsubRoom = null; }
  }
});

document.getElementById('onCopyCodeBtn').addEventListener('click', () => {
  if (!activeRoomId) return;
  navigator.clipboard?.writeText(activeRoomId).then(() => {
    playSfx('select');
    const b = document.getElementById('onCopyCodeBtn');
    const old = b.textContent;
    b.textContent = '복사됨!';
    setTimeout(() => { b.textContent = old; }, 1200);
  }).catch(() => alert('방 코드: ' + activeRoomId));
});

function getSelectedMon() {
  const arr = loadRoster();
  const id = document.getElementById('onMonSelect').value;
  return arr.find(m => m.id === id) || arr[0] || null;
}

document.getElementById('onCreateRoomBtn').addEventListener('click', async () => {
  if (!currentUser) return alert('먼저 Google 로그인을 해 주세요.');
  const mon = getSelectedMon();
  if (!mon) return alert('먼저 도감 탭에서 포켓몬을 저장해 주세요.');
  playSfx('step');
  const code = makeCode();
  const clean = sanitizeMonForCloud(mon);
  const real = calcRealStats(clean.stats);
  const biome = document.getElementById('onBiomeSelect').value || 'plains';

  await setDoc(doc(db, 'rooms', code), {
    status: 'waiting',
    biome,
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
    turnId: 0,
    turnMoves: { host: null, guest: null },
    lastEvents: [],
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
  if (!mon) return alert('먼저 도감 탭에서 포켓몬을 저장해 주세요.');
  const ref = doc(db, 'rooms', code);
  const snap = await getDoc(ref);
  if (!snap.exists()) return alert('존재하지 않는 방 코드입니다.');
  const data = snap.data();
  if (data.hostUid === currentUser.uid) { enterRoom(code); return; }
  if (data.status !== 'waiting' && data.guestUid !== currentUser.uid) return alert('이미 진행 중인 방입니다.');

  playSfx('summon');
  const clean = sanitizeMonForCloud(mon);
  const real = calcRealStats(clean.stats);
  await updateDoc(ref, {
    status: 'playing',
    guestUid: currentUser.uid,
    guestName: currentUser.displayName || 'Player 2',
    guestMon: clean,
    guestReal: real,
    guestHp: real.hp,
    guestStatus: null,
    guestStages: { atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
    logs: [...(data.logs || []), `${currentUser.displayName || 'Player 2'} (${clean.name}) 참가! 배틀 시작!`],
  });
  enterRoom(code);
}

function enterRoom(code) {
  activeRoomId = code;
  recordedResultFor = null;
  lastReplayedTurnId = 0;
  replayingTurn = false;
  document.getElementById('onLobbyWrap').style.display = 'none';
  document.getElementById('onRoomWrap').style.display = 'block';
  document.getElementById('onActiveCode').textContent = code;
  if (unsubRoom) unsubRoom();
  unsubRoom = onSnapshot(doc(db, 'rooms', code), (snap) => {
    if (!snap.exists()) { leaveRoom(false); return; }
    handleRoomSnapshot(snap.data());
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
document.getElementById('onLeaveRoomBtn').addEventListener('click', () => { playSfx('click'); leaveRoom(true); });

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

function roleToVisualSide(role, myRole) {
  return role === myRole ? 'p1' : 'p2';
}

function buildFighterFromRoom(r, role) {
  const mon = role === 'host' ? r.hostMon : r.guestMon;
  const real = role === 'host' ? r.hostReal : r.guestReal;
  if (!mon || !real) return null;
  return {
    mon,
    real,
    maxHp: real.hp,
    hp: role === 'host' ? r.hostHp : r.guestHp,
    status: role === 'host' ? r.hostStatus : r.guestStatus,
    stages: role === 'host' ? r.hostStages : r.guestStages,
    trainer: role === 'host' ? r.hostName : r.guestName,
  };
}

function renderRoomLogs(logs) {
  const logEl = document.getElementById('onBattleLog');
  logEl.innerHTML = (logs || []).map(l =>
    `<div class="${String(l).startsWith('—') ? 'log-turn' : ''}">${esc(l)}</div>`
  ).join('');
  logEl.scrollTop = logEl.scrollHeight;
}

function renderStaticRoomState(r, myRole) {
  const oppRole = myRole === 'host' ? 'guest' : 'host';
  const myFighter = buildFighterFromRoom(r, myRole);
  const oppFighter = buildFighterFromRoom(r, oppRole);

  onlineStage.setBiome(r.biome || 'plains');
  onlineStage.renderFighter('p1', myFighter);
  onlineStage.renderFighter('p2', oppFighter);

  if (r.status === 'waiting') {
    onlineStage.setDialog(`상대방을 기다리는 중입니다... 방 코드 [${activeRoomId}]를 공유하세요!`, '대기 중');
    onlineStage.renderMoves([], null, true);
  } else if (r.status === 'finished') {
    const won = r.winnerUid === currentUser.uid;
    onlineStage.setDialog(
      won ? `🎉 승리했습니다! 전적이 랭킹에 기록되었습니다.` : `💀 패배했습니다. 다시 도전해 보세요!`,
      '배틀 종료'
    );
    onlineStage.renderMoves([], null, true);
    if (recordedResultFor !== activeRoomId) {
      recordedResultFor = activeRoomId;
      playSfx(won ? 'win' : 'faint');
      recordRanking(won).catch(() => {});
    }
  } else {
    const mySubmitted = r.turnMoves?.[myRole] !== null && r.turnMoves?.[myRole] !== undefined;
    onlineStage.setDialog(
      mySubmitted ? `상대방의 기술 선택을 기다리는 중...` : `${myFighter.mon.name}의 기술을 선택하세요!`,
      `온라인 턴 ${r.turn}`
    );
    onlineStage.renderMoves(
      myFighter?.mon.moves || [],
      oppFighter?.mon.types || [],
      mySubmitted || replayingTurn,
      (idx) => {
        playSfx('click');
        submitOnlineMove(myRole, idx);
      }
    );
  }
}

async function replayEventsOnStage(events, myRole) {
  replayingTurn = true;
  onlineStage.renderMoves([], null, true);
  for (const ev of events) {
    const atkSide = ev.atkRole ? roleToVisualSide(ev.atkRole, myRole) : null;
    const defSide = ev.defRole ? roleToVisualSide(ev.defRole, myRole) : null;

    if (ev.type === 'move') {
      onlineStage.setDialog(ev.text, `턴 연출 중...`);
      if (atkSide) {
        const cls = ev.cat === 'physical' ? (atkSide === 'p1' ? 'attack-p1' : 'attack-p2') : 'special-cast';
        onlineStage.animSprite(atkSide, cls);
      }
      await sleep(280);
    } else if (ev.type === 'miss') {
      onlineStage.setDialog(ev.text);
      if (defSide) onlineStage.spawnPopup(defSide, 'MISS', '#cbd5e1');
      await sleep(460);
    } else if (ev.type === 'immune') {
      onlineStage.setDialog(ev.text);
      if (defSide) onlineStage.spawnPopup(defSide, '무효!', '#cbd5e1');
      await sleep(460);
    } else if (ev.type === 'damage') {
      const col = (TYPE_MAP[ev.moveType] || { color: '#fff' }).color;
      if (defSide) {
        onlineStage.animSprite(defSide, 'hit');
        onlineStage.spawnSparks(defSide, col, ev.mult >= 2 ? 20 : 12);
        if (ev.mult >= 2 || ev.crit) onlineStage.shakeStage();
        playSfx(ev.crit ? 'crit' : ev.mult >= 2 ? 'super' : 'hit');
        onlineStage.spawnPopup(defSide, `-${ev.dmg}${ev.crit ? '!' : ''}`, ev.crit ? '#f5c542' : ev.mult >= 2 ? '#ff8c66' : '#fff');
        if (ev.sturdy) onlineStage.spawnPopup(defSide, '옹골참!', '#f5c542');
      }
      onlineStage.setDialog(ev.text);
      await sleep(560);
    } else if (ev.type === 'status' || ev.type === 'stage' || ev.type === 'heal' || ev.type === 'dot') {
      const targetSide = roleToVisualSide(ev.targetRole, myRole);
      if (ev.type === 'heal') playSfx('heal');
      else if (ev.type === 'dot') playSfx('hit');
      onlineStage.spawnPopup(targetSide, ev.popup, ev.color || '#f5c542');
      onlineStage.setDialog(ev.text);
      await sleep(360);
    } else if (ev.type === 'faint') {
      playSfx('faint');
      onlineStage.setDialog(ev.text, '배틀 종료');
      await sleep(450);
    }
  }
  replayingTurn = false;
}

async function handleRoomSnapshot(r) {
  const isHost = currentUser && r.hostUid === currentUser.uid;
  const myRole = isHost ? 'host' : 'guest';

  renderRoomLogs(r.logs);

  // If a new resolved turn arrived, replay the exact same PokeRogue FX sequence!
  const turnId = r.turnId || 0;
  if (turnId > lastReplayedTurnId && Array.isArray(r.lastEvents) && r.lastEvents.length > 0 && !replayingTurn) {
    lastReplayedTurnId = turnId;
    await replayEventsOnStage(r.lastEvents, myRole);
  }

  renderStaticRoomState(r, myRole);

  // Host resolves turn when both players have submitted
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
  const state = {
    host: { mon: r.hostMon, real: r.hostReal, hp: r.hostHp, status: r.hostStatus || null, stages: { ...(r.hostStages || { atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }) }, name: r.hostName, uid: r.hostUid },
    guest: { mon: r.guestMon, real: r.guestReal, hp: r.guestHp, status: r.guestStatus || null, stages: { ...(r.guestStages || { atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }) }, name: r.guestName, uid: r.guestUid },
  };
  const mH = state.host.mon.moves[r.turnMoves.host];
  const mG = state.guest.mon.moves[r.turnMoves.guest];
  const logs = [...(r.logs || []), `— 턴 ${r.turn} —`];
  const events = [];
  let status = 'playing', winnerUid = null;

  function runMove(atkRole, defRole, move) {
    if (status !== 'playing') return;
    const atk = state[atkRole], def = state[defRole];
    if (atk.hp <= 0) return;

    if (atk.status === 'paralyze' && Math.random() < 0.25) {
      const msg = `${atk.mon.name}은(는) 몸이 저려서 움직일 수 없었다!`;
      logs.push(msg);
      events.push({ type: 'status', targetRole: atkRole, popup: '마비!', color: '#f2c94c', text: msg });
      return;
    }

    const useMsg = `${atk.mon.name}의 ${move.name}!`;
    logs.push(useMsg);
    events.push({ type: 'move', atkRole, defRole, cat: move.cat, text: useMsg });

    if (Math.random() * 100 > (move.acc || 100)) {
      const msg = `하지만 ${def.mon.name}에게는 빗나갔다!`;
      logs.push(msg);
      events.push({ type: 'miss', defRole, text: msg });
      return;
    }

    if (move.cat === 'status') {
      applyEff(atkRole, defRole, move.effect, true);
      return;
    }
    if (move.type === 'ground' && def.mon.ability === 'levitate') {
      const msg = `${def.mon.name}의 특성 [부유]로 효과가 없었다!`;
      logs.push(msg);
      events.push({ type: 'immune', defRole, text: msg });
      return;
    }
    const mult = getTypeMult(move.type, def.mon.types);
    if (mult === 0) {
      const msg = `${def.mon.name}에게는 효과가 없는 것 같다...`;
      logs.push(msg);
      events.push({ type: 'immune', defRole, text: msg });
      return;
    }

    let power = move.power;
    if (atk.mon.ability === 'technician' && power <= 60) power *= 1.5;
    if (atk.mon.ability === 'blaze' && atk.hp <= atk.real.hp / 3 && atk.mon.types.includes(move.type)) power *= 1.5;

    const isPhys = move.cat === 'physical';
    let a = isPhys ? atk.real.atk * stageMult(atk.stages.atk) : atk.real.spa * stageMult(atk.stages.spa);
    let d = isPhys ? def.real.def * stageMult(def.stages.def) : def.real.spd * stageMult(def.stages.spd);
    if (isPhys && atk.mon.ability === 'hugepower') a *= 1.5;
    if (isPhys && atk.status === 'burn') a *= 0.5;

    const crit = Math.random() < 0.0625;
    const stab = atk.mon.types.includes(move.type) ? (atk.mon.ability === 'adapt' ? 2.0 : 1.5) : 1.0;
    let dmg = Math.floor(((((2 * 50) / 5 + 2) * power * (a / d)) / 50 + 2) * stab * mult * (crit ? 1.5 : 1) * (0.85 + Math.random() * 0.15));
    if (def.mon.ability === 'multiscale' && def.hp === def.real.hp) dmg = Math.floor(dmg * 0.5);
    dmg = Math.max(1, dmg);

    let sturdy = false;
    if (def.mon.ability === 'sturdy' && def.hp === def.real.hp && dmg >= def.hp) { dmg = def.hp - 1; sturdy = true; }
    def.hp = Math.max(0, def.hp - dmg);

    const tags = [];
    if (crit) tags.push('급소!');
    if (mult >= 2) tags.push('효과 굉장!');
    else if (mult < 1) tags.push('효과 별로');
    if (sturdy) tags.push('옹골참!');
    const dmgMsg = `${def.mon.name}에게 ${dmg} 피해! ${tags.join(' ')}`.trim();
    logs.push(dmgMsg);
    events.push({ type: 'damage', atkRole, defRole, moveType: move.type, dmg, crit, mult, sturdy, text: dmgMsg });

    if (def.hp > 0 && move.effect && move.effect !== 'none') applyEff(atkRole, defRole, move.effect, false);
    if (def.hp <= 0) {
      status = 'finished'; winnerUid = atk.uid;
      const fMsg = `${def.mon.name}은(는) 쓰러졌다! ${atk.name}의 승리!`;
      logs.push(fMsg);
      events.push({ type: 'faint', defRole, text: fMsg });
    }
  }

  function applyEff(atkRole, defRole, effect, guaranteed) {
    const atk = state[atkRole], def = state[defRole];
    const chance = guaranteed ? 1 : (effect === 'poison' ? 0.4 : 0.3);
    if (effect === 'burn' && !def.status && Math.random() < chance) {
      def.status = 'burn'; const msg = `${def.mon.name} 화상!`; logs.push(msg);
      events.push({ type: 'status', targetRole: defRole, popup: '화상!', color: '#e06636', text: msg });
    } else if (effect === 'paralyze' && !def.status && Math.random() < chance) {
      def.status = 'paralyze'; const msg = `${def.mon.name} 마비!`; logs.push(msg);
      events.push({ type: 'status', targetRole: defRole, popup: '마비!', color: '#f2c94c', text: msg });
    } else if (effect === 'poison' && !def.status && Math.random() < chance) {
      def.status = 'poison'; const msg = `${def.mon.name} 독!`; logs.push(msg);
      events.push({ type: 'status', targetRole: defRole, popup: '독!', color: '#a66bc9', text: msg });
    } else if (effect === 'atk_up') {
      atk.stages.atk = Math.min(6, atk.stages.atk + 2); const msg = `${atk.mon.name} 공격 +2!`; logs.push(msg);
      events.push({ type: 'stage', targetRole: atkRole, popup: '공격 +2', color: '#f5c542', text: msg });
    } else if (effect === 'spa_up') {
      atk.stages.spa = Math.min(6, atk.stages.spa + 2); const msg = `${atk.mon.name} 특공 +2!`; logs.push(msg);
      events.push({ type: 'stage', targetRole: atkRole, popup: '특공 +2', color: '#f5c542', text: msg });
    } else if (effect === 'spe_up') {
      atk.stages.spe = Math.min(6, atk.stages.spe + 2); const msg = `${atk.mon.name} 스핏 +2!`; logs.push(msg);
      events.push({ type: 'stage', targetRole: atkRole, popup: '스핏 +2', color: '#f5c542', text: msg });
    } else if (effect === 'def_down' && Math.random() < (guaranteed ? 1 : 0.5)) {
      def.stages.def = Math.max(-6, def.stages.def - 1); const msg = `${def.mon.name} 방어 -1!`; logs.push(msg);
      events.push({ type: 'stage', targetRole: defRole, popup: '방어 -1', color: '#ff8c85', text: msg });
    } else if (effect === 'heal') {
      const heal = Math.floor(atk.real.hp * 0.5);
      atk.hp = Math.min(atk.real.hp, atk.hp + heal); const msg = `${atk.mon.name} HP +${heal}!`; logs.push(msg);
      events.push({ type: 'heal', targetRole: atkRole, popup: `+${heal}`, color: '#35d06e', text: msg });
    }
  }

  function endTurn(role, oppRole) {
    if (status !== 'playing') return;
    const f = state[role], opp = state[oppRole];
    if (f.status === 'burn' || f.status === 'poison') {
      const dot = Math.max(1, Math.floor(f.real.hp / 16));
      f.hp = Math.max(0, f.hp - dot);
      const msg = `${f.mon.name} ${STATUS_META[f.status].ko} 피해 (-${dot})`; logs.push(msg);
      events.push({ type: 'dot', targetRole: role, popup: `-${dot}`, color: STATUS_META[f.status].color, text: msg });
      if (f.hp <= 0) {
        status = 'finished'; winnerUid = opp.uid;
        const fMsg = `${f.mon.name} 쓰러짐! ${opp.name} 승리!`; logs.push(fMsg);
        events.push({ type: 'faint', defRole: role, text: fMsg });
        return;
      }
    }
    if (f.mon.ability === 'speedboost') {
      f.stages.spe = Math.min(6, f.stages.spe + 1);
      const msg = `${f.mon.name} [가속] 스핏 +1`; logs.push(msg);
      events.push({ type: 'stage', targetRole: role, popup: '스핏 +1', color: '#7dd3fc', text: msg });
    }
    if (f.mon.ability === 'regenerator' && f.hp < f.real.hp) {
      const heal = Math.max(1, Math.floor(f.real.hp / 16));
      f.hp = Math.min(f.real.hp, f.hp + heal);
      const msg = `${f.mon.name} [재생력] HP +${heal}`; logs.push(msg);
      events.push({ type: 'heal', targetRole: role, popup: `+${heal}`, color: '#35d06e', text: msg });
    }
  }

  const hSpe = state.host.real.spe * stageMult(state.host.stages.spe) * (state.host.status === 'paralyze' ? 0.5 : 1);
  const gSpe = state.guest.real.spe * stageMult(state.guest.stages.spe) * (state.guest.status === 'paralyze' ? 0.5 : 1);
  const hostFirst = (mH.priority || 0) !== (mG.priority || 0)
    ? (mH.priority || 0) > (mG.priority || 0)
    : hSpe >= gSpe;

  if (hostFirst) { runMove('host', 'guest', mH); runMove('guest', 'host', mG); }
  else { runMove('guest', 'host', mG); runMove('host', 'guest', mH); }
  endTurn('host', 'guest');
  endTurn('guest', 'host');

  await updateDoc(doc(db, 'rooms', roomId), {
    hostHp: state.host.hp,
    guestHp: state.guest.hp,
    hostStatus: state.host.status,
    guestStatus: state.guest.status,
    hostStages: state.host.stages,
    guestStages: state.guest.stages,
    status,
    winnerUid,
    turn: r.turn + 1,
    turnId: (r.turnId || 0) + 1,
    lastEvents: events,
    turnMoves: { host: null, guest: null },
    logs: logs.slice(-50),
  });
}
