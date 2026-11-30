import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { advance, initialState, matchButton, render, type BotEffects } from '../chatbots/engine';
import { BotFlow, validateFlow } from '../chatbots/flow';
import { renderVariables } from '../inbox/inbox.service';
import { pickAgent } from '../routing/routing.service';
import { runUssd, UssdTree, validateTree } from '../ussd/engine';
import { smsCost, smsSegments, whatsappCost } from './costs';
import { FakeDriver } from './drivers/fake.driver';
import { AfricasTalkingDriver, LogSmsDriver, TermiiDriver, twilioSignature, TwilioDriver } from './drivers/sms.drivers';
import { instagramDriver, messengerDriver, TelegramDriver } from './drivers/social.drivers';
import { buildWhatsAppPayload, validateInteractive, WhatsAppCloudDriver } from './drivers/whatsapp.driver';
import { countryOf, normalizePhone, phoneKey } from './phone';
import { renderTemplateBody } from './send.service';
import { ChannelSendError, DriverRegistry, type DriverAccount, type FetchFn, type RawWebhook } from './spi';

const acct = (credentials: Record<string, string> = {}, extra: Partial<DriverAccount> = {}): DriverAccount => ({ id: 'a1b2c3d4', identifier: '12345', credentials, config: {}, ...extra });
const hook = (over: Partial<RawWebhook> = {}): RawWebhook => ({ method: 'POST', url: 'https://api.example.com/api/v1/public/channels/tok', headers: {}, query: {}, rawBody: '', body: {}, ...over });
const json = (o: unknown) => ({ ok: true, status: 200, json: async () => o, text: async () => JSON.stringify(o), arrayBuffer: async () => new ArrayBuffer(0) });

describe('phone helpers', () => {
  it('normalises Nigerian and international numbers', () => {
    expect(normalizePhone('0803 123 4567')).toBe('+2348031234567');
    expect(normalizePhone('+234 803 123 4567')).toBe('+2348031234567');
    expect(normalizePhone('2348031234567')).toBe('+2348031234567');
    expect(normalizePhone('8031234567')).toBe('+2348031234567');
    expect(normalizePhone('0044 20 7946 0958')).toBe('+442079460958');
    expect(normalizePhone('0244123456', 'GH')).toBe('+233244123456');
    expect(normalizePhone('abc')).toBeNull();
    expect(normalizePhone('')).toBeNull();
  });
  it('resolves the destination country from the longest calling code', () => {
    expect(countryOf('+2348031234567')).toBe('NG');
    expect(countryOf('+254712345678')).toBe('KE');
    expect(countryOf('+14155550123')).toBe('US');
    expect(countryOf('+9999999999')).toBe('ZZ');
  });
  it('matches stored numbers loosely on the last 9 digits', () => {
    expect(phoneKey('+234 803 123 4567')).toBe(phoneKey('08031234567'));
  });
});

describe('costs', () => {
  it('counts SMS segments for GSM-7 and unicode', () => {
    expect(smsSegments('hi')).toBe(1);
    expect(smsSegments('a'.repeat(160))).toBe(1);
    expect(smsSegments('a'.repeat(161))).toBe(2);
    expect(smsSegments('é'.repeat(71))).toBe(2);
    expect(smsSegments('é'.repeat(70))).toBe(1);
  });
  it('prices by country, falling back to the default table', () => {
    expect(whatsappCost('NG', 'MARKETING').micros).toBeGreaterThan(whatsappCost('NG', 'UTILITY').micros);
    expect(whatsappCost('NG', 'SERVICE').micros).toBe(0);
    expect(whatsappCost('XX', 'MARKETING').micros).toBeGreaterThan(0);
    expect(smsCost('termii', 'NG', 3).micros).toBe(smsCost('termii', 'NG', 1).micros * 3);
    expect(smsCost('termii', 'NG', 1).micros).toBeLessThan(smsCost('twilio', 'NG', 1).micros);
  });
});

describe('WhatsApp driver', () => {
  const d = new WhatsAppCloudDriver();
  const sign = (body: string, secret = 's3cret') => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

  it('verifies the Meta signature over the raw body', () => {
    const body = '{"object":"whatsapp_business_account"}';
    expect(d.verify(hook({ rawBody: body, headers: { 'x-hub-signature-256': sign(body) } }), acct({ appSecret: 's3cret' }))).toBe(true);
    expect(d.verify(hook({ rawBody: body, headers: { 'x-hub-signature-256': sign(body, 'other') } }), acct({ appSecret: 's3cret' }))).toBe(false);
    expect(d.verify(hook({ rawBody: body + ' ', headers: { 'x-hub-signature-256': sign(body) } }), acct({ appSecret: 's3cret' }))).toBe(false);
    expect(d.verify(hook({ rawBody: body }), acct({ appSecret: 's3cret' }))).toBe(false);
    expect(d.verify(hook({ rawBody: body, headers: { 'x-hub-signature-256': sign(body) } }), acct({}))).toBe(false);
  });

  it('answers the subscription handshake only for the right verify token', () => {
    const q = (t: string) => hook({ method: 'GET', query: { 'hub.mode': 'subscribe', 'hub.verify_token': t, 'hub.challenge': '1158201444' } });
    expect(d.handshake!(q('v'), acct({ verifyToken: 'v' }))).toBe('1158201444');
    expect(d.handshake!(q('nope'), acct({ verifyToken: 'v' }))).toBe('forbidden');
    expect(d.handshake!(hook({ method: 'GET' }), acct({ verifyToken: 'v' }))).toBeNull();
  });

  it('parses text, button replies, media, statuses and template updates', () => {
    const body = {
      entry: [{ changes: [
        { field: 'messages', value: { metadata: { phone_number_id: '12345' }, contacts: [{ wa_id: '2348031234567', profile: { name: 'Ada' } }], messages: [
          { from: '2348031234567', id: 'wamid.1', timestamp: '1700000000', type: 'text', text: { body: 'Hello' } },
          { from: '2348031234567', id: 'wamid.2', timestamp: '1700000001', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'yes', title: 'Yes' } } },
          { from: '2348031234567', id: 'wamid.3', timestamp: '1700000002', type: 'image', image: { id: 'media-1', mime_type: 'image/jpeg', caption: 'receipt' } },
          { from: '2348031234567', id: 'wamid.4', timestamp: '1700000003', type: 'reaction' },
        ], statuses: [
          { id: 'wamid.out', status: 'delivered', timestamp: '1700000010' }, { id: 'wamid.out2', status: 'failed', timestamp: '1700000011', errors: [{ code: 131047, title: 'Re-engagement message' }] },
        ] } },
        { field: 'message_template_status_update', value: { event: 'APPROVED', message_template_name: 'order_update', message_template_language: 'en' } },
        { field: 'phone_number_quality_update', value: { event: 'FLAGGED' } },
      ] }],
    };
    const ev = d.parse(hook({ body }));
    expect(ev).toHaveLength(8);
    expect(ev[0]).toMatchObject({ kind: 'message', from: '+2348031234567', fromName: 'Ada', text: 'Hello', account: '12345', externalId: 'wamid.1' });
    expect(ev[1]).toMatchObject({ kind: 'message', reply: { id: 'yes', title: 'Yes' } });
    expect(ev[2]).toMatchObject({ kind: 'message', media: [{ id: 'media-1', mimeType: 'image/jpeg' }], text: 'receipt' });
    expect(ev[3]).toMatchObject({ kind: 'message', text: '[unsupported reaction message]' });
    expect(ev[4]).toMatchObject({ kind: 'status', status: 'DELIVERED', externalId: 'wamid.out' });
    expect(ev[5]).toMatchObject({ kind: 'status', status: 'FAILED', error: '131047 Re-engagement message' });
    expect(ev[6]).toMatchObject({ kind: 'template', name: 'order_update', status: 'APPROVED' });
    expect(ev[7]).toEqual({ kind: 'quality', rating: 'FLAGGED' });
  });

  it('builds payloads for text, template, media, buttons and lists', () => {
    expect(buildWhatsAppPayload({ to: '+2348031234567', text: 'hi', clientRef: 'r' })).toMatchObject({ to: '2348031234567', type: 'text', text: { body: 'hi' } });
    expect(buildWhatsAppPayload({ to: '+234', template: { name: 'order', language: 'en', variables: ['A', 'B'] }, clientRef: 'r' })).toMatchObject({
      type: 'template', template: { name: 'order', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'A' }, { type: 'text', text: 'B' }] }] },
    });
    expect(buildWhatsAppPayload({ to: '+234', media: [{ url: 'https://x/y.pdf', mimeType: 'application/pdf', filename: 'y.pdf', caption: 'Invoice' }], clientRef: 'r' })).toMatchObject({ type: 'document', document: { link: 'https://x/y.pdf', filename: 'y.pdf', caption: 'Invoice' } });
    expect(buildWhatsAppPayload({ to: '+234', media: [{ url: 'https://x/y.png', mimeType: 'image/png' }], clientRef: 'r' })).toMatchObject({ type: 'image' });
    const b = buildWhatsAppPayload({ to: '+234', interactive: { type: 'buttons', body: 'Pick', buttons: [{ id: 'a', title: 'A' }] }, clientRef: 'r' }) as { interactive: { type: string } };
    expect(b.interactive.type).toBe('button');
    const l = buildWhatsAppPayload({ to: '+234', interactive: { type: 'list', body: 'Pick', buttonLabel: 'Open', rows: [{ id: '1', title: 'One', description: 'd' }] }, clientRef: 'r' }) as { interactive: { action: { sections: { rows: unknown[] }[] } } };
    expect(l.interactive.action.sections[0]!.rows).toHaveLength(1);
  });

  it('enforces WhatsApp interactive limits', () => {
    expect(() => validateInteractive({ type: 'buttons', body: 'x', buttons: [1, 2, 3, 4].map((n) => ({ id: `${n}`, title: `B${n}` })) })).toThrow(/1-3/);
    expect(() => validateInteractive({ type: 'buttons', body: 'x', buttons: [{ id: 'a', title: 'x'.repeat(21) }] })).toThrow(/20/);
    expect(() => validateInteractive({ type: 'list', body: 'x', buttonLabel: 'go', rows: [] })).toThrow(/1-10/);
    expect(() => validateInteractive({ type: 'list', body: 'x', buttonLabel: 'go', rows: [{ id: '1', title: 'x'.repeat(25) }] })).toThrow(/24/);
  });

  it('sends through the injected fetch and maps errors', async () => {
    const calls: { url: string; body: string; auth: string }[] = [];
    const ok: FetchFn = async (url, init) => { calls.push({ url, body: init!.body!, auth: init!.headers!.authorization! }); return json({ messages: [{ id: 'wamid.sent' }] }); };
    const r = await new WhatsAppCloudDriver(ok).send(acct({ accessToken: 'tok' }), { to: '+2348031234567', text: 'hi', clientRef: 'r' });
    expect(r.externalId).toBe('wamid.sent');
    expect(calls[0]!.url).toContain('/12345/messages');
    expect(calls[0]!.auth).toBe('Bearer tok');
    const bad: FetchFn = async () => ({ ...json({ error: { message: 'Invalid token' } }), ok: false, status: 401 });
    await expect(new WhatsAppCloudDriver(bad).send(acct({ accessToken: 'tok' }), { to: '+234', text: 'x', clientRef: 'r' })).rejects.toThrow(/Invalid token/);
    const flaky: FetchFn = async () => ({ ...json({}), ok: false, status: 503 });
    await expect(new WhatsAppCloudDriver(flaky).send(acct({ accessToken: 'tok' }), { to: '+234', text: 'x', clientRef: 'r' })).rejects.toMatchObject({ retryable: true });
    await expect(new WhatsAppCloudDriver(ok).send(acct({}), { to: '+234', text: 'x', clientRef: 'r' })).rejects.toBeInstanceOf(ChannelSendError);
  });

  it('pages through template sync', async () => {
    const pages = [
      { data: [{ id: '1', name: 'a', language: 'en', category: 'MARKETING', status: 'APPROVED', components: [] }], paging: { next: 'https://graph/next' } },
      { data: [{ id: '2', name: 'b', language: 'fr', category: 'UTILITY', status: 'PENDING', components: [] }] },
    ];
    let i = 0;
    const http: FetchFn = async () => json(pages[i++]);
    const t = await new WhatsAppCloudDriver(http).syncTemplates!(acct({ wabaId: 'w1', accessToken: 't' }));
    expect(t.map((x) => x.name)).toEqual(['a', 'b']);
    expect(t[0]).toMatchObject({ category: 'MARKETING', status: 'APPROVED', externalId: '1' });
  });
});

describe('SMS drivers', () => {
  it('Africa\'s Talking: parses inbound, delivery reports and sends', async () => {
    const d = new AfricasTalkingDriver(async (url, init) => {
      expect(url).toContain('api.sandbox.africastalking.com');
      expect(init!.body).toContain('username=sandbox');
      return json({ SMSMessageData: { Recipients: [{ statusCode: 101, status: 'Success', messageId: 'ATXid_1' }] } });
    });
    expect(d.parse(hook({ rawBody: 'from=%2B2348031234567&text=Hello+there&id=m1&to=KASUWA&date=2026-11-30+10%3A00%3A00' }))[0]).toMatchObject({ kind: 'message', from: '+2348031234567', text: 'Hello there', externalId: 'm1' });
    expect(d.parse(hook({ rawBody: 'id=ATXid_1&status=Success' }))[0]).toMatchObject({ kind: 'status', status: 'DELIVERED' });
    expect(d.parse(hook({ rawBody: 'id=ATXid_1&status=Failed&failureReason=InsufficientCredit' }))[0]).toMatchObject({ status: 'FAILED', error: 'InsufficientCredit' });
    expect((await d.send(acct({ apiKey: 'k', username: 'sandbox' }), { to: '+234', text: 'hi', clientRef: 'r' })).externalId).toBe('ATXid_1');
    expect(d.verify(hook({ query: { secret: 'x' } }), acct({ webhookSecret: 'x' }))).toBe(true);
    expect(d.verify(hook({ query: { secret: 'y' } }), acct({ webhookSecret: 'x' }))).toBe(false);
    const rejected = new AfricasTalkingDriver(async () => json({ SMSMessageData: { Recipients: [{ statusCode: 403, status: 'InvalidPhoneNumber', messageId: '' }] } }));
    await expect(rejected.send(acct({ apiKey: 'k', username: 'u' }), { to: '+1', text: 'x', clientRef: 'r' })).rejects.toThrow(/InvalidPhoneNumber/);
  });

  it('Termii: chooses the DND route for transactional sends and parses webhooks', async () => {
    const bodies: Record<string, unknown>[] = [];
    const d = new TermiiDriver(async (_u, init) => { bodies.push(JSON.parse(init!.body!)); return json({ message_id: 'tm1', message: 'Successfully Sent' }); });
    await d.send(acct({ apiKey: 'k' }, { identifier: 'Kasuwa' }), { to: '+2348031234567', text: 'otp', route: 'TRANSACTIONAL', clientRef: 'r' });
    await d.send(acct({ apiKey: 'k' }, { identifier: 'Kasuwa' }), { to: '+2348031234567', text: 'promo', route: 'PROMOTIONAL', clientRef: 'r' });
    expect(bodies.map((b) => b.channel)).toEqual(['dnd', 'generic']);
    expect(bodies[0]!.to).toBe('2348031234567');
    expect(d.parse(hook({ body: { type: 'inbound', sender: '2348031234567', receiver: 'Kasuwa', message: 'YES', message_id: 'in1' } }))[0]).toMatchObject({ kind: 'message', text: 'YES' });
    expect(d.parse(hook({ body: { message_id: 'tm1', status: 'Delivered' } }))[0]).toMatchObject({ kind: 'status', status: 'DELIVERED' });
  });

  it('Twilio: verifies the HMAC-SHA1 signature and parses inbound and status callbacks', () => {
    const d = new TwilioDriver();
    const params = { MessageSid: 'SM1', From: '+2348031234567', To: '+15005550006', Body: 'Hi', NumMedia: '1', MediaUrl0: 'https://m/1', MediaContentType0: 'image/png' };
    const url = 'https://api.example.com/api/v1/public/channels/tok';
    const rawBody = new URLSearchParams(params).toString();
    const sig = twilioSignature('auth', url, params);
    expect(d.verify(hook({ url, rawBody, headers: { 'x-twilio-signature': sig } }), acct({ authToken: 'auth' }))).toBe(true);
    expect(d.verify(hook({ url, rawBody, headers: { 'x-twilio-signature': sig } }), acct({ authToken: 'wrong' }))).toBe(false);
    expect(d.verify(hook({ url: url + '?x=1', rawBody, headers: { 'x-twilio-signature': sig } }), acct({ authToken: 'auth' }))).toBe(false);
    expect(d.parse(hook({ rawBody }))[0]).toMatchObject({ kind: 'message', from: '+2348031234567', text: 'Hi', media: [{ url: 'https://m/1', mimeType: 'image/png' }] });
    expect(d.parse(hook({ rawBody: 'MessageSid=SM1&MessageStatus=undelivered&ErrorCode=30003' }))[0]).toMatchObject({ kind: 'status', status: 'FAILED', error: 'Twilio error 30003' });
    expect(d.ack().contentType).toBe('text/xml');
  });

  it('Twilio send uses the messaging service when configured', async () => {
    let body = '';
    const d = new TwilioDriver(async (_u, init) => { body = init!.body!; return json({ sid: 'SMx' }); });
    await d.send(acct({ accountSid: 'AC1', authToken: 't' }, { config: { messagingServiceSid: 'MG1' } }), { to: '+234', text: 'x', clientRef: 'r' });
    expect(body).toContain('MessagingServiceSid=MG1');
    expect(body).not.toContain('From=');
  });

  it('log driver records sends', async () => {
    const d = new LogSmsDriver();
    await d.send(acct({}, { identifier: 'KASUWA' }), { to: '+234', text: 'hello', clientRef: 'r1' });
    expect(d.sent).toEqual([{ to: '+234', text: 'hello', from: 'KASUWA' }]);
  });
});

describe('social drivers', () => {
  it('Messenger: verifies, parses messages, postbacks and delivery receipts', () => {
    const d = messengerDriver();
    const body = { object: 'page', entry: [{ id: 'page1', messaging: [
      { sender: { id: 'psid1' }, timestamp: 1700000000000, message: { mid: 'm1', text: 'hi' } },
      { sender: { id: 'psid1' }, message: { mid: 'echo', text: 'echo', is_echo: true } },
      { sender: { id: 'psid1' }, postback: { mid: 'm2', title: 'Start', payload: 'GET_STARTED' } },
      { delivery: { mids: ['m9'] } },
    ] }] };
    const ev = d.parse(hook({ body }), acct());
    expect(ev).toHaveLength(3);
    expect(ev[0]).toMatchObject({ kind: 'message', from: 'psid1', text: 'hi', account: 'page1' });
    expect(ev[1]).toMatchObject({ reply: { id: 'GET_STARTED' } });
    expect(ev[2]).toMatchObject({ kind: 'status', status: 'DELIVERED' });
    expect(d.parse(hook({ body: { object: 'instagram', entry: [] } }), acct())).toEqual([]);
    expect(instagramDriver().parse(hook({ body: { object: 'instagram', entry: [{ id: 'ig', messaging: [{ sender: { id: 's' }, message: { mid: 'x', text: 'y' } }] }] } }), acct())).toHaveLength(1);
  });

  it('Telegram: verifies the secret header and parses updates', () => {
    const d = new TelegramDriver();
    expect(d.verify(hook({ headers: { 'x-telegram-bot-api-secret-token': 'sec' } }), acct({ secretToken: 'sec' }))).toBe(true);
    expect(d.verify(hook({ headers: { 'x-telegram-bot-api-secret-token': 'bad' } }), acct({ secretToken: 'sec' }))).toBe(false);
    expect(d.verify(hook({}), acct({}))).toBe(false);
    const ev = d.parse(hook({ body: { update_id: 1, message: { message_id: 7, chat: { id: 99 }, from: { first_name: 'Ada', last_name: 'O' }, text: 'yo', date: 1700000000 } } }));
    expect(ev[0]).toMatchObject({ kind: 'message', from: '99', fromName: 'Ada O', text: 'yo', externalId: '99:7' });
  });
});

describe('driver registry and fake driver', () => {
  it('registers by kind and provider', () => {
    const r = new DriverRegistry();
    r.register(new FakeDriver('SMS'));
    expect(r.get('SMS', 'fake')).toBeDefined();
    expect(r.get('WHATSAPP', 'fake')).toBeUndefined();
    expect(() => r.require('WHATSAPP', 'fake')).toThrow(/No WHATSAPP driver/);
  });
  it('fake driver records, fails on demand and checks its secret', async () => {
    const f = new FakeDriver('WHATSAPP');
    expect((await f.send(acct(), { to: '+234', text: 'a', clientRef: 'r' })).externalId).toMatch(/^fake-/);
    f.failNext = new ChannelSendError('boom');
    await expect(f.send(acct(), { to: '+234', text: 'a', clientRef: 'r' })).rejects.toThrow('boom');
    expect(f.sent).toHaveLength(1);
    expect(f.verify(hook({ headers: { 'x-fake-secret': 's' } }), acct({ secret: 's' }))).toBe(true);
    expect(f.verify(hook({}), acct({ secret: 's' }))).toBe(false);
  });
});

describe('template rendering', () => {
  it('fills numbered placeholders from the BODY component', () => {
    expect(renderTemplateBody([{ type: 'HEADER', text: 'x' }, { type: 'BODY', text: 'Hi {{1}}, order {{2}} ships {{3}}' }], ['Ada', '#42'])).toBe('Hi Ada, order #42 ships ');
    expect(renderTemplateBody(null, [])).toBe('');
  });
  it('fills named variables for canned responses and never leaks braces', () => {
    expect(renderVariables('Hello {{contact.firstName}}, I am {{agent.name}}. {{nope.thing}}', { contact: { firstName: 'Ada' }, agent: { name: 'Bayo' } })).toBe('Hello Ada, I am Bayo. ');
  });
});

describe('routing: agent selection', () => {
  const cand = (memberId: string, used: number, over: Partial<Parameters<typeof pickAgent>[0][number]> = {}) => ({ memberId, skills: [] as string[], capacity: {} as Record<string, number>, used, lastAssignedAt: 0, ...over });
  it('prefers the least loaded agent by utilisation', () => {
    expect(pickAgent([cand('a', 2), cand('b', 0), cand('c', 1)], 'WHATSAPP', [])).toBe('b');
    expect(pickAgent([cand('a', 2, { capacity: { WHATSAPP: 10 } }), cand('b', 1, { capacity: { WHATSAPP: 2 } })], 'WHATSAPP', [])).toBe('a');
  });
  it('breaks ties by longest idle', () => {
    expect(pickAgent([cand('a', 1, { lastAssignedAt: 200 }), cand('b', 1, { lastAssignedAt: 100 })], 'SMS', [])).toBe('b');
  });
  it('respects per-channel capacity (default 3) and returns null when everyone is full', () => {
    expect(pickAgent([cand('a', 3)], 'SMS', [])).toBeNull();
    expect(pickAgent([cand('a', 3, { capacity: { SMS: 4 } })], 'SMS', [])).toBe('a');
    expect(pickAgent([cand('a', 0, { capacity: { SMS: 0 } })], 'SMS', [])).toBeNull();
  });
  it('requires every skill', () => {
    const agents = [cand('a', 0, { skills: ['en'] }), cand('b', 1, { skills: ['en', 'ha', 'loans'] })];
    expect(pickAgent(agents, 'SMS', ['ha', 'loans'])).toBe('b');
    expect(pickAgent(agents, 'SMS', ['fr'])).toBeNull();
  });
});

// ---- chatbot engine -------------------------------------------------------------------------------------------------

const eff = (answer: BotEffects['answer'] = async () => null): BotEffects => ({ scope: { contact: { firstName: 'Ada' } }, answer });
const flow = (nodes: object[], start = 'n1'): BotFlow => BotFlow.parse({ start, nodes });

describe('chatbot engine', () => {
  const lead = flow([
    { id: 'n1', type: 'message', text: 'Hi {{contact.firstName}}!', next: 'n2' },
    { id: 'n2', type: 'question', text: 'Your email?', variable: 'email', validate: 'email', retryText: 'That is not an email', next: 'n3' },
    { id: 'n3', type: 'buttons', text: 'What do you need?', variable: 'topic', buttons: [{ id: 'sales', title: 'Sales', next: 'n4' }, { id: 'help', title: 'Support', next: 'n5' }] },
    { id: 'n4', type: 'set_field', target: 'conversation', field: 'priority', value: 'HIGH', next: 'n6' },
    { id: 'n5', type: 'message', text: 'Support is on the way, {{vars.email}}', next: 'n6' },
    { id: 'n6', type: 'handoff', text: 'Connecting you to {{vars.topic}}', note: 'bot done' },
  ]);

  it('runs until it needs a reply, then validates and branches', async () => {
    let r = await advance(lead, initialState(lead), null, eff());
    expect(r.outputs).toEqual([{ kind: 'text', text: 'Hi Ada!' }, { kind: 'text', text: 'Your email?' }]);
    expect(r.state.waiting).toBe('question');
    r = await advance(lead, r.state, { text: 'not-an-email' }, eff());
    expect(r.outputs).toEqual([{ kind: 'text', text: 'That is not an email' }]);
    expect(r.state.retries).toBe(1);
    r = await advance(lead, r.state, { text: 'ada@example.com' }, eff());
    expect(r.state.vars.email).toBe('ada@example.com');
    expect(r.outputs[0]).toMatchObject({ kind: 'buttons', buttons: [{ id: 'sales' }, { id: 'help' }] });
    r = await advance(lead, r.state, { text: 'whatever' }, eff());
    expect(r.outputs[0]).toMatchObject({ kind: 'buttons' });
    expect(r.state.waiting).toBe('buttons');
    r = await advance(lead, r.state, { replyId: 'sales' }, eff());
    expect(r.outputs).toEqual([{ kind: 'set_field', target: 'conversation', field: 'priority', value: 'HIGH' }, { kind: 'handoff', text: 'Connecting you to Sales', note: 'bot done', queueId: undefined }]);
    expect(r.status).toBe('HANDED_OFF');
  });

  it('matches buttons by id, title or number', () => {
    const n = lead.nodes.find((x) => x.id === 'n3') as Parameters<typeof matchButton>[0];
    expect(matchButton(n, { replyId: 'help' })?.id).toBe('help');
    expect(matchButton(n, { text: 'SALES' })?.id).toBe('sales');
    expect(matchButton(n, { text: '2' })?.id).toBe('help');
    expect(matchButton(n, { text: '3' })).toBeUndefined();
    expect(matchButton(n, { text: 'x' })).toBeUndefined();
  });

  it('evaluates conditions on collected variables', async () => {
    const f = flow([
      { id: 'n1', type: 'question', text: 'Amount?', variable: 'amount', validate: 'number', next: 'c' },
      { id: 'c', type: 'condition', variable: 'vars.amount', rules: [{ op: 'gt', value: '1000', next: 'big' }, { op: 'lt', value: '10', next: 'tiny' }], else: 'small' },
      { id: 'big', type: 'end', text: 'big' }, { id: 'tiny', type: 'end', text: 'tiny' }, { id: 'small', type: 'end', text: 'small' },
    ]);
    const run = async (a: string) => {
      const r1 = await advance(f, initialState(f), null, eff());
      return (await advance(f, r1.state, { text: a }, eff())).outputs[0];
    };
    expect(await run('5000')).toMatchObject({ text: 'big' });
    expect(await run('5')).toMatchObject({ text: 'tiny' });
    expect(await run('100')).toMatchObject({ text: 'small' });
  });

  it('answers with AI, cites sources, and exits on a keyword', async () => {
    const f = flow([{ id: 'n1', type: 'ai_answer', text: 'Ask me anything', maxTurns: 3, next: 'bye' }, { id: 'bye', type: 'end', text: 'Bye' }]);
    const e = eff(async (q) => ({ answer: `A:${q}`, citations: [{ title: 'FAQ' }] }));
    let r = await advance(f, initialState(f), null, e);
    expect(r.outputs).toEqual([{ kind: 'text', text: 'Ask me anything' }]);
    r = await advance(f, r.state, { text: 'fees?' }, e);
    expect(r.outputs[0]).toEqual({ kind: 'text', text: 'A:fees?\n\nSources: FAQ' });
    expect(r.status).toBe('ACTIVE');
    r = await advance(f, r.state, { text: 'agent' }, e);
    expect(r.status).toBe('DONE');
    expect(r.outputs).toEqual([{ kind: 'end', text: 'Bye' }]);
  });

  it('answers the message that started the session when the AI node has no prompt', async () => {
    const f = flow([{ id: 'n1', type: 'ai_answer', maxTurns: 2, next: null }]);
    const r = await advance(f, initialState(f, 'Where is my order?'), null, eff(async (q) => ({ answer: `A:${q}` })));
    expect(r.outputs).toEqual([{ kind: 'text', text: 'A:Where is my order?' }]);
    expect(r.state.waiting).toBe('ai');
  });

  it('falls through when the AI has no answer', async () => {
    const f = flow([{ id: 'n1', type: 'ai_answer', text: 'Ask', noAnswerNext: 'h' }, { id: 'h', type: 'handoff' }]);
    let r = await advance(f, initialState(f), null, eff());
    r = await advance(f, r.state, { text: 'q' }, eff());
    expect(r.status).toBe('HANDED_OFF');
  });

  it('guards against loops that never wait', async () => {
    const f = flow([{ id: 'n1', type: 'message', text: 'again', next: 'n1' }]);
    const r = await advance(f, initialState(f), null, eff());
    expect(r.status).toBe('HANDED_OFF');
    expect(r.outputs.length).toBeLessThan(50);
  });

  it('renders templates and leaves unknown paths empty', () => {
    expect(render('Hi {{vars.a}}-{{vars.b}}-{{contact.x.y}}', { vars: { a: '1' }, contact: {} })).toBe('Hi 1--');
  });

  it('validates flows before they can go live', () => {
    expect(validateFlow(lead)).toEqual([]);
    expect(validateFlow(flow([{ id: 'n1', type: 'message', text: 'x', next: 'gone' }]))).toEqual(['Node "n1" points to missing node "gone"']);
    expect(validateFlow(flow([{ id: 'n1', type: 'end' }, { id: 'n1', type: 'end' }]))).toContain('Duplicate node id "n1"');
    expect(validateFlow(flow([{ id: 'n1', type: 'end' }, { id: 'orphan', type: 'end' }]))).toEqual(['Node "orphan" is not reachable from the start']);
    expect(validateFlow(BotFlow.parse({ start: null, nodes: [] }))).toEqual(['The flow has no start node']);
    expect(() => BotFlow.parse({ start: 'a', nodes: [{ id: 'a', type: 'question', text: 'x', variable: 'bad name' }] })).toThrow();
  });
});

// ---- USSD engine ----------------------------------------------------------------------------------------------------

describe('USSD engine', () => {
  const tree = UssdTree.parse({
    start: 'm',
    nodes: [
      { id: 'm', type: 'menu', text: 'Welcome', options: [{ label: 'Open account', next: 'name' }, { label: 'Callback', next: 'cb' }] },
      { id: 'name', type: 'input', text: 'Your name?', variable: 'name', next: 'lead' },
      { id: 'lead', type: 'action', action: 'capture_lead', params: { name: '{{vars.name}}' }, next: 'sms' },
      { id: 'sms', type: 'action', action: 'send_sms', params: { text: 'Thanks {{vars.name}}' }, next: 'done' },
      { id: 'done', type: 'end', text: 'Thanks {{vars.name}}. We will call {{phone}}.' },
      { id: 'cb', type: 'end', text: 'Bye' },
    ],
  });

  it('shows the first screen for an empty chain', () => {
    expect(runUssd(tree, [])).toMatchObject({ kind: 'CON', text: 'Welcome\n1. Open account\n2. Callback' });
  });
  it('replays the chain, collects input and reports actions once reached', () => {
    expect(runUssd(tree, ['1'])).toMatchObject({ kind: 'CON', text: 'Your name?' });
    const r = runUssd(tree, ['1', 'Ada Obi'], { phone: '+2348031234567' });
    expect(r.kind).toBe('END');
    expect(r.text).toBe('Thanks Ada Obi. We will call +2348031234567.');
    expect(r.actions.map((a) => a.action)).toEqual(['capture_lead', 'send_sms']);
    expect(r.actions[1]!.params.text).toBe('Thanks Ada Obi');
    expect(r.vars.name).toBe('Ada Obi');
  });
  it('re-shows the menu with a message on an invalid choice', () => {
    const r = runUssd(tree, ['7']);
    expect(r.kind).toBe('CON');
    expect(r.text.startsWith('Invalid choice.\nWelcome')).toBe(true);
    expect(runUssd(tree, ['7', '2']).text).toBe('Bye');
  });
  it('ends politely when the tree is broken', () => {
    expect(runUssd(UssdTree.parse({ start: 'x', nodes: [] }), []).kind).toBe('END');
  });
  it('validates trees', () => {
    expect(validateTree(tree)).toEqual([]);
    expect(validateTree(UssdTree.parse({ start: 'a', nodes: [{ id: 'a', type: 'input', text: 'x', variable: 'v', next: 'zz' }] }))).toEqual(['Node "a" points to missing node "zz"']);
    expect(validateTree(UssdTree.parse({ start: null, nodes: [] }))).toEqual(['The menu needs a valid start node']);
  });
  it('keeps screens inside the 182-character USSD limit', () => {
    expect(runUssd(UssdTree.parse({ start: 'a', nodes: [{ id: 'a', type: 'input', text: 'x'.repeat(160), variable: 'v', next: null }] }), []).text.length).toBeLessThanOrEqual(182);
  });
});
