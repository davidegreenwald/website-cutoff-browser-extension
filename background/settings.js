// settings.js — load/save settings, broadcast changes.
// Settings shape:
//   { schemaVersion: 1,
//     sites: [{ domain: string, limit: number }, ...],
//     trackTime: boolean,       // idle-aware active-time tracking
//     retainHistory: boolean,   // keep a rolling 30-day window (vs today-only)
//     showDashboard: boolean }  // show the statistics-dashboard entry points

export const SCHEMA_VERSION = 1;

// Defaults: every new feature ON. They are local-only and non-blocking, so
// opt-out (not opt-in) maximizes usefulness; each is individually flippable.
//
// SINGLE SOURCE OF TRUTH for the settings shape + defaults. Two mirrors exist by
// necessity and MUST be kept in sync with this object:
//   • dashboard/dashboard.js — imports DEFAULT_SETTINGS (its normalizeSettings
//     reads only the trackTime/retainHistory subset it needs).
//   • options/options.js — a classic <script> (no ES imports), so it re-declares
//     its own DEFAULTS; cannot import this constant.
// test/settings.test.mjs ("defaults when nothing is stored") pins this canonical
// shape so any change here is deliberate.
export const DEFAULT_SETTINGS = {
  schemaVersion: SCHEMA_VERSION,
  sites: [],
  trackTime: true,
  retainHistory: true,
  showDashboard: true,
};

// Coerce a stored flag to boolean, defaulting to `true` when absent/garbage.
// (A real `false` stays false; anything else — undefined, missing — becomes true.)
function flag(v) {
  return v !== false;
}

export async function loadSettings() {
  const { settings } = await browser.storage.local.get('settings');
  if (!settings || typeof settings !== 'object') return { ...DEFAULT_SETTINGS };
  const sites = Array.isArray(settings.sites) ? settings.sites : [];
  // Read-time normalization + flag coercion. NEVER write here — a write would
  // re-trigger storage.onChanged → onSettingsChanged → loadSettings (loop).
  // Old (pre-v1) settings simply get the default flags applied on read; the
  // next legitimate options-page save persists schemaVersion 1.
  return {
    schemaVersion: SCHEMA_VERSION,
    sites: sites
      .filter((s) => s && typeof s.domain === 'string')
      .map((s) => ({
        domain: String(s.domain).toLowerCase().trim(),
        limit: Math.max(1, Math.min(999, Math.floor(Number(s.limit) || 1))),
      })),
    trackTime: flag(settings.trackTime),
    retainHistory: flag(settings.retainHistory),
    showDashboard: flag(settings.showDashboard),
  };
}

// Settings are written ONLY by the options page (options.js writes
// storage.local.settings directly); the background never persists settings (a
// write here would loop through onSettingsChanged → loadSettings). There is thus
// deliberately no saveSettings() export.

// Subscribe to storage changes so the background script's cached settings
// stay current after the options page writes.
export function onSettingsChanged(cb) {
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings) return;
    // Re-normalize via loadSettings to keep one normalization path.
    loadSettings().then(cb);
  });
}
