'use client';

import { useState } from 'react';
import { useSettingsFlags } from '@/features/settings/nav/use-flags';

/**
 * W24-B phase 1: the screens read typed fixtures through hooks. In phase 2 each hook body is replaced by API calls and
 * this file goes away. `FixtureQuery` has the same fields the screens use from a TanStack query.
 */
export type FixtureQuery<T> = { data: T | undefined; isLoading: boolean; isError: boolean };

export const ready = <T,>(data: T): FixtureQuery<T> => ({ data, isLoading: false, isError: false });

/** Local list state so a screen can be clicked through before the API is wired. */
export function useFixtureRows<T>(initial: T[]) {
  const [rows, setRows] = useState<T[]>(initial);
  return [rows, setRows] as const;
}

let seq = 0;
export const fixtureId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(seq += 1)}`;

/** Permission flag of the signed-in member. Unknown (still loading) counts as allowed, like the settings nav. The API is the real check. */
export function useCan(flag: string): boolean {
  const flags = useSettingsFlags();
  return flags === null ? true : flags.has(flag);
}
