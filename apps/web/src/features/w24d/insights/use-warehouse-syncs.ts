import { useSampleMutation, useSampleQuery } from '../sample';
import { SAMPLE_RUNS, SAMPLE_SYNCS } from './warehouse-syncs.fixtures';

export type WarehouseDriver = 'postgres' | 'bigquery' | 'snowflake';
/** Mirrors GET /warehouse-syncs -> { data: SyncRow[] } (apps/api insights/warehouse.service.ts). All routes need REVENUE_ADMIN. */
export type SyncRow = { id: string; name: string; driver: WarehouseDriver; targetSchema: string; objects: string[]; intervalMinutes: number; isActive: boolean; lastRunAt: string | null };
/** Mirrors GET /warehouse-syncs/:id/runs -> { data: SyncRun[] } (latest 50). */
export type SyncRun = { id: string; status: 'SUCCESS' | 'FAILED' | 'PARTIAL'; rowsExported: Record<string, number>; error: string | null; startedAt: string; finishedAt: string | null };
/** POST /warehouse-syncs body. `config` depends on the driver (postgres: connectionString; bigquery: projectId, dataset, credentialsJson; snowflake: account, user, password, warehouse, database). */
export type CreateSyncInput = { name: string; driver: WarehouseDriver; config: Record<string, string>; targetSchema?: string; objects: string[]; intervalMinutes?: number };

export const useWarehouseSyncs = () => useSampleQuery<SyncRow[]>(['warehouse-syncs'], () => ({ populated: SAMPLE_SYNCS, empty: [] }));
export const useSyncRuns = (id: string | null) => useSampleQuery<SyncRun[]>(['warehouse-runs', id ?? ''], () => ({ populated: SAMPLE_RUNS[id ?? ''] ?? [], empty: [] }), !!id);

export const useCreateSync = () => useSampleMutation<SyncRow[], CreateSyncInput, SyncRow>(['warehouse-syncs'], (current, i) => {
  const row: SyncRow = { id: `ws-${Date.now()}`, name: i.name, driver: i.driver, targetSchema: i.targetSchema ?? 'kasuwa', objects: i.objects, intervalMinutes: i.intervalMinutes ?? 1440, isActive: true, lastRunAt: null };
  return { next: [...(current ?? []), row], result: row };
});

/** POST /warehouse-syncs/:id/run -> { data: { runId, status, rows, error? } } */
export const useRunSync = () => useSampleMutation<SyncRow[], string>(['warehouse-syncs'], (current, id) => ({ next: (current ?? []).map((s) => (s.id === id ? { ...s, lastRunAt: new Date().toISOString() } : s)), result: undefined }));
/** POST /warehouse-syncs/:id/active { isActive } */
export const useSetSyncActive = () => useSampleMutation<SyncRow[], { id: string; isActive: boolean }>(['warehouse-syncs'], (current, i) => ({ next: (current ?? []).map((s) => (s.id === i.id ? { ...s, isActive: i.isActive } : s)), result: undefined }));
/** DELETE /warehouse-syncs/:id */
export const useDeleteSync = () => useSampleMutation<SyncRow[], string>(['warehouse-syncs'], (current, id) => ({ next: (current ?? []).filter((s) => s.id !== id), result: undefined }));
