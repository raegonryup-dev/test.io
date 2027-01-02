// Firebase Auth (Google Sign-In via signInWithPopup) + Firestore real-time VTT adapter
// Zero composite indexes required; structured FirestoreErrorInfo logging enabled.

import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as fbSignOut,
  onAuthStateChanged,
} from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js';
import {
  getFirestore,
  doc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  addDoc,
  writeBatch,
  collection,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
  arrayUnion,
  arrayRemove,
} from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js';

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
};

let app = null;
let auth = null;
let db = null;
let initPromise = null;

async function ensureFirebase() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (typeof window !== 'undefined' && window.location.hostname === '127.0.0.1') {
      const nextUrl = new URL(window.location.href);
      nextUrl.hostname = 'localhost';
      window.location.replace(nextUrl.toString());
      throw new Error('Redirecting to localhost for Google Sign-In...');
    }
    const res = await fetch('./firebase-applet-config.json');
    if (!res.ok) throw new Error('Firebase 설정 파일(firebase-applet-config.json)을 불러오지 못했습니다.');
    const config = await res.json();
    app = initializeApp(config);
    auth = getAuth(app);
    db = getFirestore(app, config.firestoreDatabaseId);
    return { app, auth, db, config };
  })();
  return initPromise;
}

function handleFirestoreError(error, operationType, path) {
  const u = auth?.currentUser;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u?.uid || null,
      emailVerified: u?.emailVerified ?? null,
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(`${operationType} failed on ${path || 'unknown'}: ${errInfo.error}`);
}

/**
 * Generates an 80-bit cryptographically random session ID:
 * DW-XXXX-XXXX-XXXX-XXXX (32-symbol Crockford-like alphabet, 16 chars = 80 bits).
 */
function makeRoomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = new Uint8Array(16);
  crypto.getRandomValues(buf);
  const chars = Array.from(buf, (b) => alphabet[b & 31]).join('');
  return `DW-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}-${chars.slice(12, 16)}`;
}

function tsToMillis(ts) {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts.seconds === 'number') return ts.seconds * 1000 + Math.floor((ts.nanoseconds || 0) / 1e6);
  return 0;
}

export function createFirebaseAdapter() {
  let unsubs = [];
  let publicMessages = [];
  let secretMessages = [];
  const rawCharactersById = new Map();
  let currentSessionId = null;
  let onStateCb = null;

  let localState = {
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

  function clearSubs() {
    for (const u of unsubs) {
      try { u(); } catch {}
    }
    unsubs = [];
    rawCharactersById.clear();
  }

  function emitMergedMessages() {
    const map = new Map();
    for (const m of publicMessages) map.set(m.id, m);
    for (const m of secretMessages) map.set(m.id, { ...m, isSecret: true });
    const merged = Array.from(map.values()).sort((a, b) => tsToMillis(a.createdAt) - tsToMillis(b.createdAt));
    localState = { ...localState, messages: merged };
    onStateCb?.(localState);
  }

  function emitState(patch) {
    localState = { ...localState, ...patch };
    onStateCb?.(localState);
  }

  function getAuthUser() {
    return auth?.currentUser || null;
  }

  async function initAuthListener(cb) {
    await ensureFirebase();
    return onAuthStateChanged(auth, (user) => {
      if (!user) {
        clearSubs();
        currentSessionId = null;
      }
      cb(user);
    });
  }

  async function signIn() {
    await ensureFirebase();
    const provider = new GoogleAuthProvider();
    try {
      const cred = await signInWithPopup(auth, provider);
      return cred.user;
    } catch (err) {
      const code = err?.code || '';
      const isEmbedded = window.self !== window.top;
      if (
        isEmbedded ||
        code === 'auth/popup-blocked' ||
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        code === 'auth/unauthorized-domain'
      ) {
        err.needsStandaloneBrowser = true;
        err.standaloneUrl = window.location.href;
      }
      throw err;
    }
  }

  async function signOut() {
    await ensureFirebase();
    clearSubs();
    currentSessionId = null;
    await fbSignOut(auth);
  }

  async function listMySessions() {
    await ensureFirebase();
    const user = getAuthUser();
    if (!user) return [];
    const path = 'sessions';
    try {
      const q = query(collection(db, path), where('memberIds', 'array-contains', user.uid), limit(30));
      const snap = await getDocs(q);
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => tsToMillis(b.updatedAt || b.createdAt) - tsToMillis(a.updatedAt || a.createdAt));
      return list;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  }

  function subscribeSession(sessionId, cb, initialIsGm = false, initialSession = null) {
    clearSubs();
    currentSessionId = sessionId;
    onStateCb = cb;
    publicMessages = [];
    secretMessages = [];
    const user = getAuthUser();
    if (!user) return;

    // Set role synchronously so messages sent before first snapshot carry accurate senderRole
    localState = {
      ...localState,
      session: initialSession,
      isGm: Boolean(initialIsGm),
      role: initialIsGm ? 'gm' : 'player',
    };

    const base = `sessions/${sessionId}`;

    unsubs.push(onSnapshot(
      doc(db, 'sessions', sessionId),
      (snap) => {
        if (!snap.exists()) {
          emitState({ session: null });
          return;
        }
        const sess = { id: snap.id, ...snap.data() };
        try {
          sess.mapLinks = sess.mapLinksJson ? JSON.parse(sess.mapLinksJson) : (Array.isArray(sess.mapLinks) ? sess.mapLinks : []);
        } catch {
          sess.mapLinks = [];
        }
        try {
          sess.scenes = sess.scenesJson ? JSON.parse(sess.scenesJson) : (Array.isArray(sess.scenes) ? sess.scenes : []);
        } catch {
          sess.scenes = [];
        }
        try {
          sess.npcs = sess.npcsJson ? JSON.parse(sess.npcsJson) : (Array.isArray(sess.npcs) ? sess.npcs : []);
        } catch {
          sess.npcs = [];
        }
        try {
          sess.battleTemplates = sess.battleTemplatesJson ? JSON.parse(sess.battleTemplatesJson) : (Array.isArray(sess.battleTemplates) ? sess.battleTemplates : []);
        } catch {
          sess.battleTemplates = [];
        }
        const isGm = sess.gmUid === user.uid;
        emitState({ session: sess, isGm, role: isGm ? 'gm' : 'player' });
      },
      (err) => handleFirestoreError(err, OperationType.GET, base)
    ));

    function hydrateCharacter(docData) {
      if (!docData || typeof docData !== 'object') return docData;
      const inventory = Array.isArray(docData.inventory)
        ? docData.inventory.map((it) => {
          if (!it || typeof it !== 'object') return it;
          const tags = Array.isArray(it.tags)
            ? it.tags
            : String(it.tags || '').split(',').map((s) => s.trim()).filter(Boolean);
          return { ...it, tags };
        })
        : [];
      return { ...docData, gold: Number(docData.gold) || 0, inventory };
    }

    function hydrateMapDoc(docData) {
      if (!docData || typeof docData !== 'object') return docData;
      let portals = [];
      if (docData.portalsJson) {
        try {
          const parsed = JSON.parse(docData.portalsJson);
          if (Array.isArray(parsed)) portals = parsed;
        } catch {}
      } else if (Array.isArray(docData.portals)) {
        portals = docData.portals;
      }
      let shapes = [];
      if (docData.shapesJson) {
        try {
          const parsed = JSON.parse(docData.shapesJson);
          if (Array.isArray(parsed)) shapes = parsed;
        } catch {}
      } else if (Array.isArray(docData.shapes)) {
        shapes = docData.shapes;
      }
      return { ...docData, portals, shapes };
    }

    const watchCol = (sub, key) => {
      unsubs.push(onSnapshot(
        query(collection(db, 'sessions', sessionId, sub), limit(100)),
        (snap) => {
          if (sub === 'characters') rawCharactersById.clear();
          const docs = snap.docs.map((d) => {
            const data = d.data();
            if (sub === 'characters') rawCharactersById.set(d.id, data);
            const raw = { id: d.id, ...data };
            if (sub === 'characters') return hydrateCharacter(raw);
            if (sub === 'maps') return hydrateMapDoc(raw);
            if (sub === 'tokens') {
              let conditions = [];
              if (raw.conditionsJson) {
                try {
                  const p = JSON.parse(raw.conditionsJson);
                  if (Array.isArray(p)) conditions = p;
                } catch {}
              } else if (Array.isArray(raw.conditions)) {
                conditions = raw.conditions;
              }
              return { ...raw, conditions };
            }
            return raw;
          });
          emitState({ [key]: docs });
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `${base}/${sub}`)
      ));
    };
    watchCol('members', 'members');
    watchCol('maps', 'maps');
    watchCol('tokens', 'tokens');
    watchCol('characters', 'characters');
    watchCol('monsters', 'monsters');

    // Descending order with limit keeps newest messages even in long campaigns (sorted ascending client-side)
    unsubs.push(onSnapshot(
      query(collection(db, 'sessions', sessionId, 'messages'), orderBy('createdAt', 'desc'), limit(300)),
      (snap) => {
        publicMessages = snap.docs.map((d) => ({ id: d.id, ...d.data(), isSecret: false }));
        emitMergedMessages();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `${base}/messages`)
    ));
  }

  function safeInt(val, min, max, fallback) {
    const n = Number(val);
    const base = Number.isFinite(n) ? Math.round(n) : fallback;
    return Math.max(min, Math.min(max, base));
  }

  function assertSafeId(id, label = 'ID') {
    if (!/^[A-Za-z0-9_-]{1,140}$/.test(String(id || ''))) {
      throw new Error(`유효하지 않은 ${label} 형식입니다.`);
    }
    return String(id);
  }

  const DISALLOWED_NAME_CHARS = /[\u0000-\u001F\u007F\u00A0\u00AD\u034F\u115F-\u1160\u180E\u2000-\u200F\u2028-\u202F\u205F\u2060-\u206F\u2800\u3000\u3164\uFFA0\uFEFF]/g;
  const RESERVED_NAME_RE = /^[\s\[\(\{<【「『*#@!|/._-]*(시스템|system|gm|admin|운영자|관리자)([\s:._\]\)\}>】」』*#@!|/0-9-].*|$)/i;
  const HTTPS_URL_RE = /^https:\/\/([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}(:([1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?([/?#][^\s"'<>]*)?$/;
  const RASTER_BASE64_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
  const DIE_EXPR_RE = /^([1-9]|[1-4][0-9]|50)?[dD]([1-9][0-9]{0,2}|1000)([kK][hHlL]([1-9]|[1-4][0-9]|50))?([+-][0-9]{1,4}){0,4}$/;

  function sanitizeNickname(raw, isGm, fallback = '모험가', maxLen = 32) {
    let clean = String(raw ?? '').replace(DISALLOWED_NAME_CHARS, '').trim().slice(0, maxLen).trim();
    if (!clean) clean = String(fallback || '모험가').replace(DISALLOWED_NAME_CHARS, '').trim().slice(0, maxLen).trim() || '모험가';
    if (!isGm && RESERVED_NAME_RE.test(clean)) clean = '모험가';
    return clean;
  }

  function rawMapUrl(u) {
    const str = String(u || '').trim();
    if (!str) return '';
    if (str.length > 500000) throw new Error('맵 이미지 크기가 너무 큽니다. 더 작은 이미지를 사용해 주세요.');
    const isHttps = HTTPS_URL_RE.test(str);
    const isRasterData = RASTER_BASE64_RE.test(str);
    if (!isHttps && !isRasterData) throw new Error('맵 이미지는 https:// URL 또는 PNG/JPEG/WEBP/GIF 파일만 지원합니다.');
    return str;
  }

  function rawTokenUrl(u) {
    const str = String(u || '').trim();
    if (!str) return '';
    if (str.length > 180000) throw new Error('이미지 크기가 너무 큽니다. 더 작은 이미지를 사용해 주세요.');
    const isHttps = HTTPS_URL_RE.test(str);
    const isRasterData = RASTER_BASE64_RE.test(str);
    if (!isHttps && !isRasterData) throw new Error('이미지는 https:// URL 또는 PNG/JPEG/WEBP/GIF 파일만 지원합니다.');
    return str;
  }

  function subscribeSecretMessages(sessionId, isGm) {
    const user = getAuthUser();
    if (!user) return;
    const base = `sessions/${sessionId}/gm_messages`;
    const q = isGm
      ? query(collection(db, 'sessions', sessionId, 'gm_messages'), orderBy('createdAt', 'desc'), limit(200))
      : query(collection(db, 'sessions', sessionId, 'gm_messages'), where('senderUid', '==', user.uid), limit(100));

    unsubs.push(onSnapshot(
      q,
      (snap) => {
        secretMessages = snap.docs.map((d) => ({ id: d.id, ...d.data(), isSecret: true }));
        emitMergedMessages();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, base)
    ));
  }

  async function createSession({ title, nickname, ruleset = 'dungeon_world' }, onUpdate) {
    await ensureFirebase();
    const user = getAuthUser();
    if (!user) throw new Error('로그인이 필요합니다.');

    const code = makeRoomCode();
    const sessionId = code;
    const now = serverTimestamp();
    const defaultMapId = 'map_default';
    const safeNick = sanitizeNickname(nickname || user.displayName || 'GM', true, 'GM', 32);
    const sessionPayload = {
      code,
      title: String(title || '새 던전 월드 세션').trim().slice(0, 80) || '새 던전 월드 세션',
      ruleset: ['dungeon_world', 'dnd5e', 'free'].includes(ruleset) ? ruleset : 'dungeon_world',
      gmUid: user.uid,
      memberIds: [user.uid],
      isOpen: true,
      archived: false,
      activeMapId: defaultMapId,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await setDoc(doc(db, 'sessions', sessionId), sessionPayload);

      const batch = writeBatch(db);
      batch.set(doc(db, 'sessions', sessionId, 'members', user.uid), {
        uid: user.uid,
        nickname: safeNick,
        role: 'gm',
        joinedAt: now,
      });
      batch.set(doc(db, 'sessions', sessionId, 'maps', defaultMapId), {
        name: '기본 던전 맵',
        imageUrl: '',
        width: 1600,
        height: 1000,
        gridEnabled: true,
        gridSize: 64,
        updatedAt: now,
      });
      batch.set(doc(collection(db, 'sessions', sessionId, 'messages')), {
        senderUid: user.uid,
        senderName: '시스템',
        senderRole: 'gm',
        type: 'system',
        text: `세션 [${code}]이(가) 열렸습니다. 초대 링크나 방 코드를 플레이어에게 공유하세요.`,
        isSecret: false,
        payload: {},
        createdAt: now,
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `sessions/${sessionId}`);
    }

    localState.members = [{ uid: user.uid, nickname: safeNick, role: 'gm' }];
    subscribeSession(sessionId, onUpdate, true, { id: sessionId, ...sessionPayload });
    subscribeSecretMessages(sessionId, true);
    return { sessionId, code, isGm: true };
  }

  async function joinSession({ code, nickname }, onUpdate) {
    await ensureFirebase();
    const user = getAuthUser();
    if (!user) throw new Error('로그인이 필요합니다.');

    const sessionId = String(code || '').trim().toUpperCase();
    if (!/^DW-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(sessionId)) {
      throw new Error('올바른 클라우드 방 코드(DW-XXXX-XXXX-XXXX-XXXX)를 입력해 주세요.');
    }
    const sessRef = doc(db, 'sessions', sessionId);
    let snap;
    try {
      snap = await getDoc(sessRef);
    } catch (err) {
      if (String(err?.message || '').includes('Missing or insufficient permissions') || err?.code === 'permission-denied') {
        throw new Error('이 세션은 닫혔거나 보관되었거나 참가가 제한되었습니다.');
      }
      handleFirestoreError(err, OperationType.GET, `sessions/${sessionId}`);
    }
    if (!snap.exists()) throw new Error(`세션 "${sessionId}"을(를) 찾을 수 없습니다.`);
    const data = snap.data();
    const isGm = data.gmUid === user.uid;
    const isAlreadyMember = Array.isArray(data.memberIds) && data.memberIds.includes(user.uid);
    const now = serverTimestamp();

    const fallbackNick = isGm ? 'GM' : '모험가';
    let safeNick = sanitizeNickname(nickname || user.displayName || fallbackNick, isGm, fallbackNick, 32);

    try {
      if (!isAlreadyMember) {
        if (!data.isOpen || data.archived) {
          throw new Error('이 세션은 현재 참가가 잠겨 있거나 종료되었습니다.');
        }
        if ((data.memberIds || []).length >= 40) {
          throw new Error('이 세션의 참가 인원(최대 40명)이 가득 찼습니다.');
        }
        await updateDoc(sessRef, {
          memberIds: arrayUnion(user.uid),
        });
      }

      const memRef = doc(db, 'sessions', sessionId, 'members', user.uid);
      const memSnap = await getDoc(memRef);
      if (!memSnap.exists() && !data.archived) {
        const batch = writeBatch(db);
        batch.set(memRef, {
          uid: user.uid,
          nickname: safeNick,
          role: isGm ? 'gm' : 'player',
          joinedAt: now,
        });
        const joinMsgRef = doc(db, 'sessions', sessionId, 'messages', `join_${user.uid}`);
        const joinMsgSnap = await getDoc(joinMsgRef);
        if (!joinMsgSnap.exists()) {
          batch.set(joinMsgRef, {
            senderUid: user.uid,
            senderName: safeNick,
            senderRole: isGm ? 'gm' : 'player',
            type: 'join',
            text: `${safeNick}님이 입장했습니다.`,
            isSecret: false,
            payload: {},
            createdAt: now,
          });
        }
        await batch.commit();
      } else if (memSnap.exists()) {
        const storedNick = memSnap.data().nickname;
        if (!data.archived && nickname && storedNick !== safeNick) {
          await updateDoc(memRef, { nickname: safeNick });
        } else {
          safeNick = storedNick || safeNick;
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `sessions/${sessionId}`);
    }

    localState.members = [{ uid: user.uid, nickname: safeNick, role: isGm ? 'gm' : 'player' }];
    subscribeSession(sessionId, onUpdate, isGm, { id: sessionId, ...data });
    subscribeSecretMessages(sessionId, isGm);
    return { sessionId, code: data.code || sessionId, isGm };
  }

  function leaveSession() {
    clearSubs();
    currentSessionId = null;
    publicMessages = [];
    secretMessages = [];
  }

  async function touchSession() {
    if (!currentSessionId || !localState.isGm) return;
    try {
      await updateDoc(doc(db, 'sessions', currentSessionId), { updatedAt: serverTimestamp() });
    } catch {}
  }

  async function banMember(targetUid) {
    if (!currentSessionId || !localState.isGm) return;
    const user = getAuthUser();
    if (!user || !targetUid || targetUid === user.uid) {
      throw new Error('GM 본인은 차단할 수 없습니다.');
    }
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'sessions', currentSessionId, 'bans', targetUid), {
        uid: targetUid,
        createdAt: serverTimestamp(),
      });
      batch.update(doc(db, 'sessions', currentSessionId), {
        memberIds: arrayRemove(targetUid),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `sessions/${currentSessionId}/bans/${targetUid}`);
    }
  }

  async function upsertMap(mapObj) {
    if (!currentSessionId) return;
    const id = assertSafeId(mapObj.id || `map_${Date.now()}`, '맵 ID');
    const prev = (localState.maps || []).find((m) => m.id === id);
    const path = `sessions/${currentSessionId}/maps/${id}`;
    const imageUrl = rawMapUrl(mapObj.imageUrl !== undefined ? mapObj.imageUrl : (prev?.imageUrl || ''));
    const portals = Array.isArray(mapObj.portals)
      ? mapObj.portals
      : (Array.isArray(prev?.portals) ? prev.portals : []);
    const shapes = Array.isArray(mapObj.shapes)
      ? mapObj.shapes
      : (Array.isArray(prev?.shapes) ? prev.shapes : []);
    const portalsJson = JSON.stringify(portals).slice(0, 120000);
    const shapesJson = JSON.stringify(shapes).slice(0, 80000);
    const payload = {
      name: String(mapObj.name || prev?.name || '새 맵').trim().slice(0, 80) || '새 맵',
      imageUrl,
      width: safeInt(mapObj.width ?? prev?.width, 400, 4000, 1600),
      height: safeInt(mapObj.height ?? prev?.height, 300, 4000, 1000),
      gridEnabled: (mapObj.gridEnabled ?? prev?.gridEnabled) !== false,
      gridSize: safeInt(mapObj.gridSize ?? prev?.gridSize, 24, 160, 64),
      portalsJson,
      shapesJson,
      updatedAt: serverTimestamp(),
    };
    const gx = mapObj.graphX !== undefined ? mapObj.graphX : prev?.graphX;
    const gy = mapObj.graphY !== undefined ? mapObj.graphY : prev?.graphY;
    if (gx !== null && gx !== undefined && Number.isFinite(Number(gx))) {
      payload.graphX = Math.max(-10000, Math.min(10000, Math.round(Number(gx))));
    }
    if (gy !== null && gy !== undefined && Number.isFinite(Number(gy))) {
      payload.graphY = Math.max(-10000, Math.min(10000, Math.round(Number(gy))));
    }
    try {
      await setDoc(doc(db, 'sessions', currentSessionId, 'maps', id), payload);
      await touchSession();
      return id;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }

  async function setMapLinks(links) {
    if (!currentSessionId || !localState.isGm) return;
    const path = `sessions/${currentSessionId}`;
    const safeLinks = Array.isArray(links)
      ? links
        .filter((l) => l && typeof l.from === 'string' && typeof l.to === 'string' && l.from !== l.to)
        .slice(0, 120)
        .map((l) => ({ from: l.from.slice(0, 80), to: l.to.slice(0, 80) }))
      : [];
    try {
      await updateDoc(doc(db, 'sessions', currentSessionId), {
        mapLinksJson: JSON.stringify(safeLinks).slice(0, 20000),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  async function setScenes(scenes) {
    if (!currentSessionId || !localState.isGm) return;
    const path = `sessions/${currentSessionId}`;
    try {
      await updateDoc(doc(db, 'sessions', currentSessionId), {
        scenesJson: JSON.stringify(Array.isArray(scenes) ? scenes : []).slice(0, 120000),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  async function setNpcs(npcs) {
    if (!currentSessionId || !localState.isGm) return;
    const path = `sessions/${currentSessionId}`;
    try {
      await updateDoc(doc(db, 'sessions', currentSessionId), {
        npcsJson: JSON.stringify(Array.isArray(npcs) ? npcs : []).slice(0, 80000),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  async function setBattleTemplates(templates) {
    if (!currentSessionId || !localState.isGm) return;
    const path = `sessions/${currentSessionId}`;
    try {
      await updateDoc(doc(db, 'sessions', currentSessionId), {
        battleTemplatesJson: JSON.stringify(Array.isArray(templates) ? templates : []).slice(0, 40000),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  async function setActiveMap(mapId) {
    if (!currentSessionId) return;
    const id = assertSafeId(mapId, '맵 ID');
    const path = `sessions/${currentSessionId}`;
    try {
      await updateDoc(doc(db, 'sessions', currentSessionId), {
        activeMapId: id,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  async function setImpactMode(mode) {
    if (!currentSessionId || !localState.isGm) return;
    const path = `sessions/${currentSessionId}`;
    const safeMode = mode === 'strong' ? 'strong' : (mode === 'on' || mode === true ? 'on' : 'off');
    try {
      await updateDoc(doc(db, 'sessions', currentSessionId), {
        impactMode: safeMode,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  async function deleteMap(mapId) {
    if (!currentSessionId) return;
    const id = assertSafeId(mapId, '맵 ID');
    if (localState.session?.activeMapId === id) {
      throw new Error('현재 표시 중인 맵은 삭제할 수 없습니다.');
    }
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'sessions', currentSessionId, 'maps', id));
      const mapTokens = (localState.tokens || []).filter((t) => t.mapId === id);
      for (const tok of mapTokens) {
        batch.delete(doc(db, 'sessions', currentSessionId, 'tokens', tok.id));
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `sessions/${currentSessionId}/maps/${id}`);
    }
  }

  async function upsertToken(tok) {
    if (!currentSessionId) return;
    const user = getAuthUser();
    if (!user) return;
    const existing = tok.id ? localState.tokens.find((t) => t.id === tok.id) : null;
    const id = assertSafeId(tok.id || `tok_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, '토큰 ID');
    const path = `sessions/${currentSessionId}/tokens/${id}`;
    const effKind = existing ? existing.kind : (tok.kind === 'monster' || tok.kind === 'npc' ? tok.kind : 'pc');
    const maxAllowedHp = effKind === 'pc' ? 999 : 9999;
    const maxHp = safeInt(tok.maxHp, 0, maxAllowedHp, 0);
    const hp = maxHp === 0 ? 0 : safeInt(tok.hp, 0, maxHp, maxHp);
    const rawColor = String(tok.color || '');
    const safeColor = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(rawColor) ? rawColor : '#3b82f6';
    const xCoord = safeInt(tok.x ?? existing?.x, -1000, 5000, 400);
    const yCoord = safeInt(tok.y ?? existing?.y, -1000, 5000, 300);

    const safeConditions = Array.isArray(tok.conditions)
      ? tok.conditions.slice(0, 16).map((c) => String(c).slice(0, 32))
      : (Array.isArray(existing?.conditions) ? existing.conditions.slice(0, 16) : []);
    const conditionsJson = JSON.stringify(safeConditions).slice(0, 2000);

    try {
      if (existing && !localState.isGm) {
        if (existing.ownerUid !== user.uid) {
          throw new Error('본인 소유 토큰만 수정할 수 있습니다.');
        }
        await updateDoc(doc(db, 'sessions', currentSessionId, 'tokens', id), {
          name: String(tok.name || existing.name || '토큰').trim().slice(0, 40) || '토큰',
          imageUrl: rawTokenUrl(tok.imageUrl ?? existing.imageUrl ?? ''),
          color: safeColor,
          x: xCoord,
          y: yCoord,
          hp,
          maxHp,
          conditionsJson,
          updatedAt: serverTimestamp(),
        });
        return id;
      }

      const rawLinked = String(tok.linkedId || '');
      const linkedId = rawLinked ? assertSafeId(rawLinked, '연결 ID') : '';
      const mapId = assertSafeId(tok.mapId || localState.session?.activeMapId || 'map_default', '맵 ID');
      const sizeNum = Number(tok.size);
      const safeSize = Number.isFinite(sizeNum) ? Math.max(0.7, Math.min(3, sizeNum)) : 1;

      const batch = writeBatch(db);
      const now = serverTimestamp();
      batch.set(doc(db, 'sessions', currentSessionId, 'tokens', id), {
        mapId,
        kind: effKind,
        name: String(tok.name || '토큰').trim().slice(0, 40) || '토큰',
        ownerUid: existing ? existing.ownerUid : (tok.ownerUid || user.uid),
        linkedId,
        imageUrl: rawTokenUrl(tok.imageUrl || ''),
        color: safeColor,
        x: xCoord,
        y: yCoord,
        size: safeSize,
        hp,
        maxHp,
        conditionsJson,
        updatedAt: now,
      });
      if (localState.isGm && existing?.kind === 'monster' && existing.linkedId) {
        const linkedMon = (localState.monsters || []).find((m) => m.id === existing.linkedId);
        if (linkedMon) {
          const monMax = Math.max(1, maxHp);
          const monHp = Math.min(monMax, hp);
          batch.update(doc(db, 'sessions', currentSessionId, 'monsters', existing.linkedId), {
            hp: monHp,
            maxHp: monMax,
            updatedAt: now,
          });
        }
      }
      await batch.commit();
      return id;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }

  async function moveToken(tokenId, x, y) {
    if (!currentSessionId || !tokenId) return;
    const id = assertSafeId(tokenId, '토큰 ID');
    const path = `sessions/${currentSessionId}/tokens/${id}`;
    try {
      await updateDoc(doc(db, 'sessions', currentSessionId, 'tokens', id), {
        x: safeInt(x, -1000, 5000, 0),
        y: safeInt(y, -1000, 5000, 0),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  async function deleteToken(tokenId) {
    if (!currentSessionId || !tokenId) return;
    const id = assertSafeId(tokenId, '토큰 ID');
    try {
      await deleteDoc(doc(db, 'sessions', currentSessionId, 'tokens', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `sessions/${currentSessionId}/tokens/${id}`);
    }
  }

  function sanitizeMoveItem(m) {
    if (!m || typeof m !== 'object') return null;
    const o = m.outcomes && typeof m.outcomes === 'object' ? m.outcomes : {};
    return {
      id: String(m.id || `mv_${Date.now()}`).slice(0, 60),
      name: String(m.name || '액션').slice(0, 80),
      stat: String(m.stat || 'STR').slice(0, 10),
      trigger: String(m.trigger || '').slice(0, 240),
      description: String(m.description || '').slice(0, 400),
      outcomes: {
        success_10: String(o.success_10 || '').slice(0, 400),
        partial_7_9: String(o.partial_7_9 || '').slice(0, 400),
        miss_6: String(o.miss_6 || '').slice(0, 400),
      },
    };
  }

  function sanitizeInvItem(it) {
    if (!it || typeof it !== 'object') return null;
    const tagsStr = Array.isArray(it.tags)
      ? it.tags.slice(0, 4).map((t) => String(t).replace(/,/g, ' ').trim().slice(0, 30)).filter(Boolean).join(', ').slice(0, 120)
      : String(it.tags || '').slice(0, 120);
    const out = {
      id: String(it.id || `it_${Date.now()}`).slice(0, 60),
      name: String(it.name || '아이템').slice(0, 80),
      weight: safeInt(it.weight, 0, 50, 0),
      tags: tagsStr,
      armor_bonus: safeInt(it.armor_bonus, 0, 20, 0),
      damage_bonus: safeInt(it.damage_bonus, 0, 20, 0),
      equipped: Boolean(it.equipped),
    };
    if (Number.isInteger(it.slotIndex) && it.slotIndex >= 0 && it.slotIndex <= 100) {
      out.slotIndex = it.slotIndex;
    }
    return out;
  }

  function hydrateCharTags(docData) {
    if (!docData || typeof docData !== 'object') return docData;
    const inventory = Array.isArray(docData.inventory)
      ? docData.inventory.map((it) => {
        if (!it || typeof it !== 'object') return it;
        const tags = Array.isArray(it.tags)
          ? it.tags
          : String(it.tags || '').split(',').map((s) => s.trim()).filter(Boolean);
        return { ...it, tags };
      })
      : [];
    return { ...docData, gold: Number(docData.gold) || 0, inventory };
  }

  async function upsertCharacter(charObj, syncTokenHp = false) {
    if (!currentSessionId) return;
    const user = getAuthUser();
    if (!user) return;
    const id = assertSafeId(charObj.id || `char_${user.uid}`, '캐릭터 ID');
    const path = `sessions/${currentSessionId}/characters/${id}`;
    const existing = (localState.characters || []).find((c) => c.id === id) || null;
    const maxHp = safeInt(charObj.maxHp, 1, 999, 1);
    const hp = safeInt(charObj.hp, 0, maxHp, maxHp);
    const ownerUid = existing ? existing.ownerUid : (charObj.ownerUid || user.uid);
    const rawDie = String(charObj.damageDie || '1d6').replace(/\s+/g, '');
    const damageDie = DIE_EXPR_RE.test(rawDie) && rawDie.length <= 20 ? rawDie : '1d6';
    const imageUrl = rawTokenUrl(charObj.imageUrl || '');

    const moveLimit = existing ? 10 : 5;
    const invLimit = existing ? 12 : 8;
    const nextMoves = Array.isArray(charObj.moves) ? charObj.moves.slice(0, moveLimit).map(sanitizeMoveItem).filter(Boolean) : [];
    const nextInv = Array.isArray(charObj.inventory) ? charObj.inventory.slice(0, invLimit).map(sanitizeInvItem).filter(Boolean) : [];

    const clean = {
      ownerUid,
      name: String(charObj.name || '새 모험가').trim().slice(0, 40) || '새 모험가',
      classId: String(charObj.classId || '').slice(0, 40),
      className: String(charObj.className || '').slice(0, 60),
      level: safeInt(charObj.level, 1, 20, 1),
      xp: safeInt(charObj.xp, 0, 999, 0),
      alignment: String(charObj.alignment || '').slice(0, 40),
      race: String(charObj.race || '').slice(0, 40),
      imageUrl,
      hp,
      maxHp,
      armor: safeInt(charObj.armor, 0, 50, 0),
      armorManualOverride: charObj.armorManualOverride === null || charObj.armorManualOverride === undefined
        ? null : safeInt(charObj.armorManualOverride, 0, 50, 0),
      damageDie,
      baseLoad: safeInt(charObj.baseLoad, 0, 100, 10),
      maxLoad: safeInt(charObj.maxLoad, 0, 100, 10),
      gold: safeInt(charObj.gold ?? existing?.gold, 0, 9999999, 0),
      stats: {
        STR: safeInt(charObj.stats?.STR, 1, 24, 10),
        DEX: safeInt(charObj.stats?.DEX, 1, 24, 10),
        CON: safeInt(charObj.stats?.CON, 1, 24, 10),
        INT: safeInt(charObj.stats?.INT, 1, 24, 10),
        WIS: safeInt(charObj.stats?.WIS, 1, 24, 10),
        CHA: safeInt(charObj.stats?.CHA, 1, 24, 10),
      },
      moves: nextMoves,
      inventory: nextInv,
      bonds: String(charObj.bonds || '').slice(0, 2000),
      notes: String(charObj.notes || '').slice(0, 5000),
      updatedAt: serverTimestamp(),
    };
    try {
      const charRef = doc(db, 'sessions', currentSessionId, 'characters', id);
      const rawExisting = rawCharactersById.get(id) || null;
      const existingMoves = existing && Array.isArray(existing.moves) ? existing.moves.slice(0, 10).map(sanitizeMoveItem).filter(Boolean) : [];
      const existingInvFallback = existing && Array.isArray(existing.inventory) ? existing.inventory.slice(0, 12).map(sanitizeInvItem).filter(Boolean) : [];
      const rawExistingInv = Array.isArray(rawExisting?.inventory) ? rawExisting.inventory : existingInvFallback;
      const movesChanged = existing && JSON.stringify(nextMoves) !== JSON.stringify(existingMoves);
      const invChanged = existing && JSON.stringify(nextInv) !== JSON.stringify(existingInvFallback);
      const needsSplit = Boolean(existing && movesChanged && invChanged && (nextMoves.length > 5 || nextInv.length > 8));

      const batch = writeBatch(db);
      const now = serverTimestamp();
      batch.set(charRef, { ...clean, inventory: needsSplit ? rawExistingInv : nextInv, updatedAt: now });
      if (syncTokenHp) {
        const linked = (localState.tokens || []).filter(
          (t) => t.kind === 'pc' && t.linkedId === id && (localState.isGm || t.ownerUid === ownerUid)
        );
        for (const tok of linked) {
          batch.update(doc(db, 'sessions', currentSessionId, 'tokens', tok.id), {
            name: clean.name,
            hp: clean.hp,
            maxHp: clean.maxHp,
            imageUrl: clean.imageUrl,
            updatedAt: now,
          });
        }
      }
      await batch.commit();
      if (needsSplit) {
        await updateDoc(charRef, { inventory: nextInv, updatedAt: serverTimestamp() });
      }
      return id;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }

  async function upsertMonster(monObj) {
    if (!currentSessionId) return;
    const id = assertSafeId(monObj.id || `mon_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, '몬스터 ID');
    const path = `sessions/${currentSessionId}/monsters/${id}`;
    const maxHp = safeInt(monObj.maxHp ?? monObj.hp, 1, 9999, 1);
    const hp = safeInt(monObj.hp, 0, maxHp, maxHp);
    const rawDie = String(monObj.damageDie || '1d6').replace(/\s+/g, '');
    const damageDie = DIE_EXPR_RE.test(rawDie) && rawDie.length <= 20 ? rawDie : '1d6';
    try {
      const batch = writeBatch(db);
      const now = serverTimestamp();
      batch.set(doc(db, 'sessions', currentSessionId, 'monsters', id), {
        codexId: String(monObj.codexId || '').slice(0, 60),
        name: String(monObj.name || '몬스터').trim().slice(0, 60) || '몬스터',
        hp,
        maxHp,
        armor: safeInt(monObj.armor, 0, 50, 0),
        damageDie,
        tags: Array.isArray(monObj.tags) ? monObj.tags.slice(0, 12).map((t) => String(t).slice(0, 30)) : [],
        instinct: String(monObj.instinct || '').slice(0, 200),
        moves: Array.isArray(monObj.moves) ? monObj.moves.slice(0, 10).map((m) => String(m).slice(0, 200)) : [],
        description: String(monObj.description || '').slice(0, 1000),
        updatedAt: now,
      });
      const linked = (localState.tokens || []).filter((t) => t.kind === 'monster' && t.linkedId === id);
      for (const tok of linked) {
        batch.update(doc(db, 'sessions', currentSessionId, 'tokens', tok.id), {
          name: String(monObj.name || '몬스터').trim().slice(0, 40) || '몬스터',
          hp,
          maxHp,
          updatedAt: now,
        });
      }
      await batch.commit();
      return id;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }

  function normalizePayloadForType(msgType, rawPayload) {
    if (msgType === 'chat' || msgType === 'join' || msgType === 'system') return {};
    const out = sanitizePayload(rawPayload);
    if (msgType === 'roll' || msgType === 'move') delete out.calc;
    if (msgType !== 'damage') delete out.targetId;
    if (msgType === 'damage') {
      delete out.dwOutcome;
      delete out.moveName;
    }
    return out;
  }

  async function applyMonsterDamage(monsterId, nextHp, damageMsg = null) {
    if (!currentSessionId || !monsterId) return;
    const user = getAuthUser();
    if (!user) return;
    if (!localState.isGm) {
      if (damageMsg) await sendMessage(damageMsg);
      return;
    }
    const id = assertSafeId(monsterId, '몬스터 ID');
    const mon = (localState.monsters || []).find((m) => m.id === id);
    if (!mon) return;
    const maxHp = safeInt(mon.maxHp, 1, 9999, 1);
    const currentHp = safeInt(mon.hp, 0, maxHp, maxHp);
    const clamped = safeInt(nextHp, 0, maxHp, currentHp);
    try {
      const batch = writeBatch(db);
      const now = serverTimestamp();
      if (damageMsg) {
        const msgRef = doc(collection(db, 'sessions', currentSessionId, 'messages'));
        const myMem = (localState.members || []).find((m) => m.uid === user.uid);
        const safeName = sanitizeNickname(damageMsg.senderName || myMem?.nickname || 'GM', true, 'GM', 40);
        batch.set(msgRef, {
          senderUid: user.uid,
          senderName: safeName,
          senderRole: 'gm',
          type: 'damage',
          text: String(damageMsg.text || '').slice(0, 2000),
          isSecret: false,
          payload: normalizePayloadForType('damage', damageMsg.payload),
          createdAt: now,
        });
      }
      batch.update(doc(db, 'sessions', currentSessionId, 'monsters', id), {
        hp: clamped,
        updatedAt: now,
      });
      const linked = (localState.tokens || []).filter((t) => t.kind === 'monster' && t.linkedId === id);
      for (const tok of linked) {
        batch.update(doc(db, 'sessions', currentSessionId, 'tokens', tok.id), {
          hp: clamped,
          updatedAt: now,
        });
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `sessions/${currentSessionId}/monsters/${id}`);
    }
  }

  async function deleteMonster(monsterId) {
    if (!currentSessionId || !monsterId) return;
    const id = assertSafeId(monsterId, '몬스터 ID');
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'sessions', currentSessionId, 'monsters', id));
      const linked = (localState.tokens || []).filter((t) => t.kind === 'monster' && t.linkedId === id);
      for (const tok of linked) {
        batch.delete(doc(db, 'sessions', currentSessionId, 'tokens', tok.id));
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `sessions/${currentSessionId}/monsters/${id}`);
    }
  }

  function sanitizePayload(raw) {
    if (!raw || typeof raw !== 'object') return {};
    const out = {};
    if (typeof raw.expression === 'string') out.expression = raw.expression.slice(0, 60);
    if (typeof raw.total === 'number' && Number.isFinite(raw.total)) {
      out.total = Math.round(Math.max(-100000, Math.min(100000, raw.total)));
    }
    if (typeof raw.breakdown === 'string') out.breakdown = raw.breakdown.slice(0, 300);
    if (typeof raw.label === 'string') out.label = raw.label.slice(0, 100);
    if (typeof raw.moveName === 'string') out.moveName = raw.moveName.slice(0, 80);
    if (typeof raw.statKey === 'string') out.statKey = raw.statKey.slice(0, 12);
    if (raw.d20Tag === 'nat20' || raw.d20Tag === 'nat1' || raw.d20Tag === null) out.d20Tag = raw.d20Tag;
    if (typeof raw.outcomeText === 'string') out.outcomeText = raw.outcomeText.slice(0, 600);
    if (typeof raw.targetId === 'string') {
      const tid = raw.targetId.trim();
      if (tid === '' || /^[A-Za-z0-9_-]{1,140}$/.test(tid)) out.targetId = tid;
    }
    if (raw.dwOutcome && typeof raw.dwOutcome === 'object' && typeof out.total === 'number') {
      const tier = out.total >= 10 ? 'success' : (out.total >= 7 ? 'partial' : 'miss');
      const fallbackLabels = { success: '완전 성공 (10+)', partial: '부분 성공 (7-9)', miss: '실패 (6-)' };
      const label = String(raw.dwOutcome.label || '').trim().slice(0, 40) || fallbackLabels[tier];
      out.dwOutcome = {
        tier,
        label,
        xpHint: tier === 'miss',
      };
    } else if (raw.dwOutcome === null) {
      out.dwOutcome = null;
    }
    if (raw.calc && typeof raw.calc === 'object') {
      const c = raw.calc;
      const maxHp = Math.max(1, Math.min(9999, Math.round(Number(c.maxHp) || 1)));
      const rawDamage = Math.max(0, Math.min(9999, Math.round(Number(c.rawDamage) || 0)));
      const armor = Math.max(0, Math.min(100, Math.round(Number(c.armor) || 0)));
      const piercing = Math.max(0, Math.min(100, Math.round(Number(c.piercing) || 0)));
      const ignoreArmor = Boolean(c.ignoreArmor);
      const effectiveArmor = ignoreArmor ? 0 : Math.max(0, armor - piercing);
      const finalDamage = Math.max(0, rawDamage - effectiveArmor);
      const prevHp = Math.max(0, Math.min(maxHp, Math.round(Number(c.prevHp) || 0)));
      const nextHp = Math.max(0, Math.min(maxHp, prevHp - finalDamage));
      out.calc = {
        rawDamage,
        armor,
        piercing,
        ignoreArmor,
        effectiveArmor,
        finalDamage,
        prevHp,
        nextHp,
        maxHp,
      };
    }
    return out;
  }

  async function sendMessage(msg) {
    if (!currentSessionId) return;
    const user = getAuthUser();
    if (!user) return;
    const isSecret = Boolean(msg.isSecret);
    const colName = isSecret ? 'gm_messages' : 'messages';
    const path = `sessions/${currentSessionId}/${colName}`;
    const allowedTypes = ['chat', 'roll', 'move', 'damage', 'join', 'system'];
    const safeType = allowedTypes.includes(msg.type) ? msg.type : 'chat';
    const finalType = !localState.isGm && (safeType === 'system' || safeType === 'join') ? 'chat' : safeType;
    const myMem = (localState.members || []).find((m) => m.uid === user.uid);
    const safeName = localState.isGm
      ? sanitizeNickname(msg.senderName || myMem?.nickname || 'GM', true, 'GM', 40)
      : sanitizeNickname(myMem?.nickname || msg.senderName || '모험가', false, '모험가', 40);
    try {
      await addDoc(collection(db, 'sessions', currentSessionId, colName), {
        senderUid: user.uid,
        senderName: safeName,
        senderRole: localState.isGm ? 'gm' : 'player',
        type: finalType,
        text: String(msg.text || '').slice(0, 2000),
        isSecret,
        payload: normalizePayloadForType(finalType, msg.payload),
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  }

  async function fetchSessionArchive(sessionId) {
    await ensureFirebase();
    const user = getAuthUser();
    if (!user) throw new Error('로그인이 필요합니다.');
    const safeSessionId = String(sessionId || '').trim().toUpperCase();
    if (!/^DW-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(safeSessionId)) {
      throw new Error('유효하지 않은 세션 ID 형식입니다.');
    }
    try {
      const sSnap = await getDoc(doc(db, 'sessions', safeSessionId));
      if (!sSnap.exists()) throw new Error('세션을 찾을 수 없습니다.');
      const session = { id: sSnap.id, ...sSnap.data() };
      const isGm = session.gmUid === user.uid;
      const [memSnap, charSnap, monSnap, msgSnap, secSnap] = await Promise.all([
        getDocs(query(collection(db, 'sessions', safeSessionId, 'members'), limit(100))),
        getDocs(query(collection(db, 'sessions', safeSessionId, 'characters'), limit(100))),
        getDocs(query(collection(db, 'sessions', safeSessionId, 'monsters'), limit(100))),
        getDocs(query(collection(db, 'sessions', safeSessionId, 'messages'), orderBy('createdAt', 'desc'), limit(500))),
        getDocs(
          isGm
            ? query(collection(db, 'sessions', safeSessionId, 'gm_messages'), orderBy('createdAt', 'desc'), limit(200))
            : query(collection(db, 'sessions', safeSessionId, 'gm_messages'), where('senderUid', '==', user.uid), limit(100))
        ),
      ]);
      const msgs = [
        ...msgSnap.docs.map((d) => ({ id: d.id, ...d.data(), isSecret: false })),
        ...secSnap.docs.map((d) => ({ id: d.id, ...d.data(), isSecret: true })),
      ].sort((a, b) => tsToMillis(a.createdAt) - tsToMillis(b.createdAt));

      return {
        session,
        isGm,
        members: memSnap.docs.map((d) => d.data()),
        characters: charSnap.docs.map((d) => hydrateCharTags(d.data())),
        monsters: monSnap.docs.map((d) => d.data()),
        messages: msgs,
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `sessions/${safeSessionId}`);
    }
  }

  return {
    mode: 'firebase',
    initAuthListener,
    getAuthUser,
    signIn,
    signOut,
    listMySessions,
    createSession,
    joinSession,
    leaveSession,
    banMember,
    upsertMap,
    setActiveMap,
    setMapLinks,
    setScenes,
    setNpcs,
    setBattleTemplates,
    setImpactMode,
    deleteMap,
    upsertToken,
    moveToken,
    deleteToken,
    upsertCharacter,
    upsertMonster,
    applyMonsterDamage,
    deleteMonster,
    sendMessage,
    fetchSessionArchive,
  };
}
