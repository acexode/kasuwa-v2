'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useFormat } from '@/lib/preferences';
import { Pill, relPrimary, type PillTone } from '@/features/relay/relay-ui';
import { Labelled, YouInput } from '@/features/settings/you-ui';
import { ConsentChannelRows } from './consent-manage';
import { CpCard, CpEmpty } from './cp-ui';
import { useConsentSubject } from './use-consent-subject';

const TONE: Record<string, PillTone> = { GRANTED: 'jade', WITHDRAWN: 'critical', DENIED: 'critical', EXPIRED: 'champagne', PENDING: 'neutral' };
const looksLikeContactPoint = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) || /^\+?[0-9][0-9\s-]{6,}$/.test(v);

function Result({ address }: { address: string }) {
  const t = useTranslations('w24cConsent.point');
  const c = useTranslations('compliance');
  const f = useFormat();
  const q = useConsentSubject({ kind: 'point', address });
  const ledger = q.data?.ledger ?? [];
  return (
    <div className="flex flex-col gap-4 border-t border-divider pt-4" data-testid="contact-point-result">
      <ConsentChannelRows subject={{ kind: 'point', address }} />
      <div className="flex flex-col">
        <span className="pb-1 text-[13px] font-medium">{t('history')}</span>
        {q.isPending ? null : ledger.length === 0 ? <CpEmpty>{t('noHistory')}</CpEmpty> : ledger.slice(0, 5).map((e) => (
          <div key={e.id} className="flex min-h-11 items-center gap-3 border-t border-divider text-[13px]">
            <Pill tone={TONE[e.status] ?? 'neutral'}>{c(`consentStatus.${e.status}`)}</Pill>
            <span className="min-w-0 flex-1 truncate text-slate-strong">{[t(`channel.${e.channel}`), c.has(`purposes.${e.purpose}`) ? c(`purposes.${e.purpose}`) : e.purpose, e.source].filter(Boolean).join(' · ')}</span>
            <span className="text-slate tabular-nums">{f.date(e.createdAt, 'medium')}</span>
          </div>
        ))}
      </div>
      <p className="m-0 text-[12px] text-slate">{t('note')}</p>
    </div>
  );
}

/** Consent for one email address or phone number, whichever contact or lead uses it. An opt-out here applies to every record with that address. */
export function ContactPointCard() {
  const t = useTranslations('w24cConsent.point');
  const [value, setValue] = useState('');
  const [address, setAddress] = useState<string | null>(null);
  const valid = looksLikeContactPoint(value.trim());
  return (
    <CpCard title={t('title')} sub={t('sub')} label={t('title')}>
      <form className="mt-2 flex items-end gap-3 max-sm:flex-col max-sm:items-stretch" onSubmit={(e) => { e.preventDefault(); if (valid) setAddress(value.trim()); }}>
        <div className="min-w-0 flex-1"><Labelled label={t('address')} error={value && !valid ? t('invalid') : undefined}>{(id) => <YouInput id={id} value={value} placeholder="ada@example.com or +234 803 555 0147" onChange={(e) => { setValue(e.target.value); setAddress(null); }} />}</Labelled></div>
        <button type="submit" className={relPrimary} disabled={!valid}>{t('lookup')}</button>
      </form>
      {address && <Result key={address} address={address} />}
    </CpCard>
  );
}
