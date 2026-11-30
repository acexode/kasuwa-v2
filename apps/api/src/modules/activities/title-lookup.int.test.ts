import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMember, api, signup, startApp, type TestTenant } from '../../../test/helpers/app';

// Batch title lookups behind the web field system: members by id, and records by id (including trashed ones).
let app: NestExpressApplication;
let t: TestTenant;
let other: TestTenant;
let A: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
  other = await signup(app);
  A = api(app, t.token, t.slug);
});
afterAll(async () => {
  await app.close();
});

describe('GET /members/directory?ids=', () => {
  it('resolves the given members to names, in one request', async () => {
    const extra = await addMember(app, t);
    const res = await A.get(`/members/directory?ids=${t.memberId},${extra.memberId}`);
    expect(res.status).toBe(200);
    const data = res.body.data as { id: string; name: string; email: string }[];
    expect(data.map((m) => m.id).sort()).toEqual([t.memberId, extra.memberId].sort());
    expect(data.every((m) => m.name.length > 0)).toBe(true);
  });

  it('ignores junk ids and returns nothing for an empty valid list', async () => {
    expect((await A.get(`/members/directory?ids=not-a-uuid,${t.memberId}`)).body.data).toHaveLength(1);
    expect((await A.get('/members/directory?ids=not-a-uuid')).body.data).toEqual([]);
  });

  it('works for a plain member (the admin-only /members list would be 403)', async () => {
    const plain = await addMember(app, t, { role: 'Member' });
    const res = await api(app, plain.token, t.slug).get(`/members/directory?ids=${t.memberId}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  it('never resolves a member of another tenant', async () => {
    const res = await A.get(`/members/directory?ids=${other.memberId}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });
});

describe('record title lookup through the records query', () => {
  it('finds records by id list, including trashed ones, and respects tenant isolation', async () => {
    const mk = async (name: string) => (await A.post('/records/company', { name })).body.data.id as string;
    const [a, b, c] = [await mk('Initech'), await mk('Globex'), await mk('Hooli')];
    await A.delete(`/records/company/${c}`);

    const found = await A.post('/records/company/query', { filter: { id: { in: [a, b, c] } }, limit: 100, withDeleted: true });
    expect(found.status).toBe(200);
    expect((found.body.data as { id: string; name: string }[]).map((r) => r.name).sort()).toEqual(['Globex', 'Hooli', 'Initech']);

    const live = await A.post('/records/company/query', { filter: { id: { in: [a, b, c] } }, limit: 100 });
    expect((live.body.data as unknown[]).length).toBe(2);

    const foreign = await api(app, other.token, other.slug).post('/records/company/query', { filter: { id: { in: [a, b, c] } }, withDeleted: true });
    expect(foreign.body.data).toEqual([]);
  });
});
