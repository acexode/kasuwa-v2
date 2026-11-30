import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, signup, startApp, type TestTenant } from './helpers/app';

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

const person = async (n: number) => {
  const res = await A.post('/records/person', { name: { firstName: 'Ada', lastName: `Obi${n}` } });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data.id as string;
};

describe('W20-H: consent summary', () => {
  it('counts contacts, opt-ins, contacts without a ledger row, grant sources and the DND list', async () => {
    const [a, b] = [await person(1), await person(2)];
    await person(3);
    expect((await A.post(`/consent/people/${a}/grant`, { purpose: 'marketing', channel: 'WHATSAPP', source: 'web-form' })).status).toBeLessThan(300);
    expect((await A.post(`/consent/people/${b}/grant`, { purpose: 'marketing', channel: 'SMS', source: 'web-form' })).status).toBeLessThan(300);
    expect((await A.post(`/consent/people/${b}/withdraw`, { purpose: 'marketing', channel: 'SMS' })).status).toBeLessThan(300);
    expect((await A.post('/consent/dnd', { numbers: ['08031234567'], source: 'NCC' })).status).toBe(200);
    expect((await A.post('/consent/dnd', { numbers: ['08031234568'], source: 'CUSTOMER_REQUEST' })).status).toBe(200);

    const s = (await A.get('/consent/summary')).body.data;
    expect(s.contacts).toBe(3);
    expect(s.whatsappOptIn).toBe(1);
    expect(s.smsOptIn).toBe(0); // the withdrawal is the latest row
    expect(s.noConsentRecord).toBe(1);
    expect(s.sources).toEqual([{ source: 'web-form', count: 2 }]);
    expect(s.dnd).toMatchObject({ total: 2, ncc: 1, customerRequest: 1, tenant: 0 });
    expect(typeof s.dnd.lastNccAt).toBe('string');
  });

  it('never shows another tenant its numbers', async () => {
    const s = (await B.get('/consent/summary')).body.data;
    expect(s).toMatchObject({ contacts: 0, whatsappOptIn: 0, noConsentRecord: 0, sources: [], dnd: { total: 0, lastNccAt: null } });
  });
});

describe('W20-H: legal settings carry the officer and registration details', () => {
  it('stores and validates the new fields', async () => {
    const r = await A.put('/workspace/legal', { dpoName: 'Halima Yusuf', ndpcCategory: 'MAJOR', ndpcRegistrationNumber: 'NDPC/DCMI/2025/04412' });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ dpoName: 'Halima Yusuf', ndpcCategory: 'MAJOR', ndpcRegistrationNumber: 'NDPC/DCMI/2025/04412' });
    expect((await A.put('/workspace/legal', { ndpcCategory: 'HUGE' })).status).toBe(400);
    expect((await B.get('/workspace/legal')).body.data.dpoName).toBeNull();
  });
});
