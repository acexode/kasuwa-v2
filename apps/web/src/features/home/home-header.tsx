'use client';

import { useTranslations } from 'next-intl';
import { GridIcon, Select } from '@kasuwa/ui';
import { Segmented } from '@/features/views/index-ui';
import { currencySymbol } from './home-format';
import { useHomePrefs, type HomeRange } from './home-prefs';
import { WButton } from './widget';

/** Page title block (24px greeting, date line) with the period and currency switches and the Customise button. */
export function HomeHeader({ greeting, line, tenant, defaultRange }: { greeting: string; line: string; tenant: string; defaultRange: HomeRange }) {
  const t = useTranslations('home.dash');
  // The choice is shared with every widget (they read the same store) and kept per person on this device.
  const { range, currency, currencies, setRange, setCurrency } = useHomePrefs(defaultRange);
  return (
    <div className="flex items-end gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h1 className="m-0 text-[24px] leading-[1.25] font-semibold tracking-[-0.02em]">{greeting}</h1>
        <span className="text-[14px] text-slate tabular-nums">{line}</span>
      </div>
      <div className="flex flex-none items-center gap-2">
        <Segmented<HomeRange>
          label={t('range.label')} value={range} onChange={setRange}
          items={[{ value: 'today', label: t('range.today') }, { value: '7d', label: t('range.7d') }, { value: '30d', label: t('range.30d') }, { value: 'quarter', label: t('range.quarter') }]}
        />
        {currencies.length > 2 ? (
          // Many currencies: a compact dropdown in the header's style (the shared Select searches past 8 options).
          <Select
            aria-label={t('currency.label')} value={currency} onValueChange={setCurrency}
            className="!h-8 !w-auto min-w-[104px] !rounded-[9px] !px-3 text-[13px] font-medium"
            options={currencies.map((c) => ({ value: c, label: `${currencySymbol(c)} ${c}` }))}
            searchPlaceholder={t('currency.search')} emptyText={t('currency.none')}
          />
        ) : (
          <Segmented<string> label={t('currency.label')} value={currency} onChange={setCurrency} items={currencies.map((c) => ({ value: c, label: `${currencySymbol(c)} ${c}` }))} />
        )}
        <WButton height={32} href={`/${tenant}/settings`}>
          <GridIcon size={16} strokeWidth={2} />
          {t('customise')}
        </WButton>
      </div>
    </div>
  );
}
