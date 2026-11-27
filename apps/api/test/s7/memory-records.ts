import { randomUUID } from 'node:crypto';
import type { ObjectAction } from '@kasuwa/shared';
import type { RequestContext } from '../../src/core/request-context/request-context';
import type { ObjectInfo, PermissionPort, RecordData, RecordGateway } from '../../src/modules/ai/ports';

/** In-memory records, tenant-isolated, for tests that do not need the real records API. */
export class MemoryRecords implements RecordGateway {
  readonly data = new Map<string, Map<string, RecordData>>(); // `${tenant}:${object}` -> id -> record
  readonly calls: string[] = [];
  objects: ObjectInfo[] = [
    { apiName: 'person', label: 'People', fields: [{ apiName: 'name', label: 'Name', type: 'TEXT' }, { apiName: 'email', label: 'Email', type: 'TEXT' }, { apiName: 'nin', label: 'National id', type: 'TEXT', sensitive: true }] },
    { apiName: 'task', label: 'Tasks', fields: [{ apiName: 'title', label: 'Title', type: 'TEXT' }] },
  ];

  private bucket(ctx: RequestContext, object: string) {
    const k = `${ctx.tenantId}:${object}`;
    if (!this.data.has(k)) this.data.set(k, new Map());
    return this.data.get(k)!;
  }
  seed(ctx: RequestContext, object: string, rec: Record<string, unknown>): RecordData {
    const r = { id: randomUUID(), ...rec };
    this.bucket(ctx, object).set(r.id, r);
    return r;
  }
  async listObjects() {
    return this.objects;
  }
  async search(ctx: RequestContext, a: { query: string; object?: string; limit?: number }) {
    const out: Array<{ object: string; record: RecordData }> = [];
    for (const o of a.object ? [a.object] : this.objects.map((x) => x.apiName)) {
      for (const r of this.bucket(ctx, o).values()) if (JSON.stringify(r).toLowerCase().includes(a.query.toLowerCase())) out.push({ object: o, record: r });
    }
    return out.slice(0, a.limit ?? 10);
  }
  async query(ctx: RequestContext, object: string) {
    return [...this.bucket(ctx, object).values()];
  }
  async get(ctx: RequestContext, object: string, id: string) {
    return this.bucket(ctx, object).get(id) ?? null;
  }
  async create(ctx: RequestContext, object: string, data: Record<string, unknown>) {
    this.calls.push(`create:${object}`);
    return this.seed(ctx, object, data);
  }
  async update(ctx: RequestContext, object: string, id: string, data: Record<string, unknown>) {
    this.calls.push(`update:${object}`);
    const b = this.bucket(ctx, object);
    const r = { ...b.get(id)!, ...data };
    b.set(id, r);
    return r;
  }
  async remove(ctx: RequestContext, object: string, id: string) {
    this.calls.push(`remove:${object}`);
    this.bucket(ctx, object).delete(id);
  }
  async timeline() {
    return [{ kind: 'note', at: new Date().toISOString(), text: 'Called, wants a quote' }];
  }
}

/** Permission port driven by a deny list of `object:action`. */
export class DenyList implements PermissionPort {
  constructor(
    public deny: string[] = [],
    /** Extra denies that only apply to agents (their role is narrower than a user's). */
    public agentDeny: string[] = [],
  ) {}
  async assertObject(ctx: RequestContext, object: string, action: ObjectAction) {
    const list = ctx.actor.type === 'agent' ? [...this.deny, ...this.agentDeny] : this.deny;
    if (list.includes(`${object}:${action}`) || list.includes(`${object}:*`)) throw new Error(`Forbidden: ${action} on ${object}`);
  }
}
