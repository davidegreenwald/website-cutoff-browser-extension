// Unit tests for the pure analytics aggregation, with literal fixtures and an
// injected `now` (Jun 13 2026, local).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  summaryByDomain,
  dailySeriesForDomain,
  dailySeriesOverall,
  totals,
  totalsFromSeries,
  busiestDay,
  busiestDayFromSeries,
  hourOfDayVisits,
} from '../dashboard/analytics.js';

const now = new Date(2026, 5, 13, 12, 0, 0); // Jun 13 2026

const visitLog = {
  'reddit.com': [
    new Date(2026, 5, 13, 9, 30).toISOString(), // today 09:30
    new Date(2026, 5, 13, 14, 15).toISOString(), // today 14:15
    new Date(2026, 5, 12, 22, 0).toISOString(), // yesterday 22:00
  ],
  'news.ycombinator.com': [
    new Date(2026, 5, 13, 9, 45).toISOString(), // today 09:45
  ],
};
const timeLog = {
  'reddit.com': { '2026-06-13': 1847000, '2026-06-12': 600000 },
  'news.ycombinator.com': { '2026-06-13': 120000 },
};
const sites = [
  { domain: 'reddit.com', limit: 3 },
  { domain: 'news.ycombinator.com', limit: 5 },
];

test('summaryByDomain — today only (milliseconds)', () => {
  assert.deepEqual(summaryByDomain(visitLog, timeLog, sites, 1, now), [
    { domain: 'reddit.com', visits: 2, ms: 1847000 },
    { domain: 'news.ycombinator.com', visits: 1, ms: 120000 },
  ]);
});

test('summaryByDomain — 30 days includes prior days', () => {
  const s = summaryByDomain(visitLog, timeLog, sites, 30, now);
  assert.equal(s[0].visits, 3);
  assert.equal(s[0].ms, 2447000); // 1847000 + 600000
});

test('dailySeriesForDomain — zero-filled, length === range, today last', () => {
  const series = dailySeriesForDomain(visitLog, timeLog, 'reddit.com', 7, now);
  assert.equal(series.length, 7);
  assert.equal(series[6].date, '2026-06-13');
  assert.deepEqual(
    { v: series[6].visits, ms: series[6].ms },
    { v: 2, ms: 1847000 },
  );
  assert.equal(series[5].visits, 1); // yesterday
  assert.equal(series[0].visits, 0); // zero-filled
  assert.equal(series[0].ms, 0);
});

test('dailySeriesOverall — sums across domains per day', () => {
  const series = dailySeriesOverall(visitLog, timeLog, sites, 1, now);
  assert.deepEqual(series, [{ date: '2026-06-13', visits: 3, ms: 1967000 }]);
});

test('totals + averages', () => {
  const t = totals(visitLog, timeLog, sites, 1, now);
  assert.equal(t.totalVisits, 3);
  assert.equal(t.totalMs, 1967000);
  assert.equal(t.avgVisitsPerDay, 3);
  assert.equal(t.activeDays, 1);
});

test('busiestDay — by visits (byTime removed)', () => {
  const b = busiestDay(visitLog, timeLog, sites, 30, now);
  assert.deepEqual(b.byVisits, { date: '2026-06-13', visits: 3 });
  assert.equal('byTime' in b, false); // dead computation removed
});

test('totalsFromSeries / busiestDayFromSeries — derive from a precomputed series', () => {
  const series = dailySeriesOverall(visitLog, timeLog, sites, 30, now);
  const t = totalsFromSeries(series, 30);
  assert.equal(t.totalVisits, 4); // today 3 + yesterday 1
  assert.equal(t.totalMs, 2567000); // 1967000 (today) + 600000 (yesterday reddit)
  assert.equal(t.activeDays, 2);
  // The public totals() delegates to the same helper → identical result.
  assert.deepEqual(t, totals(visitLog, timeLog, sites, 30, now));
  assert.deepEqual(busiestDayFromSeries(series).byVisits, {
    date: '2026-06-13',
    visits: 3,
  });
});

test('hourOfDayVisits — buckets by local hour (today)', () => {
  const h = hourOfDayVisits(visitLog, sites, 1, now);
  assert.equal(h.length, 24);
  assert.equal(h[9], 2); // reddit 09:30 + hn 09:45
  assert.equal(h[14], 1); // reddit 14:15
  assert.equal(
    h.reduce((a, b) => a + b, 0),
    3,
  );
});

test('hourOfDayVisits — range filter excludes out-of-window visits', () => {
  // Yesterday's reddit 22:00 visit is in the 7-day window but not the 1-day one.
  const h7 = hourOfDayVisits(visitLog, sites, 7, now);
  assert.equal(h7[22], 1);
  const h1 = hourOfDayVisits(visitLog, sites, 1, now);
  assert.equal(h1[22], 0);
});

test('empty logs produce zeroed results', () => {
  assert.deepEqual(summaryByDomain({}, {}, sites, 30, now), [
    { domain: 'reddit.com', visits: 0, ms: 0 },
    { domain: 'news.ycombinator.com', visits: 0, ms: 0 },
  ]);
});

test('a domain absent from the logs zero-fills (mixed with a populated one)', () => {
  const s = summaryByDomain(visitLog, timeLog, sites, 30, now);
  assert.deepEqual(s[1], {
    domain: 'news.ycombinator.com',
    visits: 1,
    ms: 120000,
  });
  const series = dailySeriesForDomain(
    visitLog,
    timeLog,
    'nonexistent.com',
    7,
    now,
  );
  assert.equal(series.length, 7);
  assert.ok(series.every((d) => d.visits === 0 && d.ms === 0));
});

test('malformed timestamps are ignored, not counted/thrown', () => {
  const bad = {
    'reddit.com': [
      'not-a-date',
      '',
      null,
      new Date(2026, 5, 13, 8, 0).toISOString(),
    ],
  };
  const s = summaryByDomain(
    bad,
    {},
    [{ domain: 'reddit.com', limit: 3 }],
    1,
    now,
  );
  assert.equal(s[0].visits, 1); // only the one valid timestamp
  const h = hourOfDayVisits(bad, [{ domain: 'reddit.com', limit: 3 }], 1, now);
  assert.equal(h[8], 1);
});

test('totals — range=0 guard avoids divide-by-zero', () => {
  const t = totals(visitLog, timeLog, sites, 0, now);
  assert.equal(t.totalVisits, 0);
  assert.equal(t.avgVisitsPerDay, 0);
  assert.equal(t.avgMsPerDay, 0);
  assert.equal(t.activeDays, 0);
});

test('corrupted time-log buckets contribute 0 (no NaN poisoning)', () => {
  // A manual edit / other extension / partial write could leave non-numeric or
  // negative ms in the time log; the num() guard must coerce each to 0 instead
  // of letting one bad bucket NaN-poison every total (parity with the malformed-
  // timestamp handling the visit-log paths already have).
  const badTime = {
    'reddit.com': { '2026-06-13': 'oops', '2026-06-12': NaN },
    'news.ycombinator.com': { '2026-06-13': -500 },
  };
  const s = summaryByDomain(visitLog, badTime, sites, 30, now);
  assert.equal(s[0].ms, 0); // 'oops' + NaN → 0
  assert.equal(s[1].ms, 0); // -500 → 0

  const series = dailySeriesOverall(visitLog, badTime, sites, 30, now);
  assert.ok(series.every((d) => Number.isFinite(d.ms) && d.ms >= 0));
  assert.equal(totalsFromSeries(series, 30).totalMs, 0);

  const reddit = dailySeriesForDomain(visitLog, badTime, 'reddit.com', 30, now);
  assert.ok(reddit.every((d) => Number.isFinite(d.ms) && d.ms >= 0));
});
