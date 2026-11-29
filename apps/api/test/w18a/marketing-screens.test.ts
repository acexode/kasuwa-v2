import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { row } from '../../src/core/db/db.service';
import { BroadcastsService } from '../../src/modules/marketing/broadcasts.service';
import { MarketingOverviewService } from '../../src/modules/marketing/overview.service';
import { createHarness, type TenantFixture } from '../support/harness';

const h = createHarness();
const overview = new MarketingOverviewService(h.db);
const broadcasts = new BroadcastsService(h.db);
let t: TenantFixture;
let journeyId: string;
let broadcastId: string;
let segmentId: string;

/** The message a rejected call carries (Problem exceptions keep it in their response, not in `message`). */
const problem = (p: Promise<unknown>) => p.then(() => '', (e: { getResponse?: () => unknown; message: string }) => JSON.stringify(e.getResponse?.() ?? e.message));

const STEPS = { start: 'a', steps: [{ id: 'a', type: 'send_whatsapp', settings: {}, next: 'b' }, { id: 'b', type: 'branch', settings: {}, condition: { kind: 'engagement', event: 'email_clicked' }, yes: 'c', no: null }, { id: 'c', type: 'notify_owner', settings: {}, next: null }] };

beforeAll(async () => {
  t = await h.tenant('w18a');
  const person = async (n: number) => (await h.q(t, (tx) => row<{ id: string }>(tx, sql`insert into person (tenant_id, name) values (${t.tenantId}, ${JSON.stringify({ firstName: `P${n}`, lastName: 'X' })}::jsonb) returning id`)))!.id;
  const people = await Promise.all([1, 2, 3, 4].map(person));
  segmentId = (await h.q(t, (tx) => row<{ id: string }>(tx, sql`insert into segment (tenant_id, name, object_type, rules) values (${t.tenantId}, 'S', 'person', '{}') returning id`)))!.id;
  journeyId = (await h.q(t, (tx) => row<{ id: string }>(tx, sql`insert into journey (tenant_id, name, status, entry, definition, goal) values (${t.tenantId}, 'J', 'active', ${JSON.stringify({ kind: 'segment', segmentId })}::jsonb, ${JSON.stringify(STEPS)}::jsonb, ${JSON.stringify({ kind: 'engagement', event: 'form_submitted' })}::jsonb) returning id`)))!.id;
  const enrol = (person: string, status: string, step: string | null, history: object[], reason: string | null = null) => h.exec(t, sql`insert into journey_enrolment (tenant_id, journey_id, person_id, status, current_step, history, exit_reason, finished_at) values (${t.tenantId}, ${journeyId}, ${person}, ${status}, ${step}, ${JSON.stringify(history)}::jsonb, ${reason}, ${status === 'active' ? null : sql`now()`})`);
  await enrol(people[0]!, 'active', 'b', [{ step: 'a', type: 'send_whatsapp', at: 'x', result: 'sent whatsapp' }]);
  await enrol(people[1]!, 'goal_reached', null, [{ step: 'a', type: 'send_whatsapp', at: 'x', result: 'sent whatsapp' }, { step: 'b', type: 'branch', at: 'x', result: 'yes' }]);
  await enrol(people[2]!, 'exited', null, [{ step: 'a', type: 'send_whatsapp', at: 'x', result: 'blocked:no_consent' }], 'no_consent');
  await enrol(people[3]!, 'exited', null, [{ step: 'a', type: 'send_whatsapp', at: 'x', result: 'sent whatsapp' }, { step: 'b', type: 'branch', at: 'x', result: 'no' }], 'manual');
  await h.exec(t, sql`insert into journey_send (tenant_id, journey_id, step_id, person_id, channel, to_address, status) values (${t.tenantId}, ${journeyId}, 'a', ${people[0]}, 'whatsapp', '2348000000001', 'sent'), (${t.tenantId}, ${journeyId}, 'a', ${people[1]}, 'whatsapp', '2348000000002', 'failed')`);

  // A finished WhatsApp broadcast: three sent, two delivered, one read, one reply, one opt-out afterwards.
  broadcastId = (await h.q(t, (tx) => row<{ id: string }>(tx, sql`insert into broadcast (tenant_id, name, channel, segment_id, status, scheduled_at, template, estimate) values (${t.tenantId}, 'B', 'whatsapp', ${segmentId}, 'sent', now() - interval '1 day', '{"name":"t1"}', ${JSON.stringify({ totalMinor: '3000', currencyCode: 'NGN', breakdown: [{ callingCode: '234', recipients: 3, unitMinor: 1000 }] })}::jsonb) returning id`)))!.id;
  const conv = (await h.q(t, (tx) => row<{ id: string }>(tx, sql`insert into conversation (tenant_id, subject, channel) values (${t.tenantId}, 'c', 'WHATSAPP') returning id`)))!.id;
  for (const [i, p] of people.slice(0, 3).entries()) {
    const ext = `wamid.w18a-${i}`;
    await h.exec(t, sql`insert into broadcast_delivery (tenant_id, broadcast_id, person_id, phone, status, provider_message_id, sent_at) values (${t.tenantId}, ${broadcastId}, ${p}, ${`23480000000${i}`}, 'sent', ${ext}, now() - interval '1 day')`);
    await h.exec(t, sql`insert into chat_message (tenant_id, conversation_id, direction, sender_type, kind, external_id, status, delivered_at, read_at) values (${t.tenantId}, ${conv}, 'OUT', 'SYSTEM', 'TEMPLATE', ${ext}, 'DELIVERED', ${i < 2 ? sql`now()` : sql`null`}, ${i < 1 ? sql`now()` : sql`null`})`);
  }
  await h.exec(t, sql`insert into chat_message (tenant_id, conversation_id, direction, sender_type, kind, body, status) values (${t.tenantId}, ${conv}, 'IN', 'CONTACT', 'TEXT', 'How much?', 'RECEIVED')`);
  await h.exec(t, sql`insert into broadcast_delivery (tenant_id, broadcast_id, person_id, phone, status, reason) values (${t.tenantId}, ${broadcastId}, ${people[3]}, '2348000000009', 'skipped', 'opted_out')`);
  await h.exec(t, sql`insert into marketing_optout (tenant_id, channel, phone) values (${t.tenantId}, 'whatsapp', '234800000001')`);
});
afterAll(() => h.db.onApplicationShutdown());

describe('journeys screens', () => {
  it('lists each journey with who is in it now, who reached the goal and why others got stuck', async () => {
    const o = await overview.journeysOverview(t.ctx);
    const j = o.journeys.find((x) => x.id === journeyId)!;
    expect(j).toMatchObject({ status: 'active', steps: ['send_whatsapp', 'branch', 'notify_owner'], active: 1, enrolled: 4, goalReached: 1, conversion: 25 });
    expect(o.totals).toMatchObject({ inJourney: 1, activeJourneys: 1, stuck: 1, stuckTopReason: 'no_consent', messagesSent: 1, failedSends: 1 });
  });

  it('counts people per step for the live view, including each side of a branch', async () => {
    const l = await overview.journeyLive(t.ctx, journeyId);
    expect(l).toMatchObject({ enrolled: 4, active: 1, goalReached: 1, skippedWeek: 1 });
    expect(l.steps.a).toMatchObject({ reached: 4, sent: 1, failed: 1 });
    expect(l.steps.b).toMatchObject({ reached: 3, waiting: 1, yes: 1, no: 1 });
  });

  it('does not show another workspace’s journey', async () => {
    const other = await h.tenant('w18b');
    expect(await problem(overview.journeyLive(other.ctx, journeyId))).toMatch(/not found/i);
    expect((await overview.journeysOverview(other.ctx)).journeys).toEqual([]);
  });
});

describe('broadcast screens', () => {
  it('reports delivered, read and replied from the delivery receipts and replies', async () => {
    const o = await overview.broadcastsOverview(t.ctx);
    const b = o.broadcasts.find((x) => x.id === broadcastId)!;
    expect(b).toMatchObject({ channel: 'whatsapp', status: 'sent', sent: 3, skipped: 1, delivered: 2, read: 1, replied: 3, segmentName: 'S', costMinor: '3000' });
    expect(o.totals.sent).toBe(3);
  });

  it('builds the results: funnel, cost per delivered message, why messages were not delivered, opt-outs, latest replies', async () => {
    const r = await overview.broadcastResults(t.ctx, broadcastId);
    expect(r.funnel).toMatchObject({ recipients: 4, sent: 3, delivered: 2, read: 1, optedOut: 1, skipped: 1 });
    expect(r.cost).toMatchObject({ chargedMinor: '2000', unitMinor: 1000, currencyCode: 'NGN' });
    expect(r.notDelivered).toEqual([{ reason: 'opted_out', status: 'skipped', n: 1 }]);
    expect(r.latestReplies.map((x) => x.body)).toEqual(['How much?']);
  });

  it('prices a message from the list rate, then from the workspace’s own rate', async () => {
    const list = await broadcasts.unitRate(t.ctx, 'whatsapp');
    expect(list.unitMinor).toBeGreaterThan(0);
    await broadcasts.setRate(t.ctx, { channel: 'whatsapp', callingCode: '234', amountMinor: '8300', currency: 'NGN' });
    expect(await broadcasts.unitRate(t.ctx, 'whatsapp')).toEqual({ unitMinor: 8300, currencyCode: 'NGN' });
  });

  it('keeps the schedule options on the draft and only edits drafts', async () => {
    const id = (await broadcasts.create(t.ctx, { name: 'D', channel: 'sms', segmentId, template: { language: 'en', body: 'Hello' }, schedule: { mode: 'at', holdQuietHours: true, perMinute: 200 }, scheduledAt: '2026-12-01T09:00:00.000Z' })).id;
    const d = await broadcasts.detail(t.ctx, id);
    expect(d).toMatchObject({ schedule: { mode: 'at', perMinute: 200 }, segmentName: 'S' });
    await broadcasts.update(t.ctx, id, { name: 'D2', channel: 'sms', segmentId, template: { language: 'en', body: 'Hi' } });
    expect((await broadcasts.detail(t.ctx, id)).name).toBe('D2');
    expect(await problem(broadcasts.update(t.ctx, broadcastId, { name: 'x', channel: 'whatsapp', segmentId, template: { name: 't1', language: 'en' } }))).toMatch(/draft/i);
  });
});
