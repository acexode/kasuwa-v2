import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService, rows } from '../src/core/db/db.service';
import { MetadataService } from '../src/core/metadata/metadata.service';
import { systemContext } from '../src/core/request-context/request-context';
import { api, signup, startApp, type TestTenant } from './helpers/app';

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

describe('metadata: standard objects', () => {
  it('seeds stable universal ids across tenants', async () => {
    const other = await signup(app);
    const a = (await A.get('/metadata/objects')).body.data.find((o: { apiName: string }) => o.apiName === 'company');
    const b = (await api(app, other.token, other.slug).get('/metadata/objects')).body.data.find((o: { apiName: string }) => o.apiName === 'company');
    expect(a.universalId).toBe(b.universalId);
    expect(a.id).not.toBe(b.id);
    expect(a.fields.find((f: { apiName: string }) => f.apiName === 'name').universalId).toBe(b.fields.find((f: { apiName: string }) => f.apiName === 'name').universalId);
    const stage = (await A.get('/metadata/objects')).body.data.find((o: { apiName: string }) => o.apiName === 'opportunity').fields.find((f: { apiName: string }) => f.apiName === 'stage');
    expect(stage.type).toBe('SELECT');
    expect(stage.options.map((o: { value: string }) => o.value)).toContain('NEGOTIATION');
  });

  it('syncStandardObjects is idempotent', async () => {
    const dbs = app.get(DbService);
    const before = await dbs.withTenantTx(systemContext(t.tenantId), (tx) => rows(tx, sql`select id from field_metadata`));
    await dbs.withTenantTx(systemContext(t.tenantId), (tx) => app.get(MetadataService).syncStandardObjects(tx, t.tenantId));
    const after = await dbs.withTenantTx(systemContext(t.tenantId), (tx) => rows(tx, sql`select id from field_metadata`));
    expect(after).toHaveLength(before.length);
  });

  it('standard fields can be relabelled but not retyped or deleted', async () => {
    const objs = (await A.get('/metadata/objects')).body.data;
    const f = objs.find((o: { apiName: string }) => o.apiName === 'company').fields.find((x: { apiName: string }) => x.apiName === 'employees');
    expect((await A.patch(`/metadata/fields/${f.id}`, { label: 'Headcount' })).body.data.label).toBe('Headcount');
    expect((await A.patch(`/metadata/fields/${f.id}`, { options: [] })).status).toBe(403);
    expect((await A.delete(`/metadata/fields/${f.id}`)).status).toBe(403);
    const obj = objs.find((o: { apiName: string }) => o.apiName === 'company');
    expect((await A.delete(`/metadata/objects/${obj.id}`)).status).toBe(403);
  });
});

describe('metadata: custom fields on standard objects', () => {
  it('stores values in the custom jsonb column and supports them in filters and sorts', async () => {
    const company = (await A.get('/metadata/objects')).body.data.find((o: { apiName: string }) => o.apiName === 'company');
    const sel = await A.post(`/metadata/objects/${company.id}/fields`, {
      apiName: 'tier', label: 'Tier', type: 'SELECT', options: [{ value: 'GOLD', label: 'Gold' }, { value: 'SILVER', label: 'Silver' }],
    });
    expect(sel.status, JSON.stringify(sel.body)).toBe(201);
    expect(sel.body.data.isCustom).toBe(true);
    await A.post(`/metadata/objects/${company.id}/fields`, { apiName: 'score', label: 'Score', type: 'NUMBER', settings: { kind: 'int' }, defaultValue: 5 });
    await A.post(`/metadata/objects/${company.id}/fields`, { apiName: 'renewal', label: 'Renewal', type: 'DATE_TIME', settings: { indexed: true } });

    const a = await A.post('/records/company', { name: 'Cust A', tier: 'GOLD', score: 90, renewal: '2026-05-01T10:00:00Z' });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body.data.tier).toBe('GOLD');
    expect(a.body.data.renewal).toBe('2026-05-01T10:00:00.000Z');
    const b = await A.post('/records/company', { name: 'Cust B', tier: 'SILVER' });
    expect(b.body.data.score).toBe(5); // default applied
    const dbs = app.get(DbService);
    const raw = await dbs.withTenantTx(systemContext(t.tenantId), (tx) => rows<{ custom: Record<string, unknown> }>(tx, sql`select custom from company where id = ${a.body.data.id}`));
    expect(raw[0]!.custom).toMatchObject({ tier: 'GOLD', score: 90 });

    const gt = await A.post('/records/company/query', { filter: { score: { gt: 50 } }, sort: 'score:desc' });
    expect(gt.body.data.map((r: { name: string }) => r.name)).toEqual(['Cust A']);
    const inList = await A.post('/records/company/query', { filter: { tier: { in: ['SILVER'] }, 'name': { startsWith: 'Cust' } } });
    expect(inList.body.totalCount).toBe(1);
    const range = await A.post('/records/company/query', { filter: { renewal: { gte: '2026-05-01', lt: '2026-06-01' } } });
    expect(range.body.totalCount).toBe(1);
    expect((await A.post('/records/company', { name: 'bad', tier: 'PLATINUM' })).status).toBe(400);
    expect((await A.post('/records/company', { name: 'bad', score: 1.5 })).status).toBe(400);

    const idx = await dbs.ownerDb.execute(sql`select indexname from pg_indexes where tablename = 'company' and indexname like 'fx_%'`);
    expect(idx.rows.length).toBeGreaterThan(0);

    // deleting the field strips stored values
    const tierField = (await A.get(`/metadata/objects/${company.id}/fields`)).body.data.find((f: { apiName: string }) => f.apiName === 'tier');
    expect((await A.delete(`/metadata/fields/${tierField.id}`)).status).toBe(204);
    const stripped = await dbs.withTenantTx(systemContext(t.tenantId), (tx) => rows<{ custom: Record<string, unknown> }>(tx, sql`select custom from company where id = ${a.body.data.id}`));
    expect(stripped[0]!.custom.tier).toBeUndefined();
    expect((await A.post('/records/company', { name: 'x', tier: 'GOLD' })).status).toBe(400);
  });

  it('validates options, settings and relations per field type', async () => {
    const company = (await A.get('/metadata/objects')).body.data.find((o: { apiName: string }) => o.apiName === 'company');
    const path = `/metadata/objects/${company.id}/fields`;
    expect((await A.post(path, { apiName: 'bad1', label: 'x', type: 'SELECT' })).status).toBe(400);
    expect((await A.post(path, { apiName: 'bad2', label: 'x', type: 'SELECT', options: [{ value: 'A', label: 'A' }, { value: 'A', label: 'B' }] })).status).toBe(400);
    expect((await A.post(path, { apiName: 'bad3', label: 'x', type: 'TEXT', options: [{ value: 'A', label: 'A' }] })).status).toBe(400);
    expect((await A.post(path, { apiName: 'bad4', label: 'x', type: 'RATING', settings: { max: 50 } })).status).toBe(400);
    expect((await A.post(path, { apiName: 'bad5', label: 'x', type: 'RELATION', relation: { targetObject: 'ghost' } })).status).toBe(400);
    expect((await A.post(path, { apiName: 'Bad-Name', label: 'x', type: 'TEXT' })).status).toBe(400);
    expect((await A.post(path, { apiName: 'name', label: 'dup', type: 'TEXT' })).status).toBe(409);
    expect((await A.post(path, { apiName: 'goodRel', label: 'Parent', type: 'RELATION', relation: { targetObject: 'company' } })).status).toBe(201);
    expect((await A.post(path, { apiName: 'rate', label: 'Rate', type: 'RATING' })).status).toBe(201);
  });
});

describe('metadata: custom objects', () => {
  it('creates a custom object backed by custom_record with full records API support', async () => {
    const o = await A.post('/metadata/objects', { apiName: 'warranty', labelSingular: 'Warranty', labelPlural: 'Warranties' });
    expect(o.status, JSON.stringify(o.body)).toBe(201);
    expect(o.body.data.storage).toBe('generic');
    expect(o.body.data.fields.map((f: { apiName: string }) => f.apiName)).toEqual(expect.arrayContaining(['id', 'name', 'createdAt', 'position']));
    expect((await A.post('/metadata/objects', { apiName: 'warranty', labelSingular: 'W', labelPlural: 'Ws' })).status).toBe(409);
    expect((await A.post('/metadata/objects', { apiName: 'batch', labelSingular: 'W', labelPlural: 'Ws' })).status).toBe(400);

    await A.post(`/metadata/objects/${o.body.data.id}/fields`, { apiName: 'months', label: 'Months', type: 'NUMBER', settings: { kind: 'int' }, isNullable: false, defaultValue: 12 });
    await A.post(`/metadata/objects/${o.body.data.id}/fields`, { apiName: 'serial', label: 'Serial', type: 'TEXT', isUnique: true });
    const r1 = await A.post('/records/warranty', { name: 'W1', serial: 'S-1' });
    expect(r1.status, JSON.stringify(r1.body)).toBe(201);
    expect(r1.body.data.months).toBe(12);
    expect((await A.post('/records/warranty', { name: 'W2', serial: 'S-1' })).status).toBe(409);
    await A.post('/records/warranty', { name: 'W3', serial: 'S-3', months: 24 });
    const list = await A.post('/records/warranty/query', { sort: 'months:desc', filter: { months: { gte: 12 } } });
    expect(list.body.data.map((r: { name: string }) => r.name)).toEqual(['W3', 'W1']);
    const agg = await A.post('/records/warranty/aggregate', { aggregates: [{ op: 'sum', field: 'months' }] });
    expect(agg.body.data[0].values.sum_months).toBe('36');
    expect((await A.delete(`/records/warranty/${r1.body.data.id}`)).status).toBe(204);
    expect((await A.post('/records/warranty/query', {})).body.totalCount).toBe(1);

    // another custom object does not see these rows
    const o2 = await A.post('/metadata/objects', { apiName: 'asset', labelSingular: 'Asset', labelPlural: 'Assets' });
    expect((await A.post('/records/asset/query', {})).body.totalCount).toBe(0);
    expect(o2.status).toBe(201);

    expect((await A.delete(`/metadata/objects/${o.body.data.id}`)).status).toBe(204);
    expect((await A.post('/records/warranty/query', {})).status).toBe(404);
  });

  it('metadata cache is versioned: changes show up immediately', async () => {
    const before = (await A.get('/metadata/objects')).body.data.length;
    await A.post('/metadata/objects', { apiName: `thing${Date.now() % 100000}`, labelSingular: 'Thing', labelPlural: 'Things' });
    expect((await A.get('/metadata/objects')).body.data.length).toBe(before + 1);
  });
});
