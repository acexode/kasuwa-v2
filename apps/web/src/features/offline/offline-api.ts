import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { api, getTenant, request } from '@/lib/api';
import { RecordCache } from './cache';
import { isNetworkError, OfflineQueue, type QueuedWrite, type ReplayReport } from './queue';
import { appStore } from './store';

const queue = () => new OfflineQueue(appStore());
const cache = () => new RecordCache(appStore());
const CHANGED = 'kasuwa:offline-queue';
const notify = () => { if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGED)); };

export type OfflineRead = { record: Record<string, unknown>; stale: boolean; updatedAt: string | null };

/** Reads a record. Online: fetch and remember it. Offline (network failure): serve the remembered copy, flagged stale. */
export async function getRecordOffline(object: string, id: string): Promise<OfflineRead> {
  const tenant = getTenant() ?? '';
  try {
    const res = await api.get<{ data: Record<string, unknown> & { id: string } }>(`/records/${object}/${id}`);
    void cache().putRecord(tenant, object, res.data).catch(() => undefined);
    return { record: res.data, stale: false, updatedAt: typeof res.data.updatedAt === 'string' ? res.data.updatedAt : null };
  } catch (e) {
    if (!isNetworkError(e)) throw e;
    const hit = await cache().getRecord(tenant, object, id);
    if (!hit) throw e;
    return { record: hit.record, stale: true, updatedAt: hit.updatedAt };
  }
}

/**
 * Updates a record. If the request cannot reach the server, the change is queued (with the `If-Match` the user saw) and
 * applied to the cached copy, so the page reflects it. Server rejections (validation, 412) are thrown as usual.
 */
export async function patchRecordOffline(object: string, id: string, patch: Record<string, unknown>, ifMatch?: string): Promise<{ queued: boolean; record?: Record<string, unknown> }> {
  const tenant = getTenant() ?? '';
  try {
    const res = await api.patch<{ data: Record<string, unknown> & { id: string } }>(`/records/${object}/${id}`, patch, { ifMatch });
    void cache().putRecord(tenant, object, res.data).catch(() => undefined);
    return { queued: false, record: res.data };
  } catch (e) {
    if (!isNetworkError(e)) throw e;
    await queue().enqueue({ tenant, method: 'PATCH', path: `/records/${object}/${id}`, body: patch, ifMatch, label: `${object} ${id.slice(0, 8)}` });
    await cache().patchLocal(tenant, object, id, patch);
    notify();
    return { queued: true };
  }
}

export async function cacheMyTasks(tasks: Record<string, unknown>[]): Promise<void> {
  await cache().putTasks(getTenant() ?? '', tasks);
}
export async function cachedMyTasks(): Promise<Record<string, unknown>[] | undefined> {
  return (await cache().getTasks(getTenant() ?? ''))?.tasks;
}

const sendJob = (j: QueuedWrite) => request(j.method, j.path, { body: j.body, ifMatch: j.ifMatch, tenant: j.tenant, idempotencyKey: j.method === 'POST' ? j.id : undefined });

let syncing: Promise<ReplayReport> | null = null;
/** Replays the queue. Single-flight so a reconnect storm does not send every write twice. */
export function syncNow(): Promise<ReplayReport> {
  syncing ??= queue().replay(sendJob).finally(() => { syncing = null; notify(); });
  return syncing;
}

export const listQueued = (): Promise<QueuedWrite[]> => queue().list();
export const discardQueued = async (id: string) => { await queue().discard(id); notify(); };
export const overwriteQueued = async (id: string) => { await queue().overwrite(id); notify(); };
export const resolveQueued = async (id: string, body: Record<string, unknown>, ifMatch?: string) => { await queue().resolve(id, body, ifMatch); notify(); };
export const clearOfflineData = (): Promise<void> => cache().clear();

const subscribeOnline = (cb: () => void) => { window.addEventListener('online', cb); window.addEventListener('offline', cb); return () => { window.removeEventListener('online', cb); window.removeEventListener('offline', cb); }; };
export const useOnline = (): boolean => useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);

/** Pending/conflict counts for the indicator; refreshes on queue changes. */
export function useQueueStatus(): { pending: number; conflicts: number; jobs: QueuedWrite[]; refresh: () => void } {
  const [jobs, setJobs] = useState<QueuedWrite[]>([]);
  const refresh = useCallback(() => { void listQueued().then(setJobs).catch(() => setJobs([])); }, []);
  useEffect(() => {
    refresh();
    window.addEventListener(CHANGED, refresh);
    return () => window.removeEventListener(CHANGED, refresh);
  }, [refresh]);
  return { pending: jobs.filter((j) => j.status === 'pending').length, conflicts: jobs.filter((j) => j.status === 'conflict').length, jobs, refresh };
}
