/**
 * LEAD_PORT (owner: W4-1). Consumers (W4-4 forms, W4-5 channels, W4-8 portal) inject it by this string token. The tenant is
 * part of the input because public entry points (forms, webhooks) have no request context.
 */
export const LEAD_PORT = 'LEAD_PORT';

export type LeadCaptureInput = {
  tenantId: string;
  programmeId?: string | null;
  /** `{ firstName, lastName }` or a single "First Last" string. */
  name?: { firstName?: string; lastName?: string } | string;
  email?: string;
  phone?: string;
  companyName?: string;
  notes?: string;
  rating?: 'HOT' | 'WARM' | 'COLD';
  utm?: { source?: string; medium?: string; campaign?: string; term?: string; content?: string };
  tagIds?: string[];
};

export type LeadCaptureResult = {
  outcome: 'created' | 'duplicate';
  leadId: string;
  ownerId: string | null;
  /** Set when an existing lead matched; the new submission was recorded on its timeline instead of creating a second lead. */
  matchedOn?: string[];
  /** A contact already exists with the same email or phone (the lead is still created, so sales can convert-and-link). */
  existingContactId?: string | null;
};

export type LeadPort = {
  captureLead(input: LeadCaptureInput, source: string): Promise<LeadCaptureResult>;
};
