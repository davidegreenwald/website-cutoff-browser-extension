// blocked.js — read query params, render the message, and avoid the
// back-button trap by replacing the history entry on load.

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

// Back-button trap avoidance:
// If the user clicks Back, the browser would try to revisit the blocked URL
// (the one webRequest redirected away from). That triggers the redirect again,
// creating a loop. Replacing the current history entry with the same URL
// doesn't fix the loop on its own — what does fix it is that the underlying
// blocked URL is no longer in history because webRequest cancelled it before
// commit. This call is defensive: it normalizes the entry so query-string
// reloads don't double-fire.
history.replaceState(null, '', location.href);
