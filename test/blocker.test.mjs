// Unit tests for the cross-browser blocker seam (background/blocker.js).
// The block DECISION is shared; only the interception MECHANISM differs by
// browser. These exercise both: mode selection from the loaded manifest, the
// Chrome tabs.update() path, and the Firefox webRequest path — with a mocked
// `browser` so no real browser is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installStorage } from './helpers/mock-storage.mjs';
import * as blocker from '../background/blocker.js';

const FF_PERMS = [
  'storage',
  'webNavigation',
  'webRequest',
  'webRequestBlocking',
  'alarms',
  'idle',
];
const CHROME_PERMS = ['storage', 'webNavigation', 'alarms', 'idle'];

// N visit timestamps for *today* → todayCount() returns N (countOnDay keys on
// the local day, and "now" is always today).
function todayStamps(n) {
  const now = new Date().toISOString();
  return Array.from({ length: n }, () => now);
}

// Build the mocked browser surface the blocker needs and wire the blocker.
// kind: 'firefox' (blocking webRequest available) | 'chrome' (not).
function setup({ kind, sites = [], tabState = {}, visitLog = {} }) {
  installStorage({ local: { visitLog }, session: { tabState } });

  const tabsUpdateCalls = [];
  const addListenerCalls = [];

  globalThis.browser.runtime = {
    id: 'website-cutoff@test',
    getManifest: () => ({
      permissions: kind === 'firefox' ? FF_PERMS : CHROME_PERMS,
    }),
    getURL: (path) => `ext://website-cutoff/${path}`,
  };
  globalThis.browser.tabs = {
    async update(tabId, info) {
      tabsUpdateCalls.push({ tabId, info });
    },
  };
  if (kind === 'firefox') {
    globalThis.browser.webRequest = {
      onBeforeRequest: {
        addListener: (...args) => addListenerCalls.push(args),
      },
    };
  }

  const mode = blocker.initBlocker({
    getSettings: () => ({ sites }),
    ensureReady: async () => {},
  });
  return { mode, tabsUpdateCalls, addListenerCalls };
}

test('initBlocker: Firefox → webRequest mode, registers a blocking main_frame listener', () => {
  const { mode, addListenerCalls } = setup({
    kind: 'firefox',
    sites: [{ domain: 'reddit.com', limit: 3 }],
  });
  assert.equal(mode, 'webRequest');
  assert.equal(addListenerCalls.length, 1);
  const [, filter, extra] = addListenerCalls[0];
  assert.deepEqual(filter.types, ['main_frame']);
  assert.deepEqual(extra, ['blocking']);
});

test('initBlocker: Chrome → tabsUpdate mode, registers NO webRequest listener', () => {
  const { mode, addListenerCalls } = setup({
    kind: 'chrome',
    sites: [{ domain: 'reddit.com', limit: 3 }],
  });
  assert.equal(mode, 'tabsUpdate');
  assert.equal(addListenerCalls.length, 0);
});

test('Chrome: a fresh at-limit arrival is redirected and reported blocked', async () => {
  const { tabsUpdateCalls } = setup({
    kind: 'chrome',
    sites: [{ domain: 'reddit.com', limit: 3 }],
    visitLog: { 'reddit.com': todayStamps(3) },
    tabState: { 7: 'wikipedia.org' }, // arriving from elsewhere
  });
  const blocked = await blocker.interceptNavigation({
    tabId: 7,
    url: 'https://www.reddit.com/r/x',
  });
  assert.equal(blocked, true);
  assert.equal(tabsUpdateCalls.length, 1);
  assert.equal(tabsUpdateCalls[0].tabId, 7);
  assert.match(tabsUpdateCalls[0].info.url, /blocked\/blocked\.html/);
  assert.match(tabsUpdateCalls[0].info.url, /domain=reddit\.com/);
  assert.match(tabsUpdateCalls[0].info.url, /count=3/);
  assert.match(tabsUpdateCalls[0].info.url, /limit=3/);
});

test('Chrome: a Back/Forward navigation to an at-limit site is NOT re-blocked (breaks the loop)', async () => {
  const { tabsUpdateCalls } = setup({
    kind: 'chrome',
    sites: [{ domain: 'reddit.com', limit: 3 }],
    visitLog: { 'reddit.com': todayStamps(3) }, // at limit
    tabState: { 7: 'wikipedia.org' }, // would be a fresh transition…
  });
  const blocked = await blocker.interceptNavigation({
    tabId: 7,
    url: 'https://www.reddit.com/r/x',
    transitionQualifiers: ['forward_back'], // …but it's a Back/Forward traversal
  });
  assert.equal(blocked, false); // not blocked → no redirect → no bounce loop
  assert.equal(tabsUpdateCalls.length, 0);
});

test('Chrome: a refresh / in-site navigation on the same domain is never blocked', async () => {
  const { tabsUpdateCalls } = setup({
    kind: 'chrome',
    sites: [{ domain: 'reddit.com', limit: 3 }],
    visitLog: { 'reddit.com': todayStamps(5) }, // well over limit
    tabState: { 7: 'reddit.com' }, // already on reddit → not a transition
  });
  const blocked = await blocker.interceptNavigation({
    tabId: 7,
    url: 'https://www.reddit.com/r/y',
  });
  assert.equal(blocked, false);
  assert.equal(tabsUpdateCalls.length, 0);
});

test('Chrome: an under-limit arrival is allowed (counter records it)', async () => {
  const { tabsUpdateCalls } = setup({
    kind: 'chrome',
    sites: [{ domain: 'reddit.com', limit: 3 }],
    visitLog: { 'reddit.com': todayStamps(2) },
    tabState: {},
  });
  const blocked = await blocker.interceptNavigation({
    tabId: 7,
    url: 'https://www.reddit.com/',
  });
  assert.equal(blocked, false);
  assert.equal(tabsUpdateCalls.length, 0);
});

test('Chrome: an untracked domain is ignored', async () => {
  const { tabsUpdateCalls } = setup({
    kind: 'chrome',
    sites: [{ domain: 'reddit.com', limit: 3 }],
  });
  const blocked = await blocker.interceptNavigation({
    tabId: 7,
    url: 'https://example.org/',
  });
  assert.equal(blocked, false);
  assert.equal(tabsUpdateCalls.length, 0);
});

test('Firefox: interceptNavigation is a no-op (the webRequest listener blocks pre-commit)', async () => {
  const { tabsUpdateCalls } = setup({
    kind: 'firefox',
    sites: [{ domain: 'reddit.com', limit: 3 }],
    visitLog: { 'reddit.com': todayStamps(9) },
    tabState: { 7: 'wikipedia.org' },
  });
  const blocked = await blocker.interceptNavigation({
    tabId: 7,
    url: 'https://www.reddit.com/',
  });
  assert.equal(blocked, false); // must not double-handle on the Firefox path
  assert.equal(tabsUpdateCalls.length, 0);
});

test('Firefox: the webRequest listener redirects an at-limit arrival', async () => {
  const { addListenerCalls } = setup({
    kind: 'firefox',
    sites: [{ domain: 'reddit.com', limit: 3 }],
    visitLog: { 'reddit.com': todayStamps(3) },
    tabState: { 7: 'wikipedia.org' },
  });
  const listener = addListenerCalls[0][0];
  const res = await listener({ tabId: 7, url: 'https://www.reddit.com/' });
  assert.ok(res && typeof res.redirectUrl === 'string');
  assert.match(res.redirectUrl, /blocked\/blocked\.html/);
  assert.match(res.redirectUrl, /domain=reddit\.com/);
  assert.match(res.redirectUrl, /limit=3/);
});

test('Chrome: the limit is SOFT across simultaneous cross-tab arrivals (accepted +1 bound)', async () => {
  // One below the limit. decideBlock reads the count but never writes it, so two
  // fresh arrivals in DIFFERENT tabs both read count=2 (<3) and are both allowed;
  // the onCommitted counter then records both → the daily count reaches limit+1.
  // This is the documented soft bound (see decideBlock in blocker.js), not a hard
  // cap — pinned here so any future "make it exact" change updates this test.
  const { tabsUpdateCalls } = setup({
    kind: 'chrome',
    sites: [{ domain: 'reddit.com', limit: 3 }],
    visitLog: { 'reddit.com': todayStamps(2) }, // one below the limit
    tabState: { 7: 'wikipedia.org', 8: 'wikipedia.org' },
  });
  const a = await blocker.interceptNavigation({
    tabId: 7,
    url: 'https://www.reddit.com/',
  });
  const b = await blocker.interceptNavigation({
    tabId: 8,
    url: 'https://www.reddit.com/',
  });
  assert.equal(a, false); // both allowed at decision time (count 2 < limit 3)…
  assert.equal(b, false); // …because the blocker reads but never increments
  assert.equal(tabsUpdateCalls.length, 0);
});
