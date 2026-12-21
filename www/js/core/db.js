const DB_NAME = 'JedidiahDB';
const DB_VERSION = 2;

export const STORES = {
  TIMETABLE_PROFILES: 'timetableProfiles',
  TASKS: 'tasks',
  FOCUS_SESSIONS: 'focusSessions',
  CHECKINS: 'checkins',
  TESTS: 'tests',
  ATTEMPTS: 'attempts',
  BOOKMARKS: 'bookmarks',
  DIAGRAMS: 'diagrams',
  ACTIVITY: 'activity',
  DIARY: 'diary',
  PRAYERS: 'prayers',
  WORD: 'word',
  GOALS: 'goals',
  MEMORIES: 'memories',
  VAULT: 'vault',
  MEDIA: 'media',
  EMBEDDINGS: 'embeddings',
  CHAT_SESSIONS: 'chatSessions',
  CUSTOM_KB: 'customKb',
  SETTINGS: 'settings'
};

const STARTER_WORD_ITEMS = [
  {
    id: 'seed_v_1', type: 'verse', mood: 'calm', lang: 'en-IN',
    reference: 'Psalm 23:1–3', title: 'Guided Beside Still Waters',
    body: 'When you walk with a steady Shepherd, you lack nothing essential. Pause for a breath, quiet restless thoughts, and let your soul be restored before your next study block.'
  },
  {
    id: 'seed_v_2', type: 'verse', mood: 'anxious', lang: 'en-IN',
    reference: 'Philippians 4:6–7', title: 'Peace Beyond Worry',
    body: 'Trade anxious loops for quiet prayer and gratitude. Bring each burden honestly into the light, and allow a calm peace to guard both your heart and your mind.'
  },
  {
    id: 'seed_v_3', type: 'verse', mood: 'focused', lang: 'en-IN',
    reference: 'Joshua 1:9', title: 'Strong and Courageous',
    body: 'Be strong and courageous. Do not be afraid or discouraged by the size of the syllabus—walk into every timed mock with calm confidence.'
  },
  {
    id: 'seed_v_4', type: 'verse', mood: 'tired', lang: 'en-IN',
    reference: 'Isaiah 40:31', title: 'Renewed Strength',
    body: 'Those who hope in the Lord will renew their strength. Weak areas are not setbacks—they are the exact places where your strength grows.'
  },
  {
    id: 'seed_v_5', type: 'verse', mood: 'grateful', lang: 'en-IN',
    reference: 'Colossians 3:23', title: 'Work With All Your Heart',
    body: 'Whatever you do, work at it with all your heart. Prepare with dedication, stay humble, and keep moving forward.'
  },
  {
    id: 'seed_v_6', type: 'verse', mood: 'calm', lang: 'te-IN',
    reference: 'కీర్తన 23 (ఆలోచన)', title: 'ప్రశాంతమైన నడిపింపు',
    body: 'భయం లేకుండా ప్రశాంతంగా అడుగు వేయండి. కష్టమైన దారులలో కూడా మనకు సరైన దిశ మరియు మనశ్శాంతి లభిస్తాయి.'
  },
  {
    id: 'seed_s_1', type: 'story', mood: 'focused', lang: 'en-IN',
    reference: 'Parable · Patience', title: 'The Quiet Years of the Bamboo',
    body: 'A young farmer watered a bamboo seed every morning for four seasons while nothing broke the surface. Unseen roots were spreading wide underground. In the fifth spring, it rose taller than every tree around it. Daily discipline builds invisible roots first.'
  },
  {
    id: 'seed_s_2', type: 'story', mood: 'anxious', lang: 'en-IN',
    reference: 'Parable · Clarity', title: 'The Lantern in the Fog',
    body: 'A guide handed a traveler an oil lantern that lit only ten paces ahead in thick mountain mist. "Walk those ten paces," the guide smiled. "When you arrive, it will light the next ten." Focus on the single block right in front of you.'
  }
];

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const idb = event.target.result;
      const create = (name, keyPath = 'id', indexes = []) => {
        if (!idb.objectStoreNames.contains(name)) {
          const store = idb.createObjectStore(name, { keyPath });
          indexes.forEach(([idxName, path, options]) => {
            store.createIndex(idxName, path, options || { unique: false });
          });
        }
      };

      create(STORES.TIMETABLE_PROFILES, 'id', [['name', 'name']]);
      create(STORES.TASKS, 'id', [['date', 'date'], ['completed', 'completed']]);
      create(STORES.FOCUS_SESSIONS, 'id', [['date', 'date'], ['slotId', 'slotId']]);
      create(STORES.CHECKINS, 'id', [['date', 'date']]);
      create(STORES.TESTS, 'id', [['exam', 'exam'], ['category', 'category']]);
      create(STORES.ATTEMPTS, 'id', [['testId', 'testId'], ['submittedAt', 'submittedAt']]);
      create(STORES.BOOKMARKS, 'id', [['testId', 'testId']]);
      create(STORES.DIAGRAMS, 'id', [['testId', 'testId']]);
      create(STORES.ACTIVITY, 'id', [['ts', 'ts']]);
      create(STORES.DIARY, 'id', [['date', 'date']]);
      create(STORES.PRAYERS, 'id', [['status', 'status']]);
      create(STORES.WORD, 'id', [['type', 'type'], ['mood', 'mood']]);
      create(STORES.GOALS, 'id', [['status', 'status']]);
      create(STORES.MEMORIES, 'id', [['category', 'category']]);
      create(STORES.VAULT, 'id', [['tag', 'tag']]);
      create(STORES.MEDIA, 'id', [['type', 'type']]);
      create(STORES.EMBEDDINGS, 'id', [['sourceType', 'sourceType']]);
      create(STORES.CHAT_SESSIONS, 'id', [['updatedAt', 'updatedAt']]);
      create(STORES.CUSTOM_KB, 'id');
      create(STORES.SETTINGS, 'key');
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  return dbPromise;
}

async function runTx(storeName, mode, callback) {
  const idb = await openDB();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const request = callback(store);
    let result;

    if (request) {
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => reject(request.error);
    }

    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

async function compressToWebP(blobOrFile, maxWidth = 1400, quality = 0.88) {
  if (!blobOrFile || blobOrFile.type === 'image/svg+xml') return blobOrFile;
  try {
    const bmp = await createImageBitmap(blobOrFile);
    let w = bmp.width;
    let h = bmp.height;
    if (w > maxWidth) {
      h = Math.round(h * (maxWidth / w));
      w = maxWidth;
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    return await new Promise((res) =>
      canvas.toBlob((b) => res(b || blobOrFile), 'image/webp', quality)
    );
  } catch {
    return blobOrFile;
  }
}

export const db = {
  uid(prefix = 'id') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  },

  async getAll(storeName) {
    return (await runTx(storeName, 'readonly', (s) => s.getAll())) || [];
  },

  async getActive(storeName) {
    const rows = await this.getAll(storeName);
    return rows.filter((r) => !r.deleted);
  },

  async get(storeName, key) {
    return runTx(storeName, 'readonly', (s) => s.get(key));
  },

  async put(storeName, value, { preserveUpdatedAt = false } = {}) {
    if (storeName === STORES.SETTINGS) {
      const rec = { ...value, updatedAt: preserveUpdatedAt ? (value.updatedAt || Date.now()) : Date.now() };
      await runTx(storeName, 'readwrite', (s) => s.put(rec));
      return rec;
    }
    const record = {
      ...value,
      id: value.id || this.uid(storeName),
      updatedAt: preserveUpdatedAt ? (value.updatedAt || Date.now()) : Date.now()
    };
    await runTx(storeName, 'readwrite', (s) => s.put(record));
    return record;
  },

  async softDelete(storeName, id) {
    const existing = await this.get(storeName, id);
    if (!existing) return null;
    return this.put(storeName, { ...existing, deleted: true });
  },

  async remove(storeName, key) {
    return runTx(storeName, 'readwrite', (s) => s.delete(key));
  },

  async getByIndex(storeName, indexName, query) {
    return (await runTx(storeName, 'readonly', (s) => s.index(indexName).getAll(query))) || [];
  },

  async clear(storeName) {
    return runTx(storeName, 'readwrite', (s) => s.clear());
  },

  async getSetting(key, fallback = null) {
    const row = await this.get(STORES.SETTINGS, key);
    return row !== undefined && row !== null ? row.value : fallback;
  },

  async setSetting(key, value) {
    return this.put(STORES.SETTINGS, { key, value });
  },

  async logActivity(icon, text, color = 'blue') {
    await this.put(STORES.ACTIVITY, {
      id: this.uid('act'),
      icon,
      text,
      color,
      ts: Date.now()
    });
    const all = (await this.getAll(STORES.ACTIVITY)).sort((a, b) => (b.ts || 0) - (a.ts || 0));
    if (all.length > 60) {
      for (const old of all.slice(60)) {
        await this.remove(STORES.ACTIVITY, old.id);
      }
    }
  },

  /* ---------- ACTIVE TIMETABLE PROFILE HELPERS ---------- */
  async getActiveProfile() {
    const profiles = await this.getActive(STORES.TIMETABLE_PROFILES);
    if (!profiles.length) return null;
    const activeId = await this.getSetting('active_profile_id', null);
    return profiles.find((p) => p.id === activeId) || profiles[0];
  },

  async setActiveProfileId(profileId) {
    await this.setSetting('active_profile_id', profileId);
  },

  /* ---------- WEBP DIAGRAM CACHE HELPERS ---------- */
  async putDiagram(testId, key, blobOrFile) {
    const webpBlob = await compressToWebP(blobOrFile);
    return this.put(STORES.DIAGRAMS, {
      id: `${testId}::${key}`,
      testId,
      key,
      blob: webpBlob,
      size: webpBlob?.size || 0
    });
  },

  async getDiagramUrl(testId, key) {
    const rec = await this.get(STORES.DIAGRAMS, `${testId}::${key}`);
    return rec?.blob ? URL.createObjectURL(rec.blob) : null;
  },

  async getTestDiagrams(testId) {
    return this.getByIndex(STORES.DIAGRAMS, 'testId', testId);
  },

  async deleteDiagram(testId, key) {
    return this.remove(STORES.DIAGRAMS, `${testId}::${key}`);
  },

  async deleteTestDiagrams(testId) {
    const items = await this.getTestDiagrams(testId);
    for (const it of items) {
      await this.remove(STORES.DIAGRAMS, it.id);
    }
  },

  async getDiagramStats() {
    const list = await this.getAll(STORES.DIAGRAMS);
    const totalBytes = list.reduce((s, r) => s + (r.size || 0), 0);
    return { count: list.length, totalBytes };
  },

  /* ---------- BACKUP EXPORT & IMPORT ---------- */
  async exportJSON() {
    const payload = { app: 'Jedidiah', version: 1, exportedAt: new Date().toISOString(), stores: {} };
    const skipStores = new Set([STORES.EMBEDDINGS, STORES.DIAGRAMS]);

    for (const storeName of Object.values(STORES)) {
      if (skipStores.has(storeName)) continue;
      const rows = await this.getAll(storeName);
      if (storeName === STORES.MEDIA || storeName === STORES.VAULT) {
        payload.stores[storeName] = rows.map(({ blob, fileBlob, ...meta }) => meta);
      } else {
        payload.stores[storeName] = rows;
      }
    }
    return payload;
  },

  async importJSON(payload, { replace = false } = {}) {
    if (!payload) throw new Error('Invalid backup JSON');
    const validStores = new Set(Object.values(STORES));

    // Support both Jedidiah unified backup and legacy Zoraph backups
    if (payload.stores && typeof payload.stores === 'object') {
      for (const [storeName, rows] of Object.entries(payload.stores)) {
        if (!validStores.has(storeName) || !Array.isArray(rows)) continue;
        if (replace) await this.clear(storeName);
        for (const row of rows) {
          await this.put(storeName, row, { preserveUpdatedAt: true });
        }
      }
      return;
    }

    // Legacy Zoraph JSON backup compatibility
    if (Array.isArray(payload.tests)) {
      for (const t of payload.tests) await this.put(STORES.TESTS, t, { preserveUpdatedAt: true });
    }
    if (Array.isArray(payload.attempts)) {
      for (const a of payload.attempts) await this.put(STORES.ATTEMPTS, a, { preserveUpdatedAt: true });
    }
    if (payload.bookmarks && typeof payload.bookmarks === 'object') {
      for (const [k, v] of Object.entries(payload.bookmarks)) {
        await this.put(STORES.BOOKMARKS, { id: k, ...v }, { preserveUpdatedAt: true });
      }
    }
  },

  async seedDefaults() {
    const initialized = await this.getSetting('jedidiah_initialized_v1', false);
    if (initialized) return;

    await this.setSetting('user_name', 'Srujan');
    await this.setSetting('voice_lang', 'en-IN');
    await this.setSetting('voice_autospeak', true);
    await this.setSetting('alarm_difficulty', 'medium');
    await this.setSetting('theme', 'light');
    await this.setSetting('show_word_tab', true);
    await this.setSetting('cloud_sync_enabled', false);
    await this.setSetting('default_duration_min', 180);
    await this.setSetting('daily_goal_tests', 2);

    const starterProfile = await this.put(STORES.TIMETABLE_PROFILES, {
      id: 'profile_default_weekday',
      name: 'Regular GATE Study Day',
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      alarms: [
        { id: 'alm_morning_5am', time: '05:00', label: 'Morning Wake-Up', challenge: 'math', difficulty: 'medium', enabled: false }
      ],
      slots: [
        { id: 'slot_workout', startTime: '05:45', endTime: '06:30', title: 'Morning Home Workout', category: 'Exercise', reminder: false },
        { id: 'slot_core_1', startTime: '07:00', endTime: '09:30', title: 'Core Electrical Study Block 1', category: 'Study', reminder: false },
        { id: 'slot_mock', startTime: '10:00', endTime: '12:30', title: 'PYQ Practice & Mock Test', category: 'Practice', reminder: false, linkedAction: 'library' },
        { id: 'slot_rev', startTime: '15:00', endTime: '17:00', title: 'Formula Revision & Weak Areas', category: 'Revision', reminder: false, linkedAction: 'revision' },
        { id: 'slot_diary', startTime: '21:30', endTime: '22:00', title: 'Night Diary & Prayer', category: 'Diary', reminder: false }
      ]
    });
    await this.setActiveProfileId(starterProfile.id);

    for (const item of STARTER_WORD_ITEMS) {
      await this.put(STORES.WORD, item);
    }

    await this.setSetting('jedidiah_initialized_v1', true);
  }
};
