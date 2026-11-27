import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CommunityService } from '../src/modules/community/community.service';
import { LogPortalMail } from '../src/modules/portal/ports';
import { addMember, api, signup, startApp, type TestTenant } from './helpers/app';
import { makeContact, makePortal, pget, portalUser, ppost } from './w48-fixture';

let app: NestExpressApplication;
let admin: TestTenant;
let other: TestTenant;
let A: ReturnType<typeof api>;
let portal: { portalId: string; slug: string };
let portal2: { portalId: string; slug: string };
let alice: string;
let bob: string;
let pubCat: string;
let memCat: string;
let modCat: string;
let scopedCat: string;
const http = () => request(app.getHttpServer());

beforeAll(async () => {
  app = await startApp();
  admin = await signup(app);
  other = await signup(app);
  A = api(app, admin.token, admin.slug);
  portal = await makePortal(app, admin, 'customer');
  portal2 = await makePortal(app, admin, 'customer');
  const ca = await makeContact(app, admin, 'alice');
  const cb = await makeContact(app, admin, 'bob');
  alice = (await portalUser(app, admin, portal, { email: ca.email, personId: ca.personId })).token;
  bob = (await portalUser(app, admin, portal, { email: cb.email, personId: cb.personId })).token;
  const mk = async (body: object) => (await A.post('/records/communityCategory', body)).body.data.id as string;
  pubCat = await mk({ name: 'Announcements', visibility: 'public' });
  memCat = await mk({ name: 'Members only', visibility: 'members' });
  modCat = await mk({ name: 'Moderated', visibility: 'members', requiresModeration: true });
  scopedCat = await mk({ name: 'Portal two only', visibility: 'public', portalId: portal2.portalId });
});
afterAll(async () => {
  await app.close();
});

const topic = (token: string, categoryId: string, title = 'How do I export my invoices?') => ppost(app, token, '/portal/community/topics', { categoryId, title, body: 'I cannot find the export button anywhere.' });

describe('forums', () => {
  it('lists categories per portal, and anonymous visitors only see public ones', async () => {
    const mine = (await pget(app, alice, '/portal/community/categories')).body.data.map((c: { name: string }) => c.name).sort();
    expect(mine).toEqual(['Announcements', 'Members only', 'Moderated']);
    const anon = await http().get(`/api/v1/portal/public/${admin.slug}/${portal.slug}/community/categories`);
    expect(anon.body.data.map((c: { name: string }) => c.name)).toEqual(['Announcements']);
    const anon2 = await http().get(`/api/v1/portal/public/${admin.slug}/${portal2.slug}/community/categories`);
    expect(anon2.body.data.map((c: { name: string }) => c.name).sort()).toEqual(['Announcements', 'Portal two only']);
    // a category tied to another portal cannot be posted to or read
    expect((await topic(alice, scopedCat)).status).toBe(404);
    expect((await pget(app, alice, `/portal/community/topics?categoryId=${scopedCat}`)).status).toBe(404);
  });

  it('topics, replies, upvotes (toggle), best answer by the asker only', async () => {
    const t = (await topic(alice, memCat)).body.data;
    expect(t.status).toBe('OPEN');
    expect((await ppost(app, bob, `/portal/community/topics/${t.id}/replies`, { body: 'Use Settings > Export.' })).status).toBe(201);
    const detail = (await pget(app, alice, `/portal/community/topics/${t.id}`)).body.data;
    expect(detail.replies).toHaveLength(1);
    expect(detail.replyCount).toBe(1);
    const replyId = detail.replies[0].id as string;
    expect((await ppost(app, alice, `/portal/community/topics/${t.id}/vote`)).body.data).toEqual({ upvotes: 1, voted: true });
    expect((await ppost(app, bob, `/portal/community/topics/${t.id}/vote`)).body.data.upvotes).toBe(2);
    expect((await ppost(app, alice, `/portal/community/topics/${t.id}/vote`)).body.data).toEqual({ upvotes: 1, voted: false });
    expect((await ppost(app, alice, `/portal/community/replies/${replyId}/vote`)).body.data.upvotes).toBe(1);

    expect((await ppost(app, bob, `/portal/community/replies/${replyId}/best`)).status).toBe(403);
    expect((await ppost(app, alice, `/portal/community/replies/${replyId}/best`)).status).toBe(200);
    const after = (await pget(app, bob, `/portal/community/topics/${t.id}`)).body.data;
    expect(after.bestReplyId).toBe(replyId);
    expect(after.replies[0].isBest).toBe(true);
    // search
    const found = (await pget(app, bob, '/portal/community/topics?q=export')).body.data.map((x: { id: string }) => x.id);
    expect(found).toContain(t.id);
  });

  it('moderated categories hold posts for review; only the author sees pending content', async () => {
    const t = (await topic(alice, modCat, 'Pending question here')).body.data;
    expect(t.status).toBe('PENDING');
    expect((await pget(app, bob, `/portal/community/topics/${t.id}`)).status).toBe(404);
    expect((await pget(app, alice, `/portal/community/topics/${t.id}`)).status).toBe(200);
    expect((await pget(app, bob, `/portal/community/topics?categoryId=${modCat}`)).body.data).toEqual([]);
    expect((await pget(app, alice, `/portal/community/topics?categoryId=${modCat}`)).body.data).toHaveLength(1);
    expect((await ppost(app, bob, `/portal/community/topics/${t.id}/replies`, { body: 'sneaky reply' })).status).toBe(404);

    const queue = (await A.get('/community/moderation-queue')).body.data;
    expect(queue.topics.map((x: { id: string }) => x.id)).toContain(t.id);
    expect((await A.post(`/community/topics/${t.id}/approve`)).body.data.status).toBe('OPEN');
    expect((await pget(app, bob, `/portal/community/topics/${t.id}`)).status).toBe(200);
    expect((await A.post(`/community/topics/${t.id}/approve`)).status).toBe(409);

    const r = (await ppost(app, bob, `/portal/community/topics/${t.id}/replies`, { body: 'Held reply for moderation' })).body.data;
    expect(r.status).toBe('PENDING');
    expect((await pget(app, alice, `/portal/community/topics/${t.id}`)).body.data.replies).toHaveLength(0);
    expect((await A.post(`/community/replies/${r.id}/approve`)).body.data.status).toBe('PUBLISHED');
    expect((await pget(app, alice, `/portal/community/topics/${t.id}`)).body.data.replyCount).toBe(1);
  });

  it('flags reach the moderation queue and hiding removes content from every portal view', async () => {
    const t = (await topic(bob, pubCat, 'Questionable announcement')).body.data;
    expect((await ppost(app, alice, `/portal/community/topics/${t.id}/flag`, { reason: 'spam' })).status).toBe(200);
    expect((await ppost(app, alice, `/portal/community/topics/${t.id}/flag`, { reason: 'spam' })).status).toBe(200); // idempotent per user
    const q = (await A.get('/community/moderation-queue')).body.data.topics.find((x: { id: string }) => x.id === t.id);
    expect(q.flagCount).toBe(1);
    expect((await A.post(`/community/topics/${t.id}/hide`)).body.data.status).toBe('HIDDEN');
    expect((await pget(app, alice, `/portal/community/topics/${t.id}`)).status).toBe(404);
    expect((await http().get(`/api/v1/portal/public/${admin.slug}/${portal.slug}/community/topics/${t.id}`)).status).toBe(404);
    expect((await ppost(app, alice, `/portal/community/topics/${t.id}/vote`)).status).toBe(404);
  });

  it('pinning orders topics, closing blocks replies, public readers see public topics', async () => {
    const t1 = (await topic(alice, pubCat, 'First public topic')).body.data;
    const t2 = (await topic(alice, pubCat, 'Second public topic')).body.data;
    await A.post(`/community/topics/${t1.id}/pin`);
    const list = (await pget(app, bob, `/portal/community/topics?categoryId=${pubCat}`)).body.data.map((x: { id: string }) => x.id);
    expect(list[0]).toBe(t1.id);
    await A.post(`/community/topics/${t2.id}/close`);
    expect((await ppost(app, bob, `/portal/community/topics/${t2.id}/replies`, { body: 'late reply' })).status).toBe(404);
    expect((await A.post(`/community/topics/${t2.id}/replies`, { body: 'Staff note on closed topic' })).status).toBe(409);
    const anon = await http().get(`/api/v1/portal/public/${admin.slug}/${portal.slug}/community/topics/${t1.id}`);
    expect(anon.status).toBe(200);
    const memberTopic = (await topic(alice, memCat, 'Members only topic')).body.data;
    expect((await http().get(`/api/v1/portal/public/${admin.slug}/${portal.slug}/community/topics/${memberTopic.id}`)).status).toBe(404);
    expect((await http().get(`/api/v1/portal/public/${admin.slug}/${portal.slug}/community/topics`)).body.data.map((x: { id: string }) => x.id)).not.toContain(memberTopic.id);
    // staff reply notifies the author by email
    const t3 = (await topic(alice, pubCat, 'Needs a staff answer')).body.data;
    expect((await A.post(`/community/topics/${t3.id}/replies`, { body: 'We are on it.' })).status).toBe(201);
    expect(LogPortalMail.outbox.some((m) => m.subject === 'New reply: Needs a staff answer')).toBe(true);
  });

  it('escalates a topic to a ticket through SERVICE_PORTAL_PORT, or says it is not available', async () => {
    const t = (await topic(alice, memCat, 'Billing is broken for us')).body.data;
    const svc = app.get(CommunityService) as unknown as { tickets: unknown };
    const real = svc.tickets;
    svc.tickets = undefined; // the real service desk is bound by default: simulate it being unavailable
    expect((await A.post(`/community/topics/${t.id}/escalate`)).status).toBe(503);
    const made: unknown[] = [];
    (app.get(CommunityService) as unknown as { tickets: unknown }).tickets = {
      async createTicket(scope: { contactId: string }, input: { subject: string }) { made.push([scope, input]); return { id: crypto.randomUUID(), number: 'T-77' }; },
    };
    const esc = await A.post(`/community/topics/${t.id}/escalate`);
    expect(esc.status).toBe(200);
    expect(esc.body.data.ticketNumber).toBe('T-77');
    expect(made).toHaveLength(1);
    expect((made[0] as [{ contactId: string }, { subject: string }])[1].subject).toBe('Billing is broken for us');
    expect((await A.post(`/community/topics/${t.id}/escalate`)).status).toBe(409);
    expect((await pget(app, alice, `/portal/community/topics/${t.id}`)).body.data.escalated).toBe(true);
    svc.tickets = real;
  });

  it('moderation needs COMMUNITY_MODERATE and staff objects stay inside their tenant', async () => {
    const m = await addMember(app, admin, { role: 'Member', programmeIds: [admin.programmeId] });
    const M = api(app, m.token, admin.slug);
    expect((await M.get('/community/moderation-queue')).status).toBe(403);
    expect((await M.post(`/community/topics/${crypto.randomUUID()}/hide`)).status).toBe(403);
    const O = api(app, other.token, other.slug);
    expect((await O.get('/community/moderation-queue')).body.data.topics).toEqual([]);
    expect((await O.get('/records/communityTopic')).body.data).toEqual([]);
    // portal tokens are not valid for staff routes
    expect((await pget(app, alice, '/community/moderation-queue')).status).toBe(401);
  });

  it('unknown moderation actions are 404', async () => {
    expect((await A.post(`/community/topics/${crypto.randomUUID()}/explode`)).status).toBe(404);
  });
});
