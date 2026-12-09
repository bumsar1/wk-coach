// Builds test/fixture/subjects.json + stats.json for the browser harness
// from the local WaniKani subject copy (same patches as engine.test.js).
const fs = require('fs'), path = require('path'), os = require('os');
const raw = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.keiko/wanikani/subjects.json'), 'utf8'));
const subjects = raw.map((x) => ({
  id: x.id, t: x.type, c: x.characters, lv: x.level, m: x.meanings, pm: x.meaning,
  r: (x.readings || []).map((r) => ({ r, p: r === x.reading, k: null })), pos: [], vs: [], cs: [],
}));
const by = (c, t) => subjects.find((s) => s.c === c && s.t === t);
const P = (c, t, f) => Object.assign(by(c, t), f);
P('交じる', 'vocabulary', { pos: ['intransitive verb', 'godan verb'] }); P('交ぜる', 'vocabulary', { pos: ['transitive verb', 'ichidan verb'] });
P('交わる', 'vocabulary', { pos: ['intransitive verb'] });
P('開く', 'vocabulary', { pos: ['intransitive verb', 'godan verb'] }); P('開ける', 'vocabulary', { pos: ['transitive verb', 'ichidan verb'] });
P('交', 'kanji', { r: [{ r: 'こう', p: true, k: 'onyomi' }, { r: 'まじ', p: false, k: 'kunyomi' }, { r: 'ま', p: false, k: 'kunyomi' }] });
P('学', 'kanji', { r: [{ r: 'がく', p: true, k: 'onyomi' }] }); P('校', 'kanji', { r: [{ r: 'こう', p: true, k: 'onyomi' }] });
P('今', 'kanji', { r: [{ r: 'こん', p: true, k: 'onyomi' }, { r: 'いま', p: false, k: 'kunyomi' }] });
P('日', 'kanji', { r: [{ r: 'にち', p: true, k: 'onyomi' }, { r: 'ひ', p: false, k: 'kunyomi' }, { r: 'か', p: false, k: 'kunyomi' }] });
const tree = by('木', 'radical'), one = by('一', 'radical');
const mi = by('未', 'kanji'), ma = by('末', 'kanji');
mi.vs = [ma.id]; ma.vs = [mi.id]; mi.cs = [tree.id, one.id]; ma.cs = [tree.id, one.id];
fs.writeFileSync(path.join(__dirname, 'fixture/subjects.json'), JSON.stringify(subjects));
const st = (c, t, mi_, ri, ms, rs) => ({ id: by(c, t).id, mi: mi_, ri, ms, rs, pc: 60 });
fs.writeFileSync(path.join(__dirname, 'fixture/stats.json'), JSON.stringify([
  st('交じる', 'vocabulary', 5, 2, 1, 2), st('交ぜる', 'vocabulary', 4, 1, 1, 1),
  st('未', 'kanji', 4, 2, 1, 1), st('末', 'kanji', 3, 1, 1, 2),
  st('今日', 'vocabulary', 0, 4, 3, 1), st('開ける', 'vocabulary', 3, 1, 1, 3), st('開く', 'vocabulary', 2, 2, 2, 1),
]));
console.log('fixture written:', subjects.length, 'subjects');
