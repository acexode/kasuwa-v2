'use client';

import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, OfflineIcon } from '../icons';
import { type ReactNode } from 'react';
import { cn } from '../lib/cn';
import { Button, focusRing, type ButtonProps } from './actions';

/* Components from the Kasuwa component pages that had no home in the kit yet. */

export type SegmentedControlProps = {
  value: string;
  onValueChange: (v: string) => void;
  options: { value: string; label: ReactNode; disabled?: boolean }[];
  'aria-label': string;
  className?: string;
};

/** Form segmented control: 2-4 mutually exclusive values. Radio semantics; arrow keys move the selection. */
export function SegmentedControl({ value, onValueChange, options, className, ...rest }: SegmentedControlProps) {
  const enabled = options.filter((o) => !o.disabled);
  return (
    <div role="radiogroup" aria-label={rest['aria-label']} className={cn('inline-flex overflow-hidden rounded-[var(--k-ctl-r)] shadow-[inset_0_0_0_1px_var(--k-ring-control)]', className)}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={o.disabled}
            tabIndex={on ? 0 : -1}
            onClick={() => onValueChange(o.value)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
              e.preventDefault();
              const i = enabled.findIndex((x) => x.value === value);
              const next = enabled[(i + (e.key === 'ArrowRight' ? 1 : -1) + enabled.length) % enabled.length];
              if (next) onValueChange(next.value);
            }}
            className={cn('h-[var(--k-ctl-h-sm)] px-3 text-base transition-colors disabled:cursor-not-allowed disabled:text-text-disabled', focusRing, on ? 'bg-jade font-semibold text-fg-on-primary' : 'font-medium text-ink hover:bg-seg-track')}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export type StatusTone = 'available' | 'oncall' | 'wrap' | 'offline' | 'critical';
const statusCls: Record<StatusTone, [string, string]> = {
  available: ['bg-status-available-tint text-status-available-text', 'bg-status-available'],
  oncall: ['bg-status-oncall-tint text-status-oncall-text', 'bg-status-oncall'],
  wrap: ['bg-status-wrap-tint text-status-wrap-text', 'bg-status-wrap'],
  offline: ['bg-status-offline-tint text-status-offline-text', 'bg-status-offline-dot'],
  critical: ['bg-status-critical-tint text-status-critical-text', 'bg-status-critical'],
};

/** Agent or live-system state. Not interactive; user-defined values use Tag. */
export function StatusChip({ tone, children, className }: { tone: StatusTone; children: ReactNode; className?: string }) {
  const [box, dot] = statusCls[tone];
  return (
    <span className={cn('inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-sm font-medium', box, className)}>
      <span aria-hidden className={cn('size-2 rounded-full', dot)} />
      {children}
    </span>
  );
}

/** One figure with context and an optional delta. */
export function Stat({ label, value, delta, tone = 'neutral', className }: { label: string; value: ReactNode; delta?: ReactNode; tone?: 'positive' | 'negative' | 'neutral'; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-1 rounded-card bg-surface p-[var(--k-card-pad)] shadow-[var(--k-shadow-card)]', className)}>
      <span className="k-type-eyebrow text-slate">{label}</span>
      <span className="k-type-kpi text-ink">{value}</span>
      {delta != null && <span className={cn('text-sm font-medium tabular-nums', tone === 'positive' ? 'text-money-pos' : tone === 'negative' ? 'text-money-neg' : 'text-slate')}>{delta}</span>}
    </div>
  );
}

/** Numbered pager for exports, logs and portal lists. */
export function Pagination({ page, pageCount, onPageChange, labels }: { page: number; pageCount: number; onPageChange: (p: number) => void; labels?: { prev: string; next: string; nav: string } }) {
  const l = labels ?? { prev: 'Previous page', next: 'Next page', nav: 'Pagination' };
  const pages = Array.from({ length: pageCount }, (_, i) => i + 1).filter((n) => n === 1 || n === pageCount || Math.abs(n - page) <= 1);
  return (
    <nav aria-label={l.nav} className="inline-flex items-center gap-1">
      <Button variant="ghost" size="sm" aria-label={l.prev} disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
        <ChevronLeftIcon size={14} aria-hidden />
      </Button>
      {pages.map((n, i) => (
        <span key={n} className="inline-flex items-center gap-1">
          {i > 0 && pages[i - 1] !== n - 1 && <span aria-hidden className="text-slate">…</span>}
          <button
            type="button"
            aria-current={n === page ? 'page' : undefined}
            onClick={() => onPageChange(n)}
            className={cn('h-[var(--k-ctl-h-sm)] min-w-[var(--k-ctl-h-sm)] rounded-seg px-2 text-base tabular-nums', focusRing, n === page ? 'bg-seg-track font-semibold text-ink' : 'text-slate-strong hover:bg-seg-track')}
          >
            {n}
          </button>
        </span>
      ))}
      <Button variant="ghost" size="sm" aria-label={l.next} disabled={page >= pageCount} onClick={() => onPageChange(page + 1)}>
        <ChevronRightIcon size={14} aria-hidden />
      </Button>
    </nav>
  );
}

/** Wizard progress, 3-5 steps. */
export function Stepper({ steps, current, label = 'Progress' }: { steps: string[]; current: number; label?: string }) {
  return (
    <ol aria-label={label} className="flex items-center gap-2">
      {steps.map((s, i) => (
        <li key={s} aria-current={i === current ? 'step' : undefined} className="flex items-center gap-2">
          <span className={cn('flex size-6 items-center justify-center rounded-full text-sm font-semibold tabular-nums', i < current ? 'bg-jade text-fg-on-primary' : i === current ? 'bg-jade-tint text-jade-text shadow-[inset_0_0_0_1px_var(--k-marker-edge)]' : 'bg-seg-track text-slate')}>{i + 1}</span>
          <span className={cn('text-base', i === current ? 'font-semibold text-ink' : 'text-slate')}>{s}</span>
          {i < steps.length - 1 && <span aria-hidden className="h-px w-6 bg-ring-control" />}
        </li>
      ))}
    </ol>
  );
}

/** Primary action plus a caret for variants. `menu` wraps the caret in a menu trigger (e.g. DropdownMenu). */
export function SplitButton({ children, menu, menuLabel = 'More options', ...rest }: Omit<ButtonProps, 'variant'> & { menu?: (trigger: ReactNode) => ReactNode; menuLabel?: string }) {
  const caret = (
    <Button variant="primary" aria-label={menuLabel} className="rounded-l-none border-l border-fg-on-primary/25 !px-2">
      <ChevronDownIcon size={14} aria-hidden />
    </Button>
  );
  return (
    <span className="inline-flex">
      <Button variant="primary" className="rounded-r-none" {...rest}>{children}</Button>
      {menu ? menu(caret) : caret}
    </span>
  );
}

/** Persistent connection bar; announced politely and stays until the connection returns. */
export function OfflineBar({ children }: { children: ReactNode }) {
  return (
    <div role="status" aria-live="polite" className="flex items-center gap-2 bg-rail px-4 py-2 text-base font-medium text-rail-text-strong">
      <OfflineIcon size={14} aria-hidden />
      {children}
    </div>
  );
}
