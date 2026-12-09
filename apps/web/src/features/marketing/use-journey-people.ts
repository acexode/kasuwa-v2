import { useMutation } from '@tanstack/react-query';
import { notify } from '@/shell/notify';
import { useFixtureQuery, useFixtureWriter } from '../w24c/fixture-data';
import { journeyPeopleFixture, type JourneyPerson } from './journey-people.fixtures';

export type { JourneyPerson };

const key = (journeyId: string) => ['journey-people', journeyId];

/** Phase 2: GET /marketing/journeys/:id/enrolments?status=&version= -> { data: row[] } (newest first, at most 100); name and step label are joined client-side. */
export function useJourneyPeople(journeyId: string) {
  return useFixtureQuery(key(journeyId), journeyPeopleFixture);
}

/** Phase 2: POST /marketing/journeys/enrolments/:enrolmentId/exit (MARKETING_SEND). The person leaves the journey; nothing already sent is recalled. */
export function useExitJourney(journeyId: string) {
  const write = useFixtureWriter<JourneyPerson[]>(key(journeyId));
  return useMutation({
    mutationFn: async (enrolmentId: string) => enrolmentId,
    onSuccess: (id) => write((list) => list.map((e) => (e.id === id ? { ...e, status: 'exited', exitReason: 'manual', nextRunAt: null, currentStep: null, stepLabel: null, finishedAt: new Date().toISOString() } : e))),
    onError: (e) => notify.error(e),
  });
}
