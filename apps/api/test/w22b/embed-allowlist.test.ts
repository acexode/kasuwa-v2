import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'W22B Embed');
  A = api(app, t.token, t.slug);
  const f = await A.post('/records/marketingForm', {
    name: 'Embed me', slug: 'embed-me', target: 'contact',
    fields: [{ key: 'email', label: 'Email', type: 'email', required: true, mapTo: 'email' }],
  });
  expect(f.status, JSON.stringify(f.body)).toBe(201);
  expect((await A.post(`/forms/${f.body.data.id}/publish`)).status).toBe(201);
});
afterAll(async () => { await app?.close(); });

const page = () => request(app.getHttpServer()).get(`/api/v1/public/forms/${t.slug}/embed-me/page`);

describe('workspace embed allowlist', () => {
  it('only lets this site frame hosted pages until origins are added', async () => {
    const before = await page().expect(200);
    expect(before.headers['content-security-policy']).toContain("frame-ancestors 'self'");
    expect(before.headers['content-security-policy']).not.toContain('intranet');
  });

  it('adds the saved origins to frame-ancestors and drops removed ones', async () => {
    expect((await A.patch('/workspace', { embedAllowlist: ['https://intranet.example.com', 'https://b.example.org'] })).status).toBe(200);
    const on = await page().expect(200);
    expect(on.headers['content-security-policy']).toMatch(/frame-ancestors 'self' https:\/\/intranet\.example\.com https:\/\/b\.example\.org$/);
    expect((await A.patch('/workspace', { embedAllowlist: [] })).status).toBe(200);
    const off = await page().expect(200);
    expect(off.headers['content-security-policy']).toMatch(/frame-ancestors 'self'$/);
  });
});
