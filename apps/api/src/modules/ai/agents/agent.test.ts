import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildStack, Stack } from '../../../../test/s7/stack';
import { makeTenant, TestTenant } from '../../../../test/s7/helpers';
import type { KasuwaEvent } from '../../../core/events/events.types';
import { matchesCron } from './cron';

let s: Stack;
let t: TestTenant;
beforeAll(async () => {
  s = buildStack();
  t = await makeTenant(s.dbs, 'agent');
});
afterAll(() => s.close());

const ev = (type: string, recordId: string, actor: KasuwaEvent['actor'] = { type: 'user', id: randomUUID() }): KasuwaEvent => ({
  id: randomUUID(), tenantId: t.tenantId, type, object: 'person', recordId, payload: { record: { id: recordId } }, actor, createdAt: new Date().toISOString(),
});

describe('cron matcher', () => {
  it('matches fields, lists, ranges and steps', () => {
    const d = new Date(Date.UTC(2026, 10, 27, 9, 30));
    expect(matchesCron('30 9 * * *', d)).toBe(true);
    expect(matchesCron('*/15 9 * * *', d)).toBe(true);
    expect(matchesCron('0-10,30 * * * 5', d)).toBe(true);
    expect(matchesCron('31 9 * * *', d)).toBe(false);
    expect(matchesCron('bad', d)).toBe(false);
  });
});

describe('agents', () => {
  it('creates an agent as a role target and runs it with its own identity and tool allowlist', async () => {
    const roleId = randomUUID();
    await s.dbs.withTenantTx(t.ctx, async (tx) => {
      const { sql } = await import('drizzle-orm');
      await tx.execute(sql`insert into role (id, tenant_id, universal_id, label) values (${roleId}, ${t.tenantId}, ${randomUUID()}, 'Agent role')`);
    });
    const a = await s.agents.create(t.ctx, { name: 'Tidy', prompt: 'Keep people tidy', tools: ['update_record', 'get_record'], roleId });
    const { sql: q } = await import('drizzle-orm');
    const assigned = await s.dbs.withTenantTx(t.ctx, (tx) => tx.execute(q`select 1 from role_assignment where target_type = 'agent' and target_id = ${a.id}`));
    expect(assigned.rowCount).toBe(1);

    const rec = s.records.seed(t.ctx, 'person', { name: 'Before' });
    const ok = await s.agents.run(t.tenantId, a.id, `[[tool:update_record {"object":"person","id":"${rec.id}","data":{"name":"After"}}]]`);
    expect(ok.status).toBe('completed');
    expect((await s.records.get(t.ctx, 'person', rec.id!))?.name).toBe('After'); // no human approval for allowlisted tools

    // The role bounds the agent: deny update for agents only.
    s.perms.agentDeny = ['person:update'];
    const denied = await s.agents.run(t.tenantId, a.id, `[[tool:update_record {"object":"person","id":"${rec.id}","data":{"name":"Hacked"}}]]`);
    expect(denied.status).toBe('completed');
    expect((await s.records.get(t.ctx, 'person', rec.id!))?.name).toBe('After');
    const runs = (await s.agents.runs(t.ctx, a.id)) as Array<{ steps: Array<{ type: string; state?: string; content?: string }> }>;
    expect(JSON.stringify(runs[0]?.steps)).toContain('Forbidden');
    s.perms.agentDeny = [];

    // Tools outside the allowlist are not offered, so the model (mock) cannot call them.
    const out = await s.agents.run(t.tenantId, a.id, `[[tool:delete_record {"object":"person","id":"${rec.id}"}]]`);
    expect(out.status).toBe('completed');
    expect(s.records.calls).not.toContain('remove:person');
  });

  it('returns structured output when a response schema is set', async () => {
    const a = await s.agents.create(t.ctx, { name: 'Scorer', prompt: 'score', tools: [], responseSchema: { type: 'object', properties: { score: { type: 'number' }, tag: { type: 'string' } } } });
    const r = await s.agents.run(t.tenantId, a.id, 'rate this lead');
    expect(r.output).toEqual({ score: 0, tag: 'mock' });
  });

  it('pauses on a question and resumes with the answer', async () => {
    const a = await s.agents.create(t.ctx, { name: 'Asker', prompt: 'ask', tools: ['ask_question'] });
    const r = await s.agents.run(t.tenantId, a.id, '[[tool:ask_question {"question":"Which owner?"}]]');
    expect(r.status).toBe('paused');
    const done = await s.agents.resume(t.ctx, r.runId, r.approvalIds![0]!, { decision: 'approve', answer: 'Ngozi' });
    expect(done.status).toBe('completed');
    const [run] = (await s.agents.runs(t.ctx, a.id)) as Array<{ status: string; steps: unknown }>;
    expect(run?.status).toBe('completed');
  });

  it('throttles runs per agent per hour and logs the throttled run', async () => {
    const a = await s.agents.create(t.ctx, { name: 'Busy', prompt: 'x', tools: [] });
    s.agents.runsPerHour = 3;
    const results = [];
    for (let i = 0; i < 5; i++) results.push((await s.agents.run(t.tenantId, a.id, `go ${i}`)).status);
    s.agents.runsPerHour = 100;
    expect(results).toEqual(['completed', 'completed', 'completed', 'throttled', 'throttled']);
    const runs = (await s.agents.runs(t.ctx, a.id)) as Array<{ status: string }>;
    expect(runs.filter((r) => r.status === 'throttled')).toHaveLength(2);
  });

  it('triggers on record events, matching event and object', async () => {
    const a = await s.agents.create(t.ctx, { name: 'OnCreate', prompt: 'x', tools: [], triggers: [{ type: 'record_event', event: 'record.created', object: 'person' }] });
    await s.agents.onRecordEvent(ev('record.updated', randomUUID()));
    await s.agents.onRecordEvent({ ...ev('record.created', randomUUID()), object: 'company' });
    expect(await s.agents.runs(t.ctx, a.id)).toHaveLength(0);
    await s.agents.onRecordEvent(ev('record.created', randomUUID()));
    expect(await s.agents.runs(t.ctx, a.id)).toHaveLength(1);
  });

  it('skips self-caused events and trips the loop guard on agent-to-agent ping-pong', async () => {
    const a = await s.agents.create(t.ctx, { name: 'Self', prompt: 'x', tools: [], triggers: [{ type: 'record_event', event: 'record.updated' }] });
    const b = await s.agents.create(t.ctx, { name: 'Other', prompt: 'x', tools: [], triggers: [{ type: 'record_event', event: 'record.updated' }] });
    const rid = randomUUID();
    await s.agents.onRecordEvent(ev('record.updated', rid, { type: 'agent', id: a.id }));
    const aRuns = (await s.agents.runs(t.ctx, a.id)) as Array<{ status: string; error: string }>;
    expect(aRuns).toHaveLength(1);
    expect(aRuns[0]).toMatchObject({ status: 'skipped', error: 'self-caused event' });
    expect(await s.agents.runs(t.ctx, b.id)).toHaveLength(1); // b does react to a's change

    // Ping-pong: agent-caused changes on the same record keep coming; the breaker stops them.
    for (let i = 0; i < 8; i++) await s.agents.onRecordEvent(ev('record.updated', rid, { type: 'agent', id: b.id }));
    const guarded = ((await s.agents.runs(t.ctx, a.id)) as Array<{ error: string | null }>).filter((r) => r.error?.startsWith('loop guard'));
    expect(guarded.length).toBeGreaterThan(0);
    // A human edit is never blocked by the guard.
    await s.agents.onRecordEvent(ev('record.updated', rid));
  });

  it('batches events into one run', async () => {
    const a = await s.agents.create(t.ctx, { name: 'Batcher', prompt: 'x', tools: [], triggers: [{ type: 'record_event', event: 'record.created', batchSeconds: 30 }] });
    for (let i = 0; i < 4; i++) await s.agents.onRecordEvent(ev('record.created', randomUUID()));
    expect(await s.agents.runs(t.ctx, a.id)).toHaveLength(0);
    expect(await s.agents.flushBatches(Date.now())).toBe(0);
    expect(await s.agents.flushBatches(Date.now() + 60_000)).toBeGreaterThanOrEqual(1);
    const runs = (await s.agents.runs(t.ctx, a.id)) as Array<{ trigger: { kind: string; events: unknown[] } }>;
    expect(runs).toHaveLength(1);
    expect(runs[0]?.trigger.kind).toBe('batch');
    expect(runs[0]?.trigger.events).toHaveLength(4);
  });

  it('runs cron triggers once per minute', async () => {
    const t2 = await makeTenant(s.dbs, 'cron');
    const a = await s.agents.create(t2.ctx, { name: 'Nightly', prompt: 'x', tools: [], triggers: [{ type: 'cron', cron: '0 6 * * *' }] });
    const at = new Date(Date.UTC(2026, 10, 28, 6, 0));
    expect(await s.agents.tickCron(t2.tenantId, new Date(Date.UTC(2026, 10, 28, 7, 0)))).toBe(0);
    expect(await s.agents.tickCron(t2.tenantId, at)).toBe(1);
    expect(await s.agents.tickCron(t2.tenantId, at)).toBe(0);
    expect(await s.agents.runs(t2.ctx, a.id)).toHaveLength(1);
  });

  it('isolates agents by tenant', async () => {
    const other = await makeTenant(s.dbs, 'agentother');
    expect(await s.agents.list(other.ctx)).toHaveLength(0);
    const mine = (await s.agents.list(t.ctx))[0]!;
    await expect(s.agents.get(other.ctx, mine.id)).rejects.toThrow();
  });
});
