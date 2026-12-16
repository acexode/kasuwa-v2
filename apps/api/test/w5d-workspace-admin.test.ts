import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMember, api, signup, startApp, type TestTenant } from './helpers/app';
import { DbService } from '../src/core/db/db.service';

let app: NestExpressApplication;
let a: TestTenant;
let b: TestTenant;
let adminA: ReturnType<typeof api>;
let adminB: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  a = await signup(app, 'W5D A');
  b = await signup(app, 'W5D B');
  adminA = api(app, a.token, a.slug);
  adminB = api(app, b.token, b.slug);
});
afterAll(async () => {
  await app.close();
});

describe('lab toggles', () => {
  it('lists, toggles per workspace, and is isolated between tenants', async () => {
    const before = await adminA.get('/workspace/lab');
    expect(before.status).toBe(200);
    // Already-shipped features start on; the rest start off.
    expect(before.body.data.filter((f: { enabled: boolean }) => f.enabled).map((f: { key: string }) => f.key).sort()).toEqual(['ai-record-summaries', 'command-menu-ask-ai', 'timeline-grouping']);
    const key = 'timeline-grouping';
    const off = await adminA.put(`/workspace/lab/${key}`, { enabled: false });
    expect(off.status).toBe(200);
    expect(off.body.data.find((f: { key: string }) => f.key === key).enabled).toBe(false);
    const other = await adminB.get('/workspace/lab');
    expect(other.body.data.find((f: { key: string }) => f.key === key).enabled).toBe(true);
    expect((await adminA.put('/workspace/lab/nope', { enabled: true })).status).toBe(404);
  });

  it('requires the WORKSPACE flag to change a toggle', async () => {
    const m = await addMember(app, a);
    const asMember = api(app, m.token, a.slug);
    expect((await asMember.get('/workspace/lab')).status).toBe(200);
    expect((await asMember.put('/workspace/lab/kanban-wip-limits', { enabled: true })).status).toBe(403);
  });
});

describe('legal settings', () => {
  it('saves links and records DPA acceptance', async () => {
    const r = await adminA.put('/workspace/legal', { privacyPolicyUrl: 'https://example.com/privacy', dpaContactEmail: 'dpo@example.com' });
    expect(r.status).toBe(200);
    expect(r.body.data.privacyPolicyUrl).toBe('https://example.com/privacy');
    expect((await adminA.put('/workspace/legal', { termsUrl: 'not a url' })).status).toBe(400);
    const acc = await adminA.post('/workspace/legal/accept-dpa');
    expect(acc.body.data.dpaAcceptedAt).toBeTruthy();
    expect((await adminB.get('/workspace/legal')).body.data.privacyPolicyUrl).toBeNull();
  });
});

describe('delete workspace', () => {
  it('is owner-only and needs the address retyped', async () => {
    const t = await signup(app, 'W5D Doomed');
    const owner = api(app, t.token, t.slug);
    const second = await addMember(app, t, { role: 'Admin' });
    const asSecond = api(app, second.token, t.slug);
    expect((await owner.get('/workspace/owner')).body.data.isOwner).toBe(true);
    expect((await asSecond.get('/workspace/owner')).body.data.isOwner).toBe(false);
    expect((await asSecond.post('/workspace/delete', { confirm: t.slug })).status).toBe(403);
    expect((await owner.post('/workspace/delete', { confirm: 'wrong' })).status).toBe(400);
    expect((await owner.post('/workspace/delete', { confirm: t.slug })).status).toBe(204);
    expect((await owner.get('/workspace')).status).toBeGreaterThanOrEqual(400);
  });
});

describe('after a workspace is deleted', () => {
  it('still lists it for the owner, marked deleted, so the web app can skip it', async () => {
    const t = await signup(app, 'W5D Gone');
    const owner = api(app, t.token, t.slug);
    expect((await owner.post('/workspace/delete', { confirm: t.slug })).status).toBe(204);
    const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', `Bearer ${t.token}`);
    expect(me.status).toBe(200);
    const m = (me.body.data.memberships as { tenant: { slug: string; status: string } }[]).find((x) => x.tenant.slug === t.slug);
    expect(m?.tenant.status).toBe('deleted');
  });
});

describe('instance admin', () => {
  it('rejects ordinary tenant admins, admits flagged users, and redacts config', async () => {
    expect((await adminA.get('/admin/health')).status).toBe(403);
    expect((await adminA.get('/admin/access')).body.data.isInstanceAdmin).toBe(false);
    await app.get(DbService).withGlobalTx((tx) => tx.execute(sql`update "user" set is_instance_admin = true where id = ${a.userId}`));
    expect((await adminA.get('/admin/access')).body.data.isInstanceAdmin).toBe(true);
    const h = await adminA.get('/admin/health');
    expect(h.status).toBe(200);
    expect(h.body.data.indicators.map((i: { id: string }) => i.id)).toEqual(['database', 'redis']);
    expect((await adminA.get('/admin/queues')).status).toBe(200);
    const cfg = (await adminA.get('/admin/config')).body.data as { name: string; value: string }[];
    expect(cfg.find((c) => c.name === 'ENCRYPTION_KEY')!.value).toBe('********');
    expect(JSON.stringify(cfg)).not.toContain('kasuwa_owner_dev');
    const ws = (await adminA.get('/admin/workspaces')).body.data as { id: string }[];
    expect(ws.length).toBeGreaterThanOrEqual(2);
    expect((await adminA.put(`/admin/workspaces/${b.tenantId}/flags/timeline-grouping`, { enabled: true })).status).toBe(204);
    expect((await adminB.get('/workspace/lab')).body.data.find((f: { key: string }) => f.key === 'timeline-grouping').enabled).toBe(true);
    // a second user in the same tenant is still not an instance admin
    const m = await addMember(app, a, { role: 'Admin' });
    expect((await api(app, m.token, a.slug).get('/admin/health')).status).toBe(403);
  });
});

describe('communication: topics and unsubscribers', () => {
  it('renames a topic, adds and removes a manual unsubscriber, and isolates tenants', async () => {
    const topic = (await adminA.post('/campaigns/topics', { name: 'Product news' })).body.data as { id: string };
    const upd = await adminA.patch(`/campaigns/topics/${topic.id}`, { name: 'Product updates', description: 'Monthly' });
    expect(upd.status).toBe(200);
    expect(upd.body.data.name).toBe('Product updates');
    expect((await adminB.patch(`/campaigns/topics/${topic.id}`, { name: 'Hijack' })).status).toBe(404);
    expect((await adminA.post('/campaigns/suppressions', { email: 'nobody@example.com' })).status).toBe(201);
    expect((await adminA.post('/campaigns/suppressions', { email: 'bad' })).status).toBe(400);
    const list = (await adminA.get('/campaigns/suppressions')).body.data as { email: string }[];
    expect(list.some((x) => x.email === 'nobody@example.com')).toBe(true);
    expect(((await adminB.get('/campaigns/suppressions')).body.data as { email: string }[]).length).toBe(0);
    expect((await adminA.get('/campaigns/topic-unsubscribes')).status).toBe(200);
    expect((await adminA.delete('/campaigns/suppressions/nobody@example.com')).status).toBe(200);
  });
});
