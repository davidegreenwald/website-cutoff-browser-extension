// count-util.js — PURE counting-transition decision (no browser, no storage,
// no DOM). Kept separate from background.js so the "what counts as a visit"
// logic is unit-testable under `node --test` without importing the
// listener-registering background module (mirrors time-util.js).
//
// A "visit" is a transition ONTO a tracked domain. Back/Forward navigations are
// history traversal, not fresh arrivals, so they never record — but tab-state
// must still follow the real destination (see background.js onCommitted and the
// blocker's matching 'forward_back' exemption in blocker.js).

// Decide what the onCommitted counter should do for one navigation.
//   newDomain      — tracked domain the tab is now on, or null (resolveTrackedDomain)
//   currentDomain  — tracked domain the tab was last known to be on, or null
//   isBackForward  — was this a Back/Forward (history) navigation?
// Returns { record, setTab, clearTab }:
//   record  — true → recordVisit(newDomain)
//   setTab  — domain string → setTabDomain(tab, setTab); null → leave as-is
//   clearTab— true → clearTabDomain(tab)
export function decideVisitAction({ newDomain, currentDomain, isBackForward }) {
  if (newDomain && newDomain !== currentDomain) {
    // Transition onto a tracked domain: count it UNLESS it's a Back/Forward
    // traversal, but always point tab-state at the real destination so a later
    // refresh is a no-op and a genuinely fresh re-arrival still counts/blocks.
    return { record: !isBackForward, setTab: newDomain, clearTab: false };
  }
  if (!newDomain && currentDomain) {
    // Tab left the tracked domain.
    return { record: false, setTab: null, clearTab: true };
  }
  // newDomain === currentDomain (refresh / intra-site) or no tracked domain at
  // all → nothing to do.
  return { record: false, setTab: null, clearTab: false };
}
