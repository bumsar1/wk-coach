/* Review break: runs on other websites (only when turned on in the overview).
 * Now and then the background decides it's time; then this covers the page until
 * the user has done the asked number of reviews on WaniKani in another tab. */
(() => {
  'use strict';
  if (window.__wkCoachGate) return;
  window.__wkCoachGate = true;
  if (window.top !== window) return;

  const L = (o) => WKL.L(o);
  const SKIP_AFTER = 60; // seconds before "skip this once" can be clicked
  let host = null, shadow = null, mediaTimer = null, skipTimer = null, shownAt = 0, last = null;

  const send = (msg) => chrome.runtime.sendMessage(msg).catch(() => null);

  async function check() {
    if (document.hidden) return;
    const res = await send({ type: 'gateCheck', host: location.hostname });
    if (!res) return;
    if (res.lang) WKL.set(res.lang);
    if (res.block) show(res);
    else if (host) { if (res.finished) finish(); else remove(); }
  }

  // Keys typed while the screen is up must not reach the page underneath.
  function swallow(e) {
    if (!host) return;
    if (e.composedPath && e.composedPath().includes(host)) return;
    e.stopImmediatePropagation();
    e.preventDefault();
  }

  function pauseMedia() { document.querySelectorAll('video, audio').forEach((m) => { try { m.pause(); } catch (e) {} }); }

  function build() {
    host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;';
    shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `<style>
      :host { all: initial; }
      .back { position: fixed; inset: 0; background: rgba(20,20,28,.72); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
        display: grid; place-items: center; padding: 20px; animation: fade .25s ease-out;
        font: 15px/1.5 "Ubuntu", -apple-system, BlinkMacSystemFont, "Helvetica Neue", "Segoe UI", sans-serif; color: #333; }
      @keyframes fade { from { opacity: 0 } }
      .card { width: min(460px, 100%); background: #fff; border-radius: 10px; overflow: hidden; box-shadow: 0 20px 60px rgba(0,0,0,.4);
        animation: pop .3s cubic-bezier(.2,1.3,.5,1); }
      @keyframes pop { from { transform: scale(.92); opacity: 0 } }
      .top { background: #aa00ff; color: #fff; box-shadow: inset 0 -5px 0 #9300dd; text-align: center; padding: 26px 20px 24px; }
      .top.done { background: #88cc00; box-shadow: inset 0 -5px 0 #77b300; }
      .jp { font: 700 44px/1.1 "Noto Sans JP", "Hiragino Kaku Gothic ProN", "Hiragino Sans", sans-serif; text-shadow: 0 2px 0 rgba(0,0,0,.15); }
      .title { font-size: 21px; font-weight: 700; margin-top: 8px; }
      .body { padding: 20px 24px 22px; text-align: center; }
      .body p { margin: 0 0 16px; color: #555; }
      .dots { display: flex; gap: 6px; justify-content: center; flex-wrap: wrap; margin: 0 0 8px; }
      .dot { width: 26px; height: 26px; border-radius: 4px; background: #eee; box-shadow: inset 0 -3px 0 rgba(0,0,0,.08); transition: background .3s; }
      .dot.on { background: #ff00aa; box-shadow: inset 0 -3px 0 #dd0093; }
      .count { font-size: 13px; font-weight: 700; color: #777; margin-bottom: 18px; text-transform: uppercase; letter-spacing: .05em; }
      .go { all: unset; cursor: pointer; display: block; box-sizing: border-box; width: 100%; padding: 14px; border-radius: 6px; font-weight: 700; font-size: 16px;
        background: #0093dd; color: #fff; box-shadow: inset 0 -4px 0 rgba(0,0,0,.18); }
      .go:hover { background: #0085c8; }
      .skip { all: unset; cursor: pointer; display: inline-block; margin-top: 14px; font-size: 12px; color: #999; }
      .skip[disabled] { cursor: default; }
      .skip:not([disabled]):hover { color: #555; text-decoration: underline; }
    </style><div class="back"><div class="card"><div class="top"><div class="jp">休憩</div><div class="title"></div></div>
      <div class="body"><p class="msg"></p><div class="dots"></div><div class="count"></div>
      <button class="go"></button><button class="skip"></button></div></div></div>`;
    shadow.querySelector('.go').addEventListener('click', () => window.open('https://www.wanikani.com/subjects/review', '_blank'));
    shadow.querySelector('.skip').addEventListener('click', async (e) => {
      if (e.currentTarget.hasAttribute('disabled')) return;
      await send({ type: 'gateSkip' });
      remove();
    });
    document.documentElement.appendChild(host);
    window.addEventListener('keydown', swallow, true);
    window.addEventListener('keypress', swallow, true);
    window.addEventListener('keyup', swallow, true);
    document.documentElement.style.setProperty('overflow', 'hidden', 'important');
    pauseMedia();
    mediaTimer = setInterval(() => { pauseMedia(); if (!host.isConnected) document.documentElement.appendChild(host); }, 1000);
    shownAt = Date.now();
    skipTimer = setInterval(updateSkip, 1000);
  }

  function updateSkip() {
    if (!shadow) return;
    const b = shadow.querySelector('.skip');
    const left = SKIP_AFTER - Math.floor((Date.now() - shownAt) / 1000);
    if (left > 0) { b.setAttribute('disabled', ''); b.textContent = L({ en: `Skip this once (in ${left} s)`, da: `Spring over denne gang (om ${left} s)` }); }
    else { b.removeAttribute('disabled'); b.textContent = L({ en: 'Skip this once', da: 'Spring over denne gang' }); }
  }

  function show(res) {
    if (!host) build();
    last = res;
    const s = shadow;
    s.querySelector('.top').classList.remove('done');
    s.querySelector('.title').textContent = L({ en: 'Review break', da: 'Review-pause' });
    s.querySelector('.msg').textContent = L({
      en: `Do ${res.need} reviews on WaniKani, then this page opens again by itself.`,
      da: `Lav ${res.need} reviews på WaniKani, så åbner siden her igen af sig selv.`,
    });
    const dots = s.querySelector('.dots');
    dots.innerHTML = '';
    for (let i = 0; i < res.need; i++) { const d = document.createElement('div'); d.className = 'dot' + (i < res.done ? ' on' : ''); dots.appendChild(d); }
    s.querySelector('.count').textContent = L({ en: `${res.done} of ${res.need} done`, da: `${res.done} af ${res.need} klaret` });
    s.querySelector('.go').textContent = L({ en: 'Start reviews →', da: 'Start reviews →' });
    updateSkip();
  }

  function remove() {
    if (!host) return;
    clearInterval(mediaTimer); clearInterval(skipTimer);
    window.removeEventListener('keydown', swallow, true);
    window.removeEventListener('keypress', swallow, true);
    window.removeEventListener('keyup', swallow, true);
    document.documentElement.style.removeProperty('overflow');
    host.remove();
    host = shadow = last = null;
  }

  // The reviews are done: a short "well done", then the page is back.
  function finish() {
    if (!shadow) return remove();
    const s = shadow;
    clearInterval(skipTimer);
    s.querySelector('.top').classList.add('done');
    s.querySelector('.jp').textContent = 'よくできました';
    s.querySelector('.title').textContent = L({ en: 'Nice work!', da: 'Godt klaret!' });
    s.querySelector('.msg').textContent = L({ en: 'Back to what you were doing.', da: 'Tilbage til det du lavede.' });
    s.querySelectorAll('.dot').forEach((d) => d.classList.add('on'));
    s.querySelector('.count').textContent = '';
    s.querySelector('.go').style.display = 'none';
    s.querySelector('.skip').style.display = 'none';
    setTimeout(remove, 1600);
  }

  chrome.storage.onChanged.addListener((c) => { if (c.gate) check(); });
  document.addEventListener('visibilitychange', check);
  setInterval(check, 60e3);
  check();
})();
