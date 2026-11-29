'use client';

import { useTranslations } from 'next-intl';
import { Skeleton, CalendarIcon, MeetIcon, TerritoriesIcon } from '@kasuwa/ui';
import { ActivityEmpty } from '@/features/activities/activity-empty';
import { useList } from '@/features/email/hooks';
import type { EventView } from '@/features/calendar/calendar-page';
import { useFormat } from '@/lib/preferences';
import { openSidePanel } from '@/shell/registry/side-panels';
import { LoadError } from '@/shell/load-error';

/** Pure: split events into upcoming (soonest first) and past (latest first). */
export function splitEvents<T extends { starts_at: string; ends_at: string }>(events: T[], now = Date.now()): { upcoming: T[]; past: T[] } {
  const upcoming = events.filter((e) => new Date(e.ends_at).getTime() >= now).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const past = events.filter((e) => new Date(e.ends_at).getTime() < now).sort((a, b) => b.starts_at.localeCompare(a.starts_at));
  return { upcoming, past };
}

function Row({ e }: { e: EventView }) {
  const t = useTranslations('recordPage.ws');
  const f = useFormat();
  const time = (iso: string) => f.dateTime(iso).split(',').pop()?.trim() ?? '';
  return (
    <li className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 border-b border-divider px-1 py-3 last:border-b-0 max-sm:grid-cols-1">
      <div className="flex flex-col text-sm">
        <span className="font-medium text-ink">{f.date(e.starts_at, 'medium')}</span>
        <span className="tabular-nums text-slate">{e.is_all_day ? t('allDay') : `${time(e.starts_at)}–${time(e.ends_at)}`}</span>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="truncate text-base font-medium text-ink">{e.title || t('untitledEvent')}</span>
        {e.location && <span className="inline-flex items-center gap-1 text-sm text-slate"><TerritoriesIcon size={12} aria-hidden />{e.location}</span>}
        {e.conference_url && <a href={e.conference_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-primary-fg hover:underline"><MeetIcon size={12} aria-hidden />{t('joinLink')}</a>}
        {e.participants.length > 0 && <span className="truncate text-xs text-slate">{e.participants.map((p) => p.displayName ?? p.email).join(', ')}</span>}
      </div>
    </li>
  );
}

/** The workspace's Calendar view: meetings linked to this record, upcoming then past. */
export function CalendarView({ object, recordId, readOnly }: { object: string; recordId: string; readOnly?: boolean }) {
  const t = useTranslations('recordPage.ws');
  const events = useList<EventView>(`/records/${object}/${recordId}/events`);
  if (events.error) return <LoadError error={events.error} onRetry={() => void events.refetch()} />;
  if (!events.data) return <Skeleton className="h-24 w-full" />;
  if (events.data.length === 0) {
    return (
      <ActivityEmpty
        icon={CalendarIcon}
        title={t('empty.calendar.title')}
        hint={t('empty.calendar.hint')}
        action={readOnly ? undefined : t('empty.calendar.action')}
        onAction={() => openSidePanel('calendar.event', { links: [{ object, recordId }] })}
      />
    );
  }
  const { upcoming, past } = splitEvents(events.data);
  return (
    <div className="flex flex-col gap-4">
      {([['upcoming', upcoming], ['past', past]] as const).map(([k, list]) => list.length > 0 && (
        <section key={k} aria-label={t(`calendarGroups.${k}`)}>
          <h3 className="flex items-center gap-1.5 pb-1 text-xs font-semibold uppercase tracking-wider text-slate">{t(`calendarGroups.${k}`)}<span className="tabular-nums text-fg-subtle">{list.length}</span></h3>
          <ul>{list.map((e) => <Row key={e.id} e={e} />)}</ul>
        </section>
      ))}
    </div>
  );
}
