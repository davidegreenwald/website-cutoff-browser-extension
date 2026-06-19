// format.js — PURE display formatters (no browser, no DOM), so they're
// unit-testable under `node --test`. Kept out of dashboard.js (which touches the
// DOM at module load and can't be imported by a test).

// Format a non-negative duration in SECONDS as "Hh Mm" / "Mm" / "Ss". Negative
// or fractional input is clamped/floored. The shared core for both time displays.
export function fmtHMS(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

// The SINGLE ms→display rounding site: analytics.js carries MILLISECONDS end to
// end and we floor to whole seconds exactly once here. So each displayed figure
// is floored exactly once from its OWN underlying ms (no per-segment double-floor
// drift). This does NOT make independently-floored siblings sum exactly — e.g.
// the per-site bars vs the card total can differ by up to (n-1)s — which is
// inherent to flooring and accepted for analytics-only display. (popup.js has a
// seconds-based mirror, fmtDuration, because it's a classic <script> and can't
// import this.)
export function fmtMs(ms) {
  return fmtHMS(ms / 1000);
}
