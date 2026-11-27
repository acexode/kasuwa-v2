/**
 * Statutory clock for data-subject requests, in calendar days. These are defaults the tenant can override in
 * compliance settings (`dsarDays`); confirm the figures with counsel before relying on them for a regulator.
 *   NDPA 2023 / GAID: one month (30 days). POPIA (PAIA-aligned access): 30 days.
 *   Kenya DPA 2019 s.40 (rectification/erasure): 14 days; access under the 2021 General Regulations: 7 days.
 */
export const DEFAULT_DSAR_DAYS: Record<string, Record<string, number>> = {
  NDPA: { ACCESS: 30, ERASURE: 30 },
  POPIA: { ACCESS: 30, ERASURE: 30 },
  KENYA_DPA: { ACCESS: 7, ERASURE: 14 },
};

export function dsarDueAt(received: Date, regime: string, type: string, overrides: Record<string, number> = {}): Date {
  const days = overrides[`${regime}.${type}`] ?? overrides[type] ?? DEFAULT_DSAR_DAYS[regime]?.[type] ?? 30;
  return new Date(received.getTime() + days * 86_400_000);
}

export type ClockState = 'on_track' | 'due_soon' | 'overdue' | 'closed';

export function clockState(dueAt: Date | null, status: string, now = new Date()): ClockState {
  if (status === 'COMPLETED' || status === 'REJECTED') return 'closed';
  if (!dueAt) return 'on_track';
  const left = dueAt.getTime() - now.getTime();
  if (left < 0) return 'overdue';
  return left < 3 * 86_400_000 ? 'due_soon' : 'on_track';
}
