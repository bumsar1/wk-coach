// Stand-in for the chrome.* APIs so background.js, content.js and overview.js
// can run together in one ordinary page. Storage persists in localStorage
// (except subjects/stats, which come from test/fixture).
(() => {
  const base = document.currentScript.src.replace(/test\/mock-chrome\.js.*$/, '');
  const load = (f) => { const x = new XMLHttpRequest(); x.open('GET', base + 'test/fixture/' + f + '?' + Date.now(), false); x.send(); return JSON.parse(x.responseText); };
  const saved = JSON.parse(localStorage.wkcMock || '{}');
  const now = Date.now();
  const data = Object.assign({ token: 'test-token', user: { name: 'test', level: 12 } }, saved, { subjectsAt: now, statsAt: now, lastError: null },
    { subjects: load('subjects.json'), stats: load('stats.json') });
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
  window.fetch = (url, opts) => String(url).includes('api.wanikani.com/v2/summary')
    ? Promise.resolve(new Response(JSON.stringify({ object: 'report', data: { reviews: [{ available_at: new Date(0).toISOString(), subject_ids: Array.from({ length: 23 }, (_, i) => i + 1) }] } })))
    : realFetch(url, opts);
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
    permissions: { contains: async () => true, request: async () => true, onAdded: { addListener() {} }, onRemoved: { addListener() {} } },
    scripting: { getRegisteredContentScripts: async () => [], registerContentScripts: async () => {}, unregisterContentScripts: async () => {}, executeScript: async () => {} },
    runtime: {
      getManifest: () => ({ version: '1.0.0' }), // old on purpose, so the update notice shows
      reload: () => console.log('[mock] extension reload'),
      onStartup: { addListener: () => {} },
      onMessage: { addListener: (fn) => { listener = fn; } },
      onInstalled: { addListener: () => {} },
      sendMessage: (msg) => new Promise((res) => listener(msg, {}, res)),
      getURL: (p) => base + (p === 'overview.html' ? 'test/overview-harness.html' : p), // the test version of the overview
    },
    action: { onClicked: { addListener: () => {} } },
    tabs: { create: async ({ url }) => window.open(url), query: async () => [] },
  };
})();
