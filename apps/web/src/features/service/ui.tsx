'use client';

import type { ReactNode } from 'react';
import { cn } from '@kasuwa/ui';

/** Section eyebrow (11px, 0.08em) used across the service surfaces. */
export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('text-[11px] font-semibold uppercase tracking-[0.08em] text-slate', className)}>{children}</span>;
}

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0]!.toUpperCase()).join('');

/** 20px initials disc used for people in tables. */
export function Disc({ name, size = 20, className }: { name: string; size?: number; className?: string }) {
  return (
    <span style={{ width: size, height: size }} className={cn('inline-flex flex-none items-center justify-center rounded-full bg-status-offline-tint text-[9px] font-bold text-slate-strong', className)}>
      {initials(name)}
    </span>
  );
}

type TagTone = 'stone' | 'sky' | 'moss' | 'champagne' | 'rose' | 'jade' | 'iris';
const tone: Record<TagTone, string> = {
  stone: 'bg-tag-stone text-tag-stone-fg', sky: 'bg-tag-sky text-tag-sky-fg', moss: 'bg-tag-moss text-tag-moss-fg', champagne: 'bg-tag-champagne text-tag-champagne-fg',
  rose: 'bg-tag-rose text-tag-rose-fg', jade: 'bg-tag-jade text-tag-jade-fg', iris: 'bg-tag-iris text-tag-iris-fg',
};

/** Muted select-field tag: tint, text and a dot. */
export function DotTag({ tone: t = 'stone', children, className }: { tone?: TagTone; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex h-[22px] items-center gap-[5px] whitespace-nowrap rounded-tag px-[7px] text-[12.5px] font-semibold', tone[t], className)}>
      <span aria-hidden className="size-1.5 rounded-full bg-current opacity-60" />
      {children}
    </span>
  );
}

/** Ticket status to tag tone. */
export const statusTone = (s: string): TagTone => (({ new: 'sky', open: 'stone', pending: 'champagne', on_hold: 'iris', solved: 'moss', closed: 'stone' }) as Record<string, TagTone>)[s] ?? 'stone';

/** Four ascending bars; `level` of them are filled. */
export function PriorityBars({ level, label }: { level: number; label: string }) {
  return (
    <span title={label} aria-label={label} className="inline-flex h-[13px] items-end gap-0.5">
      {[4, 7, 10, 13].map((h, i) => <span key={h} style={{ height: h }} className={cn('w-[3px] rounded-[1px]', i < level ? 'bg-ink' : 'bg-ring-control')} />)}
    </span>
  );
}
export const priorityLevel = (p: string): number => (({ low: 1, normal: 2, high: 3, urgent: 4 }) as Record<string, number>)[p] ?? 2;

/** Underline tabs with a count, as in the record index. */
export function ViewTabs({ tabs, value, onChange, label }: { tabs: { id: string; label: string; count?: number | string }[]; value: string; onChange: (id: string) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="flex min-w-0 items-end gap-[22px] overflow-hidden">
      {tabs.map((x) => (
        <button
          key={x.id}
          type="button"
          role="tab"
          aria-selected={value === x.id}
          onClick={() => onChange(x.id)}
          className={cn('inline-flex h-10 items-center gap-1.5 whitespace-nowrap px-0.5 text-[14px]', value === x.id ? 'font-semibold text-ink shadow-[inset_0_-2px_0_var(--k-jade)]' : 'font-medium text-slate-strong')}
        >
          {x.label}{x.count !== undefined && <span className="font-normal tabular-nums text-slate">{x.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function PageHead({ title, count, children }: { title: string; count?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-4 pb-2">
      <div className="flex-1">
        <h1 className="m-0 flex items-baseline gap-3 text-[length:var(--k-type-title-size)] font-semibold leading-[1.15] tracking-[-0.025em]">
          {title}{count !== undefined && <span className="text-[16px] font-normal tracking-normal text-slate tabular-nums">{count}</span>}
        </h1>
      </div>
      <div className="flex items-center gap-2">{children}</div>
    </div>
  );
}
