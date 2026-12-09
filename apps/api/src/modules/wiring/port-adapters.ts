import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import type { AnswerBotPort as ChannelAnswerBotPort } from '../channels/ports';
import type { BusinessHoursPort as ChannelHoursPort, ChannelSendRequest, ConsentPort as ChannelConsentPort, LeadPort as ChannelLeadPort } from '../channels/ports';
import { ChannelSendService } from '../channels/send.service';
import { CONSENT_CHANNELS, type ConsentChannel, type ConsentPurpose } from '../consent/consent.port';
import { ConsentService } from '../consent/consent.service';
import { RecordingsService } from '../telephony/recordings.service';
import { ScriptingService } from '../scripting/scripting.service';
import { isReportKind, listReports, reportFile, usageStatement } from './bpo-sections';
import { LeadCaptureService } from '../leads/capture.service';
import { MissedCallService } from '../leads/missed-call.service';
import type { ChannelMessage, ChannelSendPort as MarketingSendPort, ConsentPort as MarketingConsentPort, LeadPort as MarketingLeadPort, ScoringPort as MarketingScoringPort } from '../marketing/ports';
import { type Mailer } from '../messaging/mailer/mailer';
import { pgArray } from '../portal/pg';
import { LogPortalMail, type PortalBillingPort, type PortalChatPort, type PortalInvoice, type BpoPortalPort, type DailyTrend, type KbArticle, type KbArticleSummary, type LeadPort as PartnerLeadPort, type PortalMailPort, type PortalScope, type PortalTicketDetail, type PortalTicketMessage, type PortalTicketSummary, type PricingPort as PortalPricingPort, type ServicePortalPort as PortalPort } from '../portal/ports';
import { buildTrends, TREND_DAYS } from './bpo-trends';
import type { PricingPort } from '../catalog/ports';
import { WebchatService } from '../channels/webchat.service';
import { PaymentsService } from '../payments/payments.service';
import type { MissedCallLeadPort } from '../telephony/ports';
import type { ConsentPort as TelephonyConsentPort } from '../telephony/ports';
import type { ConsentPort as SalesConsentPort, SalesTicketsPort, ScoringPort as SalesScoringPort, TerritoryPort as SalesTerritoryPort } from '../sales/ports';
import { ScoringService } from '../insights/scoring.service';
import { TerritoryService } from '../territories/territory.service';
import { BusinessHoursService } from '../business-hours/business-hours.service';
import type { AnswerBotPort as ServiceAnswerBotPort, ChannelSendPort as ServiceSendPort, ServicePortalPort as ServiceDeskPort } from '../service/ports';
import { SurveysService } from '../surveys/surveys.service';

/* ---------------------------------------------------------------------------------------------------------------------
 * One adapter per consumer-declared port. Each consumer keeps its own copy of the interface (Wave 4 rule), so the real
 * providers (consent, channels, leads, service desk, ...) are reshaped here. The wiring module binds them; when the
 * provider module is not loaded the token stays unbound and the consumer's safe fallback applies.
 * ------------------------------------------------------------------------------------------------------------------- */

const asConsentChannel = (c: string): ConsentChannel | null => {
  const u = c.toUpperCase();
  return (CONSENT_CHANNELS as readonly string[]).includes(u) ? (u as ConsentChannel) : null;
};
const asPurpose = (p: string): ConsentPurpose => (p === 'marketing' || p === 'transactional' ? p : 'service');

// ---- CONSENT_PORT ------------------------------------------------------------------------------------------------------

/** W4-4 marketing: broadcasts, journeys, sequences, segments, forms, opt-outs. */
@Injectable()
export class MarketingConsentAdapter implements MarketingConsentPort {
  readonly configured = true;
  constructor(private readonly consent: ConsentService) {}

  async canContact(tx: Tx, tenantId: string, q: Parameters<MarketingConsentPort['canContact']>[2]): ReturnType<MarketingConsentPort['canContact']> {
    const channel = asConsentChannel(q.channel);
    if (!channel) return { allowed: false, reason: 'no_consent' };
    // "sales" is a relationship message: the same rules as service.
    const d = await this.consent.canContact(q.personId, channel, asPurpose(q.purpose), { tx, tenantId, at: q.at });
    return d.allowed ? { allowed: true } : { allowed: false, reason: d.reason, retryAt: d.retryAt ? new Date(d.retryAt) : undefined };
  }

  async record(tx: Tx, tenantId: string, e: Parameters<MarketingConsentPort['record']>[2]): Promise<void> {
    const channel = asConsentChannel(e.channel);
    if (!channel) return;
    const ctx = systemContext(tenantId);
    const input = { personId: e.personId, channel, purpose: e.purpose, source: e.source, textVersion: e.textVersion, evidence: e.evidence };
    if (e.granted) await this.consent.grant(ctx, tx, input);
    else await this.consent.withdraw(ctx, tx, input);
  }

  async recordFor(tx: Tx, tenantId: string, e: Parameters<NonNullable<MarketingConsentPort['recordFor']>>[2]): Promise<void> {
    const channel = asConsentChannel(e.channel);
    const subject = e.leadId ? { leadId: e.leadId, contactPoint: e.address } : e.address ? { contactPoint: e.address } : null;
    if (!channel || !subject) return;
    const input = { ...subject, channel, purpose: e.purpose, source: e.source, textVersion: e.textVersion, evidence: e.evidence };
    if (e.granted) await this.consent.grant(systemContext(tenantId), tx, input);
    else await this.consent.withdraw(systemContext(tenantId), tx, input);
  }

  async recordProcessingBasis(tx: Tx, tenantId: string, e: NonNullable<Parameters<NonNullable<MarketingConsentPort['recordProcessingBasis']>>[2]>): Promise<void> {
    await this.consent.recordProcessingBasis(systemContext(tenantId), tx, e);
  }
}

/** W4-5 channels: the check runs per send. Channels the ledger does not model (web chat, social) keep the fallback rule. */
@Injectable()
export class ChannelsConsentAdapter implements ChannelConsentPort {
  constructor(private readonly consent: ConsentService) {}

  async canContact(ctx: RequestContext, input: Parameters<ChannelConsentPort['canContact']>[1]): ReturnType<ChannelConsentPort['canContact']> {
    const channel = asConsentChannel(input.channel);
    if (!channel || !input.personId) {
      if (input.purpose === 'marketing') return { allowed: false, reason: 'marketing needs a known contact with recorded consent' };
      if (channel && input.address && ['SMS', 'WHATSAPP', 'VOICE'].includes(channel) && input.purpose !== 'transactional' && (await this.consent.isDnd(input.address, { ctx }))) return { allowed: false, reason: 'dnd' };
      return { allowed: true };
    }
    const d = await this.consent.canContact(input.personId, channel, input.purpose, { ctx, address: input.address });
    return d.allowed ? { allowed: true } : { allowed: false, reason: d.reason };
  }
}

/** W4-1 sales: a plain yes/no for the 360 summary. */
@Injectable()
export class SalesConsentAdapter implements SalesConsentPort {
  constructor(private readonly consent: ConsentService) {}

  async canContact(personId: string, channel: string, purpose: string, ctx: RequestContext): Promise<boolean> {
    const c = asConsentChannel(channel);
    return !!c && (await this.consent.canContact(personId, c, asPurpose(purpose), { ctx })).allowed;
  }
}

/** W4-6 telephony: voice calls; a number without a known person is checked against DND only and never for marketing. */
@Injectable()
export class TelephonyConsentAdapter implements TelephonyConsentPort {
  constructor(private readonly consent: ConsentService) {}

  async canContact(ctx: RequestContext, input: Parameters<TelephonyConsentPort['canContact']>[1]): ReturnType<TelephonyConsentPort['canContact']> {
    const purpose = asPurpose(input.purpose);
    if (input.personId) {
      const d = await this.consent.canContact(input.personId, 'VOICE', purpose, { ctx, address: input.number });
      return d.allowed ? { allowed: true } : { allowed: false, reason: d.reason };
    }
    if (purpose === 'marketing') return { allowed: false, reason: 'no_consent' };
    if (purpose !== 'transactional' && (await this.consent.isDnd(input.number, { ctx }))) return { allowed: false, reason: 'dnd' };
    return { allowed: true };
  }
}

// ---- CHANNEL_SEND_PORT -------------------------------------------------------------------------------------------------

/** W4-4: marketing sends go through the channel layer, which checks consent again for the `marketing` purpose. */
@Injectable()
export class MarketingSendAdapter implements MarketingSendPort {
  readonly configured = true;
  constructor(private readonly channels: ChannelSendService) {}

  async send(tenantId: string, m: ChannelMessage): Promise<{ messageId: string }> {
    const req: ChannelSendRequest = {
      channel: m.channel === 'sms' ? 'SMS' : 'WHATSAPP', purpose: 'marketing', to: m.to, personId: m.personId, text: m.text,
      template: m.template ? { name: m.template.name, language: m.template.language, variables: m.template.params } : undefined,
      sender: { type: 'SYSTEM' },
    };
    const r = await this.channels.send(systemContext(tenantId), req);
    if (r.status === 'SENT') return { messageId: r.messageId };
    throw new Error(r.status === 'BLOCKED' ? `blocked_${r.reason.toLowerCase()}` : r.detail);
  }
}

/** W4-3 surveys: a service message with a link. */
@Injectable()
export class ServiceSendAdapter implements ServiceSendPort {
  constructor(private readonly channels: ChannelSendService) {}

  async sendText(tenantId: string, input: Parameters<ServiceSendPort['sendText']>[1]): Promise<{ ok: boolean; error?: string }> {
    const r = await this.channels.send(systemContext(tenantId), {
      channel: input.channel === 'sms' ? 'SMS' : 'WHATSAPP', purpose: 'service', to: input.to, personId: input.personId ?? undefined, text: input.text, sender: { type: 'SYSTEM' },
    });
    if (r.status === 'SENT') return { ok: true };
    return { ok: false, error: r.status === 'BLOCKED' ? `${r.reason}: ${r.detail}` : r.detail };
  }
}

// ---- LEAD_PORT ---------------------------------------------------------------------------------------------------------

/** W4-5 channels and USSD: an enquiry becomes a lead through dedup. */
@Injectable()
export class ChannelsLeadAdapter implements ChannelLeadPort {
  constructor(private readonly leads: LeadCaptureService) {}

  async captureLead(ctx: RequestContext, input: Parameters<ChannelLeadPort['captureLead']>[1], source: string): ReturnType<ChannelLeadPort['captureLead']> {
    const r = await this.leads.capture(ctx, { tenantId: ctx.tenantId, programmeId: input.programmeId, name: input.name, email: input.email, phone: input.phone, notes: input.message }, input.channel === 'ussd' ? 'OTHER' : source === 'inbox' ? input.channel : source);
    return { leadId: r.leadId, personId: r.existingContactId ?? undefined };
  }
}

/**
 * W4-4 forms. Lead-targeted forms go through lead capture (dedup, assignment). Contact-targeted forms still create or match
 * a contact, which lead capture does not do, so those use the marketing module's contact creator.
 */
@Injectable()
export class MarketingLeadAdapter implements MarketingLeadPort {
  constructor(private readonly leads: LeadCaptureService, private readonly contacts: MarketingLeadPort) {}

  async captureLead(ctx: RequestContext, input: Parameters<MarketingLeadPort['captureLead']>[1], source: Parameters<MarketingLeadPort['captureLead']>[2]): ReturnType<MarketingLeadPort['captureLead']> {
    if (source.target === 'contact') return this.contacts.captureLead(ctx, input, source);
    const notes = input.extra && Object.keys(input.extra).length ? Object.entries(input.extra).map(([k, v]) => `${k}: ${String(v)}`).join('\n').slice(0, 4000) : undefined;
    const r = await this.leads.capture(ctx, {
      tenantId: ctx.tenantId, name: { firstName: input.firstName, lastName: input.lastName }, email: input.email, phone: input.phone, companyName: input.company, notes, utm: input.utm,
    }, source.kind === 'form' ? 'FORM' : source.kind === 'event' ? 'EVENT' : 'WEB');
    return { personId: r.existingContactId ?? null, leadId: r.leadId, created: r.outcome === 'created' };
  }
}

/** W4-8 partner referrals. */
@Injectable()
export class PartnerLeadAdapter implements PartnerLeadPort {
  constructor(private readonly leads: LeadCaptureService) {}

  async captureLead(tenantId: string, input: Parameters<PartnerLeadPort['captureLead']>[1], source: Parameters<PartnerLeadPort['captureLead']>[2]): ReturnType<PartnerLeadPort['captureLead']> {
    const r = await this.leads.captureLead({
      tenantId, name: { firstName: input.firstName, lastName: input.lastName }, email: input.email, phone: input.phone, companyName: input.companyName, notes: input.message, utm: input.utm as never,
    }, source.channel === 'partner_referral' ? 'REFERRAL' : source.channel);
    return { leadId: r.leadId, deduped: r.outcome === 'duplicate' };
  }
}

/** W4-6 telephony: a missed inbound call creates (or re-touches) a lead for the caller. */
@Injectable()
export class MissedCallAdapter implements MissedCallLeadPort {
  constructor(private readonly leads: LeadCaptureService, private readonly missed: MissedCallService) {}

  async captureMissedCall(ctx: RequestContext, input: { number: string; callId: string }): Promise<{ leadId: string } | null> {
    void this.missed; // kept so the module graph proves the missed-call intake is loaded
    const r = await this.leads.capture({ ...ctx, userName: 'Missed-call capture' }, {
      tenantId: ctx.tenantId, phone: input.number, notes: `Missed call from ${input.number} (call ${input.callId})`, name: { firstName: 'Missed call', lastName: input.number },
    }, 'MISSED_CALL');
    return { leadId: r.leadId };
  }
}

// ---- BUSINESS_HOURS_PORT -----------------------------------------------------------------------------------------------

@Injectable()
export class ChannelsHoursAdapter implements ChannelHoursPort {
  constructor(private readonly hours: BusinessHoursService) {}
  addBusinessTime(ctx: RequestContext, start: Date, minutes: number, calendarId: string | null): Promise<Date> {
    return this.hours.addBusinessTime(ctx.tenantId, start, minutes, calendarId);
  }
}

// ---- ANSWER_BOT_PORT ---------------------------------------------------------------------------------------------------

@Injectable()
export class ChannelsAnswerBotAdapter implements ChannelAnswerBotPort {
  constructor(private readonly bot: ServiceAnswerBotPort) {}

  async answer(ctx: RequestContext, question: string, opts?: { language?: string }): ReturnType<ChannelAnswerBotPort['answer']> {
    const r = await this.bot.answer(ctx.tenantId, question, { locale: opts?.language });
    if (r.handoff || r.confidence === 'none' || !r.answer) return null;
    return { answer: r.answer, citations: r.citations.map((c) => ({ articleId: c.articleId, title: c.title })) };
  }
}

// ---- SCORING, TERRITORY ------------------------------------------------------------------------------------------------

@Injectable()
export class MarketingScoringAdapter implements MarketingScoringPort {
  readonly configured = true;
  constructor(private readonly scoring: ScoringService) {}
  async getScore(_tx: Tx, tenantId: string, object: string, id: string): Promise<{ score: number; grade?: string } | null> {
    const s = await this.scoring.getScore(systemContext(tenantId), object, id);
    return s ? { score: s.score, grade: s.grade } : null;
  }
}

@Injectable()
export class SalesScoringAdapter implements SalesScoringPort {
  constructor(private readonly scoring: ScoringService) {}
  async scoreOf(ctx: RequestContext, target: { object: string; id: string }): Promise<{ score: number; grade?: string } | null> {
    const s = await this.scoring.getScore(ctx, target.object, target.id);
    return s ? { score: s.score, grade: s.grade } : null;
  }
}

@Injectable()
export class SalesTerritoryAdapter implements SalesTerritoryPort {
  constructor(private readonly territories: TerritoryService) {}
  async resolve(ctx: RequestContext, target: { object: 'company' | 'lead'; id: string }): Promise<{ territoryId: string; memberIds: string[] } | null> {
    const [best] = await this.territories.resolve(ctx, { object: target.object, id: target.id });
    return best ? { territoryId: best.territoryId, memberIds: best.members.map((m) => m.memberId) } : null;
  }
}

// ---- SALES_TICKETS_PORT ------------------------------------------------------------------------------------------------

@Injectable()
export class SalesTicketsAdapter implements SalesTicketsPort {
  constructor(private readonly db: DbService) {}

  async openTickets(ctx: RequestContext, target: { object: 'person' | 'company'; id: string }): ReturnType<SalesTicketsPort['openTickets']> {
    const col = target.object === 'person' ? sql`contact_id` : sql`account_id`;
    return this.db.withTenantTx(ctx, async (tx) => {
      const latest = await rows<{ id: string; subject: string }>(tx, sql`select id, subject from ticket where ${col} = ${target.id} and deleted_at is null and merged_into_id is null
        and status in ('new', 'open', 'pending', 'on_hold') order by created_at desc limit 5`);
      const c = await row<{ n: string }>(tx, sql`select count(*)::text as n from ticket where ${col} = ${target.id} and deleted_at is null and merged_into_id is null and status in ('new', 'open', 'pending', 'on_hold')`);
      return { count: Number(c?.n ?? 0), latest };
    });
  }
}

// ---- SERVICE_PORTAL_PORT (customer portal -> service desk) -------------------------------------------------------------

type TicketRow = { id: string; number: number | null; subject: string; description: string | null; status: string; priority: string | null; account_id: string | null; contact_id: string | null; created_at: string; updated_at: string; csat_score: number | null };
const summaryOf = (t: TicketRow): PortalTicketSummary => ({
  id: t.id, number: t.number === null ? null : String(t.number), subject: t.subject, status: t.status, priority: t.priority, accountId: t.account_id, contactId: t.contact_id,
  createdAt: toIso(t.created_at), updatedAt: toIso(t.updated_at),
});
const OPEN = sql`('new', 'open', 'pending', 'on_hold')`;

/** The portal's scope decides which tickets are visible: the contact's own, or every ticket of the account. */
@Injectable()
export class PortalServiceDeskAdapter implements PortalPort {
  constructor(private readonly db: DbService, private readonly desk: ServiceDeskPort, private readonly surveys: SurveysService) {}

  private scopeSql(s: PortalScope) {
    if (s.level === 'account' && s.accountId) return sql`account_id = ${s.accountId}`;
    return s.accountId ? sql`contact_id = ${s.contactId} and (account_id is null or account_id = ${s.accountId})` : sql`contact_id = ${s.contactId}`;
  }

  async listTickets(scope: PortalScope, opts: { status?: string; limit: number; cursor?: string }): ReturnType<PortalPort['listTickets']> {
    if (!scope.contactId) return { items: [], nextCursor: null };
    const offset = Math.max(Number(opts.cursor ?? 0) || 0, 0);
    const status = opts.status === 'open' ? sql`and status in ${OPEN}` : opts.status === 'closed' ? sql`and status in ('solved', 'closed')` : sql``;
    const found = await this.db.withTenantTx(systemContext(scope.tenantId), (tx) => rows<TicketRow>(tx, sql`select * from ticket where ${this.scopeSql(scope)} and deleted_at is null and merged_into_id is null ${status}
      order by created_at desc, id limit ${opts.limit + 1} offset ${offset}`));
    return { items: found.slice(0, opts.limit).map(summaryOf), nextCursor: found.length > opts.limit ? String(offset + opts.limit) : null };
  }

  private async ownTicket(tx: Tx, scope: PortalScope, id: string): Promise<TicketRow | undefined> {
    if (!scope.contactId) return undefined;
    return row<TicketRow>(tx, sql`select * from ticket where id = ${id} and ${this.scopeSql(scope)} and deleted_at is null and merged_into_id is null`);
  }

  async getTicket(scope: PortalScope, ticketId: string): Promise<PortalTicketDetail | null> {
    return this.db.withTenantTx(systemContext(scope.tenantId), async (tx) => {
      const t = await this.ownTicket(tx, scope, ticketId);
      if (!t) return null;
      const msgs = await rows<{ id: string; direction: string; author_name: string | null; body_text: string; created_at: string }>(tx,
        sql`select id, direction, author_name, body_text, created_at from ticket_message where ticket_id = ${ticketId} and kind = 'public' order by created_at, id`);
      const messages = msgs.map((m): PortalTicketMessage => ({ id: m.id, author: m.author_name ?? (m.direction === 'inbound' ? 'You' : 'Support'), fromCustomer: m.direction === 'inbound', body: m.body_text, createdAt: toIso(m.created_at), attachments: [] }));
      return { ...summaryOf(t), description: t.description, messages, csatSubmitted: t.csat_score !== null };
    });
  }

  /** Links files the portal user uploaded to the ticket so agents see them under the ticket's attachments. */
  private async attach(tx: Tx, tenantId: string, ticketId: string, fileIds: string[]): Promise<void> {
    if (!fileIds.length) return;
    await tx.execute(sql`with a as (
        insert into attachment (tenant_id, name, full_path, file_category, file_type, file_size, target_object, target_id)
        select f.tenant_id, f.name, f.storage_key, split_part(f.mime_type, '/', 1), f.mime_type, f.size, 'ticket', ${ticketId}::uuid from stored_file f
        where f.id = any(${pgArray(fileIds)}::uuid[]) and f.attachment_id is null and f.tenant_id = ${tenantId}::uuid returning id, full_path)
      update stored_file set attachment_id = a.id from a where stored_file.storage_key = a.full_path and stored_file.id = any(${pgArray(fileIds)}::uuid[])`);
  }

  async createTicket(scope: PortalScope, input: { subject: string; description: string; fileIds: string[] }): Promise<PortalTicketSummary> {
    if (!scope.contactId) throw new Error('A portal contact is needed to open a ticket');
    const t = await this.desk.createTicket(scope.tenantId, scope.contactId, { subject: input.subject, description: input.description });
    await this.db.withTenantTx(systemContext(scope.tenantId), (tx) => this.attach(tx, scope.tenantId, t.id, input.fileIds));
    const full = await this.db.withTenantTx(systemContext(scope.tenantId), (tx) => row<TicketRow>(tx, sql`select * from ticket where id = ${t.id}`));
    return full ? summaryOf(full) : { id: t.id, number: String(t.number), subject: t.subject, status: t.status, priority: t.priority, accountId: scope.accountId, contactId: scope.contactId, createdAt: t.createdAt, updatedAt: t.updatedAt };
  }

  async replyToTicket(scope: PortalScope, ticketId: string, input: { body: string; fileIds: string[] }): Promise<PortalTicketMessage | null> {
    const own = await this.db.withTenantTx(systemContext(scope.tenantId), (tx) => this.ownTicket(tx, scope, ticketId));
    if (!own || own.status === 'closed' || !scope.contactId) return null;
    const m = await this.desk.reply(scope.tenantId, scope.contactId, ticketId, input.body);
    if (!m) return null;
    await this.db.withTenantTx(systemContext(scope.tenantId), (tx) => this.attach(tx, scope.tenantId, ticketId, input.fileIds));
    return { id: m.id, author: m.authorName ?? 'You', fromCustomer: true, body: m.bodyText, createdAt: m.createdAt, attachments: [] };
  }

  async submitCsat(scope: PortalScope, ticketId: string, input: { score: number; comment?: string }): Promise<boolean> {
    const own = await this.db.withTenantTx(systemContext(scope.tenantId), (tx) => this.ownTicket(tx, scope, ticketId));
    if (!own || !scope.contactId || !['solved', 'closed'].includes(own.status)) return false;
    const answered = await this.surveys.respondForTicket(scope.tenantId, ticketId, own.contact_id ?? scope.contactId, input).catch(() => false);
    if (answered) return true;
    // No invite to answer (solved before a survey existed): the score still lands on the ticket, once.
    const r = await this.db.withTenantTx(systemContext(scope.tenantId), (tx) => tx.execute(sql`update ticket set csat_score = ${input.score} where id = ${ticketId} and csat_score is null`));
    return (r.rowCount ?? 0) > 0;
  }

  async searchKb(tenantId: string, input: { query: string; locale: string; limit: number }): Promise<KbArticleSummary[]> {
    const hits = await this.desk.searchKnowledge(tenantId, input.query, { locale: input.locale, limit: input.limit });
    return hits.map((h) => ({ id: h.articleId, slug: h.slug, title: h.title, excerpt: h.summary ?? '', locale: h.locale, categoryName: null }));
  }

  async getArticle(tenantId: string, idOrSlug: string, locale: string): Promise<KbArticle | null> {
    const a = await this.desk.getArticle(tenantId, idOrSlug, locale);
    return a ? { id: a.id, slug: a.slug, title: a.title, excerpt: a.summary ?? '', locale: a.locale, categoryName: null, body: a.body, updatedAt: a.publishedAt ?? new Date(0).toISOString() } : null;
  }

  async answerBot(tenantId: string, input: { question: string; locale: string }): ReturnType<PortalPort['answerBot']> {
    const r = await this.desk.answer(tenantId, input.question, { locale: input.locale });
    return { answer: r.answer, citations: r.citations };
  }
}

// ---- PRICING_PORT (portals: read side) ---------------------------------------------------------------------------------

@Injectable()
export class PortalPricingAdapter implements PortalPricingPort {
  constructor(private readonly db: DbService, private readonly pricing: PricingPort) {}

  async quotesForOpportunities(tenantId: string, opportunityIds: string[]): ReturnType<PortalPricingPort['quotesForOpportunities']> {
    if (!opportunityIds.length) return [];
    const ctx = systemContext(tenantId);
    const ids = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string }>(tx, sql`select id from quote where opportunity_id = any(${pgArray(opportunityIds)}::uuid[]) and deleted_at is null
      and status not in ('DRAFT', 'IN_REVIEW') order by created_at desc limit 200`));
    const out = [];
    for (const { id } of ids) {
      const q = await this.pricing.quoteSummary(ctx, id);
      if (q) out.push({ id: q.id, number: q.number, opportunityId: q.opportunityId, status: q.status, total: { amountMinor: q.totalMinor, currencyCode: q.currency } });
    }
    return out;
  }

  async invoicesForAccount(tenantId: string, accountId: string): ReturnType<PortalPricingPort['invoicesForAccount']> {
    const list = await this.pricing.invoicesForCompany(systemContext(tenantId), accountId, { limit: 200 });
    return list.map((i) => ({ id: i.id, number: i.number, status: i.status, total: { amountMinor: i.totalMinor, currencyCode: i.currency }, dueDate: i.dueDate }));
  }
}

// ---- BPO_PORTAL_PORT ---------------------------------------------------------------------------------------------------

/**
 * Every BPO portal section, answered from Kasuwa's own modules: tickets and the SLA dashboard (tickets), recordings and
 * signed playback links (telephony), QA results (qa), script approval (scripting), usage statements and on-demand
 * reports (calls, conversations, messages, usage). Each method is scoped to the programme it is given.
 */
@Injectable()
export class BpoPortalAdapter implements BpoPortalPort {
  constructor(private readonly db: DbService, private readonly scripts?: ScriptingService, private readonly recordingsSvc?: RecordingsService) {}

  async reports(_tenantId: string, programmeId: string): ReturnType<NonNullable<BpoPortalPort['reports']>> {
    return listReports(programmeId);
  }

  async reportFile(tenantId: string, programmeId: string, kind: string, period: string, format: string): ReturnType<NonNullable<BpoPortalPort['reportFile']>> {
    return isReportKind(kind) ? reportFile(this.db, tenantId, programmeId, kind, period, format) : null;
  }

  async usageStatement(tenantId: string, programmeId: string, period: string): ReturnType<NonNullable<BpoPortalPort['usageStatement']>> {
    return usageStatement(this.db, tenantId, programmeId, period);
  }

  async pendingScripts(tenantId: string, programmeId: string): ReturnType<NonNullable<BpoPortalPort['pendingScripts']>> {
    return this.scripts ? this.scripts.pendingForProgramme(tenantId, programmeId) : [];
  }

  async scriptDecided(tenantId: string, programmeId: string, scriptId: string, decision: 'approved' | 'rejected', comment: string | null, decidedBy?: string): Promise<void> {
    await this.scripts?.applyClientDecision(tenantId, programmeId, scriptId, decision, comment, decidedBy);
  }

  async recordingUrl(tenantId: string, programmeId: string, recordingId: string, portalUserId?: string): ReturnType<NonNullable<BpoPortalPort['recordingUrl']>> {
    if (!this.recordingsSvc || !portalUserId) return null;
    return (await this.recordingsSvc.issuePortalUrl(tenantId, programmeId, recordingId, portalUserId))?.url ?? null;
  }

  async tickets(tenantId: string, programmeId: string, opts: { status?: string; limit: number }): ReturnType<NonNullable<BpoPortalPort['tickets']>> {
    const status = opts.status === 'open' ? sql`and status in ${OPEN}` : opts.status === 'closed' ? sql`and status in ('solved', 'closed')` : sql``;
    const r = await this.db.withTenantTx(systemContext(tenantId), (tx) => rows<{ id: string; number: number | null; subject: string; status: string; priority: string | null; created_at: string; sla_breached: boolean; first_response_at: string | null; solved_at: string | null }>(tx,
      sql`select id, number, subject, status, priority, created_at, sla_breached, first_response_at, solved_at from ticket where programme_id = ${programmeId} and deleted_at is null and merged_into_id is null ${status}
        order by created_at desc limit ${opts.limit}`));
    return r.map((t) => ({ id: t.id, number: t.number === null ? null : String(t.number), subject: t.subject, status: t.status, priority: t.priority, createdAt: toIso(t.created_at), slaState: t.sla_breached ? 'breached' : 'ok' }));
  }

  async slaDashboard(tenantId: string, programmeId: string): ReturnType<NonNullable<BpoPortalPort['slaDashboard']>> {
    const m = await this.db.withTenantTx(systemContext(tenantId), (tx) => row<{ total: string; open: string; breached: string; avg_first: string | null }>(tx, sql`
      select count(*)::text as total, count(*) filter (where status in ('new','open','pending','on_hold'))::text as open, count(*) filter (where sla_breached)::text as breached,
        avg(extract(epoch from (first_response_at - created_at)) / 60) filter (where first_response_at is not null)::text as avg_first
      from ticket where programme_id = ${programmeId} and deleted_at is null and merged_into_id is null and created_at > now() - interval '30 days'`));
    const total = Number(m?.total ?? 0), breached = Number(m?.breached ?? 0);
    return {
      programmeId, asOf: new Date().toISOString(),
      metrics: [
        { key: 'tickets', label: 'Tickets (30 days)', value: total, target: null, unit: 'count' },
        { key: 'open', label: 'Open tickets', value: Number(m?.open ?? 0), target: null, unit: 'count' },
        { key: 'sla', label: 'Within SLA', value: total ? Math.round(((total - breached) / total) * 1000) / 10 : null, target: 95, unit: 'percent' },
        { key: 'firstResponse', label: 'Average first response', value: m?.avg_first ? Math.round(Number(m.avg_first)) : null, target: null, unit: 'minutes' },
      ],
      trends: await this.trends(tenantId, programmeId),
    };
  }

  /** Last 14 days, one point per day, for the portal's charts: ticket volume, share within SLA and the average QA score. */
  private async trends(tenantId: string, programmeId: string): Promise<DailyTrend[]> {
    const days = TREND_DAYS;
    const [t, q] = await this.db.withTenantTx(systemContext(tenantId), async (tx) => [
      await rows<{ day: string; total: string; breached: string }>(tx, sql`
        select to_char(created_at::date, 'YYYY-MM-DD') as day, count(*)::text as total, count(*) filter (where sla_breached)::text as breached
        from ticket where programme_id = ${programmeId} and deleted_at is null and merged_into_id is null and created_at >= current_date - ${days - 1}::int
        group by 1`),
      await rows<{ day: string; avg: string }>(tx, sql`
        select to_char(submitted_at::date, 'YYYY-MM-DD') as day, avg(score)::text as avg from qa_evaluation
        where programme_id = ${programmeId} and status = 'SUBMITTED' and score is not null and submitted_at >= current_date - ${days - 1}::int group by 1`),
    ] as const);
    return buildTrends(days, new Date(), t.map((r) => ({ day: r.day, total: Number(r.total), breached: Number(r.breached) })), q.map((r) => ({ day: r.day, avg: Number(r.avg) })));
  }

  async recordings(tenantId: string, programmeId: string, opts: { limit: number }): ReturnType<NonNullable<BpoPortalPort['recordings']>> {
    const r = await this.db.withTenantTx(systemContext(tenantId), (tx) => rows<{ id: string; started_at: string | null; created_at: string; duration_seconds: number | null; agent: string | null }>(tx, sql`
      select c.id, c.started_at, c.created_at, c.duration_seconds, u.name as agent from call_record c left join tenant_member m on m.id = c.agent_id left join "user" u on u.id = m.user_id
      where c.programme_id = ${programmeId} and c.recording_ref is not null and c.deleted_at is null and not c.legal_hold order by coalesce(c.started_at, c.created_at) desc limit ${opts.limit}`));
    return r.map((c) => ({ id: c.id, programmeId, callAt: toIso(c.started_at ?? c.created_at), durationSeconds: c.duration_seconds ?? 0, agent: c.agent }));
  }

  async qaResults(tenantId: string, programmeId: string, opts: { limit: number }): ReturnType<NonNullable<BpoPortalPort['qaResults']>> {
    const r = await this.db.withTenantTx(systemContext(tenantId), (tx) => rows<{ id: string; call_id: string; score: string; submitted_at: string }>(tx, sql`
      select id, call_id, score, submitted_at from qa_evaluation where programme_id = ${programmeId} and status = 'SUBMITTED' and score is not null order by submitted_at desc limit ${opts.limit}`));
    return r.map((e) => ({ id: e.id, programmeId, callId: e.call_id, score: Number(e.score), maxScore: 100, evaluatedAt: toIso(e.submitted_at) }));
  }
}

// ---- PORTAL_MAIL_PORT --------------------------------------------------------------------------------------------------

/** Portal invitations and OTP codes leave through the platform mailer. Outside production the last messages stay readable for tests. */
@Injectable()
export class MailerPortalMail implements PortalMailPort {
  private readonly log = new Logger('PortalMail');
  constructor(private readonly mailer: Mailer) {}

  async send(msg: { to: string; subject: string; text: string }): Promise<void> {
    if (process.env.NODE_ENV !== 'production') {
      LogPortalMail.outbox.push(msg);
      if (LogPortalMail.outbox.length > 100) LogPortalMail.outbox.shift();
    }
    const r = await this.mailer.send({ to: msg.to, subject: msg.subject, text: msg.text });
    if (!r.accepted.length && r.rejected.length) this.log.warn(`portal mail to ${msg.to} was rejected`);
  }
}

// ---- PORTAL_BILLING_PORT and PORTAL_CHAT_PORT (customer portal self-service) ---------------------------------------------------

/** A customer sees and pays only invoices of their own account; the pay link is the payments module's normal gateway link. */
@Injectable()
export class PortalBillingAdapter implements PortalBillingPort {
  constructor(private readonly pricing: PricingPort, private readonly payments: PaymentsService) {}

  async invoices(scope: { tenantId: string; accountId: string }): Promise<PortalInvoice[]> {
    const list = await this.pricing.invoicesForCompany(systemContext(scope.tenantId), scope.accountId, { limit: 100 });
    return list.filter((i) => i.kind === 'INVOICE').map((i) => ({
      id: i.id, number: i.number, status: i.status, currency: i.currency, totalMinor: i.totalMinor, balanceDueMinor: i.balanceDueMinor, dueDate: i.dueDate, issueDate: i.issueDate,
      payable: ['ISSUED', 'PARTIALLY_PAID'].includes(i.status) && BigInt(i.balanceDueMinor || '0') > 0n,
    }));
  }

  async payLink(scope: { tenantId: string; accountId: string }, invoiceId: string): Promise<{ url: string } | null> {
    const own = (await this.invoices(scope)).find((i) => i.id === invoiceId);
    if (!own?.payable) return null;
    const made = await this.payments.createLink({ ...systemContext(scope.tenantId), userName: 'Customer (portal)' }, { invoiceId, expiresInHours: 72 });
    return made.url ? { url: made.url } : null;
  }
}

@Injectable()
export class PortalChatAdapter implements PortalChatPort {
  constructor(private readonly webchat: WebchatService) {}
  available(tenantId: string): Promise<boolean> {
    return this.webchat.hasChannel(tenantId);
  }
  start(tenantId: string, visitor: { name?: string; email?: string }) {
    return this.webchat.startForTenant(tenantId, visitor);
  }
}
