import { z } from 'zod';
import { FilterSchema as filterSchema } from '../filter/schema';

export const transitionRequirementsSchema = z.object({
  requiredFields: z.array(z.string()).default([]),
  requiredAttachments: z.number().int().min(0).default(0),
  checklist: z.array(z.object({ id: z.string(), label: z.string() })).default([]),
  approvalProcessId: z.string().optional(),
  maxDurationHours: z.number().positive().optional(),
  /** Filter DSL evaluated on the record (the shared expression language does not exist yet). */
  condition: filterSchema.optional(),
  /** Only members holding one of these roles may make the move. Empty/absent = anyone who can edit the record. */
  allowedRoleIds: z.array(z.string()).optional(),
  /** A task created for the actor when the move happens. */
  createTask: z.object({ title: z.string().trim().min(1).max(200), dueInDays: z.number().int().min(0).max(365).optional() }).optional(),
});
export type TransitionRequirements = z.infer<typeof transitionRequirementsSchema>;

export const transitionDefSchema = z.object({
  id: z.string(),
  object: z.string(),
  field: z.string(),
  /** null = from any current value (entry transition). */
  fromOption: z.string().nullable(),
  toOption: z.string(),
  requirements: transitionRequirementsSchema.default({ requiredFields: [], requiredAttachments: 0, checklist: [] }),
});
export type TransitionDef = z.infer<typeof transitionDefSchema>;

export type MissingRequirement =
  | { kind: 'field'; field: string }
  | { kind: 'attachments'; needed: number; have: number }
  | { kind: 'checklist'; itemId: string; label: string }
  | { kind: 'approval'; approvalProcessId: string }
  | { kind: 'condition' }
  | { kind: 'role' }
  | { kind: 'duration'; maxHours: number; elapsedHours: number };

export type TransitionOption = { transition: TransitionDef; missing: MissingRequirement[]; allowed: boolean };

const approverRef = z.object({ type: z.enum(['user', 'role', 'manager', 'queue']), id: z.string().optional() });
export const approvalStepSchema = z.object({
  id: z.string(),
  approvers: z.array(approverRef).min(1),
  /** any: one approver suffices; all: every resolved approver must approve. */
  mode: z.enum(['any', 'all']).default('any'),
  /** parallel: all notified at once; serial: one at a time in order. */
  order: z.enum(['parallel', 'serial']).default('parallel'),
  escalateAfterHours: z.number().positive().optional(),
  escalateTo: approverRef.optional(),
});
export const approvalProcessSchema = z.object({
  id: z.string(),
  object: z.string(),
  name: z.string(),
  entryCriteria: filterSchema.optional(),
  steps: z.array(approvalStepSchema).min(1),
});
export type ApprovalProcess = z.infer<typeof approvalProcessSchema>;
export type ApprovalStepDef = z.infer<typeof approvalStepSchema>;
export type ApproverRef = z.infer<typeof approverRef>;
