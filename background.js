/* Service worker: WaniKani API sync, the failure log, and the engine. */
importScripts('engine.js');

const API = 'https://api.wanikani.com/v2';
const MAX_LOG = 5000;
const SUBJECTS_MAX_AGE = 7 * 24 * 3600e3;
const STATS_MAX_AGE = 30 * 60e3;
const DEFAULT_SETTINGS = { showLive: true, minRepeat: 2 };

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
  return Object.assign({}, DEFAULT_SETTINGS, s || {});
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
    if (res.status === 401) throw new Error('WaniKani afviste dit token (401). Tjek at det er kopieret rigtigt.');
    if (!res.ok) throw new Error(`WaniKani svarede ${res.status} på ${url.replace(API, '')}`);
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
    if (!token) throw new Error('Intet API-token endnu.');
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
  return { hints: res.hints, repeats, haveData: idx.size > 0, showLive: cfg.showLive };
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
  const recent = log.slice(-60).reverse().map((e) => {
    const s = idx.byId.get(e.id);
    return Object.assign({}, e, { r: s ? (s.r.find((r) => r.p) || s.r[0] || {}).r : '', m: s ? s.pm : '' });
  });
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
  async sync(m) {
    try { await sync({ force: !!m.force }); await store.set({ lastError: null }); return { ok: true }; }
    catch (err) { await store.set({ lastError: err.message }); return { ok: false, error: err.message }; }
  },
  async saveToken(m) {
    const token = String(m.token || '').trim();
    if (!/^[0-9a-f-]{36}$/i.test(token)) return { ok: false, error: 'Det ligner ikke et WaniKani API-token (36 tegn, fx 1a2b3c4d-…).' };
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
  async openOverview() { await chrome.tabs.create({ url: chrome.runtime.getURL('overview.html') }); return { ok: true }; },
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const h = handlers[msg && msg.type];
  if (!h) return false;
  Promise.resolve(h(msg, sender)).then(reply, (err) => reply({ ok: false, error: String(err && err.message || err) }));
  return true;
});

chrome.action.onClicked.addListener(() => handlers.openOverview());

chrome.runtime.onInstalled.addListener((d) => {
  if (d.reason === 'install') handlers.openOverview();
});
