/**
 * Jedidiah Offline Companion Engine (100% Client-Side JS Port of engine.py)
 * Pipeline: normalize -> 3-layer CrisisGate -> Rule+TF-IDF CommandRouter -> Smalltalk -> Cross-Script Phonetic SituationMatcher -> Verses + Stories
 */
import { ruleIntent } from './command-rules.js';
import { TIER_RULES } from './crisis-rules.js';

const TE_RE = /[\u0c00-\u0c7f]/;

/* ================= 1. NORMALIZATION & PHRASE MATCHING ================= */
export function normalize(text = '') {
  let t = String(text || '').normalize('NFKC').toLowerCase();
  t = t.replace(/[\u200b-\u200d\ufeff]/g, '');
  t = t.replace(/([a-z])\1{2,}/g, '$1$1');
  t = t.replace(/(?<![a-z])'|'(?![a-z])/g, ' ');
  t = t.replace(/[^\p{L}\p{M}\p{N}']/gu, ' ');
  return t.replace(/\s+/g, ' ').trim();
}

export function teSquash(t = '') {
  return String(t || '').replace(/\s+/g, '');
}

const phraseCache = new Map();

function compilePhrase(phrase) {
  if (phraseCache.has(phrase)) return phraseCache.get(phrase);
  const p = normalize(phrase);
  if (!p) { phraseCache.set(phrase, null); return null; }
  let compiled;
  if (TE_RE.test(p)) {
    compiled = { kind: 'te', val: teSquash(p) };
  } else {
    const esc = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    compiled = { kind: 'en', rx: new RegExp(`(?<![a-z0-9])${esc}(?![a-z0-9])`) };
  }
  phraseCache.set(phrase, compiled);
  return compiled;
}

export function hasPhrase(norm, phrase) {
  const c = compilePhrase(phrase);
  if (!c) return false;
  if (c.kind === 'te') return teSquash(norm).includes(c.val);
  return c.rx.test(norm);
}

/* ================= 2. CROSS-SCRIPT TELUGU PHONETICS & SPARSE TF-IDF ================= */
const STOP = new Set(
  'i me my mine myself we our you your he she it its they them the a an and or but if so of to in on at for with from by as is am are was were be been being ' +
  'do does did done have has had having this that these those there here then than too very just really also still even some any can cant could would should will ' +
  'about what when where which who how all more most much many get got'.split(' ')
);

const _TV = {};
Array.from('అఆఇఈఉఊఋఎఏఐఒఓఔ').forEach((ch, i) => {
  _TV[ch] = ['a', 'aa', 'i', 'ee', 'u', 'oo', 'ru', 'e', 'ee', 'ai', 'o', 'oo', 'au'][i];
});
const _TS = {};
Array.from('ాిీుూృెేైొోౌ').forEach((ch, i) => {
  _TS[ch] = ['aa', 'i', 'ee', 'u', 'oo', 'ru', 'e', 'ee', 'ai', 'o', 'oo', 'au'][i];
});
const _TC = {};
Array.from('కఖగఘఙచఛజఝఞటఠడఢణతథదధనపఫబభమయరఱలవశషసహళ').forEach((ch, i) => {
  _TC[ch] = [
    'k', 'kh', 'g', 'gh', 'ng', 'ch', 'chh', 'j', 'jh', 'ny',
    't', 'th', 'd', 'dh', 'n', 't', 'th', 'd', 'dh', 'n',
    'p', 'ph', 'b', 'bh', 'm', 'y', 'r', 'r', 'l', 'v',
    'sh', 'sh', 's', 'h', 'l'
  ][i];
});
_TC['ధ'] = 'dh';

export function romanizeTe(w) {
  let out = '';
  let i = 0;
  while (i < w.length) {
    const ch = w[i];
    if (_TC[ch]) {
      out += _TC[ch];
      const nxt = i + 1 < w.length ? w[i + 1] : '';
      if (nxt === '\u0c4d') { i += 2; continue; }
      if (_TS[nxt]) { out += _TS[nxt]; i += 2; continue; }
      out += 'a';
      i += 1;
      continue;
    }
    if (_TV[ch]) out += _TV[ch];
    else if (ch === 'ం' || ch === 'ఁ') out += 'n';
    else if (ch === 'ః') out += 'h';
    else if (_TS[ch]) out += _TS[ch];
    i += 1;
  }
  return out;
}

const _PH = [
  ['chh', 'c'], ['ch', 'c'], ['sh', 's'], ['th', 't'], ['dh', 'd'],
  ['kh', 'k'], ['gh', 'g'], ['bh', 'b'], ['ph', 'p'], ['jh', 'j']
];

export function phon(w) {
  let s = TE_RE.test(w) ? romanizeTe(w) : w;
  for (const [a, b] of _PH) s = s.split(a).join(b);
  s = s.replace(/w/g, 'v').replace(/z/g, 'j');
  return s.replace(/(.)\1+/g, '$1');
}

function extractFeatures(norm) {
  const feats = [];
  if (!norm) return feats;
  for (const w of norm.split(' ')) {
    if (!w || STOP.has(w)) continue;
    feats.push('w:' + w);
    const pw = `_${w}_`;
    for (const n of [3, 4]) {
      for (let i = 0; i <= pw.length - n; i++) feats.push(pw.slice(i, i + n));
    }
    const p = phon(w);
    if (p.length >= 2) {
      feats.push('p:' + p);
      const pp = `_${p}_`;
      for (const n of [3, 4]) {
        for (let i = 0; i <= pp.length - n; i++) feats.push('q' + pp.slice(i, i + n));
      }
    }
  }
  return feats;
}

class TfIdf {
  constructor(docs) {
    const df = new Map();
    for (const d of docs) {
      const seen = new Set(extractFeatures(d));
      for (const f of seen) df.set(f, (df.get(f) || 0) + 1);
    }
    const n = docs.length;
    this.n = n;
    this.idf = new Map();
    for (const [f, c] of df.entries()) {
      this.idf.set(f, Math.log((1 + n) / (1 + c)) + 1);
    }
    this.defaultIdf = Math.log(1 + n) + 1;
    this.post = new Map();
  }

  vec(norm) {
    const tf = new Map();
    for (const f of extractFeatures(norm)) tf.set(f, (tf.get(f) || 0) + 1);
    const v = new Map();
    let sqSum = 0;
    for (const [f, c] of tf.entries()) {
      const w = (1 + Math.log(c)) * (this.idf.get(f) ?? this.defaultIdf);
      v.set(f, w);
      sqSum += w * w;
    }
    const nrm = Math.sqrt(sqSum) || 1.0;
    for (const [f, w] of v.entries()) v.set(f, w / nrm);
    return v;
  }

  index(vecs) {
    for (let di = 0; di < vecs.length; di++) {
      for (const [f, x] of vecs[di].entries()) {
        let list = this.post.get(f);
        if (!list) { list = []; this.post.set(f, list); }
        list.push([di, x]);
      }
    }
  }

  sims(q) {
    const acc = new Map();
    for (const [f, qx] of q.entries()) {
      const postings = this.post.get(f);
      if (!postings) continue;
      for (let i = 0; i < postings.length; i++) {
        const [di, x] = postings[i];
        acc.set(di, (acc.get(di) || 0) + qx * x);
      }
    }
    return acc;
  }
}

function cos(a, b) {
  let small = a, large = b;
  if (a.size > b.size) { small = b; large = a; }
  let sum = 0;
  for (const [f, x] of small.entries()) {
    const y = large.get(f);
    if (y) sum += x * y;
  }
  return sum;
}

/* ================= 3. THREE-LAYER CRISIS GATE ================= */
const SOFT_EN = [
  /\b(want|wanna|wish|going|plan(?:ning)?|thinking(?: about| of)?|decided)\b.{0,25}\b(?:to )?(?:die(?! laughing| of )|kill myself|end (?:it all|it|my life)|commit suicide|disappear forever)\b/,
  /\b(?:don'?t|do not|no longer) want to (?:live|be alive|be here|exist|wake up)\b/,
  /\b(?:no (?:reason|point) (?:to|in) (?:live|living|going on|being alive)|(?:don'?t|do not|can'?t) see (?:any|a) (?:point|reason) (?:in |to )?(?:going on|living|live|continuing|being alive))\b/,
  /\b(?:better off dead|everyone would be better off without me|can'?t go on anymore)\b/,
  /\b(?:hurt|harm|cut|cutting|kill) myself\b/,
  /\bsuicid(?:e|al)\b/
];

const SOFT_TE = ['ఆత్మహత్య', 'చనిపోవాలి', 'చనిపోవాలని', 'చనిపోవాలనుకుంటున్నా', 'బతకాలని లేదు', 'బ్రతకాలని లేదు', 'చచ్చిపోవాలి'];

const SOFT_TENG = [
  /\bsuicide\b/, /\bchachipovali\b/, /\bchachipovalani\b/, /\bchanipovali\b/, /\bchanipovalani\b/,
  /\bbathakalani ledu\b/, /\bbrathakalani ledu\b/, /\bnaku bathakalani\b/, /\bchampukovali\b/
];

const IDIOM_SUPPRESS = ['bore', 'bored', 'boring', 'full bore', 'dying of boredom', 'killing me', 'literally dead', 'pichi ekkipothundi'];

const CRISIS_TEXT = {
  en: "I'm really glad you told me. What you're describing sounds serious, and you deserve real help right now.\n\n📞 Free 24×7 Helplines (India / Telangana): {nums}.\n\nIf you can, tell someone you trust to stay with you. I'm here, but I'm not a replacement for a real person who can help in the moment.",
  te: "మీరు నాకు చెప్పినందుకు సంతోషం. మీరు చెప్పింది చాలా తీవ్రమైన విషయం, ఇప్పుడే సహాయం పొందే హక్కు మీకు ఉంది.\n\n📞 ఉచిత 24×7 హెల్ప్‌లైన్లు (తెలంగాణ / ఇండియా): {nums}.\n\nవీలైతే మీరు నమ్మే వ్యక్తిని మీ దగ్గర ఉండమని చెప్పండి."
};

class CrisisGate {
  constructor(spec, soft = true) {
    const g = spec?.explicit_crisis_gates || { tiers: [], global_excluded_ambiguous_tokens: [] };
    this.tiers = g.tiers || [];
    this.soft = soft;
  }

  check(norm) {
    // Layer 1: Hard-match explicit phrases across all 12 tiers
    for (const t of this.tiers) {
      for (const plist of Object.values(t.phrases || {})) {
        for (const p of plist) {
          if (hasPhrase(norm, p)) {
            return { level: 'hard', tier: t.name, matched: p, numbers: t.telangana_india_referral || ['112', '14416 (Tele-MANAS)'] };
          }
        }
      }
    }
    if (!this.soft) return null;

    // Layer 2: 12-tier co-occurrence rules (require every evidence group to match)
    for (const t of this.tiers) {
      const rules = TIER_RULES[t.name] || [];
      for (const rule of rules) {
        if (rule.every((group) => group.some((p) => hasPhrase(norm, p)))) {
          return { level: 'rule', tier: t.name, matched: rule.map((g) => g[0]).join(' + '), numbers: t.telangana_india_referral || ['112', '14416 (Tele-MANAS)'] };
        }
      }
    }

    // Layer 3: Soft self-harm safety net (suppressed by benign boredom/hyperbole idioms)
    if (IDIOM_SUPPRESS.some((w) => hasPhrase(norm, w))) return null;
    const sq = teSquash(norm);
    let hit = null;
    for (const rx of [...SOFT_EN, ...SOFT_TENG]) {
      if (rx.test(norm)) { hit = rx.source; break; }
    }
    if (!hit) {
      for (const w of SOFT_TE) {
        if (sq.includes(teSquash(normalize(w)))) { hit = w; break; }
      }
    }
    if (hit && this.tiers[0]) {
      const t = this.tiers[0];
      return { level: 'soft', tier: t.name, matched: hit, numbers: t.telangana_india_referral || ['112', '14416 (Tele-MANAS)'] };
    }
    return null;
  }

  static message(hit) {
    const nums = (hit.numbers || ['112', '14416 (Tele-MANAS)']).join(' · ');
    return {
      en: CRISIS_TEXT.en.replace('{nums}', nums),
      te: CRISIS_TEXT.te.replace('{nums}', nums)
    };
  }
}

/* ================= 4. RULE + TF-IDF COMMAND ROUTER (22 INTENTS) ================= */
class CommandRouter {
  constructor(intents = []) {
    this.CUE_BOOST = 0.08;
    this.RULE_BONUS = 0.30;
    this.TH_CUE = 0.16;
    this.TH_NOCUE = 0.40;
    this.TRAP_MARGIN = 0.05;

    this.intents = intents;
    this.names = intents.map((it) => it.intent);
    this.byName = new Map(intents.map((it) => [it.intent, it]));
    this.exNorm = new Map();

    const allDocs = [];
    for (const it of intents) {
      const posEx = [...(it.examples_en || []), ...(it.examples_te || []), ...(it.examples_tenglish || [])].map(normalize);
      this.exNorm.set(it.intent, posEx);
      allDocs.push(...posEx);
      for (const neg of (it.not_this_intent || [])) allDocs.push(normalize(neg));
    }

    this.tfidf = new TfIdf(allDocs);
    this.posNames = [];
    const pv = [];
    for (const n of this.names) {
      for (const x of (this.exNorm.get(n) || [])) {
        this.posNames.push(n);
        pv.push(this.tfidf.vec(x));
      }
    }
    this.posIdx = new TfIdf(allDocs);
    this.posIdx.index(pv);

    this.negNames = [];
    const nv = [];
    for (const it of intents) {
      for (const x of (it.not_this_intent || [])) {
        this.negNames.push(it.intent);
        nv.push(this.tfidf.vec(normalize(x)));
      }
    }
    this.negIdx = new TfIdf(allDocs);
    this.negIdx.index(nv);

    const profDocs = this.names.map((n) => (this.exNorm.get(n) || []).join(' '));
    this.profTfidf = new TfIdf(profDocs);
    this.profVecs = profDocs.map((d) => this.profTfidf.vec(d));
    this.cues = new Map(intents.map((it) => [it.intent, (it.action_verbs || []).map(normalize)]));
  }

  route(norm) {
    if (!this.names.length || !norm) return null;
    const q = this.tfidf.vec(norm);
    const bestSingle = new Map();
    for (const [di, sc] of this.posIdx.sims(q).entries()) {
      const n = this.posNames[di];
      if (sc > (bestSingle.get(n) || 0)) bestSingle.set(n, sc);
    }

    const qp = this.profTfidf.vec(norm);
    const scores = new Map();
    for (let i = 0; i < this.names.length; i++) {
      const n = this.names[i];
      scores.set(n, 0.5 * (bestSingle.get(n) || 0) + 0.5 * cos(qp, this.profVecs[i]));
    }

    const rule = ruleIntent(norm);
    if (rule && scores.has(rule)) {
      scores.set(rule, scores.get(rule) + this.RULE_BONUS);
    }

    let bestName = null;
    let bestScore = -1;
    for (const [n, sc] of scores.entries()) {
      if (sc > bestScore) { bestScore = sc; bestName = n; }
    }
    if (!bestName) return null;

    let cue = (this.cues.get(bestName) || []).some((c) => c && hasPhrase(norm, c)) || bestName === rule;
    if (bestName === 'memory.save' && bestName !== rule) cue = false;

    const total = bestScore + (cue ? this.CUE_BOOST : 0);
    let trap = 0;
    for (const [di, t] of this.negIdx.sims(q).entries()) {
      if (this.negNames[di] === bestName && t > trap) trap = t;
    }

    const thresh = cue ? this.TH_CUE : this.TH_NOCUE;
    if (total < thresh || trap > bestScore + this.TRAP_MARGIN) return null;

    const it = this.byName.get(bestName);
    return {
      intent: bestName,
      score: Math.round(total * 1000) / 1000,
      destructive: Boolean(it.destructive),
      required: it.required_entities || [],
      follow_up_en: it.follow_up_en || '',
      follow_up_te: it.follow_up_te || ''
    };
  }
}

/* ================= 5. SMART VERSE RANGE LOOKUP ================= */
export class Verses {
  constructor(vMap = {}) {
    this.v = vMap || {};
    this.idx = new Map();
    for (const ref of Object.keys(this.v)) {
      const p = Verses.parse(ref);
      if (!p) continue;
      const key = `${p.book}|${p.ch}`;
      let list = this.idx.get(key);
      if (!list) { list = []; this.idx.set(key, list); }
      list.push([p.set, ref]);
    }
  }

  static parse(r) {
    const m = String(r || '').trim().replace(/[–—]/g, '-').replace(/^Psalms\b/, 'Psalm').match(/^(.*?) (\d+):(.+)$/);
    if (!m) return null;
    const set = new Set();
    for (const part of m[3].split(/,\s*/)) {
      if (part.includes('-')) {
        const [a, b] = part.split('-').map(Number);
        if (Number.isFinite(a) && Number.isFinite(b)) {
          for (let x = a; x <= b; x++) set.add(x);
        }
      } else {
        const x = Number(part);
        if (Number.isFinite(x)) set.add(x);
      }
    }
    return { book: m[1].trim(), ch: Number(m[2]), set };
  }

  get(ref) {
    const clean = String(ref || '').trim().replace(/[–—]/g, '-').replace(/\s+/g, ' ').replace(/^Psalms\b/, 'Psalm');
    if (this.v[clean]) return this.v[clean];
    const p = Verses.parse(clean);
    if (p) {
      const list = this.idx.get(`${p.book}|${p.ch}`) || [];
      for (const [s, k] of list) {
        let covers = true;
        for (const num of p.set) {
          if (!s.has(num)) { covers = false; break; }
        }
        if (covers) return this.v[k];
      }
    }
    return null;
  }
}

/* ================= 6. LANGUAGE DETECTOR & SITUATION MATCHER (ED_001..ED_110) ================= */
const TENGLISH_MARKERS = new Set([
  'ki', 'ni', 'tho', 'lo', 'undi', 'ledu', 'ga', 'nenu', 'naku', 'chey', 'cheyali', 'ayyindi', 'ayindi', 'kosam',
  'teliyatledu', 'amma', 'roju', 'chala', 'em', 'ela', 'avvatledu', 'chestunna', 'unnaru', 'ayipothundi', 'ra',
  'bhayam', 'malli', 'naa', 'nuvvu', 'meeru', 'enti', 'ippudu', 'repu', 'kadu', 'vachindi', 'pettu'
]);

export function langOf(text = '') {
  if (TE_RE.test(text)) return 'te';
  const toks = normalize(text).split(' ');
  for (const t of toks) {
    if (TENGLISH_MARKERS.has(t)) return 'tenglish';
  }
  return 'en';
}

class SituationMatcher {
  constructor(situations = [], verses = null) {
    this.ACCEPT = 0.40;
    this.ACCEPT_TE = 0.50;
    this.W_PROFILE = 0.6;
    this.S = situations;
    this.verses = verses;

    this.docs = []; // { ei, kind, txt }
    const parts = Array.from({ length: situations.length }, () => []);

    for (let i = 0; i < situations.length; i++) {
      const s = situations[i];
      for (const u of (s.utterances_en || [])) this.docs.push({ ei: i, kind: 'en', txt: normalize(u) });
      for (const u of (s.utterances_te || [])) this.docs.push({ ei: i, kind: TE_RE.test(u) ? 'te' : 'tenglish', txt: normalize(u) });
      for (const u of (s.utterances_tenglish || [])) this.docs.push({ ei: i, kind: 'tenglish', txt: normalize(u) });
      this.docs.push({ ei: i, kind: 'title', txt: normalize(s.title || '') });
    }

    for (const d of this.docs) parts[d.ei].push(d.txt);
    for (let i = 0; i < situations.length; i++) {
      const s = situations[i];
      const extras = [...(s.rare_keywords || []), s.reply_en || '', s.reply_te || '', s.story_tag || ''];
      for (const t of extras) parts[i].push(normalize(t));
    }

    const docTexts = this.docs.map((d) => d.txt);
    this.tfidf = new TfIdf(docTexts);
    this.tfidf.index(docTexts.map((t) => this.tfidf.vec(t)));

    this.prof = new TfIdf(docTexts);
    this.prof.index(parts.map((arr) => this.prof.vec(arr.join(' '))));

    this.kw = situations.map((s) => (s.rare_keywords || []).map(normalize).filter(Boolean));
    this.ex = situations.map((s) => (s.exclude_if || []).map(normalize).filter(Boolean));
  }

  threshold(norm) {
    return TE_RE.test(norm) ? this.ACCEPT_TE : this.ACCEPT;
  }

  match(norm) {
    if (!this.S.length || !norm) return null;
    const q = this.tfidf.vec(norm);
    const per = new Map();
    for (const [di, sim] of this.tfidf.sims(q).entries()) {
      const ei = this.docs[di].ei;
      let arr = per.get(ei);
      if (!arr) { arr = []; per.set(ei, arr); }
      arr.push(sim);
    }
    const psim = this.prof.sims(q);

    const eiSet = new Set([...per.keys(), ...psim.keys()]);
    const base = [];
    for (const ei of eiSet) {
      const sims = (per.get(ei) || [0]).sort((a, b) => b - a);
      const sc = sims[0] + 0.25 * (sims[1] || 0) + this.W_PROFILE * (psim.get(ei) || 0);
      base.push([sc, ei]);
    }
    base.sort((a, b) => b[0] - a[0]);

    const ranked = [];
    for (const [scBase, ei] of base.slice(0, 8)) {
      let sc = scBase;
      let hits = 0;
      for (const k of this.kw[ei]) {
        if (hasPhrase(norm, k)) hits++;
      }
      sc += Math.min(0.12, 0.06 * hits);
      const vetoed = this.ex[ei].some((x) => hasPhrase(norm, x));
      if (!vetoed) ranked.push([sc, ei]);
    }
    ranked.sort((a, b) => b[0] - a[0]);

    if (!ranked.length || ranked[0][0] < this.threshold(norm)) return null;
    return ranked[0];
  }

  buildReply(ei, lang) {
    const s = this.S[ei];
    const verses = (s.verse_refs || []).map((ref) => {
      const v = this.verses ? this.verses.get(ref) : null;
      return {
        ref,
        en: v?.en || '',
        te: v?.te || '',
        passage_ref: v?.ref || ref
      };
    });
    return {
      id: s.id,
      domain: s.domain,
      title: s.title,
      reply_en: s.reply_en,
      reply_te: s.reply_te,
      verses,
      story_tag: s.story_tag,
      primary_lang: (lang === 'te' || lang === 'tenglish') ? 'te' : 'en'
    };
  }
}

/* ================= 7. SMALLTALK & TOP-LEVEL COMPANION ENGINE ================= */
const SMALLTALK = [
  {
    kind: 'greeting',
    phrases: [
      'hello', 'hi', 'hey', 'hai', 'good morning', 'good evening', 'good afternoon', 'good night', 'namaste', 'namaskaram', 'how are you',
      'నమస్కారం', 'హలో', 'హాయ్', 'ఎలా ఉన్నారు', 'ఎలా ఉన్నావు', 'గుడ్ మార్నింగ్', 'గుడ్ నైట్', 'ela unnaru', 'ela unnav', 'em chestunnav'
    ],
    en: "Hello! How are you feeling today? You can ask me to set an alarm, update your timetable, or just share what's on your mind.",
    te: "నమస్కారం! ఈరోజు మీరు ఎలా ఉన్నారు? అలారం పెట్టాలన్నా, టైమ్‌టేబుల్ మార్చాలన్నా, లేదా మీ మనసులో ఏముందో చెప్పాలన్నా అడగండి."
  },
  {
    kind: 'thanks',
    phrases: ['thank you', 'thanks', 'thank u', 'thanks a lot', 'ధన్యవాదాలు', 'థాంక్స్', 'థాంక్యూ', 'thanks ra', 'dhanyavadalu'],
    en: "You're welcome! I'm right here whenever you want to talk or manage your day.",
    te: "మీకు స్వాగతం! మీరు మాట్లాడాలనుకున్నప్పుడు లేదా మీ షెడ్యూల్ మార్చుకోవాలనుకున్నప్పుడు నేను ఇక్కడే ఉన్నాను."
  }
];

function matchSmalltalk(norm) {
  if (!norm || norm.split(' ').length > 4) return null;
  const sq = teSquash(norm);
  for (const st of SMALLTALK) {
    if (st.phrases.some((p) => sq === teSquash(normalize(p)))) {
      return { type: 'smalltalk', kind: st.kind, reply_en: st.en, reply_te: st.te };
    }
  }
  return null;
}

export const FALLBACK_COPY = {
  en: "I'm not sure I caught that cleanly. Could you tell me a little more about what's going on? You can also ask me to set an alarm, add a task, or pick a topic: study & routine, health worries, family, money & career, grief & loneliness, temptation & guilt, or gratitude.",
  te: "నాకు సరిగా అర్థం కాలేదు. ఏం జరుగుతోందో కొంచెం వివరంగా చెప్పగలరా? లేదా అలారం/టాస్క్ కమాండ్ ఇవ్వండి, లేక ఒక అంశం ఎంచుకోండి: చదువు, ఆరోగ్యం, కుటుంబం, డబ్బు & కెరీర్, దుఃఖం, శోధన, కృతజ్ఞత."
};

export class OfflineCompanion {
  constructor({ crisisSpec, commands, versesMap, situations, stories }) {
    this.gate = new CrisisGate(crisisSpec, true);
    this.router = new CommandRouter(commands);
    this.verses = new Verses(versesMap);
    this.sit = new SituationMatcher(situations, this.verses);
    // Support both dict { tag: { tag, title, english, telugu } } and legacy array
    if (Array.isArray(stories)) {
      this.stories = {};
      for (const st of stories) {
        for (const t of (st.themes || [])) {
          if (!this.stories[t]) {
            this.stories[t] = { tag: t, title: st.title_en, english: st.body_en, telugu: st.body_te };
          }
        }
      }
    } else {
      this.stories = stories || {};
    }
  }

  respond(text) {
    const norm = normalize(text);
    const lang = langOf(text);

    // 1. 3-Layer Crisis Gate
    const crisisHit = this.gate.check(norm);
    if (crisisHit) {
      return {
        type: 'crisis',
        level: crisisHit.level,
        tier: crisisHit.tier,
        matched: crisisHit.matched,
        numbers: crisisHit.numbers,
        message: CrisisGate.message(crisisHit),
        lang
      };
    }

    // 2. Verb+Object + TF-IDF Command Router
    const cmd = this.router.route(norm);
    if (cmd) {
      return { type: 'command', lang, ...cmd };
    }

    // 3. Smalltalk
    const st = matchSmalltalk(norm);
    if (st) {
      return { lang, ...st };
    }

    // 4. Cross-Script Phonetic Situation Matcher (ED_001..ED_110)
    const best = this.sit.match(norm);
    if (best) {
      const r = this.sit.buildReply(best[1], lang);
      r.story = this.stories[r.story_tag] || null;
      return { type: 'situation', score: Math.round(best[0] * 1000) / 1000, lang, ...r };
    }

    // 5. Fallback
    return { type: 'fallback', lang, message: FALLBACK_COPY };
  }
}
