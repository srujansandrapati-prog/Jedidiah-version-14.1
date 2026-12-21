import { escapeHtml, toast, openModal } from '../core/ui.js';
import { normalizeText, tokenize } from './entity-parser.js';
import { executeIntent, executeUndo } from './action-executor.js';
import { OfflineCompanion, Verses } from './offline-engine.js';

function quickHash(str = '') {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function dotProduct(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

function lexicalScore(query, docText, docTitle) {
  const qLower = normalizeText(query).toLowerCase();
  if (!qLower) return 0;
  const tLower = (docTitle || '').toLowerCase();
  const dLower = (docText || '').toLowerCase();
  let score = 0;
  if (tLower.includes(qLower)) score += 0.55;
  if (dLower.includes(qLower)) score += 0.35;
  const qTokens = tokenize(qLower).filter((w) => w.length > 1);
  if (!qTokens.length) return Math.min(1, score);
  const dTokens = new Set(tokenize(`${docTitle} ${docText}`));
  let matched = 0;
  for (const qt of qTokens) {
    if (dTokens.has(qt)) matched += 1;
    else {
      for (const dt of dTokens) {
        if (dt.length >= 3 && (dt.startsWith(qt) || qt.startsWith(dt))) { matched += 0.65; break; }
      }
    }
  }
  score += (matched / qTokens.length) * 0.6;
  return Math.min(0.98, score);
}

let engineCache = null;

async function loadCompanionEngine(db, STORES) {
  if (engineCache) return engineCache;
  const fetchJson = async (path, fallback) => {
    try { const res = await fetch(path); return res.ok ? await res.json() : fallback; }
    catch { return fallback; }
  };

  const [commands, crisisSpec, everydayBase, stories, verses, care, customRows] = await Promise.all([
    fetchJson('./data/commands_kb.json', []),
    fetchJson('./data/guardrails_kb.json', { false_positive_traps: [], explicit_crisis_gates: { global_excluded_ambiguous_tokens: [], tiers: [] } }),
    fetchJson('./data/everyday_life_kb.json', []),
    fetchJson('./data/stories_kb.json', {}),
    fetchJson('./data/verses_lookup.json', {}),
    fetchJson('./data/christian_care_kb.json', []),
    db.getAll(STORES.CUSTOM_KB).catch(() => [])
  ]);

  const situations = [...everydayBase];
  const mergedVerses = { ...verses };
  for (const row of (customRows || [])) {
    if (row.kind === 'everyday' && Array.isArray(row.items)) situations.push(...row.items);
    if (row.kind === 'verses' && row.map) Object.assign(mergedVerses, row.map);
  }

  const companion = new OfflineCompanion({
    crisisSpec,
    commands,
    versesMap: mergedVerses,
    situations,
    stories
  });

  engineCache = { companion, care, verses: new Verses(mergedVerses) };
  return engineCache;
}

export function invalidateKBCache() {
  engineCache = null;
}

function matchTier2Care(rawText, careList = []) {
  const lower = normalizeText(rawText).toLowerCase();
  if (!lower || lower.split(' ').length < 2) return null;
  let best = null, bestScore = 0;
  for (const item of careList) {
    // Emergency situations are exclusively handled by the 3-layer CrisisGate
    if (item.safety_tier === 'emergency_safety_first') continue;
    const s = lexicalScore(lower, item.keywords, item.name);
    if (s > bestScore) { bestScore = s; best = item; }
  }
  return bestScore >= 0.56 ? best : null;
}

class SemanticBrain {
  constructor(ctx) {
    this.ctx = ctx; this.worker = null; this.reqId = 0; this.pending = new Map();
    this.status = { state: 'standby', progress: 0, message: 'Instant offline search active · Load MiniLM-L6-v2 for deep meaning search' };
    this.listeners = new Set();
  }
  subscribe(fn) { this.listeners.add(fn); fn(this.status); return () => this.listeners.delete(fn); }
  _setStatus(patch) { this.status = { ...this.status, ...patch }; this.listeners.forEach((fn) => fn(this.status)); }
  _ensureWorker() {
    if (this.worker) return this.worker;
    this.worker = new Worker(new URL('./semantic-worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e) => {
      const msg = e.data || {};
      if (msg.type === 'status') { this._setStatus({ state: msg.state, progress: msg.progress || 0, message: msg.message || '' }); return; }
      const ent = this.pending.get(msg.id);
      if (!ent) return;
      this.pending.delete(msg.id);
      if (msg.type === 'error') ent.reject(new Error(msg.message || 'Worker error'));
      else ent.resolve(msg);
    };
    this.worker.onerror = (err) => {
      this._setStatus({ state: 'error', progress: 0, message: 'Neural worker unavailable — instant offline search active' });
      this.pending.forEach((p) => p.reject(new Error(err.message || 'Worker crashed')));
      this.pending.clear();
    };
    return this.worker;
  }
  _callWorker(type, payload = {}) {
    const w = this._ensureWorker();
    const id = ++this.reqId;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); w.postMessage({ id, type, payload }); });
  }
  async collectDocuments() {
    const { db, STORES } = this.ctx;
    const [diary, word, memories, vault, goals, prayers, tests, bookmarks] = await Promise.all([
      db.getActive(STORES.DIARY), db.getActive(STORES.WORD), db.getActive(STORES.MEMORIES), db.getActive(STORES.VAULT),
      db.getActive(STORES.GOALS), db.getActive(STORES.PRAYERS), db.getActive(STORES.TESTS), db.getActive(STORES.BOOKMARKS)
    ]);
    const docs = [];
    diary.forEach((d) => docs.push({ key: `diary:${d.id}`, sourceType: 'diary', sourceLabel: 'Diary', tab: 'journal', subTab: 'book', docId: d.id, title: d.title || `Diary (${d.date || ''})`, snippet: d.content || '', meta: `${d.date || ''}`, text: `${d.title || ''}. ${d.content || ''}` }));
    word.forEach((w) => docs.push({ key: `word:${w.id}`, sourceType: 'word', sourceLabel: w.type === 'story' ? 'Story' : 'Verse', tab: 'journal', subTab: 'word', docId: w.id, title: w.title || w.reference || 'Word', snippet: w.body || '', meta: w.reference || '', text: `${w.title || ''}. ${w.reference || ''}. ${w.body || ''}` }));
    prayers.forEach((p) => docs.push({ key: `prayers:${p.id}`, sourceType: 'prayers', sourceLabel: 'Prayer', tab: 'journal', subTab: 'prayers', docId: p.id, title: p.title || 'Prayer', snippet: p.notes || '', meta: p.category || '', text: `${p.title || ''}. ${p.notes || ''}` }));
    memories.forEach((m) => docs.push({ key: `memories:${m.id}`, sourceType: 'memories', sourceLabel: 'Memory', tab: 'hub', subTab: 'memories', docId: m.id, title: m.key || 'Memory', snippet: m.fact || '', meta: m.category || '', text: `${m.key || ''}. ${m.fact || ''}` }));
    vault.forEach((v) => docs.push({ key: `vault:${v.id}`, sourceType: 'vault', sourceLabel: 'Vault', tab: 'hub', subTab: 'vault', docId: v.id, title: v.title || v.fileName || 'Vault', snippet: v.content || '', meta: v.tag || '', text: `${v.title || ''}. ${v.tag || ''}. ${v.content || ''}` }));
    goals.forEach((g) => docs.push({ key: `goals:${g.id}`, sourceType: 'goals', sourceLabel: 'Goal', tab: 'progress', subTab: 'goals', docId: g.id, title: g.title || 'Goal', snippet: g.notes || '', meta: `${g.progress || 0}%`, text: `${g.title || ''}. ${g.notes || ''}` }));
    tests.forEach((t) => docs.push({ key: `tests:${t.id}`, sourceType: 'tests', sourceLabel: 'Mock Test', tab: 'exams', subTab: 'library', docId: t.id, title: t.title || 'Mock Test', snippet: `${t.exam || ''} · ${t.subject || ''}`, meta: `${(t.questions || []).length} Qs`, text: `${t.title || ''}. ${t.exam || ''}. ${t.subject || ''}` }));
    bookmarks.forEach((b) => docs.push({ key: `bookmarks:${b.id}`, sourceType: 'bookmarks', sourceLabel: 'Bookmark', tab: 'exams', subTab: 'revision', docId: b.id, title: `Q${b.qId} — ${b.testTitle || ''}`, snippet: b.section || '', meta: b.section || '', text: `${b.testTitle || ''}. ${b.section || ''}. Q${b.qId}` }));
    return docs;
  }
  async initNeuralModelAndIndex() {
    try { await this._callWorker('init'); await this.syncEmbeddings(); await this.ctx.db.setSetting('neural_model_loaded', true); toast('MiniLM-L6-v2 ready!', 'success'); }
    catch (err) { this._setStatus({ state: 'error', progress: 0, message: `Neural model unavailable (${err.message}).` }); }
  }
  async syncEmbeddings() {
    const docs = await this.collectDocuments();
    const existing = await this.ctx.db.getAll(this.ctx.STORES.EMBEDDINGS);
    const exMap = new Map(existing.map((e) => [e.id, e]));
    const activeKeys = new Set(docs.map((d) => d.key));
    for (const r of existing) { if (!activeKeys.has(r.id)) await this.ctx.db.remove(this.ctx.STORES.EMBEDDINGS, r.id); }
    const toEmbed = docs.filter((d) => !exMap.has(d.key) || exMap.get(d.key).hash !== quickHash(d.text)).map((d) => ({ key: d.key, sourceType: d.sourceType, docId: d.docId, hash: quickHash(d.text), text: d.text }));
    if (toEmbed.length) {
      const res = await this._callWorker('embedBatch', { items: toEmbed });
      for (const it of (res.vectors || [])) await this.ctx.db.put(this.ctx.STORES.EMBEDDINGS, { id: it.key, sourceType: it.sourceType, docId: it.docId, hash: it.hash, vector: it.vector });
    }
    this._setStatus({ state: 'ready', progress: 100, message: `MiniLM-L6-v2 ready · ${docs.length} items indexed offline` });
  }
  async search(query, { filterType = 'all', limit = 15 } = {}) {
    const cleanQ = String(query || '').trim();
    if (!cleanQ) return [];
    let docs = await this.collectDocuments();
    if (filterType !== 'all') docs = docs.filter((d) => d.sourceType === filterType);
    let qVec = null, embMap = null;
    if (this.status.state === 'ready') {
      try {
        await this.syncEmbeddings();
        qVec = (await this._callWorker('embedQuery', { text: cleanQ })).vector;
        embMap = new Map((await this.ctx.db.getAll(this.ctx.STORES.EMBEDDINGS)).map((r) => [r.id, r.vector]));
      } catch { qVec = null; }
    }
    const scored = docs.map((doc) => {
      const lex = lexicalScore(cleanQ, doc.text, doc.title);
      const score = (qVec && embMap?.has(doc.key)) ? Math.min(0.99, Math.max(0, dotProduct(qVec, embMap.get(doc.key))) * 0.78 + lex * 0.25) : lex;
      return { ...doc, score };
    });
    return scored.filter((r) => r.score >= (qVec ? 0.34 : 0.22)).sort((a, b) => b.score - a.score).slice(0, limit);
  }
}

function openSemanticSearchModal(brain, ctx) {
  let currentFilter = 'all', unsubStatus = null;
  openModal(`
    <div class="card-header">
      <div><h3 class="card-title">Global Semantic Search</h3><div style="font-size:0.74rem; color:var(--text-muted);">Search Exams, Vault, Diary, Word, Goals &amp; Memories</div></div>
      <button id="ss-close" class="btn btn-secondary btn-xs" type="button">✕</button>
    </div>
    <div class="ai-status-bar">
      <div class="ai-status-top"><span id="ss-status-text" style="font-size:0.76rem; font-weight:600; color:var(--text-secondary);"></span><button id="ss-load-neural" class="btn btn-navy btn-xs" type="button">Load MiniLM-L6-v2 (~23MB)</button></div>
      <div id="ss-prog-wrap" class="ai-progress-track hidden"><div id="ss-prog-fill" class="ai-progress-fill"></div></div>
    </div>
    <form id="ss-form" style="display:flex; gap:8px; margin-bottom:10px;"><input id="ss-input" class="input" type="search" placeholder="Search mock tests, formulas, diary, verses..." autocomplete="off" /><button class="btn btn-primary btn-sm" type="submit">Go</button></form>
    <div class="chip-row" id="ss-filters">${[['all', 'All'], ['tests', 'Exams'], ['vault', 'Vault'], ['diary', 'Diary'], ['word', 'Word'], ['memories', 'Memories'], ['goals', 'Goals'], ['prayers', 'Prayers']].map(([v, l]) => `<button class="chip ${v === 'all' ? 'active' : ''}" data-sf="${v}" type="button">${l}</button>`).join('')}</div>
    <div id="ss-results" class="search-result-list"><div class="empty-state">Type a topic, exam, formula, or memory above.</div></div>
  `, {
    wide: true,
    onClose: () => { if (unsubStatus) unsubStatus(); },
    onMount(sheet, close) {
      const statusText = sheet.querySelector('#ss-status-text'), loadBtn = sheet.querySelector('#ss-load-neural'), progWrap = sheet.querySelector('#ss-prog-wrap'), progFill = sheet.querySelector('#ss-prog-fill'), inputEl = sheet.querySelector('#ss-input'), resultsEl = sheet.querySelector('#ss-results');
      unsubStatus = brain.subscribe((st) => {
        statusText.textContent = st.message;
        const busy = st.state === 'loading' || st.state === 'indexing';
        progWrap.classList.toggle('hidden', !busy); progFill.style.width = `${st.progress || 0}%`;
        loadBtn.textContent = st.state === 'ready' ? '↻ Re-Index' : busy ? `${st.progress || 0}%...` : 'Load MiniLM-L6-v2 (~23MB)';
        loadBtn.disabled = busy;
      });
      const runSearch = async () => {
        const q = inputEl.value.trim();
        if (!q) { resultsEl.innerHTML = '<div class="empty-state">Type a topic, exam, formula, or memory above.</div>'; return; }
        const hits = await brain.search(q, { filterType: currentFilter });
        if (!hits.length) { resultsEl.innerHTML = `<div class="empty-state">No matches found for "${escapeHtml(q)}".</div>`; return; }
        resultsEl.innerHTML = hits.map((hit, idx) => `<div class="search-result-card" data-hit-idx="${idx}"><div style="display:flex; justify-content:space-between; gap:8px;"><strong>${escapeHtml(hit.title)}</strong><span class="badge">${escapeHtml(hit.sourceLabel)} · ${Math.round(hit.score * 100)}%</span></div>${hit.snippet ? `<div style="font-size:0.82rem; color:var(--text-secondary);">${escapeHtml(hit.snippet.slice(0, 170))}</div>` : ''}<div style="display:flex; gap:6px; margin-top:4px;"><button class="btn btn-primary btn-xs" data-act="open" type="button">Open</button><button class="btn btn-secondary btn-xs" data-act="speak" type="button">🔊 Read</button></div></div>`).join('');
        resultsEl.querySelectorAll('.search-result-card').forEach((card) => {
          const hit = hits[Number(card.dataset.hitIdx)];
          card.querySelector('[data-act="open"]').addEventListener('click', () => { if (hit.subTab) localStorage.setItem(`jedidiah_${hit.tab}_subtab_v1`, hit.subTab); close(); ctx.navigate(hit.tab); });
          card.querySelector('[data-act="speak"]').addEventListener('click', async () => ctx.nativeBridge.speak(`${hit.title}. ${hit.snippet}`, await ctx.db.getSetting('voice_lang', 'en-IN')));
        });
      };
      sheet.querySelector('#ss-close').addEventListener('click', close);
      sheet.querySelector('#ss-form').addEventListener('submit', (e) => { e.preventDefault(); runSearch(); });
      let t = null; inputEl.addEventListener('input', () => { clearTimeout(t); t = setTimeout(runSearch, 200); });
      sheet.querySelectorAll('#ss-filters .chip').forEach((b) => b.addEventListener('click', () => { currentFilter = b.dataset.sf; sheet.querySelectorAll('#ss-filters .chip').forEach((x) => x.classList.toggle('active', x === b)); runSearch(); }));
      loadBtn.addEventListener('click', async () => { await brain.initNeuralModelAndIndex(); if (inputEl.value.trim()) runSearch(); });
      setTimeout(() => inputEl.focus(), 60);
    }
  });
}

let pendingFollowUp = null;

async function processCompanionTurn(rawText, uiLang, brain, ctx) {
  const { companion, care, verses } = await loadCompanionEngine(ctx.db, ctx.STORES);
  const text = normalizeText(rawText).replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim();

  // Stage 0: Always run full 3-layer Crisis Gate FIRST (even if follow-up is pending!)
  const engRes = companion.respond(text);
  const replyInTe = uiLang.startsWith('te') || engRes.lang === 'te' || engRes.lang === 'tenglish';

  if (engRes.type === 'crisis') {
    pendingFollowUp = null;
    return {
      isCrisis: true,
      reply: replyInTe ? engRes.message.te : engRes.message.en
    };
  }

  // Stage 1: Pending multi-turn command follow-up (e.g., user answers "5:15 am")
  if (pendingFollowUp) {
    const pf = pendingFollowUp;
    pendingFollowUp = null;
    if (!/^(cancel|nevermind|stop|వద్దు)$/i.test(text)) {
      const res = await executeIntent(pf.intent, pf.baseText ? `${pf.baseText} ${text}` : text, replyInTe ? 'te-IN' : 'en-IN', ctx);
      if (res) { if (res.pendingFollowUp) pendingFollowUp = res.pendingFollowUp; return res; }
    } else {
      return { reply: replyInTe ? 'సరే, క్యాన్సిల్ చేశాను.' : 'Okay, cancelled that.' };
    }
  }

  // Stage 2: Quick tab navigation ("open exams", "go to diary")
  const navMap = [
    { re: /^(open|go to|show)\s+(exams|mock|tests|library|revision)$/i, tab: 'exams', label: 'Exams' },
    { re: /^(open|go to|show)\s+(progress|analytics|goals)$/i, tab: 'progress', label: 'Progress' },
    { re: /^(open|go to|show)\s+(diary|journal|word|prayer)$/i, tab: 'journal', label: 'Journal' },
    { re: /^(open|go to|show)\s+(hub|vault|media|memories|settings)$/i, tab: 'hub', label: 'Hub' },
    { re: /^(open|go to|show)\s+(today|schedule|alarms|focus)$/i, tab: 'today', label: 'Today' }
  ];
  for (const r of navMap) {
    if (r.re.test(text)) { ctx.navigate(r.tab); return { closeChat: true, reply: `Opened ${r.label}.` }; }
  }

  // Stage 3: High-Accuracy Rule + TF-IDF Command Router (22 Intents)
  if (engRes.type === 'command') {
    const cmdRes = await executeIntent(engRes.intent, text, replyInTe ? 'te-IN' : 'en-IN', ctx);
    if (cmdRes) {
      if (cmdRes.pendingFollowUp) pendingFollowUp = cmdRes.pendingFollowUp;
      return cmdRes;
    }
  }

  // Stage 4: Smalltalk (greetings / thanks)
  if (engRes.type === 'smalltalk') {
    return { reply: replyInTe ? engRes.reply_te : engRes.reply_en };
  }

  // Stage 5: Cross-Script Phonetic Situation Matcher (ED_001..ED_110 + Bilingual Verses + 48 Stories)
  if (engRes.type === 'situation') {
    const useTe = uiLang.startsWith('te') || engRes.primary_lang === 'te';
    return {
      reply: useTe ? (engRes.reply_te || engRes.reply_en) : engRes.reply_en,
      verses: (engRes.verses || []).filter((v) => v && (v.en || v.te)),
      storyTag: engRes.story?.tag || null,
      storyTitle: engRes.story?.title || null
    };
  }

  // Stage 6: Tier 2 Pastoral Care KB (non-emergency, strict threshold)
  const careHit = matchTier2Care(text, care);
  if (careHit) {
    const vRef = (careHit.verses || [])[0];
    const vObj = vRef ? verses.get(vRef) : null;
    return {
      reply: careHit.guidance || `You are not walking through ${careHit.name.toLowerCase()} alone.`,
      verses: vObj ? [{ ref: vRef, en: vObj.en, te: vObj.te }] : []
    };
  }

  // Stage 7: Personal 8-Store Semantic Recall (only strong matches >= 0.48 so OOS queries fall back cleanly)
  const hits = await brain.search(text, { filterType: 'all', limit: 2 });
  if (hits.length && hits[0].score >= 0.48) {
    return {
      reply: `${replyInTe ? 'మీ లోకల్ డేటాలో ఇది దొరికింది' : 'Found in your local brain'} (${hits[0].sourceLabel}):\n\n${hits[0].title}\n${hits[0].snippet.slice(0, 220)}`
    };
  }

  // Stage 8: Graceful Bilingual Fallback
  return {
    reply: replyInTe ? engRes.message.te : engRes.message.en
  };
}

async function getOrCreateSession(db, STORES, sessionId = null) {
  const all = (await db.getAll(STORES.CHAT_SESSIONS)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  if (sessionId) { const f = all.find((s) => s.id === sessionId); if (f) return { session: f, all }; }
  if (all.length) return { session: all[0], all };
  const name = await db.getSetting('user_name', 'Srujan');
  const fresh = await db.put(STORES.CHAT_SESSIONS, {
    id: db.uid('chat'), title: 'New Companion Chat',
    messages: [{ id: db.uid('msg'), role: 'bot', text: `Hello ${name}! 🙏\nI'm Jonathan AI — give me any app command (alarms, timetable, tasks, exams) or share how your day is going in English, తెలుగు, or Tenglish.` }]
  });
  return { session: fresh, all: [fresh] };
}

async function openCompanionChatModal(brain, ctx, forceSessionId = null) {
  let lang = await ctx.db.getSetting('voice_lang', 'en-IN');
  let autoSpeak = await ctx.db.getSetting('voice_autospeak', false);
  let listening = false;
  let { session, all } = await getOrCreateSession(ctx.db, ctx.STORES, forceSessionId);
  const { companion } = await loadCompanionEngine(ctx.db, ctx.STORES);

  const companionAvatarImg = `<img class="ai-avatar-img" src="./assets/icons/ai-assistant-192.png" alt="Jonathan AI" />`;

  openModal(`
    <div class="jonathan-chat-shell">
      <div class="jonathan-chat-header">
        <div style="display:flex; align-items:center; gap:10px; min-width:0;">
          <div class="jonathan-avatar">${companionAvatarImg}</div>
          <div style="min-width:0;">
            <h3 class="card-title" style="font-size:1.05rem;">Jonathan AI</h3>
            <div style="font-size:0.74rem; color:var(--text-secondary);">Your faithful offline companion</div>
          </div>
        </div>
        <div style="display:flex; gap:5px; align-items:center;">
          <button id="vc-new" class="btn btn-soft btn-xs" type="button">+ New</button>
          <button id="vc-mute" class="btn btn-secondary btn-xs" type="button" title="Toggle Auto-Speak">${autoSpeak ? '🔊' : '🔇'}</button>
          <button id="vc-lang" class="btn btn-secondary btn-xs" type="button">${lang.startsWith('te') ? 'తెలుగు' : 'EN'}</button>
          <button id="vc-close" class="btn btn-secondary btn-xs" type="button">✕</button>
        </div>
      </div>

      <div style="display:flex; gap:6px; align-items:center; margin-bottom:8px; position:relative; z-index:2;">
        <select id="vc-session-sel" class="select jonathan-session-select"></select>
        <button id="vc-del-chat" class="btn btn-danger btn-xs" type="button" title="Delete chat">🗑️</button>
      </div>

      <div class="quick-prompts" style="position:relative; z-index:2;">
        <button class="chip" data-qp="Set an alarm at 5:15 am hard math" type="button">⏰ 5:15 alarm</button>
        <button class="chip" data-qp="What tasks are left for today?" type="button">📋 Pending</button>
        <button class="chip" data-qp="How much did I study today?" type="button">📊 Study stats</button>
        <button class="chip" data-qp="bore ra chaduvutunte" type="button">💙 Bored studying</button>
      </div>

      <div id="vc-log" class="voice-chat-log jonathan-chat-log"></div>

      <form id="vc-form" class="jonathan-input-bar">
        <button id="vc-mic" class="jonathan-mic-btn" type="button" aria-label="Speak">🎤</button>
        <input id="vc-input" class="jonathan-input" type="text" placeholder="Type in EN, తెలుగు, or Tenglish..." autocomplete="off" />
        <button class="jonathan-send-btn" type="submit" aria-label="Send">➤</button>
      </form>

      <div style="display:flex; justify-content:center; margin-top:8px; position:relative; z-index:2;">
        <button id="vc-stop-tts" class="jonathan-stop-pill" type="button">■ Stop</button>
      </div>
    </div>
  `, {
    wide: true,
    onClose: () => ctx.nativeBridge.stopSpeaking(),
    onMount(sheet, close) {
      sheet.classList.add('modal-sheet--jonathan');
      const logEl = sheet.querySelector('#vc-log'), inputEl = sheet.querySelector('#vc-input'), micBtn = sheet.querySelector('#vc-mic'), muteBtn = sheet.querySelector('#vc-mute'), langBtn = sheet.querySelector('#vc-lang'), selEl = sheet.querySelector('#vc-session-sel');

      const refreshSessions = async () => {
        all = (await ctx.db.getAll(ctx.STORES.CHAT_SESSIONS)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        selEl.innerHTML = all.map((s) => `<option value="${escapeHtml(s.id)}" ${s.id === session.id ? 'selected' : ''}>${escapeHtml(s.title || 'Chat')} (${(s.messages || []).length})</option>`).join('');
      };
      const saveSession = async () => {
        if (session.messages.length > 60) session.messages = session.messages.slice(-60);
        await ctx.db.put(ctx.STORES.CHAT_SESSIONS, session);
        await refreshSessions();
      };

      const renderVersesHtml = (m) => {
        const list = Array.isArray(m.verses) && m.verses.length ? m.verses : (m.verse ? [m.verse] : []);
        return list.filter((v) => v && (v.en || v.te)).map((v) => `
          <div class="chat-verse-box">
            <div class="chat-verse-ref">📖 ${escapeHtml(v.ref)}</div>
            ${v.en ? `<div style="margin-top:3px;">“${escapeHtml(v.en)}”</div>` : ''}
            ${v.te ? `<div style="margin-top:4px; color:var(--text-secondary);">“${escapeHtml(v.te)}”</div>` : ''}
          </div>
        `).join('');
      };

      const renderChat = () => {
        logEl.innerHTML = (session.messages || []).map((m, idx) => `
          <div class="chat-row ${m.role === 'user' ? 'chat-row--user' : 'chat-row--bot'}">
            ${m.role !== 'user' ? `<div class="chat-mini-avatar">${companionAvatarImg}</div>` : ''}
            <div class="chat-bubble ${m.role === 'user' ? 'chat-bubble--user' : 'chat-bubble--bot'} ${m.isCrisis ? 'chat-bubble--crisis' : ''}" data-midx="${idx}">
              <div>${escapeHtml(m.text)}</div>
              ${renderVersesHtml(m)}
              ${m.undoSnapshot && !m.undone ? `<div style="margin-top:8px;"><button class="btn btn-soft btn-xs" data-act="undo" type="button">↩ Undo</button></div>` : m.undone ? `<div style="margin-top:6px; font-size:0.72rem; color:var(--text-muted);">↩ Undone</div>` : ''}
              ${m.requiresConfirm && !m.confirmDone ? `<div style="margin-top:8px; display:flex; gap:6px;"><button class="btn btn-danger btn-xs" data-act="confirm-yes" type="button">Confirm Delete</button><button class="btn btn-secondary btn-xs" data-act="confirm-no" type="button">Cancel</button></div>` : ''}
              ${(m.storyTag || m.storyId) ? `<div style="margin-top:8px;"><button class="btn btn-soft btn-xs" data-act="read-story" data-stag="${escapeHtml(m.storyTag || m.storyId)}" type="button">📖 Read short story: ${escapeHtml(m.storyTitle || 'Analogy')}</button></div>` : ''}
            </div>
          </div>
        `).join('');
        logEl.scrollTop = logEl.scrollHeight;

        logEl.querySelectorAll('[data-act="undo"]').forEach((btn) => btn.addEventListener('click', async () => {
          const msg = session.messages[Number(btn.closest('[data-midx]').dataset.midx)];
          if (!msg?.undoSnapshot || msg.undone) return;
          await executeUndo(msg.undoSnapshot, ctx);
          msg.undone = true;
          await saveSession();
          renderChat();
        }));
        logEl.querySelectorAll('[data-act="confirm-yes"]').forEach((btn) => btn.addEventListener('click', async () => {
          const msg = session.messages[Number(btn.closest('[data-midx]').dataset.midx)];
          if (!msg?.confirmPayload) return;
          msg.confirmDone = true;
          const res = await executeIntent(msg.confirmPayload.intent, msg.confirmPayload.rawText, msg.confirmPayload.lang, ctx, { confirmed: true });
          session.messages.push({ id: ctx.db.uid('msg'), role: 'bot', text: res.reply, undoSnapshot: res.undoSnapshot || null });
          await saveSession(); renderChat();
          if (res.refreshUI) window.dispatchEvent(new CustomEvent('jedidiah:data-updated'));
        }));
        logEl.querySelectorAll('[data-act="confirm-no"]').forEach((btn) => btn.addEventListener('click', async () => {
          session.messages[Number(btn.closest('[data-midx]').dataset.midx)].confirmDone = true;
          session.messages.push({ id: ctx.db.uid('msg'), role: 'bot', text: 'Cancelled — nothing was deleted.' });
          await saveSession(); renderChat();
        }));
        logEl.querySelectorAll('[data-act="read-story"]').forEach((btn) => btn.addEventListener('click', async () => {
          const st = companion.stories[btn.dataset.stag];
          if (!st) return;
          const isTeNow = lang.startsWith('te');
          const storyText = isTeNow
            ? `📖 ${st.title}\n\n${st.telugu || st.english}`
            : `📖 ${st.title}\n\n${st.english}${st.telugu ? `\n\n—\n${st.telugu}` : ''}`;
          session.messages.push({ id: ctx.db.uid('msg'), role: 'bot', text: storyText });
          await saveSession(); renderChat();
          if (autoSpeak) ctx.nativeBridge.speak(isTeNow ? (st.telugu || st.english) : st.english, lang);
        }));
      };

      const handleInput = async (userText) => {
        const clean = userText.trim();
        if (!clean) return;
        if (session.title === 'New Companion Chat') session.title = clean.slice(0, 34);
        session.messages.push({ id: ctx.db.uid('msg'), role: 'user', text: clean });
        renderChat();
        const res = await processCompanionTurn(clean, lang, brain, ctx);
        session.messages.push({
          id: ctx.db.uid('msg'),
          role: 'bot',
          text: res.reply || '',
          verses: res.verses || [],
          undoSnapshot: res.undoSnapshot || null,
          requiresConfirm: Boolean(res.requiresConfirm),
          confirmPayload: res.confirmPayload || null,
          storyTag: res.storyTag || null,
          storyTitle: res.storyTitle || null,
          isCrisis: Boolean(res.isCrisis)
        });
        await saveSession(); renderChat();
        if (res.refreshUI) window.dispatchEvent(new CustomEvent('jedidiah:data-updated'));
        if (autoSpeak && res.reply) ctx.nativeBridge.speak(res.reply.slice(0, 320), lang);
        if (res.closeChat) setTimeout(() => close(), 450);
      };

      refreshSessions(); renderChat();
      sheet.querySelector('#vc-close').addEventListener('click', close);
      sheet.querySelector('#vc-stop-tts').addEventListener('click', () => { ctx.nativeBridge.stopSpeaking(); toast('Stopped speaking'); });
      sheet.querySelector('#vc-new').addEventListener('click', async () => {
        pendingFollowUp = null;
        const name = await ctx.db.getSetting('user_name', 'Srujan');
        session = await ctx.db.put(ctx.STORES.CHAT_SESSIONS, { id: ctx.db.uid('chat'), title: 'New Companion Chat', messages: [{ id: ctx.db.uid('msg'), role: 'bot', text: `Hello ${name}! 🙏\nHow can I help you today?` }] });
        await refreshSessions(); renderChat();
      });
      selEl.addEventListener('change', async () => { pendingFollowUp = null; const f = await ctx.db.get(ctx.STORES.CHAT_SESSIONS, selEl.value); if (f) { session = f; renderChat(); } });
      sheet.querySelector('#vc-del-chat').addEventListener('click', async () => {
        await ctx.db.remove(ctx.STORES.CHAT_SESSIONS, session.id);
        session = (await getOrCreateSession(ctx.db, ctx.STORES)).session;
        await refreshSessions(); renderChat();
      });
      muteBtn.addEventListener('click', async () => { autoSpeak = !autoSpeak; await ctx.db.setSetting('voice_autospeak', autoSpeak); muteBtn.textContent = autoSpeak ? '🔊' : '🔇'; if (!autoSpeak) ctx.nativeBridge.stopSpeaking(); });
      langBtn.addEventListener('click', async () => { lang = lang.startsWith('te') ? 'en-IN' : 'te-IN'; await ctx.db.setSetting('voice_lang', lang); langBtn.textContent = lang.startsWith('te') ? 'తెలుగు' : 'EN'; });
      sheet.querySelectorAll('[data-qp]').forEach((b) => b.addEventListener('click', () => handleInput(b.dataset.qp)));
      sheet.querySelector('#vc-form').addEventListener('submit', (e) => { e.preventDefault(); const v = inputEl.value; inputEl.value = ''; handleInput(v); });
      micBtn.addEventListener('click', async () => {
        if (listening) return; listening = true; micBtn.classList.add('is-listening'); ctx.nativeBridge.stopSpeaking();
        try { const tr = await ctx.nativeBridge.listen(lang); if (tr) await handleInput(tr); else toast('Didn’t catch that — try again'); }
        catch (err) { toast(err.message || 'Voice input unavailable', 'warn'); }
        finally { listening = false; micBtn.classList.remove('is-listening'); }
      });
    }
  });
}

export function initCompanion(ctx) {
  const brain = new SemanticBrain(ctx);
  window.addEventListener('jedidiah:open-search', () => openSemanticSearchModal(brain, ctx));
  window.addEventListener('jedidiah:open-voice', () => openCompanionChatModal(brain, ctx));
  document.getElementById('fab-ai-assistant')?.addEventListener('click', () => { ctx.nativeBridge.haptic('LIGHT'); openCompanionChatModal(brain, ctx); });
  // Defer heavy TF-IDF indexing until browser is idle after initial paint so APK startup is instant
  const warmUp = () => { loadCompanionEngine(ctx.db, ctx.STORES).catch(() => {}); };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(warmUp, { timeout: 3500 });
  } else {
    setTimeout(warmUp, 2200);
  }
  ctx.db.getSetting('neural_model_loaded', false).then((w) => { if (w) brain.initNeuralModelAndIndex().catch(() => {}); });
  return brain;
}
