import type { ReactNode } from 'react';

type Tone = 'brand' | 'amber' | 'green' | 'gray' | 'red';

const TONES: Record<Tone, string> = {
  brand: 'bg-[var(--t-brand-tint)] text-[var(--t-brand-deep)]',
  amber: 'bg-tag-amber text-tag-amber-fg',
  green: 'bg-tag-green text-tag-green-fg',
  gray: 'bg-tag-gray text-tag-gray-fg',
  red: 'bg-tag-red text-tag-red-fg',
};

/** Status pill from the customer-facing designs: 24px, fully rounded, tenant tint for work in progress. */
export function Pill({ tone = 'brand', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex h-6 items-center whitespace-nowrap rounded-full px-[9px] text-[12.5px] font-semibold ${TONES[tone]}`}>{children}</span>;
}

/** Underlined tab strip used for Open / Closed and the portal nav. */
export const tabClass = (on: boolean, height: string): string =>
  `inline-flex ${height} items-center text-[14.5px] ${on ? 'font-semibold text-ink shadow-[inset_0_-2px_0_var(--t-brand)]' : 'text-slate-strong hover:text-ink'}`;

export const monoId = 'font-mono text-xs text-slate';
