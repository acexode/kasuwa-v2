'use client';

import { ChevronDownIcon, ChevronUpIcon, StoreIcon, cn } from '@kasuwa/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useClock, useFit } from '@/features/wallboards/tv-frame';

/**
 * The wall-display leaderboard, drawn on a 1920 by 1080 stage that scales to the screen. One layout serves the call centre
 * board and the sales board: the pages turn their data into a `TvBoardModel` and this component only draws it.
 */
export type TvStat = { label: string; value: string };
export type TvPodium = { rank: number; name: string; team: string | null; big: string; stats: TvStat[] };
export type TvRow = { rank: number; change: number | null; name: string; team: string | null; cells: string[]; bar: number; score: string };
export type TvSide = { label: string; value: string; sub: string };
export type TvMover = { name: string; sub: string; change: number };
export type TvBoardModel = {
  eyebrow: string; title: string; scoreLine: string;
  podium: TvPodium[]; head: { rank: string; agent: string; team: string; cells: string[]; overall: string };
  rows: TvRow[]; sideTitle: string; side: TvSide[]; improvedTitle: string; improved: TvMover[];
  footerLeft: string; footerRight: string;
};

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0]!.toUpperCase()).join('');
const LABEL = 'text-[18px] leading-7 font-medium tracking-[0.06em] text-slate uppercase';
/** Name column, then the three figures, then the overall bar. */
const COLS = 'grid-cols-[176px_336px_minmax(0,1fr)_104px_104px_120px_265px]';

function Disc({ name, size, glow }: { name: string; size: 40 | 64; glow?: boolean }) {
  return (
    <span aria-hidden className={cn('flex flex-none items-center justify-center rounded-full font-semibold', size === 64 ? 'size-16 text-[24px]' : 'size-10 text-[14px]', glow ? 'text-jade-glow' : 'bg-rail-disc text-rail-text-strong')}>
      {initials(name)}
    </span>
  );
}

/** Movement against the last period: chevron and places, or a dash. Up is jade; a fall is plain, not an alarm. */
function Move({ change, size }: { change: number | null; size: 'row' | 'side' }) {
  if (!change) return <span className="text-[24px] font-semibold text-slate">—</span>;
  const up = change > 0;
  const Icon = up ? ChevronUpIcon : ChevronDownIcon;
  return (
    <span className={cn('inline-flex items-center gap-1.5 font-semibold tabular-nums', size === 'row' ? 'text-[24px]' : 'text-[28px]', up ? 'text-jade-glow' : 'text-slate-strong')}>
      <Icon size={size === 'row' ? 16 : 18} strokeWidth={2.6} aria-hidden />
      {Math.abs(change)}
    </span>
  );
}

function PodiumCard({ p }: { p: TvPodium }) {
  const first = p.rank === 1;
  return (
    <div className={cn('flex min-w-0 flex-1 flex-col rounded-[24px] px-7 pt-[23px] pb-[24px]', first ? 'border-2 border-jade-glow bg-jade-tint' : 'border border-ring bg-surface')}>
      <div className="flex items-center gap-6 border-b border-ring pb-[13px]">
        <span className={cn('w-[34px] flex-none text-[60px] leading-none font-semibold', first ? 'text-jade-glow' : 'text-slate')}>{p.rank}</span>
        <Disc name={p.name} size={64} glow={first} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-[32px] leading-[34px] font-semibold tracking-[-0.02em]">{p.name}</span>
          {p.team && <span className="truncate text-[24px] leading-[38px] text-slate">{p.team}</span>}
        </span>
        <span className={cn('font-semibold tracking-[-0.02em] tabular-nums', p.big.length > 4 ? 'text-[48px] leading-[48px]' : 'text-[74px] leading-none')}>{p.big}</span>
      </div>
      <div className="grid gap-3 pt-3.5" style={{ gridTemplateColumns: `repeat(${Math.max(p.stats.length, 4)}, minmax(0, 1fr))` }}>
        {p.stats.map((s) => (
          <span key={s.label} className="flex flex-col">
            <span className={LABEL}>{s.label}</span>
            <span className="text-[28px] leading-8 font-semibold tabular-nums">{s.value}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function TvBoard({ m, live }: { m: TvBoardModel; live: string }) {
  const k = useFit();
  const time = useClock();
  const t = useTranslations('callCentre.board.tv');
  // Short scores (the reference) get the full 168 px bar; longer ones, like money, give some of it back.
  const barWidth = m.rows.some((r) => r.score.length > 3) ? 96 : 168;
  const body: ReactNode = (
    <>
      <header className="flex items-center gap-6">
        <span className="flex size-14 flex-none items-center justify-center rounded-[14px] border border-ring bg-surface text-ink"><StoreIcon size={28} strokeWidth={1.8} aria-hidden /></span>
        <div className="flex min-w-0 flex-col">
          <span className="text-[20px] leading-7 text-slate-strong">{m.eyebrow}</span>
          <h1 className="m-0 text-[48px] leading-[52px] font-semibold tracking-[-0.02em]">{m.title}</h1>
        </div>
        <span className="ml-auto text-[22px] text-slate-strong">{m.scoreLine}</span>
        <span className="inline-flex h-14 items-center gap-3 rounded-full border border-ring bg-jade-tint px-6 text-[24px] font-semibold text-jade-glow">
          <span className="size-3 rounded-full bg-live" aria-hidden />
          {live}
          <span className="font-mono tabular-nums">{time}</span>
        </span>
      </header>

      <div className="mt-[23px] flex items-stretch gap-8">{m.podium.map((p) => <PodiumCard key={p.rank} p={p} />)}</div>

      <div className="mt-[24px] grid grid-cols-[minmax(0,1fr)_440px] gap-12">
        <section aria-label={m.title}>
          <div className={cn('grid h-[50px] items-center border-b border-divider', COLS)}>
            <span className={LABEL}>{m.head.rank}</span><span className={LABEL}>{m.head.agent}</span><span className={LABEL}>{m.head.team}</span>
            {m.head.cells.map((c) => <span key={c} className={cn(LABEL, 'text-right')}>{c}</span>)}
            <span className={cn(LABEL, 'pl-[25px]')}>{m.head.overall}</span>
          </div>
          <ol className="m-0 list-none p-0">
            {m.rows.map((r) => (
              <li key={r.rank} className={cn('grid h-[61px] items-center border-b border-divider text-[24px]', COLS)}>
                <span className="flex items-center gap-[54px]"><span className="w-9 text-[28px] font-medium text-slate-strong tabular-nums">{r.rank}</span><Move change={r.change} size="row" /></span>
                <span className="flex min-w-0 items-center gap-5"><Disc name={r.name} size={40} /><span className="truncate font-semibold">{r.name}</span></span>
                <span className="truncate text-slate">{r.team ?? '—'}</span>
                {r.cells.map((c, i) => <span key={i} className="text-right tabular-nums">{c}</span>)}
                <span className="flex items-center gap-0 pl-[25px]">
                  <span className="h-3 flex-none overflow-hidden rounded-full bg-divider" style={{ width: barWidth }}><span className="block h-full rounded-full bg-chart-1" style={{ width: `${Math.max(0, Math.min(100, r.bar))}%` }} /></span>
                  <span className="ml-auto text-[28px] font-semibold tabular-nums">{r.score}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>

        <aside className="flex flex-col border-l border-divider pl-12">
          <h2 className={cn(LABEL, 'm-0 pb-2')}>{m.sideTitle}</h2>
          {m.side.map((s, i) => (
            <div key={s.label} className={cn('flex flex-col pb-3.5', i === 0 ? 'pt-0' : 'border-t border-divider pt-3.5')}>
              <span className={LABEL}>{s.label}</span>
              <span className="h-12 text-[44px] leading-[48px] font-semibold tracking-[-0.02em] tabular-nums">{s.value}</span>
              <span className="text-[20px] leading-[26px] text-slate-strong">{s.sub}</span>
            </div>
          ))}
          <div className="flex flex-col border-t border-divider py-3.5">
            <span className={LABEL}>{m.improvedTitle}</span>
            {m.improved.length === 0 && <span className="pt-2 text-[20px] text-slate">{t('noMovers')}</span>}
            {m.improved.slice(0, 2).map((mv, i) => (
              <div key={mv.name} className={cn('flex items-center gap-4', i === 0 ? 'mt-[3px]' : 'mt-[29px]')}>
                <Disc name={mv.name} size={40} />
                <span className="flex min-w-0 flex-1 flex-col"><span className="truncate text-[24px] leading-7 font-semibold">{mv.name}</span><span className="truncate text-[20px] leading-6 text-slate-strong">{mv.sub}</span></span>
                <Move change={mv.change} size="side" />
              </div>
            ))}
          </div>
        </aside>
      </div>

      <footer className="absolute right-16 bottom-9 left-16 flex items-center justify-between text-[18px] leading-7 text-slate">
        <span>{m.footerLeft}</span><span>{m.footerRight}</span>
      </footer>
    </>
  );
  return (
    <div data-theme="dark" data-testid="tv" className="fixed inset-0 overflow-hidden bg-canvas text-ink">
      <div className="relative origin-top-left px-16 pt-[38px]" style={{ width: 1920, height: 1080, transform: `scale(${k})` }}>{body}</div>
    </div>
  );
}
