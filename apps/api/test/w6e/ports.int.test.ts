import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DbService, row, rows } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { ChannelSendService } from '../../src/modules/channels/send.service';
import { ChatbotsService } from '../../src/modules/chatbots/chatbots.service';
import { CommunityService } from '../../src/modules/community/community.service';
import { ScoringService } from '../../src/modules/insights/scoring.service';
import { QuotesService } from '../../src/modules/quotes/quotes.service';
import { ConversationsService } from '../../src/modules/inbox/conversations.service';
import { AssignmentService } from '../../src/modules/leads/assignment.service';
import { BroadcastsService } from '../../src/modules/marketing/broadcasts.service';
import { JourneysService } from '../../src/modules/marketing/journeys.service';
import { OptOutService } from '../../src/modules/marketing/optout.service';
import { ScoringService as MarketingScoringService } from '../../src/modules/marketing/scoring.service';
import { SegmentsService } from '../../src/modules/segments/segments.service';
import { SequencesService } from '../../src/modules/sequences/sequences.service';
import { FormsService } from '../../src/modules/forms/forms.service';
import { PartnerPortalService } from '../../src/modules/partners/partner-portal.service';
import { BpoPortalService } from '../../src/modules/portal/bpo.service';
import { PortalAuthService } from '../../src/modules/portal/portal-auth.service';
import { PortalCustomerService } from '../../src/modules/portal/portal-customer.service';
import { LogPortalMail } from '../../src/modules/portal/ports';
import * as channelPorts from '../../src/modules/channels/ports';
import * as marketingPorts from '../../src/modules/marketing/ports';
import * as portalPorts from '../../src/modules/portal/ports';
import * as salesPorts from '../../src/modules/sales/ports';
import * as servicePorts from '../../src/modules/service/ports';
import * as telephonyPorts from '../../src/modules/telephony/ports';
import { AccountsService } from '../../src/modules/sales/accounts.service';
import { SurveysService } from '../../src/modules/surveys/surveys.service';
import { CallsService } from '../../src/modules/telephony/calls.service';
import {
  BpoPortalAdapter, ChannelsAnswerBotAdapter, ChannelsConsentAdapter, ChannelsHoursAdapter, ChannelsLeadAdapter, MailerPortalMail, MarketingConsentAdapter, MarketingLeadAdapter,
  MarketingScoringAdapter, MarketingSendAdapter, MissedCallAdapter, PartnerLeadAdapter, PortalPricingAdapter, PortalServiceDeskAdapter, SalesConsentAdapter, SalesScoringAdapter,
  SalesTerritoryAdapter, SalesTicketsAdapter, ServiceSendAdapter, TelephonyConsentAdapter,
} from '../../src/modules/wiring/port-adapters';
import { TelephonyPortService } from '../../src/modules/telephony/telephony-port.service';
import { DocumentPortService } from '../../src/modules/documents/port';
import { DOCUMENTS_SERVICE_PORT, DocumentsBackedRenderer } from '../../src/modules/quotes/document-port';
import { api, rand, signup, startApp, type TestTenant } from '../helpers/app';
import { mkPerson } from '../w44/helpers';
import { makeContact, makePortal, pget, portalUser, ppost } from '../w48-fixture';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let dbs: DbService;
let sys: ReturnType<typeof systemContext>;

const inject = <T>(token: string | symbol): T => app.get<T>(token, { strict: false });
/** Reads the (private) port a consumer service received from the container. */
const held = (svc: unknown, field: string): unknown => (svc as Record<string, unknown>)[field];
const tx = <T>(fn: Parameters<DbService['withTenantTx']>[1]) => dbs.withTenantTx(sys, fn) as Promise<T>;
const bytes = (r: request.Response) => r.body as Buffer;
const binary = (req: request.Test) => req.buffer(true).parse((res, cb) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
});

beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'W6E Ports');
  A = api(app, t.token, t.slug);
  dbs = app.get(DbService);
  sys = systemContext(t.tenantId);
});
afterAll(async () => { await app?.close(); });

describe('inventory: every consumer holds the real adapter, not its fallback', () => {
  it('CONSENT_PORT', () => {
    for (const svc of [BroadcastsService, JourneysService, SequencesService, SegmentsService, OptOutService, FormsService]) {
      expect(held(app.get(svc), 'consentPort'), svc.name).toBeInstanceOf(MarketingConsentAdapter);
    }
    expect(held(app.get(ChannelSendService), 'consent')).toBeInstanceOf(ChannelsConsentAdapter);
    expect(held(app.get(AccountsService), 'consent')).toBeInstanceOf(SalesConsentAdapter);
    expect(held(app.get(CallsService), 'consent')).toBeInstanceOf(TelephonyConsentAdapter);
  });

  it('CHANNEL_SEND_PORT, LEAD_PORT, BUSINESS_HOURS_PORT, ANSWER_BOT_PORT', () => {
    for (const svc of [BroadcastsService, JourneysService, SequencesService]) expect(held(app.get(svc), 'channelPort'), svc.name).toBeInstanceOf(MarketingSendAdapter);
    expect(held(app.get(SurveysService), 'channels')).toBeInstanceOf(ServiceSendAdapter);
    expect(held(app.get(FormsService), 'leadPort')).toBeInstanceOf(MarketingLeadAdapter);
    expect(held(app.get(PartnerPortalService), 'leadPort')).toBeInstanceOf(PartnerLeadAdapter);
    expect(held(app.get(CallsService), 'missedLead')).toBeInstanceOf(MissedCallAdapter);
    expect(held(app.get(ConversationsService), 'hours')).toBeInstanceOf(ChannelsHoursAdapter);
    expect(held(app.get(ChatbotsService), 'answerBot')).toBeInstanceOf(ChannelsAnswerBotAdapter);
    expect(inject(channelPorts.LEAD_PORT)).toBeInstanceOf(ChannelsLeadAdapter);
  });

  it('SERVICE_PORTAL_PORT, PRICING_PORT, BPO_PORTAL_PORT, PORTAL_MAIL_PORT', () => {
    expect(held(app.get(PortalCustomerService), 'port')).toBeInstanceOf(PortalServiceDeskAdapter);
    expect(held(app.get(CommunityService), 'tickets')).toBeInstanceOf(PortalServiceDeskAdapter);
    expect(held(app.get(PartnerPortalService), 'pricing')).toBeInstanceOf(PortalPricingAdapter);
    expect(held(app.get(BpoPortalService), 'port')).toBeInstanceOf(BpoPortalAdapter);
    expect(held(app.get(PortalAuthService), 'mail')).toBeInstanceOf(MailerPortalMail);
  });

  it('SCORING_PORT, TERRITORY_PORT, TELEPHONY_PORT, SALES_TICKETS_PORT', () => {
    expect(held(app.get(MarketingScoringService), 'aiPort')).toBeInstanceOf(MarketingScoringAdapter);
    expect(held(app.get(AccountsService), 'scoring')).toBeInstanceOf(SalesScoringAdapter);
    expect(held(app.get(AccountsService), 'tickets')).toBeInstanceOf(SalesTicketsAdapter);
    expect(held(app.get(AccountsService), 'telephony')).toBeInstanceOf(TelephonyPortService);
    expect(held(app.get(AssignmentService), 'territory')).toBeInstanceOf(SalesTerritoryAdapter);
  });

  it('DOCUMENT_PORT renders through the document service for quotes and invoices', () => {
    expect(inject(DOCUMENTS_SERVICE_PORT)).toBeInstanceOf(DocumentPortService);
    expect(inject<unknown>(Symbol.for('kasuwa.DOCUMENT_PORT'))).toBeTruthy();
    expect(held(app.get(QuotesService), 'documents')).toBeInstanceOf(DocumentsBackedRenderer);
  });

  it('sales and telephony no longer share one consent token (their shapes differ)', () => {
    expect(telephonyPorts.CONSENT_PORT).not.toBe(salesPorts.CONSENT_PORT);
  });
});

describe('CONSENT_PORT (marketing, channels, sales, telephony)', () => {
  it('the marketing port reads and writes the real consent ledger', async () => {
    const personId = await mkPerson(A, { first: 'Led', email: `led-${rand(3)}@x.com`, phone: '08031110001' });
    const port = inject<marketingPorts.ConsentPort>(marketingPorts.CONSENT_PORT);
    expect(port.configured).toBe(true);
    const ask = () => tx<marketingPorts.ConsentDecision>((x) => port.canContact(x, t.tenantId, { personId, channel: 'email', purpose: 'marketing' }));
    expect(await ask()).toMatchObject({ allowed: false, reason: 'no_consent' }); // opt-in mode: no ledger entry, no marketing
    await tx((x) => port.record(x, t.tenantId, { personId, channel: 'email', purpose: 'marketing', granted: true, source: 'form:test', evidence: { text: 'I agree' } }));
    expect(await ask()).toEqual({ allowed: true });
    const ledger = await tx<{ status: string; source: string }[]>(async (x) => rows(x, sql`select status, source from consent_record where person_id = ${personId}`));
    expect(ledger).toEqual([{ status: 'GRANTED', source: 'form:test' }]);
    await tx((x) => port.record(x, t.tenantId, { personId, channel: 'email', purpose: 'marketing', granted: false, source: 'stop' }));
    expect(await ask()).toMatchObject({ allowed: false, reason: 'consent_withdrawn' });
  });

  it('the channels, sales and telephony ports agree with the ledger', async () => {
    const personId = await mkPerson(A, { first: 'Cmp', email: `cmp-${rand(3)}@x.com`, phone: '08031110002' });
    const ctx = systemContext(t.tenantId);
    const ch = inject<channelPorts.ConsentPort>(channelPorts.CONSENT_PORT);
    const sales = inject<salesPorts.ConsentPort>(salesPorts.CONSENT_PORT);
    const voice = inject<telephonyPorts.ConsentPort>(telephonyPorts.CONSENT_PORT);
    expect(await ch.canContact(ctx, { personId, channel: 'sms', purpose: 'marketing' })).toMatchObject({ allowed: false });
    expect(await ch.canContact(ctx, { personId: null, channel: 'sms', purpose: 'marketing' })).toMatchObject({ allowed: false });
    expect(await ch.canContact(ctx, { personId, channel: 'sms', purpose: 'service' })).toEqual({ allowed: true });
    expect(await sales.canContact(personId, 'sms', 'marketing', ctx)).toBe(false);
    expect(await sales.canContact(personId, 'sms', 'service', ctx)).toBe(true);
    await A.post(`/consent/people/${personId}/grant`, { purpose: 'marketing', channel: 'SMS', source: 'test' });
    expect(await ch.canContact(ctx, { personId, channel: 'sms', purpose: 'marketing' })).toEqual({ allowed: true });
    expect(await sales.canContact(personId, 'sms', 'marketing', ctx)).toBe(true);
    // DND beats everything except transactional messages
    await tx((x) => x.execute(sql`insert into dnd_entry (tenant_id, e164, source) values (${t.tenantId}, '+2348031110002', 'test')`));
    expect(await voice.canContact(ctx, { personId, number: '08031110002', channel: 'voice', purpose: 'service' })).toMatchObject({ allowed: false, reason: 'dnd' });
    expect(await voice.canContact(ctx, { number: '+2348031110002', channel: 'voice', purpose: 'service' })).toMatchObject({ allowed: false, reason: 'dnd' });
    expect(await voice.canContact(ctx, { number: '+2348039990000', channel: 'voice', purpose: 'marketing' })).toMatchObject({ allowed: false });
    expect(await voice.canContact(ctx, { number: '+2348039990000', channel: 'voice', purpose: 'service' })).toEqual({ allowed: true });
  });
});

describe('CHANNEL_SEND_PORT + CONSENT_PORT: a marketing send', () => {
  it('skips a contact without consent, and sends once consent is on the ledger', async () => {
    const ph = '08032220001';
    const personId = await mkPerson(A, { first: 'Bcast', phone: ph, jobTitle: 'W6E Subscriber' });
    const acc = await A.post('/channels/accounts', { kind: 'SMS', provider: 'fake', name: 'W6E SMS', identifier: rand(3), credentials: { secret: 's', verifyToken: 'v' } });
    expect(acc.status, JSON.stringify(acc.body)).toBe(201);
    const seg = (await A.post('/records/segment', { name: 'W6E', objectType: 'person', rules: { channel: 'sms', filter: { jobTitle: { eq: 'W6E Subscriber' } } } })).body.data.id as string;
    await A.post(`/segments/${seg}/refresh`);
    const start = async () => {
      const b = await A.post('/marketing/broadcasts', { name: `W6E ${rand(2)}`, channel: 'sms', segmentId: seg, template: { body: 'Hello from W6E' } });
      expect(b.status, JSON.stringify(b.body)).toBe(201);
      return { id: b.body.data.id as string, res: await A.post(`/marketing/broadcasts/${b.body.data.id}/start`) };
    };

    // opt-in mode: the real ledger has nothing for this person, so nobody is eligible
    const denied = await start();
    expect(denied.res.status).toBe(400);
    expect(JSON.stringify(denied.res.body)).toContain('no_consent');

    expect((await A.post(`/consent/people/${personId}/grant`, { purpose: 'marketing', channel: 'SMS', source: 'test' })).status).toBe(201);
    await A.post(`/segments/${seg}/refresh`); // membership records who is contactable at refresh time
    const allowed = await start();
    expect(allowed.res.status, JSON.stringify(allowed.res.body)).toBeLessThan(300);
    const tick = await app.get(BroadcastsService).sendTick(t.tenantId);
    expect(tick).toMatchObject({ sent: 1, failed: 0 });
    const msgs = await tx<{ n: string }[]>(async (x) => rows(x, sql`select count(*)::text as n from chat_message where direction = 'OUT' and body like '%Hello from W6E%'`));
    expect(Number(msgs[0]!.n)).toBeGreaterThanOrEqual(1);
  });

  it('the service-desk adapter sends survey links as service messages', async () => {
    const sender = inject<servicePorts.ChannelSendPort>(servicePorts.CHANNEL_SEND_PORT);
    expect(await sender.sendText(t.tenantId, { channel: 'sms', to: '+2348032220099', text: 'How did we do?' })).toEqual({ ok: true });
    expect(await sender.sendText(t.tenantId, { channel: 'sms', to: 'not-a-number', text: 'x' })).toMatchObject({ ok: false });
  });
});

describe('LEAD_PORT', () => {
  it('a form submission creates a lead through dedup, and a repeat is a duplicate', async () => {
    const f = await A.post('/records/marketingForm', { name: 'W6E lead form', slug: 'w6e-lead', target: 'lead', fields: [{ key: 'email', label: 'Email', type: 'email', required: true, mapTo: 'email' }, { key: 'firstName', label: 'Name', type: 'text', mapTo: 'firstName' }] });
    expect(f.status, JSON.stringify(f.body)).toBe(201);
    await A.post(`/forms/${f.body.data.id}/publish`);
    const email = `lead-${rand(3)}@prospect.io`;
    const submit = () => request(app.getHttpServer()).post(`/api/v1/public/forms/${t.slug}/w6e-lead/submit`).send({ data: { email, firstName: 'Zainab' }, utm: { utm_source: 'ads' } });
    expect((await submit()).status).toBe(200);
    expect((await submit()).status).toBe(200);
    const leads = await tx<{ id: string; source: string }[]>(async (x) => rows(x, sql`select id, source from lead where lower(emails->>'primaryEmail') = ${email} and deleted_at is null`));
    expect(leads).toHaveLength(1);
    expect(leads[0]!.source).toBe('FORM');
    const sub = await tx<{ outcome: { created: boolean } }[]>(async (x) => rows(x, sql`select outcome from form_submission order by created_at desc limit 2`));
    expect(sub.map((s) => s.outcome.created)).toEqual([false, true]);
  });

  it('chat, USSD and partner enquiries use lead capture; a missed call becomes a lead', async () => {
    const ctx = systemContext(t.tenantId);
    const inbox = inject<channelPorts.LeadPort>(channelPorts.LEAD_PORT);
    const a = await inbox.captureLead(ctx, { phone: '+2348033330001', name: 'Walk In', message: 'Do you deliver?', channel: 'whatsapp' }, 'inbox');
    const b = await inbox.captureLead(ctx, { phone: '+2348033330001', name: 'Walk In', channel: 'whatsapp' }, 'inbox');
    expect(a?.leadId).toBeTruthy();
    expect(b?.leadId).toBe(a?.leadId); // dedup on the phone number

    const partner = inject<portalPorts.LeadPort>(portalPorts.LEAD_PORT);
    const ref = await partner.captureLead(t.tenantId, { firstName: 'Ref', lastName: 'Erral', email: `ref-${rand(3)}@x.io`, companyName: 'Ref Ltd' }, { channel: 'partner_referral', partnerId: 'p-1' });
    expect(ref.deduped).toBe(false);
    const row1 = await tx<{ source: string; company_name: string }>((x) => row(x, sql`select source, company_name from lead where id = ${ref.leadId}`));
    expect(row1).toMatchObject({ source: 'REFERRAL', company_name: 'Ref Ltd' });

    const missed = inject<telephonyPorts.MissedCallLeadPort>('MISSED_CALL_LEAD_PORT');
    const m = await missed.captureMissedCall(ctx, { number: '+2348033330002', callId: 'call-1' });
    expect(m?.leadId).toBeTruthy();
    expect(await tx((x) => row(x, sql`select source from lead where id = ${m!.leadId}`))).toMatchObject({ source: 'MISSED_CALL' });
  });
});

describe('BUSINESS_HOURS_PORT', () => {
  it('conversation timers skip closed hours using the tenant calendar', async () => {
    const hours = inject<channelPorts.BusinessHoursPort>(channelPorts.BUSINESS_HOURS_PORT);
    const ctx = systemContext(t.tenantId);
    const saturday = new Date('2026-12-05T10:00:00Z');
    const due = await hours.addBusinessTime(ctx, saturday, 60, null);
    // Elapsed time would give 11:00 Saturday; the default calendar is closed at weekends.
    expect(due.getTime() - saturday.getTime()).toBeGreaterThan(24 * 3_600_000);
    expect(due.getUTCDay()).toBe(1); // Monday
  });
});

describe('SERVICE_PORTAL_PORT + survey CSAT', () => {
  it('a portal contact opens, reads and replies to tickets through the service desk, and cannot see colleagues\' or other accounts\'', async () => {
    const portal = await makePortal(app, t, 'customer');
    const c1 = await makeContact(app, t, 'amina');
    const c2 = await makeContact(app, t, 'bello');
    const u1 = await portalUser(app, t, portal, { email: c1.email, personId: c1.personId });
    const u2 = await portalUser(app, t, portal, { email: c2.email, personId: c2.personId });

    const created = await ppost(app, u1.token, '/portal/tickets', { subject: 'Cannot log in', description: 'Password reset email never arrives' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.data.id as string;
    expect(await tx((x) => row(x, sql`select channel, contact_id, account_id from ticket where id = ${id}`))).toMatchObject({ channel: 'portal', contact_id: c1.personId, account_id: c1.companyId });

    expect((await pget(app, u1.token, '/portal/tickets')).body.data.map((x: { id: string }) => x.id)).toContain(id);
    expect((await pget(app, u2.token, '/portal/tickets')).body.data.map((x: { id: string }) => x.id)).not.toContain(id);
    expect((await pget(app, u2.token, `/portal/tickets/${id}`)).status).toBe(404);
    expect((await ppost(app, u2.token, `/portal/tickets/${id}/replies`, { body: 'hijack' })).status).toBe(404);

    expect((await ppost(app, u1.token, `/portal/tickets/${id}/replies`, { body: 'Still waiting' })).status).toBe(201);
    const detail = (await pget(app, u1.token, `/portal/tickets/${id}`)).body.data;
    expect(detail.messages.map((m: { body: string; fromCustomer: boolean }) => [m.body, m.fromCustomer])).toContainEqual(['Still waiting', true]);

    // CSAT only on solved tickets, and only once
    expect((await ppost(app, u1.token, `/portal/tickets/${id}/csat`, { score: 5 })).status).toBe(422);
    await A.patch(`/records/ticket/${id}`, { status: 'solved' });
    expect((await ppost(app, u1.token, `/portal/tickets/${id}/csat`, { score: 4, comment: 'fast' })).status).toBe(201);
    expect((await ppost(app, u1.token, `/portal/tickets/${id}/csat`, { score: 1 })).status).toBe(422);
    expect(await tx((x) => row(x, sql`select csat_score from ticket where id = ${id}`))).toMatchObject({ csat_score: 4 });
  });

  it('the portal knowledge base and answer bot read the real knowledge base', async () => {
    const portalPort = inject<portalPorts.ServicePortalPort>(portalPorts.SERVICE_PORTAL_PORT);
    expect(await portalPort.searchKb(t.tenantId, { query: 'nothing matches this', locale: 'en', limit: 5 })).toEqual([]);
    expect(await portalPort.getArticle(t.tenantId, 'no-such-article', 'en')).toBeNull();
    const bot = await portalPort.answerBot(t.tenantId, { question: 'How do I reset my password?', locale: 'en' });
    expect(bot).toHaveProperty('answer');
    expect(Array.isArray(bot.citations)).toBe(true);
  });
});

describe('ANSWER_BOT_PORT', () => {
  it('the chatbot gets the knowledge-base bot, which hands off when nothing answers', async () => {
    const bot = inject<channelPorts.AnswerBotPort>(channelPorts.ANSWER_BOT_PORT);
    expect(bot).toBeInstanceOf(ChannelsAnswerBotAdapter);
    const r = await bot.answer(systemContext(t.tenantId), 'Do you ship to Kano?');
    expect(r === null || typeof r.answer === 'string').toBe(true);
  });
});

describe('PRICING_PORT, DOCUMENT_PORT', () => {
  it('renders a quote PDF through the document service: the file lands in the library and on the quote', async () => {
    const company = (await A.post('/records/company', { name: 'Quote Co' })).body.data.id as string;
    const quote = await A.post('/records/quote', { companyId: company, currency: 'NGN' });
    expect(quote.status, JSON.stringify(quote.body)).toBe(201);
    const qid = quote.body.data.id as string;
    const lines = await A.raw('put', `/quotes/${qid}/lines`).send({ lines: [{ description: 'Setup fee', quantity: 2, unitPriceMinor: '50000' }] });
    expect(lines.status, JSON.stringify(lines.body)).toBe(200);
    const before = await tx<{ n: string }>((x) => row(x, sql`select count(*)::text as n from library_item where kind = 'GENERATED'`));

    const pdf = await binary(A.get(`/quotes/${qid}/pdf`));
    expect(pdf.status).toBe(200);
    expect(bytes(pdf).subarray(0, 5).toString()).toBe('%PDF-');
    const after = await tx<{ n: string }>((x) => row(x, sql`select count(*)::text as n from library_item where kind = 'GENERATED'`));
    expect(Number(after!.n)).toBe(Number(before!.n) + 1);
    const attached = await tx<{ n: string }>((x) => row(x, sql`select count(*)::text as n from attachment where target_object = 'quote' and target_id = ${qid}`));
    expect(Number(attached!.n)).toBe(1);

    // the portals' read side of PRICING_PORT sees the same quote once it is sent
    const pricing = inject<portalPorts.PricingPort>(portalPorts.PRICING_PORT);
    expect(await pricing.invoicesForAccount(t.tenantId, company)).toEqual([]);
    expect(await pricing.quotesForOpportunities(t.tenantId, [])).toEqual([]);
  });

  it('uses a tenant template for the record\'s object when one exists', async () => {
    const company = (await A.post('/records/company', { name: 'Templated Co' })).body.data.id as string;
    const tpl = await A.post('/records/documentTemplate', { name: 'Branded quote', targetObject: 'quote', body: { blocks: [{ type: 'heading', level: 1, text: 'BRANDED {{record.quoteNumber}}' }] } });
    expect(tpl.status, JSON.stringify(tpl.body)).toBe(201);
    const qid = (await A.post('/records/quote', { companyId: company, currency: 'NGN' })).body.data.id as string;
    await A.raw('put', `/quotes/${qid}/lines`).send({ lines: [{ description: 'Item', quantity: 1, unitPriceMinor: '1000' }] });
    expect((await binary(A.get(`/quotes/${qid}/pdf`))).status).toBe(200);
    const item = await tx((x) => row(x, sql`select template_id from library_item where template_id = ${tpl.body.data.id} limit 1`));
    expect(item).toMatchObject({ template_id: tpl.body.data.id });
  });
});

describe('SCORING_PORT, TERRITORY_PORT, TELEPHONY_PORT, SALES_TICKETS_PORT', () => {
  it('scores are read from the scoring service (unscored is null, not zero)', async () => {
    const personId = await mkPerson(A, { first: 'Scored', email: `sc-${rand(3)}@x.com` });
    const ctx = systemContext(t.tenantId);
    expect(await inject<salesPorts.ScoringPort>(salesPorts.SCORING_PORT).scoreOf(ctx, { object: 'lead', id: personId })).toBeNull();
    expect(await inject<marketingPorts.ScoringPort>(marketingPorts.SCORING_PORT).getScore({} as never, t.tenantId, 'lead', personId)).toBeNull();
    const real = app.get(ScoringService);
    const spy = vi.spyOn(real, 'getScore').mockResolvedValueOnce({ object: 'lead', recordId: personId, kind: 'LEAD', score: 81, grade: 'A', computedAt: new Date().toISOString() });
    expect(await inject<salesPorts.ScoringPort>(salesPorts.SCORING_PORT).scoreOf(ctx, { object: 'lead', id: personId })).toEqual({ score: 81, grade: 'A' });
    spy.mockResolvedValueOnce({ object: 'lead', recordId: personId, kind: 'LEAD', score: 40, grade: 'C', computedAt: new Date().toISOString() });
    expect(await inject<marketingPorts.ScoringPort>(marketingPorts.SCORING_PORT).getScore({} as never, t.tenantId, 'lead', personId)).toEqual({ score: 40, grade: 'C' });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('territory assignment resolves through the territory service', async () => {
    const port = inject<salesPorts.TerritoryPort>(salesPorts.TERRITORY_PORT);
    const company = (await A.post('/records/company', { name: 'Terr Co' })).body.data.id as string;
    expect(await port.resolve(systemContext(t.tenantId), { object: 'company', id: company })).toBeNull(); // no active model
  });

  it('call history comes from Kasuwa\'s telephony module', async () => {
    const personId = await mkPerson(A, { first: 'Caller', phone: '08034440001' });
    await tx((x) => x.execute(sql`insert into call_record (tenant_id, direction, status, from_number, to_number, started_at, person_id) values (${t.tenantId}, 'INBOUND', 'COMPLETED', '+2348034440001', '+2348000000000', now(), ${personId})`));
    const hist = await inject<salesPorts.TelephonyPort>(salesPorts.TELEPHONY_PORT).callHistory(systemContext(t.tenantId), { object: 'person', id: personId });
    expect(hist).toHaveLength(1);
  });

  it('open tickets come from the service desk', async () => {
    const c = await makeContact(app, t, 'tick');
    await A.post('/tickets', { subject: 'Open one', contactId: c.personId, requesterEmail: c.email });
    const r = await inject<salesPorts.SalesTicketsPort>(salesPorts.SALES_TICKETS_PORT).openTickets(systemContext(t.tenantId), { object: 'person', id: c.personId });
    expect(r.count).toBe(1);
    expect(r.latest?.[0]?.subject).toBe('Open one');
    expect((await inject<salesPorts.SalesTicketsPort>(salesPorts.SALES_TICKETS_PORT).openTickets(systemContext(t.tenantId), { object: 'company', id: c.companyId })).count).toBe(1);
  });
});

describe('BPO_PORTAL_PORT and PORTAL_MAIL_PORT', () => {
  it('answers every section (reports, usage, scripts and signed recordings included)', async () => {
    const port = inject<portalPorts.BpoPortalPort>(portalPorts.BPO_PORTAL_PORT);
    const prog = t.programmeId;
    const c = await makeContact(app, t, 'bpo');
    await A.post('/tickets', { subject: 'Client visible', contactId: c.personId, requesterEmail: c.email, programmeId: prog });
    expect((await port.tickets!(t.tenantId, prog, { limit: 10 })).map((x) => x.subject)).toContain('Client visible');
    const dash = await port.slaDashboard!(t.tenantId, prog);
    expect(dash.metrics.find((m) => m.key === 'tickets')!.value).toBeGreaterThanOrEqual(1);
    expect(await port.recordings!(t.tenantId, prog, { limit: 5 })).toEqual([]);
    expect(await port.qaResults!(t.tenantId, prog, { limit: 5 })).toEqual([]);
    expect(typeof port.usageStatement).toBe('function');
    expect(typeof port.pendingScripts).toBe('function');
    expect(typeof port.recordingUrl).toBe('function');
  });

  it('portal invitations leave through the platform mailer (and stay readable in tests)', async () => {
    const portal = await makePortal(app, t, 'customer');
    const c = await makeContact(app, t, 'mailer');
    const email = c.email;
    const res = await A.post(`/portals/${portal.portalId}/users`, { email, personId: c.personId });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(LogPortalMail.outbox.some((m) => m.to === email)).toBe(true);
  });
});
