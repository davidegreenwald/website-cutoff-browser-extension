// sample-data.mjs — curated sample data for store-listing screenshots.
//
// Pure: buildSampleData(now) -> { settings, visitLog, timeLog }. No browser/DOM,
// matching the project's pure-helper convention (could later gain a unit test).
//
// Dates are computed relative to `now`, so every timestamp/day-key falls inside
// the rolling 30-day retention window and nothing is pruned when a page loads.
// A fixed-seed PRNG keeps successive runs identical, so screenshots are stable.
//
// Storage shapes mirror the runtime exactly:
//   settings : { schemaVersion, sites:[{domain,limit}], trackTime, retainHistory, showDashboard }
//   visitLog : { domain: [ISO timestamp, ...] }                  (background/visit-log.js)
//   timeLog  : { domain: { 'YYYY-MM-DD': milliseconds } }        (background/time-log.js)

const DAYS = 30;

// mulberry32 — small deterministic PRNG so the generated data never changes.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Local YYYY-MM-DD — must match visit-log.js `todayKey` (local wall clock), or
// the dashboard would bucket a seeded day under the wrong date.
function dayKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Hours weighted toward morning / lunch / evening for a believable
// visits-by-hour heatmap rather than a flat block.
const ACTIVE_HOURS = [
  7, 8, 8, 9, 9, 12, 12, 13, 17, 18, 19, 20, 20, 21, 22, 23,
];

// domain + daily limit + a per-day visit range; `today` pins today's count so
// the at-limit red styling is visible in options/popup (reddit & youtube hit it).
const SITES = [
  { domain: 'reddit.com', limit: 3, perDay: [2, 6], today: 3 },
  { domain: 'youtube.com', limit: 2, perDay: [1, 4], today: 2 },
  { domain: 'news.ycombinator.com', limit: 5, perDay: [1, 3], today: 2 },
  { domain: 'x.com', limit: 4, perDay: [0, 3], today: 1 },
];

function randInt(rng, lo, hi) {
  return lo + Math.floor(rng() * (hi - lo + 1));
}

export function buildSampleData(now = new Date()) {
  const rng = mulberry32(0x5c0ffee);
  const visitLog = {};
  const timeLog = {};
  for (const site of SITES) {
    visitLog[site.domain] = [];
    timeLog[site.domain] = {};
  }

  // Walk oldest → newest so timestamps accrue in chronological order.
  for (let i = DAYS - 1; i >= 0; i--) {
    const day = new Date(now);
    day.setDate(now.getDate() - i);
    const key = dayKey(day);
    const weekend = day.getDay() === 0 || day.getDay() === 6;

    for (const site of SITES) {
      let n;
      if (i === 0) {
        n = site.today; // pin today's count for the at-limit styling
      } else {
        n = randInt(rng, site.perDay[0], site.perDay[1]);
        if (weekend) n = Math.round(n * 1.3); // a little heavier on weekends
      }
      if (n <= 0) continue;

      let dayMs = 0;
      for (let v = 0; v < n; v++) {
        const hour = ACTIVE_HOURS[Math.floor(rng() * ACTIVE_HOURS.length)];
        const ts = new Date(
          day.getFullYear(),
          day.getMonth(),
          day.getDate(),
          hour,
          randInt(rng, 0, 59),
          0,
          0,
        );
        visitLog[site.domain].push(ts.toISOString());
        dayMs += randInt(rng, 3, 28) * 60000; // 3–28 min of active time per visit
      }
      // Cap a single day at 3h so per-site totals stay believable.
      timeLog[site.domain][key] = Math.min(dayMs, 3 * 60 * 60000);
    }
  }

  for (const site of SITES) visitLog[site.domain].sort();

  const settings = {
    schemaVersion: 1,
    sites: SITES.map((s) => ({ domain: s.domain, limit: s.limit })),
    trackTime: true,
    retainHistory: true,
    showDashboard: true,
  };

  return { settings, visitLog, timeLog };
}
