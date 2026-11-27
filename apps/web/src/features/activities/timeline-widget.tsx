'use client';

import { Banner, EmptyState, Skeleton } from '@kasuwa/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { WidgetProps } from '@/features/layouts/types';
import { useFormat } from '@/lib/preferences';
import { useTimeline, type TimelineEntry } from './api';
import { CommentsThread } from './comments-widget';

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
  return d.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'short' });
}

/** Splits `company.updated` / `linked-note.created` / `email.received` into a kind we know how to phrase. */
export function entryKind(name: string): 'created' | 'updated' | 'deleted' | 'restored' | 'linked' | 'comment' | 'other' {
  const suffix = name.split('.').pop() ?? '';
  if (name.startsWith('linked-')) return 'linked';
  if (name === 'comment.added') return 'comment';
  return (['created', 'updated', 'deleted', 'restored'] as const).find((k) => k === suffix) ?? 'other';
}

const show = (v: unknown): string => (v === null || v === undefined || v === '' ? '–' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Pure: one-line summary of an update's diff, e.g. `stage: NEW → WON, amount: 1 → 2`. */
export function diffSummary(entry: Pick<TimelineEntry, 'properties'>, max = 3): string {
  const diff = entry.properties?.diff;
  if (!diff) return '';
  const parts = Object.entries(diff).map(([f, d]) => `${f}: ${show(d.before)} → ${show(d.after)}`);
  return parts.slice(0, max).join(', ') + (parts.length > max ? ` +${parts.length - max}` : '');
}

function Entry({ e }: { e: TimelineEntry }) {
  const t = useTranslations('recordPage.timeline');
  const fmt = useFormat();
  const kind = entryKind(e.name);
  const actor = e.actor?.name || e.actor?.id || t('system');
  const noun = e.name.startsWith('linked-') ? e.name.slice('linked-'.length).split('.')[0]! : e.name.split('.')[0]!;
  const what = kind === 'other' ? e.name : t(`kinds.${kind}`, { noun, name: e.linkedName ?? '' });
  return (
    <li className="relative flex flex-col gap-0.5 pl-5 before:absolute before:left-0 before:top-1.5 before:size-2 before:rounded-full before:bg-jade before:ring-4 before:ring-surface">
      <span className="text-base text-ink"><strong className="font-semibold">{actor}</strong> {what}</span>
      {kind === 'updated' && e.properties?.diff && <span className="text-sm text-fg-muted">{diffSummary(e)}</span>}
      {kind === 'linked' && e.linkedName && <span className="text-sm text-fg-muted">{e.linkedName}</span>}
      <time className="text-xs tabular-nums text-slate" dateTime={e.happenedAt}>{fmt.relative(e.happenedAt)}</time>
    </li>
  );
}

/** TIMELINE widget: record history, plus comments. */
export function TimelineWidget({ object, recordId, editing }: WidgetProps) {
  const t = useTranslations('recordPage.timeline');
  const locale = useLocale();
  const target = { object, id: recordId };
  const timeline = useTimeline(target);
  const [view, setView] = useState<'activity' | 'comments'>('activity');
  if (editing) return <p className="text-sm text-fg-muted">{t('title')}</p>;
  return (
    <div className="flex flex-col gap-3">
      <div role="tablist" aria-label={t('title')} className="flex w-fit gap-1 rounded-lg bg-seg-track p-0.5">
        {(['activity', 'comments'] as const).map((v) => (
          <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)} className={view === v ? 'rounded-md bg-surface px-3 py-1 text-sm font-medium text-ink shadow-sm' : 'rounded-md px-3 py-1 text-sm text-slate hover:text-ink'}>
            {t(`views.${v}`)}
          </button>
        ))}
      </div>
      {view === 'comments' ? <CommentsThread target={target} /> : timeline.error ? <Banner tone="danger">{timeline.error.message}</Banner> : !timeline.data ? <Skeleton className="h-24 w-full" /> : timeline.data.length === 0 ? <EmptyState title={t('empty')} /> : (
        <div className="flex flex-col gap-4" aria-label={t('title')}>
          {groupByDay(timeline.data).map((g) => (
            <section key={g.key} aria-label={dayLabel(g.at, locale, { today: t('today'), yesterday: t('yesterday') })} className="flex flex-col gap-2">
              <h3 className="text-xs font-medium uppercase tracking-widest text-slate">{dayLabel(g.at, locale, { today: t('today'), yesterday: t('yesterday') })}</h3>
              <ol className="flex flex-col gap-3 border-l border-divider ml-[3px]">
                {g.entries.map((e) => <Entry key={e.id} e={e} />)}
              </ol>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
