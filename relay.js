/* Runs in the page's own world, where WaniKani's review code lives.
 * WaniKani fires an internal, undocumented `didAnswerQuestion` event after each
 * answer. We copy what we need into a plain object and post it to content.js
 * (which runs in the extension's isolated world and cannot read the event).
 * If the event ever changes shape or disappears, a DOM watcher on the answer
 * box's "correct" attribute is the fallback. */
(() => {
  if (window.__wkFejlcoachRelay) return;
  window.__wkFejlcoachRelay = true;
  const TAG = 'wk-fejlcoach';
  let lastEventAt = 0, lastEventChars = '';

  const $ = (sel) => document.querySelector(sel);
  const input = () => $('#user-response') || $('input[name="user-response"]') || $('.quiz-input__input');
  const headerChars = () => ($('.character-header__characters')?.textContent || '').trim();

  function guessQuestionType() {
    const el = input();
    if (el && (el.getAttribute('lang') === 'ja' || el.dataset.questionType === 'reading')) return 'reading';
    const label = ($('.quiz-input__question-type')?.textContent || $('[data-quiz-input-target="questionType"]')?.textContent || '').toLowerCase();
    if (label.includes('reading')) return 'reading';
    if (label.includes('meaning')) return 'meaning';
    return el && el.dataset.questionType === 'meaning' ? 'meaning' : null;
  }

  const strings = (arr, ...fields) => (Array.isArray(arr) ? arr : [])
    .map((x) => (typeof x === 'string' ? x : fields.map((f) => x && x[f]).find((v) => typeof v === 'string')))
    .filter(Boolean);

  function subjectFrom(subj) {
    subj = subj || {};
    const type = String(subj.type || subj.subject_category || '').replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase() || null;
    return {
      id: typeof subj.id === 'number' ? subj.id : Number(subj.id) || null,
      characters: (typeof subj.characters === 'string' && subj.characters) || headerChars(),
      type,
      meanings: strings(subj.meanings, 'text', 'meaning'),
      readings: [
        ...strings(subj.readings, 'reading', 'text'),
        ...strings(subj.onyomi), ...strings(subj.kunyomi), ...strings(subj.nanori),
      ],
    };
  }

  const post = (msg) => window.postMessage(Object.assign({ source: TAG }, msg), location.origin);

  window.addEventListener('didAnswerQuestion', (e) => {
    try {
      const d = e.detail || {};
      const res = d.results || {};
      let action = res.action || null;
      if (!action && typeof res.passed === 'boolean') action = res.passed ? 'pass' : 'fail';
      lastEventAt = Date.now();
      const subject = subjectFrom(d.subjectWithStats && d.subjectWithStats.subject || d.subject);
      lastEventChars = subject.characters;
      post({
        kind: 'answer', via: 'event', action,
        questionType: d.questionType || guessQuestionType(),
        answer: (input() && input().value) || d.answer || d.userResponse || '',
        subject,
        page: location.pathname,
      });
    } catch (err) { console.warn('[WK Fejlcoach] could not read answer event', err); }
  });

  window.addEventListener('willShowNextQuestion', () => post({ kind: 'next' }));

  // Fallback: the answer box gets correct="false" when an answer is marked wrong.
  const seen = new WeakMap();
  const observer = new MutationObserver((muts) => {
    for (const m of muts) {
      const el = m.target;
      if (m.attributeName !== 'correct' || !(el instanceof Element)) continue;
      const v = el.getAttribute('correct');
      if (seen.get(el) === v) continue;
      seen.set(el, v);
      if (v === 'false') {
        const snap = { answer: (input() && input().value) || '', questionType: guessQuestionType(), chars: headerChars() };
        setTimeout(() => {
          if (Date.now() - lastEventAt < 1500 && lastEventChars === snap.chars) return; // the real event already handled it
          post({
            kind: 'answer', via: 'dom', action: 'fail', questionType: snap.questionType, answer: snap.answer,
            subject: { id: null, characters: snap.chars, type: null, meanings: [], readings: [] },
            page: location.pathname,
          });
        }, 400);
      } else if (v === null) post({ kind: 'next' });
    }
  });
  const start = () => observer.observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['correct'] });
  if (document.documentElement) start(); else document.addEventListener('DOMContentLoaded', start);
})();
