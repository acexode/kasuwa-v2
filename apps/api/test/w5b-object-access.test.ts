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
