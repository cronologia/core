#!/usr/bin/env node
'use strict';
/*
 * The book's illustrations: one list, from which PROMPTS.md is written.
 *   node book/images.js
 * Edit the style or a scene here, never in PROMPTS.md: every prompt repeats
 * the style word for word, which is what keeps forty images looking alike.
 */
const fs = require('fs');
const path = require('path');

const INK = 'Style: a contemporary linocut print, hand-carved, in solid black ink on plain white paper. Bold simple shapes, visible gouge marks, strong light from one side, large areas of untouched white. Shading comes only from carved lines, with no grey wash. The mood is quiet, sober and attentive, like the illustration of a serious history book.';
const COLOUR = (hex, name) => `Style: a contemporary linocut print, hand-carved, in two inks only: black, and ${name} (${hex}), printed on cream paper (${'#f3ecdc'}). Bold simple shapes, visible gouge marks, large calm areas of bare cream paper reaching all four edges. The mood is quiet, sober and attentive, like the cover of a serious history book.`;
const RULES = 'The scene is empty of people and contains only the objects described. Every paper, page, sign and wall is blank, so the picture holds no letters, numbers or symbols of any organization. It is plainly an illustration, not a photograph.';

const FORMAT = {
  K: { ratio: '5:4', size: '2K', min: '1440 × 1152', use: 'cover art' },
  P: { ratio: '3:4', size: '2K', min: '1350 × 1800', use: 'part opener' },
  C: { ratio: '3:2', size: '2K', min: '1350 × 900', use: 'chapter opener' },
  V: { ratio: '1:1', size: '1K', min: '420 × 420', use: 'title-page ornament' },
};

const COVERS = [
  ['K1', 'Volume I, Uma geração católica se divide', '#6e1f2c', 'dark wine red', 'A single old tree seen whole, in winter, its one thick trunk dividing low down into four heavy limbs that grow apart from each other. The trunk is black; one limb is wine red. The tree is centred, with bare paper around it.'],
  ['K2', 'Volume II, A opção pelos pobres e a esquerda organizada', '#9a4a12', 'burnt orange', 'A long rough wooden table outdoors, seen slightly from above, with empty stools on both sides. On it lie an open book with blank pages, a loaf of bread, a lit oil lamp and a stack of blank leaflets. The lamplight is burnt orange.'],
  ['K3', 'Volume III, A tradição perene', '#1d5c4d', 'deep green', 'Seven small oil lamps in a row on a stone ledge, receding into the distance, each lit from the one before it. The nearest flame is large and the farthest is a point of light. The flames are deep green.'],
  ['K4', 'Volume IV, O que a Igreja julgou', '#27457f', 'dark blue', 'An old two-pan balance standing on a desk, in perfect equilibrium. One pan holds a folded letter closed with a wax seal; the other holds a small oak branch with a few leaves. The wax seal and the leaves are dark blue.'],
  ['K5', 'Os Cavaleiros de Colombo', '#7a5b12', 'dark ochre', 'A flight of worn stone steps leading down to a half-open wooden basement door of a nineteenth-century brick church. A lantern stands on the lowest step and warm ochre light comes through the gap of the door.'],
  ['K6', 'As relíquias de Cristo', '#4b2e6b', 'dark purple', 'A tall old wooden cabinet for relics, with its two carved doors closed and a small key in the lock, standing on a plain altar cloth. The cloth is dark purple. The doors are plain wood without pictures.'],
];

const INSIDE = {
  'Fátima': { id: 'fatima', images: [
    ['V1', 'ornament', 'A small sprig of holm oak with five leathery leaves and two acorns, isolated in the middle of the page.'],
    ['P1', 'Parte I, Antes e durante', 'Dry limestone pasture in central Portugal in early summer: low walls of loose stones, a few stunted holm oaks no taller than a person, a cart track, a wide white sky that takes the upper half of the picture.'],
    ['P2', 'Parte II, Do relato ao juízo', 'A long plain committee table in a high room, seen from one end, with several empty wooden chairs along both sides and a neat pile of blank sheets before each chair. Light falls from one tall window on the left.'],
    ['P3', 'Parte III, Papas, segredo e santos', 'A vast paved open space at night, almost empty, with hundreds of small candle flames left standing on the ground, thinning out toward a dark horizon.'],
    ['C1', 'Uma paróquia sem bispo', 'An empty high-backed bishop’s chair of carved wood on three steps, partly covered by a dust sheet, in a bare stone apse. A cobweb crosses one arm.'],
    ['C2', 'Seis meses em 1917', 'A flock of about a dozen sheep grazing by a small holm oak in a stony field. Three shepherds’ sticks and one cloth lunch bag lean against a loose stone wall. Nobody is there.'],
    ['C3', 'Uma capela e uma bomba', 'A very small whitewashed rural chapel standing alone, with a jagged hole in its tiled roof. Broken tiles lie on the ground beside the intact door.'],
    ['C4', 'O juízo do bispo', 'A desk seen from above: a thick bundle of papers tied with tape, a steel-nib pen, an inkwell, a stick of sealing wax and a brass seal lying on its side.'],
    ['C5', 'O que Lúcia escreveu depois', 'A closed school exercise book on a narrow table under a small convent window with bars. Beside it are an inkwell and a pen. The shadow of the bars falls across the cover.'],
    ['C6', 'Os papas e Fátima', 'An ornate small gold crown of goldsmith’s work resting on a plain cushion inside an open travelling case.'],
    ['C7', 'O segredo publicado', 'One sealed envelope lying in an open wooden box, with a small key beside it, on a bare shelf of an archive among closed boxes.'],
    ['C8', 'Duas curas e dois santos', 'Two small identical oil lamps burning side by side on a windowsill, with a dark hillside outside.'],
  ] },
  'Os Cavaleiros de Colombo': { id: 'kofc', images: [
    ['V1', 'ornament', 'A small nineteenth-century oil lantern with a wire handle, isolated in the middle of the page.'],
    ['P1', 'Parte I, A fundação', 'A street of brick houses and a brick church in a New England port city in winter, about 1880, with gas lamps, bare trees and ship masts at the end of the street.'],
    ['P2', 'Parte II, O juramento forjado', 'A hand-operated printing press in a dark workshop, with a tall stack of freshly printed sheets, all of them blank on the visible side, and a few sheets drifting to the floor.'],
    ['P3', 'Parte III, Entre duas guerras', 'A railway platform about 1920, empty, with a kit bag, a folded newspaper with blank pages and a travelling trunk. The track runs straight to the horizon.'],
    ['P4', 'Parte IV, Depois', 'A parish hall seen from the door in the evening: rows of empty folding chairs, a small stage with a closed curtain, one light left on.'],
    ['C1', 'Um porão em New Haven', 'The inside of a low church basement with brick piers. A few plain chairs stand in a loose circle around one lantern on the floor.'],
    ['C2', 'Uma eleição na Pensilvânia', 'A wooden ballot box with a brass lock on a table by a window. Outside, blank handbills blow along the street.'],
    ['C3', 'No banco dos réus', 'An empty courtroom about 1914, seen from the public benches: the wooden dock with its low gate open, a judge’s bench, a gavel, a glass of water.'],
    ['C4', 'As cabanas da guerra', 'A long wooden recreation hut in a muddy army camp at dusk, with light in all its windows. Tin mugs are lined up on the sill and a pair of muddy boots stands by the door.'],
    ['C5', 'A década do Klan', 'A small-town church at night with its doors shut and one window broken. A single porch light burns across the empty street.'],
    ['C6', 'México', 'The heavy carved wooden doors of a Mexican colonial church, closed with a chain and padlock. Dry flowers have been left on the step.'],
    ['C7', 'Um candidato católico', 'A large 1920s carbon microphone on a stand, on a speakers’ platform hung with plain bunting. A brown derby hat lies on the empty chair behind it.'],
    ['C8', 'Quem ficava de fora', 'A row of coat hooks inside a clubhouse hall, every hook holding a hat except the last one. Through the glass of the closed door, one hat rests on the step outside.'],
    ['C9', 'Sob Deus', 'An empty American classroom about 1954: rows of wooden desks, a clean blackboard, a bare flagpole in the corner, morning light on the floor.'],
    ['C10', 'A causa do fundador', 'A thick dossier tied with ribbon on a reading desk in an archive, next to a priest’s folded stole and a pair of round spectacles.'],
    ['C11', 'A Ordem desde 1982', 'A set of heavy ledgers and a modern office telephone on a wide desk by a high window. Far below are the roofs of a city.'],
  ] },
};

const block = (id, use, title, f, file, prompt) => `#### ${id} · ${title}

\`${file}\` · ${use} · ratio **${f.ratio}** · size **${f.size}** · at least ${f.min} px

\`\`\`text
${prompt}
\`\`\`
`;
const compose = (f, style, scene) => `Create one ${f.use === 'title-page ornament' ? 'small ornament' : 'illustration'}, aspect ratio ${f.ratio}. Use the attached image only as the reference for the carving style, not for its content.\n\n${scene}\n\n${style}\n\n${RULES}`;

const anchorScene = 'A closed book, an unlit candle in a holder and a folded letter on a plain wooden table by a window, morning light from the left.';
const out = [`<!-- Written by book/images.js. Edit that file, then run it. -->
# Image prompts for Gemini (Nano Banana 3)

${COVERS.length + Object.values(INSIDE).reduce((n, b) => n + b.images.length, 0)} finished prompts: six covers, and the openers of the two books that already
have a chapter plan. The codes (K4, P1, C2…) are the ones printed in the slots
of the template PDF.

## How to work

1. **Make the style reference first** (S0 below). Ask for four versions and choose
   one. Every other image depends on this choice.
2. **Attach S0 to every other prompt.** That, and the style words repeated in each
   prompt, keep forty images looking like one hand.
3. **One new chat per image.** In a long chat the objects of one picture leak into
   the next.
4. **Set the ratio and the size** in the tool as well as in the prompt.
5. **To correct, change one thing at a time:** “Keep everything exactly the same.
   Remove the window.”
6. **Check each image** against the list at the end, then save it with the given
   file name.

## What not to make with an image generator

- **Charts, maps, timelines, tables and family trees.** The generator draws a bar
  or a border that looks right and is wrong, and the reader cannot tell. The
  template draws all of them from the data, exactly.
- **Real people**, alive or dead, and **historical scenes** with people in them. A
  reader takes them for documents. For portraits use real photographs with a
  known licence.
- **Apparitions, miracles, or what is inside a reliquary.** The books do not say
  whether these things happened, so no picture may say it either.
- **Emblems and party symbols:** the Knights’ emblem, the PT star, coats of arms.
  They are protected, and a generated one is always slightly wrong.
- **Text.** Titles are set in the template, in the book’s own typeface.

## S0 · Style reference

Ratio **3:2** · size **2K** · no attachment

\`\`\`text
Create one illustration, aspect ratio 3:2.

${anchorScene}

${INK}

${RULES}
\`\`\`
`, '## Covers\n\nThe cream of the paper is the same as the panel of the cover, so the picture has\nno visible edge.\n'];
for (const [id, title, hex, name, scene] of COVERS) out.push(block(id, 'cover art', title, FORMAT.K, `capa-${id.toLowerCase()}.png`, compose(FORMAT.K, COLOUR(hex, name), scene)));
for (const [book, { id: bookId, images }] of Object.entries(INSIDE)) {
  out.push(`## ${book}\n`);
  for (const [id, title, scene] of images) { const f = FORMAT[id[0]]; out.push(block(id, f.use, title, f, `${bookId}-${id.toLowerCase()}.png`, compose(f, INK, scene))); }
}
const f = FORMAT.C;
out.push(`## For any other chapter

Choose **one place or one to four objects** that the chapter really mentions, and
say where the light comes from. Do not illustrate the event itself.

\`\`\`text
${compose(f, INK, '[One place or a few objects from the chapter, the year or period, and the light. Two or three sentences.]')}
\`\`\`

## To explore the look of the figures

This makes ideas, not figures for the book. Attach a page of the template PDF. If
you like something, send me the image and I will draw it in code from the data.

\`\`\`text
Here is one page of a history book with a data figure in black ink. Show four alternative graphic designs for the same figure in a two-by-two grid. Keep the same information, the same order and black ink only. Vary the line weights, the marks and the spacing. Use a simple serif typeface with labels of at least 8 points on a 6 by 9 inch page. Avoid decoration that carries no information.
\`\`\`

## Check every image

- [ ] No person, face or hand, and no figure in the shadows, clouds or stains.
- [ ] No letters or numbers, including on book spines and walls.
- [ ] No emblem, flag or party symbol.
- [ ] Openers: pure black and white. Print one on paper: greys turn to dots.
- [ ] Objects fit the period: no modern lamp in 1882.
- [ ] At least the size given above, and sharp at 100%.
- [ ] It does not suggest that something disputed is true.
`);
fs.writeFileSync(path.join(__dirname, 'PROMPTS.md'), out.join('\n'));
console.log(`PROMPTS.md: ${out.join('\n').match(/^####/gm).length} prompts`);
