#!/usr/bin/env node
'use strict';
/**
 * check-links.js — reference link-health checker for data/chronology.json.
 *
 * Zero dependencies (Node 18+ global fetch). Reads every `references[].url`
 * and, for each, reports:
 *   - the HTTP status (HEAD, falling back to a ranged GET when HEAD is
 *     unsupported or blocked);
 *   - whether it redirected, the final URL, and a soft-404 heuristic: a
 *     redirect (or a 200) whose page <title> no longer matches the reference's
 *     declared title, or reads as a "not found"/error page, is flagged as
 *     SUSPECT (possibly-unrelated content) rather than silently trusted;
 *   - whether an Internet Archive (Wayback) snapshot exists
 *     (https://archive.org/wayback/available);
 *   - for a reference with an `evidence` phrase, whether the page still carries
 *     it, and whether the archived copy does (core#149). A page can answer 200
 *     and no longer say what we cite; that is its own category, not "dead".
 * It also lists the statements whose `asOf` date is over six months old
 * (core#148).
 *
 * A URL that FAILS (dead) or is SUSPECT *and* has no Wayback snapshot is marked
 * `priorityArchive: true` — top of the queue for scripts/archive-refs.js.
 *
 * This is an out-of-band / CI tool. It hits the live network, so it is NEVER
 * run as part of the (network-free) build — see .github/workflows/link-health.yml,
 * which runs it on GitHub-hosted runners and opens/updates a single "link
 * health" issue. It never edits data/chronology.json.
 *
 * Politeness / robustness (see also scripts/archive-refs.js):
 *   - >= 1 request/second (global throttle), identified by a User-Agent that
 *     names the project.
 *   - HTTP 403/429 (and 5xx) are treated as INCONCLUSIVE, never "dead" — many
 *     publishers block bots or HEAD; a bounded network error/timeout is
 *     inconclusive too. Only real 4xx (404/410/451…) count as dead.
 *   - Per-request timeout is bounded (LINK_CHECK_TIMEOUT_MS).
 *
 * Usage:  node scripts/check-links.js [--json report.json] [--md issue.md] [--project "<name>"]
 * Output: a Markdown summary on stdout; the machine-readable JSON report to the
 *         --json path (default: link-health-report.json); an optional Markdown
 *         issue body to the --md path.
 * Env:    LINK_CHECK_DELAY_MS    min ms between requests (default 1100, min 1000)
 *         LINK_CHECK_TIMEOUT_MS  per-request timeout (default 30000, bounded)
 *         LINK_CHECK_MAX_BYTES   bytes read from a GET body for the title (default 65536)
 *         LINK_CHECK_EVIDENCE_BYTES  bytes read when looking for an evidence phrase (default 5000000)
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
// >>> ADOPT: dataset
// A repo points this at its own source of truth (chronology.json, glossary.json).
const DATA_FILE = path.join(ROOT, 'data', 'chronology.json');
// <<< ADOPT
// The snapshots the published page links to (written by archive-refs.js).
const ARCHIVES_FILE = path.join(ROOT, 'data', 'archives.json');

const DELAY_MS = Math.max(1000, clampInt(process.env.LINK_CHECK_DELAY_MS, 1100, 0, 600000));
const TIMEOUT_MS = clampInt(process.env.LINK_CHECK_TIMEOUT_MS, 30000, 1000, 120000);
const EVIDENCE_BYTES = clampInt(process.env.LINK_CHECK_EVIDENCE_BYTES, 5000000, 65536, 50000000);
const MAX_BYTES = clampInt(process.env.LINK_CHECK_MAX_BYTES, 65536, 1024, 5000000);

function clampInt(raw, dflt, min, max) {
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, n));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* -------------------------------------------------------------------------
 * Pure helpers (unit-tested offline in test/link-health.test.js).
 * ---------------------------------------------------------------------- */

/**
 * Make a string safe to place inside an HTTP header value. A project title with
 * an em dash (U+2014) or accented letters (e.g. "São Pio X — Cronologia") is not
 * a valid HTTP header byte sequence, so a verbatim User-Agent makes fetch throw
 * a ByteString error that gets swallowed — silently reporting every reference as
 * inconclusive. Fold diacritics, normalize Unicode dashes, and drop anything left
 * outside printable ASCII. Plain-ASCII names pass through unchanged.
 */
function headerSafe(s) {
  return String(s)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')   // strip combining diacritics (São -> Sao)
    .replace(/[‐-―]/g, '-')  // Unicode hyphens/dashes (em/en) -> '-'
    .replace(/[^\x20-\x7e]/g, '')      // drop anything left outside printable ASCII
    .replace(/\s+/g, ' ')
    .trim();
}

/** A polite User-Agent that names the project (falls back to a generic id). */
// >>> ADOPT: user-agent
// A repo may set its own fallback name and repo URL. It must still route the
// title through headerSafe() - see core#12 and core#21: skipping that made fetch
// throw on an em dash and reported every reference as inconclusive.
function deriveUserAgent(projectName) {
  const raw = (typeof projectName === 'string' && projectName.trim()) ? projectName.trim() : 'Cronologia project';
  const name = headerSafe(raw) || 'Cronologia project';
  return `cronologia-check-links/1.0 (${name}; +https://github.com/cronologia)`;
}
// <<< ADOPT

/** Extract the text of the first <title>…</title> from an HTML string, or ''. */
function extractTitle(html) {
  if (typeof html !== 'string') return '';
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m) return '';
  return decodeEntities(m[1]).replace(/\s+/g, ' ').trim();
}

/** Decode the handful of HTML entities that show up in page titles. */
function decodeEntities(s) {
  return String(s)
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&#0*160;|&nbsp;/gi, ' ')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–');
}

const STOPWORDS = new Set(['the', 'a', 'an', 'of', 'and', 'or', 'to', 'in', 'on', 'for', 'de', 'la', 'el', 'le', 'du', 'des', 'y', 'do', 'da']);

/** Normalize a title into a set of meaningful lowercase tokens. */
function titleTokens(title) {
  const set = new Set();
  if (typeof title !== 'string') return set;
  for (const t of title.toLowerCase().replace(/[^a-z0-9À-ſ]+/gi, ' ').split(' ')) {
    if (t.length >= 3 && !STOPWORDS.has(t)) set.add(t);
  }
  return set;
}

/**
 * Jaccard-style overlap between the declared title and the live page title,
 * measured as the share of the *smaller* token set that is shared (so a long
 * generic page title can't dilute a short, specific reference title). Returns
 * null when either side has no usable tokens (can't judge).
 */
function titleSimilarity(expected, actual) {
  const a = titleTokens(expected);
  const b = titleTokens(actual);
  if (a.size === 0 || b.size === 0) return null;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return shared / Math.min(a.size, b.size);
}

/** True when a page title reads like a generic not-found / error page. */
function looksLikeNotFound(title) {
  if (typeof title !== 'string' || !title) return false;
  return /\b(404|not found|page not found|no longer (?:available|exists)|error|forbidden|access denied|account suspended|domain (?:for sale|is for sale|parking)|this page (?:isn'?t|is not) available|p[áa]gina n[ãa]?o (?:encontrada|existe))\b/i.test(title);
}

/**
 * Soft-404 heuristic. `redirected` says the request landed somewhere other than
 * the requested URL. We flag SUSPECT when the live title reads as a not-found
 * page (unless that is the title of the work itself), or when the request
 * redirected AND the title no longer overlaps the declared reference title (below `threshold`). A same-URL 200 with a good
 * title is never flagged.
 */
function isSoftRedirect({ redirected, expectedTitle, actualTitle, threshold = 0.2 }) {
  if (looksLikeNotFound(actualTitle)) {
    // "A Grave Error" may be the work's own name; "404 Not Found" is not.
    const live = titleTokens(actualTitle);
    const own = titleTokens(expectedTitle);
    const named = looksLikeNotFound(expectedTitle) && [...own].filter((w) => live.has(w)).length > own.size / 2;
    // ... nor is what is left of "A Grave Error - 404 Not Found" without the name.
    const rest = String(actualTitle).split(/\s+/).filter((w) => ![...titleTokens(w)].some((x) => own.has(x))).join(' ');
    if (!named || looksLikeNotFound(rest)) return true;
  }
  if (!redirected) return false;
  const sim = titleSimilarity(expectedTitle, actualTitle);
  if (sim === null) return false; // no titles to compare — don't cry wolf
  return sim < threshold;
}

/**
 * Map an HTTP status to a link verdict.
 *   2xx            -> 'ok'
 *   403 / 429      -> 'inconclusive' (bot-blocked / rate-limited, per the ticket)
 *   405 / 501      -> 'inconclusive' (the METHOD was refused, which says nothing
 *                    about whether the resource exists — this file already
 *                    treats both as "HEAD blocked" and retries with GET, so
 *                    calling them dead contradicted its own probe logic)
 *   408 / 5xx      -> 'inconclusive' (transient server-side)
 *   416            -> 'inconclusive' (it refused the slice, not the page)
 *   other 4xx      -> 'dead'
 *   0 / falsy      -> 'inconclusive' (never reached — network error/timeout)
 */
function classifyStatus(status) {
  if (!status) return 'inconclusive';
  if (status >= 200 && status < 300) return 'ok';
  if (status === 403 || status === 429 || status === 408) return 'inconclusive';
  if (status === 405 || status === 416 || status === 501) return 'inconclusive';
  if (status >= 500) return 'inconclusive';
  if (status >= 400) return 'dead';
  if (status >= 300) return 'ok'; // a final 3xx (redirects are followed) — treat as reachable
  return 'inconclusive';
}

/** Parse the archive.org availability API body into {archiveUrl, timestamp} | null. */
function parseWaybackAvailable(body) {
  const closest = body && body.archived_snapshots && body.archived_snapshots.closest;
  if (closest && closest.available && closest.url) {
    return {
      archiveUrl: String(closest.url).replace(/^http:\/\/web\.archive\.org\//, 'https://web.archive.org/'),
      timestamp: closest.timestamp || '',
    };
  }
  return null;
}

/** Whether a checked reference is top-priority to archive: broken + no snapshot. */
function isPriorityArchive(verdict, hasSnapshot) {
  return (verdict === 'dead' || verdict === 'suspect') && !hasSnapshot;
}

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', shy: '', mdash: '—', ndash: '–',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', hellip: '…', middot: '·',
  iquest: '¿', iexcl: '¡', bull: '•', sect: '§', para: '¶', pound: '£', euro: '€', copy: '©', reg: '®', trade: '™',
  ensp: ' ', emsp: ' ', thinsp: ' ', zwnj: '', zwj: '',
  szlig: 'ß', aelig: 'æ', AElig: 'Æ', oelig: 'œ', OElig: 'Œ', oslash: 'ø', Oslash: 'Ø', ordf: 'ª', ordm: 'º', deg: '°',
};
const MARKS = { grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303', uml: '\u0308', ring: '\u030a', cedil: '\u0327', caron: '\u030c' };

/**
 * Replace every run from an `open` match to the next `close` with `put`. An
 * opener that is never closed stays as it is, or with `dropTail` hides the rest
 * of the page, as a browser would. The obvious single expression
 * (/<!--[\s\S]*?-->/) rescans the rest of the page for each such opener, which
 * takes minutes on a broken page of a megabyte; this looks for each kind of
 * closer once, and stops when there is none left.
 */
function replaceRuns(text, open, closeOf, put, dropTail = false) {
  const closers = new Map(); // closing expression -> itself, or null once none is left
  let out = '';
  let at = 0;
  for (const m of text.matchAll(open)) {
    if (m.index < at) continue; // inside the run just replaced
    const source = closeOf(m);
    if (!closers.has(source)) closers.set(source, new RegExp(source, 'gi'));
    const close = closers.get(source);
    if (!close) continue; // never closed
    close.lastIndex = m.index + m[0].length;
    if (!close.exec(text)) {
      if (dropTail) return out + text.slice(at, m.index);
      closers.set(source, null);
      continue;
    }
    out += text.slice(at, m.index) + put;
    at = close.lastIndex;
  }
  return out + text.slice(at);
}

const INLINE = /^(?:a|abbr|b|bdi|cite|em|font|i|mark|q|s|small|span|strong|sub|sup|u|wbr)$/i;

/**
 * Take the tags out. A tag ends at its own ">", not at one inside a quoted
 * attribute. Inline tags may split a word ("<b>O</b>lavo"); any other tag ends
 * one. <template> contents go too, since a browser never shows them. Reads
 * forward only: `next` remembers where it last found each character.
 */
function stripTags(text) {
  const seen = {};
  const next = (ch, from) => {
    if (seen[ch] === undefined || (seen[ch] !== -1 && seen[ch] < from)) seen[ch] = text.indexOf(ch, from);
    return seen[ch];
  };
  let out = '';
  let at = 0;
  let depth = 0; // open <template>s
  for (const m of text.matchAll(/<(\/?)([a-z][^\s/>]*|[!?])/gi)) {
    if (m.index < at) continue; // inside the tag just read
    let end = next('>', m.index + m[0].length);
    if (end === -1) break; // no tag closes after this
    for (let i = m.index + m[0].length; ;) {
      const eq = next('=', i);
      if (eq === -1 || eq > end) break;
      let q = eq + 1;
      while (q < end && /\s/.test(text[q])) q++;
      const close = text[q] === '"' || text[q] === "'" ? next(text[q], q + 1) : -1;
      i = close === -1 ? eq + 1 : close + 1;
      if (close > end) end = next('>', close);
      if (end === -1) return depth ? out : out + text.slice(at);
    }
    const name = m[2];
    if (!depth) out += text.slice(at, m.index) + (INLINE.test(name) ? '' : ' ');
    if (/^template$/i.test(name)) depth = m[1] ? Math.max(0, depth - 1) : depth + 1;
    at = end + 1;
  }
  return depth ? out : out + text.slice(at);
}

/** The words a reader sees in an HTML page, on one line. */
function pageText(html) {
  // CDATA (XML) is text. A comment may sit inside a word; nothing shows there.
  let text = String(html).replace(/<!\[CDATA\[|\]\]>/g, '');
  text = replaceRuns(text, /<!--/g, () => '-->', '', true);
  text = replaceRuns(text, /<(script|style)\b/gi, (m) => `</${m[1].toLowerCase()}\\s*>`, ' ', true);
  return stripTags(text)
    .replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+\d*));/gi, (whole, hex, dec, name) => {
      if (name) {
        if (Object.prototype.hasOwnProperty.call(NAMED, name)) return NAMED[name];
        const m = /^([A-Za-z])(grave|acute|circ|tilde|uml|ring|cedil|caron)$/.exec(name);
        return m ? m[1] + MARKS[m[2]] : whole;
      }
      const code = hex ? parseInt(hex, 16) : Number(dec);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    });
}

/** Case, spacing, quotation marks and dashes vary between copies of one text. */
function foldText(s) {
  return String(s).normalize('NFKC').toLowerCase()
    .replace(/[\u00ad\u200b-\u200d\ufeff]/g, '')
    .replace(/[‘’‚‛′`´]/g, "'").replace(/[“”„‟″«»]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, ' ').trim();
}

/** Does this page carry the phrase? */
function hasEvidence(html, phrase) {
  return foldText(pageText(html)).includes(foldText(phrase));
}

/** The character set a page declares, in its header or its first bytes. */
function charsetOf(contentType, head) {
  const m = /charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType || '') || /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(head || '');
  return m ? m[1].toLowerCase() : 'utf-8';
}

/** Can we read this content type as text? Matches the type itself: "openxmlformats" is not XML. */
function textKind(contentType) {
  const media = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (!media || /^(text\/(html|xml)|application\/xml|[\w.-]+\/[\w.-]+\+xml)$/.test(media)) return 'markup';
  return media.startsWith('text/') ? 'plain' : null;
}

/** The address of a snapshot as it was captured, without the archive's own bar. */
function rawSnapshotUrl(archiveUrl) {
  return String(archiveUrl).replace(/(\/web\/\d{4,14})(?:[a-z]{2}_)?\//, '$1id_/');
}

/* -------------------------------------------------------------------------
 * Network (only reached when the script actually runs, never in tests).
 * ---------------------------------------------------------------------- */

let lastRequestAt = 0;
async function throttle() {
  const wait = DELAY_MS - (Date.now() - lastRequestAt);
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();
}

/** Read at most maxBytes of a response body as UTF-8 text (bounds huge pages). */
async function readCapped(res, maxBytes) {
  if (!res.body || typeof res.body.getReader !== 'function') {
    try { return (await res.text()).slice(0, maxBytes); } catch { return ''; }
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let out = '';
  let read = 0;
  try {
    while (read < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      read += value.length;
      out += decoder.decode(value, { stream: true });
    }
  } catch { /* partial body is fine for a title probe */ } finally {
    try { await reader.cancel(); } catch { /* ignore */ }
  }
  return out;
}

/** One HTTP request; returns a plain result object (never throws). */
async function httpRequest(url, { method, range, userAgent, wantBody }) {
  const headers = { 'User-Agent': userAgent, Accept: '*/*' };
  if (range) headers.Range = `bytes=0-${MAX_BYTES - 1}`;
  try {
    const res = await fetch(url, {
      method,
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    let body = '';
    if (wantBody) body = await readCapped(res, MAX_BYTES);
    else if (res.body && typeof res.body.cancel === 'function') { try { await res.body.cancel(); } catch { /* ignore */ } }
    return { ok: true, status: res.status, finalUrl: res.url || url, redirected: !!res.redirected, type: res.headers.get('content-type') || '', body };
  } catch (e) {
    return { ok: false, status: 0, finalUrl: url, redirected: false, type: '', body: '', error: e && e.name === 'TimeoutError' ? 'timeout' : (e && e.message) || 'network error' };
  }
}

/**
 * Read a page once and look for each phrase on it: 'found', 'missing', or
 * 'unchecked' when the answer would not be about the text (an error, a PDF, a
 * character set we cannot read, a page cut short). Returns one answer a phrase.
 */
async function lookForEvidence(url, phrases, userAgent) {
  const unchecked = phrases.map(() => 'unchecked');
  await throttle();
  try {
    const res = await fetch(url, { headers: { 'User-Agent': userAgent, Accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS) });
    const type = res.headers.get('content-type') || '';
    const kind = textKind(type);
    if (!res.ok || !res.body || !kind) {
      if (res.body) await res.body.cancel().catch(() => {});
      return unchecked;
    }
    const chunks = [];
    let size = 0;
    const reader = res.body.getReader();
    while (size < EVIDENCE_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
    if (size >= EVIDENCE_BYTES) await reader.cancel().catch(() => {});
    const bytes = Buffer.concat(chunks);
    // An unknown character set throws here, and so counts as unread: a guess
    // would garble the accents and report the phrase missing.
    const body = new TextDecoder(charsetOf(type, bytes.subarray(0, 2048).toString('latin1'))).decode(bytes);
    // Only markup has tags to take out; in plain text "a < b > c" is the text.
    const text = foldText(kind === 'markup' ? pageText(body) : body);
    // Bytes that do not fit the declared set come out as U+FFFD, and a 206 is
    // part of a page: in both, not finding the phrase says nothing.
    const cut = size >= EVIDENCE_BYTES || res.status === 206 || body.includes('\ufffd');
    return phrases.map((p) => (text.includes(foldText(p)) ? 'found' : cut ? 'unchecked' : 'missing'));
  } catch {
    return unchecked;
  }
}

/**
 * Check one reference URL end-to-end. `stored` is the snapshot the page links
 * to; `ref.phrases` is what collectReferences gathered for this address.
 */
async function checkReference(ref, userAgent, stored) {
  const url = ref.url;
  const result = {
    id: ref.id || null,
    url,
    title: ref.title || null,
    method: 'HEAD',
    status: 0,
    finalUrl: url,
    redirected: false,
    pageTitle: null,
    verdict: 'inconclusive',
    soft404: false,
    // The copy already recorded counts even when today's lookup finds none.
    snapshot: stored && stored.archiveUrl
      ? { exists: true, archiveUrl: stored.archiveUrl, timestamp: stored.timestamp || null }
      : { exists: false, archiveUrl: null, timestamp: null },
    priorityArchive: false,
    evidence: [], // one { id, phrase, live, copy } per reference that declares a phrase
    note: '',
  };

  // 1) HEAD probe.
  await throttle();
  let r = await httpRequest(url, { method: 'HEAD', userAgent, wantBody: false });

  // Fall back to a ranged GET when HEAD is unsupported/blocked or errored.
  //
  // 404 is in this list, which looks wrong and is not. Some servers route HEAD
  // through a different handler and answer 404 for a page that GET serves in
  // full: `revistarosa.com` returns HEAD 404 and GET 200 with 66 KB of article.
  // Taking the HEAD status at face value published that URL as DEAD in a report
  // headed "ARCHIVE NOW", for a page that was never gone. One extra ranged GET
  // is cheap; a false death notice is not, because someone acts on it.
  const headBlocked = !r.ok || [403, 404, 405, 429, 501].includes(r.status);
  if (headBlocked) {
    await throttle();
    const g = await httpRequest(url, { method: 'GET', range: true, userAgent, wantBody: true });
    // A GET that never got an answer leaves the question open, whatever HEAD
    // said: the 404 it was meant to confirm stays unconfirmed (core#171).
    if (!g.ok && r.ok) result.note = `HEAD ${r.status}; GET: ${g.error}`;
    result.method = 'GET';
    r = g;
  }

  result.status = r.status;
  result.finalUrl = r.finalUrl;
  result.redirected = r.redirected;
  if (!r.ok && r.error) result.note = result.note || r.error;

  let verdict = classifyStatus(r.status);

  // 2) Soft-404 probe: when reachable but we only have a HEAD, fetch a bounded
  // slice of the body to read the <title>. Not only after a redirect: a removed
  // page may answer 200 at its own address and say so in its title (core#171).
  // A reference with an evidence phrase needs no probe: step 4 reads its page.
  const read = Boolean(ref.phrases && ref.phrases.length);
  if (verdict === 'ok') {
    if (result.method !== 'GET' && (r.redirected || (!read && textKind(r.type) === 'markup'))) {
      await throttle();
      const g = await httpRequest(url, { method: 'GET', range: true, userAgent, wantBody: true });
      // Without a redirect, only an answer about the page counts: a refusal of
      // the second request does not take back the first one's 200.
      if (g.ok && (r.redirected || classifyStatus(g.status) !== 'inconclusive')) { result.method = 'GET'; result.status = g.status; result.finalUrl = g.finalUrl; result.redirected = g.redirected; r = g; verdict = classifyStatus(g.status); }
    }
    if (r.body) result.pageTitle = extractTitle(r.body);
    if (verdict === 'ok' && isSoftRedirect({ redirected: result.redirected, expectedTitle: ref.title, actualTitle: result.pageTitle })) {
      verdict = 'suspect';
      result.soft404 = true;
      result.note = result.note || 'redirected/served content whose title no longer matches the reference (possible soft-404)';
    }
  }

  // 3) Wayback snapshot lookup (also throttled and treated as inconclusive on
  // rate-limit — a missing lookup never turns a live link "dead").
  const snap = await lookupSnapshot(url, userAgent);
  if (snap && snap !== 'inconclusive') {
    result.snapshot = { exists: true, archiveUrl: snap.archiveUrl, timestamp: snap.timestamp || null };
  }

  // 4) The evidence phrases, on the page and on the copy a reader falls back on.
  // The stored snapshot comes first: it is the one the site publishes.
  if (ref.phrases && ref.phrases.length) {
    const phrases = ref.phrases.map((p) => p.phrase);
    const live = verdict === 'ok' ? await lookForEvidence(url, phrases, userAgent) : phrases.map(() => 'unchecked');
    const copy = (stored && stored.archiveUrl) || result.snapshot.archiveUrl;
    if (copy) result.evidenceCopy = copy;
    const kept = copy ? await lookForEvidence(rawSnapshotUrl(copy), phrases, userAgent) : phrases.map(() => null);
    result.evidence = ref.phrases.map((p, i) => ({ ...p, live: live[i], copy: kept[i] }));
  }

  result.verdict = verdict;
  result.priorityArchive = isPriorityArchive(verdict, result.snapshot.exists);
  return result;
}

/** Query the availability API. Returns {archiveUrl,timestamp} | null | 'inconclusive'. */
async function lookupSnapshot(url, userAgent) {
  await throttle();
  const api = `https://archive.org/wayback/available?url=${encodeURIComponent(url)}`;
  const r = await httpRequest(api, { method: 'GET', userAgent, wantBody: true });
  if (!r.ok || r.status === 429 || r.status === 403 || !(r.status >= 200 && r.status < 300)) return 'inconclusive';
  try {
    return parseWaybackAvailable(JSON.parse(r.body));
  } catch {
    return 'inconclusive';
  }
}

/* -------------------------------------------------------------------------
 * Report assembly.
 * ---------------------------------------------------------------------- */

/** The phrase is gone from the live page, or was never in the archived copy. */
function phraseMissing(e) {
  return e.live === 'missing' || e.copy === 'missing';
}

/** Every phrase looked for, beside the result of the address it was looked for at. */
function phraseRows(results) {
  return results.flatMap((r) => (r.evidence || []).map((e) => ({ r, e })));
}

/**
 * Nothing is known to be missing, but a page or copy could not be read. That is
 * no all-clear. A live page that failed is left out: it is reported as failed.
 */
function phraseUnread({ r, e }) {
  return !phraseMissing(e) && ((e.live === 'unchecked' && r.verdict === 'ok') || e.copy === 'unchecked');
}

function summarize(results, stale = []) {
  const s = { total: results.length, ok: 0, dead: 0, suspect: 0, inconclusive: 0, priorityArchive: 0, phraseMissing: 0, phraseUnread: 0, stale: stale.length };
  for (const r of results) {
    s[r.verdict] = (s[r.verdict] || 0) + 1;
    if (r.priorityArchive) s.priorityArchive++;
  }
  const rows = phraseRows(results);
  s.phraseMissing = rows.filter(({ e }) => phraseMissing(e)).length;
  s.phraseUnread = rows.filter(phraseUnread).length;
  // The workflow opens its issue on this number, so everything a person must
  // look at counts, not only the links that failed.
  s.flagged = s.dead + s.suspect + s.inconclusive + s.phraseMissing + s.phraseUnread + s.stale;
  return s;
}

function toMarkdown(report) {
  const s = report.summary;
  const lines = [];
  lines.push(`# 🔗 Link health — ${report.project}`);
  lines.push('');
  lines.push(`Checked ${s.total} reference URL(s) on ${report.checkedAt}.`);
  lines.push('');
  lines.push(`- ✅ OK: **${s.ok}**`);
  lines.push(`- ❌ Dead (4xx): **${s.dead}**`);
  lines.push(`- ⚠️ Suspect (soft-404 / unrelated redirect): **${s.suspect}**`);
  lines.push(`- ❔ Inconclusive (403/429/5xx/timeout — bot-blocked or transient, NOT dead): **${s.inconclusive}**`);
  lines.push(`- 🗄️ Top-priority to archive (broken **and** no Wayback snapshot): **${s.priorityArchive}**`);
  if (s.phraseMissing) lines.push(`- 📄 Loads, but the evidence phrase is missing: **${s.phraseMissing}**`);
  if (s.phraseUnread) lines.push(`- 📄 Evidence phrase not checked (the page could not be read): **${s.phraseUnread}**`);
  if (s.stale) lines.push(`- 📅 Statements about the present, last checked over six months ago: **${s.stale}**`);
  lines.push('');

  const section = (title, rows) => {
    if (!rows.length) return;
    lines.push(`## ${title}`);
    lines.push('');
    for (const r of rows) {
      const arch = r.snapshot.exists ? `[snapshot](${r.snapshot.archiveUrl})` : 'no snapshot';
      const via = r.redirected && r.finalUrl !== r.url ? ` → ${r.finalUrl}` : '';
      const extra = r.note ? ` — ${r.note}` : '';
      lines.push(`- **${r.verdict.toUpperCase()}** \`${r.status || '—'}\` [${r.id || r.url}](${r.url})${via} · ${arch}${r.priorityArchive ? ' · **ARCHIVE NOW**' : ''}${extra}`);
    }
    lines.push('');
  };

  section('🗄️ Archive now (broken, no snapshot)', report.results.filter((r) => r.priorityArchive));
  section('❌ Dead', report.results.filter((r) => r.verdict === 'dead' && !r.priorityArchive));
  section('⚠️ Suspect (soft-404)', report.results.filter((r) => r.verdict === 'suspect' && !r.priorityArchive));
  const phrases = (title, text, rows) => {
    if (!rows.length) return;
    lines.push(`## 📄 ${title}`, '', text, '');
    const say = { found: 'found', missing: '**missing**', unchecked: 'could not be read' };
    for (const { r, e } of rows) {
      const copy = e.copy ? `[archived copy](${r.evidenceCopy}): ${say[e.copy]}` : 'no archived copy';
      lines.push(`- [${e.id || r.url}](${r.url}) · live page: ${say[e.live]} · ${copy}`);
    }
    lines.push('');
  };
  const looked = phraseRows(report.results);
  phrases('Loads, phrase missing', 'The address answers, but the words we rely on were not found. The page may have been rewritten, may need JavaScript, or may have shown a robot check: open it before changing anything.', looked.filter(({ e }) => phraseMissing(e)));
  phrases('Phrase not checked', 'The page or its archived copy could not be read this time, so this is neither a pass nor a failure. A timeout may clear by itself next week. This check cannot read a PDF: remove `evidence` from a reference that is one.', looked.filter(phraseUnread));
  const stale = report.stale || [];
  if (stale.length) {
    lines.push('## 📅 Check whether this is still true', '');
    for (const x of stale) lines.push(`- \`${x.at}\` ${x.text} (as of ${x.asOf})`);
    lines.push('');
  }
  section('❔ Inconclusive', report.results.filter((r) => r.verdict === 'inconclusive'));

  if (s.flagged === 0) {
    lines.push('All reference links resolved cleanly. 🎉');
    lines.push('');
  }
  lines.push('<!-- link-health-report -->');
  lines.push('');
  // >>> ADOPT: report-footer
  // Names this repo's own dataset file.
  lines.push('_Generated by `scripts/check-links.js`. This report never edits `data/chronology.json`; it flags URLs for manual review and for `scripts/archive-refs.js`._');
  // <<< ADOPT
  return lines.join('\n') + '\n';
}

function parseArgs(argv) {
  const args = { json: 'link-health-report.json', md: null, project: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') args.json = argv[++i];
    else if (a === '--md') args.md = argv[++i];
    else if (a === '--project') args.project = argv[++i];
  }
  return args;
}

/**
 * Every reference array in the dataset, flattened.
 *
 * This used to read `data.references` and nothing else, which was right while
 * a dataset had one flat citation list. `olavo` broke that: its philosopher
 * pages carry their own `philosophers.references[]`, so 70 of its 160
 * references were invisible here — and the run still printed "Done: 90
 * references, N with a snapshot", which reads as full coverage of a set it had
 * silently defined as the subset it could see. A link report that
 * under-reports its own scope is worse than one that fails loudly: the header
 * prints "Checked N reference URL(s)", and N reads as all of them.
 *
 * A repo with extra arrays names them in the ADOPT block below.
 */
function collectReferences(data) {
  const arrays = [data.references];
  // >>> ADOPT: extra-reference-arrays
  // Additional reference arrays this dataset carries, beyond the top-level one.
  // `olavo` is the worked example:
  //
  //   arrays.push(data.philosophers && data.philosophers.references);
  //
  // Nothing here is needed by a dataset with a single list: an absent key
  // contributes nothing and the run is unchanged (ADR-0001).
  // <<< ADOPT
  const seen = new Map();
  const out = [];
  for (const arr of arrays) {
    if (!Array.isArray(arr)) continue;
    for (const ref of arr) {
      // Dedupe by URL: the same source may legitimately be cited from two
      // arrays, and saving it twice wastes a Save Page Now slot against the
      // per-run cap.
      if (!ref || !ref.url) continue;
      if (!seen.has(ref.url)) {
        seen.set(ref.url, { ...ref, phrases: [] });
        out.push(seen.get(ref.url));
      }
      // One request serves them all, but each reference may quote its own words.
      if (ref.evidence) seen.get(ref.url).phrases.push({ id: ref.id || null, phrase: ref.evidence });
    }
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let data;
  try {
    data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch (e) {
    console.error(`check-links: cannot read ${DATA_FILE} — ${e.message}`);
    process.exit(1);
  }
  const references = collectReferences(data).filter((r) => /^https?:\/\//.test(r.url));
  // >>> ADOPT: project-fallback
  // Fallback name when meta.title is absent.
  const project = args.project || (data.meta && data.meta.title) || 'Cronologia project';
  // <<< ADOPT
  const userAgent = deriveUserAgent(project);

  let snapshots = {};
  try { snapshots = JSON.parse(fs.readFileSync(ARCHIVES_FILE, 'utf8')).snapshots || {}; } catch { /* none stored yet */ }
  // A site with its own compiler (fsp, glossary) may not export this; it then
  // has no asOf either.
  const { staleStatements } = require('../build.js');
  const stale = staleStatements ? staleStatements(data) : [];

  const results = [];
  for (const ref of references) {
    process.stderr.write(`checking ${ref.id || ref.url} …\n`);
    /* eslint-disable no-await-in-loop */
    results.push(await checkReference(ref, userAgent, snapshots[ref.url]));
    /* eslint-enable no-await-in-loop */
  }

  const report = {
    generatedBy: 'scripts/check-links.js',
    project,
    checkedAt: new Date().toISOString(),
    userAgent,
    summary: summarize(results, stale),
    stale,
    results,
  };

  if (args.json) fs.writeFileSync(args.json, JSON.stringify(report, null, 2) + '\n');
  const md = toMarkdown(report);
  if (args.md) fs.writeFileSync(args.md, md);
  process.stdout.write(md);

  const s = report.summary;
  process.stderr.write(
    `\nDone: ${s.total} checked — ${s.ok} ok, ${s.dead} dead, ${s.suspect} suspect, ` +
    `${s.inconclusive} inconclusive, ${s.priorityArchive} to archive, ${s.phraseMissing} evidence phrase(s) missing, ${s.phraseUnread} not checked, ${s.stale} stale statement(s).\n`
  );
  // Exit 0 even when links are flagged: the scheduled workflow decides what to
  // do with the report (open/update an issue). Only a hard error above exits 1.
}

// Run only when invoked directly; when required (tests) expose the pure helpers.
if (require.main === module) {
  main().catch((e) => {
    console.error(`check-links: ${e.message}`);
    process.exit(1);
  });
}

module.exports = {
  deriveUserAgent, headerSafe, extractTitle, decodeEntities, titleTokens, titleSimilarity,
  looksLikeNotFound, isSoftRedirect, classifyStatus, parseWaybackAvailable,
  isPriorityArchive, summarize, toMarkdown, parseArgs,
  pageText, textKind, foldText, hasEvidence, charsetOf, rawSnapshotUrl, checkReference, collectReferences,
};
