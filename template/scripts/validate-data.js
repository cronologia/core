#!/usr/bin/env node
'use strict';
/**
 * validate-data.js — zero-dependency schema check for data/chronology.json.
 *
 * Validates required fields, types, and that every `sources` entry resolves to
 * a reference id (raw http(s) URLs are allowed as a migration path). Prints all
 * problems and exits non-zero if any are found, so CI can gate on it.
 *
 * Usage: node scripts/validate-data.js
 */

const fs = require('fs');
const path = require('path');
const { glossaryMarkerIds, placeIndex, resolvePlaceString, parseDate, claimSpan, dateSpan, staleStatements } = require('../build.js');

const ROOT = path.join(__dirname, '..');
const FILE = 'data/chronology.json';
const GLOSSARY_TERMS_FILE = 'data/glossary-terms.json';
const PLACES_FILE = 'data/places.json';
const errors = [];

const isStr = (v) => typeof v === 'string' && v.length > 0;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isArr = (v) => Array.isArray(v);
// A real calendar date to the day; parseDate also takes YYYY and YYYY-MM.
const isDay = (v) => (parseDate(v) || []).length === 3;
const EVIDENCE_RULE = 'evidence must be a short phrase (3-200 characters) copied from the page';
const badEvidence = (v) => v !== undefined && !(isStr(v) && v.trim().length >= 3 && v.length <= 200);
const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function err(msg) {
  errors.push(`${FILE}: ${msg}`);
}

let d;
try {
  d = JSON.parse(fs.readFileSync(path.join(ROOT, FILE), 'utf8'));
} catch (e) {
  console.error(`${FILE}: invalid JSON — ${e.message}`);
  process.exit(1);
}

// ---- meta -----------------------------------------------------------------
if (!d.meta) err('meta missing');
else {
  for (const k of ['title', 'subtitle', 'description', 'language', 'lastUpdated', 'dataQualityNote']) {
    if (!isStr(d.meta[k])) err(`meta.${k} missing`);
  }
  if (d.meta.lastUpdated && !isDay(d.meta.lastUpdated)) {
    err(`meta.lastUpdated must be a real date, YYYY-MM-DD, got ${d.meta.lastUpdated}`);
  }
  // Which layout the chronology section uses (core#108). Absent = the table.
  if (d.meta.layout !== undefined) {
    const { RIVER_LAYOUTS } = require('../build.js');
    if (!RIVER_LAYOUTS.has(d.meta.layout)) err(`meta.layout must be one of ${[...RIVER_LAYOUTS].map((v) => JSON.stringify(v)).join(', ')}, got ${JSON.stringify(d.meta.layout)}`);
  }
  // Optional header pill links to visual sections (viz-chips).
  if (d.meta.vizChips !== undefined) {
    if (!isArr(d.meta.vizChips)) err('meta.vizChips must be an array');
    else d.meta.vizChips.forEach((c, i) => {
      const at = `meta.vizChips[${i}]`;
      if (!isStr(c.href) || !c.href.startsWith('#')) err(`${at}.href must be a "#section" anchor`);
      if (!isStr(c.label)) err(`${at}.label missing`);
    });
  }
}

// ---- references (validated first so sources[] can be checked against ids) --
const refIds = new Set();
if (!isArr(d.references) || d.references.length === 0) {
  err('references[] missing or empty');
} else {
  d.references.forEach((r, i) => {
    const at = `references[${i}]`;
    if (!isStr(r.id)) err(`${at}.id missing`);
    else if (refIds.has(r.id)) err(`${at}.id duplicated: ${r.id}`);
    else refIds.add(r.id);
    if (!isStr(r.title)) err(`${at}.title missing`);
    if (!isStr(r.url) || !/^https?:\/\//.test(r.url)) err(`${at}.url must be an http(s) URL`);
    if (!isStr(r.publisher)) err(`${at}.publisher missing`);
    if (!isStr(r.type)) err(`${at}.type missing`);
    // Bibliography and evidence, all optional (core#156, core#149).
    if (r.author !== undefined && !isStr(r.author)) err(`${at}.author must be a string, as a bibliography prints it ("Surname, Given; Surname, Given")`);
    if (r.issued !== undefined && !parseDate(r.issued)) err(`${at}.issued must be a real date, YYYY, YYYY-MM or YYYY-MM-DD, got ${JSON.stringify(r.issued)}`);
    if (r.lang !== undefined && !(isStr(r.lang) && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(r.lang))) err(`${at}.lang must be a language code such as "pt" or "pt-BR"`);
    if (r.evidence !== undefined && badEvidence(r.evidence)) err(`${at}.${EVIDENCE_RULE}`);
  });
}

function checkSources(at, sources, required) {
  if (sources === undefined) {
    if (required) err(`${at}.sources missing (every fact must be cited)`);
    return;
  }
  if (!isArr(sources)) return err(`${at}.sources must be an array`);
  if (required && sources.length === 0) err(`${at}.sources empty (every fact must be cited)`);
  for (const s of sources) {
    if (!refIds.has(s) && !/^https?:\/\//.test(s)) {
      err(`${at}.sources: unknown reference id "${s}"`);
    }
  }
}

// ---- facts ----------------------------------------------------------------
if (!isArr(d.facts) || d.facts.length === 0) err('facts[] missing or empty');
else {
  d.facts.forEach((f, i) => {
    const at = `facts[${i}]`;
    if (!isStr(f.label)) err(`${at}.label missing`);
    if (!isStr(f.value)) err(`${at}.value missing`);
    checkSources(at, f.sources, true);
  });
}

// ---- permanent ids (core#156) ----------------------------------------------
// Optional. Once published an id is permanent: books and other sites link to
// it. scripts/add-ids.js writes the missing ones and never changes one.
function collectIds(key) {
  const ids = new Set();
  (isArr(d[key]) ? d[key] : []).forEach((x, i) => {
    if (!x || x.id === undefined) return;
    const at = `${key}[${i}].id`;
    if (!isStr(x.id) || !KEBAB.test(x.id)) err(`${at} must be kebab-case, got ${JSON.stringify(x.id)}`);
    else if (ids.has(x.id)) err(`${at} duplicated: ${x.id}`);
    else ids.add(x.id);
  });
  return ids;
}
collectIds('events');
const figureIds = collectIds('figures');

// ---- events ---------------------------------------------------------------
if (!isArr(d.events) || d.events.length === 0) err('events[] missing or empty');
else {
  d.events.forEach((ev, i) => {
    const at = `events[${i}]`;
    // A negative year is that many years BCE (-4 is 4 BCE); there is no year 0.
    // Ancient events carry no ISO `date` — the exact day goes in `dateNote`.
    if (!isNum(ev.year) || ev.year < -100 || ev.year > 2100) err(`${at}.year must be a plausible number (-100..2100; negative = BCE)`);
    else if (ev.year === 0) err(`${at}.year is 0 — there is no year 0: 1 BCE is -1, 1 CE is 1`);
    if (!isStr(ev.title)) err(`${at}.title missing`);
    if (ev.date !== undefined && !isStr(ev.date)) err(`${at}.date must be a string`);
    if (typeof ev.dateVerified !== 'boolean') err(`${at}.dateVerified must be boolean`);
    checkSources(at, ev.sources, true);
    // Who took part (core#156): ids of figures[], in the form fsspx introduced.
    if (ev.figures !== undefined) {
      if (!isArr(ev.figures)) err(`${at}.figures must be an array of figure ids`);
      else {
        ev.figures.forEach((id) => { if (!figureIds.has(id)) err(`${at}.figures: no figure has the id ${JSON.stringify(id)}`); });
        if (new Set(ev.figures).size !== ev.figures.length) err(`${at}.figures names someone twice`);
      }
    }
    // Key events (core#3): a short label the ribbon prints above the lanes.
    if (ev.highlight !== undefined && (!isStr(ev.highlight) || ev.highlight.length > 28)) err(`${at}.highlight must be a short label (1-28 characters)`);
    // Disputed dates (core#120): attributed claims, each with its own sources.
    // The event's own year must lie inside the claimed range, so placement is
    // always one of the claims or between them - never a date nobody claims.
    if (ev.dateClaims !== undefined) {
      if (!isArr(ev.dateClaims) || ev.dateClaims.length < 2) err(`${at}.dateClaims must list at least two claims (one date is not a dispute)`);
      else {
        ev.dateClaims.forEach((c, j) => {
          const ct = `${at}.dateClaims[${j}]`;
          if (!Number.isInteger(c.year) || c.year === 0) err(`${ct}.year must be a non-zero integer (1 BCE is -1)`);
          if (c.to !== undefined && (!Number.isInteger(c.to) || c.to === 0 || c.to < c.year)) err(`${ct}.to must be a non-zero integer, not before year`);
          // Day-level claims (core#156): `date` refines `year`, `toDate` refines `to`.
          if (c.date !== undefined && !(isStr(c.date) && c.date.length > 4 && parseDate(c.date))) err(`${ct}.date must be a real date, YYYY-MM or YYYY-MM-DD`);
          else if (c.date !== undefined && parseDate(c.date)[0] !== c.year) err(`${ct}.date ${c.date} is not in its year ${c.year}`);
          if (c.toDate !== undefined) {
            if (!(isStr(c.toDate) && c.toDate.length > 4 && parseDate(c.toDate))) err(`${ct}.toDate must be a real date, YYYY-MM or YYYY-MM-DD`);
            else if (c.date === undefined) err(`${ct}.toDate needs a date to start from`);
            else if (parseDate(c.toDate)[0] !== (c.to === undefined ? c.year : c.to)) err(`${ct}.toDate ${c.toDate} is not in the year the claim ends`);
            else if (parseDate(c.date) && dateSpan(c.toDate)[1] < dateSpan(c.date)[0]) err(`${ct}.toDate is before its date`);
          }
          if (!isStr(c.by)) err(`${ct}.by missing: say who dates it this way (attribute, don't assert)`);
          checkSources(ct, c.sources, true);
        });
        const lo = Math.min(...ev.dateClaims.map((c) => c.year));
        const hi = Math.max(...ev.dateClaims.map((c) => (Number.isInteger(c.to) ? c.to : c.year)));
        if (isNum(ev.year) && (ev.year < lo || ev.year > hi)) err(`${at}.year ${ev.year} lies outside its dateClaims (${lo}..${hi}); place the event on a claimed date`);
        // The same rule to the day, where the claims and the event go that far.
        const dated = ev.dateClaims.some((c) => c.date !== undefined);
        const sound = ev.dateClaims.every((c) => [c.date, c.toDate].every((x) => x === undefined || parseDate(x)));
        if (dated && sound && isStr(ev.date) && ev.date.length > 4 && parseDate(ev.date)) {
          const spans = ev.dateClaims.map(claimSpan);
          const own = dateSpan(ev.date); // a month only has to touch the claims
          if (own[1] < Math.min(...spans.map((x) => x[0])) || own[0] > Math.max(...spans.map((x) => x[1]))) err(`${at}.date ${ev.date} lies outside its dateClaims; place the event on a claimed date`);
        }
      }
    }
  });
}

if (isArr(d.events)) {
  const n = d.events.filter((e) => e && e.highlight !== undefined).length;
  if (n > 6) err(`events: ${n} highlighted; the ribbon names at most 6 key events (core#3)`);
}

// ---- threads (per-repo lane taxonomy — core#23) -----------------------------
// Events may carry an OPTIONAL `threads: string[]` naming the storyline(s)
// they belong to. The vocabulary is per-repo and editorial: it must be declared
// in meta.threads — with a visible editorial note and each lane's grounding —
// never invented in code or derived by clustering the text. An absent field is
// always valid (this rolls out with no flag day), and a dataset without the
// key must build byte-identically. See sourcing-rules ("Thread taxonomies are
// a reading") for the editorial rules the declaration encodes.
const laneIds = new Set();
if (d.meta && d.meta.threads !== undefined) {
  const t = d.meta.threads;
  const at = 'meta.threads';
  if (!isStr(t.note)) {
    err(`${at}.note missing — the visible statement that the lane taxonomy is an editorial reading, not a neutral fact (rendered wherever lanes render)`);
  }
  if (!isArr(t.lanes) || t.lanes.length === 0) {
    err(`${at}.lanes must be a non-empty array of { id, label, basis }`);
  } else {
    t.lanes.forEach((l, i) => {
      const lAt = `${at}.lanes[${i}]`;
      if (!isStr(l.id)) err(`${lAt}.id missing`);
      else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(l.id)) err(`${lAt}.id must be kebab-case, got "${l.id}"`);
      else if (laneIds.has(l.id)) err(`${lAt}.id duplicated: ${l.id}`);
      else laneIds.add(l.id);
      if (!isStr(l.label)) err(`${lAt}.label missing`);
      if (!isStr(l.basis)) err(`${lAt}.basis missing — name what grounds this lane, so the editorial decision is recorded in the data, not implied by it`);
      checkSources(lAt, l.sources, false);
    });
  }
}
if (isArr(d.events)) {
  d.events.forEach((ev, i) => {
    if (ev.threads === undefined) return;
    const at = `events[${i}]`;
    if (!isArr(ev.threads) || !ev.threads.every(isStr)) {
      return err(`${at}.threads must be an array of lane ids (an array even for one lane — cross-cutting events belong to more than one thread)`);
    }
    if (laneIds.size === 0) {
      return err(`${at}.threads used but meta.threads declares no lanes — declare the taxonomy (note + lanes with id/label/basis) before tagging events`);
    }
    for (const th of ev.threads) {
      if (!laneIds.has(th)) err(`${at}.threads: unknown lane id "${th}" (not declared in meta.threads.lanes)`);
    }
  });
}

// ---- figures --------------------------------------------------------------
if (!isArr(d.figures) || d.figures.length === 0) err('figures[] missing or empty');
else {
  d.figures.forEach((f, i) => {
    const at = `figures[${i}]`;
    if (!isStr(f.name)) err(`${at}.name missing`);
    if (!isStr(f.role)) err(`${at}.role missing`);
    checkSources(at, f.sources, true);
  });
}

// ---- organizations --------------------------------------------------------
if (d.organizations !== undefined) {
  if (!isArr(d.organizations)) err('organizations must be an array');
  else d.organizations.forEach((o, i) => {
    const at = `organizations[${i}]`;
    if (!isStr(o.name)) err(`${at}.name missing`);
    if (!isStr(o.relation)) err(`${at}.relation missing`);
    checkSources(at, o.sources, true);
  });
}

// ---- lineage (genealogy trees; alias episcopalLineage) --------------------
function checkLineageNode(node, at) {
  if (!node || !isStr(node.name)) return err(`${at}.name missing`);
  checkSources(at, node.sources, true);
  if (node.edge !== undefined && node.edge !== 'direct' && node.edge !== 'indirect') {
    err(`${at}.edge must be "direct" or "indirect", got "${node.edge}"`);
  }
  if (node.edgeLabel !== undefined && !isStr(node.edgeLabel)) err(`${at}.edgeLabel must be a string`);
  if (node.children !== undefined) {
    if (!isArr(node.children)) return err(`${at}.children must be an array`);
    node.children.forEach((c, i) => checkLineageNode(c, `${at}.children[${i}]`));
  }
}
if (d.lineage !== undefined && d.episcopalLineage !== undefined) {
  err('declare either lineage or episcopalLineage (alias), not both');
}
const lineage = d.lineage !== undefined ? d.lineage : d.episcopalLineage;
const lineageKey = d.lineage !== undefined ? 'lineage' : 'episcopalLineage';
if (lineage !== undefined) {
  if (!isStr(lineage.note)) err(`${lineageKey}.note missing`);
  for (const k of ['heading', 'navLabel']) {
    if (lineage[k] !== undefined && !isStr(lineage[k])) err(`${lineageKey}.${k} must be a string`);
  }
  if (!isArr(lineage.trees) || lineage.trees.length === 0) {
    err(`${lineageKey}.trees must be a non-empty array`);
  } else {
    lineage.trees.forEach((t, i) => {
      const at = `${lineageKey}.trees[${i}]`;
      if (!isStr(t.title)) err(`${at}.title missing`);
      if (t.separate !== undefined && typeof t.separate !== 'boolean') err(`${at}.separate must be boolean`);
      checkSources(at, t.sources, true);
      checkLineageNode(t.root, `${at}.root`);
    });
  }
}

// ---- branchTimeline ("subway diagram") ------------------------------------
if (d.branchTimeline !== undefined) {
  const bt = d.branchTimeline;
  const at = 'branchTimeline';
  for (const k of ['heading', 'navLabel', 'note']) {
    if (bt[k] !== undefined && !isStr(bt[k])) err(`${at}.${k} must be a string`);
  }
  if (bt.pxPerYear !== undefined && (!isNum(bt.pxPerYear) || bt.pxPerYear <= 0)) {
    err(`${at}.pxPerYear must be a positive number`);
  }
  if (!bt.trunk) err(`${at}.trunk missing`);
  else {
    if (!isStr(bt.trunk.label)) err(`${at}.trunk.label missing`);
    if (!isNum(bt.trunk.start)) err(`${at}.trunk.start must be a year (number)`);
    checkSources(`${at}.trunk`, bt.trunk.sources, true);
  }
  const startYear = isNum(bt.start) ? bt.start : bt.trunk && bt.trunk.start;
  if (!isNum(bt.end)) err(`${at}.end missing (the year the diagram runs to)`);
  else if (isNum(startYear) && bt.end <= startYear) err(`${at}.end must be after the start year`);
  if (!isArr(bt.branches) || bt.branches.length === 0) {
    err(`${at}.branches must be a non-empty array`);
  } else {
    // `from` must resolve to the trunk or an EARLIER branch (lanes are
    // assigned in listing order, so forks always point upward).
    const ids = new Set([(bt.trunk && bt.trunk.id) || 'trunk']);
    bt.branches.forEach((b, i) => {
      const bAt = `${at}.branches[${i}]`;
      if (!isStr(b.label)) err(`${bAt}.label missing`);
      if (!isNum(b.year)) err(`${bAt}.year must be a number`);
      else {
        if (isNum(startYear) && b.year < startYear) err(`${bAt}.year ${b.year} is before the timeline start ${startYear}`);
        if (isNum(bt.end) && b.year > bt.end) err(`${bAt}.year ${b.year} is after branchTimeline.end ${bt.end}`);
      }
      if (b.end !== undefined) {
        if (!isNum(b.end)) err(`${bAt}.end must be a number`);
        else {
          if (isNum(b.year) && b.end < b.year) err(`${bAt}.end ${b.end} is before its fork year ${b.year}`);
          if (isNum(bt.end) && b.end > bt.end) err(`${bAt}.end ${b.end} is after branchTimeline.end ${bt.end}`);
        }
      }
      if (b.from !== undefined && !ids.has(b.from)) err(`${bAt}.from: unknown id "${b.from}" (must be the trunk or an earlier branch)`);
      if (b.id !== undefined) {
        if (!isStr(b.id)) err(`${bAt}.id must be a string`);
        else if (ids.has(b.id)) err(`${bAt}.id duplicated: ${b.id}`);
        else ids.add(b.id);
      }
      checkSources(bAt, b.sources, true);
    });
  }
}

// ---- numbersChart (contested-numbers chart) -------------------------------
// Design principle: contested numbers are never silently unified. Each series
// carries its OWN unit and its OWN source label and its OWN citation; the chart
// as a whole carries an explicit "not directly comparable" banner (unitNote).
if (d.numbersChart !== undefined) {
  const nc = d.numbersChart;
  const at = 'numbersChart';
  for (const k of ['heading', 'navLabel', 'note']) {
    if (nc[k] !== undefined && !isStr(nc[k])) err(`${at}.${k} must be a string`);
  }
  // The "not directly comparable" banner is mandatory — it is the honesty flag
  // that keeps incomparable series from reading as one comparable measurement.
  if (!isStr(nc.unitNote)) err(`${at}.unitNote missing (the explicit "not directly comparable" banner is required)`);
  if (!isArr(nc.series) || nc.series.length === 0) {
    err(`${at}.series must be a non-empty array`);
  } else {
    nc.series.forEach((s, i) => {
      const sAt = `${at}.series[${i}]`;
      if (!isStr(s.label)) err(`${sAt}.label missing`);
      // Per-series source label (WHO reported it) and unit — the series are
      // never merged onto one scale, so each declares its own.
      if (!isStr(s.sourceLabel)) err(`${sAt}.sourceLabel missing (name who reported this series)`);
      if (!isStr(s.unit)) err(`${sAt}.unit missing (each series keeps its own unit)`);
      if (s.axisMax !== undefined && (!isNum(s.axisMax) || s.axisMax <= 0)) {
        err(`${sAt}.axisMax must be a positive number`);
      }
      // Every series must be cited — the bars never assert an uncited number.
      checkSources(sAt, s.sources, true);
      if (!isArr(s.points) || s.points.length === 0) {
        err(`${sAt}.points must be a non-empty array`);
      } else {
        s.points.forEach((p, j) => {
          const pAt = `${sAt}.points[${j}]`;
          if (!isNum(p.value)) err(`${pAt}.value must be a number`);
          if (!isStr(p.display)) err(`${pAt}.display missing (the human-readable, attributed value)`);
          if (p.year !== undefined && !isNum(p.year) && !isStr(p.year)) {
            err(`${pAt}.year must be a number or string`);
          }
        });
      }
    });
  }
}

// ---- approvalLadder (how far a case went; core ADR-0007) -------------------
// The build refuses a bad ladder; checking here names the fault before it.
if (d.approvalLadder !== undefined) {
  const { ladderRungs } = require('../build.js');
  try {
    (ladderRungs(d.approvalLadder) || []).forEach((st, i) => checkSources(`approvalLadder.stages[${i}]`, st.sources, false));
  } catch (e) { err(e.message); }
}

// ---- asOf (present-tense statements; core#148) ------------------------------
// The date a statement about the present was last true. Its place is wherever
// the page prints it; anywhere else the reader would never see it. An old one
// is a WARNING: failing would block unrelated work on a site.
// A site whose own section prints `renderAsOf` adds that section's path here.
const AS_OF_PRINTED = [
  /^(facts|events|figures|organizations)\[\d+\]$/,
  /^disambiguation\.items\[\d+\]$/,
  /^approvalLadder\.stages\[\d+\]$/,
  /^(lineage|episcopalLineage)\.trees\[\d+\]\.root(\.children\[\d+\])*$/,
];
(function checkAsOfAndEvidence() {
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10); // every time zone's today
  const walk = (node, at) => {
    if (!node || typeof node !== 'object') return;
    // The main list is checked above; a site may keep a second (olavo's philosophers).
    if (/\.references\[\d+\]$/.test(at) && badEvidence(node.evidence)) err(`${at}.${EVIDENCE_RULE}`);
    if (!isArr(node) && node.asOf !== undefined) {
      if (!AS_OF_PRINTED.some((re) => re.test(at))) err(`${at ? `${at}.` : ''}asOf is not printed there; use it on a fact, event, figure, organization, disambiguation item, ladder rung or lineage node`);
      if (!isDay(node.asOf)) err(`${at}.asOf must be a real date, YYYY-MM-DD, got ${JSON.stringify(node.asOf)}`);
      else if (node.asOf > tomorrow) err(`${at}.asOf ${node.asOf} is in the future`);
    }
    for (const k of Object.keys(node)) walk(node[k], isArr(node) ? `${at}[${k}]` : (at ? `${at}.${k}` : k));
  };
  walk(d, '');
  const stale = staleStatements(d);
  if (stale.length) {
    console.warn(`⚠ ${stale.length} statement(s) about the present were last checked over six months ago (the build is not blocked):\n`
      + stale.map((x) => `  - ${x.at} "${x.text}" (as of ${x.asOf})`).join('\n')
      + '\n  Check each at its source, then correct it or bring asOf up to date.');
  }
})();

// ---- sourcing (how well each period is sourced; core#158) --------------------
if (d.sourcing !== undefined) {
  if (d.sourcing === null || typeof d.sourcing !== 'object' || isArr(d.sourcing)) err('sourcing must be an object ({} is enough)');
  else {
    for (const k of ['heading', 'navLabel', 'note']) {
      if (d.sourcing[k] !== undefined && !isStr(d.sourcing[k])) err(`sourcing.${k} must be a string`);
    }
  }
}

// ---- chronologySpine (events per decade) ------------------------------------
if (d.chronologySpine !== undefined) {
  for (const k of ['heading', 'navLabel', 'note']) {
    if (d.chronologySpine[k] !== undefined && !isStr(d.chronologySpine[k])) err(`chronologySpine.${k} must be a string`);
  }
}

// ---- placesMap (gazetteer-driven map) --------------------------------------
// Design principles (core#24): a place string resolves to a LIST of gazetteer
// ids (compound " / " strings are one event in several places); an unresolved
// place string is a WARNING, never a hard error — the dataset must stay
// editable without a coordinate lookup blocking a commit. The vendored
// gazetteer itself, however, must be well-formed when the map is declared.
if (d.placesMap !== undefined) {
  const pm = d.placesMap;
  const at = 'placesMap';
  if (pm === null || typeof pm !== 'object' || Array.isArray(pm)) {
    err(`${at} must be an object`);
  } else {
    for (const k of ['heading', 'navLabel', 'note']) {
      if (pm[k] !== undefined && !isStr(pm[k])) err(`${at}.${k} must be a string`);
    }
  }

  let gaz = null;
  try {
    gaz = JSON.parse(fs.readFileSync(path.join(ROOT, PLACES_FILE), 'utf8'));
  } catch (e) {
    err(`${at} is declared but ${PLACES_FILE} is missing or unreadable (${e.message}). Run: node scripts/sync-places.js`);
  }
  if (gaz) {
    if (!isArr(gaz.places) || gaz.places.length === 0) {
      err(`${PLACES_FILE}: places must be a non-empty array`);
    } else {
      const seen = new Set();
      gaz.places.forEach((p, i) => {
        const pAt = `${PLACES_FILE}: places[${i}]`;
        if (!isStr(p.id)) err(`${pAt}.id missing`);
        else if (seen.has(p.id)) err(`${pAt}.id "${p.id}" duplicated`);
        else seen.add(p.id);
        if (!isStr(p.name)) err(`${pAt}.name missing`);
        if (p.kind === 'non-geographic') {
          // Scopes ("Worldwide") deliberately carry no coordinates — and so
          // have no coordinate source to cite.
          if (p.lat !== undefined || p.lon !== undefined) err(`${pAt}: non-geographic entries must not carry lat/lon`);
        } else {
          // Coordinates are cited like everything else in this family.
          if (!isStr(p.source)) err(`${pAt}.source missing (coordinates are cited like any other fact)`);
          if (!isNum(p.lat) || p.lat < -90 || p.lat > 90) err(`${pAt}.lat must be a number in [-90, 90]`);
          if (!isNum(p.lon) || p.lon < -180 || p.lon > 180) err(`${pAt}.lon must be a number in [-180, 180]`);
        }
        if (p.variants !== undefined && (!isArr(p.variants) || p.variants.some((v) => !isStr(v)))) {
          err(`${pAt}.variants must be an array of strings`);
        }
      });
    }

    // Unresolved place strings: warn, never fail (core#24).
    const index = placeIndex(gaz);
    const unresolved = new Map(); // string -> event count
    for (const ev of d.events || []) {
      if (!ev.place) continue;
      const { missing } = resolvePlaceString(ev.place, index);
      for (const m of missing) unresolved.set(m, (unresolved.get(m) || 0) + 1);
    }
    if (unresolved.size) {
      console.warn(
        `⚠ ${unresolved.size} place string(s) not in the gazetteer (events stay valid; they will not be mapped):\n`
        + [...unresolved.entries()].map(([s, n]) => `  - "${s}" (${n} event${n === 1 ? '' : 's'})`).join('\n')
        + '\n  Add them to cronologia/core data/places.json and re-run scripts/sync-places.js.'
      );
    }
  }
}

// ---- catalogue (objects, where they are kept, and their images) -----------
// Unlike an event's place, an item's `site` is the whole point of its map
// marker, so an unresolved site is an ERROR here. Images are publications:
// each must carry a licence from the free vocabulary and full attribution,
// and its file must exist — a missing file ships a broken image.
if (d.catalogue !== undefined) {
  const cat = d.catalogue;
  const at = 'catalogue';
  if (cat === null || typeof cat !== 'object' || Array.isArray(cat)) {
    err(`${at} must be an object`);
  } else if (!isArr(cat.items) || cat.items.length === 0) {
    err(`${at}.items must be a non-empty array`);
  } else {
    let gaz = null;
    try { gaz = JSON.parse(fs.readFileSync(path.join(ROOT, PLACES_FILE), 'utf8')); } catch (e) {
      err(`${at} is declared but ${PLACES_FILE} is missing or unreadable (${e.message}). Run: node scripts/sync-places.js`);
    }
    const index = gaz ? placeIndex(gaz) : null;
    const { CATALOGUE_LICENSES } = require('../build.js');
    const ids = new Set();
    cat.items.forEach((it, i) => {
      const iAt = `${at}.items[${i}]`;
      if (!isStr(it.id) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(it.id)) err(`${iAt}.id must be kebab-case`);
      else if (ids.has(it.id)) err(`${iAt}.id duplicated: ${it.id}`);
      else ids.add(it.id);
      if (!isStr(it.name)) err(`${iAt}.name missing`);
      if (!isStr(it.site)) err(`${iAt}.site missing (the gazetteer name of the building)`);
      else if (index) {
        const { missing } = resolvePlaceString(it.site, index);
        if (missing.length) err(`${iAt}.site "${it.site}" is not in ${PLACES_FILE}; add it to cronologia/core data/places.json and run scripts/sync-places.js`);
      }
      for (const k of ['where', 'object', 'visibility', 'attested', 'dating', 'church']) {
        if (it[k] !== undefined && !isStr(it[k])) err(`${iAt}.${k} must be a string`);
      }
      checkSources(iAt, it.sources, true);
      if (it.image !== undefined) {
        const im = it.image; const mAt = `${iAt}.image`;
        if (!isStr(im.file) || im.file.includes('/') || im.file.includes('..')) err(`${mAt}.file must be a bare filename in src/img/`);
        else if (!fs.existsSync(path.join(ROOT, 'src', 'img', im.file))) err(`${mAt}.file src/img/${im.file} does not exist`);
        if (!isStr(im.license) || !CATALOGUE_LICENSES.test(im.license)) {
          err(`${mAt}.license "${im.license}" is not a free licence this site may publish (Public domain, CC0, CC BY, CC BY-SA)`);
        }
        for (const k of ['credit', 'sourceUrl', 'alt']) if (!isStr(im[k])) err(`${mAt}.${k} missing (attribution is required)`);
        if (isStr(im.sourceUrl) && !/^https:\/\//.test(im.sourceUrl)) err(`${mAt}.sourceUrl must be an https URL`);
        if (/BY/.test(im.license || '') && !isStr(im.licenseUrl)) err(`${mAt}.licenseUrl missing (CC BY licences require a link to the licence)`);
        for (const k of ['width', 'height']) if (im[k] !== undefined && !isNum(im[k])) err(`${mAt}.${k} must be a number`);
      }
    });
  }
}

// ---- map (country tier map — core#3) ---------------------------------------
if (d.map !== undefined) {
  const m = d.map;
  const at = 'map';
  for (const k of ['heading', 'navLabel']) {
    if (m[k] !== undefined && !isStr(m[k])) err(`${at}.${k} must be a string`);
  }
  if (!isStr(m.note)) err(`${at}.note missing (the section's editorial framing)`);
  if (!isStr(m.unlistedLabel)) err(`${at}.unlistedLabel missing — say what an UNFILLED country means here; on a contested subject, absence is a statement too`);
  let svgIds = null;
  try {
    const svg = fs.readFileSync(path.join(ROOT, 'src', 'latam.svg'), 'utf8');
    svgIds = new Set([...svg.matchAll(/id="ne-([A-Z]{2})"/g)].map((x) => x[1]));
  } catch {
    err(`${at}: src/latam.svg missing — the map cannot render without the vendored base map (copy it from core/template)`);
  }
  const tierIds = new Set();
  if (!isArr(m.tiers) || m.tiers.length === 0 || m.tiers.length > 4) {
    err(`${at}.tiers must be 1–4 entries of { id, label } (listing order = visual rank, strongest first; four steps keep the scale readable)`);
  } else {
    m.tiers.forEach((t, i) => {
      const tAt = `${at}.tiers[${i}]`;
      if (!isStr(t.id)) err(`${tAt}.id missing`);
      else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(t.id)) err(`${tAt}.id must be kebab-case, got "${t.id}"`);
      else if (tierIds.has(t.id)) err(`${tAt}.id duplicated: ${t.id}`);
      else tierIds.add(t.id);
      if (!isStr(t.label)) err(`${tAt}.label missing (the legend renders it — a tier is an editorial claim, so it must say what it claims)`);
    });
  }
  if (!isArr(m.countries) || m.countries.length === 0) {
    err(`${at}.countries must be a non-empty array`);
  } else {
    const seen = new Set();
    m.countries.forEach((c, i) => {
      const cAt = `${at}.countries[${i}]`;
      if (!isStr(c.code) || !/^[A-Z]{2}$/.test(c.code)) err(`${cAt}.code must be an ISO alpha-2 code, got "${c.code}"`);
      else if (seen.has(c.code)) err(`${cAt}.code duplicated: ${c.code}`);
      else {
        seen.add(c.code);
        if (svgIds && !svgIds.has(c.code)) err(`${cAt}.code "${c.code}" has no path in src/latam.svg (regenerate with scripts/gen-latam-svg.js if the country should be added)`);
      }
      if (!isStr(c.name)) err(`${cAt}.name missing`);
      if (!isStr(c.tier) || !tierIds.has(c.tier)) err(`${cAt}.tier: unknown tier "${c.tier}" (not declared in map.tiers)`);
      if (!isStr(c.note)) err(`${cAt}.note missing`);
      checkSources(cAt, c.sources, true);
    });
  }
}

// ---- disambiguation -------------------------------------------------------
if (d.disambiguation !== undefined) {
  const items = d.disambiguation.items;
  if (!isArr(items)) err('disambiguation.items must be an array');
  else items.forEach((it, i) => {
    const at = `disambiguation.items[${i}]`;
    if (!isStr(it.title)) err(`${at}.title missing`);
    if (!isStr(it.text)) err(`${at}.text missing`);
    checkSources(at, it.sources, true);
  });
}

// ---- glossary cross-links -------------------------------------------------
// Every [[term-id]] marker (see build.js) must resolve to a known glossary
// term. The known ids are read from the vendored, pinned list in
// data/glossary-terms.json (refresh with scripts/sync-glossary-terms.js) — a
// deterministic, offline check, consistent with this repo's no-network build.
// A dataset with no markers is unaffected: the vendored list is consulted only
// when a marker is actually present, so the feature stays fully opt-in.
(function checkGlossaryLinks() {
  // Collect every [[…]] marker across all string fields, remembering where.
  const found = []; // { id, at }
  const walk = (node, at) => {
    if (typeof node === 'string') {
      for (const id of glossaryMarkerIds(node)) found.push({ id, at });
    } else if (Array.isArray(node)) {
      node.forEach((v, i) => walk(v, `${at}[${i}]`));
    } else if (node && typeof node === 'object') {
      for (const k of Object.keys(node)) walk(node[k], at ? `${at}.${k}` : k);
    }
  };
  walk(d, '');
  if (found.length === 0) return; // feature unused — nothing to validate

  let known;
  try {
    const g = JSON.parse(fs.readFileSync(path.join(ROOT, GLOSSARY_TERMS_FILE), 'utf8'));
    known = new Set(g.terms || []);
  } catch (e) {
    err(`${found.length} glossary [[…]] marker(s) present but ${GLOSSARY_TERMS_FILE} is missing or unreadable (${e.message}). Run: node scripts/sync-glossary-terms.js`);
    return;
  }
  const unknown = new Map(); // id -> first location
  for (const { id, at } of found) {
    if (!known.has(id) && !unknown.has(id)) unknown.set(id, at);
  }
  for (const [id, at] of unknown) {
    err(`${at}: unknown glossary term id "${id}" — not in ${GLOSSARY_TERMS_FILE} (re-run scripts/sync-glossary-terms.js if the glossary added it)`);
  }
})();

// ---- reference types: a closed vocabulary (core#74) -------------------------
// `type` is chrome, not prose: the renderer looks it up in the UI table, so a
// type outside the table would print a raw English word on a localized page.
// Every `references` array in the dataset is checked - the top-level one and
// any a site nests (olavo's philosophers carry their own) - and every
// offender is named in one run. The set must equal build.js's UI.en.refTypes
// (a test enforces it). Classify by what the document IS; a stance or a
// judgement of primacy belongs in the translated publisherNote.
const REF_TYPES = new Set([
  'news', 'academic', 'archive', 'official', 'encyclopedia', 'web', 'corpus', 'database',
  'video', 'index', 'book', 'report', 'legal', 'testimony', 'analysis',
]);
(function checkRefTypes() {
  const bad = [];
  const walk = (node, at) => {
    if (Array.isArray(node)) node.forEach((v, i) => walk(v, `${at}[${i}]`));
    else if (node && typeof node === 'object') {
      for (const k of Object.keys(node)) {
        if (k === 'references' && Array.isArray(node[k])) {
          node[k].forEach((r, i) => {
            if (r && isStr(r.type) && !REF_TYPES.has(r.type)) bad.push(`${at ? at + '.' : ''}references[${i}] (${r.id || '?'}): "${r.type}"`);
          });
        }
        walk(node[k], at ? `${at}.${k}` : k);
      }
    }
  };
  walk(d, '');
  if (bad.length) {
    err(`${bad.length} reference type(s) outside the closed vocabulary (${[...REF_TYPES].join(', ')}):\n    ` +
      bad.join('\n    ') + '\n    Retype by what the document is; put any stance in publisherNote (core#74).');
  }
})();

if (errors.length) {
  console.error(`✗ ${errors.length} problem(s):\n` + errors.map((e) => `  - ${e}`).join('\n'));
  process.exit(1);
}
console.log(`✓ ${FILE} is valid (${d.events.length} events, ${d.figures.length} figures, ${d.references.length} references).`);
