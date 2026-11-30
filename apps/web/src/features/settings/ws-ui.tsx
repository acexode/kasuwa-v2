'use client';

import type { ReactNode } from 'react';
import { CloseIcon, MoreIcon, PlusIcon, cn } from '@kasuwa/ui';
import { relChip } from '@/features/relay/relay-ui';

/** Small pieces the Workspace settings pages share (settings-workspace design). Tokens only; every variant is a full class list. */

/** Removable token: a grey pill with a small ×. `lead` adds the default star the design puts on the first language. */
export function TokenChip({ children, onRemove, removeLabel, className }: { children: ReactNode; onRemove?: () => void; removeLabel?: string; className?: string }) {
  return (
    <span className={cn('inline-flex h-7 max-w-full items-center gap-1.5 rounded-full bg-seg-track px-3 text-[13px] font-medium text-ink', className)}>
      <span className="truncate">{children}</span>
      {onRemove ? (
        <button type="button" aria-label={removeLabel} onClick={onRemove} className="inline-flex size-4 flex-none items-center justify-center rounded-full text-slate outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-focus">
          <CloseIcon size={10} aria-hidden />
        </button>
      ) : null}
    </span>
  );
}

/** Outlined "+ Add ..." pill that sits after a run of tokens. */
export function AddChip({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cn(relChip, '!h-7 !rounded-full text-slate-strong')}>
      <PlusIcon size={12} aria-hidden />
      {children}
    </button>
  );
}

/** The quiet "..." trigger used at the end of rows. */
export const moreBtnCls = 'inline-flex size-8 flex-none items-center justify-center rounded-nav text-slate outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus';
export function MoreGlyph() {
  return <MoreIcon size={16} aria-hidden />;
}

/** A bordered row inside a settings block (domain, SSO provider, approval step). */
export function RowBox({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex min-w-0 items-center gap-3 rounded-menu bg-surface px-4 py-3 shadow-[inset_0_0_0_1px_var(--k-ring)]', className)}>{children}</div>;
}

/** Label/value line of the "About" cards. */
export function KeyValue({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 text-[14px]">
      <span className="text-slate-strong">{label}</span>
      <span className={cn('min-w-0 truncate text-right', mono ? 'font-mono text-[12px]' : 'text-ink')}>{children}</span>
    </div>
  );
}

/** Short date as the designs write it ("3 Mar 2026"). */
export function dateLabel(iso: string | null | undefined, locale: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(locale === 'en' ? 'en-GB' : locale, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** "2 min ago" / "3 d ago" style text from an instant; falls back to a date after a month. */
export function agoLabel(iso: string | null | undefined, now: number, labels: { now: string; min: (n: number) => string; hour: (n: number) => string; day: (n: number) => string }, locale: string): string {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const mins = Math.max(0, Math.floor((now - t) / 60000));
  if (mins < 1) return labels.now;
  if (mins < 60) return labels.min(mins);
  const hours = Math.floor(mins / 60);
  if (hours < 24) return labels.hour(hours);
  const days = Math.floor(hours / 24);
  if (days < 30) return labels.day(days);
  return dateLabel(iso, locale);
}
