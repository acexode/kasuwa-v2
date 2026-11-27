'use client';

import { Banner, EmptyState, Skeleton } from '@kasuwa/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { WidgetProps } from '@/features/layouts/types';
import { useFormat } from '@/lib/preferences';
import { useTimeline, type TimelineEntry } from './api';
import { CommentsThread } from './comments-widget';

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
    <li className="flex flex-col gap-0.5 border-l-2 border-border pl-3">
      <span className="text-sm"><strong>{actor}</strong> {what}</span>
      {kind === 'updated' && e.properties?.diff && <span className="text-sm text-fg-muted">{diffSummary(e)}</span>}
      {kind === 'linked' && e.linkedName && <span className="text-sm text-fg-muted">{e.linkedName}</span>}
      <time className="text-xs text-fg-subtle" dateTime={e.happenedAt}>{fmt.relative(e.happenedAt)}</time>
    </li>
  );
}

/** TIMELINE widget: record history, plus comments. */
export function TimelineWidget({ object, recordId, editing }: WidgetProps) {
  const t = useTranslations('recordPage.timeline');
  const target = { object, id: recordId };
  const timeline = useTimeline(target);
  const [view, setView] = useState<'activity' | 'comments'>('activity');
  if (editing) return <p className="text-sm text-fg-muted">{t('title')}</p>;
  return (
    <div className="flex flex-col gap-3">
      <div role="tablist" aria-label={t('title')} className="flex gap-1">
        {(['activity', 'comments'] as const).map((v) => (
          <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)} className={view === v ? 'rounded bg-primary-subtle px-2 py-1 text-sm font-medium' : 'rounded px-2 py-1 text-sm text-fg-muted hover:bg-surface-active'}>
            {t(`views.${v}`)}
          </button>
        ))}
      </div>
      {view === 'comments' ? <CommentsThread target={target} /> : timeline.error ? <Banner tone="danger">{timeline.error.message}</Banner> : !timeline.data ? <Skeleton className="h-24 w-full" /> : timeline.data.length === 0 ? <EmptyState title={t('empty')} /> : (
        <ol className="flex flex-col gap-3" aria-label={t('title')}>
          {timeline.data.map((e) => <Entry key={e.id} e={e} />)}
        </ol>
      )}
    </div>
  );
}
