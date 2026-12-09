'use client';

import { PermissionFlag } from '@kasuwa/shared';
import { fixtureId, ready, useCan, useFixtureRows, type FixtureQuery } from '@/lib/fixture-hook';
import { ENTITLEMENTS_FIXTURE, SLA_POLICY_OPTIONS } from './entitlements.fixtures';

/** `GET /entitlements?companyId=` item (admin.service.ts `entView`). `remaining` is null for unlimited plans. */
export type Entitlement = {
  id: string; companyId: string; planName: string; kind: 'cases' | 'hours' | 'unlimited'; total: number | null; used: number; remaining: number | null;
  startsOn: string | null; endsOn: string | null; slaPolicyId: string | null; isActive: boolean;
};
/** `POST /entitlements` body. A cases or hours plan needs a total. */
export type EntitlementInput = { companyId: string; planName: string; kind: Entitlement['kind']; total?: number | null; startsOn?: string | null; endsOn?: string | null; slaPolicyId?: string | null };

export type EntitlementsApi = {
  entitlements: FixtureQuery<Entitlement[]>;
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
  const [rows, setRows] = useFixtureRows(ENTITLEMENTS_FIXTURE);
  return {
    entitlements: companyId ? ready(rows) : { data: undefined, isLoading: false, isError: false },
    slaPolicies: SLA_POLICY_OPTIONS,
    canAdd,
    add: async (input) => {
      const total = input.kind === 'unlimited' ? null : input.total ?? 0;
      const row: Entitlement = { id: fixtureId('ent'), companyId: input.companyId, planName: input.planName, kind: input.kind, total, used: 0, remaining: total, startsOn: input.startsOn ?? null, endsOn: input.endsOn ?? null, slaPolicyId: input.slaPolicyId ?? null, isActive: true };
      setRows((r) => [...r, row]);
      return row;
    },
    consume: async (id, amount) => {
      const e = rows.find((x) => x.id === id);
      if (!e) throw new Error('Entitlement not found');
      if (e.kind === 'unlimited') return e;
      if (e.total !== null && e.used + amount > e.total) throw new Error(`Only ${Math.max(0, e.total - e.used)} ${e.kind} remaining on "${e.planName}"`);
      const next: Entitlement = { ...e, used: e.used + amount, remaining: e.total === null ? null : Math.max(0, e.total - e.used - amount) };
      setRows((r) => r.map((x) => (x.id === id ? next : x)));
      return next;
    },
  };
}
