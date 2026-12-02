'use client';

import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, DropdownMenu, SearchIcon, cn } from '@kasuwa/ui';

/**
 * Shared pieces of the redesigned working screens (payments, catalogue, forecast; the Relay "six screens" designs).
 * Sizes and weights are the designs' own, so every screen reads as one family.
 */

export const relBtn =
  'inline-flex h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border border-ring-control bg-surface px-3 text-md font-medium text-ink outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';
export const relPrimary =
  'inline-flex h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] bg-jade px-3 text-md font-semibold text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.18)] outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 disabled:opacity-50';
/** 32px outlined control (filters, period picker, small row buttons). */
const relChipBase = 'inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] px-3 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-focus';
export const relChip = `${relChipBase} bg-surface font-medium text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:bg-surface-sunken`;
/** The chosen/active chip. A full class list: `cn` does not resolve Tailwind conflicts, so it must not be layered on relChip. */
export const relChipOn = `${relChipBase} bg-jade-tint font-semibold text-jade-text shadow-[inset_0_0_0_1px_var(--k-jade)] hover:bg-jade-tint`;
export const relRowBtn =
  'inline-flex h-8 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border border-ring-control bg-surface px-3 text-md font-medium text-ink outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus';

/** Page frame: the designs' 32px gutter and 20px rhythm. */
export function RelayPage({ children }: { children: ReactNode }) {
  return <div className="flex min-h-full flex-col gap-5 px-8 pt-6 pb-8 leading-[normal] max-sm:gap-4 max-sm:px-4 max-sm:pt-4 max-sm:pb-6">{children}</div>;
}

export type Crumb = string | { label: string; href: string };

export function Crumbs({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-[13px] text-slate">
      {items.map((item, i) => {
        const label = typeof item === 'string' ? item : item.label;
        const last = i === items.length - 1;
        return (
          <span key={label} className="flex items-center gap-2">
            {i > 0 && <ChevronRightIcon size={12} aria-hidden />}
            {typeof item !== 'string' && !last ? <Link href={item.href} className="text-slate no-underline hover:text-ink">{label}</Link> : <span aria-current={last ? 'page' : undefined} className={last ? 'font-medium text-ink' : ''}>{label}</span>}
          </span>
        );
      })}
    </nav>
  );
}

export function RelayHeader({ title, count, subtitle, actions }: { title: string; count?: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end gap-4">
      <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-1">
        <div className="flex items-baseline gap-3">
          <h1 className="m-0 text-2xl leading-[1.25] font-semibold tracking-[-0.02em]">{title}</h1>
          {count !== undefined && <span className="text-lg font-medium text-slate tabular-nums">{count}</span>}
        </div>
        {subtitle && <span className="text-md text-slate tabular-nums">{subtitle}</span>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export type StatItem = { key: string; label: string; value: ReactNode; sub: ReactNode; attention?: boolean };

/** The row of totals: eyebrow, 24px figure, one line of context. `attention` adds the champagne left edge. */
export function StatCards({ items }: { items: StatItem[] }) {
  return (
    <div className="flex gap-4 max-lg:flex-wrap">
      {items.map((s) => (
        <div
          key={s.key}
          className={cn(
            'flex min-w-0 flex-1 flex-col gap-1 rounded-card bg-surface px-5 py-4 max-lg:min-w-[calc(50%-8px)]',
            s.attention ? 'shadow-[0_0_0_1px_var(--k-ring),inset_2px_0_0_var(--k-champagne)]' : 'shadow-[0_0_0_1px_var(--k-ring)]',
          )}
        >
          <span className="text-[12px] font-medium tracking-[0.06em] text-slate uppercase">{s.label}</span>
          <span className="text-2xl font-semibold tracking-[-0.02em] tabular-nums">{s.value}</span>
          <span className={cn('text-[13px] tabular-nums', s.attention ? 'text-champagne-text' : 'text-slate')}>{s.sub}</span>
        </div>
      ))}
    </div>
  );
}

export type RelayTab = { key: string; label: string; count?: number | string };

export function RelayTabs({ tabs, value, onChange, label }: { tabs: RelayTab[]; value: string; onChange: (k: string) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-6 overflow-x-auto border-b border-ring">
      {tabs.map((tab) => {
        const on = tab.key === value;
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(tab.key)}
            className={cn('inline-flex h-10 items-center gap-1.5 text-[14px] whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'font-semibold text-ink shadow-[inset_0_-2px_0_var(--k-jade)]' : 'font-medium text-slate-strong')}
          >
            {tab.label}
            {tab.count !== undefined && <span className="font-medium text-slate tabular-nums">{tab.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** White rounded surface with the 1px ring; tables sit inside with `overflow-hidden`. */
export function Surface({ children, className, as: Tag = 'section' }: { children: ReactNode; className?: string; as?: 'section' | 'div' }) {
  return <Tag className={cn('min-w-0 overflow-hidden rounded-card bg-surface shadow-[0_0_0_1px_var(--k-ring)]', className)}>{children}</Tag>;
}

/** Card with a 16px title and an optional link on the right (side column of the payments page). */
export function SideCard({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
      <div className="flex items-baseline justify-between">
        <span className="text-lg font-semibold">{title}</span>
        {action}
      </div>
      {children}
    </section>
  );
}

export const gridRow = (cols: string): CSSProperties => ({ gridTemplateColumns: cols });

/** Header row of a design table: 36px, sunken, 12px tracked caps. */
export function HeadRow({ cols, children }: { cols: string; children: ReactNode }) {
  return (
    <div role="row" style={gridRow(cols)} className="grid h-[37px] items-center gap-3 border-b border-ring bg-surface-sunken px-4 text-[12px] font-medium tracking-[0.06em] text-slate uppercase">
      {children}
    </div>
  );
}

export function BodyRow({ cols, children, className, min = 48, onClick }: { cols: string; children: ReactNode; className?: string; min?: number; onClick?: () => void }) {
  return (
    <div role="row" style={{ ...gridRow(cols), minHeight: min + 1 }} onClick={onClick} className={cn('grid items-center gap-3 border-b border-divider px-4 text-[14px]', className)}>
      {children}
    </div>
  );
}

export type PillTone = 'jade' | 'neutral' | 'champagne' | 'critical';
const PILL: Record<PillTone, string> = {
  jade: 'bg-jade-tint text-jade-text',
  neutral: 'bg-divider text-slate-strong',
  champagne: 'bg-champagne-tint text-champagne-text',
  critical: 'bg-status-critical-tint text-status-critical-text',
};

export function Pill({ tone = 'jade', children, className }: { tone?: PillTone; children: ReactNode; className?: string }) {
  return <span className={cn('inline-flex h-6 flex-none items-center gap-1 justify-self-start rounded-full px-2 text-[12px] font-semibold whitespace-nowrap tabular-nums', PILL[tone], className)}>{children}</span>;
}

export type SegOption<V extends string> = { value: V; label: string };

/** Track with a raised active tab; `size` is the tab height. */
export function Seg<V extends string>({ options, value, onChange, label, size = 28, className }: { options: SegOption<V>[]; value: V; onChange: (v: V) => void; label: string; size?: 28 | 32; className?: string }) {
  return (
    <div role="tablist" aria-label={label} className={cn('inline-flex flex-none gap-0.5 rounded-[9px] bg-seg-track p-0.5', className)}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(o.value)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-[8px] px-3 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-focus',
              size === 32 ? 'h-8' : 'h-7',
              on ? 'bg-surface font-semibold text-ink shadow-[0_1px_2px_rgb(11_15_23/0.08),0_0_0_1px_rgb(11_15_23/0.04)]' : 'font-medium text-slate-strong',
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Mono token text such as SKUs and references. */
export const monoCls = 'font-mono text-[13px]';

export type ChipOption = { value: string; label: string };

/** One filter chip: a closed list of choices; the "any" row clears it. A chosen chip takes the jade look and shows the choice. */
export function FilterChip({ label, value, options, onChange, anyLabel, prefix, idle, icon }: { label: string; value: string; options: ChipOption[]; onChange: (v: string) => void; anyLabel?: string; prefix?: boolean; idle?: string; icon?: ReactNode }) {
  const chosen = options.find((o) => o.value === value);
  const mark = (on: boolean) => (on ? <CheckIcon size={14} /> : <span className="size-3.5" />);
  return (
    <DropdownMenu
      trigger={
        <button type="button" className={chosen ? relChipOn : relChip}>
          {icon}{chosen ? (prefix === false ? chosen.label : `${label}: ${chosen.label}`) : (idle ?? label)}
          <ChevronDownIcon size={12} aria-hidden />
        </button>
      }
      items={[...(anyLabel ? [{ label: anyLabel, icon: mark(value === ''), onSelect: () => onChange('') }] : []), ...options.map((o) => ({ label: o.label, icon: mark(o.value === value), onSelect: () => onChange(o.value) }))]}
    />
  );
}

/** 32px search field with the hint key on the right (the designs show "/"). */
export function SearchBox({ value, onChange, placeholder, hint, className }: { value: string; onChange: (v: string) => void; placeholder: string; hint?: string; className?: string }) {
  return (
    <label className={cn('flex h-8 w-[280px] items-center gap-2 rounded-[8px] bg-surface px-3 text-[13px] text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)] max-sm:w-full', className)}>
      <SearchIcon size={14} aria-hidden />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="min-w-0 flex-1 bg-transparent text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate" />
      {hint && <span className={monoHint}>{hint}</span>}
    </label>
  );
}
const monoHint = 'font-mono text-[12px] text-slate';

/** Card with an icon, a 16px title and a quiet note on the right; rows inside are divided by hairlines (the knowledge and survey designs). */
export function InsightCard({ icon, title, aside, children, className }: { icon?: ReactNode; title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('flex min-w-0 flex-col gap-2 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]', className)}>
      <div className="flex items-center gap-2">
        {icon && <span className="text-slate-strong">{icon}</span>}
        <h2 className="m-0 flex-1 text-lg font-semibold">{title}</h2>
        {aside && <span className="text-[13px] text-slate">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

/** 24px initials disc used for people in tables. */
export function Initials({ name }: { name: string }) {
  const letters = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0]!.toUpperCase()).join('');
  return <span aria-hidden title={name} className="inline-flex size-6 flex-none items-center justify-center rounded-full bg-divider text-[12px] font-semibold text-slate-strong">{letters}</span>;
}

/** Rounded track with a coloured fill; `pct` 0-100. */
export function Meter({ pct, tone, height = 6, className }: { pct: number; tone: string; height?: 6 | 12; className?: string }) {
  return (
    <span className={cn('block flex-1 overflow-hidden rounded-[3px] bg-divider', className)} style={{ height }}>
      <span className={cn('block h-full rounded-[3px]', tone)} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </span>
  );
}
