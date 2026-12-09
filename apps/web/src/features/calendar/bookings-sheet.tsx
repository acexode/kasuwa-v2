'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, CalendarIcon, EmptyState, Sheet, Skeleton } from '@kasuwa/ui';
import { userDateTimeFormat } from '@/lib/locale-defaults';
import { Initials, Pill, Seg } from '@/features/relay/relay-ui';
import { useBookings, type Booking } from './use-calendar-tools';

type View = 'upcoming' | 'past' | 'cancelled';

/** Pure: which tab a booking belongs to. Cancelled wins over time. */
export function bookingView(b: Booking, now = Date.now()): View {
  return b.status === 'cancelled' ? 'cancelled' : new Date(b.ends_at).getTime() >= now ? 'upcoming' : 'past';
}

/** Everyone who booked a slot on one booking page. */
export function BookingsSheet({ page, onClose }: { page: { id: string; title: string; time_zone: string } | null; onClose: () => void }) {
  const t = useTranslations('w24b.bk');
  const [view, setView] = useState<View>('upcoming');
  const q = useBookings(page?.id ?? null);
  const all = q.data ?? [];
  const now = Date.now();
  const count = (v: View) => all.filter((b) => bookingView(b, now) === v).length;
  const rows = all.filter((b) => bookingView(b, now) === view).sort((a, b) => (view === 'upcoming' ? a.starts_at.localeCompare(b.starts_at) : b.starts_at.localeCompare(a.starts_at)));
  const when = (iso: string) => userDateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: page?.time_zone }).format(new Date(iso));
  return (
    <Sheet open={!!page} onOpenChange={(o) => { if (!o) onClose(); }} title={t('title')} subtitle={page?.title} closeLabel={t('close')} className="!max-w-[520px]">
      <div className="flex flex-col gap-4 p-6">
        <Seg<View> label={t('title')} size={32} value={view} onChange={setView} className="self-start"
          options={(['upcoming', 'past', 'cancelled'] as const).map((v) => ({ value: v, label: `${t(`views.${v}`)} ${count(v)}` }))} />
        {q.isLoading ? <Skeleton className="h-40" /> : q.isError ? <Banner tone="danger" title={t('failed')}>{t('failedHint')}</Banner> : rows.length === 0 ? (
          <EmptyState icon={<CalendarIcon size={20} />} title={t(`empty.${all.length === 0 ? 'none' : view}`)} description={all.length === 0 ? t('emptyHint') : undefined} />
        ) : (
          <ul className="m-0 flex list-none flex-col p-0" aria-label={t(`views.${view}`)}>
            {rows.map((b) => (
              <li key={b.id} className="flex items-center gap-3 border-b border-divider py-3 last:border-b-0">
                <Initials name={b.guest_name} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[14px] font-semibold">{b.guest_name}</span>
                  <span className="truncate text-[12.5px] text-slate">{b.guest_email}</span>
                </span>
                <span className="flex flex-none flex-col items-end gap-1">
                  <span className="text-[13px] tabular-nums">{when(b.starts_at)}</span>
                  {b.status === 'cancelled' ? <Pill tone="neutral">{t('cancelled')}</Pill> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Sheet>
  );
}
