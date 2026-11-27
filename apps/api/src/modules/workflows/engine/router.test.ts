import { describe, expect, it } from 'vitest';
import { TriggerRegistry } from './registry';
import { registerBuiltinTriggers } from '../triggers/builtin';
import { MemoryCounter } from './loop-guard';
import { routeEvent, runsToPrune, staleRuns, TenantConcurrencyLimiter, type ActiveWorkflow } from './router';
import { workflowDefinitionSchema } from '../shared';

const triggers = new TriggerRegistry();
registerBuiltinTriggers(triggers);
const wf = (id: string, settings: Record<string, unknown>): ActiveWorkflow => ({ workflowId: id, versionId: `${id}-v1`, definition: workflowDefinitionSchema.parse({ trigger: { type: 'record.updated', settings, nextStepIds: [] }, steps: [] }) });
const now = new Date('2026-03-01T00:00:00Z');
const mkQueue = () => { const jobs: { workflowId: string; state: { causation: unknown; trigger: unknown } }[] = []; return { jobs, enqueue: async (i: { workflowId: string; state: { causation: unknown; trigger: unknown } }) => { jobs.push(i); return `run${jobs.length}`; } }; };

describe('routeEvent', () => {
  const event = { type: 'record.updated', object: 'opportunity', recordId: 'o1', payload: { after: { stage: 'won' }, changedFields: ['stage'] } };
  it('starts only matching workflows and carries causation', async () => {
    const q = mkQueue();
    const r = await routeEvent({ event, workflows: [wf('A', { object: 'opportunity' }), wf('B', { object: 'company' })], triggers, queue: q, counter: new MemoryCounter(), now });
    expect(r.started).toEqual([{ workflowId: 'A', runId: 'run1' }]);
    expect(q.jobs[0]!.state.causation).toEqual({ workflowIds: ['A'], depth: 1 });
    expect(q.jobs[0]!.state.trigger).toMatchObject({ record: { stage: 'won' } });
  });
  it('blocks A -> B -> A ping-pong through the carried chain', async () => {
    const q = mkQueue();
    const r = await routeEvent({ event: { ...event, causation: { workflowIds: ['A', 'B'], depth: 2 } }, workflows: [wf('A', { object: 'opportunity' })], triggers, queue: q, counter: new MemoryCounter(), now });
    expect(r.blocked).toEqual([{ workflowId: 'A', reason: 'cycle' }]);
    expect(q.jobs).toHaveLength(0);
  });
  it('rate-limits a hot record', async () => {
    const q = mkQueue();
    const counter = new MemoryCounter();
    const out = [];
    for (let i = 0; i < 3; i++) out.push(await routeEvent({ event, workflows: [wf('A', { object: 'opportunity' })], triggers, queue: q, counter, now, guard: { maxPerRecordPerHour: 2 } }));
    expect(out.map((r) => r.started.length)).toEqual([1, 1, 0]);
    expect(out[2]!.blocked[0]!.reason).toBe('rate');
  });
});

describe('maintenance helpers', () => {
  it('prunes beyond the cap or age, never active runs', () => {
    const runs = [
      { id: 'new', status: 'COMPLETED', createdAt: '2026-02-28T00:00:00Z', finishedAt: '2026-02-28T00:01:00Z' },
      { id: 'old', status: 'FAILED', createdAt: '2026-01-01T00:00:00Z', finishedAt: '2026-01-01T00:01:00Z' },
      { id: 'waiting-old', status: 'WAITING', createdAt: '2026-01-01T00:00:00Z' },
      { id: 'mid', status: 'COMPLETED', createdAt: '2026-02-27T00:00:00Z', finishedAt: '2026-02-27T00:01:00Z' },
    ];
    expect(runsToPrune(runs, now)).toEqual(['old']);
    expect(runsToPrune(runs, now, 1).sort()).toEqual(['mid', 'old']);
  });
  it('finds stale RUNNING runs', () => {
    expect(staleRuns([{ id: 'a', status: 'RUNNING', heartbeatAt: '2026-02-28T23:00:00Z' }, { id: 'b', status: 'RUNNING', heartbeatAt: '2026-02-28T23:59:00Z' }, { id: 'c', status: 'WAITING' }], now)).toEqual(['a']);
  });
  it('limits concurrency per tenant independently', () => {
    const l = new TenantConcurrencyLimiter(2);
    expect([l.tryAcquire('t1'), l.tryAcquire('t1'), l.tryAcquire('t1'), l.tryAcquire('t2')]).toEqual([true, true, false, true]);
    l.release('t1');
    expect(l.tryAcquire('t1')).toBe(true);
  });
});
