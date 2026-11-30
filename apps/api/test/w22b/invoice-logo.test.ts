import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'W22B Invoice Logo');
  A = api(app, t.token, t.slug);
});
afterAll(async () => { await app?.close(); });

describe('workspace logo on the public invoice', () => {
  it('is returned for the customer page once the workspace has one', async () => {
    const companyId = (await A.post('/records/company', { name: 'Chisco' })).body.data.id;
    const inv = (await A.post('/invoices', { companyId, lines: [{ description: 'Hotline', quantity: 1, unitPriceMinor: '100000' }] })).body.data;
    await A.post(`/invoices/${inv.id}/issue`);
    const token = ((await A.get(`/invoices/${inv.id}/detail`)).body.data.publicPath as string).replace('/i/', '');
    const none = await request(app.getHttpServer()).get(`/api/v1/public/invoices/${token}?v=w`);
    expect(none.body.data.sellerLogoUrl).toBeNull();
    expect((await A.patch('/workspace', { logoUrl: 'https://cdn.example.com/acme.png' })).status).toBe(200);
    const withLogo = await request(app.getHttpServer()).get(`/api/v1/public/invoices/${token}?v=w`);
    expect(withLogo.body.data.sellerLogoUrl).toBe('https://cdn.example.com/acme.png');
  });
});
