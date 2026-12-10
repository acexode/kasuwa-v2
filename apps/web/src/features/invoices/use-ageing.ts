import { useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';

export const AGEING_BUCKETS = ['CURRENT', 'D1_30', 'D31_60', 'D61_90', 'D90_PLUS'] as const;
export type AgeingBucket = (typeof AGEING_BUCKETS)[number];
type Buckets = Record<AgeingBucket, string>;

/** GET /invoices/ageing?asOf=: rows per customer and currency, totals per currency, all in minor units, plus the customers' names. */
export type AgeingReport = {
  asOf: string;
  rows: { companyId: string | null; currency: string; buckets: Buckets; totalMinor: string }[];
  totals: Record<string, Buckets>;
  companyNames: Record<string, string>;
};

export function useAgeing(asOf: string) {
  return useQuery({
    queryKey: qk(getTenant(), 'invoice-ageing', asOf),
    queryFn: async () => (await api.get<ItemResponse<AgeingReport>>('/invoices/ageing', { query: { asOf } })).data,
  });
}
