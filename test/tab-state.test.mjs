// Unit tests for the per-tab tracked-domain map (background/tab-state.js).
// The headline case is the startup backfill: it must be ATOMIC with a concurrent
// onCommitted writer, because MV3 gives NO guarantee that onStartup/onInstalled
// finish before webNavigation.onCommitted fires (Chrome dispatches events while
// startup logic is still running). backfillTabState therefore queries the live
// tab list INSIDE the tabState lock (not from a pre-fetched array) and replaces
// the map authoritatively. (See tab-state.js + the Jun-2026 agent-research notes.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { installStorage } from './helpers/mock-storage.mjs';
import {
  getTabDomain,
  setTabDomain,
  clearTabDomain,
  backfillTabState,
} from '../background/tab-state.js';

const SITES = [{ domain: 'reddit.com' }, { domain: 'news.ycombinator.com' }];

test('set / get / clear a tab domain', async () => {
  installStorage({ session: {} });
  assert.equal(await getTabDomain(7), null);
  await setTabDomain(7, 'reddit.com');
  assert.equal(await getTabDomain(7), 'reddit.com');
  await clearTabDomain(7);
  assert.equal(await getTabDomain(7), null);
});

test('backfillTabState rebuilds the map from the live query (resolves subdomains, drops untracked / id-less)', async () => {
  installStorage({ session: {} });
  const queryTabs = async () => [
    { id: 1, url: 'https://www.reddit.com/r/x' }, // tracked via subdomain
    { id: 2, url: 'https://example.org/' }, // untracked → dropped
    { id: 3, url: 'https://news.ycombinator.com/' }, // tracked
    { url: 'https://www.reddit.com/' }, // no numeric id → skipped
  ];
  await backfillTabState(queryTabs, SITES);
  const { tabState } = await globalThis.browser.storage.session.get('tabState');
  assert.deepEqual(tabState, { 1: 'reddit.com', 3: 'news.ycombinator.com' });
});

test('backfillTabState queries INSIDE the tabState lock (atomic with a concurrent setTabDomain)', async () => {
  installStorage({ session: {} });
  // queryTabs reads the map when it's invoked. If the query runs inside the lock,
  // a setTabDomain issued just before (which grabs the lock first) has already
  // committed, so the query observes it — and the live list it returns includes
  // that tab, so the authoritative replace preserves it (no clobber). With the old
  // pre-fetched-array design the snapshot was taken before the lock and could miss
  // the concurrent write entirely.
  let sawConcurrentWrite = false;
  const queryTabs = async () => {
    const { tabState = {} } =
      await globalThis.browser.storage.session.get('tabState');
    sawConcurrentWrite = tabState[2] === 'news.ycombinator.com';
    return [
      { id: 1, url: 'https://www.reddit.com/' },
      { id: 2, url: 'https://news.ycombinator.com/' }, // tab 2's live URL (it just navigated)
    ];
  };
  // setTabDomain(2) is called first → it acquires the tabState lock first.
  const a = setTabDomain(2, 'news.ycombinator.com');
  const b = backfillTabState(queryTabs, SITES);
  await Promise.all([a, b]);

  assert.ok(
    sawConcurrentWrite,
    'backfill queried inside the lock, after the prior write committed',
  );
  // The concurrent write is preserved because the live query reflects tab 2.
  const { tabState } = await globalThis.browser.storage.session.get('tabState');
  assert.deepEqual(tabState, {
    1: 'reddit.com',
    2: 'news.ycombinator.com',
  });
});
