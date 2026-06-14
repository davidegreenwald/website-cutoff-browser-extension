// Unit tests for the midnight-splitting helper that attributes active time to
// the correct local day(s).
import test from 'node:test';
import assert from 'node:assert/strict';
import { splitAcrossDays } from '../background/time-util.js';

const at = (y, mo, d, h, mi, s = 0) => new Date(y, mo, d, h, mi, s).getTime();

test('zero or negative elapsed yields no chunks', () => {
  const t = at(2026, 5, 13, 10, 0);
  assert.deepEqual(splitAcrossDays(t, t), []);
  assert.deepEqual(splitAcrossDays(t + 1000, t), []);
});

test('interval within one day is a single chunk', () => {
  const start = at(2026, 5, 13, 10, 0, 0);
  const end = at(2026, 5, 13, 10, 1, 30); // 90s
  assert.deepEqual(splitAcrossDays(start, end), [['2026-06-13', 90000]]);
});

test('one midnight crossing splits into two chunks summing to the total', () => {
  const start = at(2026, 5, 13, 23, 59, 0); // 60s before midnight
  const end = at(2026, 5, 14, 0, 0, 30);    // 30s after midnight
  const out = splitAcrossDays(start, end);
  assert.deepEqual(out, [['2026-06-13', 60000], ['2026-06-14', 30000]]);
  assert.equal(out[0][1] + out[1][1], end - start);
});

test('two crossings span a full middle day', () => {
  const start = at(2026, 5, 13, 23, 0, 0);
  const end = at(2026, 5, 15, 1, 0, 0);
  const out = splitAcrossDays(start, end);
  assert.equal(out.length, 3);
  assert.deepEqual(out.map(c => c[0]), ['2026-06-13', '2026-06-14', '2026-06-15']);
  assert.equal(out[1][1], 24 * 3600 * 1000); // full middle day (no DST that day)
  assert.equal(out.reduce((s, c) => s + c[1], 0), end - start);
});
