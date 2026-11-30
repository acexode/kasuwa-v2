'use client';

import type { ReactNode } from 'react';

/** Inline code token used for variables and references inside step summaries and panels. */
export function CodeChip({ children }: { children: ReactNode }) {
  return <span className="inline-flex h-5 items-center rounded-[4px] bg-surface-sunken px-[5px] align-[1px] font-mono text-[11.5px] whitespace-nowrap text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)]">{children}</span>;
}

export const eyebrow = 'text-[11px] font-semibold tracking-[0.08em] text-slate uppercase';
