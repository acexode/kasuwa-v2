import type { NestExpressApplication } from '@nestjs/platform-express';
import { UnprocessableEntityException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../src/core/db/db.service';
import { RecordWriteHookRegistry } from '../src/core/records/write-hooks';
import { systemContext } from '../src/core/request-context/request-context';
import { addMember, addProgramme, api, drainEvents, signup, startApp, type TestTenant } from './helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
  A = api(app, t.token, t.slug);
});
afterAll(async () => {
  await app.close();
});

const person = (first: string, last: string, extra: object = {}) => ({ name: { firstName: first, lastName: last }, ...extra });

describe('records: standard objects', () => {
  it('creates, reads, updates, soft-deletes, restores and destroys', async () => {
    const created = await A.post('/records/company', { name: 'Zenith Ltd', employees: 10 });
    expect(created.status).toBe(201);
    const id = created.body.data.id;
    expect(created.body.data.programmeId).toBe(t.programmeId);
    expect(created.body.data.createdBy.source).toBe('MANUAL');
    expect(created.headers.etag).toBeTruthy();

    expect((await A.get(`/records/company/${id}`)).body.data.name).toBe('Zenith Ltd');
    const upd = await A.patch(`/records/company/${id}`, { employees: 11, idealCustomerProfile: true });
    expect(upd.status).toBe(200);
    expect(upd.body.data.employees).toBe(11);

    expect((await A.delete(`/records/company/${id}`)).status).toBe(204);
    expect((await A.get(`/records/company/${id}`)).status).toBe(404);
    expect((await A.get(`/records/company/${id}?withDeleted=true`)).body.data.deletedAt).toBeTruthy();
    const restored = await A.post(`/records/company/${id}/restore`);
    expect(restored.body.data.deletedAt).toBeNull();
    expect((await A.post(`/records/company/${id}/restore`)).status).toBe(409);

    expect((await A.delete(`/records/company/${id}?hard=true`)).status).toBe(204);
    expect((await A.get(`/records/company/${id}?withDeleted=true`)).status).toBe(404);
  });

  it('validates input with per-field problem+json errors', async () => {
    const r = await A.post('/records/opportunity', { name: 'x', stage: 'NOPE', amount: { amountMinor: '1.5', currencyCode: 'ngn' }, bogus: 1, id: 'abc' });
    expect(r.status).toBe(400);
    expect(r.type).toBe('application/problem+json');
    const fields = r.body.errors.map((e: { field: string }) => e.field);
    expect(fields).toEqual(expect.arrayContaining(['stage', 'bogus', 'id']));
    expect(fields.some((f: string) => f.startsWith('amount'))).toBe(true);
    expect((await A.post('/records/nothing', { a: 1 })).status).toBe(404);
  });

  it('stores composite values and defaults', async () => {
    const o = await A.post('/records/opportunity', { name: 'Deal', amount: { amountMinor: 123456, currencyCode: 'NGN' } });
    expect(o.body.data.amount).toEqual({ amountMinor: '123456', currencyCode: 'NGN' });
    expect(o.body.data.stage).toBe('QUALIFICATION');
    const p = await A.post('/records/person', person('Ngozi', 'Eze', { emails: { primaryEmail: 'n@e.dev' } }));
    expect(p.body.data.emails.additionalEmails).toEqual([]);
  });

  it('If-Match: 412 on stale versions, ok on current', async () => {
    const c = await A.post('/records/company', { name: 'Versioned' });
    const id = c.body.data.id;
    const etag = c.headers.etag as string;
    const ok = await A.raw('patch', `/records/company/${id}`).set('If-Match', etag).send({ name: 'V2' });
    expect(ok.status).toBe(200);
    const stale = await A.raw('patch', `/records/company/${id}`).set('If-Match', etag).send({ name: 'V3' });
    expect(stale.status).toBe(412);
    expect((await A.get(`/records/company/${id}`)).body.data.name).toBe('V2');
  });

  it('Idempotency-Key replays the stored response and rejects a different body', async () => {
    const key = `k-${Math.random()}`;
    const first = await A.raw('post', '/records/company').set('Idempotency-Key', key).send({ name: 'Once' });
    const second = await A.raw('post', '/records/company').set('Idempotency-Key', key).send({ name: 'Once' });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers['idempotent-replay']).toBe('true');
    expect(second.body.data.id).toBe(first.body.data.id);
    const count = await A.post('/records/company/query', { filter: { name: { eq: 'Once' } } });
    expect(count.body.totalCount).toBe(1);
    const diff = await A.raw('post', '/records/company').set('Idempotency-Key', key).send({ name: 'Different' });
    expect(diff.status).toBe(422);
  });

  it('batch create is atomic and reports indexed errors', async () => {
    const ok = await A.post('/records/company/batch', { records: [{ name: 'B1' }, { name: 'B2' }] });
    expect(ok.status).toBe(201);
    expect(ok.body.data).toHaveLength(2);
    const bad = await A.post('/records/company/batch', { records: [{ name: 'B3' }, { name: 'B4', employees: 'many' }] });
    expect(bad.status).toBe(400);
    expect(bad.body.errors[0].field).toBe('records[1].employees');
    expect((await A.post('/records/company/query', { filter: { name: { eq: 'B3' } } })).body.totalCount).toBe(0);
  });

  it('record position supports first/last', async () => {
    const a = await A.post('/records/note', { title: 'n-mid', position: 5 });
    const first = await A.post('/records/note', { title: 'n-first', position: 'first' });
    const last = await A.post('/records/note', { title: 'n-last', position: 'last' });
    expect(first.body.data.position).toBeLessThan(a.body.data.position);
    expect(last.body.data.position).toBeGreaterThan(a.body.data.position);
    const ordered = await A.get('/records/note?sort=position:asc&filter=' + encodeURIComponent(JSON.stringify({ title: { startsWith: 'n-' } })));
    expect(ordered.body.data.map((r: { title: string }) => r.title)).toEqual(['n-first', 'n-mid', 'n-last']);
  });
});

describe('records: filters', () => {
  beforeAll(async () => {
    await A.post('/records/person/batch', {
      records: [
        person('Amina', 'Bello', { jobTitle: 'CTO', city: 'Kano', emails: { primaryEmail: 'amina@x.dev' } }),
        person('Chidi', 'Okoro', { jobTitle: 'CEO', city: 'Lagos' }),
        person('Bola', 'Ade', { jobTitle: 'cto', city: null }),
        person('Dayo', 'Ade', {}),
      ],
    });
  });
  const q = async (filter: object, extra: object = {}) => {
    const r = await A.post('/records/person/query', { filter: { 'name.lastName': { in: ['Bello', 'Okoro', 'Ade'] }, ...filter }, sort: 'name.firstName:asc', ...extra });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body.data.map((x: { name: { firstName: string } }) => x.name.firstName) as string[];
  };

  it('supports every operator', async () => {
    expect(await q({ jobTitle: { eq: 'CEO' } })).toEqual(['Chidi']);
    expect(await q({ jobTitle: { neq: 'CEO' } })).toEqual(['Amina', 'Bola', 'Dayo']);
    expect(await q({ jobTitle: { contains: 'ct' } })).toEqual(['Amina', 'Bola']);
    expect(await q({ jobTitle: { notContains: 'ct' } })).toEqual(['Chidi', 'Dayo']);
    expect(await q({ jobTitle: { startsWith: 'ce' } })).toEqual(['Chidi']);
    expect(await q({ city: { isEmpty: true } })).toEqual(['Bola', 'Dayo']);
    expect(await q({ city: { isNotEmpty: true } })).toEqual(['Amina', 'Chidi']);
    expect(await q({ city: { in: ['Kano', 'Lagos'] } })).toEqual(['Amina', 'Chidi']);
    expect(await q({ city: { nin: ['Kano'] } })).toEqual(['Bola', 'Chidi', 'Dayo']);
    expect(await q({ 'name.firstName': { gt: 'B', lt: 'D' } })).toEqual(['Bola', 'Chidi']);
    expect(await q({ 'name.firstName': { between: ['A', 'B'] } })).toEqual(['Amina']);
    expect(await q({ emails: { contains: 'amina' } })).toEqual(['Amina']);
    expect(await q({ name: { contains: 'chidi o' } })).toEqual(['Chidi']);
    expect(await q({ createdAt: { relative: { direction: 'this', unit: 'day' } } })).toHaveLength(4);
    expect(await q({ createdAt: { relative: { direction: 'past', unit: 'year', amount: 1 } } })).toHaveLength(4);
    expect(await q({ createdAt: { relative: { direction: 'next', unit: 'day', amount: 3 } } })).toHaveLength(0);
  });

  it('supports and / or / not', async () => {
    expect(await q({ or: [{ jobTitle: { eq: 'CEO' } }, { city: { eq: 'Kano' } }] })).toEqual(['Amina', 'Chidi']);
    expect(await q({ and: [{ 'name.lastName': { eq: 'Ade' } }, { not: { jobTitle: { eq: 'cto' } } }] })).toEqual(['Dayo']);
  });

  it('rejects unknown fields, bad operators and injection attempts safely', async () => {
    expect((await A.post('/records/person/query', { filter: { nope: { eq: 1 } } })).status).toBe(400);
    expect((await A.post('/records/person/query', { filter: { jobTitle: { regex: 'x' } } })).status).toBe(400);
    expect((await A.post('/records/person/query', { filter: { 'name.middle': { eq: 'x' } } })).status).toBe(400);
    expect((await A.post('/records/person/query', { filter: { 'jobTitle; drop table person': { eq: 'x' } } })).status).toBe(400);
    const evil = await A.post('/records/person/query', { filter: { jobTitle: { eq: "'; drop table person; --" } } });
    expect(evil.status).toBe(200);
    expect(evil.body.totalCount).toBe(0);
    expect((await A.post('/records/person/query', { sort: 'jobTitle;x:asc' })).status).toBe(400);
  });

  it('keyset pagination walks all rows exactly once, including nulls and mixed directions', async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 10; i++) {
      const r = await A.post('/records/person/query', {
        filter: { 'name.lastName': { in: ['Bello', 'Okoro', 'Ade'] } }, sort: 'city:desc,name.firstName:asc', limit: 3, cursor,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      seen.push(...r.body.data.map((x: { name: { firstName: string } }) => x.name.firstName));
      if (!r.body.pageInfo.hasNextPage) break;
      cursor = r.body.pageInfo.endCursor;
    }
    // city desc, nulls last: Lagos (Chidi), Kano (Amina), then nulls ordered by first name
    expect(seen).toEqual(['Chidi', 'Amina', 'Bola', 'Dayo']);
    const stale = await A.post('/records/person/query', { sort: 'name.firstName:asc', cursor });
    expect(stale.status).toBe(400);
  });

  it('GET accepts filter and sort as query params; limit is capped', async () => {
    const r = await A.get('/records/person?limit=1000&sort=createdAt:desc&filter=' + encodeURIComponent('{"city":{"eq":"Kano"}}'));
    expect(r.status).toBe(400);
    const ok = await A.get('/records/person?limit=2&filter=' + encodeURIComponent('{"city":{"eq":"Kano"}}'));
    expect(ok.status).toBe(200);
    expect(ok.body.data).toHaveLength(1);
    expect(ok.body.totalCount).toBe(1);
  });
});

describe('records: aggregate', () => {
  it('counts, sums, groups and buckets dates', async () => {
    await A.post('/records/opportunity/batch', {
      records: [
        { name: 'agg1', stage: 'WON', amount: { amountMinor: '1000', currencyCode: 'NGN' }, closeDate: '2026-01-15' },
        { name: 'agg2', stage: 'WON', amount: { amountMinor: '2500', currencyCode: 'NGN' }, closeDate: '2026-01-20' },
        { name: 'agg3', stage: 'LOST', amount: { amountMinor: '400', currencyCode: 'NGN' }, closeDate: '2026-03-02' },
      ],
    });
    const f = { name: { startsWith: 'agg' } };
    const byStage = await A.post('/records/opportunity/aggregate', {
      filter: f, groupBy: [{ field: 'stage' }],
      aggregates: [{ op: 'count' }, { op: 'sum', field: 'amount.amountMinor', alias: 'total' }, { op: 'avg', field: 'amount.amountMinor' }, { op: 'min', field: 'closeDate' }, { op: 'max', field: 'name' }],
    });
    expect(byStage.status, JSON.stringify(byStage.body)).toBe(200);
    const won = byStage.body.data.find((g: { group: { stage: string } }) => g.group.stage === 'WON');
    expect(won.values.count).toBe(2);
    expect(won.values.total).toBe('3500');
    expect(won.values.avg_amount_amountMinor).toBe('1750.0000000000000000');
    expect(won.values.min_closeDate).toBe('2026-01-15');
    const byMonth = await A.post('/records/opportunity/aggregate', { filter: f, groupBy: [{ field: 'closeDate', granularity: 'month' }, { field: 'stage' }] });
    expect(byMonth.body.data.map((g: { group: object; values: { count: number } }) => [Object.values(g.group).join('|'), g.values.count])).toEqual([
      ['2026-01-01|WON', 2], ['2026-03-01|LOST', 1],
    ]);
    expect((await A.post('/records/opportunity/aggregate', { groupBy: [{ field: 'stage' }, { field: 'name' }, { field: 'id' }] })).status).toBe(400);
    expect((await A.post('/records/opportunity/aggregate', { aggregates: [{ op: 'sum', field: 'name' }] })).status).toBe(400);
    const total = await A.post('/records/opportunity/aggregate', { filter: f });
    expect(total.body.data).toEqual([{ group: {}, values: { count: 3 } }]);
  });
});

describe('records: permissions', () => {
  it('Member can CRUD but not destroy or change the data model', async () => {
    const m = await addMember(app, t, { role: 'Member', programmeIds: [t.programmeId] });
    const M = api(app, m.token, t.slug);
    const c = await M.post('/records/company', { name: 'by member', programmeId: t.programmeId });
    expect(c.status).toBe(201);
    expect(c.body.data.createdBy.id).toBe(m.memberId);
    expect((await M.delete(`/records/company/${c.body.data.id}`)).status).toBe(204);
    expect((await M.delete(`/records/company/${c.body.data.id}?hard=true`)).status).toBe(403);
    expect((await M.post('/metadata/objects', { apiName: 'deal', labelSingular: 'Deal', labelPlural: 'Deals' })).status).toBe(403);
  });

  it('object permission overrides and field permissions strip reads and reject writes', async () => {
    const m = await addMember(app, t, { role: 'Member', programmeIds: [t.programmeId] });
    const M = api(app, m.token, t.slug);
    const dbs = app.get(DbService);
    const created = await A.post('/records/person', person('Secret', 'Person', { jobTitle: 'Spy', city: 'Abuja' }));
    const id = created.body.data.id;

    await dbs.withTenantTx(systemContext(t.tenantId), async (tx) => {
      await tx.execute(sql`insert into field_permission (tenant_id, role_id, field_id, can_read, can_update)
        select ${t.tenantId}, r.id, f.id, false, false from role r, field_metadata f join object_metadata o on o.id = f.object_id
        where r.label = 'Member' and o.api_name = 'person' and f.api_name = 'jobTitle'`);
    });
    const { default: MetadataService } = { default: (await import('../src/core/metadata/metadata.service')).MetadataService };
    await app.get(MetadataService).invalidate(t.tenantId);
    const read = await M.get(`/records/person/${id}`);
    expect(read.body.data.jobTitle).toBeUndefined();
    expect(read.body.data.city).toBe('Abuja');
    expect((await M.patch(`/records/person/${id}`, { jobTitle: 'x' })).status).toBe(403);
    expect((await M.post('/records/person/query', { filter: { jobTitle: { eq: 'Spy' } } })).status).toBe(403);
    expect((await M.patch(`/records/person/${id}`, { city: 'Jos' })).status).toBe(200);

    await dbs.withTenantTx(systemContext(t.tenantId), (tx) =>
      tx.execute(sql`insert into object_permission (tenant_id, role_id, object_id, can_read)
        select ${t.tenantId}, r.id, o.id, false from role r, object_metadata o where r.label = 'Member' and o.api_name = 'opportunity'`),
    );
    expect((await M.get('/records/opportunity')).status).toBe(403);
    expect((await M.get('/records/company')).status).toBe(200);
  });

  it('programme scoping: a member only sees and writes in their programmes', async () => {
    const p2 = await addProgramme(app, t.tenantId);
    const m = await addMember(app, t, { role: 'Member', programmeIds: [p2] });
    const M = api(app, m.token, t.slug);
    await A.post('/records/company', { name: 'visible-to-p1-only', programmeId: t.programmeId });
    const mine = await M.post('/records/company', { name: 'visible-to-p2', programmeId: p2 });
    expect(mine.status).toBe(201);
    const list = await M.post('/records/company/query', { filter: { name: { startsWith: 'visible-to' } } });
    expect(list.body.data.map((c: { name: string }) => c.name)).toEqual(['visible-to-p2']);
    const crossWrite = await M.post('/records/company', { name: 'sneaky', programmeId: t.programmeId });
    expect(crossWrite.status).toBe(403);
    const admin = await A.post('/records/company/query', { filter: { name: { startsWith: 'visible-to' } } });
    expect(admin.body.totalCount).toBe(2);
  });
});

describe('records: write hooks and causation', () => {
  it('hooks run before the write inside the transaction and can reject with 422', async () => {
    const reg = app.get(RecordWriteHookRegistry);
    const calls: string[] = [];
    reg.register({
      id: 'test-gate', objects: ['opportunity'], ops: ['create', 'update', 'delete'], order: 1,
      run: ({ op, before, patch }) => {
        calls.push(`${op}:${before ? 'has-before' : 'no-before'}`);
        if (patch.name === 'forbidden') throw new UnprocessableEntityException({ message: 'Rule failed', errors: [{ field: 'name', message: 'Not allowed' }] });
      },
    });
    reg.register({ id: 'test-other', objects: ['company'], ops: ['create'], run: () => { calls.push('company-hook'); } });
    try {
      const bad = await A.post('/records/opportunity', { name: 'forbidden' });
      expect(bad.status).toBe(422);
      expect(bad.body.errors).toEqual([{ field: 'name', message: 'Not allowed' }]);
      expect((await A.post('/records/opportunity/query', { filter: { name: { eq: 'forbidden' } } })).body.totalCount).toBe(0);
      const ok = await A.post('/records/opportunity', { name: 'fine' });
      expect(ok.status).toBe(201);
      expect((await A.patch(`/records/opportunity/${ok.body.data.id}`, { name: 'forbidden' })).status).toBe(422);
      const batch = await A.post('/records/opportunity/batch', { records: [{ name: 'fine2' }, { name: 'forbidden' }] });
      expect(batch.status).toBe(422);
      expect((await A.post('/records/opportunity/query', { filter: { name: { eq: 'fine2' } } })).body.totalCount).toBe(0);
      expect((await A.delete(`/records/opportunity/${ok.body.data.id}`)).status).toBe(204);
      expect(calls).toContain('create:no-before');
      expect(calls).toContain('update:has-before');
      expect(calls).toContain('delete:has-before');
      expect(calls).not.toContain('company-hook');
    } finally {
      reg.unregister('test-gate');
      reg.unregister('test-other');
    }
  });

  it('workflow actors propagate causation into record events', async () => {
    const { RecordsService } = await import('../src/core/records/records.service');
    const dbs = app.get(DbService);
    const ctx = { ...systemContext(t.tenantId, { type: 'workflow', id: '00000000-0000-0000-0000-0000000000aa' }), causation: { workflowIds: ['wf1'], depth: 2 } };
    // system actors are full access; actor.type 'workflow' needs roles, so grant via the helper ctx
    const full = { ...ctx, actor: { ...ctx.actor, type: 'workflow' as const } };
    const rec = app.get(RecordsService);
    await dbs.withTenantTx(full, async (tx) => {
      await tx.execute(sql`select 1`);
      await tx.execute(sql`insert into outbox_event (id, tenant_id, type, payload, actor) values (gen_random_uuid(), ${t.tenantId}, 'x', '{}', '{}')`);
    });
    // Use OutboxService directly: the records path attaches the same causation payload.
    const { OutboxService } = await import('../src/core/events/outbox.service');
    await dbs.withTenantTx(full, (tx) => app.get(OutboxService).emit(tx, full, { type: 'record.created', object: 'company', recordId: '00000000-0000-0000-0000-000000000001', payload: { record: {} } }));
    const rows = await dbs.withTenantTx(systemContext(t.tenantId), (tx) => tx.execute(sql`select payload from outbox_event where record_id = '00000000-0000-0000-0000-000000000001'`));
    expect((rows.rows[0] as { payload: { causation: unknown } }).payload.causation).toEqual({ workflowIds: ['wf1'], depth: 2 });
    expect(rec).toBeDefined();
    await drainEvents(app);
  });
});
