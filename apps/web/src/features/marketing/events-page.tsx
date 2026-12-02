'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, CalendarIcon, DateTimePicker, Field, Input, PlusIcon, Select, Sheet, Skeleton, cn } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { MarketingNav } from './marketing-nav';
import { useMk, useMkAction } from './hooks';
import { compactMoney, tzShort } from './mkt-b-ui';
import { BodyRow, HeadRow, Meter, RelayHeader, RelayPage, Surface, relBtn, relPrimary } from '@/features/relay/relay-ui';

export type EventRow = {
  id: string; name: string; kind: 'in_person' | 'online'; status: string; startsAt: string | null; endsAt: string | null; place: string | null; capacity: number | null;
  registered: number; confirmed: number; attended: number; newLeads: number; reminders: number; nextReminderAt: string | null; influencedMinor: string; currencyCode: string | null; past: boolean;
};
type Overview = { upcoming: EventRow[]; past: EventRow[] };

const chip = 'inline-flex h-6 items-center justify-self-start rounded-[3px] bg-divider px-2 text-[12px] font-medium whitespace-nowrap text-slate-strong';
const PAST_COLS = 'minmax(0,1.6fr) 120px 112px 112px 112px 128px 140px';

/** The hour range of an event in the viewer's zone, "16:00–19:00 WAT". */
export function useEventTimes() {
  const f = useFormat();
  const hm = (d: string) => userDateTimeFormat(f.locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: f.timeZone }).format(new Date(d));
  const zone = tzShort(f.timeZone);
  const loc = f.locale.startsWith('en') ? 'en-GB' : f.locale;
  return {
    range: (a: string | null, b: string | null) => (a ? `${hm(a)}${b ? `–${hm(b)}` : ''} ${zone}` : ''),
    month: (d: string) => userDateTimeFormat(loc, { month: 'short', timeZone: f.timeZone }).format(new Date(d)).replace('.', '').toUpperCase(),
    day: (d: string) => userDateTimeFormat(loc, { day: '2-digit', timeZone: f.timeZone }).format(new Date(d)),
    short: (d: string) => userDateTimeFormat(loc, { day: 'numeric', month: 'short', timeZone: f.timeZone }).format(new Date(d)),
    long: (d: string) => userDateTimeFormat(loc, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: f.timeZone }).format(new Date(d)).replace(/^(S+),/, '$1'),
    hm,
  };
}

/** The place line: a meeting link shows as its host ("Google Meet" for the common ones). */
export const placeLabel = (place: string | null): string => {
  if (!place) return '';
  try {
    const h = new URL(place).hostname.replace(/^www\./, '');
    return h === 'meet.google.com' ? 'Google Meet' : h === 'zoom.us' || h.endsWith('.zoom.us') ? 'Zoom' : h === 'teams.microsoft.com' ? 'Microsoft Teams' : h;
  } catch { return place; }
};

function NewEvent({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('mktB.events.new');
  const f = useFormat();
  const router = useRouter();
  const [v, setV] = useState({ name: '', kind: 'in_person', starts: null as string | null, ends: null as string | null, closes: null as string | null, place: '', capacity: '', host: '' });
  const create = useMkAction(async () => (await api.post<{ data: { id: string } }>('/records/marketingEvent', {
    name: v.name.trim(), kind: v.kind, status: 'planned', startsAt: v.starts ?? undefined, endsAt: v.ends ?? undefined, registrationClosesAt: v.closes ?? undefined,
    capacity: v.capacity ? Number(v.capacity) : undefined, hostName: v.host || undefined, ...(v.kind === 'online' ? { joinUrl: v.place || undefined } : { location: v.place || undefined }),
  })).data, { onDone: (e) => { onOpenChange(false); router.push(`/${getTenant()}/marketing/events/${e.id}`); } });
  const set = (p: Partial<typeof v>) => setV({ ...v, ...p });
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t('title')} subtitle={t('subtitle')}
      footer={<div className="flex justify-end gap-2 px-6 py-4"><Button variant="ghost" onClick={() => onOpenChange(false)}>{t('cancel')}</Button><Button variant="primary" disabled={!v.name.trim() || create.isPending} onClick={() => create.mutate(undefined)}>{t('create')}</Button></div>}>
      <div className="flex flex-col gap-4 p-6">
        <Field label={t('name')}>{(id) => <Input id={id} autoFocus value={v.name} onChange={(e) => set({ name: e.target.value })} />}</Field>
        <Field label={t('kind')}>{(id) => <Select id={id} value={v.kind} onValueChange={(kind) => set({ kind })} options={[{ value: 'in_person', label: t('inPerson') }, { value: 'online', label: t('webinar') }]} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('starts')}>{(id) => <DateTimePicker id={id} value={v.starts} onValueChange={(starts) => set({ starts })} locale={f.locale} />}</Field>
          <Field label={t('ends')}>{(id) => <DateTimePicker id={id} value={v.ends} onValueChange={(ends) => set({ ends })} locale={f.locale} />}</Field>
        </div>
        <Field label={v.kind === 'online' ? t('joinUrl') : t('location')}>{(id) => <Input id={id} value={v.place} onChange={(e) => set({ place: e.target.value })} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('capacity')}>{(id) => <Input id={id} type="number" min={1} value={v.capacity} onChange={(e) => set({ capacity: e.target.value })} />}</Field>
          <Field label={t('host')}>{(id) => <Input id={id} value={v.host} onChange={(e) => set({ host: e.target.value })} />}</Field>
        </div>
        <Field label={t('closes')} hint={t('closesHint')}>{(id) => <DateTimePicker id={id} value={v.closes} onValueChange={(closes) => set({ closes })} locale={f.locale} />}</Field>
        <p className="m-0 text-[13px] text-slate">{t('formNote')}</p>
      </div>
    </Sheet>
  );
}

export function EventsPage() {
  const t = useTranslations('mktB.events');
  const f = useFormat();
  const tenant = getTenant();
  const times = useEventTimes();
  const q = useMk<Overview>('/marketing/events/overview');
  const [creating, setCreating] = useState(false);
  const up = q.data?.upcoming ?? [];
  const past = q.data?.past ?? [];
  const now = Date.now();
  const footer = (e: EventRow): { text: string; hot: boolean } => {
    if (!e.reminders) return { text: t('card.notSent'), hot: false };
    const days = e.startsAt ? Math.ceil((new Date(e.startsAt).getTime() - now) / 86_400_000) : null;
    if (days !== null && days <= 0) return { text: t('card.today'), hot: true };
    if (days !== null && days <= 7) return { text: t('card.inDays', { count: days }), hot: true };
    return { text: e.nextReminderAt ? t('card.nextReminder', { date: times.short(e.nextReminderAt) }) : t('card.notSent'), hot: false };
  };

  return (
    <RelayPage>
      <MarketingNav current="events" />
      <RelayHeader
        title={t('title')}
        count={q.data ? f.number(up.length + past.length) : undefined}
        subtitle={t('subtitle')}
        actions={
          <>
            <Link href={`/${tenant}/calendar`} className={`${relBtn} no-underline`}><CalendarIcon size={16} aria-hidden />{t('calendar')}</Link>
            <button type="button" className={relPrimary} onClick={() => setCreating(true)}><PlusIcon size={16} aria-hidden />{t('newEvent')}</button>
          </>
        }
      />
      <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{t('upcoming')}</span>
      {q.isLoading ? <Skeleton className="h-40" /> : up.length === 0 ? <p className="m-0 rounded-card bg-surface p-6 text-center text-md text-slate shadow-[0_0_0_1px_var(--k-ring)]">{t('noUpcoming')}</p> : (
        <div className="grid grid-cols-3 gap-4 max-lg:grid-cols-1">
          {up.map((e, i) => {
            const fo = footer(e);
            const pct = e.capacity ? (e.registered / e.capacity) * 100 : 0;
            return (
              <Link key={e.id} href={`/${tenant}/marketing/events/${e.id}`} className="flex min-w-0 flex-col gap-4 rounded-card bg-surface p-5 text-ink no-underline shadow-[0_0_0_1px_var(--k-ring)] outline-none hover:shadow-[0_0_0_1px_var(--k-ring-control)] focus-visible:ring-2 focus-visible:ring-focus">
                <div className="flex gap-4">
                  <span className={cn('flex h-16 w-14 flex-none flex-col items-center justify-center rounded-[10px]', i === 0 ? 'bg-jade text-white' : 'bg-surface-sunken text-ink')}>
                    <span className="text-[12px] font-semibold tracking-[0.06em] opacity-80">{e.startsAt ? times.month(e.startsAt) : '—'}</span>
                    <span className="text-2xl leading-none font-semibold">{e.startsAt ? times.day(e.startsAt) : '—'}</span>
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="text-lg font-semibold">{e.name}</span>
                    <span className="text-[13px] text-slate-strong">{[placeLabel(e.place), e.startsAt ? times.range(e.startsAt, e.endsAt) : ''].filter(Boolean).join(' · ')}</span>
                    <span><span className={chip}>{t(e.kind === 'online' ? 'kind.online' : 'kind.in_person')}</span></span>
                  </span>
                </div>
                <div className="flex flex-col gap-1.5">
                  <div className="flex justify-between gap-3 text-[13px]"><span><b className="font-semibold">{f.number(e.registered)}</b> <span className="text-slate">{e.capacity ? t('card.ofRegistered', { capacity: f.number(e.capacity) }) : t('card.registered')}</span></span><span className="text-slate">{t('card.confirmed', { n: f.number(e.confirmed) })}</span></div>
                  {e.capacity ? <Meter pct={pct} tone="bg-jade" /> : null}
                </div>
                <span className={cn('text-[13px]', fo.hot ? 'font-semibold text-champagne-text' : 'text-slate')}>{fo.text}</span>
              </Link>
            );
          })}
        </div>
      )}
      <section className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
        <div className="flex flex-wrap items-baseline justify-between gap-3"><h2 className="m-0 text-lg font-semibold">{t('past.title')}</h2><span className="text-[13px] text-slate">{t('past.note')}</span></div>
        <Surface className="overflow-x-auto">
          <div style={{ minWidth: 860 }}>
            <HeadRow cols={PAST_COLS}><span>{t('past.event')}</span><span>{t('past.type')}</span><span className="text-right">{t('past.registered')}</span><span className="text-right">{t('past.attended')}</span><span className="text-right">{t('past.showRate')}</span><span className="text-right">{t('past.newLeads')}</span><span className="text-right">{t('past.influenced')}</span></HeadRow>
            {past.length === 0 ? <p className="m-0 px-4 py-6 text-center text-md text-slate">{t('past.empty')}</p> : past.map((e) => (
              <BodyRow key={e.id} cols={PAST_COLS} min={60}>
                <Link href={`/${tenant}/marketing/events/${e.id}`} className="flex min-w-0 flex-col text-ink no-underline hover:underline"><span className="truncate font-semibold">{e.name}</span><span className="truncate text-[12px] text-slate">{[e.startsAt ? times.short(e.startsAt) : null, placeLabel(e.place)].filter(Boolean).join(' · ')}</span></Link>
                <span className={chip}>{t(e.kind === 'online' ? 'kind.online' : 'kind.in_person')}</span>
                <span className="text-right tabular-nums">{f.number(e.registered)}</span>
                <span className="text-right font-semibold tabular-nums">{f.number(e.attended)}</span>
                <span className="text-right tabular-nums">{e.registered ? `${Math.round((e.attended / e.registered) * 100)}%` : '—'}</span>
                <span className="text-right tabular-nums">{f.number(e.newLeads)}</span>
                <span className="text-right font-semibold tabular-nums">{Number(e.influencedMinor) > 0 && e.currencyCode ? compactMoney(e.influencedMinor, e.currencyCode, f.locale) : '—'}</span>
              </BodyRow>
            ))}
          </div>
        </Surface>
      </section>
      <NewEvent open={creating} onOpenChange={setCreating} />
    </RelayPage>
  );
}
