// Integration tests for the stateful time-tracker (background/time-tracker.js).
// The PURE decision logic (decideActiveDomain / creditableInterval /
// splitAcrossDays) is covered in time-util.test.mjs; here we exercise the glue:
// credit accounting, the heartbeat stop→reopen, idle-trim, toggle-off flush, and
// the suspension gap discard — against a mocked browser surface and a controllable
// clock.
//
// Each case dynamic-imports the module with a unique query string so its
// top-level addListener() calls re-run against THAT case's mock (re-capturing the
// listeners) and its module state (_lock, injected settings) starts fresh.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installStorage } from './helpers/mock-storage.mjs';
import { todayKey } from '../background/visit-log.js';

const HEARTBEAT = 'time-heartbeat';
const realNow = Date.now;

// Build the mocked browser surface the tracker needs and import a fresh copy.
// Returns { tracker, settings, listeners, alarms, state, setClock, advance }.
async function setupTracker(caseId, opts = {}) {
  const settings = {
    sites: opts.sites ?? [{ domain: 'reddit.com' }],
    trackTime: opts.trackTime ?? true,
  };
  const state = {
    idle: opts.idle ?? 'active',
    focused: opts.focused ?? true,
    windowId: 1,
    activeUrl: opts.activeUrl ?? 'https://www.reddit.com/',
  };
  const listeners = {};
  const alarms = new Map();

  installStorage({ local: {}, session: {} }); // sets globalThis.browser.storage
  Object.assign(globalThis.browser, {
    runtime: {}, // no onSuspend → the optional flush guard is skipped
    idle: {
      setDetectionInterval() {},
      async queryState() {
        return state.idle;
      },
      onStateChanged: { addListener: (fn) => (listeners.idle = fn) },
    },
    windows: {
      WINDOW_ID_NONE: -1,
      async getLastFocused() {
        return { id: state.windowId, focused: state.focused };
      },
      onFocusChanged: { addListener: (fn) => (listeners.focus = fn) },
    },
    tabs: {
      async query() {
        return state.activeUrl != null ? [{ url: state.activeUrl }] : [];
      },
      onActivated: { addListener: (fn) => (listeners.activated = fn) },
      onUpdated: { addListener: (fn) => (listeners.updated = fn) },
      onRemoved: { addListener: (fn) => (listeners.removed = fn) },
    },
    alarms: {
      async get(name) {
        return alarms.get(name);
      },
      async create(name, info) {
        alarms.set(name, { name, ...info });
      },
      async clear(name) {
        return alarms.delete(name);
      },
      onAlarm: { addListener: (fn) => (listeners.alarm = fn) },
    },
  });

  let clock = realNow();
  globalThis.Date.now = () => clock;

  const tracker = await import(`../background/time-tracker.js?case=${caseId}`);
  tracker.initTimeTracker(
    () => settings,
    async () => {},
  );

  return {
    tracker,
    settings,
    listeners,
    alarms,
    state,
    clockBase: clock,
    advance: (ms) => {
      clock += ms;
    },
  };
}

async function sessionDomain() {
  const { activeSession = null } =
    await globalThis.browser.storage.session.get('activeSession');
  return activeSession ? activeSession.domain : null;
}
async function creditedMs(domain, key) {
  const { timeLog = {} } =
    await globalThis.browser.storage.local.get('timeLog');
  return (timeLog[domain] || {})[key] || 0;
}

test.afterEach(() => {
  globalThis.Date.now = realNow;
});

test('startup opens a session when active on a tracked domain', async () => {
  const t = await setupTracker('open');
  await t.tracker.startup();
  assert.equal(await sessionDomain(), 'reddit.com');
});

test('heartbeat credits elapsed active time, then reopens the session', async () => {
  const t = await setupTracker('beat');
  await t.tracker.startup();
  const key = todayKey(new Date(t.clockBase));

  t.advance(120_000); // ~2 min of active reading
  await t.listeners.alarm({ name: HEARTBEAT });
  await t.tracker.recomputeLocked(); // drain the lock chain behind the alarm

  assert.equal(await creditedMs('reddit.com', key), 120_000);
  assert.equal(await sessionDomain(), 'reddit.com'); // reopened, not left closed
});

test('toggling trackTime off flushes the open session and clears it', async () => {
  const t = await setupTracker('toggle');
  await t.tracker.startup();
  const key = todayKey(new Date(t.clockBase));

  t.advance(30_000);
  t.settings.trackTime = false; // user flips the feature off
  await t.tracker.recomputeLocked();

  assert.equal(await creditedMs('reddit.com', key), 30_000); // not lost
  assert.equal(await sessionDomain(), null); // session ended
});

test('going idle credits only up to when the user went idle (idle-trim)', async () => {
  const t = await setupTracker('idle');
  await t.tracker.startup();
  const key = todayKey(new Date(t.clockBase));

  t.advance(60_000);
  t.state.idle = 'idle'; // so the drain recompute won't reopen
  await t.listeners.idle('idle'); // idle.onStateChanged fires after the threshold
  await t.tracker.recomputeLocked();

  // 60s elapsed minus the 15s idle-detection interval = 45s creditable.
  assert.equal(await creditedMs('reddit.com', key), 45_000);
  assert.equal(await sessionDomain(), null);
});

test('a suspension gap beyond the verified window is discarded (no phantom time)', async () => {
  const t = await setupTracker('gap');
  await t.tracker.startup();
  const key = todayKey(new Date(t.clockBase));

  t.advance(200_000); // > MAX_VERIFIED_MS (195s): looks like sleep/eviction
  await t.listeners.alarm({ name: HEARTBEAT });
  await t.tracker.recomputeLocked();

  assert.equal(await creditedMs('reddit.com', key), 0); // nothing banked
});

test('the heartbeat alarm is created while on, cleared when toggled off', async () => {
  const t = await setupTracker('alarm');
  await t.tracker.recomputeLocked(); // _syncHeartbeat runs inside
  assert.ok(t.alarms.has(HEARTBEAT), 'alarm armed while trackTime is on');

  t.settings.trackTime = false;
  await t.tracker.recomputeLocked();
  assert.equal(t.alarms.has(HEARTBEAT), false, 'alarm cleared when off');
});

test('no session opens when the feature is off', async () => {
  const t = await setupTracker('off', { trackTime: false });
  await t.tracker.startup();
  assert.equal(await sessionDomain(), null);
});

test('no session on an untracked active tab', async () => {
  const t = await setupTracker('untracked', {
    activeUrl: 'https://example.org/',
  });
  await t.tracker.startup();
  assert.equal(await sessionDomain(), null);
});

test('credit is written AFTER the session pointer advances (interrupt-safe: never double-credits)', async () => {
  const t = await setupTracker('interrupt');
  await t.tracker.startup(); // opens the reddit session
  const key = todayKey(new Date(t.clockBase));

  // Record the order of the two stores' writes during the next transition.
  const order = [];
  const sess = globalThis.browser.storage.session;
  const loc = globalThis.browser.storage.local;
  const origSessionSet = sess.set.bind(sess);
  const origLocalSet = loc.set.bind(loc);
  sess.set = async (obj) => {
    if ('activeSession' in obj) order.push('pointer');
    return origSessionSet(obj);
  };
  loc.set = async (obj) => {
    if ('timeLog' in obj) order.push('credit');
    return origLocalSet(obj);
  };

  t.advance(60_000);
  t.state.activeUrl = 'https://example.org/'; // leave the tracked domain
  await t.listeners.updated(0, { url: t.state.activeUrl }, { active: true });
  await t.tracker.recomputeLocked();

  // Marker-first: the activeSession pointer is cleared BEFORE the credit lands,
  // so a context death between the two writes loses the in-flight slice instead
  // of re-crediting [oldStart, now) on the next wake (which would inflate totals).
  assert.deepEqual(order, ['pointer', 'credit']);
  assert.equal(await creditedMs('reddit.com', key), 60_000); // credited exactly once
});
