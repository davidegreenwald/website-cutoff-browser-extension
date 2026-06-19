// popup.js — at-a-glance counts. Asks background for a snapshot
// (so we always read fresh, normalized state).

function fmtDuration(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

async function init() {
  document.getElementById('open-options').addEventListener('click', () => {
    browser.runtime.openOptionsPage();
    window.close();
  });

  const statsBtn = document.getElementById('open-stats');
  statsBtn.addEventListener('click', () => {
    browser.tabs.create({
      url: browser.runtime.getURL('dashboard/dashboard.html'),
    });
    window.close();
  });

  const [snapshot, tabs] = await Promise.all([
    browser.runtime
      .sendMessage({ type: 'getSnapshot' })
      .catch(() => ({ sites: [], showDashboard: true, trackTime: true })),
    browser.tabs.query({ active: true, currentWindow: true }),
  ]);

  // Show the statistics entry point only when the dashboard feature is enabled.
  statsBtn.hidden = snapshot.showDashboard === false;

  const activeTab = tabs[0];
  const activeHost = (() => {
    if (!activeTab || !activeTab.url) return null;
    try {
      return new URL(activeTab.url).hostname.toLowerCase();
    } catch {
      return null;
    }
  })();

  // Find the tracked-domain entry matching the active tab, if any. Most-specific
  // (longest domain) wins, mirroring resolveTrackedDomain, so an overlapping
  // config (reddit.com + old.reddit.com) attributes the host to the same row the
  // background would — the popup can't disagree with the counter/blocker.
  const activeSite = activeHost
    ? (snapshot.sites
        .filter(
          (s) => activeHost === s.domain || activeHost.endsWith('.' + s.domain),
        )
        .sort((a, b) => b.domain.length - a.domain.length)[0] ?? null)
    : null;

  if (activeSite) {
    document.getElementById('active-site').hidden = false;
    document.getElementById('active-domain').textContent = activeSite.domain;
    const countEl = document.getElementById('active-count');
    countEl.textContent = `${activeSite.count} / ${activeSite.limit}`;
    if (activeSite.count >= activeSite.limit)
      countEl.classList.add('panel__value--at-limit');

    // Today's active time for this site (when time tracking is enabled).
    if (
      snapshot.trackTime !== false &&
      typeof activeSite.seconds === 'number'
    ) {
      const timeEl = document.getElementById('active-time');
      timeEl.textContent = `${fmtDuration(activeSite.seconds)} today`;
      timeEl.hidden = false;
    }
  }

  const list = document.getElementById('sites-list');
  list.replaceChildren();
  if (snapshot.sites.length === 0) {
    const li = document.createElement('li');
    li.className = 'site-list__empty';
    li.textContent = 'No sites yet — open options to add one.';
    list.appendChild(li);
    return;
  }
  for (const s of snapshot.sites) {
    const li = document.createElement('li');
    li.className = 'site-list__item';
    const d = document.createElement('span');
    d.className = 'site-list__domain';
    d.textContent = s.domain;
    const c = document.createElement('span');
    c.className =
      'site-list__count' +
      (s.count >= s.limit ? ' site-list__count--at-limit' : '');
    c.textContent = `${s.count} / ${s.limit}`;
    li.appendChild(d);
    li.appendChild(c);
    list.appendChild(li);
  }
}

init();
