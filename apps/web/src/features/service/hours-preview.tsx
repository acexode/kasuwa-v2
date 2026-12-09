'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Skeleton } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';
import { eyebrow } from '@/features/relay/detail-ui';
import { Pill } from '@/features/relay/relay-ui';
import { useHoursPreview } from './use-hours-preview';

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const dateKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The next 14 days of a calendar as customers' clocks will see them, plus a "when would an N-minute SLA fall due" check. */
export function HoursPreviewCard({ calendarId, holidays, weekly }: { calendarId: string; holidays: Map<string, string>; weekly?: Record<string, [string, string][]> }) {
  const t = useTranslations('w24b.hp');
  const f = useFormat();
  const locale = useLocale();
  const [minutes, setMinutes] = useState(240);
  const q = useHoursPreview(calendarId, minutes, weekly);
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (q.isError || !q.data) return <Banner tone="danger" title={t('failed')}>{t('failedHint')}</Banner>;
  const p = q.data;
  const today = new Date();
  const rows = Array.from({ length: 14 }, (_, i) => { const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i); return { d, key: dateKey(d), ranges: p.weekly[DAYS[d.getDay()]!] ?? [], holiday: holidays.get(dateKey(d)) }; });
  const anyOpen = rows.some((r) => !r.holiday && r.ranges.length > 0);
  return (
    <section className="flex flex-col gap-3" aria-label={t('title')}>
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="m-0 flex-1 text-[16px] font-semibold tracking-[-0.01em]">{t('title')}</h3>
        <Pill tone={p.open ? 'jade' : 'neutral'}>{p.open ? t('openNow') : t('closedNow')}</Pill>
      </div>
      {!anyOpen ? <Banner tone="warning">{t('neverOpen')}</Banner> : (
        <ul className="m-0 flex list-none flex-col p-0">
          {rows.map((r, i) => (
            <li key={r.key} className="grid h-10 grid-cols-[150px_minmax(0,1fr)] items-center gap-3 border-b border-divider text-[14px]">
              <time dateTime={r.key} className="font-medium">{i === 0 ? t('today') : new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' }).format(r.d)}</time>
              {r.holiday ? <span className="text-slate-strong">{t('holiday', { name: r.holiday })}</span>
                : r.ranges.length === 0 ? <span className="text-slate">{t('closed')}</span>
                : <span className="tabular-nums">{r.ranges.map(([s, e]) => `${s} – ${e}`).join(', ')}</span>}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-3 rounded-card bg-surface-sunken px-4 py-3">
        <label className="flex items-center gap-2 text-[13px] text-slate-strong">
          {t('sla')}
          <input type="number" min={1} max={10080} value={minutes} onChange={(e) => setMinutes(Math.max(1, Number(e.target.value) || 1))} aria-label={t('sla')} className="h-8 w-24 rounded-[8px] bg-surface px-2 tabular-nums shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus-visible:ring-2 focus-visible:ring-focus" />
          {t('minutes')}
        </label>
        <span className={eyebrow}>{t('due')}</span>
        <span className="text-[14px] font-semibold tabular-nums">{f.dateTime(p.due)}</span>
      </div>
      <p className="m-0 text-[12.5px] text-slate">{t('hint')}</p>
    </section>
  );
}
