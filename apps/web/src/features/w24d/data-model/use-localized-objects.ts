import { useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

/**
 * GET /metadata/localized-objects?locale= -> { data: ObjectMetadata[] (labels already translated), locale }, compared with
 * GET /metadata/objects (the untranslated labels) so the card can show both.
 */
export type LocalizedObject = { id: string; apiName: string; labelSingular: string; labelPlural: string; source: { labelSingular: string; labelPlural: string } };
type Names = { id: string; apiName: string; labelSingular: string; labelPlural: string };

export function useLocalizedObjects(locale: string) {
  return useQuery({
    queryKey: qk(getTenant(), 'metadata', 'localized-objects', locale),
    queryFn: async (): Promise<LocalizedObject[]> => {
      const [loc, base] = await Promise.all([
        api.get<{ data: Names[] }>('/metadata/localized-objects', { query: { locale } }),
        api.get<{ data: Names[] }>('/metadata/objects'),
      ]);
      const source = new Map(base.data.map((o) => [o.id, o]));
      return loc.data.map((o) => ({
        id: o.id, apiName: o.apiName, labelSingular: o.labelSingular, labelPlural: o.labelPlural,
        source: { labelSingular: source.get(o.id)?.labelSingular ?? o.labelSingular, labelPlural: source.get(o.id)?.labelPlural ?? o.labelPlural },
      }));
    },
  });
}
