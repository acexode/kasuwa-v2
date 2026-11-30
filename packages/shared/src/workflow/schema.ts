import { z } from 'zod';
import { FilterSchema as filterSchema } from '../filter/schema';

export const TRIGGER_TYPES = [
  'record.created', 'record.updated', 'record.deleted', 'record.upserted',
  'manual', 'cron', 'webhook', 'date_relative', 'form_submitted',
] as const;

/** Triggers added by other streams use `ext.<name>`; the registry validates their settings. */
export const triggerSchema = z.object({
  type: z.union([z.enum(TRIGGER_TYPES), z.string().regex(/^ext\./)]),
  settings: z.record(z.string(), z.unknown()).default({}),
  nextStepIds: z.array(z.string()).default([]),
});
export type WorkflowTrigger = z.infer<typeof triggerSchema>;

export const recordTriggerSettings = z.object({
  object: z.string(),
  fields: z.array(z.string()).optional(),
  filter: filterSchema.optional(),
});
export const manualTriggerSettings = z.object({
  object: z.string().optional(),
  availability: z.enum(['global', 'single', 'bulk']).default('single'),
  label: z.string().optional(),
});
export const cronTriggerSettings = z.object({ expression: z.string(), timeZone: z.string().optional() });
export const dateRelativeTriggerSettings = z.object({
  object: z.string(),
  field: z.string(),
  offsetDays: z.number().int(), // negative = before
  filter: filterSchema.optional(),
});
export const webhookTriggerSettings = z.object({
  requireApiKey: z.boolean().default(false),
  bodySchema: z.record(z.string(), z.unknown()).optional(),
});
export const formTriggerSettings = z.object({ formId: z.string() });

export const STEP_TYPES = [
  'create_record', 'update_record', 'delete_record', 'upsert_record', 'find_records', 'pick_record',
  'send_email', 'create_task', 'notify_member',
  'http_request', 'code', 'call_logic_function',
  'filter', 'if_else', 'iterator', 'delay', 'wait_for_event', 'form', 'approval',
  'ai_agent', 'ai_classify',
] as const;

export const stepSchema = z.object({
  id: z.string().min(1),
  name: z.string().default(''),
  /** Built-in step types or `ext.<name>` registered by other streams. */
  type: z.union([z.enum(STEP_TYPES), z.string().regex(/^ext\./)]),
  settings: z.record(z.string(), z.unknown()).default({}),
  /** Default successors. if_else uses `branches`; iterator runs `body` per item, then `nextStepIds`. */
  nextStepIds: z.array(z.string()).default([]),
  branches: z.object({ true: z.array(z.string()).default([]), false: z.array(z.string()).default([]) }).optional(),
  body: z.array(z.string()).optional(),
  retries: z.number().int().min(0).max(3).default(0),
  continueOnFailure: z.boolean().default(false),
});
export type WorkflowStep = z.infer<typeof stepSchema>;

export const VERSION_STATUSES = ['DRAFT', 'ACTIVE', 'DEACTIVATED', 'ARCHIVED'] as const;
export type WorkflowVersionStatus = (typeof VERSION_STATUSES)[number];

export const workflowDefinitionSchema = z.object({
  trigger: triggerSchema,
  steps: z.array(stepSchema),
});
export type WorkflowDefinition = z.infer<typeof workflowDefinitionSchema>;

export const RUN_STATUSES = ['ENQUEUED', 'RUNNING', 'WAITING', 'COMPLETED', 'FAILED', 'STOPPED'] as const;
export type WorkflowRunStatus = (typeof RUN_STATUSES)[number];
export const STEP_STATUSES = ['PENDING', 'RUNNING', 'WAITING', 'SUCCESS', 'FAILED', 'SKIPPED', 'STOPPED'] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

export type StepWait = { kind: 'delay' | 'event' | 'form' | 'approval'; until?: string; event?: string; match?: Record<string, unknown> };

export type StepRunState = {
  status: StepStatus;
  attempts: number;
  output?: unknown;
  error?: string;
  logs: string[];
  startedAt?: string;
  finishedAt?: string;
  wait?: StepWait;
};

export type CausationChain = { workflowIds: string[]; depth: number };

export type WorkflowRunState = {
  trigger: unknown;
  steps: Record<string, StepRunState>;
  /** Steps ready to execute, in order (a work queue; supports fan-out). */
  pending: string[];
  stepsExecuted: number;
  causation: CausationChain;
  error?: string;
};

/** Stable JSON used to hash a definition. Keys are sorted. */
export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .filter((k) => o[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

/** Static validation: unknown refs, unreachable steps, cycles in the step graph. */
export function validateGraph(def: WorkflowDefinition): string[] {
  const errors: string[] = [];
  const ids = new Set(def.steps.map((s) => s.id));
  if (ids.size !== def.steps.length) errors.push('duplicate step ids');
  const edges = (s: WorkflowStep): string[] => [
    ...s.nextStepIds, ...(s.branches?.true ?? []), ...(s.branches?.false ?? []), ...(s.body ?? []),
  ];
  for (const id of def.trigger.nextStepIds) if (!ids.has(id)) errors.push(`trigger -> unknown step ${id}`);
  for (const s of def.steps) for (const e of edges(s)) if (!ids.has(e)) errors.push(`${s.id} -> unknown step ${e}`);
  const state = new Map<string, 1 | 2>();
  const byId = new Map(def.steps.map((s) => [s.id, s]));
  const visit = (id: string): void => {
    const st = state.get(id);
    if (st === 2) return;
    if (st === 1) { errors.push(`cycle through ${id}`); return; }
    state.set(id, 1);
    const s = byId.get(id);
    if (s) for (const e of edges(s)) visit(e);
    state.set(id, 2);
  };
  for (const id of def.trigger.nextStepIds) visit(id);
  for (const s of def.steps) if (!state.has(s.id)) errors.push(`unreachable step ${s.id}`);
  return [...new Set(errors)];
}
