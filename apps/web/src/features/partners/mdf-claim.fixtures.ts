// W24-C phase 1 sample data, replaced by the API in phase 2.

export type Money = { amountMinor: string; currencyCode: string };
/** Body of POST /portal/partner/mdf/:id/claim. Only APPROVED or CLAIM_REJECTED requests accept it; the claim may not exceed the approved amount. */
export type MdfClaimBody = { claimAmount: Money; claimNotes?: string; evidenceFileIds: string[] };
/** Response: the request, now CLAIM_SUBMITTED. */
export type MdfClaimResult = { id: string; status: 'CLAIM_SUBMITTED'; claimAmount: Money };

export const sampleClaim = (id: string, b: MdfClaimBody): MdfClaimResult => ({ id, status: 'CLAIM_SUBMITTED', claimAmount: b.claimAmount });
