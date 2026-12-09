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
  let data = null, filter = 'all';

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

  function renderStatus() {
    const s = data.status;
    const bits = [];
    if (s.user) bits.push(`${s.user.name} · level ${s.user.level}`);
    if (s.hasToken) bits.push(`data hentet ${ago(s.statsAt)}`);
    else bits.push('ikke forbundet til WaniKani-API');
    bits.push(`${s.logSize} fejl logget her`);
    $('status').textContent = bits.join(' · ');
    if (s.lastError) { $('status').append(' · '); $('status').appendChild(R.el('span', 'wrong', s.lastError)); }
    $('setup').hidden = s.hasToken;
    $('sync').hidden = !s.hasToken;
  }

  function renderFilters() {
    const counts = {};
    for (const p of data.patterns) counts[p.kind] = (counts[p.kind] || 0) + 1;
    const box = $('filters');
    box.innerHTML = '';
    const chip = (kind, label, n) => {
      const b = R.el('button', 'chip' + (filter === kind ? ' on' : ''), label);
      if (n != null) b.appendChild(R.el('span', 'n', String(n)));
      b.addEventListener('click', () => { filter = kind; renderFilters(); renderPatterns(); });
      box.appendChild(b);
    };
    chip('all', 'Alle', data.patterns.length);
    for (const k of Object.keys(KIND_LABEL)) if (counts[k]) chip(k, KIND_LABEL[k], counts[k]);
  }

  function renderPatterns() {
    const box = $('patterns');
    box.innerHTML = '';
    const list = data.patterns.filter((p) => filter === 'all' || p.kind === filter);
    $('patternsNote').textContent = data.status.hasToken
      ? `Mønstre du har ramt mindst ${data.settings.minRepeat} gange her, eller som WaniKani's egen statistik viser at du bliver ved med at fejle. Vigtigste først.`
      : `Mønstre du har ramt mindst ${data.settings.minRepeat} gange. Forbind til WaniKani ovenfor for også at bruge din historik.`;
    if (!list.length) {
      box.appendChild(R.el('div', 'empty', data.status.logSize
        ? 'Ingen gentagne mønstre endnu. Lav nogle reviews — når du fejler det samme igen, dukker det op her.'
        : 'Intet endnu. Lav nogle reviews på WaniKani — hver gang du svarer forkert, gemmer fejlcoachen hvorfor.'));
      box.style.display = 'block';
      return;
    }
    box.style.display = '';
    for (const p of list.slice(0, 120)) {
      const meta = [];
      if (p.live) meta.push(`ramt ${p.live}× her`);
      if (p.wrong) meta.push(`${p.wrong} fejl i alt på WaniKani`);
      const card = R.card(p, { repeat: 0, meta: meta.join(' · ') });
      const items = p.items.filter((it) => it.c && !p.rows.some((r) => r.c === it.c));
      if (items.length) {
        const wrap = R.el('div', 'items');
        for (const it of items) {
          const a = R.el('a', 'item', it.c);
          a.href = `https://www.wanikani.com/${it.t === 'kanji' ? 'kanji' : 'vocabulary'}/${encodeURIComponent(it.c)}`;
          a.target = '_blank';
          if (it.wrong) a.appendChild(R.el('b', null, '×' + it.wrong));
          wrap.appendChild(a);
        }
        card.insertBefore(wrap, card.querySelector('.wkc-rule'));
      }
      box.appendChild(card);
    }
  }

  function renderRecent() {
    const box = $('recent');
    box.innerHTML = '';
    if (!data.recent.length) { box.appendChild(R.el('div', 'empty', 'Ingen fejl logget endnu.')); return; }
    const t = R.el('table', 'recent');
    const head = R.el('tr');
    ['Hvornår', 'Emne', 'Spørgsmål', 'Dit svar', 'Rigtigt', 'Mønster'].forEach((h) => head.appendChild(R.el('th', null, h)));
    t.appendChild(head);
    for (const e of data.recent) {
      const tr = R.el('tr');
      tr.appendChild(R.el('td', 'muted', ago(e.ts)));
      tr.appendChild(R.el('td', 'jp', e.c || '?'));
      tr.appendChild(R.el('td', null, e.q === 'reading' ? 'læsning' : 'betydning'));
      tr.appendChild(R.el('td', 'wrong', e.a || '—'));
      tr.appendChild(R.el('td', null, e.q === 'reading' ? (e.r || '') : (e.m || '')));
      const tags = R.el('td');
      for (const k of e.keys || []) tags.appendChild(R.el('span', 'tagline', KIND_LABEL[k.split(':')[0]] || k.split(':')[0]));
      tr.appendChild(tags);
      t.appendChild(tr);
    }
    box.appendChild(t);
  }

  function renderSettings() {
    $('showLive').checked = data.settings.showLive;
    $('minRepeat').value = String(data.settings.minRepeat);
  }

  async function load() {
    data = await send({ type: 'overview' });
    renderStatus(); renderFilters(); renderPatterns(); renderRecent(); renderSettings();
    return data;
  }

  async function doSync(force) {
    const b = $('sync');
    b.disabled = true; b.textContent = 'Henter… (første gang ~1 min)';
    const res = await send({ type: 'sync', force });
    b.disabled = false; b.textContent = 'Opdater fra WaniKani';
    if (!res.ok) alert(res.error);
    await load();
  }

  $('sync').addEventListener('click', () => doSync(false));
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

  load().then((d) => {
    // Quietly refresh stale data in the background.
    if (d.status.hasToken && (!d.status.statsAt || Date.now() - d.status.statsAt > 30 * 60e3)) doSync(false);
  });
})();
