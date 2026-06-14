// blocked.js — read query params, render the message, and avoid the
// back-button trap by replacing the history entry on load.

const params = new URLSearchParams(location.search);
const domain = params.get('domain') || 'this site';
const count = Number(params.get('count') || 0);
const limit = Number(params.get('limit') || 0);

// Exact message wording from the project brief.
document.getElementById('body').textContent =
  `You have already visited ${domain} ${count} times today. Check again tomorrow.`;

// Time until next local midnight.
function nextMidnight() {
  const d = new Date();
  d.setHours(24, 0, 0, 0);
  return d;
}
function renderReset() {
  const ms = Math.max(0, nextMidnight() - Date.now());
  const hrs = Math.floor(ms / 3_600_000);
  const mins = Math.floor((ms % 3_600_000) / 60_000);
  const limitLine = limit > 0 ? ` (limit: ${limit} per day)` : '';
  document.getElementById('reset').textContent =
    `Resets in ${hrs}h ${mins}m${limitLine}.`;
}
renderReset();
setInterval(renderReset, 30_000);

// "Take me elsewhere" — navigate to a neutral page rather than back to the
// blocked URL. Using replace() so it doesn't leave the blocked page in history.
document.getElementById('home').addEventListener('click', () => {
  window.location.replace('about:blank');
});

// Back-button trap avoidance:
// If the user clicks Back, the browser would try to revisit the blocked URL
// (the one webRequest redirected away from). That triggers the redirect again,
// creating a loop. Replacing the current history entry with the same URL
// doesn't fix the loop on its own — what does fix it is that the underlying
// blocked URL is no longer in history because webRequest cancelled it before
// commit. This call is defensive: it normalizes the entry so query-string
// reloads don't double-fire.
history.replaceState(null, '', location.href);
