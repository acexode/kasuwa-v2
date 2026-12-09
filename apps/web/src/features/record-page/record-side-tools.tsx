'use client';

import { LeadConsentCard } from '@/features/compliance/lead-consent-card';
import { DealSplitsCard } from '@/features/sales/deal-splits-card';
import { HouseholdMembersCard } from '@/features/sales/household-members-card';
import { LeadAssignCard } from '@/features/sales/lead-assign-card';

/** Object-specific cards in the context column, above the related records. Nothing renders for objects without one. */
export function RecordSideTools({ object, recordId, record, name }: { object: string; recordId: string; record: Record<string, unknown>; name: string }) {
  if (object === 'lead') {
    return <div className="mb-4 flex flex-col gap-4"><LeadAssignCard leadId={recordId} ownerId={(record.ownerId as string | null | undefined) ?? null} /><LeadConsentCard leadId={recordId} name={name} /></div>;
  }
  if (object === 'opportunity') return <div className="mb-4"><DealSplitsCard opportunityId={recordId} /></div>;
  if (object === 'household') return <div className="mb-4"><HouseholdMembersCard householdId={recordId} /></div>;
  return null;
}
