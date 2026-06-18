// dashboard.js — statistics page controller.
// Reads storage.local directly (like options.js), recomputes via the pure
// analytics functions, and renders dependency-free SVG charts. Live-updates on
// storage.onChanged so the page reflects new visits/time without a reload.

import {
  summaryByDomain,
  dailySeriesForDomain,
  dailySeriesOverall,
  totals,
  busiestDay,
  hourOfDayVisits,
} from './analytics.js';
import {
  renderBarChart,
  renderLineChart,
  renderHourHeatmap,
} from './charts.js';

const ALL = '__all__';

// ── State ────────────────────────────────────────────────────────────
let settings = { sites: [], trackTime: true, retainHistory: true };
let visitLog = {};
let timeLog = {};
let range = 7;
let trendDomain = ALL;
let trendMetric = 'visits'; // 'visits' | 'time'

// ── Elements ─────────────────────────────────────────────────────────
const emptyEl = document.getElementById('empty');
const contentEl = document.getElementById('content');
const cardsEl = document.getElementById('cards');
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
function fmtDuration(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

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

function renderCards() {
  const t = totals(visitLog, timeLog, settings.sites, range);
  const busiest = busiestDay(visitLog, timeLog, settings.sites, range);
  const cards = [
    {
      k: 'Total visits',
      v: String(t.totalVisits),
      sub: `${t.avgVisitsPerDay.toFixed(1)}/day avg`,
    },
  ];
  if (settings.trackTime) {
    cards.push({
      k: 'Active time',
      v: fmtDuration(t.totalSeconds),
      sub: `${fmtDuration(t.avgSecondsPerDay)}/day avg`,
    });
  }
  cards.push({
    k: 'Active days',
    v: `${t.activeDays} / ${range}`,
    sub: range === 1 ? 'today' : `of last ${range} days`,
  });
  const busy = busiest.byVisits;
  cards.push({
    k: 'Busiest day',
    v: busy ? fmtDate(busy.date) : '—',
    sub: busy ? `${busy.visits} visits` : 'no visits yet',
  });

  cardsEl.replaceChildren();
  for (const c of cards) {
    const div = document.createElement('div');
    div.className = 'stat';
    const k = document.createElement('div');
    k.className = 'stat__key';
    k.textContent = c.k;
    const v = document.createElement('div');
    v.className = 'stat__value';
    v.textContent = c.v;
    const sub = document.createElement('div');
    sub.className = 'stat__sub';
    sub.textContent = c.sub;
    div.append(k, v, sub);
    cardsEl.appendChild(div);
  }
}

function renderVisitsChart() {
  const rows = summaryByDomain(visitLog, timeLog, settings.sites, range)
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

function renderTimeChart() {
  if (!settings.trackTime) {
    timeDisabled.hidden = false;
    chartTime.replaceChildren();
    return;
  }
  timeDisabled.hidden = true;
  const rows = summaryByDomain(visitLog, timeLog, settings.sites, range)
    .map((r) => ({
      label: r.domain,
      value: r.seconds,
      text: fmtDuration(r.seconds),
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
    'No active time recorded in this range yet.',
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

function renderTrendChart() {
  const series =
    trendDomain === ALL
      ? dailySeriesOverall(visitLog, timeLog, settings.sites, range)
      : dailySeriesForDomain(visitLog, timeLog, trendDomain, range);
  const useTime = trendMetric === 'time';
  const data = series.map((d) => ({
    date: fmtDate(d.date),
    value: useTime ? d.seconds : d.visits,
  }));
  const isEmpty = data.every((d) => d.value === 0);
  const who = trendDomain === ALL ? 'all sites' : trendDomain;
  const chart = renderLineChart(data, {
    title: `Daily ${useTime ? 'active time' : 'visits'} — ${who}`,
    valueHeader: useTime ? 'Active time' : 'Visits',
    format: useTime ? fmtDuration : undefined,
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

function populateTrendDomains() {
  const wanted = [ALL, ...settings.sites.map((s) => s.domain)];
  if (!wanted.includes(trendDomain)) trendDomain = ALL;
  trendSelect.replaceChildren();
  for (const val of wanted) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = val === ALL ? 'All sites' : val;
    if (val === trendDomain) opt.selected = true;
    trendSelect.appendChild(opt);
  }
}

function render() {
  const hasSites = settings.sites.length > 0;
  emptyEl.hidden = hasSites;
  contentEl.hidden = !hasSites;
  if (!hasSites) return;

  renderRange();
  populateTrendDomains();
  renderTrendControls();
  renderCards();
  renderVisitsChart();
  renderTimeChart();
  renderTrendChart();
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
  if (
    !confirm(
      'Delete all stored visits and active time? Your site list is kept.',
    )
  )
    return;
  await browser.storage.local.set({ visitLog: {}, timeLog: {} });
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

// Default to the 7-day view; fall back to Today when history is off.
range = 7;
load();
