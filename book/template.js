#!/usr/bin/env node
'use strict';
/*
 * The visual template of the book series: every page type, every standard
 * figure and the cover, in one PDF, drawn from the sites' own data.
 *
 *   node book/template.js [--root DIR] [--out DIR] [--pages N]
 *
 * DIR holds the sibling checkouts (default: the folder core is in). Needs the
 * `playwright` package. A design tool, not part of any site's build: the book
 * compiler is template/scripts/book.js, and it takes these figures over once
 * the design is approved. Interior pages use black ink only.
 */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const ROOT = path.resolve(arg('--root', path.join(__dirname, '..', '..')));
const OUT = path.resolve(arg('--out', path.join(__dirname, 'out')));
const PAGES = Number(arg('--pages', 320));
const TEMPLATE = path.join(__dirname, '..', 'template');
const B = require(path.join(TEMPLATE, 'build.js'));
const PT = B.UI.pt;
const esc = B.esc;
const json = (...p) => JSON.parse(fs.readFileSync(path.join(ROOT, ...p), 'utf8'));
const site = (id) => B.localizeData(json(id, 'data', 'chronology.json'), json(id, 'data', 'i18n', 'pt.json').strings, 'pt');
/** Words of the dataset, without its glossary markers and with curly quotes. */
const say = (s) => esc(B.stripGlossaryMarkers(String(s || '')).replace(/(^|[\s(])["']/g, '$1“').replace(/["']/g, '”').replace(/[«]/g, '“').replace(/[»]/g, '”'));

const W = 324; // the text width, 4.5 in, in points: an SVG unit is a point, so a type size is what it says
const r1 = (n) => Math.round(n * 10) / 10;
const svg = (h, body, label) => `<svg viewBox="0 0 ${W} ${r1(h)}" width="${W}pt" height="${r1(h)}pt" role="img" aria-label="${esc(label)}">${body}</svg>`;
const txt = (x, y, s, o = {}) => `<text x="${r1(x)}" y="${r1(y)}" font-size="${o.size || 8}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}${o.bold ? ' font-weight="600"' : ''}${o.italic ? ' font-style="italic"' : ''}${o.fill ? ` fill="${o.fill}"` : ''}>${s}</text>`;
/** Break words into lines of at most `max` characters. */
const wrap = (s, max) => String(s).split(/\s+/).reduce((l, w) => { const last = l[l.length - 1]; if (last && `${last} ${w}`.length <= max) l[l.length - 1] = `${last} ${w}`; else l.push(w); return l; }, []);
const cut = (s, max) => { const l = wrap(s, max); return l.length > 1 ? `${l[0].replace(/[,;:.–—-]+$/, '')}…` : l[0]; };

/* ---- the marks ----------------------------------------------------------
 * Meaning is carried by shape, never by colour or by a shade alone. */
const MARK = {
  favourable: (x, y) => `<circle cx="${x}" cy="${y}" r="5"/><path d="M${x - 2.4} ${y}l1.8 1.9 3-3.7" fill="none" stroke="#fff" stroke-width="1.2"/>`,
  negative: (x, y) => `<rect x="${x - 4.6}" y="${y - 4.6}" width="9.2" height="9.2"/><path d="M${x - 2} ${y - 2}l4 4m0-4l-4 4" stroke="#fff" stroke-width="1.2"/>`,
  inconclusive: (x, y) => `<circle cx="${x}" cy="${y}" r="4.6" fill="#fff" stroke="#000"/><path d="M${x} ${y - 4.6}a4.6 4.6 0 0 0 0 9.2z"/>`,
  'outcome-unknown': (x, y) => `<circle cx="${x}" cy="${y}" r="4.6" fill="#fff" stroke="#000"/>${txt(x, y + 2.6, '?', { size: 7.5, anchor: 'middle', bold: true })}`,
  'reported-undocumented': (x, y) => `<rect x="${x - 4.4}" y="${y - 4.4}" width="8.8" height="8.8" fill="#fff" stroke="#000"/>${txt(x, y + 2.6, '?', { size: 7.5, anchor: 'middle', bold: true })}`,
  'not-found': (x, y) => `<circle cx="${x}" cy="${y}" r="4.6" fill="#fff" stroke="#000" stroke-dasharray="1.6 1.5"/>`,
  'not-reached': (x, y) => `<path d="M${x - 4} ${y}h8" stroke="#000" stroke-width="1.2"/>`,
  pending: (x, y) => [-3, 0, 3].map((d) => `<circle cx="${x + d}" cy="${y}" r="1"/>`).join(''),
  adjacent: (x, y) => `<path d="M${x} ${y - 5.2}l5.2 5.2-5.2 5.2-5.2-5.2z" fill="#fff" stroke="#000"/>`,
};
const legend = (keys, y0, cols = 2) => keys.map((k, i) => {
  const x = (i % cols) * (W / cols); const y = y0 + Math.floor(i / cols) * 14;
  return MARK[k](x + 6, y) + txt(x + 15, y + 2.6, esc(PT.ladderStatus[k]), { size: 7.5 });
}).join('');

/* ---- the standard figures ----------------------------------------------- */
const fatima = site('fatima');
const FIG = {};

FIG.linha = () => {
  const plan = json('fatima', 'data', 'book.json');
  const chapters = plan.parts.flatMap((p) => p.chapters);
  const ev = new Map(fatima.events.map((e) => [e.id, e]));
  // Decades hold very different numbers of events: the scale is even within
  // each stretch, and the stretches are named, so nothing looks closer than it is.
  const spans = [[1881, 1912, 36], [1916, 1931, 148], [1935, 1968, 52], [1981, 2018, 55]];
  const left = 18; const gap = 7; let x = left;
  const at = spans.map(([a, b, w]) => { const o = { a, b, x, w: w * 0.97 }; x += o.w + gap; return o; });
  const X = (y) => { const s = at.find((q) => y >= q.a - 1 && y <= q.b + 1); return s ? s.x + ((y - s.a) / (s.b - s.a)) * s.w : null; };
  const missing = [];
  const rows = chapters.map((c, i) => {
    const y = 14 + i * 25;
    const ticks = c.events.map((id) => ev.get(id)).filter(Boolean).map((e) => {
      const m = B.parseDate(e.date); const year = e.year + (m && m[1] ? (m[1] - 0.5) / 12 : 0.5); const px = X(year);
      if (px === null) { missing.push(e.year); return ''; }
      return e.dateVerified === false ? `<rect x="${r1(px - 1.3)}" y="${y - 0.5}" width="2.6" height="10" fill="#fff" stroke="#000" stroke-width=".8"/>` : `<rect x="${r1(px - 1.1)}" y="${y - 1}" width="2.2" height="11"/>`;
    }).join('');
    return `${txt(0, y + 7.5, i + 1, { size: 9, bold: true })}${at.map((s) => `<rect x="${r1(s.x)}" y="${y + 9.6}" width="${r1(s.w)}" height=".5" fill="#888"/>`).join('')}${ticks}${txt(left, y - 3.6, say(c.title.pt), { size: 7.6 })}`;
  }).join('');
  if (missing.length) throw new Error(`the line has no stretch for ${missing}`);
  const y = 14 + chapters.length * 25;
  const axis = at.map((s) => `${txt(s.x, y + 6, s.a)}${s.w > 45 ? txt(s.x + s.w, y + 6, s.b - (s.b === 1931 || s.b === 2018 ? 1 : 0), { anchor: 'end' }) : ''}`).join('');
  return svg(y + 24, `${rows}${axis}<rect x="1" y="${y + 13}" width="2.2" height="9"/>${txt(8, y + 20.5, 'data verificada', { size: 7.5 })}<rect x="82" y="${y + 13.4}" width="2.6" height="8.4" fill="#fff" stroke="#000" stroke-width=".8"/>${txt(89, y + 20.5, 'data ainda não verificada em fonte primária', { size: 7.5 })}`, 'Os acontecimentos de cada capítulo no tempo');
};

FIG.escada = () => {
  let y = 6; const out = [];
  fatima.approvalLadder.stages.forEach((s, i, all) => {
    const lines = wrap(String(s.outcome).split(/(?<=\.)\s+(?=\p{Lu})/u)[0], 66); const h = 36 + lines.length * 10.5;
    out.push(`<g transform="translate(${i * 14} 0)">${MARK[s.status](8, y + 8)}${i < all.length - 1 ? `<path d="M8 ${y + 17}V${y + h + 1}h14v3" fill="none" stroke="#000" stroke-width=".7"/>` : ''}
${txt(20, y + 11, say(s.label), { size: 9.5, bold: true })}${txt(20, y + 22, say(s.when), { size: 7.8, italic: true })}
${lines.map((l, k) => txt(20, y + 33.5 + k * 10.5, say(l), { size: 8.2 })).join('')}</g>`);
    y += h + 6;
  });
  const used = [...new Set(fatima.approvalLadder.stages.map((s) => s.status))];
  return svg(y + 14 * Math.ceil(used.length / 2) + 4, out.join('') + legend(used, y + 8), 'Os passos do juízo, um por autoridade');
};

FIG.numeros = () => {
  const nc = fatima.numbersChart; let y = 4; const out = [];
  const max = 50000; const x0 = 4; const w = W - 8;
  nc.series.forEach((s, i) => {
    out.push(txt(0, y + 7, say(s.label), { size: 9.5, bold: true }), txt(W, y + 7, say(s.sourceLabel), { size: 7.8, italic: true, anchor: 'end' }));
    y += 15;
    for (const p of s.points) {
      // A source that gives a range is drawn as a range, not as its upper end.
      const [, name, lo, hi, who] = /^(\S+): (?:cerca de )?([\d ]+)(?:–([\d ]+))?(?: \((.*)\))?$/.exec(p.display);
      const n = (t) => Number(t.replace(/\s/g, '')); const a = n(lo); const b = hi ? n(hi) : a;
      const X = (v) => r1(x0 + (v / max) * w);
      out.push(`<path d="M${x0} ${y + 13}h${w}" stroke="#aaa" stroke-width=".4"/>`,
        hi ? `<rect x="${X(a)}" y="${y + 10}" width="${r1(X(b) - X(a))}" height="6"${i ? ' fill="url(#hatch)" stroke="#000" stroke-width=".7"' : ''}/>` : `<circle cx="${X(a)}" cy="${y + 13}" r="3"/>`,
        txt(0, y + 6, `<tspan font-weight="600">${name}</tspan> · ${say(p.display.slice(name.length + 2).replace(/ \(.*/, ''))}${who ? `<tspan font-style="italic" fill="#444">  ${say(who)}</tspan>` : ''}`, { size: 8 }));
      y += 23;
    }
    y += 6;
  });
  out.push([0, 10000, 20000, 30000, 40000, 50000].map((v) => txt(x0 + (v / max) * w, y + 2, v ? `${v / 1000} mil` : '0', { size: 7.5, anchor: v === 0 ? 'start' : v === max ? 'end' : 'middle' })).join(''));
  return svg(y + 6, `<defs><pattern id="hatch" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="3" height="3" fill="#fff"/><rect width="1.2" height="3"/></pattern></defs>${out.join('')}`, 'As estimativas da multidão, por quem as escreveu');
};

FIG.divisoes = () => {
  const bt = site('fsspx').branchTimeline; const from = 1970; const to = bt.end;
  const X = (y) => r1(6 + ((y - from) / (to - from)) * (W - 74)); const out = []; const labels = []; const yT = 16;
  out.push(`<path d="M${X(from)} ${yT}H${X(to)}" stroke="#000" stroke-width="3"/>`, txt(X(from), yT - 7, `${say(bt.trunk.label)} · ${from}`, { size: 9.5, bold: true }));
  bt.branches.forEach((b, i) => {
    const y = yT + 30 + i * 28; const x = X(b.year); const end = b.end ? X(b.end) : X(to);
    out.push(`<path d="M${x} ${yT}V${y - 7}q0 7 7 7H${Math.max(end, x + 9)}" fill="none" stroke="#000" stroke-width="1.3"/>`, `<circle cx="${x}" cy="${yT}" r="3" fill="#fff" stroke="#000" stroke-width="1.2"/>`);
    if (b.end) out.push(`<path d="M${end} ${y - 4}v8" stroke="#000" stroke-width="1.6"/>`);
    // A line that begins near the right edge has its name before the fork.
    const label = `${say(b.label)} · ${b.year}${b.end ? `–${b.end}` : ''}`;
    labels.push(`<g stroke="#fff" stroke-width="4" paint-order="stroke" stroke-linejoin="round">${b.year > 2005 ? txt(x - 5, y + 2.5, label, { size: 8.4, anchor: 'end' }) : txt((b.end ? end : X(to)) + 5, y + 2.8, label, { size: 8.4 })}</g>`);
  });
  // Names last, over the lines, each clearing its own ground.
  out.push(...labels);
  const yA = yT + 30 + bt.branches.length * 28;
  for (let y = from; y <= to; y += 10) out.push(`<path d="M${X(y)} ${yA - 8}v4" stroke="#000" stroke-width=".6"/>`, txt(X(y), yA + 4, y, { size: 7.5, anchor: y === from ? 'start' : 'middle' }));
  return svg(yA + 10, out.join(''), 'Quando cada grupo se separou');
};

FIG.linhagem = () => {
  const tree = site('tariqa').lineage.trees[0].root; const out = []; let y = 10; let left = 0;
  const short = (s) => cut(String(s || '').replace(/ — .*/, ''), 46);
  const node = (n, depth, px, py) => {
    const x = 4 + depth * 16; const my = y;
    if (px !== undefined) out.push(`<path d="M${px} ${py + 5}V${my - 2.5}H${x - 4}" fill="none" stroke="#000" stroke-width=".8"${n.edge === 'indirect' ? ' stroke-dasharray="2 2"' : ''}/>`);
    const name = say(n.name); out.push(txt(x, y, `<tspan font-weight="600">${name}</tspan><tspan font-size="7.6" fill="#333">  ${say(short(n.detail))}</tspan>`, { size: 8.8 }));
    y += 15.5;
    if (depth < 2) (n.children || []).forEach((c) => node(c, depth + 1, x + 3, my));
    else left += (n.children || []).length;
  };
  node(tree, 0); y += 4;
  out.push(`<path d="M0 ${y}h20" stroke="#000" stroke-width=".8"/>${txt(25, y + 2.6, 'iniciação direta', { size: 7.5 })}<path d="M110 ${y}h20" stroke="#000" stroke-width=".8" stroke-dasharray="2 2"/>${txt(135, y + 2.6, 'ligação indireta, segundo a fonte citada', { size: 7.5 })}`);
  return { html: svg(y + 6, out.join(''), 'Quem iniciou quem'), left };
};

FIG.mapa = () => {
  const d = json('tariqa', 'data', 'chronology.json'); const gaz = B.loadPlaces();
  const by = new Map(); for (const p of gaz.places) for (const n of [p.name, ...(p.variants || [])]) by.set(n.toLowerCase(), p);
  const count = new Map(); let without = 0;
  for (const e of d.events) {
    const found = String(e.place || '').split(' / ').map((s) => by.get(s.toLowerCase()) || by.get(s.split(',')[0].toLowerCase())).filter((p) => p && p.precision !== 'country' && p.kind !== 'country' && Number.isFinite(p.lat));
    if (!found.length) without += 1;
    found.forEach((p) => count.set(p, (count.get(p) || 0) + 1));
  }
  const world = JSON.parse(fs.readFileSync(path.join(TEMPLATE, 'src', 'world-land.json'), 'utf8'));
  const box = { x: 85, y: 28, w: 132, h: 92 }; const k = W / box.w; const h = box.h * k;
  const pins = [...count].sort((a, b) => b[1] - a[1] || a[0].name.localeCompare(b[0].name));
  const marks = pins.map(([p, n], i) => ({ i: i + 1, n, name: p.name, x: (p.lon + 180 - box.x) * k, y: (90 - p.lat - box.y) * k }));
  // Number tags move aside until none covers another; a thin line leads back.
  const tags = [];
  for (const m of marks) {
    let best;
    for (let ring = 11; !best && ring < 70; ring += 5) for (let a = 0; a < 16 && !best; a += 1) {
      const t = { x: m.x + ring * Math.cos((a * Math.PI) / 8 - 0.6), y: m.y + ring * Math.sin((a * Math.PI) / 8 - 0.6) };
      if (t.x > 7 && t.x < W - 7 && t.y > 7 && t.y < h - 7 && tags.every((o) => Math.hypot(o.x - t.x, o.y - t.y) > 13) && marks.every((o) => Math.hypot(o.x - t.x, o.y - t.y) > 8 + 2 * Math.sqrt(o.n))) best = t;
    }
    if (!best) throw new Error(`no room for the number of ${m.name}`);
    m.tag = best; tags.push(best);
  }
  const body = `<defs><clipPath id="mapbox"><rect width="${W}" height="${r1(h)}"/></clipPath></defs><g clip-path="url(#mapbox)"><g transform="scale(${k}) translate(${-box.x} ${-box.y})"><path d="${world.d}" fill="#dcdcdc" stroke="#999" stroke-width=".12"/></g></g><rect x=".3" y=".3" width="${W - 0.6}" height="${r1(h - 0.6)}" fill="none" stroke="#000" stroke-width=".5"/>
${marks.map((m) => `<path d="M${r1(m.x)} ${r1(m.y)}L${r1(m.tag.x)} ${r1(m.tag.y)}" stroke="#000" stroke-width=".5"/><circle cx="${r1(m.x)}" cy="${r1(m.y)}" r="${r1(1.6 * Math.sqrt(m.n))}"/>`).join('')}${marks.map((m) => `<circle cx="${r1(m.tag.x)}" cy="${r1(m.tag.y)}" r="6" fill="#fff" stroke="#000" stroke-width=".6"/>${txt(m.tag.x, m.tag.y + 2.7, m.i, { size: 7.6, anchor: 'middle', bold: true })}`).join('')}`;
  const names = { Basel: 'Basileia', Lausanne: 'Lausana', Rome: 'Roma', London: 'Londres' }; const city = (n) => names[n.split(',')[0]] || n.split(',')[0];
  return { html: `${svg(h, body, 'Onde aconteceu')}<ol class="cols">${marks.map((m) => `<li>${esc(city(m.name))} <span>(${m.n})</span></li>`).join('')}</ol>`, without };
};

FIG.fontes = () => {
  const d = fatima; const l = B.layoutSourcing(d.sourcing || {}, d.events, d.references); let y = 24;
  const kinds = [['kinds', 'dois tipos ou mais', '#000'], ['several', 'várias, de um só tipo', 'url(#h2)'], ['single', 'uma fonte', '#fff'], ['encyclopedia', 'só enciclopédias', '#bbb']];
  const u = (W - 78) / l.max; const out = [];
  let lx = 0; const legendRow = kinds.map(([, name, fill]) => { const s = `<rect x="${lx}" y="2" width="8" height="8" fill="${fill}" stroke="#000" stroke-width=".6"/>${txt(lx + 11, 9, name, { size: 7.5 })}`; lx += 24 + name.length * 3.6; return s; }).join('');
  for (const r of l.rows) {
    if (r.type === 'break') { out.push(txt(48, y + 7, `${r.count} décadas sem acontecimentos registrados`, { size: 7.5, italic: true, fill: '#444' })); y += 14; continue; }
    let x = 48; out.push(txt(0, y + 7.5, `${r.decade}–${String(r.decade + 9).slice(2)}`, { size: 8.4 }));
    for (const [k, , fill] of kinds) for (let i = 0; i < r.counts[k]; i += 1) { out.push(`<rect x="${r1(x)}" y="${y}" width="${r1(u - 1.2)}" height="9.4" fill="${fill}" stroke="#000" stroke-width=".6"/>`); x += u; }
    out.push(txt(x + 4, y + 7.5, r.counts.total || '', { size: 8.4, bold: true })); y += 14;
  }
  return svg(y + 2, `<defs><pattern id="h2" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="3" height="3" fill="#fff"/><rect width="1.3" height="3"/></pattern></defs>${legendRow}${out.join('')}`, 'Em quantas fontes se apoia cada década');
};

FIG.disputa = () => {
  const ev = site('cristo').events.find((e) => (e.dateClaims || []).length === 3 && e.year === 30);
  const lo = 27; const hi = 35; const X = (y) => r1(10 + ((y - lo) / (hi - lo)) * (W - 20)); const out = []; const yA = 22;
  out.push(`<path d="M${X(lo)} ${yA}H${X(hi)}" stroke="#000" stroke-width=".7"/>`);
  for (let y = lo; y <= hi; y += 1) out.push(`<path d="M${X(y)} ${yA}v3.5" stroke="#000" stroke-width=".6"/>`, txt(X(y), yA + 12, y, { size: 7.6, anchor: 'middle' }));
  let y = yA + 30;
  ev.dateClaims.forEach((c, i) => {
    out.push(`<circle cx="${X(c.year)}" cy="${yA - 9}" r="6.4"/>${txt(X(c.year), yA - 6.2, 'ABC'[i], { size: 8, anchor: 'middle', bold: true, fill: '#fff' })}`);
    const lines = wrap(c.by, 64); out.push(txt(0, y, 'ABC'[i], { size: 9, bold: true }), txt(12, y, `ano ${c.year}`, { size: 8.6, bold: true }), ...lines.map((s, k) => txt(48, y + k * 10.5, say(s), { size: 8.2 }))); y += lines.length * 10.5 + 5;
  });
  return svg(y, out.join(''), 'As datas propostas e quem as propõe');
};

const CASES = [['guadalupe', 'Guadalupe', 1531], ['gracas', 'Rue du Bac', 1830], ['lasalette', 'La Salette', 1846], ['lourdes', 'Lourdes', 1858], ['fatima', 'Fátima', 1917], ['lagrimas', 'Campinas', 1929], ['cimbres', 'Cimbres', 1936], ['medjugorje', 'Medjugorje', 1981]];
FIG.casos = () => {
  const x0 = 104; const used = new Set(); let y = 10;
  const rows = CASES.map(([id, name, year]) => {
    const st = json(id, 'data', 'chronology.json').approvalLadder.stages; const top = y; y += 19;
    return `${txt(0, top + 3, name, { size: 9, bold: true })}${txt(x0 - 12, top + 3, year, { size: 8.2, anchor: 'end' })}<path d="M${x0} ${top}H${x0 + (st.length - 1) * 17}" stroke="#999" stroke-width=".5"/>${st.map((s, i) => { used.add(s.status); return MARK[s.status](x0 + i * 17, top); }).join('')}<path d="M0 ${top + 9.5}H${W}" stroke="#ccc" stroke-width=".4"/>`;
  }).join('');
  const keys = Object.keys(MARK).filter((k) => used.has(k));
  return svg(y + keys.length * 13 + 4, rows + keys.map((k, i) => MARK[k](6, y + 8 + i * 13) + txt(17, y + 10.6 + i * 13, esc(PT.ladderStatus[k]), { size: 7.8 })).join(''), 'Os atos da Igreja em oito casos');
};

FIG.pessoas = () => {
  const people = fatima.figures.filter((f) => f.id && fatima.events.some((e) => (e.figures || []).includes(f.id)));
  const evs = fatima.events.filter((e) => (e.figures || []).length).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const x0 = 138; const step = (W - x0 - 8) / Math.max(1, evs.length - 1); const top = 62; const mon = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const heads = evs.map((e, i) => { const d = B.parseDate(e.date); const x = x0 + i * step; return `<text transform="translate(${r1(x + 2.6)} ${top - 8}) rotate(-90)" font-size="7.8">${d && d[2] ? `${d[2]} ${mon[d[1] - 1]} ` : ''}${e.year}</text>`; }).join('');
  const rows = people.map((p, r) => {
    const y = top + 6 + r * 17; const at = evs.map((e, i) => ((e.figures || []).includes(p.id) ? i : -1)).filter((i) => i >= 0);
    return `<path d="M0 ${y + 8.5}H${W}" stroke="#ccc" stroke-width=".4"/>${txt(0, y + 2.8, say(p.name.replace(/ \(.*/, '')), { size: 8.6 })}${at.length > 1 ? `<path d="M${r1(x0 + at[0] * step)} ${y}H${r1(x0 + at[at.length - 1] * step)}" stroke="#000" stroke-width=".7"/>` : ''}${at.map((i) => `<circle cx="${r1(x0 + i * step)}" cy="${y}" r="3.4"/>`).join('')}`;
  }).join('');
  return svg(top + 6 + people.length * 17, heads + rows, 'Quem aparece em cada acontecimento');
};

/* ---- the pages ---------------------------------------------------------- */
const slot = (id, w, h, ratio, what) => `<div class="slot" style="width:${w}in;height:${h}in"><b>${id}</b><span>${what}</span><i>${ratio} · mínimo ${Math.ceil(w * 300)} × ${Math.ceil(h * 300)} px</i></div>`;
const pages = [];
const add = (html, o = {}) => pages.push({ html, ...o });
let nFig = 0;
const figure = (title, body, note, use, rule) => {
  nFig += 1;
  add(`<div class="tag">Figura-padrão ${nFig}</div><div class="fig"><p class="ft"><b>Figura ${nFig}.</b> ${title}</p>${body}<p class="fn">${note}</p></div><dl class="how"><dt>Usar quando</dt><dd>${use}</dd><dt>Regra</dt><dd>${rule}</dd></dl>`, { head: 'Figuras-padrão' });
};
const prose = fs.readFileSync(path.join(ROOT, 'fatima', 'book', 'pt', 'seis-meses-em-1917.md'), 'utf8');
let note = 0;
const paras = prose.split(/\n\s*\n/).slice(0, 3).map((p) => `<p>${say(p.replace(/\{\{[^}]*\}\}\s*/g, '').replace(/\[([^\]@]+)\]\(person:[^)]*\)/g, '$1').replace(/\s*\[@[^\]]*\]/g, '⟦n⟧')).replace(/⟦n⟧/g, () => `<sup>${(note += 1)}</sup>`)}</p>`).join('');

add(`<div class="title"><h1>Fátima</h1><p class="sub">O que foi relatado, quem o escreveu e o que a Igreja julgou</p>${slot('V1', 1.4, 1.4, '1:1', 'vinheta')}<p class="series">Cronologia · Volume IV</p></div>`, { bare: true });
add(`<div class="colophon"><p>© [ano] [titular dos direitos]. Todos os direitos reservados.</p><p>ISBN [impresso] · ISBN [e-book] · 1ª edição, [mês de ano]</p><p><b>Texto.</b> [Escrito por … / redigido com auxílio de inteligência artificial e revisto por …]. Cada afirmação remete a uma fonte, com página.</p><p><b>Ilustrações.</b> As aberturas de parte e de capítulo são ilustrações criadas com inteligência artificial. Não são documentos: nenhuma mostra pessoas reais nem pretende registrar um acontecimento.</p><p><b>Figuras.</b> Todos os gráficos, mapas e linhas do tempo são desenhados a partir da cronologia aberta do projeto. Mapas: Natural Earth (domínio público).</p><p>Composto em Source Serif 4.</p></div>`, { bare: true });
add(`<h1>Como ler este livro</h1><p>Este livro separa três coisas que costumam vir misturadas: o que foi relatado, quem o pôs por escrito, e quando.</p>
<table class="signs"><tr><td>13 de maio de 1917</td><td>Data confirmada em fonte da época ou em edição crítica.</td></tr><tr><td>27 de maio de 1917&nbsp;<b>?</b></td><td>Data que ainda não conseguimos confirmar em fonte primária.</td></tr><tr><td>texto<sup>12</sup></td><td>Nota no fim do capítulo, com a fonte e a página.</td></tr><tr><td>[7]</td><td>Nas figuras: o número da obra na lista de fontes, no fim do volume.</td></tr><tr><td>ver p. 112</td><td>O assunto é contado noutro lugar deste volume.</td></tr></table>
<h2>Os sinais dos atos da Igreja</h2>${svg(9 * 14 + 2, Object.keys(MARK).map((k, i) => MARK[k](6, 8 + i * 14) + txt(18, 10.8 + i * 14, esc(PT.ladderStatus[k]), { size: 8.2 })).join(''), 'Legenda dos sinais')}<p class="small">Um ato sobre o culto, uma festa ou a santidade de uma pessoa tem o seu próprio sinal, o losango. Não é um juízo sobre a aparição.</p>`, { head: 'Como ler este livro' });
add(`<h1>A coleção</h1><table class="coll"><tr><th>I</th><td><b>Uma geração católica se divide</b><br>Centro Dom Vital, Gustavo Corção, a TFP, a Fraternidade São Pio X</td></tr><tr><th>II</th><td><b>A opção pelos pobres e a esquerda organizada</b><br>Teologia da Libertação, CELAM, Renovação Carismática, Foro de São Paulo, Grupo de Puebla, PT</td></tr><tr><th>III</th><td><b>A tradição perene</b><br>Perenialismo, a tariqa de Schuon, Mário Ferreira dos Santos, Olavo de Carvalho</td></tr><tr><th>IV</th><td><b>O que a Igreja julgou</b><br>Nove histórias, de Guadalupe a Medjugorje, e os santos ligados a elas</td></tr><tr><th>·</th><td><b>Volumes independentes</b><br>Os Cavaleiros de Colombo · As relíquias de Cristo</td></tr></table><p class="small">Os títulos dos volumes são provisórios.</p>`, { head: 'A coleção' });
add(`<p class="num">Parte I</p><h1 class="ch">Antes e durante</h1><div style="height:.12in"></div>${slot('P1', 4.5, 6, '3:4', 'abertura de parte')}`, { bare: true });
nFig += 1;
add(`<div class="tag">Figura-padrão 1</div><div class="fig"><p class="ft"><b>Figura 1.</b> O livro numa página: quando acontece cada capítulo</p>${FIG.linha()}<p class="fn">Cada traço é um acontecimento. A escala muda entre os trechos: os anos de 1916 a 1930 ocupam mais espaço porque concentram a maior parte dos registros.</p></div><dl class="how"><dt>Usar quando</dt><dd>Sempre, no começo de cada livro. É o mapa do volume.</dd><dt>Regra</dt><dd>A mudança de escala é dita na legenda. Data não verificada tem traço vazado, nunca some.</dd></dl>`, { head: 'Figuras-padrão' });
add(`${slot('C2', 4.5, 3, '3:2', 'abertura de capítulo')}<p class="num">Capítulo 2</p><h1 class="ch">Seis meses em 1917</h1><p class="sum">O que três crianças relataram de maio a outubro, e o que se pôs por escrito naquele mesmo ano.</p><table class="evs"><tr><td>13 de maio</td><td>Primeira aparição relatada</td></tr><tr><td>23 de julho</td><td>O Século publica a primeira notícia de imprensa</td></tr><tr><td>19 de agosto</td><td>As crianças detidas; aparição relatada em Valinhos</td></tr><tr><td>13 de outubro</td><td>Sexta aparição relatada</td></tr></table>`, { bare: true });
nFig += 1;
add(`${paras}<div class="card"><p class="ct"><b>Documento.</b> As notas do pároco, por volta de 27 de maio de 1917</p><table><tr><th>O que é</th><td>Anotações do P. Manuel Marques Ferreira, pároco de Fátima, da conversa com Lúcia. É o documento mais antigo da seleção publicada pelo Santuário.</td></tr><tr><th>O que diz</th><td>O título fala das crianças “que dizem ter visto Nossa Senhora”. No relato, a palavra é outra: “todos viam uma mulher”.</td></tr><tr><th>O que não se sabe</th><td>O dia exato da conversa. E o papel escrito pelo próprio padre se perdeu, segundo um artigo publicado pela diocese.</td></tr></table></div>`, { head: 'Seis meses em 1917', tag: 'Figura-padrão 2: a ficha de documento' });
figure('Quem julgou, quando, e com que resultado', FIG.escada(), 'Um degrau por autoridade. “Não há registro” fala das provas, não do caso.', 'Um caso passou, ou não, por autoridades diferentes.', 'O sinal vem sempre com as palavras. Nunca somar os degraus num veredito.');
figure('Quantas pessoas? As mesmas multidões em 1917 e em 1918', FIG.numeros(), 'Ninguém contou as pessoas: todos os números são cálculos a olho. Barra: a fonte dá um mínimo e um máximo. Ponto: a fonte dá um só número.', 'Fontes diferentes dão números diferentes para a mesma coisa.', 'Uma série por fonte, com o nome de quem contou. Nunca a média.');
figure('Quem se separou de quem, e quando', FIG.divisoes(), 'Círculo aberto: a separação. Traço vertical: o fim da linha. Exemplo do volume I (Fraternidade São Pio X).', 'Um grupo se divide ao longo do tempo.', 'Mostra quando, não por quê. As razões de cada lado ficam no texto, atribuídas.');
const lin = FIG.linhagem();
figure('Quem iniciou quem', lin.html, `Os vínculos indiretos seguem a fonte citada no texto.${lin.left ? ` Ficaram fora ${lin.left} ligações do nível seguinte.` : ''} Exemplo do volume III.`, 'Autoridade ou formação passa de uma pessoa a outra.', 'Linha tracejada para tudo o que não é passagem direta e documentada.');
const map = FIG.mapa();
figure('Onde aconteceu', map.html, `Entre parênteses, quantos acontecimentos o lugar tem.${map.without ? ` ${map.without} acontecimentos sem cidade identificada ficaram fora do mapa.` : ''} Exemplo do volume III. Mapa: Natural Earth.`, 'A história muda de lugar.', 'Lugares numerados, nomes embaixo. Dizer sempre quantos ficaram fora.');
figure('Em quantas fontes se apoia cada década', FIG.fontes(), 'Cada quadro é um acontecimento. A figura conta fontes; não diz se são boas.', 'No fim de cada volume, uma vez.', 'Mostrar também as décadas fracas. É a figura que dá confiança às outras.');
figure('Em que ano? As datas propostas para a crucificação', FIG.disputa(), 'Em ordem de data, sem preferência deste livro. Exemplo do volume sobre as relíquias de Cristo.', 'As fontes discordam sobre uma data.', 'Cada data com o nome de quem a defende. Nenhuma é destacada.');
figure('Oito casos, lado a lado', FIG.casos(), 'Cada sinal é um ato, na ordem em que o site de cada caso o registra. O ano é o da aparição relatada. Fileiras mais longas têm mais atos, não mais aprovação. O mesmo sinal pode cobrir decisões diferentes: em Lourdes o bispo julgou a aparição; em Medjugorje, a nota de 2024 autoriza a devoção e não declara origem sobrenatural.', 'Na introdução e na conclusão do volume IV.', 'Só comparar atos do mesmo tipo. O losango não conta como aprovação.');
figure('Quem aparece em cada acontecimento', FIG.pessoas(), 'Só os acontecimentos em que a cronologia já liga pessoas: a lista ainda não está completa.', 'O leitor precisa acompanhar muitos nomes.', 'Até doze pessoas. Acima disso, dividir por capítulo.');

const font = (f, w, s) => `@font-face{font-family:SS;src:url("${pathToFileURL(path.join(TEMPLATE, 'src', 'fonts', f))}");font-weight:${w};font-style:${s}}`;
const FONTS = font('source-serif-4-latin-400-normal.woff2', 400, 'normal') + font('source-serif-4-latin-600-normal.woff2', 600, 'normal') + font('source-serif-4-latin-400-italic.woff2', 400, 'italic');
const CSS = `${FONTS}*{box-sizing:border-box;font-family:SS;print-color-adjust:exact;-webkit-print-color-adjust:exact}
@page{size:6in 9in;margin:0}body{margin:0;color:#000;font-size:10.5pt;line-height:1.42}
.pg{position:relative;width:6in;height:9in;overflow:hidden;break-after:page;padding:.85in .65in .7in .85in}.pg.v{padding-left:.65in;padding-right:.85in}
.hd{position:absolute;top:.45in;left:.85in;right:.65in;font-size:8.5pt;color:#333;display:flex;justify-content:space-between}.v .hd{left:.65in;right:.85in;flex-direction:row-reverse}
h1{font-size:20pt;line-height:1.15;font-weight:600;margin:.1in 0 .2in}h2{font-size:12pt;font-weight:600;margin:1.3em 0 .5em}p{margin:0;text-align:justify;hyphens:auto}p+p{text-indent:1.4em}
.small{font-size:8.6pt;text-align:left;text-indent:0!important;margin-top:.8em;line-height:1.35}svg{display:block}svg text{font-family:SS}
.slot{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.05in;text-align:center;padding:.1in;border:.6pt solid #777;background:repeating-linear-gradient(135deg,#f4f4f4 0 5pt,#e9e9e9 5pt 10pt);font-size:8pt;line-height:1.3}.slot b{font-size:15pt}.slot i{color:#333}
.title{text-align:center;padding-top:1.1in}.title h1{font-size:30pt;margin:0 0 .15in}.title p{text-align:center;text-indent:0}.sub{font-size:13pt;line-height:1.35;font-style:italic}.title .slot{margin:.55in auto .75in}.series{font-size:11pt}
.colophon{position:absolute;bottom:.8in;left:.65in;right:.85in;font-size:8.8pt;line-height:1.38}.colophon p{text-align:left;text-indent:0;margin-top:.65em}
.signs,.coll,.evs{width:100%;border-collapse:collapse;font-size:9.4pt;line-height:1.35;margin-top:.15in}.signs td,.coll td,.coll th,.evs td{border-top:.5pt solid #999;padding:.42em 0;vertical-align:top;text-align:left}.signs td:first-child{width:1.45in;font-weight:400}.coll th{width:.45in;font-size:16pt;line-height:1.1;font-weight:600}.coll td{padding-bottom:.7em}.evs{font-size:9pt;margin-top:.22in}.evs td:first-child{width:1.05in}
.num{margin-top:.28in;font-size:10pt}.ch{font-size:23pt;margin:.02in 0 .1in}.sum{font-style:italic;font-size:11pt;text-align:left;text-indent:0!important}
.tag{position:absolute;top:.44in;left:50%;transform:translateX(-50%);font-size:7.6pt;border:.6pt solid #000;border-radius:9pt;padding:.01in .1in;white-space:nowrap}
.fig{border:solid #000;border-width:.75pt 0;padding:.1in 0 .08in}.fig p{text-align:left;text-indent:0}.ft{font-size:10pt;line-height:1.3;margin-bottom:.12in}.fn{font-size:8.4pt;line-height:1.35;margin-top:.1in}
.how{margin:.18in 0 0;padding:.09in .12in;background:#f0f0f0;font-size:8.6pt;line-height:1.35;display:grid;grid-template-columns:.95in 1fr;gap:.04in 0}.how dt{font-weight:600}.how dd{margin:0}
.cols{columns:3;margin:.08in 0 0;padding-left:1.6em;font-size:8.4pt;line-height:1.4}.cols li::marker{font-weight:600}
.card{border:1pt solid #000;padding:.09in .13in .06in;margin:.2in 0 0;font-size:9pt;line-height:1.35}.card p{text-align:left;font-size:9.6pt;margin-bottom:.04in}.card table{border-collapse:collapse}.card th{width:.95in;text-align:left;vertical-align:top;font-weight:600;padding:.04in .08in .04in 0}.card td{padding:.04in 0;border-top:.5pt solid #aaa}.card th{border-top:.5pt solid #aaa}`;
const interior = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Modelo do livro</title><style>${CSS}</style>${pages.map((p, i) => `<section class="pg ${i % 2 ? 'v' : ''}">${p.tag ? `<div class="tag">${p.tag}</div>` : ''}${p.bare ? '' : `<div class="hd"><span>${p.tag || p.html.includes('class="tag"') ? '' : esc(p.head || '')}</span><span>${i + 1}</span></div>`}${p.html}</section>`).join('')}`;

/* ---- the cover ----------------------------------------------------------
 * KDP: bleed .125 in outside; spine = pages x .0025 in on cream paper; spine
 * text needs 79 pages and .0625 in free on each side. */
const VOL = [['I', 'Uma geração católica se divide', '#6e1f2c', 'K1'], ['II', 'A opção pelos pobres', '#9a4a12', 'K2'], ['III', 'A tradição perene', '#1d5c4d', 'K3'], ['IV', 'O que a Igreja julgou', '#27457f', 'K4'], ['', 'Os Cavaleiros de Colombo', '#7a5b12', 'K5'], ['', 'As relíquias de Cristo', '#4b2e6b', 'K6']];
const spine = Math.max(0, Math.round(PAGES * 0.0025 * 1000) / 1000); // Spine type: as large as the clear width allows, and none when under 7 points.
const spineType = Math.min(15, Math.floor(((spine - 0.125) * 72) / 1.4 * 10) / 10);
const cw = 0.125 * 2 + 12 + spine; const ch = 9.25;
const front = ([n, t, , k]) => `<p class="k">Cronologia${n ? ` · Volume ${n}` : ''}</p><h1>${t}</h1><div class="art"><b>${k}</b><span>arte da capa</span></div>`;
const cover = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Modelo da capa</title><style>${FONTS}*{box-sizing:border-box;font-family:SS;print-color-adjust:exact;-webkit-print-color-adjust:exact}@page{size:${cw}in ${ch}in;margin:0}body{margin:0}
.w{position:relative;width:${cw}in;height:${ch}in;background:#27457f;color:#fff;overflow:hidden}.b,.f,.s{position:absolute;top:.125in;height:9in}.b{left:.125in;width:6in;padding:.75in .7in}.s{left:6.125in;width:${spine}in;display:flex;align-items:center;justify-content:center}.s span{writing-mode:vertical-rl;font-size:${spineType}pt;font-weight:600;white-space:nowrap}.s em{font-style:normal;font-weight:400;font-size:.75em;margin-top:.35in}
.f{left:${6.125 + spine}in;width:6in;padding:.7in .6in}.k{margin:0;font-size:13pt;letter-spacing:.02em}.f h1{font-size:43pt;line-height:1.05;margin:.12in 0 .1in;font-weight:600}.f .st{font-size:15pt;line-height:1.3;margin:0 0 .3in}.art{aspect-ratio:5/4;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#f3ecdc;color:#222;font-size:10pt;text-align:center}.art b{font-size:22pt}
.b p{font-size:12pt;line-height:1.5;margin:0 0 .16in}.b .q{font-size:20pt;line-height:1.25;font-weight:600;margin-bottom:.25in}.bar{position:absolute;right:.25in;bottom:.25in;width:2in;height:1.2in;background:#fff;color:#444;font-size:8pt;display:flex;align-items:center;justify-content:center;text-align:center}
.pg{break-after:page}.all{width:${cw}in;height:${ch}in;background:#e9e5da;display:grid;grid-template-columns:repeat(3,2.55in);gap:.3in .55in;justify-content:center;align-content:center}.mini{width:2.55in;height:3.83in;color:#fff;padding:.27in .24in;box-shadow:0 2pt 7pt #0005}.mini .k{font-size:7pt}.mini h1{font-size:17pt;line-height:1.1;margin:.05in 0 .12in;font-weight:600;height:.78in}</style>
<div class="w pg"><div class="b"><p class="q">Quem contou, quando escreveu e quem julgou.</p><p>[Texto da quarta capa: três frases. Primeira: a pergunta do livro. Segunda: o que ele mostra que outros não mostram. Terceira: o que ele não decide.]</p><p>[Autor em uma frase.]</p><div class="bar">código de barras<br>(o KDP coloca aqui)</div></div>${PAGES >= 80 && spineType >= 7 ? '<div class="s"><span>O que a Igreja julgou<em> &nbsp; Cronologia IV</em></span></div>' : ''}<div class="f"><p class="k">Cronologia · Volume IV</p><h1>O que a Igreja julgou</h1><p class="st">Aparições relatadas, seus documentos e seus juízes</p><div class="art"><b>K4</b><span>arte da capa · 5:4 · mínimo 1440 × 1152 px</span></div><p class="k" style="margin-top:.25in">[Nome do autor]</p></div></div>
<div class="all">${VOL.map((v) => `<div class="mini" style="background:${v[2]}">${front(v)}</div>`).join('')}</div>`;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await require('playwright').chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  try {
    const page = await browser.newPage();
    for (const [name, html] of [['modelo-miolo', interior], ['modelo-capa', cover]]) {
      const file = path.join(OUT, `${name}.html`); fs.writeFileSync(file, html);
      await page.goto(pathToFileURL(file).href); await page.evaluate(() => document.fonts.ready);
      // Nothing may run past its page, and no two labels of a figure may touch.
      const faults = await page.evaluate(() => {
        const bad = [];
        // The cover: every text inside its own panel, clear of the trim and the folds.
        document.querySelectorAll('.w .b, .w .f, .w .s, .mini').forEach((panel) => {
          const b = panel.getBoundingClientRect(); const spine = panel.matches('.s'); const gap = spine ? 6 : 12;
          const t = [...panel.querySelectorAll('h1, p, .art, .bar, .s > span')].filter((e) => !e.closest('.art') || e.matches('.art')).map((e) => { const g = document.createRange(); g.selectNodeContents(e); return [e, e.matches('.art, .bar') ? e.getBoundingClientRect() : g.getBoundingClientRect()]; });
          for (const [e, r] of t) if (r.left < b.left + gap || r.right > b.right - gap || r.top < b.top + 12 || r.bottom > b.bottom - 12) bad.push(`cover: "${e.textContent.slice(0, 40)}" runs out`);
          t.forEach(([a, x], k) => t.slice(k + 1).forEach(([c, y]) => { if (x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 6 && y.top < x.bottom - 6) bad.push(`cover: "${a.textContent.slice(0, 30)}" touches "${c.textContent.slice(0, 30)}"`); }));
        });
        document.querySelectorAll('.pg:not(.w)').forEach((p, i) => {
          const b = p.getBoundingClientRect(); const cs = getComputedStyle(p);
          for (const e of p.querySelectorAll('svg text, p, td, dd, li, .slot, .card')) {
            if (e.closest('.colophon')) continue; const r = e.getBoundingClientRect();
            if (r.left < b.left + parseFloat(cs.paddingLeft) - 2 || r.top < b.top + 24 || r.right > b.right - parseFloat(cs.paddingRight) + 2 || r.bottom > b.bottom - 40) bad.push(`page ${i + 1}: "${e.textContent.slice(0, 40)}" runs out`);
          }
          const t = [...p.querySelectorAll('svg text')].map((e) => [e, e.getBoundingClientRect()]);
          t.forEach(([a, x], k) => t.slice(k + 1).forEach(([c, y]) => { if (x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 3.5 && y.top < x.bottom - 3.5) bad.push(`page ${i + 1}: "${a.textContent.slice(0, 30)}" touches "${c.textContent.slice(0, 30)}"`); }));
        });
        return bad;
      });
      for (const f of faults) console.error(`  ${name}: ${f}`);
      if (faults.length) process.exitCode = 1;
      await page.pdf({ path: path.join(OUT, `${name}.pdf`), preferCSSPageSize: true, printBackground: true });
      console.log(`${path.join(OUT, `${name}.pdf`)}${name === 'modelo-capa' ? `: ${cw} x ${ch} in, spine ${spine} in for ${PAGES} pages` : `: ${pages.length} pages`}`);
    }
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
