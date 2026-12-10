import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import type { ObjPerm } from './roles-page';
import type { RuleObject } from './rule-builder';

/** GET /permission-sets: the set, the object grants it carries and how many members hold it. */
export type PermissionSet = {
  id: string; label: string; description: string | null; flags: string[];
  canReadAll: boolean; canCreateAll: boolean; canUpdateAll: boolean; canSoftDeleteAll: boolean; canDestroyAll: boolean;
  objectPermissions: ObjPerm[];
  memberCount: number;
};

export type PermissionSetsData = { sets: PermissionSet[]; objects: RuleObject[]; flagNames: string[] };

const KEY = () => qk(getTenant(), 'permission-sets');

export function usePermissionSets() {
  return useQuery({
    queryKey: KEY(),
    queryFn: async (): Promise<PermissionSetsData> => {
      const [sets, objects, flags] = await Promise.all([
        api.get<ItemResponse<PermissionSet[]>>('/permission-sets'),
        api.get<ItemResponse<RuleObject[]>>('/metadata/objects'),
        api.get<ItemResponse<string[]>>('/roles/flags'),
      ]);
      return { sets: sets.data, objects: objects.data, flagNames: flags.data };
    },
  });
}

export function usePermissionSetActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: KEY() });
  const create = useMutation({
    mutationFn: async (label: string): Promise<PermissionSet> => ({ ...(await api.post<ItemResponse<PermissionSet>>('/permission-sets', { label })).data, objectPermissions: [], memberCount: 0 }),
    onSuccess: refresh,
    onError: (e) => notify.error(e),
  });
  const save = useMutation({
    mutationFn: async (s: PermissionSet) => {
      await api.patch(`/permission-sets/${s.id}`, { label: s.label, description: s.description, flags: s.flags, canReadAll: s.canReadAll, canCreateAll: s.canCreateAll, canUpdateAll: s.canUpdateAll, canSoftDeleteAll: s.canSoftDeleteAll, canDestroyAll: s.canDestroyAll });
      await api.put(`/permission-sets/${s.id}/object-permissions`, s.objectPermissions.filter((o) => o.canRead !== null || o.canCreate !== null || o.canUpdate !== null || o.canSoftDelete !== null || o.canDestroy !== null));
      return s;
    },
    onSuccess: refresh,
    onError: (e) => notify.error(e),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => { await api.delete(`/permission-sets/${id}`); return id; },
    onSuccess: refresh,
    onError: (e) => notify.error(e),
  });
  return { create, save, remove };
}
