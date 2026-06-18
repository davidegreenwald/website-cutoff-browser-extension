// options.js — site list management.
// Reads/writes browser.storage.local.{settings, visitLog}.
// The background script picks up changes via storage.onChanged automatically.

const tbody = document.getElementById('sites-body');
const emptyMsg = document.getElementById('empty');
const errEl = document.getElementById('error');
const statusEl = document.getElementById('status');
const form = document.getElementById('add-site');
const clearBtn = document.getElementById('clear-today');

// Feature toggles (mirror of background/settings.js schema).
const trackTimeEl = document.getElementById('toggle-track-time');
const retainHistoryEl = document.getElementById('toggle-retain-history');
const showDashboardEl = document.getElementById('toggle-show-dashboard');
const openDashboardBtn = document.getElementById('open-dashboard');

// Keep in sync with background/settings.js DEFAULT_SETTINGS.
const SCHEMA_VERSION = 1;
const DEFAULTS = {
  schemaVersion: SCHEMA_VERSION,
  sites: [],
  trackTime: true,
  retainHistory: true,
  showDashboard: true,
};

// Merge stored settings over defaults so feature flags are NEVER dropped on
// load/save/live-update. (Previously this kept only `sites`, which silently
// wiped the flags on the next add/edit.)
function normalizeSettings(stored) {
  const s = stored && typeof stored === 'object' ? stored : {};
  return {
    ...DEFAULTS,
    ...s,
    schemaVersion: SCHEMA_VERSION,
    sites: Array.isArray(s.sites) ? s.sites : [],
    trackTime: s.trackTime !== false,
    retainHistory: s.retainHistory !== false,
    showDashboard: s.showDashboard !== false,
  };
}

// ── State ────────────────────────────────────────────────────────────
let settings = { ...DEFAULTS };
let visitLog = {};

// ── Date helper (mirror of background/visit-log.js) ──────────────────
function todayKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function todayCount(domain) {
  const key = todayKey();
  const arr = visitLog[domain] || [];
  let n = 0;
  for (const ts of arr) {
    const d = new Date(ts);
    if (!isNaN(d.getTime()) && todayKey(d) === key) n++;
  }
  return n;
}

// ── Domain normalization & validation ────────────────────────────────
function normalizeDomain(input) {
  let d = String(input || '')
    .trim()
    .toLowerCase();
  d = d.replace(/^https?:\/\//, '');
  d = d.replace(/^www\./, '');
  d = d.split('/')[0]; // drop path if pasted
  d = d.split('?')[0]; // drop query
  d = d.split('#')[0]; // drop fragment
  d = d.replace(/:\d+$/, ''); // drop port
  return d;
}

function validateDomain(d) {
  if (!d) return 'Enter a domain.';
  if (d === 'localhost') return 'Local addresses are not supported.';
  if (/^\d+\.\d+\.\d+\.\d+$/.test(d)) return 'IP addresses are not supported.';
  if (d.includes('*')) return 'Wildcards are not supported.';
  if (!/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(d))
    return 'That doesn’t look like a valid domain.';
  return null;
}

function validateLimit(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 1 || v > 999 || !Number.isInteger(v)) {
    return 'Limit must be a whole number between 1 and 999.';
  }
  return null;
}

// ── Render ───────────────────────────────────────────────────────────
function render() {
  tbody.replaceChildren();
  if (settings.sites.length === 0) {
    emptyMsg.hidden = false;
    return;
  }
  emptyMsg.hidden = true;
  for (const site of settings.sites) {
    const tr = document.createElement('tr');
    tr.className = 'site-table__row';

    const tdDomain = document.createElement('td');
    tdDomain.className = 'site-table__cell site-table__cell--domain';
    tdDomain.textContent = site.domain;
    tr.appendChild(tdDomain);

    const tdLimit = document.createElement('td');
    tdLimit.className = 'site-table__cell site-table__cell--limit';
    const limitInput = document.createElement('input');
    limitInput.type = 'number';
    limitInput.className = 'control';
    limitInput.min = '1';
    limitInput.max = '999';
    limitInput.value = String(site.limit);
    limitInput.addEventListener('input', () =>
      onLimitInput(site.domain, limitInput),
    );
    tdLimit.appendChild(limitInput);
    tr.appendChild(tdLimit);

    const tdCount = document.createElement('td');
    tdCount.className = 'site-table__cell site-table__cell--count';
    const count = todayCount(site.domain);
    tdCount.textContent = `${count} / ${site.limit}`;
    if (count >= site.limit)
      tdCount.classList.add('site-table__cell--at-limit');
    tr.appendChild(tdCount);

    const tdActions = document.createElement('td');
    tdActions.className = 'site-table__cell site-table__cell--actions';
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'button button--remove';
    rm.textContent = 'Remove';
    rm.addEventListener('click', () => onRemove(site.domain));
    tdActions.appendChild(rm);
    tr.appendChild(tdActions);

    tbody.appendChild(tr);
  }
}

// ── Persistence ──────────────────────────────────────────────────────
async function load() {
  const data = await browser.storage.local.get(['settings', 'visitLog']);
  settings = normalizeSettings(data.settings);
  visitLog = data.visitLog || {};
  render();
  renderFeatures();
}

async function save() {
  await browser.storage.local.set({ settings });
  flashStatus('Saved');
}

function flashStatus(msg) {
  statusEl.textContent = msg;
  clearTimeout(flashStatus._t);
  flashStatus._t = setTimeout(() => {
    statusEl.textContent = '';
  }, 1500);
}

// ── Interactions ─────────────────────────────────────────────────────
form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  errEl.textContent = '';
  const fd = new FormData(form);
  const domain = normalizeDomain(fd.get('domain'));
  const limit = Number(fd.get('limit'));

  const dErr = validateDomain(domain);
  if (dErr) {
    errEl.textContent = dErr;
    return;
  }
  const lErr = validateLimit(limit);
  if (lErr) {
    errEl.textContent = lErr;
    return;
  }
  if (settings.sites.some((s) => s.domain === domain)) {
    errEl.textContent = `${domain} is already in the list.`;
    return;
  }

  settings.sites.push({ domain, limit });
  settings.sites.sort((a, b) => a.domain.localeCompare(b.domain));
  await save();
  form.reset();
  form.elements.limit.value = '3';
  render();
});

// Debounced limit-edit handler. 300ms after the last keystroke we persist.
const _limitTimers = new Map();
function onLimitInput(domain, input) {
  clearTimeout(_limitTimers.get(domain));
  const t = setTimeout(async () => {
    const v = Number(input.value);
    const err = validateLimit(v);
    if (err) {
      input.setCustomValidity(err);
      input.reportValidity();
      return;
    }
    input.setCustomValidity('');
    const site = settings.sites.find((s) => s.domain === domain);
    if (site && site.limit !== v) {
      site.limit = v;
      await save();
      render(); // updates the "Today" cell's at-limit state
    }
  }, 300);
  _limitTimers.set(domain, t);
}

async function onRemove(domain) {
  settings.sites = settings.sites.filter((s) => s.domain !== domain);
  // We intentionally keep visitLog[domain] — re-adding restores the count today.
  await save();
  render();
}

clearBtn.addEventListener('click', async () => {
  if (!confirm('Clear today’s visit counts for all sites?')) return;
  // Drop today's entries; keep nothing else either (older entries are pruned by background).
  const key = todayKey();
  const next = {};
  for (const d of Object.keys(visitLog)) {
    next[d] = (visitLog[d] || []).filter((ts) => {
      const dt = new Date(ts);
      return !isNaN(dt.getTime()) && todayKey(dt) !== key;
    });
  }
  visitLog = next;
  await browser.storage.local.set({ visitLog });
  flashStatus('Today cleared');
  render();
});

// ── Feature toggles ──────────────────────────────────────────────────
function renderFeatures() {
  trackTimeEl.checked = settings.trackTime !== false;
  retainHistoryEl.checked = settings.retainHistory !== false;
  showDashboardEl.checked = settings.showDashboard !== false;
  openDashboardBtn.hidden = settings.showDashboard === false;
}

async function onToggle(key, checked) {
  if (settings[key] === checked) return;
  settings[key] = checked;
  await save(); // writes the full settings object (flags preserved)
  renderFeatures();
}

trackTimeEl.addEventListener('change', () =>
  onToggle('trackTime', trackTimeEl.checked),
);
retainHistoryEl.addEventListener('change', () =>
  onToggle('retainHistory', retainHistoryEl.checked),
);
showDashboardEl.addEventListener('change', () =>
  onToggle('showDashboard', showDashboardEl.checked),
);

openDashboardBtn.addEventListener('click', () => {
  browser.tabs.create({
    url: browser.runtime.getURL('dashboard/dashboard.html'),
  });
});

// Live refresh if storage changes from elsewhere (e.g. background prune).
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.visitLog) visitLog = changes.visitLog.newValue || {};
  if (changes.settings) settings = normalizeSettings(changes.settings.newValue);
  render();
  renderFeatures();
});

load();
