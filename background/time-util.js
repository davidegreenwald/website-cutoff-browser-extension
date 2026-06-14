// time-util.js — PURE time helpers (no browser, no storage, no DOM).
// Kept separate from time-tracker.js so it can be unit-tested under `node --test`
// without importing the listener-registering background code.

import { todayKey } from './visit-log.js';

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
      d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0,
    ).getTime();
    const segEnd = Math.min(nextMidnight, nowMs);
    out.push([todayKey(new Date(cursor)), segEnd - cursor]);
    cursor = segEnd;
  }
  return out;
}
