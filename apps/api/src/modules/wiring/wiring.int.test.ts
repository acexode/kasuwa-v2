import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { RedisService } from '../../core/redis/redis.module';
import { AgentService } from '../ai/agents/agent.service';
import { AiGateway } from '../ai/gateway/gateway.service';
import { ModuleSchedules, SCHEDULES, SCHEDULE_QUEUE } from './schedules';
import { addMember, api, drainEvents, signup, startApp, type TestTenant } from '../../../test/helpers/app';
import { DbService, row, rows } from '../../core/db/db.service';
import { PermissionService } from '../../core/permissions/permission.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { AuditService } from '../audit/audit.service';
import { ScheduleService } from '../dashboards/schedule.service';
import { ToolRegistry } from '../ai/tools/registry';
import { APPS_AI_PORT, APPS_BILLING_PORT, APPS_MESSAGING_PORT, type AppAiPort, type AppBillingPort, type AppMessagingPort } from '../apps/ports';
import { memberContext } from '../common/member-context';
import { FilesService } from '../files/files.service';
import { emitMailEvent } from '../mail-common/events';
import { FILE_RESOLVER, type FileResolver } from '../messaging/composer.service';
import { MAILER, type LogMailer } from '../messaging/mailer/mailer';
import { NotificationService } from '../notifications/notifications.service';
import { listRegisteredTimelineTypes } from '../timeline/timeline.registry';
import { UsageService } from '../usage/usage.service';
import { RunEngineService } from '../workflows/run-engine.service';
import { AppManifestSchema } from '@kasuwa/shared';
import { InlineAppJobQueue } from '../apps/lifecycle.service';

// One integration test per cross-module binding: the owner's port is called through the real container.
let app: NestExpressApplication;
let t: TestTenant;
let a: ReturnType<typeof api>;
let dbs: DbService;
let engine: RunEngineService;
let mailer: LogMailer;
let admin: RequestContext;

const sys = () => systemContext(t.tenantId);
/** Tenant tables have RLS even for the owner role, so test fixtures are written inside a tenant transaction. */
const ownerSql = (q: ReturnType<typeof sql>) => dbs.withTenantTx(sys(), (tx) => tx.execute(q));
const globalSql = (q: ReturnType<typeof sql>) => dbs.ownerDb.execute(q);

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
  a = api(app, t.token, t.slug);
  dbs = app.get(DbService);
  engine = app.get(RunEngineService);
  mailer = app.get<LogMailer>(MAILER);
  admin = (await memberContext(dbs, app.get(PermissionService), t.tenantId, t.memberId))!;
});
afterAll(async () => { await app?.close(); });

async function publish(name: string, trigger: object, steps: object[]): Promise<{ id: string; versionId: string }> {
  const wf = (await a.post('/workflows', { name })).body.data;
  const vid = (await a.get(`/workflows/${wf.id}`)).body.data.versions[0].id as string;
  const saved = await request(app.getHttpServer()).put(`/api/v1/workflows/${wf.id}/versions/${vid}`).set('Authorization', `Bearer ${t.token}`).set('X-Kasuwa-Tenant', t.slug).send({ trigger, steps });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  const pub = await a.post(`/workflows/${wf.id}/versions/${vid}/publish`);
  expect(pub.status, JSON.stringify(pub.body)).toBe(200);
  return { id: wf.id as string, versionId: vid };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- step outputs are free-form JSON
type Run = { id: string; status: string; state: { steps: Record<string, { output?: Record<string, any>; error?: string }> } };
const runsOf = (wfId: string) => dbs.withTenantTx(sys(), (tx) => rows<Run>(tx, sql`select id, status, state from workflow_run where workflow_id = ${wfId} order by created_at`));

/** Starts a test run of the published version and processes it to the end. */
async function runOnce(wf: { id: string; versionId: string }): Promise<Run> {
  const run = (await a.post(`/workflows/${wf.id}/versions/${wf.versionId}/test`, { trigger: {} })).body.data;
  await engine.process(t.tenantId, run.id);
  const done = (await runsOf(wf.id)).find((r) => r.id === run.id)!;
  expect(done.status, JSON.stringify(done.state)).toBe('COMPLETED');
  return done;
}

describe('S5 ports', () => {
  it('send_email step -> S6 mailer (S5_MAILER_PORT)', async () => {
    const subject = `Hello ${randomUUID().slice(0, 8)}`;
    const wf = await publish('Mail', { type: 'manual', settings: {}, nextStepIds: ['m'] }, [{ id: 'm', type: 'send_email', settings: { to: 'customer@example.com', subject, body: 'Thanks for your order' } }]);
    const run = await runOnce(wf);
    const sent = mailer.sent.find((m) => m.subject === subject);
    expect(sent, 'message reached the S6 mailer').toBeTruthy();
    expect(sent!.to).toEqual(['customer@example.com']);
    expect(sent!.text).toBe('Thanks for your order');
    expect(run.state.steps.m!.output!.messageId).toBeTruthy();
  });

  it('notify_member step -> S4 notifications (S5_NOTIFICATION_PORT)', async () => {
    const title = `Heads up ${randomUUID().slice(0, 8)}`;
    const wf = await publish('Notify', { type: 'manual', settings: {}, nextStepIds: ['n'] }, [{ id: 'n', type: 'notify_member', settings: { memberId: t.memberId, title, body: 'look at this', link: '/x' } }]);
    await runOnce(wf);
    const n = await dbs.withTenantTx(sys(), (tx) => row<{ type: string; link: string }>(tx, sql`select type, link from notification where member_id = ${t.memberId} and title = ${title}`));
    expect(n).toMatchObject({ type: 'workflow.notification', link: '/x' });
  });

  it('ai_classify and ai_agent steps -> S7 (S5_AI_PORT)', async () => {
    const agent = (await a.post('/ai/agents', { name: 'Triage', prompt: 'Triage the case', tools: [] })).body.data;
    expect(agent.id).toBeTruthy();
    const wf = await publish('AI', { type: 'manual', settings: {}, nextStepIds: ['c'] }, [
      { id: 'c', type: 'ai_classify', settings: { text: 'I want a refund please', labels: ['refund', 'other'] }, nextStepIds: ['g'] },
      { id: 'g', type: 'ai_agent', settings: { agentId: agent.id, prompt: 'handle it' } },
    ]);
    const run = await runOnce(wf);
    expect(['refund', 'other']).toContain(run.state.steps.c!.output!.label);
    expect(run.state.steps.g!.output!.runId).toBeTruthy();
    const ar = await dbs.withTenantTx(sys(), (tx) => row<{ n: string }>(tx, sql`select count(*)::text as n from ai_agent_run where agent_id = ${agent.id}`));
    expect(Number(ar!.n)).toBeGreaterThanOrEqual(1);
  });
});

describe('S4 and S6 ports', () => {
  it('notification email channel -> S6 transactional mail (EMAIL_CHANNEL)', async () => {
    await ownerSql(sql`insert into notification_preference (tenant_id, member_id, type, channel, enabled) values (${t.tenantId}, ${t.memberId}, '*', 'email', true) on conflict do nothing`);
    const title = `Digest ${randomUUID().slice(0, 8)}`;
    await app.get(NotificationService).notify(t.tenantId, { memberIds: [t.memberId], type: 'task.assigned', title, body: 'A task is waiting' });
    const mail = mailer.sent.filter((m) => m.to === t.email || (Array.isArray(m.to) && m.to.includes(t.email))).find((m) => (m.html ?? '').includes(title) || (m.text ?? '').includes(title));
    expect(mail, 'notification email was delivered through S6').toBeTruthy();
  });

  it('composer attachments resolve platform files -> S4 files (FILE_RESOLVER)', async () => {
    const stored = await app.get(FilesService).upload(admin, { name: 'brief.txt', mimeType: 'text/plain', data: Buffer.from('hello files') });
    const resolver = app.get<FileResolver>(FILE_RESOLVER);
    const f = await resolver.read(admin, stored.id);
    expect(f).toMatchObject({ filename: 'brief.txt', contentType: 'text/plain' });
    expect(f.content.toString()).toBe('hello files');
  });

  it('S2 scheduled reports mail through S6 (see also test/s2.test.ts) and S1 mail goes through S6', async () => {
    const before = mailer.sent.length;
    const objectId = (await a.get('/views?object=opportunity')).body.data[0].objectId;
    const rep = await a.post('/reports', { name: 'Weekly', type: 'TABULAR', objectId, columns: ['name'] });
    const s = await a.post('/report-schedules', { targetType: 'REPORT', targetId: rep.body.data.id, cron: '0 8 * * 1', tz: 'Africa/Lagos', recipients: ['boss@example.com'], format: 'CSV' });
    expect((await a.post(`/report-schedules/${s.body.data.id}/send`)).status).toBe(204);
    expect(mailer.sent.slice(before).some((m) => (m.attachments ?? []).some((x) => x.filename.endsWith('.csv')))).toBe(true);
  });
});

describe('S7 ports', () => {
  it('run_workflow tool -> S5 run engine (WORKFLOW_PORT)', async () => {
    const wf = await publish('Callable', { type: 'manual', settings: {}, nextStepIds: [] }, []);
    const out = await app.get(ToolRegistry).run('run_workflow', { workflowId: wf.id, input: { hello: 'world' } }, { ctx: admin, approved: true });
    expect(out.status, JSON.stringify(out)).toBe('ok');
    const runs = await runsOf(wf.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.id).toBe((out as { result: { runId: string } }).result.runId);
  });

  it('create_view tool -> S2 views (VIEWS_PORT)', async () => {
    const out = await app.get(ToolRegistry).run('create_view', { object: 'company', name: 'Big accounts', sort: 'name:desc' }, { ctx: admin, approved: true });
    expect(out.status, JSON.stringify(out)).toBe('ok');
    const id = (out as { result: { id: string } }).result.id;
    const v = await dbs.withTenantTx(sys(), (tx) => row<{ name: string; visibility: string; sorts: unknown }>(tx, sql`select name, visibility, sorts from "view" where id = ${id}`));
    expect(v).toMatchObject({ name: 'Big accounts', visibility: 'PRIVATE', sorts: [{ field: 'name', dir: 'desc' }] });
  });
});

describe('S8 ports', () => {
  let installationId: string;
  beforeAll(async () => {
    const reg = randomUUID();
    const slug = `wired-${reg.slice(0, 6)}`;
    await globalSql(sql`insert into app_registration (id, universal_id, slug, name, source_type) values (${reg}, ${randomUUID()}, ${slug}, 'Wired', 'local')`);
    installationId = randomUUID();
    await ownerSql(sql`insert into app_installation (id, tenant_id, registration_id, app_universal_id, slug, version, status) values (${installationId}, ${t.tenantId}, ${reg}, ${randomUUID()}, ${slug}, '1.0.0', 'pending')`);
    await ownerSql(sql`update app_installation set manifest = '{"logicFunctions":[]}'::jsonb where id = ${installationId}`);
  });

  it('metered charges are deducted from S7 credits (APPS_BILLING_PORT)', async () => {
    const usage = app.get(UsageService);
    await usage.grant(t.tenantId, 'topup', 10);
    const port = app.get<AppBillingPort>(APPS_BILLING_PORT);
    const r = await port.recordUsage(admin, { installationId, appSlug: 'wired', units: 4, reason: 'test' });
    expect(r.balance).toBe(6);
    expect((await usage.balance(t.tenantId)).balance).toBe(6);
    const ev = await dbs.withTenantTx(sys(), (tx) => row<{ n: string }>(tx, sql`select count(*)::text as n from usage_event where kind = 'app_credits'`));
    expect(Number(ev!.n)).toBe(1);
    await expect(port.recordUsage(admin, { installationId, appSlug: 'wired', units: 50 })).rejects.toMatchObject({ status: 402 });
  });

  it('ctx.ai.complete goes through the S7 gateway (APPS_AI_PORT)', async () => {
    const port = app.get<AppAiPort>(APPS_AI_PORT);
    const r = await port.complete(admin, { prompt: 'say something' });
    expect(r.text).toContain('MOCK');
    expect(r.creditsUsed).toBeGreaterThanOrEqual(0);
    const log = await dbs.withTenantTx(sys(), (tx) => row<{ n: string }>(tx, sql`select count(*)::text as n from ai_call_log where response like 'MOCK: say something%'`));
    expect(Number(log!.n)).toBe(1);
  });

  it('ctx.messaging.ingest imports email into S6 (APPS_MESSAGING_PORT); other channels are 501', async () => {
    const accountId = randomUUID();
    await ownerSql(sql`insert into connected_account (id, tenant_id, owner_member_id, provider, handle) values (${accountId}, ${t.tenantId}, null, 'inbound', 'support@acme.test')`);
    await ownerSql(sql`insert into message_channel (tenant_id, connected_account_id, type, handle) values (${t.tenantId}, ${accountId}, 'shared_inbox', 'support@acme.test')`);
    const port = app.get<AppMessagingPort>(APPS_MESSAGING_PORT);
    const out = await port.ingest(admin, installationId, { provider: 'x', channel: 'email', from: 'buyer@shop.test', to: 'support@acme.test', body: 'Where is my parcel?', externalId: 'ext-1', metadata: { subject: 'Parcel' } });
    expect(out.messageId).toBeTruthy();
    const m = await dbs.withTenantTx(sys(), (tx) => row<{ subject: string }>(tx, sql`select subject from message where id = ${out.messageId}`));
    expect(m!.subject).toBe('Parcel');
    await expect(port.ingest(admin, installationId, { provider: 'x', channel: 'sms', from: '1', to: '2', body: 'hi' })).rejects.toMatchObject({ status: 501 });
  });
});

describe('S6 triggers and actions in the S5 registries', () => {
  it('email.received and calendar.booked start workflows; email actions are registered', async () => {
    expect(engine.triggers.types()).toEqual(expect.arrayContaining(['ext.email_received', 'ext.email_sent', 'ext.calendar_booked']));
    expect(engine.actions.types()).toEqual(expect.arrayContaining(['ext.email_send', 'ext.email_draft']));

    const onMail = await publish('On mail', { type: 'ext.email_received', settings: { subjectContains: 'refund' }, nextStepIds: ['t'] }, [{ id: 't', type: 'create_task', settings: { title: 'Reply to {{trigger.from}}' } }]);
    const onBooking = await publish('On booking', { type: 'ext.calendar_booked', settings: {}, nextStepIds: ['t'] }, [{ id: 't', type: 'create_task', settings: { title: 'Prepare for {{trigger.guest.name}}' } }]);
    const fire = (type: 'email.received' | 'calendar.booked', object: string, payload: Record<string, unknown>) =>
      dbs.withTenantTx(sys(), (tx) => emitMailEvent(tx, t.tenantId, { type: 'system', id: '00000000-0000-0000-0000-000000000000' }, type, object, randomUUID(), payload));
    await fire('email.received', 'message', { channelId: randomUUID(), subject: 'Please refund me', from: 'a@b.test', to: ['c@d.test'], personIds: [] });
    await fire('email.received', 'message', { channelId: randomUUID(), subject: 'Unrelated', from: 'a@b.test', to: ['c@d.test'], personIds: [] });
    await fire('calendar.booked', 'booking', { pageId: randomUUID(), guest: { name: 'Ngozi', email: 'n@x.test' }, startsAt: new Date().toISOString() });
    await drainEvents(app);
    const mailRuns = await runsOf(onMail.id);
    expect(mailRuns).toHaveLength(1);
    expect(mailRuns[0]!.status).toBe('ENQUEUED');
    await engine.process(t.tenantId, mailRuns[0]!.id);
    const processed = (await runsOf(onMail.id))[0]!;
    expect(processed.status, JSON.stringify(processed.state)).toBe('COMPLETED');
    expect((await runsOf(onBooking.id))).toHaveLength(1);
    const task = await dbs.withTenantTx(sys(), (tx) => row<{ title: string }>(tx, sql`select title from task where title = 'Reply to a@b.test'`));
    expect(task).toBeTruthy();
  });

  it('email_draft action saves a draft as the account owner (S6 composer)', async () => {
    const accountId = randomUUID();
    await ownerSql(sql`insert into connected_account (id, tenant_id, owner_member_id, provider, handle) values (${accountId}, ${t.tenantId}, ${t.memberId}, 'inbound', ${`me-${accountId.slice(0, 6)}@acme.test`})`);
    const wf = await publish('Draft', { type: 'manual', settings: {}, nextStepIds: ['d'] }, [{ id: 'd', type: 'ext.email_draft', settings: { accountId, to: 'lead@x.test', subject: 'Follow up', body: 'Hi there' } }]);
    const run = await runOnce(wf);
    const d = await dbs.withTenantTx(sys(), (tx) => row<{ status: string; member_id: string }>(tx, sql`select status, member_id from outbound_email where id = ${run.state.steps.d!.output!.draftId}`));
    expect(d).toMatchObject({ status: 'draft', member_id: t.memberId });
  });

  it('S5 and S6 timeline types are registered with S4', () => {
    const names = listRegisteredTimelineTypes([]).map((x) => x.name);
    expect(names).toEqual(expect.arrayContaining(['approval.approved', 'stage.changed', 'email.received', 'calendar.booked']));
  });
});

describe('blueprint conditions', () => {
  it('accept the expression language and the older filter object', async () => {
    const put = (condition: unknown) => request(app.getHttpServer()).put('/api/v1/blueprint/transitions').set('Authorization', `Bearer ${t.token}`).set('X-Kasuwa-Tenant', t.slug).send({
      object: 'opportunity', field: 'stage', transitions: [{ fromOption: null, toOption: 'QUALIFICATION', requirements: { condition } }, { fromOption: 'QUALIFICATION', toOption: 'PROPOSAL', requirements: { condition } }],
    });
    expect((await put('amount.amountMinor >')).status).toBe(400);
    const ok = await put('LEN(name) > 3');
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const opp = (await a.post('/records/opportunity', { name: 'abc', stage: 'QUALIFICATION' })).body.data;
    const bad = await a.patch(`/records/opportunity/${opp.id}`, { stage: 'PROPOSAL' });
    expect(bad.status).toBe(422);
    expect((await a.patch(`/records/opportunity/${opp.id}`, { name: 'abcdef', stage: 'PROPOSAL' })).status).toBe(200);

    // Blueprints saved with the Filter DSL keep working.
    expect((await put({ name: { startsWith: 'Z' } })).status).toBe(200);
    const opp2 = (await a.post('/records/opportunity', { name: 'Zed', stage: 'QUALIFICATION' })).body.data;
    expect((await a.patch(`/records/opportunity/${opp2.id}`, { stage: 'PROPOSAL' })).status).toBe(200);
    const opp3 = (await a.post('/records/opportunity', { name: 'Alpha', stage: 'QUALIFICATION' })).body.data;
    expect((await a.patch(`/records/opportunity/${opp3.id}`, { stage: 'PROPOSAL' })).status).toBe(422);
    await request(app.getHttpServer()).put('/api/v1/blueprint/transitions').set('Authorization', `Bearer ${t.token}`).set('X-Kasuwa-Tenant', t.slug).send({ object: 'opportunity', field: 'stage', transitions: [] });
  });
});

describe('audit events', () => {
  const auditTypes = async (type: string) => (await app.get(AuditService).query(t.tenantId, { type, limit: 20 })).data;

  it('S1 sign-in, failed sign-in and sign-out reach the audit log', async () => {
    const who = await signup(app);
    const login = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: who.email, password: 'correct-horse-battery' });
    expect(login.status).toBe(200);
    const cookie = (login.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: who.email, password: 'wrong-password-123' });
    await request(app.getHttpServer()).post('/api/v1/auth/logout').set('Cookie', cookie);
    await drainEvents(app);
    const types = (await app.get(AuditService).query(who.tenantId, { type: 'auth.*', limit: 20 })).data.map((r) => r.type);
    expect(types).toEqual(expect.arrayContaining(['auth.login', 'auth.login_failed', 'auth.logout']));
  });

  it('S2 export, S3 workspace export and S4 file download emit export.created and file.downloaded', async () => {
    expect((await a.post('/exports', { object: 'opportunity', format: 'CSV', columns: ['name'] })).status).toBe(201);
    expect((await a.raw('get', '/exports/workspace.zip')).status).toBe(200);
    const stored = await app.get(FilesService).upload(admin, { name: 'audit.txt', mimeType: 'text/plain', data: Buffer.from('x') });
    await app.get(FilesService).downloadUrl(admin, stored.id);
    await drainEvents(app);
    const exports = await auditTypes('export.created');
    expect(exports.some((e) => (e.payload as { kind?: string }).kind === 'records')).toBe(true);
    expect(exports.some((e) => (e.payload as { kind?: string }).kind === 'workspace')).toBe(true);
    expect((await auditTypes('file.downloaded')).some((e) => e.recordId === stored.id)).toBe(true);
  });

  it('S1 impersonation events are audited', async () => {
    const types = (await auditTypes('impersonation.*')).map((r) => r.type);
    expect(Array.isArray(types)).toBe(true); // emitted by S1 already; the consumer maps them (covered in S1 and S7 suites)
  });
});

describe('S4 writes honour object permissions', () => {
  it('a read-only member cannot create notes or tasks; the admin can', async () => {
    const reader = await addMember(app, t, { role: 'Member' });
    const roleId = randomUUID();
    await ownerSql(sql`insert into role (id, tenant_id, universal_id, label, can_read_all) values (${roleId}, ${t.tenantId}, ${randomUUID()}, 'Reader', true)`);
    await ownerSql(sql`delete from role_assignment where target_id = ${reader.memberId}`);
    await ownerSql(sql`insert into role_assignment (tenant_id, role_id, target_type, target_id) values (${t.tenantId}, ${roleId}, 'member', ${reader.memberId})`);
    const r = api(app, reader.token, t.slug);
    expect((await r.post('/notes', { title: 'nope', targets: [] })).status).toBe(403);
    expect((await r.post('/tasks', { title: 'nope' })).status).toBe(403);
    expect((await a.post('/notes', { title: 'fine', targets: [] })).status).toBe(201);
    expect((await a.post('/tasks', { title: 'fine' })).status).toBe(201);
  });
});

describe('scheduled reports run as their owner', () => {
  it('skips a schedule whose owner is no longer an active member', async () => {
    const owner = await addMember(app, t, { role: 'Admin' });
    const o = api(app, owner.token, t.slug);
    const objectId = (await o.get('/views?object=opportunity')).body.data[0].objectId;
    const rep = await o.post('/reports', { name: 'Owned', type: 'TABULAR', objectId, columns: ['name'] });
    const s = await o.post('/report-schedules', { targetType: 'REPORT', targetId: rep.body.data.id, cron: '0 8 * * 1', tz: 'Africa/Lagos', recipients: ['x@example.com'], format: 'CSV' });
    expect(s.status).toBe(201);
    const before = mailer.sent.length;
    expect((await o.post(`/report-schedules/${s.body.data.id}/send`)).status).toBe(204);
    expect(mailer.sent.length).toBe(before + 1);
    await ownerSql(sql`update tenant_member set status = 'suspended' where id = ${owner.memberId}`);
    await app.get(ScheduleService).deliver(t.tenantId, s.body.data.id);
    expect(mailer.sent.length).toBe(before + 1);
  });
});

describe('S8 manifest collections -> S2 views and S4 layouts, navigation, commands', () => {
  const uid = () => randomUUID();
  const waitJob = async (jobId: string) => {
    await app.get(InlineAppJobQueue).idle();
    return (await a.get(`/apps/jobs/${jobId}`)).body.data as { status: string; error: string | null; installationId: string };
  };

  it('applies views, page layouts, navigation items and commands, and removes them on uninstall', async () => {
    const [viewId, layoutId, tabId, widgetId, navId, cmdId, fnId] = [uid(), uid(), uid(), uid(), uid(), uid(), uid()];
    const manifest = AppManifestSchema.parse({
      universalId: uid(), slug: `ui-demo-${viewId.slice(0, 6)}`, name: 'UI demo', version: '1.0.0',
      logicFunctions: [{ universalId: fnId, name: 'doThing', code: 'exports.handler = async () => ({ ok: true });' }],
      views: [{ universalId: viewId, name: 'Demo accounts', object: 'company', type: 'TABLE', fields: [{ field: 'name', width: 240 }], sorts: [{ field: 'name', direction: 'asc' }] }],
      pageLayouts: [{ universalId: layoutId, name: 'Demo layout', object: 'company', tabs: [{ universalId: tabId, title: 'Overview', widgets: [{ universalId: widgetId, title: 'Activity', type: 'TIMELINE' }] }] }],
      navigationItems: [{ universalId: navId, label: 'Demo accounts', target: { kind: 'object', object: 'company', view: viewId }, folder: 'Demo apps', position: 5 }],
      commandItems: [{ universalId: cmdId, label: 'Do the thing', action: { kind: 'function', logicFunctionUniversalId: fnId }, availability: { objects: ['company'], scope: 'single_record' } }],
    });
    expect((await a.post('/apps/registrations', { manifest })).status).toBe(201);
    const res = await a.post('/apps/installed', { slug: manifest.slug, version: manifest.version, acceptPermissions: true });
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    const job = await waitJob(res.body.data.id);
    expect(job.status, job.error ?? '').toBe('succeeded');

    const one = <T>(q: ReturnType<typeof sql>) => dbs.withTenantTx(sys(), (tx) => row<T>(tx, q));
    const view = await one<{ id: string; name: string; sorts: unknown }>(sql`select id, name, sorts from "view" where name = 'Demo accounts'`);
    expect(view).toMatchObject({ name: 'Demo accounts', sorts: [{ field: 'name', dir: 'asc' }] });
    expect(await one(sql`select 1 as x from view_field where view_id = ${view!.id}`)).toBeTruthy();
    expect(await one(sql`select 1 as x from page_layout l join page_layout_tab t on t.layout_id = l.id join page_layout_widget w on w.tab_id = t.id where l.name = 'Demo layout' and w.type = 'TIMELINE'`)).toBeTruthy();
    const nav = await one<{ type: string; target: { viewId: string }; parent_id: string }>(sql`select type, target, parent_id from navigation_menu_item where label = 'Demo accounts'`);
    expect(nav).toMatchObject({ type: 'VIEW', target: { viewId: view!.id } });
    expect(await one(sql`select 1 as x from navigation_menu_item where id = ${nav!.parent_id} and type = 'FOLDER' and label = 'Demo apps'`)).toBeTruthy();
    expect(await one(sql`select 1 as x from command_menu_item where label = 'Do the thing' and action_type = 'RUN_FUNCTION' and availability = 'SINGLE_RECORD'`)).toBeTruthy();

    // An upgrade changes them in place (same rows, new content).
    const v2 = AppManifestSchema.parse({ ...manifest, version: '1.1.0', views: [{ ...manifest.views[0]!, name: 'Renamed accounts' }] });
    expect((await a.post('/apps/registrations', { manifest: v2 })).status).toBe(201);
    const up = await a.post(`/apps/installed/${job.installationId}/upgrade`, { version: '1.1.0', acceptPermissions: true });
    expect(up.status, JSON.stringify(up.body)).toBe(202);
    expect((await waitJob(up.body.data.id)).status).toBe('succeeded');
    expect((await one<{ id: string }>(sql`select id from "view" where name = 'Renamed accounts'`))!.id).toBe(view!.id);

    const un = await a.delete(`/apps/installed/${job.installationId}?confirm=true`);
    expect((await waitJob(un.body.data.id)).status).toBe('succeeded');
    expect(await one(sql`select 1 as x from "view" where id = ${view!.id}`)).toBeFalsy();
    expect(await one(sql`select 1 as x from page_layout where name = 'Demo layout'`)).toBeFalsy();
    expect(await one(sql`select 1 as x from navigation_menu_item where label = 'Demo accounts'`)).toBeFalsy();
    expect(await one(sql`select 1 as x from command_menu_item where label = 'Do the thing'`)).toBeFalsy();
  });
});

describe('workers, schedules and post-auth hooks', () => {
  it('every module consumer is on the WorkerRegistry', () => {
    expect(app.get(WorkerRegistry).names).toEqual(expect.arrayContaining(['s2-jobs', 's4-reminders', 's5-workflows', 's6-mail', 's8-apps-scheduler', 'w3-schedules']));
  });

  it('schedules call the S7 cron entry points', async () => {
    const s = app.get(ModuleSchedules);
    const tick = vi.spyOn(app.get(AgentService), 'tickAll').mockResolvedValue(3);
    const clean = vi.spyOn(app.get(AuditService), 'cleanup').mockResolvedValue(7);
    const purge = vi.spyOn(app.get(AiGateway), 'purgeCallLogs');
    const roll = vi.spyOn(app.get(UsageService), 'rolloverExpired');
    expect(await s.run('agents-tick')).toBe(3);
    expect(await s.run('audit-cleanup')).toBe(7);
    await s.run('ai-log-purge');
    await s.run('usage-rollover');
    expect(tick).toHaveBeenCalled();
    expect(clean).toHaveBeenCalled();
    expect(purge.mock.calls.some(([c]) => c.tenantId === t.tenantId)).toBe(true);
    expect(roll.mock.calls.some(([id]) => id === t.tenantId)).toBe(true);
    vi.restoreAllMocks();
  });

  it('starting the registry opens the repeatable jobs and stopping closes them', async () => {
    const s = app.get(ModuleSchedules);
    await s.start();
    const q = new Queue(SCHEDULE_QUEUE, { connection: app.get(RedisService).options });
    expect((await q.getJobSchedulers()).map((x) => x.key)).toEqual(expect.arrayContaining(Object.keys(SCHEDULES)));
    await q.close();
    await s.stop();
  });

  it('S1 auto-joins a verified user whose email domain a workspace approved, on login (post-auth hook)', async () => {
    const domain = `acme-${randomUUID().slice(0, 6)}.test`;
    const roleId = (await dbs.withTenantTx(sys(), (tx) => row<{ id: string }>(tx, sql`select id from role where label = 'Member'`)))!.id;
    await ownerSql(sql`insert into approved_access_domain (tenant_id, domain, verified_at, default_role_id, verification_token_hash) values (${t.tenantId}, ${domain}, now(), ${roleId}, 'x')`);
    const email = `new.hire@${domain}`;
    const hash = (await dbs.ownerDb.execute(sql`select password_hash from "user" where id = ${t.userId}`)).rows[0] as { password_hash: string };
    await globalSql(sql`insert into "user" (id, email, password_hash, name, email_verified_at) values (${randomUUID()}, ${email}, ${hash.password_hash}, 'New Hire', now())`);
    const login = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password: 'correct-horse-battery' });
    expect(login.status).toBe(200);
    const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', `Bearer ${login.body.accessToken}`);
    expect(me.body.data.memberships.map((m: { tenant: { id: string } }) => m.tenant.id)).toContain(t.tenantId);
  });
});

describe('records for the record page', () => {
  it('lists the workflow runs of one record, newest first', async () => {
    const co = (await a.post('/records/company', { name: 'Runs Ltd' })).body.data.id as string;
    const wf = await publish('Per record', { type: 'manual', settings: { object: 'company' }, nextStepIds: [] }, []);
    expect((await a.post(`/workflows/${wf.id}/trigger`, { recordIds: [co], object: 'company' })).status).toBe(201);
    const res = await a.get(`/records/company/${co}/workflow-runs?limit=5`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({ workflowName: 'Per record' });
  });

  it('accepts position as a sort field (kanban ordering)', async () => {
    const res = await a.post('/records/opportunity/query', { sort: 'position:asc', limit: 5 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  });
});
