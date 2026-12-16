'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Button, CalendarIcon, cn, CloseIcon, CopyIcon, Dialog, DragHandleIcon, PlusIcon, Select, Skeleton, Switch } from '@kasuwa/ui';
import { BookingsSheet } from './bookings-sheet';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { usePreferences } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { SaveBar, SettingsBlock, SettingsCard, SettingsPage } from '@/features/settings/chrome';
import { capsLabel, ghostBtn, jadeBtn, outlineBtn, PickCard, SplitBody } from '@/features/settings/layouts-portals/lp-ui';
import { Labelled, LabelledSelect, selectCls, ToggleRow, YouInput } from '@/features/settings/you-ui';
import { useAction, useList } from '@/features/email/hooks';

type Rule = { day: number; start: string; end: string };
type Question = { id: string; label: string; required: boolean };
type Page = {
  id: string; slug: string; title: string; description: string | null; duration_minutes: number; buffer_after_minutes: number; min_notice_minutes: number; max_days_ahead: number;
  time_zone: string; is_active: boolean; host_email: string; availability: Rule[]; questions: Question[]; whatsapp_enabled: boolean; bookings_this_month: number;
};

const WEEKDAYS = [1, 2, 3, 4, 5].map((day) => ({ day, start: '09:00', end: '17:00' }));
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const LENGTHS = [15, 20, 30, 45, 60, 90, 120];
const GAPS = [0, 5, 10, 15, 30];
const NOTICE = [0, 60, 120, 240, 720, 1440, 2880];
const AHEAD = [14, 30, 60, 90, 180];
const newQuestionId = () => `q-${Math.random().toString(36).slice(2, 10)}`;
// Mirrors the server: lower-case letters, digits and dashes, starting with a letter or digit.
const SLUG_OK = /^[a-z0-9][a-z0-9-]{1,60}$/;
const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const cleanSlug = (v: string) => v.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').slice(0, 61);
const bookingUrl = (slug: string) => (typeof window === 'undefined' ? '' : `${window.location.origin}/book/${getTenant()}/${slug}`);

/** Next 14 days from this week's Monday, with the page's slots for the chosen day: what the public page offers. */
function Preview({ page, host }: { page: Page; host: string }) {
  const t = useTranslations('settingsLayouts.booking');
  const { weekStartsOn } = usePreferences();
  const days = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() - weekStartsOn + 7) % 7));
    return Array.from({ length: 14 }, (_, i) => new Date(d.getTime() + i * 86_400_000));
  }, [weekStartsOn]);
  const slots = useQuery({
    queryKey: qk(getTenant(), 'booking-preview', page.id, page.duration_minutes, page.min_notice_minutes, page.buffer_after_minutes, JSON.stringify(page.availability)),
    queryFn: async () => (await api.get<{ data: { start: string }[] }>(`/public/booking/${getTenant()}/${page.slug}/slots`, { query: { from: new Date().toISOString(), to: new Date(Date.now() + 15 * 86_400_000).toISOString() } })).data,
    enabled: page.is_active,
    retry: false,
  });
  const key = (d: Date) => userDateTimeFormat('en-CA', { timeZone: page.time_zone, dateStyle: 'short' }).format(d);
  const byDay = new Map<string, string[]>();
  for (const s of slots.data ?? []) {
    const k = key(new Date(s.start));
    byDay.set(k, [...(byDay.get(k) ?? []), s.start]);
  }
  const firstOpen = days.find((d) => byDay.has(key(d)));
  const [picked, setPicked] = useState('');
  const chosen = days.find((d) => key(d) === picked) ?? firstOpen;
  const times = chosen ? (byDay.get(key(chosen)) ?? []).slice(0, 6) : [];
  const fmt = (iso: string) => userDateTimeFormat('en-GB', { timeStyle: 'short', timeZone: page.time_zone }).format(new Date(iso));
  return (
    <div className="flex flex-col gap-3 rounded-card bg-champagne-tint p-4 shadow-[0_0_0_1px_var(--k-ring)]">
      <div className="flex flex-col gap-0.5">
        <span className="text-[14px] font-semibold">{page.title} · {t('minutes', { n: page.duration_minutes })}</span>
        <span className="truncate text-[12px] text-slate">{t('with', { host })}</span>
      </div>
      <div aria-hidden className="grid grid-cols-7 gap-1 text-center text-[11px] text-slate">
        {days.slice(0, 7).map((d) => <span key={d.getTime()}>{userDateTimeFormat(undefined, { weekday: 'narrow' }).format(d)}</span>)}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {days.map((d) => {
          const open = byDay.has(key(d));
          const on = chosen && d.getTime() === chosen.getTime();
          return (
            <button key={d.getTime()} type="button" disabled={!open} aria-label={userDateTimeFormat(undefined, { dateStyle: 'full' }).format(d)} aria-pressed={!!on} onClick={() => setPicked(key(d))}
              className={cn('h-8 rounded-[8px] border-0 text-[12px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'bg-champagne-text text-white' : open ? 'bg-surface text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)]' : 'bg-transparent text-text-disabled')}>
              {d.getDate()}
            </button>
          );
        })}
      </div>
      {!page.is_active ? <p className="m-0 text-[12px] text-slate">{t('previewOff')}</p> : slots.isPending ? <Skeleton className="h-16" /> : times.length ? (
        <>
          <span className="text-[12px] font-semibold">{chosen ? userDateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: page.time_zone }).format(chosen) : ''}</span>
          <div className="grid grid-cols-2 gap-2">
            {times.map((s) => <span key={s} className="flex h-8 items-center justify-center rounded-[8px] bg-surface text-[13px] font-medium text-champagne-text shadow-[inset_0_0_0_1px_var(--k-champagne)] tabular-nums">{fmt(s)}</span>)}
          </div>
        </>
      ) : <p className="m-0 text-[12px] text-slate">{t('noSlots')}</p>}
    </div>
  );
}

function PageEditor({ page, onDeleted }: { page: Page; onDeleted: () => void }) {
  const t = useTranslations('settingsLayouts.booking');
  const tb = useTranslations('w24b.bk');
  const [bookingsOpen, setBookingsOpen] = useState(false);
  const confirm = useConfirm();
  const baseline = useMemo(() => ({
    title: page.title, description: page.description ?? '', duration: page.duration_minutes, gap: page.buffer_after_minutes, notice: page.min_notice_minutes, ahead: page.max_days_ahead, timeZone: page.time_zone,
    questions: page.questions,
    whatsapp: page.whatsapp_enabled,
    days: Object.fromEntries(DAY_ORDER.map((day) => { const r = page.availability.find((x) => x.day === day); return [day, { on: !!r, start: r?.start ?? '09:00', end: r?.end ?? '17:00' }]; })) as Record<number, { on: boolean; start: string; end: string }>,
  }), [page]);
  const [d, setD] = useState(baseline);
  const dirty = JSON.stringify(d) !== JSON.stringify(baseline);
  const set = <K extends keyof typeof d>(k: K, v: (typeof d)[K]) => setD({ ...d, [k]: v });
  const setDay = (day: number, patch: Partial<{ on: boolean; start: string; end: string }>) => setD({ ...d, days: { ...d.days, [day]: { ...d.days[day]!, ...patch } } });
  const badRange = DAY_ORDER.some((day) => d.days[day]!.on && d.days[day]!.start >= d.days[day]!.end);

  const save = useAction(() => {
    // Days the user did not touch keep their stored hours, including any split shifts the single row cannot show.
    const availability = DAY_ORDER.flatMap((day) => {
      const was = baseline.days[day]!;
      const now = d.days[day]!;
      if (JSON.stringify(was) === JSON.stringify(now)) return page.availability.filter((r) => r.day === day);
      return now.on ? [{ day, start: now.start, end: now.end }] : [];
    });
    return api.patch(`/booking-pages/${page.id}`, {
      title: d.title.trim() || page.title, description: d.description, durationMinutes: d.duration, bufferAfterMinutes: d.gap, minNoticeMinutes: d.notice, maxDaysAhead: d.ahead, timeZone: d.timeZone,
      availability, whatsappEnabled: d.whatsapp, questions: d.questions.filter((q) => q.label.trim()).map((q) => ({ ...q, label: q.label.trim() })),
    });
  }, { success: t('saved') });
  const toggle = useAction(() => api.patch(`/booking-pages/${page.id}`, { isActive: !page.is_active }));
  const remove = useAction(() => api.delete(`/booking-pages/${page.id}`), { onDone: onDeleted });

  const link = bookingUrl(page.slug);
  const host = page.host_email;
  const tzs = useMemo(() => { try { return Intl.supportedValuesOf('timeZone'); } catch { return [page.time_zone]; } }, [page.time_zone]);
  const opt = (values: number[], label: (n: number) => string) => values.map((n) => ({ value: String(n), label: label(n) }));
  const withCurrent = (values: number[], cur: number) => (values.includes(cur) ? values : [...values, cur].sort((a, b) => a - b));
  const noticeLabel = (n: number) => (n === 0 ? t('noNotice') : n < 1440 ? t('hoursAhead', { n: n / 60 }) : t('daysAhead', { n: n / 1440 }));
  const changed = [d.title !== baseline.title, d.description !== baseline.description, d.duration !== baseline.duration || d.gap !== baseline.gap || d.notice !== baseline.notice || d.ahead !== baseline.ahead || d.whatsapp !== baseline.whatsapp, JSON.stringify(d.days) !== JSON.stringify(baseline.days) || d.timeZone !== baseline.timeZone, JSON.stringify(d.questions) !== JSON.stringify(baseline.questions)];
  const summary = changed.filter(Boolean).length === 1 ? (changed[0] ? t('chTitle') : changed[1] ? t('chDescription') : changed[2] ? t('chRules') : changed[3] ? t('chHours') : t('chQuestions')) : t('changeCount', { n: changed.filter(Boolean).length });

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="m-0 min-w-0 flex-1 text-[24px] font-semibold tracking-[-0.02em]">{page.title}</h2>
        <button type="button" className={outlineBtn} onClick={() => setBookingsOpen(true)}><CalendarIcon size={16} aria-hidden />{tb('open', { n: page.bookings_this_month })}</button>
      </div>
      <BookingsSheet page={bookingsOpen ? { id: page.id, title: page.title, time_zone: page.time_zone } : null} onClose={() => setBookingsOpen(false)} />
      <SettingsCard>
        <SettingsBlock title={t('when')} description={t('whenHelp', { tz: d.timeZone })}>
          <div className="flex flex-col">
            {DAY_ORDER.map((day) => {
              const v = d.days[day]!;
              return (
                <div key={day} className="flex min-h-14 items-center gap-4 border-t border-divider first:border-t-0">
                  <span className="w-12 text-[14px] font-medium">{t(`day.${day}`)}</span>
                  <Switch checked={v.on} onCheckedChange={(on) => setDay(day, { on })} aria-label={t(`dayFull.${day}`)} />
                  {v.on ? (
                    <span className="flex items-center gap-2 text-[14px] tabular-nums">
                      <input type="time" aria-label={t('from', { day: t(`dayFull.${day}`) })} value={v.start} onChange={(e) => setDay(day, { start: e.target.value })} className="h-9 rounded-[8px] bg-surface px-2 text-[14px] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_2px_var(--k-focus)]" />–
                      <input type="time" aria-label={t('to', { day: t(`dayFull.${day}`) })} value={v.end} onChange={(e) => setDay(day, { end: e.target.value })} aria-invalid={v.start >= v.end} className="h-9 rounded-[8px] bg-surface px-2 text-[14px] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_2px_var(--k-focus)] aria-[invalid=true]:shadow-[inset_0_0_0_1px_var(--k-danger)]" />
                    </span>
                  ) : <span className="text-[14px] text-slate">{t('unavailable')}</span>}
                </div>
              );
            })}
          </div>
          {badRange ? <p role="alert" className="m-0 text-[12px] text-status-critical-text">{t('badRange')}</p> : null}
          <Labelled label={t('timeZone')}>{() => <Select className={selectCls} value={d.timeZone} options={tzs.map((z) => ({ value: z, label: z }))} onValueChange={(v) => set('timeZone', v)} />}</Labelled>
        </SettingsBlock>
        <SettingsBlock title={t('rules')}>
          <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            <LabelledSelect label={t('length')} value={String(d.duration)} options={opt(withCurrent(LENGTHS, d.duration), (n) => t('minutes', { n }))} onValueChange={(v) => set('duration', Number(v))} />
            <LabelledSelect label={t('gapAfter')} value={String(d.gap)} options={opt(withCurrent(GAPS, d.gap), (n) => t('minutes', { n }))} onValueChange={(v) => set('gap', Number(v))} />
            <LabelledSelect label={t('bookAtLeast')} value={String(d.notice)} options={opt(withCurrent(NOTICE, d.notice), noticeLabel)} onValueChange={(v) => set('notice', Number(v))} />
            <LabelledSelect label={t('bookUpTo')} value={String(d.ahead)} options={opt(withCurrent(AHEAD, d.ahead), (n) => t('daysOut', { n }))} onValueChange={(v) => set('ahead', Number(v))} />
          </div>
          <ToggleRow title={t('checkCalendar', { host })} hint={t('alwaysOn')} checked onChange={() => undefined} disabled />
        </SettingsBlock>
        <SettingsBlock title={t('questions')} description={t('questionsHelp')}>
          <div className="flex flex-col gap-2">
            {[{ label: t('qName'), to: t('toName') }, { label: t('qEmail'), to: t('toEmail') }].map((q) => (
              <div key={q.label} className="flex h-9 items-center gap-2 rounded-[8px] bg-surface-sunken px-3 text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring)]">
                <span className="flex-1">{q.label} <span className="text-status-critical-text">*</span></span><span className="text-[12px] text-slate">{q.to}</span>
              </div>
            ))}
            {d.questions.map((q, i) => (
              <div key={q.id} className="flex items-center gap-2 rounded-[8px] bg-surface px-3 py-1 shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
                <DragHandleIcon size={14} className="text-text-disabled" aria-hidden />
                <input aria-label={t('questionLabel', { n: i + 1 })} value={q.label} onChange={(e) => set('questions', d.questions.map((x) => (x.id === q.id ? { ...x, label: e.target.value } : x)))} placeholder={t('questionPlaceholder')} className="h-8 min-w-0 flex-1 bg-transparent text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate" />
                <label className="flex items-center gap-2 text-[12px] text-slate"><Switch checked={q.required} onCheckedChange={(v) => set('questions', d.questions.map((x) => (x.id === q.id ? { ...x, required: v } : x)))} aria-label={t('requiredQ', { n: i + 1 })} />{t('required')}</label>
                <span className="text-[12px] text-slate">{t('toNotes')}</span>
                <button type="button" aria-label={t('removeQuestion', { n: i + 1 })} onClick={() => set('questions', d.questions.filter((x) => x.id !== q.id))} className="flex border-0 bg-transparent p-0 text-slate outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-focus"><CloseIcon size={14} aria-hidden /></button>
              </div>
            ))}
            {d.questions.length < 12 ? <button type="button" className={cn(ghostBtn, 'self-start')} onClick={() => set('questions', [...d.questions, { id: newQuestionId(), label: '', required: false }])}><PlusIcon size={14} aria-hidden />{t('addQuestion')}</button> : null}
          </div>
        </SettingsBlock>
        <SettingsBlock title={t('afterBooking')}>
          <ToggleRow title={t('confirmEmail')} hint={t('alwaysOn')} checked onChange={() => undefined} disabled />
          <ToggleRow title={t('addContact', { host })} hint={t('alwaysOn')} checked onChange={() => undefined} disabled />
          <ToggleRow title={t('whatsapp')} hint={t('whatsappHint')} checked={d.whatsapp} onChange={(v) => set('whatsapp', v)} />
        </SettingsBlock>
        <SettingsBlock title={t('pageDetails')}>
          <Labelled label={t('titleField')}>{(id) => <YouInput id={id} value={d.title} onChange={(e) => set('title', e.target.value)} />}</Labelled>
          <Labelled label={t('descriptionField')}>{(id) => <YouInput id={id} value={d.description} onChange={(e) => set('description', e.target.value)} />}</Labelled>
          <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            <Labelled label={t('host')}>{(id) => <YouInput id={id} value={host} readOnly />}</Labelled>
            <Labelled label={t('address')}>{(id) => <YouInput id={id} value={link} readOnly className="!font-mono" />}</Labelled>
          </div>
          <ToggleRow title={t('active')} hint={t('activeHint')} checked={page.is_active} onChange={() => toggle.mutate(undefined)} />
        </SettingsBlock>
        <SettingsBlock title={t('deleteTitle')} description={t('deleteHelp')} danger>
          <div><Button variant="danger" loading={remove.isPending} onClick={async () => { if (await confirm({ title: t('deleteConfirm', { name: page.title }), danger: true, confirmLabel: t('delete') })) remove.mutate(undefined); }}>{t('delete')}</Button></div>
        </SettingsBlock>
      </SettingsCard>
      <SaveBar dirty={dirty && !badRange} saving={save.isPending} summary={summary} onSave={() => save.mutate(undefined)} onDiscard={() => setD(baseline)} />
    </div>
  );
}

/** Settings > Booking pages: the public scheduling links, one editor per page with a live preview of what bookers see. */
export function BookingAdminPage() {
  const t = useTranslations('settingsLayouts.booking');
  const pages = useList<Page>('/booking-pages');
  const [selected, setSelected] = useState('');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ slug: '', title: '', hostEmail: '', duration: '30' });
  const create = useAction<void, { data: { id: string } }>(
    () => api.post('/booking-pages', { slug: f.slug, title: f.title, hostEmail: f.hostEmail, durationMinutes: Number(f.duration), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, availability: WEEKDAYS }),
    { success: t('created'), onDone: (r) => { setSelected(r.data.id); setOpen(false); setF({ slug: '', title: '', hostEmail: '', duration: '30' }); } },
  );
  const list = pages.data ?? [];
  const current = list.find((p) => p.id === selected) ?? list[0];
  const newBtn = <button type="button" className={ghostBtn} onClick={() => setOpen(true)}><PlusIcon size={16} aria-hidden />{t('newPage')}</button>;
  const copy = async (text: string, done: string) => {
    try { await navigator.clipboard.writeText(text); notify.success(done); } catch { notify.error(new Error(t('copyFailed'))); }
  };

  return (
    <SettingsPage
      title={t('title')}
      description={t('description')}
      wide
      actions={<button type="button" className={jadeBtn} onClick={() => setOpen(true)}><PlusIcon size={16} aria-hidden />{t('newPage')}</button>}
    >
      {pages.isPending ? <Skeleton className="h-64 w-full" /> : !list.length ? (
        <div className="flex flex-col items-start gap-3 rounded-card bg-surface p-6 shadow-[0_0_0_1px_var(--k-ring)]"><p className="m-0 text-[14px] text-slate">{t('empty')}</p>{newBtn}</div>
      ) : (
        <SplitBody
          listWidth={280}
          list={
            <>
              {list.map((p) => (
                <PickCard key={p.id} selected={p.id === current?.id} onSelect={() => setSelected(p.id)} label={p.title}>
                  <span className="flex flex-col gap-0.5">
                    <span className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{p.title}</span>{!p.is_active ? <span className="text-[12px] font-medium text-slate">{t('off')}</span> : null}</span>
                    <span className="truncate text-[12px] text-slate">{t('minutes', { n: p.duration_minutes })} · {p.host_email}</span>
                    <span className="truncate font-mono text-[12px] text-slate">/book/{getTenant()}/{p.slug}</span>
                    <span className="text-[12px] tabular-nums text-slate">{t('thisMonth', { n: p.bookings_this_month })}</span>
                  </span>
                </PickCard>
              ))}
              <div className="self-center">{newBtn}</div>
              {current ? (
                <>
                  <span className={cn(capsLabel, 'mt-2')}>{t('bookersSee')}</span>
                  <Preview page={current} host={current.host_email} />
                  <div className="flex gap-2">
                    <button type="button" className={outlineBtn} onClick={() => void copy(bookingUrl(current.slug), t('linkCopied'))}><CopyIcon size={14} aria-hidden />{t('copyLink')}</button>
                    <button type="button" className={ghostBtn} onClick={() => void copy(`<iframe src="${bookingUrl(current.slug)}" title="${current.title.replace(/"/g, '')}" width="100%" height="720" style="border:0"></iframe>`, t('embedCopied'))}>{'</>'} {t('embed')}</button>
                  </div>
                </>
              ) : null}
            </>
          }
        >
          {current ? <PageEditor key={`${current.id}:${JSON.stringify(current)}`} page={current} onDeleted={() => setSelected('')} /> : null}
        </SplitBody>
      )}
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('newPage')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>{t('cancel')}</Button>
            <Button variant="primary" loading={create.isPending} disabled={!f.title.trim() || !SLUG_OK.test(f.slug) || !EMAIL_OK.test(f.hostEmail.trim())} onClick={() => create.mutate(undefined)}>{t('create')}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Labelled label={t('titleField')}>{(id) => <YouInput id={id} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />}</Labelled>
          <Labelled label={t('slug')}>{(id) => <YouInput id={id} value={f.slug} onChange={(e) => setF({ ...f, slug: cleanSlug(e.target.value) })} />}</Labelled>
          <Labelled label={t('host')}>{(id) => <YouInput id={id} type="email" value={f.hostEmail} onChange={(e) => setF({ ...f, hostEmail: e.target.value })} />}</Labelled>
          <LabelledSelect label={t('length')} value={f.duration} options={LENGTHS.map((n) => ({ value: String(n), label: t('minutes', { n }) }))} onValueChange={(v) => setF({ ...f, duration: v })} />
          <p className="m-0 text-[12px] text-slate">{t('defaultHours')}</p>
        </div>
      </Dialog>
    </SettingsPage>
  );
}
