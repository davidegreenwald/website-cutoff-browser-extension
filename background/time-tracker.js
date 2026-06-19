// time-tracker.js — idle-aware active-time state machine.
//
// Model: a single "current active session" { domain, startMs } persisted in
// storage.session (survives event-page suspension; cleared on browser restart,
// same lifetime as tab-state). Time accrues for a tracked domain only while ALL
// hold: that domain is the active tab, its window is focused, and the OS idle
// state is "active". On any state change we recompute and, when a session ends
// or checkpoints, credit the elapsed milliseconds to the time log.
//
// Robustness (see plan + reviews):
//  - SINGLE LOCK: every session mutation funnels through _withSessionLock.
//  - LIVE STATE: _activeTrackedDomain re-queries idle + focus + active tab every
//    call; the pure decision lives in time-util.decideActiveDomain (unit-tested).
//  - GAP-AWARE CREDIT: time-util.creditableInterval discards any span longer than
//    the gap budget (MAX_VERIFIED_MS = 3 heartbeat cycles + idle slack = 195s;
//    system sleep / suspension) so resume can't bank phantom time; sub-2s slivers
//    are dropped too.
//  - IDLE TRIM: idle/locked credits only up to (now − detection interval).
//  - TOGGLE-AWARE HEARTBEAT: the 1-minute checkpoint alarm exists only while
//    trackTime is on (created/cleared idempotently), so a disabled feature never
//    wakes the event page on a timer.
//  - ISOLATION: never touches visitLog or tabState; sole writer of timeLog.
//
// Listeners are registered synchronously at module load so they re-bind whenever
// the event page restarts (MV3 requirement). They read the injected settings
// getter lazily, so registration does not depend on init order.

import {
  splitAcrossDays,
  decideActiveDomain,
  creditableInterval,
  UNKNOWN,
} from './time-util.js';
import { addTime } from './time-log.js';
import { withLock } from './storage-lock.js';

const IDLE_INTERVAL_SEC = 15; // idle detection threshold (min allowed)
const IDLE_INTERVAL_MS = IDLE_INTERVAL_SEC * 1000;
const HEARTBEAT_MS = 60 * 1000; // checkpoint cadence (alarms floor at 1 min)
const HEARTBEAT_ALARM = 'time-heartbeat';
const FOCUS_DEBOUNCE_MS = 250; // collapse the NONE→id focus double-fire
const MIN_SEGMENT_MS = 2000; // discard sub-2s slivers
// A credited span longer than this is treated as an unobserved suspension
// (system sleep, or a service-worker eviction with no idle signal) and dropped,
// so resume can't bank phantom time. Sized at 3 heartbeat cycles + idle slack
// (195s): on Chrome the service worker is evicted between heartbeats while a
// tracked tab is passively read, and the wake-up alarm can be delivered late, so
// a single REAL cycle legitimately stretches past the nominal 60s. 3× absorbs
// that jitter; genuine sleeps are virtually always far longer (minutes–hours), so
// they still discard. Tradeoff: an abrupt sleep (lid shut before the 15s idle
// fires) of ~1–3 min is credited as active — a narrow window, and time tracking
// is analytics-only (it never blocks). The earlier 1× value (75s) silently
// dropped a whole minute whenever a Chrome heartbeat slipped past 75s.
const MAX_VERIFIED_MS = 3 * HEARTBEAT_MS + IDLE_INTERVAL_MS;

let _getSettings = () => ({ sites: [], trackTime: false });
// Readiness gate injected from background.js. On a Chrome service-worker cold
// wake, module globals (including the settings cache _getSettings reads) reset to
// their declared defaults; awaiting this before any session DECISION rehydrates
// the cache first, so the tracker never tears down a live session or arms the
// heartbeat against the cold default settings. No-op on a Firefox event page.
let _ensureReady = async () => {};

// ── Public API ─────────────────────────────────────────────────────────
export function initTimeTracker(getSettings, ensureReady) {
  _getSettings = getSettings;
  if (ensureReady) _ensureReady = ensureReady;
  browser.idle.setDetectionInterval(IDLE_INTERVAL_SEC);
  _syncHeartbeat();
}

// Re-evaluate from live state (used at startup and after a settings change).
// Also reconciles the heartbeat alarm with the current trackTime flag. Awaits
// BOTH the alarm reconcile and the session recompute so callers (and tests) can
// rely on the alarm state being settled on return (the two run on separate locks
// — see _syncHeartbeat — so awaiting both is not a self-deadlock).
export function recomputeLocked() {
  return Promise.all([_syncHeartbeat(), _withSessionLock(_recompute)]);
}

// Startup: storage.session is empty after a restart, so this just opens a
// session if the user is currently active on a tracked domain.
export async function startup() {
  await Promise.all([_syncHeartbeat(), _withSessionLock(_recompute)]);
}

// Create the heartbeat alarm only while trackTime is on, and only if missing
// (initTimeTracker re-runs on every event-page wake; an unconditional create
// would reset the alarm's next-fire and could starve the checkpoint). Clearing
// it when the feature is off stops the once-a-minute wake of the event page.
//
// Runs OUTSIDE _withSessionLock (recomputeLocked/startup call it BEFORE acquiring
// the session lock): it touches only the alarms registry — a resource disjoint
// from the activeSession state the session lock guards — so it doesn't belong on
// that lock. It IS serialized on its own 'heartbeatAlarm' chain, because the
// get→create/clear is a check-then-act: two concurrent calls (e.g. a fast
// trackTime off→on toggle) could otherwise interleave and leave the alarm in the
// wrong state (feature on, but no alarm armed). Don't move it onto the session
// lock — that would needlessly serialize alarm I/O behind session mutations.
function _syncHeartbeat() {
  return withLock('heartbeatAlarm', async () => {
    try {
      await _ensureReady(); // rehydrate settings before reading trackTime (cold wake)
      const on = _getSettings().trackTime !== false;
      const existing = await browser.alarms.get(HEARTBEAT_ALARM);
      if (on && !existing)
        await browser.alarms.create(HEARTBEAT_ALARM, { periodInMinutes: 1 });
      else if (!on && existing) await browser.alarms.clear(HEARTBEAT_ALARM);
    } catch {
      /* alarms unavailable — non-fatal; transitions still credit on stop */
    }
  });
}

// ── Active-domain resolution (fully live; never trusts stale state) ───────
async function _activeTrackedDomain() {
  const s = _getSettings();
  if (s.trackTime === false) return null; // cheap gate — skip API work
  const [idleState, lastWin] = await Promise.all([
    browser.idle.queryState(IDLE_INTERVAL_SEC),
    browser.windows.getLastFocused().catch(() => null),
  ]);
  const windowFocused = !!(lastWin && lastWin.focused);
  const windowId = lastWin ? lastWin.id : browser.windows.WINDOW_ID_NONE;
  let activeTabUrl = null;
  if (idleState === 'active' && windowFocused && windowId >= 0) {
    const [tab] = await browser.tabs.query({ active: true, windowId });
    activeTabUrl = tab ? (tab.url ?? '') : null;
  }
  return decideActiveDomain({
    trackTime: s.trackTime,
    idleState,
    windowFocused,
    windowId,
    windowIdNone: browser.windows.WINDOW_ID_NONE,
    activeTabUrl,
    sites: s.sites,
  });
}

// ── Session state machine (call only inside _withSessionLock) ─────────────
async function _recompute() {
  await _ensureReady(); // never decide against cold default settings (Chrome SW)
  const want = await _activeTrackedDomain();
  if (want === UNKNOWN) return; // ambiguous → leave session as-is
  const { activeSession = null } =
    await browser.storage.session.get('activeSession');
  const have = activeSession ? activeSession.domain : null;
  if (want === have) return; // no change (incl. both null)
  const now = Date.now(); // one clock read: credit-end == new start
  // Marker-first: advance the session pointer BEFORE crediting the old slice.
  // The pointer (storage.session) and the credit (storage.local timeLog) are two
  // separate stores, so a context death (Chrome SW crash/kill) can land between
  // them. Writing the pointer first means an interruption loses at most the
  // in-flight slice [oldStart, now); writing the credit first would RE-credit
  // that slice on the next wake (activeSession still holds oldStart), silently
  // inflating totals on every resume. Time tracking is analytics-only, so the
  // correct bias is to fail toward a small loss, never toward inflation.
  await browser.storage.session.set({
    activeSession: want !== null ? { domain: want, startMs: now } : null,
  });
  if (activeSession) await _credit(activeSession, now);
}

// Credit a finished/checkpointed session up to asOfMs, then clear it.
async function _stopAsOf(asOfMs) {
  const { activeSession = null } =
    await browser.storage.session.get('activeSession');
  if (!activeSession) return;
  // Marker-first (see _recompute): clear the pointer BEFORE crediting, so an
  // interruption between the two store writes drops the in-flight slice instead
  // of re-crediting it on the next wake.
  await browser.storage.session.set({ activeSession: null });
  await _credit(activeSession, asOfMs);
}

// Write the creditable slice of [startMs, nowMs) to the time log, split across
// local days. Gap/sliver filtering lives in the pure creditableInterval.
async function _credit(session, nowMs) {
  const iv = creditableInterval(session.startMs, nowMs, {
    maxVerifiedMs: MAX_VERIFIED_MS,
    minSegmentMs: MIN_SEGMENT_MS,
  });
  if (!iv) return;
  for (const [dayKey, ms] of splitAcrossDays(iv.start, iv.end)) {
    if (ms > 0) await addTime(session.domain, ms, dayKey);
  }
}

// Periodic checkpoint: credit the open session so far, then reopen at "now".
// _stopAsOf only credits the persisted (real) session and needs no settings;
// _recompute self-gates on _ensureReady before deciding the next session.
async function _heartbeat() {
  await _stopAsOf(Date.now());
  await _recompute();
}

// ── Single shared lock (serializes ALL session mutations) ────────────────
let _lock = Promise.resolve();
function _withSessionLock(fn) {
  const next = _lock.then(fn, fn);
  _lock = next.catch(() => {}); // keep the chain alive even if fn throws
  return next;
}

// ── Listeners (top-level; re-bind on every event-page restart) ───────────
browser.tabs.onActivated.addListener(() => _withSessionLock(_recompute));

browser.tabs.onRemoved.addListener(() => _withSessionLock(_recompute));

// Wake only on URL changes to an active tab. Firefox supports the
// { properties: ['url'] } event filter, but Chrome's tabs.onUpdated does NOT
// accept a filter and THROWS on the extra argument. Because this runs at
// top-level module load, that throw would abort the whole background module
// and silently kill every listener (counting + blocking included). So register
// filtered where supported, and fall back to unfiltered with the same guard
// applied in-callback.
const _onTabUpdated = (_tabId, changeInfo, tab) => {
  if (changeInfo.url && tab && tab.active) _withSessionLock(_recompute);
};
try {
  browser.tabs.onUpdated.addListener(_onTabUpdated, { properties: ['url'] });
} catch {
  browser.tabs.onUpdated.addListener(_onTabUpdated);
}

let _focusDebounce = null;
browser.windows.onFocusChanged.addListener(() => {
  // Debounce so the platform's NONE→newId double-fire collapses to one recompute.
  // Tradeoff (accepted, analytics-only): setTimeout is NOT durable on Chrome's
  // ephemeral service worker. Chrome terminates the SW after ~30s idle, and a
  // known idle-timer-reset bug can drop a short timer (~1% at 250ms); if the SW
  // is evicted during this window the recompute is simply lost, and the credit
  // end is captured up to FOCUS_DEBOUNCE_MS late (_recompute reads Date.now()
  // live when it finally runs). The 1-min heartbeat backstops it, and
  // chrome.alarms (30s minimum) can't drive a sub-second debounce — so the
  // sub-second skew isn't worth a port-keepalive workaround.
  if (_focusDebounce !== null) clearTimeout(_focusDebounce);
  _focusDebounce = setTimeout(() => {
    _focusDebounce = null;
    _withSessionLock(_recompute);
  }, FOCUS_DEBOUNCE_MS);
});

browser.idle.onStateChanged.addListener((newState) => {
  if (newState === 'active') {
    _withSessionLock(_recompute); // user returned → maybe reopen
  } else {
    // Idle/locked fires after the detection threshold of no input, so the active
    // period really ended ~IDLE_INTERVAL_MS ago — trim that off the credit.
    _withSessionLock(() => _stopAsOf(Date.now() - IDLE_INTERVAL_MS));
  }
});

browser.alarms.onAlarm.addListener((a) => {
  if (a.name === HEARTBEAT_ALARM) _withSessionLock(_heartbeat);
});

// Best-effort flush before the event page unloads. Not relied upon: onSuspend
// may be absent (notably in Firefox) and isn't guaranteed even when present
// (e.g. on crash). The guard keeps module load from throwing where it's missing;
// the 1-minute heartbeat is the real worst-case bound on lost time.
if (browser.runtime.onSuspend) {
  browser.runtime.onSuspend.addListener(() => {
    _withSessionLock(() => _stopAsOf(Date.now()));
  });
}
