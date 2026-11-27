import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { uuidv7 } from '@kasuwa/shared';
import { DbService, row } from '../src/core/db/db.service';
import { OutboxService } from '../src/core/events/outbox.service';
import { systemContext } from '../src/core/request-context/request-context';
import { ApprovalsService } from '../src/modules/approvals/approvals.service';
import { ChatOpsEvents } from '../src/modules/chatops/chatops-events.service';
import { ChatOpsService } from '../src/modules/chatops/chatops.service';
import { LogProvider } from '../src/modules/chatops/providers';
import type { ChatHttp } from '../src/modules/chatops/types';
import { NotificationService } from '../src/modules/notifications/notifications.service';
import { addMember, api, drainEvents, signup, startApp, type TestTenant } from './helpers/app';

const SECRET = 'log-signing-secret-1';
let app: NestExpressApplication;
let admin: TestTenant;
let other: TestTenant;
let A: ReturnType<typeof api>;
let dbs: DbService;
let chat: ChatOpsService;
let installId: string;
const calls: { url: string; method: string; headers?: Record<string, string>; body?: string }[] = [];

const signed = (body: string, ts = String(Math.floor(Date.now() / 1000)), secret = SECRET) => ({ 'x-slack-request-timestamp': ts, 'x-slack-signature': `v0=${createHmac('sha256', secret).update(`v0:${ts}:${body}`).digest('hex')}`, 'content-type': 'application/x-www-form-urlencoded' });
const cmd = (text: string, user = 'U-ADMIN', team = 'T-LOG') => new URLSearchParams({ team_id: team, user_id: user, text, command: '/kasuwa' }).toString();
const post = (path: string, body: string, headers: Record<string, string>) => request(app.getHttpServer()).post(`/api/v1/chatops/${path}`).set(headers).send(body);
const sentTo = (userId: string) => LogProvider.sent.filter((m) => m.target.userId === userId);

beforeAll(async () => {
  app = await startApp();
  dbs = app.get(DbService);
  chat = app.get(ChatOpsService);
  // routing rows are global and survive between runs of this suite
  await dbs.ownerDb.execute(sql`delete from chatops_team_route where external_team_id in ('T-LOG', 'T-TEMP', 'T-SLACK', 'az-tenant-1')`);
  chat.http = (async (url, init) => { calls.push({ url, ...init }); return { status: 200, json: async () => (url.includes('oauth.v2.access') ? { ok: true, access_token: 'xoxb-secret-token', scope: 'chat:write', team: { id: 'T-SLACK', name: 'Acme Slack' } } : { ok: true, ts: '111.222', channel: 'C1' }) }; }) as ChatHttp;
  admin = await signup(app);
  other = await signup(app);
  A = api(app, admin.token, admin.slug);
  const r = await A.post('/chatops/installs', { provider: 'log', externalTeamId: 'T-LOG', teamName: 'Log workspace', defaultChannel: '#general', secrets: { signingSecret: SECRET } });
  installId = r.body.data.id;
});
beforeEach(() => {
  LogProvider.sent.length = 0;
  app.get(ChatOpsEvents).resetCache();
});
afterAll(async () => {
  await app.close();
});

describe('installs', () => {
  it('needs CHATOPS_MANAGE, keeps secrets encrypted and out of responses, and one workspace belongs to one tenant', async () => {
    const m = await addMember(app, admin, { role: 'Member', programmeIds: [admin.programmeId] });
    expect((await api(app, m.token, admin.slug).get('/chatops/installs')).status).toBe(403);
    const list = await A.get('/chatops/installs');
    expect(list.body.data).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain(SECRET);
    const stored = await dbs.withTenantTx(systemContext(admin.tenantId), (tx) => row<{ secrets_enc: string }>(tx, sql`select secrets_enc from chatops_install where id = ${installId}`));
    expect(stored!.secrets_enc.startsWith('v1.')).toBe(true);
    expect(stored!.secrets_enc).not.toContain(SECRET);
    const clash = await api(app, other.token, other.slug).post('/chatops/installs', { provider: 'log', externalTeamId: 'T-LOG', secrets: { signingSecret: 'another-secret-1' } });
    expect(clash.status).toBe(409);
    expect((await api(app, other.token, other.slug).get('/chatops/installs')).body.data).toEqual([]);
    expect((await api(app, other.token, other.slug).raw('delete', `/chatops/installs/${installId}`)).status).toBe(404);
  });

  it('validates manual installs', async () => {
    expect((await A.post('/chatops/installs', { provider: 'teams', externalTeamId: 'az-1', secrets: {} })).status).toBe(422);
    expect((await A.post('/chatops/installs', { provider: 'teams', externalTeamId: 'az-1', secrets: { webhookUrl: 'http://insecure.test/hook' } })).status).toBe(400);
  });
});

describe('inbound requests are authenticated by signature', () => {
  it('rejects unsigned, wrongly signed, stale and unknown-workspace requests', async () => {
    const body = cmd('help');
    expect((await post('log/commands', body, { 'content-type': 'application/x-www-form-urlencoded' })).status).toBe(401);
    expect((await post('log/commands', body, signed(body, undefined, 'wrong-secret-xx'))).status).toBe(401);
    expect((await post('log/commands', body, signed(body, String(Math.floor(Date.now() / 1000) - 3600)))).status).toBe(401);
    const stranger = cmd('help', 'U-ADMIN', 'T-UNKNOWN');
    expect((await post('log/commands', stranger, signed(stranger))).status).toBe(401);
    expect((await post('nope/commands', body, signed(body))).status).toBe(401);
    expect((await post('log/commands', 'garbage', signed('garbage'))).status).toBe(401);
    expect((await post('log/interactions', 'payload=%7B', signed('payload=%7B'))).status).toBe(401);
    expect((await post('log/commands', body, signed(body))).status).toBe(200);
  });
});

describe('/kasuwa commands', () => {
  it('unlinked users get a code, linking proves identity, and then commands run as that member', async () => {
    const first = await post('log/commands', cmd('task Call Ada'), signed(cmd('task Call Ada')));
    const code = /\*([0-9A-F]{8})\*/.exec(first.body.text)![1]!;
    expect((await A.post('/chatops/links/confirm', { code: 'WRONGCODE' })).status).toBe(422);
    expect((await api(app, other.token, other.slug).post('/chatops/links/confirm', { code })).status).toBe(422); // another tenant cannot use it
    expect((await A.post('/chatops/links/confirm', { code })).status).toBe(200);
    expect((await A.post('/chatops/links/confirm', { code })).status).toBe(422); // single use
    expect((await A.get('/chatops/links')).body.data).toHaveLength(1);

    const task = await post('log/commands', cmd('task Call Ada'), signed(cmd('task Call Ada')));
    expect(task.body.text).toBe('Created task "Call Ada".');
    const tasks = await A.get('/records/task');
    expect(tasks.body.data.find((t: { title: string }) => t.title === 'Call Ada').assigneeId).toBe(admin.memberId);

    await A.post('/records/company', { name: 'Acme Searchable Corp' });
    await drainEvents(app);
    const found = await post('log/commands', cmd('search acme'), signed(cmd('search acme')));
    expect(found.body.text).toContain('Acme Searchable Corp');
    expect((await post('log/commands', cmd('search'), signed(cmd('search')))).body.text).toContain('Tell me what to search for');
    expect((await post('log/commands', cmd('wat'), signed(cmd('wat')))).body.text).toContain('/kasuwa search');
    expect((await post('log/commands', cmd('reject 00000000-0000-4000-8000-000000000001'), signed(cmd('reject 00000000-0000-4000-8000-000000000001')))).body.text).toContain('reason');
  });

  it('a linked member without access does not gain it through chat', async () => {
    const m = await addMember(app, admin, { role: 'Member', programmeIds: [admin.programmeId] });
    const c = await post('log/commands', cmd('help', 'U-MEMBER'), signed(cmd('help', 'U-MEMBER')));
    expect(c.status).toBe(200);
    const code = /\*([0-9A-F]{8})\*/.exec((await post('log/commands', cmd('link', 'U-MEMBER'), signed(cmd('link', 'U-MEMBER')))).body.text)![1]!;
    await api(app, m.token, admin.slug).post('/chatops/links/confirm', { code });
    const approvals = await post('log/commands', cmd('approve 00000000-0000-4000-8000-000000000001', 'U-MEMBER'), signed(cmd('approve 00000000-0000-4000-8000-000000000001', 'U-MEMBER')));
    expect(approvals.body.text).toContain('That did not work');
  });
});

describe('notifications', () => {
  it('approval requests DM the approver with buttons; clicking approves as that person', async () => {
    const company = (await A.post('/records/company', { name: 'Needs Approval Inc' })).body.data.id as string;
    const proc = await A.post('/approval-processes', { id: uuidv7(), object: 'company', name: 'Company check', steps: [{ id: 's1', approvers: [{ type: 'user', id: admin.userId }] }] });
    const { requestId } = await app.get(ApprovalsService).submit(systemContext(admin.tenantId), { object: 'company', recordId: company, processId: proc.body.data.id });
    await drainEvents(app);
    const dm = sentTo('U-ADMIN').find((m) => m.msg.title.startsWith('Approval needed'));
    expect(dm).toBeTruthy();
    expect(dm!.msg.actions!.map((a) => a.id)).toEqual([`approve:${requestId}`, `reject:${requestId}`]);

    const payload = (action: string, user: string) => `payload=${encodeURIComponent(JSON.stringify({ type: 'block_actions', team: { id: 'T-LOG' }, user: { id: user }, actions: [{ action_id: action }], channel: { id: 'C1' }, message: { ts: '1.1' } }))}`;
    const intruder = payload(`approve:${requestId}`, 'U-NOBODY');
    const denied = await post('log/interactions', intruder, signed(intruder));
    expect(denied.body.text).toContain('do not know who you are');
    const bad = payload(`approve:${requestId}`, 'U-MEMBER');
    expect((await post('log/interactions', bad, signed(bad))).body.text).toContain('did not work'); // linked, but not an approver
    const ok = payload(`approve:${requestId}`, 'U-ADMIN');
    expect((await post('log/interactions', ok, signed(ok))).body.text).toContain('approved');
    const status = await dbs.withTenantTx(systemContext(admin.tenantId), (tx) => row<{ status: string }>(tx, sql`select status from approval_request where id = ${requestId}`));
    expect(status!.status).toBe('APPROVED');
    const again = await post('log/interactions', ok, signed(ok));
    expect(again.body.text).toContain('did not work');
    await A.raw('delete', `/approval-processes/${proc.body.data.id}`);
  });

  it('assignments DM the new owner (not self-assignments); SLA events go to routed channels once', async () => {
    const boss = await addMember(app, admin, { role: 'Admin', programmeIds: [admin.programmeId] });
    const opp = (await A.post('/records/opportunity', { name: 'Big deal' })).body.data.id as string;
    await drainEvents(app);
    LogProvider.sent.length = 0;
    await A.patch(`/records/opportunity/${opp}`, { ownerId: admin.memberId });
    await drainEvents(app);
    expect(sentTo('U-ADMIN')).toHaveLength(0); // admin assigned it to themselves
    await api(app, boss.token, admin.slug).patch(`/records/opportunity/${opp}`, { ownerId: admin.memberId });
    await A.patch(`/records/opportunity/${opp}`, { ownerId: boss.memberId });
    await api(app, boss.token, admin.slug).patch(`/records/opportunity/${opp}`, { ownerId: admin.memberId });
    await drainEvents(app);
    expect(sentTo('U-ADMIN').some((m) => m.msg.title.startsWith('Assigned to you'))).toBe(true);

    expect((await A.raw('put', `/chatops/installs/${installId}/routes`).send([{ eventType: 'sla.breached', channel: '#ops' }, { eventType: 'bad type!', channel: '#x' }])).status).toBe(400);
    expect((await A.raw('put', `/chatops/installs/${installId}/routes`).send([{ eventType: 'sla.breached', channel: '#ops' }])).status).toBe(200);
    const ev = { id: 'evt-sla-1', tenantId: admin.tenantId, type: 'sla.breached', object: 'ticket', recordId: uuidv7(), payload: { title: 'T-42' }, actor: { type: 'system' as const, id: '0' }, createdAt: new Date().toISOString() };
    LogProvider.sent.length = 0;
    await app.get(ChatOpsEvents).onSla(ev);
    await app.get(ChatOpsEvents).onSla(ev); // at-least-once delivery: the second is dropped
    const posted = LogProvider.sent.filter((m) => m.target.channel === '#ops');
    expect(posted).toHaveLength(1);
    expect(posted[0]!.msg.title).toBe('SLA breached: T-42');
    const log = (await A.get('/chatops/messages')).body.data;
    expect(log.some((m: { eventType: string; status: string }) => m.eventType === 'sla.breached' && m.status === 'sent')).toBe(true);
    void OutboxService;
  });

  it('mentions in notifications reach the linked member', async () => {
    LogProvider.sent.length = 0;
    await app.get(NotificationService).notify(admin.tenantId, { memberIds: [admin.memberId], type: 'mention', title: 'Bola mentioned you', body: 'in a comment', link: '/x/objects/company/1' });
    expect(await app.get(ChatOpsEvents).forwardMentions(admin.tenantId)).toBe(1);
    expect(sentTo('U-ADMIN').some((m) => m.msg.title === 'Bola mentioned you')).toBe(true);
    expect(await app.get(ChatOpsEvents).forwardMentions(admin.tenantId)).toBe(0); // watermark advanced
  });

  it('test messages work and revoked installs stop receiving and routing', async () => {
    expect((await A.post(`/chatops/installs/${installId}/test`)).status).toBe(200);
    expect(LogProvider.sent.some((m) => m.msg.title === 'Kasuwa is connected')).toBe(true);
    const make = await A.post('/chatops/installs', { provider: 'log', externalTeamId: 'T-TEMP', secrets: { signingSecret: 'temp-secret-12' } });
    const body = cmd('help', 'U1', 'T-TEMP');
    expect((await post('log/commands', body, signed(body, undefined, 'temp-secret-12'))).status).toBe(200);
    expect((await A.raw('delete', `/chatops/installs/${make.body.data.id}`)).status).toBe(204);
    expect((await post('log/commands', body, signed(body, undefined, 'temp-secret-12'))).status).toBe(401);
  });
});

describe('Slack and Teams drivers', () => {
  it('Slack OAuth install: signed state, token exchange, encrypted token, bot token used for posts', async () => {
    process.env.SLACK_CLIENT_ID = 'cid';
    process.env.SLACK_CLIENT_SECRET = 'csecret';
    const url = new URL((await A.get('/chatops/slack/install-url')).body.data.url);
    expect(url.searchParams.get('client_id')).toBe('cid');
    const state = url.searchParams.get('state')!;
    const cb = (code: string, st: string) => request(app.getHttpServer()).get('/api/v1/chatops/slack/callback').query({ code, state: st });
    expect((await cb('abc', 'forged.state')).status).toBe(401);
    expect((await cb('abc', `${state.split('.')[0]}.AAAA`)).status).toBe(401);
    const ok = await cb('abc', state);
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ provider: 'slack', externalTeamId: 'T-SLACK', teamName: 'Acme Slack' });
    expect(JSON.stringify(ok.body)).not.toContain('xoxb');
    const exchange = calls.find((c) => c.url.includes('oauth.v2.access'))!;
    expect(exchange.body).toContain('client_secret=csecret');
    const raw = await dbs.withTenantTx(systemContext(admin.tenantId), (tx) => row<{ secrets_enc: string }>(tx, sql`select secrets_enc from chatops_install where external_team_id = 'T-SLACK'`));
    expect(raw!.secrets_enc).not.toContain('xoxb');
    // another tenant cannot take over the workspace
    const state2 = new URL((await api(app, other.token, other.slug).get('/chatops/slack/install-url')).body.data.url).searchParams.get('state')!;
    expect((await cb('abc', state2)).status).toBe(409);

    const slackInstall = (await chat.installs(systemContext(admin.tenantId))).find((i) => i.externalTeamId === 'T-SLACK')!;
    await A.raw('put', `/chatops/installs/${slackInstall.id}/routes`).send([{ eventType: 'approval', channel: 'C-APPROVALS' }]);
    calls.length = 0;
    await chat.notify(admin.tenantId, 'approval', { title: 'Approve <this>', text: 'please', link: 'https://x.test/r' }, { eventId: 'e-slack' });
    const msg = calls.find((c) => c.url.endsWith('chat.postMessage'))!;
    expect(msg.headers!.authorization).toBe('Bearer xoxb-secret-token');
    const sent = JSON.parse(msg.body!);
    expect(sent.channel).toBe('C-APPROVALS');
    expect(JSON.stringify(sent.blocks)).toContain('Approve &lt;this&gt;');
    delete process.env.SLACK_CLIENT_ID;
    delete process.env.SLACK_CLIENT_SECRET;
  });

  it('Teams posts Adaptive Cards to the channel webhook and verifies outgoing-webhook commands', async () => {
    const token = Buffer.from('teams-security-token').toString('base64');
    const inst = (await A.post('/chatops/installs', { provider: 'teams', externalTeamId: 'az-tenant-1', teamName: 'Teams HQ', secrets: { webhookUrl: 'https://example.webhook.office.com/hook', securityToken: token } })).body.data;
    await A.raw('put', `/chatops/installs/${inst.id}/routes`).send([{ eventType: 'sla.warning', channel: 'General' }]);
    calls.length = 0;
    await chat.notify(admin.tenantId, 'sla.warning', { title: 'SLA warning', text: 'soon' }, { eventId: 'e-teams' });
    const hook = calls.find((c) => c.url === 'https://example.webhook.office.com/hook')!;
    expect(JSON.parse(hook.body!).attachments[0].contentType).toBe('application/vnd.microsoft.card.adaptive');

    const body = JSON.stringify({ type: 'message', text: '<at>Kasuwa</at> help', from: { aadObjectId: 'AAD-1' }, channelData: { tenant: { id: 'az-tenant-1' } } });
    const mac = createHmac('sha256', Buffer.from(token, 'base64')).update(body, 'utf8').digest('base64');
    const good = await request(app.getHttpServer()).post('/api/v1/chatops/teams/commands').set('authorization', `HMAC ${mac}`).set('content-type', 'application/json').send(body);
    expect(good.status).toBe(200);
    expect(good.body.text).toContain('/kasuwa search');
    const bad = await request(app.getHttpServer()).post('/api/v1/chatops/teams/commands').set('authorization', 'HMAC AAAA').set('content-type', 'application/json').send(body);
    expect(bad.status).toBe(401);
  });
});
