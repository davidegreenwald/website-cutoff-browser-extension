// Unit tests for the display-boundary + chart-scale math:
//   • format.js   — fmtHMS / fmtMs (the single ms→seconds rounding site)
//   • charts.js   — fmtHour12 (12-hour labels) + yAxisTicks (line-chart scale)
// These are the pure pieces behind the dashboard's numbers; the SVG-building
// functions need a DOM and are exercised manually (see README test matrix).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fmtHMS, fmtMs } from '../dashboard/format.js';
import { fmtHour12, yAxisTicks } from '../dashboard/charts.js';

test('fmtHMS: hours / minutes / seconds boundaries', () => {
  assert.equal(fmtHMS(0), '0s');
  assert.equal(fmtHMS(1), '1s');
  assert.equal(fmtHMS(59), '59s');
  assert.equal(fmtHMS(60), '1m'); // exactly a minute → no seconds shown
  assert.equal(fmtHMS(61), '1m'); // seconds dropped once minutes appear
  assert.equal(fmtHMS(3599), '59m');
  assert.equal(fmtHMS(3600), '1h 0m'); // exactly an hour → minutes shown as 0
  assert.equal(fmtHMS(3661), '1h 1m');
  assert.equal(fmtHMS(7325), '2h 2m');
});

test('fmtHMS: negative and fractional input is clamped/floored', () => {
  assert.equal(fmtHMS(-5), '0s');
  assert.equal(fmtHMS(59.9), '59s'); // floor, not round
});

test('fmtMs: floors ms→seconds exactly once', () => {
  assert.equal(fmtMs(0), '0s');
  assert.equal(fmtMs(999), '0s'); // sub-second floors to 0
  assert.equal(fmtMs(1000), '1s');
  assert.equal(fmtMs(1999), '1s'); // floor, not round
  assert.equal(fmtMs(60_000), '1m');
  assert.equal(fmtMs(3_600_000), '1h 0m');
  assert.equal(fmtMs(-1000), '0s'); // clamp negative
});

test('fmtMs reconciles with fmtHMS at the second boundary', () => {
  for (const ms of [0, 500, 1000, 61_000, 3_661_000, 7_325_400]) {
    assert.equal(fmtMs(ms), fmtHMS(Math.floor(ms / 1000)));
  }
});

test('fmtHour12: 12-hour clock labels across the day', () => {
  assert.equal(fmtHour12(0), '12 a.m.'); // midnight
  assert.equal(fmtHour12(1), '1 a.m.');
  assert.equal(fmtHour12(11), '11 a.m.');
  assert.equal(fmtHour12(12), '12 p.m.'); // noon
  assert.equal(fmtHour12(13), '1 p.m.');
  assert.equal(fmtHour12(18), '6 p.m.');
  assert.equal(fmtHour12(23), '11 p.m.');
});

test('fmtHour12: the four heatmap axis ticks match the README/docs', () => {
  assert.deepEqual([0, 6, 12, 18].map(fmtHour12), [
    '12 a.m.',
    '6 a.m.',
    '12 p.m.',
    '6 p.m.',
  ]);
});

test('yAxisTicks: normal range → 0 / half / peak', () => {
  assert.deepEqual(yAxisTicks(10), [0, 5, 10]);
  assert.deepEqual(yAxisTicks(2), [0, 1, 2]);
  assert.deepEqual(yAxisTicks(100), [0, 50, 100]);
});

test('yAxisTicks: tiny ranges dedupe (no repeated/!empty ticks)', () => {
  // peak of 1: round(0.5) = 1, so {0,1,1} → [0,1] (the half collapses onto peak)
  assert.deepEqual(yAxisTicks(1), [0, 1]);
  // half rounds up: round(3*0.5)=round(1.5)=2
  assert.deepEqual(yAxisTicks(3), [0, 2, 3]);
});

test('yAxisTicks: always starts at 0 and ends at the peak; no NaN', () => {
  for (const max of [1, 2, 3, 7, 30, 999]) {
    const ticks = yAxisTicks(max);
    assert.equal(ticks[0], 0);
    assert.equal(ticks[ticks.length - 1], max);
    assert.ok(ticks.every((t) => Number.isFinite(t)));
  }
});
