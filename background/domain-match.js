// domain-match.js — URL → tracked domain resolution.
// resolveTrackedDomain(url, sites) returns the tracked-domain string that
// matches the URL's hostname (exact or subdomain), or null.

export function resolveTrackedDomain(url, sites) {
  if (!url || !Array.isArray(sites) || sites.length === 0) return null;
  let hostname;
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!hostname) return null;
  // Most-specific match wins: with overlapping entries (e.g. reddit.com AND
  // old.reddit.com), the LONGEST matching domain owns the host so resolution is
  // deterministic rather than dependent on array order. For the common case (no
  // overlap) there is at most one match, so this is identical to first-match.
  let best = null;
  for (const { domain } of sites) {
    if (!domain) continue;
    if (hostname === domain || hostname.endsWith('.' + domain)) {
      if (!best || domain.length > best.length) best = domain;
    }
  }
  return best;
}

// Skip our own extension pages so we never count or block them.
export function isExtensionUrl(url) {
  if (!url) return false;
  return url.startsWith(browser.runtime.getURL(''));
}
