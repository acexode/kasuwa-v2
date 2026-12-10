'use client';

import { ArrowRightLeft, MessageCircle, MessageSquareText, SquareCheck, StickyNote } from 'lucide-react';
import { useLabFlag } from '@/features/settings/lab/use-lab-flag';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { cn, Skeleton, AttachIcon, CallHistoryIcon, CallIcon, EmailIcon, IconComponent, LinkIcon, PlusIcon, RotateCcwIcon, TrashIcon } from '@kasuwa/ui';
import type { WidgetProps } from '@/features/layouts/types';
import { useFormat } from '@/lib/preferences';
import type { FieldMetadata } from '@/lib/contracts';
import { useObjectMeta } from '@/features/objects/use-object';
import { ActivityEmpty } from './activity-empty';
import { useTimeline, type TimelineEntry } from './api';
import { TimelineTypeFilter } from '@/features/w24d/records/timeline-type-filter';
import { CommentsThread } from './comments-widget';
import { RelChip } from './linked-chips';
import { LoadError } from '@/shell/load-error';
import { CallRecording, clock } from '@/features/record-page/call-recording';
import { useCallBriefs, type CallBrief } from '@/features/record-page/contact360-api';

/** Local-calendar key for grouping entries under day headings. */
const dayKey = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

/** Pure: entries (newest first) split into runs that share a calendar day. */
export function groupByDay<T extends { happenedAt: string }>(entries: T[]): Array<{ key: string; at: string; entries: T[] }> {
  const out: Array<{ key: string; at: string; entries: T[] }> = [];
  for (const e of entries) {
    const key = dayKey(e.happenedAt);
    const last = out[out.length - 1];
    if (last?.key === key) last.entries.push(e);
    else out.push({ key, at: e.happenedAt, entries: [e] });
  }
  return out;
}

function dayLabel(at: string, locale: string, labels: { today: string; yesterday: string }): string {
  const d = new Date(at);
  const now = new Date();
  if (dayKey(at) === dayKey(now.toISOString())) return labels.today;
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (dayKey(at) === dayKey(y.toISOString())) return labels.yesterday;
  return d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
}

/** Splits `company.updated` / `linked-note.created` / `email.received` into a kind we know how to phrase. */
export function entryKind(name: string): 'created' | 'updated' | 'deleted' | 'restored' | 'linked' | 'comment' | 'other' {
  const suffix = name.split('.').pop() ?? '';
  if (name.startsWith('linked-')) return 'linked';
  if (name === 'comment.added') return 'comment';
  return (['created', 'updated', 'deleted', 'restored'] as const).find((k) => k === suffix) ?? 'other';
}

export type TimelineFilter = 'all' | 'conversations' | 'calls' | 'notes' | 'changes' | 'comments';

/** Pure: which filter chip an entry belongs to. */
export function entryCategory(name: string): Exclude<TimelineFilter, 'all'> {
  const n = name.toLowerCase();
  if (n === 'comment.added') return 'comments';
  if (/^(email|message|chat|conversation|whatsapp|sms)/.test(n) || n.startsWith('linked-email') || n.startsWith('linked-message')) return 'conversations';
  if (n.startsWith('call') || n.startsWith('linked-call')) return 'calls';
  if (n.startsWith('note') || n.startsWith('linked-note')) return 'notes';
  return 'changes';
}

/** Field facts a diff line needs: its label, and option labels for selects. */
export type DiffField = Pick<FieldMetadata, 'apiName' | 'label' | 'options'>;

/** Composite values (address, full name, money …) read best in this key order; other keys follow as stored. */
const PART_ORDER = ['firstName', 'lastName', 'street1', 'street2', 'landmark', 'city', 'lga', 'state', 'postcode', 'country', 'amountMicros', 'currencyCode'];

const show = (v: unknown, field?: DiffField): string => {
  if (v === null || v === undefined || v === '') return '–';
  if (Array.isArray(v)) return v.length ? v.map((x) => show(x, field)).join(', ') : '–';
  if (typeof v === 'object') {
    const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== null && x !== undefined && x !== '' && typeof x !== 'object');
    entries.sort(([a], [b]) => (PART_ORDER.indexOf(a) + 1 || 99) - (PART_ORDER.indexOf(b) + 1 || 99));
    return entries.length ? entries.map(([, x]) => String(x)).join(', ') : '–';
  }
  const opt = field?.options?.find((o) => o.value === v);
  return opt ? opt.label : String(v);
};

/** Pure: one-line summary of an update's diff, e.g. `Stage: New → Won, Amount: – → 5`. Without field metadata it falls back to api names. */
export function diffSummary(entry: Pick<TimelineEntry, 'properties'>, max = 3, fields?: readonly DiffField[]): string {
  const diff = entry.properties?.diff;
  if (!diff) return '';
  const parts = Object.entries(diff).map(([f, d]) => {
    const field = fields?.find((x) => x.apiName === f);
    return `${field?.label ?? f}: ${show(d.before, field)} → ${show(d.after, field)}`;
  });
  return parts.slice(0, max).join(', ') + (parts.length > max ? ` +${parts.length - max}` : '');
}

/** Activity records have no record page of their own, so they stay plain text. */
const ACTIVITY_OBJECTS = new Set(['note', 'task', 'attachment', 'comment', 'file']);

export function iconFor(name: string): IconComponent {
  const n = name.toLowerCase();
  if (n === 'comment.added') return MessageSquareText;
  if (n.startsWith('email') || n.startsWith('linked-email')) return EmailIcon;
  if (/^(message|chat|conversation|whatsapp|sms)/.test(n)) return MessageCircle;
  if (n.startsWith('call')) return CallIcon;
  if (n.includes('note')) return StickyNote;
  if (n.includes('task')) return SquareCheck;
  if (n.includes('attachment') || n.includes('file')) return AttachIcon;
  if (n.startsWith('linked-')) return LinkIcon;
  const kind = entryKind(name);
  if (kind === 'created') return PlusIcon;
  if (kind === 'deleted') return TrashIcon;
  if (kind === 'restored') return RotateCcwIcon;
  return ArrowRightLeft;
}

/** A call that ended or was missed, with the id of its call record. */
export const isCallEntry = (e: Pick<TimelineEntry, 'name' | 'properties'>): boolean => (e.name === 'call.ended' || e.name === 'call.missed') && typeof e.properties?.callId === 'string';

function Entry({ e, call, object }: { e: TimelineEntry; call?: CallBrief; object: string }) {
  const meta = useObjectMeta(object);
  const t = useTranslations('recordPage.timeline');
  const tr = useTranslations('contact360.recording');
  const fmt = useFormat();
  const kind = entryKind(e.name);
  const actor = e.actor?.name || e.actor?.id || t('system');
  const noun = e.name.startsWith('linked-') ? e.name.slice('linked-'.length).split('.')[0]! : e.name.split('.')[0]!;
  const what = kind === 'other' ? e.name : t(`kinds.${kind}`, { noun, name: e.linkedName ?? '' });
  const Icon = iconFor(e.name);
  const hhmm = new Date(e.happenedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (isCallEntry(e)) {
    const seconds = e.properties?.durationSeconds ?? call?.durationSeconds ?? null;
    const direction = (e.properties?.direction ?? call?.direction) === 'INBOUND' ? tr('inbound') : tr('outbound');
    const title = e.name === 'call.missed' ? tr('missed') : seconds ? tr('title', { direction, duration: clock(seconds) }) : tr('call');
    return (
      <li className="relative grid grid-cols-[40px_minmax(0,1fr)] gap-1 py-2" data-testid="call-entry">
        <span className="relative z-[1] grid size-8 place-items-center rounded-full bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring)]"><Icon size={16} strokeWidth={1.9} aria-hidden /></span>
        <div className="flex min-w-0 flex-col gap-2 pt-1">
          <div className="flex items-baseline gap-2">
            <span className="flex-1 text-[14px] font-semibold">{title}</span>
            <time className="text-[13px] tabular-nums text-slate" dateTime={e.happenedAt} title={fmt.dateTime(e.happenedAt)}>{tr('at', { time: hhmm, actor })}</time>
          </div>
          {call?.hasRecording && <CallRecording callId={e.properties!.callId!} seconds={seconds} />}
        </div>
      </li>
    );
  }
  return (
    <li className="relative grid grid-cols-[40px_minmax(0,1fr)_auto] gap-1 py-2">
      <span className="relative z-[1] grid size-8 place-items-center rounded-full bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring)]"><Icon size={16} strokeWidth={1.9} aria-hidden /></span>
      <div className="flex min-w-0 flex-col gap-1 pt-[3px]">
        <div className="text-[14px] leading-[1.45] text-ink"><strong className="font-semibold">{actor}</strong> <span className="text-slate">{what}</span></div>
        {kind === 'updated' && e.properties?.diff && <span className="text-[13px] text-slate">{diffSummary(e, 3, meta.data?.fields)}</span>}
        {e.linkedObject && e.linkedId && !ACTIVITY_OBJECTS.has(e.linkedObject) ? <span><RelChip object={e.linkedObject} id={e.linkedId} size="md" /></span> : kind === 'linked' && e.linkedName ? <span className="text-[13px] text-slate">{e.linkedName}</span> : null}
      </div>
      <time className="pt-1 font-mono text-[11px] text-slate" dateTime={e.happenedAt} title={fmt.dateTime(e.happenedAt)}>{hhmm}</time>
    </li>
  );
}

/** TIMELINE widget: record history grouped by day, with filter chips (all, conversations, calls, notes, changes, comments). */
export function TimelineWidget({ object, recordId, editing }: WidgetProps) {
  const t = useTranslations('recordPage.timeline');
  const tw = useTranslations('recordPage.ws');
  const grouped = useLabFlag('timeline-grouping');
  const locale = useLocale();
  const target = { object, id: recordId };
  const timeline = useTimeline(target);
  const [filter, setFilter] = useState<TimelineFilter>('all');
  const [eventType, setEventType] = useState('');
  // Recordings are looked up only when the timeline holds a call; a viewer without call access simply sees no player.
  const calls = useCallBriefs(object, recordId, !!timeline.data?.some(isCallEntry));
  const callById = new Map((calls.data ?? []).map((c) => [c.id, c]));
  if (editing) return <p className="text-sm text-fg-muted">{t('title')}</p>;
  const filters: TimelineFilter[] = ['all', 'conversations', 'calls', 'notes', 'changes', 'comments'];
  const entries = (timeline.data ?? []).filter((e) => (filter === 'all' || entryCategory(e.name) === filter) && (!eventType || e.name === eventType));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-[13px]" role="group" aria-label={t('filters')}>
        {filters.map((f) => {
          const n = f === 'all' ? (timeline.data ?? []).length : (timeline.data ?? []).filter((e) => entryCategory(e.name) === f).length;
          return (
            <button
              key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
              className={cn('inline-flex h-7 items-center gap-1 rounded-[6px] px-2.5 tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-focus', filter === f ? 'bg-ink font-semibold text-surface' : 'text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:text-ink')}
            >
              {t(`filter.${f}`)}
              {timeline.data && <span className="opacity-70">{n}</span>}
            </button>
          );
        })}
        <TimelineTypeFilter value={eventType} onChange={setEventType} />
        <span className="ml-auto text-slate">{tw('newestFirst')}</span>
      </div>
      {filter === 'comments' ? <CommentsThread target={target} /> : timeline.error ? <LoadError error={timeline.error} onRetry={() => void timeline.refetch()} /> : !timeline.data ? <Skeleton className="h-24 w-full" /> : entries.length === 0 ? <ActivityEmpty icon={CallHistoryIcon} title={t('empty')} /> : (
        <div className="flex flex-col" aria-label={t('title')}>
          {(grouped ? groupByDay(entries) : [{ key: 'all', at: entries[0]!.happenedAt, entries }]).map((g) => {
            const label = grouped ? dayLabel(g.at, locale, { today: t('today'), yesterday: t('yesterday') }) : t('title');
            return (
              <section key={g.key} aria-label={label} className="flex flex-col">
                {grouped && <h3 className="sticky top-0 z-[1] flex items-center gap-2.5 bg-surface pb-1.5 pt-3.5 text-[12px] font-semibold uppercase tracking-[0.06em] text-slate">{label}</h3>}
                <ol className="relative flex flex-col before:absolute before:bottom-0 before:left-[15px] before:top-0 before:w-px before:bg-divider">
                  {g.entries.map((e) => <Entry key={e.id} e={e} object={object} call={isCallEntry(e) ? callById.get(e.properties!.callId!) : undefined} />)}
                </ol>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
