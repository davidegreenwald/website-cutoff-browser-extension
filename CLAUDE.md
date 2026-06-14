# Domain Visit Limiter — Firefox extension

MV3 Firefox extension. Tracks arrivals at configured domains per calendar day and redirects to a "limit reached" page past the daily limit. Refreshes and in-site clicks don't count — only re-arriving at a tracked domain does.

See @README.md for install (`web-ext` sign/run), the counting model, and the manual test matrix.

## Maintenance

- **At the end of each session, update this file with any notable changes.**

## Stack & entry points

- Vanilla JS ES modules. No build step, no dependencies — `npx web-ext` does lint/run/build/sign.
- Background entry: `background/background.js` (manifest `background.type: "module"` — event page, not a service worker).
- UI surfaces: `options/`, `popup/`, `blocked/`.

## Commands

- Lint: `npx --yes web-ext@latest lint` — expect `errors 0 / warnings 0 / notices 0`.
- Dev run (scratch profile, auto-reload): `npx --yes web-ext@latest run --browser-console`.
- Build unsigned zip: `npx --yes web-ext@latest build`.
- Sign (unlisted `.xpi`): see @README.md → Install A.

## Architecture gotchas

- **Two listeners, strict roles** (`background/background.js`): `webRequest.onBeforeRequest` is the BLOCKER and is read-only — it never writes the visit log or tab state. `webNavigation.onCommitted` is the SOLE WRITER. The split prevents double-counting on server-side redirects. Preserve it.
- **A "visit" = transition onto a tracked domain** — counted only when a tab goes from not-on-tracked to on-tracked. `background/tab-state.js` holds the per-tab current domain to detect that transition.
- **`_settings` is an in-memory cache** (`background/background.js`): hot listeners read it every navigation, kept fresh via `onSettingsChanged`. Read the cache, not `storage.local`, per request.
- **Three storage lifetimes**: `storage.local` = settings + visit log (persistent); `storage.session` = per-tab domain map (cleared on restart). On startup `backfillTabState` (`tab-state.js`) rebuilds session state from open tabs so existing tabs don't re-count on first interaction.
- **Day key is local wall-clock, derived at read time** (`visit-log.js:todayKey`) → DST-safe; counts reset at local midnight. The visit log stores ISO timestamps, filtered lazily per day.
- **Subdomain match** (`domain-match.js`): `hostname === domain || hostname.endsWith('.' + domain)`. `reddit.com` covers `www.`, `old.`, `m.`.

## Firefox-only — do not port to Chrome

Depends on `webRequestBlocking`, which Chrome MV3 restricts to enterprise-managed extensions; Firefox MV3 keeps it for all extensions. Chrome support is explicitly out of scope.

## Signing

Extension ID `domain-visit-limiter@local` (`manifest.json`) is a placeholder; it locks to your AMO account permanently on first sign. Bump `manifest.version` for every signed build.

<!-- At the end of each session, update this file with any notable changes. -->
