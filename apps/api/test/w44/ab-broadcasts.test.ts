import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { row, rows } from '../../src/core/db/db.service';
import { AbTestService } from '../../src/modules/marketing/ab-tests.service';
import { BroadcastsService } from '../../src/modules/marketing/broadcasts.service';
import { OptOutService } from '../../src/modules/marketing/optout.service';
import { CampaignsService } from '../../src/modules/campaigns/campaigns.service';
import { LogMailer, MAILER } from '../../src/modules/messaging/mailer/mailer';
import { systemContext } from '../../src/core/request-context/request-context';
import { api, signup, startApp, type TestTenant } from '../helpers/app';
import { bindPorts, exec, FakeChannel, FakeConsent, mkPerson, q } from './helpers';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let mailer: LogMailer;
const consent = new FakeConsent();
const channel = new FakeChannel();
const put = (path: string, body: object) => A.raw('put', path).send(body);

beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'AB & Broadcasts');
  A = api(app, t.token, t.slug);
  mailer = app.get(MAILER) as LogMailer;
  bindPorts(app, { consent, channel });
});
afterAll(async () => {
  await app?.close();
});

describe('A/B tests on email campaigns', () => {
  const mkCampaign = async (emails: string[]) => {
    const list = (await A.post('/campaigns/lists', { name: `L${Math.random()}` })).body.data.id as string;
    await A.post(`/campaigns/lists/${list}/members`, { members: emails.map((email) => ({ email })) });
    const c = await A.post('/campaigns', { name: 'AB', subject: 'Base subject', bodyHtml: '<p>Base</p>', fromEmail: 'news@acme.com', listId: list });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    return c.body.data.id as string;
  };
  const variants = [
    { label: 'A', subject: 'Subject A', bodyHtml: '<p>Body A</p>', percent: 50 },
    { label: 'B', subject: 'Subject B', bodyHtml: '<p>Body B</p>', percent: 50 },
  ];
  const deliveries = (id: string) => q<{ email: string; status: string; variant: string | null; held: boolean }[]>(app, t.tenantId, (tx) =>
    rows(tx, sql`select d.email, d.status, v.label as variant, d.held from campaign_delivery d left join campaign_variant v on v.id = d.variant_id where d.campaign_id = ${id} order by d.email`) as never);

  it('validates the set-up', async () => {
    const id = await mkCampaign(['a@x.com', 'b@x.com']);
    expect((await put(`/marketing/campaigns/${id}/ab-test`, { variants: [variants[0]] })).status).toBe(400);
    expect((await put(`/marketing/campaigns/${id}/ab-test`, { variants: [{ ...variants[0]!, percent: 60 }, variants[1]] })).status).toBe(400);
    expect((await put(`/marketing/campaigns/${id}/ab-test`, { variants })).status).toBe(200);
    expect((await A.post(`/marketing/campaigns/${id}/ab-test/winner`, { variantId: '00000000-0000-4000-8000-000000000001' })).status).toBe(404);
    expect((await A.get(`/marketing/campaigns/00000000-0000-4000-8000-000000000001/ab-test`)).body.data).toBeNull();
  });

  it('splits the test group, holds the rest, then sends the winner after the waiting period', async () => {
    const id = await mkCampaign(['1@x.com', '2@x.com', '3@x.com', '4@x.com', '5@x.com', '6@x.com', '7@x.com', '8@x.com', '9@x.com', '10@x.com']);
    const cfg = (await put(`/marketing/campaigns/${id}/ab-test`, { variants, testPercent: 40, winnerMetric: 'click', winnerAfterHours: 2 })).body.data;
    expect(cfg).toMatchObject({ status: 'draft', winnerMetric: 'click' });

    const started = (await A.post(`/marketing/campaigns/${id}/ab-test/start`)).body.data;
    expect(started.status).toBe('testing');
    const d = await deliveries(id);
    expect(d.filter((x) => x.variant === 'A')).toHaveLength(2);
    expect(d.filter((x) => x.variant === 'B')).toHaveLength(2);
    expect(d.filter((x) => x.held)).toHaveLength(6);
    expect((await A.post(`/marketing/campaigns/${id}/ab-test/start`)).status).toBe(409);
    expect((await put(`/marketing/campaigns/${id}/ab-test`, { variants })).status).toBe(409);

    const campaigns = app.get(CampaignsService);
    mailer.sent.length = 0;
    await campaigns.sendTick(t.tenantId);
    expect(mailer.sent).toHaveLength(4); // held recipients wait
    expect(new Set(mailer.sent.map((m) => m.subject))).toEqual(new Set(['Subject A', 'Subject B']));
    expect((await campaigns.get(systemContext(t.tenantId), id))!.status).toBe('sending');

    const ab = app.get(AbTestService);
    expect(await ab.decideDue(t.tenantId)).toBe(0); // too early

    // B gets the clicks
    await exec(app, t.tenantId, sql`update campaign_delivery set clicked_at = now() where campaign_id = ${id} and variant_id = (select id from campaign_variant where campaign_id = ${id} and label = 'B') and status = 'sent'`);
    await exec(app, t.tenantId, sql`update campaign_ab_test set started_at = now() - interval '3 hours' where campaign_id = ${id}`);
    expect(await ab.decideDue(t.tenantId)).toBe(1);
    const res = (await A.get(`/marketing/campaigns/${id}/ab-test`)).body.data;
    expect(res.status).toBe('decided');
    expect(res.variants.find((v: { id: string }) => v.id === res.winnerVariantId).label).toBe('B');
    expect(res.variants.find((v: { label: string }) => v.label === 'B')).toMatchObject({ sent: 2, clicked: 2 });

    mailer.sent.length = 0;
    await campaigns.sendTick(t.tenantId);
    expect(mailer.sent).toHaveLength(6);
    expect(mailer.sent.every((m) => m.subject === 'Subject B')).toBe(true);
    expect((await deliveries(id)).some((x) => x.held)).toBe(false);
    expect((await campaigns.get(systemContext(t.tenantId), id))!.status).toBe('sent');
    expect(await ab.decideDue(t.tenantId)).toBe(0); // done
  });

  it('does not auto-send a winner that is not clearly ahead: keeps testing, then ends with no clear winner and sends nothing more', async () => {
    const id = await mkCampaign(Array.from({ length: 24 }, (_, i) => `close${i}@x.com`));
    await put(`/marketing/campaigns/${id}/ab-test`, { variants, testPercent: 50, winnerMetric: 'open', winnerAfterHours: 2, confidenceThreshold: 95, deadlineHours: 6 });
    await A.post(`/marketing/campaigns/${id}/ab-test/start`);
    const campaigns = app.get(CampaignsService);
    await campaigns.sendTick(t.tenantId);
    // B opens 7 of 12, A opens 5 of 12: a gap well inside luck
    const open = (label: string, n: number) => exec(app, t.tenantId, sql`update campaign_delivery set opened_at = now() where id in (select id from campaign_delivery where campaign_id = ${id} and status = 'sent' and variant_id = (select id from campaign_variant where campaign_id = ${id} and label = ${label}) limit ${n})`);
    await open('B', 7);
    await open('A', 5);
    await exec(app, t.tenantId, sql`update campaign_ab_test set started_at = now() - interval '3 hours' where campaign_id = ${id}`);
    const ab = app.get(AbTestService);
    expect(await ab.decideDue(t.tenantId)).toBe(0); // past the waiting period but below the bar: keep testing
    let res = (await A.get(`/marketing/campaigns/${id}/ab-test`)).body.data;
    expect(res.status).toBe('testing');
    expect(res.verdict.significant).toBe(false);
    expect(res.confidenceThreshold).toBe(95);
    mailer.sent.length = 0;
    await campaigns.sendTick(t.tenantId);
    expect(mailer.sent).toHaveLength(0); // the held recipients are still held

    // the deadline passes with no clear winner
    await exec(app, t.tenantId, sql`update campaign_ab_test set started_at = now() - interval '9 hours' where campaign_id = ${id}`);
    expect(await ab.decideDue(t.tenantId)).toBe(1);
    res = (await A.get(`/marketing/campaigns/${id}/ab-test`)).body.data;
    expect(res.status).toBe('no_winner');
    expect(res.winnerVariantId).toBeNull();
    await campaigns.sendTick(t.tenantId);
    expect(mailer.sent).toHaveLength(0);
    const left = await deliveries(id);
    expect(left.filter((x) => x.status === 'sent')).toHaveLength(12);
    expect(left.filter((x) => x.status === 'suppressed')).toHaveLength(12);
    expect((await campaigns.get(systemContext(t.tenantId), id))!.status).toBe('sent');
    expect(await ab.decideDue(t.tenantId)).toBe(0);
  });

  it('a lower confidence bar lets the same gap through', async () => {
    const id = await mkCampaign(Array.from({ length: 24 }, (_, i) => `bar${i}@x.com`));
    await put(`/marketing/campaigns/${id}/ab-test`, { variants, testPercent: 50, winnerMetric: 'open', winnerAfterHours: 2, confidenceThreshold: 90 });
    await A.post(`/marketing/campaigns/${id}/ab-test/start`);
    await app.get(CampaignsService).sendTick(t.tenantId);
    const open = (label: string, n: number) => exec(app, t.tenantId, sql`update campaign_delivery set opened_at = now() where id in (select id from campaign_delivery where campaign_id = ${id} and status = 'sent' and variant_id = (select id from campaign_variant where campaign_id = ${id} and label = ${label}) limit ${n})`);
    await open('B', 9);
    await open('A', 4);
    await exec(app, t.tenantId, sql`update campaign_ab_test set started_at = now() - interval '3 hours' where campaign_id = ${id}`);
    expect(await app.get(AbTestService).decideDue(t.tenantId)).toBe(1);
    const res = (await A.get(`/marketing/campaigns/${id}/ab-test`)).body.data;
    expect(res.status).toBe('decided');
    expect(res.variants.find((v: { id: string }) => v.id === res.winnerVariantId).label).toBe('B');
  });

  it('lets an operator pick the winner early', async () => {
    const id = await mkCampaign(['p@x.com', 'q@x.com', 'r@x.com', 's@x.com']);
    await put(`/marketing/campaigns/${id}/ab-test`, { variants, testPercent: 50 });
    await A.post(`/marketing/campaigns/${id}/ab-test/start`);
    const first = (await A.get(`/marketing/campaigns/${id}/ab-test`)).body.data.variants[0].id as string;
    expect((await A.post(`/marketing/campaigns/${id}/ab-test/winner`, { variantId: first })).body.data.status).toBe('decided');
    expect((await A.post(`/marketing/campaigns/${id}/ab-test/winner`, { variantId: first })).status).toBe(409);
    expect((await deliveries(id)).some((x) => x.held)).toBe(false);
  });

  it('with a 100% test group nothing is held and the test is decided at once', async () => {
    const id = await mkCampaign(['u@x.com', 'v@x.com']);
    await put(`/marketing/campaigns/${id}/ab-test`, { variants, testPercent: 100 });
    expect((await A.post(`/marketing/campaigns/${id}/ab-test/start`)).body.data.status).toBe('decided');
    expect((await deliveries(id)).every((x) => !x.held && x.variant)).toBe(true);
  });

  it('plain campaigns are unaffected by the variant and hold columns', async () => {
    const id = await mkCampaign(['w@x.com']);
    expect((await A.post(`/campaigns/${id}/schedule`, {})).status).toBe(201);
    mailer.sent.length = 0;
    await app.get(CampaignsService).sendTick(t.tenantId);
    // earlier tests left decided A/B campaigns with unsent recipients, so look at this campaign's recipient only
    expect(mailer.sent.filter((m) => m.to === 'w@x.com').map((m) => m.subject)).toEqual(['Base subject']);
  });
});

describe('WhatsApp and SMS broadcasts', () => {
  let seg: string;
  const phones = ['08030000001', '08030000002', '08030000003', '08030000004'];
  let people: string[];

  beforeAll(async () => {
    people = [];
    for (const [i, p] of phones.entries()) people.push(await mkPerson(A, { first: `B${i}`, phone: p, email: `b${i}@x.com`, jobTitle: 'Subscriber' }));
    people.push(await mkPerson(A, { first: 'NoPhone', email: 'nophone@x.com', jobTitle: 'Subscriber' }));
    seg = (await A.post('/records/segment', { name: 'Subscribers', objectType: 'person', rules: { filter: { jobTitle: { eq: 'Subscriber' } } } })).body.data.id;
    consent.decide = () => ({ allowed: true });
    await A.post(`/segments/${seg}/refresh`);
  });

  const mk = async (over: object = {}) => {
    const r = await A.post('/marketing/broadcasts', { name: 'Promo', channel: 'whatsapp', segmentId: seg, template: { name: 'promo_v1', language: 'en', params: ['{{person.name.firstName}}'] }, ...over });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.data.id as string;
  };

  it('validates the composer', async () => {
    expect((await A.post('/marketing/broadcasts', { name: 'x', channel: 'whatsapp', segmentId: seg, template: {} })).status).toBe(400);
    expect((await A.post('/marketing/broadcasts', { name: 'x', channel: 'sms', segmentId: seg, template: {} })).status).toBe(400);
    expect((await A.post('/marketing/broadcasts', { name: 'x', channel: 'sms', segmentId: '00000000-0000-4000-8000-000000000001', template: { body: 'hi' } })).status).toBe(400);
  });

  it('estimates the cost before sending, per country, in the tenant currency when an FX rate exists', async () => {
    const id = await mk();
    const usd = (await A.get(`/marketing/broadcasts/${id}/estimate`)).body.data;
    expect(usd).toMatchObject({ recipients: 4, messageParts: 1, fxMissing: true, currencyCode: 'USD', approximate: true });
    expect(usd.excluded).toEqual({ no_phone: 1 });
    expect(usd.breakdown).toHaveLength(1);
    expect(usd.breakdown[0]).toMatchObject({ callingCode: '234', recipients: 4 });
    expect(usd.totalMinor).toBe(String(Math.round(0.0516 * 100 * 4))); // 4 x $0.0516 in cents

    await exec(app, t.tenantId, sql`insert into fx_rate (tenant_id, rate_date, base, quote, rate) values (${t.tenantId}, current_date, 'USD', 'NGN', 1500)`);
    const ngn = (await A.get(`/marketing/broadcasts/${id}/estimate`)).body.data;
    expect(ngn).toMatchObject({ currencyCode: 'NGN', fxMissing: false });
    expect(ngn.totalMinor).toBe(String(Math.round(0.0516 * 1500 * 100 * 4)));

    expect((await A.raw('put', '/marketing/broadcasts/rates').send({ channel: 'whatsapp', callingCode: '234', amountMinor: '5000', currency: 'NGN' })).status).toBe(200);
    expect((await A.get(`/marketing/broadcasts/${id}/estimate`)).body.data.totalMinor).toBe('20000'); // 4 x 50.00 NGN override

    const sms = await mk({ channel: 'sms', template: { body: 'x'.repeat(200) } });
    expect((await A.get(`/marketing/broadcasts/${sms}/estimate`)).body.data.messageParts).toBe(2);
  });

  it('refuses to send while the channel layer is not configured, and says why', async () => {
    const id = await mk();
    bindPorts(app, { consent });
    const r = await A.post(`/marketing/broadcasts/${id}/start`);
    expect(r.status).toBe(409);
    expect(r.body.detail).toContain('not configured');
    expect((await A.get('/marketing/status')).body.data).toEqual({ consentConfigured: true, channelsConfigured: false });
    bindPorts(app, { consent, channel });
  });

  it('sends to everyone eligible, skipping opt-outs and consent denials, and records failures', async () => {
    const id = await mk();
    // person 3 opts out before the send; person 2 is on DND; the provider rejects person 1's number
    await app.get(OptOutService).handleInbound(t.tenantId, { channel: 'whatsapp', from: '+2348030000003', text: 'STOP' });
    consent.decide = (qy) => (qy.personId === people[1] ? { allowed: false, reason: 'dnd' } : { allowed: true });
    channel.failFor.add('2348030000001');
    channel.sent.length = 0;
    const start = (await A.post(`/marketing/broadcasts/${id}/start`)).body.data;
    // Opted-out and do-not-disturb numbers are left out when the broadcast starts (W18-A shows them as excluded), so they are never queued.
    expect(start).toMatchObject({ status: 'sending', recipients: 2 });
    expect(start.excluded).toMatchObject({ opted_out: 1, no_phone: 1, dnd: 1 });

    const bc = app.get(BroadcastsService);
    expect(await bc.sendTick(t.tenantId)).toEqual({ sent: 1, skipped: 0, failed: 1, deferred: 0 });
    expect(channel.sent).toHaveLength(1);
    expect(channel.sent[0]).toMatchObject({ channel: 'whatsapp', to: '2348030000004', template: { name: 'promo_v1', params: ['B3'] } });
    expect((await A.get(`/marketing/broadcasts/${id}/stats`)).body.data).toMatchObject({ recipients: 2, sent: 1, skipped: 0, failed: 1, queued: 0 });
    const list = (await A.get('/marketing/broadcasts')).body.data as { id: string; status: string; sent: number }[];
    expect(list.find((b) => b.id === id)).toMatchObject({ status: 'sent', sent: 1 });
    expect((await A.post(`/marketing/broadcasts/${id}/start`)).status).toBe(409);
    consent.decide = () => ({ allowed: true });
    channel.failFor.clear();
  });

  it('defers messages in quiet hours until they end', async () => {
    const id = await mk();
    await A.post(`/marketing/broadcasts/${id}/start`);
    const retry = new Date(Date.now() + 6 * 3_600_000);
    consent.decide = () => ({ allowed: false, reason: 'quiet_hours', retryAt: retry });
    channel.sent.length = 0;
    const bc = app.get(BroadcastsService);
    // the earlier test opted one number out for the whole tenant, so 3 of 4 remain
    expect(await bc.sendTick(t.tenantId)).toEqual({ sent: 0, skipped: 0, failed: 0, deferred: 3 });
    expect(channel.sent).toHaveLength(0);
    expect((await A.get(`/marketing/broadcasts/${id}/stats`)).body.data.queued).toBe(3);
    expect(await bc.sendTick(t.tenantId)).toMatchObject({ deferred: 0 }); // not due until retryAt

    consent.decide = () => ({ allowed: true });
    await exec(app, t.tenantId, sql`update broadcast_delivery set not_before = now() - interval '1 minute' where broadcast_id = ${id}`);
    expect((await bc.sendTick(t.tenantId)).sent).toBe(3);
  });

  it('schedules for later and can be cancelled', async () => {
    const id = await mk();
    const at = new Date(Date.now() + 3_600_000).toISOString();
    expect((await A.post(`/marketing/broadcasts/${id}/start`, { at })).body.data.status).toBe('scheduled');
    channel.sent.length = 0;
    await app.get(BroadcastsService).sendTick(t.tenantId);
    expect(channel.sent).toHaveLength(0);
    expect((await A.post(`/marketing/broadcasts/${id}/cancel`)).status).toBe(201);
    expect((await A.post(`/marketing/broadcasts/${id}/cancel`)).status).toBe(409);
    expect((await A.get(`/marketing/broadcasts/${id}/stats`)).body.data).toMatchObject({ queued: 0, skipped: 3 });
  });

  it('does not start when nobody is eligible', async () => {
    const empty = (await A.post('/records/segment', { name: 'Nobody', objectType: 'person', rules: { filter: { jobTitle: { eq: 'Nobody' } } } })).body.data.id;
    await A.post(`/segments/${empty}/refresh`);
    const id = await mk({ segmentId: empty });
    expect((await A.post(`/marketing/broadcasts/${id}/start`)).status).toBe(400);
  });
});

describe('opt-out keywords', () => {
  it('applies STOP, Comot and custom keywords immediately: suppression, ledger, queued messages, journeys', async () => {
    const p = await mkPerson(A, { first: 'Quit', phone: '08031112222', email: 'quit@x.com', jobTitle: 'Optout' });
    const seg = (await A.post('/records/segment', { name: 'Opt', objectType: 'person', rules: { filter: { jobTitle: { eq: 'Optout' } } } })).body.data.id;
    consent.decide = () => ({ allowed: true });
    await A.post(`/segments/${seg}/refresh`);
    const b = (await A.post('/marketing/broadcasts', { name: 'Opt', channel: 'sms', segmentId: seg, template: { body: 'Sale!' } })).body.data.id;
    await A.post(`/marketing/broadcasts/${b}/start`, { at: new Date(Date.now() + 3_600_000).toISOString() });
    const j = (await A.post('/records/journey', { name: 'J', entry: { kind: 'manual' }, definition: { start: 'w', steps: [{ id: 'w', type: 'wait', settings: { days: 2 }, next: null }] } })).body.data.id;
    await A.post(`/marketing/journeys/${j}/activate`);
    await A.post(`/marketing/journeys/${j}/enrol`, { personIds: [p] });

    consent.recorded.length = 0;
    const started = Date.now();
    const r = (await A.post('/marketing/optouts/inbound', { channel: 'sms', from: '2348031112222', text: 'Comot am!' })).body.data;
    expect(Date.now() - started).toBeLessThan(60_000);
    expect(r).toMatchObject({ optedOut: true, keyword: 'comot am', personIds: [p], cancelledMessages: 1 });
    expect(consent.recorded).toEqual([expect.objectContaining({ personId: p, channel: 'sms', granted: false, source: 'keyword' })]);
    const e = await q<{ status: string; exit_reason: string }>(app, t.tenantId, (tx) => row(tx, sql`select status, exit_reason from journey_enrolment where journey_id = ${j}`) as never);
    expect(e).toEqual({ status: 'exited', exit_reason: 'opted_out' });
    expect((await A.get(`/marketing/broadcasts/${b}/stats`)).body.data).toMatchObject({ queued: 0, optedOut: 1 });

    // not a keyword, unknown number
    expect((await A.post('/marketing/optouts/inbound', { channel: 'sms', from: '2348031112222', text: 'what time does the sale end?' })).body.data.optedOut).toBe(false);
    expect((await A.post('/marketing/optouts/inbound', { channel: 'sms', from: '2348039999999', text: 'STOP' })).body.data).toMatchObject({ optedOut: true, personIds: [] });

    // tenant keywords
    expect((await A.post('/marketing/optouts/keywords', { keyword: 'Abeg stop' })).status).toBe(201);
    expect((await A.get('/marketing/optouts/keywords')).body.data.custom).toEqual(['abeg stop']);
    expect((await A.post('/marketing/optouts/inbound', { channel: 'whatsapp', from: '2348030000009', text: 'ABEG STOP' })).body.data.optedOut).toBe(true);
    expect((await A.delete('/marketing/optouts/keywords/abeg%20stop')).status).toBe(200);
    expect((await A.post('/marketing/optouts/inbound', { channel: 'whatsapp', from: '2348030000010', text: 'ABEG STOP' })).body.data.optedOut).toBe(false);
    expect((await A.post('/marketing/optouts/inbound', { channel: 'telegram', from: '1', text: 'STOP' })).status).toBe(400);
  });
});
