# Domain Visit Limiter — Firefox extension

Tracks how many times you've **arrived at** a configured domain in a calendar day and redirects you to a calm "limit reached" page once you exceed your per-site limit.

Refreshes, in-site link clicks, and intra-domain navigation **don't** count. Only the act of going *back to* a site after leaving (closing the tab, switching to another site, or opening a fresh tab to that domain) increments the counter.

## Why

Reflexive site-revisits. The "I'll just quickly check..." loop. This extension makes the second or third visit visible enough that you choose not to make a fourth.

## Install

Firefox release builds reject unsigned extensions for permanent install. Three paths, in order of recommended-ness.

### A. Permanent install via self-signing (recommended)

Mozilla offers free signing for "unlisted" (private) add-ons via [addons.mozilla.org](https://addons.mozilla.org/) (AMO). Produces a signed `.xpi` that installs permanently in any Firefox.

**One-time setup:**

1. **Sign in to AMO** at <https://addons.mozilla.org/> with a Firefox account (free).
2. **Generate API credentials** at <https://addons.mozilla.org/developers/addon/api/key/> → **Generate new credentials**. You will get a `JWT issuer` and `JWT secret`. Keep these private.
3. **Change the extension ID to one you control.** The current ID `domain-visit-limiter@local` is a placeholder. Once you sign, the ID locks to your AMO account forever — pick something durable, conventionally an `@`-address at a domain you own:

   ```json
   "browser_specific_settings": {
     "gecko": {
       "id": "visit-limiter@yourdomain.com",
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
cd ~/picard/code/personal-code/firefox-visit-limiter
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
cd ~/picard/code/personal-code/firefox-visit-limiter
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

### Validate the package

Before signing or installing, run the linter:

```bash
npx --yes web-ext@latest lint
```

Expected: `errors 0 / warnings 0 / notices 0`.

To produce an unsigned `.zip` (for testing the package shape, not for installation):

```bash
npx --yes web-ext@latest build
# → web-ext-artifacts/<name>-<version>.zip
```

## Configure

Open **Options** from the toolbar popup or `about:addons → Visit Limiter → Preferences`.

- **Add a site**: enter the domain (e.g. `reddit.com`) and a daily limit. Subdomains are matched automatically — `reddit.com` covers `www.reddit.com`, `old.reddit.com`, `m.reddit.com`.
- **Edit a limit**: change the number inline; saves after 300ms.
- **Remove a site**: the site stops being tracked, but today's count is preserved (re-adding the same day restores it).
- **Clear today's counts**: zeroes all counters for today without touching the site list.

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

## Architecture

| Layer | File | Role |
|---|---|---|
| Manifest | `manifest.json` | MV3, event-page background, `<all_urls>` host permission, `webRequestBlocking` |
| State | `background/settings.js` | Sites + limits in `storage.local` |
| State | `background/visit-log.js` | ISO-timestamp arrays per domain in `storage.local`; lazy day-filtering |
| State | `background/tab-state.js` | Per-tab "current domain" in `storage.session` |
| Logic | `background/domain-match.js` | URL → tracked domain resolution |
| Listeners | `background/background.js` | Two listeners: `webRequest.onBeforeRequest` (block) + `webNavigation.onCommitted` (count) |
| UI | `options/` | Configure sites and limits |
| UI | `blocked/` | The "limit reached" page |
| UI | `popup/` | Toolbar at-a-glance counts |

### Why two listeners?

- `webRequest.onBeforeRequest` can block but sees the *intent* URL (pre-redirect chain). We use it to decide whether to redirect to the blocked page.
- `webNavigation.onCommitted` cannot block but sees the *final committed* URL. We use it to record visits — only navigations that actually land somewhere count.

`onBeforeRequest` is **read-only**. `onCommitted` is the **sole writer**. This prevents double-counting on server-side redirects and keeps the blocking path fast.

## Firefox vs Chrome

This extension is **Firefox-only**. It depends on `webRequestBlocking`, which Chrome MV3 restricts to enterprise-managed extensions. Firefox MV3 explicitly keeps it for all extensions ([Mozilla MV3 update, May 2024](https://blog.mozilla.org/addons/2024/05/13/manifest-v3-updates-in-firefox/)).

## Test matrix

In `web-ext run`, with `example.com` added at limit 3:

1. Visit `https://example.com` in two new tabs → popup shows `2 / 3`.
2. Refresh, then click around within `example.com` → still `2 / 3`.
3. Navigate to `wikipedia.org`, then back to `example.com` → `3 / 3`.
4. Try `example.com` once more → redirects to blocked page; message reads *"You have already visited example.com 3 times today. Check again tomorrow."* with reset countdown.
5. Press browser **Back** on the blocked page → does **not** loop back to blocked page.
6. Visit `m.example.com` → counted (subdomain matches); visit `example.org` → not counted.
7. Add/edit/remove in options → changes apply on next navigation (no reload).
8. Restart Firefox → visit log intact; open tabs do **not** re-count on first interaction.

## Private browsing

Tab IDs in private windows are isolated from normal windows. For the extension to operate in private windows you must enable **Run in Private Windows** in `about:addons → Visit Limiter → Permissions`. Counts in private windows are stored separately only insofar as the tab IDs differ; the visit log itself is global (same `storage.local`).

## Out of scope (v1)

Chrome compatibility · `storage.sync` (cross-device) · time-of-day windows · per-tab time tracking · weekly/monthly limits · pin/password override · analytics · statistics dashboard · import/export · i18n · mobile Firefox UX.

## References

- [Manifest V3 Migration Guide](https://extensionworkshop.com/documentation/develop/manifest-v3-migration-guide/)
- [Manifest V3 Updates in Firefox (Mozilla blog, May 2024)](https://blog.mozilla.org/addons/2024/05/13/manifest-v3-updates-in-firefox/)
- [`webRequest.onBeforeRequest` — MDN](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/webRequest/onBeforeRequest)
- [`webNavigation.onCommitted` — MDN](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/webNavigation/onCommitted)
- [`storage.session` — MDN](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/session)
- [Match patterns — MDN](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Match_patterns)
- [web-ext command reference](https://extensionworkshop.com/documentation/develop/web-ext-command-reference/)
