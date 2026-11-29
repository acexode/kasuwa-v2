#!/usr/bin/env node
/**
 * Marketing demo data for the Sequences, Forms and Events screens (W18-B). Run after `seed-demo.mjs` and `seed-marketing-w18.mjs`:
 *
 *   node scripts/seed-marketing-w18b.mjs            # create whatever is missing (safe to repeat)
 *
 * Through the public API: sequences, forms and events. Straight SQL (tenant context set, like seed-marketing-w18.mjs): enrolments,
 * sends, tasks, form views and submissions, event registrations and reminders, because those come from the sending engine,
 * visitors and webhooks that the demo does not run.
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
const people = (await api('GET', '/records/person?limit=200')).data;

// ---- sequences ---------------------------------------------------------------------------------------------------------
const seqs = (await api('GET', '/records/sequence?limit=100')).data;
async function sequence(name, status, steps, settings) {
  let s = seqs.find((x) => x.name === name);
  if (!s) { s = (await api('POST', '/records/sequence', { name, steps, settings })).data; say(`sequence: ${name}`); }
  return { ...s, want: status };
}
const rules = { throttlePerMinute: 30, dailyLimitPerMailbox: 100, quietHours: { start: '21:00', end: '07:00', timeZone: 'Africa/Lagos' }, sendWindow: { start: '08:00', end: '18:00', timeZone: 'Africa/Lagos', weekdaysOnly: true }, stopOnReply: true, stopOnMeeting: true, stopOnDealClosed: true };
const logistics = await sequence('New logistics leads, 14 days', 'active', [
  { kind: 'email', delayDays: 0, subject: 'Fleet tracking for {{account.name}}', body: 'Hi {{first_name}}, I saw {{account.name}} runs vans across Lagos and Kano. We help logistics teams cut idle time by about 18%…' },
  { kind: 'whatsapp', delayDays: 2, name: 'Short nudge', body: 'Hi {{first_name}}, Tunde from Demo Workspace. Did my email about fleet tracking reach you? Happy to send a 2-minute video.' },
  { kind: 'call_task', delayDays: 1, title: 'Call if they read but didn’t reply', body: 'Opens the “Logistics discovery” call script with their last email and WhatsApp read status.' },
  { kind: 'email', delayDays: 4, subject: 'Case study: Sunvale Foods', body: 'Sunvale tracks 12 vans with us and cut missed deliveries by a third. Here’s how…' },
  { kind: 'manual_task', delayDays: 7, title: 'Close the loop', body: 'Send a polite break-up note, or move to the quarterly newsletter.' },
], rules);
const trial = await sequence('Order Hub trial to paid', 'active', [
  { kind: 'whatsapp', delayDays: 0, name: 'Welcome to your trial', body: 'Hi {{first_name}}, welcome to Order Hub. Here is how to take your first order today.' },
  { kind: 'email', delayDays: 3, subject: 'Your first week on Order Hub', body: 'Hi {{first_name}}, three things most teams set up in week one…' },
  { kind: 'call_task', delayDays: 4, title: 'Trial check-in call', body: 'Ask what is blocking them from going live.' },
], rules);
const quiet = await sequence('Re-engage quiet deals', 'paused', [
  { kind: 'email', delayDays: 0, subject: 'Still on your list?', body: 'Hi {{first_name}}, checking in on the proposal we sent.' },
  { kind: 'whatsapp', delayDays: 3, name: 'Gentle follow-up', body: 'Hi {{first_name}}, any questions on the proposal?' },
  { kind: 'manual_task', delayDays: 5, title: 'Decide: keep or close', body: 'Close the deal as lost if there is still no reply.' },
], rules);
const draftSeq = await sequence('sequence 1', 'draft', [{ kind: 'email', delayDays: 0, subject: 'Hello', body: 'Hi {{first_name}}' }], {});
const mailbox = (await api('GET', '/connected-accounts')).data?.[0]?.id ?? null;
for (const s of [logistics, trial]) if (s.status !== 'active') await api('POST', `/sequences/${s.id}/activate`).catch((e) => say(`activate skipped: ${e.message}`));
for (const s of [quiet]) { if (s.status === 'draft') await api('POST', `/sequences/${s.id}/activate`).catch(() => undefined); }

// ---- forms and events (API) --------------------------------------------------------------------------------------------
const forms = (await api('GET', '/records/marketingForm?limit=100')).data;
async function form(name, slug, fields, settings, publish = true) {
  let f = forms.find((x) => x.name === name);
  if (!f) { f = (await api('POST', '/records/marketingForm', { name, slug, target: 'lead', fields, settings })).data; say(`form: ${name}`); }
  if (publish && f.status !== 'published') await api('POST', `/forms/${f.id}/publish`).catch((e) => say(`publish skipped: ${e.message}`));
  return f;
}
const brand = { eyebrow: 'SAHEL LOGISTICS · ORDER HUB', headline: 'Book a 20-minute demo', button: 'Request my demo', color: '#7B3F1E' };
const notice = { lawfulBasis: 'CONSENT', version: 'v3', text: 'Consent · notice v3, 1 Oct 2026' };
const demoForm = await form('Order Hub demo request', 'order-hub-demo', [
  { key: 'fullName', label: 'Full name', type: 'text', required: true, mapTo: 'fullName', placeholder: 'Adaeze Okafor' },
  { key: 'whatsapp', label: 'WhatsApp number', type: 'phone', required: true, mapTo: 'phone', placeholder: '+234 803 000 0000', helper: 'We’ll confirm your demo on WhatsApp.' },
  { key: 'email', label: 'Work email', type: 'email', required: false, mapTo: 'email' },
  { key: 'company', label: 'Company', type: 'text', required: true, mapTo: 'company' },
  { key: 'fleetSize', label: 'Fleet size', type: 'select', required: true, mapTo: 'custom', options: ['1 to 5 vehicles', '6 to 20 vehicles', '21 to 50 vehicles', 'More than 50'], placeholder: 'Choose…' },
  { key: 'state', label: 'State', type: 'text', required: true, mapTo: 'city' },
  { key: 'consent', label: 'I agree that Sahel Logistics may message me on WhatsApp about Order Hub. I can reply STOP at any time.', type: 'consent', required: false, mapTo: 'custom', consent: { channel: 'whatsapp', purpose: 'marketing' } },
], { successMessage: 'Thank you, we will message you on WhatsApp.', audience: 'lead', privacyNotice: notice, purpose: 'lead_capture', brand });
const meetupForm = await form('Lagos CX meetup registration', 'lagos-cx-meetup', [
  { key: 'fullName', label: 'Full name', type: 'text', required: true, mapTo: 'fullName' },
  { key: 'email', label: 'Work email', type: 'email', required: true, mapTo: 'email' },
  { key: 'phone', label: 'WhatsApp number', type: 'phone', required: false, mapTo: 'phone' },
  { key: 'consent', label: 'Send me reminders on WhatsApp.', type: 'consent', required: false, mapTo: 'custom', consent: { channel: 'whatsapp', purpose: 'marketing' } },
], { successMessage: 'You are registered.', audience: 'lead_and_contact', brand: { ...brand, eyebrow: 'LAGOS CX MEETUP', headline: 'Reserve your seat', button: 'Register' } });
const contactForm = await form('Contact us (website footer)', 'contact-us', [
  { key: 'fullName', label: 'Full name', type: 'text', required: true, mapTo: 'fullName' },
  { key: 'email', label: 'Email', type: 'email', required: true, mapTo: 'email' },
  { key: 'message', label: 'How can we help?', type: 'text', required: false, mapTo: 'custom' },
  { key: 'consent', label: 'Email me about Kasuwa.', type: 'consent', required: false, mapTo: 'custom', consent: { channel: 'email', purpose: 'marketing' } },
], { successMessage: 'Thanks, we will be in touch.', audience: 'lead' });
const surveyForm = await form('After-call satisfaction', 'after-call-csat', [
  { key: 'rating', label: 'How was your call?', type: 'select', required: true, mapTo: 'custom', options: ['Great', 'Fine', 'Poor'] },
  { key: 'phone', label: 'Phone', type: 'phone', required: true, mapTo: 'phone' },
], { successMessage: 'Thank you.', audience: 'contact', purpose: 'survey' });
const loremForm = await form('lorem ipsum', 'lorem-ipsum', [{ key: 'email', label: 'Email', type: 'email', required: true, mapTo: 'email' }], {}, false);

const events = (await api('GET', '/records/marketingEvent?limit=100')).data;
const inDays = (d, h = 16) => { const x = new Date(); x.setUTCDate(x.getUTCDate() + d); x.setUTCHours(h, 0, 0, 0); return x.toISOString(); };
async function event(name, body) {
  let e = events.find((x) => x.name === name);
  if (!e) { e = (await api('POST', '/records/marketingEvent', { name, ...body })).data; say(`event: ${name}`); }
  return e;
}
const meetup = await event('Lagos CX meetup', { kind: 'in_person', status: 'open', startsAt: inDays(5, 15), endsAt: inDays(5, 18), location: 'The Zone, Gbagada', capacity: 200, hostName: 'Ngozi Eze', registrationClosesAt: inDays(4, 23), formId: meetupForm.id });
const demo = await event('Order Hub live demo', { kind: 'online', status: 'open', startsAt: inDays(11, 10), endsAt: inDays(11, 11), joinUrl: 'https://meet.google.com/demo-hub', capacity: 300, hostName: 'Tunde Bello' });
const kano = await event('Kano distributors breakfast', { kind: 'in_person', status: 'planned', startsAt: inDays(53, 7), endsAt: inDays(53, 10), location: 'Bristol Palace Hotel, Kano', capacity: 60, hostName: 'Chidinma Okeke' });
const accra = await event('Accra logistics roundtable', { kind: 'in_person', status: 'completed', startsAt: inDays(-17, 11), endsAt: inDays(-17, 14), location: 'Kempinski, Accra', capacity: 60, hostName: 'Ngozi Eze' });
const webinar = await event('Contact centre in a box', { kind: 'online', status: 'completed', startsAt: inDays(-32, 14), endsAt: inDays(-32, 15), joinUrl: 'https://meet.google.com/box', capacity: 300, hostName: 'Tunde Bello' });
const nairobi = await event('Nairobi partner day', { kind: 'in_person', status: 'completed', startsAt: inDays(-51, 9), endsAt: inDays(-51, 16), location: 'Sarit Centre, Nairobi', capacity: 50, hostName: 'Chidinma Okeke' });
await api('PATCH', `/records/marketingForm/${meetupForm.id}`, { settings: { ...(meetupForm.settings ?? {}), eventId: meetup.id } });
await api('PATCH', `/records/marketingEvent/${meetup.id}`, { formId: meetupForm.id });

// ---- SQL: engagement the demo has no providers for ---------------------------------------------------------------------
const db = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL ?? env.DATABASE_OWNER_URL });
await db.connect();
try {
  await db.query('begin');
  const t = (await db.query('select id from tenant where slug = $1', [TENANT])).rows[0];
  await db.query(`select set_config('app.tenant_id', $1, true), set_config('app.programme_ids', '*', true)`, [t.id]);
  const member = (await db.query('select id from tenant_member where tenant_id = $1 limit 1', [t.id])).rows[0];
  const owners = { [logistics.id]: 'Tunde Bello', [trial.id]: 'Chidinma Okeke', [quiet.id]: 'Ngozi Eze' };
  for (const [id, name] of Object.entries(owners)) await db.query(`update sequence set created_by = jsonb_build_object('source', 'MANUAL', 'name', $2::text) where id = $1`, [id, name]);
  await db.query(`update sequence set status = 'paused' where id = $1 and status <> 'paused'`, [quiet.id]);

  // Enrolments with their sends and tasks (only for sequences that have none yet).
  const acct = (await db.query(`select id from channel_account where kind = 'WHATSAPP' and deleted_at is null limit 1`)).rows[0];
  async function enrol(seq, n, offset) {
    if ((await db.query('select 1 from sequence_enrolment where sequence_id = $1 limit 1', [seq.id])).rowCount) return;
    const steps = seq.steps;
    const pick = people.slice(offset, offset + n);
    for (const [i, p] of pick.entries()) {
      const replied = i % 4 === 3;
      const stepIndex = Math.min(steps.length - 1, 1 + (i % 3));
      const enrolledAt = `now() - interval '${(i % 12) + 2} days'`;
      const e = (await db.query(`insert into sequence_enrolment (tenant_id, sequence_id, person_id, owner_member_id, status, step_index, next_due_at, stop_reason, enrolled_at, finished_at)
        values ($1, $2, $3, $4, $5, $6, ${replied ? 'null' : `now() + interval '1 day'`}, $7, ${enrolledAt}, ${replied ? 'now()' : 'null'}) returning id`, [t.id, seq.id, p.id, member.id, replied ? 'replied' : 'active', stepIndex + (replied ? 1 : 0), replied ? 'reply' : null])).rows[0];
      for (let s = 0; s <= stepIndex; s++) {
        const st = steps[s];
        if (st.kind === 'call_task' || st.kind === 'manual_task') {
          await db.query(`insert into sequence_task (tenant_id, enrolment_id, person_id, assignee_member_id, kind, title, due_at, status, step_index, completed_at) values ($1, $2, $3, $4, $5, $6, now() - ($7 || ' hours')::interval, $8, $9, $10)`,
            [t.id, e.id, p.id, member.id, st.kind === 'call_task' ? 'call' : 'manual', st.title, String(i % 5), s === stepIndex && !replied && i % 2 === 0 ? 'open' : 'done', s, s === stepIndex && !replied && i % 2 === 0 ? null : new Date().toISOString()]);
          continue;
        }
        const ext = `wamid.demo-w18b-${e.id.slice(0, 8)}-${s}`;
        const log = (await db.query(`insert into sequence_send_log (tenant_id, enrolment_id, person_id, channel, step_index, provider_message_id) values ($1, $2, $3, $4, $5, $6) returning id`, [t.id, e.id, p.id, st.kind, s, st.kind === 'whatsapp' ? ext : null])).rows[0];
        if (st.kind === 'email' && i % 10 < 7) await db.query(`insert into email_event (tenant_id, kind, delivery_id) values ($1, 'open', $2)`, [t.id, log.id]);
        if (st.kind === 'whatsapp' && acct && i % 10 < 8) {
          const conv = (await db.query(`insert into conversation (tenant_id, subject, channel, channel_account_id, person_id, contact_address, status) values ($1, 'Sequence', 'WHATSAPP', $2, $3, $4, 'OPEN') returning id`, [t.id, acct.id, p.id, String(p.phones?.primaryPhoneNumber ?? '')])).rows[0];
          await db.query(`insert into chat_message (tenant_id, conversation_id, direction, sender_type, kind, body, channel_account_id, external_id, status, sent_at, delivered_at, read_at) values ($1, $2, 'OUT', 'SYSTEM', 'TEXT', 'seq', $3, $4, 'READ', now(), now(), now())`, [t.id, conv.id, acct.id, ext]);
        }
      }
    }
    say(`enrolments: ${seq.name} (${pick.length})`);
  }
  await enrol(logistics, Math.min(38, people.length), 0);
  await enrol(trial, Math.min(22, Math.max(0, people.length - 10)), 10);
  await enrol(quiet, Math.min(8, people.length), 4);

  // New leads are shared out round robin (the forms list says so under "Then").
  if (!(await db.query('select 1 from lead_assignment_rule where tenant_id = $1 and deleted_at is null limit 1', [t.id])).rowCount) await db.query(`insert into lead_assignment_rule (tenant_id, name, method) values ($1, 'Round robin', 'ROUND_ROBIN')`, [t.id]);

  // Form views and submissions over the last 30 days.
  async function traffic(f, views, submits, createdShare, hosted, embedHost) {
    if ((await db.query('select 1 from form_view where form_id = $1 limit 1', [f.id])).rowCount) return;
    if (hosted) await db.query(`insert into form_view (tenant_id, form_id, source, viewed_at) select $1, $2, 'hosted', now() - (random() * interval '29 days') from generate_series(1, $3)`, [t.id, f.id, hosted === true ? views : Math.round(views * 0.6)]);
    if (embedHost) await db.query(`insert into form_view (tenant_id, form_id, source, origin, viewed_at) select $1, $2, 'embed', $4, now() - (random() * interval '29 days') from generate_series(1, $3)`, [t.id, f.id, hosted ? views - Math.round(views * 0.6) : views, embedHost]);
    await db.query(`insert into form_submission (tenant_id, form_id, data, outcome, created_at) select $1, $2, '{}'::jsonb, jsonb_build_object('created', (g % 100) < $4), now() - (random() * interval '29 days') from generate_series(1, $3) g`, [t.id, f.id, submits, createdShare]);
    await db.query(`update marketing_form set submit_count = (select count(*) from form_submission where form_id = $1) where id = $1`, [f.id]);
    say(`traffic: ${f.name}`);
  }
  await traffic(demoForm, 1840, 240, 63, 'both', 'sahel.ng');
  await traffic(meetupForm, 620, 142, 60, true, null);
  await traffic(contactForm, 4210, 186, 66, false, 'sahel.ng');
  await traffic(surveyForm, 380, 96, 63, true, null);
  // The meetup form and the demo form feed journeys: link the follow-up journey to the demo form.
  await db.query(`update journey set entry = jsonb_build_object('kind', 'form', 'formId', $1::text) where name = 'Order Hub demo follow-up' and tenant_id = $2 and entry->>'kind' <> 'form'`, [demoForm.id, t.id]);

  // Event registrations.
    const channels = ['whatsapp', 'email', 'whatsapp', 'email', 'sms', 'whatsapp'];
  const GUEST_FIRST = ['Adaeze', 'Yaw', 'Fúnmi', 'Wanjiru', 'Ibrahim', 'Chiamaka', 'Kwame', 'Amina', 'Tunde', 'Nneka', 'Kofi', 'Zainab', 'Emeka', 'Abena', 'Musa', 'Ngozi'];
  const GUEST_LAST = ['Okafor', 'Asante', 'Balógun', 'Kamau', 'Abubakar', 'Nnaji', 'Mensah', 'Bello', 'Eze', 'Owusu', 'Danjuma', 'Okeke', 'Adéyẹmí', 'Boateng'];
  const sources = ['Hot and warm leads broadcast', 'Lagos CX meetup invite (email)', 'Shared links and LinkedIn', 'Added by sales reps'];
  async function registrations(ev, n, mix = true, attended = 0) {
    if ((await db.query('select 1 from event_registration where event_id = $1 limit 1', [ev.id])).rowCount) return;
    for (let i = 0; i < n; i++) {
      const p = people[i % people.length];
      const email = `${String(p.emails?.primaryEmail ?? `guest${i}@example.com`).replace('@', `+${ev.id.slice(0, 4)}-${i}@`)}`;
      const status = attended ? (i < attended ? 'attended' : 'no_show') : mix ? (i % 24 === 5 ? 'declined' : i % 6 === 2 ? 'registered' : 'confirmed') : 'confirmed';
      await db.query(`insert into event_registration (tenant_id, event_id, person_id, email, full_name, status, channel, source, checked_in_at, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() - ($10 || ' days')::interval)
        on conflict do nothing`, [t.id, ev.id, i < people.length ? p.id : null, email, i < people.length ? `${p.name?.firstName ?? ''} ${p.name?.lastName ?? ''}`.trim() : `${GUEST_FIRST[i % GUEST_FIRST.length]} ${GUEST_LAST[Math.floor(i / GUEST_FIRST.length) % GUEST_LAST.length]}`, status, channels[i % channels.length], sources[i % sources.length], status === 'attended' ? new Date().toISOString() : null, String((i % 20) + 1)]);
    }
    say(`registrations: ${ev.name} (${n})`);
  }
  await registrations(meetup, 142);
  await registrations(demo, 64);
  await registrations(kano, 18, false);
  await registrations(accra, 48, true, 31);
  await registrations(webinar, 120, true, 56);
  await registrations(nairobi, 36, true, 30);
  // Lead scores the attendee table shows.
  for (const [i, p] of people.entries()) await db.query(`insert into lead_score (tenant_id, person_id, score, grade) values ($1, $2, $3, 'B') on conflict (tenant_id, person_id) do nothing`, [t.id, p.id, 35 + ((i * 17) % 60)]);
  const reminders = [
    [meetup, 'Confirmation with map pin', 'whatsapp', 'registered', 'on_registration', null, 'sent', 142, 139],
    [meetup, '2 days to go · reply YES to confirm', 'whatsapp', 'registered', 'scheduled', inDays(2, 10), 'sent', 118, 98],
    [meetup, 'See you at 16:00 · parking note', 'whatsapp', 'registered', 'scheduled', inDays(5, 14), 'scheduled', 0, 0],
    [meetup, 'Thanks, slides and recording', 'sms', 'checked_in', 'scheduled', inDays(6, 10), 'scheduled', 0, 0],
    [demo, 'Reminder 1', 'email', 'registered', 'scheduled', inDays(10, 9), 'scheduled', 0, 0],
  ];
  for (const [ev, title, channel, audience, trigger, sendAt, status, sent, read] of reminders) {
    if ((await db.query('select 1 from event_reminder where event_id = $1 and title = $2', [ev.id, title])).rowCount) continue;
    await db.query(`insert into event_reminder (tenant_id, event_id, title, channel, audience, trigger, send_at, status, sent_count, read_count, position) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, (select count(*) from event_reminder where event_id = $2))`, [t.id, ev.id, title, channel, audience, trigger, sendAt, status, sent, read]);
  }
  await db.query('commit');
} catch (e) {
  await db.query('rollback').catch(() => undefined);
  throw e;
} finally {
  await db.end();
}
say('done');
