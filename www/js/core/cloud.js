import { db, STORES } from './db.js';
import { nativeBridge } from './native-bridge.js';
import { toast, openModal, escapeHtml, formatBytes } from './ui.js';

const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyDnBO3G5xZtk3qkArp-DWUOI7aFRngCO8o',
  authDomain: 'mock-test-4ac5d.firebaseapp.com',
  projectId: 'mock-test-4ac5d',
  storageBucket: 'mock-test-4ac5d.firebasestorage.app',
  messagingSenderId: '704532603753',
  appId: '1:704532603753:web:a699e6ac03b2277a7153f8'
};

// Optional: paste your Firebase Web Client ID here (from Firebase Console → Auth → Google → Web SDK config)
// or save it directly inside the app under Hub → Cloud Sync.
const DEFAULT_GOOGLE_WEB_CLIENT_ID = '';

const LEGACY_HISTORY_COLS = ['history', 'results', 'testHistory', 'examHistory', 'mockHistory'];

let fb = null;
let fbInitPromise = null;
let activeSyncPromise = null;
let currentUser = null;
let syncState = 'offline'; // 'offline' | 'syncing' | 'synced'
const listeners = new Set();

async function parseDriveApiError(res, fallbackMsg) {
  try {
    const data = await res.clone().json();
    const msg = data?.error?.message;
    if (msg) return `${fallbackMsg}: ${msg}`;
  } catch (_) {}
  return `${fallbackMsg} (HTTP ${res.status})`;
}

function toMillis(val, fallback = 0) {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val?.toMillis === 'function') {
    try { return val.toMillis(); } catch (_) {}
  }
  if (typeof val === 'object' && typeof val.seconds === 'number') {
    return val.seconds * 1000 + Math.round((val.nanoseconds || 0) / 1e6);
  }
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed)) return parsed;
    const asNum = Number(val);
    if (Number.isFinite(asNum)) return asNum;
  }
  return fallback;
}

function stripFirestoreTypes(val) {
  if (val === null || val === undefined) return val;
  if (typeof val?.toMillis === 'function') return toMillis(val);
  if (typeof val === 'object' && typeof val.seconds === 'number' && typeof val.nanoseconds === 'number' && Object.keys(val).length <= 2) {
    return toMillis(val);
  }
  if (Array.isArray(val)) return val.map(stripFirestoreTypes);
  if (typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) out[k] = stripFirestoreTypes(v);
    }
    return out;
  }
  return val;
}

function sanitizeForFirestore(val) {
  if (val === null || val === undefined) return null;
  if (Array.isArray(val)) return val.map((v) => (v === undefined ? null : sanitizeForFirestore(v)));
  if (typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) out[k] = sanitizeForFirestore(v);
    }
    return out;
  }
  return val;
}

function normalizeRemoteRecord(storeName, docId, rawData) {
  const clean = stripFirestoreTypes(rawData || {});
  const id = String(clean.id || docId);
  const now = Date.now();

  if (storeName === STORES.ATTEMPTS) {
    const submittedAt = toMillis(
      clean.submittedAt ?? clean.completedAt ?? clean.timestamp ?? clean.date ?? clean.createdAt,
      now
    );
    const updatedAt = toMillis(clean.updatedAt, submittedAt || now);
    const score = Number(clean.score ?? clean.obtainedMarks ?? clean.marks ?? 0) || 0;
    const maxScore = Number(clean.maxScore ?? clean.totalMarks ?? clean.outOf ?? 0) || 0;
    const results = Array.isArray(clean.results) ? clean.results : [];
    const correct = Number(clean.correct ?? results.filter((r) => r.status === 'correct').length) || 0;
    const wrong = Number(clean.wrong ?? results.filter((r) => r.status === 'wrong').length) || 0;
    const totalQuestions = Number(clean.totalQuestions ?? (results.length || (correct + wrong + (Number(clean.unattempted) || 0)))) || 0;
    const unattempted = Number(clean.unattempted ?? Math.max(0, totalQuestions - correct - wrong)) || 0;
    const attempted = correct + wrong;
    const percentage = clean.percentage !== undefined && clean.percentage !== null
      ? Number(clean.percentage)
      : (maxScore > 0 ? Number(((Math.max(0, score) / maxScore) * 100).toFixed(1)) : 0);
    const accuracy = clean.accuracy !== undefined && clean.accuracy !== null
      ? Number(clean.accuracy)
      : (attempted > 0 ? Number(((correct / attempted) * 100).toFixed(1)) : 0);
    const totalTimeSec = Number(clean.totalTimeSec ?? clean.timeTakenSec ?? clean.timeSpentSec ?? clean.timeTaken ?? 0) || 0;

    return {
      ...clean,
      id,
      testId: clean.testId || clean.paperId || '',
      testTitle: clean.testTitle || clean.testName || clean.title || 'Mock Test',
      exam: clean.exam || clean.examTrack || clean.category || 'General',
      subject: clean.subject || 'General',
      mode: clean.mode || 'full',
      score: Number(score.toFixed(2)),
      maxScore: Number(maxScore.toFixed(2)),
      percentage: Number.isFinite(percentage) ? percentage : 0,
      accuracy: Number.isFinite(accuracy) ? accuracy : 0,
      correct,
      wrong,
      unattempted,
      totalQuestions,
      totalTimeSec,
      sectionStats: (clean.sectionStats && typeof clean.sectionStats === 'object') ? clean.sectionStats : {},
      results,
      submittedAt,
      updatedAt
    };
  }

  if (storeName === STORES.TESTS) {
    const createdAt = toMillis(clean.createdAt ?? clean.timestamp, now);
    const updatedAt = toMillis(clean.updatedAt, createdAt || now);
    return {
      ...clean,
      id,
      title: clean.title || clean.name || 'Untitled Mock Test',
      exam: clean.exam || 'General',
      subject: clean.subject || 'General',
      category: clean.category || 'full',
      questions: Array.isArray(clean.questions) ? clean.questions : [],
      createdAt,
      updatedAt
    };
  }

  return {
    ...clean,
    id,
    updatedAt: toMillis(clean.updatedAt ?? clean.createdAt, now)
  };
}

function emit() {
  const snapshot = cloud.getStatus();
  listeners.forEach((fn) => fn(snapshot));
  updateHeaderSyncPill(snapshot);
}

function updateHeaderSyncPill(st) {
  const pill = document.getElementById('btn-sync-pill');
  const txt = document.getElementById('sync-pill-text');
  if (!pill || !txt) return;
  if (!st.enabled) {
    pill.classList.add('hidden');
    return;
  }
  pill.classList.remove('hidden');
  pill.className = `sync-pill ${st.syncState === 'syncing' ? 'syncing' : st.syncState === 'synced' ? '' : 'offline'}`;
  txt.textContent = st.syncState === 'syncing' ? 'Syncing...' : st.syncState === 'synced' ? 'Synced' : 'Offline';
}

async function loadFirebaseSdk() {
  if (fb) return fb;
  if (fbInitPromise) return fbInitPromise;

  fbInitPromise = (async () => {
    const [appMod, authMod, fsMod] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js'),
      import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js')
    ]);
    const existingApps = typeof appMod.getApps === 'function' ? appMod.getApps() : [];
    const app = existingApps.length ? appMod.getApp() : appMod.initializeApp(FIREBASE_CONFIG);
    const auth = authMod.getAuth(app);
    let firestore;
    try {
      firestore = typeof fsMod.initializeFirestore === 'function'
        ? fsMod.initializeFirestore(app, { ignoreUndefinedProperties: true })
        : fsMod.getFirestore(app);
    } catch (_) {
      firestore = fsMod.getFirestore(app);
    }
    fb = { app, auth, firestore, authMod, fsMod };

    // Complete any web redirect sign-in if mobile Chrome fell back to redirect
    if (!nativeBridge.isNative()) {
      authMod.getRedirectResult(auth).then((res) => {
        if (res?.user) {
          const cred = authMod.GoogleAuthProvider.credentialFromResult(res);
          if (cred?.accessToken) cloud.setDriveToken(cred.accessToken);
          currentUser = res.user;
          emit();
          cloud.syncNow({ silent: true }).catch(() => {});
        }
      }).catch(() => {});
    }

    authMod.onAuthStateChanged(auth, (user) => {
      currentUser = user || null;
      if (user) {
        if (syncState !== 'syncing') syncState = 'synced';
        emit();
        cloud.syncNow({ silent: true }).catch(() => {});
      } else {
        syncState = 'offline';
        emit();
      }
    });
    return fb;
  })().catch((err) => {
    fbInitPromise = null;
    throw err;
  });

  return fbInitPromise;
}

export const cloud = {
  subscribe(fn) {
    listeners.add(fn);
    fn(this.getStatus());
    return () => listeners.delete(fn);
  },

  getStatus() {
    return {
      enabled: Boolean(this._enabled),
      user: currentUser ? { uid: currentUser.uid, email: currentUser.email, displayName: currentUser.displayName } : null,
      syncState,
      driveConnected: this.isDriveConnected()
    };
  },

  _enabled: false,

  async getGoogleWebClientId() {
    const saved = await db.getSetting('google_web_client_id', '');
    return String(saved || DEFAULT_GOOGLE_WEB_CLIENT_ID || '').trim();
  },

  async setGoogleWebClientId(clientId) {
    await db.setSetting('google_web_client_id', String(clientId || '').trim());
  },

  async initIfEnabled() {
    this._enabled = await db.getSetting('cloud_sync_enabled', false);
    emit();
    if (!this._enabled) return;
    try {
      await loadFirebaseSdk();
    } catch (_) {
      syncState = 'offline';
      emit();
    }
  },

  async setEnabled(val) {
    this._enabled = Boolean(val);
    await db.setSetting('cloud_sync_enabled', this._enabled);
    if (this._enabled) {
      try { await loadFirebaseSdk(); } catch (err) { toast(`Cloud SDK unavailable offline: ${err.message}`, 'warn'); }
    } else {
      syncState = 'offline';
    }
    emit();
  },

  async signInEmail(email, password, { isSignUp = false, displayName = '' } = {}) {
    await this.setEnabled(true);
    const { auth, authMod } = await loadFirebaseSdk();
    if (isSignUp) {
      const cred = await authMod.createUserWithEmailAndPassword(auth, email, password);
      if (displayName) await authMod.updateProfile(cred.user, { displayName });
      currentUser = cred.user;
    } else {
      const cred = await authMod.signInWithEmailAndPassword(auth, email, password);
      currentUser = cred.user;
    }
    emit();
    await this.syncNow();
    return currentUser;
  },

  async signInGoogle({ includeDrive = true } = {}) {
    await this.setEnabled(true);
    const { auth, authMod } = await loadFirebaseSdk();

    // Native Android APK Path (Android Credential Manager -> Firebase signInWithCredential)
    if (nativeBridge.isNative()) {
      const webClientId = await this.getGoogleWebClientId();
      const { idToken, accessToken } = await nativeBridge.nativeGoogleSignIn(webClientId, { includeDrive });
      const credential = authMod.GoogleAuthProvider.credential(idToken || null, accessToken || null);
      const res = await authMod.signInWithCredential(auth, credential);
      if (accessToken && includeDrive) this.setDriveToken(accessToken);
      currentUser = res.user;
      emit();
      await this.syncNow();
      return currentUser;
    }

    // Web / PWA Path (Popup with automatic Redirect fallback on mobile browsers)
    const provider = new authMod.GoogleAuthProvider();
    if (includeDrive) {
      // Production-safe non-sensitive scope (no CASA security audit required)
      provider.addScope('https://www.googleapis.com/auth/drive.file');
    }
    try {
      const res = await authMod.signInWithPopup(auth, provider);
      const cred = authMod.GoogleAuthProvider.credentialFromResult(res);
      if (cred?.accessToken && includeDrive) this.setDriveToken(cred.accessToken);
      currentUser = res.user;
      emit();
      await this.syncNow();
      return currentUser;
    } catch (err) {
      const code = err?.code || '';
      if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
        toast('Redirecting to Google Sign-In...', 'info');
        await authMod.signInWithRedirect(auth, provider);
        return null;
      }
      throw err;
    }
  },

  async signInGoogleWithDrive() {
    return this.signInGoogle({ includeDrive: true });
  },

  async signOut() {
    this.setDriveToken('');
    if (nativeBridge.isNative()) {
      await nativeBridge.nativeGoogleSignOut().catch(() => {});
    }
    if (fb?.auth) {
      await fb.authMod.signOut(fb.auth).catch(() => {});
    }
    currentUser = null;
    syncState = 'offline';
    emit();
  },

  /* ---------- LWW + TOMBSTONE SYNC FOR EXAMS, TEST HISTORY & BOOKMARKS ---------- */
  async syncStore(storeName, collectionName, { pullOnly = false } = {}) {
    if (!fb || !currentUser) return { pulled: 0, pushed: 0 };
    const { firestore, fsMod } = fb;
    const uid = currentUser.uid;
    const colRef = fsMod.collection(firestore, 'users', uid, collectionName);

    const [localRows, snap] = await Promise.all([
      db.getAll(storeName),
      fsMod.getDocs(colRef)
    ]);

    const localMap = new Map(localRows.map((r) => [r.id, r]));
    const remoteMap = new Map();
    snap.forEach((d) => {
      const normalized = normalizeRemoteRecord(storeName, d.id, d.data());
      remoteMap.set(normalized.id, normalized);
    });

    let pulled = 0;
    let pushed = 0;
    const allIds = new Set([...localMap.keys(), ...remoteMap.keys()]);
    for (const id of allIds) {
      const loc = localMap.get(id);
      const rem = remoteMap.get(id);
      const locTs = toMillis(loc?.updatedAt, 0);
      const remTs = toMillis(rem?.updatedAt, 0);

      if (!pullOnly && loc && (!rem || locTs > remTs)) {
        const cleanDoc = sanitizeForFirestore({ ...loc, id, updatedAt: locTs || Date.now() });
        await fsMod.setDoc(fsMod.doc(firestore, 'users', uid, collectionName, id), cleanDoc);
        pushed++;
      } else if (rem && (!loc || remTs > locTs)) {
        await db.put(storeName, rem, { preserveUpdatedAt: true });
        pulled++;
      }
    }
    return { pulled, pushed };
  },

  /* Sync custom user-named Exam Categories across devices */
  async syncExamCategories({ pullOnly = false } = {}) {
    if (!fb || !currentUser) return false;
    try {
      const { firestore, fsMod } = fb;
      const docRef = fsMod.doc(firestore, 'users', currentUser.uid, 'meta', 'exam_categories');
      const [localRow, snap] = await Promise.all([
        db.get(STORES.SETTINGS, 'exam_categories'),
        fsMod.getDoc(docRef)
      ]);
      const localCats = Array.isArray(localRow?.value) ? localRow.value : null;
      const localTs = toMillis(localRow?.updatedAt, 0);
      const remData = snap.exists() ? stripFirestoreTypes(snap.data()) : null;
      const remCats = Array.isArray(remData?.categories) ? remData.categories : null;
      const remTs = toMillis(remData?.updatedAt, 0);

      if (remCats && (!localCats || remTs > localTs)) {
        await db.put(STORES.SETTINGS, { key: 'exam_categories', value: remCats, updatedAt: remTs }, { preserveUpdatedAt: true });
        return true;
      } else if (!pullOnly && localCats && (!remCats || localTs > remTs)) {
        await fsMod.setDoc(docRef, sanitizeForFirestore({ categories: localCats, updatedAt: localTs || Date.now() }));
      }
    } catch (_) {}
    return false;
  },

  async pushExamCategories(categories) {
    if (!this._enabled || !currentUser || !fb || !Array.isArray(categories)) return;
    try {
      const { firestore, fsMod } = fb;
      const docRef = fsMod.doc(firestore, 'users', currentUser.uid, 'meta', 'exam_categories');
      await fsMod.setDoc(docRef, sanitizeForFirestore({ categories, updatedAt: Date.now() }));
    } catch (_) {}
  },

  /* Pull any legacy test history stored under older subcollection names (history / results / testHistory) */
  async pullLegacyHistoryCollections() {
    if (!fb || !currentUser) return 0;
    const { firestore, fsMod } = fb;
    const uid = currentUser.uid;
    const localRows = await db.getAll(STORES.ATTEMPTS);
    const localMap = new Map(localRows.map((r) => [r.id, r]));
    let imported = 0;

    for (const colName of LEGACY_HISTORY_COLS) {
      try {
        const snap = await fsMod.getDocs(fsMod.collection(firestore, 'users', uid, colName));
        if (snap.empty) continue;
        for (const d of snap.docs) {
          const normalized = normalizeRemoteRecord(STORES.ATTEMPTS, d.id, d.data());
          const existing = localMap.get(normalized.id);
          if (!existing || normalized.updatedAt > toMillis(existing.updatedAt, 0)) {
            await db.put(STORES.ATTEMPTS, normalized, { preserveUpdatedAt: true });
            localMap.set(normalized.id, normalized);
            imported++;
          }
        }
      } catch (_) {
        // Ignore missing/restricted legacy subcollections gracefully
      }
    }
    return imported;
  },

  async loadTestHistory({ silent = false } = {}) {
    if (!this._enabled || !currentUser) {
      if (!silent) toast('Sign in under Hub → Cloud Sync first to load Firebase test history.', 'warn', 3600);
      return { signedIn: false, attemptsPulled: 0, testsPulled: 0, totalAttempts: 0 };
    }
    syncState = 'syncing';
    emit();
    try {
      const [testsRes, attRes, bmRes, legacyPulled] = await Promise.all([
        this.syncStore(STORES.TESTS, 'tests', { pullOnly: true }),
        this.syncStore(STORES.ATTEMPTS, 'attempts', { pullOnly: true }),
        this.syncStore(STORES.BOOKMARKS, 'bookmarks', { pullOnly: true }),
        this.pullLegacyHistoryCollections(),
        this.syncExamCategories({ pullOnly: true })
      ]);
      const allActiveAttempts = await db.getActive(STORES.ATTEMPTS);
      const attemptsPulled = attRes.pulled + legacyPulled;
      syncState = 'synced';
      emit();
      window.dispatchEvent(new CustomEvent('jedidiah:data-updated'));
      if (!silent) {
        if (attemptsPulled > 0 || testsRes.pulled > 0 || bmRes.pulled > 0) {
          toast(`Loaded from Firebase: ${attemptsPulled} attempt(s), ${testsRes.pulled} test(s)`, 'success', 3400);
        } else {
          toast(`Firebase history up to date (${allActiveAttempts.length} attempt(s) total)`, 'success');
        }
      }
      return { signedIn: true, attemptsPulled, testsPulled: testsRes.pulled, totalAttempts: allActiveAttempts.length };
    } catch (err) {
      syncState = 'offline';
      emit();
      if (!silent) toast(`Could not load Firebase history: ${err.message}`, 'warn', 4000);
      return { signedIn: true, error: err.message, attemptsPulled: 0, testsPulled: 0, totalAttempts: 0 };
    }
  },

  async syncNow({ silent = false } = {}) {
    if (!this._enabled || !currentUser) return;
    if (activeSyncPromise) {
      const prev = await activeSyncPromise;
      if (!silent && prev && !prev.error) {
        toast(
          prev.pulledTotal || prev.pushedTotal
            ? `Synced · ↓ ${prev.pulledTotal} loaded · ↑ ${prev.pushedTotal} backed up`
            : 'Cloud sync complete (all up to date)',
          'success'
        );
      }
      return prev;
    }

    syncState = 'syncing';
    emit();

    activeSyncPromise = (async () => {
      try {
        const tRes = await this.syncStore(STORES.TESTS, 'tests');
        const aRes = await this.syncStore(STORES.ATTEMPTS, 'attempts');
        const bRes = await this.syncStore(STORES.BOOKMARKS, 'bookmarks');
        const legacyPulled = await this.pullLegacyHistoryCollections();
        await this.syncExamCategories();
        syncState = 'synced';
        emit();
        window.dispatchEvent(new CustomEvent('jedidiah:data-updated'));
        const pulledTotal = tRes.pulled + aRes.pulled + bRes.pulled + legacyPulled;
        const pushedTotal = tRes.pushed + aRes.pushed + bRes.pushed;
        if (!silent) {
          toast(
            pulledTotal || pushedTotal
              ? `Synced · ↓ ${pulledTotal} loaded · ↑ ${pushedTotal} backed up`
              : 'Cloud sync complete (all up to date)',
            'success'
          );
        }
        return { pulledTotal, pushedTotal };
      } catch (err) {
        syncState = 'offline';
        emit();
        if (!silent) toast(`Sync paused: ${err.message}`, 'warn');
        return { error: err.message, pulledTotal: 0, pushedTotal: 0 };
      } finally {
        activeSyncPromise = null;
      }
    })();

    return activeSyncPromise;
  },

  async pushSingle(storeName, collectionName, record) {
    if (!this._enabled || !currentUser || !fb || !record?.id) return;
    try {
      const { firestore, fsMod } = fb;
      const cleanDoc = sanitizeForFirestore({ ...record, updatedAt: record.updatedAt || Date.now() });
      await fsMod.setDoc(fsMod.doc(firestore, 'users', currentUser.uid, collectionName, record.id), cleanDoc);
    } catch (_) {}
  },

  /* ---------- GOOGLE DRIVE VAULT (PRODUCTION-SAFE drive.file + PERSISTENT TOKEN) ---------- */
  getDriveToken() {
    try { return localStorage.getItem('jd_drive_token') || ''; }
    catch (_) { return ''; }
  },
  setDriveToken(tok) {
    try {
      if (tok) {
        localStorage.setItem('jd_drive_token', tok);
        localStorage.setItem('jd_drive_token_ts', String(Date.now()));
      } else {
        localStorage.removeItem('jd_drive_token');
        localStorage.removeItem('jd_drive_token_ts');
        localStorage.removeItem('jd_drive_folder');
      }
    } catch (_) {}
    emit();
  },
  isDriveConnected() { return Boolean(this.getDriveToken()); },

  async getValidDriveToken() {
    let token = this.getDriveToken();
    let ts = 0; try { ts = Number(localStorage.getItem('jd_drive_token_ts') || 0); } catch (_) {}
    const stale = !token || (ts > 0 && (Date.now() - ts) > 50 * 60 * 1000);
    if (stale && nativeBridge.isNative()) {
      const cid = await this.getGoogleWebClientId();
      if (cid) {
        const ref = await nativeBridge.nativeGoogleRefresh(cid);
        if (ref?.accessToken) {
          this.setDriveToken(ref.accessToken);
          token = ref.accessToken;
        }
      }
    }
    return token;
  },

  async driveFetch(url, options = {}) {
    let token = await this.getValidDriveToken();
    if (!token) throw new Error('Connect Google Drive first.');
    const doFetch = (tok) => fetch(url, {
      ...options,
      headers: { ...(options.headers || {}), Authorization: `Bearer ${tok}` }
    });
    let res = await doFetch(token);
    if (res.status === 401 && nativeBridge.isNative()) {
      const cid = await this.getGoogleWebClientId();
      const ref = cid ? await nativeBridge.nativeGoogleRefresh(cid) : null;
      if (ref?.accessToken) {
        this.setDriveToken(ref.accessToken);
        res = await doFetch(ref.accessToken);
      }
    }
    if (res.status === 401) this.setDriveToken('');
    return res;
  },

  async ensureVaultFolder() {
    let cached = '';
    try { cached = localStorage.getItem('jd_drive_folder') || ''; } catch (_) {}
    if (cached) return cached;

    const q = encodeURIComponent("name='ExamForge_Vault' and mimeType='application/vnd.google-apps.folder' and trashed=false");
    const search = await this.driveFetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`);
    if (!search.ok) {
      throw new Error(await parseDriveApiError(search, 'Could not access Google Drive'));
    }
    const data = await search.json();
    if (data.files?.length) {
      try { localStorage.setItem('jd_drive_folder', data.files[0].id); } catch (_) {}
      return data.files[0].id;
    }
    const created = await this.driveFetch('https://www.googleapis.com/drive/v3/files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'ExamForge_Vault', mimeType: 'application/vnd.google-apps.folder' })
    });
    if (!created.ok) throw new Error(await parseDriveApiError(created, 'Could not create ExamForge_Vault folder'));
    const folder = await created.json();
    try { localStorage.setItem('jd_drive_folder', folder.id); } catch (_) {}
    return folder.id;
  },

  async uploadDriveFile(fileOrBlob, filename, mimeType, { overwriteExisting = false } = {}) {
    const doUpload = async (retrying = false) => {
      const folderId = await this.ensureVaultFolder();

      // Optionally update existing same-name file inside ExamForge_Vault instead of creating duplicates
      if (overwriteExisting) {
        const safeName = String(filename || '').replace(/'/g, "\'");
        const q = encodeURIComponent(`name='${safeName}' and '${folderId}' in parents and trashed=false`);
        const findRes = await this.driveFetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,webViewLink)`);
        if (findRes.ok) {
          const found = await findRes.json();
          if (found.files?.length) {
            const existingId = found.files[0].id;
            const patchRes = await this.driveFetch(
              `https://www.googleapis.com/upload/drive/v3/files/${existingId}?uploadType=media&fields=id,name,webViewLink`,
              { method: 'PATCH', headers: { 'Content-Type': mimeType }, body: fileOrBlob }
            );
            if (patchRes.ok) return patchRes.json();
          }
        }
      }

      const form = new FormData();
      form.append('metadata', new Blob([JSON.stringify({ name: filename, parents: [folderId], mimeType })], { type: 'application/json' }));
      form.append('file', fileOrBlob);

      const res = await this.driveFetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink', {
        method: 'POST',
        body: form
      });
      // Auto-recover if cached ExamForge_Vault folder was deleted/trashed in Drive
      if (res.status === 404 && !retrying) {
        try { localStorage.removeItem('jd_drive_folder'); } catch (_) {}
        return doUpload(true);
      }
      if (!res.ok) throw new Error(await parseDriveApiError(res, 'Drive upload failed'));
      return res.json();
    };
    return doUpload(false);
  },

  async downloadDriveBlob(fileId) {
    const res = await this.driveFetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`);
    if (!res.ok) throw new Error(await parseDriveApiError(res, 'Drive download failed'));
    return res.blob();
  },

  /* One-Tap Full App Backup & Restore to Google Drive (ExamForge_Vault, same-day deduplicated) */
  async backupAllToDrive() {
    if (!this.isDriveConnected()) await this.signInGoogleWithDrive();
    const data = await db.exportJSON();
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const fname = `jedidiah-backup-${stamp}.json`;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const up = await this.uploadDriveFile(blob, fname, 'application/json', { overwriteExisting: true });
    return { ...up, filename: fname };
  },

  async restoreBackupFromDrive(onRestored) {
    if (!this.isDriveConnected()) await this.signInGoogleWithDrive();
    this.openDriveFilePicker({
      title: 'Restore Full Backup from Drive',
      filterKind: 'json',
      multiple: false,
      initialQuery: 'jedidiah-backup',
      async onPick([fileMeta]) {
        try {
          toast(`Downloading ${fileMeta.name}...`);
          const raw = await cloud.downloadDriveText(fileMeta.id);
          await db.importJSON(JSON.parse(raw));
          if (onRestored) await onRestored(fileMeta);
        } catch (err) {
          toast(`Drive restore failed: ${err?.message || err}`, 'error');
        }
      }
    });
  },

  extractDriveFileId(urlOrId = '') {
    const raw = String(urlOrId || '').trim();
    if (!raw) return '';
    const m1 = raw.match(/\/d\/([a-zA-Z0-9_-]{15,})/);
    if (m1) return m1[1];
    const m2 = raw.match(/[?&]id=([a-zA-Z0-9_-]{15,})/);
    if (m2) return m2[1];
    if (/^[a-zA-Z0-9_-]{20,}$/.test(raw)) return raw;
    return '';
  },

  async listDriveFiles({ query = '', folderId = '', filterKind = 'all', pageSize = 40 } = {}) {

    const clauses = ['trashed = false'];
    const cleanQ = String(query || '').trim().replace(/'/g, "\\'");
    if (cleanQ) {
      clauses.push(`name contains '${cleanQ}'`);
    } else if (folderId) {
      clauses.push(`'${folderId}' in parents`);
    }

    const folderClause = "mimeType = 'application/vnd.google-apps.folder'";
    if (!cleanQ) {
      if (filterKind === 'json') {
        clauses.push(`(${folderClause} or mimeType = 'application/json' or name contains '.json' or name contains '.txt')`);
      } else if (filterKind === 'diagrams') {
        clauses.push(`(${folderClause} or mimeType = 'application/zip' or mimeType = 'application/x-zip-compressed' or mimeType contains 'image/' or name contains '.zip')`);
      } else if (filterKind === 'pdf') {
        clauses.push(`(${folderClause} or mimeType = 'application/pdf' or name contains '.pdf')`);
      }
    } else {
      if (filterKind === 'json') {
        clauses.push(`(mimeType = 'application/json' or name contains '.json' or name contains '.txt')`);
      } else if (filterKind === 'diagrams') {
        clauses.push(`(mimeType = 'application/zip' or mimeType = 'application/x-zip-compressed' or mimeType contains 'image/' or name contains '.zip')`);
      } else if (filterKind === 'pdf') {
        clauses.push(`(mimeType = 'application/pdf' or name contains '.pdf')`);
      }
    }

    const params = new URLSearchParams({
      q: clauses.join(' and '),
      pageSize: String(pageSize),
      orderBy: 'folder,modifiedTime desc',
      fields: 'files(id,name,mimeType,size,modifiedTime,webViewLink)'
    });

    const res = await this.driveFetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`);
    if (!res.ok) {
      throw new Error(await parseDriveApiError(res, 'Drive listing failed'));
    }
    const data = await res.json();
    return Array.isArray(data.files) ? data.files : [];
  },

  async downloadDriveText(fileId) {
    const blob = await this.downloadDriveBlob(fileId);
    return blob.text();
  },

  async downloadDriveFile(fileId, fileName = 'drive_file', mimeType = 'application/octet-stream') {
    const blob = await this.downloadDriveBlob(fileId);
    return new File([blob], fileName, { type: blob.type || mimeType });
  },

  openDriveFilePicker({ title = 'Load from Google Drive', filterKind = 'all', multiple = false, initialQuery = '', onPick } = {}) {
    let curFolderId = '';
    let folderStack = [];
    let searchQ = String(initialQuery || '');
    let loading = false;
    let items = [];
    const selectedMap = new Map();

    const kindHint = filterKind === 'json'
      ? 'Showing folders & .json files'
      : filterKind === 'diagrams'
        ? 'Showing folders, .zip archives & images'
        : filterKind === 'pdf'
          ? 'Showing folders & .pdf files'
          : 'Showing all Drive files';

    const iconFor = (f) => {
      const m = f.mimeType || '';
      const n = (f.name || '').toLowerCase();
      if (m === 'application/vnd.google-apps.folder') return '📁';
      if (m === 'application/pdf' || n.endsWith('.pdf')) return '📄';
      if (n.endsWith('.zip') || m.includes('zip')) return '🗜️';
      if (m.startsWith('image/')) return '🖼️';
      if (n.endsWith('.json') || m.includes('json')) return '🧾';
      return '📎';
    };

    openModal(`
      <div class="card-header" style="margin-bottom:8px;">
        <div>
          <h3 class="card-title">☁️ ${escapeHtml(title)}</h3>
          <div style="font-size:0.74rem; color:var(--text-muted);">${escapeHtml(kindHint)}</div>
        </div>
        <button id="dp-x" class="btn btn-secondary btn-xs" type="button">✕</button>
      </div>
      <div id="dp-body"></div>
    `, {
      wide: true,
      onMount(sheet, close) {
        sheet.querySelector('#dp-x')?.addEventListener('click', close);
        const body = sheet.querySelector('#dp-body');

        const renderBody = () => {
          if (!cloud.isDriveConnected()) {
            body.innerHTML = `
              <div style="padding:14px 4px; text-align:center;">
                <p style="font-size:0.86rem; color:var(--text-secondary); margin:0 0 12px;">
                  Connect Google Drive to browse your folders and load Tests JSON, Diagrams (.zip/WebP), Coordinates, or PYQ PDFs.
                </p>
                <button id="dp-connect" class="btn btn-primary btn-sm" type="button">☁️ Connect Google Drive</button>
              </div>
            `;
            body.querySelector('#dp-connect')?.addEventListener('click', async (e) => {
              const b = e.currentTarget;
              b.disabled = true; b.textContent = 'Connecting...';
              try {
                await cloud.signInGoogleWithDrive();
                await fetchList();
              } catch (err) {
                toast(err?.message || 'Google Drive connection failed', 'warn', 4500);
                renderBody();
              }
            });
            return;
          }

          const crumb = folderStack.length ? folderStack.map((f) => f.name).join(' / ') : 'My Drive (Recent)';
          body.innerHTML = `
            <div style="display:flex; gap:6px; margin-bottom:8px; flex-wrap:wrap; align-items:center;">
              <input id="dp-search" class="input" type="search" value="${escapeHtml(searchQ)}" placeholder="Search Drive by filename..." style="flex:1; min-width:150px; padding:7px 10px;" />
              <button id="dp-go-search" class="btn btn-primary btn-xs" type="button">Search</button>
              ${folderStack.length ? '<button id="dp-back" class="btn btn-secondary btn-xs" type="button">← Back</button>' : ''}
              <button id="dp-root" class="btn btn-soft btn-xs" type="button">↻ Refresh</button>
            </div>

            <div style="font-size:0.75rem; color:var(--text-muted); margin-bottom:8px; display:flex; justify-content:space-between; align-items:center; gap:8px;">
              <span>📍 ${escapeHtml(searchQ ? `Search: "${searchQ}"` : crumb)}</span>
              ${multiple && selectedMap.size ? `<span class="badge">${selectedMap.size} selected</span>` : ''}
            </div>

            <div id="dp-list" style="display:flex; flex-direction:column; gap:6px; max-height:46dvh; overflow-y:auto; margin-bottom:10px;">
              ${loading ? '<div class="empty-state" style="padding:20px;">Loading files from Google Drive...</div>' : !items.length ? '<div class="empty-state" style="padding:20px;">No app-accessible Drive files here yet (Production drive.file scope shows files saved by Jedidiah in ExamForge_Vault). To pick older files uploaded outside Jedidiah on Android, tap Load Test Bundle / Local and pick Google Drive from Android's file picker.</div>' : items.map((f) => {
                const isFolder = f.mimeType === 'application/vnd.google-apps.folder';
                const isSel = selectedMap.has(f.id);
                return `
                  <div class="assign-test-row dp-row" data-fid="${escapeHtml(f.id)}" data-folder="${isFolder ? '1' : '0'}" style="justify-content:space-between; padding:8px 10px;">
                    <div style="display:flex; align-items:center; gap:9px; min-width:0; flex:1;">
                      ${!isFolder && multiple ? `<input type="checkbox" class="dp-cb" data-fid="${escapeHtml(f.id)}" ${isSel ? 'checked' : ''} />` : ''}
                      <span style="font-size:1.1rem; flex-shrink:0;">${iconFor(f)}</span>
                      <div style="min-width:0; flex:1;">
                        <div style="font-weight:700; font-size:0.84rem; color:var(--text-primary); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(f.name)}</div>
                        <div style="font-size:0.71rem; color:var(--text-muted);">${isFolder ? 'Folder · Tap to open' : `${f.size ? formatBytes(Number(f.size)) : 'File'} · ${f.modifiedTime ? new Date(f.modifiedTime).toLocaleDateString() : ''}`}</div>
                      </div>
                    </div>
                    ${isFolder
                      ? '<span style="font-size:0.9rem; color:var(--text-muted);">›</span>'
                      : (!multiple ? `<button class="btn btn-primary btn-xs dp-pick" data-fid="${escapeHtml(f.id)}" type="button">Load</button>` : '')}
                  </div>
                `;
              }).join('')}
            </div>

            <details style="margin-bottom:10px;">
              <summary style="font-size:0.76rem; font-weight:700; color:var(--text-secondary); cursor:pointer;">Or load directly from a Google Drive Share Link</summary>
              <div style="display:flex; gap:6px; margin-top:6px;">
                <input id="dp-direct-link" class="input" type="url" placeholder="Paste https://drive.google.com/file/d/..." style="flex:1; font-size:0.78rem; padding:7px 9px;" />
                <button id="dp-direct-go" class="btn btn-soft btn-xs" type="button">Fetch</button>
              </div>
            </details>

            ${multiple ? `
              <div style="display:flex; justify-content:flex-end; gap:8px;">
                <button id="dp-cancel" class="btn btn-secondary btn-sm" type="button">Cancel</button>
                <button id="dp-confirm-multi" class="btn btn-primary btn-sm" type="button" ${selectedMap.size ? '' : 'disabled'}>Load ${selectedMap.size || ''} Selected</button>
              </div>
            ` : ''}
          `;

          const searchIn = body.querySelector('#dp-search');
          body.querySelector('#dp-go-search')?.addEventListener('click', () => { searchQ = searchIn?.value.trim() || ''; fetchList(); });
          searchIn?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); searchQ = searchIn.value.trim(); fetchList(); } });
          body.querySelector('#dp-back')?.addEventListener('click', () => {
            folderStack.pop();
            curFolderId = folderStack.length ? folderStack[folderStack.length - 1].id : '';
            searchQ = '';
            fetchList();
          });
          body.querySelector('#dp-root')?.addEventListener('click', () => fetchList());
          body.querySelector('#dp-cancel')?.addEventListener('click', close);

          body.querySelectorAll('.dp-row').forEach((row) => {
            const fid = row.dataset.fid;
            const fileObj = items.find((x) => x.id === fid);
            if (!fileObj) return;
            if (row.dataset.folder === '1') {
              row.addEventListener('click', () => {
                folderStack.push({ id: fileObj.id, name: fileObj.name });
                curFolderId = fileObj.id;
                searchQ = '';
                fetchList();
              });
            } else if (multiple) {
              const cb = row.querySelector('.dp-cb');
              row.addEventListener('click', (e) => {
                if (e.target !== cb && cb) cb.checked = !cb.checked;
                if (cb?.checked) selectedMap.set(fid, fileObj);
                else selectedMap.delete(fid);
                renderBody();
              });
            }
          });

          body.querySelectorAll('.dp-pick').forEach((btn) => {
            btn.addEventListener('click', async (e) => {
              e.stopPropagation();
              const fileObj = items.find((x) => x.id === btn.dataset.fid);
              if (!fileObj) return;
              close();
              if (onPick) await onPick([fileObj]);
            });
          });

          body.querySelector('#dp-confirm-multi')?.addEventListener('click', async () => {
            const chosen = Array.from(selectedMap.values());
            if (!chosen.length) return;
            close();
            if (onPick) await onPick(chosen);
          });

          body.querySelector('#dp-direct-go')?.addEventListener('click', async () => {
            const raw = body.querySelector('#dp-direct-link')?.value.trim() || '';
            const id = cloud.extractDriveFileId(raw);
            if (!id) return toast('Paste a valid Google Drive file link or ID', 'warn');
            const defaultExt = filterKind === 'json' ? 'drive_file.json' : filterKind === 'pdf' ? 'drive_file.pdf' : 'drive_diagrams.zip';
            close();
            if (onPick) await onPick([{ id, name: defaultExt, webViewLink: raw.startsWith('http') ? raw : `https://drive.google.com/file/d/${id}/view` }]);
          });
        };

        const fetchList = async () => {
          loading = true;
          renderBody();
          try {
            items = await cloud.listDriveFiles({ query: searchQ, folderId: curFolderId, filterKind });
          } catch (err) {
            toast(err?.message || 'Drive fetch failed', 'warn', 4000);
            items = [];
          }
          loading = false;
          renderBody();
        };

        if (cloud.isDriveConnected()) fetchList();
        else renderBody();
      }
    });
  }
};
