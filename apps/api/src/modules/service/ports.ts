/**
 * Ports around the service desk.
 *
 * Provided here:
 *  - SERVICE_PORTAL_PORT (W4-8): ticket list/create/reply for one portal contact, plus public knowledge-base search and read.
 *  - ANSWER_BOT_PORT (W4-5 chatbot, W4-8 portal): RAG answer with article citations.
 * Consumed here:
 *  - CHANNEL_SEND_PORT (W4-5): WhatsApp/SMS survey delivery. Until it is bound, those invites fail with "channel not configured".
 *
 * Tokens use `Symbol.for(...)` so another stream's own declaration of the same name resolves to the same provider.
 * Portal methods take the tenant and the portal contact (a `person` id) explicitly: the portal authenticates the contact
 * itself, this layer only scopes every query to that contact's tickets and to public, published knowledge.
 */

export type PortalTicketSummary = {
  id: string; number: number; subject: string; status: string; priority: string; channel: string; createdAt: string; updatedAt: string; solvedAt: string | null;
};
export type PortalMessage = { id: string; direction: 'inbound' | 'outbound'; authorName: string | null; bodyText: string; createdAt: string };
export type PortalTicketDetail = PortalTicketSummary & { description: string | null; messages: PortalMessage[] };

export type KbSearchHit = { articleId: string; title: string; slug: string | null; summary: string | null; locale: string; score: number; categoryId: string | null };
export type KbArticlePublic = { id: string; title: string; slug: string | null; summary: string | null; body: string; locale: string; categoryId: string | null; publishedAt: string | null; translations: { locale: string; slug: string | null; id: string }[] };

export type AnswerCitation = { articleId: string; title: string; slug: string | null };
export type AnswerResult = { answer: string; citations: AnswerCitation[]; confidence: 'high' | 'low' | 'none'; handoff: boolean };

export type ServicePortalPort = {
  listTickets(tenantId: string, personId: string, opts?: { status?: 'open' | 'closed' | 'all'; limit?: number }): Promise<PortalTicketSummary[]>;
  getTicket(tenantId: string, personId: string, ticketId: string): Promise<PortalTicketDetail | null>;
  createTicket(tenantId: string, personId: string, input: { subject: string; description?: string }): Promise<PortalTicketSummary>;
  /** Appends a customer reply; reopens a solved ticket. Returns null when the ticket is not this contact's. */
  reply(tenantId: string, personId: string, ticketId: string, body: string): Promise<PortalMessage | null>;
  searchKnowledge(tenantId: string, query: string, opts?: { locale?: string; limit?: number }): Promise<KbSearchHit[]>;
  getArticle(tenantId: string, idOrSlug: string, locale?: string): Promise<KbArticlePublic | null>;
  answer(tenantId: string, question: string, opts?: { locale?: string }): Promise<AnswerResult>;
};

export type AnswerBotPort = {
  answer(tenantId: string, question: string, opts?: { locale?: string; includeInternal?: boolean }): Promise<AnswerResult>;
};

export const SERVICE_PORTAL_PORT = Symbol.for('SERVICE_PORTAL_PORT');
export const ANSWER_BOT_PORT = Symbol.for('ANSWER_BOT_PORT');

/** Consumed from W4-5. Defined here as the consumer; the owner binds the same token. */
export type ChannelSendPort = {
  sendText(tenantId: string, input: { channel: 'whatsapp' | 'sms'; to: string; text: string; personId?: string | null }): Promise<{ ok: boolean; error?: string }>;
};
export const CHANNEL_SEND_PORT = Symbol.for('CHANNEL_SEND_PORT');
