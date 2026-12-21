import { todayISO, localISODate, toast } from '../core/ui.js';
import {
  syncActiveProfileAlarms, startFocusSession, loadActiveFocus, saveActiveFocus,
  getFocusRemainingSec, completeFocusSession, openFocusFullscreen, markSlotDoneToday
} from '../core/engine.js';
import {
  extractAllTimes, extractTimeRange, extractDurationMinutes, extractShiftDirection,
  extractBulkScope, extractChallengeAndDifficulty, extractToggleState, extractFocusAction,
  extractMediaAction, extractCategory, extractLabelAfter, addMinutesToHHMM,
  fuzzyFindItem, cleanCommandPayload
} from './entity-parser.js';

function clone(v) { return v ? JSON.parse(JSON.stringify(v)) : v; }

export async function executeUndo(snapshot, ctx) {
  if (!snapshot || !snapshot.kind) return false;
  const { db, STORES } = ctx;
  if (snapshot.kind === 'profile_restore') {
    if (snapshot.beforeProfile) await db.put(STORES.TIMETABLE_PROFILES, snapshot.beforeProfile);
    if (snapshot.beforeActiveProfileId) await db.setActiveProfileId(snapshot.beforeActiveProfileId);
    await syncActiveProfileAlarms();
  } else if (snapshot.kind === 'record_delete_created') {
    await db.remove(snapshot.store, snapshot.id);
  } else if (snapshot.kind === 'record_restore') {
    await db.put(snapshot.store, snapshot.beforeRecord);
  } else if (snapshot.kind === 'focus_restore') {
    saveActiveFocus(snapshot.beforeFocus || null);
  }
  window.dispatchEvent(new CustomEvent('jedidiah:data-updated'));
  toast('Action undone', 'info');
  return true;
}

export async function executeIntent(intent, rawText, lang, ctx, { confirmed = false, extraEntities = {} } = {}) {
  const { db, STORES, audioDock } = ctx;
  const isTe = lang.startsWith('te');
  const today = todayISO();
  const profile = await db.getActiveProfile();

  if (intent === 'alarm.add') {
    const times = extraEntities.time ? [extraEntities.time] : extractAllTimes(rawText);
    if (!times.length) {
      return {
        pendingFollowUp: { intent: 'alarm.add', baseText: rawText, missing: 'time' },
        reply: isTe ? 'అలారం ఏ సమయానికి పెట్టాలి? (ఉదా: 5:15 am)' : 'What time should I set the alarm for? (e.g., 5:15 am)'
      };
    }
    const time = times[0];
    const { challenge, difficulty } = extractChallengeAndDifficulty(rawText);
    const defaultDiff = await db.getSetting('alarm_difficulty', 'medium');
    const label = extractLabelAfter(rawText, [
      /(?:labeled|called|label|named|for)\s+([a-zA-Z0-9\u0C00-\u0C7F\s]+?)(?:\s+(?:with|easy|medium|hard|math|shake|daily|every|alarm|$))/i,
      /([a-zA-Z0-9\u0C00-\u0C7F\s]{2,28})\s+(?:అనే లేబుల్|కోసం అలారం|label tho)/i
    ]) || 'Wake-Up Alarm';
    const beforeProfile = clone(profile);
    const newAlarm = { id: db.uid('alm'), time, label, challenge: challenge || 'math', difficulty: difficulty || defaultDiff, enabled: true };
    profile.alarms = [...(profile.alarms || []), newAlarm];
    await db.put(STORES.TIMETABLE_PROFILES, profile);
    await syncActiveProfileAlarms(profile);
    return {
      executed: true, refreshUI: true,
      undoSnapshot: { kind: 'profile_restore', beforeProfile },
      reply: isTe ? `${time} కు "${label}" అలారం (${newAlarm.challenge}, ${newAlarm.difficulty}) సెట్ చేసి సింక్ చేశాను.` : `Set ${time} alarm "${label}" (${newAlarm.challenge} · ${newAlarm.difficulty}) and synced native alarms.`
    };
  }

  if (intent === 'alarm.edit') {
    const alarms = profile?.alarms || [];
    const target = fuzzyFindItem(rawText, alarms, (a) => `${a.time} ${a.label}`);
    if (!target) return { reply: isTe ? 'ఏ అలారాన్ని మార్చాలో గుర్తించలేకపోయాను. సమయం లేదా పేరు చెప్పండి.' : 'I couldn’t find which alarm to edit. Mention its current time or label.' };
    const times = extractAllTimes(rawText);
    const newTime = times.length >= 2 ? times[1] : (times[0] && times[0] !== target.time ? times[0] : null);
    const shiftMins = extractDurationMinutes(rawText);
    const dir = extractShiftDirection(rawText);
    const { challenge, difficulty } = extractChallengeAndDifficulty(rawText);
    const newLabel = extractLabelAfter(rawText, [/(?:rename.*to|label.*to|పేరు\s+)([a-zA-Z0-9\u0C00-\u0C7F\s]+)/i]);
    const beforeProfile = clone(profile);
    const updated = { ...target };
    if (newTime) updated.time = newTime;
    else if (shiftMins) updated.time = addMinutesToHHMM(target.time, dir * shiftMins);
    if (challenge) updated.challenge = challenge;
    if (difficulty) updated.difficulty = difficulty;
    if (newLabel) updated.label = newLabel;
    profile.alarms = alarms.map((a) => (a.id === target.id ? updated : a));
    await db.put(STORES.TIMETABLE_PROFILES, profile);
    await syncActiveProfileAlarms(profile);
    return {
      executed: true, refreshUI: true,
      undoSnapshot: { kind: 'profile_restore', beforeProfile },
      reply: isTe ? `"${updated.label}" అలారాన్ని ${updated.time} కు అప్డేట్ చేశాను.` : `Updated alarm "${updated.label}" to ${updated.time} (${updated.challenge} · ${updated.difficulty}).`
    };
  }

  if (intent === 'alarm.toggle') {
    const alarms = profile?.alarms || [];
    const state = extractToggleState(rawText);
    if (state === null) return { reply: isTe ? 'అలారాన్ని ఆన్ చేయాలా లేక ఆఫ్ చేయాలా?' : 'Should I turn the alarm on or off?' };
    const isAll = /\b(all|every|anni)\b|అన్ని/.test(rawText.toLowerCase());
    const target = isAll ? null : fuzzyFindItem(rawText, alarms, (a) => `${a.time} ${a.label}`);
    if (!isAll && !target) return { reply: isTe ? 'ఏ అలారాన్ని మార్చాలి?' : 'Which alarm should I toggle? Mention its time or say "all alarms".' };
    const beforeProfile = clone(profile);
    profile.alarms = alarms.map((a) => (isAll || a.id === target.id ? { ...a, enabled: state } : a));
    await db.put(STORES.TIMETABLE_PROFILES, profile);
    await syncActiveProfileAlarms(profile);
    return {
      executed: true, refreshUI: true,
      undoSnapshot: { kind: 'profile_restore', beforeProfile },
      reply: isAll ? `Turned ${state ? 'on' : 'off'} all alarms in "${profile.name}".` : `Turned ${state ? 'on' : 'off'} the ${target.time} "${target.label}" alarm.`
    };
  }

  if (intent === 'alarm.delete') {
    const alarms = profile?.alarms || [];
    const isDisabledOnly = /\bdisabled\b|ఆఫ్ ఉన్న/.test(rawText.toLowerCase());
    const target = isDisabledOnly ? null : fuzzyFindItem(rawText, alarms, (a) => `${a.time} ${a.label}`);
    if (!isDisabledOnly && !target) return { reply: isTe ? 'ఏ అలారాన్ని డిలీట్ చేయాలో చెప్పండి.' : 'Which alarm do you want to delete?' };
    if (!confirmed) {
      const desc = isDisabledOnly ? 'all disabled alarms' : `${target.time} "${target.label}"`;
      return { requiresConfirm: true, confirmPayload: { intent, rawText, lang }, reply: isTe ? `నిజంగా ${desc} అలారాన్ని డిలీట్ చేయాలా?` : `Confirm deleting ${desc}?` };
    }
    const beforeProfile = clone(profile);
    profile.alarms = isDisabledOnly ? alarms.filter((a) => a.enabled) : alarms.filter((a) => a.id !== target.id);
    await db.put(STORES.TIMETABLE_PROFILES, profile);
    await syncActiveProfileAlarms(profile);
    return { executed: true, refreshUI: true, undoSnapshot: { kind: 'profile_restore', beforeProfile }, reply: isTe ? 'అలారం డిలీట్ చేశాను.' : 'Deleted the alarm and re-synced native alarms.' };
  }

  if (intent === 'slot.add') {
    const range = extractTimeRange(rawText);
    const times = extractAllTimes(rawText);
    const startTime = extraEntities.time || range?.startTime || times[0];
    if (!startTime) {
      return { pendingFollowUp: { intent: 'slot.add', baseText: rawText, missing: 'time' }, reply: isTe ? 'ఆ స్లాట్ ఏ సమయానికి మొదలవుతుంది?' : 'What time should this timetable slot start? (e.g., 7 to 9 am)' };
    }
    const dur = extractDurationMinutes(rawText) || 60;
    const endTime = range?.endTime || times[1] || addMinutesToHHMM(startTime, dur);
    const title = cleanCommandPayload(rawText, /\b(add|schedule|put|create|book|insert|a|slot|timetable|block|from|to|for|with|reminder|on|off|under|daily|in|today's|my|am|pm|varaku|nundi|lo|pettu|chey|tho)\b|\d{1,2}(?::\d{2})?|ఉదయం|మధ్యాహ్నం|సాయంత్రం|రాత్రి|నుండి|వరకు|స్లాట్|యాడ్|చేయి|టైమ్‌టేబుల్|పెట్టు|రిమైండర్/gi) || 'Study Block';
    const beforeProfile = clone(profile);
    const newSlot = { id: db.uid('slot'), startTime, endTime, title, category: extractCategory(rawText), reminder: !/\bno reminder|reminder off\b/i.test(rawText) };
    profile.slots = [...(profile.slots || []), newSlot];
    await db.put(STORES.TIMETABLE_PROFILES, profile);
    await syncActiveProfileAlarms(profile);
    return { executed: true, refreshUI: true, undoSnapshot: { kind: 'profile_restore', beforeProfile }, reply: `Added slot "${title}" (${startTime}–${endTime}) to "${profile.name}".` };
  }

  if (intent === 'slot.shift_one') {
    const slots = profile?.slots || [];
    const target = fuzzyFindItem(rawText, slots, (s) => `${s.startTime} ${s.title} ${s.category}`);
    if (!target) return { reply: isTe ? 'ఏ స్లాట్‌ను జరపాలో చెప్పండి.' : 'Which timetable slot should I move?' };
    const times = extractAllTimes(rawText);
    const newStart = times.length >= 2 ? times[times.length - 1] : (times[0] && times[0] !== target.startTime ? times[0] : null);
    const deltaMins = extractDurationMinutes(rawText);
    const dir = extractShiftDirection(rawText);
    if (!newStart && !deltaMins) {
      return { pendingFollowUp: { intent: 'slot.shift_one', baseText: `${rawText} ${target.title}`, missing: 'time' }, reply: isTe ? `"${target.title}" ను ఏ కొత్త సమయానికి జరపాలి?` : `What new time should I move "${target.title}" to?` };
    }
    const beforeProfile = clone(profile);
    const [sh, sm] = target.startTime.split(':').map(Number);
    const [eh, em] = target.endTime.split(':').map(Number);
    let len = (eh * 60 + em) - (sh * 60 + sm);
    if (len <= 0) len = 60;
    const uStart = newStart || addMinutesToHHMM(target.startTime, dir * deltaMins);
    const uEnd = addMinutesToHHMM(uStart, len);
    profile.slots = slots.map((s) => (s.id === target.id ? { ...s, startTime: uStart, endTime: uEnd } : s));
    await db.put(STORES.TIMETABLE_PROFILES, profile);
    await syncActiveProfileAlarms(profile);
    return { executed: true, refreshUI: true, undoSnapshot: { kind: 'profile_restore', beforeProfile }, reply: `Moved "${target.title}" to ${uStart}–${uEnd} and synced reminders.` };
  }

  if (intent === 'slot.shift_bulk') {
    const mins = extractDurationMinutes(rawText);
    if (!mins) return { pendingFollowUp: { intent: 'slot.shift_bulk', baseText: rawText, missing: 'duration' }, reply: isTe ? 'ఎన్ని నిమిషాలు జరపాలి?' : 'By how many minutes should I shift those slots?' };
    const signedDelta = extractShiftDirection(rawText) * mins;
    const scope = extractBulkScope(rawText);
    const slots = profile?.slots || [];
    const now = new Date();
    const nowStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const matches = (s) => {
      if (s.doneDate === today) return false;
      if (scope === 'afternoon') return s.startTime >= '12:00' && s.startTime < '17:00';
      if (scope === 'evening') return s.startTime >= '17:00';
      if (scope === 'morning') return s.startTime < '12:00';
      return s.startTime >= nowStr;
    };
    const affected = slots.filter(matches);
    if (!affected.length) return { reply: `No pending ${scope} slots found to shift.` };
    const beforeProfile = clone(profile);
    profile.slots = slots.map((s) => matches(s) ? { ...s, startTime: addMinutesToHHMM(s.startTime, signedDelta), endTime: addMinutesToHHMM(s.endTime, signedDelta) } : s);
    await db.put(STORES.TIMETABLE_PROFILES, profile);
    await syncActiveProfileAlarms(profile);
    return { executed: true, refreshUI: true, undoSnapshot: { kind: 'profile_restore', beforeProfile }, reply: `Shifted ${affected.length} ${scope} slot(s) by ${signedDelta > 0 ? `+${signedDelta}` : signedDelta} min.` };
  }

  if (intent === 'slot.complete') {
    const slots = profile?.slots || [];
    const target = fuzzyFindItem(rawText, slots, (s) => `${s.startTime} ${s.title}`);
    if (!target) return { reply: 'Which timetable slot did you finish?' };
    const beforeProfile = clone(profile);
    await markSlotDoneToday(target.id);
    return { executed: true, refreshUI: true, undoSnapshot: { kind: 'profile_restore', beforeProfile }, reply: `Marked "${target.title}" done for today!` };
  }

  if (intent === 'slot.delete') {
    const slots = profile?.slots || [];
    const target = fuzzyFindItem(rawText, slots, (s) => `${s.startTime} ${s.title}`);
    if (!target) return { reply: 'Which timetable slot should I remove?' };
    if (!confirmed) return { requiresConfirm: true, confirmPayload: { intent, rawText, lang }, reply: `Confirm deleting slot "${target.title}" (${target.startTime})?` };
    const beforeProfile = clone(profile);
    profile.slots = slots.filter((s) => s.id !== target.id);
    await db.put(STORES.TIMETABLE_PROFILES, profile);
    await syncActiveProfileAlarms(profile);
    return { executed: true, refreshUI: true, undoSnapshot: { kind: 'profile_restore', beforeProfile }, reply: `Removed "${target.title}" from your timetable.` };
  }

  if (intent === 'profile.switch') {
    const profiles = await db.getActive(STORES.TIMETABLE_PROFILES);
    const target = fuzzyFindItem(rawText, profiles, (p) => p.name);
    if (!target) return { reply: `Available profiles: ${profiles.map((p) => p.name).join(', ')}. Which one should I activate?` };
    const beforeActiveProfileId = profile?.id || null;
    await db.setActiveProfileId(target.id);
    const count = await syncActiveProfileAlarms(target);
    return { executed: true, refreshUI: true, undoSnapshot: { kind: 'profile_restore', beforeActiveProfileId }, reply: `Switched to "${target.name}" and synced ${count} native alarm(s).` };
  }

  if (intent === 'focus.start') {
    const mins = extractDurationMinutes(rawText) || 45;
    const topic = cleanCommandPayload(rawText, /\b(start|run|begin|set|kick off|lock me in|launch|a|focus|timer|pomodoro|deep work|session|sprint|mode|studying|for|on|min|mins|minute|minutes|hour|hours|hr|hrs|kosam|pettu|chey|modalu)\b|\d+(?:\.\d+)?|ఫోకస్|టైమర్|స్టార్ట్|చేయి|నిమిషాల|గంట|కోసం|సెషన్/gi) || 'Deep Focus';
    const beforeFocus = loadActiveFocus();
    await startFocusSession({ label: topic, minutes: mins });
    return { executed: true, refreshUI: true, closeChat: true, undoSnapshot: { kind: 'focus_restore', beforeFocus }, reply: `Started ${mins}-minute focus session for "${topic}".` };
  }

  if (intent === 'focus.control') {
    const st = loadActiveFocus();
    if (!st) return { reply: 'No active focus timer is running right now.' };
    const act = extractFocusAction(rawText);
    const beforeFocus = clone(st);
    if (act === 'pause') { st.remainingSec = getFocusRemainingSec(st); st.endTimeMs = null; st.status = 'paused'; saveActiveFocus(st); return { executed: true, refreshUI: true, undoSnapshot: { kind: 'focus_restore', beforeFocus }, reply: 'Paused your focus timer.' }; }
    if (act === 'resume') { st.status = 'running'; st.endTimeMs = Date.now() + (st.remainingSec || 60) * 1000; saveActiveFocus(st); openFocusFullscreen(); return { executed: true, refreshUI: true, undoSnapshot: { kind: 'focus_restore', beforeFocus }, reply: 'Resumed focus timer.' }; }
    if (act === 'extend') { const add = extractDurationMinutes(rawText) || 10; st.totalSeconds += add * 60; if (st.status === 'running') st.endTimeMs += add * 60000; else st.remainingSec += add * 60; saveActiveFocus(st); return { executed: true, refreshUI: true, undoSnapshot: { kind: 'focus_restore', beforeFocus }, reply: `Added ${add} minutes to focus timer.` }; }
    if (act === 'finish') { await completeFocusSession(st, false); return { executed: true, refreshUI: true, reply: 'Finished and logged your focus session!' }; }
    if (act === 'cancel') { saveActiveFocus(null); return { executed: true, refreshUI: true, undoSnapshot: { kind: 'focus_restore', beforeFocus }, reply: 'Cancelled the focus session.' }; }
    return { reply: 'Say pause, resume, add 10 minutes, finish, or cancel.' };
  }

  if (intent === 'task.add') {
    const taskText = cleanCommandPayload(rawText, /^(?:please\s+)?(?:add|put|remind me to|new|create|jot down)\s+(?:a\s+)?(?:daily\s+)?(?:high priority\s+)?(?:task|to-?do)\s*(?:to|for|:|-)?\s*/i)
      .replace(/\s+(?:on my to-?do list|to today's tasks|as a task|task add chey|todo list lo pettu|టాస్క్ యాడ్ చేయి|టు-డూ లిస్ట్లో పెట్టు)$/i, '').trim();
    if (!taskText) return { pendingFollowUp: { intent: 'task.add', baseText: '', missing: 'task' }, reply: isTe ? 'ఏ టాస్క్ యాడ్ చేయాలి?' : 'What task should I add?' };
    const created = await db.put(STORES.TASKS, { text: taskText, date: today, completed: false });
    return { executed: true, refreshUI: true, undoSnapshot: { kind: 'record_delete_created', store: STORES.TASKS, id: created.id }, reply: isTe ? `"${taskText}" ను టాస్క్‌లలో చేర్చాను.` : `Added "${taskText}" to Today's tasks.` };
  }

  if (intent === 'task.complete') {
    const tasks = (await db.getActive(STORES.TASKS)).filter((t) => !t.completed);
    const target = fuzzyFindItem(rawText, tasks, (t) => t.text);
    if (!target) return { reply: 'Which pending task should I mark done?' };
    const beforeRecord = clone(target);
    await db.put(STORES.TASKS, { ...target, completed: true });
    return { executed: true, refreshUI: true, undoSnapshot: { kind: 'record_restore', store: STORES.TASKS, beforeRecord }, reply: `Checked off "${target.text}"!` };
  }

  if (intent === 'task.list') {
    const tasks = (await db.getActive(STORES.TASKS)).filter((t) => !t.completed);
    const slots = (profile?.slots || []).filter((s) => s.doneDate !== today).sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));
    const parts = [];
    if (slots.length) parts.push(`Pending slots (${slots.length}):\n` + slots.slice(0, 4).map((s) => `• ${s.startTime}–${s.endTime}: ${s.title}`).join('\n'));
    if (tasks.length) parts.push(`Open tasks (${tasks.length}):\n` + tasks.slice(0, 5).map((t) => `• ${t.text}`).join('\n'));
    return { executed: true, reply: parts.length ? parts.join('\n\n') : 'All caught up — zero pending slots or tasks left today!' };
  }

  if (intent === 'exam.start') {
    const tests = await db.getActive(STORES.TESTS);
    const isWeak = /weak|incorrect|mistake|వీక్/.test(rawText.toLowerCase());
    const isBm = /bookmark|బుక్‌మార్క్|బుక్మార్క్/.test(rawText.toLowerCase());
    const target = fuzzyFindItem(rawText, tests, (t) => `${t.title} ${t.exam} ${t.subject}`) || tests[0];
    if (!target) { ctx.navigate('exams'); return { executed: true, closeChat: true, reply: 'Opened Exams tab — import a test or load the Sample GATE EE Demo.' }; }
    const presetMode = isWeak ? 'incorrect' : isBm ? 'bookmarked' : 'full';
    window.dispatchEvent(new CustomEvent('jedidiah:launch-test', { detail: { testId: target.id, presetMode } }));
    return { executed: true, closeChat: true, reply: `Launching "${target.title}" (${presetMode} mode)...` };
  }

  if (intent === 'progress.stats') {
    const [sessions, attempts, tasks] = await Promise.all([
      db.getByIndex(STORES.FOCUS_SESSIONS, 'date', today),
      db.getActive(STORES.ATTEMPTS),
      db.getActive(STORES.TASKS)
    ]);
    const focusMins = sessions.reduce((s, x) => s + (Number(x.durationMinutes) || 0), 0);
    const todayExamMins = attempts.filter((a) => localISODate(a.submittedAt) === today).reduce((s, a) => s + Math.round((Number(a.totalTimeSec) || 0) / 60), 0);
    const best = attempts.length ? Math.max(...attempts.map((a) => Number(a.percentage || 0))).toFixed(1) : null;
    const avgAcc = attempts.length ? (attempts.reduce((s, a) => s + Number(a.accuracy || 0), 0) / attempts.length).toFixed(1) : null;
    return {
      executed: true,
      reply: `Today's study: ${focusMins + todayExamMins} min (${focusMins}m focus + ${todayExamMins}m CBT exams). ${best ? `Best mock: ${best}% · Avg accuracy: ${avgAcc}% across ${attempts.length} attempt(s).` : 'No mock attempts yet.'} Open tasks: ${tasks.filter((t) => !t.completed).length}.`
    };
  }

  if (intent === 'diary.write') {
    const content = cleanCommandPayload(rawText, /^(?:write|save|dictate|log|record|add|open)\s+(?:a\s+|this\s+to\s+my\s+|in\s+my\s+|today's\s+)?(?:quick\s+)?(?:diary|journal)\s*(?:entry|page|note)?\s*(?:and write|:|-)?\s*/i)
      .replace(/^(?:diary lo rayi|journal entry save chey|డైరీలో|జర్నల్లో)\s*/i, '').trim();
    if (!content || content.length < 3) return { pendingFollowUp: { intent: 'diary.write', baseText: '', missing: 'content' }, reply: 'Go ahead — dictate or type what you want saved in your diary.' };
    const created = await db.put(STORES.DIARY, { date: today, mood: 'Reflective', title: content.split(/\s+/).slice(0, 5).join(' '), content });
    return { executed: true, refreshUI: true, undoSnapshot: { kind: 'record_delete_created', store: STORES.DIARY, id: created.id }, reply: `Saved new diary page for ${today}.` };
  }

  if (intent === 'prayer.add') {
    const title = cleanCommandPayload(rawText, /^(?:add|put|new|save|note)\s+(?:a\s+)?(?:thanksgiving\s+)?prayer\s*(?:item|request)?\s*(?:for|to|:|-)?\s*/i)
      .replace(/\s+(?:on my prayer list|in prayers|prayer add chey|ప్రార్థన యాడ్ చేయి)$/i, '').trim();
    if (!title) return { pendingFollowUp: { intent: 'prayer.add', baseText: '', missing: 'prayer' }, reply: 'What prayer item should I add?' };
    const created = await db.put(STORES.PRAYERS, { title, category: 'Personal', status: 'active', date: today, notes: '' });
    return { executed: true, refreshUI: true, undoSnapshot: { kind: 'record_delete_created', store: STORES.PRAYERS, id: created.id }, reply: `Added "${title}" to your Prayer List.` };
  }

  if (intent === 'memory.save') {
    const fact = cleanCommandPayload(rawText, /^(?:remember(?:\s+that)?|save\s+(?:fact|to\s+(?:local\s+)?memory)|keep\s+in\s+mind|note\s+in\s+local\s+memory|store\s+in\s+memory)\s*[:\-]?\s*/i)
      .replace(/\s+(?:ani gurtu pettuko|ani memory lo pettu|అని గుర్తుంచుకో)$/i, '').trim();
    if (!fact) return { pendingFollowUp: { intent: 'memory.save', baseText: '', missing: 'fact' }, reply: 'What personal fact should I remember?' };
    const created = await db.put(STORES.MEMORIES, { category: 'Other', key: fact.split(/\s+/).slice(0, 4).join(' '), fact });
    return { executed: true, refreshUI: true, undoSnapshot: { kind: 'record_delete_created', store: STORES.MEMORIES, id: created.id }, reply: `Saved to Local Memory: "${fact}"` };
  }

  if (intent === 'vault.save') {
    const note = cleanCommandPayload(rawText, /^(?:save|store|add|clip)\s+(?:this\s+)?(?:formula|study\s+note|note)?\s*(?:to\s+(?:knowledge\s+)?vault|in\s+vault|under\s+\w+)?\s*[:\-]?\s*/i)
      .replace(/\s+(?:to vault|in vault|vault lo save chey|వాల్ట్‌లో సేవ్ చేయి)$/i, '').trim();
    if (!note) return { pendingFollowUp: { intent: 'vault.save', baseText: '', missing: 'note' }, reply: 'What formula or study note should I save to your Knowledge Vault?' };
    const created = await db.put(STORES.VAULT, { title: note.split(/\s+/).slice(0, 5).join(' '), tag: 'Formulas', content: note });
    return { executed: true, refreshUI: true, undoSnapshot: { kind: 'record_delete_created', store: STORES.VAULT, id: created.id }, reply: `Saved to Knowledge Vault: "${created.title}"` };
  }

  if (intent === 'media.control') {
    const act = extractMediaAction(rawText) || 'play';
    if (act === 'next') { audioDock.next(); return { executed: true, reply: 'Skipped to the next track.' }; }
    if (act === 'prev') { audioDock.prev(); return { executed: true, reply: 'Went back to the previous track.' }; }
    if (act === 'pause' || act === 'stop') { if (act === 'stop') audioDock.stopAndHide(); else audioDock.pause(); return { executed: true, reply: act === 'stop' ? 'Stopped audio playback.' : 'Paused audio.' }; }
    const tracks = (await db.getActive(STORES.MEDIA)).filter((m) => m.type === 'audio');
    if (audioDock.getState().track) { audioDock.play(); return { executed: true, reply: 'Resumed your Audio Dock.' }; }
    if (tracks.length) {
      const pick = fuzzyFindItem(rawText, tracks, (t) => t.title) || tracks[0];
      await audioDock.loadQueue(tracks, Math.max(0, tracks.findIndex((t) => t.id === pick.id)), true);
      return { executed: true, reply: `Playing "${pick.title}".` };
    }
    return { reply: 'No audio tracks imported yet — add songs in Hub → Media.' };
  }

  return null;
}
