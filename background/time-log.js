// time-log.js — active-time accounting in storage.local.
// Shape: { "reddit.com": { "2026-06-13": 1847000, ... }, ... }  — MILLISECONDS.
//
// Milliseconds (not seconds) are stored so the whole pipeline carries one unit
// and rounds to seconds only once, at read time in analytics.js — avoiding the
// double-rounding drift that per-segment rounding would introduce.
//
// Day key is derived from local wall-clock via todayKey() → identical boundary
// to the visit log; the two logs can never disagree about which day a moment is.

import { todayKey, isWithinRetention, RETENTION_DAYS } from './visit-log.js';
import { withLock } from './storage-lock.js';

// Add `ms` milliseconds of active time to a domain on a given day key.
// Read-modify-write is serialized on the shared 'timeLog' key lock so concurrent
// flushes — for the same OR different domains — can't clobber each other's write.
export async function addTime(domain, ms, dayKey = todayKey()) {
  const add = Math.max(0, Math.round(ms));
  if (add === 0) return;
  await withLock('timeLog', async () => {
    const { timeLog = {} } = await browser.storage.local.get('timeLog');
    const days = timeLog[domain] || {};
    days[dayKey] = (days[dayKey] || 0) + add;
    timeLog[domain] = days;
    await browser.storage.local.set({ timeLog });
  });
}

// Read-only: { "YYYY-MM-DD": ms } for a domain (whatever is currently stored).
// Production reads the time log via dashboard/analytics.js (whole-log reads), so
// the only callers are the time-log tests — this is the read-side regression
// guard that pins the storage shape, not dead code (keep the export).
export async function queryTime(domain) {
  const { timeLog = {} } = await browser.storage.local.get('timeLog');
  return timeLog[domain] || {};
}

// Prune the time log to a rolling `days`-day window (default 30). Pass days = 1
// to keep only today (used when "Keep history" is off). Empty domains dropped.
export async function pruneOldDays(days = RETENTION_DAYS) {
  await withLock('timeLog', async () => {
    const { timeLog = {} } = await browser.storage.local.get('timeLog');
    let changed = false;
    for (const domain of Object.keys(timeLog)) {
      const dayMap = timeLog[domain];
      for (const dk of Object.keys(dayMap)) {
        if (!isWithinRetention(dk, days)) {
          delete dayMap[dk];
          changed = true;
        }
      }
      if (Object.keys(dayMap).length === 0) {
        delete timeLog[domain];
        changed = true;
      }
    }
    if (changed) await browser.storage.local.set({ timeLog });
  });
}

// Wipe the entire time log (dashboard "Clear all history"), under the lock.
export async function clearAllTime() {
  await withLock('timeLog', async () => {
    await browser.storage.local.set({ timeLog: {} });
  });
}
