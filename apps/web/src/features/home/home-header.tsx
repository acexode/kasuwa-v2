'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { GridIcon } from '@kasuwa/ui';
import { Segmented } from '@/features/views/index-ui';
import { WButton } from './widget';

type Range = 'today' | '7d' | '30d' | 'quarter';
type Cur = 'NGN' | 'USD';

/** Page title block (24px greeting, date line) with the period and currency switches and the Customise button. */
export function HomeHeader({ greeting, line, tenant, defaultRange }: { greeting: string; line: string; tenant: string; defaultRange: Range }) {
  const t = useTranslations('home.dash');
  // Display-only for now: no Home number is scoped by these yet (listed as a gap in the build report).
  const [range, setRange] = useState<Range>(defaultRange);
  const [cur, setCur] = useState<Cur>('NGN');
  return (
    <div className="flex items-end gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h1 className="m-0 text-[24px] leading-[1.25] font-semibold tracking-[-0.02em]">{greeting}</h1>
        <span className="text-[14px] text-slate tabular-nums">{line}</span>
      </div>
      <div className="flex flex-none items-center gap-2">
        <Segmented<Range>
          label={t('range.label')} value={range} onChange={setRange}
          items={[{ value: 'today', label: t('range.today') }, { value: '7d', label: t('range.7d') }, { value: '30d', label: t('range.30d') }, { value: 'quarter', label: t('range.quarter') }]}
        />
        <Segmented<Cur> label={t('currency.label')} value={cur} onChange={setCur} items={[{ value: 'NGN', label: '₦ NGN' }, { value: 'USD', label: '$ USD' }]} />
        <WButton height={32} href={`/${tenant}/settings`}>
          <GridIcon size={16} strokeWidth={2} />
          {t('customise')}
        </WButton>
      </div>
    </div>
  );
}
