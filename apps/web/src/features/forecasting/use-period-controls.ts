import { useMutation } from '@tanstack/react-query';
import { notify } from '@/shell/notify';
import { sampleLock, sampleRemind, type PeriodLock, type RemindResult } from './period-controls.fixtures';

export type { PeriodLock, RemindResult };

/** Phase 2: POST /forecast/periods/:periodId/remind (FORECAST_ADJUST or REVENUE_ADMIN; 400 once the period is locked). Refetch the forecast so "reminded today" shows. */
export function useRemindOwners(_periodId: string, notSubmitted: number) {
  return useMutation({ mutationFn: async (): Promise<RemindResult> => sampleRemind(notSubmitted), onError: (e) => notify.error(e) });
}

/** Phase 2: PUT /forecast/periods/:periodId/lock { lockAt: ISO with offset | null }; null goes back to the default rule. Refetch the forecast. */
export function useSetLockTime(_periodId: string, defaultLockAt: string) {
  return useMutation({ mutationFn: async (lockAt: string | null): Promise<PeriodLock> => sampleLock(lockAt, defaultLockAt), onError: (e) => notify.error(e) });
}
