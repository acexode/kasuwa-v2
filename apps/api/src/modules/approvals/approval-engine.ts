import type { ApprovalProcess, ApprovalStepDef, ApproverRef } from '../workflows/shared';

export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type ApproverState = { userId: string; decision: 'pending' | 'approved' | 'rejected'; comment?: string; decidedAt?: string; delegatedFrom?: string };

export type ApprovalRequest = {
  id: string;
  processId: string;
  object: string;
  recordId: string;
  submitterId: string;
  status: ApprovalStatus;
  stepIndex: number;
  /** Approvers for the current step. Serial steps expose only `activeApprover` to act. */
  approvers: ApproverState[];
  activeApprover?: string;
  stepStartedAt: string;
  escalated: boolean;
  history: { at: string; userId: string; action: string; comment?: string }[];
};

/** Resolves approver refs to concrete user ids (role members, submitter's manager, queue members). */
export type ApproverResolver = (ref: ApproverRef, submitterId: string) => Promise<string[]>;

async function resolveStep(step: ApprovalStepDef, submitterId: string, resolve: ApproverResolver): Promise<string[]> {
  const ids = new Set<string>();
  for (const a of step.approvers) for (const u of await resolve(a, submitterId)) ids.add(u);
  return [...ids];
}

async function enterStep(req: ApprovalRequest, step: ApprovalStepDef, resolve: ApproverResolver, at: Date): Promise<void> {
  const users = await resolveStep(step, req.submitterId, resolve);
  if (!users.length) throw new Error(`approval step ${step.id} resolved to no approvers`);
  req.approvers = users.map((userId) => ({ userId, decision: 'pending' as const }));
  req.activeApprover = step.order === 'serial' ? users[0] : undefined;
  req.stepStartedAt = at.toISOString();
  req.escalated = false;
}

export async function submitForApproval(args: { id: string; process: ApprovalProcess; recordId: string; record: Record<string, unknown>; submitterId: string; resolve: ApproverResolver; now: Date; matches: (criteria: unknown, record: Record<string, unknown>) => boolean }): Promise<ApprovalRequest> {
  if (args.process.entryCriteria && !args.matches(args.process.entryCriteria, args.record)) throw new Error('record does not meet the entry criteria');
  const req: ApprovalRequest = {
    id: args.id, processId: args.process.id, object: args.process.object, recordId: args.recordId, submitterId: args.submitterId,
    status: 'PENDING', stepIndex: 0, approvers: [], stepStartedAt: args.now.toISOString(), escalated: false,
    history: [{ at: args.now.toISOString(), userId: args.submitterId, action: 'submitted' }],
  };
  await enterStep(req, args.process.steps[0]!, args.resolve, args.now);
  return req;
}

/** The record is locked from writes (except by the engine) while the request is pending. */
export const isLocked = (req: ApprovalRequest | undefined): boolean => req?.status === 'PENDING';

export function canAct(req: ApprovalRequest, userId: string): boolean {
  if (req.status !== 'PENDING') return false;
  const a = req.approvers.find((x) => x.userId === userId);
  if (!a || a.decision !== 'pending') return false;
  return !req.activeApprover || req.activeApprover === userId;
}

export async function decide(args: { req: ApprovalRequest; process: ApprovalProcess; userId: string; decision: 'approve' | 'reject'; comment?: string; resolve: ApproverResolver; now: Date }): Promise<ApprovalRequest> {
  const { req, process } = args;
  if (!canAct(req, args.userId)) throw new Error('user cannot act on this approval');
  const step = process.steps[req.stepIndex]!;
  const a = req.approvers.find((x) => x.userId === args.userId)!;
  a.decision = args.decision === 'approve' ? 'approved' : 'rejected';
  a.comment = args.comment;
  a.decidedAt = args.now.toISOString();
  req.history.push({ at: args.now.toISOString(), userId: args.userId, action: args.decision, comment: args.comment });

  if (args.decision === 'reject') {
    // Any rejection ends the request, regardless of mode.
    req.status = 'REJECTED';
    req.activeApprover = undefined;
    return req;
  }
  const done = step.mode === 'any' ? true : req.approvers.every((x) => x.decision === 'approved');
  if (!done) {
    if (step.order === 'serial') req.activeApprover = req.approvers.find((x) => x.decision === 'pending')?.userId;
    return req;
  }
  if (req.stepIndex + 1 >= process.steps.length) {
    req.status = 'APPROVED';
    req.activeApprover = undefined;
    return req;
  }
  req.stepIndex += 1;
  await enterStep(req, process.steps[req.stepIndex]!, args.resolve, args.now);
  return req;
}

/** Delegate a pending approval to another user. */
export function delegate(req: ApprovalRequest, from: string, to: string, now: Date): ApprovalRequest {
  if (!canAct(req, from)) throw new Error('user cannot delegate this approval');
  if (req.approvers.some((a) => a.userId === to)) throw new Error('delegate is already an approver');
  const a = req.approvers.find((x) => x.userId === from)!;
  a.userId = to;
  a.delegatedFrom = from;
  if (req.activeApprover === from) req.activeApprover = to;
  req.history.push({ at: now.toISOString(), userId: from, action: `delegated to ${to}` });
  return req;
}

/** Called by a cron: adds the escalation target as an additional approver once the step is overdue. */
export async function escalateIfDue(req: ApprovalRequest, process: ApprovalProcess, resolve: ApproverResolver, now: Date): Promise<boolean> {
  if (req.status !== 'PENDING' || req.escalated) return false;
  const step = process.steps[req.stepIndex]!;
  if (!step.escalateAfterHours || !step.escalateTo) return false;
  if (now.getTime() - new Date(req.stepStartedAt).getTime() < step.escalateAfterHours * 3_600_000) return false;
  const targets = await resolve(step.escalateTo, req.submitterId);
  for (const userId of targets) if (!req.approvers.some((a) => a.userId === userId)) req.approvers.push({ userId, decision: 'pending' });
  // An escalated approver can always act, even in a serial step.
  req.activeApprover = undefined;
  req.escalated = true;
  req.history.push({ at: now.toISOString(), userId: 'system', action: 'escalated' });
  return true;
}

export function recall(req: ApprovalRequest, userId: string, now: Date): ApprovalRequest {
  if (req.status !== 'PENDING') throw new Error('request is not pending');
  if (req.submitterId !== userId) throw new Error('only the submitter can recall');
  req.status = 'CANCELLED';
  req.history.push({ at: now.toISOString(), userId, action: 'recalled' });
  return req;
}
