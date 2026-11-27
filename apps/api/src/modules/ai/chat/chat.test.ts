import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildStack, Stack } from '../../../../test/s7/stack';
import { makeTenant, TestTenant } from '../../../../test/s7/helpers';
import { ChatEvent } from './loop';

let s: Stack;
let t: TestTenant;
beforeAll(async () => {
  s = buildStack();
  t = await makeTenant(s.dbs, 'chat');
});
afterAll(() => s.close());

async function collect(gen: AsyncGenerator<ChatEvent>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}
const types = (ev: ChatEvent[]) => ev.map((e) => e.type);

describe('chat', () => {
  it('streams a plain reply, persists messages and generates a title', async () => {
    const th = await s.chat.createThread(t.ctx);
    const ev = await collect(s.chat.send(t.ctx, th.id, { text: 'Hello Kasuwa please help me today' }));
    expect(types(ev)).toContain('text');
    expect(ev.at(-1)?.type).toBe('done');
    const msgs = (await s.chat.messages(t.ctx, th.id)) as Array<{ role: string }>;
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect((await s.chat.getThread(t.ctx, th.id)).title).toBe('Hello Kasuwa please help me today');
  });

  it('runs read tools immediately and returns results to the model', async () => {
    const rec = s.records.seed(t.ctx, 'person', { name: 'Ada Obi', email: 'ada@example.com', nin: '99999' });
    const th = await s.chat.createThread(t.ctx);
    const ev = await collect(s.chat.send(t.ctx, th.id, { text: `[[tool:get_record {"object":"person","id":"${rec.id}"}]]` }));
    const res = ev.find((e) => e.type === 'tool_result') as Extract<ChatEvent, { type: 'tool_result' }>;
    expect(res.state).toBe('done');
    expect(res.content).toContain('Ada Obi');
    expect(res.content).toContain('[[SENSITIVE]]');
    expect(res.content).not.toContain('99999');
    expect(ev.at(-1)?.type).toBe('done');
  });

  it('pauses write tools for approval, then executes on approve (with edited args)', async () => {
    const rec = s.records.seed(t.ctx, 'person', { name: 'Old Name' });
    const th = await s.chat.createThread(t.ctx);
    const ev = await collect(s.chat.send(t.ctx, th.id, { text: `[[tool:update_record {"object":"person","id":"${rec.id}","data":{"name":"New Name"}}]]` }));
    const ap = ev.find((e) => e.type === 'approval_required') as Extract<ChatEvent, { type: 'approval_required' }>;
    expect(ap).toBeTruthy();
    expect(ev.some((e) => e.type === 'done')).toBe(false);
    expect((await s.records.get(t.ctx, 'person', rec.id!))?.name).toBe('Old Name');
    expect(s.records.calls).not.toContain('update:person');

    const after = await collect(s.chat.decide(t.ctx, ap.approvalId, { decision: 'approve', editedArgs: { object: 'person', id: rec.id, data: { name: 'Edited Name' } } }));
    expect(after.at(-1)?.type).toBe('done');
    expect((await s.records.get(t.ctx, 'person', rec.id!))?.name).toBe('Edited Name');
    await expect(collect(s.chat.decide(t.ctx, ap.approvalId, { decision: 'approve' }))).rejects.toThrow();
  });

  it('does not run a rejected write', async () => {
    const th = await s.chat.createThread(t.ctx);
    const ev = await collect(s.chat.send(t.ctx, th.id, { text: '[[tool:create_record {"object":"person","data":{"name":"Ghost"}}]]' }));
    const ap = ev.find((e) => e.type === 'approval_required') as Extract<ChatEvent, { type: 'approval_required' }>;
    const after = await collect(s.chat.decide(t.ctx, ap.approvalId, { decision: 'reject' }));
    expect(after.find((e) => e.type === 'tool_result')).toMatchObject({ state: 'rejected' });
    expect(s.records.calls).not.toContain('create:person');
    expect((await s.chat.pendingApprovals(t.ctx, th.id)).length).toBe(0);
  });

  it('waits for every pending approval before resuming', async () => {
    const th = await s.chat.createThread(t.ctx);
    const ev = await collect(s.chat.send(t.ctx, th.id, { text: '[[tool:create_record {"object":"person","data":{"name":"A"}}]] [[tool:create_record {"object":"person","data":{"name":"B"}}]]' }));
    const aps = ev.filter((e) => e.type === 'approval_required') as Array<Extract<ChatEvent, { type: 'approval_required' }>>;
    expect(aps).toHaveLength(2);
    const first = await collect(s.chat.decide(t.ctx, aps[0]!.approvalId, { decision: 'approve' }));
    expect(first.some((e) => e.type === 'done')).toBe(false);
    const second = await collect(s.chat.decide(t.ctx, aps[1]!.approvalId, { decision: 'approve' }));
    expect(second.at(-1)?.type).toBe('done');
  });

  it('enforces object permissions inside tools (the model cannot exceed the user)', async () => {
    s.perms.deny = ['company:read'];
    const th = await s.chat.createThread(t.ctx);
    const ev = await collect(s.chat.send(t.ctx, th.id, { text: '[[tool:search_records {"object":"company","query":"x"}]]' }));
    const res = ev.find((e) => e.type === 'tool_result') as Extract<ChatEvent, { type: 'tool_result' }>;
    expect(res.state).toBe('error');
    expect(res.content).toContain('Forbidden');
    s.perms.deny = [];
  });

  it('hides tools whose permission flag the user lacks', async () => {
    const limited = { ...t.ctx, permissionFlags: new Set(['AI']) };
    const names = s.registry.visible(limited).map((x) => x.name);
    expect(names).toContain('get_record');
    expect(names).not.toContain('run_workflow');
    expect(names).not.toContain('web_search');
    const noAi = { ...t.ctx, permissionFlags: new Set<string>() };
    expect(s.registry.visible(noAi).map((x) => x.name)).not.toContain('get_record');
    expect(await s.registry.run('get_record', { object: 'person', id: '5c1c3f46-3f1a-4c83-9c4d-2f0b6d2a9f11' }, { ctx: noAi })).toMatchObject({ status: 'error' });
  });

  it('pausing tools wait for a human answer', async () => {
    const th = await s.chat.createThread(t.ctx);
    const ev = await collect(s.chat.send(t.ctx, th.id, { text: '[[tool:ask_question {"question":"Which region?"}]]' }));
    const ap = ev.find((e) => e.type === 'approval_required') as Extract<ChatEvent, { type: 'approval_required' }>;
    expect(ap.kind).toBe('pause');
    const after = await collect(s.chat.decide(t.ctx, ap.approvalId, { decision: 'approve', answer: 'Lagos' }));
    expect(after.find((e) => e.type === 'tool_result')).toMatchObject({ content: expect.stringContaining('Lagos') });
  });

  it('loads skills on demand and via @skill chips', async () => {
    const th = await s.chat.createThread(t.ctx);
    const ev = await collect(s.chat.send(t.ctx, th.id, { text: '[[tool:load_skill {"name":"deal-review"}]]' }));
    expect((ev.find((e) => e.type === 'tool_result') as Extract<ChatEvent, { type: 'tool_result' }>).content).toContain('Deal review');
    const list = await s.skills.list(t.ctx);
    expect(list.map((x) => x.name)).toEqual(expect.arrayContaining(['deal-review', 'meeting-prep', 'crm-hygiene', 'record-summary', 'qa-review']));
    const th2 = await s.chat.createThread(t.ctx);
    await collect(s.chat.send(t.ctx, th2.id, { text: 'hi', skills: ['meeting-prep'] }));
    const logs = (await s.gateway.listCallLogs(t.ctx, 3)) as Array<{ prompt: { purpose?: string } }>;
    expect(JSON.stringify(logs.find((l) => l.prompt.purpose === 'chat'))).toContain('Meeting prep');
  });

  it('puts @record mentions into context and masks sensitive fields', async () => {
    const rec = s.records.seed(t.ctx, 'person', { name: 'Mention Me', nin: '77777' });
    const th = await s.chat.createThread(t.ctx);
    await collect(s.chat.send(t.ctx, th.id, { text: 'who is this', mentions: [{ object: 'person', id: rec.id! }] }));
    const logs = (await s.gateway.listCallLogs(t.ctx, 3)) as Array<{ prompt: { purpose?: string } }>;
    const p = JSON.stringify(logs.find((l) => l.prompt.purpose === 'chat')?.prompt);
    expect(p).toContain('Mention Me');
    expect(p).not.toContain('77777');
  });

  it('shares threads read-only, and hides them from other members and tenants', async () => {
    const th = await s.chat.createThread(t.ctx);
    await collect(s.chat.send(t.ctx, th.id, { text: 'private note' }));
    const colleague = await colleagueOf(t);
    await expect(s.chat.getThread(colleague, th.id)).rejects.toThrow();
    await s.chat.share(t.ctx, th.id, [colleague.memberId!]);
    expect((await s.chat.getThread(colleague, th.id)).shared).toBe(true);
    expect((await s.chat.listThreads(colleague)).map((x) => x.id)).toContain(th.id);
    await expect(collect(s.chat.send(colleague, th.id, { text: 'hijack' }))).rejects.toThrow();
    await expect(s.chat.share(colleague, th.id, [])).rejects.toThrow();

    const other = await makeTenant(s.dbs, 'chatother');
    await expect(s.chat.getThread(other.ctx, th.id)).rejects.toThrow();
    expect(await s.chat.listThreads(other.ctx)).toHaveLength(0);
  });

  it('uses the lazy catalogue when many tools are visible', async () => {
    const t2 = await makeTenant(s.dbs, 'lazy');
    for (let i = 0; i < 20; i++) {
      s.registry.upsert({ name: `ext_tool_${i}`, description: `external helper ${i} zebra`, schema: (await import('zod')).z.object({}), kind: 'read', execute: async () => ({ ok: i }) });
    }
    const th = await s.chat.createThread(t2.ctx);
    const ev = await collect(s.chat.send(t2.ctx, th.id, { text: '[[tool:search_tools {"query":"zebra"}]]' }));
    expect((ev.find((e) => e.type === 'tool_result') as Extract<ChatEvent, { type: 'tool_result' }>).content).toContain('ext_tool_3');
    s.registry.unregisterPrefix('ext_tool_');
  });
});

async function colleagueOf(t: TestTenant) {
  const { randomUUID } = await import('node:crypto');
  const userId = randomUUID();
  const memberId = randomUUID();
  const { dbs } = s;
  await dbs.ownerPool.query(`insert into "user" (id, email, password_hash, name) values ($1,$2,'x','c')`, [userId, `${userId}@example.com`]);
  const c = await dbs.ownerPool.connect();
  try {
    await c.query('begin');
    await c.query(`select set_config('app.tenant_id', $1, true)`, [t.tenantId]);
    await c.query(`insert into tenant_member (id, tenant_id, user_id) values ($1,$2,$3)`, [memberId, t.tenantId, userId]);
    await c.query('commit');
  } finally {
    c.release();
  }
  return { ...t.ctx, userId, memberId, actor: { type: 'user' as const, id: userId } };
}
