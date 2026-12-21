import {
  escapeHtml,
  todayISO,
  formatBytes,
  toast,
  openModal,
  confirmDialog,
  typesetMath
} from '../core/ui.js';
import { syncActiveProfileAlarms } from '../core/engine.js';
import { invalidateKBCache } from '../ai/companion.js';

const MEMORY_CATS = ['All', 'Profile', 'Study', 'Preferences', 'People', 'Routine', 'Other'];
const VAULT_TAGS = ['Formulas', 'Electrical', 'Notes', 'Cheat Sheets', 'General'];

export async function mount(container, ctx) {
  let subTab = localStorage.getItem('jedidiah_hub_subtab_v1') || 'home';
  let mediaType = 'audio';
  let vaultQuery = '';
  let vaultTag = 'All';
  let memQuery = '';
  let memCat = 'All';
  let activeUrls = [];
  let openSettingSection = null;

  const revokeUrls = () => {
    activeUrls.forEach((u) => { try { URL.revokeObjectURL(u); } catch (_) {} });
    activeUrls = [];
  };

  const trackUrl = (blob) => {
    const u = URL.createObjectURL(blob);
    activeUrls.push(u);
    return u;
  };

  const setSubTab = (next) => {
    subTab = next;
    localStorage.setItem('jedidiah_hub_subtab_v1', next);
    render();
  };

  const render = async () => {
    revokeUrls();
    const [vaultItems, mediaItems, memories] = await Promise.all([
      ctx.db.getActive(ctx.STORES.VAULT),
      ctx.db.getActive(ctx.STORES.MEDIA),
      ctx.db.getActive(ctx.STORES.MEMORIES)
    ]);

    vaultItems.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    mediaItems.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    memories.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    if (subTab === 'home') {
      const cStatus = ctx.cloud.getStatus();
      container.innerHTML = `
        <!-- Showcase 2x3 Hub Toolbox Grid -->
        <div class="hub-tile-grid">
          <button class="hub-tile" data-hub-go="vault" type="button">
            <div class="hub-tile__icon">📘</div>
            <div class="hub-tile__title">Knowledge<br/>Vault</div>
            <div class="hub-tile__count">${vaultItems.length} saved</div>
          </button>

          <button class="hub-tile" data-hub-go="media" type="button">
            <div class="hub-tile__icon">🎵</div>
            <div class="hub-tile__title">Media<br/>Library</div>
            <div class="hub-tile__count">${mediaItems.length} files</div>
          </button>

          <button class="hub-tile" data-hub-go="memories" type="button">
            <div class="hub-tile__icon">🖼️</div>
            <div class="hub-tile__title">Memories</div>
            <div class="hub-tile__count">${memories.length} facts</div>
          </button>

          <button class="hub-tile" data-hub-act="tools" type="button">
            <div class="hub-tile__icon">🛠️</div>
            <div class="hub-tile__title">Tools</div>
            <div class="hub-tile__count">Import · Guide</div>
          </button>

          <button class="hub-tile" data-hub-act="ai" type="button">
            <div class="hub-tile__icon hub-tile__icon--img"><img src="./assets/icons/ai-assistant-192.png" alt="Jonathan AI" /></div>
            <div class="hub-tile__title">Jonathan AI<br/>Companion</div>
            <div class="hub-tile__count">Offline Ready</div>
          </button>

          <button class="hub-tile" data-hub-go="settings" type="button">
            <div class="hub-tile__icon">⚙️</div>
            <div class="hub-tile__title">Settings &amp;<br/>Privacy</div>
            <div class="hub-tile__count">Customise</div>
          </button>
        </div>

        <!-- Showcase Cloud Sync Wide Card -->
        <button class="hub-sync-card" data-hub-go="settings" data-open-sec="cloud" type="button">
          <div class="hub-sync-icon">☁️</div>
          <div style="flex:1; text-align:left; min-width:0;">
            <div style="font-weight:800; font-size:0.95rem; color:var(--text-primary);">Cloud Sync</div>
            <div style="font-size:0.78rem; color:var(--text-secondary);">
              ${cStatus.user ? `Connected · ${escapeHtml(cStatus.user.email || 'Synced')}` : 'Optional Sync · Local-first offline'}
            </div>
          </div>
          <span class="chevron-arrow">›</span>
        </button>

        <!-- Showcase Golden Scripture Footer Card -->
        <div class="hub-verse-banner">
          <div class="hub-verse-banner__copy">
            <div class="hub-verse-banner__text">“Be strong and courageous...”</div>
            <div class="hub-verse-banner__ref">— Joshua 1:9</div>
          </div>
          <span style="font-size:1.65rem; opacity:0.85;" aria-hidden="true">🌿</span>
        </div>
      `;

      container.querySelectorAll('[data-hub-go]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (btn.dataset.openSec) openSettingSection = btn.dataset.openSec;
          setSubTab(btn.dataset.hubGo);
        });
      });
      container.querySelector('[data-hub-act="ai"]')?.addEventListener('click', () => {
        window.dispatchEvent(new CustomEvent('jedidiah:open-voice'));
      });
      container.querySelector('[data-hub-act="tools"]')?.addEventListener('click', () => {
        openModal(`
          <div class="card-header"><h3 class="card-title">🛠️ Study &amp; Utility Tools</h3><button id="tl-x" class="btn btn-secondary btn-xs" type="button">✕</button></div>
          <div class="slot-list">
            <button id="tl-search" class="settings-list-row" type="button"><div class="settings-row-ico">🔍</div><div class="settings-row-copy"><strong>Global Semantic Search</strong><span>Search across all 8 local stores (Ctrl+K)</span></div><span class="chevron-arrow">›</span></button>
            <button id="tl-import" class="settings-list-row" type="button"><div class="settings-row-ico">📥</div><div class="settings-row-copy"><strong>AI Exam Importer</strong><span>Convert PYQ papers + diagrams ZIP into CBT mocks</span></div><span class="chevron-arrow">›</span></button>
            <button id="tl-diag" class="settings-list-row" type="button"><div class="settings-row-ico">🖼️</div><div class="settings-row-copy"><strong>Diagram Manager</strong><span>Attach or paste screenshots for mock questions</span></div><span class="chevron-arrow">›</span></button>
            <button id="tl-backup" class="settings-list-row" type="button"><div class="settings-row-ico">💾</div><div class="settings-row-copy"><strong>Backup &amp; Custom AI KB</strong><span>Export JSON backup or import extra AI cases</span></div><span class="chevron-arrow">›</span></button>
          </div>
        `, {
          onMount(s, c) {
            s.querySelector('#tl-x').addEventListener('click', c);
            s.querySelector('#tl-search').addEventListener('click', () => { c(); window.dispatchEvent(new CustomEvent('jedidiah:open-search')); });
            s.querySelector('#tl-import').addEventListener('click', () => { c(); localStorage.setItem('jedidiah_exams_subtab_v1', 'import'); ctx.navigate('exams'); });
            s.querySelector('#tl-diag').addEventListener('click', () => { c(); localStorage.setItem('jedidiah_exams_subtab_v1', 'diagrams'); ctx.navigate('exams'); });
            s.querySelector('#tl-backup').addEventListener('click', () => { c(); openSettingSection = 'privacy'; setSubTab('settings'); });
          }
        });
      });
      return;
    }

    // Inner Hub Views (Vault / Media / Memories / Settings) with 1-tap Back to Hub + Quick Switcher
    container.innerHTML = `
      <div class="hub-sub-nav">
        <button id="btn-hub-back" class="btn btn-soft btn-xs" type="button">← Hub</button>
        <div class="sub-tabs" role="tablist" style="flex:1; margin-bottom:0;">
          <button class="sub-tab ${subTab === 'vault' ? 'active' : ''}" data-sub="vault" type="button">Vault (${vaultItems.length})</button>
          <button class="sub-tab ${subTab === 'media' ? 'active' : ''}" data-sub="media" type="button">Media (${mediaItems.length})</button>
          <button class="sub-tab ${subTab === 'memories' ? 'active' : ''}" data-sub="memories" type="button">Memories (${memories.length})</button>
          <button class="sub-tab ${subTab === 'settings' ? 'active' : ''}" data-sub="settings" type="button">Settings</button>
        </div>
      </div>
      <div id="hub-sub-view"></div>
    `;

    container.querySelector('#btn-hub-back')?.addEventListener('click', () => setSubTab('home'));
    container.querySelectorAll('.sub-tab').forEach((btn) => {
      btn.addEventListener('click', () => setSubTab(btn.dataset.sub));
    });

    const view = container.querySelector('#hub-sub-view');
    if (subTab === 'vault') renderVault(view, vaultItems);
    else if (subTab === 'media') renderMedia(view, mediaItems);
    else if (subTab === 'memories') renderMemories(view, memories);
    else await renderSettings(view);
  };

  /* ---------- 1. KNOWLEDGE & FORMULA VAULT ---------- */
  function renderVault(view, items) {
    const tags = ['All', ...Array.from(new Set([...VAULT_TAGS, ...items.map((v) => v.tag).filter(Boolean)]))];
    const q = vaultQuery.trim().toLowerCase();
    const filtered = items.filter((v) => {
      const tOk = vaultTag === 'All' || (v.tag || 'General') === vaultTag;
      const qOk = !q || `${v.title} ${v.content} ${v.fileName} ${v.tag}`.toLowerCase().includes(q);
      return tOk && qOk;
    });

    view.innerHTML = `
      <div class="card">
        <div class="card-header"><h2 class="card-title">Knowledge &amp; Formula Vault</h2><button id="v-add" class="btn btn-primary btn-sm" type="button">+ Note / File</button></div>
        <input id="v-search" class="input" type="search" value="${escapeHtml(vaultQuery)}" placeholder="Search formulas, saved exam solutions, or files..." style="margin-bottom:10px;" />
        <div class="chip-row">${tags.map((t) => `<button class="chip ${vaultTag === t ? 'active' : ''}" data-vt="${escapeHtml(t)}" type="button">${escapeHtml(t)}</button>`).join('')}</div>
        <div class="slot-list">
          ${filtered.map((v) => `
            <article class="vault-card" data-vid="${escapeHtml(v.id)}">
              <div style="display:flex; justify-content:space-between; gap:8px;">
                <strong>${escapeHtml(v.title)}</strong>
                <span class="badge">${escapeHtml(v.tag || 'General')}</span>
              </div>
              ${v.content ? `<div style="font-size:0.84rem; color:var(--text-secondary); white-space:pre-wrap;">${escapeHtml(v.content.slice(0, 180))}${v.content.length > 180 ? '...' : ''}</div>` : ''}
              ${v.fileName ? `<div style="font-size:0.76rem; color:var(--royal-600);">📎 ${escapeHtml(v.fileName)} (${formatBytes(v.fileSize)})</div>` : ''}
              <div style="display:flex; gap:6px;">
                <button class="btn btn-primary btn-xs" data-act="open" type="button">Open</button>
                <button class="btn btn-secondary btn-xs" data-act="edit" type="button">Edit</button>
                <button class="btn btn-danger btn-xs" data-act="del" type="button">✕</button>
              </div>
            </article>
          `).join('') || '<div class="empty-state">Save formula sheets, PDFs, or 1-tap solutions from CBT Review here.</div>'}
        </div>
      </div>
    `;

    view.querySelector('#v-add')?.addEventListener('click', () => openVaultModal(null));
    view.querySelector('#v-search')?.addEventListener('input', (e) => { vaultQuery = e.target.value; render(); });
    view.querySelectorAll('[data-vt]').forEach((b) => b.addEventListener('click', () => { vaultTag = b.dataset.vt; render(); }));
    view.querySelectorAll('.vault-card').forEach((card) => {
      const item = items.find((x) => x.id === card.dataset.vid);
      if (!item) return;
      card.querySelector('[data-act="open"]')?.addEventListener('click', () => openVaultViewer(item));
      card.querySelector('[data-act="edit"]')?.addEventListener('click', () => openVaultModal(item));
      card.querySelector('[data-act="del"]')?.addEventListener('click', async () => {
        if (!await confirmDialog('Delete Vault Item', `Delete "${item.title}"?`)) return;
        await ctx.db.remove(ctx.STORES.VAULT, item.id);
        render();
      });
    });
  }

  function openVaultViewer(item) {
    let url = item.fileBlob instanceof Blob ? URL.createObjectURL(item.fileBlob) : null;
    const isImage = (item.fileType || '').startsWith('image/');
    openModal(`
      <div class="card-header"><h3 class="card-title">${escapeHtml(item.title)}</h3><button id="vv-x" class="btn btn-secondary btn-xs" type="button">✕</button></div>
      ${item.content ? `<div id="vv-body" style="background:var(--bg-subtle); padding:12px; border-radius:10px; font-size:0.9rem; white-space:pre-wrap; margin-bottom:12px;">${escapeHtml(item.content)}</div>` : ''}
      ${url && isImage ? `<img src="${url}" style="width:100%; max-height:55dvh; object-fit:contain; border-radius:10px; margin-bottom:10px;" />` : ''}
      <div style="display:flex; gap:8px; justify-content:flex-end; flex-wrap:wrap;">
        ${item.fileBlob instanceof Blob ? `<button id="vv-export" class="btn btn-primary btn-xs" type="button">⬇ Save File</button>` : ''}
        ${item.content ? `<button id="vv-speak" class="btn btn-secondary btn-xs" type="button">🔊 Read</button>` : ''}
        <button id="vv-done" class="btn btn-navy btn-xs" type="button">Close</button>
      </div>
    `, {
      wide: true,
      onClose: () => { if (url) URL.revokeObjectURL(url); },
      onMount(sheet, close) {
        typesetMath(sheet.querySelector('#vv-body'));
        sheet.querySelector('#vv-x').addEventListener('click', close);
        sheet.querySelector('#vv-done').addEventListener('click', close);
        sheet.querySelector('#vv-export')?.addEventListener('click', () => {
          ctx.nativeBridge.exportFile(item.fileName || 'vault-file', item.fileBlob, item.fileType || 'application/octet-stream');
        });
        sheet.querySelector('#vv-speak')?.addEventListener('click', async () => {
          const lang = await ctx.db.getSetting('voice_lang', 'en-IN');
          ctx.nativeBridge.speak(`${item.title}. ${item.content}`, lang);
        });
      }
    });
  }

  function openVaultModal(existing) {
    openModal(`
      <div class="card-header"><h3 class="card-title">${existing ? 'Edit Vault Note' : 'New Vault Note'}</h3><button id="vm-x" class="btn btn-secondary btn-xs" type="button">✕</button></div>
      <form id="vm-form">
        <div class="form-group"><label class="form-label">Title</label><input id="vf-t" class="input" required value="${escapeHtml(existing?.title || '')}" /></div>
        <div class="form-group"><label class="form-label">Tag</label><input id="vf-g" class="input" value="${escapeHtml(existing?.tag || 'Formulas')}" /></div>
        <div class="form-group"><label class="form-label">Notes / LaTeX Formulas</label><textarea id="vf-c" class="textarea" rows="5">${escapeHtml(existing?.content || '')}</textarea></div>
        <div class="form-group"><label class="form-label">Attach File (Optional)</label><input id="vf-f" class="input" type="file" accept=".pdf,image/*,.txt,.md" /></div>
        <button class="btn btn-primary" type="submit" style="width:100%;">Save</button>
      </form>
    `, {
      onMount(sheet, close) {
        sheet.querySelector('#vm-x').addEventListener('click', close);
        sheet.querySelector('#vm-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const file = sheet.querySelector('#vf-f').files?.[0] || null;
          const rec = {
            ...(existing || {}),
            title: sheet.querySelector('#vf-t').value.trim(),
            tag: sheet.querySelector('#vf-g').value.trim() || 'General',
            content: sheet.querySelector('#vf-c').value.trim()
          };
          if (file) { rec.fileBlob = file; rec.fileName = file.name; rec.fileType = file.type; rec.fileSize = file.size; }
          await ctx.db.put(ctx.STORES.VAULT, rec);
          close();
          toast('Saved to Vault', 'success');
          render();
        });
      }
    });
  }

  /* ---------- 2. OFFLINE MEDIA VAULT ---------- */
  function renderMedia(view, allMedia) {
    const audio = allMedia.filter((m) => m.type === 'audio');
    const photo = allMedia.filter((m) => m.type === 'photo');
    const video = allMedia.filter((m) => m.type === 'video');
    const dockState = ctx.audioDock.getState();
    const acceptMap = { audio: 'audio/*', photo: 'image/*', video: 'video/*' };

    view.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div style="display:flex; gap:6px;">
            <button class="btn ${mediaType === 'audio' ? 'btn-primary' : 'btn-secondary'} btn-xs" data-mt="audio" type="button">Audio (${audio.length})</button>
            <button class="btn ${mediaType === 'photo' ? 'btn-primary' : 'btn-secondary'} btn-xs" data-mt="photo" type="button">Photos (${photo.length})</button>
            <button class="btn ${mediaType === 'video' ? 'btn-primary' : 'btn-secondary'} btn-xs" data-mt="video" type="button">Videos (${video.length})</button>
          </div>
          <div style="display:flex; gap:6px;">
            <input id="md-in" type="file" accept="${acceptMap[mediaType]}" multiple class="hidden" />
            <button id="md-pick" class="btn btn-primary btn-xs" type="button">+ Import</button>
            ${mediaType === 'audio' && audio.length ? '<button id="md-play-all" class="btn btn-navy btn-xs" type="button">▶ Play All</button>' : ''}
          </div>
        </div>
        <div id="md-body"></div>
      </div>
    `;

    view.querySelectorAll('[data-mt]').forEach((b) => b.addEventListener('click', () => { mediaType = b.dataset.mt; render(); }));
    const fileIn = view.querySelector('#md-in');
    view.querySelector('#md-pick')?.addEventListener('click', () => fileIn.click());
    fileIn?.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      for (const f of files) {
        await ctx.db.put(ctx.STORES.MEDIA, { type: mediaType, title: f.name.replace(/\.[^/.]+$/, ''), fileName: f.name, mimeType: f.type, size: f.size, blob: f });
      }
      if (files.length) toast(`Saved ${files.length} file(s) offline`, 'success');
      render();
    });
    view.querySelector('#md-play-all')?.addEventListener('click', () => { ctx.audioDock.loadQueue(audio, 0, true); render(); });

    const body = view.querySelector('#md-body');
    if (mediaType === 'audio') {
      body.innerHTML = `<div class="slot-list">${audio.map((t, i) => `
        <div class="media-row ${dockState.track?.id === t.id ? 'is-playing' : ''}" data-idx="${i}">
          <div style="min-width:0; flex:1;"><strong>${escapeHtml(t.title)}</strong><div style="font-size:0.74rem; color:var(--text-muted);">${formatBytes(t.size)}</div></div>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-primary btn-xs" data-act="play" type="button">${dockState.track?.id === t.id && dockState.playing ? 'Pause' : 'Play'}</button>
            <button class="btn btn-danger btn-xs" data-act="del" type="button">✕</button>
          </div>
        </div>
      `).join('') || '<div class="empty-state">Import MP3/WAV/M4A files for Focus Mode &amp; offline playback.</div>'}</div>`;
      body.querySelectorAll('.media-row').forEach((row) => {
        const idx = Number(row.dataset.idx);
        const tr = audio[idx];
        row.querySelector('[data-act="play"]')?.addEventListener('click', () => {
          if (ctx.audioDock.getState().track?.id === tr.id) ctx.audioDock.toggle();
          else ctx.audioDock.loadQueue(audio, idx, true);
          render();
        });
        row.querySelector('[data-act="del"]')?.addEventListener('click', async () => {
          if (!await confirmDialog('Delete Track', `Remove "${tr.title}"?`)) return;
          ctx.audioDock.removeTrackById(tr.id);
          await ctx.db.remove(ctx.STORES.MEDIA, tr.id);
          render();
        });
      });
    } else if (mediaType === 'photo') {
      body.innerHTML = photo.length ? `<div class="photo-grid">${photo.map((p) => {
        const u = p.blob ? trackUrl(p.blob) : '';
        return `<div class="photo-tile" data-pid="${escapeHtml(p.id)}">${u ? `<img src="${u}" loading="lazy" />` : ''}<div class="photo-tile__cap">${escapeHtml(p.title)}</div></div>`;
      }).join('')}</div>` : '<div class="empty-state">No offline photos yet.</div>';
      body.querySelectorAll('.photo-tile').forEach((tile) => {
        const item = photo.find((p) => p.id === tile.dataset.pid);
        if (!item) return;
        tile.addEventListener('click', () => {
          const u = item.blob ? URL.createObjectURL(item.blob) : '';
          openModal(`
            <div class="card-header"><h3 class="card-title">${escapeHtml(item.title)}</h3><button id="ph-x" class="btn btn-secondary btn-xs" type="button">✕</button></div>
            ${u ? `<img src="${u}" style="width:100%; max-height:60dvh; object-fit:contain; border-radius:10px;" />` : ''}
            <div style="display:flex; justify-content:flex-end; margin-top:10px;"><button id="ph-del" class="btn btn-danger btn-xs" type="button">Delete</button></div>
          `, {
            onClose: () => { if (u) URL.revokeObjectURL(u); },
            onMount(sheet, close) {
              sheet.querySelector('#ph-x').addEventListener('click', close);
              sheet.querySelector('#ph-del').addEventListener('click', async () => {
                await ctx.db.remove(ctx.STORES.MEDIA, item.id);
                close();
                render();
              });
            }
          });
        });
      });
    } else {
      body.innerHTML = `<div class="slot-list">${video.map((v) => `
        <div class="media-row" data-vid="${escapeHtml(v.id)}">
          <div style="min-width:0; flex:1;"><strong>🎬 ${escapeHtml(v.title)}</strong><div style="font-size:0.74rem; color:var(--text-muted);">${formatBytes(v.size)}</div></div>
          <div style="display:flex; gap:6px;"><button class="btn btn-primary btn-xs" data-act="watch" type="button">Watch</button><button class="btn btn-danger btn-xs" data-act="del" type="button">✕</button></div>
        </div>
      `).join('') || '<div class="empty-state">No offline videos yet.</div>'}</div>`;
      body.querySelectorAll('.media-row').forEach((row) => {
        const v = video.find((x) => x.id === row.dataset.vid);
        if (!v) return;
        row.querySelector('[data-act="watch"]')?.addEventListener('click', () => {
          const u = v.blob ? URL.createObjectURL(v.blob) : '';
          openModal(`
            <div class="card-header"><h3 class="card-title">${escapeHtml(v.title)}</h3><button id="vd-x" class="btn btn-secondary btn-xs" type="button">✕</button></div>
            ${u ? `<video src="${u}" controls autoplay playsinline style="width:100%; max-height:60dvh; border-radius:10px; background:#000;"></video>` : ''}
          `, { onClose: () => { if (u) URL.revokeObjectURL(u); }, onMount(s, c) { s.querySelector('#vd-x').addEventListener('click', c); } });
        });
        row.querySelector('[data-act="del"]')?.addEventListener('click', async () => {
          if (!await confirmDialog('Delete Video', `Remove "${v.title}"?`)) return;
          await ctx.db.remove(ctx.STORES.MEDIA, v.id);
          render();
        });
      });
    }
  }

  /* ---------- 3. LOCAL MEMORIES ---------- */
  function renderMemories(view, memories) {
    const q = memQuery.trim().toLowerCase();
    const filtered = memories.filter((m) => (memCat === 'All' || (m.category || 'Other') === memCat) && (!q || `${m.key} ${m.fact}`.toLowerCase().includes(q)));
    view.innerHTML = `
      <div class="card">
        <div class="card-header"><h2 class="card-title">Local Memory Manager</h2><button id="m-add" class="btn btn-primary btn-sm" type="button">+ Memory</button></div>
        <input id="m-search" class="input" type="search" value="${escapeHtml(memQuery)}" placeholder="Search memories..." style="margin-bottom:10px;" />
        <div class="chip-row">${MEMORY_CATS.map((c) => `<button class="chip ${memCat === c ? 'active' : ''}" data-mc="${c}" type="button">${c}</button>`).join('')}</div>
        <div class="slot-list">
          ${filtered.map((m) => `
            <div class="memory-card" data-mid="${escapeHtml(m.id)}">
              <div style="display:flex; justify-content:space-between; gap:8px;"><strong>${escapeHtml(m.key)}</strong><span class="badge badge--navy">${escapeHtml(m.category || 'Other')}</span></div>
              <div style="font-size:0.86rem; color:var(--text-secondary); white-space:pre-wrap;">${escapeHtml(m.fact)}</div>
              <div style="display:flex; gap:6px;"><button class="btn btn-secondary btn-xs" data-act="edit" type="button">Edit</button><button class="btn btn-danger btn-xs" data-act="del" type="button">✕</button></div>
            </div>
          `).join('') || '<div class="empty-state">Store private facts for offline Semantic Search &amp; Voice recall.</div>'}
        </div>
      </div>
    `;
    view.querySelector('#m-add')?.addEventListener('click', () => openMemModal(null));
    view.querySelector('#m-search')?.addEventListener('input', (e) => { memQuery = e.target.value; render(); });
    view.querySelectorAll('[data-mc]').forEach((b) => b.addEventListener('click', () => { memCat = b.dataset.mc; render(); }));
    view.querySelectorAll('.memory-card').forEach((card) => {
      const m = memories.find((x) => x.id === card.dataset.mid);
      if (!m) return;
      card.querySelector('[data-act="edit"]')?.addEventListener('click', () => openMemModal(m));
      card.querySelector('[data-act="del"]')?.addEventListener('click', async () => {
        if (!await confirmDialog('Delete Memory', `Remove "${m.key}"?`)) return;
        await ctx.db.remove(ctx.STORES.MEMORIES, m.id);
        render();
      });
    });
  }

  function openMemModal(existing) {
    openModal(`
      <div class="card-header"><h3 class="card-title">${existing ? 'Edit Memory' : 'New Memory'}</h3><button id="mm-x" class="btn btn-secondary btn-xs" type="button">✕</button></div>
      <form id="mm-form">
        <div class="form-group"><label class="form-label">Category</label><select id="mf-c" class="select">${MEMORY_CATS.filter((c) => c !== 'All').map((c) => `<option value="${c}" ${existing?.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
        <div class="form-group"><label class="form-label">Label</label><input id="mf-k" class="input" required value="${escapeHtml(existing?.key || '')}" /></div>
        <div class="form-group"><label class="form-label">Detail</label><textarea id="mf-f" class="textarea" rows="4" required>${escapeHtml(existing?.fact || '')}</textarea></div>
        <button class="btn btn-primary" type="submit" style="width:100%;">Save</button>
      </form>
    `, {
      onMount(sheet, close) {
        sheet.querySelector('#mm-x').addEventListener('click', close);
        sheet.querySelector('#mm-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          await ctx.db.put(ctx.STORES.MEMORIES, {
            ...(existing || {}),
            category: sheet.querySelector('#mf-c').value,
            key: sheet.querySelector('#mf-k').value.trim(),
            fact: sheet.querySelector('#mf-f').value.trim()
          });
          close();
          toast('Memory saved', 'success');
          render();
        });
      }
    });
  }

  /* ---------- 4. SHOWCASE SETTINGS SCREEN (ALL EXISTING CONTROLS PRESERVED) ---------- */
  async function renderSettings(view) {
    const [
      userName, userRole, voiceLang, alarmDiff, theme, showWord, dailyGoal,
      permStatus, diagStats, counts
    ] = await Promise.all([
      ctx.db.getSetting('user_name', 'Srujan'),
      ctx.db.getSetting('user_role', 'EE Aspirant'),
      ctx.db.getSetting('voice_lang', 'en-IN'),
      ctx.db.getSetting('alarm_difficulty', 'medium'),
      ctx.db.getSetting('theme', 'light'),
      ctx.db.getSetting('show_word_tab', true),
      ctx.db.getSetting('daily_goal_tests', 2),
      ctx.nativeBridge.getAlarmPermissionStatus(),
      ctx.db.getDiagramStats(),
      Promise.all([
        ctx.db.getActive(ctx.STORES.TIMETABLE_PROFILES),
        ctx.db.getActive(ctx.STORES.TESTS),
        ctx.db.getActive(ctx.STORES.ATTEMPTS),
        ctx.db.getActive(ctx.STORES.DIARY),
        ctx.db.getActive(ctx.STORES.VAULT),
        ctx.db.getActive(ctx.STORES.MEDIA)
      ])
    ]);

    const cStatus = ctx.cloud.getStatus();
    const googleWebClientId = await ctx.cloud.getGoogleWebClientId();
    const isOpen = (id) => openSettingSection === id;

    view.innerHTML = `
      <!-- Showcase Profile Card -->
      <div class="card settings-profile-card" id="st-profile-toggle" style="cursor:pointer;">
        <div class="header-avatar" style="width:52px; height:52px; font-size:1.35rem;">${escapeHtml((userName || 'S').trim().charAt(0).toUpperCase())}</div>
        <div style="flex:1; min-width:0;">
          <div style="font-size:1.05rem; font-weight:800; color:var(--text-primary);">${escapeHtml(userName)}</div>
          <div style="font-size:0.8rem; color:var(--text-secondary);">${escapeHtml(userRole)} · ${escapeHtml(ctx.nativeBridge.platform().toUpperCase())}</div>
        </div>
        <span class="chevron-arrow">${isOpen('profile') ? '⌄' : '›'}</span>
      </div>
      ${isOpen('profile') ? `
        <div class="card settings-drawer">
          <div class="form-row">
            <div class="form-group"><label class="form-label">Name</label><input id="st-name" class="input" value="${escapeHtml(userName)}" /></div>
            <div class="form-group"><label class="form-label">Tagline / Track</label><input id="st-role" class="input" value="${escapeHtml(userRole)}" /></div>
          </div>
          <button id="st-name-save" class="btn btn-primary btn-sm" type="button">Save Profile</button>
        </div>
      ` : ''}

      <!-- Showcase 6-Row Grouped Settings Stack -->
      <div class="settings-group-stack">
        <!-- 1. Cloud Sync -->
        <div class="settings-acc-item">
          <button class="settings-list-row" data-sec="cloud" type="button">
            <div class="settings-row-ico">☁️</div>
            <div class="settings-row-copy">
              <strong>Cloud Sync</strong>
              <span>${cStatus.user ? `Connected (${escapeHtml(cStatus.user.email || 'Active')})` : 'Selective Sync &amp; Backup'}</span>
            </div>
            <span class="chevron-arrow">${isOpen('cloud') ? '⌄' : '›'}</span>
          </button>
          ${isOpen('cloud') ? `
            <div class="settings-drawer-inner">
              <div class="setting-row">
                <div><div class="setting-info__title">Enable Firebase Exam Sync</div><div class="setting-info__desc">Syncs Tests, Attempts &amp; Bookmarks across devices</div></div>
                <label class="switch"><input id="st-cloud" type="checkbox" ${cStatus.enabled ? 'checked' : ''} /><span class="switch-slider"></span></label>
              </div>

              <div style="padding-top:10px; display:flex; flex-direction:column; gap:10px;">
                ${ctx.nativeBridge.isNative() ? `
                  <div style="background:var(--bg-subtle); border:1px solid var(--border); border-radius:12px; padding:10px;">
                    <div style="font-size:0.75rem; font-weight:700; color:var(--text-secondary); margin-bottom:5px;">
                      Google Web Client ID (Required once for Android APK)
                    </div>
                    <div style="display:flex; gap:6px; align-items:center;">
                      <input id="cl-web-cid" class="input" type="text" value="${escapeHtml(googleWebClientId)}" placeholder="704532603753-xxxx.apps.googleusercontent.com" style="font-size:0.76rem; padding:7px 9px;" />
                      <button id="cl-save-cid" class="btn btn-soft btn-xs" type="button" style="white-space:nowrap;">Save</button>
                    </div>
                    <div style="font-size:0.7rem; color:var(--text-muted); margin-top:4px;">
                      Firebase Console → Authentication → Google → Web SDK configuration → Web client ID
                    </div>
                  </div>
                ` : ''}

                ${cStatus.user ? `
                  <div style="font-size:0.84rem;">Signed in as <strong>${escapeHtml(cStatus.user.email || cStatus.user.uid)}</strong></div>
                  <div style="display:flex; gap:8px; flex-wrap:wrap;">
                    <button id="cl-sync" class="btn btn-primary btn-xs" type="button">🔄 Sync Now</button>
                    <button id="cl-pull-history" class="btn btn-soft btn-xs" type="button">📥 Load Test History</button>
                    <button id="cl-drive" class="btn btn-secondary btn-xs" type="button">☁️ ${cStatus.driveConnected ? 'Reconnect Drive' : 'Connect Google Drive'}</button>
                    <button id="cl-out" class="btn btn-danger btn-xs" type="button">Sign Out</button>
                  </div>
                ` : `
                  <button id="cl-google" class="btn btn-primary btn-sm" type="button" style="width:100%;">
                    🔐 Continue with Google + Drive
                  </button>
                  <details style="margin-top:2px;">
                    <summary style="font-size:0.78rem; font-weight:700; color:var(--text-secondary); cursor:pointer;">Or sign in with Email &amp; Password</summary>
                    <form id="cl-login-form" style="display:flex; flex-direction:column; gap:8px; margin-top:8px;">
                      <input id="cl-email" class="input" type="email" placeholder="Firebase Email" required />
                      <input id="cl-pass" class="input" type="password" placeholder="Password (min 6 chars)" required minlength="6" />
                      <div style="display:flex; gap:8px; flex-wrap:wrap;">
                        <button class="btn btn-secondary btn-xs" type="submit">Sign In (Email)</button>
                        <button id="cl-signup" class="btn btn-soft btn-xs" type="button">Create Account</button>
                      </div>
                    </form>
                  </details>
                `}
              </div>
            </div>
          ` : ''}
        </div>

        <!-- 2. Appearance -->
        <div class="settings-acc-item">
          <button class="settings-list-row" data-sec="appearance" type="button">
            <div class="settings-row-ico">🌗</div>
            <div class="settings-row-copy">
              <strong>Appearance</strong>
              <span>Light / Dark Mode · Journal Word Tab</span>
            </div>
            <span class="chevron-arrow">${isOpen('appearance') ? '⌄' : '›'}</span>
          </button>
          ${isOpen('appearance') ? `
            <div class="settings-drawer-inner">
              <div class="setting-row">
                <div><div class="setting-info__title">Theme</div><div class="setting-info__desc">CBT Exam Mode always stays Low-Strain Light</div></div>
                <select id="st-theme" class="select" style="width:auto;"><option value="light" ${theme !== 'dark' ? 'selected' : ''}>Light</option><option value="dark" ${theme === 'dark' ? 'selected' : ''}>Dark</option></select>
              </div>
              <div class="setting-row">
                <div><div class="setting-info__title">Show Word Tab in Journal</div><div class="setting-info__desc">Toggle Mood Verses &amp; Parables visibility</div></div>
                <label class="switch"><input id="st-word" type="checkbox" ${showWord ? 'checked' : ''} /><span class="switch-slider"></span></label>
              </div>
            </div>
          ` : ''}
        </div>

        <!-- 3. Notifications (Alarms & Reminders) -->
        <div class="settings-acc-item">
          <button class="settings-list-row" data-sec="notifications" type="button">
            <div class="settings-row-ico">🔔</div>
            <div class="settings-row-copy">
              <strong>Notifications</strong>
              <span>Alarms &amp; Reminders · Daily Mock Goal</span>
            </div>
            <span class="chevron-arrow">${isOpen('notifications') ? '⌄' : '›'}</span>
          </button>
          ${isOpen('notifications') ? `
            <div class="settings-drawer-inner">
              <div class="setting-row">
                <div><div class="setting-info__title">Default Alarm Difficulty</div><div class="setting-info__desc">Challenge level for new wake-up alarms</div></div>
                <select id="st-diff" class="select" style="width:auto;"><option value="easy" ${alarmDiff === 'easy' ? 'selected' : ''}>Easy</option><option value="medium" ${alarmDiff === 'medium' ? 'selected' : ''}>Medium</option><option value="hard" ${alarmDiff === 'hard' ? 'selected' : ''}>Hard</option></select>
              </div>
              <div class="setting-row">
                <div><div class="setting-info__title">Daily Mock Target</div><div class="setting-info__desc">Used for weekly Progress target bar</div></div>
                <input id="st-goal" class="input" type="number" min="1" max="10" value="${dailyGoal}" style="width:74px; padding:6px 8px;" />
              </div>
              ${ctx.nativeBridge.isNative() ? `
                <div style="padding-top:10px;">
                  <div style="font-size:0.8rem; font-weight:800; margin-bottom:6px;">Android Alarm Health (SDK ${permStatus?.sdkInt || ''})</div>
                  <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:8px;">
                    <span class="badge ${permStatus?.notifications ? 'badge--green' : 'badge--danger'}">Notifications: ${permStatus?.notifications ? 'OK' : 'Off'}</span>
                    <span class="badge ${permStatus?.exactAlarm ? 'badge--green' : 'badge--amber'}">Exact Alarms: ${permStatus?.exactAlarm ? 'OK' : 'Allow'}</span>
                    <span class="badge ${permStatus?.fullScreenIntent ? 'badge--green' : 'badge--amber'}">Lock Screen: ${permStatus?.fullScreenIntent ? 'OK' : 'Allow'}</span>
                  </div>
                  <div style="display:flex; gap:6px; flex-wrap:wrap;">
                    <button id="perm-exact" class="btn btn-secondary btn-xs" type="button">Exact Alarm Settings</button>
                    <button id="perm-fs" class="btn btn-secondary btn-xs" type="button">Full-Screen Settings</button>
                    <button id="perm-notif" class="btn btn-secondary btn-xs" type="button">Notification Settings</button>
                  </div>
                </div>
              ` : ''}
            </div>
          ` : ''}
        </div>

        <!-- 4. AI & Voice (Jonathan AI Settings) -->
        <div class="settings-acc-item">
          <button class="settings-list-row" data-sec="ai" type="button">
            <div class="settings-row-ico">🎙️</div>
            <div class="settings-row-copy">
              <strong>AI &amp; Voice</strong>
              <span>Jonathan AI Settings · Custom Offline KB</span>
            </div>
            <span class="chevron-arrow">${isOpen('ai') ? '⌄' : '›'}</span>
          </button>
          ${isOpen('ai') ? `
            <div class="settings-drawer-inner">
              <div class="setting-row">
                <div><div class="setting-info__title">Voice Language</div><div class="setting-info__desc">TTS &amp; Jonathan AI Companion default</div></div>
                <select id="st-lang" class="select" style="width:auto;"><option value="en-IN" ${voiceLang === 'en-IN' ? 'selected' : ''}>English (en-IN)</option><option value="te-IN" ${voiceLang === 'te-IN' ? 'selected' : ''}>తెలుగు (te-IN)</option></select>
              </div>
              <div style="display:flex; gap:8px; flex-wrap:wrap; padding-top:10px;">
                <button id="btn-import-kb" class="btn btn-soft btn-sm" type="button">🧠 Import Custom AI KB JSON</button>
                <input id="kb-in" type="file" accept="application/json,.json" class="hidden" />
                <button id="btn-open-ai-now" class="btn btn-primary btn-sm" type="button">✦ Open Jonathan AI</button>
              </div>
            </div>
          ` : ''}
        </div>

        <!-- 5. Privacy & Security (Your Data, Your Control) -->
        <div class="settings-acc-item">
          <button class="settings-list-row" data-sec="privacy" type="button">
            <div class="settings-row-ico">🛡️</div>
            <div class="settings-row-copy">
              <strong>Privacy &amp; Security</strong>
              <span>Your Data, Your Control · ${diagStats.count} cached diagrams</span>
            </div>
            <span class="chevron-arrow">${isOpen('privacy') ? '⌄' : '›'}</span>
          </button>
          ${isOpen('privacy') ? `
            <div class="settings-drawer-inner">
              <div style="font-size:0.82rem; color:var(--text-secondary); margin-bottom:10px;">
                Diagram WebP cache: <strong>${diagStats.count}</strong> images (${formatBytes(diagStats.totalBytes)})
              </div>
              <div style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:12px;">
                <button id="bk-drive-up" class="btn btn-primary btn-sm" type="button">☁️ Backup All to Drive</button>
                <button id="bk-drive-dl" class="btn btn-soft btn-sm" type="button">☁️ Restore from Drive</button>
                <button id="bk-imp" class="btn btn-secondary btn-sm" type="button">⬆ Import Local JSON</button>
                <input id="bk-in" type="file" accept="application/json,.json" class="hidden" />
                <button id="bk-clear-diag" class="btn btn-danger btn-sm" type="button">Clear Diagram Cache</button>
              </div>
              <div class="db-counts-grid">
                ${[['Profiles', counts[0].length], ['Tests', counts[1].length], ['Attempts', counts[2].length], ['Diary', counts[3].length], ['Vault', counts[4].length], ['Media', counts[5].length]].map(([l, c]) => `
                  <div class="stat-tile"><div class="stat-tile__val">${c}</div><div class="stat-tile__label">${l}</div></div>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </div>

        <!-- 6. About Jedidiah -->
        <div class="settings-acc-item">
          <button class="settings-list-row" data-sec="about" type="button">
            <div class="settings-row-ico settings-row-ico--img"><img src="./assets/icons/app-icon-192.png" alt="Jedidiah" /></div>
            <div class="settings-row-copy">
              <strong>About Jedidiah</strong>
              <span>Version 2.1.0 · User Guide &amp; Welcome Screen</span>
            </div>
            <span class="chevron-arrow">${isOpen('about') ? '⌄' : '›'}</span>
          </button>
          ${isOpen('about') ? `
            <div class="settings-drawer-inner">
              <div style="display:flex; gap:8px; flex-wrap:wrap; padding-top:6px;">
                <button id="btn-open-guide" class="btn btn-navy btn-sm" type="button">📘 User Guide &amp; Shortcuts</button>
                <button id="btn-replay-splash" class="btn btn-soft btn-sm" type="button">✨ Preview Welcome Screen</button>
              </div>
            </div>
          ` : ''}
        </div>
      </div>

      <!-- Showcase Bottom Full-Width Export Backup Button -->
      <button id="bk-exp" class="settings-export-btn" type="button">⬇ Export Backup</button>
    `;

    view.querySelector('#st-profile-toggle')?.addEventListener('click', () => {
      openSettingSection = openSettingSection === 'profile' ? null : 'profile';
      render();
    });
    view.querySelectorAll('[data-sec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openSettingSection = openSettingSection === btn.dataset.sec ? null : btn.dataset.sec;
        render();
      });
    });

    view.querySelector('#st-name-save')?.addEventListener('click', async () => {
      await ctx.db.setSetting('user_name', view.querySelector('#st-name').value.trim() || 'Srujan');
      await ctx.db.setSetting('user_role', view.querySelector('#st-role').value.trim() || 'EE Aspirant');
      ctx.refreshHeader?.();
      toast('Profile saved', 'success');
      render();
    });
    view.querySelector('#st-theme')?.addEventListener('change', (e) => ctx.applyTheme(e.target.value));
    view.querySelector('#st-lang')?.addEventListener('change', async (e) => { await ctx.db.setSetting('voice_lang', e.target.value); toast('Voice language updated'); });
    view.querySelector('#st-word')?.addEventListener('change', async (e) => { await ctx.db.setSetting('show_word_tab', e.target.checked); toast('Journal Word tab preference updated'); });
    view.querySelector('#st-diff')?.addEventListener('change', async (e) => { await ctx.db.setSetting('alarm_difficulty', e.target.value); });
    view.querySelector('#st-goal')?.addEventListener('change', async (e) => { await ctx.db.setSetting('daily_goal_tests', Math.max(1, Number(e.target.value) || 2)); });
    view.querySelector('#btn-open-ai-now')?.addEventListener('click', () => window.dispatchEvent(new CustomEvent('jedidiah:open-voice')));
    view.querySelector('#btn-replay-splash')?.addEventListener('click', () => ctx.showSplashScreen?.(0));

    view.querySelector('#st-cloud')?.addEventListener('change', async (e) => { await ctx.cloud.setEnabled(e.target.checked); render(); });
    view.querySelector('#cl-save-cid')?.addEventListener('click', async () => {
      const val = view.querySelector('#cl-web-cid')?.value?.trim() || '';
      await ctx.cloud.setGoogleWebClientId(val);
      toast(val ? 'Google Web Client ID saved!' : 'Cleared Web Client ID', 'success');
    });
    view.querySelector('#cl-sync')?.addEventListener('click', () => ctx.cloud.syncNow());
    view.querySelector('#cl-pull-history')?.addEventListener('click', async () => { await ctx.cloud.loadTestHistory(); render(); });
    view.querySelector('#cl-out')?.addEventListener('click', async () => { await ctx.cloud.signOut(); render(); });
    view.querySelector('#cl-google')?.addEventListener('click', async () => {
      try {
        const cidInput = view.querySelector('#cl-web-cid');
        if (cidInput && cidInput.value.trim()) await ctx.cloud.setGoogleWebClientId(cidInput.value.trim());
        await ctx.cloud.signInGoogle({ includeDrive: true });
        toast('Signed in with Google!', 'success');
        render();
      } catch (err) { toast(err?.message || 'Google Sign-In failed', 'warn', 4500); }
    });
    view.querySelector('#cl-drive')?.addEventListener('click', async () => {
      try {
        const cidInput = view.querySelector('#cl-web-cid');
        if (cidInput && cidInput.value.trim()) await ctx.cloud.setGoogleWebClientId(cidInput.value.trim());
        await ctx.cloud.signInGoogleWithDrive();
        toast('Google Drive connected!', 'success');
        render();
      } catch (err) { toast(err?.message || 'Drive connection failed', 'warn', 4500); }
    });
    view.querySelector('#cl-login-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await ctx.cloud.signInEmail(view.querySelector('#cl-email').value.trim(), view.querySelector('#cl-pass').value); render(); }
      catch (err) { toast(err.message, 'error'); }
    });
    view.querySelector('#cl-signup')?.addEventListener('click', async () => {
      try { await ctx.cloud.signInEmail(view.querySelector('#cl-email').value.trim(), view.querySelector('#cl-pass').value, { isSignUp: true, displayName: userName }); render(); }
      catch (err) { toast(err.message, 'error'); }
    });

    view.querySelector('#perm-exact')?.addEventListener('click', () => ctx.nativeBridge.openAlarmSettings('exact'));
    view.querySelector('#perm-fs')?.addEventListener('click', () => ctx.nativeBridge.openAlarmSettings('fullscreen'));
    view.querySelector('#perm-notif')?.addEventListener('click', () => ctx.nativeBridge.openAlarmSettings('notifications'));

    view.querySelector('#bk-drive-up')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true; btn.textContent = 'Uploading...';
      try {
        const up = await ctx.cloud.backupAllToDrive();
        toast(`Full backup saved to Drive: ${up.filename}`, 'success', 3600);
      } catch (err) { toast(err?.message || 'Drive backup failed', 'warn', 4500); }
      finally { btn.disabled = false; btn.textContent = '☁️ Backup All to Drive'; }
    });
    view.querySelector('#bk-drive-dl')?.addEventListener('click', async () => {
      try {
        await ctx.cloud.restoreBackupFromDrive(async (fileMeta) => {
          await syncActiveProfileAlarms();
          toast(`Restored ${fileMeta.name} & re-synced native alarms!`, 'success', 3800);
          render();
        });
      } catch (err) { toast(err?.message || 'Drive restore failed', 'warn', 4500); }
    });
    view.querySelector('#bk-exp')?.addEventListener('click', async () => {
      const data = await ctx.db.exportJSON();
      await ctx.nativeBridge.exportFile(`jedidiah-backup-${todayISO()}.json`, data, 'application/json');
    });
    const bkIn = view.querySelector('#bk-in');
    view.querySelector('#bk-imp')?.addEventListener('click', () => bkIn.click());
    bkIn?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        await ctx.db.importJSON(JSON.parse(await f.text()));
        await syncActiveProfileAlarms();
        toast('Backup restored & native alarms re-synced!', 'success');
        render();
      } catch (err) { toast(`Import failed: ${err.message}`, 'error'); }
      bkIn.value = '';
    });
    view.querySelector('#bk-clear-diag')?.addEventListener('click', async () => {
      if (!await confirmDialog('Clear Diagram Cache', 'Remove all locally cached WebP exam diagrams?')) return;
      await ctx.db.clear(ctx.STORES.DIAGRAMS);
      toast('Diagram cache cleared');
      render();
    });

    const kbIn = view.querySelector('#kb-in');
    view.querySelector('#btn-import-kb')?.addEventListener('click', () => kbIn.click());
    kbIn?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        if (Array.isArray(parsed) && parsed[0]?.utterances_en) {
          await ctx.db.put(ctx.STORES.CUSTOM_KB, { id: `everyday_${Date.now()}`, kind: 'everyday', items: parsed });
          invalidateKBCache();
          toast(`Imported ${parsed.length} custom Everyday AI cases!`, 'success');
        } else if (parsed && typeof parsed === 'object') {
          await ctx.db.put(ctx.STORES.CUSTOM_KB, { id: `verses_${Date.now()}`, kind: 'verses', map: parsed });
          invalidateKBCache();
          toast('Imported custom Verses lookup!', 'success');
        }
      } catch (err) { toast(`KB Import failed: ${err.message}`, 'error'); }
      kbIn.value = '';
    });

    view.querySelector('#btn-open-guide')?.addEventListener('click', () => {
      openModal(`
        <div class="card-header"><h3 class="card-title">📘 Jedidiah Quick Guide &amp; Shortcuts</h3><button id="gd-x" class="btn btn-secondary btn-xs" type="button">✕</button></div>
        <ol style="padding-left:18px; font-size:0.86rem; line-height:1.65; color:var(--text-secondary);">
          <li><strong>Full-Day Timetable Profiles (Today):</strong> Create or AI-import (Prompt 3) entire day schedules + strict alarms, link slots to mock tests, and sync alarms in 1 tap.</li>
          <li><strong>PYQ to CBT Mock (Exams → AI Import):</strong> Copy RICECO Prompts 1 &amp; 2, paste the JSON + drop your diagrams ZIP, customize Section × Format marking, and save.</li>
          <li><strong>Jonathan AI Companion (✦ AI):</strong> Control alarms, timetable slots, focus timer, tasks, diary, prayers, and music naturally in English, Telugu, or Tenglish — with 1-tap Undo!</li>
          <li><strong>Unified Progress &amp; 3D Diary:</strong> Focus minutes + CBT minutes combine automatically in Progress, and Journal → 3D Diary lets you stamp today's prep summary in 1 tap.</li>
        </ol>
        <div class="table-wrap" style="margin-top:10px;">
          <table>
            <thead><tr><th>Action</th><th>Control</th></tr></thead>
            <tbody>
              <tr><td>Global Semantic Search</td><td><code>Ctrl + K</code> or 🔍</td></tr>
              <tr><td>Strike-Through Option</td><td>Right-click (Desktop) or ✕ button (Mobile)</td></tr>
              <tr><td>Paste Diagram Screenshot</td><td>Click slot in Diagrams + <code>Ctrl + V</code></td></tr>
            </tbody>
          </table>
        </div>
      `, { wide: true, onMount(s, c) { s.querySelector('#gd-x').addEventListener('click', c); } });
    });
  }

  await render();
  return () => { revokeUrls(); ctx.nativeBridge.stopSpeaking(); };
}
