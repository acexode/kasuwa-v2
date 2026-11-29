'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { CheckIcon, CloseIcon, cn } from '@kasuwa/ui';
import { useConsentOfPerson, type LedgerEntry } from './contact360-api';

const SHOWN = 4;

/** Pure: how a ledger status reads. GRANTED is an opt-in, WITHDRAWN an opt-out; anything else (expired, pending) is shown as it is. */
export function consentKind(status: string): 'in' | 'out' | 'expired' | 'other' {
  return status === 'GRANTED' ? 'in' : status === 'WITHDRAWN' ? 'out' : status === 'EXPIRED' ? 'expired' : 'other';
}

/** Per-channel opt-ins and opt-outs over time, newest first, from the consent ledger. Stays out of the page when the viewer may not read consent. */
export function ConsentHistoryCard({ personId }: { personId: string }) {
  const t = useTranslations('contact360.consent');
  const locale = useLocale();
  const consent = useConsentOfPerson(personId);
  const [all, setAll] = useState(false);
  if (consent.isPending || consent.isError) return null;
  const ledger = consent.data.ledger;
  const shown = all ? ledger : ledger.slice(0, SHOWN);
  const date = (iso: string) => new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const channel = (e: LedgerEntry) => (t.has(`channels.${e.channel}`) ? t(`channels.${e.channel}`) : e.channel);
  const purpose = (e: LedgerEntry) => (t.has(`purposes.${e.purpose}`) ? t(`purposes.${e.purpose}`) : e.purpose);
  const headline = (e: LedgerEntry) => {
    const k = consentKind(e.status);
    return k === 'in' ? t('optedIn', { channel: channel(e) }) : k === 'out' ? t('optedOut', { channel: channel(e) }) : k === 'expired' ? t('expired', { channel: channel(e) }) : t('pending', { channel: channel(e), status: e.status.toLowerCase() });
  };
  return (
    <section aria-label={t('title')} className="flex flex-col gap-2" data-testid="consent-history">
      <h3 className="m-0 text-[14px] font-semibold">{t('title')}</h3>
      {ledger.length === 0 && <p className="m-0 text-[13px] text-slate">{t('empty')}</p>}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {shown.map((e) => {
          const k = consentKind(e.status);
          return (
            <li key={e.id} className="flex gap-2 text-[13px] leading-[1.5]">
              <span className={cn('mt-0.5 flex-none', k === 'in' ? 'text-jade-text' : k === 'out' ? 'text-status-critical-text' : 'text-slate')} aria-hidden>
                {k === 'in' ? <CheckIcon size={14} strokeWidth={2.2} /> : <CloseIcon size={14} strokeWidth={2.2} />}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="font-medium">{headline(e)}</span>
                <span className="text-[12px] text-slate">{e.source ? t('detail', { source: e.source, date: date(e.createdAt) }) : t('purposeOnly', { purpose: purpose(e), date: date(e.createdAt) })}</span>
              </span>
            </li>
          );
        })}
      </ul>
      {ledger.length > SHOWN && (
        <button type="button" onClick={() => setAll((v) => !v)} className="w-fit text-[13px] font-medium text-jade-link hover:underline">{all ? t('less') : t('more', { count: ledger.length })}</button>
      )}
    </section>
  );
}
