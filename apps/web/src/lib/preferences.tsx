'use client';

import { useLocale } from 'next-intl';
import { useParams, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { LOCALE_COOKIE, isLocale, type Locale } from '@/i18n/config';
import { api } from './api';
import { useAuth } from './auth';
import type { Money, UserPreferenceValues } from './contracts';
import {
  formatDate, formatDateTime, formatMoney, formatNumber, formatRelative, formatTime, localeWeekStart,
  type DateFormatPref, type FormatOptions, type NumberFormatPref, type TimeFormatPref,
} from './format';
import { installLocaleDefaults } from './locale-defaults';
import { useTheme } from './theme';

export type Density = 'compact' | 'default' | 'comfortable';

/**
 * Before densityVersion 2 the only values were 'comfortable' (the 40px row, token `default`) and 'compact'.
 * Reading an unversioned 'comfortable' as 'default' keeps every existing user's view unchanged, while a versioned
 * 'comfortable' is the new 48px row. Pure, for tests.
 */
export function migrateDensity(density: string | undefined, version: number | undefined): Density {
  if (density === 'compact') return 'compact';
  if (density === 'comfortable') return version === 2 ? 'comfortable' : 'default';
  return 'default';
}

/** What the user chose. 'auto' means "follow the language or the device". */
export type Prefs = {
  /** IANA name, or 'auto' for the device zone. */
  timeZoneSetting: string;
  firstDay: 'auto' | '0' | '1' | '6';
  currency: string;
  dateFormat: DateFormatPref;
  timeFormat: TimeFormatPref;
  numberFormat: NumberFormatPref;
  density: Density;
  openRecordsIn: 'panel' | 'page' | 'split';
  labs: Record<string, boolean>;
  newTabOnModClick: boolean;
  startPage: 'home' | 'deals' | 'inbox' | 'contacts' | 'tasks';
  rowsPerPage: 25 | 50 | 100;
  dealsView: 'board' | 'list';
  inboxView: 'assigned' | 'all' | 'unassigned';
  clickToCall: 'softphone' | 'whatsapp' | 'device';
  openCallerRecord: boolean;
  confirmTemplate: boolean;
  confirmBulk: boolean;
  confirmLeave: boolean;
  reduceMotion: boolean;
  largerText: boolean;
  underlineLinks: boolean;
  keyboardShortcuts: boolean;
};

/** Keys that live in `preferences` under the same name on the server and in local state. */
const PLAIN_KEYS = ['newTabOnModClick', 'startPage', 'rowsPerPage', 'dealsView', 'inboxView', 'clickToCall', 'openCallerRecord', 'confirmTemplate', 'confirmBulk', 'confirmLeave', 'reduceMotion', 'largerText', 'underlineLinks', 'keyboardShortcuts'] as const;

/** Keys sent to the server inside `preferences`. Time zone and locale travel as their own columns. */
type SavePatch = Partial<Prefs> & { theme?: 'light' | 'dark' | 'system'; locale?: Locale };

type PrefsContext = Prefs & {
  /** True once the saved choices (device cache or server) are loaded, so start-up behaviour can trust them. */
  ready: boolean;
  /** Resolved IANA time zone (never 'auto'). */
  timeZone: string;
  /** Resolved first day of week, 0 = Sunday. */
  weekStartsOn: number;
  /** Legacy shape kept for existing callers: timeZone, weekStartsOn and currency. */
  setPrefs: (p: Partial<{ timeZone: string; weekStartsOn: number }> & Partial<Prefs>) => void;
  /** Update preferences locally at once and persist them to the user profile. Resolves when the server has answered. */
  save: (p: SavePatch) => Promise<void>;
  setLocale: (l: Locale) => Promise<void>;
  /** Called by <PreferencesSync> with the signed-in user server values. */
  hydrate: (user: { locale?: string | null; timeZone?: string | null; preferences?: UserPreferenceValues }, tenantDefaults?: { currency?: string; timeZone?: string }) => void;
};

const Ctx = createContext<PrefsContext | null>(null);
const KEY = 'kasuwa.prefs.v2';

const browserTz = () => (typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC');

const DEFAULTS: Prefs = { timeZoneSetting: 'auto', firstDay: 'auto', currency: 'NGN', dateFormat: 'auto', timeFormat: 'auto', numberFormat: 'auto', density: 'default', openRecordsIn: 'panel', labs: {},
  newTabOnModClick: true, startPage: 'home', rowsPerPage: 50, dealsView: 'board', inboxView: 'assigned', clickToCall: 'softphone', openCallerRecord: true,
  confirmTemplate: true, confirmBulk: true, confirmLeave: true, reduceMotion: false, largerText: false, underlineLinks: false, keyboardShortcuts: true };

/** Maps the server preferences object (plus time zone) onto local state. Pure, for tests. */
export function fromServer(
  user: { timeZone?: string | null; preferences?: UserPreferenceValues },
  tenantDefaults: { currency?: string; timeZone?: string } = {},
): Prefs {
  const p = user.preferences ?? {};
  return {
    timeZoneSetting: user.timeZone || tenantDefaults.timeZone || 'auto',
    firstDay: p.firstDayOfWeek ?? 'auto',
    currency: p.currency ?? tenantDefaults.currency ?? DEFAULTS.currency,
    dateFormat: p.dateFormat ?? 'auto',
    timeFormat: p.timeFormat ?? 'auto',
    numberFormat: p.numberFormat ?? 'auto',
    density: migrateDensity(p.density, p.densityVersion),
    openRecordsIn: p.openRecordsIn ?? 'panel',
    labs: p.labs ?? {},
    ...Object.fromEntries(PLAIN_KEYS.map((k) => [k, p[k] ?? DEFAULTS[k]])),
  } as Prefs;
}

/** Request body for PATCH /me/profile. Pure, for tests. */
export function toServerPatch(p: SavePatch & { timeZone?: string }) {
  const prefs: UserPreferenceValues = {};
  if (p.theme) prefs.theme = p.theme;
  if (p.density) { prefs.density = p.density; prefs.densityVersion = 2; }
  if (p.dateFormat) prefs.dateFormat = p.dateFormat;
  if (p.timeFormat) prefs.timeFormat = p.timeFormat;
  if (p.numberFormat) prefs.numberFormat = p.numberFormat;
  if (p.firstDay) prefs.firstDayOfWeek = p.firstDay;
  if (p.currency) prefs.currency = p.currency;
  if (p.openRecordsIn) prefs.openRecordsIn = p.openRecordsIn;
  if (p.labs) prefs.labs = p.labs;
  for (const k of PLAIN_KEYS) if (p[k] !== undefined) (prefs as Record<string, unknown>)[k] = p[k];
  const tz = p.timeZoneSetting ?? p.timeZone;
  return { ...(p.locale ? { locale: p.locale } : {}), ...(tz ? { timeZone: tz } : {}), ...(Object.keys(prefs).length ? { preferences: prefs } : {}) };
}

/** User experience preferences, shared by every formatter. Cached locally; the server copy wins once the user is known. */
export function PreferencesProvider({ children }: { children: ReactNode }) {
  const locale = useLocale();
  const router = useRouter();
  const [prefs, setPrefsState] = useState<Prefs>(DEFAULTS);
  const [deviceTz, setDeviceTz] = useState('Africa/Lagos');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setDeviceTz(browserTz());
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as (Partial<Prefs> & { densityVersion?: number }) | null;
      if (saved) { setPrefsState((p) => ({ ...p, ...saved, density: migrateDensity(saved.density, saved.densityVersion) })); setReady(true); }
    } catch { /* storage blocked */ }
  }, []);

  const timeZone = prefs.timeZoneSetting === 'auto' ? deviceTz : prefs.timeZoneSetting;
  const weekStartsOn = prefs.firstDay === 'auto' ? localeWeekStart(locale) : Number(prefs.firstDay);

  const remember = useCallback((next: Prefs) => {
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
  }, []);

  const apply = useCallback((patch: Partial<Prefs>) => {
    setPrefsState((p) => {
      const merged = { ...p, ...patch, labs: patch.labs ? { ...p.labs, ...patch.labs } : p.labs };
      remember({ ...merged, densityVersion: 2 } as Prefs);
      return merged;
    });
  }, [remember]);

  const save = useCallback(async (p: SavePatch) => {
    // Theme lives in ThemeProvider and locale in the cookie; everything else is local state.
    const local: Partial<Prefs> = { ...p };
    delete (local as SavePatch).theme;
    delete (local as SavePatch).locale;
    apply(local);
    try { await api.patch('/me/profile', toServerPatch(p)); } catch { /* offline or signed out: the local copy still applies */ }
  }, [apply]);

  const setPrefs = useCallback<PrefsContext['setPrefs']>((p) => {
    const { timeZone: tz, weekStartsOn: ws, ...rest } = p;
    const local: Partial<Prefs> = { ...rest };
    if (tz) local.timeZoneSetting = tz;
    if (ws !== undefined) local.firstDay = String(ws) as Prefs['firstDay'];
    void save(local);
  }, [save]);

  const setLocale = useCallback(async (l: Locale) => {
    document.cookie = `${LOCALE_COOKIE}=${l}; path=/; max-age=31536000; samesite=lax`;
    try { await api.patch('/me/profile', { locale: l }); } catch { /* not fatal */ }
    router.refresh();
  }, [router]);

  const hydrate = useCallback<PrefsContext['hydrate']>((user, tenantDefaults) => {
    const next = fromServer(user, tenantDefaults);
    setPrefsState(next);
    setReady(true);
    remember({ ...next, densityVersion: 2 } as Prefs);
  }, [remember]);

  // Density is a document-level switch for the density tokens; the three values map one to one.
  useEffect(() => { document.documentElement.dataset.density = prefs.density; }, [prefs.density]);
  // Accessibility switches are document-level too; globals.css reads these attributes.
  useEffect(() => {
    const d = document.documentElement.dataset;
    d.reduceMotion = String(prefs.reduceMotion);
    d.largerText = String(prefs.largerText);
    d.underlineLinks = String(prefs.underlineLinks);
    d.keyboardShortcuts = String(prefs.keyboardShortcuts);
  }, [prefs.reduceMotion, prefs.largerText, prefs.underlineLinks, prefs.keyboardShortcuts]);

  const fmtRef = useRef<FormatOptions>({});
  fmtRef.current = { locale, timeZone, dateFormat: prefs.dateFormat, timeFormat: prefs.timeFormat, numberFormat: prefs.numberFormat };
  useEffect(() => installLocaleDefaults(() => fmtRef.current), []);

  const value = useMemo(() => ({ ...prefs, ready, timeZone, weekStartsOn, setPrefs, save, setLocale, hydrate }), [prefs, ready, timeZone, weekStartsOn, setPrefs, save, setLocale, hydrate]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The language to show: the person's own once they chose one, otherwise their workspace's default. Pure, exported for tests. */
export function effectiveLocale(user: { locale?: string | null; localeChosen?: boolean }, workspaceDefault?: string): string | null | undefined {
  return user.localeChosen === false && isLocale(workspaceDefault) ? workspaceDefault : user.locale;
}

/** Pulls the signed-in user server preferences into the provider, the theme and the locale cookie. Render inside <AuthProvider>. */
export function PreferencesSync() {
  const { state } = useAuth();
  const { hydrate } = usePreferences();
  const { setTheme } = useTheme();
  const params = useParams<{ tenant?: string }>();
  const locale = useLocale();
  const router = useRouter();
  const user = state.status === 'authenticated' ? state.me.user : null;
  const tenant = state.status === 'authenticated' ? state.me.memberships.find((m) => m.slug === params?.tenant) : undefined;
  const wanted = user ? effectiveLocale(user, tenant?.defaultLocale) : null;
  const sig = user ? JSON.stringify([user.id, user.timeZone, wanted, user.preferences, tenant?.defaultCurrency, tenant?.defaultTimeZone]) : '';
  useEffect(() => {
    if (!user) return;
    hydrate(user, { currency: tenant?.defaultCurrency, timeZone: tenant?.defaultTimeZone });
    if (user.preferences?.theme) setTheme(user.preferences.theme);
    if (isLocale(wanted) && wanted !== locale) {
      document.cookie = `${LOCALE_COOKIE}=${wanted}; path=/; max-age=31536000; samesite=lax`;
      router.refresh();
    }
    // `sig` captures every input; hydrate and setTheme are stable.
  }, [sig]);
  return null;
}

export function usePreferences(): PrefsContext {
  const c = useContext(Ctx);
  if (!c) throw new Error('usePreferences must be used inside <PreferencesProvider>');
  return c;
}

/** Formatters bound to the user locale, time zone, date/time/number formats and week start. */
export function useFormat() {
  const locale = useLocale();
  const { timeZone, weekStartsOn, currency, dateFormat, timeFormat, numberFormat } = usePreferences();
  return useMemo(() => {
    const o: FormatOptions = { locale, timeZone, dateFormat, timeFormat, numberFormat };
    return {
      locale, timeZone, weekStartsOn, currency,
      number: (n: number, x?: { maximumFractionDigits?: number; compact?: boolean }) => formatNumber(n, { ...o, ...x }),
      money: (m: Money) => formatMoney(m, o),
      date: (d: Date | string | number, style?: 'short' | 'medium' | 'long') => formatDate(d, { ...o, style }),
      time: (d: Date | string | number) => formatTime(d, o),
      dateTime: (d: Date | string | number) => formatDateTime(d, o),
      relative: (d: Date | string | number) => formatRelative(d, o),
    };
  }, [locale, timeZone, weekStartsOn, currency, dateFormat, timeFormat, numberFormat]);
}
