import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService, rows } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { addMember, api, drainEvents, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let dbs: DbService;
let a: TestTenant;
let b: TestTenant;
let A: ReturnType<typeof api>;
let B: ReturnType<typeof api>;
let M: ReturnType<typeof api>;
let member: { token: string; memberId: string };

const sys = () => systemContext(a.tenantId);
const q = <T>(text: ReturnType<typeof sql>) => dbs.withTenantTx(sys(), (tx) => rows<T>(tx, text));
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

beforeAll(async () => {
  app = await startApp();
  dbs = app.get(DbService);
  a = await signup(app, 'W16D Alpha');
  b = await signup(app, 'W16D Bravo');
  A = api(app, a.token, a.slug);
  B = api(app, b.token, b.slug);
  member = await addMember(app, a, { role: 'Member' });
  M = api(app, member.token, a.slug);
});
afterAll(async () => {
  await app?.close();
});

const call = async (n: string, over: { campaign?: string; wait?: number; startedMin?: number; direction?: string } = {}) => {
  const started = minutesAgo(over.startedMin ?? 20);
  const r = await q<{ id: string }>(sql`insert into call_record (tenant_id, direction, status, started_at, answered_at, ended_at, talk_seconds, wait_seconds, duration_seconds, campaign, agent_id, external_call_id, provider)
    values (${a.tenantId}, ${over.direction ?? 'INBOUND'}, 'ENDED', ${started}, ${started}, ${started}, 300, ${over.wait ?? 10}, 330, ${over.campaign ?? 'Billing'}, ${a.memberId}, ${`w16d-${n}`}, 'demo') returning id`);
  return r[0]!.id;
};

describe('wallboard service level per queue (item 8)', () => {
  it('judges each call against its own queue target and reports the target on the TV snapshot', async () => {
    const mk = async (name: string, over: Record<string, unknown> = {}) => (await A.post('/routing/queues', { name, mode: 'PULL', slTargetPct: 90, slTargetSeconds: 20, memberIds: [a.memberId], ...over })).body.data.id as string;
    await mk('Billing');
    await mk('Network faults', { slTargetSeconds: 60 });
    await call('sl1', { campaign: 'Billing', wait: 15 }); // inside Billing's 20 s
    await call('sl2', { campaign: 'Billing', wait: 40 }); // outside
    await call('sl3', { campaign: 'Network faults', wait: 45 }); // outside a flat 20 s, inside this queue's 60 s
    const live = (await A.get('/wallboards/live')).body.data;
    const board = (await A.post('/wallboards', { name: 'Floor', slaSeconds: 20 })).body.data.id as string;
    const tv = (await A.get(`/wallboards/${board}/snapshot`)).body.data;
    expect(tv.slaPercent).toBe(live.serviceLevel.pct); // the two screens agree
    expect(tv.slaPercent).toBe(67);
    expect(tv.slaTarget).toEqual({ pct: 90, seconds: 20 });
    const one = await A.post('/wallboards', { name: 'Faults', campaign: 'Network faults', slaSeconds: 20 });
    const faults = (await A.get(`/wallboards/${one.body.data.id}/snapshot`)).body.data;
    expect(faults.slaPercent).toBe(100);
    expect(faults.slaTarget).toEqual({ pct: 90, seconds: 60 });
  });
});

describe('transcript compliance flags (item 10)', () => {
  let callId = '';
  let goodCallId = '';
  const graph = {
    start: 'notice',
    nodes: [
      { id: 'notice', type: 'compliance', name: 'Recording notice', verbatim: true, text: 'This call may be recorded for quality and training purposes.', next: 'verify' },
      { id: 'verify', type: 'form', name: 'Identity check', title: 'Verify identity', fields: [{ object: 'person', field: 'fullName', label: 'Full name', required: false }, { object: 'person', field: 'dob', label: 'Date of birth', required: false }], next: 'end' },
      { id: 'end', type: 'end' },
    ],
  };

  it('runs after the transcript is stored and writes flags with the expected and closest lines', async () => {
    const script = (await A.post('/scripts', { name: 'Support' })).body.data.id as string;
    const v = (await A.post(`/scripts/${script}/versions`, { graph })).body.data.id as string;
    expect((await A.post(`/scripts/versions/${v}/publish`)).status).toBe(200);
    callId = await call('c1');
    goodCallId = await call('c2');
    for (const id of [callId, goodCallId]) {
      const run = (await A.post('/scripts/runs', { callId: id })).body.data;
      await A.post(`/scripts/runs/${run.runId}/advance`, { acknowledged: true });
      await A.post(`/scripts/runs/${run.runId}/advance`, { fields: {} });
    }
    await A.raw('put', `/telephony/calls/${callId}/transcript`).send({ lines: [{ speaker: 'agent', text: 'Hello, how can I help you today?', atMs: 1000 }, { speaker: 'customer', text: 'My card is blocked.', atMs: 5000 }, { speaker: 'agent', text: 'Let me look at that.', atMs: 9000 }] });
    await A.raw('put', `/telephony/calls/${goodCallId}/transcript`).send({ lines: [{ speaker: 'agent', text: 'This call may be recorded for quality and training purposes.', atMs: 1000 }, { speaker: 'agent', text: 'Can you confirm your full name and date of birth please?', atMs: 6000 }] });
    await drainEvents(app);

    const flags = await q<{ call_id: string; kind: string; severity: string; source: string; at_ms: number | null; evidence: { expected: string; closest: { text: string } | null; method: string } }>(sql`select call_id, kind, severity, source, at_ms, evidence from qa_call_flag where source = 'transcript' order by kind`);
    expect(flags.every((f) => f.call_id === callId)).toBe(true);
    expect(flags.map((f) => [f.kind, f.severity])).toEqual([['id_check_skipped', 'critical'], ['notice_not_played', 'critical']]);
    const notice = flags.find((f) => f.kind === 'notice_not_played')!;
    expect(notice.evidence.expected).toBe('This call may be recorded for quality and training purposes.');
    expect(notice.evidence.closest?.text).toBeTruthy();
    expect(notice.evidence.method).toBe('tokens');
    const checks = await q<{ call_id: string; outcome: string; flags: number }>(sql`select call_id, outcome, flags from qa_transcript_check order by flags desc`);
    expect(checks.map((c) => [c.outcome, c.flags])).toEqual([['checked', 2], ['checked', 0]]);
  });

  it('clears the flags when an edited transcript now passes, and never touches sampling flags', async () => {
    await q(sql`insert into qa_call_flag (tenant_id, call_id, kind, severity, source) values (${a.tenantId}, ${callId}, 'random_sample', 'info', 'sampling')`);
    await A.raw('put', `/telephony/calls/${callId}/transcript`).send({ lines: [{ speaker: 'agent', text: 'This call may be recorded for quality and training purposes.', atMs: 1000 }, { speaker: 'agent', text: 'What is your full name and date of birth?', atMs: 6000 }] });
    await drainEvents(app);
    expect(await q<{ kind: string }>(sql`select kind from qa_call_flag where call_id = ${callId} and source = 'transcript'`)).toEqual([]);
    expect((await q<{ kind: string }>(sql`select kind from qa_call_flag where call_id = ${callId}`)).map((f) => f.kind)).toEqual(['random_sample']);
  });

  it('backfills the last 30 days: unchecked transcripts are checked, old calls and other tenants are left alone', async () => {
    const old = await call('old', { startedMin: 40 * 24 * 60 });
    const fresh = await call('fresh');
    for (const id of [old, fresh]) await q(sql`insert into call_transcript (tenant_id, call_id, lines) values (${a.tenantId}, ${id}, '[]'::jsonb)`);
    expect((await M.post('/qa/transcript-checks/backfill', {})).status).toBe(403);
    const r = await A.post('/qa/transcript-checks/backfill', {});
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({ checked: 1, remaining: 0 });
    expect((await q<{ outcome: string }>(sql`select outcome from qa_transcript_check where call_id = ${fresh}`))[0]!.outcome).toBe('no_script');
    expect(await q(sql`select 1 from qa_transcript_check where call_id = ${old}`)).toHaveLength(0);
    expect((await B.post('/qa/transcript-checks/backfill', {})).body.data.checked).toBe(0);
    expect((await A.post('/qa/transcript-checks/backfill', {})).body.data.checked).toBe(0);
  });
});

describe('flagged calls with no evaluation (item 9)', () => {
  it('lists them as "Not scored", and opening one starts an evaluation with the default scorecard', async () => {
    const card = await A.post('/qa/scorecards', { name: 'Default scorecard', passMark: 70, sections: [{ id: 's1', title: 'Opening', weight: 100, questions: [{ id: 'q1', text: 'Greeted the caller', type: 'yesno', weight: 100 }] }] });
    expect(card.status).toBe(201);
    const flagged = await call('ns1');
    await q(sql`insert into qa_call_flag (tenant_id, call_id, kind, severity, source, evidence) values (${a.tenantId}, ${flagged}, 'notice_not_played', 'critical', 'transcript', '{"expected":"x","closest":null}'::jsonb)`);
    const plain = await call('ns2');
    const queue = (await A.get('/qa/review-queue')).body.data;
    const item = queue.items.find((i: { callId: string }) => i.callId === flagged);
    expect(item).toMatchObject({ evaluationId: null, status: 'NOT_SCORED', score: null });
    expect(item.flags[0]).toMatchObject({ kind: 'notice_not_played', severity: 'critical', evidence: { expected: 'x' } });
    expect(queue.items.find((i: { callId: string }) => i.callId === plain)).toBeUndefined();
    const before = queue.counts;
    expect((await A.get('/qa/review-queue?tab=reviewed')).body.data.items.find((i: { callId: string }) => i.callId === flagged)).toBeUndefined();
    expect((await M.get('/qa/review-queue')).body.data.items.find((i: { callId: string }) => i.callId === flagged)).toBeUndefined(); // only managers see unowned calls
    expect((await M.post(`/qa/calls/${flagged}/start-review`)).status).toBe(403);

    const start = await A.post(`/qa/calls/${flagged}/start-review`);
    expect(start.status).toBe(200);
    expect(start.body.data.created).toBe(true);
    const again = await A.post(`/qa/calls/${flagged}/start-review`);
    expect(again.body.data).toEqual({ evaluationId: start.body.data.evaluationId, created: false });
    const after = (await A.get('/qa/review-queue')).body.data;
    const scored = after.items.find((i: { callId: string }) => i.callId === flagged);
    expect(scored).toMatchObject({ evaluationId: start.body.data.evaluationId, status: 'DRAFT' });
    expect(after.counts.toReview).toBe(before.toReview); // moved from "not scored" to a draft, not counted twice
    const review = (await A.get(`/qa/evaluations/${start.body.data.evaluationId}/review`)).body.data;
    expect(review.flags.map((f: { kind: string }) => f.kind)).toContain('notice_not_played');
    expect((await B.post(`/qa/calls/${flagged}/start-review`)).status).toBe(404);
  });

  it('also lists a call with a low CSAT answer', async () => {
    const c = await call('ns3');
    await q(sql`insert into survey_response (tenant_id, kind, call_id, score) values (${a.tenantId}, 'csat', ${c}, 1)`);
    const item = (await A.get('/qa/review-queue')).body.data.items.find((i: { callId: string }) => i.callId === c);
    expect(item).toMatchObject({ evaluationId: null, status: 'NOT_SCORED' });
    expect(item.flags.map((f: { kind: string }) => f.kind)).toContain('low_csat');
  });
});

describe('one Leaderboard: sales board (item 7)', () => {
  it('ranks sellers by won value with quota attainment and badges, and keeps tenants apart', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const deal = (n: string) => A.post('/records/opportunity', { name: n, stage: 'WON', winLossReason: 'PRICE', closeDate: today, amount: { amountMinor: '500000', currencyCode: 'NGN' }, ownerId: a.memberId });
    const d1 = await deal('Deal one'); expect(d1.status, JSON.stringify(d1.body)).toBe(201);
    await deal('Deal two');
    await A.post('/gamification/targets', { memberId: a.memberId, metric: 'won_amount', targetValue: 2_000_000, startsOn: today, endsOn: today });
    const badge = await q<{ id: string }>(sql`insert into badge (tenant_id, name, rule) values (${a.tenantId}, 'Closer', '{"metric":"won_count","threshold":2,"window":"month"}'::jsonb) returning id`);
    await q(sql`insert into badge_award (tenant_id, badge_id, member_id) values (${a.tenantId}, ${badge[0]!.id}, ${a.memberId})`);
    const res = await A.get('/gamification/sales-board?period=month');
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.rows[0]).toMatchObject({ rank: 1, memberId: a.memberId, wonAmount: 1_000_000, wonCount: 2, quotaPct: 50, badges: [{ name: 'Closer' }] });
    expect(d.team).toMatchObject({ wonAmount: 1_000_000, wonCount: 2 });
    expect(d.recentBadges[0]).toMatchObject({ badge: 'Closer', memberId: a.memberId });
    expect((await A.get('/gamification/sales-board?period=decade')).status).toBe(400);
    expect((await B.get('/gamification/sales-board?period=month')).body.data.rows).toEqual([]);
  });

  it('adds badges, recent badges and the team figures to the call centre board', async () => {
    await call('lb1');
    const d = (await A.get('/call-centre/leaderboard?period=month')).body.data;
    expect(d.team).toMatchObject({ callsTopTen: expect.any(Number), csat: { responses: expect.any(Number) }, serviceLevel: { targetPct: 90 } });
    expect(d.recentBadges.length).toBeGreaterThan(0);
    expect(d.rows.every((r: { badges: unknown[] }) => Array.isArray(r.badges))).toBe(true);
  });
});
