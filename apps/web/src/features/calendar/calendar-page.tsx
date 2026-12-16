'use client';

import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Button, EmptyState, Select, Skeleton, Tag, MeetIcon } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { useCancelEvent } from './use-calendar-tools';
import { useFormat } from '@/lib/preferences';
import { useList } from '@/features/email/hooks';
import { BreadcrumbSlot, PageActions } from '@/shell/page-chrome';
import { openSidePanel } from '@/shell/registry/side-panels';

export type EventView = {
  id: string; title: string; starts_at: string; ends_at: string; is_all_day: boolean; conference_url: string | null; location: string | null;
  participants: { email: string; displayName: string | null; response: string }[];
};

export function EventList({ events }: { events: EventView[] }) {
  const t = useTranslations('calendar');
  const f = useFormat();
  const tw = useTranslations('w24b.bk');
  const confirm = useConfirm();
  const { cancel } = useCancelEvent();
  const [gone, setGone] = useState<Set<string>>(new Set());
  const drop = async (e: EventView) => {
    if (!(await confirm({ title: tw('cancelEventConfirm', { title: e.title || t('untitled') }), danger: true, confirmLabel: tw('cancelEvent'), cancelLabel: tw('keep') }))) return;
    try { await cancel(e.id); setGone((s) => new Set(s).add(e.id)); notify.success(tw('eventCancelled')); } catch (err) { notify.error(err); }
  };
  const days = useMemo(() => {
    const m = new Map<string, EventView[]>();
    // Group by the day in the user's own time zone (not the UTC date), in start order.
    for (const e of [...events].sort((a, b) => a.starts_at.localeCompare(b.starts_at))) if (!gone.has(e.id)) { const k = f.date(e.starts_at); m.set(k, [...(m.get(k) ?? []), e]); }
    return [...m.entries()];
  }, [events, gone, f]);
  if (!days.length) return <EmptyState title={t('empty')} />;
  return (
    <div className="flex flex-col gap-4">
      {days.map(([day, list]) => (
        <section key={day} aria-label={day}>
          <h3 className="mb-1 text-sm font-semibold text-fg-muted">{day}</h3>
          <ul className="flex flex-col gap-1">
            {list.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-2 rounded border border-border p-2">
                <span className="w-28 text-sm text-fg-muted">{e.is_all_day ? t('allDay') : f.time(e.starts_at)}</span>
                <span className="font-medium">{e.title || t('untitled')}</span>
                {e.conference_url && <a className="inline-flex items-center gap-1 text-sm text-primary" href={e.conference_url} target="_blank" rel="noreferrer"><MeetIcon size={12} />{t('join')}</a>}
                <span className="ml-auto flex items-center gap-1">{e.participants.slice(0, 3).map((p) => <Tag key={p.email} color={p.response === 'accepted' ? 'green' : p.response === 'declined' ? 'red' : 'gray'}>{p.displayName ?? p.email}</Tag>)}
                  <Button size="sm" variant="ghost" onClick={() => void drop(e)}>{tw('cancelEvent')}</Button></span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Calendar widget on records. */
export function CalendarWidget({ object, recordId }: { object: string; recordId: string }) {
  const t = useTranslations('calendar');
  const { data, isLoading } = useList<EventView>(`/records/${object}/${recordId}/events`);
  return (
    <section aria-label={t('widget')} className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h3 className="text-md font-semibold">{t('widget')}</h3>
        <Button size="sm" onClick={() => openSidePanel('calendar.event', { links: [{ object, recordId }] })}>{t('newEvent')}</Button>
      </div>
      {isLoading ? <Skeleton className="h-16" /> : <EventList events={data ?? []} />}
    </section>
  );
}

type Range = 'next14' | 'next30' | 'next90' | 'past30';
const RANGES: Range[] = ['next14', 'next30', 'next90', 'past30'];
const DAY_MS = 86_400_000;
const windowOf = (r: Range, now = Date.now()) => (r === 'past30' ? { from: now - 30 * DAY_MS, to: now } : { from: now, to: now + { next14: 14, next30: 30, next90: 90 }[r] * DAY_MS });

/** "My calendar": the next two weeks by default, with a wider or past window one step away. */
export function CalendarPage() {
  const t = useTranslations('calendar');
  const [range, setRange] = useState<Range>('next14');
  const w = useMemo(() => windowOf(range), [range]);
  const { data, isLoading } = useList<EventView>(`/calendar/events?from=${new Date(w.from).toISOString()}&to=${new Date(w.to).toISOString()}`);
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <PageActions><Button variant="primary" onClick={() => openSidePanel('calendar.event', {})}>{t('newEvent')}</Button></PageActions>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <Select aria-label={t('range.label')} className="w-48" value={range} onValueChange={(v) => setRange(v as Range)} options={RANGES.map((r) => ({ value: r, label: t(`range.${r}`) }))} />
      </div>
      {isLoading ? <Skeleton className="h-40" /> : <EventList events={data ?? []} />}
    </div>
  );
}
