// eslint.config.js — flat config (ESLint 9+). Dev tooling only; excluded from the
// packaged extension via web-ext-config.cjs `ignoreFiles`.
//
// The `sourceType` split is deliberate and load-mechanism-accurate:
//   - background/** and dashboard/** load as ES MODULES
//       (manifest `background.type: "module"`; dashboard.html uses
//        <script type="module">). They use import/export.
//   - options/popup/blocked load as CLASSIC SCRIPTS (<script src>), so they are
//       parsed as `script` — flagging an accidental import/export that would
//       break at runtime.
//   - test/** runs under Node; web-ext-config.cjs is CommonJS.
//
// Prettier owns formatting; `eslint-config-prettier` (last) turns off any rule
// that would conflict.

import js from '@eslint/js';
import globals from 'globals';
import prettier from 'eslint-config-prettier';

export default [
  // node_modules and .git are ignored by default; add build artifacts.
  { ignores: ['web-ext-artifacts/'] },

  js.configs.recommended,

  // ES-module extension code: background + dashboard.
  {
    files: ['background/**/*.js', 'dashboard/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.webextensions },
    },
  },

  // Classic-script UI pages (loaded via <script src>, NOT type=module).
  {
    files: ['options/options.js', 'popup/popup.js', 'blocked/blocked.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
      globals: { ...globals.browser, ...globals.webextensions },
    },
  },

  // Node side: unit tests + helpers.
  {
    files: ['test/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node },
    },
  },

  // Node side: dev scripts (ES modules — screenshot generator + sample data).
  // These also contain page.evaluate() callbacks that run in the browser, so
  // browser + webextensions globals (document/window/chrome) are in scope too.
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.node,
        ...globals.browser,
        ...globals.webextensions,
      },
    },
  },

  // CommonJS config files.
  {
    files: ['web-ext-config.cjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
  },

  // Must come last: disables stylistic rules that would fight Prettier.
  prettier,
];
