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
  ],
  build: {
    overwriteDest: true,
  },
  run: {
    // Useful for tailing background console + content script logs.
    browserConsole: true,
    // Pages that open with `web-ext run`.
    startUrl: [
      'about:debugging#/runtime/this-firefox',
    ],
  },
  lint: {
    pretty: true,
    warningsAsErrors: false,
  },
};
