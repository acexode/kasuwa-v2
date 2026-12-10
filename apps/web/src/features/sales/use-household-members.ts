import { useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

/** `emails` and `phones` are the person's stored multi-value fields. */
export type HouseholdMember = { id: string; name: { firstName?: string; lastName?: string } | string; emails: { primaryEmail?: string } | unknown; phones: { primaryPhoneNumber?: string } | unknown };
export type HouseholdMembers = { household: { id: string; name: string; primaryContactId: string | null }; members: HouseholdMember[] };

/** GET /sales/households/:id/members (read on `household`). */
export function useHouseholdMembers(householdId: string) {
  return useQuery({
    queryKey: qk(getTenant(), 'sales', 'households', householdId, 'members'),
    queryFn: async () => (await api.get<{ data: HouseholdMembers }>(`/sales/households/${householdId}/members`)).data,
  });
}
