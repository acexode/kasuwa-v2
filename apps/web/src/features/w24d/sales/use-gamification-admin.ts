import { useSampleMutation, useSampleQuery } from '../sample';
import { SAMPLE_CONTESTS, SAMPLE_MEMBERS, SAMPLE_STANDINGS, SAMPLE_TARGETS } from './gamification-admin.fixtures';

export type Metric = 'won_amount' | 'won_count' | 'pipeline_created' | 'deals_created' | 'tasks_completed';
export const METRICS: Metric[] = ['won_amount', 'won_count', 'pipeline_created', 'deals_created', 'tasks_completed'];
/** Mirrors GET /gamification/targets -> { data: Target[] } (memberId null = the whole team). */
export type Target = { id: string; memberId: string | null; metric: Metric; targetValue: number; startsOn: string; endsOn: string };
/** Contest record fields as returned with GET /contests/:id/standings -> { data: { contest, rows } }. */
export type Contest = { id: string; name: string; metric: Metric; startsAt: string | null; endsAt: string | null; status: 'DRAFT' | 'ACTIVE' | 'FINISHED' };
export type Standing = { rank: number; memberId: string; name: string; value: number };
export type Member = { id: string; name: string };

export const useMembers = () => useSampleQuery<Member[]>(['gamification-members'], () => ({ populated: SAMPLE_MEMBERS, empty: [] }));
export const useTargets = () => useSampleQuery<Target[]>(['gamification-targets'], () => ({ populated: SAMPLE_TARGETS, empty: [] }));
/** The contest list is the `contest` records (GET /records/contest) in phase 2. */
export const useContests = () => useSampleQuery<Contest[]>(['contests'], () => ({ populated: SAMPLE_CONTESTS, empty: [] }));
export const useStandings = (id: string | null) => useSampleQuery<Standing[]>(['contest-standings', id ?? ''], () => ({ populated: SAMPLE_STANDINGS[id ?? ''] ?? [], empty: [] }), !!id);

/** POST /gamification/targets { memberId, metric, targetValue, startsOn, endsOn } (REVENUE_ADMIN) */
export const useCreateTarget = () => useSampleMutation<Target[], Omit<Target, 'id'>>(['gamification-targets'], (current, t) => ({ next: [{ ...t, id: `tg-${Date.now()}` }, ...(current ?? [])], result: undefined }));
/** DELETE /gamification/targets/:id */
export const useRemoveTarget = () => useSampleMutation<Target[], string>(['gamification-targets'], (current, id) => ({ next: (current ?? []).filter((t) => t.id !== id), result: undefined }));
/** POST /contests/:id/start (REVENUE_ADMIN) */
export const useStartContest = () => useSampleMutation<Contest[], string>(['contests'], (current, id) => ({
  next: (current ?? []).map((c) => (c.id === id ? { ...c, status: 'ACTIVE' as const, startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 14 * 86_400_000).toISOString() } : c)), result: undefined,
}));
