import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

/** GET /data-quality/transfers -> { data: TransferLog[] } (latest 100, REVENUE_ADMIN). Owners are member ids; names come from the members directory. */
export type TransferLog = { id: string; object: string; ownerField: string; fromOwnerId: string | null; toOwnerId: string; matched: number; transferred: number; dryRun: boolean; performedBy: string; createdAt: string };
/** POST /data-quality/transfer { object, fromOwnerId, toOwnerId, dryRun } -> { data: { matched, transferred, failed, dryRun, capped, logId } }. */
export type TransferResult = { matched: number; transferred: number; failed: { id: string; error: string }[]; dryRun: boolean; capped: boolean; logId: string };
export type TransferInput = { object: string; fromOwnerId: string | null; toOwnerId: string; dryRun: boolean };
/** Members the owner pickers offer: GET /members/directory?limit=100. */
export type OwnerOption = { id: string; name: string };

const transfersKey = () => qk(getTenant(), 'data-quality', 'transfers');

export const useOwnerOptions = () =>
  useQuery({
    queryKey: qk(getTenant(), 'members', 'directory', 'owners'),
    staleTime: 60_000,
    queryFn: async (): Promise<OwnerOption[]> => (await api.get<{ data: { id: string; name: string; email: string }[] }>('/members/directory', { query: { limit: 100 } })).data.map((m) => ({ id: m.id, name: m.name || m.email })),
  });

export const useTransfers = (enabled = true) =>
  useQuery({ queryKey: transfersKey(), enabled, queryFn: async () => (await api.get<{ data: TransferLog[] }>('/data-quality/transfers')).data });

export function useRunTransfer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (i: TransferInput) => (await api.post<{ data: TransferResult }>('/data-quality/transfer', i)).data,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: transfersKey() }); },
  });
}
