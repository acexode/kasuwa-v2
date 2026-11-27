'use client';

import type { ReactNode } from 'react';

/** The sales and marketing page header from the designs: gold eyebrow, 32px title, one summary line, actions on the right. */
export function PageHead({ eyebrow, title, summary, actions }: { eyebrow?: string; title: string; summary?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-4 px-6 pt-[22px] pb-3.5 max-sm:px-4">
      <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-1.5">
        {eyebrow && <span className="text-sm font-medium tracking-[0.06em] text-champagne-text">{eyebrow}</span>}
        <h1 className="m-0 flex items-baseline gap-3 text-[length:var(--k-type-title,32px)] leading-[1.15] font-semibold tracking-[-0.025em] max-sm:text-2xl">{title}</h1>
        {summary && <p className="m-0 text-md text-slate-strong">{summary}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Bold ink figure inside a summary line. */
export function Fig({ children, tone }: { children: ReactNode; tone?: 'warn' }) {
  return <span className={`font-semibold whitespace-nowrap tabular-nums ${tone === 'warn' ? 'text-champagne-text' : 'text-ink'}`}>{children}</span>;
}

export type TabItem = { key: string; label: string; count?: number | string };

/** Underlined text tabs with counts. */
export function TabStrip({ tabs, value, onChange, label }: { tabs: TabItem[]; value: string; onChange: (k: string) => void; label: string }) {
  return (
    <nav role="tablist" aria-label={label} className="flex gap-[22px] border-b border-divider px-6 max-sm:px-4">
      {tabs.map((tab) => {
        const on = tab.key === value;
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(tab.key)}
            className={`inline-flex h-10 items-center gap-1.5 text-[14px] whitespace-nowrap ${on ? 'font-semibold text-ink shadow-[inset_0_-2px_0_var(--k-jade)]' : 'font-medium text-slate-strong'}`}
          >
            {tab.label}
            {tab.count !== undefined && <span className="font-normal text-slate tabular-nums">{tab.count}</span>}
          </button>
        );
      })}
    </nav>
  );
}
