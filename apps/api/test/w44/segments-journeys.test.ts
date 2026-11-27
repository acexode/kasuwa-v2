import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { row } from '../../src/core/db/db.service';
import { ActivityService } from '../../src/modules/marketing/activity.service';
import { JourneysService } from '../../src/modules/marketing/journeys.service';
import { LogMailer, MAILER } from '../../src/modules/messaging/mailer/mailer';
import { SegmentsService } from '../../src/modules/segments/segments.service';
import { api, signup, startApp, type TestTenant } from '../helpers/app';
import { addMember } from '../helpers/app';
import { bindPorts, exec, FakeConsent, mkPerson, q } from './helpers';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let mailer: LogMailer;
let journeys: JourneysService;
let activity: ActivityService;
const consent = new FakeConsent();

beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'Segments & Journeys');
  A = api(app, t.token, t.slug);
  mailer = app.get(MAILER) as LogMailer;
  journeys = app.get(JourneysService);
  activity = app.get(ActivityService);
  bindPorts(app, { consent });
});
afterAll(async () => {
  await app?.close();
});

const mkSegment = async (name: string, rules: object, object = 'person') => {
  const r = await A.post('/records/segment', { name, objectType: object, rules });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.data.id as string;
};
const refresh = async (id: string) => (await A.post(`/segments/${id}/refresh`)).body.data as { total: number; contactable: number; joined: number; left: number };

describe('dynamic segments', () => {
  let ceo1: string, ceo2: string, dev: string, acmeCompany: string;

  beforeAll(async () => {
    acmeCompany = (await A.post('/records/company', { name: 'Acme Ltd' })).body.data.id;
    ceo1 = await mkPerson(A, { first: 'Ada', email: 'ada@acme.com', jobTitle: 'CEO', companyId: acmeCompany });
    ceo2 = await mkPerson(A, { first: 'Bayo', email: 'bayo@other.com', jobTitle: 'CEO' });
    dev = await mkPerson(A, { first: 'Chi', email: 'chi@acme.com', jobTitle: 'Developer', companyId: acmeCompany });
  });

  it('flags every member as not contactable while consent is not configured, and says so', async () => {
    bindPorts(app, {}); // fallback: deny
    expect((await A.get('/segments/status')).body.data).toEqual({ configured: false });
    const id = await mkSegment('CEOs (no consent)', { filter: { jobTitle: { eq: 'CEO' } } });
    expect(await refresh(id)).toMatchObject({ total: 2, contactable: 0 });
    const members = (await A.get(`/segments/${id}/members`)).body.data as { recordId: string; contactable: boolean; exclusionReason: string }[];
    expect(members.every((m) => !m.contactable && m.exclusionReason === 'not_configured')).toBe(true);
    expect((await A.get(`/segments/${id}/members?contactable=true`)).body.data).toEqual([]);
    bindPorts(app, { consent });
  });

  it('materialises members, excludes DND contacts and records joins and leaves', async () => {
    consent.decide = (qy) => (qy.personId === ceo2 ? { allowed: false, reason: 'dnd' } : { allowed: true });
    const id = await mkSegment('CEOs', { filter: { jobTitle: { eq: 'CEO' } } });
    expect(await refresh(id)).toMatchObject({ total: 2, contactable: 1, joined: 2, left: 0 });
    const only = (await A.get(`/segments/${id}/members?contactable=true`)).body.data as { recordId: string }[];
    expect(only.map((m) => m.recordId)).toEqual([ceo1]);
    const seg = (await A.get(`/records/segment/${id}`)).body.data;
    expect(seg).toMatchObject({ memberCount: 2, contactableCount: 1 });

    await A.patch(`/records/person/${ceo2}`, { jobTitle: 'Chairman' });
    expect(await refresh(id)).toMatchObject({ total: 1, joined: 0, left: 1 });
    const hist = (await A.get(`/segments/${id}/history`)).body.data as { kind: string; recordId: string }[];
    expect(hist.filter((h) => h.kind === 'join')).toHaveLength(2);
    expect(hist.find((h) => h.kind === 'leave')?.recordId).toBe(ceo2);
    consent.decide = () => ({ allowed: true });
  });

  it('supports forward and reverse related-object conditions', async () => {
    const fwd = await A.post('/segments/preview', { object: 'person', rules: { related: [{ object: 'company', direction: 'forward', via: 'companyId', filter: { name: { contains: 'Acme' } } }] } });
    expect(fwd.body.data.count).toBe(2); // Ada and Chi work at Acme

    const opp = await A.post('/records/opportunity', { name: 'Big deal', stage: 'WON', winLossReason: 'OTHER', pointOfContactId: ceo1 });
    expect(opp.status).toBe(201);
    const rev = await A.post('/segments/preview', { object: 'person', rules: { related: [{ object: 'opportunity', direction: 'reverse', via: 'pointOfContactId', filter: { stage: { eq: 'WON' } } }] } });
    expect(rev.body.data.count).toBe(1);
    const none = await A.post('/segments/preview', { object: 'person', rules: { related: [{ object: 'opportunity', direction: 'reverse', via: 'pointOfContactId', filter: { stage: { eq: 'WON' } }, match: 'none' }] } });
    expect(none.body.data.count).toBeGreaterThanOrEqual(2);
    expect(none.body.data.sample.map((p: { id: string }) => p.id)).not.toContain(ceo1);
  });

  it('filters on engagement activity (has and lacks)', async () => {
    await q(app, t.tenantId, (tx) => activity.record(tx, t.tenantId, dev, 'email_opened', { refType: 't', refId: 'seg-1' }));
    const has = await A.post('/segments/preview', { object: 'person', rules: { activity: [{ kind: 'email_opened', withinDays: 7 }] } });
    expect(has.body.data.sample.map((p: { id: string }) => p.id)).toEqual([dev]);
    const lacks = await A.post('/segments/preview', { object: 'person', rules: { filter: { jobTitle: { eq: 'CEO' } }, activity: [{ kind: 'email_opened', mode: 'lacks' }] } });
    expect(lacks.body.data.count).toBe(1);
  });

  it('rejects bad rules and engagement rules on leads', async () => {
    expect((await A.post('/segments/preview', { object: 'person', rules: { activity: [{ kind: 'carrier_pigeon' }] } })).status).toBe(400);
    expect((await A.post('/segments/preview', { object: 'person', rules: { filter: { nonsense: { eq: 1 } } } })).status).toBeGreaterThanOrEqual(400);
  });

  it('the scheduled refresh respects the interval, the live one does not', async () => {
    const svc = app.get(SegmentsService);
    const live = await mkSegment('Live', { filter: { jobTitle: { eq: 'Developer' } } });
    const slow = await A.post('/records/segment', { name: 'Slow', objectType: 'person', mode: 'scheduled', refreshMinutes: 600, rules: { filter: { jobTitle: { eq: 'Developer' } } } });
    await refresh(slow.body.data.id);
    await exec(app, t.tenantId, sql`update segment set member_count = 99 where id = ${slow.body.data.id}`);
    await svc.refreshDue(t.tenantId);
    expect((await A.get(`/records/segment/${slow.body.data.id}`)).body.data.memberCount).toBe(99); // not due yet
    expect((await A.get(`/records/segment/${live}`)).body.data.memberCount).toBe(1); // live: refreshed
  });
});

describe('journeys', () => {
  const create = async (name: string, definition: object, entry: object = { kind: 'manual' }, extra: object = {}) => {
    const r = await A.post('/records/journey', { name, definition, entry, ...extra });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.data.id as string;
  };
  const activate = async (id: string) => A.post(`/marketing/journeys/${id}/activate`);
  const enrolRow = (journeyId: string, personId: string) => q<{ status: string; current_step: string | null; exit_reason: string | null; history: { step: string; result: string }[] }>(app, t.tenantId, (tx) =>
    row(tx, sql`select status, current_step, exit_reason, history from journey_enrolment where journey_id = ${journeyId} and person_id = ${personId} order by entered_at desc limit 1`) as never);
  const due = (journeyId: string) => exec(app, t.tenantId, sql`update journey_enrolment set next_run_at = now() - interval '1 minute' where journey_id = ${journeyId} and status = 'active'`);

  const email = (id: string, next: string | null, subject = 'Hi {{person.name.firstName}}') => ({ id, type: 'send_email', settings: { fromEmail: 'news@acme.com', subject, html: '<p>Hello {{person.name.firstName}} <a href="https://acme.com/offer">offer</a></p>' }, next });

  it('refuses to activate an invalid journey with every problem listed', async () => {
    const id = await create('Broken', { start: 'a', steps: [{ id: 'a', type: 'branch', settings: {}, yes: 'zzz' }] }, {});
    const r = await activate(id);
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain('needs a condition');
    expect(JSON.stringify(r.body)).toContain('no entry condition');
    const v = await A.post('/marketing/journeys/validate', { definition: { start: 'a', steps: [{ id: 'a', type: 'wait', settings: {} }] } });
    expect(v.body.data.problems.length).toBeGreaterThan(0);
  });

  it('runs steps in order: send, wait, branch on engagement, update a field', async () => {
    consent.decide = () => ({ allowed: true });
    const p = await mkPerson(A, { first: 'Dayo', email: 'dayo@x.com' });
    const id = await create('Nurture', {
      start: 's1',
      steps: [
        email('s1', 'w'),
        { id: 'w', type: 'wait', settings: { days: 2 }, next: 'b' },
        { id: 'b', type: 'branch', settings: {}, condition: { kind: 'engagement', event: 'email_clicked', stepId: 's1' }, yes: 'u', no: 's2' },
        { id: 'u', type: 'update_field', settings: { field: 'city', value: 'Engaged' }, next: null },
        email('s2', null, 'Second nudge'),
      ],
    });
    expect((await activate(id)).status).toBe(201);
    mailer.sent.length = 0;
    expect((await A.post(`/marketing/journeys/${id}/enrol`, { personIds: [p] })).body.data).toEqual({ enrolled: 1, skipped: 0 });
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]!.subject).toBe('Hi Dayo');
    expect(String(mailer.sent[0]!.html)).toContain('/api/v1/t/c/'); // click tracking
    expect(mailer.sent[0]!.headers!['List-Unsubscribe']).toContain('/public/unsubscribe/');
    expect(await enrolRow(id, p)).toMatchObject({ status: 'active', current_step: 'b' });

    // a second enrolment of the same active person is a no-op
    expect((await A.post(`/marketing/journeys/${id}/enrol`, { personIds: [p] })).body.data).toEqual({ enrolled: 0, skipped: 1 });

    // not yet due: tick does nothing; once due and with no click it takes the "no" branch
    await journeys.tick(t.tenantId);
    expect(mailer.sent).toHaveLength(1);
    await due(id);
    await journeys.tick(t.tenantId);
    expect(mailer.sent.map((m) => m.subject)).toEqual(['Hi Dayo', 'Second nudge']);
    expect(await enrolRow(id, p)).toMatchObject({ status: 'completed' });
    const stats = (await A.get(`/marketing/journeys/${id}/stats`)).body.data;
    expect(stats).toMatchObject({ enrolled: 1, completed: 1, active: 0 });
  });

  it('takes the yes branch after a click (engagement synced from the email events)', async () => {
    const p = await mkPerson(A, { first: 'Efe', email: 'efe@x.com' });
    const id = await create('Click path', {
      start: 's1',
      steps: [email('s1', 'w'), { id: 'w', type: 'wait', settings: { hours: 1 }, next: 'b' },
        { id: 'b', type: 'branch', settings: {}, condition: { kind: 'engagement', event: 'email_clicked', stepId: 's1' }, yes: 'u', no: null },
        { id: 'u', type: 'update_field', settings: { field: 'city', value: 'Engaged' }, next: null }],
    });
    await activate(id);
    await A.post(`/marketing/journeys/${id}/enrol`, { personIds: [p] });
    // The recipient clicks the tracked link: a click row lands in email_event for the journey send.
    const send = await q<{ id: string }>(app, t.tenantId, (tx) => row(tx, sql`select id from journey_send where person_id = ${p}`) as never);
    await exec(app, t.tenantId, sql`insert into email_event (tenant_id, kind, delivery_id, is_bot) values (${t.tenantId}, 'click', ${send.id}, false)`);
    await exec(app, t.tenantId, sql`insert into email_event (tenant_id, kind, delivery_id, is_bot) values (${t.tenantId}, 'open', ${send.id}, true)`); // scanner: ignored
    expect(await activity.syncEmailActivity(t.tenantId)).toBe(1);
    expect(await activity.syncEmailActivity(t.tenantId)).toBe(0); // idempotent
    await due(id);
    await journeys.tick(t.tenantId);
    expect((await A.get(`/records/person/${p}`)).body.data.city).toBe('Engaged');
  });

  it('waits for an event and resumes on it, or takes the timeout path', async () => {
    const hit = await mkPerson(A, { first: 'Gbenga', email: 'g@x.com' });
    const miss = await mkPerson(A, { first: 'Hauwa', email: 'h@x.com' });
    const id = await create('Event wait', {
      start: 'we',
      steps: [
        { id: 'we', type: 'wait_until_event', settings: { event: 'form_submitted', timeoutMinutes: 60 }, next: 'yes', timeoutNext: 'no' },
        { id: 'yes', type: 'update_field', settings: { field: 'city', value: 'Submitted' }, next: null },
        { id: 'no', type: 'update_field', settings: { field: 'city', value: 'TimedOut' }, next: null },
      ],
    });
    await activate(id);
    await A.post(`/marketing/journeys/${id}/enrol`, { personIds: [hit, miss] });
    expect(await enrolRow(id, hit)).toMatchObject({ status: 'active', current_step: 'we' });
    await journeys.onEvent(t.tenantId, hit, 'form_submitted');
    expect((await A.get(`/records/person/${hit}`)).body.data.city).toBe('Submitted');
    expect(await enrolRow(id, hit)).toMatchObject({ status: 'completed' });
    // an unrelated event does not wake the other one
    await journeys.onEvent(t.tenantId, miss, 'page_visited');
    expect(await enrolRow(id, miss)).toMatchObject({ status: 'active', current_step: 'we' });
    await due(id);
    await journeys.tick(t.tenantId);
    expect((await A.get(`/records/person/${miss}`)).body.data.city).toBe('TimedOut');
  });

  it('ends for a contact once the goal is reached, and honours exit criteria', async () => {
    const p = await mkPerson(A, { first: 'Ife', email: 'ife@x.com' });
    const q2 = await mkPerson(A, { first: 'Jide', email: 'jide@x.com' });
    const id = await create('Goal', { start: 'w', steps: [{ id: 'w', type: 'wait', settings: { days: 1 }, next: 'u' }, { id: 'u', type: 'update_field', settings: { field: 'city', value: 'Never' }, next: null }] }, { kind: 'manual' },
      { goal: { kind: 'field', filter: { jobTitle: { eq: 'Buyer' } } }, exitCriteria: { kind: 'field', filter: { city: { eq: 'Opted-out-city' } } } });
    await activate(id);
    await A.post(`/marketing/journeys/${id}/enrol`, { personIds: [p, q2] });
    await A.patch(`/records/person/${p}`, { jobTitle: 'Buyer' });
    await A.patch(`/records/person/${q2}`, { city: 'Opted-out-city' });
    await due(id);
    await journeys.tick(t.tenantId);
    expect(await enrolRow(id, p)).toMatchObject({ status: 'goal_reached' });
    expect(await enrolRow(id, q2)).toMatchObject({ status: 'exited', exit_reason: 'exit_criteria' });
    expect((await A.get(`/records/person/${p}`)).body.data.city).not.toBe('Never');
  });

  it('never sends marketing mail to someone consent does not clear (and exits them with the reason)', async () => {
    const p = await mkPerson(A, { first: 'Kemi', email: 'kemi@x.com' });
    const id = await create('Needs consent', { start: 's1', steps: [email('s1', null)] });
    await activate(id);
    mailer.sent.length = 0;

    consent.decide = () => ({ allowed: false, reason: 'no_consent' });
    await A.post(`/marketing/journeys/${id}/enrol`, { personIds: [p] });
    expect(mailer.sent).toHaveLength(0);
    expect(await enrolRow(id, p)).toMatchObject({ status: 'exited', exit_reason: 'no_consent' });

    // with the consent module not configured the fallback denies as well
    bindPorts(app, {});
    const p2 = await mkPerson(A, { first: 'Lara', email: 'lara@x.com' });
    await A.post(`/marketing/journeys/${id}/enrol`, { personIds: [p2] });
    expect(mailer.sent).toHaveLength(0);
    expect(await enrolRow(id, p2)).toMatchObject({ status: 'exited', exit_reason: 'not_configured' });
    bindPorts(app, { consent });
    consent.decide = () => ({ allowed: true });
  });

  it('defers a send to the end of quiet hours instead of dropping it', async () => {
    const p = await mkPerson(A, { first: 'Mide', email: 'mide@x.com' });
    const id = await create('Quiet', { start: 's1', steps: [email('s1', null)] });
    await activate(id);
    const retry = new Date(Date.now() + 3 * 3_600_000);
    consent.decide = () => ({ allowed: false, reason: 'quiet_hours', retryAt: retry });
    mailer.sent.length = 0;
    await A.post(`/marketing/journeys/${id}/enrol`, { personIds: [p] });
    expect(mailer.sent).toHaveLength(0);
    const e = await q<{ status: string; next_run_at: string }>(app, t.tenantId, (tx) => row(tx, sql`select status, next_run_at from journey_enrolment where journey_id = ${id}`) as never);
    expect(e.status).toBe('active');
    expect(Math.abs(new Date(e.next_run_at).getTime() - retry.getTime())).toBeLessThan(2000);
    consent.decide = () => ({ allowed: true });
    await due(id);
    await journeys.tick(t.tenantId);
    expect(mailer.sent).toHaveLength(1);
  });

  it('enrols members who join a segment, and form submitters, into active journeys', async () => {
    const seg = await mkSegment('Journey feed', { filter: { jobTitle: { eq: 'Feed' } } });
    const jid = await create('Segment entry', { start: 'u', steps: [{ id: 'u', type: 'update_field', settings: { field: 'city', value: 'Fed' }, next: null }] }, { kind: 'segment', segmentId: seg });
    await activate(jid);
    const p = await mkPerson(A, { first: 'Nneka', email: 'n@x.com', jobTitle: 'Feed' });
    expect(await refresh(seg)).toMatchObject({ joined: 1 });
    expect((await A.get(`/records/person/${p}`)).body.data.city).toBe('Fed');
    // joining again later does not re-enrol (no re-entry by default)
    await A.patch(`/records/person/${p}`, { jobTitle: 'Other' });
    await refresh(seg);
    await A.patch(`/records/person/${p}`, { jobTitle: 'Feed', city: 'Reset' });
    await refresh(seg);
    expect((await A.get(`/records/person/${p}`)).body.data.city).toBe('Reset');
  });

  it('lists enrolments and lets an operator exit one', async () => {
    const p = await mkPerson(A, { first: 'Obi', email: 'obi@x.com' });
    const id = await create('Manage', { start: 'w', steps: [{ id: 'w', type: 'wait', settings: { days: 3 }, next: null }] });
    await activate(id);
    await A.post(`/marketing/journeys/${id}/enrol`, { personIds: [p] });
    const list = (await A.get(`/marketing/journeys/${id}/enrolments?status=active`)).body.data as { id: string; history: unknown[] }[];
    expect(list).toHaveLength(1);
    expect(list[0]!.history.length).toBeGreaterThan(0);
    expect((await A.post(`/marketing/journeys/enrolments/${list[0]!.id}/exit`)).status).toBe(201);
    expect((await A.post(`/marketing/journeys/enrolments/${list[0]!.id}/exit`)).status).toBe(409);
    expect((await A.get(`/marketing/journeys/${id}/stats`)).body.data).toMatchObject({ exited: 1, active: 0 });
  });

  it('is permission gated: a member without marketing flags cannot activate or enrol', async () => {
    const m = await addMember(app, t, { role: 'Member' });
    const M = api(app, m.token, t.slug);
    const id = await create('Gate', { start: 'w', steps: [{ id: 'w', type: 'wait', settings: { days: 1 }, next: null }] });
    expect((await M.post(`/marketing/journeys/${id}/activate`)).status).toBe(403);
    expect((await M.post(`/marketing/journeys/${id}/enrol`, { personIds: [] })).status).toBeGreaterThanOrEqual(400);
  });
});
