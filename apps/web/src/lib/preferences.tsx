'use client';

import { useLocale } from 'next-intl';
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { LOCALE_COOKIE, type Locale } from '@/i18n/config';
import { api } from './api';
import { formatDate, formatDateTime, formatMoney, formatNumber, formatRelative, localeWeekStart, type FormatOptions } from './format';
import type { Money } from './contracts';

type Prefs = { timeZone: string; weekStartsOn: number; currency: string };
type PrefsContext = Prefs & { setPrefs: (p: Partial<Prefs>) => void; setLocale: (l: Locale) => Promise<void> };

const Ctx = createContext<PrefsContext | null>(null);
const KEY = 'kasuwa.prefs';

const browserTz = () => (typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC');

/** User time zone, first day of week and default currency. Persisted locally; server profile sync is best-effort. */
export function PreferencesProvider({ children }: { children: ReactNode }) {
  const locale = useLocale();
  const router = useRouter();
  const [prefs, setPrefsState] = useState<Prefs>({ timeZone: 'Africa/Lagos', weekStartsOn: localeWeekStart(locale), currency: 'NGN' });

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Prefs> | null;
      setPrefsState((p) => ({ ...p, timeZone: browserTz(), ...saved }));
    } catch {
      setPrefsState((p) => ({ ...p, timeZone: browserTz() }));
    }
  }, []);

  const setPrefs = useCallback((next: Partial<Prefs>) => {
    setPrefsState((p) => {
      const merged = { ...p, ...next };
      try { localStorage.setItem(KEY, JSON.stringify(merged)); } catch { /* private mode */ }
      return merged;
    });
  }, []);

  const setLocale = useCallback(
    async (l: Locale) => {
      document.cookie = `${LOCALE_COOKIE}=${l}; path=/; max-age=31536000; samesite=lax`;
      // Best effort: persist on the user profile (endpoint assumed; ignored if absent or signed out).
      try { await api.patch('/auth/me', { locale: l }); } catch { /* not fatal */ }
      router.refresh();
    },
    [router],
  );

  const value = useMemo(() => ({ ...prefs, setPrefs, setLocale }), [prefs, setPrefs, setLocale]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePreferences(): PrefsContext {
  const c = useContext(Ctx);
  if (!c) throw new Error('usePreferences must be used inside <PreferencesProvider>');
  return c;
}

/** Formatters bound to the current locale, time zone and week start. */
export function useFormat() {
  const locale = useLocale();
  const { timeZone, weekStartsOn, currency } = usePreferences();
  return useMemo(() => {
    const o: FormatOptions = { locale, timeZone };
    return {
      locale, timeZone, weekStartsOn, currency,
      number: (n: number, x?: { maximumFractionDigits?: number; compact?: boolean }) => formatNumber(n, { ...o, ...x }),
      money: (m: Money) => formatMoney(m, o),
      date: (d: Date | string | number, style?: 'short' | 'medium' | 'long') => formatDate(d, { ...o, style }),
      dateTime: (d: Date | string | number) => formatDateTime(d, o),
      relative: (d: Date | string | number) => formatRelative(d, o),
    };
  }, [locale, timeZone, weekStartsOn, currency]);
}
