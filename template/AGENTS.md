# AGENTS.md (template — adapt per project)

Operating guide for AI coding agents (and humans) working in this repository.
Read this and `context.md` before making changes. The shared method lives in
`cronologia/core` (skills: sourcing-rules, bootstrap-project, mine-video,
dossier-research); the architecture rationale in `cronologia/fsp` → `docs/adrs/`.

## What this project is

A compiled static website documenting the chronology of **<SUBJECT>**.
A single JSON file is the source of truth; a zero-dependency Node script
compiles it into static HTML served by GitHub Pages.

## Repository map

```
data/chronology.json     SOURCE OF TRUTH — facts, events, figures, organizations, references (hand-edited, English)
data/i18n/{es,pt}.json   Translation caches, keyed by the exact English string (authored and committed; scripts/translate.js --stats lists what is missing)
data/archives.json       MACHINE-GENERATED Wayback snapshot cache (written by scripts/archive-refs.js; committed)
data/glossary-terms.json VENDORED, PINNED list of cronologia/glossary term ids (written by scripts/sync-glossary-terms.js; committed) — validates [[term-id]] cross-links offline
data/places.json         VENDORED, PINNED copy of the cronologia/core gazetteer (written by scripts/sync-places.js; committed) — coordinates for the optional placesMap and catalogue renderers
src/styles.css           Stylesheet (copied into the build)
src/river.js             Time-river filters, find box and reading window (copied into the build ONLY when meta.layout is "river"; the page is complete without it)
src/latam.svg            VENDORED Latin America base map (Natural Earth, public domain) — used by the `map` tier renderer; regenerate with scripts/gen-latam-svg.js (dev-only, needs npm)
src/world-land.json      COMMITTED world basemap for the placesMap renderer (Natural Earth 1:110m, public domain; see its _meta) — only needed when placesMap is declared
scripts/validate-data.js Schema check (runs in CI before the build) — also fails on unknown glossary [[term-id]] links
scripts/add-ids.js       Gives events and people permanent ids; fills gaps, never changes one (run by hand; --dry-run to look first)
scripts/archive-refs.js  Wayback preservation: snapshot lookup + Save Page Now for references[] -> data/archives.json
scripts/check-links.js   Link-health checker (out-of-band/CI): HEAD/ranged-GET status + soft-404 heuristic + Wayback lookup for references[]; JSON + Markdown report. Never edits data.
scripts/sync-glossary-terms.js  Refresh data/glossary-terms.json from cronologia/glossary (out-of-band; needs network)
scripts/sync-places.js   Refresh data/places.json from cronologia/core (out-of-band; sibling checkout or network); --check detects a stale copy
scripts/translate.js     Fills data/i18n/*.json from a translation backend (env-configured; no-op offline)
scripts/book.js          Compiles a print-ready 6x9 in book from the plan, the prose and this dataset (by hand; see "The book")
data/book.json           The book's plan: parts, chapters, which events go where, what is left out and why (only in a site with a book)
book/<lang>/*.md         The book's prose, one file per chapter, named after the chapter's id
book/out/                The compiled book. Ignores itself; never committed
build.js                 Compiler: data/chronology.json (+ i18n + archives) -> docs/{en,es,pt}/ + sitemap + robots
test/                    node:test suites (helpers + data invariants + per-locale drift check)
.github/workflows/deploy.yml  CI: validate, build, test, drift check, Pages deploy (main + manual dispatch)
.github/workflows/wayback.yml CI: weekly archive-refs run; commits data/archives.json + rebuilt docs/
.github/workflows/link-health.yml CI: weekly check-links run; opens/updates a single "link health" issue with the failures (never edits data)
docs/                    COMPILED OUTPUT, served by GitHub Pages (committed)
  index.html               root redirect stub -> preferred locale
  en/ es/ pt/              one localized site per locale
  sitemap.xml robots.txt   per-locale SEO
```

## Multi-language (i18n) & SEO

The site ships in **English (default, authoritative), Spanish and Portuguese**.
`es`/`pt` come from the committed caches in `data/i18n/` and carry a visible note
that says how each was made (machine, written by the assistant, or reviewed by a
person), read from the cache's own `_meta`. The language is a path
segment **after** the project (`/<repo>/{en|pt|es}/…`) because GitHub Pages
serves each repo under `https://<org>.github.io/<repo>/`; `/<repo>/` redirects
to the visitor's locale. See `adrs/0001-multilingual.md` and `cronologia/core#9`.

- **No backend, ever.** The site is static HTML on GitHub Pages; nothing
  translates at runtime. `es`/`pt` are **pre-authored, committed** caches in
  `data/i18n/` baked into the static pages at build time. Fill them by authoring
  the translations and committing them; `node scripts/translate.js --stats`
  reports which strings still need one. (An env-configured MT service is an
  optional convenience — not required.) Keep them fresh when English changes.
- Localization is **data-level** (a key-based walk in `build.js`), so every
  renderer — chronology, genealogy, charts, glossary links — is covered.
- **The interface is in Brazilian Portuguese** (core#70): registro, fato, equipe.
- **`figures[].dates`** is translated when it holds a letter ("b. 1973"); a plain
  range such as "1894–1971" needs no entry.
- **Never translated:** reference titles/publishers, proper names, URLs, dates, ids.
- **Subtrees where the general rule misfires get their own allowlist.**
  `TRANSLATABLE_KEYS` decides the dataset at large; `SUBTREE_TRANSLATABLE` in
  `build.js` maps a subtree's key to the keys that are prose *inside* it, and
  the walk resolves it as it descends (nearest enclosing subtree wins, and it
  is sticky). `references` ships: bibliography passes through verbatim except
  `publisherNote`, which is the project's own voice. A repo whose dataset has
  another such subtree adds one entry in the `subtree-allowlists` ADOPT block —
  in `olavo`, a bibliography where `note`/`sourceNote`/`label`/`blurb`/`role`/
  `when` are prose and `title` is a book's name and must not be translated.
  `test/i18n-completeness.test.js` parses that map and MIRRORS the walk; its
  last test drives `localizeData` with a marking dictionary and asserts the two
  select exactly the same strings, so the audit cannot drift from the compiler
  in either direction.
- Each page emits localized `<title>`/description/OG/Twitter, a self canonical,
  `hreflang` (en/es/pt + x-default) and JSON-LD; the build also writes
  `sitemap.xml` (with hreflang alternates) and `robots.txt`.

## Optional visualizations (data-driven, off by default)

The compiler renders extra visual sections only when the corresponding key
exists in `data/chronology.json`; when a key is absent the output is
byte-identical to a build without the feature. Shapes are shown in
`data/chronology.example.json`; the validator checks all of them.

- **`meta.vizChips[]`** — header pill links to the visual sections
  (`{ "href": "#lineage", "label": "🌳 Genealogy" }`).
- **`approvalLadder`** — for reported apparitions and other cases that escalate
  through named authorities: one rung per authority, rendered **at the top of
  the page**, above `about`. The canonical shape is local inquiry (parish priest
  or diocesan investigator) → the bishop's commission and judgment → referral to
  Rome and its outcome, but the rungs are declared in data, so a case that never
  left the diocese declares two, and a case Rome ruled on twice about different
  objects declares two Roman rungs.

  Four rules the renderer enforces, each with a reason:

  1. **No overall verdict is ever rendered**, and adding one is a regression.
     La Salette is the proof: the apparition was declared worthy of belief in
     1851 and Mélanie's expanded secrets were condemned in 1915 and 1923.
     Different judgments about different objects — one badge would have to
     misreport one of them.
  2. **`status` is a closed enum** and an unknown value fails the build:
     `favourable`, `negative`, `inconclusive`, `outcome-unknown`,
     `reported-undocumented`, `not-found`, `not-reached`, `pending`, `adjacent`.
     `inconclusive` says that no verdict was issued; `outcome-unknown` says that
     the inquiry was closed and nobody reports its result (core#162). Three more
     are easily confused. `reported-undocumented` is "a ruling is claimed, no
     document located" (Cimbres, Campinas); `not-found` is "we searched and
     found no sign this step happened"; `not-reached` is "the case demonstrably
     did not go here" (Lourdes never needed Rome). Collapsing them lets an
     unsearched gap read as a settled fact.
  3. **Every rung is cited or says why it cannot be.** A rung with neither
     `sources[]` nor a `noDocument` note fails the build, and the two absence
     statuses require `noDocument` *even with* citations — it must state what
     was searched.
  4. **Status is never colour-only.** Each rung carries a word, a glyph and its
     prose; colour is confirmation.

  Prose fields (`label`, `when`, `who`, `outcome`, `noDocument`, `heading`,
  `note`, `caption`, `navLabel`) are translated via a subtree allowlist.
  `status` is deliberately excluded — it is in `TRANSLATABLE_KEYS` as prose for
  other datasets, and translating it would break the localized build only.
- **`lineage`** (alias `episcopalLineage`, the original fsspx key) — genealogy
  / lineage trees (`renderLineageSection`). One `trees[]` entry per branch;
  `separate: true` sets a branch apart visually for lines that must NOT be
  read as connected (the fsspx Thục/Palmar pattern). **Typed edges**: a node
  with `edge: "indirect"` (plus optional `edgeLabel`) renders a DASHED
  connector — a reference/association, not a direct consecration/initiation —
  and a solid/dashed legend appears automatically (labels overridable via
  `edgeLegend`). With no typed edges the markup is byte-identical to the
  fsspx site's genealogy section. `heading`/`navLabel` default to
  "Episcopal genealogy"/"Genealogy".
- **`branchTimeline`** — horizontal "subway diagram" of an organization's
  divisions (`renderBranchTimeline`): a trunk line with labeled branches
  forking off at dated points (e.g. SSPX → SSPV 1983 → Resistance 2012 →
  2026). Static inline SVG — print scales it to the page via its viewBox;
  on screen it sits in its own horizontal-scroll container (`.viz-scroll`).
  Lanes follow listing order; `from` forks a branch off an earlier branch;
  `end` terminates a branch (dot) instead of running to the right edge.
  Every trunk/branch entry needs `sources[]` — the figure's claims are cited
  in its `<figcaption>` list.
- **`numbersChart`** — contested-numbers / series chart (`renderNumbersChart`):
  for figures that must NOT be silently unified (e.g. a movement's
  self-reported participant count vs. an external survey's population share).
  Each `series[]` is drawn as its OWN panel on its OWN axis, with its OWN
  `unit`, its OWN `sourceLabel` (WHO reported it), and its OWN `sources[]` —
  the series are never merged onto one scale. A required `unitNote` renders the
  explicit **"not directly comparable"** banner. `axisMax` sets that series'
  axis top (defaults to its largest point); each `points[]` entry has a numeric
  `value`, a human-readable attributed `display`, and an optional `year`. The
  `<figcaption>` cites every series. `heading`/`navLabel` default to "Numbers".
  Sits in its own `.viz-scroll` container; prints as static panels.
- **`map`** — country tier map (`renderTierMap`): a static choropleth of the
  vendored Latin America base map, the tl presence-map pattern. Tiers are a
  per-repo, DATA-DECLARED vocabulary (`tiers: [{ id, label }]`, 1–4 entries,
  listing order = visual rank) — what a tier means is an editorial claim, so
  it lives in the data with its legend label, never in the renderer. Each
  `countries[]` entry (`code` ISO alpha-2, must exist in src/latam.svg;
  `name`; `tier`; cited `note`) fills its country and gets a hover/focus
  tooltip (aria-live caption) plus a citation card. `unlistedLabel` is
  REQUIRED: on a contested subject, an unfilled country is a statement too,
  and the legend must say what it means. Distinct from `placesMap` (event
  pins): this says what KIND of place a country is in the story, not where
  events happened. fsp's year-slider membership map is a declared follow-up
  (core#3), not covered by this key yet.

- **`chronologySpine`** — events per decade as a bar chart
  (`renderChronologySpine`), each bar with its count and a hatch for unverified
  dates. `{}` is enough; `heading`, `navLabel`, `note` and `collapseAfter` (how
  many empty decades become a labelled break, default 2) are optional.
- **`placesMap`** — event places as pins on a world map (`renderPlacesMap`).
  `{}` is enough. Places come from `events[].place`, resolved against
  `data/places.json`; the validator warns about a string it cannot resolve, and
  the caption counts the events left out. Add places in core, then run
  `node scripts/sync-places.js`.
- **`catalogue`** — objects, where each is kept, and its image
  (`renderCatalogue`): a numbered map and one card per `items[]` entry. `id`,
  `name`, `site` and `sources` are required; `site` must be in the gazetteer
  (here an unknown place is an error). `where`, `object`, `visibility`,
  `attested`, `dating` and `church` are optional prose. An `image` is a
  publication, so it needs `file` (in `src/img/`), a free `license`, `credit`,
  `sourceUrl` and `alt`, plus `licenseUrl` for CC BY licences; without one, the
  card says that no free image was located.

- **`meta.threads`** — the per-repo lane taxonomy (core#23) and, once declared,
  the **swimlanes** figure (`renderSwimlanes`): one row per lane, one column per
  decade, each cell that lane's event count, rendered as a real `<table>`
  because the data is categorical-over-time. Declaring a taxonomy is what turns
  the figure on — a classification the site keeps but never shows would be
  latent editorialising. Three rules the renderer enforces and any redesign must
  keep: `meta.threads.note` renders WITH the figure (it is the visible statement
  that the lanes are a reading); every lane's `basis` renders below it with its
  citations; and lane labels render VERBATIM, because a label may carry a
  load-bearing hedge ("Antecedents (attributed, not adopted)"). Gap collapsing is
  shared with the spine via `decadeColumns()`, so two figures on one page cannot
  disagree about the same gap.

- **`meta.layout: "river"`** — the **time river** (`renderRiver`, core#108):
  the `#chronology` section as one vertical track per `meta.threads` lane (one
  track without a taxonomy) instead of the table, with a ribbon overview above
  it. Absent or `"table"` = the table, byte-identical. The river keeps every
  caveat the table shows (`?` flag, `dateNote`, citations) and every
  `decade-NNNN` anchor; its ribbon breaks and gap rows come from
  `decadeColumns()`, so they match the spine and the swimlanes; lane labels in
  the filter chips render verbatim. `src/river.js` adds the lane / firm-date
  filters, the find box and the ribbon's reading window; the controls are
  `hidden` in the markup, so without the script nothing dead is shown. The
  swimlanes table still renders where declared: it carries the lanes' note and
  bases.

- **`sourcing`** — how well each decade is sourced (`renderSourcing`, core#158):
  every event in one of four columns (two or more kinds of source, several of one
  kind, one source, encyclopedias only), counted from its `sources` and their
  `type`. `{}` is enough; `heading`, `navLabel`, `note` and `collapseAfter` are
  optional. It stands under "About the data", before the references. The caption
  always says that it counts sources and does not grade them. Black and white by
  design: every number is printed, the bars repeat them.

Two optional fields on an event, both shown by the river layout:

- **`events[].highlight`** — a short label (28 characters at most) for a key
  event. The ribbon prints it above the lanes. At most six per site, or the
  overview stops being one.
- **`events[].dateClaims`** — for a date the sources dispute: two or more
  `{ year, to?, by, sources }`, each saying who dates it so and citing them.
  Drawn as a small scale over the attributed list, in date order, with none
  marked as preferred. The event's own `year` must lie inside the claimed range.
  Where the dispute is about days, add `date` beside `year` (and `toDate` beside
  `to`), as YYYY-MM or YYYY-MM-DD: the scale is then in days, and an event with a
  full `date` must fall inside the claims. Use `dateNote` for prose about a date, and this when there
  are rival answers.

## Fields for books and for claims that age (optional; core ADR-0010)

- **`events[].id`**, **`figures[].id`** — permanent kebab-case ids. Books and
  other sites link to them, so a published id never changes, even when the title
  does. `node scripts/add-ids.js` writes the missing ones. An event with an id
  gets the anchor `#event-<id>`.
- **`events[].figures`** — ids of the people in `figures[]` who took part. Linked
  by hand: names alone confuse people.
- **`references[].author`** ("Surname, Given; Surname, Given"),
  **`references[].issued`** (YYYY, YYYY-MM or YYYY-MM-DD) and
  **`references[].lang`** ("pt", "pt-BR") — the bibliography. The first two print
  in the reference list; the third marks the title's language.
- **`references[].evidence`** — 3 to 200 characters copied from the cited page.
  The weekly link check reports a page that loads without them, and tests the
  archived copy too. It cannot read a PDF, so leave the field off one. Start with
  the references we quote. It is not printed.
- **`asOf`** (YYYY-MM-DD) — the day a statement about the present was last
  checked. Allowed on facts, events, figures, organizations, disambiguation
  items, ladder rungs and lineage nodes; the page prints "as of 26 December 2026".
  After six months the validator warns and the link check lists it. Neither fails.
  A section of this site's own that prints `renderAsOf` adds its path to
  `AS_OF_PRINTED` in `scripts/validate-data.js`; anywhere else the field is refused.

Print baseline: `src/styles.css` ships an `@media print` block (nav/chips
hidden, figures `break-inside: avoid`, the subway SVG scaled to page width) —
extend it when adding a new visualization.
Print is a reading of its own, not the screen on paper (core#145): a closed
`<details>` prints its content, a storylines table wider than the page prints as
stacked blocks, the ribbon prints with each lane named on its row, and an
instruction ("Select a decade…") goes in a `.screen-only` span so that it is not
printed. Use that class for any site-specific "read more" or "hover" text.

A page this site generates in addition (a figure, a dossier, a prayer) uses
`<header class="site-header">`. The extra class `chronology-header` belongs to
the chronology page alone: it hides `.lead` on phones, where the About section
covers it (core#159). On any other page the lead may be the only text.

## The book (optional; core ADR-0011)

`node scripts/book.js pt --draft` compiles the book and marks each unwritten
chapter as such. Without `--draft` it makes the final book and refuses them.
`--check` writes nothing; `--html` needs no browser. `node build.js` never runs
it, and a site without `data/book.json` has no book and does not change.

**The plan**, `data/book.json`. Texts for the reader are objects by language.

- `title`, `subtitle`, `series`, `note` (printed after the title page).
- `parts[]`: `title`, `chapters[]`. A chapter has a permanent `id`, `status`
  ("written" or "planned"), `title`, `summary` and `events` (event ids).
- `omitted[]`: `event` and `reason`. The book prints the reasons. Every event of
  the dataset is in one chapter or here; a new event fails the check until placed.
- `figures[]`: `id`, `key`, `title`, and `events: "chapter"` to draw only the
  chapter's own events. Keys: `ribbon`, `threads`, `sourcing`, `approvalLadder`,
  `lineage`, `branchTimeline`, `numbersChart`, `map`, `placesMap`.
- `people[]`: `id` and `index`, the name as the index sorts it ("McGivney, Michael").

**The prose**, `book/<lang>/<chapter-id>.md`: paragraphs, `##`, `###`, `> `,
`---`, `*em*`, `**strong**`, and:

| Write | Meaning |
|---|---|
| `{{event:id}}` | the chapter tells this event here; required once for each planned event |
| `[@ref-id]`, `[@a; @b]`, `[@a, p. 12]` | a note |
| `{{see:event-id}}` | "see p. N", or the chapter while that one is unwritten |
| `{{figure:id}}` | a figure, in a paragraph of its own |
| `[the words](person:id)` | an entry in the index of people |

Every factual sentence rests on the dataset; a fact it lacks goes into the dataset
first. After writing, look at every page of the PDF: the script catches a figure
that is too wide and a wrong page number, not a bad line break.

## Thread lanes (optional, off by default)

Events may carry `threads: string[]` naming which parallel storyline(s) an
event belongs to (always an array — cross-cutting events belong to more than
one). The vocabulary is **per-repo and editorial**: it must be declared in
`meta.threads`, never invented in code or derived by clustering the text:

```json
"meta": {
  "threads": {
    "note": "<visible editorial statement: these lanes are a reading of the chronology, not a neutral fact>",
    "lanes": [
      { "id": "rome-relations", "label": "Relations with Rome",
        "basis": "<what grounds this lane — the actor's own periodization, a scholarly framework… cite it>",
        "sources": ["optional-ref-id"] }
    ]
  }
}
```

`scripts/validate-data.js` enforces: unknown lane id on an event → error;
`threads` used without a declared taxonomy → error; missing `note` or a lane
missing `basis` → error; **absent field → valid** (no flag day), and a dataset
without the key builds byte-identically. Choosing the lanes is an editorial
decision governed by the sourcing-rules skill ("Thread taxonomies are a
reading") — decide and record it per repo before tagging events. Declaring the
taxonomy draws the storylines table, and the river's lanes where that layout is
on (both above).

## Glossary cross-links (optional, off by default)

Prose fields can link into the shared **Cronologia glossary**
(`https://cronologia.github.io/glossary/<term-id>/`) instead of re-explaining a
term, using an inline marker:

- `[[term-id]]` — link whose visible text is the id (e.g. `[[schism]]`).
- `[[term-id|visible text]]` — link with custom visible text
  (e.g. `[[latae-sententiae|latae sententiae]]`).

`term-id` is a glossary slug (`[a-z0-9]` then `[a-z0-9-]*`). Markers are
expanded **after** HTML-escaping and only when a `[[` is present, so a field
with no marker renders byte-for-byte identically to a build without the feature
(the same opt-in contract as the visualizations above). Markers are honored in
the main prose fields: `facts[].value`, `events[].text`, `figures[].role` /
`.notes`, `organizations[].relation` / `.notes`, and `disambiguation.items[].text`.

**Validation is offline and deterministic.** `data/glossary-terms.json` is a
*pinned, vendored* copy of the glossary's term-id list — the build never fetches
it, matching this repo's no-network-in-build rule (only the out-of-band
`archive-refs.js` / `sync-glossary-terms.js` scripts touch the network).
`scripts/validate-data.js` scans every string field for `[[…]]` markers and
**fails the build** on any id not in that pinned list. Refresh the list after
the glossary changes and commit the diff:

```
node scripts/sync-glossary-terms.js                       # sibling ../glossary or the published raw JSON
node scripts/sync-glossary-terms.js ../glossary/data/glossary.json   # explicit local source
```

## Link-health checker (out-of-band / CI only)

The references ARE the product, so link-rot is tracked automatically.
`scripts/check-links.js` reads every `references[].url` and reports, per URL:
its HTTP status (a `HEAD` probe, falling back to a **ranged `GET`** when HEAD is
unsupported or blocked); whether it redirected, plus a **soft-404 heuristic**
(a redirect — or a 200 — whose page `<title>` no longer matches the reference's
declared title, or reads as a not-found/parking page, is flagged **SUSPECT**);
and whether an Internet Archive snapshot exists. A URL that is **dead or suspect
AND has no snapshot** is marked `priorityArchive` — top of the queue for
`scripts/archive-refs.js`.

- **It hits the live network, so it is NEVER part of the build** (the build is
  network-free). Run it out of band or in CI:
  `node scripts/check-links.js --json report.json --md issue.md`.
- **Politeness / semantics:** ≥ 1 request/second (global throttle), a
  User-Agent that names the project, bounded per-request timeout. `403`/`429`
  (and `5xx`/timeouts) are **INCONCLUSIVE, never "dead"** — many publishers
  block bots or HEAD; only real `4xx` (404/410/451…) count as dead.
- **"Loads, phrase missing" is not "dead".** A reference with an `evidence` phrase
  is read in full and compared as a reader sees it (tags, case, quotation marks
  and spacing ignored). The page may have been rewritten, may need JavaScript or
  may show a robot check, so open it before editing. A
  page that could not be read is listed as "Phrase not checked", and keeps the issue
  open: it is not a pass.
- **It never edits `data/chronology.json`.** Fixing rot (correct the URL, or
  archive it) is a human decision.
- `.github/workflows/link-health.yml` runs it weekly on GitHub runners
  (`schedule` + `workflow_dispatch`) and opens/updates a **single** "Link health
  report" issue with the failures. Like `wayback.yml`, it runs in CI precisely
  so it never routes around a sandbox's egress policy (fsp ADR-0006).
- Offline helpers (title parsing, the soft-404 rule, status classification, the
  Wayback parser) are unit-tested in `test/link-health.test.js`.

## Working agreements

1. **Edit data, not output.** Change `data/chronology.json`, run
   `node build.js`, commit the regenerated `docs/` in the same change.
2. **Keep the build green.** `node scripts/validate-data.js`, `node build.js`
   and `node --test` must all pass, in that order (some tests read the built
   `docs/`); CI fails if `docs/` drifts.
3. **Cite every fact; flag every uncertainty; attribute every contested
   characterization.** The validator enforces non-empty `sources[]`.
4. **A merged PR is finished** — branch fresh from `main` for new work.

## Data quality & sourcing rules

<Adapt the subject-specific rules here: the project's disambiguations, its
contested terrain, its primary sources. Keep the five core rules from the
sourcing-rules skill verbatim in spirit.>

**If this project derives a searchable corpus** from PDFs, captions or scans,
it ships a test beside the corpus asserting its SHAPE — nothing ending
mid-sentence, more than one content unit per source document, a size floor and
no runt files, no glyph doubling, and the field the corpus was built to mine
present on every record. A corpus that is silently 20% of itself answers
"never" to questions whose answer is not never; a positive control proves the
search worked, not that the corpus is entire. See
`core/adr/0006-derived-corpora-ship-an-integrity-test.md` and the reference
implementation in `cronologia/fsp` → `test/declaration-corpus.test.js`.
