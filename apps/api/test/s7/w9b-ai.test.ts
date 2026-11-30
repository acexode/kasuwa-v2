import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, addMember, signup, startApp, TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let A: TestTenant;
let B: TestTenant;

beforeAll(async () => {
  app = await startApp();
  A = await signup(app, 'W9B Alpha');
  B = await signup(app, 'W9B Beta');
});
afterAll(async () => {
  await app?.close();
});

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
  const events = String(res.body)
    .split('\n\n')
    .filter((c) => c.startsWith('data: '))
    .map((c) => JSON.parse(c.slice(6)) as Record<string, unknown>);
  return { status: res.status, events };
}

describe('GET /ai/status', () => {
  it('tells an admin AI is configured, with credits, and rejects members without the AI flag', async () => {
    const res = await api(app, A.token, A.slug).get('/ai/status');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ configured: true, isAdmin: true, creditsExhausted: false });
    const m = await addMember(app, A, { role: 'Member' });
    expect((await api(app, m.token, A.slug).get('/ai/status')).status).toBe(403);
    expect((await request(app.getHttpServer()).get('/api/v1/ai/status')).status).toBe(401);
  });
});

describe('chat context over HTTP', () => {
  it('reads the view with its filter inside the tenant and the user permissions only', async () => {
    await api(app, A.token, A.slug).post('/records/company', { name: 'Alpha Traders' });
    await api(app, B.token, B.slug).post('/records/company', { name: 'Beta Traders' });
    const thread = (await api(app, A.token, A.slug).post('/ai/threads', {})).body.data;
    const r = await chat(A, `/ai/threads/${thread.id}/messages`, { text: '[[tool:read_view {}]]', context: { view: { object: 'company', name: 'All companies', filter: { name: { contains: 'Traders' } }, count: 1 } } });
    expect(r.status).toBe(200);
    const res = r.events.find((e) => e.type === 'tool_result') as { state: string; content: string };
    expect(res.state).toBe('done');
    expect(res.content).toContain('Alpha Traders');
    expect(res.content).not.toContain('Beta Traders');
  });

  it('rejects a view filter that is not valid DSL, and a thread of another tenant', async () => {
    const thread = (await api(app, A.token, A.slug).post('/ai/threads', {})).body.data;
    const bad = await api(app, A.token, A.slug).post(`/ai/threads/${thread.id}/messages`, { text: 'hi', context: { view: { object: 'company', filter: { name: { bogus: 1 } } } } });
    expect(bad.status).toBe(400);
    const cross = await chat(B, `/ai/threads/${thread.id}/messages`, { text: 'hi', context: { selection: { object: 'company', ids: [] } } });
    expect(cross.events.some((e) => e.type === 'error')).toBe(true);
    expect(cross.events.some((e) => e.type === 'done')).toBe(false);
  });

  it('suggest_filter returns a filter for a real field and refuses unknown fields', async () => {
    const thread = (await api(app, A.token, A.slug).post('/ai/threads', {})).body.data;
    const ok = await chat(A, `/ai/threads/${thread.id}/messages`, { text: '[[tool:suggest_filter {"object":"company","filter":{"name":{"contains":"Alpha"}},"summary":"Alpha"}]]' });
    const good = ok.events.find((e) => e.type === 'tool_result') as { state: string; content: string };
    expect(good.state).toBe('done');
    expect(JSON.parse(good.content)).toMatchObject({ kind: 'view_filter', object: 'company', filter: { name: { contains: 'Alpha' } } });
    const bad = await chat(A, `/ai/threads/${thread.id}/messages`, { text: '[[tool:suggest_filter {"object":"company","filter":{"nonexistent":{"eq":1}}}]]' });
    expect((bad.events.find((e) => e.type === 'tool_result') as { state: string }).state).toBe('error');
  });
});
