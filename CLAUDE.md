# Domain Visit Limiter — Firefox extension

MV3 Firefox extension. Tracks arrivals at configured domains per calendar day and redirects to a "limit reached" page past the daily limit. Refreshes and in-site clicks don't count — only re-arriving at a tracked domain does. It also (optionally) tracks idle-aware active time per site and shows a statistics dashboard. All three add-on features are individually toggle-able and analytics-only (time never blocks).

See @README.md for install (`web-ext` sign/run), the counting model, the time-tracking model, and the manual test matrix.

## Maintenance

- **At the end of each session, update this file with any notable changes.**

## Stack & entry points

- Vanilla JS ES modules. No build step, no runtime dependencies — `npx web-ext` does lint/run/build/sign.
- Background entry: `background/background.js` (manifest `background.type: "module"` — event page, not a service worker).
- UI surfaces: `options/`, `popup/`, `blocked/`, `dashboard/`.
- `package.json` exists for **dev tooling only** (`node --test`); it is `type: module` and excluded from the packaged extension via `web-ext-config.cjs` `ignoreFiles` (along with `test/`). Source files are loaded by Firefox per the manifest, not by node.

## Commands

- Lint: `npx --yes web-ext@latest lint` — expect `errors 0 / warnings 0 / notices 0`.
- Test (pure helpers): `node --test test/*.test.mjs` — retention window, midnight split, analytics.
- Dev run (scratch profile, auto-reload): `npx --yes web-ext@latest run --browser-console`.
- Build unsigned zip: `npx --yes web-ext@latest build`.
- Sign (unlisted `.xpi`): see @README.md → Install A.

## Architecture gotchas

- **Block-vs-count split, strict roles** (`background/background.js`): `webRequest.onBeforeRequest` is the BLOCKER and is read-only — it never writes the visit log or tab state. `webNavigation.onCommitted` is the SOLE WRITER of the visit log. The split prevents double-counting on server-side redirects. Preserve it. **Time tracking must never write via the blocking listener** — it is a separate subsystem (see below).
- **A "visit" = transition onto a tracked domain** — counted only when a tab goes from not-on-tracked to on-tracked. `background/tab-state.js` holds the per-tab current domain to detect that transition.
- **Time tracking is its own state machine** (`background/time-tracker.js`): a single persisted "active session" (`storage.session` key `activeSession`) that accrues time only while a tracked domain is the active tab AND its window is focused AND idle state is `active`. It is the SOLE WRITER of the time log and never touches `visitLog`/`tabState`. Listeners: `tabs.onActivated/onUpdated(url-filtered)/onRemoved`, `windows.onFocusChanged`, `idle.onStateChanged`, and a 1-min `time-heartbeat` alarm. Key invariants: a single shared lock serializes all session mutations; `_activeTrackedDomain()` re-queries idle+focus+active-tab **live** every time (never trusts module state across an event-page wake); the focus listener is debounced to absorb the `WINDOW_ID_NONE→id` double-fire; idle-stop is trimmed back to when the user actually went idle; a credit spanning more than one heartbeat cycle is treated as a suspension/sleep gap and discarded (no phantom time on resume); the heartbeat alarm is created/cleared with `trackTime` so a disabled feature never wakes the page on a timer. **The pure decision logic lives in `background/time-util.js`** (`decideActiveDomain`, `creditableInterval`, `splitAcrossDays`) — no `browser`/DOM, unit-tested; keep new tracker logic there when it can be pure.
- **`_settings` is an in-memory cache** (`background/background.js`): hot listeners read it every navigation, kept fresh via `onSettingsChanged`. Read the cache, not `storage.local`, per request. The time tracker reads it via an injected getter (`initTimeTracker(() => _settings)`).
- **Feature flags live in `settings`** (`background/settings.js`): `trackTime`, `retainHistory`, `showDashboard` (+ `schemaVersion`). Defaults all true; coerced on read (never written from `loadSettings()` — that would loop through `onSettingsChanged`). Migration is read-time; the next options save persists `schemaVersion: 1`. Features are gated by **early-return inside listeners**, never by conditional listener registration (MV3 event pages must register listeners synchronously at top level so they re-bind on wake). **`options.js` spreads the full settings object** on load/save/onChanged — do not reduce it to `{sites}` or the flags get wiped. **Schema-migration convention:** when the settings or log shape changes structurally, bump `SCHEMA_VERSION` (`settings.js`) and add a migration step keyed on the stored version — `loadSettings()` only coerces/defaults fields at read time, it does not transform structure, and it must never write (a write loops via `onSettingsChanged`).
- **Storage lifetimes**: `storage.local` = settings + visit log + **time log** (persistent, rolling 30-day retention; `retainHistory:false` ⇒ today-only). `storage.session` = per-tab domain map + the active time session (cleared on restart). On startup `backfillTabState` (`tab-state.js`) rebuilds tab state; the tracker's `startup()` re-derives the active session from live state.
- **Day key is local wall-clock, derived at read time** (`visit-log.js:todayKey`) → DST-safe; counts reset at local midnight. The visit log stores ISO timestamps; the **time log stores per-day milliseconds** (rounded to seconds only at read time in `dashboard/analytics.js`). Both share `todayKey`/`isWithinRetention` from `visit-log.js`. Pure midnight-split logic lives in `background/time-util.js`.
- **Analytics are pure** (`dashboard/analytics.js`): `(logs, range, now) → value`, no `browser.*`/DOM, so they're unit-tested with fixtures. The dashboard reads `storage.local` directly + `storage.onChanged` (like options.js); it is **not** in `web_accessible_resources` (opened by the extension via `tabs.create`, not by web content).
- **Subdomain match** (`domain-match.js`): `hostname === domain || hostname.endsWith('.' + domain)`. `reddit.com` covers `www.`, `old.`, `m.`.

## Firefox-only — do not port to Chrome

Depends on `webRequestBlocking`, which Chrome MV3 restricts to enterprise-managed extensions; Firefox MV3 keeps it for all extensions. Chrome support is explicitly out of scope.

## Signing

Extension ID `domain-visit-limiter@local` (`manifest.json`) is a placeholder; it locks to your AMO account permanently on first sign. Bump `manifest.version` for every signed build.

<!-- At the end of each session, update this file with any notable changes. -->
