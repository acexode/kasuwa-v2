/* eslint-disable @typescript-eslint/no-explicit-any -- tests read untyped JSON response bodies */
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANSWER_BOT_PORT, SERVICE_PORTAL_PORT, type AnswerBotPort, type ServicePortalPort } from '../../src/modules/service/ports';
import { addMember, api, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let reviewer: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'KB Co');
  A = api(app, t.token, t.slug);
  const m = await addMember(app, t, { role: 'Admin' });
  reviewer = api(app, m.token, t.slug);
});
afterAll(async () => { await app.close(); });

const article = async (body: Record<string, unknown>) => {
  const r = await A.post('/knowledge/articles', { body: 'Body', ...body });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.data as Record<string, any>;
};
const publish = async (id: string) => {
  expect((await A.post(`/knowledge/articles/${id}/submit`, {})).status).toBe(200);
  const r = await reviewer.post(`/knowledge/articles/${id}/approve`, {});
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.data as Record<string, any>;
};

describe('article review flow', () => {
  it('moves draft -> in_review -> published with a second reviewer, and records versions', async () => {
    const a = await article({ title: 'How to reset your password', body: 'Open Settings, choose Security, then press Reset password. A link is emailed to you.', visibility: 'public' });
    expect(a).toMatchObject({ status: 'draft', version: 1, slug: 'how-to-reset-your-password', locale: 'en' });
    expect((await A.post(`/knowledge/articles/${a.id}/submit`, { reviewerId: t.memberId })).body.data.status).toBe('in_review');
    // the author cannot approve their own article
    const self = await A.post(`/knowledge/articles/${a.id}/approve`, {});
    expect(self.status).toBe(422);
    // editing while in review is blocked
    expect((await A.patch(`/knowledge/articles/${a.id}`, { body: 'x' })).status).toBe(409);
    const pub = await reviewer.post(`/knowledge/articles/${a.id}/approve`, { note: 'Looks good' });
    expect(pub.body.data).toMatchObject({ status: 'published', reviewNote: 'Looks good' });
    expect(pub.body.data.publishedAt).toBeTruthy();
    expect(pub.body.data.reviewerId).toBeTruthy();
  });

  it('requires a reason to reject and KB_PUBLISH to approve', async () => {
    const a = await article({ title: 'Draft for rejection' });
    await A.post(`/knowledge/articles/${a.id}/submit`, {});
    expect((await reviewer.post(`/knowledge/articles/${a.id}/reject`, {})).status).toBe(400);
    const rej = await reviewer.post(`/knowledge/articles/${a.id}/reject`, { note: 'Needs screenshots' });
    expect(rej.body.data).toMatchObject({ status: 'draft', reviewNote: 'Needs screenshots' });
    await A.post(`/knowledge/articles/${a.id}/submit`, {});
    const member = await addMember(app, t, { role: 'Member', programmeIds: [t.programmeId] });
    const M = api(app, member.token, t.slug);
    expect((await M.post(`/knowledge/articles/${a.id}/approve`, {})).status).toBe(403);
  });

  it('blocks status shortcuts through the generic records API', async () => {
    const a = await article({ title: 'Shortcut attempt' });
    expect((await A.patch(`/records/knowledgeArticle/${a.id}`, { status: 'published' })).status).toBe(422);
    expect((await A.post('/records/knowledgeArticle', { title: 'Sneaky', body: 'b', status: 'published' })).status).toBe(422);
  });

  it('editing a published article pulls it back to draft and keeps every version', async () => {
    const a = await article({ title: 'Versioned', body: 'v1 text', visibility: 'public' });
    await publish(a.id);
    const edited = await A.patch(`/knowledge/articles/${a.id}`, { body: 'v2 text', note: 'Fix typo' });
    expect(edited.body.data).toMatchObject({ status: 'draft', version: 2 });
    const versions = (await A.get(`/knowledge/articles/${a.id}/versions`)).body.data;
    expect(versions.map((v: any) => v.version)).toEqual([2, 1]);
    const back = await A.post(`/knowledge/articles/${a.id}/versions/1/restore`);
    expect(back.body.data).toMatchObject({ body: 'v1 text', version: 3 });
    expect((await A.post(`/knowledge/articles/${a.id}/versions/99/restore`)).status).toBe(404);
  });

  it('archives and restores', async () => {
    const a = await article({ title: 'Old news' });
    expect((await A.post(`/knowledge/articles/${a.id}/archive`)).body.data.status).toBe('archived');
    expect((await A.post(`/knowledge/articles/${a.id}/restore`)).body.data.status).toBe('draft');
    expect((await A.post(`/knowledge/articles/${a.id}/restore`)).status).toBe(422);
  });

  it('makes slugs unique per locale and supports locale variants', async () => {
    const en = await article({ title: 'Delivery times', slug: 'delivery' });
    const dup = await article({ title: 'Delivery times 2', slug: 'delivery' });
    expect(dup.slug).toBe('delivery-2');
    const fr = await A.post(`/knowledge/articles/${en.id}/translations`, { locale: 'fr', title: 'Délais de livraison', body: 'Livraison en 2 jours.' });
    expect(fr.status, JSON.stringify(fr.body)).toBe(201);
    expect(fr.body.data).toMatchObject({ locale: 'fr', status: 'draft' });
    expect((await A.post(`/knowledge/articles/${en.id}/translations`, { locale: 'fr' })).status).toBe(409);
    expect((await A.post(`/knowledge/articles/${en.id}/translations`, { locale: 'en' })).status).toBe(400);
    const list = (await A.get(`/knowledge/articles/${en.id}/translations`)).body.data;
    expect(list.map((x: any) => x.locale).sort()).toEqual(['en', 'fr']);
    expect((await A.post('/knowledge/categories', { name: 'Shipping' })).status).toBe(201);
  });
});

describe('search and answer bot', () => {
  let publicId: string;
  let internalId: string;

  beforeAll(async () => {
    const cat = (await A.post('/knowledge/categories', { name: 'Payments' })).body.data;
    const pubA = await article({ title: 'Refund policy', body: 'Refunds are issued to the original payment method within 5 business days after we receive the returned item.', visibility: 'public', categoryId: cat.id });
    const intA = await article({ title: 'Escalation matrix for chargebacks', body: 'Chargebacks above 500000 naira go to the finance lead. Internal only.', visibility: 'internal' });
    const draft = await article({ title: 'Unpublished refund notes', body: 'Refund draft that nobody should find', visibility: 'public' });
    void draft;
    publicId = (await publish(pubA.id)).id as string;
    internalId = (await publish(intA.id)).id as string;
  });

  it('finds published articles by keywords and by meaning-ish overlap, never drafts', async () => {
    const hits = (await A.get('/knowledge/search?q=how%20do%20I%20get%20a%20refund')).body.data;
    expect(hits[0].articleId).toBe(publicId);
    expect(hits.map((h: any) => h.title)).not.toContain('Unpublished refund notes');
    expect(hits[0].score).toBeGreaterThan(0);
    const none = (await A.get('/knowledge/search?q=zebra%20helicopter')).body.data;
    expect(none).toEqual([]);
  });

  it('scopes public search to public articles', async () => {
    const pub = (await A.get('/knowledge/search?q=chargebacks%20finance&scope=public')).body.data;
    expect(pub.map((h: any) => h.articleId)).not.toContain(internalId);
    const internal = (await A.get('/knowledge/search?q=chargebacks%20finance')).body.data;
    expect(internal.map((h: any) => h.articleId)).toContain(internalId);
  });

  it('suggests articles on a ticket', async () => {
    const tk = (await A.post('/tickets', { subject: 'I want a refund', description: 'Where is my refund?', requesterEmail: 'kb.customer@example.com' })).body.data;
    const s = (await A.get(`/tickets/${tk.id}/suggested-articles`)).body.data;
    expect(s[0].articleId).toBe(publicId);
  });

  it('answers with citations from public articles only, and hands off when nothing matches', async () => {
    const bot = app.get<AnswerBotPort>(ANSWER_BOT_PORT);
    const r = await bot.answer(t.tenantId, 'How long do refunds take?');
    expect(r.handoff).toBe(false);
    expect(r.citations.map((c) => c.articleId)).toEqual([publicId]);
    expect(r.answer.length).toBeGreaterThan(0);
    const miss = await bot.answer(t.tenantId, 'zebra helicopter');
    expect(miss).toMatchObject({ handoff: true, confidence: 'none', citations: [] });
    const leak = await bot.answer(t.tenantId, 'chargebacks finance lead escalation');
    expect(leak.citations.map((c) => c.articleId)).not.toContain(internalId);
    const http = await A.post('/knowledge/answer', { question: 'chargebacks finance lead', includeInternal: true });
    expect(http.status).toBe(200);
    expect(http.body.data.citations.map((c: any) => c.articleId)).toContain(internalId);
  });

  it('serves public reads through the portal port and counts feedback', async () => {
    const portal = app.get<ServicePortalPort>(SERVICE_PORTAL_PORT);
    const hits = await portal.searchKnowledge(t.tenantId, 'refund policy payment');
    expect(hits.map((h) => h.articleId)).toContain(publicId);
    const art = await portal.getArticle(t.tenantId, 'refund-policy');
    expect(art!.title).toBe('Refund policy');
    expect(await portal.getArticle(t.tenantId, internalId)).toBeNull();
    const rec = (await A.get(`/records/knowledgeArticle/${publicId}`)).body.data;
    expect(rec.viewCount).toBe(1);
  });
});
