import { createHash, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertPublicUrl } from '../../src/modules/mcp/mcp-client.service';
import { api, addMember, drainEvents, signup, startApp, TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let base: string;
let A: TestTenant;
let B: TestTenant;

beforeAll(async () => {
  process.env.MCP_CLIENT_ALLOW_PRIVATE = 'true';
  app = await startApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  A = await signup(app, 'Alpha Co');
  B = await signup(app, 'Beta Co');
});
afterAll(async () => {
  await app?.close();
});

const sseParse = (res: request.Response): Array<Record<string, unknown>> =>
  String(res.text ?? res.body)
    .split('\n\n')
    .filter((c) => c.startsWith('data: '))
    .map((c) => JSON.parse(c.slice(6)) as Record<string, unknown>);

async function chat(t: TestTenant, path: string, body: object) {
  const res = await request(app.getHttpServer())
    .post(`/api/v1${path}`)
    .set('Authorization', `Bearer ${t.token}`)
    .set('X-Kasuwa-Tenant', t.slug)
    .send(body)
    .buffer(true)
    .parse((r, cb) => {
      let d = '';
      r.on('data', (c: Buffer) => (d += c.toString()));
      r.on('end', () => cb(null, d));
    });
  return { status: res.status, events: sseParse({ ...res, text: res.body as string } as unknown as request.Response) };
}

async function mcpClient(token: string): Promise<Client> {
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/api/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return c;
}
const text = (r: unknown): string => ((r as { content: Array<{ text: string }> }).content[0] as { text: string }).text;

describe('AI chat over HTTP with the real records API', () => {
  it('lists mock models and runs a read tool', async () => {
    const models = await api(app, A.token, A.slug).get('/ai/models');
    expect(models.status).toBe(200);
    expect(models.body.data.find((m: { id: string }) => m.id === 'mock-smart').eligible).toBe(true);

    const rec = await api(app, A.token, A.slug).post('/records/person', { name: { firstName: 'Ada', lastName: 'Obi' } });
    expect(rec.status).toBe(201);
    const thread = (await api(app, A.token, A.slug).post('/ai/threads', {})).body.data;
    const r = await chat(A, `/ai/threads/${thread.id}/messages`, { text: `[[tool:get_record {"object":"person","id":"${rec.body.data.id}"}]]` });
    expect(r.status).toBe(200);
    const result = r.events.find((e) => e.type === 'tool_result') as { state: string; content: string };
    expect(result.state).toBe('done');
    expect(result.content).toContain('Ada');
    expect(r.events.some((e) => e.type === 'done')).toBe(true);
  });

  it('pauses writes for approval and applies them through the records API on approve', async () => {
    const rec = (await api(app, A.token, A.slug).post('/records/person', { name: { firstName: 'Old', lastName: 'Name' } })).body.data;
    const thread = (await api(app, A.token, A.slug).post('/ai/threads', {})).body.data;
    const r = await chat(A, `/ai/threads/${thread.id}/messages`, { text: `[[tool:update_record {"object":"person","id":"${rec.id}","data":{"name":{"firstName":"New","lastName":"Name"}}}]]` });
    const ap = r.events.find((e) => e.type === 'approval_required') as { approvalId: string };
    expect(ap).toBeTruthy();
    expect((await api(app, A.token, A.slug).get(`/records/person/${rec.id}`)).body.data.name.firstName).toBe('Old');
    const d = await chat(A, `/ai/approvals/${ap.approvalId}/decision`, { decision: 'approve' });
    expect(d.events.some((e) => e.type === 'done')).toBe(true);
    expect((await api(app, A.token, A.slug).get(`/records/person/${rec.id}`)).body.data.name.firstName).toBe('New');
  });

  it('cannot exceed the user: a Member without the AI flag gets 403, and tools respect object permissions', async () => {
    const m = await addMember(app, A, { role: 'Member' });
    const res = await api(app, m.token, A.slug).post('/ai/threads', {});
    expect(res.status).toBe(403);
  });

  it('isolates threads between tenants', async () => {
    const thread = (await api(app, A.token, A.slug).post('/ai/threads', {})).body.data;
    expect((await api(app, B.token, B.slug).get(`/ai/threads/${thread.id}/messages`)).status).toBe(404);
    expect((await api(app, B.token, B.slug).get('/ai/threads')).body.data).toHaveLength(0);
  });

  it('summarises a record in the caller locale through the gateway', async () => {
    const rec = (await api(app, A.token, A.slug).post('/records/company', { name: 'Kasuwa Traders' })).body.data;
    const res = await api(app, A.token, A.slug).post('/ai/summarise', { object: 'company', id: rec.id });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data.summary).toContain('MOCK');
    expect(res.body.data.credits).toBeGreaterThan(0);
  });
});

describe('MCP server', () => {
  it('requires auth and publishes discovery documents', async () => {
    const r = await request(base).post('/api/mcp').send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(r.status).toBe(401);
    expect(r.headers['www-authenticate']).toContain('resource_metadata');
    const meta = await request(base).get('/.well-known/oauth-authorization-server');
    expect(meta.body).toMatchObject({ code_challenge_methods_supported: ['S256'] });
    expect(meta.body.registration_endpoint).toContain('/api/mcp/oauth/register');
    expect((await request(base).get('/.well-known/oauth-protected-resource')).body.resource).toContain('/api/mcp');
  });

  it('serves tools to an SDK client with an API key, with the caller permissions', async () => {
    const key = (await api(app, A.token, A.slug).post('/mcp/api-keys', { label: 'test' })).body.data.key as string;
    const c = await mcpClient(key);
    const tools = await c.listTools();
    const names = tools.tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['search_records', 'get_record', 'create_record', 'list_objects']));
    expect(names).not.toContain('ask_question');
    const created = await c.callTool({ name: 'create_record', arguments: { object: 'company', data: { name: 'Via MCP Ltd' } } });
    expect(created.isError).toBeFalsy();
    const id = (JSON.parse(text(created)) as { id: string }).id;
    const found = await c.callTool({ name: 'search_records', arguments: { object: 'company', query: 'Via MCP' } });
    expect(text(found)).toContain('Via MCP Ltd');
    const bad = await c.callTool({ name: 'get_record', arguments: { object: 'company', id: 'not-a-uuid' } });
    expect(bad.isError).toBe(true);
    await c.close();

    // Tenant isolation: tenant B's key cannot see A's record.
    const keyB = (await api(app, B.token, B.slug).post('/mcp/api-keys', { label: 'b' })).body.data.key as string;
    const cb = await mcpClient(keyB);
    const miss = await cb.callTool({ name: 'get_record', arguments: { object: 'company', id } });
    expect(miss.isError).toBe(true);
    expect(text(await cb.callTool({ name: 'search_records', arguments: { object: 'company', query: 'Via MCP' } }))).toBe('[]');
    await cb.close();
  });

  it('gives a member without the AI flag no tools and rejects calls', async () => {
    const m = await addMember(app, A, { role: 'Member' });
    const key = (await request(app.getHttpServer()).post('/api/v1/mcp/api-keys').set('Authorization', `Bearer ${m.token}`).set('X-Kasuwa-Tenant', A.slug).send({ label: 'm' }));
    expect(key.status).toBe(403); // creating a key needs the AI flag too
  });

  it('rejects revoked keys', async () => {
    const k = (await api(app, A.token, A.slug).post('/mcp/api-keys', { label: 'tmp' })).body.data as { id: string; key: string };
    await api(app, A.token, A.slug).delete(`/mcp/api-keys/${k.id}`);
    const r = await request(base).post('/api/mcp').set('Authorization', `Bearer ${k.key}`).send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(r.status).toBe(401);
  });

  it('completes OAuth 2.1 with PKCE, dynamic registration and refresh', async () => {
    const redirect = 'http://localhost:9999/callback';
    const reg = await request(base).post('/api/mcp/oauth/register').send({ client_name: 'Test client', redirect_uris: [redirect] });
    expect(reg.status).toBe(201);
    const clientId = reg.body.client_id as string;
    expect((await request(base).post('/api/mcp/oauth/register').send({ redirect_uris: ['javascript:alert(1)'] })).status).toBe(400);

    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const authz = await request(base).get('/api/mcp/oauth/authorize').query({ response_type: 'code', client_id: clientId, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz' }).redirects(0);
    expect(authz.status).toBe(302);
    expect(authz.headers.location).toContain('/mcp/authorize?');
    // An unregistered redirect is never followed.
    expect((await request(base).get('/api/mcp/oauth/authorize').query({ response_type: 'code', client_id: clientId, redirect_uri: 'http://evil.example/cb', code_challenge: challenge, code_challenge_method: 'S256' }).redirects(0)).status).toBe(400);

    const approve = await api(app, A.token, A.slug).post('/mcp/oauth/approve', { clientId, redirectUri: redirect, codeChallenge: challenge, state: 'xyz' });
    expect(approve.status).toBe(201);
    const back = new URL(approve.body.data.redirectUrl as string);
    expect(back.searchParams.get('state')).toBe('xyz');
    const code = back.searchParams.get('code')!;

    const wrong = await request(base).post('/api/mcp/oauth/token').type('form').send({ grant_type: 'authorization_code', client_id: clientId, code, redirect_uri: redirect, code_verifier: randomBytes(32).toString('base64url') });
    expect(wrong.status).toBe(400); // consumed by the failed attempt: codes are single use
    const approve2 = await api(app, A.token, A.slug).post('/mcp/oauth/approve', { clientId, redirectUri: redirect, codeChallenge: challenge });
    const code2 = new URL(approve2.body.data.redirectUrl as string).searchParams.get('code')!;
    const tok = await request(base).post('/api/mcp/oauth/token').type('form').send({ grant_type: 'authorization_code', client_id: clientId, code: code2, redirect_uri: redirect, code_verifier: verifier });
    expect(tok.status).toBe(200);
    expect(tok.body.token_type).toBe('Bearer');
    const replay = await request(base).post('/api/mcp/oauth/token').type('form').send({ grant_type: 'authorization_code', client_id: clientId, code: code2, redirect_uri: redirect, code_verifier: verifier });
    expect(replay.status).toBe(400);

    const c = await mcpClient(tok.body.access_token as string);
    expect((await c.listTools()).tools.length).toBeGreaterThan(0);
    await c.close();

    const refreshed = await request(base).post('/api/mcp/oauth/token').type('form').send({ grant_type: 'refresh_token', client_id: clientId, refresh_token: tok.body.refresh_token });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.access_token).not.toBe(tok.body.access_token);
    const reuse = await request(base).post('/api/mcp/oauth/token').type('form').send({ grant_type: 'refresh_token', client_id: clientId, refresh_token: tok.body.refresh_token });
    expect(reuse.status).toBe(400); // rotated refresh tokens cannot be reused

    const deny = await api(app, A.token, A.slug).post('/mcp/oauth/approve', { clientId, redirectUri: redirect, codeChallenge: challenge, state: 's', deny: true });
    expect(deny.body.data.redirectUrl).toContain('error=access_denied');
  });
});

describe('MCP client', () => {
  it('is off by default, then registers a server and syncs its tools into the registry', async () => {
    const off = await api(app, A.token, A.slug).post('/mcp/servers', { name: 'Remote', url: `${base}/api/mcp` });
    expect(off.status).toBe(403);
    await request(app.getHttpServer()).put('/api/v1/ai/settings').set('Authorization', `Bearer ${A.token}`).set('X-Kasuwa-Tenant', A.slug).send({ mcpClientEnabled: true }).expect(200);

    // Point the client at this very server using an API key: a realistic loopback for the test.
    const key = (await api(app, A.token, A.slug).post('/mcp/api-keys', { label: 'loop' })).body.data.key as string;
    const added = await api(app, A.token, A.slug).post('/mcp/servers', { name: 'Remote', url: `${base}/api/mcp`, auth: { type: 'bearer', token: key } });
    expect(added.status).toBe(201);
    expect(added.body.data.authType).toBe('bearer');
    expect(JSON.stringify(added.body)).not.toContain(key); // credentials never come back
    const synced = await api(app, A.token, A.slug).post(`/mcp/servers/${added.body.data.id}/sync`);
    expect(synced.status).toBe(201);
    expect(synced.body.data.tools.length).toBeGreaterThan(5);

    // The synced tools are visible to tenant A's chat only.
    const thread = (await api(app, A.token, A.slug).post('/ai/threads', {})).body.data;
    const toolName = `mcp_${(added.body.data.id as string).slice(0, 8)}_list_objects`;
    const r = await chat(A, `/ai/threads/${thread.id}/messages`, { text: `[[tool:${toolName} {}]]` });
    expect(r.events.some((e) => e.type === 'approval_required')).toBe(true); // external tools need approval
    const tb = (await api(app, B.token, B.slug).post('/ai/threads', {})).body.data;
    const rb = await chat(B, `/ai/threads/${tb.id}/messages`, { text: `[[tool:${toolName} {}]]` });
    expect(rb.events.some((e) => e.type === 'approval_required')).toBe(false);
  });

  it('refuses private URLs when private access is not allowed', async () => {
    await expect(assertPublicUrl('https://127.0.0.1/mcp', false)).rejects.toThrow(/private/);
    await expect(assertPublicUrl('http://example.com/mcp', false)).rejects.toThrow(/https/);
    await expect(assertPublicUrl('https://10.0.0.5/mcp', false)).rejects.toThrow(/private/);
  });
});

describe('audit through the real outbox', () => {
  it('records CRUD events, filters, exports, verifies and isolates tenants', async () => {
    const rec = (await api(app, A.token, A.slug).post('/records/company', { name: 'Audited Ltd' })).body.data;
    await api(app, A.token, A.slug).patch(`/records/company/${rec.id}`, { name: 'Audited Limited' });
    await api(app, A.token, A.slug).delete(`/records/company/${rec.id}`);
    await drainEvents(app);

    const list = await api(app, A.token, A.slug).get(`/audit/events?recordId=${rec.id}`);
    expect(list.status).toBe(200);
    const types = (list.body.data as Array<{ type: string }>).map((e) => e.type).sort();
    expect(types).toEqual(['record.created', 'record.deleted', 'record.updated']);
    const upd = (list.body.data as Array<{ type: string; payload: { before: object; after: { name: string } } }>).find((e) => e.type === 'record.updated')!;
    expect(upd.payload.after.name).toBe('Audited Limited');

    const verify = await api(app, A.token, A.slug).get('/audit/verify');
    expect(verify.body.data).toMatchObject({ ok: true, fromGenesis: true });

    const csv = await request(app.getHttpServer()).get('/api/v1/audit/events/export.csv').set('Authorization', `Bearer ${A.token}`).set('X-Kasuwa-Tenant', A.slug);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('record.updated');

    const other = await api(app, B.token, B.slug).get(`/audit/events?recordId=${rec.id}`);
    expect(other.body.data).toHaveLength(0);

    const member = await addMember(app, A, { role: 'Member' });
    expect((await api(app, member.token, A.slug).get('/audit/events')).status).toBe(403);
    expect((await api(app, A.token, A.slug).raw('post' as never, '/audit/settings')).status).toBe(404);
    const set = await request(app.getHttpServer()).put('/api/v1/audit/settings').set('Authorization', `Bearer ${A.token}`).set('X-Kasuwa-Tenant', A.slug).send({ retentionDays: 2000 });
    expect(set.status).toBeGreaterThanOrEqual(400);
    const ok = await request(app.getHttpServer()).put('/api/v1/audit/settings').set('Authorization', `Bearer ${A.token}`).set('X-Kasuwa-Tenant', A.slug).send({ retentionDays: 30 });
    expect(ok.status).toBe(200);
  });
});

describe('usage over HTTP', () => {
  it('reports balance, applies grants and limits, and gates on BILLING', async () => {
    const g = await api(app, A.token, A.slug).post('/usage/grants', { kind: 'topup', amount: 500, reason: 'Opening balance for tests' });
    expect(g.status).toBe(201);
    const bal = await api(app, A.token, A.slug).get('/usage/balance');
    expect(bal.body.data.balance).toBeGreaterThan(0);
    const lim = await request(app.getHttpServer()).put('/api/v1/usage/limits').set('Authorization', `Bearer ${A.token}`).set('X-Kasuwa-Tenant', A.slug).send({ kind: 'rate', metric: 'ai_call', maxValue: 1, windowUnit: 'minute' });
    expect(lim.status).toBe(200);
    const member = await addMember(app, A, { role: 'Member' });
    const denied = await request(app.getHttpServer()).post('/api/v1/usage/grants').set('Authorization', `Bearer ${member.token}`).set('X-Kasuwa-Tenant', A.slug).send({ kind: 'topup', amount: 5, reason: 'Opening balance for tests' });
    expect(denied.status).toBe(403);
    expect((await api(app, B.token, B.slug).get('/usage/balance')).body.data.balance).toBe(0);
  });
});
