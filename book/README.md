# The book kit

How the Cronologia sites become a series of books: the structure, the page
template, the standard figures, and the prompts for the illustrations. It is a
**proposal under review**. It lives here for now and moves to a repository of
its own when the books do.

| File | What it is |
|---|---|
| `template.js` | Draws every page type, the 11 standard figures and the cover, from the sites' data: `node book/template.js --out DIR --pages 320`. It fails if a label runs off the page or the cover, or touches another. Needs the `playwright` package and the sibling checkouts. |
| `PROMPTS.md` | Ready-to-paste prompts for Gemini. Written by `images.js`. |

The compiler that makes a real book from a site is `template/scripts/book.js`
([ADR-0011](../adr/0011-books-are-compiled-from-a-plan.md)). It takes the approved figures over from here.

## The series

| | Volume (working title) | Sites | Events | Pages, estimated |
|---|---|---|---|---|
| I | Uma geração católica se divide | corcao, tfp, fsspx, cdv | 180 | 200 |
| II | A opção pelos pobres e a esquerda organizada | tl, celam, rcc, fsp, grupopuebla, partido | 199, and fsp | 250 |
| III | A tradição perene | perennialism, tariqa, marioferreirasantos, olavo | 184 | 200 |
| IV | O que a Igreja julgou | the nine Marian sites, and santos | 321 | 330 |
| · | Os Cavaleiros de Colombo | kofc | 57 | 110 |
| · | As relíquias de Cristo | cristo | 73 | not estimated |

The estimate takes 220 words an event, measured on the two draft chapters.

## The parts of a book

1. Title page, with one ornament (V1).
2. Copyright page: owner, ISBN, how AI was used, the source of the maps.
3. **Como ler este livro**: the marks for a date, a source and a Church act.
4. Contents.
5. **O livro numa página**: figure 1, the whole book on one line of time.
6. Parts. Each opens with a full-page illustration (P1, P2…).
7. Chapters. Each has the same skeleton:
   - an opener: illustration, number, title, one sentence, the dates inside;
   - the text, 1,800 to 3,000 words, with numbered notes;
   - one or two standard figures, only where the chapter needs them;
   - at most one document card: what it is, what it says, what is not known;
   - **O que não se sabe**: the open questions, in a short closing section;
   - the notes, with pages.
8. **Em quantas fontes se apoia**: figure 8.
9. Sources, people, index.

## The standard figures

| # | Figure | Answers | Data | In the compiler today |
|---|---|---|---|---|
| 1 | The book on one page | When does each chapter happen? | `book.json`, `events` | partly (`ribbon`) |
| 2 | Document card | What does this paper say, and what does it not? | written by hand | no |
| 3 | Ladder of judgement | Who judged, when, with what result? | `approvalLadder` | the site's drawing, not this one |
| 4 | Estimates | How many, according to whom? | `numbersChart` | the site's drawing, not this one |
| 5 | Divisions | Who left whom, and when? | `branchTimeline` | the site's drawing, not this one |
| 6 | Lineage | Who initiated or formed whom? | `lineage` | the site's drawing, not this one |
| 7 | Map | Where? | `placesMap`, `events[].place`, `places.json` | the site's drawing, not this one |
| 8 | Sources by decade | How well is this sourced? | `sourcing` | the site's drawing, not this one |
| 9 | Disputed date | Which dates are proposed, by whom? | `dateClaims` | no |
| 10 | Cases side by side | How do the cases compare? | several `approvalLadder` | no |
| 11 | People and events | Who was there? | `events[].figures` | no |

Rules for all of them:

- **Drawn by code from the data, never by an image model.** A generated chart can
  be wrong in ways nobody sees.
- Black ink only. Shape carries the meaning; grey is only for background.
- No type under 7.5 points. The text width is 4.5 inches.
- A title that asks or answers something, and a note saying what is left out.
- What is unverified is drawn hollow. It is never dropped.

## Amazon KDP: what the template follows

Checked on the KDP help pages in December 2026; check again before publishing.

- Trim 6 × 9 in, cream paper, black ink. Pages without bleed, so an illustration
  stays inside the margins.
- Inside margin 0.85 in. KDP asks for 0.625 in from 301 to 500 pages
  ([margins](https://kdp.amazon.com/en_US/help/topic/GVBQ3CMEQW3W2VL6)).
- Cover: one PDF with back, spine and front, 0.125 in of bleed, 300 dpi or more.
  Spine on cream paper: pages × 0.0025 in
  ([cover](https://kdp.amazon.com/en_US/help/topic/G201953020)).
- Kindle cover: a separate image, 2560 × 1600 px, tall.

Four of its rules shape the plan:

1. **Amazon.com.br does not sell KDP paperbacks**
   ([distribution](https://kdp.amazon.com/en_US/help/topic/G201834280)). In Brazil
   the book is a Kindle e-book, which the compiler does not make yet.
2. **KDP Select asks for digital exclusivity**
   ([terms](https://kdp.amazon.com/en_US/help/topic/GD9PMU58BV24QFZ7)). The sites
   are public, so book text kept in a public repository is a risk.
3. **In Brazil the 70% royalty needs KDP Select**; without it, 35%
   ([royalties](https://kdp.amazon.com/en_US/help/topic/G200634560)).
4. **AI-generated text, images and translations must be declared** to KDP
   ([content guidelines](https://kdp.amazon.com/en_US/help/topic/G200672390)).
