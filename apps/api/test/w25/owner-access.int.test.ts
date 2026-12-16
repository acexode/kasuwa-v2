import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addMember, api, signup, startApp, type TestTenant } from '../helpers/app';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let M: ReturnType<typeof api>;
let memberId = '';
let adminMemberId = '';
let companyObjectId = '';
let adminRoleId = '';
const ids: Record<string, string> = {};

const names = async (c: ReturnType<typeof api>) => ((await c.get('/records/company?limit=100')).body.data as { name: string }[]).map((r) => r.name);

beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'OwnerAccess');
  A = api(app, t.token, t.slug);
  const m = await addMember(app, t, { role: 'Member', programmeIds: [t.programmeId] });
  M = api(app, m.token, t.slug);
  memberId = m.memberId;
  adminMemberId = t.memberId;
  companyObjectId = ((await A.get('/access/objects')).body.data as { id: string; apiName: string }[]).find((o) => o.apiName === 'company')!.id;
  adminRoleId = ((await A.get('/roles')).body.data as { id: string; label: string }[]).find((r) => r.label === 'Admin')!.id;
  const make = async (name: string, ownerId?: string) => {
    const r = await A.post('/records/company', { name, ...(ownerId ? { ownerId } : {}) });
    expect(r.status, name).toBe(201);
    ids[name] = r.body.data.id;
  };
  await make('No owner');
  await make('Member owns', memberId);
  await make('Admin owns', adminMemberId);
});
afterAll(async () => { await app.close(); });

describe('Owner on accounts and record access', () => {
  it('open accounts: everyone sees every account, owner or not', async () => {
    expect(await names(M)).toEqual(expect.arrayContaining(['No owner', 'Member owns', 'Admin owns']));
  });

  it('private accounts: a member sees only the ones they own', async () => {
    expect((await A.put(`/access/objects/${companyObjectId}/private`, { private: true })).status).toBe(204);
    expect((await names(M)).sort()).toEqual(['Member owns']);
    expect((await M.get(`/records/company/${ids['No owner']}`)).status).toBe(404);
    expect((await M.get(`/records/company/${ids['Member owns']}`)).status).toBe(200);
  });

  it('private accounts: the creator keeps access to what they made, owner or not', async () => {
    const r = await M.post('/records/company', { name: 'Made by member' });
    expect(r.status).toBe(201);
    ids['Made by member'] = r.body.data.id;
    expect(await names(M)).toContain('Made by member');
  });

  it('private accounts: the Admin role is not exempt; it needs an "any" rule to see what others made or own', async () => {
    // The admin created three accounts, so it still sees those; it neither owns nor created the member's.
    expect(await names(A)).not.toContain('Made by member');
    expect((await A.put('/access/rules', { roleId: adminRoleId, objectId: companyObjectId, predicate: { any: true } })).status).toBe(204);
    expect(await names(A)).toContain('Made by member');
  });

  it('changing the owner moves access with it', async () => {
    expect((await A.patch(`/records/company/${ids['Member owns']}`, { ownerId: null })).status).toBe(200);
    expect(await names(M)).not.toContain('Member owns');
    expect((await A.patch(`/records/company/${ids['No owner']}`, { ownerId: memberId })).status).toBe(200);
    expect(await names(M)).toContain('No owner');
  });

  it('turning private off restores open access', async () => {
    expect((await A.put(`/access/objects/${companyObjectId}/private`, { private: false })).status).toBe(204);
    expect((await names(M)).length).toBeGreaterThanOrEqual(3);
  });
});
