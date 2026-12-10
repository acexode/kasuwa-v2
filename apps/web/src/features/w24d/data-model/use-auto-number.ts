import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAdminObjects } from '@/features/data-model/objects-admin-page';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

export type AutoNumberSettings = { prefix: string; padding: number; start: number };
/** The field returned by POST /metadata/objects/:objectId/auto-number-fields (TEXT, unique, read-only, settings.autoNumber). */
export type AutoNumberField = { id: string; apiName: string; label: string; settings: { autoNumber: AutoNumberSettings; readOnly: true } };
export type AutoNumberInput = { apiName: string; label: string } & AutoNumberSettings;

/** "JOB-" + 5 + 1 -> JOB-00001: the value the first record gets. */
export const autoNumberExample = (s: AutoNumberSettings, offset = 0) => `${s.prefix}${String(s.start + offset).padStart(s.padding, '0')}`;

/** The object's fields that carry settings.autoNumber, read from the data-model object list the page already loads. */
export function useAutoNumberFields(objectId: string) {
  const objects = useAdminObjects();
  const data: AutoNumberField[] | undefined = objects.data?.find((o) => o.id === objectId)?.fields
    .filter((f) => !!f.settings?.autoNumber)
    .map((f) => ({ id: f.id, apiName: f.apiName, label: f.label, settings: { autoNumber: f.settings.autoNumber as AutoNumberSettings, readOnly: true as const } }));
  return { data, isLoading: objects.isLoading, error: objects.error };
}

export function useCreateAutoNumber(objectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: AutoNumberInput): Promise<AutoNumberField> => {
      const { apiName, label, prefix, padding, start } = input;
      return (await api.post<{ data: AutoNumberField }>(`/metadata/objects/${objectId}/auto-number-fields`, { apiName, label, prefix, padding, start })).data;
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: qk(getTenant(), 'metadata') }); },
  });
}
