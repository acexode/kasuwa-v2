'use client';

import * as RProgress from '@radix-ui/react-progress';
import * as RToast from '@radix-ui/react-toast';
import { OctagonAlert } from 'lucide-react';
import { CloseIcon, InfoIcon, QaIcon, SpinnerIcon, WarningIcon } from '../icons';
import { useSyncExternalStore, type HTMLAttributes, type ReactNode } from 'react';
import { cn } from '../lib/cn';
import { Button } from './actions';

/* ---------- Toast (imperative) ---------- */
export type ToastVariant = 'default' | 'success' | 'error' | 'warning';
export type ToastInput = {
  title: string;
  description?: string;
  variant?: ToastVariant;
  action?: { label: string; onClick: () => void };
  /** ms; default 5000, 0 = sticky. */
  duration?: number;
};
type ToastItem = ToastInput & { id: number };

let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Show a toast from anywhere (no hook needed). Returns its id. */
export function toast(t: ToastInput): number {
  const id = nextId++;
  items = [...items, { ...t, id }];
  emit();
  return id;
}
export function dismissToast(id: number) {
  items = items.filter((i) => i.id !== id);
  emit();
}
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

/** Patterns 09: at most 3 toasts, newest at the bottom; older ones collapse into "+N more". */
export const TOAST_MAX = 3;
/** Patterns 05: undo toasts stay 6 s; Radix pauses the timer while hovered or focused. */
export const TOAST_DURATION = 6000;

const toastIcon = { error: OctagonAlert, warning: WarningIcon } as const;

/** Mount once in the app shell. */
export function Toaster({ dismissLabel = 'Dismiss', moreLabel = (n: number) => `+${n} more` }: { dismissLabel?: string; moreLabel?: (n: number) => string }) {
  const list = useSyncExternalStore(subscribe, () => items, () => items);
  const hidden = Math.max(0, list.length - TOAST_MAX);
  const shown = list.slice(hidden);
  return (
    <RToast.Provider swipeDirection="right" duration={TOAST_DURATION}>
      {shown.map((t) => {
        const variant = t.variant ?? 'default';
        const I = variant === 'error' || variant === 'warning' ? toastIcon[variant] : null;
        return (
          <RToast.Root
            key={t.id}
            duration={t.duration === 0 ? Infinity : (t.duration ?? TOAST_DURATION)}
            onOpenChange={(o) => !o && dismissToast(t.id)}
            type={variant === 'error' ? 'foreground' : 'background'}
            data-variant={variant}
            className="flex min-h-12 w-full items-center gap-3 rounded-[10px] bg-toast-bg px-4 py-2 text-toast-fg shadow-[var(--k-shadow-overlay)] data-[state=closed]:animate-[k-fade-out_var(--k-dur-component-exit)_var(--k-ease-exit)_forwards] data-[state=open]:animate-[k-rise-in_var(--k-dur-component)_var(--k-ease-enter)] motion-reduce:animate-none"
          >
            {I && <I size={16} className={cn('shrink-0', variant === 'error' ? 'text-[#F2878A]' : 'text-champagne')} aria-hidden />}
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <RToast.Title className="text-base font-medium">{t.title}</RToast.Title>
              {t.description && <RToast.Description className="text-base text-rail-text">{t.description}</RToast.Description>}
            </div>
            {t.action && (
              <RToast.Action altText={t.action.label} asChild>
                <button type="button" onClick={t.action.onClick} className="shrink-0 rounded-chip text-base font-semibold text-toast-action hover:underline focus-visible:outline-2 focus-visible:outline-focus">
                  {t.action.label}
                </button>
              </RToast.Action>
            )}
            <RToast.Close aria-label={dismissLabel} className="shrink-0 rounded-chip text-rail-label hover:text-toast-fg focus-visible:outline-2 focus-visible:outline-focus">
              <CloseIcon size={14} />
            </RToast.Close>
          </RToast.Root>
        );
      })}
      {hidden > 0 && <div style={{ bottom: `calc(0.75rem + ${shown.length * 3.5}rem)` }} className="fixed right-3 z-toast rounded-chip bg-toast-bg px-2 py-0.5 text-sm text-rail-text">{moreLabel(hidden)}</div>}
      <RToast.Viewport className="fixed right-3 bottom-3 z-toast flex w-[calc(100%-1.5rem)] max-w-sm flex-col gap-2 outline-none max-md:bottom-16" />
    </RToast.Provider>
  );
}

/* ---------- Skeleton / Spinner ---------- */
export function Skeleton({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden
      className={cn(
        'k-skeleton h-4 rounded-chip bg-[linear-gradient(90deg,var(--k-skeleton-from)_25%,var(--k-skeleton-to)_50%,var(--k-skeleton-from)_75%)] bg-[length:200%_100%]',
        className,
      )}
      {...rest}
    />
  );
}

/** Table-shaped placeholder rows: same row height and column rhythm as the data, so nothing jumps when rows land. */
export function SkeletonRows({ count = 4, className }: { count?: number; className?: string }) {
  return (
    <div role="status" aria-busy className={cn('flex flex-col', className)}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex h-[var(--k-row-h,40px)] items-center gap-3 border-b border-divider px-3">
          <Skeleton className="size-6 shrink-0 rounded-full" />
          <Skeleton className="h-3.5 w-1/3" />
          <Skeleton className="ml-auto h-3.5 w-1/6" />
        </div>
      ))}
    </div>
  );
}

/** Use only for in-button / inline waits; prefer Skeleton for page content. */
export function Spinner({ size = 16, label = 'Loading' }: { size?: number; label?: string }) {
  return <SpinnerIcon size={size} role="status" aria-label={label} className="k-spin text-slate" />;
}

/* ---------- EmptyState / Banner / ProgressBar ---------- */
export type EmptyStateProps = {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
  /** `start` is the pattern card (tile, left aligned); `center` is the record-index page state (bare icon or art, centred). */
  align?: 'start' | 'center';
};

export function EmptyState({ icon, title, description, action, className, align = 'start' }: EmptyStateProps) {
  if (align === 'center') {
    return (
      <div className={cn('flex flex-col items-center gap-3 px-6 py-20 text-center', className)}>
        {icon && <span className="text-slate">{icon}</span>}
        <h2 className="mt-2 text-[20px] font-semibold tracking-[-0.01em] text-ink">{title}</h2>
        {description && <p className="max-w-[440px] text-base leading-[1.55] text-slate-strong">{description}</p>}
        {action && <div className="mt-1.5 flex items-center gap-2">{action}</div>}
      </div>
    );
  }
  // Patterns 02: neutral 48 px tile, one bold line, one sentence, one or two actions; no decoration.
  return (
    <div className={cn('flex justify-center px-6 py-12', className)}>
     <div className="flex w-full max-w-[340px] flex-col items-start gap-3">
      {icon && <span className="flex size-12 flex-none items-center justify-center rounded-[12px] bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring)]">{icon}</span>}
      <h3 className="text-md font-semibold text-ink">{title}</h3>
      {description && <p className="text-base leading-normal text-slate-strong">{description}</p>}
      {action && <div className="flex items-center gap-2">{action}</div>}
     </div>
    </div>
  );
}

export type BannerTone = 'info' | 'success' | 'warning' | 'danger';
const bannerCls: Record<BannerTone, string> = {
  // Surface with a 2px edge in the tone colour, as on the Feedback page.
  info: 'text-slate-strong shadow-[inset_2px_0_0_var(--k-slate-strong),0_0_0_1px_var(--k-ring)]',
  success: 'text-jade-text shadow-[inset_2px_0_0_var(--k-marker-edge),0_0_0_1px_var(--k-ring)]',
  warning: 'text-champagne-text shadow-[inset_2px_0_0_var(--k-champagne),0_0_0_1px_var(--k-ring)]',
  danger: 'text-status-critical-text shadow-[inset_2px_0_0_var(--k-danger),0_0_0_1px_var(--k-ring)]',
};
const bannerIcon = { info: InfoIcon, success: QaIcon, warning: WarningIcon, danger: OctagonAlert } as const;

export type BannerProps = { tone?: BannerTone; title?: string; children?: ReactNode; action?: ReactNode; className?: string };

export function Banner({ tone = 'info', title, children, action, className }: BannerProps) {
  const I = bannerIcon[tone];
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cn('flex min-h-[var(--k-ctl-h-sm)] items-start gap-2 rounded-control bg-surface py-2 pr-3 pl-3.5 text-base', bannerCls[tone], className)}>
      <I size={16} className="mt-0.5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 text-ink">
        {title && <div className="font-medium">{title}</div>}
        {children}
      </div>
      {action}
    </div>
  );
}

export type ProgressBarProps = { value: number; max?: number; label?: string; className?: string };

export function ProgressBar({ value, max = 100, label, className }: ProgressBarProps) {
  return (
    <RProgress.Root value={value} max={max} aria-label={label} className={cn('h-1.5 w-full overflow-hidden rounded-full bg-seg-track', className)}>
      <RProgress.Indicator className="h-full bg-jade transition-[width] motion-reduce:transition-none" style={{ width: `${Math.min(100, (value / max) * 100)}%` }} />
    </RProgress.Root>
  );
}
