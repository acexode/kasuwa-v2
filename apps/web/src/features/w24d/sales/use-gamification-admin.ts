import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

export type Metric = 'won_amount' | 'won_count' | 'pipeline_created' | 'deals_created' | 'tasks_completed';
export const METRICS: Metric[] = ['won_amount', 'won_count', 'pipeline_created', 'deals_created', 'tasks_completed'];
/** GET /gamification/targets -> { data: Target[] } (memberId null = the whole team). */
export type Target = { id: string; memberId: string | null; metric: Metric; targetValue: number; startsOn: string; endsOn: string };
/** Contest records (GET /records/contest). */
export type Contest = { id: string; name: string; metric: Metric; startsAt: string | null; endsAt: string | null; status: 'DRAFT' | 'ACTIVE' | 'FINISHED' };
export type Standing = { rank: number; memberId: string; name: string; value: number };
export type Member = { id: string; name: string };

const key = (...p: unknown[]) => qk(getTenant(), 'gamification-admin', ...p);

export const useMembers = () =>
  useQuery({
    queryKey: key('members'),
    staleTime: 60_000,
    queryFn: async (): Promise<Member[]> => (await api.get<{ data: { id: string; name: string; email: string }[] }>('/members/directory', { query: { limit: 100 } })).data.map((m) => ({ id: m.id, name: m.name || m.email })),
  });

export const useTargets = () => useQuery({ queryKey: key('targets'), queryFn: async () => (await api.get<{ data: Target[] }>('/gamification/targets')).data });

export const useContests = () =>
  useQuery({
    queryKey: key('contests'),
    queryFn: async (): Promise<Contest[]> => (await api.get<{ data: Contest[] }>('/records/contest', { query: { limit: 50 } })).data,
  });

/** GET /contests/:id/standings -> { data: { contest, rows } } */
export const useStandings = (id: string | null) =>
  useQuery({ queryKey: key('standings', id ?? ''), enabled: !!id, queryFn: async () => (await api.get<{ data: { rows: Standing[] } }>(`/contests/${id}/standings`)).data.rows });

/** POST /gamification/targets { memberId, metric, targetValue, startsOn, endsOn } (REVENUE_ADMIN) */
export function useCreateTarget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (t: Omit<Target, 'id'>) => { await api.post('/gamification/targets', t); },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: key('targets') }); },
  });
}

/** DELETE /gamification/targets/:id */
export function useRemoveTarget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => { await api.delete(`/gamification/targets/${id}`); },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: key('targets') }); },
  });
}

/** POST /contests/:id/start (REVENUE_ADMIN) */
export function useStartContest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => { await api.post(`/contests/${id}/start`); },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: key('contests') }); void qc.invalidateQueries({ queryKey: key('standings') }); },
  });
}
