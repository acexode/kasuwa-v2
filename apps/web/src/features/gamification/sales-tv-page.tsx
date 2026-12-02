'use client';

import { userDateTimeFormat, userNumberFormat } from '@/lib/locale-defaults';
import { useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { useAuth } from '@/lib/auth';
import { qk } from '@/lib/query-client';
import { useMetricFormat } from './board-parts';
import type { SalesBoard } from './sales-board-view';
import { TV_REFRESH_SECONDS } from './call-centre-tv-page';
import { TvBoard, type TvBoardModel } from './tv-board';

const DASH = '—';

/** The Sales view on the wall: the same layout as the call centre display, with won value, deals and quota. */
export function SalesTvPage({ period = 'month' }: { period?: 'week' | 'month' | 'quarter' }) {
  const t = useTranslations('callCentre.board');
  const s = useTranslations('callCentre.board.sales');
  const locale = useLocale();
  const fmt = locale === 'en' ? 'en-GB' : locale;
  const { state } = useAuth();
  const tenant = getTenant();
  const { compact } = useMetricFormat();
  const q = useQuery({
    queryKey: qk(tenant, 'cc', 'tv-sales', period), refetchInterval: TV_REFRESH_SECONDS * 1000,
    queryFn: async () => (await api.get<ItemResponse<SalesBoard>>('/gamification/sales-board', { query: { period } })).data,
  });
  const b = q.data;
  if (!b) return <div data-theme="dark" data-testid="tv" className="fixed inset-0 bg-canvas p-16 text-ink">{q.isPending ? <Skeleton className="h-64 w-full" /> : null}</div>;
  const top = b.rows.filter((r) => r.rank <= 10);
  if (top.length === 0) return <div data-theme="dark" data-testid="tv" className="fixed inset-0 bg-canvas p-16 text-[34px] text-slate">{s('empty')}</div>;

  const label = period === 'month'
    ? userDateTimeFormat(fmt, { month: 'long', timeZone: 'UTC' }).format(new Date(new Date(b.from).getTime() + 3_600_000))
    : t(`periods.${period}`);
  const num = userNumberFormat(fmt);
  const quota = (v: number | null) => (v === null ? DASH : `${v}%`);
  const workspace = state.me?.memberships.find((m) => m.slug === tenant)?.name ?? tenant ?? '';

  const model: TvBoardModel = {
    eyebrow: s('tv.eyebrow', { workspace }),
    title: `${t('title')} · ${label}`,
    scoreLine: s('tv.scoreLine'),
    podium: top.slice(0, 3).map((r) => ({
      rank: r.rank, name: r.name, team: null, big: compact(r.wonAmount),
      stats: [{ label: s('col.deals'), value: String(r.wonCount) }, { label: s('col.pipeline'), value: compact(r.pipeline) }, { label: s('col.quota'), value: quota(r.quotaPct) }],
    })),
    head: { rank: t('col.rank'), agent: s('col.seller'), team: '', cells: [s('col.deals'), s('col.pipeline'), s('col.quota')], overall: s('col.won') },
    rows: top.slice(3).map((r) => ({ rank: r.rank, change: r.rankChange, name: r.name, team: '', cells: [String(r.wonCount), compact(r.pipeline), quota(r.quotaPct)], bar: r.quotaPct ?? 0, score: compact(r.wonAmount) })),
    sideTitle: t(`tv.team.${period}`),
    side: [
      { label: s('tv.wonValue'), value: compact(b.team.wonAmount), sub: s('tv.wonSub') },
      { label: s('tv.dealsWon'), value: num.format(b.team.wonCount), sub: t(`tv.topTen.${period}`) },
      { label: s('tv.quotaAttainment'), value: quota(b.team.quotaPct), sub: s('tv.quotaSub') },
    ],
    improvedTitle: t('improved.title'),
    improved: b.improved.map((m) => ({ name: m.name, sub: t('improved.rank', { n: m.rankChange }), change: m.rankChange })),
    footerLeft: t('tv.footerLeft', { shown: Math.min(10, top.length), total: b.agentCount, seconds: TV_REFRESH_SECONDS }),
    footerRight: s('tv.footerRight'),
  };
  return <TvBoard m={model} live={t('tv.live')} />;
}
