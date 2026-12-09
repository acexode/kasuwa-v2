'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Skeleton } from '@kasuwa/ui';
import { Pill, type PillTone } from '@/features/relay/relay-ui';
import { ConsentManageSheet } from './consent-manage';
import { useConsentSubject } from './use-consent-subject';

const TONE: Record<string, PillTone> = { GRANTED: 'jade', WITHDRAWN: 'critical', DENIED: 'critical', EXPIRED: 'champagne', PENDING: 'neutral' };

/** Consent on a lead's page: where they stand on each channel, the lawful basis, and a way to record either. Same card shape as the contact page. */
export function LeadConsentCard({ leadId, name }: { leadId: string; name: string }) {
  const t = useTranslations('w24cConsent.lead');
  const c = useTranslations('compliance');
  const q = useConsentSubject({ kind: 'lead', id: leadId });
  const [managing, setManaging] = useState(false);
  return (
    <section aria-label={t('title')} className="flex flex-col gap-2" data-testid="lead-consent">
      <div className="flex items-center gap-2">
        <h3 className="m-0 flex-1 text-[14px] font-semibold">{t('title')}</h3>
        <button type="button" onClick={() => setManaging(true)} className="w-fit border-0 bg-transparent p-0 text-[13px] font-medium text-jade-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-focus">{t('manage')}</button>
      </div>
      {q.isPending ? <Skeleton className="h-12" /> : q.isError ? <p role="alert" className="m-0 text-[13px] text-status-critical-text">{t('error')}</p> : (
        <>
          {q.data.standing.length === 0 ? <p className="m-0 text-[13px] text-slate">{t('empty')}</p> : (
            <div className="flex flex-wrap gap-1.5">
              {q.data.standing.map((s) => <Pill key={`${s.purpose}${s.channel}`} tone={TONE[s.status] ?? 'neutral'}>{t(`channel.${s.channel}`)} · {c(`consentStatus.${s.status}`)}</Pill>)}
            </div>
          )}
          <span className="text-[12px] text-slate">{q.data.processing[0] ? t('basis', { basis: c(`lawfulBasis.${q.data.processing[0].lawfulBasis}`) }) : t('noBasis')}</span>
        </>
      )}
      {managing && <ConsentManageSheet subject={{ kind: 'lead', id: leadId }} name={name} open onOpenChange={(o) => !o && setManaging(false)} />}
    </section>
  );
}
