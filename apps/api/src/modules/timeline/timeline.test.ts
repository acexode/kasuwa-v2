import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../../core/db/db.service';
import { createTestTenant, dropTestTenant, makeDbService, TestTenant } from '../common/test-fixtures';
import { isKnownTimelineType, listRegisteredTimelineTypes, registerTimelineActivityType } from './timeline.registry';
import { redactEntry, stripAuditDisabled, TimelineActivityService, type TimelineEntry } from './timeline.service';

describe('timeline pure helpers', () => {
  it('strips audit-disabled fields and drops emptied entries', () => {
    const e: TimelineEntry = { id: '1', name: 'person.updated', happenedAt: '', linkedObject: null, linkedId: null, linkedName: null, actor: null,
      properties: { diff: { name: { before: 1, after: 2 }, salary: { before: 1, after: 2 } } } };
    expect(stripAuditDisabled(e, new Set(['salary']))!.properties).toEqual({ diff: { name: { before: 1, after: 2 } } });
    expect(stripAuditDisabled(e, new Set(['salary', 'name']))).toBeNull();
    expect(stripAuditDisabled(e, new Set())).toBe(e);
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

describe('TimelineActivityService (integration)', () => {
  let dbs: DbService;
  let t: TestTenant;
  let svc: TimelineActivityService;
  const recordId = crypto.randomUUID();

  beforeAll(async () => {
    dbs = makeDbService();
    svc = new TimelineActivityService(dbs, { readableFields: async (_c, o) => (o === 'company' ? new Set(['name']) : '*') });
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

  const diffEvent = (id: string, diff: Record<string, { before: unknown; after: unknown }>) =>
    svc.record(t.ctx(), { name: 'company.updated', target: { object: 'company', id }, properties: { diff } });

  it('records custom activities and lists newest first with the actor', async () => {
    const ctx = t.ctx();
    await svc.record(ctx, { name: 'company.created', target: { object: 'company', id: recordId }, happenedAt: '2030-01-01T00:00:00Z' });
    await svc.record(ctx, { name: 'email.received', target: { object: 'company', id: recordId }, happenedAt: '2030-01-02T00:00:00Z', linked: { object: 'email', id: crypto.randomUUID(), name: 'Hi' } });
    const list = await svc.list(ctx, { object: 'company', id: recordId });
    expect(list.map((e) => e.name)).toEqual(['email.received', 'company.created']);
    expect(list[0]!.linkedName).toBe('Hi');
    expect(list[0]!.actor).toEqual(ctx.actor);
  });

  it('hides audit-disabled and unreadable fields from the viewer', async () => {
    const ctx = t.ctx();
    const id2 = crypto.randomUUID();
    const fieldId = await dbs.withTenantTx(ctx, async (tx) => (await tx.execute(sql`select id from field_metadata where api_name = 'secretNote'`)).rows[0]!.id as string);
    await svc.setFieldAudit(ctx, fieldId, false);
    await diffEvent(id2, { secretNote: { before: 'a', after: 'b' } });
    expect(await svc.list(ctx, { object: 'company', id: id2 })).toHaveLength(0);
    await diffEvent(id2, { name: { before: 'a', after: 'b' }, phone: { before: '1', after: '2' }, secretNote: { before: 'a', after: 'b' } });
    const [e] = await svc.list(ctx, { object: 'company', id: id2 });
    expect(Object.keys(e!.properties!.diff as object)).toEqual(['name']); // phone unreadable under the test policy
  });

  it('lists registered and tenant types', async () => {
    await svc.registerTenantType(t.ctx(), { name: 'custom.thing', label: 'Thing' });
    const names = (await svc.listTypes(t.ctx())).map((x) => x.name);
    expect(names).toContain('custom.thing');
    expect(names).toContain('linked-note.created');
    expect(names).toContain('company.created');
  });
});
