// Stand-in for the chrome.* APIs so background.js, content.js and overview.js
// can run together in one ordinary page. Storage persists in localStorage
// (except subjects/stats, which come from test/fixture).
(() => {
  const base = document.currentScript.src.replace(/test\/mock-chrome\.js.*$/, '');
  const load = (f) => { const x = new XMLHttpRequest(); x.open('GET', base + 'test/fixture/' + f + '?' + Date.now(), false); x.send(); return JSON.parse(x.responseText); };
  const saved = JSON.parse(localStorage.wkcMock || '{}');
  const now = Date.now();
  const data = Object.assign({ token: 'test-token', user: { name: 'test', level: 12 } }, saved, { subjectsAt: now, statsAt: now, lastError: null },
    { subjects: load('subjects.json'), stats: load('stats.json'), subjectsV: 3 });
  // Pretend some words have WaniKani audio.
  for (const s of data.subjects) if (s.t === 'vocabulary' && !s.au) s.au = ['https://example.test/' + s.id + '.mp3'];
  window.__played = [];
  const persist = () => { const { subjects, stats, ...rest } = data; localStorage.wkcMock = JSON.stringify(rest); };
  const pick = (keys) => {
    if (keys == null) return Object.assign({}, data);
    const out = {};
    for (const k of [].concat(keys)) if (k in data) out[k] = data[k];
    return out;
  };
  let listener = null;
  const changeListeners = [];
  // Fake WaniKani /summary: 23 reviews waiting.
  const realFetch = window.fetch.bind(window);
  // Fake WaniKani API for the review break: some reviews waiting, review submits succeed.
  const json = (body, status) => Promise.resolve(new Response(JSON.stringify(body), { status: status || 200 }));
  window.__submitted = [];
  // Friends: tokens starting with "f" are friends; "f…" read-only, "e…" may write.
  const people = { f: { name: 'Hana', level: 23, seed: 3 }, a: { name: 'Kenta', level: 8, seed: 5 }, e: { name: 'Writer', level: 5, seed: 7 } };
  const rnd = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const iso = (t) => new Date(t).toISOString();
  function personApi(url, who, mine) {
    const r = rnd(who.seed);
    if (url.includes('/user')) return json({ object: 'user', data: { username: who.name, level: who.level, started_at: iso(now - 400 * 864e5), current_vacation_started_at: null, subscription: { max_level_granted: 60 } } });
    if (url.includes('/summary')) return json({ object: 'report', data: { lessons: [{ available_at: iso(now - 1), subject_ids: Array(mine ? 15 : 4).fill(1) }],
      reviews: [{ available_at: iso(now - 1), subject_ids: Array(mine ? 23 : 61).fill(1) }, { available_at: iso(now + 3 * 36e5), subject_ids: Array(mine ? 40 : 12).fill(1) }] } });
    if (url.includes('/level_progressions')) return json({ object: 'collection', pages: { next_url: null }, data: Array.from({ length: who.level }, (_, i) => {
      const start = now - (who.level - i) * 9 * 864e5;
      return { data: { level: i + 1, unlocked_at: iso(start), passed_at: i + 1 < who.level ? iso(start + (7 + r() * 5) * 864e5) : null, abandoned_at: null } };
    }) });
    if (url.includes('/review_statistics')) return json({ object: 'collection', pages: { next_url: null }, data: data.subjects.filter((x) => x.lv <= who.level).slice(0, 400).map((x) => {
      const mc = Math.round(r() * 20), mi = Math.round(r() * r() * 8), rc = Math.round(r() * 20), ri = Math.round(r() * r() * 8);
      return { data: { subject_id: x.id, meaning_correct: mc, meaning_incorrect: mi, reading_correct: rc, reading_incorrect: ri, percentage_correct: Math.round(100 * (mc + rc) / Math.max(1, mc + rc + mi + ri)) } };
    }) });
    if (url.includes('/assignments')) return json({ object: 'collection', pages: { next_url: null }, data: data.subjects.filter((x) => x.lv <= who.level).map((x, i) => {
      const st = x.lv < who.level - 6 ? 9 : x.lv < who.level - 3 ? 7 + Math.floor(r() * 2) : x.lv < who.level ? 5 + Math.floor(r() * 2) : 1 + Math.floor(r() * 6);
      return { id: i, data: { subject_id: x.id, subject_type: x.t, srs_stage: st, passed_at: st >= 5 ? iso(now - r() * 30 * 864e5) : null, burned_at: st === 9 ? iso(now - r() * 90 * 864e5) : null } };
    }) });
    return null;
  }
  window.fetch = (url, opts) => {
    url = String(url);
    if (!url.includes('api.wanikani.com')) return realFetch(url, opts);
    const auth = ((opts && opts.headers && opts.headers.Authorization) || '').replace('Bearer ', '');
    const who = people[auth[0]];
    if (who) {
      if (url.includes('/reviews') && opts.method === 'POST') return json({ error: 'forbidden' }, auth[0] === 'e' ? 422 : 403);
      const res = personApi(url, who, false);
      if (res) return res;
    }
    if (auth === 'test-token' && /\/(user|level_progressions|review_statistics)|assignments\?hidden/.test(url)) return personApi(url, { name: 'test', level: 12, seed: 11 }, true);
    if (url.includes('/summary')) return json({ object: 'report', data: { reviews: [{ available_at: new Date(0).toISOString(), subject_ids: Array.from({ length: 23 }, (_, i) => i + 1) }] } });
    if (url.includes('/assignments')) {
      const ids = [3463, 3464, 452, 2740, 2467, 643, 1188, 2471, 3029, 655].filter((id) => data.subjects.some((s) => s.id === id));
      return json({ object: 'collection', data: ids.map((id, i) => ({ id: 9000 + i, data: { subject_id: id } })), pages: { next_url: null } });
    }
    if (url.includes('/study_materials')) return json({ object: 'collection', data: [], pages: { next_url: null } });
    if (url.includes('/reviews') && opts && opts.method === 'POST') {
      const body = JSON.parse(opts.body || '{}');
      if (!body.review) return json({ error: 'invalid' }, 422);
      window.__submitted.push(body.review);
      return json({ object: 'review', data: {} }, 201);
    }
    return realFetch(url, opts);
  };
  window.importScripts = () => {};
  window.chrome = {
    storage: { local: {
      get: async (keys) => pick(keys),
      set: async (obj) => {
        const changes = {};
        for (const k of Object.keys(obj)) changes[k] = { oldValue: data[k], newValue: obj[k] };
        Object.assign(data, obj); persist();
        changeListeners.forEach((fn) => fn(changes, 'local'));
      },
      remove: async (keys) => { for (const k of [].concat(keys)) delete data[k]; persist(); },
    }, onChanged: { addListener: (fn) => changeListeners.push(fn) } },
    offscreen: { createDocument: async () => {} },
    permissions: { contains: async () => true, request: async () => true, onAdded: { addListener() {} }, onRemoved: { addListener() {} } },
    scripting: { getRegisteredContentScripts: async () => [], registerContentScripts: async () => {}, unregisterContentScripts: async () => {}, executeScript: async () => {} },
    runtime: {
      getManifest: () => ({ version: '1.0.0' }), // old on purpose, so the update notice shows
      reload: () => console.log('[mock] extension reload'),
      onStartup: { addListener: () => {} },
      onMessage: { addListener: (fn) => { listener = fn; } },
      onInstalled: { addListener: () => {} },
      sendMessage: (msg) => msg && msg.target === 'wkc-offscreen'
        ? (window.__played.push(msg.url), Promise.resolve())
        : new Promise((res) => listener(msg, {}, res)),
      getContexts: async () => [],
      // The Mac helper: off unless localStorage.wkcHelper is set.
      sendNativeMessage: async (host, msg) => {
        if (!localStorage.wkcHelper) throw new Error('Specified native messaging host not found.');
        (window.__native = window.__native || []).push(msg.cmd);
        return { ok: true, helper: 1, how: 'zip' };
      },
      id: 'testextensionid',
      getURL: (p) => base + (p === 'overview.html' ? 'test/overview-harness.html' : p), // the test version of the overview
    },
    action: { onClicked: { addListener: () => {} }, setBadgeText: ({ text }) => { window.__badge = text; }, setBadgeBackgroundColor() {}, setBadgeTextColor() {} },
    alarms: { create() {}, onAlarm: { addListener() {} } },
    tabs: { create: async ({ url }) => window.open(url), query: async () => [] },
  };
})();
