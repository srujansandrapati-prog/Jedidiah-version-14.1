import {
  escapeHtml,
  todayISO,
  formatBytes,
  toast,
  openModal,
  confirmDialog,
  copyText,
  renderRichContent,
  typesetMath
} from '../core/ui.js';
import { PROMPT_1_JSON, PROMPT_2_CROP, buildSampleTestJson } from '../exams/prompts.js';
import {
  getMarkingRuleKey,
  extractRequiredImageKeys,
  getMissingImageKeys,
  autoCropPdfWithCoordinates,
  ingestImagesToTestDB,
  openTestLaunchFlow
} from '../exams/cbt-engine.js';

const draft = {
  rawJson: '',
  parsedTest: null,
  parseError: '',
  markingRules: {},
  stagedImages: new Map(), // key -> { blob, previewUrl }
  coordinates: null,
  coordsName: '',
  pdfFile: null,
  drivePdfId: '',
  drivePdfName: '',
  drivePdfUrl: '',
  selectedCategoryId: ''
};

function normalizeImgKey(rawName, requiredKeys = []) {
  const base = rawName.split(/[\\/]/).pop().replace(/\.[^.]+$/, '').trim();
  const reqMap = new Map(requiredKeys.map((k) => [k.toLowerCase(), k]));
  if (reqMap.has(base.toLowerCase())) return reqMap.get(base.toLowerCase());
  const clean = base.replace(/\s+/g, '_');
  if (/^\d+$/.test(clean) && reqMap.has(`q${clean}`)) return reqMap.get(`q${clean}`);
  const optM = clean.match(/^q?(\d+)[_-]?(?:opt)?[_-]?([a-dA-D])$/);
  if (optM) {
    const cand = `q${optM[1]}_opt${optM[2].toUpperCase()}`;
    return reqMap.get(cand.toLowerCase()) || cand;
  }
  const expM = clean.match(/^q?(\d+)[_-]?(?:exp|sol|solution|explanation)$/i);
  if (expM) {
    const cand = `q${expM[1]}_exp`;
    return reqMap.get(cand.toLowerCase()) || cand;
  }
  const qM = clean.match(/^q(\d+(?:_\d+)?)$/i);
  if (qM) return `q${qM[1]}`;
  return clean;
}

function detectMarkingRules(questions) {
  const map = {};
  questions.forEach((q) => {
    const section = (q.section || 'General').trim();
    const type = (q.type || 'MCQ').toUpperCase();
    const marksGroup = (q.marks_group || q.marksGroup || 'Standard').trim();
    const key = `${section}||${type}||${marksGroup}`;
    if (!map[key]) {
      const is2M = /2/i.test(marksGroup);
      map[key] = { key, section, type, marksGroup, pos: is2M ? 2 : 1, neg: type === 'MCQ' ? (is2M ? 0.67 : 0.33) : 0, count: 0 };
    }
    map[key].count++;
  });
  return map;
}

function parseTestJson(rawStr) {
  draft.rawJson = rawStr;
  draft.parseError = '';
  draft.parsedTest = null;
  draft.markingRules = {};
  let cleaned = rawStr.trim();
  if (!cleaned) return;
  const fence = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) cleaned = fence[1].trim();
  try {
    const obj = JSON.parse(cleaned);
    const qsRaw = Array.isArray(obj) ? obj : obj.questions;
    if (!Array.isArray(qsRaw) || !qsRaw.length) {
      draft.parseError = 'JSON requires a non-empty questions array.';
      return;
    }
    const questions = qsRaw.map((q, idx) => {
      const type = String(q.type || (q.options?.length ? (Array.isArray(q.answer) ? 'MSQ' : 'MCQ') : 'NAT')).toUpperCase();
      let ans = q.answer;
      if (type === 'MCQ' && typeof ans === 'string' && /^[A-Da-d]$/.test(ans.trim())) {
        ans = ans.trim().toUpperCase().charCodeAt(0) - 65;
      } else if (type === 'MSQ') {
        ans = (Array.isArray(ans) ? ans : [ans])
          .map((v) => (typeof v === 'string' && /^[A-Da-d]$/.test(v.trim()) ? v.trim().toUpperCase().charCodeAt(0) - 65 : Number(v)))
          .filter((n) => Number.isInteger(n) && n >= 0)
          .sort((a, b) => a - b);
      } else if (type === 'NAT') {
        if (Array.isArray(ans) && ans.length >= 2) ans = [Number(ans[0]), Number(ans[1])].sort((a, b) => a - b);
        else ans = [Number(ans), Number(ans)];
      }
      return {
        id: q.id ?? idx + 1,
        section: String(q.section || 'General').trim(),
        type,
        marks_group: String(q.marks_group || q.marksGroup || 'Standard').trim(),
        passage_id: q.passage_id || '',
        passage: q.passage || '',
        question: String(q.question || ''),
        options: type === 'NAT' ? [] : (Array.isArray(q.options) ? q.options.map(String) : []),
        answer: ans,
        explanation: String(q.explanation || '')
      };
    });
    draft.parsedTest = {
      title: obj.title || 'Untitled Mock Test',
      exam: obj.exam || 'GATE EE',
      category: obj.category === 'subject' ? 'subject' : 'full',
      subject: obj.subject || 'Electrical Engineering',
      duration_minutes: Number(obj.duration_minutes || 180),
      questions
    };
    draft.markingRules = detectMarkingRules(questions);
  } catch (err) {
    draft.parseError = `Invalid JSON: ${err.message}`;
  }
}

async function stageFiles(files) {
  const reqKeys = draft.parsedTest ? extractRequiredImageKeys(draft.parsedTest) : [];
  let added = 0;
  for (const f of files) {
    const lower = f.name.toLowerCase();
    if (lower.endsWith('.zip') && window.JSZip) {
      const zip = await window.JSZip.loadAsync(f);
      const entries = Object.values(zip.files).filter((x) => !x.dir && /\.(png|jpe?g|webp|svg)$/i.test(x.name) && !x.name.startsWith('__MACOSX'));
      for (const ent of entries) {
        const blob = await ent.async('blob');
        const key = normalizeImgKey(ent.name, reqKeys);
        const prev = draft.stagedImages.get(key);
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
        draft.stagedImages.set(key, { blob, previewUrl: URL.createObjectURL(blob) });
        added++;
      }
    } else if (/\.(png|jpe?g|webp|svg)$/i.test(lower)) {
      const key = normalizeImgKey(f.name, reqKeys);
      const prev = draft.stagedImages.get(key);
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      draft.stagedImages.set(key, { blob: f, previewUrl: URL.createObjectURL(f) });
      added++;
    }
  }
  return added;
}

function formatExpectedAns(q) {
  if (q.type === 'MCQ') return String.fromCharCode(65 + Number(q.answer));
  if (q.type === 'MSQ') return (Array.isArray(q.answer) ? q.answer : [q.answer]).map((i) => String.fromCharCode(65 + Number(i))).join(', ');
  if (Array.isArray(q.answer) && q.answer.length >= 2) return q.answer[0] === q.answer[1] ? `${q.answer[0]}` : `${q.answer[0]} to ${q.answer[1]}`;
  return String(q.answer ?? '—');
}


const DEFAULT_EXAM_CATEGORIES = [
  { id: 'cat_gate', name: 'GATE EE', subtitle: 'Electrical Engineering', icon: 'tower', color: 'blue' },
  { id: 'cat_ese', name: 'UPSC ESE', subtitle: 'Engineering Services', icon: 'pillar', color: 'slate' },
  { id: 'cat_other', name: 'TSPSC & PSUs', subtitle: 'State & PSU Exams', icon: 'books', color: 'gold' }
];

const CAT_ICON_OPTIONS = [
  { id: 'tower', label: '⚡ Power / Electrical', svg: '<svg viewBox="0 0 40 40" width="28" height="28" fill="none" stroke="#1D4ED8" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7 L11 33 M20 7 L29 33 M14 23 H26 M12.5 28 H27.5 M16.5 16 H23.5"/><circle cx="20" cy="7" r="2.2" fill="#1D4ED8"/><path d="M13 10 A9 9 0 0 0 13 20 M27 10 A9 9 0 0 1 27 20" stroke="#3B82F6" stroke-width="1.6"/></svg>' },
  { id: 'pillar', label: '🏛️ Govt / UPSC / Civil', svg: '<svg viewBox="0 0 40 40" width="28" height="28" fill="none" stroke="#334155" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 31 H30 M12 27 H28 M14 27 V15 M20 27 V13 M26 27 V15"/><path d="M11 15 L20 9 L29 15 Z" fill="rgba(51,65,85,0.12)"/><circle cx="20" cy="21" r="2.5"/></svg>' },
  { id: 'books', label: '📚 General / Books', svg: '<svg viewBox="0 0 40 40" width="28" height="28" fill="none"><path d="M9 17 L20 11 L31 17 L20 23 Z" fill="#F59E0B" stroke="#B45309" stroke-width="1.6"/><path d="M9 22 L20 28 L31 22" stroke="#1D4ED8" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 27 L20 33 L31 27" stroke="#0F8A5F" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>' },
  { id: 'chip', label: '💻 Electronics / Tech', svg: '<svg viewBox="0 0 40 40" width="28" height="28" fill="none" stroke="#6D4AFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="13" y="13" width="14" height="14" rx="2.5"/><rect x="17" y="17" width="6" height="6" rx="1" fill="rgba(109,74,255,0.18)"/><path d="M16 8v5M24 8v5M16 27v5M24 27v5M8 16h5M8 24h5M27 16h5M27 24h5"/></svg>' },
  { id: 'target', label: '🎯 Target / Competitive', svg: '<svg viewBox="0 0 40 40" width="28" height="28" fill="none" stroke="#0F8A5F" stroke-width="2.1"><circle cx="20" cy="20" r="11"/><circle cx="20" cy="20" r="6"/><circle cx="20" cy="20" r="2" fill="#0F8A5F"/></svg>' },
  { id: 'cap', label: '🎓 Academic / Degree', svg: '<svg viewBox="0 0 40 40" width="28" height="28" fill="none" stroke="#1E3A8A" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 17L20 10l14 7-14 7-14-7z"/><path d="M11 20v7c3.5 3 14.5 3 18 0v-7"/></svg>' }
];

function getCatIconSvg(iconId) {
  return (CAT_ICON_OPTIONS.find((x) => x.id === iconId) || CAT_ICON_OPTIONS[2]).svg;
}

function testMatchesCategory(test, cat, allCategories = []) {
  if (!test || !cat) return false;
  if (test.examCategoryId === 'UNCAT') return false;
  if (test.examCategoryId) {
    const idExists = !allCategories.length || allCategories.some((c) => c.id === test.examCategoryId);
    if (idExists) return test.examCategoryId === cat.id;
  }
  const ex = String(test.exam || '').trim().toLowerCase();
  const cName = String(cat.name || '').trim().toLowerCase();
  if (!ex || !cName) return false;
  if (ex === cName) return true;
  const firstTok = cName.split(/\s+/)[0];
  if (firstTok.length >= 3 && (ex.includes(firstTok) || cName.includes(ex))) return true;
  return false;
}

export async function mount(container, ctx) {
  let subTab = localStorage.getItem('jedidiah_exams_subtab_v1') || 'library';
  let libCategory = 'all';
  let examFilter = 'ALL'; // 'ALL', category id, or 'UNCAT'
  let libSearch = '';
  let diagTestId = '';
  let pasteSlotKey = '';
  let revTab = 'bookmarks';
  let tempUrls = [];
  let cachedCategories = [];

  const revokeTemp = () => { tempUrls.forEach((u) => { try { URL.revokeObjectURL(u); } catch (_) {} }); tempUrls = []; };

  async function loadCategories() {
    let cats = await ctx.db.getSetting('exam_categories', null);
    if (!Array.isArray(cats)) {
      cats = JSON.parse(JSON.stringify(DEFAULT_EXAM_CATEGORIES));
      await ctx.db.setSetting('exam_categories', cats);
    }
    cachedCategories = cats;
    return cats;
  }

  async function saveCategories(cats) {
    cachedCategories = cats;
    await ctx.db.setSetting('exam_categories', cats);
    ctx.cloud.pushExamCategories?.(cats).catch(() => {});
  }

  function openCategoryModal(existing = null, { selectForImport = false } = {}) {
    openModal(`
      <div class="card-header">
        <h3 class="card-title">${existing ? 'Edit Exam Category' : 'New Exam Category'}</h3>
        <button id="ec-x" class="btn btn-secondary btn-xs" type="button">✕</button>
      </div>
      <form id="ec-form">
        <div class="form-group">
          <label class="form-label">Category Name</label>
          <input id="ec-name" class="input" required placeholder="e.g., GATE 2027, TGPSC AEE, SSC JE..." value="${escapeHtml(existing?.name || '')}" />
        </div>
        <div class="form-group">
          <label class="form-label">Subtitle / Description</label>
          <input id="ec-sub" class="input" placeholder="e.g., Electrical Engineering · Core Subjects" value="${escapeHtml(existing?.subtitle || '')}" />
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Icon</label>
            <select id="ec-icon" class="select">
              ${CAT_ICON_OPTIONS.map((o) => `<option value="${o.id}" ${(existing?.icon || 'tower') === o.id ? 'selected' : ''}>${o.label}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Accent Color</label>
            <select id="ec-col" class="select">
              ${[['blue', 'Royal Blue'], ['slate', 'Slate Navy'], ['gold', 'Warm Gold'], ['green', 'Emerald'], ['purple', 'Violet']].map(([v, l]) => `<option value="${v}" ${(existing?.color || 'blue') === v ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
          </div>
        </div>
        <div style="display:flex; gap:8px; justify-content:space-between; align-items:center; margin-top:6px;">
          ${existing ? '<button id="ec-del" class="btn btn-danger btn-sm" type="button">Delete</button>' : '<span></span>'}
          <div style="display:flex; gap:8px;">
            <button id="ec-cancel" class="btn btn-secondary btn-sm" type="button">Cancel</button>
            <button class="btn btn-primary btn-sm" type="submit">${existing ? 'Save Changes' : 'Add Category'}</button>
          </div>
        </div>
      </form>
    `, {
      onMount(sheet, close) {
        sheet.querySelector('#ec-x').addEventListener('click', close);
        sheet.querySelector('#ec-cancel').addEventListener('click', close);
        sheet.querySelector('#ec-del')?.addEventListener('click', async () => {
          if (!await confirmDialog('Delete Category', `Delete "${existing.name}"? Your mock tests will stay safe in Library.`)) return;
          const next = cachedCategories.filter((c) => c.id !== existing.id);
          await saveCategories(next);
          if (examFilter === existing.id) examFilter = 'ALL';
          close();
          toast('Category removed');
          render();
        });
        sheet.querySelector('#ec-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const name = sheet.querySelector('#ec-name').value.trim();
          if (!name) return;
          const subtitle = sheet.querySelector('#ec-sub').value.trim() || 'Custom Exam Track';
          const icon = sheet.querySelector('#ec-icon').value;
          const color = sheet.querySelector('#ec-col').value;

          if (existing) {
            const oldName = existing.name;
            const next = cachedCategories.map((c) => (c.id === existing.id ? { ...c, name, subtitle, icon, color } : c));
            await saveCategories(next);
            // Keep existing tests linked to this category cleanly renamed too
            const allTests = await ctx.db.getActive(ctx.STORES.TESTS);
            for (const t of allTests) {
              if (t.examCategoryId === existing.id || (oldName && String(t.exam || '').trim().toLowerCase() === oldName.trim().toLowerCase())) {
                await ctx.db.put(ctx.STORES.TESTS, { ...t, exam: name, examCategoryId: existing.id });
              }
            }
            toast(`Updated "${name}"`, 'success');
          } else {
            const newCat = { id: ctx.db.uid('cat'), name, subtitle, icon, color };
            await saveCategories([...cachedCategories, newCat]);
            if (selectForImport) {
              draft.selectedCategoryId = newCat.id;
              if (draft.parsedTest) {
                draft.parsedTest.examCategoryId = newCat.id;
                draft.parsedTest.exam = newCat.name;
              }
            }
            toast(`Added category "${name}"`, 'success');
          }
          close();
          render();
        });
      }
    });
  }

  function openEditTestCategoryModal(test) {
    openModal(`
      <div class="card-header">
        <h3 class="card-title">Edit Test Details</h3>
        <button id="et-x" class="btn btn-secondary btn-xs" type="button">✕</button>
      </div>
      <form id="et-form">
        <div class="form-group"><label class="form-label">Test Title</label><input id="et-title" class="input" required value="${escapeHtml(test.title || '')}" /></div>
        <div class="form-group">
          <label class="form-label">Exam Category</label>
          <select id="et-cat-id" class="select">
            <option value="">— Custom / Unassigned —</option>
            ${cachedCategories.map((c) => `<option value="${escapeHtml(c.id)}" ${testMatchesCategory(test, c, cachedCategories) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-row">
          <div class="form-group"><label class="form-label">Subject</label><input id="et-sub" class="input" value="${escapeHtml(test.subject || 'General')}" /></div>
          <div class="form-group">
            <label class="form-label">Type</label>
            <select id="et-type" class="select">
              <option value="full" ${(test.category || 'full') === 'full' ? 'selected' : ''}>Full Mock</option>
              <option value="subject" ${test.category === 'subject' ? 'selected' : ''}>Subject Drill</option>
            </select>
          </div>
        </div>
        <div style="display:flex; gap:8px; justify-content:flex-end;">
          <button id="et-c" class="btn btn-secondary btn-sm" type="button">Cancel</button>
          <button class="btn btn-primary btn-sm" type="submit">Save</button>
        </div>
      </form>
    `, {
      onMount(sheet, close) {
        sheet.querySelector('#et-x').addEventListener('click', close);
        sheet.querySelector('#et-c').addEventListener('click', close);
        sheet.querySelector('#et-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const catId = sheet.querySelector('#et-cat-id').value;
          const matchedCat = cachedCategories.find((c) => c.id === catId);
          const updated = {
            ...test,
            title: sheet.querySelector('#et-title').value.trim() || test.title,
            examCategoryId: catId || 'UNCAT',
            exam: matchedCat ? matchedCat.name : 'Unassigned',
            subject: sheet.querySelector('#et-sub').value.trim() || 'General',
            category: sheet.querySelector('#et-type').value
          };
          await ctx.db.put(ctx.STORES.TESTS, updated);
          window.dispatchEvent(new CustomEvent('jedidiah:cloud-push', { detail: { store: ctx.STORES.TESTS, col: 'tests', record: updated } }));
          close();
          toast('Test updated', 'success');
          render();
        });
      }
    });
  }



  const render = async () => {
    revokeTemp();
    const [tests, attempts, bookmarks, categories] = await Promise.all([
      ctx.db.getActive(ctx.STORES.TESTS),
      ctx.db.getActive(ctx.STORES.ATTEMPTS),
      ctx.db.getActive(ctx.STORES.BOOKMARKS),
      loadCategories()
    ]);
    tests.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    container.innerHTML = `
      <div class="sub-tabs" role="tablist">
        <button class="sub-tab ${subTab === 'library' ? 'active' : ''}" data-sub="library" type="button">Library (${tests.length})</button>
        <button class="sub-tab ${subTab === 'import' ? 'active' : ''}" data-sub="import" type="button">AI Import</button>
        <button class="sub-tab ${subTab === 'diagrams' ? 'active' : ''}" data-sub="diagrams" type="button">Diagrams</button>
        <button class="sub-tab ${subTab === 'revision' ? 'active' : ''}" data-sub="revision" type="button">Revision (${bookmarks.length})</button>
      </div>
      <div id="exams-view"></div>
    `;

    container.querySelectorAll('.sub-tab').forEach((b) => b.addEventListener('click', () => {
      subTab = b.dataset.sub;
      localStorage.setItem('jedidiah_exams_subtab_v1', subTab);
      render();
    }));

    const view = container.querySelector('#exams-view');
    if (subTab === 'library') await renderLibrary(view, tests, attempts, categories);
    else if (subTab === 'import') renderImporter(view, categories);
    else if (subTab === 'diagrams') await renderDiagrams(view, tests);
    else await renderRevision(view, tests, attempts, bookmarks);
  };

  /* ---------- 1. TEST LIBRARY WITH USER-EDITABLE EXAM CATEGORIES ---------- */
  async function renderLibrary(view, tests, attempts, categories) {
    const catTests = libCategory === 'all' ? tests : tests.filter((t) => (t.category || 'full') === libCategory);
    const activeCatObj = categories.find((c) => c.id === examFilter) || null;
    const q = libSearch.trim().toLowerCase();
    const filtered = catTests.filter((t) => {
      if (examFilter === 'UNCAT') {
        if (categories.some((c) => testMatchesCategory(t, c, categories))) return false;
      } else if (activeCatObj) {
        if (!testMatchesCategory(t, activeCatObj, categories)) return false;
      }
      if (q && !`${t.title} ${t.exam} ${t.subject} ${(t.sections || []).join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const attemptedTestIds = new Set(attempts.map((a) => a.testId));
    const prepPct = tests.length ? Math.round((attemptedTestIds.size / tests.length) * 100) : 0;

    const cacheStats = {};
    for (const t of filtered) {
      const req = extractRequiredImageKeys(t);
      const missing = req.length ? await getMissingImageKeys(t) : [];
      cacheStats[t.id] = { req: req.length, missing: missing.length };
    }

    const uncatCount = tests.filter((t) => !categories.some((c) => testMatchesCategory(t, c, categories))).length;

    view.innerHTML = `
      <!-- User-Editable Exam Categories Header -->
      <div class="section-head-row" style="margin-top:2px;">
        <h2 class="section-heading">Exam Categories</h2>
        <div style="display:flex; gap:6px; align-items:center;">
          ${examFilter !== 'ALL' ? `<button id="btn-clear-track" class="link-action-btn" type="button">Show All</button>` : ''}
          <button id="btn-add-exam-cat" class="btn btn-soft btn-xs" type="button">+ Add Category</button>
        </div>
      </div>

      <!-- Dynamic User-Managed Exam Track Cards -->
      ${!categories.length ? `
        <div class="card empty-state" style="padding:18px;">
          No exam categories yet. Tap <strong>+ Add Category</strong> to name your own exam tracks!
        </div>
      ` : `
        <div class="exam-tracks-stack">
          ${categories.map((cat) => {
            const count = tests.filter((t) => testMatchesCategory(t, cat, categories)).length;
            return `
              <div class="exam-track-card ${examFilter === cat.id ? 'is-selected' : ''}" data-track="${escapeHtml(cat.id)}" role="button" tabindex="0">
                <div class="exam-track-icon exam-track-icon--${escapeHtml(cat.color || 'blue')}" aria-hidden="true">
                  ${getCatIconSvg(cat.icon)}
                </div>
                <div class="exam-track-body">
                  <div class="exam-track-title">${escapeHtml(cat.name)}</div>
                  <div class="exam-track-sub">${escapeHtml(cat.subtitle || 'Exam Track')} · ${count} test(s)</div>
                </div>
                <button class="cat-edit-btn" data-edit-cat="${escapeHtml(cat.id)}" type="button" title="Rename / Edit Category" aria-label="Edit ${escapeHtml(cat.name)}">✎</button>
                <span class="chevron-arrow">›</span>
              </div>
            `;
          }).join('')}
          ${uncatCount > 0 ? `
            <div class="exam-track-card ${examFilter === 'UNCAT' ? 'is-selected' : ''}" data-track="UNCAT" role="button" tabindex="0">
              <div class="exam-track-icon exam-track-icon--slate" aria-hidden="true">${getCatIconSvg('books')}</div>
              <div class="exam-track-body">
                <div class="exam-track-title">Other / Unassigned</div>
                <div class="exam-track-sub">Tests not matched to a category · ${uncatCount} test(s)</div>
              </div>
              <span class="chevron-arrow">›</span>
            </div>
          ` : ''}
        </div>
      `}

      <!-- Quick Tools 3-Tile Row -->
      <div class="section-head-row" style="margin-top:14px;">
        <h2 class="section-heading">Quick Tools</h2>
      </div>
      <div class="quick-tools-grid">
        <button id="cat-full" class="quick-tool-tile ${libCategory === 'full' ? 'is-active' : ''}" type="button">
          <div class="quick-tool-icon quick-tool-icon--blue">▶</div>
          <div class="quick-tool-lbl">Full Mock<br/>Test</div>
        </button>
        <button id="cat-sub" class="quick-tool-tile ${libCategory === 'subject' ? 'is-active' : ''}" type="button">
          <div class="quick-tool-icon quick-tool-icon--red">🎯</div>
          <div class="quick-tool-lbl">Subject<br/>Drills</div>
        </button>
        <button id="btn-qt-revision" class="quick-tool-tile" type="button">
          <div class="quick-tool-icon quick-tool-icon--navy">🔖</div>
          <div class="quick-tool-lbl">Revision<br/>Set</div>
        </button>
      </div>

      <!-- Preparation Progress Card -->
      <div class="card prep-progress-card">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
          <div>
            <div style="font-size:0.86rem; font-weight:800; color:var(--text-primary);">✦ Your Preparation Progress</div>
            <div style="font-size:0.78rem; color:var(--text-secondary); margin-top:2px;">${prepPct}% Tests Practiced (${attemptedTestIds.size} of ${tests.length}) · ${attempts.length} attempt(s)</div>
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button id="btn-drive-import-test" class="btn btn-soft btn-xs" type="button">☁️ Load Test (Drive)</button>
            <button id="btn-load-fb-history" class="btn btn-soft btn-xs" type="button">🔄 History</button>
          </div>
        </div>
        <div class="goal-bar-track" style="margin-top:10px; height:9px;">
          <div class="goal-bar-fill prep-bar-fill" style="width:${Math.max(4, prepPct)}%;"></div>
        </div>
      </div>

      <!-- Search + Category Filter Dropdown -->
      <div class="card" style="padding:11px 12px;">
        <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
          <input id="lib-search" class="input" type="search" value="${escapeHtml(libSearch)}" placeholder="Filter tests by title, subject, or section..." style="flex:1; min-width:150px;" />
          <select id="ex-filter" class="select" style="width:auto; min-width:126px; padding:8px 10px;">
            <option value="ALL" ${examFilter === 'ALL' ? 'selected' : ''}>All Categories</option>
            ${categories.map((c) => `<option value="${escapeHtml(c.id)}" ${examFilter === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
            ${uncatCount > 0 ? `<option value="UNCAT" ${examFilter === 'UNCAT' ? 'selected' : ''}>Other / Unassigned</option>` : ''}
          </select>
        </div>
      </div>

      ${!filtered.length ? '<div class="card empty-state">No tests match this filter. Open <strong>AI Import</strong> to import a PYQ paper or tap <strong>Show All</strong>.</div>' : `
        <div class="tests-grid">
          ${filtered.map((t) => {
            const atts = attempts.filter((a) => a.testId === t.id);
            const best = atts.length ? Math.max(...atts.map((a) => a.percentage || 0)).toFixed(1) : null;
            const cs = cacheStats[t.id];
            const hasPdf = Boolean(t.pdfDriveLink || t.pdfDriveId);
            return `
              <div class="test-card" data-tid="${escapeHtml(t.id)}">
                <div>
                  <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                    <div style="display:flex; gap:5px; flex-wrap:wrap;">
                      <span class="badge">${escapeHtml(t.exam || 'General')}</span>
                      <span class="badge badge--navy">${escapeHtml(t.subject || 'General')}</span>
                    </div>
                    <div style="display:flex; gap:4px;">
                      <button class="btn btn-secondary btn-xs" data-act="edit-meta" type="button" title="Edit Test Details">✎</button>
                      ${hasPdf
                        ? '<button class="btn btn-soft btn-xs" data-act="dl-pdf" type="button" title="Download PYQ PDF">📄</button>'
                        : '<button class="btn btn-secondary btn-xs" data-act="attach-pdf" type="button" title="Attach PYQ PDF">+PDF</button>'}
                      <button class="btn btn-danger btn-xs" data-act="del" type="button">🗑️</button>
                    </div>
                  </div>
                  <h3 style="margin:8px 0 4px; font-size:0.96rem;">${escapeHtml(t.title)}</h3>
                  <div style="font-size:0.78rem; color:var(--text-secondary);">📝 ${(t.questions || []).length} Qs · ⏱️ ${t.durationMinutes || 60}m · 🎯 ${t.totalMarks || 0}M</div>
                  <div style="margin-top:6px; font-size:0.75rem; color:var(--text-muted);">
                    ${best ? `Best: <strong style="color:var(--green);">${best}%</strong> (${atts.length} tries)` : 'Not attempted'}
                    ${cs.req ? ` · ${cs.missing === 0 ? `<span class="badge badge--green">🖼️ ${cs.req} cached</span>` : `<span class="badge badge--amber">⚠️ ${cs.missing} missing</span>`}` : ''}
                  </div>
                </div>
                <div style="display:flex; gap:6px;">
                  <button class="btn btn-primary btn-sm" data-act="start" type="button" style="flex:1;">▶ ${atts.length ? 'Retake / Drill' : 'Start Exam'}</button>
                  <button class="btn btn-secondary btn-sm" data-act="imgs" type="button" title="Diagram Manager">🖼️</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}
    `;

    view.querySelector('#btn-add-exam-cat')?.addEventListener('click', () => openCategoryModal(null));
    view.querySelector('#btn-drive-import-test')?.addEventListener('click', () => {
      ctx.cloud.openDriveFilePicker({
        title: 'Load Test JSON from Google Drive',
        filterKind: 'json',
        multiple: false,
        async onPick([fileMeta]) {
          try {
            toast(`Downloading ${fileMeta.name}...`);
            const rawText = await ctx.cloud.downloadDriveText(fileMeta.id);
            parseTestJson(rawText);
            subTab = 'import';
            localStorage.setItem('jedidiah_exams_subtab_v1', 'import');
            toast(draft.parseError ? draft.parseError : `Loaded "${draft.parsedTest?.title || fileMeta.name}" from Drive!`, draft.parseError ? 'warn' : 'success');
            render();
          } catch (err) { toast(err?.message || 'Could not load test JSON from Drive', 'error'); }
        }
      });
    });
    view.querySelector('#btn-load-fb-history')?.addEventListener('click', async (e) => {
      const st = ctx.cloud.getStatus();
      if (!st.user) {
        localStorage.setItem('jedidiah_hub_subtab_v1', 'settings');
        localStorage.setItem('jedidiah_hub_settings_sec_v1', 'cloud');
        ctx.navigate('hub');
        return;
      }
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Loading...';
      await ctx.cloud.loadTestHistory();
      render();
    });
    view.querySelectorAll('[data-edit-cat]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const cat = categories.find((c) => c.id === btn.dataset.editCat);
        if (cat) openCategoryModal(cat);
      });
    });
    view.querySelectorAll('[data-track]').forEach((b) => {
      b.addEventListener('click', () => {
        examFilter = examFilter === b.dataset.track ? 'ALL' : b.dataset.track;
        render();
      });
    });
    view.querySelector('#btn-clear-track')?.addEventListener('click', () => { examFilter = 'ALL'; render(); });
    view.querySelector('#cat-full')?.addEventListener('click', () => { libCategory = libCategory === 'full' ? 'all' : 'full'; render(); });
    view.querySelector('#cat-sub')?.addEventListener('click', () => { libCategory = libCategory === 'subject' ? 'all' : 'subject'; render(); });
    view.querySelector('#btn-qt-revision')?.addEventListener('click', () => { subTab = 'revision'; localStorage.setItem('jedidiah_exams_subtab_v1', 'revision'); render(); });
    view.querySelector('#ex-filter')?.addEventListener('change', (e) => { examFilter = e.target.value; render(); });
    view.querySelector('#lib-search')?.addEventListener('input', (e) => {
      libSearch = e.target.value;
      render().then(() => {
        const next = container.querySelector('#lib-search');
        if (next) { next.focus(); next.setSelectionRange(next.value.length, next.value.length); }
      });
    });

    view.querySelectorAll('.test-card').forEach((card) => {
      const tid = card.dataset.tid;
      const test = tests.find((x) => x.id === tid);
      if (!test) return;

      card.querySelector('[data-act="edit-meta"]')?.addEventListener('click', () => openEditTestCategoryModal(test));
      card.querySelector('[data-act="start"]')?.addEventListener('click', () => openTestLaunchFlow(tid, ctx));
      card.querySelector('[data-act="imgs"]')?.addEventListener('click', () => { diagTestId = tid; subTab = 'diagrams'; render(); });
      card.querySelector('[data-act="dl-pdf"]')?.addEventListener('click', async () => {
        if (test.pdfDriveId && ctx.cloud.isDriveConnected()) {
          try {
            toast('Fetching PYQ PDF from Drive...');
            const blob = await ctx.cloud.downloadDriveBlob(test.pdfDriveId);
            await ctx.nativeBridge.exportFile(`${test.title.replace(/[^a-z0-9]+/gi, '_')}.pdf`, blob, 'application/pdf');
            return;
          } catch (err) { toast(err.message, 'warn'); }
        }
        if (test.pdfDriveLink) window.open(test.pdfDriveLink, '_blank', 'noopener');
      });
      card.querySelector('[data-act="attach-pdf"]')?.addEventListener('click', () => openAttachPdfModal(test));
      card.querySelector('[data-act="del"]')?.addEventListener('click', async () => {
        if (!await confirmDialog('Delete Test', `Delete "${test.title}" and clear its cached diagrams?`)) return;
        const tomb = { ...test, deleted: true, updatedAt: Date.now() };
        await ctx.db.put(ctx.STORES.TESTS, tomb);
        await ctx.db.deleteTestDiagrams(tid);
        window.dispatchEvent(new CustomEvent('jedidiah:cloud-push', { detail: { store: ctx.STORES.TESTS, col: 'tests', record: tomb } }));
        toast('Test deleted');
        render();
      });
    });
  }

  function openAttachPdfModal(test) {
    openModal(`
      <div class="modal-head"><h3>Attach PYQ PDF — ${escapeHtml(test.title)}</h3><button id="ap-x" class="btn btn-secondary btn-xs" type="button">✕</button></div>
      <div class="form-group">
        <label class="form-label">Pick Existing PDF from Google Drive</label>
        <button id="ap-pick-drive" class="btn btn-soft btn-sm" type="button" style="width:100%;">☁️ Browse Google Drive for PDF</button>
      </div>
      <div class="form-group">
        <label class="form-label">Or Upload Local PDF to Drive</label>
        <input id="ap-file" class="input" type="file" accept="application/pdf" />
      </div>
      <div class="form-group">
        <label class="form-label">Or Paste Google Drive Share Link</label>
        <input id="ap-link" class="input" type="url" value="${escapeHtml(test.pdfDriveLink || '')}" placeholder="https://drive.google.com/file/d/..." />
      </div>
      <div class="modal-actions">
        <button id="ap-cancel" class="btn btn-secondary btn-sm" type="button">Cancel</button>
        <button id="ap-save" class="btn btn-primary btn-sm" type="button">Save PDF</button>
      </div>
    `, {
      onMount(sheet, close) {
        sheet.querySelector('#ap-x').addEventListener('click', close);
        sheet.querySelector('#ap-pick-drive')?.addEventListener('click', () => {
          close();
          ctx.cloud.openDriveFilePicker({
            title: 'Select PYQ Master PDF from Drive',
            filterKind: 'pdf',
            multiple: false,
            async onPick([fileMeta]) {
              test.pdfDriveId = fileMeta.id;
              test.pdfDriveLink = fileMeta.webViewLink || `https://drive.google.com/file/d/${fileMeta.id}/view`;
              const saved = await ctx.db.put(ctx.STORES.TESTS, test);
              window.dispatchEvent(new CustomEvent('jedidiah:cloud-push', { detail: { store: ctx.STORES.TESTS, col: 'tests', record: saved } }));
              toast(`Attached Drive PDF: ${fileMeta.name}`, 'success');
              render();
            }
          });
        });
        sheet.querySelector('#ap-cancel').addEventListener('click', close);
        sheet.querySelector('#ap-save').addEventListener('click', async () => {
          const f = sheet.querySelector('#ap-file').files?.[0];
          const link = sheet.querySelector('#ap-link').value.trim();
          try {
            if (f) {
              if (!ctx.cloud.isDriveConnected()) await ctx.cloud.signInGoogleWithDrive();
              const up = await ctx.cloud.uploadDriveFile(f, `${test.title.replace(/[^a-z0-9]+/gi, '_')}.pdf`, 'application/pdf');
              test.pdfDriveId = up.id;
              test.pdfDriveLink = up.webViewLink || `https://drive.google.com/file/d/${up.id}/view`;
            } else if (link) {
              test.pdfDriveLink = link;
              const extracted = ctx.cloud.extractDriveFileId(link);
              if (extracted) test.pdfDriveId = extracted;
            }
            await ctx.db.put(ctx.STORES.TESTS, test);
            window.dispatchEvent(new CustomEvent('jedidiah:cloud-push', { detail: { store: ctx.STORES.TESTS, col: 'tests', record: test } }));
            close();
            toast('PDF attached!', 'success');
            render();
          } catch (err) { toast(err.message, 'error'); }
        });
      }
    });
  }

  /* ---------- 2. AI PROMPT STUDIO & TEST IMPORTER ---------- */
  function renderImporter(view, categories = []) {
    const pt = draft.parsedTest;
    const rules = Object.values(draft.markingRules);
    const reqKeys = pt ? extractRequiredImageKeys(pt) : [];
    const matched = reqKeys.filter((k) => draft.stagedImages.has(k)).length;
    const activeSaveCatId =
      draft.selectedCategoryId ||
      (pt && pt.examCategoryId) ||
      (pt && categories.find((c) => testMatchesCategory(pt, c, categories))?.id) ||
      (categories[0]?.id || 'UNCAT');

    view.innerHTML = `
      <div class="card" style="background:linear-gradient(135deg, rgba(37,99,235,0.08), rgba(15,138,95,0.07));">
        <div class="card-header" style="margin-bottom:6px;">
          <div>
            <h2 class="card-title">📦 Quick Test Bundle Loader</h2>
            <div style="font-size:0.74rem; color:var(--text-secondary);">Pick your Questions .json, coordinates.json, diagrams .zip &amp; PDF together in 1 tap (Android picker includes Google Drive!)</div>
          </div>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <input type="file" id="imp-bundle-in" accept=".json,.txt,.zip,.pdf,image/*" multiple class="hidden" />
          <button class="btn btn-primary btn-xs" id="imp-bundle-btn" type="button">📦 Load Test Bundle (Device / Drive)</button>
          <button class="btn btn-soft btn-xs" id="imp-drive-bundle-btn" type="button">☁️ Pick Bundle from Vault</button>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">RICECO AI Prompts</h2>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button class="btn btn-soft btn-xs" id="imp-sample" type="button">✨ Load Sample GATE Test</button>
            <button class="btn btn-secondary btn-xs" id="imp-reset" type="button">↺ Reset</button>
          </div>
        </div>
        <div class="grid-2">
          <div>
            <div style="display:flex; justify-content:space-between; margin-bottom:6px;"><strong style="font-size:0.84rem;">Prompt 1 (Questions JSON)</strong><button class="btn btn-primary btn-xs" id="cp-p1" type="button">Copy</button></div>
            <div class="prompt-box">${escapeHtml(PROMPT_1_JSON)}</div>
          </div>
          <div>
            <div style="display:flex; justify-content:space-between; margin-bottom:6px;"><strong style="font-size:0.84rem;">Prompt 2 (ZIP + Coordinates)</strong><button class="btn btn-navy btn-xs" id="cp-p2" type="button">Copy</button></div>
            <div class="prompt-box">${escapeHtml(PROMPT_2_CROP)}</div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">1. Questions JSON</h2>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <input type="file" id="imp-json-file" accept=".json,.txt" class="hidden" />
            <button class="btn btn-soft btn-xs" id="imp-drive-json" type="button">☁️ Drive .json</button>
            <button class="btn btn-secondary btn-xs" id="imp-pick-json" type="button">📄 Local .json</button>
            <button class="btn btn-primary btn-xs" id="imp-parse" type="button">Parse</button>
          </div>
        </div>
        <textarea id="imp-json" class="textarea mono" rows="6" placeholder="Paste Prompt 1 JSON here (markdown fences auto-stripped)...">${escapeHtml(draft.rawJson)}</textarea>
        ${draft.parseError ? `<div class="badge badge--danger" style="margin-top:8px;">${escapeHtml(draft.parseError)}</div>` : ''}
        ${pt ? `
          <div style="margin-top:8px;"><span class="badge badge--green">✓ ${pt.questions.length} Qs · ${rules.length} rule group(s) · ${reqKeys.length} image slot(s)</span></div>
          <div class="form-row" style="margin-top:10px;">
            <div><label class="form-label">Title</label><input id="m-title" class="input" value="${escapeHtml(pt.title)}" /></div>
            <div><label class="form-label">Subject</label><input id="m-sub" class="input" value="${escapeHtml(pt.subject)}" /></div>
          </div>
          <div class="form-row" style="margin-top:8px;">
            <div>
              <label class="form-label">Test Format</label>
              <select id="m-cat" class="select">
                <option value="full" ${pt.category === 'full' ? 'selected' : ''}>Full Mock</option>
                <option value="subject" ${pt.category === 'subject' ? 'selected' : ''}>Subject Drill</option>
              </select>
            </div>
            <div>
              <label class="form-label">Duration (min)</label>
              <input id="m-dur" class="input" type="number" min="5" max="360" value="${pt.duration_minutes}" />
            </div>
          </div>
        ` : ''}
      </div>

      ${pt ? `
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">2. Section × Format Marking Scheme</h2>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button class="btn btn-soft btn-xs" id="preset-gate" type="button">GATE (1M/2M)</button>
              <button class="btn btn-soft btn-xs" id="preset-ese" type="button">UPSC ESE (+2/-0.67)</button>
              <button class="btn btn-secondary btn-xs" id="preset-noneg" type="button">Zero Negative</button>
            </div>
          </div>
          <div class="table-wrap"><table><thead><tr><th>Section</th><th>Type</th><th>Tier</th><th>Qs</th><th>+ Marks</th><th>− Neg</th></tr></thead><tbody>
            ${rules.map((r) => `<tr><td>${escapeHtml(r.section)}</td><td>${r.type}</td><td>${escapeHtml(r.marksGroup)}</td><td>${r.count}</td><td><input class="input r-pos" data-k="${escapeHtml(r.key)}" type="number" step="0.25" value="${r.pos}" style="width:76px; padding:5px 7px;" /></td><td><input class="input r-neg" data-k="${escapeHtml(r.key)}" type="number" step="0.01" value="${r.neg}" style="width:76px; padding:5px 7px;" /></td></tr>`).join('')}
          </tbody></table></div>
        </div>
      ` : ''}

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">3. Diagrams (.zip / WebP)</h2>
            <span class="badge">${draft.stagedImages.size} staged · ${matched}/${reqKeys.length} matched</span>
          </div>
          <div class="dropzone" id="imp-img-drop"><input type="file" id="imp-img-in" accept=".zip,image/*" multiple class="hidden" />Drop zoraph_diagrams.zip or PNG/WebP images here</div>
          <div style="display:flex; gap:6px; margin-top:8px; flex-wrap:wrap;">
            <button class="btn btn-soft btn-xs" id="imp-drive-imgs" type="button">☁️ Diagrams from Drive</button>
            <button class="btn btn-soft btn-xs" id="imp-drive-coords" type="button">☁️ Coords from Drive</button>
            <input type="file" id="imp-coord-in" accept=".json,.txt" class="hidden" />
            <button class="btn btn-secondary btn-xs" id="imp-coord-btn" type="button">📐 ${draft.coordinates ? `Coords (${Object.keys(draft.coordinates).length})` : 'Local Coords'}</button>
            ${draft.coordinates ? '<button class="btn btn-danger btn-xs" id="imp-rm-coords" type="button">Remove Coords</button>' : ''}
            ${draft.stagedImages.size ? '<button class="btn btn-danger btn-xs" id="imp-clr-imgs" type="button">Clear Images</button>' : ''}
          </div>
        </div>
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">4. Master PDF (Optional)</h2>
            <button class="btn btn-soft btn-xs" id="imp-drive-pdf" type="button">☁️ Pick PDF from Drive</button>
          </div>
          <div class="dropzone" id="imp-pdf-drop"><input type="file" id="imp-pdf-in" accept="application/pdf" class="hidden" />${draft.pdfFile ? `📄 ${escapeHtml(draft.pdfFile.name)} (${formatBytes(draft.pdfFile.size)})` : draft.drivePdfId ? `☁️ Drive PDF: ${escapeHtml(draft.drivePdfName || 'Linked PDF')}` : 'Drop or click to attach local PYQ PDF'}</div>
          <input id="imp-pdf-url" class="input" style="margin-top:8px;" value="${escapeHtml(draft.drivePdfUrl)}" placeholder="Or paste Google Drive share link" />
          ${(draft.pdfFile || draft.drivePdfId || ctx.cloud.extractDriveFileId(draft.drivePdfUrl)) && draft.coordinates ? `
            <div style="margin-top:8px; display:flex; justify-content:space-between; align-items:center; gap:8px; padding:8px 10px; border-radius:9px; background:var(--royal-100);">
              <span style="font-size:0.78rem; font-weight:700;">${draft.pdfFile ? 'Local PDF' : 'Drive PDF'} + Coords ready!</span>
              <button class="btn btn-primary btn-xs" id="imp-autocrop" type="button">✂️ Auto-Crop Now</button>
            </div>
          ` : ''}
        </div>
      </div>

      <div class="card">
        <div class="card-header" style="margin-bottom:10px;">
          <h2 class="card-title">5. Choose Exam Category &amp; Save</h2>
        </div>
        <div class="form-group" style="margin-bottom:12px;">
          <label class="form-label" for="imp-save-cat">Which Exam Category does this test belong to?</label>
          <div style="display:flex; gap:8px; align-items:center;">
            <select id="imp-save-cat" class="select" style="flex:1;">
              ${categories.map((c) => `<option value="${escapeHtml(c.id)}" ${activeSaveCatId === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
              <option value="UNCAT" ${activeSaveCatId === 'UNCAT' ? 'selected' : ''}>Other / Unassigned</option>
            </select>
            <button class="btn btn-soft btn-sm" id="imp-new-cat" type="button" style="white-space:nowrap;">+ New</button>
          </div>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
          <span id="imp-prog" style="font-size:0.84rem; color:var(--royal-600); font-weight:700;"></span>
          <button class="btn btn-success" id="imp-save" type="button" ${pt ? '' : 'disabled'} style="min-width:210px;">💾 Save Test to IndexedDB</button>
        </div>
      </div>
    `;

    const ingestBundleFiles = async (fileList = []) => {
      const imgOrZipFiles = [];
      let loadedQuestions = false;
      let loadedCoords = 0;
      let loadedPdf = false;

      for (const f of fileList) {
        const lower = (f.name || '').toLowerCase();
        if (lower.endsWith('.pdf') || f.type === 'application/pdf') {
          draft.pdfFile = f;
          loadedPdf = true;
        } else if (lower.endsWith('.zip') || f.type.startsWith('image/') || /\.(png|jpe?g|webp|svg)$/i.test(lower)) {
          imgOrZipFiles.push(f);
        } else if (lower.endsWith('.json') || lower.endsWith('.txt')) {
          try {
            const raw = (await f.text()).trim();
            const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
            const parsed = JSON.parse(fence ? fence[1] : raw);
            if (Array.isArray(parsed) || Array.isArray(parsed?.questions)) {
              parseTestJson(raw);
              loadedQuestions = !draft.parseError;
            } else if (parsed && typeof parsed === 'object') {
              draft.coordinates = parsed;
              draft.coordsName = f.name;
              loadedCoords = Object.keys(parsed).length;
            }
          } catch (_) {}
        }
      }
      const stagedCount = imgOrZipFiles.length ? await stageFiles(imgOrZipFiles) : 0;
      const summary = [];
      if (loadedQuestions) summary.push(`${draft.parsedTest?.questions?.length || 0} Qs`);
      if (loadedCoords) summary.push(`${loadedCoords} coords`);
      if (stagedCount) summary.push(`${stagedCount} diagram(s)`);
      if (loadedPdf) summary.push('PDF');
      toast(summary.length ? `Bundle loaded: ${summary.join(' · ')}` : 'No supported test files recognized.', summary.length ? 'success' : 'warn', 3600);
      render();
    };

    const bundleIn = view.querySelector('#imp-bundle-in');
    view.querySelector('#imp-bundle-btn')?.addEventListener('click', () => bundleIn?.click());
    bundleIn?.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      if (files.length) await ingestBundleFiles(files);
      bundleIn.value = '';
    });
    view.querySelector('#imp-drive-bundle-btn')?.addEventListener('click', () => {
      ctx.cloud.openDriveFilePicker({
        title: 'Select Test Bundle Files from Drive Vault',
        filterKind: 'all',
        multiple: true,
        async onPick(files) {
          try {
            toast(`Downloading ${files.length} file(s) from Drive...`);
            const downloaded = [];
            for (const fm of files) {
              downloaded.push(await ctx.cloud.downloadDriveFile(fm.id, fm.name, fm.mimeType));
            }
            await ingestBundleFiles(downloaded);
          } catch (err) { toast(err?.message || 'Drive bundle download failed', 'error'); }
        }
      });
    });

    view.querySelector('#cp-p1')?.addEventListener('click', () => copyText(PROMPT_1_JSON, 'Prompt 1 copied!'));
    view.querySelector('#cp-p2')?.addEventListener('click', () => copyText(PROMPT_2_CROP, 'Prompt 2 copied!'));
    view.querySelector('#imp-sample')?.addEventListener('click', () => { parseTestJson(buildSampleTestJson()); render(); });
    view.querySelector('#imp-reset')?.addEventListener('click', () => {
      draft.stagedImages.forEach((v) => v.previewUrl && URL.revokeObjectURL(v.previewUrl));
      draft.rawJson = ''; draft.parsedTest = null; draft.parseError = ''; draft.markingRules = {};
      draft.stagedImages.clear(); draft.coordinates = null; draft.pdfFile = null; draft.drivePdfId = ''; draft.drivePdfName = ''; draft.drivePdfUrl = ''; draft.selectedCategoryId = '';
      render();
    });

    const jsonFileIn = view.querySelector('#imp-json-file');
    view.querySelector('#imp-pick-json')?.addEventListener('click', () => jsonFileIn.click());
    view.querySelector('#imp-drive-json')?.addEventListener('click', () => {
      ctx.cloud.openDriveFilePicker({
        title: 'Load Questions JSON from Drive',
        filterKind: 'json',
        multiple: false,
        async onPick([fileMeta]) {
          try {
            toast(`Downloading ${fileMeta.name}...`);
            const raw = await ctx.cloud.downloadDriveText(fileMeta.id);
            parseTestJson(raw);
            toast(draft.parseError ? draft.parseError : `Loaded ${draft.parsedTest?.questions?.length || 0} Qs from Drive!`, draft.parseError ? 'warn' : 'success');
            render();
          } catch (err) { toast(err?.message || 'Drive JSON load failed', 'error'); }
        }
      });
    });
    jsonFileIn?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      parseTestJson(await f.text());
      render();
    });
    view.querySelector('#imp-parse')?.addEventListener('click', () => { parseTestJson(view.querySelector('#imp-json').value); render(); });

    if (pt) {
      view.querySelector('#m-title')?.addEventListener('input', (e) => { pt.title = e.target.value; });

      view.querySelector('#m-sub')?.addEventListener('input', (e) => { pt.subject = e.target.value; });
      view.querySelector('#m-cat')?.addEventListener('change', (e) => { pt.category = e.target.value; });
      view.querySelector('#m-dur')?.addEventListener('input', (e) => { pt.duration_minutes = Number(e.target.value) || 60; });
      view.querySelectorAll('.r-pos').forEach((inp) => inp.addEventListener('input', () => { if (draft.markingRules[inp.dataset.k]) draft.markingRules[inp.dataset.k].pos = Number(inp.value) || 0; }));
      view.querySelectorAll('.r-neg').forEach((inp) => inp.addEventListener('input', () => { if (draft.markingRules[inp.dataset.k]) draft.markingRules[inp.dataset.k].neg = Number(inp.value) || 0; }));
      view.querySelector('#preset-gate')?.addEventListener('click', () => {
        Object.values(draft.markingRules).forEach((r) => {
          const is2 = /2/i.test(r.marksGroup);
          r.pos = is2 ? 2 : 1;
          r.neg = r.type === 'MCQ' ? (is2 ? 0.67 : 0.33) : 0;
        });
        render();
      });
      view.querySelector('#preset-ese')?.addEventListener('click', () => {
        Object.values(draft.markingRules).forEach((r) => { r.pos = 2; r.neg = r.type === 'MCQ' ? 0.67 : 0; });
        render();
      });
      view.querySelector('#preset-noneg')?.addEventListener('click', () => {
        Object.values(draft.markingRules).forEach((r) => { r.neg = 0; });
        render();
      });
    }

    const imgDrop = view.querySelector('#imp-img-drop');
    const imgIn = view.querySelector('#imp-img-in');
    imgDrop?.addEventListener('click', () => imgIn.click());
    imgDrop?.addEventListener('dragover', (e) => { e.preventDefault(); imgDrop.classList.add('dragover'); });
    imgDrop?.addEventListener('dragleave', () => imgDrop.classList.remove('dragover'));
    imgDrop?.addEventListener('drop', async (e) => {
      e.preventDefault(); imgDrop.classList.remove('dragover');
      const n = await stageFiles(Array.from(e.dataTransfer.files || []));
      if (n) toast(`Staged ${n} image(s)`, 'success');
      render();
    });
    imgIn?.addEventListener('change', async (e) => {
      const n = await stageFiles(Array.from(e.target.files || []));
      if (n) toast(`Staged ${n} image(s)`, 'success');
      render();
    });

    const coordIn = view.querySelector('#imp-coord-in');
    view.querySelector('#imp-coord-btn')?.addEventListener('click', () => coordIn.click());
    view.querySelector('#imp-drive-imgs')?.addEventListener('click', () => {
      ctx.cloud.openDriveFilePicker({
        title: 'Load Diagrams (.zip / Images) from Drive',
        filterKind: 'diagrams',
        multiple: true,
        async onPick(files) {
          try {
            toast(`Downloading ${files.length} item(s) from Drive...`);
            const fetched = [];
            for (const fm of files) {
              fetched.push(await ctx.cloud.downloadDriveFile(fm.id, fm.name, fm.mimeType));
            }
            const n = await stageFiles(fetched);
            toast(n ? `Staged ${n} diagram(s) from Drive!` : 'No supported images found in selection.', n ? 'success' : 'warn');
            render();
          } catch (err) { toast(err?.message || 'Drive diagram download failed', 'error'); }
        }
      });
    });
    view.querySelector('#imp-drive-coords')?.addEventListener('click', () => {
      ctx.cloud.openDriveFilePicker({
        title: 'Load coordinates.json from Drive',
        filterKind: 'json',
        multiple: false,
        async onPick([fileMeta]) {
          try {
            toast(`Downloading ${fileMeta.name}...`);
            const raw = (await ctx.cloud.downloadDriveText(fileMeta.id)).trim();
            const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
            draft.coordinates = JSON.parse(fence ? fence[1] : raw);
            draft.coordsName = fileMeta.name;
            toast(`Loaded ${Object.keys(draft.coordinates).length} coordinates from Drive!`, 'success');
            render();
          } catch (err) { toast(`Invalid Drive coordinates: ${err.message}`, 'error'); }
        }
      });
    });
    view.querySelector('#imp-drive-pdf')?.addEventListener('click', () => {
      ctx.cloud.openDriveFilePicker({
        title: 'Pick Master PYQ PDF from Drive',
        filterKind: 'pdf',
        multiple: false,
        async onPick([fileMeta]) {
          draft.pdfFile = null;
          draft.drivePdfId = fileMeta.id;
          draft.drivePdfName = fileMeta.name;
          draft.drivePdfUrl = fileMeta.webViewLink || `https://drive.google.com/file/d/${fileMeta.id}/view`;
          toast(`Linked Drive PDF: ${fileMeta.name}`, 'success');
          render();
        }
      });
    });
    coordIn?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const raw = (await f.text()).trim();
        const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
        draft.coordinates = JSON.parse(fence ? fence[1] : raw);
        draft.coordsName = f.name;
        toast(`Loaded ${Object.keys(draft.coordinates).length} coordinates`, 'success');
        render();
      } catch (err) { toast(`Invalid coordinates: ${err.message}`, 'error'); }
    });
    view.querySelector('#imp-rm-coords')?.addEventListener('click', () => { draft.coordinates = null; render(); });
    view.querySelector('#imp-clr-imgs')?.addEventListener('click', () => {
      draft.stagedImages.forEach((v) => v.previewUrl && URL.revokeObjectURL(v.previewUrl));
      draft.stagedImages.clear();
      render();
    });

    const pdfDrop = view.querySelector('#imp-pdf-drop');
    const pdfIn = view.querySelector('#imp-pdf-in');
    pdfDrop?.addEventListener('click', () => pdfIn.click());
    pdfDrop?.addEventListener('dragover', (e) => { e.preventDefault(); pdfDrop.classList.add('dragover'); });
    pdfDrop?.addEventListener('dragleave', () => pdfDrop.classList.remove('dragover'));
    pdfDrop?.addEventListener('drop', (e) => {
      e.preventDefault(); pdfDrop.classList.remove('dragover');
      const f = e.dataTransfer.files?.[0];
      if (f && f.name.toLowerCase().endsWith('.pdf')) { draft.pdfFile = f; render(); }
    });
    pdfIn?.addEventListener('change', (e) => { draft.pdfFile = e.target.files?.[0] || null; render(); });
    view.querySelector('#imp-pdf-url')?.addEventListener('input', (e) => {
      const hadId = Boolean(draft.drivePdfId);
      draft.drivePdfUrl = e.target.value.trim();
      const extracted = ctx.cloud.extractDriveFileId(draft.drivePdfUrl);
      draft.drivePdfId = extracted || '';
      if (!hadId && extracted && draft.coordinates) {
        render().then(() => {
          const inp = container.querySelector('#imp-pdf-url');
          if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
        });
      }
    });

    view.querySelector('#imp-autocrop')?.addEventListener('click', async () => {
      const tempId = '__staging_crop__';
      try {
        let pdfBuf = null;
        if (draft.pdfFile) {
          toast('Auto-cropping diagrams from local PDF...');
          pdfBuf = await draft.pdfFile.arrayBuffer();
        } else {
          const fid = draft.drivePdfId || ctx.cloud.extractDriveFileId(draft.drivePdfUrl);
          if (!fid) return toast('Attach a local or Google Drive PDF first.', 'warn');
          if (!ctx.cloud.isDriveConnected()) await ctx.cloud.signInGoogleWithDrive();
          toast('Downloading PDF from Drive & auto-cropping...');
          const blob = await ctx.cloud.downloadDriveBlob(fid);
          pdfBuf = await blob.arrayBuffer();
        }
        const res = await autoCropPdfWithCoordinates(pdfBuf, draft.coordinates, tempId);
        const items = await ctx.db.getTestDiagrams(tempId);
        for (const it of items) {
          const prev = draft.stagedImages.get(it.key);
          if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
          draft.stagedImages.set(it.key, { blob: it.blob, previewUrl: URL.createObjectURL(it.blob) });
        }
        await ctx.db.deleteTestDiagrams(tempId);
        toast(`Auto-cropped ${res.cropped}/${res.total} diagrams!`, 'success');
        render();
      } catch (err) { toast(`Auto-crop failed: ${err.message}`, 'error'); }
    });


    const saveCatSel = view.querySelector('#imp-save-cat');
    saveCatSel?.addEventListener('change', (e) => {
      draft.selectedCategoryId = e.target.value;
      if (draft.parsedTest) {
        draft.parsedTest.examCategoryId = e.target.value;
        const matchedCat = categories.find((c) => c.id === e.target.value);
        draft.parsedTest.exam = matchedCat ? matchedCat.name : 'Unassigned';
      }
    });
    view.querySelector('#imp-new-cat')?.addEventListener('click', () => openCategoryModal(null, { selectForImport: true }));

    view.querySelector('#imp-save')?.addEventListener('click', async (e) => {
      if (!draft.parsedTest) return;
      const saveBtn = e.currentTarget;
      if (saveBtn.disabled) return;
      saveBtn.disabled = true;
      const prog = view.querySelector('#imp-prog');
      try {
        const testId = ctx.db.uid('test');
        prog.textContent = 'Caching WebP diagrams...';
        for (const [key, item] of draft.stagedImages.entries()) {
          await ctx.db.putDiagram(testId, key, item.blob);
        }
        let pdfDriveId = draft.drivePdfId || ctx.cloud.extractDriveFileId(draft.drivePdfUrl) || '';
        let pdfDriveLink = draft.drivePdfUrl || (pdfDriveId ? `https://drive.google.com/file/d/${pdfDriveId}/view` : '');
        if (draft.pdfFile && ctx.cloud.isDriveConnected()) {
          prog.textContent = 'Uploading PDF to Drive...';
          try {
            const up = await ctx.cloud.uploadDriveFile(draft.pdfFile, `${draft.parsedTest.title}.pdf`, 'application/pdf');
            pdfDriveId = up.id;
            pdfDriveLink = up.webViewLink || pdfDriveLink;
          } catch (upErr) {
            toast(`Test saved locally; Drive PDF upload skipped (${upErr.message})`, 'warn', 3800);
          }
        }
        const sections = Array.from(new Set(draft.parsedTest.questions.map((q) => q.section)));
        const totalMarks = draft.parsedTest.questions.reduce((s, q) => s + Number(draft.markingRules[getMarkingRuleKey(q)]?.pos ?? 1), 0);
        const chosenCatId = view.querySelector('#imp-save-cat')?.value || draft.selectedCategoryId || draft.parsedTest.examCategoryId || 'UNCAT';
        const chosenCatObj = categories.find((c) => c.id === chosenCatId);
        const testDoc = {
          id: testId,
          title: draft.parsedTest.title.trim(),
          examCategoryId: chosenCatId,
          exam: chosenCatObj ? chosenCatObj.name : (draft.parsedTest.exam.trim() || 'Unassigned'),
          category: draft.parsedTest.category,
          subject: draft.parsedTest.subject.trim(),
          durationMinutes: Number(draft.parsedTest.duration_minutes) || 60,
          sections,
          totalMarks: Number(totalMarks.toFixed(2)),
          markingRules: draft.markingRules,
          questions: draft.parsedTest.questions,
          coordinates: draft.coordinates || null,
          pdfDriveId,
          pdfDriveLink,
          createdAt: Date.now()
        };
        const savedDoc = await ctx.db.put(ctx.STORES.TESTS, testDoc);
        await ctx.db.logActivity('📥', `Imported: ${savedDoc.title}`, 'purple');
        window.dispatchEvent(new CustomEvent('jedidiah:cloud-push', { detail: { store: ctx.STORES.TESTS, col: 'tests', record: savedDoc } }));
        draft.stagedImages.forEach((v) => v.previewUrl && URL.revokeObjectURL(v.previewUrl));
        draft.rawJson = ''; draft.parsedTest = null; draft.stagedImages.clear(); draft.coordinates = null; draft.pdfFile = null; draft.drivePdfId = ''; draft.drivePdfName = ''; draft.drivePdfUrl = ''; draft.selectedCategoryId = '';
        toast(`Saved under ${chosenCatObj ? chosenCatObj.name : 'Other / Unassigned'}!`, 'success');
        subTab = 'library';
        render();
      } catch (err) {
        prog.textContent = '';
        saveBtn.disabled = false;
        toast(`Save failed: ${err?.message || err}`, 'error');
      }
    });
  }

  /* ---------- 3. DIAGRAM MANAGER ---------- */
  async function renderDiagrams(view, tests) {
    if (!tests.length) { view.innerHTML = '<div class="card empty-state">Import a test first to manage diagrams.</div>'; return; }
    const test = tests.find((t) => t.id === diagTestId) || tests[0];
    diagTestId = test.id;
    const reqKeys = extractRequiredImageKeys(test);
    const cached = await ctx.db.getTestDiagrams(test.id);
    const cachedMap = new Map(cached.map((c) => [c.key, c]));
    const allKeys = Array.from(new Set([...reqKeys, ...cached.map((c) => c.key)]));
    const urls = {};
    for (const c of cached) { const u = URL.createObjectURL(c.blob); tempUrls.push(u); urls[c.key] = u; }

    view.innerHTML = `
      <div class="card">
        <div class="card-header">
          <select id="dm-test" class="select" style="width:auto; min-width:210px; flex:1;">${tests.map((t) => `<option value="${escapeHtml(t.id)}" ${t.id === test.id ? 'selected' : ''}>${escapeHtml(t.title)}</option>`).join('')}</select>
          <span class="badge">${cached.length} cached · ${formatBytes(cached.reduce((s, x) => s + (x.size || 0), 0))}</span>
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:12px;">
          <input type="file" id="dm-bulk-in" accept=".zip,image/*" multiple class="hidden" />
          <button class="btn btn-primary btn-xs" id="dm-bulk" type="button">🗜️ Local .zip / Imgs</button>
          <button class="btn btn-soft btn-xs" id="dm-drive-imgs" type="button">☁️ Diagrams (Drive)</button>
          <input type="file" id="dm-coords-in" accept=".json,.txt" class="hidden" />
          <button class="btn btn-secondary btn-xs" id="dm-coords" type="button">📐 Local Coords</button>
          <button class="btn btn-soft btn-xs" id="dm-drive-coords" type="button">☁️ Coords (Drive)</button>
          ${test.coordinates && Object.keys(test.coordinates).length ? '<button class="btn btn-navy btn-xs" id="dm-drive-autocrop" type="button">✂️ Auto-Crop (Drive PDF)</button>' : ''}
          ${cached.length ? '<button class="btn btn-soft btn-xs" id="dm-exp-zip" type="button">⬇ Export .zip</button>' : ''}
          <div style="display:flex; gap:4px; margin-left:auto;">
            <input id="dm-custom-k" class="input" placeholder="Custom key (e.g. q5_optA)" style="width:155px; padding:4px 8px; font-size:0.78rem;" />
            <button class="btn btn-secondary btn-xs" id="dm-arm-k" type="button">+ Arm</button>
          </div>
        </div>
        <input type="file" id="dm-single-in" accept="image/*" class="hidden" />
        <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(185px, 1fr)); gap:12px;">
          ${allKeys.map((k) => {
            const rec = cachedMap.get(k);
            return `
              <div class="card" style="margin:0; padding:10px; border-color:${pasteSlotKey === k ? 'var(--royal-600)' : 'var(--border)'}; cursor:pointer;" data-k="${escapeHtml(k)}">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
                  <span class="mono" style="font-size:0.76rem; font-weight:700;">${escapeHtml(k)}</span>
                  <span class="badge ${rec ? 'badge--green' : 'badge--amber'}" style="font-size:0.65rem;">${rec ? formatBytes(rec.size) : 'Missing'}</span>
                </div>
                <div style="height:105px; background:#FFF; border-radius:8px; display:grid; place-items:center; overflow:hidden; margin-bottom:8px;">
                  ${rec ? `<img src="${urls[k]}" style="max-width:100%; max-height:100%; object-fit:contain;" />` : '<span style="font-size:0.74rem; color:#64748B;">Click &amp; Ctrl+V</span>'}
                </div>
                <div style="display:flex; gap:4px;">
                  <button class="btn btn-secondary btn-xs dm-up" data-k="${escapeHtml(k)}" type="button" style="flex:1;">Upload</button>
                  ${rec ? `<button class="btn btn-danger btn-xs dm-del" data-k="${escapeHtml(k)}" type="button">✕</button>` : ''}
                </div>
              </div>
            `;
          }).join('') || '<div class="empty-state">No [IMG:key] slots in this test. Arm a custom key above or upload a ZIP.</div>'}
        </div>
      </div>
    `;

    view.querySelector('#dm-test')?.addEventListener('change', (e) => { diagTestId = e.target.value; pasteSlotKey = ''; render(); });
    const bulkIn = view.querySelector('#dm-bulk-in');
    view.querySelector('#dm-bulk')?.addEventListener('click', () => bulkIn.click());
    bulkIn?.addEventListener('change', async (e) => {
      const n = await ingestImagesToTestDB(test.id, Array.from(e.target.files || []), reqKeys);
      if (n) toast(`Cached ${n} image(s)`, 'success');
      render();
    });
    const coordsIn = view.querySelector('#dm-coords-in');
    view.querySelector('#dm-coords')?.addEventListener('click', () => coordsIn.click());
    coordsIn?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const raw = (await f.text()).trim();
        const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
        test.coordinates = JSON.parse(fence ? fence[1] : raw);
        const savedTest = await ctx.db.put(ctx.STORES.TESTS, test);
        window.dispatchEvent(new CustomEvent('jedidiah:cloud-push', { detail: { store: ctx.STORES.TESTS, col: 'tests', record: savedTest } }));
        toast(`Saved ${Object.keys(test.coordinates).length} coordinates`, 'success');
        render();
      } catch (err) { toast(err.message, 'error'); }
    });
    view.querySelector('#dm-drive-imgs')?.addEventListener('click', () => {
      ctx.cloud.openDriveFilePicker({
        title: `Load Diagrams from Drive — ${test.title}`,
        filterKind: 'diagrams',
        multiple: true,
        async onPick(files) {
          try {
            toast(`Downloading ${files.length} item(s) from Drive...`);
            const fetched = [];
            for (const fm of files) {
              fetched.push(await ctx.cloud.downloadDriveFile(fm.id, fm.name, fm.mimeType));
            }
            const n = await ingestImagesToTestDB(test.id, fetched, reqKeys);
            toast(n ? `Cached ${n} diagram(s) from Drive!` : 'No supported images found.', n ? 'success' : 'warn');
            render();
          } catch (err) { toast(err?.message || 'Drive diagram load failed', 'error'); }
        }
      });
    });
    view.querySelector('#dm-drive-coords')?.addEventListener('click', () => {
      ctx.cloud.openDriveFilePicker({
        title: `Load Coordinates from Drive — ${test.title}`,
        filterKind: 'json',
        multiple: false,
        async onPick([fileMeta]) {
          try {
            toast(`Downloading ${fileMeta.name}...`);
            const raw = (await ctx.cloud.downloadDriveText(fileMeta.id)).trim();
            const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
            test.coordinates = JSON.parse(fence ? fence[1] : raw);
            const savedTest = await ctx.db.put(ctx.STORES.TESTS, test);
            window.dispatchEvent(new CustomEvent('jedidiah:cloud-push', { detail: { store: ctx.STORES.TESTS, col: 'tests', record: savedTest } }));
            toast(`Saved ${Object.keys(test.coordinates).length} coordinates from Drive!`, 'success');
            render();
          } catch (err) { toast(err?.message || 'Invalid Drive coordinates JSON', 'error'); }
        }
      });
    });
    view.querySelector('#dm-drive-autocrop')?.addEventListener('click', async () => {
      const runCropWithId = async (fid) => {
        try {
          if (!ctx.cloud.isDriveConnected()) await ctx.cloud.signInGoogleWithDrive();
          toast('Downloading PDF from Drive & cropping diagrams...');
          const blob = await ctx.cloud.downloadDriveBlob(fid);
          const res = await autoCropPdfWithCoordinates(await blob.arrayBuffer(), test.coordinates, test.id);
          toast(`Auto-cropped & cached ${res.cropped}/${res.total} diagram(s)!`, 'success');
          render();
        } catch (err) { toast(err?.message || 'Drive auto-crop failed', 'error'); }
      };
      const existingId = test.pdfDriveId || ctx.cloud.extractDriveFileId(test.pdfDriveLink);
      if (existingId) {
        await runCropWithId(existingId);
      } else {
        ctx.cloud.openDriveFilePicker({
          title: 'Pick Master PDF from Drive to Auto-Crop',
          filterKind: 'pdf',
          multiple: false,
          async onPick([fileMeta]) {
            test.pdfDriveId = fileMeta.id;
            test.pdfDriveLink = fileMeta.webViewLink || `https://drive.google.com/file/d/${fileMeta.id}/view`;
            const savedTest = await ctx.db.put(ctx.STORES.TESTS, test);
            window.dispatchEvent(new CustomEvent('jedidiah:cloud-push', { detail: { store: ctx.STORES.TESTS, col: 'tests', record: savedTest } }));
            await runCropWithId(fileMeta.id);
          }
        });
      }
    });
    view.querySelector('#dm-exp-zip')?.addEventListener('click', async () => {
      if (!window.JSZip) return toast('JSZip not loaded', 'error');
      const zip = new window.JSZip();
      for (const it of cached) zip.file(`${it.key}.webp`, it.blob);
      const out = await zip.generateAsync({ type: 'blob' });
      await ctx.nativeBridge.exportFile(`${test.title.replace(/[^a-z0-9]+/gi, '_')}_diagrams.zip`, out, 'application/zip');
    });
    view.querySelector('#dm-arm-k')?.addEventListener('click', () => {
      const k = view.querySelector('#dm-custom-k').value.trim();
      if (!k) return;
      pasteSlotKey = k;
      toast(`Armed "${k}" — press Ctrl+V to paste image`);
    });

    let targetKey = '';
    const singleIn = view.querySelector('#dm-single-in');
    view.querySelectorAll('[data-k].card').forEach((el) => el.addEventListener('click', () => {
      pasteSlotKey = el.dataset.k;
      toast(`Selected "${pasteSlotKey}" — press Ctrl+V to paste`);
      render();
    }));
    view.querySelectorAll('.dm-up').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      targetKey = b.dataset.k;
      singleIn.click();
    }));
    singleIn?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f || !targetKey) return;
      await ctx.db.putDiagram(test.id, targetKey, f);
      toast(`Updated "${targetKey}"`, 'success');
      render();
    });
    view.querySelectorAll('.dm-del').forEach((b) => b.addEventListener('click', async (e) => {
      e.stopPropagation();
      await ctx.db.deleteDiagram(test.id, b.dataset.k);
      toast(`Deleted "${b.dataset.k}"`);
      render();
    }));
  }

  const onPaste = async (e) => {
    if (subTab !== 'diagrams' || !diagTestId || !pasteSlotKey) return;
    for (const it of (e.clipboardData?.items || [])) {
      if (it.type.startsWith('image/')) {
        e.preventDefault();
        const f = it.getAsFile();
        if (f) { await ctx.db.putDiagram(diagTestId, pasteSlotKey, f); toast(`Pasted into "${pasteSlotKey}"`, 'success'); render(); }
        break;
      }
    }
  };
  window.addEventListener('paste', onPaste);

  /* ---------- 4. BOOKMARKS & WEAK-AREA REVISION (RICH MATH + 1-TAP TASK/VAULT) ---------- */
  async function renderRevision(view, tests, attempts, bookmarks) {
    const wrongMap = new Map();
    attempts.forEach((a) => (a.results || []).forEach((r) => {
      if (r.status === 'wrong') {
        const k = `${a.testId}::${r.qId}`;
        const prev = wrongMap.get(k);
        wrongMap.set(k, { testId: a.testId, testTitle: a.testTitle, qId: r.qId, section: r.section, count: (prev?.count || 0) + 1 });
      }
    }));
    const list = revTab === 'bookmarks'
      ? bookmarks.slice().sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0))
      : Array.from(wrongMap.values()).sort((a, b) => b.count - a.count);

    const revImgCache = new Map();
    const cards = [];
    for (const item of list.slice(0, 35)) {
      const test = tests.find((t) => t.id === item.testId);
      const q = test?.questions?.find((x) => String(x.id) === String(item.qId));
      if (!test || !q) continue;
      const qHtml = await renderRichContent(q.question, test.id, revImgCache);
      const expHtml = q.explanation ? await renderRichContent(q.explanation, test.id, revImgCache) : '<em>No explanation saved.</em>';
      cards.push(`
        <div class="card" data-rtid="${escapeHtml(test.id)}" data-rqid="${escapeHtml(q.id)}">
          <div class="card-header">
            <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
              <span class="badge">${escapeHtml(test.title)}</span>
              <span class="badge badge--navy">Q${escapeHtml(q.id)} · ${escapeHtml(q.section || 'General')}</span>
              ${item.count ? `<span class="badge badge--danger">Missed ${item.count}×</span>` : ''}
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button class="btn btn-primary btn-xs rv-drill" data-tid="${escapeHtml(test.id)}" data-mode="${revTab === 'bookmarks' ? 'bookmarked' : 'incorrect'}" type="button">▶ Drill Set</button>
              ${revTab === 'bookmarks' ? `<button class="btn btn-danger btn-xs rv-unbm" data-bid="${escapeHtml(item.id)}" type="button">Remove</button>` : ''}
            </div>
          </div>
          <div style="font-size:0.92rem; line-height:1.6; margin-bottom:10px;">${qHtml}</div>
          <details style="background:var(--bg-subtle); border:1px solid var(--border); border-radius:10px; padding:10px 12px;">
            <summary style="cursor:pointer; font-weight:700; font-size:0.84rem; color:var(--royal-600);">Show Answer &amp; Explanation</summary>
            <div style="margin-top:8px; font-size:0.86rem; line-height:1.58;">
              <div style="margin-bottom:6px;"><strong>Answer:</strong> <span class="badge badge--green mono">${escapeHtml(formatExpectedAns(q))}</span></div>
              <div>${expHtml}</div>
              <div style="display:flex; gap:6px; margin-top:10px; flex-wrap:wrap;">
                <button class="btn btn-primary btn-xs rv-task" type="button">+ Today's Task</button>
                <button class="btn btn-secondary btn-xs rv-vault" type="button">📌 Save to Vault</button>
              </div>
            </div>
          </details>
        </div>
      `);
    }
    revImgCache.forEach((u) => tempUrls.push(u));

    view.innerHTML = `
      <div style="display:flex; gap:8px; margin-bottom:12px;">
        <button class="btn ${revTab === 'bookmarks' ? 'btn-primary' : 'btn-secondary'} btn-sm" id="rv-bm" type="button">🔖 Bookmarks (${bookmarks.length})</button>
        <button class="btn ${revTab === 'weak' ? 'btn-primary' : 'btn-secondary'} btn-sm" id="rv-wk" type="button">🎯 Weak Areas (${wrongMap.size})</button>
      </div>
      ${cards.join('') || '<div class="card empty-state">No questions in this revision queue yet.</div>'}
    `;

    typesetMath(view);

    view.querySelector('#rv-bm')?.addEventListener('click', () => { revTab = 'bookmarks'; render(); });
    view.querySelector('#rv-wk')?.addEventListener('click', () => { revTab = 'weak'; render(); });
    view.querySelectorAll('.rv-drill').forEach((b) => b.addEventListener('click', () => openTestLaunchFlow(b.dataset.tid, ctx, { presetMode: b.dataset.mode })));
    view.querySelectorAll('.rv-unbm').forEach((b) => b.addEventListener('click', async () => {
      const bm = await ctx.db.get(ctx.STORES.BOOKMARKS, b.dataset.bid);
      if (bm) {
        const tomb = { ...bm, deleted: true, updatedAt: Date.now() };
        await ctx.db.put(ctx.STORES.BOOKMARKS, tomb);
        window.dispatchEvent(new CustomEvent('jedidiah:cloud-push', { detail: { store: ctx.STORES.BOOKMARKS, col: 'bookmarks', record: tomb } }));
        render();
      }
    }));
    view.querySelectorAll('.card[data-rtid]').forEach((card) => {
      const test = tests.find((t) => t.id === card.dataset.rtid);
      const q = test?.questions?.find((x) => String(x.id) === card.dataset.rqid);
      if (!test || !q) return;
      card.querySelector('.rv-task')?.addEventListener('click', async () => {
        await ctx.db.put(ctx.STORES.TASKS, { text: `Revise ${test.subject || test.exam} Q${q.id} (${test.title})`, date: todayISO(), completed: false });
        toast("Added to Today's Tasks!", 'success');
      });
      card.querySelector('.rv-vault')?.addEventListener('click', async () => {
        await ctx.db.put(ctx.STORES.VAULT, {
          title: `${test.title} — Q${q.id}`,
          tag: test.subject || 'Formulas',
          content: `Question:\n${q.question}\n\nAnswer: ${formatExpectedAns(q)}\n\nExplanation:\n${q.explanation || ''}`
        });
        toast('Saved to Knowledge Vault!', 'success');
      });
    });
  }

  await render();
  return () => { revokeTemp(); window.removeEventListener('paste', onPaste); };
}
