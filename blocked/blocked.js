// blocked.js — read query params and render the "limit reached" message.
//
// The back-button bounce loop is NOT solved here. It's prevented upstream: on
// Firefox webRequest cancels the at-limit URL pre-commit (it never enters
// history), and on Chrome the blocker + counter both exempt 'forward_back'
// navigations (background/blocker.js, background/background.js) so a Back press
// neither re-redirects nor re-counts. This page is a passive, JS-light dead end.

const params = new URLSearchParams(location.search);
const domain = params.get('domain') || 'this site';
const count = Number(params.get('count') || 0);
const limit = Number(params.get('limit') || 0);

// Calm, non-punitive wording.
const visits = count === 1 ? 'time' : 'times';
document.getElementById('body').textContent =
  `You have already visited ${domain} ${count} ${visits} today. Phew. Take a break.`;

// Per-day limit — static for the life of this page, so render it once.
const limitEl = document.getElementById('limit');
if (limit > 0) limitEl.textContent = `Limit: ${limit} per day`;
else limitEl.hidden = true;

// Time until next local midnight (counts always reset at local midnight).
function nextMidnight() {
  const d = new Date();
  d.setHours(24, 0, 0, 0);
  return d;
}
function renderReset() {
  const ms = Math.max(0, nextMidnight() - Date.now());
  const hrs = Math.floor(ms / 3_600_000);
  const mins = Math.floor((ms % 3_600_000) / 60_000);
  document.getElementById('reset').textContent =
    `Resets at midnight (${hrs}h ${mins}m)`;
}
renderReset();
setInterval(renderReset, 30_000);

// The only way off this page is to change the limit. Opening Options keeps the
// blocked tab a dead end on purpose (reuses the popup/dashboard pattern).
document
  .getElementById('edit-limit')
  .addEventListener('click', () => browser.runtime.openOptionsPage());
