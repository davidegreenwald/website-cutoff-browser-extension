# Website Cutoff — Firefox & Chrome extension

Tracks how many times you've arrived at a configured domain in a calendar day and redirects you to a "limit reached" page once you exceed your per-site limit.

Refreshes, in-site link clicks, and intra-domain navigation **don't** count. Only the act of going *back to* a site after leaving (closing the tab, switching to another site, or opening a new tab to that domain) increments the counter.

## Why

Reflexive site-revisits. The "I'll just quickly check..." loop. This extension makes the second or third visit visible enough that you choose not to make a fourth.

## Install

One codebase, both browsers — Firefox blocks with `webRequest`, Chrome redirects with `tabs.update()` (see [Firefox vs Chrome](#firefox-vs-chrome)).

### From the Firefox Add-ons store (recommended for Firefox)

Once the add-on is published on [addons.mozilla.org](https://addons.mozilla.org/) (AMO), install it like any other extension — search for it or open its listing and click **Add to Firefox**. Firefox keeps it updated automatically.

### From the Chrome Web Store (recommended for Chrome)

Once published on the [Chrome Web Store](https://chromewebstore.google.com/), open the listing and click **Add to Chrome**. Chrome keeps it updated automatically. **Requires Chrome 148+** (the code uses the native `browser.*` namespace).

> **Status:** the public store listings are set up by the maintainer (see [Publishing](#publishing-maintainer)). Until then, use one of the manual paths below.

The remaining paths are for development or private builds.

### A. Permanent install via self-signing (unlisted)

Mozilla offers free signing for "unlisted" (private) add-ons via [addons.mozilla.org](https://addons.mozilla.org/) (AMO). Produces a signed `.xpi` that installs permanently in any Firefox — handy for a personal build without going through the public store.

**One-time setup:**

1. **Sign in to AMO** at <https://addons.mozilla.org/> with a Firefox account (free).
2. **Generate API credentials** at <https://addons.mozilla.org/developers/addon/api/key/> → **Generate new credentials**. You will get a `JWT issuer` and `JWT secret`. Keep these private.
3. **Confirm the extension ID.** `manifest.json` uses an email-style ID (`website-cutoff@davidgreenwald.com`), which is a valid AMO ID. **The ID locks to your AMO account permanently on the first sign** — so confirm it before signing. Either an `@`-address or a brace-wrapped UUID works; pick one and don't change it afterward:

   ```json
   "browser_specific_settings": {
     "gecko": {
       "id": "website-cutoff@davidgreenwald.com",  // or e.g. "{6ba82fea-3fe0-4717-98c9-46d44486a574}"
       ...
     }
   }
   ```

4. **Install Node.js + npm** if missing (this repo uses `asdf`):

   ```bash
   asdf install nodejs lts
   ```

**Sign:**

```bash
cd ~/picard/code/personal-code/website-cutoff-browser-extension
npx --yes web-ext@latest sign \
  --api-key="<JWT issuer>"   \
  --api-secret="<JWT secret>" \
  --channel=unlisted
```

`--channel=unlisted` keeps the extension private (not searchable on AMO). Mozilla auto-reviews in 1–15 minutes; on success the signed package lands at `web-ext-artifacts/<name>-<version>.xpi`.

**Install the signed `.xpi`:**

- Open Firefox → drag the `.xpi` onto any Firefox window, **or**
- `about:addons` → gear icon → **Install Add-on From File…** → pick the `.xpi`.
- Click **Add** on the install prompt. Firefox will tell you the extension wants to *Access your data for all websites* — required because `webRequest` filters on user-chosen domains that the manifest can't enumerate upfront.

The extension now persists across restarts.

**Updates:** bump `version` in `manifest.json`, run `web-ext sign` again with the same API key + same extension ID, and install the new `.xpi` the same way. Each version must have a unique number.

**Optional — auto-updates:** to have Firefox check for new signed builds automatically (e.g., from a webserver you control), add an `update_url` under `browser_specific_settings.gecko` pointing to a JSON manifest. See [Mozilla's add-on updates docs](https://extensionworkshop.com/documentation/manage/updating-your-extension/). Skip this for personal use — just re-install the new `.xpi` when needed.

### B. Development workflow (no signing, scratch profile)

For iterating on the code, use a scratch profile with auto-reload:

```bash
cd ~/picard/code/personal-code/website-cutoff-browser-extension
npx --yes web-ext@latest run --browser-console
```

This opens a fresh Firefox profile, installs the unpacked extension, and reloads whenever you change a file. The profile is throwaway — settings and visit logs don't persist between runs.

Alternative — temporary load into your daily Firefox profile:

1. Open `about:debugging#/runtime/this-firefox`
2. Click **Load Temporary Add-on…**
3. Select `manifest.json` from this directory.

The extension stays loaded until you restart Firefox. Counts are stored in your daily profile, so they *do* persist within the session.

### C. Escape hatches (advanced)

- **Firefox Developer Edition / Nightly**: `about:config` → set `xpinstall.signatures.required` to `false` → install the unsigned `.zip` (rename to `.xpi`) via `about:addons`. The setting is ignored in release Firefox.
- **Firefox ESR + enterprise `policies.json`**: install unsigned `.xpi` via a [managed policy](https://mozilla.github.io/policy-templates/). Overkill for personal use.

### Chrome (development / unpacked)

Build the Chrome bundle, then load it unpacked:

```bash
npm run package:chrome   # → web-ext-artifacts/chrome/ (manifest.chrome.json becomes manifest.json)
```

In Chrome: `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `web-ext-artifacts/chrome/`. After changes, re-run the build and click the extension's **↻ reload**. Or run a scratch-profile Chromium with auto-reload:

```bash
npx --yes web-ext@latest run --target chromium --source-dir web-ext-artifacts/chrome
```

### Validate the package

Before signing or installing, run the checks (the same gate CI enforces — see
[CONTRIBUTING.md](CONTRIBUTING.md) for the full dev workflow):

```bash
npm ci                          # once: install dev tooling (eslint/prettier/stylelint)
npm run lint                    # eslint + stylelint + prettier --check
npm test                        # pure-helper unit tests
npx --yes web-ext@latest lint   # extension-safety lint
```

Expected: `errors 0 / warnings 0 / notices 0` from web-ext, and no JS/CSS/format errors.

To produce an unsigned `.zip` (for testing the package shape, not for installation):

```bash
npx --yes web-ext@latest build   # Firefox: web-ext-artifacts/<name>-<version>.zip
npm run package:chrome           # Chrome:  web-ext-artifacts/chrome/
```

## Publishing (maintainer)

This repo publishes to both stores' **listed** (public) channels. The first listing in each store is created by hand; every release after that is automated by `.github/workflows/release.yml` (one tag publishes to both).

### Firefox — addons.mozilla.org (AMO)

#### One-time setup

1. **AMO account + API credentials.** Sign in at <https://addons.mozilla.org/>, then generate credentials at <https://addons.mozilla.org/developers/addon/api/key/> → a `JWT issuer` and `JWT secret`. Keep them private.
2. **First submission, by hand.** AMO can only *automate updates* to an existing listing — the initial listing must be created manually:
   - `npx --yes web-ext@latest build` to produce `web-ext-artifacts/<name>-<version>.zip`.
   - At the [Developer Hub](https://addons.mozilla.org/developers/), **Submit a New Add-on** → choose **"On this site"** (listed) → upload the `.zip`.
   - Set name, summary, description, **category** (Privacy & Security), and **license** (MIT). No privacy policy is required — the manifest declares `data_collection_permissions: { required: ["none"] }` and no data leaves the browser. No source-code archive is required either (plain JS, no build step).
   - This locks the extension ID to your AMO account permanently.
3. **GitHub secrets.** In the repo: **Settings → Secrets and variables → Actions → New repository secret**:
   - `AMO_SIGN_KEY` = JWT issuer
   - `AMO_SIGN_SECRET` = JWT secret

### Chrome — Chrome Web Store

#### One-time setup

1. **Developer account.** Register at the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole/) — a one-time **$5** fee.
2. **First submission, by hand.** Like AMO, the store API only *updates* an existing listing:
   - `npm run package:chrome`, then zip it: `(cd web-ext-artifacts/chrome && zip -r ../chrome.zip .)`.
   - In the dashboard, **Add new item** → upload `chrome.zip` → set listing details, **category** (Productivity), and screenshots. No privacy policy is required (no data leaves the browser). This locks the extension ID.
3. **API credentials.** Follow the [chrome-webstore-upload-keys guide](https://github.com/fregante/chrome-webstore-upload-keys) to obtain a `client ID`, `client secret`, and `refresh token`.
4. **GitHub secrets** (Settings → Secrets and variables → Actions):
   - `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN`
   - `CWS_EXTENSION_ID` = the item ID from the dashboard URL

### Cutting a release

```bash
# 1. Bump `version` in manifest.json, manifest.chrome.json, AND package.json
#    (all three must match; both stores reject duplicate version numbers).
# 2. Commit, then tag and push the tag:
git tag v0.4.0
git push origin v0.4.0
```

The tag push triggers `release.yml`: lint + unit tests → `web-ext build` → `web-ext sign --channel=listed` (Firefox/AMO, via [`kewisch/action-web-ext`](https://github.com/kewisch/action-web-ext) + `amo-metadata.json`) → `npm run package:chrome` + `chrome-webstore-upload-cli upload --auto-publish` (Chrome, **skipped until the `CWS_*` secrets exist**) → a GitHub Release with both store packages attached. Both stores review asynchronously and distribute the update once approved.

> For a private/unlisted build instead of a store release, use the manual `web-ext sign --channel=unlisted` flow in [Install → A](#a-permanent-install-via-self-signing-unlisted).

## Configure

Open **Options** from the toolbar popup or `about:addons → Website Cutoff → Preferences`.

- **Add a site**: enter the domain (e.g. `reddit.com`) and a daily limit. Subdomains are matched automatically — `reddit.com` covers `www.reddit.com`, `old.reddit.com`, `m.reddit.com`.
- **Edit a limit**: change the number inline; saves after 300ms.
- **Remove a site**: the site stops being tracked, but today's count is preserved (re-adding the same day restores it).
- **Clear today's counts**: zeroes all counters for today without touching the site list.

### Visit Statistics

The **Visit Statistics** section in Options (subtitle: *"All statistics data is only stored locally."*) has three independent switches (all **on** by default):

- **Show statistics dashboard** — shows the **View statistics** links in the popup and Options. When off, the links are hidden (data is untouched).
- **Keep 30-day history & analytics** — retains visits and active time for a rolling 30 days to power the dashboard. When off, only today is kept (older data is pruned, matching the original behavior).
- **Track active time on these sites** — records how long each tracked site is the focused tab while you're active (not idle/locked). Requires the `idle` permission. When off, no time is recorded and no time-tracking listeners do work.

## How counting works

A "visit" is recorded when a tab transitions from **not being on a tracked domain** to **being on one**. Concretely:

| Action | Counted? |
|---|---|
| Open a new tab, go to `reddit.com` | ✅ +1 |
| On `reddit.com`, click a link to `/r/programming` | ❌ |
| Refresh `reddit.com` | ❌ |
| On `reddit.com`, click a link to `wikipedia.org` | ❌ (you left) |
| ...then navigate back to `reddit.com` in the same tab | ✅ +1 |
| Close the tab, open a new one, go to `reddit.com` | ✅ +1 |

Counts reset at **local midnight**. The blocked page tells you exactly how long until reset.

## How time tracking works

When **Track active time** is on, the extension accrues time for a tracked domain only while **all** of these hold: the domain is the **active tab**, its **window is focused**, and the OS reports you as **active** (not idle/locked). This measures attention, not tabs-left-open.

| Situation | Time accrues? |
|---|---|
| `reddit.com` is the focused active tab and you're typing/scrolling | ✅ |
| You switch to another tab or another app/window | ❌ (session ends) |
| You stop touching the keyboard/mouse for ~15s (idle) or lock the screen | ❌ (trimmed back to when you went idle) |
| `reddit.com` is open in a background tab | ❌ |

Mechanics: a single "active session" is checkpointed once a minute and on every focus/idle/tab change; sessions that cross local midnight are split across days; time is stored per-day as milliseconds and shown rounded in the dashboard. Time tracking is **analytics only** — it never blocks a site.

## Statistics dashboard

Open it from **View statistics** in the popup or Options (visible when **Show statistics dashboard** is on). It reads local data directly and live-updates as you browse. It shows, for a **Today / 7-day / 30-day** range:

- Summary cards: total visits and total active time, plus — on the **7-day / 30-day** ranges only — active days and busiest day. On **Today** those last two are trivial (one day), so only the two totals show and they widen to fill the row.
- **Visits per site** and **Active time per site** bar charts (sorted high-to-low).
- **Daily trend** line chart — all sites or one (selector), toggled between visits and active time. Has y-axis value labels with light gridlines and x-axis date labels for context.
- **Visits by hour** heatmap, labelled in 12-hour time (`12 a.m.`, `6 a.m.`, `12 p.m.`, `6 p.m.`).
- **Clear all history** — deletes all stored visits and active time; keeps your site list and limits.

Charts are hand-rolled inline SVG (no dependencies, CSP-safe) with a visually-hidden data table for screen readers, and follow the light/dark theme.

## Architecture

| Layer | File | Role |
|---|---|---|
| Manifest | `manifest.json` / `manifest.chrome.json` | MV3. Firefox: event-page background, `webRequestBlocking`. Chrome: service-worker background, no `webRequest`. Both: `<all_urls>`, `webNavigation`, `idle`, `alarms` |
| State | `background/settings.js` | Sites + limits + feature flags (`schemaVersion`) in `storage.local` |
| State | `background/visit-log.js` | ISO-timestamp arrays per domain in `storage.local`; rolling 30-day retention; shared `todayKey`/`isWithinRetention` |
| State | `background/time-log.js` | Active time as per-day **milliseconds** per domain in `storage.local`; rolling 30-day retention |
| State | `background/tab-state.js` | Per-tab "current domain" in `storage.session` |
| State | `background/storage-lock.js` | Per-storage-key write serialization (`withLock`) — prevents whole-object read-modify-write clobbering |
| Logic | `background/domain-match.js` | URL → tracked domain resolution (most-specific match) |
| Logic | `background/time-util.js` | Pure time helpers (midnight split); no browser deps (unit-tested) |
| Engine | `background/time-tracker.js` | Idle-aware active-session state machine; sole writer of the time log |
| Logic | `dashboard/analytics.js` | Pure aggregation over the visit + time logs (unit-tested) |
| Logic | `background/blocker.js` | Cross-browser blocker seam: Firefox `webRequest.onBeforeRequest`, Chrome `tabs.update()`; shared block decision |
| Listeners | `background/background.js` | `webNavigation.onCommitted` (count) + the blocker seam; service-worker cold-start guard; wires the time tracker and retention prune |
| UI | `options/` | Configure sites, limits, and feature toggles |
| UI | `blocked/` | The "limit reached" page |
| UI | `popup/` | Toolbar at-a-glance counts |
| UI | `dashboard/` | Statistics dashboard (charts) |
| Styles | `styles/base.css` | Shared ITCSS foundation (`@layer` tokens/reset/elements/objects/components/utilities); each page links it then a slim page sheet. Plain BEM classes; CSS never selects an id |

### Why two listeners?

- `webRequest.onBeforeRequest` can block but sees the *intent* URL (pre-redirect chain). We use it to decide whether to redirect to the blocked page.
- `webNavigation.onCommitted` cannot block but sees the *final committed* URL. We use it to record visits — only navigations that actually land somewhere count.

`onBeforeRequest` is **read-only**. `onCommitted` is the **sole writer** of the visit log. This prevents double-counting on server-side redirects and keeps the blocking path fast.

On **Chrome**, where blocking `webRequest` is unavailable, the blocker runs inside the same `onCommitted` handler via `background/blocker.js` (`tabs.update()`), still skipping the record for a blocked arrival so the counts match Firefox.

Time tracking is a **separate** subsystem: `background/time-tracker.js` listens to `tabs`, `windows.onFocusChanged`, `idle.onStateChanged`, and a 1-minute alarm, and is the **sole writer of the time log**. It never touches the visit log or the blocking path, so the block-vs-count split is preserved.

## Firefox vs Chrome

One codebase ships to both browsers. The only browser-specific surface is the **blocker** (`background/blocker.js`), chosen at startup from the loaded manifest:

| | Firefox | Chrome |
|---|---|---|
| Block mechanism | blocking `webRequest.onBeforeRequest` → redirect | `tabs.update()` redirect inside the `webNavigation.onCommitted` counter |
| When it fires | pre-commit (request cancelled) | post-commit (committed nav redirected — a brief flash) |
| Back button | at-limit URL never committed → Back skips it | at-limit URL is in history; Back returns to it once (the blocker exempts `forward_back` so it doesn't re-block in a loop) |
| Background | event page (`background.scripts`) | service worker (`background.service_worker`) |
| Manifest | `manifest.json` | `manifest.chrome.json` (built into `web-ext-artifacts/chrome/`) |
| Floor | `strict_min_version: 142` | `minimum_chrome_version: 148` (native `browser.*`) |

Chrome MV3 restricts `webRequestBlocking` to enterprise-managed extensions, so Chrome can't reuse the Firefox blocker. `tabs.update()` works identically on both and reproduces the same "refresh/in-site is free, only re-arrival counts" model via the shared per-tab transition check, so Firefox keeps its pre-commit (no-flash) blocker unchanged ([Mozilla MV3 update, May 2024](https://blog.mozilla.org/addons/2024/05/13/manifest-v3-updates-in-firefox/)).

## Test matrix

In `web-ext run`, with `example.com` added at limit 3:

1. Visit `https://example.com` in two new tabs → popup shows `2 / 3`.
2. Refresh, then click around within `example.com` → still `2 / 3`.
3. Navigate to `wikipedia.org`, then back to `example.com` → `3 / 3`.
4. Try `example.com` once more → redirects to blocked page. Top-left shows the **Website Cutoff** brand (icon + name); message reads *"You have already visited example.com 3 times today. Phew. Take a break."*; two bullets read *"Resets at midnight (Xh Ym)"* and *"Limit: 3 per day"*. There is **no** "go elsewhere" button (the page is a deliberate dead end); the only action is the **Update your limit settings** link, which opens Options.
5. Press browser **Back** on the blocked page → does **not** loop back to the blocked page. (Firefox cancels the at-limit URL pre-commit, so Back skips it entirely. Chrome commits it before redirecting, so Back returns to the site once — the blocker exempts Back/Forward navigations from re-blocking to break the bounce loop; arriving at the site *afresh* blocks again.)
6. Visit `m.example.com` → counted (subdomain matches); visit `example.org` → not counted.
7. Add/edit/remove in options → changes apply on next navigation (no reload).
8. Restart Firefox → visit log intact; open tabs do **not** re-count on first interaction.
9. With **Track active time** on, focus `example.com` for >1 min → dashboard "Active time per site" increases; the trend/bar charts render.
10. Switch to another window/app, or stop interacting for ~15s, or lock the screen → active time stops accruing.
11. Open the dashboard: on **Today** the Summary shows two wide cards (Total visits + Active time); switch to **7-day/30-day** → Active days and Busiest day cards return. **Visits by hour** labels read `12 a.m. / 6 a.m. / 12 p.m. / 6 p.m.`; **Daily trend** shows y-axis value labels with gridlines and x-axis date labels (check both light and dark themes).
12. Toggle **Show statistics dashboard** off → the **View statistics** links vanish from popup and Options.
13. Toggle **Track active time** off → any open session is flushed; the dashboard's time charts show a "tracking is off" placeholder; visit charts still render.
14. Toggle **Keep history** off → the dashboard limits to **Today** (7/30-day disabled) and older data is pruned.
15. Add/edit/remove a site after toggling features → the feature toggles **persist** (not reset).
16. **Clear all history** in the dashboard → charts empty; visit-count limiting still works.
17. Run `node --test test/*.test.mjs` → pure helpers (retention window, midnight split, analytics) pass.

## Private browsing

Tab IDs in private windows are isolated from normal windows. For the extension to operate in private windows you must enable **Run in Private Windows** in `about:addons → Website Cutoff → Permissions`. Counts in private windows are stored separately only insofar as the tab IDs differ; the visit log itself is global (same `storage.local`).

## Out of scope

`storage.sync` (cross-device) · time-of-day windows · time-based blocking (active-time is analytics-only) · weekly/monthly limits · pin/password override · hour-of-day for active time (stored per day) · import/export · i18n · mobile browser UX · Chrome &lt; 148 (native `browser.*` floor).

## References

- [Manifest V3 Migration Guide](https://extensionworkshop.com/documentation/develop/manifest-v3-migration-guide/)
- [Manifest V3 Updates in Firefox (Mozilla blog, May 2024)](https://blog.mozilla.org/addons/2024/05/13/manifest-v3-updates-in-firefox/)
- [`webRequest.onBeforeRequest` — MDN](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/webRequest/onBeforeRequest)
- [`webNavigation.onCommitted` — MDN](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/webNavigation/onCommitted)
- [`storage.session` — MDN](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/session)
- [Match patterns — MDN](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Match_patterns)
- [web-ext command reference](https://extensionworkshop.com/documentation/develop/web-ext-command-reference/)

## Contributing & license

- Bugs, features, and PRs: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).
- Security reports: see [SECURITY.md](SECURITY.md) — please report privately.
- Licensed under the [MIT License](LICENSE).
