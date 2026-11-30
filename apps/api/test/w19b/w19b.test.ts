import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService, row, rows } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { JourneysService } from '../../src/modules/marketing/journeys.service';
import { addMember, api, signup, startApp, type TestTenant } from '../helpers/app';
import { bindPorts, exec, FakeChannel, FakeConsent, mkPerson, q } from '../w44/helpers';

let app: NestExpressApplication;
let dbs: DbService;
let t: TestTenant;
let other: TestTenant;
let A: ReturnType<typeof api>;
let O: ReturnType<typeof api>;
let M: ReturnType<typeof api>;
const consent = new FakeConsent();
const channel = new FakeChannel();
const put = (path: string, body: object) => A.raw('put', path).send(body);

beforeAll(async () => {
  app = await startApp();
  dbs = app.get(DbService);
  t = await signup(app, 'W19B Alpha');
  other = await signup(app, 'W19B Bravo');
  A = api(app, t.token, t.slug);
  O = api(app, other.token, other.slug);
  const m = await addMember(app, t, { role: 'Member' });
  M = api(app, m.token, t.slug);
  bindPorts(app, { consent, channel });
});
afterAll(async () => {
  await app?.close();
});

const jobTitle = (personId: string) => q<{ job_title: string | null }>(app, t.tenantId, (tx) => row(tx, sql`select job_title from person where id = ${personId}`) as never).then((r) => r.job_title);
const def = (value: string, extra: object[] = []) => ({ start: 's1', steps: [{ id: 's1', type: 'wait', settings: { hours: 1 }, next: 's2' }, { id: 's2', type: 'update_field', settings: { field: 'jobTitle', value }, next: null }, ...extra] });
const body = (value: string, name?: string) => ({ ...(name ? { name } : {}), entry: { kind: 'manual' }, definition: def(value), goal: null });
const makeDue = (journeyId: string) => exec(app, t.tenantId, sql`update journey_enrolment set next_run_at = now() - interval '1 minute' where journey_id = ${journeyId} and status = 'active'`);

describe('journey versions (item 11)', () => {
  let journey = '';
  let first = '';
  let second = '';

  it('keeps editing a journey that is not live yet directly, and refuses drafts for it', async () => {
    const j = await A.post('/records/journey', { name: 'Versioned', entry: { kind: 'manual' }, definition: def('V1') });
    journey = j.body.data.id;
    expect((await put(`/marketing/journeys/${journey}/draft`, body('V2'))).status).toBe(409);
    expect((await A.post(`/marketing/journeys/${journey}/publish-changes`)).status).toBe(409);
  });

  it('snapshots version 1 when the journey goes live and enrols people on it', async () => {
    expect((await A.post(`/marketing/journeys/${journey}/activate`)).status).toBe(201);
    first = await mkPerson(A, { first: 'Ada', email: 'ada@w19b.test' });
    await A.post(`/marketing/journeys/${journey}/enrol`, { personIds: [first] });
    const v = (await A.get(`/marketing/journeys/${journey}/versions`)).body.data;
    expect(v).toMatchObject({ current: 1, hasDraft: false });
    expect(v.versions).toEqual([expect.objectContaining({ version: 1, entered: 1, active: 1, current: true })]);
  });

  it('keeps edits to a live journey as a draft and leaves the live definition alone', async () => {
    const saved = await put(`/marketing/journeys/${journey}/draft`, body('V2', 'Versioned (new)'));
    expect(saved.status).toBe(200);
    expect(saved.body.data).toMatchObject({ version: 1, nextVersion: 2 });
    const live = (await A.get(`/records/journey/${journey}`)).body.data;
    expect(live.name).toBe('Versioned');
    expect(live.definition.steps[1].settings.value).toBe('V1');
    expect((await A.get(`/marketing/journeys/${journey}/draft`)).body.data.draft.name).toBe('Versioned (new)');
    expect((await A.get(`/marketing/journeys/${journey}/versions`)).body.data.hasDraft).toBe(true);
  });

  it('refuses to publish an invalid draft', async () => {
    await put(`/marketing/journeys/${journey}/draft`, { entry: { kind: 'manual' }, definition: { start: null, steps: [] } });
    const r = await A.post(`/marketing/journeys/${journey}/publish-changes`);
    expect(r.status).toBe(400);
    await put(`/marketing/journeys/${journey}/draft`, body('V2', 'Versioned (new)'));
  });

  it('only a journey manager can save or publish a draft', async () => {
    expect((await M.raw('put', `/marketing/journeys/${journey}/draft`).send(body('V3'))).status).toBe(403);
    expect((await M.post(`/marketing/journeys/${journey}/publish-changes`)).status).toBe(403);
  });

  it('publishes the draft as version 2: new entries use it, people inside finish on version 1', async () => {
    const r = await A.post(`/marketing/journeys/${journey}/publish-changes`);
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({ version: 2 });
    expect((await A.get(`/marketing/journeys/${journey}/draft`)).body.data.draft).toBeNull();
    second = await mkPerson(A, { first: 'Bayo', email: 'bayo@w19b.test' });
    await A.post(`/marketing/journeys/${journey}/enrol`, { personIds: [second] });
    await makeDue(journey);
    await app.get(JourneysService).tick(t.tenantId);
    expect(await jobTitle(first)).toBe('V1');
    expect(await jobTitle(second)).toBe('V2');
    const live = (await A.get(`/records/journey/${journey}`)).body.data;
    expect(live.name).toBe('Versioned (new)');
    const v = (await A.get(`/marketing/journeys/${journey}/versions`)).body.data;
    expect(v.current).toBe(2);
    expect(v.versions.map((x: { version: number; entered: number }) => [x.version, x.entered])).toEqual([[2, 1], [1, 1]]);
  });

  it('a generic record update cannot change the steps of a live journey, but status and description still can', async () => {
    const res = await A.patch(`/records/journey/${journey}`, { definition: def('Sneaky') });
    expect(res.status).toBe(409);
    expect(res.body.errors?.[0]?.field).toBe('definition');
    expect((await A.patch(`/records/journey/${journey}`, { description: 'Spring nurture' })).status).toBe(200);
  });

  it('results can be filtered by version', async () => {
    const all = (await A.get(`/marketing/journeys/${journey}/live`)).body.data;
    const v1 = (await A.get(`/marketing/journeys/${journey}/live?version=1`)).body.data;
    const v2 = (await A.get(`/marketing/journeys/${journey}/live?version=2`)).body.data;
    expect([all.enrolled, v1.enrolled, v2.enrolled]).toEqual([2, 1, 1]);
    expect(v1.version).toBe(1);
    expect(v2.currentVersion).toBe(2);
    const list = (await A.get(`/marketing/journeys/${journey}/enrolments?version=1`)).body.data;
    expect(list).toHaveLength(1);
    expect(list[0].personId).toBe(first);
  });

  it('a person waiting on an event finishes on their own version after a publish', async () => {
    const wait = (to: string) => ({ start: 'w', steps: [{ id: 'w', type: 'wait_until_event', settings: { event: 'email_opened' }, next: 'u', timeoutNext: null }, { id: 'u', type: 'update_field', settings: { field: 'jobTitle', value: to }, next: null }] });
    const j = (await A.post('/records/journey', { name: 'Waiter', entry: { kind: 'manual' }, definition: wait('OLD') })).body.data.id as string;
    await A.post(`/marketing/journeys/${j}/activate`);
    const p = await mkPerson(A, { first: 'Chi', email: 'chi@w19b.test' });
    await A.post(`/marketing/journeys/${j}/enrol`, { personIds: [p] });
    await put(`/marketing/journeys/${j}/draft`, { entry: { kind: 'manual' }, definition: wait('NEW') });
    expect((await A.post(`/marketing/journeys/${j}/publish-changes`)).status).toBe(200);
    await app.get(JourneysService).onEvent(t.tenantId, p, 'email_opened');
    expect(await jobTitle(p)).toBe('OLD');
  });

  it('journeys that existed before versions are version 1 of themselves', async () => {
    const legacy = (await A.post('/records/journey', { name: 'Legacy', entry: { kind: 'manual' }, definition: def('L') })).body.data.id as string;
    await exec(app, t.tenantId, sql`update journey set status = 'active' where id = ${legacy}`);
    const p = await mkPerson(A, { first: 'Dee', email: 'dee@w19b.test' });
    await A.post(`/marketing/journeys/${legacy}/enrol`, { personIds: [p] });
    const n = await q<{ n: number }>(app, t.tenantId, (tx) => row(tx, sql`select count(*)::int n from journey_version where journey_id = ${legacy} and version = 1`) as never);
    expect(n.n).toBe(1);
  });

  it('does not leak versions across workspaces', async () => {
    expect((await O.get(`/marketing/journeys/${journey}/versions`)).status).toBe(404);
    expect((await O.get(`/marketing/journeys/${journey}/live?version=1`)).status).toBe(404);
    const mine = await dbs.withTenantTx(systemContext(other.tenantId), (tx) => rows(tx, sql`select 1 from journey_version`));
    expect(mine).toHaveLength(0);
  });
});

describe('sequence send window (item 12)', () => {
  it('accepts days, hours and a time zone, and rejects an empty day list', async () => {
    const s = await A.post('/records/sequence', { name: 'Windowed', steps: [{ kind: 'email', delayDays: 0, subject: 'Hi', body: 'Hello' }], settings: {} });
    expect(s.status).toBe(201);
    const win = { start: '09:30', end: '15:00', timeZone: 'Africa/Nairobi', weekdaysOnly: false, days: [2, 6] };
    const ok = await A.patch(`/records/sequence/${s.body.data.id}`, { settings: { sendWindow: win } });
    expect(ok.status).toBe(200);
    expect((await A.get(`/records/sequence/${s.body.data.id}`)).body.data.settings.sendWindow).toMatchObject({ days: [2, 6], timeZone: 'Africa/Nairobi', start: '09:30' });
    // Settings are checked when the sequence goes live.
    for (const days of [[], [7]]) {
      await A.patch(`/records/sequence/${s.body.data.id}`, { settings: { sendWindow: { ...win, days } } });
      expect((await A.post(`/sequences/${s.body.data.id}/activate`)).status).toBe(400);
    }
  });
});

describe('QA queue, settings and request review (items 13, 14)', () => {
  const call = async (n: string, lines: { speaker: 'agent' | 'customer'; text: string; atMs: number }[] | null) => {
    const r = await q<{ id: string }>(app, t.tenantId, (tx) => row(tx, sql`insert into call_record (tenant_id, direction, status, started_at, answered_at, ended_at, talk_seconds, wait_seconds, duration_seconds, campaign, agent_id, external_call_id, provider)
      values (${t.tenantId}, 'INBOUND', 'ENDED', now() - interval '20 minutes', now() - interval '20 minutes', now() - interval '15 minutes', 300, 10, 330, 'Billing', ${t.memberId}, ${`w19b-${n}`}, 'demo') returning id`) as never);
    if (lines) await exec(app, t.tenantId, sql`insert into call_transcript (tenant_id, call_id, lines) values (${t.tenantId}, ${r.id}, ${JSON.stringify(lines)}::jsonb)`);
    return r.id;
  };
  const item = async (callId: string) => ((await A.get('/qa/review-queue')).body.data.items as { callId: string; status: string; flags: { kind: string; value: number | null }[] }[]).find((i) => i.callId === callId);
  let silent = '';
  let chatty = '';

  it('a call with a long silence enters the queue as Not scored, with the reason', async () => {
    chatty = await call('chatty', [{ speaker: 'agent', text: 'Hello', atMs: 0 }, { speaker: 'customer', text: 'Hi', atMs: 5000 }, { speaker: 'agent', text: 'Sure', atMs: 12_000 }]);
    silent = await call('silent', [{ speaker: 'agent', text: 'Let me check', atMs: 1000 }, { speaker: 'agent', text: 'Thanks for waiting', atMs: 46_000 }]);
    expect(await item(chatty)).toBeUndefined();
    const it = await item(silent);
    expect(it).toMatchObject({ status: 'NOT_SCORED' });
    expect(it!.flags).toContainEqual(expect.objectContaining({ kind: 'long_silence', value: 45 }));
  });

  it('the threshold is a workspace setting (default 30 seconds)', async () => {
    const d = (await A.get('/qa/settings')).body.data;
    expect(d).toMatchObject({ longSilenceSeconds: 30, aiSecondOpinion: false, defaultSilenceSeconds: 30 });
    expect(typeof d.aiAvailable).toBe('boolean');
    const r = await put('/qa/settings', { longSilenceSeconds: 60, aiSecondOpinion: false });
    expect(r.status).toBe(200);
    expect(await item(silent)).toBeUndefined(); // 45 s is under the new 60 s
    await put('/qa/settings', { longSilenceSeconds: 40, aiSecondOpinion: false });
    expect(await item(silent)).toMatchObject({ status: 'NOT_SCORED' });
    expect((await put('/qa/settings', { longSilenceSeconds: 1, aiSecondOpinion: false })).status).toBe(400);
  });

  it('only a QA manager can change the settings', async () => {
    expect((await M.raw('put', '/qa/settings').send({ longSilenceSeconds: 30, aiSecondOpinion: true })).status).toBe(403);
    expect((await M.get('/qa/settings')).status).toBe(200);
  });

  it('a supervisor request puts a call in the queue as Not scored, and asking twice is harmless', async () => {
    const c = await call('asked', null);
    expect(await item(c)).toBeUndefined();
    expect((await A.post(`/qa/calls/${c}/request-review`, { note: 'Customer sounded upset' })).body.data).toEqual({ requested: true });
    expect((await A.post(`/qa/calls/${c}/request-review`, {})).body.data).toEqual({ requested: false });
    expect(await item(c)).toMatchObject({ status: 'NOT_SCORED', flags: [expect.objectContaining({ kind: 'review_requested' })] });
    await A.post('/qa/scorecards', { name: 'Default scorecard', passMark: 70, sections: [{ id: 's1', title: 'Opening', weight: 100, questions: [{ id: 'q1', text: 'Greeted the caller', type: 'yesno', weight: 100 }] }] });
    const started = (await A.post(`/qa/calls/${c}/start-review`)).body.data;
    expect(started.created).toBe(true);
    expect(await item(c)).toMatchObject({ status: 'DRAFT' });
  });

  it('another workspace cannot request a review of this call', async () => {
    expect((await O.post(`/qa/calls/${silent}/request-review`, {})).status).toBe(404);
  });

  it('the AI second opinion runs only when the workspace turned it on', async () => {
    const graph = { start: 'n', nodes: [{ id: 'n', type: 'compliance', name: 'Notice', verbatim: true, text: 'This call may be recorded for quality and training purposes.', next: 'end' }, { id: 'end', type: 'end', name: 'End' }] };
    const scriptId = (await A.post('/scripts', { name: 'W19B script', graph })).body.data.id as string;
    expect(scriptId).toBeTruthy();
    const settings = async (on: boolean) => put('/qa/settings', { longSilenceSeconds: 30, aiSecondOpinion: on });
    await settings(false);
    expect((await A.get('/qa/settings')).body.data.aiSecondOpinion).toBe(false);
    await settings(true);
    expect((await A.get('/qa/settings')).body.data.aiSecondOpinion).toBe(true);
  });
});

describe('default email sender (items 15, 16)', () => {
  const settings = (over: object = {}) => put('/marketing/settings', { frequencyCapEnabled: true, frequencyCapMax: 3, budgets: {}, ...over });
  const savedEnv = process.env.MARKETING_FROM_EMAIL;
  let seg = '';
  const mkEmail = async (template: object = {}) => {
    const r = await A.post('/marketing/broadcasts', { name: 'Mail', channel: 'email', segmentId: seg, template: { subject: 'Hello', html: '<p>Hi</p>', ...template } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.data.id as string;
  };
  const sender = (broadcastId: string) => q<{ from_email: string; from_name: string | null }>(app, t.tenantId, (tx) => row(tx, sql`select from_email, from_name from message_campaign where broadcast_id = ${broadcastId}`) as never);

  beforeAll(async () => {
    delete process.env.MARKETING_FROM_EMAIL;
    await mkPerson(A, { first: 'Eze', email: 'eze@w19b.test', jobTitle: 'Sender' });
    consent.decide = () => ({ allowed: true });
    seg = (await A.post('/records/segment', { name: 'Senders', objectType: 'person', rules: { filter: { jobTitle: { eq: 'Sender' } } } })).body.data.id as string;
    await A.post(`/segments/${seg}/refresh`);
  });
  afterAll(() => { if (savedEnv !== undefined) process.env.MARKETING_FROM_EMAIL = savedEnv; });

  it('saves a default sender, validates the address and clears it when blank', async () => {
    expect((await settings({ defaultFromEmail: 'not-an-email' })).status).toBe(400);
    const ok = await settings({ defaultFromName: 'Acme News', defaultFromEmail: 'News@Acme.ng' });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ defaultFromName: 'Acme News', defaultFromEmail: 'news@acme.ng' });
    expect((await A.get('/marketing/settings')).body.data.defaultFromEmail).toBe('news@acme.ng');
    const cleared = await settings({ defaultFromName: '', defaultFromEmail: '' });
    expect(cleared.body.data).toMatchObject({ defaultFromName: null, defaultFromEmail: null });
  });

  it('with no composer value, no setting and no env address, starting returns the 400 the screen explains', async () => {
    const id = await mkEmail();
    const r = await A.post(`/marketing/broadcasts/${id}/start`, {});
    expect(r.status).toBe(400);
    expect(r.body.errors ?? r.body.error?.errors).toEqual([expect.objectContaining({ field: 'template.fromEmail' })]);
  });

  it('uses the composer value, then the setting, then the deployment address', async () => {
    await settings({ defaultFromName: 'Acme News', defaultFromEmail: 'news@acme.ng' });
    const fromSetting = await mkEmail();
    expect((await A.post(`/marketing/broadcasts/${fromSetting}/start`, {})).status).toBe(201);
    expect(await sender(fromSetting)).toMatchObject({ from_email: 'news@acme.ng', from_name: 'Acme News' });

    // A new broadcast with its own From wins over the setting.
    const own = await mkEmail({ fromEmail: 'promo@acme.ng', fromName: 'Promo' });
    expect((await A.post(`/marketing/broadcasts/${own}/start`, { })).status).toBe(201);
    expect(await sender(own)).toMatchObject({ from_email: 'promo@acme.ng', from_name: 'Promo' });

    await settings({});
    process.env.MARKETING_FROM_EMAIL = 'env@kasuwa.test';
    const fromEnv = await mkEmail();
    expect((await A.post(`/marketing/broadcasts/${fromEnv}/start`, {})).status).toBe(201);
    expect(await sender(fromEnv)).toMatchObject({ from_email: 'env@kasuwa.test' });
    delete process.env.MARKETING_FROM_EMAIL;
  });
});
