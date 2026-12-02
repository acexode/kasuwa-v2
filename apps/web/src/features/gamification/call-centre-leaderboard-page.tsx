'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ChevronDownIcon, DropdownMenu, EmptyState, GroupIcon, HelpIcon, Input, LockIcon, OpenFullPageIcon, Sheet, Skeleton, cn } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { Disc, clock } from '@/features/callcentre/cc-ui';
import { CallCentreNav } from '@/features/relay/call-centre-nav';
import { BodyRow, HeadRow, RelayHeader, RelayPage, Seg, Surface, relBtn, relChip, relPrimary } from '@/features/relay/relay-ui';
import { put, useAct, useGet } from '@/features/telephony/hooks';
import { BadgeChips, Podium, RankChange, RecentBadgesCard, TargetsCard, type BadgeChip, type RecentBadge, type TargetProgress } from './board-parts';
import { SalesView, type SalesBoard } from './sales-board-view';

export { RankChange };

export type BoardPeriod = 'week' | 'month' | 'quarter';
type Weights = { qa: number; csat: number; calls: number; adherence: number };
type Move = { metric: 'qa' | 'csat' | 'adherence'; from: number; to: number; change: number } | null;
export type BoardView = 'calls' | 'sales';
export type BoardRow = { badges?: BadgeChip[]; rank: number; rankChange: number | null; memberId: string; name: string; team: string | null; calls: number; ahtSeconds: number | null; qa: number | null; csat: number | null; adherence: number | null; overall: number | null };
export type Board = {
  period: BoardPeriod; from: string; to: string; agentCount: number; weights: Weights; callsPerDay: number; coverage: { adherence: 'unavailable' | 'live' }; supervisor: boolean; teams: string[];
  viewerMemberId: string | null; rows: BoardRow[]; shown: number; recentBadges?: RecentBadge[];
  team: { callsTopTen: number; csat: { avg: number | null; responses: number }; serviceLevel: { pct: number | null; targetPct: number; targetSeconds: number } };
  improved: { memberId: string; name: string; rankChange: number; move: Move; afterCoaching: boolean }[];
  support: { memberId: string; name: string; queue: string | null; move: Move; longSilenceCalls: number }[];
};

const COLS = '72px minmax(0,1.6fr) 112px 64px 56px 48px 48px 88px 140px';
const TOP = 10;
const PERIODS: BoardPeriod[] = ['week', 'month', 'quarter'];

function periodLabel(b: Pick<Board, 'period' | 'from'>, fmt: string, t: (k: string, v?: Record<string, string | number>) => string): string {
  const d = new Date(new Date(b.from).getTime() + 3_600_000); // local midnight is UTC+1
  if (b.period === 'month') return userDateTimeFormat(fmt, { month: 'long', timeZone: 'UTC' }).format(d);
  if (b.period === 'quarter') return t('quarterLabel', { q: Math.floor(d.getUTCMonth() / 3) + 1, year: d.getUTCFullYear() });
  return t('weekOf', { date: userDateTimeFormat(fmt, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d) });
}

function WeightsSheet({ open, onOpenChange, board }: { open: boolean; onOpenChange: (o: boolean) => void; board: Board }) {
  const t = useTranslations('callCentre.board.weights');
  const [w, setW] = useState<Weights>(board.weights);
  const [perDay, setPerDay] = useState(String(board.callsPerDay));
  useEffect(() => { if (open) { setW(board.weights); setPerDay(String(board.callsPerDay)); } }, [open, board]);
  const total = w.qa + w.csat + w.calls + w.adherence;
  const save = useAct(() => put('/call-centre/scoring', { weights: w, callsPerDay: Number(perDay) || 20 }), { success: t('saved'), onDone: () => onOpenChange(false) });
  const keys = ['qa', 'csat', 'calls', 'adherence'] as const;
  const label = 'text-[13px] font-medium';
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t('title')} subtitle={t('subtitle')}
      footer={<div className="flex items-center gap-3 px-6 py-4"><span className={cn('flex-1 text-[13px] tabular-nums', total === 100 ? 'text-slate' : 'text-status-critical-text')}>{t('total', { n: total })}</span><button type="button" className={relPrimary} disabled={total !== 100 || !board.supervisor || save.isPending} onClick={() => save.mutate(undefined)}>{t('save')}</button></div>}>
      <div className="flex flex-col gap-4 p-6">
        {keys.map((k) => (
          <label key={k} className="flex flex-col gap-1">
            <span className={label}>{t(k)}</span>
            <Input type="number" min={0} max={100} aria-label={t('percent', { label: t(k) })} value={w[k]} onChange={(e) => setW({ ...w, [k]: Math.round(Number(e.target.value) || 0) })} disabled={!board.supervisor} />
          </label>
        ))}
        <label className="flex flex-col gap-1">
          <span className={label}>{t('callsPerDay')}</span>
          <Input type="number" min={1} max={1000} value={perDay} onChange={(e) => setPerDay(e.target.value)} disabled={!board.supervisor} />
        </label>
        {board.coverage.adherence === 'unavailable' && <p className="m-0 text-[13px] text-slate">{t('adherenceNote')}</p>}
        {!board.supervisor && <p className="m-0 text-[13px] text-slate">{t('managers')}</p>}
      </div>
    </Sheet>
  );
}

export function CallCentreLeaderboardPage() {
  const t = useTranslations('callCentre.board');
  const s = useTranslations('callCentre.board.sales');
  const locale = useLocale();
  const tenant = getTenant();
  const fmt = locale === 'en' ? 'en-GB' : locale;
  const [period, setPeriod] = useState<BoardPeriod>('month');
  const [team, setTeam] = useState('');
  const [all, setAll] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [view, setView] = useState<BoardView>(useSearchParams()?.get('view') === 'sales' ? 'sales' : 'calls');
  const q = new URLSearchParams({ period, ...(team ? { team } : {}), ...(all ? { all: 'true' } : {}) }).toString();
  const sales = view === 'sales';
  const board = useGet<Board>(sales ? null : `/call-centre/leaderboard?${q}`);
  const salesBoard = useGet<SalesBoard>(sales ? `/gamification/sales-board?period=${period}` : null);
  const targets = useGet<{ progress: TargetProgress[] }>('/gamification/me');
  const b = board.data;
  const sb = salesBoard.data;
  const rows = b?.rows ?? [];
  const w = b?.weights;
  const topCount = rows.filter((r) => r.rank <= TOP).length;
  const numeric = (v: number | null, f: (n: number) => string = String) => (v === null ? '—' : f(v));

  return (
    <RelayPage>
      <CallCentreNav current="leaderboard" />
      <RelayHeader
        title={t('title')}
        subtitle={sales ? (sb ? s('subtitle', { period: periodLabel(sb, fmt, t), n: sb.agentCount }) : undefined) : b ? t('subtitle', { period: periodLabel(b, fmt, t), n: b.agentCount }) : undefined}
        actions={
          <>
            <Seg<BoardView> label={s('viewLabel')} value={view} onChange={setView} options={[{ value: 'calls', label: s('views.calls') }, { value: 'sales', label: s('views.sales') }]} />
            <Seg<BoardPeriod> label={t('periodLabel')} value={period} onChange={(p) => { setPeriod(p); setAll(false); }} options={PERIODS.map((p) => ({ value: p, label: t(`periods.${p}`) }))} />
            {!sales && <DropdownMenu
              trigger={<button type="button" className={relChip} aria-label={t('teamLabel')}><GroupIcon size={14} strokeWidth={2} aria-hidden />{team || t('allTeams')}<ChevronDownIcon size={12} strokeWidth={2.2} aria-hidden /></button>}
              items={[{ label: t('allTeams'), onSelect: () => setTeam('') }, ...(b?.teams ?? []).map((x) => ({ label: x, onSelect: () => setTeam(x) }))]}
            />}
            <Link href={`/tv/${tenant}/leaderboard${sales ? '?board=sales' : ''}`} className={cn(relBtn, 'no-underline')}><OpenFullPageIcon size={16} strokeWidth={2} aria-hidden />{t('showTv')}</Link>
          </>
        }
      />

      {sales && (
        <div className="flex items-center gap-3 rounded-[12px] bg-surface px-4 py-3 text-[13px] text-slate-strong shadow-[0_0_0_1px_var(--k-ring)] max-md:flex-wrap">
          <HelpIcon size={16} strokeWidth={2} className="flex-none" aria-hidden />
          <span className="min-w-0 flex-1"><span className="font-semibold text-ink">{s('rankedBy')}</span> {s('rankedByHint')}</span>
        </div>
      )}
      {sales && (!sb ? <Skeleton className="h-72" /> : <SalesView board={sb} />)}

      {!sales && w && (
        <div className="flex items-center gap-3 rounded-[12px] bg-surface px-4 py-3 text-[13px] text-slate-strong shadow-[0_0_0_1px_var(--k-ring)] max-md:flex-wrap">
          <HelpIcon size={16} strokeWidth={2} className="flex-none" aria-hidden />
          <span className="min-w-0 flex-1"><span className="font-semibold text-ink">{t('overall')}</span> {t('formula', { ...w })}</span>
          <button type="button" onClick={() => setSheet(true)} className="cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold whitespace-nowrap text-jade-link hover:underline">{t('changeWeights')}</button>
        </div>
      )}

      {sales ? null : !b ? <Skeleton className="h-72" /> : rows.length === 0 ? (
        <Surface className="p-6"><EmptyState title={t('empty')} description={t('emptyHint')} /></Surface>
      ) : (
        <>
          <Podium items={rows.slice(0, 3).map((r) => ({ rank: r.rank, memberId: r.memberId, name: r.name, big: r.overall === null ? '—' : String(r.overall), sub: r.team ? t('podiumSub', { team: r.team, qa: r.qa ?? '—', csat: r.csat === null ? '—' : r.csat.toFixed(1) }) : t('podiumNoTeam', { qa: r.qa ?? '—', csat: r.csat === null ? '—' : r.csat.toFixed(1) }) }))} />
          <div className="grid grid-cols-[minmax(0,1fr)_320px] items-start gap-5 max-lg:grid-cols-1">
            <Surface>
              <div className="overflow-x-auto">
                <div className="min-w-[920px]">
                  <HeadRow cols={COLS}>
                    <span>{t('col.rank')}</span><span>{t('col.agent')}</span><span>{t('col.team')}</span>
                    <span className="text-right">{t('col.calls')}</span><span className="text-right">{t('col.aht')}</span><span className="text-right">{t('col.qa')}</span><span className="text-right">{t('col.csat')}</span>
                    <span className="text-right">{t('col.adherence')}</span><span>{t('col.overall')}</span>
                  </HeadRow>
                  {rows.map((r) => (
                    <BodyRow key={r.memberId} cols={COLS} min={52} className={r.memberId === b.viewerMemberId ? 'bg-jade-tint/40' : undefined}>
                      <span className="flex items-center gap-2"><span className="w-5 text-[14px] font-semibold tabular-nums">{r.rank}</span><RankChange change={r.rankChange} /></span>
                      <span className="flex min-w-0 items-center gap-3"><Disc name={r.name} /><span className="truncate font-semibold">{r.name}</span><BadgeChips badges={r.badges ?? []} />{r.memberId === b.viewerMemberId && <span className="text-[12px] font-medium text-slate">{t('you')}</span>}</span>
                      <span className="truncate text-slate-strong">{r.team ?? '—'}</span>
                      <span className="text-right tabular-nums">{r.calls}</span>
                      <span className="text-right tabular-nums">{clock(r.ahtSeconds)}</span>
                      <span className="text-right tabular-nums">{numeric(r.qa)}</span>
                      <span className="text-right tabular-nums">{numeric(r.csat, (n) => n.toFixed(1))}</span>
                      <span className="text-right tabular-nums">{numeric(r.adherence, (n) => `${n}%`)}</span>
                      <span className="flex items-center gap-2">
                        <span className="h-2 flex-1 overflow-hidden rounded-[3px] bg-divider"><span className="block h-full rounded-[3px] bg-jade" style={{ width: `${r.overall ?? 0}%` }} /></span>
                        <span className="w-7 text-right font-semibold tabular-nums">{r.overall ?? '—'}</span>
                      </span>
                    </BodyRow>
                  ))}
                  <div className="flex h-11 items-center px-4 text-[13px] text-slate">
                    {all || b.agentCount <= topCount ? t('showingAll', { total: b.agentCount }) : <>{t('showing', { shown: Math.min(TOP, topCount), total: b.agentCount })}</>}
                    {b.supervisor && !all && b.agentCount > topCount && <> · <button type="button" onClick={() => setAll(true)} className="ml-1 cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold text-jade-link hover:underline">{t('showAll')}</button></>}
                  </div>
                </div>
              </div>
            </Surface>

            <div className="flex flex-col gap-5">
              <section className="flex min-w-0 flex-col gap-2 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
                <h2 className="m-0 text-lg font-semibold">{t('improved.title')}</h2>
                {b.improved.length === 0 && <p className="m-0 border-t border-divider pt-3 text-[13px] text-slate">{t('improved.none')}</p>}
                {b.improved.map((m) => (
                  <div key={m.memberId} className="flex min-h-11 items-center gap-3 border-t border-divider">
                    <Disc name={m.name} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[14px] font-semibold">{m.name}</span>
                      <span className="text-[12px] text-slate">
                        {m.move
                          ? m.move.metric === 'qa' ? t('improved.qa', { from: m.move.from, to: m.move.to, after: m.afterCoaching ? 'yes' : 'no' })
                            : m.move.metric === 'csat' ? t('improved.csat', { from: m.move.from.toFixed(1), to: m.move.to.toFixed(1) })
                              : t('improved.adherence', { from: m.move.from, to: m.move.to })
                          : t('improved.rank', { n: m.rankChange })}
                      </span>
                    </span>
                    <RankChange change={m.rankChange} />
                  </div>
                ))}
              </section>

              <TargetsCard targets={targets.data?.progress ?? []} />
              <RecentBadgesCard badges={b.recentBadges ?? []} />

              {b.supervisor && (
                <section className="flex min-w-0 flex-col gap-2 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="m-0 text-lg font-semibold">{t('support.title')}</h2>
                    <span className="inline-flex h-6 flex-none items-center gap-1 rounded-[3px] bg-divider px-2 text-[12px] font-medium whitespace-nowrap text-slate-strong"><LockIcon size={12} strokeWidth={2} aria-hidden />{t('support.only')}</span>
                  </div>
                  {b.support.length === 0 && <p className="m-0 border-t border-divider pt-3 text-[13px] text-slate">{t('support.none')}</p>}
                  {b.support.map((s) => {
                    const m = s.move;
                    const body = !m ? '' : m.metric === 'qa' ? t('support.qa', { n: Math.round(m.from - m.to), silences: s.longSilenceCalls })
                      : m.metric === 'csat' ? (s.queue ? t('support.csat', { to: m.to.toFixed(1), queue: s.queue, from: m.from.toFixed(1) }) : t('support.csatNoQueue', { to: m.to.toFixed(1), from: m.from.toFixed(1) }))
                        : t('improved.adherence', { from: m.from, to: m.to });
                    return (
                      <div key={s.memberId} className="flex flex-col gap-1 border-t border-divider py-3">
                        <span className="flex items-center gap-2 text-[14px] font-semibold"><Disc name={s.name} size={24} />{s.name}</span>
                        <span className="text-[13px] leading-normal text-slate-strong">{body}</span>
                        <Link href={m?.metric === 'qa' ? `/${tenant}/calendar` : `/${tenant}/calls`} className="w-fit text-[13px] font-semibold text-jade-link no-underline hover:underline">
                          {m?.metric === 'qa' ? t('support.book') : t('support.review')}
                        </Link>
                      </div>
                    );
                  })}
                </section>
              )}
            </div>
          </div>
        </>
      )}
      {b && !sales && <WeightsSheet open={sheet} onOpenChange={setSheet} board={b} />}
    </RelayPage>
  );
}

