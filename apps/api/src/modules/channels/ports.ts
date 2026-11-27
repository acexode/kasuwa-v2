import type { RequestContext } from '../../core/request-context/request-context';
import type { ChannelKind, Interactive, MediaRef, Money, SendPurpose } from './spi';

/* ---------------------------------------------------------------------------------------------------------------------
 * CHANNEL_SEND_PORT: provided by W4-5, consumed by W4-3 (ticket replies), W4-4 (sequences, broadcasts) and W4-6 (SMS).
 * ------------------------------------------------------------------------------------------------------------------- */
export const CHANNEL_SEND_PORT = Symbol('CHANNEL_SEND_PORT');

export type ChannelSendRequest = {
  channel: ChannelKind;
  purpose: SendPurpose;
  /** Destination address. Optional when `personId` or `conversationId` identifies it. */
  to?: string;
  personId?: string;
  conversationId?: string;
  text?: string;
  template?: { name: string; language?: string; variables?: string[] };
  media?: MediaRef[];
  interactive?: Interactive;
  /** Pin a channel account (a WhatsApp number, an SMS sender id). Otherwise the router picks one. */
  channelAccountId?: string;
  sender?: { type: 'AGENT' | 'BOT' | 'SYSTEM'; memberId?: string };
  /** A repeated key returns the first result instead of sending twice. */
  idempotencyKey?: string;
  /** Tags the message for the caller's own reporting (campaign id, sequence step...). */
  tag?: string;
};

export type ChannelSendResult =
  | { status: 'SENT'; messageId: string; conversationId: string; externalId: string | null; provider: string; cost: Money | null }
  | { status: 'BLOCKED'; reason: 'NO_CONSENT' | 'NO_RECIPIENT' | 'OUTSIDE_WINDOW' | 'TEMPLATE_NOT_APPROVED' | 'NO_CHANNEL' | 'INVALID'; detail: string }
  | { status: 'FAILED'; messageId: string | null; conversationId: string | null; reason: 'PROVIDER_ERROR'; detail: string };

export type ChannelEstimateRequest = {
  channel: ChannelKind;
  /** Destination numbers (country is derived), or a count by country. */
  recipients?: string[];
  countries?: Record<string, number>;
  text?: string;
  template?: { name: string; language?: string };
  category?: 'MARKETING' | 'UTILITY' | 'AUTHENTICATION' | 'SERVICE';
};

export type ChannelEstimate = { total: Money; messages: number; byCountry: Record<string, { messages: number; cost: Money }> };

export type ChannelTemplateInfo = { id: string; channelAccountId: string; name: string; language: string; category: string; status: string; components: unknown };

export type ChannelSendPort = {
  send(ctx: RequestContext, req: ChannelSendRequest): Promise<ChannelSendResult>;
  estimate(ctx: RequestContext, req: ChannelEstimateRequest): Promise<ChannelEstimate>;
  listTemplates(ctx: RequestContext, q: { channel: ChannelKind; status?: string; channelAccountId?: string }): Promise<ChannelTemplateInfo[]>;
};

/* ---------------------------------------------------------------------------------------------------------------------
 * Ports W4-5 consumes. Each has a production-safe fallback until wave 5 binds the real implementation.
 * ------------------------------------------------------------------------------------------------------------------- */

/** CONSENT_PORT (W4-9). `channel` is the lowercase channel name: `whatsapp`, `sms`, `webchat`, ... */
export const CONSENT_PORT = Symbol('CONSENT_PORT');
export type ConsentDecision = { allowed: boolean; reason?: string };
export type ConsentPort = {
  canContact(ctx: RequestContext, input: { personId: string | null; channel: string; purpose: SendPurpose; address?: string }): Promise<ConsentDecision>;
};
/** Until W4-9 is bound: marketing is blocked (consent cannot be proven), service and transactional pass. */
export const consentFallback: ConsentPort = {
  async canContact(_ctx, input) {
    return input.purpose === 'marketing' ? { allowed: false, reason: 'consent service not configured' } : { allowed: true };
  },
};

/** BUSINESS_HOURS_PORT (W4-3). */
export const BUSINESS_HOURS_PORT = Symbol('BUSINESS_HOURS_PORT');
export type BusinessHoursPort = { addBusinessTime(ctx: RequestContext, start: Date, minutes: number, calendarId: string | null): Promise<Date> };
/** Without a calendar the clock never stops: SLA timers are plain elapsed time. */
export const businessHoursFallback: BusinessHoursPort = {
  async addBusinessTime(_ctx, start, minutes) {
    return new Date(start.getTime() + minutes * 60_000);
  },
};

/** LEAD_PORT (W4-1). */
export const LEAD_PORT = Symbol('LEAD_PORT');
export type LeadCaptureInput = { name?: string; phone?: string; email?: string; message?: string; channel: string; programmeId?: string | null };
export type LeadPort = { captureLead(ctx: RequestContext, input: LeadCaptureInput, source: string): Promise<{ leadId?: string; personId?: string } | null> };
/** Not configured: no lead is created and the conversation stays attached to a contact only when one matches. */
export const leadFallback: LeadPort = { async captureLead() { return null; } };

/** ANSWER_BOT_PORT (W4-3's RAG answer bot). The fallback asks the S7 gateway directly, without knowledge-base context. */
export const ANSWER_BOT_PORT = Symbol('ANSWER_BOT_PORT');
export type AnswerBotPort = { answer(ctx: RequestContext, question: string, opts?: { language?: string }): Promise<{ answer: string; citations: { articleId: string; title: string }[] } | null> };
