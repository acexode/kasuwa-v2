import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { personCards } from '@/lib/person-cards';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { STEP_CHIP } from './journey-tree';
import type { JourneyStep } from '@kasuwa/shared';

/** GET /marketing/journeys/:id/enrolments rows plus the person's name and the kind of the step they are on (`stepLabel` is a `chip.*` key of the journey builder). */
export type JourneyPerson = {
  id: string; personId: string; status: 'active' | 'completed' | 'goal_reached' | 'exited'; currentStep: string | null; nextRunAt: string | null;
  exitReason: string | null; enteredAt: string; finishedAt: string | null; version: number; personName: string; stepLabel: string | null;
};

type Row = Omit<JourneyPerson, 'personName' | 'stepLabel'>;

const key = (journeyId: string) => qk(getTenant(), 'marketing', 'journeys', journeyId, 'people');

/** GET /marketing/journeys/:id/enrolments (read on `journey`, newest first, at most 100); names from /records/person/query, steps from the journey record. */
export function useJourneyPeople(journeyId: string) {
  return useQuery({
    queryKey: key(journeyId),
    queryFn: async (): Promise<JourneyPerson[]> => {
      const [rows, journey] = await Promise.all([
        api.get<{ data: Row[] }>(`/marketing/journeys/${journeyId}/enrolments`),
        api.get<{ data: { definition?: { steps?: JourneyStep[] } } }>(`/records/journey/${journeyId}`),
      ]);
      const cards = await personCards(rows.data.map((r) => r.personId));
      const steps = new Map((journey.data.definition?.steps ?? []).map((s) => [s.id, s]));
      return rows.data.map((r) => {
        const step = r.currentStep ? steps.get(r.currentStep) : undefined;
        return { ...r, personName: cards.get(r.personId)?.name ?? '', stepLabel: step ? STEP_CHIP[step.type] : null };
      });
    },
  });
}

/** POST /marketing/journeys/enrolments/:enrolmentId/exit (MARKETING_SEND). The person leaves the journey; nothing already sent is recalled. */
export function useExitJourney(journeyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (enrolmentId: string) => { await api.post(`/marketing/journeys/enrolments/${enrolmentId}/exit`); return enrolmentId; },
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(journeyId) }),
    onError: (e) => notify.error(e),
  });
}
