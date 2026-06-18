// web-ext-config.cjs — config for the web-ext CLI.
// Docs: https://extensionworkshop.com/documentation/develop/web-ext-command-reference/

module.exports = {
  // Don't bundle the plan file, dev tooling, or junk into the .zip
  ignoreFiles: [
    'web-ext-artifacts',
    '*.md',
    '.DS_Store',
    '.github',
    'web-ext-config.cjs',
    'package.json',
    'package-lock.json',
    'node_modules',
    'test',
    // Lint/format tooling — dev-only, never shipped. eslint.config.js is a
    // non-dotfile .js at the root, so it MUST be excluded explicitly or it
    // would be packaged and linted by web-ext.
    'eslint.config.js',
    '.prettierrc.json',
    '.prettierignore',
    '.stylelintrc.json',
    '.stylelintignore',
    '.editorconfig',
    '.git-blame-ignore-revs',
    '.husky',
    'amo-metadata.json', // AMO release metadata for `web-ext sign`, not extension code
    'LICENSE',
    'i-want-to-open-snug-boot.md', // plan file (already covered by *.md, listed for clarity)
    // Chrome-target artifacts (cross-browser seam) — never part of the Firefox package.
    // (The unpacked Chrome build lands in web-ext-artifacts/, already ignored.)
    'manifest.chrome.json',
    'scripts',
  ],
  build: {
    overwriteDest: true,
  },
  run: {
    // Useful for tailing background console + content script logs.
    browserConsole: true,
    // Pages that open with `web-ext run`.
    startUrl: ['about:debugging#/runtime/this-firefox'],
  },
  lint: {
    pretty: true,
    warningsAsErrors: false,
  },
};
