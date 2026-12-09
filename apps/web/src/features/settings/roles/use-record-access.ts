import { useMutation } from '@tanstack/react-query';
import { notify } from '@/shell/notify';
import { useFixtureQuery, useFixtureWriter } from '../fixture-data';
import { recordAccessFixture, type AccessPath, type RecordAccessData } from './record-access.fixtures';

const KEY = ['record-access'];

/** Phase 2: GET /access/paths and GET /metadata/objects. */
export function useRecordAccess() {
  return useFixtureQuery(KEY, recordAccessFixture);
}

export function useRecordAccessActions() {
  const write = useFixtureWriter<RecordAccessData>(KEY);
  /** Phase 2: PUT /access/objects/:id/private { private }. */
  const setPrivate = useMutation({
    mutationFn: async (v: { id: string; private: boolean }) => v,
    onSuccess: (v) => write((d) => ({ ...d, objects: d.objects.map((o) => (o.id === v.id ? { ...o, isPrivate: v.private } : o)) })),
    onError: (e) => notify.error(e),
  });
  /** Phase 2: POST /access/paths { objectId, label, chain }. The API refuses a path that would make two objects grant access to each other (409). */
  const addPath = useMutation({
    mutationFn: async (p: Omit<AccessPath, 'id'>): Promise<AccessPath> => ({ ...p, id: `ap-${Date.now()}` }),
    onSuccess: (p) => write((d) => ({ ...d, paths: [...d.paths, p] })),
    onError: (e) => notify.error(e),
  });
  /** Phase 2: DELETE /access/paths/:id. */
  const removePath = useMutation({
    mutationFn: async (id: string) => id,
    onSuccess: (id) => write((d) => ({ ...d, paths: d.paths.filter((p) => p.id !== id) })),
    onError: (e) => notify.error(e),
  });
  return { setPrivate, addPath, removePath };
}
