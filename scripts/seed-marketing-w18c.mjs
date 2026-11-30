#!/usr/bin/env node
/**
 * Marketing demo data for the A/B tests and Attribution screens (W18-C). Run after `seed-demo.mjs`, `seed-marketing-w18.mjs`
 * and `seed-marketing-w18b.mjs`:
 *
 *   node scripts/seed-marketing-w18c.mjs            # create whatever is missing (safe to repeat)
 *
 * Straight SQL (tenant context set, like the earlier marketing seeds): the demo has no WhatsApp, SMS or mail provider, so sends,
 * reads, replies and opens are written directly. They land in the same tables the real senders write, so the screens read them the
 * normal way. Adds 1,600 demo contacts, four A/B tests (WhatsApp, email, SMS, WhatsApp send time), won deals with real paths
 * through forms, events, broadcasts and journeys, and recorded costs for events and ads.
 * Override with KASUWA_TENANT and DATABASE_OWNER_URL.
 */
import { readFileSync } from 'node:fs';
import pg from 'pg';

const TENANT = process.env.KASUWA_TENANT ?? 'demo-workspace';
let env = {};
try { env = Object.fromEntries(readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')).replace(/^﻿/, ''), l.slice(l.indexOf('=') + 1)])); } catch { /* no .env */ }
const say = (m) => console.log(m);

const db = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL ?? env.DATABASE_OWNER_URL });
await db.connect();
const q = async (text, params = []) => (await db.query(text, params)).rows;
try {
  await db.query('begin');
  const t = (await q('select id, default_currency as cur from tenant where slug = $1', [TENANT]))[0];
  if (!t) throw new Error(`no tenant ${TENANT}: run seed-demo.mjs first`);
  await db.query(`select set_config('app.tenant_id', $1, true), set_config('app.programme_ids', '*', true)`, [t.id]);
  const member = (await q('select id from tenant_member where tenant_id = $1 limit 1', [t.id]))[0];
  const cur = t.cur ?? 'NGN';

  // ---- contacts ------------------------------------------------------------------------------------------------
  const have = (await q(`select count(*)::int n from person where emails->>'primaryEmail' like 'w18c-%@example.test'`))[0].n;
  if (have < 1600) {
    await db.query(`insert into person (tenant_id, name, emails, phones, job_title, city, custom)
      select $1, jsonb_build_object('firstName', (array['Amaka','Tunde','Ngozi','Bola','Chidi','Funmi','Kwame','Aisha','Emeka','Zainab','Yaw','Ibrahim'])[1 + (g % 12)], 'lastName', (array['Okafor','Balogun','Eze','Adeyemi','Nnaji','Mensah','Bello','Danjuma','Asante','Okeke'])[1 + (g % 10)]),
        jsonb_build_object('primaryEmail', 'w18c-' || g || '@example.test', 'additionalEmails', '[]'::jsonb),
        jsonb_build_object('primaryPhoneNumber', '80' || lpad((20000000 + g)::text, 8, '0'), 'primaryPhoneCallingCode', '+234', 'additionalPhones', '[]'::jsonb),
        'Data customer', (array['Lagos','Ibadan','Abuja','Kano','Accra'])[1 + (g % 5)], '{"seed":"w18c"}'::jsonb
      from generate_series($2::int, 1600) g`, [t.id, have + 1]);
    say(`contacts: ${1600 - have} added`);
  }
  const people = await q(`select id, phones->>'primaryPhoneNumber' as phone, emails->>'primaryEmail' as email from person where custom->>'seed' = 'w18c' order by emails->>'primaryEmail'`);
  // Order by the number in the e-mail so the picks below are stable.
  people.sort((a, b) => Number(a.email.match(/w18c-(\d+)@/)[1]) - Number(b.email.match(/w18c-(\d+)@/)[1]));
  const e164 = (p) => `234${p.phone}`;

  // ---- A/B tests -----------------------------------------------------------------------------------------------
  const seg = (await q(`select id from segment where deleted_at is null and object_type = 'person' order by created_at limit 1`))[0]?.id ?? null;
  const ago = (h) => `now() - interval '${h} hours'`;

  async function abTest(def) {
    if ((await q('select 1 from ab_test where name = $1', [def.name])).length) return;
    const test = (await q(`insert into ab_test (tenant_id, name, channel, variable, segment_id, test_percent, metric, measure_hours, confidence_threshold, auto_send_at, status, started_at, ended_at, winner_sent_at, created_by, winner_variant_id)
      values ($1,$2,$3,$4,$5,$6,$7,$8,95,$9,$10,${ago(def.startedHoursAgo)},${def.endedHoursAgo != null ? ago(def.endedHoursAgo) : 'null'},${def.winnerSentHoursAgo != null ? ago(def.winnerSentHoursAgo) : 'null'},$11,null) returning id`,
      [t.id, def.name, def.channel, def.variable, seg, def.testPercent, def.metric, def.measureHours, def.autoSendInHours != null ? new Date(Date.now() + def.autoSendInHours * 3600_000).toISOString() : null, def.status, member.id]))[0];
    const vs = [];
    for (const [i, v] of def.variants.entries()) vs.push((await q(`insert into ab_test_variant (tenant_id, test_id, label, name, body) values ($1,$2,$3,$4,$5) returning id`, [t.id, test.id, String.fromCharCode(65 + i), v.name, v.body]))[0].id);
    const n = def.perVariant;
    const testPeople = people.slice(def.offset, def.offset + n * vs.length);
    for (const [i, p] of testPeople.entries()) {
      await db.query(`insert into ab_test_delivery (tenant_id, test_id, variant_id, person_id, phone, phase, held, status, provider_message_id, sent_at) values ($1,$2,$3,$4,$5,'test',false,'sent',$6,${ago(def.startedHoursAgo)} + (($7 % 40) || ' minutes')::interval)`,
        [t.id, test.id, vs[i % vs.length], p.id, e164(p), `wamid.w18c-${test.id.slice(0, 6)}-${i}`, i]);
    }
    const restFrom = def.offset + n * vs.length;
    const rest = people.slice(restFrom, restFrom + def.restCount);
    const winnerIdx = def.winnerIdx;
    for (const [i, p] of rest.entries()) {
      const released = def.winnerSentHoursAgo != null;
      await db.query(`insert into ab_test_delivery (tenant_id, test_id, variant_id, person_id, phone, phase, held, status, sent_at, reason) values ($1,$2,$3,$4,$5,'rest',$6,$7,$8,$9)`,
        [t.id, test.id, released ? vs[winnerIdx] : null, p.id, e164(p), !released && def.status === 'testing', released ? 'sent' : def.status === 'done' ? 'skipped' : 'queued', released ? new Date(Date.now() - def.winnerSentHoursAgo * 3600_000 + i * 1000).toISOString() : null, !released && def.status === 'done' ? 'test_ended' : null]);
    }
    if (def.winnerIdx != null && def.winnerSentHoursAgo != null) await db.query('update ab_test set winner_variant_id = $2 where id = $1', [test.id, vs[winnerIdx]]);
    // Reads and replies: written like the channel layer writes them (an outgoing message per send, an incoming one for a reply).
    const wa = def.channel === 'whatsapp';
    for (const [vi, v] of def.variants.entries()) {
      const mine = (await q(`select d.id as did, d.person_id, d.provider_message_id as pm, d.sent_at from ab_test_delivery d where d.test_id = $1 and d.variant_id = $2 and d.phase = 'test' order by d.id`, [test.id, vs[vi]]));
      for (const [k, d] of mine.entries()) {
        const read = wa && k < Math.round(mine.length * v.read);
        const replied = k < v.replies;
        if (!read && !replied && !wa) continue;
        const conv = (await q(`insert into conversation (tenant_id, subject, channel, person_id, contact_address, status) values ($1, 'A/B test', $2, $3, $4, 'CLOSED') returning id`, [t.id, wa ? 'WHATSAPP' : 'SMS', d.person_id, null]))[0].id;
        await db.query(`insert into chat_message (tenant_id, conversation_id, direction, sender_type, kind, body, external_id, status, sent_at, read_at) values ($1,$2,'OUT','SYSTEM','TEXT','ab',$3,'READ',$4,$5)`, [t.id, conv, d.pm, d.sent_at, read ? new Date(new Date(d.sent_at).getTime() + 600_000).toISOString() : null]);
        if (replied) await db.query(`insert into chat_message (tenant_id, conversation_id, direction, sender_type, kind, body, status, created_at) values ($1,$2,'IN','CONTACT','TEXT','YES',$4,$3)`, [t.id, conv, new Date(new Date(d.sent_at).getTime() + 1_200_000 + k * 60_000).toISOString(), 'RECEIVED']);
      }
      // Purchases: a won deal for some recipients after the send.
      for (const [k, d] of mine.slice(0, v.bought).entries()) {
        await db.query(`insert into opportunity (tenant_id, name, stage, amount, close_date, point_of_contact_id, win_loss_reason, custom, created_at, updated_at) values ($1,$2,'WON',$3,current_date,$4,'PRICE','{"seed":"w18c-ab"}'::jsonb, now() - interval '3 days', now())`,
          [t.id, `${def.bundle ?? 'Data bundle'} ${test.id.slice(0, 4)}-${vi}${k}`, JSON.stringify({ amountMinor: String(def.bundleMinor ?? 350000), currencyCode: cur }), d.person_id]);
      }
    }
    say(`ab test: ${def.name}`);
  }

  await abTest({
    name: 'Black Friday: price first vs story first', channel: 'whatsapp', variable: 'body', metric: 'reply', measureHours: 4, testPercent: 20, status: 'testing', startedHoursAgo: 6, autoSendInHours: 2,
    perVariant: 160, restCount: 1280, offset: 0, winnerIdx: 1,
    variants: [
      { name: 'Price first', body: 'Black Friday: 10GB for ₦3,500 (was ₦5,000). Today only. Reply YES to buy.', read: 0.74, replies: 10, bought: 5 },
      { name: 'Story first', body: 'Hi {{person.name.firstName}}, we noticed you haven’t topped up since August. Here’s 10GB for ₦3,500, our best price this year, until midnight. Reply YES and it’s yours.', read: 0.79, replies: 19, bought: 9 },
    ],
  });
  await abTest({
    name: 'Pidgin vs English nudge', channel: 'sms', variable: 'language', metric: 'reply', measureHours: 6, testPercent: 50, status: 'done', startedHoursAgo: 80, endedHoursAgo: 60,
    perVariant: 400, restCount: 800, offset: 0, winnerIdx: null,
    variants: [
      { name: 'English', body: 'Hi {{person.name.firstName}}, your bundle expires tomorrow. Reply YES to renew.', read: 0, replies: 33, bought: 0 },
      { name: 'Pidgin', body: 'Oga {{person.name.firstName}}, your bundle go finish tomorrow. Reply YES make we renew am.', read: 0, replies: 36, bought: 0 },
    ],
  });
  await abTest({
    name: 'Trial nudge send time', channel: 'whatsapp', variable: 'send_time', metric: 'reply', measureHours: 4, testPercent: 40, status: 'done', startedHoursAgo: 120, endedHoursAgo: 100, winnerSentHoursAgo: 100,
    perVariant: 320, restCount: 960, offset: 0, winnerIdx: 1, bundle: 'Trial upgrade', bundleMinor: 500000,
    variants: [
      { name: '09:00', body: 'Your Order Hub trial ends soon. Reply to book a quick call.', read: 0.7, replies: 45, bought: 12 },
      { name: '17:00', body: 'Your Order Hub trial ends soon. Reply to book a quick call.', read: 0.72, replies: 70, bought: 20 },
    ],
  });

  // The email test is an ordinary campaign with its two subject lines (the older campaign A/B tool).
  if (!(await q(`select 1 from message_campaign where name = 'CX meetup subject line'`)).length) {
    const c = (await q(`insert into message_campaign (tenant_id, name, subject, body_html, from_email, status, sent_at) values ($1,'CX meetup subject line','Join us in Lagos','<p>Join us for the Lagos CX meetup.</p>','news@demo.example','sent', now() - interval '9 days') returning id`, [t.id]))[0].id;
    const va = (await q(`insert into campaign_variant (tenant_id, campaign_id, label, subject, body_html, percent) values ($1,$2,'A','Join us at the Lagos CX meetup','<p>Join us.</p>',50) returning id`, [t.id, c]))[0].id;
    const vb = (await q(`insert into campaign_variant (tenant_id, campaign_id, label, subject, body_html, percent) values ($1,$2,'B','3 ways CX teams in Lagos cut wait times','<p>Join us.</p>',50) returning id`, [t.id, c]))[0].id;
    const vid = [va, vb];
    for (let i = 0; i < 800; i++) {
      const ab = i % 2;
      const open = (i >> 1) < (ab ? 188 : 164);
      await db.query(`insert into campaign_delivery (tenant_id, campaign_id, email, person_id, status, sent_at, opened_at, variant_id, held) values ($1,$2,$3,$4,'delivered', now() - interval '9 days', $5, $6, false)`, [t.id, c, `w18c-mail-${i}@example.test`, people[i].id, open ? new Date(Date.now() - 8.9 * 86_400_000).toISOString() : null, vid[ab]]);
    }
    await db.query(`insert into campaign_ab_test (campaign_id, tenant_id, test_percent, winner_metric, winner_after_hours, status, winner_variant_id, started_at, decided_at) values ($1,$2,100,'open',4,'decided',$3, now() - interval '9 days', now() - interval '9 days')`, [c, t.id, vb]);
    say('ab test: CX meetup subject line (email)');
  }

  // ---- won deals with real paths -------------------------------------------------------------------------------
  if (!(await q(`select 1 from opportunity where custom->>'seed' = 'w18c-deal' limit 1`)).length) {
    const form = (await q(`select id from marketing_form where deleted_at is null order by created_at limit 1`))[0];
    const events = await q(`select id, name from marketing_event where deleted_at is null order by created_at limit 3`);
    const bcs = await q(`select id from broadcast order by created_at limit 2`);
    const journeys = await q(`select id from journey where deleted_at is null order by created_at limit 1`);
    const names = ['Èkó Bottling · CX seats', 'Sunvale Foods · Order Hub', 'Lekki Health · support desk', 'Gold Coast Freight · WhatsApp', 'Mara Telecom · QA module', 'Kano Grain Traders · Order Hub', 'Ibadan Retail Co. · fleet tracking', 'Abuja Pharma · helpline', 'Accra Fresh · Order Hub', 'Oyo Textiles · CX seats', 'Zaria Logistics · fleet tracking', 'Port Harcourt Energy · QA module'];
    const paths = [['form', 'broadcast', 'event'], ['broadcast', 'event'], ['event'], ['form', 'journey'], ['broadcast'], ['form', 'broadcast', 'journey'], ['journey', 'event'], ['form']];
    const base = 700;
    for (let i = 0; i < 34; i++) {
      const p = people[base + i];
      const closeDaysAgo = 2 + ((i * 2) % 55);
      const amount = (1_800_000 + ((i * 937) % 15) * 800_000) * 100;
      const path = paths[i % paths.length];
      await db.query(`insert into opportunity (tenant_id, name, stage, amount, close_date, point_of_contact_id, win_loss_reason, custom, created_at, updated_at) values ($1,$2,'WON',$3, current_date - $4::int, $5,'FEATURES','{"seed":"w18c-deal"}'::jsonb, now() - (($4::int + 20 + $6::int) || ' days')::interval, now() - ($4::int || ' days')::interval)`,
        [t.id, `${names[i % names.length]}${i >= names.length ? ` ${Math.floor(i / names.length) + 1}` : ''}`, JSON.stringify({ amountMinor: String(amount), currencyCode: cur }), closeDaysAgo, p.id, i % 9]);
      for (const [k, step] of path.entries()) {
        const daysBefore = closeDaysAgo + (path.length - k) * 6 + (i % 4);
        const at = `now() - interval '${daysBefore} days'`;
        if (step === 'form' && form) await db.query(`insert into form_submission (tenant_id, form_id, person_id, data, created_at) values ($1,$2,$3,'{}'::jsonb,${at})`, [t.id, form.id, p.id]);
        if (step === 'event' && events.length) await db.query(`insert into event_registration (tenant_id, event_id, person_id, email, full_name, status, created_at) values ($1,$2,$3,$4,'Seed contact','registered',${at}) on conflict do nothing`, [t.id, events[i % events.length].id, p.id, p.email]);
        if (step === 'broadcast' && bcs.length) await db.query(`insert into broadcast_delivery (tenant_id, broadcast_id, person_id, phone, status, sent_at) values ($1,$2,$3,$4,'sent',${at}) on conflict do nothing`, [t.id, bcs[i % bcs.length].id, p.id, e164(p)]);
        if (step === 'journey' && journeys.length) await db.query(`insert into journey_send (tenant_id, journey_id, person_id, channel, to_address, status, sent_at) values ($1,$2,$3,'whatsapp',$4,'sent',${at})`, [t.id, journeys[0].id, p.id, e164(p)]);
      }
    }
    // Six deals made by hand, with nothing recorded against their contact.
    for (let i = 0; i < 6; i++) {
      await db.query(`insert into opportunity (tenant_id, name, stage, amount, close_date, point_of_contact_id, win_loss_reason, custom, created_at, updated_at) values ($1,$2,'WON',$3, current_date - $4::int, $5,'RELATIONSHIP','{"seed":"w18c-deal"}'::jsonb, now() - interval '40 days', now() - ($4::int || ' days')::interval)`,
        [t.id, `Referral · ${['Dangote Row', 'Jos Dairy', 'Enugu Auto', 'Kaduna Mills', 'Calabar Ports', 'Warri Gas'][i]}`, JSON.stringify({ amountMinor: String((4_000_000 + i * 1_800_000) * 100), currencyCode: cur }), 5 + i * 6, people[1200 + i].id]);
    }
    say('won deals: 34 with paths, 6 without');
  }

  // ---- recorded costs --------------------------------------------------------------------------------------------
  if (!(await q(`select 1 from marketing_cost where label like 'Venue and catering%' limit 1`)).length) {
    const ev = (await q(`select id from marketing_event where deleted_at is null order by created_at limit 1`))[0];
    if (ev) await db.query(`insert into marketing_cost (tenant_id, ref_type, ref_id, label, amount_minor, currency, incurred_on, created_by) values ($1,'event',$2,'Venue and catering',$3,$4, current_date - 40, $5)`, [t.id, ev.id, 42_000_000, cur, member.id]);
    await db.query(`insert into marketing_cost (tenant_id, ref_type, label, amount_minor, currency, incurred_on, created_by) values ($1,'other','Social ads, November',$2,$3, current_date - 10, $4)`, [t.id, 18_000_000, cur, member.id]);
    say('costs: 2 recorded');
  }
  await db.query('commit');
  say('done');
} catch (e) {
  await db.query('rollback').catch(() => undefined);
  throw e;
} finally {
  await db.end();
}
