import type { Store } from './store';

export const RECENT_LIMIT = 50;

export type CachedRecord = { key: string; tenant: string; object: string; id: string; record: Record<string, unknown>; updatedAt: string | null; viewedAt: number };
export type CachedTasks = { tenant: string; tasks: Record<string, unknown>[]; savedAt: number };

const rkey = (tenant: string, object: string, id: string) => `${tenant}:${object}:${id}`;

/** Recently viewed records and "my tasks", kept in IndexedDB so the last things a rep looked at open without a connection. */
export class RecordCache {
  constructor(private readonly store: Store) {}

  async putRecord(tenant: string, object: string, record: Record<string, unknown> & { id: string }): Promise<void> {
    const key = rkey(tenant, object, record.id);
    await this.store.put<CachedRecord>('records', key, {
      key, tenant, object, id: record.id, record, updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : null, viewedAt: Date.now(),
    });
    await this.evict(tenant);
  }

  async getRecord(tenant: string, object: string, id: string): Promise<CachedRecord | undefined> {
    return this.store.get<CachedRecord>('records', rkey(tenant, object, id));
  }

  async recent(tenant: string, limit = RECENT_LIMIT): Promise<CachedRecord[]> {
    return (await this.store.all<CachedRecord>('records')).filter((r) => r.tenant === tenant).sort((a, b) => b.viewedAt - a.viewedAt).slice(0, limit);
  }

  /** An offline edit is applied to the cached copy so the record page shows the user's change immediately. */
  async patchLocal(tenant: string, object: string, id: string, patch: Record<string, unknown>): Promise<void> {
    const cur = await this.getRecord(tenant, object, id);
    if (cur) await this.store.put('records', cur.key, { ...cur, record: { ...cur.record, ...patch } });
  }

  private async evict(tenant: string): Promise<void> {
    const mine = (await this.store.all<CachedRecord>('records')).filter((r) => r.tenant === tenant).sort((a, b) => b.viewedAt - a.viewedAt);
    for (const r of mine.slice(RECENT_LIMIT)) await this.store.del('records', r.key);
  }

  async putTasks(tenant: string, tasks: Record<string, unknown>[]): Promise<void> {
    await this.store.put<CachedTasks>('tasks', tenant, { tenant, tasks, savedAt: Date.now() });
  }

  async getTasks(tenant: string): Promise<CachedTasks | undefined> {
    return this.store.get<CachedTasks>('tasks', tenant);
  }

  /** Called on sign-out: cached CRM data must not outlive the session on a shared device. */
  async clear(): Promise<void> {
    await this.store.clear('records');
    await this.store.clear('tasks');
    await this.store.clear('queue');
  }
}
