import { escapeHtml, todayISO, localISODate, toast, openModal, confirmDialog } from '../core/ui.js';

const MOODS = ['all', 'calm', 'focused', 'grateful', 'tired', 'anxious'];

function formatDiaryDateParts(iso = '') {
  const parts = String(iso || todayISO()).split('-');
  if (parts.length !== 3) return { day: '21', mon: 'Dec', yr: '2026' };
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(d.getTime())) return { day: parts[2], mon: parts[1], yr: parts[0] };
  return {
    day: String(d.getDate()),
    mon: d.toLocaleDateString('en-US', { month: 'short' }),
    yr: String(d.getFullYear())
  };
}

function buildPageHtml(entry, pageNum, totalPages, side) {
  if (!entry) {
    return `
      <div class="book-art-page">
        <div class="book-art-frame" aria-hidden="true">
          <svg viewBox="0 0 220 140" width="100%" height="100%" preserveAspectRatio="xMidYMid slice">
            <defs>
              <linearGradient id="bkSky" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#3565A3"/>
                <stop offset="55%" stop-color="#F6CE8D"/>
                <stop offset="100%" stop-color="#FFE7BA"/>
              </linearGradient>
              <radialGradient id="bkSun" cx="50%" cy="62%" r="42%">
                <stop offset="0%" stop-color="#FFFDF5" stop-opacity="0.95"/>
                <stop offset="100%" stop-color="#F5C068" stop-opacity="0"/>
              </radialGradient>
            </defs>
            <rect width="220" height="140" fill="url(#bkSky)"/>
            <ellipse cx="110" cy="84" rx="90" ry="62" fill="url(#bkSun)"/>
            <path d="M0 112 Q65 95 110 92 Q155 95 220 112 L220 140 L0 140 Z" fill="#1C375C"/>
            <rect x="107" y="42" width="6" height="58" rx="1.5" fill="#3D2618"/>
            <rect x="88" y="57" width="44" height="6" rx="1.5" fill="#3D2618"/>
          </svg>
        </div>
        <p class="book-art-quote">“With God,<br/>all things<br/>are possible.”</p>
        <div class="book-art-ref">— Matthew 19:26</div>
        <button class="btn btn-soft btn-xs" data-blank-write type="button" style="margin-top:8px;">+ Write This Page</button>
      </div>
      <div class="diary-page-foot"><span>${pageNum ? `Page ${pageNum}` : ''}</span></div>
    `;
  }
  const dp = formatDiaryDateParts(entry.date);
  return `
    <div style="flex:1; display:flex; flex-direction:column; min-height:0;">
      <div class="diary-page-head">
        <div class="diary-date-stack">
          <div class="diary-date-day">${escapeHtml(dp.day)}</div>
          <div class="diary-date-mon">${escapeHtml(dp.mon)}</div>
          <div class="diary-date-yr">${escapeHtml(dp.yr)}</div>
        </div>
        <div style="flex:1; min-width:0;">
          <h2 class="diary-title">${escapeHtml(entry.title || 'Daily Reflection')}</h2>
          <span class="diary-mood-pill">${escapeHtml(entry.mood || 'Calm')}</span>
        </div>
      </div>
      <div class="diary-lines">${escapeHtml(entry.content || '')}</div>
    </div>
    <div class="diary-page-foot">
      <span>${pageNum} / ${totalPages}</span>
      <div style="display:flex; gap:4px;">
        <button class="btn btn-secondary btn-xs" data-page-act="speak" data-entry-id="${escapeHtml(entry.id)}" type="button" title="Read Aloud">🔊</button>
        <button class="btn btn-secondary btn-xs" data-page-act="edit" data-entry-id="${escapeHtml(entry.id)}" type="button">Edit</button>
        <button class="btn btn-danger btn-xs" data-page-act="del" data-entry-id="${escapeHtml(entry.id)}" type="button">✕</button>
      </div>
    </div>
  `;
}

export async function mount(container, ctx) {
  let subTab = localStorage.getItem('jedidiah_journal_subtab_v1') || 'book';
  let searchQuery = '';
  let currentSpreadIdx = null;
  let isFlipping = false;
  let prayerFilter = 'active';
  let wordType = 'verse';
  let wordMood = 'all';
  let speakingId = null;

  const render = async () => {
    const showWord = await ctx.db.getSetting('show_word_tab', true);
    if (!showWord && subTab === 'word') subTab = 'book';

    const [diaryEntries, prayers, wordItems, todayCheckins] = await Promise.all([
      ctx.db.getActive(ctx.STORES.DIARY),
      ctx.db.getActive(ctx.STORES.PRAYERS),
      ctx.db.getActive(ctx.STORES.WORD),
      ctx.db.getByIndex(ctx.STORES.CHECKINS, 'date', todayISO())
    ]);

    diaryEntries.sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.updatedAt || 0) - (b.updatedAt || 0));
    prayers.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    container.innerHTML = `
      <div class="sub-tabs" role="tablist">
        <button class="sub-tab ${subTab === 'book' ? 'active' : ''}" data-sub="book" type="button">3D Diary</button>
        <button class="sub-tab ${subTab === 'prayers' ? 'active' : ''}" data-sub="prayers" type="button">Prayers (${prayers.filter((p) => p.status !== 'answered').length})</button>
        ${showWord ? `<button class="sub-tab ${subTab === 'word' ? 'active' : ''}" data-sub="word" type="button">Word</button>` : ''}
      </div>
      <div id="journal-sub-view"></div>
    `;

    container.querySelectorAll('.sub-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        subTab = btn.dataset.sub;
        localStorage.setItem('jedidiah_journal_subtab_v1', subTab);
        render();
      });
    });

    const view = container.querySelector('#journal-sub-view');
    if (subTab === 'book') renderDiaryBook(view, diaryEntries);
    else if (subTab === 'prayers') renderPrayers(view, prayers);
    else renderWord(view, wordItems, todayCheckins);
  };

  function renderDiaryBook(view, allEntries) {
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? allEntries.filter((e) =>
          (e.title || '').toLowerCase().includes(q) ||
          (e.content || '').toLowerCase().includes(q) ||
          (e.date || '').includes(q) ||
          (e.mood || '').toLowerCase().includes(q)
        )
      : allEntries;

    const totalSpreads = Math.max(1, Math.ceil(filtered.length / 2));
    if (currentSpreadIdx === null || currentSpreadIdx >= totalSpreads) currentSpreadIdx = totalSpreads - 1;
    if (currentSpreadIdx < 0) currentSpreadIdx = 0;

    const leftIdx = currentSpreadIdx * 2;
    const rightIdx = leftIdx + 1;
    const leftEntry = filtered[leftIdx] || null;
    const rightEntry = filtered[rightIdx] || null;

    view.innerHTML = `
      <div style="display:flex; gap:8px; margin-bottom:10px;">
        <input id="diary-search" class="input" type="search" value="${escapeHtml(searchQuery)}" placeholder="Search diary pages (EN / తెలుగు)..." />
      </div>

      ${!filtered.length ? `
        <div class="book-cover">
          <div id="open-book" class="open-book">
            <section class="book-page book-page--left">
              <div class="book-blank-page">
                <div style="font-size:1.8rem;">📖</div>
                <p style="margin:0; font-family:Georgia,serif; font-style:italic; color:#4A3B28;">${q ? 'No pages match your search.' : 'Your 3D diary is open and ready.'}</p>
                <button id="btn-empty-write" class="btn btn-primary btn-xs" type="button">Write First Entry</button>
              </div>
            </section>
            <section class="book-page book-page--right">${buildPageHtml(null, '', 0, 'right')}</section>
            <div class="book-spine" aria-hidden="true"></div>
          </div>
        </div>
      ` : `
        <div class="book-cover">
          <div id="open-book" class="open-book">
            <section id="book-left" class="book-page book-page--left">${buildPageHtml(leftEntry, leftIdx + 1, filtered.length, 'left')}</section>
            <section id="book-right" class="book-page book-page--right">${buildPageHtml(rightEntry, rightEntry ? rightIdx + 1 : '', filtered.length, 'right')}</section>
            <div class="book-spine" aria-hidden="true"></div>
          </div>
          <div class="book-inline-pager">
            <button id="btn-page-prev" class="book-pager-arrow" type="button" ${currentSpreadIdx <= 0 ? 'disabled' : ''} aria-label="Previous spread">‹</button>
            <span>${currentSpreadIdx + 1} / ${totalSpreads}</span>
            <button id="btn-page-next" class="book-pager-arrow" type="button" ${currentSpreadIdx >= totalSpreads - 1 ? 'disabled' : ''} aria-label="Next spread">›</button>
          </div>
        </div>
      `}

      <!-- Showcase Warm-Cream Centered New Entry Button -->
      <div class="diary-cta-wrap">
        <button id="btn-new-page" class="diary-new-entry-btn" type="button">✏️ New Entry</button>
      </div>
    `;

    const searchEl = view.querySelector('#diary-search');
    searchEl?.addEventListener('input', (e) => {
      searchQuery = e.target.value;
      currentSpreadIdx = null;
      render().then(() => {
        const next = container.querySelector('#diary-search');
        if (next) { next.focus(); next.setSelectionRange(next.value.length, next.value.length); }
      });
    });

    view.querySelector('#btn-new-page')?.addEventListener('click', () => openDiaryModal(null));
    view.querySelector('#btn-empty-write')?.addEventListener('click', () => openDiaryModal(null));
    view.querySelectorAll('[data-blank-write]').forEach((b) => b.addEventListener('click', () => openDiaryModal(null)));
    if (!filtered.length) return;

    const bookEl = view.querySelector('#open-book');
    const leftEl = view.querySelector('#book-left');
    const rightEl = view.querySelector('#book-right');

    const bindPageActions = () => {
      bookEl.querySelectorAll('[data-blank-write]').forEach((b) => b.addEventListener('click', () => openDiaryModal(null)));
      bookEl.querySelectorAll('[data-page-act]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const entry = allEntries.find((e) => e.id === btn.dataset.entryId);
          if (!entry) return;
          const act = btn.dataset.pageAct;
          if (act === 'speak') {
            if (speakingId === entry.id) { ctx.nativeBridge.stopSpeaking(); speakingId = null; }
            else {
              speakingId = entry.id;
              const lang = await ctx.db.getSetting('voice_lang', 'en-IN');
              ctx.nativeBridge.speak(`${entry.title || ''}. ${entry.content || ''}`, lang);
            }
          } else if (act === 'edit') {
            openDiaryModal(entry);
          } else if (act === 'del') {
            if (!await confirmDialog('Delete Page', `Remove "${entry.title || entry.date}"?`)) return;
            await ctx.db.remove(ctx.STORES.DIARY, entry.id);
            toast('Diary page deleted');
            render();
          }
        });
      });
    };

    bindPageActions();

    const turnSpread = (dir) => {
      if (isFlipping) return;
      const target = currentSpreadIdx + dir;
      if (target < 0 || target >= totalSpreads) return;
      isFlipping = true;
      ctx.nativeBridge.haptic('LIGHT');

      const nLeft = filtered[target * 2] || null;
      const nRight = filtered[target * 2 + 1] || null;
      const leaf = document.createElement('div');

      if (dir > 0) {
        leaf.className = 'book-leaf book-leaf--next';
        leaf.innerHTML = `
          <div class="book-leaf__face book-leaf__front">${buildPageHtml(rightEntry, rightEntry ? rightIdx + 1 : '', filtered.length, 'right')}</div>
          <div class="book-leaf__face book-leaf__back">${buildPageHtml(nLeft, target * 2 + 1, filtered.length, 'left')}</div>
        `;
        rightEl.innerHTML = buildPageHtml(nRight, nRight ? target * 2 + 2 : '', filtered.length, 'right');
      } else {
        leaf.className = 'book-leaf book-leaf--prev';
        leaf.innerHTML = `
          <div class="book-leaf__face book-leaf__front">${buildPageHtml(leftEntry, leftIdx + 1, filtered.length, 'left')}</div>
          <div class="book-leaf__face book-leaf__back">${buildPageHtml(nRight, nRight ? target * 2 + 2 : '', filtered.length, 'right')}</div>
        `;
        leftEl.innerHTML = buildPageHtml(nLeft, target * 2 + 1, filtered.length, 'left');
      }

      bookEl.appendChild(leaf);
      requestAnimationFrame(() => requestAnimationFrame(() => leaf.classList.add('is-turning')));
      setTimeout(() => { leaf.remove(); currentSpreadIdx = target; isFlipping = false; render(); }, 600);
    };

    view.querySelector('#btn-page-prev')?.addEventListener('click', () => turnSpread(-1));
    view.querySelector('#btn-page-next')?.addEventListener('click', () => turnSpread(1));

    let sx = 0, sy = 0;
    bookEl.addEventListener('touchstart', (e) => { sx = e.changedTouches[0].clientX; sy = e.changedTouches[0].clientY; }, { passive: true });
    bookEl.addEventListener('touchend', (e) => {
      const dx = e.changedTouches[0].clientX - sx;
      const dy = e.changedTouches[0].clientY - sy;
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) turnSpread(dx < 0 ? 1 : -1);
    }, { passive: true });
  }

  async function buildDailySnapshotLine() {
    const today = todayISO();
    const [profile, sessions, attempts, checkins] = await Promise.all([
      ctx.db.getActiveProfile(),
      ctx.db.getByIndex(ctx.STORES.FOCUS_SESSIONS, 'date', today),
      ctx.db.getActive(ctx.STORES.ATTEMPTS),
      ctx.db.getByIndex(ctx.STORES.CHECKINS, 'date', today)
    ]);
    const focusMins = sessions.reduce((s, x) => s + (Number(x.durationMinutes) || 0), 0);
    const todayAtts = attempts.filter((a) => localISODate(a.submittedAt) === today);
    const examMins = todayAtts.reduce((s, a) => s + Math.round((Number(a.totalTimeSec) || 0) / 60), 0);
    const slots = profile?.slots || [];
    const doneSlots = slots.filter((s) => s.doneDate === today).length;
    const bestMock = todayAtts.length ? ` · ${todayAtts.length} Mock(s) (Best ${Math.max(...todayAtts.map((a) => a.percentage || 0))}%)` : '';
    const mood = checkins.length ? ` · Mood: ${checkins[checkins.length - 1].moodLabel || checkins[checkins.length - 1].mood}` : '';
    return `[Daily Log: ${focusMins + examMins}m studied (${focusMins}m focus + ${examMins}m exams) · ${doneSlots}/${slots.length} slots${bestMock}${mood}]\n\n`;
  }

  function openDiaryModal(existing) {
    openModal(`
      <div class="card-header">
        <h3 class="card-title">${existing ? 'Edit Diary Page' : 'New Diary Page'}</h3>
        <button id="dm-x" class="btn btn-secondary btn-xs" type="button">✕</button>
      </div>
      <form id="dm-form">
        <div class="form-row form-group">
          <div><label class="form-label">Date</label><input id="df-date" class="input" type="date" value="${escapeHtml(existing?.date || todayISO())}" required /></div>
          <div><label class="form-label">Mood</label><select id="df-mood" class="select">${['Calm', 'Focused', 'Grateful', 'Reflective', 'Tired', 'Hopeful'].map((m) => `<option value="${m}" ${existing?.mood === m ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
        </div>
        <div class="form-group"><label class="form-label">Title</label><input id="df-title" class="input" required value="${escapeHtml(existing?.title || '')}" placeholder="e.g., Power Systems mock breakthrough" /></div>
        <div class="form-group">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:5px;">
            <label class="form-label" style="margin:0;">Entry (English or తెలుగు)</label>
            <button id="btn-insert-snapshot" class="btn btn-secondary btn-xs" type="button">📊 Insert Today's Log</button>
          </div>
          <textarea id="df-content" class="textarea" rows="7" required placeholder="Write privately on-device...">${escapeHtml(existing?.content || '')}</textarea>
        </div>
        <button class="btn btn-primary" type="submit" style="width:100%;">Save Page</button>
      </form>
    `, {
      onMount(sheet, close) {
        sheet.querySelector('#dm-x').addEventListener('click', close);
        sheet.querySelector('#btn-insert-snapshot').addEventListener('click', async () => {
          const snap = await buildDailySnapshotLine();
          const ta = sheet.querySelector('#df-content');
          ta.value = snap + ta.value;
          toast("Inserted today's prep summary", 'success');
        });
        sheet.querySelector('#dm-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          await ctx.db.put(ctx.STORES.DIARY, {
            ...(existing || {}),
            date: sheet.querySelector('#df-date').value,
            mood: sheet.querySelector('#df-mood').value,
            title: sheet.querySelector('#df-title').value.trim(),
            content: sheet.querySelector('#df-content').value.trim()
          });
          if (!existing) currentSpreadIdx = null;
          close();
          toast('Diary page saved', 'success');
          render();
        });
      }
    });
  }

  function renderPrayers(view, prayers) {
    const filtered = prayers.filter((p) => (prayerFilter === 'active' ? p.status !== 'answered' : prayerFilter === 'answered' ? p.status === 'answered' : true));
    view.innerHTML = `
      <div class="card">
        <div class="card-header"><h2 class="card-title">Prayer List</h2><button id="btn-add-pr" class="btn btn-primary btn-sm" type="button">+ Prayer</button></div>
        <div class="chip-row">
          <button class="chip ${prayerFilter === 'active' ? 'active' : ''}" data-pf="active" type="button">Active (${prayers.filter((p) => p.status !== 'answered').length})</button>
          <button class="chip ${prayerFilter === 'answered' ? 'active' : ''}" data-pf="answered" type="button">Answered (${prayers.filter((p) => p.status === 'answered').length})</button>
          <button class="chip ${prayerFilter === 'all' ? 'active' : ''}" data-pf="all" type="button">All (${prayers.length})</button>
        </div>
        <div class="slot-list">
          ${filtered.map((p) => `
            <div class="prayer-card" data-pid="${escapeHtml(p.id)}">
              <div style="display:flex; justify-content:space-between; gap:8px;">
                <div><strong>${escapeHtml(p.title)}</strong><div style="font-size:0.74rem; color:var(--text-muted);">${escapeHtml(p.category || 'Personal')} · ${escapeHtml(p.date || '')}</div></div>
                <span class="badge ${p.status === 'answered' ? 'badge--green' : ''}">${p.status === 'answered' ? 'Answered' : 'Praying'}</span>
              </div>
              ${p.notes ? `<div style="font-size:0.86rem; color:var(--text-secondary); white-space:pre-wrap;">${escapeHtml(p.notes)}</div>` : ''}
              <div style="display:flex; gap:6px;">
                <button class="btn btn-secondary btn-xs" data-act="tog" type="button">${p.status === 'answered' ? 'Reopen' : '✓ Answered'}</button>
                <button class="btn btn-secondary btn-xs" data-act="edit" type="button">Edit</button>
                <button class="btn btn-danger btn-xs" data-act="del" type="button">✕</button>
              </div>
            </div>
          `).join('') || '<div class="empty-state">No prayer items here yet.</div>'}
        </div>
      </div>
    `;
    view.querySelector('#btn-add-pr')?.addEventListener('click', () => openPrayerModal(null));
    view.querySelectorAll('[data-pf]').forEach((b) => b.addEventListener('click', () => { prayerFilter = b.dataset.pf; render(); }));
    view.querySelectorAll('.prayer-card').forEach((card) => {
      const p = prayers.find((x) => x.id === card.dataset.pid);
      if (!p) return;
      card.querySelector('[data-act="tog"]')?.addEventListener('click', async () => {
        p.status = p.status === 'answered' ? 'active' : 'answered';
        p.answeredDate = p.status === 'answered' ? todayISO() : null;
        await ctx.db.put(ctx.STORES.PRAYERS, p);
        render();
      });
      card.querySelector('[data-act="edit"]')?.addEventListener('click', () => openPrayerModal(p));
      card.querySelector('[data-act="del"]')?.addEventListener('click', async () => {
        if (!await confirmDialog('Delete Prayer', `Remove "${p.title}"?`)) return;
        await ctx.db.remove(ctx.STORES.PRAYERS, p.id);
        render();
      });
    });
  }

  function openPrayerModal(existing) {
    openModal(`
      <div class="card-header"><h3 class="card-title">${existing ? 'Edit Prayer' : 'New Prayer'}</h3><button id="pr-x" class="btn btn-secondary btn-xs" type="button">✕</button></div>
      <form id="pr-form">
        <div class="form-group"><label class="form-label">Title</label><input id="pf-t" class="input" required value="${escapeHtml(existing?.title || '')}" /></div>
        <div class="form-group"><label class="form-label">Category</label><select id="pf-c" class="select">${['Personal', 'Family', 'Friends', 'Studies', 'Gratitude', 'Guidance'].map((c) => `<option value="${c}" ${existing?.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
        <div class="form-group"><label class="form-label">Notes</label><textarea id="pf-n" class="textarea" rows="4">${escapeHtml(existing?.notes || '')}</textarea></div>
        <button class="btn btn-primary" type="submit" style="width:100%;">Save Prayer</button>
      </form>
    `, {
      onMount(sheet, close) {
        sheet.querySelector('#pr-x').addEventListener('click', close);
        sheet.querySelector('#pr-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          await ctx.db.put(ctx.STORES.PRAYERS, {
            ...(existing || {}),
            date: existing?.date || todayISO(),
            status: existing?.status || 'active',
            title: sheet.querySelector('#pf-t').value.trim(),
            category: sheet.querySelector('#pf-c').value,
            notes: sheet.querySelector('#pf-n').value.trim()
          });
          close();
          toast('Prayer saved', 'success');
          render();
        });
      }
    });
  }

  function renderWord(view, items, todayCheckins) {
    const latestCheckin = todayCheckins.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0] || null;
    const filtered = items
      .filter((x) => x.type === wordType)
      .filter((x) => wordMood === 'all' || x.mood === wordMood)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    view.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div style="display:flex; gap:6px;">
            <button class="btn ${wordType === 'verse' ? 'btn-primary' : 'btn-secondary'} btn-xs" id="wt-v" type="button">Verses</button>
            <button class="btn ${wordType === 'story' ? 'btn-primary' : 'btn-secondary'} btn-xs" id="wt-s" type="button">Stories</button>
          </div>
          <div style="display:flex; gap:6px;">
            ${latestCheckin ? `<button class="btn btn-secondary btn-xs" id="w-match" type="button">Match (${escapeHtml(latestCheckin.mood)})</button>` : ''}
            <button class="btn btn-primary btn-xs" id="w-add" type="button">+ Add</button>
          </div>
        </div>
        <div class="chip-row" style="margin-bottom:0;">
          ${MOODS.map((m) => `<button class="chip ${wordMood === m ? 'active' : ''}" data-wm="${m}" type="button">${m}</button>`).join('')}
        </div>
      </div>

      <div class="slot-list">
        ${filtered.map((item) => `
          <article class="word-card" data-wid="${escapeHtml(item.id)}">
            <div style="display:flex; justify-content:space-between; gap:8px;">
              <div>
                <div style="font-size:0.75rem; font-weight:800; color:var(--royal-600);">${escapeHtml(item.reference || '')}</div>
                <strong>${escapeHtml(item.title)}</strong>
              </div>
              <span class="badge">${escapeHtml(item.mood || 'calm')}</span>
            </div>
            <p style="margin:0; font-size:0.9rem; line-height:1.6; white-space:pre-wrap;">${escapeHtml(item.body)}</p>
            <div style="display:flex; gap:6px;">
              <button class="btn btn-primary btn-xs" data-act="speak" type="button">${speakingId === item.id ? '⏹ Stop' : '🔊 Read'}</button>
              <button class="btn btn-secondary btn-xs" data-act="edit" type="button">Edit</button>
              <button class="btn btn-danger btn-xs" data-act="del" type="button">✕</button>
            </div>
          </article>
        `).join('') || '<div class="card empty-state">No readings match this mood.</div>'}
      </div>
    `;

    view.querySelector('#wt-v')?.addEventListener('click', () => { wordType = 'verse'; render(); });
    view.querySelector('#wt-s')?.addEventListener('click', () => { wordType = 'story'; render(); });
    view.querySelector('#w-match')?.addEventListener('click', () => { if (latestCheckin?.mood) { wordMood = latestCheckin.mood; render(); } });
    view.querySelector('#w-add')?.addEventListener('click', () => openWordModal(null));
    view.querySelectorAll('[data-wm]').forEach((b) => b.addEventListener('click', () => { wordMood = b.dataset.wm; render(); }));
    view.querySelectorAll('.word-card').forEach((card) => {
      const item = items.find((x) => x.id === card.dataset.wid);
      if (!item) return;
      card.querySelector('[data-act="speak"]')?.addEventListener('click', async () => {
        if (speakingId === item.id) { await ctx.nativeBridge.stopSpeaking(); speakingId = null; render(); return; }
        speakingId = item.id; render();
        const lang = await ctx.db.getSetting('voice_lang', 'en-IN');
        await ctx.nativeBridge.speak(`${item.title}. ${item.body}`, item.lang || lang);
        if (speakingId === item.id) { speakingId = null; render(); }
      });
      card.querySelector('[data-act="edit"]')?.addEventListener('click', () => openWordModal(item));
      card.querySelector('[data-act="del"]')?.addEventListener('click', async () => {
        if (!await confirmDialog('Delete Reading', `Delete "${item.title}"?`)) return;
        await ctx.db.remove(ctx.STORES.WORD, item.id);
        render();
      });
    });
  }

  function openWordModal(existing) {
    openModal(`
      <div class="card-header"><h3 class="card-title">${existing ? 'Edit Reading' : 'Add Verse or Story'}</h3><button id="wm-x" class="btn btn-secondary btn-xs" type="button">✕</button></div>
      <form id="wm-form">
        <div class="form-row form-group">
          <div><label class="form-label">Type</label><select id="wf-ty" class="select"><option value="verse" ${(existing?.type || wordType) === 'verse' ? 'selected' : ''}>Verse</option><option value="story" ${(existing?.type || wordType) === 'story' ? 'selected' : ''}>Story</option></select></div>
          <div><label class="form-label">Mood</label><select id="wf-mo" class="select">${MOODS.filter((m) => m !== 'all').map((m) => `<option value="${m}" ${existing?.mood === m ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
        </div>
        <div class="form-row form-group">
          <div><label class="form-label">Reference</label><input id="wf-re" class="input" value="${escapeHtml(existing?.reference || '')}" /></div>
          <div><label class="form-label">Language</label><select id="wf-la" class="select"><option value="en-IN" ${existing?.lang !== 'te-IN' ? 'selected' : ''}>English</option><option value="te-IN" ${existing?.lang === 'te-IN' ? 'selected' : ''}>తెలుగు</option></select></div>
        </div>
        <div class="form-group"><label class="form-label">Title</label><input id="wf-ti" class="input" required value="${escapeHtml(existing?.title || '')}" /></div>
        <div class="form-group"><label class="form-label">Body</label><textarea id="wf-bo" class="textarea" rows="5" required>${escapeHtml(existing?.body || '')}</textarea></div>
        <button class="btn btn-primary" type="submit" style="width:100%;">Save</button>
      </form>
    `, {
      onMount(sheet, close) {
        sheet.querySelector('#wm-x').addEventListener('click', close);
        sheet.querySelector('#wm-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          await ctx.db.put(ctx.STORES.WORD, {
            ...(existing || {}),
            type: sheet.querySelector('#wf-ty').value,
            mood: sheet.querySelector('#wf-mo').value,
            reference: sheet.querySelector('#wf-re').value.trim(),
            lang: sheet.querySelector('#wf-la').value,
            title: sheet.querySelector('#wf-ti').value.trim(),
            body: sheet.querySelector('#wf-bo').value.trim()
          });
          close();
          toast('Saved to Word library', 'success');
          render();
        });
      }
    });
  }

  await render();
  return () => { speakingId = null; ctx.nativeBridge.stopSpeaking(); };
}
