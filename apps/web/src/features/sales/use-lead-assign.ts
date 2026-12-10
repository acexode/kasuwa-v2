import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** POST /leads/:id/assign response: the owner the rules picked (or the current one), the rule that matched, and whether anything changed. */
export type LeadAssignResult = { ownerId: string | null; ruleName?: string; changed: boolean };

/**
 * POST /leads/:id/assign (no body; update on `lead`) -> { data: { ownerId, ruleName?, changed } }.
 * The server picks the owner from the assignment rules, so the screen offers "Assign by rules", not a person picker.
 */
export function useAssignLead(leadId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: ['lead-assign', leadId],
    mutationFn: async (): Promise<LeadAssignResult> => (await api.post<{ data: LeadAssignResult }>(`/leads/${leadId}/assign`)).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk(getTenant(), 'records', 'lead') }),
    onError: (e) => notify.error(e),
  });
}
