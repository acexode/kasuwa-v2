'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Select, Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { LeaderTable, METRICS, type Tv } from './gamification-page';

/** Full-screen team display: refreshes every 30 seconds, large type, no controls except the metric. */
export function TvPage() {
  const t = useTranslations('gamification');
  const [metric, setMetric] = useState<string>('won_amount');
  const tv = useQuery({
    queryKey: qk(getTenant(), 'gamification', 'tv', metric), refetchInterval: 30_000,
    queryFn: async () => (await api.get<ItemResponse<Tv>>('/gamification/tv', { query: { metric, period: 'month' } })).data,
  });
  return (
    <div className="min-h-screen bg-surface p-6" data-testid="tv">
      <header className="mb-4 flex items-center justify-between">
        <h1 className="text-3xl font-semibold">{t('tvTitle')}</h1>
        <div className="w-56 print:hidden"><Select aria-label={t('metric')} value={metric} onValueChange={setMetric} options={METRICS.map((m) => ({ value: m, label: t(`metrics.${m}`) }))} /></div>
      </header>
      {tv.isPending ? <Skeleton className="h-64 w-full" /> : tv.data && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section aria-label={t('leaderboard')}><LeaderTable rows={tv.data.leaderboard.rows.slice(0, 8)} metric={metric} big /></section>
          <section className="flex flex-col gap-6">
            {tv.data.contests.map((c) => (
              <div key={c.id}>
                <h2 className="mb-2 text-xl font-medium">{c.name}</h2>
                <LeaderTable rows={c.top} metric={c.metric} />
              </div>
            ))}
            {tv.data.recentBadges.length > 0 && (
              <div>
                <h2 className="mb-2 text-xl font-medium">{t('recentBadges')}</h2>
                <ul className="text-lg">{tv.data.recentBadges.map((b, i) => <li key={i}>{t('earned', { name: b.name, badge: b.badge })}</li>)}</ul>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
