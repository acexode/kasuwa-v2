'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Banner, Skeleton, Tag, TAG_COLORS, type TagColor } from '@kasuwa/ui';
import type { AdminOption } from '@/features/data-model/admin-model';
import { fmt } from '@/features/data-model/data-ui';
import { BodyRow, HeadRow, Meter, Surface } from '@/features/relay/relay-ui';
import { useOptionUsage } from './use-option-usage';

const asColor = (c?: string): TagColor => ((TAG_COLORS as string[]).includes(c ?? '') ? (c as TagColor) : 'gray');
const COLS = 'minmax(0,1fr) 180px 120px 200px';

/** "Where is this used" for a picklist: how many records carry each option, so an admin knows what a rename or removal touches. */
export function OptionUsageCard({ fieldId, options }: { fieldId: string; options: AdminOption[] }) {
  const t = useTranslations('w24d.optionUsage');
  const locale = useLocale();
  const ordered = [...options].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const usage = useOptionUsage(fieldId, ordered.map((o) => o.value));
  const total = Object.values(usage.data ?? {}).reduce((n, v) => n + v, 0);

  return (
    <section aria-label={t('title')} className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <h2 className="m-0 text-lg font-semibold">{t('title')}</h2>
        {usage.data && total > 0 ? <span className="text-[13px] text-slate">{t('total', { n: fmt(total, locale) })}</span> : null}
      </div>
      {usage.error ? <Banner tone="danger">{t('loadError')}</Banner> : null}
      <Surface>
        <div role="table" aria-label={t('title')}>
          <HeadRow cols={COLS}><span>{t('cols.option')}</span><span>{t('cols.value')}</span><span className="text-right">{t('cols.records')}</span><span>{t('cols.share')}</span></HeadRow>
          {usage.isLoading ? <div className="p-4"><Skeleton className="h-24 w-full" /></div> : null}
          {usage.data ? ordered.map((o) => {
            const n = usage.data[o.value] ?? 0;
            return (
              <BodyRow key={o.value} cols={COLS} min={48}>
                <span className="min-w-0"><Tag color={asColor(o.color)}>{o.label}</Tag></span>
                <span className="truncate font-mono text-[12px] text-slate-strong">{o.value}</span>
                <span className="text-right tabular-nums text-slate-strong">{n === 0 ? <span className="text-text-disabled">—</span> : fmt(n, locale)}</span>
                <span className="flex items-center gap-2"><Meter pct={total ? (n / total) * 100 : 0} tone="bg-jade" /><span className="w-10 text-right text-[13px] tabular-nums text-slate">{total ? Math.round((n / total) * 100) : 0}%</span></span>
              </BodyRow>
            );
          }) : null}
          {usage.data && total === 0 ? <p className="m-0 px-5 py-6 text-center text-[13px] text-slate">{t('unused')}</p> : null}
        </div>
      </Surface>
      <p className="m-0 text-[13px] text-slate">{t('hint')}</p>
    </section>
  );
}
