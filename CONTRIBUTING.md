# Contributing

Thanks for your interest in Website Cutoff. It's a small, vanilla-JS
Firefox MV3 extension with **no build step and no runtime dependencies** —
`npx web-ext` handles lint, run, and build.

## Local development

Requires Node.js (see `engines` in `package.json`) for the **dev tooling only**;
Firefox loads the source directly per the manifest. The extension still ships
with **no build step and no runtime dependencies** — ESLint, Prettier, and
stylelint are dev-only and excluded from the packaged `.zip`.

```bash
# One-time: install dev tooling + the husky pre-commit hook:
npm ci

# Run in a scratch profile with auto-reload + background console:
npx --yes web-ext@latest run --browser-console

# Lint + format (a pre-commit hook also auto-fixes staged files via lint-staged):
npm run lint:js        # eslint — code quality
npm run lint:css       # stylelint — CSS (BEM + @layer)
npm run format         # prettier --write   (check-only: npm run format:check)
npm run lint           # all three: eslint + stylelint + prettier --check

# Extension-safety lint — must be clean before a PR (errors 0 / warnings 0 / notices 0):
npx --yes web-ext@latest lint --warnings-as-errors

# Unit + integration tests (analytics, logs & retention, midnight split, domain
# matching, visit-transition/forward_back decision, blocker decision, settings
# migration, display/chart math, CSS<->JS class contract, and the time-tracker
# integration suite):
npm test
```

See the [README](README.md) for the counting model, time-tracking model, and
the manual test matrix.

## Before opening a pull request

- `npm run lint` is clean (eslint + stylelint + prettier `--check`). The husky
  pre-commit hook runs these on staged files, so a clean commit is usually a
  clean PR.
- `web-ext lint --warnings-as-errors` is clean.
- `npm test` passes.
- New pure logic lives in a `*-util.js` module with unit tests where practical.
- If you changed behavior, walk the relevant rows of the README **Test matrix**.
- Do **not** bump `version` in `manifest.json` for a feature PR — releases and
  version bumps are handled by the maintainer (see README → Publishing).

## Scope

This extension is **cross-browser** (Firefox + Chrome) from one codebase —
Firefox blocks with `webRequest`, Chrome redirects with `tabs.update()` (see the
README's "Firefox vs Chrome" section). Items under the README's "Out of scope"
list are not accepted. If you want to propose a new feature, open an issue first
so we can agree on scope.

## Reporting bugs / security issues

- Functional bugs: open a GitHub issue using the bug-report template.
- Security vulnerabilities: **do not** open a public issue — see [SECURITY.md](SECURITY.md).
