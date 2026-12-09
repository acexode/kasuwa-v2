import { UnprocessableEntityException } from '@nestjs/common';
import type { RecordWriteHook, RecordWriteHookInput } from '../../../core/records/write-hooks';
import type { TransitionDef } from '../shared';
import { appliedTransitions, checkGatedWrite, describeMissing, type GatingFacts } from './blueprint';

/** The write's transaction and context, so the port reads through the same transaction. */
export type HookEnv = Pick<RecordWriteHookInput, 'tx' | 'ctx'>;

export type BlueprintDataPort = {
  transitions(env: HookEnv, object: string): Promise<TransitionDef[]>;
  facts(env: HookEnv, object: string, id: string | undefined, merged: Record<string, unknown>): Promise<Omit<GatingFacts, 'record' | 'now'>>;
  /** Called inside the write transaction after a gated move passed: spend approvals and checklist ticks. */
  onApplied?(env: HookEnv, object: string, id: string | undefined, applied: TransitionDef[]): Promise<void>;
};

/**
 * Stage-gating write hook (registered on core's RecordWriteHookRegistry). Workflow and system actors do not
 * bypass it: a gated move needs the same requirements. Creating a record with an initial stage is allowed.
 */
export function createBlueprintHook(port: BlueprintDataPort, now: () => Date = () => new Date()): RecordWriteHook {
  return {
    id: 'blueprint-gating',
    objects: '*',
    ops: ['update'],
    order: 50,
    async run(input) {
      const defs = await port.transitions(input, input.object);
      if (!defs.length) return;
      const merged = { ...(input.before ?? {}), ...input.patch };
      const base = await port.facts(input, input.object, input.id, merged);
      const violations = checkGatedWrite(defs, input.object, input.before, input.patch, (record) => ({ ...base, record, now: now(), roleIds: input.ctx.roleIds }));
      if (violations.length) {
        throw new UnprocessableEntityException({
          message: violations.map((v) => v.message).join('; '),
          errors: violations.map((v) => ({ field: v.field, message: v.missing?.length ? `${v.message}: ${v.missing.map(describeMissing).join(', ')}` : v.message })),
        });
      }
      const applied = appliedTransitions(defs, input.object, input.before, input.patch);
      if (applied.length) await port.onApplied?.(input, input.object, input.id, applied);
    },
  };
}
