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

export async function backfillTabState(tabs, sites) {
  await withLock('tabState', async () => {
    const tabState = {};
    for (const t of tabs) {
      if (!t || typeof t.id !== 'number') continue;
      const d = resolveTrackedDomain(t.url || '', sites);
      if (d) tabState[t.id] = d;
    }
    await browser.storage.session.set({ tabState });
  });
}
