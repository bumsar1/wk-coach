/* Service worker: WaniKani API sync, the failure log, and the engine. */
importScripts('i18n.js', 'engine.js');
const L = (o) => WKL.L(o);

const API = 'https://api.wanikani.com/v2';
const MAX_LOG = 5000;
const SUBJECTS_MAX_AGE = 7 * 24 * 3600e3;
const STATS_MAX_AGE = 30 * 60e3;
const DEFAULT_SETTINGS = { showLive: true, minRepeat: 2, briefing: true, preview: true, lang: 'en',
  theme: 'light', wkDark: true, breakEnabled: false, breakInline: true, breakEvery: 60, breakCount: '5-10', breakMode: 'all', breakSites: '',
  workMode: false, workFrom: '08:00', workTo: '16:00', workWeekdays: true };

let indexPromise = null;
let settingsLock = Promise.resolve();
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
    r: (d.readings || []).map((r) => ({ r: r.reading, p: !!r.primary, k: r.type || null, a: r.accepted_answer !== false })),
    bl: (d.auxiliary_meanings || []).filter((a) => a.type === 'blacklist').map((a) => a.meaning),
    // One recording per voice actor (WaniKani has a female and a male voice), mp3 only.
    au: Object.values((d.pronunciation_audios || []).filter((a) => a.content_type === 'audio/mpeg')
      .reduce((o, a) => { const v = (a.metadata && a.metadata.voice_actor_id) || 0; if (!o[v]) o[v] = a.url; return o; }, {})),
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

    // Version 3 keeps accepted readings, blacklisted meanings and audio (for reviews on the break screen).
    const { subjectsV } = await store.get('subjectsV');
    if (subjectsV !== 3) force = true;
    if (force || !subjects || !subjectsAt || now - subjectsAt > SUBJECTS_MAX_AGE) {
      const since = subjects && subjectsAt && !force ? '&updated_after=' + new Date(subjectsAt).toISOString() : '';
      const items = await wk('/subjects?types=radical,kanji,vocabulary,kana_vocabulary' + since, token);
      const byId = new Map((since ? subjects : []).map((s) => [s.id, s]));
      for (const it of items) if (!it.data.hidden_at) byId.set(it.id, slim(it)); else byId.delete(it.id);
      await store.set({ subjects: [...byId.values()], subjectsAt: now, subjectsV: 3 });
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

// ───────────────────────── friends ─────────────────────────
// A friend gives you a WaniKani API token without any ticked permissions: it can only read.
// Stats are fetched straight from api.wanikani.com and kept in this browser; no server.
const FRIENDS_MAX_AGE = 30 * 60e3;
const SRS_GROUP = (st) => (st >= 9 ? 'burned' : st === 8 ? 'enlightened' : st === 7 ? 'master' : st >= 5 ? 'guru' : 'apprentice');
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

async function personStats(token) {
  const now = Date.now(), week = now - 7 * 864e5;
  const user = await wk('/user', token);
  const [summary, assignments, levels, stats] = await Promise.all([
    wk('/summary', token),
    wk('/assignments?hidden=false&started=true', token),
    wk('/level_progressions', token),
    wk('/review_statistics?hidden=false', token),
  ]);
  const u = user.data;
  const { subjects = [] } = await store.get('subjects');
  const levelOf = new Map(subjects.map((x) => [x.id, x.lv]));
  const levelKanji = subjects.filter((x) => x.t === 'kanji' && x.lv === u.level).length;
  let reviewsNow = 0, next24 = 0, nextAt = null;
  for (const r of summary.data.reviews || []) {
    const n = (r.subject_ids || []).length;
    const at = Date.parse(r.available_at);
    if (at <= now) reviewsNow += n; else if (at <= now + 864e5) next24 += n;
    if (n && at > now && (nextAt == null || at < nextAt)) nextAt = at;
  }
  const lessons = (summary.data.lessons || []).reduce((n, l) => n + (Date.parse(l.available_at) <= now ? (l.subject_ids || []).length : 0), 0);

  const srs = { apprentice: 0, guru: 0, master: 0, enlightened: 0, burned: 0 };
  const learned = { radical: 0, kanji: 0, vocabulary: 0 };
  let passedWeek = 0, burnedWeek = 0, passedLevel = 0, month = 0;
  const days = {}; // local date → items passed (Guru for the first time) that day, last 8 weeks
  const dayKey = (t) => { const x = new Date(t); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const monthStart = new Date(new Date(now).getFullYear(), new Date(now).getMonth(), 1).getTime();
  for (const a of assignments) {
    const d = a.data;
    if (d.passed_at) {
      const t = Date.parse(d.passed_at);
      if (t >= now - 56 * 864e5) days[dayKey(t)] = (days[dayKey(t)] || 0) + 1;
      if (t >= monthStart) month++;
      if (d.subject_type === 'kanji' && levelOf.get(d.subject_id) === u.level) passedLevel++;
    }
    if (!d.srs_stage) continue;
    srs[SRS_GROUP(d.srs_stage)]++;
    const type = d.subject_type === 'kana_vocabulary' ? 'vocabulary' : d.subject_type;
    if (d.srs_stage >= 5 && type in learned) learned[type]++;
    if (d.passed_at && Date.parse(d.passed_at) >= week) passedWeek++;
    if (d.burned_at && Date.parse(d.burned_at) >= week) burnedWeek++;
  }

  const lv = levels.filter((x) => !x.data.abandoned_at);
  const current = lv.filter((x) => x.data.level === u.level).pop();
  // Every level started, for the climb chart. A reset leaves abandoned levels behind; those are skipped.
  const history = lv.filter((x) => x.data.unlocked_at)
    .map((x) => ({ level: x.data.level, start: Date.parse(x.data.unlocked_at), passed: x.data.passed_at ? Date.parse(x.data.passed_at) : null }));
  // Days in a row with something passed, counting today only if it already has one.
  let streak = 0;
  for (let i = days[dayKey(now)] ? 0 : 1; days[dayKey(now - i * 864e5)]; i++) streak++;
  const passedDays = lv.filter((x) => x.data.passed_at && x.data.unlocked_at)
    .map((x) => (Date.parse(x.data.passed_at) - Date.parse(x.data.unlocked_at)) / 864e5).slice(-10);

  let correct = 0, total = 0;
  const hard = [];
  for (const x of stats) {
    const d = x.data;
    const c = d.meaning_correct + d.reading_correct, t = c + d.meaning_incorrect + d.reading_incorrect;
    correct += c; total += t;
    if (t >= 6) hard.push({ id: d.subject_id, pc: d.percentage_correct, n: t });
  }
  hard.sort((a, b) => a.pc - b.pc || b.n - a.n);

  return {
    name: u.username, level: u.level, maxLevel: (u.subscription && u.subscription.max_level_granted) || null,
    since: u.started_at ? Date.parse(u.started_at) : null, vacation: !!u.current_vacation_started_at,
    reviewsNow, next24, lessons, srs, learned, passedWeek, burnedWeek,
    levelDays: current && current.data.unlocked_at ? (now - Date.parse(current.data.unlocked_at)) / 864e5 : null,
    typicalDays: median(passedDays),
    accuracy: total ? correct / total : null, answers: total,
    hard: hard.slice(0, 10),
    // WaniKani's rule for leaving a level: 90% of its kanji to Guru.
    passedLevel, neededLevel: Math.ceil(levelKanji * 0.9), nextAt, month, days, streak, history,
  };
}

// Does the token allow sending reviews? An empty review is refused as invalid (422) by a
// token that may write, and as forbidden (403) by a read-only one. Nothing is sent either way.
async function tokenCanWrite(token) {
  const res = await fetch(API + '/reviews', {
    method: 'POST', body: '{}',
    headers: { Authorization: 'Bearer ' + token, 'Wanikani-Revision': '20170710', 'Content-Type': 'application/json' },
  });
  return res.status !== 401 && res.status !== 403;
}

let friendsRefreshing = null;
async function refreshFriends(force) {
  if (friendsRefreshing) return friendsRefreshing;
  friendsRefreshing = (async () => {
    const { friends = [], token, meStats } = await store.get(['friends', 'token', 'meStats']);
    const old = (at) => force || !at || Date.now() - at > FRIENDS_MAX_AGE;
    const jobs = friends.map(async (f) => {
      if (!old(f.at)) return f;
      try { return Object.assign({}, f, { stats: await personStats(f.token), at: Date.now(), error: null }); }
      catch (e) { return Object.assign({}, f, { error: e.message, at: Date.now() }); }
    });
    if (token && old(meStats && meStats.at)) {
      jobs.push(personStats(token).then((st) => store.set({ meStats: { stats: st, at: Date.now() } })).catch(() => {}).then(() => null));
    }
    const updated = (await Promise.all(jobs)).filter(Boolean);
    // Keep friends added or removed while we were fetching.
    const { friends: now = [] } = await store.get('friends');
    const byId = new Map(updated.map((f) => [f.id, f]));
    await store.set({ friends: now.map((f) => byId.get(f.id) || f) });
  })();
  try { await friendsRefreshing; } finally { friendsRefreshing = null; }
}

async function friendsView() {
  const [idx, { friends = [], meStats }] = await Promise.all([loadIndex(), store.get(['friends', 'meStats'])]);
  const subj = (h) => { const s = idx.byId.get(h.id); return Object.assign({}, h, s ? { c: s.c, t: s.t, pm: s.pm } : {}); };
  const pub = (st) => st && Object.assign({}, st, { hard: (st.hard || []).map(subj) });
  return {
    me: meStats ? { stats: pub(meStats.stats), at: meStats.at } : null,
    // Never hand the tokens to the page.
    friends: friends.map((f) => ({ id: f.id, stats: pub(f.stats), at: f.at, error: f.error || null })),
  };
}

// ───────────────────────── messages ─────────────────────────

// ── Review breaks: now and then, stop the user on other websites until they've done some reviews ──
const GATE_ORIGINS = ['<all_urls>'];
const randInt = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
// Random, so it doesn't feel like a timer: between half and one and a half times the chosen interval.
const nextDue = (cfg) => Date.now() + Math.round((Number(cfg.breakEvery) || 60) * (0.5 + Math.random()) * 60e3);
const parseSites = (s) => String(s || '').split(/[\s,]+/)
  .map((x) => x.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').replace(/[/:].*$/, ''))
  .filter(Boolean);
const siteListed = (host, list) => { host = host.replace(/^www\./, ''); return list.some((d) => host === d || host.endsWith('.' + d)); };
let gateLock = Promise.resolve();
const locked = (fn) => (gateLock = gateLock.then(fn, fn));

async function reviewsAvailable(token) {
  const { summaryCache: c } = await store.get('summaryCache');
  if (c && Date.now() - c.at < 5 * 60e3) return c.n;
  const body = await wk('/summary', token);
  const now = Date.now();
  const n = ((body.data && body.data.reviews) || [])
    .filter((r) => new Date(r.available_at).getTime() <= now)
    .reduce((sum, r) => sum + (r.subject_ids || []).length, 0);
  await store.set({ summaryCache: { at: now, n } });
  return n;
}

// ── Working mode: no review breaks during working hours (e.g. 08–16, Monday to Friday) ──
const atTime = (base, hhmm) => { const [h, m] = String(hhmm || '').split(':').map(Number); const d = new Date(base); d.setHours(h || 0, m || 0, 0, 0); return d.getTime(); };
// Returns when today's working time ends if we are inside it now, otherwise null.
function workUntil(cfg, now = Date.now()) {
  if (!cfg.workMode) return null;
  const day = new Date(now).getDay();
  if (cfg.workWeekdays !== false && (day === 0 || day === 6)) return null;
  const from = atTime(now, cfg.workFrom || '08:00'), to = atTime(now, cfg.workTo || '16:00');
  return now >= from && now < to ? to : null;
}

const gateCheck = (m) => locked(async () => {
  const cfg = await settings();
  if (!cfg.breakEnabled) return { block: false };
  const listed = siteListed(String(m.host || '').toLowerCase(), parseSites(cfg.breakSites));
  if (cfg.breakMode === 'only' ? !listed : listed) return { block: false };
  let { gate, token } = await store.get(['gate', 'token']);
  if (!token) return { block: false };
  gate = gate || {};
  // At work: no break (not even one already going). The next one comes a while after work ends.
  const until = gate.forced ? null : workUntil(cfg);
  if (until) {
    if (gate.active || !gate.dueAt || gate.dueAt < until) await store.set({ gate: { dueAt: until + Math.round(Math.random() * (Number(cfg.breakEvery) || 60) * 60e3) } });
    return { block: false };
  }
  if (gate.active) return { block: true, need: gate.need, done: gate.done.length };
  if (!gate.dueAt) { await store.set({ gate: { dueAt: nextDue(cfg) } }); return { block: false }; }
  if (Date.now() < gate.dueAt) return { block: false, finished: !!(gate.finished && Date.now() - gate.finished.at < 15000) };
  let avail = 0;
  try { avail = await reviewsAvailable(token); } catch (e) { return { block: false }; }
  // Nothing to review: don't block, look again in 15 minutes.
  if (!avail) { await store.set({ gate: { dueAt: Date.now() + 15 * 60e3 } }); return { block: false }; }
  const [lo, hi] = String(cfg.breakCount || '5-10').split('-').map(Number);
  gate = { active: true, need: Math.min(randInt(lo, hi || lo), avail), done: [], startedAt: Date.now(), forced: !!gate.forced };
  await store.set({ gate });
  return { block: true, need: gate.need, done: 0 };
});

// Every answered review item counts once, right or wrong.
const reviewed = (m) => locked(async () => {
  let { gate } = await store.get('gate');
  if (!gate || !gate.active) return { ok: true };
  const k = String(m.c || m.id); // characters: the event and the DOM fallback both have them
  if (!gate.done.includes(k)) gate.done.push(k);
  if (gate.done.length >= gate.need) gate = { dueAt: nextDue(await settings()), finished: { at: Date.now(), n: gate.done.length } };
  await store.set({ gate, summaryCache: null });
  return { ok: true };
});
const reviewedAndBadge = (m) => { badgeSoon(); return reviewed(m); };

// ── Reviews waiting, as a badge on the toolbar icon ──
function showBadge(n) {
  if (!chrome.action || !chrome.action.setBadgeText) return;
  const text = !n ? '' : n > 999 ? Math.floor(n / 1000) + 'k+' : String(n);
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color: '#00aaff' });
  if (chrome.action.setBadgeTextColor) chrome.action.setBadgeTextColor({ color: '#ffffff' });
}
let badgeTimer = null;
async function updateBadge() {
  const { token } = await store.get('token');
  if (!token) { showBadge(0); return; }
  try {
    const body = await wk('/summary', token);
    const now = Date.now();
    const n = (body.data.reviews || []).filter((x) => Date.parse(x.available_at) <= now).reduce((a, x) => a + (x.subject_ids || []).length, 0);
    await store.set({ summaryCache: { at: now, n } });
    showBadge(n);
  } catch (e) { /* offline or WaniKani down: keep the last number */ }
}
// While you do reviews the number drops; check again shortly after you stop answering.
const badgeSoon = () => { clearTimeout(badgeTimer); badgeTimer = setTimeout(() => updateBadge(), 8000); };
// WaniKani releases reviews on the hour: check just after each hour, and every 15 minutes in between.
function scheduleBadge() {
  if (!chrome.alarms) return;
  const next = new Date(); next.setMinutes(0, 20, 0); next.setHours(next.getHours() + 1);
  chrome.alarms.create('badge-hour', { when: next.getTime(), periodInMinutes: 60 });
  chrome.alarms.create('badge', { periodInMinutes: 15 });
}
if (chrome.alarms) chrome.alarms.onAlarm.addListener((a) => { if (a.name.startsWith('badge')) updateBadge(); });

async function syncGateScript() {
  if (!chrome.scripting || !chrome.permissions) return;
  const cfg = await settings();
  const has = await chrome.permissions.contains({ origins: GATE_ORIGINS });
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: ['gate'] });
  if (cfg.breakEnabled && has) {
    if (existing.length) return;
    await chrome.scripting.registerContentScripts([{
      id: 'gate', matches: ['<all_urls>'], excludeMatches: ['*://*.wanikani.com/*'],
      js: ['i18n.js', 'gate.js'], runAt: 'document_idle',
    }]);
    // Tabs that are already open get it too, without a reload.
    for (const tab of await chrome.tabs.query({})) {
      if (!/^https?:/.test(tab.url || '') || /(^|\.)wanikani\.com$/.test(new URL(tab.url).hostname)) continue;
      chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['i18n.js', 'gate.js'] }).catch(() => {});
    }
  } else if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: ['gate'] });
}

// ── Reviews right on the break screen ──
// Sending a review needs a token with the "reviews:create" permission. We find out by
// posting an empty review: WaniKani answers 422 (invalid) if the token may, 403 if not.
async function canSubmit(token) {
  const key = token.slice(-6);
  const { writeProbe: w } = await store.get('writeProbe');
  if (w && w.key === key && Date.now() - w.at < 24 * 3600e3) return w.ok;
  const res = await fetch(API + '/reviews', {
    method: 'POST', body: '{}',
    headers: { Authorization: 'Bearer ' + token, 'Wanikani-Revision': '20170710', 'Content-Type': 'application/json' },
  });
  const ok = res.status !== 401 && res.status !== 403;
  await store.set({ writeProbe: { key, ok, at: Date.now() } });
  return ok;
}

async function synonyms(token) {
  const { syn, synAt } = await store.get(['syn', 'synAt']);
  if (syn && Date.now() - synAt < 6 * 3600e3) return syn;
  const out = {};
  for (const x of await wk('/study_materials', token)) if ((x.data.meaning_synonyms || []).length) out[x.data.subject_id] = x.data.meaning_synonyms;
  await store.set({ syn: out, synAt: Date.now() });
  return out;
}

const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const hasReading = (s) => s.t !== 'radical' && s.t !== 'kana_vocabulary' && (s.r || []).length > 0;

const quizStart = () => locked(async () => {
  const cfg = await settings();
  let { gate, token } = await store.get(['gate', 'token']);
  if (!cfg.breakInline || !gate || !gate.active || !token) return { ok: false };
  try { if (!(await canSubmit(token))) return { ok: false, reason: 'perm' }; } catch (e) { return { ok: false, reason: 'net' }; }
  // Words fetched before audio was kept: fetch them again in the background.
  const { subjectsV } = await store.get('subjectsV');
  if (subjectsV !== 3) sync({ force: true }).catch(() => {});
  const idx = await loadIndex();
  if (!gate.quiz) {
    let list;
    try { list = await wk('/assignments?immediately_available_for_review=true&hidden=false', token); } catch (e) { return { ok: false, reason: 'net' }; }
    const pool = shuffle(list.filter((a) => (idx.byId.get(a.data.subject_id) || {}).c));
    gate.quiz = pool.slice(0, gate.need - gate.done.length).map((a) => ({ a: a.id, s: a.data.subject_id }));
    // Fewer waiting than we thought (done in another tab meanwhile): ask for what's there.
    gate.need = gate.done.length + gate.quiz.length;
    await store.set({ gate });
  }
  return {
    ok: true,
    items: gate.quiz.map((q) => { const s = idx.byId.get(q.s); return { a: q.a, id: s.id, t: s.t, c: s.c, reading: hasReading(s), audio: !!(s.au && s.au.length) }; }),
  };
});

const toHira = (s) => String(s || '').replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
const normMeaning = (s) => String(s || '').toLowerCase().replace(/[-_/]/g, ' ').replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
// Like WaniKani: short answers must be exact, longer ones may have a small typo.
const typoOk = (ans, want) => lev(ans, want) <= (want.length <= 3 ? 0 : want.length <= 5 ? 1 : want.length <= 7 ? 2 : 2 + Math.floor(want.length / 7));

async function quizCheck(m) {
  const idx = await loadIndex();
  const s = idx.byId.get(m.id);
  const ans = String(m.answer || '').trim();
  if (!s || !ans) return { result: 'retry' };
  let correct = false, expected;
  if (m.q === 'meaning') {
    if (/^[぀-ヿー]+$/.test(ans)) return { result: 'retry', msg: L({ en: 'We want the meaning, not the reading.', da: 'Vi vil have betydningen, ikke læsningen.' }) };
    const { token } = await store.get('token');
    const syn = await synonyms(token).catch(() => ({}));
    const a = normMeaning(ans);
    const black = (s.bl || []).map(normMeaning).includes(a);
    const wants = [...(s.m || []), ...(syn[s.id] || [])].map(normMeaning);
    correct = !black && (wants.includes(a) || wants.some((w) => typoOk(a, w)));
    expected = [s.pm, ...(s.m || []).filter((x) => x !== s.pm).slice(0, 2)].join(', ');
  } else {
    const kana = toHira(ans).replace(/n$/, 'ん');
    if (/[a-z]/i.test(kana)) return { result: 'retry', msg: L({ en: 'Type the reading in kana.', da: 'Skriv læsningen med kana.' }) };
    const accepted = (s.r || []).filter((r) => (r.a != null ? r.a : true) && (s.t !== 'kanji' || r.p));
    if (accepted.some((r) => toHira(r.r) === kana)) correct = true;
    else if (s.t === 'kanji' && (s.r || []).some((r) => toHira(r.r) === kana)) {
      const kind = (accepted[0] || {}).k === 'onyomi' ? "on'yomi" : "kun'yomi";
      return { result: 'retry', msg: L({ en: `Right reading, but WaniKani wants the ${kind} here.`, da: `Rigtig læsning, men WaniKani vil have ${kind} her.` }) };
    }
    expected = accepted.map((r) => r.r).join('、');
  }
  if (correct) return { result: 'correct' };
  // Wrong: log it like any other mistake, and return the coach's hint.
  const res = await onAnswer({ subject: { id: s.id, characters: s.c, type: s.t }, questionType: m.q, answer: ans, page: 'break', via: 'break' });
  const h = (res.hints || [])[0];
  return { result: 'wrong', expected, hint: h ? { label: h.label, title: h.title, rule: h.rule } : null };
}

// An item is finished (meaning and reading both right in the end): send it to WaniKani.
const quizSubmit = (m) => locked(async () => {
  const { token, gate } = await store.get(['token', 'gate']);
  const res = await fetch(API + '/reviews', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Wanikani-Revision': '20170710', 'Content-Type': 'application/json' },
    body: JSON.stringify({ review: { assignment_id: m.a, incorrect_meaning_answers: m.im || 0, incorrect_reading_answers: m.ir || 0 } }),
  }).catch(() => null);
  if (!res) return { ok: false, error: L({ en: 'No connection to WaniKani — try again.', da: 'Ingen forbindelse til WaniKani — prøv igen.' }) };
  if (res.status === 401 || res.status === 403) {
    await store.set({ writeProbe: { key: token.slice(-6), ok: false, at: Date.now() } });
    return { ok: false, perm: true };
  }
  // 422 = already reviewed somewhere else; it still counts.
  if (!res.ok && res.status !== 422) return { ok: false, error: L({ en: `WaniKani answered ${res.status}.`, da: `WaniKani svarede ${res.status}.` }) };
  if (gate && gate.quiz) { gate.quiz = gate.quiz.filter((q) => q.a !== m.a); await store.set({ gate }); }
  return { ok: true };
}).then(async (r) => { if (r.ok) await reviewed({ c: m.c }); return r; });

// ── Pronunciation audio ──
// Played from a hidden extension page, not from the website the break is on:
// many sites (YouTube …) only allow sound from their own servers.
let offscreenCreating = null;
async function ensureOffscreen() {
  if (!chrome.offscreen) return false;
  const open = chrome.runtime.getContexts ? await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }) : [];
  if (open.length) return true;
  if (!offscreenCreating) {
    offscreenCreating = chrome.offscreen.createDocument({
      url: 'offscreen.html', reasons: ['AUDIO_PLAYBACK'], justification: 'Play WaniKani pronunciation audio on the review break',
    }).catch(() => {}).finally(() => { offscreenCreating = null; });
  }
  await offscreenCreating;
  return true;
}
async function playAudio(m) {
  const s = (await loadIndex()).byId.get(m.id);
  if (!s || !s.au || !s.au.length) return { ok: false };
  const { settings: st } = await store.get('settings');
  const voice = (st && st.voice) || 'random';
  const url = voice === 'random' ? s.au[Math.floor(Math.random() * s.au.length)] : s.au[voice === 'second' ? s.au.length - 1 : 0];
  if (!(await ensureOffscreen())) return { ok: false };
  await chrome.runtime.sendMessage({ target: 'wkc-offscreen', type: 'play', url }).catch(() => {});
  return { ok: true };
}

// ── Updates: compare with the newest version on GitHub ──
const UPDATER = 'dk.wkcoach.updater';
const REPO_API_MANIFEST = 'https://api.github.com/repos/bumsar1/wk-coach/contents/manifest.json?ref=master';
const REPO_MANIFEST = 'https://raw.githubusercontent.com/bumsar1/wk-coach/master/manifest.json';
async function checkUpdate(force) {
  const { updateInfo: u } = await store.get('updateInfo');
  const current = chrome.runtime.getManifest().version;
  if (!force && u && u.current === current && Date.now() - u.at < 15 * 60e3) return u;
  let latest = current;
  // GitHub's API first: raw.githubusercontent.com can serve a copy that is minutes or more out of date.
  for (const [url, opts] of [
    [REPO_API_MANIFEST, { cache: 'no-store', headers: { Accept: 'application/vnd.github.raw+json' } }],
    [REPO_MANIFEST + '?t=' + Date.now(), { cache: 'no-store' }],
  ]) {
    try {
      const res = await fetch(url, opts);
      if (!res.ok) continue;
      const v = (await res.json()).version;
      if (v) { latest = v; break; }
    } catch (e) { /* offline, or the API's hourly limit: try the next */ }
  }
  const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
  const info = { at: Date.now(), current, latest, available: newer(latest, current) };
  await store.set({ updateInfo: info });
  return info;
}

const handlers = {
  gateCheck: (m) => gateCheck(m),
  reviewed: (m) => reviewedAndBadge(m),
  quizStart: () => quizStart(),
  quizCheck: (m) => quizCheck(m),
  quizSubmit: (m) => quizSubmit(m),
  playAudio: (m) => playAudio(m),
  async gateSkip() {
    await locked(async () => store.set({ gate: { dueAt: nextDue(await settings()), skipped: Date.now() } }));
    return { ok: true };
  },
  async breakNow() { await locked(() => store.set({ gate: { dueAt: Date.now() - 1, forced: true } })); await syncGateScript(); return { ok: true }; },
  async gateState() {
    const { gate } = await store.get('gate');
    const has = chrome.permissions ? await chrome.permissions.contains({ origins: GATE_ORIGINS }) : true;
    let { writeProbe: w, token } = await store.get(['writeProbe', 'token']);
    if (token && (!w || w.key !== token.slice(-6))) { try { await canSubmit(token); } catch (e) {} ({ writeProbe: w } = await store.get('writeProbe')); }
    return { gate: gate || {}, permission: has, workUntil: workUntil(await settings()), canSubmit: w && token && w.key === token.slice(-6) ? w.ok : null };
  },
  checkUpdate: (m) => checkUpdate(!!(m && m.force)),
  // The Mac helper ("Install updater (Mac).command") can fetch the new version into the folder.
  async updaterState() {
    if (!chrome.runtime.sendNativeMessage) return { installed: false };
    try { const r = await chrome.runtime.sendNativeMessage(UPDATER, { cmd: 'ping' }); return { installed: !!(r && r.ok), id: chrome.runtime.id }; }
    catch (e) { return { installed: false, error: String(e && e.message || e), id: chrome.runtime.id }; }
  },
  async selfUpdate() {
    let r;
    try { r = await chrome.runtime.sendNativeMessage(UPDATER, { cmd: 'update' }); }
    catch (e) { return { ok: false, error: String(e && e.message || e) }; }
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || 'Update failed' };
    await store.set({ updateInfo: null });
    setTimeout(() => chrome.runtime.reload(), 300);
    return { ok: true };
  },
  reloadExtension() { setTimeout(() => chrome.runtime.reload(), 100); return { ok: true }; },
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
    canSubmit(token).catch(() => {}); // can it send reviews from the break screen?
    updateBadge();
    return handlers.sync({ force: true });
  },
  async forgetToken() {
    await chrome.storage.local.remove(['token', 'user', 'stats', 'statsAt', 'meStats']);
    showBadge(0);
    return { ok: true };
  },
  async setSettings(m) {
    // One at a time: two changes at once would each start from the old settings and one would be lost.
    const next = await (settingsLock = settingsLock.then(async () => {
      const merged = Object.assign(await settings(), m.settings || {});
      await store.set({ settings: merged });
      return merged;
    }, () => {}));
    if (m.settings && 'breakEnabled' in m.settings) {
      await locked(() => store.set({ gate: next.breakEnabled ? { dueAt: nextDue(next) } : {} }));
      await syncGateScript();
    } else if (m.settings && 'breakEvery' in m.settings) {
      await locked(async () => { const { gate } = await store.get('gate'); if (!gate || !gate.active) await store.set({ gate: { dueAt: nextDue(next) } }); });
    }
    return { ok: true };
  },
  // Lessons and reviews waiting right now, for the popup.
  async myCounts() {
    const { token } = await store.get('token');
    if (!token) return { ok: false };
    const body = await wk('/summary', token);
    const now = Date.now();
    const sum = (list, until) => (list || []).filter((x) => Date.parse(x.available_at) <= until)
      .reduce((n, x) => n + (x.subject_ids || []).length, 0);
    const reviews = sum(body.data.reviews, now);
    const next = (body.data.reviews || []).find((x) => Date.parse(x.available_at) > now && (x.subject_ids || []).length);
    await store.set({ summaryCache: { at: now, n: reviews } }); // the review break uses the same number
    showBadge(reviews);
    return { ok: true, reviews, lessons: sum(body.data.lessons, now), next24: sum(body.data.reviews, now + 864e5) - reviews,
      nextAt: next ? Date.parse(next.available_at) : null };
  },
  async friends(m) {
    if (m && m.refresh) await refreshFriends(!!m.force);
    return friendsView();
  },
  async addFriend(m) {
    const token = String(m.token || '').trim();
    if (!/^[0-9a-f-]{36}$/i.test(token)) return { ok: false, error: L({ en: 'That doesn\'t look like a WaniKani API token (36 characters, e.g. 1a2b3c4d-…).', da: 'Det ligner ikke et WaniKani API-token (36 tegn, fx 1a2b3c4d-…).' }) };
    const { friends = [], token: mine } = await store.get(['friends', 'token']);
    if (token === mine) return { ok: false, error: L({ en: 'That is your own token.', da: 'Det er dit eget token.' }) };
    if (friends.some((f) => f.token === token)) return { ok: false, error: L({ en: 'That friend is already added.', da: 'Den ven er allerede tilføjet.' }) };
    let stats;
    try { stats = await personStats(token); } catch (err) { return { ok: false, error: err.message }; }
    // Only read-only tokens: your friend shouldn't have to trust you with their reviews.
    if (await tokenCanWrite(token).catch(() => false)) {
      return { ok: false, error: L({
        en: `This token can do more than read (it may send reviews). Ask ${stats.name} for a new token with no boxes ticked.`,
        da: `Dette token kan mere end at læse (det må sende reviews). Bed ${stats.name} om et nyt token uden flueben.` }) };
    }
    const { friends: cur = [] } = await store.get('friends');
    await store.set({ friends: [...cur, { id: Date.now().toString(36), token, stats, at: Date.now() }] });
    return Object.assign({ ok: true }, await friendsView());
  },
  async removeFriend(m) {
    const { friends = [] } = await store.get('friends');
    await store.set({ friends: friends.filter((f) => f.id !== m.id) });
    return Object.assign({ ok: true }, await friendsView());
  },
  async clearLog() { await store.set({ log: [] }); return { ok: true }; },
  // Opens the overview inside wanikani.com. The very first time (no token yet) it
  // opens the extension's own page instead, since WaniKani may ask you to log in first.
  async openOverview(m) {
    const id = m && m.id != null ? m.id : null;
    const { token } = await store.get('token');
    const url = token
      ? 'https://www.wanikani.com/dashboard#coach' + (id != null ? '-item=' + id : '')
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

if (chrome.runtime.onStartup) chrome.runtime.onStartup.addListener(() => { syncGateScript().catch(() => {}); scheduleBadge(); updateBadge(); });
if (chrome.permissions && chrome.permissions.onRemoved) {
  chrome.permissions.onRemoved.addListener(() => syncGateScript().catch(() => {}));
  chrome.permissions.onAdded.addListener(() => syncGateScript().catch(() => {}));
}

chrome.runtime.onInstalled.addListener((d) => {
  syncGateScript().catch(() => {});
  scheduleBadge();
  updateBadge();
  if (d.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('overview.html') });
});
