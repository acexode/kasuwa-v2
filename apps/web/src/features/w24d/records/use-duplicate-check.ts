import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { labelOf } from '@/features/fields/titles';
import { objectMetaOptions } from '@/features/objects/use-object';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse, RecordRow } from '@/lib/contracts';
import { qk } from '@/lib/query-client';

/**
 * POST /records/:object/duplicates/check { record } -> { data: { hasDuplicates, matches: { id, score, matchedOn }[] } }
 * (matches are strong ones only, score >= 0.85). The route returns ids only, so `label` is read from each match's record.
 */
export type DuplicateMatchView = { id: string; label: string; score: number; matchedOn: string[] };
export type DuplicateCheck = { hasDuplicates: boolean; matches: DuplicateMatchView[] };

const clean = (record: Record<string, unknown>) => Object.fromEntries(Object.entries(record).filter(([, v]) => v !== null && v !== undefined && v !== ''));
const text = (record: Record<string, unknown>) => JSON.stringify(clean(record));

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => { const h = setTimeout(() => setV(value), process.env.NODE_ENV === 'test' ? 0 : ms); return () => clearTimeout(h); }, [value, ms]);
  return v;
}

/** Checks the draft while it is typed; nothing is asked until there is something to compare (3+ characters of text). */
export function useDuplicateCheck(object: string, record: Record<string, unknown>) {
  const qc = useQueryClient();
  const key = useDebounced(text(record), 500);
  const enabled = key.replace(/[^a-zA-Z0-9]/g, '').length >= 3;
  return useQuery({
    queryKey: qk(getTenant(), 'duplicates', 'check', object, key),
    enabled,
    staleTime: 30_000,
    retry: false,
    queryFn: async (): Promise<DuplicateCheck> => {
      const res = (await api.post<{ data: { hasDuplicates: boolean; matches: { id: string; score: number; matchedOn: string[] }[] } }>(`/records/${object}/duplicates/check`, { record: JSON.parse(key) })).data;
      const top = res.matches.slice(0, 3);
      const meta = top.length ? await qc.fetchQuery(objectMetaOptions(object)).catch(() => null) : null;
      const labels = await Promise.all(top.map(async (m) => {
        try { return labelOf(meta, (await api.get<ItemResponse<RecordRow>>(`/records/${object}/${m.id}`)).data, m.id.slice(0, 8)); } catch { return m.id.slice(0, 8); }
      }));
      return { hasDuplicates: res.hasDuplicates, matches: res.matches.map((m, i) => ({ ...m, label: labels[i] ?? m.id.slice(0, 8) })) };
    },
  });
}
