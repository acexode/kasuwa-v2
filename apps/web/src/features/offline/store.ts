/**
 * Tiny key-value store over buckets. IndexedDB in the browser, memory in tests and when IndexedDB is blocked
 * (private windows, strict settings): the app then simply behaves as online-only.
 */
export type Store = {
  get<T>(bucket: string, key: string): Promise<T | undefined>;
  put<T>(bucket: string, key: string, value: T): Promise<void>;
  del(bucket: string, key: string): Promise<void>;
  all<T>(bucket: string): Promise<T[]>;
  clear(bucket?: string): Promise<void>;
};

export const BUCKETS = ['queue', 'records', 'tasks', 'meta'] as const;

export function memoryStore(): Store {
  const data = new Map<string, Map<string, unknown>>();
  const b = (name: string) => data.get(name) ?? data.set(name, new Map()).get(name)!;
  return {
    get: async <T,>(bucket: string, key: string) => b(bucket).get(key) as T | undefined,
    put: async (bucket, key, value) => void b(bucket).set(key, structuredClone(value)),
    del: async (bucket, key) => void b(bucket).delete(key),
    all: async <T,>(bucket: string) => [...b(bucket).values()] as T[],
    clear: async (bucket) => (bucket ? void b(bucket).clear() : void data.clear()),
  };
}

const req = <T,>(r: IDBRequest<T>): Promise<T> => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });

export function idbStore(name = 'kasuwa-offline'): Store {
  let dbp: Promise<IDBDatabase> | null = null;
  const open = (): Promise<IDBDatabase> => {
    dbp ??= new Promise((ok, fail) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => { for (const b of BUCKETS) if (!r.result.objectStoreNames.contains(b)) r.result.createObjectStore(b); };
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
    return dbp;
  };
  const store = async (bucket: string, mode: IDBTransactionMode) => (await open()).transaction(bucket, mode).objectStore(bucket);
  return {
    get: async <T,>(bucket: string, key: string) => req(await store(bucket, 'readonly').then((s) => s.get(key))) as Promise<T | undefined>,
    put: async (bucket, key, value) => void (await req(await store(bucket, 'readwrite').then((s) => s.put(value, key)))),
    del: async (bucket, key) => void (await req(await store(bucket, 'readwrite').then((s) => s.delete(key)))),
    all: async <T,>(bucket: string) => req(await store(bucket, 'readonly').then((s) => s.getAll())) as Promise<T[]>,
    clear: async (bucket) => {
      for (const b of bucket ? [bucket] : BUCKETS) await req(await store(b, 'readwrite').then((s) => s.clear()));
    },
  };
}

let shared: Store | null = null;
/** The app-wide store; falls back to memory when IndexedDB is unavailable. */
export function appStore(): Store {
  if (shared) return shared;
  try {
    shared = typeof indexedDB === 'undefined' ? memoryStore() : idbStore();
  } catch {
    shared = memoryStore();
  }
  return shared;
}
export const setAppStore = (s: Store | null): void => { shared = s; };
