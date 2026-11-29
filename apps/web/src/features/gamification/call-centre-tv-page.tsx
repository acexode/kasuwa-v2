'use client';

import { useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { TvFrame } from '@/features/wallboards/tv-frame';
import type { Board } from './call-centre-leaderboard-page';

const TH = 'text-[22px] font-medium tracking-[0.04em] text-slate uppercase';
const COLS = 'grid-cols-[110px_minmax(0,1fr)_240px_150px_130px_130px_420px]';

/** Full-screen version of the call centre leaderboard: refreshes every 30 seconds, big type, top eight agents. */
export function CallCentreTvPage({ period = 'month' }: { period?: 'week' | 'month' | 'quarter' }) {
  const t = useTranslations('callCentre.board');
  const locale = useLocale();
  const fmt = locale === 'en' ? 'en-GB' : locale;
  const q = useQuery({
    queryKey: qk(getTenant(), 'cc', 'tv-board', period), refetchInterval: 30_000,
    queryFn: async () => (await api.get<ItemResponse<Board>>('/call-centre/leaderboard', { query: { period } })).data,
  });
  const rows = q.data?.rows.filter((r) => r.rank <= 8) ?? [];
  const label = q.data
    ? period === 'month' ? new Intl.DateTimeFormat(fmt, { month: 'long', timeZone: 'UTC' }).format(new Date(new Date(q.data.from).getTime() + 3_600_000)) : t(`periods.${period}`)
    : undefined;
  return (
    <TvFrame testId="tv" title={t('title')} subtitle={label}>
      {q.isPending ? <Skeleton className="h-64 w-full" /> : rows.length === 0 ? <p className="text-[34px] text-slate">{t('empty')}</p> : (
        <section aria-label={t('title')}>
          <div className={`grid ${COLS} gap-6 px-5 pb-3.5`}>
            <span className={TH}>{t('col.rank')}</span><span className={TH}>{t('col.agent')}</span><span className={TH}>{t('col.team')}</span>
            <span className={`${TH} text-right`}>{t('col.calls')}</span><span className={`${TH} text-right`}>{t('col.qa')}</span><span className={`${TH} text-right`}>{t('col.csat')}</span><span className={TH}>{t('col.overall')}</span>
          </div>
          <ol>
            {rows.map((r, i) => (
              <li key={r.memberId} className={`grid ${COLS} h-[96px] items-center gap-6 border-b border-chart-grid px-5 text-[34px] ${i === 0 ? 'bg-jade-tint shadow-[inset_8px_0_0_var(--k-live)]' : ''}`}>
                <span className="font-semibold tabular-nums">{r.rank}</span>
                <span className="truncate font-medium">{r.name}</span>
                <span className="truncate text-[28px] text-slate">{r.team ?? ''}</span>
                <span className="text-right tabular-nums">{r.calls}</span>
                <span className="text-right tabular-nums">{r.qa ?? '—'}</span>
                <span className="text-right tabular-nums">{r.csat === null ? '—' : r.csat.toFixed(1)}</span>
                <span className="flex items-center gap-5">
                  <span className="h-4 flex-1 overflow-hidden rounded-[6px] bg-chart-grid"><span className="block h-full rounded-[6px] bg-jade" style={{ width: `${r.overall ?? 0}%` }} /></span>
                  <span className="w-[72px] text-right font-semibold tabular-nums">{r.overall ?? '—'}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </TvFrame>
  );
}
