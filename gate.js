/* Review break: runs on other websites (only when turned on in the overview).
 * Now and then the background decides it's time; then this covers the page until
 * the user has done the asked number of reviews. If the API token may submit
 * reviews, they're done right here on the break screen; otherwise in a WaniKani tab. */
(() => {
  'use strict';
  if (window.__wkCoachGate) return;
  window.__wkCoachGate = true;
  if (window.top !== window) return;

  const L = (o) => WKL.L(o);
  const SKIP_AFTER = 60; // seconds before "skip this once" can be clicked
  let host = null, shadow = null, mediaTimer = null, skipTimer = null, shownAt = 0, quiz = null;

  let dark = false;
  const applyTheme = () => { if (host) host.classList.toggle('dark', dark); };
  const loadTheme = async () => {
    try { const { settings: st } = await chrome.storage.local.get('settings'); dark = WKL.isDark(st && st.theme); applyTheme(); } catch (e) {}
  };
  loadTheme();
  if (typeof matchMedia === 'function') matchMedia('(prefers-color-scheme: dark)').addEventListener('change', loadTheme);

  const send = (msg) => chrome.runtime.sendMessage(msg).catch(() => null);
  const $ = (sel) => shadow.querySelector(sel);

  async function check() {
    if (document.hidden) return;
    const res = await send({ type: 'gateCheck', host: location.hostname });
    if (!res) return;
    if (res.lang) WKL.set(res.lang);
    if (res.block) show(res);
    else if (host) { if (res.finished) finish(); else remove(); }
  }

  // ── romaji → hiragana while typing a reading, like WaniKani's own input ──
  const KANA = (() => {
    const m = { a: 'あ', i: 'い', u: 'う', e: 'え', o: 'お' };
    const rows = { k: 'かきくけこ', g: 'がぎぐげご', s: 'さしすせそ', z: 'ざじずぜぞ', t: 'たちつてと', d: 'だぢづでど', n: 'なにぬねの',
      h: 'はひふへほ', b: 'ばびぶべぼ', p: 'ぱぴぷぺぽ', m: 'まみむめも', r: 'らりるれろ' };
    for (const [c, k] of Object.entries(rows)) for (let j = 0; j < 5; j++) m[c + 'aiueo'[j]] = k[j];
    Object.assign(m, { ya: 'や', yu: 'ゆ', yo: 'よ', ye: 'いぇ', wa: 'わ', wo: 'を', wi: 'うぃ', we: 'うぇ',
      shi: 'し', chi: 'ち', tsu: 'つ', fu: 'ふ', ji: 'じ', si: 'し', zi: 'じ', ti: 'ち', tu: 'つ', hu: 'ふ', di: 'ぢ', du: 'づ', dzu: 'づ',
      fa: 'ふぁ', fi: 'ふぃ', fe: 'ふぇ', fo: 'ふぉ', she: 'しぇ', che: 'ちぇ', je: 'じぇ', thi: 'てぃ', dhi: 'でぃ',
      va: 'ゔぁ', vi: 'ゔぃ', vu: 'ゔ', ve: 'ゔぇ', vo: 'ゔぉ',
      xa: 'ぁ', xi: 'ぃ', xu: 'ぅ', xe: 'ぇ', xo: 'ぉ', la: 'ぁ', li: 'ぃ', lu: 'ぅ', le: 'ぇ', lo: 'ぉ',
      xya: 'ゃ', xyu: 'ゅ', xyo: 'ょ', lya: 'ゃ', lyu: 'ゅ', lyo: 'ょ', xtu: 'っ', ltu: 'っ', xtsu: 'っ' });
    const small = { a: 'ゃ', u: 'ゅ', o: 'ょ' };
    const iRow = { k: 'き', g: 'ぎ', s: 'し', z: 'じ', t: 'ち', d: 'ぢ', n: 'に', h: 'ひ', b: 'び', p: 'ぴ', m: 'み', r: 'り', j: 'じ', c: 'ち' };
    for (const [c, k] of Object.entries(iRow)) for (const [v, sm] of Object.entries(small)) m[c + 'y' + v] = k + sm;
    for (const [v, sm] of Object.entries(small)) { m['sh' + v] = 'し' + sm; m['ch' + v] = 'ち' + sm; m['j' + v] = 'じ' + sm; }
    return m;
  })();
  function toKana(input, final) {
    const s = input.toLowerCase();
    let out = '', i = 0;
    while (i < s.length) {
      const c = s[i], n = s[i + 1];
      if (!/[a-z'-]/.test(c)) { out += c; i++; continue; }
      if (c === '-') { out += 'ー'; i++; continue; }
      if (c === "'") { i++; continue; }
      if (c === 'n') {
        if (n === 'n' || n === "'") { out += 'ん'; i += 2; continue; }
        if (n && !/[aiueoy]/.test(n)) { out += 'ん'; i++; continue; }
        if (!n) { out += final ? 'ん' : 'n'; i++; continue; }
      }
      if (n && c === n && !/[aiueon]/.test(c)) { out += 'っ'; i++; continue; }
      let hit = false;
      for (let len = 4; len >= 1; len--) {
        const k = s.slice(i, i + len);
        if (KANA[k]) { out += KANA[k]; i += len; hit = true; break; }
      }
      if (hit) continue;
      if (s.length - i > 3) { out += s[i]; i++; continue; }
      out += s.slice(i);
      break;
    }
    return out;
  }

  // Keys typed while the screen is up must not reach the page underneath.
  function swallow(e) {
    if (!host) return;
    if (e.composedPath && e.composedPath().includes(host)) return;
    e.stopImmediatePropagation();
    e.preventDefault();
  }
  const pauseMedia = () => document.querySelectorAll('video, audio').forEach((m) => { try { m.pause(); } catch (e) {} });

  const CSS = `
    :host { all: initial; --card: #fff; --ink: #333; --body: #555; --muted: #777; --faint: #999; --line: #ddd; --soft: #f7f7f7;
      --chip: #f0f0f0; --chip-hover: #e6e6e6; --dot: #eee; --stripe: #e9e9e9; --stripe-ink: #555; }
    :host(.dark) { --card: #23232a; --ink: #e8e8ee; --body: #c4c4ce; --muted: #9b9ba8; --faint: #7d7d89; --line: #3a3a44; --soft: #2c2c34;
      --chip: #2f2f38; --chip-hover: #3a3a44; --dot: #34343d; --stripe: #2f2f38; --stripe-ink: #c4c4ce; color-scheme: dark; }
    .back { position: fixed; inset: 0; background: rgba(20,20,28,.72); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
      display: grid; place-items: center; padding: 20px; animation: fade .25s ease-out; overflow: auto;
      font: 15px/1.5 "Ubuntu", -apple-system, BlinkMacSystemFont, "Helvetica Neue", "Segoe UI", sans-serif; color: var(--ink); }
    @keyframes fade { from { opacity: 0 } }
    .card { width: min(500px, 100%); background: var(--card); color: var(--ink); border-radius: 10px; overflow: hidden; box-shadow: 0 20px 60px rgba(0,0,0,.4);
      animation: pop .3s cubic-bezier(.2,1.3,.5,1); }
    @keyframes pop { from { transform: scale(.92); opacity: 0 } }
    .top { position: relative; background: #aa00ff; color: #fff; box-shadow: inset 0 -5px 0 #9300dd; text-align: center; padding: 26px 20px 24px; transition: background .2s; }
    .top.t-kanji { background: #ff00aa; box-shadow: inset 0 -5px 0 #dd0093; }
    .top.t-radical { background: #00aaff; box-shadow: inset 0 -5px 0 #0093dd; }
    .top.done { background: #88cc00; box-shadow: inset 0 -5px 0 #77b300; }
    .label { position: absolute; top: 10px; left: 14px; font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; opacity: .85; }
    .jp { font: 700 44px/1.15 "Noto Sans JP", "Hiragino Kaku Gothic ProN", "Hiragino Sans", sans-serif; text-shadow: 0 2px 0 rgba(0,0,0,.15); overflow-wrap: anywhere; }
    .quizzing .jp { font-size: 64px; padding: 6px 0; }
    .title { font-size: 21px; font-weight: 700; margin-top: 8px; }
    .quizzing .title { display: none; }
    .qtype { text-align: center; font-weight: 700; padding: 8px; font-size: 15px; background: var(--stripe); color: var(--stripe-ink); border-bottom: 1px solid var(--line); }
    .qtype.reading { background: #333; color: #fff; border-color: #222; }
    :host(.dark) .qtype.reading { background: #0e0e12; border-color: #000; }
    .qtype b { text-transform: capitalize; }
    .body { padding: 20px 24px 22px; text-align: center; }
    .body p.msg { margin: 0 0 16px; color: var(--body); }
    .answer { display: block; box-sizing: border-box; width: 100%; font: 22px/1.3 "Noto Sans JP", "Hiragino Sans", -apple-system, sans-serif; text-align: center;
      padding: 12px; border: 2px solid var(--line); border-radius: 6px; outline: none; background: var(--card); color: var(--ink); transition: background .15s; }
    .answer:focus { border-color: #0093dd; }
    .answer.correct { background: #88cc00; border-color: #77b300; color: #fff; }
    .answer.wrong { background: #ff0033; border-color: #dd002c; color: #fff; }
    .answer.shake { animation: shake .35s; }
    @keyframes shake { 20%, 60% { transform: translateX(-8px) } 40%, 80% { transform: translateX(8px) } }
    .note { min-height: 20px; margin: 10px 0 4px; font-size: 13px; color: var(--muted); }
    .reveal { text-align: left; margin: 12px 0 4px; padding: 10px 12px; background: var(--soft); border-radius: 6px; font-size: 13px; color: var(--body); }
    .reveal .want { font-size: 17px; font-weight: 700; color: var(--ink); font-family: "Noto Sans JP", "Hiragino Sans", -apple-system, sans-serif; }
    .reveal .tag { display: inline-block; font-size: 10px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; color: #fff; background: #aa00ff;
      padding: 3px 6px; border-radius: 3px; margin: 8px 6px 2px 0; }
    .reveal .rule { display: block; margin-top: 4px; }
    .dots { display: flex; gap: 6px; justify-content: center; flex-wrap: wrap; margin: 16px 0 8px; }
    .dot { width: 22px; height: 22px; border-radius: 4px; background: var(--dot); box-shadow: inset 0 -3px 0 rgba(0,0,0,.08); transition: background .3s; }
    .dot.on { background: #ff00aa; box-shadow: inset 0 -3px 0 #dd0093; }
    .count { font-size: 12px; font-weight: 700; color: var(--muted); margin-bottom: 16px; text-transform: uppercase; letter-spacing: .05em; }
    .go { all: unset; cursor: pointer; display: block; box-sizing: border-box; width: 100%; padding: 14px; border-radius: 6px; font-weight: 700; font-size: 16px;
      background: #0093dd; color: #fff; box-shadow: inset 0 -4px 0 rgba(0,0,0,.18); }
    .go:hover { background: #0085c8; }
    .links { margin-top: 14px; font-size: 12px; color: var(--faint); display: flex; justify-content: center; gap: 16px; flex-wrap: wrap; }
    .links button { all: unset; cursor: pointer; }
    .links button[disabled] { cursor: default; }
    .links button:not([disabled]):hover { color: var(--body); text-decoration: underline; }
    .hint { font-size: 12px; color: var(--faint); margin-top: 8px; }
    .play { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; margin-top: 10px; padding: 7px 12px; border-radius: 999px;
      background: var(--chip); color: var(--body); font-size: 13px; font-weight: 700; box-shadow: inset 0 -2px 0 rgba(0,0,0,.08); }
    .play:hover { background: var(--chip-hover); }
    .play.on { background: #aa00ff; color: #fff; box-shadow: inset 0 -2px 0 #9300dd; }
    [hidden] { display: none !important; }`;

  function build() {
    host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;';
    shadow = host.attachShadow({ mode: 'closed' });
    applyTheme();
    shadow.innerHTML = `<style>${CSS}</style><div class="back"><div class="card">
      <div class="top"><div class="label"></div><div class="jp">休憩</div><div class="title"></div></div>
      <div class="qtype" hidden></div>
      <div class="body">
        <p class="msg"></p>
        <div class="quiz" hidden>
          <input class="answer" autocomplete="off" autocapitalize="off" spellcheck="false">
          <div class="note"></div>
          <button class="play" hidden></button>
          <div class="reveal" hidden></div>
          <div class="hint"></div>
        </div>
        <div class="dots"></div><div class="count"></div>
        <button class="go"></button>
        <div class="links"><button class="alt" hidden></button><button class="skip"></button></div>
      </div></div></div>`;
    const card = $('.card');
    // Typing in our answer box must not trigger the page's own shortcuts (YouTube's "k", "f" …).
    for (const t of ['keydown', 'keypress', 'keyup']) card.addEventListener(t, (e) => e.stopPropagation());
    const openWK = () => window.open('https://www.wanikani.com/subjects/review', '_blank');
    $('.go').addEventListener('click', openWK);
    $('.alt').addEventListener('click', openWK);
    $('.skip').addEventListener('click', async (e) => {
      if (e.currentTarget.hasAttribute('disabled')) return;
      await send({ type: 'gateSkip' });
      remove();
    });
    const input = $('.answer');
    input.addEventListener('input', () => {
      if (!quiz || !quiz.cur || quiz.cur.q !== 'reading' || quiz.state !== 'ask') return;
      const v = toKana(input.value, false);
      if (v !== input.value) input.value = v;
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter(); } });
    $('.play').addEventListener('click', () => { if (quiz && quiz.cur) play(quiz.cur.item); input.focus(); });
    document.documentElement.appendChild(host);
    window.addEventListener('keydown', swallow, true);
    window.addEventListener('keypress', swallow, true);
    window.addEventListener('keyup', swallow, true);
    document.documentElement.style.setProperty('overflow', 'hidden', 'important');
    pauseMedia();
    mediaTimer = setInterval(() => { pauseMedia(); if (!host.isConnected) document.documentElement.appendChild(host); }, 1000);
    shownAt = Date.now();
    skipTimer = setInterval(updateSkip, 1000);
    startQuiz();
  }

  function updateSkip() {
    if (!shadow) return;
    const b = $('.skip');
    const left = SKIP_AFTER - Math.floor((Date.now() - shownAt) / 1000);
    if (left > 0) { b.setAttribute('disabled', ''); b.textContent = L({ en: `Skip this once (in ${left} s)`, da: `Spring over denne gang (om ${left} s)` }); }
    else { b.removeAttribute('disabled'); b.textContent = L({ en: 'Skip this once', da: 'Spring over denne gang' }); }
  }

  function show(res) {
    if (!host) build();
    if (!quiz || !quiz.on) {
      $('.title').textContent = L({ en: 'Review break', da: 'Review-pause' });
      $('.msg').textContent = L({
        en: `Do ${res.need} reviews on WaniKani, then this page opens again by itself.`,
        da: `Lav ${res.need} reviews på WaniKani, så åbner siden her igen af sig selv.`,
      });
    }
    const dots = $('.dots');
    dots.innerHTML = '';
    for (let i = 0; i < res.need; i++) { const d = document.createElement('div'); d.className = 'dot' + (i < res.done ? ' on' : ''); dots.appendChild(d); }
    $('.count').textContent = L({ en: `${res.done} of ${res.need} done`, da: `${res.done} af ${res.need} klaret` });
    $('.go').textContent = L({ en: 'Start reviews on WaniKani →', da: 'Start reviews på WaniKani →' });
    updateSkip();
  }

  // ── the reviews themselves ──
  async function startQuiz() {
    const res = await send({ type: 'quizStart' });
    if (!shadow) return;
    if (!res || !res.ok || !res.items || !res.items.length) {
      if (res && res.reason === 'perm') $('.hint').textContent = '';
      if (res && res.reason === 'perm') {
        $('.msg').insertAdjacentHTML('afterend', `<p class="hint">${L({
          en: 'Tip: with an API token that may submit reviews, you can do them right here. See "Review breaks" in WK Coach.',
          da: 'Tip: med et API-token der må indsende reviews, kan du lave dem lige her. Se "Review-pauser" i WK Coach.' })}</p>`);
      }
      return;
    }
    const questions = [];
    for (const it of res.items) {
      questions.push({ item: it, q: 'meaning' });
      if (it.reading) questions.push({ item: it, q: 'reading' });
    }
    // Shuffle, but never the same item twice in a row.
    for (let i = questions.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [questions[i], questions[j]] = [questions[j], questions[i]]; }
    quiz = { on: true, queue: questions, cur: null, state: 'ask', left: {}, wrong: {} };
    for (const it of res.items) quiz.left[it.a] = it.reading ? 2 : 1;
    $('.card').classList.add('quizzing');
    $('.msg').hidden = true;
    $('.go').hidden = true;
    $('.quiz').hidden = false;
    $('.qtype').hidden = false;
    const alt = $('.alt');
    alt.hidden = false;
    alt.textContent = L({ en: 'Open WaniKani instead', da: 'Åbn WaniKani i stedet' });
    $('.hint').textContent = L({ en: 'Enter to answer · Enter again for the next one', da: 'Enter for at svare · Enter igen for den næste' });
    next();
  }

  function next() {
    const input = $('.answer');
    quiz.cur = quiz.queue.shift() || null;
    quiz.state = 'ask';
    input.className = 'answer';
    input.value = '';
    input.readOnly = false;
    $('.note').textContent = '';
    $('.reveal').hidden = true;
    $('.play').hidden = true;
    if (!quiz.cur) { // all answered; the background finishes the break
      input.hidden = true;
      $('.qtype').hidden = true;
      $('.note').textContent = L({ en: 'Sending to WaniKani…', da: 'Sender til WaniKani…' });
      return;
    }
    const { item, q } = quiz.cur;
    const top = $('.top');
    top.className = 'top t-' + item.t;
    $('.jp').textContent = item.c;
    $('.label').textContent = item.t === 'kanji' ? 'Kanji' : item.t === 'radical' ? 'Radical' : 'Vocabulary';
    const qt = $('.qtype');
    qt.className = 'qtype' + (q === 'reading' ? ' reading' : '');
    const kind = item.t === 'kanji' ? L({ en: 'Kanji', da: 'Kanji' }) : item.t === 'radical' ? L({ en: 'Radical', da: 'Radikal' }) : L({ en: 'Vocabulary', da: 'Ord' });
    qt.innerHTML = `${kind} <b>${q === 'reading' ? L({ en: 'reading', da: 'læsning' }) : L({ en: 'meaning', da: 'betydning' })}</b>`;
    input.lang = q === 'reading' ? 'ja' : 'en';
    input.placeholder = q === 'reading' ? '答え' : L({ en: 'Your answer', da: 'Dit svar' });
    setTimeout(() => input.focus(), 30);
  }

  function play(item) {
    send({ type: 'playAudio', id: item.id });
    const b = $('.play');
    b.classList.add('on');
    setTimeout(() => b && b.classList.remove('on'), 1200);
  }

  function shake(msg) {
    const input = $('.answer');
    input.classList.remove('shake'); void input.offsetWidth; input.classList.add('shake');
    $('.note').textContent = msg || '';
  }

  async function onEnter() {
    if (!quiz || !quiz.cur || quiz.busy) return;
    if (quiz.state === 'shown') return next();
    const input = $('.answer');
    const { item, q } = quiz.cur;
    if (q === 'reading') input.value = toKana(input.value, true);
    if (!input.value.trim()) return shake();
    quiz.busy = true;
    const res = await send({ type: 'quizCheck', id: item.id, q, answer: input.value });
    quiz.busy = false;
    if (!res || res.result === 'retry') return shake(res && res.msg);
    quiz.state = 'shown';
    input.readOnly = true;
    // The word read aloud, like WaniKani does after the reading (kana-only words: after the meaning).
    const spoken = item.audio && (q === 'reading' || item.t === 'kana_vocabulary');
    if (spoken) {
      const b = $('.play');
      b.textContent = '🔊 ' + L({ en: 'Play again', da: 'Afspil igen' });
      b.hidden = false;
    }
    if (res.result === 'correct') {
      input.classList.add('correct');
      if (spoken) play(item);
      if (--quiz.left[item.a] === 0) submit(item);
    } else {
      input.classList.add('wrong');
      const w = quiz.wrong[item.a] || (quiz.wrong[item.a] = { im: 0, ir: 0 });
      if (q === 'meaning') w.im++; else w.ir++;
      // Asked again later, like on WaniKani.
      quiz.queue.splice(Math.min(quiz.queue.length, 2 + Math.floor(Math.random() * 3)), 0, quiz.cur);
      const r = $('.reveal');
      r.innerHTML = '';
      const want = document.createElement('div');
      want.className = 'want';
      want.textContent = res.expected || '';
      r.appendChild(want);
      if (res.hint) {
        const tag = document.createElement('span'); tag.className = 'tag'; tag.textContent = res.hint.label;
        const t = document.createElement('b'); t.textContent = res.hint.title;
        const rule = document.createElement('span'); rule.className = 'rule'; rule.textContent = res.hint.rule || '';
        r.append(tag, t, rule);
      }
      r.hidden = false;
    }
  }

  async function submit(item) {
    const w = quiz.wrong[item.a] || { im: 0, ir: 0 };
    const res = await send({ type: 'quizSubmit', a: item.a, c: item.c, im: w.im, ir: w.ir });
    if (res && res.ok) return;
    if (!shadow) return;
    if (res && res.perm) {
      // The token may not submit after all: fall back to WaniKani in a tab.
      quiz.on = false;
      $('.card').classList.remove('quizzing');
      $('.quiz').hidden = true; $('.qtype').hidden = true;
      $('.top').className = 'top'; $('.jp').textContent = '休憩'; $('.label').textContent = '';
      $('.msg').hidden = false; $('.go').hidden = false; $('.alt').hidden = true;
      $('.msg').textContent = L({
        en: 'Your API token may not submit reviews, so do them on WaniKani instead.',
        da: 'Dit API-token må ikke indsende reviews, så lav dem på WaniKani i stedet.' });
      return;
    }
    $('.note').textContent = (res && res.error) || L({ en: 'Could not send it to WaniKani.', da: 'Kunne ikke sende det til WaniKani.' });
    setTimeout(() => quiz && submit(item), 4000);
  }

  function remove() {
    if (!host) return;
    clearInterval(mediaTimer); clearInterval(skipTimer);
    window.removeEventListener('keydown', swallow, true);
    window.removeEventListener('keypress', swallow, true);
    window.removeEventListener('keyup', swallow, true);
    document.documentElement.style.removeProperty('overflow');
    host.remove();
    host = shadow = quiz = null;
  }

  // The reviews are done: a short "well done", then the page is back.
  function finish() {
    if (!shadow) return remove();
    clearInterval(skipTimer);
    $('.card').classList.remove('quizzing');
    $('.top').className = 'top done';
    $('.label').textContent = '';
    $('.jp').textContent = 'よくできました';
    $('.title').textContent = L({ en: 'Nice work!', da: 'Godt klaret!' });
    $('.msg').hidden = false;
    $('.msg').textContent = L({ en: 'Back to what you were doing.', da: 'Tilbage til det du lavede.' });
    shadow.querySelectorAll('.dot').forEach((d) => d.classList.add('on'));
    for (const sel of ['.count', '.go', '.links', '.quiz', '.qtype', '.hint']) { const el = $(sel); if (el) el.hidden = true; }
    shadow.querySelectorAll('p.hint').forEach((p) => p.remove());
    setTimeout(remove, 1600);
  }

  chrome.storage.onChanged.addListener((c) => { if (c.gate) check(); if (c.settings) loadTheme(); });
  document.addEventListener('visibilitychange', check);
  setInterval(check, 60e3);
  check();
})();
