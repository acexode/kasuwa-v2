'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { UserPreferenceValues } from '@/lib/contracts';
import { qk } from '@/lib/query-client';

export type MyProfile = {
  id: string; email: string; emailVerifiedAt: string | null; name: string; givenNames: string[]; familyName: string | null;
  avatarUrl: string | null; locale: string; timeZone: string; preferences: UserPreferenceValues; passwordChangedAt: string; permissionFlags: string[];
};

export type ProfilePatch = { name?: string; givenNames?: string[]; familyName?: string | null; avatarUrl?: string | null };

/** The signed-in user, from GET /me/profile (needs a tenant header: the response also carries the member's permission flags). */
export function useMyProfile() {
  const { state } = useAuth();
  return useQuery({
    queryKey: qk(getTenant(), 'me', 'profile'),
    enabled: state.status === 'authenticated',
    staleTime: 60_000,
    queryFn: async () => (await api.get<{ data: MyProfile }>('/me/profile')).data,
  });
}

export function useUpdateProfile() {
  const qc = useQueryClient();
  const { refreshMe } = useAuth();
  return useMutation({
    mutationFn: async (patch: ProfilePatch) => (await api.patch<{ data: MyProfile }>('/me/profile', patch)).data,
    onSuccess: async (data) => {
      qc.setQueryData(qk(getTenant(), 'me', 'profile'), data);
      await refreshMe();
    },
  });
}
