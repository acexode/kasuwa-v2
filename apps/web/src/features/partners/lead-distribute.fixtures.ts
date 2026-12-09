// W24-C phase 1 sample data, replaced by the API in phase 2.

/** The body of POST /partners/leads/distribute: at least a company, email or phone. */
export type DistributableLead = { firstName?: string; lastName?: string; companyName?: string; email?: string; phone?: string; message?: string; region?: string; industry?: string; source?: string };
/** Its response, as `presentStaff` returns it. `status` is OFFERED when a partner took the offer, UNASSIGNED when no rule or partner fits. */
export type PartnerLeadOffer = { id: string; ruleId: string | null; partnerId: string | null; leadId: string | null; lead: DistributableLead; status: 'OFFERED' | 'UNASSIGNED'; attempt: number; offeredAt: string; dueAt: string | null; rejectReason: string | null };

export type PartnerChoice = { id: string; name: string };

/** Phase 1 stand-in for the rules engine: the first partner is offered the lead, none means nothing fits. */
export function sampleOffer(lead: DistributableLead, partners: PartnerChoice[]): PartnerLeadOffer {
  const now = Date.now();
  const first = partners[0];
  return {
    id: `offer-${now}`, ruleId: first ? 'rule-1' : null, partnerId: first?.id ?? null, leadId: null, lead,
    status: first ? 'OFFERED' : 'UNASSIGNED', attempt: 1, offeredAt: new Date(now).toISOString(), dueAt: first ? new Date(now + 48 * 3_600_000).toISOString() : null, rejectReason: null,
  };
}
