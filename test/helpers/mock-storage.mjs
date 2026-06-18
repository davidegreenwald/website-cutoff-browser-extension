// Minimal in-memory browser.storage mock for node tests. Uses structuredClone on
// get/set to mimic the real API's structured-clone semantics (so a missing
// write is actually observable, not papered over by shared references).
// Returns { local, session, calls } where `calls` counts set() invocations.

export function installStorage(initial = {}) {
  const local = new Map(Object.entries(initial.local || {}));
  const session = new Map(Object.entries(initial.session || {}));
  const calls = { localSet: 0, sessionSet: 0 };

  const area = (map, kind) => ({
    async get(keys) {
      if (keys == null) {
        const o = {};
        for (const [k, v] of map) o[k] = structuredClone(v);
        return o;
      }
      if (typeof keys === 'string') {
        return map.has(keys) ? { [keys]: structuredClone(map.get(keys)) } : {};
      }
      if (Array.isArray(keys)) {
        const o = {};
        for (const k of keys)
          if (map.has(k)) o[k] = structuredClone(map.get(k));
        return o;
      }
      const o = {};
      for (const k of Object.keys(keys))
        o[k] = map.has(k) ? structuredClone(map.get(k)) : keys[k];
      return o;
    },
    async set(obj) {
      calls[`${kind}Set`]++;
      for (const k of Object.keys(obj)) map.set(k, structuredClone(obj[k]));
    },
    async remove(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) map.delete(k);
    },
  });

  globalThis.browser = {
    storage: {
      local: area(local, 'local'),
      session: area(session, 'session'),
      onChanged: { addListener() {} },
    },
  };
  return { local, session, calls };
}
