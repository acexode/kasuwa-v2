'use client';

import { useTranslations } from 'next-intl';
import { EmptyState } from '@kasuwa/ui';
import { Disc } from '@/features/callcentre/cc-ui';
import { BodyRow, HeadRow, Surface } from '@/features/relay/relay-ui';
import { useGet } from '@/features/telephony/hooks';
import { ContestsCard, TargetsAdminCard } from '@/features/w24d/sales/gamification-admin';
import { BadgeChips, Podium, RankChange, RecentBadgesCard, SideSection, TargetsCard, useMetricFormat, type BadgeChip, type RecentBadge, type TargetProgress } from './board-parts';

export type SalesRow = { rank: number; rankChange: number | null; memberId: string; name: string; team: string | null; wonAmount: number; wonCount: number; pipeline: number; quotaPct: number | null; badges: BadgeChip[] };
export type SalesBoard = {
  period: 'week' | 'month' | 'quarter'; from: string; to: string; agentCount: number; viewerMemberId: string | null; rows: SalesRow[];
  team: { wonAmount: number; wonCount: number; quotaPct: number | null };
  improved: { memberId: string; name: string; rankChange: number; wonAmount: number }[];
  recentBadges: RecentBadge[];
};
type Me = { progress: TargetProgress[] };

const COLS = '72px minmax(0,1.8fr) 72px 104px 168px 168px';

/** Quota attainment: the bar stops at 100% and turns jade (met) from there; the figure carries any overshoot. */
function QuotaCell({ pct }: { pct: number | null }) {
  const met = pct !== null && pct >= 100;
  return (
    <span className="flex items-center gap-2">
      <span className="h-2 flex-1 overflow-hidden rounded-[3px] bg-divider"><span className={`block h-full rounded-[3px] ${met ? 'bg-jade' : 'bg-slate'}`} style={{ width: `${Math.min(100, Math.max(0, pct ?? 0))}%` }} /></span>
      <span className={`w-11 text-right tabular-nums ${met ? 'font-semibold text-jade-text' : ''}`}>{pct === null ? '—' : `${pct}%`}</span>
    </span>
  );
}

/** The Sales view of the Leaderboard: same podium, table, rank movement and side cards as the call centre view, with sales figures. */
export function SalesView({ board }: { board: SalesBoard }) {
  const t = useTranslations('callCentre.board');
  const s = useTranslations('callCentre.board.sales');
  const { short, full } = useMetricFormat();
  const me = useGet<Me>('/gamification/me');
  const rows = board.rows;
  if (rows.length === 0) return (
    <div className="flex flex-col gap-4">
      <Surface className="p-6"><EmptyState title={s('empty')} description={s('emptyHint')} /></Surface>
      <TargetsAdminCard />
      <ContestsCard />
    </div>
  );
  const quota = (v: number | null) => (v === null ? '—' : `${v}%`);
  return (
    <>
      <Podium items={rows.slice(0, 3).map((r) => ({ rank: r.rank, memberId: r.memberId, name: r.name, big: short(r.wonAmount), bigTitle: full(r.wonAmount), team: r.team ?? '', sub: s('podiumSub', { deals: r.wonCount, quota: quota(r.quotaPct) }) }))} />
      <div className="grid grid-cols-[minmax(0,1fr)_320px] items-start gap-5 max-lg:grid-cols-1">
        <Surface>
          <div className="overflow-x-auto">
            <div className="min-w-[860px]">
              <HeadRow cols={COLS}>
                <span>{t('col.rank')}</span><span>{s('col.seller')}</span><span className="text-right">{s('col.deals')}</span><span className="text-right">{s('col.pipeline')}</span><span>{s('col.quota')}</span><span className="text-right">{s('col.won')}</span>
              </HeadRow>
              {rows.map((r) => (
                <BodyRow key={r.memberId} cols={COLS} min={52} className={r.memberId === board.viewerMemberId ? 'bg-jade-tint/40' : undefined}>
                  <span className="flex items-center gap-2"><span className="w-5 text-[14px] font-semibold tabular-nums">{r.rank}</span><RankChange change={r.rankChange} /></span>
                  <span className="flex min-w-0 items-center gap-3"><Disc name={r.name} /><span className="truncate font-semibold">{r.name}</span><BadgeChips badges={r.badges} />{r.memberId === board.viewerMemberId && <span className="text-[12px] font-medium text-slate">{t('you')}</span>}</span>
                  <span className="text-right tabular-nums">{r.wonCount}</span>
                  <span className="text-right tabular-nums" title={full(r.pipeline)}>{short(r.pipeline)}</span>
                  <QuotaCell pct={r.quotaPct} />
                  <span className="text-right font-semibold tabular-nums" title={full(r.wonAmount)}>{short(r.wonAmount)}</span>
                </BodyRow>
              ))}
              <div className="flex h-11 items-center px-4 text-[13px] text-slate">{t('showing', { shown: rows.length, total: board.agentCount })}</div>
            </div>
          </div>
        </Surface>
        <div className="flex flex-col gap-5">
          <SideSection title={t('improved.title')}>
            {board.improved.length === 0 && <p className="m-0 border-t border-divider pt-3 text-[13px] text-slate">{t('improved.none')}</p>}
            {board.improved.map((m) => (
              <div key={m.memberId} className="flex min-h-11 items-center gap-3 border-t border-divider">
                <Disc name={m.name} />
                <span className="flex min-w-0 flex-1 flex-col"><span className="truncate text-[14px] font-semibold">{m.name}</span><span className="text-[12px] text-slate">{t('improved.rank', { n: m.rankChange })}</span></span>
                <RankChange change={m.rankChange} />
              </div>
            ))}
          </SideSection>
          <TargetsCard targets={me.data?.progress ?? []} />
          <TargetsAdminCard />
          <ContestsCard />
          <RecentBadgesCard badges={board.recentBadges} />
        </div>
      </div>
    </>
  );
}
