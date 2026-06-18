// charts.js — hand-rolled, dependency-free, CSP-safe SVG charts.
//
// Built with createElementNS so they run under the extension page's default CSP
// (script-src 'self'; no inline scripts, no remote libraries). Each builder
// returns { svg, table }: an accessible inline SVG (role="img" + aria-label,
// data elements labelled, decorative shapes aria-hidden) plus a visually-hidden
// <table> data fallback for screen readers. Colors come from CSS custom
// properties (see dashboard.css / styles/base.css), so dark mode is automatic.

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

// Build the screen-reader data table with createElement/textContent only
// (no innerHTML — keeps untrusted domain strings out of any HTML parser).
function buildTable(caption, headers, rows) {
  const table = document.createElement('table');
  table.className = 'visually-hidden';
  const cap = document.createElement('caption');
  cap.textContent = caption;
  table.appendChild(cap);
  const thead = document.createElement('thead');
  const htr = document.createElement('tr');
  for (const h of headers) {
    const th = document.createElement('th');
    th.textContent = h;
    htr.appendChild(th);
  }
  thead.appendChild(htr);
  table.appendChild(thead);
  const tbody = document.createElement('tbody');
  for (const row of rows) {
    const tr = document.createElement('tr');
    for (const cell of row) {
      const td = document.createElement('td');
      td.textContent = String(cell);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  return table;
}

// Horizontal bar chart. data: [{ label, value, text? }]; `text` is the display
// string (defaults to value). `max` is the scale ceiling.
export function renderBarChart(data, max, opts = {}) {
  const title = opts.title || 'Bar chart';
  const W = 480,
    ROW = 30,
    BAR_H = 20,
    PAD_L = 140,
    PAD_R = 60,
    PAD_T = 8;
  const H = Math.max(ROW, data.length * ROW) + PAD_T;
  const scale = Math.max(max, 1);
  const svg = svgEl('svg', {
    viewBox: `0 0 ${W} ${H}`,
    role: 'img',
    'aria-label': title,
    class: 'chart chart--bar',
  });
  svg.style.width = '100%';
  svg.style.height = 'auto';

  data.forEach((d, i) => {
    const y = PAD_T + i * ROW;
    const barW = Math.round(
      (Math.max(0, d.value) / scale) * (W - PAD_L - PAD_R),
    );
    const g = svgEl('g', { role: 'graphics-object' });

    const label = svgEl('text', {
      x: PAD_L - 8,
      y: y + BAR_H / 2,
      'text-anchor': 'end',
      'dominant-baseline': 'middle',
      class: 'chart__label',
    });
    label.textContent = d.label;
    g.appendChild(label);

    const rect = svgEl('rect', {
      x: PAD_L,
      y,
      width: d.value > 0 ? Math.max(barW, 2) : 0,
      height: BAR_H,
      rx: 3,
      class: 'chart__bar',
      role: 'graphics-symbol',
      'aria-roledescription': 'bar',
      'aria-label': `${d.label}: ${d.text ?? d.value}`,
      tabindex: '0',
    });
    g.appendChild(rect);

    const val = svgEl('text', {
      x: PAD_L + Math.max(barW, 0) + 6,
      y: y + BAR_H / 2,
      'dominant-baseline': 'middle',
      class: 'chart__value',
    });
    val.textContent = d.text ?? String(d.value);
    g.appendChild(val);

    svg.appendChild(g);
  });

  const table = buildTable(
    title,
    [opts.labelHeader || 'Item', opts.valueHeader || 'Value'],
    data.map((d) => [d.label, d.text ?? d.value]),
  );
  return { svg, table };
}

// Line/area trend. data: [{ date, value }]. One focusable role="img" summary +
// the data table (not one focusable node per point — keeps tab stops sane).
export function renderLineChart(data, opts = {}) {
  const title = opts.title || 'Trend';
  const fmt = opts.format || ((v) => String(v));
  const W = 480,
    H = 150,
    PAD = { t: 10, r: 12, b: 26, l: 44 };
  const innerW = W - PAD.l - PAD.r,
    innerH = H - PAD.t - PAD.b;
  const n = data.length;
  const maxVal = Math.max(1, ...data.map((d) => d.value));
  const x = (i) => PAD.l + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const y = (v) => PAD.t + innerH - (v / maxVal) * innerH;

  const total = data.reduce((s, d) => s + d.value, 0);
  const summary = `${title}: ${n} days, peak ${fmt(maxVal)}, total ${fmt(total)}`;
  const svg = svgEl('svg', {
    viewBox: `0 0 ${W} ${H}`,
    role: 'img',
    'aria-label': summary,
    class: 'chart chart--line',
    tabindex: '0',
  });
  svg.style.width = '100%';
  svg.style.height = 'auto';

  svg.appendChild(
    svgEl('line', {
      x1: PAD.l,
      y1: PAD.t + innerH,
      x2: PAD.l + innerW,
      y2: PAD.t + innerH,
      class: 'chart__axis',
      'aria-hidden': 'true',
    }),
  );

  if (n > 0) {
    const pts = data.map((d, i) => `${x(i)},${y(d.value)}`).join(' ');
    svg.appendChild(
      svgEl('polygon', {
        points: `${PAD.l},${PAD.t + innerH} ${pts} ${PAD.l + innerW},${PAD.t + innerH}`,
        class: 'chart__area',
        'aria-hidden': 'true',
      }),
    );
    svg.appendChild(
      svgEl('polyline', {
        points: pts,
        class: 'chart__stroke',
        'aria-hidden': 'true',
      }),
    );
  }

  const table = buildTable(
    title,
    [opts.labelHeader || 'Date', opts.valueHeader || 'Value'],
    data.map((d) => [d.date, fmt(d.value)]),
  );
  return { svg, table };
}

// 24-cell hour-of-day intensity strip. hours: number[24]. Cells are decorative
// (aria-hidden); the summary + table carry the data for screen readers.
export function renderHourHeatmap(hours, opts = {}) {
  const title = opts.title || 'Visits by hour';
  const W = 480,
    H = 56,
    PAD = { t: 6, r: 6, b: 18, l: 6 };
  const cols = 24;
  const cellW = (W - PAD.l - PAD.r) / cols;
  const cellH = H - PAD.t - PAD.b;
  const max = Math.max(1, ...hours);
  const hasData = hours.some((v) => v > 0);
  const peak = hasData ? hours.indexOf(Math.max(...hours)) : -1;
  const summary = hasData
    ? `${title}: busiest hour ${peak}:00`
    : `${title}: no data yet`;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${W} ${H}`,
    role: 'img',
    'aria-label': summary,
    class: 'chart chart--heatmap',
  });
  svg.style.width = '100%';
  svg.style.height = 'auto';

  hours.forEach((v, h) => {
    svg.appendChild(
      svgEl('rect', {
        x: PAD.l + h * cellW + 1,
        y: PAD.t,
        width: Math.max(cellW - 2, 1),
        height: cellH,
        rx: 2,
        class: 'chart__cell',
        'aria-hidden': 'true',
        'fill-opacity': v === 0 ? '0.06' : (0.15 + 0.85 * (v / max)).toFixed(3),
      }),
    );
    if (h % 6 === 0) {
      const lbl = svgEl('text', {
        x: PAD.l + h * cellW + 1,
        y: H - 4,
        class: 'chart__axis-label',
      });
      lbl.textContent = `${h}`;
      svg.appendChild(lbl);
    }
  });

  const table = buildTable(
    title,
    ['Hour', 'Visits'],
    hours.map((v, h) => [`${h}:00`, v]),
  );
  return { svg, table };
}
