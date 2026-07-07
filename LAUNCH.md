# Launching Website Cutoff publicly (maintainer guide)

How to take this extension from a private build to **public listings** on the Firefox Add-ons store (AMO) and the Chrome Web Store, then keep it updated automatically.

**The model:** the *first* listing in each store is created by hand (both stores' APIs only automate *updates* to an existing listing). After that, every release is a single git tag — `.github/workflows/release.yml` builds, signs, and submits to **both** stores.

So launch day is: do the manual first submission in each store once, wire up the secrets, and you're done. Versions ≥ 0.4.1 ship themselves.

---

## At a glance

| Phase | Firefox (AMO) | Chrome (Web Store) |
|---|---|---|
| Account | Free Firefox account | $5 one-time developer fee |
| First listing | Manual upload, "On this site" | Manual upload, "Add new item" |
| Category | Privacy & Security | Productivity |
| Privacy policy | Not required (`data_collection_permissions: ["none"]`) | Not required (no data leaves the browser) |
| Source archive | Not required (plain JS, no build) | Not required |
| Locks on first submit | Extension ID → your AMO account | Extension ID → your CWS item |
| Secrets for automation | `AMO_SIGN_KEY`, `AMO_SIGN_SECRET` | `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN`, `CWS_EXTENSION_ID` |

---

## Step 0 — Prerequisites (do this first)

1. **Push the repo to GitHub.** The release automation runs as a GitHub Action and reads repo secrets, so the code must live in a GitHub repo you own. There is no `origin` remote yet:

   ```bash
   cd ~/picard/code/personal-code/website-cutoff-browser-extension
   git remote add origin git@github.com:<you>/website-cutoff-browser-extension.git
   git push -u origin main
   ```

2. **Confirm the extension ID is final.** `manifest.json` → `browser_specific_settings.gecko.id` is `website-cutoff@davidgreenwald.com`. **It locks to your AMO account permanently on the first sign** — change it now if you ever will. (Chrome assigns its own ID on first upload; nothing to set.)

3. **Sanity-check the package locally** (the same gate CI enforces):

   ```bash
   npm ci
   npm run lint
   npm test
   npx --yes web-ext@latest lint   # expect: errors 0 / warnings 0 / notices 0
   ```

---

## Store listing screenshots (both stores)

Both listings ask for screenshots. Generate them once — the same 1280×800 set
serves both stores (the UI is one codebase, and CWS + AMO both recommend
1280×800 / 1.6:1):

```bash
npm run package:chrome   # build the unpacked Chrome bundle first
npm run screenshots      # → store-assets/*.png  (5 images, exactly 1280×800)
```

`scripts/screenshots.mjs` (puppeteer-core, drives your installed Google Chrome)
loads the extension, seeds curated sample data, and captures the dashboard (×2),
blocked page, options, and popup. Override the browser with
`CHROME_PATH=…`. The set is `store-assets/01-dashboard-overview.png` …
`05-popup.png`; upload all five to each store. `store-assets/` is excluded from
the shipped package (`web-ext-config.cjs` `ignoreFiles`).

---

## Step 1 — Firefox: create the first AMO listing

1. **Account + API credentials.** Sign in at <https://addons.mozilla.org/>, then generate credentials at <https://addons.mozilla.org/developers/addon/api/key/> → you get a **JWT issuer** and **JWT secret**. Keep them private.

2. **Build the package:**

   ```bash
   npx --yes web-ext@latest build   # → web-ext-artifacts/website_cutoff-0.4.0.zip
   ```

3. **Submit by hand** at the [Developer Hub](https://addons.mozilla.org/developers/):
   - **Submit a New Add-on** → choose **"On this site"** (listed) → upload the `.zip`.
   - Set name, summary, and description. The store summary is pre-written in `amo-metadata.json` if you want to reuse it.
   - **Category:** Privacy & Security. **License:** MIT.
   - No privacy policy and no source archive required (see the table above).
   - Submit. This **locks the extension ID** to your account.

4. **Add the GitHub secrets** (repo → **Settings → Secrets and variables → Actions → New repository secret**):
   - `AMO_SIGN_KEY` = JWT issuer
   - `AMO_SIGN_SECRET` = JWT secret

Firefox is now ready for automated updates. AMO reviews asynchronously and distributes once approved.

---

## Step 2 — Chrome: create the first Web Store listing

1. **Developer account.** Register at the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole/) — a one-time **$5** fee.

2. **Build and zip the Chrome bundle:**

   ```bash
   npm run package:chrome
   (cd web-ext-artifacts/chrome && zip -r ../chrome.zip .)
   ```

3. **Submit by hand** in the dashboard:
   - **Add new item** → upload `chrome.zip`.
   - Fill in listing details, **category: Productivity**, and screenshots.
   - **Permission justifications.** CWS requires a justification for **every**
     declared permission (entered on the **Privacy practices** tab) — all four
     API permissions plus the host permission, not just the broad ones. The
     Chrome manifest declares `storage`, `webNavigation`, `alarms`, `idle`, and
     `<all_urls>`. Ready-to-paste:
     - *`<all_urls>` host permission*: "The user chooses which domains to limit at
       runtime, so the set of sites can't be enumerated in the manifest. The
       extension reads only the URL/hostname of the active navigation to match it
       against the user's own list. It makes no network requests and sends no data
       anywhere — all storage is local (`storage.local`/`storage.session`)."
     - *`webNavigation`*: "Detect when a tab arrives at one of the user's tracked
       domains, to count the visit and redirect once the daily limit is exceeded."
     - *`storage`*: "Stores all extension data locally on the device: the user's
       tracked-site list and per-site daily limits, the per-day visit counts and
       optional active-time totals (rolling 30-day window in `storage.local`), and
       the per-tab navigation state used to detect re-arrivals (`storage.session`,
       cleared on restart). Nothing is synced or sent anywhere."
     - *`alarms`*: "Two local timers, no network use. A daily alarm
       (`midnight-prune`) resets the per-day visit counts and prunes data past the
       30-day retention window at local midnight. A 1-minute alarm
       (`time-heartbeat`), active only while optional active-time tracking is on,
       checkpoints the current session so an evicted service worker doesn't lose
       in-progress time."
     - *`idle`*: "Pause optional active-time tracking when the OS reports the user
       is idle or the screen is locked. Analytics only; never blocks a site."
     - *Remote code*: "No. No remote code; plain JS bundled in the package."
   - No privacy policy required (no data leaves the browser). Submit. This
     **locks the extension ID**.
   - Copy the **item ID** from the dashboard URL — you need it as a secret below.

4. **Get API credentials.** Follow the [chrome-webstore-upload-keys guide](https://github.com/fregante/chrome-webstore-upload-keys) to obtain a **client ID**, **client secret**, and **refresh token**.

5. **Add the GitHub secrets** (same Actions secrets page):
   - `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN`
   - `CWS_EXTENSION_ID` = the item ID from the dashboard URL

> Until all four `CWS_*` secrets exist, the release workflow **skips** the Chrome step — so you can launch Firefox first and add Chrome later without breaking anything.

---

## Step 3 — Cutting releases after launch

> ⚠️ **First-launch gotcha:** you uploaded **0.4.0** by hand in Steps 1–2, so do **not** also push a `v0.4.0` tag — both stores reject a duplicate version number and the workflow would fail. The automated tag flow starts at the **next** version (0.4.1+).

Every release after the manual first listing is one tagged push:

```bash
# 1. Bump `version` to a NEW number in ALL THREE files (they must match):
#      manifest.json   manifest.chrome.json   package.json
# 2. Commit, then tag and push:
git commit -am "release: v0.4.1"
git tag v0.4.1
git push origin main --tags
```

The tag triggers `.github/workflows/release.yml`:

```
assert version lockstep + tag match
  → lint (eslint / stylelint / prettier) → web-ext lint → unit tests
  → web-ext build → web-ext sign --channel=listed   (Firefox / AMO)
  → npm run package:chrome → chrome-webstore-upload --auto-publish   (Chrome)
  → GitHub Release with both store packages attached
```

The workflow **asserts** that `manifest.json`, `manifest.chrome.json`, and `package.json` all carry the same version **and** that it matches the tag (`v<version>`) before building — a forgotten bump fails fast instead of shipping a mismatched release. Both stores then review asynchronously and distribute once approved.

---

## Secrets reference

| Secret | Store | Source |
|---|---|---|
| `AMO_SIGN_KEY` | Firefox | AMO API key page → JWT issuer |
| `AMO_SIGN_SECRET` | Firefox | AMO API key page → JWT secret |
| `CWS_CLIENT_ID` | Chrome | chrome-webstore-upload-keys |
| `CWS_CLIENT_SECRET` | Chrome | chrome-webstore-upload-keys |
| `CWS_REFRESH_TOKEN` | Chrome | chrome-webstore-upload-keys |
| `CWS_EXTENSION_ID` | Chrome | Web Store dashboard item URL |

---

## Private / unlisted build instead?

For a personal signed `.xpi` that isn't on the public store, skip all of the above and use the manual `web-ext sign --channel=unlisted` flow in [README → Install → A](README.md#a-permanent-install-via-self-signing-unlisted).
