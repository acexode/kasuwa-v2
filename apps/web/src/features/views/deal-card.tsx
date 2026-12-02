'use client';

import { userDateTimeFormat, userNumberFormat } from '@/lib/locale-defaults';
import { useLocale, useTranslations } from 'next-intl';
import { CalendarIcon, ClockIcon, cn } from '@kasuwa/ui';
import type { FieldMetadata, Money, RecordRow } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { useTitle } from '@/features/fields/titles';
import { SubLine } from './title-cell';

const DAY = 86_400_000;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

export type DealFlag = { tone: 'danger' | 'warn'; text: string } | null;

/** The one chip a deal card can carry: overdue / closing today wins over "stuck in stage". Pure, exported for tests. */
export function dealFlag(row: RecordRow, now: Date, t: (k: string, v?: Record<string, unknown>) => string): DealFlag {
  const close = typeof row.closeDate === 'string' ? new Date(`${row.closeDate.slice(0, 10)}T00:00:00`) : null;
  if (close && !Number.isNaN(close.getTime())) {
    const diff = Math.round((startOfDay(now) - close.getTime()) / DAY);
    if (diff === 0) return { tone: 'danger', text: t('dealClosesToday') };
    if (diff > 0) return { tone: 'danger', text: t('dealOverdue', { days: diff }) };
  }
  if (row.isRotting === true) {
    const since = typeof row.stageEnteredAt === 'string' ? new Date(row.stageEnteredAt) : null;
    const days = since && !Number.isNaN(since.getTime()) ? Math.max(0, Math.floor((now.getTime() - since.getTime()) / DAY)) : null;
    return { tone: 'warn', text: days === null ? t('dealStale') : t('dealDaysInStage', { days }) };
  }
  return null;
}

/** "today", "1d", "9d": how long the deal has been in its stage. */
export function stageAge(row: RecordRow, now: Date): string | null {
  const since = typeof row.stageEnteredAt === 'string' ? new Date(row.stageEnteredAt) : null;
  if (!since || Number.isNaN(since.getTime())) return null;
  const days = Math.floor((startOfDay(now) - startOfDay(since)) / DAY);
  return days <= 0 ? 'today' : `${days}d`;
}

const flagClass = { danger: 'bg-status-critical-tint text-status-critical-text', warn: 'bg-status-wrap-tint text-status-wrap-text' } as const;

function OwnerDisc({ id }: { id: unknown }) {
  const title = useTitle({ kind: 'member' }, id);
  const name = title.data?.label ?? '';
  const ini = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0]).join('').toUpperCase();
  if (!ini) return null;
  return <span title={name} className="flex size-6 shrink-0 items-center justify-center rounded-full bg-divider text-sm font-semibold text-slate-strong">{ini}</span>;
}

/** A deal on the board: title, company line, amount, one flag, and close date / age / owner (pipeline-board design). */
export function DealCard({ row, fields, titleText, usdRate, onOpen }: { row: RecordRow; fields: FieldMetadata[]; titleText: string; usdRate?: number | null; onOpen: () => void }) {
  const t = useTranslations('views');
  const fmt = useFormat();
  const locale = useLocale();
  const now = new Date();
  const amount = row.amount as Money | null | undefined;
  const flag = dealFlag(row, now, (k, v) => t(k as never, v as never));
  const age = stageAge(row, now);
  // "27 Nov": day and month, the way the board draws it (English uses the day-first form).
  const close = typeof row.closeDate === 'string' ? userDateTimeFormat(locale.startsWith('en') ? 'en-GB' : locale, { day: 'numeric', month: 'short' }).format(new Date(`${row.closeDate.slice(0, 10)}T00:00:00`)) : null;
  const usd = amount && usdRate ? Number(amount.amountMinor) / 100 / usdRate : null;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-col gap-0.5">
        <button type="button" data-record-id={row.id} className="text-left text-base leading-[1.35] font-semibold text-ink hover:underline" onClick={onOpen}>{titleText}</button>
        <SubLine object="opportunity" fields={fields} row={row} wrap />
      </div>
      {amount && <span className="text-lg font-semibold tabular-nums">{fmt.money(amount).replace(/[.,]00$/, '')}</span>}
      {usd !== null && <span className="text-sm text-slate tabular-nums" data-testid="usd-line">≈ {userNumberFormat('en', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(usd).replace('$', 'US$')}</span>}
      {flag && (
        <span className="self-start">
          <span className={cn('inline-flex h-6 items-center gap-1 rounded-[3px] px-2 text-sm font-medium whitespace-nowrap', flagClass[flag.tone])}>
            <ClockIcon size={12} strokeWidth={2} aria-hidden className="shrink-0" />{flag.text}
          </span>
        </span>
      )}
      <div className="flex items-center gap-2 border-t border-divider pt-2 text-sm whitespace-nowrap text-slate tabular-nums">
        {close && <span className="inline-flex items-center gap-1"><CalendarIcon size={12} strokeWidth={2} aria-hidden className="shrink-0" />{close}</span>}
        {age && <span className="inline-flex items-center gap-1" title={t('dealInStage')}><ClockIcon size={12} strokeWidth={2} aria-hidden className="shrink-0" />{age}</span>}
        <span className="flex-1" />
        <OwnerDisc id={row.ownerId} />
      </div>
    </div>
  );
}
