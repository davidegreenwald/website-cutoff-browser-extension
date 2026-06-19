// tab-state.js — per-tab "current tracked domain" map in storage.session.
// storage.session is in-memory, cleared on browser restart — same lifetime
// as tab IDs themselves. On startup we rebuild it from tabs.query() so
// existing tabs don't trigger a fresh visit on their next interaction.

import { resolveTrackedDomain } from './domain-match.js';
import { withLock } from './storage-lock.js';

// Read-only; no lock needed.
export async function getTabDomain(tabId) {
  const { tabState = {} } = await browser.storage.session.get('tabState');
  return tabState[tabId] || null;
}

// All three mutators run under the shared 'tabState' key lock: each re-reads the
// whole map INSIDE the lock before writing, so concurrent navigations on
// different tabs merge instead of clobbering each other (the single 'tabState'
// object is read-modify-written whole).
export async function setTabDomain(tabId, domain) {
  await withLock('tabState', async () => {
    const { tabState = {} } = await browser.storage.session.get('tabState');
    tabState[tabId] = domain;
    await browser.storage.session.set({ tabState });
  });
}

export async function clearTabDomain(tabId) {
  await withLock('tabState', async () => {
    const { tabState = {} } = await browser.storage.session.get('tabState');
    if (tabState[tabId] !== undefined) {
      delete tabState[tabId];
      await browser.storage.session.set({ tabState });
    }
  });
}

// Rebuild the whole per-tab map from the LIVE tab list at startup/install so
// pre-existing tabs don't fire a phantom visit on their next interaction.
//
// `queryTabs` is a FUNCTION (e.g. () => browser.tabs.query({})) invoked INSIDE
// the tabState lock — never a pre-fetched array. MV3 gives NO guarantee that
// onStartup/onInstalled finish before webNavigation.onCommitted fires (Chrome
// dispatches events while startup logic is still running — developer.chrome.com
// service-worker "events" doc), so a navigation can commit and call setTabDomain
// mid-backfill. If the snapshot were captured OUTSIDE the lock, that concurrent
// single-entry write would be clobbered by the stale snapshot's whole-map replace
// (a transient phantom-visit window). Querying inside the lock makes the snapshot
// + replace atomic w.r.t. setTabDomain/clearTabDomain: the concurrent write either
// lands first (and the live query then reflects that tab's current URL) or runs
// after us under the same lock. The live list is authoritative, so we whole-
// REPLACE (not merge) — a merge would keep a stale entry for a tab that LEFT a
// tracked domain. (storage.session is cleared on restart/update/reload, so the
// map is normally already empty here; the atomicity is what matters.)
export async function backfillTabState(queryTabs, sites) {
  await withLock('tabState', async () => {
    const tabs = await queryTabs();
    const tabState = {};
    for (const t of tabs) {
      if (!t || typeof t.id !== 'number') continue;
      const d = resolveTrackedDomain(t.url || '', sites);
      if (d) tabState[t.id] = d;
    }
    await browser.storage.session.set({ tabState });
  });
}
