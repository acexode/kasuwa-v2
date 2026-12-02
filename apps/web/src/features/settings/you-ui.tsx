'use client';

import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn, Select, SparklesIcon, Switch } from '@kasuwa/ui';
import { eyebrow } from '@/features/relay/detail-ui';

/**
 * Small pieces the "You" settings pages share (settings-you design). Colours are tokens only; sizes are the design's own.
 * `cn` does not resolve Tailwind conflicts, so every variant below is a full class list.
 */

/** 40px text input: 10px corners, 1px inset ring, 14px text. */
export const fieldCls =
  'h-10 w-full min-w-0 rounded-nav bg-surface px-3 text-[14px] tabular-nums text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate focus-visible:shadow-[inset_0_0_0_2px_var(--k-focus)] disabled:bg-surface-sunken disabled:text-slate aria-[invalid=true]:shadow-[inset_0_0_0_1px_var(--k-danger)]';
/** The ui Select, resized to the design's 40px field. */
export const selectCls = '!h-10 !min-h-10 !rounded-nav !bg-surface !px-3 !text-[14px]';

export const YouInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function YouInput({ className, ...rest }, ref) {
  return <input ref={ref} className={cn(fieldCls, className)} {...rest} />;
});

/** Label (13px/500), control, then a 12px hint or error. */
export function Labelled({ label, hint, error, children, className }: { label: string; hint?: ReactNode; error?: string; children: (id: string) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <label htmlFor={id} className="text-[13px] font-medium">{label}</label>
      {children(id)}
      {error ? <span role="alert" className="text-[12px] text-status-critical-text">{error}</span> : hint ? <span className="text-[12px] text-slate">{hint}</span> : null}
    </div>
  );
}

export function LabelledSelect({ label, hint, value, options, onValueChange, disabled }: { label: string; hint?: ReactNode; value: string; options: { value: string; label: string }[]; onValueChange: (v: string) => void; disabled?: boolean }) {
  return (
    <Labelled label={label} hint={hint}>
      {(id) => <Select id={id} className={selectCls} value={value} options={options} onValueChange={onValueChange} disabled={disabled} />}
    </Labelled>
  );
}

/** Row with a title, a one-line explanation and a switch on the right. */
export function ToggleRow({ title, hint, checked, onChange, disabled }: { title: ReactNode; hint?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const label = typeof title === 'string' ? title : undefined;
  return (
    <div className="flex items-start gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="text-[14px] font-medium">{title}</span>
        {hint ? <span className="text-[13px] leading-normal text-slate">{hint}</span> : null}
      </div>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} aria-label={label} />
    </div>
  );
}

/** Side-column card: 12px tracked caps title over its content. */
export function AsideCard({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn('flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]', className)}>
      <span className={cn(eyebrow, '!font-semibold')}>{title}</span>
      {children}
    </section>
  );
}

/** The quiet note under the side cards: a sparkle and two lines of slate text. */
export function AsideNote({ children }: { children: ReactNode }) {
  return (
    <p className="m-0 flex gap-3 rounded-card bg-surface-sunken p-4 text-[13px] leading-normal text-slate-strong">
      <SparklesIcon size={16} className="mt-0.5 flex-none text-slate" />
      <span>{children}</span>
    </p>
  );
}

/** Attention strip under the title: a warning icon, bold lead, text, and an action at the right. */
export function AttentionBar({ icon, children, action }: { icon: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <div role="status" className="flex items-center gap-3 rounded-card bg-champagne-tint px-4 py-3 text-[13.5px] text-ink ring-1 ring-inset ring-champagne/30">
      <span className="flex-none text-champagne-text">{icon}</span>
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </div>
  );
}

/** Round avatar disc in the jade tint (initials). */
export function Disc({ name, size = 44 }: { name: string; size?: 44 | 64 }) {
  const initials = name.split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || '?';
  return (
    <span aria-hidden className={cn('flex flex-none items-center justify-center rounded-full bg-jade-tint font-semibold text-jade-text', size === 64 ? 'size-16 text-[24px]' : 'size-11 text-[16px]')}>
      {initials}
    </span>
  );
}
