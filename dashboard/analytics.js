// analytics.js — PURE aggregation over the visit log + time log.
//
// No browser.*, no storage, no DOM — every function is (plainData, range, now)
// → value, so it is unit-testable with literal fixtures under `node --test`.
//
// Units: the time log stores MILLISECONDS and these functions return and sum
// MILLISECONDS end to end — no rounding happens here. Callers floor ms→seconds
// exactly once at the display boundary (dashboard.js fmtMs), so the per-site,
// per-day, card, and trend totals all reconcile to the same underlying ms
// (flooring at multiple grouping boundaries would let them disagree by sub-
// second remainders). `range` = number of days inclusive of today (1 = Today,
// 7, 30). `now` is injectable for testing; it defaults to the current time.
//
// Data-model note: visit-log entries are ISO timestamps, so hour-of-day is
// derivable (hourOfDayVisits). The time log is per-DAY integer buckets with no
// sub-day resolution, so there is intentionally no hour-of-day for active time.

import { todayKey } from '../background/visit-log.js';

// Day keys for the last `range` days (inclusive of today), oldest-first.
export function lastNDayKeys(range, now = new Date()) {
  const keys = [];
  for (let i = range - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - i);
    keys.push(todayKey(d));
  }
  return keys;
}

// Map of dayKey → visit count for one domain's ISO-timestamp array.
function visitsByDay(arr) {
  const m = new Map();
  for (const ts of arr || []) {
    const d = new Date(ts);
    if (isNaN(d.getTime())) continue;
    const k = todayKey(d);
    m.set(k, (m.get(k) || 0) + 1);
  }
  return m;
}

// Per-domain rollup for the summary table + bar charts. One row per site, in
// the given sites order. → [{ domain, visits, ms }]
export function summaryByDomain(
  visitLog,
  timeLog,
  sites,
  range,
  now = new Date(),
) {
  const keys = lastNDayKeys(range, now);
  const keySet = new Set(keys);
  return (sites || []).map(({ domain }) => {
    let visits = 0;
    for (const ts of visitLog[domain] || []) {
      const d = new Date(ts);
      if (!isNaN(d.getTime()) && keySet.has(todayKey(d))) visits++;
    }
    const dayMap = timeLog[domain] || {};
    let ms = 0;
    for (const k of keys) ms += dayMap[k] || 0;
    return { domain, visits, ms };
  });
}

// Daily series for ONE domain. → [{ date, visits, ms }] oldest-first,
// length === range, zero-filled.
export function dailySeriesForDomain(
  visitLog,
  timeLog,
  domain,
  range,
  now = new Date(),
) {
  const keys = lastNDayKeys(range, now);
  const vmap = visitsByDay(visitLog[domain]);
  const dayMap = timeLog[domain] || {};
  return keys.map((date) => ({
    date,
    visits: vmap.get(date) || 0,
    ms: dayMap[date] || 0,
  }));
}

// Daily series summed across ALL configured domains. Same shape/length as above.
export function dailySeriesOverall(
  visitLog,
  timeLog,
  sites,
  range,
  now = new Date(),
) {
  const keys = lastNDayKeys(range, now);
  const domains = (sites || []).map((s) => s.domain);
  const vmaps = domains.map((domain) => visitsByDay(visitLog[domain]));
  return keys.map((date) => {
    let visits = 0,
      ms = 0;
    domains.forEach((domain, i) => {
      visits += vmaps[i].get(date) || 0;
      ms += (timeLog[domain] || {})[date] || 0;
    });
    return { date, visits, ms };
  });
}

// Totals + averages over a PRECOMPUTED overall daily series. Split from
// totals() so a render that already holds the series (see dashboard.render)
// derives totals + busiestDay without recomputing dailySeriesOverall.
// avg* divide by `range` calendar days; activeDays = days with any visit or time.
// Returns MILLISECONDS (totalMs/avgMsPerDay); the display layer floors to seconds.
export function totalsFromSeries(series, range) {
  let totalVisits = 0,
    totalMs = 0,
    activeDays = 0;
  for (const d of series) {
    totalVisits += d.visits;
    totalMs += d.ms;
    if (d.visits > 0 || d.ms > 0) activeDays++;
  }
  return {
    totalVisits,
    totalMs,
    avgVisitsPerDay: range > 0 ? totalVisits / range : 0,
    avgMsPerDay: range > 0 ? totalMs / range : 0,
    activeDays,
  };
}

export function totals(visitLog, timeLog, sites, range, now = new Date()) {
  return totalsFromSeries(
    dailySeriesOverall(visitLog, timeLog, sites, range, now),
    range,
  );
}

// Busiest day BY VISITS over a precomputed overall daily series.
// → { byVisits } ({ date, visits } or null when the range has no visits).
// (Busiest-by-time was removed: no UI surface consumed it.)
export function busiestDayFromSeries(series) {
  let byVisits = null;
  for (const d of series) {
    if (d.visits > 0 && (!byVisits || d.visits > byVisits.visits))
      byVisits = { date: d.date, visits: d.visits };
  }
  return { byVisits };
}

export function busiestDay(visitLog, timeLog, sites, range, now = new Date()) {
  return busiestDayFromSeries(
    dailySeriesOverall(visitLog, timeLog, sites, range, now),
  );
}

// Visit count per local hour-of-day (0..23) across the range. VISITS ONLY.
export function hourOfDayVisits(visitLog, sites, range, now = new Date()) {
  const keySet = new Set(lastNDayKeys(range, now));
  const hours = new Array(24).fill(0);
  for (const { domain } of sites || []) {
    for (const ts of visitLog[domain] || []) {
      const d = new Date(ts);
      if (isNaN(d.getTime()) || !keySet.has(todayKey(d))) continue;
      hours[d.getHours()]++;
    }
  }
  return hours;
}
