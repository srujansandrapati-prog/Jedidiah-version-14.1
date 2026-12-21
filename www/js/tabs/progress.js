import {
  escapeHtml,
  todayISO, localISODate,
  toast,
  openModal,
  confirmDialog,
  formatTimeAgo
} from '../core/ui.js';
import { openAttemptReview } from '../exams/cbt-engine.js';

function calcGoalProgress(goal) {
  if (Array.isArray(goal.milestones) && goal.milestones.length > 0) {
    const done = goal.milestones.filter((m) => m.done).length;
    return Math.round((done / goal.milestones.length) * 100);
  }
  return Math.max(0, Math.min(100, Number(goal.progress) || 0));
}

function getLast7Days() {
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const label = d.toLocaleDateString('en-IN', { weekday: 'short' });
    days.push({ iso, label });
  }
  return days;
}

function chartPalette() {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  return {
    text: dark ? '#A9BDD9' : '#475569',
    grid: dark ? 'rgba(148,163,184,0.14)' : 'rgba(148,163,184,0.22)'
  };
}

export async function mount(container, ctx) {
  let subTab = localStorage.getItem('jedidiah_progress_subtab_v1') || 'overview';
  let selectedAttemptId = '';
  let goalFilter = 'active';
  const charts = [];

  const destroyCharts = () => {
    while (charts.length) {
      const c = charts.pop();
      try { c.destroy(); } catch (_) {}
    }
  };

  const render = async () => {
    destroyCharts();

    const [tests, attempts, focusSessions, goals, bookmarks, activity] = await Promise.all([
      ctx.db.getActive(ctx.STORES.TESTS),
      ctx.db.getActive(ctx.STORES.ATTEMPTS),
      ctx.db.getActive(ctx.STORES.FOCUS_SESSIONS),
      ctx.db.getActive(ctx.STORES.GOALS),
      ctx.db.getActive(ctx.STORES.BOOKMARKS),
      ctx.db.getAll(ctx.STORES.ACTIVITY)
    ]);

    attempts.sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0));
    goals.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    activity.sort((a, b) => (b.ts || 0) - (a.ts || 0));

    container.innerHTML = `
      <div class="sub-tabs" role="tablist">
        <button class="sub-tab ${subTab === 'overview' ? 'active' : ''}" data-sub="overview" type="button">Overview</button>
        <button class="sub-tab ${subTab === 'deepdive' ? 'active' : ''}" data-sub="deepdive" type="button">Exam Deep-Dive (${attempts.length})</button>
        <button class="sub-tab ${subTab === 'goals' ? 'active' : ''}" data-sub="goals" type="button">Goals (${goals.filter((g) => g.status !== 'completed').length})</button>
      </div>
      <div id="progress-sub-view"></div>
    `;

    container.querySelectorAll('.sub-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        subTab = btn.dataset.sub;
        localStorage.setItem('jedidiah_progress_subtab_v1', subTab);
        render();
      });
    });

    const view = container.querySelector('#progress-sub-view');
    if (subTab === 'overview') {
      await renderOverview(view, { tests, attempts, focusSessions, bookmarks, activity });
    } else if (subTab === 'deepdive') {
      renderDeepDive(view, attempts);
    } else {
      renderGoals(view, goals);
    }
  };

  async function renderOverview(view, { tests, attempts, focusSessions, bookmarks, activity }) {
    const dailyGoalMocks = Number(await ctx.db.getSetting('daily_goal_tests', 2)) || 2;
    const weeklyTarget = Math.max(1, dailyGoalMocks * 5);
    const weekAgo = Date.now() - 7 * 86400000;
    const weeklyMocks = attempts.filter((a) => (a.submittedAt || 0) >= weekAgo).length;
    const weeklyPct = Math.min(100, Math.round((weeklyMocks / weeklyTarget) * 100));

    const bestScore = attempts.length ? Math.max(...attempts.map((a) => Number(a.percentage || 0))) : 0;
    const focusMinsTotal = focusSessions.reduce((s, f) => s + (Number(f.durationMinutes) || 0), 0);
    const examMinsTotal = attempts.reduce((s, a) => s + Math.round((Number(a.totalTimeSec) || 0) / 60), 0);
    const totalStudyHrs = ((focusMinsTotal + examMinsTotal) / 60).toFixed(1);

    const ordered = attempts.slice().reverse();
    const improvement = ordered.length >= 2
      ? Number(((ordered[ordered.length - 1].percentage || 0) - (ordered[0].percentage || 0)).toFixed(1))
      : 0;

    const subMap = {};
    let totalC = 0, totalA = 0;
    attempts.forEach((a) => {
      const sub = a.subject || 'General';
      if (!subMap[sub]) subMap[sub] = { c: 0, a: 0 };
      const c = Number(a.correct || 0);
      const w = Number(a.wrong || 0);
      subMap[sub].c += c;
      subMap[sub].a += (c + w);
      totalC += c;
      totalA += (c + w);
    });
    const overallAcc = totalA ? Number(((totalC / totalA) * 100).toFixed(1)) : 0;
    const subjects = Object.entries(subMap)
      .map(([name, v]) => ({ name, acc: v.a ? Number(((v.c / v.a) * 100).toFixed(1)) : 0, att: v.a }))
      .sort((a, b) => b.acc - a.acc);

    view.innerHTML = `
      <!-- Showcase 3-Column Progress KPI Tiles -->
      <div class="today-kpi-row">
        <div class="glass-kpi-tile">
          <div class="glass-kpi-icon glass-kpi-icon--blue">⏱️</div>
          <div class="glass-kpi-val">${totalStudyHrs}h</div>
          <div class="glass-kpi-lbl">Study Time</div>
        </div>
        <div class="glass-kpi-tile">
          <div class="glass-kpi-icon glass-kpi-icon--amber">🏆</div>
          <div class="glass-kpi-val">${bestScore.toFixed(1)}%</div>
          <div class="glass-kpi-lbl">Best Score</div>
        </div>
        <div class="glass-kpi-tile">
          <div class="glass-kpi-icon glass-kpi-icon--green">🎯</div>
          <div class="glass-kpi-val">${overallAcc}%</div>
          <div class="glass-kpi-lbl">Accuracy</div>
        </div>
      </div>

      <!-- Showcase Improvement Hero Card -->
      <div class="card improvement-hero-card">
        <div class="improvement-hero__icon" style="color:${improvement >= 0 ? 'var(--green)' : 'var(--danger)'};">
          ${improvement >= 0 ? '📈' : '📉'}
        </div>
        <div class="improvement-hero__val" style="color:${improvement >= 0 ? 'var(--green)' : 'var(--danger)'};">
          ${improvement >= 0 ? '+' : ''}${improvement}%
        </div>
        <div class="improvement-hero__lbl">Improvement · ${tests.length} Tests · ${bookmarks.length} Bookmarks</div>
      </div>

      <!-- Showcase Study Trend (Last 7 Days) Dual Bar + Line Chart -->
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Study Trend (Last 7 Days)</h2>
          <span class="badge badge--green">${weeklyMocks}/${weeklyTarget} weekly mocks</span>
        </div>
        <div style="height:225px; position:relative;"><canvas id="pr-study-chart"></canvas></div>
      </div>

      <!-- Showcase Subject-wise Performance Horizontal Bars -->
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Subject-wise Performance</h2>
          <span style="font-size:0.76rem; color:var(--text-muted); font-weight:700;">Weekly Target ${weeklyPct}%</span>
        </div>
        ${subjects.length ? `
          <div class="subject-perf-list">
            ${subjects.slice(0, 6).map((s) => `
              <div class="subject-perf-row">
                <div class="subject-perf-name">${escapeHtml(s.name)}</div>
                <div class="subject-perf-track">
                  <div class="subject-perf-fill" style="width:${Math.max(4, Math.min(100, s.acc))}%;"></div>
                </div>
                <div class="subject-perf-val">${Math.round(s.acc)}%</div>
              </div>
            `).join('')}
          </div>
        ` : `<div class="empty-state" style="padding:16px;">Complete a mock test to unlock live subject-wise mastery bars.</div>`}
      </div>

      <!-- Secondary Detailed Analytics Grid (Preserves All Existing Charts & Activity Feed) -->
      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h2 class="card-title">Score &amp; Accuracy Progression</h2></div>
          <div style="height:200px; position:relative;">
            <canvas id="pr-score-chart"></canvas>
            ${!attempts.length ? '<div style="position:absolute; inset:0; display:grid; place-items:center; color:var(--text-muted); font-size:0.84rem; pointer-events:none;">Complete a mock test to plot trends.</div>' : ''}
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h2 class="card-title">Recent Activity</h2></div>
          <div style="display:flex; flex-direction:column; gap:8px; max-height:200px; overflow-y:auto;">
            ${activity.length ? activity.slice(0, 8).map((a) => `
              <div style="display:flex; gap:9px; align-items:flex-start; padding-bottom:7px; border-bottom:1px solid var(--border); font-size:0.83rem;">
                <span>${escapeHtml(a.icon || '•')}</span>
                <div style="flex:1; min-width:0;">
                  <div style="font-weight:600;">${escapeHtml(a.text)}</div>
                  <div style="font-size:0.72rem; color:var(--text-muted);">${formatTimeAgo(a.ts)}</div>
                </div>
              </div>
            `).join('') : '<div class="empty-state">Your study sessions, mocks, and imports appear here.</div>'}
          </div>
        </div>
      </div>
    `;

    if (!window.Chart) return;
    const pal = chartPalette();

    // Chart 1: Showcase Dual-Axis Study Hours (Bar) + Mock Score % (Line)
    const days = getLast7Days();
    const studyHrsByDay = days.map((d) => {
      const fMins = focusSessions.filter((f) => f.date === d.iso).reduce((s, f) => s + (Number(f.durationMinutes) || 0), 0);
      const eMins = attempts.filter((a) => localISODate(a.submittedAt) === d.iso).reduce((s, a) => s + Math.round((Number(a.totalTimeSec) || 0) / 60), 0);
      return Number(((fMins + eMins) / 60).toFixed(2));
    });
    const avgScoreByDay = days.map((d) => {
      const dayAtts = attempts.filter((a) => localISODate(a.submittedAt) === d.iso);
      if (!dayAtts.length) return null;
      return Number((dayAtts.reduce((s, a) => s + Number(a.percentage || 0), 0) / dayAtts.length).toFixed(1));
    });

    charts.push(new window.Chart(view.querySelector('#pr-study-chart'), {
      data: {
        labels: days.map((d) => d.label),
        datasets: [
          {
            type: 'bar',
            label: 'Study Hours',
            data: studyHrsByDay,
            backgroundColor: '#3B82F6',
            borderRadius: 7,
            barPercentage: 0.55,
            yAxisID: 'y'
          },
          {
            type: 'line',
            label: 'Mock Score %',
            data: avgScoreByDay,
            borderColor: '#0F8A5F',
            backgroundColor: '#0F8A5F',
            spanGaps: true,
            tension: 0.35,
            pointRadius: 4,
            yAxisID: 'y1'
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: { ticks: { color: pal.text }, grid: { display: false } },
          y: { beginAtZero: true, position: 'left', ticks: { color: pal.text }, grid: { color: pal.grid } },
          y1: { beginAtZero: true, max: 100, position: 'right', grid: { drawOnChartArea: false }, ticks: { color: '#0F8A5F', callback: (v) => `${v}%` } }
        },
        plugins: { legend: { labels: { color: pal.text, boxWidth: 10, usePointStyle: true } } }
      }
    }));

    // Chart 2: Score & Accuracy Progression
    const recent = attempts.slice(0, 12).reverse();
    charts.push(new window.Chart(view.querySelector('#pr-score-chart'), {
      type: 'line',
      data: {
        labels: recent.length ? recent.map((_, i) => `#${i + 1}`) : ['#1', '#2', '#3'],
        datasets: [
          { label: 'Score %', data: recent.map((a) => a.percentage || 0), borderColor: '#2563EB', backgroundColor: 'rgba(37,99,235,0.12)', fill: true, tension: 0.3 },
          { label: 'Accuracy %', data: recent.map((a) => a.accuracy || 0), borderColor: '#10B981', tension: 0.3 }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: { min: 0, max: 100, ticks: { color: pal.text, callback: (v) => `${v}%` }, grid: { color: pal.grid } },
          x: { ticks: { color: pal.text }, grid: { display: false } }
        },
        plugins: { legend: { labels: { color: pal.text, boxWidth: 10 } } }
      }
    }));
  }

  function renderDeepDive(view, attempts) {
    const handleLoadCloudHistory = async (btn) => {
      const st = ctx.cloud.getStatus();
      if (!st.user) {
        localStorage.setItem('jedidiah_hub_subtab_v1', 'settings');
        localStorage.setItem('jedidiah_hub_settings_sec_v1', 'cloud');
        ctx.navigate('hub');
        return;
      }
      if (btn) { btn.disabled = true; btn.textContent = 'Loading...'; }
      await ctx.cloud.loadTestHistory();
      render();
    };

    if (!attempts.length) {
      const cStatus = ctx.cloud.getStatus();
      view.innerHTML = `
        <div class="card empty-state">
          <p style="margin:0 0 12px;">No mock test attempts recorded locally yet. Take a test in <strong>Exams</strong> or pull your previous test history from Firebase.</p>
          <div style="display:flex; gap:8px; justify-content:center; flex-wrap:wrap;">
            <button id="dd-load-cloud" class="btn btn-primary btn-sm" type="button">☁️ ${cStatus.user ? 'Load History from Firebase' : 'Sign In &amp; Load from Firebase'}</button>
            <button id="dd-go-exams" class="btn btn-secondary btn-sm" type="button">Go to Exams →</button>
          </div>
        </div>
      `;
      view.querySelector('#dd-load-cloud')?.addEventListener('click', (e) => handleLoadCloudHistory(e.currentTarget));
      view.querySelector('#dd-go-exams')?.addEventListener('click', () => ctx.navigate('exams'));
      return;
    }

    if (!selectedAttemptId || !attempts.some((a) => a.id === selectedAttemptId)) {
      selectedAttemptId = attempts[0].id;
    }
    const activeAtt = attempts.find((a) => a.id === selectedAttemptId) || attempts[0];
    const secEntries = Object.entries(activeAtt.sectionStats || {});

    view.innerHTML = `
      <div class="card">
        <div class="card-header">
          <select id="dd-att-select" class="select" style="width:auto; min-width:220px; flex:1;">
            ${attempts.map((a) => `<option value="${escapeHtml(a.id)}" ${a.id === activeAtt.id ? 'selected' : ''}>${escapeHtml(a.testTitle)} — ${a.percentage}% (${new Date(a.submittedAt).toLocaleDateString()})</option>`).join('')}
          </select>
          <button id="dd-review-btn" class="btn btn-primary btn-sm" type="button">🔍 Review Solutions</button>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Time-per-Question Scatter</h2>
            <span class="badge badge--navy">🟢 Right · 🔴 Wrong · ⚪ Skip</span>
          </div>
          <div style="height:240px;"><canvas id="dd-scatter"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h2 class="card-title">Section Accuracy vs. Net Score</h2></div>
          <div style="height:240px;"><canvas id="dd-sec-bar"></canvas></div>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h2 class="card-title">Section Breakdown</h2></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Section</th><th>Correct</th><th>Wrong</th><th>Skipped</th><th>Net Score</th></tr></thead>
            <tbody>
              ${secEntries.map(([sec, s]) => `
                <tr>
                  <td><strong>${escapeHtml(sec)}</strong></td>
                  <td style="color:var(--green); font-weight:700;">${s.correct}</td>
                  <td style="color:var(--danger); font-weight:700;">${s.wrong}</td>
                  <td>${s.unattempted}</td>
                  <td><strong>${Number(s.score).toFixed(2)} / ${s.maxScore}</strong></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Attempt History (${attempts.length})</h2>
          <button id="dd-load-cloud" class="btn btn-soft btn-xs" type="button">☁️ Load from Firebase</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Test</th><th>Mode</th><th>Score</th><th>Accuracy</th><th>Time</th><th>Action</th></tr></thead>
            <tbody>
              ${attempts.map((a) => `
                <tr>
                  <td><strong>${escapeHtml(a.testTitle)}</strong></td>
                  <td><span class="badge badge--navy">${escapeHtml((a.mode || 'full').toUpperCase())}</span></td>
                  <td>${a.score}/${a.maxScore} (${a.percentage}%)</td>
                  <td>${a.accuracy}%</td>
                  <td>${Math.max(1, Math.round((a.totalTimeSec || 0) / 60))}m</td>
                  <td><button class="btn btn-secondary btn-xs dd-open-att" data-aid="${escapeHtml(a.id)}" type="button">Review</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    view.querySelector('#dd-att-select')?.addEventListener('change', (e) => {
      selectedAttemptId = e.target.value;
      render();
    });
    view.querySelector('#dd-load-cloud')?.addEventListener('click', (e) => handleLoadCloudHistory(e.currentTarget));
    view.querySelector('#dd-review-btn')?.addEventListener('click', () => openAttemptReview(activeAtt.id, ctx));
    view.querySelectorAll('.dd-open-att').forEach((b) =>
      b.addEventListener('click', () => openAttemptReview(b.dataset.aid, ctx))
    );

    if (!window.Chart) return;
    const pal = chartPalette();

    const ptsC = [], ptsW = [], ptsS = [];
    (activeAtt.results || []).forEach((r) => {
      const pt = { x: r.qNum, y: Number(r.timeSec || 0), sec: r.section };
      if (r.status === 'correct') ptsC.push(pt);
      else if (r.status === 'wrong') ptsW.push(pt);
      else ptsS.push(pt);
    });

    charts.push(new window.Chart(view.querySelector('#dd-scatter'), {
      type: 'scatter',
      data: {
        datasets: [
          { label: 'Correct', data: ptsC, backgroundColor: '#10B981', pointRadius: 5 },
          { label: 'Wrong', data: ptsW, backgroundColor: '#EF4444', pointRadius: 5 },
          { label: 'Skipped', data: ptsS, backgroundColor: '#94A3B8', pointRadius: 4 }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: { title: { display: true, text: 'Q#', color: pal.text }, ticks: { color: pal.text, stepSize: 1 }, grid: { color: pal.grid } },
          y: { title: { display: true, text: 'Seconds', color: pal.text }, beginAtZero: true, ticks: { color: pal.text }, grid: { color: pal.grid } }
        },
        plugins: { legend: { labels: { color: pal.text, boxWidth: 10 } } }
      }
    }));

    charts.push(new window.Chart(view.querySelector('#dd-sec-bar'), {
      type: 'bar',
      data: {
        labels: secEntries.map(([sec]) => sec),
        datasets: [
          {
            label: 'Accuracy %',
            data: secEntries.map(([, s]) => {
              const att = (s.correct || 0) + (s.wrong || 0);
              return att ? Number(((s.correct / att) * 100).toFixed(1)) : 0;
            }),
            backgroundColor: '#10B981',
            borderRadius: 6
          },
          {
            label: 'Net Score %',
            data: secEntries.map(([, s]) => (s.maxScore ? Number(((Math.max(0, s.score) / s.maxScore) * 100).toFixed(1)) : 0)),
            backgroundColor: '#2563EB',
            borderRadius: 6
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: { min: 0, max: 100, ticks: { color: pal.text, callback: (v) => `${v}%` }, grid: { color: pal.grid } },
          x: { ticks: { color: pal.text }, grid: { display: false } }
        },
        plugins: { legend: { labels: { color: pal.text, boxWidth: 10 } } }
      }
    }));
  }

  function renderGoals(view, goals) {
    const filtered = goals.filter((g) => {
      if (goalFilter === 'active') return g.status !== 'completed';
      if (goalFilter === 'completed') return g.status === 'completed';
      return true;
    });

    view.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Study &amp; Exam Goals</h2>
          <button id="btn-add-goal" class="btn btn-primary btn-sm" type="button">+ Goal</button>
        </div>
        <div class="chip-row">
          <button class="chip ${goalFilter === 'active' ? 'active' : ''}" data-gf="active" type="button">Active (${goals.filter((g) => g.status !== 'completed').length})</button>
          <button class="chip ${goalFilter === 'completed' ? 'active' : ''}" data-gf="completed" type="button">Completed (${goals.filter((g) => g.status === 'completed').length})</button>
          <button class="chip ${goalFilter === 'all' ? 'active' : ''}" data-gf="all" type="button">All (${goals.length})</button>
        </div>

        ${!filtered.length ? '<div class="empty-state">Track syllabus targets, PYQ completion, or workout streaks here.</div>' : `
          <div class="slot-list">
            ${filtered.map((g) => {
              const pct = calcGoalProgress(g);
              const isDone = g.status === 'completed' || pct >= 100;
              const hasMs = Array.isArray(g.milestones) && g.milestones.length > 0;
              return `
                <article class="goal-card" data-gid="${escapeHtml(g.id)}">
                  <div style="display:flex; justify-content:space-between; gap:8px;">
                    <div>
                      <strong>${escapeHtml(g.title)}</strong>
                      <div style="font-size:0.75rem; color:var(--text-muted);">${escapeHtml(g.category || 'Study')}${g.targetDate ? ` · Target: ${escapeHtml(g.targetDate)}` : ''}</div>
                    </div>
                    <span class="badge ${isDone ? 'badge--green' : 'badge--navy'}">${isDone ? 'Done' : 'Active'}</span>
                  </div>
                  <div class="goal-progress-row">
                    <div class="goal-bar-track"><div class="goal-bar-fill" style="width:${pct}%;"></div></div>
                    <div class="goal-pct">${pct}%</div>
                  </div>
                  ${hasMs ? `
                    <div class="milestone-list">
                      ${g.milestones.map((m, idx) => `
                        <label class="milestone-item ${m.done ? 'is-done' : ''}">
                          <input type="checkbox" data-ms="${idx}" ${m.done ? 'checked' : ''} />
                          <span>${escapeHtml(m.text)}</span>
                        </label>
                      `).join('')}
                    </div>
                  ` : ''}
                  <div style="display:flex; gap:6px; flex-wrap:wrap;">
                    ${!hasMs && !isDone ? '<button class="btn btn-primary btn-xs" data-act="bump" type="button">+10%</button>' : ''}
                    <button class="btn btn-secondary btn-xs" data-act="tog" type="button">${isDone ? 'Reopen' : '✓ Complete'}</button>
                    <button class="btn btn-secondary btn-xs" data-act="edit" type="button">Edit</button>
                    <button class="btn btn-danger btn-xs" data-act="del" type="button">✕</button>
                  </div>
                </article>
              `;
            }).join('')}
          </div>
        `}
      </div>
    `;

    view.querySelector('#btn-add-goal')?.addEventListener('click', () => openGoalModal(null));
    view.querySelectorAll('[data-gf]').forEach((b) => b.addEventListener('click', () => { goalFilter = b.dataset.gf; render(); }));

    view.querySelectorAll('.goal-card').forEach((card) => {
      const goal = goals.find((g) => g.id === card.dataset.gid);
      if (!goal) return;
      card.querySelectorAll('[data-ms]').forEach((cb) => cb.addEventListener('change', async () => {
        goal.milestones[Number(cb.dataset.ms)].done = cb.checked;
        goal.progress = calcGoalProgress(goal);
        goal.status = goal.progress >= 100 ? 'completed' : 'active';
        await ctx.db.put(ctx.STORES.GOALS, goal);
        render();
      }));
      card.querySelector('[data-act="bump"]')?.addEventListener('click', async () => {
        goal.progress = Math.min(100, (Number(goal.progress) || 0) + 10);
        if (goal.progress >= 100) goal.status = 'completed';
        await ctx.db.put(ctx.STORES.GOALS, goal);
        render();
      });
      card.querySelector('[data-act="tog"]')?.addEventListener('click', async () => {
        const done = goal.status !== 'completed';
        goal.status = done ? 'completed' : 'active';
        goal.progress = done ? 100 : Math.min(goal.progress || 50, 90);
        await ctx.db.put(ctx.STORES.GOALS, goal);
        render();
      });
      card.querySelector('[data-act="edit"]')?.addEventListener('click', () => openGoalModal(goal));
      card.querySelector('[data-act="del"]')?.addEventListener('click', async () => {
        if (!await confirmDialog('Delete Goal', `Delete "${goal.title}"?`)) return;
        await ctx.db.remove(ctx.STORES.GOALS, goal.id);
        render();
      });
    });
  }

  function openGoalModal(existing) {
    const msText = (existing?.milestones || []).map((m) => m.text).join('\n');
    openModal(`
      <div class="card-header"><h3 class="card-title">${existing ? 'Edit Goal' : 'New Goal'}</h3><button id="gm-x" class="btn btn-secondary btn-xs" type="button">✕</button></div>
      <form id="gm-form">
        <div class="form-group"><label class="form-label">Goal Title</label><input id="gf-t" class="input" required value="${escapeHtml(existing?.title || '')}" placeholder="e.g., Complete Electrical Machines PYQs" /></div>
        <div class="form-row form-group">
          <div><label class="form-label">Category</label><select id="gf-c" class="select">${['Study', 'Exams', 'Fitness', 'Personal', 'Projects'].map((c) => `<option value="${c}" ${existing?.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
          <div><label class="form-label">Target Date</label><input id="gf-d" class="input" type="date" value="${escapeHtml(existing?.targetDate || '')}" /></div>
        </div>
        <div class="form-group"><label class="form-label">Milestones (one per line, optional)</label><textarea id="gf-m" class="textarea" rows="4">${escapeHtml(msText)}</textarea></div>
        <div class="form-group"><label class="form-label">Notes</label><textarea id="gf-n" class="textarea" rows="2">${escapeHtml(existing?.notes || '')}</textarea></div>
        <button class="btn btn-primary" type="submit" style="width:100%;">Save Goal</button>
      </form>
    `, {
      onMount(sheet, close) {
        sheet.querySelector('#gm-x').addEventListener('click', close);
        sheet.querySelector('#gm-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const prevMap = new Map((existing?.milestones || []).map((m) => [m.text, m.done]));
          const milestones = sheet.querySelector('#gf-m').value.split('\n').map((l) => l.trim()).filter(Boolean).map((text) => ({ text, done: Boolean(prevMap.get(text)) }));
          const progress = milestones.length ? Math.round((milestones.filter((m) => m.done).length / milestones.length) * 100) : (existing?.progress || 0);
          await ctx.db.put(ctx.STORES.GOALS, {
            ...(existing || {}),
            title: sheet.querySelector('#gf-t').value.trim(),
            category: sheet.querySelector('#gf-c').value,
            targetDate: sheet.querySelector('#gf-d').value,
            milestones,
            progress,
            notes: sheet.querySelector('#gf-n').value.trim(),
            status: progress >= 100 ? 'completed' : 'active'
          });
          close();
          toast('Goal saved', 'success');
          render();
        });
      }
    });
  }

  await render();
  return () => { destroyCharts(); };
}
