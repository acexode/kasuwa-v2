import { useMutation } from '@tanstack/react-query';
import { notify } from '@/shell/notify';
import { sampleOffer, type DistributableLead, type PartnerChoice, type PartnerLeadOffer } from './lead-distribute.fixtures';

export type { DistributableLead, PartnerChoice, PartnerLeadOffer };

/**
 * Phase 2: POST /partners/leads/distribute (PARTNERS_MANAGE) with the lead as the body -> { data: PartnerLeadOffer }.
 * The first matching rule picks the partner; the screen only reports who was offered the lead and when the offer lapses. Refetch GET /partners/leads.
 */
export function useDistributeLead(partners: PartnerChoice[]) {
  return useMutation({ mutationFn: async (lead: DistributableLead): Promise<PartnerLeadOffer> => sampleOffer(lead, partners), onError: (e) => notify.error(e) });
}
