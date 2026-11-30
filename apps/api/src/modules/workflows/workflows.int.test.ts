import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMember, api, drainEvents, signup, startApp, type TestTenant } from '../../../test/helpers/app';
import { DbService, rows } from '../../core/db/db.service';
import { systemContext } from '../../core/request-context/request-context';
import { RunEngineService } from './run-engine.service';

// Integration: REST + records write path + engine against Postgres and Redis.
let app: NestExpressApplication;
let t: TestTenant;
let a: ReturnType<typeof api>;
let engine: RunEngineService;
let dbs: DbService;

const runsOf = (workflowId: string) => dbs.withTenantTx(systemContext(t.tenantId), (tx) => rows<{ id: string; status: string; state: { steps: Record<string, { output?: Record<string, unknown> }> } }>(tx, sql`select id, status, state from workflow_run where workflow_id = ${workflowId} order by created_at`));
const processAll = async (workflowId: string) => { for (const r of await runsOf(workflowId)) if (r.status === 'ENQUEUED') await engine.process(t.tenantId, r.id); return runsOf(workflowId); };

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
  a = api(app, t.token, t.slug);
  engine = app.get(RunEngineService);
  dbs = app.get(DbService);
});
afterAll(async () => { await app?.close(); });

async function publish(name: string, trigger: object, steps: object[]): Promise<string> {
  const wf = (await a.post('/workflows', { name })).body.data;
  const detail = (await a.get(`/workflows/${wf.id}`)).body.data;
  const vid = detail.versions[0].id;
  const saved = await request(app.getHttpServer()).put(`/api/v1/workflows/${wf.id}/versions/${vid}`).set('Authorization', `Bearer ${t.token}`).set('X-Kasuwa-Tenant', t.slug).send({ trigger, steps });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  const pub = await a.post(`/workflows/${wf.id}/versions/${vid}/publish`);
  expect(pub.status, JSON.stringify(pub.body)).toBe(200);
  return wf.id as string;
}

describe('stage gating (Blueprint) through the records API', () => {
  let oppId: string;
  let tr: { id: string }[];

  it('enforces transitions, requirements and checklist on PATCH (422) and lists valid next stages', async () => {
    const put = await request(app.getHttpServer()).put('/api/v1/blueprint/transitions').set('Authorization', `Bearer ${t.token}`).set('X-Kasuwa-Tenant', t.slug).send({
      object: 'opportunity', field: 'stage',
      transitions: [
        { fromOption: 'QUALIFICATION', toOption: 'PROPOSAL', requirements: { requiredFields: ['closeDate'], checklist: [{ id: 'c1', label: 'Pricing reviewed' }] } },
        { fromOption: 'PROPOSAL', toOption: 'WON', requirements: {} },
      ],
    });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    tr = put.body.data;
    oppId = (await a.post('/records/opportunity', { name: 'Big deal' })).body.data.id;

    // skipping a stage
    const skip = await a.patch(`/records/opportunity/${oppId}`, { stage: 'WON' });
    expect(skip.status).toBe(422);

    // valid next stage with what is missing
    const next = await a.get(`/records/opportunity/${oppId}/transitions?field=stage`);
    expect(next.body.data).toHaveLength(1);
    expect(next.body.data[0].transition.toOption).toBe('PROPOSAL');
    expect(next.body.data[0].missing.map((m: { kind: string }) => m.kind).sort()).toEqual(['checklist', 'field']);

    // unmet requirements
    const unmet = await a.patch(`/records/opportunity/${oppId}`, { stage: 'PROPOSAL' });
    expect(unmet.status).toBe(422);
    expect(JSON.stringify(unmet.body)).toContain('closeDate');

    // satisfy: tick checklist, supply the field in the same PATCH
    expect((await a.post(`/records/opportunity/${oppId}/transitions/${tr[0]!.id}/checklist`, { itemId: 'c1', done: true })).status).toBe(200);
    const ok = await a.patch(`/records/opportunity/${oppId}`, { stage: 'PROPOSAL', closeDate: '2026-12-01' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.data.stage).toBe('PROPOSAL');

    // ungated field writes are untouched; the spent checklist does not carry over
    expect((await a.patch(`/records/opportunity/${oppId}`, { name: 'Renamed' })).status).toBe(200);
    expect((await a.get(`/records/opportunity/${oppId}/transitions?field=stage`)).body.data.map((x: { transition: { toOption: string } }) => x.transition.toOption)).toEqual(['WON']);

    // timeline row for the stage move
    const tl = await dbs.withTenantTx(systemContext(t.tenantId), (tx) => rows<{ name: string }>(tx, sql`select name from timeline_activity where target_id = ${oppId} and name = 'stage.changed'`));
    expect(tl).toHaveLength(1);
  });

  it('applies the same gate to workflow actors', async () => {
    const o2 = (await a.post('/records/opportunity', { name: 'Second' })).body.data.id;
    const wf = await publish('Skip stage', { type: 'manual', settings: { object: 'opportunity' }, nextStepIds: ['s'] }, [{ id: 's', type: 'update_record', settings: { object: 'opportunity', id: o2, data: { stage: 'WON' } } }]);
    const detail = (await a.get(`/workflows/${wf}`)).body.data;
    const run = (await a.post(`/workflows/${wf}/versions/${detail.activeVersionId}/test`, { trigger: {} })).body.data;
    await engine.process(t.tenantId, run.id);
    const [r] = await runsOf(wf);
    expect(r!.status).toBe('FAILED');
  });
});

describe('workflow engine end to end', () => {
  it('runs a published record-created workflow, passing step outputs', async () => {
    const wf = await publish('On company', { type: 'record.created', settings: { object: 'company' }, nextStepIds: ['n'] }, [
      { id: 'n', type: 'create_record', settings: { object: 'note', data: { title: 'Welcome {{trigger.record.name}}' } } },
    ]);
    const company = (await a.post('/records/company', { name: 'Acme Ltd' })).body.data;
    await drainEvents(app);
    const runs = await processAll(wf);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.status, JSON.stringify(runs[0])).toBe('COMPLETED');
    const notes = await a.get('/records?x=1'.replace('?x=1', '/note'));
    expect(JSON.stringify(notes.body)).toContain('Welcome Acme Ltd');
    expect(company.id).toBeTruthy();
  });

  it('stops cross-workflow ping-pong through the causation chain', async () => {
    const co = (await a.post('/records/person', { name: { firstName: 'Loop', lastName: 'Person' } })).body.data.id;
    const mk = (n: string, set: string) => publish(n, { type: 'record.updated', settings: { object: 'person', fields: ['city'] }, nextStepIds: ['u'] }, [{ id: 'u', type: 'update_record', settings: { object: 'person', id: co, data: { city: set } } }]);
    const A = await mk('Ping', 'Pong');
    const B = await mk('Pong', 'Ping2');
    expect((await a.patch(`/records/person/${co}`, { city: 'Start' })).status).toBe(200);
    for (let i = 0; i < 6; i++) { await drainEvents(app); await processAll(A); await processAll(B); }
    const total = async () => (await runsOf(A)).length + (await runsOf(B)).length;
    // both start from the user's edit (A, B), each triggers the other once (B after A, A after B), and the
    // second hop is blocked by the cycle guard: 4 runs, and nothing more however long we keep draining
    expect(await total()).toBe(4);
    for (let i = 0; i < 3; i++) { await drainEvents(app); await processAll(A); await processAll(B); }
    expect(await total()).toBe(4);
  });

  it('delay waits, wake resumes; stop and retry endpoints work', async () => {
    const wf = await publish('Delayed', { type: 'manual', settings: {}, nextStepIds: ['d'] }, [
      { id: 'd', type: 'delay', settings: { durationMs: 1 }, nextStepIds: ['m'] },
      { id: 'm', type: 'send_email', settings: { to: 'x@y.z', subject: 'done' } },
    ]);
    const vid = (await a.get(`/workflows/${wf}`)).body.data.activeVersionId;
    const run = (await a.post(`/workflows/${wf}/versions/${vid}/test`, {})).body.data;
    await engine.process(t.tenantId, run.id);
    expect((await a.get(`/workflow-runs/${run.id}`)).body.data.status).toBe('WAITING');
    await new Promise((r) => setTimeout(r, 20));
    await engine.wakeDue();
    expect((await a.get(`/workflow-runs/${run.id}`)).body.data.status).toBe('COMPLETED');

    const run2 = (await a.post(`/workflows/${wf}/versions/${vid}/test`, {})).body.data;
    await engine.process(t.tenantId, run2.id);
    const stopped = await a.post(`/workflow-runs/${run2.id}/stop`);
    expect(stopped.body.data.status).toBe('STOPPED');
    expect((await a.post(`/workflow-runs/${run2.id}/retry`)).status).toBe(400);
  });

  it('versioning: publishing a new draft deactivates the previous active version', async () => {
    const wf = await publish('Versioned', { type: 'manual', settings: {}, nextStepIds: [] }, []);
    const d1 = (await a.get(`/workflows/${wf}`)).body.data;
    const v1 = d1.versions[0].id;
    const draft = (await a.post(`/workflows/${wf}/versions`, { fromVersionId: v1 })).body.data;
    expect(draft.status).toBe('DRAFT');
    expect((await a.post(`/workflows/${wf}/versions`, { fromVersionId: v1 })).status).toBe(409);
    expect((await a.post(`/workflows/${wf}/versions/${draft.id}/publish`)).status).toBe(200);
    const d2 = (await a.get(`/workflows/${wf}`)).body.data;
    expect(d2.versions.map((v: { status: string }) => v.status)).toEqual(['ACTIVE', 'DEACTIVATED']);
    expect(d2.activeVersionId).toBe(draft.id);
  });

  it('rejects publishing an invalid graph or unknown step type with 422', async () => {
    const wf = (await a.post('/workflows', { name: 'Bad' })).body.data;
    const vid = (await a.get(`/workflows/${wf.id}`)).body.data.versions[0].id;
    const put = (steps: object[]) => request(app.getHttpServer()).put(`/api/v1/workflows/${wf.id}/versions/${vid}`).set('Authorization', `Bearer ${t.token}`).set('X-Kasuwa-Tenant', t.slug).send({ trigger: { type: 'manual', nextStepIds: ['x'] }, steps });
    expect((await put([{ id: 'x', type: 'nonsense' }])).status).toBe(422); // not a built-in or ext.* type
    expect((await put([{ id: 'x', type: 'ext.unregistered' }])).status).toBe(200);
    const unknown = await a.post(`/workflows/${wf.id}/versions/${vid}/publish`);
    expect(unknown.status).toBe(422);
    expect(JSON.stringify(unknown.body)).toMatch(/Unknown step type/);
    expect((await put([{ id: 'x', type: 'delay', nextStepIds: ['x'] }])).status).toBe(200);
    const cyc = await a.post(`/workflows/${wf.id}/versions/${vid}/publish`);
    expect(cyc.status).toBe(422);
    expect(JSON.stringify(cyc.body)).toMatch(/cycle/);
  });
});

describe('approvals', () => {
  it('locks the record while pending, then approve unlocks and resumes the workflow', async () => {
    const approver = await addMember(app, t, { role: 'Admin' });
    const ap = api(app, approver.token, t.slug);
    const proc = (await a.post('/approval-processes', { object: 'company', name: 'Big accounts', steps: [{ id: 's1', approvers: [{ type: 'user', id: approver.userId }], mode: 'any', order: 'parallel' }] })).body.data;
    const co = (await a.post('/records/company', { name: 'Needs approval' })).body.data.id;

    // a workflow with an approval step
    const wf = await publish('Approve then note', { type: 'manual', settings: {}, nextStepIds: ['ap'] }, [
      { id: 'ap', type: 'approval', settings: { object: 'company', recordId: co, processId: proc.id }, nextStepIds: ['n'] },
      { id: 'n', type: 'create_record', settings: { object: 'note', data: { title: 'Approved: {{steps.ap.output.decision}}' } } },
    ]);
    const vid = (await a.get(`/workflows/${wf}`)).body.data.activeVersionId;
    const run = (await a.post(`/workflows/${wf}/versions/${vid}/test`, {})).body.data;
    await engine.process(t.tenantId, run.id);
    const st = (await a.get(`/workflow-runs/${run.id}`)).body.data;
    expect(st.status, JSON.stringify(st)).toBe('WAITING');

    // locked
    expect((await a.patch(`/records/company/${co}`, { name: 'Edit while pending' })).status).toBe(422);
    // second submit is refused
    expect((await a.post(`/records/company/${co}/submit-approval`, { processId: proc.id })).status).toBe(409);
    // the requester cannot approve; the approver sees it in the inbox
    const inbox = (await ap.get('/approvals/inbox')).body.data;
    expect(inbox).toHaveLength(1);
    expect((await a.post(`/approvals/${inbox[0].id}/approve`, {})).status).toBe(403);
    expect((await ap.post(`/approvals/${inbox[0].id}/reject`, {})).status).toBe(422); // comment required
    expect((await ap.post(`/approvals/${inbox[0].id}/approve`, { comment: 'ok' })).status).toBe(200);

    expect((await a.patch(`/records/company/${co}`, { name: 'Edited after approval' })).status).toBe(200);
    expect((await a.get(`/workflow-runs/${run.id}`)).body.data.status).toBe('COMPLETED');
    expect(JSON.stringify((await a.get('/records/note')).body)).toContain('Approved: approved');
  });

  it('a gated transition that needs an approval is satisfied by an approved request once', async () => {
    const approver = await addMember(app, t, { role: 'Admin' });
    const ap = api(app, approver.token, t.slug);
    const proc = (await a.post('/approval-processes', { object: 'opportunity', name: 'Discount', steps: [{ id: 's1', approvers: [{ type: 'user', id: approver.userId }] }] })).body.data;
    await request(app.getHttpServer()).put('/api/v1/blueprint/transitions').set('Authorization', `Bearer ${t.token}`).set('X-Kasuwa-Tenant', t.slug).send({
      object: 'opportunity', field: 'stage', transitions: [{ fromOption: 'QUALIFICATION', toOption: 'NEGOTIATION', requirements: { approvalProcessId: proc.id } }],
    });
    const o = (await a.post('/records/opportunity', { name: 'Needs discount sign-off' })).body.data.id;
    expect((await a.patch(`/records/opportunity/${o}`, { stage: 'NEGOTIATION' })).status).toBe(422);
    await a.post(`/records/opportunity/${o}/submit-approval`, { processId: proc.id });
    const [item] = (await ap.get('/approvals/inbox')).body.data;
    await ap.post(`/approvals/${item.id}/approve`, { comment: 'fine' });
    expect((await a.patch(`/records/opportunity/${o}`, { stage: 'NEGOTIATION' })).status).toBe(200);
  });
});

describe('webhooks and logic functions', () => {
  it('creates a webhook (secret shown once), blocks private URLs, records a delivery for matching events and replays it', async () => {
    expect((await a.post('/webhooks', { url: 'http://127.0.0.1/x', eventPatterns: ['record.*'] })).status).toBe(400);
    const created = await a.post('/webhooks', { url: 'https://example.com/hook', eventPatterns: ['record.created'] });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.data.secret).toMatch(/^whsec_/);
    expect(JSON.stringify((await a.get('/webhooks')).body)).not.toContain('whsec_');
    await a.post('/records/company', { name: 'Hooked' });
    await drainEvents(app);
    const deliveries = (await a.get(`/webhooks/${created.body.data.id}/deliveries`)).body.data;
    expect(deliveries.length).toBeGreaterThanOrEqual(1);
    expect(deliveries[0].status).toBe('PENDING');
    const replay = await a.post(`/webhook-deliveries/${deliveries[0].id}/replay`);
    expect(replay.status).toBe(201);
    expect((await a.get(`/webhooks/${created.body.data.id}/deliveries`)).body.data.length).toBe(deliveries.length + 1);
  });

  it('runs a function with encrypted env via test, workflow call and the public HTTP route', async () => {
    const fn = await a.post('/logic-functions', {
      name: 'greet', code: 'console.log("hello"); return { msg: "hi " + (input.name ?? "x") + " " + ctx.env.GREETING };',
      triggers: { http: { path: 'greet' } }, env: [{ name: 'GREETING', value: 'there', isSecret: true }],
    });
    expect(fn.status, JSON.stringify(fn.body)).toBe(201);
    expect(JSON.stringify(fn.body)).not.toContain('there');
    const test = await a.post(`/logic-functions/${fn.body.data.id}/test`, { input: { name: 'Ada' } });
    expect(test.body.data).toMatchObject({ ok: true, value: { msg: 'hi Ada there' }, logs: ['hello'] });

    const wf = await publish('Call fn', { type: 'manual', settings: {}, nextStepIds: ['f'] }, [{ id: 'f', type: 'call_logic_function', settings: { name: 'greet', input: { name: 'Bola' } } }]);
    const vid = (await a.get(`/workflows/${wf}`)).body.data.activeVersionId;
    const run = (await a.post(`/workflows/${wf}/versions/${vid}/test`, {})).body.data;
    await engine.process(t.tenantId, run.id);
    const done = (await a.get(`/workflow-runs/${run.id}`)).body.data;
    expect(done.status).toBe('COMPLETED');
    expect(done.state.steps.f.output).toEqual({ msg: 'hi Bola there' });

    const pub = await request(app.getHttpServer()).post(`/api/v1/fn/${t.slug}/greet`).send({ name: 'Public' });
    expect(pub.status).toBe(200);
    expect(pub.body).toEqual({ msg: 'hi x there' }); // input is {method, query, body, headers}, so input.name is unset
    expect((await request(app.getHttpServer()).post(`/api/v1/fn/${t.slug}/missing`).send({})).status).toBe(404);
    expect((await a.get(`/logic-functions/${fn.body.data.id}/logs`)).body.data.length).toBeGreaterThanOrEqual(3);
  });

  it('inbound webhook trigger: secret required when configured', async () => {
    const wf = await publish('Inbound', { type: 'webhook', settings: { requireApiKey: true, secret: 's3cret' }, nextStepIds: ['n'] }, [{ id: 'n', type: 'create_record', settings: { object: 'note', data: { title: 'Got {{trigger.body.x}}' } } }]);
    const url = `/api/v1/hooks/workflows/${wf}`;
    expect((await request(app.getHttpServer()).post(url).set('X-Kasuwa-Tenant', t.slug).send({ x: 1 })).status).toBe(401);
    const ok = await request(app.getHttpServer()).post(url).set('X-Kasuwa-Tenant', t.slug).set('x-kasuwa-hook-secret', 's3cret').send({ x: 7 });
    expect(ok.status).toBe(202);
    expect(ok.body.data.started).toBe(1);
    const runs = await processAll(wf);
    expect(runs[0]!.status).toBe('COMPLETED');
  });
});

describe('tenant isolation of S5 routes', () => {
  it('another tenant cannot see or touch workflows, runs, webhooks or functions', async () => {
    const t2 = await signup(app);
    const b = api(app, t2.token, t2.slug);
    const wf = (await a.get('/workflows')).body.data[0];
    expect((await b.get(`/workflows/${wf.id}`)).status).toBe(404);
    expect((await b.get('/workflows')).body.data).toEqual([]);
    expect((await b.get('/webhooks')).body.data).toEqual([]);
    expect((await b.get('/logic-functions')).body.data).toEqual([]);
    const forged = await request(app.getHttpServer()).get(`/api/v1/workflows/${wf.id}`).set('Authorization', `Bearer ${t2.token}`).set('X-Kasuwa-Tenant', t.slug);
    expect(forged.status).toBe(403);
    // a member without the WORKFLOWS flag is refused
    const member = await addMember(app, t, { role: 'Member' });
    expect((await api(app, member.token, t.slug).get('/workflows')).status).toBe(403);
  });
});

describe('manual trigger from the command menu / selection bar', () => {
  it('starts one run per selected record with the record in the trigger, and stays tenant-isolated', async () => {
    const c1 = (await a.post('/records/company', { name: 'Run A' })).body.data.id as string;
    const c2 = (await a.post('/records/company', { name: 'Run B' })).body.data.id as string;
    const wf = await publish('Manual note', { type: 'manual', settings: { object: 'company' }, nextStepIds: ['n'] }, [{ id: 'n', type: 'create_record', settings: { object: 'note', data: { title: 'For {{trigger.recordId}}' } } }]);

    const res = await a.post(`/workflows/${wf}/trigger`, { recordIds: [c1, c2], object: 'company' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data).toHaveLength(2);
    const done = await processAll(wf);
    expect(done.map((r) => r.status)).toEqual(['COMPLETED', 'COMPLETED']);

    // no record ids: a single run (global command from the menu)
    expect((await a.post(`/workflows/${wf}/trigger`, { recordIds: [] })).body.data).toHaveLength(1);

    // another tenant cannot trigger it
    const t2 = await signup(app);
    const other = await api(app, t2.token, t2.slug).post(`/workflows/${wf}/trigger`, { recordIds: [c1], object: 'company' });
    expect(other.status).toBeGreaterThanOrEqual(400);
    expect(await runsOf(wf)).toHaveLength(3);
  });
});
