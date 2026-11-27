import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { row } from '../../src/core/db/db.service';
import { ActivityService } from '../../src/modules/marketing/activity.service';
import { ScoringService } from '../../src/modules/marketing/scoring.service';
import { SequencesService } from '../../src/modules/sequences/sequences.service';
import { addMember, api, signup, startApp, type TestTenant } from '../helpers/app';
import { bindPorts, exec, FakeChannel, FakeConsent, mkPerson, q } from './helpers';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let seq: SequencesService;
const consent = new FakeConsent();
const channel = new FakeChannel();
const sentEmails: { accountId: string; to: string[]; subject: string; html: string }[] = [];
const composerStub = { send: (_ctx: unknown, input: { accountId: string; to: string[]; subject: string; html: string }) => { sentEmails.push(input); return Promise.resolve({ status: 'sent', outboundId: randomUUID() }); } };
const account = randomUUID();
const put = (c: ReturnType<typeof api>, path: string, body: object) => c.raw('put', path).send(body);

beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'Sequences & Scoring');
  A = api(app, t.token, t.slug);
  seq = app.get(SequencesService);
  (seq as unknown as { composer: unknown }).composer = composerStub;
  bindPorts(app, { consent, channel });
});
afterAll(async () => {
  await app?.close();
});

const mkSeq = async (name: string, steps: object[], settings: object = {}) => {
  const r = await A.post('/records/sequence', { name, steps, settings });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.data.id as string;
};
const enrolRow = (seqId: string, personId: string) => q<{ id: string; status: string; step_index: number; stop_reason: string | null; next_due_at: string | null }>(app, t.tenantId, (tx) =>
  row(tx, sql`select id, status, step_index, stop_reason, next_due_at from sequence_enrolment where sequence_id = ${seqId} and person_id = ${personId}`) as never);
const dueNow = (seqId: string) => exec(app, t.tenantId, sql`update sequence_enrolment set next_due_at = now() - interval '1 minute' where sequence_id = ${seqId} and status = 'active'`);
const email = (subject: string, delayDays = 0) => ({ kind: 'email', subject, body: 'Hi {{person.name.firstName}}', delayDays });

describe('sequences', () => {
  it('validates before activating and needs a mailbox for email steps', async () => {
    const empty = await mkSeq('Empty', []);
    expect((await A.post(`/sequences/${empty}/activate`)).status).toBe(400);
    const bad = await mkSeq('Bad', [{ kind: 'email', delayDays: 0 }, { kind: 'call_task' }]);
    const r = await A.post(`/sequences/${bad}/activate`);
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain('needs a subject');
    const draft = await mkSeq('Draft', [email('x')]);
    const p = await mkPerson(A, { first: 'Ada', email: 'a@x.com' });
    expect((await A.post(`/sequences/${draft}/enrol`, { personIds: [p], accountId: account })).status).toBe(409); // not active
    expect((await A.post(`/sequences/${draft}/activate`)).status).toBe(201);
    expect((await A.post(`/sequences/${draft}/enrol`, { personIds: [p] })).status).toBe(400); // no mailbox
  });

  it('runs a multichannel cadence: email, wait, call task, then completes', async () => {
    const id = await mkSeq('Cadence', [email('Intro'), { kind: 'call_task', title: 'Call {{person.name.firstName}}', delayDays: 2 }, { kind: 'manual_task', title: 'Send brochure', delayDays: 1 }]);
    await A.post(`/sequences/${id}/activate`);
    const p = await mkPerson(A, { first: 'Bola', email: 'bola@x.com' });
    const r = await A.post(`/sequences/${id}/enrol`, { personIds: [p, p, randomUUID()], accountId: account });
    expect(r.body.data.map((x: { result: string }) => x.result)).toEqual(['enrolled', 'already_enrolled', 'not_found']);

    sentEmails.length = 0;
    expect(await seq.tick(t.tenantId)).toEqual({ ran: 1, deferred: 0 });
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]).toMatchObject({ accountId: account, to: ['bola@x.com'], subject: 'Intro' });
    expect(await enrolRow(id, p)).toMatchObject({ status: 'active', step_index: 1 });
    expect(await seq.tick(t.tenantId)).toEqual({ ran: 0, deferred: 0 }); // step 2 is two days away

    await dueNow(id);
    await seq.tick(t.tenantId);
    const tasks = (await A.get('/sequences/my-tasks')).body.data as { id: string; kind: string; title: string; personName: unknown }[];
    expect(tasks.find((x) => x.title === 'Call Bola')).toMatchObject({ kind: 'call' });
    expect(await enrolRow(id, p)).toMatchObject({ step_index: 2 });

    await dueNow(id);
    await seq.tick(t.tenantId);
    expect(await enrolRow(id, p)).toMatchObject({ status: 'completed' });
    expect((await A.get(`/sequences/${id}/stats`)).body.data).toMatchObject({ enrolled: 1, completed: 1, active: 0 });

    const task = tasks.find((x) => x.title === 'Call Bola')!;
    expect((await A.post(`/sequences/tasks/${task.id}/complete`, { outcome: 'done' })).status).toBe(201);
    expect((await A.post(`/sequences/tasks/${task.id}/complete`)).status).toBe(404); // already done
    expect(((await A.get('/sequences/my-tasks')).body.data as { id: string }[]).some((x) => x.id === task.id)).toBe(false);
  });

  it('tasks are private to their assignee', async () => {
    const m = await addMember(app, t, { role: 'Admin' });
    const M = api(app, m.token, t.slug);
    expect(((await M.get('/sequences/my-tasks')).body.data as unknown[]).length).toBe(0);
  });

  it('stops the cadence when the contact replies', async () => {
    const id = await mkSeq('Reply stops', [email('One'), email('Two', 1)]);
    await A.post(`/sequences/${id}/activate`);
    const p = await mkPerson(A, { first: 'Chi', email: 'chi@x.com' });
    await A.post(`/sequences/${id}/enrol`, { personIds: [p], accountId: account });
    await seq.tick(t.tenantId);
    await seq.onEmailReceived({ id: randomUUID(), tenantId: t.tenantId, type: 'email.received', object: 'message', recordId: randomUUID(), payload: { personIds: [p] }, actor: { type: 'system', id: randomUUID() }, createdAt: new Date().toISOString() });
    expect(await enrolRow(id, p)).toMatchObject({ status: 'replied', stop_reason: 'reply' });
    sentEmails.length = 0;
    await dueNow(id);
    await seq.tick(t.tenantId);
    expect(sentEmails).toHaveLength(0);
    const tl = (await A.get(`/timeline?object=person&id=${p}`)).body;
    expect(JSON.stringify(tl)).toContain('sequence.replied');
  });

  it('throttles per minute and defers past the per-mailbox daily limit', async () => {
    const id = await mkSeq('Throttled', [email('Bulk')], { throttlePerMinute: 2, dailyLimitPerMailbox: 3 });
    await A.post(`/sequences/${id}/activate`);
    const people = await Promise.all([1, 2, 3, 4, 5].map((i) => mkPerson(A, { first: `T${i}`, email: `t${i}@x.com` })));
    const acct = randomUUID();
    await A.post(`/sequences/${id}/enrol`, { personIds: people, accountId: acct });
    sentEmails.length = 0;
    // Other sequences in this tenant may be due too, so count this sequence's mail only.
    const mine = () => sentEmails.filter((m) => /^t[1-5]@x.com$/.test(m.to[0]!)).length;
    await seq.tick(t.tenantId);
    expect(mine()).toBe(2); // throttle
    await seq.tick(t.tenantId);
    expect(mine()).toBe(3); // daily limit of 3 reached
    await seq.tick(t.tenantId);
    expect(mine()).toBe(3);
    const deferred = await q<{ n: number }>(app, t.tenantId, (tx) => row(tx, sql`select count(*)::int n from sequence_enrolment where sequence_id = ${id} and status = 'active' and next_due_at > now() + interval '1 hour'`) as never);
    expect(deferred.n).toBe(2);
  });

  it('holds sends during quiet hours (local rule and consent port) and stops on DND', async () => {
    const id = await mkSeq('Quiet', [email('Late')], { quietHours: { start: '00:00', end: '23:59', timeZone: 'Africa/Lagos' } });
    await A.post(`/sequences/${id}/activate`);
    const p = await mkPerson(A, { first: 'Dami', email: 'dami@x.com' });
    await A.post(`/sequences/${id}/enrol`, { personIds: [p], accountId: account });
    sentEmails.length = 0;
    expect(await seq.tick(t.tenantId)).toEqual({ ran: 0, deferred: 1 });
    expect(sentEmails).toHaveLength(0);

    const id2 = await mkSeq('Port quiet', [email('Later')]);
    await A.post(`/sequences/${id2}/activate`);
    const p2 = await mkPerson(A, { first: 'Efe', email: 'efe2@x.com' });
    await A.post(`/sequences/${id2}/enrol`, { personIds: [p2], accountId: account });
    consent.decide = () => ({ allowed: false, reason: 'quiet_hours', retryAt: new Date(Date.now() + 5 * 3_600_000) });
    expect((await seq.tick(t.tenantId)).deferred).toBeGreaterThanOrEqual(1);
    expect(await enrolRow(id2, p2)).toMatchObject({ status: 'active' });

    consent.decide = () => ({ allowed: false, reason: 'dnd' });
    await dueNow(id2);
    await seq.tick(t.tenantId);
    expect(await enrolRow(id2, p2)).toMatchObject({ status: 'stopped', stop_reason: 'dnd' });
    consent.decide = () => ({ allowed: true });
  });

  it('sales email is allowed while consent is unconfigured, WhatsApp is not', async () => {
    const id = await mkSeq('Fallback', [email('Hello'), { kind: 'whatsapp', body: 'Hi', delayDays: 0 }]);
    await A.post(`/sequences/${id}/activate`);
    const p = await mkPerson(A, { first: 'Funmi', email: 'funmi@x.com', phone: '08031234567' });
    await A.post(`/sequences/${id}/enrol`, { personIds: [p], accountId: account });
    bindPorts(app, { channel }); // consent unbound: fallback port
    sentEmails.length = 0;
    await seq.tick(t.tenantId);
    expect(sentEmails).toHaveLength(1);
    await seq.tick(t.tenantId);
    expect(await enrolRow(id, p)).toMatchObject({ status: 'stopped', stop_reason: 'not_configured' });
    expect(channel.sent).toHaveLength(0);
    bindPorts(app, { consent, channel });
  });

  it('sends WhatsApp through the channel port and respects local opt-outs', async () => {
    const id = await mkSeq('WA', [{ kind: 'whatsapp', template: { name: 'intro', language: 'en', params: ['{{person.name.firstName}}'] }, delayDays: 0 }]);
    await A.post(`/sequences/${id}/activate`);
    const p = await mkPerson(A, { first: 'Gina', email: 'gina@x.com', phone: '08035550001' });
    const out = await mkPerson(A, { first: 'Hope', email: 'hope@x.com', phone: '08035550002' });
    await exec(app, t.tenantId, sql`insert into marketing_optout (tenant_id, channel, phone) values (${t.tenantId}, 'whatsapp', '2348035550002')`);
    await A.post(`/sequences/${id}/enrol`, { personIds: [p, out], accountId: account });
    channel.sent.length = 0;
    await seq.tick(t.tenantId);
    expect(channel.sent).toHaveLength(1);
    expect(channel.sent[0]).toMatchObject({ channel: 'whatsapp', to: '2348035550001', template: { name: 'intro', params: ['Gina'] } });
    expect(await enrolRow(id, out)).toMatchObject({ status: 'stopped', stop_reason: 'opted_out' });
  });

  it('lets a rep stop an enrolment', async () => {
    const id = await mkSeq('Manual stop', [email('One', 5)]);
    await A.post(`/sequences/${id}/activate`);
    const p = await mkPerson(A, { first: 'Ike', email: 'ike@x.com' });
    await A.post(`/sequences/${id}/enrol`, { personIds: [p], accountId: account });
    const e = await enrolRow(id, p);
    expect((await A.post(`/sequences/enrolments/${e.id}/stop`)).status).toBe(201);
    expect((await A.post(`/sequences/enrolments/${e.id}/stop`)).status).toBe(404);
    expect((await A.get(`/sequences/${id}/enrolments?status=stopped`)).body.data).toHaveLength(1);
  });
});

describe('lead scoring', () => {
  it('scores demographic fields and engagement with decay, grades them, and keeps the AI score beside it', async () => {
    expect((await A.post('/marketing/scoring/rules', { name: 'CEO', kind: 'demographic', condition: { jobTitle: { eq: 'CEO' } }, points: 30 })).status).toBe(201);
    expect((await A.post('/marketing/scoring/rules', { name: 'Opens', kind: 'engagement', eventType: 'email_opened', points: 10, maxOccurrences: 3 })).status).toBe(201);
    expect((await A.post('/marketing/scoring/rules', { name: 'Form', kind: 'engagement', eventType: 'form_submitted', points: 25 })).status).toBe(201);
    expect((await A.post('/marketing/scoring/rules', { name: 'Bad', kind: 'engagement', points: 5 })).status).toBe(400);
    expect((await put(A, '/marketing/scoring/config', { grades: [{ grade: 'Hot', min: 60 }, { grade: 'Warm', min: 30 }, { grade: 'Cold', min: 0 }], decayHalfLifeDays: 30 })).status).toBe(200);

    const p = await mkPerson(A, { first: 'Jide', email: 'jide@x.com', jobTitle: 'CEO' });
    const activity = app.get(ActivityService);
    await q(app, t.tenantId, async (tx) => {
      await activity.record(tx, t.tenantId, p, 'email_opened', { refType: 's', refId: '1' });
      await activity.record(tx, t.tenantId, p, 'email_opened', { refType: 's', refId: '2', at: new Date(Date.now() - 30 * 86_400_000) });
      await activity.record(tx, t.tenantId, p, 'form_submitted', { refType: 's', refId: '3' });
    });
    const res = (await A.post(`/marketing/scoring/people/${p}/recompute`)).body.data;
    // 30 (CEO) + 10 + 5 (30-day-old open) + 25 (form) = 70
    expect(res).toEqual({ score: 70, grade: 'Hot' });

    (app.get(ScoringService) as unknown as { aiPort: unknown }).aiPort = { configured: true, getScore: () => Promise.resolve({ score: 91, grade: 'A' }) };
    const both = (await A.get(`/marketing/scoring/people/${p}`)).body.data;
    expect(both.rule).toMatchObject({ score: 70, grade: 'Hot' });
    expect(both.rule.breakdown.map((b: { rule: string }) => b.rule).sort()).toEqual(['CEO', 'Form', 'Opens']);
    expect(both.ai).toEqual({ score: 91, grade: 'A' });
    (app.get(ScoringService) as unknown as { aiPort: unknown }).aiPort = undefined;
    expect((await A.get(`/marketing/scoring/people/${p}`)).body.data.ai).toBeNull();
  });

  it('refreshes scores in the background after new activity', async () => {
    const p = await mkPerson(A, { first: 'Kemi', email: 'kemi@x.com', jobTitle: 'CEO' });
    const scoring = app.get(ScoringService);
    await scoring.recomputeDue(t.tenantId);
    const before = (await A.get(`/marketing/scoring/people/${p}`)).body.data.rule.score;
    await q(app, t.tenantId, (tx) => app.get(ActivityService).record(tx, t.tenantId, p, 'form_submitted', { refType: 's', refId: 'bg-1' }));
    expect(await scoring.recomputeDue(t.tenantId)).toBeGreaterThanOrEqual(1);
    expect((await A.get(`/marketing/scoring/people/${p}`)).body.data.rule.score).toBe(before + 25);
  });

  it('edits and deletes rules; configuration needs the manage flag', async () => {
    const created = (await A.post('/marketing/scoring/rules', { name: 'Tmp', kind: 'demographic', condition: {}, points: 1 })).body.data.id;
    expect((await put(A, `/marketing/scoring/rules/${created}`, { name: 'Tmp2', kind: 'demographic', condition: {}, points: 2 })).status).toBe(200);
    expect(((await A.get('/marketing/scoring/rules')).body.data as { name: string }[]).some((r) => r.name === 'Tmp2')).toBe(true);
    expect((await A.delete(`/marketing/scoring/rules/${created}`)).status).toBe(200);
    expect((await A.delete(`/marketing/scoring/rules/${created}`)).status).toBe(404);
    const m = await addMember(app, t, { role: 'Member' });
    const M = api(app, m.token, t.slug);
    expect((await M.post('/marketing/scoring/rules', { name: 'x', kind: 'demographic', condition: {}, points: 1 })).status).toBe(403);
  });
});
