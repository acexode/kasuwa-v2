import { useMutation } from '@tanstack/react-query';
import { notify } from '@/shell/notify';
import { useFixtureQuery, useFixtureWriter } from '../w24c/fixture-data';
import { contactMarketingFixture, type ContactMarketing } from './contact-marketing.fixtures';

export type { PersonTouch } from './contact-marketing.fixtures';

const key = (personId: string) => ['contact-marketing', personId];

/**
 * Phase 2: GET /marketing/scoring/people/:personId -> { data: { rule, ai } } and GET /marketing/attribution/people/:id/touches -> { data: touch[] }
 * (both need read on `person`).
 */
export function useContactMarketing(personId: string) {
  return useFixtureQuery(key(personId), contactMarketingFixture);
}

/** Phase 2: POST /marketing/scoring/people/:personId/recompute (MARKETING_MANAGE) -> { data: { score, grade } }; then refetch the score. */
export function useRecomputeScore(personId: string) {
  const write = useFixtureWriter<ContactMarketing>(key(personId));
  return useMutation({
    mutationFn: async () => ({ score: 78, grade: 'B' as string | null }),
    onSuccess: (r) => write((d) => ({ ...d, score: { rule: { score: r.score, grade: r.grade, breakdown: d.score.rule?.breakdown ?? [], computedAt: new Date().toISOString() } } })),
    onError: (e) => notify.error(e),
  });
}

/** Phase 2: POST /marketing/tracking/link { personId, url } (MARKETING_SEND) -> { data: { url } }, the same address with this person's `kct` token. */
export function useTrackedLink(personId: string) {
  return useMutation({
    mutationFn: async (url: string) => {
      const u = new URL(url);
      u.searchParams.set('kct', `sample-${personId.slice(0, 8)}`);
      return { url: u.toString() };
    },
    onError: (e) => notify.error(e),
  });
}
