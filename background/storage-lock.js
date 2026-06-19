// storage-lock.js — serialize whole-object read-modify-write per storage KEY.
//
// browser.storage.{local,session} only expose get(wholeObject) / set(wholeObject)
// for a key, so two mutators whose get→mutate→set interleave both read the same
// snapshot and the later set() silently clobbers the earlier write (classic
// last-writer-wins). EVERY mutator of a given key MUST run through
// withLock(key, fn) so they queue on one promise chain. Keyed by the storage
// key string; independent keys never block each other.
//
// Scope/lifetime: in-memory and per-context. It serializes concurrent async
// work WITHIN one background/event-page/service-worker lifetime — which is
// exactly where the interleave happens, because storage is durable and only one
// background context runs at a time (so there is no cross-lifetime write race).
// Cross-context writers (the options/dashboard pages) therefore route their
// mutations through the background via runtime.sendMessage so they share THIS
// chain rather than racing it from another context.

const _chains = new Map();

export function withLock(key, fn) {
  const prev = _chains.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  // `tail` swallows rejections so the chain survives a throwing fn; callers
  // still observe the real result/rejection via the returned `next`. Once
  // settled, drop the map entry if no newer call replaced it, so the map holds
  // at most one live chain per key.
  const tail = next.catch(() => {});
  _chains.set(key, tail);
  tail.then(() => {
    if (_chains.get(key) === tail) _chains.delete(key);
  });
  return next;
}
