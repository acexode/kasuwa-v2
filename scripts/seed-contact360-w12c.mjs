#!/usr/bin/env node
// Contact 360 demo data (W12-C), on top of the W12-B seed: a WhatsApp conversation with the customer's own lines, a call
// transcript with a promise in it, two invoices (one paid by bank transfer, one overdue), a ticket with an SLA, an internal note
// and an address with a landmark, so the timeline, the right column and the next best action have real rows to show.
//   node scripts/seed-contact360-w12c.mjs        (needs the API, the demo seed and the W12-B seed; safe to repeat)
// Messages, transcripts, invoices and payments are written with SQL (no WhatsApp, telephony or payment provider in the demo).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Client } = require('pg');
const API = process.env.KASUWA_API ?? 'http://127.0.0.1:4100/api/v1';
const TENANT = process.env.KASUWA_TENANT ?? 'demo-workspace';
const EMAIL = process.env.KASUWA_EMAIL ?? 'demo@kasuwa.local';
const PASSWORD = process.env.KASUWA_PASSWORD ?? 'Kasuwa-Demo-2026!';

const env = Object.fromEntries(readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const login = await (await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }) })).json();
if (!login.accessToken) throw new Error('login failed');
const call = async (method, path, body) => {
  const res = await fetch(`${API}${path}`, { method, headers: { authorization: `Bearer ${login.accessToken}`, 'x-kasuwa-tenant': TENANT, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(json).slice(0, 300)}`);
  return json;
};
const find = async (object, filter) => (await call('POST', `/records/${object}/query`, { filter, limit: 1 })).data[0];

const person = await find('person', { 'emails.primaryEmail': { eq: 'olayinka@adebayosons.ng' } });
if (!person) throw new Error('run the W12-B seed first');
const pid = person.id;
const company = await find('company', { name: { eq: 'Adebayo & Sons Distribution' } });

await call('PATCH', `/records/person/${pid}`, { address: { street1: '14 Allen Avenue, Ikeja', city: 'Lagos', lga: 'Ikeja LGA', state: 'Lagos', landmark: 'opposite the Mobil filling station' } });

let ticket = await find('ticket', { subject: { eq: 'Invoice query' } });
if (!ticket) {
  const due = new Date(Date.now() + 3 * 3600_000 + 60_000).toISOString();
  ticket = (await call('POST', '/records/ticket', { subject: 'Invoice query', status: 'open', contactId: pid, accountId: company?.id, resolutionDueAt: due })).data;
}
const notes = (await call('GET', `/notes?object=person&id=${pid}`)).data;
let note = notes.find((n) => n.title === 'Finance approved the PO');
if (!note) {
  note = (await call('POST', '/notes', { title: 'Finance approved the PO', body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Finance approved Thursday. @Tunde please prep the Abuja delivery terms.' }] }] }, targets: [{ object: 'person', id: pid }] })).data;
}

const db = new Client({ connectionString: env.DATABASE_OWNER_URL });
await db.connect();
try {
  const t = (await db.query(`select id from tenant where slug = $1`, [TENANT])).rows[0].id;
  await db.query(`begin`);
  await db.query(`select set_config('app.tenant_id', $1, true), set_config('app.programme_ids', '*', true)`, [t]);

  const me = (await db.query(`select m.id from tenant_member m where m.tenant_id = $1 order by m.created_at limit 1`, [t])).rows[0];

  // WhatsApp conversation: this morning, customer first.
  const conv = (await db.query(`select id from conversation where person_id = $1 and channel = 'WHATSAPP' order by created_at limit 1`, [pid])).rows[0];
  if (conv && !(await db.query(`select 1 from chat_message where conversation_id = $1`, [conv.id])).rowCount) {
    const lines = [
      ['IN', 'CUSTOMER', 'Good morning. Can you resend the outlet price list? Our MD wants to see it before Friday.', '3 hours 40 minutes'],
      ['OUT', 'AGENT', 'Sending it now, with the 220-outlet discount applied.', '3 hours 33 minutes'],
      ['IN', 'CUSTOMER', 'E sé. Received, I will revert after the meeting.', '3 hours 29 minutes'],
    ];
    for (const [dir, who, body, ago] of lines) {
      await db.query(
        `insert into chat_message (tenant_id, conversation_id, direction, sender_type, body, status, sender_member_id, created_at, sent_at) values ($1, $2, $3, $4, $5, 'SENT', $6, now() - $7::interval, now() - $7::interval)`,
        [t, conv.id, dir, who, body, dir === 'OUT' ? me.id : null, ago]);
    }
    await db.query(`update conversation set status = 'OPEN', last_inbound_at = now() - interval '3 hours 29 minutes', last_message_at = now() - interval '3 hours 29 minutes', last_message_preview = 'E sé. Received, I will revert after the meeting.' where id = $1`, [conv.id]);
  }

  // Transcript with a promise on the most recent call.
  const c1 = (await db.query(`select id from call_record where external_call_id = 'demo-w12b-call-1'`)).rows[0];
  if (c1 && !(await db.query(`select 1 from call_transcript where call_id = $1`, [c1.id])).rowCount) {
    const lines = [
      { speaker: 'customer', text: 'Please can you hold the outlet price list until Friday while finance approves the PO?', atMs: 4000 },
      { speaker: 'customer', text: 'We also need delivery to the new Abuja warehouse from January.', atMs: 21000 },
      { speaker: 'agent', text: 'Understood. I will send the revised list by 17:00 today.', atMs: 40000 },
    ];
    await db.query(`insert into call_transcript (tenant_id, call_id, lines) values ($1, $2, $3::jsonb)`, [t, c1.id, JSON.stringify(lines)]);
  }

  // Invoices: one paid by bank transfer yesterday, one overdue.
  const inv = async (number, status, issue, due, total, balance, paid) => {
    const got = (await db.query(`select id from invoice where invoice_number = $1`, [number])).rows[0];
    if (got) return got.id;
    const money = (n) => JSON.stringify({ amountMinor: String(n * 100), currencyCode: 'NGN' });
    return (await db.query(
      `insert into invoice (tenant_id, contact_id, company_id, kind, status, invoice_number, currency, issue_date, due_date, payment_terms_days, total, amount_paid, balance_due)
       values ($1, $2, $3, 'INVOICE', $4, $5, 'NGN', current_date + $6::int, current_date + $7::int, 30, $8::jsonb, $9::jsonb, $10::jsonb) returning id`,
      [t, pid, company?.id ?? null, status, number, issue, due, money(total), money(paid), money(balance)])).rows[0].id;
  };
  const paidInv = await inv('INV-7720', 'PAID', -40, -10, 450_000, 0, 450_000);
  await inv('INV-7741', 'ISSUED', -12, -1, 1_250_000, 1_250_000, 0);
  if (!(await db.query(`select 1 from payment where reference = 'PAY-98213'`)).rowCount) {
    await db.query(
      `insert into payment (tenant_id, invoice_id, amount, provider, reference, status, method, paid_at, raw)
       values ($1, $2, $3::jsonb, 'paystack', 'PAY-98213', 'SUCCEEDED', 'bank_transfer', now() - interval '1 day 17 hours', '{"bank":"GTBank"}'::jsonb)`,
      [t, paidInv, JSON.stringify({ amountMinor: '45000000', currencyCode: 'NGN' })]);
  }
  // The demo runs without the event dispatcher, so the timeline row the note would get is written here.
  await db.query(`delete from timeline_activity where target_id = $1 and name = 'linked-note.created' and linked_id <> $2`, [pid, note.id]);
  if (!(await db.query(`select 1 from timeline_activity where linked_id = $1 and target_id = $2`, [note.id, pid])).rowCount) {
    await db.query(
      `insert into timeline_activity (tenant_id, name, properties, happened_at, target_object, target_id, linked_object, linked_id, linked_cached_name)
       values ($1, 'linked-note.created', '{}'::jsonb, now() - interval '1 day 6 hours', 'person', $2, 'note', $3, $4)`,
      [t, pid, note.id, note.title]);
  }
  await db.query(`commit`);
  console.log('contact360 w12c seed done', pid);
} catch (e) {
  await db.query(`rollback`).catch(() => undefined);
  throw e;
} finally {
  await db.end();
}
