import { ApiError } from '@/lib/api';
import type { Store } from './store';

export type QueuedWrite = {
  id: string;
  tenant: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  /** The `updatedAt` the user saw when editing; replayed as If-Match so a newer server version is detected, not overwritten. */
  ifMatch?: string;
  /** Human label for the pending-changes list. */
  label: string;
  createdAt: number;
  status: 'pending' | 'conflict' | 'failed';
  error?: string;
};

export type ReplayReport = { sent: number; conflicts: number; failed: number; remaining: number; offline: boolean };

/** A fetch that never reached the server (no connection, DNS, aborted): the write must stay queued. */
export const isNetworkError = (e: unknown): boolean =>
  e instanceof TypeError || (e instanceof DOMException && e.name === 'NetworkError') || (e instanceof ApiError && [502, 503, 504].includes(e.status));

const uid = (): string => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`);
/** Writes to the same record replay in order; a conflict on one holds back the later ones so history is not reordered. */
const recordKey = (w: Pick<QueuedWrite, 'path'>): string => w.path.replace(/\?.*$/, '');

/**
 * Offline write queue. Writes are stored in IndexedDB, replayed oldest first when the connection returns, and
 * never silently overwrite: a 412/409 parks the write as a conflict for the user to keep or discard.
 */
export class OfflineQueue {
  constructor(private readonly store: Store, private readonly bucket = 'queue') {}

  async enqueue(w: Omit<QueuedWrite, 'id' | 'createdAt' | 'status'>): Promise<QueuedWrite> {
    const job: QueuedWrite = { ...w, id: uid(), createdAt: Date.now(), status: 'pending' };
    await this.store.put(this.bucket, job.id, job);
    return job;
  }

  async list(): Promise<QueuedWrite[]> {
    return (await this.store.all<QueuedWrite>(this.bucket)).sort((a, b) => a.createdAt - b.createdAt);
  }

  async pendingCount(): Promise<number> {
    return (await this.list()).filter((j) => j.status === 'pending').length;
  }

  async discard(id: string): Promise<void> {
    await this.store.del(this.bucket, id);
  }

  /** Keep my version: retry without If-Match (the user has seen the conflict and chose to overwrite). */
  async overwrite(id: string): Promise<void> {
    const j = await this.store.get<QueuedWrite>(this.bucket, id);
    if (j) await this.store.put(this.bucket, id, { ...j, ifMatch: undefined, status: 'pending', error: undefined });
  }

  /** Per-field resolution: resend only the fields I picked, against the server version I just saw. Nothing picked drops the write. */
  async resolve(id: string, body: Record<string, unknown>, ifMatch?: string): Promise<void> {
    const j = await this.store.get<QueuedWrite>(this.bucket, id);
    if (!j) return;
    if (Object.keys(body).length === 0) return this.store.del(this.bucket, id);
    await this.store.put(this.bucket, id, { ...j, body, ifMatch, status: 'pending', error: undefined });
  }

  /**
   * Sends every pending write, oldest first. `send` performs the request (the api client) and throws on failure.
   * Stops at the first network error: the rest wait for the next reconnect.
   */
  async replay(send: (w: QueuedWrite) => Promise<unknown>): Promise<ReplayReport> {
    const report: ReplayReport = { sent: 0, conflicts: 0, failed: 0, remaining: 0, offline: false };
    const held = new Set<string>();
    for (const job of await this.list()) {
      if (job.status !== 'pending') { if (job.status === 'conflict') held.add(recordKey(job)); continue; }
      if (held.has(recordKey(job))) continue;
      try {
        await send(job);
        await this.store.del(this.bucket, job.id);
        report.sent += 1;
      } catch (e) {
        if (isNetworkError(e)) { report.offline = true; break; }
        const err = e instanceof ApiError ? e : null;
        const status: QueuedWrite['status'] = err?.isConflict ? 'conflict' : 'failed';
        await this.store.put(this.bucket, job.id, { ...job, status, error: err?.detail ?? err?.title ?? (e instanceof Error ? e.message : 'Failed') });
        if (status === 'conflict') { report.conflicts += 1; held.add(recordKey(job)); } else report.failed += 1;
      }
    }
    report.remaining = (await this.list()).filter((j) => j.status === 'pending').length;
    return report;
  }
}
