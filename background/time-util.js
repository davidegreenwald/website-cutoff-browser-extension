// time-util.js — PURE time/decision helpers (no browser, no storage, no DOM).
// Kept separate from time-tracker.js so the risky decision logic can be unit-
// tested under `node --test` without importing the listener-registering code.

import { todayKey } from './visit-log.js';
import { resolveTrackedDomain } from './domain-match.js';

// Returned by decideActiveDomain when the active-tab read is ambiguous (URL
// momentarily empty mid-load): callers should leave any open session untouched
// rather than tear it down.
export const UNKNOWN = Symbol('time-tracker:unknown');

// Pure gate: given a live snapshot of state, what tracked domain (if any) should
// be accruing time right now? Returns a domain string, null ("definitely not
// active"), or UNKNOWN ("can't tell — keep current session").
//   trackTime     — feature flag
//   idleState     — 'active' | 'idle' | 'locked'
//   windowFocused — is the last-focused window actually focused?
//   windowId / windowIdNone — focused window id vs WINDOW_ID_NONE
//   activeTabUrl  — URL of the active tab in the focused window (null if none)
//   sites         — configured [{ domain }]
export function decideActiveDomain(st) {
  if (st.trackTime === false) return null;
  if (st.idleState !== 'active') return null;
  if (!st.windowFocused) return null;
  if (st.windowId === st.windowIdNone) return null;
  if (typeof st.windowId === 'number' && st.windowId < 0) return null;
  const url = st.activeTabUrl;
  if (url == null) return null; // no active tab
  if (url === '' || url === 'about:blank') return UNKNOWN; // mid-load — don't tear down
  return resolveTrackedDomain(url, st.sites); // tracked domain, or null if left
}

// Pure: decide what slice of [startMs, nowMs) may be credited as active time.
// Returns { start, end } or null. A span longer than maxVerifiedMs means the
// event page was suspended (system sleep / deep idle) for longer than the gap
// budget (caller sizes it at three heartbeat cycles + idle slack) — during which
// there was NO idle signal — so the whole span is unverifiable and credited as
// nothing (prevents phantom time on resume). Spans shorter than minSegmentMs are
// discarded as slivers.
export function creditableInterval(
  startMs,
  nowMs,
  { maxVerifiedMs, minSegmentMs },
) {
  const elapsed = nowMs - startMs;
  if (elapsed > maxVerifiedMs) return null; // unverifiable suspension/sleep gap
  if (elapsed < minSegmentMs) return null; // sliver / zero / negative
  return { start: startMs, end: nowMs };
}

// Split a wall-clock interval [startMs, nowMs) into per-local-day chunks,
// returning [[dayKey, ms], ...] oldest-first. Handles 0..N midnight crossings.
// Boundaries are local-date midnights (DST-safe, consistent with todayKey()).
// Returns [] when nowMs <= startMs (clock skew / zero elapsed).
export function splitAcrossDays(startMs, nowMs) {
  const out = [];
  let cursor = startMs;
  while (cursor < nowMs) {
    const d = new Date(cursor);
    const nextMidnight = new Date(
      d.getFullYear(),
      d.getMonth(),
      d.getDate() + 1,
      0,
      0,
      0,
      0,
    ).getTime();
    const segEnd = Math.min(nextMidnight, nowMs);
    out.push([todayKey(new Date(cursor)), segEnd - cursor]);
    cursor = segEnd;
  }
  return out;
}
