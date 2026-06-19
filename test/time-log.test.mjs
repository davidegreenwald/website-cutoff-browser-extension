// Integration tests for the time-log storage layer against an in-memory
// browser.storage mock (no listeners/timers involved).
import test from 'node:test';
import assert from 'node:assert/strict';
import { installStorage } from './helpers/mock-storage.mjs';
import { todayKey } from '../background/visit-log.js';
import { addTime, queryTime, pruneOldDays } from '../background/time-log.js';

function dayKeyAgo(n) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return todayKey(d);
}

test('addTime accumulates ms per domain/day', async () => {
  installStorage();
  await addTime('reddit.com', 1000, '2026-06-13');
  await addTime('reddit.com', 500, '2026-06-13');
  await addTime('reddit.com', 200, '2026-06-12');
  const q = await queryTime('reddit.com');
  assert.equal(q['2026-06-13'], 1500);
  assert.equal(q['2026-06-12'], 200);
});

test('addTime ignores zero/negative durations', async () => {
  installStorage();
  await addTime('x.com', 0, '2026-06-13');
  await addTime('x.com', -50, '2026-06-13');
  assert.deepEqual(await queryTime('x.com'), {});
});

test('addTime rounds fractional ms', async () => {
  installStorage();
  await addTime('x.com', 1499.6, '2026-06-13');
  assert.equal((await queryTime('x.com'))['2026-06-13'], 1500);
});

test('concurrent addTime for the same domain accumulates without loss (shared timeLog lock)', async () => {
  installStorage();
  await Promise.all([
    addTime('r.com', 100, '2026-06-13'),
    addTime('r.com', 100, '2026-06-13'),
    addTime('r.com', 100, '2026-06-13'),
  ]);
  assert.equal((await queryTime('r.com'))['2026-06-13'], 300);
});

// Regression for the shared 'timeLog' key lock (H1): concurrent flushes for
// DIFFERENT domains read-modify-write the same timeLog object, so a per-domain
// lock would clobber. The shared key lock serializes them. (Fails per-domain.)
test('concurrent addTime across different domains does not lose writes (shared timeLog lock)', async () => {
  installStorage();
  await Promise.all([
    addTime('a.com', 100, '2026-06-13'),
    addTime('b.com', 100, '2026-06-13'),
    addTime('c.com', 100, '2026-06-13'),
  ]);
  assert.equal((await queryTime('a.com'))['2026-06-13'], 100);
  assert.equal((await queryTime('b.com'))['2026-06-13'], 100);
  assert.equal((await queryTime('c.com'))['2026-06-13'], 100);
});

test('pruneOldDays keeps the rolling window and drops emptied domains', async () => {
  installStorage();
  await addTime('a.com', 1000, dayKeyAgo(0));
  await addTime('a.com', 1000, dayKeyAgo(40)); // outside 30-day window
  await addTime('b.com', 1000, dayKeyAgo(45)); // fully outside → domain dropped
  await pruneOldDays(30);
  const a = await queryTime('a.com');
  assert.equal(a[dayKeyAgo(0)], 1000);
  assert.equal(a[dayKeyAgo(40)], undefined);
  assert.deepEqual(await queryTime('b.com'), {});
});

test('pruneOldDays(1) keeps only today', async () => {
  installStorage();
  await addTime('a.com', 1000, dayKeyAgo(0));
  await addTime('a.com', 1000, dayKeyAgo(1));
  await pruneOldDays(1);
  const a = await queryTime('a.com');
  assert.equal(a[dayKeyAgo(0)], 1000);
  assert.equal(a[dayKeyAgo(1)], undefined);
});
