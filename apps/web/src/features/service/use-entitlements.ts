'use client';

import { PermissionFlag } from '@kasuwa/shared/permission-flags';
import { api } from '@/lib/api';
import { useCan, type QueryShape } from '@/lib/use-can';
import { useQuietAction } from '@/lib/use-quiet-action';
import { useServiceQuery } from './hooks';

/** `GET /entitlements?companyId=` item (admin.service.ts `entView`). `remaining` is null for unlimited plans. */
export type Entitlement = {
  id: string; companyId: string; planName: string; kind: 'cases' | 'hours' | 'unlimited'; total: number | null; used: number; remaining: number | null;
  startsOn: string | null; endsOn: string | null; slaPolicyId: string | null; isActive: boolean;
};
/** `POST /entitlements` body. A cases or hours plan needs a total. */
export type EntitlementInput = { companyId: string; planName: string; kind: Entitlement['kind']; total?: number | null; startsOn?: string | null; endsOn?: string | null; slaPolicyId?: string | null };

export type EntitlementsApi = {
  entitlements: QueryShape<Entitlement[]>;
  slaPolicies: { id: string; name: string }[];
  /** Adding a plan is `SERVICE_ADMIN`; consuming is open to any agent who can open the ticket. */
  canAdd: boolean;
  add: (input: EntitlementInput) => Promise<Entitlement>;
  /** `POST /entitlements/:id/consume` `{ amount }`. The API answers 409 when the plan has run out. */
  consume: (id: string, amount: number) => Promise<Entitlement>;
};

/** Plain-words state of a plan, used for the badge on both screens. */
export function entitlementState(e: Entitlement, today = new Date().toISOString().slice(0, 10)): 'active' | 'expired' | 'usedUp' | 'off' {
  if (!e.isActive) return 'off';
  if (e.endsOn && e.endsOn < today) return 'expired';
  if (e.kind !== 'unlimited' && e.remaining !== null && e.remaining <= 0) return 'usedUp';
  return 'active';
}

export function useEntitlements(companyId: string | null): EntitlementsApi {
  const canAdd = useCan(PermissionFlag.SERVICE_ADMIN);
  const entitlements = useServiceQuery<Entitlement[]>(companyId ? `/entitlements?companyId=${companyId}` : null);
  const policies = useServiceQuery<{ id: string; name: string }[]>('/sla-policies');
  const add = useQuietAction((input: EntitlementInput) => api.post<{ data: Entitlement }>('/entitlements', input).then((r) => r.data), 'service');
  const consume = useQuietAction((v: { id: string; amount: number }) => api.post<{ data: Entitlement }>(`/entitlements/${v.id}/consume`, { amount: v.amount }).then((r) => r.data), 'service');
  return {
    entitlements: { data: entitlements.data, isLoading: entitlements.isLoading && !!companyId, isError: entitlements.isError },
    slaPolicies: (policies.data ?? []).map((p) => ({ id: p.id, name: p.name })),
    canAdd,
    add: (input) => add.mutateAsync(input),
    // The API answers 409 when the plan has run out: the rejection reaches the caller untouched.
    consume: (id, amount) => consume.mutateAsync({ id, amount }),
  };
}
