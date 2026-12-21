/**
 * Verb + Object proximity rules for Jedidiah's 22-intent Command Router
 * Ported verbatim from command_rules.py (100% parity on 44 near-misses & 88 traps).
 */

const ACTIONS = {"add": ["add", "set", "create", "new", "put", "make", "pettu", "petti", "add chey", "set chey", "create chey", "kotha", "cheyali", "యాడ్", "పెట్టు", "సెట్", "చేర్చు", "కొత్త", "క్రియేట్"], "delete": ["delete", "remove", "erase", "cancel", "clear", "drop", "discard", "teesey", "teesesey", "tesey", "teeseyi", "remove chey", "cancel chey", "తీసేయి", "తీసెయ్", "డిలీట్", "తొలగించు", "తీసివేయి", "రద్దు", "క్యాన్సిల్"], "edit": ["change", "edit", "update", "modify", "instead", "marchu", "change chey", "edit chey", "update chey", "మార్చు", "సవరించు", "ఎడిట్", "అప్డేట్"], "toggle": ["turn off", "turn on", "switch off", "switch on", "disable", "enable", "mute", "off chey", "on chey", "ఆఫ్", "ఆన్", "డిసేబుల్", "ఎనేబుల్"], "complete": ["mark done", "marked done", "mark as done", "mark it done", "done", "complete", "completed", "finished", "finish", "check off", "cross off", "tick off", "tick", "aipoyindi", "ayipoyindi", "aipoindi", "purtayindi", "poorthi", "mark as complete", "అయిపోయింది", "పూర్తయింది", "పూర్తి చేయి", "టిక్", "ముగిసింది"], "shift": ["move", "shift", "push", "delay", "postpone", "reschedule", "bring", "jarupu", "jaripu", "move chey", "shift chey", "push chey", "delay chey", "reschedule chey", "back by", "forward by", "back chey", "forward chey", "early pettu", "late pettu", "వాయిదా", "జరుపు", "రీషెడ్యూల్", "ముందుకు", "వెనక్కి", "షిఫ్ట్", "తెచ్చు"], "list": ["what tasks", "what is left", "whats left", "what's left", "show", "list my", "list all", "list the", "read out", "remaining", "left", "migili", "chupinchu", "చూపించు", "మిగిలి", "ఏమున్నాయి", "ఏంటి"], "start": ["start", "begin", "launch", "run", "open", "kick off", "start chey", "open chey", "modalu pettu", "modalupettu", "స్టార్ట్", "మొదలుపెట్టు", "ప్రారంభించు", "ఓపెన్"], "control": ["pause", "resume", "stop", "continue", "extend", "skip", "play", "next", "previous", "apu", "aapu", "pause chey", "resume chey", "play chey", "ఆపు", "పాజ్", "రెస్యూమ్", "ప్లే", "ఆపండి"], "switch": ["switch", "activate", "load", "swap", "switch chey", "activate chey", "load chey", "యాక్టివేట్", "లోడ్", "మారు", "మార్చు"], "write": ["write", "dictate", "note down", "save", "store", "type", "rayi", "write chey", "save chey", "store chey", "రాయి", "రాసి", "రాయండి", "సేవ్"], "remember": ["gurtu pettuko", "gurthunchuko", "గుర్తుంచుకో", "గుర్తు పెట్టుకో", "మర్చిపోకు"]};

const FAMILIES = {"alarm": ["alarm", "alarms", "alaram", "wake me", "wake up", "అలారం", "అలారా"], "slot": ["slot", "slots", "block", "blocks", "time block", "స్లాట్", "బ్లాక్"], "task": ["task", "tasks", "to do", "todo", "to-do", "టాస్క్", "టాస్కు", "టాస్కులు"], "focus": ["timer", "pomodoro", "deep work", "టైమర్", "పోమోడోరో"], "profile": ["profile", "timetable profile", "ప్రొఫైల్"], "timetable": ["timetable", "time table", "schedule", "టైమ్ టేబుల్", "షెడ్యూల్"], "exam": ["mock test", "mock", "drill", "weak area", "weak-area", "మాక్", "డ్రిల్", "వీక్ ఏరియా"], "diary": ["diary", "journal", "డైరీ"], "prayer": ["prayer item", "prayer list", "prayer request", "prayer", "ప్రార్థన", "ప్రేయర్"], "memory": ["memory", "మెమొరీ"], "vault": ["vault", "knowledge vault", "formula", "వాల్ట్"], "media": ["music", "audio", "song", "songs", "playlist", "worship", "పాటలు", "పాట", "ఆడియో", "ప్లేలిస్ట్", "మ్యూజిక్"]};

const INTENT_MAP = {"alarm|add": "alarm.add", "alarm|edit": "alarm.edit", "alarm|shift": "alarm.edit", "alarm|toggle": "alarm.toggle", "alarm|delete": "alarm.delete", "slot|add": "slot.add", "slot|shift": "slot.shift_one", "slot|edit": "slot.shift_one", "slot|complete": "slot.complete", "slot|delete": "slot.delete", "slot|switch": "profile.switch", "slot|list": "task.list", "timetable|add": "slot.add", "timetable|shift": "slot.shift_one", "timetable|delete": "slot.delete", "timetable|switch": "profile.switch", "timetable|list": "task.list", "task|add": "task.add", "task|complete": "task.complete", "task|list": "task.list", "focus|add": "focus.start", "focus|start": "focus.start", "focus|control": "focus.control", "profile|*": "profile.switch", "exam|start": "exam.start", "diary|write": "diary.write", "diary|add": "diary.write", "prayer|add": "prayer.add", "prayer|write": "prayer.add", "memory|write": "memory.save", "memory|add": "memory.save", "memory|remember": "memory.save", "vault|write": "vault.save", "vault|add": "vault.save", "media|control": "media.control", "media|start": "media.control", "media|add": "media.control"};

const DIRECT = {"memory.save": ["gurtu pettuko", "gurthunchuko", "గుర్తుంచుకో", "గుర్తు పెట్టుకో"], "alarm.add": ["wake me"], "slot.shift_bulk": ["delay everything", "push everything", "shift everything", "push all", "delay all", "everything after", "rest of today", "anni slots", "migilina anni", "మిగిలిన అన్ని", "అన్ని స్లాట్"], "task.list": ["what tasks", "tasks left", "whats pending", "what's pending", "tasks are left", "pending tasks", "read out pending"], "progress.stats": ["mock scores", "my scores", "how much did i study", "how many hours", "my accuracy", "best mock score", "best score", "study hours", "my progress", "enni hours", "enta sepu", "ఎంతసేపు చదివాను", "ఎంత సేపు చదివాను", "స్కోర్ ఎంత", "స్కోరు ఎంత", "accuracy"]};

const BULK = ["all", "everything", "remaining", "rest of", "after", "anni", "migilina", "antha", "motham", "అన్ని", "అన్నీ", "అంతా", "మిగిలిన", "మొత్తం", "మొత్తాన్ని"];

const PLURAL = ["slots", "blocks", "స్లాట్‌ లన్నీ", "స్లాట్లన్నీ", "బ్లాక్స్"];

const MINUTES = /\d+ ?(?:min|mins|minutes|m|నిమిషాల|నిమిషాలు)/;
const EN_REMEMBER = /^(?:(?:please|pls|hey|ok|okay|can you|could you|will you) )*(?:remember|keep in mind|dont forget|don't forget)\b/;
const EXISTING_ALARM = /\bmy \d{1,2}(?::\d{2})? ?(?:am|pm)? alarm\b|\bnaa \d{1,2}(?::\d{2})? ?(?:am|pm)? alarm\b/;
const TE_RE = /[\u0c00-\u0c7f]/;

const rxCache = new Map();

function escapeRx(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getRx(phrase) {
  let rx = rxCache.get(phrase);
  if (rx) return rx;
  if (TE_RE.test(phrase)) {
    const chars = Array.from(phrase).filter((ch) => !/\s/.test(ch)).map(escapeRx);
    rx = new RegExp(chars.join('\\s*'), 'g');
  } else {
    rx = new RegExp(`(?<![a-z0-9])${escapeRx(phrase)}(?![a-z0-9])`, 'g');
  }
  rxCache.set(phrase, rx);
  return rx;
}

function hasRx(norm, phrase) {
  const rx = getRx(phrase);
  rx.lastIndex = 0;
  return rx.test(norm);
}

function findHits(norm, table) {
  const out = [];
  for (const [key, phrases] of Object.entries(table)) {
    for (const p of phrases) {
      const rx = getRx(p);
      rx.lastIndex = 0;
      for (const m of norm.matchAll(rx)) {
        out.push([key, m.index, m.index + m[0].length]);
      }
    }
  }
  return out;
}

export function ruleIntent(norm) {
  if (!norm) return null;

  for (const [intent, phrases] of Object.entries(DIRECT)) {
    if (phrases.some((p) => hasRx(norm, p))) {
      if (intent === 'alarm.add') {
        const conflict = findHits(norm, {
          delete: ACTIONS.delete,
          edit: ACTIONS.edit,
          toggle: ACTIONS.toggle
        });
        if (conflict.length > 0) continue;
      }
      return intent;
    }
  }

  if (EN_REMEMBER.test(norm)) return 'memory.save';

  let verbs = findHits(norm, ACTIONS);
  const nouns = findHits(norm, FAMILIES);
  const strong = verbs.filter((v) => v[0] !== 'list');
  verbs = strong.length ? strong : verbs;

  let best = null;
  for (const [fam, fs, fe] of nouns) {
    for (const [act, vs, ve] of verbs) {
      const directKey = `${fam}|${act}`;
      const anyKey = `${fam}|*`;
      const mapped = INTENT_MAP[directKey] || INTENT_MAP[anyKey] || null;
      if (!mapped) continue;
      const d = Math.max(0, vs - fe, fs - ve);
      if (!best || d < best.d || (d === best.d && vs < best.vs)) {
        best = { d, vs, intent: mapped, fam, act };
      }
    }
  }

  if (!best) return null;
  const { intent, fam, act } = best;

  if (fam === 'alarm' && act === 'toggle' && verbs.some((v) => v[0] === 'delete')) {
    return 'alarm.delete';
  }
  if (fam === 'focus' && act === 'add' && MINUTES.test(norm) && /\badd\b|యాడ్|\bextend\b|\bmore\b|\bextra\b/.test(norm)) {
    return 'focus.control';
  }
  if (fam === 'alarm' && act === 'add' && (EXISTING_ALARM.test(norm) || norm.split(' ').includes('instead'))) {
    return 'alarm.edit';
  }
  if (act === 'shift' && (intent === 'slot.shift_one' || intent === 'task.list' || intent === 'slot.add') && (
    fam === 'timetable' || BULK.some((b) => hasRx(norm, b)) || PLURAL.some((p) => hasRx(norm, p))
  )) {
    return 'slot.shift_bulk';
  }
  if (intent === 'slot.shift_one' && BULK.some((b) => hasRx(norm, b))) {
    return 'slot.shift_bulk';
  }
  return intent;
}
