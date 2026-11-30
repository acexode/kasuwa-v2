'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@kasuwa/ui';

/**
 * Pieces the Integrations settings pages share (settings-integrations design). Tokens only; `cn` does not
 * resolve Tailwind conflicts, so every variant is a full class list.
 */

const MARK_COLOURS = ['bg-chart-1', 'bg-chart-2', 'bg-chart-3', 'bg-chart-4', 'bg-chart-5', 'bg-chart-6'];
const hash = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

/** Rounded square with the first letter of an app, workspace or provider; the colour is stable per name. */
export function LetterMark({ name, size = 40, className }: { name: string; size?: 32 | 40; className?: string }) {
  return (
    <span aria-hidden className={cn('flex flex-none items-center justify-center rounded-[10px] font-bold text-white', MARK_COLOURS[hash(name) % MARK_COLOURS.length], size === 40 ? 'size-10 text-lg' : 'size-8 text-md', className)}>
      {name.trim().charAt(0).toUpperCase() || '#'}
    </span>
  );
}

export type LinkTab = { key: string; label: string; count?: number; href: string };
/** Tab strip whose tabs are pages (each is a link); the active one gets the jade underline. */
export function LinkTabs({ active, label, tabs }: { active: string; label: string; tabs: LinkTab[] }) {
  return (
    <nav aria-label={label} className="flex gap-6 overflow-x-auto border-b border-ring">
      {tabs.map((tab) => {
        const on = tab.key === active;
        return (
          <Link
            key={tab.key}
            href={tab.href}
            aria-current={on ? 'page' : undefined}
            className={cn('inline-flex h-10 items-center gap-1.5 whitespace-nowrap text-[14px] no-underline outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'font-semibold text-ink shadow-[inset_0_-2px_0_var(--k-jade)]' : 'font-medium text-slate-strong')}
          >
            {tab.label}
            {tab.count !== undefined && <span className="font-medium text-slate tabular-nums">{tab.count}</span>}
          </Link>
        );
      })}
    </nav>
  );
}

/** Same strip for tabs that swap content on the page. */
export function ButtonTabs<K extends string>({ value, onChange, label, tabs }: { value: K; onChange: (k: K) => void; label: string; tabs: { key: K; label: string; count?: number }[] }) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-6 overflow-x-auto border-b border-ring">
      {tabs.map((tab) => {
        const on = tab.key === value;
        return (
          <button
            key={tab.key}
            role="tab"
            type="button"
            aria-selected={on}
            onClick={() => onChange(tab.key)}
            className={cn('inline-flex h-10 items-center gap-1.5 whitespace-nowrap border-0 bg-transparent p-0 text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'font-semibold text-ink shadow-[inset_0_-2px_0_var(--k-jade)]' : 'font-medium text-slate-strong')}
          >
            {tab.label}
            {tab.count !== undefined && <span className="font-medium text-slate tabular-nums">{tab.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Dark code block (CLI steps, function source, test output). */
export function CodeBlock({ children, label }: { children: ReactNode; label?: string }) {
  return <pre aria-label={label} className="m-0 overflow-x-auto rounded-[12px] bg-rail px-5 py-4 font-mono text-[13px] leading-[1.7] text-rail-text-strong">{children}</pre>;
}

/** Small monospace chip: event names, channels. */
export function MonoChip({ children }: { children: ReactNode }) {
  return <span className="inline-flex h-6 items-center rounded-tag bg-divider px-2 font-mono text-[12px] whitespace-nowrap text-slate-strong">{children}</span>;
}

/** Quiet text link in the jade of the design ("Developer docs"). */
export const jadeLink = 'inline-flex w-fit text-md font-semibold text-jade-link no-underline hover:underline';

/** `1,234 ms` style short durations. */
export const ms = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${Math.round(n)} ms`);
