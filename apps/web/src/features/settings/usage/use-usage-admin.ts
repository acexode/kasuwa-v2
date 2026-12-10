import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { notify } from '@/shell/notify';

/** GET /usage/rates: credits per unit of each metered action, the credit price in minor units and the rollover cap. */
export type UsageRates = { rateTable: Record<string, number>; currency: string; creditPriceMinor: number; rolloverCap: number | null };

/** The metered actions in the rate table (DEFAULT_RATE_TABLE on the API). */
export const USAGE_METERS = ['ai_tokens', 'ai_cache_tokens', 'workflow_run', 'code_execution', 'email_sent', 'api_request', 'storage_mb'] as const;

/** POST /usage/grants body: the reason is kept on the grant and in the audit log. */
export type GrantInput = { kind: 'trial' | 'topup' | 'compensation' | 'plan'; amount: number; expiresAt?: string; reason: string };
/** POST /usage/limits/:id/override body. */
export type OverrideInput = { limitId: string; maxValue: number; expiresAt: string; reason: string };
/** PUT /usage/rates body. */
export type RatesInput = UsageRates & { reason: string };

const RATES = ['usage', 'rates'];

export function useUsageRates() {
  return useQuery({ queryKey: RATES, queryFn: async () => (await api.get<ItemResponse<UsageRates>>('/usage/rates')).data });
}

export function useUsageAdmin() {
  const qc = useQueryClient();
  /** Admin only (BILLING). The balance, grants and credit lists on the page refresh with it. */
  const grant = useMutation({
    mutationFn: async (i: GrantInput) => (await api.post<ItemResponse<{ id: string }>>('/usage/grants', i)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['usage'] }),
    onError: (e) => notify.error(e),
  });
  const setRates = useMutation({
    mutationFn: async (i: RatesInput) => { await api.put('/usage/rates', i); return i; },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['usage'] }),
    onError: (e) => notify.error(e),
  });
  const override = useMutation({
    mutationFn: async ({ limitId, ...body }: OverrideInput) => api.post(`/usage/limits/${limitId}/override`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['usage'] }),
    onError: (e) => notify.error(e),
  });
  return { grant, setRates, override };
}
