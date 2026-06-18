// Integration tests for settings normalization + read-time migration.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installStorage } from './helpers/mock-storage.mjs';
import { loadSettings, SCHEMA_VERSION } from '../background/settings.js';

test('defaults when nothing is stored', async () => {
  installStorage();
  const s = await loadSettings();
  assert.deepEqual(s, {
    schemaVersion: SCHEMA_VERSION,
    sites: [],
    trackTime: true,
    retainHistory: true,
    showDashboard: true,
  });
});

test('legacy settings (sites only) migrate to flags=true WITHOUT writing', async () => {
  const { calls } = installStorage({
    local: { settings: { sites: [{ domain: 'Reddit.com', limit: '5' }] } },
  });
  const s = await loadSettings();
  assert.equal(s.schemaVersion, SCHEMA_VERSION);
  assert.deepEqual(s.sites, [{ domain: 'reddit.com', limit: 5 }]); // lowercased, numeric
  assert.equal(s.trackTime, true);
  assert.equal(s.retainHistory, true);
  assert.equal(s.showDashboard, true);
  // Read-time migration must NOT write (a write would loop via onSettingsChanged).
  assert.equal(calls.localSet, 0);
});

test('explicit false flags are preserved; limit clamped to <=999', async () => {
  installStorage({
    local: {
      settings: {
        sites: [{ domain: 'x.com', limit: 9999 }],
        trackTime: false,
        retainHistory: false,
        showDashboard: false,
      },
    },
  });
  const s = await loadSettings();
  assert.equal(s.trackTime, false);
  assert.equal(s.retainHistory, false);
  assert.equal(s.showDashboard, false);
  assert.equal(s.sites[0].limit, 999);
});

test('malformed settings → defaults', async () => {
  installStorage({ local: { settings: 42 } });
  const s = await loadSettings();
  assert.equal(s.sites.length, 0);
  assert.equal(s.trackTime, true);
});

test('invalid site entries filtered; domain lowercased/trimmed; limit floored to >=1', async () => {
  installStorage({
    local: {
      settings: {
        sites: [{ domain: '  FOO.com ' }, { nope: 1 }, null, { domain: 5 }],
      },
    },
  });
  const s = await loadSettings();
  assert.deepEqual(s.sites, [{ domain: 'foo.com', limit: 1 }]);
});
