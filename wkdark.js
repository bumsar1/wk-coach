/* Dark mode for wanikani.com itself.
 * WaniKani builds its look from ~240 colour variables (--color-app-background,
 * --color-text, …). We read them from the page and set a dark version of each:
 * light backgrounds become dark, dark text becomes light, and the strong colours
 * (kanji pink, vocabulary purple, radical blue, green/red answers) stay as they are.
 * Runs as early as possible so the page doesn't flash white. */
(() => {
  'use strict';
  if (window.__wkCoachDark) return;
  window.__wkCoachDark = true;

  const root = document.documentElement;
  let on = false, setNames = new Set();
  const original = new Map(); // variable → WaniKani's own value

  // ── colour maths ──
  function parse(c) {
    c = c.trim();
    let m;
    if ((m = /^#([0-9a-f]{3,8})$/i.exec(c))) {
      let h = m[1];
      if (h.length <= 4) h = h.split('').map((x) => x + x).join('');
      const n = (i) => parseInt(h.slice(i, i + 2), 16);
      return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1];
    }
    if ((m = /^rgba?\(([^)]+)\)$/i.exec(c))) {
      const p = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
      return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
    }
    if ((m = /^hsla?\(([^)]+)\)$/i.exec(c))) {
      const p = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
      const [r, g, b] = hslToRgb(p[0] / 360, p[1] / 100, p[2] / 100);
      return [r, g, b, p.length > 3 ? p[3] : 1];
    }
    return null;
  }
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h / 6, s, l];
  }
  function hslToRgb(h, s, l) {
    if (!s) return [l * 255, l * 255, l * 255];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const f = (t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
    return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
  }

  function darken(name, color) {
    const c = parse(color);
    if (!c) return color;
    const [r, g, b, a] = c;
    let [h, s, l] = rgbToHsl(r, g, b);
    const isText = /(^|-)(text|icon|ink|font|foreground)(-|$)/.test(name) && !/shadow/.test(name);
    if (a < 1 && l < 0.2) return color;                  // shadows stay dark
    if (s > 0.45 && l > 0.3 && l < 0.72) return color;   // the strong WaniKani colours stay
    if (isText && l > 0.85) return color;                // light text already sits on a dark or coloured background
    l = 0.1 + (1 - l) * 0.82;                            // white → #1a1a1f-ish, #333 → light grey
    if (l < 0.4) s = Math.min(s, 0.35);                  // dark tints, not neon
    if (!s) { h = 0.66; s = 0.06; }                      // a hint of blue in the greys, like the overview
    const [nr, ng, nb] = hslToRgb(h, s, l).map((x) => Math.round(x));
    return a < 1 ? `rgba(${nr}, ${ng}, ${nb}, ${a})` : `rgb(${nr}, ${ng}, ${nb})`;
  }
  const COLOR = /#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)|\b(white|black)\b/gi;
  const NAMED = { white: '#ffffff', black: '#000000' };
  const darkValue = (name, value) => value.replace(COLOR, (m) => darken(name, NAMED[m.toLowerCase()] || m));

  // ── apply ──
  function collect() {
    const cs = getComputedStyle(root);
    for (const p of Array.from(cs)) {
      // Colours, and WaniKani's text shadows (a white "--text-shadow-light" makes light text blurry).
      if (!(p.startsWith('--color-') || /shadow/.test(p)) || original.has(p)) continue;
      original.set(p, cs.getPropertyValue(p).trim());
    }
  }
  function apply() {
    if (!on) return;
    // Read WaniKani's own values before we override them (new pages can bring new variables).
    for (const n of setNames) root.style.removeProperty(n);
    original.clear();
    collect();
    setNames = new Set();
    for (const [name, value] of original) {
      const v = darkValue(name, value);
      if (v !== value) { root.style.setProperty(name, v); setNames.add(name); }
    }
  }
  function clear() {
    for (const n of setNames) root.style.removeProperty(n);
    setNames.clear();
  }

  // ── leftovers: things WaniKani colours directly, or with variables set on the element itself ──
  // We look at what each element actually shows and darken only light backgrounds, light
  // borders, white glows and dark-grey text. Our own changes are inline on the element and
  // are redone whenever WaniKani changes an element's state (answer right/wrong, menus…).
  const touched = new Map(); // element → properties we set
  const lum = (c) => { const p = parse(c); return p ? [rgbToHsl(p[0], p[1], p[2]), p[3]] : null; };
  // Light: nearly white, or a pale greyish tint (like the grey-blue tab bar in lessons).
  const isLight = (c, minAlpha) => {
    const x = lum(c);
    if (!x || x[1] < (minAlpha || 0.3)) return false;
    const [, sat, l] = x[0];
    return l > 0.82 || (l > 0.62 && sat < 0.4);
  };
  const anyLight = (v) => (v.match(COLOR) || []).some((m) => isLight(NAMED[m.toLowerCase()] || m, 0.2));
  const SKIP = /^(IMG|SVG|PATH|G|USE|VIDEO|CANVAS|IFRAME|SCRIPT|STYLE|PICTURE|SOURCE|BR|HTML|HEAD|META|LINK)$/i;
  const ours = (el) => !!(el.closest && el.closest('#wk-fejlcoach, #wk-fejlcoach-reminder, #wk-fejlcoach-page'));

  function fixEl(el) {
    if (SKIP.test(el.tagName) || ours(el)) return;
    const cs = getComputedStyle(el);
    const set = [];
    const put = (prop, val) => { el.style.setProperty(prop, val, 'important'); set.push(prop); };
    if (isLight(cs.backgroundColor)) put('background-color', darken('', cs.backgroundColor));
    if (cs.backgroundImage.includes('gradient') && anyLight(cs.backgroundImage)) put('background-image', darkValue('', cs.backgroundImage));
    if (cs.boxShadow !== 'none' && anyLight(cs.boxShadow)) put('box-shadow', darkValue('', cs.boxShadow));
    if (cs.textShadow !== 'none' && anyLight(cs.textShadow)) put('text-shadow', darkValue('', cs.textShadow));
    for (const side of ['top', 'right', 'bottom', 'left']) {
      if (parseFloat(cs.getPropertyValue(`border-${side}-width`)) > 0 && isLight(cs.getPropertyValue(`border-${side}-color`))) {
        put(`border-${side}-color`, darken('', cs.getPropertyValue(`border-${side}-color`)));
      }
    }
    const t = lum(cs.color);
    if (t && t[0][2] < 0.35 && t[0][1] < 0.4) put('color', darken('', cs.color));
    if (set.length) touched.set(el, set);
  }
  function unfix(el) {
    const set = touched.get(el);
    if (!set) return;
    for (const p of set) el.style.removeProperty(p);
    touched.delete(el);
  }
  function sweep(rootEl) {
    if (!on || !rootEl) return;
    if (rootEl.nodeType === 1) fixEl(rootEl);
    if (rootEl.querySelectorAll) rootEl.querySelectorAll('*').forEach(fixEl);
  }
  function unsweepAll() { for (const el of [...touched.keys()]) unfix(el); }

  // Watch for new content and state changes, handled together once per frame.
  const pendingAdd = new Set(), pendingState = new Set();
  let frame = 0;
  function flush() {
    frame = 0;
    if (!on) { pendingAdd.clear(); pendingState.clear(); return; }
    // An element whose state changed: undo our changes in its part of the page, then look again.
    for (const el of pendingState) {
      if (!el.isConnected) continue;
      for (const t of [...touched.keys()]) if (el === t || el.contains(t)) unfix(t);
      pendingAdd.add(el);
    }
    pendingState.clear();
    for (const el of pendingAdd) if (el.isConnected) sweep(el);
    pendingAdd.clear();
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(flush); };
  const observer = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach((n) => { if (n.nodeType === 1 && !ours(n)) pendingAdd.add(n); });
      else if (m.target.nodeType === 1 && !ours(m.target)) pendingState.add(m.target);
    }
    if (pendingAdd.size || pendingState.size) schedule();
  });
  function watch() {
    observer.disconnect();
    if (!on || !document.body) return;
    observer.observe(document.body, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ['class', 'correct', 'incorrect', 'hidden', 'open', 'disabled', 'aria-selected', 'aria-expanded', 'aria-pressed', 'data-state', 'data-active'],
    });
  }
  function fullPass() { if (!on) return; apply(); unsweepAll(); sweep(document.body); watch(); }

  // A few things WaniKani colours directly instead of through a variable.
  const BASE = `
    html.wkc-dark { color-scheme: dark; background: #18181d; }
    html.wkc-dark body { background-color: var(--color-app-background, #18181d); color: var(--color-text, #e8e8ee); }
    html.wkc-dark ::-webkit-scrollbar { background: #18181d; }
    html.wkc-dark ::-webkit-scrollbar-thumb { background: #3a3a44; border-radius: 6px; }`;
  let baseStyle = null;
  function setBase() {
    if (!baseStyle) { baseStyle = document.createElement('style'); baseStyle.id = 'wk-coach-dark'; baseStyle.textContent = BASE; }
    if (!baseStyle.isConnected) (document.head || root).appendChild(baseStyle);
  }

  async function update() {
    let st = {};
    try { ({ settings: st = {} } = await chrome.storage.local.get('settings')); } catch (e) { return; }
    const want = st.wkDark !== false && WKL.isDark(st.theme);
    if (want === on) { if (on) { setBase(); if (document.body) fullPass(); } return; }
    on = want;
    root.classList.toggle('wkc-dark', on);
    if (on) { setBase(); if (document.body) fullPass(); else apply(); }
    else { clear(); unsweepAll(); observer.disconnect(); if (baseStyle) baseStyle.remove(); }
  }

  // Before anything is drawn: a dark background, so there is no white flash.
  update();
  // Stylesheets are loaded by now; WaniKani's Turbo navigation keeps <html> but can add stylesheets.
  document.addEventListener('DOMContentLoaded', () => { if (on) { setBase(); fullPass(); } });
  window.addEventListener('load', () => { if (on) fullPass(); });
  document.addEventListener('turbo:load', () => { if (on) { setBase(); fullPass(); } });
  document.addEventListener('turbo:render', () => { if (on) setBase(); });
  chrome.storage.onChanged.addListener((c) => { if (c.settings) update(); });
  if (typeof matchMedia === 'function') matchMedia('(prefers-color-scheme: dark)').addEventListener('change', update);
})();
