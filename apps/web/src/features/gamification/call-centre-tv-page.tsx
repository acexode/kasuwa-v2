'use client';

import { userDateTimeFormat, userNumberFormat } from '@/lib/locale-defaults';
import { useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { useAuth } from '@/lib/auth';
import { qk } from '@/lib/query-client';
import type { Board } from './call-centre-leaderboard-page';
import { TvBoard, type TvBoardModel } from './tv-board';

export const TV_REFRESH_SECONDS = 60;
const DASH = '—';

/** Full-screen call centre leaderboard: the top 10 on a 1920 by 1080 stage, refreshed every minute. No coaching notes, no support list. */
export function CallCentreTvPage({ period = 'month' }: { period?: 'week' | 'month' | 'quarter' }) {
  const t = useTranslations('callCentre.board');
  const locale = useLocale();
  const fmt = locale === 'en' ? 'en-GB' : locale;
  const { state } = useAuth();
  const tenant = getTenant();
  const q = useQuery({
    queryKey: qk(tenant, 'cc', 'tv-board', period), refetchInterval: TV_REFRESH_SECONDS * 1000,
    queryFn: async () => (await api.get<ItemResponse<Board>>('/call-centre/leaderboard', { query: { period } })).data,
  });
  const b = q.data;
  if (!b) return <div data-theme="dark" data-testid="tv" className="fixed inset-0 bg-canvas p-16 text-ink">{q.isPending ? <Skeleton className="h-64 w-full" /> : null}</div>;
  const top = b.rows.filter((r) => r.rank <= 10);
  if (top.length === 0) return <div data-theme="dark" data-testid="tv" className="fixed inset-0 bg-canvas p-16 text-[34px] text-slate">{t('empty')}</div>;

  const label = period === 'month'
    ? userDateTimeFormat(fmt, { month: 'long', timeZone: 'UTC' }).format(new Date(new Date(b.from).getTime() + 3_600_000))
    : t(`periods.${period}`);
  const num = userNumberFormat(fmt);
  const score = (v: number | null) => (v === null ? DASH : String(v));
  const csat = (v: number | null) => (v === null ? DASH : v.toFixed(1));
  const adherence = (v: number | null) => (v === null ? DASH : `${v}%`);
  const workspace = state.me?.memberships.find((m) => m.slug === tenant)?.name ?? tenant ?? '';
  const w = b.weights;
  const mover = (m: Board['improved'][number]) => (m.move
    ? m.move.metric === 'qa' ? t('improved.qa', { from: m.move.from, to: m.move.to, after: 'no' })
      : m.move.metric === 'csat' ? t('improved.csat', { from: m.move.from.toFixed(1), to: m.move.to.toFixed(1) })
        : t('improved.adherence', { from: m.move.from, to: m.move.to })
    : t('improved.rank', { n: m.rankChange }));

  const model: TvBoardModel = {
    eyebrow: t('tv.eyebrow', { workspace }),
    title: `${t('title')} · ${label}`,
    scoreLine: t('tv.scoreLine', { ...w }),
    podium: top.slice(0, 3).map((r) => ({
      rank: r.rank, name: r.name, team: r.team, big: score(r.overall),
      stats: [{ label: t('col.qa'), value: score(r.qa) }, { label: t('col.csat'), value: csat(r.csat) }, { label: t('col.calls'), value: String(r.calls) }, { label: t('col.adherence'), value: adherence(r.adherence) }],
    })),
    head: { rank: t('col.rank'), agent: t('col.agent'), team: t('col.team'), cells: [t('col.qa'), t('col.csat'), t('col.calls')], overall: t('col.overall') },
    rows: top.slice(3).map((r) => ({ rank: r.rank, change: r.rankChange, name: r.name, team: r.team, cells: [score(r.qa), csat(r.csat), String(r.calls)], bar: r.overall ?? 0, score: score(r.overall) })),
    sideTitle: t(`tv.team.${period}`),
    side: [
      { label: t('tv.callsHandled'), value: num.format(b.team.callsTopTen), sub: t(`tv.topTen.${period}`) },
      { label: t('col.csat'), value: b.team.csat.avg === null ? DASH : b.team.csat.avg.toFixed(1), sub: t('tv.csatSub', { n: num.format(b.team.csat.responses) }) },
      { label: t('tv.serviceLevel'), value: b.team.serviceLevel.pct === null ? DASH : `${b.team.serviceLevel.pct}%`, sub: t('tv.slSub', { pct: b.team.serviceLevel.targetPct, seconds: b.team.serviceLevel.targetSeconds }) },
    ],
    improvedTitle: t('improved.title'),
    improved: b.improved.map((m) => ({ name: m.name, sub: mover(m), change: m.rankChange })),
    footerLeft: t('tv.footerLeft', { shown: Math.min(10, top.length), total: b.agentCount, seconds: TV_REFRESH_SECONDS }),
    footerRight: t('tv.footerRight'),
  };
  return <TvBoard m={model} live={t('tv.live')} />;
}
