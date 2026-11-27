import type { EnginePorts } from '../ports';
import type { ActionContext, ActionOutcome, ActionRegistry } from './registry';
import { resolveTemplates } from './template';
import type { StepRunState, WorkflowDefinition, WorkflowRunState, WorkflowRunStatus, WorkflowStep } from '../shared';

export const MAX_ITERATIONS = 10_000;
export const DEFAULT_SLICE = 50;

export type ExecDeps = {
  registry: ActionRegistry;
  ports: EnginePorts;
  tenantId: string;
  workflowId: string;
  runId: string;
  /** Persist after every step so a crashed worker can resume. */
  persist?: (state: WorkflowRunState, status: WorkflowRunStatus) => Promise<void>;
  /** Steps per slice before yielding for re-enqueue. */
  slice?: number;
  /** Backoff between step retries; tests inject a no-op. */
  sleep?: (ms: number) => Promise<void>;
  /** Polled between steps so Stop takes effect promptly. */
  isStopped?: () => Promise<boolean>;
};

export type ExecResult = { status: WorkflowRunStatus; state: WorkflowRunState; yielded: boolean };

export function newRunState(def: WorkflowDefinition, trigger: unknown, causation = { workflowIds: [] as string[], depth: 0 }): WorkflowRunState {
  return { trigger, steps: {}, pending: [...def.trigger.nextStepIds], stepsExecuted: 0, causation };
}

const now = (d: ExecDeps): string => d.ports.clock.now().toISOString();
const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function scopeOf(state: WorkflowRunState, extra?: Record<string, unknown>): Record<string, unknown> {
  const steps: Record<string, unknown> = {};
  for (const [id, s] of Object.entries(state.steps)) steps[id] = { output: s.output, status: s.status };
  return { trigger: state.trigger, steps, ...extra };
}

type StepOutcome =
  | { kind: 'done'; next: string[]; outcome: ActionOutcome | null }
  | { kind: 'wait' }
  | { kind: 'failed' };

async function execStep(def: WorkflowDefinition, step: WorkflowStep, state: WorkflowRunState, d: ExecDeps, extraScope?: Record<string, unknown>, resumePayload?: { payload: unknown }): Promise<StepOutcome> {
  const handler = d.registry.get(step.type);
  const st: StepRunState = state.steps[step.id] ?? { status: 'PENDING', attempts: 0, logs: [] };
  state.steps[step.id] = st;
  st.startedAt ??= now(d);
  const maxAttempts = step.retries + 1;
  while (true) {
    st.status = 'RUNNING';
    st.attempts += 1;
    try {
      if (!handler) throw new Error(`unknown step type ${step.type}`);
      const scope = scopeOf(state, extraScope);
      const settings = resolveTemplates(step.settings, scope);
      if (handler.settings) {
        const parsed = handler.settings.safeParse(settings);
        if (!parsed.success) throw new Error(`invalid settings: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
      }
      const ctx: ActionContext = { ports: d.ports, tenantId: d.tenantId, workflowId: d.workflowId, runId: d.runId, step, state, scope };
      const outcome = resumePayload
        ? handler.resume
          ? await handler.resume(settings, ctx, resumePayload.payload)
          : { kind: 'ok' as const, output: resumePayload.payload }
        : await handler.run(settings, ctx);
      return await applyOutcome(def, step, st, outcome, d, state, extraScope);
    } catch (e) {
      st.error = e instanceof Error ? e.message : String(e);
      st.logs.push(`attempt ${st.attempts} failed: ${st.error}`);
      if (st.attempts < maxAttempts) {
        await (d.sleep ?? defaultSleep)(Math.min(30_000, 1000 * 2 ** (st.attempts - 1)));
        continue;
      }
      st.status = 'FAILED';
      st.finishedAt = now(d);
      if (step.continueOnFailure) return { kind: 'done', next: step.nextStepIds, outcome: null };
      return { kind: 'failed' };
    }
  }
}

async function applyOutcome(def: WorkflowDefinition, step: WorkflowStep, st: StepRunState, outcome: ActionOutcome, d: ExecDeps, state: WorkflowRunState, extraScope?: Record<string, unknown>): Promise<StepOutcome> {
  st.error = undefined;
  if ('logs' in outcome && outcome.logs) st.logs.push(...outcome.logs);
  switch (outcome.kind) {
    case 'wait':
      st.status = 'WAITING';
      st.wait = outcome.wait;
      st.output = outcome.output;
      return { kind: 'wait' };
    case 'halt':
      st.status = 'SUCCESS';
      st.output = outcome.output;
      st.finishedAt = now(d);
      return { kind: 'done', next: [], outcome };
    case 'branch':
      st.status = 'SUCCESS';
      st.output = outcome.output ?? { branch: outcome.branch };
      st.finishedAt = now(d);
      return { kind: 'done', next: [...(step.branches?.[outcome.branch] ?? [])], outcome };
    case 'iterate': {
      if (outcome.items.length > MAX_ITERATIONS) throw new Error(`iterator exceeds ${MAX_ITERATIONS} items`);
      for (let i = 0; i < outcome.items.length; i++) {
        const r = await runSubgraph(def, step.body ?? [], state, d, { ...extraScope, iterator: { item: outcome.items[i], index: i, count: outcome.items.length } });
        if (r === 'wait') throw new Error('wait steps are not supported inside iterator bodies');
        if (r === 'failed') throw new Error(`iteration ${i} failed`);
      }
      st.status = 'SUCCESS';
      st.output = { count: outcome.items.length };
      st.finishedAt = now(d);
      return { kind: 'done', next: step.nextStepIds, outcome };
    }
    default:
      st.status = 'SUCCESS';
      st.output = outcome.output;
      st.finishedAt = now(d);
      return { kind: 'done', next: step.nextStepIds, outcome };
  }
}

/** Runs the steps reachable from `start` to completion (used for iterator bodies). */
async function runSubgraph(def: WorkflowDefinition, start: string[], state: WorkflowRunState, d: ExecDeps, extraScope: Record<string, unknown>): Promise<'ok' | 'wait' | 'failed'> {
  const queue = [...start];
  const byId = new Map(def.steps.map((s) => [s.id, s]));
  while (queue.length) {
    const step = byId.get(queue.shift()!);
    if (!step) continue;
    // Reset per-iteration state so retries/attempts count from zero.
    delete state.steps[step.id];
    const r = await execStep(def, step, state, d, extraScope);
    if (r.kind === 'wait') return 'wait';
    if (r.kind === 'failed') return 'failed';
    state.stepsExecuted += 1;
    queue.unshift(...r.next);
  }
  return 'ok';
}

/** Advances a run until it completes, fails, waits, or its slice is used up (yielded = re-enqueue). */
export async function runWorkflow(def: WorkflowDefinition, state: WorkflowRunState, d: ExecDeps): Promise<ExecResult> {
  const byId = new Map(def.steps.map((s) => [s.id, s]));
  const slice = d.slice ?? DEFAULT_SLICE;
  let ran = 0;
  const finish = async (status: WorkflowRunStatus, yielded = false): Promise<ExecResult> => {
    await d.persist?.(state, status);
    return { status, state, yielded };
  };
  while (state.pending.length) {
    if (await d.isStopped?.()) return stopRun(state, d);
    if (ran >= slice) return finish('RUNNING', true);
    const id = state.pending.shift()!;
    const step = byId.get(id);
    if (!step) continue;
    const r = await execStep(def, step, state, d);
    ran += 1;
    state.stepsExecuted += 1;
    if (r.kind === 'wait') {
      state.pending.unshift(id); // kept so a resume knows where it stopped
      return finish('WAITING');
    }
    if (r.kind === 'failed') {
      state.error = `step ${id} failed: ${state.steps[id]?.error ?? 'unknown'}`;
      return finish('FAILED');
    }
    state.pending.unshift(...r.next);
    await d.persist?.(state, 'RUNNING');
  }
  return finish('COMPLETED');
}

/** Completes a WAITING step with `payload` (event, form data, approval result, or timer fired) and continues. */
export async function resumeRun(def: WorkflowDefinition, state: WorkflowRunState, stepId: string, payload: unknown, d: ExecDeps): Promise<ExecResult> {
  const step = def.steps.find((s) => s.id === stepId);
  const st = state.steps[stepId];
  if (!step || !st || st.status !== 'WAITING') throw new Error(`step ${stepId} is not waiting`);
  if (state.pending[0] === stepId) state.pending.shift();
  const r = await execStep(def, step, state, d, undefined, { payload });
  if (r.kind === 'wait') {
    state.pending.unshift(stepId);
    return { status: 'WAITING', state, yielded: false };
  }
  if (r.kind === 'failed') {
    state.error = `step ${stepId} failed: ${st.error ?? 'unknown'}`;
    await d.persist?.(state, 'FAILED');
    return { status: 'FAILED', state, yielded: false };
  }
  state.pending.unshift(...r.next);
  return runWorkflow(def, state, d);
}

export async function stopRun(state: WorkflowRunState, d?: Pick<ExecDeps, 'persist'>): Promise<ExecResult> {
  for (const s of Object.values(state.steps)) if (s.status === 'WAITING' || s.status === 'RUNNING') s.status = 'STOPPED';
  state.pending = [];
  await d?.persist?.(state, 'STOPPED');
  return { status: 'STOPPED', state, yielded: false };
}

/** Re-queues the failed step of a FAILED run and continues from there. */
export async function retryRun(def: WorkflowDefinition, state: WorkflowRunState, d: ExecDeps): Promise<ExecResult> {
  const failed = Object.entries(state.steps).filter(([, s]) => s.status === 'FAILED').map(([id]) => id);
  if (!failed.length) throw new Error('run has no failed step');
  for (const id of failed) {
    const s = state.steps[id]!;
    s.status = 'PENDING';
    s.attempts = 0;
    s.error = undefined;
    state.pending.unshift(id);
  }
  state.error = undefined;
  return runWorkflow(def, state, d);
}
