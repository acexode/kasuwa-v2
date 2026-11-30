import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import type { AppJob, FunctionLog, InstalledApp, InstalledAppDetail, InstallPreview, Listing, ListingDetail, Registration } from './types';

type Data<T> = { data: T };
const key = (...p: unknown[]) => qk(getTenant(), 'apps', ...p);

export const useInstalledApps = () => useQuery({ queryKey: key('installed'), queryFn: async () => (await api.get<Data<InstalledApp[]>>('/apps/installed')).data });

export const useInstalledApp = (id: string) =>
  useQuery({ queryKey: key('installed', id), queryFn: async () => (await api.get<Data<InstalledAppDetail>>(`/apps/installed/${id}`)).data });

export const useAppLogs = (id: string) =>
  useQuery({ queryKey: key('installed', id, 'logs'), queryFn: async () => (await api.get<Data<FunctionLog[]>>(`/apps/installed/${id}/logs`, { query: { limit: 100 } })).data, refetchInterval: 10_000 });

export const useAppJobs = (id: string) =>
  useQuery({ queryKey: key('installed', id, 'jobs'), queryFn: async () => (await api.get<Data<AppJob[]>>(`/apps/installed/${id}/jobs`)).data });

export const useMarketplace = (q: string) =>
  useQuery({ queryKey: key('marketplace', q), queryFn: async () => (await api.get<Data<Listing[]>>('/apps/marketplace', { query: { q: q || undefined } })).data });

export const useListing = (slug: string) =>
  useQuery({ queryKey: key('marketplace', 'detail', slug), queryFn: async () => (await api.get<Data<ListingDetail>>(`/apps/marketplace/${slug}`)).data });

export const useInstallPreview = (slug: string, enabled: boolean) =>
  useQuery({ queryKey: key('preview', slug), enabled, queryFn: async () => (await api.get<Data<InstallPreview>>(`/apps/preview/${slug}`)).data });

export const useRegistrations = () => useQuery({ queryKey: key('registrations'), queryFn: async () => (await api.get<Data<Registration[]>>('/apps/registrations')).data });

/** Polls a lifecycle job until it finishes. */
export async function waitForJob(jobId: string, opts: { intervalMs?: number; timeoutMs?: number } = {}): Promise<AppJob> {
  const deadline = Date.now() + (opts.timeoutMs ?? 120_000);
  for (;;) {
    const { data } = await api.get<Data<AppJob>>(`/apps/jobs/${jobId}`);
    if (data.status === 'succeeded' || data.status === 'failed') return data;
    if (Date.now() > deadline) throw new Error('Timed out waiting for the app job');
    await new Promise((r) => setTimeout(r, opts.intervalMs ?? 700));
  }
}

export function useInstallApp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { slug: string; version?: string; variables: Record<string, string>; acceptBilling: boolean }) => {
      const { data: job } = await api.post<Data<AppJob>>('/apps/installed', { ...input, acceptPermissions: true });
      const done = await waitForJob(job.id);
      if (done.status === 'failed') throw new Error(done.error ?? 'Install failed');
      return done;
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: key('installed') }),
  });
}

export function useUninstallApp(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data: job } = await api.delete<Data<AppJob>>(`/apps/installed/${id}`, { query: { confirm: 'true' } });
      const done = await waitForJob(job.id);
      if (done.status === 'failed') throw new Error(done.error ?? 'Uninstall failed');
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: key('installed') }),
  });
}

export function useSetVariable(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key: k, value }: { key: string; value: string | null }) =>
      value === null ? api.delete(`/apps/installed/${id}/variables/${k}`) : api.put(`/apps/installed/${id}/variables/${k}`, { value }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key('installed', id) }),
  });
}

export function useHealthCheck(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post(`/apps/installed/${id}/health`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key('installed') }),
  });
}

export function useUpgradeApp(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (allowDestructive: boolean) => {
      const { data: job } = await api.post<Data<AppJob>>(`/apps/installed/${id}/upgrade`, { allowDestructive });
      const done = await waitForJob(job.id);
      if (done.status === 'failed') throw new Error(done.error ?? 'Upgrade failed');
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: key('installed') }),
  });
}
