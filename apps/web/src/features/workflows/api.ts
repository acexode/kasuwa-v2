import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import type { Filter, ItemResponse, ListResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';

/**
 * ROUTE CONTRACT for S5 (workflows, approvals, blueprint, webhooks, logic functions).
 * The API stream implements these under /api/v1; component tests mock them with MSW.
 *
 *  GET    /workflows                                  -> list WorkflowSummary
 *  POST   /workflows {name}                           -> WorkflowSummary (with an empty draft)
 *  GET    /workflows/:id                              -> WorkflowDetail (versions, no steps for non-selected)
 *  POST   /workflows/:id/duplicate                    -> WorkflowSummary
 *  POST   /workflows/:id/versions {fromVersionId}     -> WorkflowVersion (new DRAFT)
 *  PUT    /workflows/:id/versions/:vid {trigger,steps}-> WorkflowVersion (draft only; 409 if locked by someone else)
 *  POST   /workflows/:id/versions/:vid/publish        -> WorkflowVersion (ACTIVE; previous becomes DEACTIVATED)
 *  POST   /workflows/:id/versions/:vid/test {trigger} -> WorkflowRun
 *  GET    /workflows/:id/runs?status=                 -> list WorkflowRun (no state)
 *  GET    /workflow-runs/:runId                       -> WorkflowRun (with state)
 *  POST   /workflow-runs/:runId/stop | /retry         -> WorkflowRun
 *  POST   /workflows/:id/trigger {recordIds?}         -> manual trigger
 *
 *  GET|POST /approval-processes ; PUT|DELETE /approval-processes/:id
 *  GET    /approvals/inbox                            -> list ApprovalItem (pending, mine)
 *  POST   /approvals/:id/approve | /reject {comment}  -> ApprovalItem
 *  POST   /records/:object/:id/submit-approval {processId}
 *
 *  GET    /blueprint/transitions?object=&field=       -> list TransitionDef
 *  PUT    /blueprint/transitions {object,field,transitions[]} -> replaces the set
 *  GET    /records/:object/:id/transitions?field=     -> list TransitionOption
 *  POST   /records/:object/:id/transitions/:tid/checklist {itemId, done}
 *  (the stage change itself is an ordinary PATCH /records/:object/:id; the server returns 422 + errors when gated)
 *
 *  POST /webhooks/:id/test (sample event, result returned synchronously) ;
 *  GET|POST /webhooks ; PATCH|DELETE /webhooks/:id ; GET /webhooks/:id/deliveries ; POST /webhook-deliveries/:id/replay
 *  GET|POST /logic-functions ; PUT /logic-functions/:id ; GET /logic-functions/:id/logs ; POST /logic-functions/:id/test
 */

export type StepType = string;
export type WorkflowStep = {
  id: string;
  name: string;
  type: StepType;
  settings: Record<string, unknown>;
  nextStepIds: string[];
  branches?: { true: string[]; false: string[] };
  body?: string[];
  retries: number;
  continueOnFailure: boolean;
};
export type WorkflowTrigger = { type: string; settings: Record<string, unknown>; nextStepIds: string[] };
export type VersionStatus = 'DRAFT' | 'ACTIVE' | 'DEACTIVATED' | 'ARCHIVED';
export type WorkflowVersion = { id: string; version: number; status: VersionStatus; trigger: WorkflowTrigger; steps: WorkflowStep[]; publishedAt?: string | null; updatedAt?: string };
export type WorkflowSummary = { id: string; name: string; description?: string | null; activeVersionId?: string | null; triggerType?: string; updatedAt?: string; lastRunStatus?: string | null };
export type WorkflowDetail = WorkflowSummary & { versions: WorkflowVersion[] };

export type RunStatus = 'ENQUEUED' | 'RUNNING' | 'WAITING' | 'COMPLETED' | 'FAILED' | 'STOPPED';
export type StepRunState = { status: string; attempts: number; output?: unknown; error?: string; logs: string[]; startedAt?: string; finishedAt?: string };
export type WorkflowRun = { id: string; workflowId: string; versionId: string; status: RunStatus; triggerType: string; startedAt?: string; finishedAt?: string; error?: string | null; state?: { trigger: unknown; steps: Record<string, StepRunState> } };

export type ApproverRef = { type: 'user' | 'role' | 'manager' | 'queue'; id?: string };
export type ApprovalStepDef = { id: string; approvers: ApproverRef[]; mode: 'any' | 'all'; order: 'parallel' | 'serial'; escalateAfterHours?: number; escalateTo?: ApproverRef };
export type ApprovalProcess = { id: string; object: string; name: string; entryCriteria?: Filter; steps: ApprovalStepDef[] };
export type ApprovalItem = { id: string; processName: string; object: string; recordId: string; recordLabel?: string; submitterName?: string; submittedAt: string; stepIndex: number };

export type Requirements = { requiredFields: string[]; requiredAttachments: number; checklist: { id: string; label: string }[]; approvalProcessId?: string; maxDurationHours?: number; condition?: Filter; allowedRoleIds?: string[]; createTask?: { title: string; dueInDays?: number } };
export type TransitionDef = { id: string; object: string; field: string; fromOption: string | null; toOption: string; requirements: Requirements };
export type MissingRequirement =
  | { kind: 'field'; field: string }
  | { kind: 'attachments'; needed: number; have: number }
  | { kind: 'checklist'; itemId: string; label: string }
  | { kind: 'approval'; approvalProcessId: string }
  | { kind: 'condition' }
  | { kind: 'role' };
export type TransitionOption = { transition: TransitionDef; missing: MissingRequirement[]; allowed: boolean; overdue?: boolean };

export type Webhook = { id: string; url: string; eventPatterns: string[]; isActive: boolean; description?: string | null; secret?: string };
export type TestResult = { deliveryId: string; ok: boolean; status: number | null; durationMs: number; error: string | null };
export type Delivery = { id: string; isTest?: boolean; eventType: string; status: 'PENDING' | 'DELIVERED' | 'RETRYING' | 'DEAD'; attempts: number; nextAttemptAt?: string | null; createdAt: string; log: { at: string; attempt: number; status?: number; error?: string; durationMs: number }[] };
export type LogicFunction = { id: string; name: string; code: string; timeoutMs: number; isActive: boolean; triggers: { http?: { path: string }; cron?: { expression: string }; event?: { pattern: string } }; env?: { name: string; isSecret: boolean; value?: string }[] };
export type FunctionLog = { id: string; triggerType: string; ok: boolean; durationMs: number; logs: string[]; error?: string | null; createdAt: string };

const t = () => getTenant();
const post = <T,>(p: string, o?: { body?: unknown }) => api.post<T>(p, o?.body);
const put = <T,>(p: string, o?: { body?: unknown }) => api.put<T>(p, o?.body);
const patch = <T,>(p: string, o?: { body?: unknown }) => api.patch<T>(p, o?.body);
const list = <T,>(path: string, query?: Record<string, string>) => api.get<ListResponse<T>>(path, { query }).then((r) => r.data);
const item = <T,>(p: Promise<ItemResponse<T>>) => p.then((r) => r.data);

export const wfApi = {
  workflows: () => list<WorkflowSummary>('/workflows'),
  workflow: (id: string) => api.get<ItemResponse<WorkflowDetail>>(`/workflows/${id}`).then((r) => r.data),
  create: (name: string) => item(post<ItemResponse<WorkflowSummary>>('/workflows', { body: { name } })),
  duplicate: (id: string) => item(post<ItemResponse<WorkflowSummary>>(`/workflows/${id}/duplicate`)),
  newDraft: (id: string, fromVersionId: string) => item(post<ItemResponse<WorkflowVersion>>(`/workflows/${id}/versions`, { body: { fromVersionId } })),
  saveDraft: (id: string, vid: string, def: { trigger: WorkflowTrigger; steps: WorkflowStep[] }) => item(put<ItemResponse<WorkflowVersion>>(`/workflows/${id}/versions/${vid}`, { body: def })),
  publish: (id: string, vid: string) => item(post<ItemResponse<WorkflowVersion>>(`/workflows/${id}/versions/${vid}/publish`)),
  test: (id: string, vid: string, trigger: unknown) => item(post<ItemResponse<WorkflowRun>>(`/workflows/${id}/versions/${vid}/test`, { body: { trigger } })),
  runs: (id: string, status?: string) => list<WorkflowRun>(`/workflows/${id}/runs`, status ? { status } : undefined),
  run: (runId: string) => item(api.get<ItemResponse<WorkflowRun>>(`/workflow-runs/${runId}`)),
  stopRun: (runId: string) => item(post<ItemResponse<WorkflowRun>>(`/workflow-runs/${runId}/stop`)),
  retryRun: (runId: string) => item(post<ItemResponse<WorkflowRun>>(`/workflow-runs/${runId}/retry`)),

  approvalProcesses: () => list<ApprovalProcess>('/approval-processes'),
  saveApprovalProcess: (p: Omit<ApprovalProcess, 'id'> & { id?: string }) => (p.id ? item(put<ItemResponse<ApprovalProcess>>(`/approval-processes/${p.id}`, { body: p })) : item(post<ItemResponse<ApprovalProcess>>('/approval-processes', { body: p }))),
  deleteApprovalProcess: (id: string) => api.delete(`/approval-processes/${id}`),
  inbox: () => list<ApprovalItem>('/approvals/inbox'),
  decide: (id: string, decision: 'approve' | 'reject', comment: string) => item(post<ItemResponse<ApprovalItem>>(`/approvals/${id}/${decision}`, { body: { comment } })),

  transitionDefs: (object: string, field: string) => list<TransitionDef>('/blueprint/transitions', { object, field }),
  saveTransitions: (object: string, field: string, transitions: Omit<TransitionDef, 'id' | 'object' | 'field'>[]) => put<ListResponse<TransitionDef>>('/blueprint/transitions', { body: { object, field, transitions } }).then((r) => r.data),
  recordTransitions: (object: string, id: string, field: string) => list<TransitionOption>(`/records/${object}/${id}/transitions`, { field }),
  tickChecklist: (object: string, id: string, tid: string, itemId: string, done: boolean) => post<unknown>(`/records/${object}/${id}/transitions/${tid}/checklist`, { body: { itemId, done } }),

  webhooks: () => list<Webhook>('/webhooks'),
  saveWebhook: (w: Partial<Webhook> & { url: string; eventPatterns: string[] }) => (w.id ? item(patch<ItemResponse<Webhook>>(`/webhooks/${w.id}`, { body: w })) : item(post<ItemResponse<Webhook>>('/webhooks', { body: w }))),
  deleteWebhook: (id: string) => api.delete<unknown>(`/webhooks/${id}`),
  deliveries: (id: string) => list<Delivery>(`/webhooks/${id}/deliveries`),
  sendTest: (id: string) => item(post<ItemResponse<TestResult>>(`/webhooks/${id}/test`)),
  replay: (deliveryId: string) => item(post<ItemResponse<Delivery>>(`/webhook-deliveries/${deliveryId}/replay`)),

  functions: () => list<LogicFunction>('/logic-functions'),
  saveFunction: (f: Partial<LogicFunction> & { name: string; code: string }) => (f.id ? item(put<ItemResponse<LogicFunction>>(`/logic-functions/${f.id}`, { body: f })) : item(post<ItemResponse<LogicFunction>>('/logic-functions', { body: f }))),
  functionLogs: (id: string) => list<FunctionLog>(`/logic-functions/${id}/logs`),
  testFunction: (id: string, input: unknown) => post<{ data: { ok: boolean; value?: unknown; error?: string; logs: string[] } }>(`/logic-functions/${id}/test`, { body: { input } }).then((r) => r.data),
};

/** Query hooks. Keys start with the tenant slug (see lib/query-client). */
export function useWfQuery<T>(key: unknown[], fn: () => Promise<T>, enabled = true) {
  return useQuery({ queryKey: qk(t(), 'wf', ...key), queryFn: fn, enabled });
}

export function useWfMutation<A, R>(fn: (a: A) => Promise<R>, invalidate: unknown[][] = []) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => Promise.all(invalidate.map((k) => qc.invalidateQueries({ queryKey: qk(t(), 'wf', ...k) }))),
  });
}
