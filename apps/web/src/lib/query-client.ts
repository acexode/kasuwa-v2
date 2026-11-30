import { QueryClient } from '@tanstack/react-query';
import { ApiError } from './api';

/**
 * Query keys: always start with the tenant slug so switching workspaces never shows another tenant's cache.
 *   qk(tenant, 'records', 'person', params)
 */
export const qk = (tenant: string | null, ...parts: unknown[]) => [tenant ?? '_', ...parts] as const;

export function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
      },
    },
  });
}
