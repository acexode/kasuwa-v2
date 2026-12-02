/**
 * Ports this stream consumes. The owning stream (see docs/streams/W4-crm-modules.md) binds the real implementation in wave 5
 * by providing the same token from a global module. Until then the fallbacks below apply, and none of them is permissive.
 */
import type { Tx } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';

export type MarketingChannel = 'email' | 'whatsapp' | 'sms';

// ---- CONSENT_PORT (W4-9) ----------------------------------------------------------------------------------
export const CONSENT_PORT = Symbol('CONSENT_PORT');
export type ConsentDecision = {
  allowed: boolean;
  /** Why not: `not_configured` (fallback), `no_consent`, `dnd`, `quiet_hours`, `frequency_cap`, `blocked_day`. */
  reason?: string;
  /** For `quiet_hours`: the first moment sending is allowed again. */
  retryAt?: Date;
};
export type ConsentPort = {
  /** False for the fallback: the UI shows that consent is not configured. */
  readonly configured: boolean;
  canContact(tx: Tx, tenantId: string, q: { personId: string; channel: MarketingChannel; purpose: 'marketing' | 'sales' | 'service'; at?: Date }): Promise<ConsentDecision>;
  /** Writes a consent-ledger entry (form checkbox) or an opt-out (STOP keyword). */
  record(tx: Tx, tenantId: string, e: { personId: string; channel: MarketingChannel; purpose: string; granted: boolean; source: string; textVersion?: string; evidence?: Record<string, unknown> }): Promise<void>;
  /**
   * Same, for a subject that is not (yet) a contact: a lead (with the address the consent was given for) or a bare address
   * (email or phone), which then governs every record that uses it. Optional: the fallback stores nothing.
   */
  recordFor?(tx: Tx, tenantId: string, e: { leadId?: string; address?: string; channel: MarketingChannel; purpose: string; granted: boolean; source: string; textVersion?: string; evidence?: Record<string, unknown> }): Promise<void>;
  /** Stores the lawful basis for processing (the form's notice), apart from any communication consent. Optional: the fallback stores nothing. */
  recordProcessingBasis?(tx: Tx, tenantId: string, e: { personId?: string; leadId?: string; lawfulBasis: string; noticeVersion?: string; noticeText?: string; source: string; evidence?: Record<string, unknown> }): Promise<void>;
};

/** Deny everything: a contact whose consent cannot be verified must not receive marketing. */
export const denyConsentFallback: ConsentPort = {
  configured: false,
  canContact: () => Promise.resolve({ allowed: false, reason: 'not_configured' }),
  // The ledger is owned by W4-9; nothing is written until it is bound.
  record: () => Promise.resolve(),
};

// ---- CHANNEL_SEND_PORT (W4-5) -----------------------------------------------------------------------------
export const CHANNEL_SEND_PORT = Symbol('CHANNEL_SEND_PORT');
export type ChannelMessage = {
  channel: 'whatsapp' | 'sms';
  to: string;
  personId?: string;
  text?: string;
  template?: { name: string; language: string; params?: string[] };
};
export type ChannelSendPort = {
  readonly configured: boolean;
  send(tenantId: string, m: ChannelMessage): Promise<{ messageId: string }>;
};
export const unavailableChannelFallback: ChannelSendPort = {
  configured: false,
  send: () => Promise.reject(new Error('channel_not_configured')),
};

// ---- LEAD_PORT (W4-1) -------------------------------------------------------------------------------------
export const LEAD_PORT = Symbol('LEAD_PORT');
export type LeadInput = {
  firstName?: string; lastName?: string; email?: string; phone?: string; company?: string; jobTitle?: string; city?: string;
  extra?: Record<string, unknown>;
  utm?: Record<string, string>;
};
export type LeadResult = { personId: string | null; leadId?: string | null; created: boolean };
export type LeadPort = {
  captureLead(ctx: RequestContext, input: LeadInput, source: { kind: 'form' | 'event' | 'api'; id?: string; name?: string; target?: 'lead' | 'contact'; /** Contact target: also match an existing contact on its phone number (audience lead_and_contact). */ matchPhone?: boolean }): Promise<LeadResult>;
};

// ---- SCORING_PORT (W4-7) ----------------------------------------------------------------------------------
export const SCORING_PORT = Symbol('SCORING_PORT');
export type ScoringPort = {
  readonly configured: boolean;
  /** The AI score of a lead or deal, if W4-7 has one. */
  getScore(tx: Tx, tenantId: string, object: string, id: string): Promise<{ score: number; grade?: string } | null>;
};
export const noScoreFallback: ScoringPort = { configured: false, getScore: () => Promise.resolve(null) };
