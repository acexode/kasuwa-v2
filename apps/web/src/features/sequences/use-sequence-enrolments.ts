import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { personCards } from '@/lib/person-cards';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** GET /sequences/:id/enrolments rows, plus the person's name and company. */
export type SequenceEnrolment = {
  id: string; personId: string; status: 'active' | 'replied' | 'completed' | 'stopped'; stepIndex: number; nextDueAt: string | null;
  stopReason: string | null; enrolledAt: string; finishedAt: string | null; personName: string; company: string | null;
};
/** GET /sequences/:id/stats */
export type SequenceStats = { enrolled: number; active: number; replied: number; completed: number; stopped: number };
export type SequenceEnrolmentData = { enrolments: SequenceEnrolment[]; stats: SequenceStats };

const key = (sequenceId: string) => qk(getTenant(), 'sequences', sequenceId, 'enrolments');

/** GET /sequences/:id/enrolments and GET /sequences/:id/stats (read on `sequence`); names from /records/person/query. */
export function useSequenceEnrolments(sequenceId: string) {
  return useQuery({
    queryKey: key(sequenceId),
    queryFn: async (): Promise<SequenceEnrolmentData> => {
      const [rows, stats] = await Promise.all([
        api.get<{ data: Omit<SequenceEnrolment, 'personName' | 'company'>[] }>(`/sequences/${sequenceId}/enrolments`),
        api.get<{ data: SequenceStats }>(`/sequences/${sequenceId}/stats`),
      ]);
      const cards = await personCards(rows.data.map((r) => r.personId), true);
      return { enrolments: rows.data.map((r) => ({ ...r, personName: cards.get(r.personId)?.name ?? '', company: cards.get(r.personId)?.company ?? null })), stats: stats.data };
    },
  });
}

/** POST /sequences/enrolments/:enrolmentId/stop (update on `sequence`). */
export function useStopEnrolment(sequenceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (enrolmentId: string) => { await api.post(`/sequences/enrolments/${enrolmentId}/stop`); return enrolmentId; },
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(sequenceId) }),
    onError: (e) => notify.error(e),
  });
}
