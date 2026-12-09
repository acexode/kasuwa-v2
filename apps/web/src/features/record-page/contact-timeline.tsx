'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { CallHistoryIcon, CardIcon, ConversationsIcon, DropdownMenu, EmailIcon, IconComponent, MoreIcon, NoteBoxIcon, SmsIcon, SparklesIcon, Skeleton, WebchatIcon, cn, CallIcon } from '@kasuwa/ui';
import { ActivityEmpty } from '@/features/activities/activity-empty';
import { useNotes, useTimeline, type Note, type TimelineEntry } from '@/features/activities/api';
import { diffSummary, entryKind, iconFor, isCallEntry } from '@/features/activities/timeline-widget';
import { RelChip } from '@/features/activities/linked-chips';
import { useAiStatus } from '@/features/ai/api';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { useFormat } from '@/lib/preferences';
import { useObjectMeta } from '@/features/objects/use-object';
import { LoadError } from '@/shell/load-error';
import { CallRecording, clock } from './call-recording';
import { useLabFlag } from '@/features/settings/lab/use-lab-flag';
import { buildFeed, feedCounts, FEED_FILTERS, groupByDayIn, inFilter, zoneLabel, type FeedFilter, type FeedItem } from './contact-feed';
import { useCallBriefs, useCallSummary, useConversationThreads, usePersonPayments, type CallBrief, type ConversationThread, type ReceivedPayment } from './contact360-api';

const PAGE = 20;
const ACTOR_NAME_WIDTH = 'w-[72px]';

/** One row of the timeline: the 32px drawing, then a title line with its time and the body. The connecting line stops at the last row. */
export function TimelineRow({ icon: Icon, title, meta, last, children, testId }: { icon: IconComponent; title: ReactNode; meta?: ReactNode; last?: boolean; children?: ReactNode; testId?: string }) {
  return (
    <li className="relative flex gap-3 pb-5" data-testid={testId}>
      {!last && <span aria-hidden className="absolute bottom-0 left-[15px] top-9 w-px bg-divider" />}
      <span className="grid size-8 flex-none place-items-center rounded-full bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring)]"><Icon size={16} strokeWidth={1.9} aria-hidden /></span>
      <div className="flex min-w-0 flex-1 flex-col gap-2 pt-1">
        <div className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 text-[14px] font-semibold">{title}</span>
          {meta && <span className="text-[13px] tabular-nums text-slate">{meta}</span>}
        </div>
        {children}
      </div>
    </li>
  );
}

const CHANNEL_ICON: Record<string, IconComponent> = { WHATSAPP: ConversationsIcon, SMS: SmsIcon, WEBCHAT: WebchatIcon };

/** A conversation grouped into one entry: who spoke, what they said, and when. */
export function ThreadRow({ thread, last }: { thread: ConversationThread; last?: boolean }) {
  const t = useTranslations('contact360.timeline');
  const fmt = useFormat();
  const start = fmt.time(thread.startedAt);
  const end = fmt.time(thread.endedAt);
  const span = start === end ? start : `${start} – ${end}`;
  return (
    <TimelineRow
      icon={CHANNEL_ICON[thread.channel] ?? ConversationsIcon} last={last} testId="thread-entry"
      title={t(`thread.${thread.channel}` as 'thread.WHATSAPP')}
      meta={thread.counterpart ? t('withAgent', { span, name: thread.counterpart }) : span}
    >
      <div className="flex flex-col gap-2">
        {thread.messages.map((m) => (
          <div key={m.id} className="flex gap-3 text-[14px] leading-[1.5]" data-direction={m.direction}>
            <span className={cn('flex-none truncate font-semibold text-slate-strong', ACTOR_NAME_WIDTH)} title={m.speaker || undefined}>{m.speaker || (m.direction === 'IN' ? t('customer') : t('agent'))}</span>
            <span className={cn('min-w-0 flex-1 whitespace-pre-wrap break-words pl-3', m.direction === 'OUT' ? 'shadow-[inset_2px_0_0_var(--k-jade)]' : 'shadow-[inset_2px_0_0_var(--k-ring-control)]')}>{m.body}</span>
            <span className="flex-none text-[12px] tabular-nums text-slate">{fmt.time(m.at)}</span>
          </div>
        ))}
      </div>
    </TimelineRow>
  );
}

/** Pure: "Bank transfer" from a stored method code such as `bank_transfer`. */
export const methodLabel = (code: string | null, known: Record<string, string>): string | null => (code ? (known[code.toLowerCase()] ?? code.replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase())) : null);

/** A received payment: amount, the Paid chip, then method, bank and reference. */
export function PaymentRow({ payment, last }: { payment: ReceivedPayment; last?: boolean }) {
  const t = useTranslations('contact360.timeline');
  const fmt = useFormat();
  const method = methodLabel(payment.method, { bank_transfer: t('methods.bank_transfer'), card: t('methods.card'), ussd: t('methods.ussd'), qr: t('methods.qr'), mobile_money: t('methods.mobile_money') });
  const detail = [method, payment.bank, payment.reference].filter(Boolean).join(' · ');
  return (
    <TimelineRow icon={CardIcon} last={last} testId="payment-entry" title={t('paymentReceived')} meta={payment.viaLink ? t('viaLink', { time: fmt.time(payment.paidAt) }) : fmt.time(payment.paidAt)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px]">
        <span className="text-[16px] font-semibold tabular-nums">{fmt.money({ amountMinor: payment.amountMinor, currencyCode: payment.currency })}</span>
        <span className="inline-flex h-6 flex-none items-center rounded-full bg-jade-tint px-2 text-[12px] font-semibold text-jade-text">{t('paid')}</span>
        {detail && <span className="text-slate">{detail}</span>}
      </div>
    </TimelineRow>
  );
}

/** An internal note in champagne, marked as not visible to the customer. */
export function NoteRow({ note, last, entry }: { note: Note; last?: boolean; entry: TimelineEntry }) {
  const t = useTranslations('contact360.timeline');
  const fmt = useFormat();
  const named = (n?: string | null) => (n && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(n) ? n : '');
  const author = named(note.createdBy?.name) || named(entry.actor?.name);
  const text = (note.bodyText || note.title || '').trim();
  return (
    <TimelineRow icon={NoteBoxIcon} last={last} testId="note-entry" title={author ? t('internalNoteBy', { name: author }) : t('internalNote')} meta={fmt.time(entry.happenedAt)}>
      <div className="rounded-[10px] bg-champagne-tint px-3 py-2 text-[14px] leading-[1.5]">
        {text} <span className="text-[12px] text-champagne-text">{t('notVisible')}</span>
      </div>
    </TimelineRow>
  );
}

type Line = { speaker: 'agent' | 'customer'; text: string };

/** The AI summary of a call, from its transcript only. It stays out of the entry when there is no transcript or no AI provider. */
function CallSummaryBox({ personId, callId, ai }: { personId: string; callId: string; ai: boolean }) {
  const t = useTranslations('contact360.timeline');
  const summary = useCallSummary(personId, callId, ai);
  const [open, setOpen] = useState(false);
  const transcript = useQuery({
    queryKey: qk(getTenant(), 'contact360', 'transcript', callId), enabled: open, retry: false,
    queryFn: async () => (await api.get<{ data: Line[] }>(`/telephony/calls/${callId}/transcript`)).data,
  });
  if (!summary.data?.length) return null;
  return (
    <div className="flex flex-col gap-1 rounded-[10px] p-3 text-[13px] leading-[1.5] shadow-[inset_0_0_0_1px_var(--k-ring)]" data-testid="call-summary">
      <span className="flex items-center gap-1.5 font-semibold"><SparklesIcon size={14} strokeWidth={2} aria-hidden />{t('aiCallSummary')}</span>
      {summary.data.map((l, i) => <span key={i}>{'·'} {l}</span>)}
      <span className="text-[12px] text-slate">{t('fromTranscript')} · <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="text-jade-link hover:underline">{t('transcript')}</button></span>
      {open && (
        <div className="mt-1 flex flex-col gap-1 border-t border-divider pt-2" data-testid="transcript">
          {transcript.isPending && <Skeleton className="h-4 w-full" />}
          {transcript.data?.map((l, i) => <span key={i}><strong className="font-semibold">{l.speaker === 'agent' ? t('agent') : t('customer')}</strong> {l.text}</span>)}
        </div>
      )}
    </div>
  );
}

function CallRow({ e, call, personId, ai, last }: { e: TimelineEntry; call?: CallBrief; personId: string; ai: boolean; last?: boolean }) {
  const tr = useTranslations('contact360.recording');
  const fmt = useFormat();
  const actor = e.actor?.name || e.actor?.id || '';
  const seconds = e.properties?.durationSeconds ?? call?.durationSeconds ?? null;
  const inbound = (e.properties?.direction ?? call?.direction) === 'INBOUND';
  const direction = inbound ? tr('inbound') : tr('outbound');
  const title = e.name === 'call.missed' ? tr('missed') : seconds ? tr('title', { direction, duration: clock(seconds) }) : tr('call');
  return (
    <TimelineRow icon={CallIcon} last={last} testId="call-entry" title={title} meta={actor ? tr('at', { time: fmt.time(e.happenedAt), actor }) : fmt.time(e.happenedAt)}>
      {call?.hasRecording && <CallRecording callId={e.properties!.callId!} seconds={seconds} />}
      {e.name === 'call.ended' && <CallSummaryBox personId={personId} callId={e.properties!.callId!} ai={ai} />}
    </TimelineRow>
  );
}

/** Any other record activity (a change, a link, an email) as a plain row. */
function PlainRow({ e, last }: { e: TimelineEntry; last?: boolean }) {
  const meta = useObjectMeta('person');
  const t = useTranslations('recordPage.timeline');
  const fmt = useFormat();
  const kind = entryKind(e.name);
  const noun = e.name.startsWith('linked-') ? e.name.slice('linked-'.length).split('.')[0]! : e.name.split('.')[0]!;
  const what = kind === 'other' ? e.name : t(`kinds.${kind}`, { noun, name: e.linkedName ?? '' });
  const actor = e.actor?.name || e.actor?.id || t('system');
  const Icon = e.name.toLowerCase().startsWith('email') || e.name.startsWith('linked-email') ? EmailIcon : iconFor(e.name);
  return (
    <TimelineRow icon={Icon} last={last} testId="plain-entry" title={<><strong className="font-semibold">{actor}</strong> <span className="font-normal text-slate">{what}</span></>} meta={fmt.time(e.happenedAt)}>
      {kind === 'updated' && e.properties?.diff && <span className="text-[13px] text-slate">{diffSummary(e, 3, meta.data?.fields)}</span>}
      {e.linkedObject && e.linkedId && !['note', 'task', 'attachment', 'comment', 'file'].includes(e.linkedObject) && <span><RelChip object={e.linkedObject} id={e.linkedId} size="md" /></span>}
    </TimelineRow>
  );
}

export type ExtraView = { id: string; label: string; render: () => ReactNode };

/**
 * The timeline of the contact page: filter chips with counts, then one list of calls, WhatsApp and SMS conversations (a conversation is
 * one entry), email, received payments and notes, grouped by day in the workspace time zone. Other views (tasks, files, calendar)
 * sit behind the overflow menu so nothing wraps.
 */
export function ContactTimelineCard({ personId, extraViews }: { personId: string; extraViews: ExtraView[] }) {
  const t = useTranslations('contact360.timeline');
  const tr = useTranslations('recordPage.timeline');
  const grouped = useLabFlag('timeline-grouping');
  const locale = useLocale();
  const fmt = useFormat();
  const target = { object: 'person', id: personId };
  const timeline = useTimeline(target);
  const notes = useNotes(target);
  const threads = useConversationThreads(personId);
  const payments = usePersonPayments(personId);
  const ai = useAiStatus();
  const aiReady = ai.data?.configured === true && !ai.data.creditsExhausted;
  const calls = useCallBriefs('person', personId, !!timeline.data?.some(isCallEntry));
  const [filter, setFilter] = useState<FeedFilter>('all');
  const [shown, setShown] = useState(PAGE);
  const [extra, setExtra] = useState<string | null>(null);

  const items = buildFeed({ entries: timeline.data ?? [], threads: threads.data, payments: payments.data });
  const counts = feedCounts(items);
  const visible = items.filter((i) => inFilter(i, filter));
  const page = visible.slice(0, shown);
  const noteById = new Map((notes.data ?? []).map((n) => [n.id, n]));
  const callById = new Map((calls.data ?? []).map((c) => [c.id, c]));
  const label = (at: string) => {
    const key = (d: string) => userDateTimeFormat('en-CA', { timeZone: fmt.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));
    const now = new Date();
    if (key(at) === key(now.toISOString())) return tr('today');
    if (key(at) === key(new Date(now.getTime() - 86_400_000).toISOString())) return tr('yesterday');
    return new Date(at).toLocaleDateString(locale, { timeZone: fmt.timeZone, weekday: 'short', day: 'numeric', month: 'short' });
  };
  const activeExtra = extraViews.find((v) => v.id === extra);

  const row = (i: FeedItem, last: boolean) => {
    if (i.type === 'thread') return <ThreadRow key={i.id} thread={i.thread} last={last} />;
    if (i.type === 'payment') return <PaymentRow key={i.id} payment={i.payment} last={last} />;
    const e = i.entry;
    if (isCallEntry(e)) return <CallRow key={i.id} e={e} call={callById.get(e.properties!.callId!)} personId={personId} ai={aiReady} last={last} />;
    const note = i.category === 'notes' ? noteById.get(e.linkedId ?? '') : undefined;
    if (note) return <NoteRow key={i.id} note={note} entry={e} last={last} />;
    return <PlainRow key={i.id} e={e} last={last} />;
  };

  return (
    <div className="flex flex-col gap-3" data-testid="contact-timeline">
      <div className="flex items-center justify-between gap-3">
        <h2 className="m-0 text-[16px] font-semibold">{tr('title')}</h2>
        <span className="flex items-center gap-2 text-[13px] text-slate">
          {t('allTimes', { zone: zoneLabel(fmt.timeZone) })}
          {extraViews.length > 0 && (
            <DropdownMenu
              align="end"
              trigger={<button type="button" aria-label={t('moreViews')} title={t('moreViews')} className="grid size-7 place-items-center rounded-md text-slate-strong outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus"><MoreIcon size={16} aria-hidden /></button>}
              items={extraViews.map((v) => ({ label: v.label, onSelect: () => setExtra(v.id) }))}
            />
          )}
        </span>
      </div>
      {activeExtra ? (
        <div className="flex flex-col gap-3">
          <button type="button" onClick={() => setExtra(null)} className="w-fit text-[13px] font-medium text-jade-link hover:underline">{t('backToTimeline')}</button>
          <h3 className="m-0 text-[14px] font-semibold">{activeExtra.label}</h3>
          {activeExtra.render()}
        </div>
      ) : (
        <>
          <div role="group" aria-label={tr('filters')} className="flex flex-wrap gap-2">
            {FEED_FILTERS.map((f) => (
              <button
                key={f} type="button" aria-pressed={filter === f} onClick={() => { setFilter(f); setShown(PAGE); }}
                className={cn('inline-flex h-7 items-center gap-1 rounded-[6px] px-2.5 text-[13px] tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-focus', filter === f ? 'bg-ink font-semibold text-surface' : 'text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:text-ink')}
              >
                {t(`filter.${f}`)}
                {timeline.data && <span className="opacity-70" data-testid={`count-${f}`}>{counts[f]}</span>}
              </button>
            ))}
          </div>
          {timeline.error ? <LoadError error={timeline.error} onRetry={() => void timeline.refetch()} />
            : !timeline.data ? <Skeleton className="h-24 w-full" />
            : visible.length === 0 ? <ActivityEmpty icon={CallHistoryIcon} title={tr('empty')} />
            : (
              <div className="flex flex-col gap-3" aria-label={tr('title')}>
                {(grouped ? groupByDayIn(page, fmt.timeZone) : [{ key: 'all', at: page[0]!.at, items: page }]).map((g, gi, all) => (
                  <section key={g.key} aria-label={grouped ? label(g.at) : tr('title')} className="flex flex-col gap-3">
                    {grouped && <h3 className="m-0 text-[12px] font-semibold uppercase tracking-[0.06em] text-slate">{label(g.at)}</h3>}
                    <ol className="m-0 flex list-none flex-col p-0">{g.items.map((i, n) => row(i, gi === all.length - 1 && n === g.items.length - 1))}</ol>
                  </section>
                ))}
                {visible.length > shown && (
                  <div className="flex justify-center">
                    <button type="button" onClick={() => setShown((n) => n + PAGE)} className="inline-flex h-8 items-center rounded-[10px] border border-ring-control bg-surface px-3 text-[14px] font-medium text-ink hover:bg-surface-hover">{t('loadOlder')}</button>
                  </div>
                )}
              </div>
            )}
        </>
      )}
    </div>
  );
}
