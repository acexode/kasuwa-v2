'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Banner, Button, EmptyState, RetryIcon, Select, Skeleton, SkeletonRows } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { BodyRow, HeadRow, Pill, Surface, monoCls } from '@/features/relay/relay-ui';
import { SaveBar, SettingsBlock, SettingsCard, SettingsPage } from '../chrome';
import { useSettingsFlags } from '../nav/use-flags';
import { AsideNote, Labelled, selectCls } from '../you-ui';
import { dateLabel } from '../ws-ui';
import { CURRENCIES, useCurrency, useCurrencyActions } from './use-currency';

const COLS = 'minmax(0,1fr) minmax(0,1fr) 140px 120px';

/** Currency: the corporate currency, the exchange-rate feed with its last sync, and the rates in use. */
export function CurrencyPage() {
  const t = useTranslations('w24a.fx');
  const ts = useTranslations('wsettings');
  const locale = useLocale();
  const q = useCurrency();
  const { setCorporate, sync } = useCurrencyActions();
  const flags = useSettingsFlags();
  const editable = flags === null || flags.has('DATA_MODEL');
  const [corporate, setCorporateDraft] = useState('NGN');
  useEffect(() => { if (q.data) setCorporateDraft(q.data.settings.corporateCurrency); }, [q.data]);

  const last = q.data?.settings.lastSyncedAt?.slice(0, 10) ?? null;
  const saved = q.data?.settings.corporateCurrency ?? 'NGN';
  const rates = q.data?.rates ?? [];
  const dirty = !!q.data && corporate !== q.data.settings.corporateCurrency;
  const options = [...new Set([...CURRENCIES, corporate])].map((c) => ({ value: c, label: c }));
  const num = (n: number) => n.toLocaleString(locale, { maximumFractionDigits: 4 });

  return (
    <SettingsPage wide title={t('title')} description={t('subtitle')}>
      {!editable ? <Banner tone="info">{t('readOnly')}</Banner> : null}
      {q.isError ? <Banner tone="danger" action={<Button size="sm" onClick={() => void q.refetch()}>{t('retry')}</Button>}>{t('loadFailed')}</Banner> : null}
      <SettingsCard>
        <SettingsBlock title={t('corporate')} description={t('corporateHelp')}>
          {q.isPending ? <Skeleton className="h-10 w-48" /> : (
            <Labelled label={t('corporateLabel')} className="max-w-48">
              {(id) => <Select id={id} className={selectCls} disabled={!editable} value={corporate} options={options} onValueChange={setCorporateDraft} />}
            </Labelled>
          )}
        </SettingsBlock>
        <SettingsBlock title={t('sync')} description={t('syncHelp')}>
          {q.isPending ? <Skeleton className="h-10 w-64" /> : (
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-[14px] font-medium">{last ? t('lastSync', { date: dateLabel(last, locale) }) : t('neverSynced')}</span>
                <span className="text-[13px] text-slate">{t('provider', { name: q.data?.settings.provider ?? '' })}</span>
              </div>
              <Button className="ml-auto" disabled={!editable} loading={sync.isPending} leftIcon={<RetryIcon size={14} aria-hidden />}
                onClick={() => sync.mutate(saved, { onSuccess: ({ upserted }) => notify.success(t('synced', { count: upserted })) })}>{t('syncNow')}</Button>
            </div>
          )}
        </SettingsBlock>
      </SettingsCard>

      <section className="flex flex-col gap-3" aria-label={t('ratesTitle')}>
        <div className="flex flex-col gap-0.5">
          <h2 className="m-0 text-[18px] font-semibold">{t('ratesTitle')}</h2>
          <span className="text-[13px] text-slate">{t('ratesHelp')}</span>
        </div>
        <Surface>
          {q.isPending ? <div className="p-4"><SkeletonRows count={4} /></div> : rates.length === 0 ? (
            <EmptyState title={t('emptyTitle')} description={t('emptyHint')} action={editable ? <Button variant="primary" loading={sync.isPending} onClick={() => sync.mutate(saved)}>{t('syncNow')}</Button> : undefined} />
          ) : (
            <div className="overflow-x-auto"><div className="min-w-[560px]">
              <HeadRow cols={COLS}><span>{t('colPair')}</span><span>{t('colRate')}</span><span>{t('colDate')}</span><span>{t('colSource')}</span></HeadRow>
              {rates.map((r) => (
                <BodyRow key={`${r.date}-${r.base}-${r.quote}`} cols={COLS} min={48}>
                  <span className={`${monoCls} font-medium`}>{r.base} / {r.quote}</span>
                  <span className="tabular-nums">{num(r.rate)}</span>
                  <span className="text-[13px] text-slate-strong">{dateLabel(r.date, locale)}</span>
                  <Pill tone={r.source === 'manual' ? 'neutral' : 'jade'}>{r.source === 'manual' ? t('manual') : t('feed')}</Pill>
                </BodyRow>
              ))}
            </div></div>
          )}
        </Surface>
      </section>
      <AsideNote>{t('note')}</AsideNote>
      <SaveBar dirty={dirty} saving={setCorporate.isPending} summary={t('changeSummary', { currency: corporate })}
        onSave={() => setCorporate.mutate(corporate, { onSuccess: () => notify.success(ts('saved')) })} onDiscard={() => q.data && setCorporateDraft(q.data.settings.corporateCurrency)} />
    </SettingsPage>
  );
}
