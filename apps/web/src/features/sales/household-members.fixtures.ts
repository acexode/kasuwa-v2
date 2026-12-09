// W24-C phase 1 sample data, replaced by the API in phase 2.
import type { FixtureVariant } from '@/features/w24c/fixture-data';

/** GET /sales/households/:id/members -> { data }. `emails` and `phones` are the person's stored multi-value fields. */
export type HouseholdMember = { id: string; name: { firstName?: string; lastName?: string } | string; emails: { primaryEmail?: string } | unknown; phones: { primaryPhoneNumber?: string } | unknown };
export type HouseholdMembers = { household: { id: string; name: string; primaryContactId: string | null }; members: HouseholdMember[] };

export function sampleHousehold(variant: FixtureVariant, id: string): HouseholdMembers {
  if (variant === 'empty') return { household: { id, name: 'Okonkwo household', primaryContactId: null }, members: [] };
  return {
    household: { id, name: 'Okonkwo household', primaryContactId: 'p-1' },
    members: [
      { id: 'p-1', name: { firstName: 'Chinedu', lastName: 'Okonkwo' }, emails: { primaryEmail: 'chinedu.okonkwo@example.ng' }, phones: { primaryPhoneNumber: '+234 803 555 0142' } },
      { id: 'p-2', name: { firstName: 'Ngozi', lastName: 'Okonkwo' }, emails: { primaryEmail: 'ngozi.okonkwo@example.ng' }, phones: { primaryPhoneNumber: '+234 805 555 0177' } },
      { id: 'p-3', name: { firstName: 'Emeka', lastName: 'Okonkwo' }, emails: { primaryEmail: null }, phones: { primaryPhoneNumber: null } },
    ],
  };
}
