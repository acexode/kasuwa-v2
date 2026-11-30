import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildStack, Stack } from '../../../../test/s7/stack';
import { makeTenant, TestTenant } from '../../../../test/s7/helpers';
import { MODEL_CATALOGUE, defaultModel } from '../llm/catalogue';
import { AiLimitError, AiPolicyError, DEFAULT_AI_SETTINGS, eligibleModels } from './gateway.service';
import { maskSensitiveFields, createRedactor } from './redact';
import { pickTemplate, renderTemplate } from './prompts';

let s: Stack;
let t: TestTenant;
beforeAll(async () => {
  s = buildStack();
  t = await makeTenant(s.dbs, 'gw');
});
afterAll(() => s.close());

describe('redaction', () => {
  it('redacts cards, emails and phones reversibly', () => {
    const r = createRedactor();
    const out = r.redact('Pay 4111 1111 1111 1111, mail ada@example.com or call +234 803 123 4567 / 08031234567. Order 12345.');
    expect(out).not.toContain('4111');
    expect(out).not.toContain('ada@example.com');
    expect(out).not.toContain('803 123');
    expect(out).toContain('Order 12345');
    expect(r.redact('ada@example.com')).toBe(r.redact('ada@example.com'));
    expect(r.restore(out)).toContain('ada@example.com');
    expect(r.restore(out)).toContain('4111 1111 1111 1111');
  });
  it('ignores non-Luhn digit runs and can be disabled', () => {
    expect(createRedactor().redact('ref 1234567890123456')).toContain('1234567890123456');
    expect(createRedactor({ enabled: false }).redact('a@b.co')).toBe('a@b.co');
  });
  it('masks sensitive fields by name', () => {
    expect(maskSensitiveFields({ name: 'A', nin: '123', nested: { Secret: 1 } }, ['nin', 'secret'])).toEqual({ name: 'A', nin: '[[SENSITIVE]]', nested: { Secret: '[[SENSITIVE]]' } });
  });
});

describe('templates and catalogue', () => {
  it('versions and falls back by locale', () => {
    expect(pickTemplate('record.summary', 'fr-FR')?.locale).toBe('fr');
    expect(pickTemplate('record.summary', 'pcm')?.locale).toBe('pcm');
    expect(pickTemplate('record.summary', 'de')?.locale).toBe('en');
    expect(pickTemplate('record.summary', 'en', [{ name: 'record.summary', version: 5, locale: 'en', body: 'x' }])?.version).toBe(5);
    expect(renderTemplate('Hi {{a}} {{b}}', { a: 'x' })).toBe('Hi x ');
  });
  it('uses the mock provider by default and respects config overrides', () => {
    const env = {} as NodeJS.ProcessEnv;
    expect(defaultModel('smart', MODEL_CATALOGUE, env)?.provider).toBe('mock');
    expect(defaultModel('smart', MODEL_CATALOGUE, { ANTHROPIC_API_KEY: 'k' } as NodeJS.ProcessEnv)?.id).toBe('claude-sonnet-5-5');
    expect(defaultModel('fast', MODEL_CATALOGUE, { ANTHROPIC_API_KEY: 'k' } as NodeJS.ProcessEnv)?.id).toBe('claude-haiku-5-5');
    expect(defaultModel('fast', MODEL_CATALOGUE, { ANTHROPIC_API_KEY: 'k', AI_MODEL_FAST: 'gpt-4.1-mini' } as NodeJS.ProcessEnv)?.id).toBe('gpt-4.1-mini');
  });
  it('filters by provider and region policy', () => {
    const env = { ANTHROPIC_API_KEY: 'k', OPENAI_API_KEY: 'k', GOOGLE_GENERATIVE_AI_API_KEY: 'k' } as NodeJS.ProcessEnv;
    const eu = eligibleModels({ ...DEFAULT_AI_SETTINGS, allowedRegions: ['global'] }, MODEL_CATALOGUE, env);
    expect(eu.every((m) => m.provider === 'google')).toBe(true);
    const only = eligibleModels({ ...DEFAULT_AI_SETTINGS, enabledModels: ['claude-haiku-5-5'] }, MODEL_CATALOGUE, env);
    expect(only.map((m) => m.id)).toEqual(['claude-haiku-5-5']);
  });
});

describe('gateway', () => {
  it('runs on the mock provider, redacts the prompt, restores the answer, audits and meters', async () => {
    const r = await s.gateway.complete({ ctx: t.ctx, purpose: 'test', tier: 'fast', messages: [{ role: 'user', content: 'Email ada@example.com about card 4111111111111111' }] });
    expect(r.provider).toBe('mock');
    expect(r.model).toBe('mock-fast');
    expect(r.text).toContain('ada@example.com');
    expect(r.redactions).toBe(2);
    expect(r.credits).toBeGreaterThan(0);
    const [log] = (await s.gateway.listCallLogs(t.ctx, 1)) as Array<{ prompt: unknown; response: string }>;
    expect(JSON.stringify(log?.prompt)).not.toContain('ada@example.com');
    expect(log?.response).not.toContain('ada@example.com');
    expect((await s.usage.summary(t.tenantId)) as { byKind: Array<{ kind: string }> }).toMatchObject({ byKind: expect.arrayContaining([expect.objectContaining({ kind: 'ai_tokens' })]) });
  });

  it('serves the second identical call from cache without usage', async () => {
    const req = { ctx: t.ctx, purpose: 'cache', messages: [{ role: 'user' as const, content: 'cache me please' }] };
    const a = await s.gateway.complete(req);
    const b = await s.gateway.complete(req);
    expect(a.cacheHit).toBe(false);
    expect(b.cacheHit).toBe(true);
    expect(b.credits).toBe(0);
    expect(b.text).toBe(a.text);
  });

  it('renders locale-specific prompt templates and structured output', async () => {
    const fr = { ...t.ctx, locale: 'fr' };
    const r = await s.gateway.complete({ ctx: fr, purpose: 'sum', prompt: { template: 'record.summary', vars: { object: 'person', context: '{}' } } });
    expect(r.text).toContain('Resumez');
    const j = await s.gateway.complete({ ctx: t.ctx, purpose: 'json', messages: [{ role: 'user', content: 'x' }], responseSchema: { type: 'object', properties: { score: { type: 'number' }, label: { type: 'string', enum: ['a', 'b'] } } } });
    expect(JSON.parse(j.text)).toEqual({ score: 0, label: 'a' });
  });

  it('classifies with the mock', async () => {
    const r = await s.gateway.complete({ ctx: t.ctx, purpose: 'classify', tier: 'fast', prompt: { template: 'classify', vars: { options: 'billing|sales|support', text: 'I want to buy sales seats' } } });
    expect(r.text).toBe('sales');
  });

  it('enforces the data policy', async () => {
    const t2 = await makeTenant(s.dbs, 'policy');
    await s.gateway.setSettings(t2.ctx, { allowedRegions: ['us'] }); // mock is region "local"
    await expect(s.gateway.complete({ ctx: t2.ctx, purpose: 'x', messages: [{ role: 'user', content: 'hi' }] })).rejects.toBeInstanceOf(AiPolicyError);
    await s.gateway.setSettings(t2.ctx, { allowedRegions: null, enabledModels: ['mock-fast'] });
    await expect(s.gateway.complete({ ctx: t2.ctx, purpose: 'x', model: 'mock-smart', messages: [{ role: 'user', content: 'hi' }] })).rejects.toBeInstanceOf(AiPolicyError);
    expect((await s.gateway.complete({ ctx: t2.ctx, purpose: 'x', tier: 'smart', messages: [{ role: 'user', content: 'hi' }] })).model).toBe('mock-fast');
  });

  it('blocks calls over a usage quota or rate limit', async () => {
    const t3 = await makeTenant(s.dbs, 'limit');
    await s.usage.upsertLimit(t3.tenantId, { kind: 'rate', metric: 'ai_call', subjectType: 'tenant', subjectId: null, windowUnit: 'minute', maxValue: 2 });
    const msg = (n: number) => ({ ctx: t3.ctx, purpose: 'x', messages: [{ role: 'user' as const, content: `m${n}` }] });
    await s.gateway.complete(msg(1));
    await s.gateway.complete(msg(2));
    await expect(s.gateway.complete(msg(3))).rejects.toBeInstanceOf(AiLimitError);

    const t4 = await makeTenant(s.dbs, 'quota');
    await s.usage.upsertLimit(t4.tenantId, { kind: 'quota', metric: 'ai_tokens', subjectType: 'tenant', subjectId: null, windowUnit: 'day', maxValue: 5 });
    await s.gateway.complete({ ctx: t4.ctx, purpose: 'x', messages: [{ role: 'user', content: 'a fairly long message to use tokens' }] });
    await expect(s.gateway.complete({ ctx: t4.ctx, purpose: 'x', messages: [{ role: 'user', content: 'again' }] })).rejects.toMatchObject({ code: 'ai_limit' });
  });

  it('streams text then a final response', async () => {
    const events: string[] = [];
    let text = '';
    for await (const ev of s.gateway.stream({ ctx: t.ctx, purpose: 'stream', messages: [{ role: 'user', content: 'hello there ada@example.com' }] })) {
      events.push(ev.type);
      if (ev.type === 'text') text += ev.delta;
    }
    expect(events).toContain('done');
    expect(text).toBe('MOCK: hello there ada@example.com');
  });

  it('publishes newer tenant template versions', async () => {
    const v = await s.gateway.publishTemplate(t.ctx, 'record.summary', 'en', 'CUSTOM {{object}}');
    expect(v.version).toBe(2);
    const r = await s.gateway.complete({ ctx: t.ctx, purpose: 'sum', prompt: { template: 'record.summary', vars: { object: 'deal' } } });
    expect(r.text).toContain('CUSTOM deal');
  });

  it('isolates settings and logs by tenant', async () => {
    const other = await makeTenant(s.dbs, 'other');
    expect((await s.gateway.getSettings(other.tenantId)).allowedRegions).toBeNull();
    expect(await s.gateway.listCallLogs(other.ctx)).toHaveLength(0);
  });
});
