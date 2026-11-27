import { describe, expect, it } from 'vitest';
import { checkLoopGuard, MemoryCounter } from './loop-guard';

describe('loop guard', () => {
  it('blocks cross-workflow cycles via the causation chain', async () => {
    const counter = new MemoryCounter();
    const a = await checkLoopGuard({ workflowId: 'A', recordKey: 'r1', counter });
    expect(a.allowed && a.causation).toEqual({ workflowIds: ['A'], depth: 1 });
    const b = await checkLoopGuard({ workflowId: 'B', incoming: a.allowed ? a.causation : undefined, counter });
    expect(b.allowed).toBe(true);
    const again = await checkLoopGuard({ workflowId: 'A', incoming: b.allowed ? b.causation : undefined, counter });
    expect(again).toEqual({ allowed: false, reason: 'cycle' });
  });
  it('enforces max depth', async () => {
    const r = await checkLoopGuard({ workflowId: 'Z', incoming: { workflowIds: ['a', 'b', 'c'], depth: 3 }, counter: new MemoryCounter(), config: { maxDepth: 3 } });
    expect(r).toEqual({ allowed: false, reason: 'depth' });
  });
  it('enforces executions per record per hour', async () => {
    const counter = new MemoryCounter();
    const cfg = { maxPerRecordPerHour: 3 };
    for (let i = 0; i < 3; i++) expect((await checkLoopGuard({ workflowId: 'A', recordKey: 'r', counter, config: cfg })).allowed).toBe(true);
    expect(await checkLoopGuard({ workflowId: 'A', recordKey: 'r', counter, config: cfg })).toEqual({ allowed: false, reason: 'rate' });
    expect((await checkLoopGuard({ workflowId: 'A', recordKey: 'other', counter, config: cfg })).allowed).toBe(true);
  });
});
