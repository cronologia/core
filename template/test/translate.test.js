'use strict';
/* scripts/translate.js must never damage a translation cache (core#171): the
 * caches are authored by hand or by the assistant and exist nowhere else. The
 * script runs in a temporary project, with the HTTPS request replaced. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');

/** Run the script over the texts One and Two; `answer` is the service's reply. */
function run(t, { cache, answer, texts = ['One', 'Two'], later, args = ['pt'] }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'translate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'scripts')); fs.mkdirSync(path.join(dir, 'data', 'i18n'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'scripts', 'translate.js'), path.join(dir, 'scripts', 'translate.js'));
  fs.writeFileSync(path.join(dir, 'build.js'), `module.exports = { collectTranslatable: () => ${JSON.stringify(texts)} };\n`);
  fs.writeFileSync(path.join(dir, 'data', 'chronology.json'), '{}');
  const file = path.join(dir, 'data', 'i18n', 'pt.json');
  if (cache !== undefined) fs.writeFileSync(file, typeof cache === 'string' ? cache : JSON.stringify(cache));
  fs.writeFileSync(path.join(dir, 'fake.js'), `
    let calls = 0;
    require('https').request = (url, opts, cb) => ({ on() {}, write() {}, end() {
      const res = new (require('events'))();
      res.statusCode = ${answer ? answer.status : 200};
      cb(res);
      res.emit('data', calls++ && ${JSON.stringify(later || '')} || ${JSON.stringify(answer ? answer.body : '')}); res.emit('end');
    } });`);
  const env = { ...process.env, TRANSLATE_ENDPOINT: answer ? 'https://mt.example/' : '' };
  const r = spawnSync(process.execPath, ['-r', './fake.js', 'scripts/translate.js', ...args], { cwd: dir, encoding: 'utf8', env });
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  return { code: r.status, out: r.stdout + r.stderr, text };
}
const REVIEWED = { _meta: { generatedBy: 'the assistant', humanReviewed: true }, strings: { One: 'Um' } };

test('a cache that is not valid JSON is left as it is, and the run fails', (t) => {
  const broken = '{ "_meta": {}, "strings": { "One": "Um", } }';
  for (const args of [['pt'], ['pt', '--stats']]) {
    const r = run(t, { cache: broken, args });
    assert.equal(r.text, broken);
    assert.notEqual(r.code, 0);
    assert.match(r.out, /pt\.json/);
  }
});

test('a missing cache is simply empty', (t) => {
  const r = run(t, { answer: { status: 200, body: '{"translatedText":["Um","Dois"]}' } });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(JSON.parse(r.text).strings, { One: 'Um', Two: 'Dois' });
});

test('an error answer is never stored as a translation', (t) => {
  for (const answer of [
    { status: 429, body: '{"error":"slow down"}' },
    { status: 500, body: '["Dois"]' },
    { status: 200, body: '{"error":"quota"}' },
    { status: 200, body: '{"translatedText":["Dois","Três"]}' },
    { status: 200, body: '{"translatedText":[""]}' },
    { status: 200, body: '{"translatedText":[{"text":"Dois"}]}' },
  ]) {
    const r = run(t, { cache: REVIEWED, answer });
    assert.deepEqual(JSON.parse(r.text), REVIEWED, JSON.stringify(answer));
    assert.notEqual(r.code, 0);
  }
});

test('new machine translations take away the "reviewed by a person" mark', (t) => {
  const added = JSON.parse(run(t, { cache: REVIEWED, answer: { status: 200, body: '{"translatedText":"Dois"}' } }).text);
  assert.deepEqual(added.strings, { One: 'Um', Two: 'Dois' });
  assert.equal(added._meta.humanReviewed, false);
  const kept = JSON.parse(run(t, { cache: REVIEWED }).text);
  assert.equal(kept._meta.humanReviewed, true, 'a run that adds nothing keeps it');
});

test('a refused batch does not throw away the ones before it', (t) => {
  const texts = Array.from({ length: 21 }, (_, i) => `Text ${i}`);
  const r = run(t, { texts, answer: { status: 200, body: JSON.stringify({ translatedText: texts.slice(0, 20).map((s) => `${s} pt`) }) }, later: '{"translatedText":[]}' });
  assert.equal(r.code, 1, r.out);
  assert.equal(Object.keys(JSON.parse(r.text).strings).length, 20);
});
