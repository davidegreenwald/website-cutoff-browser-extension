// css-class-contract.test.mjs — guards the ITCSS/BEM refactor's invariants so
// CSS↔JS drift can't land silently (rename a class in CSS but not in the JS
// that emits/reads it → styling or behavior breaks with no error).
//
// 1. Every class referenced in HTML (class="…") or emitted/queried by JS
//    (className / classList / charts.js `class:` attrs / querySelector('.x'))
//    must resolve to a rule in one of the stylesheets.
// 2. No stylesheet may select by id (#id) — classes only (project rule).
//
// Pure file reads, no DOM, no deps — runs under `node --test test/*.test.mjs`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

const CSS = [
  'styles/base.css',
  'options/options.css',
  'popup/popup.css',
  'blocked/blocked.css',
  'dashboard/dashboard.css',
];
const HTML = [
  'options/options.html',
  'popup/popup.html',
  'blocked/blocked.html',
  'dashboard/dashboard.html',
];
const JS = [
  'options/options.js',
  'popup/popup.js',
  'dashboard/dashboard.js',
  'dashboard/charts.js',
];

// Intentional BEM modifier classes that carry no CSS rule of their own — the
// element is fully styled by its block / sibling-modifier classes; the marker
// just records which column/series it belongs to.
const MARKERS = new Set([
  'chart--bar',
  'chart--heatmap',
  'site-table__cell--domain',
]);

const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

function definedClasses() {
  const set = new Set();
  for (const f of CSS) {
    for (const m of stripComments(read(f)).matchAll(/\.([a-zA-Z][\w-]*)/g))
      set.add(m[1]);
  }
  return set;
}

function usedClasses() {
  const set = new Set();
  const add = (str) =>
    str
      .trim()
      .split(/\s+/)
      .forEach((c) => {
        if (c) set.add(c);
      });

  for (const f of HTML) {
    for (const m of read(f).matchAll(/class="([^"]+)"/g)) add(m[1]);
  }
  for (const f of JS) {
    const js = read(f);
    // className = <expr>;  — every quoted literal in the RHS, so
    // `'a' + (cond ? ' b' : '')` contributes both `a` and `b`.
    for (const m of js.matchAll(/className\s*=\s*([^;]+);/g)) {
      for (const lit of m[1].matchAll(/'([^']*)'/g)) add(lit[1]);
    }
    // classList.add/remove/toggle('x')
    for (const m of js.matchAll(
      /classList\.(?:add|remove|toggle)\(\s*'([^']+)'/g,
    ))
      set.add(m[1]);
    // charts.js svgEl(tag, { class: 'a b' })
    for (const m of js.matchAll(/\bclass:\s*'([^']+)'/g)) add(m[1]);
    // querySelector('.x…') / querySelectorAll('.x[…]') — first class token
    for (const m of js.matchAll(
      /querySelector(?:All)?\(\s*'\.([a-zA-Z][\w-]*)/g,
    ))
      set.add(m[1]);
  }
  return set;
}

test('every class used in HTML/JS resolves to a CSS rule (no CSS↔JS drift)', () => {
  const defined = definedClasses();
  const missing = [...usedClasses()]
    .filter((c) => !defined.has(c) && !MARKERS.has(c))
    .sort();
  assert.deepEqual(
    missing,
    [],
    `used but undefined in CSS: ${missing.join(', ')}`,
  );
});

test('no stylesheet selects by id (#id) — classes only', () => {
  const offenders = [];
  for (const f of CSS) {
    stripComments(read(f))
      .split('\n')
      .forEach((line, i) => {
        const brace = line.indexOf('{');
        if (brace === -1) return; // not a selector line
        if (/#[a-zA-Z]/.test(line.slice(0, brace)))
          offenders.push(`${f}:${i + 1}  ${line.trim()}`);
      });
  }
  assert.deepEqual(
    offenders,
    [],
    `id selectors found:\n${offenders.join('\n')}`,
  );
});

// 3. Every id referenced by JS (getElementById('x') / querySelector('#x')) must
//    exist as id="x" in that page's HTML. CLAUDE.md elevates these id hooks to
//    critical JS↔HTML contracts; without this, a future HTML rename null-derefs
//    at runtime (caught only by manual testing). Same pure-file-read approach.
const ID_PAGES = [
  ['options/options.js', 'options/options.html'],
  ['popup/popup.js', 'popup/popup.html'],
  ['dashboard/dashboard.js', 'dashboard/dashboard.html'],
  ['blocked/blocked.js', 'blocked/blocked.html'],
];

function jsIdRefs(js) {
  const ids = new Set();
  for (const m of js.matchAll(/getElementById\(\s*'([^']+)'/g)) ids.add(m[1]);
  for (const m of js.matchAll(/querySelector(?:All)?\(\s*'#([\w-]+)/g))
    ids.add(m[1]);
  return ids;
}
function htmlIds(html) {
  const ids = new Set();
  for (const m of html.matchAll(/\bid="([^"]+)"/g)) ids.add(m[1]);
  return ids;
}

test('every id referenced by JS exists in its page HTML (no JS↔HTML id drift)', () => {
  const missing = [];
  for (const [jsPath, htmlPath] of ID_PAGES) {
    const ids = htmlIds(read(htmlPath));
    for (const id of jsIdRefs(read(jsPath)))
      if (!ids.has(id)) missing.push(`${jsPath} → #${id} (not in ${htmlPath})`);
  }
  assert.deepEqual(
    missing,
    [],
    `JS ids missing from HTML:\n${missing.join('\n')}`,
  );
});
