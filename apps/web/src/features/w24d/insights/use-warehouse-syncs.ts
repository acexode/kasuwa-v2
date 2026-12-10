import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

export type WarehouseDriver = 'postgres' | 'bigquery' | 'snowflake';
/** GET /warehouse-syncs -> { data: SyncRow[] } (apps/api insights/warehouse.service.ts). All routes need REVENUE_ADMIN. */
export type SyncRow = { id: string; name: string; driver: WarehouseDriver; targetSchema: string; objects: string[]; intervalMinutes: number; isActive: boolean; lastRunAt: string | null };
/** GET /warehouse-syncs/:id/runs -> { data: SyncRun[] } (latest 50). */
export type SyncRun = { id: string; status: 'SUCCESS' | 'FAILED' | 'PARTIAL'; rowsExported: Record<string, number>; error: string | null; startedAt: string; finishedAt: string | null };
/** POST /warehouse-syncs body. `config` depends on the driver (postgres: connectionString; bigquery: projectId, dataset, credentialsJson; snowflake: account, user, password, warehouse, database). */
export type CreateSyncInput = { name: string; driver: WarehouseDriver; config: Record<string, string>; targetSchema?: string; objects: string[]; intervalMinutes?: number };

const syncsKey = () => qk(getTenant(), 'warehouse', 'syncs');
const runsKey = (id: string) => qk(getTenant(), 'warehouse', 'runs', id);

/** `enabled` lets a page without the REVENUE_ADMIN flag skip the call (the API would answer 403). */
export const useWarehouseSyncs = (enabled = true) =>
  useQuery({ queryKey: syncsKey(), enabled, queryFn: async () => (await api.get<{ data: SyncRow[] }>('/warehouse-syncs')).data });

export const useSyncRuns = (id: string | null) =>
  useQuery({ queryKey: runsKey(id ?? ''), enabled: !!id, queryFn: async () => (await api.get<{ data: SyncRun[] }>(`/warehouse-syncs/${id}/runs`)).data });

function useRefresh() {
  const qc = useQueryClient();
  return () => { void qc.invalidateQueries({ queryKey: qk(getTenant(), 'warehouse') }); };
}

export function useCreateSync() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: async (i: CreateSyncInput) => (await api.post<{ data: SyncRow }>('/warehouse-syncs', i)).data, onSuccess: refresh });
}

/** POST /warehouse-syncs/:id/run -> { data: { runId, status, rows, error? } } (runs the export now; can take a while). */
export function useRunSync() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: async (id: string) => (await api.post<{ data: { runId: string; status: string; rows: Record<string, number>; error?: string } }>(`/warehouse-syncs/${id}/run`)).data, onSettled: refresh });
}

/** POST /warehouse-syncs/:id/active { isActive } */
export function useSetSyncActive() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: async (i: { id: string; isActive: boolean }) => { await api.post(`/warehouse-syncs/${i.id}/active`, { isActive: i.isActive }); }, onSuccess: refresh });
}

/** DELETE /warehouse-syncs/:id */
export function useDeleteSync() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: async (id: string) => { await api.delete(`/warehouse-syncs/${id}`); }, onSuccess: refresh });
}
