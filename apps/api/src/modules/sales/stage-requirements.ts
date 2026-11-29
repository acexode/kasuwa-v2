import type { Stage } from './pipelines.service';

/** A field counts as filled when it holds something a person would call an answer (0 and false are answers). */
export function isFilled(v: unknown): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === 'string') return v.trim() !== '';
  if (Array.isArray(v)) return v.some(isFilled);
  if (typeof v === 'object') return Object.entries(v as Record<string, unknown>).some(([k, x]) => k !== 'currencyCode' && isFilled(x));
  return true;
}

/** Fields the stage requires that the (merged) record leaves empty, in the order the admin listed them. */
export function missingRequiredFields(stage: Pick<Stage, 'requiredFields'>, record: Record<string, unknown>): string[] {
  return (stage.requiredFields ?? []).filter((f) => !isFilled(record[f]));
}

/**
 * Whether a move needs the target stage's requirements met. Backwards moves and moves to a lost stage never do;
 * a move into another pipeline, or a brand-new deal, is treated as forward.
 */
export function movePolicy(opts: { stages: Pick<Stage, 'key' | 'type'>[]; from: string | null; to: Pick<Stage, 'key' | 'type'>; pipelineChanged: boolean; isCreate: boolean }): 'enforce' | 'free' {
  if (opts.to.type === 'LOST') return 'free';
  if (opts.isCreate || opts.pipelineChanged || !opts.from) return 'enforce';
  const a = opts.stages.findIndex((s) => s.key === opts.from);
  const b = opts.stages.findIndex((s) => s.key === opts.to.key);
  return a >= 0 && b >= 0 && b < a ? 'free' : 'enforce';
}
