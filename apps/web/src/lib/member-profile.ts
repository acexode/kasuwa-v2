'use client';

import { useMembers } from '@/features/activities/api';
import { getTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';

/** A teammate's profile card as the member directory serves it. */
export type MemberCard = { id: string; name: string; jobTitle?: string | null; pronunciation?: string | null };

/** Looks a teammate up by member id in the (cached) directory. */
export function useMemberCard(id: unknown): MemberCard | undefined {
  const members = useMembers();
  return typeof id === 'string' ? members.data?.find((m) => m.id === id) : undefined;
}

/** The signed-in user's own card. */
export function useMyCard(): MemberCard | undefined {
  const { state } = useAuth();
  const id = state.status === 'authenticated' ? state.me.memberships.find((m) => m.slug === getTenant())?.memberId : undefined;
  return useMemberCard(id);
}
