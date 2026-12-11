/* The toolbar popup: friends at a glance, and the everyday settings. */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const send = (msg) => chrome.runtime.sendMessage(msg);
  const TEXT = globalThis.WKC_TEXT;
  const T = (key, vars) => {
    let s = WKL.L(TEXT[key] || { en: key });
    for (const [k, v] of Object.entries(vars || {})) s = s.split('{' + k + '}').join(String(v));
    return s;
  };
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const overviewUrl = (hash) => chrome.runtime.getURL('overview.html') + (hash || '');
  const openTab = (url) => { chrome.tabs.create({ url }); window.close(); };

  let cfg = {}, friends = null;

  function applyStatic() {
    document.documentElement.lang = WKL.lang;
    document.querySelectorAll('[data-t]').forEach((el) => { el.innerHTML = T(el.dataset.t); });
    // The short labels carry the full explanation as a tooltip.
    document.querySelectorAll('[data-tip]').forEach((el) => { el.title = T(el.dataset.tip).replace(/<[^>]+>/g, ''); });
    $('addHelp').innerHTML = T('popAddHelp');
    $('addHelp').querySelector('a')?.addEventListener('click', (e) => { e.preventDefault(); openTab(overviewUrl('#friends')); });
  }
  const applyTheme = () => document.documentElement.classList.toggle('dark', WKL.isDark(cfg.theme));

  function renderFriends() {
    const box = $('friends');
    if (!friends) { box.innerHTML = `<p class="muted">${T('friendsLoading')}</p>`; return; }
    const people = [];
    if (friends.me && friends.me.stats) people.push({ me: true, stats: friends.me.stats });
    friends.friends.forEach((f, i) => people.push(Object.assign({ ci: 'o' + (i % 4) }, f)));
    if (!friends.friends.length) {
      box.innerHTML = `<p class="muted small">${T('popNoFriends')}</p>`;
      $('addBox').hidden = false;
      return;
    }
    const at = (s) => (s.level - 1 + (s.neededLevel ? Math.min(1, s.passedLevel / s.neededLevel) : 0));
    people.sort((a, b) => (b.stats ? at(b.stats) : -1) - (a.stats ? at(a.stats) : -1));
    box.innerHTML = people.map((p) => {
      const s = p.stats;
      if (!s) return `<div class="fr ${p.ci}"><span class="av">?</span><span class="nm wrong small">${esc(p.error || '?')}</span></div>`;
      const pct = Math.max(2, at(s) / 60 * 100).toFixed(1);
      return `<div class="fr ${p.me ? 'me' : p.ci}" title="${esc(T('fAccuracy'))}: ${s.accuracy == null ? '–' : Math.round(s.accuracy * 100) + '%'}">` +
        `<span class="av">${esc((s.name || '?')[0].toUpperCase())}</span>` +
        `<span class="nm">${esc(p.me ? T('you') : s.name)}<span class="lv">lv ${s.level}</span></span>` +
        `<span class="pile"><b>${Number(s.reviewsNow || 0).toLocaleString()}</b>${T('popReviews')}</span>` +
        `<span class="bar"><i style="width:${pct}%"></i></span></div>`;
    }).join('');
  }

  async function loadFriends() {
    friends = await send({ type: 'friends' });
    renderFriends();
    friends = await send({ type: 'friends', refresh: true });
    renderFriends();
  }

  function renderSettings() {
    $('theme').value = cfg.theme || 'light';
    $('lang').value = WKL.lang;
    $('showLive').checked = cfg.showLive !== false;
    $('preview').checked = cfg.preview !== false;
    $('briefing').checked = cfg.briefing !== false;
    $('wkDark').checked = cfg.wkDark !== false;
    $('breakEnabled').checked = !!cfg.breakEnabled;
    $('workMode').checked = !!cfg.workMode;
    $('workLabel').textContent = T('popWork', { a: cfg.workFrom || '08:00', b: cfg.workTo || '16:00' });
  }
  const save = (s) => { Object.assign(cfg, s); return send({ type: 'setSettings', settings: s }); };

  async function loadCounts() {
    const c = await send({ type: 'myCounts' }).catch(() => null);
    if (!c || !c.ok) return;
    $('lessonsN').textContent = Number(c.lessons).toLocaleString();
    $('reviewsN').textContent = Number(c.reviews).toLocaleString();
    $('lessonsTile').classList.toggle('zero', !c.lessons);
    $('reviewsTile').classList.toggle('zero', !c.reviews);
    const bits = [];
    if (!c.reviews && c.nextAt) {
      const m = Math.max(1, Math.round((c.nextAt - Date.now()) / 6e4));
      bits.push(T('popNextIn', { t: m < 60 ? m + ' min' : Math.round(m / 60) + (WKL.lang === 'da' ? ' t' : ' h') }));
    }
    if (c.next24) bits.push(T('popNext24', { n: c.next24 }));
    $('countsNext').textContent = bits.join(' · ');
  }
  // Open WaniKani in the current tab if it is already WaniKani, otherwise in a new one.
  for (const id of ['lessonsTile', 'reviewsTile']) {
    $(id).addEventListener('click', async (e) => {
      e.preventDefault();
      const url = e.currentTarget.href;
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
      if (tab && /^https:\/\/www\.wanikani\.com\//.test(tab.url || '')) { chrome.tabs.update(tab.id, { url }); window.close(); }
      else openTab(url);
    });
  }

  async function loadUpdate(force) {
    const u = await send({ type: 'checkUpdate', force: !!force }).catch(() => null);
    if (force) {
      const b = $('checkUpd');
      b.textContent = u && u.available ? T('popCheckUpd') : T('popUpToDate', { v: (u && u.current) || '' });
    }
    if (!u || !u.available) return;
    $('updVer').textContent = `${u.current} → ${u.latest}`;
    if (!$('upd').hidden) return; // the button is already set up
    $('upd').hidden = false;
    const h = await send({ type: 'updaterState' });
    // Without the helper the button opens the overview, which explains the one-time setup.
    $('updBtn').addEventListener('click', async () => {
      if (!h.installed) { openTab(overviewUrl()); return; }
      const b = $('updBtn');
      b.disabled = true; b.textContent = T('updating');
      const r = await send({ type: 'selfUpdate' });
      if (!r.ok) { b.disabled = false; b.textContent = T('updateNow'); $('updVer').textContent = r.error; $('updVer').className = 'wrong'; return; }
      setTimeout(() => window.close(), 400);
    });
  }

  async function load() {
    const data = await send({ type: 'overview' });
    cfg = data.settings || {};
    WKL.set(data.lang || cfg.lang);
    applyTheme();
    applyStatic();
    renderSettings();
    const has = data.status && data.status.hasToken;
    $('noToken').hidden = !!has;
    $('friendsBox').hidden = !has;
    $('counts').hidden = !has;
    if (has) { loadCounts(); loadFriends(); }
    loadUpdate();
  }

  $('checkUpd').addEventListener('click', () => { $('checkUpd').textContent = T('syncing'); loadUpdate(true); });
  $('open').addEventListener('click', () => openTab(overviewUrl()));
  $('connect').addEventListener('click', () => openTab(overviewUrl()));
  $('addToggle').addEventListener('click', () => { $('addBox').hidden = !$('addBox').hidden; if (!$('addBox').hidden) $('addToken').focus(); });
  $('addForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    $('addHelp').className = 'small muted';
    $('addHelp').textContent = T('friendChecking');
    const res = await send({ type: 'addFriend', token: $('addToken').value });
    btn.disabled = false;
    if (!res.ok) { $('addHelp').className = 'small wrong'; $('addHelp').textContent = res.error; return; }
    $('addToken').value = '';
    $('addBox').hidden = true;
    applyStatic();
    friends = res;
    renderFriends();
    loadFriends();
  });

  $('theme').addEventListener('change', async (e) => { await save({ theme: e.target.value }); applyTheme(); });
  $('lang').addEventListener('change', async (e) => { await save({ lang: e.target.value }); WKL.set(e.target.value); applyStatic(); renderSettings(); renderFriends(); loadCounts(); });
  for (const id of ['showLive', 'preview', 'briefing', 'wkDark', 'workMode']) $(id).addEventListener('change', (e) => save({ [id]: e.target.checked }));
  $('breakEnabled').addEventListener('change', async (e) => {
    const on = e.target.checked;
    if (on && chrome.permissions) {
      // Brave's "allow on all sites?" prompt closes a popup, so ask from the overview instead.
      const has = await chrome.permissions.contains({ origins: ['<all_urls>'] }).catch(() => false);
      if (!has) { e.target.checked = false; openTab(overviewUrl('#breaks')); return; }
    }
    save({ breakEnabled: on });
  });

  load();
})();
