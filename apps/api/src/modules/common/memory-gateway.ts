import { randomUUID } from 'node:crypto';
import { compareValues, evaluateFilter, getPath } from '@kasuwa/shared';
import type { ObjectMeta, RecordPage, RecordQuery, RecordRow, RecordsGateway } from './records-gateway';

/** In-memory RecordsGateway for tests and for running S2 before the foundation records service is bound. */
export class MemoryGateway implements RecordsGateway {
  readonly tables = new Map<string, RecordRow[]>();
  readonly deleted = new Set<string>();
  calls = { query: 0, create: 0, update: 0 };

  constructor(private readonly objects: ObjectMeta[]) {
    for (const o of objects) this.tables.set(o.apiName, []);
  }

  async getObject(_ctx: unknown, key: string): Promise<ObjectMeta> {
    const o = this.objects.find((x) => x.apiName === key || x.id === key);
    if (!o) throw new Error(`Unknown object ${key}`);
    return o;
  }

  seed(object: string, rows: Record<string, unknown>[]): RecordRow[] {
    const out = rows.map((r) => ({ id: randomUUID(), createdAt: new Date().toISOString(), ...r }) as RecordRow);
    this.tables.get(object)!.push(...out);
    return out;
  }

  async query(_ctx: unknown, object: string, q: RecordQuery): Promise<RecordPage> {
    this.calls.query++;
    let rows = (this.tables.get(object) ?? []).filter((r) => !this.deleted.has(r.id) && evaluateFilter(q.filter, r));
    for (const s of [...(q.sort ?? [])].reverse()) {
      rows = [...rows].sort((a, b) => {
        const c = compareValues(getPath(a, s.field), getPath(b, s.field));
        return (Number.isNaN(c) ? 0 : c) * (s.dir === 'desc' ? -1 : 1);
      });
    }
    const start = q.cursor ? Number(Buffer.from(q.cursor, 'base64').toString()) : 0;
    const slice = rows.slice(start, start + q.limit);
    const next = start + slice.length;
    return { rows: slice, totalCount: rows.length, hasNextPage: next < rows.length, endCursor: next < rows.length ? Buffer.from(String(next)).toString('base64') : null };
  }

  async create(_ctx: unknown, object: string, data: Record<string, unknown>): Promise<RecordRow> {
    this.calls.create++;
    const rec = { id: randomUUID(), ...data } as RecordRow;
    this.tables.get(object)!.push(rec);
    return rec;
  }

  async update(_ctx: unknown, object: string, id: string, data: Record<string, unknown>): Promise<RecordRow> {
    this.calls.update++;
    const rec = this.tables.get(object)!.find((r) => r.id === id);
    if (!rec) throw new Error('Not found');
    Object.assign(rec, data);
    return rec;
  }

  async softDelete(_ctx: unknown, _object: string, id: string): Promise<void> {
    this.deleted.add(id);
  }

  async restore(_ctx: unknown, _object: string, id: string): Promise<void> {
    this.deleted.delete(id);
  }
}

export function demoObjects(): ObjectMeta[] {
  const f = (apiName: string, type: ObjectMeta['fields'][number]['type'], extra: Partial<ObjectMeta['fields'][number]> = {}) => ({
    id: `f-${apiName}`, apiName, label: apiName.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()), type, ...extra,
  });
  return [
    {
      id: 'o-person', apiName: 'person', labelSingular: 'Person', labelPlural: 'People', duplicateCriteria: [['emails.primaryEmail']],
      fields: [f('name', 'FULL_NAME'), f('emails', 'EMAILS'), f('phones', 'PHONES'), f('jobTitle', 'TEXT'), f('city', 'TEXT')],
    },
    {
      id: 'o-company', apiName: 'company', labelSingular: 'Company', labelPlural: 'Companies', duplicateCriteria: [],
      fields: [
        f('name', 'TEXT', { isNullable: false }), f('employees', 'NUMBER'), f('icp', 'BOOLEAN'), f('annualRevenue', 'CURRENCY'),
        f('founded', 'DATE'), f('industry', 'SELECT', { options: [{ value: 'FINTECH', label: 'Fintech' }, { value: 'RETAIL', label: 'Retail' }] }),
        f('tags', 'MULTI_SELECT', { options: [{ value: 'A', label: 'Alpha' }, { value: 'B', label: 'Beta' }] }),
      ],
    },
  ];
}
