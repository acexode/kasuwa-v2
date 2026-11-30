import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { chooseLanguage, preferredChannelOf } from '../../src/modules/contact360/profile.service';
import { bodyOf, splitThreads } from '../../src/modules/contact360/feed.service';
import { findPromise, pickNextAction, windowLeft } from '../../src/modules/contact360/next-action.rules';
import { addMember, api, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let db: DbService;

const person = async (extra: Record<string, unknown> = {}) => {
  const r = await A.post('/records/person', { name: { firstName: 'Ola', lastName: 'Ade' }, ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.data.id as string;
};
const inTenant = <T>(fn: (tx: Parameters<Parameters<DbService['withTenantTx']>[1]>[0]) => Promise<T>) => db.withTenantTx(systemContext(t.tenantId), fn);
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

beforeAll(async () => {
  app = await startApp();
  db = app.get(DbService);
  t = await signup(app);
  A = api(app, t.token, t.slug);
});
afterAll(async () => {
  await app.close();
});

describe('pure rules', () => {
  it('the field wins over the conversation language', () => {
    expect(chooseLanguage('yo', 'fr')).toEqual({ language: 'yo', source: 'field' });
    expect(chooseLanguage(null, 'fr')).toEqual({ language: 'fr', source: 'conversation' });
    expect(chooseLanguage('', undefined)).toEqual({ language: null, source: null });
  });

  it('preferred channel is the most used one, and the hour needs three messages', () => {
    expect(preferredChannelOf([])).toBeNull();
    expect(preferredChannelOf([{ channel: 'SMS', hour: 9 }, { channel: 'WHATSAPP', hour: 14 }, { channel: 'WHATSAPP', hour: 14 }])).toEqual({ channel: 'WHATSAPP', hour: null });
    expect(preferredChannelOf([{ channel: 'WHATSAPP', hour: 14 }, { channel: 'WHATSAPP', hour: 14 }, { channel: 'WHATSAPP', hour: 9 }])).toEqual({ channel: 'WHATSAPP', hour: 14 });
  });

  it('cuts a conversation into threads at long gaps', () => {
    const m = (id: string, at: string) => ({ id, direction: 'IN' as const, speaker: 'x', body: id, at });
    const out = splitThreads([m('a', '2026-11-29T10:00:00Z'), m('b', '2026-11-29T10:20:00Z'), m('c', '2026-11-29T18:00:00Z')]);
    expect(out.map((th) => th.map((x) => x.id))).toEqual([['a', 'b'], ['c']]);
    expect(bodyOf({ body: null, kind: 'IMAGE' })).toBe('[image]');
    expect(bodyOf({ body: ' hi ', kind: 'TEXT' })).toBe(' hi ');
  });

  it('finds a promise only in an agent line', () => {
    expect(findPromise([{ speaker: 'customer', text: 'I will send it' }])).toBeNull();
    expect(findPromise([{ speaker: 'agent', text: 'Okay, I will send the revised list by 17:00.' }, { speaker: 'customer', text: 'Thanks' }])).toContain('revised list');
    expect(findPromise([{ speaker: 'agent', text: "We'll revert tomorrow" }])).toBe("We'll revert tomorrow");
    expect(findPromise([{ speaker: 'agent', text: 'How can I help?' }])).toBeNull();
  });

  it('picks a promise, then a waiting customer, then an overdue invoice, and skips what was put off', () => {
    const facts = {
      promise: { callId: 'c1', at: '2026-11-29T09:30:00Z', quote: 'I will send it' },
      replyOwed: { conversationId: 'v1', channel: 'WHATSAPP' as const, lastInboundAt: '2026-11-29T10:00:00Z', preview: 'hello', windowMinutesLeft: 60 },
      overdue: { invoiceId: 'i1', number: 'INV-1', dueDate: '2026-11-01', amountMinor: '100', currency: 'NGN' },
    };
    expect(pickNextAction(facts)?.rule).toBe('promise');
    expect(pickNextAction(facts, new Set(['promise:c1']))?.rule).toBe('reply_owed');
    expect(pickNextAction(facts, new Set(['promise:c1', `reply_owed:v1:${facts.replyOwed.lastInboundAt}`]))?.rule).toBe('invoice_overdue');
    expect(pickNextAction(facts, new Set(['promise:c1', `reply_owed:v1:${facts.replyOwed.lastInboundAt}`, 'invoice_overdue:i1']))).toBeNull();
    expect(pickNextAction({ promise: null, replyOwed: null, overdue: null })).toBeNull();
  });

  it('does not ask for a WhatsApp reply once the window is closed', () => {
    const closed = { promise: null, overdue: null, replyOwed: { conversationId: 'v', channel: 'WHATSAPP' as const, lastInboundAt: '2026-11-01T10:00:00Z', preview: null, windowMinutesLeft: 0 } };
    expect(pickNextAction(closed)).toBeNull();
    expect(pickNextAction({ ...closed, replyOwed: { ...closed.replyOwed, channel: 'SMS', windowMinutesLeft: null } })?.rule).toBe('reply_owed');
    expect(windowLeft(hoursAgo(1), new Date())).toBeGreaterThan(22 * 60);
    expect(windowLeft(hoursAgo(30), new Date())).toBe(0);
  });
});

describe('VIP, preferred language and address are contact fields', () => {
  it('stores and returns them, and rejects a language that is not on the list', async () => {
    const id = await person({ vip: true, preferredLanguage: 'yo', address: { street1: '14 Allen Avenue', city: 'Ikeja', lga: 'Ikeja LGA', landmark: 'Opposite the Mobil station' } });
    const r = (await A.get(`/records/person/${id}`)).body.data;
    expect(r.vip).toBe(true);
    expect(r.preferredLanguage).toBe('yo');
    expect(r.address.landmark).toBe('Opposite the Mobil station');
    expect((await A.post('/records/person', { name: { firstName: 'X', lastName: 'Y' }, preferredLanguage: 'klingon' })).status).toBeGreaterThanOrEqual(400);
  });

  it('profile reads the field, falling back to the latest conversation language only when it is empty', async () => {
    const withField = await person({ preferredLanguage: 'ha' });
    const without = await person();
    for (const id of [withField, without]) await inTenant((tx) => tx.execute(sql`insert into conversation (tenant_id, person_id, language, channel, last_message_at) values (${t.tenantId}, ${id}, 'fr', 'WHATSAPP', now())`));
    expect((await A.get(`/contacts/${withField}/profile`)).body.data).toMatchObject({ language: 'ha', languageSource: 'field' });
    expect((await A.get(`/contacts/${without}/profile`)).body.data).toMatchObject({ language: 'fr', languageSource: 'conversation' });
  });

  it('the backfill moves VIP tags to the field and keeps other tags', async () => {
    const vip = (await A.post('/records/tag', { name: ' VIP ' })).body.data.id as string;
    const lagos = (await A.post('/records/tag', { name: 'Lagos' })).body.data.id as string;
    const tagged = await person({ tagIds: [vip, lagos] });
    const plain = await person({ tagIds: [lagos] });
    const sqlText = readFileSync(resolve(__dirname, '../../../../db/migrations/20261218010000_w12c_person_vip_language.sql'), 'utf8');
    const block = sqlText.slice(sqlText.indexOf('do $$'), sqlText.indexOf('$$;', sqlText.indexOf('end loop;')) + 3);
    await db.ownerDb.execute(sql.raw(block));
    const a = (await A.get(`/records/person/${tagged}`)).body.data;
    expect(a.vip).toBe(true);
    expect(a.tagIds).toEqual([lagos]);
    const b = (await A.get(`/records/person/${plain}`)).body.data;
    expect(b.vip).toBe(false);
    expect(b.tagIds).toEqual([lagos]);
  });
});

describe('conversation threads', () => {
  it('groups a conversation into threads with speaker lines and times', async () => {
    const id = await person();
    const conv = await inTenant(async (tx) => {
      const r = await tx.execute(sql`insert into conversation (tenant_id, person_id, channel, status, last_message_at, last_inbound_at) values (${t.tenantId}, ${id}, 'WHATSAPP', 'OPEN', now(), now()) returning id`);
      return (r.rows[0] as { id: string }).id;
    });
    const add = (direction: string, body: string, ago: number) => inTenant((tx) => tx.execute(sql`insert into chat_message (tenant_id, conversation_id, direction, sender_type, body, created_at) values (${t.tenantId}, ${conv}, ${direction}, ${direction === 'IN' ? 'CUSTOMER' : 'AGENT'}, ${body}, ${hoursAgo(ago)}::timestamptz)`));
    await add('IN', 'Good morning, can you resend the price list?', 30);
    await add('OUT', 'Sending it now', 29.9);
    await add('IN', 'Received', 6);
    const r = await A.get(`/contacts/${id}/conversations`);
    expect(r.status).toBe(200);
    const threads = r.body.data as { channel: string; messages: { direction: string; speaker: string; body: string }[] }[];
    expect(threads).toHaveLength(2);
    expect(threads[0]!.messages.map((m) => m.body)).toEqual(['Received']);
    expect(threads[1]!.messages.map((m) => m.direction)).toEqual(['IN', 'OUT']);
    expect(threads[1]!.messages[0]!.speaker).toBe('Ola');
    expect(threads[1]!.channel).toBe('WHATSAPP');
  });

  it('is empty for a contact without conversations and hidden across tenants', async () => {
    const id = await person();
    expect((await A.get(`/contacts/${id}/conversations`)).body.data).toEqual([]);
    const other = await signup(app);
    expect((await api(app, other.token, other.slug).get(`/contacts/${id}/conversations`)).status).toBe(404);
  });
});

describe('payments received', () => {
  it('lists settled payments of the contact invoices with method, bank and reference', async () => {
    const id = await person();
    const { invoice } = await inTenant(async (tx) => {
      const i = await tx.execute(sql`insert into invoice (tenant_id, contact_id, kind, status, invoice_number, currency, total) values (${t.tenantId}, ${id}, 'INVOICE', 'PAID', 'INV-7720', 'NGN', '{"amountMinor":"45000000","currencyCode":"NGN"}'::jsonb) returning id`);
      const invoiceId = (i.rows[0] as { id: string }).id;
      await tx.execute(sql`insert into payment (tenant_id, invoice_id, amount, provider, reference, status, method, paid_at, raw) values (${t.tenantId}, ${invoiceId}, '{"amountMinor":"45000000","currencyCode":"NGN"}'::jsonb, 'paystack', 'PAY-98213', 'SUCCEEDED', 'bank_transfer', now(), '{"bank":"GTBank"}'::jsonb)`);
      await tx.execute(sql`insert into payment (tenant_id, invoice_id, amount, provider, reference, status, paid_at) values (${t.tenantId}, ${invoiceId}, '{"amountMinor":"1","currencyCode":"NGN"}'::jsonb, 'paystack', 'PAY-FAILED', 'FAILED', now())`);
      return { invoice: invoiceId };
    });
    expect(invoice).toBeTruthy();
    const r = (await A.get(`/contacts/${id}/payments`)).body.data as { amountMinor: string; method: string; bank: string; reference: string; invoiceNumber: string }[];
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ amountMinor: '45000000', method: 'bank_transfer', bank: 'GTBank', reference: 'PAY-98213', invoiceNumber: 'INV-7720' });
    const p = (await A.get(`/contacts/${id}/profile`)).body.data;
    expect(p.paymentTermsDays).toBeNull();
  });
});

describe('next best action', () => {
  const seedCall = (id: string, lines: { speaker: string; text: string }[]) => inTenant(async (tx) => {
    const c = await tx.execute(sql`insert into call_record (tenant_id, person_id, direction, status, started_at) values (${t.tenantId}, ${id}, 'OUTBOUND', 'COMPLETED', now() - interval '1 hour') returning id`);
    const callId = (c.rows[0] as { id: string }).id;
    await tx.execute(sql`insert into call_transcript (tenant_id, call_id, lines) values (${t.tenantId}, ${callId}, ${JSON.stringify(lines)}::jsonb)`);
    return callId;
  });

  it('suggests nothing when there is nothing to act on', async () => {
    const id = await person();
    expect((await A.get(`/contacts/${id}/next-best-action`)).body.data.suggestion).toBeNull();
  });

  it('quotes a promise made on a call, and "Not now" is remembered per member', async () => {
    const id = await person();
    const callId = await seedCall(id, [{ speaker: 'customer', text: 'Please send the price list.' }, { speaker: 'agent', text: 'Sure, I will send the revised list by 17:00.' }]);
    const s = (await A.get(`/contacts/${id}/next-best-action`)).body.data.suggestion;
    expect(s).toMatchObject({ rule: 'promise', key: `promise:${callId}` });
    expect(s.params.quote).toBe('Sure, I will send the revised list by 17:00.');

    const colleague = await addMember(app, t, { role: 'Admin', programmeIds: [t.programmeId] });
    const C = api(app, colleague.token, t.slug);
    expect((await A.post(`/contacts/${id}/next-best-action/dismiss`, { key: s.key })).status).toBe(201);
    expect((await A.get(`/contacts/${id}/next-best-action`)).body.data.suggestion).toBeNull();
    expect((await C.get(`/contacts/${id}/next-best-action`)).body.data.suggestion?.rule).toBe('promise');
  });

  it('asks for a reply when the customer wrote last and the WhatsApp window is open', async () => {
    const id = await person();
    await inTenant(async (tx) => {
      const c = await tx.execute(sql`insert into conversation (tenant_id, person_id, channel, status, last_message_at, last_inbound_at, last_message_preview) values (${t.tenantId}, ${id}, 'WHATSAPP', 'OPEN', now(), now() - interval '2 hours', 'Is it ready?') returning id`);
      const cid = (c.rows[0] as { id: string }).id;
      await tx.execute(sql`insert into chat_message (tenant_id, conversation_id, direction, sender_type, body, created_at) values (${t.tenantId}, ${cid}, 'IN', 'CUSTOMER', 'Is it ready?', now() - interval '2 hours')`);
    });
    const s = (await A.get(`/contacts/${id}/next-best-action`)).body.data.suggestion;
    expect(s).toMatchObject({ rule: 'reply_owed', channel: 'WHATSAPP' });
    expect(s.params.minutesLeft).toBeGreaterThan(21 * 60);
  });

  it('flags an overdue invoice and leaves a paid one alone', async () => {
    const id = await person();
    await inTenant(async (tx) => {
      await tx.execute(sql`insert into invoice (tenant_id, contact_id, kind, status, invoice_number, currency, due_date, balance_due) values (${t.tenantId}, ${id}, 'INVOICE', 'ISSUED', 'INV-7741', 'NGN', current_date - 5, '{"amountMinor":"125000000","currencyCode":"NGN"}'::jsonb)`);
      await tx.execute(sql`insert into invoice (tenant_id, contact_id, kind, status, invoice_number, currency, due_date, balance_due) values (${t.tenantId}, ${id}, 'INVOICE', 'PAID', 'INV-1', 'NGN', current_date - 50, '{"amountMinor":"0","currencyCode":"NGN"}'::jsonb)`);
    });
    const s = (await A.get(`/contacts/${id}/next-best-action`)).body.data.suggestion;
    expect(s).toMatchObject({ rule: 'invoice_overdue' });
    expect(s.params).toMatchObject({ number: 'INV-7741', amountMinor: '125000000' });
  });

  it('only phrases a suggestion that is still current, and never invents one', async () => {
    const id = await person();
    expect((await A.post(`/contacts/${id}/next-best-action/draft`, { key: 'promise:nothing' })).body.data).toEqual({ text: null });
    expect((await A.post(`/contacts/${id}/next-best-action/dismiss`, {})).status).toBe(400);
  });

  it('is hidden across tenants', async () => {
    const id = await person();
    const other = await signup(app);
    const B = api(app, other.token, other.slug);
    expect((await B.get(`/contacts/${id}/next-best-action`)).status).toBe(404);
    expect((await B.post(`/contacts/${id}/next-best-action/dismiss`, { key: 'x' })).status).toBe(404);
  });
});

describe('call summary', () => {
  it('has nothing to say without a transcript', async () => {
    const id = await person();
    const callId = await inTenant(async (tx) => {
      const c = await tx.execute(sql`insert into call_record (tenant_id, person_id, direction, status, started_at) values (${t.tenantId}, ${id}, 'INBOUND', 'COMPLETED', now()) returning id`);
      return (c.rows[0] as { id: string }).id;
    });
    const r = await A.post(`/contacts/${id}/calls/${callId}/summary`);
    expect(r.status).toBe(201);
    expect(r.body.data).toEqual({ summary: null });
  });

  it('refuses a call that belongs to someone else', async () => {
    const id = await person();
    const r = await A.post(`/contacts/${id}/calls/00000000-0000-4000-8000-000000000000/summary`);
    expect(r.status).toBe(404);
  });
});
