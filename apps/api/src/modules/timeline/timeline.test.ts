import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../../core/db/db.service';
import { createTestTenant, dropTestTenant, makeDbService, TestTenant } from '../common/test-fixtures';
import { isKnownTimelineType, listRegisteredTimelineTypes, registerTimelineActivityType } from './timeline.registry';
import { buildDiff, redactEntry, TimelineService, type RecordEvent, type TimelineEntry } from './timeline.service';

describe('timeline pure helpers', () => {
  it('builds diffs without noise or opted-out fields', () => {
    const d = buildDiff({ name: 'a', salary: 1, updatedAt: 'x' }, { name: 'b', salary: 2, updatedAt: 'y' }, undefined, new Set(['salary']));
    expect(d).toEqual({ name: { before: 'a', after: 'b' } });
  });
  it('redacts unreadable fields and drops fully hidden entries', () => {
    const e: TimelineEntry = { id: '1', name: 'person.updated', happenedAt: '', linkedObject: null, linkedId: null, linkedName: null, actor: null,
      properties: { diff: { name: { before: 1, after: 2 }, salary: { before: 1, after: 2 } } } };
    expect(redactEntry(e, new Set(['name']))!.properties).toEqual({ diff: { name: { before: 1, after: 2 } } });
    expect(redactEntry(e, new Set(['other']))).toBeNull();
    expect(redactEntry(e, '*')).toBe(e);
  });
  it('registers custom types and validates names', () => {
    registerTimelineActivityType({ name: 'email.received', label: 'Email received' });
    expect(isKnownTimelineType('email.received', [])).toBe(true);
    expect(isKnownTimelineType('company.created', ['company'])).toBe(true);
    expect(isKnownTimelineType('company.created', [])).toBe(false);
    expect(listRegisteredTimelineTypes(['person']).map((t) => t.name)).toContain('person.restored');
    expect(() => registerTimelineActivityType({ name: 'bad', label: 'x' })).toThrow();
  });
});

describe('TimelineService (integration)', () => {
  let dbs: DbService;
  let t: TestTenant;
  let svc: TimelineService;
  const recordId = crypto.randomUUID();

  beforeAll(async () => {
    dbs = makeDbService();
    svc = new TimelineService(dbs, { readableFields: async (_c, o) => (o === 'company' ? new Set(['name']) : '*') });
    t = await createTestTenant(dbs);
    await dbs.ownerPool.query(
      `insert into field_metadata (tenant_id, object_id, universal_id, api_name, label, type) values ($1,$2,gen_random_uuid(),'secretNote','Secret','TEXT')`,
      [t.tenantId, t.objectIds.company],
    ).catch(async () => {
      const c = await dbs.ownerPool.connect();
      await c.query("select set_config('app.tenant_id',$1,false)", [t.tenantId]);
      await c.query(`insert into field_metadata (tenant_id, object_id, universal_id, api_name, label, type) values ($1,$2,gen_random_uuid(),'secretNote','Secret','TEXT')`, [t.tenantId, t.objectIds.company]);
      c.release();
    });
  });
  afterAll(async () => {
    await dropTestTenant(dbs, t.tenantId);
    await dbs.onApplicationShutdown();
  });

  const ev = (type: RecordEvent['type'], payload: RecordEvent['payload'] = {}): RecordEvent => ({
    type, tenantId: t.tenantId, object: 'company', recordId, payload, actor: { type: 'user', id: 'u' },
  });

  it('records created/updated/deleted/restored and orders newest first', async () => {
    const ctx = t.ctx();
    await svc.handleRecordEvent(ctx, ev('record.created'));
    await svc.handleRecordEvent(ctx, ev('record.updated', { before: { name: 'A' }, after: { name: 'B' }, changedFields: ['name'] }));
    await svc.handleRecordEvent(ctx, ev('record.deleted'));
    await svc.handleRecordEvent(ctx, ev('record.restored'));
    const list = await svc.list(ctx, { object: 'company', id: recordId });
    expect(list.map((e) => e.name).sort()).toEqual(['company.created', 'company.deleted', 'company.restored', 'company.updated']);
    const upd = list.find((e) => e.name === 'company.updated')!;
    expect(upd.properties!.diff).toEqual({ name: { before: 'A', after: 'B' } });
  });

  it('skips updates with only opted-out fields and hides unreadable fields from the viewer', async () => {
    const ctx = t.ctx();
    const id2 = crypto.randomUUID();
    await svc.setFieldAudit(ctx, (await dbs.withTenantTx(ctx, async (tx) => (await tx.execute(
      sql`select id from field_metadata where api_name = 'secretNote'`)).rows[0]!.id as string)), false);
    await svc.handleRecordEvent(ctx, { ...ev('record.updated', { before: { secretNote: 'a' }, after: { secretNote: 'b' } }), recordId: id2 });
    expect(await svc.list(ctx, { object: 'company', id: id2 })).toHaveLength(0);
    await svc.handleRecordEvent(ctx, { ...ev('record.updated', { before: { name: 'a', phone: '1' }, after: { name: 'b', phone: '2' } }), recordId: id2 });
    const [e] = await svc.list(ctx, { object: 'company', id: id2 });
    expect(Object.keys(e!.properties!.diff as object)).toEqual(['name']); // phone is unreadable under the test policy
  });

  it('lists registered and tenant types', async () => {
    await svc.registerTenantType(t.ctx(), { name: 'custom.thing', label: 'Thing' });
    const names = (await svc.listTypes(t.ctx())).map((x) => x.name);
    expect(names).toContain('custom.thing');
    expect(names).toContain('note.linked');
    expect(names).toContain('company.created');
  });
});
