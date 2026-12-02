import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, toIso } from '../../core/db/db.service';
import { forbidden, notFound, parse, ProblemException, unprocessable } from '../../core/http/problem';
import { OutboxService } from '../../core/events/outbox.service';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { portalSystemContext, type PortalPrincipal } from './portal-auth';
import { PORTAL_BILLING_PORT, PORTAL_CHAT_PORT, type PortalBillingPort, type PortalChatPort } from './ports';

const notAvailable = (what: string) => new ProblemException(503, 'Service Unavailable', `${what} is not available for this workspace`, undefined, 'not-available');
const phoneSchema = z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/, 'Enter a phone number with country code');

const contactSchema = z.object({ name: z.string().trim().min(1).max(120).optional(), phone: phoneSchema.nullish() });
const callbackSchema = z.object({
  phone: phoneSchema,
  topic: z.string().trim().max(500).optional(),
  preferredAt: z.string().datetime().optional(),
});

/** Portal features that are opt-in per portal: the customer's invoices, contact details, callback requests and live chat. */
@Injectable()
export class PortalSelfServeService {
  constructor(
    private readonly dbs: DbService,
    private readonly records: RecordsService,
    private readonly outbox: OutboxService,
    @Optional() @Inject(PORTAL_BILLING_PORT) private readonly billing?: PortalBillingPort,
    @Optional() @Inject(PORTAL_CHAT_PORT) private readonly chat?: PortalChatPort,
  ) {}

  private account(p: PortalPrincipal): { tenantId: string; accountId: string } {
    if (p.portalKind !== 'customer' || !p.companyId) throw forbidden('This portal user is not linked to a customer account');
    return { tenantId: p.tenantId, accountId: p.companyId };
  }

  /* ---------- invoices ---------- */

  async invoices(p: PortalPrincipal) {
    if (!this.billing) return { data: [], meta: { available: false } };
    return { data: await this.billing.invoices(this.account(p)), meta: { available: true } };
  }

  async payInvoice(p: PortalPrincipal, invoiceId: string) {
    if (!this.billing) throw notAvailable('Online payment');
    const link = await this.billing.payLink(this.account(p), invoiceId);
    if (!link) throw notFound('Invoice not found or nothing left to pay');
    return link;
  }

  /* ---------- contact details ---------- */

  async contact(p: PortalPrincipal) {
    const ctx = portalSystemContext(p.tenantId, p.portalUserId);
    const person = p.personId
      ? await this.dbs.withTenantTx(ctx, (tx) => row<{ phone: string | null }>(tx, sql`select phones->>'primaryPhoneNumber' as phone from person where id = ${p.personId} and deleted_at is null`))
      : undefined;
    return { name: p.name, email: p.email, phone: person?.phone || null, linked: !!person };
  }

  async updateContact(p: PortalPrincipal, input: unknown) {
    const body = parse(contactSchema, input);
    const ctx = portalSystemContext(p.tenantId, p.portalUserId);
    // The portal actor has no object access of its own; this one write is limited to the signed-in user's own contact, whose id comes from their user row.
    const writer = { ...systemContext(p.tenantId), userName: p.name };
    await this.dbs.withTenantTx(ctx, async (tx) => {
      if (body.name) await tx.execute(sql`update portal_user set name = ${body.name}, updated_at = now() where id = ${p.portalUserId}`);
      if (!p.personId) return;
      const patch: Record<string, unknown> = {};
      if (body.name) {
        const [first, ...rest] = body.name.split(/\s+/);
        patch.name = { firstName: first ?? body.name, lastName: rest.join(' ') };
      }
      if (body.phone !== undefined) patch.phones = { primaryPhoneNumber: body.phone ? body.phone.replace(/[^\d+]/g, '') : '', additionalPhones: [] };
      if (Object.keys(patch).length) await this.records.update(tx, writer, 'person', p.personId, patch);
    });
    return this.contact({ ...p, name: body.name ?? p.name });
  }

  /* ---------- support callback ---------- */

  async requestCallback(p: PortalPrincipal, input: unknown) {
    const body = parse(callbackSchema, input);
    if (body.preferredAt && new Date(body.preferredAt).getTime() < Date.now() - 60_000) throw unprocessable('Pick a time in the future', [{ field: 'preferredAt', message: 'In the past' }]);
    const ctx = portalSystemContext(p.tenantId, p.portalUserId);
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const recent = await row<{ n: number }>(tx, sql`select count(*)::int as n from portal_callback_request where portal_user_id = ${p.portalUserId} and created_at > now() - interval '1 hour'`);
      if ((recent?.n ?? 0) >= 3) throw new ProblemException(429, 'Too Many Requests', 'You already asked for a callback. We will call you soon.', undefined, 'too-many');
      const r = await row<{ id: string }>(tx, sql`insert into portal_callback_request (tenant_id, portal_id, portal_user_id, person_id, company_id, phone, preferred_at, topic)
        values (${p.tenantId}, ${p.portalId}, ${p.portalUserId}, ${p.personId}, ${p.companyId}, ${body.phone}, ${body.preferredAt ?? null}, ${body.topic ?? null}) returning id`);
      await this.outbox.emit(tx, ctx, { type: 'portal.callback_requested', recordId: r!.id, payload: { phone: body.phone, personId: p.personId, companyId: p.companyId, topic: body.topic ?? null, preferredAt: body.preferredAt ?? null } });
      return { id: r!.id, requested: true };
    });
  }

  async myCallbacks(p: PortalPrincipal) {
    const r = await this.dbs.withTenantTx(portalSystemContext(p.tenantId, p.portalUserId), (tx) =>
      rows<{ id: string; phone: string; preferred_at: string | null; topic: string | null; status: string; created_at: string }>(tx, sql`select id, phone, preferred_at, topic, status, created_at from portal_callback_request where portal_user_id = ${p.portalUserId} order by created_at desc limit 10`));
    return r.map((c) => ({ id: c.id, phone: c.phone, preferredAt: c.preferred_at ? toIso(c.preferred_at) : null, topic: c.topic, status: c.status, createdAt: toIso(c.created_at) }));
  }

  /** Admin side: open and recent requests of one portal. */
  async listCallbacks(ctx: RequestContext, portalId: string) {
    const r = await this.dbs.withTenantTx(ctx, (tx) =>
      rows<{ id: string; phone: string; preferred_at: string | null; topic: string | null; status: string; created_at: string; name: string; email: string }>(tx, sql`
        select c.id, c.phone, c.preferred_at, c.topic, c.status, c.created_at, u.name, u.email from portal_callback_request c join portal_user u on u.id = c.portal_user_id
        where c.portal_id = ${portalId} order by (c.status = 'open') desc, c.created_at desc limit 100`));
    return r.map((c) => ({ id: c.id, phone: c.phone, preferredAt: c.preferred_at ? toIso(c.preferred_at) : null, topic: c.topic, status: c.status, createdAt: toIso(c.created_at), name: c.name, email: c.email }));
  }

  async setCallbackStatus(ctx: RequestContext, portalId: string, id: string, status: unknown) {
    const s = parse(z.enum(['open', 'done']), status, 'Status');
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<{ id: string }>(tx, sql`update portal_callback_request set status = ${s} where id = ${id} and portal_id = ${portalId} returning id`));
    if (!r) throw notFound('Callback request not found');
    return { id, status: s };
  }

  /* ---------- chat with an agent ---------- */

  async chatStatus(p: PortalPrincipal) {
    return { available: !!this.chat && (await this.chat.available(p.tenantId)) };
  }

  async chatStart(p: PortalPrincipal) {
    if (!this.chat) throw notAvailable('Chat');
    const s = await this.chat.start(p.tenantId, { name: p.name, email: p.email });
    if (!s) throw notAvailable('Chat');
    return s;
  }
}
