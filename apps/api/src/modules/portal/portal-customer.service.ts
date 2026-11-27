import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows } from '../../core/db/db.service';
import { forbidden, notFound, parse, ProblemException, unprocessable } from '../../core/http/problem';
import { FilesService } from '../files/files.service';
import { pgArray } from './pg';
import { portalSystemContext, type PortalPrincipal } from './portal-auth';
import { SERVICE_PORTAL_PORT, type PortalScope, type PortalTicketDetail, type PortalTicketSummary, type ServicePortalPort } from './ports';

export const MAX_PORTAL_UPLOAD_BYTES = 10 * 1024 * 1024;

const notAvailable = (what: string) => new ProblemException(503, 'Service Unavailable', `${what} is not available yet`, undefined, 'not-available');

const createTicketSchema = z.object({ subject: z.string().trim().min(3).max(200), description: z.string().trim().min(1).max(20000), fileIds: z.array(z.string().uuid()).max(10).default([]) });
const replySchema = z.object({ body: z.string().trim().min(1).max(20000), fileIds: z.array(z.string().uuid()).max(10).default([]) });
const csatSchema = z.object({ score: z.number().int().min(1).max(5), comment: z.string().trim().max(2000).optional() });

/** Customer self-service: tickets, KB and answer bot through SERVICE_PORTAL_PORT, with the portal user's own scope on every call. */
@Injectable()
export class PortalCustomerService {
  constructor(
    private readonly dbs: DbService,
    private readonly files: FilesService,
    @Optional() @Inject(SERVICE_PORTAL_PORT) private readonly port?: ServicePortalPort,
  ) {}

  get available(): boolean {
    return !!this.port;
  }

  scope(p: PortalPrincipal): PortalScope {
    // Never taken from the request: contact and account come from the portal user's own row.
    if (p.portalKind !== 'customer' || !p.personId || !p.companyId) throw forbidden('This portal user is not linked to a customer account');
    return {
      tenantId: p.tenantId, portalUserId: p.portalUserId, contactId: p.personId, accountId: p.companyId, programmeIds: p.programmeIds,
      level: p.permissions.has('tickets.read_account') ? 'account' : 'contact', locale: p.locale,
    };
  }

  /** Defence in depth: whatever the port returns, drop anything outside the caller's scope. */
  private inScope(s: PortalScope, t: Pick<PortalTicketSummary, 'accountId' | 'contactId'>): boolean {
    return s.level === 'account' ? t.accountId === s.accountId : t.contactId === s.contactId && (t.accountId === null || t.accountId === s.accountId);
  }

  async listTickets(p: PortalPrincipal, opts: { status?: string; limit?: number; cursor?: string }) {
    if (!this.port) return { data: [] as PortalTicketSummary[], pageInfo: { endCursor: null, hasNextPage: false }, meta: { available: false } };
    const s = this.scope(p);
    const r = await this.port.listTickets(s, { status: opts.status, limit: Math.min(Math.max(opts.limit ?? 25, 1), 100), cursor: opts.cursor });
    return { data: r.items.filter((t) => this.inScope(s, t)), pageInfo: { endCursor: r.nextCursor, hasNextPage: !!r.nextCursor }, meta: { available: true } };
  }

  async getTicket(p: PortalPrincipal, id: string): Promise<PortalTicketDetail> {
    if (!this.port) throw notAvailable('Support tickets');
    const s = this.scope(p);
    const t = await this.port.getTicket(s, id);
    if (!t || !this.inScope(s, t)) throw notFound('Ticket not found');
    return t;
  }

  private async checkFiles(p: PortalPrincipal, fileIds: string[]): Promise<void> {
    if (!fileIds.length) return;
    const own = await this.dbs.withTenantTx(portalSystemContext(p.tenantId, p.portalUserId), (tx) =>
      rows<{ file_id: string }>(tx, sql`select file_id from portal_file where portal_user_id = ${p.portalUserId} and file_id = any(${pgArray(fileIds)}::uuid[])`));
    if (own.length !== new Set(fileIds).size) throw unprocessable('One of the attachments was not uploaded by you', [{ field: 'fileIds', message: 'Unknown file' }]);
  }

  async createTicket(p: PortalPrincipal, input: unknown) {
    if (!this.port) throw notAvailable('Support tickets');
    const body = parse(createTicketSchema, input);
    const s = this.scope(p);
    await this.checkFiles(p, body.fileIds);
    return this.port.createTicket(s, body);
  }

  async reply(p: PortalPrincipal, ticketId: string, input: unknown) {
    if (!this.port) throw notAvailable('Support tickets');
    const body = parse(replySchema, input);
    const s = this.scope(p);
    await this.getTicket(p, ticketId); // proves the ticket is in scope before anything is written
    await this.checkFiles(p, body.fileIds);
    const m = await this.port.replyToTicket(s, ticketId, body);
    if (!m) throw notFound('Ticket not found');
    return m;
  }

  async csat(p: PortalPrincipal, ticketId: string, input: unknown) {
    if (!this.port) throw notAvailable('Surveys');
    const body = parse(csatSchema, input);
    const s = this.scope(p);
    await this.getTicket(p, ticketId);
    if (!(await this.port.submitCsat(s, ticketId, body))) throw unprocessable('This ticket cannot be rated');
    return { submitted: true };
  }

  async upload(p: PortalPrincipal, input: { name: string; mimeType: string; data: Buffer }) {
    if (!input.data.length) throw unprocessable('Empty file');
    if (input.data.length > MAX_PORTAL_UPLOAD_BYTES) throw new ProblemException(413, 'Payload Too Large', 'Files can be up to 10 MB', undefined, 'too-large');
    const ctx = portalSystemContext(p.tenantId, p.portalUserId);
    const f = await this.files.upload(ctx, { name: input.name, mimeType: input.mimeType, data: input.data });
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`insert into portal_file (tenant_id, portal_user_id, file_id, name) values (${p.tenantId}, ${p.portalUserId}, ${f.id}, ${f.name})`));
    return { fileId: f.id, name: f.name, size: f.size };
  }

  /* ---- knowledge base (needs the portal's `kb.read`, or the public flag for anonymous readers) ---- */

  async searchKb(tenantId: string, locale: string, q: unknown, limit?: number) {
    if (!this.port) return { data: [], meta: { available: false } };
    const query = parse(z.string().trim().min(2).max(200), q, 'Query');
    return { data: await this.port.searchKb(tenantId, { query, locale, limit: Math.min(limit ?? 10, 25) }), meta: { available: true } };
  }

  async article(tenantId: string, locale: string, idOrSlug: string) {
    if (!this.port) throw notAvailable('The knowledge base');
    const a = await this.port.getArticle(tenantId, idOrSlug, locale);
    if (!a) throw notFound('Article not found');
    return a;
  }

  async ask(tenantId: string, locale: string, input: unknown) {
    if (!this.port) throw notAvailable('The answer bot');
    const body = parse(z.object({ question: z.string().trim().min(3).max(1000) }), input);
    return this.port.answerBot(tenantId, { question: body.question, locale });
  }

  /** Lets the public routes ask whether a portal opts in to a public knowledge base. */
  async publicKbEnabled(tenantId: string, portalId: string): Promise<boolean> {
    const r = await this.dbs.withTenantTx(portalSystemContext(tenantId, '00000000-0000-0000-0000-000000000000'), (tx) =>
      row<{ kind: string; settings: { publicKb?: boolean } }>(tx, sql`select kind, settings from portal where id = ${portalId} and status = 'active'`));
    return !!r && r.kind === 'customer' && r.settings.publicKb !== false;
  }
}
