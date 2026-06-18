// Unit tests for the shared retention window. `now` is injected so the cases are
// deterministic across machines and timezones.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isWithinRetention,
  todayKey,
  countOnDay,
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
