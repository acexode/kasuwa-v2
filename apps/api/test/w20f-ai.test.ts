import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, signup, startApp, type TestTenant } from './helpers/app';
import { eligibleModels, DEFAULT_AI_SETTINGS } from '../src/modules/ai/gateway/gateway.service';

let app: NestExpressApplication;
let a: TestTenant;
let b: TestTenant;
let A: ReturnType<typeof api>;
let B: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  a = await signup(app, 'W20F A');
  b = await signup(app, 'W20F B');
  A = api(app, a.token, a.slug);
  B = api(app, b.token, b.slug);
});
afterAll(async () => {
  await app.close();
});

describe('AI default models', () => {
  it('stores a default per tier and clears it again', async () => {
    const before = await A.get('/ai/settings');
    expect(before.body.data).toMatchObject({ defaultSmartModel: null, defaultFastModel: null });
    const set = await A.put('/ai/settings', { defaultSmartModel: 'mock-smart', defaultFastModel: 'mock-fast' });
    expect(set.status).toBe(200);
    expect((await A.get('/ai/settings')).body.data).toMatchObject({ defaultSmartModel: 'mock-smart', defaultFastModel: 'mock-fast' });
    // Another workspace is untouched.
    expect((await B.get('/ai/settings')).body.data.defaultSmartModel).toBeNull();
    await A.put('/ai/settings', { defaultSmartModel: null, defaultFastModel: null });
    expect((await A.get('/ai/settings')).body.data.defaultSmartModel).toBeNull();
  });

  it('keeps a chosen default out of the eligible list when the data policy blocks it', () => {
    const ids = eligibleModels({ ...DEFAULT_AI_SETTINGS, allowedRegions: ['us'], defaultSmartModel: 'gemini-2.5-pro' }, undefined, { ANTHROPIC_API_KEY: 'x', GOOGLE_GENERATIVE_AI_API_KEY: 'y' }).map((m) => m.id);
    expect(ids).toContain('claude-sonnet-5-5');
    expect(ids).not.toContain('gemini-2.5-pro');
  });
});

describe('AI editable prompts', () => {
  it('lists the feature prompts and rejects a variable the prompt does not receive', async () => {
    const list = (await A.get('/ai/prompts')).body.data as Array<{ name: string }>;
    for (const n of ['chat.system', 'agent.system', 'reply.draft', 'call.summary', 'record.summary']) expect(list.some((p) => p.name === n)).toBe(true);
    expect((await A.put('/ai/prompts/call.summary', { locale: 'en', body: 'Sum up {{userName}}' })).status).toBe(422);
    const ok = await A.put('/ai/prompts/call.summary', { locale: 'en', body: 'Three bullets from {{transcript}}' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.version).toBe(2);
  });
});

describe('AI usage summary', () => {
  it('needs the AI settings permission and returns this workspace only', async () => {
    const r = await A.get('/ai/usage');
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ credits: { used: 0 }, counts: { chats: 0, summaries: 0, agentRuns: 0 }, models: [], tools: {} });
    await A.post('/ai/threads', { title: 'Hello' });
    expect((await A.get('/ai/usage')).body.data.counts.chats).toBe(1);
    expect((await B.get('/ai/usage')).body.data.counts.chats).toBe(0);
  });
});

describe('Monthly AI limit (W21-A)', () => {
  it('stores the limit, reports it in usage, and refuses calls once it is reached', async () => {
    const c = await signup(app, 'W21A C');
    const C = api(app, c.token, c.slug);
    expect((await C.get('/ai/settings')).body.data.monthlyCreditLimit).toBeNull();
    expect((await C.get('/ai/usage')).body.data.credits).toMatchObject({ limit: null, percentUsed: null, limitState: 'none' });
    expect((await C.put('/ai/settings', { monthlyCreditLimit: 0 })).status).toBe(400);

    expect((await C.put('/ai/settings', { monthlyCreditLimit: 1 })).status).toBe(200);
    expect((await C.get('/ai/usage')).body.data.credits).toMatchObject({ limit: 1, percentUsed: 0, limitState: 'ok' });
    // Below the limit: allowed (a long message spends over a credit with the mock model).
    const first = await C.post('/ai/draft-reply', { message: 'x '.repeat(4000) });
    expect(first.status).toBe(201);
    const blocked = await C.post('/ai/draft-reply', { message: 'hello' });
    expect(blocked.status).toBe(429);
    expect(blocked.body.type).toContain('ai_limit_reached');
    expect(blocked.body.detail).toMatch(/monthly AI limit/);
    expect((await C.get('/ai/usage')).body.data.credits).toMatchObject({ limitState: 'reached' });

    // Raising or clearing the limit lets calls through again; other workspaces were never affected.
    await C.put('/ai/settings', { monthlyCreditLimit: null });
    expect((await C.post('/ai/draft-reply', { message: 'hello' })).status).toBe(201);
    expect((await A.post('/ai/draft-reply', { message: 'hello' })).status).toBe(201);
  });
});
