import { useMutation } from '@tanstack/react-query';
import { useFixtureQuery, useFixtureWriter } from '@/features/w24c/fixture-data';
import { notify } from '@/shell/notify';
import { asSplits, sampleSplits, type DealSplit, type DealSplits, type SplitInput } from './deal-splits.fixtures';

export type { DealSplit, DealSplits, SplitInput };

/** Phase 2: GET /sales/opportunities/:id/splits (the `seed` argument goes away). */
export function useDealSplits(opportunityId: string, seed: string[]) {
  return useFixtureQuery<DealSplits>(['splits', opportunityId, seed.join(',')], (v) => sampleSplits(v, seed), seed.length > 0);
}

/** Phase 2: PUT /sales/opportunities/:id/splits { splits: SplitInput[] } (update on `opportunity`; 422 unless the percents total 100) -> the saved DealSplits. */
export function useSaveSplits(opportunityId: string, seed: string[]) {
  const write = useFixtureWriter<DealSplits>(['splits', opportunityId, seed.join(',')]);
  return useMutation({
    mutationFn: async (splits: SplitInput[]): Promise<DealSplits> => asSplits(splits.map((s, i) => ({ ...s, id: `split-${Date.now()}-${i}` }))),
    onSuccess: (r) => write(() => r),
    onError: (e) => notify.error(e),
  });
}
