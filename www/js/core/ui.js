import { db } from './db.js';

export function escapeHtml(str = '') {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function localISODate(input = new Date()) {
  const d = input instanceof Date ? input : new Date(input || Date.now());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function todayISO() {
  return localISODate(new Date());
}

export function formatReadableDate(date = new Date()) {
  return date.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
}

export function formatBytes(bytes = 0) {
  if (!bytes) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(2)} MB`;
}

export function formatTimeAgo(ts) {
  const diff = Math.max(1, Math.floor((Date.now() - (ts || Date.now())) / 1000));
  if (diff < 60) return 'Just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export function toast(message, type = 'info', duration = 2800) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, duration);
}

let activeModalCleanup = null;

export function openModal(htmlContent, { onMount, onClose, wide = false, closeOnBackdrop = true } = {}) {
  closeModal();
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="modal-sheet ${wide ? 'wide' : ''}">${htmlContent}</div>`;
  root.classList.remove('hidden');
  activeModalCleanup = onClose || null;

  root.onclick = (e) => {
    if (closeOnBackdrop && e.target === root) closeModal();
  };

  if (typeof onMount === 'function') {
    onMount(root.querySelector('.modal-sheet'), closeModal);
  }
}

export function closeModal() {
  const root = document.getElementById('modal-root');
  if (!root) return;
  if (typeof activeModalCleanup === 'function') {
    const fn = activeModalCleanup;
    activeModalCleanup = null;
    try { fn(); } catch (_) {}
  }
  root.classList.add('hidden');
  root.innerHTML = '';
  root.onclick = null;
}

export function confirmDialog(title, message, { confirmLabel = 'Delete', danger = true } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      closeModal();
      resolve(val);
    };
    openModal(`
      <div class="card-header">
        <h3 class="card-title">${escapeHtml(title)}</h3>
        <button id="cfm-x" class="btn btn-secondary btn-sm" type="button">✕</button>
      </div>
      <p style="margin:0 0 16px; font-size:0.9rem; color:var(--text-secondary); line-height:1.55;">${escapeHtml(message)}</p>
      <div style="display:flex; justify-content:flex-end; gap:8px;">
        <button id="cfm-cancel" class="btn btn-secondary btn-sm" type="button">Cancel</button>
        <button id="cfm-ok" class="btn ${danger ? 'btn-danger' : 'btn-primary'} btn-sm" type="button">${escapeHtml(confirmLabel)}</button>
      </div>
    `, {
      onClose: () => { if (!settled) { settled = true; resolve(false); } },
      onMount(sheet) {
        sheet.querySelector('#cfm-x').addEventListener('click', () => finish(false));
        sheet.querySelector('#cfm-cancel').addEventListener('click', () => finish(false));
        sheet.querySelector('#cfm-ok').addEventListener('click', () => finish(true));
      }
    });
  });
}

export function openFullscreen(htmlContent, { onMount } = {}) {
  const overlay = document.getElementById('fullscreen-overlay');
  overlay.innerHTML = htmlContent;
  overlay.classList.remove('hidden');
  if (typeof onMount === 'function') {
    onMount(overlay, closeFullscreen);
  }
}

export function closeFullscreen() {
  const overlay = document.getElementById('fullscreen-overlay');
  if (!overlay) return;
  overlay.classList.add('hidden');
  overlay.innerHTML = '';
}

export function typesetMath(el) {
  if (window.MathJax && window.MathJax.typesetPromise) {
    window.MathJax.typesetPromise(el ? [el] : undefined).catch(() => {});
  }
}

/* ---------- RICH CONTENT RENDERER (LATEX, MARKDOWN/HTML TABLES & [IMG:key]) ---------- */
function splitMdRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  let inMath = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < s.length) {
      cur += ch + s[i + 1];
      i++;
      continue;
    }
    if (ch === '$') { inMath = !inMath; cur += ch; continue; }
    if (ch === '|' && !inMath) { cells.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function formatInlineText(str) {
  const escaped = escapeHtml(str);
  return escaped.replace(/(\$[^$]+\$)|(\*\*([^*]+)\*\*)/g, (m, math, _bold, inner) => {
    if (math) return math;
    return `<strong>${inner}</strong>`;
  });
}

function sanitizeHtmlTable(rawTableHtml) {
  const doc = new DOMParser().parseFromString(rawTableHtml, 'text/html');
  const tbl = doc.querySelector('table');
  if (!tbl) return escapeHtml(rawTableHtml);
  const allowed = new Set(['TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TH', 'TD', 'BR', 'B', 'STRONG', 'I', 'EM', 'SUB', 'SUP', 'SPAN']);
  const cleanNode = (node) => {
    if (node.nodeType === 3) return escapeHtml(node.textContent);
    if (node.nodeType !== 1) return '';
    const tag = node.tagName.toUpperCase();
    const children = Array.from(node.childNodes).map(cleanNode).join('');
    if (!allowed.has(tag)) return children;
    const lower = tag.toLowerCase();
    let attrs = '';
    if (tag === 'TABLE') attrs += ' class="q-table"';
    if (tag === 'TD' || tag === 'TH') {
      const cs = parseInt(node.getAttribute('colspan'), 10);
      const rs = parseInt(node.getAttribute('rowspan'), 10);
      if (cs > 1 && cs <= 20) attrs += ` colspan="${cs}"`;
      if (rs > 1 && rs <= 20) attrs += ` rowspan="${rs}"`;
    }
    if (lower === 'br') return '<br>';
    return `<${lower}${attrs}>${children}</${lower}>`;
  };
  return `<div class="q-table-wrap">${cleanNode(tbl)}</div>`;
}

export async function renderRichContent(text, testId, urlCacheMap = null) {
  if (!text) return '';
  let src = String(text).replace(/\r\n/g, '\n');

  // 1. Resolve [IMG:key]
  const imgMap = new Map();
  const tokens = Array.from(new Set(src.match(/\[IMG:[A-Za-z0-9_\-.]+\]/g) || []));
  let imgIdx = 0;
  for (const tok of tokens) {
    const key = tok.slice(5, -1);
    const cacheKey = `${testId}::${key}`;
    let url = null;
    if (urlCacheMap && urlCacheMap.has(cacheKey)) {
      url = urlCacheMap.get(cacheKey);
    } else if (testId) {
      url = await db.getDiagramUrl(testId, key);
      if (url && urlCacheMap) urlCacheMap.set(cacheKey, url);
    }
    const ph = `@@JDIMG_${imgIdx++}@@`;
    if (url) {
      imgMap.set(ph, `<img class="exam-img" src="${url}" alt="${escapeHtml(key)}" data-zoom-src="${url}" />`);
    } else {
      imgMap.set(ph, `<span class="badge badge--amber" style="margin:4px 0;">🖼️ Missing diagram: ${escapeHtml(key)}</span>`);
    }
    src = src.split(tok).join(ph);
  }

  // 2. Preserve display math blocks
  const mathMap = new Map();
  let mathIdx = 0;
  src = src.replace(/(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\])/g, (match) => {
    const ph = `@@JDMATH_${mathIdx++}@@`;
    mathMap.set(ph, escapeHtml(match));
    return ph;
  });

  // 3. Preserve sanitized HTML tables
  const tblMap = new Map();
  let tblIdx = 0;
  src = src.replace(/<table[\s\S]*?<\/table>/gi, (match) => {
    const ph = `@@JDTBL_${tblIdx++}@@`;
    tblMap.set(ph, sanitizeHtmlTable(match));
    return `\n${ph}\n`;
  });

  // 4. Parse Markdown tables
  const lines = src.split('\n');
  const out = [];
  const isSepRow = (ln) => /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)+\|?\s*$/.test(ln);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (tblMap.has(line.trim())) {
      out.push(line.trim());
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && isSepRow(lines[i + 1])) {
      const headers = splitMdRow(line);
      i += 2;
      const bodyRows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|') && !tblMap.has(lines[i].trim())) {
        bodyRows.push(splitMdRow(lines[i]));
        i++;
      }
      i--;
      const thead = `<thead><tr>${headers.map((h) => `<th>${formatInlineText(h)}</th>`).join('')}</tr></thead>`;
      const tbody = `<tbody>${bodyRows.map((row) =>
        `<tr>${headers.map((_, ci) => `<td>${formatInlineText(row[ci] ?? '')}</td>`).join('')}</tr>`
      ).join('')}</tbody>`;
      out.push(`<div class="q-table-wrap"><table class="q-table">${thead}${tbody}</table></div>`);
    } else {
      out.push(formatInlineText(line));
    }
  }

  let html = out.join('<br>')
    .replace(/(<br>)+(<div class="q-table-wrap">)/g, '$2')
    .replace(/(<\/div>)(<br>)+/g, '$1');
  tblMap.forEach((v, k) => { html = html.split(k).join(v); });
  mathMap.forEach((v, k) => { html = html.split(k).join(v); });
  imgMap.forEach((v, k) => { html = html.split(k).join(v); });
  return html;
}

export async function copyText(text, successMsg = 'Copied to clipboard!') {
  const val = String(text ?? '');
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(val);
      if (successMsg) toast(successMsg, 'success');
      return true;
    }
  } catch (_) {}

  // Fallback for Android WebView / non-HTTPS where navigator.clipboard is blocked
  try {
    const ta = document.createElement('textarea');
    ta.value = val;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (ok) {
      if (successMsg) toast(successMsg, 'success');
      return true;
    }
  } catch (_) {}

  toast('Could not copy automatically — please long-press to copy.', 'warn');
  return false;
}
