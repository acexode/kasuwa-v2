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

const toastIcon = { default: InfoIcon, success: QaIcon, error: OctagonAlert, warning: WarningIcon } as const;
const toastColor = { default: 'text-slate-strong', success: 'text-jade-text', error: 'text-status-critical-text', warning: 'text-champagne-text' } as const;

/** Mount once in the app shell. */
export function Toaster({ dismissLabel = 'Dismiss' }: { dismissLabel?: string }) {
  const list = useSyncExternalStore(subscribe, () => items, () => items);
  return (
    <RToast.Provider swipeDirection="right">
      {list.map((t) => {
        const variant = t.variant ?? 'default';
        const I = toastIcon[variant];
        return (
          <RToast.Root
            key={t.id}
            duration={t.duration === 0 ? Infinity : (t.duration ?? 5000)}
            onOpenChange={(o) => !o && dismissToast(t.id)}
            type={variant === 'error' ? 'foreground' : 'background'}
            className="flex w-full items-start gap-2 rounded-card bg-surface p-3 shadow-[var(--k-shadow-overlay)] animate-[k-pop-in_.12s_ease-out] motion-reduce:animate-none"
          >
            <I size={16} className={cn('mt-0.5 shrink-0', toastColor[variant])} aria-hidden />
            <div className="min-w-0 flex-1">
              <RToast.Title className="text-base font-medium">{t.title}</RToast.Title>
              {t.description && <RToast.Description className="text-base text-fg-muted">{t.description}</RToast.Description>}
            </div>
            {t.action && (
              <RToast.Action altText={t.action.label} asChild>
                <Button size="sm" onClick={t.action.onClick}>
                  {t.action.label}
                </Button>
              </RToast.Action>
            )}
            <RToast.Close aria-label={dismissLabel} className="rounded-chip text-slate hover:text-ink focus-visible:outline-2 focus-visible:outline-focus">
              <CloseIcon size={14} />
            </RToast.Close>
          </RToast.Root>
        );
      })}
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
        'h-4 animate-[k-shimmer_1.6s_linear_infinite] rounded-chip bg-[linear-gradient(90deg,var(--k-skeleton-from)_25%,var(--k-skeleton-to)_50%,var(--k-skeleton-from)_75%)] bg-[length:200%_100%] motion-reduce:animate-none',
        className,
      )}
      {...rest}
    />
  );
}

/** Use only for in-button / inline waits; prefer Skeleton for page content. */
export function Spinner({ size = 16, label = 'Loading' }: { size?: number; label?: string }) {
  return <SpinnerIcon size={size} role="status" aria-label={label} className="animate-spin text-slate motion-reduce:animate-none" />;
}

/* ---------- EmptyState / Banner / ProgressBar ---------- */
export type EmptyStateProps = { icon?: ReactNode; title: string; description?: string; action?: ReactNode; className?: string };

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center gap-2 px-6 py-12 text-center', className)}>
      {icon && <div className="flex size-10 items-center justify-center rounded-full bg-jade-tint text-jade-text">{icon}</div>}
      <h3 className="text-md font-semibold text-ink">{title}</h3>
      {description && <p className="max-w-sm text-base text-slate">{description}</p>}
      {action}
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
