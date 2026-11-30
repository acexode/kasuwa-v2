import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMember, api, signup, startApp, type TestTenant } from './helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let admin: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'W20B Workspace');
  admin = api(app, t.token, t.slug);
});
afterAll(async () => {
  await app.close();
});

describe('workspace settings figures', () => {
  it('says where the data lives and when the workspace was created', async () => {
    const w = (await admin.get('/workspace')).body.data;
    expect(w.region).toMatch(/^[a-z]{2}$/);
    expect(Number.isNaN(Date.parse(w.createdAt))).toBe(false);
  });

  it('adds activity, two-factor and team names to the member list', async () => {
    const m = await addMember(app, t);
    const team = (await admin.post('/teams', { name: 'Lagos sales' })).body.data as { id: string };
    const list = () => admin.get('/members/admin').then((r) => r.body.data as { email: string; lastActiveAt: string | null; twoFactor: boolean; teamNames: string[] }[]);
    const before = (await list()).find((x) => x.email === m.email)!;
    expect(before.twoFactor).toBe(false);
    expect(before.teamNames).toEqual([]);
    expect(before.lastActiveAt === null || !Number.isNaN(Date.parse(before.lastActiveAt))).toBe(true);
    // The signed-in owner has a live session in this workspace.
    expect((await list()).find((x) => x.email === t.email)!.lastActiveAt).not.toBeNull();

    const me = (await admin.get('/members/admin')).body.data.find((x: { email: string }) => x.email === m.email) as { userId: string };
    expect((await admin.put(`/teams/${team.id}/members/${me.userId}`, { role: 'lead' })).status).toBe(204);
    expect((await list()).find((x) => x.email === m.email)!.teamNames).toEqual(['Lagos sales']);
  });

  it('lists each team with its lead and the first members', async () => {
    const team = (await admin.post('/teams', { name: 'Support' })).body.data as { id: string };
    const me = (await admin.get('/members/admin')).body.data.find((x: { email: string }) => x.email === t.email) as { userId: string };
    await admin.put(`/teams/${team.id}/members/${me.userId}`, { role: 'lead' });
    const row = (await admin.get('/teams')).body.data.find((x: { id: string }) => x.id === team.id);
    expect(row).toMatchObject({ name: 'Support', memberCount: 1, leadUserId: me.userId, userIds: [me.userId], programmeName: null });
  });

  it('counts seats, files and messages for the usage page, for this workspace only', async () => {
    const o = (await admin.get('/usage/overview')).body.data;
    expect(o.members).toBeGreaterThanOrEqual(2);
    expect(o).toMatchObject({ invited: 0, storageBytes: 0, emails: 0, chats: 0 });
    expect(o.periodStart).toMatch(/^\d{4}-\d{2}-01$/);
    const other = await signup(app, 'W20B Other');
    const theirs = (await api(app, other.token, other.slug).get('/usage/overview')).body.data;
    expect(theirs.members).toBe(1);
  });
});
