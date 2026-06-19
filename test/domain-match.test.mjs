// Unit tests for resolveTrackedDomain — exact/subdomain matching and the
// most-specific (longest-domain) resolution for overlapping config.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveTrackedDomain } from '../background/domain-match.js';

const sites = (...domains) => domains.map((domain) => ({ domain }));

test('exact and subdomain matches resolve; unrelated hosts do not', () => {
  const s = sites('reddit.com');
  assert.equal(resolveTrackedDomain('https://reddit.com/', s), 'reddit.com');
  assert.equal(
    resolveTrackedDomain('https://www.reddit.com/r/x', s),
    'reddit.com',
  );
  assert.equal(
    resolveTrackedDomain('https://old.reddit.com/', s),
    'reddit.com',
  );
  assert.equal(resolveTrackedDomain('https://example.com/', s), null);
  // not a substring/suffix trick: "notreddit.com" must not match "reddit.com"
  assert.equal(resolveTrackedDomain('https://notreddit.com/', s), null);
});

test('no match for empty/invalid input or empty site list', () => {
  assert.equal(resolveTrackedDomain('', sites('reddit.com')), null);
  assert.equal(resolveTrackedDomain('not a url', sites('reddit.com')), null);
  assert.equal(resolveTrackedDomain('https://reddit.com/', []), null);
});

test('overlapping entries: the most-specific (longest) domain wins, order-independent', () => {
  const a = sites('reddit.com', 'old.reddit.com');
  const b = sites('old.reddit.com', 'reddit.com'); // reversed
  // The overlapping host resolves to the more-specific entry either way.
  assert.equal(
    resolveTrackedDomain('https://old.reddit.com/', a),
    'old.reddit.com',
  );
  assert.equal(
    resolveTrackedDomain('https://old.reddit.com/', b),
    'old.reddit.com',
  );
  // A host only the parent covers still resolves to the parent.
  assert.equal(
    resolveTrackedDomain('https://www.reddit.com/', a),
    'reddit.com',
  );
  assert.equal(
    resolveTrackedDomain('https://www.reddit.com/', b),
    'reddit.com',
  );
});
