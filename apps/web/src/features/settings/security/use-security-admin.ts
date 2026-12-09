import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useFixtureQuery, useFixtureWriter } from '../fixture-data';
import { lockedSignInsFixture, programmesFixture, type LockedSignIn, type ProgrammeData } from './security-admin.fixtures';

const LOCKED = ['locked-sign-ins'];
const PROGRAMMES = ['programmes'];

/** Phase 2: an additive GET /security/login-attempts?locked=true. */
export function useLockedSignIns() {
  return useFixtureQuery(LOCKED, lockedSignInsFixture);
}

/** Phase 2: POST /security/login-attempts/unlock { email } (SECURITY, 204). */
export function useUnlockSignIn() {
  const write = useFixtureWriter<LockedSignIn[]>(LOCKED);
  return useMutation({
    mutationFn: async (email: string) => email,
    onSuccess: (email) => write((list) => list.filter((l) => l.email.toLowerCase() !== email.toLowerCase())),
    onError: (e) => notify.error(e),
  });
}

/** Phase 2: PATCH /api-keys/:id/role { roleId } (API_KEYS_AND_WEBHOOKS, 204). The key list is the real one, so the cache is patched in place. */
export function useChangeKeyRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; roleId: string }) => v,
    onSuccess: (v) => qc.setQueryData<{ id: string; roleId: string }[]>(qk(getTenant(), 's1', '/api-keys'), (list) => list?.map((k) => (k.id === v.id ? { ...k, roleId: v.roleId } : k))),
    onError: (e) => notify.error(e),
  });
}

/** Phase 2: GET /programmes (additive), GET /programmes/:id/members, GET /members/admin. */
export function useProgrammes() {
  return useFixtureQuery(PROGRAMMES, programmesFixture);
}

export function useProgrammeActions() {
  const write = useFixtureWriter<ProgrammeData>(PROGRAMMES);
  /** Phase 2: PUT /programmes/:id/members/:userId { skills } (WORKSPACE_MEMBERS, 204). Adds or updates. */
  const setMember = useMutation({
    mutationFn: async (v: { programmeId: string; userId: string; skills: string[] }) => v,
    onSuccess: (v) => write((d) => {
      const cur = d.members[v.programmeId] ?? [];
      const next = cur.some((m) => m.userId === v.userId) ? cur.map((m) => (m.userId === v.userId ? { ...m, skills: v.skills } : m)) : [...cur, { userId: v.userId, skills: v.skills }];
      return { ...d, members: { ...d.members, [v.programmeId]: next } };
    }),
    onError: (e) => notify.error(e),
  });
  /** Phase 2: DELETE /programmes/:id/members/:userId. */
  const removeMember = useMutation({
    mutationFn: async (v: { programmeId: string; userId: string }) => v,
    onSuccess: (v) => write((d) => ({ ...d, members: { ...d.members, [v.programmeId]: (d.members[v.programmeId] ?? []).filter((m) => m.userId !== v.userId) } })),
    onError: (e) => notify.error(e),
  });
  return { setMember, removeMember };
}
