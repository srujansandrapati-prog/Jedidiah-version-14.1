import { db, STORES } from './db.js';
import { nativeBridge } from './native-bridge.js';
import { audioDock } from './audio-dock.js';
import {
  escapeHtml,
  todayISO,
  toast,
  openFullscreen,
  closeFullscreen
} from './ui.js';

const FOCUS_STORAGE_KEY = 'jedidiah_active_focus_v1';
const FIRED_TRIGGERS_KEY = 'jedidiah_fired_triggers_v1';

let started = false;
let focusTickInterval = null;
let lastCheckedMinute = '';
let alarmSirenTimer = null;
let alarmAudioCtx = null;
let alarmOverlayOpen = false;
let removeBackGuard = null;
let appCtx = null;

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function formatMMSS(totalSec) {
  const s = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return hrs > 0
    ? `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}`
    : `${pad2(mins)}:${pad2(secs)}`;
}

export function nowHHMM() {
  const d = new Date();
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function diffMinutes(startHHMM, endHHMM) {
  if (!startHHMM || !endHHMM) return 45;
  const [sh, sm] = startHHMM.split(':').map(Number);
  const [eh, em] = endHHMM.split(':').map(Number);
  let diff = (eh * 60 + em) - (sh * 60 + sm);
  if (diff <= 0) diff += 24 * 60;
  return Math.max(5, Math.min(diff, 360));
}

export function loadActiveFocus() {
  try {
    const raw = localStorage.getItem(FOCUS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveActiveFocus(state) {
  if (!state) localStorage.removeItem(FOCUS_STORAGE_KEY);
  else localStorage.setItem(FOCUS_STORAGE_KEY, JSON.stringify(state));
}

export function getFocusRemainingSec(state) {
  if (!state) return 0;
  if (state.status === 'running' && state.endTimeMs) {
    return Math.max(0, Math.ceil((state.endTimeMs - Date.now()) / 1000));
  }
  return Math.max(0, Math.floor(state.remainingSec || 0));
}

function hasTriggeredKey(key) {
  try {
    let map = {}; try { map = JSON.parse(localStorage.getItem(FIRED_TRIGGERS_KEY) || '{}') || {}; } catch (_) {}
    return Boolean(map[key]);
  } catch {
    return false;
  }
}

function markTriggeredKey(key) {
  try {
    const today = todayISO();
    let map = {}; try { map = JSON.parse(localStorage.getItem(FIRED_TRIGGERS_KEY) || '{}') || {}; } catch (_) {}
    Object.keys(map).forEach((k) => {
      if (!k.startsWith(today)) delete map[k];
    });
    map[key] = true;
    localStorage.setItem(FIRED_TRIGGERS_KEY, JSON.stringify(map));
  } catch (_) {}
}

function notifyRefresh() {
  window.dispatchEvent(new CustomEvent('jedidiah:data-updated'));
}

/* ---------- WEB AUDIO CHIME & FALLBACK SIREN ---------- */
export function playGentleChime() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, ctx.currentTime + i * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + i * 0.16 + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.16 + 0.42);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.16);
      osc.stop(ctx.currentTime + i * 0.16 + 0.45);
    });
  } catch (_) {}
}

function startWebSiren() {
  stopWebSiren();
  const pulse = () => {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!alarmAudioCtx) alarmAudioCtx = new Ctx();
      if (alarmAudioCtx.state === 'suspended') alarmAudioCtx.resume();
      const now = alarmAudioCtx.currentTime;
      [880, 1046.5, 880].forEach((freq, idx) => {
        const osc = alarmAudioCtx.createOscillator();
        const gain = alarmAudioCtx.createGain();
        osc.type = 'square';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.16, now + idx * 0.18);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.18 + 0.14);
        osc.connect(gain);
        gain.connect(alarmAudioCtx.destination);
        osc.start(now + idx * 0.18);
        osc.stop(now + idx * 0.18 + 0.15);
      });
    } catch (_) {}
    if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
  };
  pulse();
  alarmSirenTimer = setInterval(pulse, 1400);
}

function stopWebSiren() {
  if (alarmSirenTimer) {
    clearInterval(alarmSirenTimer);
    alarmSirenTimer = null;
  }
  if (navigator.vibrate) navigator.vibrate(0);
}

/* ---------- SYNC ACTIVE PROFILE ALARMS TO ANDROID NATIVE ---------- */
export async function syncActiveProfileAlarms(profileOverride = null) {
  const profile = profileOverride || await db.getActiveProfile();
  if (!profile) {
    await nativeBridge.clearAllNativeAlarms();
    return 0;
  }

  const nativeList = [];
  (profile.alarms || []).forEach((a) => {
    if (a.enabled && a.time) {
      nativeList.push({ id: a.id, time: a.time, mode: 'alarm', label: a.label || 'Wake-Up Alarm' });
    }
  });
  (profile.slots || []).forEach((s) => {
    if (s.reminder && s.startTime) {
      nativeList.push({ id: s.id, time: s.startTime, mode: 'slot', label: s.title || 'Schedule Slot' });
    }
  });

  const res = await nativeBridge.syncAllNativeAlarms(nativeList);
  return res?.synced ?? nativeList.length;
}

/* ---------- FOCUS TIMER ENGINE ---------- */
export async function startFocusSession({ label, minutes, slotId = null }) {
  const totalSeconds = Math.max(60, Math.round(minutes * 60));
  const state = {
    id: db.uid('focus'),
    label: label || 'Focus Session',
    slotId,
    totalSeconds,
    remainingSec: totalSeconds,
    status: 'running',
    endTimeMs: Date.now() + totalSeconds * 1000,
    startedAt: Date.now()
  };
  saveActiveFocus(state);
  openFocusFullscreen();
  notifyRefresh();
}

export async function markSlotDoneToday(slotId) {
  if (!slotId) return;
  const profile = await db.getActiveProfile();
  if (!profile) return;
  const today = todayISO();
  let changed = false;
  profile.slots = (profile.slots || []).map((s) => {
    if (s.id === slotId) {
      changed = true;
      return { ...s, doneDate: today };
    }
    return s;
  });
  if (changed) {
    await db.put(STORES.TIMETABLE_PROFILES, profile);
  }
}

export async function completeFocusSession(state, autoCompleted = false) {
  saveActiveFocus(null);
  nativeBridge.setKeepScreenOn(false);

  const remaining = getFocusRemainingSec(state);
  const elapsedSec = autoCompleted
    ? state.totalSeconds
    : Math.max(60, state.totalSeconds - remaining);
  const durationMinutes = Math.max(1, Math.round(elapsedSec / 60));

  await db.put(STORES.FOCUS_SESSIONS, {
    id: state.id,
    label: state.label,
    slotId: state.slotId || null,
    durationMinutes,
    date: todayISO(),
    completedAt: Date.now()
  });

  if (state.slotId) {
    await markSlotDoneToday(state.slotId);
  }
  await db.logActivity('⏱️', `Focused ${durationMinutes}m: ${state.label}`, 'blue');

  playGentleChime();
  closeFullscreen();
  toast(`Logged ${durationMinutes} min focus: ${state.label}`, 'success');

  const lang = await db.getSetting('voice_lang', 'en-IN');
  const msg = lang.startsWith('te')
    ? `అభినందనలు! ${durationMinutes} నిమిషాల ఫోకస్ సెషన్ పూర్తయింది.`
    : `Great work! You completed ${durationMinutes} minutes of ${state.label}.`;
  nativeBridge.speak(msg, lang);
  notifyRefresh();
}

export function openFocusFullscreen() {
  const initialState = loadActiveFocus();
  if (!initialState) return;

  nativeBridge.setKeepScreenOn(true);
  let uiTimer = null;
  let unsubAudio = null;

  const cleanup = () => {
    if (uiTimer) clearInterval(uiTimer);
    if (unsubAudio) unsubAudio();
    nativeBridge.setKeepScreenOn(false);
  };

  openFullscreen(`
    <div class="fs-shell">
      <div class="fs-top">
        <span class="badge" style="background:rgba(96,165,250,0.22); color:#BFDBFE;">FOCUS MODE</span>
        <button id="fs-minimize" class="fs-btn" type="button" style="padding:8px 14px; font-size:0.82rem;">Minimize</button>
      </div>

      <div class="fs-center">
        <div id="fs-focus-label" style="font-size:1.25rem; font-weight:700; color:#DBEAFE;">
          ${escapeHtml(initialState.label)}
        </div>
        <div id="fs-focus-clock" class="fs-clock">${formatMMSS(getFocusRemainingSec(initialState))}</div>
        <div class="fs-progress-track">
          <div id="fs-focus-bar" class="fs-progress-bar"></div>
        </div>
        <div id="fs-focus-status" style="font-size:0.84rem; color:#93C5FD;">
          ${initialState.status === 'running' ? 'Session running — safe across reloads' : 'Paused'}
        </div>

        <div class="fs-controls">
          <button id="fs-toggle" class="fs-btn fs-btn--primary" type="button">
            ${initialState.status === 'running' ? 'Pause' : 'Resume'}
          </button>
          <button id="fs-add5" class="fs-btn" type="button">+5 min</button>
          <button id="fs-finish" class="fs-btn" type="button">Finish &amp; Log</button>
          <button id="fs-cancel" class="fs-btn fs-btn--danger" type="button">Cancel</button>
        </div>
      </div>

      <div class="fs-music-bar">
        <div style="min-width:0; flex:1;">
          <div style="font-size:0.72rem; color:#93C5FD; font-weight:700;">BACKGROUND AUDIO</div>
          <div id="fs-music-title" style="font-size:0.86rem; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
            No track loaded
          </div>
        </div>
        <div style="display:flex; gap:6px;">
          <button id="fs-music-prev" class="fs-btn" type="button" style="padding:8px 10px;">⏮</button>
          <button id="fs-music-toggle" class="fs-btn fs-btn--primary" type="button" style="padding:8px 14px;">Play</button>
          <button id="fs-music-next" class="fs-btn" type="button" style="padding:8px 10px;">⏭</button>
        </div>
      </div>
    </div>
  `, {
    onMount(overlay) {
      const clockEl = overlay.querySelector('#fs-focus-clock');
      const barEl = overlay.querySelector('#fs-focus-bar');
      const statusEl = overlay.querySelector('#fs-focus-status');
      const toggleBtn = overlay.querySelector('#fs-toggle');
      const musicTitle = overlay.querySelector('#fs-music-title');
      const musicToggle = overlay.querySelector('#fs-music-toggle');

      const syncFocusUI = () => {
        const st = loadActiveFocus();
        if (!st) {
          cleanup();
          closeFullscreen();
          return;
        }
        const rem = getFocusRemainingSec(st);
        const pct = Math.min(100, Math.max(0, ((st.totalSeconds - rem) / st.totalSeconds) * 100));
        clockEl.textContent = formatMMSS(rem);
        barEl.style.width = `${pct}%`;
        toggleBtn.textContent = st.status === 'running' ? 'Pause' : 'Resume';
        statusEl.textContent = st.status === 'running' ? 'Session running — safe across reloads' : 'Paused';
      };

      const syncMusicUI = (audioState) => {
        if (audioState.track) {
          musicTitle.textContent = audioState.track.title;
          musicToggle.textContent = audioState.playing ? 'Pause' : 'Play';
        } else {
          musicTitle.textContent = 'Import music in Hub → Media';
          musicToggle.textContent = 'Play';
        }
      };

      syncFocusUI();
      syncMusicUI(audioDock.getState());
      uiTimer = setInterval(syncFocusUI, 500);
      unsubAudio = audioDock.subscribe(syncMusicUI);

      toggleBtn.addEventListener('click', () => {
        const st = loadActiveFocus();
        if (!st) return;
        if (st.status === 'running') {
          st.remainingSec = getFocusRemainingSec(st);
          st.endTimeMs = null;
          st.status = 'paused';
        } else {
          st.status = 'running';
          st.endTimeMs = Date.now() + st.remainingSec * 1000;
        }
        saveActiveFocus(st);
        syncFocusUI();
        notifyRefresh();
      });

      overlay.querySelector('#fs-add5').addEventListener('click', () => {
        const st = loadActiveFocus();
        if (!st) return;
        st.totalSeconds += 300;
        if (st.status === 'running') st.endTimeMs += 300000;
        else st.remainingSec += 300;
        saveActiveFocus(st);
        syncFocusUI();
        toast('Added 5 minutes');
      });

      overlay.querySelector('#fs-finish').addEventListener('click', async () => {
        const st = loadActiveFocus();
        cleanup();
        if (st) await completeFocusSession(st, false);
      });

      overlay.querySelector('#fs-cancel').addEventListener('click', () => {
        cleanup();
        saveActiveFocus(null);
        closeFullscreen();
        toast('Focus session cancelled');
        notifyRefresh();
      });

      overlay.querySelector('#fs-minimize').addEventListener('click', () => {
        cleanup();
        closeFullscreen();
        notifyRefresh();
      });

      musicToggle.addEventListener('click', () => {
        if (!audioDock.getState().track) {
          toast('Pick a track in Hub → Media first');
          return;
        }
        audioDock.toggle();
      });
      overlay.querySelector('#fs-music-prev').addEventListener('click', () => audioDock.prev());
      overlay.querySelector('#fs-music-next').addEventListener('click', () => audioDock.next());
    }
  });
}

/* ---------- SLOT REMINDER OVERLAY (WITH 1-TAP LINKED EXAM LAUNCH) ---------- */
export async function openSlotReminderOverlay(slot, { fromNative = false } = {}) {
  if (alarmOverlayOpen) return;
  alarmOverlayOpen = true;
  audioDock.pause();
  nativeBridge.setKeepScreenOn(true);

  const nativeRinging = fromNative || await nativeBridge.isNativeRinging();
  if (!nativeRinging) playGentleChime();

  const lang = await db.getSetting('voice_lang', 'en-IN');
  const spoken = lang.startsWith('te')
    ? `సమయం అయింది: ${slot.title}`
    : `Schedule reminder. Time for ${slot.title}.`;
  nativeBridge.speak(spoken, lang);

  const mins = diffMinutes(slot.startTime, slot.endTime);
  const linkedTest = slot.linkedTestId ? await db.get(STORES.TESTS, slot.linkedTestId) : null;
  const hasLinkedExam = Boolean(linkedTest || slot.linkedAction === 'library' || slot.linkedAction === 'revision');

  const closeAndSilence = async () => {
    stopWebSiren();
    await nativeBridge.stopNativeAlarm();
    nativeBridge.setKeepScreenOn(false);
    alarmOverlayOpen = false;
    closeFullscreen();
  };

  openFullscreen(`
    <div class="fs-shell">
      <div class="fs-top">
        <span class="badge" style="background:rgba(96,165,250,0.22); color:#BFDBFE;">SCHEDULE REMINDER</span>
        <span style="font-weight:700; color:#93C5FD;">${escapeHtml(slot.startTime)} – ${escapeHtml(slot.endTime)}</span>
      </div>

      <div class="fs-center">
        <div style="font-size:3rem; margin-bottom:10px;">⏰</div>
        <h2 style="margin:0 0 8px; font-size:1.75rem;">${escapeHtml(slot.title)}</h2>
        <p style="margin:0; color:#CBD5E1; font-size:0.94rem;">
          ${escapeHtml(slot.category || 'Routine')} · ${mins} minutes planned
        </p>

        <div class="fs-controls" style="margin-top:26px; flex-direction:column;">
          ${hasLinkedExam ? `
            <button id="slot-rem-exam" class="fs-btn fs-btn--primary" type="button" style="width:100%;">
              🚀 ${linkedTest ? `Start Linked Mock: ${escapeHtml(linkedTest.title)}` : slot.linkedAction === 'revision' ? 'Open Weak Areas & Revision' : 'Open Exam Library'}
            </button>
          ` : ''}
          <button id="slot-rem-start" class="fs-btn ${hasLinkedExam ? '' : 'fs-btn--primary'}" type="button" style="width:100%;">
            ▶ Start ${mins}m Focus Session
          </button>
          <button id="slot-rem-done" class="fs-btn" type="button" style="width:100%;">
            ✓ Mark Slot Done &amp; Close
          </button>
          <button id="slot-rem-dismiss" class="fs-btn" type="button" style="width:100%; opacity:0.8;">
            Dismiss
          </button>
        </div>
      </div>

      <div style="text-align:center; font-size:0.78rem; color:#94A3B8;">
        Jedidiah Offline Schedule Engine
      </div>
    </div>
  `, {
    onMount(overlay) {
      overlay.querySelector('#slot-rem-exam')?.addEventListener('click', async () => {
        await closeAndSilence();
        if (linkedTest) {
          window.dispatchEvent(new CustomEvent('jedidiah:launch-test', {
            detail: { testId: linkedTest.id, linkedSlotId: slot.id }
          }));
        } else if (slot.linkedAction === 'revision') {
          localStorage.setItem('jedidiah_exams_subtab_v1', 'revision');
          appCtx?.navigate('exams');
        } else {
          localStorage.setItem('jedidiah_exams_subtab_v1', 'library');
          appCtx?.navigate('exams');
        }
      });

      overlay.querySelector('#slot-rem-start').addEventListener('click', async () => {
        await closeAndSilence();
        startFocusSession({ label: slot.title, minutes: mins, slotId: slot.id });
      });

      overlay.querySelector('#slot-rem-done').addEventListener('click', async () => {
        await markSlotDoneToday(slot.id);
        await closeAndSilence();
        toast('Slot marked complete', 'success');
        notifyRefresh();
      });

      overlay.querySelector('#slot-rem-dismiss').addEventListener('click', async () => {
        await closeAndSilence();
      });
    }
  });
}

/* ---------- STRICT WAKE-UP ALARM (MATH & SHAKE, NO SNOOZE, BACK-LOCKED) ---------- */
function generateMathProblem(difficulty) {
  const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
  if (difficulty === 'easy') {
    const a = rand(12, 48);
    const b = rand(11, 39);
    return { text: `${a} + ${b}`, answer: a + b };
  }
  if (difficulty === 'hard') {
    const a = rand(12, 24);
    const b = rand(6, 14);
    const c = rand(15, 65);
    return { text: `${a} × ${b} - ${c}`, answer: a * b - c };
  }
  const a = rand(7, 16);
  const b = rand(4, 12);
  const c = rand(10, 45);
  return { text: `${a} × ${b} + ${c}`, answer: a * b + c };
}

export async function openStrictAlarmOverlay(alarm, { fromNative = false } = {}) {
  if (alarmOverlayOpen) return;
  alarmOverlayOpen = true;
  audioDock.pause();
  nativeBridge.setKeepScreenOn(true);

  // Block Android hardware back button while strict alarm is ringing
  if (removeBackGuard) removeBackGuard();
  removeBackGuard = nativeBridge.registerBackHandler(() => true);

  // Only start Web Audio siren if native Android foreground service isn't already ringing
  const nativeRinging = fromNative || await nativeBridge.isNativeRinging();
  if (!nativeRinging) {
    startWebSiren();
  }

  const difficulty = alarm.difficulty || await db.getSetting('alarm_difficulty', 'medium');
  const challengeType = alarm.challenge || 'math';

  const onSolved = async (cleanupFn) => {
    if (cleanupFn) cleanupFn();
    stopWebSiren();
    await nativeBridge.stopNativeAlarm();
    nativeBridge.setKeepScreenOn(false);
    if (removeBackGuard) {
      removeBackGuard();
      removeBackGuard = null;
    }
    alarmOverlayOpen = false;
    closeFullscreen();
    playGentleChime();
    toast(`Alarm dismissed: ${alarm.label || alarm.time}`, 'success');

    const lang = await db.getSetting('voice_lang', 'en-IN');
    const greet = lang.startsWith('te')
      ? 'శుభోదయం! అలారం ఆపివేయబడింది. ఈ రోజు గొప్పగా ప్రారంభించండి.'
      : `Good morning! Alarm dismissed. Time for ${alarm.label || 'your day'}.`;
    nativeBridge.speak(greet, lang);
  };

  if (challengeType === 'shake') {
    const targetShakes = difficulty === 'easy' ? 10 : difficulty === 'hard' ? 30 : 18;
    let count = 0;
    let lastShakeMs = 0;

    openFullscreen(`
      <div class="fs-shell" style="background:linear-gradient(180deg, #0F1F3D, #1E3A8A);">
        <div class="fs-top">
          <span class="badge" style="background:#DC2626; color:#FFF;">STRICT WAKE-UP ALARM</span>
          <span style="font-weight:700;">${escapeHtml(alarm.time)}</span>
        </div>

        <div class="fs-center">
          <div style="font-size:1.3rem; font-weight:800;">${escapeHtml(alarm.label || 'Wake Up!')}</div>
          <div class="challenge-box">
            <div style="font-size:0.84rem; color:#BFDBFE; font-weight:700;">SHAKE CHALLENGE (${difficulty.toUpperCase()})</div>
            <div id="shake-counter" class="challenge-problem">0 / ${targetShakes}</div>
            <div class="fs-progress-track"><div id="shake-bar" class="fs-progress-bar"></div></div>
            <p style="font-size:0.84rem; color:#DBEAFE; margin:8px 0 14px;">Shake your phone firmly to silence the alarm.</p>
            <button id="shake-tap-fallback" class="fs-btn fs-btn--primary" type="button" style="width:100%;">
              Tap Rapidly (Sensor Fallback)
            </button>
          </div>
        </div>

        <div style="text-align:center; font-size:0.78rem; color:#CBD5E1;">
          Strict mode active — no snooze
        </div>
      </div>
    `, {
      onMount(overlay) {
        const counterEl = overlay.querySelector('#shake-counter');
        const barEl = overlay.querySelector('#shake-bar');
        const increment = () => {
          count += 1;
          counterEl.textContent = `${Math.min(count, targetShakes)} / ${targetShakes}`;
          barEl.style.width = `${Math.min(100, (count / targetShakes) * 100)}%`;
          nativeBridge.haptic('MEDIUM');
          if (count >= targetShakes) {
            onSolved(() => window.removeEventListener('devicemotion', onMotion));
          }
        };
        const onMotion = (e) => {
          const acc = e.accelerationIncludingGravity || e.acceleration;
          if (!acc) return;
          const mag = Math.sqrt((acc.x || 0) ** 2 + (acc.y || 0) ** 2 + (acc.z || 0) ** 2);
          const now = Date.now();
          if (mag > 19 && now - lastShakeMs > 260) {
            lastShakeMs = now;
            increment();
          }
        };
        window.addEventListener('devicemotion', onMotion);
        overlay.querySelector('#shake-tap-fallback').addEventListener('click', increment);
      }
    });
    return;
  }

  const totalQuestions = difficulty === 'easy' ? 2 : 3;
  let solved = 0;
  let current = generateMathProblem(difficulty);

  openFullscreen(`
    <div class="fs-shell" style="background:linear-gradient(180deg, #0F1F3D, #1E3A8A);">
      <div class="fs-top">
        <span class="badge" style="background:#DC2626; color:#FFF;">STRICT WAKE-UP ALARM</span>
        <span style="font-weight:700;">${escapeHtml(alarm.time)}</span>
      </div>

      <div class="fs-center">
        <div style="font-size:1.3rem; font-weight:800;">${escapeHtml(alarm.label || 'Wake Up!')}</div>
        <div id="math-box" class="challenge-box">
          <div id="math-step" style="font-size:0.84rem; color:#BFDBFE; font-weight:700;">
            MATH CHALLENGE · PROBLEM 1 OF ${totalQuestions} (${difficulty.toUpperCase()})
          </div>
          <div id="math-problem" class="challenge-problem">${current.text} = ?</div>
          <form id="math-form" autocomplete="off">
            <input id="math-answer" class="challenge-input" type="number" inputmode="numeric" placeholder="Enter answer" required />
            <button class="fs-btn fs-btn--primary" type="submit" style="width:100%; margin-top:12px;">Submit Answer</button>
          </form>
          <div id="math-feedback" style="min-height:20px; margin-top:8px; font-size:0.84rem; color:#FCA5A5;"></div>
        </div>
      </div>

      <div style="text-align:center; font-size:0.78rem; color:#CBD5E1;">
        Strict mode active — solve all ${totalQuestions} problems to stop ringing
      </div>
    </div>
  `, {
    onMount(overlay) {
      const box = overlay.querySelector('#math-box');
      const stepEl = overlay.querySelector('#math-step');
      const probEl = overlay.querySelector('#math-problem');
      const inputEl = overlay.querySelector('#math-answer');
      const fbEl = overlay.querySelector('#math-feedback');
      setTimeout(() => inputEl.focus(), 60);

      overlay.querySelector('#math-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const val = Number(inputEl.value.trim());
        if (val === current.answer) {
          solved += 1;
          nativeBridge.haptic('MEDIUM');
          if (solved >= totalQuestions) {
            onSolved();
            return;
          }
          current = generateMathProblem(difficulty);
          stepEl.textContent = `MATH CHALLENGE · PROBLEM ${solved + 1} OF ${totalQuestions} (${difficulty.toUpperCase()})`;
          probEl.textContent = `${current.text} = ?`;
          inputEl.value = '';
          fbEl.textContent = '';
          inputEl.focus();
        } else {
          fbEl.textContent = 'Incorrect — try again!';
          box.classList.remove('shake-error');
          void box.offsetWidth;
          box.classList.add('shake-error');
          inputEl.select();
        }
      });
    }
  });
}

/* ---------- GLOBAL ENGINE INITIALIZER (RUNS REGARDLESS OF ACTIVE TAB) ---------- */
export function initGlobalEngine(ctx) {
  appCtx = ctx;
  if (started) return;
  started = true;

  // 1-second tick for Focus banner, minute-boundary check for foreground alarms/slots
  focusTickInterval = setInterval(async () => {
    const focus = loadActiveFocus();
    if (focus && focus.status === 'running') {
      const rem = getFocusRemainingSec(focus);
      const bannerTime = document.getElementById('live-focus-banner-time');
      if (bannerTime) bannerTime.textContent = formatMMSS(rem);
      if (rem <= 0) {
        await completeFocusSession(focus, true);
      }
    }

    const hhmm = nowHHMM();
    if (hhmm === lastCheckedMinute || alarmOverlayOpen) return;
    lastCheckedMinute = hhmm;

    const today = todayISO();
    const profile = await db.getActiveProfile();
    if (!profile) return;

    for (const alarm of (profile.alarms || [])) {
      if (!alarm.enabled || alarm.time !== hhmm) continue;
      const key = `${today}_alarm_${alarm.id}_${hhmm}`;
      if (!hasTriggeredKey(key)) {
        markTriggeredKey(key);
        openStrictAlarmOverlay(alarm, { fromNative: false });
        return;
      }
    }

    for (const slot of (profile.slots || [])) {
      if (!slot.reminder || slot.doneDate === today || slot.startTime !== hhmm) continue;
      const key = `${today}_slot_${slot.id}_${hhmm}`;
      if (!hasTriggeredKey(key)) {
        markTriggeredKey(key);
        openSlotReminderOverlay(slot, { fromNative: false });
        return;
      }
    }
  }, 1000);

  // Global listener for Capacitor Android native alarm launches
  nativeBridge.onNativeAlarmTrigger(async (payload) => {
    const profile = await db.getActiveProfile();
    const mode = payload.mode || 'alarm';
    const targetId = payload.id || payload.alarmId || payload.slotId;

    if (mode === 'slot') {
      const slot = (profile?.slots || []).find((s) => s.id === targetId) || {
        id: targetId,
        title: payload.label || 'Schedule Slot Reminder',
        startTime: nowHHMM(),
        endTime: nowHHMM(),
        category: 'Routine'
      };
      openSlotReminderOverlay(slot, { fromNative: Boolean(payload.fromNative) });
    } else {
      const alarm = (profile?.alarms || []).find((a) => a.id === targetId) || {
        id: targetId,
        time: nowHHMM(),
        label: payload.label || 'Wake-Up Alarm',
        challenge: 'math',
        difficulty: 'medium'
      };
      openStrictAlarmOverlay(alarm, { fromNative: Boolean(payload.fromNative) });
    }
  });
}
