import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** GET /marketing/scoring/people/:personId (the `ai` half is left out: the AI summary card already shows it). */
export type PersonScore = { rule: { score: number; grade: string | null; breakdown: { rule: string; kind: string; points: number; detail?: string }[]; computedAt: string } | null };
/** GET /marketing/attribution/people/:id/touches rows, oldest first. */
export type PersonTouch = {
  id: string; source: string | null; medium: string | null; campaign: string | null; term: string | null; content: string | null; channel: string;
  refType: string | null; refId: string | null; touchedAt: string;
};
export type ContactMarketing = { score: PersonScore; touches: PersonTouch[] };

const key = (personId: string) => qk(getTenant(), 'marketing', 'person', personId, 'card');

/** GET /marketing/scoring/people/:personId and GET /marketing/attribution/people/:id/touches (both need read on `person`). */
export function useContactMarketing(personId: string) {
  return useQuery({
    queryKey: key(personId),
    queryFn: async (): Promise<ContactMarketing> => {
      const [score, touches] = await Promise.all([
        api.get<{ data: PersonScore }>(`/marketing/scoring/people/${personId}`),
        api.get<{ data: PersonTouch[] }>(`/marketing/attribution/people/${personId}/touches`),
      ]);
      return { score: { rule: score.data.rule }, touches: touches.data };
    },
  });
}

/** POST /marketing/scoring/people/:personId/recompute (MARKETING_MANAGE) -> { data: { score, grade } }; then the score is read again. */
export function useRecomputeScore(personId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await api.post<{ data: { score: number; grade: string | null } }>(`/marketing/scoring/people/${personId}/recompute`)).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(personId) }),
    onError: (e) => notify.error(e),
  });
}

/** POST /marketing/tracking/link { personId, url } (MARKETING_SEND) -> { data: { url } }, the same address with this person's `kct` token. */
export function useTrackedLink(personId: string) {
  return useMutation({
    mutationFn: async (url: string) => (await api.post<{ data: { url: string } }>('/marketing/tracking/link', { personId, url })).data,
    onError: (e) => notify.error(e),
  });
}
