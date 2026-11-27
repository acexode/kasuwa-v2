import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RecomputeScheduler } from '../src/modules/formula/recompute.scheduler';
import { addMember, api, drainEvents, signup, startApp, type TestTenant } from './helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let other: TestTenant;
let B: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
  other = await signup(app);
  A = api(app, t.token, t.slug);
  B = api(app, other.token, other.slug);
});
afterAll(async () => {
  await app.close();
});

const person = (first: string, last: string, extra: object = {}) => ({ name: { firstName: first, lastName: last }, ...extra });

describe('S3 over HTTP: validation rules', () => {
  let objectId: string;
  it('creates a custom object with fields and a rule, then enforces it on create, update and batch', async () => {
    const o = await A.post('/metadata/objects', { apiName: 'invoice', labelSingular: 'Invoice', labelPlural: 'Invoices' });
    expect(o.status).toBe(201);
    objectId = o.body.data.id;
    for (const f of [
      { apiName: 'amount', label: 'Amount', type: 'NUMBER' },
      { apiName: 'status', label: 'Status', type: 'SELECT', options: [{ value: 'OPEN', label: 'Open' }, { value: 'PAID', label: 'Paid' }] },
    ]) expect((await A.post(`/metadata/objects/${objectId}/fields`, f)).status).toBe(201);

    const bad = await A.post(`/metadata/objects/${objectId}/validation-rules`, { name: 'x', expression: 'amount +', errorMessage: 'm' });
    expect(bad.status).toBe(400);
    const rule = await A.post(`/metadata/objects/${objectId}/validation-rules`, {
      name: 'positive', expression: 'amount > 0', errorMessage: 'Amount must be positive', errorField: 'amount',
    });
    expect(rule.status).toBe(201);
    await A.post(`/metadata/objects/${objectId}/validation-rules`, {
      name: 'paid_is_final', expression: 'PRIOR(status) != "PAID" || status = "PAID"', errorMessage: 'Paid invoices stay paid', errorField: 'status',
    });

    const ok = await A.post('/records/invoice', { name: 'INV-1', amount: 100, status: 'OPEN' });
    expect(ok.status).toBe(201);
    const rejected = await A.post('/records/invoice', { name: 'INV-2', amount: -1, status: 'OPEN' });
    expect(rejected.status).toBe(422);
    expect(rejected.body.errors).toEqual([{ field: 'amount', message: 'Amount must be positive' }]);

    const upd = await A.patch(`/records/invoice/${ok.body.data.id}`, { amount: 0 });
    expect(upd.status).toBe(422);
    await A.patch(`/records/invoice/${ok.body.data.id}`, { status: 'PAID' });
    const reopen = await A.patch(`/records/invoice/${ok.body.data.id}`, { status: 'OPEN' });
    expect(reopen.status).toBe(422);
    expect(reopen.body.errors[0].message).toBe('Paid invoices stay paid');

    const batch = await A.post('/records/invoice/batch', { records: [{ name: 'a', amount: 5 }, { name: 'b', amount: -5 }] });
    expect(batch.status).toBe(400); // foundation rejects the whole batch and indexes the item errors
    expect(batch.body.errors).toEqual([{ field: 'records[1].amount', message: 'Amount must be positive' }]);
    expect((await A.get('/records/invoice')).body.data.length).toBe(1); // batch rolled back as a whole
  });

  it('tests an unsaved rule and requires DATA_MODEL to change rules', async () => {
    const t1 = await A.post(`/metadata/objects/${objectId}/validation-rules/test`, {
      expression: 'amount > 100', errorMessage: 'too small', record: { amount: 5 },
    });
    expect(t1.body.data).toMatchObject({ passes: false });
    const member = await addMember(app, t, { role: 'Member', programmeIds: [t.programmeId] });
    const M = api(app, member.token, t.slug);
    expect((await M.get(`/metadata/objects/${objectId}/validation-rules`)).status).toBe(200);
    expect((await M.post(`/metadata/objects/${objectId}/validation-rules`, { name: 'n', expression: 'true', errorMessage: 'm' })).status).toBe(403);
  });

  it('does not leak rules across tenants', async () => {
    expect((await B.get(`/metadata/objects/${objectId}/validation-rules`)).status).toBe(404);
    const b2 = await B.post('/records/company', { name: 'Unaffected' });
    expect(b2.status).toBe(201);
  });
});

describe('S3 over HTTP: formulas and rollups', () => {
  it('validates formulas, stores them, and keeps a rollup current through events', async () => {
    const co = await A.post('/records/company', { name: 'Rollup Co' });
    const coId = co.body.data.id;
    const objs = (await A.get('/metadata/objects')).body.data as { id: string; apiName: string }[];
    const company = objs.find((o) => o.apiName === 'company')!;
    const opp = objs.find((o) => o.apiName === 'opportunity')!;

    const v = await A.post(`/metadata/objects/${company.id}/formula/validate`, { expression: 'UPPER(name) & "!"' });
    expect(v.body.data).toEqual({ ok: true, type: 'text' });
    const bad = await A.post(`/metadata/objects/${company.id}/formula/validate`, { expression: 'name + 1' });
    expect(bad.body.data.ok).toBe(false);

    const badRollup = await A.post(`/metadata/objects/${company.id}/rollup-fields`, {
      apiName: 'nope', label: 'Nope', rollup: { childObject: 'opportunity', relationField: 'ownerId', op: 'count' },
    });
    expect(badRollup.status).toBe(400);
    const f = await A.post(`/metadata/objects/${company.id}/rollup-fields`, {
      apiName: 'oppCount', label: 'Opps', rollup: { childObject: 'opportunity', relationField: 'companyId', op: 'count' },
    });
    expect(f.status).toBe(201);

    await A.post('/records/opportunity', { name: 'O1', companyId: coId });
    await A.post('/records/opportunity', { name: 'O2', companyId: coId });
    await drainEvents(app);
    await app.get(RecomputeScheduler).flush();
    const vals = await A.post(`/metadata/objects/${company.id}/formula/values`, { ids: [coId] });
    expect(vals.body.data[coId].oppCount).toBe(2);
    void opp;
  });
});

describe('S3 over HTTP: duplicates, merge, search, FX', () => {
  let a: string;
  let b: string;
  it('finds duplicates, warns on create and merges', async () => {
    a = (await A.post('/records/person', person('Ngozi', 'Eze', { emails: { primaryEmail: 'ngozi@x.ng' } }))).body.data.id;
    b = (await A.post('/records/person', person('Ngozi', 'Eze', { emails: { primaryEmail: 'NGOZI@x.ng' }, jobTitle: 'CTO' }))).body.data.id;
    const d = await A.post('/records/person/duplicates', { id: a });
    expect(d.status).toBe(200);
    expect(d.body.data[0]).toMatchObject({ id: b, score: 1 });
    const warn = await A.post('/records/person/duplicates/check', { record: { emails: { primaryEmail: 'ngozi@x.ng' } } });
    expect(warn.body.data.hasDuplicates).toBe(true);

    const m = await A.post('/records/person/merge', { survivorId: a, mergeIds: [b], fieldPriority: { jobTitle: b } });
    expect(m.status).toBe(200);
    expect((await A.get(`/records/person/${a}`)).body.data.jobTitle).toBe('CTO');
    expect((await A.get(`/records/person/${b}`)).status).toBe(404);
    expect((await A.post('/records/person/merge', { survivorId: a, mergeIds: [a] })).status).toBe(400);
  });

  it('searches across objects, permission- and tenant-aware', async () => {
    await A.post('/records/company', { name: 'Ngozi Holdings' });
    await drainEvents(app);
    const r = await A.get('/search?q=ngoz');
    expect(r.status).toBe(200);
    const objects = r.body.data.map((h: { object: string }) => h.object);
    expect(objects).toContain('company');
    expect(objects).toContain('person');
    expect((await B.get('/search?q=ngoz')).body.data).toEqual([]);
    expect((await A.get('/search')).status).toBe(400);
  });

  it('manages FX rates', async () => {
    const put = (path: string, body: object) =>
      request(app.getHttpServer()).put(`/api/v1${path}`).set('Authorization', `Bearer ${t.token}`).set('X-Kasuwa-Tenant', t.slug).send(body);
    expect((await put('/fx/settings', { corporateCurrency: 'NGN' })).body.data.corporateCurrency).toBe('NGN');
    expect((await put('/fx/rates', { rates: [{ date: '2026-01-01', base: 'USD', quote: 'NGN', rate: 1500 }] })).status).toBe(200);
    expect((await put('/fx/rates', { rates: [{ date: '2026-01-01', base: 'USD', quote: 'USD', rate: 1 }] })).status).toBe(400);
    const rates = await A.get('/fx/rates');
    expect(rates.body.data).toHaveLength(1);
    expect((await B.get('/fx/rates')).body.data).toEqual([]);
    expect((await A.post('/fx/sync', { date: '2026-02-01', base: 'EUR', quotes: ['NGN'] })).body.data.upserted).toBe(1);
  });
});
