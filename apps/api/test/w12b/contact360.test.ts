import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { FollowService } from '../../src/modules/contact360/follow.service';
import { addMember, api, drainEvents, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let db: DbService;

const person = async (A2: ReturnType<typeof api>, extra: Record<string, unknown> = {}) => {
  const r = await A2.post('/records/person', { name: { firstName: 'Ada', lastName: 'Obi' }, ...extra });
  expect(r.status).toBe(201);
  return r.body.data.id as string;
};

beforeAll(async () => {
  app = await startApp();
  db = app.get(DbService);
  t = await signup(app);
  A = api(app, t.token, t.slug);
});
afterAll(async () => {
  await app.close();
});

describe('follow and unfollow', () => {
  it('follows any object, is idempotent, and counts followers', async () => {
    const co = (await A.post('/records/company', { name: 'Sahel Haulage' })).body.data.id as string;
    expect((await A.get(`/records/company/${co}/follow`)).body.data).toEqual({ following: false, followers: 0 });
    expect((await A.put(`/records/company/${co}/follow`)).body.data).toEqual({ following: true, followers: 1 });
    expect((await A.put(`/records/company/${co}/follow`)).body.data).toEqual({ following: true, followers: 1 });
    expect((await A.delete(`/records/company/${co}/follow`)).body.data).toEqual({ following: false, followers: 0 });
    const op = (await A.post('/records/opportunity', { name: 'Fleet deal' })).body.data.id as string;
    expect((await A.put(`/records/opportunity/${op}/follow`)).body.data.following).toBe(true);
  });

  it('refuses a record that does not exist or belongs to another tenant', async () => {
    const other = await signup(app);
    const O = api(app, other.token, other.slug);
    const mine = await person(A);
    expect((await O.put(`/records/person/${mine}/follow`)).status).toBe(404);
    expect((await O.get(`/records/person/${mine}/follow`)).status).toBe(404);
    expect((await A.put('/records/person/00000000-0000-4000-8000-000000000000/follow')).status).toBe(404);
    expect((await A.put('/records/nothing/00000000-0000-4000-8000-000000000000/follow')).status).toBeGreaterThanOrEqual(400);
  });

  it('tells followers about changes but not the person who made them', async () => {
    const colleague = await addMember(app, t, { role: 'Admin', programmeIds: [t.programmeId] });
    const C = api(app, colleague.token, t.slug);
    const id = await person(A);
    await C.put(`/records/person/${id}/follow`);
    await A.put(`/records/person/${id}/follow`);
    await drainEvents(app);
    await A.patch(`/records/person/${id}`, { jobTitle: 'Head of Procurement' });
    await drainEvents(app);
    const theirs = (await C.get('/notifications')).body.data as { type: string; body: string; link: string }[];
    const hit = theirs.filter((n) => n.type === 'follow.activity');
    expect(hit).toHaveLength(1);
    expect(hit[0]!.body).toContain('jobTitle');
    expect(hit[0]!.link).toBe(`/${t.slug}/objects/person/${id}`);
    const mine = (await A.get('/notifications')).body.data as { type: string }[];
    expect(mine.filter((n) => n.type === 'follow.activity')).toHaveLength(0);
  });

  it('stops notifying after an unfollow', async () => {
    const colleague = await addMember(app, t, { role: 'Admin', programmeIds: [t.programmeId] });
    const C = api(app, colleague.token, t.slug);
    const id = await person(A);
    await C.put(`/records/person/${id}/follow`);
    await C.delete(`/records/person/${id}/follow`);
    await A.patch(`/records/person/${id}`, { city: 'Kano' });
    await drainEvents(app);
    expect(((await C.get('/notifications')).body.data as { type: string }[]).filter((n) => n.type === 'follow.activity')).toHaveLength(0);
  });

  it('notifies followers of a contact about its calls', async () => {
    const colleague = await addMember(app, t, { role: 'Admin', programmeIds: [t.programmeId] });
    const C = api(app, colleague.token, t.slug);
    const id = await person(A);
    await C.put(`/records/person/${id}/follow`);
    const svc = app.get(FollowService);
    const n = await svc.notifyFollowers({ id: 'evt-1', tenantId: t.tenantId, type: 'call.ended', object: 'call', recordId: '00000000-0000-4000-8000-000000000001', payload: { personId: id }, actor: { type: 'system', id: 'x' } });
    expect(n).toBe(1);
  });
});

describe('contact profile', () => {
  it('is empty for a plain contact', async () => {
    const id = await person(A);
    expect((await A.get(`/contacts/${id}/profile`)).body.data).toMatchObject({ vip: false, customerSince: null, dnd: false, language: null, languageSource: null, carrier: null, preferredChannel: null, lifetimeValue: [] });
  });

  it('reports VIP, customer since, DND and language where the data exists', async () => {
    const id = await person(A, { vip: true, phones: { primaryPhoneNumber: '803 555 0190', primaryPhoneCountryCode: 'NG' } });
    const o1 = await A.post('/records/opportunity', { name: 'First order', stage: 'WON', winLossReason: 'PRICE', closeDate: '2019-04-02', pointOfContactId: id });
    expect(o1.status, JSON.stringify(o1.body)).toBe(201);
    await A.post('/records/opportunity', { name: 'Later order', stage: 'WON', winLossReason: 'PRICE', closeDate: '2023-01-10', pointOfContactId: id });
    await A.post('/records/opportunity', { name: 'Open one', stage: 'QUALIFICATION', closeDate: '2015-01-01', pointOfContactId: id });
    await A.post('/consent/dnd', { numbers: ['+2348035550190'], source: 'TENANT' });
    await db.withTenantTx(systemContext(t.tenantId), (tx) => tx.execute(sql`insert into conversation (tenant_id, person_id, language, channel, last_message_at) values (${t.tenantId}, ${id}, 'yo', 'WHATSAPP', now())`));
    const p = (await A.get(`/contacts/${id}/profile`)).body.data;
    expect(p).toMatchObject({ vip: true, customerSince: '2019-04-02', dnd: true, language: 'yo', languageSource: 'conversation', carrier: 'MTN' });
  });

  it('is not readable across tenants', async () => {
    const other = await signup(app);
    const id = await person(A);
    expect((await api(app, other.token, other.slug).get(`/contacts/${id}/profile`)).status).toBe(404);
  });
});

describe('AI sentiment', () => {
  it('rates nothing when there is nothing to rate', async () => {
    const id = await person(A);
    const r = await A.post('/ai/sentiment', { object: 'person', id });
    expect(r.status).toBe(201);
    expect(r.body.data.items).toEqual([]);
  });

  it('never invents labels when the model answers off-format', async () => {
    const id = await person(A);
    await A.post('/notes', { title: 'Call', body: 'Customer was unhappy about the late delivery', links: [{ object: 'person', recordId: id }] });
    const r = await A.post('/ai/sentiment', { object: 'person', id });
    expect(r.status).toBe(201);
    for (const i of r.body.data.items as { label: string }[]) expect(['positive', 'neutral', 'negative']).toContain(i.label);
  });
});
