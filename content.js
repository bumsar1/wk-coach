/* Isolated world on wanikani.com: takes answers from relay.js, asks the
 * background worker what went wrong, and shows the pop-up card. */
(() => {
  'use strict';
  const TAG = 'wk-fejlcoach';
  const R = globalThis.WKCoachRender;
  const L = (o) => globalThis.WKL.L(o);
  const useLang = (res) => { if (res && res.lang) globalThis.WKL.set(res.lang); };

  // Light or dark, from the setting (or the computer's own setting with "follow system").
  let dark = false;
  const applyTheme = () => {
    for (const h of [host, rHost]) if (h) h.classList.toggle('dark', dark);
    if (pageHost) pageHost.style.background = dark ? '#18181d' : '#f3f4f8';
  };
  const loadTheme = async () => {
    try { const { settings: st } = await chrome.storage.local.get('settings'); dark = globalThis.WKL.isDark(st && st.theme); applyTheme(); } catch (e) { /* extension reloaded */ }
  };
  chrome.storage.onChanged.addListener((c) => { if (c.settings) loadTheme(); });
  if (typeof matchMedia === 'function') matchMedia('(prefers-color-scheme: dark)').addEventListener('change', loadTheme);
  loadTheme();
  let host = null, shadow = null, shownFor = '', sticky = false, lastKey = '', lastAt = 0, watchTimer = null;

  const headerChars = () => (document.querySelector('.character-header__characters')?.textContent || '').trim();

  function ensureHost() {
    if (host && document.body.contains(host)) return;
    host = document.createElement('div');
    host.id = 'wk-fejlcoach';
    host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483000;';
    shadow = host.attachShadow({ mode: 'open' });
    host.classList.toggle('dark', dark);
    document.body.appendChild(host);
  }

  function hide(force) {
    if (sticky && force !== true) return;
    sticky = false;
    if (shadow) shadow.innerHTML = '';
    shownFor = '';
    clearInterval(watchTimer);
  }

  function show(res) {
    if (!res || !res.hints || !res.hints.length) return;
    sticky = false;
    ensureHost();
    shadow.innerHTML = '';
    const style = document.createElement('style');
    style.textContent = R.css + `
      .wrap { width: 420px; max-height: 70vh; overflow: auto; background: var(--k-card); color: var(--k-ink); border-radius: 14px;
        box-shadow: 0 12px 40px var(--k-shadow), 0 0 0 1px var(--k-ring); animation: in .18s ease-out; }
      @keyframes in { from { transform: translateY(8px); opacity: 0 } }
      .head { display:flex; align-items:center; justify-content:space-between; padding: 10px 14px 0;
        font: 600 12px -apple-system, sans-serif; color:var(--k-muted); }
      .head button { all: unset; cursor: pointer; padding: 2px 6px; border-radius: 6px; color:var(--k-muted); font-size: 14px; }
      .head button:hover { background:var(--k-hover); }
      .more { all: unset; display:block; cursor:pointer; padding: 0 14px 12px; font: 600 12px -apple-system, sans-serif; color:var(--k-link); }
      .foot { padding: 0 14px 12px; font: 12px -apple-system, sans-serif; color:var(--k-muted); }
      .foot a { color:var(--k-link); cursor:pointer; }`;
    shadow.appendChild(style);
    const wrap = R.el('div', 'wrap');
    const head = R.el('div', 'head');
    head.appendChild(R.el('span', null, 'WK Coach'));
    const x = R.el('button', null, '✕');
    x.title = L({ en: 'Close', da: 'Luk' });
    x.addEventListener('click', () => hide(true));
    head.appendChild(x);
    wrap.appendChild(head);

    // Strongest first: a pattern you keep hitting, then mix-ups, then general tips.
    const order = { pair: 0, look: 0, okuri: 1, kanjionly: 1, onkun: 2, read: 2, irregular: 2, same: 3, syn: 3, tip: 4 };
    const hints = res.hints.slice().sort((a, b) =>
      ((res.repeats[b.key] || 0) >= 2) - ((res.repeats[a.key] || 0) >= 2) ||
      (order[R.kindOf(a.key)] ?? 5) - (order[R.kindOf(b.key)] ?? 5));
    const list = R.el('div');
    list.style.padding = '4px 0 8px';
    const addCard = (h) => list.appendChild(h.guide ? R.guideCard(h, { repeat: res.repeats[h.key] }) : R.card(h, { repeat: res.repeats[h.key] }));
    // A transitivity mix-up gets the full guide first, and it stays until you close it.
    const gi = hints.findIndex((h) => h.guide);
    if (gi > 0) hints.unshift(hints.splice(gi, 1)[0]);
    hints.slice(0, gi >= 0 ? 1 : 2).forEach(addCard);
    wrap.appendChild(list);
    const shown = gi >= 0 ? 1 : 2;
    if (hints.length > shown) {
      const more = R.el('button', 'more', L({ en: `+ ${hints.length - shown} more`, da: `+ ${hints.length - shown} mere` }));
      more.addEventListener('click', () => { hints.slice(shown).forEach(addCard); more.remove(); });
      wrap.appendChild(more);
    }
    if (res.subjectId != null) {
      const f = R.el('div', 'foot');
      const a = R.el('a', null, L({ en: 'See the full explanation and conjugation →', da: 'Se hele forklaringen og bøjningen →' }));
      a.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'openOverview', id: res.subjectId }));
      f.appendChild(a);
      wrap.appendChild(f);
    }
    if (!res.haveData) {
      const f = R.el('div', 'foot', L({ en: 'Add your WaniKani API token to see pairs and look-alike kanji. ', da: 'Tilføj dit WaniKani API-token for at se par og kanji der ligner hinanden. ' }));
      const a = R.el('a', null, L({ en: 'Open the overview', da: 'Åbn oversigten' }));
      a.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'openOverview' }));
      f.appendChild(a);
      wrap.appendChild(f);
    }
    if (gi >= 0) {
      const keep = R.el('div', 'foot', L({ en: 'Stays open while you continue — close with ✕.', da: 'Bliver stående mens du fortsætter — luk med ✕.' }));
      wrap.insertBefore(keep, wrap.children[1]);
    }
    shadow.appendChild(wrap);
    sticky = gi >= 0;

    // Close when WaniKani moves on to the next item (backup for the 'next' event).
    shownFor = headerChars();
    clearInterval(watchTimer);
    watchTimer = setInterval(() => { if (headerChars() && headerChars() !== shownFor) hide(); }, 400);
  }


  // ── "Husk" list on the dashboard, before starting reviews ──
  const today = () => new Date().toISOString().slice(0, 10);
  const onDashboard = () => /^\/(dashboard)?\/?$/.test(location.pathname);

  async function maybeBriefing() {
    if (!onDashboard() || PAGE_HASH.test(location.hash)) { if (shadow && shadow.querySelector('.brief')) hide(); return; }
    let res;
    try { res = await chrome.runtime.sendMessage({ type: 'briefing' }); } catch (e) { return; }
    useLang(res);
    if (!res || !res.items || !res.items.length || res.hiddenOn === today()) return;
    ensureHost();
    shadow.innerHTML = '';
    const style = document.createElement('style');
    style.textContent = R.css + `
      .brief { width: 360px; max-height: 75vh; overflow: auto; background: var(--k-card); color: var(--k-ink); border-radius: 14px;
        box-shadow: 0 12px 40px var(--k-shadow), 0 0 0 1px var(--k-ring); animation: in .2s ease-out;
        font: 14px/1.45 -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif; color: var(--k-ink); }
      @keyframes in { from { transform: translateY(8px); opacity: 0 } }
      .head { display:flex; align-items:center; justify-content:space-between; padding: 12px 14px 4px; }
      .head b { font-size: 15px; }
      .head button { all: unset; cursor: pointer; padding: 2px 6px; border-radius: 6px; color:var(--k-muted); font-size: 14px; }
      .head button:hover { background:var(--k-hover); }
      .sub { padding: 0 14px 6px; font-size: 12px; color: var(--k-muted); }
      .it { all: unset; box-sizing: border-box; display: grid; grid-template-columns: auto 1fr; gap: 10px; width: 100%;
        padding: 9px 14px; border-top: 1px solid var(--k-line); cursor: pointer; }
      .it:hover { background: var(--k-hover); }
      .jp { font: 700 24px/1.2 "Noto Sans JP", "Hiragino Kaku Gothic ProN", "Hiragino Sans", sans-serif; white-space: nowrap; color: #aa00ff; }
      .txt { min-width: 0; font-size: 13px; overflow-wrap: anywhere; }
      .txt s { color: var(--k-bad); }
      .why { color: var(--k-muted); font-size: 12px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
      .n { color: var(--k-bad); font-weight: 700; font-size: 11px; margin-left: 4px; }
      .foot { display:flex; justify-content: space-between; padding: 8px 14px 12px; border-top: 1px solid var(--k-line); font-size: 12px; }
      .foot a { color:var(--k-link); cursor:pointer; }`;
    shadow.appendChild(style);
    const box = R.el('div', 'brief');
    const head = R.el('div', 'head');
    head.appendChild(R.el('b', null, L({ en: 'Remember before you start', da: 'Husk før du starter' })));
    const x = R.el('button', null, '✕');
    x.title = L({ en: 'Close', da: 'Luk' });
    x.addEventListener('click', () => hide(true));
    head.appendChild(x);
    box.appendChild(head);
    box.appendChild(R.el('div', 'sub', L({ en: 'What you missed most recently. Click for the explanation.', da: 'Det du fejlede senest. Klik for forklaringen.' })));
    for (const it of res.items) {
      const row = R.el('button', 'it');
      row.appendChild(R.el('span', 'jp', it.c || '?'));
      const t = R.el('div', 'txt');
      const l1 = R.el('div');
      l1.appendChild(R.el('s', null, it.a || '—'));
      l1.append(' → ' + (it.q === 'reading' ? it.reading : it.meaning));
      if (it.n > 1) l1.appendChild(R.el('span', 'n', it.n + '×'));
      t.appendChild(l1);
      if (it.top) t.appendChild(R.el('div', 'why', it.top.title + (it.top.rule ? ' — ' + it.top.rule.split('. ')[0] + '.' : '')));
      row.appendChild(t);
      if (it.id != null) row.addEventListener('click', () => openPage(it.id));
      box.appendChild(row);
    }
    const foot = R.el('div', 'foot');
    const all = R.el('a', null, L({ en: 'Open the overview', da: 'Åbn oversigten' }));
    all.addEventListener('click', () => openPage());
    const later = R.el('a', null, L({ en: 'Hide for the rest of the day', da: 'Skjul resten af dagen' }));
    later.addEventListener('click', () => { chrome.runtime.sendMessage({ type: 'setSettings', settings: { briefingHiddenOn: today() } }); hide(true); });
    foot.appendChild(all); foot.appendChild(later);
    box.appendChild(foot);
    shadow.appendChild(box);
  }

  // ── The overview as a page inside wanikani.com: /dashboard#coach ──
  // The overview itself is the extension's own page, shown in a frame under
  // WaniKani's header, so it keeps working the same way as in its own tab.
  const PAGE_HASH = /^#(?:coach|fejlcoach)(?:-item=(\d+))?$/; // old #fejlcoach links still work
  let pageHost = null, pageFrame = null;

  function openPage(id) {
    const h = '#coach' + (id != null ? '-item=' + id : '');
    if (onDashboard() || PAGE_HASH.test(location.hash)) { if (location.hash !== h) location.hash = h; else syncPage(); }
    else location.href = '/dashboard' + h;
  }
  function closePage() {
    history.replaceState(history.state, '', location.pathname + location.search);
    syncPage();
  }
  function placePage() {
    if (!pageHost) return;
    const hdr = document.querySelector('.site-header, header.global-header, body > header');
    const b = hdr ? hdr.getBoundingClientRect().bottom : 0;
    pageHost.style.top = Math.max(0, Math.min(b, 160)) + 'px';
  }
  function syncPage() {
    const m = PAGE_HASH.exec(location.hash);
    if (!m) {
      if (pageHost) { pageHost.remove(); pageHost = pageFrame = null; document.documentElement.style.overflow = ''; maybeBriefing(); }
      return;
    }
    if (shadow && shadow.querySelector('.brief')) hide();
    const src = chrome.runtime.getURL('overview.html') + '?embed=1' + (m[1] ? '#item=' + m[1] : '');
    if (!pageHost || !pageHost.isConnected) {
      pageHost = document.createElement('div');
      pageHost.id = 'wk-fejlcoach-page';
      pageHost.style.cssText = 'position:fixed;left:0;right:0;bottom:0;top:0;z-index:2147482000;background:#f3f4f8;border-top:1px solid rgba(128,128,128,.2);';
      pageFrame = document.createElement('iframe');
      pageFrame.title = 'WK Coach';
      pageFrame.style.cssText = 'border:0;width:100%;height:100%;display:block;';
      pageFrame.src = src;
      pageHost.appendChild(pageFrame);
      applyTheme();
      document.body.appendChild(pageHost);
    } else if (pageFrame.src !== src) pageFrame.src = src;
    window.scrollTo(0, 0);
    document.documentElement.style.overflow = 'hidden';
    placePage();
  }
  window.addEventListener('message', (e) => {
    if (!pageFrame || e.source !== pageFrame.contentWindow) return;
    if (e.data && e.data.source === 'wk-fejlcoach-page' && e.data.type === 'close') closePage();
    // The extension is about to reload itself with a new version: reload WaniKani too.
    if (e.data && e.data.source === 'wk-fejlcoach-page' && e.data.type === 'reloadSoon') setTimeout(() => location.reload(), 900);
  });
  window.addEventListener('hashchange', syncPage);
  window.addEventListener('resize', placePage);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pageHost) closePage(); });

  // A "Coach" entry in WaniKani's own menu (Levels · Radicals · Kanji · Vocabulary).
  function addMenuLink() {
    const menu = document.querySelector('.sitemap');
    if (!menu || menu.querySelector('#wkc-menu')) return;
    const li = document.createElement('li');
    li.className = 'sitemap__section';
    li.id = 'wkc-menu';
    const a = document.createElement('a');
    a.className = 'sitemap__section-header';
    a.href = '/dashboard#coach';
    a.textContent = 'Coach';
    a.style.textDecoration = 'none';
    a.addEventListener('click', (e) => { e.preventDefault(); openPage(); });
    li.appendChild(a);
    menu.appendChild(li);
  }

  document.addEventListener('turbo:load', () => { addMenuLink(); syncPage(); });
  // WaniKani redraws its header without a page load (Turbo navigation, pages restored from
  // its cache, its own scripts), which drops our link. Put it back whenever that happens.
  let menuQueued = false;
  new MutationObserver(() => {
    if (menuQueued) return;
    menuQueued = true;
    requestAnimationFrame(() => {
      menuQueued = false;
      addMenuLink();
      // WaniKani can swap the whole page body after load, which takes the Coach frame with it.
      if (PAGE_HASH.test(location.hash) && (!pageHost || !pageHost.isConnected)) syncPage();
    });
  }).observe(document.documentElement, { childList: true, subtree: true });
  addMenuLink();
  syncPage();

  // WaniKani navigates with Turbo, so the page doesn't reload between dashboard and reviews.
  document.addEventListener('turbo:load', maybeBriefing);
  maybeBriefing();


  // ── Before you answer: a small reminder for the item on screen (never the answer) ──
  let rHost = null, rShadow = null, lastQ = '';
  const onQuiz = () => /\/subjects\/(review|lesson|extra_study)|\/recent-mistakes|\/quiz/.test(location.pathname);

  function questionLabel() {
    for (const el of document.querySelectorAll('.quiz-input__question-category, .quiz-input__question-type, [data-quiz-input-target], [class*="question-type"], [class*="question-category"]')) {
      const t = (el.closest('[class*="question"]') || el).textContent.replace(/\s+/g, ' ').trim();
      if (/(radical|kanji|vocabulary)\s*(name|meaning|reading)/i.test(t)) return t;
    }
    const input = document.querySelector('#user-response');
    return input ? (input.getAttribute('lang') === 'ja' ? 'reading' : 'meaning') : '';
  }

  function hideReminder() { if (rShadow) rShadow.innerHTML = ''; }

  function showReminder(items) {
    if (!rHost || !document.body.contains(rHost)) {
      rHost = document.createElement('div');
      rHost.id = 'wk-fejlcoach-reminder';
      rHost.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);z-index:2147482999;';
      window.addEventListener('resize', placeReminder);
      rShadow = rHost.attachShadow({ mode: 'open' });
      rHost.classList.toggle('dark', dark);
      document.body.appendChild(rHost);
    }
    rShadow.innerHTML = '';
    const style = document.createElement('style');
    style.textContent = R.css + `
      .r { width: min(560px, calc(100vw - 32px)); box-sizing: border-box; background: var(--k-note-bg); border: 1px solid var(--k-note-line); border-radius: 12px; padding: 10px 12px 10px 14px;
        box-shadow: 0 8px 28px rgba(15,20,35,.18); font: 14.5px/1.5 -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif;
        color: var(--k-note-ink); animation: in .18s ease-out; }
      @keyframes in { from { transform: translateY(6px); opacity: 0 } }
      .h { display: flex; justify-content: space-between; align-items: center; font-weight: 700; font-size: 12px;
        text-transform: uppercase; letter-spacing: .04em; color: var(--k-note-head); margin-bottom: 4px; }
      .h button { all: unset; cursor: pointer; font-size: 13px; padding: 0 4px; color: var(--k-note-head); }
      ul { margin: 0; padding-left: 16px; } li { margin: 3px 0; }`;
    rShadow.appendChild(style);
    const box = R.el('div', 'r');
    const h = R.el('div', 'h', L({ en: 'Think about this before you answer', da: 'Tænk over før du svarer' }));
    const x = R.el('button', null, '✕');
    x.addEventListener('click', hideReminder);
    h.appendChild(x);
    box.appendChild(h);
    const ul = R.el('ul');
    items.forEach((it) => ul.appendChild(R.el('li', null, it.text)));
    box.appendChild(ul);
    rShadow.appendChild(box);
    placeReminder();
  }

  // Middle of the screen, just under WaniKani's answer box and the buttons below it.
  function placeReminder() {
    if (!rHost) return;
    const input = document.querySelector('#user-response');
    const box = input && (input.closest('.quiz-input__input-container') || input.parentElement);
    const rect = box && box.getBoundingClientRect();
    const height = rHost.getBoundingClientRect().height || 120;
    let top = rect && rect.height ? rect.bottom + 110 : window.innerHeight / 2;
    if (top + height > window.innerHeight - 12) top = Math.max(12, window.innerHeight - height - 12);
    rHost.style.top = Math.round(top) + 'px';
    rHost.style.bottom = '';
  }

  async function checkQuestion() {
    if (!onQuiz()) { lastQ = ''; return hideReminder(); }
    const chars = headerChars();
    const label = questionLabel();
    const key = chars + '|' + label;
    if (!chars || key === lastQ) return;
    lastQ = key;
    hideReminder();
    const questionType = /reading/i.test(label) ? 'reading' : 'meaning';
    const subjectType = /kanji/i.test(label) ? 'kanji' : /vocabulary/i.test(label) ? 'vocabulary' : /radical/i.test(label) ? 'radical' : null;
    let res;
    try { res = await chrome.runtime.sendMessage({ type: 'preview', characters: chars, questionType, subjectType }); } catch (e) { return; }
    if (lastQ !== key) return; // moved on meanwhile
    useLang(res);
    if (res && res.items && res.items.length) showReminder(res.items);
  }
  setInterval(checkQuestion, 350);

  window.addEventListener('message', async (e) => {
    if (e.source !== window || !e.data || e.data.source !== TAG) return;
    const msg = e.data;
    if (msg.kind === 'next') { lastKey = ''; return hide(); }
    if (msg.kind === 'answer') {
      hideReminder();
      // Counts toward a review break. Only real reviews, not lessons.
      if (/\/subjects\/review/.test(location.pathname)) {
        chrome.runtime.sendMessage({ type: 'reviewed', id: msg.subject && msg.subject.id, c: msg.subject && msg.subject.characters }).catch(() => {});
      }
    }
    if (msg.kind !== 'answer' || msg.action !== 'fail') return;
    // The same failure can arrive from the event and the DOM fallback.
    const key = (msg.subject.characters || '') + '|' + msg.questionType;
    if (key === lastKey && Date.now() - lastAt < 2000) return;
    lastKey = key; lastAt = Date.now();
    try {
      const res = await chrome.runtime.sendMessage({ type: 'answer', answer: msg });
      useLang(res);
      if (res && res.showLive !== false) show(res);
    } catch (err) {
      // Happens after the extension is reloaded while the tab stays open.
      console.warn('[WK Coach]', err && err.message);
    }
  });
})();
