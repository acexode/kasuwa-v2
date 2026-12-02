'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useCallback } from 'react';
import { useFormat } from '@/lib/preferences';
import type { Reason } from './types';

type T = (key: string, values?: Record<string, string | number>) => string;

export const providerLabel = (p: string): string => (p === 'paystack' ? 'Paystack' : p === 'flutterwave' ? 'Flutterwave' : p === 'manual' ? 'Manual' : p === 'log' ? 'Test' : p.charAt(0).toUpperCase() + p.slice(1));

const METHODS = new Set(['bank_transfer', 'cash', 'cheque', 'card', 'ussd']);
export const methodLabel = (m: string | null, t: T): string => (m && METHODS.has(m) ? t(`method.${m}`) : m ? m.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : '–');

export const minorToNumber = (minor: string): number => Number(BigInt(minor)) / 100;

/** Formats minor-unit strings in a currency (the page's default when a row does not say). */
export function useMoney(defaultCurrency: string) {
  const f = useFormat();
  return useCallback((minor: string | bigint, currency?: string) => f.money({ amountMinor: String(minor), currencyCode: currency ?? defaultCurrency }), [f, defaultCurrency]);
}

export function useHm() {
  const f = useFormat();
  return useCallback((iso: string) => userDateTimeFormat(f.locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: f.timeZone }).format(new Date(iso)), [f.locale, f.timeZone]);
}

/** "Same payer name; amount is 40% of ₦450,000 (part payment)": reasons joined into one sentence, first letter capitalised. */
export function reasonText(reasons: Reason[], t: T, fmt: (minor: string) => string, balanceMinor: string): string {
  const parts = reasons.map((r) => t(`reason.${r.code}`, { pct: r.pct ?? 0, total: fmt(balanceMinor) }));
  const s = parts.join('; ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "Sat 28 Nov, 06:00 WAT": the moment in the payout's own time zone, with its short name. Nigerian English names the zone WAT where plain English says GMT+1. */
export function arrivalText(iso: string, timeZone: string, locale: string): string {
  const parts = (loc: string, o: Intl.DateTimeFormatOptions) => userDateTimeFormat(loc, { timeZone, ...o }).formatToParts(new Date(iso));
  const pick = (ps: Intl.DateTimeFormatPart[], type: string) => ps.find((p) => p.type === type)?.value ?? '';
  const day = parts(locale, { weekday: 'short', day: 'numeric', month: 'short' });
  const time = parts(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const zoneLocale = locale.split('-')[0] === 'en' ? 'en-NG' : locale;
  const zone = pick(parts(zoneLocale, { timeZoneName: 'short' }), 'timeZoneName');
  return `${pick(day, 'weekday')} ${pick(day, 'day')} ${pick(day, 'month')}, ${pick(time, 'hour')}:${pick(time, 'minute')} ${zone}`;
}
