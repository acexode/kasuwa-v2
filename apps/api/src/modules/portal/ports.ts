import { Injectable, Logger } from '@nestjs/common';

/**
 * Ports the portals consume. Each token is defined here (the consumer owns the interface); wave 5 binds the real
 * implementations by overriding the provider. Unbound fallbacks say "not available" and never grant anything.
 */

// ---- identity the portals pass to other streams --------------------------------------------------------------------

/** Who a portal call acts for. `level: 'contact'` means only that contact's own records; `'account'` the whole account. */
export type PortalScope = {
  tenantId: string;
  portalUserId: string;
  contactId: string | null;
  accountId: string | null;
  programmeIds: string[];
  level: 'contact' | 'account';
  locale: string;
};

export type PortalTicketSummary = {
  id: string; number: string | null; subject: string; status: string; priority: string | null; accountId: string | null; contactId: string | null;
  createdAt: string; updatedAt: string;
};
export type PortalTicketMessage = { id: string; author: string; fromCustomer: boolean; body: string; createdAt: string; attachments: { fileId: string; name: string }[] };
export type PortalTicketDetail = PortalTicketSummary & { description: string | null; messages: PortalTicketMessage[]; csatSubmitted: boolean };
export type KbArticleSummary = { id: string; slug: string | null; title: string; excerpt: string; locale: string; categoryName: string | null };
export type KbArticle = KbArticleSummary & { body: string; updatedAt: string };
export type AnswerBotResult = { answer: string; citations: { articleId: string; title: string; slug: string | null }[] };

/** SERVICE_PORTAL_PORT (owner W4-3). Every method receives the scope; implementations must enforce it themselves too. */
export type ServicePortalPort = {
  listTickets(scope: PortalScope, opts: { status?: string; limit: number; cursor?: string }): Promise<{ items: PortalTicketSummary[]; nextCursor: string | null }>;
  getTicket(scope: PortalScope, ticketId: string): Promise<PortalTicketDetail | null>;
  createTicket(scope: PortalScope, input: { subject: string; description: string; fileIds: string[] }): Promise<PortalTicketSummary>;
  replyToTicket(scope: PortalScope, ticketId: string, input: { body: string; fileIds: string[] }): Promise<PortalTicketMessage | null>;
  submitCsat(scope: PortalScope, ticketId: string, input: { score: number; comment?: string }): Promise<boolean>;
  searchKb(tenantId: string, input: { query: string; locale: string; limit: number }): Promise<KbArticleSummary[]>;
  getArticle(tenantId: string, idOrSlug: string, locale: string): Promise<KbArticle | null>;
  answerBot(tenantId: string, input: { question: string; locale: string }): Promise<AnswerBotResult>;
};
export const SERVICE_PORTAL_PORT = Symbol('SERVICE_PORTAL_PORT');

export type LeadInput = { firstName?: string; lastName?: string; companyName?: string; email?: string; phone?: string; message?: string; utm?: Record<string, string> };
/** LEAD_PORT (owner W4-1). */
export type LeadPort = { captureLead(tenantId: string, input: LeadInput, source: { channel: string; partnerId?: string; portalUserId?: string }): Promise<{ leadId: string; deduped: boolean }> };
export const LEAD_PORT = Symbol('LEAD_PORT');

export type QuoteSummary = { id: string; number: string | null; opportunityId: string | null; status: string; total: { amountMinor: string; currencyCode: string } | null };
export type InvoiceSummary = { id: string; number: string | null; status: string; total: { amountMinor: string; currencyCode: string } | null; dueDate: string | null };
/** PRICING_PORT (owner W4-2): only the read side the portals need. */
export type PricingPort = {
  quotesForOpportunities(tenantId: string, opportunityIds: string[]): Promise<QuoteSummary[]>;
  invoicesForAccount(tenantId: string, accountId: string): Promise<InvoiceSummary[]>;
};
export const PRICING_PORT = Symbol('PRICING_PORT');

// ---- BPO client portal ports (the dialler, QA and WFM are built elsewhere; permissioned reads only) ------------------------

export type SlaDashboard = {
  programmeId: string; asOf: string;
  metrics: { key: string; label: string; value: number | null; target: number | null; unit: string }[];
  /** Additive: one daily series per chart on the client dashboard. A null point is a day with nothing to measure. */
  trends?: DailyTrend[];
};
export type DailyTrend = { key: string; label: string; unit: string; points: { date: string; value: number | null }[] };
/** `kind` and `pdfUrl` are additive: the CSV link stays in `url`. */
export type ClientReport = { id: string; name: string; period: string; url: string | null; kind?: string; pdfUrl?: string | null };
export type ClientTicketRow = { id: string; number: string | null; subject: string; status: string; priority: string | null; createdAt: string; slaState: string | null };
export type UsageStatement = { programmeId: string; period: string; lines: { label: string; quantity: number; unit: string; amountMinor: string | null; currencyCode: string | null }[]; totalMinor: string | null; currencyCode: string | null };
export type PendingScript = { id: string; name: string; version: string; programmeId: string; submittedAt: string; summary: string | null };
export type RecordingRow = { id: string; programmeId: string; callAt: string; durationSeconds: number; agent: string | null };
export type QaResultRow = { id: string; programmeId: string; callId: string | null; score: number; maxScore: number; evaluatedAt: string };

/** BPO_PORTAL_PORT: any method may be missing; a missing method means that section shows "not available". */
export type BpoPortalPort = {
  slaDashboard?(tenantId: string, programmeId: string): Promise<SlaDashboard>;
  reports?(tenantId: string, programmeId: string): Promise<ClientReport[]>;
  /** Generates one report on demand; null when the kind, period or format is unknown. */
  reportFile?(tenantId: string, programmeId: string, kind: string, period: string, format: string): Promise<{ filename: string; contentType: string; content: Buffer } | null>;
  tickets?(tenantId: string, programmeId: string, opts: { status?: string; limit: number }): Promise<ClientTicketRow[]>;
  usageStatement?(tenantId: string, programmeId: string, period: string): Promise<UsageStatement | null>;
  pendingScripts?(tenantId: string, programmeId: string): Promise<PendingScript[]>;
  /** Called after the client's decision is stored; the dialler stream applies it to the script. */
  scriptDecided?(tenantId: string, programmeId: string, scriptId: string, decision: 'approved' | 'rejected', comment: string | null, decidedBy?: string): Promise<void>;
  recordings?(tenantId: string, programmeId: string, opts: { limit: number }): Promise<RecordingRow[]>;
  /** Short-lived signed URL; the implementation must check programme ownership itself. */
  recordingUrl?(tenantId: string, programmeId: string, recordingId: string, portalUserId?: string): Promise<string | null>;
  qaResults?(tenantId: string, programmeId: string, opts: { limit: number }): Promise<QaResultRow[]>;
};
export const BPO_PORTAL_PORT = Symbol('BPO_PORTAL_PORT');

// ---- outbound mail for portal flows (invitations, OTP codes) ---------------------------------------------------------------

export type PortalMailPort = { send(msg: { to: string; subject: string; text: string }): Promise<void> };
export const PORTAL_MAIL_PORT = Symbol('PORTAL_MAIL_PORT');

/** Dev and test driver: logs and keeps the last messages so tests can read codes and links. */
@Injectable()
export class LogPortalMail implements PortalMailPort {
  static readonly outbox: { to: string; subject: string; text: string }[] = [];
  private readonly log = new Logger('PortalMail');
  async send(msg: { to: string; subject: string; text: string }): Promise<void> {
    LogPortalMail.outbox.push(msg);
    if (LogPortalMail.outbox.length > 100) LogPortalMail.outbox.shift();
    this.log.log(`portal mail to ${msg.to}: ${msg.subject}`);
  }
}

// ---- customer self-service: invoices and chat (W23-D) ----------------------------------------------------------------------

export type PortalInvoice = {
  id: string; number: string | null; status: string; currency: string; totalMinor: string; balanceDueMinor: string; dueDate: string | null; issueDate: string | null; payable: boolean;
};
/** PORTAL_BILLING_PORT: the customer's own account only. `payLink` returns null when the invoice is not on the account or has no balance. */
export type PortalBillingPort = {
  invoices(scope: { tenantId: string; accountId: string }): Promise<PortalInvoice[]>;
  payLink(scope: { tenantId: string; accountId: string }, invoiceId: string): Promise<{ url: string } | null>;
};
export const PORTAL_BILLING_PORT = Symbol('PORTAL_BILLING_PORT');

/** PORTAL_CHAT_PORT: opens a session on the workspace web chat channel; the browser then uses the public web chat endpoints with the token. */
export type PortalChatPort = {
  available(tenantId: string): Promise<boolean>;
  start(tenantId: string, visitor: { name?: string; email?: string }): Promise<{ sessionToken: string; online: boolean } | null>;
};
export const PORTAL_CHAT_PORT = Symbol('PORTAL_CHAT_PORT');
