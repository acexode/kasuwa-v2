'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useQuery } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Banner, CheckIcon, ChevronDownIcon, DatePicker, Select, Skeleton, Switch, WarningIcon, cn, initials } from '@kasuwa/ui';
import { useConfirm } from '@/shell/confirm';
import { ApiError, api, getTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { MarketingNav } from './marketing-nav';
import { useMk, useMkAction, useRecords, type IntegrationStatus } from './hooks';
import { Crumbs, Pill, RelayPage, Seg, relBtn, relPrimary } from '@/features/relay/relay-ui';
import { eyebrow } from '@/features/relay/detail-ui';
import { TestSendButton } from './test-send-button';
import { emailCampaignUrl } from '@/features/campaigns/urls';

type Channel = 'whatsapp' | 'sms' | 'email';
type EventAud = { eventId: string; status: 'registered' | 'confirmed' | 'checked_in' | 'no_show' };
const EVENT_STATUSES = ['registered', 'confirmed', 'checked_in', 'no_show'] as const;
type Template = { id: string; name: string; language: string; category: string; status: string; components: { type: string; text?: string; buttons?: { text: string }[] }[] };
type Schedule = { mode: 'now' | 'at'; holdQuietHours: boolean; perMinute: number };
type Detail = { id: string; name: string; channel: Channel; status: string; template: { name?: string; language?: string; params?: string[]; body?: string; subject?: string; fromEmail?: string }; schedule: Schedule; scheduledAt: string | null; segmentId: string | null; segmentName: string | null; bestTime?: boolean; eventAudience?: EventAud | null; eventName?: string | null };
type Budget = { channel: string; currencyCode: string; budgetMinor: number; spentMinor: number; thisSendMinor: number; leftMinor: number; usedPercent: number; over: boolean };
type Estimate = { recipients: number; inSegment: number; excluded: Record<string, number>; messageParts: number; currencyCode: string; totalMinor: string; breakdown: { callingCode: string; recipients: number; unitMinor: number }[]; fxMissing: boolean; approximate: boolean; frequencyCap?: { enabled: boolean; max: number }; budget?: Budget | null };
type Member = { recordId: string };
type Person = { id: string; name?: { firstName?: string; lastName?: string }; jobTitle?: string | null; city?: string | null };

const STEPS = ['channel', 'message', 'audience', 'schedule', 'review'] as const;
type Step = (typeof STEPS)[number];
const MERGE = [
  { key: 'first', value: '{{person.name.firstName|there}}' },
  { key: 'last', value: '{{person.name.lastName}}' },
  { key: 'full', value: '{{person.name.firstName}} {{person.name.lastName}}' },
  { key: 'job', value: '{{person.jobTitle}}' },
  { key: 'city', value: '{{person.city}}' },
] as const;
/** The same merge syntax the sender uses: `{{person.name.firstName|there}}`, with the text after the bar used when the field is empty. */
export function renderPreview(text: string, person: { first?: string; last?: string; job?: string; city?: string } | null): string {
  const data: Record<string, string | undefined> = { 'person.name.firstName': person?.first, 'person.name.lastName': person?.last, 'person.jobTitle': person?.job, 'person.city': person?.city };
  return text.replace(/\{\{\s*([\w.]+)\s*(?:\|([^}]*))?\}\}/g, (_m, path: string, fallback?: string) => data[path] || fallback?.trim() || '');
}

/** The email is written as plain text; links are made clickable (so they can be tracked) and line breaks kept. */
export function toHtml(text: string): string {
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return esc.split(/\n{2,}/).map((p) => `<p>${p.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>').replace(/\n/g, '<br>')}</p>`).join('');
}

const card = 'flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]';
const box = 'flex h-10 items-center rounded-[10px] bg-surface px-3 text-[14px] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_2px_var(--k-jade)]';

function Choice({ on, title, sub, onClick, disabled }: { on: boolean; title: string; sub: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" aria-pressed={on} disabled={disabled} onClick={onClick} className={cn('flex min-w-0 flex-1 flex-col items-start gap-1 rounded-[10px] border-0 p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50', on ? 'bg-jade-tint shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'bg-transparent shadow-[inset_0_0_0_1px_var(--k-ring-control)]')}>
      <span className="text-[14px] font-semibold">{title}</span>
      <span className="text-[12px] text-slate">{sub}</span>
    </button>
  );
}

export function BroadcastComposerPage({ id }: { id?: string }) {
  const t = useTranslations('mktA.composer');
  const f = useFormat();
  const confirm = useConfirm();
  const router = useRouter();
  const { state } = useAuth();
  const workspace = state.me?.memberships.find((m) => m.slug === getTenant())?.name ?? '';
  const search = useSearchParams();
  const tenant = getTenant();
  const status = useMk<IntegrationStatus>('/marketing/status');
  const segments = useRecords<{ name: string; objectType: string; memberCount: number }>('segment');
  const templates = useMk<Template[]>('/channels/templates?channel=WHATSAPP');
  const quiet = useMk<{ window: { start: string; end: string; timeZone: string } }>('/consent/quiet-hours');
  const saved = useQuery({ queryKey: qk(tenant, 'marketing', 'broadcast', id ?? 'new'), enabled: !!id, queryFn: async () => (await api.get<{ data: Detail }>(`/marketing/broadcasts/${id}`)).data });

  const [bid, setBid] = useState<string | undefined>(id);
  const [name, setName] = useState('');
  const [channel, setChannel] = useState<Channel>(['sms', 'email'].includes(search.get('channel') ?? '') ? (search.get('channel') as Channel) : 'whatsapp');
  const [emailSubject, setEmailSubject] = useState('');
  const [fromEmail, setFromEmail] = useState('');
  // Starting an email with no sender anywhere (composer, workspace default, deployment address) is answered with a pointer to Settings.
  const [senderMissing, setSenderMissing] = useState(false);
  const mkSettings = useMk<{ defaultFromEmail: string | null }>('/marketing/settings');
  const prefilled = useRef(false);
  const [bestTime, setBestTime] = useState(false);
  // "Message attendees" on an event page opens the composer with the event's people already chosen.
  const [eventAud, setEventAud] = useState<EventAud | null>(search.get('event') ? { eventId: search.get('event')!, status: (EVENT_STATUSES as readonly string[]).includes(search.get('status') ?? '') ? (search.get('status') as EventAud['status']) : 'registered' } : null);
  const [eventName, setEventName] = useState<string | null>(null);
  const [segmentId, setSegmentId] = useState<string | undefined>(search.get('segment') ?? undefined);
  const [tpl, setTpl] = useState<{ name?: string; language?: string; params: string[] }>({ params: [] });
  const [body, setBody] = useState(search.get('optin') ? t('optInText') : '');
  const [mode, setMode] = useState<'now' | 'at'>('now');
  const [date, setDate] = useState<string | null>(null);
  const [time, setTime] = useState('10:00');
  const [hold, setHold] = useState(true);
  const [perMinute, setPerMinute] = useState(200);
  const [step, setStep] = useState<Step>((STEPS as readonly string[]).includes(search.get('step') ?? '') ? (search.get('step') as Step) : 'channel');
  const [loaded, setLoaded] = useState(!id);
  const [est, setEst] = useState<Estimate | null>(null);
  const [previewWho, setPreviewWho] = useState<'a' | 'none' | 'b'>('a');
  const [people, setPeople] = useState<Person[]>([]);
  const [open, setOpen] = useState(true);

  const eventDetail = useMk<{ event: { name: string } }>(eventAud ? `/marketing/events/${eventAud.eventId}/detail` : null);
  useEffect(() => { if (eventDetail.data) setEventName(eventDetail.data.event.name); }, [eventDetail.data]);

  useEffect(() => {
    const d = saved.data;
    if (!d || loaded) return;
    setName(d.name); setChannel(d.channel); setSegmentId(d.segmentId ?? undefined); setTpl({ name: d.template.name, language: d.template.language, params: d.template.params ?? [] }); setBody(d.template.body ?? '');
    setEmailSubject(d.template.subject ?? ''); setFromEmail(d.template.fromEmail ?? ''); setBestTime(!!d.bestTime); setEventAud(d.eventAudience ?? null); setEventName(d.eventName ?? null);
    setMode(d.schedule?.mode ?? 'now'); setHold(d.schedule?.holdQuietHours ?? true); setPerMinute(d.schedule?.perMinute ?? 200);
    if (d.scheduledAt) { const dt = new Date(d.scheduledAt); setDate(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`); setTime(`${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`); }
    if (!search.get('step')) setStep(d.segmentId || d.eventAudience ? 'schedule' : 'channel');
    setLoaded(true);
  }, [saved.data, loaded]);

  const approved = useMemo(() => (templates.data ?? []).filter((x) => x.status === 'APPROVED'), [templates.data]);
  const chosen = (templates.data ?? []).find((x) => x.name === tpl.name && x.language === (tpl.language ?? 'en'));
  const bodyText = channel === 'whatsapp' ? (chosen?.components.find((c) => c.type === 'BODY')?.text ?? '') : body;
  const messageDone = channel === 'whatsapp' ? !!tpl.name : channel === 'email' ? !!emailSubject.trim() && !!body.trim() : !!body.trim();
  const buttons = chosen?.components.find((c) => c.type === 'BUTTONS')?.buttons ?? [];
  const blanks = [...new Set([...bodyText.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  const segment = (segments.data ?? []).find((s) => s.id === segmentId);
  const scheduledAt = mode === 'at' && date ? new Date(`${date}T${time}:00`) : null;
  const ready = (!!segmentId || !!eventAud) && messageDone && (mode === 'now' || !!scheduledAt);
  const title = name.trim() || t('untitled');

  // The From field starts from the workspace's default sender; typing over it (or clearing it) is respected from then on.
  useEffect(() => {
    const d = mkSettings.data?.defaultFromEmail;
    if (prefilled.current || !loaded || !d) return;
    prefilled.current = true;
    if (!fromEmail.trim()) setFromEmail(d);
  }, [mkSettings.data, loaded]);

  const payload = () => ({
    name: name.trim() || title, channel, segmentId: eventAud ? null : segmentId, eventAudience: eventAud, bestTime,
    template: channel === 'whatsapp' ? { name: tpl.name, language: tpl.language ?? 'en', params: blanks.map((b) => tpl.params[b - 1] ?? MERGE[0].value) }
      : channel === 'email' ? { language: 'en', body, subject: emailSubject.trim(), html: toHtml(body), ...(fromEmail.trim() ? { fromEmail: fromEmail.trim() } : {}) }
      : { language: 'en', body },
    schedule: { mode, holdQuietHours: hold, perMinute }, scheduledAt: scheduledAt ? scheduledAt.toISOString() : null,
  });
  // The draft is saved as it is filled in, so the right-hand panel can ask for the real audience and cost.
  const save = useMkAction(async () => {
    if (bid) { await api.patch(`/marketing/broadcasts/${bid}`, payload()); return bid; }
    const r = await api.post<{ data: { id: string } }>('/marketing/broadcasts', payload());
    return r.data.id;
  });
  const key = JSON.stringify([channel, segmentId, eventAud, bestTime, emailSubject, fromEmail, tpl, body, mode, scheduledAt?.toISOString(), hold, perMinute, name]);
  const saveRef = useRef(save.mutateAsync);
  saveRef.current = save.mutateAsync;
  useEffect(() => {
    if (!loaded || !ready || saved.data?.status === 'sent') return;
    const h = setTimeout(async () => {
      try {
        const nid = await saveRef.current(undefined);
        setBid(nid);
        setEst((await api.get<{ data: Estimate }>(`/marketing/broadcasts/${nid}/estimate`)).data);
      } catch { /* the panel keeps its last numbers; the toast already says why */ }
    }, 700);
    return () => clearTimeout(h);
  }, [key, loaded, ready]);

  // Sample contacts for the "as X sees it" preview.
  const members = useMk<Member[]>(segmentId ? `/segments/${segmentId}/members?limit=6` : null);
  useEffect(() => {
    const ids = (members.data ?? []).slice(0, 6).map((m) => m.recordId);
    if (!ids.length) { setPeople([]); return; }
    void Promise.all(ids.map((pid) => api.get<{ data: Person }>(`/records/person/${pid}`).then((r) => r.data).catch(() => null))).then((r) => setPeople(r.filter((x): x is Person => !!x)));
  }, [members.data]);
  const whoOf = (p: Person | undefined) => (p ? { first: p.name?.firstName, last: p.name?.lastName, job: p.jobTitle ?? undefined, city: p.city ?? undefined } : null);
  const person = previewWho === 'none' ? { first: '', last: '' } : whoOf(previewWho === 'b' ? people[1] : people[0]);
  const shownName = previewWho === 'none' ? t('preview.someone') : (previewWho === 'b' ? people[1] : people[0])?.name?.firstName ?? t('preview.someone');

  const rendered = useMemo(() => {
    let text = bodyText;
    for (const b of blanks) text = text.replaceAll(`{{${b}}}`, renderPreview(tpl.params[b - 1] ?? MERGE[0].value, person));
    return channel === 'sms' ? renderPreview(text, person) : text;
  }, [bodyText, tpl.params, person, channel, blanks]);

  const start = useMkAction(async (overBudgetConfirmed: boolean) => {
    const nid = await saveRef.current(undefined);
    try {
      await api.post(`/marketing/broadcasts/${nid}/start`, { ...(scheduledAt ? { at: scheduledAt.toISOString() } : {}), ...(overBudgetConfirmed ? { overBudgetConfirmed } : {}) });
    } catch (e) {
      if (e instanceof ApiError && e.errors.some((x) => x.field === 'template.fromEmail')) { setSenderMissing(true); setStep('message'); }
      throw e;
    }
    return nid;
  }, { success: t('started'), onDone: () => router.push(`/${tenant}/marketing/broadcasts`) });

  const win = quiet.data?.window;
  const quietText = win ? `${win.end}–${win.start}` : '';
  const tz = win?.timeZone === 'Africa/Lagos' ? 'WAT' : (win?.timeZone ?? '');
  const excluded = est ? Object.entries(est.excluded).sort((a, b) => b[1] - a[1]) : [];
  const excludedTotal = excluded.reduce((n, [, c]) => n + c, 0);
  const when = scheduledAt ? scheduledAt.toLocaleString(f.locale === 'en' ? 'en-GB' : f.locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) : t('now');
  const channelLabel = channel === 'whatsapp' ? 'WhatsApp' : channel === 'email' ? 'Email' : 'SMS';
  const budget = est?.budget ?? null;
  const money = (minor: number | string, currencyCode: string) => f.money({ amountMinor: String(Math.round(Number(minor))), currencyCode });
  const monthName = userDateTimeFormat(f.locale, { month: 'long' }).format(new Date());
  const sendClick = async () => {
    if (budget?.over) {
      const over = budget.thisSendMinor + budget.spentMinor - budget.budgetMinor;
      const ok = await confirm({ title: t('before.overTitle'), description: t('before.overBody', { channel: channelLabel, over: money(over, budget.currencyCode), budget: money(budget.budgetMinor, budget.currencyCode) }), confirmLabel: t('before.sendAnyway') });
      if (!ok) return;
      start.mutate(true);
      return;
    }
    start.mutate(false);
  };
  const unit = est?.breakdown[0]?.unitMinor;
  const stepIndex = STEPS.indexOf(step);
  const subs: Record<Step, string> = {
    channel: channelLabel,
    message: channel === 'whatsapp' ? (tpl.name ? `${tpl.name} · ${chosen ? t(`category.${chosen.category}`).toLowerCase() : ''}` : '—') : channel === 'email' ? (emailSubject.trim() || '—') : (body ? t('smsChars', { n: body.length }) : '—'),
    audience: eventAud ? `${eventName ?? t('event.attendees')} · ${t(`event.status.${eventAud.status}`)}${est ? ` · ${f.number(est.recipients)}` : ''}` : segment ? `${segment.name} · ${f.number(est?.recipients ?? segment.memberCount)}` : '—',
    schedule: (mode === 'at' && scheduledAt ? when : t('now')) + (bestTime ? ` · ${t('bestTime')}` : ''),
    review: '',
  };
  const done = (s: Step) => STEPS.indexOf(s) < stepIndex;
  const goto = (s: Step) => setStep(s);
  const next = (label?: string) => <button type="button" className={cn(relBtn, '!h-8 self-end !text-[13px]')} onClick={() => setStep(STEPS[Math.min(stepIndex + 1, STEPS.length - 1)]!)}>{label ?? t('continue')}</button>;

  if (!loaded) return <RelayPage><MarketingNav current="broadcasts" /><Skeleton className="h-64" /></RelayPage>;
  const ro = saved.data?.status === 'sent' || saved.data?.status === 'sending';
  const cardHead = (s: Step, right?: string) => <div className="flex items-baseline justify-between gap-3"><h2 className="m-0 text-lg font-semibold">{`${STEPS.indexOf(s) + 1} · ${t(`step.${s}Title`)}`}</h2><span className="text-[13px] text-slate">{right ?? (done(s) ? t('done') : t('stepOf', { n: STEPS.indexOf(s) + 1, total: 5 }))}</span></div>;
  const collapsed = (s: Step) => (
    <section key={s} className={card}>
      {cardHead(s)}
      <div className="flex items-center justify-between rounded-[10px] p-3 shadow-[inset_0_0_0_1px_var(--k-ring)]">
        <span className="text-[14px]">{subs[s]}</span>
        <button type="button" className={cn(relBtn, '!h-8')} onClick={() => goto(s)}>{t('change')}</button>
      </div>
    </section>
  );

  return (
    <RelayPage>
      <MarketingNav current="broadcasts" />
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-1.5">
          <Crumbs items={[{ label: t('crumb.marketing'), href: `/${tenant}/marketing/broadcasts` }, { label: t('crumb.broadcasts'), href: `/${tenant}/marketing/broadcasts` }, title]} />
          <div className="flex flex-wrap items-center gap-3">
            <input aria-label={t('name')} placeholder={t('namePlaceholder')} value={name} onChange={(e) => setName(e.target.value)} className="m-0 min-w-[8ch] max-w-full flex-[0_1_auto] bg-transparent [field-sizing:content] text-2xl leading-[1.25] font-semibold tracking-[-0.02em] outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-text-disabled" />
            <Pill tone="neutral">{t(`status.${saved.data?.status ?? 'draft'}`)}</Pill>
          </div>
        </div>
        <button type="button" className={relBtn} disabled={(!segmentId && !eventAud) || save.isPending || ro} onClick={() => save.mutate(undefined, { onSuccess: (nid) => { setBid(nid); router.replace(`/${tenant}/marketing/broadcasts/${nid}`); } })}>{t('saveDraft')}</button>
      </div>

      <div className="grid grid-cols-[220px_minmax(0,1fr)_320px_300px] items-start gap-5 max-xl:grid-cols-[220px_minmax(0,1fr)_300px] max-lg:grid-cols-1">
        <section className="flex min-w-0 flex-col gap-2 rounded-card bg-surface p-4 shadow-[0_0_0_1px_var(--k-ring)]">
          <span className={eyebrow + ' !font-semibold'}>{t('steps')}</span>
          {STEPS.map((s, i) => {
            const current = s === step;
            const isDone = i < stepIndex || (!current && s !== 'review' && ready && i < 4);
            return (
              <button key={s} type="button" onClick={() => goto(s)} aria-current={current ? 'step' : undefined} className={cn('flex items-center gap-3 rounded-[0_10px_10px_0] border-0 px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus', current ? 'bg-jade-tint shadow-[inset_2px_0_0_var(--k-jade)]' : 'bg-transparent')}>
                <span className={cn('flex size-6 flex-none items-center justify-center rounded-full text-[12px] font-semibold', isDone && !current ? 'bg-jade text-white' : 'text-slate-strong shadow-[inset_0_0_0_1.5px_var(--k-ring-control)]')}>{isDone && !current ? <CheckIcon size={14} strokeWidth={2.6} aria-hidden /> : i + 1}</span>
                <span className="flex min-w-0 flex-col"><span className={cn('text-[14px]', current ? 'font-semibold' : 'font-medium')}>{t(`step.${s}`)}</span><span className="truncate text-[12px] text-slate">{subs[s]}</span></span>
              </button>
            );
          })}
        </section>

        <div className="flex min-w-0 flex-col gap-5">
          {/* On review the schedule card stays open below, so it is not also shown collapsed. */}
          {STEPS.slice(0, stepIndex).filter((s) => s !== 'review' && !(step === 'review' && s === 'schedule')).map((s) => collapsed(s))}
          {step === 'channel' && (
            <section className={card}>
              {cardHead('channel')}
              <Seg size={32} className="w-full [&>button]:flex-1 [&>button]:justify-center" label={t('step.channelTitle')} value={channel} onChange={(c) => { if (c === 'email' && !id) { router.push(emailCampaignUrl(tenant ?? '', { segment: segmentId, event: eventAud?.eventId, status: eventAud?.status })); return; } setChannel(c); setTpl({ params: [] }); }} options={[{ value: 'whatsapp', label: 'WhatsApp' }, { value: 'sms', label: 'SMS' }, { value: 'email', label: 'Email' }]} />
              <p className="m-0 text-[13px] text-slate">{t(channel === 'whatsapp' ? 'channelNoteWa' : channel === 'email' ? 'channelNoteEmail' : 'channelNoteSms')}</p>
              {channel !== 'email' && status.data && !status.data.channelsConfigured && <p className="m-0 flex items-center gap-2 text-[13px] text-champagne-text"><WarningIcon size={14} aria-hidden />{t('channelsOff')}</p>}
              {next()}
            </section>
          )}
          {step === 'message' && (
            <section className={card}>
              {cardHead('message')}
              {channel === 'whatsapp' ? (
                <>
                  <label className="flex flex-col gap-1"><span className="text-[13px] font-medium">{t('template')}</span>
                    <Select value={tpl.name ? `${tpl.name}|${tpl.language ?? 'en'}` : undefined} placeholder={t('pickTemplate')} onValueChange={(v) => { const [n, l] = v.split('|'); setTpl({ name: n, language: l, params: [] }); }} options={approved.map((x) => ({ value: `${x.name}|${x.language}`, label: `${x.name} · ${x.language} · ${t(`category.${x.category}`)}` }))} />
                  </label>
                  {approved.length === 0 && <p className="m-0 text-[13px] text-champagne-text">{t('noTemplates')}</p>}
                  {chosen && <div className="flex items-center justify-between rounded-[10px] p-3 shadow-[inset_0_0_0_1px_var(--k-ring)]"><span className="flex flex-col gap-0.5"><span className="font-mono text-[13px] font-semibold">{chosen.name}</span><span className="text-[12px] text-slate">{t(`category.${chosen.category}`)} · {chosen.language.toUpperCase()} · {t('approved')}{buttons.length ? ` · ${t('buttons', { count: buttons.length })}` : ''}</span></span></div>}
                  {blanks.length > 0 && (
                    <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
                      {blanks.map((b) => (
                        <label key={b} className="flex flex-col gap-1"><span className="text-[13px] font-medium">{`{{${b}}}`}</span>
                          <Select value={tpl.params[b - 1] ?? MERGE[0].value} searchable={false} onValueChange={(v) => { const ps = [...tpl.params]; ps[b - 1] = v; setTpl({ ...tpl, params: ps }); }} options={MERGE.map((x) => ({ value: x.value, label: t(`merge.${x.key}`) }))} />
                          <span className="text-[12px] text-slate">{(tpl.params[b - 1] ?? MERGE[0].value).includes('|') ? t('fallback', { text: (tpl.params[b - 1] ?? MERGE[0].value).split('|')[1]!.replace('}}', '') }) : t('noFallback')}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </>
              ) : channel === 'email' ? (
                <>
                  <label className="flex flex-col gap-1"><span className="text-[13px] font-medium">{t('emailSubject')}</span><input value={emailSubject} onChange={(e) => setEmailSubject(e.target.value)} className={box} /></label>
                  <label className="flex flex-col gap-1"><span className="text-[13px] font-medium">{t('emailBody')}</span>
                    <textarea rows={8} value={body} onChange={(e) => setBody(e.target.value)} className="min-h-[160px] rounded-[10px] bg-surface px-3 py-2.5 text-[14px] leading-[1.55] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_2px_var(--k-jade)]" />
                    <span className="text-[12px] text-slate">{t('emailHint', { merge: MERGE[0].value })}</span>
                  </label>
                  <label className="flex flex-col gap-1"><span className="text-[13px] font-medium">{t('emailFrom')}</span><input type="email" value={fromEmail} onChange={(e) => { setFromEmail(e.target.value); setSenderMissing(false); }} placeholder="news@yourcompany.com" className={box} /><span className="text-[12px] text-slate">{t('emailFromHint')}</span></label>
                  {senderMissing && !fromEmail.trim() && <Banner tone="warning" title={t('senderMissing')}><Link href={`/${tenant}/settings/marketing`} className="font-medium underline">{t('senderMissingLink')}</Link></Banner>}
                </>
              ) : (
                <label className="flex flex-col gap-1"><span className="text-[13px] font-medium">{t('smsBody')}</span>
                  <textarea rows={5} value={body} onChange={(e) => setBody(e.target.value)} className="min-h-[110px] rounded-[10px] bg-surface px-3 py-2.5 text-[14px] leading-[1.55] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_2px_var(--k-jade)]" />
                  <span className="text-[12px] text-slate">{t('smsHint', { count: body.length })}</span>
                </label>
              )}
              {next()}
            </section>
          )}
          {step === 'audience' && (
            <section className={card}>
              {cardHead('audience')}
              {eventAud ? (
                <>
                  <div className="flex items-center justify-between rounded-[10px] p-3 shadow-[inset_0_0_0_1px_var(--k-ring)]"><span className="flex flex-col"><span className="text-[12px] text-slate">{t('event.label')}</span><span className="text-[14px] font-medium">{eventName ?? t('event.attendees')}</span></span><button type="button" className={cn(relBtn, '!h-8')} onClick={() => setEventAud(null)}>{t('event.useSegment')}</button></div>
                  <label className="flex flex-col gap-1"><span className="text-[13px] font-medium">{t('event.who')}</span>
                    <Select value={eventAud.status} searchable={false} onValueChange={(s) => setEventAud({ ...eventAud, status: s as EventAud['status'] })} options={EVENT_STATUSES.map((s) => ({ value: s, label: t(`event.status.${s}`) }))} />
                  </label>
                </>
              ) : (
              <label className="flex flex-col gap-1"><span className="text-[13px] font-medium">{t('segment')}</span>
                <Select value={segmentId} placeholder={t('pickSegment')} onValueChange={setSegmentId} options={(segments.data ?? []).filter((s) => s.objectType === 'person').map((s) => ({ value: s.id, label: `${s.name} · ${f.number(s.memberCount)}` }))} />
              </label>
              )}
              <p className="m-0 text-[13px] text-slate">{t('audienceNote')}</p>
              {next()}
            </section>
          )}
          {(step === 'schedule' || step === 'review') && (
            <section className={card}>
              {cardHead('schedule', step === 'review' ? t('done') : undefined)}
              <div className="flex gap-2 max-sm:flex-col">
                <Choice on={mode === 'now'} title={t('sendNow')} sub={t('sendNowSub')} onClick={() => setMode('now')} />
                <Choice on={mode === 'at'} title={t('pickTime')} sub={scheduledAt ? `${when} ${tz}` : t('pickTimeSub')} onClick={() => { setMode('at'); if (!date) { const d = new Date(Date.now() + 86_400_000); setDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`); } }} />
                <Choice on={bestTime} title={t('bestTime')} sub={t('bestTimeSub')} onClick={() => setBestTime(!bestTime)} />
              </div>
              {bestTime && <p className="m-0 text-[13px] text-slate">{t('bestTimeNote')}</p>}
              {mode === 'at' && (
                <div className="flex flex-wrap gap-3">
                  <label className="flex w-[220px] flex-col gap-1"><span className="text-[13px] font-medium">{t('date')}</span><DatePicker value={date} onValueChange={setDate} locale={f.locale} weekStartsOn={f.weekStartsOn} placeholder={t('date')} /></label>
                  <label className="flex w-[160px] flex-col gap-1"><span className="text-[13px] font-medium">{t('time')}</span><input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={box} /></label>
                </div>
              )}
              <div className="flex items-center gap-3 text-[14px]"><Switch checked={hold} onCheckedChange={setHold} aria-label={t('holdQuiet', { window: quietText })} /><span className="flex-1">{t('holdQuiet', { window: quietText ? `${quietText} ${tz}` : '—' })}</span></div>
              <div className="flex items-center gap-3 text-[14px]"><Switch checked={perMinute <= 200} onCheckedChange={(on) => setPerMinute(on ? 200 : 1000)} aria-label={t('batches', { n: 200 })} /><span className="flex-1">{t('batches', { n: 200 })}</span></div>
              {step === 'schedule' && next(t('review'))}
            </section>
          )}
        </div>

        <div className="flex flex-col items-center gap-3 max-xl:hidden">
          <span className={eyebrow + ' !font-semibold'}>{t('preview.head', { name: shownName.toUpperCase() })}</span>
          <div className="flex h-[520px] w-[300px] flex-col overflow-hidden rounded-[24px] bg-wa-wallpaper shadow-[0_0_0_8px_var(--k-rail)]">
            <div className="flex h-14 flex-none items-center gap-2 bg-surface-sunken px-3">
              <span className="flex size-8 items-center justify-center rounded-full bg-rail text-[12px] font-bold text-white">{initials(workspace)}</span>
              <span className="flex flex-col"><span className="text-[14px] leading-tight font-semibold">{workspace || t('preview.business')}</span><span className="text-[12px] text-slate">{channel === 'whatsapp' ? t('preview.account') : channel === 'email' ? t('preview.email') : t('preview.sms')}</span></span>
            </div>
            <div className="flex min-h-0 flex-1 flex-col justify-end gap-1 overflow-auto p-3">
              <div className="rounded-[8px] bg-surface text-[14px] leading-[1.45] shadow-[0_0_0_1px_var(--k-ring)]">
                <div className="px-3 pt-2 pb-1 whitespace-pre-wrap">{rendered || <span className="text-text-disabled">{t('preview.empty')}</span>}</div>
                {buttons.length > 0 && <div className="flex flex-col divide-y divide-ring border-t border-ring">{buttons.map((b) => <span key={b.text} className="py-2 text-center text-wa-link">{b.text}</span>)}</div>}
              </div>
            </div>
          </div>
          <Seg size={28} label={t('preview.who')} value={previewWho} onChange={setPreviewWho} options={[{ value: 'a', label: people[0]?.name?.firstName ?? t('preview.someone') }, { value: 'none', label: t('preview.noFirst') }, { value: 'b', label: t('preview.next') }]} />
        </div>

        <aside aria-label={t('before.title')} className={cn(card, 'gap-3')}>
          <h2 className="m-0 text-lg font-semibold">{t('before.title')}</h2>
          {!est ? <p className="m-0 text-[13px] text-slate">{ready ? t('before.loading') : t('before.fill')}</p> : (
            <>
              <div className="flex items-baseline justify-between"><span className="text-[14px]">{t('before.receive')}</span><span className="text-[28px] font-semibold tabular-nums">{f.number(est.recipients)}</span></div>
              <div className="flex justify-between text-[14px]"><span className="text-slate-strong">{eventAud ? t('before.inEvent', { name: eventName ?? t('event.attendees') }) : t('before.inSegment', { name: segment?.name ?? '' })}</span><span className="tabular-nums">{f.number(est.inSegment)}</span></div>
              {excludedTotal > 0 && (
                <div className="flex flex-col gap-1.5 text-[14px]">
                  <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1 border-0 bg-transparent p-0 text-left text-champagne-text"><ChevronDownIcon size={12} className={open ? '' : '-rotate-90'} aria-hidden />{t('before.excluded')}<span className="ml-auto font-medium tabular-nums">{f.number(excludedTotal)}</span></button>
                  {open && <div className="ml-1 flex flex-col gap-1.5 border-l-2 border-champagne pl-3 text-slate-strong">{excluded.map(([k, n]) => <div key={k} className="flex justify-between text-[13.5px]"><span>{t.has(`reason.${k}`) ? t(`reason.${k}`, { channel: channelLabel }) : k}</span><span className="font-medium tabular-nums text-ink">{f.number(n)}</span></div>)}</div>}
                </div>
              )}
              <div className="flex flex-col gap-1 rounded-[10px] bg-surface-sunken p-3.5">
                <span className={eyebrow + ' !font-semibold'}>{t('before.cost')}</span>
                <span className="text-[24px] font-semibold tabular-nums">{est.approximate ? '≈ ' : ''}{f.money({ amountMinor: est.totalMinor, currencyCode: est.currencyCode })}</span>
                <span className="text-[12px] leading-normal text-slate">{channel === 'email' ? t('before.emailCost') : t('before.costNote', { n: f.number(est.recipients), unit: unit ? f.money({ amountMinor: String(Math.round(unit)), currencyCode: est.currencyCode }) : '—', parts: est.messageParts })}</span>
                {est.fxMissing && <span className="text-[12px] text-slate">{t('before.fxMissing')}</span>}
              </div>
              <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[13px]">
                <li className="flex gap-2"><CheckIcon size={14} className="mt-0.5 flex-none text-jade-text" aria-hidden /><span>{t('before.consent')}</span></li>
                {est.frequencyCap && (est.frequencyCap.enabled
                  ? (est.excluded.frequency_cap ?? 0) > 0 && <li className="flex gap-2"><CheckIcon size={14} className="mt-0.5 flex-none text-jade-text" aria-hidden /><span className="flex flex-col"><span className="font-medium">{t('before.capApplied')}</span><span className="text-slate">{t('before.capBody', { n: f.number(est.excluded.frequency_cap ?? 0), max: est.frequencyCap.max })}</span></span></li>
                  : <li className="flex gap-2"><CheckIcon size={14} className="mt-0.5 flex-none text-slate" aria-hidden /><span>{t('before.capOff')}</span></li>)}
                {channel === 'whatsapp' && chosen && <li className="flex gap-2"><CheckIcon size={14} className="mt-0.5 flex-none text-jade-text" aria-hidden /><span>{t('before.templateApproved', { name: chosen.name })}</span></li>}
                {budget && <li className="flex gap-2"><WarningIcon size={14} className="mt-0.5 flex-none text-champagne-text" aria-hidden /><span className="flex flex-col"><span className="font-medium">{t('before.budget')}</span><span className="text-slate">{t('before.budgetThisSend', { send: money(budget.thisSendMinor, budget.currencyCode), left: money(budget.leftMinor, budget.currencyCode) })}</span><span className={budget.over ? 'text-champagne-text' : 'text-slate'}>{budget.over ? t('before.budgetOver', { channel: channelLabel }) : t('before.budgetUses', { pct: budget.usedPercent, month: monthName, budget: money(budget.budgetMinor, budget.currencyCode), channel: channelLabel })}</span></span></li>}
              </ul>
            </>
          )}
          <button type="button" disabled={!est || est.recipients === 0 || start.isPending || ro || (channel !== 'email' && status.data?.channelsConfigured === false)} onClick={() => void sendClick()} className={cn(relPrimary, '!h-11 w-full')}>
            {scheduledAt ? t('before.scheduleFor', { when }) : t('before.sendNow')}
          </button>
          {channel !== 'email' && <TestSendButton disabled={ro} payload={channel === 'whatsapp' ? (tpl.name ? { channel, template: { name: tpl.name, language: tpl.language ?? 'en', params: blanks.map((b) => tpl.params[b - 1] ?? MERGE[0].value) }, ...(people[0] ? { personId: people[0].id } : {}) } : null) : (body.trim() ? { channel, text: body, ...(people[0] ? { personId: people[0].id } : {}) } : null)} />}
          {est && est.recipients === 0 && <p className="m-0 text-[12px] text-champagne-text">{t(eventAud ? 'before.nobodyEvent' : 'before.nobody')}</p>}
        </aside>
      </div>
    </RelayPage>
  );
}

