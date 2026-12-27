'use strict';
/* What a book needs from the data (core#156), and the checks that keep a
 * statement and its source honest over time (core#148, core#149, core#158):
 * permanent ids, bibliography, day-level date claims, `asOf`, evidence phrases
 * and the sourcing figure. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const B = require('../build.js');
const { slug, newIds, addIds } = require('../scripts/add-ids.js');

const ROOT = path.join(__dirname, '..');
const { UI } = B;
const refs = new Map([['a', 1], ['b', 2]]);

/** Run the validator on a small sound dataset after `mutate`. */
function validate(mutate) {
  const src = ['book', 'paper'];
  const ref = (id, type) => ({ id, title: id, url: `https://example.org/${id}`, publisher: 'P', type });
  const d = {
    meta: { title: 'T', subtitle: 'S', description: 'D', language: 'en', lastUpdated: '2026-01-01', dataQualityNote: 'N' },
    facts: [{ label: 'L', value: 'V', sources: src }],
    events: [{ year: 1917, date: '1917-10-13', title: 'One', dateVerified: true, sources: src }, { year: 1918, title: 'Two', dateVerified: true, sources: src }],
    figures: [{ name: 'Ana', role: 'R', sources: src }, { name: 'Rui', role: 'R', sources: src }],
    references: [ref('book', 'book'), ref('paper', 'news')],
  };
  mutate(d);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'book-'));
  for (const s of ['scripts', 'data']) fs.mkdirSync(path.join(dir, s));
  fs.copyFileSync(path.join(ROOT, 'scripts', 'validate-data.js'), path.join(dir, 'scripts', 'validate-data.js'));
  fs.copyFileSync(path.join(ROOT, 'build.js'), path.join(dir, 'build.js'));
  fs.cpSync(path.join(ROOT, 'src'), path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'data', 'chronology.json'), JSON.stringify(d));
  const r = spawnSync(process.execPath, ['scripts/validate-data.js'], { cwd: dir, encoding: 'utf8' });
  fs.rmSync(dir, { recursive: true, force: true });
  return { ok: r.status === 0, out: r.stdout + r.stderr };
}

// ---- ids --------------------------------------------------------------------

test('ids and links are optional, and valid ones pass', () => {
  assert.equal(validate(() => {}).ok, true);
  const r = validate((d) => { d.events[0].id = 'one'; d.figures[0].id = 'ana'; d.events[0].figures = ['ana']; });
  assert.equal(r.ok, true, r.out);
});

test('the validator refuses a repeated or malformed id and a link to nobody', () => {
  const { ok, out } = validate((d) => {
    d.events[0].id = 'same'; d.events[1].id = 'same';
    d.figures[0].id = 'Not Kebab'; d.figures[1].id = 'rui';
    d.events[0].figures = ['nobody']; d.events[1].figures = ['rui', 'rui'];
  });
  assert.equal(ok, false);
  assert.match(out, /events\[1\]\.id duplicated: same/);
  assert.match(out, /figures\[0\]\.id must be kebab-case/);
  assert.match(out, /events\[0\]\.figures: no figure has the id "nobody"/);
  assert.match(out, /events\[1\]\.figures names someone twice/);
});

test('an event with an id can be linked to, in both layouts; without one nothing is added', () => {
  const ev = { year: 1917, title: 'One', sources: [] };
  assert.match(B.renderEventRow({ ...ev, id: 'one' }, refs, UI.en), /<tr id="event-one">/);
  assert.match(B.renderEventRow(ev, refs, UI.en), /<tr>/);
  assert.match(B.renderRiver([{ ...ev, id: 'one' }], null, refs, UI.en), /<div class="rv-card" id="event-one">/);
  assert.match(B.renderRiver([ev], null, refs, UI.en), /<div class="rv-card">/);
});

test('add-ids: short ids from the title, with the year only where two are alike', () => {
  assert.equal(slug("The 'hot summer' ordinations"), 'hot-summer-ordinations');
  assert.equal(slug('Fundação da Ordem em São Paulo'), 'fundacao-da-ordem-em-sao-paulo');
  assert.equal(slug('First general meeting under the name of the Knights'), 'first-general-meeting-under-the-name', 'cut at a word, never on "of the"');
  assert.equal(slug("Official pilgrimages authorized — 'not… an authentication', says the Holy See"), 'official-pilgrimages-authorized', 'a long title stops at its first clause');
  assert.equal(slug('August: children detained; an apparition is reported at Valinhos'), 'august-children-detained-an-apparition', 'unless that leaves one word');
  const ids = newIds([{ year: 1950, title: 'Congress' }, { year: -4, title: 'Congress' }, { year: -4, title: 'Congress' }, { year: 1960, title: '教' }, { year: 1950.5, title: 'Congress' }], 'events');
  assert.deepEqual([...ids.values()], ['congress', 'congress-4-bce', 'congress-4-bce-2', 'event', 'congress-2']);
});

test('add-ids: adds only ids, changes no other byte, and never changes an id', () => {
  const text = '{\n  "meta": { "events": [{ "x": "{ \\"" }] },\n  "events": [\n    {\n      "year": 1, "title": "A \\"b\\" {c}", "n": [{ "title": "inner" }]\n    },\n    { "id": "kept", "year": 2, "title": "A b c" }\n  ],\n  "figures": [{"name": "Ana", "t": [1,  2]}]\n}\n';
  const { text: out, added } = addIds(text);
  assert.deepEqual(added.map((a) => a[2]), ['b-c', 'ana']);
  assert.ok(out.includes('    {\n      "id": "b-c",\n      "year": 1, "title"'));
  assert.equal(out.replace('      "id": "b-c",\n', '').replace('"id": "ana", ', ''), text);
  assert.equal(addIds(out).text, out, 'a second run changes nothing');
});

// ---- bibliography -------------------------------------------------------------

test('a reference prints its author and date of issue, and marks its language', () => {
  const r = { id: 'a', title: 'T', url: 'https://e.org', publisher: 'P', type: 'book' };
  const full = { ...r, author: 'Silva, Ana', issued: '2001-05', lang: 'pt' };
  assert.match(B.renderReference(full, 1, {}, UI.pt), /Silva, Ana · P · maio de 2001 · livro/);
  assert.match(B.renderReference(full, 1, {}, UI.en), /hreflang="pt" lang="pt"/);
  assert.match(B.renderReference(r, 1, {}, UI.en), /<a href="https:\/\/e\.org" rel=.*\n.*<span class="ref-meta">P · book<\/span>/);
});

test('the validator checks the bibliographic fields', () => {
  const good = validate((d) => Object.assign(d.references[0], { author: 'Silva, Ana', issued: '1917', lang: 'pt-BR', evidence: 'three words here' }));
  assert.equal(good.ok, true, good.out);
  const { out } = validate((d) => Object.assign(d.references[0], { author: ['x'], issued: '2001-02-30', lang: 'Portuguese', evidence: '  a ' }));
  const nested = validate((d) => { d.philosophers = { references: [{ id: 'z', evidence: 42 }] }; });
  assert.match(nested.out, /philosophers\.references\[0\]\.evidence must be/, 'a second list of references too');
  for (const k of ['author', 'issued', 'lang', 'evidence']) assert.match(out, new RegExp(`references\\[0\\]\\.${k} must be`));
});

test('dates are written out in each language, and only when real', () => {
  assert.equal(B.formatDate('2026-12-26', UI.en), '26 December 2026');
  assert.equal(B.formatDate('2026-12-26', UI.es), '26 de diciembre de 2026');
  assert.equal(B.formatDate('2026-12-01', UI.pt), '1º de dezembro de 2026');
  assert.equal(B.formatDate('1917', UI.pt), '1917');
  assert.deepEqual(B.parseDate('2024-02-29'), [2024, 2, 29]);
  for (const bad of ['2023-02-29', '2023-13', '0000', '2023-1-1', 2023]) assert.equal(B.parseDate(bad), null, String(bad));
});

// ---- day-level date claims ------------------------------------------------------

const CLAIMS = {
  year: 1917, date: '1917-10-13',
  dateClaims: [
    { year: 1917, date: '1917-10-13', by: 'The newspaper', sources: ['a'] },
    { year: 1917, date: '1917-10-11', toDate: '1917-10-12', by: 'The diary', sources: ['b'] },
  ],
};

test('claims about days are drawn on a scale of days, in date order', () => {
  const html = B.renderDateClaims(CLAIMS, refs, UI.pt);
  assert.match(html, /<span>11 de outubro de 1917 – 13 de outubro de 1917<\/span>/);
  assert.ok(html.indexOf('The diary') < html.indexOf('The newspaper'));
  assert.match(html, /<i class="rv-cr" style="left:0%;width:50%">/);
  assert.match(html, /<b style="left:100%">/);
  const at = (from, date, to, year = 1917) => B.renderDateClaims({ year, date, dateClaims: [{ year, date: from, by: 'X', sources: [] }, { year, date: to, by: 'Y', sources: [] }] }, refs, UI.en);
  assert.match(at('1917-02-28', '1917-03-01', '1917-03-02'), /<b style="left:50%">/, '1917 has no 29 February');
  assert.match(at('2024-02-28', '2024-02-29', '2024-03-02', 2024), /<b style="left:33.3%">/, '2024 has');
  assert.deepEqual(B.dateSpan('1917-02').map((n) => new Date(n * 86400000).toISOString().slice(0, 10)), ['1917-02-01', '1917-02-28']);
  assert.equal(B.claimSpan({ year: 1 })[0] - B.claimSpan({ year: -1 })[1], 1, '1 BCE ends the day before year 1');
  assert.equal(new Date(B.claimSpan({ year: 30 })[0] * 86400000).getUTCFullYear(), 30, 'not 1930');
  assert.doesNotMatch(B.renderDateClaims({ ...CLAIMS, date: '1917' }, refs, UI.pt), /<b /, 'a year has no place on a scale of days');
});

test('the validator holds day-level claims to their year and the event to the claims', () => {
  const src = ['book'];
  const good = validate((d) => { d.events[0].dateClaims = CLAIMS.dateClaims.map((c) => ({ ...c, sources: src })); });
  assert.equal(good.ok, true, good.out);
  const { out } = validate((d) => {
    d.events[0].date = '1917-05-13';
    d.events[0].dateClaims = CLAIMS.dateClaims.map((c) => ({ ...c, sources: src }));
    d.events[1].dateClaims = [
      { year: 1918, date: '1917-10-13', by: 'X', sources: src }, { year: 1918, date: '1918-02-30', by: 'X', sources: src },
      { year: 1918, date: '1918-03-02', toDate: '1918-03-01', by: 'X', sources: src }, { year: 1918, toDate: '1918-03-01', by: 'X', sources: src }];
  });
  const month = (date) => validate((d) => { Object.assign(d.events[0], { date, dateClaims: CLAIMS.dateClaims.map((c) => ({ ...c, sources: src })) }); }).out;
  assert.match(month('1917-05'), /events\[0\]\.date 1917-05 lies outside its dateClaims/);
  assert.doesNotMatch(month('1917-10'), /lies outside/, 'a month that touches the claims is fine');
  assert.match(out, /events\[0\]\.date 1917-05-13 lies outside its dateClaims/);
  assert.match(out, /dateClaims\[0\]\.date 1917-10-13 is not in its year 1918/);
  assert.match(out, /dateClaims\[1\]\.date must be a real date/);
  assert.match(out, /dateClaims\[2\]\.toDate is before its date/);
  assert.match(out, /dateClaims\[3\]\.toDate needs a date/);
});

// ---- asOf -----------------------------------------------------------------------

test('a statement about the present prints its date wherever the validator accepts one', () => {
  const asOf = '2026-12-26';
  const want = /\(as of 26 December 2026\)/;
  assert.match(B.renderEventRow({ year: 1, title: 'x', sources: [], asOf }, refs, UI.en), want);
  assert.match(B.renderRiver([{ year: 1, title: 'x', sources: [], asOf }], null, refs, UI.en), want);
  assert.match(B.renderFigureCard({ name: 'x', role: 'y', asOf }, refs, UI.en), want);
  assert.match(B.renderOrgCard({ name: 'x', relation: 'y', asOf }, refs, UI.en), want);
  assert.match(B.renderLineageNode({ name: 'x', asOf }, refs, UI.en), want);
  assert.match(B.renderLineageSection({ note: 'n', trees: [{ title: 't', root: { name: 'x', status: 's', asOf } }] }, refs, UI.pt), /situação em 26 de dezembro de 2026/);
  assert.match(B.renderApprovalLadder({ stages: [{ label: 'x', status: 'pending', sources: ['a'], asOf }] }, refs, UI.en), want);
  const page = B.renderPage({
    meta: { title: 't' }, events: [], figures: [], references: [],
    facts: [{ label: 'f', value: 'v', asOf }], disambiguation: { items: [{ title: 'd', text: 'e', asOf }] },
  }, {}, { lang: 'en' });
  assert.equal(page.match(/\(as of 26 December 2026\)/g).length, 2, 'fact and disambiguation');
  assert.equal(B.renderAsOf({}, UI.en), '');
});

test('an old statement is a warning, a wrong or invisible date an error', () => {
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const old = validate((d) => { d.figures[0].asOf = '2020-01-01'; d.figures[1].asOf = day(0); });
  assert.equal(old.ok, true, old.out);
  assert.match(old.out, /1 statement\(s\)[\s\S]*figures\[0\] "Ana" \(as of 2020-01-01\)/);
  const { out } = validate((d) => { d.figures[0].asOf = '2026-12'; d.facts[0].asOf = day(9); d.references[0].asOf = day(0); });
  assert.match(out, /figures\[0\]\.asOf must be a real date/);
  assert.match(out, /facts\[0\]\.asOf .* is in the future/);
  assert.match(out, /references\[0\]\.asOf is not printed there/);
  // A date is accepted on the record that prints it, not on what contains it.
  const asOf = day(0);
  const sources = ['book'];
  const tree = () => ({ note: 'n', trees: [{ title: 't', sources, root: { name: 'x', sources, asOf, children: [{ name: 'y', sources, asOf }] } }] });
  const fine = validate((d) => {
    d.lineage = tree();
    d.disambiguation = { items: [{ title: 'd', text: 'e', sources, asOf }] };
    d.approvalLadder = { stages: [{ label: 'x', status: 'pending', sources: ['book'], asOf }] };
  });
  assert.equal(fine.ok, true, fine.out);
  const wrong = validate((d) => {
    d.asOf = asOf;
    d.lineage = { ...tree(), asOf };
    d.lineage.trees[0].asOf = asOf;
    d.disambiguation = { items: [{ title: 'd', text: 'e' }], asOf };
    d.approvalLadder = { stages: [{ label: 'x', status: 'pending', sources: ['book'] }], asOf };
    d.events[0].dateClaims = CLAIMS.dateClaims.map((c) => ({ ...c, sources: ['book'], asOf }));
  }).out;
  for (const at of ['asOf', 'lineage.asOf', 'lineage.trees[0].asOf', 'disambiguation.asOf', 'approvalLadder.asOf', 'events[0].dateClaims[0].asOf']) {
    assert.ok(wrong.includes(` ${at} is not printed there`), `${at}\n${wrong}`);
  }
});

test('six months are counted by the calendar', () => {
  const at = (asOf, now) => B.staleStatements({ facts: [{ asOf }] }, new Date(now)).length;
  assert.equal(at('2026-06-26', '2026-12-26'), 0);
  assert.equal(at('2026-06-25', '2026-12-26'), 1);
  assert.equal(at('2026-02-28', '2026-08-31'), 0, 'held to the end of a shorter month');
});

// ---- sourcing figure --------------------------------------------------------------

const REFS = [['b1', 'book'], ['b2', 'book'], ['n', 'news'], ['e1', 'encyclopedia'], ['e2', 'encyclopedia']].map(([id, type]) => ({ id, type }));
const EVENTS = [['b1', 'n'], ['b1', 'b2'], ['b1'], ['b1', 'b1'], ['e1'], ['e1', 'e2'], ['e1', 'b1'], ['https://x.org', 'b1']]
  .map((sources, i) => ({ year: i < 4 ? 1900 : 1951, sources }));

test('each event is classed by the references it cites', () => {
  const { totals, rows, max } = B.layoutSourcing({}, EVENTS, REFS);
  assert.deepEqual(totals, { kinds: 3, several: 1, single: 2, encyclopedia: 2, total: 8 });
  assert.equal(max, 4);
  const alias = B.layoutSourcing({}, [{ year: 1900, sources: ['b1', 'https://b.org/1'] }], [{ id: 'b1', type: 'book', url: 'https://b.org/1' }]);
  assert.equal(alias.totals.single, 1, 'an id and its own address are one source');
  assert.deepEqual(rows.map((r) => r.type), ['decade', 'break', 'decade'], 'gaps fall where the other figures put them');
});

test('the figure prints every count, says it does not grade, and is absent without its key', () => {
  assert.equal(B.renderSourcing(undefined, EVENTS, REFS, UI.en), '');
  for (const lang of ['en', 'es', 'pt']) {
    const html = B.renderSourcing({ note: 'own note' }, EVENTS, REFS, UI[lang]);
    for (const k of B.SOURCING_CLASSES) assert.ok(UI[lang].srcKinds[k] && html.includes(UI[lang].srcKinds[k]), `${lang}: ${k}`);
    assert.ok(html.includes(UI[lang].srcCaption(8)), `${lang}: the caption stays when a site replaces the intro`);
  }
  const html = B.renderSourcing({}, EVENTS, REFS, UI.en);
  assert.match(html, /1900s<\/a><\/th>.*<\/td><td>1<\/td><td>1<\/td><td>2<\/td><td><span class="src-zero">0<\/span><\/td><\/tr>/);
});

// ---- dates under a name (core#163) ---------------------------------------------------

test('dates under a name are translated when they hold words, and only there', () => {
  const data = { figures: [{ name: 'Ana', dates: 'b. 1973', role: 'R' }, { name: 'Rui', dates: '1894–1971' }], other: { dates: 'b. 1973' } };
  assert.deepEqual(B.collectTranslatable(data), ['b. 1973', 'R']);
  const out = B.localizeData(data, { 'b. 1973': 'n. 1973', '1894–1971': 'WRONG', R: 'P' }, 'pt');
  assert.deepEqual([out.figures[0].dates, out.figures[0].role, out.figures[1].dates, out.other.dates], ['n. 1973', 'P', '1894–1971', 'b. 1973']);
});

// ---- what used to pass unseen (core#171) --------------------------------------

test('the validator refuses a ladder step that cites an unknown reference', () => {
  const step = (st) => validate((d) => { d.approvalLadder = { stages: [{ label: 'Bishop', status: 'favourable', ...st }] }; });
  assert.equal(step({ sources: ['book'] }).ok, true);
  assert.equal(validate((d) => { d.approvalLadder = { stages: [{ label: 'Rome', status: 'not-found', noDocument: 'Searched X.' }] }; }).ok, true, 'a step may say why it cites nothing');
  const bad = step({ sources: ['nobody'] });
  assert.equal(bad.ok, false);
  assert.match(bad.out, /approvalLadder\.stages\[0\]\.sources: unknown reference id "nobody"/);
});

test('the validator refuses an unsourced disambiguation item and an impossible lastUpdated', () => {
  const item = (sources) => validate((d) => { d.disambiguation = { items: [{ title: 'T', text: 'x', sources }] }; });
  assert.equal(item(['book']).ok, true);
  for (const none of [undefined, []]) assert.match(item(none).out, /disambiguation\.items\[0\]\.sources/);
  assert.match(validate((d) => { d.meta.lastUpdated = '2026-02-30'; }).out, /meta\.lastUpdated/);
});
