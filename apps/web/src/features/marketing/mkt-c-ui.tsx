'use client';

import { userDateTimeFormat, userNumberFormat } from '@/lib/locale-defaults';
import type { ReactNode } from 'react';
import { CalendarIcon, ConversationsIcon, EmailIcon, FormsIcon, SmsIcon, WarningIcon, cn, type IconComponent } from '@kasuwa/ui';

export const CHANNEL_ICON: Record<string, IconComponent> = { whatsapp: ConversationsIcon, sms: SmsIcon, email: EmailIcon, events: CalendarIcon, forms: FormsIcon, web: WarningIcon };

/** Icon and label of a channel, as the A/B list shows it. */
export function ChannelLabel({ channel, label }: { channel: string; label: string }) {
  const Icon = CHANNEL_ICON[channel] ?? EmailIcon;
  return <span title={label} className="inline-flex items-center gap-1.5 text-[13px] text-slate-strong"><Icon size={14} aria-hidden />{label}</span>;
}

/** "₦35,247.68" or "₦38,500": whole numbers lose their decimals, fractions keep up to two. `whole` rounds to the unit (attribution shows ₦701,630). */
export function moneyText(minor: string | number, currency: string, locale: string, whole = false): string {
  const major = whole ? Math.round(Number(minor) / 100) : Number(minor) / 100;
  try {
    return userNumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: Number.isInteger(major) ? 0 : 2, maximumFractionDigits: 2 }).format(major);
  } catch {
    return `${major}`;
  }
}

/** One decimal at most, no trailing ".0": 6.1% and 47%. */
export const pctText = (rate: number): string => `${Math.round(rate * 1000) / 10}%`;

/** Neutral square chip used for campaign types (3px radius, as the attribution designs draw it). */
export function TypeChip({ children }: { children: ReactNode }) {
  return <span className="inline-flex h-6 flex-none items-center justify-self-start rounded-[3px] bg-divider px-2 text-[12px] font-medium whitespace-nowrap text-slate-strong">{children}</span>;
}

/** The little 6px bar of the lists; `tone` is a background class. */
export function Bar({ pct, tone = 'bg-jade', className }: { pct: number; tone?: string; className?: string }) {
  return (
    <span className={cn('block h-1.5 flex-1 overflow-hidden rounded-[3px] bg-divider', className)}>
      <span className={cn('block h-full rounded-[3px]', tone)} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </span>
  );
}

export type PeriodKey = 'q0' | 'q1' | 'ytd' | 'd30' | 'd90';
export const PERIOD_KEYS: PeriodKey[] = ['q0', 'q1', 'ytd', 'd30', 'd90'];

/** Quarter number and year of the start of a period, for the "Q4 2026" label. */
export const quarterOf = (iso: string, tz = 'UTC') => {
  const d = new Date(iso);
  const month = Number(userDateTimeFormat('en', { month: 'numeric', timeZone: tz }).format(d));
  return { q: Math.floor((month - 1) / 3) + 1, year: Number(userDateTimeFormat('en', { year: 'numeric', timeZone: tz }).format(d)) };
};

/** The quarter that `q0` / `q1` stand for right now, for their "Q4 2026" labels. */
export function periodArgs(key: PeriodKey, now = new Date()): { q: number; year: number } {
  const q = Math.floor(now.getUTCMonth() / 3);
  const y = now.getUTCFullYear();
  if (key === 'q1') return q === 0 ? { q: 4, year: y - 1 } : { q, year: y };
  return { q: q + 1, year: y };
}

export type Credits = { first: number; last: number; linear: number; u_shaped: number };
export type ModelKey = keyof Credits;
export const MODEL_KEYS: ModelKey[] = ['first', 'last', 'linear', 'u_shaped'];

/** Route of the record behind a campaign key's kind, relative to the workspace; null when there is no page for it. */
export function campaignHref(kind: string, refId: string): string | null {
  switch (kind) {
    case 'event': case 'webinar': return `/marketing/events/${refId}`;
    case 'form': return `/marketing/forms/${refId}`;
    case 'broadcast': return `/marketing/broadcasts/${refId}/results`;
    case 'journey': return `/marketing/journeys/${refId}`;
    case 'sequence': return `/marketing/sequences/${refId}`;
    case 'abtest': return `/marketing/ab-tests/${refId}`;
    case 'email': return '/campaigns';
    default: return null;
  }
}
