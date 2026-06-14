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
  for (const { domain } of sites) {
    if (!domain) continue;
    if (hostname === domain || hostname.endsWith('.' + domain)) return domain;
  }
  return null;
}

// Skip our own extension pages so we never count or block them.
export function isExtensionUrl(url) {
  if (!url) return false;
  return url.startsWith(browser.runtime.getURL(''));
}
