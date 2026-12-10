import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** POST /forecast/periods/:periodId/remind -> { data: { reminded } }: how many reps who had not submitted were nudged (nobody twice in a day). */
export type RemindResult = { reminded: number };
/** PUT /forecast/periods/:periodId/lock { lockAt } -> the period's lock, in the shape GET .../lock returns. */
export type PeriodLock = { lockAt: string; custom: boolean; locked: boolean; reopenedUntil: string | null; reopenedBy: string | null; reopenReason: string | null };

/** POST /forecast/periods/:periodId/remind (FORECAST_ADJUST or REVENUE_ADMIN; 400 once the period is locked). The forecast is read again afterwards. */
export function useRemindOwners(periodId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await api.post<{ data: RemindResult }>(`/forecast/periods/${periodId}/remind`)).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk(getTenant(), 'forecast') }),
    onError: (e) => notify.error(e),
  });
}

/** PUT /forecast/periods/:periodId/lock { lockAt: ISO with offset | null }; null goes back to the default rule. The forecast is read again afterwards. */
export function useSetLockTime(periodId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (lockAt: string | null) => (await api.put<{ data: PeriodLock }>(`/forecast/periods/${periodId}/lock`, { lockAt })).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk(getTenant(), 'forecast') }),
    onError: (e) => notify.error(e),
  });
}
