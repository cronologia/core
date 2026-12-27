'use strict';
/* A project's guides must not ship the template's unfilled placeholders
 * (core#171): one was published in four sites, telling agents to "adapt the
 * subject-specific rules here" instead of giving the rules. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
// The template itself has only the example dataset (its CI copies that into place),
// and its placeholders are its purpose.
const data = (f) => { try { return fs.readFileSync(path.join(ROOT, 'data', f), 'utf8'); } catch (e) { return null; } };
const example = data('chronology.example.json');
const isTemplate = example !== null && [null, example].includes(data('chronology.json'));

test('no template placeholder is left in the guides', { skip: isTemplate }, () => {
  const files = ['AGENTS.md', 'README.md', 'context.md', ...['adrs', 'adr'].flatMap((dir) => (fs.existsSync(path.join(ROOT, dir)) ? fs.readdirSync(path.join(ROOT, dir)).map((f) => `${dir}/${f}`) : []))]
    .filter((f) => f.endsWith('.md') && fs.existsSync(path.join(ROOT, f)));
  for (const f of files) {
    const left = fs.readFileSync(path.join(ROOT, f), 'utf8').match(/<Adapt\b[^>]*>|<SUBJECT>|template — adapt per project/);
    assert.equal(left, null, `${f}: write what the template left open: ${left && left[0]}`);
  }
});
