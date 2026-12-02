'use client';

import { userNumberFormat } from '@/lib/locale-defaults';
import type { ReactNode } from 'react';
import { AddTaskIcon, CallIcon, ConversationsIcon, EmailIcon, SmsIcon, cn, type IconComponent } from '@kasuwa/ui';

/** The design's icon for each kind of sequence step. */
export const KIND_ICON: Record<string, IconComponent> = { email: EmailIcon, whatsapp: ConversationsIcon, sms: SmsIcon, call_task: CallIcon, manual_task: AddTaskIcon };

/** 28px bordered tile holding a step's icon (the steps column of the sequences list). */
export function KindTile({ kind, title }: { kind: string; title: string }) {
  const Icon = KIND_ICON[kind] ?? EmailIcon;
  return (
    <span title={title} className="inline-flex size-7 items-center justify-center rounded-[6px] bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring)]">
      <Icon size={14} aria-hidden />
    </span>
  );
}

/** Time-zone name as the designs write it. */
export const tzShort = (tz: string): string => (tz === 'Africa/Lagos' ? 'WAT' : tz === 'Africa/Accra' ? 'GMT' : tz === 'Africa/Nairobi' ? 'EAT' : tz);

/** "₦14.2m": compact currency with a lower-case suffix, as the designs write it. */
export function compactMoney(minor: string | number, currency: string, locale: string): string {
  const major = Number(minor) / 100;
  try {
    const out = userNumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol', notation: 'compact', maximumFractionDigits: 1, minimumFractionDigits: major >= 1000 ? 1 : 0 }).format(major);
    return out.replace(/(\d)([KMBT])\b/, (_m, d: string, s: string) => `${d}${s.toLowerCase()}`);
  } catch {
    return `${major}`;
  }
}

/** A labelled switch row of the settings cards. */
export function SwitchRow({ children, on, onChange, disabled, label }: { children: ReactNode; on: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <div className="flex items-center gap-3 text-[14px]">
      <span className="flex-1">{children}</span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!on)}
        className={cn('relative h-5 w-9 flex-none rounded-full border-0 outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50', on ? 'bg-jade' : 'bg-seg-track shadow-[inset_0_0_0_1px_var(--k-ring-control)]')}
      >
        <span className={cn('absolute top-0.5 size-4 rounded-full bg-surface transition-[left] motion-reduce:transition-none', on ? 'left-[18px]' : 'left-0.5')} />
      </button>
    </div>
  );
}

/** The label above a 40px field in the side cards. */
export const fieldLabel = 'text-[13px] font-medium';
export const fieldBox = 'flex h-10 w-full items-center rounded-[10px] border-0 bg-surface px-3 text-[14px] text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_2px_var(--k-focus)] disabled:text-slate';
