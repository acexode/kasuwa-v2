import { createHash } from 'node:crypto';
import http from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMember, addProgramme, api, rand, signup, startApp, type TestTenant } from '../../../test/helpers/app';
import { DbService, row, rows } from '../../core/db/db.service';
import { RedisService } from '../../core/redis/redis.module';
import { systemContext } from '../../core/request-context/request-context';
import { ChatbotsService } from '../chatbots/chatbots.service';
import { InboxEvents } from '../inbox/inbox-events';
import { InboxTickService } from '../inbox/inbox-tick.service';
import { MAILER, type LogMailer } from '../messaging/mailer/mailer';
import { RoutingService } from '../routing/routing.service';
import { RunEngineService } from '../workflows/run-engine.service';
import type { FakeDriver } from './drivers/fake.driver';
import type { LogSmsDriver } from './drivers/sms.drivers';
import { InboundService } from './inbound.service';
import { FAKE_DRIVERS, LOG_SMS_DRIVER } from './omnichannel.module';
import { CHANNEL_SEND_PORT, type ChannelSendPort, type ConsentPort, type LeadPort } from './ports';
import { ChannelSendService } from './send.service';
import { ChannelSendError, type InboundEvent, type RawWebhook } from './spi';
import { ConversationsService } from '../inbox/conversations.service';
import { FilesService } from '../files/files.service';
import { UssdService } from '../ussd/ussd.service';

const startedAt = new Date().toISOString();
let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let dbs: DbService;
let fakes: Map<string, FakeDriver>;
let inbound: InboundService;
let send: ChannelSendService;
let routing: RoutingService;
let tick: InboxTickService;
let sys: ReturnType<typeof systemContext>;

type Account = { id: string; webhookUrl: string; credentialKeys: string[] };
const tokenOf = (a: Account): string => a.webhookUrl.split('/').pop()!;
const q = <T = Record<string, unknown>>(query: ReturnType<typeof sql>) => dbs.withTenantTx(sys, (tx) => rows<T>(tx, query));
const q1 = <T = Record<string, unknown>>(query: ReturnType<typeof sql>) => dbs.withTenantTx(sys, (tx) => row<T>(tx, query));
const exec = (query: ReturnType<typeof sql>) => dbs.withTenantTx(sys, (tx) => tx.execute(query));

async function account(kind: string, provider = 'fake', over: Record<string, unknown> = {}): Promise<Account> {
  const r = await A.post('/channels/accounts', { kind, provider, name: `${kind} ${rand(2)}`, identifier: rand(3), credentials: { secret: 's', verifyToken: 'v' }, ...over });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.data as Account;
}

/** Feeds events through the real webhook entry point (signature check included) and waits for post-processing. */
async function deliver(acc: Account, events: InboundEvent[], secret = 's'): Promise<{ status: number; body: string }> {
  const body = { events };
  const raw: RawWebhook = { method: 'POST', url: acc.webhookUrl, headers: { 'x-fake-secret': secret }, query: {}, rawBody: JSON.stringify(body), body };
  const r = await inbound.handleWebhook(tokenOf(acc), raw);
  await r.after;
  return { status: r.status, body: r.body };
}

const msg = (from: string, text: string, extra: Partial<Extract<InboundEvent, { kind: 'message' }>> = {}): InboundEvent => ({ kind: 'message', from, text, externalId: `ext-${rand(4)}`, at: new Date().toISOString(), ...extra });
const phone = (): string => `+23480${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;

const conversationFor = async (address: string) => (await q<{ id: string; person_id: string | null; status: string; assignee_id: string | null; queue_id: string | null; unread_count: number; handled_by: string; channel: string; last_inbound_at: string | null }>(sql`select * from conversation where contact_address = ${address} order by created_at desc`))[0]!;
/** Queues and agent presence are tenant-wide, so suites that need an unrouted inbox start from a clean slate. */
const resetRouting = async () => { await exec(sql`delete from routing_queue`); await exec(sql`update agent_routing_profile set presence = 'OFFLINE'`); await exec(sql`update chatbot set status = 'OFF'`); };
const messagesOf = (convId: string) => q<{ direction: string; body: string | null; status: string; sender_type: string; kind: string; external_id: string | null }>(sql`select * from chat_message where conversation_id = ${convId} order by created_at, id`);

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
  A = api(app, t.token, t.slug);
  dbs = app.get(DbService);
  fakes = app.get(FAKE_DRIVERS);
  inbound = app.get(InboundService);
  send = app.get(ChannelSendService);
  routing = app.get(RoutingService);
  tick = app.get(InboxTickService);
  sys = systemContext(t.tenantId);
});
afterAll(async () => {
  // These tests emit thousands of outbox events; other suites drain the shared outbox inline, so mark ours handled.
  await dbs.ownerDb.execute(sql`update outbox_event set dispatched_at = now() where dispatched_at is null and created_at >= ${startedAt}::timestamptz`);
  await app?.close();
});

describe('channel accounts', () => {
  it('creates an account, returns the webhook URL and never returns credentials', async () => {
    const a = await account('WHATSAPP', 'fake', { credentials: { secret: 'topsecret', accessToken: 'tok' } });
    expect(a.webhookUrl).toMatch(/\/api\/v1\/public\/channels\/[\w-]{20,}$/);
    expect(a.credentialKeys.sort()).toEqual(['accessToken', 'secret']);
    expect(JSON.stringify(a)).not.toContain('topsecret');
    const list = (await A.get('/channels/accounts?kind=WHATSAPP')).body.data as Account[];
    expect(list.some((x) => x.id === a.id)).toBe(true);
    expect(JSON.stringify(list)).not.toContain('topsecret');
    const stored = await q1<{ credentials_enc: string }>(sql`select credentials_enc from channel_account where id = ${a.id}`);
    expect(stored!.credentials_enc.startsWith('v1.')).toBe(true);
    expect(stored!.credentials_enc).not.toContain('topsecret');
  });

  it('merges credential updates, rejects unknown providers, and soft-deletes', async () => {
    const a = await account('SMS');
    const up = await A.patch(`/channels/accounts/${a.id}`, { credentials: { apiKey: 'k2' }, name: 'Renamed' });
    expect(up.body.data.credentialKeys.sort()).toEqual(['apiKey', 'secret', 'verifyToken']);
    expect(up.body.data.name).toBe('Renamed');
    const bad = await A.post('/channels/accounts', { kind: 'SMS', provider: 'nope', name: 'x' });
    expect(bad.status).toBe(422);
    expect((await A.delete(`/channels/accounts/${a.id}`)).status).toBe(204);
    expect((await A.get(`/channels/accounts/${a.id}`)).status).toBe(404);
  });

  it('requires the CHANNELS_MANAGE flag', async () => {
    const m = await addMember(app, t, { role: 'Member' });
    const r = await api(app, m.token, t.slug).post('/channels/accounts', { kind: 'SMS', provider: 'fake', name: 'x' });
    expect(r.status).toBe(403);
  });

  it('lists providers with capabilities', async () => {
    const r = await A.get('/channels/providers?kind=SMS');
    const names = (r.body.data as { provider: string }[]).map((p) => p.provider);
    expect(names).toEqual(expect.arrayContaining(['africastalking', 'termii', 'twilio', 'log']));
  });
});

describe('public webhooks', () => {
  it('answers the subscription handshake and rejects a wrong verify token', async () => {
    const a = await account('WHATSAPP');
    const ok = await request(app.getHttpServer()).get(`/api/v1/public/channels/${tokenOf(a)}?hub.mode=subscribe&hub.verify_token=v&hub.challenge=abc123`);
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('abc123');
    const bad = await request(app.getHttpServer()).get(`/api/v1/public/channels/${tokenOf(a)}?hub.mode=subscribe&hub.verify_token=zzz&hub.challenge=abc123`);
    expect(bad.status).toBe(403);
  });

  it('rejects unsigned and wrongly signed posts, and unknown tokens', async () => {
    const a = await account('WHATSAPP');
    const body = { events: [msg(phone(), 'hi')] };
    expect((await request(app.getHttpServer()).post(`/api/v1/public/channels/${tokenOf(a)}`).send(body)).status).toBe(401);
    expect((await request(app.getHttpServer()).post(`/api/v1/public/channels/${tokenOf(a)}`).set('x-fake-secret', 'wrong').send(body)).status).toBe(401);
    expect((await request(app.getHttpServer()).post('/api/v1/public/channels/not-a-real-token').set('x-fake-secret', 's').send(body)).status).toBe(404);
    expect(await q(sql`select 1 from conversation where channel_account_id = ${a.id}`)).toHaveLength(0);
  });

  it('accepts a signed post over HTTP and creates the conversation', async () => {
    const a = await account('WHATSAPP');
    const from = phone();
    const res = await request(app.getHttpServer()).post(`/api/v1/public/channels/${tokenOf(a)}`).set('x-fake-secret', 's').send({ events: [msg(from, 'hello over http')] });
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 300));
    expect((await conversationFor(from)).channel).toBe('WHATSAPP');
  });

  it('does not accept a disabled account', async () => {
    const a = await account('WHATSAPP');
    await A.patch(`/channels/accounts/${a.id}`, { status: 'DISABLED' });
    expect((await request(app.getHttpServer()).post(`/api/v1/public/channels/${tokenOf(a)}`).set('x-fake-secret', 's').send({ events: [] })).status).toBe(404);
  });
});

describe('inbound messages', () => {
  it('creates a conversation and message, counts unread, and de-duplicates provider retries', async () => {
    const a = await account('WHATSAPP');
    const from = phone();
    const ev = msg(from, 'first');
    await deliver(a, [ev]);
    await deliver(a, [ev]);
    const c = await conversationFor(from);
    expect(c.unread_count).toBe(1);
    expect(await messagesOf(c.id)).toHaveLength(1);
    await deliver(a, [msg(from, 'second')]);
    expect((await conversationFor(from)).unread_count).toBe(2);
    expect((await q(sql`select id from conversation where contact_address = ${from}`))).toHaveLength(1);
  });

  it('emits message.received with the payload workflows need', async () => {
    const a = await account('SMS');
    const from = phone();
    await deliver(a, [msg(from, 'STOP please')]);
    const ev = await q<{ payload: { text: string; channel: string; isNewConversation: boolean } }>(sql`select payload from outbox_event where type = 'message.received' and payload->>'from' = ${from}`);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.payload).toMatchObject({ text: 'STOP please', channel: 'SMS', isNewConversation: true });
  });

  it('matches an existing contact by phone (ignoring formatting) and writes the timeline', async () => {
    const a = await account('WHATSAPP');
    const local = `0803${Math.floor(1_000_000 + Math.random() * 8_999_999)}`;
    const person = await A.post('/records/person', { name: { firstName: 'Ngozi', lastName: 'Eze' }, phones: { primaryPhoneNumber: local, primaryPhoneCountryCode: 'NG', primaryPhoneCallingCode: '+234', additionalPhones: [] } });
    expect(person.status).toBe(201);
    const e164 = `+234${local.slice(1)}`;
    await deliver(a, [msg(e164, 'Hi it is Ngozi')]);
    const c = await conversationFor(e164);
    expect(c.person_id).toBe(person.body.data.id);
    const tl = await q<{ name: string; properties: { channel: string; preview: string } }>(sql`select name, properties from timeline_activity where target_id = ${person.body.data.id} and name = 'message.received'`);
    expect(tl).toHaveLength(1);
    expect(tl[0]!.properties).toMatchObject({ channel: 'WHATSAPP', preview: 'Hi it is Ngozi' });
    const thread = (await A.get(`/inbox/contacts/${person.body.data.id}/thread`)).body.data;
    expect(thread.messages).toHaveLength(1);
    expect(thread.conversations).toHaveLength(1);
  });

  it('matches by email on email-addressed channels', async () => {
    const a = await account('TELEGRAM');
    const email = `kemi-${rand(3)}@example.com`;
    const person = await A.post('/records/person', { name: { firstName: 'Kemi', lastName: 'A' }, emails: { primaryEmail: email, additionalEmails: [] } });
    await deliver(a, [msg(email, 'hello')]);
    expect((await conversationFor(email)).person_id).toBe(person.body.data.id);
  });

  it('captures unknown senders through LEAD_PORT when it is bound, and leaves them unlinked when it is not', async () => {
    const a = await account('WHATSAPP');
    const none = phone();
    await deliver(a, [msg(none, 'who dis')]);
    expect((await conversationFor(none)).person_id).toBeNull();

    const person = await A.post('/records/person', { name: { firstName: 'Lead', lastName: 'Person' } });
    const calls: unknown[] = [];
    const port: LeadPort = { captureLead: async (_c, input, source) => { calls.push({ input, source }); return { personId: person.body.data.id, leadId: undefined }; } };
    const saved = (inbound as unknown as { lead?: LeadPort }).lead;
    (inbound as unknown as { lead?: LeadPort }).lead = port;
    try {
      const from = phone();
      await deliver(a, [msg(from, 'I want a loan', { fromName: 'Chidi' })]);
      expect((await conversationFor(from)).person_id).toBe(person.body.data.id);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ source: 'inbox', input: { phone: from, channel: 'whatsapp' } });
    } finally {
      (inbound as unknown as { lead?: LeadPort }).lead = saved;
    }
  });

  it('reopens as a new thread after Done, and wakes a snoozed thread on a new message', async () => {
    const a = await account('SMS');
    const from = phone();
    await deliver(a, [msg(from, 'one')]);
    const c1 = await conversationFor(from);
    await A.post(`/inbox/conversations/${c1.id}/status`, { status: 'DONE' });
    await deliver(a, [msg(from, 'two')]);
    const c2 = await conversationFor(from);
    expect(c2.id).not.toBe(c1.id);
    expect(c2.status).toBe('OPEN');
    await A.post(`/inbox/conversations/${c2.id}/status`, { status: 'SNOOZED', snoozeUntil: new Date(Date.now() + 3600_000).toISOString() });
    await deliver(a, [msg(from, 'three')]);
    expect((await conversationFor(from)).status).toBe('OPEN');
  });

  it('applies delivery statuses monotonically and records failures', async () => {
    const a = await account('SMS');
    const from = phone();
    await deliver(a, [msg(from, 'hi')]);
    const c = await conversationFor(from);
    const r = await send.send({ ...sys, memberId: t.memberId }, { channel: 'SMS', purpose: 'service', conversationId: c.id, text: 'reply' });
    expect(r.status).toBe('SENT');
    const ext = (await messagesOf(c.id)).find((m) => m.direction === 'OUT')!.external_id!;
    const at = new Date().toISOString();
    await deliver(a, [{ kind: 'status', externalId: ext, status: 'READ', at }]);
    await deliver(a, [{ kind: 'status', externalId: ext, status: 'DELIVERED', at }]);
    expect((await messagesOf(c.id)).find((m) => m.direction === 'OUT')!.status).toBe('READ');
    const r2 = await send.send({ ...sys, memberId: t.memberId }, { channel: 'SMS', purpose: 'service', conversationId: c.id, text: 'second' });
    expect(r2.status).toBe('SENT');
    const ext2 = (await messagesOf(c.id)).filter((m) => m.direction === 'OUT')[1]!.external_id!;
    await deliver(a, [{ kind: 'status', externalId: ext2, status: 'FAILED', error: 'handset off', at }]);
    const failed = await q1<{ status: string; error: string }>(sql`select status, error from chat_message where external_id = ${ext2}`);
    expect(failed).toMatchObject({ status: 'FAILED', error: 'handset off' });
  });

  it('downloads inbound media into the file store', async () => {
    const a = await account('WHATSAPP');
    const from = phone();
    await deliver(a, [msg(from, 'my receipt', { media: [{ id: 'media-77', mimeType: 'image/png', filename: 'receipt.png' }] })]);
    const c = await conversationFor(from);
    const m = await q1<{ media: { fileId?: string; size?: number }[] }>(sql`select media from chat_message where conversation_id = ${c.id}`);
    expect(m!.media[0]!.fileId).toBeTruthy();
    expect(m!.media[0]!.size).toBe(fakes.get('WHATSAPP')!.mediaBytes.length);
  });

  it('keeps the account when one webhook carries several numbers', async () => {
    const a1 = await account('WHATSAPP', 'fake', { identifier: `num-${rand(2)}` });
    const a2 = await account('WHATSAPP', 'fake', { identifier: `num-${rand(2)}` });
    const from = phone();
    await deliver(a1, [msg(from, 'to the second number', { account: (await A.get(`/channels/accounts/${a2.id}`)).body.data.identifier })]);
    expect((await q1<{ channel_account_id: string }>(sql`select channel_account_id from conversation where contact_address = ${from}`))!.channel_account_id).toBe(a2.id);
  });

  it('syncs templates and applies template status webhooks', async () => {
    const a = await account('WHATSAPP');
    fakes.get('WHATSAPP')!.templates = [
      { name: `promo_${a.id.slice(0, 4)}`, language: 'en', category: 'MARKETING', status: 'PENDING', components: [{ type: 'BODY', text: 'Hi {{1}}' }], externalId: 'x1' },
      { name: `otp_${a.id.slice(0, 4)}`, language: 'en', category: 'AUTHENTICATION', status: 'APPROVED', components: [{ type: 'BODY', text: 'Code {{1}}' }] },
    ];
    expect((await A.post(`/channels/accounts/${a.id}/sync-templates`)).body.data.synced).toBe(2);
    await deliver(a, [{ kind: 'template', name: `promo_${a.id.slice(0, 4)}`, language: 'en', status: 'APPROVED', category: 'MARKETING' }]);
    const list = (await A.get(`/channels/templates?accountId=${a.id}`)).body.data as { name: string; status: string; category: string }[];
    expect(list.find((x) => x.name.startsWith('promo_'))).toMatchObject({ status: 'APPROVED', category: 'MARKETING' });
    expect((await A.get(`/channels/templates?accountId=${a.id}&status=APPROVED`)).body.data).toHaveLength(2);
    await deliver(a, [{ kind: 'quality', rating: 'YELLOW' }]);
    expect((await A.get(`/channels/accounts/${a.id}`)).body.data.qualityRating).toBe('YELLOW');
    fakes.get('WHATSAPP')!.templates = [];
  });
});

describe('outbound and CHANNEL_SEND_PORT', () => {
  const port = (): ChannelSendPort => app.get(CHANNEL_SEND_PORT);

  it('is bound to the channel send service', () => {
    expect(port()).toBe(send);
  });

  it('enforces the 24-hour session window: free text inside, templates outside', async () => {
    const a = await account('WHATSAPP');
    fakes.get('WHATSAPP')!.templates = [{ name: `hello_${a.id.slice(0, 4)}`, language: 'en', category: 'UTILITY', status: 'APPROVED', components: [{ type: 'BODY', text: 'Hello {{1}}, thanks!' }] }, { name: `draft_${a.id.slice(0, 4)}`, language: 'en', category: 'UTILITY', status: 'PENDING', components: [] }];
    await A.post(`/channels/accounts/${a.id}/sync-templates`);
    const from = phone();
    const ctx = { ...sys, memberId: t.memberId };
    // No inbound yet: free text is not allowed.
    const first = await port().send(ctx, { channel: 'WHATSAPP', purpose: 'service', to: from, text: 'cold hello', channelAccountId: a.id });
    expect(first).toMatchObject({ status: 'BLOCKED', reason: 'OUTSIDE_WINDOW' });
    await deliver(a, [msg(from, 'hi')]);
    const c = await conversationFor(from);
    const inside = await port().send(ctx, { channel: 'WHATSAPP', purpose: 'service', conversationId: c.id, text: 'free text is fine' });
    expect(inside.status).toBe('SENT');
    await exec(sql`update conversation set last_inbound_at = now() - interval '25 hours' where id = ${c.id}`);
    expect(await port().send(ctx, { channel: 'WHATSAPP', purpose: 'service', conversationId: c.id, text: 'too late' })).toMatchObject({ status: 'BLOCKED', reason: 'OUTSIDE_WINDOW' });
    expect(await port().send(ctx, { channel: 'WHATSAPP', purpose: 'service', conversationId: c.id, template: { name: `draft_${a.id.slice(0, 4)}` } })).toMatchObject({ status: 'BLOCKED', reason: 'TEMPLATE_NOT_APPROVED' });
    expect(await port().send(ctx, { channel: 'WHATSAPP', purpose: 'service', conversationId: c.id, template: { name: 'missing' } })).toMatchObject({ status: 'BLOCKED', reason: 'TEMPLATE_NOT_APPROVED' });
    const viaTemplate = await port().send(ctx, { channel: 'WHATSAPP', purpose: 'transactional', conversationId: c.id, template: { name: `hello_${a.id.slice(0, 4)}`, variables: ['Ada'] } });
    expect(viaTemplate.status).toBe('SENT');
    const last = fakes.get('WHATSAPP')!.sent.at(-1)!;
    expect(last.msg.template).toMatchObject({ name: `hello_${a.id.slice(0, 4)}`, language: 'en', variables: ['Ada'] });
    const out = (await messagesOf(c.id)).filter((m) => m.direction === 'OUT');
    expect(out.at(-1)).toMatchObject({ kind: 'TEMPLATE', body: 'Hello Ada, thanks!' });
    // Template to a number we have never spoken to opens a new conversation.
    const cold = phone();
    const opened = await port().send(ctx, { channel: 'WHATSAPP', purpose: 'transactional', to: cold, template: { name: `hello_${a.id.slice(0, 4)}`, variables: ['Bola'] }, channelAccountId: a.id });
    expect(opened.status).toBe('SENT');
    expect((await conversationFor(cold)).assignee_id).toBe(t.memberId);
    fakes.get('WHATSAPP')!.templates = [];
  });

  it('blocks marketing sends until consent is bound, then follows the consent port', async () => {
    const a = await account('SMS');
    const to = phone();
    const ctx = { ...sys, memberId: t.memberId };
    expect(await port().send(ctx, { channel: 'SMS', purpose: 'marketing', to, text: 'Big sale', channelAccountId: a.id })).toMatchObject({ status: 'BLOCKED', reason: 'NO_CONSENT' });
    expect((await port().send(ctx, { channel: 'SMS', purpose: 'transactional', to, text: 'Your OTP is 1234', channelAccountId: a.id })).status).toBe('SENT');
    expect((await port().send(ctx, { channel: 'SMS', purpose: 'service', to, text: 'We got your request', channelAccountId: a.id })).status).toBe('SENT');
    const calls: unknown[] = [];
    const consent: ConsentPort = { canContact: async (_c, i) => { calls.push(i); return { allowed: i.purpose !== 'marketing' || i.address === '+2348000000001', reason: 'DND' }; } };
    (send as unknown as { consent?: ConsentPort }).consent = consent;
    try {
      expect(await port().send(ctx, { channel: 'SMS', purpose: 'marketing', to, text: 'Promo', channelAccountId: a.id })).toMatchObject({ status: 'BLOCKED', reason: 'NO_CONSENT', detail: 'DND' });
      expect((await port().send(ctx, { channel: 'SMS', purpose: 'marketing', to: '+2348000000001', text: 'Promo', channelAccountId: a.id })).status).toBe('SENT');
      expect(calls[0]).toMatchObject({ channel: 'sms', purpose: 'marketing', address: to });
    } finally {
      (send as unknown as { consent?: ConsentPort }).consent = undefined;
    }
  });

  it('returns the first result for a repeated idempotency key', async () => {
    const a = await account('SMS');
    const to = phone();
    const key = `idem-${rand(4)}`;
    const ctx = { ...sys, memberId: t.memberId };
    const r1 = await port().send(ctx, { channel: 'SMS', purpose: 'service', to, text: 'once', channelAccountId: a.id, idempotencyKey: key });
    const r2 = await port().send(ctx, { channel: 'SMS', purpose: 'service', to, text: 'once', channelAccountId: a.id, idempotencyKey: key });
    expect(r1.status).toBe('SENT');
    expect(r2).toEqual(r1);
    expect((await q(sql`select 1 from chat_message m join conversation c on c.id = m.conversation_id where c.contact_address = ${to} and m.direction = 'OUT'`))).toHaveLength(1);
  });

  it('reports provider failures without losing the message', async () => {
    const a = await account('SMS');
    const to = phone();
    fakes.get('SMS')!.failNext = new ChannelSendError('carrier down');
    const r = await port().send({ ...sys, memberId: t.memberId }, { channel: 'SMS', purpose: 'service', to, text: 'will fail', channelAccountId: a.id });
    expect(r).toMatchObject({ status: 'FAILED', reason: 'PROVIDER_ERROR', detail: 'carrier down' });
    const m = await q1<{ status: string; error: string }>(sql`select m.status, m.error from chat_message m join conversation c on c.id = m.conversation_id where c.contact_address = ${to}`);
    expect(m).toMatchObject({ status: 'FAILED', error: 'carrier down' });
  });

  it('validates recipients, content and capabilities', async () => {
    await account('SMS');
    const ctx = { ...sys, memberId: t.memberId };
    expect(await port().send(ctx, { channel: 'SMS', purpose: 'service', text: 'x' })).toMatchObject({ status: 'BLOCKED', reason: 'NO_RECIPIENT' });
    expect(await port().send(ctx, { channel: 'SMS', purpose: 'service', to: 'not a phone', text: 'x' })).toMatchObject({ status: 'BLOCKED', reason: 'INVALID' });
    expect(await port().send(ctx, { channel: 'SMS', purpose: 'service', to: phone() })).toMatchObject({ status: 'BLOCKED', reason: 'INVALID' });
    expect(await port().send(ctx, { channel: 'SMS', purpose: 'service', to: phone(), text: 'x'.repeat(5000) })).toMatchObject({ status: 'BLOCKED', reason: 'INVALID' });
    expect(await port().send(ctx, { channel: 'SMS', purpose: 'service', to: phone(), template: { name: 't' } })).toMatchObject({ status: 'BLOCKED', reason: 'TEMPLATE_NOT_APPROVED' });
    expect(await port().send(ctx, { channel: 'INSTAGRAM', purpose: 'service', to: 'ig-user', text: 'x' })).toMatchObject({ status: 'BLOCKED', reason: 'NO_CHANNEL' });
  });

  it('routes SMS by least cost and falls back to the next provider on failure', async () => {
    const t2 = await signup(app);
    const A2 = api(app, t2.token, t2.slug);
    const log = app.get<LogSmsDriver>(LOG_SMS_DRIVER);
    const mk = (provider: string, priority: number, extra: Record<string, unknown> = {}) => A2.post('/channels/accounts', { kind: 'SMS', provider, name: provider + priority, identifier: `S${priority}`, priority, credentials: {}, ...extra }).then((r) => r.body.data as Account);
    const fakeAcc = await mk('fake', 10);
    const logAcc = await mk('log', 50);
    const ctx = { ...systemContext(t2.tenantId), memberId: t2.memberId };
    fakes.get('SMS')!.reset();
    log.sent.length = 0;
    const to = '+2348031112222';
    // The log driver is free, so it wins despite its worse priority.
    expect((await send.send(ctx, { channel: 'SMS', purpose: 'service', to, text: 'cheap' })).status).toBe('SENT');
    expect(log.sent).toHaveLength(1);
    expect(fakes.get('SMS')!.sent).toHaveLength(0);
    // A pinned account bypasses routing.
    await send.send(ctx, { channel: 'SMS', purpose: 'service', to, text: 'pinned', channelAccountId: fakeAcc.id });
    expect(fakes.get('SMS')!.sent).toHaveLength(1);
    // Failure of the cheapest falls back to the next-cheapest.
    const second = await mk('fake', 20);
    log.sent.length = 0;
    await A2.patch(`/channels/accounts/${logAcc.id}`, { status: 'DISABLED' });
    fakes.get('SMS')!.failNext = new ChannelSendError('first provider down');
    const r = await send.send(ctx, { channel: 'SMS', purpose: 'service', to: '+2348031113333', text: 'fallback' });
    expect(r.status).toBe('SENT');
    expect(fakes.get('SMS')!.sent.at(-1)!.acct.id).toBe(second.id);
    void fakeAcc;
  });

  it('keeps promotional and transactional routes apart', async () => {
    const t2 = await signup(app);
    const A2 = api(app, t2.token, t2.slug);
    const promoOnly = (await A2.post('/channels/accounts', { kind: 'SMS', provider: 'fake', name: 'promo', identifier: 'PROMO', config: { routes: ['PROMOTIONAL'] } })).body.data as Account;
    const ctx = { ...systemContext(t2.tenantId), memberId: t2.memberId };
    expect(await send.send(ctx, { channel: 'SMS', purpose: 'transactional', to: phone(), text: 'otp' })).toMatchObject({ status: 'BLOCKED', reason: 'NO_CHANNEL' });
    const txn = (await A2.post('/channels/accounts', { kind: 'SMS', provider: 'fake', name: 'txn', identifier: 'TXN', config: { routes: ['TRANSACTIONAL'] } })).body.data as Account;
    fakes.get('SMS')!.reset();
    await send.send(ctx, { channel: 'SMS', purpose: 'transactional', to: phone(), text: 'otp' });
    expect(fakes.get('SMS')!.sent.at(-1)!.acct.id).toBe(txn.id);
    expect(fakes.get('SMS')!.sent.at(-1)!.msg.route).toBe('TRANSACTIONAL');
    void promoOnly;
  });

  it('estimates cost per country before sending', async () => {
    await account('SMS');
    const r = await A.post('/channels/estimate', { channel: 'SMS', recipients: [phone(), phone(), '+254712345678'], text: 'x'.repeat(200) });
    expect(r.status).toBe(201);
    expect(r.body.data.messages).toBe(3);
    expect(r.body.data.byCountry.NG.messages).toBe(2);
    expect(r.body.data.byCountry.KE.messages).toBe(1);
    // fake driver: NG 1000 micros/segment, others 5000; 200 chars = 2 segments
    expect(r.body.data.total.micros).toBe(2 * 2 * 1000 + 2 * 5000);
    const byCount = await A.post('/channels/estimate', { channel: 'SMS', countries: { NG: 10 }, text: 'hi' });
    expect(byCount.body.data.total.micros).toBe(10_000);
  });

  it('sends through the REST endpoint and returns 422 with the reason when blocked', async () => {
    const a = await account('SMS');
    const ok = await A.post('/channels/send', { channel: 'SMS', purpose: 'service', to: phone(), text: 'hello', channelAccountId: a.id });
    expect(ok.status).toBe(201);
    expect(ok.body.data.status).toBe('SENT');
    const blocked = await A.post('/channels/send', { channel: 'SMS', purpose: 'marketing', to: phone(), text: 'promo', channelAccountId: a.id });
    expect(blocked.status).toBe(422);
    expect(blocked.body.errors[0].field).toBe('NO_CONSENT');
  });
});

describe('routing', () => {
  async function agent(presence: 'ONLINE' | 'OFFLINE' = 'ONLINE', skills: string[] = [], capacity?: Record<string, number>) {
    const m = await addMember(app, t, { role: 'Member' });
    const r = await A.patch(`/routing/agents/${m.memberId}`, { presence, skills, ...(capacity ? { capacity } : {}) });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return m;
  }
  const queue = async (over: Record<string, unknown>) => {
    const r = await A.post('/routing/queues', { name: `Q ${rand(2)}`, ...over });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.data as { id: string };
  };

  it('auto-assigns to the least loaded online agent in a PUSH queue and queues the rest', async () => {
    const a = await account('SMS');
    const ag1 = await agent('ONLINE', [], { SMS: 1 });
    const ag2 = await agent('ONLINE', [], { SMS: 1 });
    const off = await agent('OFFLINE');
    const qu = await queue({ channels: ['SMS'], memberIds: [ag1.memberId, ag2.memberId, off.memberId], isDefault: false });
    await A.patch(`/channels/accounts/${a.id}`, { status: 'ACTIVE' });
    // Make this the queue SMS conversations land in: clear other SMS-specific queues from earlier tests.
    await exec(sql`delete from routing_queue where id <> ${qu.id} and channels ? 'SMS'`);
    const froms = [phone(), phone(), phone()];
    for (const f of froms) await deliver(a, [msg(f, 'help')]);
    const cs = await Promise.all(froms.map(conversationFor));
    const assigned = cs.filter((c) => c.assignee_id);
    expect(assigned.map((c) => c.assignee_id).sort()).toEqual([ag1.memberId, ag2.memberId].sort());
    expect(assigned.every((c) => c.handled_by === 'HUMAN')).toBe(true);
    const waiting = cs.find((c) => !c.assignee_id)!;
    expect(waiting.queue_id).toBe(qu.id);
    const ev = await q(sql`select 1 from outbox_event where type = 'conversation.assigned' and payload->>'queueId' = ${qu.id}`);
    expect(ev.length).toBeGreaterThanOrEqual(2);
    // Closing a conversation frees a unit and the waiting one is pushed out.
    await A.post(`/inbox/conversations/${assigned[0]!.id}/status`, { status: 'DONE' });
    expect((await conversationFor(froms[cs.indexOf(waiting)]!)).assignee_id).toBe(assigned[0]!.assignee_id);
  });

  it('drains waiting conversations when an agent comes online', async () => {
    const a = await account('WEBCHAT');
    const ag = await agent('OFFLINE');
    const qu = await queue({ channels: ['WEBCHAT'], memberIds: [ag.memberId] });
    await exec(sql`delete from routing_queue where id <> ${qu.id} and channels ? 'WEBCHAT'`);
    const from = `visitor-${rand(3)}`;
    await deliver(a, [msg(from, 'anyone there?')]);
    const waiting = await conversationFor(from);
    expect(waiting.assignee_id).toBeNull();
    expect(waiting.queue_id).toBe(qu.id);
    await A.patch(`/routing/agents/${ag.memberId}`, { presence: 'ONLINE' });
    expect((await conversationFor(from)).assignee_id).toBe(ag.memberId);
  });

  it('matches skills: a conversation needing Hausa only goes to a Hausa speaker', async () => {
    const a = await account('TELEGRAM');
    const en = await agent('ONLINE', ['en']);
    const ha = await agent('ONLINE', ['en', 'ha']);
    const qu = await queue({ channels: ['TELEGRAM'], memberIds: [en.memberId, ha.memberId] });
    await exec(sql`delete from routing_queue where id <> ${qu.id} and channels ? 'TELEGRAM'`);
    const from = `tg-${rand(3)}`;
    await exec(sql`insert into conversation (tenant_id, subject, channel, channel_account_id, contact_address, external_key, language) values (${t.tenantId}, 'ha', 'TELEGRAM', ${a.id}, ${from}, ${from}, 'ha')`);
    const c = await conversationFor(from);
    const res = await routing.route(sys, c.id);
    expect(res.assigneeId).toBe(ha.memberId);
    // Queue-level required skills.
    const q2 = await queue({ channels: ['MESSENGER'], requiredSkills: ['loans'], memberIds: [en.memberId, ha.memberId] });
    const a2 = await account('MESSENGER');
    await exec(sql`delete from routing_queue where id <> ${q2.id} and channels ? 'MESSENGER'`);
    const from2 = `psid-${rand(3)}`;
    await deliver(a2, [msg(from2, 'loan?')]);
    expect((await conversationFor(from2)).assignee_id).toBeNull();
    await A.patch(`/routing/agents/${en.memberId}`, { skills: ['en', 'loans'] });
    expect((await conversationFor(from2)).assignee_id).toBeNull(); // updating skills alone does not push
    await A.patch(`/routing/agents/${en.memberId}`, { presence: 'ONLINE' });
    expect((await conversationFor(from2)).assignee_id).toBe(en.memberId);
  });

  it('lets agents pull in PULL queues, within capacity', async () => {
    const a = await account('INSTAGRAM');
    const m = await addMember(app, t, { role: 'Member' });
    const mine = api(app, m.token, t.slug);
    const qu = await queue({ channels: ['INSTAGRAM'], mode: 'PULL', memberIds: [m.memberId] });
    await exec(sql`delete from routing_queue where id <> ${qu.id} and channels ? 'INSTAGRAM'`);
    await A.patch(`/routing/agents/${m.memberId}`, { presence: 'ONLINE', capacity: { INSTAGRAM: 1 } });
    const f1 = `ig-${rand(3)}`;
    const f2 = `ig-${rand(3)}`;
    await deliver(a, [msg(f1, 'one')]);
    await new Promise((r) => setTimeout(r, 20));
    await deliver(a, [msg(f2, 'two')]);
    expect((await conversationFor(f1)).assignee_id).toBeNull();
    const pulled = await mine.post('/routing/pull');
    expect(pulled.status).toBe(201);
    expect(pulled.body.data.contactAddress).toBe(f1); // oldest first
    expect((await mine.post('/routing/pull')).body.data).toBeNull(); // at capacity
    const away = await mine.patch(`/routing/agents/${m.memberId}`, { presence: 'AWAY' });
    expect(away.status).toBe(200);
    expect((await mine.post('/routing/pull')).status).toBe(400);
  });

  it('overflows to another queue after the wait limit', async () => {
    const a = await account('SMS');
    const ag = await agent('ONLINE');
    const overflow = await queue({ name: 'Overflow', memberIds: [ag.memberId] });
    const main = await queue({ channels: ['SMS'], memberIds: [], overflowQueueId: overflow.id, overflowAfterMinutes: 5 });
    await exec(sql`delete from routing_queue where id not in (${main.id}, ${overflow.id}) and channels ? 'SMS'`);
    const from = phone();
    await deliver(a, [msg(from, 'stuck')]);
    const c = await conversationFor(from);
    expect(c.queue_id).toBe(main.id);
    expect(c.assignee_id).toBeNull();
    expect(await routing.overflow(sys)).toBe(0);
    await exec(sql`update conversation set queued_at = now() - interval '10 minutes' where id = ${c.id}`);
    expect(await routing.overflow(sys)).toBeGreaterThanOrEqual(1);
    const after = await conversationFor(from);
    expect(after.queue_id).toBe(overflow.id);
    expect(after.assignee_id).toBe(ag.memberId);
  });

  it('validates queues and restricts configuration to ROUTING_MANAGE', async () => {
    const m = await addMember(app, t, { role: 'Member' });
    const mine = api(app, m.token, t.slug);
    expect((await mine.post('/routing/queues', { name: 'nope' })).status).toBe(403);
    expect((await mine.patch(`/routing/agents/${t.memberId}`, { presence: 'ONLINE' })).status).toBe(403);
    expect((await mine.patch(`/routing/agents/${m.memberId}`, { skills: ['x'] })).status).toBe(403);
    expect((await mine.patch(`/routing/agents/${m.memberId}`, { presence: 'ONLINE' })).status).toBe(200);
    const qu = await queue({});
    expect((await A.patch(`/routing/queues/${qu.id}`, { overflowQueueId: qu.id })).status).toBe(400);
    expect((await A.post('/routing/queues', { name: '' })).status).toBe(400);
    expect((await A.delete(`/routing/queues/${qu.id}`)).status).toBe(204);
    expect((await A.get('/routing/agents')).body.data.some((x: { memberId: string; presence: string }) => x.memberId === m.memberId && x.presence === 'ONLINE')).toBe(true);
    expect((await mine.get('/routing/me')).body.data.presence).toBe('ONLINE');
  });
});

describe('SLAs, snooze and housekeeping', () => {
  beforeAll(resetRouting);
  it('raises a first-response breach once, notifies the assignee, and resets when answered', async () => {
    const a = await account('SMS');
    const ag = await addMember(app, t, { role: 'Member' });
    await A.patch(`/routing/agents/${ag.memberId}`, { presence: 'ONLINE' });
    // SLA timers count business hours (BUSINESS_HOURS_PORT); pin an always-open default so the result doesn't depend on when the suite runs.
    const allDay = [['00:00', '24:00']];
    expect((await A.post('/business-hours/calendars', { name: 'Always open (SLA test)', timeZone: 'Africa/Lagos', holidaySetId: null, isDefault: true,
      weekly: { sun: allDay, mon: allDay, tue: allDay, wed: allDay, thu: allDay, fri: allDay, sat: allDay } })).status).toBe(201);
    const qu = (await A.post('/routing/queues', { name: 'SLA', channels: ['SMS'], memberIds: [ag.memberId], firstResponseMinutes: 15, nextResponseMinutes: 30 })).body.data as { id: string };
    await exec(sql`delete from routing_queue where id <> ${qu.id} and channels ? 'SMS'`);
    const from = phone();
    const before = Date.now();
    await deliver(a, [msg(from, 'urgent')]);
    const c = await conversationFor(from);
    const due = await q1<{ first_response_due_at: string }>(sql`select first_response_due_at from conversation where id = ${c.id}`);
    const dueMs = new Date(due!.first_response_due_at.replace(' ', 'T') + (due!.first_response_due_at.endsWith('+00') ? ':00' : '')).getTime();
    expect(dueMs - before).toBeGreaterThan(14 * 60_000);
    expect(dueMs - before).toBeLessThan(16 * 60_000);
    expect(await tick.raiseBreaches(t.tenantId)).toBe(0);
    await exec(sql`update conversation set first_response_due_at = now() - interval '1 minute' where id = ${c.id}`);
    expect(await tick.raiseBreaches(t.tenantId)).toBe(1);
    expect(await tick.raiseBreaches(t.tenantId)).toBe(0);
    const ev = await q<{ payload: { kind: string; assigneeId: string } }>(sql`select payload from outbox_event where type = 'conversation.sla_breached' and record_id = ${c.id}`);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.payload).toMatchObject({ kind: 'first', assigneeId: ag.memberId });
    const notes = await q(sql`select 1 from notification where member_id = ${ag.memberId} and type = 'conversation.sla_breached'`);
    expect(notes).toHaveLength(1);
    // The agent answers: the breach flag clears and the next-response timer starts on the next inbound.
    const agentCtx = { ...systemContext(t.tenantId), memberId: ag.memberId };
    expect((await send.send(agentCtx, { channel: 'SMS', purpose: 'service', conversationId: c.id, text: 'on it' })).status).toBe('SENT');
    const answered = await q1<{ sla_breached: boolean; first_responded_at: string | null }>(sql`select sla_breached, first_responded_at from conversation where id = ${c.id}`);
    expect(answered).toMatchObject({ sla_breached: false });
    expect(answered!.first_responded_at).not.toBeNull();
    await deliver(a, [msg(from, 'still waiting')]);
    const next = await q1<{ next_response_due_at: string | null }>(sql`select next_response_due_at from conversation where id = ${c.id}`);
    expect(next!.next_response_due_at).not.toBeNull();
    await exec(sql`update conversation set next_response_due_at = now() - interval '1 minute' where id = ${c.id}`);
    expect(await tick.raiseBreaches(t.tenantId)).toBe(1);
    expect((await q(sql`select payload from outbox_event where type = 'conversation.sla_breached' and record_id = ${c.id}`)).length).toBe(2);
  });

  it('wakes snoozed conversations whose time has come', async () => {
    const a = await account('SMS');
    const from = phone();
    await deliver(a, [msg(from, 'later')]);
    const c = await conversationFor(from);
    expect((await A.post(`/inbox/conversations/${c.id}/status`, { status: 'SNOOZED' })).status).toBe(400);
    expect((await A.post(`/inbox/conversations/${c.id}/status`, { status: 'SNOOZED', snoozeUntil: new Date(Date.now() - 1000).toISOString() })).status).toBe(400);
    const r = await A.post(`/inbox/conversations/${c.id}/status`, { status: 'SNOOZED', snoozeUntil: new Date(Date.now() + 3600_000).toISOString() });
    expect(r.body.data.status).toBe('SNOOZED');
    expect(await tick.wakeSnoozed(t.tenantId)).toBe(0);
    await exec(sql`update conversation set snoozed_until = now() - interval '1 second' where id = ${c.id}`);
    expect(await tick.wakeSnoozed(t.tenantId)).toBe(1);
    expect((await conversationFor(from)).status).toBe('OPEN');
  });

  it('the tick runs for every tenant without throwing', async () => {
    const r = await tick.runAll();
    expect(r).toEqual({ woken: expect.any(Number), breaches: expect.any(Number), overflowed: expect.any(Number), assigned: expect.any(Number) });
  });

  it('uses the BUSINESS_HOURS_PORT when it is bound', async () => {
    const svc = app.get(ConversationsService) as unknown as { hours?: { addBusinessTime: (...a: unknown[]) => Promise<Date> } };
    const saved = svc.hours;
    const calls: unknown[][] = [];
    svc.hours = { addBusinessTime: async (...a: unknown[]) => { calls.push(a); return new Date('2030-01-01T00:00:00Z'); } };
    try {
      const a = await account('SMS');
      const qu = (await A.post('/routing/queues', { name: 'BH', channels: ['SMS'], firstResponseMinutes: 60, businessCalendarId: '00000000-0000-4000-8000-0000000000aa' })).body.data as { id: string };
      await exec(sql`delete from routing_queue where id <> ${qu.id} and channels ? 'SMS'`);
      const from = phone();
      await deliver(a, [msg(from, 'hello')]);
      expect(calls.length).toBeGreaterThan(0);
      expect(calls[0]![2]).toBe(60);
      expect(calls[0]![3]).toBe('00000000-0000-4000-8000-0000000000aa');
      const c = await q1<{ first_response_due_at: string }>(sql`select first_response_due_at from conversation where contact_address = ${from}`);
      expect(c!.first_response_due_at).toContain('2030-01-01');
    } finally {
      svc.hours = saved;
    }
  });
});

describe('inbox actions', () => {
  beforeAll(resetRouting);
  it('replies through the API, assigns the replier, and rejects blocked sends', async () => {
    const a = await account('WHATSAPP');
    const from = phone();
    await deliver(a, [msg(from, 'hi')]);
    const c = await conversationFor(from);
    const r = await A.post(`/inbox/conversations/${c.id}/reply`, { text: 'Hello from an agent' });
    expect(r.status).toBe(201);
    expect(r.body.data.status).toBe('SENT');
    expect((await conversationFor(from)).assignee_id).toBe(t.memberId);
    expect((await conversationFor(from)).unread_count).toBe(0);
    await exec(sql`update conversation set last_inbound_at = now() - interval '2 days' where id = ${c.id}`);
    const blocked = await A.post(`/inbox/conversations/${c.id}/reply`, { text: 'too late' });
    expect(blocked.status).toBe(422);
    expect(blocked.body.errors[0].field).toBe('OUTSIDE_WINDOW');
    const detail = (await A.get(`/inbox/conversations/${c.id}`)).body.data;
    expect(detail.windowOpen).toBe(false);
    expect(detail.assigneeId).toBe(t.memberId);
  });

  it('sends interactive buttons and files', async () => {
    const a = await account('WHATSAPP');
    const from = phone();
    await deliver(a, [msg(from, 'hi')]);
    const c = await conversationFor(from);
    const r = await A.post(`/inbox/conversations/${c.id}/reply`, { interactive: { type: 'buttons', body: 'Choose', buttons: [{ id: 'a', title: 'Alpha' }, { id: 'b', title: 'Beta' }] } });
    expect(r.status).toBe(201);
    expect(fakes.get('WHATSAPP')!.sent.at(-1)!.msg.interactive).toMatchObject({ type: 'buttons' });
    const up = await app.get(FilesService).upload({ ...sys, memberId: t.memberId }, { name: 'quote.pdf', mimeType: 'application/pdf', data: Buffer.from('%PDF-1.4') });
    const withFile = await A.post(`/inbox/conversations/${c.id}/reply`, { text: 'Here is your quote', fileIds: [up.id] });
    expect(withFile.status).toBe(201);
    const media = fakes.get('WHATSAPP')!.sent.at(-1)!.msg.media![0]!;
    expect(media).toMatchObject({ mimeType: 'application/pdf', filename: 'quote.pdf', caption: 'Here is your quote' });
    expect(media.url).toContain('/files/download/');
  });

  it('keeps internal notes internal, mentions teammates, and lists the mentions filter', async () => {
    const a = await account('SMS');
    const from = phone();
    await deliver(a, [msg(from, 'hi')]);
    const c = await conversationFor(from);
    const mate = await addMember(app, t, { role: 'Member' });
    const n = await A.post(`/inbox/conversations/${c.id}/notes`, { text: 'Check the KYC docs', mentions: [mate.memberId, '00000000-0000-4000-8000-000000000000'] });
    expect(n.status).toBe(201);
    expect(n.body.data).toMatchObject({ direction: 'INTERNAL', kind: 'NOTE', mentions: [mate.memberId] });
    expect(fakes.get('SMS')!.sent.some((s) => s.msg.text === 'Check the KYC docs')).toBe(false);
    expect((await q(sql`select 1 from notification where member_id = ${mate.memberId} and type = 'conversation.mention'`))).toHaveLength(1);
    const mine = api(app, mate.token, t.slug);
    const mentioned = (await mine.get('/inbox/conversations?filter=mentions')).body.data as { id: string }[];
    expect(mentioned.map((x) => x.id)).toContain(c.id);
    expect((await A.get('/inbox/conversations?filter=mentions')).body.data.map((x: { id: string }) => x.id)).not.toContain(c.id);
  });

  it('filters: mine, unassigned, status, channel, search', async () => {
    const a = await account('TELEGRAM');
    const from = `tg-${rand(4)}`;
    await deliver(a, [msg(from, 'distinctive-needle-phrase')]);
    const c = await conversationFor(from);
    const ids = async (qs: string) => ((await A.get(`/inbox/conversations?${qs}`)).body.data as { id: string }[]).map((x) => x.id);
    expect(await ids('filter=unassigned&channel=TELEGRAM')).toContain(c.id);
    expect(await ids('filter=mine&channel=TELEGRAM')).not.toContain(c.id);
    expect(await ids('q=distinctive-needle')).toEqual([c.id]);
    expect(await ids('status=DONE&q=distinctive-needle')).toEqual([]);
    await A.post(`/inbox/conversations/${c.id}/assign`, { memberId: t.memberId });
    expect(await ids('filter=mine&channel=TELEGRAM')).toContain(c.id);
    expect(await ids('filter=unassigned&q=distinctive-needle')).toEqual([]);
    const page = (await A.get('/inbox/conversations?limit=1')).body;
    expect(page.data).toHaveLength(1);
    expect(page.pageInfo.hasNextPage).toBe(true);
    const next = (await A.get(`/inbox/conversations?limit=1&cursor=${page.pageInfo.endCursor}`)).body;
    expect(next.data[0].id).not.toBe(page.data[0].id);
  });

  it('transfers to an agent or a queue and supports bulk actions', async () => {
    const a = await account('TELEGRAM');
    const mate = await addMember(app, t, { role: 'Member' });
    const qu = (await A.post('/routing/queues', { name: 'Transfer target', mode: 'PULL' })).body.data as { id: string };
    const froms = [`tg-${rand(3)}`, `tg-${rand(3)}`, `tg-${rand(3)}`];
    for (const f of froms) await deliver(a, [msg(f, 'x')]);
    const cs = await Promise.all(froms.map(conversationFor));
    const toAgent = await A.post(`/inbox/conversations/${cs[0]!.id}/assign`, { memberId: mate.memberId });
    expect(toAgent.body.data).toMatchObject({ assigneeId: mate.memberId, handledBy: 'HUMAN' });
    const toQueue = await A.post(`/inbox/conversations/${cs[1]!.id}/assign`, { queueId: qu.id });
    expect(toQueue.body.data).toMatchObject({ assigneeId: null, queueId: qu.id });
    expect((await A.post(`/inbox/conversations/${cs[1]!.id}/assign`, { memberId: '00000000-0000-4000-8000-000000000000' })).status).toBe(400);
    const bulk = await A.post('/inbox/bulk', { ids: cs.map((c) => c.id), action: 'priority', priority: 'URGENT' });
    expect(bulk.body.data.succeeded).toBe(3);
    const done = await A.post('/inbox/bulk', { ids: [cs[0]!.id, '00000000-0000-4000-8000-000000000000'], action: 'status', status: 'DONE' });
    expect(done.body.data.results.map((r: { ok: boolean }) => r.ok)).toEqual([true, false]);
    expect((await conversationFor(froms[0]!)).status).toBe('DONE');
    const assignBulk = await A.post('/inbox/bulk', { ids: [cs[2]!.id], action: 'assign', memberId: t.memberId });
    expect(assignBulk.body.data.succeeded).toBe(1);
  });

  it('renders canned responses with contact and agent variables', async () => {
    const a = await account('SMS');
    const local = `0802${Math.floor(1_000_000 + Math.random() * 8_999_999)}`;
    await A.post('/records/person', { name: { firstName: 'Tunde', lastName: 'B' }, phones: { primaryPhoneNumber: local, primaryPhoneCallingCode: '+234', additionalPhones: [] }, city: 'Ibadan' });
    const from = `+234${local.slice(1)}`;
    await deliver(a, [msg(from, 'hi')]);
    const c = await conversationFor(from);
    const canned = await A.post('/inbox/canned', { name: 'Greeting', shortcut: 'hi', body: 'Hello {{contact.firstName}} from {{contact.city}}, this is {{agent.firstName}}. {{unknown.var}}', shared: true });
    expect(canned.status).toBe(201);
    const priv = await A.post('/inbox/canned', { name: 'Private', body: 'only me', shared: false });
    const rendered = await A.post(`/inbox/conversations/${c.id}/render`, { cannedId: canned.body.data.id });
    expect(rendered.body.data.text).toMatch(/^Hello Tunde from Ibadan, this is \w+\. $/);
    const mate = await addMember(app, t, { role: 'Member' });
    const mateList = (await api(app, mate.token, t.slug).get('/inbox/canned')).body.data as { id: string }[];
    expect(mateList.map((x) => x.id)).toContain(canned.body.data.id);
    expect(mateList.map((x) => x.id)).not.toContain(priv.body.data.id);
    expect((await api(app, mate.token, t.slug).delete(`/inbox/canned/${priv.body.data.id}`)).status).toBe(404);
    const edited = await A.patch(`/inbox/canned/${canned.body.data.id}`, { body: 'Hi {{contact.name}}' });
    expect(edited.body.data.body).toBe('Hi {{contact.name}}');
    expect((await A.delete(`/inbox/canned/${canned.body.data.id}`)).status).toBe(204);
    expect((await A.post('/inbox/canned', { name: 'x', shortcut: 'bad shortcut!', body: 'y' })).status).toBe(400);
  });

  it('links and creates contacts and shows the contact panel', async () => {
    const a = await account('SMS');
    const from = phone();
    await deliver(a, [msg(from, 'new here')]);
    const c = await conversationFor(from);
    const made = await A.post(`/inbox/conversations/${c.id}/create-contact`, { firstName: 'Seun', lastName: 'Ojo' });
    expect(made.status).toBe(201);
    const person = (await A.get(`/records/person/${made.body.data.personId}`)).body.data;
    expect(person.name).toMatchObject({ firstName: 'Seun' });
    expect(person.phones.primaryPhoneNumber).toBe(from);
    expect((await A.post(`/inbox/conversations/${c.id}/create-contact`, { firstName: 'Again' })).status).toBe(400);
    const panel = (await A.get(`/inbox/conversations/${c.id}/panel`)).body.data;
    expect(panel.person).toMatchObject({ firstName: 'Seun', lastName: 'Ojo' });
    const other = await A.post('/records/person', { name: { firstName: 'Linkee', lastName: 'X' } });
    const from2 = phone();
    await deliver(a, [msg(from2, 'hello')]);
    const c2 = await conversationFor(from2);
    const linked = await A.post(`/inbox/conversations/${c2.id}/contact`, { personId: other.body.data.id });
    expect(linked.body.data.personId).toBe(other.body.data.id);
    expect((await A.post(`/inbox/conversations/${c2.id}/contact`, { personId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
  });

  it('tracks who is viewing or typing for collision detection', async () => {
    const a = await account('SMS');
    const from = phone();
    await deliver(a, [msg(from, 'hi')]);
    const c = await conversationFor(from);
    const mate = await addMember(app, t, { role: 'Member' });
    const mine = api(app, mate.token, t.slug);
    expect((await A.post(`/inbox/conversations/${c.id}/presence`, { state: 'viewing' })).body.data.viewers).toEqual([]);
    const seen = (await mine.post(`/inbox/conversations/${c.id}/presence`, { state: 'viewing' })).body.data.viewers;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ memberId: t.memberId, state: 'viewing' });
    await A.post(`/inbox/conversations/${c.id}/presence`, { state: 'typing' });
    expect((await mine.post(`/inbox/conversations/${c.id}/presence`, { state: 'viewing' })).body.data.viewers[0].state).toBe('typing');
    await A.post(`/inbox/conversations/${c.id}/presence`, { state: 'left' });
    expect((await mine.post(`/inbox/conversations/${c.id}/presence`, { state: 'viewing' })).body.data.viewers).toEqual([]);
    expect((await A.post(`/inbox/conversations/${c.id}/presence`, { state: 'dancing' })).status).toBe(400);
  });

  it('pushes inbox events to subscribers, filtered by tenant', async () => {
    const hub = app.get(InboxEvents);
    const got: { type: string; conversationId: string }[] = [];
    const other: string[] = [];
    const off = await hub.subscribe(t.tenantId, '*', (e) => got.push(e));
    const offOther = await hub.subscribe('00000000-0000-4000-8000-0000000000aa', '*', (e) => other.push(e.type));
    const a = await account('SMS');
    await deliver(a, [msg(phone(), 'realtime please')]);
    for (let i = 0; i < 30 && !got.some((e) => e.type === 'message'); i++) await new Promise((r) => setTimeout(r, 100));
    off(); offOther();
    expect(got.some((e) => e.type === 'message')).toBe(true);
    expect(other).toEqual([]);
  });

  it('serves the SSE endpoint with query-string auth and rejects it without a token', async () => {
    const server = app.getHttpServer().listen(0);
    const port = (server.address() as { port: number }).port;
    const open = (qs: string) => new Promise<{ status: number; type: string; first: string }>((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port, path: '/api/v1/inbox/events/stream' + qs }, (res) => {
        res.once('data', (chunk: Buffer) => { resolve({ status: res.statusCode ?? 0, type: String(res.headers['content-type']), first: chunk.toString() }); req.destroy(); });
        if ((res.statusCode ?? 0) >= 400) { res.resume(); resolve({ status: res.statusCode ?? 0, type: String(res.headers['content-type']), first: '' }); req.destroy(); }
      });
      req.on('error', (e) => { if ((e as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(e); });
    });
    try {
      const ok = await open('?access_token=' + t.token + '&tenant=' + t.slug);
      expect(ok.status).toBe(200);
      expect(ok.type).toContain('text/event-stream');
      expect(ok.first).toContain(': connected');
      expect((await open('')).status).toBe(401);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});

describe('chatbots', () => {
  async function bot(flow: object, over: Record<string, unknown> = {}) {
    const r = await A.post('/chatbots', { name: `Bot ${rand(2)}`, flow, ...over });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.data as { id: string };
  }
  const live = async (id: string) => A.patch(`/chatbots/${id}`, { status: 'LIVE' });
  const textsOut = async (convId: string) => (await messagesOf(convId)).filter((m) => m.direction === 'OUT').map((m) => m.body);

  it('simulates a flow for the builder and refuses to publish a broken one', async () => {
    const flow = { start: 'a', nodes: [{ id: 'a', type: 'question', text: 'Name?', variable: 'name', next: 'b' }, { id: 'b', type: 'message', text: 'Hi {{vars.name}}', next: 'c' }, { id: 'c', type: 'end' }] };
    const b = await bot(flow);
    const sim = (await A.post(`/chatbots/${b.id}/simulate`, { inputs: ['Ada'] })).body.data;
    expect(sim.turns[0].outputs).toEqual([{ kind: 'text', text: 'Name?' }]);
    expect(sim.turns[1].outputs).toEqual([{ kind: 'text', text: 'Hi Ada' }, { kind: 'end' }]);
    expect(sim.status).toBe('DONE');
    const broken = await bot({ start: 'a', nodes: [{ id: 'a', type: 'message', text: 'x', next: 'zzz' }] });
    expect((await live(broken.id)).status).toBe(422);
    expect((await A.get(`/chatbots/${broken.id}`)).body.data.problems).toHaveLength(1);
    expect((await A.post('/chatbots', { name: 'bad', flow: { start: 'a', nodes: [{ id: 'a', type: 'nonsense' }] } })).status).toBe(400);
    const m = await addMember(app, t, { role: 'Member' });
    expect((await api(app, m.token, t.slug).post('/chatbots', { name: 'x' })).status).toBe(403);
  });

  it('runs a live bot: asks, validates, branches, then hands off with context and routes to a human', async () => {
    const a = await account('WHATSAPP');
    const ag = await addMember(app, t, { role: 'Member' });
    await A.patch(`/routing/agents/${ag.memberId}`, { presence: 'ONLINE' });
    const human = (await A.post('/routing/queues', { name: 'Humans', channels: ['WHATSAPP'], memberIds: [ag.memberId] })).body.data as { id: string };
    await exec(sql`delete from routing_queue where id <> ${human.id} and channels ? 'WHATSAPP'`);
    await exec(sql`update chatbot set status = 'OFF' where channels ? 'WHATSAPP'`);
    const b = await bot({
      start: 'hi',
      nodes: [
        { id: 'hi', type: 'message', text: 'Welcome to Kasuwa Bank', next: 'email' },
        { id: 'email', type: 'question', text: 'What is your email?', variable: 'email', validate: 'email', retryText: 'Please send a valid email', next: 'menu' },
        { id: 'menu', type: 'buttons', text: 'How can we help?', variable: 'topic', buttons: [{ id: 'loan', title: 'Loans', next: 'prio' }, { id: 'faq', title: 'FAQ', next: 'bye' }] },
        { id: 'prio', type: 'set_field', target: 'conversation', field: 'priority', value: 'HIGH', next: 'hand' },
        { id: 'hand', type: 'handoff', text: 'Let me get a person for {{vars.topic}}', note: 'wants a loan' },
        { id: 'bye', type: 'end', text: 'Bye' },
      ],
    }, { channels: ['WHATSAPP'], handoffQueueId: human.id });
    expect((await live(b.id)).status).toBe(200);
    const from = phone();
    await deliver(a, [msg(from, 'hello')]);
    const c = await conversationFor(from);
    expect(c.handled_by).toBe('BOT');
    expect(c.assignee_id).toBeNull();
    expect(await textsOut(c.id)).toEqual(['Welcome to Kasuwa Bank', 'What is your email?']);
    await deliver(a, [msg(from, 'nope')]);
    expect((await textsOut(c.id)).at(-1)).toBe('Please send a valid email');
    await deliver(a, [msg(from, 'ada@example.com')]);
    const sent = fakes.get('WHATSAPP')!.sent.at(-1)!.msg;
    expect(sent.interactive).toMatchObject({ type: 'buttons', body: 'How can we help?', buttons: [{ id: 'loan', title: 'Loans' }, { id: 'faq', title: 'FAQ' }] });
    await deliver(a, [msg(from, 'Loans', { reply: { id: 'loan', title: 'Loans' } })]);
    const after = await conversationFor(from);
    expect(after.assignee_id).toBe(ag.memberId);
    expect(after.handled_by).toBe('HUMAN');
    expect((await q1<{ priority: string }>(sql`select priority from conversation where id = ${c.id}`))!.priority).toBe('HIGH');
    expect((await textsOut(c.id)).at(-1)).toBe('Let me get a person for Loans');
    const note = (await messagesOf(c.id)).find((m) => m.direction === 'INTERNAL')!;
    expect(note.body).toContain('wants a loan');
    expect(note.body).toContain('email: ada@example.com');
    expect(note.body).toContain('Contact: ada@example.com');
    expect((await q1<{ status: string }>(sql`select status from chatbot_session where conversation_id = ${c.id}`))!.status).toBe('HANDED_OFF');
    // After the handoff the bot stays out of it.
    const botTexts = (await textsOut(c.id)).length;
    await deliver(a, [msg(from, 'thanks')]);
    expect((await textsOut(c.id)).length).toBe(botTexts);
    expect(note.sender_type).toBe('BOT');
  });

  it('falls back to numbered options when the channel has no buttons, and accepts the number', async () => {
    const a = await account('SMS', 'log', { credentials: {} });
    await exec(sql`update chatbot set status = 'OFF' where channels ? 'SMS'`);
    const b = await bot({ start: 'm', nodes: [{ id: 'm', type: 'buttons', text: 'Pick one', buttons: [{ id: 'a', title: 'Alpha', next: 'x' }, { id: 'b', title: 'Beta', next: 'y' }] }, { id: 'x', type: 'end', text: 'Chose alpha' }, { id: 'y', type: 'end', text: 'Chose beta' }] }, { channels: ['SMS'], channelAccountIds: [a.id] });
    await live(b.id);
    const from = phone();
    await inbound.ingest(sys, a.id, msg(from, 'start'));
    const c = await conversationFor(from);
    expect((await textsOut(c.id))[0]).toBe('Pick one\n1. Alpha\n2. Beta');
    await inbound.ingest(sys, a.id, msg(from, '2'));
    expect((await textsOut(c.id)).at(-1)).toBe('Chose beta');
    expect((await q1<{ status: string }>(sql`select status from chatbot_session where conversation_id = ${c.id}`))!.status).toBe('DONE');
  });

  it('answers with the S7 gateway or the answer-bot port and degrades to a handoff when there is no answer', async () => {
    const a = await account('TELEGRAM');
    await exec(sql`update chatbot set status = 'OFF' where channels ? 'TELEGRAM'`);
    const b = await bot({ start: 'ai', nodes: [{ id: 'ai', type: 'ai_answer', text: 'Ask away', maxTurns: 2, noAnswerNext: 'h', next: 'h' }, { id: 'h', type: 'handoff', text: 'Passing you on' }] }, { channels: ['TELEGRAM'] });
    await live(b.id);
    const svc = app.get(ChatbotsService) as unknown as { answerBot?: unknown };
    const saved = svc.answerBot;
    svc.answerBot = { answer: async (_c: unknown, question: string) => (question.includes('fees') ? { answer: 'Fees are 1%', citations: [{ articleId: 'k1', title: 'Fees' }] } : null) };
    try {
      const from = `tg-${rand(3)}`;
      await deliver(a, [msg(from, 'hello')]);
      const c = await conversationFor(from);
      expect(await textsOut(c.id)).toEqual(['Ask away']);
      await deliver(a, [msg(from, 'what are the fees?')]);
      expect((await textsOut(c.id)).at(-1)).toBe('Fees are 1%\n\nSources: Fees');
      await deliver(a, [msg(from, 'something unknown')]);
      expect((await textsOut(c.id)).at(-1)).toBe('Passing you on');
      expect((await q1<{ status: string }>(sql`select status from chatbot_session where conversation_id = ${c.id}`))!.status).toBe('HANDED_OFF');
    } finally {
      svc.answerBot = saved;
    }
  });

  it('does not run on conversations a human already owns, and ignores bots that are not live', async () => {
    const a = await account('INSTAGRAM');
    await exec(sql`update chatbot set status = 'OFF' where channels ? 'INSTAGRAM'`);
    const draft = await bot({ start: 'm', nodes: [{ id: 'm', type: 'message', text: 'draft bot' }] }, { channels: ['INSTAGRAM'] });
    void draft;
    const from = `ig-${rand(3)}`;
    await deliver(a, [msg(from, 'hi')]);
    expect(await textsOut((await conversationFor(from)).id)).toEqual([]);
    expect((await conversationFor(from)).handled_by).toBe('UNASSIGNED');
  });
});

describe('USSD', () => {
  it('runs a menu over the public callback, executes actions once, and sends the SMS', async () => {
    await exec(sql`update channel_account set status = 'DISABLED' where provider = 'log'`);
    const sms = await account('SMS');
    void sms;
    const created = await A.post('/ussd/menus', {
      name: 'Kasuwa line', serviceCode: '*384*55#',
      tree: {
        start: 'm',
        nodes: [
          { id: 'm', type: 'menu', text: 'Kasuwa', options: [{ label: 'Register', next: 'name' }, { label: 'Exit', next: 'bye' }] },
          { id: 'name', type: 'input', text: 'Your full name', variable: 'name', next: 'save' },
          { id: 'save', type: 'action', action: 'create_contact', params: { name: '{{vars.name}}' }, next: 'task' },
          { id: 'task', type: 'action', action: 'create_task', params: { title: 'Call {{vars.name}} ({{phone}})' }, next: 'sms' },
          { id: 'sms', type: 'action', action: 'send_sms', params: { text: 'Thanks {{vars.name}}, we will call you' }, next: 'done' },
          { id: 'done', type: 'end', text: 'Registered. Thank you {{vars.name}}' },
          { id: 'bye', type: 'end', text: 'Goodbye' },
        ],
      },
    });
    expect(created.status).toBe(201);
    const menu = created.body.data as { id: string; webhookUrl: string; problems: string[] };
    expect(menu.problems).toEqual([]);
    const hop = (text: string, sessionId = 'S1', phoneNumber = '+2348031230000') => request(app.getHttpServer()).post(menu.webhookUrl.replace(/^https?:\/\/[^/]+/, '')).type('form').send({ sessionId, serviceCode: '*384*55#', phoneNumber, text });
    // Not live yet.
    expect((await hop('')).text).toBe('END This service is not available.');
    expect((await A.patch(`/ussd/menus/${menu.id}`, { status: 'LIVE' })).status).toBe(200);
    const first = await hop('');
    expect(first.status).toBe(200);
    expect(first.headers['content-type']).toContain('text/plain');
    expect(first.text).toBe('CON Kasuwa\n1. Register\n2. Exit');
    expect((await hop('1')).text).toBe('CON Your full name');
    fakes.get('SMS')!.reset();
    const done = await hop('1*Bola Ade');
    expect(done.text).toBe('END Registered. Thank you Bola Ade');
    // Replaying the final hop (provider retry) must not repeat the CRM actions.
    expect((await hop('1*Bola Ade')).text).toBe('END Registered. Thank you Bola Ade');
    const people = await q(sql`select id from person where name->>'firstName' = 'Bola' and phones->>'primaryPhoneNumber' = '+2348031230000'`);
    expect(people).toHaveLength(1);
    expect(await q(sql`select id from task where title = 'Call Bola Ade (+2348031230000)'`)).toHaveLength(1);
    expect(fakes.get('SMS')!.sent.filter((s) => s.msg.text === 'Thanks Bola Ade, we will call you')).toHaveLength(1);
    expect((await hop('2', 'S2')).text).toBe('END Goodbye');
    expect((await hop('9', 'S3')).text).toMatch(/^CON Invalid choice\.\nKasuwa/);
    const sim = (await A.post(`/ussd/menus/${menu.id}/simulate`, { answers: ['1', 'Test'] })).body.data;
    expect(sim.pendingActions.map((x: { action: string }) => x.action)).toEqual(['create_contact', 'create_task', 'send_sms']);
    expect(await q(sql`select id from person where name->>'firstName' = 'Test'`)).toHaveLength(0);
    expect((await request(app.getHttpServer()).post('/api/v1/public/ussd/nonsense').type('form').send({ sessionId: 'x', text: '' })).text).toBe('END This service is not available.');
  });

  it('refuses to publish a broken menu', async () => {
    const m = (await A.post('/ussd/menus', { name: 'Broken', serviceCode: '*1#', tree: { start: 'a', nodes: [{ id: 'a', type: 'input', text: 'x', variable: 'v', next: 'missing' }] } })).body.data as { id: string };
    expect((await A.patch(`/ussd/menus/${m.id}`, { status: 'LIVE' })).status).toBe(422);
    expect((await A.delete(`/ussd/menus/${m.id}`)).status).toBe(204);
  });

  it('exposes the service directly too', () => {
    expect(app.get(UssdService)).toBeDefined();
  });
});

describe('web chat', () => {
  beforeAll(resetRouting);
  const base = '/api/v1/public/webchat';
  const server = () => app.getHttpServer();

  it('serves CORS preflight and public config without credentials', async () => {
    const a = await account('WEBCHAT', 'webchat', { credentials: {}, config: { greeting: 'Sannu!', brandColor: '#112233' } });
    const pre = await request(server()).options(`${base}/messages`).set('Origin', 'https://shop.example').set('Access-Control-Request-Method', 'POST');
    expect(pre.status).toBe(204);
    expect(pre.headers['access-control-allow-origin']).toBe('*');
    expect(pre.headers['access-control-allow-headers']).toContain('x-webchat-session');
    const cfg = await request(server()).get(`${base}/${tokenOf(a)}/config`);
    expect(cfg.status).toBe(200);
    expect(cfg.body.data).toMatchObject({ greeting: 'Sannu!', brandColor: '#112233', preChatFields: ['name', 'email'] });
    expect(JSON.stringify(cfg.body)).not.toContain(t.tenantId);
    expect((await request(server()).get(`${base}/bogus/config`)).status).toBe(404);
    const sms = await account('SMS');
    expect((await request(server()).get(`${base}/${tokenOf(sms)}/config`)).status).toBe(404);
  });

  it('runs a full visitor conversation: pre-chat, messages, agent reply, polling, internal notes hidden', async () => {
    const a = await account('WEBCHAT', 'webchat', { credentials: {} });
    const ag = await addMember(app, t, { role: 'Member' });
    await A.patch(`/routing/agents/${ag.memberId}`, { presence: 'ONLINE' });
    const qu = (await A.post('/routing/queues', { name: 'Web', channels: ['WEBCHAT'], memberIds: [ag.memberId] })).body.data as { id: string };
    await exec(sql`delete from routing_queue where id <> ${qu.id} and channels ? 'WEBCHAT'`);
    await exec(sql`update chatbot set status = 'OFF' where channels ? 'WEBCHAT'`);
    expect((await request(server()).get(`${base}/${tokenOf(a)}/config`)).body.data.online).toBe(true);
    const email = `visitor-${rand(3)}@example.com`;
    const person = await A.post('/records/person', { name: { firstName: 'Web', lastName: 'Visitor' }, emails: { primaryEmail: email, additionalEmails: [] } });
    const start = await request(server()).post(`${base}/${tokenOf(a)}/sessions`).send({ name: 'Web Visitor', email });
    expect(start.status).toBe(201);
    const sess = start.body.data.sessionToken as string;
    const poll = (after?: string) => request(server()).get(`${base}/messages${after ? `?after=${encodeURIComponent(after)}` : ''}`).set('x-webchat-session', sess);
    expect((await poll()).body.data.messages).toEqual([]);
    const posted = await request(server()).post(`${base}/messages`).set('x-webchat-session', sess).send({ text: 'Do you deliver to Kano?' });
    expect(posted.status).toBe(201);
    const c = (await q<{ id: string; assignee_id: string | null; person_id: string | null; subject: string; contact_address: string }>(sql`select * from conversation where channel = 'WEBCHAT' and contact_address = ${email}`))[0]!;
    expect(c.assignee_id).toBe(ag.memberId);
    expect(c.person_id).toBe(person.body.data.id);
    expect(c.subject).toBe('Web Visitor');
    const agentApi = api(app, ag.token, t.slug);
    const rr = await agentApi.post(`/inbox/conversations/${c.id}/reply`, { text: 'Yes, we deliver nationwide' });
    expect(rr.status, JSON.stringify(rr.body)).toBe(201);
    await agentApi.post(`/inbox/conversations/${c.id}/notes`, { text: 'internal: VIP customer' });
    await agentApi.post(`/inbox/conversations/${c.id}/presence`, { state: 'typing' });
    const got = (await poll()).body.data;
    expect(got.messages.map((m: { from: string; text: string }) => [m.from, m.text])).toEqual([['visitor', 'Do you deliver to Kano?'], ['agent', 'Yes, we deliver nationwide']]);
    expect(JSON.stringify(got)).not.toContain('VIP');
    expect(got.agentTyping).toBe(true);
    expect((await poll(got.messages[1].at)).body.data.messages).toEqual([]);
  });

  it('rejects missing and forged session tokens and cross-session access', async () => {
    const a = await account('WEBCHAT', 'webchat', { credentials: {} });
    expect((await request(server()).get(`${base}/messages`)).status).toBe(401);
    expect((await request(server()).get(`${base}/messages`).set('x-webchat-session', 'x'.repeat(43))).status).toBe(401);
    expect((await request(server()).post(`${base}/messages`).set('x-webchat-session', 'short').send({ text: 'x' })).status).toBe(401);
    const s1 = (await request(server()).post(`${base}/${tokenOf(a)}/sessions`).send({})).body.data.sessionToken as string;
    const s2 = (await request(server()).post(`${base}/${tokenOf(a)}/sessions`).send({})).body.data.sessionToken as string;
    await request(server()).post(`${base}/messages`).set('x-webchat-session', s1).send({ text: 'private to s1' });
    const other = (await request(server()).get(`${base}/messages`).set('x-webchat-session', s2)).body.data.messages;
    expect(other).toEqual([]);
    expect((await request(server()).post(`${base}/${tokenOf(a)}/sessions`).send({ email: 'not-an-email' })).status).toBe(400);
    expect((await request(server()).post(`${base}/messages`).set('x-webchat-session', s1).send({})).status).toBe(400);
    const stored = await q1<{ token_hash: string }>(sql`select token_hash from webchat_session order by created_at desc limit 1`);
    expect(stored!.token_hash).not.toBe(s2);
    expect(stored!.token_hash).toBe(createHash('sha256').update(s2).digest('hex'));
  });

  it('uploads files (type and size limited) and attaches them to a message', async () => {
    const a = await account('WEBCHAT', 'webchat', { credentials: {} });
    const sess = (await request(server()).post(`${base}/${tokenOf(a)}/sessions`).send({ name: 'Filer' })).body.data.sessionToken as string;
    const up = await request(server()).post(`${base}/files`).set('x-webchat-session', sess).set('x-file-name', 'photo.png').set('content-type', 'image/png').send(Buffer.from('\u0089PNG fake'));
    expect(up.status).toBe(201);
    expect(up.body.data).toMatchObject({ name: 'photo.png', mimeType: 'image/png' });
    expect((await request(server()).post(`${base}/files`).set('x-webchat-session', sess).set('x-file-name', 'evil.exe').set('content-type', 'application/x-msdownload').send(Buffer.from('MZ'))).status).toBe(400);
    expect((await request(server()).post(`${base}/files`).set('x-webchat-session', sess).set('x-file-name', 'big.png').set('content-type', 'image/png').send(Buffer.alloc(5 * 1024 * 1024 + 10))).status).toBe(400);
    expect((await request(server()).post(`${base}/files`).set('x-file-name', 'x.png').set('content-type', 'image/png').send(Buffer.from('x'))).status).toBe(401);
    // Referencing a file this session did not upload is refused.
    expect((await request(server()).post(`${base}/messages`).set('x-webchat-session', sess).send({ fileId: '00000000-0000-4000-8000-000000000000' })).status).toBe(400);
    const posted = await request(server()).post(`${base}/messages`).set('x-webchat-session', sess).send({ fileId: up.body.data.fileId, text: 'my photo' });
    expect(posted.status).toBe(201);
    const m = await q1<{ media: { fileId: string; filename: string }[]; kind: string }>(sql`select media, kind from chat_message where id = ${posted.body.data.messageId}`);
    expect(m!.kind).toBe('MEDIA');
    expect(m!.media[0]).toMatchObject({ fileId: up.body.data.fileId, filename: 'photo.png' });
  });

  it('takes an offline message, opens a conversation and emails an acknowledgement', async () => {
    const a = await account('WEBCHAT', 'webchat', { credentials: {}, config: { notifyEmail: 'support@kasuwa.test' } });
    const mailer = app.get<LogMailer>(MAILER);
    const sentBefore = (mailer as unknown as { sent?: unknown[] }).sent?.length ?? 0;
    const email = `offline-${rand(3)}@example.com`;
    const r = await request(server()).post(`${base}/${tokenOf(a)}/offline`).send({ name: 'Late Larry', email, message: 'Call me tomorrow' });
    expect(r.status).toBe(201);
    const c = (await q<{ id: string; subject: string }>(sql`select id, subject from conversation where contact_address = ${email}`))[0]!;
    expect(c.subject).toBe('Late Larry');
    expect((await messagesOf(c.id))[0]).toMatchObject({ direction: 'IN', body: 'Call me tomorrow' });
    const sentNow = (mailer as unknown as { sent?: { to: string[]; subject: string }[] }).sent;
    if (sentNow) {
      expect(sentNow.length).toBe(sentBefore + 2);
      expect(sentNow.some((m) => m.to.includes(email) && m.subject.includes('We received your message'))).toBe(true);
      expect(sentNow.some((m) => m.to.includes('support@kasuwa.test'))).toBe(true);
    }
    expect((await request(server()).post(`${base}/${tokenOf(a)}/offline`).send({ email: 'bad', message: 'x' })).status).toBe(400);
    expect((await request(server()).post(`${base}/${tokenOf(a)}/offline`).send({ email })).status).toBe(400);
  });

  it('rate limits message floods per session', async () => {
    const a = await account('WEBCHAT', 'webchat', { credentials: {} });
    const sess = (await request(server()).post(`${base}/${tokenOf(a)}/sessions`).send({})).body.data.sessionToken as string;
    let limited = 0;
    for (let i = 0; i < 35; i++) {
      const r = await request(server()).post(`${base}/messages`).set('x-webchat-session', sess).send({ text: `msg ${i}` });
      if (r.status === 429) limited++;
    }
    expect(limited).toBeGreaterThanOrEqual(4);
    await app.get(RedisService).client.del(...(await app.get(RedisService).client.keys('kasuwa:rl:wc:*')));
  });
});

describe('workflow integration', () => {
  beforeAll(resetRouting);
  it('registers the trigger and actions', () => {
    const engine = app.get(RunEngineService);
    expect(engine.triggers.types()).toContain('ext.message_received');
    expect(engine.actions.types()).toEqual(expect.arrayContaining(['ext.send_whatsapp_template', 'ext.send_sms', 'ext.assign_conversation']));
  });

  it('the trigger filters by channel, text and new-conversation', () => {
    const trig = app.get(RunEngineService).triggers.get('ext.message_received')!;
    const ev = (p: Record<string, unknown>) => ({ type: 'message.received', payload: { channel: 'SMS', text: 'STOP now', isNewConversation: true, channelAccountId: 'a1', ...p } });
    const now = new Date();
    expect(trig.matches({}, ev({}), now)).toBe(true);
    expect(trig.matches({ channel: 'WHATSAPP' }, ev({}), now)).toBe(false);
    expect(trig.matches({ textContains: 'stop' }, ev({}), now)).toBe(true);
    expect(trig.matches({ textContains: 'start' }, ev({}), now)).toBe(false);
    expect(trig.matches({ newConversationOnly: true }, ev({ isNewConversation: false }), now)).toBe(false);
    expect(trig.matches({ channelAccountId: 'zzz' }, ev({}), now)).toBe(false);
    expect(trig.matches({}, { type: 'other', payload: {} }, now)).toBe(false);
    expect(trig.eventTypes).toContain('message.received');
  });

  it('the send actions go through the channel layer and report policy blocks as output', async () => {
    const engine = app.get(RunEngineService);
    const sms = await account('SMS');
    const wa = await account('WHATSAPP');
    fakes.get('WHATSAPP')!.templates = [{ name: `wf_${wa.id.slice(0, 4)}`, language: 'en', category: 'UTILITY', status: 'APPROVED', components: [{ type: 'BODY', text: 'Order {{1}} shipped' }] }];
    await A.post(`/channels/accounts/${wa.id}/sync-templates`);
    const ctx = (step: string) => ({ tenantId: t.tenantId, workflowId: '00000000-0000-4000-8000-0000000000f1', runId: `run-${rand(3)}`, step: { id: step }, state: { causation: undefined }, scope: {}, ports: {} }) as never;
    const smsAction = engine.actions.get('ext.send_sms')!;
    const to = phone();
    const out = await smsAction.run({ to, text: 'Order shipped', channelAccountId: sms.id }, ctx('s1'));
    expect(out).toMatchObject({ kind: 'ok', output: { status: 'SENT' } });
    const blocked = await smsAction.run({ to, text: 'Promo', purpose: 'marketing', channelAccountId: sms.id }, ctx('s2'));
    expect(blocked).toMatchObject({ kind: 'ok', output: { status: 'BLOCKED', reason: 'NO_CONSENT' } });
    fakes.get('SMS')!.failNext = new ChannelSendError('boom');
    await expect(smsAction.run({ to: phone(), text: 'x', channelAccountId: sms.id }, ctx('s3'))).rejects.toThrow('boom');
    const waAction = engine.actions.get('ext.send_whatsapp_template')!;
    const waOut = await waAction.run({ to: phone(), template: `wf_${wa.id.slice(0, 4)}`, variables: ['#7'], channelAccountId: wa.id }, ctx('s4'));
    expect(waOut).toMatchObject({ kind: 'ok', output: { status: 'SENT' } });
    expect(fakes.get('WHATSAPP')!.sent.at(-1)!.msg.template).toMatchObject({ variables: ['#7'] });
    fakes.get('WHATSAPP')!.templates = [];
  });

  it('the assign action routes or assigns explicitly', async () => {
    const engine = app.get(RunEngineService);
    const a = await account('TELEGRAM');
    const from = `tg-${rand(3)}`;
    await deliver(a, [msg(from, 'x')]);
    const c = await conversationFor(from);
    const mate = await addMember(app, t, { role: 'Member' });
    const act = engine.actions.get('ext.assign_conversation')!;
    const ctx = { tenantId: t.tenantId, workflowId: '00000000-0000-4000-8000-0000000000f2', runId: 'r', step: { id: 'x' }, state: {}, scope: {}, ports: {} } as never;
    const out = await act.run({ conversationId: c.id, memberId: mate.memberId }, ctx);
    expect(out).toMatchObject({ kind: 'ok', output: { assigneeId: mate.memberId } });
    expect(await act.run({ conversationId: '00000000-0000-4000-8000-000000000000', memberId: mate.memberId }, ctx).then(() => 'ok', () => 'threw')).toBe('threw');
  });

  it('message.received lands in the outbox and the engine listens for it', async () => {
    const a = await account('SMS');
    const from = phone();
    await deliver(a, [msg(from, 'workflow me')]);
    expect((await q(sql`select 1 from outbox_event where type = 'message.received' and payload->>'from' = ${from}`))).toHaveLength(1);
    expect(app.get(RunEngineService).triggers.listensTo('message.received')).toBe(true);
  });
});

describe('standard objects and generic records API', () => {
  it('registers conversation and chatMessage metadata and serves them through the records API', async () => {
    const objs = (await A.get('/metadata/objects')).body.data as { apiName: string; fields: { apiName: string }[] }[];
    const conv = objs.find((o) => o.apiName === 'conversation')!;
    expect(conv.fields.map((f) => f.apiName)).toEqual(expect.arrayContaining(['status', 'channel', 'assigneeId', 'personId', 'slaBreached', 'firstResponseDueAt']));
    expect(objs.find((o) => o.apiName === 'chatMessage')!.fields.map((f) => f.apiName)).toEqual(expect.arrayContaining(['conversationId', 'direction', 'body', 'status']));
    const list = await A.get('/records/conversation?limit=5');
    expect(list.status).toBe(200);
    expect(list.body.data.length).toBeGreaterThan(0);
    const filtered = await A.post('/records/conversation/query', { filter: { channel: { eq: 'SMS' }, status: { eq: 'OPEN' } } });
    expect(filtered.body.data.every((r: { channel: string }) => r.channel === 'SMS')).toBe(true);
    const msgs = await A.get('/records/chatMessage?limit=5');
    expect(msgs.status).toBe(200);
    const agg = await A.post('/records/conversation/aggregate', { groupBy: [{ field: 'channel' }], aggregates: [{ op: 'count' }] });
    expect(agg.status).toBe(200);
  });
});

describe('tenant and programme isolation with real data', () => {
  it('another tenant sees none of this tenant\'s channels, conversations, queues, bots, menus or messages', async () => {
    const other = await signup(app);
    const B = api(app, other.token, other.slug);
    for (const p of ['/channels/accounts', '/inbox/conversations', '/routing/queues', '/chatbots', '/ussd/menus', '/inbox/canned', '/channels/templates', '/records/conversation', '/records/chatMessage']) {
      const r = await B.get(p);
      expect(r.status, p).toBe(200);
      expect(r.body.data, p).toEqual([]);
    }
    const a = await account('SMS');
    const from = phone();
    await deliver(a, [msg(from, 'secret')]);
    const c = await conversationFor(from);
    expect((await B.get(`/inbox/conversations/${c.id}`)).status).toBe(404);
    expect((await B.get(`/inbox/conversations/${c.id}/messages`)).status).toBe(404);
    expect((await B.post(`/inbox/conversations/${c.id}/reply`, { text: 'hijack' })).status).toBe(404);
    expect((await B.post(`/inbox/conversations/${c.id}/assign`, { memberId: other.memberId })).status).toBe(404);
    expect((await B.get(`/channels/accounts/${a.id}`)).status).toBe(404);
    expect((await B.patch(`/channels/accounts/${a.id}`, { name: 'x' })).status).toBe(404);
    expect((await B.post('/channels/send', { channel: 'SMS', purpose: 'service', conversationId: c.id, text: 'hijack' })).status).toBe(404);
    const spoof = await request(app.getHttpServer()).get('/api/v1/inbox/conversations').set('Authorization', `Bearer ${other.token}`).set('X-Kasuwa-Tenant', t.slug);
    expect(spoof.status).toBe(403);
  });

  it('a member of another programme cannot see a programme-scoped channel\'s conversations', async () => {
        const p2 = await addProgramme(app, t.tenantId, 'Isolated programme');
    const p2member = await addMember(app, t, { role: 'Member', programmeIds: [p2] });
    const scoped = await account('SMS', 'fake', { programmeId: t.programmeId });
    const from = phone();
    await deliver(scoped, [msg(from, 'programme one only')]);
    const c = await conversationFor(from);
    const P2 = api(app, p2member.token, t.slug);
    const list = (await P2.get('/inbox/conversations')).body.data as { id: string }[];
    expect(list.map((x) => x.id)).not.toContain(c.id);
    expect((await P2.get(`/inbox/conversations/${c.id}`)).status).toBe(404);
    expect((await P2.get(`/inbox/conversations/${c.id}/messages`)).status).toBe(404);
    expect((await P2.post(`/inbox/conversations/${c.id}/reply`, { text: 'x' })).status).toBe(404);
    expect((await P2.get('/records/chatMessage')).body.data.every((m: { conversationId: string }) => m.conversationId !== c.id)).toBe(true);
    expect((await P2.get('/channels/accounts')).body.data.map((x: { id: string }) => x.id)).not.toContain(scoped.id);
    expect((await A.get(`/inbox/conversations/${c.id}`)).status).toBe(200);
  });

  it('resolves webhook tokens without exposing other tenants through the public function', async () => {
    const hit = await dbs.withGlobalTx((tx) => row<{ tenant_id: string }>(tx, sql`select * from kasuwa_channel_by_token('definitely-not-a-token')`));
    expect(hit).toBeUndefined();
    // The app role cannot read channel_account without a tenant context.
    const leaked = await dbs.withGlobalTx((tx) => rows(tx, sql`select id from channel_account`));
    expect(leaked).toEqual([]);
  });
});

