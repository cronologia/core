'use strict';
/* The interface speaks Brazilian Portuguese (core#70, the owner's decision). The
 * table drifted between the two variants because nothing stated which it was. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { UI } = require('../build.js');

// European forms, each with the Brazilian one to use instead.
const EUROPEAN = [
  [/\bregist(?:o|os|a|am|ad[oa]s?)\b/i, 'registro, registra, registrado'], [/\bfactos?\b/i, 'fato'],
  [/\bA mostrar\b/, 'Mostrando'], [/\bsaltar para\b/i, 'ir a'], [/\bpelo que\b/i, 'de modo que'],
  [/\bveredicto\b/i, 'veredito'], [/\bbase de dados\b/i, 'banco de dados'], [/\bacadémic|\beconómic|\bcanónic/i, 'acadêmico'],
  [/\bcontact[oa]|\bact(?:o|ual|ividade)\b|\bdirecç|\bacç/i, 'contato, ato, atual, ação'], [/\becrã|\butilizador|\bficheiro|\bequipa\b/i, 'tela, usuário, arquivo, equipe'],
  [/«|»/, 'aspas curvas'],
];

test('the Portuguese interface is Brazilian', () => {
  const found = [];
  const walk = (v, at) => {
    if (typeof v === 'function' || typeof v === 'string') {
      for (const [re, use] of EUROPEAN) if (re.test(String(v))) found.push(`${at}: ${re} -> ${use}`);
    } else if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], `${at}.${k}`);
  };
  walk(UI.pt, 'UI.pt');
  assert.deepEqual(found, []);
  assert.match(UI.pt.spineIntro, /registro se distribui/);
});
