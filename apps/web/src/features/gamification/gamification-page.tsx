'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Avatar, Breadcrumb, Button, Card, EmptyState, Select, Skeleton, Tag } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { BreadcrumbSlot, PageActions } from '@/shell/page-chrome';

export const METRICS = ['won_amount', 'won_count', 'pipeline_created', 'deals_created', 'tasks_completed'] as const;
const PERIODS = ['today', 'week', 'month', 'quarter', 'year'] as const;
type LeaderRow = { rank: number; memberId: string; name: string; value: number };
type Leaderboard = { metric: string; rows: LeaderRow[] };
type Me = { progress: { id: string; metric: string; targetValue: number; value: number; pct: number }[]; badges: { badgeId: string; name: string; description: string | null }[] };
export type Tv = { generatedAt: string; leaderboard: Leaderboard; contests: { id: string; name: string; metric: string; endsAt: string | null; top: LeaderRow[] }[]; recentBadges: { memberId: string; name: string; badge: string }[] };

/** Money metrics arrive in minor units. */
export function useMetricFormat() {
  const fmt = useFormat();
  return (metric: string, v: number) => (metric === 'won_amount' || metric === 'pipeline_created' ? fmt.money({ amountMinor: String(Math.round(v)), currencyCode: fmt.currency }) : fmt.number(v));
}

export function LeaderTable({ rows, metric, big }: { rows: LeaderRow[]; metric: string; big?: boolean }) {
  const format = useMetricFormat();
  return (
    <ol className="flex flex-col gap-1">
      {rows.map((r) => (
        <li key={r.memberId} className={`flex items-center gap-3 rounded-md border border-border p-2 ${big ? 'text-2xl' : ''}`}>
          <span className="w-8 text-center font-semibold tabular-nums">{r.rank}</span>
          <Avatar name={r.name} />
          <span className="flex-1 truncate">{r.name}</span>
          <span className="tabular-nums">{format(metric, r.value)}</span>
        </li>
      ))}
    </ol>
  );
}

export function GamificationPage() {
  const t = useTranslations('gamification');
  const { tenant } = useParams<{ tenant: string }>();
  const [metric, setMetric] = useState<string>('won_amount');
  const [period, setPeriod] = useState<string>('month');
  const lb = useQuery({ queryKey: qk(getTenant(), 'gamification', 'lb', metric, period), queryFn: async () => (await api.get<ItemResponse<Leaderboard>>('/gamification/leaderboard', { query: { metric, period } })).data });
  const me = useQuery({ queryKey: qk(getTenant(), 'gamification', 'me'), queryFn: async () => (await api.get<ItemResponse<Me>>('/gamification/me')).data });
  const format = useMetricFormat();
  return (
    <div className="p-4">
      <BreadcrumbSlot><Breadcrumb navLabel={t('breadcrumb')} items={[{ label: t('title') }]} /></BreadcrumbSlot>
      <PageActions><Link href={`/tv/${tenant}/leaderboard?board=sales`}><Button size="sm" variant="secondary">{t('openTv')}</Button></Link></PageActions>
      <div className="grid gap-4 lg:grid-cols-3">
        <section className="lg:col-span-2">
          <div className="mb-3 flex flex-wrap gap-2">
            <div className="w-52"><Select aria-label={t('metric')} value={metric} onValueChange={setMetric} options={METRICS.map((m) => ({ value: m, label: t(`metrics.${m}`) }))} /></div>
            <div className="w-40"><Select aria-label={t('period')} value={period} onValueChange={setPeriod} options={PERIODS.map((p) => ({ value: p, label: t(`periods.${p}`) }))} /></div>
          </div>
          {lb.isPending ? <Skeleton className="h-40 w-full" /> : !lb.data?.rows.length ? <EmptyState title={t('noResults')} description={t('noResultsHint')} /> : <LeaderTable rows={lb.data.rows} metric={metric} />}
        </section>
        <aside className="flex flex-col gap-3">
          <Card className="p-3">
            <h2 className="mb-2 text-sm font-medium">{t('myTargets')}</h2>
            {me.data?.progress.length ? me.data.progress.map((p) => (
              <div key={p.id} className="mb-2">
                <div className="flex justify-between text-sm"><span>{t(`metrics.${p.metric}`)}</span><span className="tabular-nums">{format(p.metric, p.value)} / {format(p.metric, p.targetValue)}</span></div>
                <div className="h-2 rounded bg-surface-active" role="progressbar" aria-valuenow={Math.min(100, p.pct)} aria-valuemin={0} aria-valuemax={100}><div className="h-2 rounded bg-primary" style={{ width: `${Math.min(100, p.pct)}%` }} /></div>
              </div>
            )) : <p className="text-sm text-fg-muted">{t('noTargets')}</p>}
          </Card>
          <Card className="p-3">
            <h2 className="mb-2 text-sm font-medium">{t('myBadges')}</h2>
            <div className="flex flex-wrap gap-1">{me.data?.badges.length ? me.data.badges.map((b) => <Tag key={b.badgeId} color="purple">{b.name}</Tag>) : <p className="text-sm text-fg-muted">{t('noBadges')}</p>}</div>
          </Card>
        </aside>
      </div>
    </div>
  );
}
