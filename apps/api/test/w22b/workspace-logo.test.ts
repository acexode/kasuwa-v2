import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'W22B Logo');
  A = api(app, t.token, t.slug);
});
afterAll(async () => { await app?.close(); });

const info = (slug: string) => request(app.getHttpServer()).get(`/api/v1/portal/public/${t.slug}/${slug}`);

describe('workspace logo', () => {
  it('shows on portals that have no logo of their own, and never replaces a portal logo', async () => {
    expect((await A.post('/portals', { kind: 'customer', name: 'Plain', slug: 'plain-portal' })).status).toBe(201);
    expect((await A.post('/portals', { kind: 'customer', name: 'Own', slug: 'own-portal', branding: { logoUrl: 'https://cdn.example.com/own.png' } })).status).toBe(201);
    expect((await info('plain-portal')).body.branding?.logoUrl ?? (await info('plain-portal')).body.data?.branding?.logoUrl).toBeUndefined();

    expect((await A.patch('/workspace', { logoUrl: 'https://cdn.example.com/workspace.png' })).status).toBe(200);
    const plain = await info('plain-portal').expect(200);
    const own = await info('own-portal').expect(200);
    const logo = (b: { branding?: { logoUrl?: string }; data?: { branding?: { logoUrl?: string } } }) => b.branding?.logoUrl ?? b.data?.branding?.logoUrl;
    expect(logo(plain.body)).toBe('https://cdn.example.com/workspace.png');
    expect(logo(own.body)).toBe('https://cdn.example.com/own.png');
  });
});
