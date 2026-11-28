'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Select, Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { TvFrame } from '@/features/wallboards/tv-frame';
import { METRICS, useMetricFormat, type Tv } from './gamification-page';

const TH = 'text-[22px] font-medium tracking-[0.04em] text-slate uppercase';

/** Full-screen team display: refreshes every 30 seconds, large type, no controls except the metric. */
export function TvPage() {
  const t = useTranslations('gamification');
  const format = useMetricFormat();
  const [metric, setMetric] = useState<string>('won_amount');
  const tv = useQuery({
    queryKey: qk(getTenant(), 'gamification', 'tv', metric), refetchInterval: 30_000,
    queryFn: async () => (await api.get<ItemResponse<Tv>>('/gamification/tv', { query: { metric, period: 'month' } })).data,
  });
  const rows = tv.data?.leaderboard.rows.slice(0, 8) ?? [];
  return (
    <TvFrame
      testId="tv"
      title={t('tvTitle')}
      subtitle={t(`metrics.${metric}`)}
      footer={tv.data ? <><span>{t('tvFooter')}</span><span className="print:hidden"><Select aria-label={t('metric')} value={metric} onValueChange={setMetric} options={METRICS.map((m) => ({ value: m, label: t(`metrics.${m}`) }))} className="w-64 text-base" /></span></> : undefined}
    >
      {tv.isPending ? <Skeleton className="h-64 w-full" /> : tv.data && (
        <div className="flex flex-col gap-10">
          <section aria-label={t('leaderboard')}>
            <div className="grid grid-cols-[130px_minmax(0,1fr)_520px] px-5 pb-3.5"><span className={TH}>{t('tvRank')}</span><span className={TH}>{t('tvAgent')}</span><span className={`${TH} text-right`}>{t(`metrics.${metric}`)}</span></div>
            <ol>
              {rows.map((r, i) => (
                <li key={r.memberId} className={`grid h-[87px] grid-cols-[130px_minmax(0,1fr)_520px] items-center border-b border-chart-grid px-5 ${i === 0 ? 'bg-jade-tint shadow-[inset_8px_0_0_var(--k-live)]' : ''}`}>
                  <span className="text-[40px] font-semibold tabular-nums">{r.rank}</span>
                  <span className="truncate text-[40px] font-medium">{r.name}</span>
                  <span className="text-right text-[40px] font-semibold tabular-nums">{format(metric, r.value)}</span>
                </li>
              ))}
            </ol>
          </section>
          {(tv.data.contests.length > 0 || tv.data.recentBadges.length > 0) && (
            <div className="grid grid-cols-2 gap-16 text-[26px]">
              {tv.data.contests.map((c) => (
                <section key={c.id}>
                  <h2 className={`${TH} mb-2`}>{c.name}</h2>
                  <ol>{c.top.slice(0, 3).map((r) => <li key={r.memberId} className="flex items-baseline gap-4 border-b border-chart-grid py-1.5"><span className="w-8 font-semibold tabular-nums">{r.rank}</span><span className="flex-1 truncate">{r.name}</span><span className="font-semibold tabular-nums">{format(c.metric, r.value)}</span></li>)}</ol>
                </section>
              ))}
              {tv.data.recentBadges.length > 0 && (
                <section>
                  <h2 className={`${TH} mb-2`}>{t('recentBadges')}</h2>
                  <ul>{tv.data.recentBadges.slice(0, 4).map((b, i) => <li key={i} className="py-1.5">{t('earned', { name: b.name, badge: b.badge })}</li>)}</ul>
                </section>
              )}
            </div>
          )}
        </div>
      )}
    </TvFrame>
  );
}
