'use client';

import { useEffect, useState, type ReactNode } from 'react';
import {
  CallIcon, ConversationsIcon, EmailIcon, SmsIcon, UssdIcon, WebchatIcon, cn, type IconComponent,
} from '@kasuwa/ui';

/** Channel glyphs from the design. Channels the design does not draw (Messenger, Instagram, Telegram) use the webchat bubble. */
export const CHANNEL_ICON: Record<string, IconComponent> = {
  WHATSAPP: ConversationsIcon, SMS: SmsIcon, EMAIL: EmailIcon, WEBCHAT: WebchatIcon, USSD: UssdIcon, VOICE: CallIcon,
  MESSENGER: WebchatIcon, INSTAGRAM: WebchatIcon, TELEGRAM: WebchatIcon,
};

/** Quiet key cap used for shortcut hints. */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('whitespace-nowrap rounded-[4px] border border-ring-control px-1 font-mono text-[11px] text-slate', className)}>{children}</span>;
}

/** Section eyebrow used in the context panel and the date dividers. */
export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('text-[11px] font-semibold uppercase tracking-[0.08em] text-slate', className)}>{children}</span>;
}

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0]!.toUpperCase()).join('');

/** Ticks once a second so waiting timers move without refetching. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** mm:ss, or h:mm:ss once past an hour. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${String(m).padStart(2, '0')}:${ss}`;
}

/** "6h 12m" style remaining time, or "~6h" when the clock is estimated. */
export function remaining(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
}

/** WhatsApp customer-service window is 24 hours from the customer's last message. */
export const WINDOW_MS = 24 * 3600_000;

export function dayLabel(iso: string, now: number): 'today' | 'yesterday' | 'earlier' {
  const d = new Date(iso);
  const t = new Date(now);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(t) - start(d)) / 86_400_000);
  return diff <= 0 ? 'today' : diff === 1 ? 'yesterday' : 'earlier';
}
