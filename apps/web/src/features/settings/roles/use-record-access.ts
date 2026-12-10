import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** GET /access/paths. */
export type AccessPath = { id: string; objectId: string; label: string; chain: { fromField: string; toObject: string }[] };
/** GET /access/objects: one row per object with its privacy flag. */
export type AccessObject = { id: string; apiName: string; labelPlural: string; isPrivate: boolean };
export type RecordAccessData = { paths: AccessPath[]; objects: AccessObject[] };

const KEY = () => qk(getTenant(), 'record-access');

export function useRecordAccess() {
  return useQuery({
    queryKey: KEY(),
    queryFn: async (): Promise<RecordAccessData> => {
      const [paths, objects] = await Promise.all([api.get<ItemResponse<AccessPath[]>>('/access/paths'), api.get<ItemResponse<AccessObject[]>>('/access/objects')]);
      return { paths: paths.data, objects: objects.data };
    },
  });
}

export function useRecordAccessActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: KEY() });
  const setPrivate = useMutation({
    mutationFn: async (v: { id: string; private: boolean }) => { await api.put(`/access/objects/${v.id}/private`, { private: v.private }); return v; },
    onSuccess: refresh,
    onError: (e) => notify.error(e),
  });
  /** The API refuses a path that would make two objects grant access to each other (409). */
  const addPath = useMutation({
    mutationFn: async (p: Omit<AccessPath, 'id'>): Promise<AccessPath> => ({ ...p, id: (await api.post<ItemResponse<{ id: string }>>('/access/paths', { objectId: p.objectId, label: p.label, chain: p.chain })).data.id }),
    onSuccess: refresh,
    onError: (e) => notify.error(e),
  });
  const removePath = useMutation({
    mutationFn: async (id: string) => { await api.delete(`/access/paths/${id}`); return id; },
    onSuccess: refresh,
    onError: (e) => notify.error(e),
  });
  return { setPrivate, addPath, removePath };
}
