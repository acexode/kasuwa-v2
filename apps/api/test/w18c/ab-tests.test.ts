import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rows } from '../../src/core/db/db.service';
import { AbExperimentsService } from '../../src/modules/marketing/ab-experiments.service';
import { api, signup, startApp, type TestTenant } from '../helpers/app';
import { bindPorts, exec, FakeChannel, FakeConsent, mkPerson, q } from '../w44/helpers';

let app: NestExpressApplication;
let a: TestTenant;
let b: TestTenant;
let A: ReturnType<typeof api>;
let B: ReturnType<typeof api>;
let ex: AbExperimentsService;
const consent = new FakeConsent();
const channel = new FakeChannel();

beforeAll(async () => {
  app = await startApp();
  a = await signup(app, 'W18C Alpha');
  b = await signup(app, 'W18C Bravo');
  A = api(app, a.token, a.slug);
  B = api(app, b.token, b.slug);
  bindPorts(app, { consent, channel });
  ex = app.get(AbExperimentsService);
  (ex as unknown as { consentPort: unknown }).consentPort = consent;
  (ex as unknown as { channelPort: unknown }).channelPort = channel;
});
afterAll(async () => {
  await app?.close();
});

const variants = [{ name: 'Price first', body: 'Price first for {{person.name.firstName}}' }, { name: 'Story first', body: 'Story first for {{person.name.firstName}}' }];

let phoneSeq = 0;
async function audience(tag: string, n: number): Promise<string> {
  for (let i = 0; i < n; i++) await mkPerson(A, { first: `P${i}`, last: tag, phone: `80${String(10_000_000 + phoneSeq++)}`, jobTitle: tag });
  const seg = (await A.post('/records/segment', { name: tag, objectType: 'person', rules: { filter: { jobTitle: { eq: tag } } } })).body.data.id as string;
  await A.post(`/segments/${seg}/refresh`);
  return seg;
}
const mk = async (segmentId: string, over: object = {}) => {
  const r = await A.post('/marketing/ab-tests', { name: 'Test', channel: 'whatsapp', segmentId, testPercent: 50, variants, ...over });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.data.id as string;
};
/** Records that `n` of a version's recipients wrote back after the message. */
async function replies(testId: string, label: string, n: number): Promise<void> {
  const ds = await q<{ id: string; person_id: string; pm: string }[]>(app, a.tenantId, (tx) => rows(tx, sql`select d.id, d.person_id, d.provider_message_id as pm from ab_test_delivery d join ab_test_variant v on v.id = d.variant_id where d.test_id = ${testId} and d.phase = 'test' and d.status = 'sent' and v.label = ${label} order by d.id`) as never);
  for (const d of ds.slice(0, n)) {
    const c = (await q<{ id: string }[]>(app, a.tenantId, (tx) => rows(tx, sql`insert into conversation (tenant_id, person_id, channel) values (${a.tenantId}, ${d.person_id}, 'WHATSAPP') returning id`) as never))[0]!.id;
    await exec(app, a.tenantId, sql`insert into chat_message (tenant_id, conversation_id, direction, external_id, created_at) values (${a.tenantId}, ${c}, 'OUT', ${d.pm}, now() - interval '1 minute')`);
    await exec(app, a.tenantId, sql`insert into chat_message (tenant_id, conversation_id, direction, created_at) values (${a.tenantId}, ${c}, 'IN', now())`);
  }
}

describe('A/B test set-up', () => {
  it('validates the definition', async () => {
    const seg = await audience('Setup', 4);
    expect((await A.post('/marketing/ab-tests', { name: 'x', channel: 'whatsapp', segmentId: seg, variants: [variants[0]] })).status).toBe(400);
    expect((await A.post('/marketing/ab-tests', { name: 'x', channel: 'sms', metric: 'read', segmentId: seg, variants })).status).toBe(400);
    expect((await A.post('/marketing/ab-tests', { name: 'x', channel: 'whatsapp', segmentId: '00000000-0000-4000-8000-000000000001', variants })).status).toBe(400);
    expect((await A.post('/marketing/ab-tests', { name: 'x', channel: 'whatsapp', segmentId: seg, confidenceThreshold: 80, variants })).status).toBe(400);
    const id = await mk(seg);
    const d = (await A.get(`/marketing/ab-tests/${id}`)).body.data;
    expect(d).toMatchObject({ status: 'draft', phase: 'draft', confidenceThreshold: 95, metric: 'reply' });
    expect(d.variants.map((v: { label: string }) => v.label)).toEqual(['A', 'B']);
    expect((await A.raw('put', `/marketing/ab-tests/${id}`).send({ name: 'Renamed', channel: 'whatsapp', segmentId: seg, variants })).status).toBe(200);
    expect((await A.delete(`/marketing/ab-tests/${id}`)).status).toBe(200);
    expect((await A.get(`/marketing/ab-tests/${id}`)).status).toBe(404);
  });
});

describe('running a test', () => {
  it('splits the test group evenly, holds the rest, calls a winner only when it is significant, then releases it', async () => {
    const seg = await audience('Lapsed', 40);
    const id = await mk(seg);
    const started = (await A.post(`/marketing/ab-tests/${id}/start`)).body.data;
    expect(started).toMatchObject({ status: 'testing', tested: 20, waiting: 20 });
    expect((await A.post(`/marketing/ab-tests/${id}/start`)).status).toBe(409);
    const d0 = (await A.get(`/marketing/ab-tests/${id}`)).body.data;
    expect(Object.values(d0.counts.perVariant)).toEqual([10, 10]);

    consent.decide = () => ({ allowed: true });
    const sent = await ex.sendTick(a.tenantId);
    expect(sent).toMatchObject({ sent: 20, skipped: 0 });
    expect(channel.sent.filter((m) => m.text?.startsWith('Price first')).length).toBe(10);

    await replies(id, 'A', 2);
    await replies(id, 'B', 8);
    const d = (await A.get(`/marketing/ab-tests/${id}`)).body.data;
    expect(d.variants.map((v: { sent: number; replied: number }) => [v.sent, v.replied])).toEqual([[10, 2], [10, 8]]);
    expect(d.verdict).toMatchObject({ leaderLabel: 'B', significant: true });
    expect(d.verdict.confidencePct).toBeGreaterThanOrEqual(95);
    expect(d.series.length).toBe(2);

    // The loser cannot be sent without an explicit override.
    const loser = d.variants[0].id as string;
    const winner = d.variants[1].id as string;
    expect((await A.post(`/marketing/ab-tests/${id}/send-winner`, { variantId: loser })).status).toBe(409);
    const before = channel.sent.length;
    expect((await A.post(`/marketing/ab-tests/${id}/send-winner`, { variantId: winner })).body.data.released).toBe(20);
    expect((await ex.sendTick(a.tenantId)).sent).toBe(20);
    expect(channel.sent.length - before).toBe(20);
    expect(channel.sent.slice(before).every((m) => m.text?.startsWith('Story first'))).toBe(true);
    const done = (await A.get(`/marketing/ab-tests/${id}`)).body.data;
    expect(done).toMatchObject({ status: 'done', phase: 'done', winnerVariantId: winner });
    expect((await A.post(`/marketing/ab-tests/${id}/send-winner`, { variantId: winner })).status).toBe(409);
  });

  it('refuses to call a winner below the bar unless forced, and respects consent and opt-outs when releasing', async () => {
    const seg = await audience('Close', 40);
    const id = await mk(seg, { confidenceThreshold: 99 });
    await A.post(`/marketing/ab-tests/${id}/start`);
    await ex.sendTick(a.tenantId);
    await replies(id, 'A', 4);
    await replies(id, 'B', 6);
    const d = (await A.get(`/marketing/ab-tests/${id}`)).body.data;
    expect(d.verdict.significant).toBe(false);
    expect(d.verdict.extraEvents).toBeNull();
    const bId = d.variants[1].id as string;
    expect((await A.post(`/marketing/ab-tests/${id}/send-winner`, { variantId: bId })).status).toBe(409);

    // Two held contacts: one has withdrawn consent, one has opted out of the channel.
    const held = await q<{ person_id: string; phone: string }[]>(app, a.tenantId, (tx) => rows(tx, sql`select person_id, phone from ab_test_delivery where test_id = ${id} and held order by id limit 2`) as never);
    await exec(app, a.tenantId, sql`insert into marketing_optout (tenant_id, channel, phone, person_id) values (${a.tenantId}, 'whatsapp', ${held[1]!.phone}, ${held[1]!.person_id}) on conflict do nothing`);
    consent.decide = (qq) => (qq.personId === held[0]!.person_id ? { allowed: false, reason: 'dnd' } : { allowed: true });
    expect((await A.post(`/marketing/ab-tests/${id}/send-winner`, { variantId: bId, force: true })).status).toBe(201);
    const r = await ex.sendTick(a.tenantId);
    expect(r.skipped).toBe(2);
    expect(r.sent).toBe(18);
    const reasons = await q<{ reason: string }[]>(app, a.tenantId, (tx) => rows(tx, sql`select reason from ab_test_delivery where test_id = ${id} and status = 'skipped' order by reason`) as never);
    expect(reasons.map((x) => x.reason)).toEqual(['dnd', 'opted_out']);
    consent.decide = () => ({ allowed: true });
  });

  it('ends a test without sending to the waiting contacts', async () => {
    const seg = await audience('Ended', 20);
    const id = await mk(seg);
    await A.post(`/marketing/ab-tests/${id}/start`);
    await ex.sendTick(a.tenantId);
    expect((await A.post(`/marketing/ab-tests/${id}/end`)).status).toBe(201);
    const left = await q<{ n: number }[]>(app, a.tenantId, (tx) => rows(tx, sql`select count(*)::int n from ab_test_delivery where test_id = ${id} and status = 'skipped' and reason = 'test_ended'`) as never);
    expect(left[0]!.n).toBe(10);
    expect((await A.get(`/marketing/ab-tests/${id}`)).body.data.status).toBe('done');
  });

  it('lists tests with totals and keeps tenants apart', async () => {
    const o = (await A.get('/marketing/ab-tests/overview')).body.data;
    expect(o.tests.length).toBeGreaterThanOrEqual(3);
    expect(o.totals.running).toBe(0);
    expect(o.totals.thisQuarter).toBeGreaterThanOrEqual(3);
    expect(o.tests.find((t: { phase: string }) => t.phase === 'done')).toBeTruthy();
    const mine = o.tests[0].id as string;
    expect((await B.get(`/marketing/ab-tests/${mine}`)).status).toBe(404);
    expect((await B.get('/marketing/ab-tests/overview')).body.data.tests).toEqual([]);
    expect((await B.post(`/marketing/ab-tests/${mine}/end`)).status).toBe(404);
  });
});

describe('email tests set up on a campaign', () => {
  it('appear in the same list and detail shape', async () => {
    const list = (await A.post('/campaigns/lists', { name: 'Legacy list' })).body.data.id as string;
    await A.post(`/campaigns/lists/${list}/members`, { members: [{ email: 'l1@x.com' }, { email: 'l2@x.com' }, { email: 'l3@x.com' }, { email: 'l4@x.com' }] });
    const c = (await A.post('/campaigns', { name: 'Newsletter', subject: 'Base', bodyHtml: '<p>Base</p>', fromEmail: 'news@acme.com', listId: list })).body.data.id as string;
    const put = await A.raw('put', `/marketing/campaigns/${c}/ab-test`).send({ variants: [{ label: 'A', subject: 'Subject A', bodyHtml: '<p>A</p>', percent: 50 }, { label: 'B', subject: 'Subject B', bodyHtml: '<p>B</p>', percent: 50 }], testPercent: 50, winnerMetric: 'open', winnerAfterHours: 2 });
    expect(put.status).toBe(200);
    const d = (await A.get(`/marketing/ab-tests/${c}`)).body.data;
    expect(d).toMatchObject({ legacy: true, channel: 'email', name: 'Newsletter', phase: 'draft', metric: 'open' });
    expect(d.variants.map((v: { name: string }) => v.name)).toEqual(['Subject A', 'Subject B']);
    const o = (await A.get('/marketing/ab-tests/overview')).body.data;
    expect(o.tests.find((t: { id: string }) => t.id === c)).toMatchObject({ legacy: true, channel: 'email' });
    expect((await A.post(`/marketing/ab-tests/${c}/end`)).status).toBe(409);
  });
});
