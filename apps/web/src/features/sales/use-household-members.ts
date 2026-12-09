import { useFixtureQuery } from '@/features/w24c/fixture-data';
import { sampleHousehold, type HouseholdMember, type HouseholdMembers } from './household-members.fixtures';

export type { HouseholdMember, HouseholdMembers };

/** Phase 2: GET /sales/households/:id/members (read on `household`). */
export function useHouseholdMembers(householdId: string) {
  return useFixtureQuery<HouseholdMembers>(['household', householdId], (v) => sampleHousehold(v, householdId));
}
