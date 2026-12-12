import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { getNavState, registerNavSection, setNavSource } from '@/shell/registry/nav';
import { NAV_SOURCE, projectNav, type ApiNavItem, type ApiNavNode } from './nav-model';

export type NavResponse = { tenant: ApiNavNode[]; personal: ApiNavNode[] };

export const navKey = () => qk(getTenant(), 'navigation');

export function useNavigationTree(enabled = true) {
  return useQuery({
    queryKey: navKey(),
    enabled,
    staleTime: 60_000,
    queryFn: async () => (await api.get<ItemResponse<NavResponse>>('/navigation')).data,
  });
}

/**
 * Mount once in the shell. Replaces the static object list with the data-driven menu once the API answers;
 * until then (or when the tenant has no menu) the shell's own metadata-based list keeps working.
 */
export function useNavSync(enabled: boolean) {
  const q = useNavigationTree(enabled);
  useEffect(() => {
    const data = q.data;
    if (!data) return;
    // Only items an admin added take over the menu: seeded sidebar destinations are built in.
    const hasTenantMenu = data.tenant.some((n) => typeof n.target.rail !== 'string');
    const { sections, items } = projectNav(data.tenant, data.personal);
    sections.forEach(registerNavSection);
    setNavSource(NAV_SOURCE, items);
    // The shell's metadata source would list every object a second time: silence it while we own the menu.
    if (hasTenantMenu && getNavState().sources.get('metadata')?.length) setNavSource('metadata', []);
  }, [q.data]);
}

function useNavMutation<TVars, TOut = unknown>(fn: (v: TVars) => Promise<TOut>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: navKey() }) });
}

export const useCreateNavItem = () =>
  useNavMutation((i: Partial<ApiNavItem> & { type: ApiNavItem['type']; scope?: 'tenant' | 'member'; parentId?: string | null }) =>
    api.post<ItemResponse<ApiNavItem>>('/navigation/items', i));
export const useUpdateNavItem = () =>
  useNavMutation((v: { id: string; patch: Partial<Pick<ApiNavItem, 'label' | 'icon' | 'parentId' | 'position'>> }) =>
    api.patch<ItemResponse<ApiNavItem>>(`/navigation/items/${v.id}`, v.patch));
export const useDeleteNavItem = () => useNavMutation((id: string) => api.delete(`/navigation/items/${id}`));
export const useReorderNav = () => useNavMutation((ids: string[]) => api.put('/navigation/order', { ids }));
