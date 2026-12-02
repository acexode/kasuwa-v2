'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import type { ReactNode } from 'react';
import { CheckIcon, cn } from '@kasuwa/ui';
import { Pill, type PillTone } from './relay-ui';

/**
 * The record-detail family (invoice and quote designs; reused by the ticket and knowledge-article pages):
 * a header card with stages, then a facts card, a main column and a context column.
 */

/** Ghost 36px icon button next to the header actions (more, previous, next). */
export const ghostIconBtn =
  'relative flex size-9 flex-none items-center justify-center rounded-[10px] border-0 bg-transparent text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-40';
/** Quiet jade text button ("Record payment" in a card header). */
export const linkBtn =
  'inline-flex h-8 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border-0 bg-transparent px-3 text-md font-semibold text-jade-link outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';

export const eyebrow = 'text-[12px] font-medium tracking-[0.06em] text-slate uppercase';

export type StageState = 'done' | 'current' | 'late' | 'todo';
export type Stage = { key: string; label: string; sub: ReactNode; state: StageState };

const BAR: Record<StageState, string> = { done: 'bg-jade', current: 'bg-jade', late: 'bg-status-critical', todo: 'bg-ring-control' };

/** Five-step strip under the header: a 4px bar, the step name (ticked when done) and one line of context. */
export function StageStrip({ stages, label, onSelect }: { stages: Stage[]; label: string; onSelect?: (key: string) => void }) {
  return (
    <ol aria-label={label} className="m-0 flex list-none gap-3 p-0 max-sm:flex-col">
      {stages.map((s) => {
        const body = (
          <>
            <span className={cn('h-1 rounded-[2px]', BAR[s.state])} />
            <span className={cn('flex items-center gap-1.5 text-md', s.state === 'todo' ? 'font-medium text-slate' : s.state === 'done' ? 'font-medium text-ink' : 'font-semibold text-ink')}>
              {s.state === 'done' && <CheckIcon size={14} className="text-jade-text" strokeWidth={2.4} aria-hidden />}
              {s.label}
              </span>
            <span className={cn('text-[12px] tabular-nums', s.state === 'late' ? 'text-status-critical-text' : 'text-slate')}>{s.sub}</span>
          </>
        );
        return (
          <li key={s.key} aria-current={s.state === 'current' || s.state === 'late' ? 'step' : undefined} className="flex min-w-0 flex-1 flex-col gap-2">
            {onSelect ? <button type="button" onClick={() => onSelect(s.key)} className="flex w-full flex-col gap-2 border-0 bg-transparent p-0 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus">{body}</button> : <span className="flex flex-col gap-2">{body}</span>}
          </li>
        );
      })}
    </ol>
  );
}

/** The header card: eyebrow, mono title with a status pill, one context line, the headline figure, actions, then children (stages). */
export function HeadCard({
  eyebrowText, title, titleNode, mono, pill, context, figureLabel, figure, actions, trailing, children,
}: {
  eyebrowText: string; title: string; /** Replaces the heading text (an editable title). */ titleNode?: ReactNode; mono?: boolean; pill?: { tone: PillTone; text: ReactNode; className?: string }; context: ReactNode; figureLabel: string; figure: ReactNode;
  actions: ReactNode; trailing?: ReactNode; children?: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-5 rounded-card bg-surface px-6 py-5 shadow-[0_0_0_1px_var(--k-ring)] max-sm:px-4">
      <div className="flex items-start gap-6 max-sm:flex-col max-sm:gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className={eyebrow}>{eyebrowText}</span>
          <div className="flex flex-wrap items-center gap-3">
            {titleNode ?? <h1 className={cn('m-0 text-2xl leading-[1.25] font-semibold tracking-[-0.02em]', mono && 'font-mono')}>{title}</h1>}
            {pill && <Pill tone={pill.tone} className={pill.className}>{pill.text}</Pill>}
          </div>
          <span className="text-md text-slate-strong">{context}</span>
        </div>
        <div className="flex flex-none flex-col items-end gap-0.5 max-sm:items-start">
          <span className={eyebrow}>{figureLabel}</span>
          <span className="text-[32px] leading-[1.15] font-semibold tracking-[-0.02em] tabular-nums">{figure}</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {actions}
        {trailing && <><span className="flex-1" />{trailing}</>}
      </div>
      {children}
    </section>
  );
}

/** Three columns: facts (280), main, context (320). Below the xl breakpoint they stack. */
export function DetailGrid({ left, main, right }: { left?: ReactNode; main: ReactNode; right?: ReactNode }) {
  return (
    <div className={cn('grid items-start gap-5', left ? 'grid-cols-[280px_minmax(0,1fr)_320px] max-xl:grid-cols-[minmax(0,1fr)_320px] max-lg:grid-cols-1' : 'grid-cols-[minmax(0,1fr)_320px] max-lg:grid-cols-1')}>
      {left && <div className="max-xl:col-span-2 max-lg:col-span-1">{left}</div>}
      <div className="flex min-w-0 flex-col gap-5">{main}</div>
      {right && <div className="flex min-w-0 flex-col gap-5">{right}</div>}
    </div>
  );
}

/** Card with a 16px title and an optional right-hand action. `gap` is the design's spacing for that card (4, 8 or 12). */
export function DCard({ title, action, gap = 3, children, className }: { title?: string; action?: ReactNode; gap?: 1 | 2 | 3; children: ReactNode; className?: string }) {
  return (
    <section className={cn('flex min-w-0 flex-col rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]', gap === 1 ? 'gap-1' : gap === 2 ? 'gap-2' : 'gap-3', className)}>
      {(title || action) && (
        <div className="flex items-center justify-between">
          {title && <h2 className="m-0 text-lg font-semibold">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** The facts card: "Details" then groups divided by hairlines. */
export function FactsCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
      <h2 className="m-0 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function FactGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 border-t border-divider py-4 first-of-type:mt-0 last:pb-0">
      <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{title}</span>
      {children}
    </div>
  );
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[12px] text-slate">{label}</span>
      <span className="text-md break-words tabular-nums">{children}</span>
    </div>
  );
}

/** One row of an activity or reminder list: a 28px ringed disc with an icon, a line and a quieter line. */
export function FeedItem({ icon, title, sub }: { icon: ReactNode; title: ReactNode; sub?: ReactNode }) {
  return (
    <div className="flex gap-3 py-2">
      <span aria-hidden className="flex size-7 flex-none items-center justify-center rounded-full bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring)]">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-md">{title}</span>
        {sub && <span className="text-[12px] text-slate tabular-nums">{sub}</span>}
      </span>
    </div>
  );
}

/** Inline link to a record in the facts card: icon, then the name in 500 weight. */
export const recordLinkCls = 'inline-flex items-center gap-2 font-medium text-ink no-underline hover:underline';

/** Mono token link such as "Q-00007 v1". */
export const monoLinkCls = 'font-mono text-jade-link no-underline hover:underline';

/** Sunken note block ("Note to customer"). */
export function NoteBlock({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 rounded-[10px] bg-surface-sunken p-3 text-[13px] leading-normal text-slate-strong">
      <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{label}</span>
      {children}
    </div>
  );
}

/** Initials in a 24px disc beside a contact's name. */
export function NameDisc({ name }: { name: string }) {
  const letters = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0]!.toUpperCase()).join('');
  return <span aria-hidden className="flex size-6 flex-none items-center justify-center rounded-full bg-divider text-[12px] font-semibold text-slate-strong">{letters}</span>;
}

const parts = (d: Date, locale: string, o: Intl.DateTimeFormatOptions) => userDateTimeFormat(locale, o).formatToParts(d);
const part = (ps: Intl.DateTimeFormatPart[], type: string) => ps.find((p) => p.type === type)?.value ?? '';
const asDate = (d: string | Date) => (typeof d === 'string' && d.length === 10 ? new Date(`${d}T12:00:00Z`) : new Date(d));

/** The short date the designs use in lists: "12 Dec" (day, then month, whatever the locale). */
export function shortDay(d: string | Date, locale: string, timeZone?: string): string {
  const ps = parts(asDate(d), locale, { day: 'numeric', month: 'short', timeZone: typeof d === 'string' && d.length === 10 ? 'UTC' : timeZone });
  return `${part(ps, 'day')} ${part(ps, 'month')}`;
}

/** "28 Nov, 14:02": short day then 24-hour time. */
export function dayTime(d: string | Date, locale: string, timeZone?: string): string {
  const date = asDate(d);
  const time = parts(date, locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone });
  return `${shortDay(date, locale, timeZone)}, ${part(time, 'hour')}:${part(time, 'minute')}`;
}
