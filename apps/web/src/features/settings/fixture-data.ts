'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

/**
 * W24-A phase 1: screens read typed fixtures through react-query, exactly as they will read the API.
 * Phase 2 swaps each hook's `make` for an `api.get` call; the screens do not change.
 */
export type FixtureVariant = 'populated' | 'empty';

let variant: FixtureVariant = 'populated';
/** Tests (and screenshots of empty states) pick the fixture set here. */
export function setFixtureVariant(v: FixtureVariant) { variant = v; }

export const fixtureKey = (...parts: unknown[]) => qk(getTenant(), 'w24a', ...parts);

export function useFixtureQuery<T>(key: unknown[], make: (v: FixtureVariant) => T, enabled = true) {
  return useQuery({
    queryKey: fixtureKey(...key, variant),
    enabled,
    staleTime: Infinity,
    queryFn: async () => {
      await Promise.resolve();
      return structuredClone(make(variant));
    },
  });
}

/** Writes into a fixture query's cache so a phase 1 action visibly changes the screen. */
export function useFixtureWriter<T>(key: unknown[]) {
  const qc = useQueryClient();
  return (fn: (cur: T) => T) => qc.setQueryData<T>(fixtureKey(...key, variant), (cur) => (cur === undefined ? cur : fn(cur)));
}
