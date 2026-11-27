import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildStack, Stack } from '../../../../test/s7/stack';
import { makeTenant, TestTenant } from '../../../../test/s7/helpers';
import { isAiConfigured } from '../gateway/gateway.service';
import { DEFAULT_AI_SETTINGS } from '../gateway/gateway.service';
import { ChatEvent } from './loop';

let s: Stack;
let t: TestTenant;
let other: TestTenant;
beforeAll(async () => {
  s = buildStack();
  t = await makeTenant(s.dbs, 'w9b');
  other = await makeTenant(s.dbs, 'w9b-other');
});
afterAll(() => s.close());

async function collect(gen: AsyncGenerator<ChatEvent>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}
const result = (ev: ChatEvent[]) => ev.find((e) => e.type === 'tool_result') as Extract<ChatEvent, { type: 'tool_result' }>;

describe('view and selection context', () => {
  it('reaches read_view and returns only this tenant, masked', async () => {
    s.records.seed(t.ctx, 'person', { name: 'Ada Mine', nin: '11111' });
    s.records.seed(other.ctx, 'person', { name: 'Zed Theirs' });
    const th = await s.chat.createThread(t.ctx);
    const ev = await collect(s.chat.send(t.ctx, th.id, { text: '[[tool:read_view {}]]', context: { view: { object: 'person', name: 'My people', count: 1, filter: { name: { contains: 'Ada' } } } } }));
    const r = result(ev);
    expect(r.state).toBe('done');
    expect(r.content).toContain('Ada Mine');
    expect(r.content).toContain('My people');
    expect(r.content).not.toContain('Zed Theirs');
    expect(r.content).not.toContain('11111');
  });

  it('puts the view and selection into the system prompt, and errors without a view', async () => {
    const rec = s.records.seed(t.ctx, 'person', { name: 'Sel One' });
    const th = await s.chat.createThread(t.ctx);
    await collect(s.chat.send(t.ctx, th.id, { text: 'what is selected', context: { view: { object: 'person', name: 'All', filter: {} }, selection: { object: 'person', ids: [rec.id!] } } }));
    const logs = (await s.gateway.listCallLogs(t.ctx, 3)) as Array<{ prompt: { purpose?: string } }>;
    const p = JSON.stringify(logs.find((l) => l.prompt.purpose === 'chat')?.prompt);
    expect(p).toContain(rec.id);
    expect(p).toContain('selected 1 person');
    const th2 = await s.chat.createThread(t.ctx);
    const ev = await collect(s.chat.send(t.ctx, th2.id, { text: '[[tool:read_view {}]]' }));
    expect(result(ev).state).toBe('error');
  });

  it('respects object permissions for the view', async () => {
    s.perms.deny = ['person:read'];
    const th = await s.chat.createThread(t.ctx);
    const ev = await collect(s.chat.send(t.ctx, th.id, { text: '[[tool:read_view {}]]', context: { view: { object: 'person', name: 'x' } } }));
    expect(result(ev).state).toBe('error');
    s.perms.deny = [];
  });

  it('bulk update waits for approval with a count in the preview, then updates each record', async () => {
    const a = s.records.seed(t.ctx, 'person', { name: 'A', email: 'a@x.com' });
    const b = s.records.seed(t.ctx, 'person', { name: 'B', email: 'b@x.com' });
    const th = await s.chat.createThread(t.ctx);
    const ev = await collect(s.chat.send(t.ctx, th.id, { text: `[[tool:bulk_update_records {"object":"person","ids":["${a.id}","${b.id}"],"data":{"email":"z@x.com"}}]]` }));
    const ap = ev.find((e) => e.type === 'approval_required') as Extract<ChatEvent, { type: 'approval_required' }>;
    expect(ap.summary).toContain('2 person');
    expect((await s.records.get(t.ctx, 'person', a.id!))?.email).toBe('a@x.com');
    await collect(s.chat.decide(t.ctx, ap.approvalId, { decision: 'approve' }));
    expect((await s.records.get(t.ctx, 'person', a.id!))?.email).toBe('z@x.com');
    expect((await s.records.get(t.ctx, 'person', b.id!))?.email).toBe('z@x.com');
  });
});

describe('suggest_filter', () => {
  const run = (args: unknown, ctx = t.ctx) => s.registry.run('suggest_filter', args, { ctx });

  it('returns a valid DSL filter for the object', async () => {
    const out = await run({ object: 'person', filter: { and: [{ name: { contains: 'Ada' } }, { email: { isNotEmpty: true } }] }, summary: 'Ada with email' });
    expect(out).toMatchObject({ status: 'ok', result: { kind: 'view_filter', object: 'person', summary: 'Ada with email' } });
  });

  it('rejects malformed DSL, unknown fields and sensitive fields', async () => {
    expect(await run({ object: 'person', filter: { name: { nonsense: 1 } } })).toMatchObject({ status: 'error' });
    expect(await run({ object: 'person', filter: { nope: { eq: 1 } } })).toMatchObject({ status: 'error', error: expect.stringContaining('nope') });
    expect(await run({ object: 'person', filter: { nin: { eq: '1' } } })).toMatchObject({ status: 'error' });
  });

  it('is limited by the actor permissions', async () => {
    s.perms.deny = ['person:read'];
    expect(await run({ object: 'person', filter: { name: { contains: 'x' } } })).toMatchObject({ status: 'error' });
    s.perms.deny = [];
    const noAi = { ...t.ctx, permissionFlags: new Set<string>() };
    expect(await run({ object: 'person', filter: {} }, noAi)).toMatchObject({ status: 'error' });
  });
});

describe('isAiConfigured', () => {
  it('needs a real provider in production, and accepts the mock elsewhere', () => {
    expect(isAiConfigured(DEFAULT_AI_SETTINGS, { NODE_ENV: 'production' })).toBe(false);
    expect(isAiConfigured(DEFAULT_AI_SETTINGS, { NODE_ENV: 'production', ANTHROPIC_API_KEY: 'k' })).toBe(true);
    expect(isAiConfigured(DEFAULT_AI_SETTINGS, { NODE_ENV: 'development' })).toBe(true);
    expect(isAiConfigured({ ...DEFAULT_AI_SETTINGS, enabledModels: [] }, { NODE_ENV: 'development' })).toBe(false);
  });
});
