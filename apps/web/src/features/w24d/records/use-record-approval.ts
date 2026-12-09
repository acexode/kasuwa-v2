import { useSampleMutation, useSampleQuery } from '../sample';
import { SAMPLE_PROCESSES, SAMPLE_RUNS } from './record-approval.fixtures';

/** Mirrors GET /records/:object/:id/approval -> { data: { id, status } | null } (latest request of the record). */
export type ApprovalState = { id: string; status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'RECALLED' } | null;
/** The processes that can be started for an object: GET /approval-processes (filtered to `object`), see features/workflows/api.ts ApprovalProcess. */
export type ApprovalProcessOption = { id: string; name: string; steps: number };
/** Mirrors GET /records/:object/:id/workflow-runs -> { data: (WorkflowRun & { workflowName }) [] } (features/workflows/api.ts WorkflowRun). */
export type RecordRun = { id: string; workflowId: string; workflowName: string; status: 'RUNNING' | 'WAITING' | 'SUCCEEDED' | 'FAILED' | 'STOPPED'; triggerType: string; startedAt: string | null; finishedAt: string | null; error: string | null };

export const useApprovalState = (object: string, id: string) => useSampleQuery<ApprovalState>(['record-approval', object, id], () => ({ populated: null, empty: null }));
export const useApprovalProcesses = (object: string) => useSampleQuery<ApprovalProcessOption[]>(['approval-processes', object], () => ({ populated: SAMPLE_PROCESSES, empty: [] }));
export const useRecordRuns = (object: string, id: string) => useSampleQuery<RecordRun[]>(['record-runs', object, id], () => ({ populated: SAMPLE_RUNS, empty: [] }));

/** POST /records/:object/:id/submit-approval { processId } -> { data: approval request } */
export const useSubmitApproval = (object: string, id: string) =>
  useSampleMutation<ApprovalState, { processId: string }>(['record-approval', object, id], () => ({ next: { id: `ar-${Date.now()}`, status: 'PENDING' }, result: undefined }));
