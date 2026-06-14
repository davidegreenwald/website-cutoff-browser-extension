// time-tracker.js — idle-aware active-time state machine.
//
// Model: a single "current active session" { domain, startMs } persisted in
// storage.session (survives event-page suspension; cleared on browser restart,
// same lifetime as tab-state). Time accrues for a tracked domain only while ALL
// hold: that domain is the active tab, its window is the focused window, and the
// OS idle state is "active". On any state change we recompute and, when a session
// ends or checkpoints, credit the elapsed milliseconds to the time log.
//
// Robustness decisions (see plan):
//  - SINGLE LOCK: every session mutation funnels through _withSessionLock (one
//    shared chain) so the WINDOW_ID_NONE→id focus double-fire can't interleave.
//  - LIVE RE-HYDRATION: recompute() always re-queries idle + focus + active tab
//    from the API — it never trusts module state across an event-page wake.
//  - START/STOP ASYMMETRY: an ambiguous read (active tab URL momentarily empty
//    mid-load) returns UNKNOWN and leaves an open session alone; only a definite
//    "not active" tears it down.
//  - IDLE TRIM: when idle/locked fires, the user actually stopped ~detection
//    interval ago, so we credit only up to (now − interval).
//  - SEGMENT CAP: a single credit is capped (sleep/crash can't bank hours).
//  - This module NEVER touches visitLog or tabState — it is isolated from the
//    block/count state machine. The only thing it writes is timeLog (via addTime).
//
// Listeners are registered synchronously at module load so they re-bind whenever
// the event page restarts (MV3 requirement). They read the injected settings
// getter lazily, so registration does not depend on init order.

import { resolveTrackedDomain } from './domain-match.js';
import { splitAcrossDays } from './time-util.js';
import { addTime } from './time-log.js';

const IDLE_INTERVAL_SEC = 15;            // idle detection threshold (min allowed)
const IDLE_INTERVAL_MS = IDLE_INTERVAL_SEC * 1000;
const HEARTBEAT_ALARM = 'time-heartbeat';
const FOCUS_DEBOUNCE_MS = 250;           // collapse the NONE→id focus double-fire
const MIN_SEGMENT_MS = 2000;             // discard sub-2s slivers (double-fire backstop)
const MAX_SEGMENT_MS = 120000;           // cap one credit (sleep/crash can't bank hours)

const UNKNOWN = Symbol('unknown');       // ambiguous active-tab read — keep session as-is

let _getSettings = () => ({ sites: [], trackTime: false });

// ── Public API ─────────────────────────────────────────────────────────
export function initTimeTracker(getSettings) {
  _getSettings = getSettings;
  browser.idle.setDetectionInterval(IDLE_INTERVAL_SEC);
  _ensureHeartbeat();
}

// Create the heartbeat alarm ONLY if it doesn't already exist. initTimeTracker
// re-runs on every event-page wake; calling alarms.create() unconditionally each
// time would reset the alarm's next-fire to +1min, so a steady drip of non-alarm
// wakes (focus/tab events) could defer the heartbeat indefinitely and starve the
// only checkpoint for a long same-domain session. Idempotent create keeps the
// 1-minute cadence stable across wakes. (Alarms persist across event-page
// suspension but are cleared on browser restart, where this re-creates it.)
async function _ensureHeartbeat() {
  try {
    const existing = await browser.alarms.get(HEARTBEAT_ALARM);
    if (!existing) await browser.alarms.create(HEARTBEAT_ALARM, { periodInMinutes: 1 });
  } catch { /* alarms unavailable — non-fatal; transitions still credit on stop */ }
}

// Re-evaluate from live state (used at startup and after a settings change).
export function recomputeLocked() {
  return _withSessionLock(_recompute);
}

// Startup: storage.session is empty after a restart, so this just opens a
// session if the user is currently active on a tracked domain.
export async function startup() {
  await _withSessionLock(_recompute);
}

// ── Active-domain resolution (fully live; never trusts stale state) ───────
async function _activeTrackedDomain() {
  const s = _getSettings();
  if (!s.trackTime) return null;                 // feature off → no accrual
  const [idleState, lastWin] = await Promise.all([
    browser.idle.queryState(IDLE_INTERVAL_SEC),
    browser.windows.getLastFocused().catch(() => null),
  ]);
  if (idleState !== 'active') return null;        // idle/locked → not active
  if (!lastWin || !lastWin.focused || lastWin.id < 0) return null; // browser blurred
  const [tab] = await browser.tabs.query({ active: true, windowId: lastWin.id });
  if (!tab) return null;
  if (!tab.url || tab.url === 'about:blank') return UNKNOWN; // mid-load — don't tear down
  return resolveTrackedDomain(tab.url, s.sites); // tracked domain, or null if left
}

// ── Session state machine (call only inside _withSessionLock) ─────────────
async function _recompute() {
  const want = await _activeTrackedDomain();
  if (want === UNKNOWN) return;                   // ambiguous → leave session as-is
  const { activeSession = null } = await browser.storage.session.get('activeSession');
  const have = activeSession ? activeSession.domain : null;
  if (want === have) return;                       // no change (incl. both null)
  const now = Date.now();                          // one clock read: credit-end == new start
  if (have !== null) await _credit(activeSession, now);
  await browser.storage.session.set({
    activeSession: want !== null ? { domain: want, startMs: now } : null,
  });
}

// Credit a finished/checkpointed session up to asOfMs, then clear it.
async function _stopAsOf(asOfMs) {
  const { activeSession = null } = await browser.storage.session.get('activeSession');
  if (!activeSession) return;
  await _credit(activeSession, asOfMs);
  await browser.storage.session.set({ activeSession: null });
}

// Write elapsed [startMs, nowMs) to the time log, split across local days and
// capped against runaway durations. Sub-MIN slivers are discarded.
async function _credit(session, nowMs) {
  let start = session.startMs;
  if (nowMs - start > MAX_SEGMENT_MS) start = nowMs - MAX_SEGMENT_MS;
  if (nowMs - start < MIN_SEGMENT_MS) return;
  for (const [dayKey, ms] of splitAcrossDays(start, nowMs)) {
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
  _lock = next.catch(() => {});   // keep the chain alive even if fn throws
  return next;
}

// ── Listeners (top-level; re-bind on every event-page restart) ───────────
browser.tabs.onActivated.addListener(() => _withSessionLock(_recompute));

browser.tabs.onRemoved.addListener(() => _withSessionLock(_recompute));

// Filter at registration to URL changes only — avoids waking the event page for
// every title/favicon/status change on every tab.
browser.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (changeInfo.url && tab && tab.active) _withSessionLock(_recompute);
}, { properties: ['url'] });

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
    _withSessionLock(_recompute);                 // user returned → maybe reopen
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
  browser.runtime.onSuspend.addListener(() => { _withSessionLock(() => _stopAsOf(Date.now())); });
}
