// visit-log.js — daily visit counting in storage.local.
// Visit log shape: { "reddit.com": ["2026-05-24T...","..."], ... }
// Day key derived at read time from local wall-clock parts → DST-safe.

import { withLock } from './storage-lock.js';

export function todayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Rolling retention window shared by the visit log and the time log.
export const RETENTION_DAYS = 30;

// Is a YYYY-MM-DD day key within the rolling window ending today (inclusive)?
//   days = 1  → today only (the legacy behavior, used when history is disabled)
//   days = 30 → today plus the 29 prior days
// Lexical string comparison is exact for canonical zero-padded keys, so no
// timezone/DST math is done on the keys themselves; the window bounds are
// derived with calendar-date arithmetic (setDate), which is DST-safe.
// `now` is injectable for testing.
export function isWithinRetention(
  dayKey,
  days = RETENTION_DAYS,
  now = new Date(),
) {
  const lower = new Date(now);
  lower.setHours(0, 0, 0, 0);
  lower.setDate(lower.getDate() - (days - 1));
  return dayKey >= todayKey(lower) && dayKey <= todayKey(now);
}

// Pure: count timestamps in `arr` that fall on `key` (YYYY-MM-DD, default today).
// Shared by todayCount (one storage read for one domain) and background
// getSnapshot (one read for ALL sites) so the per-domain count logic lives in
// exactly one place. No storage/DOM — unit-testable.
export function countOnDay(arr, key = todayKey()) {
  let n = 0;
  for (const ts of arr || []) {
    const d = new Date(ts);
    if (!isNaN(d.getTime()) && todayKey(d) === key) n++;
  }
  return n;
}

export async function todayCount(domain) {
  const { visitLog = {} } = await browser.storage.local.get('visitLog');
  return countOnDay(visitLog[domain]);
}

export async function recordVisit(domain, isoTs) {
  await withLock('visitLog', async () => {
    const { visitLog = {} } = await browser.storage.local.get('visitLog');
    const arr = visitLog[domain] || [];
    arr.push(isoTs);
    visitLog[domain] = arr;
    await browser.storage.local.set({ visitLog });
  });
}

// Prune the visit log to a rolling `days`-day window (default 30). Pass days = 1
// to keep only today (used when the "Keep history" feature is turned off).
// Empty domains are dropped to keep storage tidy.
export async function pruneOldDays(days = RETENTION_DAYS) {
  await withLock('visitLog', async () => {
    const { visitLog = {} } = await browser.storage.local.get('visitLog');
    let changed = false;
    for (const d of Object.keys(visitLog)) {
      const before = visitLog[d].length;
      visitLog[d] = visitLog[d].filter((ts) => {
        const dt = new Date(ts);
        return !isNaN(dt.getTime()) && isWithinRetention(todayKey(dt), days);
      });
      if (visitLog[d].length !== before) changed = true;
      if (visitLog[d].length === 0) {
        delete visitLog[d];
        changed = true;
      }
    }
    if (changed) await browser.storage.local.set({ visitLog });
  });
}

// Drop today's visit entries for every domain (prior days kept; emptied domains
// dropped). The sole writer for the options page's "Clear today's counts" — it
// routes here via the background so the clear runs under the SAME visitLog lock
// as recordVisit/pruneOldDays and can't clobber a concurrent write.
export async function clearTodayVisits() {
  await withLock('visitLog', async () => {
    const { visitLog = {} } = await browser.storage.local.get('visitLog');
    const key = todayKey();
    let changed = false;
    for (const d of Object.keys(visitLog)) {
      const before = visitLog[d].length;
      visitLog[d] = visitLog[d].filter((ts) => {
        const dt = new Date(ts);
        return !isNaN(dt.getTime()) && todayKey(dt) !== key;
      });
      if (visitLog[d].length !== before) changed = true;
      if (visitLog[d].length === 0) {
        delete visitLog[d];
        changed = true;
      }
    }
    if (changed) await browser.storage.local.set({ visitLog });
  });
}

// Wipe the entire visit log (dashboard "Clear all history"), under the lock.
export async function clearAllVisits() {
  await withLock('visitLog', async () => {
    await browser.storage.local.set({ visitLog: {} });
  });
}
