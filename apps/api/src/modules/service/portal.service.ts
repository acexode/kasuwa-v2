import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, toIso } from '../../core/db/db.service';
import { systemContext } from '../../core/request-context/request-context';
import { AnswerBotService } from '../knowledge/answer-bot.service';
import { KnowledgeService } from '../knowledge/knowledge.service';
import type { AnswerResult, KbArticlePublic, KbSearchHit, PortalMessage, PortalTicketDetail, PortalTicketSummary, ServicePortalPort } from './ports';
import { TicketsService } from './tickets.service';

type T = { id: string; number: number; subject: string; description: string | null; status: string; priority: string; channel: string; created_at: string; updated_at: string; solved_at: string | null };
const summary = (t: T): PortalTicketSummary => ({ id: t.id, number: t.number, subject: t.subject, status: t.status, priority: t.priority, channel: t.channel, createdAt: toIso(t.created_at), updatedAt: toIso(t.updated_at), solvedAt: t.solved_at ? toIso(t.solved_at) : null });

/**
 * SERVICE_PORTAL_PORT. The portal (W4-8) authenticates the contact; every query here is pinned to that contact's own tickets.
 * Internal notes and system messages never leave this layer. Knowledge access is limited to published public articles.
 */
@Injectable()
export class PortalService implements ServicePortalPort {
  constructor(private readonly db: DbService, private readonly tickets: TicketsService, private readonly kb: KnowledgeService, private readonly bot: AnswerBotService) {}

  async listTickets(tenantId: string, personId: string, opts: { status?: 'open' | 'closed' | 'all'; limit?: number } = {}): Promise<PortalTicketSummary[]> {
    const limit = Math.min(opts.limit ?? 50, 200);
    const status = opts.status ?? 'all';
    return this.db.withTenantTx(systemContext(tenantId), async (tx) => (await rows<T>(tx, sql`select * from ticket where contact_id = ${personId} and deleted_at is null and merged_into_id is null
      ${status === 'open' ? sql`and status in ('new', 'open', 'pending', 'on_hold')` : status === 'closed' ? sql`and status in ('solved', 'closed')` : sql``}
      order by created_at desc limit ${limit}`)).map(summary));
  }

  async getTicket(tenantId: string, personId: string, ticketId: string): Promise<PortalTicketDetail | null> {
    return this.db.withTenantTx(systemContext(tenantId), async (tx) => {
      const t = await row<T>(tx, sql`select * from ticket where id = ${ticketId} and contact_id = ${personId} and deleted_at is null`);
      if (!t) return null;
      const messages = (await rows<{ id: string; direction: 'inbound' | 'outbound'; author_name: string | null; body_text: string; created_at: string }>(tx,
        sql`select id, direction, author_name, body_text, created_at from ticket_message where ticket_id = ${ticketId} and kind = 'public' order by created_at, id`))
        .map((m): PortalMessage => ({ id: m.id, direction: m.direction, authorName: m.author_name, bodyText: m.body_text, createdAt: toIso(m.created_at) }));
      return { ...summary(t), description: t.description, messages };
    });
  }

  async createTicket(tenantId: string, personId: string, input: { subject: string; description?: string }): Promise<PortalTicketSummary> {
    const sys = systemContext(tenantId);
    const p = await this.db.withTenantTx(sys, (tx) => row<{ programme_id: string | null }>(tx, sql`select programme_id from person where id = ${personId} and deleted_at is null`));
    if (!p) throw new Error('Unknown contact');
    const t = await this.tickets.create(sys, { subject: input.subject.slice(0, 300), description: input.description, contactId: personId, channel: 'portal', programmeId: p.programme_id });
    return summary({ id: t.id as string, number: t.number as number, subject: t.subject as string, description: (t.description as string | null) ?? null, status: t.status as string, priority: t.priority as string, channel: t.channel as string, created_at: t.createdAt as string, updated_at: t.updatedAt as string, solved_at: null });
  }

  async reply(tenantId: string, personId: string, ticketId: string, body: string): Promise<PortalMessage | null> {
    const own = await this.db.withTenantTx(systemContext(tenantId), (tx) => row<{ status: string }>(tx, sql`select status from ticket where id = ${ticketId} and contact_id = ${personId} and deleted_at is null`));
    if (!own || own.status === 'closed') return null;
    const m = await this.tickets.customerMessage(tenantId, ticketId, { body: body.slice(0, 20000), personId, channel: 'portal' });
    return m ? { id: m.id, direction: 'inbound', authorName: m.authorName, bodyText: m.bodyText, createdAt: m.createdAt } : null;
  }

  searchKnowledge(tenantId: string, query: string, opts: { locale?: string; limit?: number } = {}): Promise<KbSearchHit[]> {
    return this.kb.searchFor(systemContext(tenantId), query, { scope: 'public', locale: opts.locale, limit: opts.limit, log: 'portal' });
  }

  getArticle(tenantId: string, idOrSlug: string, locale?: string): Promise<KbArticlePublic | null> {
    return this.kb.readPublic(tenantId, idOrSlug, locale);
  }

  answer(tenantId: string, question: string, opts: { locale?: string } = {}): Promise<AnswerResult> {
    return this.bot.answer(tenantId, question, { locale: opts.locale, includeInternal: false });
  }
}
