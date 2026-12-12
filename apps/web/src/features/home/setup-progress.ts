'use client';

import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

export type SetupStepId = 'workspace' | 'clients' | 'people' | 'channels' | 'queues' | 'skills' | 'teams' | 'wrapUp' | 'scripts' | 'leads';
export type SetupProgress = { kind: string | null; steps: { id: SetupStepId; done: boolean; count: number }[] };

/** Where each step is done. Queues and agent skills share the routing screen. */
export const setupHref = (tenant: string, id: SetupStepId): string => {
  const base = `/${tenant}`;
  switch (id) {
    case 'clients': return `${base}/settings/programmes`;
    case 'people': return `${base}/settings/members`;
    case 'channels': return `${base}/settings/channels`;
    case 'queues':
    case 'skills': return `${base}/settings/routing`;
    case 'teams': return `${base}/settings/teams`;
    case 'wrapUp': return `${base}/settings/dispositions`;
    case 'scripts': return `${base}/settings/scripts`;
    case 'leads': return `${base}/objects/lead/import`;
    default: return base;
  }
};

export function useSetupProgress(tenant: string) {
  return useQuery({
    queryKey: qk(getTenant(), 'setup-progress'),
    enabled: !!tenant,
    staleTime: 30_000,
    retry: false,
    queryFn: async () => (await api.get<{ data: SetupProgress }>('/setup/progress')).data,
  });
}

const hiddenKey = (tenant: string) => `kasuwa.bpo-setup-hidden.${tenant}`;

/** Whether the checklist was put away on this device, per workspace. */
export function useSetupHidden(tenant: string) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    try { setHidden(localStorage.getItem(hiddenKey(tenant)) === '1'); } catch { /* storage blocked */ }
  }, [tenant]);
  const set = useCallback((v: boolean) => {
    setHidden(v);
    try { if (v) localStorage.setItem(hiddenKey(tenant), '1'); else localStorage.removeItem(hiddenKey(tenant)); } catch { /* storage blocked */ }
  }, [tenant]);
  return { hidden, set };
}
