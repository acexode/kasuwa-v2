import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** GET `{ data }` endpoint as a query. */
export function useData<T>(path: string, enabled = true) {
  return useQuery({ queryKey: qk(getTenant(), 's1', path), queryFn: async () => (await api.get<{ data: T }>(path)).data, enabled });
}

/** Mutation that invalidates every S1 query for the tenant and toasts failures. */
export function useAction<A = void>(fn: (arg: A) => Promise<unknown>, onDone?: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: qk(getTenant(), 's1') });
      onDone?.();
    },
    onError: (e) => notify.error(e),
  });
}

export type Role = {
  id: string; label: string; description: string | null; isEditable: boolean;
  canReadAll: boolean; canCreateAll: boolean; canUpdateAll: boolean; canSoftDeleteAll: boolean; canDestroyAll: boolean;
  canUpdateSettings: boolean; accessAllProgrammes: boolean; isDefault: boolean; parentRoleId: string | null; flags: string[];
};
export type Member = { id: string; userId: string; email: string; name: string; status: string; roleIds: string[]; attributes: Record<string, unknown>; jobTitle?: string | null };
