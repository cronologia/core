'use strict';
// Unit tests for the offline helpers of scripts/check-links.js: title parsing,
// the soft-404 heuristic, status classification, the Wayback-availability
// parser, and the archive-priority rule. No network is touched.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  deriveUserAgent, headerSafe, extractTitle, decodeEntities, titleTokens, titleSimilarity,
  looksLikeNotFound, isSoftRedirect, classifyStatus, parseWaybackAvailable,
  isPriorityArchive, summarize, toMarkdown,
  pageText, textKind, foldText, hasEvidence, charsetOf, rawSnapshotUrl, checkReference, collectReferences,
} = require('../scripts/check-links.js');

// ---- User-Agent ------------------------------------------------------------

test('deriveUserAgent names the project and has a contact URL', () => {
  assert.match(deriveUserAgent('RCC Brasil'), /^cronologia-check-links\/1\.0 \(RCC Brasil; \+https:\/\/github\.com\/cronologia\)$/);
  assert.match(deriveUserAgent(''), /Cronologia project/);
  assert.match(deriveUserAgent(undefined), /Cronologia project/);
});

test('deriveUserAgent is always a valid HTTP header value (no em dash / accents)', () => {
  // Regression: a title with U+2014 or accents made fetch throw a ByteString
  // error, silently reporting every reference as inconclusive.
  for (const title of ['São Pio X — Cronologia', 'RCC — Cronologia', 'Perennialism — Cronologia']) {
    const ua = deriveUserAgent(title);
    assert.ok(/^[\x20-\x7e]*$/.test(ua), `UA must be printable ASCII: ${ua}`);
    assert.doesNotThrow(() => new Headers({ 'User-Agent': ua }));
  }
  // headerSafe folds diacritics and normalizes dashes; ASCII passes through.
  assert.equal(headerSafe('São Pio X — Cronologia'), 'Sao Pio X - Cronologia');
  assert.equal(headerSafe('RCC Brasil'), 'RCC Brasil');
});

// ---- title parsing ---------------------------------------------------------

test('extractTitle pulls and normalizes the first <title>', () => {
  assert.equal(extractTitle('<html><head><title>  Hello\n  World </title></head>'), 'Hello World');
  assert.equal(extractTitle('<TITLE>Case &amp; Entities &#39;ok&#39;</TITLE>'), "Case & Entities 'ok'");
  assert.equal(extractTitle('<title data-x="1">Attr title</title>'), 'Attr title');
  assert.equal(extractTitle('<p>no title here</p>'), '');
  assert.equal(extractTitle(null), '');
});

test('decodeEntities handles the common title entities', () => {
  assert.equal(decodeEntities('a &amp; b &mdash; c &nbsp;d'), 'a & b — c  d');
});

// ---- similarity ------------------------------------------------------------

test('titleTokens drops short words and stopwords', () => {
  assert.deepEqual([...titleTokens('The History of the Renewal')].sort(), ['history', 'renewal']);
});

test('titleSimilarity measures shared tokens against the smaller set', () => {
  assert.equal(titleSimilarity('History of the Renewal', 'The Renewal History — Home'), 1);
  assert.equal(titleSimilarity('Charismatic Renewal Brazil', 'Buy cheap domains now'), 0);
  assert.equal(titleSimilarity('', 'anything'), null, 'no usable tokens => null');
  assert.equal(titleSimilarity('Renewal', ''), null);
});

// ---- not-found / soft-404 --------------------------------------------------

test('looksLikeNotFound spots generic error/parking pages', () => {
  assert.equal(looksLikeNotFound('404 Not Found'), true);
  assert.equal(looksLikeNotFound('Page not found'), true);
  assert.equal(looksLikeNotFound('This domain is for sale'), true);
  assert.equal(looksLikeNotFound('Access Denied'), true);
  assert.equal(looksLikeNotFound('History of the Charismatic Renewal'), false);
  assert.equal(looksLikeNotFound(''), false);
});

test('isSoftRedirect flags redirects to unrelated content but not clean same-URL pages', () => {
  // Redirect to a page whose title no longer matches -> suspect.
  assert.equal(isSoftRedirect({ redirected: true, expectedTitle: 'Grupo de Puebla — Declaración', actualTitle: 'Inicio | Portal' }), true);
  // Redirect to a matching title -> fine.
  assert.equal(isSoftRedirect({ redirected: true, expectedTitle: 'Grupo de Puebla Declaración', actualTitle: 'Declaración del Grupo de Puebla' }), false);
  // Not-found title even without a redirect -> suspect.
  assert.equal(isSoftRedirect({ redirected: false, expectedTitle: 'X', actualTitle: '404 Not Found' }), true);
  // A work called "Error" is exempt under its own name only.
  assert.equal(isSoftRedirect({ redirected: false, expectedTitle: 'A Grave Error', actualTitle: 'A Grave Error, by X' }), false);
  assert.equal(isSoftRedirect({ redirected: false, expectedTitle: 'A Grave Error', actualTitle: '404 Not Found' }), true);
  assert.equal(isSoftRedirect({ redirected: false, expectedTitle: 'A Grave Error', actualTitle: 'Error 404' }), true);
  assert.equal(isSoftRedirect({ redirected: false, expectedTitle: 'A Grave Error', actualTitle: 'A Grave Error — 404 Not Found' }), true);
  assert.equal(classifyStatus(416), 'inconclusive', 'a refused range is not a missing page');
  // Same URL, no title to compare -> never cry wolf.
  assert.equal(isSoftRedirect({ redirected: true, expectedTitle: 'X', actualTitle: '' }), false);
  assert.equal(isSoftRedirect({ redirected: false, expectedTitle: 'X', actualTitle: 'Y' }), false);
});

// ---- status classification -------------------------------------------------

test('classifyStatus treats 403/429/5xx as inconclusive, real 4xx as dead', () => {
  assert.equal(classifyStatus(200), 'ok');
  assert.equal(classifyStatus(204), 'ok');
  assert.equal(classifyStatus(301), 'ok'); // final 3xx (redirects are followed)
  assert.equal(classifyStatus(403), 'inconclusive');
  assert.equal(classifyStatus(429), 'inconclusive');
  assert.equal(classifyStatus(408), 'inconclusive');
  assert.equal(classifyStatus(500), 'inconclusive');
  assert.equal(classifyStatus(503), 'inconclusive');
  // 405/501 refuse the METHOD, not the resource. check-links already retries
  // them with GET, so classifying them dead contradicted its own probe logic —
  // and it did: a live, readable article was reported DEAD 405 because the
  // origin rejects HEAD from a non-browser client (cronologia/olavo#9).
  assert.equal(classifyStatus(405), 'inconclusive');
  assert.equal(classifyStatus(501), 'inconclusive');
  assert.equal(classifyStatus(404), 'dead');
  assert.equal(classifyStatus(410), 'dead');
  assert.equal(classifyStatus(0), 'inconclusive'); // network error / timeout
});

// ---- Wayback availability parsing ------------------------------------------

test('parseWaybackAvailable reads a snapshot and forces https', () => {
  const snap = parseWaybackAvailable({ archived_snapshots: { closest: { available: true, url: 'http://web.archive.org/web/2020/https://x.org', timestamp: '20200101000000' } } });
  assert.deepEqual(snap, { archiveUrl: 'https://web.archive.org/web/2020/https://x.org', timestamp: '20200101000000' });
  assert.equal(parseWaybackAvailable({ archived_snapshots: {} }), null);
  assert.equal(parseWaybackAvailable({ archived_snapshots: { closest: { available: false } } }), null);
  assert.equal(parseWaybackAvailable({}), null);
});

// ---- archive priority ------------------------------------------------------

test('isPriorityArchive = broken AND no snapshot', () => {
  assert.equal(isPriorityArchive('dead', false), true);
  assert.equal(isPriorityArchive('suspect', false), true);
  assert.equal(isPriorityArchive('dead', true), false, 'has a snapshot — not top priority');
  assert.equal(isPriorityArchive('ok', false), false);
  assert.equal(isPriorityArchive('inconclusive', false), false, 'inconclusive is never flagged dead');
});

// ---- report assembly -------------------------------------------------------

const sampleResults = [
  { id: 'a', url: 'https://ok.org', status: 200, verdict: 'ok', redirected: false, finalUrl: 'https://ok.org', note: '', snapshot: { exists: true, archiveUrl: 'https://web.archive.org/x' }, priorityArchive: false },
  { id: 'b', url: 'https://dead.org', status: 404, verdict: 'dead', redirected: false, finalUrl: 'https://dead.org', note: '', snapshot: { exists: false, archiveUrl: null }, priorityArchive: true },
  { id: 'c', url: 'https://blocked.org', status: 403, verdict: 'inconclusive', redirected: false, finalUrl: 'https://blocked.org', note: '', snapshot: { exists: true, archiveUrl: 'https://web.archive.org/y' }, priorityArchive: false },
];

test('summarize counts every verdict and the archive-priority total', () => {
  const s = summarize(sampleResults);
  assert.equal(s.total, 3);
  assert.equal(s.ok, 1);
  assert.equal(s.dead, 1);
  assert.equal(s.inconclusive, 1);
  assert.equal(s.priorityArchive, 1);
  assert.equal(s.flagged, 2, 'dead + suspect + inconclusive');
});

test('toMarkdown renders counts, the priority section, and a stable marker', () => {
  const md = toMarkdown({ project: 'Test', checkedAt: '2026-07-20T00:00:00Z', summary: summarize(sampleResults), results: sampleResults });
  assert.match(md, /# 🔗 Link health — Test/);
  assert.match(md, /Archive now \(broken, no snapshot\)/);
  assert.match(md, /https:\/\/dead\.org/);
  assert.match(md, /ARCHIVE NOW/);
  assert.match(md, /<!-- link-health-report -->/, 'stable marker for the upsert step');
});

// ---- evidence phrases (core#149) and stale statements (core#148) --------------

test('hasEvidence reads the page as a reader does', () => {
  const page = '<title>Olavo</title><script>var a = "in a script";</script><p>Dom Jos&eacute; <b>O</b>lavo&nbsp;disse:\n &#8220;a f&#xE9;&#8221; &ndash; ontem</p><!-- hidden words -->';
  assert.equal(hasEvidence(page, 'José Olavo disse: "a fé" - ontem'), true);
  assert.equal(hasEvidence(page, 'in a script'), false);
  assert.equal(hasEvidence(page, 'hidden words'), false);
  assert.equal(hasEvidence('<td>one</td><td>two</td>', 'onetwo'), false, 'a cell ends a word');
  assert.equal(hasEvidence('&bogus; &#0; &#99999999;', 'x'), false, 'broken entities do not throw');
});

test('charset and snapshot addresses', () => {
  assert.equal(charsetOf('text/html; charset=ISO-8859-1', ''), 'iso-8859-1');
  assert.equal(charsetOf('text/html', '<meta http-equiv="Content-Type" content="text/html; charset=windows-1252">'), 'windows-1252');
  assert.equal(charsetOf('', ''), 'utf-8');
  assert.equal(rawSnapshotUrl('https://web.archive.org/web/20260416171718/https://a.org/web/2020/x'), 'https://web.archive.org/web/20260416171718id_/https://a.org/web/2020/x');
});

test('a page that answers without the phrase is its own category, and the stored copy is tested too', async (t) => {
  const stored = { archiveUrl: 'https://web.archive.org/web/20260101000000/https://page.org/' };
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url, opts = {}) => {
    asked.push(url);
    if (url.includes('/wayback/available')) return new Response('{}');
    if (url.includes('id_/')) return new Response('<title>Login</title>');
    return new Response(opts.method === 'HEAD' ? null : Buffer.from('<p>A pedra j\xe1 n\xe3o est\xe1</p>', 'latin1'), { headers: { 'content-type': 'text/html; charset=iso-8859-1' } });
  });
  const [ref] = collectReferences({ references: [{ id: 'r', url: 'https://page.org/', title: 'T', evidence: 'já não está' }] });
  const r = await checkReference(ref, 'ua', stored);
  assert.equal(r.verdict, 'ok');
  assert.deepEqual(r.evidence, [{ id: 'r', phrase: 'já não está', live: 'found', copy: 'missing' }]);
  assert.ok(asked.includes('https://web.archive.org/web/20260101000000id_/https://page.org/'), 'the copy the site publishes');
  const stale = [{ at: 'figures[0]', asOf: '2026-01-01', text: 'Ana' }];
  const summary = summarize([r], stale);
  assert.deepEqual([summary.dead, summary.phraseMissing, summary.phraseUnread, summary.stale, summary.flagged], [0, 1, 0, 1, 2]);
  const md = toMarkdown({ project: 'P', checkedAt: 'x', summary, results: [r], stale });
  assert.match(md, /## 📄 Loads, phrase missing[\s\S]*live page: found · \[archived copy\]\(.*\): \*\*missing\*\*/);
  assert.match(md, /`figures\[0\]` Ana \(as of 2026-01-01\)/);
  assert.doesNotMatch(md, /resolved cleanly/);
});

/** Look for one phrase in one simulated answer. */
async function look(t, body, contentType, evidence) {
  t.mock.method(globalThis, 'fetch', async (url, opts = {}) => (url.includes('archive.org') ? new Response('{}')
    : new Response(opts.method === 'HEAD' ? null : body, { headers: { 'content-type': contentType } })));
  const [ref] = collectReferences({ references: [{ id: 'r', url: 'https://page.org/a', title: 'T', evidence }] });
  return checkReference(ref, 'ua');
}

test('a phrase that cannot be looked for is reported as not checked, never as missing or all clear', async (t) => {
  const pdf = await look(t, '%PDF', 'application/pdf', 'words');
  assert.deepEqual(pdf.evidence, [{ id: 'r', phrase: 'words', live: 'unchecked', copy: null }]);
  const summary = summarize([pdf]);
  assert.deepEqual([summary.phraseMissing, summary.phraseUnread, summary.dead, summary.flagged], [0, 1, 0, 1]);
  const md = toMarkdown({ project: 'P', checkedAt: 'x', summary, results: [pdf] });
  assert.match(md, /## 📄 Phrase not checked[\s\S]*live page: could not be read/);
  assert.doesNotMatch(md, /resolved cleanly|phrase missing/);
  assert.equal(summarize([{ ...pdf, verdict: 'dead' }]).flagged, 1, 'a dead page is reported once');
});

test('a page in a character set we cannot read is not checked; plain text is compared as it is', async (t) => {
  const odd = await look(t, Buffer.from('j\xe1 chegou', 'latin1'), 'text/html; charset=x-unknown', 'já chegou');
  assert.equal(odd.evidence[0].live, 'unchecked');
  t.mock.restoreAll();
  // No character set declared, and the bytes are not UTF-8: what is not found may be there.
  const garbled = await look(t, Buffer.from('j\xe1 chegou', 'latin1'), 'text/html', 'já chegou');
  assert.equal(garbled.evidence[0].live, 'unchecked');
  t.mock.restoreAll();
  for (const words of ['a < b > c', 'a &lt; b &gt; c']) {
    const plain = await look(t, `if ${words} then`, 'text/plain', words);
    assert.equal(plain.evidence[0].live, 'found', words);
    t.mock.restoreAll();
  }
});

test('references that share an address share the request and keep their own phrases', async (t) => {
  const url = 'https://page.org/';
  const refs = collectReferences({ references: [{ id: 'a', url }, { id: 'b', url, evidence: 'one' }, { id: 'c', url, evidence: 'two' }] });
  assert.equal(refs.length, 1);
  let reads = 0;
  t.mock.method(globalThis, 'fetch', async (u, opts = {}) => {
    if (u.includes('archive.org')) return new Response('{}');
    if (opts.method !== 'HEAD') reads += 1;
    return new Response(opts.method === 'HEAD' ? null : '<p>one</p>', { headers: { 'content-type': 'text/html' } });
  });
  const r = await checkReference(refs[0], 'ua');
  assert.deepEqual(r.evidence.map((e) => [e.id, e.live]), [['b', 'found'], ['c', 'missing']]);
  assert.equal(reads, 1);
  assert.equal(summarize([r]).phraseMissing, 1);
});

test('a broken page does not stall the check', () => {
  // Each opener used to rescan the rest of the page: minutes at this size.
  const n = 200000;
  const start = Date.now();
  for (const opener of ['<!--', '<script ', '<b ', '<x', '<a b="', '<a b=\'">', '<template>', '<a b=']) assert.equal(typeof pageText(opener.repeat(n)), 'string', opener);
  assert.ok(Date.now() - start < 5000, `took ${Date.now() - start} ms`);
  assert.equal(pageText('a<!--b--><SCRIPT>c</script >d<i>e</i> <> f < g'), 'a de <> f < g');
});

test('page text is what a reader sees', () => {
  const sees = [
    ['The <a title="x > y">Society</a> remains', 'The Society remains'],
    ["one <span data-a='1 > 0' data-b=2>two</span>", 'one two'],
    ['it is <b class=x>so</b> = "yes > no"', 'it is so = "yes > no"'],
    ['Tra<!-- note -->dição', 'Tradição'],
    ['<x><![CDATA[The phrase]]></x>', 'The phrase'],
    ['&iquest;Qui&eacute;n? Notre&thinsp;Dame &pound;100', '¿Quién? Notre Dame £100'],
    ['a <template><template></template>hidden</template>b', 'a b'],
  ];
  for (const [html, text] of sees) assert.equal(foldText(pageText(html)), foldText(text), html);
  for (const tail of ['<!-- secret words', '<script>x = "secret words"', '<style>secret words', '<template>secret words']) {
    assert.ok(!hasEvidence(`shown ${tail}`, 'secret words'), tail);
    assert.ok(hasEvidence(`shown ${tail}`, 'shown'), tail);
  }
});

test('only text is read as text', () => {
  for (const t of ['', 'text/html; charset=utf-8', 'application/xhtml+xml', 'application/xml']) assert.equal(textKind(t), 'markup', t);
  assert.equal(textKind('text/plain'), 'plain');
  for (const t of ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'image/png']) assert.equal(textKind(t), null, t);
});

// ---- one reference, end to end (core#171) -----------------------------------
/** Check https://page.org/a; `head` and `get` answer it: a Response, or an Error to throw. */
async function probe(t, head, get, stored, title = 'The Rule of Saint Benedict') {
  t.mock.method(globalThis, 'fetch', async (url, opts = {}) => {
    if (url.includes('archive.org')) return new Response('{}');
    const answer = opts.method === 'HEAD' ? head : get;
    if (answer instanceof Error) throw answer;
    return answer;
  });
  return checkReference({ id: 'r', url: 'https://page.org/a', title }, 'ua', stored);
}
const html = (body, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/html' } });

test('a page that says "not found" with status 200 is noticed without a redirect', async (t) => {
  for (const said of ['Page not found', 'Página não encontrada - Jornal', 'Página no encontrada']) {
    const r = await probe(t, html(null), html(`<title>${said}</title>`));
    assert.equal(r.verdict, 'suspect', said);
    assert.equal(r.soft404, true);
  }
  assert.equal((await probe(t, html(null), html('<title>Home</title>'))).verdict, 'ok', 'a vague title alone proves nothing');
  assert.equal((await probe(t, html(null), html('<title>A Grave Error, by X</title>'), undefined, 'A Grave Error')).verdict, 'ok', 'the work is called that');
});

test('a GET that says the page is gone overrules a HEAD that said 200; a refusal does not', async (t) => {
  assert.equal((await probe(t, html(null), html('', 404))).verdict, 'dead');
  assert.equal((await probe(t, html(null), html('', 403))).verdict, 'ok');
  assert.equal((await probe(t, html(null), new Error('reset'))).verdict, 'ok');
});

test('HEAD 404 with a GET that never answers is inconclusive, not dead', async (t) => {
  const r = await probe(t, html(null, 404), new Error('timed out'));
  assert.equal(r.verdict, 'inconclusive');
  assert.match(r.note, /HEAD 404.*timed out/);
});

test('a snapshot already recorded counts when the lookup finds none', async (t) => {
  const stored = { archiveUrl: 'https://web.archive.org/web/20260101000000/https://page.org/a', timestamp: '20260101000000' };
  const r = await probe(t, html(null, 404), html('', 404), stored);
  assert.equal(r.verdict, 'dead');
  assert.deepEqual(r.snapshot, { exists: true, archiveUrl: stored.archiveUrl, timestamp: stored.timestamp });
  assert.equal(r.priorityArchive, false);
});
