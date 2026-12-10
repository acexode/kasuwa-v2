import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** The body of POST /partners/leads/distribute: at least a company, email or phone. */
export type DistributableLead = { firstName?: string; lastName?: string; companyName?: string; email?: string; phone?: string; message?: string; region?: string; industry?: string; source?: string };
/** Its response, as `presentStaff` returns it. `status` is OFFERED when a partner took the offer, UNASSIGNED when no rule or partner fits. */
export type PartnerLeadOffer = { id: string; ruleId: string | null; partnerId: string | null; leadId: string | null; lead: DistributableLead; status: 'OFFERED' | 'UNASSIGNED'; attempt: number; offeredAt: string; dueAt: string | null; rejectReason: string | null };
export type PartnerChoice = { id: string; name: string };

/**
 * POST /partners/leads/distribute (PARTNERS_MANAGE) with the lead as the body -> { data: PartnerLeadOffer }.
 * The first matching rule picks the partner; the screen only reports who was offered the lead and when the offer lapses. The offers list is read again afterwards.
 */
export function useDistributeLead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (lead: DistributableLead) => (await api.post<{ data: PartnerLeadOffer }>('/partners/leads/distribute', lead)).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk(getTenant(), 'w48', 'partners') }),
    onError: (e) => notify.error(e),
  });
}
