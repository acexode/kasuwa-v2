import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** GET /security/login-attempts?locked=true: workspace members who are locked out right now. */
export type LockedSignIn = { email: string; name: string | null; failedAttempts: number; lockedUntil: string; lastIp: string | null };

/** GET /programmes. */
export type Programme = { id: string; name: string };
/** GET /programmes/:id/members. */
export type ProgrammeMember = { userId: string; skills: string[] };
/** GET /members/admin, enough to put a name to each userId. */
export type DirectoryPerson = { userId: string; name: string; email: string };
export type ProgrammeData = { programmes: Programme[]; members: Record<string, ProgrammeMember[]>; directory: DirectoryPerson[] };

const LOCKED = () => qk(getTenant(), 'locked-sign-ins');
const PROGRAMMES = () => qk(getTenant(), 'programme-members');

export function useLockedSignIns(enabled = true) {
  return useQuery({
    queryKey: LOCKED(),
    enabled,
    refetchInterval: 30_000,
    queryFn: async () => (await api.get<ItemResponse<LockedSignIn[]>>('/security/login-attempts', { query: { locked: 'true' } })).data,
  });
}

/** SECURITY flag. The row leaves the list once the server has cleared the lockout. */
export function useUnlockSignIn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (email: string) => { await api.post('/security/login-attempts/unlock', { email }); return email; },
    onSuccess: () => qc.invalidateQueries({ queryKey: LOCKED() }),
    onError: (e) => notify.error(e),
  });
}

/** API_KEYS_AND_WEBHOOKS flag. The key list is the page's own query, so it is refreshed in place. */
export function useChangeKeyRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; roleId: string }) => { await api.patch(`/api-keys/${v.id}/role`, { roleId: v.roleId }); return v; },
    onSuccess: (v) => qc.setQueryData<{ id: string; roleId: string }[]>(qk(getTenant(), 's1', '/api-keys'), (list) => list?.map((k) => (k.id === v.id ? { ...k, roleId: v.roleId } : k))),
    onError: (e) => notify.error(e),
  });
}

export function useProgrammes() {
  return useQuery({
    queryKey: PROGRAMMES(),
    queryFn: async (): Promise<ProgrammeData> => {
      const [programmes, directory] = await Promise.all([api.get<ItemResponse<Programme[]>>('/programmes'), api.get<ItemResponse<DirectoryPerson[]>>('/members/admin')]);
      const lists = await Promise.all(programmes.data.map(async (p) => [p.id, (await api.get<ItemResponse<ProgrammeMember[]>>(`/programmes/${p.id}/members`)).data] as const));
      return { programmes: programmes.data, members: Object.fromEntries(lists), directory: directory.data.map((m) => ({ userId: m.userId, name: m.name, email: m.email })) };
    },
  });
}

export function useProgrammeActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: PROGRAMMES() });
  /** WORKSPACE_MEMBERS flag. Adds the person or updates their skills. */
  const setMember = useMutation({
    mutationFn: async (v: { programmeId: string; userId: string; skills: string[] }) => { await api.put(`/programmes/${v.programmeId}/members/${v.userId}`, { skills: v.skills }); return v; },
    onSuccess: refresh,
    onError: (e) => notify.error(e),
  });
  const removeMember = useMutation({
    mutationFn: async (v: { programmeId: string; userId: string }) => { await api.delete(`/programmes/${v.programmeId}/members/${v.userId}`); return v; },
    onSuccess: refresh,
    onError: (e) => notify.error(e),
  });
  /** WORKSPACE flag. A client programme: its own people, queues and data boundary. Resolves with the new programme. */
  const createProgramme = useMutation({
    mutationFn: async (name: string) => (await api.post<{ data: { id: string; name: string; slug: string } }>('/programmes', { name })).data,
    onSuccess: () => { void refresh(); void qc.invalidateQueries({ queryKey: qk(getTenant(), 'programmes') }); void qc.invalidateQueries({ queryKey: qk(getTenant(), 'setup-progress') }); },
    onError: (e) => notify.error(e),
  });
  return { setMember, removeMember, createProgramme };
}
