import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addMember, api, signup, startApp, type TestTenant } from '../helpers/app';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let app: NestExpressApplication;
let t: TestTenant;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'Snippets');
});
afterAll(async () => { await app.close(); });

describe('workspace-wide snippets and templates', () => {
  it('a plain member can keep personal ones but not share them', async () => {
    const m = api(app, (await addMember(app, t, { role: 'Member' })).token, t.slug);
    expect((await m.post('/email-snippets', { shortcut: '/mine', bodyHtml: '<p>mine</p>' })).status).toBe(201);
    expect((await m.post('/email-snippets', { shortcut: '/all', bodyHtml: '<p>all</p>', shared: true })).status).toBe(403);
    expect((await m.post('/email-templates', { name: 'Mine', bodyHtml: '<p>x</p>' })).status).toBe(201);
    expect((await m.post('/email-templates', { name: 'All', bodyHtml: '<p>x</p>', shared: true })).status).toBe(403);
  });

  it('a workspace admin can share them', async () => {
    const admin = api(app, t.token, t.slug);
    const s = await admin.post('/email-snippets', { shortcut: '/team', bodyHtml: '<p>team</p>', shared: true });
    expect(s.status).toBe(201);
    expect(s.body.data.owner_member_id ?? s.body.data.ownerMemberId ?? null).toBeNull();
    expect((await admin.post('/email-templates', { name: 'Team', bodyHtml: '<p>x</p>', shared: true })).status).toBe(201);
  });
});
