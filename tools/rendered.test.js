'use strict';
/*
 * What a reader gets, checked in a browser (core#145). The template's own suite
 * is zero-dependency and reads markup, so it passed for months while Chromium
 * dropped the approval ladder's evidence from every PDF. These tests build a
 * page from the template, render it, and look at the result.
 *
 *   node --test tools/rendered.test.js
 *
 * Needs the `playwright` package, a Chromium (CHROMIUM_PATH to choose one) and
 * poppler's `pdftotext`. A missing tool FAILS: a skipped print test is how the
 * defect went unseen. Dev/CI tooling only; no build depends on it.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const TEMPLATE = path.join(__dirname, '..', 'template');
const A4 = { format: 'A4' };
const TRADE = { width: '6in', height: '9in' };
const A5 = { format: 'A5' };

let browser; let work;
before(async () => {
  const { chromium } = require('playwright');
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'rendered-'));
});
after(async () => {
  if (browser) await browser.close();
  if (work) fs.rmSync(work, { recursive: true, force: true });
});

/** A dataset with every figure the print rules touch, at awkward sizes. */
function fixture() {
  const d = JSON.parse(fs.readFileSync(path.join(TEMPLATE, 'data', 'chronology.example.json'), 'utf8'));
  const src = ['example-ref'];
  d.meta.layout = 'river';
  d.meta.threads = {
    note: 'Lanes are a reading.',
    lanes: [
      { id: 'a', label: 'Antecedents (attributed, not adopted)', basis: 'Basis A.' },
      { id: 'b', label: 'Diocesan inquiries', basis: 'Basis B.' },
    ],
  };
  // 24 decades in a row: far more columns than a page holds.
  d.events = Array.from({ length: 24 }, (_, i) => ({
    year: 1780 + i * 10, title: `Event ${i}`, text: 'Text.', dateVerified: i % 3 !== 0,
    threads: [i % 2 ? 'a' : 'b'], sources: src,
  }));
  // A busy decade with an unverified date: the strongest cell, hatched.
  for (let i = 1; i < 4; i += 1) d.events.push({ ...d.events[23], year: 2010 + i, title: `Late ${i}`, dateVerified: false });
  d.chronologySpine = {};
  d.sourcing = {};
  d.branchTimeline.trunk.start = 1900;
  d.branchTimeline.branches[2].label = 'A late branch with a long name';
  d.approvalLadder = {
    stages: [
      { label: 'Parish inquiry', status: 'favourable', outcome: 'EVIDENCE-ONE the curate wrote it down.', sources: src },
      { label: 'Bishop', status: 'inconclusive', outcome: 'EVIDENCE-TWO the commission closed.', sources: src },
      { label: 'Rome', status: 'not-found', noDocument: 'EVIDENCE-THREE the registers were searched.' },
    ],
  };
  return d;
}

/** Build a dataset with the template; returns the docs/ directory. */
function build(name, data, accent = '#1e6b52') {
  const dir = path.join(work, name);
  fs.cpSync(TEMPLATE, dir, { recursive: true });
  const css = path.join(dir, 'src', 'styles.css');
  fs.writeFileSync(css, fs.readFileSync(css, 'utf8')
    .replace('__ACCENT__', accent).replace('__ACCENT_DARK__', '#143f31').replace('__ACCENT_SOFT__', '#e4f0ec'));
  fs.writeFileSync(path.join(dir, 'data', 'chronology.json'), JSON.stringify(data));
  execFileSync(process.execPath, ['build.js'], { cwd: dir, stdio: 'pipe' });
  return path.join(dir, 'docs');
}

/** Print a page; returns its text and the smallest box and right edge per word. */
async function print(file, size) {
  const page = await browser.newPage();
  await page.goto('file://' + file);
  const pdf = path.join(work, 'out.pdf');
  await page.pdf({ path: pdf, printBackground: true, ...size });
  await page.close();
  const text = execFileSync('pdftotext', ['-layout', pdf, '-'], { encoding: 'utf8' });
  const words = [...execFileSync('pdftotext', ['-bbox', pdf, '-'], { encoding: 'utf8' })
    .matchAll(/<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([^<]*)</g)]
    .map((m) => ({ width: m[3] - m[1], right: +m[3], text: m[5] }));
  return { text: text.replace(/\s+/g, ' '), words };
}

let docs;
const site = () => (docs = docs || build('fixture', fixture()));

for (const [label, size, width] of [['A4', A4, 595], ['6x9in', TRADE, 432]]) {
  test(`print, ${label}: the ladder's evidence reaches the page`, async () => {
    const { text } = await print(path.join(site(), 'en', 'index.html'), size);
    for (const s of ['EVIDENCE-ONE', 'EVIDENCE-TWO', 'EVIDENCE-THREE']) assert.ok(text.includes(s), `${s} missing from the PDF`);
  });

  test(`print, ${label}: the storylines table keeps every decade, on the page`, async () => {
    const { text, words } = await print(path.join(site(), 'en', 'index.html'), size);
    const table = text.slice(text.indexOf('Parallel storylines'), text.indexOf('What each lane is grounded in') + 1 || undefined);
    for (let y = 1780; y < 2020; y += 10) assert.ok(table.includes(`${y}s`), `column ${y}s missing from the printed table`);
    const over = words.filter((w) => w.right > width);
    assert.deepEqual(over, [], 'text runs off the page');
  });

  test(`print, ${label}: the ribbon names its lanes`, async () => {
    const { text } = await print(path.join(site(), 'en', 'index.html'), size);
    // Between the section's intro and its first event stands only the ribbon.
    const at = text.indexOf('Key events in chronological order');
    const ribbon = text.slice(at, text.indexOf('Event 0', at));
    for (const n of ['Antecedents (attributed, not adopted)', 'Diocesan inquiries']) assert.ok(ribbon.includes(n), `lane "${n}" is not named on the ribbon`);
  });
}

test('the sourcing figure prints its numbers and keeps its four shades apart', async () => {
  const file = path.join(site(), 'pt', 'index.html');
  for (const size of [A4, TRADE]) {
    const { text, words } = await print(file, size);
    const at = text.lastIndexOf('Sobre os dados');
    const fig = text.slice(at, text.indexOf('não as avalia', at));
    for (const s of ['enciclopédias', '1780s', '2010s', 'Todos os acontecimentos']) assert.ok(fig.includes(s), `${s} missing from the printed figure`);
    assert.deepEqual(words.filter((w) => w.right > (size === A4 ? 595 : 432)), [], 'text runs off the page');
  }
  // Without hue: four different fills, each with an outline.
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  await page.goto('file://' + file);
  const fills = await page.locator('.src-grid thead .src-sw').evaluateAll((els) => els.map((el) => {
    const s = getComputedStyle(el); return `${s.backgroundColor} ${s.backgroundImage} ${parseFloat(s.borderTopWidth) >= 1}`;
  }));
  assert.equal(new Set(fills).size, 4);
  assert.ok(fills.every((f) => f.endsWith('true')));
  const over = await page.locator('#sourcing th, #sourcing td').evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > 360).map((el) => el.textContent));
  assert.deepEqual(over, [], 'nothing is cut off on a phone');
  await page.close();
});

test('print: no screen instruction is printed, in any language', async () => {
  const wanted = { en: /Hover or focus|Select a (decade|number|marker)/, es: /Pase el cursor|Seleccione un/, pt: /Passe o cursor|Selecione um/ };
  for (const lang of Object.keys(wanted)) {
    const file = path.join(site(), lang, 'index.html');
    const { text } = await print(file, A4);
    assert.doesNotMatch(text, wanted[lang], lang);
    assert.match(fs.readFileSync(file, 'utf8'), wanted[lang], `${lang}: the screen page keeps its instructions`);
  }
});

test('print, A4: the branch timeline\'s labels are readable', async () => {
  const { words } = await print(path.join(site(), 'en', 'index.html'), A4);
  const w = words.find((x) => x.text === 'late');
  assert.ok(w, 'the late branch is labelled');
  // The type size, not the glyph box, whose height depends on the font: the
  // word's printed width against its width at 100px in the same font.
  const page = await browser.newPage();
  await page.goto('file://' + path.join(site(), 'en', 'index.html'));
  const per100 = await page.locator('.bt-label').first().evaluate((el) => {
    const c = document.createElement('canvas').getContext('2d');
    const st = getComputedStyle(el);
    c.font = `${st.fontWeight} 100px ${st.fontFamily}`;
    return c.measureText('late').width;
  });
  await page.close();
  const pt = (w.width / per100) * 100;
  assert.ok(pt >= 7, `labels print at ${pt.toFixed(1)}pt`);
});

test('the print-only figures stay off the screen', async () => {
  const page = await browser.newPage();
  await page.goto('file://' + path.join(site(), 'en', 'index.html'));
  assert.equal(await page.locator('.sw-print').first().isVisible(), false);
  assert.equal(await page.locator('.rv-ribbon-print').isVisible(), false);
  assert.equal(await page.locator('.rv-ribbon').first().isVisible(), true);
  await page.close();
});

/* Contrast (core#144): page-check once skipped every gradient, so it passed a
 * header whose language links measured 1.1:1. */
const { contrastProbe } = require('./page-check.js');

async function contrast(html, scheme = 'light') {
  const page = await browser.newPage({ colorScheme: scheme });
  await page.setContent(html);
  const low = await page.evaluate(contrastProbe, scheme === 'dark');
  await page.close();
  return low;
}

test('page-check judges text on a gradient against its worst stop', async () => {
  const on = (bg, fg = '#fff') => `<body><p style="color:${fg};background:${bg}">text</p>`;
  assert.equal((await contrast(on('linear-gradient(90deg, #111, #222)'))).length, 0);
  const [low] = await contrast(on('linear-gradient(90deg, #111, #eee)'));
  assert.match(low, /^p 1\.\d+ rgb\(255, 255, 255\) on rgb\(238,238,238\)/);
  assert.equal((await contrast(on('linear-gradient(90deg, #111, oklch(0.95 0.02 90))'))).length, 1, 'modern colour functions');
  // A see-through stop shows what lies beneath it, here the light page.
  assert.equal((await contrast(on('linear-gradient(#111, transparent)'))).length, 1);
  assert.equal((await contrast(on('linear-gradient(#111, transparent), #222'))).length, 0);
  // A stop the tool cannot read is not measured, never judged against what it hides.
  assert.equal((await contrast(on('linear-gradient(lab(100 0 0), lab(100 0 0)), #fff'))).length, 0);
  // The topmost opaque gradient hides the layers under it.
  assert.equal((await contrast(on('linear-gradient(#111, #222), linear-gradient(#fff, #fff)'))).length, 0);
});

test('every text on the built page meets WCAG AA, light and dark, on a light accent', async () => {
  // White on this accent gives 5.0:1, the narrowest margin in the family (lourdes).
  const dir = build('light-accent', fixture(), '#2f7d4f');
  for (const scheme of ['light', 'dark']) {
    const page = await browser.newPage({ colorScheme: scheme });
    await page.goto('file://' + path.join(dir, 'pt', 'index.html'));
    // Sites with their own pages put links, flags and citations in the header.
    await page.locator('.site-header .wrap').evaluate((el) => el.insertAdjacentHTML('beforeend',
      '<p><a href="#x">back</a> <span class="flag">?</span> <sup class="cite"><a href="#x">[2]</a></sup></p>'));
    assert.deepEqual(await page.evaluate(contrastProbe, scheme === 'dark'), [], scheme);
    // Hover and focus must not swap in a page colour either.
    for (const act of ['hover', 'focus']) {
      await page.locator('.lang-switch a').first()[act]();
      assert.deepEqual(await page.evaluate(contrastProbe, scheme === 'dark'), [], `${scheme}, ${act}`);
    }
    await page.close();
  }
});

/* The header's introduction (core#159): hidden on a phone where the page
 * repeats it, never where it is the text, and never on paper. */
test('the lead is hidden only on the chronology page, on a phone screen', async () => {
  const home = path.join(site(), 'en', 'index.html');
  const lead = fixture().meta.description;
  // A generated page (a figure, a dossier) has the plain header.
  const figure = path.join(site(), 'en', 'figure.html');
  fs.writeFileSync(figure, `<!DOCTYPE html><link rel="stylesheet" href="../styles.css">
    <header class="site-header"><div class="wrap"><h1>Figure</h1><p class="lead">BIOGRAPHY of the figure.</p></div></header>`);
  const page = await browser.newPage({ viewport: { width: 390, height: 860 } });
  const visible = async (f) => { await page.goto('file://' + f); return page.locator('.site-header .lead').isVisible(); };
  assert.equal(await visible(figure), true, 'a figure page keeps its text at 390px');
  assert.equal(await visible(home), false, 'the chronology page stays compact at 390px');
  await page.setViewportSize({ width: 1200, height: 900 });
  assert.equal(await visible(home), true);
  await page.close();
  assert.ok((await print(figure, A5)).text.includes('BIOGRAPHY'), 'A5: the figure page');
  assert.ok((await print(home, A5)).text.includes(lead), 'A5: the chronology page');
});

/* The scripts a reader meets on the page (core#171). */
test('a citation preview stays on a short screen, and the keyboard keeps its place', async () => {
  const data = fixture();
  data.references[0].publisherNote = 'A long note about this source. '.repeat(60);
  const dir = build('cite', data);
  const page = await browser.newPage({ viewport: { width: 640, height: 320 } });
  await page.goto('file://' + path.join(dir, 'en', 'index.html'));
  const marks = page.locator('.rv-e sup.cite a');
  const state = () => page.evaluate(() => {
    const p = document.getElementById('cite-pop'); const r = p.getBoundingClientRect();
    return { open: p.matches(':popover-open'), top: r.top, bottom: r.bottom, scrolls: p.scrollHeight > p.clientHeight, expanded: document.querySelectorAll('sup.cite a[aria-expanded]').length };
  });
  await marks.nth(0).focus();
  await page.keyboard.press('Enter');
  let s = await state();
  assert.ok(s.open && s.top >= 0 && s.bottom <= 320, `on the screen: ${JSON.stringify(s)}`);
  assert.ok(s.scrolls, 'the long note scrolls inside the preview');
  // A second marker, from the keyboard, while the first preview still shows.
  await marks.nth(1).evaluate((a) => { a.focus(); a.click(); });
  await page.waitForTimeout(100);
  s = await state();
  assert.equal(s.open, true);
  assert.equal(s.expanded, 1, 'one marker says it is open');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  s = await state();
  assert.deepEqual([s.open, s.expanded], [false, 0]);
  assert.equal(await marks.nth(1).evaluate((a) => a === document.activeElement), true, 'Escape returns to the marker that opened it');
  await page.close();
});

test('a search with no result does not go on naming the years being read', async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await page.goto('file://' + path.join(site(), 'en', 'index.html'));
  const status = page.locator('.rv-status');
  const reading = await status.getAttribute('data-reading');
  await page.locator('.rv-e').nth(12).scrollIntoViewIfNeeded();
  await page.waitForFunction((w) => document.querySelector('.rv-status').textContent.includes(w), reading);
  await page.locator('.rv-find input').fill('zzzz no such event');
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.rv-empty').isVisible(), true);
  assert.ok(!(await status.textContent()).includes(reading), await status.textContent());
  await page.close();
});

/* The book (core#157): the compiler itself refuses a book that Chromium had to
 * shrink or that used another typeface, so a clean exit already says both. What
 * is checked here is that every printed page number is the right one. */
function bookSite(tweak = () => {}) {
  const dir = path.join(work, `book-${Math.random().toString(36).slice(2)}`);
  fs.cpSync(TEMPLATE, dir, { recursive: true });
  const data = fixture();
  data.events.forEach((e, i) => { e.id = `event-${i}`; });
  // The book's typeface has no "about" sign, and the compiler refuses to borrow one.
  data.numbersChart = JSON.parse(JSON.stringify(data.numbersChart).replaceAll('≈', 'c. '));
  const keys = ['ribbon', 'threads', 'sourcing', 'approvalLadder', 'lineage', 'branchTimeline', 'numbersChart', 'map'];
  const say = (en) => ({ en });
  const ids = data.events.map((e) => e.id);
  const half = Math.floor(ids.length / 2);
  const plan = {
    title: say('A Test of Books'),
    parts: [{ title: say('Part'), chapters: [
      { id: 'one', status: 'written', title: say('Chapter Alpha'), events: ids.slice(0, half) },
      { id: 'two', status: 'written', title: say('Chapter Beta'), events: ids.slice(half) },
    ] }],
    figures: keys.map((key) => ({ id: key.toLowerCase(), key, title: say(`Figure of ${key}`) })),
    people: ids.map((id, i) => ({ id: `p${i}`, index: `Person${i}x` })),
  };
  const filler = 'Plain words that fill the page and run on for a while. '.repeat(9);
  const tell = (list, from) => list.map((id, i) => `{{event:${id}}} MARK${from + i}x opens. [Person${from + i}x](person:p${from + i}) stands here. ${filler}[@example-ref]`);
  const files = { one: tell(ids.slice(0, half), 0), two: [...tell(ids.slice(half), half), ...keys.map((k) => `{{figure:${k.toLowerCase()}}}`)] };
  tweak({ data, plan, files });
  fs.writeFileSync(path.join(dir, 'data', 'chronology.json'), JSON.stringify(data));
  fs.writeFileSync(path.join(dir, 'data', 'book.json'), JSON.stringify(plan));
  fs.mkdirSync(path.join(dir, 'book', 'en'), { recursive: true });
  for (const [f, paras] of Object.entries(files)) fs.writeFileSync(path.join(dir, 'book', 'en', `${f}.md`), paras.join('\n\n'));
  // The site is in a temporary folder, so say where CI installed Playwright; the
  // script then finds the browser as it would for anyone.
  const NODE_PATH = [path.join(__dirname, 'node_modules'), process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
  const r = spawnSync(process.execPath, ['scripts/book.js', 'en'], { cwd: dir, encoding: 'utf8', env: { ...process.env, NODE_PATH } });
  return { ...r, plan, pdf: path.join(dir, 'book', 'out', 'book-en.pdf') };
}

test('book: every figure fits the 6x9in page, and every page number is right', () => {
  const { status, stdout, stderr, plan, pdf } = bookSite();
  assert.equal(status, 0, stdout + stderr);
  const pages = execFileSync('pdftotext', ['-layout', pdf, '-'], { encoding: 'utf8' }).split('\f').slice(0, -1);
  const pageOf = (s, from = 0) => pages.findIndex((p, i) => i >= from && p.includes(s)) + 1;
  // The folio printed on a page is its number in the file.
  const at = pageOf('MARK3x');
  assert.match(pages[at - 1].trimStart().split('\n')[0], new RegExp(`(^|\\s)${at}(\\s|$)`));
  const contents = pages[pageOf('Contents') - 1];
  for (const title of ['Chapter Alpha', 'Chapter Beta']) {
    const opens = pageOf(title, 3);
    assert.match(contents, new RegExp(`${title}\\s+${opens}\\b`), title);
    assert.equal(opens % 2, 1, `${title} opens on a right-hand page`);
  }
  const index = pages.slice(pageOf('Index of people', 4) - 1).join('\n');
  plan.people.forEach((p, i) => {
    const n = pageOf(`MARK${i}x`);
    assert.ok(n > 0);
    const told = pageOf(`${p.index} stands`) || n;
    assert.match(index, new RegExp(`${p.index}, ${told}\\b`), p.index);
  });
  for (const f of plan.figures) assert.ok(pages.some((p) => p.includes(f.title.en)), f.id);
  const right = [...execFileSync('pdftotext', ['-bbox', pdf, '-'], { encoding: 'utf8' }).matchAll(/xMax="([\d.]+)" yMax="[\d.]+">([^<]*)/g)].filter((m) => +m[1] > 432 - 0.6 * 72);
  assert.deepEqual(right.map((m) => m[2]), [], 'text runs into the margin');
});

test('book: something wider than the page, or in another typeface, is refused', () => {
  const wide = bookSite(({ files }) => { files.one[0] += ` ${'W'.repeat(120)}`; });
  assert.equal(wide.status, 1);
  assert.match(wide.stderr, /shrank the whole book/);
  const alien = bookSite(({ files }) => { files.one[0] += ' \u4e2d'; });
  assert.equal(alien.status, 1);
  assert.match(alien.stderr, /missing from the book's typeface.*\u4e2d/);
});
