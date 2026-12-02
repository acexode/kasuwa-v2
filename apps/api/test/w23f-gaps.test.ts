import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, signup, startApp, type TestTenant } from './helpers/app';
import * as portalPorts from '../src/modules/portal/ports';
import { cleanQuickReplies } from '../src/modules/channels/webchat.service';

let app: NestExpressApplication;
let t: TestTenant;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'Brand Test Co');
});
afterAll(async () => {
  await app.close();
});

describe('public branding for customer-facing pages', () => {
  it('serves the workspace name without signing in, and its logo once set', async () => {
    const anon = (slug: string) => request(app.getHttpServer()).get(`/api/v1/public/branding/${slug}`);
    const before = await anon(t.slug);
    expect(before.status).toBe(200);
    expect(before.body.data).toMatchObject({ name: 'Brand Test Co', slug: t.slug, logoUrl: null });
    const set = await api(app, t.token, t.slug).patch('/workspace', { logoUrl: 'https://cdn.example.com/logo.png' });
    expect(set.status).toBe(200);
    expect((await anon(t.slug)).body.data.logoUrl).toBe('https://cdn.example.com/logo.png');
  });
  it('answers 404 for an unknown workspace and exposes nothing else', async () => {
    expect((await request(app.getHttpServer()).get('/api/v1/public/branding/no-such-workspace-xyz')).status).toBe(404);
    const ok = await request(app.getHttpServer()).get(`/api/v1/public/branding/${t.slug}`);
    expect(Object.keys(ok.body.data).sort()).toEqual(['logoUrl', 'name', 'privacyPolicyUrl', 'slug', 'termsUrl']);
  });
});

describe('web chat quick replies', () => {
  it('keeps at most six trimmed, distinct one-line replies', () => {
    expect(cleanQuickReplies(undefined)).toEqual([]);
    expect(cleanQuickReplies(['  Hi  there ', 'Hi there', '', 5, 'a', 'b', 'c', 'd', 'e'])).toEqual(['Hi there', 'a', 'b', 'c', 'd', 'e']);
  });
});

describe('BPO portal dashboard trends', () => {
  it('returns a 14-day series per chart even when the programme has no activity yet', async () => {
    const port = app.get<portalPorts.BpoPortalPort>(portalPorts.BPO_PORTAL_PORT, { strict: false });
    const d = await port.slaDashboard!(t.tenantId, '00000000-0000-0000-0000-000000000001');
    expect(d.trends?.map((x) => x.key)).toEqual(['tickets', 'sla', 'qa']);
    expect(d.trends![0]!.points).toHaveLength(14);
    expect(d.trends![1]!.points.every((p) => p.value === null)).toBe(true);
  });
});
