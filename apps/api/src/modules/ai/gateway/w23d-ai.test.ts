import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AppConfig } from '../../../core/config/config';
import { EncryptionService } from '../../../core/crypto/encryption.service';
import { AiAdminService } from '../admin.service';
import { makeTenant, TestTenant } from '../../../../test/s7/helpers';
import { buildStack, Stack } from '../../../../test/s7/stack';
import { MODEL_CATALOGUE } from '../llm/catalogue';
import type { LlmProvider, LlmRequest, LlmResponse } from '../llm/types';
import { canUseSkill } from '../skills/skill.service';
import { ToolRegistry } from '../tools/registry';
import { AiGateway, DEFAULT_AI_SETTINGS, effectiveEnv, eligibleModels, pickFallback } from './gateway.service';

const reply = (text: string): LlmResponse => ({ text, toolCalls: [], usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 }, finish: 'stop' });
const failing = (id: string, seen: string[]): LlmProvider => ({
  id,
  async generate(req: LlmRequest) { seen.push(`${id}:${req.model}`); throw new Error(`${id} is down`); },
  // eslint-disable-next-line require-yield
  async *stream(req: LlmRequest) { seen.push(`${id}:${req.model}`); throw new Error(`${id} is down`); },
});
const working = (id: string, seen: string[]): LlmProvider => ({
  id,
  async generate(req: LlmRequest) { seen.push(`${id}:${req.model}`); return reply(`from ${id}`); },
  async *stream(req: LlmRequest) { seen.push(`${id}:${req.model}`); yield { type: 'text' as const, delta: `from ${id}` }; yield { type: 'done' as const, response: reply(`from ${id}`) }; },
});

describe('pure helpers', () => {
  it('pickFallback prefers another provider on the same tier and never the mock', () => {
    const smart = MODEL_CATALOGUE.find((m) => m.id === 'gpt-4.1')!;
    expect(pickFallback(smart, MODEL_CATALOGUE)?.provider).not.toBe('openai');
    expect(pickFallback(smart, MODEL_CATALOGUE)?.provider).not.toBe('mock');
    expect(pickFallback(smart, MODEL_CATALOGUE)?.tier).toBe('smart');
    expect(pickFallback(smart, [smart])).toBeUndefined();
    const onlyOpenAi = MODEL_CATALOGUE.filter((m) => m.provider === 'openai');
    expect(pickFallback(smart, onlyOpenAi)?.id).toBe('gpt-4.1-mini');
  });

  it('workspace keys make a provider available without leaking the key', () => {
    const settings = { ...DEFAULT_AI_SETTINGS, providerKeys: { google: { last4: 'abcd' } } };
    expect(eligibleModels(settings, MODEL_CATALOGUE, effectiveEnv(settings, {})).some((m) => m.provider === 'google')).toBe(true);
    expect(eligibleModels(DEFAULT_AI_SETTINGS, MODEL_CATALOGUE, effectiveEnv(DEFAULT_AI_SETTINGS, {})).some((m) => m.provider === 'google')).toBe(false);
    const env = effectiveEnv(settings, { GOOGLE_GENERATIVE_AI_API_KEY: 'platform' }, { google: { last4: 'abcd', enc: 'x' } }, () => 'workspace-secret');
    expect(env.GOOGLE_GENERATIVE_AI_API_KEY).toBe('workspace-secret');
  });

  it('a skill with no limit is open to everyone; otherwise one matching role or team is enough', () => {
    const open = { allowedRoleIds: [], allowedTeamIds: [] };
    expect(canUseSkill(open, { roleIds: [], teamIds: [] })).toBe(true);
    const limited = { allowedRoleIds: ['r1'], allowedTeamIds: ['t1'] };
    expect(canUseSkill(limited, { roleIds: [], teamIds: [] })).toBe(false);
    expect(canUseSkill(limited, { roleIds: ['r1'], teamIds: [] })).toBe(true);
    expect(canUseSkill(limited, { roleIds: [], teamIds: ['t1'] })).toBe(true);
    expect(canUseSkill(limited, { roleIds: ['r2'], teamIds: ['t2'] })).toBe(false);
  });
});

describe('per-tool approval', () => {
  const ctx = { tenantId: 'tenant-1', permissionFlags: new Set<string>(), actor: { type: 'user', id: 'u' } } as never;
  const make = () => {
    const reg = new ToolRegistry();
    let ran = 0;
    reg.register({ name: 'update_thing', description: 'w', schema: z.object({}), kind: 'write', needsApproval: true, execute: async () => { ran++; return 'ok'; } });
    reg.register({ name: 'read_thing', description: 'r', schema: z.object({}), kind: 'read', execute: async () => { ran++; return 'ok'; } });
    reg.setDisabledLoader(async () => []);
    return { reg, ran: () => ran };
  };

  it('follows the tool by default, and the workspace can force or skip the ask', async () => {
    const { reg, ran } = make();
    reg.setApprovalLoader(async () => ({}));
    expect((await reg.run('update_thing', {}, { ctx })).status).toBe('approval_required');
    expect((await reg.run('read_thing', {}, { ctx })).status).toBe('ok');

    const { reg: r2, ran: ran2 } = make();
    r2.setApprovalLoader(async () => ({ update_thing: 'never', read_thing: 'always' }));
    expect((await r2.run('update_thing', {}, { ctx })).status).toBe('ok');
    expect((await r2.run('read_thing', {}, { ctx })).status).toBe('approval_required');
    expect(ran()).toBe(1);
    expect(ran2()).toBe(1);
  });

  it('never skips the ask for tools that wait for a person', async () => {
    const reg = new ToolRegistry();
    reg.register({ name: 'ask_something', description: 'p', schema: z.object({}), kind: 'pause', execute: async () => 'answer' });
    reg.setDisabledLoader(async () => []);
    reg.setApprovalLoader(async () => ({ ask_something: 'never' }));
    expect((await reg.run('ask_something', {}, { ctx })).status).toBe('approval_required');
  });
});

describe('gateway fallback, workspace keys and skill scope (database)', () => {
  let s: Stack;
  let t: TestTenant;
  let crypto: EncryptionService;
  beforeAll(async () => {
    s = buildStack();
    t = await makeTenant(s.dbs, 'w23d-ai');
    crypto = new EncryptionService({ ENCRYPTION_KEY: randomBytes(32).toString('base64') } as AppConfig);
  });
  afterAll(() => s.close());

  const gatewayWith = (overrides: LlmProvider[]) => new AiGateway(s.dbs, s.usage, overrides, s.redis, undefined, crypto);
  const smartReq = () => ({ ctx: t.ctx, purpose: 'w23d', tier: 'smart' as const, cache: false, messages: [{ role: 'user' as const, content: 'hello' }] });

  it('stores a workspace key encrypted, shows only its last four characters, and removes it', async () => {
    const gw = gatewayWith([]);
    const info = await gw.setProviderKey(t.ctx, 'openai', { apiKey: 'sk-live-ABCD1234' });
    expect(info.last4).toBe('1234');
    const stored = await s.dbs.withTenantTx(t.ctx, (tx) => tx.execute(sql`select provider_keys from ai_settings`));
    expect(JSON.stringify(stored.rows[0]?.provider_keys)).not.toContain('ABCD');
    const settings = await gw.getSettings(t.tenantId);
    expect(settings.providerKeys.openai).toEqual({ last4: '1234' });
    expect(JSON.stringify(settings)).not.toContain('enc');
    expect((await gw.listModels(t.ctx)).find((m) => m.id === 'gpt-4.1')).toMatchObject({ available: true, ownKey: true });
    await gw.removeProviderKey(t.ctx, 'openai');
    expect((await gw.getSettings(t.tenantId)).providerKeys).toEqual({});
  });

  it('retries once on another provider when the main model fails, and says so', async () => {
    const seen: string[] = [];
    const gw = gatewayWith([failing('openai', seen), working('google', seen)]);
    await gw.setProviderKey(t.ctx, 'openai', { apiKey: 'sk-aaaaaaaa' });
    await gw.setProviderKey(t.ctx, 'google', { apiKey: 'g-bbbbbbbb' });
    await gw.setSettings(t.ctx, { enabledModels: ['gpt-4.1', 'gemini-2.5-pro'], defaultSmartModel: 'gpt-4.1', fallbackEnabled: false });
    await expect(gw.complete(smartReq())).rejects.toThrow('openai is down');

    seen.length = 0;
    await gw.setSettings(t.ctx, { fallbackEnabled: true });
    const r = await gw.complete(smartReq());
    expect(r.text).toBe('from google');
    expect(r.model).toBe('gemini-2.5-pro');
    expect(r.fellBackFrom).toBe('gpt-4.1');
    expect(seen).toEqual(['openai:gpt-4.1', 'google:gemini-2.5-pro']);
  });

  it('falls back while streaming only before any text has been sent', async () => {
    const seen: string[] = [];
    const gw = gatewayWith([failing('openai', seen), working('google', seen)]);
    let text = '';
    for await (const ev of gw.stream(smartReq())) if (ev.type === 'text') text += ev.delta;
    expect(text).toBe('from google');
  });

  it('gives up with the original error when there is nowhere to fall back to', async () => {
    const t2 = await makeTenant(s.dbs, 'w23d-ai2');
    const seen: string[] = [];
    const gw = gatewayWith([failing('openai', seen)]);
    await gw.setProviderKey(t2.ctx, 'openai', { apiKey: 'sk-cccccccc' });
    await gw.setSettings(t2.ctx, { enabledModels: ['gpt-4.1'], defaultSmartModel: 'gpt-4.1', fallbackEnabled: true });
    await expect(gw.complete({ ...smartReq(), ctx: t2.ctx })).rejects.toThrow('openai is down');
  });

  it('limits a skill to roles or teams for chat, while admins still see every skill', async () => {
    const roleId = randomUUID();
    await s.skills.upsert(t.ctx, { name: 'sales-only', label: 'Sales only', body: 'steps', allowedRoleIds: [roleId] });
    const outsider = { ...t.ctx, roleIds: [randomUUID()] };
    const insider = { ...t.ctx, roleIds: [roleId] };
    expect((await s.skills.list(outsider, { usableOnly: true })).some((x) => x.name === 'sales-only')).toBe(false);
    expect((await s.skills.list(insider, { usableOnly: true })).some((x) => x.name === 'sales-only')).toBe(true);
    expect((await s.skills.list(outsider)).some((x) => x.name === 'sales-only')).toBe(true);
    expect(await s.skills.getByName(outsider, 'sales-only')).toBeUndefined();
    expect((await s.skills.getByName(insider, 'sales-only'))?.allowedRoleIds).toEqual([roleId]);
    // Workflows and agents are not people; the limit does not apply to them.
    expect(await s.skills.getByName({ ...t.ctx, actor: { type: 'agent', id: 'a' } }, 'sales-only')).toBeDefined();
  });

  it('stores per-tool approval and reports the effective rule', async () => {
    const admin = new AiAdminService(s.dbs, s.gateway, s.registry, s.usage);
    admin.attach();
    const before = (await admin.listTools(t.ctx)).find((x) => x.name === 'update_record')!;
    expect(before.approval).toBe('default');
    await admin.setTool(t.ctx, 'update_record', { approval: 'never' });
    const after = (await admin.listTools(t.ctx)).find((x) => x.name === 'update_record')!;
    expect(after).toMatchObject({ approval: 'never', needsApproval: false, enabled: true });
    await expect(admin.setTool(t.ctx, 'ask_question', { approval: 'never' })).rejects.toThrow();
    await admin.setTool(t.ctx, 'update_record', { approval: 'default' });
  });
});
