'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, CheckIcon, ConversationsIcon, DateTimePicker, DownloadIcon, EmailIcon, Field, Input, PaperPlaneIcon, Select, Sheet, SmsIcon, Skeleton, TasksIcon, TrashIcon, cn } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { MarketingNav } from './marketing-nav';
import { useMk, useMkAction } from './hooks';
import { placeLabel, useEventTimes } from './events-page';
import { compactMoney } from './mkt-b-ui';
import { AttendanceCard, CancelRegistrationMenu, CloseOutEventButton } from './event-closeout';
import { useEventCloseout } from './use-event-closeout';
import { BodyRow, Crumbs, FilterChip, HeadRow, Pill, RelayPage, SearchBox, StatCards, Surface, relBtn, relPrimary, type PillTone } from '@/features/relay/relay-ui';

type Reminder = { id: string; title: string; channel: 'whatsapp' | 'sms' | 'email'; audience: string; trigger: string; sendAt: string | null; sentCount: number; readCount: number; skippedCount?: number; status: string };
type CostLine = { id: string; label: string; note: string | null; amountMinor: string; currency: string };
type Costs = { lines: CostLine[]; totalMinor: string; currencyCode: string };
type Template = { name: string; language: string; status: string };
type Detail = {
  event: { id: string; name: string; kind: string; status: string; startsAt: string | null; endsAt: string | null; place: string | null; capacity: number | null; host: string | null; closesAt: string | null };
  totals: { registered: number; confirmed: number; waitlist: number; total: number; pipelineMinor: string; pipelineAccounts: number; currencyCode: string | null };
  reminders: Reminder[]; sources: { label: string; n: number }[];
};
type Attendee = { id: string; personId: string | null; name: string; jobTitle: string | null; company: string | null; channel: string | null; status: string; email: string; leadScore: number | null; deal: { name: string; stage: string; amount: { amountMinor?: string; currencyCode?: string } | null } | null };

const COLS = 'minmax(0,1.4fr) minmax(0,1fr) 140px 168px 112px 120px';
const STATUS_TONE: Record<string, PillTone> = { confirmed: 'jade', attended: 'jade', registered: 'neutral', no_show: 'champagne', declined: 'critical', cancelled: 'critical' };
const EVENT_TONE: Record<string, PillTone> = { open: 'jade', planned: 'neutral', closed: 'champagne', completed: 'neutral', cancelled: 'critical' };
const CHANNEL_ICON = { whatsapp: ConversationsIcon, sms: SmsIcon, email: EmailIcon } as const;

function ChannelLabel({ channel }: { channel: string | null }) {
  const t = useTranslations('mktB.events.channel');
  if (!channel) return <span className="text-[13px] text-slate-strong">—</span>;
  const Icon = CHANNEL_ICON[channel as keyof typeof CHANNEL_ICON];
  return <span title={t(channel)} className="inline-flex items-center gap-1.5 text-[13px] text-slate-strong">{Icon && <Icon size={14} aria-hidden />}{t(channel)}</span>;
}

function ReminderSheet({ eventId, onClose }: { eventId: string; onClose: () => void }) {
  const t = useTranslations('mktB.events.reminders');
  const f = useFormat();
  const [v, setV] = useState({ title: '', channel: 'whatsapp', audience: 'registered', trigger: 'scheduled', sendAt: null as string | null, subject: '', body: '', template: '' });
  const templates = useMk<Template[]>('/channels/templates?channel=WHATSAPP');
  const approved = (templates.data ?? []).filter((x) => x.status === 'APPROVED');
  const add = useMkAction(() => api.post(`/marketing/events/${eventId}/reminders`, {
    title: v.title.trim(), channel: v.channel, audience: v.audience, trigger: v.trigger, sendAt: v.trigger === 'scheduled' ? v.sendAt : null,
    subject: v.channel === 'email' && v.subject.trim() ? v.subject.trim() : null, body: v.body.trim() || null,
    ...(v.channel === 'whatsapp' && v.template ? { templateName: v.template.split('|')[0], templateLanguage: v.template.split('|')[1] } : {}),
  }), { onDone: onClose, success: t('added') });
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={t('addTitle')} subtitle={t('addSubtitle')}
      footer={<div className="flex justify-end gap-2 px-6 py-4"><Button variant="ghost" onClick={onClose}>{t('cancel')}</Button><Button variant="primary" disabled={!v.title.trim() || (v.trigger === 'scheduled' && !v.sendAt) || add.isPending} onClick={() => add.mutate(undefined)}>{t('add')}</Button></div>}>
      <div className="flex flex-col gap-4 p-6">
        <Field label={t('name')}>{(id) => <Input id={id} autoFocus value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />}</Field>
        <Field label={t('channel')}>{(id) => <Select id={id} value={v.channel} onValueChange={(channel) => setV({ ...v, channel })} options={(['whatsapp', 'sms', 'email'] as const).map((c) => ({ value: c, label: t(`channels.${c}`) }))} />}</Field>
        <Field label={t('audience')}>{(id) => <Select id={id} value={v.audience} onValueChange={(audience) => setV({ ...v, audience })} options={(['registered', 'confirmed', 'checked_in'] as const).map((c) => ({ value: c, label: t(`audiences.${c}`) }))} />}</Field>
        <Field label={t('when')}>{(id) => <Select id={id} value={v.trigger} onValueChange={(trigger) => setV({ ...v, trigger })} options={[{ value: 'on_registration', label: t('onRegistration') }, { value: 'scheduled', label: t('scheduled') }]} />}</Field>
        {v.trigger === 'scheduled' && <Field label={t('sendAt')}>{(id) => <DateTimePicker id={id} value={v.sendAt} onValueChange={(sendAt) => setV({ ...v, sendAt })} locale={f.locale} />}</Field>}
        {v.channel === 'whatsapp' && <Field label={t('template')} hint={t('templateHint')}>{(id) => <Select id={id} value={v.template || undefined} placeholder={t('noTemplate')} onValueChange={(template) => setV({ ...v, template })} options={approved.map((x) => ({ value: `${x.name}|${x.language}`, label: `${x.name} · ${x.language}` }))} />}</Field>}
        {v.channel === 'email' && <Field label={t('subject')}>{(id) => <Input id={id} value={v.subject} onChange={(e) => setV({ ...v, subject: e.target.value })} />}</Field>}
        <Field label={t('message')} hint={t('messageHint', { tokens: '{{person.name.firstName|there}}, {{event.name}}, {{event.when}}, {{event.place}}' })}>{(id) => <textarea id={id} rows={4} value={v.body} onChange={(e) => setV({ ...v, body: e.target.value })} className="min-h-[96px] rounded-[10px] bg-surface px-3 py-2.5 text-[14px] leading-[1.55] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_2px_var(--k-jade)]" />}</Field>
      </div>
    </Sheet>
  );
}

/** One cost line on the event: what it was for, a note and the amount (entered in whole currency units, stored in minor units). */
function CostSheet({ eventId, currency, onClose }: { eventId: string; currency: string; onClose: () => void }) {
  const t = useTranslations('mktB.events.cost');
  const [v, setV] = useState({ label: '', note: '', amount: '' });
  const minor = Math.round(Number(v.amount.replace(/,/g, '')) * 100);
  const valid = !!v.label.trim() && Number.isFinite(minor) && minor > 0;
  const add = useMkAction(() => api.post(`/marketing/events/${eventId}/costs`, { label: v.label.trim(), note: v.note.trim() || null, amountMinor: String(minor) }), { onDone: onClose, success: t('added') });
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={t('addTitle')} subtitle={t('addSubtitle')}
      footer={<div className="flex justify-end gap-2 px-6 py-4"><Button variant="ghost" onClick={onClose}>{t('cancel')}</Button><Button variant="primary" disabled={!valid || add.isPending} onClick={() => add.mutate(undefined)}>{t('add2')}</Button></div>}>
      <div className="flex flex-col gap-4 p-6">
        <Field label={t('label')} hint={t('labelHint')}>{(id) => <Input id={id} autoFocus value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} />}</Field>
        <Field label={t('amount', { currency })}>{(id) => <Input id={id} inputMode="decimal" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value.replace(/[^\d.,]/g, '') })} />}</Field>
        <Field label={t('note')}>{(id) => <Input id={id} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />}</Field>
      </div>
    </Sheet>
  );
}

export function EventPage({ id }: { id: string }) {
  const t = useTranslations('mktB.events');
  const f = useFormat();
  const tenant = getTenant();
  const times = useEventTimes();
  const detail = useMk<Detail>(`/marketing/events/${id}/detail`);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [deal, setDeal] = useState('');
  const [checkIn, setCheckIn] = useState(false);
  const [editRem, setEditRem] = useState(false);
  const [addRem, setAddRem] = useState(false);
  const [editCost, setEditCost] = useState(false);
  const [addCost, setAddCost] = useState(false);
  const costs = useMk<Costs>(`/marketing/events/${id}/costs`);
  const delCost = useMkAction((cid: string) => api.delete(`/marketing/events/${id}/costs/${cid}`));
  const att = useMk<Attendee[]>(`/marketing/events/${id}/attendees?${new URLSearchParams({ ...(search ? { search } : {}), ...(status ? { status } : {}), ...(deal ? { openDeal: deal } : {}) })}`);
  const closeout = useEventCloseout(id);
  const cancelledIds = closeout.data?.cancelledIds ?? [];
  const door = useMkAction((rid: string) => api.post(`/marketing/registrations/${rid}/check-in`), { success: t('checkedIn') });
  const delRem = useMkAction((rid: string) => api.delete(`/marketing/event-reminders/${rid}`));
  const d = detail.data;
  if (detail.isLoading || !d) return <RelayPage><MarketingNav current="events" /><Skeleton className="h-64" /></RelayPage>;
  const e = d.event;
  const tot = d.totals;
  const left = e.capacity ? Math.max(0, e.capacity - tot.registered) : null;
  const sub = [e.startsAt ? `${times.long(e.startsAt)} · ${times.range(e.startsAt, e.endsAt)}` : null, e.place ? (e.kind === 'online' ? placeLabel(e.place) : e.place) : null, e.host ? t('hostedBy', { host: e.host }) : null].filter(Boolean).join(' · ');
  const money = (a: Attendee['deal']) => (a?.amount?.amountMinor && a.amount.currencyCode ? compactMoney(a.amount.amountMinor, a.amount.currencyCode, f.locale) : '');
  const stage = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
  const rows = (att.data ?? []).map((r) => (cancelledIds.includes(r.id) ? { ...r, status: 'cancelled' } : r));
  const totalSrc = d.sources.reduce((n, s) => n + s.n, 0);
  const maxSrc = Math.max(1, ...d.sources.map((s) => s.n));
  const exportCsv = () => {
    const head = ['Name', 'Email', 'Company', 'Status', 'Registered via', 'Lead score'];
    const body = rows.map((r) => [r.name, r.email, r.company ?? '', t(`status.${r.status}`), r.channel ?? '', r.leadScore ?? '']);
    const csv = [head, ...body].map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `${e.name}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const remSub = (r: Reminder): string => {
    const when = r.trigger === 'on_registration' ? t('reminders.onRegistration') : r.sendAt ? `${times.long(r.sendAt).replace(/ \d{4}$/, '')}, ${times.hm(r.sendAt)}` : '';
    if (r.status === 'sent') return [when, t('reminders.sent', { n: f.number(r.sentCount) }), r.skippedCount ? t('reminders.skipped', { n: f.number(r.skippedCount) }) : null, r.sentCount ? t('reminders.read', { pct: Math.round((r.readCount / r.sentCount) * 100) }) : null].filter(Boolean).join(' · ');
    const who = r.audience === 'checked_in' ? t('reminders.onlyCheckedIn') : t('reminders.people', { n: f.number(r.audience === 'confirmed' ? tot.confirmed : tot.registered) });
    return `${when} · ${r.audience === 'checked_in' ? who : `${t('reminders.scheduledLabel')} · ${who}`}`;
  };

  return (
    <RelayPage>
      <MarketingNav current="events" />
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-1.5">
          <Crumbs items={[{ label: t('crumb.marketing'), href: `/${tenant}/marketing/events` }, { label: t('crumb.events'), href: `/${tenant}/marketing/events` }, e.name]} />
          <div className="flex flex-wrap items-center gap-3"><h1 className="m-0 text-2xl leading-[1.25] font-semibold tracking-[-0.02em]">{e.name}</h1><Pill tone={EVENT_TONE[closeout.data?.closedOut ? 'completed' : e.status] ?? 'neutral'}>{t(`eventStatus.${closeout.data?.closedOut ? 'completed' : e.status}`)}</Pill></div>
          <span className="text-md text-slate tabular-nums">{sub}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CloseOutEventButton eventId={id} status={e.status} />
          <button type="button" aria-pressed={checkIn} className={cn(relBtn, checkIn && 'bg-jade-tint font-semibold text-jade-text')} onClick={() => setCheckIn(!checkIn)}><TasksIcon size={16} aria-hidden />{t('checkInMode')}</button>
          <Link href={`/${tenant}/marketing/broadcasts/new?event=${id}&status=${tot.confirmed > 0 ? 'confirmed' : 'registered'}`} className={`${relPrimary} no-underline`}><PaperPlaneIcon size={16} aria-hidden />{t('message')}</Link>
        </div>
      </div>
      <StatCards
        items={[
          { key: 'reg', label: t('stat.registered'), value: e.capacity ? `${f.number(tot.registered)} / ${f.number(e.capacity)}` : f.number(tot.registered), sub: [left !== null ? t('stat.seatsLeft', { count: left }) : t('stat.noCap'), e.closesAt ? t('stat.closes', { date: times.short(e.closesAt) }) : null].filter(Boolean).join(' · ') },
          { key: 'conf', label: t('stat.confirmed'), value: f.number(tot.confirmed), sub: t('stat.confirmedSub', { pct: tot.registered ? Math.round((tot.confirmed / tot.registered) * 100) : 0 }) },
          { key: 'wait', label: t('stat.waitlist'), value: f.number(tot.waitlist), sub: e.capacity ? t('stat.waitlistSub', { capacity: f.number(e.capacity) }) : t('stat.noCap') },
          { key: 'pipe', label: t('stat.pipeline'), value: Number(tot.pipelineMinor) > 0 && tot.currencyCode ? compactMoney(tot.pipelineMinor, tot.currencyCode, f.locale) : '—', sub: t('stat.pipelineSub', { count: tot.pipelineAccounts }) },
        ]}
      />
      <div className="grid grid-cols-[minmax(0,1fr)_360px] items-start gap-5 max-lg:grid-cols-1">
        <section className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
          <div className="flex items-baseline justify-between gap-3"><h2 className="m-0 text-lg font-semibold">{t('attendees.title')}</h2><button type="button" className={cn(relBtn, 'h-8 border-0 bg-transparent text-slate-strong')} onClick={exportCsv}><DownloadIcon size={16} aria-hidden />{t('attendees.export')}</button></div>
          <div className="flex flex-wrap items-center gap-2">
            <SearchBox value={search} onChange={setSearch} placeholder={t('attendees.search', { count: tot.total - tot.waitlist })} className="w-[240px]" />
            <FilterChip label={t('attendees.status')} value={status} onChange={setStatus} anyLabel={t('attendees.anyStatus')} options={['registered', 'confirmed', 'attended', 'no_show', 'declined', 'cancelled'].map((s) => ({ value: s, label: t(`status.${s}`) }))} />
            <FilterChip label={t('attendees.deal')} value={deal} onChange={setDeal} prefix={false} anyLabel={t('attendees.anyDeal')} options={[{ value: 'yes', label: t('attendees.withDeal') }, { value: 'no', label: t('attendees.noDeal') }]} />
          </div>
          <Surface className="overflow-x-auto">
            <div style={{ minWidth: 760 }}>
              <HeadRow cols={COLS}><span>{t('attendees.person')}</span><span>{t('attendees.company')}</span><span>{t('attendees.via')}</span><span>{t('attendees.statusCol')}</span><span className="text-right">{t('attendees.score')}</span><span>{t('attendees.openDeal')}</span></HeadRow>
              {att.isLoading ? <div className="p-4"><Skeleton className="h-16" /></div> : rows.length === 0 ? <p className="m-0 px-4 py-8 text-center text-md text-slate">{t('attendees.empty')}</p> : rows.map((r) => (
                <BodyRow key={r.id} cols={COLS} min={56}>
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span aria-hidden className="inline-flex size-7 flex-none items-center justify-center rounded-full bg-divider text-[12px] font-semibold text-slate-strong">{r.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0]!.toUpperCase()).join('')}</span>
                    <span className="flex min-w-0 flex-col"><span className="truncate text-[14px] font-medium">{r.name}</span>{r.jobTitle && <span className="truncate text-[12px] text-slate">{r.jobTitle}</span>}</span>
                  </span>
                  <span className="truncate text-[13px] text-slate-strong">{r.company ?? '—'}</span>
                  <ChannelLabel channel={r.channel} />
                  <span className="flex items-center gap-1.5">{checkIn && (r.status === 'registered' || r.status === 'confirmed') ? <button type="button" className="inline-flex h-6 items-center gap-1 rounded-full border-0 bg-jade px-2 text-[12px] font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-focus" onClick={() => door.mutate(r.id)}><CheckIcon size={12} aria-hidden />{t('attendees.checkIn')}</button> : <><Pill tone={STATUS_TONE[r.status] ?? 'neutral'}>{t(`status.${r.status}`)}</Pill>{(r.status === 'registered' || r.status === 'confirmed') && <CancelRegistrationMenu eventId={id} registrationId={r.id} name={r.name} />}</>}</span>
                  <span className="text-right tabular-nums">{r.leadScore ?? '—'}</span>
                  <span className="truncate text-[13px] text-slate-strong">{r.deal ? [money(r.deal), stage(r.deal.stage)].filter(Boolean).join(' · ') : '—'}</span>
                </BodyRow>
              ))}
            </div>
          </Surface>
        </section>
        <div className="flex min-w-0 flex-col gap-5">
          <AttendanceCard eventId={id} />
          <section className="flex min-w-0 flex-col rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
            <div className="flex items-baseline justify-between gap-3 pb-3"><h2 className="m-0 text-lg font-semibold">{t('reminders.title')}</h2><button type="button" onClick={() => setEditRem(!editRem)} className="border-0 bg-transparent p-0 text-[13px] text-slate outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-focus">{editRem ? t('reminders.done') : t('reminders.edit')}</button></div>
            {d.reminders.length === 0 && <p className="m-0 border-t border-divider py-3 text-[13px] text-slate">{t('reminders.empty')}</p>}
            {d.reminders.map((r) => {
              const Icon = CHANNEL_ICON[r.channel];
              return (
                <div key={r.id} className="flex gap-3 border-t border-divider py-3">
                  <span className={cn('flex size-6 flex-none items-center justify-center rounded-full', r.status === 'sent' ? 'bg-jade text-white' : 'shadow-[inset_0_0_0_1.5px_var(--k-ring-control)]')}>{r.status === 'sent' && <CheckIcon size={14} aria-hidden />}</span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5"><span className="text-[14px] font-medium">{r.title}</span><span className="text-[12px] text-slate">{remSub(r)}</span></span>
                  {editRem ? <button type="button" aria-label={t('reminders.remove')} title={t('reminders.remove')} onClick={() => delRem.mutate(r.id)} className="flex size-7 flex-none items-center justify-center rounded-[10px] border-0 bg-transparent text-slate-strong outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus"><TrashIcon size={16} aria-hidden /></button> : <span title={t(`channel.${r.channel}`)} className="inline-flex flex-none items-start gap-1.5 text-[13px] text-slate-strong"><Icon size={14} className="mt-0.5" aria-hidden />{t(`channel.${r.channel}`)}</span>}
                </div>
              );
            })}
            {editRem && <div className="border-t border-divider pt-3"><button type="button" className={relBtn} onClick={() => setAddRem(true)}>{t('reminders.add')}</button></div>}
          </section>
          <section aria-label={t('cost.title')} className="flex min-w-0 flex-col rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
            <div className="flex items-baseline justify-between gap-3 pb-3"><h2 className="m-0 text-lg font-semibold">{t('cost.title')}</h2><button type="button" onClick={() => setEditCost(!editCost)} className="border-0 bg-transparent p-0 text-[13px] text-slate outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-focus">{editCost ? t('cost.done') : t('cost.edit')}</button></div>
            {(costs.data?.lines.length ?? 0) === 0 && <p className="m-0 border-t border-divider py-3 text-[13px] text-slate">{t('cost.empty')}</p>}
            {costs.data?.lines.map((c) => (
              <div key={c.id} className="flex gap-3 border-t border-divider py-3">
                <span className="flex min-w-0 flex-1 flex-col gap-0.5"><span className="text-[14px] font-medium">{c.label}</span>{c.note && <span className="text-[12px] text-slate">{c.note}</span>}</span>
                <span className="text-[14px] font-semibold tabular-nums">{f.money({ amountMinor: c.amountMinor, currencyCode: c.currency })}</span>
                {editCost && <button type="button" aria-label={t('cost.remove')} title={t('cost.remove')} onClick={() => delCost.mutate(c.id)} className="flex size-7 flex-none items-center justify-center rounded-[10px] border-0 bg-transparent text-slate-strong outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus"><TrashIcon size={16} aria-hidden /></button>}
              </div>
            ))}
            {costs.data && costs.data.lines.length > 0 && <div className="flex justify-between gap-3 border-t border-divider pt-3 text-[14px]"><span className="text-slate-strong">{t('cost.total')}</span><b className="font-semibold tabular-nums">{f.money({ amountMinor: costs.data.totalMinor, currencyCode: costs.data.currencyCode })}</b></div>}
            <div className="border-t border-divider pt-3"><button type="button" className={relBtn} onClick={() => setAddCost(true)}>{t('cost.add')}</button></div>
            <p className="m-0 pt-2 text-[12px] leading-normal text-slate">{t('cost.footnote')}</p>
          </section>
          <section className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
            <h2 className="m-0 text-lg font-semibold">{t('sources.title')}</h2>
            {d.sources.length === 0 && <p className="m-0 text-[13px] text-slate">{t('sources.empty')}</p>}
            {d.sources.map((s) => (
              <div key={s.label} className="flex flex-col gap-1">
                <span className="flex justify-between gap-3 text-[13px]"><span className="text-slate-strong">{s.label === 'Direct' ? t('sources.direct') : s.label}</span><span className="font-semibold tabular-nums">{f.number(s.n)}<span className="font-normal text-slate"> · {totalSrc ? Math.round((s.n / totalSrc) * 100) : 0}%</span></span></span>
                <span className="block h-2 overflow-hidden rounded-[3px] bg-divider"><span className="block h-full rounded-[3px] bg-div-5" style={{ width: `${(s.n / maxSrc) * 100}%` }} /></span>
              </div>
            ))}
          </section>
        </div>
      </div>
      {addRem && <ReminderSheet eventId={id} onClose={() => setAddRem(false)} />}
      {addCost && <CostSheet eventId={id} currency={costs.data?.currencyCode ?? ''} onClose={() => setAddCost(false)} />}
    </RelayPage>
  );
}
