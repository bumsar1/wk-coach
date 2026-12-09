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
  window.fetch = (url, opts) => {
    url = String(url);
    if (!url.includes('api.wanikani.com')) return realFetch(url, opts);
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
      getURL: (p) => base + (p === 'overview.html' ? 'test/overview-harness.html' : p), // the test version of the overview
    },
    action: { onClicked: { addListener: () => {} } },
    tabs: { create: async ({ url }) => window.open(url), query: async () => [] },
  };
})();
