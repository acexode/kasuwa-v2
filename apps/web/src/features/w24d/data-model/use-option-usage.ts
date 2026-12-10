import { useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

/** GET /metadata/fields/:fieldId/options/:value/usage -> { data: { records: number } }, one call per option value. */
export type OptionUsage = Record<string, number>;

export function useOptionUsage(fieldId: string, values: string[]) {
  return useQuery({
    queryKey: qk(getTenant(), 'metadata', 'option-usage', fieldId, values.join('|')),
    enabled: values.length > 0,
    queryFn: async (): Promise<OptionUsage> => {
      const counts = await Promise.all(values.map(async (v) => (await api.get<{ data: { records: number } }>(`/metadata/fields/${fieldId}/options/${encodeURIComponent(v)}/usage`)).data.records));
      return Object.fromEntries(values.map((v, i) => [v, counts[i]!]));
    },
  });
}
