/* Service worker: WaniKani API sync, the failure log, and the engine. */
importScripts('i18n.js', 'engine.js');
const L = (o) => WKL.L(o);

const API = 'https://api.wanikani.com/v2';
const MAX_LOG = 5000;
const SUBJECTS_MAX_AGE = 7 * 24 * 3600e3;
const STATS_MAX_AGE = 30 * 60e3;
const DEFAULT_SETTINGS = { showLive: true, minRepeat: 2, briefing: true, preview: true, lang: 'en' };

let indexPromise = null;
let syncing = null;

const store = {
  get: (keys) => chrome.storage.local.get(keys),
  set: (obj) => chrome.storage.local.set(obj),
};

function loadIndex() {
  if (!indexPromise) {
    indexPromise = store.get('subjects').then(({ subjects }) => WKCoach.buildIndex(subjects || []));
  }
  return indexPromise;
}

async function settings() {
  const { settings: s } = await store.get('settings');
  const cfg = Object.assign({}, DEFAULT_SETTINGS, s || {});
  WKL.set(cfg.lang);
  return cfg;
}

// ───────────────────────── WaniKani API ─────────────────────────

async function wk(path, token) {
  const out = [];
  let url = path.startsWith('http') ? path : API + path;
  while (url) {
    let res;
    for (let attempt = 0; attempt < 4; attempt++) {
      res = await fetch(url, { headers: { Authorization: 'Bearer ' + token, 'Wanikani-Revision': '20170710' } });
      if (res.status !== 429) break;
      await new Promise((r) => setTimeout(r, 15000)); // rate limit: 60 requests/minute
    }
    if (res.status === 401) throw new Error(L({ en: 'WaniKani rejected your token (401). Check that it was copied correctly.', da: 'WaniKani afviste dit token (401). Tjek at det er kopieret rigtigt.' }));
    if (!res.ok) throw new Error(L({ en: `WaniKani answered ${res.status} for ${url.replace(API, '')}`, da: `WaniKani svarede ${res.status} på ${url.replace(API, '')}` }));
    const body = await res.json();
    if (body.object !== 'collection') return body;
    out.push(...body.data);
    url = body.pages && body.pages.next_url;
  }
  return out;
}

function slim(item) {
  const d = item.data;
  const accepted = (d.meanings || []).filter((m) => m.accepted_answer).map((m) => m.meaning);
  const whitelist = (d.auxiliary_meanings || []).filter((a) => a.type === 'whitelist').map((a) => a.meaning);
  return {
    id: item.id, t: item.object, c: d.characters || null, lv: d.level,
    m: [...accepted, ...whitelist],
    pm: ((d.meanings || []).find((m) => m.primary) || {}).meaning || accepted[0] || '',
    r: (d.readings || []).map((r) => ({ r: r.reading, p: !!r.primary, k: r.type || null })),
    pos: d.parts_of_speech || [],
    vs: d.visually_similar_subject_ids || [],
    cs: d.component_subject_ids || [],
  };
}

async function sync({ force = false } = {}) {
  if (syncing) return syncing;
  syncing = (async () => {
    const { token, subjects, subjectsAt, statsAt } = await store.get(['token', 'subjects', 'subjectsAt', 'statsAt']);
    if (!token) throw new Error(L({ en: 'No API token yet.', da: 'Intet API-token endnu.' }));
    const now = Date.now();
    const user = await wk('/user', token);
    await store.set({ user: { name: user.data.username, level: user.data.level } });

    if (force || !subjects || !subjectsAt || now - subjectsAt > SUBJECTS_MAX_AGE) {
      const since = subjects && subjectsAt && !force ? '&updated_after=' + new Date(subjectsAt).toISOString() : '';
      const items = await wk('/subjects?types=radical,kanji,vocabulary,kana_vocabulary' + since, token);
      const byId = new Map((since ? subjects : []).map((s) => [s.id, s]));
      for (const it of items) if (!it.data.hidden_at) byId.set(it.id, slim(it)); else byId.delete(it.id);
      await store.set({ subjects: [...byId.values()], subjectsAt: now });
      indexPromise = null;
    }

    if (force || !statsAt || now - statsAt > STATS_MAX_AGE) {
      const items = await wk('/review_statistics?hidden=false', token);
      const stats = items.map((x) => ({
        id: x.data.subject_id, mi: x.data.meaning_incorrect, ri: x.data.reading_incorrect,
        ms: x.data.meaning_current_streak, rs: x.data.reading_current_streak, pc: x.data.percentage_correct,
      }));
      await store.set({ stats, statsAt: now });
    }
    return true;
  })();
  try { return await syncing; } finally { syncing = null; }
}

// ───────────────────────── answers ─────────────────────────

// When we have no API data (or WaniKani's event lacked an id), find the subject by its characters.
function resolveSubject(idx, s) {
  if (s.id != null && idx.byId.has(s.id)) return idx.byId.get(s.id);
  if (s.characters) {
    const cands = [];
    if (!s.type || s.type === 'kanji') { const k = idx.kanjiByChar.get(s.characters); if (k) cands.push(k); }
    if (!s.type || s.type !== 'kanji') cands.push(...(idx.vocabByChars.get(s.characters) || []));
    if (cands.length) return cands[0];
  }
  // Last resort: what the page told us.
  return {
    id: s.id, t: s.type || 'vocabulary', c: s.characters, m: s.meanings || [], pm: (s.meanings || [])[0] || '',
    r: (s.readings || []).map((r, i) => ({ r, p: i === 0, k: null })), pos: [], vs: [], cs: [],
  };
}

async function onAnswer(msg) {
  const [idx, cfg, { log = [] }] = await Promise.all([loadIndex(), settings(), store.get('log')]);
  const subject = resolveSubject(idx, msg.subject || {});
  const res = WKCoach.analyze({ subject, questionType: msg.questionType, answer: msg.answer }, idx);
  const entry = {
    ts: Date.now(), id: subject.id, c: subject.c, t: subject.t, q: msg.questionType, a: msg.answer,
    keys: res.keys, page: /lesson/.test(msg.page || '') ? 'lesson' : 'review', via: msg.via,
  };
  log.push(entry);
  if (log.length > MAX_LOG) log.splice(0, log.length - MAX_LOG);
  await store.set({ log });
  const repeats = {};
  for (const k of res.keys) repeats[k] = log.reduce((n, e) => n + ((e.keys || []).includes(k) ? 1 : 0), 0);
  return { hints: res.hints, repeats, haveData: idx.size > 0, showLive: cfg.showLive, subjectId: idx.byId.has(subject.id) ? subject.id : null };
}


// The latest failures, one entry per item (newest first).
function recentItems(log, idx, limit) {
  const byItem = new Map();
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i];
    const k = e.id != null ? e.id : e.c;
    let it = byItem.get(k);
    if (!it) {
      if (byItem.size >= limit) continue;
      const s = idx.byId.get(e.id);
      it = {
        id: e.id, c: e.c, t: e.t, ts: e.ts, q: e.q, a: e.a, n: 0, keys: new Set(),
        reading: s ? WKCoach.primaryReading(s) : '', meaning: s ? WKCoach.primaryMeaning(s) : '',
      };
      byItem.set(k, it);
    }
    it.n++;
    (e.keys || []).forEach((key) => it.keys.add(key));
  }
  return [...byItem.values()].map((it) => {
    const keys = [...it.keys];
    const top = keys.map((k) => WKCoach.describe(k, idx)).find(Boolean);
    return Object.assign(it, { keys, top: top ? { label: top.label, title: top.title, rule: top.rule } : null });
  });
}

async function itemDetail(id) {
  const [idx, { log = [], stats = [] }] = await Promise.all([loadIndex(), store.get(['log', 'stats'])]);
  const s = idx.byId.get(id);
  if (!s) return { ok: false, error: L({ en: 'Don\'t know that item yet — press "Update from WaniKani".', da: 'Kender ikke det emne endnu — tryk "Opdater fra WaniKani".' }) };
  const entries = log.filter((e) => e.id === id).reverse();
  const hints = [];
  const seen = new Set();
  const addHints = (list) => list.forEach((h) => { if (!seen.has(h.key)) { seen.add(h.key); hints.push(h); } });
  for (const e of entries.slice(0, 5)) addHints(WKCoach.analyze({ subject: s, questionType: e.q, answer: e.a }, idx).hints);
  for (const key of WKCoach.staticKeys(s, idx)) { const d = WKCoach.describe(key, idx); if (d) addHints([Object.assign({ key }, d)]); }
  const partners = WKCoach.transitivityPartners(s, idx);
  const conj = [WKCoach.inflect(s), ...partners.map((p) => WKCoach.inflect(p) && Object.assign(WKCoach.inflect(p), { of: p.c }))]
    .filter(Boolean);
  if (conj[0] && !conj[0].of) conj[0].of = s.c;
  const st = stats.find((x) => x.id === id) || null;
  return {
    ok: true,
    subject: { id: s.id, c: s.c, t: s.t, lv: s.lv, m: s.m, pm: s.pm, r: s.r, pos: s.pos },
    entries: entries.map((e) => ({ ts: e.ts, q: e.q, a: e.a })),
    hints, conj, stat: st,
  };
}

// What to keep in mind before starting reviews: recent mix-ups (last 14 days).
async function briefing() {
  const [idx, cfg, { log = [] }] = await Promise.all([loadIndex(), settings(), store.get('log')]);
  if (!cfg.briefing) return { items: [] };
  const since = Date.now() - 14 * 24 * 3600e3;
  const items = recentItems(log.filter((e) => e.ts >= since), idx, 6);
  return { items, hiddenOn: cfg.briefingHiddenOn || null };
}

// Before answering: a spoiler-free reminder for the item on screen.
async function preview(m) {
  const [idx, cfg, { log = [] }] = await Promise.all([loadIndex(), settings(), store.get('log')]);
  if (!cfg.preview || !idx.size || !m.characters) return { items: [] };
  const s = resolveSubject(idx, { characters: m.characters, type: m.subjectType || null });
  if (!s || s.id == null || !idx.byId.has(s.id)) return { items: [] };
  const entries = log.filter((e) => e.id === s.id).reverse();
  return { items: WKCoach.reminders(s, m.questionType, entries, idx) };
}

// ───────────────────────── overview ─────────────────────────

async function overview() {
  const [idx, cfg, data] = await Promise.all([
    loadIndex(), settings(), store.get(['log', 'stats', 'token', 'user', 'subjectsAt', 'statsAt', 'lastError']),
  ]);
  const log = data.log || [];
  const patterns = WKCoach.aggregate(log, data.stats || [], idx, { minRepeat: cfg.minRepeat });
  for (const p of patterns) {
    p.items = p.items.slice(0, 8).map((it) => {
      const s = idx.byId.get(it.id);
      return Object.assign(it, { c: s && s.c, t: s && s.t });
    });
  }
  const counts = {};
  for (const e of log) for (const k of e.keys || []) { const kind = k.split(':')[0]; counts[kind] = (counts[kind] || 0) + 1; }
  const recent = recentItems(log, idx, 60);
  return {
    patterns, recent, counts, settings: cfg,
    status: {
      hasToken: !!data.token, user: data.user || null, subjects: idx.size,
      subjectsAt: data.subjectsAt || null, statsAt: data.statsAt || null,
      logSize: log.length, lastError: data.lastError || null,
    },
  };
}

// ───────────────────────── messages ─────────────────────────

const handlers = {
  answer: (m) => onAnswer(m.answer),
  overview: () => overview(),
  item: (m) => itemDetail(m.id),
  briefing: () => briefing(),
  preview: (m) => preview(m),
  async sync(m) {
    try { await sync({ force: !!m.force }); await store.set({ lastError: null }); return { ok: true }; }
    catch (err) { await store.set({ lastError: err.message }); return { ok: false, error: err.message }; }
  },
  async saveToken(m) {
    const token = String(m.token || '').trim();
    if (!/^[0-9a-f-]{36}$/i.test(token)) return { ok: false, error: L({ en: 'That doesn\'t look like a WaniKani API token (36 characters, e.g. 1a2b3c4d-…).', da: 'Det ligner ikke et WaniKani API-token (36 tegn, fx 1a2b3c4d-…).' }) };
    try { await wk('/user', token); } catch (err) { return { ok: false, error: err.message }; }
    await store.set({ token });
    return handlers.sync({ force: true });
  },
  async forgetToken() {
    await chrome.storage.local.remove(['token', 'user', 'stats', 'statsAt']);
    return { ok: true };
  },
  async setSettings(m) {
    const cur = await settings();
    await store.set({ settings: Object.assign(cur, m.settings || {}) });
    return { ok: true };
  },
  async clearLog() { await store.set({ log: [] }); return { ok: true }; },
  // Opens the overview inside wanikani.com. The very first time (no token yet) it
  // opens the extension's own page instead, since WaniKani may ask you to log in first.
  async openOverview(m) {
    const id = m && m.id != null ? m.id : null;
    const { token } = await store.get('token');
    const url = token
      ? 'https://www.wanikani.com/dashboard#fejlcoach' + (id != null ? '-item=' + id : '')
      : chrome.runtime.getURL('overview.html') + (id != null ? '#item=' + id : '');
    await chrome.tabs.create({ url });
    return { ok: true };
  },
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const h = handlers[msg && msg.type];
  if (!h) return false;
  // Load settings first so every text comes out in the chosen language; tell the page which one.
  settings()
    .then(() => h(msg, sender))
    .then((res) => reply(res && typeof res === 'object' && !Array.isArray(res) ? Object.assign({ lang: WKL.lang }, res) : res),
      (err) => reply({ ok: false, error: String(err && err.message || err), lang: WKL.lang }));
  return true;
});

chrome.action.onClicked.addListener(() => handlers.openOverview());

chrome.runtime.onInstalled.addListener((d) => {
  if (d.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('overview.html') });
});
