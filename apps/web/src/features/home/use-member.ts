'use client';

import { useAuth } from '@/lib/auth';

/** The signed-in member's id and role name in this workspace (undefined while signed out or loading). */
export function useMembership(tenant: string): { memberId?: string; role?: string } {
  const { state } = useAuth();
  const m = state.status === 'authenticated' ? state.me.memberships.find((x) => x.slug === tenant) : undefined;
  return { memberId: m?.memberId, role: m?.role ?? undefined };
}

export const useMemberId = (tenant: string): string | undefined => useMembership(tenant).memberId;
