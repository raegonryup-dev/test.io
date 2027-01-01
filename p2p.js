// Serverless P2P 1v1 Battle Mode (PeerJS / WebRTC)
// Uses the exact same PokeRogue BattleStageRenderer (window.CMR.createBattleStage)

const CMR = window.CMR;
const {
  TYPE_MAP, STATUS_META,
  sleep, loadRoster, calcRealStats, getTypeMult, stageMult,
  esc, playSfx, createBattleStage,
} = CMR;

const PEER_PREFIX = 'cmr-p2p-';
const NICK_KEY = 'custom_mon_p2p_nick';

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function sanitizeMon(mon) {
  const clone = structuredClone(mon);
  if (clone.image && clone.image.startsWith('data:') && clone.image.length > 180000) {
    clone.image = '';
  }
  return clone;
}

// Mode switcher (P2P vs Firebase)
const p2pModeBtn = document.getElementById('omodeP2PBtn');
const fbModeBtn = document.getElementById('omodeFbBtn');
const p2pPane = document.getElementById('onlineModeP2P');
const fbPane = document.getElementById('onlineModeFirebase');

function switchOnlineMode(mode) {
  const isP2P = mode === 'p2p';
  p2pModeBtn?.classList.toggle('active', isP2P);
  fbModeBtn?.classList.toggle('active', !isP2P);
  if (p2pPane) p2pPane.style.display = isP2P ? 'block' : 'none';
  if (fbPane) fbPane.style.display = isP2P ? 'none' : 'block';
  if (isP2P) syncP2PMonSelect();
}

p2pModeBtn?.addEventListener('click', () => { playSfx('click'); switchOnlineMode('p2p'); });
fbModeBtn?.addEventListener('click', () => { playSfx('click'); switchOnlineMode('firebase'); });

document.getElementById('onlineTabBtn')?.addEventListener('click', () => {
  syncP2PMonSelect();
});

const p2pStage = createBattleStage(document.getElementById('p2pStageWrap'), { biome: 'plains' });

function syncP2PMonSelect() {
  const sel = document.getElementById('p2pMonSelect');
  if (!sel) return;
  const arr = loadRoster();
  const prev = sel.value;
  sel.innerHTML = arr.length
    ? arr.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')
    : '<option value="">먼저 도감에서 포켓몬을 저장하세요</option>';
  if (arr.some(m => m.id === prev)) sel.value = prev;
}

const nickInput = document.getElementById('p2pNickInput');
if (nickInput) {
  nickInput.value = localStorage.getItem(NICK_KEY) || '';
  nickInput.addEventListener('input', () => localStorage.setItem(NICK_KEY, nickInput.value.trim()));
}

function getNick(fallback) {
  const v = (nickInput?.value || '').trim();
  return v || fallback;
}

function getSelectedMon() {
  const arr = loadRoster();
  const id = document.getElementById('p2pMonSelect')?.value;
  return arr.find(m => m.id === id) || arr[0] || null;
}

function setHint(msg, isError = false) {
  const el = document.getElementById('p2pHint');
  if (!el) return;
  el.textContent = msg;
  el.style.color = isError ? '#ff8e87' : '';
}

function setBadge(msg) {
  const el = document.getElementById('p2pStatusBadge');
  if (el) el.textContent = msg;
}

function setConnState(msg) {
  const el = document.getElementById('p2pConnState');
  if (el) el.textContent = msg;
}

function waitForPeerJS(timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    if (window.Peer) return resolve(window.Peer);
    const start = Date.now();
    const timer = setInterval(() => {
      if (window.Peer) { clearInterval(timer); resolve(window.Peer); }
      else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error('PeerJS 라이브러리를 불러오지 못했습니다. 네트워크를 확인하고 새로고침해 주세요.'));
      }
    }, 100);
  });
}

// State
let peer = null;
let conn = null;
let myRole = null; // 'host' | 'guest'
let activeCode = null;
let roomState = null; // authoritative battle state
let submittedMoves = { host: null, guest: null };
let replaying = false;

function resetP2PUI() {
  document.getElementById('p2pLobbyWrap').style.display = 'block';
  document.getElementById('p2pRoomWrap').style.display = 'none';
  document.getElementById('p2pRematchBtn').style.display = 'none';
  setBadge('대기 중');
}

function enterRoomUI(code) {
  activeCode = code;
  document.getElementById('p2pLobbyWrap').style.display = 'none';
  document.getElementById('p2pRoomWrap').style.display = 'block';
  document.getElementById('p2pActiveCode').textContent = code;
  document.getElementById('p2pBattleLog').innerHTML = '';
  document.getElementById('p2pRematchBtn').style.display = 'none';
}

function destroyPeer() {
  try { conn?.close(); } catch {}
  try { peer?.destroy(); } catch {}
  conn = null;
  peer = null;
  myRole = null;
  activeCode = null;
  roomState = null;
  submittedMoves = { host: null, guest: null };
  replaying = false;
}

function renderLogs(logs) {
  const el = document.getElementById('p2pBattleLog');
  el.innerHTML = (logs || []).map(l => `<div class="${String(l).startsWith('—') ? 'log-turn' : ''}">${esc(l)}</div>`).join('');
  el.scrollTop = el.scrollHeight;
}

function roleToVisual(role) {
  return role === myRole ? 'p1' : 'p2';
}

function buildFighter(r, role) {
  const f = r[role];
  if (!f || !f.mon) return null;
  return {
    mon: f.mon,
    real: f.real,
    maxHp: f.real.hp,
    hp: f.hp,
    status: f.status,
    stages: f.stages,
    trainer: f.name,
  };
}

function renderStaticState(r) {
  if (!r) return;
  const oppRole = myRole === 'host' ? 'guest' : 'host';
  p2pStage.setBiome(r.biome || 'plains');
  p2pStage.renderFighter('p1', buildFighter(r, myRole));
  p2pStage.renderFighter('p2', buildFighter(r, oppRole));
  renderLogs(r.logs);

  const rematchBtn = document.getElementById('p2pRematchBtn');
  if (r.status === 'waiting') {
    p2pStage.setDialog(`상대방을 기다리는 중... 방 코드 [${activeCode}]를 공유하세요!`, 'P2P 연결 대기');
    p2pStage.renderMoves([], null, true);
    rematchBtn.style.display = 'none';
  } else if (r.status === 'finished') {
    const won = r.winnerRole === myRole;
    p2pStage.setDialog(won ? '🎉 승리했습니다!' : '💀 패배했습니다!', '배틀 종료');
    p2pStage.renderMoves([], null, true);
    rematchBtn.style.display = 'inline-flex';
  } else {
    rematchBtn.style.display = 'none';
    const myDone = !!r.submitted?.[myRole];
    const myF = r[myRole];
    const oppF = r[oppRole];
    p2pStage.setDialog(
      myDone ? '상대방의 기술 선택을 기다리는 중...' : `${myF.mon.name}의 기술을 선택하세요!`,
      `P2P 턴 ${r.turn}`
    );
    p2pStage.renderMoves(myF.mon.moves, oppF.mon.types, myDone || replaying, (idx) => {
      playSfx('click');
      submitMove(idx);
    });
  }
}

async function replayEvents(events) {
  replaying = true;
  p2pStage.renderMoves([], null, true);
  for (const ev of events) {
    const atkSide = ev.atkRole ? roleToVisual(ev.atkRole) : null;
    const defSide = ev.defRole ? roleToVisual(ev.defRole) : null;

    if (ev.type === 'move') {
      p2pStage.setDialog(ev.text, '턴 연출 중...');
      if (atkSide) p2pStage.animSprite(atkSide, ev.cat === 'physical' ? (atkSide === 'p1' ? 'attack-p1' : 'attack-p2') : 'special-cast');
      await sleep(280);
    } else if (ev.type === 'miss') {
      p2pStage.setDialog(ev.text);
      if (defSide) p2pStage.spawnPopup(defSide, 'MISS', '#cbd5e1');
      await sleep(460);
    } else if (ev.type === 'immune') {
      p2pStage.setDialog(ev.text);
      if (defSide) p2pStage.spawnPopup(defSide, '무효!', '#cbd5e1');
      await sleep(460);
    } else if (ev.type === 'damage') {
      const col = (TYPE_MAP[ev.moveType] || { color: '#fff' }).color;
      if (defSide) {
        p2pStage.animSprite(defSide, 'hit');
        p2pStage.spawnSparks(defSide, col, ev.mult >= 2 ? 20 : 12);
        if (ev.mult >= 2 || ev.crit) p2pStage.shakeStage();
        playSfx(ev.crit ? 'crit' : ev.mult >= 2 ? 'super' : 'hit');
        p2pStage.spawnPopup(defSide, `-${ev.dmg}${ev.crit ? '!' : ''}`, ev.crit ? '#f5c542' : ev.mult >= 2 ? '#ff8c66' : '#fff');
        if (ev.sturdy) p2pStage.spawnPopup(defSide, '옹골참!', '#f5c542');
      }
      p2pStage.setDialog(ev.text);
      await sleep(560);
    } else if (ev.type === 'status' || ev.type === 'stage' || ev.type === 'heal' || ev.type === 'dot') {
      const tSide = roleToVisual(ev.targetRole);
      if (ev.type === 'heal') playSfx('heal');
      else if (ev.type === 'dot') playSfx('hit');
      p2pStage.spawnPopup(tSide, ev.popup, ev.color || '#f5c542');
      p2pStage.setDialog(ev.text);
      await sleep(360);
    } else if (ev.type === 'faint') {
      playSfx('faint');
      p2pStage.setDialog(ev.text, '배틀 종료');
      await sleep(450);
    }
  }
  replaying = false;
}

function sendMsg(payload) {
  if (conn && conn.open) conn.send(payload);
}

function submitMove(idx) {
  if (!roomState || roomState.status !== 'playing' || replaying) return;
  if (myRole === 'host') {
    submittedMoves.host = idx;
    roomState.submitted.host = true;
    sendMsg({ type: 'submitted', role: 'host' });
    renderStaticState(roomState);
    tryResolveHostTurn();
  } else {
    roomState.submitted.guest = true;
    renderStaticState(roomState);
    sendMsg({ type: 'move', moveIdx: idx });
  }
}

function makeFreshFighter(name, mon) {
  const clean = sanitizeMon(mon);
  const real = calcRealStats(clean.stats);
  return { name, mon: clean, real, hp: real.hp, status: null, stages: { atk: 0, def: 0, spa: 0, spd: 0, spe: 0 } };
}

function applyEntryAbilities(r) {
  const check = (role, oppRole) => {
    const f = r[role], opp = r[oppRole];
    if (f.mon.ability === 'intimidate') {
      opp.stages.atk = Math.max(-6, opp.stages.atk - 1);
      r.logs.push(`${f.mon.name}의 특성 [위협]! ${opp.mon.name}의 공격 -1!`);
    }
  };
  check('host', 'guest');
  check('guest', 'host');
}

async function tryResolveHostTurn() {
  if (myRole !== 'host' || !roomState || roomState.status !== 'playing') return;
  if (submittedMoves.host === null || submittedMoves.guest === null) return;

  const hIdx = submittedMoves.host;
  const gIdx = submittedMoves.guest;
  submittedMoves = { host: null, guest: null };

  const r = roomState;
  const mH = r.host.mon.moves[hIdx];
  const mG = r.guest.mon.moves[gIdx];
  const events = [];
  r.logs.push(`— 턴 ${r.turn} —`);

  function runMove(atkRole, defRole, move) {
    if (r.status !== 'playing') return;
    const atk = r[atkRole], def = r[defRole];
    if (atk.hp <= 0) return;

    if (atk.status === 'paralyze' && Math.random() < 0.25) {
      const msg = `${atk.mon.name}은(는) 몸이 저려서 움직일 수 없었다!`;
      r.logs.push(msg);
      events.push({ type: 'status', targetRole: atkRole, popup: '마비!', color: '#f2c94c', text: msg });
      return;
    }

    const useMsg = `${atk.mon.name}의 ${move.name}!`;
    r.logs.push(useMsg);
    events.push({ type: 'move', atkRole, defRole, cat: move.cat, text: useMsg });

    if (Math.random() * 100 > (move.acc || 100)) {
      const msg = `하지만 ${def.mon.name}에게는 빗나갔다!`;
      r.logs.push(msg);
      events.push({ type: 'miss', defRole, text: msg });
      return;
    }
    if (move.cat === 'status') { applyEff(atkRole, defRole, move.effect, true); return; }
    if (move.type === 'ground' && def.mon.ability === 'levitate') {
      const msg = `${def.mon.name}의 특성 [부유]로 효과가 없었다!`;
      r.logs.push(msg); events.push({ type: 'immune', defRole, text: msg }); return;
    }
    const mult = getTypeMult(move.type, def.mon.types);
    if (mult === 0) {
      const msg = `${def.mon.name}에게는 효과가 없는 것 같다...`;
      r.logs.push(msg); events.push({ type: 'immune', defRole, text: msg }); return;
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
    r.logs.push(dmgMsg);
    events.push({ type: 'damage', atkRole, defRole, moveType: move.type, dmg, crit, mult, sturdy, text: dmgMsg });

    if (def.hp > 0 && move.effect && move.effect !== 'none') applyEff(atkRole, defRole, move.effect, false);
    if (def.hp <= 0) {
      r.status = 'finished'; r.winnerRole = atkRole;
      const fMsg = `${def.mon.name}은(는) 쓰러졌다! ${atk.name}의 승리!`;
      r.logs.push(fMsg);
      events.push({ type: 'faint', defRole, text: fMsg });
    }
  }

  function applyEff(atkRole, defRole, effect, guaranteed) {
    const atk = r[atkRole], def = r[defRole];
    const chance = guaranteed ? 1 : (effect === 'poison' ? 0.4 : 0.3);
    if (effect === 'burn' && !def.status && Math.random() < chance) {
      def.status = 'burn'; const msg = `${def.mon.name} 화상!`; r.logs.push(msg);
      events.push({ type: 'status', targetRole: defRole, popup: '화상!', color: '#e06636', text: msg });
    } else if (effect === 'paralyze' && !def.status && Math.random() < chance) {
      def.status = 'paralyze'; const msg = `${def.mon.name} 마비!`; r.logs.push(msg);
      events.push({ type: 'status', targetRole: defRole, popup: '마비!', color: '#f2c94c', text: msg });
    } else if (effect === 'poison' && !def.status && Math.random() < chance) {
      def.status = 'poison'; const msg = `${def.mon.name} 독!`; r.logs.push(msg);
      events.push({ type: 'status', targetRole: defRole, popup: '독!', color: '#a66bc9', text: msg });
    } else if (effect === 'atk_up') {
      atk.stages.atk = Math.min(6, atk.stages.atk + 2); const msg = `${atk.mon.name} 공격 +2!`; r.logs.push(msg);
      events.push({ type: 'stage', targetRole: atkRole, popup: '공격 +2', color: '#f5c542', text: msg });
    } else if (effect === 'spa_up') {
      atk.stages.spa = Math.min(6, atk.stages.spa + 2); const msg = `${atk.mon.name} 특공 +2!`; r.logs.push(msg);
      events.push({ type: 'stage', targetRole: atkRole, popup: '특공 +2', color: '#f5c542', text: msg });
    } else if (effect === 'spe_up') {
      atk.stages.spe = Math.min(6, atk.stages.spe + 2); const msg = `${atk.mon.name} 스핏 +2!`; r.logs.push(msg);
      events.push({ type: 'stage', targetRole: atkRole, popup: '스핏 +2', color: '#f5c542', text: msg });
    } else if (effect === 'def_down' && Math.random() < (guaranteed ? 1 : 0.5)) {
      def.stages.def = Math.max(-6, def.stages.def - 1); const msg = `${def.mon.name} 방어 -1!`; r.logs.push(msg);
      events.push({ type: 'stage', targetRole: defRole, popup: '방어 -1', color: '#ff8c85', text: msg });
    } else if (effect === 'heal') {
      const heal = Math.floor(atk.real.hp * 0.5);
      atk.hp = Math.min(atk.real.hp, atk.hp + heal); const msg = `${atk.mon.name} HP +${heal}!`; r.logs.push(msg);
      events.push({ type: 'heal', targetRole: atkRole, popup: `+${heal}`, color: '#35d06e', text: msg });
    }
  }

  function endTurn(role, oppRole) {
    if (r.status !== 'playing') return;
    const f = r[role], opp = r[oppRole];
    if (f.status === 'burn' || f.status === 'poison') {
      const dot = Math.max(1, Math.floor(f.real.hp / 16));
      f.hp = Math.max(0, f.hp - dot);
      const msg = `${f.mon.name} ${STATUS_META[f.status].ko} 피해 (-${dot})`; r.logs.push(msg);
      events.push({ type: 'dot', targetRole: role, popup: `-${dot}`, color: STATUS_META[f.status].color, text: msg });
      if (f.hp <= 0) {
        r.status = 'finished'; r.winnerRole = oppRole;
        const fMsg = `${f.mon.name} 쓰러짐! ${opp.name} 승리!`; r.logs.push(fMsg);
        events.push({ type: 'faint', defRole: role, text: fMsg });
        return;
      }
    }
    if (f.mon.ability === 'speedboost') {
      f.stages.spe = Math.min(6, f.stages.spe + 1);
      const msg = `${f.mon.name} [가속] 스핏 +1`; r.logs.push(msg);
      events.push({ type: 'stage', targetRole: role, popup: '스핏 +1', color: '#7dd3fc', text: msg });
    }
    if (f.mon.ability === 'regenerator' && f.hp < f.real.hp) {
      const heal = Math.max(1, Math.floor(f.real.hp / 16));
      f.hp = Math.min(f.real.hp, f.hp + heal);
      const msg = `${f.mon.name} [재생력] HP +${heal}`; r.logs.push(msg);
      events.push({ type: 'heal', targetRole: role, popup: `+${heal}`, color: '#35d06e', text: msg });
    }
  }

  const hSpe = r.host.real.spe * stageMult(r.host.stages.spe) * (r.host.status === 'paralyze' ? 0.5 : 1);
  const gSpe = r.guest.real.spe * stageMult(r.guest.stages.spe) * (r.guest.status === 'paralyze' ? 0.5 : 1);
  const hostFirst = (mH.priority || 0) !== (mG.priority || 0) ? (mH.priority || 0) > (mG.priority || 0) : hSpe >= gSpe;

  if (hostFirst) { runMove('host', 'guest', mH); runMove('guest', 'host', mG); }
  else { runMove('guest', 'host', mG); runMove('host', 'guest', mH); }
  endTurn('host', 'guest');
  endTurn('guest', 'host');

  r.turn += 1;
  r.submitted = { host: false, guest: false };
  r.logs = r.logs.slice(-50);

  sendMsg({ type: 'turnResult', state: r, events });
  await replayEvents(events);
  renderStaticState(r);
}

function attachConnListeners(connection) {
  conn = connection;
  conn.on('open', () => {
    setConnState('🟢 P2P 연결됨');
    if (myRole === 'guest') {
      const mon = getSelectedMon();
      if (mon) {
        sendMsg({ type: 'join', name: getNick('도전자'), mon: sanitizeMon(mon) });
      }
    }
  });

  conn.on('data', async (msg) => {
    if (!msg || !msg.type) return;
    if (myRole === 'host') {
      if (msg.type === 'join') {
        roomState.guest = makeFreshFighter(msg.name || '도전자', msg.mon);
        roomState.status = 'playing';
        roomState.turn = 1;
        roomState.submitted = { host: false, guest: false };
        roomState.logs.push(`${roomState.guest.name} (${roomState.guest.mon.name}) 참가! 배틀 시작!`);
        applyEntryAbilities(roomState);
        playSfx('summon');
        sendMsg({ type: 'state', state: roomState });
        renderStaticState(roomState);
      } else if (msg.type === 'move') {
        submittedMoves.guest = msg.moveIdx;
        roomState.submitted.guest = true;
        renderStaticState(roomState);
        tryResolveHostTurn();
      } else if (msg.type === 'rematch') {
        startHostRematch();
      }
    } else {
      if (msg.type === 'state') {
        roomState = msg.state;
        renderStaticState(roomState);
      } else if (msg.type === 'submitted') {
        if (roomState) {
          roomState.submitted[msg.role] = true;
          renderStaticState(roomState);
        }
      } else if (msg.type === 'turnResult') {
        roomState = msg.state;
        await replayEvents(msg.events || []);
        renderStaticState(roomState);
      }
    }
  });

  conn.on('close', () => {
    setConnState('🔴 연결 끊김');
    p2pStage.setDialog('상대방과의 P2P 연결이 종료되었습니다.', '연결 끊김');
    p2pStage.renderMoves([], null, true);
  });
  conn.on('error', (err) => {
    setConnState('⚠️ 오류');
    setHint(`연결 오류: ${err?.message || err}`, true);
  });
}

function startHostRematch() {
  if (!roomState || !roomState.host || !roomState.guest) return;
  roomState.host = makeFreshFighter(roomState.host.name, roomState.host.mon);
  roomState.guest = makeFreshFighter(roomState.guest.name, roomState.guest.mon);
  roomState.status = 'playing';
  roomState.turn = 1;
  roomState.winnerRole = null;
  roomState.submitted = { host: false, guest: false };
  roomState.logs = ['🔄 재대결 시작!'];
  submittedMoves = { host: null, guest: null };
  applyEntryAbilities(roomState);
  sendMsg({ type: 'state', state: roomState });
  renderStaticState(roomState);
}

// Create Room (Host)
document.getElementById('p2pCreateBtn')?.addEventListener('click', async () => {
  const mon = getSelectedMon();
  if (!mon) return alert('먼저 도감 탭에서 포켓몬을 저장해 주세요.');
  setBadge('PeerJS 연결 중...');
  setHint('P2P 방을 생성하고 있습니다...');
  try {
    const PeerCtor = await waitForPeerJS();
    destroyPeer();
    myRole = 'host';
    const code = makeCode();
    const biome = document.getElementById('p2pBiomeSelect')?.value || 'plains';
    peer = new PeerCtor(PEER_PREFIX + code);

    peer.on('open', () => {
      setBadge('방 대기 중');
      setConnState('🟡 상대방 대기 중');
      roomState = {
        status: 'waiting',
        biome,
        host: makeFreshFighter(getNick('호스트'), mon),
        guest: null,
        turn: 1,
        submitted: { host: false, guest: false },
        winnerRole: null,
        logs: [`P2P 방 ${code} 생성됨. 상대방에게 코드를 공유하세요!`],
      };
      enterRoomUI(code);
      renderStaticState(roomState);
      playSfx('step');
    });

    peer.on('connection', (incoming) => {
      attachConnListeners(incoming);
    });

    peer.on('error', (err) => {
      setBadge('오류');
      setHint(`P2P 오류 (${err?.type || 'error'}): ${err?.message || err}`, true);
    });
  } catch (err) {
    setBadge('오류');
    setHint(err?.message || String(err), true);
  }
});

// Join Room (Guest)
document.getElementById('p2pJoinBtn')?.addEventListener('click', async () => {
  const mon = getSelectedMon();
  if (!mon) return alert('먼저 도감 탭에서 포켓몬을 저장해 주세요.');
  const code = (document.getElementById('p2pCodeInput')?.value || '').trim().toUpperCase();
  if (code.length < 4) return alert('방 코드 6자리를 입력해 주세요.');
  setBadge('참가 중...');
  setHint(`방 ${code}에 연결 중입니다...`);
  try {
    const PeerCtor = await waitForPeerJS();
    destroyPeer();
    myRole = 'guest';
    peer = new PeerCtor();
    peer.on('open', () => {
      enterRoomUI(code);
      setConnState('🟡 호스트 연결 중...');
      const c = peer.connect(PEER_PREFIX + code, { reliable: true });
      attachConnListeners(c);
    });
    peer.on('error', (err) => {
      setBadge('오류');
      setHint(`참가 실패 (${err?.type || 'error'}): 방 코드를 다시 확인해 주세요.`, true);
      resetP2PUI();
    });
  } catch (err) {
    setBadge('오류');
    setHint(err?.message || String(err), true);
  }
});

document.getElementById('p2pCopyCodeBtn')?.addEventListener('click', () => {
  if (!activeCode) return;
  navigator.clipboard?.writeText(activeCode).then(() => {
    playSfx('select');
    const b = document.getElementById('p2pCopyCodeBtn');
    const old = b.textContent;
    b.textContent = '복사됨!';
    setTimeout(() => { b.textContent = old; }, 1200);
  }).catch(() => alert('방 코드: ' + activeCode));
});

document.getElementById('p2pRematchBtn')?.addEventListener('click', () => {
  playSfx('step');
  if (myRole === 'host') startHostRematch();
  else sendMsg({ type: 'rematch' });
});

document.getElementById('p2pLeaveBtn')?.addEventListener('click', () => {
  playSfx('click');
  destroyPeer();
  resetP2PUI();
});

syncP2PMonSelect();
