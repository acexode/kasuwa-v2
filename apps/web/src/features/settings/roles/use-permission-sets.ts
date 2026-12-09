import { useMutation } from '@tanstack/react-query';
import { notify } from '@/shell/notify';
import { useFixtureQuery, useFixtureWriter } from '../fixture-data';
import { permissionSetsFixture, type PermissionSet, type PermissionSetsData } from './permission-sets.fixtures';

const KEY = ['permission-sets'];

/** Phase 2: GET /permission-sets, GET /metadata/objects and GET /roles/flags. */
export function usePermissionSets() {
  return useFixtureQuery(KEY, permissionSetsFixture);
}

export function usePermissionSetActions() {
  const write = useFixtureWriter<PermissionSetsData>(KEY);
  /** Phase 2: POST /permission-sets. */
  const create = useMutation({
    mutationFn: async (label: string): Promise<PermissionSet> => ({ id: `ps-${Date.now()}`, label, description: null, flags: [], canReadAll: false, canCreateAll: false, canUpdateAll: false, canSoftDeleteAll: false, canDestroyAll: false, objectPermissions: [], memberCount: 0 }),
    onSuccess: (s) => write((d) => ({ ...d, sets: [...d.sets, s] })),
    onError: (e) => notify.error(e),
  });
  /** Phase 2: PATCH /permission-sets/:id, then PUT /permission-sets/:id/object-permissions. */
  const save = useMutation({
    mutationFn: async (s: PermissionSet) => s,
    onSuccess: (s) => write((d) => ({ ...d, sets: d.sets.map((x) => (x.id === s.id ? s : x)) })),
    onError: (e) => notify.error(e),
  });
  /** Phase 2: DELETE /permission-sets/:id. */
  const remove = useMutation({
    mutationFn: async (id: string) => id,
    onSuccess: (id) => write((d) => ({ ...d, sets: d.sets.filter((x) => x.id !== id) })),
    onError: (e) => notify.error(e),
  });
  return { create, save, remove };
}
