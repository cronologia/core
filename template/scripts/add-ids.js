#!/usr/bin/env node
'use strict';
/**
 * add-ids.js — give every event and person a permanent id (core#156).
 *
 * Books, the portal and other sites link to these ids, so one that exists is
 * NEVER changed, whatever happens to the title it came from. The script only
 * fills the gaps, so it can be run again after adding events.
 *
 * An event's id is its title in short ("founding-of-the-sspx"), not its date: a
 * date may be corrected. Two alike take the year, then a number. Read the new
 * ids before committing: this is the last moment to choose a better one.
 *
 * The ids are inserted into the file as text and nothing else is reformatted,
 * so the diff shows only them.
 *
 * Usage: node scripts/add-ids.js [--dry-run] [file]    (default data/chronology.json)
 */

const fs = require('fs');
const path = require('path');

const MAX = 48;
const SMALL = new Set(['the', 'a', 'an']);
// Words a shortened title must not end on.
const DANGLING = new Set(('the a an of to at on in and for by with from as is was st no that which under when '
  + 'de da do das dos la el los las le du des e y em en').split(' '));

/**
 * "The 'hot summer' ordinations" -> "hot-summer-ordinations". A title too long
 * for an id stops at its first clause ("Official pilgrimages authorized — 'not…
 * an authentication'" -> "official-pilgrimages-authorized"): cut at a word, the
 * id can say what the title does not. Only a title with no such break is cut there.
 */
function slug(text) {
  const full = shorten(text);
  if (!full.cut) return full.id;
  const clause = shorten(String(text).split(/\s*[;:(—]\s*|\s–\s/)[0]);
  return !clause.cut && clause.id.includes('-') ? clause.id : full.id;
}

/** The text as an id of at most MAX characters, and whether words were left out. */
function shorten(text) {
  const words = String(text || '').replace(/\[\[[^\]|]*\|?([^\]]*)\]\]/g, '$1')
    .replace(/[øØłŁđĐ]/g, (c) => ({ ø: 'o', ł: 'l', đ: 'd' }[c.toLowerCase()]))
    .replace(/ß/g, 'ss').replace(/[æÆ]/g, 'ae').replace(/[œŒ]/g, 'oe')
    .normalize('NFKD').replace(/[\u0300-\u036f'’‘]/g, '').toLowerCase()
    .split(/[^a-z0-9]+/).filter(Boolean);
  while (words.length > 1 && SMALL.has(words[0])) words.shift();
  const kept = [];
  for (const w of words) {
    if (kept.length && [...kept, w].join('-').length > MAX) break;
    kept.push(w);
  }
  if (kept.length < words.length) while (kept.length > 1 && DANGLING.has(kept[kept.length - 1])) kept.pop();
  return { id: kept.join('-').slice(0, MAX), cut: kept.length < words.length };
}

/** The id for each entry that has none, as a Map of index -> id. */
function newIds(entries, kind) {
  const list = entries || [];
  const taken = new Set(list.map((e) => e.id).filter(Boolean));
  const out = new Map();
  list.forEach((e, i) => {
    if (e.id !== undefined) return;
    const base = slug(kind === 'figures' ? e.name : e.title) || kind.slice(0, -1);
    // A year such as 1950.5 is valid and would put a full stop in the id.
    const year = kind === 'events' && Number.isInteger(e.year) ? `-${e.year < 0 ? `${-e.year}-bce` : e.year}` : '';
    let id = base;
    if (taken.has(id) && year) id = base + year;
    for (let n = 2; taken.has(id); n += 1) id = `${base}${year}-${n}`;
    taken.add(id);
    out.set(i, id);
  });
  return out;
}

/** Offset just past the `{` of each object in the top-level array `key`. */
function objectOffsets(text, key) {
  const out = [];
  const stack = []; // the key each open container stands under
  let last = null; // the last complete string: a key, if a colon follows
  let pending = null;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      last = JSON.parse(text.slice(i, j + 1));
      i = j;
    } else if (c === ':') pending = last;
    else if (c === '{' || c === '[') {
      if (c === '{' && stack.length === 2 && stack[1] === key) out.push(i + 1);
      stack.push(pending);
      pending = null;
    } else if (c === '}' || c === ']') stack.pop();
    else if (c === ',') pending = null;
  }
  return out;
}

/** The dataset text with ids added: { text, added: [[key, index, id]] }. */
function addIds(text) {
  const data = JSON.parse(text);
  const inserts = [];
  const added = [];
  for (const key of ['events', 'figures']) {
    const at = objectOffsets(text, key);
    for (const [i, id] of newIds(data[key], key)) {
      const gap = /^\s*/.exec(text.slice(at[i]))[0];
      inserts.push([at[i], `${gap}"id": ${JSON.stringify(id)},${gap ? '' : ' '}`]);
      added.push([key, i, id]);
    }
  }
  let out = text;
  for (const [pos, ins] of inserts.sort((a, b) => b[0] - a[0])) out = out.slice(0, pos) + ins + out.slice(pos);
  // Nothing but the ids may have changed.
  const check = JSON.parse(out);
  for (const [key, i] of added) delete check[key][i].id;
  if (JSON.stringify(check) !== JSON.stringify(data)) throw new Error('add-ids: the edit changed more than ids; nothing was written');
  return { text: out, added };
}

function main(argv) {
  const dry = argv.includes('--dry-run');
  const file = argv.find((a) => !a.startsWith('--')) || path.join(__dirname, '..', 'data', 'chronology.json');
  const { text, added } = addIds(fs.readFileSync(file, 'utf8'));
  for (const [key, i, id] of added) console.log(`${key}[${i}]  ${id}`);
  if (added.length && !dry) fs.writeFileSync(file, text);
  console.log(`${added.length} id(s) ${dry ? 'would be added' : 'added'}; existing ids are never changed.`);
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { slug, newIds, addIds };
