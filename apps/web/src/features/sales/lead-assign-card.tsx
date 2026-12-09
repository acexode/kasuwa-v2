'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@kasuwa/ui';
import { useAccess } from '@/features/actions/access';
import { useMembers } from '@/features/activities/api';
import { useAssignLead, type LeadAssignResult } from './use-lead-assign';

/** Re-run the assignment rules on a lead and say who they chose and why. */
export function LeadAssignCard({ leadId, ownerId }: { leadId: string; ownerId: string | null }) {
  const t = useTranslations('w24cLeads.assign');
  const { can } = useAccess();
  const members = useMembers();
  const assign = useAssignLead(leadId);
  const [result, setResult] = useState<LeadAssignResult | null>(null);
  const nameOf = (id: string | null) => (members.data ?? []).find((m) => m.id === id)?.name ?? t('someone');
  const line = !result ? null : !result.changed || !result.ownerId ? t('unchanged') : result.ruleName ? t('assignedBy', { name: nameOf(result.ownerId), rule: result.ruleName }) : t('assigned', { name: nameOf(result.ownerId) });
  return (
    <section aria-label={t('title')} className="flex flex-col gap-2" data-testid="lead-assign">
      <h3 className="m-0 text-[14px] font-semibold">{t('title')}</h3>
      <p className="m-0 text-[13px] text-slate">{t('hint')}</p>
      {line && <p role="status" className="m-0 text-[13px] font-medium">{line}</p>}
      {can('lead', 'update') && (
        <Button size="sm" variant="secondary" className="w-fit" disabled={assign.isPending || members.isPending}
          onClick={() => assign.mutate({ candidateOwnerIds: (members.data ?? []).map((m) => m.id), currentOwnerId: result?.ownerId ?? ownerId }, { onSuccess: setResult })}>{t('run')}</Button>
      )}
    </section>
  );
}
