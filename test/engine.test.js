// node test/engine.test.js
// Runs the engine on WaniKani's real subjects when a local copy exists
// (~/.keiko/wanikani/subjects.json), patched with the fields the API gives
// that the copy lacks (parts of speech, reading types, look-alikes).
const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const WKL = require('../i18n.js');
WKL.set(process.env.WK_LANG || 'en');
const E = require('../engine.js');

const src = path.join(os.homedir(), '.keiko/wanikani/subjects.json');
if (!fs.existsSync(src)) { console.log('skip: no local subjects copy at', src); process.exit(0); }
const raw = JSON.parse(fs.readFileSync(src, 'utf8'));
const subjects = raw.map((x) => ({
  id: x.id, t: x.type, c: x.characters, lv: x.level, m: x.meanings, pm: x.meaning,
  r: (x.readings || []).map((r) => ({ r, p: r === x.reading, k: null })), pos: [], vs: [], cs: [],
}));
const by = (c, t) => subjects.find((s) => s.c === c && (!t || s.t === t));
const patch = (c, t, f) => { const s = by(c, t); assert(s, 'missing ' + c); Object.assign(s, f); return s; };

// What the API would say for these.
patch('交じる', 'vocabulary', { pos: ['intransitive verb', 'godan verb'] });
patch('交ぜる', 'vocabulary', { pos: ['transitive verb', 'ichidan verb'] });
patch('交わる', 'vocabulary', { pos: ['intransitive verb', 'godan verb'] });
patch('開く', 'vocabulary', { pos: ['intransitive verb', 'godan verb'] });
patch('開ける', 'vocabulary', { pos: ['transitive verb', 'ichidan verb'] });
patch('交', 'kanji', { r: [{ r: 'こう', p: true, k: 'onyomi' }, { r: 'まじ', p: false, k: 'kunyomi' }, { r: 'ま', p: false, k: 'kunyomi' }] });
patch('学', 'kanji', { r: [{ r: 'がく', p: true, k: 'onyomi' }, { r: 'まな', p: false, k: 'kunyomi' }] });
patch('校', 'kanji', { r: [{ r: 'こう', p: true, k: 'onyomi' }] });
patch('今', 'kanji', { r: [{ r: 'こん', p: true, k: 'onyomi' }, { r: 'いま', p: false, k: 'kunyomi' }] });
patch('日', 'kanji', { r: [{ r: 'にち', p: true, k: 'onyomi' }, { r: 'じつ', p: false, k: 'onyomi' }, { r: 'ひ', p: false, k: 'kunyomi' }, { r: 'か', p: false, k: 'kunyomi' }] });
patch('生', 'kanji', { r: [{ r: 'せい', p: true, k: 'onyomi' }, { r: 'しょう', p: false, k: 'onyomi' }, { r: 'い', p: false, k: 'kunyomi' }, { r: 'う', p: false, k: 'kunyomi' }, { r: 'なま', p: false, k: 'kunyomi' }] });
const mi = by('未', 'kanji'), ma = by('末', 'kanji');
mi.vs = [ma.id]; ma.vs = [mi.id];

const idx = E.buildIndex(subjects);
const show = (label, res) => {
  console.log('\n— ' + label);
  for (const h of res.hints) console.log(`  [${h.key}] ${h.title}\n     ${h.body || ''}\n     regel: ${(h.rule || '').slice(0, 110)}…`);
};
const ask = (c, t, q, a) => E.analyze({ subject: by(c, t), questionType: q, answer: a }, idx);

// 交じる answered with 交ぜる's meaning → the pair, with "you wrote the meaning of 交ぜる".
let r = ask('交じる', 'vocabulary', 'meaning', 'to mix something');
show('交じる / meaning "to mix something"', r);
const pk = r.keys.find((k) => k.startsWith('pair:'));
assert(pk, 'pair found');
assert(r.hints[0].body.includes('交ぜる'), 'names the partner');
assert(r.hints[0].rule.includes('ぜる'), 'じる/ぜる rule');

// 交ぜる answered with 交じる's reading.
r = ask('交ぜる', 'vocabulary', 'reading', 'まじる');
show('交ぜる / reading まじる', r);
assert(r.keys.includes(pk), 'same pattern key from the other side');

// 開ける: u → eru rule.
r = ask('開ける', 'vocabulary', 'meaning', 'to open');
show('開ける / meaning "to open"', r);
assert(r.hints.some((h) => h.key.startsWith('pair:') && /u → eる/.test(h.rule)));

// Reading slips.
r = ask('学校', 'vocabulary', 'reading', 'がくこう');
show('学校 / がくこう', r);
r = ask('学校', 'vocabulary', 'reading', 'がこう');
show('学校 / がこう', r);
assert(r.keys.includes('read:gem') || r.keys.includes('read:long'));

// On/kun: 交じる read as こうじる.
r = ask('交じる', 'vocabulary', 'reading', 'こうじる');
show('交じる / こうじる', r);
assert(r.keys.includes('onkun:kun'), 'on used where kun is wanted');

// Irregular reading: 今日 きょう.
r = ask('今日', 'vocabulary', 'reading', 'こんにち');
show('今日 / こんにち', r);
assert(r.keys.includes('irregular:' + by('今日', 'vocabulary').id));

// Look-alike kanji: 未 answered with 末's meaning.
r = ask('未', 'kanji', 'meaning', ma.pm);
show('未 / meaning of 末', r);
assert(r.keys.includes('look:未|末'));

// Suffix tip.
const teki = subjects.find((s) => s.t === 'vocabulary' && s.c.endsWith('的') && s.c.length === 3);
r = E.analyze({ subject: teki, questionType: 'meaning', answer: 'economy' }, idx);
show(teki.c + ' / meaning', r);
assert(r.keys.includes('tip:的'));

// Aggregation: repeated mix-ups surface as patterns; one-offs don't.
const log = [
  ...Array(3).fill(0).map((_, i) => ({ ts: i, id: by('交じる', 'vocabulary').id, q: 'meaning', keys: [pk] })),
  { ts: 9, id: mi.id, q: 'meaning', keys: ['look:未|末'] },
];
const stats = [{ id: mi.id, mi: 4, ri: 2, ms: 1, rs: 1 }, { id: ma.id, mi: 3, ri: 1, ms: 1, rs: 2 }];
const pats = E.aggregate(log, stats, idx, { minRepeat: 2 });
console.log('\n— aggregate');
for (const p of pats) console.log(`  ${p.label}: ${p.title}  live=${p.live} wrong=${p.wrong}`);
assert(pats.some((p) => p.key === pk && p.live === 3));
assert(pats.some((p) => p.key === 'look:未|末'), 'look-alike from stats');

// Every verb pair the engine finds across all of WaniKani (sanity: count + a sample).
const seen = new Set();
for (const s of subjects) for (const p of E._.transitivityPartners(s, idx)) seen.add([s.id, p.id].sort().join('|'));
console.log('\nverb pairs found without parts-of-speech data:', seen.size);

console.log('\nall assertions passed');

// Conjugation.
const conj = (c, pos) => { const s = by(c, 'vocabulary'); if (pos) s.pos = pos; return E.inflect(s); };
let j = conj('交じる', ['intransitive verb', 'godan verb']);
console.log('\n交じる:', j.label, j.forms.map((f) => f.c).join(' '), '\n  ', j.note);
assert.strictEqual(j.forms[0].c, '交じります');
assert(j.note.includes('godan'));
j = conj('交ぜる', ['transitive verb', 'ichidan verb']);
console.log('交ぜる:', j.label, j.forms.map((f) => f.c).join(' '));
assert.strictEqual(j.forms[0].c, '交ぜます');
j = conj('行く', ['godan verb']);
assert.strictEqual(j.forms[3].c, '行って');
j = conj('話す', ['godan verb']);
assert.strictEqual(j.forms[2].c, '話した');
j = conj('高い', ['i adjective']);
assert.strictEqual(j.forms[1].c, '高かった');
console.log('conjugation ok');

// Reminders before answering never contain the answer.
const mz = by('交じる', 'vocabulary');
let rem = E.reminders(mz, 'meaning', [{ q: 'meaning', a: 'to mix something', keys: ['pair:2740|3463'] }], idx);
console.log('\nreminders 交じる:', rem.map((x) => x.text));
assert(rem.some((x) => x.kind === 'pair'));
for (const x of rem) for (const m of mz.m) assert(!x.text.toLowerCase().includes(m.toLowerCase()), 'spoils meaning: ' + x.text);
rem = E.reminders(mz, 'reading', [{ q: 'reading', a: 'こうじる', keys: ['onkun:kun'] }], idx);
for (const x of rem) assert(!x.text.includes('まじる'), 'spoils reading');
console.log('reminders 交じる reading:', rem.map((x) => x.text));
console.log('reminders ok');
