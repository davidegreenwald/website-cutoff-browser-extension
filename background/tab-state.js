// tab-state.js — per-tab "current tracked domain" map in storage.session.
// storage.session is in-memory, cleared on browser restart — same lifetime
// as tab IDs themselves. On startup we rebuild it from tabs.query() so
// existing tabs don't trigger a fresh visit on their next interaction.

import { resolveTrackedDomain } from './domain-match.js';

export async function getTabDomain(tabId) {
  const { tabState = {} } = await browser.storage.session.get('tabState');
  return tabState[tabId] || null;
}

export async function setTabDomain(tabId, domain) {
  const { tabState = {} } = await browser.storage.session.get('tabState');
  tabState[tabId] = domain;
  await browser.storage.session.set({ tabState });
}

export async function clearTabDomain(tabId) {
  const { tabState = {} } = await browser.storage.session.get('tabState');
  if (tabState[tabId] !== undefined) {
    delete tabState[tabId];
    await browser.storage.session.set({ tabState });
  }
}

export async function backfillTabState(tabs, sites) {
  const tabState = {};
  for (const t of tabs) {
    if (!t || typeof t.id !== 'number') continue;
    const d = resolveTrackedDomain(t.url || '', sites);
    if (d) tabState[t.id] = d;
  }
  await browser.storage.session.set({ tabState });
}
