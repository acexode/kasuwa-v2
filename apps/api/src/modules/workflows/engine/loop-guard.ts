import type { CausationChain } from '../shared';

export type LoopGuardConfig = { maxDepth: number; maxPerRecordPerHour: number };
export const DEFAULT_LOOP_GUARD: LoopGuardConfig = { maxDepth: 5, maxPerRecordPerHour: 20 };

/** Counter store; Redis in production (INCR with 1h TTL), a Map in tests. */
export type ExecutionCounter = { hit(key: string, windowSeconds: number): Promise<number> };

export type GuardDecision = { allowed: true; causation: CausationChain } | { allowed: false; reason: 'cycle' | 'depth' | 'rate' };

/**
 * Called before a workflow is started by an event. `incoming` is the causation chain carried on the
 * event payload (set by workflow-originated writes); an empty chain means a human or external cause.
 */
export async function checkLoopGuard(args: {
  workflowId: string;
  recordKey?: string;
  incoming?: CausationChain;
  counter: ExecutionCounter;
  config?: Partial<LoopGuardConfig>;
}): Promise<GuardDecision> {
  const cfg = { ...DEFAULT_LOOP_GUARD, ...args.config };
  const chain = args.incoming ?? { workflowIds: [], depth: 0 };
  if (chain.workflowIds.includes(args.workflowId)) return { allowed: false, reason: 'cycle' };
  if (chain.depth + 1 > cfg.maxDepth) return { allowed: false, reason: 'depth' };
  if (args.recordKey) {
    const n = await args.counter.hit(`wf:${args.workflowId}:${args.recordKey}`, 3600);
    if (n > cfg.maxPerRecordPerHour) return { allowed: false, reason: 'rate' };
  }
  return { allowed: true, causation: { workflowIds: [...chain.workflowIds, args.workflowId], depth: chain.depth + 1 } };
}

export class MemoryCounter implements ExecutionCounter {
  private readonly m = new Map<string, number>();
  async hit(key: string): Promise<number> {
    const n = (this.m.get(key) ?? 0) + 1;
    this.m.set(key, n);
    return n;
  }
}
