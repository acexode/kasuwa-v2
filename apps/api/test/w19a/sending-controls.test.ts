import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService, row, rows } from '../../src/core/db/db.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { BroadcastsService } from '../../src/modules/marketing/broadcasts.service';
import { EventRemindersService } from '../../src/modules/marketing/event-reminders.service';
import { JourneysService } from '../../src/modules/marketing/journeys.service';
import { SendGateService } from '../../src/modules/marketing/send-gate';
import { SequencesService } from '../../src/modules/sequences/sequences.service';
import { LogMailer, MAILER } from '../../src/modules/messaging/mailer/mailer';
import { api, signup, startApp, type TestTenant } from '../helpers/app';
import { bindPorts, exec, FakeChannel, FakeConsent, mkPerson, q } from '../w44/helpers';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
const consent = new FakeConsent();
const channel = new FakeChannel();
const put = (path: string, body: object) => A.raw('put', path).send(body);

const bind = () => {
  bindPorts(app, { consent, channel });
  const r = app.get(EventRemindersService) as unknown as { consentPort?: unknown; channelPort?: unknown };
  r.consentPort = consent;
  r.channelPort = channel;
};
const setCap = (enabled: boolean, max = 3, budgets: object = {}) => put('/marketing/settings', { frequencyCapEnabled: enabled, frequencyCapMax: max, budgets });
const logSends = (personId: string, n: number, channelName = 'whatsapp', ago = '1 hour') =>
  exec(app, t.tenantId, sql`insert into marketing_send_log (tenant_id, person_id, channel, source) select ${t.tenantId}, ${personId}, ${channelName}, 'broadcast' from generate_series(1, ${n}) g`)
    .then(() => exec(app, t.tenantId, sql`update marketing_send_log set sent_at = now() - ${sql.raw(`interval '${ago}'`)} where person_id = ${personId} and sent_at > now() - interval '1 minute'`));
const countLog = (personId: string) => q<{ n: number }>(app, t.tenantId, (tx) => row(tx, sql`select count(*)::int n from marketing_send_log where person_id = ${personId}`) as never).then((r) => r.n);

beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'W19A Sending');
  A = api(app, t.token, t.slug);
  bind();
});
afterAll(async () => {
  await app?.close();
});

const mkSegment = async (title: string) => {
  const seg = (await A.post('/records/segment', { name: `Seg ${title}`, objectType: 'person', rules: { filter: { jobTitle: { eq: title } } } })).body.data.id as string;
  consent.decide = () => ({ allowed: true });
  await A.post(`/segments/${seg}/refresh`);
  return seg;
};
const mkBroadcast = async (segmentId: string, over: object = {}) => {
  const r = await A.post('/marketing/broadcasts', { name: 'Promo', channel: 'whatsapp', segmentId, template: { name: 'promo_v1', language: 'en', params: ['{{person.name.firstName}}'] }, ...over });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.data.id as string;
};

describe('Settings → Marketing', () => {
  it('defaults to a cap of 3 a week, saves changes and writes them to the audit log', async () => {
    const d = (await A.get('/marketing/settings')).body.data;
    expect(d).toMatchObject({ frequencyCapEnabled: true, frequencyCapMax: 3, windowDays: 7 });
    expect(d.budgets).toEqual({ whatsapp: null, sms: null, email: null, events_ads: null });
    expect((await put('/marketing/settings', { frequencyCapEnabled: true, frequencyCapMax: 0, budgets: {} })).status).toBe(400);
    expect((await put('/marketing/settings', { frequencyCapEnabled: true, frequencyCapMax: 3, budgets: { sms: '-5' } })).status).toBe(400);
    const saved = (await setCap(true, 4, { whatsapp: '120000000', sms: '0' })).body.data;
    expect(saved).toMatchObject({ frequencyCapMax: 4, budgets: { whatsapp: '120000000', sms: null } });
    const log = await app.get(AuditService).query(t.tenantId, {});
    expect(log.data.some((e) => e.type === 'marketing.settings_changed')).toBe(true);
    await setCap(true, 3);
  });
});

describe('frequency cap', () => {
  const phones = ['08031000001', '08031000002', '08031000003', '08031000004'];
  let people: string[];
  let seg: string;
  beforeAll(async () => {
    people = [];
    for (const [i, p] of phones.entries()) people.push(await mkPerson(A, { first: `C${i}`, phone: p, email: `cap${i}@x.com`, jobTitle: 'CapSet' }));
    seg = await mkSegment('CapSet');
    await setCap(true, 3);
  });

  it('leaves people at the cap out of a broadcast and shows them as an excluded reason', async () => {
    await logSends(people[0]!, 3);
    await logSends(people[1]!, 2); // under the cap
    const id = await mkBroadcast(seg);
    const est = (await A.get(`/marketing/broadcasts/${id}/estimate`)).body.data;
    expect(est).toMatchObject({ recipients: 3, frequencyCap: { enabled: true, max: 3 } });
    expect(est.excluded).toMatchObject({ frequency_cap: 1 });
  });

  it('counts only the last 7 days', async () => {
    await logSends(people[2]!, 3, 'whatsapp', '8 days');
    const id = await mkBroadcast(seg);
    expect((await A.get(`/marketing/broadcasts/${id}/estimate`)).body.data.recipients).toBe(3);
  });

  it('can be switched off, and raised', async () => {
    const id = await mkBroadcast(seg);
    await setCap(false, 3);
    const off = (await A.get(`/marketing/broadcasts/${id}/estimate`)).body.data;
    expect(off.recipients).toBe(4);
    expect(off.excluded.frequency_cap).toBeUndefined();
    await setCap(true, 4);
    expect((await A.get(`/marketing/broadcasts/${id}/estimate`)).body.data.recipients).toBe(4);
    await setCap(true, 3);
  });

  it('records each broadcast send and holds back someone who reaches the cap mid-send', async () => {
    const id = await mkBroadcast(seg);
    channel.sent.length = 0;
    expect((await A.post(`/marketing/broadcasts/${id}/start`)).body.data).toMatchObject({ recipients: 3 });
    // person 1 reaches the cap after the broadcast was queued
    await logSends(people[1]!, 1);
    const before = await countLog(people[3]!);
    const r = await app.get(BroadcastsService).sendTick(t.tenantId);
    expect(r).toMatchObject({ sent: 2, skipped: 1 });
    expect(channel.sent.map((m) => m.to).sort()).toEqual(['2348031000003', '2348031000004']);
    expect(await countLog(people[3]!)).toBe(before + 1);
    const reasons = await q<{ reason: string }[]>(app, t.tenantId, (tx) => rows(tx, sql`select reason from broadcast_delivery where broadcast_id = ${id} and status = 'skipped'`) as never);
    expect(reasons).toEqual([{ reason: 'frequency_cap' }]);
  });

  it('a journey step waits for the next free slot instead of exiting the person', async () => {
    const p = await mkPerson(A, { first: 'JourneyCap', phone: '08031000010', jobTitle: 'JCap' });
    await logSends(p, 3, 'whatsapp', '2 days');
    const j = await A.post('/records/journey', { name: 'Cap journey', entry: { kind: 'manual' }, definition: { start: 's1', steps: [{ id: 's1', type: 'send_whatsapp', settings: { text: 'Hello' }, next: null }] } });
    await A.post(`/marketing/journeys/${j.body.data.id}/activate`);
    channel.sent.length = 0;
    await A.post(`/marketing/journeys/${j.body.data.id}/enrol`, { personIds: [p] });
    expect(channel.sent).toHaveLength(0);
    const e = await q<{ status: string; next_run_at: string }>(app, t.tenantId, (tx) => row(tx, sql`select status, next_run_at from journey_enrolment where journey_id = ${j.body.data.id}`) as never);
    expect(e.status).toBe('active');
    // the oldest of the three sends was 2 days ago, so a slot opens about 5 days from now
    const days = (new Date(e.next_run_at).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(4.9);
    expect(days).toBeLessThan(5.1);

    // when the slot opens the step runs and is logged
    await exec(app, t.tenantId, sql`delete from marketing_send_log where person_id = ${p}`);
    await exec(app, t.tenantId, sql`update journey_enrolment set next_run_at = now() - interval '1 minute' where journey_id = ${j.body.data.id}`);
    await app.get(JourneysService).tick(t.tenantId);
    expect(channel.sent).toHaveLength(1);
    expect(await countLog(p)).toBe(1);
  });

  it('a sequence step waits too', async () => {
    const p = await mkPerson(A, { first: 'SeqCap', phone: '08031000011', jobTitle: 'SCap' });
    await logSends(p, 3, 'whatsapp', '1 day');
    const s = await A.post('/records/sequence', { name: 'Cap sequence', steps: [{ kind: 'whatsapp', body: 'Hi', delayDays: 0 }], settings: {} });
    await A.post(`/sequences/${s.body.data.id}/activate`);
    await A.post(`/sequences/${s.body.data.id}/enrol`, { personIds: [p] });
    channel.sent.length = 0;
    const r = await app.get(SequencesService).tick(t.tenantId);
    expect(r.deferred).toBeGreaterThanOrEqual(1);
    expect(channel.sent).toHaveLength(0);
    const e = await q<{ status: string; next_due_at: string }>(app, t.tenantId, (tx) => row(tx, sql`select status, next_due_at from sequence_enrolment where sequence_id = ${s.body.data.id}`) as never);
    expect(e.status).toBe('active');
    expect(new Date(e.next_due_at).getTime()).toBeGreaterThan(Date.now() + 5 * 86_400_000);
  });

  it('never applies to transactional messages (service purpose)', async () => {
    const p = people[0]!; // at the cap
    const gate = new SendGateService();
    const marketing = await q<{ allowed: boolean }>(app, t.tenantId, (tx) => gate.check(tx, t.tenantId, consent, { personId: p, channel: 'whatsapp', purpose: 'marketing' }) as never);
    expect(marketing).toMatchObject({ allowed: false, reason: 'frequency_cap' });
    const service = await q<{ allowed: boolean }>(app, t.tenantId, (tx) => gate.check(tx, t.tenantId, consent, { personId: p, channel: 'whatsapp', purpose: 'service' }) as never);
    expect(service.allowed).toBe(true);
  });
});

describe('marketing budget', () => {
  let seg: string;
  let people: string[];
  // Earlier tests in this workspace already sent some WhatsApp this month; the budget lines add to that.
  let base = 0;
  beforeAll(async () => {
    people = [];
    for (let i = 0; i < 4; i++) people.push(await mkPerson(A, { first: `Bg${i}`, phone: `0803200000${i}`, jobTitle: 'BudgetSet' }));
    seg = await mkSegment('BudgetSet');
    await exec(app, t.tenantId, sql`insert into fx_rate (tenant_id, rate_date, base, quote, rate) values (${t.tenantId}, current_date, 'USD', 'NGN', 1500) on conflict do nothing`);
    await setCap(false, 3, { whatsapp: '1000000' });
    base = Number((await A.get('/marketing/settings')).body.data.spentMinor.whatsapp);
  });

  it('shows this send and what is left of the month', async () => {
    const id = await mkBroadcast(seg);
    const est = (await A.get(`/marketing/broadcasts/${id}/estimate`)).body.data;
    const send = Math.round(0.0516 * 1500 * 100) * 4;
    expect(est.totalMinor).toBe(String(send));
    expect(est.budget).toMatchObject({ channel: 'whatsapp', currencyCode: 'NGN', budgetMinor: 1_000_000, spentMinor: base, thisSendMinor: send, leftMinor: 1_000_000 - base - send, over: false });
    expect(est.budget.usedPercent).toBe(Math.round(((base + send) / 1_000_000) * 100));
  });

  it('counts messages already sent this month and recorded costs under events and ads', async () => {
    await logSends(people[0]!, 100, 'whatsapp', '1 minute');
    const unit = Math.round(0.0516 * 1500 * 100);
    const s = (await A.get('/marketing/settings')).body.data;
    expect(s.spentMinor.whatsapp).toBe(String(base + unit * 100));
    const id = await mkBroadcast(seg);
    const est = (await A.get(`/marketing/broadcasts/${id}/estimate`)).body.data;
    expect(est.budget.spentMinor).toBe(base + unit * 100);
    expect(est.budget.leftMinor).toBe(1_000_000 - base - unit * 100 - unit * 4);
    // Recorded costs count towards the events/ads budget
    await A.post('/marketing/attribution/costs', { refType: 'other', label: 'Radio spot', amountMinor: '250000' });
    expect((await A.get('/marketing/settings')).body.data.spentMinor.events_ads).toBe('250000');
  });

  it('warns but does not block when over the budget, and records sending anyway in the audit log', async () => {
    await setCap(false, 3, { whatsapp: '800000' });
    const id = await mkBroadcast(seg);
    const est = (await A.get(`/marketing/broadcasts/${id}/estimate`)).body.data;
    expect(est.budget.over).toBe(true);
    expect(est.budget.leftMinor).toBe(0);
    const start = await A.post(`/marketing/broadcasts/${id}/start`, { overBudgetConfirmed: true });
    expect(start.status).toBe(201);
    expect(start.body.data).toMatchObject({ status: 'sending', overBudget: true });
    const log = (await app.get(AuditService).query(t.tenantId, {})).data.find((e) => e.type === 'marketing.budget_exceeded');
    expect(log).toBeTruthy();
    expect(log!.payload).toMatchObject({ channel: 'whatsapp', budgetMinor: 800000, confirmed: true });
    await app.get(BroadcastsService).sendTick(t.tenantId);
  });

  it('has no budget line for a channel without a budget', async () => {
    const sms = await mkBroadcast(seg, { channel: 'sms', template: { body: 'Hi' } });
    expect((await A.get(`/marketing/broadcasts/${sms}/estimate`)).body.data.budget).toBeNull();
  });
});

describe('send a test to my WhatsApp', () => {
  it('asks for a phone number when the member has none', async () => {
    const r = await A.post('/marketing/test-send', { channel: 'whatsapp', text: 'Hello {{person.name.firstName|there}}' });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain('no_phone');
  });

  it('sends to the member phone with merge fields from a sample contact, outside results, the cap and the budget', async () => {
    await app.get(DbService).withGlobalTx((tx) => tx.execute(sql`update "user" set phone = '+2348012345678' where id = ${t.userId}`));
    const sample = await mkPerson(A, { first: 'Sample', phone: '08039990000', jobTitle: 'TestSample' });
    channel.sent.length = 0;
    const before = await q<{ n: number }>(app, t.tenantId, (tx) => row(tx, sql`select (select count(*)::int from marketing_send_log) + (select count(*)::int from broadcast_delivery) n`) as never);
    const r = await A.post('/marketing/test-send', { channel: 'whatsapp', text: 'Hello {{person.name.firstName|there}} from {{journey.name}}', personId: sample, extra: { journey: { name: 'Welcome' } } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(channel.sent).toEqual([{ channel: 'whatsapp', to: '2348012345678', text: 'Hello Sample from Welcome' }]);
    const after = await q<{ n: number }>(app, t.tenantId, (tx) => row(tx, sql`select (select count(*)::int from marketing_send_log) + (select count(*)::int from broadcast_delivery) n`) as never);
    expect(after.n).toBe(before.n);
    const tpl = await A.post('/marketing/test-send', { channel: 'whatsapp', template: { name: 'promo_v1', language: 'en', params: ['{{person.name.firstName}}'] }, personId: sample });
    expect(tpl.status).toBe(201);
    expect(channel.sent[1]).toMatchObject({ template: { name: 'promo_v1', params: ['Sample'] } });
    expect((await A.post('/marketing/test-send', { channel: 'whatsapp' })).status).toBe(400);
  });
});

describe('best time per person', () => {
  it('schedules each person at their own best hour, the audience best hour for people with fewer than 3 reads, always within 24 h', async () => {
    const mk = (i: number) => mkPerson(A, { first: `Bt${i}`, phone: `0803300000${i}`, jobTitle: 'BestTime' });
    const [heavy, light, none] = [await mk(1), await mk(2), await mk(3)];
    const seg = await mkSegment('BestTime');
    await setCap(false, 3);
    const tz = 'Africa/Lagos';
    const conv = async (p: string) => (await q<{ id: string }>(app, t.tenantId, (tx) => row(tx, sql`insert into conversation (tenant_id, subject, channel, person_id) values (${t.tenantId}, 'c', 'WHATSAPP', ${p}) returning id`) as never)).id;
    const read = async (p: string, hour: number, n: number) => {
      const c = await conv(p);
      for (let i = 0; i < n; i++) await exec(app, t.tenantId, sql`insert into chat_message (tenant_id, conversation_id, direction, sender_type, kind, external_id, status, read_at) values (${t.tenantId}, ${c}, 'OUT', 'SYSTEM', 'TEMPLATE', ${`bt-${p}-${i}`}, 'READ', (date_trunc('day', now() at time zone ${tz}) - interval '1 day' + ${sql.raw(`interval '${hour} hours 5 minutes'`)}) at time zone ${tz})`);
    };
    await read(heavy, 19, 3); // 3 reads: own hour 19
    await read(light, 7, 1); // fewer than 3: audience hour; 19 outnumbers 7 across the audience
    const id = await mkBroadcast(seg, { bestTime: true });
    const start = (await A.post(`/marketing/broadcasts/${id}/start`)).body.data;
    expect(start.bestTime).toEqual({ personal: 1, segment: 2, none: 0 });
    const d = await q<{ person_id: string; not_before: string | null }[]>(app, t.tenantId, (tx) => rows(tx, sql`select person_id, not_before from broadcast_delivery where broadcast_id = ${id}`) as never);
    const hourOf = (iso: string) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hour12: false }).format(new Date(iso))) % 24;
    for (const x of d) {
      expect(x.not_before).toBeTruthy();
      expect(hourOf(x.not_before!)).toBe(19);
      expect(new Date(x.not_before!).getTime() - Date.now()).toBeLessThan(24 * 3_600_000 + 5000);
    }
    expect(d).toHaveLength(3);
    expect(none).toBeTruthy();
  });

  it('falls back to sending at once when nobody has any read history', async () => {
    await mkPerson(A, { first: 'Nh', phone: '08034000001', jobTitle: 'NoHistory' });
    const seg = await mkSegment('NoHistory');
    const id = await mkBroadcast(seg, { bestTime: true });
    expect((await A.post(`/marketing/broadcasts/${id}/start`)).body.data.bestTime).toEqual({ personal: 0, segment: 0, none: 1 });
    const d = await q<{ not_before: string | null }[]>(app, t.tenantId, (tx) => rows(tx, sql`select not_before from broadcast_delivery where broadcast_id = ${id}`) as never);
    expect(d[0]!.not_before).toBeNull();
  });

  it('still respects quiet hours: a due delivery is deferred by the consent layer', async () => {
    const seg = await mkSegment('NoHistory');
    const id = await mkBroadcast(seg, { bestTime: false });
    await A.post(`/marketing/broadcasts/${id}/start`);
    consent.decide = () => ({ allowed: false, reason: 'quiet_hours', retryAt: new Date(Date.now() + 3_600_000) });
    const r = await app.get(BroadcastsService).sendTick(t.tenantId);
    expect(r.deferred).toBeGreaterThanOrEqual(1);
    consent.decide = () => ({ allowed: true });
  });
});

describe('email as a broadcast channel', () => {
  let mailer: LogMailer;
  let seg: string;
  let people: string[];
  beforeAll(async () => {
    mailer = app.get(MAILER) as LogMailer;
    people = [];
    for (let i = 0; i < 3; i++) people.push(await mkPerson(A, { first: `Em${i}`, email: `em${i}@w19a.test`, jobTitle: 'EmailSet' }));
    await mkPerson(A, { first: 'NoEmail', phone: '08035000001', jobTitle: 'EmailSet' });
    seg = await mkSegment('EmailSet');
    await setCap(true, 3);
  });
  const mk = async (over: object = {}) => {
    const r = await A.post('/marketing/broadcasts', { name: 'Newsletter', channel: 'email', segmentId: seg, template: { subject: 'Hello {{person.name.firstName}}', html: '<p>Hi {{person.name.firstName}} <a href="https://example.com/offer">Offer</a></p>', fromEmail: 'news@w19a.test' }, ...over });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.data.id as string;
  };

  it('validates the email and estimates a zero cost with the people who have an address', async () => {
    expect((await A.post('/marketing/broadcasts', { name: 'x', channel: 'email', segmentId: seg, template: {} })).status).toBe(400);
    const id = await mk();
    const est = (await A.get(`/marketing/broadcasts/${id}/estimate`)).body.data;
    expect(est).toMatchObject({ recipients: 3, totalMinor: '0', approximate: false });
    expect(est.excluded).toMatchObject({ no_email: 1 });
  });

  it('sends through the campaign mailer with tracking and gates every message', async () => {
    const id = await mk();
    // One recipient is suppressed after the broadcast was frozen.
    expect((await A.post(`/marketing/broadcasts/${id}/start`)).body.data).toMatchObject({ status: 'sending', recipients: 3 });
    await exec(app, t.tenantId, sql`insert into email_suppression (tenant_id, email, reason) values (${t.tenantId}, 'em2@w19a.test', 'manual') on conflict do nothing`);
    mailer.sent.length = 0;
    const r = await app.get(BroadcastsService).sendTick(t.tenantId);
    expect(r).toMatchObject({ sent: 2, skipped: 1 });
    expect(mailer.sent.map((m) => m.to).sort()).toEqual(['em0@w19a.test', 'em1@w19a.test']);
    expect(mailer.sent[0]!.subject).toMatch(/^Hello Em\d$/);
    expect(String(mailer.sent[0]!.html)).toContain('/t/'); // tracked link, not the raw URL
    expect(await countLog(people[0]!)).toBeGreaterThanOrEqual(1);

    // opens and clicks come back through the campaign tracking and show on the results page
    await exec(app, t.tenantId, sql`update campaign_delivery set status = 'delivered', opened_at = now() where email = 'em0@w19a.test'`);
    await exec(app, t.tenantId, sql`update campaign_delivery set clicked_at = now() where email = 'em0@w19a.test'`);
    const res = (await A.get(`/marketing/broadcasts/${id}/results`)).body.data;
    expect(res.channel).toBe('email');
    expect(res.funnel).toMatchObject({ sent: 2, delivered: 1, read: 1, clicked: 1, replied: 0 });
  });

  it('keeps hidden campaigns out of the Campaigns list', async () => {
    const list = (await A.get('/campaigns')).body.data as { name: string }[];
    expect(list.some((c) => c.name === 'Newsletter')).toBe(false);
  });

  it('holds email at the cap like every other channel', async () => {
    await logSends(people[0]!, 3, 'email');
    const id = await mk();
    expect((await A.get(`/marketing/broadcasts/${id}/estimate`)).body.data.excluded).toMatchObject({ frequency_cap: 1 });
  });
});

describe('event reminders and "Message attendees"', () => {
  let eventId: string;
  const people: Record<string, string> = {};
  const reg = (key: string, status: string, checkedIn = false) => exec(app, t.tenantId, sql`insert into event_registration (tenant_id, event_id, person_id, email, full_name, status, checked_in_at) values (${t.tenantId}, ${eventId}, ${people[key]}, ${`${key}@ev.test`}, ${key}, ${status}, ${checkedIn ? sql`now()` : sql`null`})`);

  beforeAll(async () => {
    await setCap(false, 3);
    const ev = await A.post('/records/marketingEvent', { name: 'Trade fair', kind: 'in_person', status: 'open', location: 'Eko Hotel', startsAt: new Date(Date.now() - 3_600_000).toISOString() });
    eventId = ev.body.data.id;
    const mk = async (key: string, phone: string) => { people[key] = await mkPerson(A, { first: key, phone, email: `${key}@ev.test`, jobTitle: 'EventPerson' }); };
    await mk('ada', '08036000001'); await mk('bola', '08036000002'); await mk('chi', '08036000003'); await mk('dayo', '08036000004');
    await reg('ada', 'attended', true);
    await reg('bola', 'confirmed');
    await reg('chi', 'registered');
    await reg('dayo', 'cancelled');
  });

  it('opens the composer with an event audience: all registered, confirmed, checked in, no-shows', async () => {
    const count = async (status: string) => {
      const b = await A.post('/marketing/broadcasts', { name: `Attendees ${status}`, channel: 'whatsapp', eventAudience: { eventId, status }, template: { name: 'promo_v1', language: 'en', params: [] } });
      expect(b.status, JSON.stringify(b.body)).toBe(201);
      return (await A.get(`/marketing/broadcasts/${b.body.data.id}/estimate`)).body.data.recipients as number;
    };
    expect(await count('registered')).toBe(3);
    expect(await count('confirmed')).toBe(2);
    expect(await count('checked_in')).toBe(1);
    expect(await count('no_show')).toBe(2); // registered or confirmed, never checked in, and the event has started
    const detail = (await A.get(`/marketing/broadcasts/${(await A.get('/marketing/broadcasts')).body.data[0].id}`)).body.data;
    expect(detail.eventAudience.eventId).toBe(eventId);
    expect(detail.eventName).toBe('Trade fair');
    expect((await A.post('/marketing/broadcasts', { name: 'x', channel: 'sms', template: { body: 'hi' } })).status).toBe(400); // needs a segment or an event
    expect((await A.post('/marketing/broadcasts', { name: 'x', channel: 'sms', eventAudience: { eventId: '00000000-0000-4000-8000-000000000001', status: 'registered' }, template: { body: 'hi' } })).status).toBe(400);
  });

  it('sends a scheduled reminder at its time, on its channel, to the right audience, and marks it sent with counts', async () => {
    const r = await A.post(`/marketing/events/${eventId}/reminders`, { title: 'See you tomorrow', channel: 'sms', audience: 'confirmed', trigger: 'scheduled', sendAt: new Date(Date.now() + 3_600_000).toISOString(), body: 'Hi {{person.name.firstName}}, {{event.name}} is on at {{event.place}}' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const svc = app.get(EventRemindersService);
    channel.sent.length = 0;
    expect(await svc.tick(t.tenantId)).toEqual({ sent: 0, skipped: 0, failed: 0, deferred: 0 }); // not due yet
    await exec(app, t.tenantId, sql`update event_reminder set send_at = now() - interval '1 minute' where id = ${r.body.data.id}`);
    // consent denies one of the two confirmed people
    consent.decide = (qy) => (qy.personId === people.ada ? { allowed: false, reason: 'dnd' } : { allowed: true });
    expect(await svc.tick(t.tenantId)).toEqual({ sent: 1, skipped: 1, failed: 0, deferred: 0 });
    consent.decide = () => ({ allowed: true });
    expect(channel.sent).toHaveLength(1);
    expect(channel.sent[0]).toMatchObject({ channel: 'sms', to: '2348036000002', text: 'Hi bola, Trade fair is on at Eko Hotel' });
    const d = (await A.get(`/marketing/events/${eventId}/detail`)).body.data.reminders.find((x: { id: string }) => x.id === r.body.data.id);
    expect(d).toMatchObject({ status: 'sent', sentCount: 1, skippedCount: 1 });
    // never twice
    expect(await svc.tick(t.tenantId)).toEqual({ sent: 0, skipped: 0, failed: 0, deferred: 0 });
    expect(channel.sent).toHaveLength(1);
    expect(await countLog(people.bola!)).toBeGreaterThanOrEqual(1);
  });

  it('sends "Thanks, slides and recording" only to checked-in attendees', async () => {
    const r = await A.post(`/marketing/events/${eventId}/reminders`, { title: 'Thanks, slides and recording', channel: 'whatsapp', audience: 'checked_in', trigger: 'scheduled', sendAt: new Date(Date.now() - 60_000).toISOString(), templateName: 'event_thanks' });
    channel.sent.length = 0;
    await app.get(EventRemindersService).tick(t.tenantId);
    expect(channel.sent).toHaveLength(1);
    expect(channel.sent[0]).toMatchObject({ channel: 'whatsapp', to: '2348036000001', template: { name: 'event_thanks' } });
    expect(r.status).toBe(201);
  });

  it('defers a reminder in quiet hours instead of marking it sent, then sends it', async () => {
    const r = await A.post(`/marketing/events/${eventId}/reminders`, { title: 'Quiet', channel: 'sms', audience: 'registered', trigger: 'scheduled', sendAt: new Date(Date.now() - 60_000).toISOString() });
    consent.decide = () => ({ allowed: false, reason: 'quiet_hours', retryAt: new Date(Date.now() + 3_600_000) });
    channel.sent.length = 0;
    const svc = app.get(EventRemindersService);
    expect((await svc.tick(t.tenantId)).deferred).toBe(3);
    expect(channel.sent).toHaveLength(0);
    expect((await A.get(`/marketing/events/${eventId}/detail`)).body.data.reminders.find((x: { id: string }) => x.id === r.body.data.id).status).toBe('scheduled');
    consent.decide = () => ({ allowed: true });
    expect((await svc.tick(t.tenantId)).sent).toBe(3);
    expect((await A.get(`/marketing/events/${eventId}/detail`)).body.data.reminders.find((x: { id: string }) => x.id === r.body.data.id).status).toBe('sent');
  });

  it('an on-registration reminder reaches people who register later, and email reminders go through the campaign mailer', async () => {
    const mailer = app.get(MAILER) as LogMailer;
    process.env.MARKETING_FROM_EMAIL = 'events@w19a.test';
    const r = await A.post(`/marketing/events/${eventId}/reminders`, { title: 'You are in', channel: 'email', audience: 'registered', trigger: 'on_registration', subject: 'Welcome to {{event.name}}', body: 'Hi {{person.name.firstName}}, welcome to {{event.name}}' });
    expect(r.status).toBe(201);
    mailer.sent.length = 0;
    await app.get(EventRemindersService).tick(t.tenantId);
    expect(mailer.sent.map((m) => m.to).sort()).toEqual(['ada@ev.test', 'bola@ev.test', 'chi@ev.test']);
    expect(mailer.sent.find((m) => m.to === 'bola@ev.test')).toMatchObject({ subject: 'Welcome to Trade fair' });
    expect(String(mailer.sent.find((m) => m.to === 'bola@ev.test')!.html)).toContain('Hi bola, welcome to Trade fair');
    people.eve = await mkPerson(A, { first: 'eve', email: 'eve@ev.test', jobTitle: 'EventPerson' });
    await reg('eve', 'registered');
    mailer.sent.length = 0;
    await app.get(EventRemindersService).tick(t.tenantId);
    expect(mailer.sent.map((m) => m.to)).toEqual(['eve@ev.test']);
    const rem = (await A.get(`/marketing/events/${eventId}/detail`)).body.data.reminders.find((x: { id: string }) => x.id === r.body.data.id);
    expect(rem.sentCount).toBe(4);
    expect(rem.status).toBe('scheduled'); // stays open until the event is over
  });
});

describe('event costs', () => {
  it('stores cost lines on the event and Attribution picks them up as that event\'s spend', async () => {
    const day = new Date(Date.now() - 2 * 86_400_000).toISOString();
    const ev = (await A.post('/records/marketingEvent', { name: 'Costly summit', kind: 'in_person', status: 'completed', startsAt: day, endsAt: day })).body.data.id as string;
    const p = await mkPerson(A, { first: 'Cost', email: 'cost@ev.test' });
    await exec(app, t.tenantId, sql`insert into event_registration (tenant_id, event_id, person_id, email, full_name, status) values (${t.tenantId}, ${ev}, ${p}, 'cost@ev.test', 'Cost', 'attended')`);
    expect((await A.post(`/marketing/events/${ev}/costs`, { label: '', amountMinor: '5' })).status).toBe(400);
    expect((await A.post(`/marketing/events/${ev}/costs`, { label: 'Venue', amountMinor: '-5' })).status).toBe(400);
    const venue = await A.post(`/marketing/events/${ev}/costs`, { label: 'Venue', note: 'Hall hire, 1 day', amountMinor: '15000000' });
    expect(venue.status, JSON.stringify(venue.body)).toBe(201);
    await A.post(`/marketing/events/${ev}/costs`, { label: 'Catering', note: '80 guests', amountMinor: '8000000' });
    const costs = (await A.get(`/marketing/events/${ev}/costs`)).body.data;
    expect(costs.lines.map((l: { label: string }) => l.label)).toEqual(['Venue', 'Catering']);
    expect(costs.lines[0]).toMatchObject({ note: 'Hall hire, 1 day', amountMinor: '15000000' });
    expect(costs.totalMinor).toBe('23000000');

    const o = (await A.get('/marketing/attribution/overview?period=d30')).body.data;
    expect(o.totals.spendMinor).toBeGreaterThanOrEqual(23_000_000);
    const camp = o.campaigns.find((c: { key: string }) => c.key === `event:${ev}`);
    expect(camp.costMinor).toBe(23_000_000);

    expect((await A.delete(`/marketing/events/${ev}/costs/${venue.body.data.id}`)).status).toBe(200);
    expect((await A.get(`/marketing/events/${ev}/costs`)).body.data.totalMinor).toBe('8000000');
    expect((await A.delete(`/marketing/events/${ev}/costs/${venue.body.data.id}`)).status).toBe(404);
  });
});
