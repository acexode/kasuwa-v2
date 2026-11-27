import type { TransitionDef } from '../shared';
import { checkGatedWrite, type GateViolation, type GatingFacts } from './blueprint';

/**
 * Proposed minimal pre-write hook contract for the records write path (S0 to adopt; S3 validation
 * rules register on the same registry). Hooks run inside the write transaction, before the UPDATE.
 */
export type PreWriteInput = {
  object: string;
  op: 'create' | 'update' | 'delete';
  id?: string;
  before: Record<string, unknown> | null;
  patch: Record<string, unknown>;
  actor: { type: string; id: string };
};

export class UnprocessableError extends Error {
  readonly status = 422;
  constructor(readonly violations: GateViolation[]) {
    super(violations.map((v) => `${v.field}: ${v.message}`).join('; '));
  }
}

export type PreWriteHook = { name: string; order?: number; run(input: PreWriteInput): Promise<void> };

export class PreWriteHookRegistry {
  private readonly hooks: PreWriteHook[] = [];
  register(h: PreWriteHook): void {
    this.hooks.push(h);
    this.hooks.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  }
  async run(input: PreWriteInput): Promise<void> {
    for (const h of this.hooks) await h.run(input);
  }
}

export type BlueprintDataPort = {
  transitions(object: string): Promise<TransitionDef[]>;
  facts(object: string, id: string | undefined, merged: Record<string, unknown>): Promise<Omit<GatingFacts, 'record' | 'now'>>;
};

/** Gating hook. Workflow/system actors do not bypass it: a gated move needs the same requirements. */
export function createBlueprintHook(port: BlueprintDataPort, now: () => Date = () => new Date()): PreWriteHook {
  return {
    name: 'blueprint-gating',
    order: 50,
    async run(input) {
      if (input.op !== 'update') return;
      const defs = await port.transitions(input.object);
      if (!defs.length) return;
      const merged = { ...(input.before ?? {}), ...input.patch };
      const base = await port.facts(input.object, input.id, merged);
      const violations = checkGatedWrite(defs, input.object, input.before, input.patch, (record) => ({ ...base, record, now: now() }));
      if (violations.length) throw new UnprocessableError(violations);
    },
  };
}
