'use client';

import { userNumberFormat } from '@/lib/locale-defaults';
import { useTranslations } from 'next-intl';
import { useMemo, type ReactNode } from 'react';
import { ChevronDownIcon, ChevronUpIcon, cn } from '@kasuwa/ui';
import { Disc } from '@/features/callcentre/cc-ui';
import { compactMoney } from '@/features/home/today-model';
import { useFormat } from '@/lib/preferences';

/** Pieces both leaderboard views share: rank movement, the podium, badge chips and the side cards. */
export type BadgeChip = { name: string; icon: string | null };
export type RecentBadge = { memberId: string; name: string; badge: string; awardedAt: string };
export type TargetProgress = { id: string; metric: string; targetValue: number; value: number; pct: number };

/** Rank movement: a chevron and the number of places, or a dash. Up is jade, down is plain slate (a fall is not an alarm). */
export function RankChange({ change }: { change: number | null }) {
  const t = useTranslations('callCentre.board');
  if (!change) return <span className="text-[13px] text-slate" title={t('same')}>—</span>;
  const up = change > 0;
  return (
    <span title={t(up ? 'up' : 'down', { n: Math.abs(change) })} className={cn('inline-flex items-center gap-0.5 text-[13px] font-semibold tabular-nums', up ? 'text-jade-text' : 'text-slate-strong')}>
      {up ? <ChevronUpIcon size={12} strokeWidth={2.4} aria-hidden /> : <ChevronDownIcon size={12} strokeWidth={2.4} aria-hidden />}
      {Math.abs(change)}
    </span>
  );
}

export type PodiumItem = { rank: number; memberId: string; name: string; sub: string; big: string; /** Full amount for a tooltip. */ bigTitle?: string; /** With a team the card stacks (name and team above, figure and stats below) so a long figure never squeezes the name. */ team?: string | null };

/** The top three: the first card is dark rail with a jade rank, the others are white cards. */
export function Podium({ items }: { items: PodiumItem[] }) {
  return (
    <div className="flex gap-4 max-md:flex-col">
      {items.slice(0, 3).map((r, i) => {
        const first = i === 0;
        if (r.team !== undefined) {
          return (
            <div key={r.memberId} className={cn('flex min-w-0 flex-1 flex-col gap-3 rounded-card p-5', first ? 'bg-rail text-white ring-1 ring-jade-glow/40' : 'bg-surface text-ink shadow-[0_0_0_1px_var(--k-ring)]')}>
              <div className="flex items-center gap-4">
                <span className={cn('text-[32px] leading-none font-semibold tabular-nums', first ? 'text-jade-glow' : 'text-slate')}>{r.rank}</span>
                <Disc name={r.name} size={48} dark={first} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-lg leading-tight font-semibold break-words">{r.name}</span>
                  {r.team && <span className={cn('text-[13px] break-words', first ? 'text-rail-text' : 'text-slate')}>{r.team}</span>}
                </span>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <span title={r.bigTitle} className="text-[32px] leading-none font-semibold tracking-[-0.02em] tabular-nums">{r.big}</span>
                <span className={cn('text-[13px] tabular-nums', first ? 'text-rail-text' : 'text-slate')}>{r.sub}</span>
              </div>
            </div>
          );
        }
        return (
          <div key={r.memberId} className={cn('flex min-w-0 flex-1 items-center gap-4 rounded-card p-5', first ? 'bg-rail text-white ring-1 ring-jade-glow/40' : 'bg-surface text-ink shadow-[0_0_0_1px_var(--k-ring)]')}>
            <span className={cn('text-[32px] font-semibold tabular-nums', first ? 'text-jade-glow' : 'text-slate')}>{r.rank}</span>
            <Disc name={r.name} size={48} dark={first} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-lg font-semibold">{r.name}</span>
              <span className={cn('truncate text-[13px] tabular-nums', first ? 'text-rail-text' : 'text-slate')}>{r.sub}</span>
            </span>
            <span className="text-[32px] font-semibold tracking-[-0.02em] tabular-nums">{r.big}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Small champagne chips for the badges an agent holds; shows the first two and a count for the rest. */
export function BadgeChips({ badges }: { badges: BadgeChip[] }) {
  if (badges.length === 0) return null;
  const shown = badges.slice(0, 2);
  return (
    <span className="flex flex-none items-center gap-1">
      {shown.map((b) => <span key={b.name} title={b.name} className="inline-flex h-5 max-w-28 items-center rounded-[3px] bg-champagne-tint px-1.5 text-[11px] font-medium whitespace-nowrap text-champagne-text"><span className="truncate">{b.name}</span></span>)}
      {badges.length > shown.length && <span className="text-[11px] font-medium text-slate tabular-nums">+{badges.length - shown.length}</span>}
    </span>
  );
}

export function SideSection({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
      <div className="flex items-center justify-between gap-2"><h2 className="m-0 text-lg font-semibold">{title}</h2>{aside}</div>
      {children}
    </section>
  );
}

/** Money metrics arrive in minor units. */
export function useMetricFormat() {
  const fmt = useFormat();
  return useMemo(() => ({
    /** The app-wide short money (₦152.4m), same as Home. Full amounts go in tooltips. */
    short: (minor: number) => compactMoney(String(Math.round(minor)), fmt.currency, fmt.locale),
    full: (minor: number) => fmt.money({ amountMinor: String(Math.round(minor)), currencyCode: fmt.currency }),
    format: (metric: string, v: number) => (metric === 'won_amount' || metric === 'pipeline_created' ? fmt.money({ amountMinor: String(Math.round(v)), currencyCode: fmt.currency }) : fmt.number(v)),
    /** Short money for wall displays: 12.4M rather than 12,400,000.00. */
    compact: (minor: number) => userNumberFormat(fmt.locale, { style: 'currency', currency: fmt.currency, currencyDisplay: 'narrowSymbol', notation: 'compact', maximumFractionDigits: 1 }).format(minor / 100),
  }), [fmt]);
}

export function TargetsCard({ targets }: { targets: TargetProgress[] }) {
  const t = useTranslations('callCentre.board.sales');
  const g = useTranslations('gamification');
  const { format, short } = useMetricFormat();
  const shortMetric = (metric: string, v: number) => (metric === 'won_amount' || metric === 'pipeline_created' ? short(v) : format(metric, v));
  return (
    <SideSection title={t('targets')}>
      {targets.length === 0 && <p className="m-0 border-t border-divider pt-3 text-[13px] text-slate">{t('noTargets')}</p>}
      {targets.slice(0, 3).map((p) => (
        <div key={p.id} className="flex flex-col gap-1.5 border-t border-divider pt-3">
          <div className="flex items-baseline justify-between gap-2"><span className="text-[14px] font-semibold">{g(`metrics.${p.metric}`)}</span><span className={cn('text-[13px] tabular-nums', p.pct >= 100 ? 'font-semibold text-jade-text' : 'text-slate')}>{Math.round(p.pct)}%</span></div>
          <div className="flex flex-col gap-0.5"><span className="text-[12px] text-slate tabular-nums" title={`${format(p.metric, p.value)} / ${format(p.metric, p.targetValue)}`}>{shortMetric(p.metric, p.value)} / {shortMetric(p.metric, p.targetValue)}</span></div>
          <div className="h-2 overflow-hidden rounded-[3px] bg-divider" role="progressbar" aria-label={g(`metrics.${p.metric}`)} aria-valuenow={Math.min(100, p.pct)} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-[3px] bg-jade" style={{ width: `${Math.min(100, p.pct)}%` }} />
          </div>
        </div>
      ))}
    </SideSection>
  );
}

export function RecentBadgesCard({ badges }: { badges: RecentBadge[] }) {
  const t = useTranslations('callCentre.board.sales');
  return (
    <SideSection title={t('recentBadges')}>
      {badges.length === 0 && <p className="m-0 border-t border-divider pt-3 text-[13px] text-slate">{t('noBadges')}</p>}
      {badges.slice(0, 4).map((b, i) => (
        <div key={`${b.memberId}-${i}`} className="flex min-h-11 items-center gap-3 border-t border-divider">
          <Disc name={b.name} />
          <span className="flex min-w-0 flex-1 flex-col"><span className="truncate text-[14px] font-semibold">{b.name}</span><span className="truncate text-[12px] text-slate">{t('earned', { badge: b.badge })}</span></span>
        </div>
      ))}
    </SideSection>
  );
}
