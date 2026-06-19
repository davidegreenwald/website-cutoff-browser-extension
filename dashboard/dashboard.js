// dashboard.js — statistics page controller.
// Reads storage.local directly (like options.js), recomputes via the pure
// analytics functions, and renders dependency-free SVG charts. Live-updates on
// storage.onChanged so the page reflects new visits/time without a reload.

import {
  summaryByDomain,
  dailySeriesForDomain,
  dailySeriesOverall,
  totalsFromSeries,
  busiestDayFromSeries,
  hourOfDayVisits,
} from './analytics.js';
import {
  renderBarChart,
  renderLineChart,
  renderHourHeatmap,
} from './charts.js';
import { DEFAULT_SETTINGS } from '../background/settings.js';
import { fmtMs } from './format.js';

const ALL = '__all__';

// ── State ────────────────────────────────────────────────────────────
// Seed from the canonical defaults (background/settings.js) rather than a local
// literal; normalizeSettings() below reads only the subset the dashboard needs.
let settings = { ...DEFAULT_SETTINGS };
let visitLog = {};
let timeLog = {};
let range = 7;
let trendDomain = ALL;
let trendMetric = 'visits'; // 'visits' | 'time'

// ── Elements ─────────────────────────────────────────────────────────
const emptyEl = document.getElementById('empty');
const contentEl = document.getElementById('content');
// Static stat cards (built in dashboard.html); we only update text + [hidden].
const statVisits = document.getElementById('stat-visits');
const statTime = document.getElementById('stat-time');
const statDays = document.getElementById('stat-days');
const statBusiest = document.getElementById('stat-busiest');
const chartVisits = document.getElementById('chart-visits');
const chartTime = document.getElementById('chart-time');
const timeDisabled = document.getElementById('time-disabled');
const chartTrend = document.getElementById('chart-trend');
const chartHours = document.getElementById('chart-hours');
const trendSelect = document.getElementById('trend-domain');
const statusEl = document.getElementById('status');
const rangeBtns = [...document.querySelectorAll('.segmented__btn[data-range]')];
const metricBtns = [
  ...document.querySelectorAll('.segmented__btn[data-metric]'),
];

// ── Formatting helpers ───────────────────────────────────────────────
// fmtMs (the single ms→display rounding site) is imported from ./format.js so it
// can be unit-tested without a DOM.

function fmtDate(dayKey) {
  const [y, m, d] = dayKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function flashStatus(msg) {
  statusEl.textContent = msg;
  clearTimeout(flashStatus._t);
  flashStatus._t = setTimeout(() => {
    statusEl.textContent = '';
  }, 1500);
}

function setChart(container, result, isEmpty, emptyMsg) {
  container.replaceChildren();
  if (isEmpty) {
    const p = document.createElement('p');
    p.className = 'chart-empty';
    p.textContent = emptyMsg;
    container.appendChild(p);
    return;
  }
  container.appendChild(result.svg);
  container.appendChild(result.table);
}

// ── Persistence ──────────────────────────────────────────────────────
// Deliberate read-only SUBSET of background/settings.js's coercion: the
// dashboard only consumes sites + trackTime + retainHistory (it never writes
// settings), so it doesn't carry showDashboard/schemaVersion. The `!== false`
// flag coercion mirrors settings.js — keep them in sync.
function normalizeSettings(stored) {
  const s = stored && typeof stored === 'object' ? stored : {};
  return {
    sites: Array.isArray(s.sites) ? s.sites : [],
    trackTime: s.trackTime !== false,
    retainHistory: s.retainHistory !== false,
  };
}

async function load() {
  const data = await browser.storage.local.get([
    'settings',
    'visitLog',
    'timeLog',
  ]);
  settings = normalizeSettings(data.settings);
  visitLog = data.visitLog || {};
  timeLog = data.timeLog || {};
  render();
}

// ── Render ───────────────────────────────────────────────────────────
function renderRange() {
  // With history off, only "Today" has data.
  if (!settings.retainHistory && range !== 1) range = 1;
  for (const btn of rangeBtns) {
    const r = Number(btn.dataset.range);
    btn.setAttribute('aria-pressed', String(r === range));
    btn.disabled = !settings.retainHistory && r !== 1;
  }
}

// Update one static card's value + sub text (label is fixed in the HTML).
function setStat(card, value, sub) {
  card.querySelector('.stat__value').textContent = value;
  card.querySelector('.stat__sub').textContent = sub;
}

// HTML-first: the four cards live in dashboard.html. We only set text and
// toggle [hidden] (which removes a card from layout AND the a11y tree). Takes
// the precomputed overall daily series so totals/busiestDay aren't recomputed.
function renderCards(series) {
  const t = totalsFromSeries(series, range);

  setStat(
    statVisits,
    String(t.totalVisits),
    `${t.avgVisitsPerDay.toFixed(1)}/day avg`,
  );

  statTime.hidden = !settings.trackTime;
  if (settings.trackTime) {
    setStat(statTime, fmtMs(t.totalMs), `${fmtMs(t.avgMsPerDay)}/day avg`);
  }

  // Active days and Busiest day are trivial for a single day (Today =
  // 1 active day, busiest = today), so show them only for multi-day ranges.
  const multiDay = range > 1;
  statDays.hidden = !multiDay;
  statBusiest.hidden = !multiDay;
  if (multiDay) {
    setStat(statDays, `${t.activeDays} / ${range}`, `of last ${range} days`);
    const busy = busiestDayFromSeries(series).byVisits;
    setStat(
      statBusiest,
      busy ? fmtDate(busy.date) : '—',
      busy ? `${busy.visits} visits` : 'no visits yet',
    );
  }
}

function renderVisitsChart(summary) {
  const rows = summary
    .map((r) => ({ label: r.domain, value: r.visits, text: String(r.visits) }))
    .sort((a, b) => b.value - a.value); // most-visited first
  const max = Math.max(1, ...rows.map((r) => r.value));
  const isEmpty = rows.every((r) => r.value === 0);
  const chart = renderBarChart(rows, max, {
    title: 'Visits per site',
    labelHeader: 'Site',
    valueHeader: 'Visits',
  });
  setChart(chartVisits, chart, isEmpty, 'No visits in this range yet.');
}

function renderTimeChart(summary) {
  if (!settings.trackTime) {
    timeDisabled.hidden = false;
    chartTime.replaceChildren();
    return;
  }
  timeDisabled.hidden = true;
  const rows = summary
    .map((r) => ({
      label: r.domain,
      value: r.ms,
      text: fmtMs(r.ms),
    }))
    .sort((a, b) => b.value - a.value); // most-time first
  const max = Math.max(1, ...rows.map((r) => r.value));
  const isEmpty = rows.every((r) => r.value === 0);
  const chart = renderBarChart(rows, max, {
    title: 'Active time per site',
    labelHeader: 'Site',
    valueHeader: 'Active time',
  });
  setChart(
    chartTime,
    chart,
    isEmpty,
    'No active time spent recorded in this range yet.',
  );
}

function renderTrendControls() {
  // The time metric is only meaningful when time tracking is on.
  if (!settings.trackTime && trendMetric === 'time') trendMetric = 'visits';
  for (const btn of metricBtns) {
    const m = btn.dataset.metric;
    btn.setAttribute('aria-pressed', String(m === trendMetric));
    btn.disabled = m === 'time' && !settings.trackTime;
  }
}

// `overall` is the precomputed dailySeriesOverall passed by render(); the
// metric/domain change handlers call this with no arg and recompute only the
// ALL series (the single-domain series is always domain-specific).
function renderTrendChart(overall) {
  const series =
    trendDomain === ALL
      ? overall || dailySeriesOverall(visitLog, timeLog, settings.sites, range)
      : dailySeriesForDomain(visitLog, timeLog, trendDomain, range);
  const useTime = trendMetric === 'time';
  const data = series.map((d) => ({
    date: fmtDate(d.date),
    value: useTime ? d.ms : d.visits,
  }));
  const isEmpty = data.every((d) => d.value === 0);
  const who = trendDomain === ALL ? 'all sites' : trendDomain;
  const chart = renderLineChart(data, {
    title: `Daily ${useTime ? 'active time' : 'visits'} — ${who}`,
    valueHeader: useTime ? 'Active time' : 'Visits',
    format: useTime ? fmtMs : undefined,
  });
  setChart(
    chartTrend,
    chart,
    isEmpty,
    `No ${useTime ? 'active time' : 'visits'} in this range yet.`,
  );
}

function renderHoursChart() {
  const hours = hourOfDayVisits(visitLog, settings.sites, range);
  const isEmpty = hours.every((v) => v === 0);
  const chart = renderHourHeatmap(hours, { title: 'Visits by hour' });
  setChart(chartHours, chart, isEmpty, 'No visits in this range yet.');
}

// Rebuild the <option> list only when the site set changes (it's stable across
// range/metric clicks and the ~1/min heartbeat re-render). The selected value
// is synced cheaply every call via trendSelect.value (no DOM rebuild).
let _trendOptionsSig = null;
function populateTrendDomains() {
  const wanted = [ALL, ...settings.sites.map((s) => s.domain)];
  if (!wanted.includes(trendDomain)) trendDomain = ALL;
  const sig = wanted.join('\n');
  if (sig !== _trendOptionsSig) {
    _trendOptionsSig = sig;
    trendSelect.replaceChildren();
    for (const val of wanted) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = val === ALL ? 'All sites' : val;
      trendSelect.appendChild(opt);
    }
  }
  trendSelect.value = trendDomain;
}

function render() {
  const hasSites = settings.sites.length > 0;
  emptyEl.hidden = hasSites;
  contentEl.hidden = !hasSites;
  // The date-range buttons live in the always-visible header, so keep their
  // toggle state (aria-pressed + disabled) in sync even when there are no sites
  // and the rest of render() bails. (The static aria-pressed in dashboard.html
  // seeds the pre-render state; this keeps it correct after range clicks.)
  renderRange();
  if (!hasSites) return;

  populateTrendDomains();
  renderTrendControls();

  // Compute the shared aggregates ONCE, then pass them down. Previously
  // dailySeriesOverall ran 3× (totals + busiestDay + ALL-trend) and
  // summaryByDomain ran 2× (both bar charts) per render.
  const overall = dailySeriesOverall(visitLog, timeLog, settings.sites, range);
  const summary = summaryByDomain(visitLog, timeLog, settings.sites, range);

  renderCards(overall);
  renderVisitsChart(summary);
  renderTimeChart(summary);
  renderTrendChart(overall);
  renderHoursChart();
}

// ── Interactions ─────────────────────────────────────────────────────
for (const btn of rangeBtns) {
  btn.addEventListener('click', () => {
    range = Number(btn.dataset.range);
    render();
  });
}

trendSelect.addEventListener('change', () => {
  trendDomain = trendSelect.value;
  renderTrendChart();
});

for (const btn of metricBtns) {
  btn.addEventListener('click', () => {
    if (btn.disabled) return;
    trendMetric = btn.dataset.metric;
    renderTrendControls();
    renderTrendChart();
  });
}

document
  .getElementById('open-options')
  .addEventListener('click', () => browser.runtime.openOptionsPage());
document
  .getElementById('empty-options')
  .addEventListener('click', () => browser.runtime.openOptionsPage());

document.getElementById('clear-history').addEventListener('click', async () => {
  if (!confirm('Delete all stored visits and active time statistics?')) return;
  // Route through the background so the wipe runs under the visitLog/timeLog
  // locks (this page can't serialize against background writes). The
  // storage.onChanged listener below re-renders once the background clears.
  await browser.runtime.sendMessage({ type: 'clearAll' });
  flashStatus('History cleared');
});

// ── Live updates ─────────────────────────────────────────────────────
let _renderDebounce = null;
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.visitLog) visitLog = changes.visitLog.newValue || {};
  if (changes.timeLog) timeLog = changes.timeLog.newValue || {};
  if (changes.settings) settings = normalizeSettings(changes.settings.newValue);
  // Coalesce a burst of time-log flushes into one render.
  if (_renderDebounce !== null) clearTimeout(_renderDebounce);
  _renderDebounce = setTimeout(() => {
    _renderDebounce = null;
    render();
  }, 100);
});

// `range` defaults to 7 (the 7-day view) at declaration; renderRange() falls back
// to Today when history is off.
load();
