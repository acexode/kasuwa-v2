import type { z } from 'zod';
import type { EnginePorts } from '../ports';
import type { StepWait, WorkflowRunState, WorkflowStep } from '../shared';

export type ActionContext = {
  ports: EnginePorts;
  tenantId: string;
  workflowId: string;
  runId: string;
  step: WorkflowStep;
  state: WorkflowRunState;
  /** Template scope: `{ trigger, steps: { <id>: { output } }, iterator? }`. */
  scope: Record<string, unknown>;
};

export type ActionOutcome =
  | { kind: 'ok'; output?: unknown; logs?: string[] }
  /** if_else */
  | { kind: 'branch'; branch: 'true' | 'false'; output?: unknown }
  /** filter did not match: this path ends successfully, successors are skipped */
  | { kind: 'halt'; output?: unknown }
  | { kind: 'wait'; wait: StepWait; output?: unknown }
  | { kind: 'iterate'; items: unknown[] };

export type ActionHandler = {
  type: string;
  /** Optional zod schema for the (template-resolved) settings. */
  settings?: z.ZodType;
  run(settings: Record<string, unknown>, ctx: ActionContext): Promise<ActionOutcome>;
  /** Called when a waiting step is resumed. Default: output = payload. */
  resume?(settings: Record<string, unknown>, ctx: ActionContext, payload: unknown): Promise<ActionOutcome>;
};

/** Other streams call `register()` at module init (S6: email trigger, S7: ai steps, S8: app actions). */
export class ActionRegistry {
  private readonly handlers = new Map<string, ActionHandler>();
  register(handler: ActionHandler): void {
    if (this.handlers.has(handler.type)) throw new Error(`action already registered: ${handler.type}`);
    this.handlers.set(handler.type, handler);
  }
  get(type: string): ActionHandler | undefined { return this.handlers.get(type); }
  types(): string[] { return [...this.handlers.keys()]; }
}

/** An event the trigger matchers are evaluated against. */
export type TriggerEvent = {
  type: string;
  object?: string;
  recordId?: string;
  payload: Record<string, unknown>;
  causation?: { workflowIds: string[]; depth: number };
};

export type TriggerDefinition = {
  type: string;
  settings?: z.ZodType;
  /** Does this event start the workflow? Pure, synchronous. */
  matches(settings: Record<string, unknown>, event: TriggerEvent, now: Date): boolean;
  /** Builds the `trigger` value placed in the run scope. */
  buildPayload(event: TriggerEvent): unknown;
  /** Outbox event types (other than `record.*`, which are always routed) that this trigger listens to. */
  eventTypes?: string[];
};

export class TriggerRegistry {
  private readonly defs = new Map<string, TriggerDefinition>();
  register(def: TriggerDefinition): void {
    if (this.defs.has(def.type)) throw new Error(`trigger already registered: ${def.type}`);
    this.defs.set(def.type, def);
  }
  get(type: string): TriggerDefinition | undefined { return this.defs.get(type); }
  types(): string[] { return [...this.defs.keys()]; }
  /** True when some registered trigger declared interest in this outbox event type. */
  listensTo(eventType: string): boolean {
    for (const d of this.defs.values()) if (d.eventTypes?.includes(eventType)) return true;
    return false;
  }
}
