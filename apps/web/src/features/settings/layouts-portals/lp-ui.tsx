'use client';

import type { ReactNode } from 'react';
import { cn } from '@kasuwa/ui';

/** Small pieces the Layouts and portals pages share (settings-layouts design). Full class lists: `cn` does not resolve Tailwind conflicts. */

/** 32px quiet button: "Add link", "New portal" under a list. */
export const ghostBtn =
  'inline-flex h-8 flex-none items-center justify-center gap-2 whitespace-nowrap rounded-nav border-0 bg-transparent px-3 text-[14px] font-medium text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';
/** 32px outlined button ("Open portal", "Copy link"). */
export const outlineBtn =
  'inline-flex h-8 flex-none items-center justify-center gap-2 whitespace-nowrap rounded-nav border border-ring-control bg-surface px-3 text-[14px] font-medium text-ink outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';
/** 36px jade call to action in the page header. */
export const jadeBtn =
  'inline-flex h-9 flex-none items-center justify-center gap-2 whitespace-nowrap rounded-nav border-0 bg-jade px-3 text-[14px] font-semibold text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.18)] outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 disabled:opacity-50';

/** The 12px caps label over a side card or a list. */
export const capsLabel = 'text-[12px] font-semibold tracking-[0.06em] text-slate uppercase';

/** Two-column page body: the list or editor on the left, a 296px context column on the right. */
export function SplitBody({ list, children, listWidth = 300 }: { list: ReactNode; children: ReactNode; listWidth?: number }) {
  return (
    <div className="flex items-start gap-6 max-lg:flex-col">
      <div className="flex min-w-0 flex-none flex-col gap-3 max-lg:w-full" style={{ width: listWidth }}>{list}</div>
      <div className="flex min-w-0 flex-1 flex-col gap-4 max-lg:w-full">{children}</div>
    </div>
  );
}

/** A selectable card in a left-hand list: the chosen one gets the 2px jade ring. */
export function PickCard({ selected, onSelect, children, label }: { selected: boolean; onSelect: () => void; children: ReactNode; label: string }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={label}
      onClick={onSelect}
      className={cn(
        'flex w-full min-w-0 flex-col gap-2.5 rounded-[12px] border-0 bg-surface p-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus',
        selected ? 'shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'shadow-[0_0_0_1px_var(--k-ring)] hover:bg-surface-sunken',
      )}
    >
      {children}
    </button>
  );
}

/** 24px grey chip used for the short capability lists on cards. */
export function MiniTag({ children }: { children: ReactNode }) {
  return <span className="inline-flex h-6 flex-none items-center rounded-tag bg-divider px-2 text-[12px] font-medium whitespace-nowrap text-slate-strong">{children}</span>;
}

/** A not-yet-available switch: shown off and disabled with the reason underneath, so nothing pretends to work. */
export function Unavailable({ children }: { children: ReactNode }) {
  return <span className="text-[12px] text-slate">{children}</span>;
}
