/* Shared drawing code for a hint / pattern card: used by the pop-up on
 * WaniKani (inside a shadow root) and by the overview page. */
(function (root) {
  'use strict';
  const L = (o) => (root.WKL ? root.WKL.L(o) : o.en);
  const nth = (n) => L({ en: `${n}${n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'} time`, da: `${n}. gang` });

  const css = `
  /* Light and dark colours. In a page: <html class="dark">. In a shadow root: the host gets class "dark". */
  .wkc-vars, :host, :root {
    --k-card: #fff; --k-ink: #333; --k-body: #444; --k-muted: #777; --k-line: #eee; --k-soft: #f7f7f7; --k-ring: #ececec;
    --k-hover: #f6f6f6; --k-link: #0093dd; --k-bad: #e3002b; --k-bad-bg: #ffe5ea; --k-good-bg: #f1fadf; --k-good-ink: #3d6000;
    --k-asked-bg: #faf3ff; --k-shadow: rgba(0,0,0,.28);
    --k-note-bg: #fffbea; --k-note-line: #f1dc8a; --k-note-ink: #3d3410; --k-note-head: #8a6d00; }
  :host(.dark), html.dark, .wkc-vars.dark {
    --k-card: #23232a; --k-ink: #e8e8ee; --k-body: #cfcfd8; --k-muted: #9b9ba8; --k-line: #34343d; --k-soft: #2c2c34; --k-ring: #34343d;
    --k-hover: #2c2c34; --k-link: #4fb8ff; --k-bad: #ff5c7a; --k-bad-bg: #4a1d28; --k-good-bg: #263619; --k-good-ink: #b8e36e;
    --k-asked-bg: #2e2140; --k-shadow: rgba(0,0,0,.6);
    --k-note-bg: #36301b; --k-note-line: #6b5a1e; --k-note-ink: #f1e7bd; --k-note-head: #e5c55c; color-scheme: dark; }
  .wkc-card { font: 14px/1.5 "Ubuntu", -apple-system, BlinkMacSystemFont, "Helvetica Neue", "Segoe UI", sans-serif;
    color: var(--k-ink); background: var(--k-card); border-radius: 8px; padding: 14px 16px;
    box-shadow: 0 1px 3px rgba(0,0,0,.08), 0 0 0 1px var(--k-ring); }
  .wkc-card + .wkc-card { margin-top: 10px; }
  .wkc-top { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 4px; }
  .wkc-label { font-size: 11px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; line-height: 1;
    padding: 5px 8px 6px; border-radius: 4px; background: #777; color: #fff; box-shadow: inset 0 -2px 0 rgba(0,0,0,.18); }
  .wkc-k-pair .wkc-label { background: #aa00ff; }
  .wkc-k-look .wkc-label { background: #ff00aa; }
  .wkc-k-okuri .wkc-label, .wkc-k-kanjionly .wkc-label, .wkc-k-same .wkc-label, .wkc-k-syn .wkc-label { background: #00aaff; }
  .wkc-k-read .wkc-label, .wkc-k-onkun .wkc-label, .wkc-k-irregular .wkc-label { background: #f39c12; }
  .wkc-k-tip .wkc-label { background: #555; }
  .wkc-k-conj .wkc-label { background: #00a39b; }
  .wkc-k-conj .wkc-rule { border-color: #00a39b; margin-bottom: 6px; }
  .wkc-k-conj .wkc-title { font-size: 15px; margin-top: 8px; }
  .wkc-repeat { font-size: 11px; font-weight: 700; line-height: 1; color: var(--k-bad); background: var(--k-bad-bg); padding: 5px 8px 6px; border-radius: 4px; }
  .wkc-title { font-size: 17px; font-weight: 700; margin: 8px 0 4px; }
  .wkc-body { margin: 0 0 6px; color: var(--k-body); }
  .wkc-rows { margin: 6px 0 8px; }
  .wkc-row { display: grid; grid-template-columns: minmax(48px, auto) 1fr; gap: 10px; align-items: start;
    padding: 8px 0; border-top: 1px solid var(--k-line); }
  .wkc-row:first-child { border-top: 0; }
  .wkc-c { font-size: 24px; font-weight: 700; line-height: 1.2; white-space: nowrap; color: #aa00ff;
    font-family: "Noto Sans JP", "Hiragino Kaku Gothic ProN", "Hiragino Sans", sans-serif; }
  .wkc-c.wkc-t-kanji { color: #ff00aa; }
  .wkc-c.wkc-t-radical { color: #00aaff; }
  .wkc-info { min-width: 0; overflow-wrap: anywhere; }
  .wkc-r { color: var(--k-ink); font-family: "Noto Sans JP", "Hiragino Sans", sans-serif; }
  .wkc-m { color: var(--k-ink); font-weight: 700; }
  .wkc-tag { display: block; font-size: 12px; color: var(--k-muted); }
  .wkc-ex { display: block; font-size: 12px; color: var(--k-muted); font-family: "Noto Sans JP", "Hiragino Sans", sans-serif; }
  .wkc-conj { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 6px; }
  .wkc-conj td, .wkc-conj th { padding: 4px 6px; border-top: 1px solid var(--k-line); text-align: left; vertical-align: top; }
  .wkc-conj th { font-weight: 600; color: var(--k-muted); font-size: 12px; border-top: 0; }
  .wkc-conj .jp { font-family: "Hiragino Sans", sans-serif; font-size: 15px; }
  .wkc-conj .rd { display: block; font-size: 11px; color: var(--k-muted); }
  .wkc-rule { background: var(--k-soft); border-left: 4px solid #999; padding: 9px 11px; border-radius: 4px; color: var(--k-body); font-size: 13px; }
  .wkc-k-pair .wkc-rule { border-color: #aa00ff; }
  .wkc-k-look .wkc-rule { border-color: #ff00aa; }
  .wkc-k-okuri .wkc-rule, .wkc-k-kanjionly .wkc-rule, .wkc-k-same .wkc-rule, .wkc-k-syn .wkc-rule { border-color: #00aaff; }
  .wkc-k-read .wkc-rule, .wkc-k-onkun .wkc-rule, .wkc-k-irregular .wkc-rule { border-color: #f39c12; }
  .wkc-k-tip .wkc-rule { border-color: #555; }
  .wkc-note { font-size: 12px; color: var(--k-muted); margin-top: 6px; }
  .wkc-guide .wkc-right { margin: 6px 0 10px; padding: 10px 12px; border-radius: 6px; background: var(--k-good-bg); color: var(--k-good-ink); border-left: 4px solid #88cc00; }
  .wkc-guide .wkc-right b { font-size: 18px; }
  .wkc-guide .wkc-right s { color: var(--k-bad); }
  .wkc-sides { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 6px 0 10px; }
  .wkc-side { border: 2px solid var(--k-line); border-radius: 6px; padding: 8px 10px; min-width: 0; }
  .wkc-side.asked { border-color: #aa00ff; background: var(--k-asked-bg); }
  .wkc-side .who { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; color: var(--k-muted); }
  .wkc-side.asked .who { color: #aa00ff; }
  .wkc-side .big { font: 700 24px/1.25 "Noto Sans JP", "Hiragino Kaku Gothic ProN", "Hiragino Sans", sans-serif; color: #aa00ff; }
  .wkc-side .rd { font-family: "Noto Sans JP", "Hiragino Sans", sans-serif; }
  .wkc-side .mn { font-weight: 600; overflow-wrap: anywhere; }
  .wkc-side .tt { font-size: 12px; margin-top: 4px; }
  .wkc-side .ex { font: 13px "Noto Sans JP", "Hiragino Sans", sans-serif; color: var(--k-body); margin-top: 2px; }
  .wkc-steps { margin: 0 0 4px; padding-left: 18px; font-size: 13px; }
  .wkc-steps li { margin: 4px 0; }
  .wkc-meta { font-size: 12px; color: var(--k-muted); margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--k-line); }
  `;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  const kindOf = (key) => String(key || '').split(':')[0];

  /* hint: { key, kind, label, title, body, rule, rows: [{c, r, m, tag, example}] }
   * extra: { repeat: n, meta: 'text' } */
  function card(hint, extra) {
    extra = extra || {};
    const kind = hint.kind || kindOf(hint.key);
    const box = el('div', 'wkc-card wkc-k-' + kind);
    const top = el('div', 'wkc-top');
    top.appendChild(el('span', 'wkc-label', hint.label || 'Tip'));
    if (extra.repeat && extra.repeat > 1) top.appendChild(el('span', 'wkc-repeat', nth(extra.repeat)));
    box.appendChild(top);
    if (hint.title) box.appendChild(el('div', 'wkc-title', hint.title));
    if (hint.body) box.appendChild(el('p', 'wkc-body', hint.body));
    if (hint.rows && hint.rows.length) {
      const t = el('div', 'wkc-rows');
      for (const r of hint.rows) {
        const rowEl = el('div', 'wkc-row');
        const single = r.c && r.c.length === 1 && /[\u4e00-\u9fff々]/.test(r.c);
        rowEl.appendChild(el('div', 'wkc-c' + (single ? ' wkc-t-kanji' : ''), r.c || ''));
        const info = el('div', 'wkc-info');
        if (r.m) info.appendChild(el('div', 'wkc-m', r.m));
        if (r.r) info.appendChild(el('div', 'wkc-r', r.r));
        if (r.tag) info.appendChild(el('span', 'wkc-tag', r.tag));
        if (r.example) info.appendChild(el('span', 'wkc-ex', r.example));
        rowEl.appendChild(info);
        t.appendChild(rowEl);
      }
      box.appendChild(t);
    }
    if (hint.rule) box.appendChild(el('div', 'wkc-rule', hint.rule));
    if (hint.note) box.appendChild(el('div', 'wkc-note', hint.note));
    if (extra.meta) box.appendChild(el('div', 'wkc-meta', extra.meta));
    return box;
  }

  /* list: [{ of, label, explain, note, forms: [{label, c, r}] }] → one card comparing them. */
  function conjCard(list) {
    if (!list || !list.length) return null;
    const box = el('div', 'wkc-card wkc-k-conj');
    const top = el('div', 'wkc-top');
    top.appendChild(el('span', 'wkc-label', L({ en: 'Conjugation', da: 'Bøjning' })));
    box.appendChild(top);
    for (const j of list) {
      box.appendChild(el('div', 'wkc-title', (j.of ? j.of + ' — ' : '') + j.label));
      box.appendChild(el('p', 'wkc-body', j.explain));
      if (j.note) box.appendChild(el('div', 'wkc-rule', j.note));
    }
    const withForms = list.filter((j) => j.forms && j.forms.length);
    if (withForms.length) {
      const t = el('table', 'wkc-conj');
      const head = el('tr');
      head.appendChild(el('th', null, ''));
      withForms.forEach((j) => head.appendChild(el('th', null, j.of || '')));
      t.appendChild(head);
      withForms[0].forms.forEach((f, i) => {
        const tr = el('tr');
        tr.appendChild(el('td', null, f.label));
        for (const j of withForms) {
          const g = j.forms[i];
          const td = el('td', 'jp', g ? g.c : '');
          if (g && g.r && g.r !== g.c) td.appendChild(el('span', 'rd', g.r));
          tr.appendChild(td);
        }
        t.appendChild(tr);
      });
      box.appendChild(t);
    }
    return box;
  }

  /* The transitive/intransitive guide: what is right, both verbs side by side, how to tell. */
  function guideCard(hint, extra) {
    const g = hint.guide;
    extra = extra || {};
    const box = el('div', 'wkc-card wkc-k-pair wkc-guide');
    const top = el('div', 'wkc-top');
    top.appendChild(el('span', 'wkc-label', L({ en: 'Transitive / intransitive', da: 'Transitiv / intransitiv' })));
    if (extra.repeat && extra.repeat > 1) top.appendChild(el('span', 'wkc-repeat', nth(extra.repeat)));
    box.appendChild(top);

    const right = el('div', 'wkc-right');
    right.appendChild(el('div', null, L({ en: `Correct answer for ${g.asked.c}:`, da: `Rigtigt svar for ${g.asked.c}:` })));
    right.appendChild(el('b', null, g.right));
    if (g.answer) {
      const yours = el('div', null, L({ en: 'You wrote: ', da: 'Du skrev: ' }));
      yours.appendChild(el('s', null, g.answer));
      if (g.mixedUp) yours.append(L({ en: ` — that's ${g.other.c}'s ${g.q}.`, da: ` — det er ${g.other.c}'s ${g.q === 'reading' ? 'læsning' : 'betydning'}.` }));
      right.appendChild(yours);
    }
    box.appendChild(right);

    const sides = el('div', 'wkc-sides');
    for (const x of [g.asked, g.other]) {
      const d = el('div', 'wkc-side' + (x.asked ? ' asked' : ''));
      d.appendChild(el('div', 'who', x.asked ? L({ en: 'You were asked', da: 'Det blev du spurgt om' }) : L({ en: 'The partner', da: 'Partneren' })));
      d.appendChild(el('div', 'big', x.c));
      d.appendChild(el('div', 'rd', x.r));
      d.appendChild(el('div', 'mn', x.m));
      d.appendChild(el('div', 'tt', `${x.t === 'tr' ? L({ en: 'Transitive', da: 'Transitiv' }) : L({ en: 'Intransitive', da: 'Intransitiv' })} — ${x.who} (${x.particle})`));
      d.appendChild(el('div', 'ex', x.example));
      sides.appendChild(d);
    }
    box.appendChild(sides);

    const steps = el('ol', 'wkc-steps');
    const add = (t) => steps.appendChild(el('li', null, t));
    add(L({ en: 'Ask: does SOMEONE do it TO SOMETHING (を)? → transitive. Does it happen by itself (が)? → intransitive.', da: 'Spørg: gør NOGEN det ved NOGET (を)? → transitiv. Sker det af sig selv (が)? → intransitiv.' }));
    add(L({ en: 'Look at the ending: ', da: 'Kig på endelsen: ' }) + g.rule);
    add(g.wkTip);
    box.appendChild(steps);
    return box;
  }

  root.WKCoachRender = { css, card, conjCard, guideCard, el, kindOf };
})(typeof globalThis !== 'undefined' ? globalThis : this);
