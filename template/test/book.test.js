'use strict';
/* The book compiler (core#157, ADR-0011): what it refuses, and that a site
 * without a plan is left alone. The printed pages are checked in core's
 * tools/rendered.test.js, which has a browser. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const B = require('../build.js');
const { compile, readPdf, printFaults, quotes } = require('../scripts/book.js');

const ROOT = path.join(__dirname, '..');

/** A small sound book: chapter one written, chapter two planned, one event left out. */
function sound() {
  const ref = (id, extra) => ({ id, title: `Title of ${id}`, url: `https://example.org/${id}`, publisher: 'Press', type: 'book', ...extra });
  const ev = (id, year, extra) => ({ id, year, title: `Event ${id}`, text: `Text ${id}`, dateVerified: true, sources: ['ann'], threads: ['lane'], ...extra });
  const data = {
    meta: { title: 'Site', subtitle: 'S', description: 'D', language: 'en', lastUpdated: '2026-01-02', siteUrl: 'https://example.org/site/', dataQualityNote: 'N',
      threads: { note: 'Note', lanes: [{ id: 'lane', label: 'Lane', basis: 'Basis', sources: ['bob'] }] } },
    facts: [],
    events: [ev('one', 1901, { date: '1901-02-03', figures: ['ana'] }), ev('two', 1902, { dateVerified: false }), ev('three', 1903), ev('four', 1904)],
    figures: [{ id: 'ana', name: 'Ana', role: 'Role', sources: ['ann'] }],
    references: [ref('ann', { author: 'Zed, Ann', issued: '1950-06' }), ref('bob', { publisherNote: 'Note with a [[term|word]]' }), ref('cat')],
    sourcing: {},
  };
  const plan = {
    title: { en: 'The Book', pt: 'O Livro' },
    parts: [{ title: { en: 'Part', pt: 'Parte' }, chapters: [
      { id: 'first', status: 'written', title: { en: 'First', pt: 'Primeiro' }, events: ['one', 'two'] },
      { id: 'second', status: 'planned', title: { en: 'Second', pt: 'Segundo' }, events: ['three'] },
    ] }],
    omitted: [{ event: 'four', reason: { en: 'A reason', pt: 'Um motivo' } }],
    figures: [{ id: 'fig', key: 'threads', title: { en: 'Lanes', pt: 'Fios' } }],
    people: [{ id: 'ana', index: 'Ana' }, { id: 'rui', index: 'Rui' }],
  };
  const files = { 'first.md': '{{event:one}} He said "yes" to [Rui](person:rui). [@ann, p. 3; @cat]\n\n## Later\n\n{{event:two}} Then *more* ({{see:one}}, {{see:three}}). [@ann]\n\n{{figure:fig}}' };
  const dict = Object.fromEntries(B.collectTranslatable(data).map((s) => [s, `PT ${s}`]));
  return { data, plan, files, dict };
}

/** Compile the sound book after `change`. */
function run(change = () => {}, opts = {}) {
  const s = sound();
  change(s);
  const r = compile({ data: s.data, dict: s.dict, plan: s.plan, prose: (f) => s.files[f], lang: 'pt', draft: true, ...opts });
  return { ...r, all: r.errors.join('\n') };
}
const addProse = (text) => (s) => { s.files['first.md'] += `\n\n${text}`; };

test('a sound book compiles, with its notes, figure, sources and index', () => {
  const r = run();
  assert.deepEqual(r.errors, []);
  const html = r.render({ 'ev-one': 7, 'pp-ana-1': 7, 'pp-rui-1': 7, 'ch-first': 5 });
  assert.match(html, /<li id="n-first-1">Zed, Ann\. <cite lang="en">Title of ann<\/cite>\. Press, junho de 1950, p\. 3\. <cite[^>]*>Title of cat/);
  assert.match(html, /<li id="n-first-2"><cite[^>]*>Title of ann<\/cite> \(nota 1\)\.<\/li>/, 'a second citation points to the first');
  assert.match(html, /ver p\. 7/, 'a link to a told event gives its page');
  assert.match(html, /ver capítulo 2/, 'a link into an unwritten chapter gives its number');
  assert.match(html, /Figura 1\./);
  // The figure cites the numbered list of sources: Title of bob comes first.
  assert.match(html, /<li id="ref-1"><cite[^>]*>Title of bob/);
  assert.match(html, />\[1\]<\/a>/);
  assert.match(html, /PT Note with a/);
  assert.match(html, /<li>Ana, <a href="#pp-ana-1">7<\/a><\/li>\n<li>Rui, /, 'people of an event are indexed too');
  assert.match(html, /Um motivo/, 'what was left out is printed, with its reason');
  assert.doesNotMatch(html, /[⟪⟦]|\[\[/);
});

test('it fails on an event neither placed nor left out with a reason', () => {
  assert.match(run((s) => { s.plan.parts[0].chapters[1].events = []; }).all, /event "three" is in no chapter and is not left out with a reason/);
  assert.match(run((s) => { delete s.plan.omitted[0].reason; }).all, /event "four" is left out without a reason/);
  assert.match(run((s) => { delete s.data.events[2].id; }).all, /has no id: run node scripts\/add-ids\.js/);
  assert.match(run((s) => { s.plan.parts[0].chapters[1].events.push('one'); }).all, /event "one" is already placed/);
});

test('it fails when a written chapter skips an event the plan gives it', () => {
  assert.match(run((s) => { s.files['first.md'] = s.files['first.md'].replace('{{event:two}}', ''); }).all, /never tells event "two"/);
  assert.match(run(addProse('{{event:three}} x [@ann]')).all, /tells event "three", which the plan does not place there/);
});

test('it fails on a citation that does not resolve', () => {
  assert.match(run(addProse('Text. [@nobody]')).all, /citation does not resolve: no reference has the id "nobody"/);
  assert.match(run(addProse('Text. [@Not An Id]')).all, /cannot read the citation/);
});

test('it fails on an unknown event, figure or person', () => {
  assert.match(run((s) => { s.plan.parts[0].chapters[1].events.push('ghost'); }).all, /no event has the id "ghost"/);
  assert.match(run(addProse('See {{see:ghost}}. [@ann]')).all, /\{\{see:ghost\}\}: no event has that id/);
  assert.match(run(addProse('{{figure:ghost}}')).all, /no figure has the id "ghost"/);
  assert.match(run((s) => { s.plan.figures[0].key = 'constructor'; }).all, /unknown key "constructor"/);
  assert.match(run((s) => { s.plan.figures[0].key = 'lineage'; }).all, /nothing to draw for "lineage"/);
  assert.match(run(addProse('[X](person:ghost) [@ann]')).all, /no entry for "ghost"/);
});

test('it fails on a leftover marker', () => {
  for (const m of ['[[term]]', '[[term|word]]', '[[', '{{evnt:one}}', '{{', '[@ann', '[x](persn:ana)']) {
    assert.match(run(addProse(`Text ${m}`)).all, /leftover marker in the text/, m);
  }
});

test('it fails on a missing translation, naming the string', () => {
  assert.match(run((s) => { delete s.dict['Event two']; }).all, /missing translation \(pt\): data\/i18n\/pt\.json has no entry for "Event two"/);
  assert.match(run((s) => { delete s.plan.parts[0].chapters[1].title.pt; }).all, /missing translation \(pt\): data\/book\.json parts\[0\]\.chapters\[1\]\.title — "Second"/);
  assert.match(run((s) => { delete s.files['first.md']; }).all, /missing translation \(pt\): book\/pt\/first\.md/);
  assert.deepEqual(run((s) => { s.dict = {}; }, { lang: 'en' }).errors, [], 'English needs no dictionary');
});

test('a draft shows an unwritten chapter as such; the final book refuses it', () => {
  assert.match(run().render(), /Este capítulo ainda não foi escrito/);
  assert.match(run().render(), /Segundo <i>\(não escrito\)<\/i>/);
  assert.match(run(() => {}, { draft: false }).all, /chapter "second" is not written/);
  const done = run((s) => {
    s.plan.parts[0].chapters[1].status = 'written';
    s.files['second.md'] = '{{event:three}} Told. [@ann]';
  }, { draft: false });
  assert.deepEqual(done.errors, []);
  assert.doesNotMatch(done.render(), /não escrito|Rascunho/);
});

test('it warns, without failing, on a paragraph with no citation and a source with no author', () => {
  const r = run(addProse('A bare claim.'));
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some((w) => /no citation in the paragraph "A bare claim/.test(w)));
  assert.ok(r.warnings.some((w) => /"cat" has no author/.test(w)));
});

test('a source in the private archive is refused', () => {
  assert.match(run((s) => { s.data.references[2].url = 'https://github.com/cronologia/archive/blob/main/x'; }).all, /points into the private archive/);
});

test('quotation marks are set for print', () => {
  assert.equal(quotes('«juramento» ("bogus oath") d\'água \'x\'', 'pt'), '“juramento” (“bogus oath”) d’água ‘x’');
  assert.equal(quotes('«sí»', 'es'), '«sí»');
});

test('a fault only the printed page shows is reported', () => {
  assert.deepEqual(printFaults({ scale: 1, fonts: ['SourceSerif4-Regular'] }), []);
  assert.match(printFaults({ scale: 2 / 3, fonts: [] })[0], /shrank the whole book to 67%/);
  assert.match(printFaults({ scale: null, fonts: [] })[0], /cannot read the scale/);
  assert.match(printFaults({ scale: 1, fonts: ['Liberation'] })[0], /Liberation/);
  assert.equal(readPdf(Buffer.from('not a pdf')).count, 1);
});

test('a site without a plan is not affected', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nobook-'));
  for (const f of ['build.js', 'src', 'scripts']) fs.cpSync(path.join(ROOT, f), path.join(dir, f), { recursive: true });
  fs.mkdirSync(path.join(dir, 'data'));
  const { data, plan, files } = sound();
  fs.writeFileSync(path.join(dir, 'data', 'chronology.json'), JSON.stringify(data));
  const list = () => fs.readdirSync(dir, { recursive: true }).map(String).sort().map((f) => {
    const p = path.join(dir, f);
    return [f, fs.statSync(p).isFile() ? fs.readFileSync(p, 'base64') : ''];
  });
  const node = (...args) => spawnSync(process.execPath, args, { cwd: dir, encoding: 'utf8' });
  assert.equal(node('build.js').status, 0);
  const before = list();
  const r = node('scripts/book.js', 'pt');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /no data\/book\.json/);
  assert.deepEqual(list(), before, 'nothing was written');
  // And with a plan, the site itself still builds to the same bytes.
  fs.writeFileSync(path.join(dir, 'data', 'book.json'), JSON.stringify(plan));
  fs.mkdirSync(path.join(dir, 'book', 'en'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'book', 'en', 'first.md'), files['first.md']);
  assert.equal(node('build.js').status, 0);
  assert.deepEqual(list().filter(([f]) => f.startsWith('docs')), before.filter(([f]) => f.startsWith('docs')));
  // The command line: a draft passes, the final book is refused with status 1.
  const draft = node('scripts/book.js', 'en', '--draft', '--html');
  assert.equal(draft.status, 0, draft.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'book', 'out', 'book-en-draft.html')));
  assert.equal(node('scripts/book.js', 'en').status, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

const planFile = path.join(ROOT, 'data', 'book.json');
test('this site\'s own book compiles as a draft', { skip: !fs.existsSync(planFile) && 'no data/book.json' }, () => {
  const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'data', f), 'utf8'));
  const langs = fs.readdirSync(path.join(ROOT, 'book')).filter((l) => B.LOCALES.includes(l));
  assert.ok(langs.length, 'a plan needs prose in at least one language');
  for (const lang of langs) {
    const r = compile({ data: read('chronology.json'), dict: B.loadDict(lang), plan: read('book.json'), lang, draft: true,
      prose: (f) => { const p = path.join(ROOT, 'book', lang, f); return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null; } });
    assert.deepEqual(r.errors, [], lang);
  }
});

test('a date range is written out, whatever form the dataset uses', () => {
  const said = { pt: B.UI.pt, en: B.UI.en, es: B.UI.es };
  for (const [lang, value, want] of [
    ['pt', '1919-04-28 – 1919-06-15', '28 de abril a 15 de junho de 1919'],
    ['es', '1919-04-28/06-15', '28 de abril al 15 de junio de 1919'],
    ['en', '1919-04-28/1919-06-15', '28 April to 15 June 1919'],
    ['pt', '1972-11-15/22', '15 a 22 de novembro de 1972'],
    ['pt', '1972-11-15/8', '1972-11-15/8'],
    ['pt', '1972-11-15/1-20', '1972-11-15/1-20'],
    ['es', '1972-11-01/22', '1 al 22 de noviembre de 1972'],
    ['pt', '2020-04/07', 'abril a julho de 2020'],
    ['es', '2020-04/07', 'abril a julio de 2020'],
    ['en', '2016-07/2017-10', 'July 2016 to October 2017'],
    ['pt', '1938-12-30/1939-01-01', '30 de dezembro de 1938 a 1º de janeiro de 1939'],
    // Not ranges of real dates, or already readable: unchanged.
    ['pt', '1925/1927', '1925/1927'], ['pt', '1980–1993', '1980–1993'], ['pt', 'c. 1732', 'c. 1732'],
    ['pt', '1919-06-15/04-28', '1919-06-15/04-28'], ['pt', '1919-02-28/31', '1919-02-28/31'],
  ]) assert.equal(B.formatDate(value, said[lang]), want, `${lang} ${value}`);
  const r = run((s) => { s.data.events[0].date = '1901-02-03/05'; });
  assert.match(r.render({}), /3 a 5 de fevereiro de 1901/);
});

test('an ampersand in a page reference is part of the reference', () => {
  const r = run(addProse('More. [@ann, plates A & B; @cat, "x" & y]'));
  assert.deepEqual(r.errors, []);
  assert.match(r.render({}), /plates A &amp; B\.[^\n]*“x” &amp; y\./);
});

test('a figure that cites a bare address prints the address', () => {
  const url = "https://www.example.net/a/page?x=1&y=2/O'Reilly/<x>";
  const r = run((s) => { s.data.meta.threads.lanes[0].sources = ['bob', url]; });
  assert.deepEqual(r.errors, []);
  const text = r.render({}).replace(/<wbr>/g, '');
  assert.match(text, /\[example\.net\/a\/page\?x=1&amp;y=2\/O&#39;Reilly\/&lt;x&gt;\]/);
  assert.doesNotMatch(text, /\[web\]/);
});

test('a copy kept under another address says so', () => {
  const archives = { 'https://example.org/ann': { archiveUrl: 'https://web.archive.org/web/20260101000000/https://example.org/new', timestamp: '20260101000000', via: 'https://example.org/new' } };
  assert.match(run(() => {}, { archives }).render({}), /arquivado em 1º de janeiro de 2026<\/a> \(cópia guardada em outro endereço da página\)/);
});
