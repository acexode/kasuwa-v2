'use client';

import { useQuery } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';
import { api, getTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';

export const HOME_RANGES = ['today', '7d', '30d', 'quarter'] as const;
export type HomeRange = (typeof HOME_RANGES)[number];

/** What the person picked on the Home header. Null means "not chosen yet", so the layout's own default applies. */
export type HomeChoice = { range: HomeRange | null; currency: string | null };

const NONE: HomeChoice = { range: null, currency: null };
const keyOf = (tenant: string, member: string | undefined) => `kasuwa.home.prefs.${tenant}.${member ?? 'anon'}`;

/** Pure: read a stored choice, ignoring anything that is not a valid range or ISO currency. Exported for tests. */
export function parseChoice(raw: string | null): HomeChoice {
  try {
    const v = JSON.parse(raw ?? 'null') as Partial<{ range: string; currency: string }> | null;
    return {
      range: HOME_RANGES.find((r) => r === v?.range) ?? null,
      currency: typeof v?.currency === 'string' && /^[A-Z]{3}$/.test(v.currency) ? v.currency : null,
    };
  } catch {
    return NONE;
  }
}

// One small shared store so the header and every widget see a change at once. Persisted per workspace and person
// on this device (there is no server-side home for it yet).
const cache = new Map<string, HomeChoice>();
const listeners = new Set<() => void>();

function read(key: string): HomeChoice {
  const hit = cache.get(key);
  if (hit) return hit;
  let raw: string | null = null;
  try { raw = localStorage.getItem(key); } catch { /* storage unavailable */ }
  const v = parseChoice(raw);
  cache.set(key, v);
  return v;
}

function write(key: string, next: HomeChoice): void {
  cache.set(key, next);
  try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* storage unavailable */ }
  listeners.forEach((l) => l());
}

/** The currencies the switch offers: the workspace one and US dollars (naira when the workspace is already dollars) first, then every other currency that has a stored rate or is used by open deals. */
export const currencyChoices = (base: string, others: readonly string[] = []): string[] => {
  const head = [base, base === 'USD' ? 'NGN' : 'USD'];
  return [...head, ...[...new Set(others)].filter((c) => !head.includes(c)).sort()];
};

export function useHomePrefs(defaultRange: HomeRange) {
  const { state } = useAuth();
  const tenant = getTenant() ?? '';
  const member = state.status === 'authenticated' ? state.me.memberships.find((m) => m.slug === tenant)?.memberId : undefined;
  const key = keyOf(tenant, member);
  const base = useFormat().currency;
  const choice = useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => read(key),
    () => NONE,
  );
  const setRange = useCallback((range: HomeRange) => write(key, { ...read(key), range }), [key]);
  const setCurrency = useCallback((currency: string) => write(key, { ...read(key), currency }), [key]);
  const extra = useQuery({ queryKey: qk(tenant, 'forecast', 'home', 'currencies'), queryFn: async () => (await api.get<{ data: string[] }>('/forecast/home/currencies')).data, staleTime: 60_000 });
  // A saved choice stays offered while the list loads, so the figures do not flip back to the workspace currency on reload.
  const options = currencyChoices(base, [...(extra.data ?? []), ...(choice.currency ? [choice.currency] : [])]);
  const currency = choice.currency && options.includes(choice.currency) ? choice.currency : base;
  return { range: choice.range ?? defaultRange, currency, currencies: options, setRange, setCurrency };
}

/** Test hook: forget what this module cached so the next read goes to storage again. */
export const resetHomePrefsCache = (): void => { cache.clear(); };
