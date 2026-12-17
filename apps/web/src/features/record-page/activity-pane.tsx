'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useState } from 'react';
import { cn } from '@kasuwa/ui';
import { rpCard } from './rp-ui';
import { useFiles, useNotes, useTasks, useTimeline } from '@/features/activities/api';
import { useList } from '@/features/email/hooks';
import type { EventView } from '@/features/calendar/calendar-page';
import type { MessageView } from '@/features/email/email-widget';
import type { LayoutWidget, WidgetType } from '@/features/layouts/types';
import { WidgetBody, type WidgetContext } from '@/features/layouts/widget-grid';
import { Composer } from './composer';
import type { ExtraView } from './contact-timeline';

// Views behind a switcher tab (and the contact-only timeline) load when first shown.
const CalendarView = dynamic(() => import('./calendar-view').then((m) => m.CalendarView), { ssr: false });
const EmailView = dynamic(() => import('./email-view').then((m) => m.EmailView), { ssr: false });
const CommentsThread = dynamic(() => import('@/features/activities/comments-widget').then((m) => m.CommentsThread), { ssr: false });
const ContactTimelineCard = dynamic(() => import('./contact-timeline').then((m) => m.ContactTimelineCard), { ssr: false });

export type ActivityView = 'timeline' | 'tasks' | 'notes' | 'files' | 'emails' | 'calendar';
export const ACTIVITY_VIEWS: ActivityView[] = ['timeline', 'tasks', 'notes', 'files', 'emails', 'calendar'];

const WIDGET: Record<'timeline' | 'tasks' | 'notes' | 'files', WidgetType> = { timeline: 'TIMELINE', tasks: 'TASKS', notes: 'NOTES', files: 'FILES' };
const synthetic = (view: keyof typeof WIDGET): LayoutWidget => ({ id: `ws-${view}`, type: WIDGET[view], title: '', config: {}, grid: { x: 0, y: 0, w: 12, h: 6 }, position: 0 });

/** Counts for the view switcher. A view that is still loading shows no count, an empty one shows 0. */
function useCounts(object: string, id: string): Record<ActivityView, number | undefined> {
  const target = { object, id };
  const timeline = useTimeline(target);
  const tasks = useTasks(target);
  const notes = useNotes(target);
  const files = useFiles(target);
  const emails = useList<MessageView>(`/records/${object}/${id}/messages`);
  const events = useList<EventView>(`/records/${object}/${id}/events`);
  const open = tasks.data?.filter((x) => x.status !== 'DONE').length;
  return {
    timeline: timeline.data?.length,
    tasks: open,
    notes: notes.data?.length,
    files: files.data?.length,
    emails: emails.data ? new Set(emails.data.map((m) => m.threadId)).size : undefined,
    calendar: events.data?.length,
  };
}

/** The activity column: composer, the view switcher with counts, then the chosen view. */
export function ActivityPane({ ctx, readOnly, recordLabel, stacked }: { ctx: WidgetContext; readOnly?: boolean; recordLabel: string; stacked?: boolean }) {
  const t = useTranslations('recordPage.ws');
  const [view, setView] = useState<ActivityView>('timeline');
  const counts = useCounts(ctx.object, ctx.recordId);
  const d = (cls: string) => (stacked ? '' : cls);
  const contact = ctx.object === 'person' && !stacked;
  const target = { object: ctx.object, id: ctx.recordId };
  // The contact page keeps one timeline with filter chips; the other views sit behind its overflow menu.
  const base: ExtraView[] = (['tasks', 'notes', 'files', 'emails', 'calendar'] as const).map((v) => ({
    id: v,
    label: counts[v] !== undefined ? `${t(`views.${v}`)} ${counts[v]}` : t(`views.${v}`),
    render: () => (v === 'emails' ? <EmailView object={ctx.object} recordId={ctx.recordId} readOnly={readOnly} /> : v === 'calendar' ? <CalendarView object={ctx.object} recordId={ctx.recordId} readOnly={readOnly} /> : <WidgetBody widget={synthetic(v)} ctx={ctx} />),
  }));
  const extraViews: ExtraView[] = [...base, { id: 'comments', label: t('views.comments'), render: () => <CommentsThread target={target} /> }];
  if (contact) {
    return (
      <section aria-label={t('activityLabel')} className={cn('min-w-0 px-6 pb-6 pt-[18px] max-md:px-4', d('md:flex md:flex-col md:gap-5 md:p-0'))}>
        {!readOnly && <Composer object={ctx.object} recordId={ctx.recordId} record={ctx.record} fields={ctx.objectMeta.fields} recordLabel={recordLabel} flat={stacked} />}
        <div className={cn('mt-[18px]', d(cn('md:mt-0', rpCard)))}><ContactTimelineCard personId={ctx.recordId} extraViews={extraViews} /></div>
      </section>
    );
  }
  return (
    <section aria-label={t('activityLabel')} className={cn('min-w-0 px-6 pb-6 pt-[18px] max-md:px-4', d('md:flex md:flex-col md:gap-5 md:p-0'))}>
      {!readOnly && <Composer object={ctx.object} recordId={ctx.recordId} record={ctx.record} fields={ctx.objectMeta.fields} recordLabel={recordLabel} flat={stacked} />}
      <div className={cn('mt-[18px]', d(cn('md:mt-0 md:flex md:flex-col md:gap-3', rpCard)))}>
      <div className={cn('hidden items-center justify-between gap-3', d('md:flex'))}>
        <span className="text-[16px] font-semibold">{t('timelineTitle')}</span>
        <span className="text-[13px] text-slate">{t('timesIn', { zone: userDateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value ?? '' })}</span>
      </div>
      <div className="flex items-center gap-3">
        <div role="group" aria-label={t('viewLabel')} className="inline-flex max-w-full gap-0.5 overflow-x-auto rounded-xl bg-seg-track p-[3px]">
          {ACTIVITY_VIEWS.map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={cn(
                'inline-flex h-[30px] items-center gap-[5px] whitespace-nowrap rounded-[9px] px-[11px] text-[13px]',
                view === v ? 'bg-surface font-semibold text-ink shadow-[0_1px_2px_rgba(16,24,40,0.08),0_0_0_1px_rgba(16,24,40,0.04)]' : 'font-medium text-slate-strong hover:text-ink',
              )}
            >
              {t(`views.${v}`)}
              {counts[v] !== undefined && <span className="font-normal tabular-nums text-slate">{counts[v]}</span>}
            </button>
          ))}
        </div>
      </div>
      <div className={cn('mt-2', d('md:mt-0'))}>
        {view === 'emails' ? <EmailView object={ctx.object} recordId={ctx.recordId} readOnly={readOnly} />
          : view === 'calendar' ? <CalendarView object={ctx.object} recordId={ctx.recordId} readOnly={readOnly} />
          : <WidgetBody widget={synthetic(view)} ctx={ctx} />}
      </div>
      </div>
    </section>
  );
}
