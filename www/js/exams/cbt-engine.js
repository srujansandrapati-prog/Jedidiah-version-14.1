import { db, STORES } from '../core/db.js';
import { nativeBridge } from '../core/native-bridge.js';
import { audioDock } from '../core/audio-dock.js';
import {
  escapeHtml,
  todayISO,
  toast,
  copyText,
  openModal,
  closeModal,
  renderRichContent,
  typesetMath
} from '../core/ui.js';
import { markSlotDoneToday } from '../core/engine.js';
import { buildRecropPrompt } from './prompts.js';

const CRASH_KEY = 'jedidiah_active_exam_v1';

let activeExam = null;
let activeExamCtx = null;
let timerId = null;
let qStartMs = 0;
let removeBackGuard = null;
const imgUrlCache = new Map();

export function getMarkingRuleKey(q) {
  const sec = (q.section || 'General').trim();
  const type = (q.type || 'MCQ').toUpperCase();
  const mg = (q.marks_group || q.marksGroup || 'Standard').trim();
  return `${sec}||${type}||${mg}`;
}

export function extractRequiredImageKeys(test) {
  const keys = new Set();
  const rx = /\[IMG:([A-Za-z0-9_\-.]+)\]/g;
  const scan = (txt) => {
    if (typeof txt !== 'string') return;
    let m;
    while ((m = rx.exec(txt)) !== null) keys.add(m[1]);
  };
  (test.questions || []).forEach((q) => {
    scan(q.question);
    scan(q.passage);
    scan(q.explanation);
    (q.options || []).forEach(scan);
    if (q.image) keys.add(q.image);
  });
  Object.keys(test.coordinates || {}).forEach((k) => keys.add(k));
  return Array.from(keys);
}

export async function getMissingImageKeys(test) {
  const req = extractRequiredImageKeys(test);
  if (!req.length) return [];
  const cached = await db.getTestDiagrams(test.id);
  const have = new Set(cached.map((c) => c.key));
  return req.filter((k) => !have.has(k));
}

export async function autoCropPdfWithCoordinates(pdfArrayBuffer, coordsMap, testId, onProgress) {
  if (!window.pdfjsLib) throw new Error('PDF.js library not loaded.');
  const pdf = await window.pdfjsLib.getDocument({ data: pdfArrayBuffer }).promise;
  const byPage = {};
  Object.entries(coordsMap || {}).forEach(([key, info]) => {
    const pageNum = Number(info.page || 1);
    const bbox = info.bbox || info.box;
    if (!Array.isArray(bbox) || bbox.length !== 4) return;
    if (!byPage[pageNum]) byPage[pageNum] = [];
    byPage[pageNum].push({ key, bbox });
  });

  const pageNums = Object.keys(byPage).map(Number).sort((a, b) => a - b);
  let cropped = 0;
  const total = Object.values(byPage).reduce((s, arr) => s + arr.length, 0);

  for (const pNum of pageNums) {
    if (pNum < 1 || pNum > pdf.numPages) continue;
    const page = await pdf.getPage(pNum);
    const viewport = page.getViewport({ scale: 2.2 });
    const pageCanvas = document.createElement('canvas');
    pageCanvas.width = viewport.width;
    pageCanvas.height = viewport.height;
    const pCtx = pageCanvas.getContext('2d');
    await page.render({ canvasContext: pCtx, viewport }).promise;

    for (const item of byPage[pNum]) {
      const [x1, y1, x2, y2] = item.bbox.map(Number);
      const sx = Math.max(0, Math.floor((x1 / 1000) * viewport.width));
      const sy = Math.max(0, Math.floor((y1 / 1000) * viewport.height));
      const sw = Math.max(10, Math.ceil(((x2 - x1) / 1000) * viewport.width));
      const sh = Math.max(10, Math.ceil(((y2 - y1) / 1000) * viewport.height));

      const cropCanvas = document.createElement('canvas');
      cropCanvas.width = sw;
      cropCanvas.height = sh;
      cropCanvas.getContext('2d').drawImage(pageCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
      const blob = await new Promise((r) => cropCanvas.toBlob(r, 'image/webp', 0.9));
      if (blob) {
        await db.putDiagram(testId, item.key, blob);
        cropped++;
        if (onProgress) onProgress(cropped, total);
      }
    }
  }
  return { cropped, total };
}

export async function ingestImagesToTestDB(testId, files, requiredKeys = []) {
  const reqLower = new Map(requiredKeys.map((k) => [k.toLowerCase(), k]));
  const normalize = (rawName) => {
    const base = rawName.split(/[\\/]/).pop().replace(/\.[^.]+$/, '').trim();
    if (reqLower.has(base.toLowerCase())) return reqLower.get(base.toLowerCase());
    const clean = base.replace(/\s+/g, '_');
    const optM = clean.match(/^q?(\d+)[_-]?(?:opt)?[_-]?([a-dA-D])$/);
    if (optM) {
      const cand = `q${optM[1]}_opt${optM[2].toUpperCase()}`;
      return reqLower.get(cand.toLowerCase()) || cand;
    }
    const qM = clean.match(/^q(\d+(?:_\d+)?)$/i);
    if (qM) return `q${qM[1]}`;
    return clean;
  };

  let count = 0;
  for (const file of files) {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.zip') && window.JSZip) {
      const zip = await window.JSZip.loadAsync(file);
      const entries = Object.values(zip.files).filter(
        (f) => !f.dir && /\.(png|jpe?g|webp|svg)$/i.test(f.name) && !f.name.startsWith('__MACOSX')
      );
      for (const entry of entries) {
        const blob = await entry.async('blob');
        await db.putDiagram(testId, normalize(entry.name), blob);
        count++;
      }
    } else if (/\.(png|jpe?g|webp|svg)$/i.test(lower)) {
      await db.putDiagram(testId, normalize(file.name), file);
      count++;
    }
  }
  return count;
}

function shuffleArray(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function cloneAndShuffleQuestion(q) {
  const cloned = JSON.parse(JSON.stringify(q));
  if ((cloned.type === 'MCQ' || cloned.type === 'MSQ') && Array.isArray(cloned.options) && cloned.options.length > 1) {
    const indexed = cloned.options.map((text, oldIdx) => ({ text, oldIdx }));
    const shuffled = shuffleArray(indexed);
    cloned.options = shuffled.map((x) => x.text);
    if (cloned.type === 'MCQ') {
      cloned.answer = shuffled.findIndex((x) => x.oldIdx === Number(q.answer));
    } else {
      const oldAns = new Set((Array.isArray(q.answer) ? q.answer : [q.answer]).map(Number));
      cloned.answer = shuffled.map((x, i) => (oldAns.has(x.oldIdx) ? i : -1)).filter((v) => v >= 0).sort((a, b) => a - b);
    }
  }
  return cloned;
}

function isResponseEmpty(type, resp) {
  if (resp === undefined || resp === null) return true;
  if (type === 'MCQ') return resp === '' || Number.isNaN(Number(resp));
  if (type === 'MSQ') return !Array.isArray(resp) || resp.length === 0;
  if (type === 'NAT') return String(resp).trim() === '';
  return true;
}

function evaluateQuestion(q, resp, markingRules) {
  const rule = (markingRules && markingRules[getMarkingRuleKey(q)]) || { pos: 1, neg: q.type === 'MCQ' ? 0.33 : 0 };
  const pos = Number(rule.pos ?? 1);
  const neg = Number(rule.neg ?? 0);
  if (isResponseEmpty(q.type, resp)) return { status: 'unattempted', marks: 0, maxMarks: pos };

  let ok = false;
  if (q.type === 'MCQ') ok = Number(resp) === Number(q.answer);
  else if (q.type === 'MSQ') {
    const u = (Array.isArray(resp) ? resp : []).map(Number).sort((a, b) => a - b);
    const a = (Array.isArray(q.answer) ? q.answer : [q.answer]).map(Number).sort((a, b) => a - b);
    ok = u.length === a.length && u.every((v, i) => v === a[i]);
  } else if (q.type === 'NAT') {
    const val = Number(String(resp).trim());
    if (Number.isFinite(val)) {
      if (Array.isArray(q.answer) && q.answer.length >= 2) {
        ok = val >= Math.min(q.answer[0], q.answer[1]) - 1e-9 && val <= Math.max(q.answer[0], q.answer[1]) + 1e-9;
      } else {
        ok = Math.abs(val - Number(q.answer)) <= 1e-6;
      }
    }
  }
  return { status: ok ? 'correct' : 'wrong', marks: ok ? pos : -neg, maxMarks: pos };
}

function formatExpectedAnswer(q) {
  if (q.type === 'MCQ') return String.fromCharCode(65 + Number(q.answer));
  if (q.type === 'MSQ') return (Array.isArray(q.answer) ? q.answer : [q.answer]).map((i) => String.fromCharCode(65 + Number(i))).join(', ');
  if (Array.isArray(q.answer) && q.answer.length >= 2) return q.answer[0] === q.answer[1] ? `${q.answer[0]}` : `${q.answer[0]} to ${q.answer[1]}`;
  return String(q.answer);
}

function formatUserAnswer(q, resp) {
  if (isResponseEmpty(q.type, resp)) return 'Not Attempted';
  if (q.type === 'MCQ') return String.fromCharCode(65 + Number(resp));
  if (q.type === 'MSQ') return resp.map((i) => String.fromCharCode(65 + Number(i))).join(', ');
  return String(resp);
}

async function getBookmarkSet() {
  const rows = await db.getActive(STORES.BOOKMARKS);
  return new Set(rows.map((b) => b.id));
}

async function toggleBookmark(testId, qId, meta = {}) {
  const id = `${testId}::${qId}`;
  const existing = await db.get(STORES.BOOKMARKS, id);
  if (existing && !existing.deleted) {
    const tomb = { ...existing, deleted: true };
    await db.put(STORES.BOOKMARKS, tomb);
    window.dispatchEvent(new CustomEvent('jedidiah:cloud-push', { detail: { store: STORES.BOOKMARKS, col: 'bookmarks', record: tomb } }));
    return false;
  }
  const rec = { id, testId, qId, ...meta, deleted: false, addedAt: Date.now() };
  await db.put(STORES.BOOKMARKS, rec);
  await db.logActivity('🔖', `Bookmarked Q${qId} (${meta.section || 'General'})`, 'purple');
  window.dispatchEvent(new CustomEvent('jedidiah:cloud-push', { detail: { store: STORES.BOOKMARKS, col: 'bookmarks', record: rec } }));
  return true;
}

export async function openTestLaunchFlow(testId, ctx, { presetMode = 'full', linkedSlotId = null } = {}) {
  const test = await db.get(STORES.TESTS, testId);
  if (!test || test.deleted) return toast('Test not found.', 'error');

  const missing = await getMissingImageKeys(test);
  if (missing.length > 0) {
    openMissingImagesModal(test, missing, ctx, presetMode, linkedSlotId);
  } else {
    openPreTestModal(test, ctx, presetMode, linkedSlotId);
  }
}

function openMissingImagesModal(test, missingKeys, ctx, presetMode, linkedSlotId) {
  const hasCoords = Boolean(test.coordinates && Object.keys(test.coordinates).length);
  const effectivePdfDriveId = test.pdfDriveId || ctx.cloud.extractDriveFileId(test.pdfDriveLink || '');
  const hasPdf = Boolean(effectivePdfDriveId || test.pdfDriveLink);

  openModal(`
    <div class="modal-head">
      <h3>🖼️ Local Diagrams Missing on This Device</h3>
      <button class="btn btn-secondary btn-xs" id="rec-x" type="button">✕</button>
    </div>
    <p style="font-size:0.86rem; color:var(--text-secondary); margin-bottom:10px;">
      <strong>${missingKeys.length}</strong> diagram(s) for <strong>${escapeHtml(test.title)}</strong> are not cached in IndexedDB yet.
    </p>
    ${hasCoords ? `
      <div class="card" style="background:var(--royal-100); margin-bottom:10px;">
        <div style="font-weight:700; font-size:0.86rem; margin-bottom:6px;">⚡ 1-Click Auto-Crop via PDF.js + coordinates.json</div>
        <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
          <button class="btn btn-primary btn-xs" id="rec-drive" type="button">☁️ ${effectivePdfDriveId ? 'Fetch &amp; Crop from Drive' : 'Pick PDF from Drive'}</button>
          <input type="file" id="rec-pdf-in" accept="application/pdf" class="hidden" />
          <button class="btn btn-secondary btn-xs" id="rec-local-pdf" type="button">📄 Pick Local PDF</button>
          <span id="rec-prog" style="font-size:0.78rem; font-weight:700; color:var(--royal-600);"></span>
        </div>
      </div>
    ` : ''}
    <div style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:10px;">
      <button class="btn btn-soft btn-xs" id="rec-drive-zip" type="button">☁️ Load Diagrams from Drive</button>
      ${hasPdf ? `<button class="btn btn-secondary btn-xs" id="rec-dl-pdf" type="button">Download PDF</button>` : ''}
      ${hasCoords ? `<button class="btn btn-secondary btn-xs" id="rec-copy-prompt" type="button">Copy Re-Crop Prompt</button>` : ''}
    </div>
    <div class="dropzone" id="rec-zip-drop">
      <input type="file" id="rec-zip-in" accept=".zip,image/*" multiple class="hidden" />
      <div style="font-size:0.84rem; font-weight:700;">Drop zoraph_diagrams.zip or PNG/WebP files here</div>
    </div>
    <div style="display:flex; justify-content:space-between; margin-top:14px;">
      <button class="btn btn-secondary btn-xs" id="rec-cancel" type="button">Cancel</button>
      <button class="btn btn-primary btn-sm" id="rec-skip" type="button">Continue Without Images →</button>
    </div>
  `, {
    wide: true,
    onMount(sheet, close) {
      const proceed = () => { close(); openPreTestModal(test, ctx, presetMode, linkedSlotId); };
      sheet.querySelector('#rec-x').addEventListener('click', close);
      sheet.querySelector('#rec-cancel').addEventListener('click', close);
      sheet.querySelector('#rec-skip').addEventListener('click', proceed);
      sheet.querySelector('#rec-dl-pdf')?.addEventListener('click', async () => {
        if (test.pdfDriveId && ctx.cloud.isDriveConnected()) {
          const blob = await ctx.cloud.downloadDriveBlob(test.pdfDriveId);
          await nativeBridge.exportFile(`${test.title}.pdf`, blob, 'application/pdf');
        } else if (test.pdfDriveLink) {
          window.open(test.pdfDriveLink, '_blank', 'noopener');
        }
      });
      sheet.querySelector('#rec-copy-prompt')?.addEventListener('click', () => {
        copyText(buildRecropPrompt(test), 'Re-crop prompt copied');
      });
      sheet.querySelector('#rec-drive')?.addEventListener('click', async () => {
        const prog = sheet.querySelector('#rec-prog');
        const cropById = async (fid) => {
          try {
            if (!ctx.cloud.isDriveConnected()) await ctx.cloud.signInGoogleWithDrive();
            if (prog) prog.textContent = 'Downloading PDF...';
            const blob = await ctx.cloud.downloadDriveBlob(fid);
            const res = await autoCropPdfWithCoordinates(await blob.arrayBuffer(), test.coordinates, test.id, (c, t) => {
              if (prog) prog.textContent = `Cropping ${c}/${t}...`;
            });
            toast(`Cached ${res.cropped} diagram(s)!`, 'success');
            proceed();
          } catch (err) { if (prog) prog.textContent = ''; toast(err.message, 'error'); }
        };
        if (effectivePdfDriveId) {
          await cropById(effectivePdfDriveId);
        } else {
          close();
          ctx.cloud.openDriveFilePicker({
            title: 'Pick Master PDF from Drive to Auto-Crop',
            filterKind: 'pdf',
            multiple: false,
            async onPick([fileMeta]) {
              test.pdfDriveId = fileMeta.id;
              test.pdfDriveLink = fileMeta.webViewLink || `https://drive.google.com/file/d/${fileMeta.id}/view`;
              await db.put(STORES.TESTS, test);
              try {
                toast('Downloading PDF & auto-cropping diagrams...');
                const blob = await ctx.cloud.downloadDriveBlob(fileMeta.id);
                const res = await autoCropPdfWithCoordinates(await blob.arrayBuffer(), test.coordinates, test.id);
                toast(`Cached ${res.cropped} diagram(s)!`, 'success');
                openPreTestModal(test, ctx, presetMode, linkedSlotId);
              } catch (err) { toast(err.message, 'error'); }
            }
          });
        }
      });
      sheet.querySelector('#rec-drive-zip')?.addEventListener('click', () => {
        close();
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
              const n = await ingestImagesToTestDB(test.id, fetched, extractRequiredImageKeys(test));
              toast(n ? `Cached ${n} diagram(s) from Drive!` : 'No supported images found.', n ? 'success' : 'warn');
              openTestLaunchFlow(test.id, ctx, { presetMode, linkedSlotId });
            } catch (err) { toast(err?.message || 'Drive diagram load failed', 'error'); }
          }
        });
      });
      const pdfIn = sheet.querySelector('#rec-pdf-in');
      sheet.querySelector('#rec-local-pdf')?.addEventListener('click', () => pdfIn.click());
      pdfIn?.addEventListener('change', async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        const prog = sheet.querySelector('#rec-prog');
        try {
          const res = await autoCropPdfWithCoordinates(await f.arrayBuffer(), test.coordinates, test.id, (c, t) => {
            prog.textContent = `Cropping ${c}/${t}...`;
          });
          toast(`Cached ${res.cropped} diagram(s)!`, 'success');
          proceed();
        } catch (err) { toast(err.message, 'error'); }
      });
      const drop = sheet.querySelector('#rec-zip-drop');
      const zipIn = sheet.querySelector('#rec-zip-in');
      drop.addEventListener('click', () => zipIn.click());
      zipIn.addEventListener('change', async (e) => {
        const n = await ingestImagesToTestDB(test.id, Array.from(e.target.files || []), extractRequiredImageKeys(test));
        if (n) { toast(`Cached ${n} image(s)!`, 'success'); proceed(); }
      });
    }
  });
}

async function openPreTestModal(test, ctx, defaultMode, linkedSlotId) {
  const attempts = (await db.getActive(STORES.ATTEMPTS)).filter((a) => a.testId === test.id);
  const wrongIds = new Set();
  attempts.forEach((a) => (a.results || []).forEach((r) => { if (r.status === 'wrong') wrongIds.add(String(r.qId)); }));
  const bmRows = (await db.getActive(STORES.BOOKMARKS)).filter((b) => b.testId === test.id);
  const bmIds = new Set(bmRows.map((b) => String(b.qId)));

  openModal(`
    <div class="modal-head">
      <h3>${escapeHtml(test.title)}</h3>
      <button class="btn btn-secondary btn-xs" id="pt-x" type="button">✕</button>
    </div>
    <div style="padding:12px 14px; border-radius:12px; background:#0F1F3D; color:#FFF; margin-bottom:14px;">
      <div style="font-style:italic; font-size:0.9rem;">“Be strong and courageous. Do not be afraid.”</div>
      <div style="font-size:0.75rem; color:#FCD34D; font-weight:700; margin-top:3px;">— Joshua 1:9</div>
    </div>
    <div class="form-group">
      <label class="form-label">Select Mode</label>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
        <label class="card" style="margin:0; padding:10px; cursor:pointer;"><input type="radio" name="rmode" value="full" ${defaultMode === 'full' ? 'checked' : ''} /> <strong>Full Standard</strong></label>
        <label class="card" style="margin:0; padding:10px; cursor:pointer;"><input type="radio" name="rmode" value="random" ${defaultMode === 'random' ? 'checked' : ''} /> <strong>Randomized</strong></label>
        <label class="card" style="margin:0; padding:10px; cursor:${wrongIds.size ? 'pointer' : 'not-allowed'}; opacity:${wrongIds.size ? 1 : 0.5};"><input type="radio" name="rmode" value="incorrect" ${wrongIds.size ? '' : 'disabled'} /> <strong>Incorrect (${wrongIds.size})</strong></label>
        <label class="card" style="margin:0; padding:10px; cursor:${bmIds.size ? 'pointer' : 'not-allowed'}; opacity:${bmIds.size ? 1 : 0.5};"><input type="radio" name="rmode" value="bookmarked" ${bmIds.size ? '' : 'disabled'} /> <strong>Bookmarked (${bmIds.size})</strong></label>
      </div>
    </div>
    <div style="display:flex; justify-content:flex-end; gap:8px;">
      <button class="btn btn-secondary btn-sm" id="pt-cancel" type="button">Cancel</button>
      <button class="btn btn-primary btn-sm" id="pt-start" type="button">🚀 Begin CBT Exam</button>
    </div>
  `, {
    onMount(sheet, close) {
      sheet.querySelector('#pt-x').addEventListener('click', close);
      sheet.querySelector('#pt-cancel').addEventListener('click', close);
      sheet.querySelector('#pt-start').addEventListener('click', () => {
        const mode = sheet.querySelector('input[name="rmode"]:checked')?.value || 'full';
        close();
        startExamSession(test, ctx, { mode, linkedSlotId });
      });
    }
  });
}

export function startExamSession(test, ctx, { mode = 'full', linkedSlotId = null } = {}) {
  let qs = JSON.parse(JSON.stringify(test.questions || []));
  if (mode === 'incorrect') {
    qs = [];
  } else if (mode === 'random') {
    qs = shuffleArray(qs).map(cloneAndShuffleQuestion);
  }

  const launch = async () => {
    if (mode === 'incorrect') {
      const atts = (await db.getActive(STORES.ATTEMPTS)).filter((a) => a.testId === test.id);
      const wrongIds = new Set();
      atts.forEach((a) => (a.results || []).forEach((r) => { if (r.status === 'wrong') wrongIds.add(String(r.qId)); }));
      qs = (test.questions || []).filter((q) => wrongIds.has(String(q.id)));
    } else if (mode === 'bookmarked') {
      const bms = (await db.getActive(STORES.BOOKMARKS)).filter((b) => b.testId === test.id);
      const bmIds = new Set(bms.map((b) => String(b.qId)));
      qs = (test.questions || []).filter((q) => bmIds.has(String(q.id)));
    }
    if (!qs.length) return toast('No questions match this mode.', 'warn');

    const baseDur = Number(test.durationMinutes || 60);
    const durMin = (mode === 'incorrect' || mode === 'bookmarked')
      ? Math.max(5, Math.round((qs.length / Math.max(1, test.questions.length)) * baseDur))
      : baseDur;

    activeExam = {
      sessionId: db.uid('sess'),
      testId: test.id,
      testTitle: test.title,
      examTrack: test.exam || 'General',
      subject: test.subject || 'Engineering',
      mode,
      linkedSlotId,
      markingRules: test.markingRules || {},
      questions: qs,
      sections: Array.from(new Set(qs.map((q) => q.section || 'General'))),
      durationSec: durMin * 60,
      startedAt: Date.now(),
      deadlineTs: Date.now() + durMin * 60 * 1000,
      currentIdx: 0,
      responses: {},
      marked: {},
      visited: { [qs[0].id]: true },
      eliminated: {},
      timeSpent: {},
      reviewMode: false,
      attemptData: null
    };
    persistCrash();
    openWorkspace(ctx);
  };
  launch();
}

function persistCrash() {
  if (!activeExam || activeExam.reviewMode) return;
  try { localStorage.setItem(CRASH_KEY, JSON.stringify(activeExam)); } catch (_) {}
}

function clearCrash() {
  localStorage.removeItem(CRASH_KEY);
}

function recordTime() {
  if (!activeExam || activeExam.reviewMode || !qStartMs) return;
  const q = activeExam.questions[activeExam.currentIdx];
  if (!q) return;
  const delta = (Date.now() - qStartMs) / 1000;
  if (delta > 0 && delta < 7200) {
    activeExam.timeSpent[q.id] = Number(((activeExam.timeSpent[q.id] || 0) + delta).toFixed(1));
  }
  qStartMs = Date.now();
}

function openWorkspace(ctx) {
  activeExamCtx = ctx;
  audioDock.pause();
  nativeBridge.setKeepScreenOn(true);
  if (removeBackGuard) removeBackGuard();
  removeBackGuard = nativeBridge.registerBackHandler(() => {
    if (!activeExam) return false;
    if (activeExam.reviewMode) { closeWorkspace(ctx); return true; }
    confirmSubmit(ctx);
    return true;
  });
  qStartMs = Date.now();
  renderWorkspace(ctx);
  startTicker(ctx);
}

function closeWorkspace(ctx) {
  clearInterval(timerId);
  timerId = null;
  if (removeBackGuard) { removeBackGuard(); removeBackGuard = null; }
  nativeBridge.setKeepScreenOn(false);
  imgUrlCache.forEach((u) => { try { URL.revokeObjectURL(u); } catch (_) {} });
  imgUrlCache.clear();
  const ws = document.getElementById('exam-workspace');
  ws.classList.add('hidden');
  ws.innerHTML = '';
  activeExam = null;
  activeExamCtx = null;
  window.dispatchEvent(new CustomEvent('jedidiah:data-updated'));
}

function startTicker(ctx) {
  clearInterval(timerId);
  if (!activeExam || activeExam.reviewMode) return;
  const tick = () => {
    if (!activeExam || activeExam.reviewMode) return;
    const rem = Math.max(0, Math.ceil((activeExam.deadlineTs - Date.now()) / 1000));
    const el = document.getElementById('exam-timer-display');
    if (el) {
      const h = Math.floor(rem / 3600);
      const m = Math.floor((rem % 3600) / 60);
      const s = rem % 60;
      el.textContent = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      el.classList.toggle('urgent', rem <= 300);
    }
    if (rem <= 0) {
      clearInterval(timerId);
      submitExam(ctx, true);
    }
  };
  tick();
  timerId = setInterval(tick, 1000);
}

async function renderWorkspace(ctx) {
  if (!activeExam) return;
  const ws = document.getElementById('exam-workspace');
  ws.classList.remove('hidden');

  const q = activeExam.questions[activeExam.currentIdx];
  activeExam.visited[q.id] = true;
  persistCrash();

  const bmSet = await getBookmarkSet();
  const isBm = bmSet.has(`${activeExam.testId}::${q.id}`);
  const isMarked = Boolean(activeExam.marked[q.id]);
  const resp = activeExam.responses[q.id];
  const elim = activeExam.eliminated[q.id] || {};
  const rule = activeExam.markingRules[getMarkingRuleKey(q)] || { pos: 1, neg: q.type === 'MCQ' ? 0.33 : 0 };

  const passageHtml = q.passage ? await renderRichContent(q.passage, activeExam.testId, imgUrlCache) : '';
  let qHtml = await renderRichContent(q.question, activeExam.testId, imgUrlCache);
  if (q.image && !q.question.includes(`[IMG:${q.image}]`)) {
    qHtml += await renderRichContent(`[IMG:${q.image}]`, activeExam.testId, imgUrlCache);
  }
  const optHtmls = [];
  for (const o of (q.options || [])) optHtmls.push(await renderRichContent(o, activeExam.testId, imgUrlCache));
  const expHtml = (activeExam.reviewMode && q.explanation) ? await renderRichContent(q.explanation, activeExam.testId, imgUrlCache) : '';
  const evalRes = activeExam.reviewMode ? evaluateQuestion(q, resp, activeExam.markingRules) : null;

  ws.innerHTML = `
    <div class="exam-topbar">
      <div style="display:flex; align-items:center; gap:8px; min-width:0;">
        <strong style="font-size:0.95rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:280px;">${escapeHtml(activeExam.testTitle)}</strong>
        <span class="badge">${activeExam.reviewMode ? 'Review' : activeExam.mode.toUpperCase()}</span>
      </div>
      <div style="display:flex; align-items:center; gap:8px;">
        <button class="btn btn-secondary btn-xs exam-palette-toggle-btn" id="ex-pal-toggle" type="button">Palette</button>
        ${activeExam.reviewMode ? `
          <span class="badge badge--green">${activeExam.attemptData.score.toFixed(2)}/${activeExam.attemptData.maxScore} (${activeExam.attemptData.percentage}%)</span>
          <button class="btn btn-navy btn-xs" id="ex-exit-rev" type="button">Exit</button>
        ` : `
          <div class="exam-timer" id="exam-timer-display">--:--:--</div>
          <button class="btn btn-success btn-xs" id="ex-submit" type="button">Submit</button>
        `}
      </div>
    </div>

    <div class="exam-section-bar">
      ${activeExam.sections.map((sec) => {
        const active = (q.section || 'General') === sec;
        return `<button class="sec-pill ${active ? 'active' : ''}" data-sec="${escapeHtml(sec)}" type="button">${escapeHtml(sec)}</button>`;
      }).join('')}
    </div>

    <div class="exam-body">
      <div class="exam-main" id="exam-q-scroll">
        <div class="exam-q-card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; padding-bottom:10px; margin-bottom:12px; border-bottom:1px solid #E4ECF7;">
            <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
              <strong>Q${activeExam.currentIdx + 1}/${activeExam.questions.length}</strong>
              <span class="badge ${q.type === 'MSQ' ? 'badge--purple' : q.type === 'NAT' ? 'badge--amber' : ''}">${q.type}</span>
              <span class="badge badge--navy">+${rule.pos} / −${rule.neg}</span>
              ${activeExam.reviewMode ? `<span class="badge ${evalRes.status === 'correct' ? 'badge--green' : evalRes.status === 'wrong' ? 'badge--danger' : 'badge--navy'}">${evalRes.status} (${evalRes.marks})</span>` : ''}
            </div>
            <button class="btn ${isBm ? 'btn-primary' : 'btn-secondary'} btn-xs" id="ex-bm" type="button">${isBm ? '🔖 Saved' : '🔖 Bookmark'}</button>
          </div>

          ${passageHtml ? `<div class="exam-passage-box">${passageHtml}</div>` : ''}
          <div class="exam-q-text">${qHtml}</div>

          ${(q.type === 'MCQ' || q.type === 'MSQ') ? `
            <div class="exam-options">
              ${optHtmls.map((oh, idx) => {
                const isSel = q.type === 'MCQ' ? (resp !== undefined && resp !== '' && Number(resp) === idx) : (Array.isArray(resp) && resp.includes(idx));
                const isElim = !activeExam.reviewMode && Boolean(elim[idx]);
                let revClass = '';
                if (activeExam.reviewMode) {
                  const isAns = q.type === 'MCQ' ? Number(q.answer) === idx : (Array.isArray(q.answer) && q.answer.includes(idx));
                  if (isAns) revClass = 'review-correct';
                  else if (isSel) revClass = 'review-wrong';
                }
                return `
                  <div class="exam-opt ${isSel ? 'selected' : ''} ${isElim ? 'eliminated' : ''} ${revClass}" data-opt="${idx}">
                    <div class="exam-opt-key">${String.fromCharCode(65 + idx)}</div>
                    <div class="exam-opt-content">${oh}</div>
                    ${!activeExam.reviewMode ? `<button class="exam-opt-strike" data-strike="${idx}" type="button" title="Strike through">✕</button>` : ''}
                  </div>
                `;
              }).join('')}
            </div>
          ` : `
            <div style="margin-top:16px;">
              <input id="ex-nat" class="exam-nat-input" type="text" inputmode="decimal" value="${escapeHtml(resp ?? '')}" placeholder="Enter numerical answer..." ${activeExam.reviewMode ? 'disabled' : ''} />
              ${activeExam.reviewMode ? `<div style="margin-top:6px; font-size:0.84rem;">Accepted: <strong>${escapeHtml(formatExpectedAnswer(q))}</strong></div>` : ''}
            </div>
          `}

          ${activeExam.reviewMode ? `
            <div style="margin-top:16px; padding:14px; border-radius:12px; background:#F7FAFF; border:1px solid #CFE0F7;">
              <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px; margin-bottom:8px;">
                <strong>Solution &amp; Answer Key</strong>
                <span style="font-size:0.82rem;">Yours: <strong>${escapeHtml(formatUserAnswer(q, resp))}</strong> · Correct: <strong>${escapeHtml(formatExpectedAnswer(q))}</strong></span>
              </div>
              <div style="font-size:0.88rem; line-height:1.6;">${expHtml || '<em>No explanation saved.</em>'}</div>
              <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:12px;">
                <button class="btn btn-primary btn-xs" id="ex-add-task" type="button">+ Today's Task</button>
                <button class="btn btn-secondary btn-xs" id="ex-save-vault" type="button">📌 Save to Vault</button>
              </div>
            </div>
          ` : ''}
        </div>
      </div>

      <aside class="exam-palette-pane" id="exam-palette-pane">
        <div style="padding:10px 12px; font-weight:800; font-size:0.84rem; border-bottom:1px solid #E5ECF6; display:flex; justify-content:space-between; color:#132038;">
          <span>Question Palette</span>
          <span>${activeExam.questions.filter((x) => !isResponseEmpty(x.type, activeExam.responses[x.id])).length}/${activeExam.questions.length} Ans</span>
        </div>
        <div class="palette-legend">
          <div><span class="legend-dot" style="background:#12986B;"></span>Answered</div>
          <div><span class="legend-dot" style="background:#E3535F;"></span>Unanswered</div>
          <div><span class="legend-dot" style="background:#724CF9;"></span>Marked</div>
          <div><span class="legend-dot" style="background:#F59E0B;"></span>Bookmarked</div>
        </div>
        <div class="palette-grid">
          ${activeExam.questions.map((item, i) => {
            let cls = '';
            if (activeExam.reviewMode) {
              const ev = evaluateQuestion(item, activeExam.responses[item.id], activeExam.markingRules);
              cls = ev.status === 'correct' ? 'st-answered' : ev.status === 'wrong' ? 'st-not-answered' : '';
            } else {
              const ans = !isResponseEmpty(item.type, activeExam.responses[item.id]);
              const mk = Boolean(activeExam.marked[item.id]);
              const vis = Boolean(activeExam.visited[item.id]);
              if (ans && mk) cls = 'st-ans-marked';
              else if (mk) cls = 'st-marked';
              else if (ans) cls = 'st-answered';
              else if (vis) cls = 'st-not-answered';
            }
            const hasBm = bmSet.has(`${activeExam.testId}::${item.id}`);
            return `<button class="pal-btn ${cls} ${i === activeExam.currentIdx ? 'current' : ''}" data-qidx="${i}" type="button">${i + 1}${hasBm ? '<span class="bm-dot"></span>' : ''}</button>`;
          }).join('')}
        </div>
      </aside>
    </div>

    <div class="exam-footer">
      <div style="display:flex; gap:6px;">
        ${!activeExam.reviewMode ? `
          <button class="btn btn-secondary btn-xs" id="ex-mark" type="button">${isMarked ? '★ Unmark' : '☆ Mark'}</button>
          <button class="btn btn-secondary btn-xs" id="ex-clear" type="button">Clear</button>
        ` : `<button class="btn btn-soft btn-xs" id="ex-rev-summary" type="button">📊 Score Summary</button>`}
      </div>
      <div style="display:flex; gap:6px;">
        <button class="btn btn-secondary btn-xs" id="ex-prev" type="button" ${activeExam.currentIdx === 0 ? 'disabled' : ''}>← Prev</button>
        <button class="btn btn-primary btn-xs" id="ex-next" type="button">${activeExam.currentIdx === activeExam.questions.length - 1 ? (activeExam.reviewMode ? 'Finish' : 'Submit') : 'Next →'}</button>
      </div>
    </div>
  `;

  typesetMath(document.getElementById('exam-q-scroll'));

  // Diagram pinch/zoom lightbox
  ws.querySelectorAll('[data-zoom-src]').forEach((img) => {
    img.addEventListener('click', (e) => {
      e.stopPropagation();
      openModal(`
        <div class="card-header"><h3 class="card-title">Diagram View</h3><button class="btn btn-secondary btn-xs" id="zm-x" type="button">✕</button></div>
        <img src="${img.dataset.zoomSrc}" style="width:100%; max-height:70dvh; object-fit:contain; background:#FFF; border-radius:10px;" />
      `, { wide: true, onMount(s, c) { s.querySelector('#zm-x').addEventListener('click', c); } });
    });
  });

  ws.querySelector('#ex-pal-toggle')?.addEventListener('click', () => ws.querySelector('#exam-palette-pane')?.classList.toggle('mobile-show'));
  ws.querySelector('#ex-exit-rev')?.addEventListener('click', () => { closeWorkspace(ctx); ctx.navigate('progress'); });
  ws.querySelector('#ex-rev-summary')?.addEventListener('click', () => showPostTestSummaryModal(activeExam.attemptData, ctx, true));
  ws.querySelector('#ex-submit')?.addEventListener('click', () => confirmSubmit(ctx));

  ws.querySelectorAll('.sec-pill').forEach((p) => p.addEventListener('click', () => {
    const idx = activeExam.questions.findIndex((x) => (x.section || 'General') === p.dataset.sec);
    if (idx >= 0) { recordTime(); activeExam.currentIdx = idx; renderWorkspace(ctx); }
  }));

  ws.querySelectorAll('.pal-btn').forEach((b) => b.addEventListener('click', () => {
    recordTime(); activeExam.currentIdx = Number(b.dataset.qidx); renderWorkspace(ctx);
  }));

  ws.querySelector('#ex-bm')?.addEventListener('click', async () => {
    await toggleBookmark(activeExam.testId, q.id, { testTitle: activeExam.testTitle, section: q.section || 'General' });
    renderWorkspace(ctx);
  });

  if (!activeExam.reviewMode) {
    ws.querySelectorAll('.exam-opt').forEach((optEl) => {
      const idx = Number(optEl.dataset.opt);
      optEl.addEventListener('click', () => {
        if (q.type === 'MCQ') activeExam.responses[q.id] = idx;
        else {
          const cur = new Set(Array.isArray(activeExam.responses[q.id]) ? activeExam.responses[q.id] : []);
          if (cur.has(idx)) cur.delete(idx); else cur.add(idx);
          activeExam.responses[q.id] = Array.from(cur).sort((a, b) => a - b);
        }
        persistCrash();
        renderWorkspace(ctx);
      });
      const toggleStrike = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!activeExam.eliminated[q.id]) activeExam.eliminated[q.id] = {};
        activeExam.eliminated[q.id][idx] = !activeExam.eliminated[q.id][idx];
        persistCrash();
        renderWorkspace(ctx);
      };
      optEl.addEventListener('contextmenu', toggleStrike);
      optEl.querySelector('.exam-opt-strike')?.addEventListener('click', toggleStrike);
    });

    ws.querySelector('#ex-nat')?.addEventListener('input', (e) => {
      activeExam.responses[q.id] = e.target.value;
      persistCrash();
    });

    ws.querySelector('#ex-mark')?.addEventListener('click', () => {
      activeExam.marked[q.id] = !activeExam.marked[q.id];
      persistCrash();
      renderWorkspace(ctx);
    });
    ws.querySelector('#ex-clear')?.addEventListener('click', () => {
      delete activeExam.responses[q.id];
      persistCrash();
      renderWorkspace(ctx);
    });
  } else {
    ws.querySelector('#ex-add-task')?.addEventListener('click', async () => {
      await db.put(STORES.TASKS, {
        text: `Revise ${activeExam.subject} Q${q.id} (${activeExam.testTitle})`,
        date: todayISO(),
        completed: false
      });
      toast("Added to Today's Tasks!", 'success');
    });
    ws.querySelector('#ex-save-vault')?.addEventListener('click', async () => {
      await db.put(STORES.VAULT, {
        title: `${activeExam.testTitle} — Q${q.id}`,
        tag: activeExam.subject || 'Formulas',
        content: `Question:\n${q.question}\n\nAnswer: ${formatExpectedAnswer(q)}\n\nExplanation:\n${q.explanation || ''}`
      });
      toast('Saved to Knowledge Vault!', 'success');
    });
  }

  ws.querySelector('#ex-prev')?.addEventListener('click', () => {
    if (activeExam.currentIdx > 0) { recordTime(); activeExam.currentIdx--; renderWorkspace(ctx); }
  });
  ws.querySelector('#ex-next')?.addEventListener('click', () => {
    if (activeExam.currentIdx < activeExam.questions.length - 1) { recordTime(); activeExam.currentIdx++; renderWorkspace(ctx); }
    else if (activeExam.reviewMode) closeWorkspace(ctx);
    else confirmSubmit(ctx);
  });
}

function confirmSubmit(ctx) {
  recordTime();
  const total = activeExam.questions.length;
  const ans = activeExam.questions.filter((q) => !isResponseEmpty(q.type, activeExam.responses[q.id])).length;
  openModal(`
    <div class="modal-head"><h3>Submit Exam?</h3><button class="btn btn-secondary btn-xs" id="sub-x" type="button">✕</button></div>
    <p style="margin:0 0 14px; font-size:0.9rem;">Answered <strong>${ans}</strong> of <strong>${total}</strong> questions.</p>
    <div style="display:flex; justify-content:flex-end; gap:8px;">
      <button class="btn btn-secondary btn-sm" id="sub-no" type="button">Resume</button>
      <button class="btn btn-success btn-sm" id="sub-yes" type="button">Confirm &amp; Evaluate</button>
    </div>
  `, {
    onMount(s, c) {
      s.querySelector('#sub-x').addEventListener('click', c);
      s.querySelector('#sub-no').addEventListener('click', c);
      s.querySelector('#sub-yes').addEventListener('click', () => { c(); submitExam(ctx, false); });
    }
  });
}

async function submitExam(ctx, autoSubmitted) {
  if (!activeExam || activeExam.reviewMode || activeExam.submitting) return;
  activeExam.submitting = true;
  recordTime();
  clearInterval(timerId);
  clearCrash();

  let score = 0, maxScore = 0, correct = 0, wrong = 0, unattempted = 0;
  const sectionStats = {};
  const results = [];

  activeExam.questions.forEach((q, idx) => {
    const resp = activeExam.responses[q.id];
    const ev = evaluateQuestion(q, resp, activeExam.markingRules);
    const sec = q.section || 'General';
    if (!sectionStats[sec]) sectionStats[sec] = { correct: 0, wrong: 0, unattempted: 0, score: 0, maxScore: 0 };
    score += ev.marks;
    maxScore += ev.maxMarks;
    sectionStats[sec].score += ev.marks;
    sectionStats[sec].maxScore += ev.maxMarks;
    if (ev.status === 'correct') { correct++; sectionStats[sec].correct++; }
    else if (ev.status === 'wrong') { wrong++; sectionStats[sec].wrong++; }
    else { unattempted++; sectionStats[sec].unattempted++; }
    results.push({ qNum: idx + 1, qId: q.id, section: sec, type: q.type, status: ev.status, marks: Number(ev.marks.toFixed(2)), maxMarks: ev.maxMarks, timeSec: Number((activeExam.timeSpent[q.id] || 0).toFixed(1)), userAnswer: resp ?? null });
  });

  const attempted = correct + wrong;
  const accuracy = attempted ? Number(((correct / attempted) * 100).toFixed(1)) : 0;
  const percentage = maxScore ? Number(((Math.max(0, score) / maxScore) * 100).toFixed(1)) : 0;
  const rawElapsedSec = Math.round((Date.now() - (activeExam.startedAt || Date.now())) / 1000);
  const totalTimeSec = Math.max(1, Math.min(rawElapsedSec, Number(activeExam.durationSec) || rawElapsedSec));

  const attemptObj = {
    id: db.uid('att'),
    testId: activeExam.testId,
    testTitle: activeExam.testTitle,
    exam: activeExam.examTrack,
    subject: activeExam.subject,
    mode: activeExam.mode,
    score: Number(score.toFixed(2)),
    maxScore: Number(maxScore.toFixed(2)),
    percentage, accuracy, correct, wrong, unattempted,
    totalQuestions: activeExam.questions.length,
    totalTimeSec, autoSubmitted, sectionStats, results,
    submittedAt: Date.now()
  };

  const savedAttempt = await db.put(STORES.ATTEMPTS, attemptObj);
  await db.logActivity('✅', `${activeExam.testTitle}: ${percentage}% (${accuracy}% acc)`, 'green');
  if (activeExam.linkedSlotId) await markSlotDoneToday(activeExam.linkedSlotId);
  window.dispatchEvent(new CustomEvent('jedidiah:cloud-push', { detail: { store: STORES.ATTEMPTS, col: 'attempts', record: savedAttempt } }));

  activeExam.submitting = false;
  activeExam.reviewMode = true;
  activeExam.attemptData = attemptObj;
  activeExam.currentIdx = 0;
  renderWorkspace(ctx);
  showPostTestSummaryModal(attemptObj, ctx, false);
}

export async function openAttemptReview(attemptId, ctx) {
  const att = await db.get(STORES.ATTEMPTS, attemptId);
  if (!att) return toast('Attempt not found.', 'warn');
  const test = att.testId ? await db.get(STORES.TESTS, att.testId) : null;
  if (!test || !Array.isArray(att.results) || !att.results.length) {
    showPostTestSummaryModal(att, ctx, true);
    return;
  }

  const responses = {};
  const timeSpent = {};
  (att.results || []).forEach((r) => {
    if (r.userAnswer !== null && r.userAnswer !== undefined) responses[r.qId] = r.userAnswer;
    timeSpent[r.qId] = r.timeSec || 0;
  });
  const qMap = new Map((test.questions || []).map((q) => [String(q.id), q]));
  const qs = (att.results || []).map((r) => qMap.get(String(r.qId))).filter(Boolean);
  if (!qs.length) {
    showPostTestSummaryModal(att, ctx, true);
    return;
  }

  activeExam = {
    sessionId: att.id, testId: test.id, testTitle: test.title, examTrack: test.exam, subject: test.subject,
    mode: att.mode || 'full', markingRules: test.markingRules || {}, questions: qs,
    sections: Array.from(new Set(qs.map((q) => q.section || 'General'))),
    currentIdx: 0, responses, marked: {}, visited: {}, eliminated: {}, timeSpent,
    reviewMode: true, attemptData: att
  };
  openWorkspace(ctx);
}

export function checkExamCrashRecovery(ctx) {
  try {
    const raw = localStorage.getItem(CRASH_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (!saved?.questions || !saved.deadlineTs) return clearCrash();
    const remSec = Math.max(0, Math.ceil((saved.deadlineTs - Date.now()) / 1000));
    openModal(`
      <div class="modal-head"><h3>⚡ Resume Unfinished CBT Exam?</h3></div>
      <p style="margin:0 0 14px; font-size:0.9rem;"><strong>${escapeHtml(saved.testTitle)}</strong> (${Math.floor(remSec / 60)}m ${remSec % 60}s left).</p>
      <div style="display:flex; justify-content:flex-end; gap:8px;">
        <button class="btn btn-danger btn-sm" id="cr-disc" type="button">Discard</button>
        <button class="btn btn-primary btn-sm" id="cr-res" type="button">▶ Resume</button>
      </div>
    `, {
      closeOnBackdrop: false,
      onMount(s, c) {
        s.querySelector('#cr-disc').addEventListener('click', () => { clearCrash(); c(); });
        s.querySelector('#cr-res').addEventListener('click', () => { c(); activeExam = saved; openWorkspace(ctx); });
      }
    });
  } catch (_) { clearCrash(); }
}

function showPostTestSummaryModal(att, ctx, alreadyReviewing = false) {
  if (!att) return;
  const mins = Math.floor((att.totalTimeSec || 0) / 60);
  const secs = (att.totalTimeSec || 0) % 60;
  const secRows = Object.entries(att.sectionStats || {});
  const inWorkspace = Boolean(activeExam);
  const closeBtnLabel = !inWorkspace ? 'Close' : (alreadyReviewing ? 'Back to Solutions' : '🔍 Review Solutions');

  openModal(`
    <div class="modal-head">
      <h3>📊 Performance Report — ${escapeHtml(att.testTitle)}</h3>
      <button class="btn btn-secondary btn-xs" id="sum-x" type="button">✕</button>
    </div>
    <div class="kpi-grid" style="margin-bottom:14px;">
      <div class="kpi-card"><div class="kpi-val">${att.score} / ${att.maxScore}</div><div class="kpi-lbl">Score (${att.percentage}%)</div></div>
      <div class="kpi-card"><div class="kpi-val" style="color:var(--green);">${att.accuracy}%</div><div class="kpi-lbl">${att.correct}✓ / ${att.wrong}✕</div></div>
      <div class="kpi-card"><div class="kpi-val">${att.unattempted}</div><div class="kpi-lbl">Unattempted</div></div>
      <div class="kpi-card"><div class="kpi-val">${mins}m ${secs}s</div><div class="kpi-lbl">Time Taken</div></div>
    </div>
    ${secRows.length ? `
      <div class="table-wrap" style="margin-bottom:14px;">
        <table>
          <thead><tr><th>Section</th><th>Correct</th><th>Wrong</th><th>Skip</th><th>Net Score</th></tr></thead>
          <tbody>
            ${secRows.map(([sec, st]) => `
              <tr>
                <td><strong>${escapeHtml(sec)}</strong></td>
                <td style="color:var(--green); font-weight:700;">${st.correct}</td>
                <td style="color:var(--danger); font-weight:700;">${st.wrong}</td>
                <td>${st.unattempted}</td>
                <td><strong>${Number(st.score).toFixed(2)} / ${st.maxScore}</strong></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    ` : '<p style="font-size:0.82rem; color:var(--text-muted); margin:0 0 12px;">Summary loaded from cloud attempt history (question-level breakdown unavailable).</p>'}
    <div class="modal-actions">
      ${inWorkspace ? '<button class="btn btn-secondary btn-sm" id="sum-prog" type="button">📈 Open Progress Analytics</button>' : ''}
      <button class="btn btn-primary btn-sm" id="sum-rev" type="button">${closeBtnLabel}</button>
    </div>
  `, {
    wide: true,
    onMount(sheet, close) {
      sheet.querySelector('#sum-x').addEventListener('click', close);
      sheet.querySelector('#sum-rev').addEventListener('click', close);
      sheet.querySelector('#sum-prog')?.addEventListener('click', () => {
        close();
        if (activeExam) closeWorkspace(ctx);
        ctx.navigate('progress');
      });
    }
  });
}

// Keyboard Shortcuts inside Active CBT Exam (Desktop / Bluetooth Keyboard)
window.addEventListener('keydown', (e) => {
  if (!activeExam || activeExam.reviewMode || !activeExamCtx) return;
  const modalRoot = document.getElementById('modal-root');
  if (modalRoot && !modalRoot.classList.contains('hidden')) return;
  const tag = (e.target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

  const q = activeExam.questions[activeExam.currentIdx];
  if (!q) return;
  const k = e.key.toLowerCase();

  if (e.key === 'ArrowRight' || k === 'n') {
    e.preventDefault();
    if (activeExam.currentIdx < activeExam.questions.length - 1) {
      recordTime();
      activeExam.currentIdx++;
      renderWorkspace(activeExamCtx);
    }
  } else if (e.key === 'ArrowLeft' || k === 'p') {
    e.preventDefault();
    if (activeExam.currentIdx > 0) {
      recordTime();
      activeExam.currentIdx--;
      renderWorkspace(activeExamCtx);
    }
  } else if (k === 'm') {
    activeExam.marked[q.id] = !activeExam.marked[q.id];
    persistCrash();
    renderWorkspace(activeExamCtx);
  } else if (k === 'b') {
    toggleBookmark(activeExam.testId, q.id, { testTitle: activeExam.testTitle, section: q.section || 'General' })
      .then(() => renderWorkspace(activeExamCtx));
  } else if (k === 'c') {
    delete activeExam.responses[q.id];
    persistCrash();
    renderWorkspace(activeExamCtx);
  } else if ((q.type === 'MCQ' || q.type === 'MSQ') && ['a', 'b', 'c', 'd', '1', '2', '3', '4'].includes(k)) {
    const map = { a: 0, b: 1, c: 2, d: 3, '1': 0, '2': 1, '3': 2, '4': 3 };
    const idx = map[k];
    if (idx < (q.options || []).length) {
      if (q.type === 'MCQ') activeExam.responses[q.id] = idx;
      else {
        const cur = new Set(Array.isArray(activeExam.responses[q.id]) ? activeExam.responses[q.id] : []);
        if (cur.has(idx)) cur.delete(idx); else cur.add(idx);
        activeExam.responses[q.id] = Array.from(cur).sort((a, b) => a - b);
      }
      persistCrash();
      renderWorkspace(activeExamCtx);
    }
  }
});
