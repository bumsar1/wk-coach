(() => {
  'use strict';
  const R = globalThis.WKCoachRender;
  const WKL = globalThis.WKL;
  const TEXT = globalThis.WKC_TEXT;
  const $ = (id) => document.getElementById(id);
  const send = (msg) => chrome.runtime.sendMessage(msg);
  // T('key', { n: 3 }) → text in the current language, with {n} filled in.
  const T = (key, vars) => {
    let s = WKL.L(TEXT[key] || { en: key });
    for (const [k, v] of Object.entries(vars || {})) s = s.split('{' + k + '}').join(String(v));
    return s;
  };
  // ?embed=1 → shown in a frame on wanikani.com.
  const EMBED = new URLSearchParams(location.search).has('embed') && window.parent !== window;
  const closeEmbed = () => window.parent.postMessage({ source: 'wk-fejlcoach-page', type: 'close' }, '*');
  if (EMBED) document.body.classList.add('embed');
  // Inside wanikani.com it closes the frame; in its own tab it goes to WaniKani's front page.
  $('back').hidden = false;
  $('back').addEventListener('click', () => (EMBED ? closeEmbed() : location.assign('https://www.wanikani.com/dashboard')));
  const kindLabel = (k) => WKL.L(TEXT.kinds[k] || { en: k });
  let data = null, filter = 'all', recentLimit = 12, historyAll = false, openId = null;

  const style = document.createElement('style');
  style.textContent = R.css;
  document.head.appendChild(style);

  // Dark or light, straight away so the page doesn't flash white.
  let themeSetting = 'light';
  const applyTheme = () => document.documentElement.classList.toggle('dark', WKL.isDark(themeSetting));
  chrome.storage.local.get('settings').then(({ settings: st }) => { themeSetting = (st && st.theme) || 'light'; applyTheme(); });
  if (typeof matchMedia === 'function') matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

  const ago = (ts) => {
    if (!ts) return T('never');
    const m = Math.round((Date.now() - ts) / 60000);
    if (m < 1) return T('justNow');
    if (m < 60) return T('minAgo', { n: m });
    const h = Math.round(m / 60);
    if (h < 48) return T('hAgo', { n: h });
    return T('dAgo', { n: Math.round(h / 24) });
  };
  // WaniKani's colours: kanji pink, vocabulary purple, radicals blue.
  const typeClass = (t, c) => 't-' + (t || (c && c.length === 1 && /[\u4e00-\u9fff々]/.test(c) ? 'kanji' : 'vocabulary'));
  const qLabel = (q) => T(q === 'reading' ? 'reading' : 'meaning');

  function applyStatic() {
    document.documentElement.lang = WKL.lang;
    document.querySelectorAll('[data-t]').forEach((el) => { el.innerHTML = T(el.dataset.t); });
    $('cheats').innerHTML = WKL.L(TEXT.cheats);
    document.querySelector('.close').title = T('close');
    $('lang').value = WKL.lang;
  }

  function renderStatus() {
    const s = data.status;
    const bits = [];
    if (s.user) bits.push(`${s.user.name} · level ${s.user.level}`);
    bits.push(s.hasToken ? T('fetched', { t: ago(s.statsAt) }) : T('notConnected'));
    bits.push(T('logged', { n: s.logSize }));
    $('status').textContent = bits.join(' · ');
    if (s.lastError) { $('status').append(' · '); $('status').appendChild(R.el('span', 'wrong', s.lastError)); }
    $('setup').hidden = s.hasToken;
    $('sync').hidden = !s.hasToken;
  }

  // ── recent mistakes ──
  function renderRecent() {
    const box = $('recent');
    box.innerHTML = '';
    if (!data.recent.length) {
      box.appendChild(R.el('div', 'empty', T('recentEmpty')));
      box.style.display = 'block';
      $('moreRecent').hidden = true;
      $('recentCount').textContent = '';
      return;
    }
    box.style.display = '';
    $('recentCount').textContent = String(data.recent.length);
    for (const it of data.recent.slice(0, recentLimit)) {
      const t = R.el('button', 'tile ' + typeClass(it.t, it.c));
      const top = R.el('div', 'char');
      top.appendChild(R.el('span', 'jp', it.c || '?'));
      if (it.n > 1) top.appendChild(R.el('span', 'n', `${it.n}×`));
      t.appendChild(top);
      const info = R.el('div', 'info');
      const ans = R.el('div', 'ans');
      ans.appendChild(R.el('s', null, it.a || '—'));
      ans.append(' → ' + (it.q === 'reading' ? it.reading : it.meaning));
      info.appendChild(ans);
      if (it.top) info.appendChild(R.el('div', 'why', it.top.label + ': ' + it.top.title));
      info.appendChild(R.el('div', 'when', `${qLabel(it.q)} · ${ago(it.ts)}`));
      t.appendChild(info);
      if (it.id != null) t.addEventListener('click', () => openItem(it.id));
      box.appendChild(t);
    }
    $('moreRecent').hidden = data.recent.length <= recentLimit;
  }

  // ── pattern cards ──
  function patternCard(p) {
    const meta = [];
    if (p.live) meta.push(T('missedHere', { n: p.live }));
    if (p.wrong) meta.push(T('wrongOnWK', { n: p.wrong }));
    const card = R.card(p, { meta: meta.join(' · ') });
    card.querySelectorAll('.wkc-row').forEach((rowEl, i) => {
      const r = p.rows[i];
      if (r && r.id != null) { rowEl.style.cursor = 'pointer'; rowEl.addEventListener('click', () => openItem(r.id)); }
    });
    const items = p.items.filter((it) => it.c && !p.rows.some((r) => r.c === it.c)).slice(0, 8);
    if (items.length) {
      const wrap = R.el('div', 'items');
      for (const it of items) {
        const a = R.el('button', 'item ' + typeClass(it.t, it.c), it.c);
        if (it.wrong) a.appendChild(R.el('b', null, '×' + it.wrong));
        a.addEventListener('click', () => openItem(it.id));
        wrap.appendChild(a);
      }
      card.insertBefore(wrap, card.querySelector('.wkc-rule'));
    }
    return card;
  }

  function renderRepeat() {
    const box = $('repeat');
    box.innerHTML = '';
    const list = data.patterns.filter((p) => p.live >= data.settings.minRepeat);
    $('repeatNote').textContent = T('repeatNote', { n: data.settings.minRepeat });
    $('repeatCount').textContent = list.length ? String(list.length) : '';
    if (!list.length) {
      box.appendChild(R.el('div', 'empty', T('repeatEmpty')));
      box.style.display = 'block';
      return;
    }
    box.style.display = '';
    list.slice(0, 12).forEach((p) => box.appendChild(patternCard(p)));
  }

  function renderHistory() {
    const all = data.patterns.filter((p) => p.live < data.settings.minRepeat);
    $('historyCount').textContent = all.length ? String(all.length) : '';
    const counts = {};
    for (const p of all) counts[p.kind] = (counts[p.kind] || 0) + 1;
    const chips = $('filters');
    chips.innerHTML = '';
    const chip = (kind, label, n) => {
      const b = R.el('button', 'chip' + (filter === kind ? ' on' : ''), label);
      b.appendChild(R.el('span', 'n', String(n)));
      b.addEventListener('click', () => { filter = kind; renderHistory(); });
      chips.appendChild(b);
    };
    chip('all', T('all'), all.length);
    for (const k of Object.keys(TEXT.kinds)) if (counts[k]) chip(k, kindLabel(k), counts[k]);
    const list = all.filter((p) => filter === 'all' || p.kind === filter);
    const box = $('history');
    box.innerHTML = '';
    if (!list.length) {
      box.appendChild(R.el('div', 'empty', data.status.hasToken ? T('historyEmpty') : T('historyNoToken')));
      box.style.display = 'block';
    } else {
      box.style.display = '';
      list.slice(0, historyAll ? 200 : 9).forEach((p) => box.appendChild(patternCard(p)));
    }
    $('moreHistory').hidden = historyAll || list.length <= 9;
  }

  // ── detail drawer ──
  async function openItem(id) {
    openId = id;
    if (location.hash !== '#item=' + id) history.replaceState(null, '', '#item=' + id);
    const body = $('drawerBody');
    body.innerHTML = '';
    body.appendChild(R.el('p', 'muted', T('loading')));
    $('drawer').hidden = false;
    const d = await send({ type: 'item', id });
    body.innerHTML = '';
    if (!d || !d.ok) { body.appendChild(R.el('p', 'muted', (d && d.error) || T('loadFailed'))); return; }
    const s = d.subject;

    const hero = R.el('div', 'hero ' + typeClass(s.t, s.c));
    hero.appendChild(R.el('div', 'type', (s.t === 'kanji' ? T('kanji') : T('word')) + (s.lv ? ' · level ' + s.lv : '')));
    hero.appendChild(R.el('div', 'jp', s.c));
    hero.appendChild(R.el('div', 'mn', s.pm));
    if (s.t === 'kanji') {
      const on = s.r.filter((r) => r.k === 'onyomi').map((r) => r.r), kun = s.r.filter((r) => r.k === 'kunyomi').map((r) => r.r);
      hero.appendChild(R.el('div', 'rd', [on.length ? 'on: ' + on.join('、') : '', kun.length ? 'kun: ' + kun.join('、') : ''].filter(Boolean).join('   ')));
    } else if ((s.r || []).length) hero.appendChild(R.el('div', 'rd', s.r.map((r) => r.r).join('、')));
    body.appendChild(hero);

    const facts = R.el('div', 'facts');
    const alt = (s.m || []).filter((m) => m !== s.pm);
    if (alt.length) facts.appendChild(R.el('div', 'alt', T('alsoAccepted') + alt.join(', ')));
    const pos = R.el('div', 'pos');
    (s.pos || []).forEach((p) => pos.appendChild(R.el('span', 'pill', p)));
    if (d.stat) pos.appendChild(R.el('span', 'pill bad', T('wrongOnWK', { n: (d.stat.mi || 0) + (d.stat.ri || 0) })));
    const link = R.el('a', null, T('openWK'));
    link.href = `https://www.wanikani.com/${s.t === 'kanji' ? 'kanji' : 'vocabulary'}/${encodeURIComponent(s.c)}`;
    link.target = EMBED ? '_top' : '_blank';
    pos.appendChild(link);
    facts.appendChild(pos);
    body.appendChild(facts);

    if (d.entries.length) {
      body.appendChild(R.el('h3', null, T('yourAnswers')));
      const y = R.el('div', 'yours');
      const t = R.el('table');
      for (const e of d.entries.slice(0, 8)) {
        const tr = R.el('tr');
        tr.appendChild(R.el('td', 'muted', ago(e.ts)));
        tr.appendChild(R.el('td', null, qLabel(e.q)));
        tr.appendChild(R.el('td', 'bad', e.a || '—'));
        t.appendChild(tr);
      }
      y.appendChild(t);
      body.appendChild(y);
    }
    if (d.hints.length) {
      body.appendChild(R.el('h3', null, T('why')));
      d.hints.forEach((h) => body.appendChild(h.guide ? R.guideCard(h) : R.card(h)));
    }
    if (d.conj && d.conj.length) {
      body.appendChild(R.el('h3', null, T('howConj')));
      body.appendChild(R.conjCard(d.conj));
    }
    if (!d.hints.length && !(d.conj && d.conj.length)) body.appendChild(R.el('p', 'muted', T('noRule')));
    body.parentElement.scrollTop = 0;
  }

  function closeDrawer() {
    $('drawer').hidden = true;
    openId = null;
    history.replaceState(null, '', location.pathname + location.search);
  }
  document.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', closeDrawer));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('drawer').hidden) closeDrawer();
    else if (EMBED) closeEmbed();
  });

  function renderSettings() {
    $('showLive').checked = data.settings.showLive;
    $('briefing').checked = data.settings.briefing !== false;
    $('preview').checked = data.settings.preview !== false;
    $('wkDark').checked = data.settings.wkDark !== false;
    $('theme').value = data.settings.theme || 'light';
    themeSetting = data.settings.theme || 'light';
    applyTheme();
    $('minRepeat').value = String(data.settings.minRepeat);
  }

  // ── review breaks ──
  const dur = (ms) => { const m = Math.max(1, Math.round(ms / 60000)); return m < 60 ? T('inMin', { n: m }) : (Math.round(m / 6) / 10) + ' h'; };
  async function renderBreak() {
    const s = data.settings;
    $('breakEnabled').checked = !!s.breakEnabled;
    $('workMode').checked = !!s.workMode;
    $('workFrom').value = s.workFrom || '08:00';
    $('workTo').value = s.workTo || '16:00';
    $('workWeekdays').checked = s.workWeekdays !== false;
    $('breakEvery').value = String(s.breakEvery);
    $('breakCount').value = s.breakCount;
    $('breakMode').value = s.breakMode;
    $('breakInline').checked = s.breakInline !== false;
    if (document.activeElement !== $('breakSites')) $('breakSites').value = s.breakSites || '';
    $('breakSitesLabel').textContent = T(s.breakMode === 'only' ? 'breakSitesOnly' : 'breakSitesAll');
    $('breakSites').placeholder = s.breakMode === 'only' ? 'youtube.com\nreddit.com\ntwitch.tv' : 'mail.google.com\nteams.microsoft.com';
    $('breakOpts').classList.toggle('off', !s.breakEnabled);
    $('breakState').textContent = s.breakEnabled ? T('breakOn') : '';
    $('breakState').classList.toggle('on', !!s.breakEnabled);
    const st = await send({ type: 'gateState' });
    const g = (st && st.gate) || {};
    $('breakPerm').hidden = !(s.breakEnabled && st && !st.permission);
    const inl = $('inlineState');
    inl.classList.toggle('ok', !!(st && st.canSubmit === true));
    inl.innerHTML = s.breakInline === false ? '' : T(!st || st.canSubmit == null ? 'inlineUnknown' : st.canSubmit ? 'inlineOk' : 'inlineNeedsToken');
    let next = '';
    if (s.breakEnabled && g.active && (g.forced || !st.workUntil)) next = T('breakActive', { d: g.done.length, n: g.need });
    else if (s.breakEnabled && st.workUntil) next = T('workNow', { t: new Date(st.workUntil).toLocaleTimeString(WKL.lang === 'da' ? 'da-DK' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) });
    else if (s.breakEnabled && g.dueAt) next = g.dueAt <= Date.now() ? T('breakTried') : T('breakNext', { t: dur(g.dueAt - Date.now()) });
    $('breakNext').textContent = next;
  }
  const saveBreak = async (settings) => { await send({ type: 'setSettings', settings }); Object.assign(data.settings, settings); renderBreak(); };

  $('breakEnabled').addEventListener('change', async (e) => {
    const on = e.target.checked;
    if (on && chrome.permissions && chrome.permissions.request) {
      // Brave asks "allow on all sites?" — the break has to be able to show up anywhere.
      let ok = false, failed = false;
      try { ok = await chrome.permissions.request({ origins: ['<all_urls>'] }); } catch (err) { failed = true; }
      if (failed) { chrome.tabs.create({ url: chrome.runtime.getURL('overview.html#breaks') }); }
      if (!ok) { e.target.checked = false; $('breakPerm').hidden = failed; return; }
    }
    await saveBreak({ breakEnabled: on });
  });
  $('workMode').addEventListener('change', (e) => saveBreak({ workMode: e.target.checked }));
  $('workFrom').addEventListener('change', (e) => saveBreak({ workFrom: e.target.value || '08:00' }));
  $('workTo').addEventListener('change', (e) => saveBreak({ workTo: e.target.value || '16:00' }));
  $('workWeekdays').addEventListener('change', (e) => saveBreak({ workWeekdays: e.target.checked }));
  $('breakEvery').addEventListener('change', (e) => saveBreak({ breakEvery: Number(e.target.value) }));
  $('breakInline').addEventListener('change', (e) => saveBreak({ breakInline: e.target.checked }));
  $('breakCount').addEventListener('change', (e) => saveBreak({ breakCount: e.target.value }));
  $('breakMode').addEventListener('change', (e) => saveBreak({ breakMode: e.target.value }));
  $('breakSites').addEventListener('change', (e) => saveBreak({ breakSites: e.target.value }));
  $('breakNow').addEventListener('click', async () => { await send({ type: 'breakNow' }); renderBreak(); });
  setInterval(() => { if (data && !document.hidden) renderBreak(); }, 30e3);

  // ── friends: the race, the climb, who showed up, the shelf (after wanikani-jiten's Together page) ──
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TIERS = ['Pleasant', 'Painful', 'Death', 'Hell', 'Paradise', 'Reality'];
  const pname = (p) => (p.stats ? p.stats.name : '?');
  const colorClass = (p, i) => (p.me ? 'me' : 'o' + (i % 4));
  const fracOf = (s) => (s.neededLevel ? Math.min(1, s.passedLevel / s.neededLevel) : 0);
  const untilText = (t) => {
    if (!t) return '';
    const left = t - Date.now();
    if (left <= 0) return T('rSomeNow');
    if (left < 36e5) return T('rNextMin', { n: Math.max(1, Math.round(left / 6e4)) });
    if (left < 864e5) return T('rNextH', { n: Math.round(left / 36e5) });
    return T('rNextD', { n: Math.round(left / 864e5) });
  };

  function raceCard(people) {
    const runners = people.filter((p) => p.stats).map((p, i) => Object.assign({ ci: colorClass(p, i) }, p));
    if (!runners.length) return null;
    runners.sort((a, b) => (b.stats.level + fracOf(b.stats)) - (a.stats.level + fracOf(a.stats)));
    const lead = runners[0].stats.level + fracOf(runners[0].stats);
    const cells = ['<div></div>', '<div class="bands">' + TIERS.map((t) => `<span>${t}</span>`).join('') + '</div>', '<div></div>'];
    for (const r of runners) {
      const s = r.stats, f = fracOf(s);
      const at = Math.min(1, Math.max(0, (s.level - 1 + f) / 60));
      const pct = (at * 100).toFixed(2) + '%';
      const m = r.me ? ' mine' : '';
      const pile = s.reviewsNow ? `<span class="pile" title="${esc(T('fReviews'))}">${fmtN(s.reviewsNow)}</span>` : '';
      cells.push(`<div class="who${m}"><span class="nm">${esc(s.name)}${r.me ? ' (' + esc(T('you').toLowerCase()) + ')' : ''}</span>${pile}</div>`);
      const behind = lead - (s.level + f);
      const gap = runners.length > 1 ? `<span class="gap">${behind < 0.01 ? T('rLeading') : T('rBehind', { n: behind.toFixed(1) })}</span>` : '';
      const through = s.neededLevel ? T('rThrough', { n: Math.round(f * 100) }) : '';
      cells.push(`<div class="lv${m}"><b>lv ${s.level}${through ? ' · ' + through : ''}</b>${gap}</div>`);
      const bits = [];
      if (s.reviewsNow) bits.push(T('rWaiting', { n: fmtN(s.reviewsNow) }));
      const nx = untilText(s.nextAt); if (nx) bits.push(nx);
      if (s.streak >= 2) bits.push(T('rStreak', { n: s.streak }));
      if (s.typicalDays) bits.push(T('rPace', { n: Math.round(s.typicalDays) }));
      if (s.neededLevel) bits.push(T('rLevelKanji', { a: s.passedLevel, b: s.neededLevel }));
      const anchor = Math.min(Math.max(at * 100, 15), 85);
      const peek = `<div class="peek" style="left:${anchor.toFixed(1)}%"><b>${esc(s.name)}</b>${bits.map((b) => `<span>${b}</span>`).join('')}<div class="pkwhen">${esc(r.me ? '' : ago(r.at))}</div></div>`;
      cells.push(`<div class="track" tabindex="0"><i class="run ${r.ci}" style="width:${pct}"></i>` +
        `<span class="pip ${r.ci}" style="left:${pct}"><span class="avatar">${esc((s.name || '?')[0].toUpperCase())}</span></span>${peek}</div>`);
    }
    const card = R.el('div', 'race');
    card.innerHTML = `<h3>${T('rRaceTitle')}</h3><p class="sub">${T('rRaceSub')}</p><div class="racegrid">${cells.join('')}</div>`;
    return card;
  }

  function climbCard(people) {
    const runners = people.map((p, i) => Object.assign({ ci: colorClass(p, i) }, p)).filter((p) => p.stats && (p.stats.history || []).length > 1);
    if (!runners.length) return null;
    const W = 720, H = 240, PL = 34, PB = 26, PT = 12, now = Date.now();
    const starts = runners.flatMap((r) => r.stats.history.map((h) => h.start));
    const t1 = Math.max(now, ...starts);
    // The last fourteen months: a level 1 from years ago would squash everything else into a corner.
    const t0 = Math.max(Math.min(...starts), t1 - 425 * 864e5);
    const span = Math.max(t1 - t0, 864e5);
    const all = runners.flatMap((r) => r.stats.history);
    const top = Math.max(2, ...all.map((h) => h.level));
    const vis = all.filter((h) => (h.passed || now) >= t0).map((h) => h.level);
    const floor = Math.max(1, vis.length ? Math.min(...vis) : 1);
    const x = (t) => PL + (t - t0) / span * (W - PL - 8);
    const y = (lv) => PT + (1 - (lv - floor) / Math.max(top - floor, 1)) * (H - PT - PB);
    let svg = '';
    for (let lv = floor; lv <= top; lv++) {
      if (top - floor > 12 && lv % 5 && lv !== top) continue;
      svg += `<line x1="${PL}" y1="${y(lv).toFixed(1)}" x2="${W - 8}" y2="${y(lv).toFixed(1)}" class="gl"/><text x="${PL - 8}" y="${(y(lv) + 4).toFixed(1)}" class="ax" text-anchor="end">${lv}</text>`;
    }
    const loc = WKL.lang === 'da' ? 'da-DK' : 'en-US';
    for (let d = new Date(new Date(t0).getFullYear(), new Date(t0).getMonth() + 1, 1); d.getTime() < t1; d.setMonth(d.getMonth() + 1)) {
      svg += `<text x="${x(d.getTime()).toFixed(1)}" y="${H - 8}" class="ax" text-anchor="middle">${d.toLocaleDateString(loc, { month: 'short' })}</text>`;
    }
    for (const r of runners) {
      const pts = [];
      for (const h of r.stats.history) {
        const end = h.passed || now;
        if (end < t0) continue;
        pts.push(`${x(Math.max(h.start, t0)).toFixed(1)},${y(h.level).toFixed(1)}`, `${x(Math.min(end, t1)).toFixed(1)},${y(h.level).toFixed(1)}`);
      }
      if (!pts.length) continue;
      const last = r.stats.history[r.stats.history.length - 1];
      svg += `<polyline class="lvl ${r.ci}" points="${pts.join(' ')}"/><circle class="dot ${r.ci}" cx="${x(last.passed || now).toFixed(1)}" cy="${y(last.level).toFixed(1)}" r="4"/>`;
    }
    const key = runners.map((r) => `<span class="ckey ${r.ci}">${esc(pname(r))}</span>`).join('');
    const card = R.el('div', 'race');
    card.innerHTML = `<h3>${T('rClimbTitle')}</h3><p class="sub">${T('rClimbSub')}</p><div class="chartkey">${key}</div>` +
      `<svg viewBox="0 0 ${W} ${H}" class="climbsvg" role="img">${svg}</svg>`;
    return card;
  }

  function showedCard(people) {
    const runners = people.map((p, i) => Object.assign({ ci: colorClass(p, i) }, p)).filter((p) => p.stats && p.stats.days);
    if (!runners.length) return null;
    const key = (t) => { const x = new Date(t); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
    const days = Array.from({ length: 56 }, (_, i) => key(Date.now() - (55 - i) * 864e5));
    const weeks = Array.from({ length: 8 }, (_, i) => days.slice(i * 7, i * 7 + 7));
    // One scale for everybody, so the bars can be compared.
    const tallest = Math.max(0, ...runners.flatMap((r) => weeks.map((w) => w.reduce((n, d) => n + (r.stats.days[d] || 0), 0))));
    const rows = runners.map((r) => {
      const got = r.stats.days;
      const peak = Math.max(1, ...Object.values(got));
      const dots = days.map((d) => `<i class="d${got[d] ? Math.min(4, 1 + Math.floor(3 * got[d] / peak)) : 0}" title="${d}: ${got[d] || 0}"></i>`).join('');
      const active = days.filter((d) => got[d]).length;
      const bars = weeks.map((w) => {
        const n = w.reduce((a, d) => a + (got[d] || 0), 0);
        const pct = n && tallest ? Math.max(9, Math.round(n / tallest * 100)) : 0;
        return `<i class="${n ? 'on' : 'off'}" style="height:${pct}%" title="${w[0]}: ${n}"></i>`;
      }).join('');
      return `<div class="strip ${r.ci}${r.me ? ' mine' : ''}"><span class="nm">${esc(pname(r))}</span><span class="dots">${dots}</span>` +
        `<span class="cnt">${T('rDays', { n: active })}</span><span class="weeks">${bars}</span></div>`;
    }).join('');
    const card = R.el('div', 'race');
    card.innerHTML = `<h3>${T('rShowedTitle')}</h3><p class="sub">${T('rShowedSub')}</p>${rows}`;
    return card;
  }

  function shelfCard(people) {
    const runners = people.filter((p) => p.stats && p.stats.srs);
    if (!runners.length) return null;
    const top = Math.max(1, ...runners.flatMap((r) => SRS.map((g) => r.stats.srs[g] || 0)));
    const rows = runners.map((r) => `<div class="shelfrow${r.me ? ' mine' : ''}"><div class="nm">${esc(pname(r))}</div><div class="shelf">` +
      SRS.map((g) => `<div class="sh"><b>${fmtN(r.stats.srs[g] || 0)}</b><i class="srs-${g}" style="height:${Math.max(3, 100 * (r.stats.srs[g] || 0) / top).toFixed(1)}%"></i><span>${g[0].toUpperCase() + g.slice(1)}</span></div>`).join('') +
      '</div></div>').join('');
    const card = R.el('div', 'race');
    card.innerHTML = `<h3>${T('rShelfTitle')}</h3><p class="sub">${T('rShelfSub')}</p>${rows}`;
    return card;
  }

  // ── friends ──
  let friendsData = null, friendsBusy = false;
  const fmtN = (n) => n == null ? '–' : Number(n).toLocaleString(WKL.lang === 'da' ? 'da-DK' : 'en-US');
  const fmtDays = (d) => d == null ? '–' : (d < 10 ? (Math.round(d * 10) / 10) : Math.round(d)).toLocaleString(WKL.lang === 'da' ? 'da-DK' : 'en-US');
  // label, value, how it's shown, and whether more is better (marks the best one)
  const ROWS = [
    { k: 'fLevel', v: (s) => s.level, best: 1 },
    { k: 'fLevelDays', v: (s) => s.levelDays, show: (s) => fmtDays(s.levelDays) + (s.typicalDays != null ? ` <span class="muted">(${T('fUsually', { n: fmtDays(s.typicalDays) })})</span>` : '') },
    { k: 'fAccuracy', v: (s) => s.accuracy, show: (s) => s.accuracy == null ? '–' : Math.round(s.accuracy * 1000) / 10 + ' %', best: 1 },
    { k: 'fReviews', v: (s) => s.reviewsNow, best: -1 },
    { k: 'fNext24', v: (s) => s.next24 },
    { k: 'fLessons', v: (s) => s.lessons },
    { k: 'fPassedWeek', v: (s) => s.passedWeek, best: 1 },
    { k: 'fBurnedWeek', v: (s) => s.burnedWeek, best: 1 },
    { k: 'fKanji', v: (s) => s.learned.kanji, best: 1 },
    { k: 'fVocab', v: (s) => s.learned.vocabulary, best: 1 },
    { k: 'fAnswers', v: (s) => s.answers, best: 1 },
    { k: 'fSince', v: (s) => s.since, show: (s) => s.since ? new Date(s.since).toLocaleDateString(WKL.lang === 'da' ? 'da-DK' : 'en-US', { year: 'numeric', month: 'short' }) : '–' },
  ];
  const SRS = ['apprentice', 'guru', 'master', 'enlightened', 'burned'];

  function renderFriends() {
    const box = $('friends');
    box.innerHTML = '';
    const fd = friendsData;
    if (!fd) { box.appendChild(R.el('div', 'empty', T('friendsLoading'))); return; }
    $('friendsCount').textContent = fd.friends.length ? String(fd.friends.length) : '';
    if (!fd.friends.length) {
      box.appendChild(R.el('div', 'empty', T('friendsEmpty')));
      $('friendAddBox').open = true;
      $('friendsRefresh').hidden = true;
      return;
    }
    $('friendsRefresh').hidden = false;
    const people = [];
    if (fd.me && fd.me.stats) people.push({ me: true, stats: fd.me.stats, at: fd.me.at });
    for (const f of fd.friends) people.push(f);

    const wrap = R.el('div', 'ftable-wrap');
    const table = R.el('table', 'ftable');
    // head: one column per person
    const head = R.el('tr');
    head.appendChild(R.el('th'));
    for (const p of people) {
      const th = R.el('th', p.me ? 'me' : '');
      const s = p.stats;
      const name = R.el('div', 'fname', s ? s.name : '?');
      th.appendChild(name);
      const sub = R.el('div', 'fsub muted');
      sub.textContent = p.me ? T('you') : (s && s.vacation ? T('fVacation') + ' · ' : '') + ago(p.at);
      th.appendChild(sub);
      if (!p.me) {
        const rm = R.el('button', 'link fremove', T('friendRemove'));
        rm.addEventListener('click', async () => {
          if (!confirm(T('friendRemoveConfirm', { name: s ? s.name : '?' }))) return;
          friendsData = await send({ type: 'removeFriend', id: p.id });
          renderFriends();
        });
        th.appendChild(rm);
      }
      if (p.error) th.appendChild(R.el('div', 'small wrong', T('friendError', { e: p.error })));
      head.appendChild(th);
    }
    table.appendChild(head);

    const row = (label, cells, cls) => {
      const tr = R.el('tr', cls || '');
      const th = R.el('th', 'rlabel'); th.innerHTML = label; tr.appendChild(th);
      cells.forEach((c) => tr.appendChild(c));
      table.appendChild(tr);
    };
    for (const r of ROWS) {
      if (r.srs) {
        for (const g of SRS) {
          row(`<span class="srs srs-${g}">${g[0].toUpperCase() + g.slice(1)}</span>`,
            people.map((p) => R.el('td', '', p.stats ? fmtN(p.stats.srs[g]) : '–')), 'srs-row');
        }
        continue;
      }
      const vals = people.map((p) => (p.stats ? r.v(p.stats) : null));
      let bestVal = null;
      if (r.best && people.length > 1) {
        const ok = vals.filter((v) => v != null);
        if (ok.length > 1 && new Set(ok).size > 1) bestVal = r.best > 0 ? Math.max(...ok) : Math.min(...ok);
      }
      row(T(r.k), people.map((p, i) => {
        const td = R.el('td', vals[i] != null && vals[i] === bestVal ? 'best' : '');
        td.innerHTML = p.stats ? (r.show ? r.show(p.stats) : fmtN(vals[i])) : '–';
        if (td.className === 'best') td.title = T('fBest');
        return td;
      }));
    }
    wrap.appendChild(table);
    const race = raceCard(people);
    if (race) box.appendChild(race);
    box.appendChild(wrap);
    for (const c of [climbCard(people), showedCard(people), shelfCard(people)]) if (c) box.appendChild(c);

    // the items each person finds hardest
    const hardBox = R.el('div', 'fhard');
    for (const p of people) {
      if (!p.stats || !p.stats.hard || !p.stats.hard.length) continue;
      const col = R.el('div', 'fhard-col');
      col.appendChild(R.el('h3', '', `${p.me ? T('you') : p.stats.name} · ${T('fHard')}`));
      const list = R.el('div', 'fhard-list');
      for (const h of p.stats.hard.slice(0, 8)) {
        if (!h.c) continue;
        const b = R.el('button', 'fh ' + typeClass(h.t, h.c));
        b.appendChild(R.el('span', 'c', h.c));
        b.appendChild(R.el('span', 'p', Math.round(h.pc) + '%'));
        b.title = (h.pm || '') + ` · ${Math.round(h.pc)}% (${h.n})`;
        b.addEventListener('click', () => openItem(h.id));
        list.appendChild(b);
      }
      col.appendChild(list);
      hardBox.appendChild(col);
    }
    if (hardBox.children.length) box.appendChild(hardBox);
  }

  async function loadFriends(refresh, force) {
    if (friendsBusy) return;
    friendsBusy = true;
    const b = $('friendsRefresh');
    try {
      if (!friendsData) friendsData = await send({ type: 'friends' });
      renderFriends();
      if (refresh && friendsData.friends.length) {
        b.disabled = true; b.textContent = T('syncing');
        friendsData = await send({ type: 'friends', refresh: true, force });
        renderFriends();
      }
    } finally { friendsBusy = false; b.disabled = false; b.textContent = T('friendsRefresh'); }
  }
  $('friendsRefresh').addEventListener('click', () => loadFriends(true, true));
  $('friendForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    $('friendMsg').className = 'small muted';
    $('friendMsg').textContent = T('friendChecking');
    const res = await send({ type: 'addFriend', token: $('friendToken').value });
    btn.disabled = false;
    if (!res.ok) { $('friendMsg').className = 'small wrong'; $('friendMsg').textContent = res.error; return; }
    $('friendMsg').textContent = '';
    $('friendToken').value = '';
    $('friendAddBox').open = false;
    friendsData = res;
    renderFriends();
    loadFriends(true, false); // your own column
  });

  // ── new version on GitHub ──
  async function checkUpdate() {
    const u = await send({ type: 'checkUpdate' });
    if (!u || !u.available) { $('update').hidden = true; return; }
    $('updateVer').textContent = `${u.current} → ${u.latest}`;
    $('update').hidden = false;
    const h = await send({ type: 'updaterState' });
    const plat = navigator.platform || '';
    $('selfUpdate').hidden = !h.installed;
    $('reloadExt').hidden = !!h.installed;
    $('updateHow').innerHTML = h.installed ? T('updateHelperOk') : /Mac/i.test(plat) ? T('updateHowMac') : /Win/i.test(plat) ? T('updateHowWin') : T('updateHow');
  }
  $('selfUpdate').addEventListener('click', async () => {
    const b = $('selfUpdate');
    b.disabled = true; b.textContent = T('updating');
    if (EMBED) window.parent.postMessage({ source: 'wk-fejlcoach-page', type: 'reloadSoon' }, '*');
    const r = await send({ type: 'selfUpdate' });
    if (!r.ok) { b.disabled = false; b.textContent = T('updateNow'); $('updateHow').innerHTML = ''; $('updateHow').appendChild(R.el('span', 'wrong', r.error)); return; }
    setTimeout(() => location.reload(), 1500);
  });
  $('reloadExt').addEventListener('click', async () => {
    if (EMBED) window.parent.postMessage({ source: 'wk-fejlcoach-page', type: 'reloadSoon' }, '*');
    await send({ type: 'reloadExtension' });
    setTimeout(() => location.reload(), 1200);
  });

  async function load() {
    data = await send({ type: 'overview' });
    WKL.set(data.lang || data.settings.lang);
    applyStatic();
    renderStatus(); renderRecent(); renderRepeat(); renderHistory(); renderSettings(); renderBreak(); renderFriends();
    $('friendsPanel').hidden = !data.status.hasToken;
    return data;
  }

  async function doSync(force) {
    const b = $('sync');
    b.disabled = true; b.textContent = T('syncing');
    const res = await send({ type: 'sync', force });
    b.disabled = false; b.textContent = T('sync');
    if (!res.ok) alert(res.error);
    await load();
  }

  $('lang').addEventListener('change', async (e) => {
    await send({ type: 'setSettings', settings: { lang: e.target.value } });
    await load();
    if (openId != null) openItem(openId);
  });
  $('sync').addEventListener('click', () => doSync(false));
  $('theme').addEventListener('change', async (e) => {
    themeSetting = e.target.value;
    applyTheme();
    await send({ type: 'setSettings', settings: { theme: themeSetting } });
  });
  $('wkDark').addEventListener('change', (e) => send({ type: 'setSettings', settings: { wkDark: e.target.checked } }));
  $('moreRecent').addEventListener('click', () => { recentLimit += 24; renderRecent(); });
  $('moreHistory').addEventListener('click', () => { historyAll = true; renderHistory(); });
  $('tokenForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    $('tokenMsg').textContent = T('tokenChecking');
    const res = await send({ type: 'saveToken', token: $('token').value });
    btn.disabled = false;
    $('tokenMsg').textContent = res.ok ? '' : res.error;
    if (res.ok) { $('token').value = ''; await load(); }
  });
  $('showLive').addEventListener('change', (e) => send({ type: 'setSettings', settings: { showLive: e.target.checked } }));
  $('preview').addEventListener('change', (e) => send({ type: 'setSettings', settings: { preview: e.target.checked } }));
  $('briefing').addEventListener('change', (e) => send({ type: 'setSettings', settings: { briefing: e.target.checked } }));
  $('minRepeat').addEventListener('change', async (e) => {
    await send({ type: 'setSettings', settings: { minRepeat: Number(e.target.value) } });
    load();
  });
  $('changeToken').addEventListener('click', async () => {
    await send({ type: 'forgetToken' });
    await load();
    $('token').focus();
  });
  $('clearLog').addEventListener('click', async () => {
    if (!confirm(T('clearConfirm'))) return;
    await send({ type: 'clearLog' });
    load();
  });

  const fromHash = () => {
    const m = /item=(\d+)/.exec(location.hash);
    if (m) openItem(Number(m[1]));
    if (location.hash === '#friends') { $('friendAddBox').open = true; $('friendsPanel').scrollIntoView({ block: 'start' }); }
    if (location.hash === '#breaks') { $('breakBox').open = true; $('breakPanel').scrollIntoView({ block: 'start' }); }
  };
  window.addEventListener('hashchange', fromHash);

  load().then((d) => {
    fromHash();
    checkUpdate();
    if (d.status.hasToken) loadFriends(true, false);
    if (d.status.hasToken && (!d.status.statsAt || Date.now() - d.status.statsAt > 30 * 60e3)) doSync(false);
  });
})();
