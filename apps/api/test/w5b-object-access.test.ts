import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMember, api, signup, startApp, type TestTenant } from './helpers/app';

let app: NestExpressApplication;
let t: TestTenant;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'W5B Access');
});
afterAll(async () => {
  await app.close();
});

describe('GET /tenant/object-access', () => {
  it('gives an admin full access to every active object', async () => {
    const res = await api(app, t.token, t.slug).get('/tenant/object-access');
    expect(res.status).toBe(200);
    expect(res.body.data.company).toEqual({ read: true, create: true, update: true, softDelete: true, destroy: true });
    expect(Object.keys(res.body.data).length).toBeGreaterThan(3);
  });

  it('reports the member role without destroy rights and rejects anonymous callers', async () => {
    const m = await addMember(app, t, { role: 'Member' });
    const res = await api(app, m.token, t.slug).get('/tenant/object-access');
    expect(res.status).toBe(200);
    expect(res.body.data.company.read).toBe(true);
    expect(res.body.data.company.destroy).toBe(false);
    const anon = await api(app, 'bad-token', t.slug).get('/tenant/object-access');
    expect(anon.status).toBe(401);
  });
});

describe('GET /members/directory', () => {
  it('lists active members for a plain member, who cannot use /members', async () => {
    const m = await addMember(app, t, { role: 'Member' });
    const asMember = api(app, m.token, t.slug);
    expect((await asMember.get('/members')).status).toBe(403);
    const res = await asMember.get('/members/directory');
    expect(res.status).toBe(200);
    const ids = (res.body.data as { id: string; email: string }[]).map((x) => x.id);
    expect(ids).toContain(t.memberId);
    expect(ids).toContain(m.memberId);
  });

  it('never lists another tenant\'s members', async () => {
    const other = await signup(app, 'W5B Other');
    const res = await api(app, t.token, t.slug).get('/members/directory');
    expect((res.body.data as { id: string }[]).map((x) => x.id)).not.toContain(other.memberId);
  });
});

describe('trash and merge queries the web client sends', () => {
  it('lists only trashed records with withDeleted + deletedAt isNotEmpty, restores and finds by id list', async () => {
    const c = api(app, t.token, t.slug);
    const a = (await c.post('/records/company', { name: 'Trash me' })).body.data as { id: string };
    const b = (await c.post('/records/company', { name: 'Keep me' })).body.data as { id: string };
    expect((await c.delete(`/records/company/${a.id}`)).status).toBe(204);

    const trash = await c.post('/records/company/query', { withDeleted: true, filter: { deletedAt: { isNotEmpty: true } } });
    expect(trash.status).toBe(200);
    expect((trash.body.data as { id: string }[]).map((r) => r.id)).toEqual([a.id]);

    const byIds = await c.post('/records/company/query', { filter: { id: { in: [a.id, b.id] } } });
    expect((byIds.body.data as { id: string }[]).map((r) => r.id)).toEqual([b.id]);

    const restored = await c.post('/bulk/company/restore', { ids: [a.id] });
    expect(restored.body.data.succeeded).toBe(1);
    const again = await c.post('/records/company/query', { withDeleted: true, filter: { deletedAt: { isNotEmpty: true } } });
    expect((again.body.data as { id: string }[]).map((r) => r.id)).not.toContain(a.id);

    await c.delete(`/records/company/${b.id}`);
    expect((await c.delete(`/records/company/${b.id}?hard=true`)).status).toBe(204);
  });
});
