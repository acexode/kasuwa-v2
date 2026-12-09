import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService, rows } from '../../src/core/db/db.service';
import { RedisService } from '../../src/core/redis/redis.module';
import { systemContext } from '../../src/core/request-context/request-context';
import { AuditService } from '../../src/modules/audit/audit.service';
import { FakeTelephonyDriver } from '../../src/modules/telephony/drivers/fake.driver';
import { TELEPHONY_PORT, type TelephonyPort } from '../../src/modules/telephony/ports';
import { TELEPHONY_PROVIDERS, type ProviderEvent, type TelephonyProvider } from '../../src/modules/telephony/provider';
import { signWebhook } from '../../src/modules/telephony/webhook-signature';
import { RunEngineService } from '../../src/modules/workflows/run-engine.service';
import { addMember, api, drainEvents, rand, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let dbs: DbService;
let fake: FakeTelephonyDriver;
let a: TestTenant;
let b: TestTenant;
let A: ReturnType<typeof api>;
let B: ReturnType<typeof api>;
let M: ReturnType<typeof api>; // Member: no admin flags
let R: ReturnType<typeof api>; // second Admin (reviewer)
let member: { token: string; memberId: string };
let reviewer: { token: string; memberId: string };
let connId = '';
let secret = '';
let personId = '';
const tag = rand(3);
const NUMBER = '+2348031234567';
const sys = () => systemContext(a.tenantId);
const q = <T>(text: ReturnType<typeof sql>) => dbs.withTenantTx(sys(), (tx) => rows<T>(tx, text));
const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();
let seq = 0;
const ev = (e: Record<string, unknown>): ProviderEvent => ({ eventId: `ev-${tag}-${++seq}`, at: new Date().toISOString(), ...e }) as unknown as ProviderEvent;

const hook = (events: ProviderEvent[], opts: { tenantId?: string; connection?: string; secret?: string; sign?: boolean } = {}) => {
  const body = { events };
  const r = request(app.getHttpServer()).post(`/api/v1/telephony/webhooks/${opts.tenantId ?? a.tenantId}/${opts.connection ?? connId}`);
  if (opts.sign !== false) r.set('x-kasuwa-signature', signWebhook(opts.secret ?? secret, body));
  return r.send(body);
};
const callByExt = async (ext: string) => (await q<{ id: string; status: string; person_id: string | null; agent_id: string | null; duration_seconds: number | null; talk_seconds: number | null; wait_seconds: number | null; disposition_code: string | null; from_number: string | null; direction: string; recording_ref: string | null; retention_until: string | null }>(sql`select * from call_record where external_call_id = ${ext}`))[0]!;
const outboxTypes = async (type: string) => (await dbs.ownerPool.query('select payload from outbox_event where tenant_id = $1 and type = $2', [a.tenantId, type])).rows as { payload: Record<string, unknown> }[];

beforeAll(async () => {
  app = await startApp();
  dbs = app.get(DbService);
  fake = (app.get(TELEPHONY_PROVIDERS) as Map<string, TelephonyProvider>).get('fake') as FakeTelephonyDriver;
  a = await signup(app, 'CC Alpha');
  b = await signup(app, 'CC Bravo');
  A = api(app, a.token, a.slug);
  B = api(app, b.token, b.slug);
  member = await addMember(app, a, { role: 'Member' });
  reviewer = await addMember(app, a, { role: 'Admin' });
  M = api(app, member.token, a.slug);
  R = api(app, reviewer.token, a.slug);
  const c = await A.post('/telephony/connections', { provider: 'fake', name: 'Fake', isDefault: true, config: { consoleUrl: 'https://dial.example/console' } });
  expect(c.status).toBe(201);
  connId = c.body.data.id;
  secret = c.body.data.webhookSecret;
  const p = await A.post('/records/person', { name: { firstName: 'Ada', lastName: 'Obi' }, phones: { primaryPhoneNumber: '08031234567' }, programmeId: a.programmeId });
  expect(p.status).toBe(201);
  personId = p.body.data.id;
  expect((await A.raw('put', '/telephony/agents/fake/agent-1').send({ memberId: a.memberId })).status).toBe(200);
  expect((await A.raw('put', '/telephony/agents/fake/agent-2').send({ memberId: member.memberId })).status).toBe(200);
});

afterAll(async () => {
  await app?.close();
});

describe('connections and webhook security', () => {
  it('requires the telephony admin flag and never returns secrets after creation', async () => {
    expect((await M.get('/telephony/connections')).status).toBe(403);
    expect((await M.post('/telephony/connections', { provider: 'fake', name: 'x' })).status).toBe(403);
    const list = await A.get('/telephony/connections');
    expect(list.body.data).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain(secret);
    expect(list.body.data[0].webhookPath).toBe(`/api/v1/telephony/webhooks/${a.tenantId}/${connId}`);
    expect((await A.post('/telephony/connections', { provider: 'nope', name: 'x' })).status).toBe(400);
  });

  it('rejects unsigned, wrongly signed and misdirected webhooks with the same 401', async () => {
    const e = [ev({ kind: 'agent.state', externalAgentId: 'agent-1', state: 'AVAILABLE' })];
    expect((await hook(e, { sign: false })).status).toBe(401);
    expect((await hook(e, { secret: 'wrong-secret-wrong-secret' })).status).toBe(401);
    expect((await hook(e, { connection: '00000000-0000-4000-8000-000000000001' })).status).toBe(401);
    expect((await hook(e, { tenantId: b.tenantId })).status).toBe(401); // another tenant cannot use this connection
    expect((await hook(e, { tenantId: 'nonsense' })).status).toBe(401);
    expect((await hook([])).status).toBe(404); // valid signature, nothing recognisable
  });

  it('rotates the secret so the old one stops working', async () => {
    const old = secret;
    const r = await A.post(`/telephony/connections/${connId}/rotate-secret`);
    secret = r.body.data.webhookSecret;
    expect(secret).not.toBe(old);
    expect((await hook([ev({ kind: 'agent.state', externalAgentId: 'agent-9', state: 'OFFLINE' })], { secret: old })).status).toBe(401);
    expect((await hook([ev({ kind: 'agent.state', externalAgentId: 'agent-9', state: 'OFFLINE' })])).status).toBe(200);
  });
});

describe('call lifecycle, screen-pop and timeline', () => {
  it('records an inbound call end to end, links the contact by number, pops the agent and is idempotent', async () => {
    const redis = app.get(RedisService).duplicate();
    const pops: { memberId: string; data: { contact: { id: string; name: string } | null; resolvedInMs: number } }[] = [];
    redis.on('pmessage', (_p, _c, m) => {
      const j = JSON.parse(m);
      if (j.type === 'screen-pop') pops.push(j);
    });
    await redis.psubscribe('kasuwa:cc:*');

    const events: ProviderEvent[] = [
      ev({ kind: 'agent.state', externalAgentId: 'agent-1', state: 'AVAILABLE', at: ago(70) }),
      ev({ kind: 'call.ringing', externalCallId: 'ext-1', direction: 'INBOUND', from: '08031234567', to: '+2347000000001', campaign: 'support', at: ago(60) }),
      ev({ kind: 'call.answered', externalCallId: 'ext-1', externalAgentId: 'agent-1', at: ago(50) }),
      ev({ kind: 'call.ended', externalCallId: 'ext-1', externalAgentId: 'agent-1', at: ago(10) }),
    ];
    const res = await hook(events);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ processed: 4, duplicates: 0, failed: 0 });

    const c = await callByExt('ext-1');
    expect(c).toMatchObject({ status: 'ENDED', person_id: personId, agent_id: a.memberId, direction: 'INBOUND' });
    expect(c.wait_seconds).toBe(10);
    expect(c.duration_seconds).toBe(50);
    expect(c.talk_seconds).toBe(40);

    // Replay: nothing changes.
    expect((await hook(events)).body.data).toEqual({ processed: 0, duplicates: 4, failed: 0 });
    expect(await q(sql`select 1 from call_record where external_call_id = 'ext-1'`)).toHaveLength(1);

    await new Promise((r) => setTimeout(r, 300));
    await redis.quit();
    expect(pops.length).toBeGreaterThanOrEqual(1);
    expect(pops[0]).toMatchObject({ memberId: a.memberId, data: { contact: { id: personId, name: 'Ada Obi' } } });
    expect(pops[0]!.data.resolvedInMs).toBeLessThan(1500);

    // Timeline entries on the person and the call; outbox events for workflows and WFM.
    const names = (await q<{ name: string; target_object: string }>(sql`select name, target_object from timeline_activity where name = 'call.ended'`)).map((r) => r.target_object).sort();
    expect(names).toEqual(['call', 'person']);
    await drainEvents(app);
    expect((await outboxTypes('call.answered')).length).toBeGreaterThanOrEqual(1);
    const ended = (await outboxTypes('call.ended')).find((e) => e.payload.callId === c.id);
    expect(ended?.payload).toMatchObject({ direction: 'INBOUND', personId, durationSeconds: 50 });
  });

  it('screen-pop resolves the contact, recent interactions (max 5) and the programme script slot', async () => {
    const c = await callByExt('ext-1');
    const r = await A.get(`/telephony/calls/${c.id}/screen-pop`);
    expect(r.status).toBe(200);
    expect(r.body.data.contact).toMatchObject({ id: personId, name: 'Ada Obi' });
    expect(r.body.data.recentInteractions.length).toBeLessThanOrEqual(5);
    expect(r.body.data.openTickets).toEqual([]); // no ticket object yet
    expect(r.body.data.resolvedInMs).toBeLessThan(1500);
    expect(r.body.data.extras).toHaveProperty('script');
  });

  it('live streams take the token and tenant from the query (EventSource cannot set headers); other routes do not', async () => {
    await app.listen(0);
    const port = (app.getHttpServer().address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}/api/v1`;
    const auth = `access_token=${a.token}&tenant=${a.slug}`;
    const ctrl = new AbortController();
    try {
      const live = await fetch(`${base}/telephony/stream?${auth}`, { signal: ctrl.signal });
      expect(live.status).toBe(200);
      expect(live.headers.get('content-type')).toContain('text/event-stream');
      expect((await fetch(`${base}/telephony/stream?access_token=nonsense&tenant=${a.slug}`)).status).toBe(401);
      expect((await fetch(`${base}/telephony/stream?tenant=${a.slug}`)).status).toBe(401);
      // The wallboard stream is the same kind of route: past authentication, an unknown board is a 404.
      expect((await fetch(`${base}/wallboards/00000000-0000-4000-8000-000000000001/stream?${auth}`)).status).toBe(404);
      // A query token never works on an ordinary route.
      expect((await fetch(`${base}/records/person?${auth}`)).status).toBe(401);
    } finally {
      ctrl.abort();
    }
  });

  it("screen-pop carries how to say the caller's name", async () => {
    expect((await A.patch(`/records/person/${personId}`, { namePronunciation: 'AH-dah OH-bee' })).status).toBe(200);
    const c = await callByExt('ext-1');
    const r = await A.get(`/telephony/calls/${c.id}/screen-pop`);
    expect(r.body.data.contact.namePronunciation).toBe('AH-dah OH-bee');
  });

  it('marks an unanswered inbound call as missed and emits call.missed', async () => {
    await hook([
      ev({ kind: 'call.ringing', externalCallId: 'ext-2', direction: 'INBOUND', from: '+2348099999999', to: '+2347000000001', at: ago(40) }),
      ev({ kind: 'call.ended', externalCallId: 'ext-2', at: ago(30) }),
    ]);
    const c = await callByExt('ext-2');
    expect(c).toMatchObject({ status: 'MISSED', person_id: null, talk_seconds: 0 });
    await drainEvents(app);
    expect((await outboxTypes('call.missed')).some((e) => e.payload.callId === c.id)).toBe(true);
  });

  it('survives out-of-order delivery: a late answered event never reopens an ended call', async () => {
    await hook([ev({ kind: 'call.ended', externalCallId: 'ext-3', direction: 'OUTBOUND', from: '+2347000000001', to: NUMBER, at: ago(20) })]);
    await hook([ev({ kind: 'call.answered', externalCallId: 'ext-3', at: ago(25) })]);
    expect((await callByExt('ext-3')).status).toBe('ENDED');
  });

  it('asks the platform for numbers and direction when the event omits them', async () => {
    fake.details.set('ext-4', { direction: 'INBOUND', from: '+2348031234567', to: '+2347000000001' });
    await hook([ev({ kind: 'call.ringing', externalCallId: 'ext-4', at: ago(5) })]);
    expect(await callByExt('ext-4')).toMatchObject({ direction: 'INBOUND', person_id: personId, from_number: '+2348031234567' });
  });

  it('tracks agent state, ignores stale state events and publishes WFM events', async () => {
    await hook([ev({ kind: 'agent.state', externalAgentId: 'agent-1', state: 'ON_CALL', at: ago(5) })]);
    await hook([ev({ kind: 'agent.state', externalAgentId: 'agent-1', state: 'OFFLINE', at: ago(500) })]); // older than what we hold
    const agents = (await A.get('/telephony/agents')).body.data as { externalAgentId: string; state: string; memberId: string | null }[];
    expect(agents.find((x) => x.externalAgentId === 'agent-1')).toMatchObject({ state: 'ON_CALL', memberId: a.memberId });
    await drainEvents(app);
    expect((await outboxTypes('agent.state_changed')).some((e) => e.payload.state === 'ON_CALL' && e.payload.memberId === a.memberId)).toBe(true);
    expect((await A.get('/telephony/adherence')).body.data).toEqual({ configured: false, rows: [] });
  });

  it('serves call history by record and through TELEPHONY_PORT', async () => {
    const h = await A.get(`/telephony/history/person/${personId}`);
    expect(h.status).toBe(200);
    expect(h.body.data.length).toBeGreaterThanOrEqual(2);
    expect(h.body.data[0]).toHaveProperty('hasRecording');
    expect((await A.get(`/telephony/history/invoice/${personId}`)).status).toBe(400);
    const port = app.get<TelephonyPort>(TELEPHONY_PORT);
    const viaPort = await port.callHistory({ ...sys(), memberId: a.memberId }, { object: 'person', id: personId });
    expect(viaPort.map((x) => x.id).sort()).toEqual(h.body.data.map((x: { id: string }) => x.id).sort());
  });

  it('exposes the softphone launcher target', async () => {
    expect((await A.get('/telephony/console')).body.data).toEqual({ configured: true, url: 'https://dial.example/console', mode: 'link' });
    expect((await B.get('/telephony/console')).body.data).toEqual({ configured: false, url: null, mode: 'link' });
  });
});

describe('click-to-call', () => {
  it('normalises the number, rings the mapped agent, links the record and creates the call', async () => {
    const r = await A.post('/telephony/calls/click-to-call', { to: '0803 123 4567', personId });
    expect(r.status).toBe(201);
    const last = fake.dialled.at(-1)!;
    expect(last).toMatchObject({ to: NUMBER, externalAgentId: 'agent-1' });
    const c = await callByExt(r.body.data.externalCallId);
    expect(c).toMatchObject({ direction: 'OUTBOUND', status: 'RINGING', person_id: personId, agent_id: a.memberId });
    // Events from the platform now merge into that same row.
    await hook([ev({ kind: 'call.answered', externalCallId: r.body.data.externalCallId, at: ago(1) })]);
    expect((await callByExt(r.body.data.externalCallId)).status).toBe('ANSWERED');
    expect(await q(sql`select 1 from call_record where external_call_id = ${r.body.data.externalCallId}`)).toHaveLength(1);

    expect((await A.post(`/telephony/calls/${c.id}/hangup`)).status).toBe(200);
    expect(fake.hangups).toContain(r.body.data.externalCallId);
  });

  it('rejects bad numbers, a tenant with no connection, and enforces consent when required (the real consent service denies a DND number)', async () => {
    expect((await A.post('/telephony/calls/click-to-call', { to: 'call me' })).status).toBe(400);
    expect((await B.post('/telephony/calls/click-to-call', { to: NUMBER })).status).toBe(422);
    await A.patch(`/telephony/connections/${connId}`, { config: { consoleUrl: 'https://dial.example/console', enforceConsent: true } });
    const before = fake.dialled.length;
    await dbs.withTenantTx(sys(), (tx) => tx.execute(sql`insert into dnd_entry (tenant_id, e164, source) values (${a.tenantId}, ${NUMBER}, 'test')`));
    const denied = await A.post('/telephony/calls/click-to-call', { to: NUMBER });
    expect(denied.status).toBe(422);
    expect(denied.body.detail ?? denied.body.message ?? '').toMatch(/dnd/i);
    expect(fake.dialled.length).toBe(before);
    await dbs.withTenantTx(sys(), (tx) => tx.execute(sql`delete from dnd_entry where e164 = ${NUMBER}`));
    await A.patch(`/telephony/connections/${connId}`, { config: { consoleUrl: 'https://dial.example/console' } });
  });
});

describe('dispositions', () => {
  let treeId = '';
  const nodes = [
    { code: 'OUTCOME', label: 'Outcome' },
    { code: 'SALE', label: 'Sale', parentCode: 'OUTCOME', requiredFields: ['person.city'], mapping: [{ target: 'person', field: 'jobTitle', value: 'Customer' }], externalCode: 'SALE_X', category: 'positive', wrapupSeconds: 30 },
    { code: 'CALLBACK', label: 'Call back', parentCode: 'OUTCOME', callback: true, requiredFields: ['notes'] },
  ];

  it('needs DISPOSITION_EDIT to build trees and validates structure', async () => {
    expect((await M.post('/dispositions/trees', { name: 'x' })).status).toBe(403);
    const t = await A.post('/dispositions/trees', { name: 'Support outcomes' });
    expect(t.status).toBe(201);
    treeId = t.body.data.id;
    const dup = await A.raw('put', `/dispositions/trees/${treeId}/nodes`).send({ nodes: [{ code: 'A', label: 'A' }, { code: 'A', label: 'B' }] });
    expect(dup.status).toBe(422);
    const cycle = await A.raw('put', `/dispositions/trees/${treeId}/nodes`).send({ nodes: [{ code: 'A', label: 'A', parentCode: 'B' }, { code: 'B', label: 'B', parentCode: 'A' }] });
    expect(cycle.status).toBe(422);
    const ok = await A.raw('put', `/dispositions/trees/${treeId}/nodes`).send({ nodes });
    expect(ok.status).toBe(200);
    expect(ok.body.data.nodes[0].children.map((n: { code: string }) => n.code).sort()).toEqual(['CALLBACK', 'SALE']);
  });

  it('enforces required fields, writes the outcome back through the mapping and syncs the platform', async () => {
    const c = await callByExt('ext-1');
    const offered = await A.get(`/dispositions/calls/${c.id}`);
    expect(offered.body.data.tree.id).toBe(treeId);
    const missing = await A.post(`/dispositions/calls/${c.id}/record`, { code: 'SALE' });
    expect(missing.status).toBe(422);
    expect(JSON.stringify(missing.body)).toContain('person.city');
    expect((await A.post(`/dispositions/calls/${c.id}/record`, { code: 'NOPE' })).status).toBe(422);

    const ok = await A.post(`/dispositions/calls/${c.id}/record`, { code: 'SALE', notes: 'bought', fields: { 'person.city': 'Lagos' } });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ code: 'SALE', appliedTo: ['person'], providerSync: 'ok', wrapupSeconds: 30 });
    const person = (await A.get(`/records/person/${personId}`)).body.data;
    expect(person).toMatchObject({ city: 'Lagos', jobTitle: 'Customer' });
    expect(await callByExt('ext-1')).toMatchObject({ disposition_code: 'SALE' });
    expect(fake.dispositions.at(-1)).toMatchObject({ externalCallId: 'ext-1', code: 'SALE_X' });
    await drainEvents(app);
    expect((await outboxTypes('call.dispositioned')).some((e) => e.payload.callId === c.id && e.payload.category === 'positive')).toBe(true);
    expect(await q(sql`select 1 from timeline_activity where name = 'call.dispositioned' and target_object = 'person' and target_id = ${personId}`)).toHaveLength(1);
  });

  it('schedules a callback task and requires a time for callback dispositions', async () => {
    const c = await callByExt('ext-4');
    expect((await A.post(`/dispositions/calls/${c.id}/record`, { code: 'CALLBACK', notes: 'later' })).status).toBe(422);
    const when = new Date(Date.now() + 86_400_000).toISOString();
    const ok = await A.post(`/dispositions/calls/${c.id}/record`, { code: 'CALLBACK', notes: 'later', callbackAt: when });
    expect(ok.status).toBe(200);
    expect(ok.body.data.callbackTaskId).toBeTruthy();
    const task = await q<{ title: string; assignee_id: string }>(sql`select title, assignee_id from task where id = ${ok.body.data.callbackTaskId}`);
    expect(task[0]).toMatchObject({ title: expect.stringContaining('Call back'), assignee_id: a.memberId });
    expect(await q(sql`select 1 from task_target where task_id = ${ok.body.data.callbackTaskId} and target_object = 'person' and target_id = ${personId}`)).toHaveLength(1);
  });

  it('applies an outcome the platform reports, matching on the external code', async () => {
    await hook([ev({ kind: 'call.dispositioned', externalCallId: 'ext-2', dispositionCode: 'SALE_X', notes: 'from console' })]);
    expect(await callByExt('ext-2')).toMatchObject({ disposition_code: 'SALE' });
  });
});

describe('scripting', () => {
  const graph = (extraEnd = true) => ({
    start: 'hello',
    nodes: [
      { id: 'hello', type: 'say', text: 'Hello {{contact.firstName}} from {{account.name}}', next: 'legal' },
      { id: 'legal', type: 'compliance', text: 'This call is recorded.', next: 'q1' },
      { id: 'q1', type: 'question', text: 'Interested?', variable: 'interest', answerType: 'yesno', next: 'split' },
      { id: 'split', type: 'branch', variable: 'interest', cases: [{ equals: 'yes', next: 'form' }], default: 'bye' },
      { id: 'form', type: 'form', title: 'Details', fields: [{ object: 'person', field: 'city', label: 'City', required: true }], next: 'bye' },
      ...(extraEnd ? [{ id: 'bye', type: 'end', text: 'Thanks' }] : []),
    ],
  });
  let scriptId = '';
  let versionId = '';

  it('needs SCRIPT_PUBLISH to edit; refuses to publish a broken graph; publishes a good one', async () => {
    expect((await M.post('/scripts', { name: 'x' })).status).toBe(403);
    scriptId = (await A.post('/scripts', { name: 'Support script' })).body.data.id;
    const bad = await A.post(`/scripts/${scriptId}/versions`, { graph: graph(false) });
    expect(bad.status).toBe(201);
    const pub = await A.post(`/scripts/versions/${bad.body.data.id}/publish`);
    expect(pub.status).toBe(422);
    expect(JSON.stringify(pub.body)).toMatch(/missing node|No end node/);
    expect((await A.post(`/scripts/${scriptId}/versions`, { graph: { start: 'x', nodes: [{ id: 'x', type: 'bogus' }] } })).status).toBe(422);

    versionId = (await A.post(`/scripts/${scriptId}/versions`, { graph: graph() })).body.data.id;
    expect((await A.post(`/scripts/versions/${versionId}/publish`)).status).toBe(200);
    expect((await A.raw('put', `/scripts/versions/${versionId}`).send({ weight: 5 })).status).toBe(409); // published versions are frozen
    const detail = (await A.get(`/scripts/${scriptId}`)).body.data;
    expect(detail.versions.find((v: { id: string }) => v.id === versionId).status).toBe('PUBLISHED');
  });

  it('retires the live version of the same variant on publish and keeps other variants (A/B)', async () => {
    const v2 = (await A.post(`/scripts/${scriptId}/versions`, { graph: graph(), variant: 'A' })).body.data.id;
    await A.post(`/scripts/versions/${v2}/publish`);
    const v3 = (await A.post(`/scripts/${scriptId}/versions`, { graph: graph(), variant: 'B', weight: 100 })).body.data.id;
    await A.post(`/scripts/versions/${v3}/publish`);
    const vs = (await A.get(`/scripts/${scriptId}`)).body.data.versions as { id: string; status: string; variant: string }[];
    expect(vs.find((v) => v.id === versionId)!.status).toBe('ARCHIVED');
    expect(vs.filter((v) => v.status === 'PUBLISHED').map((v) => v.variant).sort()).toEqual(['A', 'B']);
  });

  it('resolves a script for a call, runs it with variables, gates compliance and writes form fields to the record', async () => {
    const c = await callByExt('ext-1');
    const resolved = (await A.get(`/scripts/for-call/${c.id}`)).body.data;
    expect(resolved).toMatchObject({ scriptId });
    expect((await A.get(`/telephony/calls/${c.id}/screen-pop`)).body.data.extras.script).toMatchObject({ scriptId });

    const start = await A.post('/scripts/runs', { callId: c.id });
    expect(start.status).toBe(201);
    const run = start.body.data;
    expect(run.node.renderedText).toBe('Hello Ada from ');
    const adv = (body: object) => A.post(`/scripts/runs/${run.runId}/advance`, body);

    expect((await adv({})).body.data.node.id).toBe('legal');
    const noAck = await adv({});
    expect(noAck.status).toBe(422);
    expect(JSON.stringify(noAck.body)).toContain('acknowledged');
    expect((await adv({ acknowledged: true })).body.data.node.id).toBe('q1');
    expect((await adv({})).status).toBe(422); // answer required
    const yes = await adv({ answer: 'Y' });
    expect(yes.body.data.node.id).toBe('form'); // branch resolved without agent input
    expect(yes.body.data.answers.interest).toBe('yes');
    expect((await adv({ fields: {} })).status).toBe(422); // required field
    const done = await adv({ fields: { 'person.city': 'Abuja' } });
    expect(done.body.data).toMatchObject({ completed: true, path: ['hello', 'legal', 'q1', 'form', 'bye'] });
    expect((await A.get(`/records/person/${personId}`)).body.data.city).toBe('Abuja');
    expect((await adv({})).status).toBe(409);

    // Reopening the panel resumes the same run.
    expect((await A.post('/scripts/runs', { callId: c.id, versionId: resolved.versionId })).body.data.runId).toBe(run.runId);
    const stats = (await A.get(`/scripts/${scriptId}/stats`)).body.data as { started: number; completed: number }[];
    expect(stats.reduce((n, s) => n + s.completed, 0)).toBe(1);
  });

  it('lets the unanswered branch default skip the form', async () => {
    const c = await callByExt('ext-3');
    const run = (await A.post('/scripts/runs', { callId: c.id })).body.data;
    const adv = (body: object) => A.post(`/scripts/runs/${run.runId}/advance`, body);
    await adv({});
    await adv({ acknowledged: true });
    const no = await adv({ answer: 'no' });
    expect(no.body.data).toMatchObject({ completed: true, node: { id: 'bye' } });
  });
});

describe('recordings', () => {
  let callId = '';

  it('stamps retention from the policy and plays the audio only with RECORDING_PLAYBACK, auditing each play', async () => {
    expect((await M.get('/telephony/recording-policies')).status).toBe(403);
    expect((await A.raw('put', '/telephony/recording-policies').send({ retentionDays: 30 })).status).toBe(200);
    fake.recordings.set('ext-5', Buffer.from('RIFF-fake-audio'));
    await hook([
      ev({ kind: 'call.ringing', externalCallId: 'ext-5', direction: 'INBOUND', from: NUMBER, to: '+2347000000001', at: ago(100) }),
      ev({ kind: 'call.answered', externalCallId: 'ext-5', externalAgentId: 'agent-1', at: ago(95) }),
      ev({ kind: 'call.ended', externalCallId: 'ext-5', recordingRef: 'ext-5.wav', at: ago(60) }),
    ]);
    const c = await callByExt('ext-5');
    callId = c.id;
    expect(c.recording_ref).toBe('ext-5.wav');
    const days = (new Date(c.retention_until!).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);

    const play = await A.get(`/telephony/calls/${callId}/recording`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (d: Buffer) => chunks.push(d));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(play.status).toBe(200);
    expect((play.body as Buffer).toString()).toBe('RIFF-fake-audio');
    expect(decodeURIComponent(play.headers['x-recording-watermark'] as string)).toContain(callId.slice(0, 8));
    const audit = await app.get(AuditService).query(a.tenantId, { type: 'recording.played', recordId: callId });
    expect(audit.data).toHaveLength(1);

    expect((await M.get(`/telephony/calls/${callId}/recording`)).status).toBe(403);
    expect((await B.get(`/telephony/calls/${callId}/recording`)).status).toBeGreaterThanOrEqual(403);
    expect((await A.get(`/telephony/calls/${(await callByExt('ext-2')).id}/recording`)).status).toBe(404); // no recording on that call
  });

  it('keeps held recordings through retention purge and purges the rest', async () => {
    await dbs.withTenantTx(sys(), (tx) => tx.execute(sql`update call_record set retention_until = now() - interval '1 day' where id = ${callId}`));
    expect((await M.post(`/telephony/calls/${callId}/legal-hold`, { hold: true })).status).toBe(403);
    expect((await A.post(`/telephony/calls/${callId}/legal-hold`, { hold: true, reason: 'litigation' })).status).toBe(200);
    expect((await A.post('/telephony/recordings/purge')).body.data.purged).toEqual([]);
    expect((await callByExt('ext-5')).recording_ref).toBe('ext-5.wav');

    await A.post(`/telephony/calls/${callId}/legal-hold`, { hold: false });
    // A programme-level hold in the policy also blocks the purge.
    expect((await A.raw('put', '/telephony/recording-policies').send({ retentionDays: 30, legalHold: true })).body.data.legalHold).toBe(true);
    expect((await A.post('/telephony/recordings/purge')).body.data.purged).toEqual([]);
    expect((await A.raw('put', '/telephony/recording-policies').send({ retentionDays: 30, legalHold: false })).body.data.legalHold).toBe(false);
    expect((await A.post('/telephony/recordings/purge')).body.data.purged).toEqual([callId]);
    expect((await callByExt('ext-5')).recording_ref).toBeNull();
    expect((await A.get(`/telephony/calls/${callId}/recording`)).status).toBe(404);
    const audit = await app.get(AuditService).query(a.tenantId, { type: 'recording.purged' });
    expect(audit.data.length).toBeGreaterThanOrEqual(1);
  });
});

describe('quality assurance', () => {
  const sections = [
    { id: 'open', title: 'Opening', weight: 1, questions: [{ id: 'greet', text: 'Greeted', weight: 1 }, { id: 'id', text: 'Verified identity', weight: 2, autoFail: true }] },
    { id: 'close', title: 'Closing', weight: 1, questions: [{ id: 'sum', text: 'Summarised', type: 'scale', max: 4 }] },
  ];
  let cardId = '';
  let agentCallId = '';

  it('guards scorecards with QA_MANAGE and validates the sections', async () => {
    expect((await M.post('/qa/scorecards', { name: 'x', sections })).status).toBe(403);
    expect((await A.post('/qa/scorecards', { name: 'x', sections: [] })).status).toBe(422);
    const r = await A.post('/qa/scorecards', { name: 'Service QA', sections, passMark: 70 });
    expect(r.status).toBe(201);
    cardId = r.body.data.id;
    await hook([
      ev({ kind: 'call.ringing', externalCallId: 'ext-6', direction: 'INBOUND', from: '+2348031112222', to: '+2347000000001', at: ago(300) }),
      ev({ kind: 'call.answered', externalCallId: 'ext-6', externalAgentId: 'agent-2', at: ago(290) }),
      ev({ kind: 'call.ended', externalCallId: 'ext-6', at: ago(200) }),
    ]);
    agentCallId = (await callByExt('ext-6')).id;
    expect((await callByExt('ext-6')).agent_id).toBe(member.memberId);
  });

  it('scores an evaluation, requires every question answered, and fails on an auto-fail question', async () => {
    const e = (await A.post('/qa/evaluations', { callId: agentCallId, scorecardId: cardId })).body.data;
    expect((await A.post(`/qa/evaluations/${e.id}/submit`)).status).toBe(422);
    expect((await A.patch(`/qa/evaluations/${e.id}`, { answers: { sum: 9 } })).status).toBe(422);
    expect((await A.patch(`/qa/evaluations/${e.id}`, { answers: { nope: true } })).status).toBe(422);
    await A.patch(`/qa/evaluations/${e.id}`, { answers: { greet: true, id: true, sum: 3 }, coachingNotes: 'Good opening' });
    const sub = await A.post(`/qa/evaluations/${e.id}/submit`);
    expect(sub.status).toBe(200);
    expect(sub.body.data).toMatchObject({ status: 'SUBMITTED', score: 87.5, passed: true, autoFailed: false });
    expect((await A.post(`/qa/evaluations/${e.id}/submit`)).status).toBe(409);

    const e2 = (await A.post('/qa/evaluations', { callId: agentCallId, scorecardId: cardId })).body.data;
    await A.patch(`/qa/evaluations/${e2.id}`, { answers: { greet: true, id: false, sum: 4 } });
    expect((await A.post(`/qa/evaluations/${e2.id}/submit`)).body.data).toMatchObject({ score: 0, passed: false, autoFailed: true });
    expect((await A.patch(`/qa/scorecards/${cardId}`, { sections: [sections[0]] })).status).toBe(409); // history is frozen
  });

  it('lets the evaluated agent see and dispute their own submitted evaluation; a different reviewer rules on it', async () => {
    const mine = (await M.get('/qa/evaluations?mine=true')).body.data as { id: string; status: string; score: number }[];
    expect(mine.length).toBeGreaterThanOrEqual(1);
    expect(mine.every((x) => x.status !== 'DRAFT')).toBe(true);
    const target = mine.find((x) => x.score === 87.5)!;
    expect((await M.post(`/qa/evaluations/${target.id}/dispute`, { reason: 'x' })).status).toBe(400);
    const d = await M.post(`/qa/evaluations/${target.id}/dispute`, { reason: 'I did verify the caller' });
    expect(d.status).toBe(201);
    expect((await M.post(`/qa/evaluations/${target.id}/dispute`, { reason: 'again please' })).status).toBe(409);
    expect((await M.get('/qa/disputes')).status).toBe(403);

    expect((await A.post(`/qa/disputes/${d.body.data.id}/resolve`, { decision: 'uphold', note: 'ok', adjustedScore: 95 })).status).toBe(403); // A evaluated it
    const ok = await R.post(`/qa/disputes/${d.body.data.id}/resolve`, { decision: 'uphold', note: 'Verified on the recording', adjustedScore: 95 });
    expect(ok.status).toBe(200);
    expect((await R.post(`/qa/disputes/${d.body.data.id}/resolve`, { decision: 'reject', note: 'again' })).status).toBe(409);
    const after = (await A.get(`/qa/evaluations/${target.id}`)).body.data;
    expect(after).toMatchObject({ status: 'RESOLVED', score: 95 });
    expect(after.disputes[0]).toMatchObject({ status: 'UPHELD', adjustedScore: 95 });
    await drainEvents(app);
    expect((await outboxTypes('qa.dispute_resolved')).length).toBe(1);
    // Another agent's evaluation is invisible to this member.
    const other = (await A.post('/qa/evaluations', { callId: (await callByExt('ext-1')).id, scorecardId: cardId })).body.data;
    expect((await M.get(`/qa/evaluations/${other.id}`)).status).toBe(404);
  });

  it('measures calibration variance across evaluators', async () => {
    const cal = await A.post('/qa/calibrations', { name: 'Week 1', scorecardId: cardId, callId: agentCallId, evaluatorIds: [a.memberId, reviewer.memberId] });
    expect(cal.status).toBe(201);
    expect((await A.post('/qa/calibrations', { name: 'solo', scorecardId: cardId, callId: agentCallId, evaluatorIds: [a.memberId, a.memberId] })).status).toBe(400);
    const evals = (await A.get(`/qa/calibrations/${cal.body.data.id}`)).body.data.evaluations as { id: string; evaluatorId: string }[];
    const mineE = evals.find((x) => x.evaluatorId === a.memberId)!;
    const theirs = evals.find((x) => x.evaluatorId === reviewer.memberId)!;
    await A.patch(`/qa/evaluations/${mineE.id}`, { answers: { greet: true, id: true, sum: 4 } });
    await A.post(`/qa/evaluations/${mineE.id}/submit`);
    await R.patch(`/qa/evaluations/${theirs.id}`, { answers: { greet: true, id: true, sum: 1 } });
    await R.post(`/qa/evaluations/${theirs.id}/submit`);
    const rep = (await A.get(`/qa/calibrations/${cal.body.data.id}`)).body.data;
    expect(rep.pending).toBe(0);
    expect(rep.report.evaluators).toBe(2);
    expect(rep.report.range).toBeGreaterThan(0);
    expect(rep.report.questions.find((x: { id: string }) => x.id === 'sum')).toMatchObject({ flagged: true });
    expect((await A.post(`/qa/calibrations/${cal.body.data.id}/close`)).status).toBe(200);
    expect((await A.post(`/qa/calibrations/${cal.body.data.id}/close`)).status).toBe(404);
  });

  it('samples eligible calls once per scorecard, repeatably for a seed', async () => {
    const rule = await A.post('/qa/sampling-rules', { name: 'All inbound', scorecardId: cardId, percent: 100, criteria: { direction: 'INBOUND', minDurationSeconds: 1 }, evaluatorId: a.memberId });
    expect(rule.status).toBe(201);
    const run = await A.post(`/qa/sampling-rules/${rule.body.data.id}/run`, { seed: 42 });
    expect(run.status).toBe(200);
    expect(run.body.data.created).toBe(run.body.data.eligible);
    // Calls already evaluated against this card (agentCallId, ext-1, ext-5) are not drawn again, and a second run finds nothing new.
    expect(run.body.data.callIds).not.toContain(agentCallId);
    expect((await A.post(`/qa/sampling-rules/${rule.body.data.id}/run`, { seed: 42 })).body.data.created).toBe(0);
    expect((await M.get('/qa/sampling-rules')).status).toBe(403);
  });

  it('drafts an AI evaluation from the transcript, marked as AI and editable by a human', async () => {
    expect((await A.post('/qa/evaluations/ai-score', { callId: agentCallId, scorecardId: cardId })).status).toBe(422); // no transcript yet
    const put = await A.raw('put', `/telephony/calls/${agentCallId}/transcript`).send({ lines: [{ speaker: 'agent', text: 'Good afternoon, how can I help?' }, { speaker: 'customer', text: 'My card is blocked.' }] });
    expect(put.status).toBe(200);
    const ai = await A.post('/qa/evaluations/ai-score', { callId: agentCallId, scorecardId: cardId });
    expect(ai.status).toBe(201);
    expect(ai.body.data).toMatchObject({ aiGenerated: true, status: 'DRAFT', evaluatorId: a.memberId });
    expect(ai.body.data.aiModel).toBeTruthy();
    const edited = await A.patch(`/qa/evaluations/${ai.body.data.id}`, { answers: { greet: true, id: true, sum: 2 } });
    expect(edited.status).toBe(200);
    expect(edited.body.data.aiGenerated).toBe(true);
    expect((await A.get(`/telephony/calls/${agentCallId}/transcript`)).body.data).toHaveLength(2);
  });
});

describe('wallboards and campaign control', () => {
  let stub: Server;
  let stubUrl = '';

  beforeAll(async () => {
    stub = createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      if (req.url?.startsWith('/v1/agents')) res.end(JSON.stringify({ items: [{ id: 'agent-1', display_name: 'Ada', status: 'on_call', campaign_id: 'support', current_call_id: 'x' }, { id: 'agent-7', display_name: 'Bayo', status: 'available' }] }));
      else if (req.url?.startsWith('/v1/calls/waiting')) res.end(JSON.stringify({ items: [{ call_id: 'w1', caller_id_number: '0803', waiting_seconds: 42 }] }));
      else {
        res.statusCode = 404;
        res.end('{}');
      }
    });
    await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
    stubUrl = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((r) => stub.close(r));
  });

  it('computes board figures from call records and agent state', async () => {
    expect((await M.post('/wallboards', { name: 'x' })).status).toBe(403);
    expect((await A.post('/wallboards', { name: 'x', source: 'nope' })).status).toBe(400);
    expect((await A.post('/wallboards', { name: 'x', widgets: ['bogus'] })).status).toBe(400);
    const w = await A.post('/wallboards', { name: 'Support floor', slaSeconds: 15 });
    expect(w.status).toBe(201);
    const s = (await A.get(`/wallboards/${w.body.data.id}/snapshot`)).body.data;
    expect(s.source).toBe('computed');
    expect(s.callsToday).toBeGreaterThanOrEqual(6);
    expect(s.answeredToday).toBeGreaterThanOrEqual(3);
    expect(s.abandonPercent).toBeGreaterThan(0); // ext-2 was missed
    expect(s.asaSeconds).toBeGreaterThanOrEqual(0);
    expect(s.ahtSeconds).toBeGreaterThan(0);
    expect(s.agents.total).toBeGreaterThanOrEqual(2);
    expect(s.agents.byState.ON_CALL).toBeGreaterThanOrEqual(1);
    expect(s.coverage.sla).toBe('computed');
    expect(s.board.name).toBe('Support floor');
    expect((await B.get(`/wallboards/${w.body.data.id}/snapshot`)).status).toBe(404);
  });

  it('streams a first snapshot over SSE', async () => {
    const w = (await A.post('/wallboards', { name: 'Stream board', refreshSeconds: 2 })).body.data;
    const text = await new Promise<string>((resolve, reject) => {
      const r = request(app.getHttpServer()).get(`/api/v1/wallboards/${w.id}/stream`).set('Authorization', `Bearer ${a.token}`).set('X-Kasuwa-Tenant', a.slug).buffer(false)
        .parse((res, cb) => {
          let buf = '';
          res.on('data', (d: Buffer) => {
            buf += d.toString();
            if (buf.includes('\n\n')) {
              resolve(buf);
              (res as unknown as { destroy: () => void }).destroy();
              cb(null, buf);
            }
          });
          res.on('error', reject);
        });
      r.end(() => undefined);
    });
    expect(text).toMatch(/^event: snapshot\ndata: /);
    expect(JSON.parse(text.split('data: ')[1]!.split('\n')[0]!).board.name).toBe('Stream board');
  });

  it('merges live dialler agents and queue into the board, and says so in coverage', async () => {
    const d = await A.post('/telephony/connections', { provider: 'dialler', name: 'Dialler', isDefault: true, config: { baseUrl: stubUrl, externalTenantId: 'tenant-alpha' }, secrets: { apiToken: 'tok' } });
    expect(d.status).toBe(201);
    const w = (await A.post('/wallboards', { name: 'Live', source: 'dialler' })).body.data;
    const s = (await A.get(`/wallboards/${w.id}/snapshot`)).body.data;
    expect(s).toMatchObject({ source: 'dialler', callsWaiting: 1, longestWaitSeconds: 42 });
    expect(s.agents.total).toBe(2);
    expect(s.agents.list.find((x: { externalAgentId: string }) => x.externalAgentId === 'agent-1')).toMatchObject({ state: 'ON_CALL', name: 'Ada' });
    expect(s.coverage).toMatchObject({ waiting: 'live', agents: 'live', aht: 'computed' });
    await A.delete(`/telephony/connections/${d.body.data.id}`);
    // Without a dialler connection the same board degrades to computed data instead of failing.
    const degraded = (await A.get(`/wallboards/${w.id}/snapshot`)).body.data;
    expect(degraded.coverage.live).toBe('unavailable');
  });

  it('starts, pauses and resumes campaigns through the provider SPI, as REST and as a workflow action', async () => {
    expect((await M.post('/telephony/campaigns/renewals/start')).status).toBe(403);
    expect((await A.post('/telephony/campaigns/renewals/explode')).status).toBe(400);
    expect((await A.post('/telephony/campaigns/renewals/start')).status).toBe(200);
    expect(fake.campaignActions.at(-1)).toEqual({ campaign: 'renewals', action: 'start' });
    const engine = app.get(RunEngineService);
    const action = engine.actions.get('ext.start_dialler_campaign')!;
    const out = await action.run({ campaign: 'winback', action: 'pause' }, { tenantId: a.tenantId, workflowId: 'wf-1', state: {} } as never);
    expect(out).toMatchObject({ kind: 'ok', output: { campaign: 'winback', action: 'pause' } });
    expect(fake.campaignActions.at(-1)).toEqual({ campaign: 'winback', action: 'pause' });
    expect(engine.triggers.get('ext.call_ended')).toBeDefined();
  });
});

describe('tenant isolation of the module data', () => {
  it('never shows another tenant calls, connections, scripts or boards', async () => {
    expect((await B.get('/telephony/connections')).body.data).toEqual([]);
    expect((await B.get('/scripts')).body.data).toEqual([]);
    expect((await B.get('/wallboards')).body.data).toEqual([]);
    expect((await B.get('/dispositions/trees')).body.data).toEqual([]);
    expect((await B.get('/qa/scorecards')).body.data).toEqual([]);
    const c = await callByExt('ext-1');
    expect((await B.get(`/telephony/history/person/${personId}`)).body.data).toEqual([]);
    expect((await B.get(`/records/call/${c.id}`)).status).toBe(404);
  });
});
