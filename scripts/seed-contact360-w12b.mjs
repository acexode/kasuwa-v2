#!/usr/bin/env node
// Contact 360 demo data (W12-B): one well-known contact marked VIP, won deals, a DND number, a consent history,
// a Yoruba conversation and two recorded calls, so the new record-page pieces have something to show.
//   node scripts/seed-contact360-w12b.mjs        (needs the API and the demo seed; safe to repeat)
// Calls and the conversation are written with SQL because the demo has no telephony provider or WhatsApp account
// (reads DATABASE_OWNER_URL from .env, like the other SQL seeds).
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
const ensure = async (object, filter, body) => (await find(object, filter)) ?? (await call('POST', `/records/${object}`, body)).data;

const company = await ensure('company', { name: { eq: 'Adebayo & Sons Distribution' } }, { name: 'Adebayo & Sons Distribution' });
const phone = '+2348065550190';
const person = await ensure('person', { 'emails.primaryEmail': { eq: 'olayinka@adebayosons.ng' } }, {
  name: { firstName: 'Ọláyínká', lastName: 'Adébáyọ̀' }, jobTitle: 'Head of Procurement', city: 'Lagos', companyId: company.id, vip: true, preferredLanguage: 'yo',
  emails: { primaryEmail: 'olayinka@adebayosons.ng', additionalEmails: [] }, phones: { primaryPhoneNumber: phone, primaryPhoneCountryCode: 'NG', additionalPhones: [] },
});
const pid = person.id;
await call('PATCH', `/records/person/${pid}`, { vip: true, preferredLanguage: 'yo' });
console.log('contact', pid);

const deal = (name, stage, closeDate, amount, extra = {}) => ensure('opportunity', { name: { eq: name } }, { name, stage, closeDate, amount: { amountMinor: String(amount * 100), currencyCode: 'NGN' }, pointOfContactId: pid, companyId: company.id, ...extra });
await deal('Outlet ordering, 220 outlets', 'PROPOSAL', '2026-12-19', 18_500_000);
await deal('Van fleet tracking', 'NEGOTIATION', '2026-12-12', 31_700_000);
await deal('First dispatch contract', 'WON', '2019-03-14', 4_200_000, { winLossReason: 'PRICE' });

await call('POST', '/consent/dnd', { numbers: [phone], source: 'NCC', reason: 'NCC DND register' });

const ledger = (await call('GET', `/consent/people/${pid}`)).data.ledger;
if (!ledger.length) {
  await call('POST', `/consent/people/${pid}/grant`, { purpose: 'marketing', channel: 'WHATSAPP', source: 'Replied YES to the opt-in message', textVersion: 'wa-optin-v2' });
  await call('POST', `/consent/people/${pid}/grant`, { purpose: 'marketing', channel: 'SMS', source: 'Signed order form', textVersion: 'form-v1' });
  await call('POST', `/consent/people/${pid}/withdraw`, { purpose: 'marketing', channel: 'SMS', source: 'Asked to stop promotional texts' });
  await call('POST', `/consent/people/${pid}/grant`, { purpose: 'service', channel: 'VOICE', source: 'Verbal consent at start of call', textVersion: 'call-script-v3' });
}

const db = new Client({ connectionString: env.DATABASE_OWNER_URL });
await db.connect();
try {
  const t = (await db.query(`select id from tenant where slug = $1`, [TENANT])).rows[0].id;
  await db.query(`begin`);
  await db.query(`select set_config('app.tenant_id', $1, true), set_config('app.programme_ids', '*', true)`, [t]);
  const hasConv = (await db.query(`select 1 from conversation where person_id = $1 and language = 'yo'`, [pid])).rowCount;
  if (!hasConv) await db.query(`insert into conversation (tenant_id, person_id, channel, language, subject, last_message_at, contact_address) values ($1, $2, 'WHATSAPP', 'yo', 'Price list', now(), $3)`, [t, pid, phone]);
  const calls = [
    ['demo-w12b-call-1', 'OUTBOUND', 445, "now() - interval '1 day 2 hours'"],
    ['demo-w12b-call-2', 'INBOUND', 192, "now() - interval '6 days'"],
  ];
  for (const [ext, dir, secs, at] of calls) {
    if ((await db.query(`select 1 from call_record where external_call_id = $1`, [ext])).rowCount) continue;
    const c = (await db.query(
      `insert into call_record (tenant_id, direction, status, from_number, to_number, started_at, ended_at, duration_seconds, talk_seconds, recording_ref, external_call_id, provider, person_id, company_id)
       values ($1, $2, 'COMPLETED', '+2348000000000', $3, ${at}, ${at} + make_interval(secs => $4), $4, $4, $5, $5, 'dialler', $6, $7) returning id`,
      [t, dir, phone, secs, ext, pid, company.id])).rows[0].id;
    await db.query(
      `insert into timeline_activity (tenant_id, name, properties, happened_at, target_object, target_id, linked_object, linked_id, linked_cached_name)
       values ($1, 'call.ended', $2::jsonb, ${at}, 'person', $3, 'call', $4, $5)`,
      [t, JSON.stringify({ callId: c, direction: dir, status: 'COMPLETED', durationSeconds: secs, actor: { type: 'user', id: 'demo' } }), pid, c, phone]);
  }
  await db.query(`commit`);
} catch (e) {
  await db.query(`rollback`).catch(() => undefined);
  throw e;
} finally {
  await db.end();
}
console.log(`done: open /${TENANT}/objects/person/${pid}`);
