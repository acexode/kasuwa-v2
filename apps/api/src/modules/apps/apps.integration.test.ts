import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { join } from 'node:path';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppManifest } from '@kasuwa/shared/app-manifest';
import { ApiClient, applyManifest, buildApp } from '../../../../../packages/cli/src';
import { DbService, row } from '../../core/db/db.service';
import { systemContext } from '../../core/request-context/request-context';
import { addMember, api, drainEvents, signup, startApp, type TestTenant } from '../../../test/helpers/app';
import { InlineAppJobQueue } from './lifecycle.service';
import { MarketplaceService } from './marketplace/marketplace.service';
import { HooksService } from './hooks.service';

process.env.KASUWA_SDK_SRC = join(__dirname, '../../../../../packages/sdk/src/index.ts');
const examples = join(__dirname, '../../../../../apps/examples');

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let hello: AppManifest;
let lastContact: AppManifest;

type Job = { id: string; status: string; error: string | null; installationId: string };

async function waitJob(a: ReturnType<typeof api>, jobId: string): Promise<Job> {
  await app.get(InlineAppJobQueue).idle();
  const res = await a.get(`/apps/jobs/${jobId}`);
  return res.body.data as Job;
}

async function install(a: ReturnType<typeof api>, manifest: AppManifest, variables: Record<string, string> = {}) {
  const reg = await a.post('/apps/registrations', { manifest });
  expect(reg.status, JSON.stringify(reg.body)).toBe(201);
  const res = await a.post('/apps/installed', { slug: manifest.slug, version: manifest.version, acceptPermissions: true, variables });
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  const job = await waitJob(a, res.body.data.id);
  expect(job.status, job.error ?? '').toBe('succeeded');
  return job.installationId;
}

beforeAll(async () => {
  hello = (await buildApp(`${examples}/hello-world`)).manifest;
  lastContact = (await buildApp(`${examples}/last-contact`)).manifest;
  app = await startApp();
  // Registry tables are global and the test database persists between runs.
  await app.get(DbService).ownerDb.execute(sql`truncate app_registration, marketplace_listing cascade`);
  t = await signup(app);
  A = api(app, t.token, t.slug);
});
afterAll(async () => {
  await app.close();
});

describe('example apps: install and run', () => {
  let helloId: string;

  it('previews permissions, installs hello-world and creates its metadata', async () => {
    await A.post('/apps/registrations', { manifest: hello });
    const preview = await A.get('/apps/preview/hello-world');
    expect(preview.body.data.permissions.secrets).toEqual([]);
    expect(preview.body.data.diff.changes.length).toBeGreaterThan(3);

    helloId = await install(A, hello);
    const objects = await A.get('/metadata/objects');
    const greeting = (objects.body.data as { apiName: string; universalId: string; fields: { apiName: string }[] }[]).find((o) => o.apiName === 'greeting');
    expect(greeting?.universalId).toBe(hello.objects[0]!.universalId);
    expect(greeting?.fields.map((f) => f.apiName)).toEqual(expect.arrayContaining(['id', 'message', 'timesSent']));
    // The generic records API works on the app's object right away.
    const rec = await A.post('/records/greeting', { message: 'hi', timesSent: 1 });
    expect(rec.status, JSON.stringify(rec.body)).toBe(201);
  });

  it('runs the function in the sandbox, with variables and kv', async () => {
    const r1 = await A.post(`/apps/installed/${helloId}/functions/sayHello/invoke`, { payload: { name: 'Ada' } });
    expect(r1.body.data).toMatchObject({ ok: true, result: { message: 'Hello, Ada!', greetingsSent: 1 } });
    const r2 = await A.post(`/apps/installed/${helloId}/functions/sayHello/invoke`, { payload: { name: 'Grace' } });
    expect(r2.body.data.result.greetingsSent).toBe(2);

    expect((await request(app.getHttpServer()).put(`/api/v1/apps/installed/${helloId}/variables/GREETING`).set('Authorization', `Bearer ${t.token}`).set('X-Kasuwa-Tenant', t.slug).send({ value: 'Welcome' })).status).toBe(204);
    const r3 = await A.post(`/apps/installed/${helloId}/functions/sayHello/invoke`, { payload: { name: 'Linus' } });
    expect(r3.body.data.result.message).toBe('Welcome, Linus!');

    const http = await A.post(`/apps/installed/${helloId}/http/hello`, { name: 'Http' });
    expect(http.status, JSON.stringify(http.body)).toBe(200);
    expect(http.body.message).toBe('Welcome, Http!');
    expect((await A.post(`/apps/installed/${helloId}/http/nothing`, {})).status).toBe(404);

    const logs = await A.get(`/apps/installed/${helloId}/logs`);
    expect(logs.body.data.length).toBeGreaterThanOrEqual(4);
    expect(logs.body.data[0]).toMatchObject({ functionName: 'sayHello', status: 'ok' });
  });

  it('runs the health check', async () => {
    const h = await A.post(`/apps/installed/${helloId}/health`);
    expect(h.body.data).toMatchObject({ ok: true, message: 'hello-world is healthy' });
  });

  it('refuses to install twice and requires permission acceptance', async () => {
    const again = await A.post('/apps/installed', { slug: 'hello-world', acceptPermissions: true });
    expect(again.status).toBe(409);
    const noAccept = await A.post('/apps/installed', { slug: 'last-contact', acceptPermissions: false });
    expect(noAccept.status).toBe(422);
  });

  it('installs last-contact and updates a person from a timeline event', async () => {
    const id = await install(A, lastContact);
    const inst = await A.get(`/apps/installed/${id}`);
    expect(inst.body.data.permissions.objectAccess).toContainEqual({ object: 'person', actions: ['read', 'update'] });

    const person = await A.post('/records/person', { name: { firstName: 'Ngozi', lastName: 'Eze' } });
    expect(person.status, JSON.stringify(person.body)).toBe(201);
    const at = '2026-11-20T10:00:00.000Z';
    const act = await A.post('/records/timelineActivity', { name: 'email.sent', targetObject: 'person', targetId: person.body.data.id, happenedAt: at });
    expect(act.status, JSON.stringify(act.body)).toBe(201);
    await drainEvents(app);

    const after = await A.get(`/records/person/${person.body.data.id}`);
    expect(after.body.data).toMatchObject({ lastContactedAt: at, lastContactChannel: 'email', contactCount: 1 });
    // The app's role is read-only on timeline activities: its writes there would be rejected.
    const logs = await A.get(`/apps/installed/${id}/logs`);
    expect(logs.body.data[0]).toMatchObject({ functionName: 'updateLastContact', status: 'ok' });
  });
});

describe('secrets, permissions and isolation', () => {
  it('stores secrets encrypted, never returns them, but the sandbox receives them', async () => {
    const m: AppManifest = JSON.parse(JSON.stringify(hello));
    m.slug = 'secret-demo'; m.universalId = '5ec0de00-0000-4000-8000-000000000001'; m.name = 'Secret demo';
    // fresh ids so this app does not clash with hello-world's object
    m.objects = []; m.views = []; m.commandItems = [];
    m.variables = [{ universalId: '5ec0de00-0000-4000-8000-000000000002', key: 'API_TOKEN', type: 'string', scope: 'workspace', isSecret: true, isRequired: true }];
    m.logicFunctions = [{
      universalId: '5ec0de00-0000-4000-8000-000000000003', name: 'reveal', timeoutMs: 5000, memoryMb: 32, networkAllowlist: [], triggers: [],
      code: 'exports.handler = async (e, ctx) => ({ token: ctx.variables.API_TOKEN });',
    }];
    m.hooks = {};
    expect((await A.post('/apps/registrations', { manifest: m })).status).toBe(201);
    const missing = await A.post('/apps/installed', { slug: 'secret-demo', acceptPermissions: true });
    expect(missing.status).toBe(422);

    const id = await install(A, m, { API_TOKEN: 's3cr3t-value' });
    const vars = await A.get(`/apps/installed/${id}`);
    expect(vars.body.data.variables[0]).toMatchObject({ key: 'API_TOKEN', isSecret: true, hasValue: true, value: null });
    expect(JSON.stringify(vars.body)).not.toContain('s3cr3t-value');

    const dbs = app.get(DbService);
    const stored = await dbs.withTenantTx(systemContext(t.tenantId), (tx) => row<{ value_enc: string }>(tx, sql`select value_enc from app_variable where installation_id = ${id}`));
    expect(stored!.value_enc).not.toContain('s3cr3t-value');
    expect(stored!.value_enc.startsWith('v1.')).toBe(true);

    const run = await A.post(`/apps/installed/${id}/functions/reveal/invoke`, {});
    expect(run.body.data.result.token).toBe('s3cr3t-value');
  });

  it('requires the APPLICATIONS permission', async () => {
    const member = await addMember(app, t, { role: 'Member', programmeIds: [t.programmeId] });
    const M = api(app, member.token, t.slug);
    expect((await M.post('/apps/installed', { slug: 'hello-world', acceptPermissions: true })).status).toBe(403);
  });

  it('keeps installations private to their tenant', async () => {
    const other = await signup(app);
    const B = api(app, other.token, other.slug);
    expect((await B.get('/apps/installed')).body.data).toEqual([]);
    const mine = (await A.get('/apps/installed')).body.data as { id: string }[];
    expect((await B.get(`/apps/installed/${mine[0]!.id}`)).status).toBe(404);
    expect((await B.post(`/apps/installed/${mine[0]!.id}/functions/sayHello/invoke`, {})).status).toBe(404);
  });
});

describe('manifest round trip: define, build, apply, modify, re-apply, uninstall', () => {
  it('syncs changes by universal id and prunes with confirmation', async () => {
    const other = await signup(app);
    const url = await listen();
    const client = new ApiClient({ url, tenant: other.slug, token: other.token, kind: 'access_token' });
    const m1: AppManifest = JSON.parse(JSON.stringify(hello));
    m1.universalId = 'a11ce000-0000-4000-8000-000000000001'; m1.slug = 'hello-roundtrip';

    // define -> build -> apply (first install)
    const r1 = await applyManifest(client, m1, { pollMs: 50 });
    expect(r1.action).toBe('installed');
    const B = api(app, other.token, other.slug);
    const fieldsOf = async () => ((await B.get('/metadata/objects')).body.data as { apiName: string; fields: { apiName: string; label: string }[] }[]).find((o) => o.apiName === 'greeting')?.fields;
    expect((await fieldsOf())?.map((f) => f.apiName)).toContain('timesSent');

    // re-apply unchanged: nothing to do
    expect((await applyManifest(client, m1, { pollMs: 50 })).action).toBe('noop');

    // modify: relabel a field, add a function, bump the version
    const m2: AppManifest = JSON.parse(JSON.stringify(m1));
    m2.version = '1.1.0';
    m2.objects[0]!.fields[0]!.label = 'Greeting text';
    m2.logicFunctions.push({ ...m2.logicFunctions[1]!, universalId: 'b6a1f3a0-0000-4000-8000-0000000000ff', name: 'ping', code: 'exports.handler = async () => ({ pong: true });', triggers: [] });
    const r2 = await applyManifest(client, m2, { pollMs: 50 });
    expect(r2.action).toBe('updated');
    expect(r2.diff.changes.map((c) => `${c.op}:${c.collection}`)).toEqual(expect.arrayContaining(['update:objects.fields', 'create:logicFunctions']));
    expect((await fieldsOf())?.find((f) => f.apiName === 'message')?.label).toBe('Greeting text');
    const inst = (await B.get('/apps/installed')).body.data[0] as { id: string; version: string };
    expect(inst.version).toBe('1.1.0');
    expect((await B.post(`/apps/installed/${inst.id}/functions/ping/invoke`, {})).body.data.result).toEqual({ pong: true });

    // remove a field: destructive, aborted without confirmation, applied with it
    const m3: AppManifest = JSON.parse(JSON.stringify(m2));
    m3.version = '1.2.0';
    m3.objects[0]!.fields = m3.objects[0]!.fields.filter((f) => f.apiName !== 'timesSent');
    m3.logicFunctions = m3.logicFunctions.filter((f) => f.name !== 'ping');
    const aborted = await applyManifest(client, m3, { pollMs: 50 });
    expect(aborted.action).toBe('aborted');
    expect((await fieldsOf())?.map((f) => f.apiName)).toContain('timesSent');
    const refused = await B.post(`/apps/installed/${inst.id}/apply`, { manifest: m3, allowDestructive: false });
    expect(refused.status).toBe(409);

    const done = await applyManifest(client, m3, { pollMs: 50, confirmDestructive: async () => true });
    expect(done.action).toBe('updated');
    expect((await fieldsOf())?.map((f) => f.apiName)).not.toContain('timesSent');
    expect((await B.post(`/apps/installed/${inst.id}/functions/ping/invoke`, {})).status).toBe(404);

    // uninstall: needs confirmation, then removes everything the app created
    expect((await B.delete(`/apps/installed/${inst.id}`)).status).toBe(422);
    const un = await B.delete(`/apps/installed/${inst.id}?confirm=true`);
    expect(un.status).toBe(202);
    const job = await waitJob(B, un.body.data.id);
    expect(job.status, job.error ?? '').toBe('succeeded');
    expect((await B.get('/metadata/objects')).body.data.find((o: { apiName: string }) => o.apiName === 'greeting')).toBeUndefined();
    expect((await B.get('/apps/installed')).body.data).toEqual([]);

    // and it can be installed again afterwards
    const again = await applyManifest(client, m1, { pollMs: 50 });
    expect(['installed', 'noop']).toContain(again.action);
  });
});

describe('outbound hooks (Zapier REST hooks)', () => {
  it('delivers signed record events to subscribers and honours unsubscribe', async () => {
    const hooks = app.get(HooksService);
    hooks.allowPrivateTargets = true;
    const received: { headers: Record<string, unknown>; body: string }[] = [];
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => { received.push({ headers: req.headers, body }); res.writeHead(200).end('ok'); });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const bad = await A.post('/apps/hooks', { targetUrl: `http://127.0.0.1:${port}/h`, event: 'record.exploded' });
      expect(bad.status).toBe(422);
      const sub = await A.post('/apps/hooks', { targetUrl: `http://127.0.0.1:${port}/h`, event: 'record.created', object: 'company', source: 'zapier' });
      expect(sub.status, JSON.stringify(sub.body)).toBe(201);
      await A.post('/records/company', { name: 'Hooked Ltd' });
      await A.post('/records/person', { name: { firstName: 'No', lastName: 'Hook' } });
      await drainEvents(app);
      expect(received).toHaveLength(1);
      const body = JSON.parse(received[0]!.body);
      expect(body).toMatchObject({ type: 'record.created', object: 'company' });
      expect(body.data.record.name).toBe('Hooked Ltd');
      expect(received[0]!.headers['x-kasuwa-signature']).toBe(`sha256=${createHmac('sha256', sub.body.data.secret).update(received[0]!.body).digest('hex')}`);

      expect((await A.delete(`/apps/hooks/${sub.body.data.id}`)).status).toBe(204);
      await A.post('/records/company', { name: 'After unsubscribe' });
      await drainEvents(app);
      expect(received).toHaveLength(1);
      expect((await A.get('/apps/hooks')).body.data).toEqual([]);
    } finally {
      hooks.allowPrivateTargets = false;
      server.close();
    }
  });

  it('refuses plain-http and private targets in production mode', async () => {
    const r = await A.post('/apps/hooks', { targetUrl: 'http://example.com/h', event: 'record.created' });
    expect(r.status).toBe(422);
    const p = await A.post('/apps/hooks', { targetUrl: 'https://127.0.0.1/h', event: 'record.created' });
    expect(p.status).toBe(422);
  });
});

describe('marketplace', () => {
  it('lists bundled apps publicly and shows permissions on detail', async () => {
    const market = app.get(MarketplaceService);
    const slugs = await market.syncBundled(examples, { featured: ['hello-world'] });
    expect(slugs).toEqual(expect.arrayContaining(['hello-world', 'last-contact']));
    const list = await request(app.getHttpServer()).get('/api/v1/apps/marketplace');
    expect(list.status).toBe(200);
    expect(list.body.data.map((l: { slug: string }) => l.slug)).toEqual(expect.arrayContaining(['hello-world', 'last-contact']));
    const featured = await request(app.getHttpServer()).get('/api/v1/apps/marketplace/featured');
    expect(featured.body.data.map((l: { slug: string }) => l.slug)).toContain('hello-world');
    const detail = await request(app.getHttpServer()).get('/api/v1/apps/marketplace/last-contact');
    expect(detail.body.data.installable).toBe(true);
    expect(detail.body.data.permissions.objectAccess.length).toBeGreaterThan(0);
    expect((await request(app.getHttpServer()).get('/api/v1/apps/marketplace?q=zzzz')).body.data).toEqual([]);
  });

  it('syncs npm search results by keyword', async () => {
    const market = app.get(MarketplaceService);
    const calls: string[] = [];
    market.fetchImpl = (async (url: unknown) => {
      calls.push(String(url));
      return new Response(JSON.stringify({ objects: [
        { package: { name: '@acme/kasuwa-widgets', version: '2.0.0', description: 'Widgets', keywords: ['kasuwa-app'], author: { name: 'Acme' } } },
        { package: { name: 'unrelated', version: '1.0.0', keywords: ['other'] } },
      ] }));
    }) as typeof fetch;
    expect(await market.syncNpm()).toBe(1);
    expect(calls[0]).toContain('keywords%3Akasuwa-app');
    expect((await market.list({ q: 'widgets' }))[0]).toMatchObject({ slug: 'acme-kasuwa-widgets', source: 'npm', version: '2.0.0' });
  });
});

let serverUrl: string | undefined;
async function listen(): Promise<string> {
  if (!serverUrl) {
    await app.listen(0);
    serverUrl = await app.getUrl();
  }
  return serverUrl.replace('[::1]', 'localhost');
}
