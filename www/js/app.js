import { db, STORES } from './core/db.js';
import { nativeBridge } from './core/native-bridge.js';
import { audioDock } from './core/audio-dock.js';
import { initGlobalEngine } from './core/engine.js';
import { cloud } from './core/cloud.js';
import { formatReadableDate, escapeHtml } from './core/ui.js';
import { initCompanion } from './ai/companion.js';

function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Good Morning';
  if (h < 17) return 'Good Afternoon';
  return 'Good Evening';
}

const TAB_ICONS = {
  exams: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10L12 5 2 10l10 5 10-5z"/><path d="M6 12v5c3 2.5 9 2.5 12 0v-5"/></svg>`,
  progress: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="20" x2="18" y2="8"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>`,
  journal: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H10a3 3 0 0 1 2 1 3 3 0 0 1 2-1h5.5A2.5 2.5 0 0 1 22 5.5V19a1.5 1.5 0 0 1-1.5 1.5H14a2 2 0 0 0-2 1 2 2 0 0 0-2-1H3.5A1.5 1.5 0 0 1 2 19V5.5z"/><line x1="12" y1="4" x2="12" y2="21"/></svg>`,
  hub: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/></svg>`
};

const TAB_META = {
  today:    { title: (name) => `${getGreeting()}, ${name}!`, subtitle: () => formatReadableDate() },
  exams:    { title: () => 'Exams',    subtitle: () => 'Test. Refine. Master.' },
  progress: { title: () => 'Progress', subtitle: () => 'Track. Improve. Excel.' },
  journal:  { title: () => 'Journal',  subtitle: () => 'Reflect. Pray. Remember.' },
  hub:      { title: () => 'Hub',      subtitle: () => 'Your Personal Toolbox' }
};

let activeTab = 'today';
let currentUnmount = null;

function isDesktopViewport() {
  return window.matchMedia('(min-width: 941px)').matches;
}

function closeMobileDrawer() {
  const sidebar = document.getElementById('desktop-sidebar');
  const backdrop = document.getElementById('nav-backdrop');
  sidebar?.classList.remove('is-open');
  backdrop?.classList.add('hidden');
}

function toggleNavDrawer() {
  const shell = document.getElementById('app-shell');
  const sidebar = document.getElementById('desktop-sidebar');
  const backdrop = document.getElementById('nav-backdrop');
  if (isDesktopViewport()) {
    shell?.classList.toggle('sidebar-collapsed');
  } else {
    const opening = !sidebar?.classList.contains('is-open');
    sidebar?.classList.toggle('is-open', opening);
    backdrop?.classList.toggle('hidden', !opening);
  }
}

export function showSplashScreen(autoCloseMs = 1750) {
  const sp = document.getElementById('splash-screen');
  if (!sp) return;
  sp.classList.remove('hidden', 'is-fading');
  let closed = false;
  const dismiss = () => {
    if (closed) return;
    closed = true;
    sp.classList.add('is-fading');
    setTimeout(() => sp.classList.add('hidden'), 360);
  };
  sp.onclick = dismiss;
  if (autoCloseMs > 0) setTimeout(dismiss, autoCloseMs);
}

async function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  const hdrIcon = document.getElementById('header-theme-icon');
  const sbLabel = document.getElementById('sidebar-theme-label');
  if (hdrIcon) hdrIcon.textContent = next === 'dark' ? '☀️' : '🌙';
  if (sbLabel) sbLabel.textContent = next === 'dark' ? '☀️ Light Mode' : '🌙 Dark Mode';
  await db.setSetting('theme', next);
}

async function updateHeaderForTab(tabId) {
  const userName = await db.getSetting('user_name', 'Srujan');
  const userRole = await db.getSetting('user_role', 'Prepare · Grow · Excel');
  const titleEl = document.getElementById('header-title');
  const subEl = document.getElementById('header-subtitle');
  const badgeEl = document.getElementById('header-leading-badge');
  const drawerSub = document.getElementById('drawer-user-sub');

  if (titleEl) titleEl.textContent = TAB_META[tabId].title(userName);
  if (subEl) subEl.textContent = TAB_META[tabId].subtitle();
  if (drawerSub) drawerSub.textContent = `${userName} · ${userRole}`;

  if (badgeEl) {
    if (tabId === 'today') {
      badgeEl.className = 'header-avatar desktop-only-badge';
      badgeEl.textContent = (userName || 'S').trim().charAt(0).toUpperCase();
    } else {
      badgeEl.className = 'header-tab-icon desktop-only-badge';
      badgeEl.innerHTML = TAB_ICONS[tabId] || 'J';
    }
  }
}

async function renderTab(tabId) {
  if (!TAB_META[tabId]) tabId = 'today';
  activeTab = tabId;
  closeMobileDrawer();
  try { localStorage.setItem('jedidiah_active_tab_v1', tabId); } catch (_) {}

  if (typeof currentUnmount === 'function') {
    currentUnmount();
    currentUnmount = null;
  }

  await updateHeaderForTab(tabId);

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabId);
  });

  const main = document.getElementById('app-main');
  main.scrollTop = 0;

  try {
    const mod = await import(`./tabs/${tabId}.js`);
    if (typeof mod.mount === 'function') {
      currentUnmount = await mod.mount(main, {
        db, STORES, nativeBridge, audioDock, cloud,
        navigate: renderTab,
        applyTheme,
        showSplashScreen,
        refreshHeader: () => updateHeaderForTab(activeTab)
      });
    }
  } catch (err) {
    console.error(`Error mounting tab "${tabId}":`, err);
    main.innerHTML = `
      <div class="card">
        <h2 class="card-title">Could not load ${escapeHtml(tabId)}</h2>
        <p style="color:var(--text-secondary); font-size:0.86rem; word-break:break-word;">
          ${escapeHtml(err?.message || String(err))}
        </p>
      </div>
    `;
  }
}

async function bootstrap() {
  window.__jedidiahBooted = true;

  try {
    if (!sessionStorage.getItem('jedidiah_splash_shown_v3')) {
      sessionStorage.setItem('jedidiah_splash_shown_v3', '1');
      showSplashScreen(1650);
    }
  } catch (_) {}

  document.getElementById('btn-nav-drawer')?.addEventListener('click', () => {
    nativeBridge.haptic('LIGHT');
    toggleNavDrawer();
  });
  document.getElementById('btn-drawer-close')?.addEventListener('click', closeMobileDrawer);
  document.getElementById('nav-backdrop')?.addEventListener('click', closeMobileDrawer);

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      nativeBridge.haptic('LIGHT');
      renderTab(btn.dataset.tab);
    });
  });

  document.getElementById('btn-global-search')?.addEventListener('click', () => {
    nativeBridge.haptic('LIGHT');
    window.dispatchEvent(new CustomEvent('jedidiah:open-search'));
  });

  document.getElementById('btn-voice-companion')?.addEventListener('click', () => {
    nativeBridge.haptic('LIGHT');
    window.dispatchEvent(new CustomEvent('jedidiah:open-voice'));
  });

  const toggleTheme = async () => {
    const cur = document.documentElement.getAttribute('data-theme') || 'light';
    await applyTheme(cur === 'dark' ? 'light' : 'dark');
    if (activeTab === 'progress') renderTab('progress');
  };
  document.getElementById('btn-theme-header')?.addEventListener('click', toggleTheme);
  document.getElementById('btn-sidebar-theme')?.addEventListener('click', toggleTheme);

  document.getElementById('btn-sync-pill')?.addEventListener('click', () => cloud.syncNow());

  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      window.dispatchEvent(new CustomEvent('jedidiah:open-search'));
    }
    if (e.key === 'Escape') closeMobileDrawer();
  });

  await db.seedDefaults();
  const savedTheme = await db.getSetting('theme', 'light');
  await applyTheme(savedTheme);

  try {
    const verses = (await db.getActive(STORES.WORD)).filter((w) => w.type === 'verse');
    if (verses.length) {
      const pick = verses[Math.floor(Date.now() / 86400000) % verses.length];
      const vt = document.getElementById('ds-verse-text');
      const vr = document.getElementById('ds-verse-ref');
      if (vt) vt.textContent = `“${pick.body}”`;
      if (vr) vr.textContent = `— ${pick.reference || pick.title}`;
    }
  } catch (_) {}

  const sharedCtx = {
    db, STORES, nativeBridge, audioDock, cloud,
    navigate: renderTab,
    applyTheme,
    showSplashScreen,
    refreshHeader: () => updateHeaderForTab(activeTab)
  };
  initGlobalEngine(sharedCtx);
  initCompanion(sharedCtx);
  cloud.initIfEnabled().catch(() => {});

  window.addEventListener('jedidiah:cloud-push', (e) => {
    const { store, col, record } = e.detail || {};
    if (store && col && record) cloud.pushSingle(store, col, record);
  });

  window.addEventListener('jedidiah:launch-test', async (e) => {
    const { testId, linkedSlotId, presetMode } = e.detail || {};
    if (!testId) return;
    const mod = await import('./exams/cbt-engine.js');
    mod.openTestLaunchFlow(testId, sharedCtx, { linkedSlotId, presetMode: presetMode || 'full' });
  });

  if ('serviceWorker' in navigator && !nativeBridge.isNative()) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  window.addEventListener('jedidiah:data-updated', () => {
    renderTab(activeTab);
  });

  let savedTab = 'today';
  try { savedTab = localStorage.getItem('jedidiah_active_tab_v1') || 'today'; } catch (_) {}
  await renderTab(savedTab);

  import('./exams/cbt-engine.js').then((m) => m.checkExamCrashRecovery?.(sharedCtx)).catch(() => {});
}

bootstrap().catch((err) => {
  const main = document.getElementById('app-main');
  if (main) {
    main.innerHTML = `<div class="card"><h2 class="card-title">Startup Error</h2><pre style="white-space:pre-wrap;font-size:0.8rem;">${escapeHtml(err?.stack || err?.message || String(err))}</pre></div>`;
  }
});
