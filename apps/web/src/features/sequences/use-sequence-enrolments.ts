import { useMutation } from '@tanstack/react-query';
import { notify } from '@/shell/notify';
import { useFixtureQuery, useFixtureWriter } from '../w24c/fixture-data';
import { sequenceEnrolmentsFixture, type SequenceEnrolmentData } from './sequence-enrolments.fixtures';

export type { SequenceEnrolment, SequenceStats } from './sequence-enrolments.fixtures';

const key = (sequenceId: string) => ['sequence-enrolments', sequenceId];

/** Phase 2: GET /sequences/:id/enrolments?status= -> { data: row[] } and GET /sequences/:id/stats -> { data: { enrolled, active, replied, completed, stopped } }. */
export function useSequenceEnrolments(sequenceId: string) {
  return useFixtureQuery(key(sequenceId), sequenceEnrolmentsFixture);
}

/** Phase 2: POST /sequences/enrolments/:enrolmentId/stop (needs update on `sequence`). */
export function useStopEnrolment(sequenceId: string) {
  const write = useFixtureWriter<SequenceEnrolmentData>(key(sequenceId));
  return useMutation({
    mutationFn: async (enrolmentId: string) => enrolmentId,
    onSuccess: (id) => write((d) => ({
      enrolments: d.enrolments.map((e) => (e.id === id ? { ...e, status: 'stopped', stopReason: 'manual', nextDueAt: null, finishedAt: new Date().toISOString() } : e)),
      stats: { ...d.stats, active: Math.max(0, d.stats.active - 1), stopped: d.stats.stopped + 1 },
    })),
    onError: (e) => notify.error(e),
  });
}
