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
const { execFileSync } = require('node:child_process');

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
  d.chronologySpine = {};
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
    .map((m) => ({ height: m[4] - m[2], right: +m[3], text: m[5] }));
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
  assert.ok(w.height >= 7, `label box is ${w.height.toFixed(1)}pt high`);
});

test('the print-only figures stay off the screen', async () => {
  const page = await browser.newPage();
  await page.goto('file://' + path.join(site(), 'en', 'index.html'));
  assert.equal(await page.locator('.sw-print').first().isVisible(), false);
  assert.equal(await page.locator('.rv-ribbon-print').isVisible(), false);
  assert.equal(await page.locator('.rv-ribbon').first().isVisible(), true);
  await page.close();
});
