'use client';

import { userDateTimeFormat, userNumberFormat } from '@/lib/locale-defaults';
import type { ReactNode } from 'react';
import { KbdChip, Button, type ButtonProps } from '@kasuwa/ui';

/** Small pieces the sales and marketing designs repeat. Sizes come straight from the design markup. */

export const RING = 'shadow-[inset_0_0_0_1px_var(--k-ring-control)]';

const CHIP: Record<string, string> = {
  stone: 'bg-tag-stone text-tag-stone-fg', sky: 'bg-tag-sky text-tag-sky-fg', iris: 'bg-tag-iris text-tag-iris-fg', clay: 'bg-tag-clay text-tag-clay-fg', moss: 'bg-tag-moss text-tag-moss-fg', jade: 'bg-jade-tint text-jade-text', gold: 'bg-champagne-tint text-champagne-text', rose: 'bg-tag-rose text-tag-rose-fg',
};
const DOT: Record<string, string> = { stone: 'bg-tag-stone-dot', sky: 'bg-tag-sky-dot', iris: 'bg-tag-iris-dot', clay: 'bg-tag-clay-dot', moss: 'bg-tag-moss-dot', jade: 'bg-jade', gold: 'bg-champagne', rose: 'bg-status-critical' };

export type ChipTone = keyof typeof CHIP;

/** Status chip with a dot: 22px, 3px radius. */
export function StatusChip({ tone, children, className = '' }: { tone: ChipTone; children: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex h-[22px] items-center gap-[5px] rounded-[3px] px-[7px] text-[12.5px] font-semibold whitespace-nowrap ${CHIP[tone]} ${className}`}>
      <span aria-hidden className={`size-1.5 rounded-full ${DOT[tone]}`} />
      {children}
    </span>
  );
}

/** Small square tile that holds an object icon inside a record chip. */
export function IconTile({ size = 20, children, round }: { size?: 18 | 20; children: ReactNode; round?: boolean }) {
  return (
    <span aria-hidden className={`flex flex-none items-center justify-center bg-surface-sunken text-slate-strong ${RING} ${round ? 'rounded-full' : 'rounded-[5px]'} ${size === 18 ? 'size-[18px]' : 'size-5'}`}>
      {children}
    </span>
  );
}

/** Reference to another record: a 24px chip with the object's icon. */
export function RecordRef({ icon, children, round }: { icon: ReactNode; children: ReactNode; round?: boolean }) {
  return (
    <span className="inline-flex h-6 min-w-0 max-w-full items-center gap-1.5 rounded-[6px] pr-2 pl-0.5 text-[13px] font-medium whitespace-nowrap text-ink">
      <IconTile round={round}>{icon}</IconTile>
      <span className="truncate">{children}</span>
    </span>
  );
}

/** Label above a read-only or editable value box. */
export function FieldBox({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <span className="text-[12px] font-medium text-slate">{label}</span>
      <span className={`flex min-h-[34px] items-center gap-1.5 overflow-hidden rounded-[8px] px-2.5 text-[14px] whitespace-nowrap ${RING}`}>{children}</span>
    </div>
  );
}

/** Keyboard hint chip. */
export function Kbd({ children, tone }: { children: ReactNode; tone?: 'onPrimary' }) {
  if (tone === 'onPrimary') return <KbdChip tone="onPrimary">{children}</KbdChip>;
  return <span className="rounded border border-ring-control px-1 font-mono text-[11px] whitespace-nowrap text-slate">{children}</span>;
}

/** Design-sized (36px) button around the shared one. */
export function DButton({ className = '', size = 'md', ...rest }: ButtonProps) {
  return <Button size={size} className={`!h-9 !px-3 !text-[13.5px] !font-medium ${rest.variant === 'primary' ? '!px-3.5 !text-[14px] !font-semibold' : ''} ${className}`} {...rest} />;
}

/** Callout with a coloured rule on the left (approval notes, warnings). */
export function Callout({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`bg-champagne-tint text-[13px] leading-normal shadow-[inset_2px_0_0_var(--k-champagne)] ${className}`}>{children}</div>;
}

/** Whole numbers with thin grouping and two decimals, as the design shows line amounts (no currency symbol). */
export const plain = (minor: string | number | bigint | undefined, locale?: string) => {
  const n = Number(minor ?? 0) / 100;
  return userNumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
};

/** "Fri 4 Dec 2026": weekday, day, month, year in that order whatever the locale. */
export function dayDate(d: string | Date, locale: string, opts: { year?: boolean } = { year: true }): string {
  const parts = userDateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).formatToParts(new Date(d));
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${g('weekday')} ${g('day')} ${g('month')}${opts.year === false ? '' : ` ${g('year')}`}`;
}

/** Small-caps section label used above tables and in side panels. */
export function SectionLabel({ children }: { children: ReactNode }) {
  return <span className="text-[11px] font-semibold tracking-[0.08em] text-slate">{children}</span>;
}

/** Plain icon button, 36px, ringed: the header actions of a record. */
export function IconBtn({ label, children, onClick, disabled }: { label: string; children: ReactNode; onClick?: () => void; disabled?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled} className="flex size-9 flex-none items-center justify-center rounded-[10px] border border-ring-control bg-surface text-slate-strong hover:bg-seg-track disabled:text-text-disabled">
      {children}
    </button>
  );
}
