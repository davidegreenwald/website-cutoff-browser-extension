// settings.js — load/save settings, broadcast changes.
// Settings shape: { sites: [{ domain: string, limit: number }, ...] }

const DEFAULT_SETTINGS = { sites: [] };

export async function loadSettings() {
  const { settings } = await browser.storage.local.get('settings');
  if (!settings || !Array.isArray(settings.sites)) return { ...DEFAULT_SETTINGS };
  // Normalize: lowercase domain, clamp limit to positive integer.
  return {
    sites: settings.sites
      .filter(s => s && typeof s.domain === 'string')
      .map(s => ({
        domain: String(s.domain).toLowerCase().trim(),
        limit: Math.max(1, Math.min(999, Math.floor(Number(s.limit) || 1))),
      })),
  };
}

export async function saveSettings(settings) {
  await browser.storage.local.set({ settings });
}

// Subscribe to storage changes so the background script's cached settings
// stay current after the options page writes.
export function onSettingsChanged(cb) {
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings) return;
    // Re-normalize via loadSettings to keep one normalization path.
    loadSettings().then(cb);
  });
}
