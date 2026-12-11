import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMember, api, signup, startApp, type TestTenant } from './helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let M: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
  A = api(app, t.token, t.slug);
  const m = await addMember(app, t);
  M = api(app, m.token, t.slug);
});
afterAll(async () => { await app.close(); });

type V = { id: string; name: string; objectId: string };

describe('GET /views without an object', () => {
  it('lists the views the caller can see across objects, hiding others\' private views', async () => {
    const company = (await A.get('/views?object=company')).body.data as V[];
    const contact = (await A.get('/views?object=person')).body.data as V[];
    expect(company.length).toBeGreaterThan(0);
    expect(contact.length).toBeGreaterThan(0);
    const secret = await A.post('/views', { objectId: company[0]!.objectId, name: 'Admin private', type: 'TABLE', visibility: 'PRIVATE' });
    expect(secret.status).toBe(201);

    const all = await M.get('/views');
    expect(all.status).toBe(200);
    const list = all.body.data as V[];
    expect(new Set(list.map((v) => v.objectId)).size).toBeGreaterThanOrEqual(2);
    expect(list.map((v) => v.name)).not.toContain('Admin private');

    const mine = (await A.get('/views')).body.data as V[];
    expect(mine.map((v) => v.name)).toContain('Admin private');
  });

  it('creates a ticket linked to an account through the records route, and rejects an unknown account', async () => {
    const acc = (await A.post('/records/company', { name: 'Acme' })).body.data as { id: string };
    const ok = await A.post('/records/ticket', { subject: 'Printer', accountId: acc.id });
    expect(ok.status).toBe(201);
    expect(ok.body.data.accountId).toBe(acc.id);
    const bad = await A.post('/records/ticket', { subject: 'Ghost', accountId: '0190a000-0000-7000-8000-000000000000' });
    expect(bad.status).toBeGreaterThanOrEqual(400);
  });

  it('keeps the per-object list unchanged', async () => {
    const one = (await M.get('/views?object=company')).body.data as V[];
    const companyId = one[0]!.objectId;
    expect(one.every((v) => v.objectId === companyId)).toBe(true);
    expect(one.map((v) => v.name)).not.toContain('Admin private');
  });
});
