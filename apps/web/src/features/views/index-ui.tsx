'use client';

import type { ReactNode } from 'react';
import { cn } from '@kasuwa/ui';

/** Shared metrics of the record-index header: values are the Relay record-index designs'. */
export const idxBtn =
  'inline-flex h-8 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border border-ring-control bg-surface px-3 text-md font-medium text-ink outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';
export const idxPrimary =
  'inline-flex h-8 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] bg-jade px-3 text-md font-semibold text-fg-on-primary shadow-[inset_0_1px_0_rgb(255_255_255/0.18)] outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 disabled:opacity-50';
export const idxChip =
  'inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] bg-surface px-3 text-[13px] font-medium text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-focus';
export const idxChipOn = 'bg-jade-tint font-semibold text-jade-text shadow-[inset_0_0_0_1px_var(--k-jade)] hover:bg-jade-tint';

export type SegItem<V extends string> = { value: V; label: ReactNode; testId?: string };

/** The view switch / rows-per-page control: a 2px-padded track with a raised active tab. */
export function Segmented<V extends string>({ items, value, onChange, label, size = 28 }: { items: SegItem<V>[]; value: V | undefined; onChange: (v: V) => void; label: string; size?: 24 | 28 }) {
  return (
    <div role="tablist" aria-label={label} className="inline-flex shrink-0 gap-0.5 rounded-[9px] bg-seg-track p-0.5">
      {items.map((it) => {
        const on = it.value === value;
        return (
          <button
            key={it.value}
            type="button"
            role="tab"
            aria-selected={on}
            data-testid={it.testId}
            onClick={() => onChange(it.value)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-[8px] px-3 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-focus',
              size === 24 ? 'h-6' : 'h-7',
              on ? 'bg-surface font-semibold text-ink shadow-[0_1px_2px_rgb(11_15_23/0.08),0_0_0_1px_rgb(11_15_23/0.04)]' : 'font-medium text-slate-strong hover:text-ink',
            )}
          >
            {it.label}
          </button>
        );
      })}
    </div>
  );
}
