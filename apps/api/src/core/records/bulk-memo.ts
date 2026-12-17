import { AsyncLocalStorage } from 'node:async_hooks';

const scope = new AsyncLocalStorage<Map<string, Promise<unknown>>>();

/**
 * Lets a bulk writer (the importer) say "metadata will not change during this call", so per-row lookups of object
 * definitions, validation rules and the default programme run once per batch instead of once per row.
 * Outside `runBulk` every call goes straight through, so normal requests never see stale data.
 */
export function runBulk<T>(fn: () => Promise<T>): Promise<T> {
  return scope.run(new Map(), fn);
}

export function memoInBulk<T>(key: string, load: () => Promise<T>): Promise<T> {
  const m = scope.getStore();
  if (!m) return load();
  let p = m.get(key) as Promise<T> | undefined;
  if (!p) {
    p = load();
    m.set(key, p);
    p.catch(() => m.delete(key));
  }
  return p;
}
