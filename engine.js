/* WK Fejlcoach — analysis engine.
 *
 * Pure functions, no browser APIs: runs in the service worker, the overview
 * page and under node (tests). Works on "slim" subjects:
 *   { id, t: 'kanji'|'vocabulary'|'kana_vocabulary'|'radical', c, lv,
 *     m: [accepted meanings], pm: primary meaning,
 *     r: [{ r: reading, p: primary, k: 'onyomi'|'kunyomi'|'nanori'|null }],
 *     pos: [parts of speech], vs: [visually similar ids], cs: [component ids] }
 */
(function (root) {
  'use strict';

  // Text in the user's language: L({ en: '…', da: '…' }). The language lives in WKL (i18n.js).
  const L = (o) => { const lang = (root.WKL && root.WKL.lang) || 'en'; return o[lang] != null ? o[lang] : o.en; };

  // ───────────────────────── kana helpers ─────────────────────────

  const VOWEL = {};
  [
    ['a', 'あかさたなはまやらわがざだばぱぁゃゎ'],
    ['i', 'いきしちにひみりぎじぢびぴぃ'],
    ['u', 'うくすつぬふむゆるぐずづぶぷぅゅ'],
    ['e', 'えけせてねへめれげぜでべぺぇ'],
    ['o', 'おこそとのほもよろをごぞどぼぽぉょ'],
  ].forEach(([v, s]) => { for (const ch of s) VOWEL[ch] = v; });

  const VOICED = 'がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ';
  const PLAIN = 'かきくけこさしすせそたちつてとはひふへほはひふへほ';
  const SMALL = 'ぁぃぅぇぉゃゅょゎ';
  const BIG = 'あいうえおやゆよわ';

  const toHira = (s) => String(s || '').replace(/[ァ-ヶ]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60));
  const kanaOnly = (s) => toHira(s).replace(/[^ぁ-ゖー]/g, '');
  const devoice = (s) => [...s].map((ch) => {
    const i = VOICED.indexOf(ch); return i < 0 ? ch : PLAIN[i];
  }).join('');
  const voiceFirst = (s) => {
    const i = PLAIN.indexOf(s[0]);
    if (i < 0) return [];
    const out = [VOICED[i] + s.slice(1)];
    if (i >= 15) out.push(VOICED[i - 5] + s.slice(1)); // は→ぱ as well as ば
    return out;
  };
  const bigKana = (s) => [...s].map((ch) => {
    const i = SMALL.indexOf(ch); return i < 0 ? ch : BIG[i];
  }).join('');
  const LONG = { o: 'うお', u: 'う', e: 'いえ', a: 'あ', i: 'い' };
  const collapseLong = (s) => {
    let out = '';
    for (const ch of s.replace(/ー/g, '')) {
      const prev = out[out.length - 1];
      const v = VOWEL[prev];
      if (v && LONG[v] && LONG[v].includes(ch)) continue;
      out += ch;
    }
    return out;
  };

  const isKanji = (ch) => /[㐀-䶿一-鿿々〆]/.test(ch);
  const hasKanji = (s) => [...String(s || '')].some(isKanji);
  const kanjiOf = (s) => [...String(s || '')].filter((ch) => isKanji(ch) && ch !== '々');
  const skeleton = (s) => kanjiOf(s).join('');
  const hasKana = (s) => /[ぁ-ゖァ-ヶ]/.test(String(s || ''));

  function commonPrefix(a, b) {
    let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i;
  }

  function lev(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length;
    if (!m || !n) return m || n;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[n];
  }

  // ───────────────────────── meanings ─────────────────────────

  const normMeaning = (s) => String(s || '').toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  // Several spellings of one answer, so "mix", "to mix" and "to mix something" meet.
  function meaningKeys(s) {
    const n = normMeaning(s);
    if (!n) return [];
    const keys = new Set([n]);
    const noTo = n.replace(/^to (be )?/, '');
    keys.add(noTo);
    keys.add(noTo.replace(/ (something|someone|somebody|oneself)$/, ''));
    return [...keys].filter(Boolean);
  }

  // ───────────────────────── index ─────────────────────────

  function buildIndex(subjects) {
    const idx = {
      byId: new Map(), kanjiByChar: new Map(), vocabByChars: new Map(),
      bySkeleton: new Map(), byKanji: new Map(), meaning: new Map(), reading: new Map(),
      size: 0,
    };
    const push = (map, k, v) => { if (!k) return; let a = map.get(k); if (!a) map.set(k, a = []); a.push(v); };
    for (const s of subjects || []) {
      if (!s || s.id == null) continue;
      idx.byId.set(s.id, s); idx.size++;
      if (s.t === 'radical') continue;
      if (s.t === 'kanji') idx.kanjiByChar.set(s.c, s);
      else {
        push(idx.vocabByChars, s.c, s);
        if (hasKanji(s.c) && hasKana(s.c)) push(idx.bySkeleton, skeleton(s.c), s);
        for (const k of new Set(kanjiOf(s.c))) push(idx.byKanji, k, s);
      }
      for (const m of s.m || []) for (const k of meaningKeys(m)) push(idx.meaning, k, s.id);
      for (const r of s.r || []) push(idx.reading, kanaOnly(r.r), s.id);
    }
    return idx;
  }

  const get = (idx, id) => (idx && idx.byId.get(id)) || null;
  const primaryReading = (s) => {
    if (!s || !s.r || !s.r.length) return '';
    return (s.r.find((r) => r.p) || s.r[0]).r;
  };
  const primaryMeaning = (s) => (s && (s.pm || (s.m || [])[0])) || '';

  // ───────────────────────── verbs & transitivity ─────────────────────────

  function isVerb(s) {
    if (!s || s.t === 'kanji' || s.t === 'radical') return false;
    if (s.pos && s.pos.length) return s.pos.some((p) => /verb/i.test(p) && !/suru/i.test(p));
    const r = primaryReading(s);
    return /^to /i.test(primaryMeaning(s)) && VOWEL[r[r.length - 1]] === 'u' && !/する$/.test(s.c);
  }

  function transitivity(s) {
    const pos = (s.pos || []).map((p) => p.toLowerCase());
    const tr = pos.includes('transitive verb');
    const intr = pos.includes('intransitive verb');
    if (tr && !intr) return 'tr';
    if (intr && !tr) return 'intr';
    if (tr && intr) return 'both';
    const r = primaryReading(s);
    if (r.endsWith('す')) return 'tr';
    if (r.length >= 2 && r.endsWith('る') && VOWEL[r[r.length - 2]] === 'a') return 'intr';
    const pm = primaryMeaning(s).toLowerCase();
    if (/ something\b|\bsomeone\b/.test(pm)) return 'tr';
    if (/^to be /.test(pm) || /\bintransitive\b/.test(pm)) return 'intr';
    return null;
  }

  // Verbs that share kanji with this one but end differently (交じる → 交ぜる, 交わる, 交える).
  function okuriganaSiblings(s, idx) {
    if (!s || !hasKanji(s.c) || !hasKana(s.c)) return [];
    return (idx.bySkeleton.get(skeleton(s.c)) || []).filter((o) => o.id !== s.id);
  }

  // The transitive/intransitive partners of a verb.
  function transitivityPartners(s, idx) {
    if (!isVerb(s)) return [];
    const mine = transitivity(s);
    const r = primaryReading(s);
    return okuriganaSiblings(s, idx).filter((o) => {
      if (!isVerb(o)) return false;
      const theirs = transitivity(o);
      if (commonPrefix(r, primaryReading(o)) < 1) return false;
      if (!mine || !theirs || mine === 'both' || theirs === 'both') return mine !== theirs || !mine;
      return mine !== theirs;
    });
  }

  // Which rule explains this particular pair.
  function pairRule(intr, tr) {
    const ri = primaryReading(intr), rt = primaryReading(tr);
    const p = commonPrefix(ri, rt);
    const si = ri.slice(p), st = rt.slice(p);
    const vowelBeforeRu = (x) => (x.length >= 2 && x.endsWith('る') ? VOWEL[x[x.length - 2]] : null);
    if (si.endsWith('じる') && st.endsWith('ぜる')) {
      return L({
        en: '～じる / ～ぜる: the ぜる form is transitive (you mix something), the じる form is intransitive (something gets mixed). Same pattern: 混じる / 混ぜる.',
        da: '～じる / ～ぜる: ぜる-formen er transitiv (du blander noget), じる-formen er intransitiv (noget bliver blandet). Samme mønster: 混じる / 混ぜる.',
      });
    }
    if (vowelBeforeRu(si) === 'a') {
      return L({
        en: `～aる is always intransitive (上がる, 閉まる, 始まる, 変わる). So ${intr.c} is intransitive and ${tr.c} is transitive.`,
        da: `～aる er altid intransitiv (上がる, 閉まる, 始まる, 変わる). Derfor er ${intr.c} intransitiv og ${tr.c} transitiv.`,
      });
    }
    if (st.endsWith('す')) {
      return L({
        en: `Verbs ending in ～す are (almost) always transitive — someone does something to something (起こす, 落とす, 返す, 冷やす). So ${tr.c} is transitive.`,
        da: `Verber på ～す er (næsten) altid transitive — nogen gør noget ved noget (起こす, 落とす, 返す, 冷やす). Derfor er ${tr.c} transitiv.`,
      });
    }
    if (vowelBeforeRu(si) === 'e' && vowelBeforeRu(st) !== 'e') {
      return L({
        en: `Here the ～eる form is the intransitive one — it happens by itself (割れる, 切れる, 売れる, 焼ける, 抜ける). ${tr.c} is the transitive one.`,
        da: `Her er det ～eる-formen der er intransitiv — det sker af sig selv (割れる, 切れる, 売れる, 焼ける, 抜ける). ${tr.c} er den transitive.`,
      });
    }
    if (vowelBeforeRu(st) === 'e' && vowelBeforeRu(si) !== 'e') {
      return L({
        en: `u → eる: here the ～eる form is transitive (開く→開ける, 付く→付ける, 立つ→立てる). ${intr.c} is the intransitive one.`,
        da: `u → eる: her er ～eる-formen transitiv (開く→開ける, 付く→付ける, 立つ→立てる). ${intr.c} er den intransitive.`,
      });
    }
    return L({ en: 'No fixed ending here — learn them as a pair.', da: 'Ingen fast endelse her — lær parret som par.' });
  }

  /* A step-by-step "what is right" guide for a transitive/intransitive mix-up.
   * s = the item you were asked, p = its partner. */
  function pairGuide(s, p, q, answer, mixedUp) {
    const ts = transitivity(s), tp = transitivity(p);
    const intr = ts === 'tr' || tp === 'intr' ? p : s;
    const tr = intr === s ? p : s;
    const side = (x, t) => ({
      c: x.c, r: primaryReading(x), m: primaryMeaning(x), t,
      who: t === 'tr' ? L({ en: 'someone does it to something', da: 'nogen gør det ved noget' }) : L({ en: 'it happens by itself', da: 'det sker af sig selv' }),
      particle: t === 'tr' ? 'を' : 'が',
      example: t === 'tr' ? `（何か）を${x.c}` : `（何か）が${x.c}`,
      asked: x.id === s.id,
    });
    const me = side(s, intr === s ? 'intr' : 'tr');
    return {
      q, answer: answer || '', mixedUp,
      right: q === 'reading' ? primaryReading(s) : primaryMeaning(s),
      asked: me, other: side(p, intr === p ? 'intr' : 'tr'),
      rule: pairRule(intr, tr),
      wkTip: me.t === 'tr'
        ? L({
          en: `${s.c} is transitive, so WaniKani's meaning is often "… Something". Answer without "something" and it can look like the partner's meaning.`,
          da: `${s.c} er transitiv, så WaniKani's betydning er tit "… Something". Svarer du uden "something", kan det ligne partnerens betydning.`,
        })
        : L({
          en: `${s.c} is intransitive, so WaniKani's meaning is often "To Be …". Answer with "… something" and you've given the partner's meaning.`,
          da: `${s.c} er intransitiv, så WaniKani's betydning er tit "To Be …". Svarer du med "… something", er det partnerens betydning.`,
        }),
    };
  }

  const TRANS_RULE = () => L({
    en: 'Ask yourself: does SOMEONE do it TO SOMETHING (を)? → transitive (他動詞). Does it happen by itself (が)? → intransitive (自動詞). WaniKani often writes "… Something" for the transitive one and "To Be …" for the intransitive one.',
    da: 'Spørg dig selv: gør NOGEN det ved NOGET (を)? → transitiv (他動詞). Sker det af sig selv (が)? → intransitiv (自動詞). WaniKani skriver ofte "… Something" om den transitive og "To Be …" om den intransitive.',
  });

  // ───────────────────────── look-alike kanji ─────────────────────────

  function kanjiLookalike(a, b, idx) {
    if (!a || !b || a.id === b.id || a.t !== 'kanji' || b.t !== 'kanji') return false;
    if ((a.vs || []).includes(b.id) || (b.vs || []).includes(a.id)) return true;
    const ca = a.cs || [], cb = b.cs || [];
    if (!ca.length || !cb.length) return false;
    const shared = ca.filter((x) => cb.includes(x)).length;
    return shared >= 2 || (shared >= 1 && Math.max(ca.length, cb.length) <= 2);
  }

  // Vocab A and B differ in exactly one kanji, and those two kanji look alike → [ka, kb].
  function lookalikeKanjiPair(a, b, idx) {
    if (!a || !b) return null;
    if (a.t === 'kanji' && b.t === 'kanji') return kanjiLookalike(a, b, idx) ? [a.c, b.c] : null;
    const ca = [...a.c], cb = [...b.c];
    if (ca.length !== cb.length) return null;
    const diff = [];
    for (let i = 0; i < ca.length; i++) if (ca[i] !== cb[i]) diff.push(i);
    if (diff.length !== 1) return null;
    const ka = idx.kanjiByChar.get(ca[diff[0]]), kb = idx.kanjiByChar.get(cb[diff[0]]);
    return kanjiLookalike(ka, kb, idx) ? [ka.c, kb.c] : null;
  }

  // All kanji that look like this one (WaniKani's own list + shared parts).
  function lookalikesOf(k, idx) {
    if (!k || k.t !== 'kanji') return [];
    const out = new Map();
    for (const id of k.vs || []) { const o = get(idx, id); if (o) out.set(o.id, o); }
    return [...out.values()];
  }

  // ───────────────────────── on'yomi / kun'yomi ─────────────────────────

  // Splits a reading over the kanji of a word: 'on', 'kun', 'mixed', or null when it can't.
  function readingStyle(chars, reading, idx) {
    const toks = [...chars].map((ch) => (isKanji(ch) ? { k: ch } : { lit: kanaOnly(ch) }));
    const target = kanaOnly(reading);
    let usable = false;
    const options = toks.map((tok, i) => {
      if (tok.lit !== undefined) return [{ s: tok.lit, type: null, score: 0 }];
      const ch = tok.k === '々' && i > 0 ? toks[i - 1].k : tok.k;
      const kj = idx.kanjiByChar.get(ch);
      if (!kj) return null;
      const opts = [];
      for (const rd of kj.r || []) {
        if (rd.k !== 'onyomi' && rd.k !== 'kunyomi') continue;
        usable = true;
        const type = rd.k === 'onyomi' ? 'on' : 'kun';
        const base = kanaOnly(rd.r);
        if (!base) continue;
        const forms = new Set([base, ...voiceFirst(base)]);
        if (base.length > 1 && 'つくちき'.includes(base[base.length - 1])) {
          for (const f of [...forms]) forms.add(f.slice(0, -1) + 'っ');
        }
        for (const f of forms) opts.push({ s: f, type, score: 2 });
        if (type === 'kun') for (let n = 1; n < base.length; n++) opts.push({ s: base.slice(0, n), type, score: 1 });
      }
      return opts;
    });
    if (!usable || options.some((o) => o === null)) return undefined; // not enough data to say
    // DP: best[pos][tok] = { score, types }
    const memo = new Map();
    const walk = (ti, pos) => {
      if (ti === toks.length) return pos === target.length ? { score: 0, types: [] } : null;
      const key = ti + ':' + pos;
      if (memo.has(key)) return memo.get(key);
      let best = null;
      for (const o of options[ti]) {
        if (!target.startsWith(o.s, pos)) continue;
        const rest = walk(ti + 1, pos + o.s.length);
        if (!rest) continue;
        const sc = rest.score + o.score;
        if (!best || sc > best.score) best = { score: sc, types: o.type ? [o.type, ...rest.types] : rest.types };
      }
      memo.set(key, best);
      return best;
    };
    const res = walk(0, 0);
    if (!res) return null;
    const set = new Set(res.types);
    return set.size === 1 ? [...set][0] : 'mixed';
  }

  const ONKUN_RULE = () => L({
    en: 'Rule of thumb: kanji + hiragana (okurigana), or a kanji on its own → usually kun\'yomi (the Japanese reading). Two or more kanji together (熟語) → usually on\'yomi (the Chinese reading).',
    da: 'Tommelfingerregel: kanji + hiragana (okurigana), eller ét kanji alene → oftest kun\'yomi (den japanske læsning). To eller flere kanji sammen (熟語) → oftest on\'yomi (den kinesiske læsning).',
  });

  // ───────────────────────── reading slips ─────────────────────────

  function readingSlip(answer, correct, subject) {
    const a = kanaOnly(answer), c = kanaOnly(correct);
    if (!a || !c || a === c) return null;
    const startsWithNumber = /^[一二三四五六七八九十百千何]/.test(subject.c || '');
    const body = L({ en: `Correct: ${c}. You wrote: ${a}.`, da: `Rigtigt: ${c}. Du skrev: ${a}.` });
    const fullForSmall = [...c].some((ch, i) => ch === 'っ' &&
      'くつちき'.split('').some((f) => c.slice(0, i) + f + c.slice(i + 1) === a));
    if (fullForSmall || a.replace(/っ/g, '') === c.replace(/っ/g, '')) {
      return {
        key: 'read:gem',
        title: c.includes('っ') ? L({ en: 'You missed a small っ', da: 'Du glemte et lille っ' }) : L({ en: 'There is no small っ here', da: 'Der skal ikke være et lille っ' }),
        body,
        rule: startsWithNumber
          ? L({ en: 'Number + counter: 一, 六, 八, 十 and 百 often get a small っ before k/s/t/p (一回 いっかい, 六本 ろっぽん, 八個 はっこ).', da: 'Tal + tæller: 一, 六, 八, 十 og 百 får tit lille っ foran k/s/t/p (一回 いっかい, 六本 ろっぽん, 八個 はっこ).' })
          : L({ en: 'When an on\'yomi ending in く/つ/ち/き meets a k/s/t/p sound, it often becomes a small っ (学校 がっこう, 結果 けっか, 出発 しゅっぱつ).', da: 'Når en on\'yomi på く/つ/ち/き møder en lyd på k/s/t/p, bliver den tit til lille っ (学校 がっこう, 結果 けっか, 出発 しゅっぱつ).' }),
      };
    }
    if (devoice(a) === devoice(c)) {
      const at = [...a].findIndex((ch, i) => ch !== c[i]);
      return {
        key: 'read:dak',
        title: at > 0 ? L({ en: 'Rendaku (゛) — the sound gets voiced', da: 'Rendaku (゛) — lyden bliver stemt' }) : L({ en: 'Wrong ゛/゜', da: 'Forkert ゛/゜' }),
        body,
        rule: at > 0
          ? L({ en: 'Rendaku: in compounds the first sound of the second part is often voiced (人々 ひとびと, 手紙 てがみ, 三本 さんぼん). Mostly in kun\'yomi words; rare if the second part already has ゛.', da: 'Rendaku: i sammensatte ord bliver første lyd i andet led tit stemt (人々 ひとびと, 手紙 てがみ, 三本 さんぼん). Især kun\'yomi-ord; sjældent hvis andet led allerede har ゛.' })
          : L({ en: 'Check ゛ and ゜ — か/が, は/ば/ぱ change the word.', da: 'Tjek ゛ og ゜ — か/が, は/ば/ぱ skifter betydning.' }),
      };
    }
    if (bigKana(a) === bigKana(c)) {
      return {
        key: 'read:small', title: L({ en: 'Small ゃ/ゅ/ょ', da: 'Lille ゃ/ゅ/ょ' }), body,
        rule: L({ en: 'きょ is one syllable (kyo), きよ is two (ki-yo). Type "kyo" to get the small ょ.', da: 'きょ er én stavelse (kyo), きよ er to (ki-yo). Skriv "kyo" for at få det lille ょ.' }),
      };
    }
    if (collapseLong(a) === collapseLong(c)) {
      return {
        key: 'read:long',
        title: c.length > a.length ? L({ en: 'Missing a long vowel', da: 'Lang vokal mangler' }) : L({ en: 'The vowel should be short', da: 'Vokalen skal være kort' }),
        body,
        rule: L({ en: 'Long vowels change the word (おばさん ≠ おばあさん). On\'yomi often end in う/い: こう, しょう, せい, きゅう. Kun\'yomi are more often short.', da: 'Lange vokaler ændrer ordet (おばさん ≠ おばあさん). On\'yomi ender tit på う/い: こう, しょう, せい, きゅう. Kun\'yomi er oftere korte.' }),
      };
    }
    if (a.replace(/ん/g, '') === c.replace(/ん/g, '')) {
      return { key: 'read:n', title: L({ en: 'One ん too many or too few', da: 'Et ん for meget eller for lidt' }), body, rule: L({ en: 'Type "nn" for ん before a vowel (けんい = ke-n-i).', da: 'Skriv "nn" for ん før en vokal (けんい = ke-n-i).' }) };
    }
    return null;
  }

  // ───────────────────────── suffix / prefix tips ─────────────────────────

  const TIPS = [
    { end: '的', q: 'meaning', en: '～的 turns a noun into a na-adjective: "-ic/-al" (経済的 = economic, 積極的 = proactive).', da: '～的 gør et navneord til na-adjektiv: "-ic/-al" (経済的 = economic, 積極的 = proactive).' },
    { end: '化', q: 'meaning', en: '～化 = "-ization / to become" (近代化 = modernization, 変化 = change).', da: '～化 = "-ization / blive til" (近代化 = modernization, 変化 = change).' },
    { end: '性', q: 'meaning', en: '～性 = "-ness / -ity / nature" (可能性 = possibility, 安全性 = safety).', da: '～性 = "-ness / -ity / natur" (可能性 = possibility, 安全性 = safety).' },
    { end: '者', q: 'both', en: '～者 (しゃ) = a person who does something (医者, 学者, 読者).', da: '～者 (しゃ) = person der gør noget (医者, 学者, 読者).' },
    { end: '人', q: 'reading', en: '～人: じん for nationality/kind (日本人, 外国人, 老人); にん for role/number (三人, 病人, 商人, 犯人).', da: '～人: じん om nationalitet/slags (日本人, 外国人, 老人); にん om rolle/antal (三人, 病人, 商人, 犯人).' },
    { end: '中', q: 'both', en: '～中: ちゅう = "in the middle of / during" (仕事中, 授業中); じゅう = "all over / throughout" (一日中, 世界中).', da: '～中: ちゅう = "i gang med / under" (仕事中, 授業中); じゅう = "hele …" (一日中, 世界中).' },
    { end: '方', q: 'both', en: '～方: かた = "way of …" (読み方, 使い方); ほう = side/direction.', da: '～方: かた = "måden at …" (読み方, 使い方); ほう = side/retning.' },
    { end: '上', q: 'both', en: '～上 (じょう) = "from the standpoint of / in terms of" (歴史上, 理論上).', da: '～上 (じょう) = "med hensyn til / ifølge" (歴史上, 理論上).' },
    { end: '目', q: 'both', en: '～目 (め) = ordinal: 一つ目 = the first one, 二回目 = the second time.', da: '～目 (め) = ordenstal: 一つ目 = den første, 二回目 = anden gang.' },
    { end: 'さ', q: 'meaning', en: '～さ turns an i-adjective into a noun: 高い→高さ (height), 寒い→寒さ (coldness).', da: '～さ gør i-adjektiv til navneord: 高い→高さ (højde), 寒い→寒さ (kulde).' },
    { end: 'み', q: 'meaning', en: '～み turns an adjective into a feeling/sense: 悲しみ (sadness), 楽しみ (looking forward).', da: '～み gør adjektiv til en følelse/fornemmelse: 悲しみ (sorg), 楽しみ (glæde/forventning).' },
    { end: 'する', q: 'meaning', en: 'する verb: noun + する = "to do X". The answer should be a verb ("to …").', da: 'する-verbum: navneord + する = "at gøre X". Svaret skal være et verbum ("to …").' },
    { end: 'ぶり', q: 'meaning', en: '～ぶり = "for the first time in (time)" or "manner of" (久しぶり, 話しぶり).', da: '～ぶり = "for første gang i (tid)" eller "måden at" (久しぶり, 話しぶり).' },
    { start: 'お', q: 'reading', en: 'お～ goes before Japanese (kun\'yomi) words, ご～ before Chinese (on\'yomi) words: お茶, お金 but ご飯, ご家族.', da: 'お～ foran japanske (kun\'yomi) ord, ご～ foran kinesiske (on\'yomi) ord: お茶, お金 men ご飯, ご家族.' },
    { start: 'ご', q: 'reading', en: 'ご～ goes before Chinese (on\'yomi) words, お～ before Japanese ones: ご飯, ご両親 but お水.', da: 'ご～ foran kinesiske (on\'yomi) ord, お～ foran japanske: ご飯, ご両親 men お水.' },
    { start: '御', q: 'reading', en: '御 is read お before kun\'yomi words and ご before on\'yomi words.', da: '御 læses お foran kun\'yomi-ord og ご foran on\'yomi-ord.' },
    { start: '不', q: 'meaning', en: '不～ = "un-/not" (不便 = inconvenient, 不安 = uneasy).', da: '不～ = "u-/ikke-" (不便 = inconvenient, 不安 = uneasy).' },
    { start: '無', q: 'meaning', en: '無～ = "without / -less" (無料 = free of charge, 無理 = impossible).', da: '無～ = "uden / -løs" (無料 = free of charge, 無理 = impossible).' },
    { start: '未', q: 'meaning', en: '未～ = "not yet" (未来 = future, 未定 = undecided).', da: '未～ = "endnu ikke" (未来 = future, 未定 = undecided).' },
    { start: '非', q: 'meaning', en: '非～ = "non-/anti-" (非常 = emergency, 非公式 = unofficial).', da: '非～ = "ikke-/anti-" (非常 = emergency, 非公式 = unofficial).' },
  ];

  function tipsFor(s, q) {
    if (!s || s.t === 'kanji' || s.t === 'radical' || !s.c || s.c.length < 2) return [];
    return TIPS.filter((t) => (t.q === 'both' || t.q === q) &&
      ((t.end && s.c.endsWith(t.end)) || (t.start && s.c.startsWith(t.start))));
  }

  // ───────────────────────── confusion search ─────────────────────────

  // Which other subjects does this answer belong to? Ranked by how plausible a mix-up is.
  function whatDidYouMean(s, q, answer, idx) {
    if (!answer || !s) return [];
    let ids = [];
    if (q === 'reading') ids = idx.reading.get(kanaOnly(answer)) || [];
    else {
      const set = new Set();
      for (const k of meaningKeys(answer)) for (const id of idx.meaning.get(k) || []) set.add(id);
      if (!set.size) {
        const n = normMeaning(answer);
        if (n.length >= 5) {
          for (const [k, list] of idx.meaning) {
            if (Math.abs(k.length - n.length) <= 1 && lev(k, n) <= (n.length > 8 ? 2 : 1)) list.forEach((id) => set.add(id));
          }
        }
      }
      ids = [...set];
    }
    const mine = new Set(kanjiOf(s.c));
    const ranked = [];
    for (const id of new Set(ids)) {
      if (id === s.id) continue;
      const o = get(idx, id);
      if (!o || o.t === 'radical') continue;
      let score = 0;
      const theirs = kanjiOf(o.c);
      if (theirs.some((k) => mine.has(k))) score += 5;
      if (lookalikeKanjiPair(s, o, idx)) score += 6;
      if (s.t === o.t || (s.t !== 'kanji' && o.t !== 'kanji')) score += 2;
      if ([...o.c].length === [...s.c].length) score += 1;
      if (o.lv && s.lv && o.lv <= s.lv + 3) score += 1;
      ranked.push({ s: o, score });
    }
    return ranked.sort((a, b) => b.score - a.score).slice(0, 4);
  }

  // ───────────────────────── pattern keys & descriptions ─────────────────────────

  const pairKey = (kind, a, b) => kind + ':' + [a, b].map(String).sort().join('|');

  function row(s, idx, extra) {
    return Object.assign({
      id: s.id, c: s.c, t: s.t, r: s.t === 'kanji' ? kanjiReadingsText(s) : primaryReading(s),
      m: primaryMeaning(s), lv: s.lv,
    }, extra || {});
  }

  function kanjiReadingsText(k) {
    const on = (k.r || []).filter((r) => r.k === 'onyomi').map((r) => r.r);
    const kun = (k.r || []).filter((r) => r.k === 'kunyomi').map((r) => r.r);
    if (!on.length && !kun.length) return (k.r || []).map((r) => r.r).join('、');
    return [on.length ? 'on: ' + on.join('、') : '', kun.length ? 'kun: ' + kun.join('、') : ''].filter(Boolean).join(' · ');
  }

  function partsText(k, idx) {
    const names = (k.cs || []).map((id) => get(idx, id)).filter(Boolean)
      .map((r) => (r.c ? r.c + ' ' : '') + primaryMeaning(r));
    return names.join(' + ');
  }

  const TRANS_LABEL = (t) => ({
    tr: L({ en: 'transitive (を)', da: 'transitiv (を)' }),
    intr: L({ en: 'intransitive (が)', da: 'intransitiv (が)' }),
    both: L({ en: 'both', da: 'begge' }),
  })[t] || '?';

  // Turns a pattern key into something to show: { kind, title, rule, rows }.
  function describe(key, idx) {
    const [kind, rest] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
    const ids = rest.split('|').map((x) => (/^\d+$/.test(x) ? Number(x) : x));
    if (kind === 'pair') {
      const [a, b] = ids.map((id) => get(idx, id));
      if (!a || !b) return null;
      let intr = a, tr = b;
      const ta = transitivity(a), tb = transitivity(b);
      if (ta === 'tr' || tb === 'intr') { intr = b; tr = a; }
      return {
        kind, label: L({ en: 'Transitive / intransitive', da: 'Transitiv / intransitiv' }),
        title: `${intr.c} ↔ ${tr.c}`,
        rule: pairRule(intr, tr),
        note: TRANS_RULE(),
        rows: [
          row(intr, idx, { tag: TRANS_LABEL(transitivity(intr)), example: `（何か）が${intr.c}` }),
          row(tr, idx, { tag: TRANS_LABEL(transitivity(tr)), example: `（何か）を${tr.c}` }),
        ],
      };
    }
    if (kind === 'look') {
      const ks = ids.map((ch) => idx.kanjiByChar.get(ch)).filter(Boolean);
      if (ks.length < 2) return null;
      const [x, y] = ks;
      const px = new Set(x.cs || []), py = new Set(y.cs || []);
      const onlyX = [...px].filter((id) => !py.has(id)).map((id) => get(idx, id)).filter(Boolean).map(primaryMeaning);
      const onlyY = [...py].filter((id) => !px.has(id)).map((id) => get(idx, id)).filter(Boolean).map(primaryMeaning);
      const tail = L({ en: 'Look at the part that differs and tie it to the meaning.', da: 'Kig på den del der er forskellig, og knyt den til betydningen.' });
      let rule = L({ en: 'Kanji that look alike. ', da: 'Kanji der ligner hinanden. ' }) + tail;
      if (onlyX.length || onlyY.length) {
        rule = L({
          en: `The difference: ${x.c} has ${onlyX.join(' + ') || '—'}, ${y.c} has ${onlyY.join(' + ') || '—'}. `,
          da: `Forskellen: ${x.c} har ${onlyX.join(' + ') || '—'}, ${y.c} har ${onlyY.join(' + ') || '—'}. `,
        }) + tail;
      }
      return {
        kind, label: L({ en: 'Look-alike kanji', da: 'Kanji der ligner hinanden' }), title: `${x.c} ↔ ${y.c}`, rule,
        rows: ks.map((k) => row(k, idx, { tag: partsText(k, idx) })),
      };
    }
    if (kind === 'okuri') {
      const subs = ids.map((id) => get(idx, id)).filter(Boolean);
      if (subs.length < 2) return null;
      return {
        kind, label: L({ en: 'Same kanji, different ending', da: 'Samme kanji, anden endelse' }), title: subs.map((s) => s.c).join(' ↔ '),
        rule: L({ en: 'Same kanji, but the ending (okurigana) makes it a different word. Read the whole word — not just the kanji.', da: 'Samme kanji, men endelsen (okurigana) skifter ordet. Læs hele ordet — ikke kun kanjiet.' }),
        rows: subs.map((s) => row(s, idx, isVerb(s) ? { tag: TRANS_LABEL(transitivity(s)) } : null)),
      };
    }
    if (kind === 'syn') {
      const subs = ids.map((id) => get(idx, id)).filter(Boolean);
      if (subs.length < 2) return null;
      return {
        kind, label: L({ en: 'Almost the same meaning', da: 'Næsten samme betydning' }), title: subs.map((s) => s.c).join(' ↔ '),
        rule: L({ en: 'They mean almost the same in English. Find the one word that fits only each — WaniKani only accepts their own meanings.', da: 'De betyder næsten det samme på engelsk. Find det ene ord der kun passer til hver — WaniKani godtager kun deres egne betydninger.' }),
        rows: subs.map((s) => row(s, idx, { tag: (s.m || []).slice(0, 4).join(', ') })),
      };
    }
    if (kind === 'same') {
      const subs = ids.map((id) => get(idx, id)).filter(Boolean);
      if (subs.length < 2) return null;
      return {
        kind, label: L({ en: 'Shares a kanji', da: 'Deler et kanji' }), title: subs.map((s) => s.c).join(' ↔ '),
        rule: L({ en: 'The words share a kanji but mean different things. Use the other kanji in the word as the key.', da: 'Ordene deler et kanji, men betyder noget forskelligt. Brug det andet kanji i ordet som nøgle.' }),
        rows: subs.map((s) => row(s, idx)),
      };
    }
    if (kind === 'kanjionly') {
      const [w, k] = ids.map((id) => get(idx, id));
      if (!w || !k) return null;
      return {
        kind, label: L({ en: 'Kanji ≠ word', da: 'Kanji ≠ ord' }), title: L({ en: `${w.c} isn't just ${k.c}`, da: `${w.c} er ikke bare ${k.c}` }),
        rule: L({ en: 'The word has its own meaning and reading. The kanji\'s meaning is only a clue — check the ending and the rest of the word.', da: 'Ordet har sin egen betydning og læsning. Kanjiets betydning er kun et spor — tjek endelsen og resten af ordet.' }),
        rows: [row(w, idx), row(k, idx)],
      };
    }
    if (kind === 'onkun') {
      return {
        kind, label: 'On\'yomi / kun\'yomi',
        title: rest === 'kun'
          ? L({ en: 'You used on\'yomi where the word uses kun\'yomi', da: 'Du brugte on\'yomi, hvor ordet læses med kun\'yomi' })
          : L({ en: 'You used kun\'yomi where the word uses on\'yomi', da: 'Du brugte kun\'yomi, hvor ordet læses med on\'yomi' }),
        rule: ONKUN_RULE(), rows: [],
      };
    }
    if (kind === 'irregular') {
      const s = get(idx, ids[0]);
      if (!s) return null;
      return {
        kind, label: L({ en: 'Special reading', da: 'Særlig læsning' }), title: `${s.c} — ${primaryReading(s)}`,
        rule: L({ en: 'This reading can\'t be built from the kanji readings WaniKani taught you (jukujikun / an exception, like 今日 きょう and 大人 おとな). Learn it as a whole word.', da: 'Læsningen kan ikke bygges af de kanji-læsninger WaniKani har lært dig (jukujikun / undtagelse, som 今日 きょう og 大人 おとな). Lær den som et helt ord.' }),
        rows: [row(s, idx)],
      };
    }
    if (kind === 'read') {
      const map = {
        gem: [L({ en: 'Small っ', da: 'Lille っ' }), L({ en: 'When an on\'yomi ending in く/つ/ち/き meets k/s/t/p, it often becomes a small っ (学校 がっこう, 一回 いっかい).', da: 'Når en on\'yomi på く/つ/ち/き møder k/s/t/p, bliver den tit til lille っ (学校 がっこう, 一回 いっかい).' })],
        dak: ['Rendaku / ゛', L({ en: 'In compounds the first sound of the second part is often voiced: 手紙 てがみ, 人々 ひとびと.', da: 'I sammensatte ord bliver første lyd i andet led tit stemt: 手紙 てがみ, 人々 ひとびと.' })],
        long: [L({ en: 'Long vowels', da: 'Lange vokaler' }), L({ en: 'On\'yomi often end in う/い (こう, しょう, せい, きゅう). Kun\'yomi are more often short.', da: 'On\'yomi ender tit på う/い (こう, しょう, せい, きゅう). Kun\'yomi er oftere korte.' })],
        small: [L({ en: 'Small ゃ/ゅ/ょ', da: 'Lille ゃ/ゅ/ょ' }), L({ en: 'きょ = one syllable (kyo), きよ = two (ki-yo).', da: 'きょ = én stavelse (kyo), きよ = to (ki-yo).' })],
        n: ['ん', L({ en: 'Type "nn" for ん before a vowel.', da: 'Skriv "nn" for ん foran en vokal.' })],
      };
      const [title, rule] = map[rest] || [L({ en: 'Reading mistake', da: 'Læsefejl' }), ''];
      return { kind, label: L({ en: 'Reading mistake', da: 'Læsefejl' }), title, rule, rows: [] };
    }
    if (kind === 'tip') {
      const t = TIPS.find((x) => (x.end || x.start) === rest);
      return t ? { kind, label: L({ en: 'Grammar', da: 'Grammatik' }), title: (t.start ? rest + '～' : '～' + rest), rule: L(t), rows: [] } : null;
    }
    return null;
  }

  // ───────────────────────── the main entry point ─────────────────────────

  /* One failed (or passed) answer → what probably went wrong.
   * Returns { keys: [pattern keys], hints: [{ key, kind, label, title, body, rule, rows }], guess }. */
  function analyze({ subject, questionType, answer }, idx) {
    const s = subject && subject.id != null ? (get(idx, subject.id) || subject) : subject;
    const out = { keys: [], hints: [], guesses: [] };
    if (!s) return out;
    const q = questionType === 'reading' ? 'reading' : 'meaning';
    const add = (key, extra) => {
      if (out.keys.includes(key)) return;
      const d = describe(key, idx);
      if (!d && !extra) return;
      out.keys.push(key);
      out.hints.push(Object.assign({ key }, d || {}, extra || {}));
    };

    // 1. What did the answer actually belong to?
    const guesses = whatDidYouMean(s, q, answer, idx);
    out.guesses = guesses.map((g) => g.s.id);
    const partners = transitivityPartners(s, idx);
    // Strong explanations (pair / look-alike / same kanji) beat loose ones (synonym).
    let strong = false;
    let loose = 0;
    for (const g of guesses) {
      const o = g.s;
      const val = q === 'reading' ? primaryReading(o) : primaryMeaning(o);
      const body = q === 'reading'
        ? L({ en: `You wrote the reading of ${o.c} (${val}).`, da: `Du skrev læsningen af ${o.c} (${val}).` })
        : L({ en: `You wrote the meaning of ${o.c} (${val}).`, da: `Du skrev betydningen af ${o.c} (${val}).` });
      if (partners.some((p) => p.id === o.id)) { add(pairKey('pair', s.id, o.id), { body, guide: pairGuide(s, o, q, answer, true) }); strong = true; continue; }
      const look = lookalikeKanjiPair(s, o, idx);
      if (look) { add(pairKey('look', look[0], look[1]), { body }); strong = true; continue; }
      if (s.t !== 'kanji' && o.t !== 'kanji' && hasKanji(s.c) && hasKana(s.c) && skeleton(s.c) === skeleton(o.c)) {
        add(pairKey('okuri', s.id, o.id), { body }); strong = true; continue;
      }
      if (s.t !== 'kanji' && o.t === 'kanji' && kanjiOf(s.c).includes(o.c)) {
        add('kanjionly:' + s.id + '|' + o.id, {
          body: body + ' ' + L({
            en: `The word ${s.c} means "${primaryMeaning(s)}"${q === 'reading' ? ' and is read ' + primaryReading(s) : ''}.`,
            da: `Ordet ${s.c} betyder "${primaryMeaning(s)}"${q === 'reading' ? ' og læses ' + primaryReading(s) : ''}.`,
          }),
        });
        strong = true; continue;
      }
      if (strong || loose >= 1) continue;
      if (kanjiOf(o.c).some((k) => kanjiOf(s.c).includes(k)) && g.score >= 5) { add(pairKey('same', s.id, o.id), { body }); loose++; continue; }
      if (q === 'meaning' && g.score >= 3) { add(pairKey('syn', s.id, o.id), { body }); loose++; continue; }
    }
    // A strong explanation found later makes the loose ones noise.
    if (strong && loose) {
      const keep = (h) => !/^(same|syn):/.test(h.key);
      out.hints = out.hints.filter(keep); out.keys = out.keys.filter((k) => !/^(same|syn):/.test(k));
    }

    // 2. Transitivity pair, even when the answer was something else entirely.
    if (!out.keys.some((k) => k.startsWith('pair:'))) {
      for (const p of partners.slice(0, 2)) add(pairKey('pair', s.id, p.id), { body: L({ en: `${s.c} has a partner: ${p.c}. Keep them apart.`, da: `${s.c} har en makker: ${p.c}. Hold dem adskilt.` }), guide: pairGuide(s, p, q, answer, false) });
    }

    // 3. A kanji that looks like other kanji you know.
    if (s.t === 'kanji' && !out.keys.some((k) => k.startsWith('look:'))) {
      for (const o of lookalikesOf(s, idx).slice(0, 2)) {
        add(pairKey('look', s.c, o.c), { body: L({ en: `${s.c} looks like ${o.c} — look for the difference.`, da: `${s.c} ligner ${o.c} — kig efter forskellen.` }), soft: true });
      }
    }

    // 4. Reading slips.
    if (q === 'reading' && answer) {
      const readings = (s.r || []).map((r) => r.r);
      const best = readings.slice().sort((x, y) => lev(kanaOnly(answer), kanaOnly(x)) - lev(kanaOnly(answer), kanaOnly(y)))[0];
      const slip = best && readingSlip(answer, best, s);
      if (slip) add(slip.key, { title: slip.title, body: slip.body, rule: slip.rule });
      if (s.t !== 'kanji' && hasKanji(s.c) && best) {
        const want = readingStyle(s.c, best, idx);
        const got = readingStyle(s.c, answer, idx);
        if (want === null) add('irregular:' + s.id, { body: L({ en: `You wrote ${kanaOnly(answer)}.`, da: `Du skrev ${kanaOnly(answer)}.` }) });
        else if (want && got && got !== want && (want === 'on' || want === 'kun')) {
          const style = (x) => (x === 'on' ? 'on\'yomi' : x === 'kun' ? 'kun\'yomi' : L({ en: 'mixed', da: 'blandet' }));
          add('onkun:' + want, { body: L({
            en: `${s.c} is read ${best} (${style(want)}). You wrote ${kanaOnly(answer)} (${style(got)}).`,
            da: `${s.c} læses ${best} (${style(want)}). Du skrev ${kanaOnly(answer)} (${style(got)}).`,
          }) });
        }
      }
    }

    // 5. Suffix / prefix grammar.
    for (const t of tipsFor(s, q)) add('tip:' + (t.end || t.start), {});

    return out;
  }

  // Patterns an item has regardless of what was answered (for the overview's statistics).
  function staticKeys(s, idx) {
    const keys = [];
    if (!s) return keys;
    for (const p of transitivityPartners(s, idx)) keys.push(pairKey('pair', s.id, p.id));
    if (s.t !== 'kanji' && hasKanji(s.c)) {
      const r = primaryReading(s);
      if (r && readingStyle(s.c, r, idx) === null) keys.push('irregular:' + s.id);
    }
    return keys;
  }

  /* Overview: merge the live log with WaniKani's own review statistics.
   *   log:   [{ ts, id, q, a, keys }]
   *   stats: [{ id, mi, ri, ms, rs, pc }]  (meaning/reading incorrect, current streaks, % correct)
   * Returns patterns sorted by weight. */
  function aggregate(log, stats, idx, opts) {
    const minRepeat = (opts && opts.minRepeat) || 2;
    const P = new Map();
    const touch = (key) => {
      let p = P.get(key);
      if (!p) P.set(key, p = { key, live: 0, wrong: 0, items: new Map(), last: 0 });
      return p;
    };
    for (const e of log || []) {
      for (const key of e.keys || []) {
        const p = touch(key);
        p.live++; p.last = Math.max(p.last, e.ts || 0);
        if (e.id != null) p.items.set(e.id, (p.items.get(e.id) || 0) + 1);
      }
    }
    const statById = new Map((stats || []).map((x) => [x.id, x]));
    const wrongOf = (id) => { const x = statById.get(id); return x ? (x.mi || 0) + (x.ri || 0) : 0; };
    const leeches = (stats || []).filter((x) => {
      const wrong = (x.mi || 0) + (x.ri || 0);
      const streak = Math.max(1, Math.min(x.ms == null ? 99 : x.ms, x.rs == null ? 99 : x.rs));
      return wrong >= 3 && wrong / Math.pow(streak, 1.5) >= 1;
    });
    const failedKanjiChars = new Map(); // kanji char → ids of failed items containing it
    for (const x of leeches) {
      const s = get(idx, x.id);
      if (!s) continue;
      for (const key of staticKeys(s, idx)) {
        const p = touch(key);
        p.items.set(s.id, Math.max(p.items.get(s.id) || 0, 0));
      }
      for (const k of new Set(kanjiOf(s.c))) {
        let a = failedKanjiChars.get(k); if (!a) failedKanjiChars.set(k, a = []); a.push(s.id);
      }
    }
    // Look-alikes: two failed items that hinge on two kanji WaniKani calls visually similar.
    for (const [ch, ids] of failedKanjiChars) {
      const k = idx.kanjiByChar.get(ch);
      for (const o of lookalikesOf(k, idx)) {
        const other = failedKanjiChars.get(o.c);
        if (!other) continue;
        const p = touch(pairKey('look', ch, o.c));
        [...ids, ...other].forEach((id) => p.items.set(id, p.items.get(id) || 0));
      }
    }
    const out = [];
    for (const p of P.values()) {
      p.wrong = [...p.items.keys()].reduce((sum, id) => sum + wrongOf(id), 0);
      const d = describe(p.key, idx);
      if (!d) continue;
      const fromStats = p.wrong >= 6 && p.items.size >= 1;
      if (p.live < minRepeat && !fromStats) continue;
      out.push(Object.assign({}, d, {
        key: p.key, live: p.live, wrong: p.wrong, last: p.last,
        items: [...p.items.entries()].map(([id, n]) => ({ id, live: n, wrong: wrongOf(id) })),
        weight: p.live * 3 + p.wrong,
      }));
    }
    return out.sort((a, b) => b.weight - a.weight);
  }


  /* Before you answer: things to keep in mind for this item, without giving the answer away.
   * entries = your earlier failures on this item ({ q, a, keys }). → [{ kind, text }] */
  function reminders(s, q, entries, idx) {
    if (!s) return [];
    q = q === 'reading' ? 'reading' : 'meaning';
    const out = [];
    const push = (kind, text) => { if (!out.some((o) => o.text === text)) out.push({ kind, text }); };
    entries = entries || [];

    // 1. Transitivity partner — always, it's the classic trap.
    const partners = transitivityPartners(s, idx);
    if (partners.length) {
      const names = partners.map((p) => p.c).join(' / ');
      push('pair', q === 'meaning'
        ? L({
          en: `${s.c} has a partner: ${names}. Does SOMEONE do it TO SOMETHING (を), or does it happen by itself (が)? Think "… something" vs. "to be …".`,
          da: `${s.c} har en makker: ${names}. Gør NOGEN det ved NOGET (を), eller sker det af sig selv (が)? Husk "… something" vs. "to be …".`,
        })
        : L({
          en: `${s.c} has a partner: ${names}. Look closely at the ending before you type the reading.`,
          da: `${s.c} har en makker: ${names}. Kig nøje på endelsen før du skriver læsningen.`,
        }));
    }

    // 2. What you've done wrong on this item before.
    const sameQ = entries.filter((e) => e.q === q);
    if (sameQ.length) {
      const last = sameQ[0], n = sameQ.length;
      push('history', L({
        en: `You've missed the ${q} ${n} ${n === 1 ? 'time' : 'times'}` + (last.a ? ` — last time you wrote "${last.a}", which was wrong.` : '.'),
        da: `Du har fejlet ${q === 'reading' ? 'læsningen' : 'betydningen'} ${n} ${n === 1 ? 'gang' : 'gange'}` + (last.a ? ` — sidst skrev du "${last.a}", og det var forkert.` : '.'),
      }));
    }

    // 3. Patterns you've hit on this item, as rules (never the answer).
    const keys = new Set();
    entries.forEach((e) => (e.keys || []).forEach((k) => keys.add(k)));
    for (const k of keys) {
      const [kind, rest] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)];
      const others = rest.split('|').map((x) => (/^\d+$/.test(x) ? get(idx, Number(x)) : idx.kanjiByChar.get(x))).filter((o) => o && o.id !== s.id);
      const other = others[0];
      if (kind === 'look' && other) {
        const what = s.t === 'kanji' ? s.c : rest.split('|').join(L({ en: ' and ', da: ' og ' }));
        push('look', L({ en: `You've mixed up ${what} with a look-alike kanji before — look for the difference.`, da: `Du har forvekslet ${what} med et kanji der ligner før — kig efter forskellen.` }));
      } else if (kind === 'okuri' && other) push('okuri', L({ en: `Watch the ending — ${other.c} looks similar but is a different word.`, da: `Pas på endelsen — ${other.c} ligner, men er et andet ord.` }));
      else if (kind === 'kanjionly' && q === 'meaning') push('kanjionly', L({ en: 'The word doesn\'t just mean the same as the kanji — think of the whole word.', da: 'Ordet betyder ikke bare det samme som kanjiet — tænk på hele ordet.' }));
      else if (kind === 'syn' && other && q === 'meaning') push('syn', L({ en: `You've confused it with ${other.c} before (almost the same meaning).`, da: `Du har blandet det sammen med ${other.c} før (næsten samme betydning).` }));
      else if (kind === 'same' && other) push('same', L({ en: `You've confused it with ${other.c} before — they share a kanji.`, da: `Du har forvekslet det med ${other.c} før — de deler et kanji.` }));
      else if (q === 'reading') {
        if (kind === 'onkun') push('onkun', L({ en: 'You\'ve mixed up on\'yomi and kun\'yomi here before. Kanji + hiragana → usually kun\'yomi; several kanji together → usually on\'yomi.', da: 'Du har blandet on\'yomi og kun\'yomi her før. Kanji + hiragana → oftest kun\'yomi; flere kanji sammen → oftest on\'yomi.' }));
        if (k === 'read:gem') push('read', L({ en: 'Watch out for a small っ.', da: 'Pas på lille っ.' }));
        if (k === 'read:long') push('read', L({ en: 'Watch out for long vowels (う/い after on\'yomi).', da: 'Pas på lange vokaler (う/い efter on\'yomi).' }));
        if (k === 'read:dak') push('read', L({ en: 'Watch the ゛ — rendaku in the second part?', da: 'Pas på ゛ — rendaku i andet led?' }));
        if (k === 'read:small') push('read', L({ en: 'Watch out for small ゃ/ゅ/ょ.', da: 'Pas på lille ゃ/ゅ/ょ.' }));
        if (kind === 'irregular') push('irregular', L({ en: 'Special reading — not the usual kanji reading.', da: 'Særlig læsning — ikke den normale kanji-læsning.' }));
      }
    }
    return out.slice(0, 3);
  }

  // ───────────────────────── conjugation ─────────────────────────

  const GODAN = {
    う: ['わ', 'い', 'え', 'お', 'って'], く: ['か', 'き', 'け', 'こ', 'いて'], ぐ: ['が', 'ぎ', 'げ', 'ご', 'いで'],
    す: ['さ', 'し', 'せ', 'そ', 'して'], つ: ['た', 'ち', 'て', 'と', 'って'], ぬ: ['な', 'に', 'ね', 'の', 'んで'],
    ぶ: ['ば', 'び', 'べ', 'ぼ', 'んで'], む: ['ま', 'み', 'め', 'も', 'んで'], る: ['ら', 'り', 'れ', 'ろ', 'って'],
  };
  const pastOf = (te) => te.replace(/て$/, 'た').replace(/で$/, 'だ');

  function wordClass(s) {
    if (!s || s.t === 'kanji' || s.t === 'radical') return null;
    const pos = (s.pos || []).map((p) => p.toLowerCase());
    const has = (x) => pos.some((p) => p.includes(x));
    const r = primaryReading(s);
    if (/(来る|くる)$/.test(s.c) && r.endsWith('くる') && (has('verb') || !pos.length)) return 'kuru';
    if (/する$/.test(s.c)) return 'suru';
    if (has('godan')) return 'godan';
    if (has('ichidan')) return 'ichidan';
    if (has('i adjective') || has('い adjective')) return 'iadj';
    if (has('な adjective') || has('na adjective')) return 'naadj';
    if (has('suru')) return 'surunoun';
    if ((!pos.length || has('verb')) && isVerb(s)) {
      if (r.endsWith('る') && ['i', 'e'].includes(VOWEL[r[r.length - 2]])) return 'ichidan?';
      return GODAN[r[r.length - 1]] ? 'godan' : null;
    }
    return null;
  }

  /* How the word bends, and why. → { kind, label, explain, note, forms: [{ label, c, r }] } */
  function inflect(s) {
    const kind = wordClass(s);
    if (!kind) return null;
    const c = s.c, r = primaryReading(s);
    const forms = [];
    const both = (label, f) => forms.push({ label, c: f(c, 'c'), r: f(r, 'r') });
    const F = {
      masu: L({ en: 'polite (ます)', da: 'høflig (ます)' }),
      nai: L({ en: 'negative (ない)', da: 'nægtende (ない)' }),
      ta: L({ en: 'past (た)', da: 'fortid (た)' }),
      te: L({ en: 'て-form', da: 'て-form' }),
      pot: L({ en: 'can (potential)', da: 'kan (potentiel)' }),
      vol: L({ en: 'let\'s (よう)', da: 'lad os (よう)' }),
    };
    if (kind === 'godan') {
      const last = r[r.length - 1], row = GODAN[last];
      if (!row) return null;
      const iku = /(行く|いく)$/.test(c) && r.endsWith('いく');
      const aru = c === 'ある' || c === '有る' || c === '在る';
      const te = (w) => (iku ? w.slice(0, -1) + 'って' : w.slice(0, -1) + row[4]);
      both(F.masu, (w) => w.slice(0, -1) + row[1] + 'ます');
      both(F.nai, (w) => (aru ? 'ない' : w.slice(0, -1) + row[0] + 'ない'));
      both(F.ta, (w) => pastOf(te(w)));
      both(F.te, te);
      both(F.pot, (w) => w.slice(0, -1) + row[2] + 'る');
      both(F.vol, (w) => w.slice(0, -1) + row[3] + 'う');
      const looksIchidan = last === 'る' && ['i', 'e'].includes(VOWEL[r[r.length - 2]]);
      const rows = row.slice(0, 4).join('/');
      return {
        kind, label: L({ en: 'Godan verb (u-verb)', da: 'Godan-verbum (u-verbum)' }),
        explain: L({
          en: `The last syllable (${last}) changes row: ${rows}. The て/た form follows the ending: う/つ/る → って, む/ぶ/ぬ → んで, く → いて, ぐ → いで, す → して.`,
          da: `Sidste stavelse (${last}) skifter række: ${rows}. て/た-formen følger endelsen: う/つ/る → って, む/ぶ/ぬ → んで, く → いて, ぐ → いで, す → して.`,
        }),
        note: looksIchidan
          ? L({
            en: `NOTE: ${c} ends in -${r.slice(-2)} and looks like an ichidan verb, but it's godan — an exception like 帰る, 入る, 切る, 知る, 走る. So ${forms[0].c}, not ${c.slice(0, -1)}ます.`,
            da: `OBS: ${c} ender på -${r.slice(-2)} og ligner et ichidan-verbum, men er godan — en undtagelse ligesom 帰る, 入る, 切る, 知る, 走る. Derfor ${forms[0].c}, ikke ${c.slice(0, -1)}ます.`,
          })
          : (iku ? L({ en: '行く is the one exception: its て-form is 行って (not 行いて).', da: '行く er den eneste undtagelse: て-formen er 行って (ikke 行いて).' }) : ''),
        forms,
      };
    }
    if (kind === 'ichidan' || kind === 'ichidan?') {
      const st = (w) => w.slice(0, -1);
      both(F.masu, (w) => st(w) + 'ます');
      both(F.nai, (w) => st(w) + 'ない');
      both(F.ta, (w) => st(w) + 'た');
      both(F.te, (w) => st(w) + 'て');
      both(F.pot, (w) => st(w) + 'られる');
      both(F.vol, (w) => st(w) + 'よう');
      return {
        kind: 'ichidan',
        label: L({ en: 'Ichidan verb (ru-verb)', da: 'Ichidan-verbum (ru-verbum)' }) + (kind === 'ichidan?' ? L({ en: ' — guessed', da: ' — formodet' }) : ''),
        explain: L({
          en: `Just drop る and add the ending: ${c} → ${forms[0].c}, ${forms[1].c}, ${forms[2].c}. Ichidan verbs always end in -iる or -eる.`,
          da: `Fjern bare る og sæt endelsen på: ${c} → ${forms[0].c}, ${forms[1].c}, ${forms[2].c}. Ichidan-verber ender altid på -iる eller -eる.`,
        }),
        note: '', forms,
      };
    }
    if (kind === 'suru') {
      const st = (w) => w.slice(0, -2);
      [[F.masu, 'します'], [F.nai, 'しない'], [F.ta, 'した'], [F.te, 'して'], [F.pot, 'できる'], [F.vol, 'しよう']]
        .forEach(([l, e]) => both(l, (w) => st(w) + e));
      return {
        kind, label: L({ en: 'する verb', da: 'する-verbum' }),
        explain: L({ en: 'する is irregular: します, しない, した, して — and "can" is できる.', da: 'する er uregelmæssigt: します, しない, した, して — og "kan" hedder できる.' }),
        note: '', forms,
      };
    }
    if (kind === 'surunoun') {
      return {
        kind, label: L({ en: 'Noun + する', da: 'Navneord + する' }),
        explain: L({ en: `${c} is a noun, but becomes a verb with する: ${c}する → ${c}します, ${c}した.`, da: `${c} er et navneord, men kan blive et verbum med する: ${c}する → ${c}します, ${c}した.` }),
        note: '', forms: [],
      };
    }
    if (kind === 'kuru') {
      const st = (w, k) => w.slice(0, -2) + (k === 'c' && w.endsWith('来る') ? '来' : '');
      [[F.masu, 'き', 'ます'], [F.nai, 'こ', 'ない'], [F.ta, 'き', 'た'], [F.te, 'き', 'て'], [F.pot, 'こ', 'られる'], [F.vol, 'こ', 'よう']]
        .forEach(([l, v, e]) => both(l, (w, k) => st(w, k) + (k === 'c' && w.endsWith('来る') ? '' : v) + e));
      return {
        kind, label: L({ en: 'くる (irregular)', da: 'くる (uregelmæssigt)' }),
        explain: L({ en: '来る changes the vowel in its stem: き(ます), こ(ない), き(た).', da: '来る skifter vokal i stammen: き(ます), こ(ない), き(た).' }),
        note: '', forms,
      };
    }
    if (kind === 'iadj') {
      const ii = /(いい|良い)$/.test(c) && r.endsWith('いい');
      const st = (w) => (ii ? w.slice(0, -2) + (w === c && c.endsWith('良い') ? '良' : 'よ') : w.slice(0, -1));
      both(L({ en: 'negative', da: 'nægtende' }), (w) => st(w) + 'くない');
      both(L({ en: 'past', da: 'fortid' }), (w) => st(w) + 'かった');
      both(F.te, (w) => st(w) + 'くて');
      both(L({ en: 'as adverb', da: 'som adverbium' }), (w) => st(w) + 'く');
      both(L({ en: 'as noun (さ)', da: 'som navneord (さ)' }), (w) => st(w) + 'さ');
      return {
        kind, label: L({ en: 'い-adjective', da: 'い-adjektiv' }),
        explain: L({ en: 'The final い conjugates: ～くない (not), ～かった (was), ～くて (and), ～く (adverb).', da: 'Det sidste い bøjes: ～くない (ikke), ～かった (var), ～くて (og), ～く (adverbium).' }),
        note: ii ? L({ en: 'いい is irregular: it conjugates from よい — よくない, よかった.', da: 'いい er uregelmæssig: den bøjes fra よい — よくない, よかった.' }) : '',
        forms,
      };
    }
    if (kind === 'naadj') {
      [[L({ en: 'now', da: 'nu' }), 'だ'], [L({ en: 'negative', da: 'nægtende' }), 'じゃない'], [L({ en: 'past', da: 'fortid' }), 'だった'],
        [L({ en: 'before a noun', da: 'foran navneord' }), 'な'], [L({ en: 'as adverb', da: 'som adverbium' }), 'に']]
        .forEach(([l, e]) => both(l, (w) => w + e));
      return {
        kind, label: L({ en: 'な-adjective', da: 'な-adjektiv' }),
        explain: L({
          en: `It doesn't conjugate itself — the helper word does: ${c}だ, ${c}じゃない, ${c}だった, ${c}な + noun.`,
          da: `Bøjes ikke selv — det er hjælpeordet der bøjes: ${c}だ, ${c}じゃない, ${c}だった, ${c}な + navneord.`,
        }),
        note: /い$/.test(c) ? L({
          en: `NOTE: ${c} ends in い but is a な-adjective (like きれい, 有名). So ${c}じゃない, not ${c.slice(0, -1)}くない.`,
          da: `OBS: ${c} ender på い, men er et な-adjektiv (som きれい, 有名). Derfor ${c}じゃない, ikke ${c.slice(0, -1)}くない.`,
        }) : '',
        forms,
      };
    }
    return null;
  }

  const api = {
    buildIndex, analyze, aggregate, describe, staticKeys, inflect, reminders, wordClass, transitivityPartners, primaryReading, primaryMeaning,
    // exposed for tests
    _: { toHira, kanaOnly, collapseLong, devoice, transitivity, transitivityPartners, readingStyle, readingSlip, whatDidYouMean, meaningKeys, lookalikeKanjiPair, isVerb },
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WKCoach = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
