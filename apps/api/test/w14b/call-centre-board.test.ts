import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService, rows } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { addMember, api, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let dbs: DbService;
let a: TestTenant;
let b: TestTenant;
let A: ReturnType<typeof api>;
let B: ReturnType<typeof api>;
let M: ReturnType<typeof api>; // a member with no admin or QA rights
let member: { token: string; memberId: string };

const sys = () => systemContext(a.tenantId);
const q = <T>(text: ReturnType<typeof sql>) => dbs.withTenantTx(sys(), (tx) => rows<T>(tx, text));
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

beforeAll(async () => {
  app = await startApp();
  dbs = app.get(DbService);
  a = await signup(app, 'W14B Alpha');
  b = await signup(app, 'W14B Bravo');
  A = api(app, a.token, a.slug);
  B = api(app, b.token, b.slug);
  member = await addMember(app, a, { role: 'Member' });
  M = api(app, member.token, a.slug);
});
afterAll(async () => {
  await app?.close();
});

const call = async (n: string, over: { agent?: string; campaign?: string; wait?: number; talk?: number; answered?: boolean; startedMin?: number; ticket?: string | null } = {}) => {
  const started = minutesAgo(over.startedMin ?? 20);
  const answered = over.answered ?? true;
  const r = await q<{ id: string }>(sql`insert into call_record (tenant_id, direction, status, started_at, answered_at, ended_at, talk_seconds, wait_seconds, duration_seconds, campaign, agent_id, external_call_id, provider, recording_ref)
    values (${a.tenantId}, 'INBOUND', ${answered ? 'ENDED' : 'MISSED'}, ${started}, ${answered ? started : null}, ${started}, ${answered ? (over.talk ?? 300) : 0}, ${over.wait ?? 10}, 330, ${over.campaign ?? 'Billing'}, ${over.agent ?? a.memberId}, ${`w14b-${n}`}, 'demo', ${answered ? `rec-${n}` : null}) returning id`);
  return r[0]!.id;
};

describe('wallboard live', () => {
  let billing = '';
  let faults = '';
  it('counts today, grades each queue and keeps tenants apart', async () => {
    const mk = async (name: string, over: Record<string, unknown> = {}) => (await A.post('/routing/queues', { name, mode: 'PULL', slTargetPct: 80, slTargetSeconds: 20, memberIds: [a.memberId], ...over })).body.data.id as string;
    billing = await mk('Billing');
    faults = await mk('Network faults', { slTargetSeconds: 30 });
    await call('l1', { wait: 5 });
    await call('l2', { wait: 45 });
    await call('l3', { answered: false, wait: 30 });
    await call('l4', { campaign: 'Network faults', wait: 25 });
    for (const [i, queue] of [[0, billing], [1, billing], [2, faults]] as const) {
      await q(sql`insert into conversation (tenant_id, subject, channel, status, queue_id, handled_by, queued_at, external_key)
        values (${a.tenantId}, 'Caller waiting', 'VOICE', 'OPEN', ${queue}, 'UNASSIGNED', ${minutesAgo(2 + i)}, ${`w14b-wait-${i}`})`);
    }
    const res = await A.get('/wallboards/live');
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.waiting.count).toBe(3);
    expect(d.waiting.oldestSeconds).toBeGreaterThanOrEqual(240);
    expect(d.answered).toEqual({ answered: 3, offered: 4 });
    expect(d.abandoned).toMatchObject({ count: 1, pct: 25, targetPct: 4 });
    expect(d.serviceLevel.pct).toBe(50); // l1 and l4 inside their queue's target, out of four offered
    expect(d.avgHandle.seconds).toBe(300);
    expect(d.queues.map((x: { name: string }) => x.name).sort()).toEqual(['Billing', 'Network faults']);
    const bq = d.queues.find((x: { name: string }) => x.name === 'Billing');
    expect(bq).toMatchObject({ waiting: 2, serviceLevelPct: 33 });
    expect(bq.spark).toHaveLength(6);
    expect(d.attention.some((x: { kind: string; data: { queue: string } }) => x.kind === 'queue_under_target' && x.data.queue === 'Billing')).toBe(true);

    const one = (await A.get(`/wallboards/live?queue=${faults}`)).body.data;
    expect(one.queues).toHaveLength(1);
    expect(one.waiting.count).toBe(1);
    expect((await A.get('/wallboards/live?queue=not-a-uuid')).status).toBeGreaterThanOrEqual(400);

    const other = (await B.get('/wallboards/live')).body.data;
    expect(other.waiting.count).toBe(0);
    expect(other.queues).toEqual([]);
  });

  it('reads an agent away too long as a break over and lets a supervisor nudge them', async () => {
    await q(sql`insert into agent_routing_profile (tenant_id, member_id, presence, presence_at) values (${a.tenantId}, ${member.memberId}, 'AWAY', ${minutesAgo(30)})
      on conflict (tenant_id, member_id) do update set presence = 'AWAY', presence_at = ${minutesAgo(30)}`);
    await q(sql`insert into routing_queue_member (tenant_id, queue_id, member_id) values (${a.tenantId}, ${billing}, ${member.memberId}) on conflict do nothing`);
    const d = (await A.get('/wallboards/live')).body.data;
    expect(d.agents.byState.BREAK).toBe(1);
    const item = d.attention.find((x: { kind: string }) => x.kind === 'break_over');
    expect(item).toMatchObject({ severity: 'critical', data: { overMinutes: 15, allowed: 15 }, action: { kind: 'message', memberId: member.memberId } });
    expect((await M.post('/wallboards/live/nudge', { memberId: member.memberId, kind: 'break_over' })).status).toBe(403);
    expect((await A.post('/wallboards/live/nudge', { memberId: member.memberId, kind: 'break_over' })).status).toBe(200);
    const sent = await q<{ n: string }>(sql`select count(*) as n from notification where member_id = ${member.memberId} and type = 'wallboard.nudge'`);
    expect(Number(sent[0]!.n)).toBe(1);
    expect((await B.post('/wallboards/live/nudge', { memberId: member.memberId, kind: 'break_over' })).status).toBeGreaterThanOrEqual(400);
  });
});

describe('QA review', () => {
  let evalId = '';
  let callId = '';
  let card = '';
  it('queues flagged calls, most serious first, with stored and derived flags', async () => {
    const sc = await A.post('/qa/scorecards', { name: 'Customer care v3', sections: [{ id: 's1', title: 'Care', weight: 1, questions: ['One', 'Two'].map((text, i) => ({ id: `q${i + 1}`, text, type: 'scale', max: 5, weight: 1 })) }] });
    expect(sc.status).toBe(201);
    card = sc.body.data.id;
    callId = await call('qa1', { campaign: 'Billing' });
    const plain = await call('qa2', { campaign: 'Billing' });
    await q(sql`insert into qa_call_flag (tenant_id, call_id, kind, severity, at_ms) values (${a.tenantId}, ${callId}, 'notice_not_played', 'critical', 31000)`);
    await A.raw('put', `/telephony/calls/${callId}/transcript`).send({ lines: [{ speaker: 'agent', text: 'Hello', atMs: 1000 }, { speaker: 'customer', text: 'I want a supervisor', atMs: 5000 }, { speaker: 'agent', text: 'Sure', atMs: 60000 }] });
    const survey = await q<{ id: string }>(sql`insert into survey (tenant_id, name, kind, question) values (${a.tenantId}, 'Voice CSAT', 'csat', 'How was the call?') returning id`);
    await q(sql`insert into survey_response (tenant_id, survey_id, kind, channel, score, call_id) values (${a.tenantId}, ${survey[0]!.id}, 'csat', 'sms', 1, ${callId})`);
    for (const id of [callId, plain]) expect((await A.post('/qa/evaluations', { callId: id, scorecardId: card })).status).toBe(201);
    evalId = (await q<{ id: string }>(sql`select id from qa_evaluation where call_id = ${callId}`))[0]!.id;

    const res = await A.get('/qa/review-queue');
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.counts).toEqual({ toReview: 2, reviewed: 0, all: 2 });
    expect(d.scorecard).toBe('Customer care v3');
    expect(d.items[0].callId).toBe(callId);
    expect(d.items[0].flags.map((f: { kind: string }) => f.kind).sort()).toEqual(['long_silence', 'low_csat', 'notice_not_played', 'supervisor_request']);
    expect(d.items[0].ref).toMatch(/^CL-[0-9A-F]{4}$/);
    expect(d.items[1].flags).toEqual([]);
    expect((await A.get('/qa/review-queue?tab=reviewed')).body.data.items).toEqual([]);
    expect((await A.get('/qa/review-queue?q=nobody')).body.data.items).toEqual([]);
    expect((await A.get('/qa/review-queue?tab=nonsense')).status).toBeGreaterThanOrEqual(400);
    expect((await B.get('/qa/review-queue')).body.data.counts.all).toBe(0);
    expect((await M.get('/qa/review-queue')).body.data.items).toEqual([]); // not an evaluator and not a manager
  });

  it('returns the call, flags and notes for one review, and keeps notes and risks to the evaluator', async () => {
    await q(sql`update call_record set mos = 4.3, jitter_ms = 12, packet_loss_pct = 0.4 where id = ${callId}`);
    expect((await A.patch(`/qa/evaluations/${evalId}`, { answers: { q1: 3 }, notes: { q1: 'Asked again after the transfer' } })).status).toBe(200);
    const note = await A.post(`/qa/evaluations/${evalId}/coaching-notes`, { atMs: 141000, body: 'Read the transfer note first.', shared: true });
    expect(note.status).toBe(201);
    expect((await A.post(`/qa/evaluations/${evalId}/coaching-notes`, { atMs: 0, body: '' })).status).toBeGreaterThanOrEqual(400);
    const d = (await A.get(`/qa/evaluations/${evalId}/review`)).body.data;
    expect(d.call).toMatchObject({ queue: 'Billing', direction: 'INBOUND', hasRecording: true, mos: 4.3, jitterMs: 12, packetLossPct: 0.4 });
    expect(d.notes).toEqual({ q1: 'Asked again after the transfer' });
    expect(d.coaching).toMatchObject([{ atMs: 141000, body: 'Read the transfer note first.', shared: true }]);
    expect(d.flags.length).toBe(4);
    expect(d.complianceRisk).toBeNull();

    const first = await A.post(`/qa/evaluations/${evalId}/compliance-risk`, { note: 'No notice' });
    expect(first.body.data.created).toBe(true);
    const again = await A.post(`/qa/evaluations/${evalId}/compliance-risk`, {});
    expect(again.body.data).toMatchObject({ id: first.body.data.id, created: false });
    expect((await A.get(`/qa/evaluations/${evalId}/review`)).body.data.complianceRisk.id).toBe(first.body.data.id);
    const events = await dbs.ownerPool.query('select 1 from outbox_event where tenant_id = $1 and type = $2', [a.tenantId, 'qa.compliance_risk_raised']);
    expect(events.rowCount).toBe(1);

    expect((await M.get(`/qa/evaluations/${evalId}/review`)).status).toBe(404);
    expect((await M.post(`/qa/evaluations/${evalId}/compliance-risk`, {})).status).toBeGreaterThanOrEqual(400);
    expect((await B.get(`/qa/evaluations/${evalId}/review`)).status).toBe(404);
    expect((await B.post(`/qa/evaluations/${evalId}/coaching-notes`, { atMs: 0, body: 'x' })).status).toBeGreaterThanOrEqual(400);
  });

  it('moves a submitted review to the reviewed tab', async () => {
    expect((await A.patch(`/qa/evaluations/${evalId}`, { answers: { q1: 3, q2: 5 } })).status).toBe(200);
    expect((await A.post(`/qa/evaluations/${evalId}/submit`)).status).toBe(200);
    const d = (await A.get('/qa/review-queue')).body.data;
    expect(d.counts).toEqual({ toReview: 1, reviewed: 1, all: 2 });
    expect((await A.get('/qa/review-queue?tab=reviewed')).body.data.items.map((i: { evaluationId: string }) => i.evaluationId)).toEqual([evalId]);
  });
});

describe('call centre leaderboard', () => {
  it('ranks agents on QA, CSAT and calls, with weights that renormalise when a part is missing', async () => {
    const ann = await addMember(app, a, { role: 'Member' });
    const survey = await q<{ id: string }>(sql`select id from survey limit 1`);
    const card = await q<{ id: string }>(sql`select id from qa_scorecard limit 1`);
    const lb = async (agent: string, n: string, qa: number | null, csat: number | null, calls: number) => {
      let first = '';
      for (let i = 0; i < calls; i++) {
        const id = await call(`lb-${n}-${i}`, { agent, startedMin: 30 + i });
        first ||= id;
      }
      if (qa !== null) await q(sql`insert into qa_evaluation (tenant_id, call_id, scorecard_id, agent_id, status, score, submitted_at) values (${a.tenantId}, ${first}, ${card[0]!.id}, ${agent}, 'SUBMITTED', ${qa}, now())`);
      if (csat !== null) await q(sql`insert into survey_response (tenant_id, survey_id, kind, channel, score, call_id) values (${a.tenantId}, ${survey[0]!.id}, 'csat', 'sms', ${csat}, ${first})`);
    };
    await lb(ann.memberId, 'ann', 90, 5, 4);
    await lb(member.memberId, 'mem', 60, 3, 2);

    const res = await A.get('/call-centre/leaderboard?period=quarter');
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.weights).toEqual({ qa: 40, csat: 30, calls: 20, adherence: 10 });
    expect(d.coverage).toEqual({ adherence: 'unavailable' });
    expect(d.supervisor).toBe(true);
    const ann1 = d.rows.find((r: { memberId: string }) => r.memberId === ann.memberId);
    const mem1 = d.rows.find((r: { memberId: string }) => r.memberId === member.memberId);
    expect(ann1).toMatchObject({ qa: 90, csat: 5, calls: 4, adherence: null });
    expect(ann1.rank).toBeLessThan(mem1.rank);
    expect(ann1.overall).toBeGreaterThan(mem1.overall);
    expect(d.agentCount).toBeGreaterThanOrEqual(3);
    expect(d.teams).toContain('Billing');
    expect((await A.get('/call-centre/leaderboard?period=quarter&team=Billing')).body.data.rows.every((r: { team: string }) => r.team === 'Billing')).toBe(true);
    expect((await A.get('/call-centre/leaderboard?period=decade')).status).toBeGreaterThanOrEqual(400);

    // Another workspace sees nobody; a plain member is not a supervisor and gets no support list.
    expect((await B.get('/call-centre/leaderboard?period=quarter')).body.data.rows).toEqual([]);
    const mine = (await M.get('/call-centre/leaderboard?period=quarter')).body.data;
    expect(mine.supervisor).toBe(false);
    expect(mine.support).toEqual([]);
  });

  it('stores weights that add up to 100, for QA managers only', async () => {
    const ok = await A.put('/call-centre/scoring', { weights: { qa: 50, csat: 25, calls: 15, adherence: 10 }, callsPerDay: 25 });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ weights: { qa: 50, csat: 25, calls: 15, adherence: 10 }, callsPerDay: 25 });
    expect((await A.get('/call-centre/leaderboard?period=month')).body.data.weights.qa).toBe(50);
    expect((await A.put('/call-centre/scoring', { weights: { qa: 50, csat: 30, calls: 15, adherence: 10 }, callsPerDay: 25 })).status).toBe(400);
    expect((await M.put('/call-centre/scoring', { weights: { qa: 40, csat: 30, calls: 20, adherence: 10 }, callsPerDay: 20 })).status).toBe(403);
    expect((await B.get('/call-centre/scoring')).body.data.weights).toEqual({ qa: 40, csat: 30, calls: 20, adherence: 10 });
  });
});
