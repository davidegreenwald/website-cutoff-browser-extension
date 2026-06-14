// visit-log.js — daily visit counting in storage.local.
// Visit log shape: { "reddit.com": ["2026-05-24T...","..."], ... }
// Day key derived at read time from local wall-clock parts → DST-safe.

export function todayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export async function todayCount(domain) {
  const { visitLog = {} } = await browser.storage.local.get('visitLog');
  const key = todayKey();
  const arr = visitLog[domain] || [];
  let n = 0;
  for (const ts of arr) {
    const d = new Date(ts);
    if (!isNaN(d.getTime()) && todayKey(d) === key) n++;
  }
  return n;
}

export async function recordVisit(domain, isoTs) {
  await _withDomainLock(domain, async () => {
    const { visitLog = {} } = await browser.storage.local.get('visitLog');
    const arr = visitLog[domain] || [];
    arr.push(isoTs);
    visitLog[domain] = arr;
    await browser.storage.local.set({ visitLog });
  });
}

export async function pruneOldDays() {
  const { visitLog = {} } = await browser.storage.local.get('visitLog');
  const key = todayKey();
  let changed = false;
  for (const d of Object.keys(visitLog)) {
    const before = visitLog[d].length;
    visitLog[d] = visitLog[d].filter(ts => {
      const dt = new Date(ts);
      return !isNaN(dt.getTime()) && todayKey(dt) === key;
    });
    if (visitLog[d].length !== before) changed = true;
  }
  if (changed) await browser.storage.local.set({ visitLog });
}

// Per-domain promise chain to serialize read-modify-write on visitLog[domain].
// Two tabs racing to the same domain at the same instant won't lose updates.
const _locks = new Map();
function _withDomainLock(domain, fn) {
  const prev = _locks.get(domain) || Promise.resolve();
  const next = prev.then(fn, fn);
  _locks.set(domain, next.finally(() => {
    if (_locks.get(domain) === next) _locks.delete(domain);
  }));
  return next;
}
