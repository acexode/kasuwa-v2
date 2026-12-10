import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AdminObject } from '@/features/data-model/admin-model';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

/**
 * GET /metadata/objects/:objectId/record-types -> { data: RecordType[] } (picklistValues: field apiName -> allowed values;
 * a missing key means every option is allowed) and PATCH /metadata/objects/:objectId/record-types/:id { picklistValues }.
 * The picklist fields and their options come from the object's own metadata, so no second call is needed.
 */
export type RecordTypeRow = { id: string; apiName: string; label: string; isActive: boolean; picklistValues: Record<string, string[]> };

export const selectFieldsOf = (object: AdminObject) => object.fields.filter((f) => f.isActive && (f.type === 'SELECT' || f.type === 'MULTI_SELECT') && (f.options ?? []).length > 0);

const typesKey = (objectId: string) => qk(getTenant(), 'metadata', 'record-types', objectId);

export function useRecordTypes(object: AdminObject) {
  return useQuery({ queryKey: typesKey(object.id), queryFn: async () => (await api.get<{ data: RecordTypeRow[] }>(`/metadata/objects/${object.id}/record-types`)).data });
}

export function useSavePicklists(objectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id: string; picklistValues: Record<string, string[]> }) => {
      await api.patch(`/metadata/objects/${objectId}/record-types/${input.id}`, { picklistValues: input.picklistValues });
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: typesKey(objectId) }); },
  });
}
