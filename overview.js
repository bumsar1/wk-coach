(() => {
  'use strict';
  const R = globalThis.WKCoachRender;
  const $ = (id) => document.getElementById(id);
  const send = (msg) => chrome.runtime.sendMessage(msg);
  const KIND_LABEL = {
    pair: 'Transitiv / intransitiv', look: 'Kanji der ligner hinanden', okuri: 'Samme kanji, anden endelse',
    kanjionly: 'Kanji ≠ ord', same: 'Deler et kanji', syn: 'Næsten samme betydning',
    read: 'Læsefejl', onkun: 'On/kun', irregular: 'Særlig læsning', tip: 'Grammatik',
  };
  let data = null, filter = 'all', recentLimit = 12, historyAll = false;

  const style = document.createElement('style');
  style.textContent = R.css;
  document.head.appendChild(style);

  const ago = (ts) => {
    if (!ts) return 'aldrig';
    const m = Math.round((Date.now() - ts) / 60000);
    if (m < 1) return 'lige nu';
    if (m < 60) return `${m} min siden`;
    const h = Math.round(m / 60);
    if (h < 48) return `${h} t siden`;
    return `${Math.round(h / 24)} dage siden`;
  };
  const qLabel = (q) => (q === 'reading' ? 'læsning' : 'betydning');

  function renderStatus() {
    const s = data.status;
    const bits = [];
    if (s.user) bits.push(`${s.user.name} · level ${s.user.level}`);
    bits.push(s.hasToken ? `data hentet ${ago(s.statsAt)}` : 'ikke forbundet til WaniKani');
    bits.push(`${s.logSize} fejl logget`);
    $('status').textContent = bits.join(' · ');
    if (s.lastError) { $('status').append(' · '); $('status').appendChild(R.el('span', 'wrong', s.lastError)); }
    $('setup').hidden = s.hasToken;
    $('sync').hidden = !s.hasToken;
  }

  // ── seneste fejl ──
  function renderRecent() {
    const box = $('recent');
    box.innerHTML = '';
    if (!data.recent.length) {
      box.appendChild(R.el('div', 'empty', 'Ingen fejl endnu. Lav nogle reviews — hver gang du svarer forkert, gemmer fejlcoachen hvorfor.'));
      box.style.display = 'block';
      $('moreRecent').hidden = true;
      return;
    }
    box.style.display = '';
    for (const it of data.recent.slice(0, recentLimit)) {
      const t = R.el('button', 'tile');
      const top = R.el('div', 'top');
      top.appendChild(R.el('span', 'jp', it.c || '?'));
      if (it.n > 1) top.appendChild(R.el('span', 'n', `${it.n}×`));
      t.appendChild(top);
      const ans = R.el('div', 'ans');
      ans.appendChild(R.el('s', null, it.a || '—'));
      ans.append(' → ' + (it.q === 'reading' ? it.reading : it.meaning));
      t.appendChild(ans);
      if (it.top) t.appendChild(R.el('div', 'why', it.top.label + ': ' + it.top.title));
      t.appendChild(R.el('div', 'when', `${qLabel(it.q)} · ${ago(it.ts)}`));
      if (it.id != null) t.addEventListener('click', () => openItem(it.id));
      box.appendChild(t);
    }
    $('moreRecent').hidden = data.recent.length <= recentLimit;
  }

  // ── pattern cards ──
  function patternCard(p) {
    const meta = [];
    if (p.live) meta.push(`fejlet ${p.live}× her`);
    if (p.wrong) meta.push(`${p.wrong} fejl i alt på WaniKani`);
    const card = R.card(p, { meta: meta.join(' · ') });
    const items = p.items.filter((it) => it.c && !p.rows.some((r) => r.c === it.c)).slice(0, 8);
    // Make the rows themselves clickable too.
    card.querySelectorAll('.wkc-row').forEach((rowEl, i) => {
      const r = p.rows[i];
      if (r && r.id != null) { rowEl.style.cursor = 'pointer'; rowEl.addEventListener('click', () => openItem(r.id)); }
    });
    if (items.length) {
      const wrap = R.el('div', 'items');
      for (const it of items) {
        const a = R.el('button', 'item', it.c);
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
    $('repeatNote').textContent = `Det du har fejlet på samme måde mindst ${data.settings.minRepeat} gange. Vigtigste først.`;
    if (!list.length) {
      box.appendChild(R.el('div', 'empty', 'Ingen gentagelser endnu. Når du fejler det samme igen, dukker det op her.'));
      box.style.display = 'block';
      return;
    }
    box.style.display = '';
    list.slice(0, 12).forEach((p) => box.appendChild(patternCard(p)));
  }

  function renderHistory() {
    const all = data.patterns.filter((p) => p.live < data.settings.minRepeat);
    $('historyCount').textContent = all.length ? `(${all.length})` : '';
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
    chip('all', 'Alle', all.length);
    for (const k of Object.keys(KIND_LABEL)) if (counts[k]) chip(k, KIND_LABEL[k], counts[k]);
    const list = all.filter((p) => filter === 'all' || p.kind === filter);
    const box = $('history');
    box.innerHTML = '';
    if (!list.length) {
      box.appendChild(R.el('div', 'empty', data.status.hasToken ? 'Intet her.' : 'Forbind til WaniKani ovenfor for at bruge din historik.'));
      box.style.display = 'block';
    } else {
      box.style.display = '';
      list.slice(0, historyAll ? 200 : 9).forEach((p) => box.appendChild(patternCard(p)));
    }
    $('moreHistory').hidden = historyAll || list.length <= 9;
  }

  // ── detail drawer ──
  async function openItem(id) {
    if (location.hash !== '#item=' + id) history.replaceState(null, '', '#item=' + id);
    const body = $('drawerBody');
    body.innerHTML = '';
    body.appendChild(R.el('p', 'muted', 'Indlæser…'));
    $('drawer').hidden = false;
    const d = await send({ type: 'item', id });
    body.innerHTML = '';
    if (!d || !d.ok) { body.appendChild(R.el('p', 'muted', (d && d.error) || 'Kunne ikke hente emnet.')); return; }
    const s = d.subject;

    const hero = R.el('div', 'hero');
    hero.appendChild(R.el('div', 'jp', s.c));
    const prim = (s.r || []).find((r) => r.p) || (s.r || [])[0];
    if (s.t === 'kanji') {
      const on = s.r.filter((r) => r.k === 'onyomi').map((r) => r.r), kun = s.r.filter((r) => r.k === 'kunyomi').map((r) => r.r);
      hero.appendChild(R.el('div', 'rd', [on.length ? 'on: ' + on.join('、') : '', kun.length ? 'kun: ' + kun.join('、') : ''].filter(Boolean).join('   ')));
    } else if (prim) hero.appendChild(R.el('div', 'rd', s.r.map((r) => r.r).join('、')));
    hero.appendChild(R.el('div', 'mn', s.pm));
    const alt = (s.m || []).filter((m) => m !== s.pm);
    if (alt.length) hero.appendChild(R.el('div', 'alt', 'Godtages også: ' + alt.join(', ')));
    const pos = R.el('div', 'pos');
    pos.appendChild(R.el('span', 'pill', s.t === 'kanji' ? 'kanji' : 'ord') );
    if (s.lv) pos.appendChild(R.el('span', 'pill', 'level ' + s.lv));
    (s.pos || []).forEach((p) => pos.appendChild(R.el('span', 'pill', p)));
    if (d.stat) pos.appendChild(R.el('span', 'pill', `${(d.stat.mi || 0) + (d.stat.ri || 0)} fejl på WaniKani`));
    hero.appendChild(pos);
    const link = R.el('a', null, 'Åbn på WaniKani ↗');
    link.href = `https://www.wanikani.com/${s.t === 'kanji' ? 'kanji' : 'vocabulary'}/${encodeURIComponent(s.c)}`;
    link.target = '_blank';
    link.style.display = 'inline-block'; link.style.marginTop = '8px';
    hero.appendChild(link);
    body.appendChild(hero);

    if (d.entries.length) {
      body.appendChild(R.el('h3', null, 'Dine svar'));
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
      body.appendChild(R.el('h3', null, 'Hvorfor'));
      d.hints.forEach((h) => body.appendChild(R.card(h)));
    }
    if (d.conj && d.conj.length) {
      body.appendChild(R.el('h3', null, 'Hvordan det bøjes'));
      body.appendChild(R.conjCard(d.conj));
    }
    if (!d.hints.length && !(d.conj && d.conj.length)) {
      body.appendChild(R.el('p', 'muted', 'Ingen særlig regel fundet for dette emne — det er bare et der skal sidde.'));
    }
    body.parentElement.scrollTop = 0;
  }

  function closeDrawer() {
    $('drawer').hidden = true;
    history.replaceState(null, '', location.pathname);
  }
  document.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', closeDrawer));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('drawer').hidden) closeDrawer(); });

  function renderSettings() {
    $('showLive').checked = data.settings.showLive;
    $('briefing').checked = data.settings.briefing !== false;
    $('preview').checked = data.settings.preview !== false;
    $('minRepeat').value = String(data.settings.minRepeat);
  }

  async function load() {
    data = await send({ type: 'overview' });
    renderStatus(); renderRecent(); renderRepeat(); renderHistory(); renderSettings();
    return data;
  }

  async function doSync(force) {
    const b = $('sync');
    b.disabled = true; b.textContent = 'Henter…';
    const res = await send({ type: 'sync', force });
    b.disabled = false; b.textContent = 'Opdater fra WaniKani';
    if (!res.ok) alert(res.error);
    await load();
  }

  $('sync').addEventListener('click', () => doSync(false));
  $('moreRecent').addEventListener('click', () => { recentLimit += 24; renderRecent(); });
  $('moreHistory').addEventListener('click', () => { historyAll = true; renderHistory(); });
  $('tokenForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    $('tokenMsg').textContent = 'Tjekker tokenet og henter dine data — første gang tager det omkring et minut…';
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
    if (!confirm('Slette alle fejl, fejlcoachen har logget? WaniKani\'s egen statistik bliver ikke rørt.')) return;
    await send({ type: 'clearLog' });
    load();
  });

  const fromHash = () => { const m = /item=(\d+)/.exec(location.hash); if (m) openItem(Number(m[1])); };
  window.addEventListener('hashchange', fromHash);

  load().then((d) => {
    fromHash();
    if (d.status.hasToken && (!d.status.statsAt || Date.now() - d.status.statsAt > 30 * 60e3)) doSync(false);
  });
})();
