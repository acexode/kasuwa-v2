'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

/**
 * Mutation that refreshes the given query groups afterwards and leaves errors to the caller: the W24-B screens catch them
 * and toast with their own wording, so a second toast here would double up (and 409s need to reach the caller as thrown).
 */
export function useQuietAction<V, R = unknown>(fn: (v: V) => Promise<R>, ...groups: string[]) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => Promise.all(groups.map((g) => qc.invalidateQueries({ queryKey: qk(getTenant(), g) }))),
  });
}
