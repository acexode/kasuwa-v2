import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

/** GET /records/:object/:id/approval -> { data: { id, status } | null } (latest request of the record). */
export type ApprovalState = { id: string; status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'RECALLED' } | null;
/** The processes that can be started for an object: GET /approval-processes (active ones, filtered to `object`). */
export type ApprovalProcessOption = { id: string; name: string; steps: number };
/** GET /records/:object/:id/workflow-runs -> { data: (WorkflowRun & { workflowName })[] } (features/workflows/api.ts WorkflowRun). Needs the WORKFLOWS flag. */
export type RecordRun = { id: string; workflowId: string; workflowName: string; status: 'ENQUEUED' | 'RUNNING' | 'WAITING' | 'COMPLETED' | 'FAILED' | 'STOPPED'; triggerType: string; startedAt: string | null; finishedAt: string | null; error: string | null };

const approvalKey = (object: string, id: string) => qk(getTenant(), 'records', object, id, 'approval');

export const useApprovalState = (object: string, id: string) =>
  useQuery({ queryKey: approvalKey(object, id), queryFn: async () => (await api.get<{ data: ApprovalState }>(`/records/${object}/${id}/approval`)).data });

export const useApprovalProcesses = (object: string) =>
  useQuery({
    queryKey: qk(getTenant(), 'approval-processes', object),
    queryFn: async (): Promise<ApprovalProcessOption[]> =>
      (await api.get<{ data: { id: string; object: string; name: string; steps: unknown[] }[] }>('/approval-processes')).data.filter((p) => p.object === object).map((p) => ({ id: p.id, name: p.name, steps: p.steps.length })),
  });

export const useRecordRuns = (object: string, id: string) =>
  useQuery({
    queryKey: qk(getTenant(), 'records', object, id, 'workflow-runs'),
    retry: false,
    queryFn: async (): Promise<RecordRun[]> =>
      (await api.get<{ data: (Omit<RecordRun, 'startedAt' | 'finishedAt' | 'error'> & { startedAt?: string | null; finishedAt?: string | null; error?: string | null })[] }>(`/records/${object}/${id}/workflow-runs`))
        .data.map((r) => ({ ...r, startedAt: r.startedAt ?? null, finishedAt: r.finishedAt ?? null, error: r.error ?? null })),
  });

/** POST /records/:object/:id/submit-approval { processId } -> { data: { requestId } } */
export function useSubmitApproval(object: string, id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { processId: string }) => (await api.post<{ data: { requestId: string } }>(`/records/${object}/${id}/submit-approval`, input)).data,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: approvalKey(object, id) }); },
  });
}
