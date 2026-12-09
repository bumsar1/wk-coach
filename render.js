/* Shared drawing code for a hint / pattern card: used by the pop-up on
 * WaniKani (inside a shadow root) and by the overview page. */
(function (root) {
  'use strict';

  const css = `
  .wkc-card { font: 14px/1.45 -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Segoe UI", sans-serif;
    color: #1f2430; background: #fff; border-radius: 12px; padding: 12px 14px; }
  .wkc-card + .wkc-card { margin-top: 10px; }
  .wkc-top { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 4px; }
  .wkc-label { font-size: 11px; font-weight: 600; letter-spacing: .02em; text-transform: uppercase;
    padding: 2px 7px; border-radius: 999px; background: #eef0f5; color: #4a5268; }
  .wkc-k-pair .wkc-label { background: #e7f0ff; color: #1d4fb8; }
  .wkc-k-look .wkc-label { background: #fdeef3; color: #a3214f; }
  .wkc-k-okuri .wkc-label, .wkc-k-kanjionly .wkc-label { background: #eaf6ee; color: #1f7a3e; }
  .wkc-k-read .wkc-label, .wkc-k-onkun .wkc-label, .wkc-k-irregular .wkc-label { background: #fff3e0; color: #9a5a00; }
  .wkc-k-tip .wkc-label { background: #f1ecfd; color: #5b39b5; }
  .wkc-k-conj .wkc-label { background: #e6f4f4; color: #0f6b6b; }
  .wkc-k-conj .wkc-rule { border-color: #0f6b6b; margin-bottom: 6px; }
  .wkc-k-conj .wkc-title { font-size: 15px; margin-top: 8px; }
  .wkc-repeat { font-size: 11px; font-weight: 700; color: #b3261e; background: #fde8e6; padding: 2px 7px; border-radius: 999px; }
  .wkc-title { font-size: 17px; font-weight: 700; margin: 2px 0 4px; }
  .wkc-body { margin: 0 0 6px; color: #2e3445; }
  .wkc-rows { margin: 6px 0 8px; }
  .wkc-row { display: grid; grid-template-columns: minmax(48px, auto) 1fr; gap: 10px; align-items: start;
    padding: 6px 0; border-top: 1px solid #eef0f5; }
  .wkc-row:first-child { border-top: 0; }
  .wkc-c { font-size: 24px; font-weight: 600; line-height: 1.2; white-space: nowrap; font-family: "Hiragino Mincho ProN", "Hiragino Sans", serif; }
  .wkc-info { min-width: 0; overflow-wrap: anywhere; }
  .wkc-r { color: #1f2430; font-family: "Hiragino Sans", sans-serif; }
  .wkc-m { color: #3a4152; font-weight: 600; }
  .wkc-tag { display: block; font-size: 12px; color: #6a7186; }
  .wkc-ex { display: block; font-size: 12px; color: #6a7186; font-family: "Hiragino Sans", sans-serif; }
  .wkc-conj { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 6px; }
  .wkc-conj td, .wkc-conj th { padding: 4px 6px; border-top: 1px solid #eef0f5; text-align: left; vertical-align: top; }
  .wkc-conj th { font-weight: 600; color: #6a7186; font-size: 12px; border-top: 0; }
  .wkc-conj .jp { font-family: "Hiragino Sans", sans-serif; font-size: 15px; }
  .wkc-conj .rd { display: block; font-size: 11px; color: #6a7186; }
  .wkc-rule { background: #f6f7fa; border-left: 3px solid #8a93ab; padding: 7px 9px; border-radius: 6px; color: #2e3445; font-size: 13px; }
  .wkc-k-pair .wkc-rule { border-color: #1d4fb8; }
  .wkc-k-look .wkc-rule { border-color: #a3214f; }
  .wkc-k-okuri .wkc-rule, .wkc-k-kanjionly .wkc-rule { border-color: #1f7a3e; }
  .wkc-k-read .wkc-rule, .wkc-k-onkun .wkc-rule, .wkc-k-irregular .wkc-rule { border-color: #c27a00; }
  .wkc-k-tip .wkc-rule { border-color: #5b39b5; }
  .wkc-note { font-size: 12px; color: #6a7186; margin-top: 6px; }
  .wkc-meta { font-size: 12px; color: #6a7186; margin-top: 6px; }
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
    if (extra.repeat && extra.repeat > 1) top.appendChild(el('span', 'wkc-repeat', `${extra.repeat}. gang`));
    box.appendChild(top);
    if (hint.title) box.appendChild(el('div', 'wkc-title', hint.title));
    if (hint.body) box.appendChild(el('p', 'wkc-body', hint.body));
    if (hint.rows && hint.rows.length) {
      const t = el('div', 'wkc-rows');
      for (const r of hint.rows) {
        const rowEl = el('div', 'wkc-row');
        rowEl.appendChild(el('div', 'wkc-c', r.c || ''));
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
    top.appendChild(el('span', 'wkc-label', 'Bøjning'));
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

  root.WKCoachRender = { css, card, conjCard, el, kindOf };
})(typeof globalThis !== 'undefined' ? globalThis : this);
