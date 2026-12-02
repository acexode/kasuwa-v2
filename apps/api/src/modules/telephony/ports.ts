import type { RequestContext } from '../../core/request-context/request-context';

/** Provided by W4-6. Consumers: W4-1 (click-to-call on leads), W4-3 (call history on tickets). */
export const TELEPHONY_PORT = 'TELEPHONY_PORT';

export type CallSummary = {
  id: string;
  direction: string;
  status: string;
  fromNumber: string | null;
  toNumber: string | null;
  startedAt: string | null;
  durationSeconds: number | null;
  dispositionCode: string | null;
  agentId: string | null;
  hasRecording: boolean;
};

export type TelephonyPort = {
  /** Places a call to a number, optionally tied to a record so the resulting `call` links to it. */
  clickToCall(ctx: RequestContext, input: { to: string; personId?: string; leadId?: string; ticketId?: string; opportunityId?: string; campaign?: string }): Promise<{ callId: string; externalCallId: string; status: string }>;
  /** Calls linked to a record, newest first. `object` is `person`, `company`, `opportunity`, `lead` or `ticket`. */
  callHistory(ctx: RequestContext, target: { object: string; id: string }, limit?: number): Promise<CallSummary[]>;
};

/** Consumed from W4-9. Until wave 5 binds it, the fallback denies with `not_configured`. */
export const CONSENT_PORT = 'TELEPHONY_CONSENT_PORT';
export type ConsentPort = {
  canContact(ctx: RequestContext, input: { personId?: string; number: string; channel: 'voice'; purpose: string }): Promise<{ allowed: boolean; reason?: string }>;
};

/** Consumed from W4-3. Fallback: reads the `ticket` object through the records API when it exists, else empty. */
export const OPEN_TICKETS_PORT = 'OPEN_TICKETS_PORT';
export type TicketBrief = { id: string; subject: string; status: string };
export type OpenTicketsPort = { openTickets(ctx: RequestContext, personId: string, limit: number): Promise<TicketBrief[]> };

/** Consumed from the WFM system. Fallback reports `configured: false`. */
export const WFM_PORT = 'WFM_PORT';
export type AdherenceRow = { memberId: string; scheduledState: string; actualState: string; adherent: boolean };
export type AdherenceHistoryRow = { memberId: string; adherencePct: number | null };
export type WfmPort = {
  scheduleAdherence(ctx: RequestContext, memberIds: string[], at: Date): Promise<{ configured: boolean; rows: AdherenceRow[] }>;
  /** Share of scheduled time each member spent in the scheduled state over a period (0-100); null when the member had no schedule. */
  adherenceHistory(ctx: RequestContext, memberIds: string[], from: Date, to: Date): Promise<{ configured: boolean; rows: AdherenceHistoryRow[] }>;
};

/** Consumed from W4-1: creates a lead for a missed inbound call. Optional; no-op when unbound. */
export const MISSED_CALL_LEAD_PORT = 'MISSED_CALL_LEAD_PORT';
export type MissedCallLeadPort = { captureMissedCall(ctx: RequestContext, input: { number: string; callId: string }): Promise<{ leadId: string } | null> };
