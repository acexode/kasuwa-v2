#!/usr/bin/env node
/**
 * Demo data for the call centre Wallboard, QA review and Leaderboard screens (W14-B).
 *
 *   node scripts/seed-callcentre-board.mjs            create or refresh (safe to repeat)
 *   node scripts/seed-callcentre-board.mjs --reset    remove what this script created
 *
 * Run `node scripts/seed-demo.mjs --only callcentre,survey` first (queues, demo user). The public API has no way to create other
 * agents, so this one writes straight to the database (owner connection, tenant context set so row-level security still applies).
 * Everything it creates is keyed `demo-w14b` (external ids, agent e-mails) so a repeat run replaces it.
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';

const RESET = process.argv.includes('--reset');
const SLUG = process.env.KASUWA_TENANT ?? 'demo-workspace';
const envFile = resolve(import.meta.dirname, '..', '.env');
const env = existsSync(envFile) ? Object.fromEntries(readFileSync(envFile, 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])) : {};
const url = process.env.DATABASE_OWNER_URL ?? env.DATABASE_OWNER_URL;
if (!url) throw new Error('DATABASE_OWNER_URL is not set');

const client = new pg.Client({ connectionString: url });
await client.connect();
const q = (text, params) => client.query(text, params);
const one = async (text, params) => (await q(text, params)).rows[0];

// name, email key, queue, state, seconds in state, monthly calls, previous month calls, AHT s, QA now/prev, CSAT now/prev
const AGENTS = [
  ['Ngozi Eze', 'ngozi', 'Roaming', 'ON_CALL', 252, 412, 380, 370, 92, 86, 4.6, 4.5],
  ['Chidinma Okeke', 'chidinma', 'Billing', 'ON_CALL', 1120, 468, 440, 358, 86, 86, 4.4, 4.4],
  ['Ìfẹ́olúwa Adéyẹmí', 'ifeoluwa', 'Enterprise', 'ON_CALL', 167, 301, 290, 460, 94, 90, 4.7, 4.2],
  ['Kwame Owusu', 'kwame', 'SIM and line', 'WRAP_UP', 38, 389, 410, 404, 89, 90, 4.2, 4.3],
  ['Bisi Akande', 'bisi', 'Billing', 'ON_CALL', 363, 437, 450, 347, 84, 86, 4.1, 4.2],
  ['Zainab Bello', 'zainab', 'Network faults', 'AVAILABLE', 65, 355, 340, 422, 83, 80, 4.0, 3.9],
  ['Tolu Ogunleye', 'tolu', 'Billing', 'WRAP_UP', 104, 452, 445, 339, 78, 78, 3.9, 3.9],
  ['Seun Adeyemi', 'seun', 'Roaming', 'AVAILABLE', 290, 298, 280, 365, 81, 68, 4.2, 4.0],
  ['Musa Danjuma', 'musa', 'Network faults', 'AVAILABLE', 12, 341, 360, 418, 79, 80, 3.8, 4.1],
  ['Emeka Nwosu', 'emeka', 'Billing', 'BREAK', 1330, 362, 395, 391, 72, 81, 3.5, 4.0],
  ['Aisha Hassan', 'aisha', 'SIM and line', 'ON_CALL', 561, 330, 320, 380, 80, 79, 4.0, 4.0],
  ['Fatima Garba', 'fatima', 'Network faults', 'ON_CALL', 210, 318, 300, 435, 77, 75, 4.0, 3.9],
  ['Adaobi Nweke', 'adaobi', 'Billing', 'OFFLINE', 0, 280, 270, 350, 82, 80, 4.2, 4.1],
  ['Chuka Obi', 'chuka', 'SIM and line', 'OFFLINE', 0, 260, 255, 395, 76, 74, 3.9, 3.8],
  ['Folake Adebayo', 'folake', 'Roaming', 'OFFLINE', 0, 245, 250, 360, 85, 83, 4.3, 4.2],
  ['Ibrahim Sani', 'ibrahim', 'Network faults', 'OFFLINE', 0, 270, 262, 428, 73, 72, 3.7, 3.7],
  ['Hadiza Bello', 'hadiza', 'Billing', 'OFFLINE', 0, 255, 240, 345, 88, 85, 4.4, 4.3],
  ['Obinna Chukwu', 'obinna', 'Enterprise', 'OFFLINE', 0, 215, 220, 470, 90, 88, 4.5, 4.4],
  ['Yetunde Alade', 'yetunde', 'SIM and line', 'OFFLINE', 0, 238, 230, 388, 79, 77, 3.9, 3.9],
  ['Danladi Musa', 'danladi', 'Network faults', 'OFFLINE', 0, 228, 235, 430, 75, 76, 3.8, 3.9],
  ['Amaka Eze', 'amaka', 'Roaming', 'OFFLINE', 0, 232, 228, 362, 83, 82, 4.2, 4.1],
  ['Sule Lawal', 'sule', 'Billing', 'OFFLINE', 0, 222, 218, 352, 74, 73, 3.8, 3.8],
  ['Blessing Okon', 'blessing', 'Enterprise', 'OFFLINE', 0, 205, 200, 455, 87, 86, 4.4, 4.4],
  ['Kemi Adeola', 'kemi', 'Roaming', 'OFFLINE', 0, 210, 214, 366, 80, 79, 4.1, 4.1],
];
// queue, target SL, waiting callers (count, oldest seconds), calls today
const QUEUES = { Billing: [74, 9, 108, 70], 'Network faults': [66, 8, 252, 56], 'SIM and line': [85, 3, 42, 44], Roaming: [92, 1, 9, 28], Enterprise: [96, 2, 22, 22] };

await q('begin');
try {
  const tenant = await one('select id from tenant where slug = $1', [SLUG]);
  if (!tenant) throw new Error(`No workspace "${SLUG}". Sign it up first (see scripts/README-seed.md).`);
  const T = tenant.id;
  await q(`select set_config('app.tenant_id', $1, true), set_config('app.programme_ids', '*', true)`, [T]);

  // ---- clean what a previous run made ---------------------------------------------------------------------------------
  await q(`delete from conversation where external_key like 'demo-w14b-wait-%'`);
  await q(`delete from qa_evaluation where call_id in (select id from call_record where external_call_id like 'demo-w14b-%')`);
  await q(`delete from survey_response where call_id in (select id from call_record where external_call_id like 'demo-w14b-%')`);
  await q(`delete from call_record where external_call_id like 'demo-w14b-%'`);
  await q(`delete from telephony_agent where provider = 'demo-w14b'`);
  if (RESET) {
    await q(`delete from tenant_member where user_id in (select id from "user" where email like '%@agents.demo-w14b.local')`);
    await q(`delete from "user" where email like '%@agents.demo-w14b.local'`);
    await q('commit');
    console.log('removed');
    process.exit(0);
  }

  // ---- agents ----------------------------------------------------------------------------------------------------------
  const queues = Object.fromEntries((await q('select id, name from routing_queue')).rows.map((r) => [r.name, r.id]));
  if (!queues.Billing) throw new Error('Run `node scripts/seed-demo.mjs --only callcentre,survey` first.');
  const me = await one(`select tm.id from tenant_member tm join "user" u on u.id = tm.user_id where u.email = 'demo@kasuwa.local'`);
  const ids = {};
  for (const [name, key] of AGENTS) {
    const email = `${key}@agents.demo-w14b.local`;
    const u = await one(`insert into "user" (email, password_hash, name) values ($1, 'x-demo-no-login', $2) on conflict ((lower(email))) do update set name = excluded.name returning id`, [email, name]);
    const m = await one(`insert into tenant_member (tenant_id, user_id, status) values ($1, $2, 'active') on conflict (tenant_id, user_id) do update set status = 'active' returning id`, [T, u.id]);
    ids[key] = m.id;
  }
  const A = AGENTS.map((a) => ({ name: a[0], key: a[1], queue: a[2], state: a[3], since: a[4], calls: a[5], prevCalls: a[6], aht: a[7], qa: a[8], prevQa: a[9], csat: a[10], prevCsat: a[11], id: ids[a[1]] }));
  for (const a of A) {
    await q(`insert into routing_queue_member (tenant_id, queue_id, member_id) values ($1, $2, $3) on conflict do nothing`, [T, queues[a.queue], a.id]);
    const tel = a.state === 'BREAK' ? 'AVAILABLE' : a.state;
    const presence = a.state === 'OFFLINE' ? 'OFFLINE' : a.state === 'BREAK' ? 'AWAY' : 'ONLINE';
    await q(`insert into agent_routing_profile (tenant_id, member_id, presence, presence_at) values ($1, $2, $3, now() - ($4 || ' seconds')::interval)
      on conflict (tenant_id, member_id) do update set presence = excluded.presence, presence_at = excluded.presence_at`, [T, a.id, presence, String(a.since)]);
    if (a.state !== 'OFFLINE') {
      await q(`insert into telephony_agent (tenant_id, provider, external_agent_id, member_id, state, campaign, since) values ($1, 'demo-w14b', $2, $3, $4, $5, now() - ($6 || ' seconds')::interval)`,
        [T, a.key, a.id, tel, a.queue, String(a.since)]);
    }
  }

  // The call each on-call agent is on right now (it has not ended).
  const livePersons = (await q('select id from person where deleted_at is null order by id limit 12')).rows.map((r) => r.id);
  for (const a of A.filter((x) => x.state === 'ON_CALL')) {
    await q(`insert into call_record (tenant_id, direction, status, from_number, to_number, started_at, answered_at, campaign, agent_id, external_call_id, provider, person_id)
      values ($1, 'INBOUND', 'ANSWERED', '+2348034444444', '+2341700550', now() - ($2 || ' seconds')::interval, now() - ($2 || ' seconds')::interval + interval '8 seconds', $3, $4, $5, 'demo', $6)`,
      [T, String(a.since + 8), a.queue, a.id, `demo-w14b-live-${a.key}`, livePersons[a.key.length % Math.max(1, livePersons.length)] ?? null]);
  }

  // ---- calls: this month and last month per agent --------------------------------------------------------------------
  const persons = (await q('select id from person where deleted_at is null order by id limit 12')).rows.map((r) => r.id);
  for (const a of A) {
    for (const [period, count] of [['cur', a.calls], ['prev', a.prevCalls]]) {
      const base = period === 'cur' ? `date_trunc('month', now() at time zone 'Africa/Lagos')` : `date_trunc('month', now() at time zone 'Africa/Lagos') - interval '1 month'`;
      const span = period === 'cur' ? `greatest(1, floor(extract(epoch from (now() at time zone 'Africa/Lagos' - date_trunc('month', now() at time zone 'Africa/Lagos'))) / 86400))::int` : `extract(day from (date_trunc('month', now() at time zone 'Africa/Lagos') - (date_trunc('month', now() at time zone 'Africa/Lagos') - interval '1 month')))::int`;
      await q(`insert into call_record (tenant_id, direction, status, from_number, to_number, started_at, answered_at, ended_at, duration_seconds, talk_seconds, wait_seconds, campaign, agent_id, external_call_id, provider, disposition_label, person_id)
        select $1, 'INBOUND', 'ENDED', '+2348030000000', '+2341700550', s.t, s.t + (s.w || ' seconds')::interval, s.t + ((s.w + s.talk) || ' seconds')::interval, s.w + s.talk, s.talk, s.w, $3, $2, $4 || '-' || $5 || '-' || s.i, 'demo', 'Resolved', $7::uuid
        from (select i, ((${base}) + (((i * 7) % ${span}) || ' days')::interval + ((7 + (i * 3) % 11) || ' hours')::interval + (((i * 13) % 60) || ' minutes')::interval) at time zone 'Africa/Lagos' as t,
                     (6 + (i * 11) % 15) as w, ($6::int + ((i * 37) % 120) - 60) as talk from generate_series(1, $8::int) as i) s
        where s.t < now() - interval '10 hours'`, [T, a.id, a.queue, 'demo-w14b', `${a.key}-${period}`, a.aht, persons[a.key.length % persons.length] ?? null, count]);
    }
  }

  // ---- today on each queue (the wallboard) ----------------------------------------------------------------------------
  const mins = Number((await one(`select least(480, greatest(30, floor(extract(epoch from (now() at time zone 'Africa/Lagos' - date_trunc('day', now() at time zone 'Africa/Lagos'))) / 60 - 5)))::int as m`)).m);
  for (const [queue, [sl, , , count]] of Object.entries(QUEUES)) {
    const agentsOf = A.filter((a) => a.queue === queue);
    const target = Number((await one('select sl_target_seconds as s from routing_queue where name = $1', [queue])).s);
    await q(`insert into call_record (tenant_id, direction, status, from_number, to_number, started_at, answered_at, ended_at, duration_seconds, talk_seconds, wait_seconds, campaign, agent_id, external_call_id, provider, disposition_label, disposition_code)
      select $1, 'INBOUND', case when x.aband then 'MISSED' else 'ENDED' end, '+2348031111111', '+2341700550', x.t,
             case when x.aband then null else x.t + (x.w || ' seconds')::interval end, x.t + ((x.w + x.talk) || ' seconds')::interval,
             x.w + x.talk, case when x.aband then 0 else x.talk end, x.w, $2, case when x.aband then null else ($3::uuid[])[1 + (x.i % $4::int)] end, 'demo-w14b-today-' || $2 || '-' || x.i, 'demo',
             case when x.aband then 'Abandoned in queue' else 'Resolved' end, case when x.aband then 'ABANDONED' end
      from (select i, now() - ((($5::int * 60) - (i * $5::int * 60 / $6::int)) || ' seconds')::interval as t,
                   case when (i * 7919) % 100 < $7::int then 3 + (i * 5) % ($8::int - 2) else $8::int + 6 + (i * 13) % 50 end as w,
                   330 + (i * 29) % 160 as talk, ((i * 31) % 100) < 4 as aband from generate_series(1, $6::int) as i) x`,
      [T, queue, `{${agentsOf.map((a) => a.id).join(',')}}`, agentsOf.length, mins, count, sl, target]);
  }
  // Same weekday last week, so "up 0:18 on last week" has something to compare with.
  await q(`insert into call_record (tenant_id, direction, status, from_number, to_number, started_at, answered_at, ended_at, duration_seconds, talk_seconds, wait_seconds, campaign, agent_id, external_call_id, provider, disposition_label)
    select $1, 'INBOUND', 'ENDED', '+2348032222222', '+2341700550', (date_trunc('day', now() at time zone 'Africa/Lagos') - interval '7 day' + ((8 + i % 9) || ' hours')::interval) at time zone 'Africa/Lagos',
           (date_trunc('day', now() at time zone 'Africa/Lagos') - interval '7 day' + ((8 + i % 9) || ' hours')::interval) at time zone 'Africa/Lagos' + interval '8 seconds',
           (date_trunc('day', now() at time zone 'Africa/Lagos') - interval '7 day' + ((8 + i % 9) || ' hours')::interval) at time zone 'Africa/Lagos' + interval '400 seconds',
           392, 384, 8, 'Billing', $2, 'demo-w14b-lastweek-' || i, 'demo', 'Resolved' from generate_series(1, 40) i`, [T, ids.chidinma]);

  // ---- callers waiting now ------------------------------------------------------------------------------------------
  for (const [queue, [, n, oldest]] of Object.entries(QUEUES)) {
    for (let k = 0; k < n; k++) {
      const age = k === 0 ? oldest : Math.max(3, Math.round((oldest * (n - k)) / n));
      await q(`insert into conversation (tenant_id, subject, channel, status, queue_id, handled_by, queued_at, last_message_at, external_key)
        values ($1, 'Caller waiting', 'VOICE', 'OPEN', $2, 'UNASSIGNED', now() - ($3 || ' seconds')::interval, now(), $4)`, [T, queues[queue], String(age), `demo-w14b-wait-${queue}-${k}`]);
    }
  }

  // ---- QA: scorecard, reviewed evaluations (for the leaderboard) and the review queue ------------------------------------
  const questions = ['Greeting and ID check', 'Compliance', 'Issue resolution', 'Communication', 'Close and survey offer'].map((text, i) => ({ id: `q${i + 1}`, text, type: 'scale', max: 5, weight: 1, autoFail: false }));
  let card = await one(`select id from qa_scorecard where name = 'Customer care v3'`);
  if (!card) card = await one(`insert into qa_scorecard (tenant_id, name, sections, pass_mark) values ($1, 'Customer care v3', $2::jsonb, 80) returning id`, [T, JSON.stringify([{ id: 's1', title: 'Customer care', weight: 1, questions }])]);
  await q(`update qa_scorecard set active = (id = $1)`, [card.id]);
  const csatSurvey = await one(`select id from survey where kind = 'csat' order by created_at limit 1`);
  for (const a of A) {
    for (const [period, score, csat] of [['cur', a.qa, a.csat], ['prev', a.prevQa, a.prevCsat]]) {
      const ans = JSON.stringify(Object.fromEntries(questions.map((qq) => [qq.id, Math.max(1, Math.min(5, Math.round(score / 20)))])));
      await q(`insert into qa_evaluation (tenant_id, call_id, scorecard_id, evaluator_id, agent_id, status, answers, score, passed, submitted_at, created_at)
        select $1, c.id, $2, $3, $4, 'SUBMITTED', $5::jsonb, $6::numeric, $6::numeric >= 80, least(c.started_at + interval '2 hours', now() - interval '1 hour'), least(c.started_at + interval '2 hours', now() - interval '1 hour')
        from (select id, started_at from call_record where agent_id = $4 and external_call_id like $7 order by started_at desc limit 6) c`, [T, card.id, me.id, a.id, ans, score, `demo-w14b-${a.key}-${period}-%`]);
      if (csatSurvey) {
        // Ten CSAT answers averaging `csat`: some at the next whole score up, the rest one below.
        const hi = Math.ceil(csat);
        const nHi = Math.round((csat - (hi - 1)) * 10) || 10;
        const scores = Array.from({ length: 10 }, (_, i) => (i < nHi ? hi : hi - 1));
        const calls = (await q(`select id, started_at from call_record where agent_id = $1 and external_call_id like $2 order by started_at desc limit 10`, [a.id, `demo-w14b-${a.key}-${period}-%`])).rows;
        for (let i = 0; i < calls.length; i++) {
          await q(`insert into survey_response (tenant_id, survey_id, kind, channel, score, call_id, created_at) values ($1, $2, 'csat', 'sms', $3, $4, $5)`, [T, csatSurvey.id, scores[i], calls[i].id, calls[i].started_at]);
        }
      }
    }
  }

  // The six calls the design queue shows, each with the evidence a reviewer needs.
  const FEATURED = [
    { key: 'chidinma', queue: 'Billing', secs: 392, when: "date_trunc('day', now() at time zone 'Africa/Lagos') + interval '9 hours 14 minutes'", mos: 4.3, jit: 12, loss: 0.4, flags: [['notice_not_played', 'critical', 31000]], csat: 1,
      notes: { q1: 'Asked for the number again after a transfer', q2: 'Auto-failed: recording notice not played' }, answers: { q1: 3, q2: 1, q3: 5, q4: 3 },
      lines: [[31, 'agent', 'Good morning, this is Chidinma from Crestline. How can I help?'], [36, 'customer', 'I recharged ₦2,000 yesterday and the data never came. This is the second time.'], [58, 'agent', 'Let me pull up the account.'], [72, 'agent', 'I’m sorry about that. Can I have the number on the account?'],
        [96, 'customer', 'Yes, it is the one I am calling from.'], [120, 'agent', 'Thank you, one moment while I transfer you to billing.'], [141, 'customer', 'I already gave it to the last person. Why do I have to explain again?'], [150, 'agent', 'I understand. I can see the failed bundle here, I’ll reverse the ₦2,000 now.']] },
    { key: 'emeka', queue: 'Billing', secs: 485, when: "date_trunc('day', now() at time zone 'Africa/Lagos') + interval '8 hours 40 minutes'", mos: 4.1, jit: 18, loss: 0.9, flags: [],
      lines: [[10, 'agent', 'Billing support, Emeka speaking.'], [18, 'customer', 'My refund has not arrived.'], [32, 'agent', 'Let me look that up for you.'], [80, 'agent', 'Thank you for holding. I can see the refund was sent.']] },
    { key: 'kwame', queue: 'SIM and line', secs: 680, when: "date_trunc('day', now() at time zone 'Africa/Lagos') - interval '1 day' - interval '12 hours 40 minutes'", mos: 4.4, jit: 9, loss: 0.2, flags: [['id_check_skipped', 'critical', 95000]], lines: [[12, 'agent', 'SIM support, how can I help?'], [20, 'customer', 'I need a new SIM for my line.'], [45, 'agent', 'Sure, I can swap that now.'], [70, 'customer', 'Thank you.'], [95, 'agent', 'Done, the new SIM is active.']] },
    { key: 'zainab', queue: 'Network faults', secs: 281, when: "date_trunc('day', now() at time zone 'Africa/Lagos') - interval '1 day' - interval '13 hours 20 minutes'", mos: 4.2, jit: 14, loss: 0.5, flags: [['random_sample', 'info', null]], lines: [[8, 'agent', 'Network faults desk.'], [15, 'customer', 'No signal in Wuse since morning.']] },
    { key: 'bisi', queue: 'Billing', secs: 312, when: "date_trunc('day', now() at time zone 'Africa/Lagos') - interval '1 day' - interval '14 hours 30 minutes'", mos: 4.0, jit: 20, loss: 1.1, flags: [], lines: [[9, 'agent', 'Billing, Bisi speaking.'], [25, 'customer', 'I want to speak to a supervisor about this charge.'], [40, 'agent', 'I will do what I can first.']] },
    { key: 'tolu', queue: 'Billing', secs: 228, when: "date_trunc('day', now() at time zone 'Africa/Lagos') - interval '3 day' - interval '14 hours'", mos: 4.3, jit: 11, loss: 0.3, flags: [['random_sample', 'info', null]], lines: [[7, 'agent', 'Billing, Tolu here.'], [18, 'customer', 'Please explain this month’s bundle.']] },
  ];
  let n = 0;
  for (const f of FEATURED) {
    const a = A.find((x) => x.key === f.key);
    const call = await one(`insert into call_record (tenant_id, direction, status, from_number, to_number, started_at, answered_at, ended_at, duration_seconds, talk_seconds, wait_seconds, campaign, agent_id, external_call_id, provider, disposition_label, recording_ref, mos, jitter_ms, packet_loss_pct, person_id)
      values ($1, 'INBOUND', 'ENDED', '+2348033333333', '+2341700550', (${f.when}) at time zone 'Africa/Lagos', (${f.when}) at time zone 'Africa/Lagos' + interval '15 seconds', (${f.when}) at time zone 'Africa/Lagos' + ($2 || ' seconds')::interval, $2::int, $2::int - 15, 15, $3, $4, $5, 'demo', 'Resolved', $6, $7, $8, $9, $10) returning id`,
      [T, String(f.secs), f.queue, a.id, `demo-w14b-featured-${f.key}`, `rec-demo-w14b-${f.key}`, f.mos, f.jit, f.loss, persons[n % persons.length] ?? null]);
    n++;
    await q(`insert into call_transcript (tenant_id, call_id, lines) values ($1, $2, $3::jsonb) on conflict (call_id) do update set lines = excluded.lines`,
      [T, call.id, JSON.stringify(f.lines.map(([s, speaker, text]) => ({ speaker, text, atMs: s * 1000 })))]);
    for (const [kind, severity, at] of f.flags) await q(`insert into qa_call_flag (tenant_id, call_id, kind, severity, at_ms) values ($1, $2, $3, $4, $5) on conflict (call_id, kind) do nothing`, [T, call.id, kind, severity, at]);
    if (f.csat && csatSurvey) await q(`insert into survey_response (tenant_id, survey_id, kind, channel, score, call_id) values ($1, $2, 'csat', 'sms', $3, $4)`, [T, csatSurvey.id, f.csat, call.id]);
    const ev = await one(`insert into qa_evaluation (tenant_id, call_id, scorecard_id, evaluator_id, agent_id, status, answers, notes) values ($1, $2, $3, $4, $5, 'DRAFT', $6::jsonb, $7::jsonb) returning id`,
      [T, call.id, card.id, me.id, a.id, JSON.stringify(f.answers ?? {}), JSON.stringify(f.notes ?? {})]);
    if (f.key === 'chidinma') {
      await q(`insert into qa_coaching_note (tenant_id, evaluation_id, at_ms, body, shared, author_id) values ($1, $2, 141000, 'Read the transfer note before asking for details again. The number was already on the ticket.', true, $3)`, [T, ev.id, me.id]);
    }
  }
  await q('commit');
  console.log(`seeded ${A.length} agents, ${Object.keys(QUEUES).length} queues, ${FEATURED.length} calls waiting for QA review`);
} catch (e) {
  await q('rollback');
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
