import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import type { ListResponse, RecordRow } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** A tag record (object `tag`). */
export type TagOption = { id: string; name: string };
/** POST /sales/tags/apply body: add and remove tag ids on up to 200 records of person, company, lead or opportunity. */
export type TagApplyBody = { object: 'person' | 'company' | 'lead' | 'opportunity'; ids: string[]; add: string[]; remove: string[] };
/** Response: how many records changed. */
export type TagApplyResult = { updated: number };

export const TAGGABLE = ['person', 'company', 'lead', 'opportunity'] as const;

/** GET /records/tag?limit=200 (the workspace's tag records). */
export function useTagOptions(enabled: boolean) {
  return useQuery({
    queryKey: qk(getTenant(), 'records', 'tag', 'options'),
    enabled,
    queryFn: async (): Promise<TagOption[]> => (await api.get<ListResponse<RecordRow>>('/records/tag', { query: { limit: 200 } })).data.map((r) => ({ id: r.id, name: String(r.name ?? '') })),
  });
}

/** POST /sales/tags/apply (update on the object). The record lists are read again afterwards. */
export function useApplyTags() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (b: TagApplyBody) => (await api.post<{ data: TagApplyResult }>('/sales/tags/apply', b)).data,
    onSuccess: (_r, b) => void qc.invalidateQueries({ queryKey: qk(getTenant(), 'records', b.object) }),
    onError: (e) => notify.error(e),
  });
}
