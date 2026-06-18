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
//    one heartbeat cycle (system sleep / suspension) so resume can't bank phantom
//    time; sub-2s slivers are dropped too.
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

const IDLE_INTERVAL_SEC = 15; // idle detection threshold (min allowed)
const IDLE_INTERVAL_MS = IDLE_INTERVAL_SEC * 1000;
const HEARTBEAT_MS = 60 * 1000; // checkpoint cadence (alarms floor at 1 min)
const HEARTBEAT_ALARM = 'time-heartbeat';
const FOCUS_DEBOUNCE_MS = 250; // collapse the NONE→id focus double-fire
const MIN_SEGMENT_MS = 2000; // discard sub-2s slivers
// A span longer than one heartbeat cycle (+ idle slack) means the page was
// suspended without an idle signal → unverifiable, credited as nothing.
const MAX_VERIFIED_MS = HEARTBEAT_MS + IDLE_INTERVAL_MS;

let _getSettings = () => ({ sites: [], trackTime: false });

// ── Public API ─────────────────────────────────────────────────────────
export function initTimeTracker(getSettings) {
  _getSettings = getSettings;
  browser.idle.setDetectionInterval(IDLE_INTERVAL_SEC);
  _syncHeartbeat();
}

// Re-evaluate from live state (used at startup and after a settings change).
// Also reconciles the heartbeat alarm with the current trackTime flag.
export function recomputeLocked() {
  _syncHeartbeat();
  return _withSessionLock(_recompute);
}

// Startup: storage.session is empty after a restart, so this just opens a
// session if the user is currently active on a tracked domain.
export async function startup() {
  _syncHeartbeat();
  await _withSessionLock(_recompute);
}

// Create the heartbeat alarm only while trackTime is on, and only if missing
// (initTimeTracker re-runs on every event-page wake; an unconditional create
// would reset the alarm's next-fire and could starve the checkpoint). Clearing
// it when the feature is off stops the once-a-minute wake of the event page.
async function _syncHeartbeat() {
  try {
    const on = _getSettings().trackTime !== false;
    const existing = await browser.alarms.get(HEARTBEAT_ALARM);
    if (on && !existing)
      await browser.alarms.create(HEARTBEAT_ALARM, { periodInMinutes: 1 });
    else if (!on && existing) await browser.alarms.clear(HEARTBEAT_ALARM);
  } catch {
    /* alarms unavailable — non-fatal; transitions still credit on stop */
  }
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
  const want = await _activeTrackedDomain();
  if (want === UNKNOWN) return; // ambiguous → leave session as-is
  const { activeSession = null } =
    await browser.storage.session.get('activeSession');
  const have = activeSession ? activeSession.domain : null;
  if (want === have) return; // no change (incl. both null)
  const now = Date.now(); // one clock read: credit-end == new start
  if (have !== null) await _credit(activeSession, now);
  await browser.storage.session.set({
    activeSession: want !== null ? { domain: want, startMs: now } : null,
  });
}

// Credit a finished/checkpointed session up to asOfMs, then clear it.
async function _stopAsOf(asOfMs) {
  const { activeSession = null } =
    await browser.storage.session.get('activeSession');
  if (!activeSession) return;
  await _credit(activeSession, asOfMs);
  await browser.storage.session.set({ activeSession: null });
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
