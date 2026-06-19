// background.js — listener registration and orchestration.
// Single entry point loaded as an ES module (manifest.background.type === "module").

import { loadSettings, onSettingsChanged } from './settings.js';
import { resolveTrackedDomain, isExtensionUrl } from './domain-match.js';
import {
  countOnDay,
  recordVisit,
  pruneOldDays,
  clearTodayVisits,
  clearAllVisits,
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
import { pruneOldDays as pruneTimeLog, clearAllTime } from './time-log.js';
import * as blocker from './blocker.js';

// In-memory settings cache. The two hot listeners read this every navigation;
// reading from storage.local on every request would be wasteful and async-heavy.
let _settings = {
  sites: [],
  trackTime: true,
  retainHistory: true,
  showDashboard: true,
};

// Memoized one-time init. On Chrome the background is an ephemeral service
// worker: it can be torn down after ~30s idle and re-spawned by an event,
// resetting module globals (including _settings) to their declared defaults.
// Awaiting ensureReady() at the top of each hot listener rehydrates _settings
// from storage before it is read, so a cold wake never counts or blocks
// against an empty site list. On a Firefox event page it is a cheap no-op
// after the first call.
let _readyPromise = null;
function ensureReady() {
  if (!_readyPromise) {
    _readyPromise = (async () => {
      _settings = await loadSettings();
      // On a settings change, refresh the cache AND re-evaluate the active
      // session (so toggling time tracking off immediately flushes any open
      // session).
      onSettingsChanged((s) => {
        const wasRetaining = _settings.retainHistory;
        _settings = s;
        timeTracker.recomputeLocked();
        // Honor "Keep history" off immediately: prune to today-only now rather
        // than waiting for the next startup / midnight alarm, so the 30-day data
        // the user just opted out of keeping is dropped right away. Runs under
        // the shared per-key locks (pruneOldDays/pruneTimeLog), so it can't race
        // a concurrent record/addTime.
        if (wasRetaining && s.retainHistory === false) {
          pruneOldDays(1);
          pruneTimeLog(1);
        }
      });
    })();
  }
  return _readyPromise;
}
ensureReady();

// Inject the live settings cache AND the readiness gate into the time tracker.
// Declared AFTER ensureReady/_readyPromise so initTimeTracker's synchronous
// _syncHeartbeat() (which awaits ensureReady) can't hit the let-binding's
// temporal dead zone. The tracker's own listeners are already registered at
// import; this only injects the getter+gate and arms the heartbeat.
timeTracker.initTimeTracker(() => _settings, ensureReady);

// Start time tracking AFTER settings load, but deliberately decoupled from the
// hot-path gate above: ensureReady() resolves on settings alone, so a
// time-tracker startup failure can never poison the memoized promise that
// counting and blocking await on every navigation.
ensureReady()
  .then(() => timeTracker.startup())
  .catch((err) =>
    console.warn('[website-cutoff] time-tracker startup failed:', err),
  );

// Cross-browser BLOCKER seam (background/blocker.js). Firefox registers a
// blocking webRequest listener; Chrome blocks via tabs.update() inside the
// onCommitted counter. The mechanism is chosen once from manifest capabilities.
blocker.initBlocker({ getSettings: () => _settings, ensureReady });

// ──────────────────────────────────────────────────────────────────────
// Listener 1 (Firefox only): webRequest.onBeforeRequest — BLOCKING.
// Registered inside background/blocker.js when blocking webRequest is
// available (Firefox MV3). On Chrome there is no such listener — blocking
// happens in the onCommitted counter below via blocker.interceptNavigation().
// ──────────────────────────────────────────────────────────────────────

// ──────────────────────────────────────────────────────────────────────
// Listener 2: webNavigation.onCommitted — RECORD, sole writer.
// Increments the visit log when a tab transitions INTO a tracked domain.
// Updates the per-tab "current domain" state.
// ──────────────────────────────────────────────────────────────────────
browser.webNavigation.onCommitted.addListener(
  async (details) => {
    if (details.frameId !== 0) return; // top-frame only
    if (isExtensionUrl(details.url)) return;

    await ensureReady();

    // Chrome path: redirect an at-limit re-arrival and bail before the counter
    // runs, so the blocked arrival is NOT recorded (matching Firefox, where
    // webRequest cancels it pre-commit and onCommitted never sees it). On the
    // Firefox/webRequest path this is a no-op (returns false).
    if (await blocker.interceptNavigation(details)) return;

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
// Get-before-create (mirrors the heartbeat alarm): on Chrome this top-level code
// re-runs on every service-worker cold wake, and an unconditional create() would
// reset the alarm's next-fire each time. Create it only if missing so the daily
// schedule isn't perpetually pushed forward.
(async () => {
  try {
    if (!(await browser.alarms.get('midnight-prune'))) {
      browser.alarms.create('midnight-prune', {
        when: nextMidnightMs(),
        periodInMinutes: 24 * 60,
      });
    }
  } catch {
    /* alarms unavailable — non-fatal; prune also runs at startup */
  }
})();
browser.alarms.onAlarm.addListener(async (a) => {
  if (a.name === 'midnight-prune') {
    await ensureReady();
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
  // Cross-context log mutations from the options/dashboard pages are routed here
  // so they run under the background's per-key storage locks (a lock held in
  // another context can't serialize against background writes). See storage-lock.js.
  if (msg && msg.type === 'clearToday') {
    await clearTodayVisits();
    return { ok: true };
  }
  if (msg && msg.type === 'clearAll') {
    await Promise.all([clearAllVisits(), clearAllTime()]);
    return { ok: true };
  }
  if (msg && msg.type === 'getSnapshot') {
    await ensureReady();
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
