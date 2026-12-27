# ADR-0011: Books are compiled from a plan, prose and the site's own data

- Status: accepted
- Date: 2026-12-26
- Tickets: core#157, core#155 (section "Book"), cronologia/cronologia.github.io#14
- Amended 2026-12-27: the books moved to a private repository (`cronologia/books`),
  by the owner's decision. The plans, the prose, the design kit and the compiler in
  use are there; it reads the public checkouts. `template/scripts/book.js` stays
  until the next shared update removes it, and gets no further changes.

## Context

The sites are to become books, in Brazilian Portuguese first. A dataset gives a
book its facts, dates, sources and figures, but not the prose between events. The
ids and bibliography fields of ADR-0010 made the links possible.

## Decision

`scripts/book.js` compiles a site into a print-ready 6x9 in PDF and its HTML. It
is separate from `node build.js`. A site without `data/book.json` does not change.

1. **The plan is data, the prose is Markdown.** `data/book.json` holds the title,
   parts, chapters, the events of each chapter, the figures and the index.
   `book/<lang>/<chapter-id>.md` holds the prose. Titles, dates and notes on
   sources come from the dataset, never retyped.
2. **Nothing disappears silently.** Every event is in one chapter or is left out
   with a reason, and the book prints the reasons. A written chapter must mark
   where it tells each of its events.
3. **It fails rather than guess.** Also on a citation, event, figure or person
   that does not resolve, a leftover marker, a missing translation (named), and
   an address in the private archive. It warns on a paragraph with no citation, a
   source with no author and an old `asOf`: a person has to judge those.
4. **Two modes.** The plain command makes the final book and refuses an unwritten
   chapter. `--draft` prints it as unwritten, and marks every page as a draft.
5. **Figures are the site's own renderers** (ADR-0008) in their print form. The
   stylesheet goes in a cascade layer, so the book's rules win without copying
   it. The chronology spine is not offered: it is wider than the page, and the
   ribbon shows the same events.
6. **Notes stand at the end of each chapter**, because Chromium cannot set
   footnotes. They give author, title, publisher and date; the address and the
   date of the archived copy are printed once, under Sources.
7. **Printing repeats until page numbers settle**, six passes at most. Chromium
   cannot number a cross-reference or start a chapter on a right-hand page, so
   the script reads each anchor's page from the PDF and adds the blank pages.
8. **The PDF is checked too.** Chromium shrinks the whole book when one thing is
   too wide, and borrows another font for a character ours lacks. Both fail.
9. **The PDF is not committed.** It is compiled output of about half a megabyte
   that changes with every edit and with the browser's version, so a drift check
   on it could never be stable. It goes to `book/out/`, which ignores itself.
10. **The browser is found at run time** (`CHROMIUM_PATH`, Playwright, `PATH`),
    its headless shell first: the full Chrome 153 starts and never prints.
    Checking a plan and writing the HTML need none, so `node --test` stays free
    of dependencies and checks every site's plan as a draft.

## Consequences

- Moving an event to another chapter is an edit to the plan; renaming an id is
  still forbidden (ADR-0010).
- A new event turns a site with a plan red until the plan places it. That is the
  purpose of rule 2.
- Not built yet: EPUB and Word, front matter such as a preface, links between
  volumes, the glossary appendix, and a minimum type size. The design's
  `manuscript.json` was left out, because one output does not need a shared
  middle step. `fsp`, `cristo`'s catalogue, and pages outside the shared keys need
  adapters.
- Print-shop requirements (colour profile, bleed, spine) have not been looked at.
- Another Chromium may break lines elsewhere. The numbers stay right, since they
  are read from the PDF being made.
