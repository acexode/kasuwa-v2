import type { AdminObject } from '@/features/data-model/admin-model';
import { useSampleMutation, useSampleQuery } from '../sample';
import { sampleRecordTypes } from './record-type-picklists.fixtures';

/**
 * Mirrors GET /metadata/objects/:objectId/record-types -> { data: RecordType[] } (picklistValues: field apiName -> allowed values;
 * a missing key means every option is allowed) and PATCH /metadata/objects/:objectId/record-types/:id { picklistValues }.
 * GET .../record-types/:id/picklists answers the resolved options, which the screen derives from the object's own fields.
 */
export type RecordTypeRow = { id: string; apiName: string; label: string; isActive: boolean; picklistValues: Record<string, string[]> };

export const selectFieldsOf = (object: AdminObject) => object.fields.filter((f) => f.isActive && (f.type === 'SELECT' || f.type === 'MULTI_SELECT') && (f.options ?? []).length > 0);

export function useRecordTypes(object: AdminObject) {
  const first = selectFieldsOf(object)[0];
  return useSampleQuery<RecordTypeRow[]>(['record-types', object.id], () => ({
    populated: sampleRecordTypes(first?.apiName ?? null, (first?.options ?? []).slice(0, 3).map((o) => o.value)),
    empty: [],
  }));
}

export function useSavePicklists(objectId: string) {
  return useSampleMutation<RecordTypeRow[], { id: string; picklistValues: Record<string, string[]> }>(['record-types', objectId], (current, input) => ({
    next: (current ?? []).map((t) => (t.id === input.id ? { ...t, picklistValues: input.picklistValues } : t)),
    result: undefined,
  }));
}
