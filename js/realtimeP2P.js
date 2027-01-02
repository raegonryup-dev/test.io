// Serverless PeerJS WebRTC P2P Multi-User VTT Adapter (zero-login instant play + Solo GM prep)
// Matches the exact same interface as realtimeFirebase.js.

const PEER_PREFIX = 'vtt-dw-';
const LOCAL_INDEX_KEY = 'vtt_p2p_sessions_v1';
const CLIENT_UID_KEY = 'vtt_p2p_uid_v1';

function getOrCreateLocalUid() {
  let uid = '';
  try {
    uid = localStorage.getItem(CLIENT_UID_KEY) || '';
    if (!uid) {
      uid = `p2p_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
      localStorage.setItem(CLIENT_UID_KEY, uid);
    }
  } catch {
    uid = `p2p_${Math.random().toString(36).slice(2, 10)}`;
  }
  return uid;
}

function makeRoomCode() {
  const digits = String(Math.floor(1000 + Math.random() * 9000));
  return `DW-${digits}`;
}

function waitForPeerJS(timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    if (typeof window !== 'undefined' && window.Peer) return resolve(window.Peer);
    const start = Date.now();
    const timer = setInterval(() => {
      if (typeof window !== 'undefined' && window.Peer) {
        clearInterval(timer);
        resolve(window.Peer);
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error('PeerJS 연결 모듈을 불러오지 못했습니다. (로컬 전용 모드로 계속할 수 있습니다)'));
      }
    }, 100);
  });
}

function loadLocalSessions() {
  try {
    const raw = localStorage.getItem(LOCAL_INDEX_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveLocalSession(sessionObj) {
  if (!sessionObj?.session?.id) return;
  try {
    const all = loadLocalSessions();
    all[sessionObj.session.id] = {
      ...sessionObj,
      savedAt: Date.now(),
    };
    localStorage.setItem(LOCAL_INDEX_KEY, JSON.stringify(all));
  } catch {
    // Ignore quota errors (e.g., very large embedded maps)
  }
}

export function createP2PAdapter() {
  const myUid = getOrCreateLocalUid();
  let peer = null;
  let hostConn = null; // used when role === 'player'
  const guestConns = new Map(); // conn.peer -> { conn, uid, role }
  let isGm = false;
  let onStateCb = null;
  let connStatusCb = null;

  let docState = null; // { session, members, maps, tokens, characters, monsters, messages, gmMessages }

  function getAuthUser() {
    return { uid: myUid, displayName: '로컬 사용자', isP2P: true };
  }

  function visibleMessagesFor(uid, viewerIsGm) {
    if (!docState) return [];
    const pub = (docState.messages || []).map((m) => ({ ...m, isSecret: false }));
    const sec = (docState.gmMessages || [])
      .filter((m) => viewerIsGm || m.senderUid === uid)
      .map((m) => ({ ...m, isSecret: true }));
    return [...pub, ...sec].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }

  function emitLocal() {
    if (!docState || !onStateCb) return;
    onStateCb({
      session: docState.session,
      members: docState.members,
      maps: docState.maps,
      tokens: docState.tokens,
      characters: docState.characters,
      monsters: docState.monsters,
      messages: visibleMessagesFor(myUid, isGm),
      isGm,
      role: isGm ? 'gm' : 'player',
    });
    if (isGm) saveLocalSession(docState);
  }

  function broadcastFromHost() {
    if (!isGm || !docState) return;
    for (const entry of guestConns.values()) {
      if (entry.conn?.open) {
        const sanitized = {
          ...docState,
          gmMessages: (docState.gmMessages || []).filter((m) => m.senderUid === entry.uid),
        };
        entry.conn.send({ type: 'snapshot', state: sanitized });
      }
    }
  }

  function commitHostMutation() {
    if (docState?.session) docState.session.updatedAt = Date.now();
    emitLocal();
    broadcastFromHost();
  }

  function cleanupPeer() {
    try { hostConn?.close(); } catch {}
    for (const entry of guestConns.values()) {
      try { entry.conn?.close(); } catch {}
    }
    guestConns.clear();
    try { peer?.destroy(); } catch {}
    hostConn = null;
    peer = null;
  }

  function applyActionOnHost(action, actorUid, actorIsGm) {
    if (!docState) return;
    const now = Date.now();
    const { kind, payload } = action;

    if (kind === 'upsertMap' && actorIsGm) {
      const id = payload.id || `map_${now}`;
      const prev = docState.maps.find((m) => m.id === id);
      const portals = Array.isArray(payload.portals)
        ? payload.portals
        : (Array.isArray(prev?.portals) ? prev.portals : []);
      const shapes = Array.isArray(payload.shapes)
        ? payload.shapes
        : (Array.isArray(prev?.shapes) ? prev.shapes : []);
      const mapData = {
        id,
        name: String(payload.name || prev?.name || '새 맵').slice(0, 80),
        imageUrl: payload.imageUrl !== undefined ? String(payload.imageUrl || '') : (prev?.imageUrl || ''),
        width: Math.max(400, Math.min(4000, Number(payload.width ?? prev?.width) || 1600)),
        height: Math.max(300, Math.min(4000, Number(payload.height ?? prev?.height) || 1000)),
        gridEnabled: (payload.gridEnabled ?? prev?.gridEnabled) !== false,
        gridSize: Math.max(24, Math.min(160, Number(payload.gridSize ?? prev?.gridSize) || 64)),
        portals,
        shapes,
        graphX: Number.isFinite(Number(payload.graphX)) ? Math.round(Number(payload.graphX)) : (Number.isFinite(Number(prev?.graphX)) ? Number(prev.graphX) : null),
        graphY: Number.isFinite(Number(payload.graphY)) ? Math.round(Number(payload.graphY)) : (Number.isFinite(Number(prev?.graphY)) ? Number(prev.graphY) : null),
        updatedAt: now,
      };
      const idx = docState.maps.findIndex((m) => m.id === id);
      if (idx >= 0) docState.maps[idx] = mapData;
      else docState.maps.push(mapData);
      commitHostMutation();
      return id;
    }

    if (kind === 'setActiveMap' && actorIsGm) {
      docState.session.activeMapId = payload.mapId;
      commitHostMutation();
      return;
    }

    if (kind === 'setMapLinks' && actorIsGm) {
      docState.session.mapLinks = Array.isArray(payload.links) ? payload.links : [];
      commitHostMutation();
      return;
    }

    if (kind === 'setScenes' && actorIsGm) {
      docState.session.scenes = Array.isArray(payload.scenes) ? payload.scenes : [];
      commitHostMutation();
      return;
    }

    if (kind === 'setNpcs' && actorIsGm) {
      docState.session.npcs = Array.isArray(payload.npcs) ? payload.npcs : [];
      commitHostMutation();
      return;
    }

    if (kind === 'setBattleTemplates' && actorIsGm) {
      docState.session.battleTemplates = Array.isArray(payload.templates) ? payload.templates : [];
      commitHostMutation();
      return;
    }

    if (kind === 'setImpactMode' && actorIsGm) {
      const raw = payload.mode ?? payload.enabled;
      docState.session.impactMode = raw === 'strong' ? 'strong' : (raw === 'on' || raw === true ? 'on' : 'off');
      commitHostMutation();
      return;
    }

    if (kind === 'deleteMap' && actorIsGm) {
      docState.maps = docState.maps.filter((m) => m.id !== payload.mapId);
      commitHostMutation();
      return;
    }

    if (kind === 'upsertToken') {
      const existing = docState.tokens.find((t) => t.id === payload.id);
      if (!actorIsGm) {
        // Players may only create/update their own PC token
        if (payload.kind !== 'pc') return;
        if (existing && existing.ownerUid !== actorUid) return;
      }
      const id = payload.id || `tok_${now}_${Math.random().toString(36).slice(2, 6)}`;
      const tokData = {
        id,
        mapId: payload.mapId || docState.session.activeMapId || 'map_default',
        kind: payload.kind === 'monster' || payload.kind === 'npc' ? payload.kind : 'pc',
        name: String(payload.name || '토큰').slice(0, 40),
        ownerUid: actorIsGm ? (payload.ownerUid || actorUid) : actorUid,
        linkedId: payload.linkedId || '',
        imageUrl: payload.imageUrl || '',
        color: payload.color || (payload.kind === 'monster' ? '#dc4c4c' : payload.kind === 'npc' ? '#d4a039' : '#3b82f6'),
        x: Math.round(Number(payload.x) || 400),
        y: Math.round(Number(payload.y) || 300),
        size: Math.max(0.7, Math.min(3, Number(payload.size) || 1)),
        hp: Math.max(0, Math.round(Number(payload.hp) || 0)),
        maxHp: Math.max(0, Math.round(Number(payload.maxHp) || 0)),
        conditions: Array.isArray(payload.conditions) ? payload.conditions : (Array.isArray(existing?.conditions) ? existing.conditions : []),
        updatedAt: now,
      };
      const idx = docState.tokens.findIndex((t) => t.id === id);
      if (idx >= 0) docState.tokens[idx] = tokData;
      else docState.tokens.push(tokData);
      commitHostMutation();
      return id;
    }

    if (kind === 'moveToken') {
      const tok = docState.tokens.find((t) => t.id === payload.tokenId);
      if (!tok) return;
      if (!actorIsGm && !(tok.kind === 'pc' && tok.ownerUid === actorUid)) return;
      tok.x = Math.round(Number(payload.x) || 0);
      tok.y = Math.round(Number(payload.y) || 0);
      tok.updatedAt = now;
      commitHostMutation();
      return;
    }

    if (kind === 'deleteToken') {
      const tok = docState.tokens.find((t) => t.id === payload.tokenId);
      if (!tok) return;
      if (!actorIsGm && !(tok.kind === 'pc' && tok.ownerUid === actorUid)) return;
      docState.tokens = docState.tokens.filter((t) => t.id !== payload.tokenId);
      commitHostMutation();
      return;
    }

    if (kind === 'upsertCharacter') {
      const id = payload.charObj.id || `char_${actorUid}`;
      const existing = docState.characters.find((c) => c.id === id);
      if (!actorIsGm && existing && existing.ownerUid !== actorUid) return;
      const clean = {
        ...payload.charObj,
        id,
        ownerUid: actorIsGm ? (payload.charObj.ownerUid || actorUid) : actorUid,
        updatedAt: now,
      };
      const idx = docState.characters.findIndex((c) => c.id === id);
      if (idx >= 0) docState.characters[idx] = clean;
      else docState.characters.push(clean);
      if (payload.syncTokenHp) {
        for (const tok of docState.tokens) {
          if (tok.kind === 'pc' && tok.linkedId === id) {
            tok.name = clean.name;
            tok.hp = clean.hp;
            tok.maxHp = clean.maxHp;
            tok.imageUrl = clean.imageUrl || '';
          }
        }
      }
      commitHostMutation();
      return id;
    }

    if (kind === 'upsertMonster' && actorIsGm) {
      const id = payload.id || `mon_${now}_${Math.random().toString(36).slice(2, 6)}`;
      const maxHp = Math.max(1, Math.round(Number(payload.maxHp ?? payload.hp) || 1));
      const hpRaw = Number(payload.hp);
      const hp = Math.max(0, Math.min(maxHp, Number.isFinite(hpRaw) ? Math.round(hpRaw) : maxHp));
      const mon = { ...payload, id, hp, maxHp, updatedAt: now };
      const idx = docState.monsters.findIndex((m) => m.id === id);
      if (idx >= 0) docState.monsters[idx] = mon;
      else docState.monsters.push(mon);
      for (const tok of docState.tokens) {
        if (tok.kind === 'monster' && tok.linkedId === id) {
          tok.name = String(mon.name || tok.name).slice(0, 40);
          tok.hp = hp;
          tok.maxHp = maxHp;
          tok.updatedAt = now;
        }
      }
      commitHostMutation();
      return id;
    }

    if (kind === 'applyMonsterDamage') {
      const mon = docState.monsters.find((m) => m.id === payload.monsterId);
      if (!mon) return;
      const clamped = Math.max(0, Math.min(Number(mon.maxHp) || 1, Math.round(Number(payload.nextHp) || 0)));
      mon.hp = clamped;
      mon.updatedAt = now;
      for (const tok of docState.tokens) {
        if (tok.kind === 'monster' && tok.linkedId === mon.id) {
          tok.hp = clamped;
          tok.updatedAt = now;
        }
      }
      commitHostMutation();
      return;
    }

    if (kind === 'deleteMonster' && actorIsGm) {
      docState.monsters = docState.monsters.filter((m) => m.id !== payload.monsterId);
      docState.tokens = docState.tokens.filter((t) => !(t.kind === 'monster' && t.linkedId === payload.monsterId));
      commitHostMutation();
      return;
    }

    if (kind === 'sendMessage') {
      const msg = {
        id: `msg_${now}_${Math.random().toString(36).slice(2, 6)}`,
        senderUid: actorUid,
        senderName: String(payload.senderName || '익명').slice(0, 40),
        senderRole: actorIsGm ? 'gm' : 'player',
        type: String(payload.type || 'chat').slice(0, 20),
        text: String(payload.text || '').slice(0, 2000),
        isSecret: Boolean(payload.isSecret),
        payload: payload.payload || {},
        createdAt: now,
      };
      if (msg.isSecret) {
        docState.gmMessages = [...(docState.gmMessages || []), msg].slice(-200);
      } else {
        docState.messages = [...(docState.messages || []), msg].slice(-300);
      }
      commitHostMutation();
    }
  }

  function dispatch(kind, payload) {
    if (isGm) {
      return applyActionOnHost({ kind, payload }, myUid, true);
    }
    if (hostConn && hostConn.open) {
      hostConn.send({ type: 'action', action: { kind, payload } });
    }
  }

  async function listMySessions() {
    const all = loadLocalSessions();
    return Object.values(all)
      .map((entry) => entry.session)
      .filter(Boolean)
      .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
  }

  async function createSession({ title, nickname, ruleset = 'dungeon_world', existingSessionId = null }, onUpdate, onConnStatus) {
    cleanupPeer();
    isGm = true;
    onStateCb = onUpdate;
    connStatusCb = onConnStatus;

    const allSaved = loadLocalSessions();
    const restored = existingSessionId && allSaved[existingSessionId] ? allSaved[existingSessionId] : null;
    const code = restored?.session?.code || makeRoomCode();
    const now = Date.now();

    if (restored) {
      docState = restored;
      docState.gmMessages = docState.gmMessages || [];
      docState.messages = docState.messages || [];
    } else {
      docState = {
        session: {
          id: code,
          code,
          title: String(title || '새 던전 월드 P2P 세션').slice(0, 80),
          ruleset,
          gmUid: myUid,
          memberIds: [myUid],
          activeMapId: 'map_default',
          createdAt: now,
          updatedAt: now,
          isP2P: true,
        },
        members: [{ uid: myUid, nickname: String(nickname || 'GM').slice(0, 32), role: 'gm', joinedAt: now }],
        maps: [{
          id: 'map_default',
          name: '기본 던전 맵',
          imageUrl: '',
          width: 1600,
          height: 1000,
          gridEnabled: true,
          gridSize: 64,
          updatedAt: now,
        }],
        tokens: [],
        characters: [],
        monsters: [],
        messages: [{
          id: `msg_${now}`,
          senderUid: myUid,
          senderName: '시스템',
          senderRole: 'gm',
          type: 'system',
          text: `세션 [${code}]이(가) 열렸습니다. (즉시 P2P · 로컬 자동 저장됨) 친구에게 방 코드를 공유하세요!`,
          isSecret: false,
          payload: {},
          createdAt: now,
        }],
        gmMessages: [],
      };
    }

    emitLocal();
    connStatusCb?.('로컬/솔로 준비 완료 · P2P 신호 연결 중...');

    // Open PeerJS in background so solo/GM prep works instantly even offline!
    waitForPeerJS()
      .then((PeerCtor) => {
        if (!isGm || !docState || docState.session.code !== code) return;
        peer = new PeerCtor(`${PEER_PREFIX}${code}`);
        peer.on('open', () => {
          connStatusCb?.(`온라인 P2P 대기 중 (${code})`);
        });
        peer.on('connection', (conn) => {
          conn.on('open', () => {
            guestConns.set(conn.peer, { conn, uid: null, role: 'player' });
          });
          conn.on('data', (msg) => {
            if (!msg || !msg.type) return;
            if (msg.type === 'hello') {
              const uid = String(msg.uid || conn.peer);
              const nick = String(msg.nickname || '플레이어').slice(0, 32);
              guestConns.set(conn.peer, { conn, uid, role: 'player' });
              if (!docState.members.some((m) => m.uid === uid)) {
                docState.members.push({ uid, nickname: nick, role: 'player', joinedAt: Date.now() });
                docState.session.memberIds = Array.from(new Set([...(docState.session.memberIds || []), uid]));
                docState.messages.push({
                  id: `msg_${Date.now()}_join`,
                  senderUid: uid,
                  senderName: '시스템',
                  senderRole: 'player',
                  type: 'system',
                  text: `${nick}님이 P2P 세션에 입장했습니다.`,
                  isSecret: false,
                  payload: {},
                  createdAt: Date.now(),
                });
              }
              connStatusCb?.(`P2P 연결됨 (${guestConns.size}명 접속)`);
              commitHostMutation();
            } else if (msg.type === 'action' && msg.action) {
              const entry = guestConns.get(conn.peer);
              const actorUid = entry?.uid || conn.peer;
              applyActionOnHost(msg.action, actorUid, false);
            }
          });
          conn.on('close', () => {
            guestConns.delete(conn.peer);
            connStatusCb?.(guestConns.size > 0 ? `P2P 연결됨 (${guestConns.size}명 접속)` : `온라인 P2P 대기 중 (${code})`);
          });
        });
        peer.on('error', (err) => {
          connStatusCb?.(`오프라인/솔로 모드 (${err?.type || '연결 불가'})`);
        });
      })
      .catch(() => {
        connStatusCb?.('솔로/로컬 자동 저장 모드 (네트워크 대기 불가)');
      });

    return { sessionId: code, code, isGm: true };
  }

  async function joinSession({ code, nickname }, onUpdate, onConnStatus) {
    cleanupPeer();
    isGm = false;
    onStateCb = onUpdate;
    connStatusCb = onConnStatus;
    const roomCode = String(code || '').trim().toUpperCase();
    if (!roomCode) throw new Error('방 코드를 입력해 주세요.');

    const PeerCtor = await waitForPeerJS(7000);
    connStatusCb?.(`방 ${roomCode}에 연결 중...`);

    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanupPeer();
          reject(new Error(`방 "${roomCode}" 응답 시간이 초과되었습니다. GM이 방을 열어두었는지 확인하세요.`));
        }
      }, 10000);

      peer = new PeerCtor();
      peer.on('open', () => {
        hostConn = peer.connect(`${PEER_PREFIX}${roomCode}`, { reliable: true });
        hostConn.on('open', () => {
          hostConn.send({ type: 'hello', uid: myUid, nickname: nickname || '플레이어' });
          connStatusCb?.(`P2P 연결됨 (${roomCode})`);
        });
        hostConn.on('data', (msg) => {
          if (msg?.type === 'snapshot' && msg.state) {
            docState = msg.state;
            emitLocal();
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve({ sessionId: roomCode, code: roomCode, isGm: false });
            }
          }
        });
        hostConn.on('close', () => {
          connStatusCb?.('호스트와 연결이 끊어졌습니다.');
        });
        hostConn.on('error', (err) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(new Error(`연결 오류: ${err?.message || err}`));
          }
        });
      });
      peer.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error(`참가 실패 (${err?.type || 'error'}): 방 코드를 확인해 주세요.`));
        }
      });
    });
  }

  function leaveSession() {
    cleanupPeer();
    docState = null;
  }

  async function fetchSessionArchive(sessionId) {
    const all = loadLocalSessions();
    const entry = all[sessionId] || docState;
    if (!entry) throw new Error('저장된 로컬 세션을 찾을 수 없습니다.');
    return {
      session: entry.session,
      isGm: true,
      members: entry.members || [],
      characters: entry.characters || [],
      monsters: entry.monsters || [],
      messages: [...(entry.messages || []), ...(entry.gmMessages || [])].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)),
    };
  }

  return {
    mode: 'p2p',
    initAuthListener: async (cb) => { cb(getAuthUser()); return () => {}; },
    getAuthUser,
    signIn: async () => getAuthUser(),
    signOut: async () => {},
    listMySessions,
    createSession,
    joinSession,
    leaveSession,
    upsertMap: async (m) => dispatch('upsertMap', m),
    setActiveMap: async (mapId) => dispatch('setActiveMap', { mapId }),
    setMapLinks: async (links) => dispatch('setMapLinks', { links: Array.isArray(links) ? links : [] }),
    setScenes: async (scenes) => dispatch('setScenes', { scenes: Array.isArray(scenes) ? scenes : [] }),
    setNpcs: async (npcs) => dispatch('setNpcs', { npcs: Array.isArray(npcs) ? npcs : [] }),
    setBattleTemplates: async (templates) => dispatch('setBattleTemplates', { templates: Array.isArray(templates) ? templates : [] }),
    setImpactMode: async (mode) => dispatch('setImpactMode', { mode }),
    deleteMap: async (mapId) => dispatch('deleteMap', { mapId }),
    upsertToken: async (t) => dispatch('upsertToken', t),
    moveToken: async (tokenId, x, y) => dispatch('moveToken', { tokenId, x, y }),
    deleteToken: async (tokenId) => dispatch('deleteToken', { tokenId }),
    upsertCharacter: async (charObj, syncTokenHp = false) => dispatch('upsertCharacter', { charObj, syncTokenHp }),
    upsertMonster: async (m) => dispatch('upsertMonster', m),
    applyMonsterDamage: async (monsterId, nextHp, damageMsg = null) => {
      await dispatch('applyMonsterDamage', { monsterId, nextHp });
      if (damageMsg) await dispatch('sendMessage', damageMsg);
    },
    deleteMonster: async (monsterId) => dispatch('deleteMonster', { monsterId }),
    sendMessage: async (msg) => dispatch('sendMessage', msg),
    fetchSessionArchive,
  };
}
