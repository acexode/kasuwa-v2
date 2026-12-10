import { useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

/** GET /reference/ng-locations -> { data: string[] } (states), and GET /reference/ng-locations?state=Lagos -> { data: string[] } (its LGAs). */
export const useNgStates = () => useQuery({ queryKey: qk(getTenant(), 'reference', 'ng-states'), staleTime: Infinity, queryFn: async () => (await api.get<{ data: string[] }>('/reference/ng-locations')).data });
export const useNgLgas = (state: string) => useQuery({ queryKey: qk(getTenant(), 'reference', 'ng-lgas', state), enabled: !!state, staleTime: Infinity, queryFn: async () => (await api.get<{ data: string[] }>('/reference/ng-locations', { query: { state } })).data });
