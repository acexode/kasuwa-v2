import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** GET /fx/settings. */
export type FxSettings = { corporateCurrency: string; provider: string; lastSyncedAt: string | null };
/** GET /fx/rates: `date` is a YYYY-MM-DD day. */
export type FxRate = { date: string; base: string; quote: string; rate: number; source: string };
export type CurrencyData = { settings: FxSettings; rates: FxRate[] };

export const CURRENCIES = ['NGN', 'USD', 'EUR', 'GBP', 'GHS', 'KES', 'ZAR', 'XOF'] as const;
/** Currencies pulled against the corporate currency when "Sync now" runs. */
const SYNC_BASES = ['USD', 'EUR', 'GBP'] as const;

const KEY = () => qk(getTenant(), 'currency');

export function useCurrency() {
  return useQuery({
    queryKey: KEY(),
    queryFn: async (): Promise<CurrencyData> => {
      const [settings, rates] = await Promise.all([api.get<ItemResponse<FxSettings>>('/fx/settings'), api.get<ItemResponse<FxRate[]>>('/fx/rates')]);
      return { settings: settings.data, rates: rates.data };
    },
  });
}

export function useCurrencyActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: KEY() });
  const setCorporate = useMutation({
    mutationFn: async (corporateCurrency: string) => (await api.put<ItemResponse<FxSettings>>('/fx/settings', { corporateCurrency })).data,
    onSuccess: refresh,
    onError: (e) => notify.error(e),
  });
  /** Pulls today's rate of each base currency into the corporate currency; the server stamps the sync time. */
  const sync = useMutation({
    mutationFn: async (corporate: string) => {
      const date = new Date().toISOString().slice(0, 10);
      let upserted = 0;
      for (const base of SYNC_BASES.filter((b) => b !== corporate)) {
        upserted += (await api.post<ItemResponse<{ upserted: number }>>('/fx/sync', { date, base, quotes: [corporate] })).data.upserted;
      }
      return { date, upserted };
    },
    onSuccess: refresh,
    onError: (e) => notify.error(e),
  });
  return { setCorporate, sync };
}
