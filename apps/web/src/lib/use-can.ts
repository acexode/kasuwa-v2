'use client';

import { useSettingsFlags } from '@/features/settings/nav/use-flags';

/** The fields screens read from a TanStack query. */
export type QueryShape<T> = { data: T | undefined; isLoading: boolean; isError: boolean };

/** Permission flag of the signed-in member. Unknown (still loading) counts as allowed, like the settings nav. The API is the real check. */
export function useCan(flag: string): boolean {
  const flags = useSettingsFlags();
  return flags === null ? true : flags.has(flag);
}
