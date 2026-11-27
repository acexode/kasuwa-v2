'use client';

import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';

export type ObjectAction = 'read' | 'create' | 'update' | 'softDelete' | 'destroy';
export type ObjectAccess = Record<ObjectAction, boolean>;

type TenantInfo = { me?: { permissionFlags?: string[] } };

/** Caller's permission flags and per-object access. While loading (or if the call fails) everything is allowed: the API enforces, this only hides what would be refused. */
export function useAccess() {
  const tenant = useQuery({
    queryKey: qk(getTenant(), 'tenant', 'me'),
    queryFn: async () => (await api.get<ItemResponse<TenantInfo>>('/tenant')).data,
    staleTime: 60_000,
  });
  const objects = useQuery({
    queryKey: qk(getTenant(), 'tenant', 'object-access'),
    queryFn: async () => (await api.get<ItemResponse<Record<string, ObjectAccess>>>('/tenant/object-access')).data,
    staleTime: 60_000,
  });
  const flags = useMemo(() => (tenant.data?.me?.permissionFlags ? new Set(tenant.data.me.permissionFlags) : null), [tenant.data]);
  const map = objects.data ?? null;
  const has = useCallback((flag: string) => (flags ? flags.has(flag) : true), [flags]);
  const can = useCallback((object: string, action: ObjectAction) => (map && map[object] ? map[object]![action] : true), [map]);
  return useMemo(() => ({ has, can, ready: !!flags && !!map }), [has, can, flags, map]);
}
