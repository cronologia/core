#!/usr/bin/env node
'use strict';
/*
 * The book compiler (core#157, ADR-0011). Turns a site into a print-ready book.
 *
 *   node scripts/book.js pt            final: every chapter must be written
 *   node scripts/book.js pt --draft    unwritten chapters appear, marked as such
 *     --check   check only; write nothing
 *     --html    write the HTML and stop; needs no browser
 *     --out DIR write somewhere other than book/out/
 *
 * It reads data/book.json (the plan), book/<lang>/<file>.md (the prose) and the
 * site's own data, translations and renderers. `node build.js` never calls it,
 * and a site without a plan is left alone. Shapes: AGENTS.md, "The book".
 *
 * No dependencies. Only the PDF needs a Chromium, found when the script runs:
 * $CHROMIUM_PATH, then an installed Playwright's, then $PATH.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { pathToFileURL } = require('url');
const { spawnSync } = require('child_process');
const B = require('../build.js');

const { esc } = B;
const ROOT = path.join(__dirname, '..');
const LANG_TAG = { en: 'en', es: 'es', pt: 'pt-BR' };
const MAX_PASSES = 6;

/** The book's own words. The site's (month names, figure captions) come from build.js. */
const UI = {
  en: {
    contents: 'Contents', part: (n) => `Part ${n}`, chapter: (n) => `Chapter ${n}`, inChapter: 'In this chapter',
    notes: 'Notes', sources: 'Sources', index: 'Index of people', figure: (n) => `Figure ${n}.`,
    sourcesIntro: 'Every source cited in this book, by author, or by title where the source names no author. The comments on the sources are this project’s own.',
    figCites: 'Numbers in square brackets refer to the list of sources.',
    omitted: 'Left out of this book', omittedIntro: 'Events recorded in the chronology that no chapter tells, and why.',
    seePage: (n) => `see p. ${n}`, seeChapter: (n) => `see chapter ${n}`, noteAbove: (n) => `note ${n}`,
    archived: (d) => `archived ${d}`, unwritten: 'not written',
    unwrittenNote: 'This chapter has not been written. The plan gives it the events listed below.',
    draft: 'Draft', draftNote: (n, m) => `Draft: ${n} of ${m} chapters written. The others appear in the plan and are marked as not written.`,
    data: (url, d) => `Compiled from the open chronology at ${url}, as of ${d}.`,
  },
  es: {
    contents: 'Índice', part: (n) => `Parte ${n}`, chapter: (n) => `Capítulo ${n}`, inChapter: 'En este capítulo',
    notes: 'Notas', sources: 'Fuentes', index: 'Índice de personas', figure: (n) => `Figura ${n}.`,
    sourcesIntro: 'Todas las fuentes citadas en este libro, por autor, o por título cuando la fuente no nombra autor. Los comentarios sobre las fuentes son de este proyecto.',
    figCites: 'Los números entre corchetes remiten a la lista de fuentes.',
    omitted: 'Lo que queda fuera de este libro', omittedIntro: 'Acontecimientos registrados en la cronología que ningún capítulo narra, y el motivo.',
    seePage: (n) => `véase la p. ${n}`, seeChapter: (n) => `véase el capítulo ${n}`, noteAbove: (n) => `nota ${n}`,
    archived: (d) => `archivado el ${d}`, unwritten: 'sin escribir',
    unwrittenNote: 'Este capítulo aún no se ha escrito. El plan le asigna los acontecimientos enumerados abajo.',
    draft: 'Borrador', draftNote: (n, m) => `Borrador: ${n} de ${m} capítulos escritos. Los demás figuran en el plan y están marcados como no escritos.`,
    data: (url, d) => `Compilado a partir de la cronología abierta en ${url}, en su estado del ${d}.`,
  },
  pt: {
    contents: 'Sumário', part: (n) => `Parte ${n}`, chapter: (n) => `Capítulo ${n}`, inChapter: 'Neste capítulo',
    notes: 'Notas', sources: 'Fontes', index: 'Índice de pessoas', figure: (n) => `Figura ${n}.`,
    sourcesIntro: 'Todas as fontes citadas neste livro, por autor, ou por título quando a fonte não nomeia autor. Os comentários sobre as fontes são deste projeto.',
    figCites: 'Os números entre colchetes remetem à lista de fontes.',
    omitted: 'O que ficou fora deste livro', omittedIntro: 'Acontecimentos registrados na cronologia que nenhum capítulo narra, e o motivo.',
    seePage: (n) => `ver p. ${n}`, seeChapter: (n) => `ver capítulo ${n}`, noteAbove: (n) => `nota ${n}`,
    archived: (d) => `arquivado em ${d}`, unwritten: 'não escrito',
    unwrittenNote: 'Este capítulo ainda não foi escrito. O plano lhe reserva os acontecimentos listados abaixo.',
    draft: 'Rascunho', draftNote: (n, m) => `Rascunho: ${n} de ${m} capítulos escritos. Os demais constam do plano e estão marcados como não escritos.`,
    data: (url, d) => `Compilado da cronologia aberta em ${url}, no estado de ${d}.`,
  },
};

/** The figures a book can show, each drawn by the site's own renderer (ADR-0008).
 *  Not the chronology spine: it is wider than a 6x9in page, and the ribbon shows
 *  the same events with their storylines. */
const FIGURES = {
  ribbon: (d, ev, refs, t) => {
    const layout = B.layoutRiver(ev, d.meta.threads);
    return layout ? `<div class="rv-lanes">${B.renderRiverRibbon(layout, t, true)}</div>` : '';
  },
  threads: (d, ev, refs, t) => B.renderSwimlanes(d.meta.threads, ev, refs, t),
  sourcing: (d, ev, refs, t) => B.renderSourcing(d.sourcing, ev, d.references, t),
  approvalLadder: (d, ev, refs, t) => B.renderApprovalLadder(d.approvalLadder, refs, t),
  lineage: (d, ev, refs, t) => B.renderLineageSection(d.lineage || d.episcopalLineage, refs, t),
  branchTimeline: (d, ev, refs, t) => (d.branchTimeline ? B.renderBranchTimeline(d.branchTimeline, refs, t) : ''),
  numbersChart: (d, ev, refs, t) => (d.numbersChart ? B.renderNumbersChart(d.numbersChart, refs, t) : ''),
  map: (d, ev, refs, t) => (d.map ? B.renderTierMap(d.map, refs, t) : ''),
  placesMap: (d, ev, refs, t) => (d.placesMap ? B.renderPlacesMap(d.placesMap, ev, B.loadPlaces(), B.loadWorld(), t) : ''),
};

const roman = (n) => ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'][n] || String(n);

/** Curly quotation marks, for every string and language alike. The datasets mix
 *  straight marks and guillemets; a book cannot. Spanish keeps its guillemets. */
function quotes(s, lang) {
  const out = String(s)
    .replace(/(^|[\s([{«“‘—–/])"/g, '$1“').replace(/"/g, '”')
    .replace(/(^|[\s([{«“—–/])'/g, '$1‘').replace(/'/g, '’');
  return lang === 'es' ? out : out.replace(/«/g, '“').replace(/»/g, '”');
}

/**
 * Check the plan and the prose and lay out the book, without printing it.
 * Returns { errors, warnings, render }. render(pages, blanks) gives the HTML
 * for a map of anchor -> page number and a set of sections that need a blank
 * page before them; print() finds both.
 */
function compile({ data, dict = {}, archives = {}, plan, prose, lang, draft = false, css = '' }) {
  const errors = []; const warnings = [];
  const fail = (m) => { if (!errors.includes(m)) errors.push(m); };
  const t = B.UI[lang]; const u = UI[lang];
  if (!t || !u) return { errors: [`unknown language "${lang}"`], warnings };
  const q = (s) => esc(quotes(s, lang));

  // ---- strings ------------------------------------------------------------
  /** A plan string in the book's language. */
  const say = (value, where) => {
    const s = value && value[lang];
    if (typeof s === 'string' && s.trim()) return s;
    fail(`missing translation (${lang}): data/book.json ${where}${value && value.en ? ` — "${value.en}"` : ''}`);
    return '';
  };
  if (lang !== 'en') {
    for (const s of B.collectTranslatable(data)) {
      if (!Object.prototype.hasOwnProperty.call(dict, s)) fail(`missing translation (${lang}): data/i18n/${lang}.json has no entry for "${s}"`);
    }
  }
  const d = B.localizeData(data, dict, lang);
  /** Dataset prose as plain text: a glossary marker leaves its words. */
  const plain = (s) => q(B.stripGlossaryMarkers(s || ''));

  // ---- the plan against the dataset ---------------------------------------
  const events = new Map();
  (d.events || []).forEach((e, i) => {
    if (e.id) events.set(e.id, e); else fail(`events[${i}] ("${data.events[i].title}") has no id: run node scripts/add-ids.js`);
  });
  const refs = new Map((d.references || []).map((r) => [r.id, r]));
  const people = new Map((plan.people || []).map((p) => [p.id, p]));
  const title = say(plan.title, 'title');
  const subtitle = plan.subtitle ? say(plan.subtitle, 'subtitle') : '';

  const chapters = [];
  const parts = (plan.parts || []).map((p, i) => {
    const part = { n: i + 1, title: say(p.title, `parts[${i}].title`), chapters: [] };
    (p.chapters || []).forEach((c, j) => {
      const where = `parts[${i}].chapters[${j}]`;
      if (!/^[a-z0-9][a-z0-9-]*$/.test(c.id || '')) fail(`data/book.json ${where}.id must be kebab-case`);
      if (chapters.some((x) => x.id === c.id)) fail(`data/book.json: chapter id "${c.id}" is used twice`);
      if (!['written', 'planned'].includes(c.status)) fail(`data/book.json ${where}.status must be "written" or "planned"`);
      const ch = {
        id: c.id, n: chapters.length + 1, part, events: c.events || [], title: say(c.title, `${where}.title`),
        summary: c.summary ? say(c.summary, `${where}.summary`) : '', written: c.status === 'written',
        notes: [], cited: new Map(), told: new Set(),
      };
      chapters.push(ch); part.chapters.push(ch);
    });
    return part;
  });
  if (chapters.length === 0) fail('data/book.json has no chapters');
  if (!draft) for (const c of chapters) if (!c.written) fail(`chapter "${c.id}" is not written: finish it, or build with --draft`);

  const place = new Map(); // event id -> chapter, or null when left out
  const put = (id, at, where) => {
    if (!events.has(id)) fail(`${where}: no event has the id "${id}"`);
    else if (place.has(id)) fail(`${where}: event "${id}" is already placed or left out`);
    else place.set(id, at);
  };
  for (const c of chapters) c.events.forEach((id) => put(id, c, `chapter "${c.id}"`));
  const omitted = (plan.omitted || []).map((o, i) => {
    put(o.event, null, `omitted[${i}]`);
    if (!o.reason) fail(`event "${o.event}" is left out without a reason`);
    return { ev: events.get(o.event), reason: o.reason ? say(o.reason, `omitted[${i}].reason`) : '' };
  }).filter((o) => o.ev);
  for (const id of events.keys()) if (!place.has(id)) fail(`event "${id}" is in no chapter and is not left out with a reason`);

  /** An address without its scheme, which may break after any separator. */
  const bareUrl = (url) => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
    .split(/(?<=[/?&=.-])/).map(esc).join('<wbr>');

  // ---- figures ------------------------------------------------------------
  const cited = new Set(); // every reference the book uses
  // Figures cite the numbered list of sources, whose order is known only at the
  // end: a placeholder stands in for each number.
  const figRefs = { has: (id) => refs.has(id), get: (id) => { cited.add(id); return `⟦${id}⟧`; } };
  const planned = new Map((plan.figures || []).map((f, i) => [f.id, { ...f, where: `figures[${i}]` }]));
  const shown = [];
  const drawFigure = (id, ch) => {
    const f = planned.get(id);
    if (!f) { fail(`chapter "${ch.id}": no figure has the id "${id}"`); return ''; }
    if (!Object.prototype.hasOwnProperty.call(FIGURES, f.key)) {
      fail(`figure "${id}": unknown key "${f.key}" (known: ${Object.keys(FIGURES).join(', ')})`); return '';
    }
    if (shown.includes(id)) { fail(`figure "${id}" is shown twice`); return ''; }
    const scope = f.events === 'chapter' ? d.events.filter((e) => ch.events.includes(e.id)) : d.events;
    let html = '';
    try { html = FIGURES[f.key](d, scope, figRefs, t); } catch (e) { fail(`figure "${id}": ${e.message}`); return ''; }
    if (!html) { fail(`figure "${id}": the dataset has nothing to draw for "${f.key}"`); return ''; }
    shown.push(id);
    // A figure may cite a bare address, printed on the web as a link called
    // "[web]". Paper has no links, so the address itself is printed.
    const urls = [];
    html = html.replace(/<a href="(https?:[^"]*)"[^>]*>\[web\]<\/a>/g, (m, url) => `[⟪url:${urls.push(url.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')) - 1}⟫]`);
    // The section wrapper and its heading belong to the web page, and so do links.
    html = html.replace(/<\/?section\b[^>]*>/g, '').replace(/<h2\b[^>]*>[\s\S]*?<\/h2>/, '')
      .replace(/<span class="screen-only">[\s\S]*?<\/span>/g, '')
      .replace(/(<a\b[^>]*?)\s(?:href|title)="[^"]*"/g, '$1').replace(/(<a\b[^>]*?)\shref="[^"]*"/g, '$1')
      .replace(/<[^>]*>|[^<]+/g, (x) => (x[0] === '<' ? x : quotes(x.replace(/&quot;/g, '"').replace(/&#39;/g, "'"), lang)))
      .replace(/⟪url:(\d+)⟫/g, (m, i) => bareUrl(urls[i]));
    return `<div class="bk-fig" id="fig-${id}"><p class="bk-fig-title"><b>${u.figure(shown.length)}</b> ${q(say(f.title, `${f.where}.title`))}</p>
${html}${html.includes('⟦') ? `<p class="bk-fig-note">${u.figCites}</p>` : ''}</div>`;
  };

  // ---- references ---------------------------------------------------------
  /** Author, title, publisher, date. The bibliography itself is never translated. */
  const biblio = (r) => {
    const issued = r.issued && !`${r.title} ${r.publisher}`.includes(B.formatDate(r.issued, B.UI.en)) ? B.formatDate(r.issued, t) : '';
    const tail = [r.publisher, issued].filter(Boolean).map(q).join(', ');
    const end = /[.!?]$/.test(r.title) ? '' : '.';
    return `${r.author ? `${q(r.author)}. ` : ''}<cite lang="${esc(r.lang || 'en')}">${q(r.title)}</cite>${end} ${tail}.`;
  };
  const cutTitle = (r) => r.title.split(/ [—–] /)[0];
  const cuts = (d.references || []).map(cutTitle);
  /** The title up to its first dash, unless that is too short or names two sources. */
  const shortTitle = (r) => { const cut = cutTitle(r); return cut.length >= 12 && cuts.filter((c) => c === cut).length === 1 ? cut : r.title; };
  /** One note for one mark in the text; a source already cited in the chapter
   *  is named briefly and points back to its first note. */
  const addNote = (body, ch) => {
    const n = ch.notes.length + 1;
    // The text is escaped by now: the ";" that ends "&amp;" separates nothing.
    const text = body.split(/(?<!&(?:amp|lt|gt|quot|#\d+));/).map((one) => {
      const m = /^@([a-z0-9][a-z0-9-]*)(?:,\s*(.+))?$/.exec(one.trim());
      if (!m) { fail(`chapter "${ch.id}": cannot read the citation [${body}]`); return ''; }
      const r = refs.get(m[1]);
      if (!r) { fail(`chapter "${ch.id}": citation does not resolve: no reference has the id "${m[1]}"`); return ''; }
      cited.add(r.id);
      const at = m[2] ? `, ${m[2]}` : '';
      if (ch.cited.has(r.id)) return `<cite lang="${esc(r.lang || 'en')}">${q(shortTitle(r))}</cite> (${u.noteAbove(ch.cited.get(r.id))})${at}.`;
      ch.cited.set(r.id, n);
      return `${biblio(r).replace(/\.$/, '')}${at}.`;
    }).join(' ');
    ch.notes.push(text);
    return `<sup class="bk-n" id="r-${ch.id}-${n}"><a href="#n-${ch.id}-${n}">${n}</a></sup>`;
  };

  // ---- prose --------------------------------------------------------------
  const mentions = new Map(); // person id -> anchors
  const mention = (id, ch) => {
    if (!people.has(id)) { fail(`chapter "${ch.id}": no entry for "${id}" in data/book.json people`); return ''; }
    if (!mentions.has(id)) mentions.set(id, []);
    const a = `pp-${id}-${mentions.get(id).length + 1}`;
    mentions.get(id).push(a);
    return a;
  };
  /** Words carrying anchors, one per id (see .bk-at). */
  const anchored = (ids, words) => `<span class="bk-has">${ids.map((a) => `<i class="bk-at" id="${a}"></i>`).join('')}${words}</span>`;
  /** Names are never hyphenated: the book's language would break foreign ones wrongly. */
  const keepNames = (html) => html.replace(/<[^>]*>|⟪[^⟫]*⟫|\p{Lu}[\p{L}’]{3,}/gu, (m) => (/^[<⟪]/.test(m) ? m : `<span class="bk-name">${m}</span>`));
  const inline = (raw, ch) => keepNames(q(raw)
    .replace(/\s*\[(@[^\]]*)\]/g, (m, body) => addNote(body, ch))
    .replace(/\{\{event:([^}]*)\}\}\s*([^\s<[{*]*)/g, (m, id, word) => {
      if (!ch.events.includes(id)) { fail(`chapter "${ch.id}" tells event "${id}", which the plan does not place there`); return ''; }
      if (ch.told.has(id)) { fail(`chapter "${ch.id}" marks event "${id}" twice`); return ''; }
      ch.told.add(id);
      const who = ((events.get(id) || {}).figures || []).map((p) => mention(p, ch)).filter(Boolean);
      return anchored([`ev-${id}`, ...who], word);
    })
    .replace(/\{\{see:([^}]*)\}\}/g, (m, id) => {
      if (!events.has(id)) { fail(`chapter "${ch.id}": {{see:${id}}}: no event has that id`); return ''; }
      const at = place.get(id);
      if (!at) { fail(`chapter "${ch.id}": {{see:${id}}}: that event is not in this book`); return ''; }
      return at.written ? `<a href="#ev-${id}">⟪see:${id}⟫</a>` : `<a href="#ch-${at.id}">${u.seeChapter(at.n)}</a>`;
    })
    .replace(/\[([^\]]+)\]\(person:([^)]*)\)/g, (m, words, id) => anchored([mention(id, ch)], words))
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*]+)\*/g, '<em>$1</em>'));

  const block = (raw, ch) => {
    const s = raw.trim().replace(/\n/g, ' ');
    const fig = /^\{\{figure:([^}]*)\}\}$/.exec(s);
    if (fig) return drawFigure(fig[1], ch);
    if (/^-{3,}$/.test(s)) return '<p class="bk-break">* * *</p>';
    const h = /^(#{2,3}) (.*)$/.exec(s);
    if (h) return `<h${h[1].length}>${inline(h[2], ch)}</h${h[1].length}>`;
    const bq = raw.trim().startsWith('> ');
    const text = bq ? raw.trim().replace(/^>[ ]?/gm, '').replace(/\n/g, ' ') : s;
    if (!/\[@/.test(text)) warnings.push(`chapter "${ch.id}": no citation in the paragraph "${text.replace(/\{\{[^}]*\}\}/g, '').slice(0, 60)}…"`);
    return bq ? `<blockquote><p>${inline(text, ch)}</p></blockquote>` : `<p>${inline(text, ch)}</p>`;
  };
  for (const ch of chapters) {
    if (!ch.written) continue;
    const file = `book/${lang}/${ch.id}.md`;
    const text = prose(`${ch.id}.md`);
    if (typeof text !== 'string' || !text.trim()) { fail(`missing translation (${lang}): ${file} — chapter "${ch.id}" is marked as written`); ch.html = ''; continue; }
    ch.html = text.replace(/\r/g, '').trim().split(/\n\s*\n/).map((b) => block(b, ch)).join('\n');
    for (const id of ch.events) if (events.has(id) && !ch.told.has(id)) fail(`chapter "${ch.id}" is written but never tells event "${id}": mark the place with {{event:${id}}}`);
  }
  for (const id of planned.keys()) if (!shown.includes(id) && !draft) fail(`figure "${id}" is in the plan and in no chapter`);

  // ---- back matter --------------------------------------------------------
  const collate = new Intl.Collator(lang, { sensitivity: 'base', ignorePunctuation: true });
  const sources = [...cited].map((id) => refs.get(id)).sort((a, b) => collate.compare(a.author || a.title, b.author || b.title));
  const refNum = new Map(sources.map((r, i) => [r.id, i + 1]));
  const sourceItem = (r) => {
    if (/github(?:usercontent)?\.com\/cronologia\/archive\b/.test(r.url)) fail(`reference "${r.id}" points into the private archive; cite the original address`);
    if (!r.author) warnings.push(`reference "${r.id}" has no author`);
    const snap = archives[r.url];
    const kept = snap && snap.timestamp ? ` · <a href="${esc(snap.archiveUrl || '')}">${u.archived(B.formatDate(B.formatArchiveTs(snap.timestamp), t))}</a>${B.copyNote(r, snap, t)}` : '';
    return `<li id="ref-${refNum.get(r.id)}">${biblio(r)}${r.publisherNote ? ` <span class="bk-note">${plain(r.publisherNote)}</span>` : ''}
<span class="bk-url"><a href="${esc(r.url)}">${bareUrl(r.url)}</a>${kept}</span></li>`;
  };
  const eventDate = (e) => esc(e.date ? B.formatDate(e.date, t) : B.yearLabel(e.year, t)) + (e.dateVerified === false ? '&nbsp;<span class="bk-q">?</span>' : '');
  const byDate = (a, b) => a.year - b.year || String(a.date || '').localeCompare(String(b.date || ''));
  for (const s of B.staleStatements(data)) warnings.push(`${s.at}: "as of ${s.asOf}" is more than six months old`);

  // ---- the document -------------------------------------------------------
  // recto: starts on a right-hand page.
  const sections = [];
  const add = (id, cls, html, { recto = false, head = '' } = {}) => sections.push({ id, cls, html, recto, head });
  const pg = (a) => `⟪pg:${a}⟫`;
  const sourcesHtml = sources.map(sourceItem).join('\n');
  const nWritten = chapters.filter((c) => c.written).length;

  add('title', 'bare', `<div class="bk-title"><h1>${q(title)}</h1>${subtitle ? `<p class="bk-sub">${q(subtitle)}</p>` : ''}${draft ? `<p class="bk-draft">${u.draft}</p>` : ''}<p class="bk-series">${q(plan.series ? say(plan.series, 'series') : 'Cronologia')}</p></div>`);
  add('colophon', 'bare', `<div class="bk-colophon">${draft ? `<p>${u.draftNote(nWritten, chapters.length)}</p>` : ''}<p>${q(u.data(String(d.meta.siteUrl || '').replace(/^https?:\/\//, ''), B.formatDate(d.meta.lastUpdated, t)))}</p>${plan.note ? `<p>${q(say(plan.note, 'note'))}</p>` : ''}</div>`);
  const row = (a, label, cls = '') => `<li class="${cls}"><a href="#${a}"><span>${label}</span><span class="bk-pg">${pg(a)}</span></a></li>`;
  add('contents', 'toc', `<h1>${u.contents}</h1><ol class="bk-toc">
${parts.map((p) => `<li class="bk-part">${u.part(roman(p.n))} · ${q(p.title)}</li>${p.chapters.map((c) => row(`ch-${c.id}`, `${c.n}. ${q(c.title)}${c.written ? '' : ` <i>(${u.unwritten})</i>`}`)).join('')}`).join('\n')}
${omitted.length ? row('omitted', u.omitted, 'bk-back') : ''}${sources.length ? row('sources', u.sources, omitted.length ? '' : 'bk-back') : ''}${mentions.size ? row('people', u.index) : ''}</ol>`, { recto: true, head: u.contents });
  for (const c of chapters) {
    const evs = c.events.map((id) => events.get(id)).filter(Boolean).sort(byDate);
    add(`ch-${c.id}`, 'bare', `<div class="bk-open"><p class="bk-kicker">${u.part(roman(c.part.n))} · ${q(c.part.title)}</p><p class="bk-num">${u.chapter(c.n)}</p><h1>${q(c.title)}</h1>${c.summary ? `<p class="bk-sum">${q(c.summary)}</p>` : ''}${c.written ? '' : `<p class="bk-unwritten">${u.unwrittenNote}</p>`}
${evs.length ? `<h2 class="bk-in">${u.inChapter}${evs.some((e) => e.dateVerified === false) ? `<span class="bk-key"><b class="bk-q">?</b> ${q(t.flagTitle)}</span>` : ''}</h2><table class="bk-evs">${evs.map((e) => `<tr><th>${eventDate(e)}</th><td>${plain(e.title)}</td>${c.written ? `<td class="bk-pg"><a href="#ev-${e.id}">${pg(`ev-${e.id}`)}</a></td>` : ''}</tr>`).join('')}</table>` : ''}</div>`, { recto: true });
    if (c.written) {
      add(`tx-${c.id}`, 'text', `${c.html}${c.notes.length ? `
<h2 class="bk-notes">${u.notes}</h2><ol class="bk-notes">${c.notes.map((n, i) => `<li id="n-${c.id}-${i + 1}">${n}</li>`).join('\n')}</ol>` : ''}`, { head: c.title });
    }
  }
  if (omitted.length) {
    add('omitted', 'back', `<h1>${u.omitted}</h1><p>${u.omittedIntro}</p><dl class="bk-out">${omitted.sort((a, b) => byDate(a.ev, b.ev)).map((o) => `<div><dt>${plain(o.ev.title)} <span>(${eventDate(o.ev)})</span></dt><dd>${q(o.reason)}</dd></div>`).join('')}</dl>`, { recto: true, head: u.omitted });
  }
  if (sources.length) add('sources', 'back', `<h1>${u.sources}</h1><p>${u.sourcesIntro}</p><ol class="bk-sources">${sourcesHtml}</ol>`, { recto: true, head: u.sources });
  if (mentions.size) {
    const list = [...mentions].sort((a, b) => collate.compare(people.get(a[0]).index, people.get(b[0]).index));
    add('people', 'back', `<h1>${u.index}</h1><ul class="bk-index">${list.map(([id, as]) => `<li>${q(people.get(id).index)}, ⟪pgs:${as.join(' ')}⟫</li>`).join('\n')}</ul>`, { recto: true, head: u.index });
  }

  const cssStr = (s) => `"${quotes(s, lang).replace(/["\\]/g, '\\$&').replace(/\s+/g, ' ')}"`;
  const heads = sections.map((s, i) => (s.head ? `
@page s${i}:left { @top-left { content: counter(page); } @top-center { content: ${cssStr(title)}; } }
@page s${i}:right { @top-right { content: counter(page); } @top-center { content: ${cssStr(s.head)}; } }` : '')).join('');
  const markup = sections.map((s, i) => ({ ...s, open: `<section class="bk-${s.cls}" id="${s.id}"${s.head ? ` style="page:s${i}"` : ''}>`, html: s.html.replace(/⟦([^⟧]+)⟧/g, (m, id) => refNum.get(id)) }));
  // Chromium records the page of an anchor only when something links to it.
  const anchors = [...new Set([...sections.map((s) => s.id), ...chapters.flatMap((c) => [...c.told].map((id) => `ev-${id}`)), ...[...mentions.values()].flat()])];
  const all = markup.map((s) => s.html).join('\n');
  const left = [...all.replace(/<[^>]+>/g, ' ').matchAll(/\[\[[^\]\n]{0,40}(?:\]\])?|\{\{[^}\n]{0,40}(?:\}\})?|\[@[^\]\n]{0,40}\]?|\]\(\w+:[^)\n]{0,40}\)?/g)].map((m) => m[0].trim());
  for (const m of new Set(left)) fail(`leftover marker in the text: ${m}`);

  const render = (pages = {}, blanks = new Set()) => {
    const num = (a) => (pages[a] === undefined ? '000' : String(pages[a]));
    const body = markup.map((s) => `${blanks.has(s.id) ? '<section class="bk-bare bk-blank">&nbsp;</section>\n' : ''}${s.open}\n${s.html}\n</section>`).join('\n')
      .replace(/⟪pg:([^⟫]+)⟫/g, (m, a) => num(a))
      .replace(/⟪see:([^⟫]+)⟫/g, (m, id) => u.seePage(num(`ev-${id}`)))
      .replace(/⟪pgs:([^⟫]+)⟫/g, (m, as) => {
        const seen = new Set();
        return as.split(' ').filter((a) => !seen.has(num(a)) && seen.add(num(a))).map((a) => `<a href="#${a}">${num(a)}</a>`).join(', ');
      });
    return `<!DOCTYPE html>
<html lang="${LANG_TAG[lang] || lang}">
<head><meta charset="utf-8"><title>${q(title)}</title>
<style>
@layer site {
${css}
}
${BOOK_CSS}${draft ? `\n@page { @bottom-center { content: ${cssStr(u.draft)}; } }` : ''}${heads}
</style></head>
<body><div hidden>${anchors.map((a) => `<a href="#${a}"></a>`).join('')}</div>
${body}
</body></html>
`;
  };
  return { errors, warnings, render, anchors, rectos: sections.filter((s) => s.recto).map((s) => s.id) };
}

/* 6x9 in, one family throughout. The site's stylesheet sits in a layer, so
 * every rule here wins over it whatever its specificity, and the figures keep
 * the print form the site gives them. */
const BOOK_CSS = `
@page { size: 6in 9in; margin: .85in .65in .8in .85in; font: 8.5pt 'Source Serif 4'; color: #444; }
@page :left { margin-left: .65in; margin-right: .85in; }
html { font-size: 13.5px; }
body { margin: 0; background: #fff; color: #000; font: 10.5pt/1.42 'Source Serif 4'; --font-text: 'Source Serif 4'; --bg: #fff; --surface: #fff; --ink: #000; --muted: #444; }
* { font-family: 'Source Serif 4' !important; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
section { margin: 0; break-before: page; }
section:first-of-type { break-before: auto; }
.bk-bare { page: bare; }
a { color: inherit; text-decoration: none; }
h1, h2, h3 { border: 0; padding: 0; color: #000; font-weight: 600; line-height: 1.2; text-align: left; hyphens: manual; break-after: avoid; }
h1 { font-size: 20pt; margin: .5in 0 .25in; }
h2 { font-size: 12.5pt; margin: 1.5em 0 .5em; }
h3 { font-size: 10.5pt; font-style: italic; font-weight: 400; margin: 1.2em 0 .4em; }
p { margin: 0; orphans: 2; widows: 2; }
.bk-text > p { text-align: justify; hyphens: auto; }
.bk-text > p + p { text-indent: 1.4em; }
blockquote { margin: .8em 1.4em; padding: 0; border: 0; background: none; font-size: 9.7pt; text-align: justify; hyphens: auto; }
blockquote + p { text-indent: 0 !important; }
.bk-text > p.bk-break { text-align: center; text-indent: 0; margin: 1em 0; }
/* Chromium files an anchor under the page where its box begins, and the box of a
   word on a page's first line begins a hair above it, on the page before. So
   the anchor sits inside the line, at the first of its words. */
.bk-has { position: relative; }
.bk-at { position: absolute; left: 0; top: .5em; width: 1px; height: 1px; }
.bk-n { font-size: .66em; line-height: 0; vertical-align: super; font-style: normal; }
.bk-name { hyphens: manual; }
cite { font-style: italic; }
.bk-title { text-align: center; padding-top: 1.7in; }
.bk-title h1 { font-size: 25pt; text-align: center; margin: 0 0 .25in; }
.bk-sub { font-size: 13pt; line-height: 1.35; }
.bk-draft { margin-top: .5in; font-size: 11pt; letter-spacing: .12em; text-transform: uppercase; }
.bk-series { margin-top: 1.5in; font-size: 11pt; }
.bk-colophon { padding-top: 5in; font-size: 8.8pt; line-height: 1.4; }
.bk-colophon p + p { margin-top: .6em; }
.bk-toc, .bk-index, .bk-sources, ol.bk-notes { margin: 0; padding: 0; }
.bk-toc, .bk-index { list-style: none; }
.bk-toc li { margin: 0 0 .35em; break-inside: avoid; }
.bk-toc li a { display: flex; justify-content: space-between; gap: 1.5em; }
.bk-toc .bk-part { font-weight: 600; margin-top: 1.1em; break-after: avoid; }
.bk-toc .bk-back { margin-top: 1.5em; }
.bk-pg { font-variant-numeric: tabular-nums; text-align: right; }
.bk-open { padding-top: .15in; }
.bk-kicker, .bk-num { font-size: 10pt; color: #444; }
.bk-num { margin-top: .25in; }
.bk-open h1 { font-size: 22pt; margin: .05in 0 .2in; }
.bk-sum { font-size: 11pt; font-style: italic; }
h2.bk-in { font-size: 10pt; margin: .3in 0 .5em; }
.bk-evs { width: 100%; border-collapse: collapse; font-size: 9pt; line-height: 1.28; }
.bk-evs th, .bk-evs td { padding: .3em 0; border: 0; border-top: .5pt solid #bbb; background: none; color: inherit; vertical-align: top; text-align: left; font-weight: 400; }
.bk-evs th { width: 1px; white-space: nowrap; padding-right: 1em; }
.bk-evs td.bk-pg { width: .4in; text-align: right; }
.bk-evs tr { break-inside: avoid; }
.bk-key { float: right; font-size: 8.5pt; font-weight: 400; }
.bk-q { font-weight: 600; }
.bk-unwritten { margin: .25in 1pt 0 0; padding: .7em .9em; border: 1pt solid #000; font-weight: 600; }
h2.bk-notes { margin-top: 2em; }
ol.bk-notes, .bk-sources { padding-left: 2.1em; font-size: 8.8pt; line-height: 1.36; }
ol.bk-notes li, .bk-sources li { margin: 0 0 .4em; overflow-wrap: anywhere; orphans: 2; widows: 2; }
.bk-sources { margin-top: 1em; }
.bk-sources li { margin-bottom: .75em; break-inside: avoid; }
.bk-url { display: block; font-size: 8pt; color: #333; }
.bk-out { margin: 1em 0 0; }
.bk-out div { margin: 0 0 .8em; break-inside: avoid; }
.bk-out dt { font-weight: 600; } .bk-out dt span { font-weight: 400; }
.bk-out dd { margin: 0; }
.bk-index li { margin: 0 0 .25em; padding-left: 1.2em; text-indent: -1.2em; }
.bk-fig { margin: 1.3em 0; padding: .6em 0; border: solid #000; border-width: .75pt 0; break-inside: avoid; font-size: 8.8pt; line-height: 1.35; }
.bk-fig p, .bk-fig figcaption { text-indent: 0; font-size: 8.8pt; margin: 0 0 .5em; }
.bk-fig figure { margin: 0; }
.bk-fig svg { max-height: 4.6in; }
.bk-fig-title { font-size: 9.6pt !important; }
.bk-fig figcaption { margin: .5em 0 0; }
.bk-fig .notice { border: 0; padding: 0; background: none; }
.bk-fig .viz-scroll { overflow: visible; padding: 0 .1in; }
.bk-fig table.sw-grid { width: 100%; font-size: 7.6pt; }
.bk-fig .sw-grid th, .bk-fig .sw-grid td { padding: .25em .15em; font-size: 7.6pt; }
.bk-fig .sw-print table.sw-grid tr > :first-child { width: 1.05in; }
`;

/** The site's stylesheet for the book: fonts embedded, its own @page dropped. */
function siteCss(srcDir) {
  return fs.readFileSync(path.join(srcDir, 'styles.css'), 'utf8')
    .replace(/@page\s*\{[^}]*\}/g, '')
    .replace(/url\('(fonts\/[^']+)'\)/g, (m, f) => `url(data:font/woff2;base64,${fs.readFileSync(path.join(srcDir, f)).toString('base64')})`);
}

// ---- printing ---------------------------------------------------------------

/** The headless shell that Playwright installs beside its full browser. Made for
 *  this work; some full builds (Chrome 153) start and then never print. */
function headlessShell(full) {
  const m = /^(.*)([\\/])chromium-(\d+)\2/.exec(full);
  if (!m) return null;
  const root = path.join(m[1], `chromium_headless_shell-${m[3]}`);
  if (!fs.existsSync(root)) return null;
  for (const dir of fs.readdirSync(root)) {
    for (const name of ['chrome-headless-shell', 'chrome-headless-shell.exe', 'headless_shell', 'headless_shell.exe']) {
      const p = path.join(root, dir, name);
      if (fs.existsSync(p)) return p;
    }
  }
  return null;
}

function findChromium(env = process.env) {
  if (env.CHROMIUM_PATH) return env.CHROMIUM_PATH;
  try {
    const p = require('playwright').chromium.executablePath();
    const shell = headlessShell(p);
    if (shell) return shell;
    if (fs.existsSync(p)) return p;
  } catch { /* not installed here */ }
  for (const dir of (env.PATH || '').split(path.delimiter).filter(Boolean)) {
    for (const name of ['chrome-headless-shell', 'chromium', 'chromium-browser', 'google-chrome', 'chrome']) {
      const p = path.join(dir, name);
      if (fs.existsSync(p)) return p;
    }
  }
  return null;
}

/** What the PDF says about itself: anchor -> page, page count, fonts, and the
 *  scale the text is drawn at (1, unless Chromium shrank it). */
function readPdf(buf) {
  const s = buf.toString('latin1');
  const obj = new Map([...s.matchAll(/(?:^|\n)(\d+) 0 obj\s([\s\S]*?)\sendobj/g)].map((m) => [m[1], m[2]]));
  const root = obj.get((/\/Root (\d+) 0 R/.exec(s) || [])[1]) || '';
  const page = new Map();
  const walk = (id) => {
    const o = obj.get(id) || '';
    const kids = /\/Kids\s*\[([^\]]*)\]/.exec(o);
    if (kids) [...kids[1].matchAll(/(\d+) 0 R/g)].forEach((k) => walk(k[1])); else page.set(id, page.size + 1);
  };
  walk((/\/Pages (\d+) 0 R/.exec(root) || [])[1]);
  const dests = obj.get((/\/Dests (\d+) 0 R/.exec(root) || [])[1]) || '';
  const at = {};
  for (const m of dests.matchAll(/\/([^\s/[\]]+)\s*\[(\d+) 0 R \/XYZ/g)) at[m[1]] = page.get(m[2]);
  let scale = null;
  for (const m of s.matchAll(/stream\r?\n([\s\S]*?)\nendstream/g)) {
    let text = '';
    try { text = zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1'); } catch { continue; }
    const cm = /^([\d.]+) 0 0 -\1 0 [\d.]+ cm\s+q\s+([\d.]+) 0 0 \2 /.exec(text);
    if (cm) { scale = (cm[1] * cm[2]) / 0.75; break; } // 0.75pt to a CSS pixel
  }
  return { at, scale, count: page.size, fonts: [...new Set([...s.matchAll(/\/BaseFont\s*\/(?:[A-Z]{6}\+)?([^\s/<>[\]]+)/g)].map((m) => m[1]))] };
}

/**
 * Print, read where every anchor fell, print again with those numbers, until
 * they stop changing. Chromium cannot number a cross-reference itself, and it
 * ignores `break-before: right`, so blank pages are put in here too.
 */
function print(book, htmlFile, pdfFile, chromium) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'book-'));
  let pages = {}; let blanks = new Set(); let unsandboxed = [];
  try {
    for (let pass = 1; pass <= MAX_PASSES; pass += 1) {
      fs.writeFileSync(htmlFile, book.render(pages, blanks));
      fs.rmSync(pdfFile, { force: true });
      const run = () => spawnSync(chromium, ['--headless', '--disable-gpu', ...unsandboxed,
        `--user-data-dir=${path.join(tmp, `profile${unsandboxed.length}`)}`, '--no-pdf-header-footer', '--generate-pdf-document-outline', `--print-to-pdf=${pdfFile}`, pathToFileURL(htmlFile).href], { encoding: 'utf8', timeout: 60000 });
      let r = run();
      // Root, and Ubuntu's CI runners, cannot have Chromium's sandbox. The page is
      // our own text and runs no script, so it prints without one there. The failed
      // start leaves its profile locked: the second one gets its own.
      if (!fs.existsSync(pdfFile) && !unsandboxed.length && /no usable sandbox|without --no-sandbox/i.test(r.stderr || '')) {
        unsandboxed = ['--no-sandbox'];
        r = run();
      }
      if (!fs.existsSync(pdfFile)) throw new Error(`Chromium wrote no PDF (${chromium}): ${[r.error && (r.error.code === 'ETIMEDOUT' ? 'it hung for a minute; set CHROMIUM_PATH to a chrome-headless-shell' : r.error.message), (r.stderr || '').trim().slice(0, 500)].filter(Boolean).join('\n')}`);
      const pdf = readPdf(fs.readFileSync(pdfFile));
      const lost = book.anchors.filter((a) => !pdf.at[a]);
      if (lost.length) throw new Error(`the PDF does not say where these are: ${lost.slice(0, 5).join(', ')}`);
      const next = Object.fromEntries(book.anchors.map((a) => [a, pdf.at[a]]));
      // Where each right-hand section would fall without the blanks put in so far.
      const wanted = new Set(); let had = 0; let put = 0;
      for (const id of book.rectos) {
        if (blanks.has(id)) had += 1;
        if ((next[id] - had + put) % 2 === 0) { wanted.add(id); put += 1; }
      }
      const same = book.anchors.every((a) => pages[a] === next[a]) && [...wanted].join() === [...blanks].join();
      pages = next; blanks = wanted;
      if (same) return { pages, passes: pass, ...pdf };
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
  throw new Error(`page numbers did not settle in ${MAX_PASSES} passes`);
}

/** Characters of the page that no embedded font declares in its unicode-range. */
function uncovered(html) {
  const ranges = [...html.matchAll(/unicode-range:([^;}]+)/g)].flatMap((m) => m[1].split(',')).map((x) => x.trim().replace(/^U\+/i, '').split('-').map((h) => parseInt(h, 16)));
  const text = html.slice(html.indexOf('<body>')).replace(/<[^>]+>/g, '');
  return [...new Set(text)].filter((c) => /\S/.test(c) && !ranges.some(([a, b = a]) => c.codePointAt(0) >= a && c.codePointAt(0) <= b));
}

/** Faults that only the printed page shows. */
function printFaults(pdf, suspects = []) {
  const out = [];
  // One thing wider than the text block, and Chromium shrinks the whole book.
  if (pdf.scale === null) out.push('cannot read the scale of the PDF, so a page wider than the paper would go unseen');
  else if (pdf.scale < 0.99) out.push(`something is wider than the page: Chromium shrank the whole book to ${Math.round(pdf.scale * 100)}%`);
  const alien = pdf.fonts.filter((f) => !/^SourceSerif/i.test(f));
  if (alien.length) out.push(`characters missing from the book's typeface were printed in ${alien.join(', ')}${suspects.length ? `; look at ${suspects.join(' ')}` : ''}`);
  return out;
}

function main(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith('--') && a !== '--out'));
  const outAt = argv.indexOf('--out');
  const lang = argv.find((a, i) => !a.startsWith('--') && (outAt < 0 || i !== outAt + 1)) || 'pt';
  const unknown = [...flags].filter((f) => !['--draft', '--check', '--html'].includes(f));
  if (unknown.length || (outAt >= 0 && !argv[outAt + 1])) { console.error(`book: cannot read ${unknown.join(' ') || '--out without a directory'}`); return 2; }
  const planFile = path.join(ROOT, 'data', 'book.json');
  if (!fs.existsSync(planFile)) { console.log('book: this site has no data/book.json, so there is no book to compile.'); return 0; }
  const draft = flags.has('--draft');
  const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'data', f), 'utf8'));
  const data = read('chronology.json');
  const snapshots = fs.existsSync(path.join(ROOT, 'data', 'archives.json')) ? read('archives.json').snapshots || {} : {};
  const book = compile({
    data, dict: B.loadDict(lang), archives: snapshots, plan: read('book.json'), lang, draft, css: siteCss(path.join(ROOT, 'src')),
    prose: (f) => { try { return fs.readFileSync(path.join(ROOT, 'book', lang, f), 'utf8'); } catch { return null; } },
  });
  for (const w of book.warnings) console.warn(`  warning: ${w}`);
  if (book.errors.length) {
    for (const e of book.errors) console.error(`  ✗ ${e}`);
    console.error(`book: ${book.errors.length} fault(s); nothing written.`);
    return 1;
  }
  if (flags.has('--check')) { console.log('book: plan and prose are sound.'); return 0; }

  const out = path.resolve(outAt >= 0 ? argv[outAt + 1] : path.join(ROOT, 'book', 'out'));
  fs.mkdirSync(out, { recursive: true });
  // Compiled books are not committed (ADR-0011); the default folder says so itself.
  if (outAt < 0) fs.writeFileSync(path.join(out, '.gitignore'), '*\n');
  const base = path.join(out, `book-${lang}${draft ? '-draft' : ''}`);
  if (flags.has('--html')) { fs.writeFileSync(`${base}.html`, book.render()); console.log(`book: ${base}.html (page numbers need the PDF step)`); return 0; }
  const chromium = findChromium();
  if (!chromium) { console.error('book: no Chromium found. Set CHROMIUM_PATH, or use --html.'); return 1; }
  let pdf;
  try { pdf = print(book, `${base}.html`, `${base}.pdf`, chromium); } catch (e) { console.error(`  ✗ ${e.message}`); return 1; }
  const faults = printFaults(pdf, uncovered(fs.readFileSync(`${base}.html`, 'utf8')));
  for (const f of faults) console.error(`  ✗ ${f}`);
  console.log(`book: ${base}.pdf, ${pdf.count} pages, settled in ${pdf.passes} passes.`);
  return faults.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { compile, readPdf, print, printFaults, findChromium, siteCss, quotes, FIGURES, UI };
