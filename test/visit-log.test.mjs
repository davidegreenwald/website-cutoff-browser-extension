// Unit tests for the shared retention window. `now` is injected so the cases are
// deterministic across machines and timezones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installStorage } from './helpers/mock-storage.mjs';
import {
  isWithinRetention,
  todayKey,
  countOnDay,
  recordVisit,
  todayCount,
  clearTodayVisits,
} from '../background/visit-log.js';

test('today is within any window', () => {
  const now = new Date(2026, 5, 13, 12, 0, 0);
  assert.equal(isWithinRetention(todayKey(now), 30, now), true);
  assert.equal(isWithinRetention(todayKey(now), 1, now), true);
});

test('days=1 keeps only today', () => {
  const now = new Date(2026, 5, 13, 12, 0, 0);
  assert.equal(isWithinRetention('2026-06-13', 1, now), true);
  assert.equal(isWithinRetention('2026-06-12', 1, now), false);
});

test('30-day window edges: today plus 29 prior days', () => {
  const now = new Date(2026, 5, 13, 12, 0, 0); // Jun 13 2026
  assert.equal(isWithinRetention('2026-05-15', 30, now), true); // 29 days prior — inclusive
  assert.equal(isWithinRetention('2026-05-14', 30, now), false); // 30 days prior — out
  assert.equal(isWithinRetention('2026-06-14', 30, now), false); // future — out
});

test('year boundary', () => {
  const now = new Date(2026, 0, 1, 9, 0, 0); // Jan 1 2026
  assert.equal(isWithinRetention('2026-01-01', 30, now), true);
  assert.equal(isWithinRetention('2025-12-31', 30, now), true); // 1 day prior
  assert.equal(isWithinRetention('2025-12-03', 30, now), true); // 29 days prior
  assert.equal(isWithinRetention('2025-12-02', 30, now), false); // 30 days prior — out
});

test('DST spring-forward window stays 30 calendar days', () => {
  const now = new Date(2026, 2, 20, 12, 0, 0); // Mar 20 2026 (after US spring-forward Mar 8)
  assert.equal(isWithinRetention('2026-02-19', 30, now), true);
  assert.equal(isWithinRetention('2026-02-18', 30, now), false);
});

test('DST fall-back window stays 30 calendar days', () => {
  const now = new Date(2026, 10, 10, 12, 0, 0); // Nov 10 2026 (after US fall-back Nov 1)
  assert.equal(isWithinRetention('2026-10-12', 30, now), true);
  assert.equal(isWithinRetention('2026-10-11', 30, now), false);
});

test('countOnDay — counts only timestamps on the given day, ignores malformed', () => {
  const now = new Date(2026, 5, 13, 12, 0, 0);
  const key = todayKey(now); // '2026-06-13'
  const arr = [
    new Date(2026, 5, 13, 9, 0).toISOString(),
    new Date(2026, 5, 13, 23, 30).toISOString(),
    new Date(2026, 5, 12, 22, 0).toISOString(), // yesterday — excluded
    'not-a-date',
    null,
  ];
  assert.equal(countOnDay(arr, key), 2);
  assert.equal(countOnDay(undefined, key), 0); // missing domain array
  assert.equal(countOnDay([], key), 0);
});

// Regression for the shared 'visitLog' key lock (H1). recordVisit reads-modifies-
// writes the whole visitLog object; a PER-DOMAIN lock would let concurrent writes
// for DIFFERENT domains read the same snapshot and clobber each other (only the
// last set() survives). The shared key lock serializes them so all three land.
// The storage mock uses structuredClone on get/set, so it actually reproduces
// the interleave (this test fails under a per-domain lock).
test('concurrent recordVisit across different domains does not lose writes (shared visitLog lock)', async () => {
  const { local } = installStorage();
  const ts = new Date(2026, 5, 13, 10, 0).toISOString();
  await Promise.all([
    recordVisit('a.com', ts),
    recordVisit('b.com', ts),
    recordVisit('c.com', ts),
  ]);
  const key = todayKey(new Date(2026, 5, 13, 10, 0));
  const vl = local.get('visitLog');
  assert.equal(countOnDay(vl['a.com'], key), 1);
  assert.equal(countOnDay(vl['b.com'], key), 1);
  assert.equal(countOnDay(vl['c.com'], key), 1);
});

test('clearTodayVisits drops today and keeps prior days', async () => {
  const { local } = installStorage();
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  yesterday.setHours(12, 0, 0, 0); // mid-day to avoid a rollover edge
  await recordVisit('a.com', today.toISOString());
  await recordVisit('a.com', yesterday.toISOString());
  await clearTodayVisits();
  assert.equal(await todayCount('a.com'), 0); // today's entry gone
  assert.equal((local.get('visitLog')['a.com'] || []).length, 1); // yesterday kept
});
