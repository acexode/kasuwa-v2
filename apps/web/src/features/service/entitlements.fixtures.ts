import type { Entitlement } from './use-entitlements';

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

export const ENTITLEMENTS_FIXTURE: Entitlement[] = [
  { id: 'ent-1', companyId: 'co-1', planName: 'Gold support plan', kind: 'cases', total: 40, used: 31, remaining: 9, startsOn: day(-200), endsOn: day(165), slaPolicyId: 'sla-gold', isActive: true },
  { id: 'ent-2', companyId: 'co-1', planName: 'On-site engineer hours', kind: 'hours', total: 20, used: 20, remaining: 0, startsOn: day(-60), endsOn: day(305), slaPolicyId: null, isActive: true },
  { id: 'ent-3', companyId: 'co-1', planName: 'Standard support 2024', kind: 'unlimited', total: null, used: 0, remaining: null, startsOn: day(-500), endsOn: day(-20), slaPolicyId: null, isActive: true },
];

export const SLA_POLICY_OPTIONS = [
  { id: 'sla-gold', name: 'Gold: 1h first response' },
  { id: 'sla-standard', name: 'Standard: 4h first response' },
];
