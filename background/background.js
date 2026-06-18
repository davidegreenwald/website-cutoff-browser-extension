// background.js — listener registration and orchestration.
// Single entry point loaded as an ES module (manifest.background.type === "module").

import { loadSettings, onSettingsChanged } from './settings.js';
import { resolveTrackedDomain, isExtensionUrl } from './domain-match.js';
import {
  todayCount,
  countOnDay,
  recordVisit,
  pruneOldDays,
  RETENTION_DAYS,
  todayKey,
} from './visit-log.js';
import {
  getTabDomain,
  setTabDomain,
  clearTabDomain,
  backfillTabState,
} from './tab-state.js';
import * as timeTracker from './time-tracker.js';
import { pruneOldDays as pruneTimeLog } from './time-log.js';

// In-memory settings cache. The two hot listeners read this every navigation;
// reading from storage.local on every request would be wasteful and async-heavy.
let _settings = {
  sites: [],
  trackTime: true,
  retainHistory: true,
  showDashboard: true,
};

// Inject the live settings cache into the time tracker (synchronous, so its
// top-level listeners have a settings source as soon as events fire).
timeTracker.initTimeTracker(() => _settings);

(async function init() {
  _settings = await loadSettings();
  // On a settings change, refresh the cache AND re-evaluate the active session
  // (so toggling time tracking off immediately flushes any open session).
  onSettingsChanged((s) => {
    _settings = s;
    timeTracker.recomputeLocked();
  });
  await timeTracker.startup();
})();

// ──────────────────────────────────────────────────────────────────────
// Listener 1: webRequest.onBeforeRequest — BLOCKING, read-only.
// Decides whether to redirect to the blocked page based on current state.
// Never mutates the visit log or tab state.
// ──────────────────────────────────────────────────────────────────────
browser.webRequest.onBeforeRequest.addListener(
  async (details) => {
    if (details.tabId < 0) return; // No tab (e.g. background fetch)
    if (isExtensionUrl(details.url)) return; // Never block our own pages
    if (!_settings.sites.length) return;

    const newDomain = resolveTrackedDomain(details.url, _settings.sites);
    if (!newDomain) return;

    const currentDomain = await getTabDomain(details.tabId);
    if (currentDomain === newDomain) return; // Refresh / in-site link — never block

    const site = _settings.sites.find((s) => s.domain === newDomain);
    const limit = site ? site.limit : Infinity;
    const count = await todayCount(newDomain);

    if (count >= limit) {
      const redirectUrl =
        browser.runtime.getURL('blocked/blocked.html') +
        `?domain=${encodeURIComponent(newDomain)}` +
        `&count=${count}` +
        `&limit=${limit}`;
      return { redirectUrl };
    }
    // else allow — counting happens in onCommitted below.
  },
  { urls: ['<all_urls>'], types: ['main_frame'] },
  ['blocking'],
);

// ──────────────────────────────────────────────────────────────────────
// Listener 2: webNavigation.onCommitted — RECORD, sole writer.
// Increments the visit log when a tab transitions INTO a tracked domain.
// Updates the per-tab "current domain" state.
// ──────────────────────────────────────────────────────────────────────
browser.webNavigation.onCommitted.addListener(
  async (details) => {
    if (details.frameId !== 0) return; // top-frame only
    if (isExtensionUrl(details.url)) return;

    const newDomain = resolveTrackedDomain(details.url, _settings.sites);
    const currentDomain = await getTabDomain(details.tabId);

    if (newDomain && newDomain !== currentDomain) {
      // New visit transition.
      await recordVisit(newDomain, new Date().toISOString());
      await setTabDomain(details.tabId, newDomain);
    } else if (!newDomain && currentDomain) {
      // Tab left the tracked domain.
      await clearTabDomain(details.tabId);
    }
    // newDomain === currentDomain (refresh / intra-site) → no-op.
  },
  { url: [{ schemes: ['http', 'https'] }] },
);

// ──────────────────────────────────────────────────────────────────────
// Listener 3: tabs.onRemoved — clean tab state.
// ──────────────────────────────────────────────────────────────────────
browser.tabs.onRemoved.addListener((tabId) => clearTabDomain(tabId));

// ──────────────────────────────────────────────────────────────────────
// Startup backfill — rebuild tabState from currently open tabs so that
// existing tabs (carried across browser restart, or open at install time)
// don't trigger phantom visits on their next refresh / interaction.
// ──────────────────────────────────────────────────────────────────────
async function startupBackfill() {
  _settings = await loadSettings();
  const tabs = await browser.tabs.query({});
  await backfillTabState(tabs, _settings.sites);
  const days = _settings.retainHistory ? RETENTION_DAYS : 1;
  await pruneOldDays(days);
  await pruneTimeLog(days);
  await timeTracker.recomputeLocked();
}
browser.runtime.onStartup.addListener(startupBackfill);
browser.runtime.onInstalled.addListener(startupBackfill);

// ──────────────────────────────────────────────────────────────────────
// Daily midnight prune. Correctness never depends on this firing
// (todayCount filters lazily), but it keeps storage.local from growing.
// ──────────────────────────────────────────────────────────────────────
function nextMidnightMs() {
  const d = new Date();
  d.setHours(24, 0, 5, 0); // 5s past midnight to dodge clock-skew edges
  return d.getTime();
}
browser.alarms.create('midnight-prune', {
  when: nextMidnightMs(),
  periodInMinutes: 24 * 60,
});
browser.alarms.onAlarm.addListener((a) => {
  if (a.name === 'midnight-prune') {
    const days = _settings.retainHistory ? RETENTION_DAYS : 1;
    pruneOldDays(days);
    pruneTimeLog(days);
  }
});

// ──────────────────────────────────────────────────────────────────────
// Message handler for popup.js — provides on-demand state snapshots.
// ──────────────────────────────────────────────────────────────────────
browser.runtime.onMessage.addListener(async (msg, sender) => {
  // Defense-in-depth: only honor messages from our own extension pages
  // (popup/options/dashboard). Web pages can't reach this in Firefox today,
  // but this future-proofs against a content script being added later.
  if (sender.id !== browser.runtime.id) return;
  if (msg && msg.type === 'getSnapshot') {
    const snapshot = {
      sites: [],
      showDashboard: _settings.showDashboard,
      trackTime: _settings.trackTime,
    };
    // One batched read for ALL sites (was N+1 sequential reads: one timeLog +
    // one visitLog per site via todayCount). countOnDay does the per-domain
    // count in memory.
    const { visitLog = {}, timeLog = {} } = await browser.storage.local.get([
      'visitLog',
      'timeLog',
    ]);
    const tk = todayKey();
    for (const s of _settings.sites) {
      snapshot.sites.push({
        domain: s.domain,
        limit: s.limit,
        count: countOnDay(visitLog[s.domain], tk),
        seconds: Math.floor(((timeLog[s.domain] || {})[tk] || 0) / 1000),
      });
    }
    return snapshot;
  }
});
