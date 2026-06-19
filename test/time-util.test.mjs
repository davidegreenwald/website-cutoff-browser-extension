// Unit tests for the pure time-tracking helpers: the midnight split, the active-
// domain decision gate, and the creditable-interval (gap/sliver) logic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  splitAcrossDays,
  decideActiveDomain,
  creditableInterval,
  UNKNOWN,
} from '../background/time-util.js';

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
  const end = at(2026, 5, 14, 0, 0, 30); // 30s after midnight
  const out = splitAcrossDays(start, end);
  assert.deepEqual(out, [
    ['2026-06-13', 60000],
    ['2026-06-14', 30000],
  ]);
  assert.equal(out[0][1] + out[1][1], end - start);
});

test('two crossings span a full middle day', () => {
  const start = at(2026, 5, 13, 23, 0, 0);
  const end = at(2026, 5, 15, 1, 0, 0);
  const out = splitAcrossDays(start, end);
  assert.equal(out.length, 3);
  assert.deepEqual(
    out.map((c) => c[0]),
    ['2026-06-13', '2026-06-14', '2026-06-15'],
  );
  assert.equal(out[1][1], 24 * 3600 * 1000); // full middle day (no DST that day)
  assert.equal(
    out.reduce((s, c) => s + c[1], 0),
    end - start,
  );
});

// ── decideActiveDomain ──────────────────────────────────────────────────
const SITES = [{ domain: 'reddit.com', limit: 3 }];
const ACTIVE = {
  trackTime: true,
  idleState: 'active',
  windowFocused: true,
  windowId: 1,
  windowIdNone: -1,
  activeTabUrl: 'https://www.reddit.com/',
  sites: SITES,
};

test('decideActiveDomain: active on a tracked (sub)domain', () => {
  assert.equal(decideActiveDomain(ACTIVE), 'reddit.com');
});
test('decideActiveDomain: untracked URL → null', () => {
  assert.equal(
    decideActiveDomain({ ...ACTIVE, activeTabUrl: 'https://example.com/' }),
    null,
  );
});
test('decideActiveDomain: trackTime off → null', () => {
  assert.equal(decideActiveDomain({ ...ACTIVE, trackTime: false }), null);
});
test('decideActiveDomain: idle/locked → null', () => {
  assert.equal(decideActiveDomain({ ...ACTIVE, idleState: 'idle' }), null);
  assert.equal(decideActiveDomain({ ...ACTIVE, idleState: 'locked' }), null);
});
test('decideActiveDomain: unfocused window / WINDOW_ID_NONE → null', () => {
  assert.equal(decideActiveDomain({ ...ACTIVE, windowFocused: false }), null);
  assert.equal(decideActiveDomain({ ...ACTIVE, windowId: -1 }), null);
});
test('decideActiveDomain: no active tab → null; empty/about:blank → UNKNOWN (keep session)', () => {
  assert.equal(decideActiveDomain({ ...ACTIVE, activeTabUrl: null }), null);
  assert.equal(decideActiveDomain({ ...ACTIVE, activeTabUrl: '' }), UNKNOWN);
  assert.equal(
    decideActiveDomain({ ...ACTIVE, activeTabUrl: 'about:blank' }),
    UNKNOWN,
  );
});

// ── creditableInterval ──────────────────────────────────────────────────
// Mirrors time-tracker's MAX_VERIFIED_MS = 3*HEARTBEAT_MS + IDLE_INTERVAL_MS
// (195s) and MIN_SEGMENT_MS (2s). Keep in sync with time-tracker.js.
const CR = { maxVerifiedMs: 195000, minSegmentMs: 2000 };

test('creditableInterval: a normal span is credited in full', () => {
  assert.deepEqual(creditableInterval(1000, 61000, CR), {
    start: 1000,
    end: 61000,
  });
});
test('creditableInterval: a sub-minimum sliver is discarded', () => {
  assert.equal(creditableInterval(1000, 2500, CR), null);
});
// Chrome heartbeat-slip regression (M5): a late wake-up that stretches one real
// cycle to ~2 min is genuine active time and must be credited, not dropped as a
// sleep gap (it WAS dropped under the old 75s threshold).
test('creditableInterval: a delayed-heartbeat span (~2 min) is credited', () => {
  assert.deepEqual(creditableInterval(1000, 1000 + 120000, CR), {
    start: 1000,
    end: 1000 + 120000,
  });
});
test('creditableInterval: a span at the threshold is credited; just past it is dropped', () => {
  assert.ok(creditableInterval(0, 195000, CR)); // == maxVerifiedMs → credited
  assert.equal(creditableInterval(0, 195001, CR), null); // 1ms past → dropped
});
test('creditableInterval: a span well beyond the verified window (real sleep) is discarded', () => {
  assert.equal(creditableInterval(1000, 1000 + 3_600_000, CR), null);
});
test('creditableInterval: zero/negative elapsed → null', () => {
  assert.equal(creditableInterval(5000, 5000, CR), null);
  assert.equal(creditableInterval(5000, 1000, CR), null);
});
