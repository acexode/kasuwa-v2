import { z } from 'zod';
import { evaluate, evaluateFilter, FilterSchema, parseExpression, transitionDefSchema, transitionRequirementsSchema, type Filter, type MissingRequirement, type TransitionDef, type TransitionOption } from '../shared';

/**
 * Stage conditions are written in the shared expression language (a string such as `amount > 1000 AND NOT ISBLANK(closeDate)`).
 * The earlier Filter DSL object is still accepted so blueprints saved before the switch keep working.
 */
export const gatingRequirementsSchema = transitionRequirementsSchema.extend({ condition: z.union([FilterSchema, z.string().trim().min(1)]).optional() });
export const gatingTransitionDefSchema = transitionDefSchema.extend({ requirements: gatingRequirementsSchema.default({ requiredFields: [], requiredAttachments: 0, checklist: [] }) });

const dig = (o: unknown, path: string[]): unknown => path.reduce<unknown>((a, k) => (a && typeof a === 'object' ? (a as Record<string, unknown>)[k] : undefined), o);

/** True when the condition holds for `record`. An expression must evaluate to exactly true; one that does not parse fails closed. */
export function conditionHolds(condition: unknown, record: Record<string, unknown>, now: Date): boolean {
  if (typeof condition === 'string') {
    try {
      return evaluate(parseExpression(condition), { get: (path) => dig(record, path), now }) === true;
    } catch {
      return false;
    }
  }
  return evaluateFilter(condition as Filter, record, now);
}

export type GatingFacts = {
  /** Merged record as it will look after the write (or as it is now, when listing transitions). */
  record: Record<string, unknown>;
  attachmentCount: number;
  /** Checklist item ids ticked for this record and transition. */
  checklistDone: Set<string>;
  /** Approval process ids already approved for this record + transition. */
  approvedProcessIds: Set<string>;
  /** When the record entered its current stage; used for the SLA flag. */
  enteredStageAt?: Date;
  now: Date;
  /** Roles held by the actor; when absent the role limit is not checked (listing without an actor). */
  roleIds?: string[];
};

const isEmpty = (v: unknown): boolean =>
  v == null || v === '' || (Array.isArray(v) && v.length === 0) ||
  (typeof v === 'object' && !Array.isArray(v) && Object.values(v as object).every(isEmpty));

export function missingRequirements(t: TransitionDef, f: GatingFacts): MissingRequirement[] {
  const r = t.requirements;
  const out: MissingRequirement[] = [];
  for (const field of r.requiredFields) {
    const v = field.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), f.record);
    if (isEmpty(v)) out.push({ kind: 'field', field });
  }
  if (r.requiredAttachments > f.attachmentCount) out.push({ kind: 'attachments', needed: r.requiredAttachments, have: f.attachmentCount });
  for (const item of r.checklist) if (!f.checklistDone.has(item.id) && !f.checklistDone.has(`${t.id}:${item.id}`)) out.push({ kind: 'checklist', itemId: item.id, label: item.label });
  if (r.approvalProcessId && !f.approvedProcessIds.has(r.approvalProcessId)) out.push({ kind: 'approval', approvalProcessId: r.approvalProcessId });
  if (r.allowedRoleIds?.length && f.roleIds && !r.allowedRoleIds.some((id) => f.roleIds!.includes(id))) out.push({ kind: 'role' });
  if (r.condition && !conditionHolds(r.condition, f.record, f.now)) out.push({ kind: 'condition' });
  return out;
}

/** Valid next transitions from the record's current stage, with whatever is still missing. */
export function listTransitions(defs: TransitionDef[], object: string, field: string, current: string | null, facts: GatingFacts): (TransitionOption & { overdue: boolean })[] {
  return defs
    .filter((d) => d.object === object && d.field === field && (d.fromOption === null || d.fromOption === current) && d.toOption !== current)
    .map((transition) => {
      const missing = missingRequirements(transition, facts);
      const max = transition.requirements.maxDurationHours;
      const overdue = !!(max && facts.enteredStageAt && (facts.now.getTime() - facts.enteredStageAt.getTime()) / 3_600_000 > max);
      return { transition, missing, allowed: missing.length === 0, overdue };
    });
}

export type GateViolation = { field: string; message: string; missing?: MissingRequirement[] };

/**
 * Synchronous write check. Returns violations (HTTP 422) when `patch` moves a gated field without
 * a defined, fully satisfied transition. Fields with no transition defs are not gated.
 */
export function checkGatedWrite(defs: TransitionDef[], object: string, before: Record<string, unknown> | null, patch: Record<string, unknown>, factsFor: (merged: Record<string, unknown>) => GatingFacts): GateViolation[] {
  const violations: GateViolation[] = [];
  const gatedFields = [...new Set(defs.filter((d) => d.object === object).map((d) => d.field))];
  for (const field of gatedFields) {
    if (!(field in patch)) continue;
    const from = before ? ((before[field] as string | null | undefined) ?? null) : null;
    const to = (patch[field] as string | null | undefined) ?? null;
    if (from === to) continue;
    if (!before) continue; // initial value on create is allowed; the first transition is entered later
    const candidate = defs.find((d) => d.object === object && d.field === field && d.toOption === to && (d.fromOption === null || d.fromOption === from));
    if (!candidate) {
      violations.push({ field, message: `Transition ${from ?? '(none)'} -> ${to ?? '(none)'} is not allowed` });
      continue;
    }
    const missing = missingRequirements(candidate, factsFor({ ...before, ...patch }));
    if (missing.length) violations.push({ field, message: `Requirements not met for ${from} -> ${to}`, missing });
  }
  return violations;
}

/** Transitions a write actually performs (one per gated field whose value changes). */
export function appliedTransitions(defs: TransitionDef[], object: string, before: Record<string, unknown> | null, patch: Record<string, unknown>): TransitionDef[] {
  if (!before) return [];
  const out: TransitionDef[] = [];
  for (const field of new Set(defs.filter((d) => d.object === object).map((d) => d.field))) {
    if (!(field in patch)) continue;
    const from = (before[field] as string | null | undefined) ?? null;
    const to = (patch[field] as string | null | undefined) ?? null;
    if (from === to) continue;
    const t = defs.find((d) => d.object === object && d.field === field && d.toOption === to && (d.fromOption === null || d.fromOption === from));
    if (t) out.push(t);
  }
  return out;
}

/** Human-readable text for one missing requirement (used in 422 messages). */
export function describeMissing(m: MissingRequirement): string {
  switch (m.kind) {
    case 'field': return `field "${m.field}" is required`;
    case 'attachments': return `${m.needed} attachment(s) required (${m.have} attached)`;
    case 'checklist': return `checklist item "${m.label}" is not done`;
    case 'approval': return 'an approved request is required';
    case 'role': return 'your role is not allowed to make this move';
    case 'condition': return 'the record does not meet the stage condition';
    case 'duration': return `max ${m.maxHours}h in stage exceeded`;
  }
}
