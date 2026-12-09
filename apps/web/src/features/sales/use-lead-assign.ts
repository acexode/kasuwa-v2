import { useMutation } from '@tanstack/react-query';
import { notify } from '@/shell/notify';
import { sampleAssignment, type LeadAssignResult } from './lead-assign.fixtures';

export type { LeadAssignResult };

/**
 * Phase 2: POST /leads/:id/assign (no body; update on `lead`) -> { data: { ownerId, ruleName?, changed } }.
 * The server picks the owner from the assignment rules, so the screen offers "Assign by rules", not a person picker.
 */
export function useAssignLead(leadId: string) {
  return useMutation({
    mutationKey: ['lead-assign', leadId],
    mutationFn: async (v: { candidateOwnerIds: string[]; currentOwnerId: string | null }): Promise<LeadAssignResult> => sampleAssignment(v.candidateOwnerIds, v.currentOwnerId),
    onError: (e) => notify.error(e),
  });
}
