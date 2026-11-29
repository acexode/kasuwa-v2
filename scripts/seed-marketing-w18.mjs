#!/usr/bin/env node
/**
 * Marketing demo data for the Segments, Journeys and Broadcasts screens (W18-A). Run after `seed-demo.mjs`:
 *
 *   node scripts/seed-marketing-w18.mjs            # create whatever is missing (safe to repeat)
 *
 * Through the public API: consent grants and withdrawals, DND numbers, person segments, journeys and their enrolments, SMS broadcasts.
 * Straight SQL (tenant context set, like seed-callcentre-board.mjs): two finished WhatsApp broadcasts with deliveries, delivery
 * receipts and replies, because those come from provider webhooks the demo does not have.
 * Override with KASUWA_API, KASUWA_TENANT, KASUWA_EMAIL, KASUWA_PASSWORD, DATABASE_OWNER_URL.
 */
import { readFileSync } from 'node:fs';
import pg from 'pg';

const API = (process.env.KASUWA_API ?? 'http://127.0.0.1:4100/api/v1').replace(/\/$/, '');
const TENANT = process.env.KASUWA_TENANT ?? 'demo-workspace';
const EMAIL = process.env.KASUWA_EMAIL ?? 'demo@kasuwa.local';
const PASSWORD = process.env.KASUWA_PASSWORD ?? 'Kasuwa-Demo-2026!';
let env = {};
try { env = Object.fromEntries(readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])); } catch { /* no .env */ }

let token = null;
async function api(method, path, body) {
  if (!token) {
    const r = await (await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password: PASSWORD, tenant: TENANT }) })).json();
    token = r.accessToken;
    if (!token) throw new Error('login failed');
  }
  const res = await fetch(`${API}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'x-kasuwa-tenant': TENANT, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 200)}`);
  return json;
}
const say = (m) => console.log(m);

// ---- people, consent and DND -----------------------------------------------------------------------------------------
const people = (await api('GET', '/records/person?limit=200')).data;
const cityOf = (p) => String(p.city ?? '');
const NORTH = ['Kano', 'Abuja', 'FCT', 'Kaduna'];
const WEST_AFRICA = ['Accra', 'Tema', 'Kumasi', 'Dakar', 'Abidjan'];
let granted = 0;
for (const [i, p] of people.entries()) {
  const ledger = (await api('GET', `/consent/people/${p.id}`)).data;
  if (JSON.stringify(ledger).includes('demo-w18a')) continue;
  const grant = (channel) => api('POST', `/consent/people/${p.id}/grant`, { purpose: 'marketing', channel, lawfulBasis: 'CONSENT', source: 'demo-w18a', textVersion: 'v1' });
  const withdraw = (channel) => api('POST', `/consent/people/${p.id}/withdraw`, { purpose: 'marketing', channel, source: 'demo-w18a' });
  // The North never opted in on WhatsApp (an import), West Africa has no SMS arrangement; the rest opted in unevenly.
  if (!NORTH.includes(cityOf(p))) await grant('WHATSAPP');
  if (!WEST_AFRICA.includes(cityOf(p)) || i % 3 === 0) await grant('SMS');
  if (i % 8 !== 7) await grant('EMAIL');
  if (i % 11 === 5) await withdraw('WHATSAPP');
  if (i % 17 === 3) await withdraw('SMS');
  granted++;
}
say(`consent: ${granted} people updated`);
const dndNumbers = people.filter((_, i) => i % 13 === 4).map((p) => p.phones?.primaryPhoneNumber).filter(Boolean);
if (dndNumbers.length) await api('POST', '/consent/dnd', { numbers: dndNumbers, source: 'NCC', reason: 'demo-w18a' });
say(`dnd: ${dndNumbers.length} numbers`);

// ---- segments ---------------------------------------------------------------------------------------------------------
const existing = (await api('GET', '/records/segment?limit=100')).data;
async function segment(name, description, rules, mode = 'live') {
  const found = existing.find((s) => s.name === name);
  if (found) return found;
  const created = (await api('POST', '/records/segment', { name, description, objectType: 'person', mode, refreshMinutes: 5, rules })).data;
  await api('POST', `/segments/${created.id}/refresh`);
  say(`segment: ${name}`);
  return created;
}
const contains = (field, value) => ({ [field]: { contains: value } });
const ops = await segment('Kano and Abuja operations leads', 'State is Kano or FCT · job title contains “operations”', { channel: 'whatsapp', groups: [{ filter: { and: [{ city: { in: NORTH } }, contains('jobTitle', 'Operations')] }, related: [], activity: [] }, { filter: { and: [{ city: { in: NORTH } }, contains('jobTitle', 'Manager')] }, related: [], activity: [] }] });
const ghana = existing.find((s) => s.name === 'Ghana and francophone contacts') ?? await segment('Ghana and francophone contacts', 'Country is Ghana, Côte d’Ivoire or Senegal', { channel: 'whatsapp', groups: [{ filter: { city: { in: WEST_AFRICA } }, related: [], activity: [] }] });
const lagos = await segment('Lagos retailers, not on Order Hub', 'City is Lagos · no open Order Hub deal', { channel: 'whatsapp', groups: [{ filter: { city: { eq: 'Lagos' } }, related: [], activity: [] }] });
const deciders = await segment('Hot and warm contacts', 'Chief or Director level contacts', { channel: 'whatsapp', groups: [{ filter: contains('jobTitle', 'Chief'), related: [], activity: [] }, { filter: contains('jobTitle', 'Director'), related: [], activity: [] }, { filter: contains('jobTitle', 'Head'), related: [], activity: [] }] });
await segment('Lapsed data customers', 'Imported from CSV on 12 Nov', { channel: 'sms', groups: [{ filter: { city: { in: ['Ibadan', 'Port Harcourt', 'Enugu'] } }, related: [], activity: [] }] }, 'static');
await segment('Haulage accounts', 'Account name contains Haulage', { channel: 'whatsapp', groups: [{ filter: {}, related: [{ object: 'company', direction: 'forward', via: 'companyId', match: 'any', filter: { name: { contains: 'Haulage' } } }], activity: [] }] });

// ---- journeys ---------------------------------------------------------------------------------------------------------
const journeys = (await api('GET', '/records/journey?limit=100')).data;
async function journey(name, description, status, entry, definition, goal) {
  let j = journeys.find((x) => x.name === name);
  if (!j) { j = (await api('POST', '/records/journey', { name, description, status: 'draft', entry, definition, goal, allowReenrol: false })).data; say(`journey: ${name}`); }
  if (status === 'active' && j.status !== 'active') await api('POST', `/marketing/journeys/${j.id}/activate`);
  if (status === 'paused' && j.status !== 'paused') { if (j.status !== 'active') await api('POST', `/marketing/journeys/${j.id}/activate`); await api('POST', `/marketing/journeys/${j.id}/pause`); }
  return j;
}
const followUp = await journey('Order Hub demo follow-up', 'Thank the lead on WhatsApp, wait for a reply, then hand over or nudge by SMS.', 'active', { kind: 'segment', segmentId: deciders.id }, {
  start: 's1',
  steps: [
    { id: 's1', type: 'send_whatsapp', settings: { template: { name: 'demo_followup_v2', language: 'en' }, text: 'Hi {{person.name.firstName|there}}, thanks for asking about Order Hub. Someone from our team will call you within a day.' }, next: 's2', x: 0, y: 0 },
    { id: 's2', type: 'wait', settings: { days: 2 }, next: 's3' },
    { id: 's3', type: 'branch', condition: { kind: 'engagement', event: 'email_clicked', withinHours: 72 }, yes: 's4', no: 's5' },
    { id: 's4', type: 'notify_owner', settings: { title: 'Call to book the demo', body: 'This contact engaged with the follow-up.' }, next: null },
    { id: 's5', type: 'send_sms', settings: { text: 'Hi, a 20 minute Order Hub demo can show you how it works. Reply YES to book.' }, next: 's6' },
    { id: 's6', type: 'wait', settings: { days: 3 }, next: null },
  ],
}, { kind: 'engagement', event: 'form_submitted' });
await journey('Welcome: new decision makers', 'WhatsApp intro, a short wait and a check for engagement.', 'active', { kind: 'segment', segmentId: ops.id }, {
  start: 'a1',
  steps: [
    { id: 'a1', type: 'send_whatsapp', settings: { template: { name: 'kasuwa_intro', language: 'en' } }, next: 'a2' },
    { id: 'a2', type: 'wait', settings: { days: 1 }, next: 'a3' },
    { id: 'a3', type: 'branch', condition: { kind: 'score', min: 50 }, yes: 'a4', no: null },
    { id: 'a4', type: 'notify_owner', settings: { title: 'Warm lead' }, next: null },
  ],
}, { kind: 'engagement', event: 'form_submitted' });
await journey('Trial ending nudge', 'Seven days before a trial ends.', 'paused', { kind: 'event', event: 'form_submitted' }, {
  start: 't1',
  steps: [
    { id: 't1', type: 'send_email', settings: { fromEmail: 'hello@kasuwa.local', subject: 'Your trial ends soon', html: '<p>Hi {{person.name.firstName|there}}, your trial ends in 7 days.</p>' }, next: 't2' },
    { id: 't2', type: 'wait', settings: { days: 2 }, next: 't3' },
    { id: 't3', type: 'send_whatsapp', settings: { text: 'Quick reminder about your trial.' }, next: 't4' },
    { id: 't4', type: 'send_sms', settings: { text: 'Your trial ends in 5 days.' }, next: null },
  ],
});
await journey('Win back lapsed customers', 'A draft journey.', 'draft', { kind: 'manual' }, { start: 'w1', steps: [{ id: 'w1', type: 'send_whatsapp', settings: { text: 'We miss you.' }, next: null }] });
const enrolled = (await api('GET', `/marketing/journeys/${followUp.id}/stats`)).data.enrolled;
if (!enrolled) {
  const ids = people.slice(0, 30).map((p) => p.id);
  try { say(`enrol: ${JSON.stringify((await api('POST', `/marketing/journeys/${followUp.id}/enrol`, { personIds: ids })).data)}`); } catch (e) { say(`enrol skipped: ${e.message}`); }
}

// ---- broadcasts --------------------------------------------------------------------------------------------------------
const casts = (await api('GET', '/marketing/broadcasts')).data;
async function draft(name, channel, segmentId, template) {
  if (casts.find((b) => b.name === name)) return;
  await api('POST', '/marketing/broadcasts', { name, channel, segmentId, template });
  say(`broadcast: ${name}`);
}
await draft('Order Hub launch: Kano and Abuja', 'sms', ops.id, { language: 'en', body: 'Kasuwa Order Hub: let customers order on WhatsApp any time. First month free. Reply STOP to opt out.' });
await draft('December price update', 'whatsapp', deciders.id, { name: 'december_prices', language: 'en', params: ['{{person.name.firstName|there}}', 'price'] });

// Finished WhatsApp broadcasts with receipts and replies (SQL: these come from provider webhooks).
const db = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL ?? env.DATABASE_OWNER_URL });
await db.connect();
try {
  await db.query('begin');
  const t = (await db.query('select id from tenant where slug = $1', [TENANT])).rows[0];
  await db.query(`select set_config('app.tenant_id', $1, true), set_config('app.programme_ids', '*', true)`, [t.id]);
  const acct = (await db.query(`select id from channel_account where kind = 'WHATSAPP' and deleted_at is null limit 1`)).rows[0];
  // Message prices are list prices in US dollars; this rate (the design uses 1,540) lets the cost read in naira.
  await db.query(`insert into fx_rate (tenant_id, rate_date, base, quote, rate, source) values ($1, current_date, 'USD', 'NGN', 1540, 'demo-w18a') on conflict do nothing`, [t.id]);
  // Approved WhatsApp templates the journeys and broadcasts can pick (a real tenant syncs these from Meta).
  const templates = [
    ['demo_followup_v2', 'UTILITY', 'Hi {{1}}, thanks for asking about Order Hub. {{2}} from our team will call you within a day to set up your demo. Reply here with a good time.', ['Pick a time']],
    ['december_prices', 'MARKETING', 'Hi {{1}}, from 1 December contact centre seats are ₦85,000 a month, locked for 12 months if you sign by {{2}}.', ['See the new prices', 'Stop promotions']],
    ['orderhub_launch_ng', 'MARKETING', 'Hello {{1}}, your customers can now order from {{2}} on WhatsApp, any time, even after you close. Order Hub costs ₦5,000 a month per outlet, and your first month is free. Reply STOP to opt out.', ['Book a demo', 'See how it works']],
    ['demo_bundles', 'MARKETING', 'Hi {{1}}, our data bundles are on offer this weekend only.', ['Buy now']],
  ];
  for (const [name, category, text, buttons] of templates) {
    if (!acct || (await db.query('select 1 from channel_template where channel_account_id = $1 and name = $2 and language = $3', [acct.id, name, 'en'])).rowCount) continue;
    await db.query(`insert into channel_template (tenant_id, channel_account_id, name, language, category, status, components) values ($1, $2, $3, 'en', $4, 'APPROVED', $5::jsonb)`,
      [t.id, acct.id, name, category, JSON.stringify([{ type: 'BODY', text }, { type: 'BUTTONS', buttons: buttons.map((b) => ({ type: 'QUICK_REPLY', text: b })) }])]);
    say(`template: ${name}`);
  }
  const history = [
    { name: 'Black Friday data bundles', segment: ghana.id, at: '2026-11-27 10:00+00', n: 42, deliveredPct: 0.96, readPct: 0.71, replyPct: 0.09, cost: 17623840 },
    { name: 'Ghana roaming offer', segment: ghana.id, at: '2026-11-14 11:00+00', n: 30, deliveredPct: 0.94, readPct: 0.66, replyPct: 0.07, cost: 1274156 },
  ];
  for (const h of history) {
    if ((await db.query('select 1 from broadcast where name = $1 and tenant_id = $2', [h.name, t.id])).rowCount) continue;
    const b = (await db.query(
      `insert into broadcast (tenant_id, name, channel, segment_id, template, status, scheduled_at, completed_at, estimate, schedule)
       values ($1, $2, 'whatsapp', $3, $4::jsonb, 'sent', $5, $5, $6::jsonb, '{"mode":"at","holdQuietHours":true,"perMinute":100}'::jsonb) returning id`,
      [t.id, h.name, h.segment, JSON.stringify({ name: 'demo_bundles', language: 'en' }), h.at, JSON.stringify({ recipients: h.n, totalMinor: String(h.cost), currencyCode: 'NGN', breakdown: [{ callingCode: '234', recipients: h.n, unitMinor: 5954, subtotalMinor: String(h.cost) }] })],
    )).rows[0];
    for (let i = 0; i < h.n; i++) {
      const p = people[i % people.length];
      const phone = String(p.phones?.primaryPhoneNumber ?? '').replace(/\D/g, '') + String(i).padStart(2, '0');
      const ext = `wamid.demo-w18a-${b.id.slice(0, 8)}-${i}`;
      const delivered = i < Math.round(h.n * h.deliveredPct);
      const read = i < Math.round(h.n * h.readPct);
      const replied = i < Math.round(h.n * h.replyPct);
      await db.query(`insert into broadcast_delivery (tenant_id, broadcast_id, person_id, phone, status, provider_message_id, sent_at) values ($1, $2, $3, $4, 'sent', $5, $6)`, [t.id, b.id, p.id, phone, ext, h.at]);
      const conv = (await db.query(`insert into conversation (tenant_id, subject, channel, channel_account_id, person_id, contact_address, status, external_key, last_message_at) values ($1, $2, 'WHATSAPP', $3, $4, $5, 'DONE', $6, $7) returning id`, [t.id, h.name, acct?.id ?? null, p.id, phone, `demo-w18a-${ext}`, h.at])).rows[0];
      await db.query(`insert into chat_message (tenant_id, conversation_id, direction, sender_type, kind, body, channel_account_id, external_id, status, sent_at, delivered_at, read_at, template_name) values ($1, $2, 'OUT', 'SYSTEM', 'TEMPLATE', $3, $4, $5, $6, $7, $8, $9, 'demo_bundles')`,
        [t.id, conv.id, h.name, acct?.id ?? null, ext, read ? 'READ' : delivered ? 'DELIVERED' : 'SENT', h.at, delivered ? h.at : null, read ? h.at : null]);
      if (replied) await db.query(`insert into chat_message (tenant_id, conversation_id, direction, sender_type, kind, body, channel_account_id, external_id, status, created_at) values ($1, $2, 'IN', 'CONTACT', 'TEXT', $3, $4, $5, 'RECEIVED', $6::timestamptz + interval '40 minutes')`,
        [t.id, conv.id, ['How much for 3 shops?', 'Can my sales boy use it on his phone too?', 'Book me for Thursday morning.'][i % 3], acct?.id ?? null, `${ext}-in`, h.at]);
    }
    say(`broadcast history: ${h.name}`);
  }
  await db.query('commit');
} catch (e) {
  await db.query('rollback');
  throw e;
} finally {
  await db.end();
}
say('done');
