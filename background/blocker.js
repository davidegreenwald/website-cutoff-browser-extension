// blocker.js — the cross-browser BLOCKER seam.
//
// One codebase, two interception mechanisms, chosen once at startup from the
// loaded manifest's capabilities:
//
//   • Firefox — MV3 keeps blocking webRequest. Cancel an at-limit navigation
//     pre-commit via webRequest.onBeforeRequest → { redirectUrl }. No flash.
//   • Chrome — MV3 forbids blocking webRequest. Redirect the *committed*
//     navigation via tabs.update() from inside the onCommitted counter. Brief
//     flash of the real page; reuses the same per-tab transition logic.
//
// The block DECISION (decideBlock) is identical on both paths; only the
// interception MECHANISM differs. background.js stays mechanism-agnostic: it
// calls initBlocker() once and interceptNavigation() from the counter (a
// no-op on the Firefox path, since blocked navigations never reach it there).

import { resolveTrackedDomain, isExtensionUrl } from './domain-match.js';
import { getTabDomain } from './tab-state.js';
import { todayCount } from './visit-log.js';

// 'webRequest' (Firefox) | 'tabsUpdate' (Chrome). Set in initBlocker().
let _mode = 'tabsUpdate';
let _getSettings = () => ({ sites: [] });
let _ensureReady = async () => {};

// Capability probe. Blocking webRequest is Firefox-only in MV3: the Chrome
// manifest omits the webRequest / webRequestBlocking permissions, so
// browser.webRequest is undefined there. Checking both the granted permission
// and the API keeps the seam driven by the loaded manifest, not a UA guess.
function canBlockWithWebRequest() {
  try {
    const perms = browser.runtime.getManifest().permissions || [];
    return (
      perms.includes('webRequestBlocking') &&
      typeof browser.webRequest?.onBeforeRequest?.addListener === 'function'
    );
  } catch {
    return false;
  }
}

// Shared block decision — reads tab-state + visit log, writes nothing. Returns
// { domain, count, limit } when this navigation should be blocked, else null.
// Mirrors the original onBeforeRequest checks exactly, so both paths agree.
//
// Soft limit by design: the count is read here OUTSIDE the per-tab commit lock
// (background.js onCommitted), so two near-simultaneous arrivals onto the same
// domain in DIFFERENT tabs can both read count == limit-1 and both pass — letting
// the limit overshoot by +1 in that rare race. Accepted: this is a gentle
// re-visit nudge, not hard enforcement, and the very next arrival blocks. Making
// it exact would mean serializing all cross-tab arrivals to a domain through a
// shared per-domain read→decide→record lock — not worth it at this scale.
async function decideBlock(url, tabId) {
  const settings = _getSettings();
  if (!settings.sites.length) return null;
  if (isExtensionUrl(url)) return null;

  const newDomain = resolveTrackedDomain(url, settings.sites);
  if (!newDomain) return null;

  const currentDomain = await getTabDomain(tabId);
  if (currentDomain === newDomain) return null; // refresh / in-site — never block

  const site = settings.sites.find((s) => s.domain === newDomain);
  const limit = site ? site.limit : Infinity;
  const count = await todayCount(newDomain);

  return count >= limit ? { domain: newDomain, count, limit } : null;
}

function blockedUrl({ domain, count, limit }) {
  // URLSearchParams encodes every value uniformly (domain is the user-entered
  // host; count/limit are our own integers) — no hand-built query string, and no
  // trusted-provenance assumption on count/limit. blocked.js reads these back
  // with URLSearchParams, so the encoding round-trips.
  const u = new URL(browser.runtime.getURL('blocked/blocked.html'));
  u.search = new URLSearchParams({
    domain,
    count: String(count),
    limit: String(limit),
  }).toString();
  return u.toString();
}

// Firefox path: cancel + redirect pre-commit. Read-only w.r.t. logs/tab-state.
function registerWebRequestBlocker() {
  browser.webRequest.onBeforeRequest.addListener(
    async (details) => {
      if (details.tabId < 0) return; // no tab (e.g. background fetch)
      await _ensureReady();
      const hit = await decideBlock(details.url, details.tabId);
      if (hit) return { redirectUrl: blockedUrl(hit) };
    },
    { urls: ['<all_urls>'], types: ['main_frame'] },
    ['blocking'],
  );
}

// Wire the blocker once. On Firefox this registers the webRequest listener; on
// Chrome it only records the mode (blocking runs via interceptNavigation()).
// Returns the chosen mode (handy for logging/tests).
export function initBlocker({ getSettings, ensureReady } = {}) {
  if (getSettings) _getSettings = getSettings;
  if (ensureReady) _ensureReady = ensureReady;
  _mode = canBlockWithWebRequest() ? 'webRequest' : 'tabsUpdate';
  if (_mode === 'webRequest') registerWebRequestBlocker();
  return _mode;
}

// Called by the onCommitted counter BEFORE it records a visit.
//   • Firefox (webRequest mode): no-op → false. The blocked navigation was
//     cancelled pre-commit and never reaches onCommitted.
//   • Chrome (tabsUpdate mode): if this committed navigation is a fresh
//     at-limit transition, redirect the tab to the blocked page and return
//     true so the caller skips recording (a blocked arrival must not count).
//
// Chrome history caveat (do NOT "fix" with loadReplace): tabs.update() is
// POST-commit, so the at-limit URL has already entered the tab's session
// history. Firefox's tabs.update `loadReplace` would drop it, but loadReplace is
// Firefox-only and THROWS "Unexpected property" on Chrome (MDN BCD #15412), and
// Chrome exposes no history-replacing redirect short of declarativeNetRequest —
// which can't model this extension's "only re-arrival counts, refresh is free"
// rule (it's per-request/stateless; no-initiator main_frame nav is mis-typed
// thirdParty, so it would wrongly block reloads — WECG #731). So instead we let
// Back/Forward through: a 'forward_back' navigation is history traversal, not a
// fresh arrival, so blocking it would just bounce the user between the at-limit
// page and the blocked page in a loop. Exempting it breaks the loop with no new
// permission. The COUNTER (background.js onCommitted) applies the SAME
// 'forward_back' exemption so the traversal isn't recorded as a phantom visit —
// keeping the counting model identical on both browsers. Firefox is unaffected
// here (it blocks pre-commit, so its history never holds the at-limit URL).
export async function interceptNavigation(details) {
  if (_mode !== 'tabsUpdate') return false;
  if (details.tabId < 0) return false;
  if (details.transitionQualifiers?.includes('forward_back')) return false;
  const hit = await decideBlock(details.url, details.tabId);
  if (!hit) return false;
  await browser.tabs.update(details.tabId, { url: blockedUrl(hit) });
  return true;
}
