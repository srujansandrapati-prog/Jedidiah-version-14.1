/**
 * Multilingual Entity Parser (English + Telugu Unicode + Romanized Tenglish)
 */
function pad2(n) { return String(n).padStart(2, '0'); }

export function normalizeText(raw = '') {
  return String(raw || '')
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/([a-zA-Z])\1{2,}/g, '$1$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenize(text = '') {
  return normalizeText(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s:]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

function to24Hour(hour, minute, meridiemHint = '') {
  let h = Number(hour);
  const m = Number(minute || 0);
  if (!Number.isFinite(h) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  const hint = meridiemHint.toLowerCase();
  if (hint === 'pm' || /madhyahnam|sayantram|ratri|afternoon|evening|night|మధ్యాహ్నం|సాయంత్రం|రాత్రి/.test(hint)) {
    if (h >= 1 && h <= 11) h += 12;
  } else if (hint === 'am' || /udayam|morning|dawn|tellavarujamuna|ఉదయం|తెల్లవారుజామున/.test(hint)) {
    if (h === 12) h = 0;
  }
  return `${pad2(h)}:${pad2(m)}`;
}

export function extractAllTimes(raw = '') {
  const text = normalizeText(raw);
  const lower = text.toLowerCase();
  const times = [];
  const hasMorning = /\b(morning|am|udayam|dawn|tellavarujamuna)\b|ఉదయం|తెల్లవారుజామున/.test(lower);
  const hasPm = /\b(afternoon|evening|night|tonight|pm|madhyahnam|sayantram|ratri)\b|మధ్యాహ్నం|సాయంత్రం|రాత్రి/.test(lower);
  const defaultHint = hasPm ? 'pm' : hasMorning ? 'am' : '';

  const rx = /(?:^|[\s,(])(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?|కి|గంటలకు|గంటల|ki\b|o'clock\b)?/gi;
  let m;
  while ((m = rx.exec(text)) !== null) {
    const h = Number(m[1]);
    const min = m[2] !== undefined ? Number(m[2]) : 0;
    const suffix = (m[3] || '').replace(/\./g, '').toLowerCase();
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 18).toLowerCase();
    const before = text.slice(Math.max(0, m.index - 18), m.index).toLowerCase();
    if (/^\s*(min|mins|minute|minutes|hr|hrs|hour|hours|sec|mcq|mcqs|question|questions|days|నిమిష|గంట\s|ప్రశ్న)/.test(after)) continue;
    if (/(article|mock|chapter|unit|part|section|day|q|roll|prefix)\s*$/.test(before)) continue;

    const isExplicit = m[2] !== undefined || suffix === 'am' || suffix === 'pm' || suffix === 'ki' || /కి|గంటల/.test(suffix) || /(?:at|to|from|by|around|sharp|nundi|varaku|నుండి|వరకు)\s*$/.test(before);
    if (!isExplicit || h > 23) continue;
    const hint = (suffix === 'am' || suffix === 'pm') ? suffix : defaultHint;
    const hhmm = to24Hour(h, min, hint);
    if (hhmm && !times.includes(hhmm)) times.push(hhmm);
  }
  return times;
}

export function extractTimeRange(raw = '') {
  const text = normalizeText(raw);
  const lower = text.toLowerCase();
  const m = text.match(/(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?\s*(?:to|-|–|nundi|నుండి)\s*(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?(?:\s*(?:varaku|వరకు))?/i);
  if (!m) return null;
  const hasPmCtx = /\b(afternoon|evening|night|tonight|pm|sayantram|madhyahnam|ratri)\b|మధ్యాహ్నం|సాయంత్రం|రాత్రి/.test(lower);
  const endMer = (m[6] || '').replace(/\./g, '').toLowerCase() || (hasPmCtx ? 'pm' : '');
  const startMer = (m[3] || '').replace(/\./g, '').toLowerCase() || endMer;
  let start = to24Hour(m[1], m[2] || 0, startMer);
  const end = to24Hour(m[4], m[5] || 0, endMer);
  if (!start || !end) return null;
  if (start > end && Number(m[1]) >= 8 && Number(m[1]) <= 11 && Number(m[4]) <= 12 && !m[3]) {
    start = to24Hour(m[1], m[2] || 0, 'am');
  }
  return { startTime: start, endTime: end };
}

export function extractDurationMinutes(raw = '') {
  const text = normalizeText(raw).toLowerCase();
  let total = 0;
  const hr = text.match(/(\d+(?:\.\d+)?)\s*(?:hour|hours|hr|hrs|గంట|గంటలు|గంటల)/i);
  if (hr) total += Math.round(Number(hr[1]) * 60);
  const mn = text.match(/(\d+)\s*(?:min|mins|minute|minutes|నిమిష|నిమిషాలు|నిమిషాల)/i);
  if (mn) total += Number(mn[1]);
  if (!total) {
    const pom = text.match(/pomodoro\s+(\d{1,3})\s*\/\s*\d{1,2}/i);
    if (pom) total = Number(pom[1]);
  }
  return total > 0 ? Math.min(360, total) : null;
}

export function extractShiftDirection(raw = '') {
  return /\b(earlier|pull|bring\s+.*forward|before|advance|munduku\s+teesuku|ముందుగానే)\b/.test(normalizeText(raw).toLowerCase()) ? -1 : 1;
}

export function extractBulkScope(raw = '') {
  const l = normalizeText(raw).toLowerCase();
  if (/afternoon|madhyahnam|మధ్యాహ్నం/.test(l)) return 'afternoon';
  if (/evening|night|sayantram|ratri|సాయంత్రం|రాత్రి/.test(l)) return 'evening';
  if (/morning|udayam|ఉదయం/.test(l)) return 'morning';
  return 'remaining';
}

export function extractChallengeAndDifficulty(raw = '') {
  const l = normalizeText(raw).toLowerCase();
  return {
    challenge: /\bshake\b|షేక్/.test(l) ? 'shake' : /\bmath|maths\b|మ్యాథ్స్/.test(l) ? 'math' : null,
    difficulty: /\bhard\b|హార్డ్/.test(l) ? 'hard' : /\beasy\b|ఈజీ/.test(l) ? 'easy' : /\bmedium\b|మీడియం/.test(l) ? 'medium' : null
  };
}

export function extractToggleState(raw = '') {
  const l = normalizeText(raw).toLowerCase();
  if (/\b(off|disable|mute|shut off|pause|stop|ఆఫ్|ఆపేయి|ఆఫ్లో)\b/.test(l)) return false;
  if (/\b(on|enable|reactivate|unmute|ఆన్)\b/.test(l)) return true;
  return null;
}

export function extractFocusAction(raw = '') {
  const l = normalizeText(raw).toLowerCase();
  if (/\b(pause|hold)\b|పాజ్/.test(l)) return 'pause';
  if (/\b(resume|continue)\b|రెస్యూమ్/.test(l)) return 'resume';
  if (/\b(add|extend|more)\b|కలుపు/.test(l)) return 'extend';
  if (/\b(finish|end|log|complete)\b|ఫినిష్|ముగించు/.test(l)) return 'finish';
  if (/\b(cancel|abort|discard)\b|క్యాన్సిల్/.test(l)) return 'cancel';
  return null;
}

export function extractMediaAction(raw = '') {
  const l = normalizeText(raw).toLowerCase();
  if (/\b(next|skip)\b|తర్వాతి|స్కిప్/.test(l)) return 'next';
  if (/\b(previous|prev|back)\b|ముందు/.test(l)) return 'prev';
  if (/\b(stop|mute|close)\b|ఆపు/.test(l)) return 'stop';
  if (/\b(pause)\b|పాజ్/.test(l)) return 'pause';
  if (/\b(play|resume|start)\b|ప్లే/.test(l)) return 'play';
  return null;
}

export function extractCategory(raw = '') {
  const l = normalizeText(raw).toLowerCase();
  if (/exercise|walk|workout|gym|వాక్/.test(l)) return 'Exercise';
  if (/revision|revise|రివిజన్/.test(l)) return 'Revision';
  if (/mock|practice|drill|pyq|csat|మాక్|ప్రాక్టీస్/.test(l)) return 'Practice';
  if (/diary|journal|డైరీ/.test(l)) return 'Diary';
  if (/prayer|dinner|personal|rest|ప్రేయర్|డిన్నర్|పర్సనల్/.test(l)) return 'Routine';
  return 'Study';
}

export function extractLabelAfter(raw = '', patterns = []) {
  const text = normalizeText(raw);
  for (const rx of patterns) {
    const m = text.match(rx);
    if (m && m[1]) {
      const cleaned = m[1].trim().replace(/^["'“”]+|["'“”]+$/g, '').trim();
      if (cleaned.length >= 2) return cleaned;
    }
  }
  return '';
}

export function addMinutesToHHMM(hhmm, deltaMins) {
  if (!hhmm || !hhmm.includes(':')) return hhmm;
  const [h, m] = hhmm.split(':').map(Number);
  let total = (h * 60 + m + deltaMins) % (24 * 60);
  if (total < 0) total += 24 * 60;
  return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`;
}

export function fuzzyFindItem(query, items = [], getTextFn = (x) => x.title || x.name || x.label || x.text || '') {
  if (!items.length) return null;
  const qNorm = normalizeText(query).toLowerCase();
  const qTokens = new Set(tokenize(qNorm).filter((t) => t.length > 1));
  const qTimes = extractAllTimes(query);
  if (qTimes.length) {
    for (const item of items) {
      const itTime = item.time || item.startTime || '';
      if (itTime && qTimes.includes(itTime)) return item;
    }
  }
  let best = null, bestScore = 0;
  for (const item of items) {
    const target = normalizeText(getTextFn(item)).toLowerCase();
    if (!target) continue;
    let score = qNorm.includes(target) && target.length >= 3 ? 1.2 : 0;
    const tTokens = tokenize(target).filter((t) => t.length > 1);
    if (tTokens.length) {
      let hits = 0;
      for (const tt of tTokens) {
        if (qTokens.has(tt)) hits += 1;
        else if (qNorm.includes(tt) && tt.length >= 3) hits += 0.7;
      }
      score += hits / tTokens.length;
    }
    if (score > bestScore) { bestScore = score; best = item; }
  }
  return bestScore >= 0.45 ? best : null;
}

export function cleanCommandPayload(raw, stripWordsRegex) {
  return normalizeText(raw).replace(stripWordsRegex, ' ').replace(/\s+/g, ' ').replace(/^[:\-–—,\s]+|[:\-–—,\s]+$/g, '').trim();
}
