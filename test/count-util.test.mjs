// Unit tests for the pure counting-transition decision (background/count-util.js).
// Mirrors the contract used by background.js onCommitted: a visit is a transition
// ONTO a tracked domain, and Back/Forward traversal never records (but still keeps
// tab-state pointed at the real destination).
import test from 'node:test';
import assert from 'node:assert/strict';
import { decideVisitAction } from '../background/count-util.js';

test('fresh transition onto a tracked domain → record + set tab-state', () => {
  assert.deepEqual(
    decideVisitAction({
      newDomain: 'reddit.com',
      currentDomain: null,
      isBackForward: false,
    }),
    { record: true, setTab: 'reddit.com', clearTab: false },
  );
});

test('transition from one tracked domain to another → record + set', () => {
  assert.deepEqual(
    decideVisitAction({
      newDomain: 'reddit.com',
      currentDomain: 'news.ycombinator.com',
      isBackForward: false,
    }),
    { record: true, setTab: 'reddit.com', clearTab: false },
  );
});

test('Back/Forward onto a tracked domain → NO record, but still set tab-state', () => {
  // The phantom-count fix: history traversal must not increment the count, yet
  // tab-state must follow so a subsequent refresh is a no-op and a fresh
  // re-arrival still counts/blocks.
  assert.deepEqual(
    decideVisitAction({
      newDomain: 'reddit.com',
      currentDomain: 'wikipedia.org', // wikipedia untracked → currentDomain stale/null in practice
      isBackForward: true,
    }),
    { record: false, setTab: 'reddit.com', clearTab: false },
  );
});

test('Back/Forward arriving fresh (no prior tracked domain) → NO record, set tab-state', () => {
  assert.deepEqual(
    decideVisitAction({
      newDomain: 'reddit.com',
      currentDomain: null,
      isBackForward: true,
    }),
    { record: false, setTab: 'reddit.com', clearTab: false },
  );
});

test('refresh / intra-site (same tracked domain) → no-op', () => {
  assert.deepEqual(
    decideVisitAction({
      newDomain: 'reddit.com',
      currentDomain: 'reddit.com',
      isBackForward: false,
    }),
    { record: false, setTab: null, clearTab: false },
  );
});

test('same domain via Back/Forward → still a no-op (no double-handle)', () => {
  assert.deepEqual(
    decideVisitAction({
      newDomain: 'reddit.com',
      currentDomain: 'reddit.com',
      isBackForward: true,
    }),
    { record: false, setTab: null, clearTab: false },
  );
});

test('leaving a tracked domain for an untracked one → clear tab-state, no record', () => {
  assert.deepEqual(
    decideVisitAction({
      newDomain: null,
      currentDomain: 'reddit.com',
      isBackForward: false,
    }),
    { record: false, setTab: null, clearTab: true },
  );
});

test('leaving a tracked domain via Back/Forward → still clears tab-state', () => {
  assert.deepEqual(
    decideVisitAction({
      newDomain: null,
      currentDomain: 'reddit.com',
      isBackForward: true,
    }),
    { record: false, setTab: null, clearTab: true },
  );
});

test('untracked → untracked navigation → no-op', () => {
  assert.deepEqual(
    decideVisitAction({
      newDomain: null,
      currentDomain: null,
      isBackForward: false,
    }),
    { record: false, setTab: null, clearTab: false },
  );
});
