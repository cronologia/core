# ADR-0010: Permanent ids, and claims that carry their date and their evidence

- Status: accepted
- Date: 2026-12-26
- Tickets: core#156, #148, #149, #158, #163, #162, #147, #70

## Context

The sites are to become books. A book needs links the datasets could not
express: no event had an id, one site of 23 linked events to people, and no
reference had an author or a date of issue. The reviews also found statements
that were right when written and had gone out of date, and cited pages that still
answer and no longer say what we cite.

## Decision

Every field is optional. A dataset without them keeps validating, and its English
and Spanish pages stay byte-identical (ADR-0001).

| Field | Meaning |
|---|---|
| `events[].id`, `figures[].id` | permanent, kebab-case, unique in its list |
| `events[].figures` | ids of the people who took part; the form `fsspx` already had |
| `references[].author`, `issued`, `lang` | bibliography: author as printed, partial ISO date, language code |
| `references[].evidence` | a few words that must appear on the cited page |
| `dateClaims[].date`, `toDate` | a disputed date to the month or day, beside `year` and `to` |
| `asOf` | the day a present-tense statement was last checked |
| `sourcing` | draws how well each decade is sourced |

1. **An id is never changed.** `scripts/add-ids.js` writes the missing ones and
   leaves the rest alone. An id comes from the title, not the date, because dates
   get corrected. A title corrected later keeps its old id.
2. **People are linked by hand.** Matching surnames missed 38 of 268 figures and
   would confuse namesakes, so no script proposes the links.
3. **An old `asOf` warns and never fails.** The data was right when written, and
   a failure would block unrelated work. The weekly link check lists it too.
   `asOf` is refused where the page would not print it: the validator lists the
   exact records (`AS_OF_PRINTED`), not the sections that contain them.
4. **A missing evidence phrase is its own category**, never "dead". A page may
   need JavaScript or show a robot check. A PDF or an error is "could not be
   read", not "missing"; it has its own section and keeps the issue open, because
   an unread page is no all-clear. The copy the site links to is tested as well,
   and references that share an address each keep their own phrase.
5. **The sourcing figure counts and does not grade**, and its caption always says
   so. It is opt-in like every other renderer.
6. **The interface speaks Brazilian Portuguese** (owner's decision, core#70).
   A site's own translations follow its subject; the shared table does not vary.

## Consequences

- `figures[].dates` is now translatable when it holds a letter. A site with
  "b. 1973" and no translation fails its completeness test until it has one; that
  is the one change here that turns a site red.
- `fsp` and `glossary` have their own schema and compiler, and need an adapter.
- No check can tell whether a published id was edited later. Review has to.
