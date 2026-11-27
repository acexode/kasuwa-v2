import type { CausationChain, WorkflowDefinition } from '../shared';
import type { TriggerEvent, TriggerRegistry } from './registry';
import { checkLoopGuard, type ExecutionCounter, type LoopGuardConfig } from './loop-guard';
import { newRunState } from './executor';

export type ActiveWorkflow = { workflowId: string; versionId: string; definition: WorkflowDefinition };

export type RunQueuePort = {
  /** Persists the ENQUEUED run and enqueues the job. */
  enqueue(input: { workflowId: string; versionId: string; triggerType: string; recordId?: string; state: ReturnType<typeof newRunState> }): Promise<string>;
};

export type RouteResult = { started: { workflowId: string; runId: string }[]; blocked: { workflowId: string; reason: 'cycle' | 'depth' | 'rate' }[] };

/**
 * Event -> runs. For each ACTIVE workflow whose trigger matches, applies the loop guard and enqueues.
 * `event.causation` is the chain carried on the event payload by workflow-originated writes.
 */
export async function routeEvent(args: {
  event: TriggerEvent;
  workflows: ActiveWorkflow[];
  triggers: TriggerRegistry;
  queue: RunQueuePort;
  counter: ExecutionCounter;
  now: Date;
  guard?: Partial<LoopGuardConfig>;
}): Promise<RouteResult> {
  const result: RouteResult = { started: [], blocked: [] };
  for (const wf of args.workflows) {
    const trig = args.triggers.get(wf.definition.trigger.type);
    if (!trig || !trig.matches(wf.definition.trigger.settings, args.event, args.now)) continue;
    const decision = await checkLoopGuard({
      workflowId: wf.workflowId,
      recordKey: args.event.recordId ? `${args.event.object ?? ''}:${args.event.recordId}` : undefined,
      incoming: args.event.causation as CausationChain | undefined,
      counter: args.counter,
      config: args.guard,
    });
    if (!decision.allowed) {
      result.blocked.push({ workflowId: wf.workflowId, reason: decision.reason });
      continue;
    }
    const runId = await args.queue.enqueue({
      workflowId: wf.workflowId,
      versionId: wf.versionId,
      triggerType: wf.definition.trigger.type,
      recordId: args.event.recordId,
      state: newRunState(wf.definition, trig.buildPayload(args.event), decision.causation),
    });
    result.started.push({ workflowId: wf.workflowId, runId });
  }
  return result;
}

/** Runs to delete: beyond the newest `keep` per workflow, or finished more than `maxAgeDays` ago. */
export function runsToPrune(runs: { id: string; finishedAt?: string; createdAt: string; status: string }[], now: Date, keep = 1000, maxAgeDays = 14): string[] {
  const sorted = [...runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const cutoff = now.getTime() - maxAgeDays * 86_400_000;
  const prune: string[] = [];
  sorted.forEach((r, i) => {
    if (r.status === 'RUNNING' || r.status === 'WAITING' || r.status === 'ENQUEUED') return;
    const old = new Date(r.finishedAt ?? r.createdAt).getTime() < cutoff;
    if (i >= keep || old) prune.push(r.id);
  });
  return prune;
}

/** RUNNING runs whose heartbeat is older than `staleMs` belong to a dead worker and must be re-enqueued. */
export function staleRuns(runs: { id: string; status: string; heartbeatAt?: string }[], now: Date, staleMs = 5 * 60_000): string[] {
  return runs.filter((r) => r.status === 'RUNNING' && r.heartbeatAt && now.getTime() - new Date(r.heartbeatAt).getTime() > staleMs).map((r) => r.id);
}

/** Per-tenant concurrency gate for workers. A Redis-backed implementation reuses this interface. */
export class TenantConcurrencyLimiter {
  private readonly active = new Map<string, number>();
  constructor(private readonly limit = 5) {}
  tryAcquire(tenantId: string): boolean {
    const n = this.active.get(tenantId) ?? 0;
    if (n >= this.limit) return false;
    this.active.set(tenantId, n + 1);
    return true;
  }
  release(tenantId: string): void {
    const n = (this.active.get(tenantId) ?? 1) - 1;
    if (n <= 0) this.active.delete(tenantId);
    else this.active.set(tenantId, n);
  }
}
