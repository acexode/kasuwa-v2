'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ComponentType, ReactNode } from 'react';
import { cn, MoreIcon, Popover, type KasuwaIconProps } from '@kasuwa/ui';

/** Metrics of the Relay Home dashboard: every value below is read from the design markup, not guessed. */

const btnBase =
  'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] px-3 text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';
const variants = {
  primary: 'bg-jade font-semibold text-fg-on-primary shadow-[inset_0_1px_0_rgb(255_255_255/0.18)] hover:brightness-110',
  secondary: 'border border-ring-control bg-surface font-medium text-ink hover:bg-surface-hover',
  ghost: 'bg-transparent font-medium text-slate-strong hover:bg-seg-track hover:text-ink',
} as const;

type WButtonProps = { variant?: keyof typeof variants; height?: 32 | 36; href?: string; onClick?: () => void; children: ReactNode; disabled?: boolean; className?: string; 'aria-label'?: string };

/** The design's 32px and 36px buttons (the app's own Button follows the density setting, which Home does not). */
export function WButton({ variant = 'secondary', height = 32, href, onClick, children, disabled, className, ...rest }: WButtonProps) {
  const cls = cn(btnBase, height === 32 ? 'h-8' : 'h-9', variants[variant], className);
  if (href) return <Link href={href} className={cls} {...rest}>{children}</Link>;
  return <button type="button" className={cls} onClick={onClick} disabled={disabled} {...rest}>{children}</button>;
}

const chipTones = {
  neutral: 'bg-seg-track text-slate-strong',
  amber: 'bg-champagne-tint text-champagne-text',
  jade: 'bg-jade-tint text-jade-text',
} as const;

/** The 24px status chip. `pill` is the semibold, fully rounded countdown form. */
export function WChip({ tone = 'neutral', pill, icon, children }: { tone?: keyof typeof chipTones; pill?: boolean; icon?: ReactNode; children: ReactNode }) {
  return (
    <span className={cn('inline-flex h-6 shrink-0 items-center gap-1 px-2 text-[12px] whitespace-nowrap', pill ? 'rounded-full font-semibold tabular-nums' : 'rounded-tag font-medium', chipTones[tone])}>
      {icon}
      {children}
    </span>
  );
}

type IconC = ComponentType<KasuwaIconProps>;

export function Widget({ icon: Icon, title, subtitle, menuHref, menuLabel, gap = 3, className, testId, children }: {
  icon: IconC; title: string; subtitle?: ReactNode; menuHref?: string; menuLabel?: string; gap?: 3 | 4; className?: string; testId?: string; children: ReactNode;
}) {
  const t = useTranslations('home.dash');
  return (
    <section aria-label={title} data-testid={testId} className={cn('flex min-w-0 flex-col rounded-card bg-surface p-5 shadow-[var(--k-shadow-card)]', gap === 4 ? 'gap-4' : 'gap-3', className)}>
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex-none text-slate-strong"><Icon size={18} strokeWidth={1.9} /></span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="m-0 text-[16px] font-semibold tracking-[-0.01em]">{title}</h2>
          {subtitle && <span className="text-[13px] text-slate">{subtitle}</span>}
        </span>
        <Popover
          align="end" className="w-52"
          trigger={
            <button type="button" aria-label={t('widgetOptions', { title })} className="relative flex size-8 flex-none items-center justify-center rounded-[10px] text-slate-strong outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus">
              <MoreIcon size={18} strokeWidth={1.9} />
            </button>
          }
        >
          {menuHref ? (
            <Link role="menuitem" href={menuHref} className="flex w-full items-center rounded-sm px-2 py-1.5 text-[14px] hover:bg-surface-hover">{menuLabel ?? t('openFull')}</Link>
          ) : (
            <span className="block px-2 py-1.5 text-[13px] text-slate">{t('noOptions')}</span>
          )}
        </Popover>
      </div>
      {children}
    </section>
  );
}

/** 12-column page grid; widgets bring their own span and collapse to full width below `lg`. */
export function WidgetGrid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-12 items-start gap-5">{children}</div>;
}

export const span = { 12: 'col-span-12', 8: 'col-span-12 lg:col-span-8', 6: 'col-span-12 lg:col-span-6', 4: 'col-span-12 lg:col-span-4' } as const;
